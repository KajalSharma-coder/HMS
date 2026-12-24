# Phase 45 — Complete UI/UX Audit & Role-Wise Frontend Inventory

**Baseline Commit:** `4b1e622`  
**Scope:** Full frontend inventory (`frontend/src/`), visual/layout inspection across Public, Super Admin, Hospital Admin, Doctor, and Patient Portal workspaces, static code quality (`oxlint`), and accessibility review.

---

## 1. Role-Wise Frontend Route & Component Inventory

### 1.1 Public & Authentication Entry Points (`frontend/src/App.jsx`)
- **Public Landing & Commercial Marketing:** `LandingPage.jsx` (`LandingPage.css`) — Hero, clinical capabilities, interactive role showcase, dynamic public SaaS pricing cards (monthly/yearly), and self-service hospital onboarding trigger.
- **Self-Service Onboarding:** `PublicOnboardingModal.jsx` — Multi-step hospital registration, plan selection, GST breakdown, and Razorpay checkout/trial activation.
- **Staff / Doctor / Admin Login:** `LoginPage.jsx` (`LoginPage.css`) — Email/password login, hospital slug/code selection, forgot password & OTP reset flows, Google OAuth entry.
- **Patient Portal:** `PatientPortal.jsx` (`PatientPortal.css`) — Patient ID / email + password login, OTP registration/recovery, appointments, prescriptions, lab & radiology reports, invoices, Razorpay Test Mode checkout, and QR health card.
- **Legal & Support:** `PrivacyPolicyPage.jsx`, `TermsPage.jsx`.

### 1.2 Super Admin Workspace (`SUPER_ADMIN_NAV` in `App.jsx`)
1. `overview` — Platform Overview & KPIs (`AdminDashboard.jsx` / Super Admin view)
2. `hospitals` — Hospital Directory, Onboarding Approvals & Provisioning (`HospitalsPage.jsx`)
3. `admins` — Platform & Hospital Administrators (`AdminsPage.jsx`)
4. `saas-billing` — **DIGISKY Commercial Licensing** (`SaasBillingPage.jsx` + `SaasBillingPage.css`):
   - Tabs: `Hospital Subscriptions`, `Plans & Assignment`, `Deals & Agreements`, `AMC & Hosting`, `Onboarding`, `Invoices & Refunds`, `Lifecycle History`
   - Modals: Custom Quotation Builder, Convert to Agreement (Link/Create Hospital), Offline Payment Recording, Service Agreement (AMC/Hosting) Modal
5. `backup-dr` — **Backup & Disaster Recovery** (`BackupDrPage.jsx` + `BackupDrPage.css`)
6. `audit` — Platform Audit & Activity Logs (`AuditLogsPage.jsx`)
7. `settings` — Platform Settings & Razorpay/Storage/WhatsApp Configuration (`SettingsPage.jsx`)

### 1.3 Hospital Admin Workspace (`HOSPITAL_NAV` in `App.jsx`)
- **Clinical & Departmental Modules (Lazy-loaded):**
  - `dashboard` — Hospital Overview (`AdminDashboard.jsx`)
  - `patients` — Patient Registry (`PatientsPage.jsx`)
  - `appointments` — OPD Appointments & Queue (`AppointmentsPage.jsx`)
  - `doctors` — Doctor Management & Linked Credentials (`DoctorsPage.jsx`)
  - `laboratory` — Laboratory & Capacity Management (`LaboratoryPage.jsx`)
  - `radiology` — Radiology & Imaging (`RadiologyPage.jsx`)
  - `emergency` — Emergency & Casualty (`EmergencyPage.jsx`)
  - `ot` — Operation Theatre & Surgical Scheduling (`OperationTheatrePage.jsx`)
  - `blood-bank` — Blood Bank & Transfusion (`BloodBankPage.jsx`)
  - `insurance` — Insurance, TPA & Claims (`InsurancePage.jsx`)
  - `exports` — Data Exports (`DataExportsPage.jsx`)
  - `ipd` — Admission, Beds & Discharge (`IpdPage.jsx`)
  - `nursing` — Nursing & Inpatient Care (`NursingPage.jsx`)
  - `hr` — HR, Attendance & Duty Roster (`HrPage.jsx`)
  - `my-workspace` — Personal Staff Workspace (`MyWorkspacePage.jsx`)
  - `pharmacy` — Pharmacy & Dispensing (`PharmacyPage.jsx`)
  - `inventory` — Inventory & Consumables (`InventoryPage.jsx`)
  - `accounts` — Billing, Invoices, Payments, Refunds & Ledger (`AccountsPage.jsx`)
  - `subscription` — **My Subscription** (`HospitalSubscriptionPage.jsx` + `SaasBillingPage.css`)
  - `settings` — Hospital Settings, Branding, WhatsApp Business & Razorpay (`SettingsPage.jsx`)

