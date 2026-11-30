import { deepCopyFreeze } from './immutable';
import {
  DELTA_ALL_RULE_PARAMETER_CONTRACTS,
  type DeltaAllRuleId,
} from './delta-parameter-contracts';

export type BacktestTimeframeLabel = '1m' | '3m' | '5m' | '15m' | '30m' | '45m' | '1h' | '2h' | '4h';
export type BacktestTimeframeMinutes = 1 | 3 | 5 | 15 | 30 | 45 | 60 | 120 | 240;

export type StrategyOrigin =
  | 'COINDCX_PHASE10_FROZEN'
  | 'COINDCX_RESEARCH'
  | 'COINDCX_FUTURES_EVENT'
  | 'DELTA_CUSTOM_RULE'
  | 'DELTA_BUILTIN';

export type StrategyCategory =
  | 'TREND'
  | 'MEAN_REVERSION'
  | 'BREAKOUT'
  | 'LIQUIDITY_STRUCTURE'
  | 'VOLUME_FLOW'
  | 'SCALPING'
  | 'HIGH_BETA_ALT';

export type StrategyImplementationStatus =
  | 'EXISTING_IMPLEMENTATION'
  | 'IMPLEMENTED_OFFLINE_ONLY'
  | 'PLANNED_TEMPLATE';

export interface StrategyIntegrationLifecycle {
  readonly algorithmImplemented: boolean;
  readonly signalParityVerified: boolean;
  readonly offlineEvaluationEligible: boolean;
  readonly dashboardIntegrationAvailable: boolean;
  readonly backtestIntegrationAvailable: boolean;
  readonly paperIntegrationAvailable: boolean;
}

export type StrategyParityStatus =
  | 'COINDCX_NATIVE'
  | 'IMPLEMENTED_PARITY_UNVERIFIED'
  | 'PLANNED_UNVERIFIED'
  | 'PARITY_VERIFIED';

export type StrategyCapabilityLevel =
  | 'SUPPORTED'
  | 'PLANNED'
  | 'GATED_WITH_M7_RISK'
  | 'UNSUPPORTED';

export type StrategyParameterScope = 'SIGNAL' | 'MACRO_COST' | 'SESSION';
export type StrategyParameterType = 'integer' | 'number' | 'boolean' | 'string' | 'number_array';
export type StrategyParameterValue = number | boolean | string | readonly number[];

export interface StrategyParameterField {
  readonly key: string;
  readonly deltaKey?: string;
  readonly label: string;
  readonly type: StrategyParameterType;
  readonly defaultValue: StrategyParameterValue;
  readonly uiPresetDefault?: StrategyParameterValue;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly enumValues?: readonly string[];
  readonly scope: StrategyParameterScope;
  readonly allowZeroToDisable?: boolean;
  readonly allowFalseToDisable?: boolean;
  readonly description: string;
}

export interface StrategyKernelIdentity {
  readonly definitionId: string;
  readonly version: string;
  readonly sharedKernelFamily: string | null;
  readonly isPresetVariant: boolean;
  readonly supportsExitSignal: boolean;
  readonly edgeTriggered: boolean;
}

export interface StrategyMacroRequirement {
  readonly requiredForDefaults: boolean;
  readonly optionalToggleable: boolean;
  readonly timeframeMinutes: number | null;
  readonly emaPeriods: readonly number[];
  readonly customEmaParamKey?: string;
}

export interface StrategyExecutionCompatibility {
  readonly coindcxDefaultPolicy: boolean;
  readonly deltaParityPolicyPlanned: boolean;
  readonly supportsExitOnOppositeSignal: boolean;
  readonly supportsHoldSignalOnZero: boolean;
  readonly supportsExplicitExitSignal: boolean;
  readonly maxMultiplierCap: 20;
}

export interface StrategyLegacyCompatibility {
  readonly preservesPhase10Contract: boolean;
  readonly preservesOriginalV1Defaults: boolean;
  readonly supersedesTemplateId: string | null;
}

export interface StrategyCatalogEntry {
  readonly familyId: string;
  readonly id: string;
  readonly version: string;
  readonly displayName: string;
  readonly category: StrategyCategory;
  readonly description: string;
  readonly origin: StrategyOrigin;
  readonly sourceProject: 'coindcx-quant-bot' | 'delta-futures-bot';
  readonly sourceCommit: string;
  readonly sourceRuleId: string | null;
  readonly sourceFileRef: string;
  readonly kernelIdentity: StrategyKernelIdentity;
  readonly parameters: readonly StrategyParameterField[];
  readonly parameterAliases: Readonly<Record<string, string>>;
  readonly supportedTimeframes: readonly BacktestTimeframeMinutes[];
  readonly recommendedTimeframes: readonly BacktestTimeframeMinutes[];
  readonly defaultTimeframeMinutes: BacktestTimeframeMinutes;
  readonly requiredIndicators: readonly string[];
  readonly overlayIndicators: readonly string[];
  readonly requiredWarmupBars: number;
  readonly macroTimeframeRequirements: StrategyMacroRequirement;
  readonly researchCapability: StrategyCapabilityLevel;
  readonly paperCapability: StrategyCapabilityLevel;
  readonly implementationStatus: StrategyImplementationStatus;
  readonly parityStatus: StrategyParityStatus;
  readonly lifecycle: StrategyIntegrationLifecycle;
  readonly executionPolicyCompatibility: StrategyExecutionCompatibility;
  readonly legacyCompatibility: StrategyLegacyCompatibility;
  readonly plannedPhase: string | null;
}

const COINDCX_BASELINE_COMMIT = '0bc9d5cc82a231363de6adb3bfaeca4745db7fe9';
const DELTA_BASELINE_COMMIT = '956adbc6c7e6ca313d00678e89bf6436312e6d65';
const ALL_TIMEFRAMES: readonly BacktestTimeframeMinutes[] = [1, 3, 5, 15, 30, 45, 60, 120, 240];

function field(spec: StrategyParameterField): StrategyParameterField {
  return spec;
}

function catalogFieldsFromDeltaContract(ruleId: DeltaAllRuleId): readonly StrategyParameterField[] {
  return DELTA_ALL_RULE_PARAMETER_CONTRACTS[ruleId].fields.map((f) =>
    field({
      key: f.key,
      deltaKey: f.deltaKey,
      label: f.label,
      type: f.type,
      defaultValue: f.defaultValue,
      ...(f.uiPresetDefault !== undefined ? { uiPresetDefault: f.uiPresetDefault } : {}),
      ...(f.publicMin !== undefined ? { min: f.publicMin } : {}),
      ...(f.publicMax !== undefined ? { max: f.publicMax } : {}),
      ...(f.step !== undefined ? { step: f.step } : {}),
      scope: f.scope,
      allowZeroToDisable: f.allowZeroToDisable,
      ...(f.allowFalseToDisable ? { allowFalseToDisable: true } : {}),
      description: f.description,
    }),
  );
}

function deltaMacroAndCostFields(defaults: {
  readonly use4hTrend?: boolean;
  readonly use4h200?: boolean;
  readonly costGateMult?: number;
  readonly rtCost?: number;
}): readonly StrategyParameterField[] {
  const result: StrategyParameterField[] = [];
  if (defaults.costGateMult !== undefined) {
    result.push(
      field({
        key: 'cost_gate_mult',
        deltaKey: 'cost_gate_mult',
        label: 'Cost Gate Multiplier',
        type: 'number',
        defaultValue: defaults.costGateMult,
        min: -100,
        max: 1000,
        step: 0.1,
        scope: 'MACRO_COST',
        allowZeroToDisable: true,
        description: 'Minimum ATR/Close relative to round-trip cost (0 disables).',
      }),
    );
  }
  if (defaults.rtCost !== undefined) {
    result.push(
      field({
        key: 'rt_cost',
        deltaKey: 'rt_cost',
        label: 'Round-Trip Cost Fraction',
        type: 'number',
        defaultValue: defaults.rtCost,
        min: 0,
        max: 1,
        step: 0.0001,
        scope: 'MACRO_COST',
        allowZeroToDisable: true,
        description: 'Round-trip cost fraction evaluated by ATR cost gate.',
      }),
    );
  }
  if (defaults.use4hTrend !== undefined) {
    result.push(
      field({
        key: 'use_4h_trend',
        deltaKey: 'use_4h_trend',
        label: 'Use Closed 4h Trend',
        type: 'boolean',
        defaultValue: defaults.use4hTrend,
        scope: 'MACRO_COST',
        allowFalseToDisable: true,
        description: 'Require closed 4h macro EMA regime alignment (false disables).',
      }),
    );
  }
  if (defaults.use4h200 !== undefined) {
    result.push(
      field({
        key: 'use_4h_200',
        deltaKey: 'use_4h_200',
        label: 'Use 4h EMA200 Alignment',
        type: 'boolean',
        defaultValue: defaults.use4h200,
        scope: 'MACRO_COST',
        allowFalseToDisable: true,
        description: 'Require closed 4h EMA50/200 alignment in addition to custom 4h EMA.',
      }),
    );
  }
  return result;
}

function buildAliases(
  fields: readonly StrategyParameterField[],
  extraAliases: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  const aliases: Record<string, string> = {};
  for (const item of fields) {
    if (item.deltaKey && item.deltaKey !== item.key) {
      aliases[item.deltaKey] = item.key;
    }
  }
  return { ...aliases, ...extraAliases };
}

function catalogEntry(
  spec: Omit<StrategyCatalogEntry, 'parameterAliases' | 'supportedTimeframes' | 'lifecycle'> & {
    readonly extraAliases?: Readonly<Record<string, string>>;
    readonly supportedTimeframes?: readonly BacktestTimeframeMinutes[];
    readonly lifecycle?: StrategyIntegrationLifecycle;
  },
): StrategyCatalogEntry {
  const { extraAliases, supportedTimeframes, lifecycle, ...rest } = spec;
  const resolvedLifecycle: StrategyIntegrationLifecycle = lifecycle ?? {
    algorithmImplemented: rest.implementationStatus !== 'PLANNED_TEMPLATE',
    signalParityVerified: rest.parityStatus === 'PARITY_VERIFIED',
    offlineEvaluationEligible: rest.implementationStatus !== 'PLANNED_TEMPLATE',
    dashboardIntegrationAvailable: rest.implementationStatus === 'EXISTING_IMPLEMENTATION',
    backtestIntegrationAvailable: rest.implementationStatus === 'EXISTING_IMPLEMENTATION',
    paperIntegrationAvailable: rest.implementationStatus === 'EXISTING_IMPLEMENTATION',
  };
  return {
    ...rest,
    supportedTimeframes: supportedTimeframes ?? ALL_TIMEFRAMES,
    parameterAliases: buildAliases(rest.parameters, extraAliases),
    lifecycle: resolvedLifecycle,
  };
}

const NONE_MACRO: StrategyMacroRequirement = {
  requiredForDefaults: false,
  optionalToggleable: false,
  timeframeMinutes: null,
  emaPeriods: [],
};

