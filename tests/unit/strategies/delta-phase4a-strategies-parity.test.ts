import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DELTA_PHASE4A_RULE_PARAMETER_CONTRACTS,
  DELTA_PHASE4A_STRATEGY_DEFINITIONS,
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  PHASE10_STRATEGY_DEFINITIONS,
  RESEARCH_STRATEGY_DEFINITIONS,
  StreamingMacd,
  StreamingSupertrend,
  applyDeltaEntryFilters,
  createDeltaPhase4aIncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaMacd,
  deltaSupertrend,
  evaluateDeltaPhase4aStrategy,
  isFiniteNumber,
  normalizeDeltaBollingerBreakoutParams,
  normalizeDeltaEmaCrossParams,
  normalizeDeltaEmaMacdPullbackParams,
  normalizeDeltaMacdCrossParams,
  normalizeDeltaRsiReversalParams,
  normalizeDeltaSessionOrbParams,
  normalizeDeltaSupertrendParams,
  strategySha256CanonicalJson,
  type DeltaCandle,
  type DeltaEntryFilterMaskPair,
  type DeltaPhase4aRuleId,
  type DeltaSignal,
  type DeltaValue,
} from '../../../src/strategies';
import { BASE, PAIR, strategyCandle } from './helpers';

interface Phase4aScenario {
  readonly name: string;
  readonly catalogId: DeltaPhase4aRuleId;
  readonly sourceRuleType: string;
  readonly timeframeMinutes: number;
  readonly originalParams: Record<string, unknown>;
  readonly effectiveNormalizedParams: Record<string, unknown>;
  readonly candles: DeltaCandle[];
  readonly bars4h: DeltaCandle[] | null;
  readonly indicators: Record<string, DeltaValue[]>;
  readonly condLong: boolean[];
  readonly condShort: boolean[];
  readonly signal: DeltaSignal[];
  readonly signalTimestamps: number[];
  readonly longCount: number;
  readonly shortCount: number;
  readonly inputHash: string;
  readonly outputHash: string;
  readonly externalFilterResult?: {
    readonly masks: Record<string, DeltaEntryFilterMaskPair>;
    readonly countMask: boolean[];
    readonly signal: DeltaSignal[];
    readonly stats: {
      readonly raw_transitions: number;
      readonly entries_fired: number;
      readonly raw_transitions_passed: number;
      readonly entries_fired_not_at_raw_transition: number;
      readonly rejected_by_all?: number;
    } & Record<string, number>;
  };
}

interface Phase4aFixtureFile {
  readonly provenance: {
    readonly fixtureSchemaVersion: string;
    readonly deltaCommit: string;
    readonly strategiesPySha256: string;
    readonly catalogId: DeltaPhase4aRuleId;
    readonly sourceRuleType: string;
    readonly rawConditionVerification: string;
  };
  readonly summary: {
    readonly scenarioCount: number;
    readonly coveredTimeframes: number[];
    readonly totalBars: number;
    readonly totalLongSignals: number;
    readonly totalShortSignals: number;
  };
  readonly scenarios: Phase4aScenario[];
}

function loadPhase4aFixture(file: string): Phase4aFixtureFile {
  return JSON.parse(
    readFileSync(join(process.cwd(), 'tests', 'fixtures', 'delta-strategies', file), 'utf8'),
  ) as Phase4aFixtureFile;
}

const PHASE4A_FIXTURES: Readonly<Record<DeltaPhase4aRuleId, Phase4aFixtureFile>> = {
  ema_cross: loadPhase4aFixture('ema-cross-parity.json'),
  delta_supertrend: loadPhase4aFixture('delta-supertrend-parity.json'),
  rsi_reversal: loadPhase4aFixture('rsi-reversal-parity.json'),
  bollinger_breakout: loadPhase4aFixture('bollinger-breakout-parity.json'),
  macd_cross: loadPhase4aFixture('macd-cross-parity.json'),
  ema_macd_pullback: loadPhase4aFixture('ema-macd-pullback-parity.json'),
  session_orb_breakout: loadPhase4aFixture('session-orb-breakout-parity.json'),
};

