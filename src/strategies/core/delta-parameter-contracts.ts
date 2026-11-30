import { deepCopyFreeze } from './immutable';

export const DELTA_SFP_DEFAULT_RT_COST = (0.0005 + 0.0002) * 1.18 + 0.0004; // 0.001226

export type DeltaCoreRuleId =
  | 'liquidity_sweep_sfp'
  | 'liquidity_sweep_mss'
  | 'vol_climax_reversal'
  | 'bb_squeeze_adx';

export type DeltaPhase4aRuleId =
  | 'ema_cross'
  | 'delta_supertrend'
  | 'rsi_reversal'
  | 'bollinger_breakout'
  | 'macd_cross'
  | 'ema_macd_pullback'
  | 'session_orb_breakout';

export type DeltaPhase4bRuleId =
  | 'bb_squeeze_quick_tp'
  | 'supertrend_ema_pullback'
  | 'donchian_adx_breakout'
  | 'ema_swing_4h'
  | 'keltner_momentum'
  | 'ema_pullback_scalp'
  | 'bb_rsi_snapback'
  | 'vwap_st_burst';

export type DeltaPhase5CustomRuleId =
  | 'scalp_vwap_ema'
  | 'scalp_rsi4_bb'
  | 'scalp_vol_burst'
  | 'scalp_ema_ribbon'
  | 'meme_liq_snapback'
  | 'meme_pump_ignition'
  | 'alt_ema_wave'
  | 'vol_obv_breakout'
  | 'vol_vwap_expansion'
  | 'vol_dryup_breakout';

export type DeltaBuiltinStrategyId =
  | 'supertrend_ema_rsi'
  | 'bollinger_volume_breakout'
  | 'vwap_ema_pullback'
  | 'donchian_atr_breakout'
  | 'ema_macd_trend'
  | 'keltner_squeeze_momentum'
  | 'supertrend_donchian_trend';

export type DeltaAllRuleId =
  | DeltaCoreRuleId
  | DeltaPhase4aRuleId
  | DeltaPhase4bRuleId
  | DeltaPhase5CustomRuleId
  | DeltaBuiltinStrategyId;

export type DeltaParameterValidationMode = 'PYTHON_SOURCE' | 'PUBLIC_CATALOG';

export interface DeltaRuleParameterContractField {
  readonly key: string;
  readonly deltaKey: string;
  readonly label: string;
  readonly type: 'integer' | 'number' | 'boolean';
  readonly defaultValue: number | boolean;
  readonly uiPresetDefault?: number | boolean;
  readonly publicMin?: number;
  readonly publicMax?: number;
  readonly step?: number;
  readonly pythonMin?: number;
  readonly pythonExclusiveMin?: number;
  readonly pythonMax?: number;
  readonly clampMin?: number;
  readonly clampWhenPositive?: number;
  readonly zeroMeansDisable?: boolean;
  readonly allowZeroToDisable: boolean;
  readonly allowFalseToDisable: boolean;
  readonly scope: 'SIGNAL' | 'MACRO_COST' | 'SESSION';
  readonly description: string;
}

export interface DeltaRuleParameterContract<TRuleId extends string = DeltaCoreRuleId> {
  readonly ruleId: TRuleId;
  readonly fields: readonly DeltaRuleParameterContractField[];
  readonly extraAliases: Readonly<Record<string, string>>;
}

/** Validates a plain object input and resolves snake_case/camelCase aliases cleanly without silent overwrites. */
export function resolveDeltaRawParams(
  raw: unknown,
  aliases: Readonly<Record<string, string>>,
  allowedCanonicalKeys: ReadonlySet<string>,
  ruleId: string,
): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`INVALID_DELTA_PARAMS(${ruleId}): parameters must be a plain object`);
  }
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) {
    throw new Error(`INVALID_DELTA_PARAMS(${ruleId}): parameters must be a plain object`);
  }
  const record = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) continue;
    const canonical = aliases[key] ?? key;
    if (!allowedCanonicalKeys.has(canonical)) {
      throw new Error(`UNKNOWN_DELTA_PARAM(${ruleId}): ${key}`);
    }
    if (Object.hasOwn(record, canonical) && record[canonical] !== undefined && key !== canonical && record[canonical] !== value) {
      throw new Error(`CONFLICTING_DELTA_PARAM_ALIAS(${ruleId}): '${key}' conflicts with '${canonical}'`);
    }
    if (Object.hasOwn(out, canonical) && out[canonical] !== value) {
      throw new Error(`CONFLICTING_DELTA_PARAM_ALIAS(${ruleId}): duplicate '${key}' -> '${canonical}'`);
    }
    out[canonical] = value;
  }
  return out;
}

export function coerceDeltaFiniteNumber(value: unknown, key: string, defaultVal: number): number {
  if (value === undefined) return defaultVal;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`INVALID_DELTA_NUMBER(${key}): ${value}`);
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`INVALID_DELTA_NUMBER(${key}): ${String(value)}`);
}

export function coerceDeltaInt(value: unknown, key: string, defaultVal: number): number {
  const num = coerceDeltaFiniteNumber(value, key, defaultVal);
  if (!Number.isInteger(num)) {
    throw new Error(`INVALID_DELTA_INTEGER(${key}): ${num}`);
  }
  return num;
}

export function coerceDeltaBool(value: unknown, key: string, defaultVal: boolean): boolean {
  if (value === undefined) return defaultVal;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === 'true' || trimmed === '1') return true;
    if (trimmed === 'false' || trimmed === '0') return false;
  }
  throw new Error(`INVALID_DELTA_BOOLEAN(${key}): ${String(value)}`);
}

const SFP_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'swing_lookback', deltaKey: 'swing_lookback', label: 'Prior Swing Bars', type: 'integer',
    defaultValue: 20, publicMin: 2, publicMax: 500, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Exclusive prior-swing Donchian bars (Python clamps >= 2).',
  },
  {
    key: 'max_pierce_atr', deltaKey: 'max_pierce_atr', label: 'Max Sweep Depth / ATR', type: 'number',
    defaultValue: 1.8, publicMin: 0, publicMax: 20, step: 0.1, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Maximum pierce distance in ATR(14) multiples (0 enforces <= 0 pierce, not disabled).',
  },
  {
    key: 'wick_ratio', deltaKey: 'wick_ratio', label: 'Min Rejection Wick / Range', type: 'number',
    defaultValue: 0.38, publicMin: 0, publicMax: 1, step: 0.01, pythonMin: 0, pythonMax: 1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum rejection wick fraction (span > 0 remains mandatory).',
  },
  {
    key: 'rvol_min', deltaKey: 'rvol_min', label: 'Min Relative Volume', type: 'number',
    defaultValue: 1.2, publicMin: 0, publicMax: 50, step: 0.1, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum RVOL(20) ratio (0 still requires RVOL warmup).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback (Python clamps >= 2).',
  },
  {
    key: 'rsi_max_long', deltaKey: 'rsi_max_long', label: 'Max Long RSI', type: 'number',
    defaultValue: 60, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Max RSI for LONG.',
  },
  {
    key: 'rsi_min_short', deltaKey: 'rsi_min_short', label: 'Min Short RSI', type: 'number',
    defaultValue: 40, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Min RSI for SHORT.',
  },
  {
    key: 'use_cost_gate', deltaKey: 'use_cost_gate', label: 'Cost Gate Toggle', type: 'boolean',
    defaultValue: false,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Explicit Delta use_cost_gate toggle (false disables cost gate).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 1.0, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'ATR/Close threshold multiplier when use_cost_gate is true (0 does NOT bypass ATR warmup).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: DELTA_SFP_DEFAULT_RT_COST, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Delta reference signal round-trip cost fraction (.0005+.0002)*1.18+.0004.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: false,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA100 regime alignment (false disables).',
  },
];

const MSS_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'swing_lookback', deltaKey: 'swing_lookback', label: 'Prior Swing Bars', type: 'integer',
    defaultValue: 24, publicMin: 2, publicMax: 500, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Shifted swing Donchian bars (Python clamps >= 2).',
  },
  {
    key: 'sweep_window', deltaKey: 'sweep_window', label: 'Sweep Window Bars', type: 'integer',
    defaultValue: 3, publicMin: 1, publicMax: 50, step: 1, pythonMin: 1, clampMin: 1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Rolling raid window including current bar.',
  },
  {
    key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number',
    defaultValue: 0.48, publicMin: 0, publicMax: 1, step: 0.01, pythonMin: 0, pythonMax: 1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Displacement body fraction (span > 0 remains mandatory).',
  },
  {
    key: 'rvol_min', deltaKey: 'rvol_min', label: 'Min Relative Volume', type: 'number',
    defaultValue: 1.2, publicMin: 0, publicMax: 50, step: 0.1, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum RVOL(20) ratio (0 still requires RVOL warmup).',
  },
  {
    key: 'use_cost_gate', deltaKey: 'use_cost_gate', label: 'Cost Gate Toggle', type: 'boolean',
    defaultValue: false,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Explicit Delta use_cost_gate toggle (false disables cost gate).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 1.0, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'ATR/Close multiplier when use_cost_gate is true (0 does NOT bypass ATR warmup).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: DELTA_SFP_DEFAULT_RT_COST, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Delta reference signal round-trip cost fraction.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: false,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA100 regime alignment (false disables).',
  },
];

