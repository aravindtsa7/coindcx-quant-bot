import { assertPositiveInteger, isFiniteNumber, type DeltaValue } from './types';

/**
 * Policy controlling EWM recovery after interior `null` gaps (`missingGap > 0`).
 * - `'PANDAS_3_0_PINNED'`: exact byte-for-byte parity with pinned Delta Pandas `3.0.6` (`ewm(adjust=False, ignore_na=False)`),
 *   matching Pandas `3.0.6` Cython behavior at `alpha === 0.5` (`com === 1.0`, `span === 3`).
 * - `'MATHEMATICAL_NORMALIZED'`: continuous denominator-normalized formula `(decay * w + alpha * v) / (decay + alpha)` across all alphas including `0.5`.
 */
export type DeltaEwmGapPolicy = 'PANDAS_3_0_PINNED' | 'MATHEMATICAL_NORMALIZED';

export interface DeltaEwmOptions {
  readonly rejectSparsePreSeed?: boolean;
  readonly ewmGapPolicy?: DeltaEwmGapPolicy;
}

function stepEwmMissingGap(
  state: number,
  value: number,
  alpha: number,
  oneMinusAlpha: number,
  missingGap: number,
  policy: DeltaEwmGapPolicy,
): number {
  if (missingGap === 0) {
    return alpha * value + oneMinusAlpha * state;
  }
  const decay = Math.pow(oneMinusAlpha, missingGap + 1);
  if (policy === 'PANDAS_3_0_PINNED' && alpha === 0.5) {
    return decay * state + (1.0 - decay) * value;
  }
  return (decay * state + alpha * value) / (decay + alpha);
}

/**
 * Simple moving average matching Pandas `s.rolling(n, min_periods=n).mean()`.
 * Any unavailable element inside the active n-bar window renders that output unavailable (`null`).
 */
export function deltaSma(values: readonly DeltaValue[], period: number): DeltaValue[] {
  const n = assertPositiveInteger(period, 'sma');
  const len = values.length;
  const out = new Array<DeltaValue>(len);
  let sum = 0;
  let missing = 0;

  for (let i = 0; i < len; i++) {
    const v = values[i];
    if (isFiniteNumber(v)) sum += v;
    else missing++;

    if (i >= n) {
      const old = values[i - n];
      if (isFiniteNumber(old)) sum -= old;
      else missing--;
    }

    out[i] = i + 1 >= n && missing === 0 ? sum / n : null;
  }
  return out;
}

/**
 * Matches Delta `_seeded_ewm(s, n, alpha)` (`strategies.py:L34-L42`):
 * Finds the n-th valid index (`seed_idx = valid[0] + n - 1`), initializes with
 * `nanmean(arr[valid[0] : seed_idx + 1])`, masks indices `< seed_idx` to `null`,
 * and runs Pandas `ewm(alpha=alpha, adjust=False, ignore_na=False).mean()` from `seed_idx`.
 *
 * Pre-seed sparse note: when `options.rejectSparsePreSeed` is `true`, internal nulls inside the
 * initial `period`-bar seed window are rejected because scanning forward for `n` non-null values
 * breaks strict causal prefix invariance before the seed index completes.
 */
