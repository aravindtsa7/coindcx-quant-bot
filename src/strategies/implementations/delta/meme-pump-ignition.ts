import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaRollingMin,
  deltaRollingQuantile,
  deltaShift,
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
  StreamingRollingMean,
  StreamingRollingQuantile,
  StreamingRollingStdPop,
  StreamingSeededEwm,
  StreamingSma,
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

export const DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID = 'meme_pump_ignition' as const;
export const DELTA_MEME_PUMP_IGNITION_RULE_ID = 'meme_pump_ignition' as const;
export const DELTA_MEME_PUMP_IGNITION_VERSION = '1.0.0' as const;

export type DeltaMemePumpIgnitionParams = {
  readonly bb_period: number;
  readonly bb_std: number;
  readonly dc_period: number;
  readonly vol_mult: number;
  readonly body_ratio: number;
  readonly adx_min: number;
  readonly bbw_max: number;
  readonly squeeze_q: number;
  readonly ema_filter: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaMemePumpIgnitionIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly bbMid: readonly DeltaValue[];
  readonly bbUpper: readonly DeltaValue[];
  readonly bbLower: readonly DeltaValue[];
  readonly bbBandwidth: readonly DeltaValue[];
  readonly minBw15: readonly DeltaValue[];
  readonly bwQuantilePrior: readonly DeltaValue[];
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaMemePumpIgnitionParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaMemePumpIgnitionParams {
  return normalizeDeltaRuleFromContract<DeltaMemePumpIgnitionParams>(DELTA_MEME_PUMP_IGNITION_RULE_ID, raw, mode);
}

function evaluateMemePumpIgnitionBar(
  candle: DeltaCandle,
  bbUpperVal: DeltaValue,
  bbLowerVal: DeltaValue,
  minBw15Val: DeltaValue,
  prevBwQVal: DeltaValue,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  emaFilterVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaMemePumpIgnitionParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const compOk =
    p.squeeze_q < 1.0
      ? isFiniteNumber(minBw15Val) &&
        minBw15Val < p.bbw_max &&
        isFiniteNumber(prevBwQVal) &&
        minBw15Val < prevBwQVal
      : isFiniteNumber(minBw15Val) && minBw15Val < p.bbw_max;

  const range = candle.high - candle.low;
  const bodyOk = p.body_ratio > 0 ? range > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * range : true;
  const volOk = isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;

  const emaL = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaS = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const brkL =
    (isFiniteNumber(bbUpperVal) && candle.close > bbUpperVal) ||
    (isFiniteNumber(dcHighVal) && candle.close > dcHighVal);
  const brkS =
    (isFiniteNumber(bbLowerVal) && candle.close < bbLowerVal) ||
    (isFiniteNumber(dcLowVal) && candle.close < dcLowVal);

  const rawLong = brkL && compOk && volOk && bodyOk && adxOk && emaL;
  const rawShort = brkS && compOk && volOk && bodyOk && adxOk && emaS;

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
 * Offline batch evaluator for Delta `meme_pump_ignition` (`strategies.py:L1383-L1433`).
 */
export function evaluateDeltaMemePumpIgnitionStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaMemePumpIgnitionParams,
  DeltaMemePumpIgnitionIndicators,
  typeof DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID,
  typeof DELTA_MEME_PUMP_IGNITION_RULE_ID,
  typeof DELTA_MEME_PUMP_IGNITION_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaMemePumpIgnitionParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const bb = deltaBollingerBands(closes, p.bb_period, p.bb_std);
  const minBw15 = deltaRollingMin(deltaShift(bb.bbBandwidth, 1), 15, 3);
  const bwQuantilePrior =
    p.squeeze_q < 1.0
      ? deltaShift(deltaRollingQuantile(bb.bbBandwidth, 50, p.squeeze_q, 25), 1)
      : new Array<DeltaValue>(len).fill(null);
  const dc = deltaDonchian(candles, p.dc_period);
  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
  const adx14 = deltaAdx(candles, 14).adx;
  const volSma20 = deltaSma(volumes, 20);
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
    const r = evaluateMemePumpIgnitionBar(
      candles[i]!,
      bb.bbUpper[i] ?? null,
      bb.bbLower[i] ?? null,
      minBw15[i] ?? null,
      bwQuantilePrior[i] ?? null,
      dc.dcHigh[i] ?? null,
      dc.dcLow[i] ?? null,
      emaFilterSeries[i] ?? null,
      adx14[i] ?? null,
      volSma20[i] ?? null,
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
    templateId: DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID,
    ruleId: DELTA_MEME_PUMP_IGNITION_RULE_ID,
    version: DELTA_MEME_PUMP_IGNITION_VERSION,
    parameters: p,
    indicators: {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
      minBw15,
      bwQuantilePrior,
      dcHigh: dc.dcHigh,
      dcLow: dc.dcLow,
      emaFilterSeries,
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
 * Bounded O(1)-amortized incremental evaluator for Delta `meme_pump_ignition`.
 */
export function createDeltaMemePumpIgnitionIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaMemePumpIgnitionParams,
  typeof DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID,
  typeof DELTA_MEME_PUMP_IGNITION_RULE_ID,
  typeof DELTA_MEME_PUMP_IGNITION_VERSION
> {
  const p = normalizeDeltaMemePumpIgnitionParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const bbMidStream = new StreamingRollingMean(p.bb_period);
  const bbStdStream = new StreamingRollingStdPop(p.bb_period);
  const minBw15Stream = new StreamingRollingExtremum('min', 15, 3);
  const bwQStream = p.squeeze_q < 1.0 ? new StreamingRollingQuantile(50, p.squeeze_q, 25) : null;
  const dcHighStream = new StreamingRollingExtremum('max', p.dc_period);
  const dcLowStream = new StreamingRollingExtremum('min', p.dc_period);
  const emaFilterStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const adxStream = new StreamingAdx(14);
  const volSmaStream = new StreamingSma(20);
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;
  let prevBbw: DeltaValue = null;
  let prevBwQ: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_MEME_PUMP_IGNITION_TEMPLATE_ID,
      ruleId: DELTA_MEME_PUMP_IGNITION_RULE_ID,
      version: DELTA_MEME_PUMP_IGNITION_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const mid = bbMidStream.update(candle.close);
      const sd = bbStdStream.update(candle.close);
      const bbUpper = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid + p.bb_std * sd : null;
      const bbLower = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid - p.bb_std * sd : null;
      const bbw =
        isFiniteNumber(mid) && mid !== 0 && isFiniteNumber(bbUpper) && isFiniteNumber(bbLower)
          ? (bbUpper - bbLower) / mid
          : null;
      const minBw15 = minBw15Stream.update(prevBbw);
      const bwQVal = bwQStream ? bwQStream.update(bbw) : null;
      const dcHigh = dcHighStream.update(prevHigh);
      const dcLow = dcLowStream.update(prevLow);
      const emaVal = emaFilterStream ? emaFilterStream.update(candle.close) : null;
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream.update(candle.volume);
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateMemePumpIgnitionBar(
        candle,
        bbUpper,
        bbLower,
        minBw15,
        prevBwQ,
        dcHigh,
        dcLow,
        emaVal,
        adxVal,
        volSmaVal,
        atrVal,
        regime,
        p,
      );

      prevHigh = candle.high;
      prevLow = candle.low;
      prevBbw = bbw;
      prevBwQ = bwQVal;

      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
