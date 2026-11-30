import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deltaAdx,
  deltaAggregateClosed4h,
  deltaAtr,
  deltaBollingerBands,
  deltaCandleBodyRatio,
  deltaClosed4hRegime,
  deltaCostGate,
  deltaDonchian,
  deltaEma,
  deltaFirstValueEwm,
  deltaInlineCostGate,
  deltaKeltnerChannels,
  deltaLowerWickRatio,
  deltaMacd,
  deltaObv,
  deltaRma,
  deltaRolling24hVwap,
  deltaRollingAllTrue,
  deltaRollingAnyTrue,
  deltaRollingMax,
  deltaRollingMean,
  deltaRollingMin,
  deltaRollingQuantile,
  deltaRollingStdPop,
  deltaRollingSum,
  deltaRsi,
  deltaRvol,
  deltaSeededEwm,
  deltaShift,
  deltaSma,
  deltaSupertrend,
  deltaTrendFilter4h,
  deltaTrueRange,
  deltaUpperWickRatio,
  deltaUtcDayVwap,
  resolveClosed4hAvailabilityIndex,
  type DeltaCandle,
  type DeltaValue,
} from '../../../src/strategies/core/delta-indicators';

interface CoreScenario {
  readonly name: string;
  readonly tfMinutes: number;
  readonly candles: readonly DeltaCandle[];
  readonly outputs: {
    readonly sma20: readonly DeltaValue[];
    readonly ema9: readonly DeltaValue[];
    readonly ema21: readonly DeltaValue[];
    readonly ema50: readonly DeltaValue[];
    readonly rma14: readonly DeltaValue[];
    readonly trueRange: readonly DeltaValue[];
    readonly atr14: readonly DeltaValue[];
    readonly atr7: readonly DeltaValue[];
    readonly rsi14: readonly DeltaValue[];
    readonly rsi4: readonly DeltaValue[];
    readonly rsi7: readonly DeltaValue[];
    readonly adx14: { readonly plusDi: readonly DeltaValue[]; readonly minusDi: readonly DeltaValue[]; readonly adx: readonly DeltaValue[] };
    readonly adx7: { readonly plusDi: readonly DeltaValue[]; readonly minusDi: readonly DeltaValue[]; readonly adx: readonly DeltaValue[] };
    readonly supertrend10_3: { readonly supertrend: readonly DeltaValue[]; readonly stDirection: readonly (1 | -1 | null)[]; readonly stUpper: readonly DeltaValue[]; readonly stLower: readonly DeltaValue[] };
    readonly supertrend7_25: { readonly supertrend: readonly DeltaValue[]; readonly stDirection: readonly (1 | -1 | null)[]; readonly stUpper: readonly DeltaValue[]; readonly stLower: readonly DeltaValue[] };
    readonly bb20_2: { readonly bbMid: readonly DeltaValue[]; readonly bbUpper: readonly DeltaValue[]; readonly bbLower: readonly DeltaValue[]; readonly bbBandwidth: readonly DeltaValue[] };
    readonly bb10_15: { readonly bbMid: readonly DeltaValue[]; readonly bbUpper: readonly DeltaValue[]; readonly bbLower: readonly DeltaValue[]; readonly bbBandwidth: readonly DeltaValue[] };
    readonly kc20_14_15: { readonly kcMid: readonly DeltaValue[]; readonly kcUpper: readonly DeltaValue[]; readonly kcLower: readonly DeltaValue[] };
    readonly kc15_10_2: { readonly kcMid: readonly DeltaValue[]; readonly kcUpper: readonly DeltaValue[]; readonly kcLower: readonly DeltaValue[] };
    readonly macd12_26_9: { readonly macd: readonly DeltaValue[]; readonly macdSignal: readonly DeltaValue[]; readonly macdHist: readonly DeltaValue[] };
    readonly macd8_21_5: { readonly macd: readonly DeltaValue[]; readonly macdSignal: readonly DeltaValue[]; readonly macdHist: readonly DeltaValue[] };
    readonly donchian20: { readonly dcHigh: readonly DeltaValue[]; readonly dcLow: readonly DeltaValue[] };
    readonly donchian10: { readonly dcHigh: readonly DeltaValue[]; readonly dcLow: readonly DeltaValue[] };
    readonly utcVwap: readonly DeltaValue[];
    readonly rolling24hVwapMin4: readonly DeltaValue[];
    readonly obv20: { readonly obv: readonly number[]; readonly obvEma: readonly DeltaValue[] };
    readonly obv10: { readonly obv: readonly number[]; readonly obvEma: readonly DeltaValue[] };
    readonly rvol20: readonly DeltaValue[];
    readonly rvol5: readonly DeltaValue[];
    readonly costGateDefault: { readonly rawAtrRatio: readonly DeltaValue[]; readonly rtCostFrac: readonly number[]; readonly allow: readonly boolean[] };
    readonly costGateAlt: { readonly rawAtrRatio: readonly DeltaValue[]; readonly rtCostFrac: readonly number[]; readonly allow: readonly boolean[] };
    readonly rolling: {
      readonly bbwQ60Min50: readonly DeltaValue[];
      readonly bbwQ65Min25: readonly DeltaValue[];
      readonly bbwQ25_100: readonly DeltaValue[];
      readonly bbwShiftMin4_min1: readonly DeltaValue[];
      readonly bbwShiftMin15_min3: readonly DeltaValue[];
      readonly volMean3_min2: readonly DeltaValue[];
      readonly highRollingStd20: readonly DeltaValue[];
      readonly squeezeRecent6: readonly boolean[];
      readonly bodyRatio: readonly DeltaValue[];
      readonly upperWickRatio: readonly DeltaValue[];
      readonly lowerWickRatio: readonly DeltaValue[];
    };
  };
}

