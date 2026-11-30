# Delta-to-CoinDCX Parity Audit (Phase 1)

## 1. Repository, Branch & Reference Baseline

| Dimension | Target (`coindcx-quant-bot`) | Reference (`delta-futures-bot`) |
|---|---|---|
| **Local Workspace** | `C:\TSA\coindcx-quant-bot-clean` | `C:\TSA\delta-futures-bot` |
| **Remote URL** | `https://github.com/aravindtsa7/coindcx-quant-bot` | `https://github.com/aravindtsa7/delta-futures-bot` |
| **Branch** | `feature/m2-w1-limiter-scheduler` | `main` |
| **Pinned Commit** | `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9` | `956adbc6c7e6ca313d00678e89bf6436312e6d65` |
| **Role of Reference** | Authoritative target codebase | **Commit `956adbc`:** strategy math & execution reference.<br>**Local uncommitted UI diff:** approved Advanced Settings drawer layout reference. |

### Approved Local Delta UI Reference Fingerprints (`C:\TSA\delta-futures-bot`)
The local Delta working tree contains uncommitted UI changes over `956adbc` (`4` tracked files modified: `+888 / -147`; untouched by CoinDCX Phase 1):
- `static/index.html` SHA-256: `206a6da569425f968cd2efbaa6113aea0c1a5e11029518972a6ceddd9cd679b5` — converts `#advancedSettingsDrawer` from modal `<dialog>` (`aria-haspopup="dialog"`) to inline collapsible `<section id="advancedSettingsDrawer" class="advanced-settings" hidden>`.
- `static/styles.css` SHA-256: `96dc926e5a42aaacbc0896926b527adc3c52169b612182c970005b4435db4233` — responsive inline drawer & terminal layout adjustments (`@media (min-width: 1101px) { #labView { grid-template-columns: 375px minmax(0, 1fr); } }`).
- `static/app.js` SHA-256: `d5625d6cdcba2e414b5d176b61688c208c23cf951e21ab279780f92d1c0f80ba` — inline drawer toggle (`closeSettings`, Escape-to-cancel snapshot restore) & chart `ResizeObserver`.

---

## 2. Corrections to Phase 0 Audit Findings

