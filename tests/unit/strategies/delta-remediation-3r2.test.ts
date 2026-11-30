import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  StreamingClosed4hRegime,
  StreamingSeededEwm,
  createDeltaV2IncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaEma,
  deltaFirstValueEwm,
  deltaMacd,
  deltaObv,
  deltaRma,
  deltaRsi,
  deltaSeededEwm,
  evaluateDeltaV2Strategy,
  isValidatedClosed4hMacroSource,
  resolveAuthenticClosed4hMacroSource,
  type DeltaCandle,
  type DeltaStrategyRuleId,
  type DeltaValue,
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
    volume: 500 + index,
  };
}

function mkCandles(count: number, tfMin: number, startMs = T0_UTC, baseClose = 250): DeltaCandle[] {
  const stepMs = tfMin * ONE_MINUTE_MS;
  const out: DeltaCandle[] = [];
  for (let i = 0; i < count; i++) {
    const px = baseClose + Math.sin(i * 0.25) * 4;
    out.push({
      openTimeMs: startMs + i * stepMs,
      closeTimeMs: startMs + (i + 1) * stepMs,
      open: px - 0.4,
      high: px + 1.5,
      low: px - 1.5,
      close: px,
      volume: 120 + (i % 9) * 15,
    });
  }
  return out;
}

