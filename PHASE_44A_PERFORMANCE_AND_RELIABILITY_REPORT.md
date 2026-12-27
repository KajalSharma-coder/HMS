# PHASE 44A — Performance & Reliability Report

## 1. Measured API Response Times & Payload Sizes (Isolated `hmsP7`, Synthetic Data)
Measured via `phase44a.acceptance.test.js`:

| Operation | Endpoint | Measured Time (ms) | Payload Size (bytes) | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Staff Login** | `POST /api/v1/auth/login` | `104 ms` | `3,679 B` | 200 |
| **Dashboard Summary** | `GET /api/v1/dashboard/stats` | `130 ms` | `3,208 B` | 200 |
| **Unicode Patient Search** | `GET /api/v1/patients?search=राम` | `11 ms` | `467 B` | 200 |
| **Appointments Query** | `GET /api/v1/appointments` | `8 ms` | `98 B` | 200 |
| **Financial Summary** | `GET /api/v1/accounts/summary` | `18 ms` | `390 B` | 200 |
| **Unicode PDF Export** | `POST /api/v1/backup/exports` (`pdf`) | `159 ms` | `626 B` (job metadata) | 201 |

## 2. Reliability & Observability Controls Verified
- **Liveness & Readiness:** `/api/v1/health` (`200`), `/api/v1/health/ready` (`200` when `readyState === 1`, `503` when disconnected).
- **Request Correlation:** `X-Request-Id` header attached to every API response and `requestId` included in structured error responses.
- **Database Indexes:** All **126** new-module indexes across Emergency (11), Radiology (20), Operation Theatre (17), Blood Bank (32), Insurance (30), and Backup/Export (16) verified.
- **Concurrency Safety:** Atomic `findOneAndUpdate` locking for Lab slots, OT cross-theatre resources, Blood Bank parent/child units, Insurance canonical `Invoice` + `bankReference`, and Backup retention + lease-fenced worker recovery.

*Note: Local synthetic measurements verify baseline query efficiency and index usage; they do not represent production load-testing or uptime SLA guarantees.*