function assertIndicatorSeriesClose(
  label: string,
  actual: readonly (DeltaValue | 1 | -1 | null)[] | undefined,
  expected: readonly DeltaValue[] | undefined,
  absTol = 1e-10,
  relTol = 1e-10,
): void {
  if (!actual || !expected) return;
  expect(actual.length, `${label} length`).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const e = expected[i] ?? null;
    const a = actual[i] ?? null;
    if (e === null) {
      expect(a, `${label}[${i}] expected null`).toBeNull();
      continue;
    }
    expect(isFiniteNumber(a as DeltaValue), `${label}[${i}] expected finite number`).toBe(true);
    const err = Math.abs((a as number) - e);
    expect(err, `${label}[${i}] err=${err}`).toBeLessThanOrEqual(absTol + relTol * Math.abs(e));
  }
}

describe('Delta Phase 4A Seven Custom Strategies Signal Parity (Python 956adbc)', () => {
  it('verifies provenance, all-9-TF coverage, and genuine LONG+SHORT signals across all 7 fixture suites', () => {
    for (const [ruleId, fix] of Object.entries(PHASE4A_FIXTURES) as [DeltaPhase4aRuleId, Phase4aFixtureFile][]) {
      expect(fix.provenance.fixtureSchemaVersion, ruleId).toBe('DELTA_PHASE4A_STRATEGY_PARITY_V1');
      expect(fix.provenance.deltaCommit, ruleId).toBe('956adbc6c7e6ca313d00678e89bf6436312e6d65');
      expect(fix.provenance.strategiesPySha256, ruleId).toBe(
        '98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775',
      );
      expect(fix.provenance.catalogId, ruleId).toBe(ruleId);
      expect(fix.provenance.rawConditionVerification, ruleId).toBe('DIRECT_SOURCE_EQUAL_NO_INLINE_GATES');
      expect(fix.summary.coveredTimeframes, `${ruleId} TFs`).toEqual([1, 3, 5, 15, 30, 45, 60, 120, 240]);
      expect(fix.summary.totalLongSignals, `${ruleId} longCount`).toBeGreaterThan(0);
      expect(fix.summary.totalShortSignals, `${ruleId} shortCount`).toBeGreaterThan(0);
    }
  });

  const allCases = (Object.entries(PHASE4A_FIXTURES) as [DeltaPhase4aRuleId, Phase4aFixtureFile][]).flatMap(
    ([ruleId, fix]) =>
      fix.scenarios.map((scenario) => [`${ruleId} :: ${scenario.name}`, ruleId, scenario] as const),
  );

  it.each(allCases)(
    'matches pinned Python conditions, signals, timestamps, indicators, and batch===1-bar===multi-chunk on %s',
    (_label, ruleId, sc) => {
      const macroSource = sc.bars4h !== null ? createValidatedClosed4hMacroSource(sc.bars4h) : undefined;
      const options = {
        timeframeMinutes: sc.timeframeMinutes,
        ...(macroSource !== undefined ? { bars4h: macroSource } : {}),
      };

      const batch = evaluateDeltaPhase4aStrategy(ruleId, sc.candles, sc.originalParams, options);
      expect(batch.parameters).toEqual(sc.effectiveNormalizedParams);
      expect(batch.rawCondLong).toEqual(sc.condLong);
      expect(batch.rawCondShort).toEqual(sc.condShort);
      expect(batch.condLong).toEqual(sc.condLong);
      expect(batch.condShort).toEqual(sc.condShort);
      expect(batch.signal).toEqual(sc.signal);
      expect(batch.signal.filter((s) => s === 1)).toHaveLength(sc.longCount);
      expect(batch.signal.filter((s) => s === -1)).toHaveLength(sc.shortCount);

      const actualSignalTimestamps = batch.events.filter((e) => e.rawSignal !== 0).map((e) => e.openTimeMs);
      expect(actualSignalTimestamps).toEqual(sc.signalTimestamps);

      expect(batch.events).toHaveLength(sc.candles.length);
      for (let i = 0; i < batch.events.length; i++) {
        const ev = batch.events[i]!;
        expect(ev.exitEvent).toBe('NONE');
        expect(ev.requestsPositionExit).toBe(false);
        expect(ev.rawSignal).toBe(sc.signal[i]);
        expect(ev.entryEvent).toBe(
          sc.signal[i] === 1 ? 'LONG_ENTRY_EVENT' : sc.signal[i] === -1 ? 'SHORT_ENTRY_EVENT' : 'NO_ENTRY_EVENT',
        );
      }

      // Check captured Python indicator outputs
      if (Object.keys(sc.indicators).length > 0) {
        if (ruleId === 'ema_cross') {
          assertIndicatorSeriesClose('emaFast', batch.indicators['emaFast'], sc.indicators['ema_fast']);
          assertIndicatorSeriesClose('emaSlow', batch.indicators['emaSlow'], sc.indicators['ema_slow']);
          assertIndicatorSeriesClose('rsi', batch.indicators['rsi'], sc.indicators['rsi14']);
          if (sc.indicators['ema_trend']) {
            assertIndicatorSeriesClose('emaTrend', batch.indicators['emaTrend'], sc.indicators['ema_trend']);
          }
        } else if (ruleId === 'delta_supertrend') {
          assertIndicatorSeriesClose('supertrend', batch.indicators['supertrend'], sc.indicators['supertrend']);
          expect(batch.indicators['stDirection']).toEqual(sc.indicators['st_direction']);
          assertIndicatorSeriesClose('ema21', batch.indicators['ema21'], sc.indicators['ema21']);
          assertIndicatorSeriesClose('emaFilter', batch.indicators['emaFilter'], sc.indicators['ema200']);
          assertIndicatorSeriesClose('rsi', batch.indicators['rsi'], sc.indicators['rsi14']);
          assertIndicatorSeriesClose('adx14', batch.indicators['adx14'], sc.indicators['adx14']);
        } else if (ruleId === 'rsi_reversal') {
          assertIndicatorSeriesClose('emaFilter', batch.indicators['emaFilter'], sc.indicators['ema50']);
          assertIndicatorSeriesClose('rsi', batch.indicators['rsi'], sc.indicators['rsi14']);
        } else if (ruleId === 'bollinger_breakout') {
          assertIndicatorSeriesClose('bbMid', batch.indicators['bbMid'], sc.indicators['bb_mid']);
          assertIndicatorSeriesClose('bbUpper', batch.indicators['bbUpper'], sc.indicators['bb_upper']);
          assertIndicatorSeriesClose('bbLower', batch.indicators['bbLower'], sc.indicators['bb_lower']);
          assertIndicatorSeriesClose('bbBandwidth', batch.indicators['bbBandwidth'], sc.indicators['bb_bandwidth']);
          assertIndicatorSeriesClose('bwP60', batch.indicators['bwP60'], sc.indicators['bw_p60_50']);
          assertIndicatorSeriesClose('emaFilter', batch.indicators['emaFilter'], sc.indicators['ema50']);
          assertIndicatorSeriesClose('volSma20', batch.indicators['volSma20'], sc.indicators['vol_sma20']);
        } else if (ruleId === 'macd_cross') {
          assertIndicatorSeriesClose('ema21', batch.indicators['ema21'], sc.indicators['ema21']);
          assertIndicatorSeriesClose('ema55', batch.indicators['ema55'], sc.indicators['ema55']);
          assertIndicatorSeriesClose('emaFilter', batch.indicators['emaFilter'], sc.indicators['ema200']);
          assertIndicatorSeriesClose('macd', batch.indicators['macd'], sc.indicators['macd']);
          assertIndicatorSeriesClose('macdSignal', batch.indicators['macdSignal'], sc.indicators['macd_signal']);
          assertIndicatorSeriesClose('macdHist', batch.indicators['macdHist'], sc.indicators['macd_hist']);
        } else if (ruleId === 'ema_macd_pullback') {
          assertIndicatorSeriesClose('emaFast', batch.indicators['emaFast'], sc.indicators['ema_fast']);
          assertIndicatorSeriesClose('emaMid', batch.indicators['emaMid'], sc.indicators['ema_mid']);
          assertIndicatorSeriesClose('emaSlow', batch.indicators['emaSlow'], sc.indicators['ema_slow']);
          assertIndicatorSeriesClose('macd', batch.indicators['macd'], sc.indicators['macd']);
          assertIndicatorSeriesClose('macdSignal', batch.indicators['macdSignal'], sc.indicators['macd_signal']);
          assertIndicatorSeriesClose('macdHist', batch.indicators['macdHist'], sc.indicators['macd_hist']);
          assertIndicatorSeriesClose('rsi', batch.indicators['rsi'], sc.indicators['rsi14']);
          assertIndicatorSeriesClose('adx14', batch.indicators['adx14'], sc.indicators['adx14']);
        } else if (ruleId === 'session_orb_breakout') {
          assertIndicatorSeriesClose('orbHigh', batch.indicators['orbHigh'], sc.indicators['orb_high']);
          assertIndicatorSeriesClose('orbLow', batch.indicators['orbLow'], sc.indicators['orb_low']);
          assertIndicatorSeriesClose('emaTrend', batch.indicators['emaTrend'], sc.indicators['ema_trend']);
          assertIndicatorSeriesClose('rvol', batch.indicators['rvol'], sc.indicators['rvol']);
          assertIndicatorSeriesClose('rsi', batch.indicators['rsi'], sc.indicators['rsi14']);
        }
      }

      if (sc.externalFilterResult) {
        const applied = applyDeltaEntryFilters(
          batch.condLong,
          batch.condShort,
          sc.externalFilterResult.masks,
          sc.externalFilterResult.countMask,
          sc.candles,
        );
        expect(applied.signal).toEqual(sc.externalFilterResult.signal);
        expect(applied.stats.rawTransitions).toBe(sc.externalFilterResult.stats.raw_transitions);
        expect(applied.stats.entriesFired).toBe(sc.externalFilterResult.stats.entries_fired);
        expect(applied.stats.rawTransitionsPassed).toBe(sc.externalFilterResult.stats.raw_transitions_passed);
        expect(applied.stats.entriesFiredNotAtRawTransition).toBe(
          sc.externalFilterResult.stats.entries_fired_not_at_raw_transition,
        );
      }

      // Batch === 1-candle incremental === Multi-chunk incremental (7 and 17 and quarter chunk sizes)
      const singleInc = createDeltaPhase4aIncrementalEvaluator(ruleId, sc.originalParams, sc.timeframeMinutes);
      const singleResults = sc.candles.map((c) => singleInc.pushCandle(c, macroSource));
      expect(singleResults.map((r) => r.condLong)).toEqual(batch.condLong);
      expect(singleResults.map((r) => r.condShort)).toEqual(batch.condShort);
      expect(singleResults.map((r) => r.signal)).toEqual(batch.signal);

      for (const chunkSize of [7, 17, Math.max(2, Math.floor(sc.candles.length / 4))]) {
        const chunkInc = createDeltaPhase4aIncrementalEvaluator(ruleId, sc.originalParams, sc.timeframeMinutes);
        const chunkResults = [];
        for (let i = 0; i < sc.candles.length; i += chunkSize) {
          chunkResults.push(...chunkInc.pushChunk(sc.candles.slice(i, i + chunkSize), macroSource));
        }
        expect(chunkResults).toEqual(singleResults);
      }
    },
  );
});

