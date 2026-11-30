import { strategySha256CanonicalJson } from '../../core/canonical';
import {
  ONE_DAY_MS,
  assertPositiveInteger,
  assertSupportedDeltaTimeframe,
  assertValidClosed4hCandles,
  assertValidSingleDeltaCandle,
  cloneFrozenDeltaCandle,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaEwmGapPolicy,
  type DeltaGapPolicy,
  type DeltaValue,
} from '../../core/delta-indicators';
import type {
  DeltaAppliedEntryFiltersResult,
  DeltaEntryEventType,
  DeltaExitEventType,
  DeltaExternalEntryFilters,
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaSignal,
  DeltaSignalEvent,
  DeltaStrategyBarResult,
  DeltaStrategyVersion,
} from './types';

export function toDeltaEntryEvent(signal: DeltaSignal): DeltaEntryEventType {
  return signal === 1 ? 'LONG_ENTRY_EVENT' : signal === -1 ? 'SHORT_ENTRY_EVENT' : 'NO_ENTRY_EVENT';
}

export function toDeltaExitEvent(exitSignal: DeltaSignal): DeltaExitEventType {
  return exitSignal === 1 ? 'EXIT_LONG_EVENT' : exitSignal === -1 ? 'EXIT_SHORT_EVENT' : 'NONE';
}

export function buildDeltaSignalEvents(
  candles: readonly DeltaCandle[],
  rawCondLong: readonly boolean[],
  rawCondShort: readonly boolean[],
  condLong: readonly boolean[],
  condShort: readonly boolean[],
  signal: readonly DeltaSignal[],
  exitSignal?: readonly DeltaSignal[],
): DeltaSignalEvent[] {
  const out = new Array<DeltaSignalEvent>(candles.length);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const sig = signal[i]!;
    const ex = exitSignal ? (exitSignal[i] ?? 0) : 0;
    out[i] = {
      openTimeMs: c.openTimeMs,
      closeTimeMs: c.closeTimeMs,
      rawSignal: sig,
      entryEvent: toDeltaEntryEvent(sig),
      exitEvent: toDeltaExitEvent(ex),
      requestsPositionExit: ex !== 0,
      ...(exitSignal !== undefined ? { exitSignal: ex } : {}),
      rawCondLong: Boolean(rawCondLong[i]),
      rawCondShort: Boolean(rawCondShort[i]),
      condLong: Boolean(condLong[i]),
      condShort: Boolean(condShort[i]),
    };
  }
  return out;
}

/**
 * Matches Delta `_edge(cond)` (`strategies.py:L192-L196`):
 * returns true only on False -> True transitions (`bar 0` starts with prior = false).
 */
export function deltaEdge(cond: readonly boolean[]): boolean[] {
  const len = cond.length;
  const out = new Array<boolean>(len);
  let prev = false;
  for (let i = 0; i < len; i++) {
    const cur = Boolean(cond[i]);
    out[i] = cur && !prev;
    prev = cur;
  }
  return out;
}

/**
 * Matches Delta `_signal(long, short)` (`strategies.py:L199-L201`):
 * `np.select([_edge(long), _edge(short)], [1, -1], 0)` with long-first precedence.
 */
export function deltaSignalFromConditions(
  condLong: readonly boolean[],
  condShort: readonly boolean[],
): DeltaSignal[] {
  if (condLong.length !== condShort.length) {
    throw new Error(`DELTA_CONDITION_LENGTH_MISMATCH: ${condLong.length} !== ${condShort.length}`);
  }
  const len = condLong.length;
  const out = new Array<DeltaSignal>(len);
  let prevLong = false;
  let prevShort = false;
  for (let i = 0; i < len; i++) {
    const curLong = Boolean(condLong[i]);
    const curShort = Boolean(condShort[i]);
    const longEdge = curLong && !prevLong;
    const shortEdge = curShort && !prevShort;
    out[i] = longEdge ? 1 : shortEdge ? -1 : 0;
    prevLong = curLong;
    prevShort = curShort;
  }
  return out;
}

/**
 * Matches Delta `apply_entry_filters(out, filters, count_mask)` (`strategies.py:L291-L336`).
 * Filters constrain the level conditions BEFORE edge triggering so a blocked transition never consumes a later entry.
 */
export function applyDeltaEntryFilters(
  condLong: readonly boolean[],
  condShort: readonly boolean[],
  filters: DeltaExternalEntryFilters,
  countMask?: readonly boolean[],
  candles?: readonly DeltaCandle[],
): DeltaAppliedEntryFiltersResult {
  const len = condLong.length;
  if (condShort.length !== len) {
    throw new Error(`DELTA_FILTER_LENGTH_MISMATCH: condShort=${condShort.length} vs ${len}`);
  }
  if (countMask !== undefined && countMask.length !== len) {
    throw new Error(`DELTA_COUNT_MASK_LENGTH_MISMATCH: ${countMask.length} vs ${len}`);
  }
  if (candles !== undefined && candles.length !== len) {
    throw new Error(`DELTA_CANDLES_LENGTH_MISMATCH: ${candles.length} vs ${len}`);
  }

  const filterNames = Object.keys(filters);
  const okLong = new Array<boolean>(len).fill(true);
  const okShort = new Array<boolean>(len).fill(true);

  for (const name of filterNames) {
    const pair = filters[name]!;
    if (pair.allowLong.length !== len || pair.allowShort.length !== len) {
      throw new Error(`DELTA_FILTER_SERIES_LENGTH_MISMATCH: ${name}`);
    }
    for (let i = 0; i < len; i++) {
      if (!pair.allowLong[i]) okLong[i] = false;
      if (!pair.allowShort[i]) okShort[i] = false;
    }
  }

  const filteredCondLong = new Array<boolean>(len);
  const filteredCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    filteredCondLong[i] = Boolean(condLong[i]) && okLong[i]!;
    filteredCondShort[i] = Boolean(condShort[i]) && okShort[i]!;
  }

  const signal = deltaSignalFromConditions(filteredCondLong, filteredCondShort);
  const rawEdgeL = deltaEdge(condLong);
  const rawEdgeS = deltaEdge(condShort);

  let rawTransitions = 0;
  let entriesFired = 0;
  let rawTransitionsPassed = 0;
  let entriesFiredNotAtRawTransition = 0;

  const blockedByName: Record<string, boolean[]> = {};
  const rejectedByFilter: Record<string, number> = {};
  const rejectedOnlyByFilter: Record<string, number> = {};

  for (const name of filterNames) {
    const pair = filters[name]!;
    const blocked = new Array<boolean>(len);
    for (let i = 0; i < len; i++) {
      const inWin = countMask === undefined ? true : Boolean(countMask[i]);
      blocked[i] = inWin && ((rawEdgeL[i]! && !pair.allowLong[i]) || (rawEdgeS[i]! && !pair.allowShort[i]));
    }
    blockedByName[name] = blocked;
  }

  for (const name of filterNames) {
    const blocked = blockedByName[name]!;
    let rejectedCount = 0;
    let rejectedOnlyCount = 0;
    for (let i = 0; i < len; i++) {
      if (!blocked[i]) continue;
      rejectedCount++;
      let blockedByOther = false;
      for (const other of filterNames) {
        if (other !== name && blockedByName[other]![i]) {
          blockedByOther = true;
          break;
        }
      }
      if (!blockedByOther) rejectedOnlyCount++;
    }
    rejectedByFilter[name] = rejectedCount;
    rejectedOnlyByFilter[name] = rejectedOnlyCount;
  }

  let rejectedByAll: number | undefined;
  if (filterNames.length > 1) {
    let allCount = 0;
    for (let i = 0; i < len; i++) {
      if (filterNames.every((name) => blockedByName[name]![i])) allCount++;
    }
    rejectedByAll = allCount;
  }

  for (let i = 0; i < len; i++) {
    const inWin = countMask === undefined ? true : Boolean(countMask[i]);
    const isRaw = (rawEdgeL[i]! || rawEdgeS[i]!) && inWin;
    const isFired = signal[i] !== 0 && inWin;
    if (isRaw) {
      rawTransitions++;
      const anyBlocked = filterNames.some((name) => blockedByName[name]![i]);
      if (!anyBlocked) rawTransitionsPassed++;
    }
    if (isFired) {
      entriesFired++;
      if (!isRaw) entriesFiredNotAtRawTransition++;
    }
  }

  const events: DeltaSignalEvent[] = signal.map((sig, i) => ({
    openTimeMs: candles ? candles[i]!.openTimeMs : i,
    closeTimeMs: candles ? candles[i]!.closeTimeMs : i + 1,
    rawSignal: sig,
    entryEvent: toDeltaEntryEvent(sig),
    exitEvent: 'NONE',
    requestsPositionExit: false,
    rawCondLong: Boolean(condLong[i]),
    rawCondShort: Boolean(condShort[i]),
    condLong: filteredCondLong[i]!,
    condShort: filteredCondShort[i]!,
  }));

  return {
    signal,
    events,
    filteredCondLong,
    filteredCondShort,
    stats: {
      rawTransitions,
      entriesFired,
      rawTransitionsPassed,
      entriesFiredNotAtRawTransition,
      rejectedByFilter,
      rejectedOnlyByFilter,
      ...(rejectedByAll !== undefined ? { rejectedByAll } : {}),
    },
  };
}

