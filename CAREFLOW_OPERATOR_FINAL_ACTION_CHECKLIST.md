# Careflow HMS — Operator Final Action Checklist (Before Commercial Launch)

1. **Provision Production Infrastructure:**
   - Create dedicated MongoDB Atlas M10+ replica set (`careflow_hms_prod`) with restricted IP/VPC access and automated snapshots.
   - Upgrade Render (or equivalent host) to an always-on tier (no 15m sleep) and configure custom HTTPS domain.
   - Provision private S3 or Cloudflare R2 bucket for encrypted `.cfbk` backups and persistent Radiology/branding assets.
2. **Configure & Verify Environment (`npm run config:check -- --strict`):**
   - Set `NODE_ENV=production`, `HMS_DEPLOY_ENV=production`, `HMS_ATLAS_URI`, `JWT_SECRET` (>= 32 chars), `ALLOWED_ORIGINS`, `PUBLIC_PORTAL_BASE_URL`, `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `BACKUP_ENCRYPTION_KEY` (32-byte key stored separately from backups).
3. **Apply Production Database Indexes:**
   - Run `staging-module-indexes.ps1` in `-Mode DryRun` then `-Mode Apply` against `careflow_hms_prod`.
4. **External Integrations (When Ready):**
   - Complete Razorpay Live KYC & live webhook verification (`rzp_live_*`).
   - Complete Meta Business verification & Utility templates before enabling WhatsApp live delivery.
5. **DR & Clinical Governance Sign-Off:**
   - Run an isolated cloud-to-`careflow_hms_restorecheck_*` restore drill via `staging-backup-drill.ps1` before enabling `BackupSchedule`.
   - Keep Blood Bank `clinicalActivationEnabled` and `emergencyReleaseEnabled` disabled until Blood Centre licensing and clinical SOP acceptance are signed.

