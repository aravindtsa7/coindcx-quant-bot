import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaEma,
  deltaMacd,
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
  StreamingMacd,
  StreamingRsi,
  StreamingSeededEwm,
  buildDeltaSignalEvents,
  createOfflineDeltaIncrementalRunner,
  deltaSignalFromConditions,
  resolveAuthenticClosed4hMacroSource,
} from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID = 'ema_macd_pullback' as const;
export const DELTA_EMA_MACD_PULLBACK_RULE_ID = 'ema_macd_pullback' as const;
export const DELTA_EMA_MACD_PULLBACK_VERSION = '1.0.0' as const;

export type DeltaEmaMacdPullbackParams = {
  readonly fast_ema: number;
  readonly mid_ema: number;
  readonly slow_ema: number;
  readonly pullback_tol: number;
  readonly rsi_period: number;
  readonly adx_min: number;
};

export interface DeltaEmaMacdPullbackIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly emaFast: readonly DeltaValue[];
  readonly emaMid: readonly DeltaValue[];
  readonly emaSlow: readonly DeltaValue[];
  readonly macd: readonly DeltaValue[];
  readonly macdSignal: readonly DeltaValue[];
  readonly macdHist: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
}

export function normalizeDeltaEmaMacdPullbackParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaEmaMacdPullbackParams {
  return normalizeDeltaRuleFromContract<DeltaEmaMacdPullbackParams>(
    DELTA_EMA_MACD_PULLBACK_RULE_ID,
    raw,
    mode,
  );
}

function evaluateEmaMacdPullbackBar(
  candle: DeltaCandle,
  prevCandle: DeltaCandle | null,
  emaFast: DeltaValue,
  emaMid: DeltaValue,
  emaSlow: DeltaValue,
  hist: DeltaValue,
  prevHist: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  p: DeltaEmaMacdPullbackParams,
): { readonly condLong: boolean; readonly condShort: boolean } {
  if (
    prevCandle === null ||
    !isFiniteNumber(emaFast) ||
    !isFiniteNumber(emaMid) ||
    !isFiniteNumber(emaSlow) ||
    !isFiniteNumber(hist) ||
    !isFiniteNumber(prevHist) ||
    !isFiniteNumber(rsiVal) ||
    !isFiniteNumber(adxVal) ||
    adxVal < p.adx_min
  ) {
    return { condLong: false, condShort: false };
  }

  const low2 = Math.min(prevCandle.low, candle.low);
  const high2 = Math.max(prevCandle.high, candle.high);

  return {
    condLong:
      emaFast > emaMid &&
      candle.close > emaSlow &&
      low2 <= emaFast * (1 + p.pullback_tol) &&
      candle.close > emaFast &&
      candle.close > candle.open &&
      hist > prevHist &&
      rsiVal >= 40 &&
      rsiVal <= 65,
    condShort:
      emaFast < emaMid &&
      candle.close < emaSlow &&
      high2 >= emaFast * (1 - p.pullback_tol) &&
      candle.close < emaFast &&
      candle.close < candle.open &&
      hist < prevHist &&
      rsiVal >= 35 &&
      rsiVal <= 60,
  };
}

/**
 * Batch evaluator for Delta `ema_macd_pullback` (`strategies.py:L581-L603`).
 */
export function evaluateDeltaEmaMacdPullback(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaEmaMacdPullbackParams,
  DeltaEmaMacdPullbackIndicators,
  typeof DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID,
  typeof DELTA_EMA_MACD_PULLBACK_RULE_ID,
  typeof DELTA_EMA_MACD_PULLBACK_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  if (options.bars4h !== undefined) {
    resolveAuthenticClosed4hMacroSource(options.bars4h, options.macroGapPolicy ?? 'ALLOW_GAPS');
  }
  const p = normalizeDeltaEmaMacdPullbackParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const emaFast = deltaEma(closes, p.fast_ema);
  const emaMid = deltaEma(closes, p.mid_ema);
  const emaSlow = deltaEma(closes, p.slow_ema);
  const macdOut = deltaMacd(closes, 12, 26, 9);
  const rsi = deltaRsi(closes, p.rsi_period);
  const adx14 = deltaAdx(candles, 14).adx;

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const res = evaluateEmaMacdPullbackBar(
      candles[i]!,
      i > 0 ? candles[i - 1]! : null,
      emaFast[i] ?? null,
      emaMid[i] ?? null,
      emaSlow[i] ?? null,
      macdOut.macdHist[i] ?? null,
      i > 0 ? (macdOut.macdHist[i - 1] ?? null) : null,
      rsi[i] ?? null,
      adx14[i] ?? null,
      p,
    );
    rawCondLong[i] = res.condLong;
    rawCondShort[i] = res.condShort;
  }

  const condLong = rawCondLong.slice();
  const condShort = rawCondShort.slice();
  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID,
    ruleId: DELTA_EMA_MACD_PULLBACK_RULE_ID,
    version: DELTA_EMA_MACD_PULLBACK_VERSION,
    parameters: p,
    indicators: {
      emaFast,
      emaMid,
      emaSlow,
      macd: macdOut.macd,
      macdSignal: macdOut.macdSignal,
      macdHist: macdOut.macdHist,
      rsi,
      adx14,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `ema_macd_pullback`.
 */
export function createDeltaEmaMacdPullbackIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaEmaMacdPullbackParams,
  typeof DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID,
  typeof DELTA_EMA_MACD_PULLBACK_RULE_ID,
  typeof DELTA_EMA_MACD_PULLBACK_VERSION
> {
  const p = normalizeDeltaEmaMacdPullbackParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const fastStream = new StreamingSeededEwm(p.fast_ema, 2.0 / (p.fast_ema + 1));
  const midStream = new StreamingSeededEwm(p.mid_ema, 2.0 / (p.mid_ema + 1));
  const slowStream = new StreamingSeededEwm(p.slow_ema, 2.0 / (p.slow_ema + 1));
  const macdStream = new StreamingMacd(12, 26, 9);
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = new StreamingAdx(14);

  let prevCandle: DeltaCandle | null = null;
  let prevHist: DeltaValue = null;

  return createOfflineDeltaIncrementalRunner(
    {
      templateId: DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID,
      ruleId: DELTA_EMA_MACD_PULLBACK_RULE_ID,
      version: DELTA_EMA_MACD_PULLBACK_VERSION,
      parameters: p,
      timeframeMinutes,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const ef = fastStream.update(candle.close);
      const em = midStream.update(candle.close);
      const es = slowStream.update(candle.close);
      const { macdHist } = macdStream.update(candle.close);
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream.update(candle);

      const res = evaluateEmaMacdPullbackBar(
        candle,
        prevCandle,
        ef,
        em,
        es,
        macdHist,
        prevHist,
        rsiVal,
        adxVal,
        p,
      );

      prevCandle = candle;
      prevHist = macdHist;
      return res;
    },
  );
}
