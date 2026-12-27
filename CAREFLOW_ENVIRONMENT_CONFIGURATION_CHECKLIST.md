# Careflow HMS — Environment Configuration Checklist

Run `npm run config:check` (or `node scripts/check-prod-config.mjs --strict`) to validate without exposing secrets.

| Variable / Area | Required Production Value | Classification | Notes |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` / `HMS_DEPLOY_ENV` | `production` / `production` | Mandatory | Prevents dev/staging startup in cloud |
| `HMS_ATLAS_URI` / `MONGODB_URI` | Dedicated `careflow_hms_prod` Atlas SRV URI | Mandatory | Least-privilege DB user; never `careflow_hms_dev`/`staging` |
| `JWT_SECRET` | >= 32 random chars | Mandatory | Keep separate from staging/dev |
| `ALLOWED_ORIGINS` | Exact HTTPS production origin(s) | Mandatory | Enforces CORS + CSRF origin check |
| `PUBLIC_PORTAL_BASE_URL` | `https://<prod-domain>` | Mandatory | Used for Patient QR URLs & links |
| `EMAIL_PROVIDER` / `RESEND_API_KEY` | `resend` + verified domain key | Mandatory | Resend primary; keep Gmail OAuth disabled |
| `BACKUP_ENCRYPTION_KEY` | 32-byte (64 hex or 44 b64) key | Mandatory for DR | Stored in KMS/secret manager separate from archives |
| `RADIOLOGY_S3_*` / `BACKUP_S3_*` | Private S3 / Cloudflare R2 bucket | Mandatory for Prod DR & Medical Assets | Currently `INTENTIONALLY_DISABLED` (deferred) |
| `RAZORPAY_KEY_ID` / `_SECRET` / `_WEBHOOK_SECRET` | `rzp_live_*` + live webhook secret | Mandatory for Online Payments | Currently Test Mode (`rzp_test_*`) |
| `META_WHATSAPP_*` | Verified Business API token & templates | Optional | Disabled pending Meta Business verification |
| `BLOOD_BANK_CLINICAL_ACTIVATION` | `false` by default | Regulatory Gate | Enable only after Blood Centre license & SOP sign-off |

