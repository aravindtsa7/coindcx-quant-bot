import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaClosed4hRegime,
  deltaEma,
  deltaInlineCostGate,
  deltaKeltnerChannels,
  deltaMacd,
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
  StreamingKeltnerChannels,
  StreamingMacd,
  StreamingRollingExtremum,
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

export const DELTA_KELTNER_MOMENTUM_TEMPLATE_ID = 'keltner_momentum' as const;
export const DELTA_KELTNER_MOMENTUM_RULE_ID = 'keltner_momentum' as const;
export const DELTA_KELTNER_MOMENTUM_VERSION = '1.0.0' as const;

export type DeltaKeltnerMomentumParams = {
  readonly kc_period: number;
  readonly kc_mult: number;
  readonly atr_period: number;
  readonly adx_min: number;
  readonly ema_filter: number;
  readonly vol_mult: number;
  readonly squeeze_q: number;
  readonly body_ratio: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaKeltnerMomentumIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly kcMid: readonly DeltaValue[];
  readonly kcUpper: readonly DeltaValue[];
  readonly kcLower: readonly DeltaValue[];
  readonly bbBandwidth: readonly DeltaValue[];
  readonly bwQuantilePrior: readonly DeltaValue[];
  readonly minBbw3Prior: readonly DeltaValue[];
  readonly macdHist: readonly DeltaValue[];
  readonly emaFilterSeries: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaKeltnerMomentumParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaKeltnerMomentumParams {
  return normalizeDeltaRuleFromContract<DeltaKeltnerMomentumParams>(DELTA_KELTNER_MOMENTUM_RULE_ID, raw, mode);
}

function evaluateKeltnerMomentumBar(
  candle: DeltaCandle,
  prevClose: DeltaValue,
  kcUpper: DeltaValue,
  prevKcUpper: DeltaValue,
  kcLower: DeltaValue,
  prevKcLower: DeltaValue,
  minBbw3Prior: DeltaValue,
  bwQuantilePrior: DeltaValue,
  macdHist: DeltaValue,
  prevMacdHist: DeltaValue,
  emaFilterVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaKeltnerMomentumParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const setup =
    p.squeeze_q < 1.0
      ? isFiniteNumber(minBbw3Prior) && isFiniteNumber(bwQuantilePrior) && minBbw3Prior < bwQuantilePrior
      : true;

  const crossUpper =
    isFiniteNumber(kcUpper) &&
    isFiniteNumber(prevKcUpper) &&
    isFiniteNumber(prevClose) &&
    candle.close > kcUpper &&
    prevClose <= prevKcUpper;

  const crossLower =
    isFiniteNumber(kcLower) &&
    isFiniteNumber(prevKcLower) &&
    isFiniteNumber(prevClose) &&
    candle.close < kcLower &&
    prevClose >= prevKcLower;

  const histLongOk =
    isFiniteNumber(macdHist) && isFiniteNumber(prevMacdHist) && macdHist > 0 && macdHist > prevMacdHist;
  const histShortOk =
    isFiniteNumber(macdHist) && isFiniteNumber(prevMacdHist) && macdHist < 0 && macdHist < prevMacdHist;

  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const volOk = p.vol_mult > 0 ? isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val : true;
  const emaLongOk = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close > emaFilterVal : true;
  const emaShortOk = p.ema_filter > 0 ? isFiniteNumber(emaFilterVal) && candle.close < emaFilterVal : true;

  let bodyOk = true;
  if (p.body_ratio > 0) {
    const rng = candle.high - candle.low;
    bodyOk = rng > 0 && Math.abs(candle.close - candle.open) >= p.body_ratio * rng;
  }

  const rawLong =
    setup && crossUpper && histLongOk && adxOk && volOk && emaLongOk && bodyOk;
  const rawShort =
    setup && crossLower && histShortOk && adxOk && volOk && emaShortOk && bodyOk;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && candle.close > 0 && atrVal / candle.close >= p.cost_gate_mult * p.rt_cost
      : true;
  const regLong = p.use_4h_trend ? regime.allowLong200 : true;
  const regShort = p.use_4h_trend ? regime.allowShort200 : true;

  return {
    rawLong,
    rawShort,
    condLong: rawLong && costOk && regLong,
    condShort: rawShort && costOk && regShort,
  };
}

/**
 * Batch evaluator for Delta `keltner_momentum` (`strategies.py:L953-L1001`).
 * Note: intentionally omits Python's unused diagnostic `rsi14` series, which never affects signals.
 */
export function evaluateDeltaKeltnerMomentum(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaKeltnerMomentumParams,
  DeltaKeltnerMomentumIndicators,
  typeof DELTA_KELTNER_MOMENTUM_TEMPLATE_ID,
  typeof DELTA_KELTNER_MOMENTUM_RULE_ID,
  typeof DELTA_KELTNER_MOMENTUM_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaKeltnerMomentumParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const kc = deltaKeltnerChannels(candles, p.kc_period, p.atr_period, p.kc_mult);
  const bb = p.squeeze_q < 1.0 ? deltaBollingerBands(closes, p.kc_period, 2.0) : null;
  const bbBandwidth = bb ? bb.bbBandwidth : new Array<DeltaValue>(len).fill(null);
  const bwQuantilePrior =
    p.squeeze_q < 1.0
      ? deltaShift(deltaRollingQuantile(bbBandwidth, 50, p.squeeze_q, 30), 1)
      : new Array<DeltaValue>(len).fill(null);
  const minBbw3Prior =
    p.squeeze_q < 1.0
      ? deltaRollingMin(deltaShift(bbBandwidth, 1), 3, 1)
      : new Array<DeltaValue>(len).fill(null);

  const macd = deltaMacd(closes, 12, 26, 9);
  const emaFilterSeries = p.ema_filter > 0 ? deltaEma(closes, p.ema_filter) : new Array<DeltaValue>(len).fill(null);
  const adx14 = deltaAdx(candles, 14).adx;
  const volSma20 = p.vol_mult > 0 ? deltaSma(volumes, 20) : new Array<DeltaValue>(len).fill(null);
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

  const regime4h = p.use_4h_trend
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
    const r = evaluateKeltnerMomentumBar(
      candles[i]!,
      i > 0 ? closes[i - 1]! : null,
      kc.kcUpper[i] ?? null,
      i > 0 ? (kc.kcUpper[i - 1] ?? null) : null,
      kc.kcLower[i] ?? null,
      i > 0 ? (kc.kcLower[i - 1] ?? null) : null,
      minBbw3Prior[i] ?? null,
      bwQuantilePrior[i] ?? null,
      macd.macdHist[i] ?? null,
      i > 0 ? (macd.macdHist[i - 1] ?? null) : null,
      emaFilterSeries[i] ?? null,
      adx14[i] ?? null,
      volSma20[i] ?? null,
      atr14[i] ?? null,
      regime4h ? regime4h[i]! : { allowLong200: true, allowShort200: true, allowLong100: true, allowShort100: true },
      p,
    );
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]! && (regime4h ? regime4h[i]!.allowLong200 : true);
    condShort[i] = r.rawShort && costAllowed[i]! && (regime4h ? regime4h[i]!.allowShort200 : true);
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_KELTNER_MOMENTUM_TEMPLATE_ID,
    ruleId: DELTA_KELTNER_MOMENTUM_RULE_ID,
    version: DELTA_KELTNER_MOMENTUM_VERSION,
    parameters: p,
    indicators: {
      kcMid: kc.kcMid,
      kcUpper: kc.kcUpper,
      kcLower: kc.kcLower,
      bbBandwidth,
      bwQuantilePrior,
      minBbw3Prior,
      macdHist: macd.macdHist,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `keltner_momentum`.
 */
export function createDeltaKeltnerMomentumIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaKeltnerMomentumParams,
  typeof DELTA_KELTNER_MOMENTUM_TEMPLATE_ID,
  typeof DELTA_KELTNER_MOMENTUM_RULE_ID,
  typeof DELTA_KELTNER_MOMENTUM_VERSION
> {
  const p = normalizeDeltaKeltnerMomentumParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const kcStream = new StreamingKeltnerChannels(p.kc_period, p.atr_period, p.kc_mult);
  const bbSma = p.squeeze_q < 1.0 ? new StreamingSma(p.kc_period) : null;
  const bbStd = p.squeeze_q < 1.0 ? new StreamingRollingStdPop(p.kc_period, p.kc_period) : null;
  const bwQuantileStream = p.squeeze_q < 1.0 ? new StreamingRollingQuantile(50, p.squeeze_q, 30) : null;
  const minBbw3Stream = p.squeeze_q < 1.0 ? new StreamingRollingExtremum('min', 3, 1) : null;
  const macdStream = new StreamingMacd(12, 26, 9);
  const emaStream = p.ema_filter > 0 ? new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1)) : null;
  const adxStream = new StreamingAdx(14);
  const volSmaStream = p.vol_mult > 0 ? new StreamingSma(20) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevClose: DeltaValue = null;
  let prevKcUpper: DeltaValue = null;
  let prevKcLower: DeltaValue = null;
  let prevMacdHist: DeltaValue = null;
  let prevBbw: DeltaValue = null;
  let prevBwQuantile: DeltaValue = null;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_KELTNER_MOMENTUM_TEMPLATE_ID,
      ruleId: DELTA_KELTNER_MOMENTUM_RULE_ID,
      version: DELTA_KELTNER_MOMENTUM_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const kcPt = kcStream.update(candle);
      let bbw: DeltaValue = null;
      if (bbSma && bbStd) {
        const mid = bbSma.update(candle.close);
        const std = bbStd.update(candle.close);
        if (isFiniteNumber(mid) && isFiniteNumber(std) && mid !== 0) {
          bbw = ((mid + 2.0 * std) - (mid - 2.0 * std)) / mid;
        }
      }
      const minBbw3Prior = minBbw3Stream ? minBbw3Stream.update(prevBbw) : null;
      const bwQuantilePrior = prevBwQuantile;

      const macdPt = macdStream.update(candle.close);
      const emaVal = emaStream ? emaStream.update(candle.close) : candle.close;
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream ? volSmaStream.update(candle.volume) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const res = evaluateKeltnerMomentumBar(
        candle,
        prevClose,
        kcPt.kcUpper,
        prevKcUpper,
        kcPt.kcLower,
        prevKcLower,
        minBbw3Prior,
        bwQuantilePrior,
        macdPt.macdHist,
        prevMacdHist,
        emaVal,
        adxVal,
        volSmaVal,
        atrVal,
        regime,
        p,
      );

      prevClose = candle.close;
      prevKcUpper = kcPt.kcUpper;
      prevKcLower = kcPt.kcLower;
      prevMacdHist = macdPt.macdHist;
      if (bwQuantileStream) {
        prevBwQuantile = bwQuantileStream.update(bbw);
      }
      prevBbw = bbw;

      return {
        rawCondLong: res.rawLong,
        rawCondShort: res.rawShort,
        condLong: res.condLong,
        condShort: res.condShort,
      };
    },
  );
}
