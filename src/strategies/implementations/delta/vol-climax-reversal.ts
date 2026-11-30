import {
  assertSupportedDeltaTimeframe,
  assertValidSingleDeltaCandle,
  assertValidStrategyCandles,
  cloneFrozenDeltaCandle,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaClosed4hRegime,
  deltaEma,
  deltaInlineCostGate,
  deltaRsi,
  deltaRvol,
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
  StreamingClosed4hRegime,
  StreamingRollingMean,
  StreamingRollingStdPop,
  StreamingRsi,
  StreamingSeededEwm,
  StreamingSma,
  type ValidatedClosed4hMacroSource,
  buildDeltaSignalEvents,
  deltaSignalFromConditions,
  resolveAuthenticClosed4hMacroSource,
  toDeltaEntryEvent,
} from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaSignal,
  DeltaStrategyBarResult,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_VOL_CLIMAX_TEMPLATE_ID = 'vol_climax_reversal@2.0.0-delta' as const;
export const DELTA_VOL_CLIMAX_RULE_ID = 'vol_climax_reversal' as const;
export const DELTA_VOL_CLIMAX_VERSION = '2.0.0-delta' as const;

export type DeltaVolClimaxParams = {
  readonly climax_mult: number;
  readonly vol_ma_period: number;
  readonly wick_ratio: number;
  readonly bb_period: number;
  readonly bb_std: number;
  readonly rsi_period: number;
  readonly rsi_os: number;
  readonly rsi_ob: number;
  readonly ema_filter: number;
  readonly adx_max: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaVolClimaxIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly bbMid: readonly DeltaValue[];
  readonly bbUpper: readonly DeltaValue[];
  readonly bbLower: readonly DeltaValue[];
  readonly bbBandwidth: readonly DeltaValue[];
  readonly rvol: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaVolClimaxParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaVolClimaxParams {
  return normalizeDeltaRuleFromContract<DeltaVolClimaxParams>(DELTA_VOL_CLIMAX_RULE_ID, raw, mode);
}

function evaluateVolClimaxBar(
  c: DeltaCandle,
  prevCandle: DeltaCandle | null,
  bbUpper: DeltaValue,
  bbLower: DeltaValue,
  prevBbUpper: DeltaValue,
  prevBbLower: DeltaValue,
  rvolVal: DeltaValue,
  prevRvolVal: DeltaValue,
  rsiVal: DeltaValue,
  prevRsiVal: DeltaValue,
  adxVal: DeltaValue,
  emaVal: DeltaValue,
  atrVal: DeltaValue,
  allowLong4h: boolean,
  allowShort4h: boolean,
  p: DeltaVolClimaxParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const emaEnabled = p.ema_filter > 0;
  const emaL = emaEnabled ? isFiniteNumber(emaVal) && c.close > emaVal : true;
  const emaS = emaEnabled ? isFiniteNumber(emaVal) && c.close < emaVal : true;
  const adxOk = p.adx_max < 100 ? isFiniteNumber(adxVal) && adxVal <= p.adx_max : true;
  const climaxOk =
    (isFiniteNumber(rvolVal) && rvolVal >= p.climax_mult) ||
    (isFiniteNumber(prevRvolVal) && prevRvolVal >= p.climax_mult);

  const rawSpan = c.high - c.low;
  const rng = rawSpan > 0 ? rawSpan : null;
  const lowerWick = rng !== null && Math.min(c.open, c.close) - c.low >= p.wick_ratio * rng;
  const upperWick = rng !== null && c.high - Math.max(c.open, c.close) >= p.wick_ratio * rng;

  let lowerWickPrev = false;
  let upperWickPrev = false;
  if (prevCandle !== null) {
    const prevSpan = prevCandle.high - prevCandle.low;
    const prevRng = prevSpan > 0 ? prevSpan : null;
    if (prevRng !== null) {
      lowerWickPrev = Math.min(prevCandle.open, prevCandle.close) - prevCandle.low >= p.wick_ratio * prevRng;
      upperWickPrev = prevCandle.high - Math.max(prevCandle.open, prevCandle.close) >= p.wick_ratio * prevRng;
    }
  }

  const extL =
    (isFiniteNumber(bbLower) && c.low <= bbLower * 1.002) ||
    (prevCandle !== null && isFiniteNumber(prevBbLower) && prevCandle.low <= prevBbLower * 1.002) ||
    (isFiniteNumber(rsiVal) && rsiVal <= p.rsi_os) ||
    (isFiniteNumber(prevRsiVal) && prevRsiVal <= p.rsi_os);

  const extS =
    (isFiniteNumber(bbUpper) && c.high >= bbUpper * 0.998) ||
    (prevCandle !== null && isFiniteNumber(prevBbUpper) && prevCandle.high >= prevBbUpper * 0.998) ||
    (isFiniteNumber(rsiVal) && rsiVal >= p.rsi_ob) ||
    (isFiniteNumber(prevRsiVal) && prevRsiVal >= p.rsi_ob);

  const absL =
    (lowerWick && isFiniteNumber(bbLower) && c.close > bbLower) ||
    (c.close > c.open && rng !== null && c.close >= c.low + 0.55 * rng) ||
    (lowerWickPrev && c.close > c.open);

  const absS =
    (upperWick && isFiniteNumber(bbUpper) && c.close < bbUpper) ||
    (c.close < c.open && rng !== null && c.close <= c.high - 0.55 * rng) ||
    (upperWickPrev && c.close < c.open);

  const rawLong = climaxOk && extL && absL && emaL && adxOk;
  const rawShort = climaxOk && extS && absS && emaS && adxOk;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && c.close > 0 && atrVal / c.close >= p.cost_gate_mult * p.rt_cost
      : true;
  const t4L = p.use_4h_trend ? allowLong4h : true;
  const t4S = p.use_4h_trend ? allowShort4h : true;

  return {
    rawLong,
    rawShort,
    condLong: rawLong && costOk && t4L,
    condShort: rawShort && costOk && t4S,
  };
}

/**
 * Batch evaluator for Delta `vol_climax_reversal` (`strategies.py:L1530-L1584`).
 */
export function evaluateDeltaVolClimax(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<DeltaVolClimaxParams, DeltaVolClimaxIndicators> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  const p = normalizeDeltaVolClimaxParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const bb = deltaBollingerBands(closes, p.bb_period, p.bb_std);
  const rvol = deltaRvol(candles, p.vol_ma_period);
  const rsi = deltaRsi(closes, p.rsi_period);
  const adx14 = deltaAdx(candles, 14).adx;
  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
  const atr14 = p.cost_gate_mult > 0 ? deltaAtr(candles, 14) : new Array<DeltaValue>(len).fill(null);
  const costAllowed = deltaInlineCostGate(candles, {
    rtCost: p.rt_cost,
    multiplier: p.cost_gate_mult,
    atrPeriod: 14,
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
        ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
        macroGapPolicy,
      })
    : null;

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  const condLong = new Array<boolean>(len);
  const condShort = new Array<boolean>(len);

  for (let i = 0; i < len; i++) {
    const r = evaluateVolClimaxBar(
      candles[i]!,
      i > 0 ? candles[i - 1]! : null,
      bb.bbUpper[i] ?? null,
      bb.bbLower[i] ?? null,
      i > 0 ? (bb.bbUpper[i - 1] ?? null) : null,
      i > 0 ? (bb.bbLower[i - 1] ?? null) : null,
      rvol[i] ?? null,
      i > 0 ? (rvol[i - 1] ?? null) : null,
      rsi[i] ?? null,
      i > 0 ? (rsi[i - 1] ?? null) : null,
      adx14[i] ?? null,
      emaFilterSeries[i] ?? null,
      atr14[i] ?? null,
      regime4h ? regime4h[i]!.allowLong100 : true,
      regime4h ? regime4h[i]!.allowShort100 : true,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    const costOk = costAllowed[i]!;
    condLong[i] = r.rawLong && costOk && (regime4h ? regime4h[i]!.allowLong100 : true);
    condShort[i] = r.rawShort && costOk && (regime4h ? regime4h[i]!.allowShort100 : true);
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_VOL_CLIMAX_TEMPLATE_ID,
    ruleId: DELTA_VOL_CLIMAX_RULE_ID,
    version: DELTA_VOL_CLIMAX_VERSION,
    parameters: p,
    indicators: {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
      rvol,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `vol_climax_reversal@2.0.0-delta`.
 */
export function createDeltaVolClimaxIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<DeltaVolClimaxParams> {
  const tfMin = assertSupportedDeltaTimeframe(timeframeMinutes);
  const gapPolicy = options?.gapPolicy ?? 'ALLOW_GAPS';
  const macroGapPolicy = options?.macroGapPolicy ?? 'ALLOW_GAPS';
  const p = normalizeDeltaVolClimaxParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const bbSma = new StreamingSma(p.bb_period);
  const bbStd = new StreamingRollingStdPop(p.bb_period, p.bb_period);
  const volMean = new StreamingRollingMean(p.vol_ma_period, p.vol_ma_period);
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = p.adx_max < 100 ? new StreamingAdx(14) : null;
  const emaStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;
  const macroStream = p.use_4h_trend
    ? new StreamingClosed4hRegime(tfMin, 100, {
        macroGapPolicy,
        ...(options?.externalMacroSource !== undefined ? { externalSource: options.externalMacroSource } : {}),
        ...(options?.maxPendingIncrementalBars !== undefined
          ? { maxPendingIncrementalBars: options.maxPendingIncrementalBars }
          : {}),
      })
    : null;

  let prevCandle: DeltaCandle | null = null;
  let prevUnused4h: DeltaCandle | null = null;
  let prevBbUpper: DeltaValue = null;
  let prevBbLower: DeltaValue = null;
  let prevRvol: DeltaValue = null;
  let prevRsi: DeltaValue = null;
  let prevLong = false;
  let prevShort = false;

  const pushCandle = (
    candle: DeltaCandle,
    closed4hBars?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): DeltaStrategyBarResult => {
    // Validate input and macro state BEFORE cloning or mutating any indicator buffer.
    assertValidSingleDeltaCandle(candle, prevCandle, tfMin, { gapPolicy, label: 'strategy' });
    if (closed4hBars !== undefined && macroStream === null) {
      resolveAuthenticClosed4hMacroSource(closed4hBars, macroGapPolicy);
    }
    const safeCandle = cloneFrozenDeltaCandle(candle);
    const regime = macroStream ? macroStream.update(safeCandle, closed4hBars) : null;

    const mid = bbSma.update(safeCandle.close);
    const std = bbStd.update(safeCandle.close);
    const bbUpper = isFiniteNumber(mid) && isFiniteNumber(std) ? mid + p.bb_std * std : null;
    const bbLower = isFiniteNumber(mid) && isFiniteNumber(std) ? mid - p.bb_std * std : null;

    const vMa = volMean.update(safeCandle.volume);
    const rvolVal = isFiniteNumber(vMa) && vMa > 0 ? safeCandle.volume / vMa : null;
    const rsiVal = rsiStream.update(safeCandle.close);
    const adxVal = adxStream ? adxStream.update(safeCandle) : null;
    const emaVal = emaStream ? emaStream.update(safeCandle.close) : null;
    const atrVal = atrStream ? atrStream.update(safeCandle) : null;

    const r = evaluateVolClimaxBar(
      safeCandle,
      prevCandle,
      bbUpper,
      bbLower,
      prevBbUpper,
      prevBbLower,
      rvolVal,
      prevRvol,
      rsiVal,
      prevRsi,
      adxVal,
      emaVal,
      atrVal,
      regime ? regime.allowLong100 : true,
      regime ? regime.allowShort100 : true,
      p,
    );

    const longEdge = r.condLong && !prevLong;
    const shortEdge = r.condShort && !prevShort;
    const signal: DeltaSignal = longEdge ? 1 : shortEdge ? -1 : 0;

    prevLong = r.condLong;
    prevShort = r.condShort;
    prevCandle = safeCandle;
    prevBbUpper = bbUpper;
    prevBbLower = bbLower;
    prevRvol = rvolVal;
    prevRsi = rsiVal;

    return {
      openTimeMs: safeCandle.openTimeMs,
      closeTimeMs: safeCandle.closeTimeMs,
      rawCondLong: r.rawLong,
      rawCondShort: r.rawShort,
      condLong: r.condLong,
      condShort: r.condShort,
      signal,
      entryEvent: toDeltaEntryEvent(signal),
      exitEvent: 'NONE',
      requestsPositionExit: false,
    };
  };

  return {
    templateId: DELTA_VOL_CLIMAX_TEMPLATE_ID,
    ruleId: DELTA_VOL_CLIMAX_RULE_ID,
    version: DELTA_VOL_CLIMAX_VERSION,
    parameters: p,
    pushCandle,
    pushChunk(candles, closed4hBars) {
      let cursor = prevCandle;
      for (let i = 0; i < candles.length; i++) {
        assertValidSingleDeltaCandle(candles[i]!, cursor, tfMin, { gapPolicy, label: 'strategy' });
        cursor = candles[i]!;
      }
      if (macroStream) {
        macroStream.validateExternalInputForUpdate(closed4hBars);
      } else if (closed4hBars !== undefined) {
        resolveAuthenticClosed4hMacroSource(closed4hBars, macroGapPolicy);
      }
      return candles.map((c) => pushCandle(c, closed4hBars));
    },
    ingestClosed4hBar(bar4h: DeltaCandle) {
      if (macroStream) {
        macroStream.ingestClosed4hBar(bar4h);
        return;
      }
      assertValidSingleDeltaCandle(bar4h, prevUnused4h, 240, { gapPolicy: macroGapPolicy, label: 'macro_4h' });
      prevUnused4h = cloneFrozenDeltaCandle(bar4h);
    },
  };
}
