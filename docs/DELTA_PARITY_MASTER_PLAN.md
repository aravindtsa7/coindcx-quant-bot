# COINDCX QUANT BOT — DELTA FUTURES STRATEGY, BACKTEST AND RESEARCH UI PARITY UPGRADE

## 1. Objective

Act as a senior quantitative trading systems architect, TypeScript developer, backtesting correctness auditor and frontend engineer.

Upgrade my existing CoinDCX Quant Futures Bot so that its Strategy Library, Custom Strategy Builder, Research Lab, Backtest Setup, Advanced Settings, Backtest Results and Saved Strategy Lab provide the same strategy selection, design, configuration options and functionality as my Delta Futures Bot.

This is an incremental upgrade of the existing CoinDCX application, not a new project, architectural rewrite or replacement dashboard.

## 2. Exact repositories and branches

REFERENCE PROJECT

Repository: https://github.com/aravindtsa7/delta-futures-bot

Branch: main

Reviewed reference commit:

`956adbc6c7e6ca313d00678e89bf6436312e6d65`

TARGET PROJECT

Repository: https://github.com/aravindtsa7/coindcx-quant-bot

Branch: `feature/m2-w1-limiter-scheduler`

Reviewed target commit:

`0bc9d5cc82a231363de6adb3bfaeca4745db7fe9`

The target branch is 61 commits ahead of main at the reviewed checkpoint.

IMPORTANT:

- Do not use CoinDCX main as the implementation baseline.
- The target feature branch already contains a connected 42-screen dashboard, practical backtesting, historical data management, strategy presets, research matrix, validation and paper accounts.
- Inspect the actual local HEAD and preserve any newer committed or uncommitted work.
- Continue within the existing CoinDCX project.
- Do not create another application, switch to Python, reset the branch or create unnecessary worktrees.
- Do not create another implementation branch unless I explicitly approve it.
- Obtain the Delta reference source in a separate read-only reference location.

## 3. Mandatory scope restrictions

Preserve all existing functionality outside the requested strategy and research upgrade.

Specifically preserve:

- Existing 42-screen dashboard and route identities.
- Existing navigation and English/Tamil localization.
- Overview, markets and coin onboarding.
- Data Lake, Data Quality, Sync and Backfill.
- Existing tracked coin catalog.
- Historical minute archive and retained datasets.
- Existing backtest reports and strategy presets.
- Existing paper accounts, orders, positions, fills and virtual capital.
- Existing research matrix, validation and ranking evidence.
- M2 shared REST rate limiter and scheduler.
- M2 read and mutation transport integration.
- Operator admission stop and resume.
- M3 practical observation.
- M4 read-only synchronization, collection, ownership and lineage work.
- Phase 17 live execution.
- Phase 18 reconciliation and recovery.
- Phase 18B practical mutation safety.
- Private-stream diagnostics.
- Frozen migrations and historical evidence.
- Existing architecture and capability restrictions.

Do not change any live-readiness status or attempt to complete unrelated M2/M3/M4 provider work as part of this task.

LIVE LOCKED must remain true.

No venue order creation, cancellation, amendment, production database mutation, credential changes, or live activation is authorized.

## 4. Phase 0 — Actual baseline and complete source audit

Before editing code:

1. Inspect local branch, HEAD, git status, current diffs and untracked files.
2. Verify the reference and target commits.
3. Identify local changes newer than the reviewed checkpoint.
4. Identify protected modules, migrations, operational stores and evidence.
5. Read the relevant architecture documents and tests.
6. Execute the approved baseline tests, typecheck, lint and build using isolated test fixtures.
7. Record pre-existing failures separately.
8. Produce a complete Delta-to-CoinDCX feature parity matrix.

Do not overwrite local changes, alter protected stores or resolve discrepancies by weakening tests.

Classify every feature as:

- EXISTING_VERIFIED
- EXISTING_PARITY_UNVERIFIED
- PARTIALLY_IMPLEMENTED
- MISSING
- UNSUPPORTED_PROVIDER_CAPABILITY
- BLOCKED

Do not start by assuming that a feature is missing merely because it was absent from an older main-branch review.

### Delta files to inspect completely

- `strategies.py`
- `backtester.py`
- `app.py`
- `static/index.html`
- `static/app.js`
- `static/styles.css`
- `config.py`
- `data/strategies.json`
- `data/saved_backtests.json`
- `data_manager.py`
- `dataset_lock.py`
- `run_store.py`
- `trade_rules.py`
- `execution_engine.py`
- `bot_ops.py`
- `paper_accounts.py`
- `live_bot.py`
- `step18_strategy_lab_verify.py`
- `step3c_walkforward.py`
- `step4b_research.py`
- Relevant strategy, backtesting and UI regression tests.

Extract the complete strategy catalog, parameter schemas, source defaults, indicator formulas, execution rules, advanced options, charts, saved-result behavior and deployment workflows.

### CoinDCX files to inspect completely

