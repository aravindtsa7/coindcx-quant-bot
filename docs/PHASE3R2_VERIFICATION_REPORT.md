# Phase 3R.2 — Targeted Macro Input Contract & EWM Parity Verification Report

## 1. Provenance & Scope Boundary

| Item | Value |
|---|---|
| Target Repository & Branch | `coindcx-quant-bot` (`C:\TSA\coindcx-quant-bot-clean`) · `feature/m2-w1-limiter-scheduler` |
| Target Base Commit (`HEAD`) | `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9` |
| Delta Reference Commit & `strategies.py` SHA-256 | `956adbc6c7e6ca313d00678e89bf6436312e6d65` · `98357e5bb2e20edfd0be5b45971769b68526738e3c0c1928d3cedd747c0aa775` |
| Pinned Python Reference Environment | Python `3.12.10` · Pandas `3.0.6` · NumPy `2.5.4` |
| Live Trading / Phase 4 Status | `LIVE_TRADING_STATUS: LOCKED` · `PHASE_4_AUTHORIZATION: NOT_GRANTED` |
| Original 10 CoinDCX Strategies | Byte-for-byte unchanged (`ORIGINAL_STRATEGY_BEHAVIOR_CHANGED: NO`) |

---

## 2. Pre-Fix Reproductions, Root Causes & Targeted Remediations (`R01`–`R07`)

### R01 — Validated Macro Source Authenticity
- **Pre-Fix Reproduction (`node -e ./dist/strategies`)**: Passing an unvalidated object `{ kind: 'VALIDATED_CLOSED_4H_MACRO_SOURCE', sourceId: 'forged', bars4h: [...bars99, bad3h], gapCount: 0, hasGaps: false }` to `new StreamingClosed4hRegime(15, 100, { externalSource: forged })` was accepted and allowed the invalid 3h bar to flip `allowLong100` to `true`:
  `R01_REPRO: {"allowLong200":false,"allowShort200":false,"allowLong100":true,"allowShort100":false}`
- **Root Cause**: `isValidatedClosed4hMacroSource` trusted a spoofable structural `kind` string property, and `StreamingClosed4hRegime` trusted caller-provided `sourceId` / `gapCount` / `hasGaps` without factory-origin authentication.
- **Remediation ([signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts))**:
  - Replaced structural type guard checks with a module-private `WeakMap<object, AuthenticMacroSourceRecord>` (`AUTHENTIC_MACRO_SOURCES`).
  - Added authoritative 64-hex `contentHash` (`strategySha256CanonicalJson`), content-derived `sourceId` (`macro4h:<digest16>`), descriptive optional `label`, and `resolveAuthenticClosed4hMacroSource(...)` which rejects forged objects, shallow copies (`{ ...validSrc }`), and tampered metadata with `FORGED_OR_UNVALIDATED_MACRO_SOURCE`.
- **Verification**: [delta-remediation-3r2.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-remediation-3r2.test.ts) (`R01`) passes across constructor, `update()`, batch evaluation, shallow-copy wrappers, and descriptive label separation.

### R02 — Immutable Candle Custody
- **Pre-Fix Reproduction (`node -e ./dist/strategies`)**: Ingesting 99 rising 4h bars plus `bar100` via `ingestClosed4hBar(bar100)` and mutating caller-owned `bar100.closeTimeMs = bar100.openTimeMs + 15 * 60_000` permitted premature consumption on a single 15m candle:
  `R02_REPRO: {"allowLong200":false,"allowShort200":false,"allowLong100":true,"allowShort100":false}`
- **Root Cause**: `StreamingClosed4hRegime.ingestClosed4hBar`, `StreamingAdx`, and all four incremental strategy evaluators retained direct caller-owned `DeltaCandle` object references (`#lastIngested4h`, `#pendingIncremental4h`, `#prev`, `prevCandle`).
- **Remediation**:
  - Added `cloneFrozenDeltaCandle(c: DeltaCandle)` in [types.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/types.ts).
  - Updated `createValidatedClosed4hMacroSource`, `StreamingClosed4hRegime.ingestClosed4hBar`, and `StreamingClosed4hRegime.update` in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts) to freeze defensive clones and replaced `StreamingAdx.#prev` object storage with scalar primitives (`#prevHigh`, `#prevLow`, `#prevClose`).
  - Updated [liquidity-sweep-sfp.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/liquidity-sweep-sfp.ts), [liquidity-sweep-mss.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/liquidity-sweep-mss.ts), [vol-climax-reversal.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/vol-climax-reversal.ts), and [bb-squeeze-adx.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/bb-squeeze-adx.ts) so `pushCandle` clones inputs on entry and never retains caller references.
