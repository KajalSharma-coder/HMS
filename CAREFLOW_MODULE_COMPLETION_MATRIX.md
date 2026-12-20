# Careflow HMS — Module Completion Matrix

**Classifications Used:**
- `COMPLETE AND VERIFIED`
- `IMPLEMENTED BUT NOT FULLY VERIFIED`
- `PARTIALLY IMPLEMENTED`
- `BROKEN`
- `MISSING`
- `EXTERNALLY BLOCKED`
- `NOT APPLICABLE`

| Module | Submodule | Frontend | Backend | Database | Workflow Status | Permissions | UI Responsive | Automated Tests | Live Verification | Key Bugs / Gaps | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Public Website** | Homepage, Services, Legal, SSR | Complete | Complete | N/A | COMPLETE AND VERIFIED | Public | Pass (48/48) | Pass (`phase38b`) | HTTP 200 | None critical | P3 |
| **Authentication** | Staff Login, Password Reset, RBAC | Complete | Complete | Complete | COMPLETE AND VERIFIED | Enforced | Pass | Pass (`phase40b`, `phase41b`) | Verified | `issuer` & `HS256` pinned in `41B` | P2 |
| **Super Admin** | Hospitals & Admins | Partial | Complete | Complete | PARTIALLY IMPLEMENTED | Enforced | Pass | Partial | Partial | `HospitalsPage:132` disabled pager; `CustomizationPage` Save/Publish no-op for `super_admin` | P2 |
| **Patients** | Directory & Registration | Complete | Partial | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Partial | Partial | `POST /patients` spreads `req.body`; `clinicalHistory` fields overwritable via `PUT` | P1 |
| **Doctors & Staff** | Staff Directory CRUD | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase41c` Playwright) | Not verified | `DirectoryPage.jsx` `_id` vs `id` fixed in `41C` | P2 |
| **Departments & Roles** | Custom Roles & Matrix | Complete | Complete | Complete | COMPLETE AND VERIFIED | Enforced | Pass | Pass (`phase8a`) | Not verified | `Role.js` unused legacy model | P3 |
| **Appointments & OPD** | Scheduling, Queue, Consultation | Partial | Partial | Complete | PARTIALLY IMPLEMENTED | Partial | Pass | Partial | Not verified | Duplicate footer buttons; missing `appointments:edit` UI guard; vitals editable after finalize | P1 |
| **Revisits** | Follow-up Eligibility & Booking | Partial | Complete | Complete | PARTIALLY IMPLEMENTED | Partial | Pass | Partial | Not verified | Non-admin sees policy controls (`Phase4AdminPage:162`); portal empty state crashes | P1 |
| **Laboratory** | Catalog, Bookings, Results, PDF | Partial | Partial | Complete | PARTIALLY IMPLEMENTED | Enforced | Pass | Pass (`phase20`, `phase41b`) | Not verified | P0 `$or` IDOR fixed in `41B`; `lab_staff` tied to editable `jobTitle`; 1-slot/hospital bottleneck | P2 |
| **Admission & Discharge** | Rooms, Beds, Approvals, Billing | Partial | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase22`, `phase41c`) | Not verified | `requireBillingClearance` & override enforced in `41C`; inactive room beds stay `available` | P2 |
| **Nursing & IPD** | Vitals, Notes, MAR, Handover | Complete | Partial | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase22`) | Not verified | `care.marTasks` & Super Admin scope fixed in `41C`; Doctor Nursing nav intentionally hidden (`App.jsx:422`) | P2 |
| **Pharmacy** | Prescriptions, FEFO Dispensing | Partial | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase21`, `phase41b`, `phase41c`) | Not verified | `dashboard.js` & `admissionId` fixed in `41B/41C`; `amendments` omits `previousItems` | P2 |
| **Inventory** | Stock, POs, Transfers, Suppliers | Partial | Complete | Complete | PARTIALLY IMPLEMENTED | Enforced | Pass | Pass (`phase21`, `phase41c`) | Not verified | Transfer/PO `E11000` fixed in `41C`; 4 shadowed routes in `operations.js` | P2 |
| **Accounts & Billing** | Payments, Invoices, Refunds, Ledger | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase23`, `phase41c`) | Test Mode | `setTo`, `LedgerEntry` index, and `/summary` fixed in `41C`; offline recon filter pending | P2 |
| **Razorpay Gateway** | Orders, Signature, Webhook | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`payments.unit`) | Test Mode | Razorpay intentionally in Test Mode | P2 |
| **HR & My Workspace** | Roster, Attendance, Leave, Tasks | Complete | Partial | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase24`, `phase41c`) | Not verified | `activeHospitalId` & `'leaves'`/`'roster'` tabs fixed in `41C`; UTC vs IST shift late pending | P2 |
| **Patient Portal** | Auth, Booking, My Care, Payments | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase40b`, `phase41b`) | OTP/ID live | `selectService` crash & `'payments'` routing fixed in `41C` | P3 |
| **Notifications (Resend)** | OTP, Recovery, Transactional, Webhook | Partial | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Partial | Pass | Pass (`40a`, `40b`) | OTP/Webhook live | `NotificationManagement` comma input broken; `Retry`/`Resend` UI lacks `notifications:manage` guard | P2 |
| **WhatsApp (Meta)** | Cloud API, Mode A/B, Webhook | Complete | Partial | Complete | EXTERNALLY BLOCKED | Enforced | Pass | Pass (`whatsapp.auto`) | Blocked (Meta) | Meta Business verification pending; some `payments.js` events omit `invoiceNumber` variable | P2 |
| **Previous History** | Global History Drawer | Complete | Partial | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Partial | Not verified | `PreviousHistoryPanel:208` `tabId` vs `intent` fixed in `41C` | P2 |
| **Emergency / Casualty** | Registration, Triage, Beds, MLC, IPD Conversion | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced (`emergency:*`) | Pass (`build`) | Pass (`phase41f1`) | Live (`0d5b035`) | `emergencycases` indexes verified on staging (12 total); hospital clinical/MLC SOP review pending | P2 |
| **Radiology / Imaging** | Catalog, Equipment, Scheduling, Acquire, DICOM/PNG, S3 Adapter, Billing (9 modes), Consumables, Versioned Reports, Portal | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced (`radiology:*`) | Pass (`PW+axe 0`) | Pass (`177/177`) | Live (`09c02b4`) | 20 staging indexes verified; Cloudflare R2 deferred by operator; live PACS/DICOMweb not yet connected | P2 |
| **Operation Theatre** | Theatres, Procedures, Cases, Concurrent Scheduling (cross-theatre lock), Team, Pre-op, Consent, Checklist, Anaesthesia, Operative Records, Consumables, Recovery, Billing (9 modes), Portal | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced (`ot:*`) | Pass (`PW+axe 0`) | Pass (`183/183`) | Live (`a27186a`) | 17 staging indexes verified; clinical/checklist/consent SOP review pending; Blood Bank integrated (`41F.4`) | P2 |
| **Insurance / TPA** | Insurers, TPAs, Tariffs, Policies, Verification, Pre-Auth, Enhancements, Claims, Queries, Adjudication, Multi-Payer, Settlements, Ledger, Portal | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced (`insurance:*`) | Pass (`PW+axe 0`) | Pass (`189/189`) | Pending push | Run `staging-module-indexes.ps1 -Module insurance`; manual mode (no external insurer/PM-JAY APIs) | P2 |
| **Blood Bank** | Donors, Eligibility, Collection, Screening, Components, Unit Inventory, Compatibility, Reserve/Issue Concurrency, Emergency Release, Transfusions, Reactions, Recall, Billing (9 modes) | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced (`bloodbank:*`) | Pass (`PW+axe 0`) | Pass (`189/189`) | Live (`4d8c410`) | 32 staging indexes verified; clinical activation & emergency release disabled pending licensing | P2 |

