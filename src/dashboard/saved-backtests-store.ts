import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { sha256CanonicalJson } from '../risk/canonical';
import type { RestCandleRecord } from '../market-data/rest-candle-reader';
import type { ChartCandle, PracticalBacktestReport } from '../integration/coindcx/live/practical-backtest-runner';
import { evidenceDigest } from './evidence';

export const ENGINE_POLICY_VERSION = 'PHASE6_PRACTICAL_RUNNER_V5' as const;
const SAVED_BACKTEST_ID_RE = /^sb-[a-f0-9]{12}$/;
const MAX_STORE_BYTES = 128 * 1024 * 1024;

export const savedBacktestFingerprintSchema = z.object({
  datasetHash: z.string().regex(/^[a-f0-9]{64}$/),
  datasetSource: z.enum(['LOCAL_1M_ARCHIVE', 'REPORT_CANDLES']),
  strategyId: z.string().min(1).max(100),
  strategyRevision: z.string().min(1).max(100),
  strategyRevisionId: z.string().nullable(),
  paramsHash: z.string().regex(/^[a-f0-9]{64}$/),
  enginePolicyVersion: z.string().min(1).max(100),
  reportHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type SavedBacktestFingerprint = z.infer<typeof savedBacktestFingerprintSchema>;

export const savedBacktestSummarySchema = z.object({
  pair: z.string().min(1).max(40),
  coin: z.string().min(1).max(24),
  timeframe: z.string().min(1).max(10),
  strategy: z.string().min(1).max(100),
  totalTrades: z.number().int().nonnegative(),
  netPnlInr: z.number().finite(),
  grossPnlInr: z.number().finite(),
  totalFeesInr: z.number().nonnegative(),
  totalFundingInr: z.number().finite(),
  winRatePct: z.number().finite(),
  profitFactor: z.number().finite().nullable(),
  maxDrawdownPct: z.number().finite().nonnegative(),
  avgMarginRoiPct: z.number().finite(),
  effectiveLeverage: z.number().finite().nonnegative(),
  fromMs: z.number().int().nonnegative().safe(),
  toMs: z.number().int().nonnegative().safe(),
  warmupBarsLoaded: z.number().int().nonnegative(),
}).strict();

export type SavedBacktestSummary = z.infer<typeof savedBacktestSummarySchema>;

export interface SavedBacktestEntry {
  readonly id: string;
  readonly name: string;
  readonly notes: string;
  readonly tags: readonly string[];
  readonly archived: boolean;
  readonly sourceRunId: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly fingerprint: SavedBacktestFingerprint;
  readonly summary: SavedBacktestSummary;
  readonly report: PracticalBacktestReport;
}

export type SavedBacktestListItem = Omit<SavedBacktestEntry, 'report'>;

const savedBacktestEntrySchema = z.object({
  id: z.string().regex(SAVED_BACKTEST_ID_RE),
  name: z.string().trim().min(1).max(120),
  notes: z.string().max(2000),
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  archived: z.boolean(),
  sourceRunId: z.string().regex(/^bt-[a-f0-9]{24}$/),
  createdAtMs: z.number().int().nonnegative().safe(),
  updatedAtMs: z.number().int().nonnegative().safe(),
  createdAtIso: z.string().max(40),
  updatedAtIso: z.string().max(40),
  fingerprint: savedBacktestFingerprintSchema,
  summary: savedBacktestSummarySchema,
  report: z.record(z.unknown()),
}).strict();

const storeEnvelopeSchema = z.object({
  format: z.literal('LOCAL_SAVED_BACKTESTS_V1'),
  sequence: z.number().int().nonnegative(),
  entries: z.array(savedBacktestEntrySchema).max(500),
  contentSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

interface StoreState {
  sequence: number;
  entries: SavedBacktestEntry[];
}

export const savedBacktestListQuerySchema = z.object({
  q: z.string().max(120).optional(),
  strategy: z.string().max(100).optional(),
  coin: z.string().max(24).optional(),
  timeframe: z.string().max(10).optional(),
  tag: z.string().max(40).optional(),
  includeArchived: z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).optional(),
  sortBy: z.enum([
    'createdAt',
    'updatedAt',
    'netPnlInr',
    'profitFactor',
    'winRatePct',
    'maxDrawdownPct',
    'totalTrades',
    'name',
  ]).default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
}).strict();

export type SavedBacktestListQuery = z.infer<typeof savedBacktestListQuerySchema>;

export const saveCuratedBacktestInputSchema = z.object({
  runId: z.string().regex(/^bt-[a-f0-9]{24}$/),
  name: z.string().trim().min(1).max(120),
  notes: z.string().max(2000).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  strategyRevisionId: z.string().min(1).max(100).optional(),
}).strict();

export const updateSavedBacktestMetadataSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  archived: z.boolean().optional(),
}).strict();

export const compareSavedBacktestsInputSchema = z.object({
  ids: z.array(z.string().regex(SAVED_BACKTEST_ID_RE)).min(2).max(10),
}).strict();

export function computeDatasetHashFromMinutes(records: readonly RestCandleRecord[]): string {
  return sha256CanonicalJson(
    records.map(c => [c.pair, c.openTimeMs, c.open.toFixed(), c.high.toFixed(), c.low.toFixed(), c.close.toFixed(), c.volume.toFixed()]),
  );
}

export function computeDatasetHashFromCandles(candles: readonly ChartCandle[], pair: string, timeframe: string): string {
  return sha256CanonicalJson({
    pair,
    timeframe,
    candles: candles.map(c => [c.timeMs, String(c.open), String(c.high), String(c.low), String(c.close), String(c.volume)]),
  });
}

function summarizeReport(report: PracticalBacktestReport): SavedBacktestSummary {
  const fromMs = report.warmup?.evaluationStartMs ?? report.candles[0]?.timeMs ?? 0;
  const toMs = report.warmup?.evaluationEndMs ?? report.config.endTimeMs ?? Date.parse(report.completedAtIso);
  return {
    pair: report.pair,
    coin: report.config.coin,
    timeframe: report.config.timeframe,
    strategy: report.config.strategy,
    totalTrades: report.summary.totalTrades,
    netPnlInr: report.summary.netPnlInr,
    grossPnlInr: report.summary.grossPnlInr,
    totalFeesInr: report.summary.totalFeesInr,
    totalFundingInr: report.summary.totalFundingInr,
    winRatePct: report.summary.winRatePct,
    profitFactor: report.summary.profitFactor,
    maxDrawdownPct: report.summary.maxDrawdownPct,
    avgMarginRoiPct: report.summary.avgMarginRoiPct,
    effectiveLeverage: report.summary.effectiveLeverage,
    fromMs,
    toMs,
    warmupBarsLoaded: report.warmup?.warmupBarsLoaded ?? 0,
  };
}

function envelopeDigest(state: StoreState): string {
  return evidenceDigest({ sequence: state.sequence, entries: state.entries });
}

function toListItem(entry: SavedBacktestEntry): SavedBacktestListItem {
  const { report: _omit, ...rest } = structuredClone(entry);
  return rest;
}

/** Persistent curated saved backtests store in `.local/saved-backtests.json`, isolated from auto-retained `.local/backtest-reports/**`. */
export class SavedBacktestsStore {
  readonly #file: string;
  readonly #backupFile: string;
  #tail: Promise<unknown> = Promise.resolve();

  public constructor(readonly root: string, readonly nowMs: () => number = Date.now) {
    const resolved = path.resolve(root);
    this.#file = path.join(resolved, 'saved-backtests.json');
    this.#backupFile = path.join(resolved, 'saved-backtests.json.bak');
  }

  public save(input: {
    readonly report: PracticalBacktestReport;
    readonly name: string;
    readonly notes?: string;
    readonly tags?: readonly string[];
    readonly datasetHash: string;
    readonly datasetSource: 'LOCAL_1M_ARCHIVE' | 'REPORT_CANDLES';
    readonly strategyRevision: string;
    readonly strategyRevisionId: string | null;
    readonly paramsHash: string;
  }): Promise<SavedBacktestEntry> {
    return this.#enqueue(async state => {
      const now = this.nowMs();
      const nowIso = new Date(now).toISOString();
      const reportCopy = structuredClone(input.report);
      const reportHash = evidenceDigest(reportCopy);
      const sequence = state.sequence + 1;
      const id = `sb-${sha256CanonicalJson({ sequence, runId: reportCopy.runId, createdAtMs: now, reportHash }).slice(0, 12)}`;
      const normalizedTags = [...new Set((input.tags ?? []).map(t => t.trim()).filter(Boolean))];
      const entry: SavedBacktestEntry = {
        id,
        name: input.name.trim(),
        notes: input.notes ?? '',
        tags: normalizedTags,
        archived: false,
        sourceRunId: reportCopy.runId,
        createdAtMs: now,
        updatedAtMs: now,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        fingerprint: {
          datasetHash: input.datasetHash,
          datasetSource: input.datasetSource,
          strategyId: reportCopy.config.strategy,
          strategyRevision: input.strategyRevision,
          strategyRevisionId: input.strategyRevisionId,
          paramsHash: input.paramsHash,
          enginePolicyVersion: ENGINE_POLICY_VERSION,
          reportHash,
        },
        summary: summarizeReport(reportCopy),
        report: reportCopy,
      };
      savedBacktestEntrySchema.parse(entry);
      const next: StoreState = { sequence, entries: [...state.entries, entry] };
      await this.#writeState(next, state);
      return structuredClone(entry);
    });
  }

  public async list(rawQuery: unknown = {}): Promise<{ readonly savedBacktests: readonly SavedBacktestListItem[]; readonly total: number }> {
    const query = savedBacktestListQuerySchema.parse(rawQuery);
    const includeArchived = query.includeArchived === true || query.includeArchived === 'true' || query.includeArchived === '1';
    const state = await this.#readCurrent();
    const q = query.q?.trim().toLowerCase();
    const filtered = state.entries.filter(entry => {
      if (!includeArchived && entry.archived) return false;
      if (query.strategy && entry.summary.strategy !== query.strategy) return false;
      if (query.coin && entry.summary.coin !== query.coin.toUpperCase()) return false;
      if (query.timeframe && entry.summary.timeframe !== query.timeframe) return false;
      if (query.tag && !entry.tags.some(t => t.toLowerCase() === query.tag!.trim().toLowerCase())) return false;
      if (q) {
        const haystack = [entry.name, entry.notes, entry.summary.strategy, entry.summary.coin, entry.sourceRunId, ...entry.tags]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const dir = query.sortDir === 'asc' ? 1 : -1;
    const sorted = [...filtered].sort((a, b) => {
      if (query.sortBy === 'name') return a.name.localeCompare(b.name) * dir || a.id.localeCompare(b.id);
      if (query.sortBy === 'createdAt') return (a.createdAtMs - b.createdAtMs) * dir || a.id.localeCompare(b.id);
      if (query.sortBy === 'updatedAt') return (a.updatedAtMs - b.updatedAtMs) * dir || a.id.localeCompare(b.id);
      if (query.sortBy === 'profitFactor') {
        const pa = a.summary.profitFactor ?? -1;
        const pb = b.summary.profitFactor ?? -1;
        return (pa - pb) * dir || a.id.localeCompare(b.id);
      }
      const va = a.summary[query.sortBy];
      const vb = b.summary[query.sortBy];
      return (va - vb) * dir || a.id.localeCompare(b.id);
    });

    return { savedBacktests: sorted.map(toListItem), total: sorted.length };
  }

  public async get(id: string): Promise<SavedBacktestEntry> {
    if (!SAVED_BACKTEST_ID_RE.test(id)) throw new Error('SAVED_BACKTEST_NOT_FOUND');
    const state = await this.#readCurrent();
    const found = state.entries.find(e => e.id === id);
    if (!found) throw new Error('SAVED_BACKTEST_NOT_FOUND');
    if (evidenceDigest(found.report) !== found.fingerprint.reportHash) {
      throw new Error('SAVED_BACKTEST_INTEGRITY_FAILED');
    }
    return structuredClone(found);
  }

  public updateMetadata(id: string, rawPatch: unknown): Promise<SavedBacktestEntry> {
    if (!SAVED_BACKTEST_ID_RE.test(id)) throw new Error('SAVED_BACKTEST_NOT_FOUND');
    const patch = updateSavedBacktestMetadataSchema.parse(rawPatch);
    return this.#enqueue(async state => {
      const idx = state.entries.findIndex(e => e.id === id);
      if (idx < 0) throw new Error('SAVED_BACKTEST_NOT_FOUND');
      const current = state.entries[idx]!;
      if (evidenceDigest(current.report) !== current.fingerprint.reportHash) {
        throw new Error('SAVED_BACKTEST_INTEGRITY_FAILED');
      }
      const now = this.nowMs();
      const updated: SavedBacktestEntry = {
        ...current,
        name: patch.name !== undefined ? patch.name.trim() : current.name,
        notes: patch.notes !== undefined ? patch.notes : current.notes,
        tags: patch.tags !== undefined ? [...new Set(patch.tags.map(t => t.trim()).filter(Boolean))] : current.tags,
        archived: patch.archived !== undefined ? patch.archived : current.archived,
        updatedAtMs: now,
        updatedAtIso: new Date(now).toISOString(),
        // Sealed report & fingerprint are immutable across metadata edits.
        fingerprint: current.fingerprint,
        summary: current.summary,
        report: current.report,
      };
      const nextEntries = [...state.entries];
      nextEntries[idx] = updated;
      const next: StoreState = { sequence: state.sequence, entries: nextEntries };
      await this.#writeState(next, state);
      return structuredClone(updated);
    });
  }

  public duplicate(id: string, rawInput: unknown = {}): Promise<SavedBacktestEntry> {
    if (!SAVED_BACKTEST_ID_RE.test(id)) throw new Error('SAVED_BACKTEST_NOT_FOUND');
    const input = z.object({ name: z.string().trim().min(1).max(120).optional() }).strict().parse(rawInput ?? {});
    return this.#enqueue(async state => {
      const source = state.entries.find(e => e.id === id);
      if (!source) throw new Error('SAVED_BACKTEST_NOT_FOUND');
      if (evidenceDigest(source.report) !== source.fingerprint.reportHash) {
        throw new Error('SAVED_BACKTEST_INTEGRITY_FAILED');
      }
      const now = this.nowMs();
      const nowIso = new Date(now).toISOString();
      const sequence = state.sequence + 1;
      const copyId = `sb-${sha256CanonicalJson({ sequence, duplicatedFrom: source.id, createdAtMs: now, reportHash: source.fingerprint.reportHash }).slice(0, 12)}`;
      const entry: SavedBacktestEntry = {
        ...structuredClone(source),
        id: copyId,
        name: input.name?.trim() || `${source.name} (Copy)`,
        archived: false,
        createdAtMs: now,
        updatedAtMs: now,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      const next: StoreState = { sequence, entries: [...state.entries, entry] };
      await this.#writeState(next, state);
      return structuredClone(entry);
    });
  }

  public remove(id: string, archiveOnly = false): Promise<{ readonly deleted: boolean; readonly archived: boolean; readonly id: string }> {
    if (!SAVED_BACKTEST_ID_RE.test(id)) throw new Error('SAVED_BACKTEST_NOT_FOUND');
    if (archiveOnly) {
      return this.updateMetadata(id, { archived: true }).then(() => ({ deleted: false, archived: true, id }));
    }
    return this.#enqueue(async state => {
      const idx = state.entries.findIndex(e => e.id === id);
      if (idx < 0) throw new Error('SAVED_BACKTEST_NOT_FOUND');
      const nextEntries = state.entries.filter(e => e.id !== id);
      await this.#writeState({ sequence: state.sequence, entries: nextEntries }, state);
      return { deleted: true, archived: false, id };
    });
  }

  public async compare(rawInput: unknown) {
    const { ids } = compareSavedBacktestsInputSchema.parse(rawInput);
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length < 2) throw new Error('INVALID_SAVED_BACKTEST_COMPARE');
    const loaded = await Promise.all(uniqueIds.map(id => this.get(id)));
    const baseline = loaded[0]!;
    return {
      baselineId: baseline.id,
      entries: loaded.map(entry => ({
        ...toListItem(entry),
        config: entry.report.config,
        diagnostics: entry.report.diagnostics,
      })),
      deltasFromBaseline: loaded.map(entry => ({
        id: entry.id,
        name: entry.name,
        netPnlDeltaInr: entry.summary.netPnlInr - baseline.summary.netPnlInr,
        grossPnlDeltaInr: entry.summary.grossPnlInr - baseline.summary.grossPnlInr,
        totalFeesDeltaInr: entry.summary.totalFeesInr - baseline.summary.totalFeesInr,
        winRateDeltaPct: entry.summary.winRatePct - baseline.summary.winRatePct,
        profitFactorDelta:
          entry.summary.profitFactor !== null && baseline.summary.profitFactor !== null
            ? entry.summary.profitFactor - baseline.summary.profitFactor
            : null,
        maxDrawdownDeltaPct: entry.summary.maxDrawdownPct - baseline.summary.maxDrawdownPct,
        totalTradesDelta: entry.summary.totalTrades - baseline.summary.totalTrades,
      })),
    };
  }

  #enqueue<T>(work: (state: StoreState) => Promise<T>): Promise<T> {
    const op = this.#tail.then(async () => {
      const state = await this.#readCurrent();
      return work(state);
    });
    this.#tail = op.catch(() => undefined);
    return op;
  }

  async #readCurrent(): Promise<StoreState> {
    try {
      return await this.#readFile(this.#file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { sequence: 0, entries: [] };
      }
      throw error;
    }
  }

  async #readFile(file: string): Promise<StoreState> {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_STORE_BYTES) {
      throw new Error('SAVED_BACKTESTS_INVALID');
    }
    const raw = JSON.parse(await fs.readFile(file, 'utf8')) as {
      format?: string;
      sequence: number;
      entries: SavedBacktestEntry[];
      contentSha256: string;
    };
    const parsed = storeEnvelopeSchema.parse(raw);
    const rawState = { sequence: raw.sequence, entries: raw.entries };
    if (envelopeDigest(rawState) !== parsed.contentSha256) {
      throw new Error('SAVED_BACKTEST_INTEGRITY_FAILED');
    }
    return {
      sequence: parsed.sequence,
      entries: parsed.entries.map(e => structuredClone(e) as unknown as SavedBacktestEntry),
    };
  }

  async #writeState(next: StoreState, previous: StoreState): Promise<void> {
    await fs.mkdir(path.dirname(this.#file), { recursive: true });
    if (previous.entries.length > 0 || previous.sequence > 0) {
      await this.#writeEnvelope(this.#backupFile, previous);
    }
    await this.#writeEnvelope(this.#file, next);
  }

  async #writeEnvelope(file: string, state: StoreState): Promise<void> {
    const temp = `${file}.${process.pid}.${process.hrtime.bigint()}.tmp`;
    const payload = JSON.stringify({
      format: 'LOCAL_SAVED_BACKTESTS_V1',
      sequence: state.sequence,
      entries: state.entries,
      contentSha256: envelopeDigest(state),
    }, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > MAX_STORE_BYTES) {
      throw new Error('SAVED_BACKTESTS_CAPACITY_LIMIT');
    }
    try {
      const handle = await fs.open(temp, 'wx');
      try {
        await handle.writeFile(payload, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(temp, file);
    } finally {
      await fs.unlink(temp).catch(() => undefined);
    }
  }
}
