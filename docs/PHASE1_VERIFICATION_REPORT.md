# Phase 1 Verification Report

> **Date**: 2026-11-24  
> **Target Repository**: `C:\TSA\coindcx-quant-bot-clean` (`feature/m2-w1-limiter-scheduler` @ `0bc9d5cc82a231363de6adb3bfaeca4745db7fe9`)  
> **Reference Repository**: `C:\TSA\delta-futures-bot` (`main` @ `956adbc6c7e6ca313d00678e89bf6436312e6d65`, plus untouched local UI diff `206a6da5...`, `96dc926e...`, `d5625d6c...`)  
> **Scope**: Phase 1 ONLY (Baseline Hygiene, Versioned Strategy Catalog Contract, Parity Audit Docs). Zero Phase 2+ code implemented.

---

## 1. Command Verification Summary (Post-Final-Edit)

| Check | Exact Command | Exit Code | Result & Exact Counts |
|---|---|---|---|
| **Typecheck** | `npm.cmd run typecheck` | **`0`** | PASS (`tsc --noEmit --project tsconfig.test.json`, 0 errors) |
| **ESLint** | `npm.cmd run lint` | **`0`** | PASS (`0` errors; `37` pre-existing `@typescript-eslint/no-explicit-any` warnings in `4` untouched test files — `0` errors/warnings in modified or added files) |
| **Build** | `npm.cmd run build` | **`0`** | PASS (`rimraf dist && tsc`) |
| **Targeted Strategy + Boundary Suite** | `npx.cmd vitest run tests/unit/strategies tests/architecture/phase14-import-graph.test.ts tests/architecture/rest-limiter-coverage.test.ts tests/architecture/phase18-migration-freeze.test.ts tests/architecture/phase18b-practical-mutation-migration.test.ts --maxWorkers=2 --reporter=verbose` | **`0`** | PASS (`9` / `9` files, `170` / `170` tests passed, `0` skipped, duration `7.72s`) |
| **Full Offline Unit + Architecture Suite** | `npx.cmd vitest run tests/unit tests/architecture --maxWorkers=2 --reporter=dot` | **`1`** | `325 / 328` files passed (**`6,740 / 6,755` tests passed**, `0` skipped, **`15` pre-existing failures** in `3` untouched files; duration `265.10s`). Baseline comparison: Phase 0 was `324/327` files (`6,733/6,748`); Phase 1 added `+7` passing tests (`+1` file) with zero regressions. |
| **DB Integration Tests** | Not run (`tests/integration/*-db.integration.test.ts`) | N/A | Excluded per Phase 1 non-mutation / no-DB-access rule. |

---

## 2. Phase 1 ESLint Fix & Pre-Existing Warning Inventory

