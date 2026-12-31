const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase71-backup-ui-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'
process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
process.env.BACKUP_SCHEDULER_TOKEN = 'cf-phase71-scheduler-token-32chars'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const User = require('../src/models/User')
const { BackupJob, BackupSchedule, RestoreVerification } = require('../src/models/Backup')

const ORIGIN = 'http://localhost:5173'

function signJwt(user) {
  return jwt.sign(
    { sub: String(user._id), authVersion: user.authVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
  )
}

describe('Phase 71 — Backup & DR UI Responsiveness, Async Triggers & Verification Counts', () => {
  let server
  let baseUrl = ''
  let superAdmin
  const createdJobIds = []
  const createdVerIds = []

  before(async () => {
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    await Promise.all([
      BackupJob.syncIndexes(),
      BackupSchedule.syncIndexes(),
      RestoreVerification.syncIndexes(),
    ])

    superAdmin = await User.create({
      name: 'Phase71 Super Admin',
      email: `p71.sa.${Date.now()}@careflow.test`,
      password: 'Phase71!SecurePassword#1',
      role: 'super_admin',
      isActive: true,
    })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (createdVerIds.length) {
      await RestoreVerification.deleteMany({ _id: { $in: createdVerIds } }).catch(() => {})
    }
    if (createdJobIds.length) {
      await BackupJob.deleteMany({ _id: { $in: createdJobIds } }).catch(() => {})
    }
    if (superAdmin?._id) {
      await User.deleteOne({ _id: superAdmin._id }).catch(() => {})
    }
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  it('returns separate successfulVerificationsCount and activeRestoreVerification in dr-status', async () => {
    const job = await BackupJob.create({
      backupId: `BKP-P71-${Date.now()}`,
      environment: 'synthetic_test',
      databaseName: mongoose.connection.db.databaseName,
      status: 'restore_verified',
      encrypted: true,
      sha256: 'a'.repeat(64),
      sizeBytes: 2048,
      storageProvider: 'local_operator',
      storageRef: 'backups/synthetic_test/dummy.cfbk',
      completedAt: new Date(),
    })
    createdJobIds.push(job._id)

    const v1 = await RestoreVerification.create({
      verificationId: `RVF-P71-1-${Date.now()}`,
      backupJob: job._id,
      targetDatabase: 'careflow_hms_restorecheck_p71',
      status: 'verified',
      sourceDocCount: 10,
      restoredDocCount: 10,
      collectionCountsMatch: true,
      indexesMatch: true,
      durationMs: 1200,
      verifiedBy: superAdmin._id,
    })
    const v2 = await RestoreVerification.create({
      verificationId: `RVF-P71-2-${Date.now()}`,
      backupJob: job._id,
      targetDatabase: 'careflow_hms_restorecheck_p71',
      status: 'running',
      verifiedBy: superAdmin._id,
    })
    createdVerIds.push(v1._id, v2._id)

    const res = await fetch(`${baseUrl}/backup/dr-status?environment=synthetic_test`, {
      headers: { Origin: ORIGIN, Cookie: `${process.env.COOKIE_NAME}=${signJwt(superAdmin)}` },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.ok(body.data.successfulVerificationsCount >= 1)
    assert.equal(body.data.activeRestoreVerification?.verificationId, v2.verificationId)

    // Duplicate async verify-restore must be rejected with 409 while active verification is running
    const dupRes = await fetch(`${baseUrl}/backup/jobs/${job._id}/verify-restore`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: `${process.env.COOKIE_NAME}=${signJwt(superAdmin)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ async: true }),
    })
    assert.equal(dupRes.status, 409)
    const dupBody = await dupRes.json()
    assert.equal(dupBody.code, 'RESTORE_ALREADY_RUNNING')

    await RestoreVerification.deleteOne({ _id: v2._id })
  })

  it('prevents duplicate concurrent backup triggers when a job is already running', async () => {
    const runningJob = await BackupJob.create({
      backupId: `BKP-P71-RUN-${Date.now()}`,
      environment: 'synthetic_test',
      databaseName: mongoose.connection.db.databaseName,
      status: 'running',
      lockOwner: 'test-worker',
      lockUntil: new Date(Date.now() + 60_000),
      startedAt: new Date(),
    })
    createdJobIds.push(runningJob._id)

    const res = await fetch(`${baseUrl}/backup/schedule/run`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: `${process.env.COOKIE_NAME}=${signJwt(superAdmin)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ environment: 'synthetic_test', force: true, async: true }),
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
    assert.equal(body.data.skipped, true)
    assert.equal(body.data.reason, 'backup_already_running')
  })
})
