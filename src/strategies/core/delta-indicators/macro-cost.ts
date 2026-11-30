import { deltaEma } from './moving-averages';
import {
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  assertPositiveInteger,
  assertSupportedDeltaTimeframe,
  assertValidClosed4hCandles,
  assertValidStrategyCandles,
  isFiniteNumber,
  type DeltaCandle,
  type DeltaGapPolicy,
  type DeltaValue,
} from './types';
import { deltaAtr } from './volatility';

/**
 * Pure causal index lookup for closed 4h availability (`validatedBars4h[k].closeTimeMs <= evaluationCloseTimeMs`).
 * Separated cleanly from candle validation so availability boundary assertions stay testable without malformed candles.
 */
export function resolveClosed4hAvailabilityIndex(
  evaluationCloseTimeMs: number,
  validatedBars4h: readonly DeltaCandle[],
): number {
  let lo = 0;
  let hi = validatedBars4h.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (validatedBars4h[mid]!.closeTimeMs <= evaluationCloseTimeMs) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/**
 * Aggregates UTC-aligned complete 4h bars from divisible lower-timeframe bars (`1m..2h` or `4h`).
 * Non-divisors such as `45m` are explicitly rejected: never fabricates 4h candles from non-divisible or partial bars.
 */
export function deltaAggregateClosed4h(
  candles: readonly DeltaCandle[],
  sourceTimeframeMinutes: number,
  options?: { readonly gapPolicy?: DeltaGapPolicy },
): DeltaCandle[] {
  const tf = assertSupportedDeltaTimeframe(sourceTimeframeMinutes);
  assertValidStrategyCandles(candles, tf, { gapPolicy: options?.gapPolicy ?? 'ALLOW_GAPS' });
  if (240 % tf !== 0) {
    throw new Error('true closed 4h candles from the 1m source are required for this timeframe');
  }
  if (tf === 240) {
    return candles.slice();
  }

  const expectedCount = 240 / tf;
  const stepMs = tf * ONE_MINUTE_MS;
  const out: DeltaCandle[] = [];
  let bucketOpen = -1;
  let open = 0;
  let high = -Infinity;
  let low = Infinity;
  let close = 0;
  let volume = 0;
  let count = 0;
  let prevOpen = -1;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const bOpen = Math.floor(c.openTimeMs / FOUR_HOURS_MS) * FOUR_HOURS_MS;
    if (bOpen !== bucketOpen || (count > 0 && c.openTimeMs !== prevOpen + stepMs)) {
      bucketOpen = bOpen;
      open = c.open;
      high = c.high;
      low = c.low;
      close = c.close;
      volume = c.volume;
      count = c.openTimeMs === bOpen ? 1 : 0;
      prevOpen = c.openTimeMs;
    } else {
      if (count > 0) {
        if (c.high > high) high = c.high;
        if (c.low < low) low = c.low;
        close = c.close;
        volume += c.volume;
        count++;
      }
      prevOpen = c.openTimeMs;
    }

    if (count === expectedCount && c.closeTimeMs === bOpen + FOUR_HOURS_MS) {
      out.push({
        openTimeMs: bOpen,
        closeTimeMs: bOpen + FOUR_HOURS_MS,
        open,
        high,
        low,
        close,
        volume,
      });
      bucketOpen = -1;
      count = 0;
    }
  }
  return out;
}

export interface DeltaTrendFilter4hPoint {
  readonly close4h: DeltaValue;
  readonly ema50_4h: DeltaValue;
  readonly ema200_4h: DeltaValue;
  readonly src4hOpenTimeMs: number | null;
  readonly availTimeMs: number | null;
  readonly allowLong: boolean;
  readonly allowShort: boolean;
}

/**
 * Matches Delta `trend_filter_4h(bars_htf, bars_4h, htf_minutes)` (`strategies.py:L215-L233`).
 * Strictly validates both strategy and external 4h candles and uses actual `closeTimeMs` for causal alignment.
 */
