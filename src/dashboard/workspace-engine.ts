import { setImmediate as yieldImmediate } from 'node:timers/promises';
import { z } from 'zod';
import { mapInstrumentToMetadata } from '../coin-runtime';
import { Decimal } from '../core/decimal/decimal';
import {
  RESEARCH_CAPABILITY_CONTRACT,
  STRATEGY_CATALOG,
  assertTemplateOfflineEvaluatable,
  getStrategyCatalogEntry,
  validateCatalogParameters,
} from '../strategies';
import {
  backtestConfigSchema,
  futuresConfigSchema,
  strategyParameters,
  fundingLabel,
  parseBacktestConfig,
  fetchHistoricalCandles,
  HistoricalStrategySession,
  PracticalBacktestRunner,
  researchPair,
  timeframeResolution,
  type BacktestInstrumentSource,
  type PracticalBacktestConfig,
  type PracticalBacktestReport,
} from '../integration/coindcx/live/practical-backtest-runner';
import { resolveBacktestStrategyDefaults } from '../integration/coindcx/live/practical-backtest-delta-adapter';
import {
  WorkspaceStore,
  auditWorkspace,
  alertWorkspace,
  workspaceId,
  workspaceSettingsSchema,
  effectiveWorkspaceSettings,
  effectiveSavedStrategy,
  type EffectiveSavedStrategyRecord,
  type PaperSession,
  type SavedStrategyRecord,
  type WorkspaceState,
} from './workspace-store';
import { evidenceDigest, redactEvidence } from './evidence';
import { WorkspaceDatasetStore, storeCandle } from './workspace-data';
import { stepPaperSession } from './paper-engine';
import type { DashboardOptions } from './server';
import { DashboardReportStore } from './report-store';
import { DataLake } from './data-lake';
import {
  ENGINE_POLICY_VERSION,
  SavedBacktestsStore,
  computeDatasetHashFromCandles,
  computeDatasetHashFromMinutes,
  saveCuratedBacktestInputSchema,
  type SavedBacktestEntry,
} from './saved-backtests-store';
import { buildBacktestChartSeries, type BacktestChartSeriesPayload } from './chart-series';
import {
  PaperEligibilityError,
  buildPaperConfigInputFromSavedBacktest,
  evaluateSavedBacktestPaperEligibility,
  type PaperDeployOverrides,
  type PaperEligibilityReport,
  type ReplayFreshnessAdvisory,
} from './paper-eligibility';
import { aggregateMinutes, missingMinuteRanges, MINUTE_MS } from '../market-data/historical-minute-archive';
import type { RestCandleRecord } from '../market-data/rest-candle-reader';

const coins = z.array(backtestConfigSchema.shape.coin).min(1).max(500).default(['SOL']);
const matrixGridValue = z.union([z.number().finite(), z.boolean(), z.string().max(100)]);
const researchSchema = backtestConfigSchema.omit({ coin: true }).extend({ coins,
  fastPeriods: z.array(z.number().int().min(1).max(200)).min(1).max(8).default([5, 9]),
  slowPeriods: z.array(z.number().int().min(2).max(200)).min(1).max(8).default([21, 30]),
  parameterGrid: z.record(z.array(matrixGridValue).min(1).max(16)).optional(),
}).strict();
const validationSchema = researchSchema.extend({ bars: z.number().int().min(150).max(1000).default(600),
  trainPercent: z.number().int().min(30).max(70).default(60), oosPercent: z.number().int().min(15).max(40).default(20),
  costStressMultiplier: z.number().finite().min(1).max(5).default(2) }).strict();
const presetSchema = z.object({ name: z.string().trim().min(1).max(100), strategy: backtestConfigSchema.shape.strategy,
  ...futuresConfigSchema.shape, gstRatePct: backtestConfigSchema.shape.gstRatePct.default(18), maxOrderNotionalInr: backtestConfigSchema.shape.maxOrderNotionalInr,
  timeframe: backtestConfigSchema.shape.timeframe, parameters: z.record(z.unknown()).default({}),
  slMode: backtestConfigSchema.shape.stopLossMode, slValue: backtestConfigSchema.shape.stopLossValue,
  tpMode: backtestConfigSchema.shape.takeProfitMode, tpValue: backtestConfigSchema.shape.takeProfitValue,
  coinAssignment: z.union([z.literal('ALL'), backtestConfigSchema.shape.coin]).optional(),
  archived: z.boolean().optional() }).strict();
const presetPatchSchema = z.object({ name: z.string().trim().min(1).max(100).optional(),
  ...futuresConfigSchema.shape, gstRatePct: backtestConfigSchema.shape.gstRatePct.optional(),
  maxOrderNotionalInr: backtestConfigSchema.shape.maxOrderNotionalInr.optional(),
  timeframe: backtestConfigSchema.shape.timeframe.optional(),
  parameters: z.record(z.unknown()).optional(),
  slMode: backtestConfigSchema.shape.stopLossMode.optional(),
  slValue: backtestConfigSchema.shape.stopLossValue.optional(),
  tpMode: backtestConfigSchema.shape.takeProfitMode.optional(),
  tpValue: backtestConfigSchema.shape.takeProfitValue.optional(),
  coinAssignment: z.union([z.literal('ALL'), backtestConfigSchema.shape.coin]).optional(),
  archived: z.boolean().optional() }).partial().strict();
const strategyCatalogQuerySchema = z.object({
  category: z.string().max(40).optional(),
  origin: z.string().max(40).optional(),
  timeframe: backtestConfigSchema.shape.timeframe.optional(),
  q: z.string().max(100).optional(),
}).strict();
const savedStrategyFilterSchema = z.object({
  category: z.string().max(40).optional(),
  coin: z.string().max(24).optional(),
  timeframe: backtestConfigSchema.shape.timeframe.optional(),
  includeArchived: z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).optional(),
  q: z.string().max(100).optional(),
}).strict();
const chartQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
  limit: z.coerce.number().int().min(1).max(50_000).optional(),
  maxBars: z.coerce.number().int().min(50).max(5000).optional(),
}).strict();
const settingsSchema = workspaceSettingsSchema.extend({ timezone: z.string().min(1).max(100) }).partial().strict();
const syncSchema = backtestConfigSchema.extend({ coin: backtestConfigSchema.shape.coin.default('SOL') })
  .pick({ coin: true, timeframe: true, bars: true, endTimeMs: true }).strict();
type SnapshotSyncConfig = z.infer<typeof syncSchema>;
export interface MatrixCell { coin: string; parameters: Record<string, unknown>; status: 'COMPLETED' | 'INVALID'; reason: string | null;
  runId: string | null; summary: PracticalBacktestReport['summary'] | null; rank: number | null }
