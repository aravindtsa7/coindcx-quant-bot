# Backtest Execution & Diagnostics Parity (Phase 6 — Stages E–F)

## 1. Scope & Architecture

Phase 6 wires all **36 parity-verified Delta strategies** (29 custom rules + 7 Delta built-ins) alongside the **10 CoinDCX existing strategies** (46 total catalog strategies) into [`PracticalBacktestRunner`](file:///c:/TSA/coindcx-quant-bot-clean/src/integration/coindcx/live/practical-backtest-runner.ts) and [`scripts/run-backtest.ts`](file:///c:/TSA/coindcx-quant-bot-clean/scripts/run-backtest.ts), using server-authoritative parameter validation and alias mapping via [`practical-backtest-delta-adapter.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/integration/coindcx/live/practical-backtest-delta-adapter.ts) and [`strategy-catalog.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts).

All Phase 8 (`src/indicators/**`), Phase 9 (`src/backtest/**`), Phase 10 frozen definitions, Phase 13 (`src/risk/**`), M2–M4 boundaries, and Phase 17–18B live execution boundaries remain untouched. Live execution remains strictly **`LIVE LOCKED`**, and CoinDCX leverage remains bounded to **`1x–20x`**.

---

## 2. Execution & Accounting Parity Matrix (`PracticalBacktestRunner` vs Delta `backtester.py`)

| Capability | CoinDCX Legacy / Default | Delta Parity Mode / Phase 6 Support | Implementation Notes |
|---|---|---|---|
| **Strategy Catalog Coverage** | 10 existing CoinDCX strategies | **46 strategies** (10 CoinDCX + 29 Delta custom + 7 Delta built-ins) | Validated with `assertTemplateOfflineEvaluatable`, `normalizeStrategyParameterAliases` (`snake_case` & `camelCase`), and `validateCatalogParameters` |
| **Warmup-Before-Window Separation** | Indicator warmup consumed inside `bars` | `warmupLookbackBars` / `historyStartMs` loaded before `fromMs` | Strictly **zero** entries, fills, PnL, or blocked diagnostics prior to `evaluationStartMs`; signal on final warmup close (`closing === fromMs`) acts at `fromMs` open |
| **Fee Modes (`feeMode`)** | Single `fillLiquidity` (`MAKER` / `TAKER`) | `'taker' \| 'taker_maker_tp' \| 'maker' \| 'maker_maker'` + 18% GST | `taker`: taker entry & exits; `taker_maker_tp`: taker entry/non-TP, maker TP; `maker`: maker entry & TP, taker other exits; `maker_maker`: maker entry & TP + **no slippage on entry or TP** (in `RISK_PERCENT` sizing, TS computes actual `entrySlip + adverseStop * stopFeeRate + stopSlip` whereas Python `backtester.py:394` uses `sl * stopFeeRate + (entry + sl) * s`) |
| **Explicit `exitSignal` (`XSIG`)** | Opposite direction / zero-signal only | Dedicated `exitSignal` (`1` closes LONG, `-1` closes SHORT) recorded as `'XSIG'` | Tested via `supertrend_donchian_trend`; active when `exitOnOppositeSignal: true` |
| **Signal-Exit Timing** | `BAR_CLOSE` (exits at bar close `t + step`, cooldown `>0` defers same-bar re-entry) | Configurable `'BAR_CLOSE' \| 'NEXT_OPEN'` | Under `'NEXT_OPEN'`, `XSIG` / `OPP` (`TARGET_CHANGE`) / `SIGNAL_EXIT` execute at the next HTF bar open (`t + step`) with `nextEntryTimeMs = barOpen + (1 + cooldownBars) * step`, matching `backtester.py` |
| **Daily Loss Circuit Breaker** | None (`0` = disabled) | `maxDailyLossPct` MTM breaker on 1m closes (`DAILY` forced exit) | Tracks UTC day-start MTM equity (`dayStartEquity`); if `equity <= dayStartEquity * (1 - maxDailyLossPct / 100)`, closes open position with `'DAILY'` and halts entries until next UTC day (`dailyBreakerKind: 'BACKTEST_MTM_EQUITY_BREAKER'`, strictly distinct from M7 realized daily loss) |
| **Stop vs Liquidation Priority** | Liquidation checked before SL/TP (`slBeforeLiquidation: false`) | Optional `slBeforeLiquidation: true` parity toggle | When `true`, SL tighter than liquidation price triggers before intrabar liquidation (unless open already gapped past liquidation) |
| **Inline Walk-Forward Sub-Windows** | External matrix/validation runner only | Optional `walkForwardWindows` (`2..12`) | Evaluates contiguous chronological splits with shared warmup history inside `report.walkForward` without mutating primary `trades`, `summary`, or `equityCurve` |
| **Diagnostics Counters** | `SKIPPED_MIN_NOTIONAL`, `INSUFFICIENT_MARGIN` | Full counters + `filterRejections` map | Preserves legacy keys while adding `signals`, `skippedInPosition`, `skippedCooldown`, `skippedMargin`, `skippedDailyHalt`, `skippedMinNotional`, `skippedRiskBudget`, `skippedAtrWarmup`, `skippedCostGate`, `dailyHalts`, `dailyBreakerKind`, and `filterRejections` |
| **Leverage & Research Safety** | `1x–20x` isolated margin, `liveLocked: true` | Preserved (`1x–20x` max, `ISOLATED`, `liveLocked: true`) | Higher leverage or live authority remains structurally refused |

---

## 3. Provider Capability Boundaries (`UNSUPPORTED_PROVIDER_CAPABILITY`)

CoinDCX public historical REST endpoints do not provide historical 8h funding rates or historical 1m mark-price candles. Phase 6 refuses silent approximation in two explicit ways:

1. **Every backtest report** includes `unsupportedProviderCapabilities` listing:
   - `HISTORICAL_8H_FUNDING_FEED` (`UNSUPPORTED_PROVIDER_CAPABILITY` / `UNAVAILABLE_UNVERIFIED_DATASET`)
   - `MARK_PRICE_1M_TRIGGERS` (`UNSUPPORTED_PROVIDER_CAPABILITY` / `UNAVAILABLE_UNVERIFIED_DATASET`)
2. **Configuration refusal**:
   - Setting `fundingMode: 'HISTORICAL_8H'` explicitly throws `UNSUPPORTED_PROVIDER_CAPABILITY`.
   - Setting `triggerSource: 'MARK'` explicitly throws `UNSUPPORTED_PROVIDER_CAPABILITY`.
   - Fixed-rate modeled funding (`fundingMode: 'MODELED_FIXED_BPS'`) continues to require explicit configuration and is clearly labeled (`Modeled @ X bps/8h`).

---

## 4. Warmup, Cooldown, and `signalExitTiming` Contract

- **`BAR_CLOSE` (CoinDCX Default)**:
  - Entry signals closing at `t + tf` enter at the open of the bar starting at `t + tf`.
  - Strategy exits (`TARGET_CHANGE`, `SIGNAL_EXIT`, `XSIG`) closing at `t + tf` exit at the close price of bar `[t, t + tf)`, preserving full backward compatibility with all existing CoinDCX paper/research tests.
- **`NEXT_OPEN` (Delta `backtester.py` Parity Mode)**:
  - Both entry signals and explicit strategy exits (`XSIG`, `TARGET_CHANGE` / `OPP`, `SIGNAL_EXIT`) generated on closed HTF bar `[t, t + tf)` execute at the open of the 1m candle starting at `t + tf`.
  - Cooldown is anchored to the HTF bucket containing the exit (`barOpen + (1 + cooldownBars) * step`), ensuring an `XSIG` / `OPP` exit at `t + tf` does not immediately flip into a new position on the same candle open.
