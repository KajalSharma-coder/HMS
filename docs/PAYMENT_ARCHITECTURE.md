# Careflow HMS — Payment & Multi-Hospital Settlement Architecture

## 1. Razorpay Test Mode Configuration (Local & Staging)

Configure the following environment variables in `.env` (never commit secrets or expose them in frontend bundles):

```env
RAZORPAY_MODE=test
RAZORPAY_KEY_ID=rzp_test_your_key_id
RAZORPAY_KEY_SECRET=your_test_key_secret
RAZORPAY_WEBHOOK_SECRET=your_webhook_signing_secret
```

- **Simulated Checkout**: Available only when `NODE_ENV !== 'production'` and `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` are not configured. Disabled automatically in `production` or when gateway credentials are active. Failed real-gateway transactions never fall back to simulated success.
- **Webhook Endpoint**: `POST /api/v1/accounts/webhook`
  - Mounted with `express.raw({ type: 'application/json' })` in `backend/src/app.js` before JSON body parsing.
  - Verifies `x-razorpay-signature` against raw bytes using `RAZORPAY_WEBHOOK_SECRET` and deduplicates by `x-razorpay-event-id`.
  - For external webhook testing, terminate TLS at a reverse proxy (e.g., Nginx/Caddy on a static-IP host) and point Razorpay Dashboard -> Webhooks (Test Mode) to `https://<your-domain>/api/v1/accounts/webhook` for `payment.captured`, `payment.failed`, `payment.authorized`, `refund.processed`, and `refund.failed`.

## 2. Multi-Hospital Settlement & Onboarding Boundaries

- **Tenant Isolation**: Every `Payment`, `Invoice`, `Refund`, `LedgerEntry`, and `Hospital.settings.payment` record is scoped by `hospital` (`ObjectId`). Cross-hospital credential use or receipt access is rejected.
- **Merchant / Linked-Account Settlement**:
  - Do not route multiple independent legal hospital entities through a single unapproved merchant account in production.
  - Production multi-hospital settlement requires either (a) per-hospital onboarded Razorpay merchant credentials stored via server-side encrypted secret management, or (b) Razorpay Route / Linked Accounts (`account_id` per hospital) approved by Razorpay KYC & compliance.
  - Until provider onboarding and bank settlement verification are completed externally, multi-hospital production settlement remains **BLOCKED / PENDING APPROVAL**.

