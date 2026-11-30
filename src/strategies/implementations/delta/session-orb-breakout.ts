import {
  ONE_DAY_MS,
  ONE_MINUTE_MS,
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaDonchian,
  deltaEma,
  deltaRsi,
  deltaRvol,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaValue,
} from '../../core/delta-indicators';

const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;
import {
  type DeltaParameterValidationMode,
  normalizeDeltaRuleFromContract,
} from '../../core/delta-parameter-contracts';
import {
  StreamingRollingExtremum,
  StreamingRollingMean,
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

export const DELTA_SESSION_ORB_TEMPLATE_ID = 'session_orb_breakout' as const;
export const DELTA_SESSION_ORB_RULE_ID = 'session_orb_breakout' as const;
export const DELTA_SESSION_ORB_VERSION = '1.0.0' as const;

export type DeltaSessionOrbParams = {
  readonly box_lookback: number;
  readonly session_start_utc: number;
  readonly session_end_utc: number;
  readonly ema_trend: number;
  readonly rvol_min: number;
  readonly rsi_period: number;
};

export interface DeltaSessionOrbIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly orbHigh: readonly DeltaValue[];
  readonly orbLow: readonly DeltaValue[];
  readonly emaTrend: readonly DeltaValue[];
  readonly rvol: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
}

export function normalizeDeltaSessionOrbParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaSessionOrbParams {
  return normalizeDeltaRuleFromContract<DeltaSessionOrbParams>(DELTA_SESSION_ORB_RULE_ID, raw, mode);
}

/**
 * Matches Python `bars.index.tz_convert("UTC").hour` strictly against candle `openTimeMs`
 * (never `closeTimeMs` and never local timezone offsets).
 */
function utcOpenHour(openTimeMs: number): number {
  const dayOffset = ((openTimeMs % ONE_DAY_MS) + ONE_DAY_MS) % ONE_DAY_MS;
  return Math.floor(dayOffset / ONE_HOUR_MS);
}

function evaluateSessionOrbBar(
  candle: DeltaCandle,
  orbHigh: DeltaValue,
  orbLow: DeltaValue,
  emaTrendVal: DeltaValue,
  rvolVal: DeltaValue,
  rsiVal: DeltaValue,
  p: DeltaSessionOrbParams,
): { readonly condLong: boolean; readonly condShort: boolean } {
  const hour = utcOpenHour(candle.openTimeMs);
  if (
    hour < p.session_start_utc ||
    hour >= p.session_end_utc ||
    !isFiniteNumber(emaTrendVal) ||
    !isFiniteNumber(rvolVal) ||
    rvolVal < p.rvol_min ||
    !isFiniteNumber(rsiVal)
  ) {
    return { condLong: false, condShort: false };
  }

  return {
    condLong:
      isFiniteNumber(orbHigh) &&
      candle.close > orbHigh &&
      candle.close > candle.open &&
      candle.close > emaTrendVal &&
      rsiVal >= 50 &&
      rsiVal <= 74,
    condShort:
      isFiniteNumber(orbLow) &&
      candle.close < orbLow &&
      candle.close < candle.open &&
      candle.close < emaTrendVal &&
      rsiVal >= 26 &&
      rsiVal <= 50,
  };
}

/**
 * Batch evaluator for Delta `session_orb_breakout` (`strategies.py:L557-L579`).
 */
export function evaluateDeltaSessionOrbBreakout(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaSessionOrbParams,
  DeltaSessionOrbIndicators,
  typeof DELTA_SESSION_ORB_TEMPLATE_ID,
  typeof DELTA_SESSION_ORB_RULE_ID,
  typeof DELTA_SESSION_ORB_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  if (options.bars4h !== undefined) {
    resolveAuthenticClosed4hMacroSource(options.bars4h, options.macroGapPolicy ?? 'ALLOW_GAPS');
  }
  const p = normalizeDeltaSessionOrbParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const { dcHigh: orbHigh, dcLow: orbLow } = deltaDonchian(candles, p.box_lookback);
  const emaTrend = deltaEma(closes, p.ema_trend);
  const rvol = deltaRvol(candles, 20);
  const rsi = deltaRsi(closes, p.rsi_period);

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const res = evaluateSessionOrbBar(
      candles[i]!,
      orbHigh[i] ?? null,
      orbLow[i] ?? null,
      emaTrend[i] ?? null,
      rvol[i] ?? null,
      rsi[i] ?? null,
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
    templateId: DELTA_SESSION_ORB_TEMPLATE_ID,
    ruleId: DELTA_SESSION_ORB_RULE_ID,
    version: DELTA_SESSION_ORB_VERSION,
    parameters: p,
    indicators: { orbHigh, orbLow, emaTrend, rvol, rsi },
    rawCondLong,
    rawCondShort,
    condLong,
    condShort,
    signal,
    events,
  };
}

/**
 * Bounded O(1)-amortized incremental evaluator for Delta `session_orb_breakout`.
 */
export function createDeltaSessionOrbBreakoutIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaSessionOrbParams,
  typeof DELTA_SESSION_ORB_TEMPLATE_ID,
  typeof DELTA_SESSION_ORB_RULE_ID,
  typeof DELTA_SESSION_ORB_VERSION
> {
  const p = normalizeDeltaSessionOrbParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const orbHighStream = new StreamingRollingExtremum('max', p.box_lookback, p.box_lookback);
  const orbLowStream = new StreamingRollingExtremum('min', p.box_lookback, p.box_lookback);
  const emaTrendStream = new StreamingSeededEwm(p.ema_trend, 2.0 / (p.ema_trend + 1));
  const volMeanStream = new StreamingRollingMean(20, 20);
  const rsiStream = new StreamingRsi(p.rsi_period);

  let prevOrbHigh: DeltaValue = null;
  let prevOrbLow: DeltaValue = null;

  return createOfflineDeltaIncrementalRunner(
    {
      templateId: DELTA_SESSION_ORB_TEMPLATE_ID,
      ruleId: DELTA_SESSION_ORB_RULE_ID,
      version: DELTA_SESSION_ORB_VERSION,
      parameters: p,
      timeframeMinutes,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const orbH = prevOrbHigh;
      const orbL = prevOrbLow;
      const emaVal = emaTrendStream.update(candle.close);
      const volMa = volMeanStream.update(candle.volume);
      const rvolVal = isFiniteNumber(volMa) && volMa > 0 ? candle.volume / volMa : null;
      const rsiVal = rsiStream.update(candle.close);

      const res = evaluateSessionOrbBar(candle, orbH, orbL, emaVal, rvolVal, rsiVal, p);

      prevOrbHigh = orbHighStream.update(candle.high);
      prevOrbLow = orbLowStream.update(candle.low);
      return res;
    },
  );
}
