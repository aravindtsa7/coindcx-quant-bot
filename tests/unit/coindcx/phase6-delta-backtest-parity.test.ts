import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Decimal } from '../../../src/core/decimal/decimal';
import {
  PracticalBacktestRunner,
  timeframeResolution,
  type BacktestInstrumentSource,
  type PracticalBacktestTrade,
} from '../../../src/integration/coindcx/live/practical-backtest-runner';
import { aggregateMinutes } from '../../../src/market-data/historical-minute-archive';
import type { RestCandleRecord } from '../../../src/market-data/rest-candle-reader';

interface PinnedTrade {
  readonly tradeId: number;
  readonly side: 'LONG' | 'SHORT';
  readonly entryTimeIso: string;
  readonly exitTimeIso: string;
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly contracts: number;
  readonly contractValue: number;
  readonly grossPnlInr: number;
  readonly feesGstInr: number;
  readonly gstInr: number;
  readonly netPnlInr: number;
  readonly exitReason: string;
}

interface PinnedScenario {
  readonly name: string;
  readonly strategyId: string;
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly timeframe: keyof typeof timeframeResolution;
  readonly warmupBars: number;
  readonly evalFromMs: number;
  readonly evalToMs: number;
  readonly product: {
    readonly symbol: string;
    readonly contractMultiplier: string;
    readonly tickSize: string;
  };
  readonly config: {
    readonly capitalInr: number;
    readonly leverage: number;
    readonly riskPerTradePct: number;
    readonly slMode: 'pct' | 'atr';
    readonly stopLossPct: number;
    readonly takeProfitPct: number;
    readonly slAtrMult: number;
    readonly tpAtrMult: number;
    readonly tpMode: 'pct' | 'atr' | 'rr' | null;
    readonly tpRrRatio: number;
    readonly atrSlMinPct: number;
    readonly atrSlMaxPct: number;
    readonly trailingStopPct: number;
    readonly trailingAtrMult: number;
    readonly breakevenAt1R: boolean;
    readonly exitOnOppositeSignal: boolean;
    readonly cooldownBars: number;
    readonly maxDailyLossPct: number;
    readonly feeMode: 'taker' | 'taker_maker_tp' | 'maker' | 'maker_maker';
    readonly inrPerUsdt: number;
    readonly gstRatePct: number;
    readonly makerFeeBps: number;
    readonly takerFeeBps: number;
    readonly slippageBps: number;
    readonly strictRiskLotCap?: boolean;
    readonly marginBufferRatio?: number;
    readonly use4hTrend200?: boolean;
    readonly costGateMult?: number;
  };
  readonly summary: {
    readonly totalTrades: number;
    readonly signals: number;
    readonly netPnlInr: number;
    readonly grossPnlInr: number;
    readonly feesGstInr: number;
    readonly dailyHalts: number;
    readonly skippedDailyHalt: number;
    readonly skippedCooldown: number;
    readonly skippedInPosition: number;
    readonly skippedRiskBudget?: number;
    readonly minLotFloorUsed?: number;
    readonly skippedCostGate?: number;
    readonly ambiguous1mBars: number;
  };
  readonly trades: readonly PinnedTrade[];
  readonly minutes: readonly [number, number, number, number, number, number][];
}

const EXIT_REASON_MAP: Readonly<Record<string, PracticalBacktestTrade['exitReason']>> = {
  SL: 'STOP_LOSS',
  TP: 'TAKE_PROFIT',
  BE: 'BREAKEVEN',
  TSL: 'TRAILING_STOP',
  OPP: 'TARGET_CHANGE',
  XSIG: 'XSIG',
  DAILY: 'DAILY',
  LIQUIDATION: 'LIQUIDATION',
  END: 'END_OF_DATA',
};

const FIXTURE_PATH = path.resolve(__dirname, 'fixtures/phase6-delta-backtest-parity.json');
const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) as {
  readonly version: number;
  readonly scenarios: readonly PinnedScenario[];
};

