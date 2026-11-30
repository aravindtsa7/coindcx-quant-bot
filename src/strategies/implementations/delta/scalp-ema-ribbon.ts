import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaMacd,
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
  StreamingMacd,
  StreamingRollingExtremum,
  StreamingRsi,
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

export const DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID = 'scalp_ema_ribbon' as const;
export const DELTA_SCALP_EMA_RIBBON_RULE_ID = 'scalp_ema_ribbon' as const;
export const DELTA_SCALP_EMA_RIBBON_VERSION = '1.0.0' as const;

export type DeltaScalpEmaRibbonParams = {
  readonly ema1: number;
  readonly ema2: number;
  readonly ema3: number;
  readonly ema4: number;
  readonly macro_ema: number;
  readonly adx_min: number;
  readonly vol_mult: number;
  readonly breakout_bars: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaScalpEmaRibbonIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly ema1Series: readonly DeltaValue[];
  readonly ema2Series: readonly DeltaValue[];
  readonly ema3Series: readonly DeltaValue[];
  readonly ema4Series: readonly DeltaValue[];
  readonly emaMacro: readonly DeltaValue[];
  readonly macd: readonly DeltaValue[];
  readonly macdSignal: readonly DeltaValue[];
  readonly macdHist: readonly DeltaValue[];
  readonly rsi14: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly dcHigh: readonly DeltaValue[];
  readonly dcLow: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaScalpEmaRibbonParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaScalpEmaRibbonParams {
  return normalizeDeltaRuleFromContract<DeltaScalpEmaRibbonParams>(DELTA_SCALP_EMA_RIBBON_RULE_ID, raw, mode);
}

function evaluateScalpEmaRibbonBar(
  candle: DeltaCandle,
  e1: DeltaValue,
  e2: DeltaValue,
  e3: DeltaValue,
  e4: DeltaValue,
  em: DeltaValue,
  hist: DeltaValue,
  prevHist: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  dcHighVal: DeltaValue,
  dcLowVal: DeltaValue,
  atrVal: DeltaValue,
  prevRibL: boolean,
  prevRibS: boolean,
  regime: MacroRegimeFlags,
  p: DeltaScalpEmaRibbonParams,
): {
  readonly ribL: boolean;
  readonly ribS: boolean;
  readonly rawLong: boolean;
  readonly rawShort: boolean;
  readonly condLong: boolean;
  readonly condShort: boolean;
} {
  const macL = p.macro_ema > 0 ? isFiniteNumber(em) && candle.close > em : true;
  const macS = p.macro_ema > 0 ? isFiniteNumber(em) && candle.close < em : true;
  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const ribL =
    isFiniteNumber(e1) &&
    isFiniteNumber(e2) &&
    isFiniteNumber(e3) &&
    isFiniteNumber(e4) &&
    candle.close > e1 &&
    e1 > e2 &&
    e2 > e3 &&
    e3 > e4;
  const ribS =
    isFiniteNumber(e1) &&
    isFiniteNumber(e2) &&
    isFiniteNumber(e3) &&
    isFiniteNumber(e4) &&
    candle.close < e1 &&
    e1 < e2 &&
    e2 < e3 &&
    e3 < e4;

  const histL = isFiniteNumber(hist) && isFiniteNumber(prevHist) && hist > 0 && hist > prevHist;
  const histS = isFiniteNumber(hist) && isFiniteNumber(prevHist) && hist < 0 && hist < prevHist;

  const trigL =
    p.breakout_bars > 0
      ? isFiniteNumber(dcHighVal) && candle.close > dcHighVal
      : !prevRibL || (isFiniteNumber(hist) && isFiniteNumber(prevHist) && hist > 0 && prevHist <= 0);
  const trigS =
    p.breakout_bars > 0
      ? isFiniteNumber(dcLowVal) && candle.close < dcLowVal
      : !prevRibS || (isFiniteNumber(hist) && isFiniteNumber(prevHist) && hist < 0 && prevHist >= 0);

  const volOk = p.vol_mult > 0 ? isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val : true;
  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const rsiL = isFiniteNumber(rsiVal) && rsiVal >= 50 && rsiVal <= 74;
  const rsiS = isFiniteNumber(rsiVal) && rsiVal >= 26 && rsiVal <= 50;

  const rawLong = ribL && trigL && histL && rsiL && volOk && adxOk && macL;
  const rawShort = ribS && trigS && histS && rsiS && volOk && adxOk && macS;

  const costOk =
    p.cost_gate_mult > 0
      ? isFiniteNumber(atrVal) && candle.close > 0 && atrVal / candle.close >= p.cost_gate_mult * p.rt_cost
      : true;

  return {
    ribL,
    ribS,
    rawLong,
    rawShort,
    condLong: rawLong && costOk && t4L,
    condShort: rawShort && costOk && t4S,
  };
}

/**
 * Offline batch evaluator for Delta `scalp_ema_ribbon` (`strategies.py:L1263-L1321`).
 */
export function evaluateDeltaScalpEmaRibbonStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaScalpEmaRibbonParams,
  DeltaScalpEmaRibbonIndicators,
  typeof DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID,
  typeof DELTA_SCALP_EMA_RIBBON_RULE_ID,
  typeof DELTA_SCALP_EMA_RIBBON_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaScalpEmaRibbonParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const ema1Series = deltaEma(closes, p.ema1);
  const ema2Series = deltaEma(closes, p.ema2);
  const ema3Series = deltaEma(closes, p.ema3);
  const ema4Series = deltaEma(closes, p.ema4);
  const emaMacro = p.macro_ema > 0 ? deltaEma(closes, p.macro_ema) : new Array<DeltaValue>(len).fill(null);
  const macdObj = deltaMacd(closes, 8, 21, 5);
  const rsi14 = deltaRsi(closes, 14);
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
  let prevRibL = false;
  let prevRibS = false;

  for (let i = 0; i < len; i++) {
    const reg = macro ? macro[i]! : { allowLong100: true, allowShort100: true, allowLong200: true, allowShort200: true };
    const r = evaluateScalpEmaRibbonBar(
      candles[i]!,
      ema1Series[i] ?? null,
      ema2Series[i] ?? null,
      ema3Series[i] ?? null,
      ema4Series[i] ?? null,
      emaMacro[i] ?? null,
      macdObj.macdHist[i] ?? null,
      i > 0 ? (macdObj.macdHist[i - 1] ?? null) : null,
      rsi14[i] ?? null,
      adx14[i] ?? null,
      volSma20[i] ?? null,
      dcHigh[i] ?? null,
      dcLow[i] ?? null,
      atr14[i] ?? null,
      prevRibL,
      prevRibS,
      reg,
      p,
    );
    prevRibL = r.ribL;
    prevRibS = r.ribS;
    rawCondLong[i] = r.rawLong;
    rawCondShort[i] = r.rawShort;
    condLong[i] = r.rawLong && costAllowed[i]! && reg.allowLong200;
    condShort[i] = r.rawShort && costAllowed[i]! && reg.allowShort200;
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID,
    ruleId: DELTA_SCALP_EMA_RIBBON_RULE_ID,
    version: DELTA_SCALP_EMA_RIBBON_VERSION,
    parameters: p,
    indicators: {
      ema1Series,
      ema2Series,
      ema3Series,
      ema4Series,
      emaMacro,
      macd: macdObj.macd,
      macdSignal: macdObj.macdSignal,
      macdHist: macdObj.macdHist,
      rsi14,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `scalp_ema_ribbon`.
 */
export function createDeltaScalpEmaRibbonIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaScalpEmaRibbonParams,
  typeof DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID,
  typeof DELTA_SCALP_EMA_RIBBON_RULE_ID,
  typeof DELTA_SCALP_EMA_RIBBON_VERSION
> {
  const p = normalizeDeltaScalpEmaRibbonParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const e1Stream = new StreamingSeededEwm(p.ema1, 2.0 / (p.ema1 + 1));
  const e2Stream = new StreamingSeededEwm(p.ema2, 2.0 / (p.ema2 + 1));
  const e3Stream = new StreamingSeededEwm(p.ema3, 2.0 / (p.ema3 + 1));
  const e4Stream = new StreamingSeededEwm(p.ema4, 2.0 / (p.ema4 + 1));
  const macroEmaStream = p.macro_ema > 0 ? new StreamingSeededEwm(p.macro_ema, 2.0 / (p.macro_ema + 1)) : null;
  const macdStream = new StreamingMacd(8, 21, 5);
  const rsiStream = new StreamingRsi(14);
  const adxStream = new StreamingAdx(14);
  const volSmaStream = p.vol_mult > 0 ? new StreamingSma(20) : null;
  const dcHighStream = p.breakout_bars > 0 ? new StreamingRollingExtremum('max', p.breakout_bars) : null;
  const dcLowStream = p.breakout_bars > 0 ? new StreamingRollingExtremum('min', p.breakout_bars) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;

  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;
  let prevHist: DeltaValue = null;
  let prevRibL = false;
  let prevRibS = false;

  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_SCALP_EMA_RIBBON_TEMPLATE_ID,
      ruleId: DELTA_SCALP_EMA_RIBBON_RULE_ID,
      version: DELTA_SCALP_EMA_RIBBON_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const e1 = e1Stream.update(candle.close);
      const e2 = e2Stream.update(candle.close);
      const e3 = e3Stream.update(candle.close);
      const e4 = e4Stream.update(candle.close);
      const em = macroEmaStream ? macroEmaStream.update(candle.close) : null;
      const hist = macdStream.update(candle.close).macdHist;
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream ? volSmaStream.update(candle.volume) : null;
      const dcHigh = dcHighStream ? dcHighStream.update(prevHigh) : null;
      const dcLow = dcLowStream ? dcLowStream.update(prevLow) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateScalpEmaRibbonBar(
        candle,
        e1,
        e2,
        e3,
        e4,
        em,
        hist,
        prevHist,
        rsiVal,
        adxVal,
        volSmaVal,
        dcHigh,
        dcLow,
        atrVal,
        prevRibL,
        prevRibS,
        regime,
        p,
      );

      prevHigh = candle.high;
      prevLow = candle.low;
      prevHist = hist;
      prevRibL = r.ribL;
      prevRibS = r.ribS;

      return {
        rawCondLong: r.rawLong,
        rawCondShort: r.rawShort,
        condLong: r.condLong,
        condShort: r.condShort,
      };
    },
  );
}