- **Verification**: [delta-remediation-3r2.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-remediation-3r2.test.ts) (`R02`) mutates `openTimeMs`, `closeTimeMs`, `open`, `high`, `low`, `close`, and `volume` after ingestion across both 4h bars and all four strategy pipelines; outputs remain bit-for-bit identical to clean replays.

### R03 — Atomic Rejection & Evaluator Recovery
- **Pre-Fix Reproduction (`node -e ./dist/strategies`)**: Passing a 3h bar array to `StreamingClosed4hRegime(240, 100).update(bar0, [bad3h])` threw `INVALID_DELTA_CANDLE_DURATION(macro_4h)` after mutating `this.#mode = 'EXTERNAL_SOURCE'`; subsequent 100 rising 4h candles diverged:
  `R03_REPRO: {"caught":"INVALID_DELTA_CANDLE_DURATION(macro_4h): expected=14400000ms actual=10800000","poisonedAllowLong100":false,"cleanAllowLong100":true}`
- **Remediation**: Refactored `StreamingClosed4hRegime.update` (`prepareUpdatePlan` / `validateExternalInputForUpdate`), `ingestClosed4hBar`, and all four incremental `pushChunk()` implementations so full input & macro validation completes *before* mutating `#mode`, bindings, cursor, pending queues, EMAs, or previous candle state.
- **Verification**: [delta-remediation-3r2.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-remediation-3r2.test.ts) (`R03`) confirms `mode` stays `'UNDECIDED'` after failures across bad arrays, forged wrappers, gap violations, and missing 45m macro bars, and subsequent retries match clean instances identically across all four strategies.

### R04 — Consistent Macro Gap Policy Enforcement
- **Pre-Fix Reproduction (`node -e ./dist/strategies`)**: Binding an `ALLOW_GAPS` source (`hasGaps: true, gapCount: 1`) to `new StreamingClosed4hRegime(15, 100, { macroGapPolicy: 'REJECT_GAPS', externalSource: g })` succeeded silently:
  `R04_REPRO: {"hasGaps":true,"gapCount":1,"acceptedUnderRejectGaps":true}`
- **Remediation**:
  - Enforced `macroGapPolicy === 'REJECT_GAPS' && record.hasGaps` inside `resolveAuthenticClosed4hMacroSource`, constructor, `update()`, and `pushChunk()` pre-validation (`DELTA_MACRO_GAP_POLICY_VIOLATION`).
  - Fixed a batch wiring bug in all four batch evaluators (`evaluateDeltaSfp`, `evaluateDeltaMss`, `evaluateDeltaVolClimax`, `evaluateDeltaBbSqueeze`) so `deltaClosed4hRegime` receives explicit `gapPolicy` (strategy) and `macroGapPolicy` (4h macro) fields rather than misnamed option keys.
- **Verification**: [delta-remediation-3r2.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-remediation-3r2.test.ts) (`R04`) covers constructor, `update()`, array input, `ingestClosed4hBar`, batch evaluation, and chunk evaluation under both `'ALLOW_GAPS'` and `'REJECT_GAPS'`.

### R05 — External Source Mode Isolation & Bounded Pending Queue
- **Pre-Fix Reproduction (`node -e ./dist/strategies`)**: `r.ingestClosed4hBar(...)` succeeded after an immutable external source was already bound (`R05_REPRO: {"ingestAllowedAfterBoundSource":true}`).
- **Remediation ([signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts))**:
  - Split `StreamingClosed4hRegime` into 4 strict states: `'UNDECIDED'`, `'SELF_AGGREGATE'`, `'EXTERNAL_IMMUTABLE_SOURCE'`, and `'EXTERNAL_INCREMENTAL_FEED'` (exposed via readonly `.mode`).
  - Rejected cross-mode mixing (`MACRO_SOURCE_MODE_MISMATCH`), duplicate/out-of-order/revised bars (`MACRO_BAR_REVISED_OR_DUPLICATE`), late historical bars arriving with `bar4h.closeTimeMs <= lastEvaluatedCloseTimeMs` (`LATE_HISTORICAL_MACRO_BAR_REQUIRES_REPLAY`), and bounded the incremental feed queue via `maxPendingIncrementalBars` (default `4096`, `MACRO_FEED_QUEUE_CAPACITY_EXCEEDED`).
