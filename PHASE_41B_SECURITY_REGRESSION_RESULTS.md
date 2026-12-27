# Careflow HMS — Phase 41B Security Regression Results

**Date:** 2026-12-19  
**Verified By:** Automated `node --test`, `oxlint`, `vite build`, and `npm audit --omit=dev`

---

## 1. Phase 41B Security Regression Suite (`backend/test/phase41b.security.test.js`)

Command:
```bash
node --test backend/test/phase41b.security.test.js
```
Result: **6 passed, 0 failed**

| Test Case | Finding | Outcome | Verified Behavior |
|---|---|---|---|
| `CF-AUDIT-001` | Doctor lab booking search `$or` overwrite | **PASS** | `TestBooking.find(filter)` retains doctor `$or` scope and composes search `$or` inside `$and` |
| `CF-AUDIT-002` | Legacy unverified portal registration | **PASS** | `POST /api/v1/public/hospitals/demo-hospital/patients` returns HTTP `403` (`OTP_VERIFICATION_REQUIRED`) |
| `CF-AUDIT-003` | Cookie CSRF Origin/Referer policy | **PASS** | Cookie-authenticated `POST` without `Origin`/`Referer`, with malformed `Referer`, or with disallowed `Referer` returns `403`; Bearer-only requests reach auth (`401`) |
| `CF-AUDIT-004` | Pharmacy dispensing `admissionId` ownership | **PASS** | `POST /api/v1/operations/dispensings` rejects unowned/inactive `admissionId` with HTTP `404` |
| `CF-AUDIT-005` | JWT pinning & Patient `authVersion` | **PASS** | Wrong `issuer` and `alg: 'none'` staff JWTs return `401`; stale `authVersion` patient token returns `401`, current `authVersion` succeeds |
| `CF-AUDIT-006` | NoSQL `$` operator & prototype pollution sanitizer | **PASS** | `$ne` in query/body and `__proto__` in JSON body return HTTP `400`; `({}).polluted` remains `undefined` |

---

## 2. Backend Non-DB Unit, HTTP & Integration Suites

Command:
```bash
node scripts/run-env.mjs NODE_ENV=test -- node --test backend/test/http.test.js backend/test/payments.unit.test.js backend/test/phase5.hardening.unit.test.js backend/test/phase8a.unit.test.js backend/test/testTarget.unit.test.js backend/test/atlasConnect.test.js backend/test/phase37b.dbReliability.test.js backend/test/phase37e.provisionAdmin.test.js backend/test/phase37f.gmailApi.test.js backend/test/phase38b.publicSeo.test.js backend/test/phase40a.resend.test.js backend/test/phase41b.security.test.js
```
Result: **54 passed, 0 failed** (12 suites, including Resend `phase40a.resend.test.js` and `phase41b.security.test.js`).

## 3. Full Database-Backed Backend Suite (`npm test --workspace=backend`)

Command:
```bash
npm.cmd test --workspace=backend
```
Result: **Blocked by missing `HMS_TEST_MONGODB_URI` (`test/guard.js` exit code 1)**
> `Isolated test database is not configured: set HMS_TEST_MONGODB_URI (with a dedicated restricted test user and approved test database) or local hmsP7 MONGODB_URI`

See `CAREFLOW_TEST_DATABASE_CONFIGURATION_GUIDE.md` for replica-set test database setup instructions.

## 4. Frontend Tests, Lint, Production Build & Dependency Audit

| Check | Command | Result |
|---|---|---|
| Frontend Test Suite | `npm.cmd test --workspace=frontend` | **13 passed, 0 failed** |
| Frontend Lint | `npm.cmd run lint` | **0 errors**, 51 warnings |
| Production Build | `npm.cmd run build` | **Succeeded** (`vite build` in 5.95s) |
| Production Dependency Audit | `npm.cmd audit --omit=dev` | **0 vulnerabilities** |

