import {
  assertSupportedDeltaTimeframe,
  assertValidSingleDeltaCandle,
  assertValidStrategyCandles,
  cloneFrozenDeltaCandle,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaRollingMax,
  deltaRollingMin,
  deltaRvol,
  deltaShift,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaValue,
} from '../../core/delta-indicators';
import {
  DELTA_SFP_DEFAULT_RT_COST,
  type DeltaParameterValidationMode,
  normalizeDeltaRuleFromContract,
} from '../../core/delta-parameter-contracts';
import {
  StreamingAtr,
  StreamingClosed4hRegime,
  StreamingRollingExtremum,
  StreamingRollingMean,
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

export const DELTA_MSS_TEMPLATE_ID = 'liquidity_sweep_mss@2.0.0-delta' as const;
export const DELTA_MSS_RULE_ID = 'liquidity_sweep_mss' as const;
export const DELTA_MSS_VERSION = '2.0.0-delta' as const;
export const DELTA_MSS_DEFAULT_RT_COST = DELTA_SFP_DEFAULT_RT_COST; // 0.001226

export type DeltaMssParams = {
  readonly swing_lookback: number;
  readonly sweep_window: number;
  readonly body_ratio: number;
  readonly rvol_min: number;
  readonly use_cost_gate: boolean;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaMssIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly sslPrior: readonly DeltaValue[];
  readonly bslPrior: readonly DeltaValue[];
  readonly sweepLow: readonly DeltaValue[];
  readonly sweepHigh: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
  readonly rvol: readonly DeltaValue[];
}

export function normalizeDeltaMssParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaMssParams {
  return normalizeDeltaRuleFromContract<DeltaMssParams>(DELTA_MSS_RULE_ID, raw, mode);
}

function evaluateMssBar(
  c: DeltaCandle,
  prevCandle: DeltaCandle | null,
  sslPrior: DeltaValue,
  bslPrior: DeltaValue,
  sweepLow: DeltaValue,
  sweepHigh: DeltaValue,
  atrVal: DeltaValue,
  rvolVal: DeltaValue,
  allowLong4h: boolean,
  allowShort4h: boolean,
  p: DeltaMssParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const span = c.high - c.low;
  let rawLong = false;
  let rawShort = false;

  if (span > 0 && prevCandle !== null && isFiniteNumber(rvolVal) && rvolVal >= p.rvol_min) {
    const bodyMin = p.body_ratio * span;
    if (isFiniteNumber(sslPrior) && isFiniteNumber(sweepLow)) {
      rawLong =
        sweepLow < sslPrior &&
        c.close > c.open &&
        c.close > sslPrior &&
        c.close > prevCandle.high &&
        c.close - c.open >= bodyMin;
    }
    if (isFiniteNumber(bslPrior) && isFiniteNumber(sweepHigh)) {
      rawShort =
        sweepHigh > bslPrior &&
        c.close < c.open &&
        c.close < bslPrior &&
        c.close < prevCandle.low &&
        c.open - c.close >= bodyMin;
    }
  }

  let condLong = rawLong;
  let condShort = rawShort;
  if (p.use_cost_gate) {
    const allowed = isFiniteNumber(atrVal) && c.close > 0 && atrVal / c.close >= p.cost_gate_mult * p.rt_cost;
    condLong = condLong && allowed;
    condShort = condShort && allowed;
  }
  if (p.use_4h_trend) {
    condLong = condLong && allowLong4h;
    condShort = condShort && allowShort4h;
  }
  return { rawLong, rawShort, condLong, condShort };
}

/**
 * Batch evaluator for Delta `liquidity_sweep_mss` (`strategies.py:L605-615, L627-650`).
 * Preserves BOTH prior-swing shifts (`ssl_prior = ssl.shift(1)`) and current-bar-inclusive sweep window.
 */
export function evaluateDeltaMss(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<DeltaMssParams, DeltaMssIndicators> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  const p = normalizeDeltaMssParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const highs = new Array<number>(len);
  const lows = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    highs[i] = candles[i]!.high;
    lows[i] = candles[i]!.low;
  }

  const dc = deltaDonchian(candles, p.swing_lookback);
  const sslPrior = deltaShift(dc.dcLow, 1);
  const bslPrior = deltaShift(dc.dcHigh, 1);
  const sweepLow = deltaRollingMin(lows, p.sweep_window, p.sweep_window);
  const sweepHigh = deltaRollingMax(highs, p.sweep_window, p.sweep_window);
  const atr14 = deltaAtr(candles, 14);
  const rvol = deltaRvol(candles, 20);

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
    const r = evaluateMssBar(
      candles[i]!,
      i > 0 ? candles[i - 1]! : null,
      sslPrior[i] ?? null,
      bslPrior[i] ?? null,
      sweepLow[i] ?? null,
      sweepHigh[i] ?? null,
      atr14[i] ?? null,
      rvol[i] ?? null,
      regime4h ? regime4h[i]!.allowLong100 : true,
      regime4h ? regime4h[i]!.allowShort100 : true,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.condLong;
    condShort[i] = r.condShort;
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_MSS_TEMPLATE_ID,
    ruleId: DELTA_MSS_RULE_ID,
    version: DELTA_MSS_VERSION,
    parameters: p,
    indicators: { sslPrior, bslPrior, sweepLow, sweepHigh, atr14, rvol },
    rawCondLong,
    rawCondShort,
    condLong,
    condShort,
    signal,
    events,
  };
}

