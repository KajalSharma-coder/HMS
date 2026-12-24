#!/usr/bin/env node
/**
 * Careflow HMS — Production Configuration Readiness Utility (Phase 44B.0 / Phase 46)
 * Read-only validation of environment & integration readiness.
 * NEVER prints secret values, tokens, keys, or MongoDB URIs.
 */
import crypto from 'node:crypto'

const strict = process.argv.includes('--strict')

function checkKey32(raw) {
  const s = String(raw || '').trim()
  if (!s) return { present: false, valid: false }
  const buf = /^[0-9a-fA-F]{64}$/.test(s) ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64')
  return { present: true, valid: buf.length === 32 }
}

function dbNameFromUri(uri) {
  const m = String(uri || '').match(/\/([a-zA-Z0-9_-]+)(?:\?|$)/)
  return m ? m[1] : ''
}

function hasUnsafeTlsFlags(uri) {
  const raw = String(uri || '').toLowerCase()
  return (
    raw.includes('tlsallowinvalidcertificates=true') ||
    raw.includes('tlsallowinvalidhostnames=true') ||
    raw.includes('tlsinsecure=true') ||
    raw.includes('tls=false') ||
    raw.includes('ssl=false')
  )
}

const deployEnv = String(process.env.HMS_DEPLOY_ENV || process.env.NODE_ENV || 'development').trim().toLowerCase()
const mongoUri = String(process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || '').trim()
const dbName = dbNameFromUri(mongoUri)
const isProd = deployEnv === 'production'
const jwtSecret = String(process.env.JWT_SECRET || '')
const otpSecret = String(process.env.OTP_HASH_SECRET || '')
const docLinkSecret = String(process.env.DOCUMENT_LINK_SECRET || '')
const origins = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
const emailProvider = String(process.env.EMAIL_PROVIDER || 'smtp').trim().toLowerCase()
const resendKeyPresent = Boolean(String(process.env.RESEND_API_KEY || '').trim())
const gmailEnabled = Boolean(String(process.env.GMAIL_OAUTH_REFRESH_TOKEN || '').trim())
const publicUrl = String(process.env.PUBLIC_PORTAL_URL || process.env.PUBLIC_PORTAL_BASE_URL || process.env.APP_URL || process.env.APP_BASE_URL || '').trim()
const s3Bucket = String(process.env.FILE_STORAGE_BUCKET || process.env.RADIOLOGY_S3_BUCKET || '').trim()
const s3CredsPresent = Boolean(
  s3Bucket &&
  String(process.env.FILE_STORAGE_ACCESS_KEY_ID || process.env.RADIOLOGY_S3_ACCESS_KEY_ID || '').trim() &&
  String(process.env.FILE_STORAGE_SECRET_ACCESS_KEY || process.env.RADIOLOGY_S3_SECRET_ACCESS_KEY || '').trim()
)
const backupBucket = String(process.env.BACKUP_S3_BUCKET || '').trim()
const dedicatedBackupCreds = Boolean(
  backupBucket &&
  String(process.env.BACKUP_S3_ACCESS_KEY_ID || '').trim() &&
  String(process.env.BACKUP_S3_SECRET_ACCESS_KEY || '').trim()
)
const backupSchedulerTokenPresent = String(process.env.BACKUP_SCHEDULER_TOKEN || '').trim().length >= 24
const maintenanceSchedulerTokenPresent = String(process.env.MAINTENANCE_SCHEDULER_TOKEN || process.env.BACKUP_SCHEDULER_TOKEN || '').trim().length >= 24
const storageProvider = String(process.env.FILE_STORAGE_PROVIDER || process.env.RADIOLOGY_STORAGE_PROVIDER || '').trim().toLowerCase()
const backupKeyCheck = checkKey32(process.env.BACKUP_ENCRYPTION_KEY)
const waTokenPresent = Boolean(String(process.env.META_WHATSAPP_TOKEN || process.env.META_WHATSAPP_ACCESS_TOKEN || '').trim())
const waCredKeyCheck = checkKey32(process.env.WHATSAPP_CREDENTIAL_KEY)
const waLiveEnabled = String(process.env.WHATSAPP_DELIVERY_MODE || '').trim().toLowerCase() === 'live'
const razorpayMode = String(process.env.RAZORPAY_MODE || 'test').trim().toLowerCase()
const razorpayLiveEnabled = String(process.env.RAZORPAY_LIVE_ENABLED || 'false').trim().toLowerCase() === 'true'
const razorpayTestKeyId = String(process.env.RAZORPAY_TEST_KEY_ID || (razorpayMode === 'test' ? process.env.RAZORPAY_KEY_ID : '') || '').trim()
const razorpayLiveKeyId = String(process.env.RAZORPAY_LIVE_KEY_ID || (razorpayMode === 'live' ? process.env.RAZORPAY_KEY_ID : '') || '').trim()
const razorpayLiveSecretPresent = Boolean(String(process.env.RAZORPAY_LIVE_KEY_SECRET || (razorpayMode === 'live' ? process.env.RAZORPAY_KEY_SECRET : '') || '').trim())
const razorpayLiveWebhookPresent = Boolean(String(process.env.RAZORPAY_LIVE_WEBHOOK_SECRET || (razorpayMode === 'live' ? process.env.RAZORPAY_WEBHOOK_SECRET : '') || '').trim())
const digiskyMode = String(process.env.DIGISKY_RAZORPAY_MODE || 'test').trim().toLowerCase()
const digiskyLiveEnabled = String(process.env.DIGISKY_RAZORPAY_LIVE_ENABLED || 'false').trim().toLowerCase() === 'true'
const digiskyTestKeyId = String(process.env.DIGISKY_RAZORPAY_TEST_KEY_ID || '').trim()
const digiskyLiveKeyId = String(process.env.DIGISKY_RAZORPAY_LIVE_KEY_ID || '').trim()
const digiskyLiveSecretPresent = Boolean(String(process.env.DIGISKY_RAZORPAY_LIVE_KEY_SECRET || '').trim())
const digiskyLiveWebhookPresent = Boolean(String(process.env.DIGISKY_RAZORPAY_LIVE_WEBHOOK_SECRET || '').trim())
const digiskyBusinessConfigured = Boolean(
  String(process.env.DIGISKY_BUSINESS_NAME || '').trim() &&
  String(process.env.DIGISKY_GSTIN || '').trim() &&
  String(process.env.DIGISKY_BILLING_EMAIL || '').trim()
)

