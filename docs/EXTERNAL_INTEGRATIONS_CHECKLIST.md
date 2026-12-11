# Careflow HMS — External Integrations Checklist (Phase 25)

All items below are **externally blocked** on third-party credentials, merchant KYC, or hosting infrastructure. Internal code paths, webhook signature verification, idempotency, and mock/test guards are already implemented.

| Integration | Current State | Required External Configuration |
| --- | --- | --- |
| **Razorpay Payment Gateway (Test & Live)** | `BLOCKED` (`RAZORPAY_MODE=test`, `hasKeyId: false`, `hasSecret: false`, `hasWebhookSecret: false`) | 1. Add `RAZORPAY_KEY_ID` & `RAZORPAY_KEY_SECRET` (Test Mode first, then Live after KYC).<br>2. Configure `RAZORPAY_WEBHOOK_SECRET` and point Razorpay Webhook URL to `https://<domain>/api/v1/accounts/webhooks/razorpay`.<br>3. Set `RAZORPAY_MODE=live` only after Test Mode E2E & merchant KYC sign-off. |
| **Gmail / Production SMTP Email** | `BLOCKED` in automated CI/prod (`PATIENT_OTP_DELIVERY_MODE=live` verified manually in dev) | 1. Configure production transactional SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) or dedicated provider (SES/Postmark/SendGrid) with SPF/DKIM/DMARC.<br>2. Set `NOTIFICATION_EMAIL_MODE=live` and `PATIENT_OTP_DELIVERY_MODE=live`. |
| **WhatsApp Business Cloud API** | `BLOCKED` (Intentionally inactive) | 1. Complete Meta Business Verification & WhatsApp Business Account setup.<br>2. Register approved English/Hindi templates.<br>3. Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, and configure webhook callback. |
| **SMS Gateway (MSG91 / DLT)** | `BLOCKED` (Intentionally inactive) | 1. Complete DLT entity & template registration (India).<br>2. Configure `MSG91_AUTH_KEY`, sender ID, and approved template IDs. |
| **Cloud Hosting & Static Outbound IP** | `BLOCKED` (Local dev/demo only) | 1. Provision production hosting (e.g., Render with static outbound IP + persistent disk for branding uploads).<br>2. Bind TLS HTTPS domain and update `CORS_ORIGIN` / `PUBLIC_PORTAL_URL`. |

