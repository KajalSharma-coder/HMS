# Careflow HMS — Security & Privacy Audit Report

**Audit Scope:** Defensive code review of `backend/src/`, `frontend/src/`, `npm audit`, and live staging headers/routes (`https://hms-1ddd.onrender.com/`).  
**Note:** No secrets, tokens, or real patient records were accessed or printed.

---

## 1. Security Strengths Verified
- **Password Hashing:** Staff (`User.js:45`) and Patients (`publicPortal.js:195`) use `bcryptjs` cost factor `12`, `select: false`, and 30-min lockout after 5 failed attempts.
- **OTP Security:** `patientOtp.js` uses `crypto.randomInt`, salted HMAC-SHA256, `crypto.timingSafeEqual`, 2–10 min TTL (default 5 min), 5-attempt lock, resend cooldown, and account enumeration protection.
- **Webhook Signatures:** Meta (`x-hub-signature-256`), Resend (Svix `svix-id`/`svix-timestamp`/`svix-signature`), and Razorpay (`x-razorpay-signature`) all verify HMAC-SHA256 over raw `Buffer` payloads using `crypto.timingSafeEqual` and persist idempotent webhook receipts.
- **Production Dependencies:** `npm audit --omit=dev` reports **0 vulnerabilities** (devDependencies have 2 moderate advisories in `minimatch` via `nodemon`).
- **Cloud DB Security (`dbSecurity.js`):** Enforces `mongodb+srv://`, TLS verification, and strict environment-to-database isolation (`careflow_hms_staging` / `careflow_hms_prod`).

---

## 2. Critical & High-Priority Security Findings

| ID | Severity | Vulnerability | Location | Mitigation |
|---|---|---|---|---|
| `CF-AUDIT-001` | **P0** | **IDOR in Doctor Lab Booking Search:** `?search=` overwrites `filter.$or`, exposing all hospital lab bookings to any doctor. | `backend/src/routes/tests.js:37-40, 109` | Combine search using `$and` with the doctor's patient/referral filter. |
| `CF-AUDIT-002` | **P0** | **OTP-Bypass Patient Registration:** `POST /hospitals/:slug/patients` creates patients and returns portal JWTs without OTP verification. | `backend/src/routes/publicPortal.js:406-419` | Remove or require verified OTP challenge before issuing patient account/JWT. |
| `CF-AUDIT-003` | **P0** | **CSRF Bypass on Missing/Malformed Origin & Referer:** Cookie-auth mutations pass if `Origin` & `Referer` are absent or malformed (`catch {}`). | `backend/src/app.js:124-128` | Reject cookie-authenticated mutations when neither `Origin` nor valid `Referer` matches `isOriginAllowed`. |
| `CF-AUDIT-004` | **P0** | **Cross-Patient Admission Billing Link:** `POST /dispensings` accepts `admissionId` without verifying hospital & patient match. | `backend/src/routes/prescriptions.js:292` | Verify `Admission` belongs to `(hospital, patient)`. |
| `CF-AUDIT-005` | **P0** | **Staff JWT Missing `iss` Check & Patient Missing `authVersion`:** Staff JWT verify omits `issuer`; patient password reset does not invalidate active portal JWTs. | `backend/src/middleware/auth.js:25`, `Patient.js:46` | Verify `issuer: 'careflow-hms'` on staff JWTs; add `authVersion` to `Patient` & `patientPortal.js`. |
| `CF-AUDIT-006` | **P0** | **NoSQL Operator Injection & Mass Assignment:** Unsanitized query params & `...req.body` spreads into Mongoose `.create()` (e.g. `Expense.create({ ...req.body })` can self-approve expenses; `Patient.create({ ...req.body })`). | `accounts.js:238-246,323,338`, `patients.js:112`, `operations.js`, `generalInventory.js` | Add `express-mongo-sanitize` + strict `express-validator` allowlists on all routes. |
| `CF-AUDIT-027` | **P2** | **Over-Permissive Reads & Broken CSV RBAC:** Any staff can read `Hospital` settings/system-status; `operationsReports.js:29` ignores `effectivePermissions`; `lab_staff` scope uses self-editable `jobTitle`. | `hospitals.js:157,172,368,479`, `operationsReports.js:29`, `hr.js:84`, `tests.js:36` | Enforce RBAC middleware and lock `jobTitle` from self-service edits. |
| — | **P2** | **Hardcoded Non-Prod Secret Fallbacks & AI Studio Production CORS/Frame:** Fallback strings in `server.js:24`, `patientOtp.js:23`, `whatsappDocumentService.js:70`; `ALLOW_AISTUDIO_PREVIEW` defaults to allowed in prod (`app.js:46, 98`). | `server.js:24`, `patientOtp.js:23`, `whatsappDocumentService.js:70`, `app.js:46,98` | Require explicit secrets in staging/prod; default `ALLOW_AISTUDIO_PREVIEW` to `false` in `NODE_ENV=production`. |
| — | **P2** | **SSRF Risk in `Hospital.logoUrl` on Create/Update:** `POST /hospitals` & `PUT /hospitals/:id` allow `http://` and private IPs (`PUT /:id/branding` properly blocks them). | `backend/src/routes/hospitals.js:353, 506` | Reuse `validateExternalHttpsImageUrl()` on hospital create/update. |
| — | **P2** | **Rate-Limit Gaps:** `otpLimiter` sets `skipFailedRequests: true` on `/patient-otp/verify`; portal payment/notification endpoints & exports lack rate limits. | `publicPortal.js:30, 467`, `accounts.js:81,106`, `notifications.js:80-86` | Remove `skipFailedRequests: true` on OTP verify and add rate limits to portal/export endpoints. |
