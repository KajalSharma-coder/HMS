# Careflow HMS — Commercial Launch Go / No-Go Matrix

| Module | Software Implemented | Automated Tests | E2E Workflow Verified | Staging Verified | External Dependency Blocked | Clinical / Financial / Regulatory Acceptance | Go / No-Go Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **OPD, Appointments & Patient Portal** | Yes | Yes | Yes | Yes (`Resend` OTP live) | Razorpay Live (for online pay) | Hospital SOP sign-off | **GO** (cash/offline) / **NO-GO** for live online pay until Razorpay Live |
| **IPD, Nursing & Discharge** | Yes | Yes | Yes | Yes | None | Clinical SOP sign-off | **CONDITIONAL GO** (pending hospital clinical SOP) |
| **Emergency & Casualty** | Yes | Yes | Yes (`PW+axe 0`) | Yes (11/11 indexes) | None | Clinical & MLC SOP sign-off | **CONDITIONAL GO** (pending hospital MLC SOP) |
| **Laboratory** | Yes | Yes | Yes | Yes | None | Lab verification SOP sign-off | **CONDITIONAL GO** (pending lab SOP) |
| **Radiology & Imaging** | Yes | Yes | Yes (`PW+axe 0`) | Yes (20/20 indexes) | **Yes** (`S3/R2` storage & PACS deferred) | Clinical SOP sign-off | **NO-GO for persistent image uploads** until `S3/R2` provisioned |
| **Operation Theatre** | Yes | Yes | Yes (`PW+axe 0`) | Yes (17/17 indexes) | None | Clinical WHO checklist/consent SOP | **CONDITIONAL GO** (pending OT SOP) |
| **Blood Bank & Transfusion** | Yes | Yes | Yes (`PW+axe 0`) | Yes (32/32 indexes) | None | **Regulatory Blood Centre License** + Clinical acceptance | **NO-GO (DISABLED BY DEFAULT)** — safe to launch platform with module disabled |
| **Insurance & TPA** | Yes | Yes | Yes (`PW+axe 0`) | Yes (30/30 indexes) | External payer APIs deferred (manual mode) | Financial reconciliation SOP | **CONDITIONAL GO (Manual Mode)** |
| **Pharmacy & Inventory** | Yes | Yes | Yes | Yes | None | Clinical/Financial SOP | **CONDITIONAL GO** |
| **Accounts & Billing** | Yes | Yes | Yes | Test Mode | **Yes** (Razorpay Live KYC & webhook) | Financial acceptance | **NO-GO for online payments** until Razorpay Live |
| **Backup, DR & Data Exports** | Yes | Yes | Yes (`PW+axe 0`) | Yes (16/16 indexes) | **Yes** (`S3/R2` & unattended scheduler deferred) | Operator DR drill sign-off | **NO-GO for unattended cloud DR** until `S3/R2` + scheduler enabled |
| **WhatsApp Notifications** | Yes | Yes | Yes (mock) | Pending Meta | **Yes** (Meta Business verification) | Opt-in/consent SOP | **OPTIONAL (DISABLED)** — Resend email active |

