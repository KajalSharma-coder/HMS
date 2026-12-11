# Careflow HMS — Feature Status Matrix (Phase 25)

Status legend:
- `VERIFIED PASS`: Verified via automated tests and/or live Playwright browser checks in Phase 25.
- `PARTIAL`: Implemented internally; minor operational caveat or conditional pilot prerequisite noted.
- `BLOCKED`: Externally blocked pending third-party credentials, KYC, or hosting infrastructure.

| Module / Capability | Status | Evidence / Notes |
| --- | --- | --- |
| **Multi-Hospital Tenant Isolation & Super Admin** | `VERIFIED PASS` | `phase18`, `phase2`, `phase25.integration.test.js` Test 3; hospital suspension, module gating, dedicated `AdministratorsPage.jsx` |
| **Authentication, RBAC & Custom Roles** | `VERIFIED PASS` | Cookie JWT + CSRF origin check, `requirePermission`, custom roles, permission overrides, forced temp-password change |
| **Hospital Admin Dashboard & Settings** | `VERIFIED PASS` | 4-KPI layout, Quick Actions, Requires Attention & Today's Appointments, Playwright desktop + Hindi toggle |
| **Patient QR Portal & My Care** | `VERIFIED PASS` | `phase25.integration.test.js` Test 1 & Test 2, Playwright mobile (`390x844`) responsive check, PDF report & discharge summary download |
| **Patient Email OTP & Transactional Emails** | `BLOCKED` (Live) / `VERIFIED PASS` (Mock/Hash) | OTP hashing, cooldown, expiry, and templates verified in `phase6`; live SMTP delivery in prod/pilot requires live credentials & SPF/DKIM |
| **Outpatient Journey (Reception -> Vitals -> Doctor)** | `VERIFIED PASS` | `phase19` + `phase25.integration.test.js` Test 1: QR booking -> check-in -> vitals -> draft/finalize consultation -> free revisit |
| **Laboratory Department & Maker-Checker** | `VERIFIED PASS` | `phase20` + `phase25.integration.test.js` Test 1: catalog order -> sample collection -> results -> verify & publish -> patient PDF |
| **Pharmacy, FEFO Inventory & Returns** | `VERIFIED PASS` | `phase7`, `phase21`, `phase25.integration.test.js` Test 2: FEFO dispensing, returns (`₹100` credit), batch traceability, stock movements |
| **Nursing, Inpatient Rounds & MAR** | `VERIFIED PASS` | `phase22` + `phase25.integration.test.js` Test 2: nursing role, vitals, progress notes, MAR administration, shift handover |
| **Admission, Bed Allocation & Atomic Discharge** | `VERIFIED PASS` | `phase4`, `phase22`, `phase25.integration.test.js` Test 2: atomic bed allocation/transfer/release, ICU approval, discharge summary PDF |
| **Centralized Accounts, Invoices & Reconciliation** | `VERIFIED PASS` | `phase5`, `phase23`, `phase25.integration.test.js` Test 2: integer paise, `₹1,000 - ₹400 - ₹100 = ₹500` discharge reconciliation, offline payments |
| **HR, Shifts, Duty Rosters, Attendance & Leave** | `VERIFIED PASS` | `phase24`: overnight shifts, conflict detection, attendance check-in/out + HR correction, leave & doctor availability integration |
| **Hindi / English Localization & 100 Themes/Layouts** | `VERIFIED PASS` | 13/13 frontend tests + Playwright Hindi dashboard toggle |
| **Hospital Branding File Uploads** | `PARTIAL` | PNG/JPEG decode & re-encode verified; `render.yaml` lacks persistent `disk:` mount so local files are ephemeral on container restart |
| **Razorpay Live Checkout & External Webhooks** | `BLOCKED` | Internal signature/idempotency/simulated checkout verified; `.env` has `hasKeyId: false`, `hasSecret: false`, `hasWebhookSecret: false` |
| **WhatsApp & SMS Notifications** | `BLOCKED` | Intentionally disabled pending Meta WhatsApp Business & MSG91/DLT onboarding |

