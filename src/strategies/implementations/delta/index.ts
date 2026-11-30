import { assertSupportedDeltaTimeframe, type DeltaCandle } from '../../core/delta-indicators';
import { StrategyCalcDecimal, normalizeCanonicalDecimalString } from '../../core/decimal';
import { deepCopyFreeze } from '../../core/immutable';
import { BaseStrategyKernel, type StrategyOutcome } from '../../core/kernel';
import { strategyTimeframe } from '../../core/parameters';
import { strategyParameterError } from '../../core/errors';
import type {
  StrategyDefinition,
  StrategyEvaluationSnapshot,
  StrategyIndicatorBootstrapIdentityEntry,
} from '../../core/types';
import {
  DELTA_BB_SQUEEZE_RULE_ID,
  DELTA_BB_SQUEEZE_TEMPLATE_ID,
  DELTA_BB_SQUEEZE_VERSION,
  createDeltaBbSqueezeIncrementalEvaluator,
  evaluateDeltaBbSqueeze,
  normalizeDeltaBbSqueezeParams,
  type DeltaBbSqueezeIndicators,
  type DeltaBbSqueezeParams,
} from './bb-squeeze-adx';
import {
  DELTA_MSS_RULE_ID,
  DELTA_MSS_TEMPLATE_ID,
  DELTA_MSS_VERSION,
  createDeltaMssIncrementalEvaluator,
  evaluateDeltaMss,
  normalizeDeltaMssParams,
  type DeltaMssIndicators,
  type DeltaMssParams,
} from './liquidity-sweep-mss';
import {
  DELTA_SFP_RULE_ID,
  DELTA_SFP_TEMPLATE_ID,
  DELTA_SFP_VERSION,
  createDeltaSfpIncrementalEvaluator,
  evaluateDeltaSfp,
  normalizeDeltaSfpParams,
  type DeltaSfpIndicators,
  type DeltaSfpParams,
} from './liquidity-sweep-sfp';
import {
  DELTA_VOL_CLIMAX_RULE_ID,
  DELTA_VOL_CLIMAX_TEMPLATE_ID,
  DELTA_VOL_CLIMAX_VERSION,
  createDeltaVolClimaxIncrementalEvaluator,
  evaluateDeltaVolClimax,
  normalizeDeltaVolClimaxParams,
  type DeltaVolClimaxIndicators,
  type DeltaVolClimaxParams,
} from './vol-climax-reversal';
import {
  DELTA_BOLLINGER_BREAKOUT_RULE_ID,
  DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID,
  DELTA_BOLLINGER_BREAKOUT_VERSION,
  createDeltaBollingerBreakoutIncrementalEvaluator,
  evaluateDeltaBollingerBreakout,
  normalizeDeltaBollingerBreakoutParams,
  type DeltaBollingerBreakoutIndicators,
  type DeltaBollingerBreakoutParams,
} from './bollinger-breakout';
import {
  DELTA_SUPERTREND_RULE_ID,
  DELTA_SUPERTREND_TEMPLATE_ID,
  DELTA_SUPERTREND_VERSION,
  createDeltaSupertrendIncrementalEvaluator,
  evaluateDeltaSupertrendRule,
  normalizeDeltaSupertrendParams,
  type DeltaSupertrendIndicators,
  type DeltaSupertrendParams,
} from './delta-supertrend';
import {
  DELTA_EMA_CROSS_RULE_ID,
  DELTA_EMA_CROSS_TEMPLATE_ID,
  DELTA_EMA_CROSS_VERSION,
  createDeltaEmaCrossIncrementalEvaluator,
  evaluateDeltaEmaCross,
  normalizeDeltaEmaCrossParams,
  type DeltaEmaCrossIndicators,
  type DeltaEmaCrossParams,
} from './ema-cross';
import {
  DELTA_EMA_MACD_PULLBACK_RULE_ID,
  DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID,
  DELTA_EMA_MACD_PULLBACK_VERSION,
  createDeltaEmaMacdPullbackIncrementalEvaluator,
  evaluateDeltaEmaMacdPullback,
  normalizeDeltaEmaMacdPullbackParams,
  type DeltaEmaMacdPullbackIndicators,
  type DeltaEmaMacdPullbackParams,
} from './ema-macd-pullback';
import {
  DELTA_MACD_CROSS_RULE_ID,
  DELTA_MACD_CROSS_TEMPLATE_ID,
  DELTA_MACD_CROSS_VERSION,
  createDeltaMacdCrossIncrementalEvaluator,
  evaluateDeltaMacdCross,
  normalizeDeltaMacdCrossParams,
  type DeltaMacdCrossIndicators,
  type DeltaMacdCrossParams,
} from './macd-cross';
import {
  DELTA_RSI_REVERSAL_RULE_ID,
  DELTA_RSI_REVERSAL_TEMPLATE_ID,
  DELTA_RSI_REVERSAL_VERSION,
  createDeltaRsiReversalIncrementalEvaluator,
  evaluateDeltaRsiReversal,
  normalizeDeltaRsiReversalParams,
  type DeltaRsiReversalIndicators,
  type DeltaRsiReversalParams,
} from './rsi-reversal';
import {
  DELTA_SESSION_ORB_RULE_ID,
  DELTA_SESSION_ORB_TEMPLATE_ID,
  DELTA_SESSION_ORB_VERSION,
  createDeltaSessionOrbBreakoutIncrementalEvaluator,
  evaluateDeltaSessionOrbBreakout,
  normalizeDeltaSessionOrbParams,
  type DeltaSessionOrbIndicators,
  type DeltaSessionOrbParams,
} from './session-orb-breakout';
import type {
  DeltaBuiltinStrategyId,
  DeltaPhase4aRuleId,
  DeltaPhase4bRuleId,
  DeltaPhase5CustomRuleId,
} from '../../core/delta-parameter-contracts';
import {
  DELTA_ALT_EMA_WAVE_RULE_ID,
  DELTA_ALT_EMA_WAVE_TEMPLATE_ID,
  DELTA_ALT_EMA_WAVE_VERSION,
  createDeltaAltEmaWaveIncrementalEvaluator,
  evaluateDeltaAltEmaWaveStrategy,
  normalizeDeltaAltEmaWaveParams,
  type DeltaAltEmaWaveIndicators,
  type DeltaAltEmaWaveParams,
} from './alt-ema-wave';
import {
  DELTA_BUILTIN_STRATEGY_IDS,
  DELTA_BUILTIN_VERSION,
  createDeltaBuiltinIncrementalEvaluator,
  evaluateDeltaBuiltinStrategy,
  normalizeDeltaBuiltinParams,
  type DeltaBuiltinIndicators,
  type DeltaBuiltinStrategyParams,
} from './delta-builtins';
import {
  DELTA_MEME_LIQ_SNAPBACK_RULE_ID,
  DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID,
  DELTA_MEME_LIQ_SNAPBACK_VERSION,
  createDeltaMemeLiqSnapbackIncrementalEvaluator,
  evaluateDeltaMemeLiqSnapbackStrategy,
  normalizeDeltaMemeLiqSnapbackParams,
  type DeltaMemeLiqSnapbackIndicators,
  type DeltaMemeLiqSnapbackParams,
} from './meme-liq-snapback';
import {
  DELTA_MEME_PUMP_IGNITION_RULE_ID,
  DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID,
  DELTA_MEME_PUMP_IGNITION_VERSION,
  createDeltaMemePumpIgnitionIncrementalEvaluator,
  evaluateDeltaMemePumpIgnitionStrategy,
  normalizeDeltaMemePumpIgnitionParams,
  type DeltaMemePumpIgnitionIndicators,
  type DeltaMemePumpIgnitionParams,
} from './meme-pump-ignition';
import {
  DELTA_SCALP_EMA_RIBBON_RULE_ID,
  DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID,
  DELTA_SCALP_EMA_RIBBON_VERSION,
  createDeltaScalpEmaRibbonIncrementalEvaluator,
  evaluateDeltaScalpEmaRibbonStrategy,
  normalizeDeltaScalpEmaRibbonParams,
  type DeltaScalpEmaRibbonIndicators,
  type DeltaScalpEmaRibbonParams,
} from './scalp-ema-ribbon';
import {
  DELTA_SCALP_RSI4_BB_RULE_ID,
  DELTA_SCALP_RSI4_BB_TEMPLATE_ID,
  DELTA_SCALP_RSI4_BB_VERSION,
  createDeltaScalpRsi4BbIncrementalEvaluator,
  evaluateDeltaScalpRsi4BbStrategy,
  normalizeDeltaScalpRsi4BbParams,
  type DeltaScalpRsi4BbIndicators,
  type DeltaScalpRsi4BbParams,
} from './scalp-rsi4-bb';
import {
  DELTA_SCALP_VOL_BURST_RULE_ID,
  DELTA_SCALP_VOL_BURST_TEMPLATE_ID,
  DELTA_SCALP_VOL_BURST_VERSION,
  createDeltaScalpVolBurstIncrementalEvaluator,
  evaluateDeltaScalpVolBurstStrategy,
  normalizeDeltaScalpVolBurstParams,
  type DeltaScalpVolBurstIndicators,
  type DeltaScalpVolBurstParams,
} from './scalp-vol-burst';
import {
  DELTA_SCALP_VWAP_EMA_RULE_ID,
  DELTA_SCALP_VWAP_EMA_TEMPLATE_ID,
  DELTA_SCALP_VWAP_EMA_VERSION,
  createDeltaScalpVwapEmaIncrementalEvaluator,
  evaluateDeltaScalpVwapEmaStrategy,
  normalizeDeltaScalpVwapEmaParams,
  type DeltaScalpVwapEmaIndicators,
  type DeltaScalpVwapEmaParams,
} from './scalp-vwap-ema';
import {
  DELTA_VOL_DRYUP_BREAKOUT_RULE_ID,
  DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID,
  DELTA_VOL_DRYUP_BREAKOUT_VERSION,
  createDeltaVolDryupBreakoutIncrementalEvaluator,
  evaluateDeltaVolDryupBreakoutStrategy,
  normalizeDeltaVolDryupBreakoutParams,
  type DeltaVolDryupBreakoutIndicators,
  type DeltaVolDryupBreakoutParams,
} from './vol-dryup-breakout';
import {
  DELTA_VOL_OBV_BREAKOUT_RULE_ID,
  DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID,
  DELTA_VOL_OBV_BREAKOUT_VERSION,
  createDeltaVolObvBreakoutIncrementalEvaluator,
  evaluateDeltaVolObvBreakoutStrategy,
  normalizeDeltaVolObvBreakoutParams,
  type DeltaVolObvBreakoutIndicators,
  type DeltaVolObvBreakoutParams,
} from './vol-obv-breakout';
import {
  DELTA_VOL_VWAP_EXPANSION_RULE_ID,
  DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID,
  DELTA_VOL_VWAP_EXPANSION_VERSION,
  createDeltaVolVwapExpansionIncrementalEvaluator,
  evaluateDeltaVolVwapExpansionStrategy,
  normalizeDeltaVolVwapExpansionParams,
  type DeltaVolVwapExpansionIndicators,
  type DeltaVolVwapExpansionParams,
} from './vol-vwap-expansion';
import {
  DELTA_BB_RSI_SNAPBACK_RULE_ID,
  DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID,
  DELTA_BB_RSI_SNAPBACK_VERSION,
  createDeltaBbRsiSnapbackIncrementalEvaluator,
  evaluateDeltaBbRsiSnapback,
  normalizeDeltaBbRsiSnapbackParams,
  type DeltaBbRsiSnapbackIndicators,
  type DeltaBbRsiSnapbackParams,
} from './bb-rsi-snapback';
import {
  DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
  DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID,
  DELTA_BB_SQUEEZE_QUICK_TP_VERSION,
  createDeltaBbSqueezeQuickTpIncrementalEvaluator,
  evaluateDeltaBbSqueezeQuickTp,
  normalizeDeltaBbSqueezeQuickTpParams,
  type DeltaBbSqueezeQuickTpIndicators,
  type DeltaBbSqueezeQuickTpParams,
} from './bb-squeeze-quick-tp';
import {
  DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
  DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID,
  DELTA_DONCHIAN_ADX_BREAKOUT_VERSION,
  createDeltaDonchianAdxBreakoutIncrementalEvaluator,
  evaluateDeltaDonchianAdxBreakout,
  normalizeDeltaDonchianAdxBreakoutParams,
  type DeltaDonchianAdxBreakoutIndicators,
  type DeltaDonchianAdxBreakoutParams,
} from './donchian-adx-breakout';
import {
  DELTA_EMA_PULLBACK_SCALP_RULE_ID,
  DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID,
  DELTA_EMA_PULLBACK_SCALP_VERSION,
  createDeltaEmaPullbackScalpIncrementalEvaluator,
  evaluateDeltaEmaPullbackScalp,
  normalizeDeltaEmaPullbackScalpParams,
  type DeltaEmaPullbackScalpIndicators,
  type DeltaEmaPullbackScalpParams,
} from './ema-pullback-scalp';
import {
  DELTA_EMA_SWING_4H_RULE_ID,
  DELTA_EMA_SWING_4H_TEMPLATE_ID,
  DELTA_EMA_SWING_4H_VERSION,
  createDeltaEmaSwing4hIncrementalEvaluator,
  evaluateDeltaEmaSwing4h,
  normalizeDeltaEmaSwing4hParams,
  type DeltaEmaSwing4hIndicators,
  type DeltaEmaSwing4hParams,
} from './ema-swing-4h';
import {
  DELTA_KELTNER_MOMENTUM_RULE_ID,
  DELTA_KELTNER_MOMENTUM_TEMPLATE_ID,
  DELTA_KELTNER_MOMENTUM_VERSION,
  createDeltaKeltnerMomentumIncrementalEvaluator,
  evaluateDeltaKeltnerMomentum,
  normalizeDeltaKeltnerMomentumParams,
  type DeltaKeltnerMomentumIndicators,
  type DeltaKeltnerMomentumParams,
} from './keltner-momentum';
import {
  DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
  DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID,
  DELTA_SUPERTREND_EMA_PULLBACK_VERSION,
  createDeltaSupertrendEmaPullbackIncrementalEvaluator,
  evaluateDeltaSupertrendEmaPullback,
  normalizeDeltaSupertrendEmaPullbackParams,
  type DeltaSupertrendEmaPullbackIndicators,
  type DeltaSupertrendEmaPullbackParams,
} from './supertrend-ema-pullback';
import {
  DELTA_VWAP_ST_BURST_RULE_ID,
  DELTA_VWAP_ST_BURST_TEMPLATE_ID,
  DELTA_VWAP_ST_BURST_VERSION,
  createDeltaVwapStBurstIncrementalEvaluator,
  evaluateDeltaVwapStBurst,
  normalizeDeltaVwapStBurstParams,
  type DeltaVwapStBurstIndicators,
  type DeltaVwapStBurstParams,
} from './vwap-st-burst';
import type { ValidatedClosed4hMacroSource } from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaOfflineTemplateId,
  DeltaSignalEvent,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
  DeltaStrategyRuleId,
  DeltaStrategyTemplateId,
  DeltaStrategyVersion,
} from './types';

