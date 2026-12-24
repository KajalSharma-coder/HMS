# Phase 47 — Razorpay Setup Guide (Hospital Patient Billing & DIGISKY SaaS)

---

## 1. Strict Separation of Payment Gateways
Careflow HMS maintains **two completely separate** Razorpay configurations:
1. **Hospital Patient Payments (`RAZORPAY_*` + `Hospital.settings.payment`):** Consultation, OPD/IPD, lab, radiology, pharmacy, and emergency collections.
2. **DIGISKY Commercial SaaS Billing (`DIGISKY_RAZORPAY_*`):** Software subscriptions, perpetual licenses, installments, AutoPay mandates, and AMC/hosting agreements.

---

## 2. Hospital Merchant Onboarding & Settings (`PaymentSettingsPage.jsx`)
- **Test Mode (`rzp_test_*`):** Default mode in staging and initial setup.
- **Settlement Modes:**
  - `linked_account_route`: Razorpay Route linked account (`acc_...`) under platform onboarding.
  - `direct_merchant`: Hospital's own verified Razorpay merchant account & credentials.
- **Super Admin Controls:** Required to set `settlementMode`, `merchantAccountId`, `merchantName`, and `liveApproved: true` before a hospital can switch to Live Mode.
- **Server-Only Secrets:** `RAZORPAY_LIVE_KEY_ID`, `RAZORPAY_LIVE_KEY_SECRET`, and `RAZORPAY_LIVE_WEBHOOK_SECRET` are stored only in backend environment variables (never returned to frontend state).

---

## 3. Webhook Endpoints & Required Events
- **Hospital Patient Webhook:** `POST https://<domain>/api/v1/accounts/webhooks/razorpay`
- **DIGISKY SaaS Webhook:** `POST https://<domain>/api/v1/saas/webhooks/razorpay`
- **Events to Enable:** `payment.authorized`, `payment.captured`, `order.paid`, `refund.created`, `refund.processed`, `subscription.charged`, `subscription.cancelled` (for SaaS AutoPay).
- **Dashboard-Initiated Refunds:** Supported and reconciled atomically against canonical `Invoice`, `Payment`, and `LedgerEntry` records using `payload.refund.entity.payment_id`.

---

## 4. Production Live Mode Activation Gate
Live Mode is blocked unless **all** of the following hold:
1. `HMS_DEPLOY_ENV=production` and `RAZORPAY_LIVE_ENABLED=true` (or `DIGISKY_RAZORPAY_LIVE_ENABLED=true` for SaaS).
2. Keys carry the `rzp_live_` prefix with matching live webhook secrets.
3. For hospital patient payments: `Hospital.settings.payment.liveApproved === true` and `mode === 'live'`.

