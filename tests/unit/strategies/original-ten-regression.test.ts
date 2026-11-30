import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Decimal } from '../../../src/core/decimal/decimal';
import { adaptCanonicalCandle1m } from '../../../src/indicators';
import { adaptHigherTimeframeCandle } from '../../../src/indicators/candle/adapter';
import { aggregateExactBucket } from '../../../src/market-data/higher-timeframe/aggregate-exact-bucket';
import { createCanonicalCandle1m } from '../../../src/market-data/models';
import {
  FUTURES_STRATEGY_DEFAULTS,
  FUTURES_STRATEGY_DEFINITIONS,
  type FuturesStrategyId,
} from '../../../src/integration/coindcx/live/futures-strategies';
import { HistoricalStrategySession } from '../../../src/integration/coindcx/live/practical-backtest-runner';
import type { RestCandleRecord } from '../../../src/market-data/rest-candle-reader';
import {
  PHASE10_STRATEGY_DEFINITIONS,
  RESEARCH_STRATEGY_DEFINITIONS,
  StrategyReadonlyMap,
  atrBreakoutV1Definition,
  createStrategyIndicatorBindings,
  emaTrendV1Definition,
  multiTimeframeTrendV1Definition,
  rsiMomentumV1Definition,
  supertrendV1Definition,
  vwapMeanReversionV1Definition,
} from '../../../src/strategies';
import { BASE, PAIR, bootstrap } from './helpers';

function canonical1m(index: number, close: string, high?: string, low?: string, open?: string) {
  return createCanonicalCandle1m({
    pair: PAIR,
    openTimeMs: BASE + index * 60_000,
    open: open ?? '100',
    high: high ?? close,
    low: low ?? '99',
    close,
    volume: '10',
    quoteVolume: null,
    source: 'REST_HISTORICAL',
    finalizedAtMs: BASE + (index + 1) * 60_000,
    providerEventTimeMs: null,
    generationId: null,
  });
}

function replayPhase8Kernel(
  definition: (typeof RESEARCH_STRATEGY_DEFINITIONS)[number],
  parameters: Record<string, unknown>,
  candles: readonly ReturnType<typeof canonical1m>[],
) {
  const tf = (parameters['timeframeMinutes'] as number | undefined) ?? 1;
  const kernel = definition.createKernel({
    pair: PAIR,
    parameters,
    indicatorBootstrapIdentity: bootstrap(tf),
  });
  const bindings = createStrategyIndicatorBindings(kernel);
  const latestPoints = new Map<string, ReturnType<(typeof bindings)[number]['kernel']['update']>>();
  const decisions = [];

  for (let i = 0; i < candles.length; i++) {
    const c1 = candles[i]!;
    for (const b of bindings) {
      latestPoints.set(b.alias, b.kernel.update(adaptCanonicalCandle1m(c1)));
    }
    const c1Snap = {
      pair: PAIR,
      timeframeMinutes: 1,
      openTimeMs: c1.openTimeMs,
      closeTimeExclusiveMs: c1.closeTimeExclusiveMs,
      open: c1.open.value,
      high: c1.high.value,
      low: c1.low.value,
      close: c1.close.value,
      volume: c1.volume.value,
      quoteVolume: null,
    };
    decisions.push(
      kernel.evaluate(
        Object.freeze({
          pair: PAIR,
          evaluationTimeMs: c1.closeTimeExclusiveMs,
          triggerClosedCandle: c1Snap,
          latestClosedCandleByTimeframe: new StrategyReadonlyMap([[1, c1Snap]]),
          candlesClosedAtThisTimestamp: Object.freeze([c1Snap]),
          latestIndicatorPointByAlias: new StrategyReadonlyMap(latestPoints.entries()),
        }),
      ),
    );
  }
  return { kernel, decisions };
}