export * from './types';
export * from './parameter-contracts';
export * from './signal-helpers';
export * from './liquidity-sweep-sfp';
export * from './liquidity-sweep-mss';
export * from './vol-climax-reversal';
export * from './bb-squeeze-adx';
export * from './ema-cross';
export * from './delta-supertrend';
export * from './rsi-reversal';
export * from './bollinger-breakout';
export * from './macd-cross';
export * from './ema-macd-pullback';
export * from './session-orb-breakout';
export * from './bb-squeeze-quick-tp';
export * from './supertrend-ema-pullback';
export * from './donchian-adx-breakout';
export * from './ema-swing-4h';
export * from './keltner-momentum';
export * from './ema-pullback-scalp';
export * from './bb-rsi-snapback';
export * from './vwap-st-burst';
export * from './scalp-vwap-ema';
export * from './scalp-rsi4-bb';
export * from './scalp-vol-burst';
export * from './scalp-ema-ribbon';
export * from './meme-liq-snapback';
export * from './meme-pump-ignition';
export * from './alt-ema-wave';
export * from './vol-obv-breakout';
export * from './vol-vwap-expansion';
export * from './vol-dryup-breakout';
export * from './delta-builtins';

export interface DeltaV2ExecutionPolicyContract {
  readonly holdSignalOnZeroRequired: true;
  readonly compatibleWithExposureFlatExit: false;
  readonly publicRuntimeAuthorized: false;
  readonly neutralSignalSemantics: 'NO_ENTRY_EVENT_NOT_EXIT';
}

export const DELTA_V2_OFFLINE_EXECUTION_POLICY: DeltaV2ExecutionPolicyContract = deepCopyFreeze({
  holdSignalOnZeroRequired: true,
  compatibleWithExposureFlatExit: false,
  publicRuntimeAuthorized: false,
  neutralSignalSemantics: 'NO_ENTRY_EVENT_NOT_EXIT',
});

export function assertDeltaV2ExecutionPolicy(
  policy: Readonly<{
    holdSignalOnZero?: boolean;
    exitOnFlatTargetExposure?: boolean;
    publicRuntime?: boolean;
  }>,
): void {
  if (policy.holdSignalOnZero !== true) {
    throw new Error('DELTA_EXECUTION_POLICY_INCOMPATIBLE: Delta v2 requires holdSignalOnZero=true (signal=0 means NO_ENTRY_EVENT, never flat exit)');
  }
  if (policy.exitOnFlatTargetExposure === true) {
    throw new Error('DELTA_EXECUTION_POLICY_INCOMPATIBLE: Delta v2 signal=0 cannot drive exposure flat-exit semantics');
  }
  if (policy.publicRuntime === true) {
    throw new Error('DELTA_EXECUTION_POLICY_INCOMPATIBLE: Phase 3/3R Delta v2 evaluators are offline-only and not authorized for public runtime execution');
  }
}

