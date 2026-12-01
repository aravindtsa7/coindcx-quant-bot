import {
  STRATEGY_CATALOG,
  assertTemplateOfflineEvaluatable,
  createDeltaOfflineIncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  getStrategyCatalogEntry,
  normalizeStrategyParameterAliases,
  validateCatalogParameters,
  type DeltaCandle,
  type DeltaOfflineTemplateId,
  type DeltaStrategyBarResult,
  type StrategyCatalogEntry,
  type StrategyDecision,
  type StrategyKernel,
} from '../../../strategies';
import type { RestCandleRecord } from '../../../market-data/rest-candle-reader';
import { sha256CanonicalJson } from '../../../risk/canonical';
import { withFuturesStrategyDefaults } from './futures-strategies';

export type BacktestStrategyId =
  | 'ema-trend'
  | 'rsi-momentum'
  | 'atr-breakout'
  | 'multi-timeframe-trend'
  | 'supertrend'
  | 'vwap-mean-reversion'
  | 'liquidity_sweep_sfp'
  | 'liquidity_sweep_mss'
  | 'vol_climax_reversal'
  | 'bb_squeeze_adx'
  | DeltaOfflineTemplateId;

export const ALL_BACKTEST_STRATEGY_IDS = STRATEGY_CATALOG.map((entry) => entry.id) as [
  BacktestStrategyId,
  ...BacktestStrategyId[],
];

export interface UnsupportedProviderCapabilityDisclosure {
  readonly capability: 'HISTORICAL_8H_FUNDING_FEED' | 'MARK_PRICE_1M_TRIGGERS';
  readonly code: 'UNSUPPORTED_PROVIDER_CAPABILITY';
  readonly status: 'UNAVAILABLE_UNVERIFIED_DATASET';
  readonly summary: string;
}

export const UNSUPPORTED_PROVIDER_CAPABILITIES: readonly UnsupportedProviderCapabilityDisclosure[] = Object.freeze([
  Object.freeze({
    capability: 'HISTORICAL_8H_FUNDING_FEED',
    code: 'UNSUPPORTED_PROVIDER_CAPABILITY',
    status: 'UNAVAILABLE_UNVERIFIED_DATASET',
    summary: 'Historical 8h funding rates are unavailable on CoinDCX public feeds; modeled fixed-bps funding is used only when configured, never silent proxy reconstruction.',
  }),
  Object.freeze({
    capability: 'MARK_PRICE_1M_TRIGGERS',
    code: 'UNSUPPORTED_PROVIDER_CAPABILITY',
    status: 'UNAVAILABLE_UNVERIFIED_DATASET',
    summary: 'Historical 1m mark-price candles are unavailable on CoinDCX public feeds; only traded OHLC triggers are supported without silent mark substitution.',
  }),
]);

export function isDeltaOfflineStrategyId(strategyId: string): strategyId is DeltaOfflineTemplateId {
  return getStrategyCatalogEntry(strategyId)?.sourceProject === 'delta-futures-bot';
}

export function resolveBacktestStrategyDefaults(input: unknown): unknown {
  const withFutures = withFuturesStrategyDefaults(input);
  if (!withFutures || typeof withFutures !== 'object' || Array.isArray(withFutures)) {
    return withFutures;
  }
  const record = withFutures as Record<string, unknown>;
  const strategy = typeof record['strategy'] === 'string' ? record['strategy'] : '';
  if (!isDeltaOfflineStrategyId(strategy) || record['holdSignalOnZero'] !== undefined) {
    return withFutures;
  }
  return { ...record, holdSignalOnZero: true };
}

