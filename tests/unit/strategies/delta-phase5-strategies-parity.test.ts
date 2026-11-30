import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DELTA_ALL_RULE_PARAMETER_CONTRACTS,
  DELTA_BUILTIN_PARAMETER_CONTRACTS,
  DELTA_BUILTIN_STRATEGY_DEFINITIONS,
  DELTA_BUILTIN_STRATEGY_IDS,
  DELTA_OFFLINE_STRATEGY_DEFINITIONS,
  DELTA_PHASE4A_STRATEGY_DEFINITIONS,
  DELTA_PHASE4B_STRATEGY_DEFINITIONS,
  DELTA_PHASE5_CUSTOM_RULE_PARAMETER_CONTRACTS,
  DELTA_PHASE5_CUSTOM_STRATEGY_DEFINITIONS,
  DELTA_V2_STRATEGY_DEFINITIONS,
  ONE_MINUTE_MS,
  PHASE10_STRATEGY_DEFINITIONS,
  RESEARCH_STRATEGY_DEFINITIONS,
  StreamingObv,
  StreamingRvol,
  StreamingUtcDayVwap,
  applyDeltaEntryFilters,
  createDeltaOfflineIncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaObv,
  deltaRvol,
  deltaUtcDayVwap,
  evaluateDeltaMemeLiqSnapbackStrategy,
  evaluateDeltaOfflineStrategy,
  evaluateDeltaScalpRsi4BbStrategy,
  isFiniteNumber,
  normalizeDeltaRuleFromContract,
  type DeltaBuiltinStrategyId,
  type DeltaCandle,
  type DeltaEntryFilterMaskPair,
  type DeltaPhase5CustomRuleId,
  type DeltaSignal,
  type DeltaValue,
} from '../../../src/strategies';
import { BASE, PAIR, strategyCandle } from './helpers';

function sortKeysDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      out[k] = sortKeysDeep((v as Record<string, unknown>)[k]);
    }
    return out;
  }
  return v;
}

function sha256JsonExact(v: unknown): string {
  return createHash('sha256').update(JSON.stringify(sortKeysDeep(v)), 'utf8').digest('hex');
}

type Phase5StrategyId = DeltaPhase5CustomRuleId | DeltaBuiltinStrategyId;

const PHASE5_IDS: readonly Phase5StrategyId[] = [
  'scalp_vwap_ema',
  'scalp_rsi4_bb',
  'scalp_vol_burst',
  'scalp_ema_ribbon',
  'meme_liq_snapback',
  'meme_pump_ignition',
  'alt_ema_wave',
  'vol_obv_breakout',
  'vol_vwap_expansion',
  'vol_dryup_breakout',
  ...DELTA_BUILTIN_STRATEGY_IDS,
];

interface Phase5Scenario {
  readonly name: string;
  readonly kind: 'custom' | 'builtin';
  readonly catalogId: Phase5StrategyId;
  readonly sourceRuleType: string;
  readonly timeframeMinutes: number;
  readonly originalParams: Record<string, unknown>;
  readonly effectiveNormalizedParams: Record<string, unknown>;
  readonly rawConditionVerification: string;
  readonly candles: DeltaCandle[];
  readonly bars4h: DeltaCandle[] | null;
  readonly indicators: Record<string, DeltaValue[]>;
  readonly rawCondLong: boolean[];
  readonly rawCondShort: boolean[];
  readonly condLong: boolean[];
  readonly condShort: boolean[];
  readonly signal: DeltaSignal[];
  readonly exitSignal: DeltaSignal[] | null;
  readonly signalTimestamps: number[];
  readonly longCount: number;
  readonly shortCount: number;
  readonly exitLongCount: number;
  readonly exitShortCount: number;
  readonly inputHash: string;
  readonly outputHash: string;
  readonly externalFilterResult: {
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
  } | null;
}

interface Phase5FixtureFile {
  readonly provenance: {
    readonly fixtureSchemaVersion: string;
    readonly generatorVersion: string;
    readonly deltaCommit: string;
    readonly strategiesPySha256: string;
    readonly catalogId: Phase5StrategyId;
    readonly sourceRuleType: string;
  };
  readonly scenarios: Phase5Scenario[];
}

