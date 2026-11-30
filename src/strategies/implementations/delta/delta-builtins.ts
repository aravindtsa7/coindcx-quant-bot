import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaDonchian,
  deltaEma,
  deltaKeltnerChannels,
  deltaMacd,
  deltaRollingAnyTrue,
  deltaRollingQuantile,
  deltaRsi,
  deltaShift,
  deltaSma,
  deltaSupertrend,
  deltaUtcDayVwap,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaValue,
} from '../../core/delta-indicators';
import {
  type DeltaBuiltinStrategyId,
  type DeltaParameterValidationMode,
  normalizeDeltaRuleFromContract,
} from '../../core/delta-parameter-contracts';
import {
  StreamingAdx,
  StreamingAtr,
  StreamingKeltnerChannels,
  StreamingMacd,
  StreamingRollingExtremum,
  StreamingRollingMean,
  StreamingRollingQuantile,
  StreamingRollingStdPop,
  StreamingRsi,
  StreamingSeededEwm,
  StreamingSma,
  StreamingSupertrend,
  StreamingUtcDayVwap,
  buildDeltaSignalEvents,
  createMacroAwareOfflineIncrementalRunner,
  deltaSignalFromConditions,
} from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaSignal,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_BUILTIN_VERSION = '1.0.0' as const;

export const DELTA_BUILTIN_STRATEGY_IDS: readonly DeltaBuiltinStrategyId[] = Object.freeze([
  'supertrend_ema_rsi',
  'bollinger_volume_breakout',
  'vwap_ema_pullback',
  'donchian_atr_breakout',
  'ema_macd_trend',
  'keltner_squeeze_momentum',
  'supertrend_donchian_trend',
]);

export type DeltaBuiltinStrategyParams = Readonly<Record<string, never>>;

export type DeltaBuiltinIndicators = Readonly<Record<string, readonly DeltaValue[]>>;