const VOL_CLIMAX_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'climax_mult', deltaKey: 'climax_mult', label: 'Climax RVOL Mult', type: 'number',
    defaultValue: 2.8, publicMin: 1.2, publicMax: 50, step: 0.1, pythonMin: 0, clampMin: 1.2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum RVOL spike on bar or bar-1 (Python clamps >= 1.2).',
  },
  {
    key: 'vol_ma_period', deltaKey: 'vol_ma_period', label: 'RVOL MA Period', type: 'integer',
    defaultValue: 20, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Volume SMA period (Python clamps >= 2).',
  },
  {
    key: 'wick_ratio', deltaKey: 'wick_ratio', label: 'Min Absorption Wick', type: 'number',
    defaultValue: 0.4, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum absorption wick ratio (zero-range bars remain invalid for wick checks).',
  },
  {
    key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Bands period (Python clamps >= 5).',
  },
  {
    key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number',
    defaultValue: 2.0, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Band StdDev (Python clamps >= 0.5).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback (Python clamps >= 2).',
  },
  {
    key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold', type: 'number',
    defaultValue: 38.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI oversold check on current OR previous bar.',
  },
  {
    key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought', type: 'number',
    defaultValue: 62.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI overbought check on current OR previous bar.',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer',
    defaultValue: 200, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0, clampWhenPositive: 10, zeroMeansDisable: true,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend EMA filter period (<= 0 disables filter and EMA warmup; positive values clamp >= 10).',
  },
  {
    key: 'adx_max', deltaKey: 'adx_max', label: 'Max ADX (>=100 off)', type: 'number',
    defaultValue: 45.0, publicMin: 0, publicMax: 200, step: 1, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Maximum ADX ceiling (>= 100 disables ADX filter; 0 enforces adx <= 0).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 1.5, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables inline cost gate & ATR warmup).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.001, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA100 regime alignment (false disables).',
  },
];

const BB_SQUEEZE_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Bands period (Python clamps >= 5).',
  },
  {
    key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number',
    defaultValue: 2.0, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Band StdDev (Python clamps >= 0.5).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 20.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) threshold (0 still requires valid ADX warmup).',
  },
  {
    key: 'adx_rising', deltaKey: 'adx_rising', label: 'Require Rising ADX', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'SIGNAL',
    description: 'Require ADX(14) > ADX(14)[t-1].',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.3, uiPresetDefault: 1.25, publicMin: 0.1, publicMax: 50, step: 0.05, pythonMin: 0, clampMin: 0.1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Volume/SMA20 mult (Python 1.3 clamped >= 0.1; Delta UI preset 1.25).',
  },
  {
    key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number',
    defaultValue: 0.45, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum abs(close-open)/range (<= 0 disables body check completely, even on zero-range bars).',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer',
    defaultValue: 50, publicMin: 0, publicMax: 500, step: 5, pythonMin: 0, clampWhenPositive: 5, zeroMeansDisable: true,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend filter EMA (<= 0 disables filter and EMA warmup; positive values clamp >= 5).',
  },
  {
    key: 'squeeze_q', deltaKey: 'squeeze_q', label: 'Squeeze Quantile (>=1 off)', type: 'number',
    defaultValue: 0.6, publicMin: 0.01, publicMax: 2, step: 0.05, pythonExclusiveMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: '50-bar bandwidth quantile (>= 1.0 disables squeeze filter).',
  },
  {
    key: 'squeeze_lookback', deltaKey: 'squeeze_lookback', label: 'Squeeze Lookback Bars', type: 'integer',
    defaultValue: 4, publicMin: 1, publicMax: 50, step: 1, pythonMin: 1, clampMin: 1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Prior bars checked with min_periods=1.',
  },
  {
    key: 'bbw_expanding', deltaKey: 'bbw_expanding', label: 'Require Expanding BBW', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'SIGNAL',
    description: 'Require BBW > BBW[t-1].',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 2.0, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables inline cost gate & ATR warmup).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00158, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA200+EMA50 alignment (false disables).',
  },
];

export const DELTA_FOUR_RULE_PARAMETER_CONTRACTS: Readonly<Record<DeltaCoreRuleId, DeltaRuleParameterContract>> =
  deepCopyFreeze({
    liquidity_sweep_sfp: {
      ruleId: 'liquidity_sweep_sfp',
      fields: SFP_FIELDS,
      extraAliases: {
        swingLookback: 'swing_lookback', maxPierceAtr: 'max_pierce_atr', wickRatio: 'wick_ratio', rvolMin: 'rvol_min',
        rsiPeriod: 'rsi_period', rsiMaxLong: 'rsi_max_long', rsiMinShort: 'rsi_min_short', useCostGate: 'use_cost_gate',
        costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend', use4hTrend100: 'use_4h_trend',
      },
    },
    liquidity_sweep_mss: {
      ruleId: 'liquidity_sweep_mss',
      fields: MSS_FIELDS,
      extraAliases: {
        swingLookback: 'swing_lookback', sweepWindow: 'sweep_window', bodyRatio: 'body_ratio', rvolMin: 'rvol_min',
        useCostGate: 'use_cost_gate', costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
        use4hTrend100: 'use_4h_trend',
      },
    },
    vol_climax_reversal: {
      ruleId: 'vol_climax_reversal',
      fields: VOL_CLIMAX_FIELDS,
      extraAliases: {
        climaxMult: 'climax_mult', rvolClimax: 'climax_mult', volMaPeriod: 'vol_ma_period', wickRatio: 'wick_ratio',
        bbPeriod: 'bb_period', bbStd: 'bb_std', rsiPeriod: 'rsi_period', rsiOs: 'rsi_os', rsiLongMax: 'rsi_os',
        rsiOb: 'rsi_ob', rsiShortMin: 'rsi_ob', emaFilter: 'ema_filter', adxMax: 'adx_max',
        costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend', use4hTrend100: 'use_4h_trend',
      },
    },
    bb_squeeze_adx: {
      ruleId: 'bb_squeeze_adx',
      fields: BB_SQUEEZE_FIELDS,
      extraAliases: {
        bbPeriod: 'bb_period', bbStd: 'bb_std', adxMin: 'adx_min', adxRising: 'adx_rising', volMult: 'vol_mult',
        bodyRatio: 'body_ratio', emaFilter: 'ema_filter', squeezeQ: 'squeeze_q', squeezeLookback: 'squeeze_lookback',
        bbwExpanding: 'bbw_expanding', costGateMult: 'cost_gate_mult', rtCost: 'rt_cost',
        use4hTrend: 'use_4h_trend', use4hTrend200: 'use_4h_trend',
      },
    },
  });

const EMA_CROSS_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'fast_ema', deltaKey: 'fast_ema', label: 'Fast EMA', type: 'integer',
    defaultValue: 9, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Fast EMA period (Python clamps >= 2).',
  },
  {
    key: 'slow_ema', deltaKey: 'slow_ema', label: 'Slow EMA', type: 'integer',
    defaultValue: 21, publicMin: 3, publicMax: 300, step: 1, pythonMin: 1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Slow EMA period (Python clamps >= fast_ema + 1; PUBLIC_CATALOG requires slow_ema > fast_ema).',
  },
  {
    key: 'trend_ema', deltaKey: 'trend_ema', label: 'Trend EMA (0=off)', type: 'integer',
    defaultValue: 50, publicMin: 0, publicMax: 500, step: 1, pythonMin: 0, clampWhenPositive: 5, zeroMeansDisable: true,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend filter EMA (0 disables; positive values clamp >= 5).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback (Python clamps >= 2).',
  },
  {
    key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought Cap', type: 'number',
    defaultValue: 75, uiPresetDefault: 70, publicMin: 50, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Strict upper RSI cap for LONG (`rsi < rsi_ob`). Python default 75; UI preset 70.',
  },
  {
    key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold Floor', type: 'number',
    defaultValue: 25, uiPresetDefault: 30, publicMin: 0, publicMax: 50, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Strict lower RSI floor for SHORT (`rsi > rsi_os`). Python default 25; UI preset 30.',
  },
];

const DELTA_SUPERTREND_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'atr_period', deltaKey: 'atr_period', label: 'ATR Period', type: 'integer',
    defaultValue: 10, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'SuperTrend ATR period (Python clamps >= 2).',
  },
  {
    key: 'atr_mult', deltaKey: 'atr_mult', label: 'ATR Multiplier', type: 'number',
    defaultValue: 3.0, publicMin: 0.5, publicMax: 20, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'SuperTrend ATR band multiplier (Python clamps >= 0.5).',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA', type: 'integer',
    defaultValue: 200, publicMin: 5, publicMax: 500, step: 5, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Macro EMA regime filter (Python clamps >= 5).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback (Python clamps >= 2).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 18.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) threshold (`0` still requires finite ADX(14)).',
  },
];

const RSI_REVERSAL_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI period (Python clamps >= 2).',
  },
  {
    key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold Cross', type: 'number',
    defaultValue: 35.0, publicMin: 5, publicMax: 50, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Oversold crossback threshold (`rsi > rsi_os && prev_rsi <= rsi_os`).',
  },
  {
    key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought Cross', type: 'number',
    defaultValue: 65.0, publicMin: 50, publicMax: 95, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Overbought crossback threshold (`rsi < rsi_ob && prev_rsi >= rsi_ob`).',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA', type: 'integer',
    defaultValue: 50, publicMin: 5, publicMax: 500, step: 5, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend filter EMA (Python clamps >= 5).',
  },
];

