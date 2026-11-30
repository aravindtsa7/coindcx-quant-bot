import { describe, expect, it } from 'vitest';
import {
  FUTURES_STRATEGY_DEFAULTS,
  PHASE10_STRATEGY_DEFINITIONS,
  RESEARCH_CAPABILITY_CONTRACT,
  RESEARCH_STRATEGY_DEFINITIONS,
  STRATEGY_CATALOG,
  assertTemplateExecutable,
  assertTemplateOfflineEvaluatable,
  getStrategyCatalogEntry,
  listDeltaBuiltinTemplates,
  listDeltaCustomRuleTemplates,
  listExistingImplementations,
  listOfflineParityImplementations,
  listPlannedTemplates,
  normalizeStrategyParameterAliases,
  resolveDeltaBuiltinTemplateId,
  resolveDeltaRuleTemplateId,
  validateCatalogParameters,
  validateResearchSignalParameters,
} from '../../../src/strategies';

const ORIGINAL_TEN_IDS = [
  'ema-trend',
  'rsi-momentum',
  'atr-breakout',
  'multi-timeframe-trend',
  'supertrend',
  'vwap-mean-reversion',
  'liquidity_sweep_sfp',
  'liquidity_sweep_mss',
  'vol_climax_reversal',
  'bb_squeeze_adx',
] as const;

const DELTA_CUSTOM_RULE_TYPES = [
  'session_orb_breakout',
  'ema_macd_pullback',
  'liquidity_sweep_sfp',
  'liquidity_sweep_mss',
  'ema_cross',
  'supertrend',
  'rsi_reversal',
  'bollinger_breakout',
  'macd_cross',
  'bb_squeeze_adx',
  'supertrend_ema_pullback',
  'donchian_adx_breakout',
  'ema_swing_4h',
  'keltner_momentum',
  'bb_squeeze_quick_tp',
  'ema_pullback_scalp',
  'bb_rsi_snapback',
  'vwap_st_burst',
  'scalp_vwap_ema',
  'scalp_rsi4_bb',
  'scalp_vol_burst',
  'scalp_ema_ribbon',
  'meme_liq_snapback',
  'meme_pump_ignition',
  'alt_ema_wave',
  'vol_obv_breakout',
  'vol_climax_reversal',
  'vol_vwap_expansion',
  'vol_dryup_breakout',
] as const;

const DELTA_BUILTIN_NAMES = [
  'supertrend_ema_rsi',
  'bollinger_volume_breakout',
  'vwap_ema_pullback',
  'donchian_atr_breakout',
  'ema_macd_trend',
  'keltner_squeeze_momentum',
  'supertrend_donchian_trend',
] as const;

const DELTA_PHASE4A_RULES = new Set([
  'ema_cross',
  'supertrend',
  'rsi_reversal',
  'bollinger_breakout',
  'macd_cross',
  'ema_macd_pullback',
  'session_orb_breakout',
]);

const DELTA_PHASE4B_RULES = new Set([
  'bb_squeeze_quick_tp',
  'supertrend_ema_pullback',
  'donchian_adx_breakout',
  'ema_swing_4h',
  'keltner_momentum',
  'ema_pullback_scalp',
  'bb_rsi_snapback',
  'vwap_st_burst',
]);

const DELTA_PHASE5_CUSTOM_RULES = new Set([
  'scalp_vwap_ema',
  'scalp_rsi4_bb',
  'scalp_vol_burst',
  'scalp_ema_ribbon',
  'meme_liq_snapback',
  'meme_pump_ignition',
  'alt_ema_wave',
  'vol_obv_breakout',
  'vol_vwap_expansion',
  'vol_dryup_breakout',
]);

