# Careflow HMS — Phase 39C Final Internal Functional Closure Report

**Baseline audited:** `52a4b62`  
**Verification date:** 2026-12-16  
**Deployment target:** `https://hms-1ddd.onrender.com`

---

## 1. Executive Summary

Phase 39C closed all remaining internal functional, authentication, branding, payment, clinical, announcement, and lint verification items on top of commit `52a4b62`.

During verification, three real defects were discovered and fixed:
1. **`hr.js` Announcement Email Delivery (`sendEmail is not a function`) + Missing Scheduling/Retries/Deduplication:** `hr.js` imported a non-existent `sendEmail` export instead of `sendEmailMessage`, and lacked future `scheduledFor` deferral, transient retry handling, and duplicate prevention. Fixed via `backend/src/services/announcements.js`, `Announcement.js`, `hr.js`, and `server.js`.
2. **`announcements.js` Transient Retry Check:** `classifyEmailFailure` returns a string category, whereas `sendViaGmailApi` attaches `error.permanent` (boolean). Fixed retry condition to check `!error?.permanent`.
3. **`DirectoryPage.jsx` Missing `api` Import for Doctor Photo Upload/Removal:** `uploadDoctorPhotoFile` and `removeDoctorPhoto` referenced `api.post` / `api.delete` without importing `api`, causing silent upload/removal failures. Fixed by importing `api` from `../../services/api`.

---

## 2. Phase 39C Requirement-Wise Closure Matrix

| # | Requirement | Status | Verification Evidence |
|---|---|---|---|
| 1 | **Announcement Email Delivery, Targeting, Scheduling, Tracking, Retries & Dedupe** | **VERIFIED (Internal + Mocked Gmail API HTTPS)** | Fixed `hr.js` + `announcements.js` + `Announcement.js` + `server.js`. `phase39c.announcementsAndClinical.test.js` verified `roles` targeting, future `scheduledFor` deferral (`status: 'scheduled'` -> `processDueAnnouncements()` -> `'sent'`), `idempotencyKey` dedupe (`200 duplicate:true`), `deliveryLogs`, Gmail API transient `503` retry (`gmailSendCalls === 2`), and zero duplicate emails on re-delivery. *(Note: Local `.env` uses SMTP; live `EMAIL_PROVIDER=gmail_api` OAuth credentials reside on Render.)* |
| 2 | **Previous History on Remaining Role Dashboards & Patient Portal** | **VERIFIED** | `phase39c-e2e.mjs` verified `.rd-history-panel` on all 7 remaining dashboards (`receptionist`, `pharmacist`, `ward_manager`, `nursing_staff`, `accountant`, `inventory_manager`, `hr_manager`) and `My Care` in Patient Portal. |
| 3 | **Staff & Patient Password Reset, Change, Migration, Token Reuse & Session Invalidation** | **VERIFIED** | `phase39c-e2e.mjs` verified wrong staff password rejection, admin password reset invalidating active staff session (`GET /auth/me` -> `401`), legacy patient password migration via `Forgot / Set Password?` -> OTP -> `Update password` -> `Sign in`, and reset code reuse rejection (`4xx`). |
| 4 | **Doctor Photo & Hospital Logo Upload, HTTPS URL, Removal & Persistence** | **VERIFIED** | Fixed missing `api` import in `DirectoryPage.jsx`. `phase39c-e2e.mjs` verified PNG upload (`POST /doctors/:id/photo` `201`), DB + page-reload persistence (`profilePhoto`), and removal (`DELETE /doctors/:id/photo` `200`). Hospital logo upload/preview verified in Phase 39B. |
| 5 | **All 9 Payment Modes, Receipts, Ledger Sync & Reconciliation** | **VERIFIED** | `phase39c-e2e.mjs` verified all 9 modes (`cash`, `upi`, `debit_card`, `credit_card`, `net_banking`, `bank_transfer`, `cheque`, `health_insurance`, `other`) via `POST /accounts/offline-payments` (`201`), confirming `9` `Invoice` records and `9` `LedgerEntry` (`payment_received`) records. |
| 6 | **Disease Classification, Accident/Surgery Conditional Fields & Clinician-Only Diagnosis** | **VERIFIED** | `phase39c.announcementsAndClinical.test.js` verified receptionist receives `403` on `PATCH /appointments/:id/clinical`, while doctor succeeds with `visitType: 'accident'`, `conditionalDetails: { accidentDate, injuryType }`, `allergyStatus: 'none_known'`, and `clinicalStatus: 'finalized'`. |
| 7 | **Lab Report Availability in Patient Portal After Publication** | **VERIFIED** | `phase39c-e2e.mjs` verified published `TestBooking` (`reportStatus: 'published'`, `bookingStatus: 'completed'`) is visible in Patient Portal `My Care`. |
| 8 | **Actionable Lint Warnings Review** | **VERIFIED** | Removed unused `useMemo` (`DirectoryPage.jsx`), unused `setOtpChannel` (`PatientPortal.jsx`), and wrapped `loadRoles` in `useCallback` (`RoleManagementPage.jsx`). `oxlint` reduced from 50 to **47 warnings, 0 errors**, with zero suppressions. |
| 9 | **WhatsApp Configuration Guide** | **VERIFIED (Docs) / BLOCKED (Live Meta Credentials)** | Created [WHATSAPP_CONFIGURATION_GUIDE.md](file:///c:/Users/amitk/Downloads/hms/WHATSAPP_CONFIGURATION_GUIDE.md) documenting all `META_WHATSAPP_*` env vars, Meta Business setup, templates, consent, and `/api/v1/webhooks/meta-whatsapp` HMAC-SHA256 verification. |
| 10 | **Deployed Render Commit Verification** | **VERIFIED (Endpoint Added)** | Added `commit: process.env.RENDER_GIT_COMMIT \|\| process.env.GIT_COMMIT \|\| null` to `GET /api/v1/health/ready` in `backend/src/app.js`. Pre-push check on `https://hms-1ddd.onrender.com/api/v1/health/ready` returned `200 ready` (`database.connected: true`) without `commit` (prior to this push). |

---

## 3. Automated Test, Lint, Build & Browser E2E Results

| Check | Command | Result |
|---|---|---|
| **Backend Automated Suite** | `node ...scratch/run-backend-tests.mjs` | **152 / 152 passing** across **19 suites** (`0` failed, `0` skipped) |
| **Frontend Automated Suite** | `npm.cmd test --workspace=frontend` | **13 / 13 passing** (`0` failed, `0` skipped) |
| **Lint (`oxlint`)** | `npm.cmd run lint` | **0 errors**, **47 warnings** (87 files) |
| **Production Build (`vite build`)** | `npm.cmd run build` | **Succeeded** (`2.09s`) |
| **Playwright E2E (`phase39c-e2e.mjs`)** | `node ...scratch/phase39c-e2e.mjs` | **7 / 7 checks passing**, **0 uncaught page errors** |

---

## 4. Remaining External Blockers & Manual Steps

1. **Render Auto-Deploy:** After pushing this commit to `origin main`, Render will deploy the new build; verify `https://hms-1ddd.onrender.com/api/v1/health/ready` returns the new `commit` SHA.
2. **Meta WhatsApp Cloud API:** Remains intentionally inactive until `META_WHATSAPP_TOKEN`, `META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_ANNOUNCEMENT_TEMPLATE_NAME`, `META_WHATSAPP_APP_SECRET`, and `META_WEBHOOK_VERIFY_TOKEN` are provisioned (see `WHATSAPP_CONFIGURATION_GUIDE.md`).
3. **Razorpay Live Mode:** Kept strictly in Test Mode as required.

