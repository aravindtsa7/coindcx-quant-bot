import { performance } from 'node:perf_hooks';
import {
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  deltaAdx,
  deltaAtr,
  deltaBollingerBands,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaInlineCostGate,
  deltaKeltnerChannels,
  deltaMacd,
  deltaRolling24hVwap,
  deltaRollingMin,
  deltaRollingQuantile,
  deltaRsi,
  deltaShift,
  deltaSma,
  deltaSupertrend,
  type DeltaCandle,
} from '../../src/strategies/core/delta-indicators';
import {
  createDeltaPhase4bIncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaSignalFromConditions,
  evaluateDeltaPhase4bStrategy,
  type DeltaPhase4bRuleId,
} from '../../src/strategies/implementations/delta';

const SIZES = [1_000, 10_000, 100_000, 525_600] as const;

const PHASE4B_RULES: readonly DeltaPhase4bRuleId[] = [
  'bb_squeeze_quick_tp',
  'supertrend_ema_pullback',
  'donchian_adx_breakout',
  'ema_swing_4h',
  'keltner_momentum',
  'ema_pullback_scalp',
  'bb_rsi_snapback',
  'vwap_st_burst',
];

function buildCandles(count: number, tfMin = 15, startMs = Date.UTC(2024, 0, 1)): DeltaCandle[] {
  const out = new Array<DeltaCandle>(count);
  const stepMs = tfMin * ONE_MINUTE_MS;
  let px = 42_000;
  let state = 7049;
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

function buildMacroForCandles(candles: readonly DeltaCandle[]): DeltaCandle[] {
  const firstOpen = candles[0]!.openTimeMs;
  const lastClose = candles[candles.length - 1]!.closeTimeMs;
  const spanBars = Math.ceil((lastClose - firstOpen) / FOUR_HOURS_MS) + 210;
  const start4h = Math.floor(firstOpen / FOUR_HOURS_MS) * FOUR_HOURS_MS - 205 * FOUR_HOURS_MS;
  return buildCandles(spanBars, 240, start4h);
}

function mb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function sampleMem() {
  const m = process.memoryUsage();
  return { heapMb: mb(m.heapUsed), rssMb: mb(m.rss) };
}

function parseMode(): 'ALL' | 'STAGES' | 'BATCH' | 'INC' | '45M' {
  const arg = process.argv.find((a) => a.startsWith('--mode='));
  const val = arg ? arg.slice('--mode='.length).toUpperCase() : 'ALL';
  if (val === 'STAGES' || val === 'BATCH' || val === 'INC' || val === '45M') return val;
  return 'ALL';
}

function parseMaxSize(): number {
  const arg = process.argv.find((a) => a.startsWith('--maxSize='));
  const n = arg ? Number(arg.slice('--maxSize='.length)) : 525_600;
  return Number.isFinite(n) && n > 0 ? n : 525_600;
}

function measureStages(
  ruleId: DeltaPhase4bRuleId,
  candles: readonly DeltaCandle[],
  bars4h: readonly DeltaCandle[],
): { readonly indicatorPrepMs: number; readonly conditionEvalMs: number; readonly signalGenMs: number } {
  const n = candles.length;
  const closes = new Array<number>(n);
  const vols = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    closes[i] = candles[i]!.close;
    vols[i] = candles[i]!.volume;
  }

  const condL = new Array<boolean>(n);
  const condS = new Array<boolean>(n);
  let tCond = 0;

  const tInd0 = performance.now();
  if (ruleId === 'bb_squeeze_quick_tp') {
    const bb = deltaBollingerBands(closes, 20, 2.0);
    const q = deltaShift(deltaRollingQuantile(bb.bbBandwidth, 50, 0.6, 50), 1);
    const mn = deltaRollingMin(deltaShift(bb.bbBandwidth, 1), 4, 1);
    const e50 = deltaEma(closes, 50);
    const adx14 = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const cg = deltaInlineCostGate(candles, { rtCost: 0.00158, multiplier: 2.0 });
    const reg = deltaClosed4hRegime(candles, { htfMinutes: 15, bars4h });
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok =
        mn[i] !== null && q[i] !== null && adx14[i] !== null && vs[i] !== null && e50[i] !== null && cg[i]!;
      condL[i] = ok && closes[i]! > (bb.bbUpper[i] ?? Infinity) && reg[i]!.allowLong200;
      condS[i] = ok && closes[i]! < (bb.bbLower[i] ?? -Infinity) && reg[i]!.allowShort200;
    }
  } else if (ruleId === 'supertrend_ema_pullback') {
    const st = deltaSupertrend(candles, 10, 3.0);
    const ep = deltaEma(closes, 21);
    const r = deltaRsi(closes, 14);
    const adx14 = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const cg = deltaInlineCostGate(candles, { rtCost: 0.00158, multiplier: 2.0 });
    const reg = deltaClosed4hRegime(candles, { htfMinutes: 15, emaCustom: 100, bars4h });
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok = ep[i] !== null && r[i] !== null && adx14[i] !== null && vs[i] !== null && cg[i]!;
      condL[i] = ok && st.stDirection[i] === 1 && reg[i]!.allowLong100 && reg[i]!.allowLong200;
      condS[i] = ok && st.stDirection[i] === -1 && reg[i]!.allowShort100 && reg[i]!.allowShort200;
    }
  } else if (ruleId === 'donchian_adx_breakout') {
    const dc = deltaDonchian(candles, 20);
    const dcW = closes.map((c, i) => (dc.dcHigh[i] !== null && dc.dcLow[i] !== null ? (dc.dcHigh[i]! - dc.dcLow[i]!) / c : null));
    const dcQ = deltaShift(deltaRollingQuantile(dcW, 50, 0.65, 30), 1);
    const e50 = deltaEma(closes, 50);
    const adx14 = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const cg = deltaInlineCostGate(candles, { rtCost: 0.00158, multiplier: 2.0 });
    const reg = deltaClosed4hRegime(candles, { htfMinutes: 15, bars4h });
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok = dcQ[i] !== null && e50[i] !== null && adx14[i] !== null && vs[i] !== null && cg[i]!;
      condL[i] = ok && closes[i]! > (dc.dcHigh[i] ?? Infinity) && reg[i]!.allowLong200;
      condS[i] = ok && closes[i]! < (dc.dcLow[i] ?? -Infinity) && reg[i]!.allowShort200;
    }
  } else if (ruleId === 'ema_swing_4h') {
    const ef = deltaEma(closes, 21);
    const es = deltaEma(closes, 55);
    const et = deltaEma(closes, 100);
    const dc = deltaDonchian(candles, 10);
    const r = deltaRsi(closes, 14);
    const adx14 = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const cg = deltaInlineCostGate(candles, { rtCost: 0.00158, multiplier: 2.0 });
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok = ef[i] !== null && es[i] !== null && et[i] !== null && r[i] !== null && adx14[i] !== null && vs[i] !== null && cg[i]!;
      condL[i] = ok && ef[i]! > es[i]! && closes[i]! > (dc.dcHigh[i] ?? Infinity);
      condS[i] = ok && ef[i]! < es[i]! && closes[i]! < (dc.dcLow[i] ?? -Infinity);
    }
  } else if (ruleId === 'keltner_momentum') {
    const kc = deltaKeltnerChannels(candles, 20, 14, 1.5);
    const bb = deltaBollingerBands(closes, 20, 2.0);
    const q = deltaShift(deltaRollingQuantile(bb.bbBandwidth, 50, 0.6, 30), 1);
    const mn = deltaRollingMin(deltaShift(bb.bbBandwidth, 1), 3, 1);
    const m = deltaMacd(closes, 12, 26, 9);
    const e50 = deltaEma(closes, 50);
    const adx14 = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const cg = deltaInlineCostGate(candles, { rtCost: 0.00158, multiplier: 2.0 });
    const reg = deltaClosed4hRegime(candles, { htfMinutes: 15, bars4h });
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok = mn[i] !== null && q[i] !== null && m.macdHist[i] !== null && e50[i] !== null && adx14[i] !== null && vs[i] !== null && cg[i]!;
      condL[i] = ok && closes[i]! > (kc.kcUpper[i] ?? Infinity) && reg[i]!.allowLong200;
      condS[i] = ok && closes[i]! < (kc.kcLower[i] ?? -Infinity) && reg[i]!.allowShort200;
    }
  } else if (ruleId === 'ema_pullback_scalp') {
    const ef = deltaEma(closes, 20);
    const es = deltaEma(closes, 50);
    const r = deltaRsi(closes, 14);
    const adx14 = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const cg = deltaInlineCostGate(candles, { rtCost: 0.00138, multiplier: 1.8 });
    const reg = deltaClosed4hRegime(candles, { htfMinutes: 15, bars4h });
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok = ef[i] !== null && es[i] !== null && r[i] !== null && adx14[i] !== null && vs[i] !== null && cg[i]!;
      condL[i] = ok && ef[i]! > es[i]! && reg[i]!.allowLong200;
      condS[i] = ok && ef[i]! < es[i]! && reg[i]!.allowShort200;
    }
  } else if (ruleId === 'bb_rsi_snapback') {
    const bb = deltaBollingerBands(closes, 20, 2.0);
    const r = deltaRsi(closes, 14);
    const atr14 = deltaAtr(candles, 14);
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok = bb.bbLower[i] !== null && r[i] !== null && atr14[i] !== null;
      condL[i] = ok && closes[i]! > (bb.bbLower[i] ?? Infinity);
      condS[i] = ok && closes[i]! < (bb.bbUpper[i] ?? -Infinity);
    }
  } else {
    const st = deltaSupertrend(candles, 10, 2.5);
    const e20 = deltaEma(closes, 20);
    const vw = deltaRolling24hVwap(candles, 15, 4);
    const adx14 = deltaAdx(candles, 14).adx;
    const vs = deltaSma(vols, 20);
    const cg = deltaInlineCostGate(candles, { rtCost: 0.00138, multiplier: 1.8 });
    const reg = deltaClosed4hRegime(candles, { htfMinutes: 15, bars4h });
    tCond = performance.now();
    for (let i = 0; i < n; i++) {
      const ok = e20[i] !== null && vw[i] !== null && adx14[i] !== null && vs[i] !== null && cg[i]!;
      condL[i] = ok && st.stDirection[i] === 1 && reg[i]!.allowLong200;
      condS[i] = ok && st.stDirection[i] === -1 && reg[i]!.allowShort200;
    }
  }

  const tSig0 = performance.now();
  deltaSignalFromConditions(condL, condS);
  const tSig1 = performance.now();

  return {
    indicatorPrepMs: Number((tCond - tInd0).toFixed(2)),
    conditionEvalMs: Number((tSig0 - tCond).toFixed(2)),
    signalGenMs: Number((tSig1 - tSig0).toFixed(2)),
  };
}

