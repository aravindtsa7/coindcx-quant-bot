import {
  deltaAdx,
  deltaBollingerBands,
  deltaDonchian,
  deltaEma,
  deltaKeltnerChannels,
  deltaMacd,
  deltaRsi,
  deltaSupertrend,
  deltaUtcDayVwap,
  getStrategyCatalogEntry,
  type DeltaCandle,
  type DeltaValue,
} from '../strategies';
import {
  timeframeResolution,
  type ChartCandle,
  type PracticalBacktestReport,
  type PracticalBacktestTrade,
} from '../integration/coindcx/live/practical-backtest-runner';

export interface ChartOverlaySeries {
  readonly id: string;
  readonly label: string;
  readonly kind: 'LINE' | 'BAND' | 'SUPERTREND' | 'VWAP' | 'CHANNEL';
  readonly pane: 'PRICE' | 'OSCILLATOR';
  readonly colorHint: string;
  readonly points: readonly { readonly timeMs: number; readonly value: number | null }[];
}

export interface ChartTradeMarker {
  readonly tradeId: string;
  readonly kind: 'ENTRY' | 'EXIT';
  readonly side: 'LONG' | 'SHORT';
  readonly timeMs: number;
  readonly price: number;
  readonly label: string;
  readonly exitReason?: PracticalBacktestTrade['exitReason'];
  readonly netPnlInr?: number;
  readonly quantity?: number;
}

export interface ChartTradeLine {
  readonly tradeId: string;
  readonly side: 'LONG' | 'SHORT';
  readonly entryTimeMs: number;
  readonly exitTimeMs: number;
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly exitReason: PracticalBacktestTrade['exitReason'];
  readonly stopPrice: number | null;
  readonly takeProfitPrice: number | null;
  readonly breakevenPrice: number | null;
  readonly trailingStopPrice: number | null;
  readonly liquidationPrice: number | null;
}

export interface BacktestChartSeriesPayload {
  readonly sourceId: string;
  readonly sourceKind: 'RETAINED_REPORT' | 'SAVED_BACKTEST';
  readonly runId: string;
  readonly pair: string;
  readonly timeframe: string;
  readonly strategy: string;
  readonly strategyVersion: string;
  readonly category: string;
  readonly liveLocked: true;
  readonly window: {
    readonly fromMs: number;
    readonly toMs: number;
    readonly totalBars: number;
    readonly returnedBars: number;
    readonly offset: number;
    readonly limit: number;
    readonly downsampled: boolean;
    readonly downsampleFactor: number;
  };
  readonly candles: readonly ChartCandle[];
  readonly overlays: readonly ChartOverlaySeries[];
  readonly markers: readonly ChartTradeMarker[];
  readonly tradeLines: readonly ChartTradeLine[];
  readonly equityCurve: readonly { readonly timestampMs: number; readonly equityInr: number; readonly drawdownPct: number }[];
}

function readNum(params: Readonly<Record<string, unknown>>, keys: readonly string[], fallback: number, min = 0): number {
  for (const key of keys) {
    if (!Object.hasOwn(params, key)) continue;
    const raw = params[key];
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim().length > 0 ? Number(raw) : Number.NaN;
    if (Number.isFinite(num) && num >= min) return num;
  }
  return fallback;
}

function readInt(params: Readonly<Record<string, unknown>>, keys: readonly string[], fallback: number, min = 1): number {
  return Math.max(min, Math.round(readNum(params, keys, fallback, min)));
}

