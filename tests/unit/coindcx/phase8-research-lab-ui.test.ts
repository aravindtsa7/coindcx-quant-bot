import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STRATEGY_CATALOG } from '../../../src/strategies/core/strategy-catalog';
import { CoinDcxClient } from '../../../src/integration/coindcx/client';
import { createDashboardServer } from '../../../src/dashboard/server';
import { instrument, profile } from './audit-a2-helpers';

const ui = createRequire(path.resolve('package.json'))('./src/dashboard/public/ui-core.js');
const chartMod = createRequire(path.resolve('package.json'))('./src/dashboard/public/research-chart.js');

const appSrc = fs.readFileSync(path.resolve('src/dashboard/public/app.js'), 'utf8');
const researchChartSrc = fs.readFileSync(path.resolve('src/dashboard/public/research-chart.js'), 'utf8');
const strategyLabSrc = fs.readFileSync(path.resolve('src/dashboard/public/strategy-lab.js'), 'utf8');
const executionSrc = fs.readFileSync(path.resolve('src/dashboard/public/execution.js'), 'utf8');
const systemSrc = fs.readFileSync(path.resolve('src/dashboard/public/system.js'), 'utf8');
const indexHtml = fs.readFileSync(path.resolve('src/dashboard/public/index.html'), 'utf8');
const stylesCss = fs.readFileSync(path.resolve('src/dashboard/public/styles.css'), 'utf8');

const cleanups: { root: string; stop?: () => Promise<void> }[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const item of cleanups.splice(0)) {
    if (item.stop) await item.stop();
    fs.rmSync(item.root, { recursive: true, force: true });
  }
});

class MockNode {
  innerHTML = '';
  textContent = '';
  value = '';
  hidden = false;
  checked = false;
  disabled = false;
  open = false;
  className = '';
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners: Record<string, ((e: any) => void)[]> = {};
  width = 0;
  height = 0;
  classSet = new Set<string>();
  classList = {
    toggle: (cls: string, force?: boolean) => {
      const next = force !== undefined ? force : !this.classSet.has(cls);
      if (next) this.classSet.add(cls);
      else this.classSet.delete(cls);
      return next;
    },
    remove: (cls: string) => {
      this.classSet.delete(cls);
    },
    contains: (cls: string) => this.classSet.has(cls),
  };
  setAttribute(k: string, v: string) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attributes.get(k) ?? null;
  }
  addEventListener(name: string, fn: (e: any) => void) {
    this.listeners[name] = this.listeners[name] || [];
    this.listeners[name].push(fn);
  }
  removeEventListener(name: string, fn: (e: any) => void) {
    this.listeners[name] = (this.listeners[name] || []).filter(f => f !== fn);
  }
  focus() {}
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  getBoundingClientRect() {
    return { left: 0, right: 920, top: 0, bottom: 480, width: 920, height: 480 };
  }
  querySelectorAll() {
    return [];
  }
}

