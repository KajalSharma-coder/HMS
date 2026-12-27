# Phase 41A — Complete Careflow HMS System Audit

**Audit Date:** December 19, 2026  
**Baseline Commit:** `dea9b42` (`origin/main`)  
**Staging URL:** `https://hms-1ddd.onrender.com/`  

---

## 1. Executive Summary & Repository Inventory

| Dimension | Verified Count / Status |
|---|---|
| **Backend Mongoose Model Files** | `39` files in `backend/src/models/*.js` exporting `56` Mongoose models |
| **Backend Route Modules** | `23` mounted route modules in `backend/src/routes/*.js` + `6` direct routes in `app.js` (~`300+` endpoints) |
| **Backend Services** | `15` service modules in `backend/src/services/*.js` |
| **Frontend Components & Pages** | `36` JSX files under `frontend/src/components/` (`8` public/login/portal routes, `5` Super Admin nav sections, `13` Hospital nav sections with sub-tabs) |
| **User Roles** | `11` built-in roles (`super_admin`, `hospital_admin`, `doctor`, `nursing_staff`, `receptionist`, `lab_staff`, `ward_manager`, `pharmacist`, `inventory_manager`, `accountant`, `hr_manager`) + custom hospital roles |
| **Backend Automated Tests (Run Locally)** | `31 passed, 0 failed` across 9 unit/API suites (`phase40b`, `phase40a`, `whatsapp.automation`, `phase37f`, `payments.unit`, `phase5.hardening`, `phase8a.unit`, `testTarget.unit`, `phase38b.publicSeo`) |
| **Full Backend Regression Suite (`npm test --workspace=backend`)** | **Blocked locally** — `guard.js` requires dedicated Atlas replica-set `HMS_TEST_MONGODB_URI` credentials not set in local `.env` |
| **Frontend Unit Tests (`npm test --workspace=frontend`)** | `13 passed, 0 failed` |
| **Lint (`npm run lint`)** | `0` errors (`51` warnings across 90 files) |
| **Production Build (`npm run build`)** | Succeeded (`vite build`, `dist/` generated) |
| **Dependency Audit (`npm audit --omit=dev`)** | `0` production vulnerabilities (`2` moderate dev-only advisories in `minimatch` via `nodemon`) |
| **Playwright 6-Viewport Public/Login Matrix** | `48 / 48` viewport-route checks passed (`0` horizontal overflow, `0` page errors) |
| **Live Render Staging Checks** | `/`, `/privacy-policy`, `/api/v1/health`, `/api/v1/health/ready` all returned `HTTP 200` |

---

## 2. End-to-End Hospital Workflow Findings

### 2.1 OPD Workflow
- **Flow:** Patient Registration → Appointment → Check-in → Token Queue → Consultation → Diagnosis → Prescription → Lab Tests → Billing → Payment → Follow-up.
- **Confirmed Gaps:**
  - `AppointmentsPage.jsx:816-844, 870-879` renders duplicate `Cancel` / `No show` / `Complete` buttons without `appointments:edit` permission checks.
  - `AppointmentsPage.jsx:755-760` hardcodes admission ward categories (`semi_private` mismatch) instead of fetching `/admissions/categories`.
  - `appointments.js:235-260` (`PATCH /:id/vitals`) does not block post-finalization vitals overwrites when `clinicalStatus === 'finalized'`.
  - `appointments.js:512-522` (`POST /:id/recommend-admission`) passes `requestedBy: 'staff'` (dropped by `Admission` schema) and omits `estimatedChargesPaise` / `requiresDoctorApproval`.
  - `appointments.js:42-45` variable-duration slot overlap is checked in JS only; DB unique index (`Appointment.js:74`) only prevents identical `slotStart`.

### 2.2 IPD & Nursing Workflow
- **Flow:** Admission Request → Bed Allocation → Admission → Doctor Assignment → Nursing Care → Treatment → Medication → Discharge Approval → Final Bill → Discharge Documents.
- **Confirmed Gaps:**
  - `InpatientCareWorkspace.jsx:293, 350` reads `care.mar` instead of `care.marTasks` (`inpatient.js:121`), making Medication Tasks KPI & alerts always `0`.
  - `App.jsx:422` removes `'Nursing'` from `navItems` for `doctor`, causing `RoleDashboards.jsx:186, 191` (`Inpatient Rounds`) to snap back to Dashboard.
  - `discharges.js:31` (`PATCH /:id/complete`) ignores `Hospital.settings.requireBillingClearance` and `allowBillingOverride`.
  - `admissions.js:23` (`PATCH /rooms/:id/toggle-status`) deactivates a room without marking its `Bed` records inactive, leaving them counted as `available` in `dashboard.js:98`.
  - `inpatient.js:358` builds MAR `scheduledFor` in UTC (`.000Z`) ignoring `hospital.settings.timezone`.

