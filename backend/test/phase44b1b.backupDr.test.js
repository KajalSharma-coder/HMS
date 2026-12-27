const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase44b1b-backup-dr-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'
process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
process.env.BACKUP_SCHEDULER_TOKEN = 'cf-phase44b1b-scheduler-token-32chars'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const StoredFile = require('../src/models/StoredFile')
const { BackupJob, BackupSchedule, RestoreVerification } = require('../src/models/Backup')
const {
  executeBackupJob,
  verifyBackupRestore,
  resolveBackupStorageMode,
  assertIsolatedRestoreDb,
} = require('../src/services/backupExecutor')
const {
  computeNextRunAt,
  detectMissedBackup,
  emitBackupAlert,
  enforceBackupRetention,
  runScheduledBackupTick,
} = require('../src/services/backupScheduler')

const ORIGIN = 'http://localhost:5173'

function signJwt(user) {
  return jwt.sign(
    { sub: String(user._id), authVersion: user.authVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
  )
}

describe('Phase 44B.1B — Automated Encrypted Backup & Disaster Recovery', () => {
  let server
  let baseUrl = ''
  let superAdmin
  let hospitalAdmin
  let hospital
  let tempBackupDir = ''
  const envBackup = {}

  before(async () => {
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    await Promise.all([
      BackupJob.syncIndexes(),
      BackupSchedule.syncIndexes(),
      RestoreVerification.syncIndexes(),
    ])

    tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf_bkp_44b1b_'))
    const suffix = Date.now().toString().slice(-6)
    hospital = await Hospital.create({
      name: `DR Test Hospital ${suffix}`,
      code: `DRTST-${suffix}`,
      email: `dr-${suffix}@example.test`,
      phone: '+919876543210',
    })
    superAdmin = await User.create({
      name: 'DR Super Admin',
      email: `dr.super.${suffix}@example.test`,
      password: 'Password123!',
      role: 'super_admin',
      isActive: true,
    })
    hospitalAdmin = await User.create({
      name: 'DR Hospital Admin',
      email: `dr.hosp.${suffix}@example.test`,
      password: 'Password123!',
      role: 'hospital_admin',
      hospital: hospital._id,
      isActive: true,
    })
    const { putObject } = require('../src/services/persistentStorage')
    const drAssetBuf = Buffer.from('%PDF-1.4\n%Phase44B1B synthetic DR file\n')
    const drAssetSha = crypto.createHash('sha256').update(drAssetBuf).digest('hex')
    const drAssetKey = `tenants/${hospital._id}/patient_document/dr-manifest-check.pdf`
    await putObject({
      hospitalId: String(hospital._id),
      storageKey: drAssetKey,
      buffer: drAssetBuf,
      contentType: 'application/pdf',
      sha256: drAssetSha,
    })
    await StoredFile.create({
      fileId: `FILE-DR-${suffix}`,
      hospital: hospital._id,
      module: 'patient_document',
      originalFilename: 'dr-manifest-check.pdf',
      contentType: 'application/pdf',
      sizeBytes: drAssetBuf.length,
      sha256: drAssetSha,
      storageProvider: 'local',
      storageKey: drAssetKey,
      uploadedBy: hospitalAdmin._id,
    })

    server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    try {
      if (server) await new Promise((r) => server.close(r))
      await Promise.all([
        RestoreVerification.deleteMany({ verifiedBy: superAdmin?._id }),
        BackupJob.deleteMany({
          $or: [
            { requestedBy: superAdmin?._id },
            { backupId: /^BKP-(OLD|HOLD|LATEST)-/ },
            { scheduleKey: 'default:synthetic_test' },
          ],
        }),
        BackupSchedule.deleteMany({ scheduleKey: 'default:synthetic_test' }),
        StoredFile.deleteMany({ hospital: hospital?._id }),
        User.deleteMany({ _id: { $in: [superAdmin?._id, hospitalAdmin?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: hospital?._id }),
      ])
    } finally {
      for (const [k, v] of Object.entries(envBackup)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      if (tempBackupDir && fs.existsSync(tempBackupDir)) fs.rmSync(tempBackupDir, { recursive: true, force: true })
      await mongoose.disconnect()
    }
  })

  async function req(method, urlPath, { user, body, headers = {} } = {}) {
    const h = { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }
    if (user) h.Cookie = `${process.env.COOKIE_NAME}=${signJwt(user)}`
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: h,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const data = await resp.json().catch(() => ({}))
    return { status: resp.status, data }
  }

  it('enforces RBAC: hospital_admin is blocked (403) from schedule, DR status, and retention endpoints', async () => {
    const r1 = await req('GET', '/backup/dr-status', { user: hospitalAdmin })
    const r2 = await req('PUT', '/backup/schedule', { user: hospitalAdmin, body: { enabled: true } })
    const r3 = await req('POST', '/backup/schedule/run', { user: hospitalAdmin, body: {} })
    const r4 = await req('POST', '/backup/retention/enforce', { user: hospitalAdmin, body: { dryRun: true } })
    assert.equal(r1.status, 403)
    assert.equal(r2.status, 403)
    assert.equal(r3.status, 403)
    assert.equal(r4.status, 403)
  })

  it('computes timezone-aware nextRunAt for daily, weekly, and monthly schedules and persists via API', async () => {
    const base = new Date('2026-12-22T10:00:00.000Z')
    const daily = computeNextRunAt({ frequency: 'daily', timezone: 'Asia/Kolkata', cronExpression: '0 2 * * *' }, base)
    const weekly = computeNextRunAt({ frequency: 'weekly', timezone: 'Asia/Kolkata', cronExpression: '0 2 * * *' }, base)
    const monthly = computeNextRunAt({ frequency: 'monthly', timezone: 'UTC', cronExpression: '30 3 * * *' }, base)
    assert.ok(daily > base)
    assert.ok(weekly > daily)
    assert.ok(monthly > weekly)

    const putRes = await req('PUT', '/backup/schedule', {
      user: superAdmin,
      body: { environment: 'synthetic_test', frequency: 'weekly', timezone: 'Asia/Kolkata', retentionDays: 45, enabled: true },
    })
    assert.equal(putRes.status, 200)
    assert.equal(putRes.data.data.schedule.frequency, 'weekly')
    assert.equal(putRes.data.data.schedule.retentionDays, 45)
    assert.equal(putRes.data.data.schedule.enabled, true)

    const invalidTz = await req('PUT', '/backup/schedule', {
      user: superAdmin,
      body: { environment: 'synthetic_test', timezone: 'Invalid/Zone_XYZ' },
    })
    assert.equal(invalidTz.status, 400)
  })

  it('validates external scheduler token timing-safely and rejects invalid tokens', async () => {
    const bad = await req('POST', '/backup/schedule/run', {
      headers: { 'x-backup-scheduler-token': 'wrong-token' },
      body: { environment: 'synthetic_test', force: false },
    })
    assert.equal(bad.status, 401)

    // With future nextRunAt and force:false, valid token returns skipped:true cleanly
    const okSkip = await req('POST', '/backup/schedule/run', {
      headers: { 'x-backup-scheduler-token': process.env.BACKUP_SCHEDULER_TOKEN },
      body: { environment: 'synthetic_test', force: false },
    })
    assert.equal(okSkip.status, 200)
    assert.equal(okSkip.data.data.skipped, true)
    assert.equal(okSkip.data.data.reason, 'not_due_yet')
  })

  it('fails closed in cloud runtime when persistent backup object storage is not configured', async () => {
    envBackup.HMS_DEPLOY_ENV = process.env.HMS_DEPLOY_ENV
    envBackup.BACKUP_STORAGE_PROVIDER = process.env.BACKUP_STORAGE_PROVIDER
    envBackup.BACKUP_S3_BUCKET = process.env.BACKUP_S3_BUCKET
    envBackup.FILE_STORAGE_BUCKET = process.env.FILE_STORAGE_BUCKET
    try {
      process.env.HMS_DEPLOY_ENV = 'production'
      delete process.env.BACKUP_STORAGE_PROVIDER
      delete process.env.BACKUP_S3_BUCKET
      delete process.env.FILE_STORAGE_BUCKET
      assert.throws(() => resolveBackupStorageMode(), (err) => err.status === 503 && err.code === 'BACKUP_STORAGE_NOT_CONFIGURED')
    } finally {
      for (const k of ['HMS_DEPLOY_ENV', 'BACKUP_STORAGE_PROVIDER', 'BACKUP_S3_BUCKET', 'FILE_STORAGE_BUCKET']) {
        if (envBackup[k] === undefined) delete process.env[k]
        else process.env[k] = envBackup[k]
      }
    }
  })

  it('executes encrypted backup to R2/S3 storage, verifies StoredFile manifest & isolated restorecheck_* DB, and rejects tampered archives', async () => {
    const objectStore = new Map()
    const origFetch = global.fetch
    envBackup.BACKUP_STORAGE_PROVIDER = process.env.BACKUP_STORAGE_PROVIDER
    envBackup.BACKUP_S3_BUCKET = process.env.BACKUP_S3_BUCKET
    envBackup.BACKUP_S3_ENDPOINT = process.env.BACKUP_S3_ENDPOINT
    envBackup.BACKUP_S3_ACCESS_KEY_ID = process.env.BACKUP_S3_ACCESS_KEY_ID
    envBackup.BACKUP_S3_SECRET_ACCESS_KEY = process.env.BACKUP_S3_SECRET_ACCESS_KEY

    process.env.BACKUP_STORAGE_PROVIDER = 'r2'
    process.env.BACKUP_S3_BUCKET = 'careflow-dr-backups'
    process.env.BACKUP_S3_ENDPOINT = 'https://acct.r2.cloudflarestorage.com'
    process.env.BACKUP_S3_ACCESS_KEY_ID = 'r2-test-key'
    process.env.BACKUP_S3_SECRET_ACCESS_KEY = 'r2-test-secret'

    global.fetch = async (url, opts = {}) => {
      const u = String(url)
      if (u.startsWith('https://acct.r2.cloudflarestorage.com/')) {
        const key = u.replace('https://acct.r2.cloudflarestorage.com/careflow-dr-backups/', '')
        if (opts.method === 'PUT') {
          let buf
          if (Buffer.isBuffer(opts.body) || opts.body instanceof Uint8Array || typeof opts.body === 'string') {
            buf = Buffer.from(opts.body)
          } else {
            const chunks = []
            for await (const chunk of opts.body) chunks.push(Buffer.from(chunk))
            buf = Buffer.concat(chunks)
          }
          objectStore.set(key, buf)
          return new Response(null, { status: 200 })
        }
        if (opts.method === 'GET') {
          const buf = objectStore.get(key)
          if (!buf) return new Response(null, { status: 404 })
          return new Response(buf, { status: 200 })
        }
        if (opts.method === 'DELETE') {
          objectStore.delete(key)
          return new Response(null, { status: 204 })
        }
      }
      return origFetch(url, opts)
    }

    try {
      const result = await runScheduledBackupTick({
        environment: 'synthetic_test',
        force: true,
        triggerSource: 'scheduler_cron',
        actorId: superAdmin._id,
        sourceDbOverride: mongoose.connection.db.databaseName,
      })
      assert.equal(result.skipped, false)
      assert.equal(result.job.storageProvider, 'r2_private')
      assert.equal(result.job.storageBucket, 'careflow-dr-backups')
      assert.ok(result.job.storageRef.startsWith('backups/synthetic_test/'))
      assert.ok(result.job.storedFileManifestCount >= 1)
      assert.ok(result.job.durationMs >= 0)
      assert.ok(objectStore.has(result.job.storageRef))

      // Verify restore from R2 into isolated careflow_hms_restorecheck_* DB
      const restoreRes = await verifyBackupRestore(result.job._id, {
        actorId: superAdmin._id,
        sourceDbOverride: mongoose.connection.db.databaseName,
      })
      assert.equal(restoreRes.verification.status, 'verified')
      assert.equal(restoreRes.verification.collectionCountsMatch, true)
      assert.ok(restoreRes.verification.restoredDocCount > 0)

      // Tamper with stored R2 ciphertext -> verifyBackupRestore must fail with BACKUP_TAMPERED
      const origBuf = objectStore.get(result.job.storageRef)
      const tampered = Buffer.from(origBuf)
      tampered[tampered.length - 1] ^= 0xff
      objectStore.set(result.job.storageRef, tampered)
      await assert.rejects(
        () => verifyBackupRestore(result.job._id, { actorId: superAdmin._id, sourceDbOverride: mongoose.connection.db.databaseName }),
        (err) => err.code === 'BACKUP_TAMPERED' && err.status === 409
      )
    } finally {
      global.fetch = origFetch
      for (const k of ['BACKUP_STORAGE_PROVIDER', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ENDPOINT', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY']) {
        if (envBackup[k] === undefined) delete process.env[k]
        else process.env[k] = envBackup[k]
      }
    }
  })

  it('prevents overwriting active production database during restore target assertion', () => {
    assert.throws(() => assertIsolatedRestoreDb('careflow_hms_prod'), (err) => err.code === 'UNSAFE_RESTORE_TARGET')
    assert.throws(() => assertIsolatedRestoreDb('careflow_hms_staging'), (err) => err.code === 'UNSAFE_RESTORE_TARGET')
    assert.doesNotThrow(() => assertIsolatedRestoreDb('careflow_hms_restorecheck_BKP_1'))
  })

  it('prevents duplicate concurrent scheduled backups via distributed schedule lock', async () => {
    await BackupSchedule.updateOne(
      { scheduleKey: 'default:synthetic_test' },
      { $set: { lockOwner: 'active-worker-1', lockUntil: new Date(Date.now() + 120_000) } }
    )
    const concurrent = await runScheduledBackupTick({ environment: 'synthetic_test', force: true })
    assert.equal(concurrent.skipped, true)
    assert.equal(concurrent.reason, 'concurrent_schedule_locked')
    await BackupSchedule.updateOne(
      { scheduleKey: 'default:synthetic_test' },
      { $set: { lockOwner: '', lockUntil: null } }
    )
  })

  it('enforces retention while preserving legalHold, protected, and the latest verified recovery point', async () => {
    const oldDate = new Date(Date.now() - 60 * 86400_000)
    const suffix = Date.now().toString().slice(-5)
    const [expiredNormal, heldJob, latestJob] = await BackupJob.create([
      {
        backupId: `BKP-OLD-${suffix}`,
        environment: 'local_dev',
        databaseName: 'careflow_hms_dev',
        status: 'integrity_verified',
        completedAt: oldDate,
        expiresAt: oldDate,
        requestedBy: superAdmin._id,
      },
      {
        backupId: `BKP-HOLD-${suffix}`,
        environment: 'local_dev',
        databaseName: 'careflow_hms_dev',
        status: 'integrity_verified',
        legalHold: true,
        completedAt: oldDate,
        expiresAt: oldDate,
        requestedBy: superAdmin._id,
      },
      {
        backupId: `BKP-LATEST-${suffix}`,
        environment: 'local_dev',
        databaseName: 'careflow_hms_dev',
        status: 'restore_verified',
        completedAt: new Date(Date.now() + 10_000),
        expiresAt: oldDate,
        requestedBy: superAdmin._id,
      },
    ])

    const retention = await enforceBackupRetention({ environment: 'local_dev', retentionDays: 30, backupDir: tempBackupDir })
    assert.ok(retention.expiredIds.includes(expiredNormal.backupId))
    assert.ok(!retention.expiredIds.includes(heldJob.backupId))
    assert.equal(retention.preservedLatestId, latestJob.backupId)
    assert.ok(!retention.expiredIds.includes(latestJob.backupId))

    // Legal hold toggle via API & delete guard
    const patchRes = await req('PATCH', `/backup/jobs/${expiredNormal._id}/retention`, {
      user: superAdmin,
      body: { legalHold: true },
    })
    assert.equal(patchRes.status, 200)
    assert.equal(patchRes.data.data.job.legalHold, true)

    const delHeld = await req('DELETE', `/backup/jobs/${heldJob._id}`, { user: superAdmin })
    assert.equal(delHeld.status, 409)
  })

  it('detects missed backups and deduplicates alert emails within cooldown window', async () => {
    const overdueSchedule = await BackupSchedule.findOneAndUpdate(
      { scheduleKey: 'default:synthetic_test' },
      {
        $set: {
          enabled: true,
          nextRunAt: new Date(Date.now() - 3 * 3600_000),
          lastAlertAt: null,
          lastAlertType: '',
        },
      },
      { returnDocument: 'after' }
    )
    const missed = detectMissedBackup(overdueSchedule)
    assert.equal(missed.missed, true)
    assert.equal(missed.reason, 'scheduled_window_missed')

    process.env.BACKUP_ALERT_EMAIL = 'dr-alerts@example.test'
    let sentCount = 0
    const mockSender = async () => { sentCount += 1; return { id: 'mock-alert' } }

    const firstAlert = await emitBackupAlert({
      schedule: overdueSchedule,
      alertType: 'missed_backup',
      subject: 'Missed backup',
      summary: 'Missed window',
      emailSender: mockSender,
    })
    assert.equal(firstAlert.alerted, true)
    assert.equal(sentCount, 1)

    const updatedSched = await BackupSchedule.findById(overdueSchedule._id)
    const secondAlert = await emitBackupAlert({
      schedule: updatedSched,
      alertType: 'missed_backup',
      subject: 'Missed backup',
      summary: 'Missed window',
      emailSender: mockSender,
    })
    assert.equal(secondAlert.deduplicated, true)
    assert.equal(sentCount, 1)
    delete process.env.BACKUP_ALERT_EMAIL
  })
})

