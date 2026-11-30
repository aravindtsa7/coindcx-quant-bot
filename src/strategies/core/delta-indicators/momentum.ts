import { deltaEma, deltaRma } from './moving-averages';
import { assertPositiveInteger, isFiniteNumber, type DeltaCandle, type DeltaValue } from './types';
import { deltaTrueRange } from './volatility';

/**
 * Wilder RSI matching `strategies.py:L72-L79`:
 * First valid output at bar index `n`; flat=50, zero-loss+positive-gain=100, zero-gain=0.
 */
export function deltaRsi(closes: readonly DeltaValue[], period = 14): DeltaValue[] {
  const n = assertPositiveInteger(period, 'rsi');
  const len = closes.length;
  const gains = new Array<DeltaValue>(len);
  const losses = new Array<DeltaValue>(len);

  for (let i = 0; i < len; i++) {
    if (i === 0 || !isFiniteNumber(closes[i]) || !isFiniteNumber(closes[i - 1])) {
      gains[i] = null;
      losses[i] = null;
    } else {
      const diff = closes[i]! - closes[i - 1]!;
      gains[i] = diff > 0 ? diff : 0;
      losses[i] = diff < 0 ? -diff : 0;
    }
  }

  const avgGain = deltaRma(gains, n);
  const avgLoss = deltaRma(losses, n);
  const out = new Array<DeltaValue>(len);

  for (let i = 0; i < len; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    if (!isFiniteNumber(g) || !isFiniteNumber(l)) {
      out[i] = null;
    } else if (l === 0) {
      out[i] = g > 0 ? 100.0 : 50.0;
    } else {
      out[i] = 100.0 - 100.0 / (1.0 + g / l);
    }
  }
  return out;
}

export interface DeltaAdxOutput {
  readonly plusDi: DeltaValue[];
  readonly minusDi: DeltaValue[];
  readonly adx: DeltaValue[];
}

/**
 * Matches Delta `adx(df, n=14)` (`strategies.py:L82-L92`):
 * Note: when `atr === 0`, division yields NaN (`null`) for DI & DX, NOT zero;
 * when DI values are finite and `plusDi + minusDi === 0`, DX is `0`.
 */
export function deltaAdx(candles: readonly DeltaCandle[], period = 14): DeltaAdxOutput {
  const n = assertPositiveInteger(period, 'adx');
  const len = candles.length;
  const plusDm = new Array<DeltaValue>(len);
  const minusDm = new Array<DeltaValue>(len);

  if (len > 0) {
    plusDm[0] = null;
    minusDm[0] = null;
  }
  for (let i = 1; i < len; i++) {
    const up = candles[i]!.high - candles[i - 1]!.high;
    const down = candles[i - 1]!.low - candles[i]!.low;
    plusDm[i] = up > down && up > 0 ? up : 0.0;
    minusDm[i] = down > up && down > 0 ? down : 0.0;
  }

  const atrSeries = deltaRma(deltaTrueRange(candles), n);
  const smoothedPlus = deltaRma(plusDm, n);
  const smoothedMinus = deltaRma(minusDm, n);

  const plusDi = new Array<DeltaValue>(len);
  const minusDi = new Array<DeltaValue>(len);
  const dx = new Array<DeltaValue>(len);

  for (let i = 0; i < len; i++) {
    const atrVal = atrSeries[i];
    const sp = smoothedPlus[i];
    const sm = smoothedMinus[i];
    if (!isFiniteNumber(atrVal) || !isFiniteNumber(sp) || !isFiniteNumber(sm) || atrVal === 0) {
      plusDi[i] = null;
      minusDi[i] = null;
      dx[i] = null;
      continue;
    }
    const pdi = (100.0 * sp) / atrVal;
    const mdi = (100.0 * sm) / atrVal;
    plusDi[i] = pdi;
    minusDi[i] = mdi;
    const sum = pdi + mdi;
    dx[i] = sum !== 0 ? (100.0 * Math.abs(pdi - mdi)) / sum : 0.0;
  }

  return { plusDi, minusDi, adx: deltaRma(dx, n) };
}

export interface DeltaMacdOutput {
  readonly macd: DeltaValue[];
  readonly macdSignal: DeltaValue[];
  readonly macdHist: DeltaValue[];
}

/**
 * Matches Delta `macd(close, fast, slow, signal)` (`strategies.py:L145-L148`).
 * Uses SMA-seeded EMAs throughout (`deltaEma`).
 */
export function deltaMacd(
  closes: readonly DeltaValue[],
  fast = 12,
  slow = 26,
  signal = 9,
): DeltaMacdOutput {
  const fastN = assertPositiveInteger(fast, 'macd_fast');
  const slowN = assertPositiveInteger(slow, 'macd_slow');
  const sigN = assertPositiveInteger(signal, 'macd_signal');
  if (fastN >= slowN) {
    throw new Error(`INVALID_MACD_PERIODS: fast (${fastN}) must be < slow (${slowN})`);
  }

  const len = closes.length;
  const emaFast = deltaEma(closes, fastN);
  const emaSlow = deltaEma(closes, slowN);
  const macdLine = new Array<DeltaValue>(len);

  for (let i = 0; i < len; i++) {
    const f = emaFast[i];
    const s = emaSlow[i];
    macdLine[i] = isFiniteNumber(f) && isFiniteNumber(s) ? f - s : null;
  }

  const macdSignal = deltaEma(macdLine, sigN);
  const macdHist = new Array<DeltaValue>(len);
  for (let i = 0; i < len; i++) {
    const l = macdLine[i];
    const sig = macdSignal[i];
    macdHist[i] = isFiniteNumber(l) && isFiniteNumber(sig) ? l - sig : null;
  }

  return { macd: macdLine, macdSignal, macdHist };
}
