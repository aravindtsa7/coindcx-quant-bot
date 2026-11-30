import { deltaEma, deltaRma, deltaSma } from './moving-averages';
import { deltaRollingStdPop } from './rolling';
import { assertPositiveInteger, isFiniteNumber, type DeltaCandle, type DeltaValue } from './types';

/**
 * Wilder True Range matching `strategies.py:L58-L65`:
 * First element is always `null` because no prior close exists.
 */
export function deltaTrueRange(candles: readonly DeltaCandle[]): DeltaValue[] {
  const len = candles.length;
  const out = new Array<DeltaValue>(len);
  if (len === 0) return out;
  out[0] = null;
  for (let i = 1; i < len; i++) {
    const c = candles[i]!;
    const prevClose = candles[i - 1]!.close;
    out[i] = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose),
    );
  }
  return out;
}

/** Wilder ATR matching `strategies.py:L68-L69`. First valid value appears at bar index `n`. */
export function deltaAtr(candles: readonly DeltaCandle[], period = 14): DeltaValue[] {
  const n = assertPositiveInteger(period, 'atr');
  return deltaRma(deltaTrueRange(candles), n);
}

export interface DeltaSupertrendOutput {
  readonly supertrend: DeltaValue[];
  readonly stDirection: (1 | -1 | null)[];
  readonly stUpper: DeltaValue[];
  readonly stLower: DeltaValue[];
}

/**
 * Matches Delta `supertrend()` (`strategies.py:L95-L131`) verbatim:
 * First valid ATR bar initializes `stDirection = 1` (+1 uptrend) and `supertrend = stLower`.
 * Separate from CoinDCX Phase 8 `SuperTrendKernel`.
 */
export function deltaSupertrend(
  candles: readonly DeltaCandle[],
  period = 10,
  multiplier = 3.0,
): DeltaSupertrendOutput {
  const n = assertPositiveInteger(period, 'supertrend_atr');
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw new Error(`INVALID_SUPERTREND_MULTIPLIER: ${multiplier}`);
  }
  const len = candles.length;
  const atrSeries = deltaAtr(candles, n);

  const line = new Array<DeltaValue>(len).fill(null);
  const direction = new Array<1 | -1 | null>(len).fill(null);
  const upper = new Array<DeltaValue>(len).fill(null);
  const lower = new Array<DeltaValue>(len).fill(null);

  let started = false;
  for (let i = 0; i < len; i++) {
    const atrVal = atrSeries[i];
    if (!isFiniteNumber(atrVal)) continue;

    const c = candles[i]!;
    const hl2 = (c.high + c.low) / 2.0;
    const bandWidth = multiplier * atrVal;
    const basicUpper = hl2 + bandWidth;
    const basicLower = hl2 - bandWidth;

    if (!started) {
      upper[i] = basicUpper;
      lower[i] = basicLower;
      direction[i] = 1;
      line[i] = basicLower;
      started = true;
      continue;
    }

    const prevUpper = upper[i - 1]!;
    const prevLower = lower[i - 1]!;
    const prevClose = candles[i - 1]!.close;
    const prevDir = direction[i - 1]!;

    const finalUpper = basicUpper < prevUpper || prevClose > prevUpper ? basicUpper : prevUpper;
    const finalLower = basicLower > prevLower || prevClose < prevLower ? basicLower : prevLower;

    let dir: 1 | -1 = prevDir;
    if (prevDir === -1 && c.close > finalUpper) dir = 1;
    else if (prevDir === 1 && c.close < finalLower) dir = -1;

    upper[i] = finalUpper;
    lower[i] = finalLower;
    direction[i] = dir;
    line[i] = dir === 1 ? finalLower : finalUpper;
  }

  return { supertrend: line, stDirection: direction, stUpper: upper, stLower: lower };
}

export interface DeltaBollingerOutput {
  readonly bbMid: DeltaValue[];
  readonly bbUpper: DeltaValue[];
  readonly bbLower: DeltaValue[];
  readonly bbBandwidth: DeltaValue[];
}

/** Matches Delta `bollinger_bands()` (`strategies.py:L134-L142`) with `ddof = 0`. */
export function deltaBollingerBands(
  closes: readonly DeltaValue[],
  period = 20,
  k = 2.0,
): DeltaBollingerOutput {
  const n = assertPositiveInteger(period, 'bb_period');
  if (!Number.isFinite(k) || k <= 0) {
    throw new Error(`INVALID_BOLLINGER_K: ${k}`);
  }
  const len = closes.length;
  const mid = deltaSma(closes, n);
  const std = deltaRollingStdPop(closes, n, n);
  const bbUpper = new Array<DeltaValue>(len);
  const bbLower = new Array<DeltaValue>(len);
  const bbBandwidth = new Array<DeltaValue>(len);

  for (let i = 0; i < len; i++) {
    const m = mid[i];
    const s = std[i];
    if (!isFiniteNumber(m) || !isFiniteNumber(s)) {
      bbUpper[i] = null;
      bbLower[i] = null;
      bbBandwidth[i] = null;
      continue;
    }
    const u = m + k * s;
    const l = m - k * s;
    bbUpper[i] = u;
    bbLower[i] = l;
    bbBandwidth[i] = m === 0 ? null : (u - l) / m;
  }
  return { bbMid: mid, bbUpper, bbLower, bbBandwidth };
}

export interface DeltaKeltnerOutput {
  readonly kcMid: DeltaValue[];
  readonly kcUpper: DeltaValue[];
  readonly kcLower: DeltaValue[];
}

/**
 * Matches Delta `keltner_channels(df, n=20, atr_n=14, k=1.5)` (`strategies.py:L433-L436`).
 */
export function deltaKeltnerChannels(
  candles: readonly DeltaCandle[],
  period = 20,
  atrPeriod = 14,
  k = 1.5,
): DeltaKeltnerOutput {
  const n = assertPositiveInteger(period, 'kc_period');
  const atrN = assertPositiveInteger(atrPeriod, 'kc_atr_period');
  if (!Number.isFinite(k) || k <= 0) {
    throw new Error(`INVALID_KELTNER_K: ${k}`);
  }
  const len = candles.length;
  const closes = new Array<number>(len);
  for (let i = 0; i < len; i++) closes[i] = candles[i]!.close;

  const kcMid = deltaEma(closes, n);
  const atrSeries = deltaAtr(candles, atrN);
  const kcUpper = new Array<DeltaValue>(len);
  const kcLower = new Array<DeltaValue>(len);

  for (let i = 0; i < len; i++) {
    const midVal = kcMid[i];
    const atrVal = atrSeries[i];
    if (!isFiniteNumber(midVal) || !isFiniteNumber(atrVal)) {
      kcUpper[i] = null;
      kcLower[i] = null;
      continue;
    }
    const width = k * atrVal;
    kcUpper[i] = midVal + width;
    kcLower[i] = midVal - width;
  }
  return { kcMid, kcUpper, kcLower };
}
