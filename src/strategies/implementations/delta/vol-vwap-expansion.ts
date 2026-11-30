import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaRvol,
  deltaUtcDayVwap,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaValue,
} from '../../core/delta-indicators';
import {
  type DeltaParameterValidationMode,
  normalizeDeltaRuleFromContract,
} from '../../core/delta-parameter-contracts';
import {
  StreamingAdx,
  StreamingAtr,
  StreamingRollingExtremum,
  StreamingRvol,
  StreamingSeededEwm,
  StreamingUtcDayVwap,
  buildDeltaSignalEvents,
  createMacroAwareOfflineIncrementalRunner,
  deltaSignalFromConditions,
  resolveAuthenticClosed4hMacroSource,
  type MacroRegimeFlags,
} from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID = 'vol_vwap_expansion' as const;
export const DELTA_VOL_VWAP_EXPANSION_RULE_ID = 'vol_vwap_expansion' as const;
export const DELTA_VOL_VWAP_EXPANSION_VERSION = '1.0.0' as const;

export type DeltaVolVwapExpansionParams = {
  readonly rvol_min: number;
  readonly vol_ma_period: number;
  readonly ema_period: number;
  readonly body_ratio: number;
  readonly adx_min: number;
  readonly dc_period: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaVolVwapExpansionIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly vwap: readonly DeltaValue[];
  readonly emaSeries: readonly DeltaValue[];
  readonly rvol: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaVolVwapExpansionParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaVolVwapExpansionParams {
  return normalizeDeltaRuleFromContract<DeltaVolVwapExpansionParams>(DELTA_VOL_VWAP_EXPANSION_RULE_ID, raw, mode);
}

function evaluateVolVwapExpansionBar(
  candle: DeltaCandle,
  prevClose: DeltaValue,
  vw: DeltaValue,
  prevVw: DeltaValue,
  emaVal: DeltaValue,
  prevEmaVal: DeltaValue,
  rv: DeltaValue,
  adxVal: DeltaValue,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaVolVwapExpansionParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const crossOrBelowPrevVwap = isFiniteNumber(prevClose) && isFiniteNumber(prevVw) && prevClose <= prevVw;
  const crossOrBelowPrevEma = isFiniteNumber(prevClose) && isFiniteNumber(prevEmaVal) && prevClose <= prevEmaVal;
  const crossOrAbovePrevVwap = isFiniteNumber(prevClose) && isFiniteNumber(prevVw) && prevClose >= prevVw;
  const crossOrAbovePrevEma = isFiniteNumber(prevClose) && isFiniteNumber(prevEmaVal) && prevClose >= prevEmaVal;

  const brkL =
    p.dc_period > 0
      ? (isFiniteNumber(dcHighVal) && candle.close > dcHighVal) || crossOrBelowPrevVwap || crossOrBelowPrevEma
      : crossOrBelowPrevVwap || crossOrBelowPrevEma;
  const brkS =
    p.dc_period > 0
      ? (isFiniteNumber(dcLowVal) && candle.close < dcLowVal) || crossOrAbovePrevVwap || crossOrAbovePrevEma
      : crossOrAbovePrevVwap || crossOrAbovePrevEma;

  const range = candle.high - candle.low;
  const bodyOk = p.body_ratio > 0 ? range > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * range : true;
  const rvolOk = isFiniteNumber(rv) && rv >= p.rvol_min;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;

  const rawLong =
    isFiniteNumber(vw) &&
    isFiniteNumber(emaVal) &&
    candle.close > vw &&
    candle.close > emaVal &&
    candle.close > candle.open &&
    brkL &&
    rvolOk &&
    bodyOk &&
    adxOk;
  const rawShort =
    isFiniteNumber(vw) &&
    isFiniteNumber(emaVal) &&
    candle.close < vw &&
    candle.close < emaVal &&
    candle.close < candle.open &&
    brkS &&
    rvolOk &&
    bodyOk &&
    adxOk;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && candle.close > 0 && atrVal / candle.close >= p.cost_gate_mult * p.rt_cost
      : true;

  return {
    rawLong,
    rawShort,
    condLong: rawLong && costOk && t4L,
    condShort: rawShort && costOk && t4S,
  };
}

/**
 * Offline batch evaluator for Delta `vol_vwap_expansion` (`strategies.py:L1586-L1629`).
 */
export function evaluateDeltaVolVwapExpansionStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaVolVwapExpansionParams,
  DeltaVolVwapExpansionIndicators,
  typeof DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID,
  typeof DELTA_VOL_VWAP_EXPANSION_RULE_ID,
  typeof DELTA_VOL_VWAP_EXPANSION_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaVolVwapExpansionParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const vwap = deltaUtcDayVwap(candles);
  const emaSeries = deltaEma(closes, p.ema_period);
  const rvol = deltaRvol(candles, p.vol_ma_period);
  const adx14 = deltaAdx(candles, 14).adx;
  const dc = p.dc_period > 0 ? deltaDonchian(candles, p.dc_period) : null;
  const dcHigh = dc ? dc.dcHigh : new Array<DeltaValue>(len).fill(null);
  const dcLow = dc ? dc.dcLow : new Array<DeltaValue>(len).fill(null);
  const atr14 = p.cost_gate_mult > 0 ? deltaAtr(candles, 14) : new Array<DeltaValue>(len).fill(null);
  const costAllowed = deltaInlineCostGate(candles, {
    rtCost: p.rt_cost,
    multiplier: p.cost_gate_mult,
    enabled: p.cost_gate_mult > 0,
  });

  const macroGapPolicy = options.macroGapPolicy ?? 'ALLOW_GAPS';
  const rawBars4h =
    options.bars4h !== undefined
      ? resolveAuthenticClosed4hMacroSource(options.bars4h, macroGapPolicy).bars4h
      : undefined;

  const macro = p.use_4h_trend
    ? deltaClosed4hRegime(candles, {
        htfMinutes: tfMin,
        ...(rawBars4h !== undefined ? { bars4h: rawBars4h } : {}),
        gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS',
        macroGapPolicy,
      })
    : null;

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  const condLong = new Array<boolean>(len);
  const condShort = new Array<boolean>(len);

  for (let i = 0; i < len; i++) {
    const reg = macro ? macro[i]! : { allowLong100: true, allowShort100: true, allowLong200: true, allowShort200: true };
    const r = evaluateVolVwapExpansionBar(
      candles[i]!,
      i > 0 ? candles[i - 1]!.close : null,
      vwap[i] ?? null,
      i > 0 ? (vwap[i - 1] ?? null) : null,
      emaSeries[i] ?? null,
      i > 0 ? (emaSeries[i - 1] ?? null) : null,
      rvol[i] ?? null,
      adx14[i] ?? null,
      dcHigh[i] ?? null,
      dcLow[i] ?? null,
      atr14[i] ?? null,
      reg,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]! && reg.allowLong200;
    condShort[i] = r.rawShort && costAllowed[i]! && reg.allowShort200;
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID,
    ruleId: DELTA_VOL_VWAP_EXPANSION_RULE_ID,
    version: DELTA_VOL_VWAP_EXPANSION_VERSION,
    parameters: p,
    indicators: {
      vwap,
      emaSeries,
      rvol,
      adx14,
      dcHigh,
      dcLow,
      atr14,
    },
    rawCondLong,
    rawCondShort,
    condLong,
    condShort,
    signal,
    events,
  };
}

