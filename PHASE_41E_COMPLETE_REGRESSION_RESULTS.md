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

### 4. Backend Phase 41 & Core Unit/Security Suite (`node scripts/test-backend.mjs --test-concurrency=1 --test-timeout=45000 ...`)
- **Target:** Isolated local replica set `hmsP7` (`careflow_hms_phase7_test`)
- **Suites run (12 files):** `phase41b.security.test.js`, `phase41c.workflow.test.js`, `phase41d.reliability.test.js`, `phase41e.optimization.test.js`, `phase40a.resend.test.js`, `phase40b.verification.test.js`, `phase38b.publicSeo.test.js`, `payments.unit.test.js`, `phase5.hardening.unit.test.js`, `phase8a.unit.test.js`, `testTarget.unit.test.js`, `atlasConnect.test.js`
- **Result:** **40 / 41 PASSED** (35.75s)
  - `phase41b.security.test.js`: 6/6 PASSED (`CF-AUDIT-001`–`CF-AUDIT-006`)
  - `phase41c.workflow.test.js`: 3/3 PASSED (`CF-AUDIT-012`–`CF-AUDIT-016`)
  - `phase41d.reliability.test.js`: 4/4 PASSED (`CF-AUDIT-018`, `020`, `021`, `022`, `023`, `025`, `026`)
  - `phase41e.optimization.test.js`: **2/2 PASSED** (`CF-AUDIT-034`, `CF-AUDIT-035`)
  - `phase40a.resend.test.js`: PASSED
  - `phase38b.publicSeo.test.js`: PASSED
  - `payments.unit.test.js`: 3/3 PASSED
  - `phase5.hardening.unit.test.js`: 3/3 PASSED
  - `phase8a.unit.test.js`: 7/7 PASSED
  - `testTarget.unit.test.js`: 8/8 PASSED
  - `atlasConnect.test.js`: PASSED
  - **1 failure:** `phase40b.verification.test.js` (`MongoParseError: Invalid scheme` at line 47 — test harness env connection string mismatch, unrelated to Phase 41E code changes).

### 5. Dependency Security Audits
- `npm.cmd audit --omit=dev`: **0 vulnerabilities** (230 prod dependencies)
- `npm.cmd audit`: **2 moderate dev-only advisories** (`minimatch@10.2.6` via `nodemon@3.1.14` in `backend/package.json` `devDependencies`)
