import {
  assertSupportedDeltaTimeframe,
  assertValidSingleDeltaCandle,
  assertValidStrategyCandles,
  cloneFrozenDeltaCandle,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaRsi,
  deltaRvol,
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
  StreamingRsi,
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

export const DELTA_SFP_TEMPLATE_ID = 'liquidity_sweep_sfp@2.0.0-delta' as const;
export const DELTA_SFP_RULE_ID = 'liquidity_sweep_sfp' as const;
export const DELTA_SFP_VERSION = '2.0.0-delta' as const;
export { DELTA_SFP_DEFAULT_RT_COST };

export type DeltaSfpParams = {
  readonly swing_lookback: number;
  readonly max_pierce_atr: number;
  readonly wick_ratio: number;
  readonly rvol_min: number;
  readonly rsi_period: number;
  readonly rsi_max_long: number;
  readonly rsi_min_short: number;
  readonly use_cost_gate: boolean;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaSfpIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly ssl: readonly DeltaValue[];
  readonly bsl: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
  readonly rvol: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
}

export function normalizeDeltaSfpParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaSfpParams {
  return normalizeDeltaRuleFromContract<DeltaSfpParams>(DELTA_SFP_RULE_ID, raw, mode);
}

function evaluateSfpBar(
  c: DeltaCandle,
  ssl: DeltaValue,
  bsl: DeltaValue,
  atrVal: DeltaValue,
  rvolVal: DeltaValue,
  rsiVal: DeltaValue,
  allowLong4h: boolean,
  allowShort4h: boolean,
  p: DeltaSfpParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const span = c.high - c.low;
  let rawLong = false;
  let rawShort = false;

  if (span > 0 && isFiniteNumber(rvolVal) && rvolVal >= p.rvol_min && isFiniteNumber(atrVal) && isFiniteNumber(rsiVal)) {
    const depth = p.max_pierce_atr * atrVal;
    const minWick = p.wick_ratio * span;
    if (isFiniteNumber(ssl)) {
      const lowerWick = Math.min(c.open, c.close) - c.low;
      rawLong =
        c.low < ssl &&
        ssl - c.low <= depth &&
        c.close > ssl &&
        lowerWick >= minWick &&
        rsiVal <= p.rsi_max_long;
    }
    if (isFiniteNumber(bsl)) {
      const upperWick = c.high - Math.max(c.open, c.close);
      rawShort =
        c.high > bsl &&
        c.high - bsl <= depth &&
        c.close < bsl &&
        upperWick >= minWick &&
        rsiVal >= p.rsi_min_short;
    }
  }

  let condLong = rawLong;
  let condShort = rawShort;
  if (p.use_cost_gate) {
    // Delta evaluates `atr14 / close >= cost_gate_mult * rt_cost` without zero-mult bypass on NaN ATR.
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
 * Batch evaluator for Delta `liquidity_sweep_sfp` (`strategies.py:L605-626, L640-650`).
 */
export function evaluateDeltaSfp(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<DeltaSfpParams, DeltaSfpIndicators> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  const p = normalizeDeltaSfpParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const { dcLow: ssl, dcHigh: bsl } = deltaDonchian(candles, p.swing_lookback);
  const atr14 = deltaAtr(candles, 14);
  const rvol = deltaRvol(candles, 20);
  const rsi = deltaRsi(closes, p.rsi_period);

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
    const r = evaluateSfpBar(
      candles[i]!,
      ssl[i] ?? null,
      bsl[i] ?? null,
      atr14[i] ?? null,
      rvol[i] ?? null,
      rsi[i] ?? null,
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
    templateId: DELTA_SFP_TEMPLATE_ID,
    ruleId: DELTA_SFP_RULE_ID,
    version: DELTA_SFP_VERSION,
    parameters: p,
    indicators: { ssl, bsl, atr14, rvol, rsi },
    rawCondLong,
    rawCondShort,
    condLong,
    condShort,
    signal,
    events,
  };
}

/**
 * Bounded O(1)-per-bar incremental evaluator for Delta `liquidity_sweep_sfp@2.0.0-delta`.
 */
export function createDeltaSfpIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<DeltaSfpParams> {
  const tfMin = assertSupportedDeltaTimeframe(timeframeMinutes);
  const gapPolicy = options?.gapPolicy ?? 'ALLOW_GAPS';
  const macroGapPolicy = options?.macroGapPolicy ?? 'ALLOW_GAPS';
  const p = normalizeDeltaSfpParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const sslStream = new StreamingRollingExtremum('min', p.swing_lookback, p.swing_lookback);
  const bslStream = new StreamingRollingExtremum('max', p.swing_lookback, p.swing_lookback);
  const atrStream = new StreamingAtr(14);
  const volMeanStream = new StreamingRollingMean(20, 20);
  const rsiStream = new StreamingRsi(p.rsi_period);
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
  let prevLong = false;
  let prevShort = false;
  let prevSsl: DeltaValue = null;
  let prevBsl: DeltaValue = null;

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

    // Prior-N Donchian excludes current bar: observe window value computed AFTER prevCandle, BEFORE current candle
    const ssl = prevSsl;
    const bsl = prevBsl;
    const atrVal = atrStream.update(safeCandle);
    const volMa = volMeanStream.update(safeCandle.volume);
    const rvolVal = isFiniteNumber(volMa) && volMa > 0 ? safeCandle.volume / volMa : null;
    const rsiVal = rsiStream.update(safeCandle.close);

    const r = evaluateSfpBar(
      safeCandle,
      ssl,
      bsl,
      atrVal,
      rvolVal,
      rsiVal,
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
    prevSsl = sslStream.update(safeCandle.low);
    prevBsl = bslStream.update(safeCandle.high);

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
    templateId: DELTA_SFP_TEMPLATE_ID,
    ruleId: DELTA_SFP_RULE_ID,
    version: DELTA_SFP_VERSION,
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