1. **Supported Timeframes**: [practical-backtest-runner.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/integration/coindcx/live/practical-backtest-runner.ts#L19,L141) supports **9 distinct timeframes**: `1m`, `3m`, `5m`, `15m`, `30m`, **`45m`**, `1h`, `2h`, `4h` (`timeframeResolution` `'1'|'3'|'5'|'15'|'30'|'45'|'60'|'120'|'240'`).
2. **Backtest Engine Identities (`src/backtest/` vs `practical-backtest-runner.ts`)**:
   - The dashboard and `scripts/run-backtest.ts` use `HistoricalStrategySession`, `VirtualFillBook`, and `PracticalBacktestRunner` defined in [practical-backtest-runner.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/integration/coindcx/live/practical-backtest-runner.ts#L148-L598).
   - **Phase 9 Core Engine (`src/backtest/`, 12 files — Protected & Untouched)**:
     - Files: `accounting.ts` (`BacktestAccountingLedger`), `canonical-json.ts` (`canonicalJson`, `sha256CanonicalJson`, `updateCanonicalEventHash`), `dataset.ts` (`PagedBacktestDatasetSource`, `InMemoryBacktestDatasetSource`), `decimal.ts` (`BacktestCalcDecimal`, `BacktestDecimal`), `engine.ts` (`BacktestEngine`), `errors.ts` (`BacktestError`), `event-ledger.ts` (`BacktestEventLedger`, `InMemoryBacktestSink`), `immutable.ts` (`deepFreeze`, `ImmutableReadonlyMap`), `index.ts`, `instrument.ts`, `manifest.ts` (`PHASE9_ENGINE_SEMANTIC_VERSION = '9.0.0'`, `normalizeBacktestInputs`), `types.ts`.
     - Production call graph: `src/ranking/{identity,numeric,policy}.ts` and `src/risk/canonical.ts` and `src/research/research-validation/{approval-authority,deflated-sharpe,evidence-collector,executor,metrics}.ts` import Phase 9 decimal/canonical/types primitives. Dashboard code imports `practical-backtest-runner.ts`, NOT `src/backtest/engine.ts`.
3. **Strategy Catalog Structure & Versioned Distinctions**: No flat `42`-strategy total is hardcoded. The versioned contract in [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts) explicitly separates:
   - `10` existing CoinDCX strategy implementations (`4` frozen Phase 10, `2` classic research, `4` v1 futures-event),
   - `4` planned `2.0.0-delta` parity revisions for the overlapping futures-event families,
   - `25` planned Delta custom rules (including `delta_supertrend` preserving Delta `sourceRuleId: 'supertrend'`),
   - `7` planned Delta built-in strategies,
   - Plus explicit metadata flags distinguishing shared algorithms (`bb_squeeze_quick_tp` -> `bb_squeeze_adx`) from independent preset verification requirements.
4. **M2 Pacing & Telemetry Semantics (`scripts/practical-read-runtime.ts` & `scripts/run-coindcx-bot.ts`)**:
   - Account coordinator (`policy: 'SMOKE'`): `1` start/sec, `20` starts/min, `concurrency: 1` ([run-coindcx-bot.ts](file:///c:/TSA/coindcx-quant-bot-clean/scripts/run-coindcx-bot.ts#L79-L90)).
   - Public market data coordinator (`policy: 'PUBLIC_MARKET_DATA'`): `8` starts/sec, `480` starts/min, `concurrency: 1`.
   - `pacing.concurrency: 2` in [practical-read-runtime.ts](file:///c:/TSA/coindcx-quant-bot-clean/scripts/practical-read-runtime.ts#L36) represents the **intentional aggregate process concurrency (`1` account + `1` public = `2` total concurrent start slots)** consumed by the UI KPI (`r.inFlight / pacing.concurrency`) in [execution.js](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/execution.js#L175). These are **local pacing policies**, not verified exchange quotas.
5. **Provider Capabilities Wording**: Historical `1m` mark-price candles and historical `8h` funding-rate feeds are **unavailable/unverified in the current local CoinDCX implementation** (`UNAVAILABLE_UNVERIFIED_DATASET`). No claim is made about whether CoinDCX's upstream exchange APIs could provide them cleanly without authorized provider probes.
6. **Retained `.local/backtest-reports/` Classification**: The `43` files are **`33` `bt-*.json` backtest reports** plus **`10` paired `bt-*.integrity.json` SHA-256 manifests** (33 runs, not 43 unique runs).

---

## 3. Protected Inventory & Phase 1 Narrow Modification Allowlist

### 3.1 `src/integration/coindcx/live/` (20 Files — 19 Strictly Protected, 1 Narrowly Allowlisted)
- **Strictly Protected (19 files, untouched)**: `endpoints.ts`, `futures-strategies.ts`, `mutation-budget-ports.ts`, `mutation-transport.ts`, `order-gateway.ts`, `practical-account-coordinator.ts`, `practical-bot-evaluation.ts`, `practical-bot-orchestrator.ts`, `practical-bot-shadow-risk.ts`, `practical-credential-sources.ts`, `practical-shadow-runtime.ts`, `production-runtime.ts`, `reconciliation-evidence-adapter.ts`, `strategy-gates.ts`, `sync-read-adapter.ts`, `sync-read-campaign-preflight.ts`, `sync-read-campaign.ts`, `sync-stream-adapter.ts`, `wire-schemas.ts`.
- **Other Protected Boundaries (Untouched)**: `src/integration/coindcx/rate-limit/**` (M2), `src/execution/live/**` (M3, M4, P17, P18, P18B), `src/indicators/**` (P8), `src/backtest/**` (P9), `PHASE10_STRATEGY_DEFINITIONS` & existing 10 strategy kernels (`src/strategies/implementations/**`), `src/research/**` (P11–12), `src/risk/**` (P13 M7), `src/ranking/**` (P15), `src/dashboard/**` (P18/42 screens), all `14` migrations + `migration_lock.toml` in `prisma/migrations/**`, `.env`, `.local/**`, and `C:\TSA\delta-futures-bot`.

### 3.2 Narrow Phase 1 Modification Allowlist
1. [practical-backtest-runner.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/integration/coindcx/live/practical-backtest-runner.ts#L255-L258) — type-only ESLint fix replacing unused runtime `positionFields` array with `type FuturesPositionField`. Zero runtime change.
2. [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts) — pure domain versioned strategy catalog & signal schema contract (strictly free of order/leverage/margin vocabulary to satisfy `real-indicators-and-boundary.test.ts`).
3. [research-capabilities.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/adapters/research-capabilities.ts) — capability disclosures, 1–20x ceiling, unavailable dataset statuses, and reserved execution-config separation guard.
4. [index.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/index.ts) — exports `./core/strategy-catalog` and `./adapters/research-capabilities`.
5. [strategy-catalog.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/strategy-catalog.test.ts) — Phase 1 catalog & preservation unit tests.
6. `docs/DELTA_COINDCX_PARITY_AUDIT.md`, `docs/DELTA_STRATEGY_PORT_MATRIX.md`, `docs/RESEARCH_LAB_UPGRADE_DESIGN.md`, `docs/PHASE1_VERIFICATION_REPORT.md`.

---

## 4. Existing Functionality & Feature Parity Summary

| Capability | CoinDCX Current Status | Classification | Notes |
|---|---|---|---|
| **Core 10 CoinDCX strategies** | `4` Phase 10 + `2` research + `4` futures-event v1 | `EXISTING_IMPLEMENTATION` | `4` futures-event v1 strategies marked `IMPLEMENTED_PARITY_UNVERIFIED` pending Phase 3 `2.0.0-delta`. |
| **Delta 29 custom rules + 7 built-ins** | Metadata registered as `PLANNED_TEMPLATE` | `PLANNED_TEMPLATE` | Non-executable in Phase 1; ported in Phases 3–5. |
| **9 timeframes (`1m..4h` incl. `45m`) + 1m intrabar replay** | Live in `PracticalBacktestRunner` | `EXISTING_VERIFIED` | Protected `1x–20x` isolated margin ceiling enforced. |
| **Daily loss circuit breaker / Fee modes / Warmup separation / Full blocked-entry diagnostics** | Missing or partial in `PracticalBacktestRunner` | `MISSING` / `PARTIAL` | Planned for Phase 6 under CoinDCX default + versioned research policies. |
| **Mark-price triggers & Historical 8h funding feed** | Trade OHLCV & `EXCLUDED`/`MODELED_FIXED_BPS` only | `UNAVAILABLE_UNVERIFIED_DATASET` | Unavailable/unverified in current implementation; never fabricated. |
| **2-Column Research Lab, Inline Collapsible Drawer, Offline Candlestick Chart, Curated Saved Results** | Design proposal only (`42` existing screens preserved) | `PROPOSAL` (Phases 7–8) | Local Delta uncommitted UI is approved visual reference. |

---

## 5. Indicator Gap Analysis (Phase 2 Plan Only)

- **Protected Phase 8 (`src/indicators/`, Decimal)**: Remains untouched (`TrueRange` `TR[0]=H-L`, `SuperTrend` init `'DOWN'`, `Donchian` inclusive).
- **Existing `strategy-gates.ts` (`number`)**: Already provides Delta-aligned `sma`, `ema` (SMA-seeded), `rma`, `trueRange` (`TR[0]=null`), `atr`, `rsi`, `adx`, `bollingerBands` (`ddof=0`), `bandwidthPercentile`, `donchian` (exclusive), `rvol`, `candleBodyRatio`, `utcDayVwap`, `rolling24hVwap`, `aggregateClosed4h`, `macroTrendGates`, `costGate`.
- **Missing for Phase 2 (`delta-indicators.ts`)**:
  1. `deltaSuperTrend` (`TR[0]=null`, `direction = +1.0` init) — must NOT reuse Phase 8 `SuperTrendKernel`.
  2. `macd` in `strategy-gates.ts` supporting `(12,26,9)` and `(8,21,5)`.
  3. `keltnerChannels` (`EMA(close, n) +/- k * ATR(atr_n)`).
  4. `obv` + `obvEma` (**first-value seeded EWM** with `min_periods=span` masking, NOT SMA-seeded).
  5. Bar-count 24h rolling VWAP (`w_bars = max(4, round(1440/htf_min))`, `min_periods=4`) for `vwap_st_burst`.
  6. Dynamic closed 4h EMA (`ema_4h`) for `supertrend_ema_pullback`.
  7. Shifted rolling `min/max/mean` with explicit `min_periods`.

---

## 6. Execution Policy & Baseline Investigation

- **Execution Policy Restrictions**: CoinDCX default policy remains default; Delta behaviors are explicitly versioned; **no unrestricted `slBeforeLiquidation` toggle**; **no weakening of M7 risk or liquidation safeguards**; **no forced min-one-lot exceeding strict risk caps**; **`20x` ceiling preserved**; chronological sub-window summaries are never labeled true walk-forward optimization; **no third backtest engine** is created.
- **3 Pre-Existing Test Failures (`15` tests) & `37` ESLint Warnings**: Full isolated reproduction, root causes (`schemaEnvPath` embedded in local `.prisma/client/index.js` + Windows sandbox `EPERM` on `symlinkSync`/`link`), and lint analysis are documented in [PHASE1_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE1_VERIFICATION_REPORT.md).
- **Rollback**: Commit `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9` is the clean restore anchor; additive files in `src/strategies/core/strategy-catalog.ts` and `docs/` can be cleanly reverted without affecting any protected boundary or `.local/` state.

---

## 7. Phase 2 Addendum — Delta Mathematical Indicator Layer (2026-11-25)

- **Resolved Indicator Parity Modules**: Added pure IEEE-754 TypeScript Delta indicators under `src/strategies/core/delta-indicators/` (re-exported via [delta-indicators.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators.ts) and [src/strategies/index.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/index.ts#L13)) covering all `29` Delta custom rules and `7` built-in strategies without modifying Phase 8 `src/indicators/**` or existing CoinDCX `strategy-gates.ts`.
- **Verified Edge Semantics**: Confirmed `_seeded_ewm` internal-null weight decay (`(1 - alpha)^(gap + 1)`), `deltaFirstValueEwm` (`obv_ema` matching Pandas `ewm(..., adjust=False, ignore_na=False)`), `deltaTrueRange` (`tr[0]=null`), `deltaSupertrend` (`direction=+1` / `final_lower` seed), `deltaRsi` flat/extreme handling (`50`/`100`/`0`), `deltaAdx` zero-ATR `null` handling, zero-range null candle ratios, negative-shift lookahead refusal (`LOOKAHEAD_SHIFT_FORBIDDEN`), strict `-1ms`/exact/`+1ms` closed-`4h` visibility boundaries, and `45m` non-fabricating `bars4h` enforcement.
- **Phase 2 Parity Evidence**: See [DELTA_INDICATOR_PARITY_MATRIX.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_INDICATOR_PARITY_MATRIX.md) and [PHASE2_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE2_VERIFICATION_REPORT.md). Full offline unit + architecture verification recorded `326/329` passing files (`6,755/6,770` passing tests, `+15` new parity tests, `0` regressions; `15` pre-existing Prisma/Windows-sandbox baseline failures unchanged). All `36` Delta-derived catalog templates remain `PLANNED_TEMPLATE` (`LIVE_TRADING_STATUS: LOCKED`).

---

## 8. Phase 3 Addendum — Four Versioned Delta Strategies & Signal Parity (2026-11-25)

- **Delivered Strategies**: Implemented isolated offline-only `2.0.0-delta` modules under `src/strategies/implementations/delta/` (`liquidity_sweep_sfp@2.0.0-delta`, `liquidity_sweep_mss@2.0.0-delta`, `vol_climax_reversal@2.0.0-delta`, `bb_squeeze_adx@2.0.0-delta`) reusing the Phase 2 Delta indicator foundation plus O(1)-per-bar incremental streaming evaluators and collision-free `DELTA_V2_STRATEGY_DEFINITIONS`.
- **Legacy Preservation Proven**: All `10` original CoinDCX `v1.0.0` implementations (`4` Phase 10 frozen + `2` research + `4` futures-event v1), `PHASE10_STRATEGY_DEFINITIONS`, and `RESEARCH_STRATEGY_DEFINITIONS` remained byte-for-byte unchanged and deterministically locked via [original-ten-regression.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/original-ten-regression.test.ts).
- **Signal Parity Proven**: Across `14` deterministic Python fixture scenarios (`1,832` closed bars, positive LONG & SHORT signals for every rule), `rawCondLong/Short`, `condLong/Short`, external `apply_entry_filters`, and edge-triggered `signal` recorded `0` mismatches, and `batch === 1-bar incremental === multi-chunk incremental`. See [DELTA_FOUR_STRATEGY_SIGNAL_PARITY.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_FOUR_STRATEGY_SIGNAL_PARITY.md) and [PHASE3_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE3_VERIFICATION_REPORT.md). Full suite recorded `328/331` files passing (`6,775/6,790` tests passed, `+2` files / `+20` passing tests over Phase 2, `0` new regressions, `15` pre-existing untouched baseline failures unchanged).

---

## 9. Phase 4A Addendum — Preflight Hardening & Seven Offline Delta Custom Strategies (2026-11-25)

- **Mandatory Preflight Hardening ([signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts))**: Resolved direct `StreamingClosed4hRegime.update()` malformed-candle acceptance (Reproduction A), historical rewind acceptance (Reproduction B), and mutable `MacroRegimeFlags` state aliasing (Reproduction C) via pre-mutation `assertValidSingleDeltaCandle` ordering/OHLCV/alignment validation, cloned `#lastEvaluatedCandle` state custody, and frozen `MacroRegimeFlags` returns ([delta-preflight-4a.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-preflight-4a.test.ts)).
- **Delivered Phase 4A Strategies**: Implemented offline-only `ema_cross`, `delta_supertrend` (Python `supertrend`), `rsi_reversal`, `bollinger_breakout`, `macd_cross`, `ema_macd_pullback`, and UTC-strict `session_orb_breakout` under `src/strategies/implementations/delta/`, extended shared parameter contracts in [delta-parameter-contracts.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-parameter-contracts.ts), and updated ONLY those `7` entries in [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts) (`10` existing / `11` offline Delta / `25` planned Delta).
- **Parity & Baseline Verification**: Verified `0` mismatches across all `63` Phase 4A scenarios (`18,658` bars, `183` LONG, `131` SHORT) and all `51` retained Phase 3 scenarios (`13,258` bars, `45` LONG, `42` SHORT), plus `47/47` strategy+architecture suites (`1,034/1,034` tests) and full suite `332/335` passing files (`6,896/6,911` passing tests; only the `15` pre-existing baseline failures reproduced). See [DELTA_PHASE4A_SIGNAL_PARITY.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_PHASE4A_SIGNAL_PARITY.md) and [PHASE4A_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE4A_VERIFICATION_REPORT.md).

---

## 10. Phase 4B Addendum — Eight Advanced Delta Custom Strategies & Verification Hardening (2026-11-25)

- **Delivered Strategies**: Implemented offline-only `bb_squeeze_quick_tp` (reusing [bb-squeeze-adx.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bb-squeeze-adx.ts) kernel cleanly), `supertrend_ema_pullback`, `donchian_adx_breakout`, `ema_swing_4h`, `keltner_momentum`, `ema_pullback_scalp`, `bb_rsi_snapback`, and `vwap_st_burst` (`UNSUPPORTED_VWAP_INITIAL_INTERVAL_GAP` atomic guard on bar `0->1` while matching Python on later gaps under `ALLOW_GAPS`), plus `StreamingKeltnerChannels`, `StreamingRolling24hVwap`, and `createMacroAwareOfflineIncrementalRunner` with cached macro source reuse.
- **Verification Hardening**: Replaced silent undefined-indicator returns with strict `assertMandatoryIndicatorSeriesClose` assertions distinguishing mandatory, conditional, and intentionally omitted diagnostic series (`keltner_momentum` unused `rsi14`, etc.). Promoted ONLY those `8` Phase 4B entries in [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts) (`10` active / `19` offline Delta across `18` unique kernels / `17` planned).
- **Parity & Baseline Verification**: Verified `0` final/signal/incremental mismatches across all `73` Phase 4B scenarios (`22,040` bars, `127` LONG, `141` SHORT) and all `114` retained Phase 3/4A scenarios (`31,916` bars, `401` signals), plus `48/48` strategy+architecture suites (`1,049/1,049` tests), `12/12` indicator/backtest/live boundary suites (`218/218` tests), and full suite `333/336` passing files (`6,911/6,926` passing tests; only the `15` pre-existing baseline failures reproduced). See [DELTA_PHASE4B_SIGNAL_PARITY.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_PHASE4B_SIGNAL_PARITY.md) and [PHASE4B_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE4B_VERIFICATION_REPORT.md).


---

## 11. Phase 5 Addendum — Remaining Ten Custom Rules & Seven Delta Built-In Strategies (2026-11-30)

- **Delivered Custom Rules (10)**: Implemented offline-only `scalp_vwap_ema`, `scalp_rsi4_bb` (4h EMA100 gate), `scalp_vol_burst`, `scalp_ema_ribbon` (`MACD(8,21,5)`), `meme_liq_snapback` (4h EMA100 gate + prior-bar wicks + zero-range NaN safety), `meme_pump_ignition`, `alt_ema_wave`, `vol_obv_breakout` (first-value-seeded `OBV_EMA` + `dc_period` 1–2 validation), `vol_vwap_expansion`, and `vol_dryup_breakout` (`min_periods=2` prior mean + 4-bar `rolling(4,1)` window), backed by `StreamingUtcDayVwap`, `StreamingObv`, and `StreamingRvol` in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts).
- **Delivered Delta Built-Ins (7)**: Implemented `supertrend_ema_rsi`, `bollinger_volume_breakout`, `vwap_ema_pullback`, `donchian_atr_breakout`, `ema_macd_trend`, `keltner_squeeze_momentum`, and `supertrend_donchian_trend` (with dedicated `exitSignal` / `EXIT_LONG_EVENT` / `EXIT_SHORT_EVENT` / `requestsPositionExit` semantics) in [delta-builtins.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/delta-builtins.ts).
- **Catalog Promotion (ONLY Phase 5 Entries)**: Updated ONLY the `17` Phase 5 entries in [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts) (`10` CoinDCX existing / `36` offline Delta / `0` planned, `coindcxDefaultPolicy: false`).
- **Verification**: Verified `0` Python parity mismatches across `55` Phase 5 scenarios (`27,960` bars, `358` LONG, `284` SHORT, `6` EXIT_LONG, `6` EXIT_SHORT) and all `9` timeframes (`1, 3, 5, 15, 30, 45, 60, 120, 240`). See [PHASE5_VERIFICATION_REPORT.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/PHASE5_VERIFICATION_REPORT.md).
