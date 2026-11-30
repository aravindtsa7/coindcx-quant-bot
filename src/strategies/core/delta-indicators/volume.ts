import { deltaFirstValueEwm } from './moving-averages';
import { deltaRollingMean, deltaRollingSum } from './rolling';
import {
  ONE_DAY_MS,
  assertOrderedDeltaCandles,
  assertPositiveInteger,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaValue,
} from './types';

/**
 * Relative Volume matching `strategies.py:L182-L186`:
 * `volume / SMA(volume, max(2, Math.trunc(volMaPeriod)))`, including current candle.
 */
export function deltaRvol(candles: readonly DeltaCandle[], volMaPeriod = 20): DeltaValue[] {
  const n = Math.max(2, Math.trunc(assertPositiveInteger(volMaPeriod, 'rvol')));
  const len = candles.length;
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) volumes[i] = candles[i]!.volume;

  const vMa = deltaRollingMean(volumes, n, n);
  const out = new Array<DeltaValue>(len);
  for (let i = 0; i < len; i++) {
    const meanVol = vMa[i];
    out[i] = isFiniteNumber(meanVol) && meanVol > 0 ? volumes[i]! / meanVol : null;
  }
  return out;
}

/**
 * UTC Daily Anchored VWAP matching `strategies.py:L162-L170`.
 * Resets strictly on UTC midnight (`Math.floor(openTimeMs / 86_400_000)`), never local timezone.
 */
export function deltaUtcDayVwap(candles: readonly DeltaCandle[]): DeltaValue[] {
  assertOrderedDeltaCandles(candles);
  const len = candles.length;
  const out = new Array<DeltaValue>(len);
  let currentDay = -1;
  let pvSum = 0;
  let volSum = 0;

  for (let i = 0; i < len; i++) {
    const c = candles[i]!;
    const utcDay = Math.floor(c.openTimeMs / ONE_DAY_MS);
    if (utcDay !== currentDay) {
      currentDay = utcDay;
      pvSum = 0;
      volSum = 0;
    }
    const typical = (c.high + c.low + c.close) / 3.0;
    pvSum += typical * c.volume;
    volSum += c.volume;
    out[i] = volSum > 0 ? pvSum / volSum : null;
  }
  return out;
}

/**
 * Bar-count Rolling 24h VWAP matching `vwap_st_burst` (`strategies.py:L790-L800`):
 * `wBars = max(4, Math.round(1440 / htfMinutes))`, requiring `minPeriods` bars (default `4`).
 */
export function deltaRolling24hVwap(
  candles: readonly DeltaCandle[],
  htfMinutes = 60,
  minPeriods = 4,
): DeltaValue[] {
  assertPositiveInteger(htfMinutes, 'rolling_vwap_tf');
  const minP = assertPositiveInteger(minPeriods, 'rolling_vwap_min_periods');
  const wBars = Math.max(4, Math.round(1440.0 / htfMinutes));
  const len = candles.length;
  const pv = new Array<number>(len);
  const vol = new Array<number>(len);

  for (let i = 0; i < len; i++) {
    const c = candles[i]!;
    pv[i] = ((c.high + c.low + c.close) / 3.0) * c.volume;
    vol[i] = c.volume;
  }

  const pvSum = deltaRollingSum(pv, wBars, minP);
  const vSum = deltaRollingSum(vol, wBars, minP);
  const out = new Array<DeltaValue>(len);
  for (let i = 0; i < len; i++) {
    const pvs = pvSum[i];
    const vs = vSum[i];
    out[i] = isFiniteNumber(pvs) && isFiniteNumber(vs) && vs > 0 ? pvs / vs : null;
  }
  return out;
}

export interface DeltaObvOutput {
  readonly obv: number[];
  readonly obvEma: DeltaValue[];
}

/**
 * Matches Delta `obv(df, obv_span)` (`strategies.py:L173-L179`):
 * `obv[0] = 0`, cumulative sum of `sign(close.diff()) * volume`, and first-value-seeded
 * `ewm(span=span, adjust=False, min_periods=span).mean()` for `obvEma`.
 */
export function deltaObv(candles: readonly DeltaCandle[], obvSpan = 20): DeltaObvOutput {
  const span = Math.max(2, Math.trunc(assertPositiveInteger(obvSpan, 'obv_span')));
  const len = candles.length;
  const obvSeries = new Array<number>(len);
  let cumulative = 0;

  for (let i = 0; i < len; i++) {
    const c = candles[i]!;
    if (i > 0) {
      const prevClose = candles[i - 1]!.close;
      const dir = c.close > prevClose ? 1 : c.close < prevClose ? -1 : 0;
      cumulative += dir * c.volume;
    }
    obvSeries[i] = cumulative;
  }

  return {
    obv: obvSeries,
    obvEma: deltaFirstValueEwm(obvSeries, span, span),
  };
}