interface CoreFixtureFile {
  readonly provenance: {
    readonly deltaCommit: string;
    readonly strategiesPySha256: string;
    readonly pythonVersion: string;
    readonly pandasVersion: string;
    readonly numpyVersion: string;
    readonly fixtureSchemaVersion: string;
    readonly inputSha256: string;
    readonly outputSha256: string;
  };
  readonly scenarios: readonly CoreScenario[];
}

interface MacroFixtureFile {
  readonly provenance: CoreFixtureFile['provenance'];
  readonly bars4h: readonly DeltaCandle[];
  readonly bars1h: readonly DeltaCandle[];
  readonly oneHOutputs: {
    readonly regAgg: {
      readonly close4h: readonly DeltaValue[];
      readonly ema50_4h: readonly DeltaValue[];
      readonly ema100_4h: readonly DeltaValue[];
      readonly ema200_4h: readonly DeltaValue[];
      readonly allowLong200: readonly boolean[];
      readonly allowShort200: readonly boolean[];
      readonly allowLong100: readonly boolean[];
      readonly allowShort100: readonly boolean[];
    };
    readonly regCustom50: {
      readonly ema100_4h: readonly DeltaValue[];
      readonly allowLong100: readonly boolean[];
      readonly allowShort100: readonly boolean[];
    };
    readonly trendFilter: {
      readonly close4h: readonly DeltaValue[];
      readonly ema50_4h: readonly DeltaValue[];
      readonly ema200_4h: readonly DeltaValue[];
      readonly allowLong: readonly boolean[];
      readonly allowShort: readonly boolean[];
    };
  };
  readonly tfCases: readonly {
    readonly tfMinutes: number;
    readonly tfLabel: string;
    readonly candles: readonly DeltaCandle[];
    readonly trendFilter4h: {
      readonly close4h: readonly DeltaValue[];
      readonly ema50_4h: readonly DeltaValue[];
      readonly ema200_4h: readonly DeltaValue[];
      readonly allowLong: readonly boolean[];
      readonly allowShort: readonly boolean[];
    };
    readonly closed4hRegime: {
      readonly close4h: readonly DeltaValue[];
      readonly ema50_4h: readonly DeltaValue[];
      readonly ema100_4h: readonly DeltaValue[];
      readonly ema200_4h: readonly DeltaValue[];
      readonly allowLong200: readonly boolean[];
      readonly allowShort200: readonly boolean[];
      readonly allowLong100: readonly boolean[];
      readonly allowShort100: readonly boolean[];
    };
  }[];
}

const FIXTURE_DIR = join(process.cwd(), 'tests', 'fixtures', 'delta-indicators');
const coreFixture = JSON.parse(readFileSync(join(FIXTURE_DIR, 'core-scenarios.json'), 'utf8')) as CoreFixtureFile;
const macroFixture = JSON.parse(readFileSync(join(FIXTURE_DIR, 'macro-alignment.json'), 'utf8')) as MacroFixtureFile;

function assertSeriesParity(
  label: string,
  actual: readonly DeltaValue[],
  expected: readonly DeltaValue[],
  absTol = 1e-10,
  relTol = 1e-10,
): { maxAbs: number; maxRel: number } {
  expect(actual.length, `${label}: length`).toBe(expected.length);
  let maxAbs = 0;
  let maxRel = 0;
  for (let i = 0; i < expected.length; i++) {
    const a = actual[i];
    const e = expected[i];
    if (e === null || e === undefined) {
      expect(a, `${label}[${i}] expected null`).toBeNull();
      continue;
    }
    expect(typeof a === 'number' && Number.isFinite(a), `${label}[${i}] expected finite number`).toBe(true);
    const err = Math.abs((a as number) - e);
    const rel = e === 0 ? err : err / Math.abs(e);
    if (err > maxAbs) maxAbs = err;
    if (rel > maxRel) maxRel = rel;
    const limit = absTol + relTol * Math.abs(e);
    expect(err, `${label}[${i}] err=${err} limit=${limit} (actual=${a}, ref=${e})`).toBeLessThanOrEqual(limit);
  }
  return { maxAbs, maxRel };
}

