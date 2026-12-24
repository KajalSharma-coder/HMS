# Phase 47 — Resend Email & Google OAuth Setup Guide

---

## 1. Resend Transactional Email (Primary Provider)
- **Configuration:**
  - `EMAIL_PROVIDER=resend`
  - `RESEND_API_KEY=<secret>`
  - `RESEND_FROM_EMAIL=Careflow HMS <no-reply@notify.digiskyit.com>`
  - `RESEND_WEBHOOK_SECRET=whsec_<secret>`
- **Verified Sender Domain:** `notify.digiskyit.com` (DKIM and SPF/CNAME records verified in Cloudflare + Resend).
- **Covered Workflows:** Patient registration OTP, password setup/recovery, Patient ID recovery, hospital onboarding OTP/approval, appointment confirmations/reminders, lab & radiology availability alerts, admission/discharge alerts, invoices/receipts, HR announcements, and SaaS/AMC notices.
- **Routine Login Preserved:** Registered patients and staff sign in with password without routine OTP prompts.
- **Quota & Webhooks:** `EmailQuotaUsage` reserves daily/monthly capacity with critical reserve for OTPs; `POST /api/v1/notifications/webhooks/resend` validates Svix signatures (`svix-id`, `svix-timestamp`, `svix-signature`) and persists `email.sent`, `email.delivered`, and `email.bounced` idempotently.

---

## 2. Google OAuth (Gmail API Sender Authorization)
- **Scope Used:** `https://www.googleapis.com/auth/gmail.send` **only** (sender-side transactional email fallback when `EMAIL_PROVIDER=gmail_api`; patients do not sign in with Google or grant inbox access).
- **Current Status:** Resend is primary; Google OAuth app verification remains pending in Google Cloud Console.
- **Requirements for Future Gmail API Production Verification:**
  1. Published Privacy Policy (`/privacy-policy`) and Terms of Service (`/terms-of-service`) on the verified production domain.
  2. Google Cloud OAuth Consent Screen configured in **Production** publishing status with exact authorized domain and redirect URI.
  3. Restricted scope verification (`gmail.send` Limited Use compliance + demo video) completed in Google Cloud Console before enabling `EMAIL_PROVIDER=gmail_api` for external users.