export {
  coerceDeltaBool,
  coerceDeltaFiniteNumber,
  coerceDeltaInt,
  resolveDeltaRawParams,
} from '../../core/delta-parameter-contracts';

/**
 * Fixed-horizon O(1)-per-bar SMA-seeded EWM matching `deltaSeededEwm` on causal contiguous / leading-null streams.
 * Explicitly rejects internal nulls inside the initial `period`-bar seed window (`UNSUPPORTED_SPARSE_PRE_SEED_EWM`),
 * and applies the exact normalized post-seed missing-gap update: `(decay * weighted + alpha * v) / (decay + alpha)`.
 */
export class StreamingSeededEwm {
  readonly #period: number;
  readonly #alpha: number;
  readonly #oneMinusAlpha: number;
  readonly #ewmGapPolicy: DeltaEwmGapPolicy;
  #startedFinding = false;
  #seedCount = 0;
  #seedSum = 0;
  #seeded = false;
  #weighted = 0;
  #missingGap = 0;

  public constructor(period: number, alpha: number, ewmGapPolicy: DeltaEwmGapPolicy = 'PANDAS_3_0_PINNED') {
    this.#period = assertPositiveInteger(period, 'streaming_ewm');
    if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) {
      throw new Error(`INVALID_EWM_ALPHA: ${alpha}`);
    }
    this.#alpha = alpha;
    this.#oneMinusAlpha = 1.0 - alpha;
    this.#ewmGapPolicy = ewmGapPolicy;
  }

  public update(value: DeltaValue): DeltaValue {
    if (!this.#seeded) {
      if (!this.#startedFinding) {
        if (!isFiniteNumber(value)) return null;
        this.#startedFinding = true;
      } else if (!isFiniteNumber(value)) {
        throw new Error(
          `UNSUPPORTED_SPARSE_PRE_SEED_EWM: missing observation during initial period=${this.#period} seed window`,
        );
      }
      this.#seedCount++;
      this.#seedSum += value;
      if (this.#seedCount < this.#period) {
        return null;
      }
      this.#weighted = this.#seedSum / this.#seedCount;
      this.#seeded = true;
      this.#missingGap = 0;
      return this.#weighted;
    }

    if (isFiniteNumber(value)) {
      if (this.#missingGap === 0) {
        this.#weighted = this.#alpha * value + this.#oneMinusAlpha * this.#weighted;
      } else {
        const decay = Math.pow(this.#oneMinusAlpha, this.#missingGap + 1);
        if (this.#ewmGapPolicy === 'PANDAS_3_0_PINNED' && this.#alpha === 0.5) {
          this.#weighted = decay * this.#weighted + (1.0 - decay) * value;
        } else {
          this.#weighted = (decay * this.#weighted + this.#alpha * value) / (decay + this.#alpha);
        }
        this.#missingGap = 0;
      }
      return this.#weighted;
    }
    this.#missingGap++;
    return this.#weighted;
  }
}

/** True O(1)-per-bar circular-buffer SMA matching `deltaSma`. */
export class StreamingSma {
  readonly #period: number;
  readonly #ring: DeltaValue[];
  #head = 0;
  #filled = 0;
  #sum = 0;
  #missing = 0;

  public constructor(period: number) {
    this.#period = assertPositiveInteger(period, 'streaming_sma');
    this.#ring = new Array<DeltaValue>(this.#period).fill(null);
  }

  public update(value: DeltaValue): DeltaValue {
    if (this.#filled === this.#period) {
      const old = this.#ring[this.#head];
      if (isFiniteNumber(old)) this.#sum -= old;
      else this.#missing--;
    } else {
      this.#filled++;
    }
    this.#ring[this.#head] = value;
    this.#head = (this.#head + 1) % this.#period;

    if (isFiniteNumber(value)) this.#sum += value;
    else this.#missing++;

    return this.#filled === this.#period && this.#missing === 0 ? this.#sum / this.#period : null;
  }
}

/** True O(1)-per-bar circular-buffer rolling mean supporting arbitrary `minPeriods`. */
export class StreamingRollingMean {
  readonly #windowSize: number;
  readonly #minPeriods: number;
  readonly #ring: DeltaValue[];
  #head = 0;
  #filled = 0;
  #sum = 0;
  #validCount = 0;

  public constructor(windowSize: number, minPeriods = windowSize) {
    this.#windowSize = assertPositiveInteger(windowSize, 'streaming_mean');
    this.#minPeriods = assertPositiveInteger(minPeriods, 'streaming_mean_min');
    if (this.#minPeriods > this.#windowSize) {
      throw new Error(`INVALID_ROLLING_MIN_PERIODS: ${this.#minPeriods} > ${this.#windowSize}`);
    }
    this.#ring = new Array<DeltaValue>(this.#windowSize).fill(null);
  }

  public update(value: DeltaValue): DeltaValue {
    if (this.#filled === this.#windowSize) {
      const old = this.#ring[this.#head];
      if (isFiniteNumber(old)) {
        this.#sum -= old;
        this.#validCount--;
      }
    } else {
      this.#filled++;
    }
    this.#ring[this.#head] = value;
    this.#head = (this.#head + 1) % this.#windowSize;

    if (isFiniteNumber(value)) {
      this.#sum += value;
      this.#validCount++;
    }
    return this.#validCount >= this.#minPeriods ? this.#sum / this.#validCount : null;
  }
}

/**
 * Circular-buffer Welford population StdDev (`ddof=0`) matching `deltaRollingStdPop`.
 * Complexity: O(1) amortized (periodic O(W) re-centering once per 2048 steps over fixed window W).
 */
export class StreamingRollingStdPop {
  readonly #windowSize: number;
  readonly #minPeriods: number;
  readonly #ring: DeltaValue[];
  #head = 0;
  #filled = 0;
  #mean = 0;
  #m2 = 0;
  #count = 0;
  #index = 0;

  public constructor(windowSize: number, minPeriods = windowSize) {
    this.#windowSize = assertPositiveInteger(windowSize, 'streaming_std');
    this.#minPeriods = assertPositiveInteger(minPeriods, 'streaming_std_min');
    if (this.#minPeriods > this.#windowSize) {
      throw new Error(`INVALID_ROLLING_MIN_PERIODS: ${this.#minPeriods} > ${this.#windowSize}`);
    }
    this.#ring = new Array<DeltaValue>(this.#windowSize).fill(null);
  }