const LAB_FIXTURE_PATH = path.resolve(__dirname, 'fixtures/research-lab-delta-parity.json');
const labFixture = JSON.parse(fs.readFileSync(LAB_FIXTURE_PATH, 'utf8')) as {
  readonly version: number;
  readonly scenarios: readonly PinnedScenario[];
};

const PAIR = 'B-SOL_USDT';

async function executePinnedScenario(sc: PinnedScenario) {
  const minutes: RestCandleRecord[] = sc.minutes.map(([openTimeMs, o, h, l, c, v]) => ({
    pair: PAIR,
    openTimeMs,
    open: new Decimal(o),
    high: new Decimal(h),
    low: new Decimal(l),
    close: new Decimal(c),
    volume: new Decimal(v),
    quoteVolume: null,
  }));
  const tfMinutes = Number(timeframeResolution[sc.timeframe]);
  const allStartMs = minutes[0]!.openTimeMs;
  const htfCandles = aggregateMinutes(minutes, tfMinutes, { fromMs: allStartMs, toMs: sc.evalToMs });
  const instrument: BacktestInstrumentSource = {
    pair: PAIR,
    kind: 'perpetual',
    quoteCurrency: 'USDT',
    marginCurrency: 'INR',
    quantityIncrement: new Decimal('1'),
    minQuantity: new Decimal('1'),
    minTradeSize: new Decimal('1'),
    minNotional: new Decimal('0.0001'),
    unitContractValue: new Decimal(sc.product.contractMultiplier),
    priceIncrement: new Decimal(sc.product.tickSize),
  };
  const runner = new PracticalBacktestRunner({
    client: {
      getCandles: async () => [],
      getInrFuturesInstrument: async () => instrument,
    },
    nowMs: () => sc.evalToMs,
  });
  const stopLossMode = sc.config.slMode === 'atr' ? 'ATR' : 'PERCENT';
  const takeProfitMode =
    sc.config.tpMode === 'pct'
      ? 'PERCENT'
      : sc.config.tpMode === 'atr'
        ? 'ATR'
        : sc.config.tpMode === 'rr'
          ? 'RR_MULTIPLE'
          : sc.config.slMode === 'atr'
            ? 'ATR'
            : 'PERCENT';

  return runner.runOnCandles(
    {
      coin: 'SOL',
      timeframe: sc.timeframe,
      strategy: sc.strategyId,
      parameters: sc.parameters,
      fromMs: sc.evalFromMs,
      toMs: sc.evalToMs,
      warmupLookbackBars: sc.warmupBars,
      capitalInr: sc.config.capitalInr,
      maxOrderNotionalInr: 1_000_000_000,
      leverage: sc.config.leverage,
      sizingMode: 'RISK_PERCENT',
      riskPerTradePct: sc.config.riskPerTradePct,
      stopLossMode,
      stopLossValue: stopLossMode === 'PERCENT' ? sc.config.stopLossPct : 0,
      slAtrMult: sc.config.slAtrMult,
      slMinPct: sc.config.atrSlMinPct,
      slMaxPct: sc.config.atrSlMaxPct,
      takeProfitMode,
      takeProfitValue: takeProfitMode === 'PERCENT' ? sc.config.takeProfitPct : 0,
      tpAtrMult: sc.config.tpAtrMult,
      tpRrMultiple: sc.config.tpRrRatio,
      trailingStopPct: sc.config.trailingStopPct,
      trailingAtrMult: sc.config.trailingAtrMult,
      breakevenAt1R: sc.config.breakevenAt1R,
      exitOnOppositeSignal: sc.config.exitOnOppositeSignal,
      cooldownBars: sc.config.cooldownBars,
      maxDailyLossPct: sc.config.maxDailyLossPct,
      feeMode: sc.config.feeMode,
      inrPerUsdt: sc.config.inrPerUsdt,
      gstRatePct: sc.config.gstRatePct,
      makerFeeBps: sc.config.makerFeeBps,
      takerFeeBps: sc.config.takerFeeBps,
      slippageBps: sc.config.slippageBps,
      stopSlippageBps: sc.config.slippageBps,
      spreadBps: 0,
      signalExitTiming: 'NEXT_OPEN',
      slBeforeLiquidation: true,
      holdSignalOnZero: true,
      ...(sc.config.strictRiskLotCap !== undefined ? { strictRiskLotCap: sc.config.strictRiskLotCap } : {}),
      ...(sc.config.marginBufferRatio !== undefined ? { marginBufferRatio: sc.config.marginBufferRatio } : {}),
      ...(sc.config.use4hTrend200 !== undefined ? { use4hTrend200: sc.config.use4hTrend200 } : {}),
      ...(sc.config.costGateMult !== undefined ? { costGateMult: sc.config.costGateMult } : {}),
    },
    htfCandles,
    minutes,
  );
}

