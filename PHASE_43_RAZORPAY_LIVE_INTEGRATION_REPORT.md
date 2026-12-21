# PHASE 43 — Razorpay Live Payment Integration Report

## 1. Executive Summary
Careflow HMS now supports production-ready **Razorpay Live Mode** alongside existing **Razorpay Test Mode**, while keeping staging (`careflow_hms_staging`), development (`careflow_hms_dev`), and automated test databases (`careflow_hms_phase7_test`) strictly locked to Test Mode with zero live keys or real transactions.

## 2. Implemented Capabilities
- **Environment-Isolated Gateway Resolution (`backend/src/services/payments.js`):**
  - `isLiveEnvironmentAllowed()` requires `NODE_ENV=production`, `HMS_DEPLOY_ENV !== 'staging'`, `RAZORPAY_LIVE_ENABLED=true`, and a non-staging/dev/test/restorecheck database name.
  - `resolveModeCredentials(mode)` separates `RAZORPAY_TEST_*` (`rzp_test_*`) and `RAZORPAY_LIVE_*` (`rzp_live_*`) credentials while preserving backward compatibility with `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET`.
  - `resolveGatewayConfig(hospital)` enforces key-prefix validation, hospital `liveApproved` authorization, and configured merchant routing (`linked_account_route` or `direct_merchant` with `merchantAccountId`) before permitting Live Mode.
- **Multi-Tenant Merchant & Settlement Tracking (`Hospital.js`, `Payment.js`, `PaymentWebhookEvent.js`):**
  - Added `liveApproved`, `merchantAccountId`, `merchantName`, `settlementMode`, and `platformFeePercent` to `Hospital.settings.payment`.
  - Added `gatewayMode`, `merchantAccountId`, `gatewayFeePaise`, `gatewayTaxPaise`, `netSettlementPaise`, `settlementStatus`, `settlementId`, and `settledAt` to `Payment`.
  - Added `gatewayMode`, `hospital`, `merchantAccountId`, `paymentId`, `replayChecked`, and `processingError` to `PaymentWebhookEvent`.
- **Accounts API & Webhooks (`backend/src/routes/accounts.js`):**
  - `GET /api/v1/accounts/settings` returns safe `gatewayStatus` without exposing secrets.
  - `PUT /api/v1/accounts/settings` restricts `liveApproved`, `settlementMode`, `merchantAccountId`, `merchantName`, and `platformFeePercent` updates to `super_admin` and blocks Live Mode in staging/dev/test environments.
  - `POST /api/v1/accounts/webhook` verifies mode-specific HMAC SHA-256 signatures, enforces `Payment.gatewayMode === matchedMode`, deduplicates via `PaymentWebhookEvent`, handles out-of-order events, and processes `payment.authorized`, `payment.captured`, `order.paid`, `payment.failed`, `refund.created`, `refund.processed`, and `refund.failed`.
- **UI & Config Readiness (`PaymentSettingsPage.jsx`, `PatientPortal.jsx`, `scripts/check-prod-config.mjs`):**
  - `PaymentSettingsPage` displays gateway mode, merchant readiness, and Super Admin live approval controls without exposing secrets.
  - `PatientPortal` displays a clear Test Mode indicator when `hospital.paymentMode !== 'live'`.
  - `scripts/check-prod-config.mjs` validates `RAZORPAY_MODE`, `RAZORPAY_LIVE_ENABLED`, `rzp_test_`/`rzp_live_` prefixes, and live webhook secret readiness.

## 3. Staging Review Account Cleanup Command
To revoke and disable the temporary Razorpay review patient (`HMS-RZP-REVIEW-001`) on staging after review completion:
```powershell
node backend/src/scripts/provisionRazorpayReviewPatient.js --revoke --allow-cloud
```

