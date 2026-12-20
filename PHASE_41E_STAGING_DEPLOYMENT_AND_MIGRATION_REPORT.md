# Phase 41E — Staging Deployment & Migration Report

## Staging Verification (Phase 41F.0)

- Render Staging URL: `https://hms-1ddd.onrender.com/`
- **Verified live commit:** `de9c12260d9f53a1747ec777515c12e8e7e9fbdb` (Phase 41E.2)
- `GET /api/v1/health`: `200 ok`
- `GET /api/v1/health/ready`: `200 ready`, `database: { connected: true, readyState: 1 }`

### Safe Operator Migration Execution Order (`careflow_hms_staging`)

> **Important:** Run step 2 and 3 **before** step 4 because the legacy full-unique `referenceId_1_entryType_1` index on `ledgerentries` will otherwise conflict with the new partial unique index. Do **not** pass `--sync` to `db:ensure-indexes`.

```powershell
# 1. Confirm Atlas backup snapshot exists for careflow_hms_staging before applying.

# 2. LedgerEntry partial unique index DRY-RUN (read-only)
node backend/src/scripts/migrateLedgerIndex41c.js --dry-run --allow-cloud

# 3. LedgerEntry partial unique index APPLY (only if nonAdjustmentDuplicateCount === 0)
node backend/src/scripts/migrateLedgerIndex41c.js --apply --allow-cloud

# 4. Create all remaining Phase 41E compound & partial unique indexes (non-destructive createIndexes)
npm run db:ensure-indexes

# 5. Orphan BrandingAsset audit (DRY-RUN only — do NOT pass --apply until reviewed)
node backend/src/scripts/cleanupOrphanBrandingAssets.js
```

**Rollback (LedgerEntry index only, if `multipleAdjustmentsPerPaymentCount === 0`):**
```powershell
node backend/src/scripts/migrateLedgerIndex41c.js --rollback --allow-cloud
```

### Local `hmsP7` Migration Preflight Summary

- `npm run db:ensure-indexes` (`backend/src/scripts/syncIndexes.js`) calls `model.createIndexes()` **only** (non-destructive; never drops existing indexes unless `--sync` is explicitly passed).
- `ledgerentries`: `referenceId_1_entryType_1` (partial unique) + `hospital_1_adjustmentReference_1` (partial unique) verified present.
- `testbookings`: `hospital_1_assignedLab_1_preferredDate_1_slotStart_1_slotNumber_1` (partial unique on `slotReserved: true`) verified present.
- `notifications`, `patients`, `prescriptions`: all Phase 41E compound indexes verified present.
- Room/bed consistency: `activeBedsInInactiveRooms: 0`.

## Pending Operator Cloud Migrations

Because cloud `autoIndex` is disabled in staging/production, the operator should run these controlled, non-destructive scripts with explicit staging credentials after deployment:

1. **New Phase 41E Compound Indexes (`CF-AUDIT-034`)**
   ```bash
   npm run db:ensure-indexes
   ```
   Creates the new compound indexes on `AuditLog`, `Payment`, `Expense`, `Notification`, `Patient`, and `Prescription`.

2. **Phase 41C/41D `LedgerEntry` Index Migration (if not yet applied on staging)**
   ```bash
   node backend/src/scripts/migrateLedgerIndex41c.js --apply --allow-cloud
   ```

3. **Orphaned `BrandingAsset` Dry-Run Audit (`CF-AUDIT-035`)**
   ```bash
   node backend/src/scripts/cleanupOrphanBrandingAssets.js
   ```
   Run without `--apply` first to inspect orphan count and byte size; pass `--apply` only after reviewing the output.

## Dependency Security Status (`CF-AUDIT-037`)

- `npm.cmd audit --omit=dev`: **0 vulnerabilities** across all 230 production dependencies.
- `npm.cmd audit`: **2 moderate dev-only advisories** (`minimatch@10.2.6` via `nodemon@3.1.14` in `backend/package.json` `devDependencies`). `nodemon` is never bundled or executed in production (`npm start`).

## External Integrations Preserved

- Resend email API (`notify.digiskyit.com`) — preserved.
- Razorpay Test Mode — preserved.
- Meta WhatsApp / Gmail OAuth — kept inactive as configured.
- Password-only routine patient login — preserved.