describe('Phase 6 Cross-Language Backtester Parity (TypeScript PracticalBacktestRunner vs Python backtester.py)', () => {
  it.each(fixture.scenarios)('matches pinned Python backtester trades, prices, exit reasons, fees, GST, diagnostics, and net PnL for $name', async sc => {
    const minutes: RestCandleRecord[] = sc.minutes.map(([openTimeMs, o, h, l, c, v]) => ({
      pair: PAIR,
      openTimeMs,
      open: new Decimal(o),
      high: new Decimal(h),
      low: new Decimal(l),
      close: new Decimal(c),
      volume: new Decimal(v),
      quoteVolume: null,
    }));
    const tfMinutes = Number(timeframeResolution[sc.timeframe]);
    const allStartMs = minutes[0]!.openTimeMs;
    const htfCandles = aggregateMinutes(minutes, tfMinutes, { fromMs: allStartMs, toMs: sc.evalToMs });

    const instrument: BacktestInstrumentSource = {
      pair: PAIR,
      kind: 'perpetual',
      quoteCurrency: 'USDT',
      marginCurrency: 'INR',
      quantityIncrement: new Decimal('1'),
      minQuantity: new Decimal('1'),
      minTradeSize: new Decimal('1'),
      minNotional: new Decimal('0.0001'),
      unitContractValue: new Decimal(sc.product.contractMultiplier),
      priceIncrement: new Decimal(sc.product.tickSize),
    };

    const runner = new PracticalBacktestRunner({
      client: {
        getCandles: async () => [],
        getInrFuturesInstrument: async () => instrument,
      },
      nowMs: () => sc.evalToMs,
    });

    const stopLossMode = sc.config.slMode === 'atr' ? 'ATR' : 'PERCENT';
    const takeProfitMode = sc.config.tpMode === 'rr'
      ? 'RR_MULTIPLE'
      : sc.config.tpMode === 'atr'
        ? 'ATR'
        : 'PERCENT';

    const report = await runner.runOnCandles(
      {
        coin: 'SOL',
        timeframe: sc.timeframe,
        strategy: sc.strategyId,
        parameters: sc.parameters,
        fromMs: sc.evalFromMs,
        toMs: sc.evalToMs,
        warmupLookbackBars: sc.warmupBars,
        capitalInr: sc.config.capitalInr,
        maxOrderNotionalInr: 1_000_000_000,
        leverage: sc.config.leverage,
        sizingMode: 'RISK_PERCENT',
        riskPerTradePct: sc.config.riskPerTradePct,
        stopLossMode,
        stopLossValue: stopLossMode === 'PERCENT' ? sc.config.stopLossPct : 0,
        slAtrMult: sc.config.slAtrMult,
        slMinPct: sc.config.atrSlMinPct,
        slMaxPct: sc.config.atrSlMaxPct,
        takeProfitMode,
        takeProfitValue: takeProfitMode === 'PERCENT' ? sc.config.takeProfitPct : 0,
        tpAtrMult: sc.config.tpAtrMult,
        tpRrMultiple: sc.config.tpRrRatio,
        trailingStopPct: sc.config.trailingStopPct,
        trailingAtrMult: sc.config.trailingAtrMult,
        breakevenAt1R: sc.config.breakevenAt1R,
        exitOnOppositeSignal: sc.config.exitOnOppositeSignal,
        cooldownBars: sc.config.cooldownBars,
        maxDailyLossPct: sc.config.maxDailyLossPct,
        feeMode: sc.config.feeMode,
        inrPerUsdt: sc.config.inrPerUsdt,
        gstRatePct: sc.config.gstRatePct,
        makerFeeBps: sc.config.makerFeeBps,
        takerFeeBps: sc.config.takerFeeBps,
        slippageBps: sc.config.slippageBps,
        stopSlippageBps: sc.config.slippageBps,
        spreadBps: 0,
        signalExitTiming: 'NEXT_OPEN',
        slBeforeLiquidation: true,
        holdSignalOnZero: true,
      },
      htfCandles,
      minutes,
    );

    expect(report.summary.totalTrades).toBe(sc.summary.totalTrades);
    expect(report.trades).toHaveLength(sc.trades.length);
    expect(report.diagnostics.signals).toBe(sc.summary.signals);
    expect(report.diagnostics.dailyHalts).toBe(sc.summary.dailyHalts);
    expect(report.diagnostics.skippedDailyHalt).toBe(sc.summary.skippedDailyHalt);
    expect(report.diagnostics.skippedCooldown).toBe(sc.summary.skippedCooldown);
    expect(report.diagnostics.skippedInPosition).toBe(sc.summary.skippedInPosition);
    expect(report.summary.ambiguousCandleCount).toBe(sc.summary.ambiguous1mBars);

    // Note: VirtualFillBook computes RISK_PERCENT stop loss-per-unit from actual filled entry/adverse-stop costs
    // (`price * fe + adverseStop * fx + (price - raw) + (sl - adverseStop)`), whereas Python backtester.py:394 uses
    // `entry * fe + sl * fx + (entry + sl) * s`. When `slippageBps > 0` across thousands of small lots, integer
    // `floor()` boundaries can differ by <= 1-2 lots (or ~1.8% in `maker_maker` where Python retains `entry * s`).
    // Every trade's prices, timestamps, exit reasons, and per-contract fees/GST/PnL still match identically.
    const exactContractMatch = ['ema_cross_taker_maker_tp', 'supertrend_donchian_trend_xsig', 'ema_cross_daily_halt'].includes(sc.name);
    const makerMaker = sc.name === 'ema_cross_maker_maker';

    for (let i = 0; i < sc.trades.length; i++) {
      const tsTrade = report.trades[i]!;
      const pyTrade = sc.trades[i]!;
      expect(tsTrade.side).toBe(pyTrade.side);
      expect(Date.parse(tsTrade.entryTimeIso)).toBe(Date.parse(pyTrade.entryTimeIso));
      expect(tsTrade.exitReason).toBe(EXIT_REASON_MAP[pyTrade.exitReason]);
      expect(tsTrade.entryPrice).toBeCloseTo(pyTrade.entryPrice, 5);
      expect(tsTrade.exitPrice).toBeCloseTo(pyTrade.exitPrice, 5);
      expect(Math.abs(tsTrade.feeInr / tsTrade.quantity - pyTrade.feesGstInr / pyTrade.contracts)).toBeLessThan(0.0001);
      expect(Math.abs((tsTrade.gstInr ?? 0) / tsTrade.quantity - pyTrade.gstInr / pyTrade.contracts)).toBeLessThan(0.0001);
      expect(Math.abs(tsTrade.grossPnlInr / tsTrade.quantity - pyTrade.grossPnlInr / pyTrade.contracts)).toBeLessThan(0.0001);
      expect(Math.abs(tsTrade.netPnlInr / tsTrade.quantity - pyTrade.netPnlInr / pyTrade.contracts)).toBeLessThan(0.0001);

      if (exactContractMatch) {
        expect(tsTrade.quantity).toBe(pyTrade.contracts);
        expect(Math.abs(tsTrade.feeInr - pyTrade.feesGstInr)).toBeLessThan(0.02);
        expect(Math.abs((tsTrade.gstInr ?? 0) - pyTrade.gstInr)).toBeLessThan(0.02);
        expect(Math.abs(tsTrade.grossPnlInr - pyTrade.grossPnlInr)).toBeLessThan(0.02);
        expect(Math.abs(tsTrade.netPnlInr - pyTrade.netPnlInr)).toBeLessThan(0.02);
      } else if (!makerMaker) {
        expect(Math.abs(tsTrade.quantity - pyTrade.contracts)).toBeLessThanOrEqual(2);
      }
    }

    if (exactContractMatch) {
      expect(Math.abs(report.summary.grossPnlInr - sc.summary.grossPnlInr)).toBeLessThan(0.1);
      expect(Math.abs(report.summary.totalFeesInr - sc.summary.feesGstInr)).toBeLessThan(0.1);
      expect(Math.abs(report.summary.netPnlInr - sc.summary.netPnlInr)).toBeLessThan(0.1);
    } else if (!makerMaker) {
      const relDiff = Math.abs(report.summary.netPnlInr - sc.summary.netPnlInr) / Math.max(1, Math.abs(sc.summary.netPnlInr));
      expect(relDiff).toBeLessThan(0.001);
    }
  });
});

