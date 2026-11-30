import { assertPositiveInteger, isFiniteNumber, type DeltaCandle, type DeltaValue } from './types';

function validateMinPeriods(windowSize: number, minPeriods: number): number {
  const n = assertPositiveInteger(windowSize, 'rolling_window');
  const minP = assertPositiveInteger(minPeriods, 'min_periods');
  if (minP > n) {
    throw new Error(`INVALID_ROLLING_MIN_PERIODS: ${minP} > ${n}`);
  }
  return minP;
}

/**
 * Causal shift (`periods >= 0`). Refuses negative offsets so future values cannot be read.
 */
export function deltaShift<T>(values: readonly T[], periods = 1): (T | null)[] {
  if (!Number.isInteger(periods) || periods < 0) {
    throw new Error(`LOOKAHEAD_SHIFT_FORBIDDEN: periods=${periods}`);
  }
  const len = values.length;
  const out = new Array<T | null>(len);
  for (let i = 0; i < len; i++) {
    out[i] = i >= periods ? (values[i - periods] ?? null) : null;
  }
  return out;
}

/** Rolling sum over non-null elements within window, requiring `minPeriods` valid values. */
export function deltaRollingSum(
  values: readonly DeltaValue[],
  windowSize: number,
  minPeriods = windowSize,
): DeltaValue[] {
  const n = assertPositiveInteger(windowSize, 'rolling_sum');
  const minP = validateMinPeriods(n, minPeriods);
  const len = values.length;
  const out = new Array<DeltaValue>(len);
  let sum = 0;
  let validCount = 0;

  for (let i = 0; i < len; i++) {
    const v = values[i];
    if (isFiniteNumber(v)) {
      sum += v;
      validCount++;
    }
    if (i >= n) {
      const old = values[i - n];
      if (isFiniteNumber(old)) {
        sum -= old;
        validCount--;
      }
    }
    out[i] = validCount >= minP ? sum : null;
  }
  return out;
}

/** Rolling mean over non-null elements within window, requiring `minPeriods` valid values. */
export function deltaRollingMean(
  values: readonly DeltaValue[],
  windowSize: number,
  minPeriods = windowSize,
): DeltaValue[] {
  const n = assertPositiveInteger(windowSize, 'rolling_mean');
  const minP = validateMinPeriods(n, minPeriods);
  const len = values.length;
  const out = new Array<DeltaValue>(len);
  let sum = 0;
  let validCount = 0;

  for (let i = 0; i < len; i++) {
    const v = values[i];
    if (isFiniteNumber(v)) {
      sum += v;
      validCount++;
    }
    if (i >= n) {
      const old = values[i - n];
      if (isFiniteNumber(old)) {
        sum -= old;
        validCount--;
      }
    }
    out[i] = validCount >= minP ? sum / validCount : null;
  }
  return out;
}

/** Monotonic-deque O(N) rolling minimum supporting arbitrary `minPeriods` and internal nulls. */
export function deltaRollingMin(
  values: readonly DeltaValue[],
  windowSize: number,
  minPeriods = windowSize,
): DeltaValue[] {
  const n = assertPositiveInteger(windowSize, 'rolling_min');
  const minP = validateMinPeriods(n, minPeriods);
  const len = values.length;
  const out = new Array<DeltaValue>(len);
  const deque: number[] = [];
  let head = 0;
  let validCount = 0;

  for (let i = 0; i < len; i++) {
    const cutoff = i - n;
    if (cutoff >= 0 && isFiniteNumber(values[cutoff])) {
      validCount--;
    }
    while (head < deque.length && deque[head]! <= cutoff) {
      head++;
    }
    const v = values[i];
    if (isFiniteNumber(v)) {
      validCount++;
      while (deque.length > head && values[deque[deque.length - 1]!]! >= v) {
        deque.pop();
      }
      deque.push(i);
    }
    if (head > 1024 && head * 2 >= deque.length) {
      deque.splice(0, head);
      head = 0;
    }
    out[i] = validCount >= minP && head < deque.length ? values[deque[head]!]! : null;
  }
  return out;
}

