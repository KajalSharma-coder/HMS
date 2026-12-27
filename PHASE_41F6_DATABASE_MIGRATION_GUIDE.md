# PHASE 41F.6 — Database Migration Guide (Backup & Export Module)

## 1. New Collections & Required Indexes
`backend/src/models/Backup.js` introduces 5 collections:
1. `backupjobs`: `backupId_1` (unique), `idempotencyKey_1` (unique partial `{ idempotencyKey: { $type: 'string', $gt: '' } }`), `environment_1`, `status_1`, `expiresAt_1`, `environment_1_status_1_createdAt_-1`
2. `backupschedules`: `scheduleKey_1` (unique)
3. `restoreverifications`: `verificationId_1` (unique), `backupJob_1`
4. `restorerequests`: `requestId_1` (unique)
5. `exportjobs`: `exportId_1` (unique), `downloadToken_1` (unique), `hospital_1`, `status_1`, `expiresAt_1`, `hospital_1_createdAt_-1`

## 2. Fail-Closed Runtime Write Guard
Because cloud `autoIndex` is disabled, `requireBackupIndexes` in `backend/src/routes/backup.js` verifies all 7 unique indexes before permitting any `POST`/`PUT`/`PATCH`/`DELETE` request on `/api/v1/backup/*`, returning HTTP `503` (`BACKUP_INDEXES_NOT_READY`) until indexes are applied.

## 3. Staging Index Rollout Commands
Run manually in an authorized PowerShell session where `$stagingUri` is set (never use `--sync`):
```powershell
.\staging-module-indexes.ps1 -Module backup -Mode DryRun
.\staging-module-indexes.ps1 -Module backup -Mode Apply
```
Verify exit code `0` and `0` missing/mismatched indexes before using `/api/v1/backup/*` on staging.

