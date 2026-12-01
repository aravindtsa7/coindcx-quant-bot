import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Decimal } from '../../../src/core/decimal/decimal';
import { CoinDcxClient } from '../../../src/integration/coindcx/client';
import { createDashboardServer } from '../../../src/dashboard/server';
import { evaluateSavedBacktestPaperEligibility } from '../../../src/dashboard/paper-eligibility';
import type { SavedBacktestEntry } from '../../../src/dashboard/saved-backtests-store';
import { evidenceDigest } from '../../../src/dashboard/evidence';
import { WorkspaceStore } from '../../../src/dashboard/workspace-store';
import { parseBacktestConfig } from '../../../src/integration/coindcx/live/practical-backtest-runner';
import { readBotSettlementConversion } from '../../../src/integration/coindcx/live/practical-bot-evaluation';
import type { HistoricalCandleQuery } from '../../../src/market-data/rest-candle-reader';
import { instrument, profile } from './audit-a2-helpers';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const MINUTE_MS = 60_000;
const BASE_NOW_MS = START_MS + 2400 * MINUTE_MS;

const cleanups: { root: string; stop?: () => Promise<void> }[] = [];

async function createPhase9Fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coindcx-phase9-'));
  let nowMs = BASE_NOW_MS;

  const getCandles = vi.fn(async (q: HistoricalCandleQuery) => {
    const stepMs = Number(q.resolution) * MINUTE_MS;
    const count = Math.max(0, Math.floor((q.to - q.from + 1) / stepMs));
    return Array.from({ length: count }, (_, idx) => {
      const openTimeMs = q.from + idx * stepMs;
      const minuteIdx = Math.floor((openTimeMs - START_MS) / MINUTE_MS);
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
  vi.spyOn(client, 'getInrFuturesInstrument').mockImplementation(async (pair: string) => {
    const match = /^B-([A-Z0-9]+)_USDT$/.exec(pair);
    return {
      ...instrument(match?.[1] ?? 'SOL'),
      minNotional: new Decimal(6),
      unitContractValue: new Decimal(1),
      quantityIncrement: new Decimal('.0001'),
      minQuantity: new Decimal('.0001'),
      minTradeSize: new Decimal('.0001'),
      priceIncrement: new Decimal('.0001'),
      dynamicPositionLeverageTiers: [{ leverage: new Decimal(20), maxPositionSizeUsdt: new Decimal(5000) }],
    };
  });

  const readSettlementConversion = vi.fn(async () =>
    readBotSettlementConversion(
      [
        {
          symbol: 'USDTINR',
          margin_currency_short_name: 'INR',
          target_currency_short_name: 'USDT',
          conversion_price: '100',
          last_updated_at: nowMs - 1000,
        },
      ],
      nowMs,
    ),
  );

  const server = await createDashboardServer({
    client,
    profiles: ['BTC', 'ETH', 'SOL'].map(profile),
    clock: { nowMs: () => nowMs },
    reportDirectory: root,
    budgetStats: () => ({}),
    readSettlementConversion,
  });

  cleanups.push({ root, stop: server.stop });
  return {
    ...server,
    root,
    advanceClock(ms: number) {
      nowMs += ms;
    },
  };
}

class FakeElement {
  public readonly tagName: string;
  public id = '';
  public className = '';
  public dataset: Record<string, string> = {};
  public value = '';
  public name = '';
  public type = 'text';
  public checked = false;
  public disabled = false;
  public hidden = false;
  public style: Record<string, string> = {};
  public form: FakeElement | null = null;
  public elementsMap = new Map<string, FakeElement>();
  public readonly attributes = new Map<string, string>();
  public readonly listeners = new Map<string, ((event: unknown) => unknown)[]>();
  public readonly classList = {
    add: (cls: string) => {
      if (!this.className.split(/\s+/).includes(cls)) this.className = `${this.className} ${cls}`.trim();
    },
    remove: (cls: string) => {
      this.className = this.className.split(/\s+/).filter((c) => c && c !== cls).join(' ');
    },
    toggle: (cls: string) => {
      if (this.classList.contains(cls)) {
        this.classList.remove(cls);
        return false;
      }
      this.classList.add(cls);
      return true;
    },
    contains: (cls: string) => this.className.split(/\s+/).includes(cls),
  };
  public parent: FakeElement | null = null;
  public children: FakeElement[] = [];
  private _innerHTML = '';

  public constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  public get innerHTML(): string {
    return this._innerHTML;
  }

  public set innerHTML(val: string) {
    this._innerHTML = String(val ?? '');
    this.children = [];
    this.parseDescendants(this._innerHTML);
  }

  public get textContent(): string {
    return this._innerHTML.replace(/<[^>]+>/g, '');
  }

  public set textContent(val: string) {
    this._innerHTML = String(val ?? '');
    this.children = [];
  }

  public get elements() {
    const map = this.elementsMap;
    return {
      namedItem: (name: string) => map.get(name) ?? null,
    };
  }

  public setAttribute(k: string, v: string): void {
    this.attributes.set(k, String(v));
    if (k === 'id') this.id = String(v);
    if (k === 'class') this.className = String(v);
    if (k === 'disabled') this.disabled = true;
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }

  public getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  public addEventListener(type: string, fn: (e: unknown) => unknown): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  public appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  public scrollIntoView(): void {
    // no-op
  }

  public focus(): void {
    // no-op
  }

  public showModal(): void {
    this.open = true;
  }

  public close(): void {
    this.open = false;
  }

  public open = false;

  public matches(selector: string): boolean {
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    if (selector.startsWith('[')) {
      const parts = selector.match(/\[[a-z0-9-]+(?:="[^"]*")?\]/gi);
      if (parts && parts.join('') === selector) {
        return parts.every((part) => {
          const m = /^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(part)!;
          const val = this.attributes.get(m[1]!);
          return m[2] === undefined ? val !== undefined : val === m[2];
        });
      }
    }
    return this.tagName === selector.toUpperCase();
  }

  public closest(selector: string): FakeElement | null {
    if (this.matches(selector)) return this;
    let cur = this.parent;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parent;
    }
    return null;
  }

  public querySelector(selector: string): FakeElement | null {
    for (const child of this.allDescendants()) {
      if (child.matches(selector)) return child;
    }
    return null;
  }

  public querySelectorAll(selector: string): FakeElement[] {
    return this.allDescendants().filter((child) => child.matches(selector));
  }

  private allDescendants(): FakeElement[] {
    const out: FakeElement[] = [];
    for (const child of this.children) {
      out.push(child, ...child.allDescendants());
    }
    return out;
  }

  private parseDescendants(html: string): void {
    // Parse interactive forms, buttons, and inputs so tests can click/submit rendered controls cleanly.
    const formRegex = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
    let formMatch: RegExpExecArray | null;
    while ((formMatch = formRegex.exec(html)) !== null) {
      const formEl = new FakeElement('form');
      applyAttrString(formEl, formMatch[1]!);
      formEl.parent = this;
      const body = formMatch[2]!;
      const fieldRegex = /<(input|select|textarea|button)\b([^>]*)(?:>([\s\S]*?)<\/\1>|\/?>)/gi;
      let fieldMatch: RegExpExecArray | null;
      while ((fieldMatch = fieldRegex.exec(body)) !== null) {
        const ctrl = new FakeElement(fieldMatch[1]!);
        applyAttrString(ctrl, fieldMatch[2]!);
        ctrl.form = formEl;
        ctrl.parent = formEl;
        if (ctrl.name) formEl.elementsMap.set(ctrl.name, ctrl);
        formEl.children.push(ctrl);
      }
      this.children.push(formEl);
    }

    const standaloneBtnRegex = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
    let btnMatch: RegExpExecArray | null;
    while ((btnMatch = standaloneBtnRegex.exec(html)) !== null) {
      const btn = new FakeElement('button');
      applyAttrString(btn, btnMatch[1]!);
      btn.parent = this;
      this.children.push(btn);
    }
  }
}

function applyAttrString(el: FakeElement, attrs: string): void {
  const attrRegex = /([a-z0-9-]+)(?:="([^"]*)")?/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(attrs)) !== null) {
    const key = m[1]!;
    const val = m[2] ?? '';
    if (key === 'disabled') el.disabled = true;
    else if (key === 'name') el.name = val;
    else if (key === 'value') el.value = val;
    else if (key === 'type') el.type = val;
    else el.setAttribute(key, val);
  }
}

function mountPhase9Ui(app: unknown) {
  const elements = new Map<string, FakeElement>();
  const getOrCreate = (id: string, tag = 'div'): FakeElement => {
    const clean = id.replace(/^#/, '');
    let el = elements.get(clean);
    if (!el) {
      el = new FakeElement(tag);
      el.id = clean;
      elements.set(clean, el);
    }
    return el;
  };
  for (const id of [
    'main', 'view', 'nav', 'navigation', 'sidebar', 'subtitle', 'title', 'toast', 'notice', 'connection',
    'connection-notice', 'connection-dot', 'connection-label', 'source-badge', 'admission-badge',
    'screen-label', 'page-title', 'page-description', 'footer-screen', 'screen-jumper', 'subtabs',
    'refresh-workspace', 'index-search', 'screen-index-list', 'header-actions', 'evidence-dialog', 'evidence-title',
    'evidence-content', 'stop-dialog', 'stop-reason', 'stop-dialog-status', 'stop-cancel',
    'confirm-stop', 'screen-index', 'catalog-dialog', 'catalog-query', 'catalog-results',
    'history-dialog', 'history-fields', 'strategy-lab-dialog', 'strategy-lab-modal-body',
  ]) {
    getOrCreate(id, id.includes('dialog') || id === 'screen-index' ? 'dialog' : 'div');
  }
  const extraClassElements = new Map<string, FakeElement>([
    ['.mobile-menu', getOrCreate('mobile-menu-btn', 'button')],
  ]);

  const docListeners = new Map<string, ((e: unknown) => unknown)[]>();
  const winListeners = new Map<string, ((e: unknown) => unknown)[]>();
  const docEl = Object.assign(new FakeElement('html'), { lang: 'en' });

  let currentHash = '#backtest';
  const locationObj = {
    get hash() {
      return currentHash;
    },
    set hash(val: string) {
      currentHash = val.startsWith('#') ? val : `#${val}`;
      for (const fn of winListeners.get('hashchange') ?? []) {
        fn({ type: 'hashchange' });
      }
    },
  };

  const documentObj = {
    documentElement: docEl,
    querySelector: (selector: string): FakeElement | null => {
      if (selector.startsWith('#')) return elements.get(selector.slice(1)) ?? null;
      return extraClassElements.get(selector) ?? getOrCreate('view').querySelector(selector);
    },
    querySelectorAll: (selector: string): FakeElement[] => {
      const selectors = selector.split(',').map((s) => s.trim()).filter(Boolean);
      const out: FakeElement[] = [];
      for (const sel of selectors) {
        if (sel.startsWith('#view ')) {
          out.push(...getOrCreate('view').querySelectorAll(sel.slice(6).trim()));
        } else if (sel.startsWith('#history-form ')) {
          out.push(...getOrCreate('history-form').querySelectorAll(sel.slice(14).trim()));
        } else {
          out.push(...getOrCreate('view').querySelectorAll(sel));
        }
      }
      return out;
    },
    createElement: (tag: string) => new FakeElement(tag),
    addEventListener: (type: string, fn: (e: unknown) => unknown) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    body: { dataset: {} as Record<string, string> },
  };

  const sandbox: Record<string, unknown> = {
    location: locationObj,
    history: { replaceState: (_s: unknown, _t: string, url?: string) => { if (typeof url === 'string' && url.includes('#')) currentHash = url.slice(url.indexOf('#')); } },
    addEventListener: (type: string, fn: (e: unknown) => unknown) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    fetch: async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
      const method = (init?.method || 'GET').toLowerCase() as 'get' | 'post' | 'patch' | 'delete';
      const req = (request(app as never)[method](url) as request.Test);
      if (init?.body) {
        req.set('content-type', 'application/json').send(JSON.parse(init.body));
      }
      const res = await req;
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        text: async () => (typeof res.text === 'string' ? res.text : JSON.stringify(res.body)),
        json: async () => res.body,
      };
    },
    URL: Object.assign(URL, { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} }),
    URLSearchParams,
    requestAnimationFrame: (cb: () => void) => cb(),
    ResizeObserver: class { observe() {} disconnect() {} },
    document: documentObj,
    localStorage: { getItem: () => null, setItem: () => {} },
    navigator: {},
    setTimeout,
    clearTimeout,
    FormData: class {
      private readonly entriesList: [string, string][] = [];
      public constructor(form: FakeElement) {
        for (const [k, el] of form.elementsMap.entries()) {
          this.entriesList.push([k, el.value]);
        }
      }
      public entries() {
        return this.entriesList.values();
      }
    },
  };
  sandbox['window'] = sandbox;
  sandbox['globalThis'] = sandbox;
  const ctx = vm.createContext(sandbox);
  const windowObj = sandbox;

  const publicDir = path.resolve(__dirname, '../../../src/dashboard/public');
  for (const script of ['ui-core.js', 'system.js', 'execution.js', 'research-chart.js', 'strategy-lab.js', 'app.js']) {
    const code = fs.readFileSync(path.join(publicDir, script), 'utf8');
    vm.runInContext(code, ctx, { filename: script });
  }

  const dispatchDoc = async (type: string, target: FakeElement | null) => {
    if (!target) throw new Error(`Missing target for ${type}`);
    const event = {
      target,
      submitter: target.querySelector?.('button[type="submit"]') ?? null,
      preventDefault: () => {},
    };
    for (const fn of docListeners.get(type) ?? []) {
      fn(event);
    }
    await new Promise((r) => setTimeout(r, 40));
  };

  return {
    ctx,
    windowObj,
    view: () => getOrCreate('view'),
    async click(selector: string) {
      const el = getOrCreate('view').querySelector(selector);
      await dispatchDoc('click', el);
    },
    async submitForm(selector: string, overrides: Record<string, string> = {}) {
      const form = getOrCreate('view').querySelector(selector);
      if (!form) throw new Error(`Form not found: ${selector}`);
      for (const [k, v] of Object.entries(overrides)) {
        const input = form.elementsMap.get(k);
        if (input) input.value = v;
      }
      await dispatchDoc('submit', form);
    },
  };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const next = cleanups.pop()!;
    await next.stop?.().catch(() => {});
    fs.rmSync(next.root, { recursive: true, force: true });
  }
});

