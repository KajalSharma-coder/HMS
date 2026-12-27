# Phase 47 — Final Verification & External Approval Gate

**Phase:** 47 — External Integration Readiness, Client Configuration & Final Integration Security  
**Baseline Commit:** `fc76cae`  
**Status:** Verified on isolated test/mocked infrastructure; Live Razorpay & Live Meta WhatsApp remain disabled pending external approvals.

---

## 1. Code & Utility Changes

1. `staging-module-indexes.ps1`: Added `scheduler` (`SchedulerLock` -> `schedulerlocks`, unique `lockKey` index) with `DryRun` and `Apply` support.
2. `backend/src/routes/hospitals.js`: Updated `GET /api/v1/hospitals/system-status` to:
   - Explicitly project only non-secret `settings.notifications.whatsappBusiness` subfields (preventing `encryptedAccessToken` exposure even when selecting parent objects).
   - Report accurate readiness states (`connected`, `test_mode`, `verification_pending`, `approval_required`, `live`, `not_configured`, `configuration_error`, `disabled`, `configured`) across Database, Email (`resend` / `gmail_api` / `smtp`), Hospital Razorpay, Multi-Tenant WhatsApp Business, Persistent Storage, and Web Push.
3. `frontend/src/components/admin/SystemStatusPanel.jsx`: Added badge styles/labels for all readiness states.
4. `backend/test/phase47.integrationSecurity.test.js`: Added tests for `SchedulerLock` lease recovery & `runKey` idempotency, `system-status` readiness states, zero secret leakage, tenant isolation, and forged Resend webhook rejection.

---

## 2. Verification Matrix (Post-Edit)

| Check | Command / Target | Result |
|---|---|---|
| **Full Backend Regression** | `npm.cmd test --workspace=backend` (`hmsP7`, `careflow_hms_phase7_test`) | **271 / 271 passed** (`30` suites, `0` failed, `0` cancelled, `0` skipped) |
| **Phase 47 Security Suite** | `backend/test/phase47.integrationSecurity.test.js` | **3 / 3 passed** |
| **Frontend Tests** | `npm.cmd test --prefix frontend` | **13 / 13 passed** (`0` failed, `0` skipped) |
| **Frontend Lint** | `npm.cmd run lint --prefix frontend` (`oxlint`, 98 files) | **0 errors, 39 warnings** |
| **Production Build** | `npm.cmd run build --prefix frontend` | **Passed** (`2,960` modules, `4.42s`) |
| **Playwright Audit** | `phase44_playwright_audit.mjs` (`360px`–`1920px` + Super Admin + Hospital Admin) | **8 / 8 passed**, `overflow: false`, `0` errors |
| **PowerShell Syntax** | `staging-module-indexes.ps1` | **SYNTAX OK** |

---

## 3. Remaining External Operator Steps

1. Apply `scheduler` index on staging when ready: `.\staging-module-indexes.ps1 -Module scheduler -Mode DryRun` then `-Mode Apply`.
2. Complete production infrastructure provisioning & `.\prod-index-migrate.ps1 -Mode Apply` (Phase 46).
3. Complete Google OAuth `gmail.send` verification if enabling `EMAIL_PROVIDER=gmail_api` (Resend `notify.digiskyit.com` is primary).
4. Complete Meta Business / App Review for Embedded Signup & live WhatsApp before enabling `WHATSAPP_DELIVERY_MODE=live`.
5. Enable `RAZORPAY_LIVE_ENABLED=true` / `DIGISKY_RAZORPAY_LIVE_ENABLED=true` only after live keys, webhook secrets, and hospital merchant routing are verified in production.

