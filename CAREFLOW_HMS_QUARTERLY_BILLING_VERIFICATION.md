# Careflow HMS — Quarterly Billing & Dynamic Pricing Verification

**Test Suite:** `backend/test/phase49.commercialPlansAndQuarterly.test.js`  
**Isolated DB:** `careflow_hms_phase7_test` (`hmsP7` replica set)

---

## 1. Razorpay Official API Verification for Quarterly Billing
- Verified against Razorpay Subscriptions API (`POST https://api.razorpay.com/v1/plans`): `period: 'monthly'` with `interval: 3` creates a 3-month quarterly billing cycle.
- `createDigiskyRazorpaySubscription` in `backend/src/services/saasBilling.js` uses `period: 'monthly', interval: 3`, `total_count: 40`, and `calculateInvoiceBreakdown(..., { includeSetupFee: false, billingCycle: 'quarterly' })` so setup fees are **never** charged on AutoPay renewals.

## 2. Calendar-Based Renewal Math (`addCalendarMonths` / `addBillingPeriod`)
- `Jan 31 + 3 calendar months` → **`Apr 30`** (clamped to target month's last day, avoiding fixed 90-day drift).
- `Nov 30 + 3 calendar months` → **`Feb 28`** (non-leap) / **`Feb 29`** (leap year).
- `Feb 29, 2024 + 1 calendar year` → **`Feb 28, 2025`**.
- Early renewals extend from `currentPeriodEnd` when `currentPeriodEnd > now`, preserving all existing paid validity.

## 3. MRR & ARR Accuracy
- `monthly`: `monthlyPaise`
- `quarterly`: `Math.round(quarterlyPaise / 3)`
- `yearly`: `Math.round(yearlyPaise / 12)`
- `one_time` / `lifetime_perpetual` / `fixed_term`, setup fees, and GST are strictly **excluded** from MRR & ARR.

## 4. Verified Test Assertions
- All **9 first-purchase totals** (`₹27,140`–`₹70,800`), **9 renewal totals** (`₹3,540`–`₹47,200`), and **Lifetime total (`₹177,000`)** verified in integer paise.
- Setup fee deduplication verified (`includeSetupFee: false` on renewals and AutoPay).
- Dynamic public pricing verified (`draft` hidden, `published` exposed with `isRecommended: true` on `PRO` and `quarterlySavingsPercent`).
- Module entitlement enforcement verified (`BASIC` returns `403 MODULE_NOT_IN_PLAN` on `POST /api/v1/tests` while `GET /api/v1/tests` and emergency endpoints remain accessible).

