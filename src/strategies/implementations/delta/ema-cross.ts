import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaEma,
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

export const DELTA_EMA_CROSS_TEMPLATE_ID = 'ema_cross' as const;
export const DELTA_EMA_CROSS_RULE_ID = 'ema_cross' as const;
export const DELTA_EMA_CROSS_VERSION = '1.0.0' as const;

export type DeltaEmaCrossParams = {
  readonly fast_ema: number;
  readonly slow_ema: number;
  readonly trend_ema: number;
  readonly rsi_period: number;
  readonly rsi_ob: number;
  readonly rsi_os: number;
};

export interface DeltaEmaCrossIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly emaFast: readonly DeltaValue[];
  readonly emaSlow: readonly DeltaValue[];
  readonly emaTrend: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
}

export function normalizeDeltaEmaCrossParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaEmaCrossParams {
  return normalizeDeltaRuleFromContract<DeltaEmaCrossParams>(DELTA_EMA_CROSS_RULE_ID, raw, mode);
}

function evaluateEmaCrossBar(
  close: number,
  fast: DeltaValue,
  slow: DeltaValue,
  trend: DeltaValue,
  rsiVal: DeltaValue,
  p: DeltaEmaCrossParams,
): { readonly condLong: boolean; readonly condShort: boolean } {
  if (!isFiniteNumber(fast) || !isFiniteNumber(slow) || !isFiniteNumber(rsiVal)) {
    return { condLong: false, condShort: false };
  }
  const hasTrendFilter = p.trend_ema > 0;
  if (hasTrendFilter && !isFiniteNumber(trend)) {
    return { condLong: false, condShort: false };
  }
  const trendLong = !hasTrendFilter || close > trend!;
  const trendShort = !hasTrendFilter || close < trend!;
  return {
    condLong: fast > slow && trendLong && rsiVal < p.rsi_ob,
    condShort: fast < slow && trendShort && rsiVal > p.rsi_os,
  };
}

/**
 * Batch evaluator for Delta `ema_cross` (`strategies.py:L1003-L1026`).
 */
export function evaluateDeltaEmaCross(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaEmaCrossParams,
  DeltaEmaCrossIndicators,
  typeof DELTA_EMA_CROSS_TEMPLATE_ID,
  typeof DELTA_EMA_CROSS_RULE_ID,
  typeof DELTA_EMA_CROSS_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  if (options.bars4h !== undefined) {
    resolveAuthenticClosed4hMacroSource(options.bars4h, options.macroGapPolicy ?? 'ALLOW_GAPS');
  }
  const p = normalizeDeltaEmaCrossParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const emaFast = deltaEma(closes, p.fast_ema);
  const emaSlow = deltaEma(closes, p.slow_ema);
  const emaTrend = p.trend_ema > 0 ? deltaEma(closes, p.trend_ema) : new Array<DeltaValue>(len).fill(null);
  const rsi = deltaRsi(closes, p.rsi_period);

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const res = evaluateEmaCrossBar(candles[i]!.close, emaFast[i] ?? null, emaSlow[i] ?? null, emaTrend[i] ?? null, rsi[i] ?? null, p);
    rawCondLong[i] = res.condLong;
    rawCondShort[i] = res.condShort;
  }

  const condLong = rawCondLong.slice();
  const condShort = rawCondShort.slice();
  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_EMA_CROSS_TEMPLATE_ID,
    ruleId: DELTA_EMA_CROSS_RULE_ID,
    version: DELTA_EMA_CROSS_VERSION,
    parameters: p,
    indicators: { emaFast, emaSlow, emaTrend, rsi },
    rawCondLong,
    rawCondShort,
    condLong,
    condShort,
    signal,
    events,
  };
}

/**
 * Bounded O(1)-per-bar incremental evaluator for Delta `ema_cross`.
 */
export function createDeltaEmaCrossIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaEmaCrossParams,
  typeof DELTA_EMA_CROSS_TEMPLATE_ID,
  typeof DELTA_EMA_CROSS_RULE_ID,
  typeof DELTA_EMA_CROSS_VERSION
> {
  const p = normalizeDeltaEmaCrossParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const fastStream = new StreamingSeededEwm(p.fast_ema, 2.0 / (p.fast_ema + 1));
  const slowStream = new StreamingSeededEwm(p.slow_ema, 2.0 / (p.slow_ema + 1));
  const trendStream = p.trend_ema > 0 ? new StreamingSeededEwm(p.trend_ema, 2.0 / (p.trend_ema + 1)) : null;
  const rsiStream = new StreamingRsi(p.rsi_period);

  return createOfflineDeltaIncrementalRunner(
    {
      templateId: DELTA_EMA_CROSS_TEMPLATE_ID,
      ruleId: DELTA_EMA_CROSS_RULE_ID,
      version: DELTA_EMA_CROSS_VERSION,
      parameters: p,
      timeframeMinutes,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const f = fastStream.update(candle.close);
      const s = slowStream.update(candle.close);
      const t = trendStream ? trendStream.update(candle.close) : null;
      const r = rsiStream.update(candle.close);
      return evaluateEmaCrossBar(candle.close, f, s, t, r, p);
    },
  );
}
