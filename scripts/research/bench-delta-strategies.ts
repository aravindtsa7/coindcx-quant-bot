import { performance } from 'node:perf_hooks';
import {
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaDonchian,
  deltaEma,
  deltaRollingMax,
  deltaRollingMin,
  deltaRollingQuantile,
  deltaRsi,
  deltaRvol,
  deltaShift,
  deltaSma,
  type DeltaCandle,
} from '../../src/strategies/core/delta-indicators';
import {
  createDeltaV2IncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaSignalFromConditions,
  evaluateDeltaV2Strategy,
  type DeltaStrategyTemplateId,
} from '../../src/strategies/implementations/delta';

const SIZES = [1_000, 10_000, 100_000, 525_600] as const;

const TEMPLATES: readonly { readonly id: DeltaStrategyTemplateId }[] = [
  { id: 'liquidity_sweep_sfp@2.0.0-delta' },
  { id: 'liquidity_sweep_mss@2.0.0-delta' },
  { id: 'vol_climax_reversal@2.0.0-delta' },
  { id: 'bb_squeeze_adx@2.0.0-delta' },
];

function buildCandles(count: number, tfMin = 15, startMs = Date.UTC(2024, 0, 1)): DeltaCandle[] {
  const out = new Array<DeltaCandle>(count);
  const stepMs = tfMin * ONE_MINUTE_MS;
  let px = 42_000;
  let state = 1337;
  for (let i = 0; i < count; i++) {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    const ret = ((state % 2001) - 1000) / 100_000;
    const o = px;
    const c = Math.max(100, o * (1 + ret));
    const wick = Math.max(1, Math.abs(c - o) * 0.4 + o * 0.0008);
    out[i] = {
      openTimeMs: startMs + i * stepMs,
      closeTimeMs: startMs + (i + 1) * stepMs,
      open: o,
      high: Math.max(o, c) + wick,
      low: Math.min(o, c) - wick,
      close: c,
      volume: 100 + (state % 500),
    };
    px = c;
  }
  return out;
}

function mb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function sampleMem() {
  const m = process.memoryUsage();
  return { heapMb: mb(m.heapUsed), rssMb: mb(m.rss) };
}

function parseRequestedMode(): 'ALL' | 'A' | 'B' | 'C' | 'D' | 'E' {
  const arg = process.argv.find((a) => a.startsWith('--mode='));
  if (!arg) return 'ALL';
  const val = arg.slice('--mode='.length).toUpperCase();
  if (val === 'A' || val === 'B' || val === 'C' || val === 'D' || val === 'E') return val;
  return 'ALL';
}