const checks = [
  {
    area: 'Database Environment Isolation',
    status: !mongoUri
      ? 'MISSING'
      : hasUnsafeTlsFlags(mongoUri)
        ? 'REQUIRES_OPERATOR_ACTION'
        : isProd && dbName === 'careflow_hms_prod' && mongoUri.startsWith('mongodb+srv://')
          ? 'CONFIGURED_VERIFIED'
          : !isProd && dbName === 'careflow_hms_staging'
            ? 'CONFIGURED_VERIFIED'
            : 'REQUIRES_OPERATOR_ACTION',
    detail: !mongoUri
      ? 'No database URI configured in current shell'
      : `deployEnv=${deployEnv}, targetDb=${dbName || 'unspecified'}, srv=${mongoUri.startsWith('mongodb+srv://')}, tlsSafe=${!hasUnsafeTlsFlags(mongoUri)}`,
  },
  {
    area: 'Authentication & Signing Secrets (JWT / OTP / Document Link)',
    status: jwtSecret.length >= 32 && (!isProd || (otpSecret.length >= 32 && docLinkSecret.length >= 32 && otpSecret !== jwtSecret && docLinkSecret !== jwtSecret))
      ? 'CONFIGURED_VERIFIED'
      : jwtSecret.length >= 32
        ? 'REQUIRES_OPERATOR_ACTION'
        : 'MISSING',
    detail: `jwtValid=${jwtSecret.length >= 32}, otpSecretDistinct=${otpSecret.length >= 32 && otpSecret !== jwtSecret}, docLinkSecretDistinct=${docLinkSecret.length >= 32 && docLinkSecret !== jwtSecret}`,
  },
  {
    area: 'Allowed Origins (CORS / CSRF)',
    status: origins.length === 0
      ? 'MISSING'
      : origins.every((o) => o.startsWith('https://'))
        ? 'CONFIGURED_VERIFIED'
        : 'REQUIRES_OPERATOR_ACTION',
    detail: origins.length ? `${origins.length} origin(s) configured` : 'ALLOWED_ORIGINS not set',
  },
  {
    area: 'Email Provider (Resend Primary)',
    status: emailProvider === 'resend' && resendKeyPresent
      ? 'CONFIGURED_VERIFIED'
      : emailProvider === 'resend'
        ? 'MISSING'
        : 'REQUIRES_OPERATOR_ACTION',
    detail: `EMAIL_PROVIDER=${emailProvider}, resendKeyPresent=${resendKeyPresent}, gmailOAuthConfigured=${gmailEnabled}`,
  },
  {
    area: 'HTTPS Public Origin',
    status: !publicUrl ? 'REQUIRES_OPERATOR_ACTION' : publicUrl.startsWith('https://') ? 'CONFIGURED_VERIFIED' : 'REQUIRES_OPERATOR_ACTION',
    detail: publicUrl ? `Origin scheme=${publicUrl.split(':')[0]}` : 'PUBLIC_PORTAL_URL / APP_URL not set',
  },
  {
    area: 'Persistent Medical Document Storage (S3 / R2)',
    status: s3CredsPresent ? 'CONFIGURED_VERIFIED' : (isProd ? 'MISSING' : 'INTENTIONALLY_DISABLED'),
    detail: s3CredsPresent
      ? `Provider=${storageProvider || 's3'}, bucket & credentials configured (verify IAM & restore drill)`
      : 'Not configured (staging/production fails closed until S3 or R2 credentials are set)',
  },
  {
    area: 'Backup Encryption Key (AES-256-GCM)',
    status: backupKeyCheck.valid ? 'CONFIGURED_VERIFIED' : backupKeyCheck.present ? 'REQUIRES_OPERATOR_ACTION' : 'MISSING',
    detail: backupKeyCheck.valid
      ? `32-byte key valid (keyId=${crypto.createHash('sha256').update(String(process.env.BACKUP_ENCRYPTION_KEY)).digest('hex').slice(0, 8)}...)`
      : 'BACKUP_ENCRYPTION_KEY missing or not 32 bytes',
  },
  {
    area: 'Off-Site Backup Storage & Scheduler Authentication',
    status: dedicatedBackupCreds && backupKeyCheck.valid && backupSchedulerTokenPresent && maintenanceSchedulerTokenPresent
      ? 'CONFIGURED_VERIFIED'
      : (isProd ? 'REQUIRES_OPERATOR_ACTION' : 'INTENTIONALLY_DISABLED'),
    detail: `dedicatedBackupCreds=${dedicatedBackupCreds}, backupSchedulerToken=${backupSchedulerTokenPresent}, maintenanceSchedulerToken=${maintenanceSchedulerTokenPresent}`,
  },
  {
    area: 'External Notifications (Meta WhatsApp)',
    status: !waCredKeyCheck.valid
      ? (waCredKeyCheck.present ? 'REQUIRES_OPERATOR_ACTION' : 'MISSING')
      : waLiveEnabled
        ? 'CONFIGURED_VERIFIED'
        : 'INTENTIONALLY_DISABLED',
    detail: `WHATSAPP_CREDENTIAL_KEY=${waCredKeyCheck.valid ? 'valid_32_byte' : (waCredKeyCheck.present ? 'invalid_length' : 'missing')}, liveEnabled=${waLiveEnabled}, platformMetaToken=${waTokenPresent}`,
  },
  {
    area: 'Hospital Payment Gateway (Razorpay)',
    status: razorpayLiveEnabled
      ? (isProd && razorpayLiveKeyId.startsWith('rzp_live_') && razorpayLiveSecretPresent && razorpayLiveWebhookPresent
          ? 'CONFIGURED_VERIFIED'
          : 'REQUIRES_OPERATOR_ACTION')
      : razorpayTestKeyId.startsWith('rzp_test_')
        ? 'INTENTIONALLY_DISABLED'
        : 'MISSING',
    detail: razorpayLiveEnabled
      ? `RAZORPAY_LIVE_ENABLED=true, liveKeyPrefixValid=${razorpayLiveKeyId.startsWith('rzp_live_')}, liveSecret=${razorpayLiveSecretPresent}, liveWebhook=${razorpayLiveWebhookPresent}`
      : razorpayTestKeyId.startsWith('rzp_test_')
        ? 'Razorpay Test Mode active (rzp_test_*); Live Mode disabled'
        : 'RAZORPAY_TEST_KEY_ID / RAZORPAY_KEY_ID not set',
  },
  {
    area: 'DIGISKY SaaS Billing & GST Identity',
    status: digiskyLiveEnabled
      ? (isProd && digiskyLiveKeyId.startsWith('rzp_live_') && digiskyLiveSecretPresent && digiskyLiveWebhookPresent && digiskyBusinessConfigured
          ? 'CONFIGURED_VERIFIED'
          : 'REQUIRES_OPERATOR_ACTION')
      : digiskyTestKeyId.startsWith('rzp_test_')
        ? (digiskyBusinessConfigured ? 'INTENTIONALLY_DISABLED' : 'REQUIRES_OPERATOR_ACTION')
        : (isProd ? 'MISSING' : 'INTENTIONALLY_DISABLED'),
    detail: `mode=${digiskyMode}, liveEnabled=${digiskyLiveEnabled}, testKey=${digiskyTestKeyId.startsWith('rzp_test_')}, businessGstConfigured=${digiskyBusinessConfigured}`,
  },
]

console.log(JSON.stringify({ generatedAt: new Date().toISOString(), deployEnv, checks }, null, 2))

if (strict) {
  const blocking = checks.filter((c) => ['MISSING', 'REQUIRES_OPERATOR_ACTION'].includes(c.status))
  if (blocking.length > 0) process.exit(2)
}
