# Delta Phase 4B — Eight Advanced Custom Strategies Signal Parity Report

## 1. Scope and Pinned Reference Baseline

- **Target Repository**: `https://github.com/aravindtsa7/coindcx-quant-bot` (local `C:\TSA\coindcx-quant-bot-clean`, branch `feature/m2-w1-limiter-scheduler`, HEAD `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9`).
- **Reference Repository**: `https://github.com/aravindtsa7/delta-futures-bot` (`main` @ `956adbc6c7e6ca313d00678e89bf6436312e6d65`, `strategies.py` SHA-256 `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`, Python `3.12.10`, Pandas `3.0.6`, NumPy `2.5.4`).
- **Execution Posture**: Strictly offline research & parity evaluation only (`LIVE_TRADING_STATUS: LOCKED`, `PUBLIC_DELTA_STRATEGY_ACTIVATION: NO`, `PHASE_5_AUTHORIZATION: NOT_GRANTED`).
- **Cumulative Offline Portfolio Count**: **`19` offline Delta templates** across **`18` unique Delta signal kernels** (`bb_squeeze_quick_tp` reuses [bb-squeeze-adx.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bb-squeeze-adx.ts) without algorithm duplication), alongside all `10` preserved CoinDCX `v1.0.0` implementations and `17` remaining `PLANNED_TEMPLATE` entries (`46` catalog total).

---

## 2. Implemented Phase 4B Modules & Kernel Semantics

| Catalog ID | Version | Module | Source Reference (`strategies.py`) | Key Parity Semantics Verified |
|---|---|---|---|---|
| `bb_squeeze_quick_tp` | `1.0.0` | [bb-squeeze-quick-tp.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bb-squeeze-quick-tp.ts) | `L652–L699` | Shared kernel delegation to [bb-squeeze-adx.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bb-squeeze-adx.ts); separate catalog ID, contract (`uiPresetDefault`: `adx_min=18, vol_mult=1.25, body_ratio=0.40`), and Quick TP profile metadata. |
| `supertrend_ema_pullback` | `1.0.0` | [supertrend-ema-pullback.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/supertrend-ema-pullback.ts) | `L829–L867` | Dynamic `ema_4h = max(20, ema_4h)` inside `_closed_4h_regime`; `use_4h_200=false` only skips `allow_long_200`/`allow_short_200` while custom `ema_4h` remains mandatory (`45m` always requires genuine `bars4h`); `adx_min <= 0`, `vol_mult <= 0`, `cost_gate_mult <= 0` disable gates. |
| `donchian_adx_breakout` | `1.0.0` | [donchian-adx-breakout.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/donchian-adx-breakout.ts) | `L869–L909` | Shifted 50-bar (`min_periods=30`) Donchian width quantile compression; strict `v > vol_mult * vol_sma20` (non-inclusive); no `close > open`/`close < open` candle-color constraint; always enforces finite `adx14 >= adx_min`; `ema_filter <= 0` disables (`> 0` clamps `>= 10`). |
| `ema_swing_4h` | `1.0.0` | [ema-swing-4h.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/ema-swing-4h.ts) | `L911–L951` | Evaluates caller timeframe directly with **no** `_closed_4h_regime()` call; `slow_ema = max(fast_ema + 1, slow_ema)`; `breakout_bars > 0` uses Donchian breakout vs `breakout_bars <= 0` exact `ema_fast`/`ema_slow` crossover; `rsi` bounds `[rsi_long, 72]` / `[28, rsi_short]`. |
| `keltner_momentum` | `1.0.0` | [keltner-momentum.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/keltner-momentum.ts) | `L953–L1001` | Exact Keltner cross `(c > kc_u) & (c[t-1] <= kc_u[t-1])`; prior 3-bar (`min_periods=1`) BBW squeeze `<` shifted 50-bar (`min_periods=30`) quantile; rising `macd_hist > 0` / `< 0`; no `close > open` check; always enforces finite `adx14 >= adx_min`. |
| `ema_pullback_scalp` | `1.0.0` | [ema-pullback-scalp.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/ema-pullback-scalp.ts) | `L701–L742` | `fast_ema >= 5`, `slow_ema > fast_ema`; exact pullback touch with `prevLow > prevEf * (1 - tol)` / `prevHigh < prevEf * (1 + tol)`; always enforces finite `adx14 >= adx_min`; `vol_mult <= 0` disables; scalp `rt_cost = 0.00138`. |
| `bb_rsi_snapback` | `1.0.0` | [bb-rsi-snapback.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bb-rsi-snapback.ts) | `L744–L778` | Independent 2-bar cross-candle overextension (`low[t-1] <= bb_l[t-1] \| low[t-2] <= bb_l[t-2]`) combined with (`rsi[t-1] <= rsi_os \| rsi[t-2] <= rsi_os`), mirror short; re-entry reversal `c > bb_l & c > o & c > c[t-1]`; defaults `use_4h_trend = false`, `rt_cost = 0.00138`. |
| `vwap_st_burst` | `1.0.0` | [vwap-st-burst.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/vwap-st-burst.ts) | `L780–L827` | Bar-count rolling 24h VWAP (`w_bars = max(4, round(1440 / tf))`, `min_periods = 4`, null on zero volume sum); atomic `UNSUPPORTED_VWAP_INITIAL_INTERVAL_GAP` rejection on bar `0->1` step gap while later gaps under `ALLOW_GAPS` match Python identically; `cross_l` triggers on prior bar below VWAP, EMA, or SuperTrend `-1`. |

