# Phase 43E — Financial Reconciliation & Ledger Integrity Report

**Date:** 2026-12-24  
**Target Staging Tenant:** `CAREFL-5233` (*Careflow Enterprise Test Hospital*)  
**Subscription:** `SUB-2026-000003` (Lifetime Perpetual, Active)  
**Lifetime Agreement:** `AGR/2026-2027/00001` (Completed, INR 35,400)

---

## 1. Verified Staging Commercial Picture (`CAREFL-5233`)

| Record | Type | Gross / Contract | Verified Paid | Balance | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `AGR/2026-2027/00001` | Lifetime Perpetual | INR 35,400 | INR 35,400 | INR 0 | Completed | INR 5,000 synthetic offline advance + INR 30,400 Razorpay sandbox |
| `AMC-2026-000001` | Annual Maintenance | INR 28,320 | INR 28,320 | INR 0 | Active / Paid | Paid via `SPAY-2026-000006` (Razorpay Test Mode capture) |
| `AMC-2026-000002` | Annual Maintenance | INR 28,320 | INR 0 | — | Cancelled | Duplicate cancelled by `reconcileAmc43d9.js` |
| `AMC-2026-000003` | Annual Maintenance | — | INR 0 | — | Cancelled | Overlapping AMC cancelled |
| `AMC-2026-000004` | Cloud Hosting | — | INR 0 | — | Cancelled | Incorrectly configured hosting cancelled |
| `AMC-2026-000005` | Cloud Hosting (Monthly) | INR 1,180 | INR 1,180 | INR 0 | Active / Paid | Validity `24 Dec 2026` – `24 Jan 2027`; stale `nextRenewalDate` (`2027-12-24`) fixed by `reconcileHosting43e.js` |

- **Expected Platform Test Collections:** `INR 64,930` (Lifetime INR 35,400 + AMC INR 28,320 + Cloud Hosting INR 1,180 + prior `CAREFLOW-DEMO` INR 30 test captures, subject to authoritative gateway verification of `SPAY-2026-000006`).
- **Expected Outstanding Receivables (`CAREFL-5233`):** `INR 0`.
- **MRR / ARR Isolation:** Perpetual licenses (`AGR/2026-2027/00001`, `SUB-2026-000003`), setup/implementation fees, and one-time charges are strictly excluded from recurring `mrrPaise` and `arrPaise`.

---

## 3. Historical `CAREFLOW-DEMO` Invoice Sequence Note

- The historical gap between January and February 2027 in `CAREFLOW-DEMO` subscription invoices reflects the Phase 43B.2/43B.3 AutoPay mandate cancellation and subsequent validity reconciliation. Historical billing periods are preserved intact without fabrication or silent rewriting.

---

## 4. Guarded Staging Recovery Commands (`AMC-2026-000005` & `SPAY-2026-000006`)

Run in your PowerShell session with `$stagingUri` set (read-only `--dry-run` first):

```powershell
$env:MONGODB_URI = $stagingUri

# 1. Read-only audit of AMC-2026-000005 and SPAY-2026-000006 (queries Razorpay Test API if DIGISKY_RAZORPAY_TEST_* env vars are set)
node backend/src/scripts/reconcileHosting43e.js --dry-run --allow-cloud

# 2. Apply AMC-2026-000005 nextRenewalDate (2027-01-24) and canonical periodKey fix
node backend/src/scripts/reconcileHosting43e.js --apply --allow-cloud
```

