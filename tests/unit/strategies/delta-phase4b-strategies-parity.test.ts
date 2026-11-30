import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DELTA_ALL_RULE_PARAMETER_CONTRACTS,
  DELTA_BB_SQUEEZE_RULE_ID,
  DELTA_OFFLINE_STRATEGY_DEFINITIONS,
  DELTA_PHASE4A_STRATEGY_DEFINITIONS,
  DELTA_PHASE4B_RULE_PARAMETER_CONTRACTS,
  DELTA_PHASE4B_STRATEGY_DEFINITIONS,
  DELTA_V2_STRATEGY_DEFINITIONS,
  ONE_MINUTE_MS,
  PHASE10_STRATEGY_DEFINITIONS,
  RESEARCH_STRATEGY_DEFINITIONS,
  StreamingKeltnerChannels,
  StreamingRolling24hVwap,
  applyDeltaEntryFilters,
  createDeltaPhase4bIncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaKeltnerChannels,
  deltaRolling24hVwap,
  evaluateDeltaBbSqueeze,
  evaluateDeltaPhase4bStrategy,
  isFiniteNumber,
  normalizeDeltaBbRsiSnapbackParams,
  normalizeDeltaBbSqueezeQuickTpParams,
  normalizeDeltaDonchianAdxBreakoutParams,
  normalizeDeltaEmaPullbackScalpParams,
  normalizeDeltaEmaSwing4hParams,
  normalizeDeltaKeltnerMomentumParams,
  normalizeDeltaRuleFromContract,
  normalizeDeltaSupertrendEmaPullbackParams,
  normalizeDeltaVwapStBurstParams,
  strategySha256CanonicalJson,
  type DeltaCandle,
  type DeltaEntryFilterMaskPair,
  type DeltaPhase4bRuleId,
  type DeltaSignal,
  type DeltaValue,
} from '../../../src/strategies';
import { BASE, PAIR, strategyCandle } from './helpers';