export interface DeltaKernelContext {
  readonly bars4h?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource;
}

interface DeltaEvaluationSnapshotWithContext extends StrategyEvaluationSnapshot {
  readonly deltaContext?: DeltaKernelContext;
}

type DeltaV2Parameters<T extends Readonly<Record<string, unknown>>> = Readonly<T> & {
  readonly timeframeMinutes: number;
};

type DeltaAllOfflineRuleId =
  | DeltaStrategyRuleId
  | DeltaPhase4aRuleId
  | DeltaPhase4bRuleId
  | DeltaPhase5CustomRuleId
  | DeltaBuiltinStrategyId;

interface DeltaRuleSpec<TParams extends Readonly<Record<string, unknown>>> {
  readonly definitionId: string;
  readonly templateId: DeltaOfflineTemplateId;
  readonly ruleId: DeltaAllOfflineRuleId;
  readonly version: DeltaStrategyVersion;
  readonly executionPolicy: DeltaV2ExecutionPolicyContract;
  readonly normalizeRuleParams: (raw: unknown) => TParams;
  readonly createIncremental: (
    raw: unknown,
    tfMin: number,
    options?: DeltaIncrementalEvaluatorOptions,
  ) => DeltaIncrementalEvaluator<TParams, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>;
}

const DELTA_RULE_SPECS: Readonly<Record<DeltaStrategyTemplateId, DeltaRuleSpec<Record<string, unknown>>>> = {
  [DELTA_SFP_TEMPLATE_ID]: {
    definitionId: 'LIQUIDITY_SWEEP_SFP_DELTA_V2',
    templateId: DELTA_SFP_TEMPLATE_ID,
    ruleId: DELTA_SFP_RULE_ID,
    version: DELTA_SFP_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaSfpParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaSfpIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>>,
  },
  [DELTA_MSS_TEMPLATE_ID]: {
    definitionId: 'LIQUIDITY_SWEEP_MSS_DELTA_V2',
    templateId: DELTA_MSS_TEMPLATE_ID,
    ruleId: DELTA_MSS_RULE_ID,
    version: DELTA_MSS_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaMssParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaMssIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>>,
  },
  [DELTA_VOL_CLIMAX_TEMPLATE_ID]: {
    definitionId: 'VOL_CLIMAX_REVERSAL_DELTA_V2',
    templateId: DELTA_VOL_CLIMAX_TEMPLATE_ID,
    ruleId: DELTA_VOL_CLIMAX_RULE_ID,
    version: DELTA_VOL_CLIMAX_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaVolClimaxParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaVolClimaxIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>>,
  },
  [DELTA_BB_SQUEEZE_TEMPLATE_ID]: {
    definitionId: 'BB_SQUEEZE_ADX_DELTA_V2',
    templateId: DELTA_BB_SQUEEZE_TEMPLATE_ID,
    ruleId: DELTA_BB_SQUEEZE_RULE_ID,
    version: DELTA_BB_SQUEEZE_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaBbSqueezeParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaBbSqueezeIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>>,
  },
};

const DELTA_PHASE4A_RULE_SPECS: Readonly<
  Record<DeltaPhase4aRuleId, DeltaRuleSpec<Record<string, unknown>>>
