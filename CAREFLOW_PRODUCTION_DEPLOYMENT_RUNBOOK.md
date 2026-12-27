# Careflow HMS — Production Deployment Runbook

## 1. Pre-Deployment Verification
1. Confirm `git status` is clean on `main` and CI/local regression passes (`209/209` backend, `13/13` frontend, `0` lint errors, `0` prod `npm audit` vulnerabilities).
2. Run `node scripts/check-prod-config.mjs --strict` in the target production environment shell (never print secrets).
3. Verify `careflow_hms_prod` exists on a dedicated MongoDB Atlas M10+ replica set with IP/VPC access restricted to the production application host(s).

## 2. Database Index Migration (Strict Order)
Because cloud `autoIndex` is disabled (`autoIndex: false`):
1. Run `.\staging-module-indexes.ps1` (adapted to `$prodUri` / `careflow_hms_prod` target) in `-Mode DryRun` first.
2. Apply indexes in `-Mode Apply` before routing live traffic.
3. Verify `0` missing or mismatched indexes across all 126 new-module indexes and core collections.

## 3. Application Deployment & Readiness Check
1. Build frontend: `npm ci && npm run build`.
2. Start backend with `NODE_ENV=production HMS_DEPLOY_ENV=production` and `node backend/src/server.js`.
3. Probe `/api/v1/health` (`200`) and `/api/v1/health/ready` (`200`, `database.connected: true`, `readyState: 1`).
4. Verify `GET /api/v1/backup/dr-status` (as `super_admin`) reports `indexesReady: true`, `encryptionConfigured: true`, and `persistentStorageConfigured: true` before enabling `BackupSchedule`.

## 4. Rollback Procedure
1. **Application Rollback:** Redeploy the previous verified Git commit on the hosting platform; verify `/api/v1/health/ready` returns `200`.
2. **Database Rollback (Controlled):** Pause application writes, take a pre-rollback snapshot, restore from the latest `restore_verified` encrypted `.cfbk` archive into a clean target or `careflow_hms_restorecheck_*` first, verify counts/indexes, and then cut over.