function createLabVmFixture(language: 'en' | 'ta' = 'en') {
  const now = 1_795_290_000_000;
  const step = 900_000;
  const candles = Array.from({ length: 60 }, (_, i) => ({
    timeMs: now + i * step,
    open: 100 + i * 0.2,
    high: 102 + i * 0.2,
    low: 99 + i * 0.2,
    close: 101 + i * 0.2,
    volume: 25 + i,
  }));

  const report = {
    runId: 'bt-' + '1'.repeat(24),
    mode: 'BACKTEST',
    pair: 'B-SOL_USDT',
    completedAtIso: new Date(now + 60 * step).toISOString(),
    protectionMode: '1M',
    conversion: { inrPerUsdt: 100, source: 'OPERATOR_FIXED' },
    config: {
      coin: 'SOL',
      strategy: 'bb_squeeze_adx@2.0.0-delta',
      timeframe: '15m',
      bars: 60,
      capitalInr: 10000,
      maxOrderNotionalInr: 20000,
      leverage: 5,
      feeMode: 'maker_maker',
      gstRatePct: 18,
      maxDailyLossPct: 5,
      warmupLookbackBars: 25,
      signalExitTiming: 'NEXT_OPEN',
      slBeforeLiquidation: true,
      walkForwardWindows: 3,
      fundingMode: 'EXCLUDED',
      fundingRateBpsPer8h: 1,
      stopLossMode: 'PERCENT',
      stopLossValue: 2,
      takeProfitMode: 'PERCENT',
      takeProfitValue: 4,
      parameters: { bb_period: 20, adx_min: 20 },
    },
    summary: {
      netPnlInr: 420,
      grossPnlInr: 480,
      totalFeesInr: 60,
      gstInr: 9.15,
      totalFundingInr: 0,
      totalTrades: 3,
      profitFactor: 2.1,
      winRatePct: 66.67,
      maxDrawdownPct: 1.8,
      liquidationCount: 0,
      avgMarginRoiPct: 12.5,
      protectionMode: '1M',
      fundingLabel: 'Excluded',
    },
    diagnostics: {
      signals: 5,
      skippedInPosition: 1,
      skippedCooldown: 0,
      skippedMargin: 0,
      skippedDailyHalt: 0,
      skippedMinNotional: 0,
      skippedRiskBudget: 0,
      skippedAtrWarmup: 0,
      skippedCostGate: 2,
      dailyHalts: 0,
      dailyBreakerKind: 'BACKTEST_MTM_EQUITY_BREAKER',
      filterRejections: { MACRO_4H_200_TREND: 2 },
    },
    unsupportedProviderCapabilities: [
      { capability: 'HISTORICAL_8H_FUNDING_FEED', code: 'UNSUPPORTED_PROVIDER_CAPABILITY', status: 'UNAVAILABLE_UNVERIFIED_DATASET', summary: 'No historical 8h funding feed' },
      { capability: 'MARK_PRICE_1M_TRIGGERS', code: 'UNSUPPORTED_PROVIDER_CAPABILITY', status: 'UNAVAILABLE_UNVERIFIED_DATASET', summary: 'No historical 1m mark triggers' },
    ],
    warmup: { warmupBarsLoaded: 25, historyStartMs: now - 25 * step, evaluationStartMs: now, evaluationEndMs: now + 60 * step },
    walkForward: [
      { index: 1, label: 'WF_1', fromMs: now, toMs: now + 20 * step, bars: 20, totalTrades: 1, netPnlInr: 120, profitFactor: 1.8, winRatePct: 100, maxDrawdownPct: 0.5, returnPct: 1.2 },
      { index: 2, label: 'WF_2', fromMs: now + 20 * step, toMs: now + 40 * step, bars: 20, totalTrades: 1, netPnlInr: 150, profitFactor: 2.0, winRatePct: 100, maxDrawdownPct: 0.7, returnPct: 1.5 },
      { index: 3, label: 'WF_3', fromMs: now + 40 * step, toMs: now + 60 * step, bars: 20, totalTrades: 1, netPnlInr: 150, profitFactor: 2.2, winRatePct: 100, maxDrawdownPct: 1.0, returnPct: 1.5 },
    ],
    assumptions: ['Closed candles only', 'LIVE LOCKED'],
    equityCurve: [
      { timestampMs: now, equityInr: 10000, drawdownPct: 0 },
      { timestampMs: now + 30 * step, equityInr: 10420, drawdownPct: 1.8 },
    ],
    candles,
    trades: [
      {
        tradeId: 'tr-1',
        side: 'LONG',
        entryTimeIso: new Date(now + 2 * step).toISOString(),
        exitTimeIso: new Date(now + 10 * step).toISOString(),
        entryPrice: 101,
        exitPrice: 103,
        quantity: 1,
        grossPnlInr: 200,
        feeInr: 20,
        gstInr: 3,
        netPnlInr: 180,
        exitReason: 'TAKE_PROFIT',
        leverage: 5,
        marginUsedInr: 2000,
        liquidationPrice: 82,
        fundingInr: 0,
        marginRoiPct: 9,
        events: [],
      },
    ],
  };

  const catalog = STRATEGY_CATALOG.map(entry => ({
    ...entry,
    defaultTimeframe: '15m',
    parameterGroups: {
      SIGNAL: entry.parameters.filter(p => p.scope === 'SIGNAL'),
      MACRO_COST: entry.parameters.filter(p => p.scope === 'MACRO_COST'),
      SESSION: entry.parameters.filter(p => p.scope === 'SESSION'),
    },
    defaults: Object.fromEntries(entry.parameters.map(p => [p.key, p.defaultValue])),
    entryRuleSummary: entry.description,
  }));

  const savedBacktestEntry = {
    id: 'sb-' + 'a'.repeat(12),
    name: 'SOL BB Baseline',
    notes: 'Phase 8 curated',
    tags: ['sol', '15m'],
    archived: false,
    sourceRunId: report.runId,
    createdAtMs: now,
    updatedAtMs: now,
    fingerprint: {
      datasetHash: 'b'.repeat(64),
      datasetSource: 'LOCAL_1M_ARCHIVE',
      strategyId: report.config.strategy,
      strategyRevision: 'catalog:2.0.0-delta',
      strategyRevisionId: null,
      paramsHash: 'c'.repeat(64),
      enginePolicyVersion: 'PHASE6_PRACTICAL_RUNNER_V5',
      reportHash: 'd'.repeat(64),
    },
    summary: { ...report.summary, coin: 'SOL', pair: 'B-SOL_USDT', timeframe: '15m', strategy: report.config.strategy },
    report,
  };

  const workspace: any = {
    trackedCoins: ['BTC', 'ETH', 'SOL'],
    settings: { defaultCoin: 'SOL', timezone: 'Asia/Calcutta', language },
    operations: { admissionStopped: false, reason: '' },
    datasets: [],
    savedStrategies: [
      {
        id: 'strategy-000000000001',
        name: 'SOL BB Preset',
        strategy: 'bb_squeeze_adx@2.0.0-delta',
        timeframe: '15m',
        revision: 1,
        parentRevisionId: null,
        archived: false,
        coinAssignment: 'SOL',
        parameters: { bb_period: 20, adx_min: 20 },
        slMode: 'PERCENT',
        slValue: 2,
        tpMode: 'PERCENT',
        tpValue: 4,
        maxOrderNotionalInr: 20000,
        updatedAtMs: now,
      },
    ],
    strategyCatalog: catalog,
    savedBacktests: [savedBacktestEntry],
    paperSessions: [],
    paperOrders: [],
    paperPositions: [],
    alerts: [],
    auditLog: [],
    jobs: [],
    backtestReports: [{ runId: report.runId, mode: 'BACKTEST', savedAtIso: report.completedAtIso, summary: report.summary, config: report.config, pair: report.pair }],
    researchRuns: [],
    busy: null,
    connections: { rest: {}, stream: {}, storage: { local: { status: 'VERIFIED' } } },
  };

  const chartPayload = {
    sourceId: report.runId,
    sourceKind: 'RETAINED_REPORT',
    runId: report.runId,
    pair: report.pair,
    timeframe: '15m',
    strategy: report.config.strategy,
    candles,
    overlays: [
      { id: 'bb_upper', label: 'BB Upper', kind: 'BAND', pane: 'PRICE', colorHint: '#7caaed', points: candles.map(c => ({ timeMs: c.timeMs, value: c.high })) },
      { id: 'rsi_14', label: 'RSI(14)', kind: 'LINE', pane: 'OSCILLATOR', colorHint: '#f2b861', points: candles.map((c, idx) => ({ timeMs: c.timeMs, value: 45 + (idx % 20) })) },
    ],
    markers: [
      { tradeId: 'tr-1', kind: 'ENTRY', side: 'LONG', timeMs: candles[2]!.timeMs, price: 101, label: 'LONG Entry' },
      { tradeId: 'tr-1', kind: 'EXIT', side: 'LONG', timeMs: candles[10]!.timeMs, price: 103, label: 'TAKE_PROFIT', exitReason: 'TAKE_PROFIT', netPnlInr: 180 },
    ],
    tradeLines: [
      { tradeId: 'tr-1', side: 'LONG', entryTimeMs: candles[2]!.timeMs, exitTimeMs: candles[10]!.timeMs, entryPrice: 101, exitPrice: 103, exitReason: 'TAKE_PROFIT', stopPrice: 99, takeProfitPrice: 105, breakevenPrice: null, trailingStopPrice: null, liquidationPrice: 82 },
    ],
    equityCurve: report.equityCurve,
    window: { totalBars: candles.length, returnedBars: candles.length, offset: 0, limit: 60, downsampled: false, downsampleFactor: 1 },
  };

  const elements = new Map<string, MockNode>();
  const element = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, new MockNode());
    return elements.get(selector)!;
  };
  const documentListeners: Record<string, (e: any) => void> = {};
  const windowListeners: Record<string, () => void> = {};
  let replayCounter = 0;

  const fetch = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method || 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    if (url === '/api/workspace') return { ok: true, status: 200, json: async () => structuredClone(workspace) };
    if (url === '/api/status') return { ok: true, status: 200, json: async () => ({ readiness: { shadowReady: false, liveLocked: true }, budget: {} }) };
    if (url === '/api/reports') return { ok: true, status: 200, json: async () => ({ reports: workspace.backtestReports }) };
    if (url === '/api/backtest/run' && method === 'POST') return { ok: true, status: 200, json: async () => structuredClone({ ...report, config: { ...report.config, ...body } }) };
    if (url.startsWith('/api/backtests/') && url.endsWith('/chart')) return { ok: true, status: 200, json: async () => structuredClone(chartPayload) };
    if (url.startsWith('/api/saved-backtests') && method === 'GET') {
      if (url === `/api/saved-backtests/${savedBacktestEntry.id}`) return { ok: true, status: 200, json: async () => structuredClone(savedBacktestEntry) };
      return { ok: true, status: 200, json: async () => ({ savedBacktests: structuredClone(workspace.savedBacktests), total: workspace.savedBacktests.length }) };
    }
    if (url === '/api/saved-backtests' && method === 'POST') {
      const created = { ...structuredClone(savedBacktestEntry), id: 'sb-' + 'e'.repeat(12), name: body.name, tags: body.tags || [] };
      workspace.savedBacktests.push(created);
      return { ok: true, status: 201, json: async () => created };
    }
    if (url.startsWith('/api/saved-backtests/') && method === 'PATCH') {
      Object.assign(savedBacktestEntry, body);
      return { ok: true, status: 200, json: async () => structuredClone(savedBacktestEntry) };
    }
    if (url === '/api/saved-backtests/compare' && method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          baselineId: body.ids[0],
          entries: body.ids.map((id: string) => ({ id, name: id, summary: report.summary })),
          deltasFromBaseline: body.ids.map((_: string, i: number) => ({ netPnlDeltaInr: i === 0 ? 0 : 50 })),
        }),
      };
    }
    if (url.endsWith('/replay') && method === 'POST') {
      replayCounter++;
      const status = replayCounter === 1 ? 'EXACT_MATCH' : 'DRIFT_DETECTED';
      return {
        ok: true,
        status: 200,
        json: async () => ({
          savedBacktestId: savedBacktestEntry.id,
          status,
          driftReasons: status === 'EXACT_MATCH' ? [] : ['STRATEGY_REVISION_CHANGED'],
          checks: {
            datasetHashMatch: true,
            strategyRevisionMatch: status === 'EXACT_MATCH',
            enginePolicyVersionMatch: true,
            paramsHashMatch: true,
            reportHashMatch: status === 'EXACT_MATCH',
          },
        }),
      };
    }
    if (url.endsWith('/duplicate') && method === 'POST') {
      if (url.includes('/saved-backtests/')) {
        const dup = { ...structuredClone(savedBacktestEntry), id: 'sb-' + 'f'.repeat(12), name: `${savedBacktestEntry.name} (Copy)` };
        workspace.savedBacktests.push(dup);
        return { ok: true, status: 201, json: async () => dup };
      }
      const dupS = { ...structuredClone(workspace.savedStrategies[0]), id: 'strategy-dup', name: 'SOL BB Preset (Copy)', revision: 1 };
      workspace.savedStrategies.push(dupS);
      return { ok: true, status: 201, json: async () => dupS };
    }
    if (url.startsWith('/api/saved-backtests/') && method === 'DELETE') {
      if (url.includes('archive=true')) savedBacktestEntry.archived = true;
      else workspace.savedBacktests = workspace.savedBacktests.filter((s: any) => s.id !== savedBacktestEntry.id);
      return { ok: true, status: 200, json: async () => ({ deleted: !url.includes('archive=true'), archived: url.includes('archive=true') }) };
    }
    if (url.startsWith('/api/strategies/') && url.endsWith('/revisions')) {
      return { ok: true, status: 200, json: async () => ({ strategyId: 'strategy-000000000001', revisions: workspace.savedStrategies }) };
    }
    if (url.startsWith('/api/strategies/') && method === 'PUT') {
      const updated = { ...workspace.savedStrategies[0], ...body, revision: (workspace.savedStrategies[0].revision || 1) + 1 };
      workspace.savedStrategies[0] = updated;
      return { ok: true, status: 200, json: async () => updated };
    }
    if (url.endsWith('/restore-defaults') || url.endsWith('/archive')) {
      const updated = { ...workspace.savedStrategies[0], archived: body.archived ?? false, revision: (workspace.savedStrategies[0].revision || 1) + 1 };
      workspace.savedStrategies[0] = updated;
      return { ok: true, status: 200, json: async () => updated };
    }
    if (url === '/api/matrix/run' && method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ id: 'matrix-1', cells: [], ranked: [], fundingLabel: 'Excluded' }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });

  const location = { hash: '#backtest' };
  const window: any = { WorkspaceUI: ui, addEventListener: (k: string, fn: () => void) => { windowListeners[k] = fn; } };
  const document = {
    title: '',
    documentElement: { lang: language },
    querySelector: element,
    querySelectorAll: () => [],
    addEventListener: (k: string, fn: (e: any) => void) => { documentListeners[k] = fn; },
  };
  class TestFormData {
    constructor(readonly form: { values: Record<string, string> }) {}
    entries() {
      return Object.entries(this.form.values)[Symbol.iterator]();
    }
  }
  const context = vm.createContext({
    window,
    document,
    location,
    fetch,
    history: { replaceState: () => undefined },
    URLSearchParams,
    Intl,
    Date,
    setTimeout,
    clearTimeout,
    FormData: TestFormData,
  });
  vm.runInContext(researchChartSrc, context);
  vm.runInContext(strategyLabSrc, context);
  vm.runInContext(executionSrc, context);
  vm.runInContext(systemSrc, context);
  vm.runInContext(appSrc, context);

  return {
    element,
    location,
    fetch,
    workspace,
    documentListeners,
    windowListeners,
    candles,
    chartPayload,
    clickLab: (labAction: string, extra: Record<string, string> = {}) => {
      const btn = new MockNode();
      btn.dataset = { lab: labAction, ...extra };
      documentListeners['click']!({ target: { closest: (sel: string) => (sel === '[data-lab]' ? btn : null) } });
      return btn;
    },
    submitForm: (id: string, values: Record<string, string>, dataset: Record<string, string> = {}) => {
      const preventDefault = vi.fn();
      documentListeners['submit']!({ target: { id, dataset, values }, submitter: new MockNode(), preventDefault });
      return preventDefault;
    },
  };
}

