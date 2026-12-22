#!/usr/bin/env node
/**
 * Careflow HMS — Production Configuration Readiness Utility (Phase 44B.0)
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

const deployEnv = String(process.env.HMS_DEPLOY_ENV || process.env.NODE_ENV || 'development').trim()
const mongoUri = String(process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || '').trim()
const dbName = dbNameFromUri(mongoUri)
const jwtSecret = String(process.env.JWT_SECRET || '')
const origins = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
const emailProvider = String(process.env.EMAIL_PROVIDER || 'smtp').trim().toLowerCase()
const resendKeyPresent = Boolean(String(process.env.RESEND_API_KEY || '').trim())
const gmailEnabled = Boolean(String(process.env.GMAIL_OAUTH_REFRESH_TOKEN || '').trim())
const publicUrl = String(process.env.PUBLIC_PORTAL_BASE_URL || process.env.APP_BASE_URL || '').trim()
const s3Bucket = String(process.env.FILE_STORAGE_BUCKET || process.env.RADIOLOGY_S3_BUCKET || process.env.BACKUP_S3_BUCKET || '').trim()
const backupBucket = String(process.env.BACKUP_S3_BUCKET || process.env.FILE_STORAGE_BUCKET || '').trim()
const backupSchedulerTokenPresent = String(process.env.BACKUP_SCHEDULER_TOKEN || '').trim().length >= 24
const storageProvider = String(process.env.FILE_STORAGE_PROVIDER || process.env.RADIOLOGY_STORAGE_PROVIDER || '').trim().toLowerCase()
const backupKeyCheck = checkKey32(process.env.BACKUP_ENCRYPTION_KEY)
const waTokenPresent = Boolean(String(process.env.META_WHATSAPP_ACCESS_TOKEN || '').trim())
const waCredKeyCheck = checkKey32(process.env.WHATSAPP_CREDENTIAL_KEY)
const waLiveEnabled = String(process.env.WHATSAPP_LIVE_ENABLED || 'false').trim().toLowerCase() === 'true'
const razorpayMode = String(process.env.RAZORPAY_MODE || 'test').trim().toLowerCase()
const razorpayLiveEnabled = String(process.env.RAZORPAY_LIVE_ENABLED || 'false').trim().toLowerCase() === 'true'
const razorpayTestKeyId = String(process.env.RAZORPAY_TEST_KEY_ID || (razorpayMode === 'test' ? process.env.RAZORPAY_KEY_ID : '') || '').trim()
const razorpayLiveKeyId = String(process.env.RAZORPAY_LIVE_KEY_ID || (razorpayMode === 'live' ? process.env.RAZORPAY_KEY_ID : '') || '').trim()
const razorpayLiveSecretPresent = Boolean(String(process.env.RAZORPAY_LIVE_KEY_SECRET || (razorpayMode === 'live' ? process.env.RAZORPAY_KEY_SECRET : '') || '').trim())
const razorpayLiveWebhookPresent = Boolean(String(process.env.RAZORPAY_LIVE_WEBHOOK_SECRET || (razorpayMode === 'live' ? process.env.RAZORPAY_WEBHOOK_SECRET : '') || '').trim())

const checks = [
  {
    area: 'Database Environment Isolation',
    status: !mongoUri
      ? 'MISSING'
      : deployEnv === 'production' && dbName === 'careflow_hms_prod'
        ? 'CONFIGURED_VERIFIED'
        : 'CONFIGURED_UNVERIFIED',
    detail: !mongoUri
      ? 'No database URI configured in current shell'
      : `deployEnv=${deployEnv}, targetDb=${dbName || 'unspecified'} (production requires careflow_hms_prod)`,
  },
  {
    area: 'Authentication Secrets (JWT)',
    status: jwtSecret.length >= 32 ? 'CONFIGURED_VERIFIED' : jwtSecret ? 'REQUIRES_OPERATOR_ACTION' : 'MISSING',
    detail: jwtSecret.length >= 32 ? 'JWT_SECRET >= 32 chars (value redacted)' : 'JWT_SECRET missing or shorter than 32 chars',
  },
  {
    area: 'Allowed Origins (CORS / CSRF)',
    status: origins.length === 0
      ? 'MISSING'
      : origins.every((o) => o.startsWith('https://'))
        ? 'CONFIGURED_VERIFIED'
        : 'CONFIGURED_UNVERIFIED',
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
    status: !publicUrl ? 'REQUIRES_OPERATOR_ACTION' : publicUrl.startsWith('https://') ? 'CONFIGURED_VERIFIED' : 'CONFIGURED_UNVERIFIED',
    detail: publicUrl ? `Origin scheme=${publicUrl.split(':')[0]}` : 'PUBLIC_PORTAL_BASE_URL / APP_BASE_URL not set',
  },
  {
    area: 'Persistent Medical Document Storage (S3 / R2)',
    status: s3Bucket ? 'CONFIGURED_UNVERIFIED' : 'INTENTIONALLY_DISABLED',
    detail: s3Bucket ? `Provider=${storageProvider || 's3'}, bucket configured (verify IAM & restore drill)` : 'Deferred / not configured (externalStorageStatus=deferred_not_configured)',
  },
  {
    area: 'Backup Encryption Key (AES-256-GCM)',
    status: backupKeyCheck.valid ? 'CONFIGURED_VERIFIED' : backupKeyCheck.present ? 'REQUIRES_OPERATOR_ACTION' : 'MISSING',
    detail: backupKeyCheck.valid
      ? `32-byte key valid (keyId=${crypto.createHash('sha256').update(String(process.env.BACKUP_ENCRYPTION_KEY)).digest('hex').slice(0, 8)}...)`
      : 'BACKUP_ENCRYPTION_KEY missing or not 32 bytes',
  },
  {
    area: 'Off-Site Backup Storage & Unattended Scheduler',
    status: backupBucket && backupKeyCheck.valid && backupSchedulerTokenPresent
      ? 'CONFIGURED_UNVERIFIED'
      : 'INTENTIONALLY_DISABLED',
    detail: `backupBucketConfigured=${Boolean(backupBucket)}, schedulerTokenConfigured=${backupSchedulerTokenPresent} (BackupSchedule.enabled defaults to false until off-host bucket & cron are verified)`,
  },
  {
    area: 'External Notifications (Meta WhatsApp)',
    status: !waCredKeyCheck.valid
      ? (waCredKeyCheck.present ? 'REQUIRES_OPERATOR_ACTION' : 'MISSING')
      : waLiveEnabled
        ? 'CONFIGURED_UNVERIFIED'
        : 'INTENTIONALLY_DISABLED',
    detail: `WHATSAPP_CREDENTIAL_KEY=${waCredKeyCheck.valid ? 'valid_32_byte' : (waCredKeyCheck.present ? 'invalid_length' : 'missing')}, WHATSAPP_LIVE_ENABLED=${waLiveEnabled}, platformMetaToken=${waTokenPresent}`,
  },
  {
    area: 'Payment Gateway Mode (Razorpay)',
    status: razorpayLiveEnabled
      ? (deployEnv === 'production' && razorpayLiveKeyId.startsWith('rzp_live_') && razorpayLiveSecretPresent && razorpayLiveWebhookPresent
          ? 'CONFIGURED_VERIFIED'
          : 'REQUIRES_OPERATOR_ACTION')
      : razorpayTestKeyId.startsWith('rzp_test_')
        ? 'INTENTIONALLY_DISABLED'
        : 'MISSING',
    detail: razorpayLiveEnabled
      ? `RAZORPAY_LIVE_ENABLED=true, liveKeyPrefixValid=${razorpayLiveKeyId.startsWith('rzp_live_')}, liveSecretPresent=${razorpayLiveSecretPresent}, liveWebhookPresent=${razorpayLiveWebhookPresent}, deployEnv=${deployEnv}`
      : razorpayTestKeyId.startsWith('rzp_test_')
        ? 'Razorpay Test Mode active (rzp_test_*); Live Mode disabled'
        : 'RAZORPAY_TEST_KEY_ID / RAZORPAY_KEY_ID not set',
  },
]

console.log(JSON.stringify({ generatedAt: new Date().toISOString(), deployEnv, checks }, null, 2))

if (strict) {
  const blocking = checks.filter((c) => ['MISSING', 'REQUIRES_OPERATOR_ACTION'].includes(c.status))
  if (blocking.length > 0) process.exit(2)
}

