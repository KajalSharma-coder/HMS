# Phase 46 — Backup, Disaster Recovery & Object Storage Readiness

**Architecture:** `backupExecutor.js`, `backupCrypto.js`, `backupScheduler.js`, `persistentStorage.js`, and `routes/backup.js`

---

## 1. Recovery Objectives (Target SLAs)
- **RPO (Recovery Point Objective):** `<= 24 hours` (daily automated encrypted backup; configurable to hourly/6-hourly via external cron + `BackupSchedule`).
- **RTO (Recovery Time Objective):** `<= 2 hours` for isolated DB restore verification + service promotion.
- **Retention Policy:** Configurable daily/weekly/monthly retention with automatic pruning of expired archives, **blocked** when a `legalHold` flag is active on the backup record.

---

## 2. Encrypted Off-Site Backup Pipeline
1. **No Ephemeral Hosting Storage:** `persistentStorage.js` and `backupExecutor.js` fail closed in `staging` and `production` unless external S3 or Cloudflare R2 credentials (`BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, plus `FILE_STORAGE_ENDPOINT` for R2) are configured.
2. **AES-256-GCM Archive Encryption:** Every archive is encrypted via `encryptBuffer` (`BACKUP_ENCRYPTION_KEY`, 32-byte key) with random 12-byte IV, 16-byte authentication tag, and SHA-256 checksum verification (`decryptBuffer` rejects any tampered or truncated bytes with `BACKUP_TAMPERED` / `BACKUP_CORRUPTED`).
3. **Medical Object Storage Coverage:**
   - All 13 module categories (`branding`, `staff_photo`, `patient_photo`, `patient_document`, `prescription`, `laboratory`, `radiology`, `medical_record`, `admission_discharge`, `insurance`, `billing`, `hr`, `other`) store files under tenant-scoped keys `hospitals/<hospitalId>/<module>/<entityId>/<uuid>.<ext>` in private S3/R2 buckets.
   - Authorized downloads use short-lived presigned URLs (`<= 900s`) or server-mediated streams after tenant & role/patient ownership checks.
   - Backups include object manifests so medical assets can be reconciled alongside MongoDB collections.

---

## 3. External Scheduler & Concurrency Safeguards
- **Backup Cron:** External scheduler invokes `POST /api/v1/backup/schedule/run` with `X-Backup-Scheduler-Token`. Active `BackupJob` locking prevents overlapping backups across instances.
- **Failure Alerting:** `emitBackupAlert` dispatches failure/missed-window alerts to `BACKUP_ALERT_EMAIL` (with 6-hour cooldown) via `notificationProviders.js`.
- **Restore Drill Procedure:**
  1. Download encrypted archive from `BACKUP_S3_BUCKET`.
  2. Decrypt and verify SHA-256 checksum using `BACKUP_ENCRYPTION_KEY`.
  3. Restore **only** into an isolated verification database (e.g., `careflow_hms_restorecheck_<timestamp>`) — never overwrite live `careflow_hms_prod` in place.
  4. Verify collection counts, indexes, and sample document integrity, then record `RestoreVerification` in Super Admin Backup & DR.