export function normalizeDeltaBacktestParameters(
  strategyId: DeltaOfflineTemplateId,
  rawParams: Readonly<Record<string, unknown>>,
  explicitRtCost?: number,
): {
  readonly catalogEntry: StrategyCatalogEntry;
  readonly normalized: Readonly<Record<string, unknown>>;
} {
  const catalogEntry = assertTemplateOfflineEvaluatable(strategyId);
  const canonicalInput = normalizeStrategyParameterAliases(strategyId, rawParams);
  const merged: Record<string, unknown> = { ...canonicalInput };
  if (
    explicitRtCost !== undefined
    && !Object.hasOwn(merged, 'rt_cost')
    && catalogEntry.parameters.some((param) => param.key === 'rt_cost')
  ) {
    merged['rt_cost'] = explicitRtCost;
  }
  const validation = validateCatalogParameters(strategyId, merged);
  if (!validation.ok) {
    throw new Error(`INVALID_STRATEGY_PARAMETERS: ${validation.errors.join('; ')}`);
  }
  return { catalogEntry, normalized: validation.normalized };
}

export function toDeltaCandle(record: RestCandleRecord, stepMinutes: number): DeltaCandle {
  return {
    openTimeMs: record.openTimeMs,
    closeTimeMs: record.openTimeMs + stepMinutes * 60_000,
    open: record.open.toNumber(),
    high: record.high.toNumber(),
    low: record.low.toNumber(),
    close: record.close.toNumber(),
    volume: record.volume.toNumber(),
  };
}

const FOUR_HOURS_MS = 240 * 60_000;

/**
 * Aggregates complete, contiguous UTC 4h closed candles strictly bounded by `maxCloseTimeExclusiveMs`.
 * Partial or gapped 4h buckets are excluded to preserve strict causal no-lookahead guarantees.
 */
export function buildClosed4hDeltaCandles(
  records: readonly RestCandleRecord[],
  sourceStepMinutes: number,
  maxCloseTimeExclusiveMs: number,
): DeltaCandle[] {
  if (!Number.isInteger(sourceStepMinutes) || sourceStepMinutes < 1 || 240 % sourceStepMinutes !== 0) {
    throw new Error(`NON_DIVISIBLE_MACRO_SOURCE: ${sourceStepMinutes}`);
  }
  const stepMs = sourceStepMinutes * 60_000;
  const expectedBarsPerBucket = 240 / sourceStepMinutes;
  const byBucket = new Map<number, Map<number, RestCandleRecord>>();

  for (const bar of records) {
    const closeTimeMs = bar.openTimeMs + stepMs;
    if (closeTimeMs > maxCloseTimeExclusiveMs || bar.openTimeMs % stepMs !== 0) continue;
    const bucketStart = Math.floor(bar.openTimeMs / FOUR_HOURS_MS) * FOUR_HOURS_MS;
    if (bucketStart + FOUR_HOURS_MS > maxCloseTimeExclusiveMs) continue;
    let bucket = byBucket.get(bucketStart);
    if (!bucket) {
      bucket = new Map<number, RestCandleRecord>();
      byBucket.set(bucketStart, bucket);
    }
    bucket.set(bar.openTimeMs, bar);
  }

  const out: DeltaCandle[] = [];
  const bucketStarts = [...byBucket.keys()].sort((a, b) => a - b);
  for (const bucketStart of bucketStarts) {
    const bucket = byBucket.get(bucketStart)!;
    if (bucket.size !== expectedBarsPerBucket) continue;
    let valid = true;
    let high = Number.NEGATIVE_INFINITY;
    let low = Number.POSITIVE_INFINITY;
    let volume = 0;
    let firstOpen = 0;
    let lastClose = 0;
    for (let k = 0; k < expectedBarsPerBucket; k++) {
      const bar = bucket.get(bucketStart + k * stepMs);
      if (!bar) {
        valid = false;
        break;
      }
      const o = bar.open.toNumber();
      const h = bar.high.toNumber();
      const l = bar.low.toNumber();
      const c = bar.close.toNumber();
      const v = bar.volume.toNumber();
      if (k === 0) firstOpen = o;
      if (k === expectedBarsPerBucket - 1) lastClose = c;
      if (h > high) high = h;
      if (l < low) low = l;
      volume += v;
    }
    if (!valid) continue;
    out.push({
      openTimeMs: bucketStart,
      closeTimeMs: bucketStart + FOUR_HOURS_MS,
      open: firstOpen,
      high,
      low,
      close: lastClose,
      volume,
    });
  }
  return out;
}

