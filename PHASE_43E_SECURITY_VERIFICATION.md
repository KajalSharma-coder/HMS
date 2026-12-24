# Phase 43E — Commercial Security Verification Report

**Date:** 2026-12-24  
**Scope:** Razorpay SaaS Checkout & Webhooks, Offline Payment Verification, Simulation Gates, Tenant Isolation, and Module/Limit Enforcement.

---

## 1. Security Controls Verified

1. **Simulation Disabled on Staging & Production (`isSaasSimulationAllowed`)**:
   - Blocked when `NODE_ENV === 'production'`, `RENDER === 'true'`, `HMS_DEPLOY_ENV` is `staging`/`production`/`prod`, `DIGISKY_RAZORPAY_MODE === 'live'`, or database is `careflow_hms_staging` / `careflow_hms_prod` / `careflow_hms_restorecheck_*`.
   - Missing Razorpay credentials fail closed with HTTP `503`; `simulatedSaasPaymentId` verification returns HTTP `403`.
2. **Authoritative Gateway Verification (`verifyAndFetchDigiskyPayment`)**:
   - Verifies active gateway key (`expectedKeyId === creds.keyId`), HMAC-SHA256 signature, and fetches `GET /v1/payments/:id` from Razorpay to assert `id`, `order_id`, `amount`, `currency === 'INR'`, and `status === 'captured'` (uncaptured `authorized` payments return HTTP `409`).
3. **Webhook & Concurrency Protections**:
   - Raw-body HMAC verification (`POST /api/v1/saas/webhook`), `SaasWebhookEvent` unique `eventId` replay protection, atomic `SaasPayment` status transitions inside MongoDB transactions, and `reconcileAgreementPayments` / `reconcileServiceAgreementPayments` idempotency.
   - Overpayments from concurrent gateway captures are preserved on `SaasPayment` and logged as `saas.payment.overpayment_detected` lifecycle events for refund reconciliation.
4. **Offline Payment Verification**:
   - `verifyImmediately` defaults to `false` in Super Admin UI (`offlineForm`, `amcPayForm`).
   - Pending offline payments do not reduce `balancePaise` and are reported separately under `pendingVerificationPaise`.
   - Partial unique index on `offlineDetails.referenceNumber` (`pending` / `verified`) prevents duplicate UTR submissions.
   - `PATCH /service-agreements/:id` rejects setting `paymentStatus: 'paid'` (`409`) without verified payment.
5. **Tenant Isolation & Billing Separation**:
   - DIGISKY SaaS billing uses separate models (`SaasInvoice`, `SaasPayment`, `SaasRefund`, `SaasAgreement`, `SaasServiceAgreement`) and dedicated `DIGISKY_RAZORPAY_*` credentials, completely isolated from hospital patient billing.
   - Hospital Admin endpoints (`/my-subscription/*`) strictly filter by `req.user.hospital` and return `404` on cross-tenant access.

