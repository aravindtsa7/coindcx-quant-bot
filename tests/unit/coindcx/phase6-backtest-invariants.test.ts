import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Decimal } from '../../../src/core/decimal/decimal';
import {
  ALL_BACKTEST_STRATEGY_IDS,
  PracticalBacktestRunner,
  VirtualFillBook,
  parseBacktestConfig,
  type BacktestInstrumentSource,
} from '../../../src/integration/coindcx/live/practical-backtest-runner';
import { HistoricalMinuteArchive, aggregateMinutes } from '../../../src/market-data/historical-minute-archive';
import type { RestCandleRecord } from '../../../src/market-data/rest-candle-reader';
import { listExistingImplementations, listOfflineParityImplementations, type StrategyDecision } from '../../../src/strategies';
import { parseBacktestArguments } from '../../../scripts/run-backtest';

const MINUTE_MS = 60_000;
const STEP_15M = 15 * MINUTE_MS;
const START_UTC = Date.parse('2026-01-01T00:00:00Z');
const PAIR = 'B-SOL_USDT';

const fineInstrument: BacktestInstrumentSource = {
  pair: PAIR,
  kind: 'perpetual',
  quoteCurrency: 'USDT',
  marginCurrency: 'INR',
  quantityIncrement: new Decimal('0.0001'),
  minQuantity: new Decimal('0.0001'),
  minTradeSize: new Decimal('0.0001'),
  minNotional: new Decimal('0.01'),
  unitContractValue: new Decimal('1'),
  priceIncrement: new Decimal('0.0001'),
};

function makeRunner(nowMs = START_UTC + 30 * 86_400_000) {
  return new PracticalBacktestRunner({
    client: {
      getCandles: async () => [],
      getInrFuturesInstrument: async () => fineInstrument,
    },
    nowMs: () => nowMs,
  });
}

function makeBars(count: number, stepMs: number, priceFn: (i: number) => number, startMs = START_UTC, volFn?: (i: number) => number): RestCandleRecord[] {
  return Array.from({ length: count }, (_, i) => {
    const close = priceFn(i);
    const open = i === 0 ? close : priceFn(i - 1);
    const high = Math.max(open, close) + 0.15;
    const low = Math.min(open, close) - 0.15;
    return {
      pair: PAIR,
      openTimeMs: startMs + i * stepMs,
      open: new Decimal(open.toFixed(6)),
      high: new Decimal(high.toFixed(6)),
      low: new Decimal(low.toFixed(6)),
      close: new Decimal(close.toFixed(6)),
      volume: new Decimal(volFn ? volFn(i) : 50 + (i % 11) * 5),
      quoteVolume: null,
    };
  });
}

function makeDecision(side: 'LONG' | 'SHORT', evalMs = START_UTC): StrategyDecision {
  return {
    decisionId: `dec-${side}-${evalMs}`,
    decisionSequence: 1,
    strategyInstanceId: 'inst-invariants',
    strategyId: 'TEST',
    strategyVersion: '1.0.0',
    parameterHash: 'hash',
    pair: PAIR,
    evaluationTimeMs: evalMs,
    triggerTimeframeMinutes: 15,
    status: 'READY',
    targetExposure: side,
    reasonCodes: ['TEST'],
  };
}

