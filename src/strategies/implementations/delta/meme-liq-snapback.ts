import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaRsi,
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
  StreamingRollingStdPop,
  StreamingRsi,
  StreamingSeededEwm,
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

export const DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID = 'meme_liq_snapback' as const;
export const DELTA_MEME_LIQ_SNAPBACK_RULE_ID = 'meme_liq_snapback' as const;
export const DELTA_MEME_LIQ_SNAPBACK_VERSION = '1.0.0' as const;

export type DeltaMemeLiqSnapbackParams = {
  readonly bb_period: number;
  readonly bb_std: number;
  readonly dc_period: number;
  readonly rsi_period: number;
  readonly rsi_os: number;
  readonly rsi_ob: number;
  readonly wick_ratio: number;
  readonly ema_filter: number;
  readonly adx_max: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaMemeLiqSnapbackIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly bbMid: readonly DeltaValue[];
  readonly bbUpper: readonly DeltaValue[];
  readonly bbLower: readonly DeltaValue[];
  readonly bbBandwidth: readonly DeltaValue[];
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaMemeLiqSnapbackParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaMemeLiqSnapbackParams {
  return normalizeDeltaRuleFromContract<DeltaMemeLiqSnapbackParams>(DELTA_MEME_LIQ_SNAPBACK_RULE_ID, raw, mode);
}

function evaluateMemeLiqSnapbackBar(
  candle: DeltaCandle,
  prevCandle: DeltaCandle | null,
  bbUpperVal: DeltaValue,
  prevBbUpperVal: DeltaValue,
  bbLowerVal: DeltaValue,
  prevBbLowerVal: DeltaValue,
  dcHighVal: DeltaValue,
  prevDcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  prevDcLowVal: DeltaValue,
  rsiVal: DeltaValue,
  prevRsiVal: DeltaValue,
  adxVal: DeltaValue,
  emaFilterVal: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaMemeLiqSnapbackParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const emaL = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaS = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  // Uses closed 4h EMA100 regime per strategies.py:L1348.
  const t4L = p.use_4h_trend ? regime.allowLong100 : true;
  const t4S = p.use_4h_trend ? regime.allowShort100 : true;

  const adxOk = p.adx_max < 100 ? isFiniteNumber(adxVal) && adxVal <= p.adx_max : true;

  const rng = candle.high - candle.low;
  const lowerWick = rng > 0 && Math.min(candle.open, candle.close) - candle.low >= p.wick_ratio * rng;
  const upperWick = rng > 0 && candle.high - Math.max(candle.open, candle.close) >= p.wick_ratio * rng;

  const prevRng = prevCandle ? prevCandle.high - prevCandle.low : 0;
  const lowerWickPrev =
    prevCandle !== null &&
    prevRng > 0 &&
    Math.min(prevCandle.open, prevCandle.close) - prevCandle.low >= p.wick_ratio * prevRng;
  const upperWickPrev =
    prevCandle !== null &&
    prevRng > 0 &&
    prevCandle.high - Math.max(prevCandle.open, prevCandle.close) >= p.wick_ratio * prevRng;

  const sweepL =
    (isFiniteNumber(bbLowerVal) && candle.low <= bbLowerVal) ||
    (isFiniteNumber(dcLowVal) && candle.low <= dcLowVal) ||
    (prevCandle !== null && isFiniteNumber(prevBbLowerVal) && prevCandle.low <= prevBbLowerVal) ||
    (prevCandle !== null && isFiniteNumber(prevDcLowVal) && prevCandle.low <= prevDcLowVal);

  const sweepS =
    (isFiniteNumber(bbUpperVal) && candle.high >= bbUpperVal) ||
    (isFiniteNumber(dcHighVal) && candle.high >= dcHighVal) ||
    (prevCandle !== null && isFiniteNumber(prevBbUpperVal) && prevCandle.high >= prevBbUpperVal) ||
    (prevCandle !== null && isFiniteNumber(prevDcHighVal) && prevCandle.high >= prevDcHighVal);

  const rsiL =
    (isFiniteNumber(rsiVal) && rsiVal <= p.rsi_os) || (isFiniteNumber(prevRsiVal) && prevRsiVal <= p.rsi_os);
  const rsiS =
    (isFiniteNumber(rsiVal) && rsiVal >= p.rsi_ob) || (isFiniteNumber(prevRsiVal) && prevRsiVal >= p.rsi_ob);

  const rejL =
    (candle.close > candle.open && isFiniteNumber(bbLowerVal) && candle.close > bbLowerVal) ||
    (lowerWick && isFiniteNumber(bbLowerVal) && candle.close > bbLowerVal) ||
    (lowerWickPrev && candle.close > candle.open);
  const rejS =
    (candle.close < candle.open && isFiniteNumber(bbUpperVal) && candle.close < bbUpperVal) ||
    (upperWick && isFiniteNumber(bbUpperVal) && candle.close < bbUpperVal) ||
    (upperWickPrev && candle.close < candle.open);

  const rawLong = sweepL && rsiL && rejL && emaL && adxOk;
  const rawShort = sweepS && rsiS && rejS && emaS && adxOk;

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
 * Offline batch evaluator for Delta `meme_liq_snapback` (`strategies.py:L1323-L1381`).
 */
export function evaluateDeltaMemeLiqSnapbackStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaMemeLiqSnapbackParams,
  DeltaMemeLiqSnapbackIndicators,
  typeof DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID,
  typeof DELTA_MEME_LIQ_SNAPBACK_RULE_ID,
  typeof DELTA_MEME_LIQ_SNAPBACK_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaMemeLiqSnapbackParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const bb = deltaBollingerBands(closes, p.bb_period, p.bb_std);
  const dc = deltaDonchian(candles, p.dc_period);
  const rsi = deltaRsi(closes, p.rsi_period);
  const adx14 = deltaAdx(candles, 14).adx;
  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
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
    const r = evaluateMemeLiqSnapbackBar(
      candles[i]!,
      i > 0 ? candles[i - 1]! : null,
      bb.bbUpper[i] ?? null,
      i > 0 ? (bb.bbUpper[i - 1] ?? null) : null,
      bb.bbLower[i] ?? null,
      i > 0 ? (bb.bbLower[i - 1] ?? null) : null,
      dc.dcHigh[i] ?? null,
      i > 0 ? (dc.dcHigh[i - 1] ?? null) : null,
      dc.dcLow[i] ?? null,
      i > 0 ? (dc.dcLow[i - 1] ?? null) : null,
      rsi[i] ?? null,
      i > 0 ? (rsi[i - 1] ?? null) : null,
      adx14[i] ?? null,
      emaFilterSeries[i] ?? null,
      atr14[i] ?? null,
      reg,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]! && reg.allowLong100;
    condShort[i] = r.rawShort && costAllowed[i]! && reg.allowShort100;
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID,
    ruleId: DELTA_MEME_LIQ_SNAPBACK_RULE_ID,
    version: DELTA_MEME_LIQ_SNAPBACK_VERSION,
    parameters: p,
    indicators: {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
      dcHigh: dc.dcHigh,
      dcLow: dc.dcLow,
      rsi,
      adx14,
      emaFilterSeries,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `meme_liq_snapback`.
 */
export function createDeltaMemeLiqSnapbackIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaMemeLiqSnapbackParams,
  typeof DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID,
  typeof DELTA_MEME_LIQ_SNAPBACK_RULE_ID,
  typeof DELTA_MEME_LIQ_SNAPBACK_VERSION
> {
  const p = normalizeDeltaMemeLiqSnapbackParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const bbMidStream = new StreamingRollingMean(p.bb_period);
  const bbStdStream = new StreamingRollingStdPop(p.bb_period);
  const dcHighStream = new StreamingRollingExtremum('max', p.dc_period);
  const dcLowStream = new StreamingRollingExtremum('min', p.dc_period);
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = p.adx_max < 100 ? new StreamingAdx(14) : null;
  const emaFilterStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevCandle: DeltaCandle | null = null;
  let prevBbUpper: DeltaValue = null;
  let prevBbLower: DeltaValue = null;
  let prevDcHigh: DeltaValue = null;
  let prevDcLow: DeltaValue = null;
  let prevRsi: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID,
      ruleId: DELTA_MEME_LIQ_SNAPBACK_RULE_ID,
      version: DELTA_MEME_LIQ_SNAPBACK_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const mid = bbMidStream.update(candle.close);
      const sd = bbStdStream.update(candle.close);
      const bbUpper = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid + p.bb_std * sd : null;
      const bbLower = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid - p.bb_std * sd : null;
      const dcHigh = dcHighStream.update(prevCandle ? prevCandle.high : null);
      const dcLow = dcLowStream.update(prevCandle ? prevCandle.low : null);
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream ? adxStream.update(candle) : null;
      const emaVal = emaFilterStream ? emaFilterStream.update(candle.close) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateMemeLiqSnapbackBar(
        candle,
        prevCandle,
        bbUpper,
        prevBbUpper,
        bbLower,
        prevBbLower,
        dcHigh,
        prevDcHigh,
        dcLow,
        prevDcLow,
        rsiVal,
        prevRsi,
        adxVal,
        emaVal,
        atrVal,
        regime,
        p,
      );

      prevCandle = candle;
      prevBbUpper = bbUpper;
      prevBbLower = bbLower;
      prevDcHigh = dcHigh;
      prevDcLow = dcLow;
      prevRsi = rsiVal;

      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
