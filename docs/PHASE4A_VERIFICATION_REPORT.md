# Phase 4A Verification Report — Preflight Hardening & Seven Delta Custom Strategies

## 1. Repository Provenance & Protected Boundary Status

| Item | Value |
|---|---|
| Target Repository & Branch | `coindcx-quant-bot` (`C:\TSA\coindcx-quant-bot-clean`) · `feature/m2-w1-limiter-scheduler` |
| Target Baseline Commit (`HEAD`) | `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9` |
| Delta Reference Commit & `strategies.py` SHA-256 | `956adbc6c7e6ca313d00678e89bf6436312e6d65` · `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775` |
| Python Reference Environment | Python `3.12.10` · Pandas `3.0.6` · NumPy `2.5.4` |
| Public Delta Activation / Live Trading | `PUBLIC_DELTA_STRATEGY_ACTIVATION: NO` · `LIVE_TRADING_STATUS: LOCKED` · `PHASE_4B_AUTHORIZATION: NOT_GRANTED` |
| Protected Files & Operational State | Untouched (`PROTECTED_FILES_CHANGED: NO`, `OPERATIONAL_STATE_CHANGED: NO`, `ORIGINAL_STRATEGY_BEHAVIOR_CHANGED: NO`) |

---

## 2. Pre-Phase-4A Inventory & Mandatory Preflight Hardening (`A`, `B`, `C`)

### Pre-Phase-4A SHA-256 Anchors (Captured Prior to Any Phase 4A Edit)
- `src/strategies/implementations/delta/signal-helpers.ts`: `d0f99f8f1ecb9f9ec112ea7b2b46b27e8c286aaaec8346867ca765ea6a2864c6`
- `src/strategies/core/strategy-catalog.ts`: `4b6c495988ab7dab8cebb706b050048416cd7ca4309b1829545e90ed9d3f1532`
- `src/strategies/core/delta-parameter-contracts.ts`: `0efab4713b8ee72800aeb554e33db398dfefc4ab58d42d99367ca1a1e2c49b40`
- `src/strategies/implementations/delta/index.ts`: `cdce7668425fbc2b13cb4340ee3ef984fa0592177d042f2519a0ee6d7a4af126`
- `src/strategies/implementations/delta/types.ts`: `44e6fee1165a684459a082ac5ea90a1a7463e950c574631322ea0b34c07a36fc`
- `src/strategies/index.ts`: `316c9fba689b6e5b05ceb8620760827185d711372946a25dd12d1d4328f9f071`
- `src/integration/coindcx/live/practical-backtest-runner.ts`: `a63ad5aad77675fcd2c785f7a7cd92b0f9e2732c3b9fa90c761f99e75dfec431`

### Preflight Reproductions (Pre-Fix vs Post-Fix on `./dist/strategies` + [delta-preflight-4a.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-preflight-4a.test.ts))

| Check | Pre-Fix Reproduction (`node -e` on Phase 3R.2 `./dist/strategies`) | Remediation in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts) | Post-Fix Observed Output |
|---|---|---|---|
| **A — Malformed Eval Candle** | 15m evaluator accepted candle spanning `1440000000ms` (`T0 -> bar 100 close`) and returned `{ allowLong100: true }` | Added `assertValidSingleDeltaCandle(candle, this.#lastEvaluatedCandle, this.#htfMinutes, { gapPolicy: this.#strategyGapPolicy, label: 'strategy' })` FIRST inside `update()` before `prepareUpdatePlan()` or any state mutation | Throws `INVALID_DELTA_CANDLE_DURATION(strategy): expected=900000ms actual=1440000000`; `#mode`, cursor, EMAs, and `#lastEvaluatedCandle` remain untouched |
| **B — Historical Rewind** | Rewinding to `T0` after evaluating bar 100 close returned `{ allowLong100: true }` | Maintained cloned immutable `#lastEvaluatedCandle` updated only after both candle and macro validations pass; duplicate/overlapping/out-of-order candles throw before touching cursor/EMAs/queue | Throws `OVERLAPPING_OR_OUT_OF_ORDER_DELTA_CANDLE(strategy): prevClose=1705507200000 curOpen=1704067200000`; subsequent forward bars recover cleanly |
| **C — Mutable Regime Output** | Setting `res.allowLong100 = false` poisoned the next `update()` to `{ allowLong100: false }` | Froze `MacroRegimeFlags` via `Object.freeze(...)` in `applyClosed4hBarToEmas()` alongside already-frozen `EMPTY_REGIME_FLAGS` | `Object.isFrozen(regime) === true`; caller mutation throws `TypeError` in strict mode and leaves subsequent outputs `{ allowLong100: true }` |