- `scripts/run-dashboard.ts`
- `scripts/run-backtest.ts`
- `src/dashboard/server.ts`
- `src/dashboard/workspace-engine.ts`
- `src/dashboard/workspace-store.ts`
- `src/dashboard/workspace-data.ts`
- `src/dashboard/data-lake.ts`
- `src/dashboard/coin-catalog.ts`
- `src/dashboard/report-store.ts`
- `src/dashboard/evidence.ts`
- `src/dashboard/paper-engine.ts`
- `src/dashboard/public/index.html`
- `src/dashboard/public/app.js`
- `src/dashboard/public/ui-core.js`
- `src/dashboard/public/styles.css`
- `src/dashboard/public/execution.js`
- `src/dashboard/public/system.js`
- `src/integration/coindcx/live/practical-backtest-runner.ts`
- `src/integration/coindcx/live/futures-strategies.ts`
- `src/strategies/implementations/futures-events.ts`
- `src/strategies/implementations/index.ts`
- `src/strategies/core/strategy-gates.ts`
- `src/strategies/core/`
- `src/indicators/`
- `src/backtest/`
- `src/market-data/historical-minute-archive/` or its actual resolved module.
- `src/research/`
- `src/risk/`
- `src/ranking/`
- `src/integration/coindcx/rate-limit/`

Also inspect:

- `docs/PRACTICAL_DASHBOARD.md`
- `docs/M2_CLOSEOUT.md`
- `docs/M2_W5_CANDLE_READER_INTEGRATION.md`
- `docs/M2_W6_ADMISSION_STOP.md`
- `docs/M3_PRACTICAL_OBSERVATION_DESIGN.md`
- Relevant M4 readiness and synchronization documents.
- Phase 17 and Phase 18 architecture documents.
- All relevant unit, integration and architecture tests.

Documentation may contain earlier checkpoint behavior. Where documentation differs from current executable source, establish the actual behavior from source and tests, and report the discrepancy.

## 5. Architectural approach — extend existing components

The current target branch has an existing dashboard-connected practical simulator.

Reuse and extend:

- `PracticalBacktestRunner`
- `HistoricalStrategySession`
- `VirtualFillBook`
- `backtestConfigSchema`
- `futuresConfigSchema`
- `parseBacktestConfig()`
- `strategyParameters()`
- `protectivePrices()`
- `withFuturesStrategyDefaults()`
- `FUTURES_STRATEGY_DEFINITIONS`
- `RESEARCH_STRATEGY_DEFINITIONS`
- Existing indicator and strategy-gate modules.
- Existing WorkspaceEngine and WorkspaceStore.
- Existing DashboardReportStore.
- Existing paper-engine integration.

The project also contains the Phase 9 deterministic event-driven backtest engine under `src/backtest/`.

Preserve Phase 9 contracts, identities, event ledgers and existing tests.

Do not:

- Create a third independent backtest engine.
- Rewrite the existing practical simulator unnecessarily.
- Replace the practical simulator with the Python Delta engine.
- Silently switch between the Phase 9 engine and PracticalBacktestRunner.
- Duplicate strategy evaluation logic across backtesting and paper trading.

Clearly identify which simulation engine produces each report.

Keep strategy kernels transport-free and environment-neutral. Account sizing, protection execution, margin and order orchestration must remain outside pure strategy calculations.

## 6. Phase 1 — Existing strategy verification

The inspected target branch currently supports these ten research strategy selections:

1. `ema-trend`
2. `rsi-momentum`
3. `atr-breakout`
4. `multi-timeframe-trend`
5. `supertrend`
6. `vwap-mean-reversion`
7. `liquidity_sweep_sfp`
8. `liquidity_sweep_mss`
9. `vol_climax_reversal`
10. `bb_squeeze_adx`

Preserve all ten existing strategies and their identities.

The last four already correspond to Delta strategy rule IDs. Inspect their exact formulas, parameter mappings, defaults, edge-trigger semantics, macro gates and indicator behavior against the Delta source.

Do not reimplement or overwrite an already-correct strategy.

If an existing strategy differs from the Delta reference, document the discrepancy. Preserve the original version and introduce a separately identified version or template where required.

In particular, the existing CoinDCX `supertrend` strategy must not be assumed equivalent to Delta's configurable `supertrend` rule.

Preserve the original four-entry `PHASE10_STRATEGY_DEFINITIONS` catalog.

Extend research definitions and integration through the correct existing registration boundary.

## 7. Phase 2 — Complete Delta strategy catalog parity

Reconcile and support all 29 Delta customizable strategy rules.

### Session and EMA momentum

- `session_orb_breakout`
- `ema_macd_pullback`

### Liquidity sweep

- `liquidity_sweep_sfp`
- `liquidity_sweep_mss`

### Classic indicator rules

- `ema_cross`
- `supertrend`
- `rsi_reversal`
- `bollinger_breakout`
- `macd_cross`

### Advanced trend and momentum

- `bb_squeeze_adx`
- `supertrend_ema_pullback`
- `donchian_adx_breakout`
- `ema_swing_4h`
- `keltner_momentum`

### Quick target harvesters

- `bb_squeeze_quick_tp`
- `ema_pullback_scalp`
- `bb_rsi_snapback`
- `vwap_st_burst`

### Scalping