function measureStages(
  id: DeltaStrategyTemplateId,
  candles: readonly DeltaCandle[],
): { readonly indicatorPrepMs: number; readonly conditionEvalMs: number; readonly signalGenMs: number } {
  const n = candles.length;
  const closes = new Array<number>(n);
  const highs = new Array<number>(n);
  const lows = new Array<number>(n);
  const vols = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const c = candles[i]!;
    closes[i] = c.close;
    highs[i] = c.high;
    lows[i] = c.low;
    vols[i] = c.volume;
  }

  const tInd0 = performance.now();
  const condL = new Array<boolean>(n);
  const condS = new Array<boolean>(n);
  let tCond0 = 0;
  let tSig0 = 0;

  if (id === 'liquidity_sweep_sfp@2.0.0-delta') {
    const dc = deltaDonchian(candles, 20);
    const atr = deltaAtr(candles, 14);
    const rv = deltaRvol(candles, 20);
    const rsi = deltaRsi(closes, 14);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      const c = candles[i]!;
      const s = c.high - c.low;
      condL[i] = s > 0 && dc.dcLow[i] !== null && atr[i] !== null && rv[i] !== null && rsi[i] !== null && c.low < dc.dcLow[i]! && c.close > dc.dcLow[i]!;
      condS[i] = s > 0 && dc.dcHigh[i] !== null && atr[i] !== null && rv[i] !== null && rsi[i] !== null && c.high > dc.dcHigh[i]! && c.close < dc.dcHigh[i]!;
    }
    tSig0 = performance.now();
  } else if (id === 'liquidity_sweep_mss@2.0.0-delta') {
    const dc = deltaDonchian(candles, 24);
    const sslP = deltaShift(dc.dcLow, 1);
    const bslP = deltaShift(dc.dcHigh, 1);
    const swL = deltaRollingMin(lows, 3, 3);
    const swH = deltaRollingMax(highs, 3, 3);
    const rv = deltaRvol(candles, 20);
    const atr = deltaAtr(candles, 14);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      const c = candles[i]!;
      condL[i] = i > 0 && sslP[i] !== null && swL[i] !== null && rv[i] !== null && atr[i] !== null && swL[i]! < sslP[i]! && c.close > c.open;
      condS[i] = i > 0 && bslP[i] !== null && swH[i] !== null && rv[i] !== null && atr[i] !== null && swH[i]! > bslP[i]! && c.close < c.open;
    }
    tSig0 = performance.now();
  } else if (id === 'vol_climax_reversal@2.0.0-delta') {
    const bb = deltaBollingerBands(closes, 20, 2);
    const rv = deltaRvol(candles, 20);
    const rsi = deltaRsi(closes, 14);
    const adx = deltaAdx(candles, 14).adx;
    const ema = deltaEma(closes, 200);
    const atr = deltaAtr(candles, 14);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      const c = candles[i]!;
      condL[i] = rv[i] !== null && bb.bbLower[i] !== null && rsi[i] !== null && adx[i] !== null && ema[i] !== null && atr[i] !== null && c.close > ema[i]!;
      condS[i] = rv[i] !== null && bb.bbUpper[i] !== null && rsi[i] !== null && adx[i] !== null && ema[i] !== null && atr[i] !== null && c.close < ema[i]!;
    }
    tSig0 = performance.now();
  } else {
    const bb = deltaBollingerBands(closes, 20, 2);
    const ema = deltaEma(closes, 50);
    const adx = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const atr = deltaAtr(candles, 14);
    const q = deltaShift(deltaRollingQuantile(bb.bbBandwidth, 50, 0.6, 50), 1);
    const mn = deltaRollingMin(deltaShift(bb.bbBandwidth, 1), 4, 1);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      const c = candles[i]!;
      condL[i] = bb.bbUpper[i] !== null && q[i] !== null && mn[i] !== null && adx[i] !== null && vs[i] !== null && ema[i] !== null && atr[i] !== null && c.close > bb.bbUpper[i]!;
      condS[i] = bb.bbLower[i] !== null && q[i] !== null && mn[i] !== null && adx[i] !== null && vs[i] !== null && ema[i] !== null && atr[i] !== null && c.close < bb.bbLower[i]!;
    }
    tSig0 = performance.now();
  }

  deltaSignalFromConditions(condL, condS);
  const tEnd = performance.now();
  return {
    indicatorPrepMs: Number((tCond0 - tInd0).toFixed(2)),
    conditionEvalMs: Number((tSig0 - tCond0).toFixed(2)),
    signalGenMs: Number((tEnd - tSig0).toFixed(2)),
  };
}

