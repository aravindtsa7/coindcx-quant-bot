# Phase 8 Verification Report — Offline Interactive Candlestick Chart & Unified 2-Column Research Lab UI

**Status:** COMPLETE (Offline Stages I–J verified; paused before Phase 9 Saved-Result to Paper Eligibility Integration)  
**Target Workspace:** `C:\TSA\coindcx-quant-bot-clean` (`feature/m2-w1-limiter-scheduler`)  
**Baseline Reminder:** Full repository acceptance remains gated by the 15 pre-existing Prisma metadata and Windows filesystem-permission failures documented in prior phases; this report does not claim a clean baseline across unrelated database/permission tests.

---

## 1. Deliverables Implemented

| File | Change Type | Responsibility |
|---|---|---|
| [`src/dashboard/public/ui-core.js`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/ui-core.js) | Modified | Preserved all 42 screens, 5 nav groups / 18 links, and existing `kernels`/`futuresKernels` exports; added `advancedDefaults`, `advancedConfig`, `catalogEntries`, `catalogById`, `parametersForStrategy`, and complete EN/TA `phase8I18nKeys` + `tamil` translations. |
| [`src/dashboard/public/research-chart.js`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/research-chart.js) | Added | Zero-CDN UMD HTML5 Canvas candlestick chart (`createChartState`, `computeViewport`, `formatTooltipData`, `mount`) rendering OHLCV, volume histogram, toggleable overlays across `PRICE`/`OSCILLATOR` panes, trade entry/exit markers, SL/TP/BE/trailing/liquidation `tradeLines`, wheel/button zoom, click-drag pan, reset, expand/fullscreen toggle, crosshair tooltip, and empty state. |
| [`src/dashboard/public/strategy-lab.js`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/strategy-lab.js) | Added | Unified 2-column Research Lab (`#backtest`) across all 46 catalog strategies, inline collapsible `<section id="advanced-settings-drawer" hidden>`, stale-preview banner, KPI ribbon, 8 lower tabs (`Overview`, `Trades`, `Equity / DD`, `Blocked & Diagnostics`, `Walk-Forward`, `Fees & Funding`, `Audit / Evidence`, `Saved Results`), Run → Preview → Name & Save workflow, Curated Saved Results workbench with side-by-side compare & `EXACT_MATCH`/`DRIFT_DETECTED` replay, disabled Phase 9 Deploy-to-Paper hook, 46-strategy `#strategies`, grouped `#builder` revisions, `#strategy-lab-dialog`, and schema-driven `<= 64` cell `#matrix`. |
| [`src/dashboard/public/index.html`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/index.html) | Modified | Loaded local `/research-chart.js` and `/strategy-lab.js` scripts (zero external CDN URLs) and added `#strategy-lab-dialog`. |
| [`src/dashboard/public/styles.css`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/styles.css) | Modified | Added dark-terminal styles for `.research-lab`, `.advanced-drawer`, `.stale-banner`, `.lab-tabs`, `.capability-disabled`, `.rc-shell` / `.rc-fullscreen`, and responsive mobile breakpoints. |
| [`src/dashboard/public/app.js`](file:///c:/TSA/coindcx-quant-bot-clean/src/dashboard/public/app.js) | Modified | Extended `api()` for `PUT`/`PATCH`/`DELETE`, wired `WorkspaceStrategyLab` and `ResearchChart` cleanly alongside existing `#results` and `#ledger` routes, and preserved `LIVE LOCKED` invariants. |
| [`tests/unit/coindcx/dashboard-ui-render.test.ts`](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/coindcx/dashboard-ui-render.test.ts) | Modified | Loaded `research-chart.js` and `strategy-lab.js` into the VM fixture and verified inline `#backtest` submission renders results directly in the Research Lab while `#results` deep-links remain functional. |
| [`tests/unit/coindcx/phase8-research-lab-ui.test.ts`](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/coindcx/phase8-research-lab-ui.test.ts) | Added | 5 end-to-end UI, CSP, EN/TA i18n, canvas chart, Research Lab, Curated Saved Results, Strategy Library, Builder, and Matrix tests. |

---

## 2. Verification Results (All Run After Final Code Edit)

| Check Command | Outcome | Observed Scope & Details |
|---|---|---|
| `npx.cmd vitest run tests/unit/coindcx/phase8-research-lab-ui.test.ts --maxWorkers=2` | **PASS** (exit 0) | `1 passed (1)` file, `5 passed (5)` tests. |
| `npx.cmd vitest run tests/unit/coindcx/dashboard-ui.test.ts tests/unit/coindcx/dashboard-ui-render.test.ts tests/unit/coindcx/futures-strategies-ui.test.ts tests/unit/coindcx/dashboard-server.test.ts --maxWorkers=2` | **PASS** (exit 0) | `4 passed (4)` files (`dashboard-server.test.ts` 18/18, `futures-strategies-ui.test.ts` 6/6, `dashboard-ui.test.ts` 13/13, `dashboard-ui-render.test.ts` 18/18), `55 passed (55)` tests. |
| `npx.cmd vitest run tests/architecture --testTimeout=30000 --maxWorkers=2` | **PASS** (exit 0) | `35 passed (35)` files, `787 passed (787)` tests (including `rest-limiter-coverage.test.ts` `13/13` and `phase14-import-graph.test.ts` `29/29`). |
| `npm.cmd run typecheck` | **PASS** (exit 0) | `tsc --noEmit --project tsconfig.test.json` clean with 0 diagnostics. |
| `npm.cmd run lint` | **PASS** (exit 0) | `0` ESLint errors across all `src/**/*.ts`, `tests/**/*.ts`, and scripts (`49` pre-existing test `@typescript-eslint/no-explicit-any` warnings only; `0` errors). |
| `npm.cmd run build` | **PASS** (exit 0) | `rimraf dist && tsc` succeeded cleanly. |

---

## 3. Guardrail, CSP & UI Contract Proofs

1. **Strict Zero-CDN & Unchanged CSP:** Confirmed zero external `http://`/`https://` CDN URLs across `index.html`, `styles.css`, `app.js`, `research-chart.js`, and `strategy-lab.js`, and verified `GET /` via `createDashboardServer` returns the unchanged strict CSP `"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"`.
2. **42 Screens, 5 Nav Groups / 18 Links & EN/TA Completeness:** All 42 screens mount with `#results` and `#ledger` deep-links intact, `LIVE LOCKED` permanent, `1x–20x` leverage cap preserved, and every key in `ui.phase8I18nKeys` verified to have a distinct non-empty Tamil (`ta`) translation.
3. **Research Lab Controls & Unsupported Capability Disclosures:** Verified `#advanced-settings-drawer` renders as an inline collapsible `<section hidden>` (not a `<dialog>`), stale-preview banner flips visible on input edits after a run, **Backtest MTM Daily Breaker** label is explicit, `UNSUPPORTED_PROVIDER_CAPABILITY` inputs for Historical 8h Funding and Mark-Price 1m Triggers remain `disabled`, and `Deploy to Paper (Phase 9)` hook buttons remain `disabled` until Phase 9.
4. **Protected Zones Untouched (`git status --short`):** Only `src/dashboard/public/**`, `tests/unit/coindcx/dashboard-ui-render.test.ts`, `tests/unit/coindcx/phase8-research-lab-ui.test.ts`, and `docs/PHASE8_VERIFICATION_REPORT.md` touched. Zero modifications to `server.ts`, backend code, `src/indicators/**`, `src/backtest/**`, `src/risk/**`, `src/strategies/**`, `prisma/**`, `.local/**`, or `C:\TSA\delta-futures-bot` source code.
