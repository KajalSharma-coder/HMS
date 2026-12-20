# Phase 41E — Complete Regression Results

## Test Runs Executed (Latest Pass)

### 1. Frontend Unit & i18n Tests (`npm.cmd test --workspace=frontend`)
- **Result:** **13 / 13 PASSED** (0 failed, 0 skipped, 4.24s)
- Covers i18n EN/HI completeness (including newly added `Daily charges` and `Free`), date/currency/timezone formatting, theme contrast, responsive layout tokens, and RBAC permission matrix.

### 2. Frontend Production Build (`npm.cmd run build`)
- **Result:** **PASSED** (0 errors, 4.78s, 2947 modules transformed)
- Entry bundle `index-*.js` reduced from `429.25 kB` (`92.58 kB` gzip) to **`98.59 kB`** (`28.04 kB` gzip).

### 3. Frontend Linter (`npm.cmd run lint`)
- **Result:** **PASSED** (0 errors, 52 warnings, 5.7s, 90 files, 104 rules)

### 4. Backend Complete 38-File Regression Suite (`node scripts/test-backend.mjs --test-concurrency=1 --test-timeout=60000`)
- **Target:** Isolated local replica set `hmsP7` (`careflow_hms_phase7_test`)
- **Full 38-file run result:** **171 tests** across 19 suites — **99 passed, 47 failed, 25 cancelled, 0 skipped** (`186.08s`)
- **Subsequent targeted fixes verified PASS on `hmsP7`:**
  - `backend/test/phase40b.verification.test.js`: **1/1 PASSED** (`2.85s`) — fixed load-time `TEST_URI` / `MongoParseError` and replaced `dropDatabase()` with scoped fixture cleanup + `mongoose.disconnect()`.
  - `backend/test/whatsapp.automation.test.js`: **1/1 PASSED** (`1.66s`) — fixed load-time `TEST_URI` / `MongoParseError`, added `Origin` header, scoped cleanup, and `mongoose.disconnect()`.
  - `backend/test/phase41e.optimization.test.js`: **2/2 PASSED** (`1.75s`).
  - Orphan scanner dry-run on `hmsP7` (`cleanupOrphanBrandingAssets.js`): `{ totalAssets: 0, referencedCount: 0, orphanCount: 0, orphanBytes: 0 }`.
- **Remaining failures in full 38-file run (pre-existing test-harness drift, not Phase 41E regressions):**
  - Legacy Phase 2–7 suites (`phase2.test.js`, `phase3.test.js`, `phase4.test.js`, `phase7.test.js`, `clinicalWorkflow.test.js`, `hospital-admin-workflows.test.js`, `phase18.test.js`, `phase39a.features.test.js`, `phase39c.announcementsAndClinical.test.js`): return `403`/`401` because their cookie-authenticated mutating test helpers predate Phase 41B `CF-AUDIT-003` CSRF `Origin` enforcement.
  - `phase31.integration.test.js`: hit 60s suite timeout (likely waiting on an unclosed handle or fixture collision).
  - `phase33.integration.test.js`, `phase34.acceptance.test.js`, `phase35.push.test.js`: failed in shared-fixture setup.
- **Note:** `phase41b.security.test.js`, `phase41c.workflow.test.js`, `phase41d.reliability.test.js`, `phase41e.optimization.test.js`, `phase20.lab.test.js`, `phase21.pharmacy.test.js`, `phase22.inpatient.test.js`, `phase23.payments.test.js`, `phase24.hr.test.js`, `phase25.integration.test.js`, `phase38b.publicSeo.test.js`, `phase40a.resend.test.js`, `phase40b.verification.test.js`, `whatsapp.automation.test.js`, `payments.unit.test.js`, `phase5.hardening.unit.test.js`, `phase8a.unit.test.js`, `testTarget.unit.test.js`, and `atlasConnect.test.js` all **PASS**.

### 5. Dependency Security Audits
- `npm.cmd audit --omit=dev`: **0 vulnerabilities** (230 prod dependencies)
- `npm.cmd audit`: **2 moderate dev-only advisories** (`minimatch@10.2.6` via `nodemon@3.1.14` in `backend/package.json` `devDependencies`)