function loadPhase5Fixture(id: Phase5StrategyId): Phase5FixtureFile {
  return JSON.parse(
    readFileSync(join(process.cwd(), 'tests', 'fixtures', 'delta-strategies', `phase5-${id}.json`), 'utf8'),
  ) as Phase5FixtureFile;
}

function assertMandatoryIndicatorSeriesClose(
  label: string,
  actual: readonly (DeltaValue | 1 | -1 | null)[] | undefined,
  expected: readonly DeltaValue[] | undefined,
  absTol = 1e-9,
  relTol = 1e-9,
): void {
  expect(actual, `${label}: TS indicator series missing`).toBeDefined();
  expect(expected, `${label}: Python fixture indicator series missing`).toBeDefined();
  const aArr = actual!;
  const eArr = expected!;
  expect(aArr.length, `${label} length`).toBe(eArr.length);
  for (let i = 0; i < eArr.length; i++) {
    const e = eArr[i] ?? null;
    const a = aArr[i] ?? null;
    if (e === null) {
      expect(a, `${label}[${i}] expected null`).toBeNull();
      continue;
    }
    expect(isFiniteNumber(a as DeltaValue), `${label}[${i}] expected finite`).toBe(true);
    const err = Math.abs((a as number) - e);
    expect(err, `${label}[${i}] err=${err} expected=${e} actual=${a}`).toBeLessThanOrEqual(
      absTol + relTol * Math.abs(e),
    );
  }
}