describe('Phase 6 Backtest Invariants & Strategy Wiring', () => {
  it('wires all 36 Delta offline strategies alongside the 10 CoinDCX strategies with catalog parameter validation', async () => {
    const offline = listOfflineParityImplementations();
    const existing = listExistingImplementations();
    expect(offline).toHaveLength(36);
    expect(existing).toHaveLength(10);
    expect(ALL_BACKTEST_STRATEGY_IDS).toHaveLength(46);

    const bars = makeBars(240, STEP_15M, i => 100 + 3 * Math.sin(i / 6) + 0.05 * i, START_UTC, i => (i % 15 === 0 ? 300 : 40));
    const runner = makeRunner();

    for (const entry of offline) {
      const overrides: Record<string, unknown> = {};
      if (entry.parameters.some(p => p.key === 'use_4h_trend')) overrides['use_4h_trend'] = false;
      if (entry.parameters.some(p => p.key === 'cost_gate_mult')) overrides['cost_gate_mult'] = 0;

      const report = await runner.runOnCandles(
        {
          coin: 'SOL',
          timeframe: '15m',
          strategy: entry.id,
          bars: bars.length,
          parameters: overrides,
          capitalInr: 10000,
          maxOrderNotionalInr: 1500,
          inrPerUsdt: 100,
          gstRatePct: 18,
          feeMode: 'taker',
        },
        bars,
      );

      expect(report.liveLocked).toBe(true);
      expect(report.config.strategy).toBe(entry.id);
      expect(report.diagnostics.dailyBreakerKind).toBe('BACKTEST_MTM_EQUITY_BREAKER');
      expect(report.unsupportedProviderCapabilities.map(c => c.capability)).toEqual([
        'HISTORICAL_8H_FUNDING_FEED',
        'MARK_PRICE_1M_TRIGGERS',
      ]);
      expect(report.equityCurve.at(-1)!.equityInr).toBeCloseTo(10000 + report.summary.netPnlInr, 7);
    }

    // Alias mapping, conflict refusal, unknown param refusal, and 20x leverage cap
    expect(parseBacktestConfig({ coin: 'SOL', strategy: 'ema_cross', parameters: { fastEma: 7, slow_ema: 20 } }).parameters).toEqual({ fastEma: 7, slow_ema: 20 });
    expect(() =>
      VirtualFillBook && parseBacktestConfig({ coin: 'SOL', strategy: 'ema_cross', leverage: 21 }),
    ).toThrow();
    await expect(
      runner.runOnCandles({ coin: 'SOL', strategy: 'ema_cross', bars: bars.length, parameters: { fastEma: 7, fast_ema: 9 }, inrPerUsdt: 100 }, bars),
    ).rejects.toThrow(/Conflicting alias parameter|CONFLICTING/);
    await expect(
      runner.runOnCandles({ coin: 'SOL', strategy: 'ema_cross', bars: bars.length, parameters: { bogus_param: 1 }, inrPerUsdt: 100 }, bars),
    ).rejects.toThrow(/Unknown parameter/);
  });

  it.each(['taker', 'taker_maker_tp', 'maker', 'maker_maker'] as const)(
    'enforces exact fee, 18% GST, slippage, and capital conservation for feeMode=%s',
    async feeMode => {
      const bars = makeBars(60, STEP_15M, i => (i < 25 ? 100 + i * 0.1 : 102.5 + (i - 25) * 0.5));
      const runner = makeRunner();
      const r = await runner.runOnCandles(
        {
          coin: 'SOL',
          timeframe: '15m',
          strategy: 'ema-trend',
          bars: bars.length,
          capitalInr: 10000,
          maxOrderNotionalInr: 2000,
          leverage: 5,
          inrPerUsdt: 100,
          feeMode,
          makerFeeBps: 2,
          takerFeeBps: 5,
          gstRatePct: 18,
          slippageBps: 10,
          spreadBps: 0,
          stopSlippageBps: 10,
          stopLossMode: 'PERCENT',
          stopLossValue: 2,
          takeProfitMode: 'PERCENT',
          takeProfitValue: 3,
        },
        bars,
      );

      const tpTrade = r.trades.find(t => t.exitReason === 'TAKE_PROFIT')!;
      expect(tpTrade).toBeDefined();
      const entryEvent = tpTrade.events.find(e => e.type === 'ENTRY_FILL')!.details;
      const exitEvent = tpTrade.events.find(e => e.type === 'EXIT_FILL')!.details;

      const expectedEntryBps = feeMode === 'maker' || feeMode === 'maker_maker' ? 2 : 5;
      const expectedTpBps = feeMode === 'taker' ? 5 : 2;
      const gstMult = 1.18;

      const expEntryFee = tpTrade.entryPrice * tpTrade.quantity * 100 * (expectedEntryBps / 10000) * gstMult;
      const expExitFee = tpTrade.exitPrice * tpTrade.quantity * 100 * (expectedTpBps / 10000) * gstMult;
      expect(Number(entryEvent['feeInr'])).toBeCloseTo(expEntryFee, 6);
      expect(Number(exitEvent['feeInr'])).toBeCloseTo(expExitFee, 6);
      expect(tpTrade.feeInr).toBeCloseTo(expEntryFee + expExitFee, 6);
      expect(tpTrade.gstInr).toBeCloseTo((expEntryFee + expExitFee) * (18 / 118), 6);

      // maker_maker suppresses entry & TP slippage
      const rawEntryOpen = bars[21]!.open.toNumber();
      if (feeMode === 'maker_maker') {
        expect(tpTrade.entryPrice).toBeCloseTo(rawEntryOpen, 8);
        expect(tpTrade.exitPrice).toBeCloseTo(rawEntryOpen * 1.03, 8);
      } else {
        expect(tpTrade.entryPrice).toBeCloseTo(rawEntryOpen * 1.001, 8);
        expect(tpTrade.exitPrice).toBeCloseTo(rawEntryOpen * 1.001 * 1.03 * 0.999, 7);
      }

      // Capital & summary conservation
      expect(r.summary.netPnlInr).toBeCloseTo(r.summary.grossPnlInr - r.summary.totalFeesInr + r.summary.totalFundingInr, 7);
      expect(r.summary.netPnlInr).toBeCloseTo(r.trades.reduce((s, t) => s + t.netPnlInr, 0), 7);
      expect(r.summary.gstInr).toBeCloseTo(r.trades.reduce((s, t) => s + (t.gstInr ?? 0), 0), 7);
      expect(r.equityCurve.at(-1)!.equityInr).toBeCloseTo(10000 + r.summary.netPnlInr, 7);
    },
  );

  it('supports slBeforeLiquidation toggle while keeping liquidation-first default and margin loss caps', () => {
    const baseCfg = {
      coin: 'SOL',
      capitalInr: 10000,
      maxOrderNotionalInr: 2000,
      leverage: 20, // liq distance = 4.5% -> LONG entry 100 liq = 95.5
      inrPerUsdt: 100,
      takerFeeBps: 0,
      slippageBps: 0,
      spreadBps: 0,
      stopSlippageBps: 0,
      stopLossMode: 'PERCENT',
      stopLossValue: 2, // LONG SL = 98 (tighter than liq 95.5)
    };
    const barCrash: RestCandleRecord = {
      pair: PAIR,
      openTimeMs: START_UTC + STEP_15M,
      open: new Decimal('99'),
      high: new Decimal('100'),
      low: new Decimal('94'),
      close: new Decimal('95'),
      volume: new Decimal('10'),
      quoteVolume: null,
    };

    const defaultBook = new VirtualFillBook(parseBacktestConfig({ ...baseCfg, slBeforeLiquidation: false }), 100, undefined, {
      quantityIncrement: '0.01',
      minQuantity: '0.01',
      minNotionalInr: '10',
      contractMultiplier: '1',
    });
    expect(defaultBook.entry(makeDecision('LONG'), new Decimal('100'), START_UTC)).toBe(true);
    const defaultExit = defaultBook.protection(barCrash, START_UTC + 2 * STEP_15M)!;
    expect(defaultExit.exitReason).toBe('LIQUIDATION');
    expect(defaultExit.grossPnlInr).toBeGreaterThanOrEqual(-defaultExit.marginUsedInr);

    const slFirstBook = new VirtualFillBook(parseBacktestConfig({ ...baseCfg, slBeforeLiquidation: true }), 100, undefined, {
      quantityIncrement: '0.01',
      minQuantity: '0.01',
      minNotionalInr: '10',
      contractMultiplier: '1',
    });
    expect(slFirstBook.entry(makeDecision('LONG'), new Decimal('100'), START_UTC)).toBe(true);
    const slFirstExit = slFirstBook.protection(barCrash, START_UTC + 2 * STEP_15M)!;
    expect(slFirstExit.exitReason).toBe('STOP_LOSS');
    expect(slFirstExit.exitPrice).toBe(98);
  });

  it('separates warmup bars before fromMs with strictly zero pre-window fills, zero PnL, and deterministic runId', async () => {
    // 50 warmup bars + 60 eval bars = 110 bars
    const allBars = makeBars(110, STEP_15M, i => 100 + 4 * Math.sin(i / 5));
    const evalFromMs = START_UTC + 50 * STEP_15M;
    const runner = makeRunner();
    const shared = {
      coin: 'SOL',
      timeframe: '15m',
      strategy: 'ema_cross',
      parameters: { fast_ema: 5, slow_ema: 13, trend_ema: 0, rsi_ob: 90, rsi_os: 10 },
      fromMs: evalFromMs,
      toMs: START_UTC + 110 * STEP_15M,
      capitalInr: 10000,
      maxOrderNotionalInr: 2000,
      inrPerUsdt: 100,
    };

    const withLookback = await runner.runOnCandles({ ...shared, warmupLookbackBars: 50 }, allBars);
    const withHistoryStart = await runner.runOnCandles({ ...shared, historyStartMs: START_UTC }, allBars);

    expect(withLookback.runId).toMatch(/^bt-[a-f0-9]{24}$/);
    expect(withLookback.warmup).toEqual({
      warmupBarsLoaded: 50,
      historyStartMs: START_UTC,
      evaluationStartMs: evalFromMs,
      evaluationEndMs: START_UTC + 110 * STEP_15M,
    });
    expect(withLookback.candles).toHaveLength(60);
    expect(withLookback.equityCurve[0]).toEqual({ timestampMs: evalFromMs, equityInr: 10000, drawdownPct: 0 });
    expect(withLookback.trades.length).toBeGreaterThan(0);
    for (const trade of withLookback.trades) {
      expect(Date.parse(trade.entryTimeIso)).toBeGreaterThanOrEqual(evalFromMs);
      expect(Date.parse(trade.exitTimeIso)).toBeGreaterThanOrEqual(evalFromMs);
    }
    expect(withHistoryStart.trades).toEqual(withLookback.trades);
    expect(withHistoryStart.summary).toEqual(withLookback.summary);

    // Zero lookahead across evaluation boundary: mutating bars strictly after index 75 leaves early curve identical
    const mutatedBars = allBars.map((b, i) => (i <= 75 ? b : { ...b, open: new Decimal('200'), high: new Decimal('201'), low: new Decimal('199'), close: new Decimal('200') }));
    const mutatedRun = await runner.runOnCandles({ ...shared, warmupLookbackBars: 50 }, mutatedBars);
    expect(mutatedRun.equityCurve.slice(0, 26)).toEqual(withLookback.equityCurve.slice(0, 26));

    await expect(runner.runOnCandles({ ...shared, historyStartMs: evalFromMs + STEP_15M }, allBars)).rejects.toThrow('INVALID_HISTORY_WINDOW');
  });

  it('triggers MTM daily loss DAILY forced exit, halts same UTC day entries, and resumes next UTC day', async () => {
    const minutesCount = 240 * 15; // 2.5 days of 1m bars
    const minutes = makeBars(minutesCount, MINUTE_MS, i => {
      const b = i / 15;
      if (b < 35) return 100 + 2 * Math.sin(b / 4);
      if (b < 45) return 100 + 0.7 * (b - 35);
      if (b < 55) return 107 - 1.4 * (b - 45);
      if (b < 96) return 93 + 4 * Math.sin((b - 55) / 2.2);
      return 95 + 4.5 * Math.sin((b - 96) / 6);
    });
    const htfBars = aggregateMinutes(minutes, 15, { fromMs: START_UTC, toMs: START_UTC + minutesCount * MINUTE_MS });
    const runner = makeRunner();
    const report = await runner.runOnCandles(
      {
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema_cross',
        parameters: { fast_ema: 5, slow_ema: 13, trend_ema: 0, rsi_ob: 85, rsi_os: 15 },
        fromMs: START_UTC + 30 * STEP_15M,
        toMs: START_UTC + 240 * STEP_15M,
        warmupLookbackBars: 30,
        capitalInr: 10000,
        maxOrderNotionalInr: 15000,
        leverage: 5,
        sizingMode: 'RISK_PERCENT',
        riskPerTradePct: 8,
        inrPerUsdt: 100,
        maxDailyLossPct: 2,
        signalExitTiming: 'NEXT_OPEN',
        stopLossMode: 'PERCENT',
        stopLossValue: 15,
        takeProfitMode: 'PERCENT',
        takeProfitValue: 25,
      },
      htfBars,
      minutes,
    );

    expect(report.diagnostics.dailyBreakerKind).toBe('BACKTEST_MTM_EQUITY_BREAKER');
    expect(report.diagnostics.dailyHalts).toBeGreaterThanOrEqual(1);
    expect(report.diagnostics.skippedDailyHalt).toBeGreaterThan(0);
    const dailyTrade = report.trades.find(t => t.exitReason === 'DAILY')!;
    expect(dailyTrade).toBeDefined();
    const haltedDay = Math.floor(Date.parse(dailyTrade.exitTimeIso) / 86_400_000);
    // No trade opens on haltedDay after dailyTrade exited
    for (const tr of report.trades) {
      if (Date.parse(tr.entryTimeIso) > Date.parse(dailyTrade.exitTimeIso)) {
        expect(Math.floor(Date.parse(tr.entryTimeIso) / 86_400_000)).toBeGreaterThan(haltedDay);
      }
    }
    expect(report.trades.some(t => Math.floor(Date.parse(t.entryTimeIso) / 86_400_000) > haltedDay)).toBe(true);
  });

  it('executes dedicated XSIG exits for supertrend_donchian_trend under BAR_CLOSE and NEXT_OPEN', async () => {
    const raw = makeBars(180, STEP_15M, b => {
      if (b < 105) return 100 + 0.1 * Math.sin(b / 3);
      if (b < 120) return 100 + 0.8 * (b - 105);
      if (b < 135) return 112 + 0.05 * Math.sin(b);
      if (b < 150) return 112 - 0.9 * (b - 135);
      return 98.5 - 0.1 * Math.sin(b);
    });
    // Introduce explicit next-bar open gaps while keeping high/low enveloping open & close
    const bars = raw.map(b => {
      const open = b.open.plus('0.35');
      return {
        ...b,
        open,
        high: Decimal.max(b.high, open.plus('0.05')),
        low: Decimal.min(b.low, open.minus('0.05')),
      };
    });
    const runner = makeRunner();
    const base = {
      coin: 'SOL',
      timeframe: '15m',
      strategy: 'supertrend_donchian_trend',
      fromMs: START_UTC + 105 * STEP_15M,
      toMs: START_UTC + 180 * STEP_15M,
      warmupLookbackBars: 105,
      capitalInr: 10000,
      maxOrderNotionalInr: 2000,
      inrPerUsdt: 100,
      exitOnOppositeSignal: true,
    };

    const nextOpen = await runner.runOnCandles({ ...base, signalExitTiming: 'NEXT_OPEN' }, bars);
    const barClose = await runner.runOnCandles({ ...base, signalExitTiming: 'BAR_CLOSE' }, bars);

    expect(nextOpen.trades.some(t => t.exitReason === 'XSIG')).toBe(true);
    expect(barClose.trades.some(t => t.exitReason === 'XSIG')).toBe(true);
    expect(nextOpen.trades[0]!.exitTimeIso).toBe(barClose.trades[0]!.exitTimeIso);
    expect(nextOpen.trades[0]!.exitPrice).not.toBe(barClose.trades[0]!.exitPrice);
  });

  it('populates complete blocked-entry diagnostics, cost/macro filter rejections, and inline walk-forward splits', async () => {
    const bars = makeBars(160, STEP_15M, i => 100 + 3 * Math.sin(i / 5));
    const runner = makeRunner();

    // Walk-forward isolation check
    const baseCfg = {
      coin: 'SOL',
      timeframe: '15m',
      strategy: 'ema_cross',
      parameters: { fast_ema: 5, slow_ema: 13, trend_ema: 0, rsi_ob: 90, rsi_os: 10 },
      fromMs: START_UTC + 40 * STEP_15M,
      toMs: START_UTC + 160 * STEP_15M,
      warmupLookbackBars: 40,
      capitalInr: 10000,
      maxOrderNotionalInr: 1500,
      inrPerUsdt: 100,
      cooldownBars: 2,
      stopLossMode: 'PERCENT',
      stopLossValue: 1,
    };
    const plain = await runner.runOnCandles(baseCfg, bars);
    const wf = await runner.runOnCandles({ ...baseCfg, walkForwardWindows: 3 }, bars);
    expect(wf.trades).toEqual(plain.trades);
    expect(wf.summary).toEqual(plain.summary);
    expect(wf.equityCurve).toEqual(plain.equityCurve);
    expect(wf.walkForward).toHaveLength(3);
    expect(wf.walkForward!.reduce((s, w) => s + w.bars, 0)).toBe(wf.candles.length);
    expect(wf.walkForward![0]!.fromMs).toBe(START_UTC + 40 * STEP_15M);
    expect(wf.walkForward![0]!.toMs).toBe(wf.walkForward![1]!.fromMs);
    expect(wf.walkForward![1]!.toMs).toBe(wf.walkForward![2]!.fromMs);
    expect(wf.walkForward![2]!.toMs).toBe(START_UTC + 160 * STEP_15M);

    // Blocked by external cost gate + missing 4h macro warmup + backward-compatible keys
    const gated = await runner.runOnCandles(
      {
        ...baseCfg,
        costGateMult: 1000,
        rtCost: 0.5,
        use4hTrend200: true,
        use4hTrend100: true,
      },
      bars,
    );
    expect(gated.diagnostics.signals).toBeGreaterThan(0);
    expect(gated.diagnostics.skippedCostGate).toBeGreaterThan(0);
    expect(gated.diagnostics.filterRejections['cost_gate']).toBeGreaterThan(0);
    expect(gated.diagnostics.filterRejections['macro_4h_trend_200']).toBeGreaterThan(0);
    expect(gated.diagnostics.filterRejections['macro_4h_trend_100']).toBeGreaterThan(0);
    expect(gated.diagnostics.SKIPPED_MIN_NOTIONAL).toBe(gated.diagnostics.skippedMinNotional);
    expect(gated.diagnostics.INSUFFICIENT_MARGIN).toBe(gated.diagnostics.skippedMargin);

    // Cooldown diagnostic check
    expect(plain.diagnostics.skippedCooldown).toBeGreaterThanOrEqual(0);
    const bookCooldown = new VirtualFillBook(parseBacktestConfig({ coin: 'SOL', cooldownBars: 2, inrPerUsdt: 100 }), 100);
    expect(bookCooldown.entry(makeDecision('LONG'), new Decimal('100'), START_UTC)).toBe(true);
    bookCooldown.exit(new Decimal('101'), START_UTC + STEP_15M, 'SIGNAL_EXIT');
    expect(bookCooldown.entry(makeDecision('LONG'), new Decimal('101'), START_UTC + 2 * STEP_15M)).toBe(false);
    expect(bookCooldown.state.diagnostics.skippedCooldownCount).toBe(1);
  });

  it('refuses unsupported provider capabilities and parses all new CLI options including --params-json', () => {
    expect(() => parseBacktestConfig({ coin: 'SOL', triggerSource: 'MARK' })).toThrow(/UNSUPPORTED_PROVIDER_CAPABILITY/);
    expect(() => parseBacktestConfig({ coin: 'SOL', fundingMode: 'HISTORICAL_8H' })).toThrow(/UNSUPPORTED_PROVIDER_CAPABILITY/);

    const parsed = parseBacktestArguments([
      '--coin', 'ETH',
      '--strategy', 'ema_cross',
      '--timeframe', '15m',
      '--fee-mode', 'maker_maker',
      '--max-daily-loss-pct', '3.5',
      '--warmup-bars', '60',
      '--signal-exit-timing', 'next_open',
      '--sl-before-liquidation',
      '--walk-forward-windows', '4',
      '--params-json', '{"fast_ema":7,"slow_ema":21,"trend_ema":0}',
    ]);
    expect(parsed).toMatchObject({
      coin: 'ETH',
      strategy: 'ema_cross',
      feeMode: 'maker_maker',
      maxDailyLossPct: 3.5,
      warmupLookbackBars: 60,
      signalExitTiming: 'NEXT_OPEN',
      slBeforeLiquidation: true,
      walkForwardWindows: 4,
      holdSignalOnZero: true,
      parameters: { fast_ema: 7, slow_ema: 21, trend_ema: 0 },
    });

    expect(() => parseBacktestArguments(['--params-json', '[1,2,3]'])).toThrow('INVALID_PARAMS_JSON');
    expect(() => parseBacktestArguments(['--trigger-source', 'mark'])).toThrow(/UNSUPPORTED_PROVIDER_CAPABILITY/);
  });

  it('anchors windowAnchor=LATEST_CANDLE to the archive latest bar and loads contiguous pre-window warmup bars', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cdx-latest-anchor-'));
    try {
      const archiveMinutesCount = 2 * 1440; // 2 days of 1m bars = 192 15m bars
      const minuteRecords = makeBars(archiveMinutesCount, MINUTE_MS, i => 100 + 3 * Math.sin(i / 60), START_UTC);
      const latestArchiveEnd = START_UTC + archiveMinutesCount * MINUTE_MS;
      const staleNowMs = latestArchiveEnd + 2 * 86_400_000; // wall clock 2 days ahead of local archive
      const client = {
        getCandles: async ({ from, to }: { pair: string; from: number; to: number }) =>
          minuteRecords.filter(c => c.openTimeMs >= from && c.openTimeMs <= to),
        getInrFuturesInstrument: async () => fineInstrument,
      };
      const archive = new HistoricalMinuteArchive(tmpRoot, () => staleNowMs);
      await archive.ensureRange(client, PAIR, { fromMs: START_UTC, toMs: latestArchiveEnd });

      const runner = new PracticalBacktestRunner({ client, nowMs: () => staleNowMs, archive });
      const report = await runner.run({
        coin: 'SOL',
        timeframe: '15m',
        strategy: 'ema_cross',
        days: 1,
        windowAnchor: 'LATEST_CANDLE',
        capitalInr: 10000,
        maxOrderNotionalInr: 5000,
        inrPerUsdt: 100,
        parameters: { fast_ema: 5, slow_ema: 13, trend_ema: 0, rsi_ob: 90, rsi_os: 10 },
      });

      const expectedEvalStart = latestArchiveEnd - 86_400_000;
      expect(report.warmup!.evaluationEndMs).toBe(latestArchiveEnd);
      expect(report.warmup!.evaluationStartMs).toBe(expectedEvalStart);
      expect(report.warmup!.historyStartMs).toBe(START_UTC);
      expect(report.warmup!.warmupBarsLoaded).toBe(96);
      expect(report.candles).toHaveLength(96);
      expect(report.trades.length).toBeGreaterThan(0);
      for (const trade of report.trades) {
        expect(Date.parse(trade.entryTimeIso)).toBeGreaterThanOrEqual(expectedEvalStart);
        expect(Date.parse(trade.exitTimeIso)).toBeLessThanOrEqual(latestArchiveEnd);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('enforces strictRiskLotCap=true vs false (1-lot floor capped at 5% equity loss) in Delta parity sizing', () => {
    const wholeLotContract = {
      quantityIncrement: '1',
      minQuantity: '1',
      minNotionalInr: '1',
      contractMultiplier: '1',
      tickSize: '0.01',
    };
    const baseCfg = {
      coin: 'SOL',
      timeframe: '15m',
      capitalInr: 4250, // 50 USD at 85 INR/USD
      maxOrderNotionalInr: 50000,
      leverage: 10,
      sizingMode: 'RISK_PERCENT',
      riskPerTradePct: 2, // 1.0 USD budget
      stopLossMode: 'PERCENT',
      stopLossValue: 1.5, // ~1.84 USD loss per lot (> 1.0 USD risk budget, <= 2.50 USD = 5% equity cap)
      feeMode: 'maker_maker',
      inrPerUsdt: 85,
      gstRatePct: 18,
      makerFeeBps: 2,
      takerFeeBps: 5,
      marginBufferRatio: 0.95,
    };

    const strictBook = new VirtualFillBook(parseBacktestConfig({ ...baseCfg, strictRiskLotCap: true }), 85, undefined, wholeLotContract);
    expect(strictBook.entry(makeDecision('LONG'), new Decimal('120'), START_UTC)).toBe(false);
    expect(strictBook.state.diagnostics.skippedRiskBudgetCount).toBe(1);

    const floorBook = new VirtualFillBook(parseBacktestConfig({ ...baseCfg, strictRiskLotCap: false }), 85, undefined, wholeLotContract);
    expect(floorBook.entry(makeDecision('LONG'), new Decimal('120'), START_UTC)).toBe(true);
    expect(floorBook.state.position?.quantity).toBe('1');

    // Even when strictRiskLotCap=false, losses exceeding 5% of equity must still be rejected
    const oversizedStopBook = new VirtualFillBook(
      parseBacktestConfig({ ...baseCfg, strictRiskLotCap: false, stopLossValue: 3.5 }), // ~4.25 USD > 2.50 USD (5% of 50)
      85,
      undefined,
      wholeLotContract,
    );
    expect(oversizedStopBook.entry(makeDecision('LONG'), new Decimal('120'), START_UTC)).toBe(false);
    expect(oversizedStopBook.state.diagnostics.skippedRiskBudgetCount).toBe(1);
  });
});
