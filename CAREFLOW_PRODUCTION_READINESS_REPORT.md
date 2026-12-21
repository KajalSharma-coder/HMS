# Careflow HMS — Production Readiness Report

**Assessment Date:** December 20, 2026  
**Baseline Commit:** `4d8c410` → Phase 41F.5 Insurance, TPA, Cashless & Claims Management  

---

## 1. Overall Readiness Verdict: **STAGING-READY / PRE-COMMERCIAL (P0–P3 RESOLVED, 189/189 BACKEND TESTS, 4 NEW HOSPITAL MODULES COMPLETE)**
Careflow HMS has a strong architectural foundation (multi-tenant MongoDB isolation, integer-paise financial ledger, FEFO pharmacy allocation, Resend transactional email with quota/webhook protection, Razorpay Test Mode, Emergency, Radiology, Operation Theatre, Blood Bank, Insurance & TPA Management, and an accessible public website). **All 6 P0 security issues (41B), 11 P1 workflow issues (41C), 13 P2 reliability/consistency issues (41D), 7 of 8 P3 items (41E), staging DB migrations (`41F.0`), Emergency (`41F.1`, 11 indexes live), Radiology (`41F.2`, 20 indexes live), Operation Theatre (`41F.3`, 17 indexes live), Blood Bank (`41F.4`, 32 indexes live, clinical gate enforced), and Insurance & TPA (`41F.5`, `189/189` backend tests, `0` axe violations across all 7 roles)** are implemented, leaving operator execution of `staging-module-indexes.ps1 -Module insurance`, deferred Cloudflare R2 storage, optional Phase 41F.6 Backup & Restore, clinical/regulatory/Blood Bank licensing, and external insurer/Meta/Razorpay onboarding before commercial hospital go-live.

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
   - **Razorpay (Phase 43 Implemented):** Dual Test/Live gateway architecture, `rzp_test_`/`rzp_live_` key-prefix validation, environment isolation (Live Mode blocked on staging/dev/test), multi-tenant merchant routing (`linked_account_route` / `direct_merchant`), fee/settlement tracking, and 7-event HMAC webhook verification are implemented and verified (**28/28** targeted/affected backend tests, **216/216** total across 53 files). Staging remains strictly in Test Mode; production Live Mode activation is operator-gated (`RAZORPAY_LIVE_ENABLED=true`, live keys, live webhook secret, and per-hospital `liveApproved` + `merchantAccountId`).
   - **Render Free Tier:** Sleeps after 15 min inactivity; production requires an always-on worker/instance for reliable background notifications and reminders.
   - **Dedicated Test MongoDB (`HMS_TEST_MONGODB_URI`):** Full backend regression suite (`npm test --workspace=backend`) requires isolated replica-set test credentials.
   - **External Backup Object Storage (S3/R2) & Unattended Scheduler:** Deferred by operator; Phase 41F.6/44A backup/DR control plane, lease-fenced worker recovery, AES-256-GCM archive encryption (`CFBK1`), Unicode Devanagari/INR PDF & XLSX/CSV/JSON exports, and `staging-backup-drill.ps1` local restore drill are verified, while `BackupSchedule.enabled` remains `false` until private bucket credentials are provisioned.
   - **Phase 44A / 44B.0 Pre-Commercial Acceptance:** **209/209** backend tests (52 files), **13/13** frontend tests, `0` lint errors, `0` prod audit vulnerabilities, and **10/10** Playwright + `@axe-core/playwright` scenarios (`0` critical/serious violations, visual Devanagari PDF verified) passed. See `PHASE_44B0_ZERO_COST_ACCEPTANCE_REPORT.md`, `CAREFLOW_COMMERCIAL_LAUNCH_GO_NO_GO_MATRIX.md`, and `CAREFLOW_OPERATOR_FINAL_ACTION_CHECKLIST.md`.

