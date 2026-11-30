import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaEma,
  deltaRsi,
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
  StreamingRsi,
  StreamingSeededEwm,
  StreamingSupertrend,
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

export const DELTA_SUPERTREND_TEMPLATE_ID = 'delta_supertrend' as const;
export const DELTA_SUPERTREND_RULE_ID = 'delta_supertrend' as const;
export const DELTA_SUPERTREND_SOURCE_RULE_ID = 'supertrend' as const;
export const DELTA_SUPERTREND_VERSION = '1.0.0' as const;

export type DeltaSupertrendParams = {
  readonly atr_period: number;
  readonly atr_mult: number;
  readonly ema_filter: number;
  readonly rsi_period: number;
  readonly adx_min: number;
};

export interface DeltaSupertrendIndicators
  extends Readonly<Record<string, readonly (DeltaValue | 1 | -1 | null)[]>> {
  readonly supertrend: readonly DeltaValue[];
  readonly stDirection: readonly (1 | -1 | null)[];
  readonly stUpper: readonly DeltaValue[];
  readonly stLower: readonly DeltaValue[];
  readonly ema21: readonly DeltaValue[];
  readonly emaFilter: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
}

export function normalizeDeltaSupertrendParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaSupertrendParams {
  return normalizeDeltaRuleFromContract<DeltaSupertrendParams>(DELTA_SUPERTREND_RULE_ID, raw, mode);
}

function evaluateDeltaSupertrendBar(
  close: number,
  prevClose: number | null,
  stDir: 1 | -1 | null,
  prevStDir: 1 | -1 | null,
  ema21Val: DeltaValue,
  prevEma21Val: DeltaValue,
  emaFilterVal: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  p: DeltaSupertrendParams,
): { readonly condLong: boolean; readonly condShort: boolean } {
  if (
    prevClose === null ||
    stDir === null ||
    !isFiniteNumber(emaFilterVal) ||
    !isFiniteNumber(rsiVal) ||
    !isFiniteNumber(adxVal) ||
    adxVal < p.adx_min
  ) {
    return { condLong: false, condShort: false };
  }

  const flipUp = stDir === 1 && prevStDir === -1;
  const flipDn = stDir === -1 && prevStDir === 1;
  const crossUp = isFiniteNumber(ema21Val) && isFiniteNumber(prevEma21Val) && close > ema21Val && prevClose <= prevEma21Val;
  const crossDn = isFiniteNumber(ema21Val) && isFiniteNumber(prevEma21Val) && close < ema21Val && prevClose >= prevEma21Val;

  return {
    condLong: close > emaFilterVal && stDir === 1 && (flipUp || crossUp) && rsiVal >= 50 && rsiVal <= 72,
    condShort: close < emaFilterVal && stDir === -1 && (flipDn || crossDn) && rsiVal >= 28 && rsiVal <= 50,
  };
}

/**
 * Batch evaluator for Delta composite `supertrend` rule (`strategies.py:L1028-L1052`),
 * assigned catalog ID `delta_supertrend` while keeping CoinDCX `supertrend@1.0.0` separate.
 */
export function evaluateDeltaSupertrendRule(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaSupertrendParams,
  DeltaSupertrendIndicators,
  typeof DELTA_SUPERTREND_TEMPLATE_ID,
  typeof DELTA_SUPERTREND_RULE_ID,
  typeof DELTA_SUPERTREND_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  if (options.bars4h !== undefined) {
    resolveAuthenticClosed4hMacroSource(options.bars4h, options.macroGapPolicy ?? 'ALLOW_GAPS');
  }
  const p = normalizeDeltaSupertrendParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const ema21 = deltaEma(closes, 21);
  const emaFilter = deltaEma(closes, p.ema_filter);
  const rsi = deltaRsi(closes, p.rsi_period);
  const adx14 = deltaAdx(candles, 14).adx;
  const st = deltaSupertrend(candles, p.atr_period, p.atr_mult);

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const res = evaluateDeltaSupertrendBar(
      candles[i]!.close,
      i > 0 ? candles[i - 1]!.close : null,
      st.stDirection[i] ?? null,
      i > 0 ? (st.stDirection[i - 1] ?? null) : null,
      ema21[i] ?? null,
      i > 0 ? (ema21[i - 1] ?? null) : null,
      emaFilter[i] ?? null,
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
    templateId: DELTA_SUPERTREND_TEMPLATE_ID,
    ruleId: DELTA_SUPERTREND_RULE_ID,
    version: DELTA_SUPERTREND_VERSION,
    parameters: p,
    indicators: {
      supertrend: st.supertrend,
      stDirection: st.stDirection,
      stUpper: st.stUpper,
      stLower: st.stLower,
      ema21,
      emaFilter,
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
 * Bounded O(1)-per-bar incremental evaluator for `delta_supertrend`.
 */
export function createDeltaSupertrendIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaSupertrendParams,
  typeof DELTA_SUPERTREND_TEMPLATE_ID,
  typeof DELTA_SUPERTREND_RULE_ID,
  typeof DELTA_SUPERTREND_VERSION
> {
  const p = normalizeDeltaSupertrendParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const ema21Stream = new StreamingSeededEwm(21, 2.0 / 22);
  const emaFilterStream = new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1));
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = new StreamingAdx(14);
  const stStream = new StreamingSupertrend(p.atr_period, p.atr_mult);

  let prevClose: number | null = null;
  let prevEma21: DeltaValue = null;
  let prevStDir: 1 | -1 | null = null;

  return createOfflineDeltaIncrementalRunner(
    {
      templateId: DELTA_SUPERTREND_TEMPLATE_ID,
      ruleId: DELTA_SUPERTREND_RULE_ID,
      version: DELTA_SUPERTREND_VERSION,
      parameters: p,
      timeframeMinutes,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const ema21Val = ema21Stream.update(candle.close);
      const emaFilterVal = emaFilterStream.update(candle.close);
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream.update(candle);
      const stPoint = stStream.update(candle);

      const res = evaluateDeltaSupertrendBar(
        candle.close,
        prevClose,
        stPoint.stDirection,
        prevStDir,
        ema21Val,
        prevEma21,
        emaFilterVal,
        rsiVal,
        adxVal,
        p,
      );

      prevClose = candle.close;
      prevEma21 = ema21Val;
      prevStDir = stPoint.stDirection;
      return res;
    },
  );
}
