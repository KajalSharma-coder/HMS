# Phase 46 — Production Go-Live Checklist & Release Gate

**Status:** Infrastructure architecture, scripts, and verification tests prepared. **Production launch remains gated on external operator provisioning & approvals below.**

---

## 1. Automated Verification Completed (Local Isolated `hmsP7` & Mocks)
- [x] `dbSecurity.js` enforces strict separation between `careflow_hms_dev`, `careflow_hms_phase7_test`, `careflow_hms_staging`, and `careflow_hms_prod`.
- [x] `scripts/check-prod-config.mjs --strict` validates all required production keys and redacts all secrets.
- [x] `prod-preflight.ps1` and `prod-index-migrate.ps1` syntax-validated (`DryRun` + explicit `Apply` confirmation guard).
- [x] `persistentStorage.js` fails closed in production without S3/R2 and enforces tenant-scoped keys.
- [x] `backupCrypto.js` AES-256-GCM encryption/decryption and tamper detection verified.
- [x] `POST /api/v1/scheduler/run` & `GET /api/v1/scheduler/status` verified for timing-safe token auth, distributed lock concurrency (`Promise.all`), idempotent `runKey`, and sanitized metrics.
- [x] Frontend `oxlint` (`0` errors), Vite production build, and `13/13` frontend tests passed.

---

## 2. External Operator Actions Required Before Production Go-Live
1. **Provision MongoDB Atlas Production Database:** Create `careflow_hms_prod` and least-privilege user `careflow_prod_app` (`readWrite` on `careflow_hms_prod` only); restrict Atlas IP allowlist to production egress IPs; rotate any previously exposed dev/staging credentials.
2. **Provision Private Object Storage (R2 / S3):** Create private `FILE_STORAGE_BUCKET` and separate `BACKUP_S3_BUCKET` with dedicated IAM credentials.
3. **Provision Production Compute & Domain:** Configure Render (or equivalent) production service with all secrets from `PHASE_46_ENVIRONMENT_CONFIGURATION.md`, custom domain (`https://hms.digiskyit.com`), and DNS/HTTPS verification.
4. **Run Guarded Production Preflight & Index Initialization:**
   - `npm run config:check -- --strict`
   - `.\prod-preflight.ps1`
   - `.\prod-index-migrate.ps1 -Mode Apply`
5. **Provision Initial Super Admin & Verify Health:** Run `provisionSuperAdmin.js`, verify `GET /api/v1/health/ready`, and execute a synthetic backup + isolated restore drill.
6. **Explicit Commercial / Messaging Activation (Only When Authorized):**
   - Keep `RAZORPAY_LIVE_ENABLED=false` and `DIGISKY_RAZORPAY_LIVE_ENABLED=false` until live Razorpay keys & webhook secrets are configured and verified.
   - Keep `WHATSAPP_DELIVERY_MODE=disabled` until Meta Business verification is approved.
   - Keep Blood Bank clinical activation gated until formal hospital clinical/licensing sign-off.