function getPhase5IndicatorMapping(
  id: Phase5StrategyId,
  params: Record<string, unknown>,
): readonly [tsKey: string, pyKey: string][] {
  switch (id) {
    case 'scalp_vwap_ema':
      return [
        ['emaFast', 'ema9'],
        ['emaSlow', 'ema21'],
        ['emaTrend', 'ema50'],
        ['vwap', 'vwap'],
        ['rsi', 'rsi14'],
        ['adx14', 'adx14'],
        ['volSma20', 'vol_sma20'],
        ...((params['macro_ema'] as number) > 0 ? [['emaMacro', 'ema200'] as [string, string]] : []),
      ];
    case 'scalp_rsi4_bb':
      return [
        ['bbMid', 'bb_mid'],
        ['bbUpper', 'bb_upper'],
        ['bbLower', 'bb_lower'],
        ['bbBandwidth', 'bb_bandwidth'],
        ['rsi', 'rsi14'],
        ['adx14', 'adx14'],
        ...((params['ema_filter'] as number) > 0 ? [['emaFilterSeries', 'ema200'] as [string, string]] : []),
      ];
    case 'scalp_vol_burst':
      return [
        ['dcHigh', 'dc_high'],
        ['dcLow', 'dc_low'],
        ['adx14', 'adx14'],
        ['volSma20', 'vol_sma20'],
        ...((params['ema_filter'] as number) > 0 ? [['emaFilterSeries', 'ema50'] as [string, string]] : []),
      ];
    case 'scalp_ema_ribbon':
      return [
        ['ema1Series', 'ema_fast'],
        ['ema2Series', 'ema_slow'],
        ['ema3Series', 'ema21'],
        ['ema4Series', 'ema55'],
        ['macd', 'macd'],
        ['macdSignal', 'macd_signal'],
        ['macdHist', 'macd_hist'],
        ['rsi14', 'rsi14'],
        ['adx14', 'adx14'],
        ['volSma20', 'vol_sma20'],
        ...((params['macro_ema'] as number) > 0 ? [['emaMacro', 'ema200'] as [string, string]] : []),
      ];
    case 'meme_liq_snapback':
      return [
        ['bbMid', 'bb_mid'],
        ['bbUpper', 'bb_upper'],
        ['bbLower', 'bb_lower'],
        ['bbBandwidth', 'bb_bandwidth'],
        ['dcHigh', 'dc_high'],
        ['dcLow', 'dc_low'],
        ['rsi', 'rsi14'],
        ['adx14', 'adx14'],
        ...((params['ema_filter'] as number) > 0 ? [['emaFilterSeries', 'ema200'] as [string, string]] : []),
      ];
    case 'meme_pump_ignition':
      return [
        ['bbMid', 'bb_mid'],
        ['bbUpper', 'bb_upper'],
        ['bbLower', 'bb_lower'],
        ['bbBandwidth', 'bb_bandwidth'],
        ['dcHigh', 'dc_high'],
        ['dcLow', 'dc_low'],
        ['adx14', 'adx14'],
        ['volSma20', 'vol_sma20'],
        ...((params['ema_filter'] as number) > 0 ? [['emaFilterSeries', 'ema50'] as [string, string]] : []),
      ];
    case 'alt_ema_wave':
      return [
        ['emaFast', 'ema9'],
        ['emaMid', 'ema21'],
        ['emaSlow', 'ema50'],
        ['vwap', 'vwap'],
        ['rsi14', 'rsi14'],
        ['adx14', 'adx14'],
        ['volSma20', 'vol_sma20'],
      ];
    case 'vol_obv_breakout':
      return [
        ['obv', 'obv'],
        ['obvEma', 'obv_ema'],
        ['rvol', 'rvol'],
        ['adx14', 'adx14'],
        ...((params['ema_filter'] as number) > 0 ? [['emaFilterSeries', 'ema50'] as [string, string]] : []),
        ...((params['dc_period'] as number) > 0
          ? [
              ['dcHigh', 'dc_high'] as [string, string],
              ['dcLow', 'dc_low'] as [string, string],
            ]
          : []),
      ];
    case 'vol_vwap_expansion':
      return [
        ['vwap', 'vwap'],
        ['emaSeries', 'ema21'],
        ['rvol', 'rvol'],
        ['adx14', 'adx14'],
        ...((params['dc_period'] as number) > 0
          ? [
              ['dcHigh', 'dc_high'] as [string, string],
              ['dcLow', 'dc_low'] as [string, string],
            ]
          : []),
      ];
    case 'vol_dryup_breakout':
      return [
        ['dcHigh', 'dc_high'],
        ['dcLow', 'dc_low'],
        ['volSma20', 'vol_sma20'],
        ['rvol', 'rvol'],
        ['adx14', 'adx14'],
        ...((params['ema_filter'] as number) > 0 ? [['emaFilterSeries', 'ema50'] as [string, string]] : []),
      ];
    case 'supertrend_ema_rsi':
      return [
        ['ema21', 'ema21'],
        ['ema200', 'ema200'],
        ['rsi14', 'rsi14'],
        ['adx14', 'adx14'],
        ['supertrend', 'supertrend'],
        ['stDirection', 'st_direction'],
        ['stUpper', 'st_upper'],
        ['stLower', 'st_lower'],
      ];
    case 'bollinger_volume_breakout':
      return [
        ['bbMid', 'bb_mid'],
        ['bbUpper', 'bb_upper'],
        ['bbLower', 'bb_lower'],
        ['bbBandwidth', 'bb_bandwidth'],
        ['ema50', 'ema50'],
        ['volSma20', 'vol_sma20'],
      ];
    case 'vwap_ema_pullback':
      return [
        ['vwap', 'vwap'],
        ['ema9', 'ema9'],
        ['ema21', 'ema21'],
        ['ema50', 'ema50'],
        ['rsi14', 'rsi14'],
      ];
    case 'donchian_atr_breakout':
      return [
        ['dcHigh', 'dc_high'],
        ['dcLow', 'dc_low'],
        ['ema200', 'ema200'],
        ['adx14', 'adx14'],
        ['atr14', 'atr14'],
        ['volSma20', 'vol_sma20'],
      ];
    case 'ema_macd_trend':
      return [
        ['ema21', 'ema21'],
        ['ema55', 'ema55'],
        ['ema200', 'ema200'],
        ['rsi14', 'rsi14'],
        ['macd', 'macd'],
        ['macdSignal', 'macd_signal'],
        ['macdHist', 'macd_hist'],
      ];
    case 'keltner_squeeze_momentum':
      return [
        ['bbMid', 'bb_mid'],
        ['bbUpper', 'bb_upper'],
        ['bbLower', 'bb_lower'],
        ['bbBandwidth', 'bb_bandwidth'],
        ['kcMid', 'kc_mid'],
        ['kcUpper', 'kc_upper'],
        ['kcLower', 'kc_lower'],
        ['ema100', 'ema100'],
        ['rsi14', 'rsi14'],
        ['adx14', 'adx14'],
      ];
    case 'supertrend_donchian_trend':
      return [
        ['supertrend', 'supertrend'],
        ['stDirection', 'st_direction'],
        ['stUpper', 'st_upper'],
        ['stLower', 'st_lower'],
        ['dcHigh', 'dc_high'],
        ['dcLow', 'dc_low'],
        ['ema100', 'ema100'],
      ];
  }
}

