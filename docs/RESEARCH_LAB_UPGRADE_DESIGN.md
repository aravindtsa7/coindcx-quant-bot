# CoinDCX Research Lab Upgrade Design (Phase 1 Proposal)

> **PROPOSAL NOTICE**: This document is a forward-looking **architecture and UX design proposal** produced in Phase 1. It is **NOT evidence of implemented UI, indicator, backtest, saved-result, or paper-trading functionality**. All target work below requires explicit user authorization starting from Phase 2 onward.

---

## 1. Confirmed Design Decisions & Hard Non-Negotiables

1. **Inline Collapsible Advanced Settings Drawer**: Adopt the local Delta working-tree layout (`<button id="openAdvancedSettings" aria-expanded="false" aria-controls="advancedSettingsDrawer">` + inline collapsible `<section id="advancedSettingsDrawer" hidden>` inside the setup rail) rather than the older `956adbc` modal `<dialog>`.
   - Reference artifacts (read-only): `C:\TSA\delta-futures-bot\static\{index.html,styles.css,app.js}` (SHA-256: `206a6da5...`, `96dc926e...`, `d5625d6c...`).
2. **SuperTrend Collision Resolution**: Preserve CoinDCX classic `supertrend` (`SUPERTREND@1.0.0`, Phase 8 ATR) completely unchanged; register Delta's composite rule as **`delta_supertrend`** with `sourceRuleId: 'supertrend'`.
3. **Hard CoinDCX Safety & Architecture Guardrails**:
   - Preserve all **42 dashboard screens**, `5` sidebar groups, `18` navigation links, English/Tamil localization ([ui-core.js](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/ui-core.js#L231-L240)), and strict **zero-CDN offline CSP** ([server.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/server.ts#L48-L49)).
   - **LIVE LOCKED**: Never add live-deployment controls, mutation routes, or bypasses of M2/M3/M4/P17/P18/P18B/M7 boundaries.
   - **Leverage Ceiling**: Strictly enforce `1x–20x` isolated margin (reject `>20x`).
   - **Zero Unprotected Mutations**: Keep Phase 8 (`src/indicators/**`), Phase 9 (`src/backtest/**`), `PHASE10_STRATEGY_DEFINITIONS`, and all `14` frozen Prisma migrations untouched.

---

## 2. Execution-Policy Boundaries & Restrictions (Design Locks)

These policy restrictions apply to all planned Phases 2–10:
1. **Default Execution Policy**: Preserve CoinDCX's current `PracticalBacktestRunner` policy (`ISOLATED` margin, 1m protection replay, close-bar signal exit timing, liquidation checked conservatively, GST & INR settlement) as the default.
2. **Versioned Research Policies**: Any Delta-aligned differences (e.g., `feeMode` `taker`/`taker_maker_tp`/`maker`/`maker_maker`, next-bar-open `OPP`/`XSIG` timing, warmup-before-window loading, daily loss circuit breaker `maxDailyLossPct`) must be opt-in under an explicitly versioned `executionPolicyVersion`, never silently mutating legacy reports.
3. **Liquidation & Safety**:
   - Do **NOT** expose an unrestricted `slBeforeLiquidation` toggle that weakens liquidation protection or M7 safety.
   - Strict risk caps (`RISK_PERCENT` sizing + `maxOrderNotionalInr`) must **NOT** allow a forced minimum-one-lot override exceeding approved risk.
4. **Unavailable Datasets**: `markPriceTriggers` and `historicalFundingFeed` remain explicitly marked `UNAVAILABLE_UNVERIFIED_DATASET` and disabled/disclosed in UI and API until verified CoinDCX datasets exist.
5. **Single Backtest Engine & Honest Walk-Forward**: Do **NOT** create a third backtest engine; extend `PracticalBacktestRunner` cleanly. Do **NOT** mislabel simple chronological result slices as genuine train/test walk-forward optimization (keep Train/OOS/Holdout validation distinct from inline sub-window summaries).

---

## 3. Target Architecture (Phases 2–10 Overview)

### 3.1 Indicator & Strategy Pipeline (Phases 2–5)
- `src/strategies/core/delta-indicators.ts`: Pure Delta-aligned `number` helpers (`deltaSuperTrend`, `macd`, `keltnerChannels`, `obv` + first-value-seeded `obvEma`, bar-count 24h VWAP, dynamic 4h EMA, shifted rolling min/max/mean).
- `src/strategies/implementations/delta/`: Modular strategy definitions (`v2.0.0-delta` for the 4 overlapping futures-event rules preserving `v1.0.0` untouched; `25` custom rules including `delta_supertrend`; `7` built-ins including `exitSignal` on `supertrend_donchian_trend`).
- Offline Python-vs-TypeScript fixture generator reading `C:\TSA\delta-futures-bot\strategies.py` outputs for bar-by-bar parity tests across bullish, bearish, sideways, volatile, and low-volume regimes.

### 3.2 Unified 2-Column Research Lab UI (Phase 8 Proposal)
- **Preserve Route Compatibility**: Upgrade `#backtest` into the unified 2-column Research Lab (mirroring Delta's `#labView` proportions: `375px` sticky setup rail + `minmax(0, 1fr)` workspace canvas) while keeping `#results` and `#ledger` deep-links functional and synchronized.
- **Left Setup Rail**: Strategy template selector (only executable, verified templates), Coin selector (`14` catalog / tracked coins), Timeframe (`1m..4h` incl. `45m`), Date range/bar presets, Capital INR, Leverage (`1x–20x`), Sizing (`FIXED_NOTIONAL`/`RISK_PERCENT`), Inline Collapsible `#advancedSettingsDrawer` (SL/TP/Trailing/BE@1R, Fee Mode, Funding Mode, Daily Loss Limit, Warmup, Cost Gate, 4h Macro Trend, plus explicit disabled badges for unavailable mark-price & historical funding), Run / Stop button.
- **Stale Preview Discipline**: Editing any setup or advanced control marks displayed KPIs/charts with an explicit stale-configuration banner and rejects out-of-order async responses.
- **Right Workspace**:
  - **KPI Ribbon**: Net P&L, Return %, Win Rate, Profit Factor (`N/D` when zero losing trades and zero or infinite PF per CoinDCX convention), Max Drawdown %, Total Trades, Initial Capital, Final Equity + CoinDCX Leverage, Funding, GST, Total Fees, Avg Margin ROI %, Liquidations, Breakeven Exits, Ambiguous Candles, Protection Mode, Rejected Entries.
  - **Offline Interactive Candlestick Chart (`src/dashboard/public/research-chart.js`)**: Zero external CDNs; custom Canvas 2D / SVG renderer fed by `/api/backtests/:id/chart`, displaying candlesticks, volume histogram, strategy indicator overlays, LONG/SHORT entry & exit markers, selected-trade SL/TP/BE/liquidation price lines, zoom/pan, expanded mode, and trade-row click synchronization.
  - **Lower Tabbed Pane**: `Trades`, `Equity & Drawdown`, `Blocked / Rejects`, `Walk-Forward / Validation`, `Fees & Funding`, `Audit & Evidence`, `Saved Backtests`.

### 3.3 Curated Saved Results, Revisions & Safe Paper Integration (Phases 7 & 9 Proposal)
- **Five Separate Concepts**: (1) Auto-retained evidence in `.local/backtest-reports/` (untouched), (2) Current Backtest Preview, (3) Explicitly Named Saved Result in `.local/saved-backtests.json` (notes, tags, metadata-only rename never mutating sealed report SHA-256), (4) Immutable `StrategyRevisionRecord` snapshots in `.local/workspace-state.json` (backward-compatible reader), (5) Manual-stepped Paper Session via `#paper` with M7 Risk Engine eligibility checks and explicit `PAPER · no promotion` disclosure.
- **Exact Replay Integrity**: Replaying a saved backtest checks `ReplayIntegrityFingerprint` (`datasetSha256`, `strategyRevisionSha256`, `executionPolicyVersion`, `codeFingerprint`); refuses claiming "Exact Replay" if any input or code version changed.

### 3.4 Phased Implementation Roadmap & Gates
- **Phase 1 (Current)**: Baseline hygiene, versioned `STRATEGY_CATALOG`, capability contracts, 4 mandatory docs.
- **Phase 2**: Delta indicator helpers + Python/TS numerical fixture parity (`< 1e-10`).
- **Phase 3**: `v2.0.0-delta` parity implementations for 4 overlapping futures-event rules + `exitSignal` contract (`v1.0.0` unchanged).
- **Phase 4**: First 15 missing Delta custom rules + cross-language parity fixtures.
- **Phase 5**: Remaining 10 custom rules + 7 built-in strategies + 36-entry signal parity matrix.
- **Phase 6**: `PracticalBacktestRunner` execution extensions (`feeMode`, warmup separation, daily loss circuit breaker, full blocked-entry diagnostics) + `docs/BACKTEST_EXECUTION_PARITY.md`.
- **Phase 7**: Immutable strategy revisions, `.local/saved-backtests.json` store, compare/replay APIs, schema-driven `#matrix` (`<= 64` cells), chart series API.
- **Phase 8**: Offline canvas chart (`research-chart.js`), 2-column Research Lab, inline collapsible `#advancedSettingsDrawer`, Strategy Library filters, inline Strategy Builder modal, EN/TA & 42-screen preservation.
- **Phase 9**: M7-gated Deploy-to-Paper workflow from Saved Backtests (manual-stepped disclosure preserved).
- **Phase 10**: Full offline regression sweep, live local browser E2E verification, before/after screenshots, `docs/RESEARCH_LAB_VERIFICATION_REPORT.md`.
