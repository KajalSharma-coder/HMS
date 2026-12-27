# Phase 40A — Resend Email API Integration Report

## 1. Summary
Resend (`https://api.resend.com/emails`) has been integrated as a centralized, configurable transactional email provider for Careflow HMS (`EMAIL_PROVIDER=resend`), with free-plan quota safeguards, Svix-verified delivery webhooks, premium dark-navy/teal responsive HTML templates, and full preservation of Gmail API, SMTP, and mock providers.

**Live Staging Delivery Status:** Code implementation, automated tests, lint, and production build are complete and verified. Live email sending via `notify.digiskyit.com` requires setting `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET` in Render Environment (see `RESEND_CONFIGURATION_GUIDE.md`).

---

## 2. Architecture & Changed Files
- **Quota Tracking (`backend/src/models/EmailQuotaUsage.js`):**
  - Tracks daily (`RESEND_DAILY_LIMIT=100`) and monthly (`RESEND_MONTHLY_LIMIT=3000`) Resend usage atomically in MongoDB.
  - Reserves `RESEND_CRITICAL_RESERVE=20` capacity for critical authentication/OTP emails (`priority: 'critical'`).
- **Centralized Email Provider (`backend/src/services/notificationProviders.js`):**
  - Added `sendViaResend`, `getResendConfig`, `hasResendCreds`, `resolveEmailProvider` (`resend` | `gmail_api` | `smtp`), and `isEmailProviderConfigured`.
  - Enforces `Idempotency-Key` header, configurable timeout (`RESEND_TIMEOUT_MS`), `429` rate-limit backoff (`Retry-After`), `401/403` permanent credential classification, and zero silent fallback to mock or alternate providers.
  - Upgraded `buildCareflowEmailHtml` / `sendTransactionalEmail` / `sendEmailOtp` to responsive dark-navy (`#0B1525`) + teal (`#087F8C`) HTML templates with optional HTTPS hospital logo, CTA button, bilingual English/Hindi footer, and plain-text fallback.
  - Exported `sendEmail: sendTransactionalEmail` so `auth.js` and `publicPortal.js` password reset flows route through the centralized provider.
- **Outbox & Templates (`backend/src/services/notifications.js`, `backend/src/services/defaultEmailTemplates.js`, `backend/src/services/patientOtp.js`, `backend/src/models/Notification.js`, `backend/src/models/Hospital.js`):**
  - Added `bounced` and `complained` statuses (`bouncedAt`, `complainedAt`) to `Notification` and `'resend'` / `'gmail_api'` to `Hospital.settings.notifications.emailProvider`.
  - Fixed `expiresAt` persistence on non-push outbox records so expired OTP/reminder emails are cancelled instead of sent after delayed retries.
  - Added bilingual default templates for `prescription_available`, `document_available`, `payment_reminder`, `duty_assigned`, `duty_updated`, `leave_status`, `task_assigned`, and `employee_announcement`.
- **Webhook & Admin UI (`backend/src/app.js`, `backend/src/models/NotificationWebhookEvent.js`, `backend/src/routes/notifications.js`, `frontend/src/components/admin/NotificationManagement.jsx`, `frontend/src/i18n/messages.js`):**
  - Mounted `express.raw` for `POST /api/v1/notifications/webhooks/resend` and implemented Svix HMAC-SHA256 signature verification, duplicate event idempotency, and non-downgrading status transitions (`sent` → `delivered` → `bounced` / `complained`).
  - Added sanitized provider diagnostics, sender domain, webhook status, and daily/monthly quota snapshot in `GET /notifications/settings/current` and `NotificationManagement.jsx`.
- **Privacy Policy & Env Config (`frontend/src/components/public/PublicWebsite.jsx`, `backend/src/services/publicHtml.js`, `.env.example`, `.env.production.example`):**
  - Added Resend (`notify.digiskyit.com`) transactional email disclosure while preserving all DIGISKY / Deepak Dixit / GSTIN details, Google OAuth `gmail.send` disclosures, and Search Console verification.

---

## 3. Verification Results
- **Backend Automated Tests (`node --test` across `phase40a.resend.test.js`, `whatsapp.automation.test.js`, `phase37f.gmailApi.test.js`, `payments.unit.test.js`, `phase5.hardening.unit.test.js`, `phase8a.unit.test.js`, `testTarget.unit.test.js`, `phase38b.publicSeo.test.js`):** `30` passed, `0` failed.
  - *Note:* Full `npm test --workspace=backend` requires dedicated Atlas replica-set `HMS_TEST_MONGODB_URI` credentials (`guard.js`), which are not configured in local `.env`.
- **Frontend Tests (`npm.cmd test --workspace=frontend`):** `13` passed, `0` failed.
- **Lint (`npm.cmd run lint`):** `0` errors (`51` pre-existing warnings).
- **Production Build (`npm.cmd run build`):** Succeeded cleanly.

## 4. Remaining Manual Steps
1. Set `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, and `EMAIL_PROVIDER=resend` in Render Dashboard Environment.
2. Add the Resend webhook endpoint `https://hms-1ddd.onrender.com/api/v1/notifications/webhooks/resend` in Resend Dashboard.
3. Revoke any previously exposed Gmail OAuth refresh tokens separately in Google Account Permissions.
4. Send one authorized test email in staging to confirm live inbox receipt and webhook `delivered` transition.

