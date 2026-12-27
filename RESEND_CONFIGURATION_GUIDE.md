# Resend Email Configuration Guide — Careflow HMS

This guide explains how to enable **Resend** as the primary transactional email provider on Careflow HMS (Render staging/production) using the verified sending domain `notify.digiskyit.com`, while preserving Gmail API for controlled rollback.

---

## 1. Prerequisites Already Verified
- Resend sending domain: `notify.digiskyit.com` (Cloudflare DKIM + CNAME verified, status **Verified** / **Ready**).
- Sending-access API key generated in Resend.

## 2. Configure Render Environment Variables
In **Render Dashboard → Service → Environment**, set:

```env
EMAIL_PROVIDER=resend
RESEND_API_KEY=<your-resend-sending-api-key>
RESEND_FROM_EMAIL=noreply@notify.digiskyit.com
RESEND_FROM_NAME=Careflow HMS
RESEND_REPLY_TO=support@digiskyit.com
RESEND_WEBHOOK_SECRET=<your-resend-webhook-signing-secret>
RESEND_DAILY_LIMIT=100
RESEND_MONTHLY_LIMIT=3000
RESEND_CRITICAL_RESERVE=20
PATIENT_OTP_DELIVERY_MODE=live
NOTIFICATION_DELIVERY_MODE=live
EMAIL_NOTIFICATION_DELIVERY_MODE=live
```

> **Security:** Never commit `RESEND_API_KEY` or `RESEND_WEBHOOK_SECRET` to Git, and never expose them in frontend bundles or logs. Any previously exposed Gmail OAuth refresh tokens should be revoked separately at Google Account Permissions (`https://myaccount.google.com/permissions`).

## 3. Configure Resend Webhook (Delivery Tracking)
1. In **Resend Dashboard → Webhooks → Add Webhook**:
   - **Endpoint URL:** `https://hms-1ddd.onrender.com/api/v1/notifications/webhooks/resend`
   - **Events:** Subscribe to:
     - `email.sent`
     - `email.delivered`
     - `email.bounced`
     - `email.complained`
     - `email.delivery_failed`
2. Copy the generated **Signing Secret** (`whsec_...`) and set it as `RESEND_WEBHOOK_SECRET` in Render Environment.
3. Careflow verifies every webhook using Svix HMAC-SHA256 (`svix-id`, `svix-timestamp`, `svix-signature`) against the raw request body and rejects unverified requests with HTTP `401`.

## 4. Free Plan Protection (100/day, 3,000/month)
- `EmailQuotaUsage` tracks daily (`RESEND_DAILY_LIMIT=100`) and monthly (`RESEND_MONTHLY_LIMIT=3000`) Resend usage atomically in MongoDB.
- `RESEND_CRITICAL_RESERVE=20` reserves 20 emails per day/month for **critical authentication emails** (patient registration OTP, password setup/recovery, Patient ID recovery, and essential security notices).
- Non-critical operational emails pause cleanly with `quota_exceeded` retry backoff once `dailyLimit - criticalReserve` is reached.

## 5. Controlled Rollback to Gmail API
If you ever need to switch back to Gmail API:
1. Set `EMAIL_PROVIDER=gmail_api` in Render Environment (with valid, non-revoked `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER_EMAIL`).
2. Save & redeploy. No code changes are required.

## 6. Live Staging Verification Checklist
1. Open **Notification Settings** as Super Admin / Hospital Admin, set **Email provider** to **Resend**, enable **Email**, set an authorized **Test email address**, and save.
2. Confirm `providerStatus.emailProvider === 'resend'`, `senderDomain === 'notify.digiskyit.com'`, and `emailWebhookConfigured === true`.
3. Send a single test email or register a synthetic test patient using an authorized test email address, and verify:
   - Email arrives from `Careflow HMS <noreply@notify.digiskyit.com>` with `Reply-To: support@digiskyit.com`.
   - Status transitions `sent` → `delivered` via `POST /api/v1/notifications/webhooks/resend`.

