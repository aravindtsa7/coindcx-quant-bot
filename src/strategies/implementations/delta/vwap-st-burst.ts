import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaEma,
  deltaInlineCostGate,
  deltaRolling24hVwap,
  deltaSma,
  deltaSupertrend,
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
  StreamingRolling24hVwap,
  StreamingSeededEwm,
  StreamingSma,
  StreamingSupertrend,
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

export const DELTA_VWAP_ST_BURST_TEMPLATE_ID = 'vwap_st_burst' as const;
export const DELTA_VWAP_ST_BURST_RULE_ID = 'vwap_st_burst' as const;
export const DELTA_VWAP_ST_BURST_VERSION = '1.0.0' as const;

export type DeltaVwapStBurstParams = {
  readonly atr_period: number;
  readonly atr_mult: number;
  readonly ema_period: number;
  readonly vol_mult: number;
  readonly adx_min: number;
  readonly body_ratio: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaVwapStBurstIndicators
  extends Readonly<Record<string, readonly (DeltaValue | 1 | -1 | null)[]>> {
  readonly supertrend: readonly DeltaValue[];
  readonly stDirection: readonly (1 | -1 | null)[];
  readonly stUpper: readonly DeltaValue[];
  readonly stLower: readonly DeltaValue[];
  readonly ema20: readonly DeltaValue[];
  readonly vwap24h: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaVwapStBurstParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaVwapStBurstParams {
  return normalizeDeltaRuleFromContract<DeltaVwapStBurstParams>(DELTA_VWAP_ST_BURST_RULE_ID, raw, mode);
}

/**
 * Python infers `htf_min = round((index[1] - index[0]) / 60s)` for rolling 24h VWAP.
 * When bar 1 opens after a gap (`c1.openTimeMs - c0.openTimeMs !== tfMin * 60_000`),
 * Python widens `w_bars` for the whole dataset retrospectively, which causal bar-0 streaming
 * cannot match without lookahead. Reject initial-interval gaps atomically while keeping
 * later gaps (`i >= 2`) identical under `ALLOW_GAPS`.
 */
function assertContiguousInitialStepForVwap(
  prev: DeltaCandle | null,
  next: DeltaCandle,
  tfMin: number,
  barIndex: number,
): void {
  if (barIndex === 1 && prev !== null) {
    const expectedStepMs = tfMin * 60_000;
    const actualStepMs = next.openTimeMs - prev.openTimeMs;
    if (actualStepMs !== expectedStepMs) {
      throw new Error(
        `UNSUPPORTED_VWAP_INITIAL_INTERVAL_GAP(vwap_st_burst): first candle step=${actualStepMs}ms !== timeframeStep=${expectedStepMs}ms`,
      );
    }
  }
}

function evaluateVwapStBurstBar(
  candle: DeltaCandle,
  prevClose: DeltaValue,
  stDir: 1 | -1 | null,
  prevStDir: 1 | -1 | null,
  emaVal: DeltaValue,
  prevEmaVal: DeltaValue,
  vwapVal: DeltaValue,
  prevVwapVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaVwapStBurstParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const crossLong =
    isFiniteNumber(vwapVal) &&
    isFiniteNumber(emaVal) &&
    candle.close > vwapVal &&
    candle.close > emaVal &&
    isFiniteNumber(prevClose) &&
    ((isFiniteNumber(prevVwapVal) && prevClose <= prevVwapVal) ||
      (isFiniteNumber(prevEmaVal) && prevClose <= prevEmaVal) ||
      prevStDir === -1);

  const crossShort =
    isFiniteNumber(vwapVal) &&
    isFiniteNumber(emaVal) &&
    candle.close < vwapVal &&
    candle.close < emaVal &&
    isFiniteNumber(prevClose) &&
    ((isFiniteNumber(prevVwapVal) && prevClose >= prevVwapVal) ||
      (isFiniteNumber(prevEmaVal) && prevClose >= prevEmaVal) ||
      prevStDir === 1);

  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const volOk = isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val;

  let bodyOk = true;
  if (p.body_ratio > 0) {
    const rng = candle.high - candle.low;
    bodyOk = rng > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * rng;
  }

  const rawLong = stDir === 1 && crossLong && candle.close > candle.open && adxOk && volOk && bodyOk;
  const rawShort = stDir === -1 && crossShort && candle.close < candle.open && adxOk && volOk && bodyOk;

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
 * Batch evaluator for Delta `vwap_st_burst` (`strategies.py:L780-L827`).
 */
export function evaluateDeltaVwapStBurst(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaVwapStBurstParams,
  DeltaVwapStBurstIndicators,
  typeof DELTA_VWAP_ST_BURST_TEMPLATE_ID,
  typeof DELTA_VWAP_ST_BURST_RULE_ID,
  typeof DELTA_VWAP_ST_BURST_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  if (candles.length >= 2) {
    assertContiguousInitialStepForVwap(candles[0]!, candles[1]!, tfMin, 1);
  }
  const p = normalizeDeltaVwapStBurstParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const st = deltaSupertrend(candles, p.atr_period, p.atr_mult);
  const ema20 = deltaEma(closes, p.ema_period);
  const vwap24h = deltaRolling24hVwap(candles, tfMin, 4);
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
    const r = evaluateVwapStBurstBar(
      candles[i]!,
      i > 0 ? closes[i - 1]! : null,
      st.stDirection[i] ?? null,
      i > 0 ? (st.stDirection[i - 1] ?? null) : null,
      ema20[i] ?? null,
      i > 0 ? (ema20[i - 1] ?? null) : null,
      vwap24h[i] ?? null,
      i > 0 ? (vwap24h[i - 1] ?? null) : null,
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
    templateId: DELTA_VWAP_ST_BURST_TEMPLATE_ID,
    ruleId: DELTA_VWAP_ST_BURST_RULE_ID,
    version: DELTA_VWAP_ST_BURST_VERSION,
    parameters: p,
    indicators: {
      supertrend: st.supertrend,
      stDirection: st.stDirection,
      stUpper: st.stUpper,
      stLower: st.stLower,
      ema20,
      vwap24h,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `vwap_st_burst`.
 */
export function createDeltaVwapStBurstIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaVwapStBurstParams,
  typeof DELTA_VWAP_ST_BURST_TEMPLATE_ID,
  typeof DELTA_VWAP_ST_BURST_RULE_ID,
  typeof DELTA_VWAP_ST_BURST_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(timeframeMinutes);
  const p = normalizeDeltaVwapStBurstParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const stStream = new StreamingSupertrend(p.atr_period, p.atr_mult);
  const emaStream = new StreamingSeededEwm(p.ema_period, 2.0 / (p.ema_period + 1));
  const vwapStream = new StreamingRolling24hVwap(tfMin, 4);
  const adxStream = new StreamingAdx(14);
  const volSmaStream = new StreamingSma(20);
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevClose: DeltaValue = null;
  let prevStDir: 1 | -1 | null = null;
  let prevEmaVal: DeltaValue = null;
  let prevVwapVal: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_VWAP_ST_BURST_TEMPLATE_ID,
      ruleId: DELTA_VWAP_ST_BURST_RULE_ID,
      version: DELTA_VWAP_ST_BURST_VERSION,
      parameters: p,
      timeframeMinutes: tfMin,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
      validateCandlePair: (prev, next, index) => assertContiguousInitialStepForVwap(prev, next, tfMin, index),
    },
    (candle, regime) => {
      const stPt = stStream.update(candle);
      const emaVal = emaStream.update(candle.close);
      const vwapVal = vwapStream.update(candle);
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream.update(candle.volume);
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const res = evaluateVwapStBurstBar(
        candle,
        prevClose,
        stPt.stDirection,
        prevStDir,
        emaVal,
        prevEmaVal,
        vwapVal,
        prevVwapVal,
        adxVal,
        volSmaVal,
        atrVal,
        regime,
        p,
      );

      prevClose = candle.close;
      prevStDir = stPt.stDirection;
      prevEmaVal = emaVal;
      prevVwapVal = vwapVal;

      return {
        rawCondLong: res.rawLong,
        rawCondShort: res.rawShort,
        condLong: res.condLong,
        condShort: res.condShort,
      };
    },
  );
}