const RAW_CATALOG: readonly StrategyCatalogEntry[] = [
  // =========================================================================
  // 1. CoinDCX Phase 10 Frozen Core Implementations (4) — UNCHANGED
  // =========================================================================
  catalogEntry({
    familyId: 'ema-trend',
    id: 'ema-trend',
    version: '1.0.0',
    displayName: 'EMA Trend (Phase 10)',
    category: 'TREND',
    description: 'Frozen Phase 10 persistent-regime EMA fast vs slow crossover.',
    origin: 'COINDCX_PHASE10_FROZEN',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: null,
    sourceFileRef: 'src/strategies/implementations/ema-trend.ts:L1-L64',
    kernelIdentity: {
      definitionId: 'EMA_TREND',
      version: '1.0.0',
      sharedKernelFamily: null,
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: false,
    },
    parameters: [
      field({ key: 'fastPeriod', label: 'Fast EMA Period', type: 'integer', defaultValue: 9, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Fast EMA lookback period.' }),
      field({ key: 'slowPeriod', label: 'Slow EMA Period', type: 'integer', defaultValue: 21, min: 2, max: 100000, step: 1, scope: 'SIGNAL', description: 'Slow EMA lookback period (must exceed fastPeriod).' }),
      field({ key: 'priceSource', label: 'Price Source', type: 'string', defaultValue: 'CLOSE', enumValues: ['CLOSE', 'OPEN', 'HIGH', 'LOW', 'HL2', 'HLC3', 'OHLC4'], scope: 'SIGNAL', description: 'Candle price source fed into EMAs.' }),
    ],
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['EMA(fastPeriod)', 'EMA(slowPeriod)'],
    overlayIndicators: ['ema.fast', 'ema.slow'],
    requiredWarmupBars: 21,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'COINDCX_NATIVE',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: false,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: false,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: true,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: null,
  }),
  catalogEntry({
    familyId: 'atr-breakout',
    id: 'atr-breakout',
    version: '1.0.0',
    displayName: 'ATR Breakout (Phase 10)',
    category: 'BREAKOUT',
    description: 'Frozen Phase 10 prior-close plus/minus ATR multiplier breakout.',
    origin: 'COINDCX_PHASE10_FROZEN',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: null,
    sourceFileRef: 'src/strategies/implementations/atr-breakout.ts:L1-L79',
    kernelIdentity: {
      definitionId: 'ATR_BREAKOUT',
      version: '1.0.0',
      sharedKernelFamily: null,
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: false,
    },
    parameters: [
      field({ key: 'atrPeriod', label: 'ATR Period', type: 'integer', defaultValue: 14, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Wilder ATR period.' }),
      field({ key: 'breakoutMultiplier', label: 'Breakout Multiplier', type: 'string', defaultValue: '1.5', scope: 'SIGNAL', description: 'Positive decimal ATR breakout multiplier.' }),
    ],
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['ATR(atrPeriod)'],
    overlayIndicators: ['atr'],
    requiredWarmupBars: 15,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'COINDCX_NATIVE',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: false,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: false,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: true,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: null,
  }),
  catalogEntry({
    familyId: 'rsi-momentum',
    id: 'rsi-momentum',
    version: '1.0.0',
    displayName: 'RSI Momentum (Phase 10)',
    category: 'MEAN_REVERSION',
    description: 'Frozen Phase 10 persistent-regime RSI threshold strategy.',
    origin: 'COINDCX_PHASE10_FROZEN',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: null,
    sourceFileRef: 'src/strategies/implementations/rsi-momentum.ts:L1-L71',
    kernelIdentity: {
      definitionId: 'RSI_MOMENTUM',
      version: '1.0.0',
      sharedKernelFamily: null,
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: false,
    },
    parameters: [
      field({ key: 'period', label: 'RSI Period', type: 'integer', defaultValue: 14, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Wilder RSI period.' }),
      field({ key: 'longThreshold', label: 'Long Threshold', type: 'string', defaultValue: '55', scope: 'SIGNAL', description: 'RSI threshold (>=) for LONG exposure.' }),
      field({ key: 'shortThreshold', label: 'Short Threshold', type: 'string', defaultValue: '45', scope: 'SIGNAL', description: 'RSI threshold (<=) for SHORT exposure.' }),
      field({ key: 'priceSource', label: 'Price Source', type: 'string', defaultValue: 'CLOSE', enumValues: ['CLOSE', 'OPEN', 'HIGH', 'LOW', 'HL2', 'HLC3', 'OHLC4'], scope: 'SIGNAL', description: 'Candle price source.' }),
    ],
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['RSI(period)'],
    overlayIndicators: ['rsi'],
    requiredWarmupBars: 15,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'COINDCX_NATIVE',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: false,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: false,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: true,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: null,
  }),
  catalogEntry({
    familyId: 'multi-timeframe-trend',
    id: 'multi-timeframe-trend',
    version: '1.0.0',
    displayName: 'Multi-Timeframe Trend (Phase 10)',
    category: 'TREND',
    description: 'Frozen Phase 10 aligned fast/slow EMA regime across multiple timeframes.',
    origin: 'COINDCX_PHASE10_FROZEN',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: null,
    sourceFileRef: 'src/strategies/implementations/multi-timeframe-trend.ts:L1-L74',
    kernelIdentity: {
      definitionId: 'MULTI_TIMEFRAME_TREND',
      version: '1.0.0',
      sharedKernelFamily: null,
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: false,
    },
    parameters: [
      field({ key: 'timeframes', label: 'Timeframes (minutes)', type: 'number_array', defaultValue: [15, 60], scope: 'SESSION', description: 'Sorted distinct timeframes (trigger + higher frames).' }),
      field({ key: 'fastPeriod', label: 'Fast EMA Period', type: 'integer', defaultValue: 9, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Fast EMA lookback.' }),
      field({ key: 'slowPeriod', label: 'Slow EMA Period', type: 'integer', defaultValue: 21, min: 2, max: 100000, step: 1, scope: 'SIGNAL', description: 'Slow EMA lookback.' }),
      field({ key: 'priceSource', label: 'Price Source', type: 'string', defaultValue: 'CLOSE', enumValues: ['CLOSE', 'OPEN', 'HIGH', 'LOW', 'HL2', 'HLC3', 'OHLC4'], scope: 'SIGNAL', description: 'Candle price source.' }),
    ],
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['EMA(fastPeriod) per TF', 'EMA(slowPeriod) per TF'],
    overlayIndicators: ['ema.fast', 'ema.slow'],
    requiredWarmupBars: 84,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: false, timeframeMinutes: 60, emaPeriods: [9, 21] },
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'COINDCX_NATIVE',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: false,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: false,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: true,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: null,
  }),

  // =========================================================================
  // 2. CoinDCX Existing Research Strategies (2) — UNCHANGED
  // =========================================================================
  catalogEntry({
    familyId: 'supertrend',
    id: 'supertrend',
    version: '1.0.0',
    displayName: 'SuperTrend (CoinDCX Classic)',
    category: 'TREND',
    description: 'Original CoinDCX persistent SuperTrend (Phase 8 ATR TR[0]=H-L, init SHORT); preserved separate from delta_supertrend.',
    origin: 'COINDCX_RESEARCH',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: null,
    sourceFileRef: 'src/strategies/implementations/supertrend.ts:L1-L44',
    kernelIdentity: {
      definitionId: 'SUPERTREND',
      version: '1.0.0',
      sharedKernelFamily: null,
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: false,
    },
    parameters: [
      field({ key: 'atrPeriod', label: 'ATR Period', type: 'integer', defaultValue: 10, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Phase 8 Wilder ATR period.' }),
      field({ key: 'multiplier', label: 'Multiplier', type: 'string', defaultValue: '3', scope: 'SIGNAL', description: 'Positive decimal ATR multiplier.' }),
    ],
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Phase8 ATR(atrPeriod)', 'SuperTrend Bands'],
    overlayIndicators: ['supertrend_up', 'supertrend_down'],
    requiredWarmupBars: 10,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'COINDCX_NATIVE',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: false,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: false,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: null,
  }),
  catalogEntry({
    familyId: 'vwap-mean-reversion',
    id: 'vwap-mean-reversion',
    version: '1.0.0',
    displayName: 'VWAP Mean Reversion',
    category: 'MEAN_REVERSION',
    description: 'Original CoinDCX rolling HLC3 VWAP plus/minus standard deviation band reversion.',
    origin: 'COINDCX_RESEARCH',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: null,
    sourceFileRef: 'src/strategies/implementations/vwap-mean-reversion.ts:L1-L41',
    kernelIdentity: {
      definitionId: 'VWAP_MEAN_REVERSION',
      version: '1.0.0',
      sharedKernelFamily: null,
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: false,
    },
    parameters: [
      field({ key: 'vwapPeriod', label: 'Rolling VWAP Bars', type: 'integer', defaultValue: 24, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Rolling bar count for HLC3 VWAP and band StdDev.' }),
      field({ key: 'bandStdDev', label: 'Band StdDev', type: 'string', defaultValue: '2', scope: 'SIGNAL', description: 'Positive standard deviation multiplier.' }),
    ],
    recommendedTimeframes: [5, 15, 30],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['RollingVwap(vwapPeriod)'],
    overlayIndicators: ['vwap'],
    requiredWarmupBars: 24,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'COINDCX_NATIVE',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: false,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: null,
  }),

  // =========================================================================
  // 3. Existing CoinDCX Futures-Event v1 Implementations (4) — UNCHANGED v1.0.0
  // =========================================================================
  catalogEntry({
    familyId: 'liquidity_sweep_sfp',
    id: 'liquidity_sweep_sfp',
    version: '1.0.0',
    displayName: 'Liquidity Sweep SFP (CoinDCX v1)',
    category: 'LIQUIDITY_STRUCTURE',
    description: 'Existing CoinDCX v1 SFP kernel; retains original v1 defaults and range clamping while parity gaps are tracked for v2.',
    origin: 'COINDCX_FUTURES_EVENT',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: 'liquidity_sweep_sfp',
    sourceFileRef: 'src/strategies/implementations/futures-events.ts:L11-L12,L123-L132',
    kernelIdentity: {
      definitionId: 'LIQUIDITY_SWEEP_SFP',
      version: '1.0.0',
      sharedKernelFamily: 'liquidity_sweep_sfp',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: [
      field({ key: 'swingLookback', deltaKey: 'swing_lookback', label: 'Prior Swing Bars', type: 'integer', defaultValue: 20, min: 2, max: 100000, step: 1, scope: 'SIGNAL', description: 'Exclusive prior-swing Donchian lookback.' }),
      field({ key: 'maxPierceAtr', deltaKey: 'max_pierce_atr', label: 'Max Sweep Depth / ATR', type: 'number', defaultValue: 1.8, min: 0.0001, max: 100, step: 0.1, scope: 'SIGNAL', description: 'Maximum pierce distance in ATR(14) multiples.' }),
      field({ key: 'wickRatio', deltaKey: 'wick_ratio', label: 'Min Rejection Wick / Range', type: 'number', defaultValue: 0.38, min: 0, max: 1, step: 0.01, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum rejection wick fraction of range.' }),
      field({ key: 'rvolMin', deltaKey: 'rvol_min', label: 'Min Relative Volume', type: 'number', defaultValue: 1.2, min: 0, max: 100, step: 0.1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum RVOL(20) ratio.' }),
      field({ key: 'rsiPeriod', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer', defaultValue: 14, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'RSI lookback period.' }),
      field({ key: 'rsiMaxLong', deltaKey: 'rsi_max_long', label: 'Max Long RSI', type: 'number', defaultValue: 60, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Maximum RSI allowed for LONG entry.' }),
      field({ key: 'rsiMinShort', deltaKey: 'rsi_min_short', label: 'Min Short RSI', type: 'number', defaultValue: 40, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Minimum RSI allowed for SHORT entry.' }),
      field({ key: 'use4hTrend100', deltaKey: 'use_4h_trend', label: 'Closed 4h EMA100 Trend', type: 'boolean', defaultValue: false, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA100 alignment.' }),
      field({ key: 'use4hTrend200', deltaKey: 'use_4h_200', label: 'Closed 4h EMA200 Trend', type: 'boolean', defaultValue: false, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA50/200 alignment.' }),
      field({ key: 'costGateMult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 0, min: -100, max: 1000, step: 0.1, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'ATR/Close cost gate multiplier (0 disables).' }),
      field({ key: 'rtCost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0018, min: 0, max: 1, step: 0.0001, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'CoinDCX v1 default rtCost before runner override.' }),
    ],
    extraAliases: { use_cost_gate: 'useCostGate' },
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Donchian(swingLookback)', 'ATR(14)', 'RSI(rsiPeriod)', 'RVOL(20)', '4h Macro EMA100/200'],
    overlayIndicators: ['dc_high', 'dc_low'],
    requiredWarmupBars: 21,
    macroTimeframeRequirements: { requiredForDefaults: false, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 100, 200] },
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'IMPLEMENTED_PARITY_UNVERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: 'PHASE_3',
  }),
  catalogEntry({
    familyId: 'liquidity_sweep_mss',
    id: 'liquidity_sweep_mss',
    version: '1.0.0',
    displayName: 'Liquidity Sweep MSS (CoinDCX v1)',
    category: 'LIQUIDITY_STRUCTURE',
    description: 'Existing CoinDCX v1 MSS kernel; retains original v1 defaults while cost/range parity gaps are tracked for v2.',
    origin: 'COINDCX_FUTURES_EVENT',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: 'liquidity_sweep_mss',
    sourceFileRef: 'src/strategies/implementations/futures-events.ts:L13-L14,L123-L138',
    kernelIdentity: {
      definitionId: 'LIQUIDITY_SWEEP_MSS',
      version: '1.0.0',
      sharedKernelFamily: 'liquidity_sweep_mss',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: [
      field({ key: 'swingLookback', deltaKey: 'swing_lookback', label: 'Prior Swing Bars', type: 'integer', defaultValue: 24, min: 2, max: 100000, step: 1, scope: 'SIGNAL', description: 'Prior swing Donchian lookback.' }),
      field({ key: 'sweepWindow', deltaKey: 'sweep_window', label: 'Sweep Window Bars', type: 'integer', defaultValue: 3, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Rolling window checking raid against shifted swing level.' }),
      field({ key: 'bodyRatio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.48, min: 0, max: 1, step: 0.01, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum displacement body/range fraction.' }),
      field({ key: 'rvolMin', deltaKey: 'rvol_min', label: 'Min Relative Volume', type: 'number', defaultValue: 1.2, min: 0, max: 100, step: 0.1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum RVOL(20) ratio.' }),
      field({ key: 'use4hTrend100', deltaKey: 'use_4h_trend', label: 'Closed 4h EMA100 Trend', type: 'boolean', defaultValue: false, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA100 alignment.' }),
      field({ key: 'use4hTrend200', deltaKey: 'use_4h_200', label: 'Closed 4h EMA200 Trend', type: 'boolean', defaultValue: false, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA50/200 alignment.' }),
      field({ key: 'costGateMult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 0, min: -100, max: 1000, step: 0.1, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'ATR/Close cost gate multiplier (0 disables).' }),
      field({ key: 'rtCost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0018, min: 0, max: 1, step: 0.0001, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'CoinDCX v1 default rtCost.' }),
    ],
    extraAliases: { use_cost_gate: 'useCostGate' },
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Donchian(swingLookback)', 'RVOL(20)', 'ATR(14)', '4h Macro EMA100/200'],
    overlayIndicators: ['dc_high', 'dc_low'],
    requiredWarmupBars: 25,
    macroTimeframeRequirements: { requiredForDefaults: false, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 100, 200] },
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'IMPLEMENTED_PARITY_UNVERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: 'PHASE_3',
  }),
  catalogEntry({
    familyId: 'vol_climax_reversal',
    id: 'vol_climax_reversal',
    version: '1.0.0',
    displayName: 'Volume Climax Reversal (CoinDCX v1)',
    category: 'VOLUME_FLOW',
    description: 'Existing CoinDCX v1 climax kernel; preserved unchanged in Phase 1 (known gap: omits prev.rsi vs Delta).',
    origin: 'COINDCX_FUTURES_EVENT',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: 'vol_climax_reversal',
    sourceFileRef: 'src/strategies/implementations/futures-events.ts:L15-L16,L139-L150',
    kernelIdentity: {
      definitionId: 'VOL_CLIMAX_REVERSAL',
      version: '1.0.0',
      sharedKernelFamily: 'vol_climax_reversal',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: [
      field({ key: 'rvolClimax', deltaKey: 'climax_mult', label: 'Climax RVOL Mult', type: 'number', defaultValue: 2.8, min: 0, max: 100, step: 0.1, scope: 'SIGNAL', description: 'Minimum RVOL spike on current or previous bar.' }),
      field({ key: 'wickRatio', deltaKey: 'wick_ratio', label: 'Min Absorption Wick', type: 'number', defaultValue: 0.4, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum absorption wick ratio.' }),
      field({ key: 'bbPeriod', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Bollinger Bands lookback.' }),
      field({ key: 'bbStd', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2, min: 0.0001, max: 20, step: 0.1, scope: 'SIGNAL', description: 'Bollinger Band StdDev.' }),
      field({ key: 'rsiPeriod', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer', defaultValue: 14, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'RSI lookback period.' }),
      field({ key: 'rsiLongMax', deltaKey: 'rsi_os', label: 'RSI Oversold (Long)', type: 'number', defaultValue: 38, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'RSI oversold threshold.' }),
      field({ key: 'rsiShortMin', deltaKey: 'rsi_ob', label: 'RSI Overbought (Short)', type: 'number', defaultValue: 62, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'RSI overbought threshold.' }),
      field({ key: 'emaFilter', deltaKey: 'ema_filter', label: 'Trend EMA', type: 'integer', defaultValue: 200, min: 1, max: 100000, step: 10, scope: 'SIGNAL', description: 'CoinDCX v1 requires >=1 (0 not allowed in v1).' }),
      field({ key: 'adxMax', deltaKey: 'adx_max', label: 'Max ADX', type: 'number', defaultValue: 45, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Maximum ADX(14).' }),
      field({ key: 'use4hTrend100', deltaKey: 'use_4h_trend', label: 'Closed 4h EMA100 Trend', type: 'boolean', defaultValue: true, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA100 alignment.' }),
      field({ key: 'use4hTrend200', deltaKey: 'use_4h_200', label: 'Closed 4h EMA200 Trend', type: 'boolean', defaultValue: false, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA50/200 alignment.' }),
      field({ key: 'costGateMult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.5, min: -100, max: 1000, step: 0.1, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'ATR/Close cost gate multiplier.' }),
      field({ key: 'rtCost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0018, min: 0, max: 1, step: 0.0001, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'CoinDCX v1 default rtCost.' }),
    ],
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bbPeriod,bbStd)', 'RVOL(20)', 'RSI(rsiPeriod)', 'EMA(emaFilter)', 'ADX(14)', 'ATR(14)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [100] },
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'IMPLEMENTED_PARITY_UNVERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: 'PHASE_3',
  }),
  catalogEntry({
    familyId: 'bb_squeeze_adx',
    id: 'bb_squeeze_adx',
    version: '1.0.0',
    displayName: 'BB Squeeze + ADX (CoinDCX v1)',
    category: 'BREAKOUT',
    description: 'Existing CoinDCX v1 BB Squeeze kernel; preserved unchanged in Phase 1 (known gap: extra candle-color check and strict squeezeLookback).',
    origin: 'COINDCX_FUTURES_EVENT',
    sourceProject: 'coindcx-quant-bot',
    sourceCommit: COINDCX_BASELINE_COMMIT,
    sourceRuleId: 'bb_squeeze_adx',
    sourceFileRef: 'src/strategies/implementations/futures-events.ts:L17-L18,L151-L161',
    kernelIdentity: {
      definitionId: 'BB_SQUEEZE_ADX',
      version: '1.0.0',
      sharedKernelFamily: 'bb_squeeze_adx',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: [
      field({ key: 'bbPeriod', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Bollinger Bands lookback.' }),
      field({ key: 'bbStd', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2, min: 0.0001, max: 20, step: 0.1, scope: 'SIGNAL', description: 'Bollinger Band StdDev.' }),
      field({ key: 'squeezeQ', deltaKey: 'squeeze_q', label: 'Squeeze Quantile', type: 'number', defaultValue: 0.6, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', description: '50-bar bandwidth quantile.' }),
      field({ key: 'squeezeLookback', deltaKey: 'squeeze_lookback', label: 'Squeeze Lookback Bars', type: 'integer', defaultValue: 4, min: 1, max: 100000, step: 1, scope: 'SIGNAL', description: 'Prior bars checked for squeeze.' }),
      field({ key: 'adxMin', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 20, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Minimum ADX(14).' }),
      field({ key: 'adxRising', deltaKey: 'adx_rising', label: 'Require Rising ADX', type: 'boolean', defaultValue: true, scope: 'SIGNAL', allowFalseToDisable: true, description: 'Require ADX(14) > ADX(14)[t-1].' }),
      field({ key: 'volMult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number', defaultValue: 1.3, min: 0, max: 100, step: 0.05, scope: 'SIGNAL', description: 'Volume / SMA20 multiplier.' }),
      field({ key: 'bodyRatio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.45, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum body/range ratio.' }),
      field({ key: 'emaFilter', deltaKey: 'ema_filter', label: 'Trend EMA', type: 'integer', defaultValue: 50, min: 1, max: 100000, step: 5, scope: 'SIGNAL', description: 'CoinDCX v1 requires >=1 (0 not allowed in v1).' }),
      field({ key: 'use4hTrend100', deltaKey: 'use_4h_100', label: 'Closed 4h EMA100 Trend', type: 'boolean', defaultValue: false, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA100 alignment.' }),
      field({ key: 'use4hTrend200', deltaKey: 'use_4h_trend', label: 'Closed 4h EMA200 Trend', type: 'boolean', defaultValue: true, scope: 'MACRO_COST', allowFalseToDisable: true, description: 'Require closed 4h EMA50/200 alignment.' }),
      field({ key: 'costGateMult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 2, min: -100, max: 1000, step: 0.2, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'ATR/Close cost gate multiplier.' }),
      field({ key: 'rtCost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0018, min: 0, max: 1, step: 0.0001, scope: 'MACRO_COST', allowZeroToDisable: true, description: 'CoinDCX v1 default rtCost.' }),
    ],
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bbPeriod,bbStd)', 'BandwidthPercentile(50,squeezeQ)', 'EMA(emaFilter)', 'ADX(14)', 'RVOL(20)', 'ATR(14)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower', 'ema50'],
    requiredWarmupBars: 70,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'SUPPORTED',
    paperCapability: 'GATED_WITH_M7_RISK',
    implementationStatus: 'EXISTING_IMPLEMENTATION',
    parityStatus: 'IMPLEMENTED_PARITY_UNVERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: true,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: true,
      supersedesTemplateId: null,
    },
    plannedPhase: 'PHASE_3',
  }),

  // =========================================================================
  // 4. Planned Delta Parity v2 Revisions for Overlapping Families (4)
  // =========================================================================
  catalogEntry({
    familyId: 'liquidity_sweep_sfp',
    id: 'liquidity_sweep_sfp@2.0.0-delta',
    version: '2.0.0-delta',
    displayName: 'Liquidity Sweep SFP (Delta Parity v2)',
    category: 'LIQUIDITY_STRUCTURE',
    description: 'Planned Phase 3 Delta-parity SFP enforcing span>0, separated use_cost_gate/cost_gate_mult, and Delta default rt_cost=0.001226.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'liquidity_sweep_sfp',
    sourceFileRef: 'strategies.py:L605-L626,L640-L650',
    kernelIdentity: {
      definitionId: 'LIQUIDITY_SWEEP_SFP_DELTA_V2',
      version: '2.0.0-delta',
      sharedKernelFamily: 'liquidity_sweep_sfp',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: catalogFieldsFromDeltaContract('liquidity_sweep_sfp'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.liquidity_sweep_sfp.extraAliases,
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Donchian(swing_lookback)', 'ATR(14)', 'RVOL(20)', 'RSI(rsi_period)', '4h EMA100'],
    overlayIndicators: ['dc_high', 'dc_low'],
    requiredWarmupBars: 21,
    macroTimeframeRequirements: { requiredForDefaults: false, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [100] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: false,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: false,
      supersedesTemplateId: 'liquidity_sweep_sfp',
    },
    plannedPhase: 'PHASE_3',
  }),
  catalogEntry({
    familyId: 'liquidity_sweep_mss',
    id: 'liquidity_sweep_mss@2.0.0-delta',
    version: '2.0.0-delta',
    displayName: 'Liquidity Sweep MSS (Delta Parity v2)',
    category: 'LIQUIDITY_STRUCTURE',
    description: 'Planned Phase 3 Delta-parity MSS enforcing span>0, separated use_cost_gate/cost_gate_mult, and Delta default rt_cost=0.001226.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'liquidity_sweep_mss',
    sourceFileRef: 'strategies.py:L605-L615,L627-L650',
    kernelIdentity: {
      definitionId: 'LIQUIDITY_SWEEP_MSS_DELTA_V2',
      version: '2.0.0-delta',
      sharedKernelFamily: 'liquidity_sweep_mss',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: catalogFieldsFromDeltaContract('liquidity_sweep_mss'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.liquidity_sweep_mss.extraAliases,
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Donchian(swing_lookback)', 'RVOL(20)', 'ATR(14)', '4h EMA100'],
    overlayIndicators: ['dc_high', 'dc_low'],
    requiredWarmupBars: 25,
    macroTimeframeRequirements: { requiredForDefaults: false, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [100] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: false,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: false,
      supersedesTemplateId: 'liquidity_sweep_mss',
    },
    plannedPhase: 'PHASE_3',
  }),
  catalogEntry({
    familyId: 'vol_climax_reversal',
    id: 'vol_climax_reversal@2.0.0-delta',
    version: '2.0.0-delta',
    displayName: 'Volume Climax Reversal (Delta Parity v2)',
    category: 'VOLUME_FLOW',
    description: 'Planned Phase 3 Delta parity adding prev.rsi extreme check, ema_filter=0 off-switch, adx_max>=100 off-switch, and vol_ma_period.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'vol_climax_reversal',
    sourceFileRef: 'strategies.py:L1530-L1584',
    kernelIdentity: {
      definitionId: 'VOL_CLIMAX_REVERSAL_DELTA_V2',
      version: '2.0.0-delta',
      sharedKernelFamily: 'vol_climax_reversal',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: catalogFieldsFromDeltaContract('vol_climax_reversal'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.vol_climax_reversal.extraAliases,
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'RVOL(vol_ma_period)', 'RSI(rsi_period)', 'ADX(14)', 'EMA(ema_filter)', 'ATR(14)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [100] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: false,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: false,
      supersedesTemplateId: 'vol_climax_reversal',
    },
    plannedPhase: 'PHASE_3',
  }),
  catalogEntry({
    familyId: 'bb_squeeze_adx',
    id: 'bb_squeeze_adx@2.0.0-delta',
    version: '2.0.0-delta',
    displayName: 'BB Squeeze + ADX (Delta Parity v2)',
    category: 'BREAKOUT',
    description: 'Planned Phase 3 Delta parity removing extra directional candle-color check and adding min_periods=1 squeeze, bbw_expanding, squeeze_q>=1 off, and ema_filter=0 off.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'bb_squeeze_adx',
    sourceFileRef: 'strategies.py:L652-L699',
    kernelIdentity: {
      definitionId: 'BB_SQUEEZE_ADX_DELTA_V2',
      version: '2.0.0-delta',
      sharedKernelFamily: 'bb_squeeze_adx',
      isPresetVariant: false,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: catalogFieldsFromDeltaContract('bb_squeeze_adx'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.bb_squeeze_adx.extraAliases,
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'BandwidthPercentile(50,squeeze_q)', 'EMA(ema_filter)', 'ADX(14)', 'VolSMA(20)', 'ATR(14)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower', 'ema50'],
    requiredWarmupBars: 70,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: {
      coindcxDefaultPolicy: false,
      deltaParityPolicyPlanned: true,
      supportsExitOnOppositeSignal: true,
      supportsHoldSignalOnZero: true,
      supportsExplicitExitSignal: false,
      maxMultiplierCap: 20,
    },
    legacyCompatibility: {
      preservesPhase10Contract: false,
      preservesOriginalV1Defaults: false,
      supersedesTemplateId: 'bb_squeeze_adx',
    },
    plannedPhase: 'PHASE_3',
  }),

  // =========================================================================
  // 5. Missing Delta Custom Rules (25) — PLANNED_TEMPLATE (Phases 4-5)
  // =========================================================================
  catalogEntry({
    familyId: 'bb_squeeze_quick_tp',
    id: 'bb_squeeze_quick_tp',
    version: '1.0.0',
    displayName: 'BB Squeeze Quick TP (Delta Rule)',
    category: 'BREAKOUT',
    description: 'Offline parity-verified Delta preset rule reusing bb_squeeze_adx kernel branch (`uiPresetDefault` adx_min=18, vol_mult=1.25, body_ratio=0.40).',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'bb_squeeze_quick_tp',
    sourceFileRef: 'strategies.py:L652-L699',
    kernelIdentity: {
      definitionId: 'BB_SQUEEZE_QUICK_TP',
      version: '1.0.0',
      sharedKernelFamily: 'bb_squeeze_adx',
      isPresetVariant: true,
      supportsExitSignal: false,
      edgeTriggered: true,
    },
    parameters: catalogFieldsFromDeltaContract('bb_squeeze_quick_tp'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.bb_squeeze_quick_tp.extraAliases,
    recommendedTimeframes: [5, 15],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'BandwidthPercentile(50,squeeze_q)', 'EMA(ema_filter)', 'ADX(14)', 'VolSMA(20)', 'ATR(14)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower', 'ema50'],
    requiredWarmupBars: 70,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'session_orb_breakout',
    id: 'session_orb_breakout',
    version: '1.0.0',
    displayName: 'Session ORB Breakout',
    category: 'BREAKOUT',
    description: 'UTC session window opening-range breakout filtered by trend EMA, RVOL, and RSI.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'session_orb_breakout',
    sourceFileRef: 'strategies.py:L557-L579',
    kernelIdentity: { definitionId: 'SESSION_ORB_BREAKOUT', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('session_orb_breakout'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.session_orb_breakout.extraAliases,
    recommendedTimeframes: [5, 15, 30],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['RollingHigh/Low(box_lookback)', 'EMA(ema_trend)', 'RVOL(20)', 'RSI(rsi_period)'],
    overlayIndicators: ['ema_trend'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'ema_macd_pullback',
    id: 'ema_macd_pullback',
    version: '1.0.0',
    displayName: 'EMA + MACD Pullback',
    category: 'TREND',
    description: 'Triple EMA alignment with 2-bar pullback touch, rising MACD histogram, RSI band, and ADX filter.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'ema_macd_pullback',
    sourceFileRef: 'strategies.py:L581-L603',
    kernelIdentity: { definitionId: 'EMA_MACD_PULLBACK', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('ema_macd_pullback'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.ema_macd_pullback.extraAliases,
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['EMA(fast_ema,mid_ema,slow_ema)', 'MACD(12,26,9)', 'RSI(rsi_period)', 'ADX(14)'],
    overlayIndicators: ['ema_fast', 'ema_slow'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'ema_cross',
    id: 'ema_cross',
    version: '1.0.0',
    displayName: 'EMA Cross + Trend + RSI',
    category: 'TREND',
    description: 'Edge-triggered fast/slow EMA alignment filtered by optional trend EMA and RSI thresholds.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'ema_cross',
    sourceFileRef: 'strategies.py:L1003-L1026',
    kernelIdentity: { definitionId: 'EMA_CROSS', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('ema_cross'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.ema_cross.extraAliases,
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['EMA(fast_ema,slow_ema,trend_ema)', 'RSI(rsi_period)'],
    overlayIndicators: ['ema_fast', 'ema_slow', 'ema_trend'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'delta_supertrend',
    id: 'delta_supertrend',
    version: '1.0.0',
    displayName: 'Delta SuperTrend Composite',
    category: 'TREND',
    description: 'Delta composite SuperTrend (TR[0]=NaN, +1 init) + EMA21 cross + EMA200 + RSI [50,72]/[28,50] + ADX.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'supertrend',
    sourceFileRef: 'strategies.py:L1028-L1052',
    kernelIdentity: { definitionId: 'DELTA_SUPERTREND', version: '1.0.0', sharedKernelFamily: 'delta_supertrend', isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('delta_supertrend'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.delta_supertrend.extraAliases,
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['DeltaSuperTrend(atr_period,atr_mult)', 'EMA(21)', 'EMA(ema_filter)', 'RSI(rsi_period)', 'ADX(14)'],
    overlayIndicators: ['supertrend_up', 'supertrend_down', 'ema21', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'rsi_reversal',
    id: 'rsi_reversal',
    version: '1.0.0',
    displayName: 'RSI Reversal Crossback',
    category: 'MEAN_REVERSION',
    description: 'Edge-triggered RSI crossing back above oversold / below overbought filtered by trend EMA.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'rsi_reversal',
    sourceFileRef: 'strategies.py:L1054-L1069',
    kernelIdentity: { definitionId: 'RSI_REVERSAL', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('rsi_reversal'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.rsi_reversal.extraAliases,
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['RSI(rsi_period)', 'EMA(ema_filter)', 'EMA(21)'],
    overlayIndicators: ['ema50'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'bollinger_breakout',
    id: 'bollinger_breakout',
    version: '1.0.0',
    displayName: 'Bollinger Squeeze Breakout',
    category: 'BREAKOUT',
    description: 'Bollinger band breakout after p60 bandwidth squeeze with volume multiplier and EMA filter.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'bollinger_breakout',
    sourceFileRef: 'strategies.py:L1071-L1088',
    kernelIdentity: { definitionId: 'BOLLINGER_BREAKOUT', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('bollinger_breakout'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.bollinger_breakout.extraAliases,
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'BandwidthPercentile(50,0.6)', 'EMA(ema_filter)', 'VolSMA(20)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower', 'ema50'],
    requiredWarmupBars: 70,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'macd_cross',
    id: 'macd_cross',
    version: '1.0.0',
    displayName: 'MACD Histogram Cross',
    category: 'TREND',
    description: 'MACD histogram turn/zero-cross aligned with EMA21/EMA55 and macro EMA200.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'macd_cross',
    sourceFileRef: 'strategies.py:L1090-L1110',
    kernelIdentity: { definitionId: 'MACD_CROSS', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('macd_cross'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.macd_cross.extraAliases,
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['MACD(fast_ema,slow_ema,signal_ema)', 'EMA(21,55,ema_filter)', 'RSI(14)'],
    overlayIndicators: ['ema21', 'ema55', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'supertrend_ema_pullback',
    id: 'supertrend_ema_pullback',
    version: '1.0.0',
    displayName: 'SuperTrend + EMA Pullback',
    category: 'TREND',
    description: 'Delta SuperTrend + EMA pullback + bar break + RSI/ADX/volume + custom closed 4h EMA.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'supertrend_ema_pullback',
    sourceFileRef: 'strategies.py:L829-L867',
    kernelIdentity: { definitionId: 'SUPERTREND_EMA_PULLBACK', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('supertrend_ema_pullback'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.supertrend_ema_pullback.extraAliases,
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['DeltaSuperTrend(atr_period,atr_mult)', 'EMA(pullback_ema,200)', 'RSI(rsi_period)', 'ADX(14)', 'VolSMA(20)', '4h EMA(ema_4h,200)'],
    overlayIndicators: ['supertrend_up', 'supertrend_down', 'ema21', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [100, 200], customEmaParamKey: 'ema_4h' },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'donchian_adx_breakout',
    id: 'donchian_adx_breakout',
    version: '1.0.0',
    displayName: 'Donchian + ADX Breakout',
    category: 'BREAKOUT',
    description: 'Donchian channel width compression breakout with ADX, strict volume expansion, body ratio, EMA, and 4h regime.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'donchian_adx_breakout',
    sourceFileRef: 'strategies.py:L869-L909',
    kernelIdentity: { definitionId: 'DONCHIAN_ADX_BREAKOUT', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('donchian_adx_breakout'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.donchian_adx_breakout.extraAliases,
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Donchian(dc_period)', 'EMA(ema_filter)', 'ADX(14)', 'VolSMA(20)', 'ATR(14)'],
    overlayIndicators: ['dc_high', 'dc_low', 'ema200'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'ema_swing_4h',
    id: 'ema_swing_4h',
    version: '1.0.0',
    displayName: 'EMA Swing 4h',
    category: 'TREND',
    description: 'Swing EMA alignment triggered by Donchian breakout (or EMA cross when breakout_bars=0), RSI, and ADX.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'ema_swing_4h',
    sourceFileRef: 'strategies.py:L911-L951',
    kernelIdentity: { definitionId: 'EMA_SWING_4H', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('ema_swing_4h'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.ema_swing_4h.extraAliases,
    recommendedTimeframes: [60, 240],
    defaultTimeframeMinutes: 60,
    requiredIndicators: ['EMA(fast_ema,slow_ema,trend_ema)', 'Donchian(breakout_bars)', 'RSI(14)', 'ADX(14)', 'VolSMA(20)', 'ATR(14)'],
    overlayIndicators: ['ema_fast', 'ema_slow', 'ema_trend', 'dc_high', 'dc_low'],
    requiredWarmupBars: 100,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'keltner_momentum',
    id: 'keltner_momentum',
    version: '1.0.0',
    displayName: 'Keltner Squeeze Momentum',
    category: 'BREAKOUT',
    description: 'Keltner Channel cross after Bollinger compression supported by rising MACD histogram and ADX.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'keltner_momentum',
    sourceFileRef: 'strategies.py:L953-L1001',
    kernelIdentity: { definitionId: 'KELTNER_MOMENTUM', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('keltner_momentum'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.keltner_momentum.extraAliases,
    recommendedTimeframes: [15, 45, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Keltner(kc_period,atr_period,kc_mult)', 'Bollinger(kc_period,2.0)', 'MACD(12,26,9)', 'EMA(ema_filter)', 'ADX(14)'],
    overlayIndicators: ['kc_upper', 'kc_lower', 'ema100'],
    requiredWarmupBars: 100,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'ema_pullback_scalp',
    id: 'ema_pullback_scalp',
    version: '1.0.0',
    displayName: 'EMA Pullback Scalp',
    category: 'SCALPING',
    description: 'Intraday trend-aligned EMA pullback rejection with RSI band, ADX, volume, and 4h EMA200 gate.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'ema_pullback_scalp',
    sourceFileRef: 'strategies.py:L701-L742',
    kernelIdentity: { definitionId: 'EMA_PULLBACK_SCALP', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('ema_pullback_scalp'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.ema_pullback_scalp.extraAliases,
    recommendedTimeframes: [3, 5, 15],
    defaultTimeframeMinutes: 5,
    requiredIndicators: ['EMA(fast_ema,slow_ema)', 'RSI(rsi_period)', 'ADX(14)', 'VolSMA(20)', 'ATR(14)'],
    overlayIndicators: ['ema_fast', 'ema_slow'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'bb_rsi_snapback',
    id: 'bb_rsi_snapback',
    version: '1.0.0',
    displayName: 'BB + RSI Snapback',
    category: 'MEAN_REVERSION',
    description: '2-bar BB/RSI overextension snapback re-entering Bollinger Bands with ATR cost gate.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'bb_rsi_snapback',
    sourceFileRef: 'strategies.py:L744-L778',
    kernelIdentity: { definitionId: 'BB_RSI_SNAPBACK', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('bb_rsi_snapback'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.bb_rsi_snapback.extraAliases,
    recommendedTimeframes: [5, 15],
    defaultTimeframeMinutes: 5,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'RSI(rsi_period)', 'ATR(14)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower'],
    requiredWarmupBars: 22,
    macroTimeframeRequirements: { requiredForDefaults: false, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'vwap_st_burst',
    id: 'vwap_st_burst',
    version: '1.0.0',
    displayName: 'VWAP + SuperTrend Burst',
    category: 'VOLUME_FLOW',
    description: 'Bar-count 24h rolling VWAP (min_periods=4) cross aligned with Delta SuperTrend, EMA, RVOL, body, and ADX.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'vwap_st_burst',
    sourceFileRef: 'strategies.py:L780-L827',
    kernelIdentity: { definitionId: 'VWAP_ST_BURST', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: catalogFieldsFromDeltaContract('vwap_st_burst'),
    extraAliases: DELTA_ALL_RULE_PARAMETER_CONTRACTS.vwap_st_burst.extraAliases,
    recommendedTimeframes: [5, 15, 30],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['DeltaSuperTrend(atr_period,atr_mult)', 'BarCount24hVWAP', 'EMA(ema_period)', 'ADX(14)', 'VolSMA(20)'],
    overlayIndicators: ['supertrend_up', 'supertrend_down', 'vwap', 'ema21'],
    requiredWarmupBars: 24,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'IMPLEMENTED_OFFLINE_ONLY',
    parityStatus: 'PARITY_VERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: false, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_4',
  }),
  catalogEntry({
    familyId: 'scalp_vwap_ema',
    id: 'scalp_vwap_ema',
    version: '1.0.0',
    displayName: 'Scalp VWAP + EMA Stack',
    category: 'SCALPING',
    description: 'EMA9/21/50 + UTC daily VWAP stack with EMA touch, fast RSI band, ADX, and optional macro/Donchian trigger.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'scalp_vwap_ema',
    sourceFileRef: 'strategies.py:L1112-L1169',
    kernelIdentity: { definitionId: 'SCALP_VWAP_EMA', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'fast_ema', deltaKey: 'fast_ema', label: 'Fast EMA', type: 'integer', defaultValue: 9, min: 2, max: 100, step: 1, scope: 'SIGNAL', description: 'Fast EMA period.' }),
      field({ key: 'slow_ema', deltaKey: 'slow_ema', label: 'Slow EMA', type: 'integer', defaultValue: 21, min: 3, max: 200, step: 1, scope: 'SIGNAL', description: 'Slow EMA period.' }),
      field({ key: 'trend_ema', deltaKey: 'trend_ema', label: 'Trend EMA', type: 'integer', defaultValue: 50, min: 5, max: 300, step: 5, scope: 'SIGNAL', description: 'Trend stack EMA period.' }),
      field({ key: 'macro_ema', deltaKey: 'macro_ema', label: 'Macro EMA (0=off)', type: 'integer', defaultValue: 200, min: 0, max: 500, step: 10, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Chart macro EMA (0 disables).' }),
      field({ key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer', defaultValue: 7, min: 2, max: 100, step: 1, scope: 'SIGNAL', description: 'Fast RSI period.' }),
      field({ key: 'rsi_long_min', deltaKey: 'rsi_long_min', label: 'RSI Long Min', type: 'number', defaultValue: 45, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Min RSI for LONG.' }),
      field({ key: 'rsi_long_max', deltaKey: 'rsi_long_max', label: 'RSI Long Max', type: 'number', defaultValue: 68, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Max RSI for LONG.' }),
      field({ key: 'rsi_short_min', deltaKey: 'rsi_short_min', label: 'RSI Short Min', type: 'number', defaultValue: 32, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Min RSI for SHORT.' }),
      field({ key: 'rsi_short_max', deltaKey: 'rsi_short_max', label: 'RSI Short Max', type: 'number', defaultValue: 55, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Max RSI for SHORT.' }),
      field({ key: 'pullback_tol', deltaKey: 'pullback_tol', label: 'Pullback Tol', type: 'number', defaultValue: 0.0015, min: 0, max: 0.05, step: 0.0005, scope: 'SIGNAL', allowZeroToDisable: true, description: 'EMA touch tolerance.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 16, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum ADX(14).' }),
      field({ key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number', defaultValue: 1.1, min: 0, max: 50, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Volume / SMA20 mult.' }),
      field({ key: 'breakout_bars', deltaKey: 'breakout_bars', label: 'Breakout Bars (0=off)', type: 'integer', defaultValue: 0, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Optional Donchian filter.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.2, rtCost: 0.0006, use4hTrend: false }),
    ],
    recommendedTimeframes: [1, 3, 5],
    defaultTimeframeMinutes: 5,
    requiredIndicators: ['EMA(fast_ema,slow_ema,trend_ema,macro_ema)', 'UtcDayVwap', 'RSI(rsi_period)', 'ADX(14)', 'VolSMA(20)'],
    overlayIndicators: ['ema9', 'ema21', 'ema50', 'vwap'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: { requiredForDefaults: false, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'scalp_rsi4_bb',
    id: 'scalp_rsi4_bb',
    version: '1.0.0',
    displayName: 'Scalp RSI(4) + BB',
    category: 'SCALPING',
    description: 'Fast RSI(4) turning back inside Bollinger Bands under ADX ceiling and macro EMA.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'scalp_rsi4_bb',
    sourceFileRef: 'strategies.py:L1171-L1216',
    kernelIdentity: { definitionId: 'SCALP_RSI4_BB', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, min: 5, max: 200, step: 1, scope: 'SIGNAL', description: 'Bollinger Bands period.' }),
      field({ key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2.0, min: 0.5, max: 10, step: 0.1, scope: 'SIGNAL', description: 'BB StdDev.' }),
      field({ key: 'rsi_period', deltaKey: 'rsi_period', label: 'Fast RSI Period', type: 'integer', defaultValue: 4, min: 2, max: 100, step: 1, scope: 'SIGNAL', description: 'Fast RSI period.' }),
      field({ key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold', type: 'number', defaultValue: 20, min: 5, max: 50, step: 1, scope: 'SIGNAL', description: 'Oversold threshold.' }),
      field({ key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought', type: 'number', defaultValue: 80, min: 50, max: 95, step: 1, scope: 'SIGNAL', description: 'Overbought threshold.' }),
      field({ key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 200, min: 0, max: 500, step: 10, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Trend filter EMA.' }),
      field({ key: 'adx_max', deltaKey: 'adx_max', label: 'Max ADX (100=off)', type: 'number', defaultValue: 45, min: 5, max: 100, step: 1, scope: 'SIGNAL', description: 'Max ADX ceiling.' }),
      field({ key: 'bb_tol', deltaKey: 'bb_tol', label: 'Band Touch Tol', type: 'number', defaultValue: 0.001, min: 0, max: 0.05, step: 0.0005, scope: 'SIGNAL', allowZeroToDisable: true, description: 'BB touch tolerance.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.2, rtCost: 0.0006, use4hTrend: false }),
    ],
    recommendedTimeframes: [1, 3, 5],
    defaultTimeframeMinutes: 5,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'RSI(rsi_period)', 'ADX(14)', 'EMA(ema_filter)', 'ATR(14)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: { requiredForDefaults: false, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [100] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'scalp_vol_burst',
    id: 'scalp_vol_burst',
    version: '1.0.0',
    displayName: 'Scalp Volume Burst',
    category: 'SCALPING',
    description: 'Compressed Donchian breakout on >=2x volume spike, displacement body, and non-falling ADX.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'scalp_vol_burst',
    sourceFileRef: 'strategies.py:L1218-L1261',
    kernelIdentity: { definitionId: 'SCALP_VOL_BURST', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'dc_period', deltaKey: 'dc_period', label: 'Micro Range (N)', type: 'integer', defaultValue: 15, min: 4, max: 200, step: 1, scope: 'SIGNAL', description: 'Donchian breakout period.' }),
      field({ key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Spike x', type: 'number', defaultValue: 2.0, min: 0.5, max: 50, step: 0.1, scope: 'SIGNAL', description: 'Volume / SMA20 spike mult.' }),
      field({ key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.55, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum body ratio.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 20, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum non-falling ADX(14).' }),
      field({ key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, min: 0, max: 500, step: 5, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Trend filter EMA.' }),
      field({ key: 'squeeze_q', deltaKey: 'squeeze_q', label: 'Compression Quantile', type: 'number', defaultValue: 0.7, min: 0.05, max: 1, step: 0.05, scope: 'SIGNAL', description: 'Donchian width quantile.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.5, rtCost: 0.0008, use4hTrend: true }),
    ],
    recommendedTimeframes: [1, 3, 5],
    defaultTimeframeMinutes: 5,
    requiredIndicators: ['Donchian(dc_period)', 'EMA(ema_filter)', 'ADX(14)', 'VolSMA(20)', 'ATR(14)'],
    overlayIndicators: ['dc_high', 'dc_low', 'ema50'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'scalp_ema_ribbon',
    id: 'scalp_ema_ribbon',
    version: '1.0.0',
    displayName: 'Scalp EMA Ribbon (8/13/21/55)',
    category: 'SCALPING',
    description: 'Ordered 4-EMA ribbon fan + MACD(8,21,5) histogram expansion + RSI + ADX + optional macro EMA.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'scalp_ema_ribbon',
    sourceFileRef: 'strategies.py:L1263-L1321',
    kernelIdentity: { definitionId: 'SCALP_EMA_RIBBON', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'ema1', deltaKey: 'ema1', label: 'Ribbon EMA 1', type: 'integer', defaultValue: 8, min: 2, max: 100, step: 1, scope: 'SIGNAL', description: 'Fastest ribbon EMA.' }),
      field({ key: 'ema2', deltaKey: 'ema2', label: 'Ribbon EMA 2', type: 'integer', defaultValue: 13, min: 3, max: 150, step: 1, scope: 'SIGNAL', description: 'Second ribbon EMA.' }),
      field({ key: 'ema3', deltaKey: 'ema3', label: 'Ribbon EMA 3', type: 'integer', defaultValue: 21, min: 4, max: 200, step: 1, scope: 'SIGNAL', description: 'Third ribbon EMA.' }),
      field({ key: 'ema4', deltaKey: 'ema4', label: 'Ribbon EMA 4', type: 'integer', defaultValue: 55, min: 5, max: 300, step: 5, scope: 'SIGNAL', description: 'Anchor ribbon EMA.' }),
      field({ key: 'macro_ema', deltaKey: 'macro_ema', label: 'Macro EMA (0=off)', type: 'integer', defaultValue: 200, min: 0, max: 500, step: 10, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Macro filter EMA.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum ADX(14).' }),
      field({ key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number', defaultValue: 1.25, min: 0, max: 50, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Volume / SMA20 mult.' }),
      field({ key: 'breakout_bars', deltaKey: 'breakout_bars', label: 'Breakout Bars (0=off)', type: 'integer', defaultValue: 0, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Optional Donchian trigger.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.5, rtCost: 0.0008, use4hTrend: true }),
    ],
    recommendedTimeframes: [3, 5, 15],
    defaultTimeframeMinutes: 5,
    requiredIndicators: ['EMA(ema1,ema2,ema3,ema4,macro_ema)', 'MACD(8,21,5)', 'RSI(14)', 'ADX(14)', 'VolSMA(20)'],
    overlayIndicators: ['ema_fast', 'ema_slow', 'ema21', 'ema55', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'meme_liq_snapback',
    id: 'meme_liq_snapback',
    version: '1.0.0',
    displayName: 'High-Beta Liquidity Snapback',
    category: 'HIGH_BETA_ALT',
    description: 'Sweeps BB/Donchian extreme + fast RSI extreme + rejection wick/candle under ADX ceiling.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'meme_liq_snapback',
    sourceFileRef: 'strategies.py:L1323-L1381',
    kernelIdentity: { definitionId: 'MEME_LIQ_SNAPBACK', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, min: 5, max: 200, step: 1, scope: 'SIGNAL', description: 'Bollinger Bands period.' }),
      field({ key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2.0, min: 0.5, max: 10, step: 0.1, scope: 'SIGNAL', description: 'BB StdDev.' }),
      field({ key: 'dc_period', deltaKey: 'dc_period', label: 'Donchian Period', type: 'integer', defaultValue: 15, min: 4, max: 200, step: 1, scope: 'SIGNAL', description: 'Donchian channel.' }),
      field({ key: 'rsi_period', deltaKey: 'rsi_period', label: 'Fast RSI Period', type: 'integer', defaultValue: 7, min: 2, max: 100, step: 1, scope: 'SIGNAL', description: 'Fast RSI period.' }),
      field({ key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold', type: 'number', defaultValue: 28, min: 5, max: 50, step: 1, scope: 'SIGNAL', description: 'Oversold extreme.' }),
      field({ key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought', type: 'number', defaultValue: 72, min: 50, max: 95, step: 1, scope: 'SIGNAL', description: 'Overbought extreme.' }),
      field({ key: 'wick_ratio', deltaKey: 'wick_ratio', label: 'Min Wick Ratio', type: 'number', defaultValue: 0.35, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Min rejection wick fraction.' }),
      field({ key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 200, min: 0, max: 500, step: 10, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Trend filter EMA.' }),
      field({ key: 'adx_max', deltaKey: 'adx_max', label: 'Max ADX (100=off)', type: 'number', defaultValue: 45, min: 5, max: 100, step: 1, scope: 'SIGNAL', description: 'Max ADX ceiling.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.5, rtCost: 0.001, use4hTrend: true }),
    ],
    recommendedTimeframes: [5, 15],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'Donchian(dc_period)', 'RSI(rsi_period)', 'ADX(14)', 'EMA(ema_filter)'],
    overlayIndicators: ['bb_upper', 'bb_lower', 'dc_high', 'dc_low', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [100] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'meme_pump_ignition',
    id: 'meme_pump_ignition',
    version: '1.0.0',
    displayName: 'High-Beta Pump Ignition',
    category: 'HIGH_BETA_ALT',
    description: 'Compressed BBW ceiling + BB/Donchian breakout on volume pump, body ratio, ADX, and 4h EMA200.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'meme_pump_ignition',
    sourceFileRef: 'strategies.py:L1383-L1433',
    kernelIdentity: { definitionId: 'MEME_PUMP_IGNITION', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, min: 5, max: 200, step: 1, scope: 'SIGNAL', description: 'Bollinger Bands period.' }),
      field({ key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2.0, min: 0.5, max: 10, step: 0.1, scope: 'SIGNAL', description: 'BB StdDev.' }),
      field({ key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (N)', type: 'integer', defaultValue: 15, min: 4, max: 200, step: 1, scope: 'SIGNAL', description: 'Donchian breakout lookback.' }),
      field({ key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Pump x', type: 'number', defaultValue: 2.0, uiPresetDefault: 2.2, min: 0.5, max: 50, step: 0.1, scope: 'SIGNAL', description: 'Volume mult (Python 2.0; Delta app.js preset 2.2).' }),
      field({ key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum body ratio.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 20, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum ADX(14).' }),
      field({ key: 'bbw_max', deltaKey: 'bbw_max', label: 'Max BBW Ceiling', type: 'number', defaultValue: 0.08, min: 0.005, max: 1, step: 0.005, scope: 'SIGNAL', description: 'Max 15-bar min BBW ceiling.' }),
      field({ key: 'squeeze_q', deltaKey: 'squeeze_q', label: 'Squeeze Quantile', type: 'number', defaultValue: 0.65, min: 0.05, max: 1, step: 0.05, scope: 'SIGNAL', description: '50-bar bandwidth quantile.' }),
      field({ key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, min: 0, max: 500, step: 5, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Trend filter EMA.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.8, rtCost: 0.0012, use4hTrend: true }),
    ],
    recommendedTimeframes: [5, 15],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(bb_period,bb_std)', 'Donchian(dc_period)', 'EMA(ema_filter)', 'ADX(14)', 'VolSMA(20)'],
    overlayIndicators: ['bb_upper', 'bb_lower', 'dc_high', 'dc_low', 'ema50'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'alt_ema_wave',
    id: 'alt_ema_wave',
    version: '1.0.0',
    displayName: 'Alt EMA Wave Continuation',
    category: 'HIGH_BETA_ALT',
    description: 'EMA9/21/50 + UTC VWAP wave continuation with EMA21 pullback dip, RSI band, ADX, and 4h EMA200.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'alt_ema_wave',
    sourceFileRef: 'strategies.py:L1435-L1479',
    kernelIdentity: { definitionId: 'ALT_EMA_WAVE', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'fast_ema', deltaKey: 'fast_ema', label: 'Fast EMA', type: 'integer', defaultValue: 9, min: 2, max: 100, step: 1, scope: 'SIGNAL', description: 'Fast EMA period.' }),
      field({ key: 'mid_ema', deltaKey: 'mid_ema', label: 'Pullback EMA', type: 'integer', defaultValue: 21, min: 3, max: 200, step: 1, scope: 'SIGNAL', description: 'Pullback EMA period.' }),
      field({ key: 'slow_ema', deltaKey: 'slow_ema', label: 'Trend EMA', type: 'integer', defaultValue: 50, min: 5, max: 300, step: 5, scope: 'SIGNAL', description: 'Slow stack EMA period.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum ADX(14).' }),
      field({ key: 'pullback_tol', deltaKey: 'pullback_tol', label: 'Pullback Tol', type: 'number', defaultValue: 0.003, min: 0, max: 0.05, step: 0.001, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Pullback tolerance.' }),
      field({ key: 'rsi_long_min', deltaKey: 'rsi_long_min', label: 'RSI Long Min', type: 'number', defaultValue: 42, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Min RSI for LONG.' }),
      field({ key: 'rsi_long_max', deltaKey: 'rsi_long_max', label: 'RSI Long Max', type: 'number', defaultValue: 65, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Max RSI for LONG.' }),
      field({ key: 'rsi_short_min', deltaKey: 'rsi_short_min', label: 'RSI Short Min', type: 'number', defaultValue: 35, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Min RSI for SHORT.' }),
      field({ key: 'rsi_short_max', deltaKey: 'rsi_short_max', label: 'RSI Short Max', type: 'number', defaultValue: 58, min: 0, max: 100, step: 1, scope: 'SIGNAL', description: 'Max RSI for SHORT.' }),
      field({ key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number', defaultValue: 1.0, min: 0, max: 50, step: 0.1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Volume / SMA20 mult.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.5, rtCost: 0.001, use4hTrend: true }),
    ],
    recommendedTimeframes: [5, 15, 30],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['EMA(fast_ema,mid_ema,slow_ema)', 'UtcDayVwap', 'RSI(14)', 'ADX(14)', 'VolSMA(20)'],
    overlayIndicators: ['ema9', 'ema21', 'ema50', 'vwap'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'vol_obv_breakout',
    id: 'vol_obv_breakout',
    version: '1.0.0',
    displayName: 'OBV Volume Breakout',
    category: 'VOLUME_FLOW',
    description: 'OBV vs first-value-seeded OBV_EMA breakout paired with Donchian, RVOL, ADX, and body filters.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'vol_obv_breakout',
    sourceFileRef: 'strategies.py:L1481-L1528',
    kernelIdentity: { definitionId: 'VOL_OBV_BREAKOUT', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'obv_span', deltaKey: 'obv_span', label: 'OBV EMA Span', type: 'integer', defaultValue: 20, min: 2, max: 200, step: 1, scope: 'SIGNAL', description: 'First-value-seeded EWM span for OBV EMA.' }),
      field({ key: 'vol_ma_period', deltaKey: 'vol_ma_period', label: 'RVOL MA Period', type: 'integer', defaultValue: 20, min: 2, max: 200, step: 1, scope: 'SIGNAL', description: 'Volume SMA period.' }),
      field({ key: 'rvol_min', deltaKey: 'rvol_min', label: 'Min RVOL x', type: 'number', defaultValue: 1.3, min: 0.5, max: 50, step: 0.1, scope: 'SIGNAL', description: 'Minimum RVOL ratio.' }),
      field({ key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (0=OBV cross)', type: 'integer', defaultValue: 12, min: 0, max: 200, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Donchian / OBV rolling breakout period.' }),
      field({ key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, min: 0, max: 500, step: 5, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Trend filter EMA.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum ADX(14).' }),
      field({ key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.4, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Min candle body ratio.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.6, rtCost: 0.001, use4hTrend: true }),
    ],
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['OBV', 'OBV_EMA(obv_span first-value seeded)', 'Donchian(dc_period)', 'RVOL(vol_ma_period)', 'EMA(ema_filter)', 'ADX(14)'],
    overlayIndicators: ['dc_high', 'dc_low', 'ema50'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'vol_vwap_expansion',
    id: 'vol_vwap_expansion',
    version: '1.0.0',
    displayName: 'Volume + VWAP Expansion',
    category: 'VOLUME_FLOW',
    description: 'UTC VWAP + EMA cross or Donchian breakout with >=2x RVOL burst, strong body, ADX, and 4h EMA200.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'vol_vwap_expansion',
    sourceFileRef: 'strategies.py:L1586-L1629',
    kernelIdentity: { definitionId: 'VOL_VWAP_EXPANSION', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'rvol_min', deltaKey: 'rvol_min', label: 'Min RVOL Burst x', type: 'number', defaultValue: 2.0, min: 1.0, max: 50, step: 0.1, scope: 'SIGNAL', description: 'Minimum relative volume burst.' }),
      field({ key: 'vol_ma_period', deltaKey: 'vol_ma_period', label: 'RVOL MA Period', type: 'integer', defaultValue: 20, min: 2, max: 200, step: 1, scope: 'SIGNAL', description: 'Volume SMA period.' }),
      field({ key: 'ema_period', deltaKey: 'ema_period', label: 'EMA Period', type: 'integer', defaultValue: 20, min: 5, max: 200, step: 1, scope: 'SIGNAL', description: 'Trigger EMA period.' }),
      field({ key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum body ratio.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 20, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum ADX(14).' }),
      field({ key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (0=VWAP/EMA cross)', type: 'integer', defaultValue: 10, min: 0, max: 200, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Donchian breakout bars.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.6, rtCost: 0.001, use4hTrend: true }),
    ],
    recommendedTimeframes: [5, 15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['UtcDayVwap', 'EMA(ema_period)', 'RVOL(vol_ma_period)', 'ADX(14)', 'Donchian(dc_period)'],
    overlayIndicators: ['vwap', 'ema21', 'dc_high', 'dc_low'],
    requiredWarmupBars: 20,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'vol_dryup_breakout',
    id: 'vol_dryup_breakout',
    version: '1.0.0',
    displayName: 'Volume Dry-Up Impulse Breakout',
    category: 'VOLUME_FLOW',
    description: 'Detects prior N-bar volume dry-up within last 4 bars followed by Donchian breakout + impulse RVOL.',
    origin: 'DELTA_CUSTOM_RULE',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'vol_dryup_breakout',
    sourceFileRef: 'strategies.py:L1631-L1671',
    kernelIdentity: { definitionId: 'VOL_DRYUP_BREAKOUT', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [
      field({ key: 'dryup_bars', deltaKey: 'dryup_bars', label: 'Dry-Up Bars', type: 'integer', defaultValue: 3, min: 2, max: 30, step: 1, scope: 'SIGNAL', description: 'Prior bars averaged for dry-up check.' }),
      field({ key: 'dryup_max_ratio', deltaKey: 'dryup_max_ratio', label: 'Max Dry-Up RVOL', type: 'number', defaultValue: 0.65, min: 0.1, max: 2, step: 0.05, scope: 'SIGNAL', description: 'Max prior mean volume / SMA20.' }),
      field({ key: 'burst_mult', deltaKey: 'burst_mult', label: 'Impulse RVOL x', type: 'number', defaultValue: 2.4, min: 1.2, max: 50, step: 0.1, scope: 'SIGNAL', description: 'Minimum breakout bar RVOL.' }),
      field({ key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (N)', type: 'integer', defaultValue: 15, min: 4, max: 200, step: 1, scope: 'SIGNAL', description: 'Donchian breakout period.' }),
      field({ key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.45, min: 0, max: 1, step: 0.05, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum body ratio.' }),
      field({ key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, min: 0, max: 100, step: 1, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Minimum ADX(14).' }),
      field({ key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, min: 0, max: 500, step: 5, scope: 'SIGNAL', allowZeroToDisable: true, description: 'Trend filter EMA.' }),
      ...deltaMacroAndCostFields({ costGateMult: 1.6, rtCost: 0.001, use4hTrend: true }),
    ],
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Donchian(dc_period)', 'VolSMA(20)', 'RVOL(20)', 'EMA(ema_filter)', 'ADX(14)'],
    overlayIndicators: ['dc_high', 'dc_low', 'ema50'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: { requiredForDefaults: true, optionalToggleable: true, timeframeMinutes: 240, emaPeriods: [50, 200] },
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),

  // =========================================================================
  // 6. Missing Delta Built-In Fixed Strategies (7) — PLANNED_TEMPLATE (Phase 5)
  // =========================================================================
  catalogEntry({
    familyId: 'supertrend_ema_rsi',
    id: 'supertrend_ema_rsi',
    version: '1.0.0',
    displayName: 'SuperTrend + EMA200 + RSI (Built-In)',
    category: 'TREND',
    description: 'Delta fixed built-in SuperTrend(10,3) + EMA200 + EMA21 cross + RSI [50,72]/[28,50] + ADX>=18.',
    origin: 'DELTA_BUILTIN',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'supertrend_ema_rsi',
    sourceFileRef: 'strategies.py:L339-L358',
    kernelIdentity: { definitionId: 'SUPERTREND_EMA_RSI', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [],
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['DeltaSuperTrend(10,3)', 'EMA(21)', 'EMA(200)', 'RSI(14)', 'ADX(14)'],
    overlayIndicators: ['supertrend_up', 'supertrend_down', 'ema21', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'bollinger_volume_breakout',
    id: 'bollinger_volume_breakout',
    version: '1.0.0',
    displayName: 'Bollinger Volume Breakout (Built-In)',
    category: 'BREAKOUT',
    description: 'Delta fixed built-in BB(20,2) squeeze breakout with 1.3x volume and EMA50 filter.',
    origin: 'DELTA_BUILTIN',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'bollinger_volume_breakout',
    sourceFileRef: 'strategies.py:L361-L374',
    kernelIdentity: { definitionId: 'BOLLINGER_VOLUME_BREAKOUT', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [],
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(20,2)', 'BandwidthPercentile(50,0.6)', 'EMA(50)', 'VolSMA(20)'],
    overlayIndicators: ['bb_upper', 'bb_mid', 'bb_lower', 'ema50'],
    requiredWarmupBars: 70,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'vwap_ema_pullback',
    id: 'vwap_ema_pullback',
    version: '1.0.0',
    displayName: 'VWAP + EMA Pullback (Built-In)',
    category: 'TREND',
    description: 'Delta fixed built-in EMA 9/21/50 stack, UTC daily VWAP side, low<=EMA21*1.002 pullback, close>EMA9, RSI14>50.',
    origin: 'DELTA_BUILTIN',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'vwap_ema_pullback',
    sourceFileRef: 'strategies.py:L377-L396',
    kernelIdentity: { definitionId: 'VWAP_EMA_PULLBACK', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [],
    recommendedTimeframes: [5, 15, 30],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['UtcDayVwap', 'EMA(9,21,50)', 'RSI(14)'],
    overlayIndicators: ['vwap', 'ema9', 'ema21', 'ema50'],
    requiredWarmupBars: 50,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'donchian_atr_breakout',
    id: 'donchian_atr_breakout',
    version: '1.0.0',
    displayName: 'Donchian + ATR Breakout (Built-In)',
    category: 'BREAKOUT',
    description: 'Delta fixed built-in prior-20-bar Donchian breakout, EMA200 regime, ADX>=20, and 1.2x VolSMA20.',
    origin: 'DELTA_BUILTIN',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'donchian_atr_breakout',
    sourceFileRef: 'strategies.py:L399-L411',
    kernelIdentity: { definitionId: 'DONCHIAN_ATR_BREAKOUT', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [],
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 60,
    requiredIndicators: ['Donchian(20)', 'EMA(200)', 'ADX(14)', 'ATR(14)', 'VolSMA(20)'],
    overlayIndicators: ['dc_high', 'dc_low', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'ema_macd_trend',
    id: 'ema_macd_trend',
    version: '1.0.0',
    displayName: 'EMA + MACD Trend (Built-In)',
    category: 'TREND',
    description: 'Delta fixed built-in EMA21/55/200 alignment + MACD(12,26,9) histogram turn + RSI [52,70]/[30,48].',
    origin: 'DELTA_BUILTIN',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'ema_macd_trend',
    sourceFileRef: 'strategies.py:L414-L430',
    kernelIdentity: { definitionId: 'EMA_MACD_TREND', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [],
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 60,
    requiredIndicators: ['EMA(21,55,200)', 'MACD(12,26,9)', 'RSI(14)'],
    overlayIndicators: ['ema21', 'ema55', 'ema200'],
    requiredWarmupBars: 200,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'keltner_squeeze_momentum',
    id: 'keltner_squeeze_momentum',
    version: '1.0.0',
    displayName: 'Keltner Squeeze Momentum (Built-In)',
    category: 'BREAKOUT',
    description: 'Delta fixed built-in BB(20,2) inside KC(20,1.5*ATR14) squeeze or 100-bar p25 + EMA100 + RSI + 3-bar momentum + ADX>=20.',
    origin: 'DELTA_BUILTIN',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'keltner_squeeze_momentum',
    sourceFileRef: 'strategies.py:L439-L464',
    kernelIdentity: { definitionId: 'KELTNER_SQUEEZE_MOMENTUM', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: false, edgeTriggered: true },
    parameters: [],
    recommendedTimeframes: [15, 60],
    defaultTimeframeMinutes: 15,
    requiredIndicators: ['Bollinger(20,2)', 'Keltner(20,14,1.5)', 'BandwidthPercentile(100,0.25)', 'EMA(100)', 'RSI(14)', 'ADX(14)'],
    overlayIndicators: ['bb_upper', 'bb_lower', 'kc_upper', 'kc_lower', 'ema100'],
    requiredWarmupBars: 120,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: false, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
  catalogEntry({
    familyId: 'supertrend_donchian_trend',
    id: 'supertrend_donchian_trend',
    version: '1.0.0',
    displayName: 'SuperTrend + Donchian Exit (Built-In)',
    category: 'TREND',
    description: 'Delta fixed built-in SuperTrend(10,3) + DC(15) breakout + EMA100 emitting explicit exit_signal on SuperTrend flip.',
    origin: 'DELTA_BUILTIN',
    sourceProject: 'delta-futures-bot',
    sourceCommit: DELTA_BASELINE_COMMIT,
    sourceRuleId: 'supertrend_donchian_trend',
    sourceFileRef: 'strategies.py:L467-L480',
    kernelIdentity: { definitionId: 'SUPERTREND_DONCHIAN_TREND', version: '1.0.0', sharedKernelFamily: null, isPresetVariant: false, supportsExitSignal: true, edgeTriggered: true },
    parameters: [],
    recommendedTimeframes: [15, 60, 240],
    defaultTimeframeMinutes: 60,
    requiredIndicators: ['DeltaSuperTrend(10,3)', 'Donchian(15)', 'EMA(100)'],
    overlayIndicators: ['supertrend_up', 'supertrend_down', 'dc_high', 'dc_low', 'ema100'],
    requiredWarmupBars: 100,
    macroTimeframeRequirements: NONE_MACRO,
    researchCapability: 'PLANNED',
    paperCapability: 'PLANNED',
    implementationStatus: 'PLANNED_TEMPLATE',
    parityStatus: 'PLANNED_UNVERIFIED',
    executionPolicyCompatibility: { coindcxDefaultPolicy: true, deltaParityPolicyPlanned: true, supportsExitOnOppositeSignal: true, supportsHoldSignalOnZero: true, supportsExplicitExitSignal: true, maxMultiplierCap: 20 },
    legacyCompatibility: { preservesPhase10Contract: false, preservesOriginalV1Defaults: false, supersedesTemplateId: null },
    plannedPhase: 'PHASE_5',
  }),
];

export const STRATEGY_CATALOG: readonly StrategyCatalogEntry[] = deepCopyFreeze(RAW_CATALOG);

const CATALOG_BY_ID = new Map<string, StrategyCatalogEntry>(
  STRATEGY_CATALOG.map((item) => [item.id, item]),
);

const PLANNED_OR_PRIMARY_BY_DELTA_RULE = new Map<string, StrategyCatalogEntry>();
for (const item of STRATEGY_CATALOG) {
  if (item.sourceProject === 'delta-futures-bot' && item.origin === 'DELTA_CUSTOM_RULE' && item.sourceRuleId !== null) {
    PLANNED_OR_PRIMARY_BY_DELTA_RULE.set(item.sourceRuleId, item);
  }
}

const CATALOG_BY_DELTA_BUILTIN = new Map<string, StrategyCatalogEntry>(
  STRATEGY_CATALOG.filter((item): item is StrategyCatalogEntry & { readonly sourceRuleId: string } =>
    item.origin === 'DELTA_BUILTIN' && item.sourceRuleId !== null)
    .map((item) => [item.sourceRuleId, item]),
);

export function getStrategyCatalogEntry(id: string): StrategyCatalogEntry | undefined {
  return CATALOG_BY_ID.get(id);
}

export function listExistingImplementations(): readonly StrategyCatalogEntry[] {
  return STRATEGY_CATALOG.filter((item) => item.implementationStatus === 'EXISTING_IMPLEMENTATION');
}

export function listOfflineParityImplementations(): readonly StrategyCatalogEntry[] {
  return STRATEGY_CATALOG.filter((item) => item.implementationStatus === 'IMPLEMENTED_OFFLINE_ONLY');
}

export function listPlannedTemplates(): readonly StrategyCatalogEntry[] {
  return STRATEGY_CATALOG.filter((item) => item.implementationStatus === 'PLANNED_TEMPLATE');
}

export function listDeltaCustomRuleTemplates(): readonly StrategyCatalogEntry[] {
  return STRATEGY_CATALOG.filter((item) => item.origin === 'DELTA_CUSTOM_RULE');
}

export function listDeltaBuiltinTemplates(): readonly StrategyCatalogEntry[] {
  return STRATEGY_CATALOG.filter((item) => item.origin === 'DELTA_BUILTIN');
}

export function listStrategyFamilies(): readonly string[] {
  return [...new Set(STRATEGY_CATALOG.map((item) => item.familyId))];
}

export function listStrategyEntriesByCategory(category: StrategyCategory): readonly StrategyCatalogEntry[] {
  return STRATEGY_CATALOG.filter((item) => item.category === category);
}

export function resolveDeltaRuleTemplateId(deltaRuleType: string): string | undefined {
  return PLANNED_OR_PRIMARY_BY_DELTA_RULE.get(deltaRuleType.trim().toLowerCase())?.id;
}

export function resolveDeltaBuiltinTemplateId(deltaBuiltinName: string): string | undefined {
  return CATALOG_BY_DELTA_BUILTIN.get(deltaBuiltinName.trim().toLowerCase())?.id;
}

export function assertTemplateExecutable(templateId: string): StrategyCatalogEntry {
  const entry = getStrategyCatalogEntry(templateId);
  if (!entry) {
    throw new Error(`UNSUPPORTED_TEMPLATE: Unknown strategy template '${templateId}'.`);
  }
  if (entry.implementationStatus === 'IMPLEMENTED_OFFLINE_ONLY') {
    throw new Error(
      `OFFLINE_ONLY_TEMPLATE_NOT_PUBLICLY_ACTIVE: Template '${entry.id}' (${entry.version}) is verified for offline parity only and not activated in public/paper workflows.`,
    );
  }
  if (entry.implementationStatus === 'PLANNED_TEMPLATE') {
    throw new Error(
      `PLANNED_TEMPLATE_NOT_EXECUTABLE: Template '${entry.id}' (${entry.version}) is planned for ${entry.plannedPhase ?? 'a later phase'} and is not runnable yet.`,
    );
  }
  return entry;
}

export function assertTemplateOfflineEvaluatable(templateId: string): StrategyCatalogEntry {
  const entry = getStrategyCatalogEntry(templateId);
  if (!entry) {
    throw new Error(`UNSUPPORTED_TEMPLATE: Unknown strategy template '${templateId}'.`);
  }
  if (entry.implementationStatus === 'PLANNED_TEMPLATE') {
    throw new Error(
      `PLANNED_TEMPLATE_NOT_EXECUTABLE: Template '${entry.id}' (${entry.version}) is planned for ${entry.plannedPhase ?? 'a later phase'} and has no implementation yet.`,
    );
  }
  return entry;
}

export function normalizeStrategyParameterAliases(
  templateId: string,
  raw: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const catalogEntry = getStrategyCatalogEntry(templateId);
  if (!catalogEntry) {
    throw new Error(`UNSUPPORTED_TEMPLATE: Unknown strategy template '${templateId}'.`);
  }
  const result: Record<string, unknown> = {};
  const aliases = catalogEntry.parameterAliases;

  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    const canonical = aliases[key] ?? key;
    if (Object.hasOwn(raw, canonical) && raw[canonical] !== undefined && key !== canonical && raw[canonical] !== value) {
      throw new Error(`Conflicting alias parameter '${key}' and canonical parameter '${canonical}' for template '${templateId}'`);
    }
    if (Object.hasOwn(result, canonical) && result[canonical] !== value) {
      throw new Error(`Conflicting duplicate parameter '${key}' resolving to '${canonical}' for template '${templateId}'`);
    }
    result[canonical] = value;
  }
  return result;
}

function coerceBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number' && (raw === 0 || raw === 1)) return raw === 1;
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === 'true' || trimmed === '1') return true;
    if (trimmed === 'false' || trimmed === '0') return false;
  }
  return null;
}

function coerceFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export type CatalogParameterValidationResult =
  | {
      readonly ok: true;
      readonly normalized: Readonly<Record<string, StrategyParameterValue>>;
      readonly explicitOverrides: Readonly<Record<string, StrategyParameterValue>>;
      readonly appliedDefaults: Readonly<Record<string, StrategyParameterValue>>;
    }
  | {
      readonly ok: false;
      readonly errors: readonly string[];
    };

export function validateCatalogParameters(
  templateId: string,
  raw: Readonly<Record<string, unknown>>,
): CatalogParameterValidationResult {
  const catalogEntry = getStrategyCatalogEntry(templateId);
  if (!catalogEntry) {
    return { ok: false, errors: [`UNSUPPORTED_TEMPLATE: Unknown strategy template '${templateId}'`] };
  }

  let mapped: Record<string, unknown>;
  try {
    mapped = normalizeStrategyParameterAliases(templateId, raw);
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }

  const fieldByKey = new Map(catalogEntry.parameters.map((param) => [param.key, param]));
  const errors: string[] = [];

  for (const key of Object.keys(mapped)) {
    if (!fieldByKey.has(key)) {
      errors.push(`Unknown parameter '${key}' for template '${templateId}'`);
    }
  }

  const normalized: Record<string, StrategyParameterValue> = {};
  const explicitOverrides: Record<string, StrategyParameterValue> = {};
  const appliedDefaults: Record<string, StrategyParameterValue> = {};

  for (const param of catalogEntry.parameters) {
    const hasOverride = Object.hasOwn(mapped, param.key);
    const supplied = hasOverride ? mapped[param.key] : param.defaultValue;
    let resolved: StrategyParameterValue | null = null;

    if (param.type === 'boolean') {
      const coerced = coerceBoolean(supplied);
      if (coerced === null) {
        errors.push(`Parameter '${param.key}' must be boolean`);
      } else {
        resolved = coerced;
      }
    } else if (param.type === 'string') {
      if (typeof supplied !== 'string' || supplied.trim().length === 0) {
        errors.push(`Parameter '${param.key}' must be a non-empty string`);
      } else if (param.enumValues && !param.enumValues.includes(supplied)) {
        errors.push(`Parameter '${param.key}' must be one of: ${param.enumValues.join(', ')}`);
      } else {
        resolved = supplied;
      }
    } else if (param.type === 'number_array') {
      if (!Array.isArray(supplied) || supplied.length === 0 || !supplied.every((v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1)) {
        errors.push(`Parameter '${param.key}' must be a non-empty array of positive integers`);
      } else {
        resolved = [...supplied];
      }
    } else {
      const num = coerceFiniteNumber(supplied);
      if (num === null) {
        errors.push(`Parameter '${param.key}' must be a finite number`);
      } else if (param.type === 'integer' && !Number.isInteger(num)) {
        errors.push(`Parameter '${param.key}' must be an integer`);
      } else if (param.min !== undefined && num < param.min) {
        errors.push(`Parameter '${param.key}' (${num}) must be >= ${param.min}`);
      } else if (param.max !== undefined && num > param.max) {
        errors.push(`Parameter '${param.key}' (${num}) must be <= ${param.max}`);
      } else {
        resolved = num;
      }
    }

    if (resolved !== null) {
      normalized[param.key] = resolved;
      if (hasOverride) explicitOverrides[param.key] = resolved;
      else appliedDefaults[param.key] = resolved;
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    normalized: deepCopyFreeze(normalized),
    explicitOverrides: deepCopyFreeze(explicitOverrides),
    appliedDefaults: deepCopyFreeze(appliedDefaults),
  };
}