Preflight acceptance suite passed `5/5` files (`84/84` tests including all `51` retained strategy scenarios, `13,258` candles, `87` signals, `0` mismatches) prior to continuing into Phase 4A.

---

## 3. Phase 4A Deliverables Summary

- **Shared Parameter Contracts**: Extended [delta-parameter-contracts.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-parameter-contracts.ts) (`DELTA_PHASE4A_RULE_PARAMETER_CONTRACTS`, `DELTA_ALL_RULE_PARAMETER_CONTRACTS`), preserving `PYTHON_SOURCE` clamping vs `PUBLIC_CATALOG` validation, UI preset defaults (`ema_cross` 70/30 vs Python 75/25), UTC window invariant (`0 <= start < end <= 24`), and canonical hash determinism.
- **Streaming Indicators**: Added `StreamingSupertrend`, `StreamingMacd`, and shared atomic custody runner `createOfflineDeltaIncrementalRunner` in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts).
- **Seven Offline Implementations**: [ema-cross.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/ema-cross.ts), [delta-supertrend.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/delta-supertrend.ts), [rsi-reversal.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/rsi-reversal.ts), [bollinger-breakout.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bollinger-breakout.ts), [macd-cross.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/macd-cross.ts), [ema-macd-pullback.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/ema-macd-pullback.ts), [session-orb-breakout.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/session-orb-breakout.ts), wired into offline-only [delta/index.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/index.ts).
- **Catalog Partition ([strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts))**: `46` total entries = **`10`** `EXISTING_IMPLEMENTATION` + **`11`** `IMPLEMENTED_OFFLINE_ONLY` (4 Phase 3 `@2.0.0-delta` + 7 Phase 4A `1.0.0`, all `PARITY_VERIFIED`) + **`25`** `PLANNED_TEMPLATE`.
- **Parity Matrix**: See [DELTA_PHASE4A_SIGNAL_PARITY.md](file:///c:/TSA/coindcx-quant-bot-clean/docs/DELTA_PHASE4A_SIGNAL_PARITY.md) — `63` scenarios, `18,658` closed candles, `183` LONG / `131` SHORT signals, `0` condition/signal/chunk mismatches, plus all `51` Phase 3 scenarios (`13,258` candles, `45` LONG / `42` SHORT, `0` mismatches) preserved.

---

## 4. Mandatory Command Verification Ledger (Executed After Final Code Edit)

| Command | Exit Code | Duration | Passed / Failed / Total | Notes |
|---|---:|---:|---|---|
| `npm.cmd run typecheck` | `0` | — | `PASS` | `tsc --noEmit --project tsconfig.test.json` (`0` errors) |
| `npm.cmd run lint` | `0` | — | `0` errors / `37` pre-existing warnings | Unchanged warnings only in unrelated CoinDCX/persistence test files |
| `npm.cmd run build` | `0` | — | `PASS` | `rimraf dist && tsc` (`0` errors) |
| `npx.cmd vitest run tests/unit/strategies tests/architecture --maxWorkers=2` | `0` | `52.76s` | `47/47` files · `1,034/1,034` tests passed | Includes Phase 4A parity (`68/68`), Phase 3R retained (`54/54`), preflight (`3/3`), original-10 SHA-256 lock (`4/4`), architecture boundary (`36` suites) |
| `npx.cmd vitest run tests/unit/indicators tests/unit/backtest tests/unit/coindcx/live --maxWorkers=2` | `0` | `4.39s` | `12/12` files · `218/218` tests passed | Phase 8 indicators + Phase 9 backtest engine verified |
| `npx.cmd vitest run tests/unit tests/architecture --maxWorkers=2 --reporter=dot` | `1` | `284.41s` | `332/335` files passed · `6,896/6,911` tests passed · `15` failed | Executed independently of benchmarks; **zero extra timeouts**; only the exact `15` pre-existing baseline failures reproduced |

### Pre-Existing Open Baseline Failures (Unchanged Acceptance Blockers — Do Not Claim Clean Baseline)
1. `tests/unit/scripts/m4-synthetic-mysql.test.ts` (**6 failed** — pre-existing Prisma `schemaEnvPath` metadata issue).
2. `tests/unit/coindcx/ws/private-stream-diagnostics-export.test.ts` (**6 failed** — pre-existing Windows atomic sidecar/rename/worker failures).
3. `tests/unit/scripts/m4-lineage-export.test.ts` (**3 failed** — pre-existing Prisma `schemaEnvPath` + Windows symlink `EPERM`).
