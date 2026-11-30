# Phase 4B Verification Report

## 1. Baseline & Scope Summary

- **Target Workspace**: `C:\TSA\coindcx-quant-bot-clean`, branch `feature/m2-w1-limiter-scheduler`, HEAD `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9`.
- **Delta Reference Workspace**: `C:\TSA\delta-futures-bot` (`main` @ `956adbc6c7e6ca313d00678e89bf6436312e6d65`, `strategies.py` SHA-256 `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775`), confirmed completely unmodified.
- **Delivered Scope**: Eight Phase 4B Delta custom rule evaluators + parameter contracts + streaming helpers + 8 pinned Python parity fixtures + catalog updates for ONLY those 8 entries (`10` CoinDCX existing / `19` offline Delta templates across `18` unique signal kernels / `17` remaining planned).
- **Retained Artifact Preservation**: All `11` pre-Phase-4B fixtures (`114` scenarios), all `11` prior Delta modules, all `10` original CoinDCX implementations, `PHASE10_STRATEGY_DEFINITIONS`, `RESEARCH_STRATEGY_DEFINITIONS`, Phase 8/9/17/18B protected modules, Prisma migrations, and `.local/**` remained unmodified.

---

## 2. Final Verification Results (Executed After Last Source Edit)

| Check | Command | Exit | Result | Notes |
|---|---|---:|---|---|
| Typecheck | `npm.cmd run typecheck` | 0 | PASS | `tsc --noEmit --project tsconfig.test.json` — 0 errors |
| Lint | `npm.cmd run lint` | 0 | PASS | 0 errors, 37 pre-existing warnings in unrelated test files |
| Build | `npm.cmd run build` | 0 | PASS | `rimraf dist && tsc` — 0 errors |
| Strategies & Architecture | `npx.cmd vitest run tests/unit/strategies tests/architecture --maxWorkers=2` | 0 | PASS | **48/48 files passed, 1,049/1,049 tests passed** (includes `15/15` [delta-phase4b-strategies-parity.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-phase4b-strategies-parity.test.ts), `7/7` [strategy-catalog.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/strategy-catalog.test.ts), `68/68` Phase 4A, `54/54` Phase 3/3R.2) |
| Indicators, Backtest & Live Boundaries | `npx.cmd vitest run tests/unit/indicators tests/unit/backtest tests/unit/coindcx/live --maxWorkers=2` | 0 | PASS | **12/12 files passed, 218/218 tests passed** |
| Full Baseline Suite | `npx.cmd vitest run tests/unit tests/architecture --maxWorkers=2 --reporter=dot` | 1 | CONDITIONAL (known baseline) | **333 passed / 3 failed (336 files); 6,911 passed / 15 failed (6,926 tests)**; 0 new failures (`+1` file, `+15` passing tests over Phase 4A) |

### Known Open Pre-Existing Baseline Failures (`15` Tests Across `3` Files)

The full suite reproduces exclusively the `15` pre-existing environment/Prisma blockers unrelated to Delta parity work:
1. [m4-lineage-export.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/scripts/m4-lineage-export.test.ts) (`3` failed): Windows junction/symlink `EPERM` & local Prisma metadata path checks.
2. [m4-synthetic-mysql.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/scripts/m4-synthetic-mysql.test.ts) (`6` failed): Prisma `schemaEnvPath` metadata assertions.
3. [private-stream-diagnostics-export.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/coindcx/ws/private-stream-diagnostics-export.test.ts) (`6` failed): Windows sandbox sidecar/worker symlink/atomic permissions.

**Status Disclosure**: Because those `15` baseline failures remain open, overall repository acceptance stays **CONDITIONAL PASS FOR OFFLINE PHASE 4B DEVELOPMENT ONLY** (final end-to-end acceptance cannot claim an unconditional zero-failure repo baseline while those 3 files fail on Windows/Prisma).

---

## 3. Isolated Offline Performance Benchmarks