- `scalp_vwap_ema`
- `scalp_rsi4_bb`
- `scalp_vol_burst`
- `scalp_ema_ribbon`

### Meme and altcoin rules

- `meme_liq_snapback`
- `meme_pump_ignition`
- `alt_ema_wave`

### Volume rules

- `vol_obv_breakout`
- `vol_climax_reversal`
- `vol_vwap_expansion`
- `vol_dryup_breakout`

Also reconcile all seven built-in Delta strategy definitions:

- `supertrend_ema_rsi`
- `bollinger_volume_breakout`
- `vwap_ema_pullback`
- `donchian_atr_breakout`
- `ema_macd_trend`
- `keltner_squeeze_momentum`
- `supertrend_donchian_trend`

The reference inventory is 36 Delta strategy entries.

Four rule IDs already exist in CoinDCX. Therefore, at least 32 Delta catalog entries still require gap assessment, porting or proven equivalent mapping.

Do not assume the final strategy count by adding catalogs blindly. Determine the final count from independently verified semantic identities and proven equivalences.

### Strategy implementation rules

Preserve:

- Exact long and short entry conditions.
- Exact exit or invalidation signals.
- Edge-trigger conditions.
- Indicator formulas.
- Default parameters.
- Rolling-window boundaries.
- Candle-close timestamps.
- Warm-up behavior.
- Session rules.
- Higher-timeframe alignment.
- Volume thresholds.
- Re-entry rules.
- Neutral-signal behavior.
- Cost and macro filters.

No parameter optimization or strategy tuning during the parity implementation.

The existing futures-event strategies use neutral-signal holding behavior. Preserve this distinction from persistent-regime strategies.

A neutral signal must not incorrectly close a position. A persistent regime must not cause unintended repeated entries after an SL or TP exit.

Do not change the meaning of existing FLAT decisions globally.

## 8. Phase 3 — Indicators and parameter schemas

Reuse the current indicator engine and existing strategy-gates implementation.

Audit and support all source-required indicators and calculations:

- EMA, SMA and RMA.
- ATR and True Range.
- RSI.
- ADX and DMI.
- Supertrend.
- Bollinger Bands.
- MACD.
- Donchian Channels.
- VWAP.
- OBV.
- Relative Volume.
- Keltner Channels.
- Rolling high/low.
- Bandwidth percentile.
- Candle body and wick ratios.
- Volume compression and expansion.
- Liquidity sweep and market structure.

Compare Python/Pandas and TypeScript semantics for:

- Seed initialization.
- Wilder smoothing.
- Standard deviation convention.
- Shifted rolling windows.
- Warm-up nulls.
- Floating-point and Decimal precision.
- Session resets.
- Threshold equality.
- Missing candles.

Do not modify existing indicators when their behavior is relied upon by other strategies. Add versioned variants where exact parity requires different mathematics.

Extract every Delta parameter from `RULE_PARAM_DEFS`, `CUSTOM_RULE_TYPES` and `evaluate_custom_strategy()`.

Create one server-authoritative template catalog containing:

- Stable template ID.
- Semantic version.
- Display name.
- Category.
- Strategy description.
- Supported timeframes.
- Parameter definitions.
- Defaults.
- Types and constraints.
- Required indicators.
- Required warm-up data.
- Required macro data.
- Supported environments.
- Default execution and protection profile where relevant.

Use this catalog to generate dynamic frontend fields.

Do not maintain inconsistent parameter defaults across UI, API, CLI, matrix and paper paths.

Explicit false and zero settings must survive default application.

## 9. Phase 4 — Strategy Library and Custom Strategy Builder design

Upgrade the existing screens:

- `#strategies`
- `#builder`

Use Delta's Custom Strategy Builder and Strategy Lab as the primary design reference.

Preserve the current CoinDCX dashboard shell, sidebar groups, screen catalog and existing routes.

Implement:

- Category-based strategy catalog.
- Search by strategy name.
- Filter by category, coin and timeframe.
- Create strategy.
- Edit strategy.
- Duplicate strategy.
- Rename strategy.
- Restore defaults.
- Archive unused drafts.
- Strategy descriptions and entry-rule explanations.
- Assign a strategy to a specific tracked coin or ALL supported tracked coins.
- Direct launch into backtest setup.

### Custom Strategy Builder fields

- Strategy Name.
- Assigned Coin.
- Indicator Rule Type.
- Default Timeframe.
- Dynamic Indicator Parameters.
- Capital in INR.
- Maximum Order Notional.
- Position Sizing Mode.
- Risk per Trade.
- Leverage.
- Margin Mode.
- Stop Loss Type and Value.
- Take Profit Type and Value.
- Trailing Stop.
- Breakeven.
- Cooldown.
- Opposite Signal behavior.
- Neutral Signal behavior.
- Macro Trend Filters.
- Cost Gate.
- Fee and funding configuration.
- Daily Loss Limit where implemented.

Organize the form like Delta:

1. Strategy information.
2. Indicator configuration.
3. Capital and risk.
4. SL and TP.
5. Advanced settings.
6. Save / Cancel / Backtest actions.

