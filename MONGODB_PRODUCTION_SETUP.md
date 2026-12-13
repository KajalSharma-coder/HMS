# Careflow HMS — Production MongoDB Architecture & Cloud Deployment Guide

This document defines the permanent, production-grade MongoDB Atlas + Render deployment architecture for Careflow HMS.

---

## 1. Environment Isolation

Careflow HMS enforces strict database isolation across five environments via `HMS_DEPLOY_ENV` and `backend/src/config/dbSecurity.js`:

| Environment | `NODE_ENV` | `HMS_DEPLOY_ENV` | Target Database | Atlas Project / Cluster |
| :--- | :--- | :--- | :--- | :--- |
| **Local Development** | `development` | `development` | `careflow_hms_dev` | Non-production Atlas project (M0/M10) |
| **Local Demo** | `development` | `demo` | `careflow_hms_demo` | Isolated local MongoDB instance (`scripts/demo.mjs`) |
| **Automated Tests** | `test` | `test` | `careflow_hms_*_test` | Isolated local replica set (`HMS_TEST_MONGODB_URI`) |
| **Cloud Staging** | `production` | `staging` | `careflow_hms_staging` | Non-production Atlas project (M10 recommended) |
| **Cloud Production** | `production` | `production` | `careflow_hms_prod` | **Dedicated Production Atlas project & M10+ cluster** |

### Hard Runtime Guards
- `production` fails closed on startup if `HMS_ATLAS_URI` points to `careflow_hms_dev`, `careflow_hms_demo`, `careflow_hms_staging`, or any `*_test` database.
- `staging` (`NODE_ENV=production` + `HMS_DEPLOY_ENV=staging`) fails closed if `HMS_ATLAS_URI` points to `careflow_hms_prod`, `careflow_hms_dev`, or `careflow_hms_demo`.
- `development` and `demo` fail closed if configured to connect to `careflow_hms_prod` or `careflow_hms_staging`.
- `backend/src/scripts/seed.js` and `scripts/atlas-connect.mjs` refuse to execute in `staging` or `production`.

---

## 2. MongoDB Atlas Setup & Least-Privilege Users

### Dedicated Production Cluster
- Create a **separate Atlas Project** (e.g., `Careflow-HMS-Prod`) with a dedicated **M10 or higher** 3-node replica set for `careflow_hms_prod` (required for automated backups, Point-in-Time Recovery, and multi-document ACID transactions).
- Never host `careflow_hms_prod` and `careflow_hms_dev` in the same Atlas project or under the same database user.

### Least-Privilege Database Users
In **Atlas → Database Access → Add New Database User** (SCRAM-SHA-256 password auth):
1. **Application Runtime User** (e.g., `careflow_prod_app`):
   - **Built-in Role**: `readWrite` scoped **only** to `careflow_hms_prod` (never `atlasAdmin`, `root`, or `readWriteAnyDatabase`).
2. **Migration / Index Admin User** (e.g., `careflow_prod_migrator`, used only during controlled maintenance windows):
   - **Role**: `dbAdmin` scoped **only** to `careflow_hms_prod`.
3. **Staging Application User** (`careflow_staging_app`):
   - **Role**: `readWrite` scoped **only** to `careflow_hms_staging`.

---

## 3. Cloud Networking (Render + Atlas IP Access List)

- **Never** add `0.0.0.0/0` to Atlas Network Access.
- **Never** set `ATLAS_PROJECT_ID`, `ATLAS_CLIENT_ID`, `ATLAS_CLIENT_SECRET`, or `ATLAS_ALLOWLIST_TTL_HOURS` on Render (those are strictly for local development `npm run atlas:connect`).

### Render Staging
1. Open **Render Dashboard → your Staging Web Service → Connect → Outbound**.
2. Copy the documented outbound IPv4 CIDR ranges shown for your service region.
3. In the **Non-Production Atlas Project → Network Access**, add **only** those documented Render outbound IP ranges with comment `Render Staging Outbound`.

### Render Production
- Use **Render Static Outbound IP addresses** (or dedicated VPC Peering / AWS PrivateLink on Atlas M10+ with Render Private Networking / Pro+ plan) so production traffic originates from dedicated, verified static egress IPs rather than shared dynamic pools.
- Allowlist only the verified production egress CIDRs in `Careflow-HMS-Prod → Network Access`.

---

## 4. Connection Security & Pooling

Enforced automatically by `backend/src/config/dbSecurity.js` and `backend/src/config/db.js`:
- **Protocol & TLS**: Staging and Production require `mongodb+srv://` with valid TLS certificates and hostname verification. `tlsAllowInvalidCertificates`, `tlsAllowInvalidHostnames`, `tlsInsecure`, and `tls=false`/`ssl=false` are rejected at startup.
- **Transaction & Write Safety**: `retryWrites: true`, `w: 'majority'`, `readConcern: { level: 'majority' }`, `bufferCommands: false`, `autoIndex: false` (in `staging` and `production`).
- **Connection Pooling Defaults**:
  - `maxPoolSize`: `20` (production) / `10` (staging)
  - `minPoolSize`: `2` (production) / `0` (staging)
  - `maxConnecting`: `4`
  - `maxIdleTimeMS`: `60000`
  - `serverSelectionTimeoutMS`: `8000`
  - `connectTimeoutMS`: `10000`
  - `socketTimeoutMS`: `45000`
  - `waitQueueTimeoutMS`: `10000`
