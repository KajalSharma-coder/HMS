# PHASE 41F.6 — Disaster Recovery Runbook

## 1. Recovery Objectives (Configurable Targets)
- **RPO Target (`DR_RPO_TARGET_HOURS`):** Default `24` hours (manual operator backup cadence until external storage + scheduler are enabled).
- **RTO Target (`DR_RTO_TARGET_HOURS`):** Default `4` hours for operator-controlled restore to a clean target database.

## 2. Operator Backup Procedure (`staging-backup-drill.ps1`)
In an authorized PowerShell session with `$stagingUri` and `$env:BACKUP_ENCRYPTION_KEY` set:
```powershell
# 1. Check runtime tools & key status
.\staging-backup-drill.ps1 -Mode Capability

# 2. Create encrypted gzip mongodump archive + SHA-256 manifest
.\staging-backup-drill.ps1 -Mode Backup -DatabaseName careflow_hms_staging

# 3. Verify SHA-256 checksum & AES-256-GCM authentication tag
.\staging-backup-drill.ps1 -Mode Verify -ArchivePath "$env:USERPROFILE\Careflow-Backups\<timestamp>\careflow_hms_staging.archive.gz.cfbk"
```

## 3. Non-Destructive Restore Drill Procedure
`RestoreDrill` **strictly** requires a target database matching `^careflow_hms_restorecheck_[a-zA-Z0-9_]+$` so live databases (`careflow_hms_dev`, `careflow_hms_staging`, `careflow_hms_prod`) can never be overwritten accidentally:
```powershell
.\staging-backup-drill.ps1 -Mode RestoreDrill `
  -ArchivePath "$env:USERPROFILE\Careflow-Backups\<timestamp>\careflow_hms_staging.archive.gz.cfbk" `
  -RestoreTargetDb "careflow_hms_restorecheck_20261220"
```
After `mongorestore` completes, verify collection document counts and indexes before dropping the temporary `careflow_hms_restorecheck_*` database.

## 4. Controlled Production/Staging Restore Governance
1. Super Admin submits `POST /api/v1/backup/restore-requests` (`status: pending_approval`) with reason and maintenance window.
2. Pause application writes and background workers.
3. Take a fresh pre-restore safety backup.
4. Decrypt & restore using verified archive; run readiness check (`/api/v1/health/ready`) and smoke tests before resuming traffic.

