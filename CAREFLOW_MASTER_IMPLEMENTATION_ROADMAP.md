# Careflow HMS — Master Implementation Roadmap

This roadmap sequences the verified fixes from **Phase 41A** into concrete, testable phases.

---

## Phase 41B — Critical Security & Data Integrity Hardening (P0) — **COMPLETED**
1. [x] Fix Doctor lab-booking search `$or` overwrite IDOR (`backend/src/routes/tests.js:37-40, 109`).
2. [x] Disable legacy `POST /api/v1/public/hospitals/:slug/patients` (`publicPortal.js:406-419`).
3. [x] Harden CSRF check in `app.js:122-135` to reject cookie-authenticated mutations missing valid `Origin`/`Referer`.
4. [x] Validate `(hospital, patient, active status)` ownership on `POST /dispensings` `admissionId` (`prescriptions.js`).
5. [x] Add `issuer: 'careflow-hms'` & `algorithms: ['HS256']` verification to `middleware/auth.js:25` and `authVersion` revocation to `Patient` + `middleware/patientPortal.js`.
6. [x] Add global recursive `$`/prototype-key sanitizer in `app.js` + explicit `.create()` allowlists in `accounts.js`, `patients.js`, `tests.js`, `operations.js`, `generalInventory.js`.

## Phase 41C — Broken Essential Workflow & Crash Repairs (P1) — **COMPLETED**
1. **Frontend Runtime Crash Fixes:**
   - [x] `DirectoryPage.jsx`: Fix `row.id || row._id` across all staff CRUD actions.
   - [x] `AccountsPage.jsx`: Add `setTo` in `useState`, date-range validation, and `Reset filters`.
   - [x] `PatientPortal.jsx`: Replace `selectService('appointment')` with `openService('doctors')` and add `'payments'` branch in `openService()`.
   - [x] `InpatientCareWorkspace.jsx`: Read `care?.marTasks || []`, add Super Admin hospital selector, and route Doctor inpatient rounds to `Admission & Discharge` (preserving intentional `Nursing` restriction).
   - [x] `PreviousHistoryPanel.jsx`: Fix `onNavigate(item.targetNav, item.targetTab || '', { search: item.recordId })`.
   - [x] `HrOperationsPage.jsx` & `RoleDashboards.jsx`: Align `'leaves'` and `'roster'` tab IDs and add Super Admin hospital selector.
2. **Backend Financial, Inventory & Discharge Fixes:**
   - [x] `LedgerEntry.js`: Scope `{ referenceId: 1, entryType: 1 }` partial unique index to non-adjustment entries so multiple `'adjustment'` entries per payment succeed.
   - [x] `accounts.js`: Fix `/summary` `ledgerFilter`.
   - [x] `operations.js`: Upsert/increment `StockBatch` on transfer/PO receive to prevent `E11000`.
   - [x] `dashboard.js`: Fix `StockBatch.availableQuantity` and `DispensingEvent` queries.
   - [x] `discharges.js`: Enforce `Hospital.settings.requireBillingClearance` and `allowBillingOverride` on `PATCH /:id/complete`.

## Phase 41D — Reliability, Timezone, Indexes & UI Polish (P2) — **COMPLETED**
1. [x] Sync `Bed.isActive` when deactivating a `Room` (`admissions.js`, `Bed.js`, `dashboard.js`); scope `TestBooking` slot reservation by `assignedLab` + configurable `labSlotCapacity`.
2. [x] Fix UTC hardcoded timezone in `hr.js` `shiftWindow` via centralized `backend/src/utils/timezone.js`.
3. [x] Pass `invoiceNumber` in `payments.js` WhatsApp events (`payment_success`, `refund_completed`).
4. [x] Lock `jobTitle` from `/hr/me/profile`, block post-finalization vitals overwrites, snapshot `previousItems` in `Prescription.amendments`, add `AttendanceRecord` partial unique index, fix `operationsReports` `effectivePermissions`, and remove 4 shadowed `/inventory-items*` routes.
5. [x] Wrap `POST /refunds` in transaction locking parent `Payment`; exclude `OFFLINE-*` from Razorpay gateway reconciliation.
6. [x] Hide hospital-only Save/Publish on `CustomizationPage` for Super Admin, wire real pagination in `HospitalsPage`, and add `scripts/test-backend.mjs` runner for `hmsP7`.

## Phase 41E & 41F.0 — Audit Closure, Optimization & Staging Migration — **COMPLETED**
- [x] Resolved `CF-AUDIT-031`–`038` (`CF-AUDIT-037` dev-only `nodemon`/`minimatch` partially resolved; 0 prod vulnerabilities).
- [x] Complete 40-file backend suite green (**173/173**, exit code `0`); frontend **13/13** pass.
- [x] Staging `careflow_hms_staging` backup/restore verified; `migrateLabSlotIndex41d`, `migrateLedgerIndex41c`, and `db:ensure-indexes` applied.
- [x] Upgraded `/operations/reports/financial` to unbounded MongoDB `$group` aggregations.

## Phase 41F.1 — Emergency & Casualty Management — **COMPLETED**
- [x] Implemented `EmergencyCase` model, `/api/v1/emergency` router, 9 `emergency:*` permissions, lazy-loaded `EmergencyPage` workspace, and `phase41f1.emergency.test.js`.
- [x] Added read-only `GET /api/v1/emergency/cases/:id/billing-summary` aggregating canonical `Payment`/`TestBooking` totals without a duplicate ledger.
- [x] Operator created & verified `emergencycases` indexes on `careflow_hms_staging` (12 total including `_id_`, 0 missing/mismatched).

## Phase 41F.2 — Radiology & Imaging — **IMPLEMENTED BUT NOT FULLY VERIFIED**
- [x] Implemented `RadiologyService`, `RadiologyEquipment`, `RadiologyRequest`, `RadiologyImageAsset` (`backend/src/models/Radiology.js`), `/api/v1/radiology` router, 11 `radiology:*` permissions, lazy-loaded `RadiologyPage`, and `phase41f2.radiology.test.js`.
- [x] Connected to & replaced `EmergencyCase.radiologyIntegrationStub` when emergency radiology requests are created.
- [x] Verified transaction-safe concurrent scheduling (`[200, 409]`), magic-byte DICOM/PNG/JPEG/PDF upload validation, cross-hospital stream block (`404`), versioned reporting/amendments, critical finding mark/ack, and Patient Portal released-only visibility.
- [ ] Operator: run targeted `radiology*` `createIndexes()` command on `careflow_hms_staging` (see `PHASE_41F2_DATABASE_MIGRATION_GUIDE.md`).
- [ ] External: live PACS / DICOMweb interoperability & persistent object storage adapter for production.

## Phase 42 — External Go-Live Readiness (Externally Gated)
1. Complete Meta Business verification & Utility template approval, then test live WhatsApp delivery.
2. Complete Razorpay live merchant onboarding & live webhook verification when ready to exit Test Mode.
3. Upgrade Render to an always-on instance for uninterrupted background outbox & reminder workers.