export interface DeltaStrategySessionAdapter {
  readonly kernel: StrategyKernel;
  update(record: RestCandleRecord): {
    readonly decision: StrategyDecision;
    readonly indicators: Readonly<Record<string, unknown>>;
    readonly deltaEvent: DeltaStrategyBarResult;
  };
}

export function createDeltaStrategySession(
  pair: string,
  strategy: DeltaOfflineTemplateId,
  minutes: number,
  overrides: Readonly<Record<string, unknown>> = {},
  closed4hBars?: readonly DeltaCandle[],
): DeltaStrategySessionAdapter {
  const { catalogEntry, normalized } = normalizeDeltaBacktestParameters(strategy, overrides);
  const externalMacroSource = closed4hBars && closed4hBars.length > 0
    ? createValidatedClosed4hMacroSource(closed4hBars, { gapPolicy: 'ALLOW_GAPS', label: `${pair}-4h` })
    : undefined;
  const evaluator = createDeltaOfflineIncrementalEvaluator(
    strategy,
    normalized,
    minutes,
    externalMacroSource ? { externalMacroSource } : undefined,
  );
  const parameterHash = sha256CanonicalJson(JSON.stringify({
    strategyId: catalogEntry.kernelIdentity.definitionId,
    strategyVersion: catalogEntry.version,
    parameters: normalized,
  }));
  const strategyInstanceId = sha256CanonicalJson(JSON.stringify({
    pair,
    strategyId: catalogEntry.kernelIdentity.definitionId,
    strategyVersion: catalogEntry.version,
    triggerTimeframeMinutes: minutes,
    parameterHash,
  }));

  const kernel: StrategyKernel = {
    strategyId: catalogEntry.kernelIdentity.definitionId,
    strategyVersion: catalogEntry.version,
    normalizedParameters: normalized,
    parameterHash,
    strategyInstanceId,
    pair,
    indicatorBootstrapIdentity: [],
    triggerTimeframeMinutes: minutes,
    indicatorRequirements: [],
    isTerminated: false,
    evaluate: () => {
      throw new Error('DELTA_ADAPTER_DIRECT_EVALUATE_UNSUPPORTED');
    },
  };

  let sequence = 0;
  return {
    kernel,
    update(record: RestCandleRecord) {
      const candle = toDeltaCandle(record, minutes);
      const step = evaluator.pushCandle(candle);
      sequence += 1;
      const targetExposure = step.signal === 1 ? 'LONG' : step.signal === -1 ? 'SHORT' : 'FLAT';
      const reasonCodes: string[] = [];
      if (step.requestsPositionExit) reasonCodes.push(step.exitEvent);
      else if (step.signal === 0 && (step.condLong || step.condShort)) reasonCodes.push('NO_TRANSITION');
      else if (step.signal === 0 && (step.rawCondLong || step.rawCondShort)) reasonCodes.push('FILTERED_SIGNAL');
      else if (step.signal !== 0) reasonCodes.push(step.entryEvent);

      const decisionId = sha256CanonicalJson(JSON.stringify({
        strategyInstanceId,
        decisionSequence: sequence,
        evaluationTimeMs: step.closeTimeMs,
        targetExposure,
      }));

      return {
        decision: {
          decisionId,
          decisionSequence: sequence,
          strategyInstanceId,
          strategyId: catalogEntry.kernelIdentity.definitionId,
          strategyVersion: catalogEntry.version,
          parameterHash,
          pair,
          evaluationTimeMs: step.closeTimeMs,
          triggerTimeframeMinutes: minutes,
          status: 'READY',
          targetExposure,
          reasonCodes,
        },
        indicators: {},
        deltaEvent: step,
      };
    },
  };
}
