import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaObv,
  deltaRollingMax,
  deltaRollingMin,
  deltaRvol,
  deltaShift,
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
  StreamingObv,
  StreamingRollingExtremum,
  StreamingRvol,
  StreamingSeededEwm,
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

export const DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID = 'vol_obv_breakout' as const;
export const DELTA_VOL_OBV_BREAKOUT_RULE_ID = 'vol_obv_breakout' as const;
export const DELTA_VOL_OBV_BREAKOUT_VERSION = '1.0.0' as const;

export type DeltaVolObvBreakoutParams = {
  readonly obv_span: number;
  readonly vol_ma_period: number;
  readonly rvol_min: number;
  readonly ema_filter: number;
  readonly dc_period: number;
  readonly adx_min: number;
  readonly body_ratio: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaVolObvBreakoutIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly obv: readonly DeltaValue[];
  readonly obvEma: readonly DeltaValue[];
  readonly rvol: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly obvRollMaxPrior: readonly DeltaValue[];
  readonly obvRollMinPrior: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaVolObvBreakoutParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaVolObvBreakoutParams {
  return normalizeDeltaRuleFromContract<DeltaVolObvBreakoutParams>(DELTA_VOL_OBV_BREAKOUT_RULE_ID, raw, mode);
}

function evaluateVolObvBreakoutBar(
  candle: DeltaCandle,
  obvVal: DeltaValue,
  prevObvVal: DeltaValue,
  obvEmaVal: DeltaValue,
  prevObvEmaVal: DeltaValue,
  rv: DeltaValue,
  emaFilterVal: DeltaValue,
  adxVal: DeltaValue,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  obvRollMaxVal: DeltaValue,
  obvRollMinVal: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaVolObvBreakoutParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const brkL =
    p.dc_period > 0
      ? (isFiniteNumber(dcHighVal) && candle.close > dcHighVal) ||
        (isFiniteNumber(obvVal) && isFiniteNumber(obvRollMaxVal) && obvVal > obvRollMaxVal)
      : isFiniteNumber(obvVal) &&
        isFiniteNumber(obvEmaVal) &&
        isFiniteNumber(prevObvVal) &&
        isFiniteNumber(prevObvEmaVal) &&
        obvVal > obvEmaVal &&
        prevObvVal <= prevObvEmaVal;

  const brkS =
    p.dc_period > 0
      ? (isFiniteNumber(dcLowVal) && candle.close < dcLowVal) ||
        (isFiniteNumber(obvVal) && isFiniteNumber(obvRollMinVal) && obvVal < obvRollMinVal)
      : isFiniteNumber(obvVal) &&
        isFiniteNumber(obvEmaVal) &&
        isFiniteNumber(prevObvVal) &&
        isFiniteNumber(prevObvEmaVal) &&
        obvVal < obvEmaVal &&
        prevObvVal >= prevObvEmaVal;

  const range = candle.high - candle.low;
  const bodyOk = p.body_ratio > 0 ? range > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * range : true;
  const rvolOk = isFiniteNumber(rv) && rv >= p.rvol_min;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const emaL = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaS = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  const obvL =
    isFiniteNumber(obvVal) &&
    isFiniteNumber(obvEmaVal) &&
    isFiniteNumber(prevObvVal) &&
    obvVal > obvEmaVal &&
    obvVal > prevObvVal &&
    candle.close > candle.open;
  const obvS =
    isFiniteNumber(obvVal) &&
    isFiniteNumber(obvEmaVal) &&
    isFiniteNumber(prevObvVal) &&
    obvVal < obvEmaVal &&
    obvVal < prevObvVal &&
    candle.close < candle.open;

  const rawLong = obvL && brkL && rvolOk && emaL && adxOk && bodyOk;
  const rawShort = obvS && brkS && rvolOk && emaS && adxOk && bodyOk;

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
 * Offline batch evaluator for Delta `vol_obv_breakout` (`strategies.py:L1481-L1528`).
 */
export function evaluateDeltaVolObvBreakoutStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaVolObvBreakoutParams,
  DeltaVolObvBreakoutIndicators,
  typeof DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_VOL_OBV_BREAKOUT_RULE_ID,
  typeof DELTA_VOL_OBV_BREAKOUT_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaVolObvBreakoutParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const obvObj = deltaObv(candles, p.obv_span);
  const rvol = deltaRvol(candles, p.vol_ma_period);
  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
  const adx14 = deltaAdx(candles, 14).adx;
  const dc = p.dc_period > 0 ? deltaDonchian(candles, p.dc_period) : null;
  const dcHigh = dc ? dc.dcHigh : new Array<DeltaValue>(len).fill(null);
  const dcLow = dc ? dc.dcLow : new Array<DeltaValue>(len).fill(null);
  const shiftedObv = p.dc_period > 0 ? deltaShift(obvObj.obv, 1) : null;
  const obvRollMaxPrior = shiftedObv ? deltaRollingMax(shiftedObv, p.dc_period, 3) : new Array<DeltaValue>(len).fill(null);
  const obvRollMinPrior = shiftedObv ? deltaRollingMin(shiftedObv, p.dc_period, 3) : new Array<DeltaValue>(len).fill(null);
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
    const r = evaluateVolObvBreakoutBar(
      candles[i]!,
      obvObj.obv[i] ?? null,
      i > 0 ? (obvObj.obv[i - 1] ?? null) : null,
      obvObj.obvEma[i] ?? null,
      i > 0 ? (obvObj.obvEma[i - 1] ?? null) : null,
      rvol[i] ?? null,
      emaFilterSeries[i] ?? null,
      adx14[i] ?? null,
      dcHigh[i] ?? null,
      dcLow[i] ?? null,
      obvRollMaxPrior[i] ?? null,
      obvRollMinPrior[i] ?? null,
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
    templateId: DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID,
    ruleId: DELTA_VOL_OBV_BREAKOUT_RULE_ID,
    version: DELTA_VOL_OBV_BREAKOUT_VERSION,
    parameters: p,
    indicators: {
      obv: obvObj.obv,
      obvEma: obvObj.obvEma,
      rvol,
      emaFilterSeries,
      adx14,
      dcHigh,
      dcLow,
      obvRollMaxPrior,
      obvRollMinPrior,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `vol_obv_breakout`.
 */
export function createDeltaVolObvBreakoutIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaVolObvBreakoutParams,
  typeof DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_VOL_OBV_BREAKOUT_RULE_ID,
  typeof DELTA_VOL_OBV_BREAKOUT_VERSION
> {
  const p = normalizeDeltaVolObvBreakoutParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const obvStream = new StreamingObv(p.obv_span);
  const rvolStream = new StreamingRvol(p.vol_ma_period);
  const emaFilterStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const adxStream = new StreamingAdx(14);
  const dcHighStream = p.dc_period > 0 ? new StreamingRollingExtremum('max', p.dc_period) : null;
  const dcLowStream = p.dc_period > 0 ? new StreamingRollingExtremum('min', p.dc_period) : null;
  const obvMaxStream = p.dc_period > 0 ? new StreamingRollingExtremum('max', p.dc_period, 3) : null;
  const obvMinStream = p.dc_period > 0 ? new StreamingRollingExtremum('min', p.dc_period, 3) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;
  let prevObv: DeltaValue = null;
  let prevObvEma: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_VOL_OBV_BREAKOUT_TEMPLATE_ID,
      ruleId: DELTA_VOL_OBV_BREAKOUT_RULE_ID,
      version: DELTA_VOL_OBV_BREAKOUT_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const obvPt = obvStream.update(candle);
      const rv = rvolStream.update(candle.volume);
      const emaVal = emaFilterStream ? emaFilterStream.update(candle.close) : null;
      const adxVal = adxStream.update(candle);
      const dcHigh = dcHighStream ? dcHighStream.update(prevHigh) : null;
      const dcLow = dcLowStream ? dcLowStream.update(prevLow) : null;
      const obvRollMax = obvMaxStream ? obvMaxStream.update(prevObv) : null;
      const obvRollMin = obvMinStream ? obvMinStream.update(prevObv) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateVolObvBreakoutBar(
        candle,
        obvPt.obv,
        prevObv,
        obvPt.obvEma,
        prevObvEma,
        rv,
        emaVal,
        adxVal,
        dcHigh,
        dcLow,
        obvRollMax,
        obvRollMin,
        atrVal,
        regime,
        p,
      );

      prevHigh = candle.high;
      prevLow = candle.low;
      prevObv = obvPt.obv;
      prevObvEma = obvPt.obvEma;

      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
