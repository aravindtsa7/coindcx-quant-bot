import { describe, expect, it } from 'vitest';
import {
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  StreamingClosed4hRegime,
  createValidatedClosed4hMacroSource,
  type DeltaCandle,
} from '../../../src/strategies';

const T0_UTC = Date.UTC(2024, 0, 1);

function mk4h(index: number, close: number): DeltaCandle {
  return {
    openTimeMs: T0_UTC + index * FOUR_HOURS_MS,
    closeTimeMs: T0_UTC + (index + 1) * FOUR_HOURS_MS,
    open: close - 1,
    high: close + 2,
    low: close - 2,
    close,
    volume: 1000 + index,
  };
}

function mk15m(openTimeMs: number, close = 201, durationMs = 15 * ONE_MINUTE_MS): DeltaCandle {
  return {
    openTimeMs,
    closeTimeMs: openTimeMs + durationMs,
    open: close - 1,
    high: close + 1,
    low: close - 2,
    close,
    volume: 100,
  };
}

describe('Phase 4A Mandatory Preflight — Direct Macro Helper Hardening (A/B/C)', () => {
  it('Reproduction A: rejects malformed, misaligned, and invalid-OHLCV evaluation candles atomically before mutating macro state', () => {
    const bars4h = Array.from({ length: 100 }, (_, i) => mk4h(i, 100 + i));
    const src = createValidatedClosed4hMacroSource(bars4h, { gapPolicy: 'REJECT_GAPS' });
    const targetClose = T0_UTC + 100 * FOUR_HOURS_MS;

    // 1. Duration mismatch spanning from T0 to bar 100 close (> 15m)
    const regime = new StreamingClosed4hRegime(15, 100, { externalSource: src });
    expect(() =>
      regime.update({
        openTimeMs: T0_UTC,
        closeTimeMs: targetClose,
        open: 200,
        high: 202,
        low: 199,
        close: 201,
        volume: 100,
      }),
    ).toThrow(/INVALID_DELTA_CANDLE_DURATION/);

    // 2. Misaligned UTC open (shifted by +1m)
    expect(() => regime.update(mk15m(T0_UTC + ONE_MINUTE_MS))).toThrow(/MISALIGNED_DELTA_CANDLE_OPEN/);

    // 3. Invalid OHLCV (negative volume / zero close / high < low)
    expect(() => regime.update({ ...mk15m(T0_UTC), close: 0 })).toThrow(/INVALID_DELTA_CANDLE_OHLCV/);
    expect(() => regime.update({ ...mk15m(T0_UTC), high: 190, low: 195 })).toThrow(/INVALID_DELTA_CANDLE_OHLCV/);
    expect(() => regime.update({ ...mk15m(T0_UTC), volume: Number.NaN })).toThrow(/INVALID_DELTA_CANDLE_OHLCV/);

    // Verify clean recovery: mode/cursor/EMA/prev-candle were not poisoned by rejections
    const clean = new StreamingClosed4hRegime(15, 100, { externalSource: src });
    const cStart = mk15m(T0_UTC, 101);
    expect(regime.update(cStart)).toEqual(clean.update(cStart));

    // Also test in UNDECIDED -> SELF_AGGREGATE and EXTERNAL_INCREMENTAL_FEED modes
    const selfRegime = new StreamingClosed4hRegime(15, 100);
    expect(() => selfRegime.update(mk15m(T0_UTC, 101, 30 * ONE_MINUTE_MS))).toThrow(/INVALID_DELTA_CANDLE_DURATION/);
    expect(selfRegime.mode).toBe('UNDECIDED');
    expect(selfRegime.update(cStart)).toEqual({
      allowLong200: false,
      allowShort200: false,
      allowLong100: false,
      allowShort100: false,
    });
    expect(selfRegime.mode).toBe('SELF_AGGREGATE');
  });

  it('Reproduction B: rejects duplicate, overlapping, and historical-rewind evaluation candles across all modes without mutating cursor or EMA state', () => {
    const bars4h = Array.from({ length: 101 }, (_, i) => mk4h(i, 100 + i));
    const src = createValidatedClosed4hMacroSource(bars4h, { gapPolicy: 'REJECT_GAPS' });
    const t100Close = T0_UTC + 100 * FOUR_HOURS_MS;
    const t100Candle = mk15m(t100Close - 15 * ONE_MINUTE_MS, 200);
    const t101Candle = mk15m(t100Close, 201);
    const earlyCandle = mk15m(T0_UTC, 100);

    // 1. EXTERNAL_IMMUTABLE_SOURCE mode
    const ext = new StreamingClosed4hRegime(15, 100, { externalSource: src });
    const first = ext.update(t100Candle);
    expect(first.allowLong100).toBe(true);

    // Historical rewind
    expect(() => ext.update(earlyCandle)).toThrow(/OUT_OF_ORDER_DELTA_CANDLE/);
    // Duplicate timestamp
    expect(() => ext.update(t100Candle)).toThrow(/DUPLICATE_DELTA_CANDLE/);
    // Overlapping timestamp
    expect(() => ext.update(mk15m(t100Candle.openTimeMs + 5 * ONE_MINUTE_MS))).toThrow(
      /MISALIGNED_DELTA_CANDLE_OPEN|OVERLAPPING_DELTA_CANDLE|OUT_OF_ORDER_DELTA_CANDLE/,
    );
    // Overlapping 15m aligned only when open < prevClose (if tfMin=15, prev open + 15m = prevClose; exact duplicate or earlier fails)
    expect(() => ext.update(mk15m(t100Candle.openTimeMs - 15 * ONE_MINUTE_MS))).toThrow(/OUT_OF_ORDER_DELTA_CANDLE/);

    // Subsequent valid forward candle must still work and match a clean instance
    const extClean = new StreamingClosed4hRegime(15, 100, { externalSource: src });
    expect(extClean.update(t100Candle)).toEqual(first);
    expect(ext.update(t101Candle)).toEqual(extClean.update(t101Candle));

    // 2. EXTERNAL_INCREMENTAL_FEED mode
    const feed = new StreamingClosed4hRegime(15, 100);
    const feedClean = new StreamingClosed4hRegime(15, 100);
    for (const b of bars4h) {
      feed.ingestClosed4hBar(b);
      feedClean.ingestClosed4hBar(b);
    }
    expect(feed.update(t100Candle).allowLong100).toBe(true);
    feedClean.update(t100Candle);
    expect(() => feed.update(earlyCandle)).toThrow(/OUT_OF_ORDER_DELTA_CANDLE/);
    expect(() => feed.update(t100Candle)).toThrow(/DUPLICATE_DELTA_CANDLE/);
    expect(feed.mode).toBe('EXTERNAL_INCREMENTAL_FEED');
    expect(feed.update(t101Candle)).toEqual(feedClean.update(t101Candle));

    // 3. SELF_AGGREGATE mode
    const self = new StreamingClosed4hRegime(240, 100);
    const selfClean = new StreamingClosed4hRegime(240, 100);
    for (let i = 0; i < 100; i++) {
      self.update(bars4h[i]!);
      selfClean.update(bars4h[i]!);
    }
    expect(() => self.update(bars4h[0]!)).toThrow(/OUT_OF_ORDER_DELTA_CANDLE/);
    expect(() => self.update(bars4h[99]!)).toThrow(/DUPLICATE_DELTA_CANDLE/);
    expect(self.update(bars4h[100]!)).toEqual(selfClean.update(bars4h[100]!));

    // 4. Optional strategyGapPolicy = 'REJECT_GAPS'
    const strictGap = new StreamingClosed4hRegime(15, 100, {
      externalSource: src,
      strategyGapPolicy: 'REJECT_GAPS',
    });
    strictGap.update(mk15m(T0_UTC, 100));
    expect(() => strictGap.update(mk15m(T0_UTC + 30 * ONE_MINUTE_MS, 101))).toThrow(/DELTA_CANDLE_GAP_DETECTED/);
  });

  it('Reproduction C: freezes returned MacroRegimeFlags and protects internal regime state against caller mutation', () => {
    const bars4h = Array.from({ length: 100 }, (_, i) => mk4h(i, 100 + i));
    const src = createValidatedClosed4hMacroSource(bars4h, { gapPolicy: 'REJECT_GAPS' });
    const t100Close = T0_UTC + 100 * FOUR_HOURS_MS;

    const regime = new StreamingClosed4hRegime(15, 100, { externalSource: src });

    // Initial pre-warmup snapshot is frozen
    const initialFlags = regime.update(mk15m(T0_UTC, 100));
    expect(Object.isFrozen(initialFlags)).toBe(true);
    expect(() => {
      (initialFlags as { allowLong100: boolean }).allowLong100 = true;
    }).toThrow(TypeError);

    // Post-4h-close snapshot is frozen
    const activeFlags = regime.update(mk15m(t100Close - 15 * ONE_MINUTE_MS, 200));
    expect(activeFlags.allowLong100).toBe(true);
    expect(Object.isFrozen(activeFlags)).toBe(true);
    expect(() => {
      (activeFlags as { allowLong100: boolean }).allowLong100 = false;
    }).toThrow(TypeError);

    // Next candle without newly closed 4h bar preserves allowLong100 = true
    const nextFlags = regime.update(mk15m(t100Close, 201));
    expect(nextFlags.allowLong100).toBe(true);
    expect(Object.isFrozen(nextFlags)).toBe(true);
  });
});