const BOLLINGER_BREAKOUT_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Bands period (Python clamps >= 5).',
  },
  {
    key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number',
    defaultValue: 2.0, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Band StdDev (Python clamps >= 0.5).',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.3, publicMin: 0.1, publicMax: 50, step: 0.1, pythonMin: 0, clampMin: 0.1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum Volume / SMA20 multiplier (Python clamps >= 0.1).',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA', type: 'integer',
    defaultValue: 50, publicMin: 5, publicMax: 500, step: 5, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend filter EMA (Python clamps >= 5).',
  },
];

const MACD_CROSS_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'fast_ema', deltaKey: 'fast_ema', label: 'MACD Fast EMA', type: 'integer',
    defaultValue: 12, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'MACD fast EMA period (Python clamps >= 2).',
  },
  {
    key: 'slow_ema', deltaKey: 'slow_ema', label: 'MACD Slow EMA', type: 'integer',
    defaultValue: 26, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'MACD slow EMA period (Python clamps >= fast_ema + 1; PUBLIC_CATALOG requires slow_ema > fast_ema).',
  },
  {
    key: 'signal_ema', deltaKey: 'signal_ema', label: 'MACD Signal EMA', type: 'integer',
    defaultValue: 9, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'MACD signal EMA period (Python clamps >= 2).',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA', type: 'integer',
    defaultValue: 200, publicMin: 5, publicMax: 500, step: 5, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Macro EMA regime period (Python clamps >= 5).',
  },
];

const EMA_MACD_PULLBACK_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'fast_ema', deltaKey: 'fast_ema', label: 'Fast EMA', type: 'integer',
    defaultValue: 20, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Fast pullback EMA (Python clamps >= 2).',
  },
  {
    key: 'mid_ema', deltaKey: 'mid_ema', label: 'Middle EMA', type: 'integer',
    defaultValue: 50, publicMin: 2, publicMax: 300, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Middle trend EMA (Python clamps >= 2).',
  },
  {
    key: 'slow_ema', deltaKey: 'slow_ema', label: 'Slow EMA', type: 'integer',
    defaultValue: 200, publicMin: 2, publicMax: 500, step: 5, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Macro regime EMA (Python clamps >= 2).',
  },
  {
    key: 'pullback_tol', deltaKey: 'pullback_tol', label: 'EMA Touch Tolerance', type: 'number',
    defaultValue: 0.003, publicMin: 0, publicMax: 0.1, step: 0.001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Non-negative tolerance band around fast EMA (`0` requires exact touch).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback (Python clamps >= 2).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Minimum ADX', type: 'number',
    defaultValue: 18, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) (`0` still requires finite ADX(14)).',
  },
];

const SESSION_ORB_BREAKOUT_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'box_lookback', deltaKey: 'box_lookback', label: 'Prior Range Bars', type: 'integer',
    defaultValue: 16, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Prior bar high/low box lookback (Python clamps >= 2).',
  },
  {
    key: 'session_start_utc', deltaKey: 'session_start_utc', label: 'Session Start Hour UTC', type: 'integer',
    defaultValue: 7, publicMin: 0, publicMax: 23, step: 1, pythonMin: 0, pythonMax: 23,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SESSION',
    description: 'UTC start hour (inclusive, `0 <= start < end <= 24`).',
  },
  {
    key: 'session_end_utc', deltaKey: 'session_end_utc', label: 'Session End Hour UTC', type: 'integer',
    defaultValue: 19, publicMin: 1, publicMax: 24, step: 1, pythonMin: 1, pythonMax: 24,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SESSION',
    description: 'UTC end hour (exclusive, `0 <= start < end <= 24`).',
  },
  {
    key: 'ema_trend', deltaKey: 'ema_trend', label: 'Trend EMA', type: 'integer',
    defaultValue: 50, publicMin: 2, publicMax: 500, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend EMA filter (Python clamps >= 2).',
  },
  {
    key: 'rvol_min', deltaKey: 'rvol_min', label: 'Minimum RVOL', type: 'number',
    defaultValue: 1.15, publicMin: 0, publicMax: 50, step: 0.05, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum RVOL(20) (`0` still requires positive 20-bar volume SMA warmup).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback period (Python clamps >= 2).',
  },
];

export const DELTA_PHASE4A_RULE_PARAMETER_CONTRACTS: Readonly<
  Record<DeltaPhase4aRuleId, DeltaRuleParameterContract<DeltaPhase4aRuleId>>
> = deepCopyFreeze({
  ema_cross: {
    ruleId: 'ema_cross',
    fields: EMA_CROSS_FIELDS,
    extraAliases: {
      fastEma: 'fast_ema', slowEma: 'slow_ema', trendEma: 'trend_ema',
      rsiPeriod: 'rsi_period', rsiOb: 'rsi_ob', rsiOs: 'rsi_os',
    },
  },
  delta_supertrend: {
    ruleId: 'delta_supertrend',
    fields: DELTA_SUPERTREND_FIELDS,
    extraAliases: {
      atrPeriod: 'atr_period', atrMult: 'atr_mult', emaFilter: 'ema_filter',
      rsiPeriod: 'rsi_period', adxMin: 'adx_min',
    },
  },
  rsi_reversal: {
    ruleId: 'rsi_reversal',
    fields: RSI_REVERSAL_FIELDS,
    extraAliases: {
      rsiPeriod: 'rsi_period', rsiOs: 'rsi_os', rsiOb: 'rsi_ob', emaFilter: 'ema_filter',
    },
  },
  bollinger_breakout: {
    ruleId: 'bollinger_breakout',
    fields: BOLLINGER_BREAKOUT_FIELDS,
    extraAliases: {
      bbPeriod: 'bb_period', bbStd: 'bb_std', volMult: 'vol_mult', emaFilter: 'ema_filter',
    },
  },
  macd_cross: {
    ruleId: 'macd_cross',
    fields: MACD_CROSS_FIELDS,
    extraAliases: {
      fastEma: 'fast_ema', slowEma: 'slow_ema', signalEma: 'signal_ema', emaFilter: 'ema_filter',
    },
  },
  ema_macd_pullback: {
    ruleId: 'ema_macd_pullback',
    fields: EMA_MACD_PULLBACK_FIELDS,
    extraAliases: {
      fastEma: 'fast_ema', midEma: 'mid_ema', slowEma: 'slow_ema',
      pullbackTol: 'pullback_tol', rsiPeriod: 'rsi_period', adxMin: 'adx_min',
    },
  },
  session_orb_breakout: {
    ruleId: 'session_orb_breakout',
    fields: SESSION_ORB_BREAKOUT_FIELDS,
    extraAliases: {
      boxLookback: 'box_lookback', sessionStartUtc: 'session_start_utc', sessionEndUtc: 'session_end_utc',
      emaTrend: 'ema_trend', rvolMin: 'rvol_min', rsiPeriod: 'rsi_period',
    },
  },
});

const BB_SQUEEZE_QUICK_TP_FIELDS: readonly DeltaRuleParameterContractField[] = BB_SQUEEZE_FIELDS.map(
  (field): DeltaRuleParameterContractField => {
    if (field.key === 'adx_min') return { ...field, uiPresetDefault: 18 };
    if (field.key === 'vol_mult') return { ...field, uiPresetDefault: 1.25 };
    if (field.key === 'body_ratio') return { ...field, uiPresetDefault: 0.4 };
    return { ...field };
  },
);

const SUPERTREND_EMA_PULLBACK_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'atr_period', deltaKey: 'atr_period', label: 'ST ATR Period', type: 'integer',
    defaultValue: 10, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'SuperTrend ATR period (Python clamps >= 2).',
  },
  {
    key: 'atr_mult', deltaKey: 'atr_mult', label: 'ST Multiplier', type: 'number',
    defaultValue: 3.0, publicMin: 0.5, publicMax: 20, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'SuperTrend ATR multiplier (Python clamps >= 0.5).',
  },
  {
    key: 'pullback_ema', deltaKey: 'pullback_ema', label: 'Pullback EMA', type: 'integer',
    defaultValue: 21, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Pullback EMA period (Python clamps >= 5).',
  },
  {
    key: 'pullback_tol', deltaKey: 'pullback_tol', label: 'Pullback Tol', type: 'number',
    defaultValue: 0.003, publicMin: 0, publicMax: 0.1, step: 0.001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Non-negative EMA pullback band tolerance (0 requires exact bar touch).',
  },
  {
    key: 'ema_4h', deltaKey: 'ema_4h', label: '4h Macro EMA', type: 'integer',
    defaultValue: 100, publicMin: 20, publicMax: 400, step: 10, pythonMin: 1, clampMin: 20,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Dynamic closed 4h EMA period for mandatory allow_long_100/allow_short_100 (Python clamps >= 20).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 18.0, uiPresetDefault: 16, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) (<= 0 disables ADX gate in Python; Delta app.js preset 16).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback period (Python clamps >= 2).',
  },
  {
    key: 'rsi_long_min', deltaKey: 'rsi_long_min', label: 'RSI Long Min', type: 'number',
    defaultValue: 40.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive lower RSI bound for LONG entries.',
  },
  {
    key: 'rsi_long_max', deltaKey: 'rsi_long_max', label: 'RSI Long Max', type: 'number',
    defaultValue: 62.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive upper RSI bound for LONG entries.',
  },
  {
    key: 'rsi_short_min', deltaKey: 'rsi_short_min', label: 'RSI Short Min', type: 'number',
    defaultValue: 38.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive lower RSI bound for SHORT entries.',
  },
  {
    key: 'rsi_short_max', deltaKey: 'rsi_short_max', label: 'RSI Short Max', type: 'number',
    defaultValue: 60.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive upper RSI bound for SHORT entries.',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.1, publicMin: 0, publicMax: 50, step: 0.1, pythonMin: 0,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum volume / SMA20 ratio (<= 0 disables volume gate in Python).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 2.0, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR(14)/Close relative to rt_cost (<= 0 disables cost gate).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00158, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_200', deltaKey: 'use_4h_200', label: 'Use Closed 4h EMA200 Gate', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA50/200 regime alignment (false disables EMA200 only; custom ema_4h remains mandatory).',
  },
];

