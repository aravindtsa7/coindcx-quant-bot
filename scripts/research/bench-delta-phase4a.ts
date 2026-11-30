import { performance } from 'node:perf_hooks';
import {
  FOUR_HOURS_MS,
  ONE_MINUTE_MS,
  deltaAdx,
  deltaBollingerBands,
  deltaClosed4hRegime,
  deltaDonchian,
  deltaEma,
  deltaMacd,
  deltaRollingQuantile,
  deltaRsi,
  deltaRvol,
  deltaShift,
  deltaSma,
  deltaSupertrend,
  type DeltaCandle,
} from '../../src/strategies/core/delta-indicators';
import {
  applyDeltaEntryFilters,
  createDeltaPhase4aIncrementalEvaluator,
  createValidatedClosed4hMacroSource,
  deltaSignalFromConditions,
  evaluateDeltaPhase4aStrategy,
  type DeltaPhase4aRuleId,
} from '../../src/strategies/implementations/delta';

const SIZES = [1_000, 10_000, 100_000, 525_600] as const;

const PHASE4A_RULES: readonly DeltaPhase4aRuleId[] = [
  'ema_cross',
  'delta_supertrend',
  'rsi_reversal',
  'bollinger_breakout',
  'macd_cross',
  'ema_macd_pullback',
  'session_orb_breakout',
];

