# PHASE 43 — Multi-Tenant Merchant & Settlement Architecture

## 1. Revenue Separation
Careflow HMS strictly separates:
- **Platform Revenue (DIGISKY):** SaaS licensing/platform fees (`platformFeePercent`).
- **Hospital Patient Collections:** Clinical consultation, lab, admission, revisit, discharge, and pharmacy charges belonging to the treating hospital.

## 2. Supported Settlement Modes (`Hospital.settings.payment.settlementMode`)
1. **`unconfigured` (Default):** Hospital cannot activate Live Mode. Fails closed on `resolveGatewayConfig(hospital)`.
2. **`linked_account_route` (Razorpay Route):**
   - DIGISKY acts as the platform aggregator; each approved hospital has a verified Razorpay Linked Account ID (`merchantAccountId`, e.g., `acc_...`).
   - `createGatewayOrder()` automatically attaches Razorpay Route `transfers` for `amountPaise - platformFeePaise` to `merchantAccountId`.
3. **`direct_merchant`:**
   - Hospital settles directly to its own approved merchant arrangement identified by `merchantAccountId` (`liveApproved: true`).

## 3. Fail-Closed Guarantees
- Patient collections are **never** silently routed into DIGISKY's primary account when `settlementMode` is `unconfigured` or `merchantAccountId` is missing.
- Only `super_admin` can modify `liveApproved`, `settlementMode`, `merchantAccountId`, `merchantName`, and `platformFeePercent`.
- Captured payments record `gatewayFeePaise`, `gatewayTaxPaise`, `netSettlementPaise`, and `settlementStatus: 'pending'` separately from bank settlement (`settled`), avoiding confusion between gateway capture and actual bank payout.
- All 9 offline payment modes (`cash`, `upi`, `debit_card`, `credit_card`, `net_banking`, `bank_transfer`, `cheque`, `health_insurance`, `other`) remain independent with `gatewayMode: 'offline'` and `settlementStatus: 'not_applicable'`.

