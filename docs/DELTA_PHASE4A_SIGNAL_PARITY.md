# Phase 4A Delta Seven Custom Strategies Signal Parity & Semantics

> **Date**: 2026-11-25  
> **Target Repository**: `C:\TSA\coindcx-quant-bot-clean` (`feature/m2-w1-limiter-scheduler` @ `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9`)  
> **Reference Repository**: `C:\TSA\delta-futures-bot` (`main` @ `956adbc6c7e6ca313d00678e89bf6436312e6d65`, `strategies.py` SHA-256 `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`)  
> **Pinned Python Oracle**: Python `3.12.10` · Pandas `3.0.6` · NumPy `2.5.4` · EWM Policy: `PANDAS_3_0_PINNED`  
> **Runtime Status**: All `7` new rules remain strictly offline-only (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`, `dashboard/backtest/paperIntegrationAvailable: false`). Original CoinDCX `supertrend@1.0.0`, `PHASE10_STRATEGY_DEFINITIONS`, and `RESEARCH_STRATEGY_DEFINITIONS` are completely unchanged.

---

## 1. Authorized Strategies & Exact Source Specifications

| Catalog ID (`id@version`) | Python `rule_type` & Lines | TS Implementation | Key Indicator Dependencies | Complexity (Batch / Streaming Per Bar) |
|---|---|---|---|---|
| `ema_cross` (`1.0.0`) | `ema_cross` (`strategies.py:L1003-L1026`) | [ema-cross.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/ema-cross.ts) | `EMA(fast_ema, slow_ema, trend_ema if > 0)`, `RSI(rsi_period)` | `O(N)` / `O(1)` |
| `delta_supertrend` (`1.0.0`) | `supertrend` (`strategies.py:L1028-L1052`) | [delta-supertrend.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/delta-supertrend.ts) | `DeltaSuperTrend(atr_period, atr_mult)` (`TR[0]=null`, `+1` init), `EMA(21)`, `EMA(ema_filter)`, `RSI(rsi_period)`, `ADX(14)` | `O(N)` / `O(1)` |
| `rsi_reversal` (`1.0.0`) | `rsi_reversal` (`strategies.py:L1054-L1069`) | [rsi-reversal.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/rsi-reversal.ts) | `RSI(rsi_period)`, `EMA(ema_filter)` | `O(N)` / `O(1)` |
| `bollinger_breakout` (`1.0.0`) | `bollinger_breakout` (`strategies.py:L1071-L1088`) | [bollinger-breakout.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bollinger-breakout.ts) | `Bollinger(bb_period, bb_std)` (`ddof=0`), `RollingQuantile(50, 0.6, min_periods=50)` shifted `1`, `EMA(ema_filter)`, `SMA(vol, 20)` | `O(N*50)` batch / `O(50)` streaming (fixed `W=50` quantile) |
| `macd_cross` (`1.0.0`) | `macd_cross` (`strategies.py:L1090-L1110`) | [macd-cross.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/macd-cross.ts) | `MACD(fast_ema, slow_ema, signal_ema)` (`deltaEma`), `EMA(21, 55, ema_filter)` | `O(N)` / `O(1)` |
| `ema_macd_pullback` (`1.0.0`) | `ema_macd_pullback` (`strategies.py:L581-L603`) | [ema-macd-pullback.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/ema-macd-pullback.ts) | `EMA(fast_ema, mid_ema, slow_ema)`, `MACD(12, 26, 9)`, `RSI(rsi_period)`, `ADX(14)` | `O(N)` / `O(1)` |
| `session_orb_breakout` (`1.0.0`) | `session_orb_breakout` (`strategies.py:L557-L579`) | [session-orb-breakout.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/session-orb-breakout.ts) | `Donchian(box_lookback)` (prior bars only), `EMA(ema_trend)`, `RVOL(20)`, `RSI(rsi_period)`, UTC `openTimeMs` hour `[start, end)` | `O(N)` / `O(1)` amortized |

### Exact Source Condition Formulas & Subtle Divergences Prevented

1. **`ema_cross`**:
   - Python clamps `fast_ema >= 2`, `slow_ema = max(fast_ema + 1, slow_ema)`, `rsi_period >= 2`, and `trend_ema = max(5, trend_ema)` if `> 0` (`<= 0` disables `ema_trend` filter and warmup).
   - Python source defaults `rsi_ob = 75`, `rsi_os = 25` vs Delta `static/app.js` `RULE_PARAM_DEFS` UI presets `70` / `30` (recorded via `uiPresetDefault`).
   - Strict inequalities: `ema_fast > ema_slow && (trend_ema === 0 || close > ema_trend) && rsi < rsi_ob` (SHORT mirror with `>` `rsi_os`), edge-triggered by `_signal`.
2. **`delta_supertrend`** (source `rule_type: 'supertrend'`):
   - Uses Delta `supertrend()` (`TR[0] = null`, first valid ATR seeds `+1` direction and `lower` band) rather than CoinDCX `SuperTrendKernel` (`TR[0] = H-L`, seeds `SHORT`).
   - Fires only on `d == 1 && (flip_up || cross_up)` above `ema_filter` with inclusive `rsi.between(50, 72)` and `adx14 >= adx_min` (SHORT mirror with `rsi.between(28, 50)`). Even `adx_min = 0` requires finite `ADX(14)`.
3. **`rsi_reversal`**:
   - Checks exact crossback `(rsi > rsi_os) && (prev_rsi <= rsi_os) && (close > ema_filter)` and `(rsi < rsi_ob) && (prev_rsi >= rsi_ob) && (close < ema_filter)`. Not interchangeable with CoinDCX `rsi-momentum`.
4. **`bollinger_breakout`**:
   - Uses strict single-bar shifted squeeze `bb_bandwidth[i-1] < bw_p60_50[i-1]` (`min_periods=50`) and `volume >= vol_mult * SMA(volume, 20)` (NOT `bb_squeeze_adx`'s `min_periods=1` multi-bar squeeze, ADX gate, or body ratio gate).
5. **`macd_cross`**:
   - Evaluates zero-cross `((h > 0) && (h1 <= 0))` OR histogram-turn `((h > 0) && (h > h1) && (h1 <= h2))` (note: zero-cross clause fires when `h1` is finite even if `h2` is still `null`), gated by `close > ema_filter && ema21 > ema55` (no RSI filter, unlike built-in `ema_macd_trend`). Small periods such as `(3, 6, 3)` (`alpha = 0.5`) follow `PANDAS_3_0_PINNED`.
6. **`ema_macd_pullback`**:
   - Exact 2-bar rolling extremum touch (`min(low[i], low[i-1]) <= ema_fast * (1 + pullback_tol)`) + `ema_fast > ema_mid` + `close > ema_slow` + `adx14 >= adx_min` + `close > ema_fast` + `close > open` + `macd_hist > macd_hist[i-1]` + inclusive `rsi.between(40, 65)` (SHORT mirror `[35, 60]`).
7. **`session_orb_breakout`**:
   - Strictly extracts UTC hour of candle open timestamp (`bars.index.tz_convert("UTC").hour` -> `new Date(openTimeMs).getUTCHours()`), active on `[session_start_utc, session_end_utc)` (`0 <= start < end <= 24`, NO IST conversion). Verified at UTC midnight boundaries and 45m candles opening at `18:45Z` (in `[7, 19)`) vs closing at `19:30Z`.
   - Note on sparse pre-seed ADX: if an instrument produces `atr === 0` internally *inside* the `ADX(14)` 14-bar DX seed window before ADX finishes warming up, `StreamingSeededEwm` explicitly rejects pre-seed gaps (`UNSUPPORTED_SPARSE_PRE_SEED_EWM`); leading zero-range bars or post-warmup zero-range bars are supported identically to Python.

---

## 2. Parameter Contracts (`PYTHON_SOURCE` vs `PUBLIC_CATALOG`)

Extended [delta-parameter-contracts.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-parameter-contracts.ts) via `DELTA_PHASE4A_RULE_PARAMETER_CONTRACTS` and `DELTA_ALL_RULE_PARAMETER_CONTRACTS`:
- `PYTHON_SOURCE`: mirrors Python's silent clamping (`slow_ema = max(fast_ema + 1, slow_ema)`, `trend_ema = 0` or `>= 5`, positive integer floors) while rejecting `NaN`/`Infinity`, non-integers on period parameters, unknown keys, alias conflicts, `pullback_tol < 0`, and invalid UTC window (`!(0 <= start < end <= 24)`).
- `PUBLIC_CATALOG`: enforces bounded UI/API ranges (`publicMin`/`publicMax`) and explicitly rejects `slow_ema <= fast_ema` (`PUBLIC_CATALOG_PARAM_RELATION`) and out-of-window UTC hours rather than silently rewriting them.

---

## 3. Bar-by-Bar Python Parity Results (Phase 4A Suite)

Fixtures generated directly by calling `strategies.evaluate_custom_strategy()` and `strategies.apply_entry_filters()` in [generate-delta-phase4a-fixtures.py](file:///c:/TSA/coindcx-quant-bot-clean/scripts/research/generate-delta-phase4a-fixtures.py) and executed in [delta-phase4a-strategies-parity.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-phase4a-strategies-parity.test.ts).

| Rule ID | Scenarios | TFs Covered | Candles | Py LONG / TS LONG | Py SHORT / TS SHORT | Cond Mismatches | Signal Mismatches | Batch / 1-Bar / Chunk Diffs | Raw-Condition Classification |
|---|---:|---|---:|---:|---:|---:|---:|---:|---|
| `ema_cross` | 9 | All 9 | 2,140 | 70 / 70 | 59 / 59 | 0 | 0 | 0 | `DIRECT_SOURCE_EQUAL_NO_INLINE_GATES` |
| `delta_supertrend` | 9 | All 9 | 3,200 | 11 / 11 | 2 / 2 | 0 | 0 | 0 | `DIRECT_SOURCE_EQUAL_NO_INLINE_GATES` |
| `rsi_reversal` | 9 | All 9 | 2,610 | 18 / 18 | 3 / 3 | 0 | 0 | 0 | `DIRECT_SOURCE_EQUAL_NO_INLINE_GATES` |
| `bollinger_breakout` | 9 | All 9 | 2,320 | 11 / 11 | 15 / 15 | 0 | 0 | 0 | `DIRECT_SOURCE_EQUAL_NO_INLINE_GATES` |
| `macd_cross` | 9 | All 9 | 2,890 | 61 / 61 | 40 / 40 | 0 | 0 | 0 | `DIRECT_SOURCE_EQUAL_NO_INLINE_GATES` |
| `ema_macd_pullback` | 9 | All 9 | 3,170 | 10 / 10 | 7 / 7 | 0 | 0 | 0 | `DIRECT_SOURCE_EQUAL_NO_INLINE_GATES` |
| `session_orb_breakout` | 9 | All 9 | 2,328 | 2 / 2 | 5 / 5 | 0 | 0 | 0 | `DIRECT_SOURCE_EQUAL_NO_INLINE_GATES` |
| **Phase 4A Total** | **63** | **9/9 each** | **18,658** | **183 / 183** | **131 / 131** | **0** | **0** | **0** | All 7 direct `raw === final` |

---

## 4. Isolated Benchmarks (1k–525.6k Bars & 45m Independent 4h)

Executed sequentially in isolated `npx.cmd tsx scripts/research/bench-delta-phase4a.ts --mode=<stages|batch|inc|45m>` processes prior to Vitest baseline runs. Memory figures reflect sampled `process.memoryUsage()` (`heapUsed` and `rss`) every `<= 2,048` bars without `--expose-gc` (sampled observations, not guaranteed V8 peaks).

| Rule ID | Stages `525.6k` Ind / Cond / Sig (ms) | Batch `100k` / `525.6k` (ms) | Inc `100k` / `525.6k` (ms) | Sampled Max Inc Heap / RSS `525.6k` (MB) | 45m (`11,680`) + 4h Filter (ms) | Batch vs Inc Signals (`525.6k`) |
|---|---:|---:|---:|---:|---:|---:|
| `ema_cross` | 242.45 / 10.47 / 4.21 | 86.97 / 417.20 | 102.09 / 457.87 | 142.54 / 223.45 | 29.47 | 41,075 === 41,075 |
| `delta_supertrend` | 333.66 / 6.64 / 3.07 | 107.84 / 642.13 | 158.03 / 942.53 | 142.32 / 224.52 | 29.16 | 20,657 === 20,657 |
| `rsi_reversal` | 78.71 / 5.60 / 2.64 | 87.27 / 265.32 | 74.79 / 321.28 | 142.21 / 224.49 | 15.09 | 6 === 6 |
| `bollinger_breakout` | 225.66 / 10.18 / 4.09 | 94.31 / 510.74 | 154.55 / 524.55 | 142.60 / 224.47 | 25.46 | 9,694 === 9,694 |
| `macd_cross` | 98.87 / 8.21 / 3.09 | 82.28 / 476.38 | 143.44 / 511.56 | 142.57 / 224.23 | 15.26 | 41,932 === 41,932 |
| `ema_macd_pullback` | 276.68 / 8.61 / 4.95 | 126.24 / 764.50 | 209.97 / 786.55 | 142.52 / 224.03 | 19.60 | 39,906 === 39,906 |
| `session_orb_breakout` | 211.01 / 6.17 / 3.05 | 77.87 / 681.91 | 134.47 / 541.98 | 142.76 / 225.00 | 23.78 | 7,593 === 7,593 |