- **Fixed Error**: [practical-backtest-runner.ts](file:///c:/TSA/coindcx-quant-bot-clean/src/integration/coindcx/live/practical-backtest-runner.ts#L255-L259) replaced `const positionFields = [...] as const` (assigned a value but used only via `typeof positionFields[number]`) with a pure TypeScript union `type FuturesPositionField = ...` matching the existing `FuturesTradeField` pattern. Runtime JS output & `CompatiblePosition` structural type are unchanged. Zero ESLint disable comments introduced.
- **Pre-Existing Warnings (`37`, untouched)**:
  - `tests/unit/coindcx/dashboard-server.test.ts`: `3` warnings (`L86, L90, L93`)
  - `tests/unit/coindcx/dashboard-ui-render.test.ts`: `11` warnings (`L19, L20, L45, L64, L72, L98, L106, L125, L126, L155, L334`)
  - `tests/unit/coindcx/futures-strategies-ui.test.ts`: `13` warnings (`L11x2, L17, L19, L25x2, L27, L37, L38, L46, L48, L57, L79`)
  - `tests/unit/execution/persistence/session-fault-recovery.test.ts`: `10` warnings (`L56, L57, L68, L72, L73, L87, L88, L93, L101, L127`)

---

## 3. Detailed Investigation of the `15` Pre-Existing Test Failures (`3` Files)

All `3` files were reproduced in isolation (`npx.cmd vitest run tests/unit/scripts/m4-lineage-export.test.ts tests/unit/scripts/m4-synthetic-mysql.test.ts tests/unit/coindcx/ws/private-stream-diagnostics-export.test.ts --maxWorkers=2 --reporter=verbose` -> exit `1`, `15` failed, `126` passed in `4.18s`):

1. **`tests/unit/scripts/m4-lineage-export.test.ts` (`3` failures)**:
   - *Test 1*: `explicit controlled lineage invocation > uses the real factory only over a mocked Prisma class, fixed metadata SQL, and a fresh owned client`
     - **Error**: `ZodError` in `requireNoPrismaEnvDiscovery` ([m4-lineage-export.ts](file:///c:/TSA/coindcx-quant-bot-clean/scripts/m4-lineage-export.ts#L195)): expected `schemaEnvPath: null`, received `string`.
     - **Root Cause**: Direct inspection of `node_modules/.prisma/client/index.js` confirms `"relativeEnvPaths": { "rootEnvPath": null, "schemaEnvPath": "../../../.env" }`. The locally pre-generated Prisma client embedded `"../../../.env"` because `.env` existed in the repo root when `prisma generate` was previously run.
     - **Isolated Offline Prisma Experiment**: Copying `prisma/schema.prisma` into a fresh `os.tmpdir()` subdirectory failed `prisma generate` because Prisma CLI attempted `npm i prisma@6.19.3 -D` offline (network blocked in sandbox). Resolving this requires regenerating `@prisma/client` in an environment where no root `.env` is discovered by Prisma generate (not authorized to alter local generated client or `.env` in Phase 1) — **classified as local Prisma build artifact / environment blocker, NOT a code regression**.
   - *Test 2*: `synthetic filesystem and checkout validation > rechecks output custody after the snapshot and refuses a parent replaced by a junction before package creation`
     - **Error**: `AssertionError: expected stage 'SNAPSHOT_READ_FAILED' to match 'PACKAGE_WRITE_FAILED'` ([m4-lineage-export.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/scripts/m4-lineage-export.test.ts#L314-L320)).
     - **Root Cause**: Inside `f.snapshot`, the test invokes `fs.symlinkSync(outside, approved, 'junction')`, which throws `EPERM: operation not permitted, symlink` under the Windows sandbox. `runLineageInvocation` catches the thrown `EPERM` inside snapshot acquisition rather than after snapshot return.
   - *Test 3*: `synthetic filesystem and checkout validation > refuses a negated ignore rule, tracked output, traversal, missing approved parent and junction escape`
     - **Error**: `Error: EPERM: operation not permitted, symlink ... -> ...` at [m4-lineage-export.test.ts](file:///c:/TSA/coindcx-quant-bot-clean/tests/unit/scripts/m4-lineage-export.test.ts#L387) (`fs.symlinkSync(..., 'junction')`).
     - **Root Cause**: Windows sandbox denies `symlink` / `junction` creation in `os.tmpdir()`.

2. **`tests/unit/scripts/m4-synthetic-mysql.test.ts` (`6` failures)**:
   - *Tests*: all `6` tests in `real synthetic adapter over fake Prisma/child dependencies (no MySQL)` (`preserves CRLF bytes...`, `does not mutate on collision...`, `does not mark or drop...`, and `refuses cleanup when schema-marker / reader-marker / server no longer matches`).
   - **Error**: Same `ZodError` (`schemaEnvPath: "../../../.env"`) at [m4-synthetic-mysql.ts](file:///c:/TSA/coindcx-quant-bot-clean/scripts/m4-synthetic-mysql.ts#L42) -> `requireNoPrismaEnvDiscovery`.
   - **Root Cause**: Same local generated Prisma client `.env` discovery metadata as above.

3. **`tests/unit/coindcx/ws/private-stream-diagnostics-export.test.ts` (`6` failures)**:
   - *Tests*: `publishes complete validated snapshots, replaces owned files, and acknowledges FINAL`, `replacement failure preserves the previous valid snapshot...`, `refuses ownership loss on replacement...`, `simultaneous first writers cannot overwrite one another`, `an idle unreferenced real worker does not prevent normal process exit` (`stdout: UNCONFIRMED`), and `direct publication fault leaves previous identity/content untouched`.
   - **Error & Mechanism**: Direct reproduction of `fs.linkSync` inside `os.tmpdir()` confirmed `LINK_ERR EPERM: operation not permitted, link`. Because [writer.mjs](file:///c:/TSA/coindcx-quant-bot-clean/scripts/private-stream-diagnostics/writer.mjs#L35) uses POSIX/Windows hard-link `link(temporary, destination)` for atomic non-overwriting first publication, every call to `publishSnapshot(..., previous=null)` fails with `WRITE_FAILED` under the Windows sandbox security policy.

---

## 4. Protected Boundary & Operational State Checksums

- **Git Modified Tracked Files (Target)**: ONLY `src/integration/coindcx/live/practical-backtest-runner.ts` (`+5/-3`) and `src/strategies/index.ts` (`+2`). Zero protected files edited.
- **Git Added Files (Target)**: `src/strategies/core/strategy-catalog.ts`, `src/strategies/adapters/research-capabilities.ts`, `tests/unit/strategies/strategy-catalog.test.ts`, and `docs/{DELTA_COINDCX_PARITY_AUDIT,DELTA_STRATEGY_PORT_MATRIX,RESEARCH_LAB_UPGRADE_DESIGN,PHASE1_VERIFICATION_REPORT}.md`.
- **Delta Reference Repo (`C:\TSA\delta-futures-bot`)**: Untouched (`static/index.html` `206a6da569425f968cd2efbaa6113aea0c1a5e11029518972a6ceddd9cd679b5`, `static/styles.css` `96dc926e5a42aaacbc0896926b527adc3c52169b612182c970005b4435db4233`, `static/app.js` `d5625d6cdcba2e414b5d176b61688c208c23cf951e21ab279780f92d1c0f80ba`).
- **Protected `.local/` Checksums (Verified Unchanged Before & After Phase 1)**:
  - `.local/workspace-state.json` (`35,987` bytes): `07e4e9f8b5cecd1b0fa9a01e4c96f40e7e36c76a3df3b12dcdec92171edb90bf`
  - `.local/workspace-state.json.bak` (`35,638` bytes): `4639156a24da22b4a98941d060add91635ea1566e1d2dde3fae1785008eaf09a`
  - `.local/shadow-reports/sh-7bb89dda869689abf17d3637.json` (`10,132` bytes): `80ccc169be22b68c130494978d2d0d9c94d4be066b51594ffd21b233648a0467`
  - `.local/datasets/B-BTC_USDT-1m.json` (`14,729,703` bytes): `12dd4860d289ae50de3c20356be8caf0839545af2ea21654665782afb0ff5696`
  - `.local/datasets/B-ETH_USDT-1m.json` (`4,992,651` bytes): `6f60c7c9a1cf5b10b17c454425c7f049f65010afcf6b4543c851f7f50cfd95f8`
  - `.local/datasets/B-SOL_USDT-1m.json` (`4,679,433` bytes): `6bfeae25ffc2f2da9e5bf38c14e636a15472525829a2dbd2f24e010a3bedc054`
  - `.local/datasets/ds-08aa6fedf89d1eabe1ba1d40.json` (`9,889` bytes): `f6ecb1cb3e09747294be9581b3f5956f9b6cb9bfc473887da6e98cc6daf5cad0`
  - `.local/backtest-reports/`: `43` files (`33` `bt-*.json` + `10` `bt-*.integrity.json`), untouched.
- **All 14 Frozen Prisma Migrations + `migration_lock.toml`**: Verified byte-for-byte unchanged (`phase18-migration-freeze.test.ts` & `phase18b-practical-mutation-migration.test.ts` PASS).

---

**Final Phase 1 Verdict**: **PASS** (Phase 2 NOT started; `LIVE_TRADING_STATUS: LOCKED`; awaiting independent review and authorization for Phase 2).
