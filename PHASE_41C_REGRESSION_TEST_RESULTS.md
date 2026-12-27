# Careflow HMS — Phase 41C Regression Test Results

**Date:** 2026-12-20  
**Test Database:** Isolated local MongoDB Replica Set `hmsP7` (`127.0.0.1:27018`, database `careflow_hms_phase7_test`) — verified via `backend/test/guard.js`.

---

## 1. Phase 41C Database-Backed Workflow Suite (`backend/test/phase41c.workflow.test.js`)

Result: **3 passed, 0 failed** (real MongoDB replica set + transactions)

| Test Case | Findings | Outcome |
|---|---|---|
| `CF-AUDIT-012` & `CF-AUDIT-013` | Multiple ledger adjustments on one payment (`201`), duplicate idempotency rejection (`409`), and date-filtered `/accounts/summary` ledger totals | **PASS** |
| `CF-AUDIT-014` & `CF-AUDIT-015` | PO partial receive + repeated warehouse transfer batch upserts (no `E11000`), plus `GET /dashboard/stats` stock & dispensing KPIs | **PASS** |
| `CF-AUDIT-016` | Discharge completion blocked (`409`) when `requireBillingClearance=true` & `pendingAmount > 0`; authorized override with reason completes discharge (`200`) & releases bed | **PASS** |

---

## 2. Phase 41B Security Revalidation (`backend/test/phase41b.security.test.js`)

Result: **6 passed, 0 failed** (`CF-AUDIT-001` through `CF-AUDIT-006`)

---

## 3. Existing Backend Non-DB & DB-Backed Suites (against `hmsP7`)

- **12 Non-DB Suites** (`http`, `payments.unit`, `phase5.hardening`, `phase8a.unit`, `testTarget.unit`, `atlasConnect`, `phase37b`, `phase37e`, `phase37f`, `phase38b`, `phase40a`, `phase41b`): **54 passed, 0 failed**.
- **`phase24.hr.test.js` (DB-backed):** **4 passed, 0 failed**.
- **`phase22.inpatient.test.js` (DB-backed):** **5 passed, 1 failed** — test 6 failed with `409 Billing clearance is required before completing discharge` because `Hospital.settings.requireBillingClearance` defaults to `true` and `CF-AUDIT-016` now enforces it.
- **`phase23.payments.test.js` (DB-backed):** **3 passed, 1 failed** — test 1 failed (`403` vs `200`) on legacy unverified `POST /public/hospitals/:slug/patients` disabled in Phase 41B (`CF-AUDIT-002`).
- **`phase20.lab.test.js`, `phase21.pharmacy.test.js`, `phase25.integration.test.js`:** Legacy `before()` / test fixtures call the disabled unverified `POST /public/hospitals/:slug/patients` endpoint (`403 OTP_VERIFICATION_REQUIRED`, `CF-AUDIT-002`).

---

## 4. Frontend, Lint, Build, Dependency Audit & Playwright Browser Verification

| Check | Command / Script | Result |
|---|---|---|
| Frontend Unit Tests | `npm.cmd test --workspace=frontend` | **13 passed, 0 failed** |
| Frontend Lint | `npm.cmd run lint` | **0 errors**, 52 warnings |
| Production Build | `npm.cmd run build` | **Succeeded** (`vite build` in 5.03s) |
| Production Dependency Audit | `npm.cmd audit --omit=dev` | **0 vulnerabilities** |
| Playwright Authenticated E2E | `verify_41c_playwright.mjs` (against built `dist/` + `hmsP7`) | **7/7 checks passed** (`0` pageErrors, `0` `/users/undefined` requests, `0` overflow across `1440×900`, `768×1024`, `390×844`) |