describe('Delta Phase 5 Streaming Primitives & 17 Strategy Parity', () => {
  it('matches StreamingUtcDayVwap, StreamingObv, and StreamingRvol to batch implementations', () => {
    const startMs = Date.UTC(2024, 0, 1, 20, 0, 0);
    const candles: DeltaCandle[] = [];
    for (let i = 0; i < 64; i++) {
      const openTimeMs = startMs + i * 15 * ONE_MINUTE_MS;
      const close = i === 12 ? candles[i - 1]!.close : 100 + Math.sin(i / 4) * 5 + i * 0.2;
      const vol = i >= 16 && i <= 18 ? 0 : 120 + (i % 7) * 35;
      candles.push({
        openTimeMs,
        closeTimeMs: openTimeMs + 15 * ONE_MINUTE_MS,
        open: close - 0.3,
        high: close + 0.8,
        low: close - 0.9,
        close,
        volume: vol,
      });
    }

    const batchVwap = deltaUtcDayVwap(candles);
    const vwapStream = new StreamingUtcDayVwap();
    const streamVwap = candles.map((c) => vwapStream.update(c));
    assertMandatoryIndicatorSeriesClose('StreamingUtcDayVwap', streamVwap, batchVwap, 1e-12, 1e-12);

    const batchObv = deltaObv(candles, 12);
    const obvStream = new StreamingObv(12);
    const streamObv: DeltaValue[] = [];
    const streamObvEma: DeltaValue[] = [];
    for (const c of candles) {
      const pt = obvStream.update(c);
      streamObv.push(pt.obv);
      streamObvEma.push(pt.obvEma);
    }
    assertMandatoryIndicatorSeriesClose('StreamingObv.obv', streamObv, batchObv.obv, 1e-12, 1e-12);
    assertMandatoryIndicatorSeriesClose('StreamingObv.obvEma', streamObvEma, batchObv.obvEma, 1e-12, 1e-12);

    const batchRvol = deltaRvol(candles, 10);
    const rvolStream = new StreamingRvol(10);
    const streamRvol = candles.map((c) => rvolStream.update(c.volume));
    assertMandatoryIndicatorSeriesClose('StreamingRvol', streamRvol, batchRvol, 1e-12, 1e-12);

    // Zero-SMA protection
    const zeroRvol = new StreamingRvol(3);
    expect(zeroRvol.update(0)).toBeNull();
    expect(zeroRvol.update(0)).toBeNull();
    expect(zeroRvol.update(0)).toBeNull();
  });

  for (const id of PHASE5_IDS) {
    const fixture = loadPhase5Fixture(id);

    it(`matches pinned Python parity across batch, indicators, filters, incremental, and chunks for ${id}`, () => {
      expect(fixture.provenance.fixtureSchemaVersion).toBe('DELTA_PHASE5_STRATEGY_PARITY_V1');
      expect(fixture.provenance.strategiesPySha256).toBe(
        '98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775',
      );
      expect(fixture.provenance.catalogId).toBe(id);

      let totalLong = 0;
      let totalShort = 0;
      let totalExitLong = 0;
      let totalExitShort = 0;

      for (const sc of fixture.scenarios) {
        expect(sc.inputHash).toMatch(/^[0-9a-f]{64}$/);
        expect(sc.outputHash).toMatch(/^[0-9a-f]{64}$/);

        const validated4h =
          sc.bars4h !== null
            ? createValidatedClosed4hMacroSource(sc.bars4h, {
                sourceId: `phase5_${id}_${sc.name}_4h`,
                gapPolicy: 'ALLOW_GAPS',
              })
            : undefined;

        const batch = evaluateDeltaOfflineStrategy(id, sc.candles, sc.originalParams, {
          timeframeMinutes: sc.timeframeMinutes,
          ...(validated4h !== undefined ? { bars4h: validated4h.bars4h } : {}),
          gapPolicy: 'ALLOW_GAPS',
        });

        expect(batch.parameters).toEqual(sc.effectiveNormalizedParams);
        expect(batch.rawCondLong).toEqual(sc.rawCondLong);
        expect(batch.rawCondShort).toEqual(sc.rawCondShort);
        expect(batch.condLong).toEqual(sc.condLong);
        expect(batch.condShort).toEqual(sc.condShort);
        expect(batch.signal).toEqual(sc.signal);

        if (id === 'supertrend_donchian_trend') {
          expect(batch.exitSignal).toEqual(sc.exitSignal);
          for (let i = 0; i < sc.candles.length; i++) {
            const ex = sc.exitSignal![i]!;
            const ev = batch.events[i]!;
            expect(ev.requestsPositionExit).toBe(ex !== 0);
            expect(ev.exitEvent).toBe(ex === 1 ? 'EXIT_LONG_EVENT' : ex === -1 ? 'EXIT_SHORT_EVENT' : 'NONE');
          }
        } else {
          expect(batch.exitSignal).toBeUndefined();
        }

        const outHash = sha256JsonExact({
          rawCondLong: batch.rawCondLong,
          rawCondShort: batch.rawCondShort,
          condLong: batch.condLong,
          condShort: batch.condShort,
          signal: batch.signal,
          exitSignal: batch.exitSignal ?? null,
          externalFilterResult: sc.externalFilterResult,
        });
        expect(outHash).toBe(sc.outputHash);

        if (Object.keys(sc.indicators).length > 0) {
          for (const [tsKey, pyKey] of getPhase5IndicatorMapping(id, sc.effectiveNormalizedParams)) {
            assertMandatoryIndicatorSeriesClose(
              `${id}.${sc.name}.${tsKey}`,
              batch.indicators[tsKey] as readonly (DeltaValue | 1 | -1 | null)[] | undefined,
              sc.indicators[pyKey],
            );
          }
        }

        if (sc.externalFilterResult) {
          const ext = applyDeltaEntryFilters(
            batch.condLong,
            batch.condShort,
            sc.externalFilterResult.masks,
            sc.externalFilterResult.countMask,
          );
          expect(ext.signal).toEqual(sc.externalFilterResult.signal);
          expect(ext.stats.rawTransitions).toBe(sc.externalFilterResult.stats.raw_transitions);
          expect(ext.stats.entriesFired).toBe(sc.externalFilterResult.stats.entries_fired);
          expect(ext.stats.rawTransitionsPassed).toBe(sc.externalFilterResult.stats.raw_transitions_passed);
          expect(ext.stats.entriesFiredNotAtRawTransition).toBe(
            sc.externalFilterResult.stats.entries_fired_not_at_raw_transition,
          );
        }

        // Incremental candle-by-candle + 17-candle chunk parity
        const incSingle = createDeltaOfflineIncrementalEvaluator(id, sc.originalParams, sc.timeframeMinutes, {
          gapPolicy: 'ALLOW_GAPS',
          macroGapPolicy: 'ALLOW_GAPS',
          ...(validated4h !== undefined ? { externalMacroSource: validated4h } : {}),
        });
        const incChunk = createDeltaOfflineIncrementalEvaluator(id, sc.originalParams, sc.timeframeMinutes, {
          gapPolicy: 'ALLOW_GAPS',
          macroGapPolicy: 'ALLOW_GAPS',
          ...(validated4h !== undefined ? { externalMacroSource: validated4h } : {}),
        });

        const singleResults = sc.candles.map((c) => incSingle.pushCandle(c, validated4h));
        const chunkResults = [];
        for (let idx = 0; idx < sc.candles.length; idx += 17) {
          chunkResults.push(...incChunk.pushChunk(sc.candles.slice(idx, idx + 17), validated4h));
        }

        expect(singleResults).toEqual(chunkResults);
        expect(singleResults.map((r) => r.rawCondLong)).toEqual(sc.rawCondLong);
        expect(singleResults.map((r) => r.rawCondShort)).toEqual(sc.rawCondShort);
        expect(singleResults.map((r) => r.condLong)).toEqual(sc.condLong);
        expect(singleResults.map((r) => r.condShort)).toEqual(sc.condShort);
        expect(singleResults.map((r) => r.signal)).toEqual(sc.signal);
        if (id === 'supertrend_donchian_trend') {
          expect(singleResults.map((r) => r.exitSignal ?? 0)).toEqual(sc.exitSignal);
          expect(singleResults.map((r) => r.requestsPositionExit)).toEqual(sc.exitSignal!.map((e) => e !== 0));
        }

        totalLong += sc.longCount;
        totalShort += sc.shortCount;
        totalExitLong += sc.exitLongCount;
        totalExitShort += sc.exitShortCount;
      }

      expect(totalLong).toBeGreaterThan(0);
      expect(totalShort).toBeGreaterThan(0);
      if (id === 'supertrend_donchian_trend') {
        expect(totalExitLong).toBeGreaterThan(0);
        expect(totalExitShort).toBeGreaterThan(0);
      }
    });
  }

  it('enforces PYTHON_SOURCE clamping vs PUBLIC_CATALOG strict contracts across Phase 5 rules and built-ins', () => {
    // 3-EMA / 4-EMA chain clamping vs strict error
    const clampedVwap = normalizeDeltaRuleFromContract('scalp_vwap_ema', {
      fast_ema: 20,
      slow_ema: 10,
      trend_ema: 15,
    });
    expect(clampedVwap['slow_ema']).toBe(21);
    expect(clampedVwap['trend_ema']).toBe(22);
    expect(() =>
      normalizeDeltaRuleFromContract('scalp_vwap_ema', { fast_ema: 20, slow_ema: 10, trend_ema: 50 }, 'PUBLIC_CATALOG'),
    ).toThrow(/PUBLIC_CATALOG_PARAM_RELATION/);

    const clampedRibbon = normalizeDeltaRuleFromContract('scalp_ema_ribbon', {
      ema1: 15,
      ema2: 10,
      ema3: 10,
      ema4: 10,
    });
    expect([clampedRibbon['ema1'], clampedRibbon['ema2'], clampedRibbon['ema3'], clampedRibbon['ema4']]).toEqual([
      15, 16, 17, 18,
    ]);
    expect(() =>
      normalizeDeltaRuleFromContract('scalp_ema_ribbon', { ema1: 15, ema2: 10 }, 'PUBLIC_CATALOG'),
    ).toThrow(/PUBLIC_CATALOG_PARAM_RELATION/);

    const clampedWave = normalizeDeltaRuleFromContract('alt_ema_wave', {
      fast_ema: 12,
      mid_ema: 8,
      slow_ema: 9,
    });
    expect([clampedWave['fast_ema'], clampedWave['mid_ema'], clampedWave['slow_ema']]).toEqual([12, 13, 14]);

    // vol_obv_breakout rejects dc_period 1-2 due to min_periods=3
    expect(() => normalizeDeltaRuleFromContract('vol_obv_breakout', { dc_period: 2 }, 'PYTHON_SOURCE')).toThrow();
    expect(() => normalizeDeltaRuleFromContract('vol_obv_breakout', { dc_period: 1 }, 'PUBLIC_CATALOG')).toThrow();
    expect(normalizeDeltaRuleFromContract('vol_obv_breakout', { dc_period: 0 }, 'PUBLIC_CATALOG')['dc_period']).toBe(0);

    // Built-ins accept empty/default params and reject unknown parameters
    for (const bid of DELTA_BUILTIN_STRATEGY_IDS) {
      expect(normalizeDeltaRuleFromContract(bid, {}, 'PUBLIC_CATALOG')).toEqual({});
      expect(() => normalizeDeltaRuleFromContract(bid, { unknown_param: 1 }, 'PUBLIC_CATALOG')).toThrow();
    }
  });

  it('enforces closed 4h EMA100 regime distinction on scalp_rsi4_bb & meme_liq_snapback and fail-closed custody', () => {
    const snapFixture = loadPhase5Fixture('scalp_rsi4_bb');
    const sc = snapFixture.scenarios[0]!;

    // 45m does not divide 240m -> must reject without true closed 4h bars
    const bars45 = sc.candles.slice(0, 60).map((c, idx) => ({
      ...c,
      openTimeMs: BASE + idx * 45 * ONE_MINUTE_MS,
      closeTimeMs: BASE + (idx + 1) * 45 * ONE_MINUTE_MS,
    }));
    expect(() =>
      evaluateDeltaScalpRsi4BbStrategy(bars45, { use_4h_trend: true }, { timeframeMinutes: 45 }),
    ).toThrow(/true closed 4h candles/i);

    // 15m with short derived 4h span (< 100 4h bars) fails closed with all-false signals
    const shortRes = evaluateDeltaScalpRsi4BbStrategy(sc.candles, { use_4h_trend: true }, { timeframeMinutes: 15 });
    expect(shortRes.signal.every((s) => s === 0)).toBe(true);

    // Construct 4h bars where EMA50 < EMA200 (allow_long_200 = false) while recent rally puts close4h > EMA100 (allow_long_100 = true)
    const step4h = 240 * ONE_MINUTE_MS;
    const lastCloseMs = sc.candles[sc.candles.length - 1]!.closeTimeMs;
    const end4hOpen = Math.floor(lastCloseMs / step4h) * step4h + step4h;
    const start4h = end4hOpen - 260 * step4h;
    const bars4h: DeltaCandle[] = [];
    let px = 1000;
    for (let i = 0; i < 260; i++) {
      // 200-bar slow downtrend keeps ema50 < ema200, followed by 60-bar sharp rally putting close > ema100!
      const delta = i < 200 ? -3.0 : 5.5;
      const o = px;
      const c = Math.max(10, px + delta);
      bars4h.push({
        openTimeMs: start4h + i * step4h,
        closeTimeMs: start4h + (i + 1) * step4h,
        open: o,
        high: Math.max(o, c) + 1,
        low: Math.min(o, c) - 1,
        close: c,
        volume: 1000,
      });
      px = c;
    }

    const r1 = evaluateDeltaScalpRsi4BbStrategy(
      sc.candles,
      { use_4h_trend: true },
      { timeframeMinutes: 15, bars4h, gapPolicy: 'ALLOW_GAPS', macroGapPolicy: 'ALLOW_GAPS' },
    );
    const r2 = evaluateDeltaMemeLiqSnapbackStrategy(
      sc.candles,
      { use_4h_trend: true },
      { timeframeMinutes: 15, bars4h, gapPolicy: 'ALLOW_GAPS', macroGapPolicy: 'ALLOW_GAPS' },
    );
    expect(r1.signal.some((s) => s === 1)).toBe(true);
    expect(r2.signal.some((s) => s === 1)).toBe(true);
  });

  it('forwards supertrend_donchian_trend exitEvent and requestsPositionExit through DeltaV2StrategyKernel', () => {
    const fx = loadPhase5Fixture('supertrend_donchian_trend');
    const sc = fx.scenarios[0]!;
    const def = DELTA_BUILTIN_STRATEGY_DEFINITIONS.supertrend_donchian_trend;
    const kernel = def.createKernel({
      pair: PAIR,
      parameters: { timeframeMinutes: sc.timeframeMinutes },
      indicatorBootstrapIdentity: [],
    });

    const events = [];
    for (let i = 0; i < sc.candles.length; i++) {
      const c = sc.candles[i]!;
      const outcome = kernel.evaluate({
        pair: PAIR,
        evaluationTimeMs: c.closeTimeMs,
        triggerClosedCandle: Object.freeze({
          pair: PAIR,
          timeframeMinutes: sc.timeframeMinutes,
          openTimeMs: c.openTimeMs,
          closeTimeExclusiveMs: c.closeTimeMs,
          open: String(c.open),
          high: String(c.high),
          low: String(c.low),
          close: String(c.close),
          volume: String(c.volume),
          quoteVolume: null,
        }),
        latestClosedCandleByTimeframe: new Map(),
        candlesClosedAtThisTimestamp: [
          Object.freeze({
            pair: PAIR,
            timeframeMinutes: sc.timeframeMinutes,
            openTimeMs: c.openTimeMs,
            closeTimeExclusiveMs: c.closeTimeMs,
            open: String(c.open),
            high: String(c.high),
            low: String(c.low),
            close: String(c.close),
            volume: String(c.volume),
            quoteVolume: null,
          }),
        ],
        latestIndicatorPointByAlias: new Map(),
      } as never);
      const ev = (kernel as unknown as { getLastEvent(): { exitEvent: string; requestsPositionExit: boolean; exitSignal?: DeltaSignal } }).getLastEvent();
      events.push(ev);
      if (sc.signal[i] === 0) {
        expect(outcome.status).toBe('WARMING');
        expect(outcome.targetExposure).toBeNull();
      } else {
        expect(outcome.status).toBe('READY');
        expect(outcome.targetExposure).toBe(sc.signal[i] === 1 ? 'LONG' : 'SHORT');
      }
      expect(ev.exitSignal ?? 0).toBe(sc.exitSignal![i]);
      expect(ev.requestsPositionExit).toBe(sc.exitSignal![i] !== 0);
      expect(ev.exitEvent).toBe(
        sc.exitSignal![i] === 1 ? 'EXIT_LONG_EVENT' : sc.exitSignal![i] === -1 ? 'EXIT_SHORT_EVENT' : 'NONE',
      );
    }
    expect(events.some((e) => e.exitEvent === 'EXIT_LONG_EVENT' && e.requestsPositionExit)).toBe(true);
    expect(events.some((e) => e.exitEvent === 'EXIT_SHORT_EVENT' && e.requestsPositionExit)).toBe(true);
  });

  it('keeps all 17 Phase 5 strategies isolated offline with 36 total offline definitions', () => {
    const activeIds = new Set(RESEARCH_STRATEGY_DEFINITIONS.map((d) => d.strategyId));
    const phase10Ids = new Set(PHASE10_STRATEGY_DEFINITIONS.map((d) => d.strategyId));

    expect(PHASE10_STRATEGY_DEFINITIONS).toHaveLength(4);
    expect(RESEARCH_STRATEGY_DEFINITIONS).toHaveLength(10);
    expect(Object.keys(DELTA_V2_STRATEGY_DEFINITIONS)).toHaveLength(4);
    expect(Object.keys(DELTA_PHASE4A_STRATEGY_DEFINITIONS)).toHaveLength(7);
    expect(Object.keys(DELTA_PHASE4B_STRATEGY_DEFINITIONS)).toHaveLength(8);
    expect(Object.keys(DELTA_PHASE5_CUSTOM_STRATEGY_DEFINITIONS)).toHaveLength(10);
    expect(Object.keys(DELTA_BUILTIN_STRATEGY_DEFINITIONS)).toHaveLength(7);
    expect(Object.keys(DELTA_OFFLINE_STRATEGY_DEFINITIONS)).toHaveLength(36);
    expect(Object.keys(DELTA_PHASE5_CUSTOM_RULE_PARAMETER_CONTRACTS)).toHaveLength(10);
    expect(Object.keys(DELTA_BUILTIN_PARAMETER_CONTRACTS)).toHaveLength(7);
    expect(Object.keys(DELTA_ALL_RULE_PARAMETER_CONTRACTS)).toHaveLength(36);

    for (const def of [
      ...Object.values(DELTA_PHASE5_CUSTOM_STRATEGY_DEFINITIONS),
      ...Object.values(DELTA_BUILTIN_STRATEGY_DEFINITIONS),
    ]) {
      expect(activeIds.has(def.strategyId)).toBe(false);
      expect(phase10Ids.has(def.strategyId)).toBe(false);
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
  });
});
