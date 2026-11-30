# Delta-to-CoinDCX Strategy Port Matrix (Phase 1)

> **Baseline Reference**: CoinDCX target `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9` (`feature/m2-w1-limiter-scheduler`) vs Delta `956adbc6c7e6ca313d00678e89bf6436312e6d65` (`main`).  
> **Rule**: Similar names or shared kernels NEVER imply signal equivalence without passing Phase 3–5 bar-by-bar Python-vs-TypeScript parity fixtures. Existing CoinDCX `10` implementations (`v1.0.0`) remain unchanged in Phase 1.

---

## 1. Existing `10` CoinDCX Strategy Implementations (`EXISTING_IMPLEMENTATION`)

| Canonical Template ID | Version | Origin | Source File | Parity Status vs Delta | Preservation & Phase 3 Action |
|---|---|---|---|---|---|
| `ema-trend` | `1.0.0` | `COINDCX_PHASE10_FROZEN` | [ema-trend.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/ema-trend.ts) | `COINDCX_NATIVE` (differs from Delta `ema_cross`) | **Frozen forever**. No change. |
| `atr-breakout` | `1.0.0` | `COINDCX_PHASE10_FROZEN` | [atr-breakout.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/atr-breakout.ts) | `COINDCX_NATIVE` (no Delta equivalent) | **Frozen forever**. No change. |
| `rsi-momentum` | `1.0.0` | `COINDCX_PHASE10_FROZEN` | [rsi-momentum.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/rsi-momentum.ts) | `COINDCX_NATIVE` (differs from Delta `rsi_reversal`) | **Frozen forever**. No change. |
| `multi-timeframe-trend` | `1.0.0` | `COINDCX_PHASE10_FROZEN` | [multi-timeframe-trend.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/multi-timeframe-trend.ts) | `COINDCX_NATIVE` (no Delta equivalent) | **Frozen forever**. No change. |
| `supertrend` | `1.0.0` | `COINDCX_RESEARCH` | [supertrend.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/supertrend.ts) | `COINDCX_NATIVE` (Phase 8 `TR[0]=H-L`, init `'SHORT'`) | **Preserved unchanged**. Separate from `delta_supertrend`. |
| `vwap-mean-reversion` | `1.0.0` | `COINDCX_RESEARCH` | [vwap-mean-reversion.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/vwap-mean-reversion.ts) | `COINDCX_NATIVE` (no Delta equivalent) | **Preserved unchanged**. |
| `liquidity_sweep_sfp` | `1.0.0` | `COINDCX_FUTURES_EVENT` | [futures-events.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/futures-events.ts#L11-L132) | `IMPLEMENTED_PARITY_UNVERIFIED` | Retain `v1.0.0` unchanged; add `liquidity_sweep_sfp@2.0.0-delta` (`span>0`, `use_cost_gate`, `rt_cost=0.001226`) in Phase 3. |
| `liquidity_sweep_mss` | `1.0.0` | `COINDCX_FUTURES_EVENT` | [futures-events.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/futures-events.ts#L13-L138) | `IMPLEMENTED_PARITY_UNVERIFIED` | Retain `v1.0.0` unchanged; add `liquidity_sweep_mss@2.0.0-delta` (`span>0`, `use_cost_gate`, `rt_cost=0.001226`) in Phase 3. |
| `vol_climax_reversal` | `1.0.0` | `COINDCX_FUTURES_EVENT` | [futures-events.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/futures-events.ts#L15-L150) | `IMPLEMENTED_PARITY_UNVERIFIED` | **Known gaps**: missing `prev.rsi`, rejects `ema_filter=0` & `adx_max>=100`, hardcoded `rvol(20)`. Retain `v1.0.0`; add `@2.0.0-delta` in Phase 3. |
| `bb_squeeze_adx` | `1.0.0` | `COINDCX_FUTURES_EVENT` | [futures-events.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/futures-events.ts#L17-L161) | `IMPLEMENTED_PARITY_UNVERIFIED` | **Known gaps**: extra directional candle-color check (`c>o`/`c<o`), full `squeezeLookback`, missing `bbw_expanding`/`ema_filter=0`/`squeeze_q>=1`. Retain `v1.0.0`; add `@2.0.0-delta` in Phase 3. |

---

## 2. Delta `29` Custom Rules Mapping (`strategies.py:L557-L1671`)

| # | Delta `rule_type` | `strategies.py` Ref | Target Canonical ID (Version) | Edge Trigger | Macro / Cost Gate | Extra Indicators Beyond Baseline | Phase |
|---|---|---|---|---|---|---|---|
| 1 | `liquidity_sweep_sfp` | `L605-626,640-650` | `liquidity_sweep_sfp@2.0.0-delta` (`2.0.0-delta`) | Yes | Optional 4h100 / Cost | Prior DC, ATR, RVOL, RSI | **P3 DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 2 | `liquidity_sweep_mss` | `L605-615,627-650` | `liquidity_sweep_mss@2.0.0-delta` (`2.0.0-delta`) | Yes | Optional 4h100 / Cost | Shifted DC, SweepWindow, RVOL, Body | **P3 DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 3 | `bb_squeeze_adx` | `L652-699` | `bb_squeeze_adx@2.0.0-delta` (`2.0.0-delta`) | Yes | 4h200 + Cost default | BB, BW p60, EMA, ADX rising, VolSMA | **P3 DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 4 | `bb_squeeze_quick_tp` | `L652-699` | `bb_squeeze_quick_tp` (`1.0.0`, preset variant of `bb_squeeze_adx`) | Yes | 4h200 + Cost default | Shared Python branch; UI preset diffs (`adx=18, vol=1.25, body=0.4`) | P4 (`PLANNED_TEMPLATE`) |
| 5 | `vol_climax_reversal` | `L1530-1584` | `vol_climax_reversal@2.0.0-delta` (`2.0.0-delta`) | Yes | 4h100 + Cost default | BB, RVOL(`vol_ma_period`), RSI(bar/bar-1), EMA, ADX max | **P3 DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 6 | `session_orb_breakout` | `L557-579` | `session_orb_breakout` (`1.0.0`) | Yes | UTC hour session | Shifted rolling High/Low, EMA, RVOL, RSI | **P4A DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 7 | `ema_macd_pullback` | `L581-603` | `ema_macd_pullback` (`1.0.0`) | Yes | None | **MACD(12,26,9)**, 3x EMA, RSI, ADX | **P4A DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 8 | `ema_cross` | `L1003-1026` | `ema_cross` (`1.0.0`) | Yes | None | EMA fast/slow/trend, RSI | **P4A DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 9 | `supertrend` | `L1028-1052` | **`delta_supertrend`** (`1.0.0`, `sourceRuleId:'supertrend'`) | Yes | None | **Delta SuperTrend**, EMA21, EMA200, RSI, ADX | **P4A DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 10 | `rsi_reversal` | `L1054-1069` | `rsi_reversal` (`1.0.0`) | Yes | None | RSI crossback, EMA50, EMA21 | **P4A DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 11 | `bollinger_breakout` | `L1071-1088` | `bollinger_breakout` (`1.0.0`) | Yes | None | BB, BW p60, EMA50, VolSMA20 | **P4A DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 12 | `macd_cross` | `L1090-1110` | `macd_cross` (`1.0.0`) | Yes | None | **MACD(12,26,9)**, EMA21/55/200, RSI | **P4A DONE (`IMPLEMENTED_OFFLINE_ONLY`, `PARITY_VERIFIED`)** |
| 13 | `supertrend_ema_pullback` | `L829-867` | `supertrend_ema_pullback` (`1.0.0`) | Yes | **Dynamic `ema_4h`** + 4h200 + Cost | **Delta SuperTrend**, Pullback EMA, RSI, ADX, VolSMA20 | P4 |
| 14 | `donchian_adx_breakout` | `L869-909` | `donchian_adx_breakout` (`1.0.0`) | Yes | 4h200 + Cost | DC, DC width quantile, EMA, ADX, VolSMA20 | P4 |
| 15 | `ema_swing_4h` | `L911-951` | `ema_swing_4h` (`1.0.0`) | Yes | Cost | EMA fast/slow/trend, DC(`breakout_bars`), RSI, ADX, VolSMA20 | P4 |
| 16 | `keltner_momentum` | `L953-1001` | `keltner_momentum` (`1.0.0`) | Yes | 4h200 + Cost | **Keltner**, BB, **MACD(12,26,9)**, EMA, ADX | P4 |
| 17 | `ema_pullback_scalp` | `L701-742` | `ema_pullback_scalp` (`1.0.0`) | Yes | 4h200 + Cost | EMA fast/slow, RSI band, ADX, VolSMA20 | P4 |
| 18 | `bb_rsi_snapback` | `L744-778` | `bb_rsi_snapback` (`1.0.0`) | Yes | Optional 4h200 + Cost | BB, 2-bar RSI extreme | P4 |
| 19 | `vwap_st_burst` | `L780-827` | `vwap_st_burst` (`1.0.0`) | Yes | 4h200 + Cost | **Delta SuperTrend**, **Bar-count 24h VWAP**, EMA, ADX | P4 |
| 20 | `scalp_vwap_ema` | `L1112-1169` | `scalp_vwap_ema` (`1.0.0`) | Yes | Optional 4h200 + Cost | EMA9/21/50/200, UTC VWAP, RSI, ADX, opt DC | P5 |
| 21 | `scalp_rsi4_bb` | `L1171-1216` | `scalp_rsi4_bb` (`1.0.0`) | Yes | Optional 4h100 + Cost | BB, RSI(4), ADX max, EMA200 | P5 |
| 22 | `scalp_vol_burst` | `L1218-1261` | `scalp_vol_burst` (`1.0.0`) | Yes | 4h200 + Cost | DC, DC width quantile, EMA50, ADX rising, VolSMA20 | P5 |
| 23 | `scalp_ema_ribbon` | `L1263-1321` | `scalp_ema_ribbon` (`1.0.0`) | Yes | 4h200 + Cost | 4-EMA ribbon, **MACD(8,21,5)**, RSI, ADX | P5 |
| 24 | `meme_liq_snapback` | `L1323-1381` | `meme_liq_snapback` (`1.0.0`) | Yes | 4h100 + Cost | BB, DC, Fast RSI, Wick ratio, ADX max | P5 |
| 25 | `meme_pump_ignition` | `L1383-1433` | `meme_pump_ignition` (`1.0.0`) | Yes | 4h200 + Cost | BB + `bbw_max` + `min_bw15`, DC, VolSMA20, ADX | P5 |
| 26 | `alt_ema_wave` | `L1435-1479` | `alt_ema_wave` (`1.0.0`) | Yes | 4h200 + Cost | EMA9/21/50, UTC VWAP, RSI band, ADX | P5 |
| 27 | `vol_obv_breakout` | `L1481-1528` | `vol_obv_breakout` (`1.0.0`) | Yes | 4h200 + Cost | **OBV + first-value OBV_EMA**, DC, RVOL, ADX | P5 |
| 28 | `vol_vwap_expansion` | `L1586-1629` | `vol_vwap_expansion` (`1.0.0`) | Yes | 4h200 + Cost | UTC VWAP, EMA, RVOL, DC, ADX | P5 |
| 29 | `vol_dryup_breakout` | `L1631-1671` | `vol_dryup_breakout` (`1.0.0`) | Yes | 4h200 + Cost | Shifted rolling dry-up VolSMA, RVOL impulse, DC, ADX | P5 |

---

## 3. Delta `7` Built-In Fixed Strategies (`strategies.py:L339-L505`)

> **Rule**: No built-in strategy is assumed equivalent to any custom rule without independent bar-by-bar fixture verification.

| # | Built-In ID | `strategies.py` Ref | `exit_signal` (`XSIG`) | Phase | Summary & Core Difference Notes |
|---|---|---|---|---|---|
| 1 | `supertrend_ema_rsi` | `L339-358` | No | P5 | Fixed `atr=10, mult=3.0, ema200, ema21, rsi14 [50,72]/[28,50], adx>=18`. |
| 2 | `bollinger_volume_breakout` | `L361-374` | No | P5 | Fixed `BB(20,2), bw p60, vol>=1.3*SMA20, EMA50`. |
| 3 | `vwap_ema_pullback` | `L377-396` | No | P5 | EMA `9/21/50` + UTC VWAP + `low<=ema21*1.002` + `c>ema9` + `rsi14>50`. |
| 4 | `donchian_atr_breakout` | `L399-411` | No | P5 | Prior `20`-bar DC + `EMA200` + `ADX>=20` + `v>1.2*SMA20`. |
| 5 | `ema_macd_trend` | `L414-430` | No | P5 | Like `macd_cross` defaults **plus** `rsi14` in `[52,70]` / `[30,48]`. |
| 6 | `keltner_squeeze_momentum` | `L439-464` | No | P5 | BB inside KC squeeze or 100-bar BW p25 + `EMA100` + RSI `>55/<45` + `c>c.shift(3)` + `ADX>=20`. |
| 7 | `supertrend_donchian_trend` | `L467-480` | **Yes (`XSIG`)** | P5 | Delta ST(10,3) + DC(15) + EMA100 + **`exit_signal` on SuperTrend flip** (`1` on flip down, `-1` on flip up). |

---

## 4. Parameter Mapping & Delta Python-vs-`app.js` Discrepancy Reconciliation

- **CoinDCX v1 Alias Mappings** (applied without overriding v1 defaults): `swing_lookback->swingLookback`, `max_pierce_atr->maxPierceAtr`, `wick_ratio->wickRatio`, `rvol_min->rvolMin`, `rsi_period->rsiPeriod`, `rsi_max_long->rsiMaxLong`, `rsi_min_short->rsiMinShort`, `use_4h_trend->use4hTrend100` (or `use4hTrend200` on `bb_squeeze_adx`), `use_4h_200->use4hTrend200`, `use_4h_100->use4hTrend100`, `use_cost_gate->useCostGate`, `cost_gate_mult->costGateMult`, `rt_cost->rtCost`, `sweep_window->sweepWindow`, `body_ratio->bodyRatio`, `climax_mult->rvolClimax`, `rsi_os->rsiLongMax`, `rsi_ob->rsiShortMin`, `bb_period->bbPeriod`, `bb_std->bbStd`, `ema_filter->emaFilter`, `adx_max->adxMax`, `squeeze_q->squeezeQ`, `squeeze_lookback->squeezeLookback`, `adx_min->adxMin`, `adx_rising->adxRising`, `vol_mult->volMult`.
- **Reconciled Delta `strategies.py` vs `app.js` `RULE_PARAM_DEFS` Default Mismatches (`8` rules)**: Authoritative engine defaults match `strategies.py`, while `uiPresetDefault` in `strategy-catalog.ts` records Delta UI presets explicitly:
  - `ema_cross` (`rsi_ob`/`rsi_os`: Python `75`/`25` vs UI `70`/`30`)
  - `bb_squeeze_adx` (`vol_mult`: Python `1.3` vs UI `1.25`)
  - `bb_squeeze_quick_tp` (`adx_min`/`vol_mult`/`body_ratio`: Python `20`/`1.3`/`0.45` vs UI `18`/`1.25`/`0.40`)
  - `supertrend_ema_pullback` (`adx_min`: Python `18` vs UI `16`)
  - `donchian_adx_breakout` (`ema_filter`: Python `50` vs UI `200`)
  - `ema_swing_4h` (`adx_min`: Python `20` vs UI `18`)
  - `keltner_momentum` (`ema_filter`: Python `50` vs UI `100`)
  - `meme_pump_ignition` (`vol_mult`: Python `2.0` vs UI `2.2`)

---

## 5. Compatibility Summary of `117` Local Delta Saved Presets

- `C:\TSA\delta-futures-bot\data\strategies.json` holds **`117` user/research preset configurations** spanning all `29` `rule_type`s (they are parameterized saved presets, NOT `117` distinct strategy algorithms).
- **Schema Mapping**: Every preset specifies `{ id, name, symbol, timeframe, rule_type, params, capital_inr, leverage, risk_pct, sl_type, sl_value, tp_type, tp_value, trailing_stop, trail_mult, fee_mode, slippage_bps, trigger_source, max_daily_loss_pct, cooldown_bars, use_4h_trend, use_cost_gate, strict_lot_cap, mark_fill_mode, history_start, backtest_window }`. Notice this cleanly separates `params` (signal parameters) from execution/risk fields (which CoinDCX validates separately).
- **Phase 1 Policy**: Presets are **NOT imported** into CoinDCX `.local/workspace-state.json`. Once Phases 3–6 implement the target strategies and versioned backtest options, valid CoinDCX-coin presets (respecting the `1x–20x` leverage cap and trade-OHLCV trigger source) will be schema-compatible.

---

## 6. Phase 3 Checkpoint Update (2026-11-25)

- **Catalog Partition After Phase 3**: `46` total entries = **`10`** `EXISTING_IMPLEMENTATION` (CoinDCX v1 unchanged) + **`4`** `IMPLEMENTED_OFFLINE_ONLY` (`liquidity_sweep_sfp@2.0.0-delta`, `liquidity_sweep_mss@2.0.0-delta`, `vol_climax_reversal@2.0.0-delta`, `bb_squeeze_adx@2.0.0-delta`, all `parityStatus: 'PARITY_VERIFIED'` with `0` mismatches) + **`32`** remaining `PLANNED_TEMPLATE` (`25` custom rules + `7` built-in strategies).
- **Isolation Confirmed**: All `4` Phase 3 implementations remain disabled in public dashboard, active backtest runner (`PracticalBacktestRunner`), `PHASE10_STRATEGY_DEFINITIONS`, `RESEARCH_STRATEGY_DEFINITIONS`, and paper workflows (`assertTemplateExecutable(...)` throws `OFFLINE_ONLY_TEMPLATE_NOT_PUBLICLY_ACTIVE`). See [DELTA_FOUR_STRATEGY_SIGNAL_PARITY.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_FOUR_STRATEGY_SIGNAL_PARITY.md).

---

## 7. Phase 4A Checkpoint Update (2026-11-25)

- **Catalog Partition After Phase 4A**: `46` total entries = **`10`** `EXISTING_IMPLEMENTATION` (CoinDCX v1 unchanged, including `supertrend@1.0.0`) + **`11`** `IMPLEMENTED_OFFLINE_ONLY` (`4` Phase 3 `@2.0.0-delta` + `7` Phase 4A: `ema_cross`, `delta_supertrend`, `rsi_reversal`, `bollinger_breakout`, `macd_cross`, `ema_macd_pullback`, `session_orb_breakout`, all `PARITY_VERIFIED` with `0` mismatches) + **`25`** remaining `PLANNED_TEMPLATE` (`18` custom rules + `7` built-in strategies).
- **Isolation & Parity Proven**: All `11` Delta implementations remain strictly offline-only (`assertTemplateExecutable(...)` throws `OFFLINE_ONLY_TEMPLATE_NOT_PUBLICLY_ACTIVE`). Across `63` Python fixture scenarios (`18,658` bars, `183` LONG / `131` SHORT signals) + all `51` retained Phase 3 scenarios (`13,258` bars, `45` LONG / `42` SHORT signals), condition, signal, and batch/incremental/chunk mismatches are **`0`**. See [DELTA_PHASE4A_SIGNAL_PARITY.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_PHASE4A_SIGNAL_PARITY.md) and [PHASE4A_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE4A_VERIFICATION_REPORT.md).

---

## 8. Phase 4B Checkpoint Update (2026-11-25)

- **Catalog Partition After Phase 4B**: `46` total entries = **`10`** `EXISTING_IMPLEMENTATION` (CoinDCX v1 unchanged, including `supertrend@1.0.0`) + **`19`** `IMPLEMENTED_OFFLINE_ONLY` across **`18` unique Delta signal kernels** (`4` Phase 3 `@2.0.0-delta` + `7` Phase 4A + `8` Phase 4B: `bb_squeeze_quick_tp` [shared `bb_squeeze_adx` kernel], `supertrend_ema_pullback`, `donchian_adx_breakout`, `ema_swing_4h`, `keltner_momentum`, `ema_pullback_scalp`, `bb_rsi_snapback`, `vwap_st_burst`; all `PARITY_VERIFIED`) + **`17`** remaining `PLANNED_TEMPLATE` (`10` custom rules + `7` built-in strategies).
- **Isolation & Parity Proven**: All `19` Delta offline templates remain disabled in public dashboard, `PracticalBacktestRunner`, `PHASE10_STRATEGY_DEFINITIONS`, `RESEARCH_STRATEGY_DEFINITIONS`, and live/paper execution (`assertTemplateExecutable(...)` throws `OFFLINE_ONLY_TEMPLATE_NOT_PUBLICLY_ACTIVE`). Across `73` Phase 4B Python scenarios (`22,040` closed bars, `127` LONG / `141` SHORT = `268` signals) + `114` retained Phase 3/4A scenarios (`31,916` bars, `401` signals), cumulative `187` scenarios / `53,956` bars / `669` signals record **`0`** final, entry-signal, and batch/incremental/chunk mismatches. See [DELTA_PHASE4B_SIGNAL_PARITY.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_PHASE4B_SIGNAL_PARITY.md) and [PHASE4B_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE4B_VERIFICATION_REPORT.md).


---

## 9. Phase 5 Checkpoint Update (2026-11-30)

- **Catalog Partition After Phase 5**: `46` total entries = **`10`** `EXISTING_IMPLEMENTATION` (CoinDCX v1 unchanged, including `supertrend@1.0.0`) + **`36`** `IMPLEMENTED_OFFLINE_ONLY` across **`35` unique Delta signal kernels** (`4` Phase 3 `@2.0.0-delta` + `7` Phase 4A + `8` Phase 4B + `10` Phase 5 custom rules [`scalp_vwap_ema`, `scalp_rsi4_bb`, `scalp_vol_burst`, `scalp_ema_ribbon`, `meme_liq_snapback`, `meme_pump_ignition`, `alt_ema_wave`, `vol_obv_breakout`, `vol_vwap_expansion`, `vol_dryup_breakout`] + `7` Delta built-ins [`supertrend_ema_rsi`, `bollinger_volume_breakout`, `vwap_ema_pullback`, `donchian_atr_breakout`, `ema_macd_trend`, `keltner_squeeze_momentum`, `supertrend_donchian_trend`]; all `PARITY_VERIFIED`) + **`0`** remaining `PLANNED_TEMPLATE`.
- **Exit Signal Support**: `supertrend_donchian_trend` explicitly preserves Python `exit_signal` semantics (`+1` -> `EXIT_LONG_EVENT`, `-1` -> `EXIT_SHORT_EVENT`, `requestsPositionExit: true`) across batch, incremental (`pushCandle` / `pushChunk`), and `DeltaV2StrategyKernel`.
- **Isolation & Parity Proven**: All `36` Delta offline templates remain disabled in public dashboard, `PracticalBacktestRunner`, `PHASE10_STRATEGY_DEFINITIONS`, `RESEARCH_STRATEGY_DEFINITIONS`, and live/paper execution (`assertTemplateExecutable(...)` throws `OFFLINE_ONLY_TEMPLATE_NOT_PUBLICLY_ACTIVE`). Across `55` Phase 5 Python fixture scenarios (`27,960` closed bars across all 9 timeframes `1, 3, 5, 15, 30, 45, 60, 120, 240`, `358` LONG + `284` SHORT + `6` EXIT_LONG + `6` EXIT_SHORT), condition, indicator, external-filter, incremental, and chunk mismatches are **`0`**. See [PHASE5_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE5_VERIFICATION_REPORT.md).
