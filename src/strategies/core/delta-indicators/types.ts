/** Pure numerical primitives and strict candle validation contracts for Delta-parity indicators. */
import type { BacktestTimeframeMinutes } from '../strategy-catalog';

export type DeltaValue = number | null;

export interface DeltaCandle {
  readonly openTimeMs: number;
  readonly closeTimeMs: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

export const ONE_MINUTE_MS = 60_000;
export const FOUR_HOURS_MS = 240 * ONE_MINUTE_MS;
export const ONE_DAY_MS = 24 * 60 * ONE_MINUTE_MS;

export const SUPPORTED_DELTA_TIMEFRAMES: readonly BacktestTimeframeMinutes[] = [
  1, 3, 5, 15, 30, 45, 60, 120, 240,
];
const SUPPORTED_DELTA_TIMEFRAME_SET = new Set<number>(SUPPORTED_DELTA_TIMEFRAMES);

export type DeltaGapPolicy = 'ALLOW_GAPS' | 'REJECT_GAPS';

export interface DeltaCandleValidationSummary {
  readonly gapCount: number;
  readonly hasGaps: boolean;
}

/** Returns an immutable shallow copy of a `DeltaCandle` so caller mutations cannot alter accepted history. */
export function cloneFrozenDeltaCandle(c: DeltaCandle): DeltaCandle {
  return Object.freeze({
    openTimeMs: c.openTimeMs,
    closeTimeMs: c.closeTimeMs,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
  });
}

export const isFiniteNumber = (value: DeltaValue | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export function assertPositiveInteger(value: number, label = 'period'): number {
  if (!Number.isInteger(value) || value < 1 || value > 100_000) {
    throw new Error(`INVALID_DELTA_INDICATOR_PERIOD: ${label}=${value}`);
  }
  return value;
}

export function assertSupportedDeltaTimeframe(timeframeMinutes: number): BacktestTimeframeMinutes {
  if (!Number.isInteger(timeframeMinutes) || !SUPPORTED_DELTA_TIMEFRAME_SET.has(timeframeMinutes)) {
    throw new Error(`UNSUPPORTED_DELTA_TIMEFRAME: ${timeframeMinutes}`);
  }
  return timeframeMinutes as BacktestTimeframeMinutes;
}

/**
 * Validates a single closed UTC-aligned OHLCV candle against its configured timeframe and prior bar.
 * Rejects bad durations, misaligned UTC opens, duplicate/overlapping timestamps, negative/zero prices,
 * negative volume, invalid OHLC envelopes, and (when `REJECT_GAPS`) missing bars.
 */
export function assertValidSingleDeltaCandle(
  candle: DeltaCandle,
  previous: DeltaCandle | null,
  timeframeMinutes: number,
  options?: { readonly gapPolicy?: DeltaGapPolicy; readonly label?: string },
): void {
  const tf = assertSupportedDeltaTimeframe(timeframeMinutes);
  const stepMs = tf * ONE_MINUTE_MS;
  const tag = options?.label ?? `${tf}m`;

  if (
    candle === null ||
    typeof candle !== 'object' ||
    !Number.isSafeInteger(candle.openTimeMs) ||
    !Number.isSafeInteger(candle.closeTimeMs) ||
    candle.openTimeMs < 0 ||
    candle.closeTimeMs - candle.openTimeMs !== stepMs
  ) {
    throw new Error(
      `INVALID_DELTA_CANDLE_DURATION(${tag}): expected=${stepMs}ms actual=${candle ? candle.closeTimeMs - candle.openTimeMs : 'invalid'}`,
    );
  }

  if (candle.openTimeMs % stepMs !== 0) {
    throw new Error(`MISALIGNED_DELTA_CANDLE_OPEN(${tag}): openTimeMs=${candle.openTimeMs}`);
  }

  if (previous !== null) {
    if (candle.openTimeMs === previous.openTimeMs) {
      throw new Error(`DUPLICATE_DELTA_CANDLE(${tag}): openTimeMs=${candle.openTimeMs}`);
    }
    if (candle.openTimeMs < previous.closeTimeMs) {
      throw new Error(
        `OVERLAPPING_OR_OUT_OF_ORDER_DELTA_CANDLE(${tag}): prevClose=${previous.closeTimeMs} curOpen=${candle.openTimeMs}`,
      );
    }
    if ((options?.gapPolicy ?? 'ALLOW_GAPS') === 'REJECT_GAPS' && candle.openTimeMs !== previous.closeTimeMs) {
      throw new Error(
        `DELTA_CANDLE_GAP_DETECTED(${tag}): expectedOpen=${previous.closeTimeMs} actualOpen=${candle.openTimeMs}`,
      );
    }
  }

  if (
    !Number.isFinite(candle.open) ||
    !Number.isFinite(candle.high) ||
    !Number.isFinite(candle.low) ||
    !Number.isFinite(candle.close) ||
    !Number.isFinite(candle.volume) ||
    candle.open <= 0 ||
    candle.high <= 0 ||
    candle.low <= 0 ||
    candle.close <= 0 ||
    candle.volume < 0 ||
    candle.low > Math.min(candle.open, candle.close) ||
    candle.high < Math.max(candle.open, candle.close) ||
    candle.low > candle.high
  ) {
    throw new Error(`INVALID_DELTA_CANDLE_OHLCV(${tag}): openTimeMs=${candle.openTimeMs}`);
  }
}

export function assertValidStrategyCandles(
  candles: readonly DeltaCandle[],
  timeframeMinutes: number,
  options?: { readonly gapPolicy?: DeltaGapPolicy; readonly label?: string },
): DeltaCandleValidationSummary {
  const tf = assertSupportedDeltaTimeframe(timeframeMinutes);
  const gapPolicy = options?.gapPolicy ?? 'ALLOW_GAPS';
  let gapCount = 0;

  for (let i = 0; i < candles.length; i++) {
    const prev = i > 0 ? candles[i - 1]! : null;
    const cur = candles[i]!;
    assertValidSingleDeltaCandle(cur, prev, tf, { gapPolicy, label: options?.label ?? `${tf}m` });
    if (prev !== null && cur.openTimeMs > prev.closeTimeMs) {
      gapCount++;
    }
  }
  return { gapCount, hasGaps: gapCount > 0 };
}

export function assertValidClosed4hCandles(
  bars4h: readonly DeltaCandle[],
  options?: { readonly gapPolicy?: DeltaGapPolicy },
): DeltaCandleValidationSummary {
  return assertValidStrategyCandles(bars4h, 240, {
    gapPolicy: options?.gapPolicy ?? 'ALLOW_GAPS',
    label: 'macro_4h',
  });
}

export function assertOrderedDeltaCandles(candles: readonly DeltaCandle[]): void {
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    if (
      !Number.isSafeInteger(c.openTimeMs) ||
      !Number.isSafeInteger(c.closeTimeMs) ||
      c.closeTimeMs <= c.openTimeMs ||
      (i > 0 && candles[i - 1]!.closeTimeMs > c.openTimeMs) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      !Number.isFinite(c.volume) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0 ||
      c.volume < 0 ||
      c.low > Math.min(c.open, c.close) ||
      c.high < Math.max(c.open, c.close) ||
      c.low > c.high
    ) {
      throw new Error(`INVALID_DELTA_CANDLES: bar=${i}`);
    }
  }
}