export function deltaSeededEwm(
  values: readonly DeltaValue[],
  period: number,
  alpha: number,
  options?: DeltaEwmOptions,
): DeltaValue[] {
  const n = assertPositiveInteger(period, 'ewm');
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) {
    throw new Error(`INVALID_EWM_ALPHA: ${alpha}`);
  }
  const gapPolicy: DeltaEwmGapPolicy = options?.ewmGapPolicy ?? 'PANDAS_3_0_PINNED';
  const len = values.length;
  const out = new Array<DeltaValue>(len).fill(null);

  let firstValid = -1;
  let validCount = 0;
  for (let i = 0; i < len; i++) {
    if (isFiniteNumber(values[i])) {
      if (firstValid === -1) firstValid = i;
      validCount++;
      if (validCount >= n) break;
    } else if (options?.rejectSparsePreSeed && firstValid !== -1) {
      throw new Error(`UNSUPPORTED_SPARSE_PRE_SEED_EWM: null at index ${i} before period=${n} seed complete`);
    }
  }
  if (validCount < n || firstValid === -1) {
    return out;
  }

  const seedIdx = firstValid + n - 1;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = firstValid; i <= seedIdx; i++) {
    const v = values[i];
    if (isFiniteNumber(v)) {
      seedSum += v;
      seedCount++;
    } else if (options?.rejectSparsePreSeed) {
      throw new Error(`UNSUPPORTED_SPARSE_PRE_SEED_EWM: null at index ${i} before period=${n} seed complete`);
    }
  }
  if (seedCount === 0) return out;

  let weighted = seedSum / seedCount;
  const oneMinusAlpha = 1.0 - alpha;
  let missingGap = 0;
  out[seedIdx] = weighted;

  for (let i = seedIdx + 1; i < len; i++) {
    const v = values[i];
    if (isFiniteNumber(v)) {
      weighted = stepEwmMissingGap(weighted, v, alpha, oneMinusAlpha, missingGap, gapPolicy);
      missingGap = 0;
      out[i] = weighted;
    } else {
      missingGap++;
      out[i] = weighted;
    }
  }
  return out;
}

/** Delta SMA-seeded Exponential Moving Average (`alpha = 2 / (n + 1)`). */
export function deltaEma(
  values: readonly DeltaValue[],
  period: number,
  options?: DeltaEwmOptions,
): DeltaValue[] {
  const n = assertPositiveInteger(period, 'ema');
  return deltaSeededEwm(values, n, 2.0 / (n + 1), options);
}

/** Delta SMA-seeded Wilder's Moving Average (`alpha = 1 / n`). */
export function deltaRma(
  values: readonly DeltaValue[],
  period: number,
  options?: DeltaEwmOptions,
): DeltaValue[] {
  const n = assertPositiveInteger(period, 'rma');
  return deltaSeededEwm(values, n, 1.0 / n, options);
}

/**
 * Matches Pandas `s.ewm(span=span, adjust=False, min_periods=minPeriods).mean()` directly
 * (used by Delta `obv_ema` at `strategies.py:L178` — initialized on the first valid observation,
 * NOT SMA-seeded, masking outputs until `minPeriods` valid observations have accrued).
 */
export function deltaFirstValueEwm(
  values: readonly DeltaValue[],
  span: number,
  minPeriods = span,
  options?: { readonly ewmGapPolicy?: DeltaEwmGapPolicy },
): DeltaValue[] {
  const s = assertPositiveInteger(span, 'ewm_span');
  const minP = assertPositiveInteger(minPeriods, 'ewm_min_periods');
  if (minP > s) {
    throw new Error(`INVALID_EWM_MIN_PERIODS: ${minP} > ${s}`);
  }
  const gapPolicy: DeltaEwmGapPolicy = options?.ewmGapPolicy ?? 'PANDAS_3_0_PINNED';
  const alpha = 2.0 / (s + 1);
  const oneMinusAlpha = 1.0 - alpha;
  const len = values.length;
  const out = new Array<DeltaValue>(len).fill(null);

  let initialized = false;
  let validCount = 0;
  let state = 0;
  let missingGap = 0;

  for (let i = 0; i < len; i++) {
    const v = values[i];
    if (isFiniteNumber(v)) {
      validCount++;
      if (!initialized) {
        state = v;
        initialized = true;
      } else {
        state = stepEwmMissingGap(state, v, alpha, oneMinusAlpha, missingGap, gapPolicy);
      }
      missingGap = 0;
      out[i] = validCount >= minP ? state : null;
    } else if (initialized) {
      missingGap++;
      out[i] = validCount >= minP ? state : null;
    }
  }
  return out;
}