/**
 * Bounded O(1)-per-bar incremental evaluator for Delta `liquidity_sweep_mss@2.0.0-delta`.
 */
export function createDeltaMssIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<DeltaMssParams> {
  const tfMin = assertSupportedDeltaTimeframe(timeframeMinutes);
  const gapPolicy = options?.gapPolicy ?? 'ALLOW_GAPS';
  const macroGapPolicy = options?.macroGapPolicy ?? 'ALLOW_GAPS';
  const p = normalizeDeltaMssParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const swingLowStream = new StreamingRollingExtremum('min', p.swing_lookback, p.swing_lookback);
  const swingHighStream = new StreamingRollingExtremum('max', p.swing_lookback, p.swing_lookback);
  const sweepLowStream = new StreamingRollingExtremum('min', p.sweep_window, p.sweep_window);
  const sweepHighStream = new StreamingRollingExtremum('max', p.sweep_window, p.sweep_window);
  const atrStream = new StreamingAtr(14);
  const volMeanStream = new StreamingRollingMean(20, 20);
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
  let sslDelay1: DeltaValue = null;
  let sslDelay2: DeltaValue = null;
  let bslDelay1: DeltaValue = null;
  let bslDelay2: DeltaValue = null;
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

    // sslPrior at bar t equals rolling_min(swing_lookback) after bar t-2 (= shift(1) of Donchian shift(1)).
    const sslPrior = sslDelay2;
    const bslPrior = bslDelay2;
    const sweepLow = sweepLowStream.update(safeCandle.low);
    const sweepHigh = sweepHighStream.update(safeCandle.high);
    const atrVal = atrStream.update(safeCandle);
    const volMa = volMeanStream.update(safeCandle.volume);
    const rvolVal = isFiniteNumber(volMa) && volMa > 0 ? safeCandle.volume / volMa : null;

    const r = evaluateMssBar(
      safeCandle,
      prevCandle,
      sslPrior,
      bslPrior,
      sweepLow,
      sweepHigh,
      atrVal,
      rvolVal,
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

    sslDelay2 = sslDelay1;
    bslDelay2 = bslDelay1;
    sslDelay1 = swingLowStream.update(safeCandle.low);
    bslDelay1 = swingHighStream.update(safeCandle.high);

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
    templateId: DELTA_MSS_TEMPLATE_ID,
    ruleId: DELTA_MSS_RULE_ID,
    version: DELTA_MSS_VERSION,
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
