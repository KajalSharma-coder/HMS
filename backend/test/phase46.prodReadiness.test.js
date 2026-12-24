const { describe, it, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const mongoose = require('mongoose')

const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget } = require('../src/config/testTarget')
const { validateMongoConnectionSecurity } = require('../src/config/dbSecurity')
const { resolveStorageMode, buildModuleObjectKey } = require('../src/services/persistentStorage')
const { encryptBuffer, decryptBuffer } = require('../src/services/backupCrypto')
const SchedulerLock = require('../src/models/SchedulerLock')

let baseUrl = ''
let server = null

describe('Phase 46 — Production Readiness, Isolation, Storage, Crypto & Distributed Scheduler', () => {
  before(async () => {
    resolveTestTarget()
    await connectDatabase(undefined, { allowOffline: false, recordDiagnostics: false })
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    const addr = server.address()
    baseUrl = `http://127.0.0.1:${addr.port}`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  beforeEach(async () => {
    await SchedulerLock.deleteMany({})
  })

  it('enforces strict environment isolation between dev, test, staging, and careflow_hms_prod', () => {
    const prodOk = validateMongoConnectionSecurity('mongodb+srv://produser:StrongPass123!@cluster0.example.mongodb.net/careflow_hms_prod?retryWrites=true&w=majority', 'production')
    assert.equal(prodOk.ok, true)

    const prodWithStagingDb = validateMongoConnectionSecurity('mongodb+srv://produser:StrongPass123!@cluster0.example.mongodb.net/careflow_hms_staging', 'production')
    assert.equal(prodWithStagingDb.ok, false)
    assert.equal(prodWithStagingDb.failureCategory, 'environment_mismatch')

    const devWithProdDb = validateMongoConnectionSecurity('mongodb+srv://devuser:StrongPass123!@cluster0.example.mongodb.net/careflow_hms_prod', 'development')
    assert.equal(devWithProdDb.ok, false)
    assert.equal(devWithProdDb.failureCategory, 'environment_mismatch')

    const unsafeTls = validateMongoConnectionSecurity('mongodb+srv://produser:StrongPass123!@cluster0.example.mongodb.net/careflow_hms_prod?tlsAllowInvalidCertificates=true', 'production')
    assert.equal(unsafeTls.ok, false)
    assert.equal(unsafeTls.failureCategory, 'unsafe_connection_config')
  })

  it('check-prod-config.mjs passes --strict with valid production env and never leaks secret values', () => {
    const scriptPath = path.resolve(__dirname, '../../scripts/check-prod-config.mjs')
    const key32Hex = crypto.randomBytes(32).toString('hex')
    const wa32Hex = crypto.randomBytes(32).toString('hex')
    const secretSentinel = 'SUPER_SECRET_SENTINEL_VALUE_DO_NOT_LEAK_12345'

    const out = execFileSync(process.execPath, [scriptPath, '--strict'], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HMS_DEPLOY_ENV: 'production',
        HMS_ATLAS_URI: `mongodb+srv://produser:${secretSentinel}@cluster0.example.mongodb.net/careflow_hms_prod`,
        JWT_SECRET: `${secretSentinel}_jwt_min_32_chars`,
        OTP_HASH_SECRET: `${secretSentinel}_otp_min_32_chars`,
        DOCUMENT_LINK_SECRET: `${secretSentinel}_doc_min_32_chars`,
        ALLOWED_ORIGINS: 'https://hms.digiskyit.com',
        PUBLIC_PORTAL_URL: 'https://hms.digiskyit.com',
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: `re_${secretSentinel}`,
        FILE_STORAGE_PROVIDER: 'r2',
        FILE_STORAGE_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
        FILE_STORAGE_BUCKET: 'careflow-prod-files',
        FILE_STORAGE_ACCESS_KEY_ID: `ak_${secretSentinel}`,
        FILE_STORAGE_SECRET_ACCESS_KEY: `sk_${secretSentinel}`,
        BACKUP_ENCRYPTION_KEY: key32Hex,
        BACKUP_S3_BUCKET: 'careflow-prod-backups',
        BACKUP_S3_ACCESS_KEY_ID: `bak_${secretSentinel}`,
        BACKUP_S3_SECRET_ACCESS_KEY: `bsk_${secretSentinel}`,
        BACKUP_SCHEDULER_TOKEN: `bst_${secretSentinel}`,
        MAINTENANCE_SCHEDULER_TOKEN: `mst_${secretSentinel}`,
        WHATSAPP_CREDENTIAL_KEY: wa32Hex,
        WHATSAPP_DELIVERY_MODE: 'disabled',
        RAZORPAY_LIVE_ENABLED: 'false',
        RAZORPAY_TEST_KEY_ID: 'rzp_test_1234567890',
        DIGISKY_RAZORPAY_LIVE_ENABLED: 'false',
        DIGISKY_RAZORPAY_TEST_KEY_ID: 'rzp_test_0987654321',
        DIGISKY_BUSINESS_NAME: 'DIGISKY IT',
        DIGISKY_GSTIN: '29ABCDE1234F1Z5',
        DIGISKY_BILLING_EMAIL: 'billing@digiskyit.com',
      },
      encoding: 'utf8',
    })

    const parsed = JSON.parse(out)
    assert.equal(parsed.deployEnv, 'production')
    assert.ok(Array.isArray(parsed.checks) && parsed.checks.length >= 10)
    assert.equal(out.includes(secretSentinel), false)
    assert.equal(out.includes(key32Hex), false)
    assert.equal(out.includes(wa32Hex), false)
  })

  it('persistentStorage fails closed in production without S3/R2 and builds tenant-scoped keys', () => {
    const prevEnv = { ...process.env }
    try {
      process.env.HMS_DEPLOY_ENV = 'production'
      delete process.env.FILE_STORAGE_PROVIDER
      delete process.env.FILE_STORAGE_BUCKET
      delete process.env.RADIOLOGY_S3_BUCKET
      delete process.env.FILE_STORAGE_ALLOW_EPHEMERAL_LOCAL
      assert.throws(() => resolveStorageMode(), /Persistent object storage is not configured/)

      process.env.FILE_STORAGE_PROVIDER = 'r2'
      process.env.FILE_STORAGE_BUCKET = 'careflow-prod-files'
      process.env.FILE_STORAGE_ACCESS_KEY_ID = 'test-ak'
      process.env.FILE_STORAGE_SECRET_ACCESS_KEY = 'test-sk'
      delete process.env.FILE_STORAGE_ENDPOINT
      assert.throws(() => resolveStorageMode(), /FILE_STORAGE_ENDPOINT/)

      process.env.FILE_STORAGE_ENDPOINT = 'https://acct.r2.cloudflarestorage.com'
      const resolved = resolveStorageMode()
      assert.equal(resolved.provider, 'r2')

      const key = buildModuleObjectKey('hosp_123', 'laboratory', 'rep_456', 'pdf')
      assert.match(key, /^hospitals\/hosp_123\/laboratory\/rep_456\/.+\.pdf$/)
    } finally {
      process.env = prevEnv
    }
  })

  it('backupCrypto encrypts and decrypts synthetic archives with AES-256-GCM and detects tampering', () => {
    const prevKey = process.env.BACKUP_ENCRYPTION_KEY
    try {
      process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
      const plaintext = Buffer.from(JSON.stringify({ syntheticHospital: 'TEST-HOSP', count: 42 }))
      const encrypted = encryptBuffer(plaintext)
      const decrypted = decryptBuffer(encrypted.buffer)
      assert.equal(decrypted.toString('utf8'), plaintext.toString('utf8'))

      const tampered = Buffer.from(encrypted.buffer)
      tampered[tampered.length - 1] ^= 0xff
      assert.throws(() => decryptBuffer(tampered))
    } finally {
      if (prevKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY
      else process.env.BACKUP_ENCRYPTION_KEY = prevKey
    }
  })

  it('scheduler endpoint enforces token auth, distributed lock concurrency safety, idempotency, and sanitized status', async () => {
    const prevToken = process.env.MAINTENANCE_SCHEDULER_TOKEN
    const prevBackupToken = process.env.BACKUP_SCHEDULER_TOKEN
    try {
      delete process.env.MAINTENANCE_SCHEDULER_TOKEN
      delete process.env.BACKUP_SCHEDULER_TOKEN

      const postJson = async (urlPath, token, body) => {
        const res = await fetch(`${baseUrl}${urlPath}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Scheduler-Token': token },
          body: JSON.stringify(body),
        })
        return { status: res.status, body: await res.json() }
      }

      const unconfigured = await postJson('/api/v1/scheduler/run', 'some-token-at-least-24-chars-long', { tasks: ['amc_reminders'] })
      assert.equal(unconfigured.status, 503)

      const validToken = 'prod-scheduler-token-minimum-32-characters-12345'
      process.env.MAINTENANCE_SCHEDULER_TOKEN = validToken

      const invalid = await postJson('/api/v1/scheduler/run', 'wrong-scheduler-token-minimum-32-characters', { tasks: ['amc_reminders'] })
      assert.equal(invalid.status, 401)

      const [r1, r2] = await Promise.all([
        postJson('/api/v1/scheduler/run', validToken, { tasks: ['amc_reminders', 'payment_reconciliation'], runKey: 'daily-2026-12-24' }),
        postJson('/api/v1/scheduler/run', validToken, { tasks: ['amc_reminders', 'payment_reconciliation'], runKey: 'daily-2026-12-24' }),
      ])

      assert.ok([200, 201].includes(r1.status))
      assert.ok([200, 201].includes(r2.status))
      const skippedCount = [r1.body.data.skipped, r2.body.data.skipped].filter(Boolean).length
      assert.equal(skippedCount, 1)

      const replay = await postJson('/api/v1/scheduler/run', validToken, { tasks: ['amc_reminders'], runKey: 'daily-2026-12-24' })
      assert.equal(replay.status, 200)
      assert.equal(replay.body.data.skipped, true)
      assert.equal(replay.body.data.reason, 'already_executed_for_run_key')

      const statusFetch = await fetch(`${baseUrl}/api/v1/scheduler/status`, {
        headers: { 'X-Scheduler-Token': validToken },
      })
      const statusBody = await statusFetch.json()
      assert.equal(statusFetch.status, 200)
      assert.equal(statusBody.data.database.connected, true)
      assert.ok(typeof statusBody.data.memoryMb.rss === 'number')
      assert.equal(JSON.stringify(statusBody).includes(validToken), false)
    } finally {
      if (prevToken === undefined) delete process.env.MAINTENANCE_SCHEDULER_TOKEN
      else process.env.MAINTENANCE_SCHEDULER_TOKEN = prevToken
      if (prevBackupToken === undefined) delete process.env.BACKUP_SCHEDULER_TOKEN
      else process.env.BACKUP_SCHEDULER_TOKEN = prevBackupToken
    }
  })
})
