# Phase 47 — External Integration Readiness & Security Summary

**Baseline:** Commit `fc76cae` + Phase 47 integration readiness & scheduler index closure  
**Policy:** Live Razorpay and Live Meta WhatsApp remain **disabled** until explicit commercial/Meta approval.

---

## 1. Integration Readiness Matrix

| Integration | Scope | Readiness States Supported | Current Default / Gate |
|---|---|---|---|
| **MongoDB (`careflow_hms_prod` / `staging`)** | Platform | `connected`, `configuration_error` | `dbSecurity.js` enforces strict DB + TLS isolation |
| **Resend Email (`notify.digiskyit.com`)** | Platform | `connected`, `configured`, `disabled`, `not_configured`, `configuration_error` | Primary transactional email & OTP provider; Svix webhook verified |
| **Gmail API OAuth (`gmail.send`)** | Platform (optional) | `configured`, `disabled`, `not_configured` | Optional fallback; Google OAuth verification pending |
| **Hospital Razorpay (Patient Billing)** | Per-Hospital | `test_mode`, `approval_required`, `live`, `disabled`, `not_configured`, `configuration_error` | Test Mode (`rzp_test_*`); Live requires `RAZORPAY_LIVE_ENABLED=true`, `HMS_DEPLOY_ENV=production`, `liveApproved=true`, and merchant routing |
| **DIGISKY SaaS Razorpay** | Platform | `test_mode`, `live`, `not_configured` | Separate `DIGISKY_RAZORPAY_*` keys & webhook isolation |
| **WhatsApp Business (Meta Cloud API)** | Per-Hospital | `not_configured`, `verification_pending`, `approval_required`, `connected`, `live`, `configuration_error`, `disabled` | Requires dedicated `WHATSAPP_CREDENTIAL_KEY`, Meta WABA verification, `liveApproved=true`, and `WHATSAPP_DELIVERY_MODE=live` |
| **Persistent Object Storage (S3 / R2)** | Platform / Tenant | `connected`, `configured`, `not_configured` | Cloud runtimes fail closed without S3/R2 bucket credentials |
| **Distributed Scheduler (`SchedulerLock`)** | Platform | `locked`, `released`, `already_executed_for_run_key` | `staging-module-indexes.ps1 -Module scheduler` + `prod-index-migrate.ps1` |

---

## 2. Phase 46 Scheduler Index Closure
- Added `scheduler` (`SchedulerLock` -> `schedulerlocks`, unique `lockKey` index) to `staging-module-indexes.ps1` (`DryRun` and `Apply`).
- Verified `prod-index-migrate.ps1` covers all models in `backend/src/models/`, including `SchedulerLock.js`.
- Verified expired lease takeover (`lockedUntil <= now`) and duplicate `runKey` rejection in `backend/test/phase47.integrationSecurity.test.js`.

---

## 3. Security & Credential Isolation
- `GET /api/v1/hospitals/system-status` explicitly projects only non-secret `whatsappBusiness` status fields (never `encryptedAccessToken`) and enforces tenant scope for `hospital_admin`.
- All webhook endpoints (`Resend`, `Razorpay` patient & SaaS, `Meta WhatsApp`) validate raw-body cryptographic signatures and reject replay/forged payloads.