describe('Phase 4A Streaming Helpers, UTC Session Semantics, No-Lookahead & Contracts', () => {
  it('matches StreamingSupertrend === deltaSupertrend and StreamingMacd === deltaMacd including alpha=0.5', () => {
    const sc = PHASE4A_FIXTURES.delta_supertrend.scenarios[0]!;
    const batchSt = deltaSupertrend(sc.candles, 10, 3.0);
    const streamSt = new StreamingSupertrend(10, 3.0);
    const incSt = sc.candles.map((c) => streamSt.update(c));
    expect(incSt.map((p) => p.stDirection)).toEqual(batchSt.stDirection);
    assertIndicatorSeriesClose('stLine', incSt.map((p) => p.supertrend), batchSt.supertrend, 1e-12, 1e-12);
    assertIndicatorSeriesClose('stUpper', incSt.map((p) => p.stUpper), batchSt.stUpper, 1e-12, 1e-12);
    assertIndicatorSeriesClose('stLower', incSt.map((p) => p.stLower), batchSt.stLower, 1e-12, 1e-12);

    const closes = sc.candles.map((c) => c.close);
    for (const [fast, slow, sig] of [
      [12, 26, 9],
      [3, 6, 3], // alpha === 0.5 on fast and signal EMAs
    ] as const) {
      const batchM = deltaMacd(closes, fast, slow, sig);
      const streamM = new StreamingMacd(fast, slow, sig);
      const incM = closes.map((px) => streamM.update(px));
      assertIndicatorSeriesClose('macd', incM.map((p) => p.macd), batchM.macd, 1e-12, 1e-12);
      assertIndicatorSeriesClose('macdSignal', incM.map((p) => p.macdSignal), batchM.macdSignal, 1e-12, 1e-12);
      assertIndicatorSeriesClose('macdHist', incM.map((p) => p.macdHist), batchM.macdHist, 1e-12, 1e-12);
    }
  });

  it('enforces exact UTC openTimeMs session bounds and midnight boundaries on session_orb_breakout', () => {
    const sc45 = PHASE4A_FIXTURES.session_orb_breakout.scenarios.find((s) => s.timeframeMinutes === 45)!;
    // Construct 45m bar at 18:45Z -> 19:30Z: open hour is 18 (< 19, IN session), close hour is 19
    const orbBars = sc45.candles;
    const out45 = evaluateDeltaPhase4aStrategy('session_orb_breakout', orbBars, sc45.originalParams, {
      timeframeMinutes: 45,
    });
    for (let i = 0; i < orbBars.length; i++) {
      const openHour = new Date(orbBars[i]!.openTimeMs).getUTCHours();
      if (openHour < 7 || openHour >= 19) {
        expect(out45.condLong[i], `bar ${i} UTC hour ${openHour}`).toBe(false);
        expect(out45.condShort[i], `bar ${i} UTC hour ${openHour}`).toBe(false);
      }
    }
    // Check midnight boundary [0, 6) vs [7, 19)
    const day0 = Date.UTC(2024, 0, 1);
    const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;
    const bar1845 = orbBars.find((c) => ((c.openTimeMs - day0) % (24 * ONE_HOUR_MS)) === 18 * ONE_HOUR_MS + 45 * ONE_MINUTE_MS);
    expect(bar1845).toBeDefined();
    expect(new Date(bar1845!.openTimeMs).getUTCHours()).toBe(18);
    expect(new Date(bar1845!.closeTimeMs).getUTCHours()).toBe(19);
  });

  it('enforces prefix invariance, future perturbation immunity, rewind rejection, atomic chunk rollback, and immutable candle custody', () => {
    for (const [ruleId, fix] of Object.entries(PHASE4A_FIXTURES) as [DeltaPhase4aRuleId, Phase4aFixtureFile][]) {
      const sc = fix.scenarios[0]!;
      const opts = { timeframeMinutes: sc.timeframeMinutes };
      const full = evaluateDeltaPhase4aStrategy(ruleId, sc.candles, sc.originalParams, opts);

      for (const cut of [30, Math.floor(sc.candles.length / 2), sc.candles.length - 5]) {
        const prefix = evaluateDeltaPhase4aStrategy(ruleId, sc.candles.slice(0, cut), sc.originalParams, opts);
        expect(prefix.condLong).toEqual(full.condLong.slice(0, cut));
        expect(prefix.condShort).toEqual(full.condShort.slice(0, cut));
        expect(prefix.signal).toEqual(full.signal.slice(0, cut));
      }

      const boundary = Math.min(80, Math.floor(sc.candles.length / 2));
      const perturbed = sc.candles.map((c, idx) =>
        idx < boundary
          ? c
          : {
              ...c,
              open: c.open * 2.5,
              high: c.high * 3.5,
              low: Math.max(0.01, c.low * 0.25),
              close: c.close * 3.0,
              volume: c.volume * 8 + 5,
            },
      );
      const perturbedOut = evaluateDeltaPhase4aStrategy(ruleId, perturbed, sc.originalParams, opts);
      expect(perturbedOut.condLong.slice(0, boundary)).toEqual(full.condLong.slice(0, boundary));
      expect(perturbedOut.condShort.slice(0, boundary)).toEqual(full.condShort.slice(0, boundary));
      expect(perturbedOut.signal.slice(0, boundary)).toEqual(full.signal.slice(0, boundary));

      // Rewind, duplicate, bad duration atomic rejection + mutable caller candle immunity
      const inc = createDeltaPhase4aIncrementalEvaluator(ruleId, sc.originalParams, sc.timeframeMinutes);
      const cleanInc = createDeltaPhase4aIncrementalEvaluator(ruleId, sc.originalParams, sc.timeframeMinutes);
      const mutableCopies = sc.candles.map((c) => ({ ...c }));
      for (let i = 0; i < 30; i++) {
        const ref = mutableCopies[i]!;
        const rMut = inc.pushCandle(ref);
        const rClean = cleanInc.pushCandle(sc.candles[i]!);
        expect(rMut).toEqual(rClean);
        // Mutate caller candle in-place after ingestion
        (ref as { openTimeMs: number; high: number; low: number; close: number; volume: number }).openTimeMs = 1;
        (ref as { high: number }).high = 999999;
        (ref as { low: number }).low = 0.0001;
        (ref as { close: number }).close = 999999;
        (ref as { volume: number }).volume = 999999;
      }

      expect(() => inc.pushCandle(sc.candles[29]!)).toThrow(/DUPLICATE_DELTA_CANDLE/);
      expect(() => inc.pushCandle(sc.candles[5]!)).toThrow(/OUT_OF_ORDER_DELTA_CANDLE/);
      const badChunk = [
        sc.candles[30]!,
        { ...sc.candles[31]!, closeTimeMs: sc.candles[31]!.openTimeMs + ONE_MINUTE_MS },
      ];
      expect(() => inc.pushChunk(badChunk)).toThrow(/INVALID_DELTA_CANDLE_DURATION/);

      // Must recover cleanly on remainder matching clean evaluator
      expect(inc.pushChunk(sc.candles.slice(30, 60))).toEqual(cleanInc.pushChunk(sc.candles.slice(30, 60)));
    }
  });

  it('validates shared contracts (PYTHON_SOURCE vs PUBLIC_CATALOG), UI preset defaults, canonical hashes, and public isolation', () => {
    // Python defaults vs UI preset defaults for ema_cross
    expect(normalizeDeltaEmaCrossParams({})).toEqual({
      fast_ema: 9,
      slow_ema: 21,
      trend_ema: 50,
      rsi_period: 14,
      rsi_ob: 75,
      rsi_os: 25,
    });
    expect(DELTA_PHASE4A_RULE_PARAMETER_CONTRACTS.ema_cross.fields.find((f) => f.key === 'rsi_ob')?.uiPresetDefault).toBe(70);
    expect(DELTA_PHASE4A_RULE_PARAMETER_CONTRACTS.ema_cross.fields.find((f) => f.key === 'rsi_os')?.uiPresetDefault).toBe(30);

    // PYTHON_SOURCE clamping vs PUBLIC_CATALOG rejection
    expect(normalizeDeltaEmaCrossParams({ fast_ema: 9, slow_ema: 5, trend_ema: 0 }, 'PYTHON_SOURCE')).toMatchObject({
      fast_ema: 9,
      slow_ema: 10,
      trend_ema: 0,
    });
    expect(() => normalizeDeltaEmaCrossParams({ fast_ema: 9, slow_ema: 5 }, 'PUBLIC_CATALOG')).toThrow(
      /PUBLIC_CATALOG_PARAM_RELATION/,
    );
    expect(() => normalizeDeltaMacdCrossParams({ fast_ema: 12, slow_ema: 8 }, 'PUBLIC_CATALOG')).toThrow(
      /PUBLIC_CATALOG_PARAM_RELATION/,
    );
    expect(normalizeDeltaMacdCrossParams({ fast_ema: 10, slow_ema: 5 }, 'PYTHON_SOURCE')).toMatchObject({
      fast_ema: 10,
      slow_ema: 11,
    });

    // Aliases, explicit zeroes, conflicts, unknowns, session UTC window check
    expect(
      normalizeDeltaSessionOrbParams({
        boxLookback: 12,
        sessionStartUtc: 0,
        sessionEndUtc: 24,
        emaTrend: 20,
        rvolMin: 0,
        rsiPeriod: 10,
      }),
    ).toEqual({
      box_lookback: 12,
      session_start_utc: 0,
      session_end_utc: 24,
      ema_trend: 20,
      rvol_min: 0,
      rsi_period: 10,
    });
    expect(() => normalizeDeltaSessionOrbParams({ session_start_utc: 19, session_end_utc: 7 })).toThrow(
      /INVALID_DELTA_SESSION_WINDOW/,
    );
    expect(() => normalizeDeltaSessionOrbParams({ session_start_utc: 12, session_end_utc: 12 })).toThrow(
      /INVALID_DELTA_SESSION_WINDOW/,
    );
    expect(() => normalizeDeltaEmaMacdPullbackParams({ pullback_tol: -0.01 })).toThrow(/INVALID_DELTA_PARAM/);
    expect(() => normalizeDeltaRsiReversalParams({ rsi_os: 30, rsiOs: 35 })).toThrow(/CONFLICTING_DELTA_PARAM_ALIAS/);
    expect(() => normalizeDeltaBollingerBreakoutParams({ unknown_param: 1 })).toThrow(/UNKNOWN_DELTA_PARAM/);
    expect(() => normalizeDeltaSupertrendParams({ ema_filter: 0 })).toThrow(/INVALID_DELTA_PARAM/);

    // Canonical hash stability regardless of snake_case vs camelCase aliases
    const hA = strategySha256CanonicalJson(normalizeDeltaEmaCrossParams({ fast_ema: 5, slow_ema: 15, rsi_ob: 70 }));
    const hB = strategySha256CanonicalJson(normalizeDeltaEmaCrossParams({ fastEma: 5, slowEma: 15, rsiOb: 70 }));
    expect(hA).toBe(hB);

    // Offline-only isolation from PHASE10_STRATEGY_DEFINITIONS and RESEARCH_STRATEGY_DEFINITIONS
    const defs = Object.values(DELTA_PHASE4A_STRATEGY_DEFINITIONS);
    expect(defs).toHaveLength(7);
    const activeIds = new Set(RESEARCH_STRATEGY_DEFINITIONS.map((d) => d.strategyId));
    const phase10Ids = new Set(PHASE10_STRATEGY_DEFINITIONS.map((d) => d.strategyId));
    for (const def of defs) {
      expect(activeIds.has(def.strategyId)).toBe(false);
      expect(phase10Ids.has(def.strategyId)).toBe(false);
      expect(def.strategyId).not.toBe('SUPERTREND');
      const kernel = def.createKernel({
        pair: PAIR,
        parameters: { timeframeMinutes: 15 },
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
    }

    // Also test valid closed4hBars rejection when invalid 4h bars are passed to a Phase 4A evaluator
    const candles = PHASE4A_FIXTURES.ema_cross.scenarios[0]!.candles.slice(0, 10);
    const forged = {
      kind: 'VALIDATED_CLOSED_4H_MACRO_SOURCE',
      sourceId: 'forged',
      contentHash: '0'.repeat(64),
      label: null,
      bars4h: [],
      gapCount: 0,
      hasGaps: false,
    };
    expect(() =>
      evaluateDeltaPhase4aStrategy('ema_cross', candles, {}, { timeframeMinutes: 15, bars4h: forged as never }),
    ).toThrow(/FORGED_OR_UNVALIDATED_MACRO_SOURCE/);
    const bad4h = [{ openTimeMs: Date.UTC(2024, 0, 1), closeTimeMs: Date.UTC(2024, 0, 1) + FOUR_HOURS_MS, open: 100, high: 99, low: 101, close: 100, volume: 10 }];
    expect(() =>
      evaluateDeltaPhase4aStrategy('rsi_reversal', candles, {}, { timeframeMinutes: 15, bars4h: bad4h }),
    ).toThrow(/INVALID_DELTA_CANDLE_OHLCV/);
  });
});
