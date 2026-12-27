# Phase 48 — Client Onboarding Guide (DIGISKY IT)

**Product:** Careflow HMS  
**Scope:** End-to-end hospital onboarding workflows from initial inquiry to authorized activation.

---

## 1. Supported Commercial Onboarding Paths

| Path | Entry Point | Activation Condition |
|---|---|---|
| **1. Public Self-Service Subscription** | Public Homepage → Pricing → Onboarding Wizard | Email OTP verification + Terms acceptance + Payment capture (or Free Trial) |
| **2. Free Trial Onboarding** | Public Onboarding or Super Admin → Assign Plan | `trialDays > 0` configured on `SubscriptionPlan` |
| **3. Monthly / Yearly Subscription** | Public Pricing or Super Admin → Assign Subscription | Verified invoice payment (`SaasPayment` captured) + optional Razorpay AutoPay mandate |
| **4. Lifetime / Perpetual License** | Enterprise Quotation or Super Admin Deal | Full upfront payment OR verified advance payment (`advanceRequiredPaise` satisfied) |
| **5. Fixed-Term Custom License** | Enterprise Quotation → Convert to Agreement | Custom start/end dates + agreed advance/installment schedule |
| **6. Enterprise Quotation → Agreement** | Super Admin → Deals & Agreements → Quotations | Draft → Sent → Accepted → Link/Create Hospital → Agreement → Advance Payment → Activate License |
| **7. Independent AMC & Hosting** | Super Admin → AMC & Hosting tab | Separate `SaasServiceAgreement` (`annual_maintenance`, `cloud_hosting`, `support`) billed independently from software license |

---

## 2. Step-by-Step Onboarding Workflow
1. **Inquiry & Commercial Proposal:** Collect client details (`PHASE_47_CLIENT_REQUIREMENTS_CHECKLIST.md`) and issue a GST-compliant `SaasQuotation`.
2. **Hospital Provisioning:** Provision via public self-service checkout or Super Admin (`Convert to Agreement` → `Create New Hospital`). New hospitals start in pending-activation until contractual payment/advance is verified.
3. **License Activation:** Verify advance/upfront payment and activate license (`HospitalSubscription` + enabled modules + doctor/staff/bed/storage limits).
4. **Initial Hospital Configuration:** Hospital Admin logs in, rotates temporary password, and configures branding, departments, doctors, staff, wards/beds, test catalogs, and payment/notification settings.
5. **UAT & Staff Training:** Run synthetic acceptance walkthrough (`PHASE_48_USER_ACCEPTANCE_TESTING.md`) and role-based staff training (`PHASE_48_STAFF_TRAINING_GUIDE.md`).
6. **Client Handover Sign-Off:** Complete `PHASE_48_CLIENT_HANDOVER_PACKAGE.md` before clinical go-live.

