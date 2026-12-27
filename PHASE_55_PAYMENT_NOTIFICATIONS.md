# Phase 55 — Universal Automated Payment Notifications & Receipt Delivery

## 1. Architecture Overview

Phase 55 centralizes automatic WhatsApp Cloud API and Email payment/refund notifications across both Careflow HMS hospital billing and DIGISKY SaaS commercial billing through `backend/src/services/paymentNotifications.js` and the durable outbox in `backend/src/services/notifications.js`.

### Core Safeguards
- **Verified-Capture-Only Triggering**: Notifications are queued *only* after verified `capture` (hospital payments), `finalizeRefund` (hospital refunds), `finalizeSaasPaymentCapture` (SaaS subscription/checkout/webhook captures), verified offline SaaS agreement/service-agreement payments, or processed SaaS refunds. Unverified/pending/created payments never trigger payment success notifications.
- **Non-Blocking Outbox & Idempotency**: All triggers run asynchronously after transaction commit (`void notify...`) with deterministic `idempotencyKey` values (`payment:<id>:success`, `refund:<id>:completed`, `saas_payment:<id>:success`, `saas_refund:<id>:completed`). Notification errors or provider outages never roll back or delay financial transactions.
- **Email Fallback & Skipped Audit Trail**: When a hospital has WhatsApp disabled or a recipient lacks a valid WhatsApp/mobile number or opt-in consent, Email delivery proceeds independently and a `Notification` row with `status: 'skipped'` and `skippedReason` is recorded for auditability.
- **Strict Tenant Isolation**: Notifications, templates, monitoring queries, retries, and manual resends are strictly scoped by `hospitalId`. Cross-hospital resend/retry returns `404`.
- **Resend Without Financial Duplication**: `POST /api/v1/notifications/:id/resend` supports both `whatsapp` and `email` notifications by cloning the notification record into the outbox without touching `Payment`, `Invoice`, `PatientBill`, `SaasPayment`, `SaasInvoice`, or `LedgerEntry`.

## 2. Covered Payment & Refund Workflows

### Hospital Billing (`payments.js` -> `paymentNotifications.js`)
- OPD Appointments & Revisits (`appointment`, `revisit`)
- Laboratory Test Bookings (`test_booking`)
- Radiology & Imaging (`radiology`)
- Pharmacy Dispensing (`pharmacy_sale`)
- Emergency & Casualty (`patient_bill` / `admission` / `discharge`)
- IPD Admissions & Discharge Settlement (`admission`, `discharge`)
- Operation Theatre / Surgery (`surgery`)
- Blood Bank (`blood_bank`)
- Consolidated Patient Bills (`patient_bill`) — full payments, partial payments (`partial_payment_received` with remaining balance), and insurer/TPA/government/corporate/charity settlements (routed to the hospital's authorized billing contact)
- Online Razorpay payments + all supported offline modes (Cash, UPI, Card, Cheque, NEFT/RTGS/IMPS, Bank Transfer)
- Completed Full & Partial Refunds (`finalizeRefund` -> `refund_completed`)

### DIGISKY SaaS Commercial Billing (`services/saasBilling.js` & `routes/saasBilling.js` -> `paymentNotifications.js`)
- Subscription purchases, renewals & upgrades (`subscription_renewal_success`)
- Setup/onboarding fees, lifetime/perpetual licenses, fixed-term/custom agreements & installments (`license_purchase_success`)
- Verified offline agreement & AMC/hosting service-agreement payments (`verifyImmediately` and `/:paymentId/verify`)
- Completed SaaS refunds (Razorpay dashboard webhook, offline SaaS refund, and gateway SaaS refund -> `refund_completed`)

## 3. Bilingual Templates & Variables
Updated `defaultEmailTemplates.js` and `defaultWhatsAppTemplates.js` with English (`en`) and Hindi (`hi`) templates for:
- `payment_success`
- `partial_payment_received`
- `subscription_renewal_success`
- `license_purchase_success`
- `refund_completed`

Added `payerName`, `billNumber`, `paymentReference`, `paymentMode`, `outstandingBalance`, `subscriptionValidity`, `nextRenewalDate`, and `refundAmount` to `allowedVariables` in `notifications.js`.

## 4. Monitoring & Manual Resend UI/API
- `GET /api/v1/notifications` supports filtering by `channel`, `status` (including `skipped`), `eventType`, date range, and searching by patient ID, `referenceId`, `documentId`, or `renderedText` (matching bill numbers and payment references).
- `POST /api/v1/notifications/:id/resend` supports both `whatsapp` and `email`.
- `frontend/src/components/admin/NotificationManagement.jsx` includes search, channel filter, status filter (including `skipped`), and Resend controls for both WhatsApp and Email.

