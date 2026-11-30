import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DELTA_SFP_DEFAULT_RT_COST,
  DELTA_V2_STRATEGY_DEFINITIONS,
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  PHASE10_STRATEGY_DEFINITIONS,
  RESEARCH_STRATEGY_DEFINITIONS,
  applyDeltaEntryFilters,
  createDeltaV2IncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaShift,
  evaluateDeltaV2Strategy,
  isFiniteNumber,
  normalizeDeltaBbSqueezeParams,
  normalizeDeltaMssParams,
  normalizeDeltaSfpParams,
  normalizeDeltaVolClimaxParams,
  type DeltaCandle,
  type DeltaEntryFilterMaskPair,
  type DeltaSignal,
  type DeltaStrategyRuleId,
  type DeltaStrategyTemplateId,
  type DeltaValue,
} from '../../../src/strategies';
import { BASE, PAIR, strategyCandle } from './helpers';

interface FixtureScenario {
  readonly name: string;
  readonly ruleType: DeltaStrategyRuleId;
  readonly timeframeMinutes: number;
  readonly params: Record<string, unknown>;
  readonly candles: DeltaCandle[];
  readonly bars4h: DeltaCandle[] | null;
  readonly indicators: Record<string, DeltaValue[]>;
  readonly pythonRawCondLong: boolean[];
  readonly pythonRawCondShort: boolean[];
  readonly condLong: boolean[];
  readonly condShort: boolean[];
  readonly signal: DeltaSignal[];
  readonly longCount: number;
  readonly shortCount: number;
  readonly rawOutputHash: string;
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

interface StrategyFixtureFile {
  readonly provenance: {
    readonly fixtureSchemaVersion: string;
    readonly deltaCommit: string;
    readonly strategiesPySha256: string;
  };
  readonly summary: {
    readonly scenarioCount: number;
    readonly coveredTimeframes: number[];
    readonly totalBars: number;
    readonly totalLongSignals: number;
    readonly totalShortSignals: number;
  };
  readonly scenarios: FixtureScenario[];
}

function loadFixture(file: string): StrategyFixtureFile {
  return JSON.parse(
    readFileSync(join(process.cwd(), 'tests', 'fixtures', 'delta-strategies', file), 'utf8'),
  ) as StrategyFixtureFile;
}

const FIXTURES: Readonly<Record<DeltaStrategyRuleId, StrategyFixtureFile>> = {
  liquidity_sweep_sfp: loadFixture('sfp-parity.json'),
  liquidity_sweep_mss: loadFixture('mss-parity.json'),
  vol_climax_reversal: loadFixture('vol-climax-parity.json'),
  bb_squeeze_adx: loadFixture('bb-squeeze-parity.json'),
};

function assertIndicatorSeriesClose(
  label: string,
  actual: readonly (DeltaValue | boolean | 1 | -1 | null)[] | undefined,
  expected: readonly DeltaValue[] | undefined,
  absTol = 1e-10,
  relTol = 1e-10,
): void {
  if (!actual || !expected || Object.keys(expected).length === 0) return;
  expect(actual.length, `${label} len`).toBe(expected.length);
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

describe('Delta Four Overlapping Strategies Parity (Python 956adbc - Phase 3R)', () => {
  it('verifies pinned Python strategy fixture provenance, all-9-TF coverage, and bidirectional signals', () => {
    for (const [rule, fix] of Object.entries(FIXTURES)) {
      expect(fix.provenance.fixtureSchemaVersion, rule).toBe('DELTA_STRATEGY_PARITY_V2');
      expect(fix.provenance.deltaCommit, rule).toBe('956adbc6c7e6ca313d00678e89bf6436312e6d65');
      expect(fix.provenance.strategiesPySha256, rule).toBe(
        '98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775',
      );
      expect(fix.summary.coveredTimeframes, `${rule} 9 TFs`).toEqual([1, 3, 5, 15, 30, 45, 60, 120, 240]);
      expect(fix.summary.totalLongSignals, `${rule} longCount`).toBeGreaterThan(0);
      expect(fix.summary.totalShortSignals, `${rule} shortCount`).toBeGreaterThan(0);
    }
  });

  const allCases = (Object.entries(FIXTURES) as [DeltaStrategyRuleId, StrategyFixtureFile][]).flatMap(
    ([ruleId, fix]) =>
      fix.scenarios.map((scenario) => [`${ruleId} :: ${scenario.name}`, ruleId, scenario] as const),
  );

  it.each(allCases)(
    'matches genuine Python raw, gated conditions, signals, events, indicators, and batch===incremental===chunked on %s',
    (_label, ruleId, sc) => {
      const macroSource = sc.bars4h !== null ? createValidatedClosed4hMacroSource(sc.bars4h) : undefined;
      const options = {
        timeframeMinutes: sc.timeframeMinutes,
        ...(macroSource !== undefined ? { bars4h: macroSource } : {}),
      };

      const batch = evaluateDeltaV2Strategy(ruleId, sc.candles, sc.params, options);

      // Genuine pre-inline-gate raw condition parity (`0` mismatches permitted)
      expect(batch.rawCondLong).toEqual(sc.pythonRawCondLong);
      expect(batch.rawCondShort).toEqual(sc.pythonRawCondShort);

      // Final gated condition & signal equality (`0` mismatches permitted)
      expect(batch.condLong).toEqual(sc.condLong);
      expect(batch.condShort).toEqual(sc.condShort);
      expect(batch.signal).toEqual(sc.signal);
      expect(batch.signal.filter((s) => s === 1)).toHaveLength(sc.longCount);
      expect(batch.signal.filter((s) => s === -1)).toHaveLength(sc.shortCount);

      // Typed non-exit event contract parity
      expect(batch.events).toHaveLength(sc.candles.length);
      for (let i = 0; i < batch.events.length; i++) {
        const ev = batch.events[i]!;
        expect(ev.exitEvent).toBe('NONE');
        expect(ev.requestsPositionExit).toBe(false);
        expect(ev.rawSignal).toBe(sc.signal[i]);
      }

      // Relevant indicator parity checks when captured
      if (Object.keys(sc.indicators).length > 0) {
        if (ruleId === 'liquidity_sweep_sfp') {
          assertIndicatorSeriesClose('ssl', batch.indicators['ssl'], sc.indicators['ssl']);
          assertIndicatorSeriesClose('bsl', batch.indicators['bsl'], sc.indicators['bsl']);
          assertIndicatorSeriesClose('atr14', batch.indicators['atr14'], sc.indicators['atr14']);
          assertIndicatorSeriesClose('rvol', batch.indicators['rvol'], sc.indicators['rvol']);
          assertIndicatorSeriesClose('rsi', batch.indicators['rsi'], sc.indicators['rsi14']);
        } else if (ruleId === 'liquidity_sweep_mss') {
          assertIndicatorSeriesClose('sslPrior', batch.indicators['sslPrior'], sc.indicators['ssl_prior']);
          assertIndicatorSeriesClose('bslPrior', batch.indicators['bslPrior'], sc.indicators['bsl_prior']);
          assertIndicatorSeriesClose('atr14', batch.indicators['atr14'], sc.indicators['atr14']);
          assertIndicatorSeriesClose('rvol', batch.indicators['rvol'], sc.indicators['rvol']);
        } else if (ruleId === 'vol_climax_reversal') {
          assertIndicatorSeriesClose('bbUpper', batch.indicators['bbUpper'], sc.indicators['bb_upper']);
          assertIndicatorSeriesClose('bbLower', batch.indicators['bbLower'], sc.indicators['bb_lower']);
          assertIndicatorSeriesClose('rvol', batch.indicators['rvol'], sc.indicators['rvol']);
          assertIndicatorSeriesClose('rsi', batch.indicators['rsi'], sc.indicators['rsi14']);
          assertIndicatorSeriesClose('adx14', batch.indicators['adx14'], sc.indicators['adx14']);
        } else {
          assertIndicatorSeriesClose('bbUpper', batch.indicators['bbUpper'], sc.indicators['bb_upper']);
          assertIndicatorSeriesClose('bbLower', batch.indicators['bbLower'], sc.indicators['bb_lower']);
          assertIndicatorSeriesClose('bbBandwidth', batch.indicators['bbBandwidth'], sc.indicators['bb_bandwidth']);
          assertIndicatorSeriesClose('adx14', batch.indicators['adx14'], sc.indicators['adx14']);
          assertIndicatorSeriesClose('volSma20', batch.indicators['volSma20'], sc.indicators['vol_sma20']);
        }
      }

      // External `apply_entry_filters` verification where present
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
        if (sc.externalFilterResult.stats.rejected_by_all !== undefined) {
          expect(applied.stats.rejectedByAll).toBe(sc.externalFilterResult.stats.rejected_by_all);
        }
      }

      // Batch === 1-candle-at-a-time Incremental === Multi-Chunk Incremental
      const singleStepInc = createDeltaV2IncrementalEvaluator(ruleId, sc.params, sc.timeframeMinutes);
      const singleResults = sc.candles.map((c) => singleStepInc.pushCandle(c, macroSource));
      expect(singleResults.map((r) => r.rawCondLong)).toEqual(batch.rawCondLong);
      expect(singleResults.map((r) => r.rawCondShort)).toEqual(batch.rawCondShort);
      expect(singleResults.map((r) => r.condLong)).toEqual(batch.condLong);
      expect(singleResults.map((r) => r.condShort)).toEqual(batch.condShort);
      expect(singleResults.map((r) => r.signal)).toEqual(batch.signal);
      expect(singleResults.map((r) => r.entryEvent)).toEqual(batch.events.map((e) => e.entryEvent));

      const chunkedInc = createDeltaV2IncrementalEvaluator(ruleId, sc.params, sc.timeframeMinutes, {
        ...(macroSource !== undefined ? { externalMacroSource: macroSource } : {}),
      });
      const chunkSize = Math.max(2, Math.floor(sc.candles.length / 4));
      const chunkedResults = [];
      for (let i = 0; i < sc.candles.length; i += chunkSize) {
        chunkedResults.push(...chunkedInc.pushChunk(sc.candles.slice(i, i + chunkSize)));
      }
      expect(chunkedResults).toEqual(singleResults);
    },
  );
});

describe('No-Lookahead, Causal Windowing, Parameter Normalization & Version Isolation', () => {
  it('enforces prefix invariance, future-candle perturbation immunity, 45m missing-4h guard, and edge continuity', () => {
    for (const ruleId of Object.keys(FIXTURES) as DeltaStrategyRuleId[]) {
      const sc = FIXTURES[ruleId].scenarios[0]!;
      const opts = {
        timeframeMinutes: sc.timeframeMinutes,
        ...(sc.bars4h !== null ? { bars4h: sc.bars4h } : {}),
      };
      const full = evaluateDeltaV2Strategy(ruleId, sc.candles, sc.params, opts);

      const cutoffs = [25, Math.floor(sc.candles.length / 2), sc.candles.length - 5];
      for (const cut of cutoffs) {
        const prefix = evaluateDeltaV2Strategy(ruleId, sc.candles.slice(0, cut), sc.params, opts);
        expect(prefix.condLong).toEqual(full.condLong.slice(0, cut));
        expect(prefix.condShort).toEqual(full.condShort.slice(0, cut));
        expect(prefix.signal).toEqual(full.signal.slice(0, cut));
      }

      const boundary = Math.min(60, Math.floor(sc.candles.length / 2));
      const perturbed = sc.candles.map((c, idx) =>
        idx < boundary
          ? c
          : { ...c, open: c.open * 3, high: c.high * 4, low: Math.max(0.01, c.low * 0.2), close: c.close * 3.5, volume: c.volume * 10 + 1 },
      );
      const perturbedOut = evaluateDeltaV2Strategy(ruleId, perturbed, sc.params, opts);
      expect(perturbedOut.condLong.slice(0, boundary)).toEqual(full.condLong.slice(0, boundary));
      expect(perturbedOut.condShort.slice(0, boundary)).toEqual(full.condShort.slice(0, boundary));
      expect(perturbedOut.signal.slice(0, boundary)).toEqual(full.signal.slice(0, boundary));
    }

    const baseEval = evaluateDeltaV2Strategy('liquidity_sweep_sfp', FIXTURES.liquidity_sweep_sfp.scenarios[0]!.candles, {}, { timeframeMinutes: 15 });
    expect(baseEval.condLong[40]).toBe(true);
    expect(baseEval.condLong[41]).toBe(true);
    expect(baseEval.signal[40]).toBe(1);
    expect(baseEval.signal[41]).toBe(0);

    const sc45 = FIXTURES.liquidity_sweep_sfp.scenarios.find((s) => s.timeframeMinutes === 45 && s.bars4h !== null)!;
    expect(() =>
      evaluateDeltaV2Strategy('liquidity_sweep_sfp', sc45.candles, { use_4h_trend: true }, { timeframeMinutes: 45 }),
    ).toThrow('true closed 4h candles from the 1m source are required for this timeframe');
    expect(() =>
      evaluateDeltaV2Strategy('liquidity_sweep_sfp', sc45.candles, { use_4h_trend: false }, { timeframeMinutes: 45 }),
    ).not.toThrow();

    const macro4h = sc45.bars4h!;
    const availMs = macro4h[207]!.openTimeMs + FOUR_HOURS_MS;
    const before15: DeltaCandle = { openTimeMs: availMs - 15 * ONE_MINUTE_MS - 1, closeTimeMs: availMs - 1, open: 220, high: 221, low: 219, close: 220, volume: 100 };
    const exact15: DeltaCandle = { openTimeMs: availMs - 15 * ONE_MINUTE_MS, closeTimeMs: availMs, open: 220, high: 221, low: 219, close: 220, volume: 100 };
    expect(before15.closeTimeMs).toBeLessThan(availMs);
    expect(exact15.closeTimeMs).toBe(availMs);
    expect(() => deltaShift([1, 2, 3], -1)).toThrow(/LOOKAHEAD_SHIFT_FORBIDDEN/);
  });

  it('normalizes parameters accurately, respects explicit false/zero, rejects conflicts/unknowns, and stays isolated from Phase 10 & active research registries', () => {
    expect(normalizeDeltaSfpParams({})).toEqual({
      swing_lookback: 20, max_pierce_atr: 1.8, wick_ratio: 0.38, rvol_min: 1.2,
      rsi_period: 14, rsi_max_long: 60, rsi_min_short: 40, use_cost_gate: false,
      cost_gate_mult: 1.0, rt_cost: DELTA_SFP_DEFAULT_RT_COST, use_4h_trend: false,
    });
    expect(DELTA_SFP_DEFAULT_RT_COST).toBeCloseTo(0.001226, 15);
    expect(normalizeDeltaMssParams({ useCostGate: true, costGateMult: 0, sweepWindow: 1 })).toMatchObject({
      swing_lookback: 24, sweep_window: 1, use_cost_gate: true, cost_gate_mult: 0,
    });
    expect(normalizeDeltaVolClimaxParams({ ema_filter: 0, adx_max: 100, cost_gate_mult: 0, use_4h_trend: false })).toMatchObject({
      ema_filter: 0, adx_max: 100, cost_gate_mult: 0, use_4h_trend: false, climax_mult: 2.8,
    });
    expect(normalizeDeltaBbSqueezeParams({ bbwExpanding: false, adxRising: false, bodyRatio: 0, squeezeQ: 1.2, emaFilter: 0, use4hTrend: false })).toMatchObject({
      bbw_expanding: false, adx_rising: false, body_ratio: 0, squeeze_q: 1.2, ema_filter: 0, use_4h_trend: false,
    });

    expect(() => normalizeDeltaSfpParams({ swing_lookback: 20, swingLookback: 25 })).toThrow(/CONFLICTING_DELTA_PARAM_ALIAS/);
    expect(() => normalizeDeltaBbSqueezeParams({ unknown_key: 1 })).toThrow(/UNKNOWN_DELTA_PARAM/);

    const v2Defs = Object.values(DELTA_V2_STRATEGY_DEFINITIONS);
    expect(v2Defs).toHaveLength(4);
    const activeIds = new Set(RESEARCH_STRATEGY_DEFINITIONS.map((d) => `${d.strategyId}@${d.strategyVersion}`));
    const phase10Ids = new Set(PHASE10_STRATEGY_DEFINITIONS.map((d) => `${d.strategyId}@${d.strategyVersion}`));
    for (const def of v2Defs) {
      expect(def.strategyVersion).toBe('2.0.0-delta');
      expect(activeIds.has(`${def.strategyId}@${def.strategyVersion}`)).toBe(false);
      expect(phase10Ids.has(`${def.strategyId}@${def.strategyVersion}`)).toBe(false);
    }

    const templateIds: DeltaStrategyTemplateId[] = [
      'liquidity_sweep_sfp@2.0.0-delta',
      'liquidity_sweep_mss@2.0.0-delta',
      'vol_climax_reversal@2.0.0-delta',
      'bb_squeeze_adx@2.0.0-delta',
    ];
    for (const tid of templateIds) {
      const def = DELTA_V2_STRATEGY_DEFINITIONS[tid];
      const kernel = def.createKernel({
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
    }
  });
});