function buildCandles(count: number, tfMin = 15, startMs = Date.UTC(2024, 0, 1)): DeltaCandle[] {
  const out = new Array<DeltaCandle>(count);
  const stepMs = tfMin * ONE_MINUTE_MS;
  let px = 42_000;
  let state = 4047;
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
  ruleId: DeltaPhase4aRuleId,
  candles: readonly DeltaCandle[],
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
  const tInd0 = performance.now();
  let tCond0 = 0;
  let tSig0 = 0;

  if (ruleId === 'ema_cross') {
    const ef = deltaEma(closes, 9);
    const es = deltaEma(closes, 21);
    const et = deltaEma(closes, 50);
    const rsi = deltaRsi(closes, 14);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      const c = closes[i]!;
      condL[i] = ef[i] !== null && es[i] !== null && et[i] !== null && rsi[i] !== null && ef[i]! > es[i]! && c > et[i]! && rsi[i]! < 75;
      condS[i] = ef[i] !== null && es[i] !== null && et[i] !== null && rsi[i] !== null && ef[i]! < es[i]! && c < et[i]! && rsi[i]! > 25;
    }
    tSig0 = performance.now();
  } else if (ruleId === 'delta_supertrend') {
    const e21 = deltaEma(closes, 21);
    const e200 = deltaEma(closes, 200);
    const rsi = deltaRsi(closes, 14);
    const adx14 = deltaAdx(candles, 14).adx;
    const st = deltaSupertrend(candles, 10, 3.0);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      condL[i] = i > 0 && st.stDirection[i] === 1 && e200[i] !== null && e21[i] !== null && rsi[i] !== null && adx14[i] !== null && closes[i]! > e200[i]!;
      condS[i] = i > 0 && st.stDirection[i] === -1 && e200[i] !== null && e21[i] !== null && rsi[i] !== null && adx14[i] !== null && closes[i]! < e200[i]!;
    }
    tSig0 = performance.now();
  } else if (ruleId === 'rsi_reversal') {
    const e50 = deltaEma(closes, 50);
    const rsi = deltaRsi(closes, 14);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      condL[i] = i > 0 && rsi[i] !== null && rsi[i - 1] !== null && e50[i] !== null && rsi[i]! > 35 && rsi[i - 1]! <= 35 && closes[i]! > e50[i]!;
      condS[i] = i > 0 && rsi[i] !== null && rsi[i - 1] !== null && e50[i] !== null && rsi[i]! < 65 && rsi[i - 1]! >= 65 && closes[i]! < e50[i]!;
    }
    tSig0 = performance.now();
  } else if (ruleId === 'bollinger_breakout') {
    const bb = deltaBollingerBands(closes, 20, 2.0);
    const e50 = deltaEma(closes, 50);
    const vs = deltaSma(vols, 20);
    const q = deltaShift(deltaRollingQuantile(bb.bbBandwidth, 50, 0.6, 50), 1);
    const bwm = deltaShift(bb.bbBandwidth, 1);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      condL[i] = bwm[i] !== null && q[i] !== null && vs[i] !== null && e50[i] !== null && bb.bbUpper[i] !== null && bwm[i]! < q[i]! && closes[i]! > bb.bbUpper[i]!;
      condS[i] = bwm[i] !== null && q[i] !== null && vs[i] !== null && e50[i] !== null && bb.bbLower[i] !== null && bwm[i]! < q[i]! && closes[i]! < bb.bbLower[i]!;
    }
    tSig0 = performance.now();
  } else if (ruleId === 'macd_cross') {
    const e21 = deltaEma(closes, 21);
    const e55 = deltaEma(closes, 55);
    const e200 = deltaEma(closes, 200);
    const mc = deltaMacd(closes, 12, 26, 9);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      const h = mc.macdHist[i];
      const h1 = i > 0 ? mc.macdHist[i - 1] : null;
      condL[i] = e21[i] !== null && e55[i] !== null && e200[i] !== null && h !== null && h1 !== null && closes[i]! > e200[i]! && e21[i]! > e55[i]! && h > 0 && h1 <= 0;
      condS[i] = e21[i] !== null && e55[i] !== null && e200[i] !== null && h !== null && h1 !== null && closes[i]! < e200[i]! && e21[i]! < e55[i]! && h < 0 && h1 >= 0;
    }
    tSig0 = performance.now();
  } else if (ruleId === 'ema_macd_pullback') {
    const ef = deltaEma(closes, 20);
    const em = deltaEma(closes, 50);
    const es = deltaEma(closes, 200);
    const mc = deltaMacd(closes, 12, 26, 9);
    const rsi = deltaRsi(closes, 14);
    const adx14 = deltaAdx(candles, 14).adx;
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      condL[i] = i > 0 && ef[i] !== null && em[i] !== null && es[i] !== null && mc.macdHist[i] !== null && rsi[i] !== null && adx14[i] !== null && ef[i]! > em[i]! && closes[i]! > es[i]!;
      condS[i] = i > 0 && ef[i] !== null && em[i] !== null && es[i] !== null && mc.macdHist[i] !== null && rsi[i] !== null && adx14[i] !== null && ef[i]! < em[i]! && closes[i]! < es[i]!;
    }
    tSig0 = performance.now();
  } else {
    const dc = deltaDonchian(candles, 16);
    const et = deltaEma(closes, 50);
    const rv = deltaRvol(candles, 20);
    const rsi = deltaRsi(closes, 14);
    tCond0 = performance.now();
    for (let i = 0; i < n; i++) {
      condL[i] = dc.dcHigh[i] !== null && et[i] !== null && rv[i] !== null && rsi[i] !== null && closes[i]! > dc.dcHigh[i]!;
      condS[i] = dc.dcLow[i] !== null && et[i] !== null && rv[i] !== null && rsi[i] !== null && closes[i]! < dc.dcLow[i]!;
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

function run45mIndependent4h() {
  const BARS_45M = 11_680;
  const WARMUP_4H = 222;
  const YEAR_4H = 2_190;
  const start45Ms = Date.UTC(2024, 0, 1);
  const start4hMs = start45Ms - WARMUP_4H * FOUR_HOURS_MS;

  const candles45m = buildCandles(BARS_45M, 45, start45Ms);
  const raw4h = buildCandles(WARMUP_4H + YEAR_4H, 240, start4hMs);
  const macro = createValidatedClosed4hMacroSource(raw4h, {
    label: 'phase4a_45m_independent_4h',
    gapPolicy: 'REJECT_GAPS',
  });

  const rows: unknown[] = [];
  for (const ruleId of PHASE4A_RULES) {
    const t0 = performance.now();
    const res = evaluateDeltaPhase4aStrategy(ruleId, candles45m, {}, { timeframeMinutes: 45, bars4h: macro });
    const reg = deltaClosed4hRegime(candles45m, { htfMinutes: 45, bars4h: raw4h, macroGapPolicy: 'REJECT_GAPS' });
    const filtered = applyDeltaEntryFilters(
      res.condLong,
      res.condShort,
      {
        trend4h: {
          allowLong: reg.map((r) => r.allowLong200),
          allowShort: reg.map((r) => r.allowShort200),
        },
      },
      undefined,
      candles45m,
    );
    const batchPlusExtFilterMs = Number((performance.now() - t0).toFixed(2));
    const mem = sampleMem();
    rows.push({
      ruleId,
      timeframeMinutes: 45,
      bars45m: BARS_45M,
      bars4h: raw4h.length,
      batchPlusExtFilterMs,
      rawSignals: res.signal.filter((s) => s !== 0).length,
      filteredSignals: filtered.signal.filter((s) => s !== 0).length,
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
  for (const ruleId of PHASE4A_RULES) {
    evaluateDeltaPhase4aStrategy(ruleId, warmup, {}, { timeframeMinutes: 15 });
    createDeltaPhase4aIncrementalEvaluator(ruleId, {}, 15).pushChunk(warmup);
  }

  const out: Record<string, unknown> = {
    memoryMethodology:
      'Sampled process.memoryUsage().heapUsed and rss every <=2048 bars without --expose-gc (sampled observation, not guaranteed GC-free peak memory)',
  };

  if (mode === 'ALL' || mode === 'STAGES') {
    const stageRows: unknown[] = [];
    for (const size of sizes) {
      const candles = buildCandles(size, 15);
      for (const ruleId of PHASE4A_RULES) {
        const stages = measureStages(ruleId, candles);
        stageRows.push({
          size,
          ruleId,
          ...stages,
          ...sampleMem(),
        });
      }
    }
    out['stages'] = stageRows;
  }

  if (mode === 'ALL' || mode === 'BATCH') {
    const batchRows: unknown[] = [];
    for (const size of sizes) {
      const candles = buildCandles(size, 15);
      for (const ruleId of PHASE4A_RULES) {
        const t0 = performance.now();
        const res = evaluateDeltaPhase4aStrategy(ruleId, candles, {}, { timeframeMinutes: 15 });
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
      for (const ruleId of PHASE4A_RULES) {
        const inc = createDeltaPhase4aIncrementalEvaluator(ruleId, {}, 15);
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

  console.log('PHASE4A_BENCHMARK_JSON=' + JSON.stringify(out, null, 2));
}

main();