> = {
  [DELTA_EMA_CROSS_TEMPLATE_ID]: {
    definitionId: 'EMA_CROSS',
    templateId: DELTA_EMA_CROSS_TEMPLATE_ID,
    ruleId: DELTA_EMA_CROSS_RULE_ID,
    version: DELTA_EMA_CROSS_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaEmaCrossParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaEmaCrossIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_SUPERTREND_TEMPLATE_ID]: {
    definitionId: 'DELTA_SUPERTREND',
    templateId: DELTA_SUPERTREND_TEMPLATE_ID,
    ruleId: DELTA_SUPERTREND_RULE_ID,
    version: DELTA_SUPERTREND_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaSupertrendParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaSupertrendIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_RSI_REVERSAL_TEMPLATE_ID]: {
    definitionId: 'RSI_REVERSAL',
    templateId: DELTA_RSI_REVERSAL_TEMPLATE_ID,
    ruleId: DELTA_RSI_REVERSAL_RULE_ID,
    version: DELTA_RSI_REVERSAL_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaRsiReversalParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaRsiReversalIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID]: {
    definitionId: 'BOLLINGER_BREAKOUT',
    templateId: DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID,
    ruleId: DELTA_BOLLINGER_BREAKOUT_RULE_ID,
    version: DELTA_BOLLINGER_BREAKOUT_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaBollingerBreakoutParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaBollingerBreakoutIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_MACD_CROSS_TEMPLATE_ID]: {
    definitionId: 'MACD_CROSS',
    templateId: DELTA_MACD_CROSS_TEMPLATE_ID,
    ruleId: DELTA_MACD_CROSS_RULE_ID,
    version: DELTA_MACD_CROSS_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaMacdCrossParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaMacdCrossIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID]: {
    definitionId: 'EMA_MACD_PULLBACK',
    templateId: DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID,
    ruleId: DELTA_EMA_MACD_PULLBACK_RULE_ID,
    version: DELTA_EMA_MACD_PULLBACK_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaEmaMacdPullbackParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaEmaMacdPullbackIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_SESSION_ORB_TEMPLATE_ID]: {
    definitionId: 'SESSION_ORB_BREAKOUT',
    templateId: DELTA_SESSION_ORB_TEMPLATE_ID,
    ruleId: DELTA_SESSION_ORB_RULE_ID,
    version: DELTA_SESSION_ORB_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaSessionOrbParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaSessionOrbBreakoutIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
};

const DELTA_PHASE4B_RULE_SPECS: Readonly<
  Record<DeltaPhase4bRuleId, DeltaRuleSpec<Record<string, unknown>>>
> = {
  [DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID]: {
    definitionId: 'BB_SQUEEZE_QUICK_TP',
    templateId: DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID,
    ruleId: DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
    version: DELTA_BB_SQUEEZE_QUICK_TP_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaBbSqueezeQuickTpParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaBbSqueezeQuickTpIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID]: {
    definitionId: 'SUPERTREND_EMA_PULLBACK',
    templateId: DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID,
    ruleId: DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
    version: DELTA_SUPERTREND_EMA_PULLBACK_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaSupertrendEmaPullbackParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaSupertrendEmaPullbackIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID]: {
    definitionId: 'DONCHIAN_ADX_BREAKOUT',
    templateId: DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID,
    ruleId: DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
    version: DELTA_DONCHIAN_ADX_BREAKOUT_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaDonchianAdxBreakoutParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaDonchianAdxBreakoutIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_EMA_SWING_4H_TEMPLATE_ID]: {
    definitionId: 'EMA_SWING_4H',
    templateId: DELTA_EMA_SWING_4H_TEMPLATE_ID,
    ruleId: DELTA_EMA_SWING_4H_RULE_ID,
    version: DELTA_EMA_SWING_4H_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaEmaSwing4hParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaEmaSwing4hIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_KELTNER_MOMENTUM_TEMPLATE_ID]: {
    definitionId: 'KELTNER_MOMENTUM',
    templateId: DELTA_KELTNER_MOMENTUM_TEMPLATE_ID,
    ruleId: DELTA_KELTNER_MOMENTUM_RULE_ID,
    version: DELTA_KELTNER_MOMENTUM_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaKeltnerMomentumParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaKeltnerMomentumIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID]: {
    definitionId: 'EMA_PULLBACK_SCALP',
    templateId: DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID,
    ruleId: DELTA_EMA_PULLBACK_SCALP_RULE_ID,
    version: DELTA_EMA_PULLBACK_SCALP_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaEmaPullbackScalpParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaEmaPullbackScalpIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID]: {
    definitionId: 'BB_RSI_SNAPBACK',
    templateId: DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID,
    ruleId: DELTA_BB_RSI_SNAPBACK_RULE_ID,
    version: DELTA_BB_RSI_SNAPBACK_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaBbRsiSnapbackParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaBbRsiSnapbackIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
  [DELTA_VWAP_ST_BURST_TEMPLATE_ID]: {
    definitionId: 'VWAP_ST_BURST',
    templateId: DELTA_VWAP_ST_BURST_TEMPLATE_ID,
    ruleId: DELTA_VWAP_ST_BURST_RULE_ID,
    version: DELTA_VWAP_ST_BURST_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: normalizeDeltaVwapStBurstParams as (raw: unknown) => Record<string, unknown>,
    createIncremental: createDeltaVwapStBurstIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  },
};

function makePhase5CustomRuleSpec(
  definitionId: string,
  ruleId: DeltaPhase5CustomRuleId,
  version: DeltaStrategyVersion,
  normalizeRuleParams: (raw: unknown) => Record<string, unknown>,
  createIncremental: (
    raw: unknown,
    tfMin: number,
    options?: DeltaIncrementalEvaluatorOptions,
  ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
): DeltaRuleSpec<Record<string, unknown>> {
  return {
    definitionId,
    templateId: ruleId,
    ruleId,
    version,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams,
    createIncremental,
  };
}

const DELTA_PHASE5_CUSTOM_RULE_SPECS: Readonly<
  Record<DeltaPhase5CustomRuleId, DeltaRuleSpec<Record<string, unknown>>>
> = {
  [DELTA_SCALP_VWAP_EMA_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'SCALP_VWAP_EMA',
    DELTA_SCALP_VWAP_EMA_RULE_ID,
    DELTA_SCALP_VWAP_EMA_VERSION,
    normalizeDeltaScalpVwapEmaParams as (raw: unknown) => Record<string, unknown>,
    createDeltaScalpVwapEmaIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_SCALP_RSI4_BB_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'SCALP_RSI4_BB',
    DELTA_SCALP_RSI4_BB_RULE_ID,
    DELTA_SCALP_RSI4_BB_VERSION,
    normalizeDeltaScalpRsi4BbParams as (raw: unknown) => Record<string, unknown>,
    createDeltaScalpRsi4BbIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_SCALP_VOL_BURST_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'SCALP_VOL_BURST',
    DELTA_SCALP_VOL_BURST_RULE_ID,
    DELTA_SCALP_VOL_BURST_VERSION,
    normalizeDeltaScalpVolBurstParams as (raw: unknown) => Record<string, unknown>,
    createDeltaScalpVolBurstIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'SCALP_EMA_RIBBON',
    DELTA_SCALP_EMA_RIBBON_RULE_ID,
    DELTA_SCALP_EMA_RIBBON_VERSION,
    normalizeDeltaScalpEmaRibbonParams as (raw: unknown) => Record<string, unknown>,
    createDeltaScalpEmaRibbonIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'MEME_LIQ_SNAPBACK',
    DELTA_MEME_LIQ_SNAPBACK_RULE_ID,
    DELTA_MEME_LIQ_SNAPBACK_VERSION,
    normalizeDeltaMemeLiqSnapbackParams as (raw: unknown) => Record<string, unknown>,
    createDeltaMemeLiqSnapbackIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'MEME_PUMP_IGNITION',
    DELTA_MEME_PUMP_IGNITION_RULE_ID,
    DELTA_MEME_PUMP_IGNITION_VERSION,
    normalizeDeltaMemePumpIgnitionParams as (raw: unknown) => Record<string, unknown>,
    createDeltaMemePumpIgnitionIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_ALT_EMA_WAVE_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'ALT_EMA_WAVE',
    DELTA_ALT_EMA_WAVE_RULE_ID,
    DELTA_ALT_EMA_WAVE_VERSION,
    normalizeDeltaAltEmaWaveParams as (raw: unknown) => Record<string, unknown>,
    createDeltaAltEmaWaveIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'VOL_OBV_BREAKOUT',
    DELTA_VOL_OBV_BREAKOUT_RULE_ID,
    DELTA_VOL_OBV_BREAKOUT_VERSION,
    normalizeDeltaVolObvBreakoutParams as (raw: unknown) => Record<string, unknown>,
    createDeltaVolObvBreakoutIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'VOL_VWAP_EXPANSION',
    DELTA_VOL_VWAP_EXPANSION_RULE_ID,
    DELTA_VOL_VWAP_EXPANSION_VERSION,
    normalizeDeltaVolVwapExpansionParams as (raw: unknown) => Record<string, unknown>,
    createDeltaVolVwapExpansionIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
  [DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID]: makePhase5CustomRuleSpec(
    'VOL_DRYUP_BREAKOUT',
    DELTA_VOL_DRYUP_BREAKOUT_RULE_ID,
    DELTA_VOL_DRYUP_BREAKOUT_VERSION,
    normalizeDeltaVolDryupBreakoutParams as (raw: unknown) => Record<string, unknown>,
    createDeltaVolDryupBreakoutIncrementalEvaluator as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  ),
};

function makeBuiltinRuleSpec(
  builtinId: DeltaBuiltinStrategyId,
): DeltaRuleSpec<Record<string, unknown>> {
  return {
    definitionId: builtinId.toUpperCase(),
    templateId: builtinId,
    ruleId: builtinId,
    version: DELTA_BUILTIN_VERSION,
    executionPolicy: DELTA_V2_OFFLINE_EXECUTION_POLICY,
    normalizeRuleParams: (raw: unknown) => normalizeDeltaBuiltinParams(builtinId, raw) as Record<string, unknown>,
    createIncremental: ((raw: unknown, tfMin: number, options?: DeltaIncrementalEvaluatorOptions) =>
      createDeltaBuiltinIncrementalEvaluator(
        builtinId,
        raw,
        tfMin,
        options,
      )) as (
      raw: unknown,
      tfMin: number,
      options?: DeltaIncrementalEvaluatorOptions,
    ) => DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>,
  };
}

const DELTA_BUILTIN_RULE_SPECS: Readonly<
  Record<DeltaBuiltinStrategyId, DeltaRuleSpec<Record<string, unknown>>>
> = {
  supertrend_ema_rsi: makeBuiltinRuleSpec('supertrend_ema_rsi'),
  bollinger_volume_breakout: makeBuiltinRuleSpec('bollinger_volume_breakout'),
  vwap_ema_pullback: makeBuiltinRuleSpec('vwap_ema_pullback'),
  donchian_atr_breakout: makeBuiltinRuleSpec('donchian_atr_breakout'),
  ema_macd_trend: makeBuiltinRuleSpec('ema_macd_trend'),
  keltner_squeeze_momentum: makeBuiltinRuleSpec('keltner_squeeze_momentum'),
  supertrend_donchian_trend: makeBuiltinRuleSpec('supertrend_donchian_trend'),
};

function normalizeDeltaKernelParameters<T extends Readonly<Record<string, unknown>>>(
  normalizeRuleParams: (raw: unknown) => T,
  raw: unknown,
): DeltaV2Parameters<T> {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    throw strategyParameterError('Delta strategy parameters must be a plain object');
  }
  const record = (raw ?? {}) as Record<string, unknown>;
  const { timeframeMinutes: rawTf, ...rest } = record;
  const tfMin = rawTf === undefined ? 15 : strategyTimeframe(rawTf, 'timeframeMinutes');
  assertSupportedDeltaTimeframe(tfMin);
  const ruleNormalized = normalizeRuleParams(rest);
  // Canonical JSON parameter hashing permits safe integers, booleans, or canonical fixed-point decimal strings.
  const canonicalRuleParams = Object.fromEntries(
    Object.entries(ruleNormalized).map(([k, v]) => [
      k,
      typeof v === 'number' && !Number.isSafeInteger(v)
        ? normalizeCanonicalDecimalString(new StrategyCalcDecimal(v).toFixed())
        : v,
    ]),
  );
  return deepCopyFreeze({ ...canonicalRuleParams, timeframeMinutes: tfMin }) as DeltaV2Parameters<T>;
}

class DeltaV2StrategyKernel<T extends Readonly<Record<string, unknown>>> extends BaseStrategyKernel {
  readonly #evaluator: DeltaIncrementalEvaluator<
    T,
    DeltaOfflineTemplateId,
    DeltaAllOfflineRuleId,
    DeltaStrategyVersion
  >;
  public readonly executionPolicy: DeltaV2ExecutionPolicyContract = DELTA_V2_OFFLINE_EXECUTION_POLICY;
  #lastEvent: DeltaSignalEvent | null = null;

  public constructor(
    spec: DeltaRuleSpec<T>,
    parameters: DeltaV2Parameters<T>,
    pair: string,
    indicatorBootstrapIdentity: readonly StrategyIndicatorBootstrapIdentityEntry[],
  ) {
    super({
      pair,
      strategyId: spec.definitionId,
      strategyVersion: spec.version,
      normalizedParameters: parameters,
      triggerTimeframeMinutes: parameters.timeframeMinutes,
      indicatorBootstrapIdentity,
      indicatorRequirements: [],
    });
    this.#evaluator = spec.createIncremental(
      Object.fromEntries(Object.entries(parameters).filter(([k]) => k !== 'timeframeMinutes')),
      parameters.timeframeMinutes,
    );
  }

  public getLastEvent(): DeltaSignalEvent | null {
    return this.#lastEvent;
  }

  protected evaluateValidated(snapshot: DeltaEvaluationSnapshotWithContext): StrategyOutcome {
    const raw = snapshot.triggerClosedCandle;
    const candle: DeltaCandle = {
      openTimeMs: raw.openTimeMs,
      closeTimeMs: raw.closeTimeExclusiveMs,
      open: Number(raw.open),
      high: Number(raw.high),
      low: Number(raw.low),
      close: Number(raw.close),
      volume: Number(raw.volume),
    };
    const res = this.#evaluator.pushCandle(candle, snapshot.deltaContext?.bars4h);
    const event: DeltaSignalEvent = deepCopyFreeze({
      openTimeMs: res.openTimeMs,
      closeTimeMs: res.closeTimeMs,
      rawSignal: res.signal,
      entryEvent: res.entryEvent,
      exitEvent: res.exitEvent,
      requestsPositionExit: res.requestsPositionExit,
      ...(res.exitSignal !== undefined ? { exitSignal: res.exitSignal } : {}),
      rawCondLong: res.rawCondLong,
      rawCondShort: res.rawCondShort,
      condLong: res.condLong,
      condShort: res.condShort,
    });
    this.#lastEvent = event;
    if (res.signal === 0) {
      return {
        status: 'WARMING',
        targetExposure: null,
        reasonCodes: ['DELTA_NO_ENTRY_EVENT_NOT_FLAT_EXIT'],
      };
    }
    return {
      status: 'READY',
      targetExposure: res.signal === 1 ? 'LONG' : 'SHORT',
      reasonCodes: [`${this.strategyId}_${res.entryEvent}`],
    };
  }
}

function buildDeltaStrategyDefinition<T extends Readonly<Record<string, unknown>>>(
  spec: DeltaRuleSpec<T>,
): StrategyDefinition<DeltaV2Parameters<T>> {
  return Object.freeze({
    strategyId: spec.definitionId,
    strategyVersion: spec.version,
    normalizeParameters: (raw: unknown) => normalizeDeltaKernelParameters(spec.normalizeRuleParams, raw),
    describeConstruction: (raw: unknown) => {
      const normalized = normalizeDeltaKernelParameters(spec.normalizeRuleParams, raw);
      return deepCopyFreeze({
        normalizedParameters: normalized,
        triggerTimeframeMinutes: normalized.timeframeMinutes,
        indicatorRequirements: [],
      });
    },
    createKernel: (config: {
      pair: string;
      parameters: unknown;
      indicatorBootstrapIdentity: readonly StrategyIndicatorBootstrapIdentityEntry[];
    }) =>
      new DeltaV2StrategyKernel(
        spec,
        normalizeDeltaKernelParameters(spec.normalizeRuleParams, config.parameters),
        config.pair,
        config.indicatorBootstrapIdentity,
      ),
  });
}

/**
 * Isolated offline/research versioned definitions for the four Phase 3/3R Delta v2 strategies.
 * Intentionally NOT merged into `PHASE10_STRATEGY_DEFINITIONS` or `RESEARCH_STRATEGY_DEFINITIONS`.
 */
export const DELTA_V2_STRATEGY_DEFINITIONS = Object.freeze({
  [DELTA_SFP_TEMPLATE_ID]: buildDeltaStrategyDefinition(DELTA_RULE_SPECS[DELTA_SFP_TEMPLATE_ID]) as StrategyDefinition<
    DeltaV2Parameters<DeltaSfpParams>
  >,
  [DELTA_MSS_TEMPLATE_ID]: buildDeltaStrategyDefinition(DELTA_RULE_SPECS[DELTA_MSS_TEMPLATE_ID]) as StrategyDefinition<
    DeltaV2Parameters<DeltaMssParams>
  >,
  [DELTA_VOL_CLIMAX_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_RULE_SPECS[DELTA_VOL_CLIMAX_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaVolClimaxParams>>,
  [DELTA_BB_SQUEEZE_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_RULE_SPECS[DELTA_BB_SQUEEZE_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBbSqueezeParams>>,
});

export type DeltaFourStrategyEvalResult =
  | DeltaStrategyEvaluationResult<DeltaSfpParams, DeltaSfpIndicators>
  | DeltaStrategyEvaluationResult<DeltaMssParams, DeltaMssIndicators>
  | DeltaStrategyEvaluationResult<DeltaVolClimaxParams, DeltaVolClimaxIndicators>
  | DeltaStrategyEvaluationResult<DeltaBbSqueezeParams, DeltaBbSqueezeIndicators>;

/**
 * Approved offline batch evaluation entrypoint for the four Phase 3/3R Delta v2 strategies.
 */
export function evaluateDeltaV2Strategy(
  templateOrRuleId: DeltaStrategyTemplateId | DeltaStrategyRuleId,
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaFourStrategyEvalResult {
  switch (templateOrRuleId) {
    case DELTA_SFP_TEMPLATE_ID:
    case DELTA_SFP_RULE_ID:
      return evaluateDeltaSfp(candles, rawParams, options);
    case DELTA_MSS_TEMPLATE_ID:
    case DELTA_MSS_RULE_ID:
      return evaluateDeltaMss(candles, rawParams, options);
    case DELTA_VOL_CLIMAX_TEMPLATE_ID:
    case DELTA_VOL_CLIMAX_RULE_ID:
      return evaluateDeltaVolClimax(candles, rawParams, options);
    case DELTA_BB_SQUEEZE_TEMPLATE_ID:
    case DELTA_BB_SQUEEZE_RULE_ID:
      return evaluateDeltaBbSqueeze(candles, rawParams, options);
  }
}

/**
 * Approved offline incremental evaluation factory for the four Phase 3/3R Delta v2 strategies.
 */
export function createDeltaV2IncrementalEvaluator(
  templateOrRuleId: DeltaStrategyTemplateId | DeltaStrategyRuleId,
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<Record<string, unknown>> {
  switch (templateOrRuleId) {
    case DELTA_SFP_TEMPLATE_ID:
    case DELTA_SFP_RULE_ID:
      return createDeltaSfpIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>
      >;
    case DELTA_MSS_TEMPLATE_ID:
    case DELTA_MSS_RULE_ID:
      return createDeltaMssIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>
      >;
    case DELTA_VOL_CLIMAX_TEMPLATE_ID:
    case DELTA_VOL_CLIMAX_RULE_ID:
      return createDeltaVolClimaxIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>
      >;
    case DELTA_BB_SQUEEZE_TEMPLATE_ID:
    case DELTA_BB_SQUEEZE_RULE_ID:
      return createDeltaBbSqueezeIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>
      >;
  }
}

/**
 * Isolated offline/research definitions for the seven Phase 4A Delta strategies.
 * Intentionally NOT merged into `PHASE10_STRATEGY_DEFINITIONS` or `RESEARCH_STRATEGY_DEFINITIONS`.
 */
export const DELTA_PHASE4A_STRATEGY_DEFINITIONS = Object.freeze({
  [DELTA_EMA_CROSS_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4A_RULE_SPECS[DELTA_EMA_CROSS_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaEmaCrossParams>>,
  [DELTA_SUPERTREND_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4A_RULE_SPECS[DELTA_SUPERTREND_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaSupertrendParams>>,
  [DELTA_RSI_REVERSAL_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4A_RULE_SPECS[DELTA_RSI_REVERSAL_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaRsiReversalParams>>,
  [DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4A_RULE_SPECS[DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBollingerBreakoutParams>>,
  [DELTA_MACD_CROSS_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4A_RULE_SPECS[DELTA_MACD_CROSS_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaMacdCrossParams>>,
  [DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4A_RULE_SPECS[DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaEmaMacdPullbackParams>>,
  [DELTA_SESSION_ORB_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4A_RULE_SPECS[DELTA_SESSION_ORB_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaSessionOrbParams>>,
});

export const DELTA_PHASE4B_STRATEGY_DEFINITIONS = Object.freeze({
  [DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBbSqueezeQuickTpParams>>,
  [DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaSupertrendEmaPullbackParams>>,
  [DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaDonchianAdxBreakoutParams>>,
  [DELTA_EMA_SWING_4H_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_EMA_SWING_4H_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaEmaSwing4hParams>>,
  [DELTA_KELTNER_MOMENTUM_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_KELTNER_MOMENTUM_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaKeltnerMomentumParams>>,
  [DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaEmaPullbackScalpParams>>,
  [DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBbRsiSnapbackParams>>,
  [DELTA_VWAP_ST_BURST_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE4B_RULE_SPECS[DELTA_VWAP_ST_BURST_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaVwapStBurstParams>>,
});

export const DELTA_PHASE5_CUSTOM_STRATEGY_DEFINITIONS = Object.freeze({
  [DELTA_SCALP_VWAP_EMA_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_SCALP_VWAP_EMA_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaScalpVwapEmaParams>>,
  [DELTA_SCALP_RSI4_BB_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_SCALP_RSI4_BB_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaScalpRsi4BbParams>>,
  [DELTA_SCALP_VOL_BURST_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_SCALP_VOL_BURST_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaScalpVolBurstParams>>,
  [DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaScalpEmaRibbonParams>>,
  [DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaMemeLiqSnapbackParams>>,
  [DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaMemePumpIgnitionParams>>,
  [DELTA_ALT_EMA_WAVE_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_ALT_EMA_WAVE_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaAltEmaWaveParams>>,
  [DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaVolObvBreakoutParams>>,
  [DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaVolVwapExpansionParams>>,
  [DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID]: buildDeltaStrategyDefinition(
    DELTA_PHASE5_CUSTOM_RULE_SPECS[DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID],
  ) as StrategyDefinition<DeltaV2Parameters<DeltaVolDryupBreakoutParams>>,
});

export const DELTA_BUILTIN_STRATEGY_DEFINITIONS = Object.freeze({
  supertrend_ema_rsi: buildDeltaStrategyDefinition(
    DELTA_BUILTIN_RULE_SPECS.supertrend_ema_rsi,
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBuiltinStrategyParams>>,
  bollinger_volume_breakout: buildDeltaStrategyDefinition(
    DELTA_BUILTIN_RULE_SPECS.bollinger_volume_breakout,
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBuiltinStrategyParams>>,
  vwap_ema_pullback: buildDeltaStrategyDefinition(
    DELTA_BUILTIN_RULE_SPECS.vwap_ema_pullback,
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBuiltinStrategyParams>>,
  donchian_atr_breakout: buildDeltaStrategyDefinition(
    DELTA_BUILTIN_RULE_SPECS.donchian_atr_breakout,
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBuiltinStrategyParams>>,
  ema_macd_trend: buildDeltaStrategyDefinition(
    DELTA_BUILTIN_RULE_SPECS.ema_macd_trend,
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBuiltinStrategyParams>>,
  keltner_squeeze_momentum: buildDeltaStrategyDefinition(
    DELTA_BUILTIN_RULE_SPECS.keltner_squeeze_momentum,
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBuiltinStrategyParams>>,
  supertrend_donchian_trend: buildDeltaStrategyDefinition(
    DELTA_BUILTIN_RULE_SPECS.supertrend_donchian_trend,
  ) as StrategyDefinition<DeltaV2Parameters<DeltaBuiltinStrategyParams>>,
});

export const DELTA_OFFLINE_STRATEGY_DEFINITIONS = Object.freeze({
  ...DELTA_V2_STRATEGY_DEFINITIONS,
  ...DELTA_PHASE4A_STRATEGY_DEFINITIONS,
  ...DELTA_PHASE4B_STRATEGY_DEFINITIONS,
  ...DELTA_PHASE5_CUSTOM_STRATEGY_DEFINITIONS,
  ...DELTA_BUILTIN_STRATEGY_DEFINITIONS,
});

export type DeltaPhase4aStrategyEvalResult =
  | DeltaStrategyEvaluationResult<
      DeltaEmaCrossParams,
      DeltaEmaCrossIndicators,
      typeof DELTA_EMA_CROSS_TEMPLATE_ID,
      typeof DELTA_EMA_CROSS_RULE_ID,
      typeof DELTA_EMA_CROSS_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaSupertrendParams,
      DeltaSupertrendIndicators,
      typeof DELTA_SUPERTREND_TEMPLATE_ID,
      typeof DELTA_SUPERTREND_RULE_ID,
      typeof DELTA_SUPERTREND_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaRsiReversalParams,
      DeltaRsiReversalIndicators,
      typeof DELTA_RSI_REVERSAL_TEMPLATE_ID,
      typeof DELTA_RSI_REVERSAL_RULE_ID,
      typeof DELTA_RSI_REVERSAL_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaBollingerBreakoutParams,
      DeltaBollingerBreakoutIndicators,
      typeof DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID,
      typeof DELTA_BOLLINGER_BREAKOUT_RULE_ID,
      typeof DELTA_BOLLINGER_BREAKOUT_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaMacdCrossParams,
      DeltaMacdCrossIndicators,
      typeof DELTA_MACD_CROSS_TEMPLATE_ID,
      typeof DELTA_MACD_CROSS_RULE_ID,
      typeof DELTA_MACD_CROSS_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaEmaMacdPullbackParams,
      DeltaEmaMacdPullbackIndicators,
      typeof DELTA_EMA_MACD_PULLBACK_TEMPLATE_ID,
      typeof DELTA_EMA_MACD_PULLBACK_RULE_ID,
      typeof DELTA_EMA_MACD_PULLBACK_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaSessionOrbParams,
      DeltaSessionOrbIndicators,
      typeof DELTA_SESSION_ORB_TEMPLATE_ID,
      typeof DELTA_SESSION_ORB_RULE_ID,
      typeof DELTA_SESSION_ORB_VERSION
    >;

export type DeltaPhase4bStrategyEvalResult =
  | DeltaStrategyEvaluationResult<
      DeltaBbSqueezeQuickTpParams,
      DeltaBbSqueezeQuickTpIndicators,
      typeof DELTA_BB_SQUEEZE_QUICK_TP_TEMPLATE_ID,
      typeof DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID,
      typeof DELTA_BB_SQUEEZE_QUICK_TP_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaSupertrendEmaPullbackParams,
      DeltaSupertrendEmaPullbackIndicators,
      typeof DELTA_SUPERTREND_EMA_PULLBACK_TEMPLATE_ID,
      typeof DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID,
      typeof DELTA_SUPERTREND_EMA_PULLBACK_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaDonchianAdxBreakoutParams,
      DeltaDonchianAdxBreakoutIndicators,
      typeof DELTA_DONCHIAN_ADX_BREAKOUT_TEMPLATE_ID,
      typeof DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID,
      typeof DELTA_DONCHIAN_ADX_BREAKOUT_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaEmaSwing4hParams,
      DeltaEmaSwing4hIndicators,
      typeof DELTA_EMA_SWING_4H_TEMPLATE_ID,
      typeof DELTA_EMA_SWING_4H_RULE_ID,
      typeof DELTA_EMA_SWING_4H_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaKeltnerMomentumParams,
      DeltaKeltnerMomentumIndicators,
      typeof DELTA_KELTNER_MOMENTUM_TEMPLATE_ID,
      typeof DELTA_KELTNER_MOMENTUM_RULE_ID,
      typeof DELTA_KELTNER_MOMENTUM_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaEmaPullbackScalpParams,
      DeltaEmaPullbackScalpIndicators,
      typeof DELTA_EMA_PULLBACK_SCALP_TEMPLATE_ID,
      typeof DELTA_EMA_PULLBACK_SCALP_RULE_ID,
      typeof DELTA_EMA_PULLBACK_SCALP_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaBbRsiSnapbackParams,
      DeltaBbRsiSnapbackIndicators,
      typeof DELTA_BB_RSI_SNAPBACK_TEMPLATE_ID,
      typeof DELTA_BB_RSI_SNAPBACK_RULE_ID,
      typeof DELTA_BB_RSI_SNAPBACK_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaVwapStBurstParams,
      DeltaVwapStBurstIndicators,
      typeof DELTA_VWAP_ST_BURST_TEMPLATE_ID,
      typeof DELTA_VWAP_ST_BURST_RULE_ID,
      typeof DELTA_VWAP_ST_BURST_VERSION
    >;

export type DeltaPhase5CustomStrategyEvalResult =
  | DeltaStrategyEvaluationResult<
      DeltaScalpVwapEmaParams,
      DeltaScalpVwapEmaIndicators,
      typeof DELTA_SCALP_VWAP_EMA_TEMPLATE_ID,
      typeof DELTA_SCALP_VWAP_EMA_RULE_ID,
      typeof DELTA_SCALP_VWAP_EMA_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaScalpRsi4BbParams,
      DeltaScalpRsi4BbIndicators,
      typeof DELTA_SCALP_RSI4_BB_TEMPLATE_ID,
      typeof DELTA_SCALP_RSI4_BB_RULE_ID,
      typeof DELTA_SCALP_RSI4_BB_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaScalpVolBurstParams,
      DeltaScalpVolBurstIndicators,
      typeof DELTA_SCALP_VOL_BURST_TEMPLATE_ID,
      typeof DELTA_SCALP_VOL_BURST_RULE_ID,
      typeof DELTA_SCALP_VOL_BURST_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaScalpEmaRibbonParams,
      DeltaScalpEmaRibbonIndicators,
      typeof DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID,
      typeof DELTA_SCALP_EMA_RIBBON_RULE_ID,
      typeof DELTA_SCALP_EMA_RIBBON_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaMemeLiqSnapbackParams,
      DeltaMemeLiqSnapbackIndicators,
      typeof DELTA_MEME_LIQ_SNAPBACK_TEMPLATE_ID,
      typeof DELTA_MEME_LIQ_SNAPBACK_RULE_ID,
      typeof DELTA_MEME_LIQ_SNAPBACK_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaMemePumpIgnitionParams,
      DeltaMemePumpIgnitionIndicators,
      typeof DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID,
      typeof DELTA_MEME_PUMP_IGNITION_RULE_ID,
      typeof DELTA_MEME_PUMP_IGNITION_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaAltEmaWaveParams,
      DeltaAltEmaWaveIndicators,
      typeof DELTA_ALT_EMA_WAVE_TEMPLATE_ID,
      typeof DELTA_ALT_EMA_WAVE_RULE_ID,
      typeof DELTA_ALT_EMA_WAVE_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaVolObvBreakoutParams,
      DeltaVolObvBreakoutIndicators,
      typeof DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID,
      typeof DELTA_VOL_OBV_BREAKOUT_RULE_ID,
      typeof DELTA_VOL_OBV_BREAKOUT_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaVolVwapExpansionParams,
      DeltaVolVwapExpansionIndicators,
      typeof DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID,
      typeof DELTA_VOL_VWAP_EXPANSION_RULE_ID,
      typeof DELTA_VOL_VWAP_EXPANSION_VERSION
    >
  | DeltaStrategyEvaluationResult<
      DeltaVolDryupBreakoutParams,
      DeltaVolDryupBreakoutIndicators,
      typeof DELTA_VOL_DRYUP_BREAKOUT_TEMPLATE_ID,
      typeof DELTA_VOL_DRYUP_BREAKOUT_RULE_ID,
      typeof DELTA_VOL_DRYUP_BREAKOUT_VERSION
    >;

export type DeltaBuiltinStrategyEvalResult = DeltaStrategyEvaluationResult<
  DeltaBuiltinStrategyParams,
  DeltaBuiltinIndicators,
  DeltaBuiltinStrategyId,
  DeltaBuiltinStrategyId,
  typeof DELTA_BUILTIN_VERSION
>;

export type DeltaOfflineStrategyEvalResult =
  | DeltaFourStrategyEvalResult
  | DeltaPhase4aStrategyEvalResult
  | DeltaPhase4bStrategyEvalResult
  | DeltaPhase5CustomStrategyEvalResult
  | DeltaBuiltinStrategyEvalResult;

/**
 * Approved offline batch evaluation entrypoint for the seven Phase 4A Delta strategies.
 */
export function evaluateDeltaPhase4aStrategy(
  ruleOrSourceId: DeltaPhase4aRuleId | 'supertrend',
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaPhase4aStrategyEvalResult {
  switch (ruleOrSourceId) {
    case DELTA_EMA_CROSS_RULE_ID:
      return evaluateDeltaEmaCross(candles, rawParams, options);
    case DELTA_SUPERTREND_RULE_ID:
    case 'supertrend':
      return evaluateDeltaSupertrendRule(candles, rawParams, options);
    case DELTA_RSI_REVERSAL_RULE_ID:
      return evaluateDeltaRsiReversal(candles, rawParams, options);
    case DELTA_BOLLINGER_BREAKOUT_RULE_ID:
      return evaluateDeltaBollingerBreakout(candles, rawParams, options);
    case DELTA_MACD_CROSS_RULE_ID:
      return evaluateDeltaMacdCross(candles, rawParams, options);
    case DELTA_EMA_MACD_PULLBACK_RULE_ID:
      return evaluateDeltaEmaMacdPullback(candles, rawParams, options);
    case DELTA_SESSION_ORB_RULE_ID:
      return evaluateDeltaSessionOrbBreakout(candles, rawParams, options);
  }
}

/**
 * Approved offline incremental evaluation factory for the seven Phase 4A Delta strategies.
 */
export function createDeltaPhase4aIncrementalEvaluator(
  ruleOrSourceId: DeltaPhase4aRuleId | 'supertrend',
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  Record<string, unknown>,
  DeltaPhase4aRuleId,
  DeltaPhase4aRuleId,
  '1.0.0'
> {
  switch (ruleOrSourceId) {
    case DELTA_EMA_CROSS_RULE_ID:
      return createDeltaEmaCrossIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase4aRuleId,
        DeltaPhase4aRuleId,
        '1.0.0'
      >;
    case DELTA_SUPERTREND_RULE_ID:
    case 'supertrend':
      return createDeltaSupertrendIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4aRuleId, DeltaPhase4aRuleId, '1.0.0'>;
    case DELTA_RSI_REVERSAL_RULE_ID:
      return createDeltaRsiReversalIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4aRuleId, DeltaPhase4aRuleId, '1.0.0'>;
    case DELTA_BOLLINGER_BREAKOUT_RULE_ID:
      return createDeltaBollingerBreakoutIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4aRuleId, DeltaPhase4aRuleId, '1.0.0'>;
    case DELTA_MACD_CROSS_RULE_ID:
      return createDeltaMacdCrossIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4aRuleId, DeltaPhase4aRuleId, '1.0.0'>;
    case DELTA_EMA_MACD_PULLBACK_RULE_ID:
      return createDeltaEmaMacdPullbackIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4aRuleId, DeltaPhase4aRuleId, '1.0.0'>;
    case DELTA_SESSION_ORB_RULE_ID:
      return createDeltaSessionOrbBreakoutIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4aRuleId, DeltaPhase4aRuleId, '1.0.0'>;
  }
}

/**
 * Approved offline batch evaluation entrypoint for the eight Phase 4B Delta strategies.
 */
export function evaluateDeltaPhase4bStrategy(
  ruleId: DeltaPhase4bRuleId,
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaPhase4bStrategyEvalResult {
  switch (ruleId) {
    case DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID:
      return evaluateDeltaBbSqueezeQuickTp(candles, rawParams, options);
    case DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID:
      return evaluateDeltaSupertrendEmaPullback(candles, rawParams, options);
    case DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID:
      return evaluateDeltaDonchianAdxBreakout(candles, rawParams, options);
    case DELTA_EMA_SWING_4H_RULE_ID:
      return evaluateDeltaEmaSwing4h(candles, rawParams, options);
    case DELTA_KELTNER_MOMENTUM_RULE_ID:
      return evaluateDeltaKeltnerMomentum(candles, rawParams, options);
    case DELTA_EMA_PULLBACK_SCALP_RULE_ID:
      return evaluateDeltaEmaPullbackScalp(candles, rawParams, options);
    case DELTA_BB_RSI_SNAPBACK_RULE_ID:
      return evaluateDeltaBbRsiSnapback(candles, rawParams, options);
    case DELTA_VWAP_ST_BURST_RULE_ID:
      return evaluateDeltaVwapStBurst(candles, rawParams, options);
  }
}

/**
 * Approved offline incremental evaluation factory for the eight Phase 4B Delta strategies.
 */
export function createDeltaPhase4bIncrementalEvaluator(
  ruleId: DeltaPhase4bRuleId,
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  Record<string, unknown>,
  DeltaPhase4bRuleId,
  DeltaPhase4bRuleId,
  '1.0.0'
> {
  switch (ruleId) {
    case DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID:
      return createDeltaBbSqueezeQuickTpIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
    case DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID:
      return createDeltaSupertrendEmaPullbackIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
    case DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID:
      return createDeltaDonchianAdxBreakoutIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
    case DELTA_EMA_SWING_4H_RULE_ID:
      return createDeltaEmaSwing4hIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
    case DELTA_KELTNER_MOMENTUM_RULE_ID:
      return createDeltaKeltnerMomentumIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
    case DELTA_EMA_PULLBACK_SCALP_RULE_ID:
      return createDeltaEmaPullbackScalpIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
    case DELTA_BB_RSI_SNAPBACK_RULE_ID:
      return createDeltaBbRsiSnapbackIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
    case DELTA_VWAP_ST_BURST_RULE_ID:
      return createDeltaVwapStBurstIncrementalEvaluator(
        rawParams,
        timeframeMinutes,
        options,
      ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaPhase4bRuleId, DeltaPhase4bRuleId, '1.0.0'>;
  }
}

/**
 * Approved offline batch evaluation entrypoint for the ten Phase 5 Delta custom strategies.
 */
export function evaluateDeltaPhase5CustomStrategy(
  ruleId: DeltaPhase5CustomRuleId,
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaPhase5CustomStrategyEvalResult {
  switch (ruleId) {
    case DELTA_SCALP_VWAP_EMA_RULE_ID:
      return evaluateDeltaScalpVwapEmaStrategy(candles, rawParams, options);
    case DELTA_SCALP_RSI4_BB_RULE_ID:
      return evaluateDeltaScalpRsi4BbStrategy(candles, rawParams, options);
    case DELTA_SCALP_VOL_BURST_RULE_ID:
      return evaluateDeltaScalpVolBurstStrategy(candles, rawParams, options);
    case DELTA_SCALP_EMA_RIBBON_RULE_ID:
      return evaluateDeltaScalpEmaRibbonStrategy(candles, rawParams, options);
    case DELTA_MEME_LIQ_SNAPBACK_RULE_ID:
      return evaluateDeltaMemeLiqSnapbackStrategy(candles, rawParams, options);
    case DELTA_MEME_PUMP_IGNITION_RULE_ID:
      return evaluateDeltaMemePumpIgnitionStrategy(candles, rawParams, options);
    case DELTA_ALT_EMA_WAVE_RULE_ID:
      return evaluateDeltaAltEmaWaveStrategy(candles, rawParams, options);
    case DELTA_VOL_OBV_BREAKOUT_RULE_ID:
      return evaluateDeltaVolObvBreakoutStrategy(candles, rawParams, options);
    case DELTA_VOL_VWAP_EXPANSION_RULE_ID:
      return evaluateDeltaVolVwapExpansionStrategy(candles, rawParams, options);
    case DELTA_VOL_DRYUP_BREAKOUT_RULE_ID:
      return evaluateDeltaVolDryupBreakoutStrategy(candles, rawParams, options);
  }
}

/**
 * Approved offline incremental evaluation factory for the ten Phase 5 Delta custom strategies.
 */
export function createDeltaPhase5CustomIncrementalEvaluator(
  ruleId: DeltaPhase5CustomRuleId,
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  Record<string, unknown>,
  DeltaPhase5CustomRuleId,
  DeltaPhase5CustomRuleId,
  '1.0.0'
> {
  switch (ruleId) {
    case DELTA_SCALP_VWAP_EMA_RULE_ID:
      return createDeltaScalpVwapEmaIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_SCALP_RSI4_BB_RULE_ID:
      return createDeltaScalpRsi4BbIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_SCALP_VOL_BURST_RULE_ID:
      return createDeltaScalpVolBurstIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_SCALP_EMA_RIBBON_RULE_ID:
      return createDeltaScalpEmaRibbonIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_MEME_LIQ_SNAPBACK_RULE_ID:
      return createDeltaMemeLiqSnapbackIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_MEME_PUMP_IGNITION_RULE_ID:
      return createDeltaMemePumpIgnitionIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_ALT_EMA_WAVE_RULE_ID:
      return createDeltaAltEmaWaveIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_VOL_OBV_BREAKOUT_RULE_ID:
      return createDeltaVolObvBreakoutIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_VOL_VWAP_EXPANSION_RULE_ID:
      return createDeltaVolVwapExpansionIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
    case DELTA_VOL_DRYUP_BREAKOUT_RULE_ID:
      return createDeltaVolDryupBreakoutIncrementalEvaluator(rawParams, timeframeMinutes, options) as DeltaIncrementalEvaluator<
        Record<string, unknown>,
        DeltaPhase5CustomRuleId,
        DeltaPhase5CustomRuleId,
        '1.0.0'
      >;
  }
}

function isDeltaBuiltinStrategyId(id: string): id is DeltaBuiltinStrategyId {
  return (DELTA_BUILTIN_STRATEGY_IDS as readonly string[]).includes(id);
}

export function evaluateDeltaOfflineStrategy(
  templateOrRuleId: DeltaOfflineTemplateId | DeltaStrategyRuleId | 'supertrend',
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaOfflineStrategyEvalResult {
  if (
    templateOrRuleId === DELTA_SFP_TEMPLATE_ID ||
    templateOrRuleId === DELTA_SFP_RULE_ID ||
    templateOrRuleId === DELTA_MSS_TEMPLATE_ID ||
    templateOrRuleId === DELTA_MSS_RULE_ID ||
    templateOrRuleId === DELTA_VOL_CLIMAX_TEMPLATE_ID ||
    templateOrRuleId === DELTA_VOL_CLIMAX_RULE_ID ||
    templateOrRuleId === DELTA_BB_SQUEEZE_TEMPLATE_ID ||
    templateOrRuleId === DELTA_BB_SQUEEZE_RULE_ID
  ) {
    return evaluateDeltaV2Strategy(templateOrRuleId, candles, rawParams, options);
  }
  if (
    templateOrRuleId === DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID ||
    templateOrRuleId === DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID ||
    templateOrRuleId === DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID ||
    templateOrRuleId === DELTA_EMA_SWING_4H_RULE_ID ||
    templateOrRuleId === DELTA_KELTNER_MOMENTUM_RULE_ID ||
    templateOrRuleId === DELTA_EMA_PULLBACK_SCALP_RULE_ID ||
    templateOrRuleId === DELTA_BB_RSI_SNAPBACK_RULE_ID ||
    templateOrRuleId === DELTA_VWAP_ST_BURST_RULE_ID
  ) {
    return evaluateDeltaPhase4bStrategy(templateOrRuleId, candles, rawParams, options);
  }
  if (
    templateOrRuleId === DELTA_SCALP_VWAP_EMA_RULE_ID ||
    templateOrRuleId === DELTA_SCALP_RSI4_BB_RULE_ID ||
    templateOrRuleId === DELTA_SCALP_VOL_BURST_RULE_ID ||
    templateOrRuleId === DELTA_SCALP_EMA_RIBBON_RULE_ID ||
    templateOrRuleId === DELTA_MEME_LIQ_SNAPBACK_RULE_ID ||
    templateOrRuleId === DELTA_MEME_PUMP_IGNITION_RULE_ID ||
    templateOrRuleId === DELTA_ALT_EMA_WAVE_RULE_ID ||
    templateOrRuleId === DELTA_VOL_OBV_BREAKOUT_RULE_ID ||
    templateOrRuleId === DELTA_VOL_VWAP_EXPANSION_RULE_ID ||
    templateOrRuleId === DELTA_VOL_DRYUP_BREAKOUT_RULE_ID
  ) {
    return evaluateDeltaPhase5CustomStrategy(templateOrRuleId, candles, rawParams, options);
  }
  if (isDeltaBuiltinStrategyId(templateOrRuleId)) {
    return evaluateDeltaBuiltinStrategy(templateOrRuleId, candles, rawParams, options);
  }
  return evaluateDeltaPhase4aStrategy(templateOrRuleId, candles, rawParams, options);
}

export function createDeltaOfflineIncrementalEvaluator(
  templateOrRuleId: DeltaOfflineTemplateId | DeltaStrategyRuleId | 'supertrend',
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  Record<string, unknown>,
  DeltaOfflineTemplateId,
  DeltaAllOfflineRuleId,
  DeltaStrategyVersion
> {
  if (
    templateOrRuleId === DELTA_SFP_TEMPLATE_ID ||
    templateOrRuleId === DELTA_SFP_RULE_ID ||
    templateOrRuleId === DELTA_MSS_TEMPLATE_ID ||
    templateOrRuleId === DELTA_MSS_RULE_ID ||
    templateOrRuleId === DELTA_VOL_CLIMAX_TEMPLATE_ID ||
    templateOrRuleId === DELTA_VOL_CLIMAX_RULE_ID ||
    templateOrRuleId === DELTA_BB_SQUEEZE_TEMPLATE_ID ||
    templateOrRuleId === DELTA_BB_SQUEEZE_RULE_ID
  ) {
    return createDeltaV2IncrementalEvaluator(
      templateOrRuleId,
      rawParams,
      timeframeMinutes,
      options,
    ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>;
  }
  if (
    templateOrRuleId === DELTA_BB_SQUEEZE_QUICK_TP_RULE_ID ||
    templateOrRuleId === DELTA_SUPERTREND_EMA_PULLBACK_RULE_ID ||
    templateOrRuleId === DELTA_DONCHIAN_ADX_BREAKOUT_RULE_ID ||
    templateOrRuleId === DELTA_EMA_SWING_4H_RULE_ID ||
    templateOrRuleId === DELTA_KELTNER_MOMENTUM_RULE_ID ||
    templateOrRuleId === DELTA_EMA_PULLBACK_SCALP_RULE_ID ||
    templateOrRuleId === DELTA_BB_RSI_SNAPBACK_RULE_ID ||
    templateOrRuleId === DELTA_VWAP_ST_BURST_RULE_ID
  ) {
    return createDeltaPhase4bIncrementalEvaluator(
      templateOrRuleId,
      rawParams,
      timeframeMinutes,
      options,
    ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>;
  }
  if (
    templateOrRuleId === DELTA_SCALP_VWAP_EMA_RULE_ID ||
    templateOrRuleId === DELTA_SCALP_RSI4_BB_RULE_ID ||
    templateOrRuleId === DELTA_SCALP_VOL_BURST_RULE_ID ||
    templateOrRuleId === DELTA_SCALP_EMA_RIBBON_RULE_ID ||
    templateOrRuleId === DELTA_MEME_LIQ_SNAPBACK_RULE_ID ||
    templateOrRuleId === DELTA_MEME_PUMP_IGNITION_RULE_ID ||
    templateOrRuleId === DELTA_ALT_EMA_WAVE_RULE_ID ||
    templateOrRuleId === DELTA_VOL_OBV_BREAKOUT_RULE_ID ||
    templateOrRuleId === DELTA_VOL_VWAP_EXPANSION_RULE_ID ||
    templateOrRuleId === DELTA_VOL_DRYUP_BREAKOUT_RULE_ID
  ) {
    return createDeltaPhase5CustomIncrementalEvaluator(
      templateOrRuleId,
      rawParams,
      timeframeMinutes,
      options,
    ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>;
  }
  if (isDeltaBuiltinStrategyId(templateOrRuleId)) {
    return createDeltaBuiltinIncrementalEvaluator(
      templateOrRuleId,
      rawParams,
      timeframeMinutes,
      options,
    ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>;
  }
  return createDeltaPhase4aIncrementalEvaluator(
    templateOrRuleId,
    rawParams,
    timeframeMinutes,
    options,
  ) as DeltaIncrementalEvaluator<Record<string, unknown>, DeltaOfflineTemplateId, DeltaAllOfflineRuleId, DeltaStrategyVersion>;
}
