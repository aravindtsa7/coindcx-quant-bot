import { deepCopyFreeze } from '../core/immutable';
import {
  getStrategyCatalogEntry,
  validateCatalogParameters,
  type BacktestTimeframeLabel,
  type BacktestTimeframeMinutes,
  type CatalogParameterValidationResult,
  type StrategyParameterValue,
} from '../core/strategy-catalog';

export type CapabilitySupportStatus =
  | 'SUPPORTED'
  | 'UNAVAILABLE_UNVERIFIED_DATASET'
  | 'DEFERRED_UNSUPPORTED';

export interface CapabilityDescriptor {
  readonly status: CapabilitySupportStatus;
  readonly summary: string;
}

export interface ResearchCapabilityContract {
  readonly leverageRange: { readonly min: 1; readonly max: 20 };
  readonly liveTradingLocked: true;
  readonly offlineZeroCdnCsp: true;
  readonly advancedSettingsLayout: 'INLINE_COLLAPSIBLE_DRAWER';
  readonly supportedTimeframes: readonly BacktestTimeframeLabel[];
  readonly supportedTimeframesMinutes: readonly BacktestTimeframeMinutes[];
  readonly capabilities: {
    readonly minuteIntrabarReplay: CapabilityDescriptor;
    readonly modeledFixedBpsFunding: CapabilityDescriptor;
    readonly isolatedMarginLeverage1To20x: CapabilityDescriptor;
    readonly manualSteppedPaperTrading: CapabilityDescriptor;
    readonly markPriceTriggers: CapabilityDescriptor;
    readonly historicalFundingFeed: CapabilityDescriptor;
    readonly leverageAbove20x: CapabilityDescriptor;
    readonly sharedCapitalPortfolio: CapabilityDescriptor;
    readonly autonomousPaperOrLiveRunner: CapabilityDescriptor;
  };
}

export const RESEARCH_CAPABILITY_CONTRACT: ResearchCapabilityContract = deepCopyFreeze({
  leverageRange: { min: 1, max: 20 },
  liveTradingLocked: true,
  offlineZeroCdnCsp: true,
  advancedSettingsLayout: 'INLINE_COLLAPSIBLE_DRAWER',
  supportedTimeframes: ['1m', '3m', '5m', '15m', '30m', '45m', '1h', '2h', '4h'],
  supportedTimeframesMinutes: [1, 3, 5, 15, 30, 45, 60, 120, 240],
  capabilities: {
    minuteIntrabarReplay: {
      status: 'SUPPORTED',
      summary: '1m OHLCV intrabar SL/TP/trailing/breakeven/liquidation protection replay from verified local 1m archives.',
    },
    modeledFixedBpsFunding: {
      status: 'SUPPORTED',
      summary: '8h funding modeled at explicit operator fixed bps (EXCLUDED or MODELED_FIXED_BPS).',
    },
    isolatedMarginLeverage1To20x: {
      status: 'SUPPORTED',
      summary: 'Isolated margin leverage strictly bounded to 1x-20x.',
    },
    manualSteppedPaperTrading: {
      status: 'SUPPORTED',
      summary: 'Operator-stepped virtual paper sessions with M7 Risk Engine gating and isolated virtual books.',
    },
    markPriceTriggers: {
      status: 'UNAVAILABLE_UNVERIFIED_DATASET',
      summary: 'Historical 1m mark-price datasets are unavailable/unverified in the current local CoinDCX implementation; only trade OHLCV replay is available.',
    },
    historicalFundingFeed: {
      status: 'UNAVAILABLE_UNVERIFIED_DATASET',
      summary: 'Historical 8h funding-rate datasets are unavailable/unverified in the current local CoinDCX implementation; only EXCLUDED or MODELED_FIXED_BPS is supported.',
    },
    leverageAbove20x: {
      status: 'DEFERRED_UNSUPPORTED',
      summary: 'CoinDCX futures leverage is capped at 1x-20x; Delta 200x leverage is excluded under CoinDCX policy.',
    },
    sharedCapitalPortfolio: {
      status: 'DEFERRED_UNSUPPORTED',
      summary: 'Single-coin runner only; independent multi-coin runs are never summed as shared-capital portfolios.',
    },
    autonomousPaperOrLiveRunner: {
      status: 'DEFERRED_UNSUPPORTED',
      summary: 'CoinDCX paper trading is operator-stepped with M7 risk gating; LIVE execution remains LOCKED.',
    },
  },
});

