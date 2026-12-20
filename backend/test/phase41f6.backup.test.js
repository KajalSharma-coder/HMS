const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f6-backup-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const {
  BackupJob,
  BackupSchedule,
  RestoreVerification,
  RestoreRequest,
  ExportJob,
} = require('../src/models/Backup')
const {
  encryptBuffer,
  decryptBuffer,
  sha256Hex,
  sanitizeSpreadsheetCell,
  toSafeCsv,
  resolveEncryptionKey,
} = require('../src/services/backupCrypto')

const ORIGIN = 'http://localhost:5173'
const MONGODUMP = fs.existsSync('C:\\Program Files\\MongoDB\\Tools\\100\\bin\\mongodump.exe')
  ? 'C:\\Program Files\\MongoDB\\Tools\\100\\bin\\mongodump.exe'
  : 'mongodump'
const MONGORESTORE = fs.existsSync('C:\\Program Files\\MongoDB\\Tools\\100\\bin\\mongorestore.exe')
  ? 'C:\\Program Files\\MongoDB\\Tools\\100\\bin\\mongorestore.exe'
  : 'mongorestore'

function cookieFor(u) {
  const t = jwt.sign(
    { sub: String(u._id), authVersion: u.authVersion || 0 },
    process.env.JWT_SECRET,
    { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' }
  )
  return `${process.env.COOKIE_NAME}=${t}`
}

describe('Phase 41F.6 — Backup, Restore Drill, DR Security & Data Export', () => {
  let server
  let baseUrl
  let superCookie
  let adminACookie
  let adminBCookie
  let hospitalA
  let hospitalB
  let superUser
  let adminA
  let adminB
  let patientA
  let savedKey
  let savedExportDir
  let savedOrigins
  let tempDir
  let suffix

  async function api(method, urlPath, cookie, body, extraHeaders = {}) {
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Origin: ORIGIN,
        Cookie: cookie,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await resp.text()
    let json = {}
    try { json = JSON.parse(text) } catch { /* non-json response */ }
    return { status: resp.status, text, json, headers: resp.headers }
  }

  before(async () => {
    savedKey = process.env.BACKUP_ENCRYPTION_KEY
    savedExportDir = process.env.EXPORT_STORAGE_DIR
    savedOrigins = process.env.ALLOWED_ORIGINS
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-41f6-'))
    process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
    process.env.EXPORT_STORAGE_DIR = path.join(tempDir, 'exports')
    process.env.ALLOWED_ORIGINS = ORIGIN

    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    await Promise.all([
      BackupJob.syncIndexes(),
      BackupSchedule.syncIndexes(),
      RestoreVerification.syncIndexes(),
      RestoreRequest.syncIndexes(),
      ExportJob.syncIndexes(),
    ])

    suffix = Date.now().toString(36)
    hospitalA = await Hospital.create({
      name: `Backup Drill Hospital A ${suffix}`,
      code: `BKA-${suffix}`.slice(0, 16),
      email: `bka-${suffix}@example.test`,
      publicSlug: `bka-${suffix}`,
      isActive: true,
    })
    hospitalB = await Hospital.create({
      name: `Backup Drill Hospital B ${suffix}`,
      code: `BKB-${suffix}`.slice(0, 16),
      email: `bkb-${suffix}@example.test`,
      publicSlug: `bkb-${suffix}`,
      isActive: true,
    })

    superUser = await User.create({
      name: 'Super Admin 41F6',
      email: `sa-41f6-${suffix}@example.test`,
      password: 'Password@12345',
      role: 'super_admin',
      isActive: true,
    })
    adminA = await User.create({
      name: 'Admin A 41F6',
      email: `ha-41f6-${suffix}@example.test`,
      password: 'Password@12345',
      role: 'hospital_admin',
      hospital: hospitalA._id,
      isActive: true,
    })
    adminB = await User.create({
      name: 'Admin B 41F6',
      email: `hb-41f6-${suffix}@example.test`,
      password: 'Password@12345',
      role: 'hospital_admin',
      hospital: hospitalB._id,
      isActive: true,
    })

    patientA = await Patient.create({
      hospital: hospitalA._id,
      patientId: `HMS-41F6-${suffix}`,
      fullName: '=SUM(1+1) Formula Test Patient',
      age: 34,
      gender: 'female',
      mobile: '9000004160',
      email: `pat-41f6-${suffix}@example.test`,
      passwordHash: 'secret-hash-must-never-export',
      createdBy: adminA._id,
    })

    superCookie = cookieFor(superUser)
    adminACookie = cookieFor(adminA)
    adminBCookie = cookieFor(adminB)

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`
        resolve()
      })
    })
  })

  after(async () => {
    try {
      if (server) await new Promise((resolve) => server.close(resolve))
      await Promise.all([
        ExportJob.deleteMany({ hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        RestoreRequest.deleteMany({ requestedBy: superUser?._id }),
        BackupJob.deleteMany({ requestedBy: superUser?._id }),
        Patient.deleteMany({ _id: patientA?._id }),
        User.deleteMany({ _id: { $in: [superUser?._id, adminA?._id, adminB?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
      ])
    } finally {
      if (savedKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY
      else process.env.BACKUP_ENCRYPTION_KEY = savedKey
      if (savedExportDir === undefined) delete process.env.EXPORT_STORAGE_DIR
      else process.env.EXPORT_STORAGE_DIR = savedExportDir
      if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS
      else process.env.ALLOWED_ORIGINS = savedOrigins
      if (tempDir && fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true })
      await mongoose.disconnect()
    }
  })

  it('rejects hospital_admin from all platform-only backup & DR endpoints (403)', async () => {
    const r1 = await api('GET', '/api/v1/backup/dr-status', adminACookie)
    assert.equal(r1.status, 403)

    const r2 = await api('GET', '/api/v1/backup/jobs', adminACookie)
    assert.equal(r2.status, 403)

    const r3 = await api('POST', '/api/v1/backup/jobs', adminACookie, { environment: 'staging', reason: 'unauthorized attempt' })
    assert.equal(r3.status, 403)

    const r4 = await api('GET', '/api/v1/backup/restore-requests', adminACookie)
    assert.equal(r4.status, 403)
  })

  it('allows super_admin DR status, idempotent BackupJob creation, and enforces delete guards', async () => {
    const dr = await api('GET', '/api/v1/backup/dr-status', superCookie)
    assert.equal(dr.status, 200)
    assert.equal(dr.json.data.indexesReady, true)
    assert.equal(dr.json.data.externalStorageStatus, 'deferred_not_configured')
    assert.equal(dr.json.data.runtimeCapabilities.encryptionConfigured, true)

    const idemKey = `idem-41f6-${suffix}`
    const created = await api('POST', '/api/v1/backup/jobs', superCookie, {
      environment: 'synthetic_test',
      reason: 'Phase 41F.6 test',
      protected: true,
    }, { 'Idempotency-Key': idemKey })
    assert.equal(created.status, 201)
    const jobId = created.json.data.job._id

    const dup = await api('POST', '/api/v1/backup/jobs', superCookie, {
      environment: 'synthetic_test',
      reason: 'Duplicate retry',
    }, { 'Idempotency-Key': idemKey })
    assert.equal(dup.status, 200)
    assert.equal(dup.json.duplicate, true)
    assert.equal(dup.json.data.job._id, jobId)

    // Protected backup cannot be deleted
    const delProtected = await api('DELETE', `/api/v1/backup/jobs/${jobId}`, superCookie)
    assert.equal(delProtected.status, 409)

    // Unprotect but mark as last recoverable -> still blocked
    await BackupJob.updateOne({ _id: jobId }, { $set: { protected: false, status: 'restore_verified' } })
    const delLast = await api('DELETE', `/api/v1/backup/jobs/${jobId}`, superCookie)
    assert.equal(delLast.status, 409)

    // RestoreRequest workflow requires approval (no one-click restore)
    const rr = await api('POST', '/api/v1/backup/restore-requests', superCookie, {
      backupJobId: jobId,
      targetEnvironment: 'synthetic_test',
      reason: 'Planned DR verification',
    })
    assert.equal(rr.status, 201)
    assert.equal(rr.json.data.restoreRequest.status, 'pending_approval')
  })

  it('enforces hospital export allowlist, formula neutralization, secret exclusion, tenant isolation, expiry & tamper rejection', async () => {
    // Reject arbitrary dataset
    const badDs = await api('POST', '/api/v1/backup/exports', adminACookie, { dataset: 'users_secrets', format: 'json' })
    assert.equal(badDs.status, 400)

    // CSV export with formula injection neutralization & no secrets
    const csvExp = await api('POST', '/api/v1/backup/exports', adminACookie, { dataset: 'patients', format: 'csv' })
    assert.equal(csvExp.status, 201)
    const csvExportId = csvExp.json.data.exportJob._id

    const dlCsv = await api('GET', `/api/v1/backup/exports/${csvExportId}/download`, adminACookie)
    assert.equal(dlCsv.status, 200)
    assert.match(dlCsv.text, /'=SUM\(1\+1\) Formula Test Patient/)
    assert.equal(dlCsv.text.includes('passwordHash'), false)
    assert.equal(dlCsv.text.includes('secret-hash-must-never-export'), false)

    // Cross-hospital download strictly rejected (404)
    const crossDl = await api('GET', `/api/v1/backup/exports/${csvExportId}/download`, adminBCookie)
    assert.equal(crossDl.status, 404)

    // JSON export -> expire -> 410
    const jsonExp = await api('POST', '/api/v1/backup/exports', adminACookie, { dataset: 'patients', format: 'json' })
    assert.equal(jsonExp.status, 201)
    const jsonExportId = jsonExp.json.data.exportJob._id
    const dlJson = await api('GET', `/api/v1/backup/exports/${jsonExportId}/download`, adminACookie)
    assert.equal(dlJson.status, 200)
    assert.equal(dlJson.text.includes('passwordHash'), false)

    await ExportJob.updateOne({ _id: jsonExportId }, { $set: { expiresAt: new Date(Date.now() - 60_000) } })
    const dlExpired = await api('GET', `/api/v1/backup/exports/${jsonExportId}/download`, adminACookie)
    assert.equal(dlExpired.status, 410)

    // Tamper CSV checksum -> 500 integrity failure
    await ExportJob.updateOne({ _id: csvExportId }, { $set: { sha256: '0'.repeat(64) } })
    const dlTampered = await api('GET', `/api/v1/backup/exports/${csvExportId}/download`, adminACookie)
    assert.equal(dlTampered.status, 500)
  })

  it('encrypts/decrypts AES-256-GCM archives, fails closed without valid key, and rejects tampering', () => {
    const sample = Buffer.from(JSON.stringify({ ok: true, count: 42 }), 'utf8')
    const enc = encryptBuffer(sample)
    assert.equal(enc.version, 'v1-aes-256-gcm')
    assert.equal(decryptBuffer(enc.buffer).toString('utf8'), sample.toString('utf8'))

    // Tamper last byte
    const tampered = Buffer.from(enc.buffer)
    tampered[tampered.length - 1] ^= 0xff
    assert.throws(() => decryptBuffer(tampered), (err) => err.code === 'BACKUP_TAMPERED')

    // Truncated archive
    assert.throws(() => decryptBuffer(Buffer.from('short')), (err) => err.code === 'BACKUP_CORRUPTED')

    // Formula neutralization unit checks
    assert.equal(sanitizeSpreadsheetCell('=CMD()'), "'=CMD()")
    assert.equal(sanitizeSpreadsheetCell('+123'), "'+123")
    assert.equal(sanitizeSpreadsheetCell('@evil'), "'@evil")
    assert.match(toSafeCsv([{ a: '=1+1' }], ['a']), /"'=1\+1"/)

    // Missing / invalid key fails closed with 503
    const orig = process.env.BACKUP_ENCRYPTION_KEY
    try {
      delete process.env.BACKUP_ENCRYPTION_KEY
      assert.throws(() => resolveEncryptionKey(), (err) => err.status === 503 && err.code === 'BACKUP_ENCRYPTION_KEY_MISSING')
      process.env.BACKUP_ENCRYPTION_KEY = 'too-short'
      assert.throws(() => resolveEncryptionKey(), (err) => err.status === 503 && err.code === 'BACKUP_ENCRYPTION_KEY_INVALID')
    } finally {
      process.env.BACKUP_ENCRYPTION_KEY = orig
    }
  })

  it('executes a real local mongodump -> AES-256-GCM encrypt -> verify -> decrypt -> isolated mongorestore drill', async () => {
    const drillStamp = `${Date.now()}`
    const srcDbName = `careflow_hms_backup_drill_src_${drillStamp}`
    const dstDbName = `careflow_hms_restorecheck_${drillStamp}`
    const localBaseUri = 'mongodb://127.0.0.1:27018/?directConnection=true'
    const srcConn = await mongoose.createConnection(`mongodb://127.0.0.1:27018/${srcDbName}?directConnection=true`).asPromise()
    const dstConn = await mongoose.createConnection(`mongodb://127.0.0.1:27018/${dstDbName}?directConnection=true`).asPromise()

    const plainArchive = path.join(tempDir, `${srcDbName}.archive.gz`)
    const encArchive = `${plainArchive}.cfbk`
    const decArchive = path.join(tempDir, `${srcDbName}.decrypted.archive.gz`)

    try {
      // Seed synthetic source docs + custom unique index
      const patients = srcConn.db.collection('synthetic_patients')
      await patients.createIndex({ patientCode: 1 }, { unique: true, name: 'patientCode_1' })
      await patients.insertMany([
        { patientCode: 'DRILL-001', fullName: 'Synthetic One', balancePaise: 50000 },
        { patientCode: 'DRILL-002', fullName: 'Synthetic Two', balancePaise: 120000 },
        { patientCode: 'DRILL-003', fullName: 'Synthetic Three', balancePaise: 0 },
      ])
      const visits = srcConn.db.collection('synthetic_visits')
      await visits.insertMany([
        { visitCode: 'VIS-001', patientCode: 'DRILL-001', status: 'completed' },
        { visitCode: 'VIS-002', patientCode: 'DRILL-002', status: 'scheduled' },
      ])

      // 1. Real mongodump --gzip --archive
      execFileSync(MONGODUMP, [`--uri=${localBaseUri}`, `--db=${srcDbName}`, '--gzip', `--archive=${plainArchive}`], { timeout: 30_000 })
      const plainBuf = fs.readFileSync(plainArchive)
      assert.ok(plainBuf.length > 0, 'mongodump archive must be non-empty')

      // 2. Encrypt with AES-256-GCM
      const enc = encryptBuffer(plainBuf)
      fs.writeFileSync(encArchive, enc.buffer)
      fs.unlinkSync(plainArchive)

      // 3. Verify SHA-256 checksum & reject tampered copy
      const diskBuf = fs.readFileSync(encArchive)
      assert.equal(sha256Hex(diskBuf), enc.sha256)
      const tamperedCopy = Buffer.from(diskBuf)
      tamperedCopy[tamperedCopy.length - 2] ^= 0xaa
      assert.throws(() => decryptBuffer(tamperedCopy), (err) => err.code === 'BACKUP_TAMPERED')

      // 4. Decrypt & run isolated mongorestore
      const restoredPlain = decryptBuffer(diskBuf)
      fs.writeFileSync(decArchive, restoredPlain)
      execFileSync(MONGORESTORE, [
        `--uri=${localBaseUri}`,
        '--gzip',
        `--archive=${decArchive}`,
        `--nsFrom=${srcDbName}.*`,
        `--nsTo=${dstDbName}.*`,
        '--drop',
      ], { timeout: 30_000 })

      // 5. Assert exact document counts and indexes match
      const dstPatientCount = await dstConn.db.collection('synthetic_patients').countDocuments()
      const dstVisitCount = await dstConn.db.collection('synthetic_visits').countDocuments()
      const dstIndexes = await dstConn.db.collection('synthetic_patients').indexes()
      assert.equal(dstPatientCount, 3)
      assert.equal(dstVisitCount, 2)
      assert.ok(dstIndexes.some((idx) => idx.name === 'patientCode_1' && idx.unique === true), 'Unique index must be restored')
    } finally {
      await srcConn.dropDatabase().catch(() => {})
      await dstConn.dropDatabase().catch(() => {})
      await srcConn.close().catch(() => {})
      await dstConn.close().catch(() => {})
    }
  })
})
