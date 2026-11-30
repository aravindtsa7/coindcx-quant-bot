import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAtr,
  deltaBollingerBands,
  deltaClosed4hRegime,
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
  StreamingAtr,
  StreamingRollingStdPop,
  StreamingRsi,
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

export const DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID = 'bb_rsi_snapback' as const;
export const DELTA_BB_RSI_SNAPBACK_RULE_ID = 'bb_rsi_snapback' as const;
export const DELTA_BB_RSI_SNAPBACK_VERSION = '1.0.0' as const;

export type DeltaBbRsiSnapbackParams = {
  readonly bb_period: number;
  readonly bb_std: number;
  readonly rsi_period: number;
  readonly rsi_os: number;
  readonly rsi_ob: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaBbRsiSnapbackIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly bbMid: readonly DeltaValue[];
  readonly bbUpper: readonly DeltaValue[];
  readonly bbLower: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaBbRsiSnapbackParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaBbRsiSnapbackParams {
  return normalizeDeltaRuleFromContract<DeltaBbRsiSnapbackParams>(DELTA_BB_RSI_SNAPBACK_RULE_ID, raw, mode);
}

function evaluateBbRsiSnapbackBar(
  candle: DeltaCandle,
  prev1Close: DeltaValue,
  prev1Low: DeltaValue,
  prev2Low: DeltaValue,
  prev1High: DeltaValue,
  prev2High: DeltaValue,
  bbLower: DeltaValue,
  prev1BbLower: DeltaValue,
  prev2BbLower: DeltaValue,
  bbUpper: DeltaValue,
  prev1BbUpper: DeltaValue,
  prev2BbUpper: DeltaValue,
  prev1Rsi: DeltaValue,
  prev2Rsi: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaBbRsiSnapbackParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const stretchLow =
    (isFiniteNumber(prev1Low) && isFiniteNumber(prev1BbLower) && prev1Low <= prev1BbLower) ||
    (isFiniteNumber(prev2Low) && isFiniteNumber(prev2BbLower) && prev2Low <= prev2BbLower);
  const stretchRsiOs =
    (isFiniteNumber(prev1Rsi) && prev1Rsi <= p.rsi_os) ||
    (isFiniteNumber(prev2Rsi) && prev2Rsi <= p.rsi_os);

  const stretchHigh =
    (isFiniteNumber(prev1High) && isFiniteNumber(prev1BbUpper) && prev1High >= prev1BbUpper) ||
    (isFiniteNumber(prev2High) && isFiniteNumber(prev2BbUpper) && prev2High >= prev2BbUpper);
  const stretchRsiOb =
    (isFiniteNumber(prev1Rsi) && prev1Rsi >= p.rsi_ob) ||
    (isFiniteNumber(prev2Rsi) && prev2Rsi >= p.rsi_ob);

  const revLong =
    isFiniteNumber(bbLower) &&
    isFiniteNumber(prev1Close) &&
    candle.close > bbLower &&
    candle.close > candle.open &&
    candle.close > prev1Close;
  const revShort =
    isFiniteNumber(bbUpper) &&
    isFiniteNumber(prev1Close) &&
    candle.close < bbUpper &&
    candle.close < candle.open &&
    candle.close < prev1Close;

  const rawLong = stretchLow && stretchRsiOs && revLong;
  const rawShort = stretchHigh && stretchRsiOb && revShort;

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
 * Batch evaluator for Delta `bb_rsi_snapback` (`strategies.py:L744-L778`).
 * Evaluates independent 2-bar lookback (`t-1` OR `t-2`) for both band breach and RSI extreme.
 */
export function evaluateDeltaBbRsiSnapback(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaBbRsiSnapbackParams,
  DeltaBbRsiSnapbackIndicators,
  typeof DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID,
  typeof DELTA_BB_RSI_SNAPBACK_RULE_ID,
  typeof DELTA_BB_RSI_SNAPBACK_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaBbRsiSnapbackParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
  }

  const bb = deltaBollingerBands(closes, p.bb_period, p.bb_std);
  const rsiSeries = deltaRsi(closes, p.rsi_period);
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
    const r = evaluateBbRsiSnapbackBar(
      candles[i]!,
      i >= 1 ? candles[i - 1]!.close : null,
      i >= 1 ? candles[i - 1]!.low : null,
      i >= 2 ? candles[i - 2]!.low : null,
      i >= 1 ? candles[i - 1]!.high : null,
      i >= 2 ? candles[i - 2]!.high : null,
      bb.bbLower[i] ?? null,
      i >= 1 ? (bb.bbLower[i - 1] ?? null) : null,
      i >= 2 ? (bb.bbLower[i - 2] ?? null) : null,
      bb.bbUpper[i] ?? null,
      i >= 1 ? (bb.bbUpper[i - 1] ?? null) : null,
      i >= 2 ? (bb.bbUpper[i - 2] ?? null) : null,
      i >= 1 ? (rsiSeries[i - 1] ?? null) : null,
      i >= 2 ? (rsiSeries[i - 2] ?? null) : null,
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
    templateId: DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID,
    ruleId: DELTA_BB_RSI_SNAPBACK_RULE_ID,
    version: DELTA_BB_RSI_SNAPBACK_VERSION,
    parameters: p,
    indicators: {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      rsi: rsiSeries,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `bb_rsi_snapback`.
 */
export function createDeltaBbRsiSnapbackIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaBbRsiSnapbackParams,
  typeof DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID,
  typeof DELTA_BB_RSI_SNAPBACK_RULE_ID,
  typeof DELTA_BB_RSI_SNAPBACK_VERSION
> {
  const p = normalizeDeltaBbRsiSnapbackParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const bbSma = new StreamingSma(p.bb_period);
  const bbStd = new StreamingRollingStdPop(p.bb_period, p.bb_period);
  const rsiStream = new StreamingRsi(p.rsi_period);
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prev1Close: DeltaValue = null;
  let prev1Low: DeltaValue = null;
  let prev2Low: DeltaValue = null;
  let prev1High: DeltaValue = null;
  let prev2High: DeltaValue = null;
  let prev1BbLower: DeltaValue = null;
  let prev2BbLower: DeltaValue = null;
  let prev1BbUpper: DeltaValue = null;
  let prev2BbUpper: DeltaValue = null;
  let prev1Rsi: DeltaValue = null;
  let prev2Rsi: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID,
      ruleId: DELTA_BB_RSI_SNAPBACK_RULE_ID,
      version: DELTA_BB_RSI_SNAPBACK_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const mid = bbSma.update(candle.close);
      const std = bbStd.update(candle.close);
      let bbUpper: DeltaValue = null;
      let bbLower: DeltaValue = null;
      if (isFiniteNumber(mid) && isFiniteNumber(std)) {
        bbUpper = mid + p.bb_std * std;
        bbLower = mid - p.bb_std * std;
      }
      const rsiVal = rsiStream.update(candle.close);
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const res = evaluateBbRsiSnapbackBar(
        candle,
        prev1Close,
        prev1Low,
        prev2Low,
        prev1High,
        prev2High,
        bbLower,
        prev1BbLower,
        prev2BbLower,
        bbUpper,
        prev1BbUpper,
        prev2BbUpper,
        prev1Rsi,
        prev2Rsi,
        atrVal,
        regime,
        p,
      );

      prev1Close = candle.close;
      prev2Low = prev1Low;
      prev1Low = candle.low;
      prev2High = prev1High;
      prev1High = candle.high;
      prev2BbLower = prev1BbLower;
      prev1BbLower = bbLower;
      prev2BbUpper = prev1BbUpper;
      prev1BbUpper = bbUpper;
      prev2Rsi = prev1Rsi;
      prev1Rsi = rsiVal;

      return {
        rawCondLong: res.rawLong,
        rawCondShort: res.rawShort,
        condLong: res.condLong,
        condShort: res.condShort,
      };
    },
  );
}