export function deltaTrendFilter4h(
  strategyCandles: readonly DeltaCandle[],
  bars4h: readonly DeltaCandle[],
  htfMinutes: number,
  options?: { readonly gapPolicy?: DeltaGapPolicy; readonly macroGapPolicy?: DeltaGapPolicy },
): DeltaTrendFilter4hPoint[] {
  const tf = assertSupportedDeltaTimeframe(htfMinutes);
  assertValidStrategyCandles(strategyCandles, tf, { gapPolicy: options?.gapPolicy ?? 'ALLOW_GAPS' });
  assertValidClosed4hCandles(bars4h, { gapPolicy: options?.macroGapPolicy ?? 'ALLOW_GAPS' });

  const closes4h = bars4h.map((b) => b.close);
  const ema50 = deltaEma(closes4h, 50);
  const ema200 = deltaEma(closes4h, 200);

  const result = new Array<DeltaTrendFilter4hPoint>(strategyCandles.length);
  let cursor = -1;

  for (let i = 0; i < strategyCandles.length; i++) {
    const closeTimeMs = strategyCandles[i]!.closeTimeMs;
    while (cursor + 1 < bars4h.length && bars4h[cursor + 1]!.closeTimeMs <= closeTimeMs) {
      cursor++;
    }
    if (cursor < 0) {
      result[i] = {
        close4h: null,
        ema50_4h: null,
        ema200_4h: null,
        src4hOpenTimeMs: null,
        availTimeMs: null,
        allowLong: false,
        allowShort: false,
      };
      continue;
    }
    const c4 = closes4h[cursor]!;
    const e50 = ema50[cursor]!;
    const e200 = ema200[cursor]!;
    const allowLong = isFiniteNumber(e50) && isFiniteNumber(e200) && c4 > e200 && e50 > e200;
    const allowShort = isFiniteNumber(e50) && isFiniteNumber(e200) && c4 < e200 && e50 < e200;
    result[i] = {
      close4h: c4,
      ema50_4h: e50,
      ema200_4h: e200,
      src4hOpenTimeMs: bars4h[cursor]!.openTimeMs,
      availTimeMs: bars4h[cursor]!.closeTimeMs,
      allowLong,
      allowShort,
    };
  }
  return result;
}

export interface DeltaClosed4hRegimePoint {
  readonly close4h: DeltaValue;
  readonly ema50_4h: DeltaValue;
  readonly ema100_4h: DeltaValue;
  readonly ema200_4h: DeltaValue;
  readonly availTimeMs: number | null;
  readonly allowLong200: boolean;
  readonly allowShort200: boolean;
  readonly allowLong100: boolean;
  readonly allowShort100: boolean;
}

export interface DeltaClosed4hRegimeOptions {
  readonly htfMinutes: number;
  readonly emaCustom?: number;
  readonly bars4h?: readonly DeltaCandle[];
  readonly gapPolicy?: DeltaGapPolicy;
  readonly macroGapPolicy?: DeltaGapPolicy;
}

/**
 * Matches Delta `_closed_4h_regime(bars, ema_custom=100, bars_4h=None)` (`strategies.py:L236-L279`).
 * Strictly validates all strategy & macro candles and resolves closed 4h availability from validated `closeTimeMs`.
 */