### 1.4 Doctor Workspace (Role-Filtered `HOSPITAL_NAV`)
- **Default Doctor Workspace:** Dashboard, My Patients, Appointments, Prescriptions, Laboratory Reports, Radiology Reports, Admission & Discharge, My Workspace.
- **Conditional Clinical Access (permission-gated):** Emergency & Casualty, Operation Theatre, Blood Bank Requests.
- **Excluded Administrative Workspaces:** Insurance & TPA management, Pharmacy management, Inventory management, Nursing management, Financial/Admin controls.

### 1.5 Shared Components & Utilities (`frontend/src/components/common/`, `frontend/src/i18n/`)
- `Sidebar.jsx`, `Topbar.jsx`, `Modal.jsx`, `Toast.jsx`, `ErrorBoundary.jsx`, `ConfirmDialog.jsx`, `EmptyState.jsx`, `LoadingSpinner.jsx`, `ThemeToggle.jsx`, `LanguageSwitcher.jsx`
- `frontend/src/i18n/messages.js` (English + Hindi Devanagari translations)

---

## 2. Visual & Code-Level Defects Identified and Resolved

| ID | Area | Finding | Resolution |
|---|---|---|---|
| **P45-UI-01** | Super Admin → `AMC & Hosting` (`1440px`) | 10-column `.saas-table` overflowed horizontally inside `.saas-card`, clipping the `ACTIONS` column (`View`, `Record Payment`, `Actions ▾`) on the right (`p45-before-super-amc.png`). | Combined `Frequency` and `Validity` into `Frequency & Validity` (9 columns), tightened `.saas-table th/td` padding (`9px 10px` / `10px`, `12.5px` body text) in `SaasBillingPage.css` & `SaasBillingPage.jsx`. Verified in `p45-after-super-amc.png`: full `ACTIONS` column visible with zero clipping. |
| **P45-UI-02** | `SaasBillingPage.css` | `.saas-badge` stretched across the entire cell width when placed inside flex `<td>` containers. | Added `width: fit-content; align-self: flex-start;` to `.saas-badge`. Verified compact pill rendering in `p45-after-super-amc.png`. |
| **P45-CODE-01** | `frontend/src/i18n/messages.js` | 25 duplicate object keys caused `eslint(no-dupe-keys)` warnings and inflated the `i18n` bundle. | Removed all 25 duplicate keys while preserving canonical English and Hindi strings. |
| **P45-CODE-02** | `OperationTheatrePage.jsx` | Unused `THEATRE_STATUSES` constant triggered `eslint(no-unused-vars)`. | Removed dead constant. |
| **P45-CODE-03** | `SaasBillingPage.jsx` | 4 `react(purity)` warnings from `Date.now()` / date helper calls directly in `useState(...)` initializers for `quotationForm` and `serviceAgrForm`. | Converted to lazy state initializers `useState(() => ({ ... }))`. |

---

## 3. Accessibility & Interaction Baseline
- **Focus Indicators:** Global `:focus-visible` ring preserved in `frontend/src/index.css`.
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` rule preserved in `frontend/src/index.css`.
- **Print Support:** `@media print` rules preserved for clinical/billing PDFs and receipts.
- **Zero Console / Page Errors:** Verified `errors: []` across all Playwright desktop and mobile sessions.