  public update(value: DeltaValue): DeltaValue {
    if (this.#filled === this.#windowSize) {
      const old = this.#ring[this.#head];
      if (isFiniteNumber(old)) {
        if (this.#count === 1) {
          this.#mean = 0;
          this.#m2 = 0;
          this.#count = 0;
        } else {
          const nextMean = (this.#mean * this.#count - old) / (this.#count - 1);
          this.#m2 -= (old - this.#mean) * (old - nextMean);
          this.#mean = nextMean;
          this.#count--;
        }
      }
    } else {
      this.#filled++;
    }

    this.#ring[this.#head] = value;
    this.#head = (this.#head + 1) % this.#windowSize;

    if (isFiniteNumber(value)) {
      this.#count++;
      const d1 = value - this.#mean;
      this.#mean += d1 / this.#count;
      this.#m2 += d1 * (value - this.#mean);
    }
    if (this.#count > 0 && (this.#index & 2047) === 0) {
      let s = 0;
      for (let j = 0; j < this.#filled; j++) {
        const w = this.#ring[j];
        if (isFiniteNumber(w)) s += w;
      }
      this.#mean = s / this.#count;
      let ss = 0;
      for (let j = 0; j < this.#filled; j++) {
        const w = this.#ring[j];
        if (isFiniteNumber(w)) {
          const d = w - this.#mean;
          ss += d * d;
        }
      }
      this.#m2 = ss;
    }
    this.#index++;
    return this.#count >= this.#minPeriods ? Math.sqrt(Math.max(0, this.#m2 / this.#count)) : null;
  }
}

function binarySearchSorted(arr: readonly number[], target: number): number {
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
 * Circular-buffer + sorted insertion rolling quantile matching `deltaRollingQuantile`.
 * Honest complexity: O(W) per bar due to sorted insertion/removal over window size `W` (bounded constant W=50 for BB Squeeze).
 */
export class StreamingRollingQuantile {
  readonly #windowSize: number;
  readonly #quantile: number;
  readonly #minPeriods: number;
  readonly #ring: DeltaValue[];
  #head = 0;
  #filled = 0;
  readonly #sorted: number[] = [];

  public constructor(windowSize: number, quantile: number, minPeriods = windowSize) {
    this.#windowSize = assertPositiveInteger(windowSize, 'streaming_quantile');
    this.#minPeriods = assertPositiveInteger(minPeriods, 'streaming_quantile_min');
    if (this.#minPeriods > this.#windowSize) {
      throw new Error(`INVALID_ROLLING_MIN_PERIODS: ${this.#minPeriods} > ${this.#windowSize}`);
    }
    if (!Number.isFinite(quantile) || quantile < 0 || quantile > 1) {
      throw new Error(`INVALID_QUANTILE: ${quantile}`);
    }
    this.#quantile = quantile;
    this.#ring = new Array<DeltaValue>(this.#windowSize).fill(null);
  }

  public update(value: DeltaValue): DeltaValue {
    if (this.#filled === this.#windowSize) {
      const old = this.#ring[this.#head];
      if (isFiniteNumber(old)) {
        const idx = binarySearchSorted(this.#sorted, old);
        if (idx < this.#sorted.length && this.#sorted[idx] === old) {
          this.#sorted.splice(idx, 1);
        }
      }
    } else {
      this.#filled++;
    }
    this.#ring[this.#head] = value;
    this.#head = (this.#head + 1) % this.#windowSize;

    if (isFiniteNumber(value)) {
      const idx = binarySearchSorted(this.#sorted, value);
      this.#sorted.splice(idx, 0, value);
    }
    const m = this.#sorted.length;
    if (m < this.#minPeriods) return null;
    const rank = (m - 1) * this.#quantile;
    const lo = Math.floor(rank);
    const hi = Math.ceil(rank);
    return lo === hi
      ? this.#sorted[lo]!
      : this.#sorted[lo]! + (this.#sorted[hi]! - this.#sorted[lo]!) * (rank - lo);
  }
}

/**
 * True O(1) amortized monotonic-deque rolling extremum with circular ring buffer and head pointer compaction.
 */
export class StreamingRollingExtremum {
  readonly #windowSize: number;
  readonly #minPeriods: number;
  readonly #mode: 'min' | 'max';
  readonly #ring: DeltaValue[];
  #ringHead = 0;
  #ringFilled = 0;
  readonly #deque: { readonly idx: number; readonly val: number }[] = [];
  #dequeHead = 0;
  #validCount = 0;
  #index = 0;

  public constructor(mode: 'min' | 'max', windowSize: number, minPeriods = windowSize) {
    this.#mode = mode;
    this.#windowSize = assertPositiveInteger(windowSize, `streaming_${mode}`);
    this.#minPeriods = assertPositiveInteger(minPeriods, `streaming_${mode}_min`);
    if (this.#minPeriods > this.#windowSize) {
      throw new Error(`INVALID_ROLLING_MIN_PERIODS: ${this.#minPeriods} > ${this.#windowSize}`);
    }
    this.#ring = new Array<DeltaValue>(this.#windowSize).fill(null);
  }

  public update(value: DeltaValue): DeltaValue {
    const i = this.#index++;
    const cutoff = i - this.#windowSize;
    if (this.#ringFilled === this.#windowSize) {
      const old = this.#ring[this.#ringHead];
      if (isFiniteNumber(old)) this.#validCount--;
    } else {
      this.#ringFilled++;
    }
    this.#ring[this.#ringHead] = value;
    this.#ringHead = (this.#ringHead + 1) % this.#windowSize;

    while (this.#dequeHead < this.#deque.length && this.#deque[this.#dequeHead]!.idx <= cutoff) {
      this.#dequeHead++;
    }
    if (isFiniteNumber(value)) {
      this.#validCount++;
      while (
        this.#deque.length > this.#dequeHead &&
        (this.#mode === 'min'
          ? this.#deque[this.#deque.length - 1]!.val >= value
          : this.#deque[this.#deque.length - 1]!.val <= value)
      ) {
        this.#deque.pop();
      }
      this.#deque.push({ idx: i, val: value });
    }
    if (this.#dequeHead > 512 && this.#dequeHead * 2 >= this.#deque.length) {
      this.#deque.splice(0, this.#dequeHead);
      this.#dequeHead = 0;
    }
    return this.#validCount >= this.#minPeriods && this.#dequeHead < this.#deque.length
      ? this.#deque[this.#dequeHead]!.val
      : null;
  }
}

/** O(1)-per-bar streaming Wilder ATR matching `deltaAtr(candles, period)` (`TR[0] = null`). */
export class StreamingAtr {
  readonly #rma: StreamingSeededEwm;
  #prevClose: number | null = null;

  public constructor(period = 14) {
    const n = assertPositiveInteger(period, 'streaming_atr');
    this.#rma = new StreamingSeededEwm(n, 1.0 / n);
  }

  public update(candle: DeltaCandle): DeltaValue {
    const tr =
      this.#prevClose === null
        ? null
        : Math.max(
            candle.high - candle.low,
            Math.abs(candle.high - this.#prevClose),
            Math.abs(candle.low - this.#prevClose),
          );
    this.#prevClose = candle.close;
    return this.#rma.update(tr);
  }
}

/** O(1)-per-bar streaming Wilder RSI matching `deltaRsi(closes, period)` (flat=50, zero-loss=100, zero-gain=0). */
export class StreamingRsi {
  readonly #gainRma: StreamingSeededEwm;
  readonly #lossRma: StreamingSeededEwm;
  #prevClose: number | null = null;

  public constructor(period = 14) {
    const n = assertPositiveInteger(period, 'streaming_rsi');
    this.#gainRma = new StreamingSeededEwm(n, 1.0 / n);
    this.#lossRma = new StreamingSeededEwm(n, 1.0 / n);
  }

  public update(close: number): DeltaValue {
    let gIn: DeltaValue = null;
    let lIn: DeltaValue = null;
    if (this.#prevClose !== null) {
      const diff = close - this.#prevClose;
      gIn = diff > 0 ? diff : 0;
      lIn = diff < 0 ? -diff : 0;
    }
    this.#prevClose = close;
    const g = this.#gainRma.update(gIn);
    const l = this.#lossRma.update(lIn);
    if (!isFiniteNumber(g) || !isFiniteNumber(l)) return null;
    if (l === 0) return g > 0 ? 100.0 : 50.0;
    return 100.0 - 100.0 / (1.0 + g / l);
  }
}

/** O(1)-per-bar streaming Wilder ADX matching `deltaAdx(candles, period)` (`atr === 0` leaves DI/DX/ADX `null`). */
export class StreamingAdx {
  readonly #atrRma: StreamingSeededEwm;
  readonly #plusRma: StreamingSeededEwm;
  readonly #minusRma: StreamingSeededEwm;
  readonly #dxRma: StreamingSeededEwm;
  #hasPrev = false;
  #prevHigh = 0;
  #prevLow = 0;
  #prevClose = 0;

  public constructor(period = 14) {
    const n = assertPositiveInteger(period, 'streaming_adx');
    const alpha = 1.0 / n;
    this.#atrRma = new StreamingSeededEwm(n, alpha);
    this.#plusRma = new StreamingSeededEwm(n, alpha);
    this.#minusRma = new StreamingSeededEwm(n, alpha);
    this.#dxRma = new StreamingSeededEwm(n, alpha);
  }

  public update(candle: DeltaCandle): DeltaValue {
    let tr: DeltaValue = null;
    let pdm: DeltaValue = null;
    let mdm: DeltaValue = null;
    if (this.#hasPrev) {
      tr = Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - this.#prevClose),
        Math.abs(candle.low - this.#prevClose),
      );
      const up = candle.high - this.#prevHigh;
      const down = this.#prevLow - candle.low;
      pdm = up > down && up > 0 ? up : 0.0;
      mdm = down > up && down > 0 ? down : 0.0;
    }
    this.#hasPrev = true;
    this.#prevHigh = candle.high;
    this.#prevLow = candle.low;
    this.#prevClose = candle.close;

    const atrVal = this.#atrRma.update(tr);
    const sp = this.#plusRma.update(pdm);
    const sm = this.#minusRma.update(mdm);
    let dxVal: DeltaValue = null;
    if (isFiniteNumber(atrVal) && isFiniteNumber(sp) && isFiniteNumber(sm) && atrVal !== 0) {
      const pdi = (100.0 * sp) / atrVal;
      const mdi = (100.0 * sm) / atrVal;
      const sum = pdi + mdi;
      dxVal = sum !== 0 ? (100.0 * Math.abs(pdi - mdi)) / sum : 0.0;
    }
    return this.#dxRma.update(dxVal);
  }
}

export interface StreamingSupertrendPoint {
  readonly supertrend: DeltaValue;
  readonly stDirection: 1 | -1 | null;
  readonly stUpper: DeltaValue;
  readonly stLower: DeltaValue;
}

const EMPTY_SUPERTREND_POINT: StreamingSupertrendPoint = Object.freeze({
  supertrend: null,
  stDirection: null,
  stUpper: null,
  stLower: null,
});

/**
 * O(1)-per-bar streaming Delta SuperTrend matching `deltaSupertrend(candles, period, multiplier)`
 * (`strategies.py:L95-L131`).
 */
export class StreamingSupertrend {
  readonly #atr: StreamingAtr;
  readonly #multiplier: number;
  #started = false;
  #prevUpper = 0;
  #prevLower = 0;
  #prevClose = 0;
  #prevDir: 1 | -1 = 1;

  public constructor(period = 10, multiplier = 3.0) {
    const n = assertPositiveInteger(period, 'streaming_supertrend_atr');
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      throw new Error(`INVALID_SUPERTREND_MULTIPLIER: ${multiplier}`);
    }
    this.#atr = new StreamingAtr(n);
    this.#multiplier = multiplier;
  }

  public update(candle: DeltaCandle): StreamingSupertrendPoint {
    const atrVal = this.#atr.update(candle);
    if (!isFiniteNumber(atrVal)) {
      this.#prevClose = candle.close;
      return EMPTY_SUPERTREND_POINT;
    }

    const hl2 = (candle.high + candle.low) / 2.0;
    const width = this.#multiplier * atrVal;
    const basicUpper = hl2 + width;
    const basicLower = hl2 - width;

    if (!this.#started) {
      this.#prevUpper = basicUpper;
      this.#prevLower = basicLower;
      this.#prevDir = 1;
      this.#prevClose = candle.close;
      this.#started = true;
      return Object.freeze({
        supertrend: basicLower,
        stDirection: 1 as const,
        stUpper: basicUpper,
        stLower: basicLower,
      });
    }

    const finalUpper =
      basicUpper < this.#prevUpper || this.#prevClose > this.#prevUpper ? basicUpper : this.#prevUpper;
    const finalLower =
      basicLower > this.#prevLower || this.#prevClose < this.#prevLower ? basicLower : this.#prevLower;

    let dir: 1 | -1 = this.#prevDir;
    if (this.#prevDir === -1 && candle.close > finalUpper) dir = 1;
    else if (this.#prevDir === 1 && candle.close < finalLower) dir = -1;

    const line = dir === 1 ? finalLower : finalUpper;
    this.#prevUpper = finalUpper;
    this.#prevLower = finalLower;
    this.#prevDir = dir;
    this.#prevClose = candle.close;

    return Object.freeze({
      supertrend: line,
      stDirection: dir,
      stUpper: finalUpper,
      stLower: finalLower,
    });
  }
}

export interface StreamingMacdPoint {
  readonly macd: DeltaValue;
  readonly macdSignal: DeltaValue;
  readonly macdHist: DeltaValue;
}

/**
 * O(1)-per-bar streaming Delta MACD matching `deltaMacd(closes, fast, slow, signal)`
 * (`strategies.py:L145-L148`) under `PANDAS_3_0_PINNED` EWM semantics.
 */
export class StreamingMacd {
  readonly #fastEma: StreamingSeededEwm;
  readonly #slowEma: StreamingSeededEwm;
  readonly #signalEma: StreamingSeededEwm;

  public constructor(
    fast = 12,
    slow = 26,
    signal = 9,
    ewmGapPolicy: DeltaEwmGapPolicy = 'PANDAS_3_0_PINNED',
  ) {
    const fastN = assertPositiveInteger(fast, 'streaming_macd_fast');
    const slowN = assertPositiveInteger(slow, 'streaming_macd_slow');
    const sigN = assertPositiveInteger(signal, 'streaming_macd_signal');
    if (fastN >= slowN) {
      throw new Error(`INVALID_MACD_PERIODS: fast (${fastN}) must be < slow (${slowN})`);
    }
    this.#fastEma = new StreamingSeededEwm(fastN, 2.0 / (fastN + 1), ewmGapPolicy);
    this.#slowEma = new StreamingSeededEwm(slowN, 2.0 / (slowN + 1), ewmGapPolicy);
    this.#signalEma = new StreamingSeededEwm(sigN, 2.0 / (sigN + 1), ewmGapPolicy);
  }

  public update(close: DeltaValue): StreamingMacdPoint {
    const f = this.#fastEma.update(close);
    const s = this.#slowEma.update(close);
    const macd = isFiniteNumber(f) && isFiniteNumber(s) ? f - s : null;
    const macdSignal = this.#signalEma.update(macd);
    const macdHist = isFiniteNumber(macd) && isFiniteNumber(macdSignal) ? macd - macdSignal : null;
    return Object.freeze({ macd, macdSignal, macdHist });
  }
}

export interface StreamingKeltnerPoint {
  readonly kcMid: DeltaValue;
  readonly kcUpper: DeltaValue;
  readonly kcLower: DeltaValue;
}

/**
 * O(1)-per-bar streaming Delta Keltner Channels matching `deltaKeltnerChannels(candles, period, atrPeriod, k)`
 * (`strategies.py:L433-L436`) under `PANDAS_3_0_PINNED` EWM semantics.
 */
export class StreamingKeltnerChannels {
  readonly #midEma: StreamingSeededEwm;
  readonly #atr: StreamingAtr;
  readonly #k: number;

  public constructor(
    period = 20,
    atrPeriod = 14,
    k = 1.5,
    ewmGapPolicy: DeltaEwmGapPolicy = 'PANDAS_3_0_PINNED',
  ) {
    const n = assertPositiveInteger(period, 'streaming_kc_period');
    const atrN = assertPositiveInteger(atrPeriod, 'streaming_kc_atr');
    if (!Number.isFinite(k) || k <= 0) {
      throw new Error(`INVALID_KELTNER_K: ${k}`);
    }
    this.#midEma = new StreamingSeededEwm(n, 2.0 / (n + 1), ewmGapPolicy);
    this.#atr = new StreamingAtr(atrN);
    this.#k = k;
  }

  public update(candle: DeltaCandle): StreamingKeltnerPoint {
    const kcMid = this.#midEma.update(candle.close);
    const atrVal = this.#atr.update(candle);
    if (!isFiniteNumber(kcMid) || !isFiniteNumber(atrVal)) {
      return Object.freeze({ kcMid, kcUpper: null, kcLower: null });
    }
    const width = this.#k * atrVal;
    return Object.freeze({
      kcMid,
      kcUpper: kcMid + width,
      kcLower: kcMid - width,
    });
  }
}

/**
 * O(1)-amortized streaming bar-count 24h rolling VWAP matching `deltaRolling24hVwap`
 * (`strategies.py:L790-L795`): `wBars = max(4, round(1440 / htfMinutes))`, `minPeriods = 4`,
 * periodic 2048-bar re-centering to avoid floating-point cancellation drift.
 */
export class StreamingRolling24hVwap {
  readonly #windowBars: number;
  readonly #minPeriods: number;
  readonly #pvRing: number[];
  readonly #volRing: number[];
  #head = 0;
  #filled = 0;
  #positiveVolCount = 0;
  #step = 0;
  #pvSum = 0;
  #volSum = 0;

  public constructor(timeframeMinutes = 60, minPeriods = 4) {
    const tf = assertPositiveInteger(timeframeMinutes, 'streaming_vwap_tf');
    const minP = assertPositiveInteger(minPeriods, 'streaming_vwap_min_periods');
    this.#windowBars = Math.max(4, Math.round(1440.0 / tf));
    if (minP > this.#windowBars) {
      throw new Error(`INVALID_ROLLING_MIN_PERIODS: ${minP} > ${this.#windowBars}`);
    }
    this.#minPeriods = minP;
    this.#pvRing = new Array<number>(this.#windowBars).fill(0);
    this.#volRing = new Array<number>(this.#windowBars).fill(0);
  }

  public get windowBars(): number {
    return this.#windowBars;
  }

  public update(candle: DeltaCandle): DeltaValue {
    const tp = (candle.high + candle.low + candle.close) / 3.0;
    const pv = tp * candle.volume;
    const vol = candle.volume;

    if (this.#filled === this.#windowBars) {
      const oldVol = this.#volRing[this.#head]!;
      this.#pvSum -= this.#pvRing[this.#head]!;
      this.#volSum -= oldVol;
      if (oldVol > 0) this.#positiveVolCount--;
    } else {
      this.#filled++;
    }

    this.#pvRing[this.#head] = pv;
    this.#volRing[this.#head] = vol;
    if (vol > 0) this.#positiveVolCount++;
    this.#head = (this.#head + 1) % this.#windowBars;
    this.#pvSum += pv;
    this.#volSum += vol;

    if (this.#filled > 0 && (this.#step & 2047) === 0) {
      let sPv = 0;
      let sVol = 0;
      for (let j = 0; j < this.#filled; j++) {
        sPv += this.#pvRing[j]!;
        sVol += this.#volRing[j]!;
      }
      this.#pvSum = sPv;
      this.#volSum = sVol;
    }
    this.#step++;

    return this.#filled >= this.#minPeriods && this.#positiveVolCount > 0 && this.#volSum > 0
      ? this.#pvSum / this.#volSum
      : null;
  }
}

/**
 * O(1)-per-bar UTC daily-anchored VWAP matching `deltaUtcDayVwap` (`strategies.py:L162-L170`).
 * Resets strictly on UTC midnight (`Math.floor(openTimeMs / ONE_DAY_MS)`).
 */
export class StreamingUtcDayVwap {
  #currentDay = -1;
  #pvSum = 0;
  #volSum = 0;
  #hasPosVol = false;

  public update(candle: DeltaCandle): DeltaValue {
    const utcDay = Math.floor(candle.openTimeMs / ONE_DAY_MS);
    if (utcDay !== this.#currentDay) {
      this.#currentDay = utcDay;
      this.#pvSum = 0;
      this.#volSum = 0;
      this.#hasPosVol = false;
    }
    const typical = (candle.high + candle.low + candle.close) / 3.0;
    this.#pvSum += typical * candle.volume;
    this.#volSum += candle.volume;
    if (candle.volume > 0) this.#hasPosVol = true;
    return this.#hasPosVol && this.#volSum > 0 ? this.#pvSum / this.#volSum : null;
  }
}

export interface StreamingObvPoint {
  readonly obv: number;
  readonly obvEma: DeltaValue;
}

/**
 * O(1)-per-bar streaming OBV + first-value-seeded `OBV_EMA` matching `deltaObv`
 * (`strategies.py:L173-L179`): `obv[0] = 0`, `obv_ema` seeded at index `0` (NOT SMA-seeded),
 * masked to `null` until `span` bars have accrued.
 */
export class StreamingObv {
  readonly #span: number;
  readonly #alpha: number;
  readonly #oneMinusAlpha: number;
  #prevClose: number | null = null;
  #obv = 0;
  #count = 0;
  #ewm = 0;

  public constructor(obvSpan = 20) {
    const span = Math.max(2, Math.trunc(assertPositiveInteger(obvSpan, 'streaming_obv_span')));
    this.#span = span;
    this.#alpha = 2.0 / (span + 1);
    this.#oneMinusAlpha = 1.0 - this.#alpha;
  }

  public update(candle: DeltaCandle): StreamingObvPoint {
    if (this.#prevClose !== null) {
      const dir = candle.close > this.#prevClose ? 1 : candle.close < this.#prevClose ? -1 : 0;
      this.#obv += dir * candle.volume;
    }
    this.#prevClose = candle.close;
    this.#count++;
    if (this.#count === 1) {
      this.#ewm = this.#obv;
    } else {
      this.#ewm = this.#alpha * this.#obv + this.#oneMinusAlpha * this.#ewm;
    }
    return Object.freeze({
      obv: this.#obv,
      obvEma: this.#count >= this.#span ? this.#ewm : null,
    });
  }
}

/**
 * O(1)-amortized streaming Relative Volume matching `deltaRvol(candles, volMaPeriod)`
 * (`strategies.py:L182-L186`): `volume / SMA(volume, max(2, volMaPeriod))`.
 */
export class StreamingRvol {
  readonly #period: number;
  readonly #ring: number[];
  #head = 0;
  #filled = 0;
  #posCount = 0;
  #step = 0;
  #sum = 0;

  public constructor(volMaPeriod = 20) {
    const n = Math.max(2, Math.trunc(assertPositiveInteger(volMaPeriod, 'streaming_rvol')));
    this.#period = n;
    this.#ring = new Array<number>(n).fill(0);
  }

  public update(volume: number): DeltaValue {
    if (this.#filled === this.#period) {
      const old = this.#ring[this.#head]!;
      this.#sum -= old;
      if (old > 0) this.#posCount--;
    } else {
      this.#filled++;
    }
    this.#ring[this.#head] = volume;
    if (volume > 0) this.#posCount++;
    this.#head = (this.#head + 1) % this.#period;
    this.#sum += volume;

    if (this.#filled > 0 && (this.#step & 2047) === 0) {
      let s = 0;
      for (let j = 0; j < this.#filled; j++) s += this.#ring[j]!;
      this.#sum = s;
    }
    this.#step++;

    if (this.#filled < this.#period || this.#posCount === 0) return null;
    const mean = this.#sum / this.#period;
    return mean > 0 ? volume / mean : null;
  }
}

interface AuthenticMacroSourceRecord {
  readonly wrapper: ValidatedClosed4hMacroSource;
  readonly contentHash: string;
  readonly sourceId: string;
  readonly label: string | null;
  readonly bars4h: readonly DeltaCandle[];
  readonly gapCount: number;
  readonly hasGaps: boolean;
}

const AUTHENTIC_MACRO_SOURCES = new WeakMap<object, AuthenticMacroSourceRecord>();

/**
 * Validated, immutable external 4h macro dataset wrapper authenticated by a module-private `WeakMap`.
 * Structural fields (`kind`, `sourceId`, `gapCount`, `hasGaps`) cannot forge factory authenticity.
 */
export interface ValidatedClosed4hMacroSource {
  readonly kind: 'VALIDATED_CLOSED_4H_MACRO_SOURCE';
  readonly sourceId: string;
  readonly contentHash: string;
  readonly label: string | null;
  readonly bars4h: readonly DeltaCandle[];
  readonly gapCount: number;
  readonly hasGaps: boolean;
}

export function isValidatedClosed4hMacroSource(value: unknown): value is ValidatedClosed4hMacroSource {
  return typeof value === 'object' && value !== null && AUTHENTIC_MACRO_SOURCES.has(value);
}

export function createValidatedClosed4hMacroSource(
  bars4h: readonly DeltaCandle[],
  options?: { readonly label?: string; readonly sourceId?: string; readonly gapPolicy?: DeltaGapPolicy },
): ValidatedClosed4hMacroSource {
  if (!Array.isArray(bars4h)) {
    throw new Error('INVALID_MACRO_SOURCE_INPUT: bars4h must be an array of closed 4h candles');
  }
  const summary = assertValidClosed4hCandles(bars4h, { gapPolicy: options?.gapPolicy ?? 'ALLOW_GAPS' });
  const frozenBars = Object.freeze(bars4h.map(cloneFrozenDeltaCandle));
  const contentHash = strategySha256CanonicalJson(
    frozenBars.map((b) => [b.openTimeMs, b.closeTimeMs, String(b.open), String(b.high), String(b.low), String(b.close), String(b.volume)]),
  );
  const authoritativeSourceId = `macro4h:${contentHash.slice(0, 16)}`;
  const rawLabel = options?.label ?? options?.sourceId;
  const label = typeof rawLabel === 'string' && rawLabel.trim().length > 0 ? rawLabel.trim() : null;

  const wrapper: ValidatedClosed4hMacroSource = Object.freeze({
    kind: 'VALIDATED_CLOSED_4H_MACRO_SOURCE',
    sourceId: authoritativeSourceId,
    contentHash,
    label,
    bars4h: frozenBars,
    gapCount: summary.gapCount,
    hasGaps: summary.hasGaps,
  });

  AUTHENTIC_MACRO_SOURCES.set(wrapper, {
    wrapper,
    contentHash,
    sourceId: authoritativeSourceId,
    label,
    bars4h: frozenBars,
    gapCount: summary.gapCount,
    hasGaps: summary.hasGaps,
  });
  return wrapper;
}

/**
 * Resolves and enforces authenticity + requested `macroGapPolicy` for either an authentic wrapper or a raw array.
 * Rejects forged wrappers, shallow copies, and `ALLOW_GAPS` sources bound under `REJECT_GAPS`.
 */
export function resolveAuthenticClosed4hMacroSource(
  input: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  macroGapPolicy: DeltaGapPolicy = 'ALLOW_GAPS',
): ValidatedClosed4hMacroSource {
  if (Array.isArray(input)) {
    return createValidatedClosed4hMacroSource(input, { gapPolicy: macroGapPolicy });
  }
  const record =
    typeof input === 'object' && input !== null ? AUTHENTIC_MACRO_SOURCES.get(input) : undefined;
  if (!record) {
    throw new Error('FORGED_OR_UNVALIDATED_MACRO_SOURCE: external macro source was not produced by createValidatedClosed4hMacroSource');
  }
  if (macroGapPolicy === 'REJECT_GAPS' && record.hasGaps) {
    throw new Error(
      `DELTA_MACRO_GAP_POLICY_VIOLATION: source ${record.sourceId} contains ${record.gapCount} gap(s) under REJECT_GAPS`,
    );
  }
  return record.wrapper;
}

export type MacroRegimeFlags = {
  readonly allowLong200: boolean;
  readonly allowShort200: boolean;
  readonly allowLong100: boolean;
  readonly allowShort100: boolean;
};

export type DeltaMacroSourceMode =
  | 'UNDECIDED'
  | 'SELF_AGGREGATE'
  | 'EXTERNAL_IMMUTABLE_SOURCE'
  | 'EXTERNAL_INCREMENTAL_FEED';

const DEFAULT_MAX_PENDING_INCREMENTAL_BARS = 4096;

const EMPTY_REGIME_FLAGS: MacroRegimeFlags = Object.freeze({
  allowLong200: false,
  allowShort200: false,
  allowLong100: false,
  allowShort100: false,
});

interface PreparedMacroUpdatePlan {
  readonly nextMode: DeltaMacroSourceMode;
  readonly resolvedSource: ValidatedClosed4hMacroSource | null;
  readonly resolvedRecord: AuthenticMacroSourceRecord | null;
  readonly isRawArray: boolean;
}

/**
 * Bounded O(1)-amortized causal closed-4h regime evaluator (`strategies.py:L236-L279`).
 *
 * Phase 3R.2 hardening:
 * - Authentic module-private `WeakMap` verification for `ValidatedClosed4hMacroSource` (R01).
 * - Defensive immutable cloning of every ingested candle (R02).
 * - Validate-then-commit atomicity before any mode/cursor/EMA mutation (R03).
 * - Evaluator-level `macroGapPolicy` enforcement across wrapper and array inputs (R04).
 * - Strict 4-state mode isolation (`UNDECIDED`, `SELF_AGGREGATE`, `EXTERNAL_IMMUTABLE_SOURCE`, `EXTERNAL_INCREMENTAL_FEED`),
 *   late historical macro bar rejection, and bounded pending feed queue (R05).
 */
export class StreamingClosed4hRegime {
  readonly #htfMinutes: number;
  readonly #stepMs: number;
  readonly #expectedCount: number;
  readonly #macroGapPolicy: DeltaGapPolicy;
  readonly #strategyGapPolicy: DeltaGapPolicy;
  readonly #maxPendingIncrementalBars: number;
  readonly #ema50 = new StreamingSeededEwm(50, 2.0 / 51);
  readonly #emaCustom: StreamingSeededEwm;
  readonly #ema200 = new StreamingSeededEwm(200, 2.0 / 201);

  #mode: DeltaMacroSourceMode = 'UNDECIDED';
  #boundSource: ValidatedClosed4hMacroSource | null = null;
  #boundRecord: AuthenticMacroSourceRecord | null = null;
  #boundRawRef: readonly DeltaCandle[] | null = null;
  #boundRawLen = 0;
  #lastConsumedBar4h: DeltaCandle | null = null;
  #lastEvaluatedCandle: DeltaCandle | null = null;
  #lastEvaluatedCloseTimeMs: number | null = null;
  #externalCursor = 0;
  #activeRegime: MacroRegimeFlags = EMPTY_REGIME_FLAGS;

  // For incremental single-bar external 4h feeds (`ingestClosed4hBar`) waiting to become visible (`closeTimeMs <= bar.closeTimeMs`)
  #lastIngested4h: DeltaCandle | null = null;
  readonly #pendingIncremental4h: DeltaCandle[] = [];
  #pendingHead = 0;

  // Incremental 4h self-aggregation state (divisible timeframes only)
  #bucketOpen = -1;
  #aggOpen = 0;
  #aggHigh = -Infinity;
  #aggLow = Infinity;
  #aggClose = 0;
  #aggVol = 0;
  #aggCount = 0;
  #prevSourceOpen = -1;

  public constructor(
    htfMinutes: number,
    emaCustom = 100,
    options?: {
      readonly macroGapPolicy?: DeltaGapPolicy;
      readonly strategyGapPolicy?: DeltaGapPolicy;
      readonly externalSource?: ValidatedClosed4hMacroSource;
      readonly maxPendingIncrementalBars?: number;
    },
  ) {
    this.#htfMinutes = assertSupportedDeltaTimeframe(htfMinutes);
    this.#stepMs = this.#htfMinutes * 60_000;
    this.#expectedCount = 240 % this.#htfMinutes === 0 ? 240 / this.#htfMinutes : 0;
    this.#macroGapPolicy = options?.macroGapPolicy ?? 'ALLOW_GAPS';
    this.#strategyGapPolicy = options?.strategyGapPolicy ?? 'ALLOW_GAPS';
    this.#maxPendingIncrementalBars = assertPositiveInteger(
      options?.maxPendingIncrementalBars ?? DEFAULT_MAX_PENDING_INCREMENTAL_BARS,
      'maxPendingIncrementalBars',
    );
    const customPeriod = Math.max(5, Math.trunc(emaCustom));
    this.#emaCustom = new StreamingSeededEwm(customPeriod, 2.0 / (customPeriod + 1));
    if (options?.externalSource !== undefined) {
      const authentic = resolveAuthenticClosed4hMacroSource(options.externalSource, this.#macroGapPolicy);
      const record = AUTHENTIC_MACRO_SOURCES.get(authentic)!;
      this.#mode = 'EXTERNAL_IMMUTABLE_SOURCE';
      this.#boundSource = authentic;
      this.#boundRecord = record;
    }
  }

  public get mode(): DeltaMacroSourceMode {
    return this.#mode;
  }

  private applyClosed4hBarToEmas(bar4h: DeltaCandle): MacroRegimeFlags {
    const e50 = this.#ema50.update(bar4h.close);
    const ec = this.#emaCustom.update(bar4h.close);
    const e200 = this.#ema200.update(bar4h.close);
    const c4 = bar4h.close;
    const flags: MacroRegimeFlags = Object.freeze({
      allowLong200: isFiniteNumber(e50) && isFiniteNumber(e200) && c4 > e200 && e50 > e200,
      allowShort200: isFiniteNumber(e50) && isFiniteNumber(e200) && c4 < e200 && e50 < e200,
      allowLong100: isFiniteNumber(ec) && c4 > ec,
      allowShort100: isFiniteNumber(ec) && c4 < ec,
    });
    this.#activeRegime = flags;
    this.#lastConsumedBar4h = bar4h;
    return flags;
  }

  /**
   * Pure validate-only check usable before `update()` or full-chunk acceptance.
   * Never mutates evaluator mode, cursor, or EMA state on any failure.
   */
  public validateExternalInputForUpdate(
    externalInput?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): void {
    this.prepareUpdatePlan(externalInput);
  }

  private prepareUpdatePlan(
    externalInput?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): PreparedMacroUpdatePlan {
    if (externalInput !== undefined) {
      if (this.#mode === 'SELF_AGGREGATE' || this.#mode === 'EXTERNAL_INCREMENTAL_FEED') {
        throw new Error(
          `MACRO_SOURCE_MODE_MISMATCH: cannot bind external macro source while in ${this.#mode} mode`,
        );
      }

      const isRawArray = Array.isArray(externalInput);
      if (isRawArray && this.#boundSource !== null && externalInput === this.#boundRawRef && externalInput.length === this.#boundRawLen) {
        if (this.#lastConsumedBar4h !== null && this.#externalCursor > 0) {
          const prevSlot = externalInput[this.#externalCursor - 1];
          if (
            !prevSlot ||
            prevSlot.openTimeMs !== this.#lastConsumedBar4h.openTimeMs ||
            prevSlot.closeTimeMs !== this.#lastConsumedBar4h.closeTimeMs ||
            prevSlot.open !== this.#lastConsumedBar4h.open ||
            prevSlot.high !== this.#lastConsumedBar4h.high ||
            prevSlot.low !== this.#lastConsumedBar4h.low ||
            prevSlot.close !== this.#lastConsumedBar4h.close ||
            prevSlot.volume !== this.#lastConsumedBar4h.volume
          ) {
            throw new Error('MACRO_BAR_REVISED_OR_DUPLICATE: consumed 4h bar mutated in place');
          }
        }
        if (this.#boundRecord && this.#externalCursor < this.#boundRecord.bars4h.length) {
          const expectedNext = this.#boundRecord.bars4h[this.#externalCursor]!;
          const rawNext = externalInput[this.#externalCursor];
          if (
            !rawNext ||
            rawNext.openTimeMs !== expectedNext.openTimeMs ||
            rawNext.closeTimeMs !== expectedNext.closeTimeMs ||
            rawNext.open !== expectedNext.open ||
            rawNext.high !== expectedNext.high ||
            rawNext.low !== expectedNext.low ||
            rawNext.close !== expectedNext.close ||
            rawNext.volume !== expectedNext.volume
          ) {
            throw new Error('MACRO_BAR_REVISED_OR_DUPLICATE: upcoming external 4h bar mutated in place');
          }
        }
        return {
          nextMode: 'EXTERNAL_IMMUTABLE_SOURCE',
          resolvedSource: this.#boundSource,
          resolvedRecord: this.#boundRecord,
          isRawArray: true,
        };
      }

      const resolvedSource = resolveAuthenticClosed4hMacroSource(externalInput, this.#macroGapPolicy);
      const resolvedRecord = AUTHENTIC_MACRO_SOURCES.get(resolvedSource)!;
      if (this.#boundRecord !== null && resolvedRecord.contentHash !== this.#boundRecord.contentHash) {
        if (isRawArray) {
          throw new Error('MACRO_BAR_REVISED_OR_DUPLICATE: external bars4h changed mid-stream');
        }
        throw new Error(
          `MACRO_SOURCE_IDENTITY_MISMATCH: expected=${this.#boundRecord.sourceId} got=${resolvedRecord.sourceId}`,
        );
      }

      return {
        nextMode: 'EXTERNAL_IMMUTABLE_SOURCE',
        resolvedSource,
        resolvedRecord,
        isRawArray,
      };
    }

    if (this.#mode === 'UNDECIDED') {
      if (this.#expectedCount === 0) {
        throw new Error('true closed 4h candles from the 1m source are required for this timeframe');
      }
      return {
        nextMode: 'SELF_AGGREGATE',
        resolvedSource: null,
        resolvedRecord: null,
        isRawArray: false,
      };
    }

    return {
      nextMode: this.#mode,
      resolvedSource: this.#boundSource,
      resolvedRecord: this.#boundRecord,
      isRawArray: false,
    };
  }

  public ingestClosed4hBar(bar4h: DeltaCandle): void {
    if (this.#mode === 'SELF_AGGREGATE' || this.#mode === 'EXTERNAL_IMMUTABLE_SOURCE') {
      throw new Error(
        `MACRO_SOURCE_MODE_MISMATCH: cannot ingest incremental 4h bar while in ${this.#mode} mode`,
      );
    }
    const activeQueueLen = this.#pendingIncremental4h.length - this.#pendingHead;
    if (activeQueueLen >= this.#maxPendingIncrementalBars) {
      throw new Error(
        `MACRO_FEED_QUEUE_CAPACITY_EXCEEDED: pending=${activeQueueLen} max=${this.#maxPendingIncrementalBars}`,
      );
    }
    assertValidSingleDeltaCandle(bar4h, this.#lastIngested4h, 240, {
      gapPolicy: this.#macroGapPolicy,
      label: 'macro_4h',
    });
    if (this.#lastEvaluatedCloseTimeMs !== null && bar4h.closeTimeMs <= this.#lastEvaluatedCloseTimeMs) {
      throw new Error(
        `LATE_HISTORICAL_MACRO_BAR_REQUIRES_REPLAY: bar4hClose=${bar4h.closeTimeMs} <= lastEvalClose=${this.#lastEvaluatedCloseTimeMs}`,
      );
    }

    const safeBar = cloneFrozenDeltaCandle(bar4h);
    this.#mode = 'EXTERNAL_INCREMENTAL_FEED';
    this.#lastIngested4h = safeBar;
    this.#pendingIncremental4h.push(safeBar);
  }

  public update(
    candle: DeltaCandle,
    externalInput?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): MacroRegimeFlags {
    // Validate strategy candle ordering/alignment/OHLCV and macro plan BEFORE any state mutation.
    assertValidSingleDeltaCandle(candle, this.#lastEvaluatedCandle, this.#htfMinutes, {
      gapPolicy: this.#strategyGapPolicy,
      label: 'strategy',
    });
    const plan = this.prepareUpdatePlan(externalInput);
    const safeCandle = cloneFrozenDeltaCandle(candle);

    this.#mode = plan.nextMode;
    this.#lastEvaluatedCandle = safeCandle;
    this.#lastEvaluatedCloseTimeMs = safeCandle.closeTimeMs;

    if (plan.nextMode === 'EXTERNAL_IMMUTABLE_SOURCE') {
      if (this.#boundSource === null && plan.resolvedSource !== null && plan.resolvedRecord !== null) {
        this.#boundSource = plan.resolvedSource;
        this.#boundRecord = plan.resolvedRecord;
        if (plan.isRawArray && Array.isArray(externalInput)) {
          this.#boundRawRef = externalInput;
          this.#boundRawLen = externalInput.length;
        }
      }
      const bars = this.#boundRecord!.bars4h;
      while (this.#externalCursor < bars.length && bars[this.#externalCursor]!.closeTimeMs <= safeCandle.closeTimeMs) {
        this.applyClosed4hBarToEmas(bars[this.#externalCursor]!);
        this.#externalCursor++;
      }
      return this.#activeRegime;
    }

    if (plan.nextMode === 'EXTERNAL_INCREMENTAL_FEED') {
      while (
        this.#pendingHead < this.#pendingIncremental4h.length &&
        this.#pendingIncremental4h[this.#pendingHead]!.closeTimeMs <= safeCandle.closeTimeMs
      ) {
        this.applyClosed4hBarToEmas(this.#pendingIncremental4h[this.#pendingHead]!);
        this.#pendingHead++;
      }
      if (this.#pendingHead > 128 && this.#pendingHead * 2 >= this.#pendingIncremental4h.length) {
        this.#pendingIncremental4h.splice(0, this.#pendingHead);
        this.#pendingHead = 0;
      }
      return this.#activeRegime;
    }

    // SELF_AGGREGATE (validated in prepareUpdatePlan: #expectedCount > 0)
    const fourHoursMs = 240 * 60_000;
    if (this.#htfMinutes === 240) {
      this.applyClosed4hBarToEmas(safeCandle);
      return this.#activeRegime;
    }

    const bOpen = Math.floor(safeCandle.openTimeMs / fourHoursMs) * fourHoursMs;
    if (
      bOpen !== this.#bucketOpen ||
      (this.#aggCount > 0 && safeCandle.openTimeMs !== this.#prevSourceOpen + this.#stepMs)
    ) {
      this.#bucketOpen = bOpen;
      this.#aggOpen = safeCandle.open;
      this.#aggHigh = safeCandle.high;
      this.#aggLow = safeCandle.low;
      this.#aggClose = safeCandle.close;
      this.#aggVol = safeCandle.volume;
      this.#aggCount = safeCandle.openTimeMs === bOpen ? 1 : 0;
      this.#prevSourceOpen = safeCandle.openTimeMs;
    } else {
      if (this.#aggCount > 0) {
        if (safeCandle.high > this.#aggHigh) this.#aggHigh = safeCandle.high;
        if (safeCandle.low < this.#aggLow) this.#aggLow = safeCandle.low;
        this.#aggClose = safeCandle.close;
        this.#aggVol += safeCandle.volume;
        this.#aggCount++;
      }
      this.#prevSourceOpen = safeCandle.openTimeMs;
    }

    if (this.#aggCount === this.#expectedCount && safeCandle.closeTimeMs === bOpen + fourHoursMs) {
      const bar4h = cloneFrozenDeltaCandle({
        openTimeMs: bOpen,
        closeTimeMs: bOpen + fourHoursMs,
        open: this.#aggOpen,
        high: this.#aggHigh,
        low: this.#aggLow,
        close: this.#aggClose,
        volume: this.#aggVol,
      });
      this.applyClosed4hBarToEmas(bar4h);
      this.#bucketOpen = -1;
      this.#aggCount = 0;
    }
    return this.#activeRegime;
  }
}

/**
 * Shared atomic, custody-preserving incremental evaluator wrapper for Delta strategies
 * without inline 4h macro gates (`pushCandle`, `pushChunk`, `ingestClosed4hBar`, and `_edge`).
 */
export function createOfflineDeltaIncrementalRunner<
  TParams extends Readonly<Record<string, unknown>>,
  TTemplateId extends string,
  TRuleId extends string,
  TVersion extends DeltaStrategyVersion,
>(
  config: {
    readonly templateId: TTemplateId;
    readonly ruleId: TRuleId;
    readonly version: TVersion;
    readonly parameters: Readonly<TParams>;
    readonly timeframeMinutes: number;
    readonly options?: DeltaIncrementalEvaluatorOptions;
  },
  stepBar: (candle: DeltaCandle) => { readonly condLong: boolean; readonly condShort: boolean },
): DeltaIncrementalEvaluator<TParams, TTemplateId, TRuleId, TVersion> {
  const tfMin = assertSupportedDeltaTimeframe(config.timeframeMinutes);
  const gapPolicy = config.options?.gapPolicy ?? 'ALLOW_GAPS';
  const macroGapPolicy = config.options?.macroGapPolicy ?? 'ALLOW_GAPS';

  let prevCandle: DeltaCandle | null = null;
  let prevUnused4h: DeltaCandle | null = null;
  let prevLong = false;
  let prevShort = false;

  const pushCandle = (
    candle: DeltaCandle,
    closed4hBars?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): DeltaStrategyBarResult => {
    assertValidSingleDeltaCandle(candle, prevCandle, tfMin, { gapPolicy, label: 'strategy' });
    if (closed4hBars !== undefined) {
      resolveAuthenticClosed4hMacroSource(closed4hBars, macroGapPolicy);
    }
    const safeCandle = cloneFrozenDeltaCandle(candle);
    const { condLong, condShort } = stepBar(safeCandle);
    const longEdge = condLong && !prevLong;
    const shortEdge = condShort && !prevShort;
    const signal: DeltaSignal = longEdge ? 1 : shortEdge ? -1 : 0;

    prevLong = condLong;
    prevShort = condShort;
    prevCandle = safeCandle;

    return {
      openTimeMs: safeCandle.openTimeMs,
      closeTimeMs: safeCandle.closeTimeMs,
      rawCondLong: condLong,
      rawCondShort: condShort,
      condLong,
      condShort,
      signal,
      entryEvent: toDeltaEntryEvent(signal),
      exitEvent: 'NONE',
      requestsPositionExit: false,
    };
  };

  return {
    templateId: config.templateId,
    ruleId: config.ruleId,
    version: config.version,
    parameters: config.parameters,
    pushCandle,
    pushChunk(candles, closed4hBars) {
      let cursor = prevCandle;
      for (let i = 0; i < candles.length; i++) {
        assertValidSingleDeltaCandle(candles[i]!, cursor, tfMin, { gapPolicy, label: 'strategy' });
        cursor = candles[i]!;
      }
      const resolvedMacro =
        closed4hBars !== undefined
          ? resolveAuthenticClosed4hMacroSource(closed4hBars, macroGapPolicy)
          : undefined;
      return candles.map((c) => pushCandle(c, resolvedMacro));
    },
    ingestClosed4hBar(bar4h: DeltaCandle) {
      assertValidSingleDeltaCandle(bar4h, prevUnused4h, 240, { gapPolicy: macroGapPolicy, label: 'macro_4h' });
      prevUnused4h = cloneFrozenDeltaCandle(bar4h);
    },
  };
}

function rawMacroMatchesBound(raw: readonly DeltaCandle[], boundBars: readonly DeltaCandle[]): boolean {
  if (raw.length !== boundBars.length) return false;
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    const b = boundBars[i]!;
    if (
      !a ||
      a.openTimeMs !== b.openTimeMs ||
      a.closeTimeMs !== b.closeTimeMs ||
      a.open !== b.open ||
      a.high !== b.high ||
      a.low !== b.low ||
      a.close !== b.close ||
      a.volume !== b.volume
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Shared atomic, custody-preserving incremental evaluator wrapper supporting BOTH macro-enabled
 * strategies (via `StreamingClosed4hRegime` with O(1) cached external source binding) and
 * macro-disabled strategies (caching bound `ValidatedClosed4hMacroSource` / raw array without per-bar re-hashing).
 */
export function createMacroAwareOfflineIncrementalRunner<
  TParams extends Readonly<Record<string, unknown>>,
  TTemplateId extends string,
  TRuleId extends string,
  TVersion extends DeltaStrategyVersion,
>(
  config: {
    readonly templateId: TTemplateId;
    readonly ruleId: TRuleId;
    readonly version: TVersion;
    readonly parameters: Readonly<TParams>;
    readonly timeframeMinutes: number;
    readonly macroEnabled: boolean;
    readonly emaCustom?: number;
    readonly options?: DeltaIncrementalEvaluatorOptions;
    readonly validateCandlePair?: (prev: DeltaCandle | null, next: DeltaCandle, index: number) => void;
  },
  stepBar: (
    candle: DeltaCandle,
    regime: MacroRegimeFlags,
    barIndex: number,
  ) => {
    readonly rawCondLong: boolean;
    readonly rawCondShort: boolean;
    readonly condLong: boolean;
    readonly condShort: boolean;
    readonly exitSignal?: DeltaSignal;
  },
): DeltaIncrementalEvaluator<TParams, TTemplateId, TRuleId, TVersion> {
  const tfMin = assertSupportedDeltaTimeframe(config.timeframeMinutes);
  const gapPolicy = config.options?.gapPolicy ?? 'ALLOW_GAPS';
  const macroGapPolicy = config.options?.macroGapPolicy ?? 'ALLOW_GAPS';

  const regimeTracker = config.macroEnabled
    ? new StreamingClosed4hRegime(tfMin, config.emaCustom ?? 100, {
        macroGapPolicy,
        strategyGapPolicy: gapPolicy,
        ...(config.options?.externalMacroSource !== undefined
          ? { externalSource: config.options.externalMacroSource }
          : {}),
        ...(config.options?.maxPendingIncrementalBars !== undefined
          ? { maxPendingIncrementalBars: config.options.maxPendingIncrementalBars }
          : {}),
      })
    : null;

  // Cached inactive macro binding when macroEnabled === false (avoids per-bar SHA-256 re-hashing)
  let inactiveBoundSource: ValidatedClosed4hMacroSource | null =
    !config.macroEnabled && config.options?.externalMacroSource !== undefined
      ? resolveAuthenticClosed4hMacroSource(config.options.externalMacroSource, macroGapPolicy)
      : null;
  let inactiveRawRef: readonly DeltaCandle[] | null = null;
  let inactiveRawLen = 0;
  let inactiveUnused4h: DeltaCandle | null = null;

  const resolveInactiveMacroOnce = (
    closed4hBars?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): ValidatedClosed4hMacroSource | undefined => {
    if (closed4hBars === undefined) return undefined;
    const isRaw = Array.isArray(closed4hBars);
    if (isRaw && inactiveBoundSource !== null && closed4hBars === inactiveRawRef && closed4hBars.length === inactiveRawLen) {
      if (!rawMacroMatchesBound(closed4hBars, inactiveBoundSource.bars4h)) {
        throw new Error('MACRO_BAR_REVISED_OR_DUPLICATE: external bars4h changed mid-stream');
      }
      return inactiveBoundSource;
    }
    const resolved = resolveAuthenticClosed4hMacroSource(closed4hBars, macroGapPolicy);
    if (inactiveBoundSource !== null && resolved.contentHash !== inactiveBoundSource.contentHash) {
      if (isRaw) {
        throw new Error('MACRO_BAR_REVISED_OR_DUPLICATE: external bars4h changed mid-stream');
      }
      throw new Error(
        `MACRO_SOURCE_IDENTITY_MISMATCH: expected=${inactiveBoundSource.sourceId} got=${resolved.sourceId}`,
      );
    }
    if (inactiveBoundSource === null) {
      inactiveBoundSource = resolved;
      if (isRaw) {
        inactiveRawRef = closed4hBars;
        inactiveRawLen = closed4hBars.length;
      }
    }
    return resolved;
  };

  let prevCandle: DeltaCandle | null = null;
  let barIndex = 0;
  let prevLong = false;
  let prevShort = false;

  const pushCandle = (
    candle: DeltaCandle,
    closed4hBars?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): DeltaStrategyBarResult => {
    assertValidSingleDeltaCandle(candle, prevCandle, tfMin, { gapPolicy, label: 'strategy' });
    config.validateCandlePair?.(prevCandle, candle, barIndex);
    if (regimeTracker !== null) {
      regimeTracker.validateExternalInputForUpdate(closed4hBars);
    } else {
      resolveInactiveMacroOnce(closed4hBars);
    }

    const safeCandle = cloneFrozenDeltaCandle(candle);
    const regime = regimeTracker !== null ? regimeTracker.update(safeCandle, closed4hBars) : EMPTY_REGIME_FLAGS;
    const step = stepBar(safeCandle, regime, barIndex);
    const longEdge = step.condLong && !prevLong;
    const shortEdge = step.condShort && !prevShort;
    const signal: DeltaSignal = longEdge ? 1 : shortEdge ? -1 : 0;

    prevLong = step.condLong;
    prevShort = step.condShort;
    prevCandle = safeCandle;
    barIndex++;

    const ex = step.exitSignal ?? 0;
    return {
      openTimeMs: safeCandle.openTimeMs,
      closeTimeMs: safeCandle.closeTimeMs,
      rawCondLong: step.rawCondLong,
      rawCondShort: step.rawCondShort,
      condLong: step.condLong,
      condShort: step.condShort,
      signal,
      entryEvent: toDeltaEntryEvent(signal),
      exitEvent: toDeltaExitEvent(ex),
      requestsPositionExit: ex !== 0,
      ...(step.exitSignal !== undefined ? { exitSignal: ex } : {}),
    };
  };

  return {
    templateId: config.templateId,
    ruleId: config.ruleId,
    version: config.version,
    parameters: config.parameters,
    pushCandle,
    pushChunk(candles, closed4hBars) {
      let cursor = prevCandle;
      for (let i = 0; i < candles.length; i++) {
        assertValidSingleDeltaCandle(candles[i]!, cursor, tfMin, { gapPolicy, label: 'strategy' });
        config.validateCandlePair?.(cursor, candles[i]!, barIndex + i);
        cursor = candles[i]!;
      }
      let forwardedMacro = closed4hBars;
      if (regimeTracker !== null) {
        regimeTracker.validateExternalInputForUpdate(closed4hBars);
      } else if (closed4hBars !== undefined) {
        forwardedMacro = resolveInactiveMacroOnce(closed4hBars);
      }
      return candles.map((c) => pushCandle(c, forwardedMacro));
    },
    ingestClosed4hBar(bar4h: DeltaCandle) {
      if (regimeTracker !== null) {
        regimeTracker.ingestClosed4hBar(bar4h);
        return;
      }
      assertValidSingleDeltaCandle(bar4h, inactiveUnused4h, 240, { gapPolicy: macroGapPolicy, label: 'macro_4h' });
      inactiveUnused4h = cloneFrozenDeltaCandle(bar4h);
    },
  };
}
