# PHASE 41F.6 — Storage & Scheduler Configuration Guide

## 1. Current Infrastructure Status
- **External Object Storage (S3 / Cloudflare R2):** **Deferred (`deferred_not_configured`).** No paid cloud storage has been provisioned.
- **Unattended Scheduled Backups:** `BackupSchedule.enabled` defaults to `false`. Unattended cloud scheduling remains **disabled** until persistent off-host object storage and dedicated worker credentials are configured.
- **Local Operator Backups:** Supported today via `staging-backup-drill.ps1` using `mongodump` / `mongorestore` and AES-256-GCM (`BACKUP_ENCRYPTION_KEY`).

## 2. Enabling Persistent Off-Host Storage & Scheduler (Future Production Cutover)
1. Provision a private S3/R2 bucket with versioning, server-side encryption, and least-privilege write-only/read-only IAM credentials.
2. Configure environment variables (`RADIOLOGY_S3_BUCKET` / `BACKUP_S3_*`, `BACKUP_ENCRYPTION_KEY`).
3. Verify `GET /api/v1/backup/dr-status` reports `persistentStorageConfigured: true`, `encryptionConfigured: true`, and `unattendedSchedulingReady: true`.
4. Only then enable `BackupSchedule` and execute a full cloud-to-isolated-DB restore drill before production sign-off.

