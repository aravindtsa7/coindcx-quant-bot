import type { SavedBacktestEntry } from './saved-backtests-store';
import {
  HistoricalStrategySession,
  backtestConfigSchema,
  fundingLabel,
  parseBacktestConfig,
  researchPair,
  strategyParameters,
  timeframeResolution,
  type PracticalBacktestConfig,
} from '../integration/coindcx/live/practical-backtest-runner';
import {
  UNSUPPORTED_PROVIDER_CAPABILITIES,
  resolveBacktestStrategyDefaults,
  type UnsupportedProviderCapabilityDisclosure,
} from '../integration/coindcx/live/practical-backtest-delta-adapter';
import { createBotRiskPolicy } from '../integration/coindcx/live/practical-bot-evaluation';
import { RESEARCH_STRATEGY_DEFINITIONS, getStrategyCatalogEntry } from '../strategies';

export type PaperEligibilityCheckStatus = 'PASS' | 'FAIL' | 'ADVISORY';

export interface PaperEligibilityCheck {
  readonly code: string;
  readonly status: PaperEligibilityCheckStatus;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export type ReplayFreshnessStatus = 'EXACT_MATCH' | 'DRIFT_DETECTED' | 'UNVERIFIED';

export interface ReplayFreshnessAdvisory {
  readonly status: ReplayFreshnessStatus;
  readonly summary: string;
  readonly replayReportHash?: string | null;
  readonly driftReasons?: readonly string[];
  readonly checkedAtMs?: number;
}

export interface PaperDeployOverrides {
  readonly confirmLive?: boolean | undefined;
  readonly liveEnabled?: boolean | undefined;
  readonly autonomousDaemon?: boolean | undefined;
  readonly fundingSource?: string | undefined;
  readonly triggerSource?: string | undefined;
  readonly leverage?: number | undefined;
  readonly name?: string | undefined;
}

export interface PaperOperatorDisclosure {
  readonly executionMode: 'PAPER_ONLY';
  readonly steppingModel: 'MANUAL_OPERATOR_STEPPED';
  readonly liveExecutionLocked: true;
  readonly autonomousDaemonSupported: false;
  readonly riskPolicySummary: string;
  readonly unsupportedCapabilities: readonly UnsupportedProviderCapabilityDisclosure[];
}

export interface PaperEligibilityReport {
  readonly eligible: boolean;
  readonly savedBacktestId: string;
  readonly savedBacktestName: string;
  readonly reportHash: string;
  readonly runId: string;
  readonly strategyId: string;
  readonly strategyTitle: string;
  readonly strategySourceProject: string;
  readonly strategyRevision: string;
  readonly strategyRevisionId: string | null;
  readonly paramsHash: string;
  readonly coin: string;
  readonly timeframe: string;
  readonly leverage: number;
  readonly evaluatedAtMs: number;
  readonly replayAdvisory: ReplayFreshnessAdvisory;
  readonly checks: readonly PaperEligibilityCheck[];
  readonly refusalReasons: readonly string[];
  readonly disclosure: PaperOperatorDisclosure;
}

export class PaperEligibilityError extends Error {
  public readonly code = 'PAPER_ELIGIBILITY_REFUSED';
  public readonly report: PaperEligibilityReport;

