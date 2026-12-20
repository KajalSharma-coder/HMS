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

## Phase 42 — External Go-Live Readiness (Externally Gated)
1. Complete Meta Business verification & Utility template approval, then test live WhatsApp delivery.
2. Complete Razorpay live merchant onboarding & live webhook verification when ready to exit Test Mode.
3. Upgrade Render to an always-on instance for uninterrupted background outbox & reminder workers.

