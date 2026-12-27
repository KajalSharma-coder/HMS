# PHASE 41F.6 — Backup Security & Permission Guide

## 1. Role Separation (`super_admin` vs `hospital_admin`)
Because `hospital_admin` carries `['*']` in `ROLE_PERMISSIONS`, platform-only backup and DR routes **must not** rely solely on `requirePermission(...)`. All platform backup, DR status, retention delete, and restore request endpoints in `backend/src/routes/backup.js` enforce `requireRoles('super_admin')`:
- `GET /api/v1/backup/dr-status` — `super_admin` only (`403` for `hospital_admin`)
- `GET /api/v1/backup/jobs` — `super_admin` only (`403` for `hospital_admin`)
- `POST /api/v1/backup/jobs` — `super_admin` only (`403` for `hospital_admin`)
- `DELETE /api/v1/backup/jobs/:id` — `super_admin` only (`403` for `hospital_admin`)
- `GET /api/v1/backup/restore-requests` — `super_admin` only (`403` for `hospital_admin`)
- `POST /api/v1/backup/restore-requests` — `super_admin` only (`403` for `hospital_admin`)

## 2. Hospital-Scoped Export Permissions
Added 14 granular permissions in `backend/src/config/constants.js` and `frontend/src/config/permissionMatrix.js`:
- `backup:view`, `backup:create`, `backup:verify`, `backup:download`, `backup:schedule`, `backup:retention`, `backup:manage`
- `restore:request`, `restore:approve`, `restore:verify`
- `export:create`, `export:view`, `export:download`, `export:manage`

Export endpoints enforce `resolveHospital(req, ...)` and filter strictly by `{ hospital: scope.hospitalId }`:
- Cross-hospital export download returns `404`.
- Arbitrary dataset names outside `EXPORT_DATASETS` return `400`.
- `passwordHash`, JWT tokens, OTP hashes, and provider secrets are excluded from every dataset projection (`DATASET_SPECS`).
- All CSV values pass through `sanitizeSpreadsheetCell()` to prefix leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`.

## 3. Fail-Closed Index & Retention Guards
- `requireBackupIndexes` returns `503 BACKUP_INDEXES_NOT_READY` on any write if any of the 7 required unique indexes (`backupId_1`, `idempotencyKey_1`, `scheduleKey_1`, `verificationId_1`, `requestId_1`, `exportId_1`, `downloadToken_1`) is missing.
- `DELETE /api/v1/backup/jobs/:id` returns `409` if `protected: true`, `legalHold: true`, or if deleting the job would remove the last `integrity_verified` / `restore_verified` backup for that environment.
- Restore requests enter `pending_approval`; no one-click production overwrite endpoint exists.