function runModeE() {
  // Representative 1-year 45m research workload:
  // 11,680 UTC-aligned 45m bars (365 days * 32 bars/day) + 2,412 closed 4h bars (222 warmup [multiple of 3] + 2,190 in-year bars).
  const BARS_45M = 11_680;
  const WARMUP_4H = 222;
  const YEAR_4H = 2_190;
  const start45Ms = Date.UTC(2024, 0, 1);
  const start4hMs = start45Ms - WARMUP_4H * FOUR_HOURS_MS;

  const candles45m = buildCandles(BARS_45M, 45, start45Ms);
  const raw4h = buildCandles(WARMUP_4H + YEAR_4H, 240, start4hMs);
  const validatedMacro = createValidatedClosed4hMacroSource(raw4h, {
    label: 'mode_e_45m_independent_4h',
    gapPolicy: 'REJECT_GAPS',
  });

  const results: unknown[] = [];
  for (const t of TEMPLATES) {
    // E1: Batch 45m + ValidatedClosed4hMacroSource
    const tE1 = performance.now();
    const resBatch = evaluateDeltaV2Strategy(
      t.id,
      candles45m,
      { use_4h_trend: true },
      { timeframeMinutes: 45, bars4h: validatedMacro, macroGapPolicy: 'REJECT_GAPS' },
    );
    const e1BatchMs = Number((performance.now() - tE1).toFixed(2));
    const memE1 = sampleMem();

    // E2: Incremental 45m + immutable externalMacroSource
    const tE2 = performance.now();
    const incExt = createDeltaV2IncrementalEvaluator(t.id, { use_4h_trend: true }, 45, {
      externalMacroSource: validatedMacro,
      macroGapPolicy: 'REJECT_GAPS',
    });
    let sigExt = 0;
    let sampledPeakHeapE2 = 0;
    let sampledPeakRssE2 = 0;
    for (let i = 0; i < candles45m.length; i++) {
      if (incExt.pushCandle(candles45m[i]!).signal !== 0) sigExt++;
      if ((i % 2048) === 0 || i === candles45m.length - 1) {
        const m = sampleMem();
        if (m.heapMb > sampledPeakHeapE2) sampledPeakHeapE2 = m.heapMb;
        if (m.rssMb > sampledPeakRssE2) sampledPeakRssE2 = m.rssMb;
      }
    }
    const e2IncExtMs = Number((performance.now() - tE2).toFixed(2));

    // E3: Incremental 45m + causal EXTERNAL_INCREMENTAL_FEED (`ingestClosed4hBar`)
    const tE3 = performance.now();
    const incFeed = createDeltaV2IncrementalEvaluator(t.id, { use_4h_trend: true }, 45, {
      macroGapPolicy: 'REJECT_GAPS',
    });
    let idx4 = 0;
    let sigFeed = 0;
    let sampledPeakHeapE3 = 0;
    let sampledPeakRssE3 = 0;
    for (let i = 0; i < candles45m.length; i++) {
      const c45 = candles45m[i]!;
      while (idx4 < raw4h.length && raw4h[idx4]!.closeTimeMs <= c45.closeTimeMs) {
        incFeed.ingestClosed4hBar!(raw4h[idx4]!);
        idx4++;
      }
      if (incFeed.pushCandle(c45).signal !== 0) sigFeed++;
      if ((i % 2048) === 0 || i === candles45m.length - 1) {
        const m = sampleMem();
        if (m.heapMb > sampledPeakHeapE3) sampledPeakHeapE3 = m.heapMb;
        if (m.rssMb > sampledPeakRssE3) sampledPeakRssE3 = m.rssMb;
      }
    }
    const e3IncFeedMs = Number((performance.now() - tE3).toFixed(2));

    const batchSignals = resBatch.signal.filter((s) => s !== 0).length;
    if (sigExt !== batchSignals || sigFeed !== batchSignals) {
      throw new Error(`MODE_E_PARITY_ERROR(${t.id}): batch=${batchSignals} ext=${sigExt} feed=${sigFeed}`);
    }

    results.push({
      timeframeMinutes: 45,
      bars45m: BARS_45M,
      bars4hTotal: raw4h.length,
      bars4hWarmup: WARMUP_4H,
      strategy: t.id,
      e1BatchExtMacroMs: e1BatchMs,
      e2IncExtMacroMs: e2IncExtMs,
      e3IncFeedMacroMs: e3IncFeedMs,
      sampledAfterE1HeapMb: memE1.heapMb,
      sampledAfterE1RssMb: memE1.rssMb,
      sampledMaxHeapE2Mb: sampledPeakHeapE2,
      sampledMaxRssE2Mb: sampledPeakRssE2,
      sampledMaxHeapE3Mb: sampledPeakHeapE3,
      sampledMaxRssE3Mb: sampledPeakRssE3,
      signals: batchSignals,
    });
  }
  return results;
}

