import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DELTA_FOUR_RULE_PARAMETER_CONTRACTS,
  DELTA_V2_OFFLINE_EXECUTION_POLICY,
  DELTA_V2_STRATEGY_DEFINITIONS,
  ONE_MINUTE_MS,
  StreamingClosed4hRegime,
  StreamingSeededEwm,
  applyDeltaEntryFilters,
  assertDeltaV2ExecutionPolicy,
  assertSupportedDeltaTimeframe,
  assertValidClosed4hCandles,
  assertValidStrategyCandles,
  createDeltaV2IncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaClosed4hRegime,
  deltaFirstValueEwm,
  deltaSeededEwm,
  evaluateDeltaV2Strategy,
  getStrategyCatalogEntry,
  normalizeDeltaBbSqueezeParams,
  normalizeDeltaMssParams,
  normalizeDeltaSfpParams,
  normalizeDeltaVolClimaxParams,
  type DeltaCandle,
  type DeltaCoreRuleId,
} from '../../../src/strategies';
import { BASE, PAIR, strategyCandle } from './helpers';

function makeValidCandles(count: number, tfMinutes: number, startMs = Date.UTC(2024, 0, 1)): DeltaCandle[] {
  const stepMs = tfMinutes * ONE_MINUTE_MS;
  const out: DeltaCandle[] = [];
  for (let i = 0; i < count; i++) {
    const px = 100 + Math.sin(i * 0.25) * 2;
    out.push({
      openTimeMs: startMs + i * stepMs,
      closeTimeMs: startMs + (i + 1) * stepMs,
      open: px,
      high: px + 1.2,
      low: px - 1.2,
      close: px + 0.3,
      volume: 150 + (i % 7) * 10,
    });
  }
  return out;
}

