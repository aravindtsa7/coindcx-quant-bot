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

export const DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID = 'ema_pullback_scalp' as const;
export const DELTA_EMA_PULLBACK_SCALP_RULE_ID = 'ema_pullback_scalp' as const;
export const DELTA_EMA_PULLBACK_SCALP_VERSION = '1.0.0' as const;

export type DeltaEmaPullbackScalpParams = {
  readonly fast_ema: number;
  readonly slow_ema: number;
  readonly pullback_tol: number;
  readonly adx_min: number;
  readonly rsi_period: number;
  readonly rsi_long_min: number;
  readonly rsi_long_max: number;
  readonly rsi_short_min: number;
  readonly rsi_short_max: number;
  readonly vol_mult: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaEmaPullbackScalpIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly emaFast: readonly DeltaValue[];
  readonly emaSlow: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaEmaPullbackScalpParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaEmaPullbackScalpParams {
  return normalizeDeltaRuleFromContract<DeltaEmaPullbackScalpParams>(
    DELTA_EMA_PULLBACK_SCALP_RULE_ID,
    raw,
    mode,
  );
}

function evaluateEmaPullbackScalpBar(
  candle: DeltaCandle,
  prevLow: DeltaValue,
  prevHigh: DeltaValue,
  efVal: DeltaValue,
  prevEfVal: DeltaValue,
  esVal: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaEmaPullbackScalpParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const pbLong =
    isFiniteNumber(efVal) &&
    isFiniteNumber(prevEfVal) &&
    isFiniteNumber(prevLow) &&
    candle.low <= efVal * (1.0 + p.pullback_tol) &&
    candle.close > efVal &&
    candle.close > candle.open &&
    prevLow > prevEfVal * (1.0 - p.pullback_tol);

  const pbShort =
    isFiniteNumber(efVal) &&
    isFiniteNumber(prevEfVal) &&
    isFiniteNumber(prevHigh) &&
    candle.high >= efVal * (1.0 - p.pullback_tol) &&
    candle.close < efVal &&
    candle.close < candle.open &&
    prevHigh < prevEfVal * (1.0 + p.pullback_tol);

  const emaAlignedLong = isFiniteNumber(efVal) && isFiniteNumber(esVal) && efVal > esVal;
  const emaAlignedShort = isFiniteNumber(efVal) && isFiniteNumber(esVal) && efVal < esVal;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const volOk = p.vol_mult > 0 ? isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val : true;
  const rsiLongOk = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_long_min && rsiVal <= p.rsi_long_max;
  const rsiShortOk = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_short_min && rsiVal <= p.rsi_short_max;

  const rawLong = emaAlignedLong && pbLong && rsiLongOk && adxOk && volOk;
  const rawShort = emaAlignedShort && pbShort && rsiShortOk && adxOk && volOk;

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
 * Batch evaluator for Delta `ema_pullback_scalp` (`strategies.py:L701-L742`).
 */
export function evaluateDeltaEmaPullbackScalp(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaEmaPullbackScalpParams,
  DeltaEmaPullbackScalpIndicators,
  typeof DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID,
  typeof DELTA_EMA_PULLBACK_SCALP_RULE_ID,
  typeof DELTA_EMA_PULLBACK_SCALP_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaEmaPullbackScalpParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const emaFast = deltaEma(closes, p.fast_ema);
  const emaSlow = deltaEma(closes, p.slow_ema);
  const rsiSeries = deltaRsi(closes, p.rsi_period);
  const adx14 = deltaAdx(candles, 14).adx;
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
    const r = evaluateEmaPullbackScalpBar(
      candles[i]!,
      i > 0 ? candles[i - 1]!.low : null,
      i > 0 ? candles[i - 1]!.high : null,
      emaFast[i] ?? null,
      i > 0 ? (emaFast[i - 1] ?? null) : null,
      emaSlow[i] ?? null,
      rsiSeries[i] ?? null,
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
    templateId: DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID,
    ruleId: DELTA_EMA_PULLBACK_SCALP_RULE_ID,
    version: DELTA_EMA_PULLBACK_SCALP_VERSION,
    parameters: p,
    indicators: {
      emaFast,
      emaSlow,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `ema_pullback_scalp`.
 */
export function createDeltaEmaPullbackScalpIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaEmaPullbackScalpParams,
  typeof DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID,
  typeof DELTA_EMA_PULLBACK_SCALP_RULE_ID,
  typeof DELTA_EMA_PULLBACK_SCALP_VERSION
> {
  const p = normalizeDeltaEmaPullbackScalpParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const fastEmaStream = new StreamingSeededEwm(p.fast_ema, 2.0 / (p.fast_ema + 1));
  const slowEmaStream = new StreamingSeededEwm(p.slow_ema, 2.0 / (p.slow_ema + 1));
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = new StreamingAdx(14);
  const volSmaStream = p.vol_mult > 0 ? new StreamingSma(20) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevLow: DeltaValue = null;
  let prevHigh: DeltaValue = null;
  let prevEf: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID,
      ruleId: DELTA_EMA_PULLBACK_SCALP_RULE_ID,
      version: DELTA_EMA_PULLBACK_SCALP_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const ef = fastEmaStream.update(candle.close);
      const es = slowEmaStream.update(candle.close);
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream ? volSmaStream.update(candle.volume) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const res = evaluateEmaPullbackScalpBar(
        candle,
        prevLow,
        prevHigh,
        ef,
        prevEf,
        es,
        rsiVal,
        adxVal,
        volSmaVal,
        atrVal,
        regime,
        p,
      );

      prevLow = candle.low;
      prevHigh = candle.high;
      prevEf = ef;
      return {
        rawCondLong: res.rawLong,
        rawCondShort: res.rawShort,
        condLong: res.condLong,
        condShort: res.condShort,
      };
    },
  );
}
