# Phase 48 — User Acceptance Testing (UAT) Matrix

**Automated Synthetic Verification:** Isolated `hmsP7` replica set (`careflow_hms_phase7_test`) — **271/271 backend tests** (`30` suites) + **13/13 frontend tests**.  
**Clinical & Legal Boundary:** Automated verification proves software correctness on synthetic data; **manual hospital clinical acceptance** is still required before real patient care.

---

## 1. End-to-End Hospital Journey Acceptance Matrix

| # | Workflow | Automated Verification Status | Manual Clinical / Operator Acceptance Required |
|---|---|---|---|
| 1 | Hospital onboarding & Super Admin controls | Verified (`phase18`, `phase43d`–`43e`) | Client commercial sign-off |
| 2 | Staff & doctor creation, forced temp password reset | Verified (`hospital-admin-workflows.test.js`) | Client staff roster confirmation |
| 3 | Patient registration & duplicate prevention | Verified (`phase2`, `phase25`) | Front-desk UAT sign-off |
| 4 | Appointment booking, reschedule, cancellation | Verified (`phase2`, `phase40b`) | Clinic slot/fee confirmation |
| 5 | OPD consultation & vitals | Verified (`clinicalWorkflow.test.js`) | Doctor UAT sign-off |
| 6 | Prescription generation, draft/finalize/amend | Verified (`clinicalWorkflow.test.js`, `phase7`) | Doctor UAT sign-off |
| 7 | Laboratory & Radiology workflows + capacity | Verified (`phase20`, `phase41f2`, `migrateLabSlotIndex41d`) | Lab/Radiology HOD sign-off |
| 8 | IPD admission, bed allocation, nursing & discharge | Verified (`phase25`, `clinicalWorkflow`) | Nursing/Ward HOD sign-off |
| 9 | Pharmacy FEFO dispensing, expiry guard & returns | Verified (`phase7`, `phase41f1`) | Chief Pharmacist sign-off |
| 10 | Emergency & Casualty (non-blocking care) | Verified (`phase41f1`) | Casualty CMO sign-off |
| 11 | Operation Theatre scheduling & resource locks | Verified (`phase41f3`) | OT Coordinator sign-off |
| 12 | Blood Bank & Transfusion | Verified (`phase41f4`) | **Gated** (`BLOODBANK_ENFORCE_CLINICAL_GATE`) pending licensing |
| 13 | Billing, 9 payment modes, refunds & ledger | Verified (`phase41c`, `phase43`) | Accounts sign-off |
| 14 | Patient Portal (password login, OTP, QR, payments) | Verified (`phase40b`, `phase43`, Playwright) | Patient flow walkthrough |
| 15 | Reports, signed document links & notifications | Verified (`phase40b`, `phase42`) | Resend/WhatsApp template approval |
| 16 | HR, duty rosters, attendance, leave & inventory | Verified (`phase24`, `phase7`) | HR/Inventory sign-off |
| 17 | Insurance, TPA, pre-auth & claim settlements | Verified (`phase41f5`) | TPA desk sign-off |
| 18 | Backup, AES-256-GCM encryption & CSV/XLSX/PDF/JSON exports | Verified (`phase41f6`, `phase46`) | Offsite S3/R2 restore drill |
| 19 | SaaS subscriptions, installments, AMC & hosting | Verified (`phase43b`–`43e`) | Commercial contract sign-off |

---

## 2. Role-Based UI Coverage Summary
- **Verified in Playwright (Phases 43–48):** Public Landing & Pricing (`360px`–`1920px`), Super Admin (`Overview`, `Subscriptions & Billing`, `AMC & Hosting`, `Backup & DR`), Hospital Admin (`Dashboard`, `My Subscription`, `System Status`), Doctor Dashboard, Patient Portal (`390px` & `1440px`), and authenticated entry for `receptionist`, `accountant`, `lab_staff`, `pharmacist`, `nursing_staff` with `overflow: false`.
- **Remaining Deep-Modal Walkthroughs:** Full interactive form submissions for `ward_manager`, `inventory_manager`, and `hr_manager` UI screens should be exercised during live client UAT training sessions.