- **Multi-Instance Scaling Formula**:
  `total_connections <= (Render instances × HMS_DB_MAX_POOL_SIZE) + admin_headroom`
  Keep total connections comfortably below your Atlas tier limit (e.g., M10 supports 1,500 connections; 4 instances × 20 = 80 connections).

---

## 5. Health, Readiness & Automatic Recovery

- **Liveness** (`GET /api/v1/health`): Returns `200 OK` if the Node/Express process is up. Configured as `healthCheckPath: /api/v1/health` in `render.yaml` to prevent Render from restart-looping during brief Atlas primary elections.
- **Readiness** (`GET /api/v1/health/ready`): Returns `200 OK` when Mongoose `readyState === 1`, or `503 Service Unavailable` with sanitized `failureCategory` when disconnected. All DB-dependent `/api/v1/*` routes return `503` while disconnected.
- **Authorized Diagnostics** (`GET /api/v1/health/db-diagnostics`): Requires authenticated `super_admin` or `hospital_admin`; reports topology RTT, reconnect counts, transaction support, and deployment environment without exposing URIs or secrets.
- **Transient Recovery**: Driver reconnection + bounded exponential backoff with jitter (`5s` → `120s` cap) automatically restores workers and readiness after temporary network/election events, while stopping immediately on permanent configuration/auth errors.

---

## 6. Environment Variables (Render)

Use `.env.staging.example` and `.env.production.example` as templates.
- Do **not** set `HMS_DNS_SERVERS` on Render unless Render support/diagnostics specifically prove platform DNS is failing SRV lookups.
- Do **not** copy local `JWT_SECRET`, `COOKIE_NAME`, `HMS_ATLAS_URI`, or `SMTP_*` values into production.
- Keep `RAZORPAY_MODE=test` until live merchant KYC, webhook HTTPS endpoint, and live reconciliation are signed off.

---

## 7. Backups, Disaster Recovery & Controlled Index Migrations

- **Atlas Backups (Production M10+)**:
  - Enable **Cloud Backups** with daily snapshots (retained 30 days) and **Continuous Cloud Backup / Point-in-Time Recovery (PITR)** (7-day oplog window).
  - Target **RPO ≤ 5 minutes** (PITR), **RTO ≤ 30 minutes**.
  - Encryption at rest is enabled by default via Atlas; restrict backup download/restore permissions to Atlas Organization Owners only. Never store unencrypted dumps in GitHub or public storage.
- **Restore Testing**: Periodically restore a production snapshot into an **isolated non-production cluster** and verify `Hospital`, `Patient`, `Payment`, and `LedgerEntry` counts and checksums.
- **Controlled Index Migrations**: Because `autoIndex` is `false` in `staging`/`production`, run `syncIndexes()` explicitly during maintenance windows using the `careflow_prod_migrator` (`dbAdmin`) user, never automatically on web server boot.

---

## 8. Zero-Downtime Credential Rotation

1. Create a new database user (e.g., `careflow_prod_app_v2`) in Atlas with identical `readWrite` on `careflow_hms_prod`.
2. Update `HMS_ATLAS_URI` in Render Dashboard and trigger a rolling deploy.
3. Verify `/api/v1/health/ready` returns `200` and `/api/v1/health/db-diagnostics` shows `connected: true`.
4. Delete the old database user (`careflow_prod_app_v1`) in Atlas.

---

## 9. One-Time Deployment Checklist (Manual Owner Actions)

- [ ] Create dedicated **Production Atlas Project & M10+ Cluster** (`careflow_hms_prod`).
- [ ] Create least-privilege `careflow_prod_app` (`readWrite` on `careflow_hms_prod`) and `careflow_staging_app` (`readWrite` on `careflow_hms_staging`).
- [ ] Enable **Cloud Backups + PITR** on the Production M10+ cluster.
- [ ] Configure **Render Outbound IPs** (Staging: `Connect > Outbound` CIDRs; Production: Static Outbound IP / Private Networking) in Atlas Network Access.
- [ ] Set environment variables in Render from `.env.staging.example` / `.env.production.example` (excluding `ATLAS_*` admin keys and `HMS_DNS_SERVERS`).
- [ ] Verify `/api/v1/health`, `/api/v1/health/ready`, and authenticated `/api/v1/health/db-diagnostics` after deploy.
- [ ] Run an isolated non-production backup restore drill and record date & verification result.

