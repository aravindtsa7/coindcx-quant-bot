import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaAdx,
  deltaAtr,
  deltaClosed4hRegime,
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

export const DELTA_ALT_EMA_WAVE_TEMPLATE_ID = 'alt_ema_wave' as const;
export const DELTA_ALT_EMA_WAVE_RULE_ID = 'alt_ema_wave' as const;
export const DELTA_ALT_EMA_WAVE_VERSION = '1.0.0' as const;

export type DeltaAltEmaWaveParams = {
  readonly fast_ema: number;
  readonly mid_ema: number;
  readonly slow_ema: number;
  readonly adx_min: number;
  readonly pullback_tol: number;
  readonly rsi_long_min: number;
  readonly rsi_long_max: number;
  readonly rsi_short_min: number;
  readonly rsi_short_max: number;
  readonly vol_mult: number;
  readonly cost_gate_mult: number;
  readonly rt_cost: number;
  readonly use_4h_trend: boolean;
};

export interface DeltaAltEmaWaveIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly emaFast: readonly DeltaValue[];
  readonly emaMid: readonly DeltaValue[];
  readonly emaSlow: readonly DeltaValue[];
  readonly vwap: readonly DeltaValue[];
  readonly rsi14: readonly DeltaValue[];
  readonly adx14: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
  readonly atr14: readonly DeltaValue[];
}

export function normalizeDeltaAltEmaWaveParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaAltEmaWaveParams {
  return normalizeDeltaRuleFromContract<DeltaAltEmaWaveParams>(DELTA_ALT_EMA_WAVE_RULE_ID, raw, mode);
}

function evaluateAltEmaWaveBar(
  candle: DeltaCandle,
  ef: DeltaValue,
  em: DeltaValue,
  es: DeltaValue,
  vw: DeltaValue,
  rsiVal: DeltaValue,
  adxVal: DeltaValue,
  volSma20Val: DeltaValue,
  atrVal: DeltaValue,
  regime: MacroRegimeFlags,
  p: DeltaAltEmaWaveParams,
): { readonly rawLong: boolean; readonly rawShort: boolean; readonly condLong: boolean; readonly condShort: boolean } {
  const t4L = p.use_4h_trend ? regime.allowLong200 : true;
  const t4S = p.use_4h_trend ? regime.allowShort200 : true;

  const adxOk = isFiniteNumber(adxVal) && adxVal >= p.adx_min;
  const volOk = p.vol_mult > 0 ? isFiniteNumber(volSma20Val) && candle.volume >= p.vol_mult * volSma20Val : true;

  const stackL =
    isFiniteNumber(ef) &&
    isFiniteNumber(em) &&
    isFiniteNumber(es) &&
    isFiniteNumber(vw) &&
    ef > em &&
    em > es &&
    candle.close > vw;
  const stackS =
    isFiniteNumber(ef) &&
    isFiniteNumber(em) &&
    isFiniteNumber(es) &&
    isFiniteNumber(vw) &&
    ef < em &&
    em < es &&
    candle.close < vw;

  const dipL =
    isFiniteNumber(em) &&
    isFiniteNumber(ef) &&
    candle.low <= em * (1.0 + p.pullback_tol) &&
    candle.close > ef &&
    candle.close > candle.open;
  const dipS =
    isFiniteNumber(em) &&
    isFiniteNumber(ef) &&
    candle.high >= em * (1.0 - p.pullback_tol) &&
    candle.close < ef &&
    candle.close < candle.open;

  const rsiL = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_long_min && rsiVal <= p.rsi_long_max;
  const rsiS = isFiniteNumber(rsiVal) && rsiVal >= p.rsi_short_min && rsiVal <= p.rsi_short_max;

  const rawLong = stackL && dipL && rsiL && adxOk && volOk;
  const rawShort = stackS && dipS && rsiS && adxOk && volOk;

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
 * Offline batch evaluator for Delta `alt_ema_wave` (`strategies.py:L1435-L1479`).
 */
export function evaluateDeltaAltEmaWaveStrategy(
  candles: readonly DeltaCandle[],
  rawParams: unknown = {},
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaAltEmaWaveParams,
  DeltaAltEmaWaveIndicators,
  typeof DELTA_ALT_EMA_WAVE_TEMPLATE_ID,
  typeof DELTA_ALT_EMA_WAVE_RULE_ID,
  typeof DELTA_ALT_EMA_WAVE_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const p = normalizeDeltaAltEmaWaveParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');

  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const emaFast = deltaEma(closes, p.fast_ema);
  const emaMid = deltaEma(closes, p.mid_ema);
  const emaSlow = deltaEma(closes, p.slow_ema);
  const vwap = deltaUtcDayVwap(candles);
  const rsi14 = deltaRsi(closes, 14);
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
    const r = evaluateAltEmaWaveBar(
      candles[i]!,
      emaFast[i] ?? null,
      emaMid[i] ?? null,
      emaSlow[i] ?? null,
      vwap[i] ?? null,
      rsi14[i] ?? null,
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
    templateId: DELTA_ALT_EMA_WAVE_TEMPLATE_ID,
    ruleId: DELTA_ALT_EMA_WAVE_RULE_ID,
    version: DELTA_ALT_EMA_WAVE_VERSION,
    parameters: p,
    indicators: {
      emaFast,
      emaMid,
      emaSlow,
      vwap,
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
 * Bounded O(1)-per-bar incremental evaluator for Delta `alt_ema_wave`.
 */
export function createDeltaAltEmaWaveIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaAltEmaWaveParams,
  typeof DELTA_ALT_EMA_WAVE_TEMPLATE_ID,
  typeof DELTA_ALT_EMA_WAVE_RULE_ID,
  typeof DELTA_ALT_EMA_WAVE_VERSION
> {
  const p = normalizeDeltaAltEmaWaveParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const fastStream = new StreamingSeededEwm(p.fast_ema, 2.0 / (p.fast_ema + 1));
  const midStream = new StreamingSeededEwm(p.mid_ema, 2.0 / (p.mid_ema + 1));
  const slowStream = new StreamingSeededEwm(p.slow_ema, 2.0 / (p.slow_ema + 1));
  const vwapStream = new StreamingUtcDayVwap();
  const rsiStream = new StreamingRsi(14);
  const adxStream = new StreamingAdx(14);
  const volSmaStream = p.vol_mult > 0 ? new StreamingSma(20) : null;
  const atrStream = p.cost_gate_mult > 0 ? new StreamingAtr(14) : null;
  return createMacroAwareOfflineIncrementalRunner(
    {
      templateId: DELTA_ALT_EMA_WAVE_TEMPLATE_ID,
      ruleId: DELTA_ALT_EMA_WAVE_RULE_ID,
      version: DELTA_ALT_EMA_WAVE_VERSION,
      parameters: p,
      timeframeMinutes,
      macroEnabled: p.use_4h_trend,
      ...(options !== undefined ? { options } : {}),
    },
    (candle, regime) => {
      const ef = fastStream.update(candle.close);
      const em = midStream.update(candle.close);
      const es = slowStream.update(candle.close);
      const vw = vwapStream.update(candle);
      const rsiVal = rsiStream.update(candle.close);
      const adxVal = adxStream.update(candle);
      const volSmaVal = volSmaStream ? volSmaStream.update(candle.volume) : null;
      const atrVal = atrStream ? atrStream.update(candle) : null;

      const r = evaluateAltEmaWaveBar(
        candle,
        ef,
        em,
        es,
        vw,
        rsiVal,
        adxVal,
        volSmaVal,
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
