const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase44b2-release-candidate-secret-32'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'
process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
process.env.BACKUP_SCHEDULER_TOKEN = 'cf-phase44b2-scheduler-token-32chars'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const { BackupJob, BackupSchedule } = require('../src/models/Backup')
const { resolveBackupStorageMode, getBackupS3Config } = require('../src/services/backupExecutor')
const { getStorageStatus } = require('../src/services/persistentStorage')
const { isLiveWhatsAppEnabled } = require('../src/services/notificationProviders')

const ORIGIN = 'http://localhost:5173'

function signJwt(user) {
  return jwt.sign(
    { sub: String(user._id), authVersion: user.authVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
  )
}

describe('Phase 44B.2 — Final Software Readiness & Release Candidate Verification', () => {
  let server
  let baseUrl = ''
  let hospitalA
  let hospitalB
  let superAdmin
  let adminA
  let adminB
  let patientA
  let patientB
  const savedEnv = {}

  before(async () => {
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    const suffix = Date.now().toString().slice(-6)
    ;[hospitalA, hospitalB] = await Hospital.create([
      { name: `RC Hospital A ${suffix}`, code: `RCA-${suffix}`, email: `rca-${suffix}@example.test`, phone: '+919876540001' },
      { name: `RC Hospital B ${suffix}`, code: `RCB-${suffix}`, email: `rcb-${suffix}@example.test`, phone: '+919876540002' },
    ])
    ;[superAdmin, adminA, adminB] = await User.create([
      { name: 'RC Super Admin', email: `rc.super.${suffix}@example.test`, password: 'Password123!', role: 'super_admin', isActive: true },
      { name: 'RC Admin A', email: `rc.admina.${suffix}@example.test`, password: 'Password123!', role: 'hospital_admin', hospital: hospitalA._id, isActive: true },
      { name: 'RC Admin B', email: `rc.adminb.${suffix}@example.test`, password: 'Password123!', role: 'hospital_admin', hospital: hospitalB._id, isActive: true },
    ])
    ;[patientA, patientB] = await Patient.create([
      { hospital: hospitalA._id, patientId: `HMS-RC-A-${suffix}`, fullName: 'RC Patient A', age: 30, gender: 'male', mobile: '9000011111', createdBy: adminA._id },
      { hospital: hospitalB._id, patientId: `HMS-RC-B-${suffix}`, fullName: 'RC Patient B', age: 29, gender: 'female', mobile: '9000022222', createdBy: adminB._id },
    ])

    server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    try {
      if (server) await new Promise((r) => server.close(r))
      await Promise.all([
        Patient.deleteMany({ _id: { $in: [patientA?._id, patientB?._id].filter(Boolean) } }),
        User.deleteMany({ _id: { $in: [superAdmin?._id, adminA?._id, adminB?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        BackupSchedule.deleteMany({ scheduleKey: 'default:synthetic_test' }),
      ])
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      await mongoose.disconnect()
    }
  })

  async function req(method, urlPath, { user, body } = {}) {
    const headers = { Origin: ORIGIN, 'Content-Type': 'application/json' }
    if (user) headers.Cookie = `${process.env.COOKIE_NAME}=${signJwt(user)}`
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const data = await resp.json().catch(() => ({}))
    return { status: resp.status, data }
  }

  it('requires dedicated BACKUP_S3_* credentials in production without unsafe fallback to FILE_STORAGE_*', () => {
    for (const k of ['HMS_DEPLOY_ENV', 'FILE_STORAGE_BUCKET', 'FILE_STORAGE_ACCESS_KEY_ID', 'FILE_STORAGE_SECRET_ACCESS_KEY', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY', 'BACKUP_STORAGE_PROVIDER']) {
      savedEnv[k] = process.env[k]
    }
    try {
      process.env.HMS_DEPLOY_ENV = 'production'
      process.env.FILE_STORAGE_BUCKET = 'medical-files-bucket'
      process.env.FILE_STORAGE_ACCESS_KEY_ID = 'file-key'
      process.env.FILE_STORAGE_SECRET_ACCESS_KEY = 'file-secret'
      delete process.env.BACKUP_S3_BUCKET
      delete process.env.BACKUP_S3_ACCESS_KEY_ID
      delete process.env.BACKUP_S3_SECRET_ACCESS_KEY
      delete process.env.BACKUP_STORAGE_PROVIDER

      const cfg = getBackupS3Config()
      assert.equal(cfg.configured, false)
      assert.equal(cfg.dedicated, false)
      assert.throws(() => resolveBackupStorageMode(), (err) => err.status === 503 && err.code === 'BACKUP_STORAGE_NOT_CONFIGURED')

      process.env.BACKUP_S3_BUCKET = 'dedicated-prod-backups'
      process.env.BACKUP_S3_ACCESS_KEY_ID = 'backup-key'
      process.env.BACKUP_S3_SECRET_ACCESS_KEY = 'backup-secret'
      const dedicatedCfg = getBackupS3Config()
      assert.equal(dedicatedCfg.configured, true)
      assert.equal(dedicatedCfg.dedicated, true)
      assert.equal(dedicatedCfg.bucket, 'dedicated-prod-backups')
    } finally {
      for (const k of Object.keys(savedEnv)) {
        if (savedEnv[k] === undefined) delete process.env[k]
        else process.env[k] = savedEnv[k]
      }
    }
  })

  it('keeps live Razorpay and live WhatsApp disabled by default and degrades gracefully when external storage is unconfigured', () => {
    assert.notEqual(String(process.env.RAZORPAY_LIVE_ENABLED || 'false').toLowerCase(), 'true')
    assert.equal(isLiveWhatsAppEnabled(), false)

    savedEnv.HMS_DEPLOY_ENV = process.env.HMS_DEPLOY_ENV
    savedEnv.FILE_STORAGE_BUCKET = process.env.FILE_STORAGE_BUCKET
    try {
      process.env.HMS_DEPLOY_ENV = 'staging'
      delete process.env.FILE_STORAGE_BUCKET
      const status = getStorageStatus()
      assert.equal(status.ready, false)
      assert.equal(status.s3Configured, false)
    } finally {
      if (savedEnv.HMS_DEPLOY_ENV === undefined) delete process.env.HMS_DEPLOY_ENV
      else process.env.HMS_DEPLOY_ENV = savedEnv.HMS_DEPLOY_ENV
      if (savedEnv.FILE_STORAGE_BUCKET === undefined) delete process.env.FILE_STORAGE_BUCKET
      else process.env.FILE_STORAGE_BUCKET = savedEnv.FILE_STORAGE_BUCKET
    }
  })

  it('enforces cross-hospital tenant isolation on patients and exposes object coverage clarity in /dr-status', async () => {
    const resA = await req('GET', `/patients/${patientB._id}`, { user: adminA })
    assert.ok([403, 404].includes(resA.status))

    const drRes = await req('GET', '/backup/dr-status', { user: superAdmin })
    assert.equal(drRes.status, 200)
    assert.equal(drRes.data.data.assetBackupCoverage, 'metadata_manifest_only')
    assert.ok(drRes.data.data.objectContentBackupNote.includes('StoredFile metadata manifests'))
  })
})

