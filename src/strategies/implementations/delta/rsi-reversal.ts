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

export const DELTA_RSI_REVERSAL_TEMPLATE_ID = 'rsi_reversal' as const;
export const DELTA_RSI_REVERSAL_RULE_ID = 'rsi_reversal' as const;
export const DELTA_RSI_REVERSAL_VERSION = '1.0.0' as const;

export type DeltaRsiReversalParams = {
  readonly rsi_period: number;
  readonly rsi_os: number;
  readonly rsi_ob: number;
  readonly ema_filter: number;
};

export interface DeltaRsiReversalIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly emaFilter: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
}

export function normalizeDeltaRsiReversalParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaRsiReversalParams {
  return normalizeDeltaRuleFromContract<DeltaRsiReversalParams>(DELTA_RSI_REVERSAL_RULE_ID, raw, mode);
}

function evaluateRsiReversalBar(
  close: number,
  rsiVal: DeltaValue,
  prevRsiVal: DeltaValue,
  emaVal: DeltaValue,
  p: DeltaRsiReversalParams,
): { readonly condLong: boolean; readonly condShort: boolean } {
  if (!isFiniteNumber(rsiVal) || !isFiniteNumber(prevRsiVal) || !isFiniteNumber(emaVal)) {
    return { condLong: false, condShort: false };
  }
  return {
    condLong: rsiVal > p.rsi_os && prevRsiVal <= p.rsi_os && close > emaVal,
    condShort: rsiVal < p.rsi_ob && prevRsiVal >= p.rsi_ob && close < emaVal,
  };
}

/**
 * Batch evaluator for Delta `rsi_reversal` (`strategies.py:L1054-L1069`).
 */
export function evaluateDeltaRsiReversal(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaRsiReversalParams,
  DeltaRsiReversalIndicators,
  typeof DELTA_RSI_REVERSAL_TEMPLATE_ID,
  typeof DELTA_RSI_REVERSAL_RULE_ID,
  typeof DELTA_RSI_REVERSAL_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  if (options.bars4h !== undefined) {
    resolveAuthenticClosed4hMacroSource(options.bars4h, options.macroGapPolicy ?? 'ALLOW_GAPS');
  }
  const p = normalizeDeltaRsiReversalParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const emaFilter = deltaEma(closes, p.ema_filter);
  const rsi = deltaRsi(closes, p.rsi_period);

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const res = evaluateRsiReversalBar(
      candles[i]!.close,
      rsi[i] ?? null,
      i > 0 ? (rsi[i - 1] ?? null) : null,
      emaFilter[i] ?? null,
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
    templateId: DELTA_RSI_REVERSAL_TEMPLATE_ID,
    ruleId: DELTA_RSI_REVERSAL_RULE_ID,
    version: DELTA_RSI_REVERSAL_VERSION,
    parameters: p,
    indicators: { emaFilter, rsi },
    rawCondLong,
    rawCondShort,
    condLong,
    condShort,
    signal,
    events,
  };
}

/**
 * Bounded O(1)-per-bar incremental evaluator for Delta `rsi_reversal`.
 */
export function createDeltaRsiReversalIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaRsiReversalParams,
  typeof DELTA_RSI_REVERSAL_TEMPLATE_ID,
  typeof DELTA_RSI_REVERSAL_RULE_ID,
  typeof DELTA_RSI_REVERSAL_VERSION
> {
  const p = normalizeDeltaRsiReversalParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const emaFilterStream = new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1));
  const rsiStream = new StreamingRsi(p.rsi_period);
  let prevRsi: DeltaValue = null;

  return createOfflineDeltaIncrementalRunner(
    {
      templateId: DELTA_RSI_REVERSAL_TEMPLATE_ID,
      ruleId: DELTA_RSI_REVERSAL_RULE_ID,
      version: DELTA_RSI_REVERSAL_VERSION,
      parameters: p,
      timeframeMinutes,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const emaVal = emaFilterStream.update(candle.close);
      const rsiVal = rsiStream.update(candle.close);
      const res = evaluateRsiReversalBar(candle.close, rsiVal, prevRsi, emaVal, p);
      prevRsi = rsiVal;
      return res;
    },
  );
}