describe('Phase 3R Audit Remediation Suite (F01-F08)', () => {
  it('F01: enforces unconditional Pandas 3.0.6 EWM missing-gap parity, explicit MATHEMATICAL_NORMALIZED policy, and sparse pre-seed guard', () => {
    const ewmFixture = JSON.parse(
      readFileSync(join(process.cwd(), 'tests', 'fixtures', 'delta-indicators', 'ewm-missing-values.json'), 'utf8'),
    ) as {
      readonly seededCases: Array<{
        readonly name: string;
        readonly values: (number | null)[];
        readonly period: number;
        readonly alpha: number;
        readonly expectedNormalizedSeeded: (number | null)[];
        readonly pandas306Seeded: (number | null)[];
      }>;
      readonly firstValueCases: Array<{
        readonly name: string;
        readonly span: number;
        readonly values: (number | null)[];
        readonly expectedFirstValue: (number | null)[];
      }>;
    };

    // Exact default Pinned Pandas 3.0.6 parity (2.5 at alpha=0.5) AND explicit MATHEMATICAL_NORMALIZED policy (7/3)
    const alphaHalfPinned = deltaSeededEwm([1, 1, null, 3], 2, 0.5);
    expect(alphaHalfPinned[0]).toBeNull();
    expect(alphaHalfPinned[1]).toBeCloseTo(1, 14);
    expect(alphaHalfPinned[2]).toBeCloseTo(1, 14);
    expect(alphaHalfPinned[3]).toBeCloseTo(2.5, 14);

    const alphaHalfNorm = deltaSeededEwm([1, 1, null, 3], 2, 0.5, { ewmGapPolicy: 'MATHEMATICAL_NORMALIZED' });
    expect(alphaHalfNorm[3]).toBeCloseTo(7 / 3, 14);

    for (const sc of ewmFixture.seededCases) {
      const pinned = deltaSeededEwm(sc.values, sc.period, sc.alpha);
      const norm = deltaSeededEwm(sc.values, sc.period, sc.alpha, { ewmGapPolicy: 'MATHEMATICAL_NORMALIZED' });
      expect(pinned).toHaveLength(sc.pandas306Seeded.length);
      for (let i = 0; i < pinned.length; i++) {
        const pdVal = sc.pandas306Seeded[i] ?? null;
        if (pdVal === null) expect(pinned[i]).toBeNull();
        else expect(pinned[i]!).toBeCloseTo(pdVal, 11);

        const expNorm = sc.expectedNormalizedSeeded[i] ?? null;
        if (expNorm === null) expect(norm[i]).toBeNull();
        else expect(norm[i]!).toBeCloseTo(expNorm, 11);
      }
    }

    for (const fc of ewmFixture.firstValueCases) {
      const actual = deltaFirstValueEwm(fc.values, fc.span);
      expect(actual).toHaveLength(fc.expectedFirstValue.length);
      for (let i = 0; i < actual.length; i++) {
        const expVal = fc.expectedFirstValue[i] ?? null;
        if (expVal === null) expect(actual[i]).toBeNull();
        else expect(actual[i]!).toBeCloseTo(expVal, 11);
      }
    }

    // StreamingSeededEwm post-seed null parity + sparse pre-seed explicit guard
    const postGapInput = [10, 12, 14, null, null, 18, null, 20];
    const batch = deltaSeededEwm(postGapInput, 3, 1 / 3);
    const stream = new StreamingSeededEwm(3, 1 / 3);
    expect(postGapInput.map((v) => stream.update(v))).toEqual(batch);

    const sparseStream = new StreamingSeededEwm(5, 0.2);
    sparseStream.update(10);
    sparseStream.update(11);
    expect(() => sparseStream.update(null)).toThrow(/UNSUPPORTED_SPARSE_PRE_SEED_EWM/);
  });

  it('F02: rejects malformed 4h bars, unclosed future 4h availability, mixed macro modes, and mid-stream mutations; matches incremental ingestClosed4hBar with batch', () => {
    const startMs = Date.UTC(2024, 0, 1);
    const candles15m = makeValidCandles(64, 15, startMs);
    const bars4h = makeValidCandles(6, 240, startMs);

    // Reject 8h or 3h bars, offset 4h bars, duplicate 4h bars, negative/NaN 4h prices
    const bad8h: DeltaCandle[] = [
      { openTimeMs: startMs, closeTimeMs: startMs + 8 * 60 * ONE_MINUTE_MS, open: 100, high: 105, low: 95, close: 102, volume: 1000 },
    ];
    expect(() => assertValidClosed4hCandles(bad8h)).toThrow(/INVALID_DELTA_CANDLE_DURATION/);

    const badOffset: DeltaCandle[] = [
      { openTimeMs: startMs + 60 * ONE_MINUTE_MS, closeTimeMs: startMs + 300 * ONE_MINUTE_MS, open: 100, high: 105, low: 95, close: 102, volume: 1000 },
    ];
    expect(() => assertValidClosed4hCandles(badOffset)).toThrow(/MISALIGNED_DELTA_CANDLE_OPEN/);

    const dup4h = [bars4h[0]!, bars4h[0]!];
    expect(() => assertValidClosed4hCandles(dup4h)).toThrow(/DUPLICATE_DELTA_CANDLE/);

    const neg4h: DeltaCandle[] = [{ ...bars4h[0]!, close: -1 }];
    expect(() => assertValidClosed4hCandles(neg4h)).toThrow(/INVALID_DELTA_CANDLE_OHLCV/);

    const gapped4h = [bars4h[0]!, bars4h[2]!];
    expect(() => assertValidClosed4hCandles(gapped4h, { gapPolicy: 'REJECT_GAPS' })).toThrow(/DELTA_CANDLE_GAP_DETECTED/);

    // Batch vs ValidatedClosed4hMacroSource vs ingestClosed4hBar incremental parity
    const macro210 = makeValidCandles(210, 240, startMs);
    const tail15 = makeValidCandles(64, 15, macro210[205]!.openTimeMs);
    const batch = deltaClosed4hRegime(tail15, { htfMinutes: 15, bars4h: macro210 });
    const batchFlags = batch.map(({ allowLong100, allowShort100, allowLong200, allowShort200 }) => ({
      allowLong100,
      allowShort100,
      allowLong200,
      allowShort200,
    }));

    const validatedSrc = createValidatedClosed4hMacroSource(macro210);
    const extInc = new StreamingClosed4hRegime(15, 100, { externalSource: validatedSrc });
    const extFlags = tail15.map((c) => extInc.update(c));
    expect(extFlags).toEqual(batchFlags);

    const feedInc = new StreamingClosed4hRegime(15, 100);
    let idx4 = 0;
    const feedFlags = tail15.map((c) => {
      while (idx4 < macro210.length && macro210[idx4]!.closeTimeMs <= c.closeTimeMs) {
        feedInc.ingestClosed4hBar(macro210[idx4]!);
        idx4++;
      }
      return feedInc.update(c);
    });
    expect(feedFlags).toEqual(batchFlags);

    // Reject mode mixing & identity swap & mid-stream mutation
    const mixInc = new StreamingClosed4hRegime(15, 100);
    mixInc.update(candles15m[0]!); // enters SELF_AGGREGATE
    expect(() => mixInc.ingestClosed4hBar(bars4h[0]!)).toThrow(/MACRO_SOURCE_MODE_MISMATCH/);

    const mutableBars = bars4h.map((b) => ({ ...b }));
    const mutInc = new StreamingClosed4hRegime(15, 100);
    mutInc.update(candles15m[15]!, mutableBars);
    mutableBars[0]!.close = 9999; // mutate already-consumed bar 0
    expect(() => mutInc.update(candles15m[16]!, mutableBars)).toThrow(/MACRO_BAR_REVISED_OR_DUPLICATE/);

    const idA = createValidatedClosed4hMacroSource(bars4h.slice(0, 3), { label: 'src_A' });
    const idB = createValidatedClosed4hMacroSource(bars4h.slice(0, 4), { label: 'src_B' });
    const idInc = new StreamingClosed4hRegime(15, 100, { externalSource: idA });
    idInc.update(candles15m[0]!, idA);
    expect(() => idInc.update(candles15m[1]!, idB)).toThrow(/MACRO_SOURCE_IDENTITY_MISMATCH/);
  });

  it('F03: rejects bad timeframes/durations/misalignments unconditionally (even use_4h_trend=false) with atomic chunk rollback', () => {
    const startMs = Date.UTC(2024, 0, 1);
    const candles15m = makeValidCandles(30, 15, startMs);
    const candles5m = makeValidCandles(10, 5, startMs);

    expect(() => assertSupportedDeltaTimeframe(7)).toThrow(/UNSUPPORTED_DELTA_TIMEFRAME/);
    expect(() =>
      evaluateDeltaV2Strategy('liquidity_sweep_sfp', candles5m, { use_4h_trend: false }, { timeframeMinutes: 15 }),
    ).toThrow(/INVALID_DELTA_CANDLE_DURATION/);

    const misaligned45m = makeValidCandles(10, 45, startMs + 15 * ONE_MINUTE_MS);
    expect(() =>
      assertValidStrategyCandles(misaligned45m, 45),
    ).toThrow(/MISALIGNED_DELTA_CANDLE_OPEN/);

    const gapped = [candles15m[0]!, candles15m[2]!];
    expect(() =>
      evaluateDeltaV2Strategy('bb_squeeze_adx', gapped, { use_4h_trend: false }, { timeframeMinutes: 15, gapPolicy: 'REJECT_GAPS' }),
    ).toThrow(/DELTA_CANDLE_GAP_DETECTED/);

    // Atomic state invariance on failed incremental pushCandle or pushChunk
    const incClean = createDeltaV2IncrementalEvaluator('vol_climax_reversal', { use_4h_trend: false }, 15, { gapPolicy: 'REJECT_GAPS' });
    const incCorruptAttempt = createDeltaV2IncrementalEvaluator('vol_climax_reversal', { use_4h_trend: false }, 15, { gapPolicy: 'REJECT_GAPS' });

    incClean.pushChunk(candles15m.slice(0, 10));
    incCorruptAttempt.pushChunk(candles15m.slice(0, 10));

    // Invalid bar 1 in chunk (5m duration instead of 15m) must roll back cleanly without advancing prevCandle past index 9
    expect(() =>
      incCorruptAttempt.pushChunk([
        candles15m[10]!,
        { ...candles15m[11]!, closeTimeMs: candles15m[11]!.openTimeMs + 5 * ONE_MINUTE_MS },
      ]),
    ).toThrow(/INVALID_DELTA_CANDLE_DURATION/);

    // Continuing with exact bar 10..29 must match the clean evaluator bit-for-bit!
    expect(incCorruptAttempt.pushChunk(candles15m.slice(10))).toEqual(incClean.pushChunk(candles15m.slice(10)));
  });

  it('F05: enforces Delta v2 non-exit neutral signal semantics and policy incompatibility guards', () => {
    expect(DELTA_V2_OFFLINE_EXECUTION_POLICY).toEqual({
      holdSignalOnZeroRequired: true,
      compatibleWithExposureFlatExit: false,
      publicRuntimeAuthorized: false,
      neutralSignalSemantics: 'NO_ENTRY_EVENT_NOT_EXIT',
    });

    expect(() => assertDeltaV2ExecutionPolicy({ holdSignalOnZero: false, exitOnFlatTargetExposure: false, publicRuntime: false })).toThrow(/DELTA_EXECUTION_POLICY_INCOMPATIBLE/);
    expect(() => assertDeltaV2ExecutionPolicy({ holdSignalOnZero: true, exitOnFlatTargetExposure: true, publicRuntime: false })).toThrow(/DELTA_EXECUTION_POLICY_INCOMPATIBLE/);
    expect(() => assertDeltaV2ExecutionPolicy({ holdSignalOnZero: true, exitOnFlatTargetExposure: false, publicRuntime: true })).toThrow(/DELTA_EXECUTION_POLICY_INCOMPATIBLE/);
    expect(() => assertDeltaV2ExecutionPolicy({ holdSignalOnZero: true, exitOnFlatTargetExposure: false, publicRuntime: false })).not.toThrow();

    const kernel = DELTA_V2_STRATEGY_DEFINITIONS['liquidity_sweep_sfp@2.0.0-delta'].createKernel({
      pair: PAIR,
      parameters: { timeframeMinutes: 15, use_4h_trend: false },
      indicatorBootstrapIdentity: [],
    });
    const evalTime = BASE + 15 * ONE_MINUTE_MS;
    const snapCandle = strategyCandle(15, evalTime, '100.5');
    const out = kernel.evaluate({
      pair: PAIR,
      evaluationTimeMs: evalTime,
      triggerClosedCandle: snapCandle,
      latestClosedCandleByTimeframe: new Map(),
      candlesClosedAtThisTimestamp: [snapCandle],
      latestIndicatorPointByAlias: new Map(),
    } as never);
    expect(out.status).toBe('WARMING');
    expect(out.targetExposure).toBeNull();
    expect(out.reasonCodes).toEqual(['DELTA_NO_ENTRY_EVENT_NOT_FLAT_EXIT']);
  });

  it('F06: verifies applyDeltaEntryFilters dual-filter masking, simultaneous edge long-precedence, and countMask statistics', () => {
    const candles = makeValidCandles(6, 15, Date.UTC(2024, 0, 1));
    const condLong = [false, false, true, false, true, true];
    const condShort = [false, false, true, false, false, false];
    const applied = applyDeltaEntryFilters(
      condLong,
      condShort,
      {
        trend4h: {
          allowLong: [true, true, true, true, true, true],
          allowShort: [true, true, true, true, true, true],
        },
        costgate: {
          allowLong: [true, true, false, true, false, true],
          allowShort: [true, true, true, true, true, true],
        },
      },
      [false, true, true, true, true, true],
      candles,
    );
    expect(applied.signal).toEqual([0, 0, -1, 0, 0, 1]);
    expect(applied.stats.rawTransitions).toBe(2);
    expect(applied.stats.entriesFired).toBe(2);
    expect(applied.stats.entriesFiredNotAtRawTransition).toBe(1);
    expect(applied.stats.rejectedByFilter['costgate']).toBe(2);
    expect(applied.stats.rejectedOnlyByFilter['costgate']).toBe(2);
    expect(applied.stats.rejectedByFilter['trend4h']).toBe(0);
    expect(applied.stats.rejectedByAll).toBe(0);
    expect(applied.events.map((e) => e.entryEvent)).toEqual([
      'NO_ENTRY_EVENT',
      'NO_ENTRY_EVENT',
      'SHORT_ENTRY_EVENT',
      'NO_ENTRY_EVENT',
      'NO_ENTRY_EVENT',
      'LONG_ENTRY_EVENT',
    ]);
  });

  it('F08: guarantees single-source parameter contract consistency between strategy catalog and Delta v2 evaluators', () => {
    const pairs: readonly [DeltaCoreRuleId, `${DeltaCoreRuleId}@2.0.0-delta`, (raw?: unknown, mode?: 'PYTHON_SOURCE' | 'PUBLIC_CATALOG') => unknown][] = [
      ['liquidity_sweep_sfp', 'liquidity_sweep_sfp@2.0.0-delta', normalizeDeltaSfpParams],
      ['liquidity_sweep_mss', 'liquidity_sweep_mss@2.0.0-delta', normalizeDeltaMssParams],
      ['vol_climax_reversal', 'vol_climax_reversal@2.0.0-delta', normalizeDeltaVolClimaxParams],
      ['bb_squeeze_adx', 'bb_squeeze_adx@2.0.0-delta', normalizeDeltaBbSqueezeParams],
    ];

    for (const [ruleId, templateId, normalizer] of pairs) {
      const contract = DELTA_FOUR_RULE_PARAMETER_CONTRACTS[ruleId];
      const entry = getStrategyCatalogEntry(templateId)!;
      expect(entry.parameterAliases).toEqual(contract.extraAliases);
      expect(entry.parameters.map((p) => p.key)).toEqual(contract.fields.map((f) => f.key));
      for (let i = 0; i < contract.fields.length; i++) {
        const f = contract.fields[i]!;
        const c = entry.parameters[i]!;
        expect(c.defaultValue).toBe(f.defaultValue);
        expect(c.allowZeroToDisable ?? false).toBe(f.allowZeroToDisable);
        expect(c.min).toBe(f.publicMin);
        expect(c.max).toBe(f.publicMax);
      }
      expect(normalizer({}, 'PYTHON_SOURCE')).toEqual(normalizer({}, 'PUBLIC_CATALOG'));
    }

    expect(normalizeDeltaSfpParams({ swing_lookback: 1 }, 'PYTHON_SOURCE').swing_lookback).toBe(2);
    expect(() => normalizeDeltaSfpParams({ swing_lookback: 1 }, 'PUBLIC_CATALOG')).toThrow(/PUBLIC_CATALOG_PARAM_OUT_OF_RANGE/);
    expect(normalizeDeltaVolClimaxParams({ adx_max: 250 }, 'PYTHON_SOURCE').adx_max).toBe(250);
    expect(() => normalizeDeltaVolClimaxParams({ adx_max: 250 }, 'PUBLIC_CATALOG')).toThrow(/PUBLIC_CATALOG_PARAM_OUT_OF_RANGE/);
  });
});
