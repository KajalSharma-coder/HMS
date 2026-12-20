# Phase 41E — Performance Optimization Report

## 1. Frontend Bundle Optimization (`CF-AUDIT-038`)

**Change:** Updated `frontend/vite.config.js` `rolldownOptions.output.manualChunks` to split `/src/i18n/` into its own chunk (`i18n`) and separate `recharts` (`vendor-charts`) from `d3-` (`vendor-d3`). All three `recharts` consumers (`AccountsCharts.jsx`, `OperationsPage.jsx`, `AnalyticsChart.jsx`) remain in lazy-loaded chunks.

### Before vs. After Production Build (`npm.cmd run build`)

| Chunk | Before | Before (gzip) | After | After (gzip) | Change |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `index-*.js` (entry) | `429.25 kB` | `92.58 kB` | **`98.59 kB`** | **`28.04 kB`** | **-77.0% raw / -69.7% gzip** |
| `i18n-*.js` | *(in entry)* | *(in entry)* | `344.46 kB` | `67.71 kB` | Split for long-term caching |
| `PatientPortal-*.js` | `111.45 kB` | `24.17 kB` | **`98.01 kB`** | **`20.82 kB`** | **-12.1% raw** |
| `vendor-charts-*.js` | `449.10 kB` | `127.19 kB` | `449.10 kB` | `127.19 kB` | Already lazy-loaded |
| `vendor-react-*.js` | `203.12 kB` | `63.62 kB` | `203.12 kB` | `63.62 kB` | Unchanged |
| `vendor-misc-*.js` | `96.10 kB` | `35.48 kB` | `96.10 kB` | `35.48 kB` | Unchanged |
| `index-*.css` | `100.52 kB` | `20.22 kB` | `101.43 kB` | `20.55 kB` | +0.91 kB (design tokens, print, reduced-motion) |
| `index.html` | `1.63 kB` | `0.68 kB` | `1.71 kB` | `0.69 kB` | Unchanged |

## 2. Backend Database Indexes & Query Bounds (`CF-AUDIT-034`)

Added missing compound indexes to prevent full collection scans on tenant-scoped list, dashboard, and report queries:
- `backend/src/models/AuditLog.js`: `{ hospital: 1, createdAt: -1 }`, `{ hospital: 1, action: 1, createdAt: -1 }`
- `backend/src/models/Payment.js`: `{ hospital: 1, status: 1, capturedAt: -1 }`, `{ hospital: 1, serviceType: 1, status: 1 }`
- `backend/src/models/Expense.js`: `{ hospital: 1, status: 1, createdAt: -1 }`
- `backend/src/models/Notification.js`: `{ hospital: 1, channel: 1, status: 1, createdAt: -1 }`, `{ hospital: 1, staffUser: 1, createdAt: -1 }`
- `backend/src/models/Patient.js`: `{ hospital: 1, email: 1 }`
- `backend/src/models/Operations.js` (`Prescription`): `{ hospital: 1, status: 1, createdAt: -1 }`, `{ hospital: 1, patient: 1, createdAt: -1 }`

Added explicit query bounds to prevent unbounded in-memory scans:
- `backend/src/routes/appointments.js`: `.limit(500).lean()` on patient search lookup.
- `backend/src/routes/operationsReports.js`: `.limit(500)` / `.limit(5000)` / `.limit(10000)` across `/analytics` and `/reports/financial` queries.

## 3. Storage Lifecycle Cleanup (`CF-AUDIT-035`)

- `backend/src/routes/hospitals.js`: Deletes replaced and removed hospital logo/banner `BrandingAsset` documents after persisting the update.
- `backend/src/routes/doctors.js`: Deletes replaced and removed doctor photo `BrandingAsset` documents after persisting the update.
- Added `backend/src/scripts/cleanupOrphanBrandingAssets.js` (dry-run by default; `--apply` deletes unreferenced assets).

## 4. Verification

- `backend/test/phase41e.optimization.test.js`: **2/2 passed** (`CF-AUDIT-034` and `CF-AUDIT-035`).
- `npm.cmd run build`: **0 errors** (4.78s).
- `npm.cmd run lint`: **0 errors, 52 warnings**.
