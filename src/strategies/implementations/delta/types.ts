import type { DeltaCandle, DeltaGapPolicy, DeltaValue } from '../../core/delta-indicators';
import type {
  DeltaAllRuleId,
  DeltaBuiltinStrategyId,
  DeltaParameterValidationMode,
  DeltaPhase4aRuleId,
  DeltaPhase4bRuleId,
  DeltaPhase5CustomRuleId,
} from '../../core/delta-parameter-contracts';
import type { ValidatedClosed4hMacroSource } from './signal-helpers';

export type DeltaSignal = 1 | -1 | 0;

export type DeltaEntryEventType = 'LONG_ENTRY_EVENT' | 'SHORT_ENTRY_EVENT' | 'NO_ENTRY_EVENT';
export type DeltaExitEventType = 'NONE' | 'EXIT_LONG_EVENT' | 'EXIT_SHORT_EVENT';

export type DeltaStrategyRuleId =
  | 'liquidity_sweep_sfp'
  | 'liquidity_sweep_mss'
  | 'vol_climax_reversal'
  | 'bb_squeeze_adx';

export type DeltaStrategyTemplateId = `${DeltaStrategyRuleId}@2.0.0-delta`;
export type DeltaOfflineTemplateId =
  | DeltaStrategyTemplateId
  | DeltaPhase4aRuleId
  | DeltaPhase4bRuleId
  | DeltaPhase5CustomRuleId
  | DeltaBuiltinStrategyId;
export type DeltaStrategyVersion = '2.0.0-delta' | '1.0.0';
export type { DeltaAllRuleId as _DeltaAllRuleIdRef };

export interface DeltaStrategyEvaluationOptions {
  readonly timeframeMinutes: number;
  readonly bars4h?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource;
  readonly gapPolicy?: DeltaGapPolicy;
  readonly macroGapPolicy?: DeltaGapPolicy;
  readonly parameterMode?: DeltaParameterValidationMode;
}

export interface DeltaIncrementalEvaluatorOptions {
  readonly gapPolicy?: DeltaGapPolicy;
  readonly macroGapPolicy?: DeltaGapPolicy;
  readonly externalMacroSource?: ValidatedClosed4hMacroSource;
  readonly maxPendingIncrementalBars?: number;
  readonly parameterMode?: DeltaParameterValidationMode;
}

export interface DeltaSignalEvent {
  readonly openTimeMs: number;
  readonly closeTimeMs: number;
  readonly rawSignal: DeltaSignal;
  readonly entryEvent: DeltaEntryEventType;
  readonly exitEvent: DeltaExitEventType;
  readonly requestsPositionExit: boolean;
  readonly exitSignal?: DeltaSignal;
  readonly rawCondLong: boolean;
  readonly rawCondShort: boolean;
  readonly condLong: boolean;
  readonly condShort: boolean;
}

export interface DeltaStrategyBarResult {
  readonly openTimeMs: number;
  readonly closeTimeMs: number;
  readonly rawCondLong: boolean;
  readonly rawCondShort: boolean;
  readonly condLong: boolean;
  readonly condShort: boolean;
  readonly signal: DeltaSignal;
  readonly entryEvent: DeltaEntryEventType;
  readonly exitEvent: DeltaExitEventType;
  readonly requestsPositionExit: boolean;
  readonly exitSignal?: DeltaSignal;
}

export interface DeltaStrategyEvaluationResult<
  TParams extends Readonly<Record<string, unknown>>,
  TIndicators extends Readonly<Record<string, readonly (DeltaValue | boolean | 1 | -1 | null)[]>>,
  TTemplateId extends string = DeltaStrategyTemplateId,
  TRuleId extends string = DeltaStrategyRuleId,
  TVersion extends DeltaStrategyVersion = '2.0.0-delta',
> {
  readonly templateId: TTemplateId;
  readonly ruleId: TRuleId;
  readonly version: TVersion;
  readonly parameters: Readonly<TParams>;
  readonly indicators: Readonly<TIndicators>;
  readonly rawCondLong: readonly boolean[];
  readonly rawCondShort: readonly boolean[];
  readonly condLong: readonly boolean[];
  readonly condShort: readonly boolean[];
  readonly signal: readonly DeltaSignal[];
  readonly exitSignal?: readonly DeltaSignal[];
  readonly events: readonly DeltaSignalEvent[];
}

export interface DeltaIncrementalEvaluator<
  TParams extends Readonly<Record<string, unknown>>,
  TTemplateId extends string = DeltaStrategyTemplateId,
  TRuleId extends string = DeltaStrategyRuleId,
  TVersion extends DeltaStrategyVersion = '2.0.0-delta',
> {
  readonly templateId: TTemplateId;
  readonly ruleId: TRuleId;
  readonly version: TVersion;
  readonly parameters: Readonly<TParams>;
  pushCandle(
    candle: DeltaCandle,
    closed4hBars?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): DeltaStrategyBarResult;
  pushChunk(
    candles: readonly DeltaCandle[],
    closed4hBars?: readonly DeltaCandle[] | ValidatedClosed4hMacroSource,
  ): DeltaStrategyBarResult[];
  ingestClosed4hBar?(bar4h: DeltaCandle): void;
}

export interface DeltaEntryFilterMaskPair {
  readonly allowLong: readonly boolean[];
  readonly allowShort: readonly boolean[];
}

export type DeltaExternalEntryFilters = Readonly<Record<string, DeltaEntryFilterMaskPair>>;

export interface DeltaEntryFilterStats {
  readonly rawTransitions: number;
  readonly entriesFired: number;
  readonly rawTransitionsPassed: number;
  readonly entriesFiredNotAtRawTransition: number;
  readonly rejectedByFilter: Readonly<Record<string, number>>;
  readonly rejectedOnlyByFilter: Readonly<Record<string, number>>;
  readonly rejectedByAll?: number;
}

export interface DeltaAppliedEntryFiltersResult {
  readonly signal: readonly DeltaSignal[];
  readonly events: readonly DeltaSignalEvent[];
  readonly filteredCondLong: readonly boolean[];
  readonly filteredCondShort: readonly boolean[];
  readonly stats: DeltaEntryFilterStats;
}