/** Monotonic-deque O(N) rolling maximum supporting arbitrary `minPeriods` and internal nulls. */
export function deltaRollingMax(
  values: readonly DeltaValue[],
  windowSize: number,
  minPeriods = windowSize,
): DeltaValue[] {
  const n = assertPositiveInteger(windowSize, 'rolling_max');
  const minP = validateMinPeriods(n, minPeriods);
  const len = values.length;
  const out = new Array<DeltaValue>(len);
  const deque: number[] = [];
  let head = 0;
  let validCount = 0;

  for (let i = 0; i < len; i++) {
    const cutoff = i - n;
    if (cutoff >= 0 && isFiniteNumber(values[cutoff])) {
      validCount--;
    }
    while (head < deque.length && deque[head]! <= cutoff) {
      head++;
    }
    const v = values[i];
    if (isFiniteNumber(v)) {
      validCount++;
      while (deque.length > head && values[deque[deque.length - 1]!]! <= v) {
        deque.pop();
      }
      deque.push(i);
    }
    if (head > 1024 && head * 2 >= deque.length) {
      deque.splice(0, head);
      head = 0;
    }
    out[i] = validCount >= minP && head < deque.length ? values[deque[head]!]! : null;
  }
  return out;
}

/**
 * Numerically stable O(N) Welford rolling population standard deviation (`ddof = 0`),
 * matching Pandas `s.rolling(n, min_periods=minPeriods).std(ddof=0)`.
 */
export function deltaRollingStdPop(
  values: readonly DeltaValue[],
  windowSize: number,
  minPeriods = windowSize,
): DeltaValue[] {
  const n = assertPositiveInteger(windowSize, 'rolling_std');
  const minP = validateMinPeriods(n, minPeriods);
  const len = values.length;
  const out = new Array<DeltaValue>(len);

  let mean = 0;
  let m2 = 0;
  let count = 0;

  for (let i = 0; i < len; i++) {
    if (i >= n) {
      const old = values[i - n];
      if (isFiniteNumber(old)) {
        if (count === 1) {
          mean = 0;
          m2 = 0;
          count = 0;
        } else {
          const nextMean = (mean * count - old) / (count - 1);
          m2 -= (old - mean) * (old - nextMean);
          mean = nextMean;
          count--;
        }
      }
    }
    const v = values[i];
    if (isFiniteNumber(v)) {
      count++;
      const d1 = v - mean;
      mean += d1 / count;
      m2 += d1 * (v - mean);
    }
    // Periodically re-center M2 directly on the current window to prevent accumulated cancellation drift
    if (count > 0 && (i & 2047) === 0) {
      let s = 0;
      const start = Math.max(0, i - n + 1);
      for (let j = start; j <= i; j++) {
        const w = values[j];
        if (isFiniteNumber(w)) s += w;
      }
      mean = s / count;
      let ss = 0;
      for (let j = start; j <= i; j++) {
        const w = values[j];
        if (isFiniteNumber(w)) {
          const d = w - mean;
          ss += d * d;
        }
      }
      m2 = ss;
    }
    out[i] = count >= minP ? Math.sqrt(Math.max(0, m2 / count)) : null;
  }
  return out;
}

