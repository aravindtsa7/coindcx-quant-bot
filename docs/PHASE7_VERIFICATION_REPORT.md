# Phase 7 Verification Report — Strategy Store Revisions, Curated Saved Backtests, Offline Replay, Schema-Driven Matrix & Chart Series

**Status:** COMPLETE (Offline Stages G–H verified; paused before Phase 8 UI work)  
**Target Workspace:** `C:\TSA\coindcx-quant-bot-clean` (`feature/m2-w1-limiter-scheduler`)  
**Baseline Reminder:** Full repository acceptance remains gated by the 15 pre-existing Prisma metadata and Windows filesystem-permission failures documented in prior phases; this report does not claim a clean baseline across unrelated database/permission tests.

---

## 1. Deliverables Implemented

| File | Change Type | Responsibility |
|---|---|---|
| [`src/dashboard/workspace-store.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/workspace-store.ts) | Modified | Backward-compatible optional immutable revision fields on `savedStrategySchema` (`revision`, `parentRevisionId`, `archived`, `coinAssignment`, `createdAtMs`, `createdAt`, `updatedAt`), `strategyRevisions` on `workspaceStateSchema`, and non-mutating `effectiveSavedStrategy()` helper. |
| [`src/dashboard/saved-backtests-store.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/saved-backtests-store.ts) | Added | Isolated curated store (`.local/saved-backtests.json` + `.bak`, `LOCAL_SAVED_BACKTESTS_V1`, SHA-256 envelope checksum) completely separate from `.local/backtest-reports/**`. Seals immutable report + 6-field fingerprint (`datasetHash`, `datasetSource`, `strategyId`, `strategyRevision`, `strategyRevisionId`, `paramsHash`, `enginePolicyVersion`, `reportHash`), metadata-only updates preserving `reportHash`, duplicate, archive/delete, and multi-entry compare (`2..10` entries). |
| [`src/dashboard/chart-series.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/chart-series.ts) | Added | `buildBacktestChartSeries()` server computation returning strategy-timeframe OHLCV candles, Delta-indicator overlays across `PRICE`/`OSCILLATOR` panes, trade entry/exit markers, SL/TP/BE/trailing/liquidation `tradeLines`, equity curve, `offset`/`limit` slicing, and `maxBars` downsampling (`50..5000`). |
| [`src/dashboard/workspace-engine.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/workspace-engine.ts) | Modified | Full 46-strategy catalog listing (`listStrategyCatalog`), immutable revision lifecycle (`saveStrategy`, `updateStrategyRevision`, `duplicateStrategy`, `renameStrategy`, `restoreStrategyDefaults`, `archiveStrategy`, `listStrategyRevisions`), schema-driven `parameterGrid` matrix sweeps capped at `<= 64` cells (`MATRIX_CELL_LIMIT`, rejecting unknown keys with `INVALID_MATRIX_PARAMETER`), `saveCuratedBacktest`, zero-HTTP offline `replaySavedBacktest` (`EXACT_MATCH` vs `DRIFT_DETECTED`), and `getBacktestChart`. |
| [`src/dashboard/server.ts`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/server.ts) | Modified | REST routes for `/api/strategies/catalog`, `/api/catalog/strategies`, `/api/strategies*` revisions/lifecycle, `/api/saved-backtests*` (including `/compare` and `/replay`), `/api/backtests/:id/chart`, `resolveBacktestStrategyDefaults` wiring on `/api/backtest/run`, `sb-...` export/evidence regex support, `/api/workspace` catalog + saved-backtest extensions, and Phase 7 error mappings (`400`/`404`/`409`/`502`). |
| [`tests/unit/coindcx/phase7-workspace-and-saved-backtests.test.ts`](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/coindcx/phase7-workspace-and-saved-backtests.test.ts) | Added | 6 end-to-end HTTP + persistence tests covering V1 non-mutation, 46-strategy catalog, immutable revisions, curated store + zero-HTTP exact/drift replay, schema-driven matrix (`<= 64`), and chart series for `bt-...` & `sb-...`. |

---

## 2. Verification Results (All Run After Final Code Edit)