describe('Versioned Strategy Catalog Contract (Phase 1 -> Phase 5)', () => {
  it('assigns unique canonical template IDs, stable semantic versions, and deterministic immutable metadata', () => {
    const ids = STRATEGY_CATALOG.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(STRATEGY_CATALOG.length);

    const defIds = STRATEGY_CATALOG.map((entry) => entry.kernelIdentity.definitionId);
    expect(new Set(defIds).size).toBe(STRATEGY_CATALOG.length);

    expect(Object.isFrozen(STRATEGY_CATALOG)).toBe(true);
    for (const entry of STRATEGY_CATALOG) {
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/);
      expect(entry.familyId.length).toBeGreaterThan(0);
      expect(entry.sourceFileRef.length).toBeGreaterThan(0);
      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry.parameters)).toBe(true);
    }

    const firstSnapshot = JSON.stringify(STRATEGY_CATALOG);
    const secondSnapshot = JSON.stringify(STRATEGY_CATALOG);
    expect(secondSnapshot).toBe(firstSnapshot);
  });

  it('preserves all 10 original CoinDCX strategy identities, defaults, Phase 10 frozen catalog, and runtime registry', () => {
    const existing = listExistingImplementations();
    expect(existing).toHaveLength(10);
    expect(new Set(existing.map((e) => e.id))).toEqual(new Set(ORIGINAL_TEN_IDS));
    expect(new Set(existing.map((e) => e.kernelIdentity.definitionId))).toEqual(
      new Set(RESEARCH_STRATEGY_DEFINITIONS.map((d) => d.strategyId)),
    );

    const phase10CatalogEntries = existing.filter((e) => e.legacyCompatibility.preservesPhase10Contract);
    expect(phase10CatalogEntries).toHaveLength(4);
    expect(PHASE10_STRATEGY_DEFINITIONS).toHaveLength(4);
    expect(new Set(phase10CatalogEntries.map((e) => e.kernelIdentity.definitionId))).toEqual(
      new Set(PHASE10_STRATEGY_DEFINITIONS.map((d) => d.strategyId)),
    );

    // Original four futures-event v1 defaults remain byte-for-byte consistent with FUTURES_STRATEGY_DEFAULTS
    for (const [id, expectedDefaults] of Object.entries(FUTURES_STRATEGY_DEFAULTS)) {
      const validation = validateCatalogParameters(id, {});
      expect(validation.ok).toBe(true);
      if (validation.ok) {
        for (const [k, v] of Object.entries(expectedDefaults)) {
          expect(validation.normalized[k]).toBe(v);
        }
        expect(validation.normalized['rtCost']).toBe(0.0018);
      }
    }
  });

  it('represents all 29 Delta custom rules and 7 Delta built-in entries, with v2 parity revisions for overlapping rules', () => {
    const deltaCustom = listDeltaCustomRuleTemplates();
    const deltaBuiltin = listDeltaBuiltinTemplates();

    expect(new Set(deltaCustom.map((e) => e.sourceRuleId))).toEqual(new Set(DELTA_CUSTOM_RULE_TYPES));
    expect(new Set(deltaBuiltin.map((e) => e.sourceRuleId))).toEqual(new Set(DELTA_BUILTIN_NAMES));

    for (const ruleType of DELTA_CUSTOM_RULE_TYPES) {
      const templateId = resolveDeltaRuleTemplateId(ruleType);
      expect(templateId).toBeDefined();
      const entry = getStrategyCatalogEntry(templateId!);
      expect(entry?.sourceProject).toBe('delta-futures-bot');
      expect(entry?.sourceRuleId).toBe(ruleType);
      expect(entry?.sourceFileRef).toContain('strategies.py:');
      const expectedStatus =
        ruleType === 'liquidity_sweep_sfp' ||
        ruleType === 'liquidity_sweep_mss' ||
        ruleType === 'vol_climax_reversal' ||
        ruleType === 'bb_squeeze_adx' ||
        DELTA_PHASE4A_RULES.has(ruleType) ||
        DELTA_PHASE4B_RULES.has(ruleType) ||
        DELTA_PHASE5_CUSTOM_RULES.has(ruleType)
          ? 'IMPLEMENTED_OFFLINE_ONLY'
          : 'PLANNED_TEMPLATE';
      expect(entry?.implementationStatus).toBe(expectedStatus);
    }

    for (const builtinName of DELTA_BUILTIN_NAMES) {
      const templateId = resolveDeltaBuiltinTemplateId(builtinName);
      expect(templateId).toBe(builtinName);
      const entry = getStrategyCatalogEntry(templateId!);
      expect(entry?.origin).toBe('DELTA_BUILTIN');
      expect(entry?.sourceRuleId).toBe(builtinName);
      expect(entry?.implementationStatus).toBe('IMPLEMENTED_OFFLINE_ONLY');
      expect(entry?.parityStatus).toBe('PARITY_VERIFIED');
      expect(entry?.executionPolicyCompatibility.coindcxDefaultPolicy).toBe(false);
    }

    // All 36 Delta strategies (4 overlapping v2 + 7 Phase 4A + 8 Phase 4B + 10 Phase 5 custom + 7 Delta built-ins) are offline-only alongside 10 CoinDCX existing
    expect(listOfflineParityImplementations().map((e) => e.id).sort()).toEqual([
      'alt_ema_wave',
      'bb_rsi_snapback',
      'bb_squeeze_adx@2.0.0-delta',
      'bb_squeeze_quick_tp',
      'bollinger_breakout',
      'bollinger_volume_breakout',
      'delta_supertrend',
      'donchian_adx_breakout',
      'donchian_atr_breakout',
      'ema_cross',
      'ema_macd_pullback',
      'ema_macd_trend',
      'ema_pullback_scalp',
      'ema_swing_4h',
      'keltner_momentum',
      'keltner_squeeze_momentum',
      'liquidity_sweep_mss@2.0.0-delta',
      'liquidity_sweep_sfp@2.0.0-delta',
      'macd_cross',
      'meme_liq_snapback',
      'meme_pump_ignition',
      'rsi_reversal',
      'scalp_ema_ribbon',
      'scalp_rsi4_bb',
      'scalp_vol_burst',
      'scalp_vwap_ema',
      'session_orb_breakout',
      'supertrend_donchian_trend',
      'supertrend_ema_pullback',
      'supertrend_ema_rsi',
      'vol_climax_reversal@2.0.0-delta',
      'vol_dryup_breakout',
      'vol_obv_breakout',
      'vol_vwap_expansion',
      'vwap_ema_pullback',
      'vwap_st_burst',
    ]);
    for (const phase4And5Id of [
      'ema_cross',
      'delta_supertrend',
      'rsi_reversal',
      'bollinger_breakout',
      'macd_cross',
      'ema_macd_pullback',
      'session_orb_breakout',
      'bb_squeeze_quick_tp',
      'supertrend_ema_pullback',
      'donchian_adx_breakout',
      'ema_swing_4h',
      'keltner_momentum',
      'ema_pullback_scalp',
      'bb_rsi_snapback',
      'vwap_st_burst',
      ...DELTA_PHASE5_CUSTOM_RULES,
      ...DELTA_BUILTIN_NAMES,
    ]) {
      const entry = getStrategyCatalogEntry(phase4And5Id)!;
      expect(entry.implementationStatus).toBe('IMPLEMENTED_OFFLINE_ONLY');
      expect(entry.parityStatus).toBe('PARITY_VERIFIED');
      expect(entry.lifecycle).toEqual({
        algorithmImplemented: true,
        signalParityVerified: true,
        offlineEvaluationEligible: true,
        dashboardIntegrationAvailable: false,
        backtestIntegrationAvailable: false,
        paperIntegrationAvailable: false,
      });
      expect(entry.executionPolicyCompatibility.coindcxDefaultPolicy).toBe(false);
    }
    for (const overlappingId of ['liquidity_sweep_sfp', 'liquidity_sweep_mss', 'vol_climax_reversal', 'bb_squeeze_adx']) {
      const v1 = getStrategyCatalogEntry(overlappingId);
      const v2 = getStrategyCatalogEntry(`${overlappingId}@2.0.0-delta`);
      expect(v1?.implementationStatus).toBe('EXISTING_IMPLEMENTATION');
      expect(v1?.parityStatus).toBe('IMPLEMENTED_PARITY_UNVERIFIED');
      expect(v2?.implementationStatus).toBe('IMPLEMENTED_OFFLINE_ONLY');
      expect(v2?.parityStatus).toBe('PARITY_VERIFIED');
      expect(v2?.lifecycle).toEqual({
        algorithmImplemented: true,
        signalParityVerified: true,
        offlineEvaluationEligible: true,
        dashboardIntegrationAvailable: false,
        backtestIntegrationAvailable: false,
        paperIntegrationAvailable: false,
      });
      expect(v2?.legacyCompatibility.supersedesTemplateId).toBe(overlappingId);
      expect(v2?.executionPolicyCompatibility.coindcxDefaultPolicy).toBe(false);
      expect(v2?.executionPolicyCompatibility.supportsHoldSignalOnZero).toBe(true);
    }

    // F08 check: zero-disable metadata accurately distinguishes true 0-off parameters vs real numeric thresholds
    const sfpV2 = getStrategyCatalogEntry('liquidity_sweep_sfp@2.0.0-delta')!;
    expect(sfpV2.parameters.find((p) => p.key === 'cost_gate_mult')?.allowZeroToDisable).toBe(false);
    expect(sfpV2.parameters.find((p) => p.key === 'max_pierce_atr')?.allowZeroToDisable).toBe(false);
    const vcV2 = getStrategyCatalogEntry('vol_climax_reversal@2.0.0-delta')!;
    expect(vcV2.parameters.find((p) => p.key === 'ema_filter')?.allowZeroToDisable).toBe(true);
    expect(vcV2.parameters.find((p) => p.key === 'cost_gate_mult')?.allowZeroToDisable).toBe(true);
    expect(vcV2.parameters.find((p) => p.key === 'wick_ratio')?.allowZeroToDisable).toBe(false);

    // Phase 4B verified preset variant preserves shared kernel provenance while carrying independent parity proof
    const quickTp = getStrategyCatalogEntry('bb_squeeze_quick_tp');
    expect(quickTp?.kernelIdentity.sharedKernelFamily).toBe('bb_squeeze_adx');
    expect(quickTp?.kernelIdentity.isPresetVariant).toBe(true);
    expect(quickTp?.implementationStatus).toBe('IMPLEMENTED_OFFLINE_ONLY');
    expect(quickTp?.parityStatus).toBe('PARITY_VERIFIED');

    // SuperTrend + Donchian built-in declares explicit exit signal capability
    expect(getStrategyCatalogEntry('supertrend_donchian_trend')?.kernelIdentity.supportsExitSignal).toBe(true);
  });

  it('prevents supertrend collision while preserving Delta sourceRuleId metadata', () => {
    const coindcxSupertrend = getStrategyCatalogEntry('supertrend');
    const deltaSupertrend = getStrategyCatalogEntry('delta_supertrend');

    expect(coindcxSupertrend).toBeDefined();
    expect(deltaSupertrend).toBeDefined();
    expect(coindcxSupertrend?.implementationStatus).toBe('EXISTING_IMPLEMENTATION');
    expect(coindcxSupertrend?.kernelIdentity.definitionId).toBe('SUPERTREND');
    expect(coindcxSupertrend?.sourceRuleId).toBeNull();

    expect(deltaSupertrend?.implementationStatus).toBe('IMPLEMENTED_OFFLINE_ONLY');
    expect(deltaSupertrend?.parityStatus).toBe('PARITY_VERIFIED');
    expect(deltaSupertrend?.kernelIdentity.definitionId).toBe('DELTA_SUPERTREND');
    expect(deltaSupertrend?.sourceRuleId).toBe('supertrend');
    expect(resolveDeltaRuleTemplateId('supertrend')).toBe('delta_supertrend');
  });

  it('normalizes snake_case aliases, rejects conflicting aliases, and preserves explicit false and zero values', () => {
    const mapped = normalizeStrategyParameterAliases('liquidity_sweep_sfp', {
      swing_lookback: 18,
      use_cost_gate: false,
      cost_gate_mult: 0,
      rt_cost: 0,
      use_4h_trend: false,
    });
    expect(mapped).toEqual({
      swingLookback: 18,
      useCostGate: false,
      costGateMult: 0,
      rtCost: 0,
      use4hTrend100: false,
    });

    expect(() =>
      normalizeStrategyParameterAliases('liquidity_sweep_sfp', {
        swing_lookback: 18,
        swingLookback: 24,
      }),
    ).toThrow(/Conflicting alias parameter/);

    // Explicit false override must not fall back to true default
    const bbFalse = validateCatalogParameters('bb_squeeze_adx', {
      adx_rising: false,
      use_4h_trend: false,
      cost_gate_mult: 0,
      body_ratio: 0,
      rt_cost: 0,
    });
    expect(bbFalse.ok).toBe(true);
    if (bbFalse.ok) {
      expect(bbFalse.normalized['adxRising']).toBe(false);
      expect(bbFalse.normalized['use4hTrend200']).toBe(false);
      expect(bbFalse.normalized['costGateMult']).toBe(0);
      expect(bbFalse.normalized['bodyRatio']).toBe(0);
      expect(bbFalse.normalized['rtCost']).toBe(0);
      expect(bbFalse.explicitOverrides).toEqual({
        adxRising: false,
        use4hTrend200: false,
        costGateMult: 0,
        bodyRatio: 0,
        rtCost: 0,
      });
      expect(bbFalse.appliedDefaults['volMult']).toBe(1.3);
    }

    // Explicit zero/false and alias handling on Delta v2 templates
    const deltaZero = validateCatalogParameters('vol_climax_reversal@2.0.0-delta', {
      ema_filter: 0,
      wick_ratio: 0,
      cost_gate_mult: 0,
      adx_max: 100,
      volMaPeriod: 10,
      rsiOs: 35,
      rsiOb: 65,
      use4hTrend: false,
    });
    expect(deltaZero.ok).toBe(true);
    if (deltaZero.ok) {
      expect(deltaZero.normalized['ema_filter']).toBe(0);
      expect(deltaZero.normalized['wick_ratio']).toBe(0);
      expect(deltaZero.normalized['cost_gate_mult']).toBe(0);
      expect(deltaZero.normalized['adx_max']).toBe(100);
      expect(deltaZero.normalized['vol_ma_period']).toBe(10);
      expect(deltaZero.normalized['rsi_os']).toBe(35);
      expect(deltaZero.normalized['rsi_ob']).toBe(65);
      expect(deltaZero.normalized['use_4h_trend']).toBe(false);
    }

    const bbDisabled = validateCatalogParameters('bb_squeeze_adx@2.0.0-delta', {
      squeezeQ: 1.0,
      bbwExpanding: false,
      adxRising: false,
      bodyRatio: 0,
      emaFilter: 0,
      costGateMult: 0,
      use4hTrend: false,
    });
    expect(bbDisabled.ok).toBe(true);
    if (bbDisabled.ok) {
      expect(bbDisabled.normalized['squeeze_q']).toBe(1);
      expect(bbDisabled.normalized['bbw_expanding']).toBe(false);
      expect(bbDisabled.normalized['adx_rising']).toBe(false);
      expect(bbDisabled.normalized['use_4h_trend']).toBe(false);
    }
  });

  it('rejects unknown parameters, invalid values, execution/risk key mixing, unsupported templates, and keeps Delta v2 offline-only', () => {
    expect(validateCatalogParameters('nonexistent_strategy', {}).ok).toBe(false);
    expect(() => assertTemplateExecutable('nonexistent_strategy')).toThrow(/UNSUPPORTED_TEMPLATE/);

    expect(listPlannedTemplates()).toHaveLength(0);
    expect(listOfflineParityImplementations()).toHaveLength(36);
    for (const offlineOnly of listOfflineParityImplementations()) {
      expect(() => assertTemplateExecutable(offlineOnly.id)).toThrow(/OFFLINE_ONLY_TEMPLATE_NOT_PUBLICLY_ACTIVE/);
      expect(assertTemplateOfflineEvaluatable(offlineOnly.id).id).toBe(offlineOnly.id);
    }
    for (const existing of listExistingImplementations()) {
      expect(assertTemplateExecutable(existing.id).id).toBe(existing.id);
      expect(assertTemplateOfflineEvaluatable(existing.id).id).toBe(existing.id);
    }

    expect(validateCatalogParameters('ema_cross', { unknown_param: 1 }).ok).toBe(false);
    expect(validateCatalogParameters('ema_cross', { fast_ema: 9.5 }).ok).toBe(false);
    expect(validateCatalogParameters('ema_cross', { rsi_ob: Number.POSITIVE_INFINITY }).ok).toBe(false);
    expect(validateCatalogParameters('ema_cross', { rsi_ob: 150 }).ok).toBe(false);

    // Source signal parameters must remain separate from execution & risk settings
    const mixed = validateResearchSignalParameters('ema_cross', { leverage: 10, stopLossMode: 'ATR', capitalInr: 5000 });
    expect(mixed.ok).toBe(false);
    if (!mixed.ok) {
      expect(mixed.errors.some((e) => e.includes('Execution/risk configuration key'))).toBe(true);
    }
  });

  it('publishes capability boundaries including 45m timeframe, 1-20x cap, live lock, inline drawer, and unavailable provider datasets', () => {
    expect(RESEARCH_CAPABILITY_CONTRACT.supportedTimeframes).toEqual(['1m', '3m', '5m', '15m', '30m', '45m', '1h', '2h', '4h']);
    expect(RESEARCH_CAPABILITY_CONTRACT.supportedTimeframesMinutes).toEqual([1, 3, 5, 15, 30, 45, 60, 120, 240]);
    expect(RESEARCH_CAPABILITY_CONTRACT.leverageRange).toEqual({ min: 1, max: 20 });
    expect(RESEARCH_CAPABILITY_CONTRACT.liveTradingLocked).toBe(true);
    expect(RESEARCH_CAPABILITY_CONTRACT.offlineZeroCdnCsp).toBe(true);
    expect(RESEARCH_CAPABILITY_CONTRACT.advancedSettingsLayout).toBe('INLINE_COLLAPSIBLE_DRAWER');
    expect(RESEARCH_CAPABILITY_CONTRACT.capabilities.markPriceTriggers.status).toBe('UNAVAILABLE_UNVERIFIED_DATASET');
    expect(RESEARCH_CAPABILITY_CONTRACT.capabilities.historicalFundingFeed.status).toBe('UNAVAILABLE_UNVERIFIED_DATASET');
    expect(RESEARCH_CAPABILITY_CONTRACT.capabilities.leverageAbove20x.status).toBe('DEFERRED_UNSUPPORTED');
    expect(RESEARCH_CAPABILITY_CONTRACT.capabilities.sharedCapitalPortfolio.status).toBe('DEFERRED_UNSUPPORTED');
    expect(RESEARCH_CAPABILITY_CONTRACT.capabilities.autonomousPaperOrLiveRunner.status).toBe('DEFERRED_UNSUPPORTED');
  });
});
