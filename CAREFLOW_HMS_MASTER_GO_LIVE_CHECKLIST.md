# Careflow HMS — Master Production Go-Live Checklist

Consolidates all Phase 46, Phase 47, and Phase 48 external dependencies. **Do not mark items complete until actual production evidence is verified.**

---

## 1. Infrastructure, Database & Security
- [ ] **Production Compute & Domain:** Provision production hosting (e.g., Render Standard+), custom HTTPS domain (`https://hms.digiskyit.com`), CORS (`ALLOWED_ORIGINS`), and `COOKIE_SAME_SITE`.
- [ ] **Dedicated Production Database:** Provision Atlas `careflow_hms_prod` with least-privilege user (`readWrite` on `careflow_hms_prod` only) and static IP allowlist.
- [ ] **Credential Rotation:** Generate fresh `JWT_SECRET`, `OTP_HASH_SECRET`, `DOCUMENT_LINK_SECRET`, `BACKUP_ENCRYPTION_KEY`, `WHATSAPP_CREDENTIAL_KEY`, `BACKUP_SCHEDULER_TOKEN`, and `MAINTENANCE_SCHEDULER_TOKEN`; rotate any previously exposed credentials.
- [ ] **Config & Index Initialization:** Run `npm run config:check -- --strict`, `.\prod-preflight.ps1`, and `.\prod-index-migrate.ps1 -Mode Apply`.
- [ ] **Private Storage & Off-Site Backups:** Provision private S3/R2 buckets (`FILE_STORAGE_BUCKET` and separate `BACKUP_S3_BUCKET`) with dedicated IAM keys and verify an isolated restore drill.
- [ ] **External Scheduler:** Configure external cron calling `POST /api/v1/backup/schedule/run` and `POST /api/v1/scheduler/run`.

## 2. Commercial, Messaging & Clinical Gates
- [ ] **DIGISKY GST & SaaS Razorpay:** Configure `DIGISKY_BUSINESS_NAME`, `DIGISKY_GSTIN`, `DIGISKY_BILLING_EMAIL`, and live Razorpay keys (`DIGISKY_RAZORPAY_LIVE_ENABLED=true` only when authorized).
- [ ] **Hospital Razorpay Live Mode:** Verify merchant KYC/Route account, live webhook secret, Super Admin `liveApproved`, and `RAZORPAY_LIVE_ENABLED=true` only when authorized.
- [ ] **Email & OAuth:** Confirm `EMAIL_PROVIDER=resend` (`notify.digiskyit.com`); complete Google OAuth verification if enabling `gmail_api`.
- [ ] **Meta WhatsApp Business:** Complete Meta Business verification & template approval before enabling `WHATSAPP_DELIVERY_MODE=live`.
- [ ] **Clinical, Legal & Client Acceptance:** Obtain hospital clinical acceptance (keep Blood Bank gated until licensed), legal/privacy sign-off, and client handover acknowledgment (`PHASE_48_CLIENT_HANDOVER_PACKAGE.md`).
- [ ] **Production Smoke Test & Rollback Readiness:** Verify `/api/v1/health/ready`, Super Admin login, and confirm rollback procedure (`PHASE_46_DEPLOYMENT_RUNBOOK.md`).