function futuresRecord(i: number, o: number, h: number, l: number, c: number, v: number): RestCandleRecord {
  return {
    pair: 'B-ETH_USDT',
    openTimeMs: BASE + i * 15 * 60_000,
    open: new Decimal(o),
    high: new Decimal(h),
    low: new Decimal(l),
    close: new Decimal(c),
    volume: new Decimal(v),
    quoteVolume: null,
  };
}

describe('Original 10 CoinDCX Strategies Regression & Identity Lock', () => {
  it('preserves exact Phase 10 (4) and Active Research (10) registries and versions without Delta v2 contamination', () => {
    expect(PHASE10_STRATEGY_DEFINITIONS).toHaveLength(4);
    expect(RESEARCH_STRATEGY_DEFINITIONS).toHaveLength(10);
    expect(PHASE10_STRATEGY_DEFINITIONS.map((d) => `${d.strategyId}@${d.strategyVersion}`)).toEqual([
      'EMA_TREND@1.0.0',
      'ATR_BREAKOUT@1.0.0',
      'RSI_MOMENTUM@1.0.0',
      'MULTI_TIMEFRAME_TREND@1.0.0',
    ]);
    expect(RESEARCH_STRATEGY_DEFINITIONS.map((d) => `${d.strategyId}@${d.strategyVersion}`)).toEqual([
      'EMA_TREND@1.0.0',
      'ATR_BREAKOUT@1.0.0',
      'RSI_MOMENTUM@1.0.0',
      'MULTI_TIMEFRAME_TREND@1.0.0',
      'SUPERTREND@1.0.0',
      'VWAP_MEAN_REVERSION@1.0.0',
      'LIQUIDITY_SWEEP_SFP@1.0.0',
      'LIQUIDITY_SWEEP_MSS@1.0.0',
      'VOL_CLIMAX_REVERSAL@1.0.0',
      'BB_SQUEEZE_ADX@1.0.0',
    ]);
  });

  it('produces identical deterministic decisions and canonical decisionIds for all 6 Phase 8-bound original strategies', () => {
    const stream = [
      canonical1m(0, '100', '101', '99', '100'),
      canonical1m(1, '104', '105', '99', '100'),
      canonical1m(2, '109', '110', '103', '104'),
      canonical1m(3, '115', '116', '108', '109'),
      canonical1m(4, '102', '115', '101', '115'),
      canonical1m(5, '98', '103', '97', '102'),
    ];

    const ema = replayPhase8Kernel(emaTrendV1Definition, { timeframeMinutes: 1, fastPeriod: 2, slowPeriod: 4, priceSource: 'CLOSE' }, stream);
    expect(ema.kernel.strategyInstanceId).toBe(replayPhase8Kernel(emaTrendV1Definition, { timeframeMinutes: 1, fastPeriod: 2, slowPeriod: 4, priceSource: 'CLOSE' }, stream).kernel.strategyInstanceId);
    expect(ema.decisions.map((d) => d.targetExposure)).toEqual([null, null, null, 'LONG', 'LONG', 'SHORT']);
    expect(ema.decisions.map((d) => d.decisionId)).toEqual(
      replayPhase8Kernel(emaTrendV1Definition, { timeframeMinutes: 1, fastPeriod: 2, slowPeriod: 4, priceSource: 'CLOSE' }, stream).decisions.map((d) => d.decisionId),
    );

    const atr = replayPhase8Kernel(atrBreakoutV1Definition, { timeframeMinutes: 1, atrPeriod: 2, breakoutMultiplier: '1' }, stream);
    expect(atr.decisions.map((d) => d.status)).toEqual(['WARMING', 'WARMING', 'READY', 'READY', 'READY', 'READY']);
    expect(atr.decisions[4]?.targetExposure).toBe('SHORT');

    const rsi = replayPhase8Kernel(rsiMomentumV1Definition, { timeframeMinutes: 1, period: 2, longThreshold: '55', shortThreshold: '45', priceSource: 'CLOSE' }, stream);
    expect(rsi.decisions[3]?.targetExposure).toBe('LONG');
    expect(rsi.decisions[5]?.targetExposure).toBe('SHORT');

    const mtfStream = [
      canonical1m(0, '100'),
      canonical1m(1, '110'),
      canonical1m(2, '120'),
      canonical1m(3, '130'),
      canonical1m(4, '135'),
      canonical1m(5, '140'),
    ];
    const mtfKernel = multiTimeframeTrendV1Definition.createKernel({
      pair: PAIR,
      parameters: { timeframes: [1, 2], fastPeriod: 1, slowPeriod: 2, priceSource: 'CLOSE' },
      indicatorBootstrapIdentity: bootstrap(1, 2),
    });
    const mtfBindings = createStrategyIndicatorBindings(mtfKernel);
    const mtfLatest = new Map<string, ReturnType<(typeof mtfBindings)[number]['kernel']['update']>>();
    const mtfDecisions = [];
    for (let i = 0; i < mtfStream.length; i++) {
      const c1 = mtfStream[i]!;
      for (const b of mtfBindings.filter((entry) => entry.requirement.timeframeMinutes === 1)) {
        mtfLatest.set(b.alias, b.kernel.update(adaptCanonicalCandle1m(c1)));
      }
      if ((i + 1) % 2 === 0) {
        const htf = aggregateExactBucket(mtfStream.slice(i - 1, i + 1), 2);
        for (const b of mtfBindings.filter((entry) => entry.requirement.timeframeMinutes === 2)) {
          mtfLatest.set(b.alias, b.kernel.update(adaptHigherTimeframeCandle(htf)));
        }
        const c1Snap = {
          pair: PAIR, timeframeMinutes: 1, openTimeMs: c1.openTimeMs, closeTimeExclusiveMs: c1.closeTimeExclusiveMs,
          open: c1.open.value, high: c1.high.value, low: c1.low.value, close: c1.close.value, volume: c1.volume.value, quoteVolume: null,
        };
        const c2Snap = {
          pair: PAIR, timeframeMinutes: 2, openTimeMs: htf.openTimeMs, closeTimeExclusiveMs: htf.closeTimeExclusiveMs,
          open: htf.open.value, high: htf.high.value, low: htf.low.value, close: htf.close.value, volume: htf.volume.value, quoteVolume: null,
        };
        mtfDecisions.push(
          mtfKernel.evaluate(
            Object.freeze({
              pair: PAIR,
              evaluationTimeMs: c1.closeTimeExclusiveMs,
              triggerClosedCandle: c1Snap,
              latestClosedCandleByTimeframe: new StrategyReadonlyMap([[1, c1Snap], [2, c2Snap]]),
              candlesClosedAtThisTimestamp: Object.freeze([c1Snap, c2Snap]),
              latestIndicatorPointByAlias: new StrategyReadonlyMap(mtfLatest.entries()),
            }),
          ),
        );
      }
    }
    expect(mtfDecisions.map((d) => d.targetExposure)).toEqual([null, 'LONG', 'LONG']);

    const st = replayPhase8Kernel(supertrendV1Definition, { timeframeMinutes: 1, atrPeriod: 2, multiplier: '1.5' }, stream);
    expect(st.decisions[0]?.status).toBe('WARMING');
    expect(st.decisions[1]?.targetExposure).toBe('SHORT'); // Phase 8 SuperTrendKernel seeds SHORT

    const vwap = replayPhase8Kernel(vwapMeanReversionV1Definition, { timeframeMinutes: 1, vwapPeriod: 3, bandStdDev: '1' }, stream);
    expect(vwap.decisions.slice(0, 2).every((d) => d.status === 'WARMING')).toBe(true);
    expect(vwap.decisions[4]?.status).toBe('READY');
  });

  it('preserves original 4 futures-event v1 defaults, kernel identities, and legacy divergences from Delta v2', () => {
    for (const id of Object.keys(FUTURES_STRATEGY_DEFAULTS) as FuturesStrategyId[]) {
      const def = FUTURES_STRATEGY_DEFINITIONS[id];
      const norm = def.normalizeParameters({ timeframeMinutes: 15 });
      expect(
        Object.fromEntries(Object.entries(norm).map(([k, v]) => [k, typeof v === 'string' ? Number(v) : v])),
      ).toMatchObject(FUTURES_STRATEGY_DEFAULTS[id]);
      expect(norm['rtCost']).toBe('0.0018');
      expect(def.strategyVersion).toBe('1.0.0');
    }

    // Prove legacy v1 bb_squeeze_adx still enforces candle color (close > open) while @2.0.0-delta is separate
    const session = new HistoricalStrategySession('B-ETH_USDT', 'bb_squeeze_adx', 15, BASE, {
      use4hTrend200: false,
      costGateMult: 0,
      adxMin: 0,
      adxRising: false,
    });
    const recs: RestCandleRecord[] = [];
    for (let i = 0; i < 90; i++) {
      const px = i < 60 ? 100 + 3 * Math.sin(i * 0.7) : 100;
      recs.push(futuresRecord(i, px, px + 0.5, px - 0.5, px, 100));
    }
    // Red candle above BB upper (`close < open`): CoinDCX v1 stays FLAT
    recs.push(futuresRecord(90, 105, 105.2, 103.5, 104, 300));
    const outcomes = recs.map((r) => session.update(r).decision!.targetExposure);
    expect(outcomes[90]).toBe('FLAT');
  });

  it('locks SHA-256 digests of all original CoinDCX strategy files and confirms no auto-migration for overlapping families', () => {
    const expectedHashes: Readonly<Record<string, string>> = {
      'atr-breakout.ts': '52769248202d2aefb3517a084284e6c478a2a5e78fb347c0005a6395f3ccb434',
      'ema-trend.ts': '368b9cbc761a7dd838554ddf882aabd34349895ccf7d1532088247626c53b0ba',
      'futures-events.ts': 'b61e4a5d1c5785883e09ba821060962f219b45120a88e5676a33973218cfe1cb',
      'index.ts': '448df1a2e58da6dcd96b5493ad34a3d81665321a929ce8c45686689742ad3ea0',
      'multi-timeframe-trend.ts': 'b4702151281a9d6864650896b0fe885a5c3a4225a4b589b6bf9d69e546f449c4',
      'rsi-momentum.ts': '5f15054d48e2917892af1191dbb8ad0e00dbd7c95a78690ad338508ecde2cdc8',
      'supertrend.ts': 'c21dffe01e73740c7751e28f381826b5d75e0caed5f88a4c1158b332a4ed3751',
      'vwap-mean-reversion.ts': '9d5c45d19e9be5847c4c5a3ef72d15e54577b9e02a78a02588e1d297cebf24e6',
    };
    const baseDir = join(process.cwd(), 'src', 'strategies', 'implementations');
    for (const [file, expectedHash] of Object.entries(expectedHashes)) {
      const actualHash = createHash('sha256').update(readFileSync(join(baseDir, file))).digest('hex');
      expect(actualHash, `Immutable original file ${file}`).toBe(expectedHash);
    }

    // Confirm HistoricalStrategySession stays on v1.0.0 with rtCost=0.0018 for ALL 4 overlapping families
    const overlappingIds: readonly FuturesStrategyId[] = [
      'liquidity_sweep_sfp',
      'liquidity_sweep_mss',
      'vol_climax_reversal',
      'bb_squeeze_adx',
    ];
    for (const id of overlappingIds) {
      const session = new HistoricalStrategySession('B-ETH_USDT', id, 15, BASE, {});
      expect(session.kernel.strategyVersion).toBe('1.0.0');
      expect(session.kernel.normalizedParameters['rtCost']).toBe('0.0018');
    }
  });
});
