# Phase 48 — Role-Based User Manuals

> **Security Note:** Never share passwords, OTPs, or API secrets in training manuals, emails, or WhatsApp messages.

---

## 1. Super Admin (`super_admin`)
- **Overview & Hospitals:** View platform KPIs; create, suspend, or restore hospital tenants (`Hospitals`).
- **Administrators:** Provision scoped `hospital_admin` accounts and reset passwords (revokes active sessions).
- **Subscriptions & Billing:** Manage plans (`Plans & Assignment`), create GST quotations and convert accepted quotes to agreements (`Deals & Agreements`), manage `AMC & Hosting` contracts, and review invoices/refunds.
- **Backup & DR / Audit:** Trigger manual encrypted backups, monitor RPO/RTO, and review `Audit & Activity`.

## 2. Hospital Admin (`hospital_admin`)
- **Setup:** Configure hospital branding (`Settings`), departments, doctors (linked to staff users), staff roles, wards/beds, and test/service catalogs.
- **Integrations:** Configure hospital Razorpay Test/Live preferences (`Payment settings`), connect hospital WhatsApp Business (`Settings`), and check `System Status`.
- **My Subscription:** View active license, resource usage quotas, upcoming installments, and AMC/Hosting dues.

## 3. Doctor (`doctor`)
- **Default Workspace:** `Dashboard`, `My Patients`, `Appointments`, `Prescriptions`, `Laboratory Reports`, `Radiology Reports`, `Admission & Discharge`, `My Workspace`.
- **Consultation Flow:** Open checked-in patient → record clinical notes → draft/finalize prescription → order lab/radiology tests → request IPD admission when needed.
- **Conditional Access:** `Emergency & Casualty`, `Operation Theatre`, and `Blood Bank Requests` appear only when explicitly permitted.

## 4. Receptionist (`receptionist`)
- Register new patients (auto-generates unique Patient ID & QR code), verify existing patients, book/reschedule/cancel OPD appointments, and mark check-in.

## 5. Nurse (`nursing_staff`) & Ward Manager (`ward_manager`)
- Record patient vitals, manage inpatient bed assignments, record nursing care notes and medication administration, and coordinate discharge readiness.

## 6. Laboratory Staff (`lab_staff`) & Radiology Staff (`radiology`)
- **Laboratory:** Collect/reject samples, enter verified test results (maker-checker), and upload final PDF reports.
- **Radiology:** Schedule imaging requests, record study findings, upload reports, and deduct consumables.

## 7. Pharmacist (`pharmacist`) & Inventory Manager (`inventory_manager`)
- **Pharmacy:** Dispense against doctor prescriptions using FEFO batch selection (expired lots blocked automatically) and process quarantined returns.
- **Inventory:** Manage suppliers, purchase orders, goods receipts, and inter-department stock transfers.

## 8. Accountant (`accountant`)
- Generate OPD/IPD/diagnostic invoices, capture payments across all 9 payment modes, process approved refunds, and review ledger/reconciliation reports.

## 9. HR Manager (`hr_manager`)
- Manage staff onboarding, shifts, duty rosters, attendance check-in/out, leave approvals, and internal announcements.

## 10. Patient Portal (`patient`)
- Sign in via Patient ID or registered email + password (no OTP needed for routine login).
- Book appointments, view prescriptions, download lab/radiology reports, pay invoices online, and view digital QR card.