const DONCHIAN_ADX_BREAKOUT_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'dc_period', deltaKey: 'dc_period', label: 'Donchian Bars (N)', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 300, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Exclusive prior Donchian high/low period (Python clamps >= 5).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 20.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) threshold (0 still requires finite ADX warmup).',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.2, publicMin: 0.1, publicMax: 50, step: 0.05, pythonMin: 0, clampMin: 0.1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Strict volume expansion multiplier (volume > vol_mult * SMA20, Python clamps >= 0.1).',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer',
    defaultValue: 50, uiPresetDefault: 200, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0,
    clampWhenPositive: 10, zeroMeansDisable: true,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend EMA filter (<= 0 disables; positive values clamp >= 10; Delta app.js preset 200).',
  },
  {
    key: 'squeeze_q', deltaKey: 'squeeze_q', label: 'Compression Quantile (>=1 off)', type: 'number',
    defaultValue: 0.65, publicMin: 0.01, publicMax: 2, step: 0.05, pythonExclusiveMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: '50-bar Donchian width quantile (< 1.0 active; >= 1.0 disables compression filter).',
  },
  {
    key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number',
    defaultValue: 0.4, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum candle body ratio (<= 0 disables body check completely).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 2.0, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR(14)/Close relative to rt_cost (<= 0 disables cost gate).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00158, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA50/200 regime alignment (false disables).',
  },
];

const EMA_SWING_4H_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'fast_ema', deltaKey: 'fast_ema', label: 'Fast EMA', type: 'integer',
    defaultValue: 21, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Fast swing EMA period (Python clamps >= 2).',
  },
  {
    key: 'slow_ema', deltaKey: 'slow_ema', label: 'Slow EMA', type: 'integer',
    defaultValue: 55, publicMin: 3, publicMax: 300, step: 1, pythonMin: 1, clampMin: 3,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Slow swing EMA period (clamped > fast_ema under PYTHON_SOURCE, rejected under PUBLIC_CATALOG).',
  },
  {
    key: 'trend_ema', deltaKey: 'trend_ema', label: 'Trend EMA (0=off)', type: 'integer',
    defaultValue: 100, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0,
    clampWhenPositive: 10, zeroMeansDisable: true,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend filter EMA (<= 0 disables; positive values clamp >= 10).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 20.0, uiPresetDefault: 18, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) threshold (0 still requires finite ADX warmup; Delta app.js preset 18).',
  },
  {
    key: 'breakout_bars', deltaKey: 'breakout_bars', label: 'Breakout Bars (0=EMA cross)', type: 'integer',
    defaultValue: 10, publicMin: 0, publicMax: 200, step: 1, pythonMin: 0,
    clampWhenPositive: 1, zeroMeansDisable: true,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Prior Donchian breakout bars; <= 0 selects exact fast/slow EMA crossover mode.',
  },
  {
    key: 'rsi_long', deltaKey: 'rsi_long', label: 'RSI Long Floor', type: 'number',
    defaultValue: 52.0, publicMin: 30, publicMax: 72, step: 1, pythonMin: 0, pythonMax: 72,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum RSI(14) for LONG entries (upper cap fixed at 72).',
  },
  {
    key: 'rsi_short', deltaKey: 'rsi_short', label: 'RSI Short Ceiling', type: 'number',
    defaultValue: 48.0, publicMin: 28, publicMax: 70, step: 1, pythonMin: 28, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Maximum RSI(14) for SHORT entries (lower floor fixed at 28).',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.2, publicMin: 0, publicMax: 50, step: 0.05, pythonMin: 0,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum volume / SMA20 ratio (<= 0 disables volume gate in Python).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 2.0, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR(14)/Close relative to rt_cost (<= 0 disables cost gate).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00158, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Round-trip cost fraction used when cost_gate_mult > 0.',
  },
];

const KELTNER_MOMENTUM_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'kc_period', deltaKey: 'kc_period', label: 'KC EMA Period', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Keltner EMA and paired BB(kc_period, 2.0) period (Python clamps >= 5).',
  },
  {
    key: 'kc_mult', deltaKey: 'kc_mult', label: 'KC ATR Mult', type: 'number',
    defaultValue: 1.5, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Keltner ATR channel multiplier (Python clamps >= 0.5).',
  },
  {
    key: 'atr_period', deltaKey: 'atr_period', label: 'ATR Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'ATR period for Keltner channel bands (Python clamps >= 2).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 20.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) threshold (0 still requires finite ADX warmup).',
  },
  {
    key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer',
    defaultValue: 50, uiPresetDefault: 100, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0,
    clampWhenPositive: 10, zeroMeansDisable: true,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Trend EMA filter (<= 0 disables; positive values clamp >= 10; Delta app.js preset 100).',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.25, publicMin: 0, publicMax: 50, step: 0.05, pythonMin: 0,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum volume / SMA20 ratio (<= 0 disables volume gate in Python).',
  },
  {
    key: 'squeeze_q', deltaKey: 'squeeze_q', label: 'Squeeze Quantile (>=1 off)', type: 'number',
    defaultValue: 0.6, publicMin: 0.01, publicMax: 2, step: 0.05, pythonExclusiveMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: '50-bar BB bandwidth quantile (< 1.0 active; >= 1.0 disables compression gate).',
  },
  {
    key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number',
    defaultValue: 0.4, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum candle body ratio (<= 0 disables body check completely).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 2.0, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR(14)/Close relative to rt_cost (<= 0 disables cost gate).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00158, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA50/200 regime alignment (false disables).',
  },
];

const EMA_PULLBACK_SCALP_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'fast_ema', deltaKey: 'fast_ema', label: 'Pullback EMA', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Fast pullback EMA period (Python clamps >= 5).',
  },
  {
    key: 'slow_ema', deltaKey: 'slow_ema', label: 'Trend EMA', type: 'integer',
    defaultValue: 50, publicMin: 6, publicMax: 300, step: 5, pythonMin: 1, clampMin: 6,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Slow trend EMA period (clamped > fast_ema under PYTHON_SOURCE, rejected under PUBLIC_CATALOG).',
  },
  {
    key: 'pullback_tol', deltaKey: 'pullback_tol', label: 'Pullback Tol', type: 'number',
    defaultValue: 0.002, publicMin: 0, publicMax: 0.1, step: 0.001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Non-negative EMA pullback band tolerance (0 requires exact bar touch).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 18.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) threshold (0 still requires finite ADX warmup).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback period (Python clamps >= 2).',
  },
  {
    key: 'rsi_long_min', deltaKey: 'rsi_long_min', label: 'RSI Long Min', type: 'number',
    defaultValue: 42.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive lower RSI bound for LONG entries.',
  },
  {
    key: 'rsi_long_max', deltaKey: 'rsi_long_max', label: 'RSI Long Max', type: 'number',
    defaultValue: 60.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive upper RSI bound for LONG entries.',
  },
  {
    key: 'rsi_short_min', deltaKey: 'rsi_short_min', label: 'RSI Short Min', type: 'number',
    defaultValue: 40.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive lower RSI bound for SHORT entries.',
  },
  {
    key: 'rsi_short_max', deltaKey: 'rsi_short_max', label: 'RSI Short Max', type: 'number',
    defaultValue: 58.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Inclusive upper RSI bound for SHORT entries.',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.0, publicMin: 0, publicMax: 50, step: 0.1, pythonMin: 0,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum volume / SMA20 ratio (<= 0 disables volume gate in Python).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 1.8, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR(14)/Close relative to rt_cost (<= 0 disables cost gate).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00138, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Scalp round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA50/200 regime alignment (false disables).',
  },
];

const BB_RSI_SNAPBACK_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Bands period (Python clamps >= 5).',
  },
  {
    key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number',
    defaultValue: 2.0, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Bollinger Band StdDev (Python clamps >= 0.5).',
  },
  {
    key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer',
    defaultValue: 14, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI lookback period (Python clamps >= 2).',
  },
  {
    key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold', type: 'number',
    defaultValue: 34.0, publicMin: 5, publicMax: 50, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI oversold stretch threshold on bar t-1 or t-2.',
  },
  {
    key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought', type: 'number',
    defaultValue: 66.0, publicMin: 50, publicMax: 95, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'RSI overbought stretch threshold on bar t-1 or t-2.',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 1.8, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR(14)/Close relative to rt_cost (<= 0 disables cost gate).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00138, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Scalp round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: false,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA50/200 regime alignment (false disables; defaults false).',
  },
];

