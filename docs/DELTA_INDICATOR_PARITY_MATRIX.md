# Delta Indicator Mathematical Parity Matrix (Phase 2)

> **Date**: 2026-11-25  
> **Target Repository**: `C:\TSA\coindcx-quant-bot-clean` (`feature/m2-w1-limiter-scheduler` @ `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9`)  
> **Reference Repository**: `C:\TSA\delta-futures-bot` (`main` @ `956adbc6c7e6ca313d00678e89bf6436312e6d65`)  
> **Reference Source File**: `C:\TSA\delta-futures-bot\strategies.py` (SHA-256: `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`)  
> **Parity Fixtures**:
> - [core-scenarios.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-indicators/core-scenarios.json) (`2,152,888` bytes, SHA-256: `c060239bb4a4bfdcb522be774db7b1655211d98cb29794da87977af141753195`)
> - [macro-alignment.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-indicators/macro-alignment.json) (`1,490,591` bytes, SHA-256: `e0955e4b236c947a62aa1e24e20aa3b31c740e97afc2210de8fd35b6bdb2fcb2`)
> **Scope**: Pure mathematical indicator helpers in [delta-indicators](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/index.ts). Zero strategy signals activated; Phase 8 (`src/indicators/**`) and Phase 9 (`src/backtest/**`) remain completely untouched.

---

## 1. Architectural Separation & Non-Interference Policy

