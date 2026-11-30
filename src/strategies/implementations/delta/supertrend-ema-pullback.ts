import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaEma,
  deltaInlineCostGate,
  deltaRsi,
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
  StreamingRsi,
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

export const DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID = 'supertrend_ema_pullback' as const;
export const DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID = 'supertrend_ema_pullback' as const;
export const DELTA_SUPERTREND_EMA_PULLBACK_VERSION = '1.0.0' as const;

export type DeltaSupertrendEmaPullbackParams = {
  readonly atr_period: number;
  readonly atr_mult: number;
  readonly pullback_ema: number;
  readonly pullback_tol: number;
  readonly ema_4h: number;
  readonly adx_min: number;
  readonly rsi_period: number;
  readonly rsi_long_min: number;
  readonly rsi_long_max: number;
  readonly rsi_short_min: number;
  readonly rsi_short_max: number;
  readonly vol_mult: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_200: boolean;
};

export interface DeltaSupertrendEmaPullbackIndicators
  extends Readonly<Record<string, readonly (DeltaValue | 1 | -1 | null)[]>> {
  readonly supertrend: readonly DeltaValue[];
  readonly stDirection: readonly (1 | -1 | null)[];
  readonly stUpper: readonly DeltaValue[];
  readonly stLower: readonly DeltaValue[];
  readonly emaPullback: readonly DeltaValue[];
  readonly ema200: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaSupertrendEmaPullbackParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaSupertrendEmaPullbackParams {
  return normalizeDeltaRuleFromContract<DeltaSupertrendEmaPullbackParams>(
    DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
    raw,
    mode,
  );
}

function evaluateSupertrendEmaPullbackBar(
  candle: DeltaCandle,
  prevHigh: DeltaValue,
  prevLow: DeltaValue,
  stDir: 1 | -1 | null,
  emaPbVal: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaSupertrendEmaPullbackParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const pbLong =
    isFiniteNumber(emaPbVal) &&
    isFiniteNumber(prevHigh) &&
    candle.low <= emaPbVal * (1.0 + p.pullback_tol) &&
    candle.close > emaPbVal &&
    candle.close > candle.open &&
    candle.close > prevHigh;

  const pbShort =
    isFiniteNumber(emaPbVal) &&
    isFiniteNumber(prevLow) &&
    candle.high >= emaPbVal * (1.0 - p.pullback_tol) &&
    candle.close < emaPbVal &&
    candle.close < candle.open &&
    candle.close < prevLow;

  const adxOk = p.adx_min > 0 ? isFiniteNumber(adxVal) && adxVal >= p.adx_min : true;
  const volOk = p.vol_mult > 0 ? isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val : true;
  const rsiLongOk = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_long_min && rsiVal <= p.rsi_long_max;
  const rsiShortOk = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_short_min && rsiVal <= p.rsi_short_max;

  const rawLong = stDir === 1 && pbLong && rsiLongOk && adxOk && volOk;
  const rawShort = stDir === -1 && pbShort && rsiShortOk && adxOk && volOk;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && candle.close > 0 && atrVal / candle.close >= p.cost_gate_mult * p.rt_cost
      : true;
  const regLong = regime.allowLong100 && (p.use_4h_200 ? regime.allowLong200 : true);
  const regShort = regime.allowShort100 && (p.use_4h_200 ? regime.allowShort200 : true);

  return {
    rawLong,
    rawShort,
    condLong: rawLong && costOk && regLong,
    condShort: rawShort && costOk && regShort,
  };
}

/**
 * Batch evaluator for Delta `supertrend_ema_pullback` (`strategies.py:L829-L867`).
 * Always evaluates `_closed_4h_regime(..., ema_custom=ema_4h)` because `allow_long_100`/`allow_short_100`
 * remain active even when `use_4h_200` is `false`.
 */
export function evaluateDeltaSupertrendEmaPullback(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaSupertrendEmaPullbackParams,
  DeltaSupertrendEmaPullbackIndicators,
  typeof DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID,
  typeof DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
  typeof DELTA_SUPERTREND_EMA_PULLBACK_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaSupertrendEmaPullbackParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const st = deltaSupertrend(candles, p.atr_period, p.atr_mult);
  const emaPullback = deltaEma(closes, p.pullback_ema);
  const ema200 = deltaEma(closes, 200);
  const rsiSeries = deltaRsi(closes, p.rsi_period);
  const adx14 = p.adx_min > 0 ? deltaAdx(candles, 14).adx : new Array<DeltaValue>(len).fill(null);
  const volSma20 = p.vol_mult > 0 ? deltaSma(volumes, 20) : new Array<DeltaValue>(len).fill(null);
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

  const regime4h = deltaClosed4hRegime(candles, {
    htfMinutes: tfMin,
    emaCustom: p.ema_4h,
    ...(rawBars4h !== undefined ? { bars4h: rawBars4h } : {}),
    gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS',
    macroGapPolicy,
  });

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  const condLong = new Array<boolean>(len);
  const condShort = new Array<boolean>(len);

  for (let i = 0; i < len; i++) {
    const c = candles[i]!;
    const prevHigh = i > 0 ? candles[i - 1]!.high : null;
    const prevLow = i > 0 ? candles[i - 1]!.low : null;
    const r = evaluateSupertrendEmaPullbackBar(
      c,
      prevHigh,
      prevLow,
      st.stDirection[i] ?? null,
      emaPullback[i] ?? null,
      rsiSeries[i] ?? null,
      adx14[i] ?? null,
      volSma20[i] ?? null,
      atr14[i] ?? null,
      regime4h[i]!,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]! && regime4h[i]!.allowLong100 && (!p.use_4h_200 || regime4h[i]!.allowLong200);
    condShort[i] = r.rawShort && costAllowed[i]! && regime4h[i]!.allowShort100 && (!p.use_4h_200 || regime4h[i]!.allowShort200);
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID,
    ruleId: DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
    version: DELTA_SUPERTREND_EMA_PULLBACK_VERSION,
    parameters: p,
    indicators: {
      supertrend: st.supertrend,
      stDirection: st.stDirection,
      stUpper: st.stUpper,
      stLower: st.stLower,
      emaPullback,
      ema200,
      rsi: rsiSeries,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `supertrend_ema_pullback`.
 */
export function createDeltaSupertrendEmaPullbackIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaSupertrendEmaPullbackParams,
  typeof DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID,
  typeof DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
  typeof DELTA_SUPERTREND_EMA_PULLBACK_VERSION
> {
  const p = normalizeDeltaSupertrendEmaPullbackParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const stStream = new StreamingSupertrend(p.atr_period, p.atr_mult);
  const emaPbStream = new StreamingSeededEwm(p.pullback_ema, 2.0 / (p.pullback_ema + 1));
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = p.adx_min > 0 ? new StreamingAdx(14) : null;
  const volSmaStream = p.vol_mult > 0 ? new StreamingSma(20) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID,
      ruleId: DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
      version: DELTA_SUPERTREND_EMA_PULLBACK_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: true,
      emaCustom: p.ema_4h,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const stPt = stStream.update(candle);
      const emaPbVal = emaPbStream.update(candle.close);
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream ? adxStream.update(candle) : null;
      const volSmaVal = volSmaStream ? volSmaStream.update(candle.volume) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const res = evaluateSupertrendEmaPullbackBar(
        candle,
        prevHigh,
        prevLow,
        stPt.stDirection,
        emaPbVal,
        rsiVal,
        adxVal,
        volSmaVal,
        atrVal,
        regime,
        p,
      );

      prevHigh = candle.high;
      prevLow = candle.low;
      return {
        rawCondLong: res.rawLong,
        rawCondShort: res.rawShort,
        condLong: res.condLong,
        condShort: res.condShort,
      };
    },
  );
}
