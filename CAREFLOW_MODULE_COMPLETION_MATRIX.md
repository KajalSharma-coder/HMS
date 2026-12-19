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
| **Authentication** | Staff Login, Password Reset, RBAC | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`phase40b`) | Verified | `middleware/auth.js:25` lacks `iss`/`aud` check; `auth.js` critical priority fixed in 40B | P2 |
| **Super Admin** | Hospitals & Admins | Partial | Complete | Complete | PARTIALLY IMPLEMENTED | Enforced | Pass | Partial | Partial | `HospitalsPage:132` disabled pager; `CustomizationPage` Save/Publish no-op for `super_admin` | P2 |
| **Patients** | Directory & Registration | Complete | Partial | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Partial | Partial | `POST /patients` spreads `req.body`; `clinicalHistory` fields overwritable via `PUT` | P1 |
| **Doctors & Staff** | Staff Directory CRUD | Broken | Complete | Complete | BROKEN | Enforced | Pass | Partial | Not verified | `DirectoryPage.jsx` uses `_id` instead of `id` (`auth.js:44`) -> `/users/undefined` | P1 |
| **Departments & Roles** | Custom Roles & Matrix | Complete | Complete | Complete | COMPLETE AND VERIFIED | Enforced | Pass | Pass (`phase8a`) | Not verified | `Role.js` unused legacy model | P3 |
| **Appointments & OPD** | Scheduling, Queue, Consultation | Partial | Partial | Complete | PARTIALLY IMPLEMENTED | Partial | Pass | Partial | Not verified | Duplicate footer buttons; missing `appointments:edit` UI guard; vitals editable after finalize | P1 |
| **Revisits** | Follow-up Eligibility & Booking | Partial | Complete | Complete | PARTIALLY IMPLEMENTED | Partial | Pass | Partial | Not verified | Non-admin sees policy controls (`Phase4AdminPage:162`); portal empty state crashes | P1 |
| **Laboratory** | Catalog, Bookings, Results, PDF | Partial | Buggy | Complete | PARTIALLY IMPLEMENTED | P0 Gap | Pass | Pass (`phase20`) | Not verified | Doctor search overwrites `$or` (P0 IDOR); `lab_staff` tied to editable `jobTitle`; 1-slot/hospital bottleneck | P0 |
| **Admission & Discharge** | Rooms, Beds, Approvals, Billing | Partial | Partial | Complete | PARTIALLY IMPLEMENTED | Enforced | Pass | Pass (`phase22`) | Not verified | `requireBillingClearance` ignored on complete; inactive room beds stay `available`; `ward_manager` empty modal | P1 |
| **Nursing & IPD** | Vitals, Notes, MAR, Handover | Broken | Partial | Complete | BROKEN | Partial | Pass | Pass (`phase22`) | Not verified | `care.mar` vs `care.marTasks` mismatch (KPI=0); Doctor blocked from Nursing nav; MAR UTC timezone bug | P1 |
| **Pharmacy** | Prescriptions, FEFO Dispensing | Partial | Partial | Complete | PARTIALLY IMPLEMENTED | Partial | Pass | Pass (`phase21`) | Not verified | `dashboard.js` queries wrong fields; `admissionId` unverified on dispense; `amendments` omits `previousItems` | P1 |
| **Inventory** | Stock, POs, Transfers, Suppliers | Partial | Buggy | Complete | PARTIALLY IMPLEMENTED | Partial | Pass | Pass (`phase21`) | Not verified | `E11000` on transfer/PO batch collision; 4 shadowed routes in `operations.js`; `StockRequestsPanel` lacks empty state | P1 |
| **Accounts & Billing** | Payments, Invoices, Refunds, Ledger | Broken | Buggy | Buggy | BROKEN | Enforced | Pass | Pass (`phase23`) | Test Mode | `setTo` `ReferenceError`; `LedgerEntry` unique index blocks 2nd adjustment; `/summary` ledger=0; offline recon false positives | P1 |
| **Razorpay Gateway** | Orders, Signature, Webhook | Complete | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Enforced | Pass | Pass (`payments.unit`) | Test Mode | Razorpay intentionally in Test Mode | P2 |
| **HR & My Workspace** | Roster, Attendance, Leave, Tasks | Partial | Partial | Complete | PARTIALLY IMPLEMENTED | Enforced | Pass | Pass (`phase24`) | Not verified | `activeHospitalId` undefined; tab mismatches (`leave`/`roster`); UTC vs IST shift late bug | P1 |
| **Patient Portal** | Auth, Booking, My Care, Payments | Partial | P0 Gap | Complete | PARTIALLY IMPLEMENTED | Partial | Pass | Pass (`phase40b`) | OTP/ID live | Legacy `POST /patients` bypasses OTP; `selectService` crash; `'payments'` history routes to `'revisit'` | P0 |
| **Notifications (Resend)** | OTP, Recovery, Transactional, Webhook | Partial | Complete | Complete | IMPLEMENTED BUT NOT FULLY VERIFIED | Partial | Pass | Pass (`40a`, `40b`) | OTP/Webhook live | `NotificationManagement` comma input broken; `Retry`/`Resend` UI lacks `notifications:manage` guard | P2 |
| **WhatsApp (Meta)** | Cloud API, Mode A/B, Webhook | Complete | Partial | Complete | EXTERNALLY BLOCKED | Enforced | Pass | Pass (`whatsapp.auto`) | Blocked (Meta) | Meta Business verification pending; some `payments.js` events omit `invoiceNumber` variable | P2 |
| **Previous History** | Global History Drawer | Broken | Partial | Complete | BROKEN | Enforced | Pass | Partial | Not verified | `PreviousHistoryPanel:208` passes object as `tabId` breaking deep links across all dashboards | P1 |
| **Emergency / Casualty** | Triage, Trauma, MLC | Missing | Missing | Flags only | MISSING | N/A | N/A | N/A | N/A | Only `isEmergency` / `visitType` flags exist | P4 |
| **Radiology / PACS** | DICOM, Modality Worklist | Missing | Missing | Missing | MISSING | N/A | N/A | N/A | N/A | Only PDF upload under `Imaging Tests` | P4 |
| **Insurance / TPA** | Cashless Claims, Pre-auth | Missing | Missing | Enum only | MISSING | N/A | N/A | N/A | N/A | Only `'health_insurance'` paymentMode exists | P4 |
| **Blood Bank & OT** | Donor/Cross-match, OT Schedule | Missing | Missing | Missing | MISSING | N/A | N/A | N/A | N/A | Not implemented | P4 |