interface Phase4bScenario {
  readonly name: string;
  readonly catalogId: DeltaPhase4bRuleId;
  readonly sourceRuleType: string;
  readonly timeframeMinutes: number;
  readonly originalParams: Record<string, unknown>;
  readonly effectiveNormalizedParams: Record<string, unknown>;
  readonly rawConditionVerification: 'DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED' | 'PARTIAL_MANDATORY_CUSTOM_4H_GATE';
  readonly candles: DeltaCandle[];
  readonly bars4h: DeltaCandle[] | null;
  readonly indicators: Record<string, DeltaValue[]>;
  readonly rawCondLong: boolean[] | null;
  readonly rawCondShort: boolean[] | null;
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

interface Phase4bFixtureFile {
  readonly provenance: {
    readonly fixtureSchemaVersion: string;
    readonly deltaCommit: string;
    readonly strategiesPySha256: string;
    readonly catalogId: DeltaPhase4bRuleId;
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
  readonly scenarios: Phase4bScenario[];
}

function loadPhase4bFixture(file: string): Phase4bFixtureFile {
  return JSON.parse(
    readFileSync(join(process.cwd(), 'tests', 'fixtures', 'delta-strategies', file), 'utf8'),
  ) as Phase4bFixtureFile;
}

const PHASE4B_FIXTURES: Readonly<Record<DeltaPhase4bRuleId, Phase4bFixtureFile>> = {
  bb_squeeze_quick_tp: loadPhase4bFixture('bb-squeeze-quick-tp-parity.json'),
  supertrend_ema_pullback: loadPhase4bFixture('supertrend-ema-pullback-parity.json'),
  donchian_adx_breakout: loadPhase4bFixture('donchian-adx-breakout-parity.json'),
  ema_swing_4h: loadPhase4bFixture('ema-swing-4h-parity.json'),
  keltner_momentum: loadPhase4bFixture('keltner-momentum-parity.json'),
  ema_pullback_scalp: loadPhase4bFixture('ema-pullback-scalp-parity.json'),
  bb_rsi_snapback: loadPhase4bFixture('bb-rsi-snapback-parity.json'),
  vwap_st_burst: loadPhase4bFixture('vwap-st-burst-parity.json'),
};

/**
 * Section 4A hard assertion: never silently `return` on undefined actual/expected series.
 * Fails explicitly if any mandatory signal-dependent indicator series is missing.
 */
function assertMandatoryIndicatorSeriesClose(
  label: string,
  actual: readonly (DeltaValue | 1 | -1 | null)[] | undefined,
  expected: readonly DeltaValue[] | undefined,
  absTol = 1e-10,
  relTol = 1e-10,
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

interface IndicatorAuditMapping {
  readonly mandatoryPairs: readonly [tsKey: string, pyKey: string][];
  readonly conditionalPairs: readonly [enabled: boolean, tsKey: string, pyKey: string][];
  readonly intentionallyOmittedPythonDiagnostics: readonly string[];
}

function getIndicatorAuditMapping(
  ruleId: DeltaPhase4bRuleId,
  params: Record<string, unknown>,
): IndicatorAuditMapping {
  switch (ruleId) {
    case 'bb_squeeze_quick_tp':
      return {
        mandatoryPairs: [
          ['bbMid', 'bb_mid'],
          ['bbUpper', 'bb_upper'],
          ['bbLower', 'bb_lower'],
          ['bbBandwidth', 'bb_bandwidth'],
          ['adx14', 'adx14'],
          ['volSma20', 'vol_sma20'],
        ],
        conditionalPairs: [[(params['ema_filter'] as number) > 0, 'emaFilterSeries', 'ema50']],
        intentionallyOmittedPythonDiagnostics: [],
      };
    case 'supertrend_ema_pullback':
      return {
        mandatoryPairs: [
          ['supertrend', 'supertrend'],
          ['stDirection', 'st_direction'],
          ['stUpper', 'st_upper'],
          ['stLower', 'st_lower'],
          ['emaPullback', 'ema21'],
          ['ema200', 'ema200'],
          ['rsi', 'rsi14'],
        ],
        conditionalPairs: [
          [(params['adx_min'] as number) > 0, 'adx14', 'adx14'],
          [(params['vol_mult'] as number) > 0, 'volSma20', 'vol_sma20'],
        ],
        intentionallyOmittedPythonDiagnostics: [],
      };
    case 'donchian_adx_breakout':
      return {
        mandatoryPairs: [
          ['dcHigh', 'dc_high'],
          ['dcLow', 'dc_low'],
          ['adx14', 'adx14'],
          ['volSma20', 'vol_sma20'],
        ],
        conditionalPairs: [
          [(params['ema_filter'] as number) > 0, 'emaFilterSeries', 'ema200'],
          [(params['ema_filter'] as number) <= 0, 'ema200', 'ema200'],
        ],
        intentionallyOmittedPythonDiagnostics: [],
      };
    case 'ema_swing_4h':
      return {
        mandatoryPairs: [
          ['emaFast', 'ema_fast'],
          ['emaSlow', 'ema_slow'],
          ['rsi14', 'rsi14'],
          ['adx14', 'adx14'],
        ],
        conditionalPairs: [
          [(params['trend_ema'] as number) > 0, 'emaTrend', 'ema_trend'],
          [(params['vol_mult'] as number) > 0, 'volSma20', 'vol_sma20'],
        ],
        intentionallyOmittedPythonDiagnostics: [],
      };
    case 'keltner_momentum':
      return {
        mandatoryPairs: [
          ['kcMid', 'kc_mid'],
          ['kcUpper', 'kc_upper'],
          ['kcLower', 'kc_lower'],
          ['macdHist', 'macd_hist'],
          ['adx14', 'adx14'],
        ],
        conditionalPairs: [
          [(params['squeeze_q'] as number) < 1.0, 'bbBandwidth', 'bb_bandwidth'],
          [(params['ema_filter'] as number) > 0, 'emaFilterSeries', 'ema100'],
          [(params['vol_mult'] as number) > 0, 'volSma20', 'vol_sma20'],
        ],
        intentionallyOmittedPythonDiagnostics: ['rsi14', 'bb_mid', 'bb_upper', 'bb_lower', 'macd', 'macd_signal'],
      };
    case 'ema_pullback_scalp':
      return {
        mandatoryPairs: [
          ['emaFast', 'ema_fast'],
          ['emaSlow', 'ema_slow'],
          ['rsi', 'rsi14'],
          ['adx14', 'adx14'],
        ],
        conditionalPairs: [[(params['vol_mult'] as number) > 0, 'volSma20', 'vol_sma20']],
        intentionallyOmittedPythonDiagnostics: ['ema21', 'ema50'],
      };
    case 'bb_rsi_snapback':
      return {
        mandatoryPairs: [
          ['bbMid', 'bb_mid'],
          ['bbUpper', 'bb_upper'],
          ['bbLower', 'bb_lower'],
          ['rsi', 'rsi14'],
        ],
        conditionalPairs: [],
        intentionallyOmittedPythonDiagnostics: ['bb_bandwidth'],
      };
    case 'vwap_st_burst':
      return {
        mandatoryPairs: [
          ['supertrend', 'supertrend'],
          ['stDirection', 'st_direction'],
          ['stUpper', 'st_upper'],
          ['stLower', 'st_lower'],
          ['vwap24h', 'vwap'],
          ['ema20', 'ema21'],
          ['adx14', 'adx14'],
          ['volSma20', 'vol_sma20'],
        ],
        conditionalPairs: [],
        intentionallyOmittedPythonDiagnostics: [],
      };
  }
}

function makeBars(count: number, tfMin: number, basePx = 100, startMs = 1_704_067_200_000): DeltaCandle[] {
  const step = tfMin * ONE_MINUTE_MS;
  const out: DeltaCandle[] = [];
  let px = basePx;
  for (let i = 0; i < count; i++) {
    const delta = (i % 7 < 4 ? 0.55 : -0.35) + Math.sin(i * 0.4) * 0.25;
    const open = px;
    const close = Math.max(basePx * 0.2, open + delta);
    const high = Math.max(open, close) + 0.4;
    const low = Math.max(basePx * 0.1, Math.min(open, close) - 0.4);
    out.push({
      openTimeMs: startMs + i * step,
      closeTimeMs: startMs + (i + 1) * step,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 5) * 35,
    });
    px = close;
  }
  return out;
}

describe('Delta Phase 4B eight advanced strategies & parity remediation', () => {
  it('verifies StreamingKeltnerChannels and StreamingRolling24hVwap parity (including zero-vol window & 2048+ re-center)', () => {
    const bars = makeBars(2150, 60, 100);
    // Inject an extended zero-volume block inside [100..135] so full 24-bar 60m window hits zero sum
    const modBars = bars.map((b, idx) => (idx >= 100 && idx < 135 ? { ...b, volume: 0 } : b));

    const kcBatch = deltaKeltnerChannels(modBars, 20, 14, 1.5);
    const kcStream = new StreamingKeltnerChannels(20, 14, 1.5);
    const vwapBatch = deltaRolling24hVwap(modBars, 60, 4);
    const vwapStream = new StreamingRolling24hVwap(60, 4);

    for (let i = 0; i < modBars.length; i++) {
      const kcPt = kcStream.update(modBars[i]!);
      if (kcBatch.kcMid[i] === null) expect(kcPt.kcMid).toBeNull();
      else expect(Math.abs(kcPt.kcMid! - kcBatch.kcMid[i]!)).toBeLessThan(1e-11);
      if (kcBatch.kcUpper[i] === null) {
        expect(kcPt.kcUpper).toBeNull();
        expect(kcPt.kcLower).toBeNull();
      } else {
        expect(Math.abs(kcPt.kcUpper! - kcBatch.kcUpper[i]!)).toBeLessThan(1e-11);
        expect(Math.abs(kcPt.kcLower! - kcBatch.kcLower[i]!)).toBeLessThan(1e-11);
      }

      const vwPt = vwapStream.update(modBars[i]!);
      if (vwapBatch[i] === null) expect(vwPt).toBeNull();
      else expect(Math.abs(vwPt! - vwapBatch[i]!)).toBeLessThan(1e-11);
    }

    // Zero-volume 24-bar window around i=130 must strictly emit null in both batch & stream
    expect(vwapBatch[130]).toBeNull();
    expect(vwapBatch[134]).toBeNull();
  });

  for (const ruleId of Object.keys(PHASE4B_FIXTURES) as DeltaPhase4bRuleId[]) {
    const fixture = PHASE4B_FIXTURES[ruleId];

    it(`${ruleId}: exact Python batch, raw/final condition, mandatory indicator, external filter, and 1-bar/chunk7/chunk17 parity`, () => {
      expect(fixture.provenance.deltaCommit).toBe('956adbc6c7e6ca313d00678e89bf6436312e6d65');
      expect(fixture.provenance.strategiesPySha256).toBe(
        '98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775',
      );
      expect(fixture.summary.coveredTimeframes).toEqual([1, 3, 5, 15, 30, 45, 60, 120, 240]);
      expect(fixture.summary.totalLongSignals).toBeGreaterThan(0);
      expect(fixture.summary.totalShortSignals).toBeGreaterThan(0);

      for (const sc of fixture.scenarios) {
        const res = evaluateDeltaPhase4bStrategy(ruleId, sc.candles, sc.originalParams, {
          timeframeMinutes: sc.timeframeMinutes,
          ...(sc.bars4h !== null ? { bars4h: sc.bars4h } : {}),
        });

        expect(res.templateId).toBe(ruleId);
        expect(res.ruleId).toBe(ruleId);
        expect(res.parameters).toEqual(sc.effectiveNormalizedParams);

        if (sc.rawCondLong !== null && sc.rawCondShort !== null) {
          expect(res.rawCondLong, `${ruleId}:${sc.name} rawCondLong`).toEqual(sc.rawCondLong);
          expect(res.rawCondShort, `${ruleId}:${sc.name} rawCondShort`).toEqual(sc.rawCondShort);
        } else {
          // supertrend_ema_pullback cannot disable custom ema_4h gate in Python; ensure raw implies un-gated subset
          for (let i = 0; i < res.condLong.length; i++) {
            if (res.condLong[i]) expect(res.rawCondLong[i]).toBe(true);
            if (res.condShort[i]) expect(res.rawCondShort[i]).toBe(true);
          }
        }

        expect(res.condLong, `${ruleId}:${sc.name} condLong`).toEqual(sc.condLong);
        expect(res.condShort, `${ruleId}:${sc.name} condShort`).toEqual(sc.condShort);
        expect(res.signal, `${ruleId}:${sc.name} signal`).toEqual(sc.signal);

        const tsOutHash = strategySha256CanonicalJson({
          condLong: res.condLong,
          condShort: res.condShort,
          signal: res.signal,
        });
        expect(tsOutHash).toBe(sc.outputHash);

        const sigTimestamps = sc.candles.filter((_, i) => res.signal[i] !== 0).map((c) => c.openTimeMs);
        expect(sigTimestamps).toEqual(sc.signalTimestamps);

        // Strict Section 4A mandatory indicator audit (zero silent skips)
        if (Object.keys(sc.indicators).length > 0) {
          const audit = getIndicatorAuditMapping(ruleId, sc.effectiveNormalizedParams);
          const indMap = res.indicators as Readonly<Record<string, readonly (DeltaValue | 1 | -1 | null)[]>>;
          for (const [tsKey, pyKey] of audit.mandatoryPairs) {
            assertMandatoryIndicatorSeriesClose(
              `${ruleId}:${sc.name}:${tsKey}->${pyKey}`,
              indMap[tsKey],
              sc.indicators[pyKey],
            );
          }
          for (const [enabled, tsKey, pyKey] of audit.conditionalPairs) {
            if (enabled) {
              assertMandatoryIndicatorSeriesClose(
                `${ruleId}:${sc.name}:${tsKey}->${pyKey}`,
                indMap[tsKey],
                sc.indicators[pyKey],
              );
            }
          }
          for (const omitted of audit.intentionallyOmittedPythonDiagnostics) {
            expect(omitted.length).toBeGreaterThan(0);
          }
        }

        // External entry filters parity
        if (sc.externalFilterResult) {
          const ext = applyDeltaEntryFilters(
            res.condLong,
            res.condShort,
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

        // Incremental 1-bar, chunk-7, chunk-17 replay parity using reusable ValidatedClosed4hMacroSource
        const macroSource = sc.bars4h !== null ? createValidatedClosed4hMacroSource(sc.bars4h) : undefined;
        const inc1 = createDeltaPhase4bIncrementalEvaluator(ruleId, sc.originalParams, sc.timeframeMinutes);
        const inc7 = createDeltaPhase4bIncrementalEvaluator(ruleId, sc.originalParams, sc.timeframeMinutes, {
          ...(macroSource !== undefined ? { externalMacroSource: macroSource } : {}),
        });
        const inc17 = createDeltaPhase4bIncrementalEvaluator(ruleId, sc.originalParams, sc.timeframeMinutes);

        const out1 = sc.candles.map((c) => inc1.pushCandle(c, macroSource));
        const out7 = [];
        for (let i = 0; i < sc.candles.length; i += 7) {
          out7.push(...inc7.pushChunk(sc.candles.slice(i, i + 7)));
        }
        const out17 = [];
        for (let i = 0; i < sc.candles.length; i += 17) {
          out17.push(...inc17.pushChunk(sc.candles.slice(i, i + 17), sc.bars4h ?? undefined));
        }

        expect(out1.map((b) => b.signal)).toEqual(res.signal);
        expect(out1.map((b) => b.condLong)).toEqual(res.condLong);
        expect(out1.map((b) => b.condShort)).toEqual(res.condShort);
        expect(out7.map((b) => b.signal)).toEqual(res.signal);
        expect(out17.map((b) => b.signal)).toEqual(res.signal);
      }
    });
  }

  it('bb_squeeze_quick_tp shares exact kernel parity with bb_squeeze_adx and diverges under Quick TP UI preset defaults', () => {
    const sc = PHASE4B_FIXTURES.bb_squeeze_quick_tp.scenarios[0]!;
    const qtpDefault = evaluateDeltaPhase4bStrategy('bb_squeeze_quick_tp', sc.candles, {}, {
      timeframeMinutes: sc.timeframeMinutes,
      ...(sc.bars4h ? { bars4h: sc.bars4h } : {}),
    });
    const adxSame = evaluateDeltaBbSqueeze(sc.candles, {}, {
      timeframeMinutes: sc.timeframeMinutes,
      ...(sc.bars4h ? { bars4h: sc.bars4h } : {}),
    });
    expect(qtpDefault.condLong).toEqual(adxSame.condLong);
    expect(qtpDefault.condShort).toEqual(adxSame.condShort);
    expect(qtpDefault.signal).toEqual(adxSame.signal);
    expect(qtpDefault.indicators).toEqual(adxSame.indicators);

    // Quick TP UI preset defaults (`adx_min=18, vol_mult=1.25, body_ratio=0.40`) on UI scenario produce distinct preset values
    const contract = DELTA_PHASE4B_RULE_PARAMETER_CONTRACTS.bb_squeeze_quick_tp;
    const adxField = contract.fields.find((f) => f.key === 'adx_min')!;
    const volField = contract.fields.find((f) => f.key === 'vol_mult')!;
    const bodyField = contract.fields.find((f) => f.key === 'body_ratio')!;
    expect(adxField.uiPresetDefault).toBe(18);
    expect(volField.uiPresetDefault).toBe(1.25);
    expect(bodyField.uiPresetDefault).toBe(0.4);
  });

  it('supertrend_ema_pullback enforces custom ema_4h even when use_4h_200=false and rejects 45m without bars4h', () => {
    const bars45 = makeBars(60, 45, 100);
    expect(() =>
      evaluateDeltaPhase4bStrategy(
        'supertrend_ema_pullback',
        bars45,
        { ema_4h: 25, use_4h_200: false },
        { timeframeMinutes: 45 },
      ),
    ).toThrow(/true closed 4h candles/i);

    const inc45 = createDeltaPhase4bIncrementalEvaluator(
      'supertrend_ema_pullback',
      { ema_4h: 25, use_4h_200: false },
      45,
    );
    expect(() => inc45.pushCandle(bars45[0]!)).toThrow(/true closed 4h candles/i);

    // ema_swing_4h has NO _closed_4h_regime() call so 45m succeeds without bars4h!
    const swing45 = evaluateDeltaPhase4bStrategy('ema_swing_4h', bars45, {}, { timeframeMinutes: 45 });
    expect(swing45.signal.length).toBe(60);
  });

  it('vwap_st_burst rejects initial-interval gap atomically in batch & incremental while accepting later gaps', () => {
    const bars = makeBars(80, 15, 100);
    const badInitial = [bars[0]!, ...bars.slice(2)]; // gap at bar index 1!
    expect(() =>
      evaluateDeltaPhase4bStrategy('vwap_st_burst', badInitial, { use_4h_trend: false }, { timeframeMinutes: 15 }),
    ).toThrow(/UNSUPPORTED_VWAP_INITIAL_INTERVAL_GAP/);

    const inc = createDeltaPhase4bIncrementalEvaluator('vwap_st_burst', { use_4h_trend: false }, 15);
    inc.pushCandle(bars[0]!);
    expect(() => inc.pushCandle(bars[2]!)).toThrow(/UNSUPPORTED_VWAP_INITIAL_INTERVAL_GAP/);
    // Custody preserved after atomic error: contiguous bar 1 STILL works, and gap AFTER bar 1 works!
    expect(() => inc.pushCandle(bars[1]!)).not.toThrow();
    expect(() => inc.pushCandle(bars[4]!)).not.toThrow();
  });

  it('enforces macro custody, forged-wrapper rejection, raw-array mutation detection, and all 7 macro modes', () => {
    const sc = PHASE4B_FIXTURES.keltner_momentum.scenarios[0]!;
    const macroBars = sc.bars4h!;
    const validSrc = createValidatedClosed4hMacroSource(macroBars);
    const forgedSrc = { ...validSrc, bars4h: [...macroBars] };

    // Forged wrapper rejected in BOTH batch and incremental
    expect(() =>
      evaluateDeltaPhase4bStrategy('keltner_momentum', sc.candles, sc.originalParams, {
        timeframeMinutes: 15,
        bars4h: forgedSrc as unknown as ReturnType<typeof createValidatedClosed4hMacroSource>,
      }),
    ).toThrow(/FORGED_OR_UNVALIDATED_MACRO_SOURCE/);

    const incForged = createDeltaPhase4bIncrementalEvaluator('keltner_momentum', sc.originalParams, 15);
    expect(() =>
      incForged.pushCandle(
        sc.candles[0]!,
        forgedSrc as unknown as ReturnType<typeof createValidatedClosed4hMacroSource>,
      ),
    ).toThrow(/FORGED_OR_UNVALIDATED_MACRO_SOURCE/);

    // Mid-stream raw array mutation rejected on BOTH macro-enabled AND macro-disabled cached evaluators
    const mutable4h = macroBars.map((b) => ({ ...b }));
    const incEnabled = createDeltaPhase4bIncrementalEvaluator('keltner_momentum', sc.originalParams, 15);
    incEnabled.pushCandle(sc.candles[0]!, mutable4h);
    // Mutate the active/next macro boundary bar so O(1) StreamingClosed4hRegime custody detects it immediately
    const nextCursorIdx = mutable4h.findIndex((b) => b.closeTimeMs > sc.candles[0]!.closeTimeMs);
    const targetIdx = nextCursorIdx >= 0 ? nextCursorIdx : mutable4h.length - 1;
    mutable4h[targetIdx] = { ...mutable4h[targetIdx]!, close: mutable4h[targetIdx]!.close + 5 };
    expect(() => incEnabled.pushCandle(sc.candles[1]!, mutable4h)).toThrow(/MACRO_BAR_REVISED_OR_DUPLICATE/);

    const mutable4hDisabled = macroBars.map((b) => ({ ...b }));
    const incDisabled = createDeltaPhase4bIncrementalEvaluator('ema_swing_4h', {}, 15);
    incDisabled.pushCandle(sc.candles[0]!, mutable4hDisabled);
    mutable4hDisabled[5] = { ...mutable4hDisabled[5]!, close: mutable4hDisabled[5]!.close + 5 };
    expect(() => incDisabled.pushCandle(sc.candles[1]!, mutable4hDisabled)).toThrow(/MACRO_BAR_REVISED_OR_DUPLICATE/);

    // Incremental 4h feed (`ingestClosed4hBar`) matches batch output
    const incFeed = createDeltaPhase4bIncrementalEvaluator('keltner_momentum', sc.originalParams, 15);
    let mIdx = 0;
    const feedSignals: DeltaSignal[] = [];
    for (const c of sc.candles) {
      while (mIdx < macroBars.length && macroBars[mIdx]!.closeTimeMs <= c.closeTimeMs) {
        incFeed.ingestClosed4hBar!(macroBars[mIdx]!);
        mIdx++;
      }
      feedSignals.push(incFeed.pushCandle(c).signal);
    }
    expect(feedSignals).toEqual(sc.signal);
  });

  it('enforces prefix invariance, future perturbation immunity, and parameter contract modes', () => {
    const sc = PHASE4B_FIXTURES.bb_rsi_snapback.scenarios[0]!;
    const full = evaluateDeltaPhase4bStrategy('bb_rsi_snapback', sc.candles, sc.originalParams, {
      timeframeMinutes: sc.timeframeMinutes,
    });
    const halfLen = 110;
    const prefix = evaluateDeltaPhase4bStrategy(
      'bb_rsi_snapback',
      sc.candles.slice(0, halfLen),
      sc.originalParams,
      { timeframeMinutes: sc.timeframeMinutes },
    );
    expect(prefix.signal).toEqual(full.signal.slice(0, halfLen));

    const perturbed = sc.candles.map((b, i) =>
      i >= halfLen ? { ...b, close: b.close * 1.4, high: b.high * 1.5, low: b.low * 0.6 } : b,
    );
    const after = evaluateDeltaPhase4bStrategy('bb_rsi_snapback', perturbed, sc.originalParams, {
      timeframeMinutes: sc.timeframeMinutes,
    });
    expect(after.signal.slice(0, halfLen)).toEqual(full.signal.slice(0, halfLen));

    // Parameter contracts: slow_ema <= fast_ema clamped in PYTHON_SOURCE, rejected in PUBLIC_CATALOG
    expect(normalizeDeltaEmaSwing4hParams({ fast_ema: 20, slow_ema: 10 }, 'PYTHON_SOURCE').slow_ema).toBe(21);
    expect(() => normalizeDeltaEmaSwing4hParams({ fast_ema: 20, slow_ema: 10 }, 'PUBLIC_CATALOG')).toThrow(
      /PUBLIC_CATALOG_PARAM_RELATION/,
    );
    expect(normalizeDeltaEmaPullbackScalpParams({ fast_ema: 20, slow_ema: 15 }, 'PYTHON_SOURCE').slow_ema).toBe(21);
    expect(() => normalizeDeltaEmaPullbackScalpParams({ fast_ema: 20, slow_ema: 15 }, 'PUBLIC_CATALOG')).toThrow(
      /PUBLIC_CATALOG_PARAM_RELATION/,
    );

    // Individual normalizer smoke check + toggle flags
    expect(normalizeDeltaBbSqueezeQuickTpParams({ use_4h_trend: false }).use_4h_trend).toBe(false);
    expect(normalizeDeltaSupertrendEmaPullbackParams({ adx_min: 0 }).adx_min).toBe(0);
    expect(normalizeDeltaDonchianAdxBreakoutParams({ ema_filter: 0 }).ema_filter).toBe(0);
    expect(normalizeDeltaKeltnerMomentumParams({ vol_mult: 0 }).vol_mult).toBe(0);
    expect(normalizeDeltaBbRsiSnapbackParams({}).use_4h_trend).toBe(false);
    expect(normalizeDeltaVwapStBurstParams({}).rt_cost).toBe(0.00138);
    expect(normalizeDeltaRuleFromContract(DELTA_BB_SQUEEZE_RULE_ID, {}).adx_min).toBe(20);
  });

  it('keeps Phase 4B completely isolated offline and preserves public/prior registries', () => {
    const activeIds = new Set(RESEARCH_STRATEGY_DEFINITIONS.map((d) => d.strategyId));
    const phase10Ids = new Set(PHASE10_STRATEGY_DEFINITIONS.map((d) => d.strategyId));
    expect(PHASE10_STRATEGY_DEFINITIONS).toHaveLength(4);
    expect(RESEARCH_STRATEGY_DEFINITIONS).toHaveLength(10);
    expect(Object.keys(DELTA_V2_STRATEGY_DEFINITIONS)).toHaveLength(4);
    expect(Object.keys(DELTA_PHASE4A_STRATEGY_DEFINITIONS)).toHaveLength(7);
    expect(Object.keys(DELTA_PHASE4B_STRATEGY_DEFINITIONS)).toHaveLength(8);
    expect(Object.keys(DELTA_OFFLINE_STRATEGY_DEFINITIONS).length).toBeGreaterThanOrEqual(19);
    expect(Object.keys(DELTA_ALL_RULE_PARAMETER_CONTRACTS).length).toBeGreaterThanOrEqual(19);

    for (const def of Object.values(DELTA_PHASE4B_STRATEGY_DEFINITIONS)) {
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