const VWAP_ST_BURST_FIELDS: readonly DeltaRuleParameterContractField[] = [
  {
    key: 'atr_period', deltaKey: 'atr_period', label: 'ST ATR Period', type: 'integer',
    defaultValue: 10, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'SuperTrend ATR period (Python clamps >= 2).',
  },
  {
    key: 'atr_mult', deltaKey: 'atr_mult', label: 'ST Multiplier', type: 'number',
    defaultValue: 2.5, publicMin: 0.5, publicMax: 20, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'SuperTrend ATR multiplier (Python clamps >= 0.5).',
  },
  {
    key: 'ema_period', deltaKey: 'ema_period', label: 'EMA Period', type: 'integer',
    defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Confirming EMA period (Python clamps >= 5).',
  },
  {
    key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number',
    defaultValue: 1.25, publicMin: 0.1, publicMax: 50, step: 0.05, pythonMin: 0, clampMin: 0.1,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum volume / SMA20 multiplier (Python clamps >= 0.1).',
  },
  {
    key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number',
    defaultValue: 18.0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum ADX(14) threshold (0 still requires finite ADX warmup).',
  },
  {
    key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number',
    defaultValue: 0.35, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL',
    description: 'Minimum candle body ratio (<= 0 disables body check completely).',
  },
  {
    key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number',
    defaultValue: 1.8, publicMin: -100, publicMax: 1000, step: 0.1,
    allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Minimum ATR(14)/Close relative to rt_cost (<= 0 disables cost gate).',
  },
  {
    key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number',
    defaultValue: 0.00138, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0,
    allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST',
    description: 'Scalp round-trip cost fraction used when cost_gate_mult > 0.',
  },
  {
    key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean',
    defaultValue: true,
    allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST',
    description: 'Require closed 4h EMA50/200 regime alignment (false disables).',
  },
];

export const DELTA_PHASE4B_RULE_PARAMETER_CONTRACTS: Readonly<
  Record<DeltaPhase4bRuleId, DeltaRuleParameterContract<DeltaPhase4bRuleId>>
