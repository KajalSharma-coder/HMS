# Careflow HMS — Production Infrastructure Requirements

## 1. Free Staging vs Commercial Production
- **Current Render Staging (`https://hms-1ddd.onrender.com/`):** Runs on Render Free Tier (sleeps after 15 minutes of inactivity, ephemeral local disk), `careflow_hms_staging` Atlas database, Razorpay Test Mode, Resend email active, external S3/R2 storage deferred, and unattended backup scheduling disabled.
- **Commercial Production Requirements:**

| Component | Mandatory for Launch? | Requirement | Why |
| :--- | :--- | :--- | :--- |
| **Always-On Compute** | **Yes** | Non-sleeping Node.js service (e.g., Render Starter/Standard or dedicated container) | Prevents 15m sleep & ensures uninterrupted notification outbox/reminder workers |
| **Dedicated Production Database** | **Yes** | MongoDB Atlas M10+ replica set (`careflow_hms_prod`) with PITR/automated snapshots & restricted IP/VPC allowlist | Transaction support (`withTransaction`), tenant isolation, and point-in-time recovery |
| **Private Off-Site Object Storage** | **Yes** (for DR & Radiology assets) | Private S3 or Cloudflare R2 bucket with versioning, SSE, and least-privilege IAM | Durable encrypted `.cfbk` backups and persistent Radiology/branding assets (local disk is ephemeral) |
| **Backup Encryption & Scheduler** | **Yes** (for DR SLA) | `BACKUP_ENCRYPTION_KEY` in secret store + dedicated backup worker + verified cloud restore drill | Enables `BackupSchedule.enabled: true` with verified RPO/RTO |
| **Custom Domain & HTTPS** | **Yes** | Managed TLS/HTTPS certificate on custom domain | Required for secure `HttpOnly; Secure` cookies, QR URLs, and webhooks |
| **Monitoring & Alerts** | **Yes** | Uptime probe on `/api/v1/health/ready`, error alerting, and backup failure alerts | Early detection of DB disconnects, email bounces, or failed backups |
| **Razorpay Live Merchant** | **Yes** (for online payments) | Live KYC + live webhook secret | Required to accept real INR payments |
| **Meta WhatsApp Business** | Optional | Verified Meta Business + approved Utility templates | Resend email covers mandatory OTPs & receipts if WhatsApp stays disabled |