- **Protected Phase 8 Decimal Indicators (`src/indicators/**`)**: Preserved unchanged (`TrueRange` `TR[0] = high - low`, `SuperTrendKernel` init `'DOWN'` using `upperBand`, inclusive Donchian).
- **Existing CoinDCX Research Helpers ([strategy-gates.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-gates.ts))**: Preserved unchanged so existing `10` active CoinDCX strategies remain byte-for-byte identical.
- **New Phase 2 Pure Delta Math Layer (`src/strategies/core/delta-indicators/**`)**: Re-exported via [delta-indicators.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators.ts) and [src/strategies/index.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/index.ts#L13). Contains only IEEE-754 `number` time-series transforms with strict causal prefix semantics and `null` unavailability masking (matching Pandas `NaN` warm-up rules). Strictly free of order, leverage, margin, or risk vocabulary (`real-indicators-and-boundary.test.ts` verified).

---

## 2. Indicator-by-Indicator Mathematical Parity & Measured Errors

Measured across all `10` deterministic/adversarial fixture scenarios (`constant_price`, `monotonic_up`, `monotonic_down`, `sideways_and_reversal`, `gaps_wicks_zero_range_zero_vol_spikes`, `mixed_volatility_utc_midnight`, `low_price_fractional_volume`, `high_price_btc_scale`, `short_insufficient_warmup`, `exact_warmup_boundary_15`) and all `9` timeframes (`1m`, `3m`, `5m`, `15m`, `30m`, `45m`, `1h`, `2h`, `4h`) against Pandas `3.0.6` / NumPy `2.5.4` execution of pinned `strategies.py`.

| Delta Function (`strategies.py`) | TypeScript Implementation | Warm-Up / Null / Edge Semantics | Finite Samples / Null Matches | Measured Max Abs Error | Measured Max Rel Error | Classification |
|---|---|---|---|---|---|---|
| `_seeded_ewm(s, span, alpha)` (`L34-42`) | [`deltaSeededEwm`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts#L36) | Skip leading nulls; seed EWM at index `firstValid + span - 1` with SMA over `span`; subsequent internal nulls decay prior state by `(1 - alpha)^(gap + 1)` on next finite sample matching `ewm(ignore_na=False)` | Exercised via `ema`/`rma` (`2,933+` pts) & unit EWM decay test | Within `2.91e-11` | Within `3.06e-16` | `PARITY_VERIFIED` |
| `sma(series, period)` (`L45-46`) | [`deltaSma`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts#L7) | Null until `period` consecutive finite values (`min_periods=period`); O(N) sliding sum | `758` finite / `179` nulls | `4.37e-11` | `6.63e-16` | `PARITY_VERIFIED` |
| `ema(series, period)` (`L49-50`) | [`deltaEma`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts#L99) | SMA-seeded `_seeded_ewm` with `alpha = 2 / (period + 1)` | `2,125` finite / `686` nulls | `1.46e-11` | `1.53e-16` | `PARITY_VERIFIED` |
| `rma(series, period)` (`L53-55`) | [`deltaRma`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts#L105) | SMA-seeded `_seeded_ewm` with `alpha = 1 / period` | `808` finite / `129` nulls | `2.91e-11` | `3.06e-16` | `PARITY_VERIFIED` |
| `obv_ema` Pandas EWM (`L178`) | [`deltaFirstValueEwm`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts#L115) | First-valid value EWM (`ewm(span, min_periods=span, adjust=False, ignore_na=False)`) masking indices `< firstValid + span - 1` | `1,605` finite / `269` nulls | `0` | `0` | `PARITY_VERIFIED` |
| `true_range(df)` (`L58-65`) | [`deltaTrueRange`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volatility.ts#L9) | `tr[0] = null` (due to `close.shift(1)` NaN); `tr[i] = max(H-L, |H-prevC|, |L-prevC|)` | `927` finite / `10` nulls | `0` | `0` | `PARITY_VERIFIED` |
| `atr(df, period)` (`L68-69`) | [`deltaAtr`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volatility.ts#L27) | `rma(true_range(df), period)`: first valid at index `period` (indices `0..period-1` are `null`) | `1,666` finite / `208` nulls | `0` | `0` | `PARITY_VERIFIED` |
| `supertrend(df, period, mult)` (`L95-131`) | [`deltaSupertrend`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volatility.ts#L44) | `TR[0]=null`, `ATR` first valid at `period`; `direction` starts `+1` with `supertrend = final_lower` at `period`; flips on `close > upper[i-1]` / `close < lower[i-1]` | `1,704` finite dir & line / `170` nulls (`stUpper`/`stLower` `837` / `100`) | `0` | `0` | `PARITY_VERIFIED` |
| `bollinger_bands(s, period, std)` (`L134-142`) | [`deltaBollingerBands`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volatility.ts#L110) | `ddof=0` population std (`bbBandwidth = (upper-lower)/mid` guarded when `mid===0`) | `1,605` finite / `269` nulls | `7.28e-10` (upper/lower @ 95k BTC) | `4.16e-14` (`1.58e-11` on `bbBandwidth`) | `PARITY_VERIFIED` |
| `keltner_channels(df, emaP, atrP, mult)` (`L433-436`) | [`deltaKeltnerChannels`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volatility.ts#L153) | `EMA(close, emaP) +/- mult * ATR(atrP)`; nullable whenever either component is null | `1,557` finite / `317` nulls | `1.46e-11` | `1.58e-16` | `PARITY_VERIFIED` |
| `rsi(series, period)` (`L72-79`) | [`deltaRsi`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/momentum.ts#L9) | `diff()` -> `gain`/`loss` `rma`; flat `avgGain===0 && avgLoss===0 -> 50.0`; `avgLoss===0 -> 100.0`; `avgGain===0 -> 0.0` | `2,563` finite / `248` nulls | `0` | `0` | `PARITY_VERIFIED` |
| `adx(df, period)` (`L82-92`) | [`deltaAdx`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/momentum.ts#L55) | Wilder `+DM`/`-DM` -> `rma`; leaves `plusDi`/`minusDi`/`dx`/`adx` `null` when `atr === 0` or `plusDi + minusDi === 0` (verified on `constant_price`) | `1,402` (`adx`) / `1,547` (`DI`) | `0` (`DI`), `7.11e-15` (`adx`) | `4.72e-16` | `PARITY_VERIFIED` |
| `macd(series, fast, slow, sig)` (`L145-148`) | [`deltaMacd`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/momentum.ts#L111) | `EMA(fast) - EMA(slow)`; signal is `EMA(macd, sig)` seeded from first valid `macd`; `hist = line - signal` | `1,460` (`line`) / `1,364` (`sig`/`hist`) | `1.46e-11` | `1.25e-11` (`line`), `6.63e-12` (`sig`) | `PARITY_VERIFIED` |
| `donchian(df, period)` (`L151-159`) | [`deltaDonchian`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/rolling.ts#L382) | Prior-`N` highs/lows (`shift(1).rolling(period)`), strictly excluding current bar (`dcHigh` & `dcLow`) | `1,587` finite / `287` nulls | `0` | `0` | `PARITY_VERIFIED` |
| `rvol(df, volMaPeriod)` (`L182-186`) | [`deltaRvol`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volume.ts#L16) | `volume / sma(volume, volMaPeriod)`; `null` on zero/invalid volume MA (`div-by-zero` guard) | `1,655` finite / `219` nulls | `5.77e-15` | `3.74e-15` | `PARITY_VERIFIED` |
| `vwap(df)` UTC midnight reset (`L162-170`) | [`deltaUtcDayVwap`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volume.ts#L35) | Cumulative `cumsum((H+L+C)/3 * vol) / cumsum(vol)` resetting at UTC `00:00` via bar timestamp `closeTimeMs` or `openTimeMs`; `null` on zero cum vol | `937` finite / `0` nulls | `7.28e-11` | `8.91e-16` | `PARITY_VERIFIED` |
| Bar-count rolling 24h VWAP (`L790-800`) | [`deltaRolling24hVwap`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volume.ts#L63) | `w_bars = max(4, round(1440 / htfMin))`, `min_periods=min(4, w_bars)`; rolling typical*vol / rolling vol sum | `907` finite / `30` nulls | `8.73e-11` | `1.22e-15` | `PARITY_VERIFIED` |
| `obv(df, obvSpan)` (`L173-179`) | [`deltaObv`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/volume.ts#L102) | Bar `0` diff uses signed direction (`0 -> 0`); cumulative sum + [`deltaFirstValueEwm`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts#L115) | `1,874` (`obv`) / `1,605` (`obvEma`) | `0` | `0` | `PARITY_VERIFIED` |
| `cost_gate` / inline cost gate (`L282-288`, etc.) | [`deltaCostGate`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/macro-cost.ts#L247), [`deltaInlineCostGate`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/macro-cost.ts#L283) | `rtCost = 2 * takerFee * (1 + gstRate) + 2 * slippageBps / 10000`; `rawAtrRatio = atr / close >= rtCost * mult`; explicit `mult <= 0` or `enabled=false` always passes `true` | `1,636` ratios / `1,874` boolean gates | `0` | `0` | `PARITY_VERIFIED` |
| Rolling `min`/`max`/`mean`/`std(ddof=0)`/`quantile`/`sum`/`any`/`all` + Candle Ratios + Shift | [`rolling.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/rolling.ts#L15-L370) | O(N) monotonic deque `min`/`max`; re-centered Welford `stdPop`; linear-interpolated `quantile`; zero-range candle ratios return `null`; negative `shift` throws `LOOKAHEAD_SHIFT_FORBIDDEN` | `5,803+` numerical + exact nulls (`bodyRatio`/`wicks` `0` err) | `0` (`ratios`), `1.48e-11` (`stdPop`) | `0` (`ratios`), `2.49e-12` (`stdPop`) | `PARITY_VERIFIED` |
| `trend_filter_4h` (`L215-233`) & `_closed_4h_regime` (`L236-279`) | [`deltaAggregateClosed4h`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/macro-cost.ts#L17), [`deltaTrendFilter4h`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/macro-cost.ts#L100), [`deltaClosed4hRegime`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/macro-cost.ts#L174) | Closed 4h bar is visible iff `bar.closeTimeMs >= 4hOpenMs + 4h`; incomplete trailing 4h buckets dropped; `45m` (non-divisible into `240m`) throws unless true `1m`-derived `bars4h` provided; strict `-1ms`/exact/`+1ms` parity verified across all `9` timeframes | `12,312` macro outputs across `9` timeframes | `0` (`gates` & `close4h`), `2.18e-11` (`4h EMAs`) | `0` (`gates`), `5.04e-16` (`4h EMAs`) | `PARITY_VERIFIED` |

---

## 3. All `36` Delta Strategy Entries Mapped to Phase 2 Mathematical Helpers

Phase 2 fulfills **100%** of the mathematical indicator and causal macro-filter prerequisites for all **`29` Delta custom rules** and **`7` Delta built-in strategies** (`36` planned entries total). Every entry below remains **`PLANNED_TEMPLATE`** (non-executable) in [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts) until Phases 3–5 rule-level verification.

### 3.1 Delta `29` Custom Rules (`strategies.py:L557-L1671`)

| # | Catalog ID (`sourceRuleId`) | Phase Target | Phase 2 Indicators Required | Cost / Macro Gates Used |
|---|---|---|---|---|
| 1 | `liquidity_sweep_sfp@2.0.0-delta` (`liquidity_sweep_sfp`) | P3 | `deltaDonchian`, `deltaAtr`, `deltaRvol`, `deltaRsi`, `deltaShift` | `deltaClosed4hRegime` (`100` opt), `deltaInlineCostGate` |
| 2 | `liquidity_sweep_mss@2.0.0-delta` (`liquidity_sweep_mss`) | P3 | `deltaDonchian`, `deltaAtr`, `deltaRvol`, `deltaCandleBodyRatio`, `deltaRollingAnyTrue`, `deltaShift` | `deltaClosed4hRegime` (`100` opt), `deltaInlineCostGate` |
| 3 | `bb_squeeze_adx@2.0.0-delta` (`bb_squeeze_adx`) | P3 | `deltaBollingerBands`, `deltaRollingQuantile`, `deltaEma`, `deltaAdx`, `deltaRollingMean` (vol), `deltaAtr`, `deltaCandleBodyRatio`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 4 | `bb_squeeze_quick_tp` | P4 | Same Phase 2 indicator primitives as `bb_squeeze_adx@2.0.0-delta` (`UI preset diff` reconciled separately) | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 5 | `vol_climax_reversal@2.0.0-delta` (`vol_climax_reversal`) | P3 | `deltaBollingerBands`, `deltaRvol(volMaPeriod)`, `deltaRsi`, `deltaEma`, `deltaAdx`, `deltaUpperWickRatio`, `deltaLowerWickRatio`, `deltaShift` | `deltaClosed4hRegime` (`100`), `deltaInlineCostGate` |
| 6 | `session_orb_breakout` | P4 | `deltaRollingMax`, `deltaRollingMin`, `deltaShift`, `deltaEma`, `deltaRvol`, `deltaRsi`, `deltaAtr` (UTC window check in rule layer) | None in source rule |
| 7 | `ema_macd_pullback` | P4 | `deltaEma`, `deltaMacd`, `deltaRsi`, `deltaAdx`, `deltaAtr` | None in source rule |
| 8 | `ema_cross` | P4 | `deltaEma`, `deltaRsi`, `deltaAtr`, `deltaShift` | None in source rule |
| 9 | `delta_supertrend` (`supertrend`) | P4 | `deltaSupertrend`, `deltaEma`, `deltaRsi`, `deltaAdx`, `deltaAtr`, `deltaShift` | None in source rule |
| 10 | `rsi_reversal` | P4 | `deltaRsi`, `deltaEma`, `deltaAtr`, `deltaShift` | None in source rule |
| 11 | `bollinger_breakout` | P4 | `deltaBollingerBands`, `deltaRollingQuantile`, `deltaEma`, `deltaRollingMean` (vol), `deltaAtr`, `deltaShift` | None in source rule |
| 12 | `macd_cross` | P4 | `deltaMacd`, `deltaEma`, `deltaRsi`, `deltaAtr`, `deltaShift` | None in source rule |
| 13 | `supertrend_ema_pullback` | P4 | `deltaSupertrend`, `deltaEma`, `deltaRsi`, `deltaAdx`, `deltaRollingMean` (vol), `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`emaCustom` + `200`), `deltaInlineCostGate` |
| 14 | `donchian_adx_breakout` | P4 | `deltaDonchian`, `deltaRollingQuantile`, `deltaEma`, `deltaAdx`, `deltaRollingMean` (vol), `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 15 | `ema_swing_4h` | P4 | `deltaEma`, `deltaDonchian`, `deltaRsi`, `deltaAdx`, `deltaRollingMean` (vol), `deltaAtr`, `deltaShift` | `deltaInlineCostGate` |
| 16 | `keltner_momentum` | P4 | `deltaKeltnerChannels`, `deltaBollingerBands`, `deltaRollingQuantile`, `deltaRollingAnyTrue`, `deltaMacd`, `deltaEma`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 17 | `ema_pullback_scalp` | P4 | `deltaEma`, `deltaRsi`, `deltaAdx`, `deltaRollingMean` (vol), `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 18 | `bb_rsi_snapback` | P4 | `deltaBollingerBands`, `deltaRsi`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200` opt), `deltaInlineCostGate` |
| 19 | `vwap_st_burst` | P4 | `deltaSupertrend`, `deltaRolling24hVwap` (`wBars = max(4, round(1440 / htfMin))`), `deltaEma`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 20 | `scalp_vwap_ema` | P5 | `deltaEma`, `deltaUtcDayVwap`, `deltaRsi`, `deltaAdx`, `deltaDonchian`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200` opt), `deltaInlineCostGate` |
| 21 | `scalp_rsi4_bb` | P5 | `deltaBollingerBands`, `deltaRsi`, `deltaEma`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`100` opt), `deltaInlineCostGate` |
| 22 | `scalp_vol_burst` | P5 | `deltaDonchian`, `deltaRollingQuantile`, `deltaEma`, `deltaAdx`, `deltaRollingMean` (vol), `deltaCandleBodyRatio`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 23 | `scalp_ema_ribbon` | P5 | `deltaEma` (4-ribbon), `deltaMacd(8,21,5)`, `deltaRsi`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 24 | `meme_liq_snapback` | P5 | `deltaBollingerBands`, `deltaDonchian`, `deltaRsi`, `deltaUpperWickRatio`, `deltaLowerWickRatio`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`100`), `deltaInlineCostGate` |
| 25 | `meme_pump_ignition` | P5 | `deltaBollingerBands`, `deltaRollingMin` (15-bar min bw), `deltaDonchian`, `deltaRollingMean` (vol), `deltaAdx`, `deltaCandleBodyRatio`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 26 | `alt_ema_wave` | P5 | `deltaEma`, `deltaUtcDayVwap`, `deltaRsi`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 27 | `vol_obv_breakout` | P5 | `deltaObv` (`obv` + `deltaFirstValueEwm` `obvEma`), `deltaDonchian`, `deltaRvol`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 28 | `vol_vwap_expansion` | P5 | `deltaUtcDayVwap`, `deltaEma`, `deltaRvol`, `deltaDonchian`, `deltaAdx`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |
| 29 | `vol_dryup_breakout` | P5 | `deltaRollingMean` (shifted dry-up volume), `deltaRollingAllTrue` / shifted rolling volume ratio, `deltaRvol`, `deltaDonchian`, `deltaAdx`, `deltaCandleBodyRatio`, `deltaAtr`, `deltaShift` | `deltaClosed4hRegime` (`200`), `deltaInlineCostGate` |

### 3.2 Delta `7` Built-In Fixed Strategies (`strategies.py:L339-L505`)

| # | Catalog ID | `strategies.py` Ref | Phase Target | Phase 2 Indicators Required |
|---|---|---|---|---|
| 30 | `supertrend_ema_rsi` | `L339-358` | P5 | `deltaSupertrend(10,3)`, `deltaEma(200)`, `deltaEma(21)`, `deltaRsi(14)`, `deltaAdx(14)`, `deltaAtr(14)`, `deltaShift` |
| 31 | `bollinger_volume_breakout` | `L361-374` | P5 | `deltaBollingerBands(20,2)`, `deltaRollingQuantile(60,0.6)`, `deltaRollingMean(20)` (vol), `deltaEma(50)`, `deltaAtr(14)`, `deltaShift` |
| 32 | `vwap_ema_pullback` | `L377-396` | P5 | `deltaEma(9/21/50)`, `deltaUtcDayVwap`, `deltaRsi(14)`, `deltaAtr(14)`, `deltaShift` |
| 33 | `donchian_atr_breakout` | `L399-411` | P5 | `deltaDonchian(20)`, `deltaEma(200)`, `deltaAdx(14)`, `deltaRollingMean(20)` (vol), `deltaAtr(14)`, `deltaShift` |
| 34 | `ema_macd_trend` | `L414-430` | P5 | `deltaEma(21/55/200)`, `deltaMacd(12,26,9)`, `deltaRsi(14)`, `deltaAtr(14)`, `deltaShift` |
| 35 | `keltner_squeeze_momentum` | `L439-464` | P5 | `deltaKeltnerChannels(20,14,1.5)`, `deltaBollingerBands(20,2)`, `deltaRollingQuantile(100,0.25)`, `deltaRollingAnyTrue`, `deltaEma(100)`, `deltaRsi(14)`, `deltaAdx(14)`, `deltaAtr(14)`, `deltaShift` |
| 36 | `supertrend_donchian_trend` | `L467-480` | P5 | `deltaSupertrend(10,3)`, `deltaDonchian(15)`, `deltaEma(100)`, `deltaAtr(14)`, `deltaShift` (with explicit flip `exit_signal` derived from `stDirection` in Phase 5) |