describe('Phase 8: Offline Candlestick Chart & Unified 2-Column Research Lab UI', () => {
  it('enforces zero external CDNs across public assets, preserves CSP on GET /, and keeps 42 screens / 5 groups / 18 nav links', async () => {
    for (const content of [stylesCss, appSrc, researchChartSrc, strategyLabSrc]) {
      expect(content).not.toMatch(/https?:\/\//i);
    }
    expect(indexHtml.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//i);
    expect(ui.screens).toHaveLength(42);
    expect(ui.nav).toHaveLength(5);
    const navLinks = ui.nav.flatMap((g: [string, unknown[]]) => g[1]);
    expect(navLinks).toHaveLength(18);
    expect(ui.screens.some((s: { id: string }) => s.id === 'results')).toBe(true);
    expect(ui.screens.some((s: { id: string }) => s.id === 'ledger')).toBe(true);

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coindcx-phase8-csp-'));
    const client = Object.assign(new CoinDcxClient(), { getCandles: async () => [] });
    vi.spyOn(client, 'getInrFuturesInstrument').mockResolvedValue(instrument('SOL'));
    const server = await createDashboardServer({
      client,
      profiles: ['BTC', 'ETH', 'SOL'].map(profile),
      clock: { nowMs: () => 1_795_290_000_000 },
      reportDirectory: root,
      budgetStats: () => ({}),
      readSettlementConversion: vi.fn(async () => { throw new Error('NO_FX'); }),
    });
    cleanups.push({ root, stop: server.stop });

    const htmlRes = await request(server.app).get('/').expect(200);
    expect(htmlRes.headers['content-security-policy']).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    );
    expect(htmlRes.text).toContain('/research-chart.js');
    expect(htmlRes.text).toContain('/strategy-lab.js');
    await request(server.app).get('/research-chart.js').expect(200);
    await request(server.app).get('/strategy-lab.js').expect(200);
  });

  it('has complete EN/TA translations for every new Phase 8 & Research Setup label and renders Tamil in Research Lab', async () => {
    for (const key of [...ui.phase8I18nKeys, ...ui.researchSetupI18nKeys]) {
      const translated = ui.translate(key, 'ta');
      expect(translated, key).toBeTruthy();
      expect(translated, key).not.toBe(key);
    }

    const f = createLabVmFixture('ta');
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain(ui.translate('Backtest setup', 'ta')));
    const markup = f.element('#view').innerHTML;
    expect(markup).toContain(ui.translate('Configure your research', 'ta'));
    expect(markup).toContain(ui.translate('Advanced settings', 'ta'));
    expect(markup).toContain(ui.translate('Run backtest', 'ta'));
    expect(markup).toContain(ui.translate('Max Daily Loss % · Backtest MTM Daily Breaker', 'ta'));
  });

  it('renders offline interactive canvas chart, computes viewports, toggles overlays/trade-lines/fullscreen, and handles empty state', () => {
    const emptyHost = new MockNode();
    chartMod.mount(emptyHost, { candles: [] });
    expect(emptyHost.innerHTML).toContain('Candlestick Chart');

    const canvas = new MockNode();
    const calls: string[] = [];
    (canvas as any).getContext = () => ({
      save() { calls.push('save'); },
      restore() { calls.push('restore'); },
      scale() {},
      fillRect() { calls.push('fillRect'); },
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() { calls.push('stroke'); },
      fill() {},
      arc() {},
      closePath() {},
      fillText() {},
      setLineDash() {},
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
    });
    const legendBtn = new MockNode();
    legendBtn.dataset = { chartOverlay: 'bb_upper' };
    const ctrlBtn = new MockNode();
    const tooltip = new MockNode();
    const rangeLabel = new MockNode();
    const shell = new MockNode();

    const f = createLabVmFixture('en');
    const host: any = {
      innerHTML: '',
      listeners: {} as Record<string, (e: any) => void>,
      addEventListener(name: string, fn: (e: any) => void) {
        this.listeners[name] = fn;
      },
      removeEventListener() {},
      querySelector(sel: string) {
        if (sel === '[data-rc-root]') return shell;
        if (sel === '.rc-canvas') return canvas;
        if (sel === '.rc-tooltip') return tooltip;
        if (sel === '[data-rc-range]') return rangeLabel;
        return null;
      },
    };

    const mounted = chartMod.mount(host, f.chartPayload, { timezone: 'UTC', t: (s: string) => s });
    expect(host.innerHTML).toContain('rc-canvas');
    expect(host.innerHTML).toContain('BB Upper');
    expect(host.innerHTML).toContain('RSI(14)');
    expect(calls).toContain('fillRect');
    expect(calls).toContain('stroke');

    const tip = chartMod.formatTooltipData(mounted.state, 2);
    expect(tip.open).toBeTruthy();
    expect(tip.markers).toHaveLength(1);
    expect(tip.markers[0].kind).toBe('ENTRY');

    // Toggle overlay off via legend pill
    host.listeners['click']!({ target: { closest: (s: string) => (s === '[data-chart-overlay]' ? legendBtn : null) } });
    expect(mounted.state.hiddenOverlays.has('bb_upper')).toBe(true);

    // Zoom in + Fullscreen + Trade lines toggle
    ctrlBtn.dataset = { chartCtrl: 'zoom-in' };
    host.listeners['click']!({ target: { closest: (s: string) => (s === '[data-chart-ctrl]' ? ctrlBtn : null) } });
    expect(mounted.state.endIdx - mounted.state.startIdx).toBeLessThan(60);

    ctrlBtn.dataset = { chartCtrl: 'fullscreen' };
    host.listeners['click']!({ target: { closest: (s: string) => (s === '[data-chart-ctrl]' ? ctrlBtn : null) } });
    expect(mounted.state.fullscreen).toBe(true);
    expect(shell.classSet.has('rc-fullscreen')).toBe(true);

    ctrlBtn.dataset = { chartCtrl: 'trade-lines' };
    host.listeners['click']!({ target: { closest: (s: string) => (s === '[data-chart-ctrl]' ? ctrlBtn : null) } });
    expect(mounted.state.showTradeLines).toBe(false);

    // Wheel zoom and crosshair hover
    canvas.listeners['wheel']![0]!({ deltaY: -100, clientX: 400, preventDefault() {} });
    canvas.listeners['pointermove']![0]!({ clientX: 300 });
    expect(tooltip.hidden).toBe(false);
    expect(tooltip.innerHTML).toContain('O ');

    mounted.destroy();
  });

  it('mounts unified 2-column Research Lab with all 46 strategies, inline drawer, stale banner, 8 tabs, and Curated Saved Results + Phase 9 hook', async () => {
    const f = createLabVmFixture('en');
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('research-lab'));
    const initialHtml = f.element('#view').innerHTML;

    // 46 strategies present + disambiguation + Delta setup rail + inline collapsible drawer + disabled capabilities
    expect(initialHtml).toContain('supertrend_donchian_trend');
    expect(initialHtml).toContain('bb_squeeze_adx@2.0.0-delta');
    expect(initialHtml).toContain('Supertrend Trend (delta_supertrend)');
    expect(initialHtml).toContain('SuperTrend (CoinDCX Legacy) (supertrend)');
    expect(initialHtml).toContain('data-lab="new-strategy-modal"');
    expect(initialHtml).toContain('data-lab="open-strategy-modal"');
    expect(initialHtml).toContain('id="strategy-rule-hint"');
    expect(initialHtml).toContain('id="adv-summary-strip"');
    expect(initialHtml).toContain('data-lab="select-tf" data-tf="1h"');
    expect(initialHtml).toContain('data-lab="select-risk" data-risk="2"');
    expect(initialHtml).toContain('value="50000"');
    expect(initialHtml).toContain('name="strictRiskLotCap" checked');
    expect(initialHtml).toContain('name="windowAnchor"');
    expect(initialHtml).toMatch(/<section id="advanced-settings-drawer" class="advanced-drawer" hidden>/);
    expect(initialHtml).not.toMatch(/<dialog[^>]+id="advanced-settings-drawer"/);
    expect(initialHtml).toContain('Historical 8h Funding Feed');
    expect(initialHtml).toContain('Mark-Price 1m Triggers');
    expect(initialHtml).toContain('UNSUPPORTED_PROVIDER_CAPABILITY');
    expect(initialHtml).toContain('<select name="triggerSource"><option value="TRADE" selected>trade</option><option value="MARK" disabled');
    expect(initialHtml).toContain('Max Daily Loss % · Backtest MTM Daily Breaker');

    // Mock drawer snapshot inputs & setup form values cleanly before Cancel / Apply tests
    const levInp = new MockNode() as any;
    levInp.name = 'leverage';
    levInp.value = '10';
    const strictChk = new MockNode() as any;
    strictChk.name = 'strictRiskLotCap';
    strictChk.type = 'checkbox';
    strictChk.checked = true;
    const tfHidden = new MockNode() as any;
    tfHidden.name = 'timeframe';
    tfHidden.value = '1h';
    const riskInp = new MockNode() as any;
    riskInp.name = 'riskPerTradePct';
    riskInp.value = '2';
    const mockFormValues: Record<string, string> = { leverage: '10', stopLossMode: 'PERCENT', stopLossValue: '2', takeProfitMode: 'PERCENT', takeProfitValue: '5', feeMode: 'maker_maker', trailingAtrMult: '2.5', slippageBps: '0', maxDailyLossPct: '5', windowAnchor: 'LATEST_CANDLE', signalExitTiming: 'NEXT_OPEN', slBeforeLiquidation: 'true', walkForwardWindows: '3', warmupLookbackBars: '' };
    const backtestFormEl = f.element('#backtest-form') as any;
    backtestFormEl.values = mockFormValues;
    backtestFormEl.querySelectorAll = (sel: string) => (sel.includes('input') ? [levInp, strictChk] : []);
    backtestFormEl.querySelector = () => null;
    backtestFormEl.elements = { namedItem: (n: string) => ({ leverage: levInp, strictRiskLotCap: strictChk, timeframe: tfHidden, riskPerTradePct: riskInp } as Record<string, any>)[n] || null };
    (f.element('#advanced-settings-drawer') as any).querySelectorAll = (sel: string) => (sel.includes('input') ? [levInp, strictChk] : []);

    // Toggle inline Advanced Settings drawer cleanly, mutate, Cancel reverts, then re-open & Apply commits
    const toggleBtn = f.clickLab('toggle-advanced');
    expect(f.element('#advanced-settings-drawer').hidden).toBe(false);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

    levInp.value = '15';
    strictChk.checked = false;
    f.clickLab('cancel-advanced');
    expect(levInp.value).toBe('10');
    expect(strictChk.checked).toBe(true);
    expect(f.element('#advanced-settings-drawer').hidden).toBe(true);

    // Select TF pill, Risk pill, and Custom Period range toggle
    f.clickLab('select-tf', { tf: '30m' });
    expect(tfHidden.value).toBe('30m');
    f.clickLab('select-risk', { risk: '5' });
    expect(riskInp.value).toBe('5');
    f.element('#custom-period-range').hidden = true;
    mockFormValues.periodPreset = 'custom';
    f.documentListeners['change']!({ target: { name: 'periodPreset', value: 'custom', form: backtestFormEl, dataset: { labChange: 'period-preset' }, matches: () => false } });
    expect(f.element('#custom-period-range').hidden).toBe(false);

    // Open & Apply commits updated drawer state and closes drawer
    f.clickLab('toggle-advanced');
    levInp.value = '8';
    mockFormValues.leverage = '8';
    f.clickLab('apply-advanced');
    expect(f.element('#advanced-settings-drawer').hidden).toBe(true);

    // Submit backtest -> renders inline KPIs, chart host, stale banner (hidden), and all 8 tabs
    f.submitForm('backtest-form', {
      coin: 'SOL',
      selection: 'bb_squeeze_adx@2.0.0-delta',
      timeframe: '15m',
      lookbackMode: 'DAYS',
      days: '7',
      fromDate: '2026-01-01',
      toDate: '2026-01-08',
      bars: '60',
      capitalInr: '10000',
      maxOrderNotionalInr: '20000',
      leverage: '5',
      stopLossMode: 'PERCENT',
      stopLossValue: '2',
      takeProfitMode: 'PERCENT',
      takeProfitValue: '4',
      feeMode: 'maker_maker',
      warmupLookbackBars: '25',
      maxDailyLossPct: '5',
      signalExitTiming: 'NEXT_OPEN',
      slBeforeLiquidation: 'true',
      walkForwardWindows: '3',
      takerFeeBps: '5',
      makerFeeBps: '2',
      slippageBps: '2',
      spreadBps: '1',
      stopSlippageBps: '5',
    });
    await vi.waitFor(() => {
      const err = f.element('#notice');
      if (err.className === 'error' && err.textContent) throw new Error('NOTICE_ERROR: ' + err.textContent);
      expect(f.element('#view').innerHTML).toContain('Name &amp; Save Backtest');
    });
    expect(f.element('#view').innerHTML).toContain('<div id="stale-preview-banner" class="callout stale-banner" hidden>');
    f.element('#stale-preview-banner').hidden = true;
    expect(f.element('#research-chart-host').innerHTML).toContain('rc-canvas');

    // Editing a setup field triggers Stale Preview banner
    f.documentListeners['change']!({ target: { name: 'leverage', value: '8', form: { id: 'backtest-form', values: {}, querySelector: () => null }, dataset: {}, matches: () => false } });
    expect(f.element('#stale-preview-banner').hidden).toBe(false);

    // Verify Blocked & Diagnostics + Walk-Forward + Saved Results tabs
    f.clickLab('tab', { tab: 'diagnostics' });
    expect(f.element('#view').innerHTML).toContain('Cost-Gate Skips');
    expect(f.element('#view').innerHTML).toContain('MACRO_4H_200_TREND');

    f.clickLab('tab', { tab: 'walkforward' });
    expect(f.element('#view').innerHTML).toContain('WF_1');
    expect(f.element('#view').innerHTML).toContain('WF_3');

    // Save result -> switches to Saved Results tab + supports Replay (EXACT_MATCH & DRIFT_DETECTED), Compare, Metadata PATCH & disabled Phase 9 hook
    f.submitForm('save-backtest-form', { name: 'Curated Phase 8 Run', tags: 'sol, phase8', notes: 'test' });
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('Curated Phase 8 Run'));
    expect(f.element('#view').innerHTML).toContain('Deploy to Paper');
    expect(f.element('#view').innerHTML).toMatch(/<button type="button"[^>]*data-lab="check-paper-eligibility"/);

    const savedId = f.workspace.savedBacktests[0].id;
    f.clickLab('replay-saved', { id: savedId });
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('EXACT_MATCH'));

    f.clickLab('replay-saved', { id: savedId });
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('DRIFT_DETECTED'));
    expect(f.element('#view').innerHTML).toContain('STRATEGY_REVISION_CHANGED');

    // Open Strategy Lab modal from #backtest
    f.clickLab('open-strategy-modal');
    expect(f.element('#strategy-lab-dialog').open).toBe(true);
    expect(f.element('#strategy-lab-modal-body').innerHTML).toContain('Apply to Backtest');
  });

  it('supports 46-strategy Library (#strategies), grouped Builder revisions (#builder), and <= 64 cell Matrix (#matrix)', async () => {
    const f = createLabVmFixture('en');
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('research-lab'));

    f.location.hash = '#strategies';
    f.windowListeners['hashchange']!();
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('Authoritative Catalog (46 / 46 strategies)'));
    expect(f.element('#view').innerHTML).toContain('SOL BB Preset');
    expect(f.element('#view').innerHTML).toContain('v1');

    f.clickLab('view-revisions', { id: 'strategy-000000000001' });
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('Revision History'));

    f.location.hash = '#builder';
    f.windowListeners['hashchange']!();
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('Coin Assignment'));

    f.location.hash = '#matrix';
    f.windowListeners['hashchange']!();
    await vi.waitFor(() => expect(f.element('#view').innerHTML).toContain('Schema Parameter Grid'));
    expect(f.element('#view').innerHTML).toContain('Cells: 1 / 64');
  });
});
