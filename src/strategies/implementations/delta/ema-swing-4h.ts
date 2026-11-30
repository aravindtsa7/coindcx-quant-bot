import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaRsi,
  deltaSma,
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
  buildDeltaSignalEvents,
  createMacroAwareOfflineIncrementalRunner,
  deltaSignalFromConditions,
} from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_EMA_SWING_4H_TEMPLATE_ID = 'ema_swing_4h' as const;
export const DELTA_EMA_SWING_4H_RULE_ID = 'ema_swing_4h' as const;
export const DELTA_EMA_SWING_4H_VERSION = '1.0.0' as const;

export type DeltaEmaSwing4hParams = {
  readonly fast_ema: number;
  readonly slow_ema: number;
  readonly trend_ema: number;
  readonly adx_min: number;
  readonly breakout_bars: number;
  readonly rsi_long: number;
  readonly rsi_short: number;
  readonly vol_mult: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
};

export interface DeltaEmaSwing4hIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly emaFast: readonly DeltaValue[];
  readonly emaSlow: readonly DeltaValue[];
  readonly emaTrend: readonly DeltaValue[];
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly rsi14: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaEmaSwing4hParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaEmaSwing4hParams {
  return normalizeDeltaRuleFromContract<DeltaEmaSwing4hParams>(DELTA_EMA_SWING_4H_RULE_ID, raw, mode);
}

function evaluateEmaSwing4hBar(
  candle: DeltaCandle,
  efVal: DeltaValue,
  prevEfVal: DeltaValue,
  esVal: DeltaValue,
  prevEsVal: DeltaValue,
  etVal: DeltaValue,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  p: DeltaEmaSwing4hParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  let trigLong = false;
  let trigShort = false;

  if (p.breakout_bars > 0) {
    trigLong = isFiniteNumber(dcHighVal) && candle.close > dcHighVal;
    trigShort = isFiniteNumber(dcLowVal) && candle.close < dcLowVal;
  } else {
    trigLong =
      isFiniteNumber(efVal) &&
      isFiniteNumber(esVal) &&
      isFiniteNumber(prevEfVal) &&
      isFiniteNumber(prevEsVal) &&
      efVal > esVal &&
      prevEfVal <= prevEsVal;
    trigShort =
      isFiniteNumber(efVal) &&
      isFiniteNumber(esVal) &&
      isFiniteNumber(prevEfVal) &&
      isFiniteNumber(prevEsVal) &&
      efVal < esVal &&
      prevEfVal >= prevEsVal;
  }

  const trendLongOk = p.trend_ema > 0 ? isFiniteNumber(etVal) && candle.close > etVal : true;
  const trendShortOk = p.trend_ema > 0 ? isFiniteNumber(etVal) && candle.close < etVal : true;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const volOk = p.vol_mult > 0 ? isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val : true;
  const emaAlignedLong = isFiniteNumber(efVal) && isFiniteNumber(esVal) && efVal > esVal;
  const emaAlignedShort = isFiniteNumber(efVal) && isFiniteNumber(esVal) && efVal < esVal;
  const rsiLongOk = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_long && rsiVal <= 72.0;
  const rsiShortOk = isFiniteNumber(rsiVal) && rsiVal <= p.rsi_short && rsiVal >= 28.0;

  const rawLong = emaAlignedLong && trendLongOk && trigLong && adxOk && rsiLongOk && volOk;
  const rawShort = emaAlignedShort && trendShortOk && trigShort && adxOk && rsiShortOk && volOk;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && candle.close > 0 && atrVal / candle.close >= p.cost_gate_mult * p.rt_cost
      : true;

  return {
    rawLong,
    rawShort,
    condLong: rawLong && costOk,
    condShort: rawShort && costOk,
  };
}

/**
 * Batch evaluator for Delta `ema_swing_4h` (`strategies.py:L911-L951`).
 * Evaluates on the caller-supplied timeframe directly with no `_closed_4h_regime()` gate.
 */
