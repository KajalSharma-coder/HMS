# Careflow HMS — Production Readiness Report

**Assessment Date:** December 19, 2026  
**Baseline Commit:** `dea9b42`  

---

## 1. Overall Readiness Verdict: **NOT YET READY FOR COMMERCIAL PRODUCTION (P0 & P1 RESOLVED IN 41B/41C; P2/P3 & EXTERNAL GATES PENDING)**
Careflow HMS has a strong architectural foundation (multi-tenant MongoDB isolation, integer-paise financial ledger, FEFO pharmacy allocation, Resend transactional email with quota/webhook protection, Razorpay Test Mode, and a clean public website). **All 6 P0 security/integrity issues (`CF-AUDIT-001` to `CF-AUDIT-006`) were resolved in Phase 41B, and all 11 P1 workflow/runtime issues (`CF-AUDIT-007` to `CF-AUDIT-017`) were resolved in Phase 41C**, leaving P2/P3 hardening (Phase 41D) and external Meta/Razorpay onboarding before commercial hospital go-live.

---

## 2. Verified Working Systems
- **Public Website & Legal Pages:** Responsive across all 6 viewports (`48/48` checks, `0` overflow), SSR crawler-ready, Google Search Console verified, live HTTP `200` on Render staging.
- **Resend Email & Auth OTPs:** Verified domain (`notify.digiskyit.com`), live email OTP & ID recovery confirmed, Svix webhook returning `HTTP 200`, free-plan quota guard (`EmailQuotaUsage`) with critical auth priority.
- **Core Security Foundations:** `bcrypt` (cost 12), salted HMAC OTPs, `Helmet`, raw-body HMAC webhook checks, `0` production dependency vulnerabilities (`npm audit --omit=dev`).

---

## 3. Blockers to Commercial Deployment
1. **P0 Security & Integrity Fixes (`CF-AUDIT-001` to `CF-AUDIT-006`) — RESOLVED IN PHASE 41B:**
   - Doctor lab-booking search IDOR (`tests.js:109`) — fixed via `$and` composition.
   - Unverified legacy Patient Portal registration endpoint (`publicPortal.js:406`) — disabled (`403 OTP_VERIFICATION_REQUIRED`).
   - CSRF bypass when `Origin` and `Referer` are omitted (`app.js:124`) — fixed with strict `Origin`/`Referer` check.
   - Cross-patient `admissionId` linking on pharmacy dispensing (`prescriptions.js:292`) — fixed via `Admission` ownership check.
   - Staff JWT `issuer` verification & Patient `authVersion` revocation (`middleware/auth.js`, `Patient.js`) — implemented.
   - NoSQL query operator sanitization & mass-assignment fixes (`app.js`, `accounts.js`, `patients.js`, `tests.js`, `operations.js`, `generalInventory.js`) — implemented.
2. **P1 Broken Daily Workflows (`CF-AUDIT-007` to `CF-AUDIT-017`):**
   - Staff Directory edit/toggle/reset broken (`_id` vs `id`).
   - Accounts "To" date `ReferenceError`, `LedgerEntry` 2nd adjustment `E11000`, `/summary` ledger `0`.
   - Patient Portal empty revisit `ReferenceError` (`selectService`).
   - Nursing MAR KPI always `0` (`care.mar` vs `care.marTasks`), Doctor blocked from Nursing nav.
   - `PreviousHistoryPanel` broken deep-link `tabId` object; HR `activeHospitalId` & tab mismatches.
   - Inventory transfer/PO batch `E11000` collision; Dashboard `StockBatch.quantity` mismatch.
   - Discharge `requireBillingClearance` ignored.
3. **External & Infrastructure Blockers:**
   - **Meta WhatsApp:** Externally blocked awaiting Meta Business verification & template approval.
   - **Razorpay:** Currently in Test Mode; live merchant onboarding & live webhook testing pending.
   - **Render Free Tier:** Sleeps after 15 min inactivity; production requires an always-on worker/instance for reliable background notifications and reminders.
   - **Dedicated Test MongoDB (`HMS_TEST_MONGODB_URI`):** Full backend regression suite (`npm test --workspace=backend`) requires isolated replica-set test credentials.