The user must be able to create and edit strategies easily without navigating through unnecessary technical screens.

Use readable help text and conditional fields.

Keep CoinDCX-specific extra features such as INR-denominated protection and isolated margin configuration.

Do not remove existing functionality to achieve visual parity.

## 10. Phase 5 — Research Lab and Backtest Setup design

Upgrade the existing `#backtest`, `#results` and `#ledger` screens.

Use Delta's Research Lab layout:

- Left-side backtest configuration panel.
- Right-side performance overview.
- Compact KPI cards.
- Candlestick chart.
- Indicator overlays.
- Result tabs.
- Advanced Settings drawer.
- Custom Strategy Builder dialog.
- Save Result dialog.

Keep existing screen URLs functional and accessible through the current navigation.

### Basic configuration

- Coin selector from existing tracked coin catalog.
- Built-in strategy or saved custom strategy.
- New Strategy shortcut.
- Edit Strategy shortcut.
- Timeframe selector.
- Period selector.
- Start and end date.
- Initial capital in INR.
- Risk per trade.
- Maximum order notional.
- Advanced Settings.
- Run Backtest.

### Timeframes

The target already supports:

1m, 3m, 5m, 15m, 30m, 45m, 1h, 2h and 4h.

Preserve all nine.

Do not treat 45m as a missing feature.

Verify complete UTC-aligned aggregation, signal timing and 1m protection for all timeframes.

### Period options

Preserve existing short-duration presets.

Add or retain:

1 day, 3 days, 7 days, 15 days, 30 days, 60 days, 90 days, 180 days, 365 days and custom dates.

Preserve UTC [From, To) semantics, with the To boundary excluded.

Clearly display timezone and exact resolved backtest window.

### Advanced Settings drawer

Organize into:

1. Capital and risk.
2. Leverage and margin.
3. Stop loss and take profit.
4. Trailing and breakeven.
5. Fee and execution costs.
6. Funding.
7. Entry filters.
8. Historical data and warm-up.
9. Validation settings.

Basic users should not need to inspect all advanced options before running a backtest.

## 11. Phase 6 — Existing backtest capability preservation and missing functionality

The current practical backtest schema already contains substantial futures functionality.

Preserve and verify these existing fields:

- `capitalInr`
- `maxOrderNotionalInr`
- `leverage`
- `marginMode`
- `maintenanceMarginRateBps`
- `liquidationFeeBps`
- `trailingStopPct`
- `trailingActivationPct`
- `slAtrMult`
- `slMinPct`
- `slMaxPct`
- `tpAtrMult`
- `tpRrMultiple`
- `trailingAtrMult`
- `breakevenAt1R`
- `sizingMode`
- `riskPerTradePct`
- `gstRatePct`
- `cooldownBars`
- `exitOnOppositeSignal`
- `holdSignalOnZero`
- `use4hTrend200`
- `use4hTrend100`
- `costGateMult`
- `rtCost`
- `fundingMode`
- `fundingRateBpsPer8h`
- `makerFeeBps`
- `takerFeeBps`
- `slippageBps`
- `spreadBps`
- `stopSlippageBps`
- `stopLossMode`
- `stopLossValue`
- `takeProfitMode`
- `takeProfitValue`
- `fillLiquidity`
- `inrPerUsdt`

Existing SL modes:

- NONE
- PERCENT
- INR
- ATR

Existing TP modes:

- NONE
- PERCENT
- INR
- ATR
- RR_MULTIPLE

Do not rebuild these features from scratch.

### Assess and implement missing Delta functionality

- Daily loss circuit breaker.
- Strict risk quantity cap.
- Separate entry and exit fee policies.
- Taker entry / maker TP exit policy where genuinely modeled.
- Configurable evaluation warm-up start.
- Frozen dataset or research-window anchors.
- Detailed blocked-entry diagnostics.
- Configurable chronological analysis windows.
- Mark-price trigger support where verified data exists.
- Historical funding support where verified data exists.
- Shared-capital portfolio simulation only if safely supported.

Every new field must be wired into:

- Backend validation.
- Actual simulation logic.
- UI.
- Saved configurations.
- CLI where appropriate.
- Report identity.
- Test coverage.

A checkbox or field that does not affect simulation behavior is not an implemented feature.

### Leverage restrictions

The inspected practical schema currently limits leverage to 1–20x.

Do not replace this with Delta's 200x input range.

Preserve existing limits and verify discovered CoinDCX per-instrument leverage restrictions.

Any extension beyond existing limits requires a separate documented risk and capability review.

### Daily loss stop

Implement explicit and tested semantics for:

- Daily boundary and timezone.
- Start-of-day equity.
- Realized versus mark-to-market loss calculation.
- Fees and funding.
- Blocking new entries.
- Continuing risk-reducing exits.
- Reset at the next valid daily boundary.

Do not silently inherit Delta's daily-loss semantics if they conflict with existing CoinDCX risk contracts.

## 12. Phase 7 — Backtest correctness and execution parity

Audit the existing PracticalBacktestRunner and VirtualFillBook before modifying them.

The reviewed source currently has:

- Closed-candle strategy evaluation.
- Next-open entry fills.
- Completed-candle-close strategy exits.
- Reversal entry on a subsequent open.
- Final `END_OF_DATA` exit.
- Optional 1m protection replay.
- HTF-only protection fallback for certain legacy paths.
- Conservative liquidation/SL/TP ordering.
- Modeled funding settlement.
- Virtual isolated margin.

Compare these exact behaviors against the Delta reference.

Create a detailed execution parity table covering:

- Signal timestamps.
- Entry timestamps.
- Entry price.
- Exit timing.
- Stop order execution.
- Target order execution.
- Gap-through behavior.
- Reversals.
- Trailing stop updates.
- Breakeven.
- Funding settlement.
- Liquidation.
- End-of-data handling.
- Quantity rounding.
- Margin.
- Fees and GST.
- Equity calculation.

Do not make breaking changes to the existing practical execution model silently.

If Delta behavior requires a different execution policy, introduce a versioned, explicitly selected policy within the existing engine.

Preserve old saved reports and legacy reproducibility.

### Required causal guarantees

- No future candle access.
- No incomplete candle signals.
- No double timestamp shifting.
- No favorable invented intrabar ordering.
- No SL/TP fill using future information.
- SL precedes TP in ambiguous protection candles under the applicable conservative policy.
- Trailing protection updates become active only at the correct future boundary.
- Closed higher-timeframe data only.
- Correct position and funding timing.
- No duplicate entries or exits.
- No unintended re-entry from stale signals.

For new high-confidence Delta-style research runs, require complete 1m protection history.

Retain legacy HTF-only behavior only as a clearly labeled lower-fidelity mode. Never present it as verified 1m execution.

## 13. Phase 8 — CoinDCX market data and rate-limit preservation

Reuse the existing HistoricalMinuteArchive and Data Lake.

Do not create a new CSV or independent candle database.

Preserve:

- `.local/datasets/` historical archives.
- Existing checksums.
- Sync and backfill.
- Gap repair.
- Coin catalog.
- Duplicate and contradiction detection.
- Partial-download recovery.
- Missing-minute evidence.

For long backtests:

- Read retained local 1m data first.
- Request only genuinely missing history.
- Use the existing approved M2 read budget.
- Preserve pagination constraints.
- Preserve cancellation and admission checks.
- Preserve provider backoff and cooldown policies.
- Do not create parallel unbudgeted provider clients.
- Never bypass the shared REST limiter for better performance.

The reviewed local pacing is 1 start per second, 20 starts per minute and concurrency 1. These are existing local policy settings, not verified provider quota claims.

Do not modify those limits without authorization.

Use complete closed-candle aggregation.

Warm-up history must be distinct from the actual evaluation window. Historical warm-up must not generate tradable fills before the chosen backtest start date.

Missing required macro warm-up, mark prices, funding or protection candles must produce explicit limitations or block the relevant mode.

Do not synthesize missing market candles.

## 14. CoinDCX-specific accounting

Delta strategy logic must not import Delta exchange economics into CoinDCX.

Use verified CoinDCX-specific:

- Pair identifiers.
- INR perpetual instrument discovery.
- USDT quote currency.
- INR settlement conversion.
- Contract multiplier.
- Quantity increment.
- Minimum quantity.
- Minimum trade size.
- Minimum notional.
- Tick size.
- Applicable leverage constraints.
- Maker/taker fees.
- GST treatment.
- Funding conventions.
- Margin and liquidation assumptions.

The existing practical runner supports either current provider conversion or an operator-fixed INR/USDT rate.

Clearly identify these as fixed research assumptions, not reconstructed historical FX.

Preserve existing funding modes:

- EXCLUDED
- MODELED_FIXED_BPS

Historical funding may be introduced only with verified source coverage.

Do not label modeled fixed funding as historical exchange funding.

Do not silently substitute trade prices for mark prices.

Separate genuine venue observations from modeled execution assumptions.

## 15. Phase 9 — Backtest Results design and functionality

Match the Delta Research Lab visual presentation while retaining CoinDCX's additional metrics.

### Main KPI cards

- Net Profit / Loss.
- Return percentage.
- Win Rate.
- Profit Factor.
- Maximum Drawdown.
- Total Trades.
- Initial Capital.
- Final Equity.

### Additional CoinDCX metrics

- Leverage.
- Funding.
- GST.
- Total Fees.
- Margin ROI.
- Liquidation Count.
- Breakeven Exits.
- Ambiguous Candles.
- Protection Replay Resolution.
- Rejected Entry Count.

### Charts

- Candlestick chart.
- Strategy indicator overlays.
- Long entry markers.
- Short entry markers.
- Exit markers.
- SL and TP levels.
- Trailing protection evidence where retained.
- Equity curve.
- Drawdown chart.
- Zoom, pan and expanded chart mode.
- Trade selection linked to the relevant chart location.

### Result tabs

1. Trades.
2. Equity Curve.
3. Blocked / Rejects.
4. Walk-forward / Validation.
5. Saved Backtests.
6. Fees and Funding.
7. Audit and Evidence.

### Trade ledger

Include:

- Trade ID.
- Coin.
- Strategy identity.
- LONG or SHORT.
- Signal time.
- Entry time and price.
- Exit time and price.
- Quantity.
- Leverage.
- Margin.
- Stop loss.
- Take profit.
- Liquidation price where modeled.
- Gross P&L.
- Entry and exit fees.
- GST.
- Funding.
- Net P&L.
- Margin ROI.
- Exit reason.
- Duration.
- Equity after trade.
- Linked trade events.

Display all real accounting results without mock values.

Undefined profit factor must remain N/D when appropriate.

Use INR formatting and explicit USDT price labels.

All summary metrics must reconcile with the underlying trade and accounting evidence.

## 16. Phase 10 — Saved Backtests and Strategy Lab

The current dashboard automatically calls `store.saveBacktest(report)` after successful backtest completion.

The existing DashboardReportStore retains JSON reports and detached SHA-256 integrity manifests.

Do not remove this existing evidence retention.

Introduce a separate user-managed saved-result library.

Distinguish:

1. Automatically retained run evidence.
2. Current backtest preview.
3. Explicitly named saved result.
4. Immutable strategy revision.
5. Paper deployment record.

Implement the Delta workflow:

Run Backtest → Preview Result → Save Result → Strategy Lab → Review → Eligible Paper Deployment.

A user must explicitly name and save a result to the curated Strategy Lab library.

### Saved result fields

- Result name.
- Notes and tags.
- Source run ID.
- Strategy template and version.
- Immutable strategy parameter snapshot.
- Effective backtest configuration.
- Dataset identity and checksum.
- Resolved date range.
- Instrument specification.
- Conversion and funding assumptions.
- Execution-policy version.
- Code fingerprint.
- Report integrity hash.
- Summary metrics.
- Validation status.
- Paper eligibility status.

### Library functionality

- Search.
- Coin filter.
- Strategy filter.
- Timeframe filter.
- Status filter.
- Sort by P&L.
- Sort by return.
- Sort by win rate.
- Sort by profit factor.
- Sort by drawdown.
- Sort by trades.
- View.
- Rename metadata.
- Restore configuration.
- Duplicate configuration.
- Compare results.
- Replay.
- Export.
- Archive.

Do not mutate the underlying sealed report when changing the saved-result name or notes.

If exact input data, strategy version or execution policy has changed, do not claim exact replay.

### Strategy preset persistence

Current `WorkspaceEngine.saveStrategy()` replaces an existing same-name preset.

Extend this behavior safely with stable strategy identity and immutable revisions.

Existing saved presets and paper configurations must remain usable.

Editing a strategy must not retroactively modify an existing saved run or paper account.

Retain the existing checksum-protected WorkspaceStore and DashboardReportStore.

Do not migrate workspace persistence to Prisma merely to imitate another architecture.

Use backward-compatible schema extensions or a documented local-state migration with integrity checks, backup and rollback.

Never overwrite operational evidence or mutate frozen migration files.

## 17. Phase 11 — Research Matrix and Validation integration

The existing dashboard already has:

- `/api/matrix/run`
- `/api/validation/run`
- Research Matrix screen.
- Research Validation screen.
- Strategy Rankings screen.

Extend these existing workflows.

The current practical matrix is bounded and primarily uses fast/slow period grids.

Make parameter grids strategy-specific using the authoritative template schema.

Support:

- Selected coin universe.
- All tracked coins.
- Selected strategies.
- Selected timeframes.
- Strategy-specific parameter grids.
- Bounded batch backtests.
- Candidate comparison.
- In-sample / OOS / holdout evaluation.
- Cost stress.
- Walk-forward reports.

Inspect the separate existing Phase 11/12 research frameworks before adding new validation mathematics.

Do not duplicate established metrics or authority rules unnecessarily.

Do not describe simple chronological subperiod summaries as genuine train/test walk-forward optimization.

Preserve PAPER · no promotion status.

Do not silently increase existing cell, memory or concurrency limits.

### Portfolio parity

Delta supports portfolio simulation through `Backtester.run_portfolio()`.

The current CoinDCX practical runner accepts one coin.

Do not sum independent single-coin accounts and describe the result as shared-capital portfolio simulation.

If shared-capital support is required, introduce a separately reviewed orchestration extension reusing the existing simulation primitives and synchronizing:

- Capital.
- Event time.
- Margin.
- Risk.
- Exposure.
- Costs.
- Funding.

Until independently verified, keep shared-capital portfolio mode explicitly unsupported.

Independent multi-coin matrix research must remain available.

## 18. Phase 12 — Safe Paper Strategy Lab integration

Reuse:

- Existing `paper-engine.ts`.
- Existing paper session schema.
- Existing `HistoricalStrategySession`.
- Existing `VirtualFillBook`.
- Existing M7 risk authorization.
- Existing paper session APIs.
- Existing paper workspace screens.

Add a Deploy to Paper action to the saved-result library only where supported.

The workflow must show:

- Selected saved strategy revision.
- Coin.
- Timeframe.
- Capital allocation.
- Risk configuration.
- Protection configuration.
- Research status.
- Paper capability status.
- Actual eligibility and blocking reasons.

