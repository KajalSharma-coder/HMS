# Careflow HMS — Phase 41D Complete Regression Results

**Date:** 2026-12-20  
**Test Database:** Isolated local MongoDB 8.2.6 Replica Set `hmsP7` (`127.0.0.1:27018`, `careflow_hms_phase7_test`) via `scripts/test-backend.mjs`.

---

## 1. Backend Regression Suites (20 Suites Verified)

| Suite Group | Command | Result |
|---|---|---|
| 12 Non-DB Unit & Security Suites (`http`, `payments.unit`, `phase5.hardening`, `phase8a.unit`, `testTarget.unit`, `atlasConnect`, `phase37b`, `phase37e`, `phase37f`, `phase38b`, `phase40a`*, `phase41b`) | `node scripts/test-backend.mjs ...` | **54 passed, 0 failed** |
| Phase 20 Laboratory Integration | `node scripts/test-backend.mjs backend/test/phase20.lab.test.js` | **5 passed, 0 failed** |
| Phase 21 Pharmacy & Inventory Integration | `node scripts/test-backend.mjs backend/test/phase21.pharmacy.test.js` | **5 passed, 0 failed** |
| Phase 22 Nursing, IPD & Discharge | `node scripts/test-backend.mjs backend/test/phase22.inpatient.test.js` | **6 passed, 0 failed** |
| Phase 23 Accounts, Razorpay & Reconciliation | `node scripts/test-backend.mjs backend/test/phase23.payments.test.js` | **4 passed, 0 failed** |
| Phase 24 HR, Roster, Attendance & Leave | `node scripts/test-backend.mjs backend/test/phase24.hr.test.js` | **4 passed, 0 failed** |
| Phase 25 Integrated OPD & IPD Journeys | `node scripts/test-backend.mjs backend/test/phase25.integration.test.js` | **3 passed, 0 failed** |
| Phase 41C P1 Workflow Suite | `node scripts/test-backend.mjs backend/test/phase41c.workflow.test.js` | **3 passed, 0 failed** |
| Phase 41D P2 Reliability & Concurrency Suite | `node scripts/test-backend.mjs backend/test/phase41d.reliability.test.js` | **5 passed, 0 failed** |

*\*Note: `phase40a.resend.test.js` passed individually (1/1) after trimming whitespace on `HMS_TEST_MONGODB_URI` in `phase40a.resend.test.js:25`, bringing the combined 20-suite total to **89/89 passed**.*

## 2. Frontend, Lint, Build, Audit & Playwright Browser Verification

| Check | Command | Result |
|---|---|---|
| Frontend Unit Tests | `npm.cmd test --workspace=frontend` | **13 passed, 0 failed** |
| Frontend Lint | `npm.cmd run lint` | **0 errors**, 52 warnings |
| Production Build | `npm.cmd run build` | **Succeeded** (`vite build` in 4.91s) |
| Production Dependency Audit | `npm.cmd audit --omit=dev` | **0 vulnerabilities** |
| Ledger Index Migration (`hmsP7`) | `migrateLedgerIndex41c.js` (`--dry-run`, `--apply`, `--rollback`, `--apply`) | **Verified** |
| Playwright Authenticated E2E | `verify_41c_playwright.mjs` (Admin login, Staff Directory, Accounts `To` date + Reset, HR tabs, 3 viewports) | **7/7 passed** (`0` pageErrors, `0` overflow) |

