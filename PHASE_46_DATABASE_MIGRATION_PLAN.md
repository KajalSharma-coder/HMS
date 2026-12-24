# Phase 46 — Production Database & Index Migration Plan

**Target Database:** `careflow_hms_prod` (MongoDB Atlas M10+ Replica Set)  
**Isolated Siblings:** `careflow_hms_staging` (staging), `careflow_hms_phase7_test` (local CI/test), `careflow_hms_dev` (local dev)

---

## 1. Least-Privilege Database Access & Network Security
- **Dedicated User:** Create `careflow_prod_app` in MongoDB Atlas with `readWrite` scoped **exclusively** to `careflow_hms_prod` (never `atlasAdmin` or `readWriteAnyDatabase`).
- **IP Access List:** Restrict Atlas Network Access to static outbound NAT/egress IPs of the production hosting service (never `0.0.0.0/0` in production).
- **TLS & Connection Pooling:** Enforced by `backend/src/config/dbSecurity.js`:
  - `mongodb+srv://` required in `production`.
  - `tlsAllowInvalidCertificates`, `tlsAllowInvalidHostnames`, `tlsInsecure`, `tls=false` are rejected at startup.
  - `autoIndex: false` in production (`buildMongooseConnectOptions`), `maxPoolSize: 20`, `minPoolSize: 2`, `w: 'majority'`, `readConcern: 'majority'`.

---

## 2. Schema Index Initialization & Safe Migration Policy
- **Additive-Only Rule:** Never run `syncIndexes()` (`--sync`) in production. Always use `prod-preflight.ps1` and `prod-index-migrate.ps1` (`createIndexes()` on models with missing indexes only).
- **Interactive Guard:** `prod-index-migrate.ps1 -Mode Apply` requires typing `YES, APPLY INDEXES TO careflow_hms_prod` and verifies `mongoose.connection.db.databaseName === 'careflow_hms_prod'` before creating any index.
- **Historical Data Hygiene:** Because `careflow_hms_prod` starts as a clean production database (never cloned from `careflow_hms_staging`), legacy staging backfill scripts (`migrateLabSlotIndex41d.js`, `migrateLedgerIndex41c.js`, `reconcileAmc43d9.js`) are **not** required on initial creation; all partial unique indexes (`LedgerEntry`, `TestBooking`, `SaasServiceAgreement`) are created cleanly up front.

---

## 3. Ongoing Database Monitoring
- `GET /api/v1/health/db-diagnostics` (Super Admin / Hospital Admin only) exposes sanitized connection counts, reconnect counts, last failure category, and transaction support without exposing URIs or credentials.
- Monitor Atlas metrics for: connections % of tier limit, replication lag (`< 1s`), query execution time / collection scans, and storage utilization.

