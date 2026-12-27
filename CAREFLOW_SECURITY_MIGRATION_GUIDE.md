# Careflow HMS — Security Migration Guide (Phase 41B)

## Backward Compatibility & Deployment Impact

All Phase 41B changes are designed for zero-downtime deployment to Render Staging (`https://hms-1ddd.onrender.com/`) with no destructive database migrations required.

### 1. Patient `authVersion` Field (`CF-AUDIT-005`)
- **Schema Change:** `Patient` now includes `authVersion: { type: Number, default: 0 }`.
- **Existing Records:** Legacy `Patient` documents without `authVersion` evaluate `Number(patient.authVersion || 0)` as `0`, matching legacy tokens (`Number(payload.authVersion || 0) === 0`) until the patient resets/changes their password or is deactivated.
- **No Backfill Required:** MongoDB documents are lazily compatible; no downtime migration script is needed.

### 2. Legacy Portal Registration Endpoint (`CF-AUDIT-002`)
- **Breaking Change (Intentional):** `POST /api/v1/public/hospitals/:slug/patients` now returns HTTP `403` (`OTP_VERIFICATION_REQUIRED`).
- **Frontend Impact:** The Careflow Patient Portal (`PatientPortal.jsx`) already uses the OTP-verified flow (`/patients/request-otp` + `/patients/verify-registration`). Only external/legacy scripts calling the deprecated endpoint directly will be blocked.

### 3. Cookie CSRF Policy (`CF-AUDIT-003`)
- **Behavior Change:** Cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) missing both `Origin` and `Referer` (or carrying malformed/unallowlisted `Referer`/`Origin`) now receive HTTP `403`.
- **API Clients & Webhooks:**
  - Patient Portal (`Authorization: Bearer ...`) is unaffected.
  - Razorpay, Resend, Meta, and MSG91 webhooks (`/api/v1/accounts/webhook`, `/api/v1/notifications/webhooks/*`) are explicitly exempted and continue to rely on cryptographic signature verification.
  - Automated Playwright or curl scripts using staff cookies must include an allowlisted `Origin` header (e.g., `Origin: https://hms-1ddd.onrender.com`).

### 4. Global NoSQL/Prototype-Pollution Sanitizer (`CF-AUDIT-006`)
- **Behavior Change:** Requests containing keys starting with `$` or matching `__proto__`, `constructor`, or `prototype` in `req.query`, `req.params`, or JSON `req.body` are rejected with HTTP `400`.
- **Webhook Safety:** Raw `Buffer` bodies on webhook endpoints are skipped by the JSON sanitizer.

