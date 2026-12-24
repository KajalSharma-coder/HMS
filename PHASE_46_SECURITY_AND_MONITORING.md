# Phase 46 — Security, Domain, Monitoring & Operational Reliability

---

## 1. Domain, HTTPS, CORS, Cookies & Webhook Architecture
*(Proposed under existing DIGISKY business domain, subject to operator DNS approval — no DNS changes executed automatically.)*

- **Primary Production Origin:** `https://hms.digiskyit.com` (CNAME/ALIAS to hosting provider TLS endpoint).
- **Email Sending Domain:** `notify.digiskyit.com` (existing verified Resend DKIM + SPF/CNAME records).
- **CORS & Cookies:**
  - `ALLOWED_ORIGINS=https://hms.digiskyit.com` (strict HTTPS allowlist; unknown origins rejected with HTTP `403`).
  - `trust proxy = 1`, `HttpOnly`, `Secure`, `SameSite=Lax` (or `None` if cross-origin) cookies.
- **Content Security Policy (`helmet` in `app.js`):**
  - `defaultSrc: ['self']`, `scriptSrc`/`connectSrc`/`frameSrc` scoped to `'self'` and `https://*.razorpay.com`.
- **External Callback & Webhook URLs:**
  - Google OAuth callback: `https://hms.digiskyit.com/api/v1/auth/google/callback`
  - Resend webhook: `https://hms.digiskyit.com/api/v1/notifications/webhooks/resend`
  - Razorpay patient webhook: `https://hms.digiskyit.com/api/v1/accounts/webhooks/razorpay`
  - Razorpay SaaS webhook: `https://hms.digiskyit.com/api/v1/saas/webhooks/razorpay`
  - WhatsApp Cloud API webhook: `https://hms.digiskyit.com/api/v1/notifications/webhooks/whatsapp`

---

## 2. Monitoring & Alerting Endpoints
| Signal | Endpoint / Source | Auth | Key Metrics |
|---|---|---|---|
| **API Liveness** | `GET /api/v1/health` | Public | HTTP `200`, `status: "ok"` |
| **API & DB Readiness** | `GET /api/v1/health/ready` | Public | HTTP `200`/`503`, `readyState: 1`, `commit` |
| **DB Diagnostics** | `GET /api/v1/health/db-diagnostics` | `super_admin` / `hospital_admin` | Connect/reconnect/disconnect counts, failure category, `txSupported` |
| **Operational Snapshot** | `GET /api/v1/scheduler/status` | `super_admin` or `X-Scheduler-Token` | Uptime, RSS/heap MB, DB state, queued/failed notifications, lock states |
| **Distributed Maintenance** | `POST /api/v1/scheduler/run` | `super_admin` or `X-Scheduler-Token` | Notification retries, subscription expiry, AMC reminders, stale payment scan |
| **Backup Tick** | `POST /api/v1/backup/schedule/run` | `super_admin` or `X-Backup-Scheduler-Token` | Scheduled encrypted backup execution & missed-window detection |

---

## 3. Log Sanitization & Incident Troubleshooting
- **Zero-PHI / Zero-Secret Logging:** `db.js` (`sanitizeMessage`) strips `mongodb+srv://` credentials, Atlas hostnames, and IPs. `X-Request-Id` is attached to every response for log correlation without logging tokens, passwords, or patient diagnoses.
- **Incident Quick-Triage:**
  - `503 database_unavailable`: Check `GET /api/v1/health/ready` `failureCategory` (`atlas_ip_allowlist_or_timeout`, `incorrect_username_or_password`, `environment_mismatch`).
  - `503 STORAGE_NOT_CONFIGURED`: Verify `FILE_STORAGE_PROVIDER` and bucket credentials.
  - `401/403` on webhooks: Verify `RESEND_WEBHOOK_SECRET`, `RAZORPAY_*_WEBHOOK_SECRET`, or Meta app secret raw-body signature configuration.