- **Verification**: [delta-remediation-3r2.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-remediation-3r2.test.ts) (`R05`).

### R06 — Unconditional Pandas `3.0.6` EWM Compatibility
- **Oracle Investigation**: Executing Python `3.12.10` / Pandas `3.0.6` across 999 alphas (`0.001..0.999`) and 400 standard periods (`ema(1..200)`, `rma(1..200)`) confirmed Pandas `3.0.6` (`ewm(adjust=False, ignore_na=False)`) uses `(decay * w + alpha * v) / (decay + alpha)` for all `alpha !== 0.5` and `decay * w + (1 - decay) * v` at exact `alpha === 0.5` (`com === 1.0`, `ema(3)`, `rma(2)`, `first_value_ewm(span=3)`), yielding **0 divergences** across all 400 standard periods once both branches are modeled.
- **Remediation**:
  - Added `DeltaEwmGapPolicy = 'PANDAS_3_0_PINNED' | 'MATHEMATICAL_NORMALIZED'` (default `'PANDAS_3_0_PINNED'`) in [moving-averages.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/core/delta-indicators/moving-averages.ts) and `StreamingSeededEwm` in [signal-helpers.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/strategies/implementations/delta/signal-helpers.ts).
  - Regenerated [ewm-missing-values.json](file:///c:/TSA/coindcx-quant-bot-clean/tests/fixtures/delta-indicators/ewm-missing-values.json) (`DELTA_EWM_MISSING_PARITY_V2`, 38,076 bytes, SHA-256 `5ddde53eebee0576750cab5bddc30e0e8f8d3e4c26815d42ca92741d6720bed0`) with direct Python oracle cases for `ema(3)`, `rma(2)`, `rsi(2)`, `macd(3,6,3)`, and `obv_ema(span=3)`.
  - Removed the `if (sc.matchesPandas306)` skip branch in [delta-remediation-3r.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/strategies/delta-remediation-3r.test.ts) so every fixture case asserts unconditional Pandas `3.0.6` parity under `'PANDAS_3_0_PINNED'`, while separately verifying `'MATHEMATICAL_NORMALIZED'`.
- **Supported Domain Statement**: Causal prefix invariance holds for contiguous and post-seed-gap streams; internal nulls inside the initial `period`-bar seed window remain rejected in `StreamingSeededEwm` and under `{ rejectSparsePreSeed: true }` (`UNSUPPORTED_SPARSE_PRE_SEED_EWM`).

### Neutral Signal Semantics (Offline Adapter Note)
- The typed `DeltaSignalEvent` contract (`entryEvent: 'NO_ENTRY_EVENT'`, `exitEvent: 'NONE'`, `requestsPositionExit: false`) and `DeltaV2StrategyKernel` (`status: 'WARMING'`, `targetExposure: null`, `reasonCodes: ['DELTA_NO_ENTRY_EVENT_NOT_FLAT_EXIT']` on `signal === 0`) remain unchanged and strictly offline-only. True neutral-ready execution semantics will be reconciled in Phase 6 without any global `FLAT`/`WARMING` changes here.

---

## 3. File Fingerprints (`Pre-3R.2` vs `Post-3R.2`)

| File Path | Pre-3R.2 SHA-256 | Post-3R.2 SHA-256 |
|---|---|---|
| `src/strategies/core/delta-indicators/types.ts` | `1b980bb304ee17dfbe4f4dc155d48671ef1e5340606c94561d573f95f268f293` | `782baa1f336533b7d6898b98779ae5b0b994db4d512907c22917848a2bb9020c` |
| `src/strategies/core/delta-indicators/moving-averages.ts` | `ad3a12724d0e6ee37c5c5704c6825d47c571fe0aa0021b6fdd1386591aa300c6` | `37d944f7610e7c1bc6c077d99d36e1f2b6f3a6abfdd00528bf9213df77646d33` |
| `src/strategies/core/delta-indicators/macro-cost.ts` | `e0d8de52924d19d03b20c22a984fcbb39f884426c7e0a7185bafd7c692a35f3f` | `e0d8de52924d19d03b20c22a984fcbb39f884426c7e0a7185bafd7c692a35f3f` (unchanged) |
| `src/strategies/implementations/delta/types.ts` | `5b9ad81eb123aa6c268d06519490f3a24447f7a0a7cf38b1baae3e2020d6ab55` | `44e6fee1165a684459a082ac5ea90a1a7463e950c574631322ea0b34c07a36fc` |
| `src/strategies/implementations/delta/signal-helpers.ts` | `462c0d605be51ac2fb20c75895b36bf3b2b04367187f3fd591bc8eb63dc35304` | `d0f99f8f1ecb9f9ec112ea7b2b46b27e8c286aaaec8346867ca765ea6a2864c6` |
| `src/strategies/implementations/delta/liquidity-sweep-sfp.ts` | `06ce5b8789b8d1538f1f7f41c10f7cd5ff02f498af5f343ed730f229d9d1e0c0` | `94da849d79da260a321b7369620e8484537d5d1ab46b44c92d6ead05b18cdf6e` |
| `src/strategies/implementations/delta/liquidity-sweep-mss.ts` | `0cd957a97b3a4855de195eb0a8e87032fce2b6ec73a203ceffa4643283382f70` | `1e941e60b5fdafc5e3b232d56b562f0b6940f9b6c9c7ade1a7194de3c2131b30` |
| `src/strategies/implementations/delta/vol-climax-reversal.ts` | `8805ab37ae23c53e347165f64d64e6432f49ad9b8f697723b8553e68451ef9e6` | `e4b83e952a72455f587f289c39eadcd7f726f354493a049f5fc5564c448db9ee` |
| `src/strategies/implementations/delta/bb-squeeze-adx.ts` | `30089e28e15a0ffa6629003ed71ca7737fe132cc246ce80c3e49b9a379dfa917` | `df71862a673e694b7385b058eb88eec4efd2e1917232ca07b03db1a24c43faaa` |
| `src/strategies/implementations/delta/index.ts` | `cdce7668425fbc2b13cb4340ee3ef984fa0592177d042f2519a0ee6d7a4af126` | `cdce7668425fbc2b13cb4340ee3ef984fa0592177d042f2519a0ee6d7a4af126` (unchanged) |
| `scripts/research/bench-delta-strategies.ts` | `e3cbc9fc997be65b4ff5209836f78dda9b4e81c52577dd5686ff1147610f783a` | `b347fa2021fcedb103e4315ac680b86cf02a3d84d89465a8ea68cd66beafb90a` |
| `scripts/research/generate-delta-indicator-fixtures.py` | `1c692419055f1463c168dfea3692f3ea5f5e733df38187504ea8b93df4bf8174` | `0bfe79acb96cfca6492c6671503c9e9d7e86013e3a9bf5593aa39bb6f95a1a93` |
| `tests/fixtures/delta-indicators/ewm-missing-values.json` | `d613bffe2de4668d4783f9e4a4296343194c3f61974ceb99e5a0f8b96a1f20e9` | `5ddde53eebee0576750cab5bddc30e0e8f8d3e4c26815d42ca92741d6720bed0` |
| `tests/unit/strategies/delta-remediation-3r2.test.ts` | *(new in 3R.2)* | `88b405424ec69f4066813b62d434b860724ca115c2e672ea4411d077c1c880e1` |

*(All 4 strategy parity fixtures `sfp-parity.json` `ac818cf3...`, `mss-parity.json` `54b5cc81...`, `vol-climax-parity.json` `d12bea24...`, `bb-squeeze-parity.json` `097dbaf1...`, and all 8 original CoinDCX strategy files remain byte-for-byte unchanged.)*

---

## 4. R07 Benchmarks (Isolated 45m One-Year Independent 4h + 1m Sustained)

> [!NOTE]
> Memory figures reflect periodic `process.memoryUsage()` (`heapUsed` and `rss`) sampling without `--expose-gc` (every `<= 2,048` bars in Mode E; every `50,000` or `65,536` bars in Modes A/C/D). They are **sampled memory observations, not guaranteed true V8 peaks**. Rolling quantile (`W=50`) operates in `O(W)` per bar for fixed `W=50` rather than unbounded `O(N)`.

### Isolated Mode E (`npx.cmd tsx scripts/research/bench-delta-strategies.ts --mode=E`)
Dataset: `11,680` UTC-aligned `45m` candles (`365 days`) + `2,412` independent closed `4h` candles (`222`-bar warmup + `2,190` in-year bars), `REJECT_GAPS`:

| Strategy | E1 Batch Ext 4h (ms) | E2 Inc Ext Wrapper (ms) | E3 Inc `ingestClosed4hBar` Feed (ms) | Sampled Max Heap / RSS (E3) MB | Signals (`E1 === E2 === E3`) |
|---|---:|---:|---:|---:|---:|
| `liquidity_sweep_sfp@2.0.0-delta` | 26.61 | 23.36 | 18.64 | 31.28 / 116.50 | 0 |
| `liquidity_sweep_mss@2.0.0-delta` | 14.17 | 15.77 | 14.87 | 35.39 / 119.75 | 52 |
| `vol_climax_reversal@2.0.0-delta` | 26.37 | 28.44 | 30.07 | 51.12 / 140.56 | 0 |
| `bb_squeeze_adx@2.0.0-delta` | 19.45 | 29.61 | 26.52 | 41.91 / 158.10 | 65 |

### Combined Modes A–E Summary at Max Dataset Sizes (`525,600` bars for A–D)

| Strategy | Mode A Batch / Inc (No Macro, 525.6k) ms | Mode B Batch / Inc (Self 4h Macro, 525.6k) ms | Mode C Inc (Ext 4h Macro, 525.6k) ms | Mode D Inc (`525,600 × 1m` Self 4h Macro) ms |
|---|---:|---:|---:|---:|
| `liquidity_sweep_sfp@2.0.0-delta` | 370.79 / 631.27 | 560.25 / 643.24 | 633.36 | 718.46 |
| `liquidity_sweep_mss@2.0.0-delta` | 473.99 / 652.72 | 672.85 / 968.99 | 725.55 | 588.49 |
| `vol_climax_reversal@2.0.0-delta` | 1158.64 / 1377.08 | 1200.69 / 1618.76 | 1184.13 | 1060.77 |
| `bb_squeeze_adx@2.0.0-delta` | 871.13 / 1096.90 | 1041.88 / 1355.54 | 1179.98 | 1012.55 |

---

## 5. Test & Build Verification Results

- `npm.cmd run typecheck`: **PASS** (exit `0`)
- `npm.cmd run lint`: **PASS** (`0` errors, `37` pre-existing `@typescript-eslint/no-explicit-any` warnings in unrelated CoinDCX/persistence tests)
- `npm.cmd run build`: **PASS** (exit `0`)
- `npx.cmd vitest run tests/unit/strategies tests/architecture --maxWorkers=2`: **PASS** (`45/45` files, **`963/963` tests passed**; all `51` retained strategy scenarios, `13,258` bars, `87` signals, batch/1-bar/chunk replay, `0` mismatches)
- Full repository Vitest runs (`tests/unit tests/architecture`):
  - Run 1 (`--maxWorkers=2 --reporter=dot`, `task-1043`): `329 passed | 4 failed (333)`, `6,824 passed | 16 failed (6,840)` — the `15` pre-existing baseline failures (`m4-synthetic-mysql.test.ts` [6], `private-stream-diagnostics-export.test.ts` [6], `m4-lineage-export.test.ts` [3–5]) plus `1` Windows 5s DPAPI PowerShell timeout in `campaign-protected-credentials.test.ts`.
  - Run 2 (`--reporter=dot`, `task-1087`): `326 passed | 7 failed (333)`, `6,817 passed | 23 failed (6,840)` — same pre-existing `15` baseline failures plus host Windows 5s/20s subprocess timing contention on `campaign-operator-preparation.test.ts` (1), `campaign-protected-credentials.test.ts` (2), and `git-source.test.ts` (which passed `7/7` when run standalone immediately before Run 2).
  - **Zero failures** in any strategy (`tests/unit/strategies/*`) or architecture (`tests/architecture/*`) suite across all runs; **`BASELINE_TEST_STATUS: FAIL`** due solely to the pre-existing open baseline issues and Windows host subprocess timing contention.