describe('Phase 9: Saved-Result to Paper Eligibility Integration', () => {
  it('evaluates eligibility, deploys eligible CoinDCX Phase 10 and Futures Event saved backtests with immutable lineage, and steps both cleanly in Paper Engine', async () => {
    const f = await createPhase9Fixture();

    const btCoindcx = (await request(f.app)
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

    const sbCoindcx = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btCoindcx.runId, name: 'SOL EMA Eligible', tags: ['sol'] })
      .expect(201)).body;

    const btFutures = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'ETH',
        timeframe: '15m',
        strategy: 'bb_squeeze_adx',
        fromMs: BASE_NOW_MS - 60 * 15 * MINUTE_MS,
        toMs: BASE_NOW_MS,
        warmupLookbackBars: 20,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 4,
        stopLossMode: 'PERCENT',
        stopLossValue: 2,
        parameters: { bbPeriod: 12, bbStd: 1.5, adxMin: 5, adxRising: false, use4hTrend200: false, costGateMult: 0 },
      })
      .expect(200)).body;

    const sbFutures = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btFutures.runId, name: 'ETH BB Squeeze Eligible', tags: ['eth', 'futures'] })
      .expect(201)).body;

    const elig1 = (await request(f.app)
      .get(`/api/saved-backtests/${sbCoindcx.id}/paper-eligibility`)
      .expect(200)).body;
    expect(elig1.eligible).toBe(true);
    expect(elig1.refusalReasons).toEqual([]);
    expect(elig1.replayAdvisory.status).toBe('EXACT_MATCH');
    expect(elig1.disclosure.executionMode).toBe('PAPER_ONLY');
    expect(elig1.disclosure.steppingModel).toBe('MANUAL_OPERATOR_STEPPED');
    expect(elig1.disclosure.liveExecutionLocked).toBe(true);
    expect(elig1.disclosure.autonomousDaemonSupported).toBe(false);

    const elig2 = (await request(f.app)
      .get(`/api/saved-backtests/${sbFutures.id}/paper-eligibility`)
      .expect(200)).body;
    expect(elig2.eligible).toBe(true);
    expect(elig2.strategySourceProject).toBe('coindcx-quant-bot');
    expect(elig2.replayAdvisory.status).toBe('EXACT_MATCH');

    // Deploy both to Paper
    const dep1 = (await request(f.app)
      .post(`/api/saved-backtests/${sbCoindcx.id}/deploy-paper`)
      .send({ name: 'Paper From EMA' })
      .expect(201)).body;
    expect(dep1.session.mode).toBe('PAPER');
    expect(dep1.session.promotion).toBe('PAPER · no promotion');
    expect(dep1.session.sourceSavedBacktestId).toBe(sbCoindcx.id);
    expect(dep1.session.sourceSavedBacktestName).toBe('SOL EMA Eligible');
    expect(dep1.session.sourceReportHash).toBe(sbCoindcx.fingerprint.reportHash);
    expect(dep1.session.sourceStrategyRevision).toBe(sbCoindcx.fingerprint.strategyRevision);
    expect(dep1.session.sourceParamsHash).toBe(sbCoindcx.fingerprint.paramsHash);

    const dep2 = (await request(f.app)
      .post(`/api/saved-backtests/${sbFutures.id}/deploy-paper`)
      .send({ name: 'Paper From Futures BB' })
      .expect(201)).body;
    expect(dep2.session.sourceSavedBacktestId).toBe(sbFutures.id);
    expect(dep2.session.sourceReportHash).toBe(sbFutures.fingerprint.reportHash);

    // Step both sessions manually cleanly in Paper Engine under M7 Risk Engine
    f.advanceClock(15 * MINUTE_MS);
    const step1 = (await request(f.app)
      .post(`/api/paper/sessions/${dep1.session.id}/step`)
      .send({})
      .expect(200)).body;
    expect(step1.lastProcessedOpenMs).not.toBeNull();

    const step2 = (await request(f.app)
      .post(`/api/paper/sessions/${dep2.session.id}/step`)
      .send({})
      .expect(200)).body;
    expect(step2.lastProcessedOpenMs).not.toBeNull();

    // Verify audit event recorded
    const audit = (await request(f.app).get('/api/audit').expect(200)).body;
    expect(audit.auditLog.some((e: { action: string }) => e.action === 'PAPER_SESSION_DEPLOYED_FROM_SAVED_BACKTEST')).toBe(true);
  });

  it('refuses ineligible deploys with 422 PAPER_ELIGIBILITY_REFUSED across offline-only Delta strategies, M7, leverage, unsupported capability, and admission checks while allowing non-blocking drift', async () => {
    const f = await createPhase9Fixture();

    // Offline-only Delta template (paperCapability: PLANNED, not in frozen RESEARCH_STRATEGY_DEFINITIONS) -> STRATEGY_NOT_EXECUTABLE_IN_PAPER
    const btDeltaOffline = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'bb_squeeze_adx@2.0.0-delta',
        bars: 60,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 4,
        inrPerUsdt: 100,
        stopLossMode: 'PERCENT',
        stopLossValue: 2,
        parameters: { bb_period: 12, bb_std: 1.5, adx_min: 5, adx_rising: false, use_4h_trend: false, cost_gate_mult: 0 },
      })
      .expect(200)).body;
    const sbDeltaOffline = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btDeltaOffline.runId, name: 'Delta Offline Saved' })
      .expect(201)).body;
    const deltaElig = (await request(f.app)
      .get(`/api/saved-backtests/${sbDeltaOffline.id}/paper-eligibility`)
      .expect(200)).body;
    expect(deltaElig.eligible).toBe(false);
    expect(deltaElig.refusalReasons.some((r: string) => r.includes('STRATEGY_NOT_EXECUTABLE_IN_PAPER'))).toBe(true);
    const deltaDeploy = (await request(f.app)
      .post(`/api/saved-backtests/${sbDeltaOffline.id}/deploy-paper`)
      .send({})
      .expect(422)).body;
    expect(deltaDeploy.error).toBe('PAPER_ELIGIBILITY_REFUSED');
    expect(deltaDeploy.refusalReasons.some((r: string) => r.includes('STRATEGY_NOT_EXECUTABLE_IN_PAPER'))).toBe(true);

    // Backtest without protective stop (stopLossMode NONE) -> M7 refusal
    const btNoSl = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema-trend',
        bars: 60,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 5,
        inrPerUsdt: 100,
        stopLossMode: 'NONE',
        parameters: { fastPeriod: 3, slowPeriod: 8 },
      })
      .expect(200)).body;
    const sbNoSl = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btNoSl.runId, name: 'No SL Saved' })
      .expect(201)).body;

    const noSlCheck = (await request(f.app)
      .get(`/api/saved-backtests/${sbNoSl.id}/paper-eligibility`)
      .expect(200)).body;
    expect(noSlCheck.eligible).toBe(false);
    expect(noSlCheck.refusalReasons.some((r: string) => r.includes('M7_PROTECTIVE_STOP_REQUIRED'))).toBe(true);

    const noSlDeploy = (await request(f.app)
      .post(`/api/saved-backtests/${sbNoSl.id}/deploy-paper`)
      .send({})
      .expect(422)).body;
    expect(noSlDeploy.error).toBe('PAPER_ELIGIBILITY_REFUSED');

    // Backtest with INR SL exceeding 0.25% M7 capital budget (10000 * 0.0025 = 25 INR; using 500 INR)
    const btBigSl = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema-trend',
        bars: 60,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 5,
        inrPerUsdt: 100,
        stopLossMode: 'INR',
        stopLossValue: 500,
        parameters: { fastPeriod: 3, slowPeriod: 8 },
      })
      .expect(200)).body;
    const sbBigSl = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btBigSl.runId, name: 'Oversized SL Saved' })
      .expect(201)).body;
    const bigSlDeploy = (await request(f.app)
      .post(`/api/saved-backtests/${sbBigSl.id}/deploy-paper`)
      .send({})
      .expect(422)).body;
    expect(bigSlDeploy.refusalReasons.some((r: string) => r.includes('M7_STOP_EXCEEDS_RISK_BUDGET'))).toBe(true);

    // Valid saved backtest tested against leverage > 20x, confirmLive, autonomousDaemon, HISTORICAL_8H, MARK
    const btGood = (await request(f.app)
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
    const sbGood = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btGood.runId, name: 'Good SOL EMA' })
      .expect(201)).body;

    const lev25 = (await request(f.app)
      .post(`/api/saved-backtests/${sbGood.id}/deploy-paper`)
      .send({ leverage: 25 })
      .expect(422)).body;
    expect(lev25.refusalReasons.some((r: string) => r.includes('COINDCX_LEVERAGE_OUT_OF_BOUNDS'))).toBe(true);

    const liveLock = (await request(f.app)
      .post(`/api/saved-backtests/${sbGood.id}/deploy-paper`)
      .send({ confirmLive: true })
      .expect(422)).body;
    expect(liveLock.refusalReasons.some((r: string) => r.includes('UNSUPPORTED_CAPABILITY_REQUESTED'))).toBe(true);

    const daemonLock = (await request(f.app)
      .post(`/api/saved-backtests/${sbGood.id}/deploy-paper`)
      .send({ autonomousDaemon: true })
      .expect(422)).body;
    expect(daemonLock.refusalReasons.some((r: string) => r.includes('UNSUPPORTED_CAPABILITY_REQUESTED'))).toBe(true);

    const hist8h = (await request(f.app)
      .post(`/api/saved-backtests/${sbGood.id}/deploy-paper`)
      .send({ fundingSource: 'HISTORICAL_8H' })
      .expect(422)).body;
    expect(hist8h.refusalReasons.some((r: string) => r.includes('UNSUPPORTED_CAPABILITY_REQUESTED'))).toBe(true);

    const mark1m = (await request(f.app)
      .post(`/api/saved-backtests/${sbGood.id}/deploy-paper`)
      .send({ triggerSource: 'MARK' })
      .expect(422)).body;
    expect(mark1m.refusalReasons.some((r: string) => r.includes('UNSUPPORTED_CAPABILITY_REQUESTED'))).toBe(true);

    // Pure evaluator unit check for UNTRACKED_COIN & CAPACITY_EXCEEDED
    const savedEntry = (await request(f.app).get(`/api/saved-backtests/${sbGood.id}`).expect(200)).body as SavedBacktestEntry;
    const untrackedReport = evaluateSavedBacktestPaperEligibility({
      entry: savedEntry,
      integrityValid: true,
      trackedCoins: ['BTC'],
      existingPaperSessionCount: 0,
      replayAdvisory: { status: 'UNVERIFIED', summary: 'test' },
      nowMs: BASE_NOW_MS,
    });
    expect(untrackedReport.eligible).toBe(false);
    expect(untrackedReport.refusalReasons.some((r) => r.includes('UNTRACKED_COIN'))).toBe(true);

    const capReport = evaluateSavedBacktestPaperEligibility({
      entry: savedEntry,
      integrityValid: true,
      trackedCoins: ['SOL'],
      existingPaperSessionCount: 20,
      replayAdvisory: { status: 'UNVERIFIED', summary: 'test' },
      nowMs: BASE_NOW_MS,
    });
    expect(capReport.eligible).toBe(false);
    expect(capReport.refusalReasons.some((r) => r.includes('PAPER_SESSION_CAPACITY_EXCEEDED'))).toBe(true);

    // Verify operator emergency stop blocks Paper deployment with 422 OPERATOR_ADMISSION_STOPPED
    await request(f.app)
      .post('/api/operations/stop')
      .send({ reason: 'phase9-test-stop' })
      .expect(200);
    const stoppedCheck = (await request(f.app)
      .post(`/api/saved-backtests/${sbGood.id}/deploy-paper`)
      .send({})
      .expect(422)).body;
    expect(stoppedCheck.refusalReasons.some((r: string) => r.includes('OPERATOR_ADMISSION_STOPPED'))).toBe(true);
    await request(f.app)
      .post('/api/operations/resume')
      .send({ reason: 'phase9-test-resume' })
      .expect(200);

    // Non-blocking replay drift advisory: perturb local 1m archive so replay returns DRIFT_DETECTED yet deploy still succeeds
    const dsPath = path.join(f.root, 'datasets', 'B-SOL_USDT-1m.json');
    const ds = JSON.parse(fs.readFileSync(dsPath, 'utf8'));
    ds.candles[0].close = String(Number(ds.candles[0].close) + 1.5);
    ds.candles[0].high = String(Math.max(Number(ds.candles[0].high), Number(ds.candles[0].close) + 0.1));
    fs.writeFileSync(dsPath, JSON.stringify(ds));

    const driftedCheck = (await request(f.app)
      .get(`/api/saved-backtests/${sbGood.id}/paper-eligibility`)
      .expect(200)).body;
    expect(driftedCheck.replayAdvisory.status).toBe('DRIFT_DETECTED');
    expect(driftedCheck.eligible).toBe(true);

    await request(f.app)
      .post(`/api/saved-backtests/${sbGood.id}/deploy-paper`)
      .send({ name: 'Deployed Despite Advisory Drift' })
      .expect(201);

    // Verify zero live routes
    await request(f.app).post('/api/live/orders').send({}).expect(404);
  });

  it('preserves V1 workspace-state.json backward compatibility without mutating existing session checksums', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coindcx-v1-compat-'));
    cleanups.push({ root: dir });
    const store1 = await WorkspaceStore.open(dir);
    // Persist a legacy V1 paper session without Phase 9 optional saved-backtest lineage fields
    await store1.mutate((s) => {
      s.paperSessions.push({
        id: 'paper-000000000001',
        name: 'Legacy V1 Paper',
        status: 'RUNNING',
        mode: 'PAPER',
        createdAtMs: BASE_NOW_MS,
        updatedAtMs: BASE_NOW_MS,
        config: parseBacktestConfig({
          coin: 'SOL',
          timeframe: '15m',
          strategy: 'ema-trend',
          bars: 60,
          capitalInr: 10000,
          maxOrderNotionalInr: 20000,
          leverage: 5,
          inrPerUsdt: 100,
          parameters: { fastPeriod: 3, slowPeriod: 8 },
        }),
        book: { cashInr: '10000', position: null, trades: [] },
        candles: [],
        lastProcessedOpenMs: null,
        orders: [],
        fills: [],
        lastRisk: null,
        lastMarkPriceUsdt: null,
        lastFxInrPerUsdt: null,
        equityInr: '10000',
        unrealizedPnlInr: '0',
        peakEquityInr: '10000',
        consecutiveLossCount: 0,
        fundingNote: 'Funding excluded',
        promotion: 'PAPER · no promotion',
      });
    });
    const v1State = store1.snapshot();
    const wsPath = path.join(dir, 'workspace-state.json');
    const rawBefore = fs.readFileSync(wsPath, 'utf8');
    const parsedBefore = JSON.parse(rawBefore);
    expect(parsedBefore.contentSha256).toBe(evidenceDigest(v1State));

    const reopened = await WorkspaceStore.open(dir);
    const persistence = await reopened.verifyPersistence();
    expect(persistence.status).toBe('VERIFIED');
    expect(reopened.snapshot().paperSessions).toHaveLength(1);
    expect(reopened.snapshot().paperSessions[0]?.sourceSavedBacktestId).toBeUndefined();
  });

  it('renders interactive Paper Eligibility & Operator Disclosure, EN/TA translations, refusal UI, and Paper Saved-Result lineage while preserving CSP', async () => {
    const f = await createPhase9Fixture();

    const homeRes = await request(f.app).get('/').expect(200);
    const csp = String(homeRes.headers['content-security-policy'] || '');
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain('cdn');

    const btGood = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema-trend',
        bars: 60,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 5,
        inrPerUsdt: 100,
        stopLossMode: 'PERCENT',
        stopLossValue: 2,
        parameters: { fastPeriod: 3, slowPeriod: 8 },
      })
      .expect(200)).body;

    const sbGood = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btGood.runId, name: 'UI Lineage Run', tags: ['ui'] })
      .expect(201)).body;

    const btBlocked = (await request(f.app)
      .post('/api/backtest/run')
      .send({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema-trend',
        bars: 60,
        capitalInr: 10000,
        maxOrderNotionalInr: 20000,
        leverage: 5,
        inrPerUsdt: 100,
        stopLossMode: 'NONE',
        parameters: { fastPeriod: 3, slowPeriod: 8 },
      })
      .expect(200)).body;

    const sbBlocked = (await request(f.app)
      .post('/api/saved-backtests')
      .send({ runId: btBlocked.runId, name: 'UI Blocked Run', tags: ['blocked'] })
      .expect(201)).body;

    const ui = mountPhase9Ui(f.app);
    await new Promise((r) => setTimeout(r, 80));

    // Verify EN/TA completeness for all Phase 9 keys
    const uiCore = ui.ctx['WorkspaceUI'] as { phase9I18nKeys: string[]; translate: (k: string, lang: string) => string };
    expect(Array.isArray(uiCore.phase9I18nKeys)).toBe(true);
    expect(uiCore.phase9I18nKeys.length).toBeGreaterThan(10);
    for (const key of uiCore.phase9I18nKeys) {
      expect(uiCore.translate(key, 'ta')).not.toBe(key);
    }

    // Open Blocked saved result eligibility check first
    await ui.click(`[data-lab="check-paper-eligibility"][data-id="${sbBlocked.id}"]`);
    await vi.waitFor(() => expect(ui.view().innerHTML).toContain('Paper Blocked'));
    expect(ui.view().innerHTML).toContain('data-testid="paper-eligibility-panel"');
    expect(ui.view().innerHTML).toContain('M7_PROTECTIVE_STOP_REQUIRED');

    // Open Eligible saved result check, inspect 3-point disclosure, deploy to Paper, and check #paper lineage
    await ui.click(`[data-lab="check-paper-eligibility"][data-id="${sbGood.id}"]`);
    await vi.waitFor(() => expect(ui.view().innerHTML).toContain('Eligible for Paper'));
    expect(ui.view().innerHTML).toContain('data-testid="paper-operator-disclosure"');
    expect(ui.view().innerHTML).toContain('Manual operator-stepped paper execution only');
    expect(ui.view().innerHTML).toContain('LIVE LOCKED');

    await ui.submitForm('#paper-deploy-from-saved-form', { name: 'Deployed UI Paper', leverage: '5' });
    await vi.waitFor(() => expect((ui.windowObj['location'] as { hash: string }).hash).toBe('#paper'));
    await vi.waitFor(() => expect(ui.view().innerHTML).toContain('Deployed UI Paper'));
    expect(ui.view().innerHTML).toContain('data-testid="paper-saved-lineage"');
    expect(ui.view().innerHTML).toContain('From Saved Result');
    expect(ui.view().innerHTML).toContain('UI Lineage Run');
    expect(ui.view().innerHTML).toContain(sbGood.fingerprint.reportHash.slice(0, 10));
  });
});