Paper accounts must retain independent virtual books.

Existing paper sessions must remain untouched unless the user explicitly changes them.

Do not bypass M7 risk decisions to achieve Delta parity.

Paper mode must remain isolated from actual exchange execution.

Preserve:

- Step behavior.
- Pause and resume.
- Existing protection.
- Idempotent fills.
- Restart recovery.
- Existing admission-stop controls.

Do not claim continuous automatic paper execution if the actual implementation only provides manual stepping.

No live-deployment action may be introduced.

## 19. API and frontend integration

Extend the existing `src/dashboard/server.ts` APIs.

Reuse:

- `/api/backtest/run`
- `/api/reports`
- `/api/reports/:id`
- `/api/reports/export`
- `/api/strategies`
- `/api/workspace`
- `/api/matrix/run`
- `/api/validation/run`
- Existing paper session endpoints.
- Existing data inventory and catalog endpoints.

Add only the necessary APIs for:

- Strategy template catalog.
- Strategy revisions.
- Preset editing and duplication.
- Named saved results.
- Comparison.
- Exact replay.
- Capability discovery.

Preserve existing response contracts and legacy callers.

Use strict server-side validation.

Preserve loopback-only hosting, origin checks, evidence redaction and shutdown behavior.

Preserve HTTP 409 concurrent-run protection unless a separately verified job manager supersedes it.

Keep stop and cancellation functionality responsive during long-running research operations.

Any background research-job extension must not bypass shared admission, rate-limit or shutdown controls.

No research route may acquire venue mutation authority.

## 20. UI design acceptance

Delta's actual current frontend is the visual reference.

Inspect its HTML, CSS and JavaScript completely. Reproduce the relevant:

- Layout proportions.
- Strategy configuration modal.
- Backtest setup panel.
- Advanced Settings drawer.
- KPI design.
- Chart layout.
- Results tabs.
- Saved backtest table.
- Search and filters.
- Strategy Lab library.
- Paper roster presentation.

Do not replace the existing CoinDCX 42-screen architecture.

Improve only relevant research screens and connected components.

Keep the existing application professional, clean and easy to use.

Requirements:

- Responsive layout.
- No horizontal overflow except intentionally scrollable tables.
- Correct INR and USDT display.
- Accessible forms.
- Keyboard navigation.
- Loading states.
- Empty states.
- Clear validation errors.
- Clear rejected-run reasons.
- Clear disabled-capability explanations.
- No fake values.
- No decorative nonfunctional controls.
- No external CDN dependency unless explicitly approved.
- Preserve English/Tamil navigation and localization.

When the user changes a backtest setting, clearly mark previous results as belonging to the previous configuration.

Never associate a stale asynchronous response with a newer configuration.

Use actual browser screenshots to compare the final CoinDCX Research Lab and Strategy Builder against Delta.

## 21. Cross-language strategy parity testing

Build a reproducible test harness comparing:

Pinned Delta Python strategy implementation versus CoinDCX TypeScript implementation.

Use identical OHLCV inputs, dates and effective parameters.

Compare:

- Indicator values.
- Indicator warm-up.
- Long entry signals.
- Short entry signals.
- Entry edges.
- Exit signals.
- Decision timestamps.
- Neutral behavior.
- Macro gates.
- Cost gates.
- Session boundaries.
- Volume conditions.
- Default parameters.
- Non-default parameters.

Include synthetic boundary fixtures and representative historical candle fixtures.

Cover bullish, bearish, sideways, volatile and low-volume regimes.

Each strategy must receive an explicit PASS, FAIL or BLOCKED result.

Do not claim signal parity because net profit is similar.

Resolve material signal discrepancies.

Document justified numerical tolerances.

## 22. Backtest accounting and execution verification

Test the complete chain:

Closed candle → strategy decision → filters → position sizing → next eligible fill → SL/TP → exit → fees/funding → ledger → final equity.

Mandatory cases:

- Long and short.
- Next-open entry.
- Signal exit timing.
- Stop gap.
- Target gap.
- Same-minute SL and TP.
- Liquidation before protection.
- ATR minimum and maximum clamp.
- Fixed percentage protection.
- Fixed INR protection.
- R:R target.
- Trailing stop.
- Breakeven.
- Neutral signal.
- Opposite signal.
- Stop-out and re-entry.
- Cooldown.
- Daily loss limit.
- Minimum quantity.
- Minimum notional.
- Insufficient margin.
- Risk sizing.
- Strict risk cap.
- Funding debit and credit.
- Fee mode.
- GST.
- Fixed conversion.
- Mark-price unavailable.
- Missing historical candles.
- Warm-up insufficiency.
- Macro timeframe alignment.
- All nine supported timeframes.
- Final open-position policy.
- Zero trades.
- No losing trades.
- Deterministic identity.
- Saved-report integrity.
- Exact replay.
- Existing report compatibility.

Use identical inputs and harmonized execution assumptions when comparing against Delta.

Actual CoinDCX P&L is not expected to equal Delta exchange P&L because prices, instrument specifications, fees and funding may differ.