function binarySearch(arr: readonly number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Matches Pandas `s.rolling(n, min_periods=minPeriods).quantile(q)` (linear interpolation).
 * Uses an incrementally maintained sorted buffer for fast large-history scaling.
 */
export function deltaRollingQuantile(
  values: readonly DeltaValue[],
  windowSize: number,
  quantile: number,
  minPeriods = windowSize,
): DeltaValue[] {
  const n = assertPositiveInteger(windowSize, 'rolling_quantile');
  const minP = validateMinPeriods(n, minPeriods);
  if (!Number.isFinite(quantile) || quantile < 0 || quantile > 1) {
    throw new Error(`INVALID_QUANTILE: ${quantile}`);
  }
  const len = values.length;
  const out = new Array<DeltaValue>(len);
  const sorted: number[] = [];

  for (let i = 0; i < len; i++) {
    if (i >= n) {
      const old = values[i - n];
      if (isFiniteNumber(old)) {
        const idx = binarySearch(sorted, old);
        if (idx < sorted.length && sorted[idx] === old) {
          sorted.splice(idx, 1);
        }
      }
    }
    const v = values[i];
    if (isFiniteNumber(v)) {
      const idx = binarySearch(sorted, v);
      sorted.splice(idx, 0, v);
    }

    const m = sorted.length;
    if (m < minP) {
      out[i] = null;
      continue;
    }
    const rank = (m - 1) * quantile;
    const lo = Math.floor(rank);
    const hi = Math.ceil(rank);
    out[i] = lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
  }
  return out;
}

/** Matches Pandas `cond.rolling(n, min_periods=minPeriods).max().astype(bool)`. */
export function deltaRollingAnyTrue(
  flags: readonly (boolean | null)[],
  windowSize: number,
  minPeriods = 1,
): boolean[] {
  const n = assertPositiveInteger(windowSize, 'rolling_any');
  const minP = validateMinPeriods(n, minPeriods);
  const len = flags.length;
  const out = new Array<boolean>(len);
  let trueCount = 0;
  let validCount = 0;

  for (let i = 0; i < len; i++) {
    const f = flags[i];
    if (f !== null && f !== undefined) {
      validCount++;
      if (f) trueCount++;
    }
    if (i >= n) {
      const old = flags[i - n];
      if (old !== null && old !== undefined) {
        validCount--;
        if (old) trueCount--;
      }
    }
    out[i] = validCount >= minP && trueCount > 0;
  }
  return out;
}

/** Matches Pandas `cond.rolling(n, min_periods=minPeriods).min().astype(bool)`. */
export function deltaRollingAllTrue(
  flags: readonly (boolean | null)[],
  windowSize: number,
  minPeriods = windowSize,
): boolean[] {
  const n = assertPositiveInteger(windowSize, 'rolling_all');
  const minP = validateMinPeriods(n, minPeriods);
  const len = flags.length;
  const out = new Array<boolean>(len);
  let trueCount = 0;
  let validCount = 0;

  for (let i = 0; i < len; i++) {
    const f = flags[i];
    if (f !== null && f !== undefined) {
      validCount++;
      if (f) trueCount++;
    }
    if (i >= n) {
      const old = flags[i - n];
      if (old !== null && old !== undefined) {
        validCount--;
        if (old) trueCount--;
      }
    }
    out[i] = validCount >= minP && trueCount === validCount;
  }
  return out;
}

/**
 * Matches Delta `abs(close - open) / (high - low)` with zero-range replacement `.replace(0.0, np.nan)`:
 * returns `null` when candle range <= 0 so zero-range bars never turn undefined ratios into true conditions.
 */
export function deltaCandleBodyRatio(candle: DeltaCandle): DeltaValue {
  const span = candle.high - candle.low;
  return span > 0 ? Math.abs(candle.close - candle.open) / span : null;
}

/** Upper wick / candle range; returns `null` when candle range <= 0. */
export function deltaUpperWickRatio(candle: DeltaCandle): DeltaValue {
  const span = candle.high - candle.low;
  return span > 0 ? (candle.high - Math.max(candle.open, candle.close)) / span : null;
}

/** Lower wick / candle range; returns `null` when candle range <= 0. */
export function deltaLowerWickRatio(candle: DeltaCandle): DeltaValue {
  const span = candle.high - candle.low;
  return span > 0 ? (Math.min(candle.open, candle.close) - candle.low) / span : null;
}

export interface DeltaDonchianOutput {
  readonly dcHigh: DeltaValue[];
  readonly dcLow: DeltaValue[];
}

/**
 * Prior-N Donchian Channel matching `strategies.py:L151-L159` (strictly excludes current bar).
 */
export function deltaDonchian(candles: readonly DeltaCandle[], period = 20): DeltaDonchianOutput {
  const n = assertPositiveInteger(period, 'donchian');
  const len = candles.length;
  const highs = new Array<number>(len);
  const lows = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    highs[i] = candles[i]!.high;
    lows[i] = candles[i]!.low;
  }
  return {
    dcHigh: deltaShift(deltaRollingMax(highs, n, n), 1),
    dcLow: deltaShift(deltaRollingMin(lows, n, n), 1),
  };
}