function toFiniteOrNull(v: DeltaValue | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function buildOverlayRawSeries(
  strategyId: string,
  params: Readonly<Record<string, unknown>>,
  candles: readonly DeltaCandle[],
): {
  readonly id: string;
  readonly label: string;
  readonly kind: ChartOverlaySeries['kind'];
  readonly pane: ChartOverlaySeries['pane'];
  readonly colorHint: string;
  readonly values: readonly DeltaValue[];
}[] {
  if (!candles.length) return [];
  const entry = getStrategyCatalogEntry(strategyId);
  const tokens = new Set(
    [
      strategyId,
      ...(entry?.overlayIndicators ?? []),
      ...(entry?.requiredIndicators ?? []),
    ]
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  const fullText = [strategyId, ...(entry?.overlayIndicators ?? []), ...(entry?.requiredIndicators ?? [])].join(' ').toLowerCase();
  const closes = candles.map(c => c.close);
  const series: {
    readonly id: string;
    readonly label: string;
    readonly kind: ChartOverlaySeries['kind'];
    readonly pane: ChartOverlaySeries['pane'];
    readonly colorHint: string;
    readonly values: readonly DeltaValue[];
  }[] = [];
  const seenIds = new Set<string>();
  const pushSeries = (
    id: string,
    label: string,
    kind: ChartOverlaySeries['kind'],
    pane: ChartOverlaySeries['pane'],
    colorHint: string,
    values: readonly DeltaValue[],
  ) => {
    if (seenIds.has(id)) return;
    seenIds.add(id);
    series.push({ id, label, kind, pane, colorHint, values });
  };

  if (tokens.has('ema') || fullText.includes('ema') || fullText.includes('ribbon') || fullText.includes('wave')) {
    const fast = readInt(params, ['fast_ema', 'fastEma', 'fastPeriod', 'fast', 'ema_fast', 'ema_period', 'period'], 9, 2);
    const slow = readInt(params, ['slow_ema', 'slowEma', 'slowPeriod', 'slow', 'ema_slow'], Math.max(fast + 1, 21), fast + 1);
    if (Object.hasOwn(params, 'fast_ema') || Object.hasOwn(params, 'fastEma') || Object.hasOwn(params, 'fastPeriod') || Object.hasOwn(params, 'fast')) {
      pushSeries(`ema_${fast}`, `EMA(${fast})`, 'LINE', 'PRICE', '#38bdf8', deltaEma(closes, fast));
      pushSeries(`ema_${slow}`, `EMA(${slow})`, 'LINE', 'PRICE', '#f59e0b', deltaEma(closes, slow));
    } else if (fullText.includes('ema200')) {
      pushSeries('ema_200', 'EMA(200)', 'LINE', 'PRICE', '#a855f7', deltaEma(closes, 200));
    } else if (fullText.includes('ema100')) {
      pushSeries('ema_100', 'EMA(100)', 'LINE', 'PRICE', '#a855f7', deltaEma(closes, 100));
    } else if (fullText.includes('ema50')) {
      pushSeries('ema_50', 'EMA(50)', 'LINE', 'PRICE', '#f59e0b', deltaEma(closes, 50));
    } else if (fullText.includes('ema21') || fullText.includes('ema20')) {
      const p = fullText.includes('ema21') ? 21 : 20;
      pushSeries(`ema_${p}`, `EMA(${p})`, 'LINE', 'PRICE', '#38bdf8', deltaEma(closes, p));
    } else {
      pushSeries(`ema_${fast}`, `EMA(${fast})`, 'LINE', 'PRICE', '#38bdf8', deltaEma(closes, fast));
      pushSeries(`ema_${slow}`, `EMA(${slow})`, 'LINE', 'PRICE', '#f59e0b', deltaEma(closes, slow));
    }
    const trend = readNum(params, ['trend_ema', 'trendEma', 'ema_filter', 'emaFilter'], 0, 0);
    if (trend >= 5) {
      const n = Math.round(trend);
      pushSeries(`ema_${n}`, `EMA(${n})`, 'LINE', 'PRICE', '#a855f7', deltaEma(closes, n));
    }
  }

  if (tokens.has('bb') || fullText.includes('bollinger')) {
    const bbN = readInt(params, ['bb_period', 'bbPeriod', 'period'], 20, 2);
    const bbStd = readNum(params, ['bb_std', 'bbStd', 'bandStdDev', 'band_std_dev'], 2.0, 0.1);
    const bb = deltaBollingerBands(closes, bbN, bbStd);
    pushSeries('bb_upper', `BB Upper(${bbN})`, 'BAND', 'PRICE', '#60a5fa', bb.bbUpper);
    pushSeries('bb_mid', `BB Mid(${bbN})`, 'BAND', 'PRICE', '#94a3b8', bb.bbMid);
    pushSeries('bb_lower', `BB Lower(${bbN})`, 'BAND', 'PRICE', '#60a5fa', bb.bbLower);
  }

  if (tokens.has('kc') || fullText.includes('keltner')) {
    const kcN = readInt(params, ['kc_period', 'kcPeriod'], 20, 2);
    const kcAtr = readInt(params, ['atr_period', 'atrPeriod', 'kc_atr_period'], 14, 2);
    const kcMult = readNum(params, ['kc_mult', 'kcMult', 'keltner_mult'], 1.5, 0.1);
    const kc = deltaKeltnerChannels(candles, kcN, kcAtr, kcMult);
    pushSeries('kc_upper', `Keltner Upper(${kcN})`, 'CHANNEL', 'PRICE', '#34d399', kc.kcUpper);
    pushSeries('kc_mid', `Keltner Mid(${kcN})`, 'CHANNEL', 'PRICE', '#94a3b8', kc.kcMid);
    pushSeries('kc_lower', `Keltner Lower(${kcN})`, 'CHANNEL', 'PRICE', '#34d399', kc.kcLower);
  }

  if (tokens.has('supertrend') || fullText.includes('supertrend')) {
    const stAtr = readInt(params, ['atr_period', 'atrPeriod', 'st_atr_period', 'stAtrPeriod'], 10, 2);
    const stMult = readNum(params, ['multiplier', 'st_mult', 'stMult'], 3.0, 0.1);
    const st = deltaSupertrend(candles, stAtr, stMult);
    pushSeries('supertrend', `SuperTrend(${stAtr}, ${stMult})`, 'SUPERTREND', 'PRICE', '#eab308', st.supertrend);
  }

  if (tokens.has('vwap') || fullText.includes('vwap')) {
    pushSeries('vwap', 'UTC Session VWAP', 'VWAP', 'PRICE', '#ec4899', deltaUtcDayVwap(candles));
  }

  if (tokens.has('donchian') || fullText.includes('donchian') || tokens.has('dc') || fullText.includes('swing') || fullText.includes('orb')) {
    const dcN = readInt(params, ['dc_period', 'dcPeriod', 'donchian_period', 'swing_lookback', 'swingLookback'], 20, 2);
    const dc = deltaDonchian(candles, dcN);
    pushSeries('dc_high', `Channel High(${dcN})`, 'CHANNEL', 'PRICE', '#22d3ee', dc.dcHigh);
    pushSeries('dc_low', `Channel Low(${dcN})`, 'CHANNEL', 'PRICE', '#f97316', dc.dcLow);
  }

  if (series.every(s => s.pane !== 'PRICE')) {
    pushSeries('ema_9', 'EMA(9)', 'LINE', 'PRICE', '#38bdf8', deltaEma(closes, 9));
    pushSeries('ema_21', 'EMA(21)', 'LINE', 'PRICE', '#f59e0b', deltaEma(closes, 21));
  }

  if (tokens.has('rsi') || fullText.includes('rsi')) {
    const rsiN = readInt(params, ['rsi_period', 'rsiPeriod', 'period'], strategyId.includes('rsi4') ? 4 : 14, 2);
    pushSeries(`rsi_${rsiN}`, `RSI(${rsiN})`, 'LINE', 'OSCILLATOR', '#c084fc', deltaRsi(closes, rsiN));
  }

  if (tokens.has('adx') || fullText.includes('adx')) {
    const adxN = readInt(params, ['adx_period', 'adxPeriod'], 14, 2);
    pushSeries(`adx_${adxN}`, `ADX(${adxN})`, 'LINE', 'OSCILLATOR', '#fb923c', deltaAdx(candles, adxN).adx);
  }

  if (tokens.has('macd') || fullText.includes('macd')) {
    const fast = readInt(params, ['macd_fast', 'macdFast'], 12, 2);
    const slow = readInt(params, ['macd_slow', 'macdSlow'], Math.max(fast + 1, 26), fast + 1);
    const sig = readInt(params, ['macd_signal', 'macdSignal'], 9, 2);
    const macd = deltaMacd(closes, fast, slow, sig);
    pushSeries('macd', `MACD(${fast},${slow},${sig})`, 'LINE', 'OSCILLATOR', '#38bdf8', macd.macd);
    pushSeries('macd_signal', 'MACD Signal', 'LINE', 'OSCILLATOR', '#f59e0b', macd.macdSignal);
  }

  return series;
}

function readEventNumber(details: Readonly<Record<string, string | number | null>> | undefined, key: string): number | null {
  if (!details || !Object.hasOwn(details, key)) return null;
  const raw = details[key];
  if (raw === null || raw === undefined) return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(num) ? num : null;
}

export function buildBacktestChartSeries(input: {
  readonly sourceId: string;
  readonly sourceKind: 'RETAINED_REPORT' | 'SAVED_BACKTEST';
  readonly report: PracticalBacktestReport;
  readonly offset?: number;
  readonly limit?: number;
  readonly maxBars?: number;
}): BacktestChartSeriesPayload {
  const { report } = input;
  const allCandles = report.candles;
  const totalBars = allCandles.length;
  const tfMinutes = Number(timeframeResolution[report.config.timeframe as keyof typeof timeframeResolution] ?? '15');
  const stepMs = tfMinutes * 60_000;
  const entry = getStrategyCatalogEntry(report.config.strategy);

  const rawOverlays = buildOverlayRawSeries(
    report.config.strategy,
    report.config.parameters,
    allCandles.map(c => ({
      openTimeMs: c.timeMs,
      closeTimeMs: c.timeMs + stepMs,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    })),
  );

  const offset = Math.max(0, Math.min(totalBars, input.offset ?? 0));
  const limit = Math.max(1, Math.min(totalBars || 1, input.limit ?? (totalBars || 1)));
  const maxBars = Math.max(50, Math.min(5000, input.maxBars ?? 2000));
  const sliceEnd = Math.min(totalBars, offset + limit);
  const slicedCandles = allCandles.slice(offset, sliceEnd);

  const downsampleFactor = slicedCandles.length > maxBars ? Math.ceil(slicedCandles.length / maxBars) : 1;
  const candlesOut: ChartCandle[] = [];
  const sampleIndices: number[] = [];

  for (let i = 0; i < slicedCandles.length; i += downsampleFactor) {
    const chunkEnd = Math.min(slicedCandles.length, i + downsampleFactor);
    const first = slicedCandles[i]!;
    const last = slicedCandles[chunkEnd - 1]!;
    let high = first.high;
    let low = first.low;
    let volume = 0;
    for (let k = i; k < chunkEnd; k++) {
      const c = slicedCandles[k]!;
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      volume += c.volume;
    }
    candlesOut.push({
      timeMs: first.timeMs,
      open: first.open,
      high,
      low,
      close: last.close,
      volume,
    });
    sampleIndices.push(offset + chunkEnd - 1);
  }

  const overlays: ChartOverlaySeries[] = rawOverlays.map(series => ({
    id: series.id,
    label: series.label,
    kind: series.kind,
    pane: series.pane,
    colorHint: series.colorHint,
    points: sampleIndices.map((sourceIdx, outIdx) => ({
      timeMs: candlesOut[outIdx]!.timeMs,
      value: toFiniteOrNull(series.values[sourceIdx]),
    })),
  }));

  const windowFromMs = slicedCandles[0]?.timeMs ?? (report.warmup?.evaluationStartMs ?? 0);
  const windowToMs = slicedCandles.length
    ? slicedCandles.at(-1)!.timeMs + stepMs
    : (report.warmup?.evaluationEndMs ?? Date.parse(report.completedAtIso));

  const visibleTrades = report.trades.filter(t => {
    const entryMs = Date.parse(t.entryTimeIso);
    const exitMs = Date.parse(t.exitTimeIso);
    return exitMs >= windowFromMs && entryMs <= windowToMs;
  });

  const markers: ChartTradeMarker[] = [];
  const tradeLines: ChartTradeLine[] = [];

  for (const t of visibleTrades) {
    const entryTimeMs = Date.parse(t.entryTimeIso);
    const exitTimeMs = Date.parse(t.exitTimeIso);
    markers.push({
      tradeId: t.tradeId,
      kind: 'ENTRY',
      side: t.side,
      timeMs: entryTimeMs,
      price: t.entryPrice,
      label: `${t.side} Entry`,
      quantity: t.quantity,
    });
    markers.push({
      tradeId: t.tradeId,
      kind: 'EXIT',
      side: t.side,
      timeMs: exitTimeMs,
      price: t.exitPrice,
      label: t.exitReason,
      exitReason: t.exitReason,
      netPnlInr: t.netPnlInr,
      quantity: t.quantity,
    });

    const slTpEvent = t.events.find(e => e.type === 'SL_TP_ARMED');
    const beEvent = [...t.events].reverse().find(e => e.type === 'BREAKEVEN_ARMED');
    const tslEvent = [...t.events].reverse().find(e => e.type === 'TRAILING_STOP_UPDATED');

    tradeLines.push({
      tradeId: t.tradeId,
      side: t.side,
      entryTimeMs,
      exitTimeMs,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      exitReason: t.exitReason,
      stopPrice: readEventNumber(slTpEvent?.details, 'stopPrice'),
      takeProfitPrice: readEventNumber(slTpEvent?.details, 'takeProfitPrice'),
      breakevenPrice: readEventNumber(beEvent?.details, 'breakevenStopPrice'),
      trailingStopPrice: readEventNumber(tslEvent?.details, 'trailingStopPrice') ?? readEventNumber(slTpEvent?.details, 'trailingStopPrice'),
      liquidationPrice: t.liquidationPrice,
    });
  }

  const equityCurve = report.equityCurve.filter(p => p.timestampMs >= windowFromMs && p.timestampMs <= windowToMs);

  return {
    sourceId: input.sourceId,
    sourceKind: input.sourceKind,
    runId: report.runId,
    pair: report.pair,
    timeframe: report.config.timeframe,
    strategy: report.config.strategy,
    strategyVersion: entry?.version ?? '1.0.0',
    category: entry?.category ?? 'TREND',
    liveLocked: true,
    window: {
      fromMs: windowFromMs,
      toMs: windowToMs,
      totalBars,
      returnedBars: candlesOut.length,
      offset,
      limit,
      downsampled: downsampleFactor > 1,
      downsampleFactor,
    },
    candles: candlesOut,
    overlays,
    markers,
    tradeLines,
    equityCurve,
  };
}
