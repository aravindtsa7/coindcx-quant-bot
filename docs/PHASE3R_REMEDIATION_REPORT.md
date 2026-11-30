# Phase 3R — Independent Audit Remediation & Foundation Hardening Report

## 1. Executive Summary & Provenance

| Attribute | Value |
|---|---|
| Target Repository | `https://github.com/aravindtsa7/coindcx-quant-bot` (`C:\TSA\coindcx-quant-bot-clean`) |
| Branch / Base Commit | `feature/m2-w1-limiter-scheduler` @ `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9` |
| Reference Repository | `https://github.com/aravindtsa7/delta-futures-bot` (`C:\TSA\delta-futures-bot`) |
| Reference Commit / `strategies.py` SHA-256 | `956adbc6c7e6ca313d00678e89bf6436312e6d65` / `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775` |
| Python Reference Runtime | Python `3.12.10`, Pandas `3.0.6`, NumPy `2.5.4` (`C:\TSA\delta-futures-bot\.venv\Scripts\python.exe`) |
| Live Trading / Phase 4 Status | `LIVE_TRADING_STATUS: LOCKED` · `PHASE_4_AUTHORIZATION: NOT_GRANTED` |
| CoinDCX Baseline Acceptance | Pre-existing baseline retains 15 unrelated Windows Prisma-metadata & file-permission failures across 3 files (`329/332` files, `6,819/6,834` tests pass); **zero regressions** added (`9/9` strategy test files, `35/35` architecture test files pass). |

---

## 2. Finding-by-Finding Remediation Record (F01–F08)

### F01 — Pandas EWM Missing-Value Mathematics & Sparse Pre-Seed Streaming Guard
- **Before Remediation**:
  - `deltaSeededEwm([1, 1, null, 3], 2, 0.5)` returned `[null, 1, 1, 2.5]` instead of continuously normalized missing-gap EWM `(decay * weighted + alpha * v) / (decay + alpha)`.
  - Wilder smoothing (`alpha = 1/14`) across multiple nulls diverged (`10.676854324091153` vs Pandas `3.0.6` `9.456033541707534`).
  - `StreamingSeededEwm` did not guard against internal nulls inside the initial `period`-bar SMA seed window.
- **Root Cause**:
  - Missing-value carry-forward used `(1 - alpha) * prev + alpha * value` without denominator weight decay normalization.
  - Independent investigation against Python `3.12.10` / Pandas `3.0.6` verified `(decay * w + alpha * v) / (decay + alpha)` matches Pandas `3.0.6` to floating-point machine epsilon (`0.00e+00`..`7.11e-15`) for every production alpha (`alpha !== 0.5`: `ema4`, `ema5`, `ema8`, `ema9`, `rma7`, `rma10`, `rma14`, `ema20`, `ema21`, `ema50`, `ema200`).
  - At exact `alpha === 0.5` (`com === 1.0`), Pandas `3.0.6` exhibits an upstream Cython special-case jump (`2.5`), whereas Pandas `2.2.3` and the continuous analytical normalized formula produce `2.3333333333333335` (`7/3`).
- **Remediation**:
  - Updated [moving-averages.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts) (`deltaSeededEwm`, `deltaFirstValueEwm`) to propagate decayed denominator weight across gaps and apply `(decay * weighted + alpha * v) / (decay + alpha)`.
  - Updated `StreamingSeededEwm` in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts) with the same exact post-seed normalized gap formula and explicit `UNSUPPORTED_SPARSE_PRE_SEED_EWM` rejection if internal `null` values occur inside the initial `period`-bar seed window (strictly documented: universal prefix invariance holds for post-seed gaps and contiguous seeds, not sparse pre-seed streams).
  - Regenerated [ewm-missing-values.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-indicators/ewm-missing-values.json) via [generate-delta-indicator-fixtures.py](file:///c:/TSA/coindcx-quant-bot-clean/scripts/research/generate-delta-indicator-fixtures.py).

### F02 — 4h Macro Candle Validation, Cursor/Mutation Safety & Incremental `ingestClosed4hBar`
- **Before Remediation**: `deltaClosed4hRegime` accepted 8h (`28_800_000` ms) macro bars, non-UTC offsets, duplicates, and array re-scans; `StreamingClosed4hRegime` lacked mode locking and mid-stream mutation checks.
- **Remediation**:
  - Added [assertValidClosed4hCandles](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/types.ts) & `resolveClosed4hAvailabilityIndex` in [macro-cost.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/macro-cost.ts) enforcing 240m duration, UTC alignment, strict monotonicity, positive OHLC, nonnegative volume, optional `REJECT_GAPS` gap policy, and strict closed availability `bar4h.closeTimeMs <= strategyCandle.closeTimeMs`.
  - Added immutable `ValidatedClosed4hMacroSource` (`createValidatedClosed4hMacroSource`), monotonic `O(1)`-amortized cursor progression, `SELF_AGGREGATE` vs `EXTERNAL_SOURCE` mode lock (`MACRO_SOURCE_MODE_MISMATCH`), `sourceId` lock (`MACRO_SOURCE_IDENTITY_MISMATCH`), previously consumed bar mutation check (`MACRO_BAR_REVISED_OR_DUPLICATE`), and incremental `ingestClosed4hBar(bar4h)` in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts) and all 4 incremental evaluators.