Shared contracts, streaming primitives, and offline routing were added in [delta-parameter-contracts.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-parameter-contracts.ts), [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts) (`StreamingKeltnerChannels`, `StreamingRolling24hVwap` with `2048`-bar re-centering & `#positiveVolCount`, and `createMacroAwareOfflineIncrementalRunner`), [types.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/types.ts), and [delta/index.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/index.ts).

---

## 3. Section 4A & 4B Verification Improvements

1. **Strict Mandatory Indicator Assertions (`assertMandatoryIndicatorSeriesClose`)**:
   In [delta-phase4b-strategies-parity.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-phase4b-strategies-parity.test.ts), indicator checks fail immediately if any mandatory signal-dependent series is missing in TypeScript or Python fixtures (`no silent return` on `undefined`). Active vs disabled conditional indicators (`emaFilterSeries`, `emaTrend`, `adx14`, `volSma20`, `bbBandwidth`) are explicitly switched on the normalized parameters, and unused Python diagnostics intentionally omitted by TypeScript are recorded transparently:
   - `keltner_momentum`: omits unused `rsi14`, `bb_mid`, `bb_upper`, `bb_lower`, `macd`, `macd_signal`.
   - `ema_pullback_scalp`: omits redundant Python aliases `ema21` / `ema50` (already represented as `emaFast` / `emaSlow`).
   - `bb_rsi_snapback`: omits unused `bb_bandwidth`.
   - `donchian_adx_breakout`: TypeScript emits extra diagnostic `dcMid` alongside matching `dcHigh`/`dcLow`.
2. **Macro Source Reuse Optimization**:
   `createMacroAwareOfflineIncrementalRunner` delegates active 4h state to `StreamingClosed4hRegime` (O(1) `#boundRawRef` / `ValidatedClosed4hMacroSource` fast path) and caches `ValidatedClosed4hMacroSource` / raw array bindings when `macroEnabled === false`, avoiding per-candle SHA-256 re-hashing across incremental replays while preserving mid-stream raw-array mutation detection (`MACRO_BAR_REVISED_OR_DUPLICATE`).

---

## 4. Pinned Python Parity Matrix & Honest Raw-Condition Classification

All fixtures were generated directly by [generate-delta-phase4b-fixtures.py](file:///c:/TSA/coindcx-quant-bot-clean/scripts/research/generate-delta-phase4b-fixtures.py) calling `strategies.evaluate_custom_strategy()` and `strategies.apply_entry_filters()`.

| Rule ID | Fixture File | Scenarios | Closed Bars | LONG | SHORT | Total Signals | Raw Verification Mode | Raw Mismatches | Final & Signal Mismatches | Inc (1 / chunk-7 / chunk-17) Mismatches |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| `bb_squeeze_quick_tp` | [bb-squeeze-quick-tp-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/bb-squeeze-quick-tp-parity.json) | 10 | 2,820 | 2 | 6 | 8 | `DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED` | 0 | 0 | 0 |
| `supertrend_ema_pullback` | [supertrend-ema-pullback-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/supertrend-ema-pullback-parity.json) | 9 | 3,120 | 28 | 55 | 83 | `PARTIAL_MANDATORY_CUSTOM_4H_GATE` | N/A (`<=` subset verified) | 0 | 0 |
| `donchian_adx_breakout` | [donchian-adx-breakout-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/donchian-adx-breakout-parity.json) | 9 | 2,520 | 13 | 11 | 24 | `DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED` | 0 | 0 | 0 |
| `ema_swing_4h` | [ema-swing-4h-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/ema-swing-4h-parity.json) | 9 | 3,000 | 8 | 1 | 9 | `DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED` | 0 | 0 | 0 |
| `keltner_momentum` | [keltner-momentum-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/keltner-momentum-parity.json) | 9 | 2,540 | 8 | 1 | 9 | `DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED` | 0 | 0 | 0 |
| `ema_pullback_scalp` | [ema-pullback-scalp-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/ema-pullback-scalp-parity.json) | 9 | 3,000 | 44 | 48 | 92 | `DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED` | 0 | 0 | 0 |
| `bb_rsi_snapback` | [bb-rsi-snapback-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/bb-rsi-snapback-parity.json) | 9 | 2,280 | 21 | 18 | 39 | `DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED` | 0 | 0 | 0 |
| `vwap_st_burst` | [vwap-st-burst-parity.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-strategies/vwap-st-burst-parity.json) | 9 | 2,760 | 3 | 1 | 4 | `DIRECT_SOURCE_VIA_INLINE_GATES_DISABLED` | 0 | 0 | 0 |
| **Phase 4B Total** | **8 files (`9` TFs each)** | **73** | **22,040** | **127** | **141** | **268** | **7 Full + 1 Partial** | **0 (on 7 full)** | **0** | **0** |
| **Cumulative (Phases 3 + 4A + 4B)** | **19 files (`18` unique kernels)** | **187** | **53,956** | **355** | **314** | **669** | **18 Full + 1 Partial** | **0** | **0** | **0** |

**Candid Raw-Condition Note**: `supertrend_ema_pullback` unconditionally applies `_closed_4h_regime(..., ema_custom=ema_4h)` inside Python `strategies.py:L851-L865` (`allow_long_100` / `allow_short_100`) with no disable flag. Consequently, its standalone un-gated Python raw mask cannot be isolated by parameters alone; it is classified honestly as `PARTIAL_MANDATORY_CUSTOM_4H_GATE` (verifying `condLong => rawCondLong`, `condShort => rawCondShort`, and exact 4h custom-EMA final parity across `ema_4h = 20, 50, 100, 200, 250` including `use_4h_200 = false`).