describe('Delta Indicator Mathematical Parity (Python 956adbc reference)', () => {
  it('verifies pinned Python reference fixture provenance', () => {
    expect(coreFixture.provenance.deltaCommit).toBe('956adbc6c7e6ca313d00678e89bf6436312e6d65');
    expect(coreFixture.provenance.strategiesPySha256).toBe('98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775');
    expect(coreFixture.provenance.fixtureSchemaVersion).toBe('DELTA_INDICATOR_PARITY_V1');
    expect(macroFixture.provenance.deltaCommit).toBe('956adbc6c7e6ca313d00678e89bf6436312e6d65');
    expect(coreFixture.scenarios.length).toBeGreaterThanOrEqual(10);
  });

  it.each(coreFixture.scenarios.map((s) => [s.name, s] as const))(
    'matches Python strategies.py bar-for-bar on scenario: %s',
    (name, scenario) => {
      const candles = scenario.candles;
      const closes = candles.map((c) => c.close);
      const volumes = candles.map((c) => c.volume);
      const out = scenario.outputs;

      assertSeriesParity(`${name}.sma20`, deltaSma(closes, 20), out.sma20);
      assertSeriesParity(`${name}.ema9`, deltaEma(closes, 9), out.ema9);
      assertSeriesParity(`${name}.ema21`, deltaEma(closes, 21), out.ema21);
      assertSeriesParity(`${name}.ema50`, deltaEma(closes, 50), out.ema50);
      assertSeriesParity(`${name}.rma14`, deltaRma(closes, 14), out.rma14);
      assertSeriesParity(`${name}.trueRange`, deltaTrueRange(candles), out.trueRange);
      assertSeriesParity(`${name}.atr14`, deltaAtr(candles, 14), out.atr14);
      assertSeriesParity(`${name}.atr7`, deltaAtr(candles, 7), out.atr7);

      assertSeriesParity(`${name}.rsi14`, deltaRsi(closes, 14), out.rsi14);
      assertSeriesParity(`${name}.rsi4`, deltaRsi(closes, 4), out.rsi4);
      assertSeriesParity(`${name}.rsi7`, deltaRsi(closes, 7), out.rsi7);

      const adx14 = deltaAdx(candles, 14);
      assertSeriesParity(`${name}.adx14.plusDi`, adx14.plusDi, out.adx14.plusDi);
      assertSeriesParity(`${name}.adx14.minusDi`, adx14.minusDi, out.adx14.minusDi);
      assertSeriesParity(`${name}.adx14.adx`, adx14.adx, out.adx14.adx);
      const adx7 = deltaAdx(candles, 7);
      assertSeriesParity(`${name}.adx7.plusDi`, adx7.plusDi, out.adx7.plusDi);
      assertSeriesParity(`${name}.adx7.minusDi`, adx7.minusDi, out.adx7.minusDi);
      assertSeriesParity(`${name}.adx7.adx`, adx7.adx, out.adx7.adx);

      const st10 = deltaSupertrend(candles, 10, 3.0);
      expect(st10.stDirection).toEqual(out.supertrend10_3.stDirection);
      assertSeriesParity(`${name}.st10.supertrend`, st10.supertrend, out.supertrend10_3.supertrend);
      assertSeriesParity(`${name}.st10.upper`, st10.stUpper, out.supertrend10_3.stUpper);
      assertSeriesParity(`${name}.st10.lower`, st10.stLower, out.supertrend10_3.stLower);
      const st7 = deltaSupertrend(candles, 7, 2.5);
      expect(st7.stDirection).toEqual(out.supertrend7_25.stDirection);
      assertSeriesParity(`${name}.st7.supertrend`, st7.supertrend, out.supertrend7_25.supertrend);

      const bb20 = deltaBollingerBands(closes, 20, 2.0);
      assertSeriesParity(`${name}.bb20.mid`, bb20.bbMid, out.bb20_2.bbMid);
      assertSeriesParity(`${name}.bb20.upper`, bb20.bbUpper, out.bb20_2.bbUpper);
      assertSeriesParity(`${name}.bb20.lower`, bb20.bbLower, out.bb20_2.bbLower);
      assertSeriesParity(`${name}.bb20.bw`, bb20.bbBandwidth, out.bb20_2.bbBandwidth);
      const bb10 = deltaBollingerBands(closes, 10, 1.5);
      assertSeriesParity(`${name}.bb10.mid`, bb10.bbMid, out.bb10_15.bbMid);
      assertSeriesParity(`${name}.bb10.upper`, bb10.bbUpper, out.bb10_15.bbUpper);
      assertSeriesParity(`${name}.bb10.lower`, bb10.bbLower, out.bb10_15.bbLower);
      assertSeriesParity(`${name}.bb10.bw`, bb10.bbBandwidth, out.bb10_15.bbBandwidth);

      const kc20 = deltaKeltnerChannels(candles, 20, 14, 1.5);
      assertSeriesParity(`${name}.kc20.mid`, kc20.kcMid, out.kc20_14_15.kcMid);
      assertSeriesParity(`${name}.kc20.upper`, kc20.kcUpper, out.kc20_14_15.kcUpper);
      assertSeriesParity(`${name}.kc20.lower`, kc20.kcLower, out.kc20_14_15.kcLower);
      const kc15 = deltaKeltnerChannels(candles, 15, 10, 2.0);
      assertSeriesParity(`${name}.kc15.mid`, kc15.kcMid, out.kc15_10_2.kcMid);
      assertSeriesParity(`${name}.kc15.upper`, kc15.kcUpper, out.kc15_10_2.kcUpper);
      assertSeriesParity(`${name}.kc15.lower`, kc15.kcLower, out.kc15_10_2.kcLower);

      const m12 = deltaMacd(closes, 12, 26, 9);
      assertSeriesParity(`${name}.macd12.line`, m12.macd, out.macd12_26_9.macd);
      assertSeriesParity(`${name}.macd12.sig`, m12.macdSignal, out.macd12_26_9.macdSignal);
      assertSeriesParity(`${name}.macd12.hist`, m12.macdHist, out.macd12_26_9.macdHist);
      const m8 = deltaMacd(closes, 8, 21, 5);
      assertSeriesParity(`${name}.macd8.line`, m8.macd, out.macd8_21_5.macd);
      assertSeriesParity(`${name}.macd8.sig`, m8.macdSignal, out.macd8_21_5.macdSignal);
      assertSeriesParity(`${name}.macd8.hist`, m8.macdHist, out.macd8_21_5.macdHist);

      const dc20 = deltaDonchian(candles, 20);
      assertSeriesParity(`${name}.dc20.high`, dc20.dcHigh, out.donchian20.dcHigh);
      assertSeriesParity(`${name}.dc20.low`, dc20.dcLow, out.donchian20.dcLow);
      const dc10 = deltaDonchian(candles, 10);
      assertSeriesParity(`${name}.dc10.high`, dc10.dcHigh, out.donchian10.dcHigh);
      assertSeriesParity(`${name}.dc10.low`, dc10.dcLow, out.donchian10.dcLow);

      assertSeriesParity(`${name}.utcVwap`, deltaUtcDayVwap(candles), out.utcVwap);
      assertSeriesParity(`${name}.rolling24hVwap`, deltaRolling24hVwap(candles, scenario.tfMinutes, 4), out.rolling24hVwapMin4);

      const obv20 = deltaObv(candles, 20);
      assertSeriesParity(`${name}.obv20.obv`, obv20.obv, out.obv20.obv);
      assertSeriesParity(`${name}.obv20.obvEma`, obv20.obvEma, out.obv20.obvEma);
      const obv10 = deltaObv(candles, 10);
      assertSeriesParity(`${name}.obv10.obv`, obv10.obv, out.obv10.obv);
      assertSeriesParity(`${name}.obv10.obvEma`, obv10.obvEma, out.obv10.obvEma);

      assertSeriesParity(`${name}.rvol20`, deltaRvol(candles, 20), out.rvol20);
      assertSeriesParity(`${name}.rvol5`, deltaRvol(candles, 5), out.rvol5);

      const cgDef = deltaCostGate(candles, { takerFee: 0.0005, gstRate: 0.18, slippageBps: 2.0, multiplier: 2.0, atrPeriod: 14 });
      assertSeriesParity(`${name}.cgDef.ratio`, cgDef.map((x) => x.rawAtrRatio), out.costGateDefault.rawAtrRatio);
      expect(cgDef.map((x) => x.allow)).toEqual(out.costGateDefault.allow);

      const cgAlt = deltaCostGate(candles, { takerFee: 0.0002, gstRate: 0.0, slippageBps: 5.0, multiplier: 1.5, atrPeriod: 10 });
      assertSeriesParity(`${name}.cgAlt.ratio`, cgAlt.map((x) => x.rawAtrRatio), out.costGateAlt.rawAtrRatio);
      expect(cgAlt.map((x) => x.allow)).toEqual(out.costGateAlt.allow);

      // Rolling stats & inline computations
      const bbw = bb20.bbBandwidth;
      assertSeriesParity(`${name}.bbwQ60Min50`, deltaRollingQuantile(bbw, 50, 0.6, 50), out.rolling.bbwQ60Min50);
      assertSeriesParity(`${name}.bbwQ65Min25`, deltaRollingQuantile(bbw, 50, 0.65, 25), out.rolling.bbwQ65Min25);
      assertSeriesParity(`${name}.bbwQ25_100`, deltaRollingQuantile(bbw, 100, 0.25, 100), out.rolling.bbwQ25_100);
      assertSeriesParity(`${name}.bbwShiftMin4_min1`, deltaRollingMin(deltaShift(bbw, 1), 4, 1), out.rolling.bbwShiftMin4_min1);
      assertSeriesParity(`${name}.bbwShiftMin15_min3`, deltaRollingMin(deltaShift(bbw, 1), 15, 3), out.rolling.bbwShiftMin15_min3);
      assertSeriesParity(`${name}.volMean3_min2`, deltaRollingMean(deltaShift(volumes, 1), 3, 2), out.rolling.volMean3_min2);
      assertSeriesParity(`${name}.highRollingStd20`, deltaRollingStdPop(closes, 20, 20), out.rolling.highRollingStd20);

      const squeezeOn = bb20.bbUpper.map((bu, i) => {
        const bl = bb20.bbLower[i] ?? null;
        const ku = kc20.kcUpper[i] ?? null;
        const kl = kc20.kcLower[i] ?? null;
        return bu !== null && bl !== null && ku !== null && kl !== null && bu < ku && bl > kl;
      });
      expect(deltaRollingAnyTrue(deltaShift(squeezeOn, 1), 6, 6)).toEqual(out.rolling.squeezeRecent6);
      assertSeriesParity(`${name}.bodyRatio`, candles.map(deltaCandleBodyRatio), out.rolling.bodyRatio);
      assertSeriesParity(`${name}.upperWickRatio`, candles.map(deltaUpperWickRatio), out.rolling.upperWickRatio);
      assertSeriesParity(`${name}.lowerWickRatio`, candles.map(deltaLowerWickRatio), out.rolling.lowerWickRatio);
    },
  );

  it('verifies warmup exact indices, constant-price RSI=50 / ADX=null, EWM gap propagation, zero-range null ratios, and disabled cost gates', () => {
    const constant = coreFixture.scenarios.find((s) => s.name === 'constant_price')!;
    expect(deltaRsi(constant.candles.map((c) => c.close), 14).slice(0, 14).every((v) => v === null)).toBe(true);
    expect(deltaRsi(constant.candles.map((c) => c.close), 14)[14]).toBe(50);
    // ADX leaves DI/DX/ADX unavailable when ATR === 0
    expect(deltaAdx(constant.candles, 14).adx.every((v) => v === null)).toBe(true);

    const monoUp = coreFixture.scenarios.find((s) => s.name === 'monotonic_up')!;
    expect(deltaRsi(monoUp.candles.map((c) => c.close), 14)[14]).toBe(100);
    expect(deltaSupertrend(monoUp.candles, 10, 3).stDirection.slice(0, 10).every((v) => v === null)).toBe(true);
    expect(deltaSupertrend(monoUp.candles, 10, 3).stDirection[10]).toBe(1);

    const monoDown = coreFixture.scenarios.find((s) => s.name === 'monotonic_down')!;
    expect(deltaRsi(monoDown.candles.map((c) => c.close), 14)[14]).toBe(0);

    // Zero-range bar must return null ratios so undefined divisions never turn into true conditions
    const zeroRangeBar: DeltaCandle = { openTimeMs: 0, closeTimeMs: 60_000, open: 100, high: 100, low: 100, close: 100, volume: 10 };
    expect(deltaCandleBodyRatio(zeroRangeBar)).toBeNull();
    expect(deltaUpperWickRatio(zeroRangeBar)).toBeNull();
    expect(deltaLowerWickRatio(zeroRangeBar)).toBeNull();
    expect(deltaRollingMax([1, 5, 3, 2, 8], 3)).toEqual([null, null, 5, 5, 8]);

    // EWM internal null decay parity: default Pandas 3.0.6 pinned vs explicit MATHEMATICAL_NORMALIZED
    const fvGapPinned = deltaFirstValueEwm([null, 10, 20, 30, null, 50, 60], 3, 1);
    expect(fvGapPinned.slice(0, 5)).toEqual([null, 10, 15, 22.5, 22.5]);
    expect(fvGapPinned[5]).toBeCloseTo(43.125, 12);
    expect(fvGapPinned[6]).toBeCloseTo(51.5625, 12);
    expect(deltaSeededEwm([1, 1, null, 3], 2, 0.5)).toEqual([null, 1, 1, 2.5]);

    const fvGapNorm = deltaFirstValueEwm([null, 10, 20, 30, null, 50, 60], 3, 1, { ewmGapPolicy: 'MATHEMATICAL_NORMALIZED' });
    expect(fvGapNorm.slice(0, 5)).toEqual([null, 10, 15, 22.5, 22.5]);
    expect(fvGapNorm[5]).toBeCloseTo(40.833333333333336, 12);
    expect(fvGapNorm[6]).toBeCloseTo(50.41666666666667, 12);
    expect(deltaSeededEwm([1, 1, null, 3], 2, 0.5, { ewmGapPolicy: 'MATHEMATICAL_NORMALIZED' })).toEqual([null, 1, 1, 2.3333333333333335]);
    // Leading nulls + _seeded_ewm
    const seeded = deltaSeededEwm([null, 10, 20, 30, 40], 3, 0.5);
    expect(seeded.slice(0, 3)).toEqual([null, null, null]);
    expect(seeded[3]).toBeCloseTo(20, 12);
    expect(seeded[4]).toBeCloseTo(30, 12);

    // Inline cost gate explicit zero/false disable and exact equality threshold
    expect(deltaInlineCostGate(monoUp.candles, { rtCost: 0.002, multiplier: 0 }).every(Boolean)).toBe(true);
    expect(deltaInlineCostGate(monoUp.candles, { rtCost: 0.002, multiplier: 2, enabled: false }).every(Boolean)).toBe(true);
    const atr14 = deltaAtr(monoUp.candles, 14);
    const idx = 20;
    const exactRt = atr14[idx]! / monoUp.candles[idx]!.close;
    expect(deltaInlineCostGate(monoUp.candles, { rtCost: exactRt, multiplier: 1.0 })[idx]).toBe(true);
    expect(deltaInlineCostGate(monoUp.candles, { rtCost: exactRt * 1.000001, multiplier: 1.0 })[idx]).toBe(false);
  });
});