export function deltaClosed4hRegime(
  strategyCandles: readonly DeltaCandle[],
  options: DeltaClosed4hRegimeOptions,
): DeltaClosed4hRegimePoint[] {
  const htfMin = assertSupportedDeltaTimeframe(options.htfMinutes);
  assertValidStrategyCandles(strategyCandles, htfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  const customPeriod = Math.max(5, Math.trunc(options.emaCustom ?? 100));

  let bars4h: readonly DeltaCandle[];
  if (options.bars4h !== undefined) {
    assertValidClosed4hCandles(options.bars4h, { gapPolicy: options.macroGapPolicy ?? 'ALLOW_GAPS' });
    bars4h = options.bars4h;
  } else {
    bars4h = deltaAggregateClosed4h(strategyCandles, htfMin, { gapPolicy: options.gapPolicy ?? 'ALLOW_GAPS' });
  }

  const closes4h = bars4h.map((b) => b.close);
  const ema50 = deltaEma(closes4h, 50);
  const ema100 = deltaEma(closes4h, customPeriod);
  const ema200 = deltaEma(closes4h, 200);

  const result = new Array<DeltaClosed4hRegimePoint>(strategyCandles.length);
  let cursor = -1;

  for (let i = 0; i < strategyCandles.length; i++) {
    const closeTimeMs = strategyCandles[i]!.closeTimeMs;
    while (cursor + 1 < bars4h.length && bars4h[cursor + 1]!.closeTimeMs <= closeTimeMs) {
      cursor++;
    }
    if (cursor < 0) {
      result[i] = {
        close4h: null,
        ema50_4h: null,
        ema100_4h: null,
        ema200_4h: null,
        availTimeMs: null,
        allowLong200: false,
        allowShort200: false,
        allowLong100: false,
        allowShort100: false,
      };
      continue;
    }
    const c4 = closes4h[cursor]!;
    const e50 = ema50[cursor]!;
    const e100 = ema100[cursor]!;
    const e200 = ema200[cursor]!;
    result[i] = {
      close4h: c4,
      ema50_4h: e50,
      ema100_4h: e100,
      ema200_4h: e200,
      availTimeMs: bars4h[cursor]!.closeTimeMs,
      allowLong200: isFiniteNumber(e50) && isFiniteNumber(e200) && c4 > e200 && e50 > e200,
      allowShort200: isFiniteNumber(e50) && isFiniteNumber(e200) && c4 < e200 && e50 < e200,
      allowLong100: isFiniteNumber(e100) && c4 > e100,
      allowShort100: isFiniteNumber(e100) && c4 < e100,
    };
  }
  return result;
}

export interface DeltaCostGatePoint {
  readonly rawAtrRatio: DeltaValue;
  readonly rtCostFrac: number;
  readonly allow: boolean;
}

/**
 * Matches Delta `cost_gate(bars, taker_fee, gst_rate, slippage_bps, multiplier=2.0, atr_n=14)` (`strategies.py:L282-L288`).
 * Uses raw `atr(candles, atrN) / close` rather than any clamped protection distance.
 */
export function deltaCostGate(
  candles: readonly DeltaCandle[],
  params: {
    readonly takerFee: number;
    readonly gstRate: number;
    readonly slippageBps: number;
    readonly multiplier?: number;
    readonly atrPeriod?: number;
  },
): DeltaCostGatePoint[] {
  const atrPeriod = assertPositiveInteger(params.atrPeriod ?? 14, 'cost_gate_atr');
  const multiplier = params.multiplier ?? 2.0;
  if (
    !Number.isFinite(params.takerFee) ||
    !Number.isFinite(params.gstRate) ||
    !Number.isFinite(params.slippageBps) ||
    !Number.isFinite(multiplier) ||
    params.takerFee < 0 ||
    params.gstRate < 0 ||
    params.slippageBps < 0
  ) {
    throw new Error('INVALID_DELTA_COST_GATE_PARAMS');
  }
  const rtCostFrac = 2.0 * (params.takerFee * (1.0 + params.gstRate)) + 2.0 * (params.slippageBps / 10_000.0);
  const atrSeries = deltaAtr(candles, atrPeriod);
  return candles.map((c, i) => {
    const a = atrSeries[i];
    const ratio = isFiniteNumber(a) && c.close > 0 ? a / c.close : null;
    const allow = ratio !== null && ratio >= multiplier * rtCostFrac;
    return { rawAtrRatio: ratio, rtCostFrac, allow };
  });
}

/**
 * Inline custom-rule cost gate evaluation: respects `enabled === false` or `multiplier <= 0` disabled semantics.
 */
export function deltaInlineCostGate(
  candles: readonly DeltaCandle[],
  params: {
    readonly rtCost: number;
    readonly multiplier: number;
    readonly enabled?: boolean;
    readonly atrPeriod?: number;
  },
): boolean[] {
  if (!Number.isFinite(params.rtCost) || params.rtCost < 0 || !Number.isFinite(params.multiplier)) {
    throw new Error('INVALID_DELTA_INLINE_COST_GATE_PARAMS');
  }
  if (params.enabled === false || params.multiplier <= 0) {
    return new Array<boolean>(candles.length).fill(true);
  }
  const atrSeries = deltaAtr(candles, assertPositiveInteger(params.atrPeriod ?? 14, 'inline_cost_atr'));
  const threshold = params.multiplier * params.rtCost;
  return candles.map((c, i) => {
    const a = atrSeries[i];
    return isFiniteNumber(a) && c.close > 0 && a / c.close >= threshold;
  });
}
