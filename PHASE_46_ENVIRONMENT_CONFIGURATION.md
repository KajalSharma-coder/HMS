# Phase 46 — Production Environment & Secret Configuration

**Validator Utility:** `npm run config:check` (`scripts/check-prod-config.mjs --strict`)  
**Policy:** Never commit `.env` files, print secrets, or reuse staging/development keys in production.

---

## 1. Environment Variable Classification

### 1.1 Runtime & Database (Required)
| Variable | Sensitivity | Production Value / Requirement |
|---|---|---|
| `NODE_ENV` | Public | `production` |
| `HMS_DEPLOY_ENV` | Public | `production` |
| `HMS_CLOUD_RUNTIME` | Public | `true` |
| `HMS_ATLAS_URI` | **Secret** | `mongodb+srv://<prod_least_priv_user>:<rotated_pass>@<cluster>/careflow_hms_prod?retryWrites=true&w=majority` |
| `HMS_DB_MAX_POOL_SIZE` | Config | `20` (default for production) |
| `HMS_DB_MIN_POOL_SIZE` | Config | `2` (default for production) |

### 1.2 Authentication, Session & Link Signing (Required, Secret)
| Variable | Requirement | Generation Command |
|---|---|---|
| `JWT_SECRET` | >= 32 chars, unique to production | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `STRICT_JWT_CHECK` | `true` | — |
| `OTP_HASH_SECRET` | >= 32 chars, distinct from `JWT_SECRET` | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `DOCUMENT_LINK_SECRET` | >= 32 chars, distinct from `JWT_SECRET` | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `COOKIE_SAME_SITE` | `lax` (same-site) or `none` (cross-site HTTPS) | — |

### 1.3 Domain, CORS & Public URLs (Required)
| Variable | Production Example (Operator Approval Required) |
|---|---|
| `APP_URL` | `https://hms.digiskyit.com` |
| `FRONTEND_URL` | `https://hms.digiskyit.com` |
| `PUBLIC_PORTAL_URL` | `https://hms.digiskyit.com` |
| `ALLOWED_ORIGINS` | `https://hms.digiskyit.com` |

### 1.4 Transactional Email — Resend Primary (Required)
| Variable | Sensitivity | Notes |
|---|---|---|
| `EMAIL_PROVIDER` | Config | `resend` |
| `RESEND_API_KEY` | **Secret** | Production-scoped Resend API key (`notify.digiskyit.com`) |
| `RESEND_FROM_EMAIL` | Config | `Careflow HMS <no-reply@notify.digiskyit.com>` |
| `RESEND_WEBHOOK_SECRET` | **Secret** | Svix signing secret (`whsec_...`) for `/api/v1/notifications/webhooks/resend` |
| `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` / `GMAIL_REFRESH_TOKEN` | **Secret** | Optional fallback only |

### 1.5 Private Object Storage & Backups (Required in Production)
| Variable | Sensitivity | Notes |
|---|---|---|
| `FILE_STORAGE_PROVIDER` | Config | `r2` or `s3` (production fails closed if unset) |
| `FILE_STORAGE_ENDPOINT` | Config | Required for R2 (`https://<accountid>.r2.cloudflarestorage.com`) |
| `FILE_STORAGE_REGION` | Config | `auto` (R2) or AWS region (e.g., `ap-south-1`) |
| `FILE_STORAGE_BUCKET` | Config | Private medical/hospital assets bucket |
| `FILE_STORAGE_ACCESS_KEY_ID` / `FILE_STORAGE_SECRET_ACCESS_KEY` | **Secret** | Least-privilege IAM key scoped only to `FILE_STORAGE_BUCKET` |
| `BACKUP_STORAGE_PROVIDER` | Config | `r2` or `s3` |
| `BACKUP_S3_BUCKET` | Config | Separate private bucket for encrypted DB backups |
| `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY` | **Secret** | Dedicated backup IAM key (never fallback to app storage in prod) |
| `BACKUP_ENCRYPTION_KEY` | **Secret** | 32-byte hex/base64 AES-256-GCM key (`crypto.randomBytes(32).toString('hex')`) |
| `BACKUP_SCHEDULER_TOKEN` | **Secret** | >= 24 chars random token for `/api/v1/backup/schedule/run` |
| `MAINTENANCE_SCHEDULER_TOKEN` | **Secret** | >= 24 chars random token for `/api/v1/scheduler/run` & `/status` |

### 1.6 Payments, Messaging & DIGISKY Commercial Identity (Gated Until Authorized)
| Variable | Default Safe State | Notes |
|---|---|---|
| `RAZORPAY_MODE` / `RAZORPAY_LIVE_ENABLED` | `test` / `false` | Set `live` / `true` only after operator go-live sign-off |
| `RAZORPAY_LIVE_KEY_ID` / `_SECRET` / `_WEBHOOK_SECRET` | **Secret** | Must start with `rzp_live_` |
| `DIGISKY_RAZORPAY_MODE` / `DIGISKY_RAZORPAY_LIVE_ENABLED` | `test` / `false` | Separate SaaS billing Razorpay keys |
| `WHATSAPP_CREDENTIAL_KEY` | **Secret** | Dedicated 32-byte key (required, no fallback) |
| `WHATSAPP_DELIVERY_MODE` | `disabled` | Keep disabled until Meta Business verification completes |
| `DIGISKY_BUSINESS_NAME` / `DIGISKY_GSTIN` / `DIGISKY_BILLING_EMAIL` | Config | Required for GST-compliant SaaS invoices |

---

## 2. Secret Generation & Credential Rotation Procedure
1. **Rotate Any Previously Exposed Credentials:** If any Atlas user password or API key was ever pasted into terminal logs or local scripts, rotate it in Atlas / provider dashboard **before** production launch.
2. **Generate New Secrets:** Use Node `crypto.randomBytes(32).toString('hex')` (32-byte keys) or `randomBytes(48).toString('hex')` (JWT/OTP/scheduler tokens).
3. **Zero-Downtime Key Rotation:**
   - **JWT/Scheduler tokens:** Update in hosting secret manager and trigger rolling restart (users re-authenticate cleanly).
   - **Backup Encryption Key:** Increment `BACKUP_ENCRYPTION_KEY_ID` and retain previous key reference in offline vault until old archives age out of retention.