export interface StrategyRevisionRecord {
  readonly strategyRecordId: string;
  readonly revision: number;
  readonly templateId: string;
  readonly templateVersion: string;
  readonly parameterSnapshot: Readonly<Record<string, StrategyParameterValue>>;
  readonly assignedCoins: 'ALL' | readonly string[];
  readonly createdAtMs: number;
  readonly sha256: string;
}

export interface ReplayIntegrityFingerprint {
  readonly datasetId: string;
  readonly datasetSha256: string;
  readonly strategyTemplateId: string;
  readonly strategyRevisionSha256: string;
  readonly executionPolicyVersion: string;
  readonly codeFingerprint: string;
}

export interface SavedBacktestMetadata {
  readonly savedId: string;
  readonly name: string;
  readonly notes: string;
  readonly tags: readonly string[];
  readonly sourceRunId: string;
  readonly reportSha256: string;
  readonly strategyRevision: StrategyRevisionRecord;
  readonly fingerprint: ReplayIntegrityFingerprint;
  readonly validationStatus: 'UNVALIDATED' | 'VALIDATED' | 'ARCHIVED';
  readonly paperEligible: boolean;
  readonly savedAtMs: number;
  readonly updatedAtMs: number;
}

/** Non-signal execution/risk keys rejected if passed as source strategy parameters. */
export const RESERVED_EXECUTION_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'coin', 'timeframe', 'bars', 'days', 'fromDate', 'toDate', 'fromMs', 'toMs',
  'capitalInr', 'capital_inr', 'maxOrderNotionalInr', 'leverage', 'marginMode',
  'maintenanceMarginRateBps', 'liquidationFeeBps', 'trailingStopPct', 'trailingActivationPct',
  'trailingAtrMult', 'slAtrMult', 'slMinPct', 'slMaxPct', 'tpAtrMult', 'tpRrMultiple',
  'breakevenAt1R', 'sizingMode', 'riskPerTradePct', 'risk_pct', 'gstRatePct',
  'cooldownBars', 'cooldown_bars', 'exitOnOppositeSignal', 'holdSignalOnZero',
  'fundingMode', 'fundingRateBpsPer8h', 'makerFeeBps', 'takerFeeBps', 'slippageBps',
  'spreadBps', 'stopSlippageBps', 'stopLossMode', 'stopLossValue', 'slMode', 'slValue',
  'takeProfitMode', 'takeProfitValue', 'tpMode', 'tpValue', 'fillLiquidity', 'feeMode',
  'fee_mode', 'maxDailyLossPct', 'max_daily_loss_pct', 'inrPerUsdt', 'endTimeMs',
]);

export function validateResearchSignalParameters(
  templateId: string,
  raw: Readonly<Record<string, unknown>>,
): CatalogParameterValidationResult {
  const entry = getStrategyCatalogEntry(templateId);
  if (entry) {
    const allowed = new Set(entry.parameters.map((p) => p.key));
    const mixedKeys = Object.keys(raw).filter(
      (k) => RESERVED_EXECUTION_CONFIG_KEYS.has(k) && !allowed.has(k) && !Object.hasOwn(entry.parameterAliases, k),
    );
    if (mixedKeys.length > 0) {
      return {
        ok: false,
        errors: mixedKeys.map(
          (k) => `Execution/risk configuration key '${k}' is separated from source signal parameters for template '${templateId}'`,
        ),
      };
    }
  }
  return validateCatalogParameters(templateId, raw);
}
