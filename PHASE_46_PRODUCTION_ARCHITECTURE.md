# Phase 46 — Production Infrastructure & Hosting Architecture

**Baseline:** Commit `64fe45c` + Phase 46 readiness & scheduler additions  
**Scope:** Production hosting topology, environment separation, database, object storage, background execution, scaling, and trade-offs (without purchasing or activating paid infrastructure).

---

## 1. Strict Four-Environment Separation

| Environment | `NODE_ENV` | `HMS_DEPLOY_ENV` | MongoDB Database | Enforcement Mechanism |
|---|---|---|---|---|
| **Local Development** | `development` | `development` | `careflow_hms_dev` | `dbSecurity.js` rejects `careflow_hms_staging` and `careflow_hms_prod` |
| **Isolated Automated Test** | `test` | `test` | `careflow_hms_phase7_test` (`hmsP7` replica set) | `testTarget.js` + `test/guard.js` reject dev/staging/prod DBs |
| **Staging** | `production` | `staging` | `careflow_hms_staging` (Atlas `mongodb+srv://`) | `dbSecurity.js` requires `careflow_hms_staging` + TLS |
| **Production** | `production` | `production` | `careflow_hms_prod` (Atlas `mongodb+srv://`) | `dbSecurity.js` requires `careflow_hms_prod` + TLS |

- **Zero Staging Data Copy:** Synthetic staging hospitals (`CAREFLOW-DEMO`, `CAREFL-5233`), test Razorpay payments, and test agreements must **never** be copied into `careflow_hms_prod`. Production initializes clean with `admin:provision` and `prod-index-migrate.ps1`.

---

## 2. Production Hosting Architecture

### 2.1 Recommended Topology (Option A — Single-Region Managed PaaS + Atlas + R2/S3)
- **Web & API Service (Render Standard+ or equivalent):**
  - Serves the Vite-built React SPA (`frontend/dist`) and Express REST API (`backend/src/server.js`) over TLS on a single custom origin (`https://hms.digiskyit.com`, subject to operator domain approval).
  - Eliminates cross-origin cookie/CORS complexity while supporting `trust proxy = 1` and HTTP-only `Secure` cookies.
  - **Health & Readiness:** `/api/v1/health` (liveness, HTTP 200) and `/api/v1/health/ready` (DB `readyState === 1` check, HTTP 200/503).
  - **Graceful Shutdown:** `SIGINT` / `SIGTERM` stops background intervals, closes the HTTP server to drain in-flight requests, and disconnects Mongoose cleanly.
- **Database (MongoDB Atlas Dedicated / M10+ Replica Set):**
  - `mongodb+srv://` with TLS 1.2+, connection pooling (`maxPoolSize: 20`, `minPoolSize: 2`), `w: 'majority'`, `readConcern: 'majority'`, `autoIndex: false`.
- **Private Object Storage (Cloudflare R2 or AWS S3):**
  - Private bucket for medical documents (`FILE_STORAGE_BUCKET`) + separate private bucket/prefix for encrypted backups (`BACKUP_S3_BUCKET`) with dedicated IAM credentials.
- **External Scheduler (GitHub Actions Cron / Cloudflare Workers Cron / Render Cron):**
  - Calls `POST /api/v1/backup/schedule/run` and `POST /api/v1/scheduler/run` using timing-safe `X-Backup-Scheduler-Token` / `X-Scheduler-Token` headers.

### 2.2 Alternative Hosting Comparison

| Option | Pros | Trade-Offs |
|---|---|---|
| **Render Standard + Atlas + R2** *(Recommended initial)* | Existing `render.yaml`, zero-downtime deploys, instant rollback, no egress fees on R2 | Render free tier sleeps; Standard plan required for always-on clinical SLAs |
| **AWS ECS Fargate / EC2 + DocumentDB/Atlas + S3** | VPC private networking, fine-grained IAM roles | Higher ops complexity and fixed baseline cost |
| **Cloudflare Pages (Frontend) + Dedicated Node API** | Edge CDN caching for static assets | Requires explicit cross-origin cookie & CORS tuning (`ALLOWED_ORIGINS`) |

---

## 3. Horizontal Scaling & Multi-Instance Compatibility
- **Stateless Auth:** JWTs + DB-backed `tokenVersion` / `portalAuthVersion` allow multiple API replicas behind a load balancer without sticky sessions.
- **Distributed Scheduler Locks:** `SchedulerLock` (`lockKey` unique index + `lockedUntil` lease) and `BackupJob` active-job locking prevent duplicate cron execution across multiple instances.
- **Atomic Financial & Inventory Concurrency:** MongoDB replica-set transactions protect ledger entries, lab slot reservations, OT resources, blood units, pharmacy dispensing, and SaaS settlements.

