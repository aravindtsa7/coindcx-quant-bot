import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaEma,
  deltaMacd,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaValue,
} from '../../core/delta-indicators';
import {
  type DeltaParameterValidationMode,
  normalizeDeltaRuleFromContract,
} from '../../core/delta-parameter-contracts';
import {
  StreamingMacd,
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

export const DELTA_MACD_CROSS_TEMPLATE_ID = 'macd_cross' as const;
export const DELTA_MACD_CROSS_RULE_ID = 'macd_cross' as const;
export const DELTA_MACD_CROSS_VERSION = '1.0.0' as const;

export type DeltaMacdCrossParams = {
  readonly fast_ema: number;
  readonly slow_ema: number;
  readonly signal_ema: number;
  readonly ema_filter: number;
};

export interface DeltaMacdCrossIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly ema21: readonly DeltaValue[];
  readonly ema55: readonly DeltaValue[];
  readonly emaFilter: readonly DeltaValue[];
  readonly macd: readonly DeltaValue[];
  readonly macdSignal: readonly DeltaValue[];
  readonly macdHist: readonly DeltaValue[];
}

export function normalizeDeltaMacdCrossParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaMacdCrossParams {
  return normalizeDeltaRuleFromContract<DeltaMacdCrossParams>(DELTA_MACD_CROSS_RULE_ID, raw, mode);
}

function evaluateMacdCrossBar(
  close: number,
  ema21: DeltaValue,
  ema55: DeltaValue,
  emaFilterVal: DeltaValue,
  h: DeltaValue,
  h1: DeltaValue,
  h2: DeltaValue,
): { readonly condLong: boolean; readonly condShort: boolean } {
  if (
    !isFiniteNumber(ema21) ||
    !isFiniteNumber(ema55) ||
    !isFiniteNumber(emaFilterVal) ||
    !isFiniteNumber(h) ||
    !isFiniteNumber(h1)
  ) {
    return { condLong: false, condShort: false };
  }
  const histUp = (h > 0 && h1 <= 0) || (isFiniteNumber(h2) && h > 0 && h > h1 && h1 <= h2);
  const histDn = (h < 0 && h1 >= 0) || (isFiniteNumber(h2) && h < 0 && h < h1 && h1 >= h2);
  return {
    condLong: close > emaFilterVal && ema21 > ema55 && histUp,
    condShort: close < emaFilterVal && ema21 < ema55 && histDn,
  };
}

/**
 * Batch evaluator for Delta `macd_cross` (`strategies.py:L1090-L1110`).
 */
export function evaluateDeltaMacdCross(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaMacdCrossParams,
  DeltaMacdCrossIndicators,
  typeof DELTA_MACD_CROSS_TEMPLATE_ID,
  typeof DELTA_MACD_CROSS_RULE_ID,
  typeof DELTA_MACD_CROSS_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  if (options.bars4h !== undefined) {
    resolveAuthenticClosed4hMacroSource(options.bars4h, options.macroGapPolicy ?? 'ALLOW_GAPS');
  }
  const p = normalizeDeltaMacdCrossParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const ema21 = deltaEma(closes, 21);
  const ema55 = deltaEma(closes, 55);
  const emaFilter = deltaEma(closes, p.ema_filter);
  const macdOut = deltaMacd(closes, p.fast_ema, p.slow_ema, p.signal_ema);

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const res = evaluateMacdCrossBar(
      candles[i]!.close,
      ema21[i] ?? null,
      ema55[i] ?? null,
      emaFilter[i] ?? null,
      macdOut.macdHist[i] ?? null,
      i > 0 ? (macdOut.macdHist[i - 1] ?? null) : null,
      i > 1 ? (macdOut.macdHist[i - 2] ?? null) : null,
    );
    rawCondLong[i] = res.condLong;
    rawCondShort[i] = res.condShort;
  }

  const condLong = rawCondLong.slice();
  const condShort = rawCondShort.slice();
  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_MACD_CROSS_TEMPLATE_ID,
    ruleId: DELTA_MACD_CROSS_RULE_ID,
    version: DELTA_MACD_CROSS_VERSION,
    parameters: p,
    indicators: {
      ema21,
      ema55,
      emaFilter,
      macd: macdOut.macd,
      macdSignal: macdOut.macdSignal,
      macdHist: macdOut.macdHist,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `macd_cross`.
 */
export function createDeltaMacdCrossIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaMacdCrossParams,
  typeof DELTA_MACD_CROSS_TEMPLATE_ID,
  typeof DELTA_MACD_CROSS_RULE_ID,
  typeof DELTA_MACD_CROSS_VERSION
> {
  const p = normalizeDeltaMacdCrossParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const ema21Stream = new StreamingSeededEwm(21, 2.0 / 22);
  const ema55Stream = new StreamingSeededEwm(55, 2.0 / 56);
  const emaFilterStream = new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1));
  const macdStream = new StreamingMacd(p.fast_ema, p.slow_ema, p.signal_ema);

  let h1: DeltaValue = null;
  let h2: DeltaValue = null;

  return createOfflineDeltaIncrementalRunner(
    {
      templateId: DELTA_MACD_CROSS_TEMPLATE_ID,
      ruleId: DELTA_MACD_CROSS_RULE_ID,
      version: DELTA_MACD_CROSS_VERSION,
      parameters: p,
      timeframeMinutes,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const e21 = ema21Stream.update(candle.close);
      const e55 = ema55Stream.update(candle.close);
      const ef = emaFilterStream.update(candle.close);
      const { macdHist } = macdStream.update(candle.close);

      const res = evaluateMacdCrossBar(candle.close, e21, e55, ef, macdHist, h1, h2);
      h2 = h1;
      h1 = macdHist;
      return res;
    },
  );
}