describe('Phase 3R.2 Adversarial Macro Input Custody & EWM Parity Suite (R01-R06)', () => {
  it('R01: authenticates macro sources via module-private WeakMap and rejects forged, shallow-copied, and tampered wrappers', () => {
    const bars99 = Array.from({ length: 99 }, (_, i) => mk4h(i, 100 + i));
    const bad3h: DeltaCandle = {
      openTimeMs: T0_UTC + 99 * FOUR_HOURS_MS,
      closeTimeMs: T0_UTC + 99 * FOUR_HOURS_MS + 180 * ONE_MINUTE_MS,
      open: 200,
      high: 210,
      low: 199,
      close: 205,
      volume: 100,
    };

    const forged = {
      kind: 'VALIDATED_CLOSED_4H_MACRO_SOURCE',
      sourceId: 'forged',
      contentHash: '0'.repeat(64),
      label: 'forged',
      bars4h: [...bars99, bad3h],
      gapCount: 0,
      hasGaps: false,
    };

    expect(isValidatedClosed4hMacroSource(forged)).toBe(false);
    expect(() =>
      new StreamingClosed4hRegime(15, 100, { externalSource: forged as never }),
    ).toThrow(/FORGED_OR_UNVALIDATED_MACRO_SOURCE/);
    expect(() =>
      new StreamingClosed4hRegime(15, 100).update(mkCandles(1, 15)[0]!, forged as never),
    ).toThrow(/FORGED_OR_UNVALIDATED_MACRO_SOURCE/);
    expect(() =>
      evaluateDeltaV2Strategy('liquidity_sweep_sfp', mkCandles(10, 15), { use_4h_trend: true }, {
        timeframeMinutes: 15,
        bars4h: forged as never,
      }),
    ).toThrow(/FORGED_OR_UNVALIDATED_MACRO_SOURCE/);

    // Shallow spread copy of genuine wrapper lacks WeakMap identity and must also be rejected
    const genuine = createValidatedClosed4hMacroSource(bars99.slice(0, 5), { label: 'trusted-A' });
    expect(isValidatedClosed4hMacroSource(genuine)).toBe(true);
    const copiedWrapper = { ...genuine, gapCount: 0, hasGaps: false };
    expect(isValidatedClosed4hMacroSource(copiedWrapper)).toBe(false);
    expect(() => resolveAuthenticClosed4hMacroSource(copiedWrapper as never, 'ALLOW_GAPS')).toThrow(
      /FORGED_OR_UNVALIDATED_MACRO_SOURCE/,
    );

    // Content-derived authoritative sourceId differs from arbitrary descriptive label and rejects identity changes
    const sameDataOtherLabel = createValidatedClosed4hMacroSource(bars99.slice(0, 5), { label: 'label-B', sourceId: 'caller-ignored' });
    expect(sameDataOtherLabel.sourceId).toBe(genuine.sourceId);
    expect(sameDataOtherLabel.contentHash).toBe(genuine.contentHash);
    expect(sameDataOtherLabel.label).toBe('label-B');

    const differentData = createValidatedClosed4hMacroSource(bars99.slice(0, 6), { label: 'trusted-A' });
    expect(differentData.sourceId).not.toBe(genuine.sourceId);
    const regime = new StreamingClosed4hRegime(15, 100, { externalSource: genuine });
    expect(() => regime.update(mkCandles(1, 15)[0]!, differentData)).toThrow(/MACRO_SOURCE_IDENTITY_MISMATCH/);
  });

  it('R02: maintains immutable candle custody so caller mutation of openTimeMs/closeTimeMs/OHLCV after ingestion has zero effect', () => {
    // 1. Ingested 4h bar mutation across every field
    const feedClean = new StreamingClosed4hRegime(15, 100);
    const feedMut = new StreamingClosed4hRegime(15, 100);
    const caller4h: DeltaCandle[] = Array.from({ length: 100 }, (_, i) => mk4h(i, 100 + i));
    const snapshot4hCopies = caller4h.map((b) => ({ ...b }));

    for (let i = 0; i < 100; i++) {
      feedClean.ingestClosed4hBar(snapshot4hCopies[i]!);
      feedMut.ingestClosed4hBar(caller4h[i]!);
    }

    // Caller mutates EVERY mutable field on the 100th bar + earlier bars after ingestion
    const target = caller4h[99]! as {
      openTimeMs: number;
      closeTimeMs: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    };
    target.openTimeMs += 60_000;
    target.closeTimeMs = T0_UTC + 99 * FOUR_HOURS_MS + 15 * ONE_MINUTE_MS;
    target.open = 9999;
    target.high = 9999;
    target.low = 1;
    target.close = 9999;
    target.volume = 999_999;
    (caller4h[50]! as { close: number }).close = 0.01;

    // Evaluating right at bar100's open+15m must NOT consume bar100 prematurely
    const eval15m = mkCandles(16, 15, T0_UTC + 99 * FOUR_HOURS_MS);
    const earlierAndFutureClean = eval15m.map((c) => feedClean.update({ ...c }));
    const earlierAndFutureMut = eval15m.map((c) => feedMut.update({ ...c }));
    expect(earlierAndFutureMut).toEqual(earlierAndFutureClean);
    expect(earlierAndFutureMut[0]!.allowLong100).toBe(false);
    expect(earlierAndFutureMut[15]!.allowLong100).toBe(true);

    // 2. Mutable caller strategy candles retained across all 4 incremental strategy evaluators
    const mutableSourceInput = caller4h.slice(0, 6);
    const wrapped = createValidatedClosed4hMacroSource(mutableSourceInput);
    (mutableSourceInput[0]! as { close: number }).close = 123456;
    expect(wrapped.bars4h[0]!.close).toBe(100);

    const rules: readonly DeltaStrategyRuleId[] = [
      'liquidity_sweep_sfp',
      'liquidity_sweep_mss',
      'vol_climax_reversal',
      'bb_squeeze_adx',
    ];
    for (const ruleId of rules) {
      const cleanSeries = mkCandles(70, 15, T0_UTC, 200);
      const mutSeries = cleanSeries.map((c) => ({ ...c }));
      const incClean = createDeltaV2IncrementalEvaluator(ruleId, { use_4h_trend: false }, 15);
      const incMut = createDeltaV2IncrementalEvaluator(ruleId, { use_4h_trend: false }, 15);

      const cleanResults = cleanSeries.map((c) => incClean.pushCandle(c));
      const mutResults = [];
      for (let i = 0; i < mutSeries.length; i++) {
        const ref = mutSeries[i]!;
        mutResults.push(incMut.pushCandle(ref));
        // Mutate previous bar completely after pushCandle accepted it
        const rw = ref as {
          openTimeMs: number;
          closeTimeMs: number;
          open: number;
          high: number;
          low: number;
          close: number;
          volume: number;
        };
        rw.openTimeMs = 1;
        rw.closeTimeMs = 2;
        rw.open = 99999;
        rw.high = 99999;
        rw.low = 0.001;
        rw.close = 99999;
        rw.volume = 9999999;
      }
      expect(mutResults).toEqual(cleanResults);
    }
  });

  it('R03: rejects bad inputs atomically without poisoning mode/cursor/indicators and recovers identically to a clean instance', () => {
    const valid4h100 = Array.from({ length: 100 }, (_, i) => mk4h(i, 100 + i));
    const bad3h: DeltaCandle = {
      openTimeMs: T0_UTC,
      closeTimeMs: T0_UTC + 180 * ONE_MINUTE_MS,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 100,
    };

    // Exact audit reproduction: rejected external macro array leaves mode UNDECIDED -> self-aggregate succeeds identically
    const r3 = new StreamingClosed4hRegime(240, 100);
    const r3Clean = new StreamingClosed4hRegime(240, 100);
    expect(() => r3.update(valid4h100[0]!, [bad3h])).toThrow(/INVALID_DELTA_CANDLE_DURATION/);
    expect(r3.mode).toBe('UNDECIDED');
    expect(valid4h100.map((b) => r3.update(b))).toEqual(valid4h100.map((b) => r3Clean.update(b)));
    expect(r3.mode).toBe('SELF_AGGREGATE');

    // Forged wrapper rejection + gap rejection leave 45m evaluator UNDECIDED so later valid IMMUTABLE source succeeds identically
    const r45 = new StreamingClosed4hRegime(45, 100, { macroGapPolicy: 'REJECT_GAPS' });
    const r45Clean = new StreamingClosed4hRegime(45, 100, { macroGapPolicy: 'REJECT_GAPS' });
    const c45 = mkCandles(1, 45, T0_UTC + 99 * FOUR_HOURS_MS)[0]!;
    const gappedSrc = createValidatedClosed4hMacroSource([mk4h(0, 100), mk4h(2, 105)], { gapPolicy: 'ALLOW_GAPS' });

    expect(() => r45.update(c45)).toThrow(/true closed 4h candles/);
    expect(r45.mode).toBe('UNDECIDED');
    expect(() => r45.update(c45, gappedSrc)).toThrow(/DELTA_MACRO_GAP_POLICY_VIOLATION/);
    expect(r45.mode).toBe('UNDECIDED');
    expect(() => r45.update(c45, { kind: 'VALIDATED_CLOSED_4H_MACRO_SOURCE', bars4h: [] } as never)).toThrow(
      /FORGED_OR_UNVALIDATED_MACRO_SOURCE/,
    );
    expect(r45.mode).toBe('UNDECIDED');

    const cleanSrc100 = createValidatedClosed4hMacroSource(valid4h100, { gapPolicy: 'REJECT_GAPS' });
    expect(r45.update(c45, cleanSrc100)).toEqual(r45Clean.update(c45, cleanSrc100));
    expect(r45.mode).toBe('EXTERNAL_IMMUTABLE_SOURCE');

    // Chunk failing on forged/gapped macro OR invalid bar #2 never partially mutates any strategy state
    const strat15 = mkCandles(35, 15, T0_UTC + 99 * FOUR_HOURS_MS, 200);
    const rules: readonly DeltaStrategyRuleId[] = [
      'liquidity_sweep_sfp',
      'liquidity_sweep_mss',
      'vol_climax_reversal',
      'bb_squeeze_adx',
    ];
    for (const ruleId of rules) {
      const incA = createDeltaV2IncrementalEvaluator(ruleId, { use_4h_trend: true }, 15, {
        macroGapPolicy: 'REJECT_GAPS',
      });
      const incClean = createDeltaV2IncrementalEvaluator(ruleId, { use_4h_trend: true }, 15, {
        macroGapPolicy: 'REJECT_GAPS',
      });
      expect(() => incA.pushChunk(strat15.slice(0, 10), gappedSrc)).toThrow(/DELTA_MACRO_GAP_POLICY_VIOLATION/);
      expect(() =>
        incA.pushChunk([strat15[0]!, { ...strat15[1]!, closeTimeMs: strat15[1]!.openTimeMs + 5 * ONE_MINUTE_MS }], cleanSrc100),
      ).toThrow(/INVALID_DELTA_CANDLE_DURATION/);

      expect(incA.pushChunk(strat15, cleanSrc100)).toEqual(incClean.pushChunk(strat15, cleanSrc100));
    }
  });

  it('R04: enforces REJECT_GAPS consistently across wrapper binding, array input, incremental feed, batch, and chunk evaluation', () => {
    const c15 = mkCandles(32, 15, T0_UTC + 2 * FOUR_HOURS_MS, 150);
    const gappedBars4h = [mk4h(0, 100), mk4h(2, 105)]; // missing bar index 1
    const gappedSource = createValidatedClosed4hMacroSource(gappedBars4h, { gapPolicy: 'ALLOW_GAPS' });
    expect(gappedSource.hasGaps).toBe(true);
    expect(gappedSource.gapCount).toBe(1);

    // Allowed under ALLOW_GAPS
    const allowedRegime = new StreamingClosed4hRegime(15, 100, { macroGapPolicy: 'ALLOW_GAPS', externalSource: gappedSource });
    expect(allowedRegime.update(c15[0]!)).toBeDefined();

    // Rejected under REJECT_GAPS across every form
    expect(() =>
      new StreamingClosed4hRegime(15, 100, { macroGapPolicy: 'REJECT_GAPS', externalSource: gappedSource }),
    ).toThrow(/DELTA_MACRO_GAP_POLICY_VIOLATION/);

    const unboundReject = new StreamingClosed4hRegime(15, 100, { macroGapPolicy: 'REJECT_GAPS' });
    expect(() => unboundReject.update(c15[0]!, gappedSource)).toThrow(/DELTA_MACRO_GAP_POLICY_VIOLATION/);
    expect(() => unboundReject.update(c15[0]!, gappedBars4h)).toThrow(/DELTA_CANDLE_GAP_DETECTED/);

    const feedReject = new StreamingClosed4hRegime(15, 100, { macroGapPolicy: 'REJECT_GAPS' });
    feedReject.ingestClosed4hBar(mk4h(0, 100));
    expect(() => feedReject.ingestClosed4hBar(mk4h(2, 105))).toThrow(/DELTA_CANDLE_GAP_DETECTED/);

    expect(() =>
      evaluateDeltaV2Strategy('liquidity_sweep_sfp', c15, { use_4h_trend: true }, {
        timeframeMinutes: 15,
        bars4h: gappedSource,
        macroGapPolicy: 'REJECT_GAPS',
      }),
    ).toThrow(/DELTA_MACRO_GAP_POLICY_VIOLATION/);

    expect(() =>
      createDeltaV2IncrementalEvaluator('bb_squeeze_adx', { use_4h_trend: true }, 15, {
        macroGapPolicy: 'REJECT_GAPS',
      }).pushChunk(c15, gappedSource),
    ).toThrow(/DELTA_MACRO_GAP_POLICY_VIOLATION/);
  });

  it('R05: isolates all 4 macro source modes, blocks late historical 4h bars, and bounds feed queue capacity', () => {
    const bars10 = Array.from({ length: 10 }, (_, i) => mk4h(i, 100 + i));
    const c15 = mkCandles(20, 15, T0_UTC + 5 * FOUR_HOURS_MS);
    const immSrc = createValidatedClosed4hMacroSource(bars10.slice(0, 5));

    // Mode 1 -> EXTERNAL_IMMUTABLE_SOURCE rejects ingestClosed4hBar without losing mode
    const regImm = new StreamingClosed4hRegime(15, 100, { externalSource: immSrc });
    expect(regImm.mode).toBe('EXTERNAL_IMMUTABLE_SOURCE');
    expect(() => regImm.ingestClosed4hBar(bars10[5]!)).toThrow(/MACRO_SOURCE_MODE_MISMATCH/);
    expect(regImm.mode).toBe('EXTERNAL_IMMUTABLE_SOURCE');

    // Mode 2 -> EXTERNAL_INCREMENTAL_FEED rejects immutable source binding AND duplicate/late bars
    const regFeed = new StreamingClosed4hRegime(15, 100, { maxPendingIncrementalBars: 3 });
    expect(regFeed.mode).toBe('UNDECIDED');
    regFeed.ingestClosed4hBar(bars10[0]!);
    regFeed.ingestClosed4hBar(bars10[1]!);
    regFeed.ingestClosed4hBar(bars10[2]!);
    expect(regFeed.mode).toBe('EXTERNAL_INCREMENTAL_FEED');

    // Capacity exceeded at max=3
    expect(() => regFeed.ingestClosed4hBar(bars10[3]!)).toThrow(/MACRO_FEED_QUEUE_CAPACITY_EXCEEDED/);
    expect(() => regFeed.update(c15[0]!, immSrc)).toThrow(/MACRO_SOURCE_MODE_MISMATCH/);

    // Duplicate & out-of-order rejection
    expect(() => regFeed.ingestClosed4hBar(bars10[2]!)).toThrow(/DUPLICATE_DELTA_CANDLE|MACRO_FEED_QUEUE_CAPACITY_EXCEEDED/);

    // Consume queued bars up to c15[0].closeTimeMs (index 5 close), then test late historical bar <= lastEvalClose
    regFeed.update(c15[0]!);
    expect(() => regFeed.ingestClosed4hBar(bars10[4]!)).toThrow(/LATE_HISTORICAL_MACRO_BAR_REQUIRES_REPLAY/);

    // Consuming emptied the queue so adding future bar >= lastEvalClose now succeeds within bound
    regFeed.ingestClosed4hBar(bars10[6]!);
    expect(regFeed.update(c15[19]!)).toBeDefined();

    // Mode 3 -> SELF_AGGREGATE rejects external array/wrapper and incremental feed
    const regSelf = new StreamingClosed4hRegime(15, 100);
    regSelf.update(c15[0]!);
    expect(regSelf.mode).toBe('SELF_AGGREGATE');
    expect(() => regSelf.update(c15[1]!, immSrc)).toThrow(/MACRO_SOURCE_MODE_MISMATCH/);
    expect(() => regSelf.ingestClosed4hBar(bars10[8]!)).toThrow(/MACRO_SOURCE_MODE_MISMATCH/);
  });

  it('R06: achieves exact Pandas 3.0.6 EWM parity across alpha=0.5, ema(3), rma(2), rsi(2), macd(3,6,3), and obv_ema(span=3)', () => {
    const ewmFixture = JSON.parse(
      readFileSync(join(process.cwd(), 'tests', 'fixtures', 'delta-indicators', 'ewm-missing-values.json'), 'utf8'),
    ) as {
      readonly provenance: { readonly fixtureSchemaVersion: string; readonly pandasVersion: string };
      readonly helperOracleCases: {
        readonly gapCloses: DeltaValue[];
        readonly contCandles: DeltaCandle[];
        readonly ema3Gap: DeltaValue[];
        readonly rma2Gap: DeltaValue[];
        readonly rsi2Cont: DeltaValue[];
        readonly macd3_6_3: { readonly macd: DeltaValue[]; readonly macdSignal: DeltaValue[]; readonly macdHist: DeltaValue[] };
        readonly obvEma3: DeltaValue[];
      };
    };

    expect(ewmFixture.provenance.fixtureSchemaVersion).toBe('DELTA_EWM_MISSING_PARITY_V2');
    expect(ewmFixture.provenance.pandasVersion).toBe('3.0.6');

    const { helperOracleCases: h } = ewmFixture;
    const assertCloseArr = (actual: readonly DeltaValue[], expected: readonly DeltaValue[]) => {
      expect(actual).toHaveLength(expected.length);
      for (let i = 0; i < expected.length; i++) {
        if (expected[i] === null) expect(actual[i]).toBeNull();
        else expect(actual[i]!).toBeCloseTo(expected[i]!, 11);
      }
    };

    // Seeded gap EWM batch + StreamingSeededEwm parity on alpha = 0.5 (ema3 / rma2)
    assertCloseArr(deltaEma(h.gapCloses, 3), h.ema3Gap);
    assertCloseArr(deltaRma(h.gapCloses, 2), h.rma2Gap);

    const streamEma3 = new StreamingSeededEwm(3, 0.5);
    assertCloseArr(h.gapCloses.map((v) => streamEma3.update(v)), h.ema3Gap);

    const streamRma2 = new StreamingSeededEwm(2, 0.5);
    assertCloseArr(h.gapCloses.map((v) => streamRma2.update(v)), h.rma2Gap);

    // Direct Python strategy indicators touching alpha=0.5
    const contCloses = h.contCandles.map((c) => c.close);
    assertCloseArr(deltaRsi(contCloses, 2), h.rsi2Cont);
    const macd = deltaMacd(contCloses, 3, 6, 3);
    assertCloseArr(macd.macd, h.macd3_6_3.macd);
    assertCloseArr(macd.macdSignal, h.macd3_6_3.macdSignal);
    assertCloseArr(macd.macdHist, h.macd3_6_3.macdHist);
    assertCloseArr(deltaObv(h.contCandles, 3).obvEma, h.obvEma3);

    // Explicitly separated MATHEMATICAL_NORMALIZED policy
    expect(deltaFirstValueEwm([1, null, 3], 3, 1, { ewmGapPolicy: 'PANDAS_3_0_PINNED' })[2]).toBeCloseTo(2.5, 14);
    expect(deltaFirstValueEwm([1, null, 3], 3, 1, { ewmGapPolicy: 'MATHEMATICAL_NORMALIZED' })[2]).toBeCloseTo(7 / 3, 14);
    expect(deltaSeededEwm([1, 1, null, 3], 2, 0.5, { ewmGapPolicy: 'MATHEMATICAL_NORMALIZED' })[3]).toBeCloseTo(7 / 3, 14);
  });
});
