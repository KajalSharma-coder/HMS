# Phase 41E — Staging Deployment & Migration Report

## Staging Baseline Before Phase 41E Push

- Render Staging URL: `https://hms-1ddd.onrender.com/`
- Previous verified live commit: `994cbe06347268df5391646c6c17b76b527d7e32` (Phase 41D)
- Health check: `GET /api/v1/health` -> `200 ok`
- Readiness check: `GET /api/v1/health/ready` -> `200 ready` (`database: { connected: true, readyState: 1 }`)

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