const rankScore = (s: PracticalBacktestReport['summary']): number => s.profitFactor ?? (s.netPnlInr > 0 && s.totalTrades > 0 ? Number.MAX_SAFE_INTEGER : -1);
function hashStrategyParams(params: Readonly<Record<string, unknown>>): string {
  const sorted = Object.fromEntries(
    Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return evidenceDigest(sorted);
}

export class WorkspaceEngine {
  readonly datasets: WorkspaceDatasetStore;
  readonly dataLake: DataLake;
  readonly savedBacktests: SavedBacktestsStore;
  #stopped: boolean;
  #epoch = 0;
  #syncActive = false;
  #syncCancelled = false;
  #syncTask: Promise<void> = Promise.resolve();
  constructor(readonly store: WorkspaceStore, readonly options: DashboardOptions, readonly reports: DashboardReportStore, readonly signal: AbortSignal) {
    this.datasets = new WorkspaceDatasetStore(store.root); this.#stopped = store.snapshot().operations.admissionStopped;
    this.dataLake = new DataLake(store, options.client, () => options.clock.nowMs(), signal);
    this.savedBacktests = new SavedBacktestsStore(store.root, () => options.clock.nowMs());
  }
  public get admissionStopped(): boolean { return this.#stopped; }
  public admission(): number { if (this.#stopped) throw new Error('OPERATOR_STOPPED'); return this.#epoch; }
  public assertAdmission(epoch: number): void { this.signal.throwIfAborted(); if (this.#stopped || epoch !== this.#epoch) throw new Error('OPERATOR_STOPPED'); }
  public async operations(stop: boolean, input: unknown) {
    const { reason } = z.object({ reason: z.string().trim().max(500).default('Operator request') }).strict().parse(input ?? {});
    if (stop) { this.#stopped = true; this.#epoch++; }
    const epoch = this.#epoch;
    const result = await this.store.mutate(state => {
      state.operations = { admissionStopped: stop, generation: state.operations.generation + 1, reason, updatedAtMs: this.options.clock.nowMs() };
      let cancelled = 0;
      if (stop) for (const session of state.paperSessions) for (const order of session.orders.filter(o => o.status === 'Working' && o.action === 'OPEN')) {
        order.status = 'Cancelled'; order.reason = 'OPERATOR_STOPPED'; order.updatedAtMs = this.options.clock.nowMs(); cancelled++;
      }
      auditWorkspace(state, this.options.clock.nowMs(), stop ? 'ADMISSION_STOPPED' : 'ADMISSION_RESUMED', 'WORKSPACE', { reason, cancelled });
      return state.operations;
    });
    if (!stop && epoch === this.#epoch) this.#stopped = false; return result;
  }
  public listStrategyCatalog(rawQuery: unknown = {}) {
    const query = strategyCatalogQuerySchema.parse(rawQuery);
    const q = query.q?.trim().toLowerCase();
    const minutesFilter = query.timeframe ? Number(timeframeResolution[query.timeframe]) : null;
    const strategies = STRATEGY_CATALOG
      .filter(entry => {
        if (query.category && entry.category !== query.category.toUpperCase()) return false;
        if (query.origin && entry.origin !== query.origin.toUpperCase()) return false;
        if (minutesFilter !== null && !entry.supportedTimeframes.includes(minutesFilter as 15)) return false;
        if (q) {
          const hay = [entry.id, entry.displayName, entry.category, entry.description, entry.sourceRuleId ?? ''].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map(entry => {
        const tfMatch = Object.entries(timeframeResolution).find(([, mins]) => Number(mins) === entry.defaultTimeframeMinutes);
        return {
          ...entry,
          defaultTimeframe: tfMatch?.[0] ?? '15m',
          parameterGroups: {
            SIGNAL: entry.parameters.filter(p => p.scope === 'SIGNAL'),
            MACRO_COST: entry.parameters.filter(p => p.scope === 'MACRO_COST'),
            SESSION: entry.parameters.filter(p => p.scope === 'SESSION'),
          },
          defaults: Object.fromEntries(entry.parameters.map(p => [p.key, p.defaultValue])),
          entryRuleSummary: entry.description,
        };
      });
    return {
      strategies,
      total: strategies.length,
      capabilities: RESEARCH_CAPABILITY_CONTRACT,
    };
  }
  public listStrategies(rawQuery: unknown = {}): { readonly strategies: readonly EffectiveSavedStrategyRecord[]; readonly total: number } {
    const query = savedStrategyFilterSchema.parse(rawQuery);
    const hasFilter = Object.values(query).some(v => v !== undefined);
    const includeArchived = !hasFilter || query.includeArchived === true || query.includeArchived === 'true' || query.includeArchived === '1';
    const q = query.q?.trim().toLowerCase();
    const coinFilter = query.coin?.trim().toUpperCase();
    const strategies = this.store.snapshot().savedStrategies
      .map(effectiveSavedStrategy)
      .filter(item => {
        if (!includeArchived && item.archived) return false;
        if (query.category) {
          const cat = getStrategyCatalogEntry(item.strategy)?.category;
          if (cat !== query.category.toUpperCase()) return false;
        }
        if (coinFilter && item.coinAssignment !== 'ALL' && item.coinAssignment !== coinFilter) return false;
        if (query.timeframe && item.timeframe !== query.timeframe) return false;
        if (q && ![item.name, item.strategy, item.coinAssignment, item.timeframe].join(' ').toLowerCase().includes(q)) return false;
        return true;
      });
    return { strategies, total: strategies.length };
  }
  public listStrategyRevisions(id: string): { readonly strategyId: string; readonly revisions: readonly EffectiveSavedStrategyRecord[] } {
    const state = this.store.snapshot();
    const archivedRevs = (state.strategyRevisions ?? []).map(effectiveSavedStrategy);
    const activeTips = state.savedStrategies.map(effectiveSavedStrategy);
    const byId = new Map<string, EffectiveSavedStrategyRecord>();
    for (const item of [...archivedRevs, ...activeTips]) byId.set(item.id, item);
    const anchor = byId.get(id);
    if (!anchor) throw new Error('STRATEGY_NOT_FOUND');

    // Walk backward via parentRevisionId to find lineage root, then include all revisions sharing that root or parent chain.
    const chainIds = new Set<string>([anchor.id]);
    let cursor: EffectiveSavedStrategyRecord | undefined = anchor;
    while (cursor?.parentRevisionId && byId.has(cursor.parentRevisionId) && !chainIds.has(cursor.parentRevisionId)) {
      chainIds.add(cursor.parentRevisionId);
      cursor = byId.get(cursor.parentRevisionId);
    }
    let grew = true;
    while (grew) {
      grew = false;
      for (const candidate of byId.values()) {
        if (!chainIds.has(candidate.id) && candidate.parentRevisionId && chainIds.has(candidate.parentRevisionId)) {
          chainIds.add(candidate.id);
          grew = true;
        }
      }
    }
    const revisions = [...byId.values()]
      .filter(r => chainIds.has(r.id))
      .sort((a, b) => b.revision - a.revision || b.updatedAtMs - a.updatedAtMs);
    return { strategyId: id, revisions };
  }
  public async saveStrategy(input: unknown) {
    const defaulted = resolveBacktestStrategyDefaults(input);
    const preset = presetSchema.parse(defaulted);
    if (preset.coinAssignment && preset.coinAssignment !== 'ALL') {
      this.store.assertTracked(preset.coinAssignment);
    }
    const config = parseBacktestConfig({ coin: this.store.snapshot().settings.defaultCoin, strategy: preset.strategy, timeframe: preset.timeframe,
      parameters: preset.parameters, ...futuresConfigSchema.strip().parse(preset), maxOrderNotionalInr: preset.maxOrderNotionalInr,
      stopLossMode: preset.slMode, stopLossValue: preset.slValue, takeProfitMode: preset.tpMode, takeProfitValue: preset.tpValue });
    const parameters = this.validateStrategy(config);
    return this.store.mutate(state => {
      const now = this.options.clock.nowMs();
      const nowIso = new Date(now).toISOString();
      const existingIdx = state.savedStrategies.findIndex(p => p.name.toLowerCase() === preset.name.toLowerCase());
      const existing = existingIdx >= 0 ? state.savedStrategies[existingIdx]! : undefined;
      state.strategyRevisions ??= [];
      if (existing && !state.strategyRevisions.some(r => r.id === existing.id)) {
        state.strategyRevisions.push(existing);
      }
      const createdAtMs = existing ? (existing.createdAtMs ?? existing.updatedAtMs) : now;
      const saved: SavedStrategyRecord = {
        ...preset,
        ...futuresConfigSchema.strip().parse(config),
        parameters: { ...parameters },
        id: workspaceId(state, 'strategy'),
        revision: existing ? (existing.revision ?? 1) + 1 : 1,
        parentRevisionId: existing ? existing.id : null,
        archived: preset.archived ?? (existing?.archived ?? false),
        coinAssignment: preset.coinAssignment ?? (existing?.coinAssignment ?? 'ALL'),
        createdAtMs,
        createdAt: existing?.createdAt ?? new Date(createdAtMs).toISOString(),
        updatedAtMs: now,
        updatedAt: nowIso,
      };
      if (existingIdx >= 0) state.savedStrategies[existingIdx] = saved;
      else state.savedStrategies.push(saved);
      state.strategyRevisions.push(saved);
      state.strategyRevisions = state.strategyRevisions.slice(-2000);
      auditWorkspace(state, now, existing ? 'STRATEGY_REVISION_CREATED' : 'STRATEGY_SAVED', saved.id, {
        name: saved.name, strategy: saved.strategy, revision: saved.revision ?? 1, parentRevisionId: saved.parentRevisionId ?? null,
      });
      return effectiveSavedStrategy(saved);
    });
  }
  public async updateStrategyRevision(id: string, input: unknown) {
    const patch = presetPatchSchema.parse(input);
    const snapshot = this.store.snapshot();
    const existing = snapshot.savedStrategies.find(s => s.id === id);
    if (!existing) throw new Error('STRATEGY_NOT_FOUND');
    const eff = effectiveSavedStrategy(existing);
    if (patch.coinAssignment && patch.coinAssignment !== 'ALL') {
      this.store.assertTracked(patch.coinAssignment);
    }
    const nextName = patch.name ?? eff.name;
    const collision = snapshot.savedStrategies.find(
      s => s.id !== existing.id && !effectiveSavedStrategy(s).archived && s.name.toLowerCase() === nextName.toLowerCase(),
    );
    if (collision) throw new Error('DUPLICATE_STRATEGY_NAME');

    const mergedBody = {
      name: nextName,
      strategy: eff.strategy,
      leverage: patch.leverage ?? eff.leverage,
      marginMode: patch.marginMode ?? eff.marginMode,
      maintenanceMarginRateBps: patch.maintenanceMarginRateBps ?? eff.maintenanceMarginRateBps,
      liquidationFeeBps: patch.liquidationFeeBps ?? eff.liquidationFeeBps,
      trailingStopPct: patch.trailingStopPct ?? eff.trailingStopPct,
      trailingActivationPct: patch.trailingActivationPct ?? eff.trailingActivationPct,
      fundingMode: patch.fundingMode ?? eff.fundingMode,
      fundingRateBpsPer8h: patch.fundingRateBpsPer8h ?? eff.fundingRateBpsPer8h,
      slAtrMult: patch.slAtrMult ?? eff.slAtrMult,
      slMinPct: patch.slMinPct ?? eff.slMinPct,
      slMaxPct: patch.slMaxPct ?? eff.slMaxPct,
      tpAtrMult: patch.tpAtrMult ?? eff.tpAtrMult,
      tpRrMultiple: patch.tpRrMultiple ?? eff.tpRrMultiple,
      trailingAtrMult: patch.trailingAtrMult ?? eff.trailingAtrMult,
      breakevenAt1R: patch.breakevenAt1R ?? eff.breakevenAt1R,
      sizingMode: patch.sizingMode ?? eff.sizingMode,
      riskPerTradePct: patch.riskPerTradePct ?? eff.riskPerTradePct,
      gstRatePct: patch.gstRatePct ?? eff.gstRatePct,
      cooldownBars: patch.cooldownBars ?? eff.cooldownBars,
      exitOnOppositeSignal: patch.exitOnOppositeSignal ?? eff.exitOnOppositeSignal,
      holdSignalOnZero: patch.holdSignalOnZero ?? eff.holdSignalOnZero,
      use4hTrend200: patch.use4hTrend200 ?? eff.use4hTrend200,
      use4hTrend100: patch.use4hTrend100 ?? eff.use4hTrend100,
      costGateMult: patch.costGateMult ?? eff.costGateMult,
      ...(patch.rtCost !== undefined ? { rtCost: patch.rtCost } : eff.rtCost !== undefined ? { rtCost: eff.rtCost } : {}),
      maxOrderNotionalInr: patch.maxOrderNotionalInr ?? eff.maxOrderNotionalInr,
      timeframe: patch.timeframe ?? eff.timeframe,
      parameters: patch.parameters ?? eff.parameters,
      slMode: patch.slMode ?? eff.slMode,
      slValue: patch.slValue ?? eff.slValue,
      tpMode: patch.tpMode ?? eff.tpMode,
      tpValue: patch.tpValue ?? eff.tpValue,
      coinAssignment: patch.coinAssignment ?? eff.coinAssignment,
      archived: patch.archived ?? eff.archived,
    };
    const preset = presetSchema.parse(mergedBody);
    const config = parseBacktestConfig({ coin: snapshot.settings.defaultCoin, strategy: preset.strategy, timeframe: preset.timeframe,
      parameters: preset.parameters, ...futuresConfigSchema.strip().parse(preset), maxOrderNotionalInr: preset.maxOrderNotionalInr,
      stopLossMode: preset.slMode, stopLossValue: preset.slValue, takeProfitMode: preset.tpMode, takeProfitValue: preset.tpValue });
    const parameters = this.validateStrategy(config);

    return this.store.mutate(state => {
      const idx = state.savedStrategies.findIndex(s => s.id === id);
      if (idx < 0) throw new Error('STRATEGY_NOT_FOUND');
      const current = state.savedStrategies[idx]!;
      const curEff = effectiveSavedStrategy(current);
      state.strategyRevisions ??= [];
      if (!state.strategyRevisions.some(r => r.id === current.id)) {
        state.strategyRevisions.push(current);
      }
      const now = this.options.clock.nowMs();
      const next: SavedStrategyRecord = {
        ...preset,
        ...futuresConfigSchema.strip().parse(config),
        parameters: { ...parameters },
        id: workspaceId(state, 'strategy'),
        revision: curEff.revision + 1,
        parentRevisionId: current.id,
        archived: preset.archived ?? curEff.archived,
        coinAssignment: preset.coinAssignment ?? curEff.coinAssignment,
        createdAtMs: curEff.createdAtMs,
        createdAt: curEff.createdAt,
        updatedAtMs: now,
        updatedAt: new Date(now).toISOString(),
      };
      state.savedStrategies[idx] = next;
      state.strategyRevisions.push(next);
      state.strategyRevisions = state.strategyRevisions.slice(-2000);
      auditWorkspace(state, now, 'STRATEGY_REVISION_CREATED', next.id, {
        name: next.name, revision: next.revision ?? 1, parentRevisionId: next.parentRevisionId ?? null,
      });
      return effectiveSavedStrategy(next);
    });
  }
  public async duplicateStrategy(id: string, input: unknown = {}) {
    const body = z.object({
      name: z.string().trim().min(1).max(100).optional(),
      coinAssignment: z.union([z.literal('ALL'), backtestConfigSchema.shape.coin]).optional(),
    }).strict().parse(input ?? {});
    if (body.coinAssignment && body.coinAssignment !== 'ALL') this.store.assertTracked(body.coinAssignment);
    return this.store.mutate(state => {
      const source = state.savedStrategies.find(s => s.id === id) ?? state.strategyRevisions?.find(s => s.id === id);
      if (!source) throw new Error('STRATEGY_NOT_FOUND');
      const eff = effectiveSavedStrategy(source);
      const baseName = body.name ?? `${eff.name} (Copy)`;
      let candidateName = baseName;
      let suffix = 2;
      while (state.savedStrategies.some(s => s.name.toLowerCase() === candidateName.toLowerCase())) {
        if (body.name) throw new Error('DUPLICATE_STRATEGY_NAME');
        candidateName = `${eff.name} (Copy ${suffix++})`;
      }
      const now = this.options.clock.nowMs();
      const nowIso = new Date(now).toISOString();
      const copy: SavedStrategyRecord = {
        ...structuredClone(source),
        id: workspaceId(state, 'strategy'),
        name: candidateName,
        revision: 1,
        parentRevisionId: null,
        archived: false,
        coinAssignment: body.coinAssignment ?? eff.coinAssignment,
        createdAtMs: now,
        createdAt: nowIso,
        updatedAtMs: now,
        updatedAt: nowIso,
      };
      state.savedStrategies.push(copy);
      state.strategyRevisions ??= [];
      state.strategyRevisions.push(copy);
      state.strategyRevisions = state.strategyRevisions.slice(-2000);
      auditWorkspace(state, now, 'STRATEGY_DUPLICATED', copy.id, { sourceId: eff.id, name: copy.name });
      return effectiveSavedStrategy(copy);
    });
  }
  public async renameStrategy(id: string, input: unknown) {
    const { name } = z.object({ name: z.string().trim().min(1).max(100) }).strict().parse(input);
    return this.updateStrategyRevision(id, { name });
  }
  public async restoreStrategyDefaults(id: string) {
    const current = this.store.snapshot().savedStrategies.find(s => s.id === id);
    if (!current) throw new Error('STRATEGY_NOT_FOUND');
    const validation = validateCatalogParameters(current.strategy, {});
    const defaultParams = validation.ok ? { ...validation.normalized } : {};
    return this.updateStrategyRevision(id, { parameters: defaultParams });
  }
  public async archiveStrategy(id: string, input: unknown = {}) {
    const { archived } = z.object({ archived: z.boolean().default(true) }).strict().parse(input ?? {});
    return this.updateStrategyRevision(id, { archived });
  }
  public async settings(input: unknown) {
    const update = settingsSchema.parse(input);
    if (update.defaultCoin) this.store.assertTracked(update.defaultCoin);
    if (update.timezone) { try { new Intl.DateTimeFormat('en', { timeZone: update.timezone }); } catch { throw new Error('INVALID_TIMEZONE'); } }
    return this.store.mutate(state => { state.settings = workspaceSettingsSchema.parse({ ...effectiveWorkspaceSettings(state.settings), ...update });
      auditWorkspace(state, this.options.clock.nowMs(), 'SETTINGS_UPDATED', 'WORKSPACE'); return state.settings; });
  }
  public async acknowledge(id: string) {
    return this.store.mutate(state => {
      const alert = state.alerts.find(a => a.id === id); if (!alert) throw new Error('ALERT_NOT_FOUND');
      alert.acknowledgedAtMs ??= this.options.clock.nowMs(); auditWorkspace(state, this.options.clock.nowMs(), 'ALERT_ACKNOWLEDGED', id); return alert;
    });
  }
  public async sync(input: unknown) {
    const config = syncSchema.parse(input), epoch = this.admission();
    this.store.assertTracked(config.coin);
    return this.job('DATA_SYNC', async () => {
      config.endTimeMs ??= this.options.clock.nowMs();
      const window = this.snapshotSyncWindow(config);
      await this.dataLake.archive.ensureRange({ getCandles: query => { this.assertAdmission(epoch); return this.options.client.getCandles(query); } }, researchPair(config.coin), window, this.signal);
      this.assertAdmission(epoch); return this.saveSyncedDataset(config);
    });
  }
  private snapshotSyncWindow(config: SnapshotSyncConfig) {
    const interval = Number(timeframeResolution[config.timeframe]) * MINUTE_MS, endTimeMs = config.endTimeMs ?? this.options.clock.nowMs();
    if (endTimeMs > this.options.clock.nowMs()) throw new Error('FUTURE_HISTORY_REFUSED');
    const toMs = Math.floor(endTimeMs / interval) * interval;
    return { fromMs: toMs - config.bars * interval, toMs };
  }
  private async saveSyncedDataset(config: SnapshotSyncConfig) {
    const resolution = timeframeResolution[config.timeframe], { fromMs, toMs } = this.snapshotSyncWindow(config), pair = researchPair(config.coin);
    const raw = (await this.dataLake.archive.read(pair)).filter(c => c.openTimeMs >= fromMs && c.openTimeMs < toMs);
    // Retain honest gaps; only complete minute groups produce higher-timeframe bars.
    const minutes = Number(resolution), byTime = new Map(raw.map(c => [c.openTimeMs, c]));
    const candles = minutes === 1 ? raw : Array.from({ length: config.bars }, (_, i) => {
      const window = { fromMs: fromMs + i * minutes * MINUTE_MS, toMs: fromMs + (i + 1) * minutes * MINUTE_MS };
      const group = Array.from({ length: minutes }, (_, j) => byTime.get(window.fromMs + j * MINUTE_MS)).filter(c => c !== undefined);
      return group.length === minutes ? aggregateMinutes(group, minutes, window)[0]! : null;
    }).filter(c => c !== null);
    const dataset = await this.datasets.save({ pair: researchPair(config.coin), resolution, fromMs, toMs, candles: candles.map(storeCandle) });
    await this.store.mutate(state => {
      const metadata = { id: dataset.id, pair: dataset.pair, resolution, bars: candles.length, fromMs, toMs, complete: dataset.quality.complete,
        missingBars: dataset.quality.missingBars, updatedAtMs: this.options.clock.nowMs() };
      const index = state.datasets.findIndex(d => d.id === dataset.id); if (index >= 0) state.datasets[index] = metadata; else state.datasets.push(metadata);
      if (!dataset.quality.complete) alertWorkspace(state, this.options.clock.nowMs(), 'DATA_GAPS', `${dataset.quality.missingBars} expected bars are missing. No gap candles were fabricated.`, dataset.id);
      auditWorkspace(state, this.options.clock.nowMs(), 'DATA_SYNC_COMPLETED', dataset.id, { missingBars: dataset.quality.missingBars, bars: candles.length });
    });
    return dataset;
  }
  /** Persist admission before returning; provider work runs independently of the HTTP response. */
  public async startSync(input: unknown) {
    if (this.#syncActive) throw new Error('RUN_IN_PROGRESS');
    const epoch = this.admission();
    const historical = typeof input === 'object' && input !== null && ['action', 'all', 'days', 'fromDate', 'toDate', 'fromMs', 'toMs'].some(k => k in input);
    const snapshot = historical ? null : syncSchema.parse(input);
    // Freeze a blank end time so a long download cannot move its snapshot window.
    if (snapshot) snapshot.endTimeMs ??= this.options.clock.nowMs();
    const request = snapshot ? { action: 'backfill', coin: snapshot.coin, ...this.snapshotSyncWindow(snapshot) } : input;
    const { config } = this.dataLake.validate(request);
    const operation = snapshot ? 'SYNC' as const : config.all && config.action === 'sync' ? 'SYNC_ALL' as const
      : config.action === 'extend' ? 'EXTEND_ALL' as const : config.action === 'repair' ? 'REPAIR' as const : config.action === 'backfill' ? 'BACKFILL' as const : 'SYNC' as const;
    this.#syncActive = true; this.#syncCancelled = false;
    let jobId: string;
    try {
      jobId = await this.store.mutate(state => {
        const id = workspaceId(state, 'job');
        state.syncJobStatus = { jobId: id, status: 'RUNNING', coin: config.coin ?? null, pair: config.coin ? researchPair(config.coin) : null,
          operation, completedChunks: 0, totalChunks: 0, percentComplete: 0, candlesFetched: 0, etaSeconds: null, message: 'Preparing missing candle chunks…', error: null };
        state.jobs.push({ id, type: 'DATA_SYNC', status: 'RUNNING', createdAtMs: this.options.clock.nowMs(), completedAtMs: null, error: null });
        state.jobs = state.jobs.slice(-500); auditWorkspace(state, this.options.clock.nowMs(), 'DATA_SYNC_STARTED', id, { operation }); return id;
      });
    } catch (error) { this.#syncActive = false; throw error; }
    const check = () => { if (this.#syncCancelled) throw new Error('SYNC_CANCELLED'); this.assertAdmission(epoch); };
    const finish = async (status: 'COMPLETED' | 'CANCELLED' | 'FAILED', message: string, error: string | null = null) => {
      await this.store.mutate(state => {
        const current = state.syncJobStatus!;
        if (status === 'COMPLETED' && this.#syncCancelled) { status = 'CANCELLED'; message = 'Sync cancelled. All downloaded chunks are saved.'; }
        state.syncJobStatus = { ...current, status, message, error, etaSeconds: 0, percentComplete: status === 'COMPLETED' ? 100 : current.percentComplete };
        const job = state.jobs.find(j => j.id === jobId)!; job.status = status; job.error = error; job.completedAtMs = this.options.clock.nowMs();
        auditWorkspace(state, this.options.clock.nowMs(), `DATA_SYNC_${status}`, jobId, { completedChunks: current.completedChunks, candlesFetched: current.candlesFetched });
        if (status === 'FAILED') alertWorkspace(state, this.options.clock.nowMs(), 'JOB_FAILED', message, jobId);
      });
    };
    this.#syncTask = (async () => {
      await yieldImmediate();
      try {
        check(); const plan = await this.dataLake.prepare(config); check();
        await this.store.mutate(state => { state.syncJobStatus!.totalChunks = plan.totalChunks; state.syncJobStatus!.message = 'Downloading missing closed candles…'; });
        const started = performance.now();
        const result = await this.dataLake.execute(plan, check, async chunk => {
          await this.store.mutate(state => {
            const job = state.syncJobStatus!, completed = job.completedChunks + 1;
            job.coin = chunk.pair.slice(2, -5); job.pair = chunk.pair; job.completedChunks = completed;
            job.candlesFetched += chunk.candlesFetched;
            // Reserve 100% for the persisted terminal state and snapshot finalization.
            job.percentComplete = Math.min(99, Math.floor(completed / Math.max(1, job.totalChunks) * 100));
            job.etaSeconds = Math.ceil((performance.now() - started) / 1000 / completed * Math.max(0, job.totalChunks - completed));
            job.message = this.#syncCancelled ? 'Cancelling after saving this chunk…' : `Downloading ${chunk.pair} · Chunk ${completed} / ${job.totalChunks} (${job.percentComplete}%) · ${job.candlesFetched.toLocaleString('en-US')} candles`;
          });
        });
        check(); if (snapshot) await this.saveSyncedDataset(snapshot); check();
        const missing = result.results.reduce((n, r) => n + r.requestedMissingMinutes, 0);
        await finish('COMPLETED', missing ? `Sync completed. ${missing} requested minutes remain unavailable; no candles were fabricated.` : 'Sync completed. All downloaded chunks are saved.');
      } catch (error) {
        if (this.#syncCancelled || this.signal.aborted || error instanceof Error && error.message === 'OPERATOR_STOPPED') {
          await finish('CANCELLED', 'Sync cancelled. All downloaded chunks are saved.');
        } else {
          const safe = new Set(['INVALID_CANDLE', 'CONFLICTING_CANDLE', 'INVALID_HISTORY_WINDOW', 'FUTURE_HISTORY_REFUSED', 'DATASET_INVALID', 'WORKSPACE_CAPACITY_LIMIT']);
          const code = error instanceof Error && safe.has(error.message) ? error.message : 'DATA_SYNC_FAILED';
          await finish('FAILED', 'Sync failed. Downloaded chunks are retained; retry to fetch missing minutes.', code);
        }
      }
    })().finally(() => { this.#syncActive = false; });
    return { jobId, status: 'RUNNING' as const, completion: this.#syncTask };
  }
  public async cancelSync(input: unknown) {
    const { jobId } = z.object({ jobId: z.string().max(100).optional() }).strict().parse(input ?? {}), current = this.store.syncStatus();
    if (jobId && current.jobId !== jobId) throw new Error('SYNC_JOB_CHANGED');
    if (current.status !== 'RUNNING') return current;
    this.#syncCancelled = true;
    await this.store.mutate(state => { if (state.syncJobStatus?.status === 'RUNNING') {
      state.syncJobStatus.message = 'Cancelling after the current chunk is saved…'; state.syncJobStatus.etaSeconds = null;
    } });
    return this.store.syncStatus();
  }
  public waitForSync(): Promise<void> { return this.#syncTask; }
  public async matrix(input: unknown) {
    const request = researchSchema.parse(resolveBacktestStrategyDefaults(input)), epoch = this.admission();
    request.coins.forEach(coin => this.store.assertTracked(coin));
    return this.job('MATRIX', async () => {
      const configs = this.candidates(request), endTimeMs = request.endTimeMs ?? this.options.clock.nowMs(), runner = this.runner();
      const fx = request.inrPerUsdt ?? Number((await this.options.readSettlementConversion()).rateInrPerUsdt);
      const cells: MatrixCell[] = [];
      for (const coin of [...new Set(request.coins)]) {
        const candles = await fetchHistoricalCandles(this.options.client, { pair: researchPair(coin), resolution: timeframeResolution[request.timeframe], bars: request.bars, endTimeMs, signal: this.signal });
        for (const candidate of configs) {
          await yieldImmediate(); this.assertAdmission(epoch);
          const config = parseBacktestConfig({ ...candidate, coin, inrPerUsdt: fx, endTimeMs });
          try { this.validateStrategy(config); } catch { cells.push({ coin, parameters: config.parameters, status: 'INVALID', reason: 'INVALID_STRATEGY_PARAMETERS', runId: null, summary: null, rank: null }); continue; }
          const report = await runner.runOnCandles(config, candles); this.assertAdmission(epoch); await this.reports.saveBacktest(report);
          cells.push({ coin, parameters: config.parameters, status: 'COMPLETED', reason: null, runId: report.runId, summary: report.summary, rank: null });
        }
      }
      const ranked = cells.filter(c => c.summary).sort((a, b) => rankScore(b.summary!) - rankScore(a.summary!) || b.summary!.netPnlInr - a.summary!.netPnlInr || String(a.runId).localeCompare(String(b.runId)));
      ranked.forEach((cell, index) => { cell.rank = index + 1; });
      return this.researchResult('MATRIX', epoch, { cells, ranked, ranking: 'PROFIT_FACTOR_THEN_NET_PNL', fixedInrPerUsdt: fx, endTimeMs,
        fundingLabel: fundingLabel(parseBacktestConfig({ coin: request.coins[0], ...futuresConfigSchema.strip().parse(request) })) });
    });
  }
  public async validate(input: unknown) {
    const request = validationSchema.parse(resolveBacktestStrategyDefaults(input)), epoch = this.admission();
    request.coins.forEach(coin => this.store.assertTracked(coin));
    if (request.trainPercent + request.oosPercent > 85) throw new Error('INVALID_VALIDATION_SPLIT');
    return this.job('VALIDATION', async () => {
      const { trainPercent, oosPercent, costStressMultiplier, ...base } = request;
      const configs = this.candidates(base), endTimeMs = request.endTimeMs ?? this.options.clock.nowMs(), runner = this.runner();
      const fx = request.inrPerUsdt ?? Number((await this.options.readSettlementConversion()).rateInrPerUsdt);
      const byPair: { pair: string; selectedOnTrain: number | null; candidates: { parameters: Record<string, unknown>; folds: { name: string; fromMs: number; toMs: number; bars: number; runId: string; summary: PracticalBacktestReport['summary'] }[]; costStress: PracticalBacktestReport['summary']; rank: number }[] }[] = [];
      for (const coin of [...new Set(request.coins)]) {
        const candles = await fetchHistoricalCandles(this.options.client, { pair: researchPair(coin), resolution: timeframeResolution[request.timeframe], bars: request.bars, endTimeMs, signal: this.signal });
        const trainEnd = Math.floor(candles.length * trainPercent / 100), oosEnd = trainEnd + Math.floor(candles.length * oosPercent / 100);
        const slices = [candles.slice(0, trainEnd), candles.slice(trainEnd, oosEnd), candles.slice(oosEnd)];
        if (slices.some(s => s.length < 30)) throw new Error('VALIDATION_FOLD_TOO_SMALL');
        const candidates: (typeof byPair)[number]['candidates'] = [];
        for (const candidate of configs) {
          this.assertAdmission(epoch);
          const config = parseBacktestConfig({ ...candidate, coin, inrPerUsdt: fx }); this.validateStrategy(config);
          const folds: (typeof candidates)[number]['folds'] = [];
          for (const [index, slice] of slices.entries()) {
            await yieldImmediate(); this.assertAdmission(epoch);
            const end = slice.at(-1)!.openTimeMs + Number(timeframeResolution[config.timeframe]) * 60_000;
            const report = await runner.runOnCandles({ ...config, bars: slice.length, endTimeMs: end }, slice); await this.reports.saveBacktest(report);
            folds.push({ name: ['TRAIN', 'OOS', 'HOLDOUT'][index]!, fromMs: slice[0]!.openTimeMs, toMs: end, bars: slice.length, runId: report.runId, summary: report.summary });
          }
          const oos = slices[1]!, stressConfig = { ...config, bars: oos.length, endTimeMs: folds[1]!.toMs,
            makerFeeBps: config.makerFeeBps * costStressMultiplier, takerFeeBps: config.takerFeeBps * costStressMultiplier,
            slippageBps: config.slippageBps * costStressMultiplier, spreadBps: config.spreadBps * costStressMultiplier, stopSlippageBps: config.stopSlippageBps * costStressMultiplier };
          const stress = await runner.runOnCandles(stressConfig, oos); await this.reports.saveBacktest(stress);
          candidates.push({ parameters: config.parameters, folds, costStress: stress.summary, rank: 0 });
        }
        const trainWinner = [...candidates].sort((a, b) => b.folds[0]!.summary.netPnlInr - a.folds[0]!.summary.netPnlInr)[0];
        candidates.sort((a, b) => rankScore(b.folds[1]!.summary) - rankScore(a.folds[1]!.summary) || b.folds[1]!.summary.netPnlInr - a.folds[1]!.summary.netPnlInr);
        candidates.forEach((c, i) => { c.rank = i + 1; });
        byPair.push({ pair: researchPair(coin), selectedOnTrain: trainWinner?.rank ?? null, candidates });
      }
      return this.researchResult('VALIDATION', epoch, { byPair, fixedInrPerUsdt: fx, selection: 'TRAIN_NET_PNL_ONLY', ranking: 'OOS_PROFIT_FACTOR_THEN_NET_PNL',
        fundingLabel: fundingLabel(parseBacktestConfig({ coin: request.coins[0], ...futuresConfigSchema.strip().parse(request) })),
        costStressMultiplier, foldPolicy: 'Chronological non-overlapping TRAIN/OOS/HOLDOUT; each fold starts flat and warms its own indicators. Holdout is excluded from selection and ranking.' });
    });
  }
  public async saveCuratedBacktest(rawInput: unknown): Promise<SavedBacktestEntry> {
    const input = saveCuratedBacktestInputSchema.parse(rawInput);
    const inspection = await this.reports.inspect(input.runId);
    if (inspection.integrity === 'FAILED') throw new Error('EVIDENCE_INTEGRITY_FAILED');
    const rawReport = await this.reports.read(input.runId) as PracticalBacktestReport;
    if (!rawReport || rawReport.mode !== 'BACKTEST') throw new Error('REPORT_NOT_FOUND');

    const minutes = await this.dataLake.archive.read(rawReport.pair);
    const historyStartMs = rawReport.warmup?.historyStartMs ?? rawReport.candles[0]?.timeMs ?? 0;
    const evalEndMs = rawReport.warmup?.evaluationEndMs ?? rawReport.config.endTimeMs ?? Date.parse(rawReport.completedAtIso);
    const archiveSlice = minutes.filter(m => m.openTimeMs >= historyStartMs && m.openTimeMs < evalEndMs);
    const archiveCovers = historyStartMs > 0
      && evalEndMs > historyStartMs
      && archiveSlice.length > 0
      && missingMinuteRanges(archiveSlice, { fromMs: historyStartMs, toMs: evalEndMs }).length === 0;

    const datasetSource = archiveCovers ? 'LOCAL_1M_ARCHIVE' as const : 'REPORT_CANDLES' as const;
    const datasetHash = archiveCovers
      ? computeDatasetHashFromMinutes(archiveSlice)
      : computeDatasetHashFromCandles(rawReport.candles, rawReport.pair, rawReport.config.timeframe);

    const strategyRevisionId: string | null = input.strategyRevisionId ?? null;
    let strategyRevision = `catalog:${getStrategyCatalogEntry(rawReport.config.strategy)?.version ?? '1.0.0'}`;
    if (strategyRevisionId) {
      const revs = this.listStrategyRevisions(strategyRevisionId).revisions;
      const linked = revs.find(r => r.id === strategyRevisionId)!;
      if (linked.strategy !== rawReport.config.strategy) {
        throw new Error('STRATEGY_REVISION_MISMATCH');
      }
      strategyRevision = `rev:${linked.revision}`;
    }

    const paramsHash = hashStrategyParams(strategyParameters(rawReport.config));
    const entry = await this.savedBacktests.save({
      report: rawReport,
      name: input.name,
      notes: input.notes,
      tags: input.tags,
      datasetHash,
      datasetSource,
      strategyRevision,
      strategyRevisionId,
      paramsHash,
    });
    await this.store.mutate(state => {
      auditWorkspace(state, this.options.clock.nowMs(), 'SAVED_BACKTEST_CREATED', entry.id, {
        sourceRunId: rawReport.runId,
        name: entry.name,
        strategy: entry.summary.strategy,
      });
    });
    return entry;
  }
  public async replaySavedBacktest(id: string) {
    const sealed = await this.savedBacktests.get(id);
    const original = sealed.report;
    const tfMinutes = Number(timeframeResolution[original.config.timeframe]);
    const stepMs = tfMinutes * MINUTE_MS;
    const historyStartMs = original.warmup?.historyStartMs ?? original.candles[0]!.timeMs;
    const evalEndMs = original.warmup?.evaluationEndMs ?? original.config.endTimeMs ?? (original.candles.at(-1)!.timeMs + stepMs);

    const archiveMinutes = await this.dataLake.archive.read(original.pair);
    const archiveSlice = archiveMinutes.filter(m => m.openTimeMs >= historyStartMs && m.openTimeMs < evalEndMs);
    const archiveCovers = archiveSlice.length > 0 && missingMinuteRanges(archiveSlice, { fromMs: historyStartMs, toMs: evalEndMs }).length === 0;

    let strategyRevisionMatch = true;
    let currentStrategyRevision = `catalog:${getStrategyCatalogEntry(original.config.strategy)?.version ?? '1.0.0'}`;
    if (sealed.fingerprint.strategyRevisionId) {
      try {
        const revisions = this.listStrategyRevisions(sealed.fingerprint.strategyRevisionId).revisions;
        const tip = revisions[0];
        if (!tip) {
          strategyRevisionMatch = false;
          currentStrategyRevision = 'MISSING';
        } else {
          currentStrategyRevision = `rev:${tip.revision}`;
          strategyRevisionMatch = tip.id === sealed.fingerprint.strategyRevisionId
            && currentStrategyRevision === sealed.fingerprint.strategyRevision
            && !tip.archived;
        }
      } catch {
        strategyRevisionMatch = false;
        currentStrategyRevision = 'MISSING';
      }
    } else {
      strategyRevisionMatch = currentStrategyRevision === sealed.fingerprint.strategyRevision;
    }

    const enginePolicyVersionMatch = ENGINE_POLICY_VERSION === sealed.fingerprint.enginePolicyVersion;
    const currentParamsHash = hashStrategyParams(strategyParameters(original.config));
    const paramsHashMatch = currentParamsHash === sealed.fingerprint.paramsHash;

    if (sealed.fingerprint.datasetSource === 'LOCAL_1M_ARCHIVE' && !archiveCovers) {
      const driftReasons = [
        'LOCAL_ARCHIVE_INCOMPLETE',
        'DATASET_HASH_CHANGED',
        ...(!strategyRevisionMatch ? ['STRATEGY_REVISION_CHANGED'] : []),
        ...(!enginePolicyVersionMatch ? ['ENGINE_POLICY_VERSION_CHANGED'] : []),
        ...(!paramsHashMatch ? ['PARAMS_HASH_CHANGED'] : []),
        'REPORT_HASH_CHANGED',
      ];
      return {
        savedBacktestId: id,
        status: 'DRIFT_DETECTED' as const,
        driftReasons,
        checks: {
          datasetHashMatch: false,
          strategyRevisionMatch,
          enginePolicyVersionMatch,
          paramsHashMatch,
          reportHashMatch: false,
        },
        original: {
          runId: original.runId,
          fingerprint: sealed.fingerprint,
          summary: original.summary,
        },
        replayed: null,
        diff: null,
      };
    }

    const useArchive = archiveCovers && (sealed.fingerprint.datasetSource === 'LOCAL_1M_ARCHIVE' || original.protectionMode === '1M');
    const htfCandles: RestCandleRecord[] = useArchive
      ? [...aggregateMinutes(archiveSlice, tfMinutes, { fromMs: historyStartMs, toMs: evalEndMs })]
      : original.candles.map(c => ({
        pair: original.pair,
        openTimeMs: c.timeMs,
        open: new Decimal(c.open),
        high: new Decimal(c.high),
        low: new Decimal(c.low),
        close: new Decimal(c.close),
        volume: new Decimal(c.volume),
        quoteVolume: null,
      }));
    const currentDatasetHash = useArchive
      ? computeDatasetHashFromMinutes(archiveSlice)
      : computeDatasetHashFromCandles(original.candles, original.pair, original.config.timeframe);

    const reconstructedInstrument: BacktestInstrumentSource = {
      pair: original.pair,
      kind: 'perpetual',
      quoteCurrency: 'USDT',
      marginCurrency: 'INR',
      quantityIncrement: new Decimal(original.instrument.quantityIncrement),
      minQuantity: new Decimal(original.instrument.minQuantity),
      minTradeSize: new Decimal(original.instrument.minQuantity),
      minNotional: new Decimal(original.instrument.minNotionalInr).div(original.conversion.inrPerUsdt),
      unitContractValue: new Decimal(original.instrument.contractMultiplier),
      ...(original.instrument.tickSize ? { priceIncrement: new Decimal(original.instrument.tickSize) } : {}),
    };

    const replayRunner = new PracticalBacktestRunner({
      client: {
        getCandles: async () => { throw new Error('REPLAY_NETWORK_FORBIDDEN'); },
        getInrFuturesInstrument: async () => reconstructedInstrument,
      },
      nowMs: () => Math.max(this.options.clock.nowMs(), evalEndMs),
      readInrPerUsdt: async () => original.conversion.inrPerUsdt,
      signal: this.signal,
      archive: this.dataLake.archive,
    });

    const configKeys = Object.keys(original.config);
    const fillIdx = configKeys.indexOf('fillLiquidity');
    const replayInput: Record<string, unknown> = { ...original.config };
    if (original.conversion.source === 'CURRENT_PROVIDER_SNAPSHOT') {
      delete replayInput['inrPerUsdt'];
      if (configKeys.indexOf('inrPerUsdt') < configKeys.indexOf('endTimeMs')) {
        delete replayInput['endTimeMs'];
      }
    }
    if (fillIdx >= 0) {
      if (configKeys.indexOf('fundingMode') > fillIdx) {
        delete replayInput['fundingMode'];
      }
      if (configKeys.indexOf('fundingRateBpsPer8h') > fillIdx && original.config.fundingRateBpsPer8h === 1) {
        delete replayInput['fundingRateBpsPer8h'];
      }
    }

    const replayedReport = await replayRunner.runOnCandles(
      replayInput,
      htfCandles,
      useArchive ? archiveSlice : undefined,
    );

    const replayedReportHash = evidenceDigest(replayedReport);
    const datasetHashMatch = currentDatasetHash === sealed.fingerprint.datasetHash;
    const reportHashMatch = replayedReportHash === sealed.fingerprint.reportHash;

    const driftReasons: string[] = [];
    if (!datasetHashMatch) driftReasons.push('DATASET_HASH_CHANGED');
    if (!strategyRevisionMatch) driftReasons.push('STRATEGY_REVISION_CHANGED');
    if (!enginePolicyVersionMatch) driftReasons.push('ENGINE_POLICY_VERSION_CHANGED');
    if (!paramsHashMatch) driftReasons.push('PARAMS_HASH_CHANGED');
    if (!reportHashMatch) driftReasons.push('REPORT_HASH_CHANGED');

    const status = driftReasons.length === 0 ? 'EXACT_MATCH' as const : 'DRIFT_DETECTED' as const;
    return {
      savedBacktestId: id,
      status,
      driftReasons,
      checks: {
        datasetHashMatch,
        strategyRevisionMatch,
        enginePolicyVersionMatch,
        paramsHashMatch,
        reportHashMatch,
      },
      original: {
        runId: original.runId,
        fingerprint: sealed.fingerprint,
        summary: original.summary,
      },
      replayed: {
        runId: replayedReport.runId,
        fingerprint: {
          datasetHash: currentDatasetHash,
          datasetSource: useArchive ? 'LOCAL_1M_ARCHIVE' : 'REPORT_CANDLES',
          strategyId: replayedReport.config.strategy,
          strategyRevision: currentStrategyRevision,
          strategyRevisionId: sealed.fingerprint.strategyRevisionId,
          paramsHash: currentParamsHash,
          enginePolicyVersion: ENGINE_POLICY_VERSION,
          reportHash: replayedReportHash,
        },
        summary: replayedReport.summary,
      },
      diff: {
        netPnlDeltaInr: replayedReport.summary.netPnlInr - original.summary.netPnlInr,
        grossPnlDeltaInr: replayedReport.summary.grossPnlInr - original.summary.grossPnlInr,
        totalFeesDeltaInr: replayedReport.summary.totalFeesInr - original.summary.totalFeesInr,
        tradeCountDelta: replayedReport.summary.totalTrades - original.summary.totalTrades,
        winRateDeltaPct: replayedReport.summary.winRatePct - original.summary.winRatePct,
        maxDrawdownDeltaPct: replayedReport.summary.maxDrawdownPct - original.summary.maxDrawdownPct,
      },
    };
  }
  public async getBacktestChart(id: string, rawQuery: unknown = {}): Promise<BacktestChartSeriesPayload> {
    const query = chartQuerySchema.parse(rawQuery);
    let sourceKind: 'RETAINED_REPORT' | 'SAVED_BACKTEST';
    let report: PracticalBacktestReport;
    if (/^sb-[a-f0-9]{12}$/.test(id)) {
      sourceKind = 'SAVED_BACKTEST';
      report = (await this.savedBacktests.get(id)).report;
    } else if (/^bt-[a-f0-9]{24}$/.test(id)) {
      sourceKind = 'RETAINED_REPORT';
      const inspection = await this.reports.inspect(id);
      if (inspection.integrity === 'FAILED') throw new Error('EVIDENCE_INTEGRITY_FAILED');
      const loaded = await this.reports.read(id) as PracticalBacktestReport;
      if (!loaded || loaded.mode !== 'BACKTEST') throw new Error('REPORT_NOT_FOUND');
      report = loaded;
    } else {
      throw new Error('INVALID_REPORT_ID');
    }
    return buildBacktestChartSeries({
      sourceId: id,
      sourceKind,
      report,
      ...(query.offset !== undefined ? { offset: query.offset } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.maxBars !== undefined ? { maxBars: query.maxBars } : {}),
    });
  }
  public async createPaper(input: unknown) {
    const epoch = this.admission();
    const { name, ...body } = backtestConfigSchema.extend({ name: z.string().trim().min(1).max(100).default('Virtual INR account'),
      coin: backtestConfigSchema.shape.coin.default('SOL'), capitalInr: z.number().finite().positive().max(1_000_000_000).default(125000),
      maxOrderNotionalInr: z.number().finite().positive().max(1_000_000_000).default(10000),
      stopLossMode: backtestConfigSchema.shape.stopLossMode.default('PERCENT'), stopLossValue: z.number().finite().nonnegative().default(1) }).strict().parse(resolveBacktestStrategyDefaults(input));
    const config = parseBacktestConfig(body); this.store.assertTracked(config.coin); this.validateStrategy(config);
    return this.store.mutate(state => {
      this.assertAdmission(epoch); const now = this.options.clock.nowMs();
      const session: PaperSession = { id: workspaceId(state, 'paper'), name, status: 'RUNNING', mode: 'PAPER', createdAtMs: now, updatedAtMs: now, config,
        book: { cashInr: String(config.capitalInr), position: null, trades: [] }, candles: [], lastProcessedOpenMs: null, orders: [], fills: [], lastRisk: null,
        lastMarkPriceUsdt: null, lastFxInrPerUsdt: null, equityInr: String(config.capitalInr), peakEquityInr: String(config.capitalInr), unrealizedPnlInr: '0',
        consecutiveLossCount: 0, fundingNote: fundingLabel(config) === 'Excluded' ? 'Funding excluded' : fundingLabel(config), promotion: 'PAPER · no promotion' };
      state.paperSessions.push(session); auditWorkspace(state, now, 'PAPER_SESSION_CREATED', session.id, { capitalInr: config.capitalInr }); return session;
    });
  }
  public async togglePaper(id: string, input: unknown) {
    const { running } = z.object({ running: z.boolean().optional() }).strict().parse(input ?? {});
    return this.store.mutate(state => {
      const session = state.paperSessions.find(s => s.id === id); if (!session) throw new Error('PAPER_SESSION_NOT_FOUND');
      const next = running ?? session.status !== 'RUNNING'; if (next) this.admission();
      session.status = next ? 'RUNNING' : 'PAUSED'; session.updatedAtMs = this.options.clock.nowMs();
      if (!next) for (const order of session.orders.filter(o => o.status === 'Working')) { order.status = 'Cancelled'; order.reason = 'SESSION_PAUSED'; order.updatedAtMs = session.updatedAtMs; }
      auditWorkspace(state, session.updatedAtMs, next ? 'PAPER_SESSION_RESUMED' : 'PAPER_SESSION_PAUSED', id); return session;
    });
  }
  public async stepPaper(id: string) {
    const stepEpoch = this.#epoch;
    const snapshot = this.store.snapshot().paperSessions.find(s => s.id === id); if (!snapshot) throw new Error('PAPER_SESSION_NOT_FOUND');
    if (snapshot.status !== 'RUNNING') throw new Error('PAPER_SESSION_PAUSED');
    const pair = researchPair(snapshot.config.coin), resolution = timeframeResolution[snapshot.config.timeframe], interval = Number(resolution) * 60_000;
    const endTimeMs = Math.floor(this.options.clock.nowMs() / interval) * interval;
    if (snapshot.lastProcessedOpenMs !== null && snapshot.lastProcessedOpenMs + interval === endTimeMs) return snapshot;
    const bars = snapshot.lastProcessedOpenMs === null ? snapshot.config.bars : (endTimeMs - snapshot.lastProcessedOpenMs) / interval - 1;
    if (bars < 1 || bars > 1000) throw new Error('PAPER_BACKFILL_REQUIRED');
    const incoming = await fetchHistoricalCandles(this.options.client, { pair, resolution, bars, endTimeMs, signal: this.signal });
    const raw = await this.options.client.getInrFuturesInstrument(pair), instrumentObservedAtMs = this.options.clock.nowMs();
    const settlement = await this.options.readSettlementConversion();
    const instrument = mapInstrumentToMetadata(raw, snapshot.config.coin); this.signal.throwIfAborted();
    const macroSource = snapshot.config.use4hTrend100 || snapshot.config.use4hTrend200 ? await this.dataLake.archive.read(pair) : [];
    return this.store.mutate(state => {
      const session = state.paperSessions.find(s => s.id === id); if (!session) throw new Error('PAPER_SESSION_NOT_FOUND');
      if (session.lastProcessedOpenMs !== snapshot.lastProcessedOpenMs) throw new Error('PAPER_STEP_CONFLICT');
      return stepPaperSession(state, session, incoming, instrument, settlement, this.options.clock.nowMs(), !this.#stopped && stepEpoch === this.#epoch, instrumentObservedAtMs, macroSource);
    });
  }
  public async export(id: string, format: string) {
    if (!['csv', 'json'].includes(format)) throw new Error('INVALID_EXPORT_FORMAT');
    const state = this.store.snapshot();
    const session = state.paperSessions.find(s => s.id === id), research = state.researchRuns.find(r => r.id === id), strategy = state.savedStrategies.find(s => s.id === id);
    const savedBt = /^sb-[a-f0-9]{12}$/.test(id) ? (await this.savedBacktests.get(id)).report : undefined;
    const report: unknown = id === 'workspace-audit' ? { workspace: state, reports: await this.reports.inventory(), persistence: await this.store.verifyPersistence() }
      : session ?? research ?? strategy ?? savedBt ?? await this.reports.read(id);
    if (/^(?:bt|sh)-/.test(id) || id === 'latest-shadow') { if ((await this.reports.inspect(id)).integrity === 'FAILED') throw new Error('EVIDENCE_INTEGRITY_FAILED'); }
    const secrets = [this.options.apiKey ?? '', this.options.apiSecret ?? '', ...(this.options.redactValues ?? [])];
    const redacted = redactEvidence(report, secrets);
    const funding = redacted as { summary?: { fundingNote?: string }; fundingNote?: string };
    if (format === 'json') return { filename: `${id}.json`, contentType: 'application/json', content: JSON.stringify({ mode: 'RESEARCH_OR_PAPER', liveLocked: true,
      promotion: 'PAPER · no promotion', fundingNote: funding.summary?.fundingNote ?? funding.fundingNote ?? (state.paperSessions.some(s => s.config.fundingMode === 'MODELED_FIXED_BPS') ? 'Funding modeled per session; fixed-rate estimates' : 'Funding excluded'), report: redacted, contentSha256: evidenceDigest(redacted),
      integrityNote: 'Digest covers the redacted report value. Local integrity is not a signature or execution authority.',
      audit: redactEvidence(id === 'workspace-audit' ? state.auditLog : state.auditLog.filter(a => a.scope === id), secrets) }, null, 2) };
    const ledger = (redacted as { book?: { trades?: unknown }; trades?: unknown }).book?.trades ?? (redacted as PracticalBacktestReport).trades;
    if (!Array.isArray(ledger)) throw new Error('EXPORT_LEDGER_UNAVAILABLE');
    const keys = ['tradeId', 'side', 'entryTimeIso', 'entryPrice', 'exitTimeIso', 'exitPrice', 'quantity', 'grossPnlInr', 'feeInr', 'netPnlInr', 'exitReason', 'events',
      'leverage', 'marginUsedInr', 'liquidationPrice', 'fundingInr', 'marginRoiPct'] as const;
    const cell = (value: unknown): string => { let text = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
      if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`; return `"${text.replace(/"/g, '""')}"`; };
    return { filename: `${id}.csv`, contentType: 'text/csv; charset=utf-8', content: [keys.join(','), ...ledger.map(t => keys.map(k => cell(t[k])).join(','))].join('\r\n') };
  }
  private async computeReplayAdvisory(entry: SavedBacktestEntry): Promise<ReplayFreshnessAdvisory> {
    const checkedAtMs = this.options.clock.nowMs();
    try {
      const replay = await this.replaySavedBacktest(entry.id);
      if (replay.status === 'EXACT_MATCH') {
        return {
          status: 'EXACT_MATCH',
          summary: 'Deterministic replay confirmed EXACT_MATCH against the saved report and dataset hash.',
          replayReportHash: replay.replayed.fingerprint.reportHash,
          checkedAtMs,
        };
      }
      return {
        status: 'DRIFT_DETECTED',
        summary: `Replay drift detected (${replay.driftReasons.join(', ') || 'hash mismatch'}); advisory only.`,
        replayReportHash: replay.replayed?.fingerprint.reportHash ?? null,
        driftReasons: replay.driftReasons,
        checkedAtMs,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        status: 'UNVERIFIED',
        summary: `Replay freshness unverified offline (${reason}); advisory only.`,
        checkedAtMs,
      };
    }
  }
  public async getSavedBacktestPaperEligibility(
    savedBacktestId: string,
    overrides?: PaperDeployOverrides,
  ): Promise<PaperEligibilityReport> {
    const entry = await this.savedBacktests.get(savedBacktestId);
    const integrityValid = evidenceDigest(entry.report) === entry.fingerprint.reportHash;
    const state = this.store.snapshot();
    const replayAdvisory = integrityValid
      ? await this.computeReplayAdvisory(entry)
      : {
          status: 'UNVERIFIED' as const,
          summary: 'Replay skipped because saved backtest integrity verification failed.',
          checkedAtMs: this.options.clock.nowMs(),
        };
    return evaluateSavedBacktestPaperEligibility({
      entry,
      integrityValid,
      trackedCoins: this.store.trackedCoins(),
      existingPaperSessionCount: state.paperSessions.length,
      admissionStopped: state.operations.admissionStopped,
      replayAdvisory,
      nowMs: this.options.clock.nowMs(),
      ...(overrides ? { deployOverrides: overrides } : {}),
    });
  }
  public async deploySavedBacktestToPaper(
    savedBacktestId: string,
    overrides?: PaperDeployOverrides,
  ): Promise<{ readonly session: PaperSession; readonly eligibility: PaperEligibilityReport }> {
    const entry = await this.savedBacktests.get(savedBacktestId);
    const eligibility = await this.getSavedBacktestPaperEligibility(savedBacktestId, overrides);
    if (!eligibility.eligible) {
      throw new PaperEligibilityError(eligibility);
    }
    const epoch = this.admission();
    const configInput = buildPaperConfigInputFromSavedBacktest(entry, overrides?.leverage);
    const config = parseBacktestConfig(resolveBacktestStrategyDefaults(configInput));
    this.validateStrategy(config);
    const session = await this.store.mutate(state => {
      this.assertAdmission(epoch);
      this.store.assertTracked(config.coin);
      if (state.paperSessions.length >= 20) {
        throw new Error('WORKSPACE_CAPACITY_LIMIT');
      }
      const now = this.options.clock.nowMs();
      const rawName = overrides?.name?.trim() || `${entry.name} (Paper)`;
      const name = rawName.slice(0, 100);
      const nextSession: PaperSession = {
        id: workspaceId(state, 'paper'),
        name,
        status: 'RUNNING',
        mode: 'PAPER',
        createdAtMs: now,
        updatedAtMs: now,
        config,
        book: { cashInr: String(config.capitalInr), position: null, trades: [] },
        candles: [],
        lastProcessedOpenMs: null,
        orders: [],
        fills: [],
        lastRisk: null,
        lastMarkPriceUsdt: null,
        lastFxInrPerUsdt: null,
        equityInr: String(config.capitalInr),
        peakEquityInr: String(config.capitalInr),
        unrealizedPnlInr: '0',
        consecutiveLossCount: 0,
        fundingNote: fundingLabel(config) === 'Excluded' ? 'Funding excluded' : fundingLabel(config),
        promotion: 'PAPER · no promotion',
        sourceSavedBacktestId: entry.id,
        sourceSavedBacktestName: entry.name,
        sourceReportHash: entry.fingerprint.reportHash,
        sourceStrategyRevision: entry.fingerprint.strategyRevision,
        ...(entry.fingerprint.strategyRevisionId !== null
          ? { sourceStrategyRevisionId: entry.fingerprint.strategyRevisionId }
          : { sourceStrategyRevisionId: null }),
        sourceParamsHash: entry.fingerprint.paramsHash,
      };
      state.paperSessions.push(nextSession);
      auditWorkspace(state, now, 'PAPER_SESSION_DEPLOYED_FROM_SAVED_BACKTEST', nextSession.id, {
        savedBacktestId: entry.id,
        savedBacktestName: entry.name,
        reportHash: entry.fingerprint.reportHash,
        strategyId: config.strategy,
        strategyRevision: entry.fingerprint.strategyRevision,
        paramsHash: entry.fingerprint.paramsHash,
        leverage: config.leverage,
        replayStatus: eligibility.replayAdvisory.status,
      });
      return nextSession;
    });
    return { session, eligibility };
  }
  public async evidence() {
    const state = this.store.snapshot(), persistence = await this.store.verifyPersistence();
    const integrity = persistence.status === 'FAILED' ? 'FAILED' : persistence.contentSha256 === evidenceDigest(state) ? 'VERIFIED' : 'DIGEST_ONLY';
    const entries = [...await this.reports.inventory(), ...state.savedStrategies.map(s => ({ id: s.id, kind: 'STRATEGY', title: s.name,
      timestamp: new Date(s.updatedAtMs).toISOString(), source: '.local/workspace-state.json#savedStrategies', sha256: evidenceDigest(s), integrity })),
      ...state.paperSessions.map(s => ({ id: s.id, kind: 'PAPER', title: s.name, timestamp: new Date(s.updatedAtMs).toISOString(),
        source: '.local/workspace-state.json#paperSessions', sha256: evidenceDigest(s), integrity }))];
    return { entries: redactEvidence(entries, [this.options.apiKey ?? '', this.options.apiSecret ?? '', ...(this.options.redactValues ?? [])]),
      persistence, authorityChanges: 0, authorityScope: 'THIS_DASHBOARD · NO_LIVE_AUTHORITY',
      limitations: ['Local SHA-256 checks detect content changes; they are not external signatures.', 'DIGEST_ONLY archives have no retained baseline seal.', 'Workspace components are covered by the verified workspace envelope.'] };
  }
  public async historicalAction(input: unknown) {
    const epoch = this.admission();
    return this.job('DATA_LAKE', () => this.dataLake.run(input, () => this.assertAdmission(epoch)));
  }
  private runner() { return new PracticalBacktestRunner({ client: this.options.client, nowMs: () => this.options.clock.nowMs(), signal: this.signal, archive: this.dataLake.archive }); }
  private validateStrategy(config: PracticalBacktestConfig): Readonly<Record<string, unknown>> { return new HistoricalStrategySession(researchPair(config.coin), config.strategy,
    Number(timeframeResolution[config.timeframe]), Math.floor(this.options.clock.nowMs() / 3_600_000) * 3_600_000, strategyParameters(config)).kernel.normalizedParameters; }
  private candidates(request: z.infer<typeof researchSchema>): Omit<PracticalBacktestConfig, 'coin'>[] {
    const { coins: selected, fastPeriods, slowPeriods, parameterGrid, ...base } = request;
    const coinCount = [...new Set(selected)].length;
    if (parameterGrid && Object.keys(parameterGrid).length > 0) {
      const catalogEntry = assertTemplateOfflineEvaluatable(base.strategy);
      const paramIndex = new Map(catalogEntry.parameters.map((p, idx) => [p.key, idx]));
      const seenCanonical = new Set<string>();
      const axes: { readonly key: string; readonly order: number; readonly values: readonly (string | number | boolean)[] }[] = [];

      for (const [rawKey, rawValues] of Object.entries(parameterGrid)) {
        const canonicalKey = catalogEntry.parameterAliases[rawKey] ?? rawKey;
        const idx = paramIndex.get(canonicalKey);
        if (idx === undefined || seenCanonical.has(canonicalKey)) {
          throw new Error('INVALID_MATRIX_PARAMETER');
        }
        seenCanonical.add(canonicalKey);
        const deduped: (string | number | boolean)[] = [];
        const seenVals = new Set<string>();
        for (const v of rawValues) {
          const sig = `${typeof v}:${String(v)}`;
          if (!seenVals.has(sig)) {
            seenVals.add(sig);
            deduped.push(v);
          }
        }
        axes.push({ key: canonicalKey, order: idx, values: deduped });
      }
      axes.sort((a, b) => a.order - b.order);

      let totalGrid = 1;
      for (const axis of axes) {
        totalGrid *= axis.values.length;
        if (totalGrid * coinCount > 64) throw new Error('MATRIX_CELL_LIMIT');
      }
      if (totalGrid * coinCount > 64) throw new Error('MATRIX_CELL_LIMIT');

      let combos: Record<string, unknown>[] = [{}];
      for (const axis of axes) {
        combos = combos.flatMap(prefix => axis.values.map(val => ({ ...prefix, [axis.key]: val })));
      }
      return combos.map(parameters => ({ ...base, parameters: { ...base.parameters, ...parameters } }));
    }

    const grid = ['ema-trend', 'multi-timeframe-trend'].includes(base.strategy)
      ? [...new Set(fastPeriods)].flatMap(fastPeriod => [...new Set(slowPeriods)].map(slowPeriod => ({ fastPeriod, slowPeriod })))
      : [{}];
    if (grid.length * coinCount > 64) throw new Error('MATRIX_CELL_LIMIT');
    return grid.map(parameters => ({ ...base, parameters: { ...base.parameters, ...parameters } }));
  }
  private async researchResult<T extends Record<string, unknown>>(type: 'MATRIX' | 'VALIDATION', epoch: number, result: T) {
    return this.store.mutate(state => {
      this.assertAdmission(epoch); const id = workspaceId(state, type === 'MATRIX' ? 'matrix' : 'validation');
      const complete = { ...result, id, mode: 'PAPER', promotion: 'PAPER · no promotion', fundingNote: result['fundingLabel'] === 'Excluded' || !result['fundingLabel'] ? 'Funding excluded' : `Funding ${String(result['fundingLabel']).toLowerCase()}` };
      state.researchRuns.push({ id, type, createdAtMs: this.options.clock.nowMs(), result: complete }); state.researchRuns = state.researchRuns.slice(-100);
      auditWorkspace(state, this.options.clock.nowMs(), `${type}_COMPLETED`, id); return complete;
    });
  }
  private async job<T>(type: string, work: () => Promise<T>): Promise<T> {
    const id = await this.store.mutate(state => { const id = workspaceId(state, 'job'); state.jobs.push({ id, type, status: 'RUNNING', createdAtMs: this.options.clock.nowMs(), completedAtMs: null, error: null }); state.jobs = state.jobs.slice(-500); return id; });
    try {
      const result = await work(); await this.store.mutate(state => { const job = state.jobs.find(j => j.id === id)!; job.status = 'COMPLETED'; job.completedAtMs = this.options.clock.nowMs(); }); return result;
    } catch (error) {
      await this.store.mutate(state => { const job = state.jobs.find(j => j.id === id)!; job.status = 'FAILED'; job.completedAtMs = this.options.clock.nowMs();
        const safeCodes = new Set(['OPERATOR_STOPPED', 'INCOMPLETE_CANDLE_HISTORY', 'CONFLICTING_CANDLE', 'INVALID_CANDLE', 'FUTURE_HISTORY_REFUSED',
          'INR_CONVERSION_REQUIRED', 'INVALID_VALIDATION_SPLIT', 'VALIDATION_FOLD_TOO_SMALL', 'MATRIX_CELL_LIMIT', 'INVALID_MATRIX_PARAMETER', 'INVALID_PROTECTIVE_DISTANCE', 'INVALID_STRATEGY_TIMEFRAMES']);
        job.error = error instanceof Error && safeCodes.has(error.message) ? error.message : 'WORKSPACE_JOB_FAILED'; alertWorkspace(state, this.options.clock.nowMs(), 'JOB_FAILED', job.error, id); auditWorkspace(state, this.options.clock.nowMs(), 'JOB_FAILED', id, { type, error: job.error }); }); throw error;
    }
  }
}

export function workspacePaperViews(state: WorkspaceState) {
  return { paperOrders: state.paperSessions.flatMap(s => s.orders.map(order => ({ ...order, sessionId: s.id, mode: 'PAPER' }))),
    paperPositions: state.paperSessions.flatMap(s => s.book.position ? [{ ...s.book.position, sessionId: s.id, pair: researchPair(s.config.coin),
      unrealizedPnlInr: s.unrealizedPnlInr, markPriceUsdt: s.lastMarkPriceUsdt, inrPerUsdt: s.lastFxInrPerUsdt, mode: 'PAPER' }] : []) };
}