function runBench(): void {
  const requested = parseRequestedMode();
  const modeAResults: unknown[] = [];
  const modeBResults: unknown[] = [];
  const modeCResults: unknown[] = [];
  const modeDResults: unknown[] = [];
  let modeEResults: unknown[] = [];

  const warmupCandles = buildCandles(400, 15);
  for (const t of TEMPLATES) {
    evaluateDeltaV2Strategy(t.id, warmupCandles, { use_4h_trend: false }, { timeframeMinutes: 15 });
    createDeltaV2IncrementalEvaluator(t.id, { use_4h_trend: false }, 15).pushChunk(warmupCandles);
  }

  if (requested === 'E') {
    modeEResults = runModeE();
    console.log('MEMORY_METHODOLOGY=Sampled process.memoryUsage().heapUsed and rss every <=2048 bars without --expose-gc (sampled observation, not guaranteed peak memory)');
    console.log('PHASE3R2_BENCHMARK_JSON=' + JSON.stringify({ modeE: modeEResults }, null, 2));
    return;
  }

  if (requested === 'ALL' || requested === 'A' || requested === 'B' || requested === 'C') {
    for (const size of SIZES) {
      const candles = buildCandles(size, 15);
      const macroStart = candles[0]!.openTimeMs - 222 * FOUR_HOURS_MS;
      const needed4h = Math.ceil((size * 15) / 240) + 225;
      const raw4h = buildCandles(needed4h, 240, macroStart);
      const validatedMacro = createValidatedClosed4hMacroSource(raw4h);

      for (const t of TEMPLATES) {
        if (requested === 'ALL' || requested === 'A') {
          const modeAParams =
            t.id === 'liquidity_sweep_sfp@2.0.0-delta' || t.id === 'liquidity_sweep_mss@2.0.0-delta'
              ? { use_4h_trend: false, use_cost_gate: true }
              : { use_4h_trend: false };
          const stages = measureStages(t.id, candles);
          const tA0 = performance.now();
          const resA = evaluateDeltaV2Strategy(t.id, candles, modeAParams, { timeframeMinutes: 15 });
          const batchNoMacroMs = Number((performance.now() - tA0).toFixed(2));
          const mBatchA = sampleMem();

          const tA1 = performance.now();
          const incA = createDeltaV2IncrementalEvaluator(t.id, modeAParams, 15);
          let sampledMaxHeapA = 0;
          let sampledMaxRssA = 0;
          for (let i = 0; i < candles.length; i++) {
            incA.pushCandle(candles[i]!);
            if ((i & 65535) === 0 || i === candles.length - 1) {
              const m = sampleMem();
              if (m.heapMb > sampledMaxHeapA) sampledMaxHeapA = m.heapMb;
              if (m.rssMb > sampledMaxRssA) sampledMaxRssA = m.rssMb;
            }
          }
          const incNoMacroMs = Number((performance.now() - tA1).toFixed(2));
          modeAResults.push({
            size,
            strategy: t.id,
            ...stages,
            batchMs: batchNoMacroMs,
            incMs: incNoMacroMs,
            batchHeapMb: mBatchA.heapMb,
            batchRssMb: mBatchA.rssMb,
            sampledMaxIncHeapMb: sampledMaxHeapA,
            sampledMaxIncRssMb: sampledMaxRssA,
            signals: resA.signal.filter((s) => s !== 0).length,
          });
        }

        if (requested === 'ALL' || requested === 'B') {
          const tB0 = performance.now();
          const resB = evaluateDeltaV2Strategy(t.id, candles, { use_4h_trend: true }, { timeframeMinutes: 15 });
          const batchSelfMacroMs = Number((performance.now() - tB0).toFixed(2));
          const tB1 = performance.now();
          const incB = createDeltaV2IncrementalEvaluator(t.id, { use_4h_trend: true }, 15);
          for (let i = 0; i < candles.length; i++) incB.pushCandle(candles[i]!);
          const incSelfMacroMs = Number((performance.now() - tB1).toFixed(2));
          modeBResults.push({
            size,
            strategy: t.id,
            batchMs: batchSelfMacroMs,
            incMs: incSelfMacroMs,
            signals: resB.signal.filter((s) => s !== 0).length,
          });
        }

        if (requested === 'ALL' || requested === 'C') {
          const tC0 = performance.now();
          const incC = createDeltaV2IncrementalEvaluator(t.id, { use_4h_trend: true }, 15, {
            externalMacroSource: validatedMacro,
          });
          let sampledMaxHeapC = 0;
          let sampledMaxRssC = 0;
          let sigC = 0;
          for (let i = 0; i < candles.length; i++) {
            if (incC.pushCandle(candles[i]!).signal !== 0) sigC++;
            if ((i & 65535) === 0 || i === candles.length - 1) {
              const m = sampleMem();
              if (m.heapMb > sampledMaxHeapC) sampledMaxHeapC = m.heapMb;
              if (m.rssMb > sampledMaxRssC) sampledMaxRssC = m.rssMb;
            }
          }
          const incExtMacroMs = Number((performance.now() - tC0).toFixed(2));
          modeCResults.push({
            size,
            strategy: t.id,
            incExtMacroMs,
            sampledMaxHeapMb: sampledMaxHeapC,
            sampledMaxRssMb: sampledMaxRssC,
            signals: sigC,
          });
        }
      }
    }
  }

  if (requested === 'ALL' || requested === 'D') {
    const candles1mYear = buildCandles(525_600, 1);
    for (const t of TEMPLATES) {
      const tD0 = performance.now();
      const incD = createDeltaV2IncrementalEvaluator(t.id, { use_4h_trend: true }, 1);
      let sampledMaxHeapD = 0;
      let sampledMaxRssD = 0;
      let sigD = 0;
      for (let i = 0; i < candles1mYear.length; i++) {
        if (incD.pushCandle(candles1mYear[i]!).signal !== 0) sigD++;
        if ((i % 50_000) === 0 || i === candles1mYear.length - 1) {
          const m = sampleMem();
          if (m.heapMb > sampledMaxHeapD) sampledMaxHeapD = m.heapMb;
          if (m.rssMb > sampledMaxRssD) sampledMaxRssD = m.rssMb;
        }
      }
      modeDResults.push({
        bars: 525_600,
        timeframeMinutes: 1,
        strategy: t.id,
        incSelfMacroMs: Number((performance.now() - tD0).toFixed(2)),
        sampledMaxHeapMb: sampledMaxHeapD,
        sampledMaxRssMb: sampledMaxRssD,
        signals: sigD,
      });
    }
  }

  if (requested === 'ALL') {
    modeEResults = runModeE();
  }

  console.log('MEMORY_METHODOLOGY=Sampled process.memoryUsage().heapUsed and rss periodically without --expose-gc (sampled memory observation, not guaranteed true V8 peak)');
  console.log('PHASE3R2_BENCHMARK_JSON=' + JSON.stringify({
    modeA: modeAResults,
    modeB: modeBResults,
    modeC: modeCResults,
    modeD: modeDResults,
    modeE: modeEResults,
  }, null, 2));
}

runBench();
