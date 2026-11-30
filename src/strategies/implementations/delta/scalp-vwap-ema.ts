import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaRsi,
  deltaSma,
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
  StreamingRsi,
  StreamingSeededEwm,
  StreamingSma,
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

export const DELTA_SCALP_VWAP_EMA_TEMPLATE_ID = 'scalp_vwap_ema' as const;
export const DELTA_SCALP_VWAP_EMA_RULE_ID = 'scalp_vwap_ema' as const;
export const DELTA_SCALP_VWAP_EMA_VERSION = '1.0.0' as const;

export type DeltaScalpVwapEmaParams = {
  readonly fast_ema: number;
  readonly slow_ema: number;
  readonly trend_ema: number;
  readonly macro_ema: number;
  readonly rsi_period: number;
  readonly rsi_long_min: number;
  readonly rsi_long_max: number;
  readonly rsi_short_min: number;
  readonly rsi_short_max: number;
  readonly pullback_tol: number;
  readonly adx_min: number;
  readonly vol_mult: number;
  readonly breakout_bars: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaScalpVwapEmaIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly emaFast: readonly DeltaValue[];
  readonly emaSlow: readonly DeltaValue[];
  readonly emaTrend: readonly DeltaValue[];
  readonly emaMacro: readonly DeltaValue[];
  readonly vwap: readonly DeltaValue[];
  readonly rsi: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaScalpVwapEmaParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaScalpVwapEmaParams {
  return normalizeDeltaRuleFromContract<DeltaScalpVwapEmaParams>(DELTA_SCALP_VWAP_EMA_RULE_ID, raw, mode);
}

function evaluateScalpVwapEmaBar(
  candle: DeltaCandle,
  ef: DeltaValue,
  es: DeltaValue,
  et: DeltaValue,
  em: DeltaValue,
  vw: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaScalpVwapEmaParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const macroL = p.macro_ema > 0 ? isFiniteNumber(em) && candle.close > em : true;
  const macroS = p.macro_ema > 0 ? isFiniteNumber(em) && candle.close < em : true;
  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const volOk = p.vol_mult > 0 ? isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val : true;

  const stackL =
    isFiniteNumber(ef) &&
    isFiniteNumber(es) &&
    isFiniteNumber(et) &&
    isFiniteNumber(vw) &&
    ef > es &&
    es > et &&
    candle.close > vw;
  const stackS =
    isFiniteNumber(ef) &&
    isFiniteNumber(es) &&
    isFiniteNumber(et) &&
    isFiniteNumber(vw) &&
    ef < es &&
    es < et &&
    candle.close < vw;

  let touchL =
    isFiniteNumber(ef) &&
    isFiniteNumber(es) &&
    (candle.low <= ef * (1.0 + p.pullback_tol) || candle.low <= es * (1.0 + p.pullback_tol)) &&
    candle.close > ef &&
    candle.close > candle.open;
  let touchS =
    isFiniteNumber(ef) &&
    isFiniteNumber(es) &&
    (candle.high >= ef * (1.0 - p.pullback_tol) || candle.high >= es * (1.0 - p.pullback_tol)) &&
    candle.close < ef &&
    candle.close < candle.open;

  if (p.breakout_bars > 0) {
    touchL = touchL && isFiniteNumber(dcHighVal) && candle.close > dcHighVal;
    touchS = touchS && isFiniteNumber(dcLowVal) && candle.close < dcLowVal;
  }

  const rsiL = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_long_min && rsiVal <= p.rsi_long_max;
  const rsiS = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_short_min && rsiVal <= p.rsi_short_max;

  const rawLong = stackL && touchL && rsiL && adxOk && volOk && macroL;
  const rawShort = stackS && touchS && rsiS && adxOk && volOk && macroS;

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
 * Offline batch evaluator for Delta `scalp_vwap_ema` (`strategies.py:L1112-L1169`).
 */
export function evaluateDeltaScalpVwapEmaStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaScalpVwapEmaParams,
  DeltaScalpVwapEmaIndicators,
  typeof DELTA_SCALP_VWAP_EMA_TEMPLATE_ID,
  typeof DELTA_SCALP_VWAP_EMA_RULE_ID,
  typeof DELTA_SCALP_VWAP_EMA_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaScalpVwapEmaParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const emaFast = deltaEma(closes, p.fast_ema);
  const emaSlow = deltaEma(closes, p.slow_ema);
  const emaTrend = deltaEma(closes, p.trend_ema);
  const emaMacro = p.macro_ema > 0 ? deltaEma(closes, p.macro_ema) : new Array<DeltaValue>(len).fill(null);
  const vwap = deltaUtcDayVwap(candles);
  const rsi = deltaRsi(closes, p.rsi_period);
  const adx14 = deltaAdx(candles, 14).adx;
  const volSma20 = deltaSma(volumes, 20);
  const dc = p.breakout_bars > 0 ? deltaDonchian(candles, p.breakout_bars) : null;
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
    const r = evaluateScalpVwapEmaBar(
      candles[i]!,
      emaFast[i] ?? null,
      emaSlow[i] ?? null,
      emaTrend[i] ?? null,
      emaMacro[i] ?? null,
      vwap[i] ?? null,
      rsi[i] ?? null,
      adx14[i] ?? null,
      volSma20[i] ?? null,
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
    templateId: DELTA_SCALP_VWAP_EMA_TEMPLATE_ID,
    ruleId: DELTA_SCALP_VWAP_EMA_RULE_ID,
    version: DELTA_SCALP_VWAP_EMA_VERSION,
    parameters: p,
    indicators: {
      emaFast,
      emaSlow,
      emaTrend,
      emaMacro,
      vwap,
      rsi,
      adx14,
      volSma20,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `scalp_vwap_ema`.
 */
export function createDeltaScalpVwapEmaIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaScalpVwapEmaParams,
  typeof DELTA_SCALP_VWAP_EMA_TEMPLATE_ID,
  typeof DELTA_SCALP_VWAP_EMA_RULE_ID,
  typeof DELTA_SCALP_VWAP_EMA_VERSION
> {
  const p = normalizeDeltaScalpVwapEmaParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const fastEmaStream = new StreamingSeededEwm(p.fast_ema, 2.0 / (p.fast_ema + 1));
  const slowEmaStream = new StreamingSeededEwm(p.slow_ema, 2.0 / (p.slow_ema + 1));
  const trendEmaStream = new StreamingSeededEwm(p.trend_ema, 2.0 / (p.trend_ema + 1));
  const macroEmaStream = p.macro_ema > 0 ? new StreamingSeededEwm(p.macro_ema, 2.0 / (p.macro_ema + 1)) : null;
  const vwapStream = new StreamingUtcDayVwap();
  const rsiStream = new StreamingRsi(p.rsi_period);
  const adxStream = new StreamingAdx(14);
  const volSmaStream = p.vol_mult > 0 ? new StreamingSma(20) : null;
  const dcHighStream = p.breakout_bars > 0 ? new StreamingRollingExtremum('max', p.breakout_bars) : null;
  const dcLowStream = p.breakout_bars > 0 ? new StreamingRollingExtremum('min', p.breakout_bars) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_SCALP_VWAP_EMA_TEMPLATE_ID,
      ruleId: DELTA_SCALP_VWAP_EMA_RULE_ID,
      version: DELTA_SCALP_VWAP_EMA_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const ef = fastEmaStream.update(candle.close);
      const es = slowEmaStream.update(candle.close);
      const et = trendEmaStream.update(candle.close);
      const em = macroEmaStream ? macroEmaStream.update(candle.close) : null;
      const vw = vwapStream.update(candle);
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream ? volSmaStream.update(candle.volume) : null;
      const dcHighVal = dcHighStream ? dcHighStream.update(prevHigh) : null;
      const dcLowVal = dcLowStream ? dcLowStream.update(prevLow) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      prevHigh = candle.high;
      prevLow = candle.low;

      const r = evaluateScalpVwapEmaBar(
        candle,
        ef,
        es,
        et,
        em,
        vw,
        rsiVal,
        adxVal,
        volSmaVal,
        dcHighVal,
        dcLowVal,
        atrVal,
        regime,
        p,
      );
      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