### 2.3 Laboratory Workflow
- **Flow:** Test Request → Booking → Payment → Sample Collection → Processing → Result Entry → Verification → Report Release → Patient Notification.
- **Confirmed Gaps:**
  - **P0 IDOR (`tests.js:37-40, 109`):** `GET /api/v1/tests/bookings?search=...` for `doctor` overwrites `filter.$or`, stripping the doctor's patient/referral restriction.
  - `tests.js:36` scopes `lab_staff` using free-text `req.user.jobTitle`, while `hr.js:84-98` lets staff self-edit `jobTitle`.
  - `TestBooking.js:36` unique index `{ hospital, preferredDate, slotStart }` restricts an entire hospital to 1 lab booking per 30-min slot regardless of `laboratorySection`.

### 2.4 Pharmacy & Inventory Workflow
- **Flow:** Prescription → Pharmacist Review → FEFO Stock Allocation → Dispensing → Inventory Deduction → Billing → Payment → Return.
- **Confirmed Gaps:**
  - `dashboard.js:111-118, 162-165, 192` queries non-existent `StockBatch.quantity` (instead of `availableQuantity`), `Prescription.items.dispensedQuantity`, and legacy `Dispensing`.
  - `operations.js:39, 43` throws `E11000` when receiving a transfer or PO batch into a warehouse that already holds the same `batchNumber`.
  - `prescriptions.js:292` accepts `admissionId` without verifying hospital/patient ownership, risking cross-patient discharge pharmacy billing corruption.
  - `app.js:225-226` mounts `generalInventory.js` before `operations.js`, shadowing 4 routes in `operations.js:28-31`.

### 2.5 HR & Employee Workflow
- **Flow:** Employee Creation → Department Assignment → Duty Scheduling → Attendance → Leave → Tasks → Announcements.
- **Confirmed Gaps:**
  - **P1 Runtime Crash (`DirectoryPage.jsx:317, 344, 354, 371, 386`):** `auth.js:44` returns `id` (not `_id`), causing all Staff Directory edit/toggle/reset/activity calls to hit `/users/undefined/...`.
  - `hr.js:35-40, 113` compares UTC-parsed shift windows against `Date.now()`, causing false `late` check-ins in non-UTC timezones (e.g., IST).
  - `HrOperationsPage.jsx:13` reads non-existent `activeHospitalId` from `AuthContext`, breaking Super Admin hospital scoping.
  - `RoleDashboards.jsx:780-803` passes `{ tab: 'leave' }` and `{ tab: 'roster' }`, mismatched with `HrOperationsPage.jsx:18, 756`.

### 2.6 Accounts & Billing Workflow
- **Confirmed Gaps:**
  - **P1 Runtime Crash (`AccountsPage.jsx:38, 188`):** `setTo` is omitted from `useState`, throwing `ReferenceError: setTo is not defined` on "To" date change.
  - `LedgerEntry.js:10` unique index `{ referenceId: 1, entryType: 1 }` blocks creating more than one adjustment per payment (`accounts.js:351`).
  - `accounts.js:271` passes `capturedAt` filter to `LedgerEntry.aggregate` (which has `createdAt`), returning `0` on date-filtered `/summary`.
  - `accounts.js:364-378` runs Razorpay gateway reconciliation against `OFFLINE-*` payments, generating false discrepancies.

### 2.7 Patient Portal & Public Website
- **Confirmed Gaps:**
  - **P1 Runtime Crash (`PatientPortal.jsx:1865`):** Empty revisit CTA calls undefined `selectService('appointment')`.
  - **P0 Auth Bypass (`publicPortal.js:406-419`):** Legacy `POST /hospitals/:slug/patients` creates a patient and issues a portal JWT without OTP verification.
  - `PatientPortal.jsx:1051-1086` lacks `'payments'` branch in `openService()`, routing payment history clicks to `'revisit'`.

### 2.8 Missing Optional / Specialized Hospital Modules
- **Emergency / Casualty Triage** (only `isEmergency` / `visitType: 'emergency'` flags exist; no ESI triage, casualty bay tracking, or MLC register).
- **Radiology / PACS / DICOM** (only PDF report upload under `Imaging Tests`).
- **Insurance / TPA / Cashless Claims** (only `'health_insurance'` payment mode enum).
- **Blood Bank** (only `Patient.bloodGroup` field).
- **Operation Theatre (OT) Management** (only free-text `procedures` and `surgery` visit type).
- **Tenant Data Backup & Bulk CSV Exports** (only financial & audit CSV exports exist despite `*:export` permissions in `constants.js:20`).

---

## 3. Issue Summary by Severity
- **P0 (Critical Security / Data Integrity):** `6` issues (`CF-AUDIT-001` to `CF-AUDIT-006`)
- **P1 (Broken Essential Workflows / Runtime Crashes):** `11` issues (`CF-AUDIT-007` to `CF-AUDIT-017`)
- **P2 (Incomplete Functionality / Reliability / Consistency):** `13` issues (`CF-AUDIT-018` to `CF-AUDIT-030`)
- **P3 (UI/UX, Validation & Optimization):** `8` issues (`CF-AUDIT-031` to `CF-AUDIT-038`)
- **Total Identified Issues:** `38` (documented in detail in `CAREFLOW_BUG_AND_GAP_REGISTER.md`).