function run45mIndependent4h() {
  const bars45 = buildCandles(10_000, 45);
  const bars4h = buildMacroForCandles(bars45);
  const macroSource = createValidatedClosed4hMacroSource(bars4h);

  const rows: unknown[] = [];
  for (const ruleId of PHASE4B_RULES) {
    const tB0 = performance.now();
    const bRes = evaluateDeltaPhase4bStrategy(ruleId, bars45, {}, { timeframeMinutes: 45, bars4h: macroSource });
    const batchMs = Number((performance.now() - tB0).toFixed(2));

    const inc = createDeltaPhase4bIncrementalEvaluator(ruleId, {}, 45, { externalMacroSource: macroSource });
    const tI0 = performance.now();
    let incSignals = 0;
    for (let i = 0; i < bars45.length; i++) {
      if (inc.pushCandle(bars45[i]!).signal !== 0) incSignals++;
    }
    const incMs = Number((performance.now() - tI0).toFixed(2));
    const mem = sampleMem();
    rows.push({
      ruleId,
      bars45m: bars45.length,
      bars4h: bars4h.length,
      batchMs,
      incMs,
      batchSignals: bRes.signal.filter((s) => s !== 0).length,
      incSignals,
      sampledHeapMb: mem.heapMb,
      sampledRssMb: mem.rssMb,
    });
  }
  return rows;
}

