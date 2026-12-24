# Phase 46 — Production Deployment & Rollback Runbook

**Pre-Condition:** All code changes verified on `origin/main` with passing backend, frontend, lint, and build gates.

---

## 1. Pre-Deployment Checklist
1. Confirm `git status` is clean and target commit hash is tagged/recorded.
2. Run read-only configuration audit in target environment shell:
   ```powershell
   npm run config:check -- --strict
   ```
3. Run read-only production database preflight (against `$prodUri` -> `careflow_hms_prod`):
   ```powershell
   .\prod-preflight.ps1
   ```

---

## 2. Database Index Initialization (First Deploy / Schema Changes)
1. Dry-run index audit:
   ```powershell
   .\prod-index-migrate.ps1 -Mode DryRun
   ```
2. Apply missing schema indexes (requires explicit interactive confirmation `YES, APPLY INDEXES TO careflow_hms_prod`):
   ```powershell
   .\prod-index-migrate.ps1 -Mode Apply
   ```
3. Re-run `.\prod-preflight.ps1` and confirm `missingIndexes: []` and `mismatchedIndexes: []`.

---

## 3. Application Build & Deploy
1. **Build:** `npm ci && npm run build` (produces `frontend/dist`).
2. **Start:** `npm start` (`node backend/src/server.js`).
3. **Verify Liveness & Readiness:**
   - `GET https://<prod-domain>/api/v1/health` -> HTTP `200` (`status: "ok"`)
   - `GET https://<prod-domain>/api/v1/health/ready` -> HTTP `200` (`status: "ready"`, `database.connected: true`, `readyState: 1`, expected `commit`)
4. **Provision Initial Super Admin (First Deploy Only):**
   ```powershell
   node backend/src/scripts/provisionSuperAdmin.js
   ```
   Rotate temporary password immediately upon first login.

---

## 4. Post-Deployment Smoke Checks
1. Public landing page & pricing load over HTTPS without console errors.
2. Super Admin login succeeds; `GET /api/v1/health/db-diagnostics` returns `readyState: 1` and `txSupported: true`.
3. `GET /api/v1/scheduler/status` (with `X-Scheduler-Token`) returns HTTP `200` and healthy memory/DB metrics.
4. Keep `RAZORPAY_LIVE_ENABLED=false`, `DIGISKY_RAZORPAY_LIVE_ENABLED=false`, and `WHATSAPP_DELIVERY_MODE=disabled` until explicit commercial/Meta sign-off.

---

## 5. Rollback Procedure
1. **Application Rollback:** In Render (or target PaaS), trigger **Rollback to Previous Known-Good Deployment** (zero schema destructiveness since `prod-index-migrate.ps1` is additive-only and never runs `--sync`).
2. **Database Rollback:** Restore from the latest verified AES-256-GCM encrypted backup archive into an isolated recovery database first, validate document counts, and promote only after verification.
3. **Feature Kill-Switches (Immediate Mitigation without Redeploy):**
   - Set `RAZORPAY_LIVE_ENABLED=false` / `DIGISKY_RAZORPAY_LIVE_ENABLED=false` to halt live payment capture.
   - Set `WHATSAPP_DELIVERY_MODE=disabled` to halt outbound WhatsApp dispatch.

