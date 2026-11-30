import {
  assertSupportedDeltaTimeframe,
  assertValidStrategyCandles,
  deltaBollingerBands,
  deltaEma,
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
  StreamingRollingMean,
  StreamingRollingQuantile,
  StreamingRollingStdPop,
  StreamingSeededEwm,
  buildDeltaSignalEvents,
  createOfflineDeltaIncrementalRunner,
  deltaSignalFromConditions,
  resolveAuthenticClosed4hMacroSource,
} from './signal-helpers';
import type {
  DeltaIncrementalEvaluator,
  DeltaIncrementalEvaluatorOptions,
  DeltaStrategyEvaluationOptions,
  DeltaStrategyEvaluationResult,
} from './types';

export const DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID = 'bollinger_breakout' as const;
export const DELTA_BOLLINGER_BREAKOUT_RULE_ID = 'bollinger_breakout' as const;
export const DELTA_BOLLINGER_BREAKOUT_VERSION = '1.0.0' as const;

export type DeltaBollingerBreakoutParams = {
  readonly bb_period: number;
  readonly bb_std: number;
  readonly vol_mult: number;
  readonly ema_filter: number;
};

export interface DeltaBollingerBreakoutIndicators extends Readonly<Record<string, readonly DeltaValue[]>> {
  readonly bbMid: readonly DeltaValue[];
  readonly bbUpper: readonly DeltaValue[];
  readonly bbLower: readonly DeltaValue[];
  readonly bbBandwidth: readonly DeltaValue[];
  readonly bwP60: readonly DeltaValue[];
  readonly emaFilter: readonly DeltaValue[];
  readonly volSma20: readonly DeltaValue[];
}

export function normalizeDeltaBollingerBreakoutParams(
  raw: unknown = {},
  mode: DeltaParameterValidationMode = 'PYTHON_SOURCE',
): DeltaBollingerBreakoutParams {
  return normalizeDeltaRuleFromContract<DeltaBollingerBreakoutParams>(
    DELTA_BOLLINGER_BREAKOUT_RULE_ID,
    raw,
    mode,
  );
}

function evaluateBollingerBreakoutBar(
  candle: DeltaCandle,
  bbUpper: DeltaValue,
  bbLower: DeltaValue,
  prevBbw: DeltaValue,
  prevBwP60: DeltaValue,
  volSma20: DeltaValue,
  emaFilterVal: DeltaValue,
  p: DeltaBollingerBreakoutParams,
): { readonly condLong: boolean; readonly condShort: boolean } {
  const squeeze = isFiniteNumber(prevBbw) && isFiniteNumber(prevBwP60) && prevBbw < prevBwP60;
  const volOk = isFiniteNumber(volSma20) && candle.volume >= p.vol_mult * volSma20;
  if (!squeeze || !volOk || !isFiniteNumber(emaFilterVal)) {
    return { condLong: false, condShort: false };
  }
  return {
    condLong: isFiniteNumber(bbUpper) && candle.close > bbUpper && candle.close > emaFilterVal,
    condShort: isFiniteNumber(bbLower) && candle.close < bbLower && candle.close < emaFilterVal,
  };
}

/**
 * Batch evaluator for Delta `bollinger_breakout` (`strategies.py:L1071-L1088`).
 */
export function evaluateDeltaBollingerBreakout(
  candles: readonly DeltaCandle[],
  rawParams: unknown,
  options: DeltaStrategyEvaluationOptions,
): DeltaStrategyEvaluationResult<
  DeltaBollingerBreakoutParams,
  DeltaBollingerBreakoutIndicators,
  typeof DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_BOLLINGER_BREAKOUT_RULE_ID,
  typeof DELTA_BOLLINGER_BREAKOUT_VERSION
