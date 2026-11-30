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

export const DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID = 'donchian_adx_breakout' as const;
export const DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID = 'donchian_adx_breakout' as const;
export const DELTA_DONCHIAN_ADX_BREAKOUT_VERSION = '1.0.0' as const;

export type DeltaDonchianAdxBreakoutParams = {
  readonly dc_period: number;
  readonly adx_min: number;
  readonly vol_mult: number;
  readonly ema_filter: number;
  readonly squeeze_q: number;
  readonly body_ratio: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaDonchianAdxBreakoutIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly dcMid: readonly DeltaValue[];
  readonly dcWidth: readonly DeltaValue[];
  readonly dcWidthQuantilePrior: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly ema200: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaDonchianAdxBreakoutParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaDonchianAdxBreakoutParams {
  return normalizeDeltaRuleFromContract<DeltaDonchianAdxBreakoutParams>(
    DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
    raw,
    mode,
  );
}

function evaluateDonchianAdxBreakoutBar(
  candle: DeltaCandle,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  prevDcWidth: DeltaValue,
  prevDcQuantile: DeltaValue,
  emaFilterVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaDonchianAdxBreakoutParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const compOk =
    p.squeeze_q < 1.0
      ? isFiniteNumber(prevDcWidth) && isFiniteNumber(prevDcQuantile) && prevDcWidth < prevDcQuantile
      : true;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  // Exact Python strict inequality: `v > (vol_m * vol_sma20)`
  const volOk = isFiniteNumber(volSma20Val) && candle.volume > p.vol_mult * volSma20Val;
  const emaLongOk = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaShortOk = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  let bodyOk = true;
  if (p.body_ratio > 0) {
    const rng = candle.high - candle.low;
    bodyOk = rng > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * rng;
  }

  const rawLong =
    compOk &&
    isFiniteNumber(dcHighVal) &&
    candle.close > dcHighVal &&
    adxOk &&
    volOk &&
    emaLongOk &&
    bodyOk;

  const rawShort =
    compOk &&
    isFiniteNumber(dcLowVal) &&
    candle.close < dcLowVal &&
    adxOk &&
    volOk &&
    emaShortOk &&
    bodyOk;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && candle.close > 0 && atrVal / candle.close >= p.cost_gate_mult * p.rt_cost
      : true;
  const regLong = p.use_4h_trend ? regime.allowLong200 : true;
  const regShort = p.use_4h_trend ? regime.allowShort200 : true;

  return {
    rawLong,
    rawShort,
    condLong: rawLong && costOk && regLong,
    condShort: rawShort && costOk && regShort,
  };
}

/**
 * Batch evaluator for Delta `donchian_adx_breakout` (`strategies.py:L869-L909`).
 */
export function evaluateDeltaDonchianAdxBreakout(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaDonchianAdxBreakoutParams,
  DeltaDonchianAdxBreakoutIndicators,
  typeof DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
  typeof DELTA_DONCHIAN_ADX_BREAKOUT_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaDonchianAdxBreakoutParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const dc = deltaDonchian(candles, p.dc_period);
  const dcMid = new Array<DeltaValue>(len);
  const dcWidth = new Array<DeltaValue>(len);
  for (let i = 0; i < len; i++) {
    const hi = dc.dcHigh[i];
    const lo = dc.dcLow[i];
    const cl = closes[i]!;
    dcMid[i] = isFiniteNumber(hi) && isFiniteNumber(lo) ? (hi + lo) / 2.0 : null;
    dcWidth[i] = isFiniteNumber(hi) && isFiniteNumber(lo) && cl !== 0 ? (hi - lo) / cl : null;
  }
  const dcWidthQuantile =
    p.squeeze_q < 1.0 ? deltaRollingQuantile(dcWidth, 50, p.squeeze_q, 30) : new Array<DeltaValue>(len).fill(null);
  const dcWidthQuantilePrior = deltaShift(dcWidthQuantile, 1);

  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
  const ema200 = deltaEma(closes, 200);
  const adx14 = deltaAdx(candles, 14).adx;
  const volSma20 = deltaSma(volumes, 20);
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

  const regime4h = p.use_4h_trend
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
    const prevDcWidth = i > 0 ? (dcWidth[i - 1] ?? null) : null;
    const prevDcQuantile = dcWidthQuantilePrior[i] ?? null;
    const r = evaluateDonchianAdxBreakoutBar(
      candles[i]!,
      dc.dcHigh[i] ?? null,
      dc.dcLow[i] ?? null,
      prevDcWidth,
      prevDcQuantile,
      emaFilterSeries[i] ?? null,
      adx14[i] ?? null,
      volSma20[i] ?? null,
      atr14[i] ?? null,
      regime4h ? regime4h[i]! : { allowLong200: true, allowShort200: true, allowLong100: true, allowShort100: true },
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]! && (regime4h ? regime4h[i]!.allowLong200 : true);
    condShort[i] = r.rawShort && costAllowed[i]! && (regime4h ? regime4h[i]!.allowShort200 : true);
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID,
    ruleId: DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
    version: DELTA_DONCHIAN_ADX_BREAKOUT_VERSION,
    parameters: p,
    indicators: {
      dcHigh: dc.dcHigh,
      dcLow: dc.dcLow,
      dcMid,
      dcWidth,
      dcWidthQuantilePrior,
      emaFilterSeries,
      ema200,
      adx14,
      volSma20,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `donchian_adx_breakout`.
 */
export function createDeltaDonchianAdxBreakoutIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaDonchianAdxBreakoutParams,
  typeof DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
  typeof DELTA_DONCHIAN_ADX_BREAKOUT_VERSION
> {
  const p = normalizeDeltaDonchianAdxBreakoutParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const dcHighStream = new StreamingRollingExtremum('max', p.dc_period, p.dc_period);
  const dcLowStream = new StreamingRollingExtremum('min', p.dc_period, p.dc_period);
  const dcQuantileStream = p.squeeze_q < 1.0 ? new StreamingRollingQuantile(50, p.squeeze_q, 30) : null;
  const emaStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const adxStream = new StreamingAdx(14);
  const volSmaStream = new StreamingSma(20);
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let curDcHigh: DeltaValue = null;
  let curDcLow: DeltaValue = null;
  let prevDcWidth: DeltaValue = null;
  let prevDcQuantile: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID,
      ruleId: DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
      version: DELTA_DONCHIAN_ADX_BREAKOUT_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const emaVal = emaStream ? emaStream.update(candle.close) : candle.close;
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream.update(candle.volume);
      const atrVal = atrStream ? atrStream.update(candle) : null;

      // Evaluate using prior N bars Donchian (`curDcHigh`, `curDcLow`) and shifted (`t-1`) compression state
      const res = evaluateDonchianAdxBreakoutBar(
        candle,
        curDcHigh,
        curDcLow,
        prevDcWidth,
        prevDcQuantile,
        emaVal,
        adxVal,
        volSmaVal,
        atrVal,
        regime,
        p,
      );

      // Compute current bar's dcWidth & advance shifted quantile + Donchian windows for bar t+1
      const currentDcWidth =
        isFiniteNumber(curDcHigh) && isFiniteNumber(curDcLow) && candle.close !== 0
          ? (curDcHigh - curDcLow) / candle.close
          : null;
      if (dcQuantileStream) {
        prevDcQuantile = dcQuantileStream.update(currentDcWidth);
      }
      prevDcWidth = currentDcWidth;
      curDcHigh = dcHighStream.update(candle.high);
      curDcLow = dcLowStream.update(candle.low);

      return {
        rawCondLong: res.rawLong,
        rawCondShort: res.rawShort,
        condLong: res.condLong,
        condShort: res.condShort,
      };
    },
  );
}