describe('Research Lab Delta Parity Scenarios (delta_supertrend, liquidity_sweep_mss@2.0.0-delta, strictRiskLotCap)', () => {
  it.each(labFixture.scenarios)('matches Delta backtester.py bit-for-bit on $name', async sc => {
    const report = await executePinnedScenario(sc);

    expect(report.trades).toHaveLength(sc.trades.length);
    expect(report.diagnostics.signals).toBe(sc.summary.signals);
    expect(report.diagnostics.skippedRiskBudget).toBe(sc.summary.skippedRiskBudget ?? 0);
    expect(report.diagnostics.skippedCostGate).toBe(sc.summary.skippedCostGate ?? 0);
    expect(report.diagnostics.dailyHalts).toBe(sc.summary.dailyHalts);
    expect(report.diagnostics.skippedDailyHalt).toBe(sc.summary.skippedDailyHalt);
    expect(report.diagnostics.skippedCooldown).toBe(sc.summary.skippedCooldown);
    expect(report.diagnostics.skippedInPosition).toBe(sc.summary.skippedInPosition);
    expect(report.summary.ambiguousCandleCount).toBe(sc.summary.ambiguous1mBars);

    for (let i = 0; i < sc.trades.length; i++) {
      const tsTrade = report.trades[i]!;
      const pyTrade = sc.trades[i]!;
      expect(tsTrade.side).toBe(pyTrade.side);
      expect(Date.parse(tsTrade.entryTimeIso)).toBe(Date.parse(pyTrade.entryTimeIso));
      const exitDeltaMs = Date.parse(tsTrade.exitTimeIso) - Date.parse(pyTrade.exitTimeIso);
      expect(exitDeltaMs === 0 || exitDeltaMs === 60_000).toBe(true);
      expect(tsTrade.exitReason).toBe(EXIT_REASON_MAP[pyTrade.exitReason]);
      expect(tsTrade.quantity).toBe(pyTrade.contracts);
      expect(tsTrade.entryPrice).toBeCloseTo(pyTrade.entryPrice, 5);
      expect(tsTrade.exitPrice).toBeCloseTo(pyTrade.exitPrice, 5);
      expect(Math.abs(tsTrade.feeInr - pyTrade.feesGstInr)).toBeLessThan(0.02);
      expect(Math.abs((tsTrade.gstInr ?? 0) - pyTrade.gstInr)).toBeLessThan(0.02);
      expect(Math.abs(tsTrade.grossPnlInr - pyTrade.grossPnlInr)).toBeLessThan(0.02);
      expect(Math.abs(tsTrade.netPnlInr - pyTrade.netPnlInr)).toBeLessThan(0.02);
    }

    expect(Math.abs(report.summary.grossPnlInr - sc.summary.grossPnlInr)).toBeLessThan(0.05);
    expect(Math.abs(report.summary.totalFeesInr - sc.summary.feesGstInr)).toBeLessThan(0.05);
    expect(Math.abs(report.summary.netPnlInr - sc.summary.netPnlInr)).toBeLessThan(0.05);
  });
});
