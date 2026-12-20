# Phase 41E — Original Audit Closure Report

All **8 original P3 findings** (`CF-AUDIT-031` through `CF-AUDIT-038`) from Phase 41A have been addressed, completing remediation across all **38 original audit findings** (6 P0 + 11 P1 + 13 P2 + 8 P3).

| ID | Summary | Resolution | Verification |
| :--- | :--- | :--- | :--- |
| `CF-AUDIT-031` | Patient Portal UX (bell badge, ID recovery, logout copy) | Unread badge count + `'home'` notification load, `identifier` prefill on ID recovery, password-based logout copy (EN/HI) in `PatientPortal.jsx` | Build, lint, 13/13 frontend tests |
| `CF-AUDIT-032` | Appointments Drawer UX | Added Rx `Remove` button, deduplicated body status buttons, guarded actions with `canEditAppointments`, loaded `/admissions/categories` dynamically in `AppointmentsPage.jsx` | Build, lint, 13/13 frontend tests |
| `CF-AUDIT-033` | Notification Management UI | Added `canManageNotifications` guards on `Retry`/`Resend` and `variablesInput` comma-safe state in `NotificationManagement.jsx` | Build, lint, 13/13 frontend tests |
| `CF-AUDIT-034` | Missing compound indexes & unbounded report queries | Added compound indexes on `AuditLog`, `Payment`, `Expense`, `Notification`, `Patient`, `Prescription`; bounded `operationsReports.js` and `appointments.js` queries | `phase41e.optimization.test.js` PASS (pending staging `npm run db:ensure-indexes`) |
| `CF-AUDIT-035` | Orphaned `BrandingAsset` documents | Added delete cleanup on hospital logo/banner & doctor photo replace/delete (`hospitals.js`, `doctors.js`) + `cleanupOrphanBrandingAssets.js` dry-run script | `phase41e.optimization.test.js` PASS |
| `CF-AUDIT-036` | Hardcoded `INR` / `₹` currency strings | Replaced hardcoded `'INR'` / `'₹'` with dynamic `currency` + `formatCurrency(...)` in `AdmissionDischargePage.jsx`, `AccountsPage.jsx`, `Phase4AdminPage.jsx` | Build, lint, 13/13 frontend tests |
| `CF-AUDIT-037` | Dev dependency advisories (`nodemon`/`minimatch`) | Verified `npm.cmd audit --omit=dev` has **0 vulnerabilities**; **partially resolved** (2 moderate dev-only advisories: `nodemon@3.1.14` → `minimatch@10.2.6`, no compatible non-breaking fix without forcing major bump; not shipped in production) | `npm.cmd audit --omit=dev` (0) / `npm.cmd audit` (2 mod dev-only) |
| `CF-AUDIT-038` | Frontend entry bundle size | Split `/src/i18n/` into `i18n-*.js` and separated `recharts`/`d3-` chunks in `vite.config.js`; `index-*.js` dropped **429.25 kB → 98.59 kB (-77.0%)** for caching (initial `index.html` preloaded JS total: **1,227.07 KiB raw / 334.74 KiB gzip**; all 32 JS chunks: **1,865.67 KiB raw / 484.28 KiB gzip**) | `npm.cmd run build` PASS |

## Explicitly Deferred to Phase 41F (Out of Scope)

Emergency/Casualty, Radiology/PACS, OT, Blood Bank, Insurance/TPA, and Tenant Backup/Bulk Export remain deferred by scope constraints.

## Remaining Non-Blocking Follow-ups

1. Run `npm run db:ensure-indexes` (non-destructive `createIndexes()` only; does NOT drop existing indexes unless `--sync` is passed) and `node backend/src/scripts/migrateLedgerIndex41c.js --apply --allow-cloud` on staging with operator credentials.
2. Optionally inspect orphaned branding assets on staging via `node backend/src/scripts/cleanupOrphanBrandingAssets.js` (dry-run by default).
3. Optional: Run authenticated Playwright visual checks + `@axe-core/playwright` scan against staging before commercial GA.