export function normalizeDeltaBuiltinParams(
  builtinId: DeltaBuiltinStrategyId,
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaBuiltinStrategyParams {
  return normalizeDeltaRuleFromContract<DeltaBuiltinStrategyParams>(builtinId, raw, mode);
}

// ============================================================================
// Shared Pure Per-Bar Evaluators (Batch + Incremental execute identical math)
// ============================================================================

function evalSupertrendEmaRsiBar(
  close: number,
  prevClose: DeltaValue,
  e21: DeltaValue,
  prevE21: DeltaValue,
  e200: DeltaValue,
  rsi14: DeltaValue,
  adx14: DeltaValue,
  dir: 1 | -1 | null,
  prevDir: 1 | -1 | null,
): { readonly long: boolean; readonly short: boolean } {
  const flipUp = dir === 1 && prevDir === -1;
  const flipDn = dir === -1 && prevDir === 1;
  const crossUp =
    isFiniteNumber(e21) &&
    isFiniteNumber(prevClose) &&
    isFiniteNumber(prevE21) &&
    close > e21 &&
    prevClose <= prevE21;
  const crossDn =
    isFiniteNumber(e21) &&
    isFiniteNumber(prevClose) &&
    isFiniteNumber(prevE21) &&
    close < e21 &&
    prevClose >= prevE21;
  const adxOk = isFiniteNumber(adx14) && adx14 >= 18;

  const long =
    isFiniteNumber(e200) &&
    close > e200 &&
    dir === 1 &&
    (flipUp || crossUp) &&
    isFiniteNumber(rsi14) &&
    rsi14 >= 50 &&
    rsi14 <= 72 &&
    adxOk;
  const short =
    isFiniteNumber(e200) &&
    close < e200 &&
    dir === -1 &&
    (flipDn || crossDn) &&
    isFiniteNumber(rsi14) &&
    rsi14 >= 28 &&
    rsi14 <= 50 &&
    adxOk;
  return { long, short };
}

function evalBollingerVolumeBreakoutBar(
  candle: DeltaCandle,
  bbUpper: DeltaValue,
  bbLower: DeltaValue,
  prevBbw: DeltaValue,
  prevBwP60: DeltaValue,
  ema50: DeltaValue,
  volSma20: DeltaValue,
): { readonly long: boolean; readonly short: boolean } {
  const squeeze = isFiniteNumber(prevBbw) && isFiniteNumber(prevBwP60) && prevBbw < prevBwP60;
  const volOk = isFiniteNumber(volSma20) && candle.volume >= 1.3 * volSma20;
  const long =
    squeeze &&
    volOk &&
    isFiniteNumber(bbUpper) &&
    candle.close > bbUpper &&
    isFiniteNumber(ema50) &&
    candle.close > ema50;
  const short =
    squeeze &&
    volOk &&
    isFiniteNumber(bbLower) &&
    candle.close < bbLower &&
    isFiniteNumber(ema50) &&
    candle.close < ema50;
  return { long, short };
}

function evalVwapEmaPullbackBar(
  candle: DeltaCandle,
  vw: DeltaValue,
  e9: DeltaValue,
  e21: DeltaValue,
  e50: DeltaValue,
  rsi14: DeltaValue,
): { readonly long: boolean; readonly short: boolean } {
  const bandsOk = isFiniteNumber(vw) && isFiniteNumber(e9) && isFiniteNumber(e21) && isFiniteNumber(e50);
  if (!bandsOk || !isFiniteNumber(rsi14)) return { long: false, short: false };
  const long =
    candle.close > vw &&
    e9 > e21 &&
    e21 > e50 &&
    candle.low <= e21 * 1.002 &&
    candle.close > e9 &&
    rsi14 > 50;
  const short =
    candle.close < vw &&
    e9 < e21 &&
    e21 < e50 &&
    candle.high >= e21 * 0.998 &&
    candle.close < e9 &&
    rsi14 < 50;
  return { long, short };
}

function evalDonchianAtrBreakoutBar(
  candle: DeltaCandle,
  dcHigh: DeltaValue,
  dcLow: DeltaValue,
  e200: DeltaValue,
  adx14: DeltaValue,
  volSma20: DeltaValue,
): { readonly long: boolean; readonly short: boolean } {
  const gatesOk =
    isFiniteNumber(adx14) &&
    adx14 >= 20 &&
    isFiniteNumber(volSma20) &&
    candle.volume > 1.2 * volSma20 &&
    isFiniteNumber(e200);
  if (!gatesOk) return { long: false, short: false };
  const long = isFiniteNumber(dcHigh) && candle.close > dcHigh && candle.close > e200;
  const short = isFiniteNumber(dcLow) && candle.close < dcLow && candle.close < e200;
  return { long, short };
}

function evalEmaMacdTrendBar(
  close: number,
  e21: DeltaValue,
  e55: DeltaValue,
  e200: DeltaValue,
  rsi14: DeltaValue,
  h: DeltaValue,
  h1: DeltaValue,
  h2: DeltaValue,
): { readonly long: boolean; readonly short: boolean } {
  if (!isFiniteNumber(e21) || !isFiniteNumber(e55) || !isFiniteNumber(e200) || !isFiniteNumber(rsi14)) {
    return { long: false, short: false };
  }
  const histUp =
    isFiniteNumber(h) &&
    isFiniteNumber(h1) &&
    ((h > 0 && h1 <= 0) || (h > 0 && h > h1 && isFiniteNumber(h2) && h1 <= h2));
  const histDn =
    isFiniteNumber(h) &&
    isFiniteNumber(h1) &&
    ((h < 0 && h1 >= 0) || (h < 0 && h < h1 && isFiniteNumber(h2) && h1 >= h2));
  const long = close > e200 && e21 > e55 && histUp && rsi14 >= 52 && rsi14 <= 70;
  const short = close < e200 && e21 < e55 && histDn && rsi14 >= 30 && rsi14 <= 48;
  return { long, short };
}

function evalKeltnerSqueezeMomentumBar(
  close: number,
  prev3Close: DeltaValue,
  bbUpper: DeltaValue,
  bbLower: DeltaValue,
  kcUpper: DeltaValue,
  kcLower: DeltaValue,
  recentSqueeze: boolean,
  prevBbw: DeltaValue,
  prevBbwQ25: DeltaValue,
  e100: DeltaValue,
  rsi14: DeltaValue,
  adx14: DeltaValue,
): { readonly long: boolean; readonly short: boolean } {
  const lowVol = isFiniteNumber(prevBbw) && isFiniteNumber(prevBbwQ25) && prevBbw <= prevBbwQ25;
  const setup = recentSqueeze || lowVol;
  if (!setup || !isFiniteNumber(e100) || !isFiniteNumber(rsi14) || !isFiniteNumber(prev3Close) || !isFiniteNumber(adx14) || adx14 < 20) {
    return { long: false, short: false };
  }
  const long =
    isFiniteNumber(bbUpper) &&
    isFiniteNumber(kcUpper) &&
    bbUpper > kcUpper &&
    close > e100 &&
    rsi14 > 55 &&
    close > prev3Close;
  const short =
    isFiniteNumber(bbLower) &&
    isFiniteNumber(kcLower) &&
    bbLower < kcLower &&
    close < e100 &&
    rsi14 < 45 &&
    close < prev3Close;
  return { long, short };
}

function evalSupertrendDonchianTrendBar(
  close: number,
  dir: 1 | -1 | null,
  prevDir: 1 | -1 | null,
  dcHigh: DeltaValue,
  dcLow: DeltaValue,
  e100: DeltaValue,
): { readonly long: boolean; readonly short: boolean; readonly exitSignal: DeltaSignal } {
  const long =
    dir === 1 && isFiniteNumber(dcHigh) && close > dcHigh && isFiniteNumber(e100) && close > e100;
  const short =
    dir === -1 && isFiniteNumber(dcLow) && close < dcLow && isFiniteNumber(e100) && close < e100;
  const flipDn = dir === -1 && prevDir === 1;
  const flipUp = dir === 1 && prevDir === -1;
  const exitSignal: DeltaSignal = flipDn ? 1 : flipUp ? -1 : 0;
  return { long, short, exitSignal };
}

// ============================================================================
// Batch Evaluator
// ============================================================================

/**
 * Offline batch evaluator for all 7 built-in Delta strategies (`strategies.py:L339-L480`).
 */
export function evaluateDeltaBuiltinStrategy<TId extends DeltaBuiltinStrategyId>(
  builtinId: TId,
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaBuiltinStrategyParams,
  DeltaBuiltinIndicators,
  TId,
  TId,
  typeof DELTA_BUILTIN_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const params = normalizeDeltaBuiltinParams(builtinId, rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const condLong = new Array<boolean>(len);
  const condShort = new Array<boolean>(len);
  let indicators: DeltaBuiltinIndicators = {};
  let exitSignal: DeltaSignal[] | undefined;

  if (builtinId === 'supertrend_ema_rsi') {
    const ema21 = deltaEma(closes, 21);
    const ema200 = deltaEma(closes, 200);
    const rsi14 = deltaRsi(closes, 14);
    const adx14 = deltaAdx(candles, 14).adx;
    const st = deltaSupertrend(candles, 10, 3.0);
    indicators = {
      ema21,
      ema200,
      rsi14,
      adx14,
      supertrend: st.supertrend,
      stDirection: st.stDirection,
      stUpper: st.stUpper,
      stLower: st.stLower,
    };
    for (let i = 0; i < len; i++) {
      const r = evalSupertrendEmaRsiBar(
        closes[i]!,
        i > 0 ? closes[i - 1]! : null,
        ema21[i] ?? null,
        i > 0 ? (ema21[i - 1] ?? null) : null,
        ema200[i] ?? null,
        rsi14[i] ?? null,
        adx14[i] ?? null,
        st.stDirection[i] ?? null,
        i > 0 ? (st.stDirection[i - 1] ?? null) : null,
      );
      condLong[i] = r.long;
      condShort[i] = r.short;
    }
  } else if (builtinId === 'bollinger_volume_breakout') {
    const bb = deltaBollingerBands(closes, 20, 2.0);
    const ema50 = deltaEma(closes, 50);
    const volSma20 = deltaSma(volumes, 20);
    const bwP60Prior = deltaShift(deltaRollingQuantile(bb.bbBandwidth, 50, 0.6, 50), 1);
    indicators = {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
      ema50,
      volSma20,
      bwP60Prior,
    };
    for (let i = 0; i < len; i++) {
      const r = evalBollingerVolumeBreakoutBar(
        candles[i]!,
        bb.bbUpper[i] ?? null,
        bb.bbLower[i] ?? null,
        i > 0 ? (bb.bbBandwidth[i - 1] ?? null) : null,
        bwP60Prior[i] ?? null,
        ema50[i] ?? null,
        volSma20[i] ?? null,
      );
      condLong[i] = r.long;
      condShort[i] = r.short;
    }
  } else if (builtinId === 'vwap_ema_pullback') {
    const vwap = deltaUtcDayVwap(candles);
    const ema9 = deltaEma(closes, 9);
    const ema21 = deltaEma(closes, 21);
    const ema50 = deltaEma(closes, 50);
    const rsi14 = deltaRsi(closes, 14);
    indicators = { vwap, ema9, ema21, ema50, rsi14 };
    for (let i = 0; i < len; i++) {
      const r = evalVwapEmaPullbackBar(
        candles[i]!,
        vwap[i] ?? null,
        ema9[i] ?? null,
        ema21[i] ?? null,
        ema50[i] ?? null,
        rsi14[i] ?? null,
      );
      condLong[i] = r.long;
      condShort[i] = r.short;
    }
  } else if (builtinId === 'donchian_atr_breakout') {
    const dc = deltaDonchian(candles, 20);
    const ema200 = deltaEma(closes, 200);
    const adx14 = deltaAdx(candles, 14).adx;
    const atr14 = deltaAtr(candles, 14);
    const volSma20 = deltaSma(volumes, 20);
    indicators = {
      dcHigh: dc.dcHigh,
      dcLow: dc.dcLow,
      ema200,
      adx14,
      atr14,
      volSma20,
    };
    for (let i = 0; i < len; i++) {
      const r = evalDonchianAtrBreakoutBar(
        candles[i]!,
        dc.dcHigh[i] ?? null,
        dc.dcLow[i] ?? null,
        ema200[i] ?? null,
        adx14[i] ?? null,
        volSma20[i] ?? null,
      );
      condLong[i] = r.long;
      condShort[i] = r.short;
    }
  } else if (builtinId === 'ema_macd_trend') {
    const ema21 = deltaEma(closes, 21);
    const ema55 = deltaEma(closes, 55);
    const ema200 = deltaEma(closes, 200);
    const rsi14 = deltaRsi(closes, 14);
    const m = deltaMacd(closes, 12, 26, 9);
    indicators = {
      ema21,
      ema55,
      ema200,
      rsi14,
      macd: m.macd,
      macdSignal: m.macdSignal,
      macdHist: m.macdHist,
    };
    for (let i = 0; i < len; i++) {
      const r = evalEmaMacdTrendBar(
        closes[i]!,
        ema21[i] ?? null,
        ema55[i] ?? null,
        ema200[i] ?? null,
        rsi14[i] ?? null,
        m.macdHist[i] ?? null,
        i > 0 ? (m.macdHist[i - 1] ?? null) : null,
        i > 1 ? (m.macdHist[i - 2] ?? null) : null,
      );
      condLong[i] = r.long;
      condShort[i] = r.short;
    }
  } else if (builtinId === 'keltner_squeeze_momentum') {
    const bb = deltaBollingerBands(closes, 20, 2.0);
    const kc = deltaKeltnerChannels(candles, 20, 14, 1.5);
    const ema100 = deltaEma(closes, 100);
    const rsi14 = deltaRsi(closes, 14);
    const adx14 = deltaAdx(candles, 14).adx;
    const squeezeOn = new Array<boolean>(len);
    for (let i = 0; i < len; i++) {
      const bu = bb.bbUpper[i];
      const bl = bb.bbLower[i];
      const ku = kc.kcUpper[i];
      const kl = kc.kcLower[i];
      squeezeOn[i] =
        isFiniteNumber(bu) && isFiniteNumber(ku) && bu < ku && isFiniteNumber(bl) && isFiniteNumber(kl) && bl > kl;
    }
    const recentSqueeze = deltaRollingAnyTrue(deltaShift(squeezeOn, 1), 6, 6);
    const bwQ25Prior = deltaShift(deltaRollingQuantile(bb.bbBandwidth, 100, 0.25, 100), 1);
    indicators = {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
      kcMid: kc.kcMid,
      kcUpper: kc.kcUpper,
      kcLower: kc.kcLower,
      ema100,
      rsi14,
      adx14,
      bwQ25Prior,
    };
    for (let i = 0; i < len; i++) {
      const r = evalKeltnerSqueezeMomentumBar(
        closes[i]!,
        i >= 3 ? closes[i - 3]! : null,
        bb.bbUpper[i] ?? null,
        bb.bbLower[i] ?? null,
        kc.kcUpper[i] ?? null,
        kc.kcLower[i] ?? null,
        recentSqueeze[i]!,
        i > 0 ? (bb.bbBandwidth[i - 1] ?? null) : null,
        bwQ25Prior[i] ?? null,
        ema100[i] ?? null,
        rsi14[i] ?? null,
        adx14[i] ?? null,
      );
      condLong[i] = r.long;
      condShort[i] = r.short;
    }
  } else {
    // supertrend_donchian_trend
    const st = deltaSupertrend(candles, 10, 3.0);
    const dc = deltaDonchian(candles, 15);
    const ema100 = deltaEma(closes, 100);
    exitSignal = new Array<DeltaSignal>(len);
    indicators = {
      supertrend: st.supertrend,
      stDirection: st.stDirection,
      stUpper: st.stUpper,
      stLower: st.stLower,
      dcHigh: dc.dcHigh,
      dcLow: dc.dcLow,
      ema100,
    };
    for (let i = 0; i < len; i++) {
      const r = evalSupertrendDonchianTrendBar(
        closes[i]!,
        st.stDirection[i] ?? null,
        i > 0 ? (st.stDirection[i - 1] ?? null) : null,
        dc.dcHigh[i] ?? null,
        dc.dcLow[i] ?? null,
        ema100[i] ?? null,
      );
      condLong[i] = r.long;
      condShort[i] = r.short;
      exitSignal[i] = r.exitSignal;
    }
  }

  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, condLong, condShort, condLong, condShort, signal, exitSignal);

  return {
    templateId: builtinId,
    ruleId: builtinId,
    version: DELTA_BUILTIN_VERSION,
    parameters: params,
    indicators,
    rawCondLong: [...condLong],
    rawCondShort: [...condShort],
    condLong,
    condShort,
    signal,
    ...(exitSignal !== undefined ? { exitSignal } : {}),
    events,
  };
}

// ============================================================================
// Incremental Evaluator
// ============================================================================

/**
 * Bounded O(1)-amortized incremental evaluator for all 7 built-in Delta strategies.
 */
export function createDeltaBuiltinIncrementalEvaluator<TId extends DeltaBuiltinStrategyId>(
  builtinId: TId,
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<DeltaBuiltinStrategyParams, TId, TId, typeof DELTA_BUILTIN_VERSION> {
  const params = normalizeDeltaBuiltinParams(builtinId, rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');

  if (builtinId === 'supertrend_ema_rsi') {
    const e21Stream = new StreamingSeededEwm(21, 2.0 / 22);
    const e200Stream = new StreamingSeededEwm(200, 2.0 / 201);
    const rsiStream = new StreamingRsi(14);
    const adxStream = new StreamingAdx(14);
    const stStream = new StreamingSupertrend(10, 3.0);
    let prevClose: DeltaValue = null;
    let prevE21: DeltaValue = null;
    let prevDir: 1 | -1 | null = null;
    return createMacroAwareOfflineIncrementalRunner(
      { templateId: builtinId, ruleId: builtinId, version: DELTA_BUILTIN_VERSION, parameters: params, timeframeMinutes, macroEnabled: false, ...(options !== undefined ? { options } : {}) },
      (candle) => {
        const e21 = e21Stream.update(candle.close);
        const e200 = e200Stream.update(candle.close);
        const rsiVal = rsiStream.update(candle.close);
        const adxVal = adxStream.update(candle);
        const dir = stStream.update(candle).stDirection;
        const r = evalSupertrendEmaRsiBar(candle.close, prevClose, e21, prevE21, e200, rsiVal, adxVal, dir, prevDir);
        prevClose = candle.close;
        prevE21 = e21;
        prevDir = dir;
        return { rawCondLong: r.long, rawCondShort: r.short, condLong: r.long, condShort: r.short };
      },
    );
  }

  if (builtinId === 'bollinger_volume_breakout') {
    const bbMidStream = new StreamingRollingMean(20);
    const bbStdStream = new StreamingRollingStdPop(20);
    const bwQ60Stream = new StreamingRollingQuantile(50, 0.6, 50);
    const e50Stream = new StreamingSeededEwm(50, 2.0 / 51);
    const volSmaStream = new StreamingSma(20);
    let prevBbw: DeltaValue = null;
    let prevBwQ60: DeltaValue = null;
    return createMacroAwareOfflineIncrementalRunner(
      { templateId: builtinId, ruleId: builtinId, version: DELTA_BUILTIN_VERSION, parameters: params, timeframeMinutes, macroEnabled: false, ...(options !== undefined ? { options } : {}) },
      (candle) => {
        const mid = bbMidStream.update(candle.close);
        const sd = bbStdStream.update(candle.close);
        const bbUpper = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid + 2.0 * sd : null;
        const bbLower = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid - 2.0 * sd : null;
        const bbw = isFiniteNumber(mid) && mid !== 0 && isFiniteNumber(bbUpper) && isFiniteNumber(bbLower) ? (bbUpper - bbLower) / mid : null;
        const bwQ60 = bwQ60Stream.update(bbw);
        const e50 = e50Stream.update(candle.close);
        const vs20 = volSmaStream.update(candle.volume);
        const r = evalBollingerVolumeBreakoutBar(candle, bbUpper, bbLower, prevBbw, prevBwQ60, e50, vs20);
        prevBbw = bbw;
        prevBwQ60 = bwQ60;
        return { rawCondLong: r.long, rawCondShort: r.short, condLong: r.long, condShort: r.short };
      },
    );
  }

  if (builtinId === 'vwap_ema_pullback') {
    const vwStream = new StreamingUtcDayVwap();
    const e9Stream = new StreamingSeededEwm(9, 2.0 / 10);
    const e21Stream = new StreamingSeededEwm(21, 2.0 / 22);
    const e50Stream = new StreamingSeededEwm(50, 2.0 / 51);
    const rsiStream = new StreamingRsi(14);
    return createMacroAwareOfflineIncrementalRunner(
      { templateId: builtinId, ruleId: builtinId, version: DELTA_BUILTIN_VERSION, parameters: params, timeframeMinutes, macroEnabled: false, ...(options !== undefined ? { options } : {}) },
      (candle) => {
        const r = evalVwapEmaPullbackBar(
          candle,
          vwStream.update(candle),
          e9Stream.update(candle.close),
          e21Stream.update(candle.close),
          e50Stream.update(candle.close),
          rsiStream.update(candle.close),
        );
        return { rawCondLong: r.long, rawCondShort: r.short, condLong: r.long, condShort: r.short };
      },
    );
  }

  if (builtinId === 'donchian_atr_breakout') {
    const dcHighStream = new StreamingRollingExtremum('max', 20);
    const dcLowStream = new StreamingRollingExtremum('min', 20);
    const e200Stream = new StreamingSeededEwm(200, 2.0 / 201);
    const adxStream = new StreamingAdx(14);
    const atrStream = new StreamingAtr(14);
    const volSmaStream = new StreamingSma(20);
    let prevHigh: DeltaValue = null;
    let prevLow: DeltaValue = null;
    return createMacroAwareOfflineIncrementalRunner(
      { templateId: builtinId, ruleId: builtinId, version: DELTA_BUILTIN_VERSION, parameters: params, timeframeMinutes, macroEnabled: false, ...(options !== undefined ? { options } : {}) },
      (candle) => {
        const dcHigh = dcHighStream.update(prevHigh);
        const dcLow = dcLowStream.update(prevLow);
        const e200 = e200Stream.update(candle.close);
        const adxVal = adxStream.update(candle);
        atrStream.update(candle);
        const vs20 = volSmaStream.update(candle.volume);
        const r = evalDonchianAtrBreakoutBar(candle, dcHigh, dcLow, e200, adxVal, vs20);
        prevHigh = candle.high;
        prevLow = candle.low;
        return { rawCondLong: r.long, rawCondShort: r.short, condLong: r.long, condShort: r.short };
      },
    );
  }

  if (builtinId === 'ema_macd_trend') {
    const e21Stream = new StreamingSeededEwm(21, 2.0 / 22);
    const e55Stream = new StreamingSeededEwm(55, 2.0 / 56);
    const e200Stream = new StreamingSeededEwm(200, 2.0 / 201);
    const rsiStream = new StreamingRsi(14);
    const macdStream = new StreamingMacd(12, 26, 9);
    let h1: DeltaValue = null;
    let h2: DeltaValue = null;
    return createMacroAwareOfflineIncrementalRunner(
      { templateId: builtinId, ruleId: builtinId, version: DELTA_BUILTIN_VERSION, parameters: params, timeframeMinutes, macroEnabled: false, ...(options !== undefined ? { options } : {}) },
      (candle) => {
        const e21 = e21Stream.update(candle.close);
        const e55 = e55Stream.update(candle.close);
        const e200 = e200Stream.update(candle.close);
        const rsiVal = rsiStream.update(candle.close);
        const h = macdStream.update(candle.close).macdHist;
        const r = evalEmaMacdTrendBar(candle.close, e21, e55, e200, rsiVal, h, h1, h2);
        h2 = h1;
        h1 = h;
        return { rawCondLong: r.long, rawCondShort: r.short, condLong: r.long, condShort: r.short };
      },
    );
  }

  if (builtinId === 'keltner_squeeze_momentum') {
    const bbMidStream = new StreamingRollingMean(20);
    const bbStdStream = new StreamingRollingStdPop(20);
    const kcStream = new StreamingKeltnerChannels(20, 14, 1.5);
    const recentSqStream = new StreamingRollingExtremum('max', 6, 6);
    const bwQ25Stream = new StreamingRollingQuantile(100, 0.25, 100);
    const e100Stream = new StreamingSeededEwm(100, 2.0 / 101);
    const rsiStream = new StreamingRsi(14);
    const adxStream = new StreamingAdx(14);
    let prevSqueeze: DeltaValue = null;
    let prevBbw: DeltaValue = null;
    let prevBwQ25: DeltaValue = null;
    const closeRing: number[] = [];
    return createMacroAwareOfflineIncrementalRunner(
      { templateId: builtinId, ruleId: builtinId, version: DELTA_BUILTIN_VERSION, parameters: params, timeframeMinutes, macroEnabled: false, ...(options !== undefined ? { options } : {}) },
      (candle) => {
        const mid = bbMidStream.update(candle.close);
        const sd = bbStdStream.update(candle.close);
        const bbUpper = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid + 2.0 * sd : null;
        const bbLower = isFiniteNumber(mid) && isFiniteNumber(sd) ? mid - 2.0 * sd : null;
        const bbw = isFiniteNumber(mid) && mid !== 0 && isFiniteNumber(bbUpper) && isFiniteNumber(bbLower) ? (bbUpper - bbLower) / mid : null;
        const kc = kcStream.update(candle);
        const recentSq = recentSqStream.update(prevSqueeze) === 1;
        const bwQ25 = bwQ25Stream.update(bbw);
        const e100 = e100Stream.update(candle.close);
        const rsiVal = rsiStream.update(candle.close);
        const adxVal = adxStream.update(candle);
        const prev3Close: DeltaValue = closeRing.length >= 3 ? closeRing[closeRing.length - 3]! : null;
        const r = evalKeltnerSqueezeMomentumBar(
          candle.close,
          prev3Close,
          bbUpper,
          bbLower,
          kc.kcUpper,
          kc.kcLower,
          recentSq,
          prevBbw,
          prevBwQ25,
          e100,
          rsiVal,
          adxVal,
        );
        const curSq =
          isFiniteNumber(bbUpper) &&
          isFiniteNumber(kc.kcUpper) &&
          bbUpper < kc.kcUpper &&
          isFiniteNumber(bbLower) &&
          isFiniteNumber(kc.kcLower) &&
          bbLower > kc.kcLower;
        prevSqueeze = curSq ? 1 : 0;
        prevBbw = bbw;
        prevBwQ25 = bwQ25;
        closeRing.push(candle.close);
        if (closeRing.length > 3) closeRing.shift();
        return { rawCondLong: r.long, rawCondShort: r.short, condLong: r.long, condShort: r.short };
      },
    );
  }

  // supertrend_donchian_trend
  const stStream = new StreamingSupertrend(10, 3.0);
  const dcHighStream = new StreamingRollingExtremum('max', 15);
  const dcLowStream = new StreamingRollingExtremum('min', 15);
  const e100Stream = new StreamingSeededEwm(100, 2.0 / 101);
  let prevHigh: DeltaValue = null;
  let prevLow: DeltaValue = null;
  let prevDir: 1 | -1 | null = null;
  return createMacroAwareOfflineIncrementalRunner(
    { templateId: builtinId, ruleId: builtinId, version: DELTA_BUILTIN_VERSION, parameters: params, timeframeMinutes, macroEnabled: false, ...(options !== undefined ? { options } : {}) },
    (candle) => {
      const dir = stStream.update(candle).stDirection;
      const dcHigh = dcHighStream.update(prevHigh);
      const dcLow = dcLowStream.update(prevLow);
      const e100 = e100Stream.update(candle.close);
      const r = evalSupertrendDonchianTrendBar(candle.close, dir, prevDir, dcHigh, dcLow, e100);
      prevHigh = candle.high;
      prevLow = candle.low;
      prevDir = dir;
      return {
        rawCondLong: r.long,
        rawCondShort: r.short,
        condLong: r.long,
        condShort: r.short,
        exitSignal: r.exitSignal,
      };
    },
  );
}
