import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Decimal } from '../../../src/core/decimal/decimal';
import { CoinDcxClient } from '../../../src/integration/coindcx/client';
import { createDashboardServer } from '../../../src/dashboard/server';
import { WorkspaceStore, effectiveSavedStrategy } from '../../../src/dashboard/workspace-store';
import type { HistoricalCandleQuery } from '../../../src/market-data/rest-candle-reader';
import { instrument, profile } from './audit-a2-helpers';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const MINUTE_MS = 60_000;
const BASE_NOW_MS = START_MS + 2400 * MINUTE_MS;

const cleanups: { root: string; stop?: () => Promise<void> }[] = [];

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function makeTempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coindcx-phase7-'));
  cleanups.push({ root });
  return root;
}

async function createPhase7Fixture(clockOverride?: () => number) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coindcx-phase7-'));
  let nowMs = BASE_NOW_MS;

  const getCandles = vi.fn(async (q: HistoricalCandleQuery) => {
    const stepMs = Number(q.resolution) * MINUTE_MS;
    const count = Math.max(0, Math.floor((q.to - q.from + 1) / stepMs));
    return Array.from({ length: count }, (_, idx) => {
      const openTimeMs = q.from + idx * stepMs;
      const minuteIdx = Math.floor((openTimeMs - START_MS) / MINUTE_MS);
      // Smooth multi-cycle wave produces clean crossings for EMA, BB, SuperTrend, and RSI/MACD.
      const wave = 100 + 8 * Math.sin(minuteIdx / 40) + 2 * Math.cos(minuteIdx / 13) + minuteIdx * 0.002;
      const open = new Decimal(wave.toFixed(4));
      const close = new Decimal((wave + 0.12 * Math.cos(minuteIdx / 5)).toFixed(4));
      const high = Decimal.max(open, close).plus('0.35');
      const low = Decimal.min(open, close).minus('0.35');
      const volume = new Decimal((20 + 10 * (1 + Math.sin(minuteIdx / 7))).toFixed(2));
      return {
        pair: q.pair,
        openTimeMs,
        open,
        high,
        low,
        close,
        volume,
        quoteVolume: null,
      };
    });
  });

  const client = Object.assign(new CoinDcxClient(), { getCandles });
  const getInrFuturesInstrument = vi
    .spyOn(client, 'getInrFuturesInstrument')
    .mockImplementation(async (pair: string) => {
      const match = /^B-([A-Z0-9]+)_USDT$/.exec(pair);
      return instrument(match?.[1] ?? 'SOL');
    });

  const readSettlementConversion = vi.fn(async () => ({
    conversionMarketId: 'USDTINR',
    sourceCurrency: 'USDT' as const,
    targetCurrency: 'INR' as const,
    marginCurrency: 'INR' as const,
    rateInrPerUsdt: '100',
    provenance: {
      sourceId: 'mock-fx-feed',
      sourceTimeMs: BASE_NOW_MS,
      observedAtMs: BASE_NOW_MS,
      contentSha256: 'a'.repeat(64),
    },
  }));

  const server = await createDashboardServer({
    client,
    profiles: ['BTC', 'ETH', 'SOL'].map(profile),
    clock: { nowMs: () => (clockOverride ? clockOverride() : nowMs) },
    reportDirectory: root,
    budgetStats: () => ({}),
    readSettlementConversion,
  });

  cleanups.push({ root, stop: server.stop });
  return {
    ...server,
    root,
    getCandles,
    getInrFuturesInstrument,
    readSettlementConversion,
    advanceClock(ms: number) {
      nowMs += ms;
    },
  };
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const entry of cleanups.splice(0)) {
    if (entry.stop) await entry.stop();
    const resolved = fs.realpathSync(entry.root);
    if (
      path.dirname(resolved) !== fs.realpathSync(os.tmpdir())
      || !path.basename(resolved).startsWith('coindcx-phase7-')
    ) {
      throw new Error('TEST_CLEANUP_PATH_REFUSED');
    }
    fs.rmSync(resolved, { recursive: true, force: true });
  }
});