describe('Higher-Timeframe 4h Causal Alignment & All 9 Timeframes', () => {
  it('matches Python _closed_4h_regime and trend_filter_4h across 1h aggregation (with trailing incomplete 4h bucket) and all 9 timeframes', () => {
    const regAgg = deltaClosed4hRegime(macroFixture.bars1h, { htfMinutes: 60, emaCustom: 100 });
    assertSeriesParity('1h.agg.close4h', regAgg.map((r) => r.close4h), macroFixture.oneHOutputs.regAgg.close4h);
    assertSeriesParity('1h.agg.ema50', regAgg.map((r) => r.ema50_4h), macroFixture.oneHOutputs.regAgg.ema50_4h);
    assertSeriesParity('1h.agg.ema100', regAgg.map((r) => r.ema100_4h), macroFixture.oneHOutputs.regAgg.ema100_4h);
    assertSeriesParity('1h.agg.ema200', regAgg.map((r) => r.ema200_4h), macroFixture.oneHOutputs.regAgg.ema200_4h);
    expect(regAgg.map((r) => r.allowLong200)).toEqual(macroFixture.oneHOutputs.regAgg.allowLong200);
    expect(regAgg.map((r) => r.allowShort200)).toEqual(macroFixture.oneHOutputs.regAgg.allowShort200);
    expect(regAgg.map((r) => r.allowLong100)).toEqual(macroFixture.oneHOutputs.regAgg.allowLong100);
    expect(regAgg.map((r) => r.allowShort100)).toEqual(macroFixture.oneHOutputs.regAgg.allowShort100);

    const regCustom50 = deltaClosed4hRegime(macroFixture.bars1h, {
      htfMinutes: 60,
      emaCustom: 50,
      bars4h: macroFixture.bars4h,
    });
    assertSeriesParity('1h.custom50.ema100', regCustom50.map((r) => r.ema100_4h), macroFixture.oneHOutputs.regCustom50.ema100_4h);
    expect(regCustom50.map((r) => r.allowLong100)).toEqual(macroFixture.oneHOutputs.regCustom50.allowLong100);
    expect(regCustom50.map((r) => r.allowShort100)).toEqual(macroFixture.oneHOutputs.regCustom50.allowShort100);

    const tf4h = deltaTrendFilter4h(macroFixture.bars1h, macroFixture.bars4h, 60);
    expect(tf4h.map((r) => r.allowLong)).toEqual(macroFixture.oneHOutputs.trendFilter.allowLong);
    expect(tf4h.map((r) => r.allowShort)).toEqual(macroFixture.oneHOutputs.trendFilter.allowShort);

    for (const tc of macroFixture.tfCases) {
      const tf = deltaTrendFilter4h(tc.candles, macroFixture.bars4h, tc.tfMinutes);
      expect(tf.map((x) => x.allowLong), `${tc.tfLabel} trendFilter allowLong`).toEqual(tc.trendFilter4h.allowLong);
      expect(tf.map((x) => x.allowShort), `${tc.tfLabel} trendFilter allowShort`).toEqual(tc.trendFilter4h.allowShort);
      assertSeriesParity(`${tc.tfLabel}.tf.close4h`, tf.map((x) => x.close4h), tc.trendFilter4h.close4h);

      const cr = deltaClosed4hRegime(tc.candles, { htfMinutes: tc.tfMinutes, emaCustom: 100, bars4h: macroFixture.bars4h });
      expect(cr.map((x) => x.allowLong200), `${tc.tfLabel} allowLong200`).toEqual(tc.closed4hRegime.allowLong200);
      expect(cr.map((x) => x.allowShort200), `${tc.tfLabel} allowShort200`).toEqual(tc.closed4hRegime.allowShort200);
      expect(cr.map((x) => x.allowLong100), `${tc.tfLabel} allowLong100`).toEqual(tc.closed4hRegime.allowLong100);
      expect(cr.map((x) => x.allowShort100), `${tc.tfLabel} allowShort100`).toEqual(tc.closed4hRegime.allowShort100);
    }
  });

  it('enforces strict -1ms / exact / +1ms 4h availability boundaries, drops incomplete 4h bars, refuses fabricating 4h from 45m, and respects missing warmup', () => {
    const avail = macroFixture.bars4h[205]!.closeTimeMs;
    expect(resolveClosed4hAvailabilityIndex(avail - 1, macroFixture.bars4h)).toBe(204);
    expect(resolveClosed4hAvailabilityIndex(avail, macroFixture.bars4h)).toBe(205);
    expect(resolveClosed4hAvailabilityIndex(avail + 1, macroFixture.bars4h)).toBe(205);

    // Valid aligned 15m strategy candles stepping across the 4h boundary
    const alignedBefore: DeltaCandle = { openTimeMs: avail - 15 * 60_000, closeTimeMs: avail, open: 40000, high: 40100, low: 39900, close: 40050, volume: 10 };
    const alignedPrev: DeltaCandle = { openTimeMs: avail - 30 * 60_000, closeTimeMs: avail - 15 * 60_000, open: 40000, high: 40100, low: 39900, close: 40050, volume: 10 };
    const bPrev = deltaTrendFilter4h([alignedPrev], macroFixture.bars4h, 15)[0]!;
    const bExact = deltaTrendFilter4h([alignedBefore], macroFixture.bars4h, 15)[0]!;
    expect(bPrev.src4hOpenTimeMs).toBe(macroFixture.bars4h[204]!.openTimeMs);
    expect(bExact.src4hOpenTimeMs).toBe(macroFixture.bars4h[205]!.openTimeMs);

    // 45m without explicit bars4h MUST throw instead of fabricating 4h bars
    const case45 = macroFixture.tfCases.find((t) => t.tfMinutes === 45)!;
    expect(() => deltaClosed4hRegime(case45.candles, { htfMinutes: 45 })).toThrow(
      'true closed 4h candles from the 1m source are required for this timeframe',
    );
    expect(() => deltaAggregateClosed4h(case45.candles, 45)).toThrow(
      'true closed 4h candles from the 1m source are required for this timeframe',
    );

    // Incomplete trailing 4h bucket (last 2 x 1h bars in macroFixture.bars1h) is excluded cleanly
    const aggregated4h = deltaAggregateClosed4h(macroFixture.bars1h, 60);
    expect(aggregated4h).toHaveLength(macroFixture.bars4h.length);

    // Insufficient 4h EMA warmup (<200 4h bars) & missing macro history yield false
    const shortReg = deltaClosed4hRegime(macroFixture.bars1h.slice(0, 40), { htfMinutes: 60, bars4h: macroFixture.bars4h.slice(0, 50) });
    expect(shortReg.every((r) => !r.allowLong200 && !r.allowShort200)).toBe(true);
    const emptyMacro = deltaTrendFilter4h(macroFixture.bars1h.slice(0, 10), [], 60);
    expect(emptyMacro.every((r) => !r.allowLong && !r.allowShort && r.close4h === null)).toBe(true);
  });
});

