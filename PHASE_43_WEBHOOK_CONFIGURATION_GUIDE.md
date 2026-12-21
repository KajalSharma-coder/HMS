# PHASE 43 — Razorpay Webhook Configuration Guide

## 1. Endpoints & Secrets
- **Webhook URL:** `https://<your-domain>/api/v1/accounts/webhook`
- **Test Webhook Secret:** `RAZORPAY_TEST_WEBHOOK_SECRET` (or `RAZORPAY_WEBHOOK_SECRET` when `RAZORPAY_MODE=test`)
- **Live Webhook Secret:** `RAZORPAY_LIVE_WEBHOOK_SECRET` (active only when `isLiveEnvironmentAllowed()` is `true`)

## 2. Subscribed Razorpay Events
Enable the following events in the Razorpay Dashboard (separately for Test Mode and Live Mode):
1. `payment.authorized`
2. `payment.captured`
3. `order.paid`
4. `payment.failed`
5. `refund.created`
6. `refund.processed`
7. `refund.failed`

## 3. Security Controls
- **Raw Body HMAC Verification:** `backend/src/app.js` preserves the raw `Buffer` on `/api/v1/accounts/webhook`; `accounts.js` verifies `x-razorpay-signature` using `crypto.timingSafeEqual`.
- **Mode Isolation:** Test webhook signatures can only mutate `gatewayMode: 'test'` payments; live webhook signatures can only mutate `gatewayMode: 'live'` payments.
- **Replay Protection:** `x-razorpay-event-id` is stored uniquely in `PaymentWebhookEvent` (`eventId` unique index). Duplicate deliveries return `{ success: true, duplicate: true }` with zero duplicate ledger or invoice mutations.
- **Out-of-Order Safety:** `payment.failed` and `payment.authorized` never downgrade an already `captured`, `partially_refunded`, or `refunded` payment.

