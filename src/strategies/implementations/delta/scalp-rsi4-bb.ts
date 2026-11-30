import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaClosed4hRegime,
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

export const DELTA_SCALP_RSI4_BB_TEMPLATE_ID = 'scalp_rsi4_bb' as const;
export const DELTA_SCALP_RSI4_BB_RULE_ID = 'scalp_rsi4_bb' as const;
export const DELTA_SCALP_RSI4_BB_VERSION = '1.0.0' as const;

export type DeltaScalpRsi4BbParams = {
  readonly bb_period: number;
  readonly bb_std: number;
  readonly rsi_period: number;
  readonly rsi_os: number;
  readonly rsi_ob: number;
  readonly ema_filter: number;
  readonly adx_max: number;
  readonly bb_tol: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaScalpRsi4BbIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly bbMid: readonly DeltaValue[];
  readonly bbUpper: readonly DeltaValue[];
  readonly bbLower: readonly DeltaValue[];
  readonly bbBandwidth: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaScalpRsi4BbParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaScalpRsi4BbParams {
  return normalizeDeltaRuleFromContract<DeltaScalpRsi4BbParams>(DELTA_SCALP_RSI4_BB_RULE_ID, raw, mode);
}

function evaluateScalpRsi4BbBar(
  candle: DeltaCandle,
  prevLow: DeltaValue,
  prevHigh: DeltaValue,
  bbUpperVal: DeltaValue,
  prevBbUpperVal: DeltaValue,
  bbLowerVal: DeltaValue,
  prevBbLowerVal: DeltaValue,
  rsiVal: DeltaValue,
  prevRsiVal: DeltaValue,
  prev2RsiVal: DeltaValue,
  adxVal: DeltaValue,
  emaFilterVal: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaScalpRsi4BbParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const emaL = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaS = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  // Uses closed 4h EMA100 regime per strategies.py:L1195.
  const t4L = p.use_4h_trend ? regime.allowLong100 : true;
  const t4S = p.use_4h_trend ? regime.allowShort100 : true;

  const adxOk = p.adx_max < 100 ? isFiniteNumber(adxVal) && adxVal <= p.adx_max : true;

  const dipL =
    (isFiniteNumber(prevLow) && isFiniteNumber(prevBbLowerVal) && prevLow <= prevBbLowerVal * (1.0 + p.bb_tol)) ||
    (isFiniteNumber(bbLowerVal) && candle.low <= bbLowerVal * (1.0 + p.bb_tol));
  const dipS =
    (isFiniteNumber(prevHigh) && isFiniteNumber(prevBbUpperVal) && prevHigh >= prevBbUpperVal * (1.0 - p.bb_tol)) ||
    (isFiniteNumber(bbUpperVal) && candle.high >= bbUpperVal * (1.0 - p.bb_tol));

  const rsiRising = isFiniteNumber(rsiVal) && isFiniteNumber(prevRsiVal) && rsiVal > prevRsiVal;
  const rsiFalling = isFiniteNumber(rsiVal) && isFiniteNumber(prevRsiVal) && rsiVal < prevRsiVal;

  const rsiL =
    ((isFiniteNumber(prevRsiVal) && prevRsiVal <= p.rsi_os) ||
      (isFiniteNumber(prev2RsiVal) && prev2RsiVal <= p.rsi_os)) &&
    rsiRising;
  const rsiS =
    ((isFiniteNumber(prevRsiVal) && prevRsiVal >= p.rsi_ob) ||
      (isFiniteNumber(prev2RsiVal) && prev2RsiVal >= p.rsi_ob)) &&
    rsiFalling;

  const snapL = candle.close > candle.open && isFiniteNumber(bbLowerVal) && candle.close > bbLowerVal;
  const snapS = candle.close < candle.open && isFiniteNumber(bbUpperVal) && candle.close < bbUpperVal;

  const rawLong = dipL && rsiL && snapL && emaL && adxOk;
  const rawShort = dipS && rsiS && snapS && emaS && adxOk;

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
 * Offline batch evaluator for Delta `scalp_rsi4_bb` (`strategies.py:L1171-L1216`).
 */
export function evaluateDeltaScalpRsi4BbStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaScalpRsi4BbParams,
  DeltaScalpRsi4BbIndicators,
  typeof DELTA_SCALP_RSI4_BB_TEMPLATE_ID,
  typeof DELTA_SCALP_RSI4_BB_RULE_ID,
  typeof DELTA_SCALP_RSI4_BB_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaScalpRsi4BbParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const bb = deltaBollingerBands(closes, p.bb_period, p.bb_std);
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
    const r = evaluateScalpRsi4BbBar(
      candles[i]!,
      i > 0 ? candles[i - 1]!.low : null,
      i > 0 ? candles[i - 1]!.high : null,
      bb.bbUpper[i] ?? null,
      i > 0 ? (bb.bbUpper[i - 1] ?? null) : null,
      bb.bbLower[i] ?? null,
      i > 0 ? (bb.bbLower[i - 1] ?? null) : null,
      rsi[i] ?? null,
      i > 0 ? (rsi[i - 1] ?? null) : null,
      i > 1 ? (rsi[i - 2] ?? null) : null,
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
    templateId: DELTA_SCALP_RSI4_BB_TEMPLATE_ID,
    ruleId: DELTA_SCALP_RSI4_BB_RULE_ID,
    version: DELTA_SCALP_RSI4_BB_VERSION,
    parameters: p,
    indicators: {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `scalp_rsi4_bb`.
 */
export function createDeltaScalpRsi4BbIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaScalpRsi4BbParams,
  typeof DELTA_SCALP_RSI4_BB_TEMPLATE_ID,
  typeof DELTA_SCALP_RSI4_BB_RULE_ID,
  typeof DELTA_SCALP_RSI4_BB_VERSION
> {
  const p = normalizeDeltaScalpRsi4BbParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const bbMidStream = new StreamingRollingMean(p.bb_period);
  const bbStdStream = new StreamingRollingStdPop(p.bb_period);
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = p.adx_max < 100 ? new StreamingAdx(14) : null;
  const emaFilterStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevLow: DeltaValue = null;
  let prevHigh: DeltaValue = null;
  let prevBbUpper: DeltaValue = null;
  let prevBbLower: DeltaValue = null;
  let prevRsi: DeltaValue = null;
  let prev2Rsi: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_SCALP_RSI4_BB_TEMPLATE_ID,
      ruleId: DELTA_SCALP_RSI4_BB_RULE_ID,
      version: DELTA_SCALP_RSI4_BB_VERSION,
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
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream ? adxStream.update(candle) : null;
      const emaVal = emaFilterStream ? emaFilterStream.update(candle.close) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateScalpRsi4BbBar(
        candle,
        prevLow,
        prevHigh,
        bbUpper,
        prevBbUpper,
        bbLower,
        prevBbLower,
        rsiVal,
        prevRsi,
        prev2Rsi,
        adxVal,
        emaVal,
        atrVal,
        regime,
        p,
      );

      prevLow = candle.low;
      prevHigh = candle.high;
      prevBbUpper = bbUpper;
      prevBbLower = bbLower;
      prev2Rsi = prevRsi;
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