/**
 * Bounded O(1)-per-bar incremental evaluator for Delta `vol_vwap_expansion`.
 */
export function createDeltaVolVwapExpansionIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaVolVwapExpansionParams,
  typeof DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID,
  typeof DELTA_VOL_VWAP_EXPANSION_RULE_ID,
  typeof DELTA_VOL_VWAP_EXPANSION_VERSION
> {
  const p = normalizeDeltaVolVwapExpansionParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const vwapStream = new StreamingUtcDayVwap();
  const emaStream = new StreamingSeededEwm(p.ema_period, 2.0 / (p.ema_period + 1));
  const rvolStream = new StreamingRvol(p.vol_ma_period);
  const adxStream = new StreamingAdx(14);
  const dcHighStream = p.dc_period > 0 ? new StreamingRollingExtremum('max', p.dc_period) : null;
  const dcLowStream = p.dc_period > 0 ? new StreamingRollingExtremum('min', p.dc_period) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevClose: DeltaValue = null;
  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;
  let prevVw: DeltaValue = null;
  let prevEma: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_VOL_VWAP_EXPANSION_TEMPLATE_ID,
      ruleId: DELTA_VOL_VWAP_EXPANSION_RULE_ID,
      version: DELTA_VOL_VWAP_EXPANSION_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const vw = vwapStream.update(candle);
      const emaVal = emaStream.update(candle.close);
      const rv = rvolStream.update(candle.volume);
      const adxVal = adxStream.update(candle);
      const dcHigh = dcHighStream ? dcHighStream.update(prevHigh) : null;
      const dcLow = dcLowStream ? dcLowStream.update(prevLow) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateVolVwapExpansionBar(
        candle,
        prevClose,
        vw,
        prevVw,
        emaVal,
        prevEma,
        rv,
        adxVal,
        dcHigh,
        dcLow,
        atrVal,
        regime,
        p,
      );

      prevClose = candle.close;
      prevHigh = candle.high;
      prevLow = candle.low;
      prevVw = vw;
      prevEma = emaVal;

      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