describe('Phase 7: Strategy Revisions, Saved Backtests, Replay, Matrix & Chart Series', () => {
  it('loads real V1 .local/workspace-state.json backward-compatibly without modifying disk bytes', async () => {
    const repoStateFile = path.resolve(process.cwd(), '.local', 'workspace-state.json');
    if (!fs.existsSync(repoStateFile)) {
      return;
    }
    const repoShaBefore = sha256File(repoStateFile);

    const tempRoot = makeTempRoot();
    const copiedState = path.join(tempRoot, 'workspace-state.json');
    fs.copyFileSync(repoStateFile, copiedState);
    const copyShaBefore = sha256File(copiedState);

    const store = await WorkspaceStore.open(tempRoot, () => BASE_NOW_MS);
    const verification = await store.verifyPersistence();
    expect(verification.status).toBe('VERIFIED');
    expect(sha256File(copiedState)).toBe(copyShaBefore);
    expect(sha256File(repoStateFile)).toBe(repoShaBefore);

    const rawEnvelope = JSON.parse(fs.readFileSync(copiedState, 'utf8')) as { format: string };
    expect(rawEnvelope.format).toBe('LOCAL_QUANT_WORKSPACE_V1');

    const snap = store.snapshot();
    expect(snap.version).toBe(1);
    for (const rawStrategy of snap.savedStrategies) {
      const effective = effectiveSavedStrategy(rawStrategy);
      expect(effective.revision).toBeGreaterThanOrEqual(1);
      expect(effective.parentRevisionId).toBeNull();
      expect(effective.archived).toBe(false);
      expect(effective.coinAssignment).toBe('ALL');
    }
  });

  it('exposes all 46 strategies from the authoritative catalog in /api/strategies/catalog and /api/workspace', async () => {
    const f = await createPhase7Fixture();

    const catRes = await request(f.app).get('/api/strategies/catalog').expect(200);
    expect(catRes.body.total).toBe(46);
    expect(catRes.body.strategies).toHaveLength(46);

    const aliasRes = await request(f.app).get('/api/catalog/strategies').expect(200);
    expect(aliasRes.body.total).toBe(46);

    const bbV1 = catRes.body.strategies.find((s: { id: string }) => s.id === 'bb_squeeze_adx');
    expect(bbV1).toBeDefined();
    expect(bbV1.parameterGroups).toHaveProperty('SIGNAL');
    expect(bbV1.parameterGroups).toHaveProperty('MACRO_COST');
    expect(bbV1.defaults).toMatchObject({ bbPeriod: 20, adxMin: 20 });
    expect(bbV1.supportedTimeframes.length).toBeGreaterThan(0);
    expect(bbV1.entryRuleSummary.length).toBeGreaterThan(0);

    const bbV2 = catRes.body.strategies.find((s: { id: string }) => s.id === 'bb_squeeze_adx@2.0.0-delta');
    expect(bbV2).toBeDefined();
    expect(bbV2.defaults).toMatchObject({ bb_period: 20, adx_min: 20 });

    const deltaBuiltinRes = await request(f.app)
      .get('/api/strategies/catalog?origin=DELTA_BUILTIN&q=supertrend')
      .expect(200);
    expect(deltaBuiltinRes.body.strategies.some((s: { id: string }) => s.id === 'supertrend_ema_rsi')).toBe(true);

    const wsRes = await request(f.app).get('/api/workspace').expect(200);
    expect(wsRes.body.strategyCatalog).toHaveLength(46);
    expect(Array.isArray(wsRes.body.savedBacktests)).toBe(true);
    expect(wsRes.body.liveLocked).toBe(true);
  });

  it('supports immutable strategy revisions, coin assignment, duplicate, rename, restore-defaults, archive, and filters', async () => {
    const f = await createPhase7Fixture();

    const rev1 = (await request(f.app)
      .post('/api/strategies')
      .send({
        name: 'BB Squeeze SOL',
        strategy: 'bb_squeeze_adx@2.0.0-delta',
        timeframe: '15m',
        coinAssignment: 'SOL',
        parameters: { bb_period: 20, adx_min: 18, use_4h_trend: false, cost_gate_mult: 0 },
      })
      .expect(201)).body;
    expect(rev1.revision).toBe(1);
    expect(rev1.parentRevisionId).toBeNull();
    expect(rev1.coinAssignment).toBe('SOL');
    expect(rev1.archived).toBe(false);

    const rev2 = (await request(f.app)
      .put(`/api/strategies/${rev1.id}`)
      .send({ parameters: { bb_period: 24, adx_min: 22, use_4h_trend: false, cost_gate_mult: 0 }, leverage: 4 })
      .expect(200)).body;
    expect(rev2.id).not.toBe(rev1.id);
    expect(rev2.revision).toBe(2);
    expect(rev2.parentRevisionId).toBe(rev1.id);
    expect(rev2.parameters.bb_period).toBe(24);
    expect(rev2.leverage).toBe(4);

    const rev3 = (await request(f.app)
      .patch(`/api/strategies/${rev2.id}`)
      .send({ parameters: { bb_period: 26, adx_min: 25, use_4h_trend: false, cost_gate_mult: 0 } })
      .expect(200)).body;
    expect(rev3.revision).toBe(3);
    expect(rev3.parentRevisionId).toBe(rev2.id);

    const revisionsRes = (await request(f.app)
      .get(`/api/strategies/${rev3.id}/revisions`)
      .expect(200)).body;
    expect(revisionsRes.revisions).toHaveLength(3);
    expect(revisionsRes.revisions.map((r: { revision: number }) => r.revision)).toEqual([3, 2, 1]);
    const storedRev1 = revisionsRes.revisions.find((r: { revision: number }) => r.revision === 1);
    expect(storedRev1.parameters.bb_period).toBe(20);

    // Duplicate starts an independent revision 1 lineage
    const dup = (await request(f.app)
      .post(`/api/strategies/${rev3.id}/duplicate`)
      .send({ name: 'BB Squeeze ETH', coinAssignment: 'ETH' })
      .expect(201)).body;
    expect(dup.revision).toBe(1);
    expect(dup.parentRevisionId).toBeNull();
    expect(dup.coinAssignment).toBe('ETH');

    // Original lineage remains length 3
    const afterDupRevs = (await request(f.app)
      .get(`/api/strategies/${rev3.id}/revisions`)
      .expect(200)).body;
    expect(afterDupRevs.revisions).toHaveLength(3);

    // Rename collision returns 409 DUPLICATE_STRATEGY_NAME
    const conflict = await request(f.app)
      .post(`/api/strategies/${dup.id}/rename`)
      .send({ name: 'BB Squeeze SOL' })
      .expect(409);
    expect(conflict.body.error).toBe('DUPLICATE_STRATEGY_NAME');

    // Unique rename succeeds as a new revision
    const renamed = (await request(f.app)
      .post(`/api/strategies/${dup.id}/rename`)
      .send({ name: 'BB Squeeze ETH v2' })
      .expect(200)).body;
    expect(renamed.revision).toBe(2);
    expect(renamed.name).toBe('BB Squeeze ETH v2');

    // Restore defaults advances revision with catalog default parameters
    const restored = (await request(f.app)
      .post(`/api/strategies/${rev3.id}/restore-defaults`)
      .send({})
      .expect(200)).body;
    expect(restored.revision).toBe(4);
    expect(restored.parameters.bb_period).toBe(20);
    expect(restored.parameters.adx_min).toBe(20);

    // Archive and filter checks
    const archivedItem = (await request(f.app)
      .post(`/api/strategies/${restored.id}/archive`)
      .send({ archived: true })
      .expect(200)).body;
    expect(archivedItem.archived).toBe(true);

    const activeSol = (await request(f.app)
      .get('/api/strategies?includeArchived=false&coin=SOL&timeframe=15m')
      .expect(200)).body;
    expect(activeSol.strategies.some((s: { id: string }) => s.id === archivedItem.id)).toBe(false);
    expect(activeSol.strategies.some((s: { id: string }) => s.id === renamed.id)).toBe(false);

    const activeEth = (await request(f.app)
      .get('/api/strategies?includeArchived=false&coin=ETH&category=BREAKOUT')
      .expect(200)).body;
    expect(activeEth.strategies.some((s: { id: string }) => s.id === renamed.id)).toBe(true);
  });

  it('seals curated saved backtests separately from reports, supports metadata/compare, and proves zero-HTTP EXACT_MATCH & DRIFT_DETECTED replay', async () => {
    const f = await createPhase7Fixture();

    const savedStrat = (await request(f.app)
      .post('/api/strategies')
      .send({
        name: 'SOL EMA Runner',
        strategy: 'ema-trend',
        timeframe: '15m',
        coinAssignment: 'SOL',
        parameters: { fastPeriod: 3, slowPeriod: 8 },
      })
      .expect(201)).body;

    // Ranged window populates datasets/B-SOL_USDT-1m.json while omitting inrPerUsdt -> CURRENT_PROVIDER_SNAPSHOT
    const bt1 = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema-trend',
        fromMs: BASE_NOW_MS - 60 * 15 * MINUTE_MS,
        toMs: BASE_NOW_MS,
        warmupLookbackBars: 20,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 5,
        stopLossMode: 'PERCENT',
        stopLossValue: 2,
        parameters: { fastPeriod: 3, slowPeriod: 8 },
      })
      .expect(200)).body;
    expect(bt1.conversion.source).toBe('CURRENT_PROVIDER_SNAPSHOT');
    expect(bt1.summary.totalTrades).toBeGreaterThan(0);

    // Second Delta strategy backtest for comparison & archive sharing
    const bt2 = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'bb_squeeze_adx@2.0.0-delta',
        fromMs: BASE_NOW_MS - 40 * 15 * MINUTE_MS,
        toMs: BASE_NOW_MS,
        warmupLookbackBars: 30,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 4,
        inrPerUsdt: 100,
        parameters: { bb_period: 12, bb_std: 1.5, adx_min: 5, adx_rising: false, use_4h_trend: false, cost_gate_mult: 0 },
      })
      .expect(200)).body;
    expect(bt2.config.strategy).toBe('bb_squeeze_adx@2.0.0-delta');

    const reportsDir = path.join(f.root, 'backtest-reports');
    const bt1ReportPath = path.join(reportsDir, `${bt1.runId}.json`);
    const bt1FileShaBefore = sha256File(bt1ReportPath);

    // Seal curated backtests
    const sb1 = (await request(f.app)
      .post('/api/saved-backtests')
      .send({
        runId: bt1.runId,
        name: 'SOL EMA Baseline',
        notes: 'Initial phase 7 baseline',
        tags: ['sol', 'baseline'],
        strategyRevisionId: savedStrat.id,
      })
      .expect(201)).body;
    expect(sb1.id).toMatch(/^sb-[a-f0-9]{12}$/);
    expect(sb1.fingerprint.datasetSource).toBe('LOCAL_1M_ARCHIVE');
    expect(sb1.fingerprint.strategyRevision).toBe('rev:1');
    expect(sb1.fingerprint.reportHash).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.existsSync(path.join(f.root, 'saved-backtests.json'))).toBe(true);

    const sb2 = (await request(f.app)
      .post('/api/saved-backtests')
      .send({
        runId: bt2.runId,
        name: 'SOL BB Squeeze v2',
        notes: 'Delta squeeze variant',
        tags: ['sol', 'delta'],
      })
      .expect(201)).body;

    // Metadata-only PATCH must preserve reportHash and underlying report bytes
    const patched = (await request(f.app)
      .patch(`/api/saved-backtests/${sb1.id}`)
      .send({ name: 'SOL EMA Baseline Renamed', notes: 'Updated note only', tags: ['sol', 'curated'] })
      .expect(200)).body;
    expect(patched.name).toBe('SOL EMA Baseline Renamed');
    expect(patched.notes).toBe('Updated note only');
    expect(patched.fingerprint.reportHash).toBe(sb1.fingerprint.reportHash);
    expect(patched.report).toEqual(sb1.report);

    // Search & filter saved backtests
    const filteredList = (await request(f.app)
      .get('/api/saved-backtests?tag=curated&coin=SOL')
      .expect(200)).body;
    expect(filteredList.savedBacktests).toHaveLength(1);
    expect(filteredList.savedBacktests[0].id).toBe(sb1.id);

    // Export saved backtest works cleanly
    const exported = await request(f.app)
      .get(`/api/reports/export?id=${sb1.id}&format=json`)
      .expect(200);
    expect(JSON.parse(exported.text).report.runId).toBe(bt1.runId);

    // Compare requires >= 2 unique IDs
    const invalidCompare = await request(f.app)
      .post('/api/saved-backtests/compare')
      .send({ ids: [sb1.id, sb1.id] })
      .expect(400);
    expect(invalidCompare.body.error).toBe('INVALID_SAVED_BACKTEST_COMPARE');

    const compareRes = (await request(f.app)
      .post('/api/saved-backtests/compare')
      .send({ ids: [sb1.id, sb2.id] })
      .expect(200)).body;
    expect(compareRes.baselineId).toBe(sb1.id);
    expect(compareRes.entries).toHaveLength(2);
    expect(compareRes.deltasFromBaseline).toHaveLength(2);
    expect(compareRes.deltasFromBaseline[0].netPnlDeltaInr).toBe(0);

    // Duplicate + archive + hard delete do NOT touch backtest-reports files
    const sbDup = (await request(f.app)
      .post(`/api/saved-backtests/${sb1.id}/duplicate`)
      .send({ name: 'SOL EMA Copy' })
      .expect(201)).body;
    expect(sbDup.id).not.toBe(sb1.id);
    await request(f.app).delete(`/api/saved-backtests/${sbDup.id}?archive=true`).expect(200);
    await request(f.app).delete(`/api/saved-backtests/${sbDup.id}`).expect(200);
    expect(fs.existsSync(bt1ReportPath)).toBe(true);
    expect(sha256File(bt1ReportPath)).toBe(bt1FileShaBefore);

    // EXACT REPLAY: strictly zero external HTTP calls even after advancing clock
    f.getCandles.mockClear();
    f.getInrFuturesInstrument.mockClear();
    f.readSettlementConversion.mockClear();
    f.advanceClock(30 * MINUTE_MS);

    const exactReplay = (await request(f.app)
      .post(`/api/saved-backtests/${sb1.id}/replay`)
      .send({})
      .expect(200)).body;
    expect(exactReplay.driftReasons).toEqual([]);
    expect(exactReplay.status).toBe('EXACT_MATCH');
    expect(exactReplay.checks).toEqual({
      datasetHashMatch: true,
      strategyRevisionMatch: true,
      enginePolicyVersionMatch: true,
      paramsHashMatch: true,
      reportHashMatch: true,
    });
    expect(exactReplay.diff).toEqual({
      netPnlDeltaInr: 0,
      grossPnlDeltaInr: 0,
      totalFeesDeltaInr: 0,
      tradeCountDelta: 0,
      winRateDeltaPct: 0,
      maxDrawdownDeltaPct: 0,
    });
    expect(f.getCandles).not.toHaveBeenCalled();
    expect(f.getInrFuturesInstrument).not.toHaveBeenCalled();
    expect(f.readSettlementConversion).not.toHaveBeenCalled();

    // DRIFT 1: Advance linked strategy revision -> STRATEGY_REVISION_CHANGED
    await request(f.app)
      .put(`/api/strategies/${savedStrat.id}`)
      .send({ parameters: { fastPeriod: 4, slowPeriod: 12 } })
      .expect(200);

    const driftStrategy = (await request(f.app)
      .post(`/api/saved-backtests/${sb1.id}/replay`)
      .send({})
      .expect(200)).body;
    expect(driftStrategy.status).toBe('DRIFT_DETECTED');
    expect(driftStrategy.checks.strategyRevisionMatch).toBe(false);
    expect(driftStrategy.driftReasons).toContain('STRATEGY_REVISION_CHANGED');

    // DRIFT 2: Modify a local 1m archive candle -> DATASET_HASH_CHANGED
    const archivePath = path.join(f.root, 'datasets', 'B-SOL_USDT-1m.json');
    const archiveDoc = JSON.parse(fs.readFileSync(archivePath, 'utf8')) as {
      candles: { openTimeMs: number; open: string; high: string; low: string; close: string; volume: string }[];
    };
    const evalIdx = archiveDoc.candles.findIndex(c => c.openTimeMs >= bt1.warmup.evaluationStartMs);
    expect(evalIdx).toBeGreaterThanOrEqual(0);
    const targetCandle = archiveDoc.candles[evalIdx]!;
    const bumpedHigh = (Number(targetCandle.high) + 5).toFixed(4);
    archiveDoc.candles[evalIdx] = { ...targetCandle, high: bumpedHigh, close: bumpedHigh };
    fs.writeFileSync(archivePath, JSON.stringify(archiveDoc, null, 2), 'utf8');

    const driftDataset = (await request(f.app)
      .post(`/api/saved-backtests/${sb1.id}/replay`)
      .send({})
      .expect(200)).body;
    expect(driftDataset.status).toBe('DRIFT_DETECTED');
    expect(driftDataset.checks.datasetHashMatch).toBe(false);
    expect(driftDataset.driftReasons).toContain('DATASET_HASH_CHANGED');
    expect(f.getCandles).not.toHaveBeenCalled();
  });

  it('runs schema-driven matrix sweeps across the catalog and enforces unknown param & <= 64 cell limits', async () => {
    const f = await createPhase7Fixture();

    const matrixRes = (await request(f.app)
      .post('/api/matrix/run')
      .send({
        coins: ['SOL'],
        strategy: 'bb_squeeze_adx@2.0.0-delta',
        timeframe: '15m',
        bars: 40,
        leverage: 3,
        inrPerUsdt: 100,
        stopLossMode: 'PERCENT',
        stopLossValue: 2,
        parameters: { adx_min: 10, adx_rising: false, use_4h_trend: false, cost_gate_mult: 0 },
        parameterGrid: {
          bb_period: [12, 16],
          bb_std: [1.5, 2.0],
        },
      })
      .expect(200)).body;
    expect(matrixRes.cells).toHaveLength(4);
    expect(matrixRes.ranked).toHaveLength(4);
    expect(matrixRes.cells[0].parameters.bb_period).toBe(12);
    expect(matrixRes.cells[0].parameters.bb_std).toBe(1.5);

    const unknownParam = await request(f.app)
      .post('/api/matrix/run')
      .send({
        coins: ['SOL'],
        strategy: 'bb_squeeze_adx@2.0.0-delta',
        timeframe: '15m',
        bars: 40,
        parameterGrid: { non_existent_knob: [1, 2] },
      })
      .expect(400);
    expect(unknownParam.body.error).toBe('INVALID_MATRIX_PARAMETER');

    const overLimit = await request(f.app)
      .post('/api/matrix/run')
      .send({
        coins: ['BTC', 'ETH', 'SOL'],
        strategy: 'bb_squeeze_adx@2.0.0-delta',
        timeframe: '15m',
        bars: 40,
        parameterGrid: {
          bb_period: [10, 12, 14, 16, 18],
          bb_std: [1.2, 1.5, 1.8, 2.0, 2.2],
        },
      })
      .expect(400);
    expect(overLimit.body.error).toBe('MATRIX_CELL_LIMIT');
  });

  it('serves chart series for both bt-... reports and sb-... saved backtests with overlays, markers, trade lines, and downsampling', async () => {
    const f = await createPhase7Fixture();

    const bt = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema-trend',
        bars: 80,
        warmupLookbackBars: 15,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 5,
        inrPerUsdt: 100,
        stopLossMode: 'PERCENT',
        stopLossValue: 2,
        takeProfitMode: 'PERCENT',
        takeProfitValue: 3,
        breakevenAt1R: true,
        parameters: { fastPeriod: 3, slowPeriod: 8 },
      })
      .expect(200)).body;

    const sb = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: bt.runId, name: 'Chart Test Backtest', tags: ['chart'] })
      .expect(201)).body;

    const btChart = (await request(f.app).get(`/api/backtests/${bt.runId}/chart`).expect(200)).body;
    expect(btChart.sourceKind).toBe('RETAINED_REPORT');
    expect(btChart.liveLocked).toBe(true);
    expect(btChart.candles).toHaveLength(80);
    expect(btChart.overlays.some((o: { id: string }) => o.id === 'ema_3')).toBe(true);
    expect(btChart.overlays.some((o: { id: string }) => o.id === 'ema_8')).toBe(true);
    expect(btChart.markers.length).toBeGreaterThan(0);
    expect(btChart.tradeLines.length).toBe(bt.trades.length);
    expect(btChart.tradeLines[0]).toHaveProperty('stopPrice');
    expect(btChart.tradeLines[0]).toHaveProperty('takeProfitPrice');
    expect(btChart.tradeLines[0]).toHaveProperty('liquidationPrice');

    const sbChart = (await request(f.app)
      .get(`/api/backtests/${sb.id}/chart?maxBars=50`)
      .expect(200)).body;
    expect(sbChart.sourceKind).toBe('SAVED_BACKTEST');
    expect(sbChart.sourceId).toBe(sb.id);
    expect(sbChart.window.downsampled).toBe(true);
    expect(sbChart.candles.length).toBeLessThanOrEqual(50);

    const pagedChart = (await request(f.app)
      .get(`/api/backtests/${bt.runId}/chart?offset=5&limit=10`)
      .expect(200)).body;
    expect(pagedChart.window.offset).toBe(5);
    expect(pagedChart.window.returnedBars).toBe(10);
    expect(pagedChart.candles).toHaveLength(10);
  });
});
