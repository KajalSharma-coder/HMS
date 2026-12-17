# Careflow HMS — Comprehensive Staging Demo Data Population & Verification Report

**Execution date:** 2026-12-17  
**Target environment:** Render Staging (`https://hms-1ddd.onrender.com/`)  
**Verified database:** `careflow_hms_staging`  
**Demo batch identifier:** `demo-batch-1797506054637`  
**Reusable utility:** [populateStagingDemo.js](file:///c:/Users/amitk/Downloads/hms/backend/src/scripts/populateStagingDemo.js)

---

## 1. Verified Target Hospital & Preserved Accounts

- **Hospital Name:** `Careflow Demo Hospital`
- **Hospital Code:** `CAREFLOW-DEMO`
- **Hospital ObjectId:** `6b1e8eaa92076e6a27d8dbfb`
- **Public Slug:** `e_iwARA86ISr2eX4ab4_gWn7`
- **Administrator Email:** `admin@careflow.demo` (preserved untouched)
- **Preserved Existing Staging Patients:** `HMS-2026-000001` (`Kajal Sharma`), `HMS-2026-000002` (`Deep`) — untouched.
- **Other Tenants / Databases:** `careflow_hms_dev`, `careflow_hms_demo`, `careflow_hms_prod`, and `CITY-GENERAL` (`HMS-2026-000009`) were not modified.

---

## 2. Newly Created Dedicated Patient Portal Demo Account

- **Patient Display Name:** `Careflow Demo Patient`
- **Auto-Generated Patient ID:** `HMS-2026-001803`
- **Registered Synthetic Email:** `careflow.demo.patient.054637@careflow-demo.example` (`emailVerified: true`)
- **Direct Patient Portal URL:** `https://hms-1ddd.onrender.com/portal/e_iwARA86ISr2eX4ab4_gWn7`
- **Populated Patient History:**
  - `12` appointments (`8` completed, `2` upcoming, `1` rescheduled, `1` cancelled)
  - `5` completed consultations (including accident & surgery conditional clinical fields, diagnoses, treatment notes, and follow-up instructions)
  - `5` completed laboratory bookings with verified results & published downloadable reports
  - `3` active prescriptions with dispensing records
  - `1` completed admission & discharge (`DischargeRequest` `status: 'completed'`)
  - `6` payment transactions (`5` captured with invoices/receipts, `1` pending/outstanding bill)
  - `5` suppressed in-app notifications (`isTest: true`, `provider: 'mock'`)

### Secure Credential Setup Procedure (No Passwords Stored in Git)
1. **Patient Portal Password Setup / Reset:**
   - Open `https://hms-1ddd.onrender.com/portal/e_iwARA86ISr2eX4ab4_gWn7`.
   - Click **Forgot / Set Password?** and enter `HMS-2026-001803` (or update the email to an authorized test mailbox via Hospital Admin `Patients -> Edit` first if you want to receive the 6-digit OTP via Gmail API).
   - Once set, sign in routinely using `HMS-2026-001803` + password (no OTP required for routine login).
2. **Synthetic Staff Accounts (`@careflow-demo.example`):**
   - Log in as `admin@careflow.demo` -> **Doctors & Staff -> Staff** -> click **Reset password** on any synthetic employee to issue a temporary 10+ character password, then sign in as that employee and set a new password.

---

## 3. Actual Module-Wise Record Counts (`CAREFLOW-DEMO`)

| Module | Target | Persisted Count in Staging | Notes |
|---|---:|---:|---|
| Departments | 10 | **12** | 10 existing + `Emergency`, `General Surgery` |
| Doctors | 20 | **20** | 1 existing + 19 synthetic with PNG profile photos |
| Employees (Users) | 60 | **62** | 2 existing + 60 synthetic across all roles |
| Patients | 200 | **202** | 2 existing + 199 synthetic + `HMS-2026-001803` |
| Appointments | 350 | **351** | Distributed over -170d to +24d (incl. 24 today) |
| Consultations (Finalized) | 200 | **200** | Diagnoses, vitals, `visitType`, conditional fields |
| Laboratory Test Types | 40 | **40** | 17 existing + 23 synthetic across all categories |
| Laboratory Bookings | 150 | **156** | All statuses + published reports & sample IDs |
| Wards (Rooms) | 8 | **8** | General, Semi-Private, Private, ICU, ER, Surgical, Maternity |
| Hospital Beds | 80 | **80** | 10 occupied by active admissions, 70 available |
| Admissions | 50 | **50** | 35 discharged, 10 admitted, 5 requested/approved |
| Completed Discharges | 35 | **35** | Completed `DischargeRequest` + billing summaries |
| Nursing Records | 150 | **156** | 30 vitals, 30 notes, 30 orders, 30 MAR, 30 tasks, 6 handovers |
| Medicines | 100 | **100** | Normal, low-stock, out-of-stock, near-expiry, expired |
| Prescriptions | 120 | **120** | Linked to consultations + 90 `DispensingEvent`s |
| Suppliers | 15 | **15** | Active demo suppliers |
| Purchase Orders | 40 | **40** | Includes 30 `received` / `partially_received` |
| Stock Requests | 50 | **50** | `requested`, `approved`, `ordered`, `received` |
| Payment Transactions | 300 | **901** | All 9 payment modes (`cash`..`other`), `Invoices=784`, `LedgerEntries=821` |
| Expenses | 50 | **50** | `approved`, `requested`, `rejected` + expense ledger entries |
| Duty Assignments | 150 | **150** | Non-overlapping shifts across Morning/Evening/Night |
| Attendance Records | 500 | **500** | `present`, `late`, `absent` |
| Employee Tasks | 100 | **100** | `pending`, `in_progress`, `completed` |
| Announcements | 15 | **15** | In-app only (`email: false`, `whatsapp: false`) |
| Leave Applications | 25 | **25** | `pending`, `approved`, `rejected` |

---

## 4. Database Integrity & Financial Reconciliation

- **Bed Occupancy Consistency:** `occupiedBedIdsInAdmitted === 10` matches `bedsMarkedOccupied === 10` (zero simultaneous double occupancy).
- **Inventory Safety:** `negativeStockBatches === 0` (expired batches excluded from dispensing).
- **Tenant Isolation:** All generated records scoped strictly to `hospital: 6b1e8eaa92076e6a27d8dbfb`.
- **External Notifications:** Zero external emails, SMS, WhatsApp messages, or Web Push notifications sent during population.
- **Idempotency:** Re-running `node backend/src/scripts/populateStagingDemo.js --execute` detected the active manifest and skipped duplicate creation.

---

## 5. Browser, Automated Test, Lint & Build Verification

- **Live Render Staging Portal (`https://hms-1ddd.onrender.com/portal/e_iwARA86ISr2eX4ab4_gWn7`):** Verified live HTTP 200 hospital branding (`Careflow Demo Hospital`, logo URL), `20` doctors, and public lab test catalog (`verify-staging-populated.mjs`).
- **Populated Staging Dashboards & `HMS-2026-001803` Portal (Playwright):** Verified Hospital Admin dashboard, all 10 operational modules, `Previous History` drawer with human-readable labels, and `Careflow Demo Patient` (`HMS-2026-001803`) `My Care` (`APT-*` and `LAB-*` visible) with **0 uncaught page errors**.
- **Backend Automated Suite (`run-backend-tests.mjs`):** **152 / 152 passing** across **19 suites** (`0` failed, `0` skipped).
- **Frontend Automated Suite (`npm.cmd test --workspace=frontend`):** **13 / 13 passing** (`0` failed, `0` skipped).
- **Lint (`oxlint`):** **0 errors**, **47 warnings**.
- **Production Build (`vite build`):** **Succeeded**.

---

## 6. Dry-Run & Safe Targeted Rollback Instructions

```powershell
# Preview planned additions without writing
node backend/src/scripts/populateStagingDemo.js --dry-run

# Verify current staging counts and integrity
node backend/src/scripts/populateStagingDemo.js --verify

# Safely roll back ONLY records created by this demo batch
node backend/src/scripts/populateStagingDemo.js --rollback --batch=demo-batch-1797506054637
```

