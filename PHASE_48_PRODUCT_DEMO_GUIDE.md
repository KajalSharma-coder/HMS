# Phase 48 — Structured Product Demonstration Guide (Synthetic Data Only)

**Demo Environment:** Isolated staging or local demo (`populateStagingDemo.js`) — **never** use real patient data.

---

## 15-Minute Executive & Clinical Demo Flow
1. **Public Website & Commercial Onboarding (`/`):** Show responsive landing page, English/Hindi switch, dynamic monthly/yearly pricing, and self-service onboarding modal.
2. **Super Admin Platform Control:** Show multi-tenant Hospital list, `Subscriptions & Billing` (Quotations → Agreements, `AMC & Hosting`, `Invoices & Refunds`), and `Backup & DR`.
3. **Hospital Admin Workspace:** Show `Dashboard` KPIs, `System Status` integration readiness badges, `Payment settings`, and `My Subscription`.
4. **Complete Patient OPD Journey:** Receptionist registers synthetic patient → books appointment → Doctor views queue, enters consultation notes, finalizes prescription, orders Lab test → Lab verifies report → Pharmacist dispenses FEFO stock → Accountant settles invoice.
5. **Patient Portal (`/portal/<hospitalCode>`):** Patient logs in with password → views prescription, lab report, QR card, and Razorpay Test Mode checkout (`rzp_test_*`).

## Features Gated During Demo
- **Live Razorpay & Live Meta WhatsApp:** Remain in Test / Disabled mode unless explicitly authorized.
- **Blood Bank Clinical Operations:** Remain gated behind `BLOODBANK_ENFORCE_CLINICAL_GATE` pending hospital licensing.

