import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaRollingAnyTrue,
  deltaRollingMean,
  deltaRvol,
  deltaShift,
  deltaSma,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaValue,
} from '../../core/delta-indicators';
import {
  type DeltaParameterValidationMode,
  normalizeDeltaRuleFromContract,
} from '../../core/delta-parameter-contracts';
import {
  StreamingAdx,
  StreamingAtr,
  StreamingRollingExtremum,
  StreamingRollingMean,
  StreamingRvol,
  StreamingSeededEwm,
  StreamingSma,
  buildDeltaSignalEvents,
  createMacroAwareOfflineIncrementalRunner,
  deltaSignalFromConditions,
  resolveAuthenticClosed4hMacroSource,
  type MacroRegimeFlags,
} from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID = 'vol_dryup_breakout' as const;
export const DELTA_VOL_DRYUP_BREAKOUT_RULE_ID = 'vol_dryup_breakout' as const;
export const DELTA_VOL_DRYUP_BREAKOUT_VERSION = '1.0.0' as const;

export type DeltaVolDryupBreakoutParams = {
  readonly dryup_bars: number;
  readonly dryup_max_ratio: number;
  readonly burst_mult: number;
  readonly dc_period: number;
  readonly body_ratio: number;
  readonly adx_min: number;
  readonly ema_filter: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaVolDryupBreakoutIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly vMeanDry: readonly DeltaValue[];
  readonly rvol: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaVolDryupBreakoutParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaVolDryupBreakoutParams {
  return normalizeDeltaRuleFromContract<DeltaVolDryupBreakoutParams>(DELTA_VOL_DRYUP_BREAKOUT_RULE_ID, raw, mode);
}

function evaluateVolDryupBreakoutBar(
  candle: DeltaCandle,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  dryRecent: boolean,
  rv: DeltaValue,
  emaFilterVal: DeltaValue,
  adxVal: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaVolDryupBreakoutParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const burstOk = isFiniteNumber(rv) && rv >= p.burst_mult;
  const range = candle.high - candle.low;
  const bodyOk = p.body_ratio > 0 ? range > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * range : true;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const emaL = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaS = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  const rawLong = isFiniteNumber(dcHighVal) && candle.close > dcHighVal && dryRecent && burstOk && bodyOk && adxOk && emaL;
  const rawShort = isFiniteNumber(dcLowVal) && candle.close < dcLowVal && dryRecent && burstOk && bodyOk && adxOk && emaS;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && candle.close > 0 && atrVal / candle.close >= p.cost_gate_mult * p.rt_cost
      : true;

  return {
    rawLong,
    rawShort,
    condLong: rawLong && costOk && t4L,
    condShort: rawShort && costOk && t4S,
  };
}

/**
 * Offline batch evaluator for Delta `vol_dryup_breakout` (`strategies.py:L1631-L1671`).
 */
export function evaluateDeltaVolDryupBreakoutStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaVolDryupBreakoutParams,
  DeltaVolDryupBreakoutIndicators,
  typeof DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_VOL_DRYUP_BREAKOUT_RULE_ID,
  typeof DELTA_VOL_DRYUP_BREAKOUT_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaVolDryupBreakoutParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const dc = deltaDonchian(candles, p.dc_period);
  const volSma20 = deltaSma(volumes, 20);
  const vMeanDry = deltaRollingMean(deltaShift(volumes, 1), p.dryup_bars, 2);
  const prevVolSma20 = deltaShift(volSma20, 1);
  const dryFlags = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const m = vMeanDry[i];
    const vs = prevVolSma20[i];
    dryFlags[i] = isFiniteNumber(m) && isFiniteNumber(vs) && m <= p.dryup_max_ratio * vs;
  }
  const dryRecentArr = deltaRollingAnyTrue(dryFlags, 4, 1);

  const rvol = deltaRvol(candles, 20);
  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
  const adx14 = deltaAdx(candles, 14).adx;
  const atr14 = p.cost_gate_mult > 0 ? deltaAtr(candles, 14) : new Array<DeltaValue>(len).fill(null);
  const costAllowed = deltaInlineCostGate(candles, {
    rtCost: p.rt_cost,
    multiplier: p.cost_gate_mult,
    enabled: p.cost_gate_mult > 0,
  });

  const macroGapPolicy = options.macroGapPolicy ?? 'ALLOW_GAPS';
  const rawBars4h =
    options.bars4h !== undefined
      ? resolveAuthenticClosed4hMacroSource(options.bars4h, macroGapPolicy).bars4h
      : undefined;

  const macro = p.use_4h_trend
    ? deltaClosed4hRegime(candles, {
        htfMinutes: tfMin,
        ...(rawBars4h !== undefined ? { bars4h: rawBars4h } : {}),
        gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS',
        macroGapPolicy,
      })
    : null;

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  const condLong = new Array<boolean>(len);
  const condShort = new Array<boolean>(len);

  for (let i = 0; i < len; i++) {
    const reg = macro ? macro[i]! : { allowLong100: true, allowShort100: true, allowLong200: true, allowShort200: true };
    const r = evaluateVolDryupBreakoutBar(
      candles[i]!,
      dc.dcHigh[i] ?? null,
      dc.dcLow[i] ?? null,
      dryRecentArr[i]!,
      rvol[i] ?? null,
      emaFilterSeries[i] ?? null,
      adx14[i] ?? null,
      atr14[i] ?? null,
      reg,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]! && reg.allowLong200;
    condShort[i] = r.rawShort && costAllowed[i]! && reg.allowShort200;
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID,
    ruleId: DELTA_VOL_DRYUP_BREAKOUT_RULE_ID,
    version: DELTA_VOL_DRYUP_BREAKOUT_VERSION,
    parameters: p,
    indicators: {
      dcHigh: dc.dcHigh,
      dcLow: dc.dcLow,
      volSma20,
      vMeanDry,
      rvol,
      emaFilterSeries,
      adx14,
      atr14,
    },
    rawCondLong,
    rawCondShort,
    condLong,
    condShort,
    signal,
    events,
  };
}