describe('No-Lookahead Invariance (Prefix Replay & Future Perturbation)', () => {
  it('guarantees exact prefix invariance and immunity to future-candle perturbation across every indicator', () => {
    const scenario = coreFixture.scenarios.find((s) => s.name === 'mixed_volatility_utc_midnight')!;
    const full = scenario.candles;
    const fullCloses = full.map((c) => c.close);

    const fullEma = deltaEma(fullCloses, 21);
    const fullAtr = deltaAtr(full, 14);
    const fullSt = deltaSupertrend(full, 10, 3);
    const fullBb = deltaBollingerBands(fullCloses, 20, 2);
    const fullKc = deltaKeltnerChannels(full, 20, 14, 1.5);
    const fullRsi = deltaRsi(fullCloses, 14);
    const fullAdx = deltaAdx(full, 14);
    const fullMacd = deltaMacd(fullCloses, 12, 26, 9);
    const fullDc = deltaDonchian(full, 20);
    const fullRvol = deltaRvol(full, 20);
    const fullVwap = deltaUtcDayVwap(full);
    const fullRollVwap = deltaRolling24hVwap(full, scenario.tfMinutes, 4);
    const fullObv = deltaObv(full, 20);
    const fullQ = deltaRollingQuantile(fullBb.bbBandwidth, 50, 0.6, 50);
    const fullStd = deltaRollingStdPop(fullCloses, 20, 20);
    const fullSum = deltaRollingSum(fullCloses, 15, 4);
    const fullAll = deltaRollingAllTrue(fullCloses.map((c) => c > 1000), 5, 5);

    for (const cutoff of [15, 40, 80, 140]) {
      const prefix = full.slice(0, cutoff);
      const pCloses = prefix.map((c) => c.close);

      expect(deltaEma(pCloses, 21)).toEqual(fullEma.slice(0, cutoff));
      expect(deltaAtr(prefix, 14)).toEqual(fullAtr.slice(0, cutoff));
      expect(deltaSupertrend(prefix, 10, 3)).toEqual({
        supertrend: fullSt.supertrend.slice(0, cutoff),
        stDirection: fullSt.stDirection.slice(0, cutoff),
        stUpper: fullSt.stUpper.slice(0, cutoff),
        stLower: fullSt.stLower.slice(0, cutoff),
      });
      const pBb = deltaBollingerBands(pCloses, 20, 2);
      expect(pBb).toEqual({
        bbMid: fullBb.bbMid.slice(0, cutoff),
        bbUpper: fullBb.bbUpper.slice(0, cutoff),
        bbLower: fullBb.bbLower.slice(0, cutoff),
        bbBandwidth: fullBb.bbBandwidth.slice(0, cutoff),
      });
      expect(deltaKeltnerChannels(prefix, 20, 14, 1.5)).toEqual({
        kcMid: fullKc.kcMid.slice(0, cutoff),
        kcUpper: fullKc.kcUpper.slice(0, cutoff),
        kcLower: fullKc.kcLower.slice(0, cutoff),
      });
      expect(deltaRsi(pCloses, 14)).toEqual(fullRsi.slice(0, cutoff));
      expect(deltaAdx(prefix, 14)).toEqual({
        plusDi: fullAdx.plusDi.slice(0, cutoff),
        minusDi: fullAdx.minusDi.slice(0, cutoff),
        adx: fullAdx.adx.slice(0, cutoff),
      });
      expect(deltaMacd(pCloses, 12, 26, 9)).toEqual({
        macd: fullMacd.macd.slice(0, cutoff),
        macdSignal: fullMacd.macdSignal.slice(0, cutoff),
        macdHist: fullMacd.macdHist.slice(0, cutoff),
      });
      expect(deltaDonchian(prefix, 20)).toEqual({
        dcHigh: fullDc.dcHigh.slice(0, cutoff),
        dcLow: fullDc.dcLow.slice(0, cutoff),
      });
      expect(deltaRvol(prefix, 20)).toEqual(fullRvol.slice(0, cutoff));
      expect(deltaUtcDayVwap(prefix)).toEqual(fullVwap.slice(0, cutoff));
      expect(deltaRolling24hVwap(prefix, scenario.tfMinutes, 4)).toEqual(fullRollVwap.slice(0, cutoff));
      expect(deltaObv(prefix, 20)).toEqual({
        obv: fullObv.obv.slice(0, cutoff),
        obvEma: fullObv.obvEma.slice(0, cutoff),
      });
      expect(deltaRollingQuantile(pBb.bbBandwidth, 50, 0.6, 50)).toEqual(fullQ.slice(0, cutoff));
      expect(deltaRollingStdPop(pCloses, 20, 20)).toEqual(fullStd.slice(0, cutoff));
      expect(deltaRollingSum(pCloses, 15, 4)).toEqual(fullSum.slice(0, cutoff));
      expect(deltaRollingAllTrue(pCloses.map((c) => c > 1000), 5, 5)).toEqual(fullAll.slice(0, cutoff));
    }

    // Future-candle perturbation test (mutating candles >= 100 must NOT alter outputs for indices < 100)
    const boundary = 100;
    const perturbed: DeltaCandle[] = full.map((c, idx) =>
      idx < boundary
        ? c
        : {
            ...c,
            open: c.open * 10,
            high: c.high * 20,
            low: Math.max(0.01, c.low * 0.1),
            close: c.close * 15,
            volume: 0,
          },
    );
    expect(deltaSupertrend(perturbed, 10, 3).supertrend.slice(0, boundary)).toEqual(fullSt.supertrend.slice(0, boundary));
    expect(deltaAdx(perturbed, 14).adx.slice(0, boundary)).toEqual(fullAdx.adx.slice(0, boundary));
    expect(deltaDonchian(perturbed, 20).dcHigh.slice(0, boundary)).toEqual(fullDc.dcHigh.slice(0, boundary));
    expect(deltaObv(perturbed, 20).obvEma.slice(0, boundary)).toEqual(fullObv.obvEma.slice(0, boundary));

    // Donchian current-bar spike exclusion
    const spikedLast = [...full.slice(0, 60)];
    const last = spikedLast[59]!;
    spikedLast[59] = { ...last, high: last.high * 50, low: last.low * 0.01 };
    expect(deltaDonchian(spikedLast, 20).dcHigh[59]).toBe(fullDc.dcHigh[59]);
    expect(deltaDonchian(spikedLast, 20).dcLow[59]).toBe(fullDc.dcLow[59]);

    // Macro 4h prefix invariance
    const fullMacro = deltaClosed4hRegime(macroFixture.bars1h, { htfMinutes: 60 });
    const halfMacro = deltaClosed4hRegime(macroFixture.bars1h.slice(0, 820), { htfMinutes: 60 });
    expect(halfMacro).toEqual(fullMacro.slice(0, 820));

    // Shifted negative offset prohibited
    expect(() => deltaShift(fullCloses, -1)).toThrow(/LOOKAHEAD_SHIFT_FORBIDDEN/);
  });
});
