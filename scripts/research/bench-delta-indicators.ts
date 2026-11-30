import { performance } from 'node:perf_hooks';
import {
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaDonchian,
  deltaEma,
  deltaKeltnerChannels,
  deltaMacd,
  deltaObv,
  deltaRma,
  deltaRolling24hVwap,
  deltaRollingQuantile,
  deltaRsi,
  deltaRvol,
  deltaSupertrend,
  deltaUtcDayVwap,
  type DeltaCandle,
} from '../../src/strategies/core/delta-indicators';

function buildSyntheticCandles(count: number): DeltaCandle[] {
  const out = new Array<DeltaCandle>(count);
  const start = 1_750_000_000_000;
  let px = 40_000;
  let state = 1337;
  for (let i = 0; i < count; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const u = (state / 0xffffffff) - 0.5;
    const close = Math.max(100, px + u * 25);
    const open = px;
    const high = Math.max(open, close) + Math.abs(u) * 12 + 1;
    const low = Math.max(10, Math.min(open, close) - Math.abs(u) * 12 - 1);
    out[i] = {
      openTimeMs: start + i * 60_000,
      closeTimeMs: start + (i + 1) * 60_000,
      open,
      high,
      low,
      close,
      volume: 100 + (state % 500),
    };
    px = close;
  }
  return out;
}

function measure<T>(name: string, fn: () => T): { name: string; ms: number } {
  const t0 = performance.now();
  const res = fn();
  const t1 = performance.now();
  if (res === undefined) throw new Error(`Unexpected undefined output in ${name}`);
  return { name, ms: Number((t1 - t0).toFixed(2)) };
}

for (const size of [1_000, 10_000, 100_000, 525_600]) {
  const candles = buildSyntheticCandles(size);
  const closes = candles.map((c) => c.close);
  const memBefore = process.memoryUsage().heapUsed;
  const totalStart = performance.now();
  const timings = [
    measure('ema20', () => deltaEma(closes, 20)),
    measure('rma14', () => deltaRma(closes, 14)),
    measure('atr14', () => deltaAtr(candles, 14)),
    measure('supertrend10', () => deltaSupertrend(candles, 10, 3)),
    measure('bb20', () => deltaBollingerBands(closes, 20, 2)),
    measure('kc20', () => deltaKeltnerChannels(candles, 20, 14, 1.5)),
    measure('rsi14', () => deltaRsi(closes, 14)),
    measure('adx14', () => deltaAdx(candles, 14)),
    measure('macd12_26_9', () => deltaMacd(closes, 12, 26, 9)),
    measure('donchian20', () => deltaDonchian(candles, 20)),
    measure('obv20', () => deltaObv(candles, 20)),
    measure('rvol20', () => deltaRvol(candles, 20)),
    measure('utcVwap', () => deltaUtcDayVwap(candles)),
    measure('rolling24hVwap', () => deltaRolling24hVwap(candles, 1, 4)),
    measure('rollingQ60_50', () => deltaRollingQuantile(closes, 50, 0.6, 50)),
  ];
  const totalMs = Number((performance.now() - totalStart).toFixed(2));
  const memAfter = process.memoryUsage().heapUsed;
  console.log(JSON.stringify({ size, totalMs, heapDeltaMb: Number(((memAfter - memBefore) / (1024 * 1024)).toFixed(2)), timings }));
}