  public constructor(report: PaperEligibilityReport) {
    super(
      `PAPER_ELIGIBILITY_REFUSED: ${report.refusalReasons.join('; ') || 'Saved backtest is not eligible for Paper deployment'}`,
    );
    this.name = 'PaperEligibilityError';
    this.report = report;
  }
}

export interface EvaluatePaperEligibilityInput {
  readonly entry: SavedBacktestEntry;
  readonly integrityValid: boolean;
  readonly trackedCoins: readonly string[];
  readonly existingPaperSessionCount: number;
  readonly admissionStopped?: boolean;
  readonly maxPaperSessions?: number;
  readonly replayAdvisory: ReplayFreshnessAdvisory;
  readonly nowMs: number;
  readonly deployOverrides?: PaperDeployOverrides;
}

const MAX_COINDCX_PAPER_LEVERAGE = 20;
const MIN_COINDCX_PAPER_LEVERAGE = 1;
const M7_PER_TRADE_RISK_BUDGET_FRACTION = 0.0025;

/**
 * Extracts a Paper-compatible config input from a curated saved backtest report,
 * applying optional validated overrides without losing strategy parameters or protection settings.
 */
export function buildPaperConfigInputFromSavedBacktest(
  entry: SavedBacktestEntry,
  leverageOverride?: number,
): Record<string, unknown> {
  const reportConfig = (entry.report?.config ?? {}) as unknown as Record<string, unknown>;
  const input: Record<string, unknown> = { ...reportConfig };
  if (leverageOverride !== undefined) {
    input['leverage'] = leverageOverride;
  }
  return input;
}

/**
 * Evaluates whether a curated saved backtest meets all server-authoritative strategy,
 * lineage, CoinDCX leverage, capability, capacity, and M7 risk requirements for Paper deployment.
 */
export function evaluateSavedBacktestPaperEligibility(
  input: EvaluatePaperEligibilityInput,
): PaperEligibilityReport {
  const {
    entry,
    integrityValid,
    trackedCoins,
    existingPaperSessionCount,
    admissionStopped = false,
    maxPaperSessions = 20,
    replayAdvisory,
    nowMs,
    deployOverrides,
  } = input;

  const checks: PaperEligibilityCheck[] = [];
  const refusalReasons: string[] = [];

  const fail = (code: string, message: string, details?: Readonly<Record<string, unknown>>): void => {
    checks.push(details ? { code, status: 'FAIL', message, details } : { code, status: 'FAIL', message });
    refusalReasons.push(`${code}: ${message}`);
  };
  const pass = (code: string, message: string, details?: Readonly<Record<string, unknown>>): void => {
    checks.push(details ? { code, status: 'PASS', message, details } : { code, status: 'PASS', message });
  };

  const fp = entry.fingerprint;
  const reportConfig = (entry.report?.config ?? {}) as unknown as Record<string, unknown>;
  const strategyId = String(reportConfig['strategy'] ?? fp?.strategyId ?? entry.summary?.strategy ?? '');

  // 1. Saved-result integrity & immutable lineage check
  const hasLineage =
    Boolean(entry.id)
    && Boolean(entry.sourceRunId)
    && Boolean(fp?.reportHash)
    && Boolean(fp?.paramsHash)
    && Boolean(fp?.strategyId);
  if (!integrityValid || !hasLineage) {
    fail(
      'SAVED_BACKTEST_INTEGRITY_FAILED',
      'Saved backtest integrity verification or immutable lineage metadata failed.',
      { integrityValid, hasLineage },
    );
  } else {
    pass('SAVED_BACKTEST_LINEAGE', 'Saved backtest integrity checksum and immutable lineage verified.', {
      savedBacktestId: entry.id,
      reportHash: fp.reportHash,
      runId: entry.sourceRunId,
      paramsHash: fp.paramsHash,
      strategyRevision: fp.strategyRevision,
      strategyRevisionId: fp.strategyRevisionId,
    });
  }

  const rawLeverage = reportConfig['leverage'] ?? entry.summary?.effectiveLeverage;
  const requestedLeverage = deployOverrides?.leverage ?? Number(rawLeverage);

  // 2. Unsupported capabilities & live-lock check
  const unsupportedRequested: string[] = [];
  if (deployOverrides?.confirmLive === true || deployOverrides?.liveEnabled === true || reportConfig['confirmLive'] === true) {
    unsupportedRequested.push('LIVE_EXECUTION_LOCKED');
  }
  if (deployOverrides?.autonomousDaemon === true || reportConfig['autonomousDaemon'] === true) {
    unsupportedRequested.push('AUTONOMOUS_DAEMON_UNSUPPORTED');
  }
  if (deployOverrides?.fundingSource === 'HISTORICAL_8H' || String(reportConfig['fundingMode'] ?? '') === 'HISTORICAL_8H') {
    unsupportedRequested.push('HISTORICAL_8H_FUNDING_FEED');
  }
  if (
    deployOverrides?.triggerSource === 'MARK'
    || deployOverrides?.triggerSource === 'MARK_1M'
    || String(reportConfig['triggerSource'] ?? '') === 'MARK'
  ) {
    unsupportedRequested.push('MARK_PRICE_1M_TRIGGERS');
  }

  if (unsupportedRequested.length > 0) {
    fail(
      'UNSUPPORTED_CAPABILITY_REQUESTED',
      `Requested unsupported or locked capabilities: ${unsupportedRequested.join(', ')}`,
      { unsupportedRequested },
    );
  } else {
    pass(
      'PROVIDER_CAPABILITIES',
      'Uses CoinDCX public traded OHLC candles with modeled fixed-bps funding only; LIVE LOCKED.',
    );
  }

  // 3. CoinDCX leverage bounds check (1x-20x)
  if (
    !Number.isFinite(requestedLeverage)
    || requestedLeverage < MIN_COINDCX_PAPER_LEVERAGE
    || requestedLeverage > MAX_COINDCX_PAPER_LEVERAGE
  ) {
    fail(
      'COINDCX_LEVERAGE_OUT_OF_BOUNDS',
      `Requested leverage ${String(requestedLeverage)}x violates CoinDCX Paper bounds (${MIN_COINDCX_PAPER_LEVERAGE}x-${MAX_COINDCX_PAPER_LEVERAGE}x).`,
      { leverage: requestedLeverage, minLeverage: MIN_COINDCX_PAPER_LEVERAGE, maxLeverage: MAX_COINDCX_PAPER_LEVERAGE },
    );
  } else {
    pass(
      'COINDCX_LEVERAGE_BOUNDS',
      `Leverage ${requestedLeverage}x is within CoinDCX limits (${MIN_COINDCX_PAPER_LEVERAGE}x-${MAX_COINDCX_PAPER_LEVERAGE}x).`,
      { leverage: requestedLeverage },
    );
  }

  // 4. Config parsing & Strategy Catalog / Paper Engine executability check
  let parsedConfig: PracticalBacktestConfig | null = null;
  let strategyTitle = strategyId;
  let strategySourceProject = 'unknown';

  const normalizedConfigInput = buildPaperConfigInputFromSavedBacktest(entry, deployOverrides?.leverage);
  const catalogEntry = getStrategyCatalogEntry(strategyId);

  if (!catalogEntry) {
    fail(
      'STRATEGY_NOT_EXECUTABLE_IN_PAPER',
      `Strategy "${strategyId}" is not registered in strategy-catalog.ts.`,
      { strategyId },
    );
  } else {
    strategyTitle = catalogEntry.displayName;
    strategySourceProject = catalogEntry.sourceProject;
    const hasM7Definition = RESEARCH_STRATEGY_DEFINITIONS.some(
      (def) =>
        def.strategyId === catalogEntry.kernelIdentity.definitionId
        && def.strategyVersion === catalogEntry.kernelIdentity.version,
    );
    const paperSupportedInCatalog =
      catalogEntry.lifecycle.paperIntegrationAvailable === true
      && catalogEntry.paperCapability === 'GATED_WITH_M7_RISK'
      && hasM7Definition;

    if (!paperSupportedInCatalog) {
      fail(
        'STRATEGY_NOT_EXECUTABLE_IN_PAPER',
        `Strategy "${catalogEntry.displayName}" (${catalogEntry.id}) is offline-research-only (paperCapability=${catalogEntry.paperCapability}, implementationStatus=${catalogEntry.implementationStatus}) and is not registered in frozen M7 RESEARCH_STRATEGY_DEFINITIONS.`,
        {
          strategyId: catalogEntry.id,
          sourceProject: catalogEntry.sourceProject,
          paperCapability: catalogEntry.paperCapability,
          implementationStatus: catalogEntry.implementationStatus,
          paperIntegrationAvailable: catalogEntry.lifecycle.paperIntegrationAvailable,
          hasM7Definition,
        },
      );
    } else {
      try {
        const defaulted = resolveBacktestStrategyDefaults(normalizedConfigInput);
        const schemaChecked = backtestConfigSchema.safeParse(defaulted);
        if (!schemaChecked.success) {
          throw new Error(schemaChecked.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
        }
        parsedConfig = parseBacktestConfig(defaulted);
        const pair = researchPair(parsedConfig.coin);
        const minutes = Number(timeframeResolution[parsedConfig.timeframe]);
        new HistoricalStrategySession(pair, parsedConfig.strategy, minutes, 0, strategyParameters(parsedConfig));
        fundingLabel(parsedConfig);
        pass(
          'STRATEGY_EXECUTABLE_IN_PAPER',
          `Strategy "${catalogEntry.displayName}" (${catalogEntry.sourceProject}) instantiated cleanly in Paper Engine with M7 lineage support.`,
          { strategyId: parsedConfig.strategy, sourceProject: catalogEntry.sourceProject, timeframe: parsedConfig.timeframe },
        );
      } catch (error) {
        fail(
          'STRATEGY_NOT_EXECUTABLE_IN_PAPER',
          error instanceof Error ? error.message : String(error),
          { strategyId },
        );
      }
    }
  }

  // 5. Tracked coin & Paper session capacity admission check
  const coin = parsedConfig?.coin ?? entry.summary.coin;
  const timeframe = parsedConfig?.timeframe ?? entry.summary.timeframe;
  if (!trackedCoins.includes(coin)) {
    fail(
      'UNTRACKED_COIN',
      `Coin "${coin}" is not in the workspace tracked coins list (${trackedCoins.join(', ') || 'none'}).`,
      { coin, trackedCoins },
    );
  } else {
    pass('TRACKED_COIN_ADMISSION', `Coin "${coin}" is tracked in the current workspace.`, { coin });
  }

  if (admissionStopped) {
    fail(
      'OPERATOR_ADMISSION_STOPPED',
      'Operator emergency stop is active; resume operations before deploying to Paper.',
      { admissionStopped: true },
    );
  } else {
    pass('OPERATOR_ADMISSION', 'Workspace admission controls are open for manual Paper deployment.');
  }

  if (existingPaperSessionCount >= maxPaperSessions) {
    fail(
      'PAPER_SESSION_CAPACITY_EXCEEDED',
      `Paper session limit reached (${existingPaperSessionCount}/${maxPaperSessions}). Remove an old Paper session first.`,
      { existingPaperSessionCount, maxPaperSessions },
    );
  } else {
    pass(
      'PAPER_SESSION_CAPACITY',
      `Paper session capacity available (${existingPaperSessionCount}/${maxPaperSessions}).`,
      { existingPaperSessionCount, maxPaperSessions },
    );
  }

  // 6. M7 Risk Engine & protective stop policy check
  let riskPolicySummary = 'M7 risk policy unavailable';
  if (!parsedConfig) {
    fail(
      'M7_RISK_POLICY_REJECTED',
      'Cannot validate M7 risk policy because strategy configuration failed schema validation.',
    );
  } else {
    try {
      const pair = researchPair(parsedConfig.coin);
      createBotRiskPolicy(pair, String(parsedConfig.capitalInr));
      riskPolicySummary = `M7 SAFE limit: <=${(M7_PER_TRADE_RISK_BUDGET_FRACTION * 100).toFixed(2)}% per-trade SL budget, max 3 consecutive losses`;

      if (parsedConfig.stopLossMode === 'NONE') {
        fail(
          'M7_PROTECTIVE_STOP_REQUIRED',
          'M7 Risk Engine requires an active protective stop-loss (stopLossMode cannot be NONE).',
          { stopLossMode: parsedConfig.stopLossMode },
        );
      } else if (parsedConfig.stopLossMode === 'INR') {
        const budgetInr = parsedConfig.capitalInr * M7_PER_TRADE_RISK_BUDGET_FRACTION;
        if (parsedConfig.stopLossValue > budgetInr) {
          fail(
            'M7_STOP_EXCEEDS_RISK_BUDGET',
            `Configured INR stop loss (${parsedConfig.stopLossValue} INR) exceeds M7 0.25% capital budget (${budgetInr.toFixed(2)} INR).`,
            { stopLossValue: parsedConfig.stopLossValue, budgetInr, capitalInr: parsedConfig.capitalInr },
          );
        } else {
          pass(
            'M7_RISK_POLICY',
            `Protective stop (${parsedConfig.stopLossMode}: ${parsedConfig.stopLossValue} INR) fits M7 0.25% capital budget.`,
            { stopLossMode: parsedConfig.stopLossMode, budgetInr },
          );
        }
      } else {
        pass(
          'M7_RISK_POLICY',
          `Protective stop (${parsedConfig.stopLossMode}) validated against M7 risk policy (${riskPolicySummary}).`,
          { stopLossMode: parsedConfig.stopLossMode },
        );
      }
    } catch (error) {
      fail(
        'M7_RISK_POLICY_REJECTED',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  // 7. Non-blocking Replay Freshness Advisory
  checks.push({
    code: 'REPLAY_FRESHNESS_ADVISORY',
    status: 'ADVISORY',
    message: replayAdvisory.summary,
    details: {
      replayStatus: replayAdvisory.status,
      replayReportHash: replayAdvisory.replayReportHash ?? null,
    },
  });

  return {
    eligible: refusalReasons.length === 0,
    savedBacktestId: entry.id,
    savedBacktestName: entry.name,
    reportHash: fp.reportHash,
    runId: entry.sourceRunId,
    strategyId,
    strategyTitle,
    strategySourceProject,
    strategyRevision: fp.strategyRevision,
    strategyRevisionId: fp.strategyRevisionId,
    paramsHash: fp.paramsHash,
    coin,
    timeframe,
    leverage: Number.isFinite(requestedLeverage) ? requestedLeverage : entry.summary.effectiveLeverage,
    evaluatedAtMs: nowMs,
    replayAdvisory,
    checks,
    refusalReasons,
    disclosure: {
      executionMode: 'PAPER_ONLY',
      steppingModel: 'MANUAL_OPERATOR_STEPPED',
      liveExecutionLocked: true,
      autonomousDaemonSupported: false,
      riskPolicySummary,
      unsupportedCapabilities: UNSUPPORTED_PROVIDER_CAPABILITIES,
    },
  };
}
