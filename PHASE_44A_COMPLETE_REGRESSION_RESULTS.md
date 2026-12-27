# PHASE 44A — Complete Regression Results

## 1. Backend Complete Regression Suite (`hmsP7`)
- **Target:** Isolated local MongoDB replica set `hmsP7` (`mongodb://127.0.0.1:27018/careflow_hms_phase7_test`).
- **Files Executed:** All **51** `backend/test/*.test.js` files sequentially (`--test-concurrency=1 --test-timeout=60000`).
- **Result:** **206 passed, 0 failed, 0 cancelled, 0 skipped** (duration: `312,447.5 ms`, exit code `0`).
- **Includes:**
  - `phase44a.acceptance.test.js` (**5/5**): Role/IDOR boundaries, auth/CORS/NoSQL/`X-Request-Id`, stale-worker lease fencing, multi-page Devanagari + `₹` PDF (`pdf-parse`) & XLSX, and API performance benchmarks.
  - `phase41f6.backup.test.js` (**6/6**): CSV/XLSX/PDF/JSON exports, dataset permissions, backup worker execution, concurrent retention delete `[200, 409]`, encryption tamper rejection, and 5-collection DR restore drill.

## 2. Frontend, Lint & Production Build
- **Frontend Unit Tests (`npm.cmd test --workspace=frontend`):** **13/13 passed** (exit code `0`).
- **Lint (`npm.cmd run lint`):** **0 errors, 60 warnings** across 96 files (`oxlint`, exit code `0`).
- **Production Build (`npm.cmd run build`):** Succeeded (`vite build` in `6.75s`, exit code `0`).

## 3. Authenticated Playwright & `@axe-core/playwright` (Sequential, Post-Build)
Verified across **10 scenarios** (`Public Homepage`, `Super Admin Backup & DR`, `Hospital Admin/Doctor/Nurse Emergency`, `Radiology`, `Operation Theatre`, `Blood Bank`, `Insurance`, `Data Exports`) on Desktop (`1280×800`), Tablet (`768×1024`), and Mobile (`390×844`):
- **Critical/Serious Accessibility Violations:** **0** across all 10 scenarios.
- **Tablet & Mobile Horizontal Overflow:** **0** across all 10 scenarios.
- **Lower-Severity Findings:** `moderate:heading-order` (Public Homepage), `moderate:page-has-heading-one` and `minor:empty-table-header` (admin views).

## 4. Production Dependency Audit
- **`npm audit --omit=dev`:** **0 vulnerabilities** (`info: 0, low: 0, moderate: 0, high: 0, critical: 0`).

