# PHASE 43 — Razorpay Live Activation Checklist

Do **not** activate Live Mode on `careflow_hms_staging` or `careflow_hms_dev`. Complete these steps only for the dedicated production deployment (`careflow_hms_prod`):

1. **Database & Deployment Isolation:**
   - Confirm `NODE_ENV=production`
   - Confirm `HMS_DEPLOY_ENV=production`
   - Confirm MongoDB URI targets `careflow_hms_prod` (never staging/dev/test)
2. **Production Razorpay Credentials (Server-Side Only):**
   - Set `RAZORPAY_LIVE_ENABLED=true`
   - Set `RAZORPAY_LIVE_KEY_ID=rzp_live_...`
   - Set `RAZORPAY_LIVE_KEY_SECRET=...`
   - Set `RAZORPAY_LIVE_WEBHOOK_SECRET=...`
   - Keep `RAZORPAY_TEST_*` configured separately if needed, or remove test keys on prod.
3. **Configuration Preflight:**
   - Run `node scripts/check-prod-config.mjs --strict` and verify `Payment Gateway Mode (Razorpay)` reports `CONFIGURED_VERIFIED`.
4. **Razorpay Dashboard Webhook Setup:**
   - Register `https://<prod-domain>/api/v1/accounts/webhook` in Razorpay Live Mode with all 7 events (`payment.authorized`, `payment.captured`, `order.paid`, `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`).
5. **Per-Hospital Onboarding (Super Admin):**
   - Complete KYC / Razorpay Route linked account onboarding for the hospital (`acc_...`).
   - In Payment Settings (as `super_admin`), set `settlementMode`, `merchantAccountId`, `merchantName`, and check `liveApproved`.
   - Switch hospital `mode` to `live` and verify a ₹1 live smoke transaction + refund, then verify ledger and reconciliation.
6. **Staging Review Account Cleanup:**
   - Revoke `HMS-RZP-REVIEW-001` on staging using `node backend/src/scripts/provisionRazorpayReviewPatient.js --revoke --allow-cloud`.