export function evaluateDeltaEmaSwing4h(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaEmaSwing4hParams,
  DeltaEmaSwing4hIndicators,
  typeof DELTA_EMA_SWING_4H_TEMPLATE_ID,
  typeof DELTA_EMA_SWING_4H_RULE_ID,
  typeof DELTA_EMA_SWING_4H_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaEmaSwing4hParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const emaFast = deltaEma(closes, p.fast_ema);
  const emaSlow = deltaEma(closes, p.slow_ema);
  const emaTrend = p.trend_ema > 0 ? deltaEma(closes, p.trend_ema) : new Array<DeltaValue>(len).fill(null);
  const dc = p.breakout_bars > 0 ? deltaDonchian(candles, p.breakout_bars) : null;
  const dcHigh = dc ? dc.dcHigh : new Array<DeltaValue>(len).fill(null);
  const dcLow = dc ? dc.dcLow : new Array<DeltaValue>(len).fill(null);
  const rsi14 = deltaRsi(closes, 14);
  const adx14 = deltaAdx(candles, 14).adx;
  const volSma20 = p.vol_mult > 0 ? deltaSma(volumes, 20) : new Array<DeltaValue>(len).fill(null);
  const atr14 = p.cost_gate_mult > 0 ? deltaAtr(candles, 14) : new Array<DeltaValue>(len).fill(null);
  const costAllowed = deltaInlineCostGate(candles, {
    rtCost: p.rt_cost,
    multiplier: p.cost_gate_mult,
    enabled: p.cost_gate_mult > 0,
  });

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  const condLong = new Array<boolean>(len);
  const condShort = new Array<boolean>(len);

  for (let i = 0; i < len; i++) {
    const r = evaluateEmaSwing4hBar(
      candles[i]!,
      emaFast[i] ?? null,
      i > 0 ? (emaFast[i - 1] ?? null) : null,
      emaSlow[i] ?? null,
      i > 0 ? (emaSlow[i - 1] ?? null) : null,
      emaTrend[i] ?? null,
      dcHigh[i] ?? null,
      dcLow[i] ?? null,
      rsi14[i] ?? null,
      adx14[i] ?? null,
      volSma20[i] ?? null,
      atr14[i] ?? null,
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]!;
    condShort[i] = r.rawShort && costAllowed[i]!;
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_EMA_SWING_4H_TEMPLATE_ID,
    ruleId: DELTA_EMA_SWING_4H_RULE_ID,
    version: DELTA_EMA_SWING_4H_VERSION,
    parameters: p,
    indicators: {
      emaFast,
      emaSlow,
      emaTrend,
      dcHigh,
      dcLow,
      rsi14,
      adx14,
      volSma20,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `ema_swing_4h`.
 */
export function createDeltaEmaSwing4hIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaEmaSwing4hParams,
  typeof DELTA_EMA_SWING_4H_TEMPLATE_ID,
  typeof DELTA_EMA_SWING_4H_RULE_ID,
  typeof DELTA_EMA_SWING_4H_VERSION
> {
  const p = normalizeDeltaEmaSwing4hParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const fastEmaStream = new StreamingSeededEwm(p.fast_ema, 2.0 / (p.fast_ema + 1));
  const slowEmaStream = new StreamingSeededEwm(p.slow_ema, 2.0 / (p.slow_ema + 1));
  const trendEmaStream = p.trend_ema > 0 ? new StreamingSeededEwm(p.trend_ema, 2.0 / (p.trend_ema + 1)) : null;
  const dcHighStream =
    p.breakout_bars > 0 ? new StreamingRollingExtremum('max', p.breakout_bars, p.breakout_bars) : null;
  const dcLowStream =
    p.breakout_bars > 0 ? new StreamingRollingExtremum('min', p.breakout_bars, p.breakout_bars) : null;
  const rsiStream = new StreamingRsi(14);
  const adxStream = new StreamingAdx(14);
  const volSmaStream = p.vol_mult > 0 ? new StreamingSma(20) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevFast: DeltaValue = null;
  let prevSlow: DeltaValue = null;
  let curDcHigh: DeltaValue = null;
  let curDcLow: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_EMA_SWING_4H_TEMPLATE_ID,
      ruleId: DELTA_EMA_SWING_4H_RULE_ID,
      version: DELTA_EMA_SWING_4H_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: false,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const ef = fastEmaStream.update(candle.close);
      const es = slowEmaStream.update(candle.close);
      const et = trendEmaStream ? trendEmaStream.update(candle.close) : candle.close;
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream ? volSmaStream.update(candle.volume) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const res = evaluateEmaSwing4hBar(
        candle,
        ef,
        prevFast,
        es,
        prevSlow,
        et,
        curDcHigh,
        curDcLow,
        rsiVal,
        adxVal,
        volSmaVal,
        atrVal,
        p,
      );

      prevFast = ef;
      prevSlow = es;
      if (dcHighStream && dcLowStream) {
        curDcHigh = dcHighStream.update(candle.high);
        curDcLow = dcLowStream.update(candle.low);
      }
      return {
        rawCondLong: res.rawLong,
        rawCondShort: res.rawShort,
        condLong: res.condLong,
        condShort: res.condShort,
      };
    },
  );
}
