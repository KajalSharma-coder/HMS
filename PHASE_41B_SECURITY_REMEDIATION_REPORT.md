# Careflow HMS — Phase 41B Security Remediation Report

**Date:** 2026-12-19  
**Baseline Commit:** `9400845` (`origin/main`)  
**Scope:** P0 Critical Security Remediation & Data Integrity Hardening (`CF-AUDIT-001` through `CF-AUDIT-006`)

---

## Executive Summary

All six P0 critical security and data integrity findings identified in Phase 41A were validated against the live repository and remediated without rebuilding existing modules or disrupting Resend email delivery, Razorpay Test Mode, or existing clinical workflows.

| Finding ID | Title | Severity | Status | Primary Files Modified |
|---|---|---|---|---|
| `CF-AUDIT-001` | Doctor Laboratory Access & Search `$or` Overwrite IDOR | P0 | **Resolved** | `backend/src/routes/tests.js` |
| `CF-AUDIT-002` | Legacy Unverified Patient Portal Registration (OTP Bypass) | P0 | **Resolved** | `backend/src/routes/publicPortal.js` |
| `CF-AUDIT-003` | Cookie CSRF Enforcement on Missing/Malformed `Origin` & `Referer` | P0 | **Resolved** | `backend/src/app.js` |
| `CF-AUDIT-004` | Pharmacy Dispensing Unverified `admissionId` Ownership | P0 | **Resolved** | `backend/src/routes/prescriptions.js` |
| `CF-AUDIT-005` | JWT Algorithm/Issuer Pinning & Patient `authVersion` Revocation | P0 | **Resolved** | `backend/src/middleware/auth.js`, `backend/src/models/Patient.js`, `backend/src/middleware/patientPortal.js`, `backend/src/routes/publicPortal.js`, `backend/src/routes/patients.js` |
| `CF-AUDIT-006` | Global NoSQL `$` Operator / Prototype Pollution Sanitizer & Mass-Assignment Allowlists | P0 | **Resolved** | `backend/src/app.js`, `backend/src/routes/accounts.js`, `backend/src/routes/patients.js`, `backend/src/routes/tests.js`, `backend/src/routes/operations.js`, `backend/src/routes/generalInventory.js` |

---

## Detailed Remediation Summary

### 1. `CF-AUDIT-001` — Doctor Laboratory Access & IDOR Protection
- **Root Cause:** `GET /api/v1/tests/bookings` in `backend/src/routes/tests.js` previously assigned `filter.$or = [...]` when `req.query.search` was present, overwriting the doctor authorization filter `filter.$or = [{ patient: { $in: patientIds } }, { referringDoctor: req.user.doctorProfileId }]` set by `bookingFilter(req)`.
- **Fix Applied:**
  - Composed search predicates via `filter.$and = [...(filter.$and || []), { $or: [...] }]` so mandatory doctor/hospital authorization filters remain intact.
  - Added `.limit(100)` to the `Patient.find(...)` search subquery and enforced `typeof req.query.search === 'string'`.
  - Audited all other `backend/src/routes/*.js` files for `filter.$or =` overwrites; no other occurrences were found.
  - Replaced `...req.body` spread in `POST /api/v1/tests` with an explicit field allowlist (`name`, `code`, `category`, `price`, `description`, `preparationInstructions`, `department`, `laboratorySection`).

### 2. `CF-AUDIT-002` — Legacy Unverified Patient Portal Registration Disabled
- **Root Cause:** `POST /api/v1/public/hospitals/:slug/patients` in `backend/src/routes/publicPortal.js` created a `Patient` record and issued a portal `accessToken` without requiring email OTP verification.
- **Fix Applied:** Disabled the legacy unverified endpoint, returning HTTP `403` with `code: 'OTP_VERIFICATION_REQUIRED'` and directing callers to `/patients/request-otp` and `/patients/verify-registration`.

### 3. `CF-AUDIT-003` — Strict Cookie CSRF Origin/Referer Validation
- **Root Cause:** The CSRF middleware in `backend/src/app.js` only blocked cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) when `Origin`/`Referer` was both present and disallowed, silently allowing requests with missing or malformed `Origin`/`Referer`.
- **Fix Applied:**
  - Cookie-authenticated (`hms_token`) mutating requests now require a valid, parseable `Origin` or `Referer` matching `isOriginAllowed(origin)`, returning HTTP `403` (`Cross-site request blocked by CSRF policy`) when missing, malformed, or unallowlisted.
  - Bearer-only Patient Portal requests and signed webhook routes (`/api/v1/accounts/webhook`, `/api/v1/notifications/webhooks/`) remain unaffected.

### 4. `CF-AUDIT-004` — Pharmacy Dispensing `admissionId` Ownership Validation
- **Root Cause:** `POST /api/v1/operations/dispensings` in `backend/src/routes/prescriptions.js` accepted any valid ObjectId in `req.body.admissionId` without verifying hospital, patient, or active admission status.
- **Fix Applied:**
  - When `req.body.admissionId` is provided, validated ObjectId format (`400` on invalid format) and verified `Admission.findOne({ _id: req.body.admissionId, hospital, patient: p.patient, status: { $in: ['approved', 'admitted'] } })` inside the transaction (`404` if not found or inactive).

### 5. `CF-AUDIT-005` — JWT Hardening & Patient `authVersion` Session Revocation
- **Root Cause:** `protect` in `backend/src/middleware/auth.js` called `jwt.verify(token, process.env.JWT_SECRET)` without pinning `issuer` or `algorithms`, and `Patient` lacked an `authVersion` field for session invalidation upon password reset/change or deactivation.
- **Fix Applied:**
  - Pinned `{ issuer: 'careflow-hms', algorithms: ['HS256'] }` in `backend/src/middleware/auth.js` and `{ algorithms: ['HS256'] }` alongside `issuer` and `audience` in `backend/src/middleware/patientPortal.js`.
  - Added `authVersion: { type: Number, default: 0 }` to `backend/src/models/Patient.js`.
  - Included `authVersion` in `tokenFor(patient, hospital)` and verified `Number(patient.authVersion || 0) === Number(payload.authVersion || 0)` in `requirePatientPortal`.
  - Atomically incremented `authVersion` (`$inc: { authVersion: 1 }`) on patient password reset (`POST /patients/reset-password`), password change (`POST /patients/change-password`), and staff deactivation (`PATCH /api/v1/patients/:id/toggle-status`).

### 6. `CF-AUDIT-006` — Global NoSQL/Prototype-Pollution Sanitizer & Allowlists
- **Root Cause:** Raw query/body payloads could carry `$`-prefixed MongoDB operators or `__proto__`/`constructor`/`prototype` keys, and several `create` handlers spread `...req.body` directly into Mongoose `.create(...)`.
- **Fix Applied:**
  - Added a global request sanitizer middleware in `backend/src/app.js` (after `express.json`, skipping `Buffer` bodies from signed raw webhooks) that recursively inspects `req.query`, `req.params`, and `req.body` via `Object.getOwnPropertyNames` and rejects `$`-prefixed keys or `__proto__`/`constructor`/`prototype` with HTTP `400`.
  - Replaced `...req.body` spreads with explicit field allowlists in `accounts.js` (`Expense.create`), `patients.js` (`Patient.create`), `tests.js` (`MedicalTest.create`), `operations.js` (`Medicine`, `Supplier`, `Warehouse`, `InventoryItem`), and `generalInventory.js` (`InventoryItem`).