| Check Command | Outcome | Observed Scope & Details |
|---|---|---|
| `npm.cmd run typecheck` | **PASS** (exit 0) | Full `tsc --noEmit --project tsconfig.test.json` clean with 0 diagnostics. |
| `npm.cmd run lint` | **PASS** (exit 0) | `0` ESLint errors across all `src/**/*.ts`, `tests/**/*.ts`, and scripts; `0` warnings in Phase 7 files (`37` pre-existing `@typescript-eslint/no-explicit-any` warnings in unrelated existing test files). |
| `npm.cmd run build` | **PASS** (exit 0) | `rimraf dist && tsc` succeeded cleanly. |
| `npx.cmd vitest run tests/unit/coindcx/phase7-workspace-and-saved-backtests.test.ts --maxWorkers=2` | **PASS** (exit 0) | `1 passed (1)` file, `6 passed (6)` tests (3.34s test duration). |
| `npx.cmd vitest run tests/unit/coindcx/dashboard-server.test.ts tests/unit/coindcx/workspace-engine.test.ts tests/unit/coindcx/perpetual-foundation-api.test.ts tests/unit/coindcx/data-lake-history.test.ts --maxWorkers=2` | **PASS** (exit 0) | `4 passed (4)` files (`workspace-engine.test.ts` 24/24, `data-lake-history.test.ts` 13/13, `dashboard-server.test.ts` 18/18, `perpetual-foundation-api.test.ts` 2/2), `57 passed (57)` tests. |
| `npx.cmd vitest run tests/unit/strategies tests/architecture --maxWorkers=2` | **47/49 files PASS; 2 timeout-only** | `47 passed \| 2 failed (49)` files, `1069 passed \| 2 failed (1071)` tests. Both failures were 5000ms default `testTimeout` expirations on cold Windows TypeScript AST scans (`phase18b-practical-cancel-transport-provenance-boundary.test.ts` & `phase18b-practical-shadow-boundary.test.ts`). `phase14-import-graph.test.ts` (29/29) and all strategy suites passed. |
| `npx.cmd vitest run tests/architecture/phase18b-practical-cancel-transport-provenance-boundary.test.ts tests/architecture/phase18b-practical-shadow-boundary.test.ts tests/architecture/rest-limiter-coverage.test.ts --testTimeout=30000 --maxWorkers=1` | **PASS** (exit 0) | Re-ran the 2 AST-scan timeout files + `rest-limiter-coverage.test.ts` with extended timeout (no relaxed assertions): `3 passed (3)` files, `54 passed (54)` tests (`phase18b-practical-shadow-boundary` 34/34, `rest-limiter-coverage` 13/13, `phase18b-practical-cancel-transport-provenance-boundary` 7/7). |

---

## 3. Security, Backward-Compatibility & Architecture Proofs

1. **V1 `.local/workspace-state.json` Backward Compatibility:** Verified in `phase7-workspace-and-saved-backtests.test.ts` by loading a copy of real V1 `.local/workspace-state.json` via `WorkspaceStore.open(...)`: envelope format remained `LOCAL_QUANT_WORKSPACE_V1`, `verifyPersistence().status === 'VERIFIED'`, `effectiveSavedStrategy(...)` defaulted missing optional revision metadata in memory (`revision >= 1`, `parentRevisionId: null`, `archived: false`, `coinAssignment: 'ALL'`), and SHA-256 digests of both the copy and repository `.local/workspace-state.json` remained unchanged.
2. **Saved Backtests Isolation & Zero-HTTP Replay (`EXACT_MATCH` vs `DRIFT_DETECTED`):** Curated entries persist exclusively in `.local/saved-backtests.json` without modifying `.local/backtest-reports/*.json`. Metadata `PATCH` updates (`name`, `notes`, `tags`) preserve `fingerprint.reportHash` and sealed `report` payloads byte-for-byte. Offline `POST /api/saved-backtests/:id/replay` verifies with mock `getCandles`, `getInrFuturesInstrument`, and `readSettlementConversion` strictly uncalled (`0` external calls), returning `EXACT_MATCH` (including `CURRENT_PROVIDER_SNAPSHOT` key-order fidelity) and detecting `STRATEGY_REVISION_CHANGED` and `DATASET_HASH_CHANGED` drift.
3. **M2 REST Limiter & Import-Graph Boundaries:** `tests/architecture/rest-limiter-coverage.test.ts` (`13/13`) and `tests/architecture/phase14-import-graph.test.ts` (`29/29`) passed after all Phase 7 edits, confirming zero new HTTP transport sites and zero live order-mutation symbols in `src/dashboard/**`.
4. **Protected Zones Untouched (`git status --short`):**
   - Modified: `src/dashboard/server.ts`, `src/dashboard/workspace-engine.ts`, `src/dashboard/workspace-store.ts`.
   - Added: `src/dashboard/chart-series.ts`, `src/dashboard/saved-backtests-store.ts`, `tests/unit/coindcx/phase7-workspace-and-saved-backtests.test.ts`, `docs/PHASE7_VERIFICATION_REPORT.md`.
   - Zero modifications to `src/indicators/**`, `src/backtest/**`, `src/risk/**`, `src/strategies/**`, `src/dashboard/public/**`, `prisma/**`, `.local/**`, or `C:\TSA\delta-futures-bot` source code.
