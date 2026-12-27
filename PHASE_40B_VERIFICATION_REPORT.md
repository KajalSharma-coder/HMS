# Phase 40B — Resend Live Integration Verification & Regression Report

## 1. Confirmed Live Render Verification (Staging `https://hms-1ddd.onrender.com/`)
- **Manually Confirmed Prior to Phase 40B:**
  - Resend domain `notify.digiskyit.com` verified.
  - `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET` configured on Render.
  - Live email received in inbox.
  - Patient registration Email OTP verified.
  - Patient ID recovery completed.
  - `email.sent` and `email.delivered` webhook callbacks returned `HTTP 200 OK`.
- **Verified Live During Phase 40B:**
  - `GET https://hms-1ddd.onrender.com/api/v1/health` → `HTTP 200`
  - `GET https://hms-1ddd.onrender.com/privacy-policy` → `HTTP 200`, includes `notify.digiskyit.com` Resend disclosure and Google Search Console verification tag (`bOZDNnsdKm90G9lpgPsAK6SYpBUcIfDRdCw6Rt7Ph7w`).

---

## 2. Issues Found & Fixed During Phase 40B Audit
1. **Password Recovery Quota Priority & Hospital Branding (`backend/src/routes/auth.js`, `backend/src/routes/publicPortal.js`):**
   - `POST /api/v1/auth/forgot-password` and `POST /api/v1/public/hospitals/:slug/patients/forgot-password` previously called `sendEmail({...})` without `priority: 'critical'`, `hospitalName`, or `idempotencyKey`.
   - Updated both endpoints to pass `priority: 'critical'` (so password recovery uses `RESEND_CRITICAL_RESERVE=20` even when non-critical quota is exhausted), the hospital's name (`hospitalName`), and unique `idempotencyKey` values.

---

## 3. Automated Test & Regression Results
- **Backend Phase 40B & Regression Suites (`node --test` across `phase40b.verification.test.js`, `phase40a.resend.test.js`, `whatsapp.automation.test.js`, `phase37f.gmailApi.test.js`, `payments.unit.test.js`, `phase5.hardening.unit.test.js`, `phase8a.unit.test.js`, `testTarget.unit.test.js`, `phase38b.publicSeo.test.js`):**
  - **31 passed, 0 failed** (with external Resend API / non-essential sends mocked to preserve free-plan quota).
  - Verified:
    1. Existing patient password setup (`PASSWORD_SETUP_REQUIRED` → `forgot-password` → `reset-password` → password-only login).
    2. Staff/doctor password recovery token creation and login.
    3. Password-only routine patient login without OTP (`challengeId` absent, `accessToken` issued).
    4. Appointment confirmation, rescheduling, and cancellation email outbox queuing.
    5. Laboratory report (`test_results_available`) and prescription (`prescription_available`) email queuing.
    6. Admission (`admission_confirmation`) and discharge (`discharge_documents_available`) email queuing.
    7. Payment (`payment_success`) email queuing.
    8. HR notifications (`duty_assigned`, `leave_status`, `task_assigned`, `employee_announcement`) email queuing.
    9. Free-plan quota enforcement (`EmailQuotaUsage`) and critical authentication priority reserve.
    10. Svix-signed Resend webhook status persistence (`delivered`), duplicate webhook idempotency, and out-of-order downgrade protection.
    11. Hospital tenant isolation (`404` on cross-hospital notification detail access).
    12. Privacy Policy SSR accuracy (`notify.digiskyit.com`, `gmail.send`, `08BZHPD6066J1Z4`, Search Console tag).
- **Frontend Unit Tests (`npm.cmd test --workspace=frontend`):** `13 passed, 0 failed`.
- **Lint (`npm.cmd run lint`):** `0 errors` (`51` pre-existing warnings).
- **Production Build (`npm.cmd run build`):** Succeeded cleanly.
- **Playwright Browser Verification (`verify-scroll-navigation.mjs`):** `DESKTOP_SCROLL_NAV: PASS`, `TABLET_SCROLL_NAV: PASS`, `MOBILE_SCROLL_NAV: PASS`, `0` page errors.

---

## 4. Remaining Limitations / Blockers
- **Full `npm test --workspace=backend` Suite:** Local `.env` does not configure dedicated Atlas replica-set `HMS_TEST_MONGODB_URI` credentials required by `backend/test/guard.js` for the remaining multi-document transaction integration suites.
- **Live Individual Operational Email Inbox Spot-Checks:** Automated verification of appointment, lab, admission/discharge, billing, and HR emails used mocked/outbox transport to avoid consuming the 100/day Resend free-plan allowance.
- **Gmail OAuth Token Revocation:** Any previously exposed Gmail OAuth refresh tokens should still be revoked manually in Google Account Permissions (`https://myaccount.google.com/permissions`).