/**
 * Bounded O(1)-per-bar incremental evaluator for Delta `vol_dryup_breakout`.
 */
export function createDeltaVolDryupBreakoutIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaVolDryupBreakoutParams,
  typeof DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_VOL_DRYUP_BREAKOUT_RULE_ID,
  typeof DELTA_VOL_DRYUP_BREAKOUT_VERSION
> {
  const p = normalizeDeltaVolDryupBreakoutParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const dcHighStream = new StreamingRollingExtremum('max', p.dc_period);
  const dcLowStream = new StreamingRollingExtremum('min', p.dc_period);
  const volSmaStream = new StreamingSma(20);
  const vMeanDryStream = new StreamingRollingMean(p.dryup_bars, 2);
  const dryRecentStream = new StreamingRollingExtremum('max', 4, 1);
  const rvolStream = new StreamingRvol(20);
  const emaFilterStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const adxStream = new StreamingAdx(14);
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;
  let prevVol: DeltaValue = null;
  let prevVolSma20: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID,
      ruleId: DELTA_VOL_DRYUP_BREAKOUT_RULE_ID,
      version: DELTA_VOL_DRYUP_BREAKOUT_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const dcHigh = dcHighStream.update(prevHigh);
      const dcLow = dcLowStream.update(prevLow);
      const volSma20 = volSmaStream.update(candle.volume);
      const vMeanDryVal = vMeanDryStream.update(prevVol);
      const dryFlag = isFiniteNumber(vMeanDryVal) && isFiniteNumber(prevVolSma20) && vMeanDryVal <= p.dryup_max_ratio * prevVolSma20;
      const dryRecent = dryRecentStream.update(dryFlag ? 1 : 0) === 1;
      const rv = rvolStream.update(candle.volume);
      const emaVal = emaFilterStream ? emaFilterStream.update(candle.close) : null;
      const adxVal = adxStream.update(candle);
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateVolDryupBreakoutBar(
        candle,
        dcHigh,
        dcLow,
        dryRecent,
        rv,
        emaVal,
        adxVal,
        atrVal,
        regime,
        p,
      );

      prevHigh = candle.high;
      prevLow = candle.low;
      prevVol = candle.volume;
      prevVolSma20 = volSma20;

      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