function main() {
  const mode = parseMode();
  const maxSize = parseMaxSize();
  const sizes = SIZES.filter((s) => s <= maxSize);

  const warmup = buildCandles(400, 15);
  const warmupMacro = createValidatedClosed4hMacroSource(buildMacroForCandles(warmup));
  for (const ruleId of PHASE4B_RULES) {
    evaluateDeltaPhase4bStrategy(ruleId, warmup, {}, { timeframeMinutes: 15, bars4h: warmupMacro });
    createDeltaPhase4bIncrementalEvaluator(ruleId, {}, 15, { externalMacroSource: warmupMacro }).pushChunk(warmup);
  }

  const out: Record<string, unknown> = {
    memoryMethodology:
      'Sampled process.memoryUsage().heapUsed and rss every <=2048 bars without --expose-gc (sampled observation, not guaranteed GC-free peak memory). Offline Phase 4B strategy kernels only (excludes full backtest engine).',
  };

  if (mode === 'ALL' || mode === 'STAGES') {
    const stageRows: unknown[] = [];
    for (const size of sizes) {
      const candles = buildCandles(size, 15);
      const bars4h = buildMacroForCandles(candles);
      for (const ruleId of PHASE4B_RULES) {
        const stages = measureStages(ruleId, candles, bars4h);
        stageRows.push({ size, ruleId, ...stages, ...sampleMem() });
      }
    }
    out['stages'] = stageRows;
  }

  if (mode === 'ALL' || mode === 'BATCH') {
    const batchRows: unknown[] = [];
    for (const size of sizes) {
      const candles = buildCandles(size, 15);
      const macro = createValidatedClosed4hMacroSource(buildMacroForCandles(candles));
      for (const ruleId of PHASE4B_RULES) {
        const t0 = performance.now();
        const res = evaluateDeltaPhase4bStrategy(ruleId, candles, {}, { timeframeMinutes: 15, bars4h: macro });
        const totalMs = Number((performance.now() - t0).toFixed(2));
        const mem = sampleMem();
        batchRows.push({
          size,
          ruleId,
          batchTotalMs: totalMs,
          signals: res.signal.filter((s) => s !== 0).length,
          sampledHeapMb: mem.heapMb,
          sampledRssMb: mem.rssMb,
        });
      }
    }
    out['batch'] = batchRows;
  }

  if (mode === 'ALL' || mode === 'INC') {
    const incRows: unknown[] = [];
    for (const size of sizes) {
      const candles = buildCandles(size, 15);
      const macro = createValidatedClosed4hMacroSource(buildMacroForCandles(candles));
      for (const ruleId of PHASE4B_RULES) {
        const inc = createDeltaPhase4bIncrementalEvaluator(ruleId, {}, 15, { externalMacroSource: macro });
        let peakHeap = 0;
        let peakRss = 0;
        let signals = 0;
        const t0 = performance.now();
        for (let i = 0; i < candles.length; i++) {
          if (inc.pushCandle(candles[i]!).signal !== 0) signals++;
          if (i % 2048 === 0 || i === candles.length - 1) {
            const m = sampleMem();
            if (m.heapMb > peakHeap) peakHeap = m.heapMb;
            if (m.rssMb > peakRss) peakRss = m.rssMb;
          }
        }
        const totalMs = Number((performance.now() - t0).toFixed(2));
        incRows.push({
          size,
          ruleId,
          incrementalTotalMs: totalMs,
          signals,
          sampledMaxHeapMb: peakHeap,
          sampledMaxRssMb: peakRss,
        });
      }
    }
    out['incremental'] = incRows;
  }

  if (mode === 'ALL' || mode === '45M') {
    out['workload45mWith4h'] = run45mIndependent4h();
  }

  console.log('PHASE4B_BENCHMARK_JSON=' + JSON.stringify(out, null, 2));
}

main();