> {
  const tfMin = assertSupportedDeltaTimeframe(options.timeframeMinutes);
  assertValidStrategyCandles(candles, tfMin, {
    ...(options.gapPolicy !== undefined ? { gapPolicy: options.gapPolicy } : {}),
  });
  if (options.bars4h !== undefined) {
    resolveAuthenticClosed4hMacroSource(options.bars4h, options.macroGapPolicy ?? 'ALLOW_GAPS');
  }
  const p = normalizeDeltaBollingerBreakoutParams(rawParams, options.parameterMode ?? 'PYTHON_SOURCE');
  const len = candles.length;
  const closes = new Array<number>(len);
  const volumes = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    closes[i] = candles[i]!.close;
    volumes[i] = candles[i]!.volume;
  }

  const bb = deltaBollingerBands(closes, p.bb_period, p.bb_std);
  const emaFilter = deltaEma(closes, p.ema_filter);
  const volSma20 = deltaSma(volumes, 20);
  const bwP60 = deltaRollingQuantile(bb.bbBandwidth, 50, 0.6, 50);
  const prevBbwSeries = deltaShift(bb.bbBandwidth, 1);
  const prevBwP60Series = deltaShift(bwP60, 1);

  const rawCondLong = new Array<boolean>(len);
  const rawCondShort = new Array<boolean>(len);
  for (let i = 0; i < len; i++) {
    const res = evaluateBollingerBreakoutBar(
      candles[i]!,
      bb.bbUpper[i] ?? null,
      bb.bbLower[i] ?? null,
      prevBbwSeries[i] ?? null,
      prevBwP60Series[i] ?? null,
      volSma20[i] ?? null,
      emaFilter[i] ?? null,
      p,
    );
    rawCondLong[i] = res.condLong;
    rawCondShort[i] = res.condShort;
  }

  const condLong = rawCondLong.slice();
  const condShort = rawCondShort.slice();
  const signal = deltaSignalFromConditions(condLong, condShort);
  const events = buildDeltaSignalEvents(candles, rawCondLong, rawCondShort, condLong, condShort, signal);

  return {
    templateId: DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID,
    ruleId: DELTA_BOLLINGER_BREAKOUT_RULE_ID,
    version: DELTA_BOLLINGER_BREAKOUT_VERSION,
    parameters: p,
    indicators: {
      bbMid: bb.bbMid,
      bbUpper: bb.bbUpper,
      bbLower: bb.bbLower,
      bbBandwidth: bb.bbBandwidth,
      bwP60,
      emaFilter,
      volSma20,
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
 * Bounded per-bar incremental evaluator for Delta `bollinger_breakout`
 * (O(1) moving averages/stddev, O(50) sorted-buffer quantile over fixed 50-bar window).
 */
export function createDeltaBollingerBreakoutIncrementalEvaluator(
  rawParams: unknown,
  timeframeMinutes: number,
  options?: DeltaIncrementalEvaluatorOptions,
): DeltaIncrementalEvaluator<
  DeltaBollingerBreakoutParams,
  typeof DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID,
  typeof DELTA_BOLLINGER_BREAKOUT_RULE_ID,
  typeof DELTA_BOLLINGER_BREAKOUT_VERSION
> {
  const p = normalizeDeltaBollingerBreakoutParams(rawParams, options?.parameterMode ?? 'PYTHON_SOURCE');
  const bbMidStream = new StreamingRollingMean(p.bb_period, p.bb_period);
  const bbStdStream = new StreamingRollingStdPop(p.bb_period, p.bb_period);
  const bwQuantileStream = new StreamingRollingQuantile(50, 0.6, 50);
  const emaFilterStream = new StreamingSeededEwm(p.ema_filter, 2.0 / (p.ema_filter + 1));
  const volSmaStream = new StreamingRollingMean(20, 20);

  let prevBbw: DeltaValue = null;
  let prevBwP60: DeltaValue = null;

  return createOfflineDeltaIncrementalRunner(
    {
      templateId: DELTA_BOLLINGER_BREAKOUT_TEMPLATE_ID,
      ruleId: DELTA_BOLLINGER_BREAKOUT_RULE_ID,
      version: DELTA_BOLLINGER_BREAKOUT_VERSION,
      parameters: p,
      timeframeMinutes,
      ...(options !== undefined ? { options } : {}),
    },
    (candle) => {
      const m = bbMidStream.update(candle.close);
      const s = bbStdStream.update(candle.close);
      let bbUpper: DeltaValue = null;
      let bbLower: DeltaValue = null;
      let bbw: DeltaValue = null;
      if (isFiniteNumber(m) && isFiniteNumber(s)) {
        bbUpper = m + p.bb_std * s;
        bbLower = m - p.bb_std * s;
        bbw = m === 0 ? null : (bbUpper - bbLower) / m;
      }
      const bwP60 = bwQuantileStream.update(bbw);
      const emaFilterVal = emaFilterStream.update(candle.close);
      const volSma20 = volSmaStream.update(candle.volume);

      const res = evaluateBollingerBreakoutBar(
        candle,
        bbUpper,
        bbLower,
        prevBbw,
        prevBwP60,
        volSma20,
        emaFilterVal,
        p,
      );

      prevBbw = bbw;
      prevBwP60 = bwP60;
      return res;
    },
  );
}