Do not present modeled historical execution as actual market fill verification.

## 23. Regression, protected boundaries and E2E testing

Run existing baseline and updated tests, including:

- `tests/unit/coindcx/practical-backtest-runner.test.ts`
- `tests/unit/coindcx/workspace-engine.test.ts`
- `tests/unit/coindcx/dashboard-server.test.ts`
- `tests/unit/coindcx/dashboard-ui.test.ts`
- `tests/unit/coindcx/dashboard-ui-render.test.ts`
- `tests/unit/coindcx/dashboard-public-budget.test.ts`
- `tests/unit/coindcx/dashboard-sync-jobs.test.ts`
- `tests/unit/coindcx/dashboard-evidence.test.ts`
- `tests/unit/coindcx/dashboard-read-telemetry.test.ts`
- Existing strategy and indicator tests.
- Existing Phase 9 backtest tests.
- Existing paper tests.
- Existing architecture tests.
- `tests/architecture/rest-limiter-coverage.test.ts`
- Existing Phase 17 and Phase 18 safety tests.

Execute:

- `npm run typecheck`
- `npm run lint`
- `npm run build`
- Approved Vitest baseline and regression commands.
- Migration parity checks where applicable.

Follow the repository's approved bounded worker configuration.

Do not alter architecture thresholds, protected assertions or migration hashes to pass tests.

Database tests must use only authorized disposable loopback databases with existing protected-target guards.

Never contact the operational database.

### Browser E2E scenarios

- All 42 existing routes remain functional.
- Strategy Library loads correctly.
- Create a custom strategy.
- Edit and version it.
- Choose coin and timeframe.
- Run backtest.
- Inspect result charts.
- Inspect ledger.
- Inspect blocked signals.
- Save a named result.
- Restore configuration.
- Compare saved results.
- Replay.
- Export CSV/JSON.
- Missing data error.
- Unsupported mark-price mode.
- Backtest concurrency.
- Stop during research work.
- Paper deployment eligibility.
- English/Tamil navigation.
- LIVE LOCKED remains unchanged.

Record actual test counts and outcomes.

No fabricated PASS status.

## 24. Implementation stages

Execute sequentially:

A. Local baseline and protected-file inventory.

B. Complete Delta-to-CoinDCX parity audit.

C. Existing ten-strategy verification.

D. Missing strategy and indicator implementation.

E. Cross-language signal parity tests.

F. Missing backtest options and execution correctness.

G. Strategy Library and Builder UI upgrade.

H. Backtest Research Lab UI upgrade.

I. Saved-result library and immutable strategy revisions.

J. Research Matrix and Validation integration.

K. Safe paper integration.

L. Full regression, browser E2E and independent review.

M. Final documentation and merge-readiness assessment.

Do not proceed through failed safety or correctness gates.

Do not stop after creating mock designs. Deliver working end-to-end functionality for supported features.

Do not commit, push, merge or deploy without my approval.

## 25. Mandatory documentation and evidence

Create:

- `docs/DELTA_COINDCX_PARITY_AUDIT.md`
- `docs/DELTA_STRATEGY_PORT_MATRIX.md`
- `docs/RESEARCH_LAB_UPGRADE_DESIGN.md`
- `docs/BACKTEST_EXECUTION_PARITY.md`
- `docs/RESEARCH_LAB_VERIFICATION_REPORT.md`

Include:

- Exact reference commit.
- Actual target baseline commit.
- Changed and added files.
- Existing versus new functionality.
- Strategy template inventory.
- Existing strategy preservation.
- Parameter mapping.
- Indicator parity results.
- Signal parity results.
- Backtest correctness results.
- UI feature matrix.
- Before and after screenshots.
- Actual test output.
- Protected-module comparison.
- Workspace migration and compatibility details.
- Known limitations.
- Provider-dependent blockers.
- Research readiness.
- Paper readiness.
- Live readiness unchanged.
- Rollback plan.

## 26. Final acceptance criteria

The upgrade is accepted only when:

1. All 36 Delta strategy entries are reconciled.
2. All ten existing CoinDCX strategies are preserved.
3. Every enabled Delta-derived strategy has verified signal parity.
4. Existing CoinDCX capabilities remain functional.
5. The Strategy Builder matches the Delta workflow.
6. Research Lab matches Delta's relevant design and settings.
7. All enabled controls execute real backend functionality.
8. Backtest accounting reconciles.
9. Saved results retain immutable evidence.
10. Existing workspace reports and paper sessions remain readable.
11. All existing 42 screens remain functional.
12. M2 shared rate-limit enforcement remains intact.
13. Existing M3/M4 and Phase 17/18/18B work is preserved.
14. No protected database or evidence is mutated.
15. No live execution is enabled.
16. Regression tests and independent review pass.
17. Every unsupported feature is explicitly disclosed.

Start with Phase 0.

Your first response must contain the actual local baseline, complete feature-gap assessment, existing functionality inventory, preservation plan, proposed implementation stages and acceptance-test plan.

Do not blindly implement the older main-branch-based upgrade plan. Use the actual `feature/m2-w1-limiter-scheduler` branch as the authoritative target.