Executed sequentially in isolated processes via [bench-delta-phase4b.ts](file:///c:/TSA/coindcx-quant-bot-clean/scripts/research/bench-delta-phase4b.ts) (`--mode=stages|batch|inc|45m`) reusing `ValidatedClosed4hMacroSource`:

> [!NOTE]
> **Scope & Memory Methodology**: Benchmarks measure offline Phase 4B strategy evaluators only (NOT the full backtest engine, order book, or CoinDCX execution pipeline). Memory figures (`heapMb`, `rssMb`) were sampled periodically (`<= 2048`-bar stride) via `process.memoryUsage()` **without `--expose-gc`** — they are sampled observations, not guaranteed GC-free peak allocations.

### `525,600`-Bar Throughput Summary (15m Strategy Bars + Aligned 4h Macro Source)

| Rule ID | Stage Prep (ms) | Cond Eval (ms) | Signal Gen (ms) | Full Batch Total (ms) | Batch Sampled Heap / RSS (MB) | Incremental 525.6k Total (ms) | Inc Sampled Max Heap / RSS (MB) | Signals Fired |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `bb_squeeze_quick_tp` | 667.83 | 15.61 | 6.33 | 1004.9 | 484.13 / 608.67 | 1,566.51 | 203.93 / 319.82 | 2,149 |
| `supertrend_ema_pullback` | 592.08 | 8.74 | 2.68 | 970.08 | 917.70 / 1,102.79 | 977.06 | 204.00 / 321.07 | 4,318 |
| `donchian_adx_breakout` | 510.39 | 15.67 | 2.69 | 1,279.27 | 632.65 / 1,141.63 | 1,204.38 | 203.92 / 321.12 | 3,388 |
| `ema_swing_4h` | 363.69 | 8.76 | 3.73 | 744.37 | 932.29 / 1,252.51 | 1,130.94 | 204.16 / 321.24 | 9,196 |
| `keltner_momentum` | 956.71 | 19.79 | 3.33 | 1,233.69 | 1,418.26 / 1,578.14 | 1,981.67 | 204.26 / 320.83 | 1,437 |
| `ema_pullback_scalp` | 378.53 | 10.46 | 2.66 | 2,285.08 | 497.97 / 1,632.39 | 1,183.30 | 204.26 / 321.12 | 2,900 |
| `bb_rsi_snapback` | 281.74 | 12.90 | 6.75 | 1,294.97 | 738.76 / 1,708.66 | 952.21 | 204.05 / 320.15 | 21,543 |
| `vwap_st_burst` | 402.92 | 10.87 | 5.53 | 1,522.05 | 1,156.90 / 1,843.35 | 769.72 | 204.32 / 320.73 | 3,159 |

### Independent `45m` Workload (`10,000` 45m Bars + `2,085` Genuine 4h Bars)

| Rule ID | Batch (ms) | Incremental (ms) | Batch Signals | Inc Signals | Sampled Heap / RSS (MB) |
|---|---:|---:|---:|---:|---:|
| `bb_squeeze_quick_tp` | 36.35 | 29.24 | 50 | 50 | 29.11 / 92.25 |
| `supertrend_ema_pullback` | 16.82 | 20.34 | 83 | 83 | 32.17 / 99.74 |
| `donchian_adx_breakout` | 16.75 | 24.68 | 70 | 70 | 34.10 / 101.77 |
| `ema_swing_4h` | 15.31 | 23.02 | 188 | 188 | 40.77 / 103.27 |
| `keltner_momentum` | 28.76 | 51.80 | 36 | 36 | 48.14 / 126.18 |
| `ema_pullback_scalp` | 18.85 | 19.40 | 75 | 75 | 42.26 / 133.68 |
| `bb_rsi_snapback` | 12.03 | 18.38 | 373 | 373 | 30.12 / 134.08 |
| `vwap_st_burst` | 12.75 | 25.83 | 71 | 71 | 28.10 / 134.08 |

See `EVIDENCE/benchmark-summary.json` for complete per-size metrics across `1,000`, `10,000`, `100,000`, and `525,600` bars.
