import {
  type DeltaCandle,
} from '../../core/delta-indicators';
import {
  type DeltaParameterValidationMode,
  normalizeDeltaRuleFromContract,
} from '../../core/delta-parameter-contracts';
import {
  createDeltaBbSqueezeIncrementalEvaluator,
  evaluateDeltaBbSqueeze,
  type DeltaBbSqueezeIndicators,
  type DeltaBbSqueezeParams,
} from './bb-squeeze-adx';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID = 'bb_squeeze_quick_tp' as const;
export const DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID = 'bb_squeeze_quick_tp' as const;
export const DELTA_BB_SQUEEZE_QUICK_TP_VERSION = '1.0.0' as const;

export type DeltaBbSqueezeQuickTpParams = DeltaBbSqueezeParams;
export type DeltaBbSqueezeQuickTpIndicators = DeltaBbSqueezeIndicators;

export function normalizeDeltaBbSqueezeQuickTpParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaBbSqueezeQuickTpParams {
  return normalizeDeltaRuleFromContract<DeltaBbSqueezeQuickTpParams>(
    DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
    raw,
    mode,
  );
}

/**
 * Evaluates Delta `bb_squeeze_quick_tp` (`strategies.py:L652-L699`).
 * Reuses the verified `bb_squeeze_adx@2.0.0-delta` signal kernel without duplication;
 * differs only in template identity (`bb_squeeze_quick_tp`), catalog preset defaults,
 * and downstream TP profile in Delta (`universal_bb_squeeze_quick_tp`).
 */
export function evaluateDeltaBbSqueezeQuickTp(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaBbSqueezeQuickTpParams,
  DeltaBbSqueezeQuickTpIndicators,
  typeof DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID,
  typeof DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
  typeof DELTA_BB_SQUEEZE_QUICK_TP_VERSION
> {
  const p = normalizeDeltaBbSqueezeQuickTpParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const inner = evaluateDeltaBbSqueeze(candles, p, options);
  return {
    templateId: DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID,
    ruleId: DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
    version: DELTA_BB_SQUEEZE_QUICK_TP_VERSION,
    parameters: p,
    indicators: inner.indicators,
    rawCondLong: inner.rawCondLong,
    rawCondShort: inner.rawCondShort,
    condLong: inner.condLong,
    condShort: inner.condShort,
    signal: inner.signal,
    events: inner.events,
  };
}

/**
 * Bounded O(1)-per-bar incremental evaluator for Delta `bb_squeeze_quick_tp`.
 * Reuses `createDeltaBbSqueezeIncrementalEvaluator` directly.
 */
export function createDeltaBbSqueezeQuickTpIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaBbSqueezeQuickTpParams,
  typeof DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID,
  typeof DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
  typeof DELTA_BB_SQUEEZE_QUICK_TP_VERSION
> {
  const p = normalizeDeltaBbSqueezeQuickTpParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const inner = createDeltaBbSqueezeIncrementalEvaluator(p, timeframeMinutes, options);
  return {
    templateId: DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID,
    ruleId: DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
    version: DELTA_BB_SQUEEZE_QUICK_TP_VERSION,
    parameters: p,
    pushCandle: (candle, closed4hBars) => inner.pushCandle(candle, closed4hBars),
    pushChunk: (candles, closed4hBars) => inner.pushChunk(candles, closed4hBars),
    ingestClosed4hBar: (bar4h) => inner.ingestClosed4hBar!(bar4h),
  };
}