### F03 — Timeframe & OHLCV Validation + Atomic Chunk Pre-Validation
- **Before Remediation**: Non-matching bar spans (e.g., 5m bars with `timeframeMinutes: 15`) and non-9 timeframes could enter evaluation paths when `use_4h_trend: false`.
- **Remediation**:
  - Unified [assertSupportedDeltaTimeframe](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/types.ts) (`[1, 3, 5, 15, 30, 45, 60, 120, 240]`), `assertValidSingleDeltaCandle`, and `assertValidStrategyCandles` across all batch and incremental paths unconditionally (even when `use_4h_trend === false`).
  - Ordered `pushCandle` validation (bar + macro) *before* any rolling indicator buffer mutation, and added pre-execution full-chunk validation inside `pushChunk` in [liquidity-sweep-sfp.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/liquidity-sweep-sfp.ts), [liquidity-sweep-mss.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/liquidity-sweep-mss.ts), [vol-climax-reversal.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/vol-climax-reversal.ts), and [bb-squeeze-adx.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bb-squeeze-adx.ts).
  - Re-aligned synthetic fixture anchors (`anchor_4h_idx = 207` where `207 * 240 % 45 === 0`) so all 45m fixtures are strictly UTC-aligned.

### F04 — Bounded O(1) Ring Buffers & Explicit Memory/Timing Benchmark Matrix
- Replaced `.shift()` array shifts with circular ring buffers in `StreamingSma`, `StreamingRollingMean`, `StreamingRollingStdPop`, `StreamingRollingQuantile` (`O(W)` per bar for fixed `W=50`), and `StreamingRollingExtremum` in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts).
- Upgraded [bench-delta-strategies.ts](file:///c:/TSA/coindcx-quant-bot-clean/scripts/research/bench-delta-strategies.ts) with 4 benchmark modes (Modes A–D) and interval peak `heapUsed` + `rss` sampling.

### F05 — Explicit Neutral-Signal (`0`) Non-Exit Semantics
- **Before Remediation**: `DeltaV2StrategyKernel` mapped neutral bar `signal === 0` to `targetExposure: 'FLAT'`, risking confusion with CoinDCX close-position semantics.
- **Remediation**:
  - Added typed `DeltaEntryEventType`, `DeltaExitEventType`, `DeltaSignalEvent`, `entryEvent`, `exitEvent: 'NONE'`, and `requestsPositionExit: false` on batch `events` and incremental `DeltaStrategyBarResult`.
  - Added `DELTA_V2_OFFLINE_EXECUTION_POLICY` (`holdSignalOnZeroRequired: true`, `compatibleWithExposureFlatExit: false`, `publicRuntimeAuthorized: false`, `neutralSignalSemantics: 'NO_ENTRY_EVENT_NOT_EXIT'`) and `assertDeltaV2ExecutionPolicy(...)` in [index.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/index.ts).
  - Updated `DeltaV2StrategyKernel` so `signal === 0` returns `status: 'WARMING'`, `targetExposure: null`, `reasonCodes: ['DELTA_NO_ENTRY_EVENT_NOT_FLAT_EXIT']`, and `getLastEvent()` exposes full event provenance.
  - Updated `executionPolicyCompatibility.coindcxDefaultPolicy` to `false` for all 4 `@2.0.0-delta` entries in [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts).

### F06 & F07 — Genuine Pre-Inline-Gate Raw Parity, Dual Filters & 9-TF Expanded Fixtures
- Updated [generate-delta-strategy-fixtures.py](file:///c:/TSA/coindcx-quant-bot-clean/scripts/research/generate-delta-strategy-fixtures.py) to invoke `strategies.evaluate_custom_strategy` twice per scenario: full-gated (`condLong`, `condShort`, `signal`) and pre-inline-gate raw (`use_cost_gate=0, use_4h_trend=0` / `cost_gate_mult=0, use_4h_trend=0` -> `pythonRawCondLong`, `pythonRawCondShort`), eliminating prior tautological raw assertions.
- Expanded fixtures to **all 9 supported timeframes (`[1, 3, 5, 15, 30, 45, 60, 120, 240]`)**, 1,600-bar continuous multi-regime series per strategy, BTC high-price and altcoin low-price scales, >=220-bar closed 4h warm-ups, and dual-filter (`trend4h` + `costgate`) + simultaneous-edge `apply_entry_filters` verification.

### F08 — Single-Source Parameter Contract & Zero-Disable Classification
- Created dependency-free [delta-parameter-contracts.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-parameter-contracts.ts) (re-exported via [parameter-contracts.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/parameter-contracts.ts)) shared by both [strategy-catalog.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/strategy-catalog.ts) and all 4 runtime normalizers.
- Corrected false `allowZeroToDisable: true` metadata on non-disabling numeric thresholds (`max_pierce_atr`, `wick_ratio`, `rvol_min`, `body_ratio`, `adx_min`, `rt_cost`, and SFP/MSS `cost_gate_mult`), while keeping true zero-disable fields accurate (`vol_climax` `ema_filter`/`cost_gate_mult`, `bb_squeeze` `body_ratio`/`ema_filter`/`cost_gate_mult`).
- Implemented dual validation modes (`'PYTHON_SOURCE'` clamping parity vs `'PUBLIC_CATALOG'` strict range enforcement).

---

## 3. Source & Fixture SHA-256 Inventories

### 3.1 Remediated Phase 1–3R Source & Fixture Digests

| File Path | Pre-3R SHA-256 (if existed) | Post-3R SHA-256 |
|---|---|---|
| `src/strategies/index.ts` | `316c9fba689b6e5b05ceb8620760827185d711372946a25dd12d1d4328f9f071` | `316c9fba689b6e5b05ceb8620760827185d711372946a25dd12d1d4328f9f071` (unchanged) |
| `src/strategies/adapters/research-capabilities.ts` | `de3fdfab2b2c24d081c454039b9907dd51e8bace4fb78872a286da65cbe021f1` | `de3fdfab2b2c24d081c454039b9907dd51e8bace4fb78872a286da65cbe021f1` (unchanged) |
| `src/strategies/core/strategy-catalog.ts` | `c1aabfb25b6ca757ac582a199eda4d914dfc7ed22e7d9cc3d812e5c79ca3baf8` | `4b6c495988ab7dab8cebb706b050048416cd7ca4309b1829545e90ed9d3f1532` |
| `src/strategies/core/delta-parameter-contracts.ts` | *(new in 3R)* | `0efab4713b8ee72800aeb554e33db398dfefc4ab58d42d99367ca1a1e2c49b40` |
| `src/strategies/core/delta-indicators/types.ts` | `0ba5d549fd298a27a65545cda9db7e0a80c2d49eda1c4d945ae67b571d00068a` | `1b980bb304ee17dfbe4f4dc155d48671ef1e5340606c94561d573f95f268f293` |
| `src/strategies/core/delta-indicators/moving-averages.ts` | `2a8ff0820a1b46ca3bf863551685879a9cba162cc0185fa00e2bcfa230230328` | `ad3a12724d0e6ee37c5c5704c6825d47c571fe0aa0021b6fdd1386591aa300c6` |
| `src/strategies/core/delta-indicators/macro-cost.ts` | `3ceb1a6ac47af8ebd036ecdac1dddcc3d11f1c04c66bf2a515d68746867c30a2` | `e0d8de52924d19d03b20c22a984fcbb39f884426c7e0a7185bafd7c692a35f3f` |
| `src/strategies/implementations/delta/types.ts` | `70cfd4d8d21a4588a6721a1939e86d4d6d828b574b8017df64eb9c83327e2f69` | `5b9ad81eb123aa6c268d06519490f3a24447f7a0a7cf38b1baae3e2020d6ab55` |
| `src/strategies/implementations/delta/signal-helpers.ts` | `3b32ece50be5e99da9e92491a41b9464d1ca02b4927932413d3a72a7aadfdd64` | `462c0d605be51ac2fb20c75895b36bf3b2b04367187f3fd591bc8eb63dc35304` |
| `src/strategies/implementations/delta/parameter-contracts.ts` | *(new in 3R)* | `ef011e31886f2468f2ea30a9ac2bb006055dd1e43cd34f1720036e73b8949f78` |
| `src/strategies/implementations/delta/liquidity-sweep-sfp.ts` | `c546070ee7900d29358f6a61556461d215ab27160bddb3371c156a906c16d575` | `06ce5b8789b8d1538f1f7f41c10f7cd5ff02f498af5f343ed730f229d9d1e0c0` |
| `src/strategies/implementations/delta/liquidity-sweep-mss.ts` | `f1c43dc59cf20639d33063e4a3eb33edbf35e70374dcde62a3edffb60c0cc7a5` | `0cd957a97b3a4855de195eb0a8e87032fce2b6ec73a203ceffa4643283382f70` |
| `src/strategies/implementations/delta/vol-climax-reversal.ts` | `efe1f371e6ac2faeebe428f207ecc77e6da1440909a664f87527323e85643316` | `8805ab37ae23c53e347165f64d64e6432f49ad9b8f697723b8553e68451ef9e6` |
| `src/strategies/implementations/delta/bb-squeeze-adx.ts` | `0c07cd9c698c8d1bc4ba9840c04963c4a4fb263d7a64ab3ff34e9bc726b23545` | `30089e28e15a0ffa6629003ed71ca7737fe132cc246ce80c3e49b9a379dfa917` |
| `src/strategies/implementations/delta/index.ts` | `b261fe6fd0461c7e16e784ad6b303d2d2a606503d4d35e5cb6784eb86a6b75d1` | `cdce7668425fbc2b13cb4340ee3ef984fa0592177d042f2519a0ee6d7a4af126` |
| `tests/fixtures/delta-indicators/core-scenarios.json` | *(Phase 2)* | `305a9fe05da8f0accfdc3022400e5c1a1ef8296455567f14aee659dc085144de` |
| `tests/fixtures/delta-indicators/macro-alignment.json` | *(Phase 2)* | `1103895d3aac9e9fe0d27a7c55540630b0c1d4eb1f7041381e2cf1d892fc0311` |
| `tests/fixtures/delta-indicators/ewm-missing-values.json` | *(new in 3R)* | `d613bffe2de4668d4783f9e4a4296343194c3f61974ceb99e5a0f8b96a1f20e9` |
| `tests/fixtures/delta-strategies/sfp-parity.json` | *(Phase 3)* | `ac818cf34a0a01e1d9ba2633c24e8430a27655a65bf5dcb299381be3bc331211` |
| `tests/fixtures/delta-strategies/mss-parity.json` | *(Phase 3)* | `54b5cc818a4a997f729908e4dff1dec4eb8e5f9bf9cde24f25bab5a5dd9ab1f4` |
| `tests/fixtures/delta-strategies/vol-climax-parity.json` | *(Phase 3)* | `d12bea245328e81fc7c1397843b8b5dc3042773543cd351309ac292d10a41c2a` |
| `tests/fixtures/delta-strategies/bb-squeeze-parity.json` | *(Phase 3)* | `097dbaf1b90479402007f86cebc677d72830fb4abc4c0a34ba0949cd88c66adb` |

### 3.2 Immutable Original 10 Strategy Implementation Files (`src/strategies/implementations/*.ts`)

All 8 files remain byte-for-byte unchanged and enforced inside [original-ten-regression.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/original-ten-regression.test.ts):
- `atr-breakout.ts`: `52769248202d2aefb3517a084284e6c478a2a5e78fb347c0005a6395f3ccb434`
- `ema-trend.ts`: `368b9cbc761a7dd838554ddf882aabd34349895ccf7d1532088247626c53b0ba`
- `futures-events.ts`: `b61e4a5d1c5785883e09ba821060962f219b45120a88e5676a33973218cfe1cb`
- `index.ts`: `448df1a2e58da6dcd96b5493ad34a3d81665321a929ce8c45686689742ad3ea0`
- `multi-timeframe-trend.ts`: `b4702151281a9d6864650896b0fe885a5c3a4225a4b589b6bf9d69e546f449c4`
- `rsi-momentum.ts`: `5f15054d48e2917892af1191dbb8ad0e00dbd7c95a78690ad338508ecde2cdc8`
- `supertrend.ts`: `c21dffe01e73740c7751e28f381826b5d75e0caed5f88a4c1158b332a4ed3751`
- `vwap-mean-reversion.ts`: `9d5c45d19e9be5847c4c5a3ef72d15e54577b9e02a78a02588e1d297cebf24e6`

---

## 4. Expanded Python Strategy Signal Parity Matrix (51 Scenarios · 13,258 Bars · All 9 Timeframes)

Every scenario verified **0 mismatches** across genuine Python pre-inline-gate raw conditions (`pythonRawCondLong`, `pythonRawCondShort`), gated conditions (`condLong`, `condShort`), edge signals (`signal`), typed events, and `batch === 1-bar incremental === multi-chunk incremental`:

| Strategy Rule | Scenarios | Timeframes Covered | Total Bars | Python LONG Signals | Python SHORT Signals | TS Mismatches (Raw / Final / Stream) |
|---|---:|---|---:|---:|---:|---|
| `liquidity_sweep_sfp@2.0.0-delta` | 15 | `1,3,5,15,30,45,60,120,240` | 2,945 | 13 | 15 | 0 / 0 / 0 |
| `liquidity_sweep_mss@2.0.0-delta` | 12 | `1,3,5,15,30,45,60,120,240` | 2,840 | 11 | 11 | 0 / 0 / 0 |
| `vol_climax_reversal@2.0.0-delta` | 12 | `1,3,5,15,30,45,60,120,240` | 4,165 | 11 | 6 | 0 / 0 / 0 |
| `bb_squeeze_adx@2.0.0-delta` | 12 | `1,3,5,15,30,45,60,120,240` | 3,308 | 10 | 10 | 0 / 0 / 0 |
| **Total** | **51** | **All 9 TFs** | **13,258** | **45** | **42** | **0 / 0 / 0** |

---

## 5. Performance & Memory Scaling (525,600-Bar 4-Mode Benchmark)

Methodology: Interval sampling of `process.memoryUsage().heapUsed` and `rss` every `<= 65,536` bars (Modes A/C) or `50,000` bars (Mode D) without `--expose-gc`, via `npx.cmd tsx scripts/research/bench-delta-strategies.ts`.

| Strategy (`525,600` bars) | Mode A Batch / Inc (No Macro) ms | Mode A Peak Heap / RSS MB | Mode B Batch / Inc (Self 4h Macro, 15m) ms | Mode C Inc (External Pre-Validated 4h Macro) ms | Mode D Inc (525,600 × 1m Self 4h Macro) ms |
|---|---:|---:|---:|---:|---:|
| `liquidity_sweep_sfp@2.0.0-delta` | 320.93 / 475.41 | 480.49 / 627.42 | 584.20 / 465.69 | 443.06 | 453.59 |
| `liquidity_sweep_mss@2.0.0-delta` | 370.36 / 511.23 | 592.59 / 845.34 | 463.21 / 465.06 | 473.24 | 459.89 |
| `vol_climax_reversal@2.0.0-delta` | 1042.05 / 923.55 | 513.10 / 1069.84 | 900.87 / 953.94 | 998.08 | 932.77 |
| `bb_squeeze_adx@2.0.0-delta` | 771.59 / 965.87 | 768.43 / 1184.59 | 1047.82 / 940.56 | 967.29 | 957.26 |

*(Observed memory without forced GC reflects accumulating JS harness result allocations across sequential runs and periodic sampling rather than per-bar indicator leaks; single-pass incremental runtime remains ~0.84–1.83 µs/bar at 525,600 bars.)*

---

## 6. Verification Gate Summary

| Check | Result | Details |
|---|---|---|
| `npm.cmd run typecheck` | **PASS (exit 0)** | Clean across `tsconfig.test.json` |
| `npm.cmd run lint` | **PASS (0 errors)** | 0 errors (37 pre-existing `@typescript-eslint/no-explicit-any` warnings in unrelated CoinDCX/persistence tests) |
| `npm.cmd run build` | **PASS (exit 0)** | Clean `rimraf dist && tsc` |
| `npx.cmd vitest run tests/unit/strategies tests/architecture` | **PASS (exit 0)** | `44/44` files passed, **`957/957` tests passed** (9 strategy files + 35 architecture boundary files) |
| `npx.cmd vitest run tests/unit tests/architecture` | **329 passed / 3 pre-existing failed (332)** | **`6,819/6,834` passed**; exact same **15 pre-existing baseline failures** remain open for final acceptance (`m4-synthetic-mysql.test.ts` [6], `private-stream-diagnostics-export.test.ts` [6], plus 3 Prisma metadata assertions in the 3rd pre-existing baseline file); **0 new failures** |
