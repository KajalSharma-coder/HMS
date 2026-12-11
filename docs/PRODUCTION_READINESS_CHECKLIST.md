# Careflow HMS — Production Readiness Checklist (Phase 25)

## A. Completed & Verified Internal Controls
- [x] **Multi-hospital tenant isolation** verified across OPD, IPD, Lab, Pharmacy, Accounts, HR, and Patient Portal (`119/119` backend tests passing).
- [x] **Authentication & CSRF protection**: `httpOnly` session cookies, `STRICT_JWT_CHECK: true` in production, `Origin`/`Referer` CSRF validation, `helmet` headers, strict `cors`.
- [x] **Database readiness & resilience**: `/api/v1/health` and `/api/v1/health/ready` implemented; `/api/v1` fails closed (`503`) when `mongoose.connection.readyState !== 1`; `npm run doctor` diagnostics available.
- [x] **Financial integrity**: Integer paise arithmetic, server-authoritative pricing, idempotency keys, append-only ledger/adjustments, atomic bed allocation/release.
- [x] **Zero production npm vulnerabilities** (`npm audit --omit=dev` clean) and clean production frontend build (`vite build`).

## B. Remaining Pre-Production Action Items
- [ ] **P1 — Persistent Storage for Hospital Branding**: Attach a Render persistent `disk:` mount (or S3-compatible object storage) for uploaded hospital branding images in `render.yaml` so assets survive container restarts.
- [ ] **P1 — Static Outbound IP & MongoDB Atlas Allowlist**: Deploy with a static outbound egress IP (per `DEPLOYMENT_STATIC_IP.md`) and restrict MongoDB Atlas Network Access to that IP only.
- [ ] **P1 — HTTPS Domain & Production Secrets**: Configure custom HTTPS domain, rotate `JWT_SECRET` / `PATIENT_PORTAL_JWT_SECRET` / `NOTIFICATION_ENCRYPTION_KEY`, and verify `NODE_ENV=production`.
- [ ] **P1 — Backup & Restore Verification**: Enable automated MongoDB Atlas snapshots and execute a documented point-in-time restore drill before onboarding real patient data.
- [ ] **P2 — Staff UAT & External Integrations**: Complete external integration onboarding (see `EXTERNAL_INTEGRATIONS_CHECKLIST.md`) and conduct role-by-role UAT with hospital staff.

