import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaRollingQuantile,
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
  StreamingRollingQuantile,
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

export const DELTA_SCALP_VOL_BURST_TEMPLATE_ID = 'scalp_vol_burst' as const;
export const DELTA_SCALP_VOL_BURST_RULE_ID = 'scalp_vol_burst' as const;
export const DELTA_SCALP_VOL_BURST_VERSION = '1.0.0' as const;

export type DeltaScalpVolBurstParams = {
  readonly dc_period: number;
  readonly vol_mult: number;
  readonly body_ratio: number;
  readonly adx_min: number;
  readonly ema_filter: number;
  readonly squeeze_q: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaScalpVolBurstIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly dcWidth: readonly DeltaValue[];
  readonly dcWidthQuantilePrior: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaScalpVolBurstParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaScalpVolBurstParams {
  return normalizeDeltaRuleFromContract<DeltaScalpVolBurstParams>(DELTA_SCALP_VOL_BURST_RULE_ID, raw, mode);
}

function evaluateScalpVolBurstBar(
  candle: DeltaCandle,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  prevDcWidth: DeltaValue,
  prevDcQ: DeltaValue,
  emaFilterVal: DeltaValue,
  adxVal: DeltaValue,
  prevAdxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaScalpVolBurstParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const compOk =
    p.squeeze_q < 1.0 ? isFiniteNumber(prevDcWidth) && isFiniteNumber(prevDcQ) && prevDcWidth < prevDcQ : true;

  const range = candle.high - candle.low;
  const bodyOk = p.body_ratio > 0 ? range > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * range : true;
  const volOk = isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val;
  const adxOk =
    isFiniteNumber(adxVal) && isFiniteNumber(prevAdxVal) && adxVal >= p.adx_min && adxVal >= prevAdxVal;

  const emaL = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaS = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const brkL = isFiniteNumber(dcHighVal) && candle.close > dcHighVal;
  const brkS = isFiniteNumber(dcLowVal) && candle.close < dcLowVal;

  const rawLong = brkL && volOk && bodyOk && adxOk && compOk && emaL;
  const rawShort = brkS && volOk && bodyOk && adxOk && compOk && emaS;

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
 * Offline batch evaluator for Delta `scalp_vol_burst` (`strategies.py:L1218-L1261`).
 */
export function evaluateDeltaScalpVolBurstStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaScalpVolBurstParams,
  DeltaScalpVolBurstIndicators,
  typeof DELTA_SCALP_VOL_BURST_TEMPLATE_ID,
  typeof DELTA_SCALP_VOL_BURST_RULE_ID,
  typeof DELTA_SCALP_VOL_BURST_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaScalpVolBurstParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const dc = deltaDonchian(candles, p.dc_period);
  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
  const adx14 = deltaAdx(candles, 14).adx;
  const volSma20 = deltaSma(volumes, 20);
  const dcWidth = new Array<DeltaValue>(len);
  for (let i = 0; i < len; i++) {
    const h = dc.dcHigh[i];
    const l = dc.dcLow[i];
    const c = closes[i]!;
    dcWidth[i] = isFiniteNumber(h) && isFiniteNumber(l) && c !== 0 ? (h - l) / c : null;
  }
  const dcWidthQuantilePrior =
    p.squeeze_q < 1.0
      ? deltaShift(deltaRollingQuantile(dcWidth, 50, p.squeeze_q, 30), 1)
      : new Array<DeltaValue>(len).fill(null);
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
    const r = evaluateScalpVolBurstBar(
      candles[i]!,
      dc.dcHigh[i] ?? null,
      dc.dcLow[i] ?? null,
      i > 0 ? (dcWidth[i - 1] ?? null) : null,
      dcWidthQuantilePrior[i] ?? null,
      emaFilterSeries[i] ?? null,
      adx14[i] ?? null,
      i > 0 ? (adx14[i - 1] ?? null) : null,
      volSma20[i] ?? null,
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
    templateId: DELTA_SCALP_VOL_BURST_TEMPLATE_ID,
    ruleId: DELTA_SCALP_VOL_BURST_RULE_ID,
    version: DELTA_SCALP_VOL_BURST_VERSION,
    parameters: p,
    indicators: {
      dcHigh: dc.dcHigh,
      dcLow: dc.dcLow,
      emaFilterSeries,
      adx14,
      volSma20,
      dcWidth,
      dcWidthQuantilePrior,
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
 * Bounded O(1)-amortized incremental evaluator for Delta `scalp_vol_burst`.
 */
export function createDeltaScalpVolBurstIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaScalpVolBurstParams,
  typeof DELTA_SCALP_VOL_BURST_TEMPLATE_ID,
  typeof DELTA_SCALP_VOL_BURST_RULE_ID,
  typeof DELTA_SCALP_VOL_BURST_VERSION
> {
  const p = normalizeDeltaScalpVolBurstParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const dcHighStream = new StreamingRollingExtremum('max', p.dc_period);
  const dcLowStream = new StreamingRollingExtremum('min', p.dc_period);
  const emaFilterStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const adxStream = new StreamingAdx(14);
  const volSmaStream = new StreamingSma(20);
  const dcQStream = p.squeeze_q < 1.0 ? new StreamingRollingQuantile(50, p.squeeze_q, 30) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;
  let prevDcWidth: DeltaValue = null;
  let prevDcQ: DeltaValue = null;
  let prevAdx: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_SCALP_VOL_BURST_TEMPLATE_ID,
      ruleId: DELTA_SCALP_VOL_BURST_RULE_ID,
      version: DELTA_SCALP_VOL_BURST_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const dcHigh = dcHighStream.update(prevHigh);
      const dcLow = dcLowStream.update(prevLow);
      const emaVal = emaFilterStream ? emaFilterStream.update(candle.close) : null;
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream.update(candle.volume);
      const dcWidthVal =
        isFiniteNumber(dcHigh) && isFiniteNumber(dcLow) && candle.close !== 0 ? (dcHigh - dcLow) / candle.close : null;
      const dcQVal = dcQStream ? dcQStream.update(dcWidthVal) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateScalpVolBurstBar(
        candle,
        dcHigh,
        dcLow,
        prevDcWidth,
        prevDcQ,
        emaVal,
        adxVal,
        prevAdx,
        volSmaVal,
        atrVal,
        regime,
        p,
      );

      prevHigh = candle.high;
      prevLow = candle.low;
      prevDcWidth = dcWidthVal;
      prevDcQ = dcQVal;
      prevAdx = adxVal;

      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
