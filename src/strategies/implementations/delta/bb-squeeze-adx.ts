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
  deltaRollingMin,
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
  StreamingClosed4hRegime,
  StreamingRollingExtremum,
  StreamingRollingQuantile,
  StreamingRollingStdPop,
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

export const DELTA_BB_SQUEEZE_TEMPLATE_ID = 'bb_squeeze_adx@2.0.0-delta' as const;
export const DELTA_BB_SQUEEZE_RULE_ID = 'bb_squeeze_adx' as const;
export const DELTA_BB_SQUEEZE_VERSION = '2.0.0-delta' as const;

export type DeltaBbSqueezeParams = {
  readonly bb_period: number;
  readonly bb_std: number;
  readonly adx_min: number;
  readonly adx_rising: boolean;
  readonly vol_mult: number;
  readonly body_ratio: number;
  readonly ema_filter: number;
  readonly squeeze_q: number;
  readonly squeeze_lookback: number;
  readonly bbw_expanding: boolean;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaBbSqueezeIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly bbMid: readonly DeltaValue[];
  readonly bbUpper: readonly DeltaValue[];
  readonly bbLower: readonly DeltaValue[];
  readonly bbBandwidth: readonly DeltaValue[];
  readonly bwQuantilePrior: readonly DeltaValue[];
  readonly minBbwPrior: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaBbSqueezeParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaBbSqueezeParams {
  return normalizeDeltaRuleFromContract<DeltaBbSqueezeParams>(DELTA_BB_SQUEEZE_RULE_ID, raw, mode);
}

function evaluateBbSqueezeBar(
  c: DeltaCandle,
  bbUpper: DeltaValue,
  bbLower: DeltaValue,
  bbw: DeltaValue,
  prevBbw: DeltaValue,
  minBbwPrior: DeltaValue,
  bwQuantilePrior: DeltaValue,
  adxVal: DeltaValue,
  prevAdxVal: DeltaValue,
  volSma20Val: DeltaValue,
  emaVal: DeltaValue,
  atrVal: DeltaValue,
  allowLong4h: boolean,
  allowShort4h: boolean,
  p: DeltaBbSqueezeParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const squeeze =
    p.squeeze_q < 1.0
      ? isFiniteNumber(minBbwPrior) && isFiniteNumber(bwQuantilePrior) && minBbwPrior < bwQuantilePrior
      : true;

  const bbwExp = p.bbw_expanding
    ? isFiniteNumber(bbw) && isFiniteNumber(prevBbw) && bbw > prevBbw
    : true;

  const adxRise = p.adx_rising
    ? isFiniteNumber(adxVal) && isFiniteNumber(prevAdxVal) && adxVal > prevAdxVal
    : true;

  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min && adxRise;
  const volOk = isFiniteNumber(volSma20Val) && c.volume >= p.vol_mult * volSma20Val;

  const span = c.high - c.low;
  const bodyOk =
    p.body_ratio > 0 ? span > 0 && Math.abs(c.close - c.open) >= p.body_ratio * span : true;

  const emaEnabled = p.ema_filter > 0;
  const emaL = emaEnabled ? isFiniteNumber(emaVal) && c.close > emaVal : true;
  const emaS = emaEnabled ? isFiniteNumber(emaVal) && c.close < emaVal : true;

  // IMPORTANT: Pinned Delta source (strategies.py:L696-697) does NOT enforce close > open or close < open.
  const rawLong =
    isFiniteNumber(bbUpper) &&
    c.close > bbUpper &&
    squeeze &&
    bbwExp &&
    adxOk &&
    volOk &&
    bodyOk &&
    emaL;

  const rawShort =
    isFiniteNumber(bbLower) &&
    c.close < bbLower &&
    squeeze &&
    bbwExp &&
    adxOk &&
    volOk &&
    bodyOk &&
    emaS;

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
 * Batch evaluator for Delta `bb_squeeze_adx` (`strategies.py:L652-L699`).
 */
export function evaluateDeltaBbSqueeze(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<DeltaBbSqueezeParams, DeltaBbSqueezeIndicators> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  const p = normalizeDeltaBbSqueezeParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const bb = deltaBollingerBands(closes, p.bb_period, p.bb_std);
  const emaFilterSeries =
    p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : closes.slice();
  const adx14 = deltaAdx(candles, 14).adx;
  const volSma20 = deltaSma(volumes, 20);
  const atr14 = p.cost_gate_mult > 0 ? deltaAtr(candles, 14) : new Array<DeltaValue>(len).fill(null);
  const costAllowed = deltaInlineCostGate(candles, {
    rtCost: p.rt_cost,
    multiplier: p.cost_gate_mult,
    atrPeriod: 14,
  });

  const bwQuantilePrior =
    p.squeeze_q < 1.0
      ? deltaShift(deltaRollingQuantile(bb.bbBandwidth, 50, p.squeeze_q, 50), 1)
      : new Array<DeltaValue>(len).fill(null);
  const minBbwPrior =
    p.squeeze_q < 1.0
      ? deltaRollingMin(deltaShift(bb.bbBandwidth, 1), p.squeeze_lookback, 1)
      : new Array<DeltaValue>(len).fill(null);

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
    const r = evaluateBbSqueezeBar(
      candles[i]!,
      bb.bbUpper[i] ?? null,
      bb.bbLower[i] ?? null,
      bb.bbBandwidth[i] ?? null,
      i > 0 ? (bb.bbBandwidth[i - 1] ?? null) : null,
      minBbwPrior[i] ?? null,
      bwQuantilePrior[i] ?? null,
      adx14[i] ?? null,
      i > 0 ? (adx14[i - 1] ?? null) : null,
      volSma20[i] ?? null,
      emaFilterSeries[i] ?? null,
      atr14[i] ?? null,
      regime4h ? regime4h[i]!.allowLong200 : true,
      regime4h ? regime4h[i]!.allowShort200 : true,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    const costOk = costAllowed[i]!;
    condLong[i] = r.rawLong && costOk && (regime4h ? regime4h[i]!.allowLong200 : true);
    condShort[i] = r.rawShort && costOk && (regime4h ? regime4h[i]!.allowShort200 : true);
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_BB_SQUEEZE_TEMPLATE_ID,
    ruleId: DELTA_BB_SQUEEZE_RULE_ID,
    version: DELTA_BB_SQUEEZE_VERSION,
    parameters: p,
    indicators: {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
      bwQuantilePrior,
      minBbwPrior,
      emaFilterSeries,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `bb_squeeze_adx@2.0.0-delta`.
 */
export function createDeltaBbSqueezeIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<DeltaBbSqueezeParams> {
  const tfMin = assertSupportedDeltaTimeframe(timeframeMinutes);
  const gapPolicy = options?.gapPolicy ?? 'ALLOW_GAPS';
  const macroGapPolicy = options?.macroGapPolicy ?? 'ALLOW_GAPS';
  const p = normalizeDeltaBbSqueezeParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const bbSma = new StreamingSma(p.bb_period);
  const bbStd = new StreamingRollingStdPop(p.bb_period, p.bb_period);
  const emaStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const adxStream = new StreamingAdx(14);
  const volSmaStream = new StreamingSma(20);
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;
  const bwQuantileStream =
    p.squeeze_q < 1.0 ? new StreamingRollingQuantile(50, p.squeeze_q, 50) : null;
  const minBbwStream =
    p.squeeze_q < 1.0 ? new StreamingRollingExtremum('min', p.squeeze_lookback, 1) : null;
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
  let prevBbw: DeltaValue = null;
  let prevBwQuantile: DeltaValue = null;
  let prevAdx: DeltaValue = null;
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
    let bbUpper: DeltaValue = null;
    let bbLower: DeltaValue = null;
    let bbw: DeltaValue = null;
    if (isFiniteNumber(mid) && isFiniteNumber(std)) {
      bbUpper = mid + p.bb_std * std;
      bbLower = mid - p.bb_std * std;
      bbw = mid === 0 ? null : (bbUpper - bbLower) / mid;
    }

    const emaVal = emaStream ? emaStream.update(safeCandle.close) : safeCandle.close;
    const adxVal = adxStream.update(safeCandle);
    const volSma20Val = volSmaStream.update(safeCandle.volume);
    const atrVal = atrStream ? atrStream.update(safeCandle) : null;

    // Both quantile and min_bw compare values shifted by 1 bar (`t - 1`), never current bar's quantile.
    const bwQuantilePrior = prevBwQuantile;
    const minBbwPrior = minBbwStream ? minBbwStream.update(prevBbw) : null;

    const r = evaluateBbSqueezeBar(
      safeCandle,
      bbUpper,
      bbLower,
      bbw,
      prevBbw,
      minBbwPrior,
      bwQuantilePrior,
      adxVal,
      prevAdx,
      volSma20Val,
      emaVal,
      atrVal,
      regime ? regime.allowLong200 : true,
      regime ? regime.allowShort200 : true,
      p,
    );

    const longEdge = r.condLong && !prevLong;
    const shortEdge = r.condShort && !prevShort;
    const signal: DeltaSignal = longEdge ? 1 : shortEdge ? -1 : 0;

    prevLong = r.condLong;
    prevShort = r.condShort;
    prevCandle = safeCandle;
    prevAdx = adxVal;

    // Advance quantile stream and shifted bbw AFTER current-bar evaluation
    if (bwQuantileStream) {
      prevBwQuantile = bwQuantileStream.update(bbw);
    }
    prevBbw = bbw;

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
    templateId: DELTA_BB_SQUEEZE_TEMPLATE_ID,
    ruleId: DELTA_BB_SQUEEZE_RULE_ID,
    version: DELTA_BB_SQUEEZE_VERSION,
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