> = deepCopyFreeze({
  bb_squeeze_quick_tp: {
    ruleId: 'bb_squeeze_quick_tp',
    fields: BB_SQUEEZE_QUICK_TP_FIELDS,
    extraAliases: {
      bbPeriod: 'bb_period', bbStd: 'bb_std', adxMin: 'adx_min', adxRising: 'adx_rising',
      volMult: 'vol_mult', bodyRatio: 'body_ratio', emaFilter: 'ema_filter',
      squeezeQ: 'squeeze_q', squeezeLookback: 'squeeze_lookback', bbwExpanding: 'bbw_expanding',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  supertrend_ema_pullback: {
    ruleId: 'supertrend_ema_pullback',
    fields: SUPERTREND_EMA_PULLBACK_FIELDS,
    extraAliases: {
      atrPeriod: 'atr_period', atrMult: 'atr_mult', pullbackEma: 'pullback_ema',
      pullbackTol: 'pullback_tol', ema4h: 'ema_4h', adxMin: 'adx_min', rsiPeriod: 'rsi_period',
      rsiLongMin: 'rsi_long_min', rsiLongMax: 'rsi_long_max',
      rsiShortMin: 'rsi_short_min', rsiShortMax: 'rsi_short_max',
      volMult: 'vol_mult', costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4h200: 'use_4h_200',
    },
  },
  donchian_adx_breakout: {
    ruleId: 'donchian_adx_breakout',
    fields: DONCHIAN_ADX_BREAKOUT_FIELDS,
    extraAliases: {
      dcPeriod: 'dc_period', adxMin: 'adx_min', volMult: 'vol_mult', emaFilter: 'ema_filter',
      squeezeQ: 'squeeze_q', bodyRatio: 'body_ratio',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  ema_swing_4h: {
    ruleId: 'ema_swing_4h',
    fields: EMA_SWING_4H_FIELDS,
    extraAliases: {
      fastEma: 'fast_ema', slowEma: 'slow_ema', trendEma: 'trend_ema', adxMin: 'adx_min',
      breakoutBars: 'breakout_bars', rsiLong: 'rsi_long', rsiShort: 'rsi_short', volMult: 'vol_mult',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost',
    },
  },
  keltner_momentum: {
    ruleId: 'keltner_momentum',
    fields: KELTNER_MOMENTUM_FIELDS,
    extraAliases: {
      kcPeriod: 'kc_period', kcMult: 'kc_mult', atrPeriod: 'atr_period', adxMin: 'adx_min',
      emaFilter: 'ema_filter', volMult: 'vol_mult', squeezeQ: 'squeeze_q', bodyRatio: 'body_ratio',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  ema_pullback_scalp: {
    ruleId: 'ema_pullback_scalp',
    fields: EMA_PULLBACK_SCALP_FIELDS,
    extraAliases: {
      fastEma: 'fast_ema', slowEma: 'slow_ema', pullbackTol: 'pullback_tol', adxMin: 'adx_min',
      rsiPeriod: 'rsi_period', rsiLongMin: 'rsi_long_min', rsiLongMax: 'rsi_long_max',
      rsiShortMin: 'rsi_short_min', rsiShortMax: 'rsi_short_max',
      volMult: 'vol_mult', costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  bb_rsi_snapback: {
    ruleId: 'bb_rsi_snapback',
    fields: BB_RSI_SNAPBACK_FIELDS,
    extraAliases: {
      bbPeriod: 'bb_period', bbStd: 'bb_std', rsiPeriod: 'rsi_period',
      rsiOs: 'rsi_os', rsiOb: 'rsi_ob',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  vwap_st_burst: {
    ruleId: 'vwap_st_burst',
    fields: VWAP_ST_BURST_FIELDS,
    extraAliases: {
      atrPeriod: 'atr_period', atrMult: 'atr_mult', emaPeriod: 'ema_period',
      volMult: 'vol_mult', adxMin: 'adx_min', bodyRatio: 'body_ratio',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
});

const SCALP_VWAP_EMA_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'fast_ema', deltaKey: 'fast_ema', label: 'Fast EMA', type: 'integer', defaultValue: 9, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Fast EMA period (Python clamps >= 2).' },
  { key: 'slow_ema', deltaKey: 'slow_ema', label: 'Slow EMA', type: 'integer', defaultValue: 21, publicMin: 3, publicMax: 200, step: 1, pythonMin: 1, clampMin: 3, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Slow EMA period (> fast_ema).' },
  { key: 'trend_ema', deltaKey: 'trend_ema', label: 'Trend EMA', type: 'integer', defaultValue: 50, publicMin: 4, publicMax: 300, step: 5, pythonMin: 1, clampMin: 4, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trend stack EMA period (> slow_ema).' },
  { key: 'macro_ema', deltaKey: 'macro_ema', label: 'Macro EMA (0=off)', type: 'integer', defaultValue: 200, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0, clampWhenPositive: 1, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Chart macro EMA (<= 0 disables).' },
  { key: 'rsi_period', deltaKey: 'rsi_period', label: 'RSI Period', type: 'integer', defaultValue: 7, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Fast RSI period (Python clamps >= 2).' },
  { key: 'rsi_long_min', deltaKey: 'rsi_long_min', label: 'RSI Long Min', type: 'number', defaultValue: 45, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive LONG RSI floor.' },
  { key: 'rsi_long_max', deltaKey: 'rsi_long_max', label: 'RSI Long Max', type: 'number', defaultValue: 68, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive LONG RSI ceiling.' },
  { key: 'rsi_short_min', deltaKey: 'rsi_short_min', label: 'RSI Short Min', type: 'number', defaultValue: 32, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive SHORT RSI floor.' },
  { key: 'rsi_short_max', deltaKey: 'rsi_short_max', label: 'RSI Short Max', type: 'number', defaultValue: 55, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive SHORT RSI ceiling.' },
  { key: 'pullback_tol', deltaKey: 'pullback_tol', label: 'Pullback Tol', type: 'number', defaultValue: 0.0015, publicMin: 0, publicMax: 0.05, step: 0.0005, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Non-negative EMA touch tolerance.' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 16, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum ADX(14) (0 still requires finite ADX).' },
  { key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number', defaultValue: 1.1, publicMin: 0, publicMax: 50, step: 0.05, pythonMin: 0, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Volume / SMA20 mult (<= 0 disables).' },
  { key: 'breakout_bars', deltaKey: 'breakout_bars', label: 'Breakout Bars (0=off)', type: 'integer', defaultValue: 0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, clampWhenPositive: 1, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Optional Donchian filter (> 0 enables).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.2, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0006, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Scalp round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: false, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 alignment.' },
];

const SCALP_RSI4_BB_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Bollinger Bands period (Python clamps >= 5).' },
  { key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2.0, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'BB StdDev (Python clamps >= 0.5).' },
  { key: 'rsi_period', deltaKey: 'rsi_period', label: 'Fast RSI Period', type: 'integer', defaultValue: 4, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Fast RSI period (Python clamps >= 2).' },
  { key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold', type: 'number', defaultValue: 20, publicMin: 5, publicMax: 50, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'RSI oversold threshold on t-1/t-2.' },
  { key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought', type: 'number', defaultValue: 80, publicMin: 50, publicMax: 95, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'RSI overbought threshold on t-1/t-2.' },
  { key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 200, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0, clampWhenPositive: 10, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trend EMA filter (<= 0 disables; > 0 clamps >= 10).' },
  { key: 'adx_max', deltaKey: 'adx_max', label: 'Max ADX (100=off)', type: 'number', defaultValue: 45, publicMin: 5, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 200, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Max ADX(14) ceiling (>= 100 disables).' },
  { key: 'bb_tol', deltaKey: 'bb_tol', label: 'Band Touch Tol', type: 'number', defaultValue: 0.001, publicMin: 0, publicMax: 0.05, step: 0.0005, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Non-negative BB touch tolerance.' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.2, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0006, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Scalp round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h EMA100', type: 'boolean', defaultValue: false, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA100 regime alignment (false disables).' },
];

const SCALP_VOL_BURST_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'dc_period', deltaKey: 'dc_period', label: 'Micro Range (N)', type: 'integer', defaultValue: 15, publicMin: 4, publicMax: 200, step: 1, pythonMin: 1, clampMin: 4, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Donchian breakout period (Python clamps >= 4).' },
  { key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Spike x', type: 'number', defaultValue: 2.0, publicMin: 0.5, publicMax: 50, step: 0.1, pythonMin: 0, clampMin: 0.5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Volume / SMA20 spike multiplier (Python clamps >= 0.5).' },
  { key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.55, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min body fraction (<= 0 disables).' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 20, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min non-falling ADX(14).' },
  { key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, publicMin: 0, publicMax: 500, step: 5, pythonMin: 0, clampWhenPositive: 5, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trend EMA filter (<= 0 disables; > 0 clamps >= 5).' },
  { key: 'squeeze_q', deltaKey: 'squeeze_q', label: 'Compression Quantile (>=1 off)', type: 'number', defaultValue: 0.7, publicMin: 0.01, publicMax: 2, step: 0.05, pythonExclusiveMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: '50-bar (min 30) Donchian width quantile (< 1.0 active).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.5, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0008, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Scalp round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 regime alignment.' },
];

const SCALP_EMA_RIBBON_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'ema1', deltaKey: 'ema1', label: 'Ribbon EMA 1', type: 'integer', defaultValue: 8, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Fastest ribbon EMA (Python clamps >= 2).' },
  { key: 'ema2', deltaKey: 'ema2', label: 'Ribbon EMA 2', type: 'integer', defaultValue: 13, publicMin: 3, publicMax: 150, step: 1, pythonMin: 1, clampMin: 3, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Second ribbon EMA (> ema1).' },
  { key: 'ema3', deltaKey: 'ema3', label: 'Ribbon EMA 3', type: 'integer', defaultValue: 21, publicMin: 4, publicMax: 200, step: 1, pythonMin: 1, clampMin: 4, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Third ribbon EMA (> ema2).' },
  { key: 'ema4', deltaKey: 'ema4', label: 'Ribbon EMA 4', type: 'integer', defaultValue: 55, publicMin: 5, publicMax: 300, step: 5, pythonMin: 1, clampMin: 5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Anchor ribbon EMA (> ema3).' },
  { key: 'macro_ema', deltaKey: 'macro_ema', label: 'Macro EMA (0=off)', type: 'integer', defaultValue: 200, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0, clampWhenPositive: 1, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Chart macro EMA (<= 0 disables).' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum ADX(14).' },
  { key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number', defaultValue: 1.25, publicMin: 0, publicMax: 50, step: 0.05, pythonMin: 0, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Volume / SMA20 mult (<= 0 disables).' },
  { key: 'breakout_bars', deltaKey: 'breakout_bars', label: 'Breakout Bars (0=off)', type: 'integer', defaultValue: 0, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, clampWhenPositive: 1, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Optional Donchian breakout trigger.' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.5, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0008, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Scalp round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 regime alignment.' },
];

const MEME_LIQ_SNAPBACK_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Bollinger Bands period (Python clamps >= 5).' },
  { key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2.0, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'BB StdDev (Python clamps >= 0.5).' },
  { key: 'dc_period', deltaKey: 'dc_period', label: 'Donchian Period', type: 'integer', defaultValue: 15, publicMin: 4, publicMax: 200, step: 1, pythonMin: 1, clampMin: 4, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Donchian channel period (Python clamps >= 4).' },
  { key: 'rsi_period', deltaKey: 'rsi_period', label: 'Fast RSI Period', type: 'integer', defaultValue: 7, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Fast RSI period (Python clamps >= 2).' },
  { key: 'rsi_os', deltaKey: 'rsi_os', label: 'RSI Oversold', type: 'number', defaultValue: 28, publicMin: 5, publicMax: 50, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'RSI oversold threshold.' },
  { key: 'rsi_ob', deltaKey: 'rsi_ob', label: 'RSI Overbought', type: 'number', defaultValue: 72, publicMin: 50, publicMax: 95, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'RSI overbought threshold.' },
  { key: 'wick_ratio', deltaKey: 'wick_ratio', label: 'Min Wick Ratio', type: 'number', defaultValue: 0.35, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min rejection wick fraction (0 still excludes zero-range bars).' },
  { key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 200, publicMin: 0, publicMax: 500, step: 10, pythonMin: 0, clampWhenPositive: 10, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trend EMA filter (<= 0 disables; > 0 clamps >= 10).' },
  { key: 'adx_max', deltaKey: 'adx_max', label: 'Max ADX (100=off)', type: 'number', defaultValue: 45, publicMin: 5, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 200, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Max ADX ceiling (>= 100 disables).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.5, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.001, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h EMA100', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA100 regime alignment.' },
];

const MEME_PUMP_IGNITION_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'bb_period', deltaKey: 'bb_period', label: 'BB Period', type: 'integer', defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Bollinger Bands period (Python clamps >= 5).' },
  { key: 'bb_std', deltaKey: 'bb_std', label: 'BB StdDev', type: 'number', defaultValue: 2.0, publicMin: 0.5, publicMax: 10, step: 0.1, pythonExclusiveMin: 0, clampMin: 0.5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'BB StdDev (Python clamps >= 0.5).' },
  { key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (N)', type: 'integer', defaultValue: 15, publicMin: 4, publicMax: 200, step: 1, pythonMin: 1, clampMin: 4, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Donchian breakout period (Python clamps >= 4).' },
  { key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Pump x', type: 'number', defaultValue: 2.0, uiPresetDefault: 2.2, publicMin: 0.5, publicMax: 50, step: 0.1, pythonMin: 0, clampMin: 0.5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Volume / SMA20 mult (Python 2.0 clamped >= 0.5; Delta app.js preset 2.2).' },
  { key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.5, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min body ratio (<= 0 disables).' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 20, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum ADX(14).' },
  { key: 'bbw_max', deltaKey: 'bbw_max', label: 'Max BBW Ceiling', type: 'number', defaultValue: 0.08, publicMin: 0.005, publicMax: 1, step: 0.005, pythonExclusiveMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Max 15-bar (min 3) prior BBW ceiling.' },
  { key: 'squeeze_q', deltaKey: 'squeeze_q', label: 'Squeeze Quantile (>=1 off)', type: 'number', defaultValue: 0.65, publicMin: 0.01, publicMax: 2, step: 0.05, pythonExclusiveMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: '50-bar (min 25) BBW quantile (< 1.0 active).' },
  { key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, publicMin: 0, publicMax: 500, step: 5, pythonMin: 0, clampWhenPositive: 5, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trend EMA filter (<= 0 disables; > 0 clamps >= 5).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.8, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.0012, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 regime alignment.' },
];

const ALT_EMA_WAVE_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'fast_ema', deltaKey: 'fast_ema', label: 'Fast EMA', type: 'integer', defaultValue: 9, publicMin: 2, publicMax: 100, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Fast EMA period (Python clamps >= 2).' },
  { key: 'mid_ema', deltaKey: 'mid_ema', label: 'Pullback EMA', type: 'integer', defaultValue: 21, publicMin: 3, publicMax: 200, step: 1, pythonMin: 1, clampMin: 3, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Pullback EMA period (> fast_ema).' },
  { key: 'slow_ema', deltaKey: 'slow_ema', label: 'Trend EMA', type: 'integer', defaultValue: 50, publicMin: 4, publicMax: 300, step: 5, pythonMin: 1, clampMin: 4, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Slow stack EMA period (> mid_ema).' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum ADX(14).' },
  { key: 'pullback_tol', deltaKey: 'pullback_tol', label: 'Pullback Tol', type: 'number', defaultValue: 0.003, publicMin: 0, publicMax: 0.05, step: 0.001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Non-negative EMA21 pullback tolerance.' },
  { key: 'rsi_long_min', deltaKey: 'rsi_long_min', label: 'RSI Long Min', type: 'number', defaultValue: 42, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive LONG RSI floor.' },
  { key: 'rsi_long_max', deltaKey: 'rsi_long_max', label: 'RSI Long Max', type: 'number', defaultValue: 65, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive LONG RSI ceiling.' },
  { key: 'rsi_short_min', deltaKey: 'rsi_short_min', label: 'RSI Short Min', type: 'number', defaultValue: 35, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive SHORT RSI floor.' },
  { key: 'rsi_short_max', deltaKey: 'rsi_short_max', label: 'RSI Short Max', type: 'number', defaultValue: 58, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Inclusive SHORT RSI ceiling.' },
  { key: 'vol_mult', deltaKey: 'vol_mult', label: 'Volume Mult', type: 'number', defaultValue: 1.0, publicMin: 0, publicMax: 50, step: 0.1, pythonMin: 0, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Volume / SMA20 mult (<= 0 disables).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.5, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.001, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 regime alignment.' },
];

const VOL_OBV_BREAKOUT_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'obv_span', deltaKey: 'obv_span', label: 'OBV EMA Span', type: 'integer', defaultValue: 20, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'First-value-seeded EWM span for OBV EMA (Python clamps >= 2).' },
  { key: 'vol_ma_period', deltaKey: 'vol_ma_period', label: 'RVOL MA Period', type: 'integer', defaultValue: 20, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Volume SMA period (Python clamps >= 2).' },
  { key: 'rvol_min', deltaKey: 'rvol_min', label: 'Min RVOL x', type: 'number', defaultValue: 1.3, publicMin: 0.5, publicMax: 50, step: 0.1, pythonMin: 0, clampMin: 0.5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum RVOL ratio (Python clamps >= 0.5).' },
  { key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, publicMin: 0, publicMax: 500, step: 5, pythonMin: 0, clampWhenPositive: 5, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trend EMA filter (<= 0 disables; > 0 clamps >= 5).' },
  { key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (0=OBV cross)', type: 'integer', defaultValue: 12, publicMin: 0, publicMax: 200, step: 1, pythonMin: 0, clampWhenPositive: 1, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Donchian / OBV rolling breakout period (0 uses OBV EMA cross; 1-2 invalid).' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum ADX(14).' },
  { key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.4, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min body ratio (<= 0 disables).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.6, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.001, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 regime alignment.' },
];

const VOL_VWAP_EXPANSION_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'rvol_min', deltaKey: 'rvol_min', label: 'Min RVOL Burst x', type: 'number', defaultValue: 2.0, publicMin: 1.0, publicMax: 50, step: 0.1, pythonMin: 0, clampMin: 1.0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min relative volume burst (Python clamps >= 1.0).' },
  { key: 'vol_ma_period', deltaKey: 'vol_ma_period', label: 'RVOL MA Period', type: 'integer', defaultValue: 20, publicMin: 2, publicMax: 200, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Volume SMA period (Python clamps >= 2).' },
  { key: 'ema_period', deltaKey: 'ema_period', label: 'EMA Period', type: 'integer', defaultValue: 20, publicMin: 5, publicMax: 200, step: 1, pythonMin: 1, clampMin: 5, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trigger EMA period (Python clamps >= 5).' },
  { key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.5, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min body ratio (<= 0 disables).' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 20, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum ADX(14).' },
  { key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (0=VWAP/EMA cross)', type: 'integer', defaultValue: 10, publicMin: 0, publicMax: 200, step: 1, pythonMin: 0, clampWhenPositive: 1, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Donchian breakout bars (0 uses VWAP/EMA cross only).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.6, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.001, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 regime alignment.' },
];

const VOL_DRYUP_BREAKOUT_FIELDS: readonly DeltaRuleParameterContractField[] = [
  { key: 'dryup_bars', deltaKey: 'dryup_bars', label: 'Dry-Up Bars', type: 'integer', defaultValue: 3, publicMin: 2, publicMax: 30, step: 1, pythonMin: 1, clampMin: 2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Prior bars averaged with min_periods=2 (Python clamps >= 2).' },
  { key: 'dryup_max_ratio', deltaKey: 'dryup_max_ratio', label: 'Max Dry-Up RVOL', type: 'number', defaultValue: 0.65, publicMin: 0.1, publicMax: 2, step: 0.05, pythonExclusiveMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Max prior mean volume / prior SMA20.' },
  { key: 'burst_mult', deltaKey: 'burst_mult', label: 'Impulse RVOL x', type: 'number', defaultValue: 2.4, publicMin: 1.2, publicMax: 50, step: 0.1, pythonMin: 0, clampMin: 1.2, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum breakout bar RVOL (Python clamps >= 1.2).' },
  { key: 'dc_period', deltaKey: 'dc_period', label: 'Breakout Bars (N)', type: 'integer', defaultValue: 15, publicMin: 4, publicMax: 200, step: 1, pythonMin: 1, clampMin: 4, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Donchian breakout period (Python clamps >= 4).' },
  { key: 'body_ratio', deltaKey: 'body_ratio', label: 'Min Body Ratio', type: 'number', defaultValue: 0.45, publicMin: 0, publicMax: 1, step: 0.05, pythonMin: 0, pythonMax: 1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Min body ratio (<= 0 disables).' },
  { key: 'adx_min', deltaKey: 'adx_min', label: 'Min ADX', type: 'number', defaultValue: 18, publicMin: 0, publicMax: 100, step: 1, pythonMin: 0, pythonMax: 100, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Minimum ADX(14).' },
  { key: 'ema_filter', deltaKey: 'ema_filter', label: 'Trend EMA (0=off)', type: 'integer', defaultValue: 50, publicMin: 0, publicMax: 500, step: 5, pythonMin: 0, clampWhenPositive: 5, zeroMeansDisable: true, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'SIGNAL', description: 'Trend EMA filter (<= 0 disables; > 0 clamps >= 5).' },
  { key: 'cost_gate_mult', deltaKey: 'cost_gate_mult', label: 'Cost Gate Multiplier', type: 'number', defaultValue: 1.6, publicMin: -100, publicMax: 1000, step: 0.1, allowZeroToDisable: true, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Minimum ATR/Close relative to rt_cost (<= 0 disables).' },
  { key: 'rt_cost', deltaKey: 'rt_cost', label: 'Round-Trip Cost Fraction', type: 'number', defaultValue: 0.001, publicMin: 0, publicMax: 1, step: 0.0001, pythonMin: 0, allowZeroToDisable: false, allowFalseToDisable: false, scope: 'MACRO_COST', description: 'Round-trip cost fraction.' },
  { key: 'use_4h_trend', deltaKey: 'use_4h_trend', label: 'Use Closed 4h Trend', type: 'boolean', defaultValue: true, allowZeroToDisable: false, allowFalseToDisable: true, scope: 'MACRO_COST', description: 'Require closed 4h EMA50/200 regime alignment.' },
];

export const DELTA_PHASE5_CUSTOM_RULE_PARAMETER_CONTRACTS: Readonly<
  Record<DeltaPhase5CustomRuleId, DeltaRuleParameterContract<DeltaPhase5CustomRuleId>>
> = deepCopyFreeze({
  scalp_vwap_ema: {
    ruleId: 'scalp_vwap_ema',
    fields: SCALP_VWAP_EMA_FIELDS,
    extraAliases: {
      fastEma: 'fast_ema', slowEma: 'slow_ema', trendEma: 'trend_ema', macroEma: 'macro_ema',
      rsiPeriod: 'rsi_period', rsiLongMin: 'rsi_long_min', rsiLongMax: 'rsi_long_max',
      rsiShortMin: 'rsi_short_min', rsiShortMax: 'rsi_short_max',
      pullbackTol: 'pullback_tol', adxMin: 'adx_min', volMult: 'vol_mult', breakoutBars: 'breakout_bars',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  scalp_rsi4_bb: {
    ruleId: 'scalp_rsi4_bb',
    fields: SCALP_RSI4_BB_FIELDS,
    extraAliases: {
      bbPeriod: 'bb_period', bbStd: 'bb_std', rsiPeriod: 'rsi_period', rsiOs: 'rsi_os', rsiOb: 'rsi_ob',
      emaFilter: 'ema_filter', adxMax: 'adx_max', bbTol: 'bb_tol',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  scalp_vol_burst: {
    ruleId: 'scalp_vol_burst',
    fields: SCALP_VOL_BURST_FIELDS,
    extraAliases: {
      dcPeriod: 'dc_period', volMult: 'vol_mult', bodyRatio: 'body_ratio', adxMin: 'adx_min',
      emaFilter: 'ema_filter', squeezeQ: 'squeeze_q',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  scalp_ema_ribbon: {
    ruleId: 'scalp_ema_ribbon',
    fields: SCALP_EMA_RIBBON_FIELDS,
    extraAliases: {
      macroEma: 'macro_ema', adxMin: 'adx_min', volMult: 'vol_mult', breakoutBars: 'breakout_bars',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  meme_liq_snapback: {
    ruleId: 'meme_liq_snapback',
    fields: MEME_LIQ_SNAPBACK_FIELDS,
    extraAliases: {
      bbPeriod: 'bb_period', bbStd: 'bb_std', dcPeriod: 'dc_period', rsiPeriod: 'rsi_period',
      rsiOs: 'rsi_os', rsiOb: 'rsi_ob', wickRatio: 'wick_ratio', emaFilter: 'ema_filter', adxMax: 'adx_max',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  meme_pump_ignition: {
    ruleId: 'meme_pump_ignition',
    fields: MEME_PUMP_IGNITION_FIELDS,
    extraAliases: {
      bbPeriod: 'bb_period', bbStd: 'bb_std', dcPeriod: 'dc_period', volMult: 'vol_mult',
      bodyRatio: 'body_ratio', adxMin: 'adx_min', bbwMax: 'bbw_max', squeezeQ: 'squeeze_q',
      emaFilter: 'ema_filter', costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  alt_ema_wave: {
    ruleId: 'alt_ema_wave',
    fields: ALT_EMA_WAVE_FIELDS,
    extraAliases: {
      fastEma: 'fast_ema', midEma: 'mid_ema', slowEma: 'slow_ema', adxMin: 'adx_min', pullbackTol: 'pullback_tol',
      rsiLongMin: 'rsi_long_min', rsiLongMax: 'rsi_long_max',
      rsiShortMin: 'rsi_short_min', rsiShortMax: 'rsi_short_max', volMult: 'vol_mult',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  vol_obv_breakout: {
    ruleId: 'vol_obv_breakout',
    fields: VOL_OBV_BREAKOUT_FIELDS,
    extraAliases: {
      obvSpan: 'obv_span', volMaPeriod: 'vol_ma_period', rvolMin: 'rvol_min',
      emaFilter: 'ema_filter', dcPeriod: 'dc_period', adxMin: 'adx_min', bodyRatio: 'body_ratio',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  vol_vwap_expansion: {
    ruleId: 'vol_vwap_expansion',
    fields: VOL_VWAP_EXPANSION_FIELDS,
    extraAliases: {
      rvolMin: 'rvol_min', volMaPeriod: 'vol_ma_period', emaPeriod: 'ema_period',
      bodyRatio: 'body_ratio', adxMin: 'adx_min', dcPeriod: 'dc_period',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
  vol_dryup_breakout: {
    ruleId: 'vol_dryup_breakout',
    fields: VOL_DRYUP_BREAKOUT_FIELDS,
    extraAliases: {
      dryupBars: 'dryup_bars', dryupMaxRatio: 'dryup_max_ratio', burstMult: 'burst_mult',
      dcPeriod: 'dc_period', bodyRatio: 'body_ratio', adxMin: 'adx_min', emaFilter: 'ema_filter',
      costGateMult: 'cost_gate_mult', rtCost: 'rt_cost', use4hTrend: 'use_4h_trend',
    },
  },
});

export const DELTA_BUILTIN_PARAMETER_CONTRACTS: Readonly<
  Record<DeltaBuiltinStrategyId, DeltaRuleParameterContract<DeltaBuiltinStrategyId>>
> = deepCopyFreeze({
  supertrend_ema_rsi: { ruleId: 'supertrend_ema_rsi', fields: [], extraAliases: {} },
  bollinger_volume_breakout: { ruleId: 'bollinger_volume_breakout', fields: [], extraAliases: {} },
  vwap_ema_pullback: { ruleId: 'vwap_ema_pullback', fields: [], extraAliases: {} },
  donchian_atr_breakout: { ruleId: 'donchian_atr_breakout', fields: [], extraAliases: {} },
  ema_macd_trend: { ruleId: 'ema_macd_trend', fields: [], extraAliases: {} },
  keltner_squeeze_momentum: { ruleId: 'keltner_squeeze_momentum', fields: [], extraAliases: {} },
  supertrend_donchian_trend: { ruleId: 'supertrend_donchian_trend', fields: [], extraAliases: {} },
});

export const DELTA_ALL_RULE_PARAMETER_CONTRACTS: Readonly<
  Record<DeltaAllRuleId, DeltaRuleParameterContract<DeltaAllRuleId>>
> = deepCopyFreeze({
  ...DELTA_FOUR_RULE_PARAMETER_CONTRACTS,
  ...DELTA_PHASE4A_RULE_PARAMETER_CONTRACTS,
  ...DELTA_PHASE4B_RULE_PARAMETER_CONTRACTS,
  ...DELTA_PHASE5_CUSTOM_RULE_PARAMETER_CONTRACTS,
  ...DELTA_BUILTIN_PARAMETER_CONTRACTS,
});

/**
 * Shared authoritative parameter normalizer supporting both `PYTHON_SOURCE` clamping parity
 * and strict `PUBLIC_CATALOG` API domain enforcement across all implemented Delta rules.
 */
export function normalizeDeltaRuleFromContract<T extends Readonly<Record<string, unknown>>>(
  ruleId: DeltaAllRuleId,
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): T {
  const contract = DELTA_ALL_RULE_PARAMETER_CONTRACTS[ruleId];
  const canonicalKeys = new Set(contract.fields.map((f) => f.key));
  const mapped = resolveDeltaRawParams(raw, contract.extraAliases, canonicalKeys, ruleId);
  const out: Record<string, unknown> = {};

  for (const field of contract.fields) {
    const supplied = mapped[field.key];
    if (field.type === 'boolean') {
      out[field.key] = coerceDeltaBool(supplied, field.key, field.defaultValue as boolean);
      continue;
    }

    const num =
      field.type === 'integer'
        ? coerceDeltaInt(supplied, field.key, field.defaultValue as number)
        : coerceDeltaFiniteNumber(supplied, field.key, field.defaultValue as number);

    if (mode === 'PUBLIC_CATALOG') {
      if (field.publicMin !== undefined && num < field.publicMin) {
        throw new Error(`PUBLIC_CATALOG_PARAM_OUT_OF_RANGE(${field.key}): ${num} < ${field.publicMin}`);
      }
      if (field.publicMax !== undefined && num > field.publicMax) {
        throw new Error(`PUBLIC_CATALOG_PARAM_OUT_OF_RANGE(${field.key}): ${num} > ${field.publicMax}`);
      }
    } else {
      if (field.pythonMin !== undefined && num < field.pythonMin) {
        throw new Error(`INVALID_DELTA_PARAM(${field.key}): ${num} < ${field.pythonMin}`);
      }
      if (field.pythonExclusiveMin !== undefined && num <= field.pythonExclusiveMin) {
        throw new Error(`INVALID_DELTA_PARAM(${field.key}): ${num} <= ${field.pythonExclusiveMin}`);
      }
      if (field.pythonMax !== undefined && num > field.pythonMax) {
        throw new Error(`INVALID_DELTA_PARAM(${field.key}): ${num} > ${field.pythonMax}`);
      }
    }

    let resolved = num;
    if (field.zeroMeansDisable) {
      resolved = resolved > 0 ? Math.max(field.clampWhenPositive ?? 1, resolved) : 0;
    } else if (field.clampMin !== undefined) {
      resolved = Math.max(field.clampMin, resolved);
    }
    out[field.key] = resolved;
  }

  if (
    ruleId === 'ema_cross' ||
    ruleId === 'macd_cross' ||
    ruleId === 'ema_swing_4h' ||
    ruleId === 'ema_pullback_scalp'
  ) {
    const fast = out['fast_ema'] as number;
    const slow = out['slow_ema'] as number;
    if (mode === 'PUBLIC_CATALOG' && slow <= fast) {
      throw new Error(`PUBLIC_CATALOG_PARAM_RELATION(${ruleId}): slow_ema (${slow}) must be > fast_ema (${fast})`);
    }
    out['slow_ema'] = Math.max(fast + 1, slow);
  } else if (ruleId === 'scalp_vwap_ema') {
    const fast = out['fast_ema'] as number;
    const rawSlow = out['slow_ema'] as number;
    const rawTrend = out['trend_ema'] as number;
    if (mode === 'PUBLIC_CATALOG') {
      if (rawSlow <= fast) {
        throw new Error(`PUBLIC_CATALOG_PARAM_RELATION(scalp_vwap_ema): slow_ema (${rawSlow}) must be > fast_ema (${fast})`);
      }
      if (rawTrend <= rawSlow) {
        throw new Error(`PUBLIC_CATALOG_PARAM_RELATION(scalp_vwap_ema): trend_ema (${rawTrend}) must be > slow_ema (${rawSlow})`);
      }
    }
    const slow = Math.max(fast + 1, rawSlow);
    out['slow_ema'] = slow;
    out['trend_ema'] = Math.max(slow + 1, rawTrend);
  } else if (ruleId === 'scalp_ema_ribbon') {
    const e1 = out['ema1'] as number;
    const raw2 = out['ema2'] as number;
    const raw3 = out['ema3'] as number;
    const raw4 = out['ema4'] as number;
    if (mode === 'PUBLIC_CATALOG') {
      if (raw2 <= e1 || raw3 <= raw2 || raw4 <= raw3) {
        throw new Error(
          `PUBLIC_CATALOG_PARAM_RELATION(scalp_ema_ribbon): requires ema1 (${e1}) < ema2 (${raw2}) < ema3 (${raw3}) < ema4 (${raw4})`,
        );
      }
    }
    const e2 = Math.max(e1 + 1, raw2);
    const e3 = Math.max(e2 + 1, raw3);
    out['ema2'] = e2;
    out['ema3'] = e3;
    out['ema4'] = Math.max(e3 + 1, raw4);
  } else if (ruleId === 'alt_ema_wave') {
    const fast = out['fast_ema'] as number;
    const rawMid = out['mid_ema'] as number;
    const rawSlow = out['slow_ema'] as number;
    if (mode === 'PUBLIC_CATALOG') {
      if (rawMid <= fast || rawSlow <= rawMid) {
        throw new Error(
          `PUBLIC_CATALOG_PARAM_RELATION(alt_ema_wave): requires fast_ema (${fast}) < mid_ema (${rawMid}) < slow_ema (${rawSlow})`,
        );
      }
    }
    const mid = Math.max(fast + 1, rawMid);
    out['mid_ema'] = mid;
    out['slow_ema'] = Math.max(mid + 1, rawSlow);
  } else if (ruleId === 'vol_obv_breakout') {
    const dc = out['dc_period'] as number;
    if (dc > 0 && dc < 3) {
      const prefix = mode === 'PUBLIC_CATALOG' ? 'PUBLIC_CATALOG_PARAM_OUT_OF_RANGE' : 'INVALID_DELTA_PARAM';
      throw new Error(`${prefix}(dc_period): ${dc} must be 0 or >= 3 (Python rolling min_periods=3)`);
    }
  } else if (ruleId === 'session_orb_breakout') {
    const start = out['session_start_utc'] as number;
    const end = out['session_end_utc'] as number;
    if (!(0 <= start && start < end && end <= 24)) {
      throw new Error(`INVALID_DELTA_SESSION_WINDOW(session_orb_breakout): requires 0 <= ${start} < ${end} <= 24 UTC`);
    }
  }

  return deepCopyFreeze(out) as T;
}
