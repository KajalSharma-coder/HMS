# Phase 41E — Complete Regression Results

## Test Runs Executed (Phase 41E.2 Final Gate)

### 1. Frontend Unit & i18n Tests (`npm.cmd test --workspace=frontend`)
- **Result:** **13 / 13 PASSED** (0 failed, 0 skipped, `4.24s`)
- Covers i18n EN/HI completeness (including `Daily charges` and `Free`), date/currency/timezone formatting, theme contrast, responsive layout tokens, and RBAC permission matrix.

### 2. Frontend Production Build (`npm.cmd run build`)
- **Result:** **PASSED** (0 errors, `4.78s`, 2947 modules transformed)
- Entry bundle `index-*.js`: `96.28 KiB` raw / `27.33 KiB` gzip (down from `429.25 kB` raw for caching).
- Initial route JS total (8 preloaded scripts in `dist/index.html`): **`1,227.07 KiB`** raw / **`334.74 KiB`** gzip.
- Total JS across all 32 chunks: **`1,865.67 KiB`** raw / **`484.28 KiB`** gzip.

### 3. Frontend Linter (`npm.cmd run lint`)
- **Result:** **PASSED** (0 errors, 52 warnings, `5.7s`, 90 files, 104 rules)

### 4. Backend Complete 38-File Regression Suite — Single Clean Execution (`node scripts/test-backend.mjs --test-concurrency=1 --test-timeout=60000`)
- **Target:** Isolated local replica set `hmsP7` (`careflow_hms_phase7_test`, `127.0.0.1:27018`)
- **Exit Code:** **`0`**
- **Duration:** `164.86s`
- **Result:** **`171 / 171 PASSED` | `0 failed` | `0 cancelled` | `0 skipped`** across all **19 suites** and all **38 test files**.
- **Orphan asset scanner dry-run on `hmsP7` (`cleanupOrphanBrandingAssets.js`):** `{ totalAssets: 0, referencedCount: 0, orphanCount: 0, orphanBytes: 0 }`.
- **Root causes resolved in Phase 41E.1 / 41E.2 (from `99 passed, 47 failed, 25 cancelled` → `171 passed, 0 failed, 0 cancelled`):**
  1. **Load-time `TEST_URI` / `MongoParseError` (6 files):** `phase31.integration.test.js`, `phase33.integration.test.js`, `phase34.acceptance.test.js`, `phase35.push.test.js`, `phase40b.verification.test.js`, `whatsapp.automation.test.js` — switched to `resolveTestTarget()` + `verifyConnectedTestDatabase()` inside `before()`, replaced `dropDatabase()` with scoped fixture cleanup, and guaranteed `mongoose.disconnect()`.
  2. **Legacy missing CSRF `Origin` headers (10 files):** `clinicalWorkflow.test.js`, `hospital-admin-workflows.test.js`, `phase18.test.js`, `phase2.test.js`, `phase3.test.js`, `phase4.test.js`, `phase5.test.js`, `phase7.test.js`, `phase39a.features.test.js`, `phase39c.announcementsAndClinical.test.js` — added trusted `Origin: http://localhost:5173` on cookie-authenticated test helpers (negative CSRF tests in `phase41b.security.test.js` untouched).
  3. **Legacy JWT claims missing `issuer`/`audience` (13 files):** added `{ issuer: 'careflow-hms', audience: 'careflow-users' }` matching Phase 41B `CF-AUDIT-005`.
  4. **Updated Phase 41B–41D security/workflow contracts (3 files):**
     - `phase3.test.js` & `phase4.test.js`: created synthetic patients via `Patient.create(...)` + portal JWT instead of calling legacy unverified `/public/hospitals/:slug/patients` (disabled with `403 OTP_VERIFICATION_REQUIRED` by `CF-AUDIT-002`).
     - `phase4.test.js`: configured `settings.labSlotCapacity: 1` for single-slot conflict check (`CF-AUDIT-022`) and passed `billingOverrideReason` on override discharge completion (`CF-AUDIT-016`).
     - `phase5.test.js`: verified second distinct ledger adjustment creates a distinct `adjustmentReference` under `CF-AUDIT-012`.
- **Security protections preserved:** Zero CSRF, JWT, OTP, RBAC, billing clearance, or tenant-isolation checks were weakened or disabled.

### 5. Dependency Security Audits
- `npm.cmd audit --omit=dev`: **0 vulnerabilities** (230 prod dependencies)
- `npm.cmd audit`: **2 moderate dev-only advisories** (`nodemon@3.1.14` → `minimatch@10.2.6`, no compatible non-breaking fix without forcing major bump; not shipped in production).
