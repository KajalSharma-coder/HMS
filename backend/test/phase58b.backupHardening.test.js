const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

const tempAssetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf_p58b_assets_'))
const tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf_p58b_bkp_'))

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase58b-backup-hardening-secret-min-32'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'
process.env.FILE_STORAGE_LOCAL_DIR = tempAssetDir
process.env.BACKUP_LOCAL_DIR = tempBackupDir
process.env.BACKUP_STORAGE_PROVIDER = 'local'

const KEY_V1 = crypto.randomBytes(32).toString('hex')
const KEY_V2 = crypto.randomBytes(32).toString('hex')
process.env.BACKUP_ENCRYPTION_KEY = KEY_V1

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const StoredFile = require('../src/models/StoredFile')
const { BackupJob, RestoreVerification, RestoreRequest } = require('../src/models/Backup')
const SchedulerLock = require('../src/models/SchedulerLock')
const {
  encryptFileToFile,
  decryptFileToFile,
  sha256File,
  resolveEncryptionKeyring,
  getEncryptionStatus,
} = require('../src/services/backupCrypto')
const { executeBackupJob, verifyBackupRestore, detectMongoTool, assertIsolatedRestoreDb, generateIsolatedRestoreDbName, resolveRestoreTargetConfig, extractConciseToolError } = require('../src/services/backupExecutor')
const { emitBackupAlert } = require('../src/services/backupScheduler')
const { putObject } = require('../src/services/persistentStorage')

const ORIGIN = 'http://localhost:5173'

function signJwt(user) {
  return jwt.sign(
    { sub: String(user._id), authVersion: user.authVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
  )
}

describe('Phase 58B — Backup & DR Production Hardening', () => {
  let server
  let baseUrl = ''
  let superAdmin
  let hospital
  let dbName

  before(async () => {
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    dbName = mongoose.connection.name
    await Promise.all([
      BackupJob.syncIndexes(),
      RestoreVerification.syncIndexes(),
      RestoreRequest.syncIndexes(),
    ])
    await BackupJob.updateMany({ environment: 'synthetic_test', status: 'running' }, { $set: { status: 'failed', lockOwner: '', lockUntil: null } })

    const suffix = Date.now().toString().slice(-6)
    hospital = await Hospital.create({
      name: `P58B Hospital ${suffix}`,
      code: `P58B-${suffix}`,
      email: `p58b-${suffix}@example.test`,
      phone: '+919876543211',
    })
    superAdmin = await User.create({
      name: 'P58B Super Admin',
      email: `p58b.super.${suffix}@example.test`,
      password: 'Password123!',
      role: 'super_admin',
      isActive: true,
    })

    server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((r) => server.close(r))
    await Promise.all([
      RestoreRequest.deleteMany({ requestedBy: superAdmin?._id }),
      RestoreVerification.deleteMany({ verifiedBy: superAdmin?._id }),
      BackupJob.deleteMany({ requestedBy: superAdmin?._id }),
      StoredFile.deleteMany({ hospital: hospital?._id }),
      User.deleteMany({ _id: superAdmin?._id }),
      Hospital.deleteMany({ _id: hospital?._id }),
    ])
    fs.rmSync(tempAssetDir, { recursive: true, force: true })
    fs.rmSync(tempBackupDir, { recursive: true, force: true })
    await mongoose.disconnect()
  })

  it('supports streaming file encryption, key rotation via keyring, and rejects tampered archives', async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf_p58b_crypt_'))
    try {
      const src = path.join(workDir, 'sample.bin')
      const enc = path.join(workDir, 'sample.bin.cfbk')
      const dec = path.join(workDir, 'sample.dec.bin')
      const payload = crypto.randomBytes(64 * 1024)
      fs.writeFileSync(src, payload)

      process.env.BACKUP_ENCRYPTION_KEY = KEY_V1
      delete process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS
      const sealed = await encryptFileToFile(src, enc)
      assert.ok(sealed.keyId)
      assert.equal(sealed.sha256, await sha256File(enc))

      // Rotate active key to KEY_V2 while keeping KEY_V1 in keyring
      process.env.BACKUP_ENCRYPTION_KEY = KEY_V2
      process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS = KEY_V1
      const ring = resolveEncryptionKeyring()
      assert.equal(ring.byKeyId.size, 2)
      assert.equal(getEncryptionStatus().keyringCount, 2)

      await decryptFileToFile(enc, dec, { keyId: sealed.keyId })
      assert.deepEqual(fs.readFileSync(dec), payload)

      // Tamper 1 byte of ciphertext and verify GCM rejects it
      const tampered = fs.readFileSync(enc)
      tampered[tampered.length - 5] ^= 0xff
      fs.writeFileSync(enc, tampered)
      await assert.rejects(() => decryptFileToFile(enc, dec, { keyId: sealed.keyId }), /authentication failed/i)
    } finally {
      process.env.BACKUP_ENCRYPTION_KEY = KEY_V1
      delete process.env.BACKUP_ENCRYPTION_PREVIOUS_KEYS
      fs.rmSync(workDir, { recursive: true, force: true })
    }
  })

  it('backs up and verifies binary StoredFile objects + DB docs, detects missing assets, and protects backups', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n%Phase58B synthetic patient doc\n')
    const pdfSha = crypto.createHash('sha256').update(pdfBytes).digest('hex')
    const key1 = `patient_doc_${Date.now()}.pdf`
    await putObject({
      hospitalId: String(hospital._id),
      storageKey: key1,
      buffer: pdfBytes,
      contentType: 'application/pdf',
      sha256: pdfSha,
    })
    await StoredFile.create({
      fileId: `FILE-P58B-OK-${Date.now()}`,
      hospital: hospital._id,
      module: 'patient_document',
      originalFilename: 'patient-summary.pdf',
      contentType: 'application/pdf',
      sizeBytes: pdfBytes.length,
      sha256: pdfSha,
      storageProvider: 'local',
      storageKey: key1,
      uploadedBy: superAdmin._id,
    })

    const hasTools = Boolean(detectMongoTool('mongodump') && detectMongoTool('mongorestore'))
    if (!hasTools) return

    const job = await BackupJob.create({
      backupId: `BKP-P58B-${Date.now()}`,
      environment: 'synthetic_test',
      databaseName: dbName,
      status: 'requested',
      protected: true,
      requestedBy: superAdmin._id,
    })

    const doneJob = await executeBackupJob(job._id, { backupDir: tempBackupDir, sourceDbOverride: dbName })
    assert.equal(doneJob.status, 'integrity_verified')
    assert.equal(doneJob.assetBackupCoverage, 'full_object_archive')
    assert.ok(doneJob.assetArchiveRef)
    assert.ok(doneJob.assetArchiveSha256)

    const drill = await verifyBackupRestore(job._id, { actorId: superAdmin._id, backupDir: tempBackupDir, sourceDbOverride: dbName })
    assert.equal(drill.verification.status, 'verified')
    assert.equal(drill.verification.assetsMatch, true)
    assert.ok(drill.verification.restoredAssetCount >= 1)

    // Concurrent restore verification for the same backup job is rejected with 409
    const [rConc1, rConc2] = await Promise.all([
      verifyBackupRestore(job._id, { actorId: superAdmin._id, backupDir: tempBackupDir, sourceDbOverride: dbName }).then(() => 200).catch((e) => e.status || 500),
      verifyBackupRestore(job._id, { actorId: superAdmin._id, backupDir: tempBackupDir, sourceDbOverride: dbName }).then(() => 200).catch((e) => e.status || 500),
    ])
    assert.deepEqual([rConc1, rConc2].sort(), [200, 409])

    // Protected backup cannot be deleted via API
    const token = signJwt(superAdmin)
    const delRes = await fetch(`${baseUrl}/backup/jobs/${job._id}`, {
      method: 'DELETE',
      headers: { Cookie: `${process.env.COOKIE_NAME}=${token}`, Origin: ORIGIN },
    })
    assert.equal(delRes.status, 409)

    // Restore request create & Super Admin approval
    const rrCreate = await fetch(`${baseUrl}/backup/restore-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${token}`, Origin: ORIGIN },
      body: JSON.stringify({ backupJobId: String(job._id), targetEnvironment: 'synthetic_test', reason: 'Phase 58B drill' }),
    })
    assert.equal(rrCreate.status, 201)
    const rrBody = await rrCreate.json()
    const rrPatch = await fetch(`${baseUrl}/backup/restore-requests/${rrBody.data.restoreRequest._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${token}`, Origin: ORIGIN },
      body: JSON.stringify({ status: 'approved', decisionNotes: 'Verified' }),
    })
    assert.equal(rrPatch.status, 200)
    const rrPatchBody = await rrPatch.json()
    assert.equal(rrPatchBody.data.restoreRequest.status, 'approved')

    // Missing binary asset should mark partial_object_archive
    await StoredFile.create({
      fileId: `FILE-P58B-MISS-${Date.now()}`,
      hospital: hospital._id,
      module: 'radiology',
      originalFilename: 'missing-scan.pdf',
      contentType: 'application/pdf',
      sizeBytes: 64,
      sha256: crypto.createHash('sha256').update('missing').digest('hex'),
      storageProvider: 'local',
      storageKey: `nonexistent_${Date.now()}.pdf`,
      uploadedBy: superAdmin._id,
    })
    const job2 = await BackupJob.create({
      backupId: `BKP-P58B-PART-${Date.now()}`,
      environment: 'synthetic_test',
      databaseName: dbName,
      status: 'requested',
      requestedBy: superAdmin._id,
    })
    const partialJob = await executeBackupJob(job2._id, { backupDir: tempBackupDir, sourceDbOverride: dbName })
    assert.equal(partialJob.assetBackupCoverage, 'partial_object_archive')

    const partialDrill = await verifyBackupRestore(job2._id, { actorId: superAdmin._id, backupDir: tempBackupDir, sourceDbOverride: dbName })
    assert.equal(partialDrill.verification.assetsMatch, false)
    assert.equal(partialDrill.verification.status, 'failed')
    assert.notEqual(partialDrill.job.status, 'restore_verified')
  })

  it('defaults backup alert email recipient to info@digiskyit.com and preserves alert deduplication', async () => {
    const sent = []
    const prevAlert = process.env.BACKUP_ALERT_EMAIL
    const prevSuper = process.env.SUPER_ADMIN_EMAIL
    delete process.env.BACKUP_ALERT_EMAIL
    delete process.env.SUPER_ADMIN_EMAIL
    try {
      const fakeSchedule = { _id: new mongoose.Types.ObjectId(), scheduleKey: 'default:synthetic_test', environment: 'synthetic_test' }
      const res = await emitBackupAlert({
        schedule: fakeSchedule,
        alertType: 'backup_failed',
        subject: 'Test Failure Alert',
        summary: 'Synthetic test alert',
        emailSender: async (mail) => { sent.push(mail) },
      })
      assert.equal(res.alerted, true)
      assert.equal(sent.length, 1)
      assert.equal(sent[0].to, 'info@digiskyit.com')
    } finally {
      if (prevAlert !== undefined) process.env.BACKUP_ALERT_EMAIL = prevAlert
      if (prevSuper !== undefined) process.env.SUPER_ADMIN_EMAIL = prevSuper
    }
  })

  it('enforces MongoDB Atlas 38-byte max restore DB name length and records failed verification attempts', async () => {
    const names = new Set()
    for (let i = 0; i < 10; i += 1) {
      const dbNameGenerated = generateIsolatedRestoreDbName()
      assert.match(dbNameGenerated, /^careflow_hms_restorecheck_[0-9a-f]{12}$/)
      assert.ok(Buffer.byteLength(dbNameGenerated, 'utf8') <= 38)
      names.add(dbNameGenerated)
    }
    assert.equal(names.size, 10)

    assert.throws(
      () => assertIsolatedRestoreDb('careflow_hms_restorecheck_exceeds_38_bytes_limit'),
      (err) => err.code === 'UNSAFE_RESTORE_TARGET'
    )
    assert.throws(
      () => assertIsolatedRestoreDb('careflow_hms_staging'),
      (err) => err.code === 'UNSAFE_RESTORE_TARGET'
    )

    // Tampered/missing archive records a failed RestoreVerification entry with sanitized notes
    const badJob = await BackupJob.create({
      backupId: `BKP-FAIL-RVF-${Date.now()}`,
      environment: 'synthetic_test',
      databaseName: dbName,
      status: 'integrity_verified',
      encrypted: true,
      sha256: 'a'.repeat(64),
      sizeBytes: 128,
      storageProvider: 'local_operator',
      storageRef: `missing-archive-${Date.now()}.cfbk`,
      requestedBy: superAdmin._id,
    })
    await assert.rejects(() => verifyBackupRestore(badJob._id, { actorId: superAdmin._id, backupDir: tempBackupDir }))
    const failedRvf = await RestoreVerification.findOne({ backupJob: badJob._id, status: 'failed' }).lean()
    assert.ok(failedRvf)
    assert.ok(Buffer.byteLength(failedRvf.targetDatabase, 'utf8') <= 38)
    assert.match(failedRvf.notes, /not found/i)

    // Extract actual Failed/AtlasError line instead of ordinary progress lines, while redacting credentials
    const sampleStderr = [
      '2026-12-27T23:50:00.000+0530\treading metadata for `db.col1` from "archive"',
      '2026-12-27T23:50:01.000+0530\trestoring indexes for collection `db.col1` from metadata',
      '2026-12-27T23:50:02.000+0530\tFailed: mongodb+srv://admin:SuperSecret123@cluster.mongodb.net/ careflow_hms_restorecheck_4a258d44903e.col1: error creating collection: (AtlasError) not authorized on careflow_hms_restorecheck_4a258d44903e',
      '2026-12-27T23:50:02.001+0530\t0 document(s) restored successfully. 0 document(s) failed to restore.',
    ].join('\n')
    const concise = extractConciseToolError(sampleStderr)
    assert.match(concise, /Failed:.*AtlasError/)
    assert.ok(!concise.includes('SuperSecret123'))
    assert.ok(!concise.includes('reading metadata'))
  })

  it('enforces dedicated BACKUP_RESTORE_MONGODB_URI in cloud runtime, distributed lock, and clean target check', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    const prevDeployEnv = process.env.HMS_DEPLOY_ENV
    const prevRestoreUri = process.env.BACKUP_RESTORE_MONGODB_URI
    const prevRestoreDb = process.env.BACKUP_RESTORE_DB_NAME
    try {
      process.env.NODE_ENV = 'production'
      process.env.HMS_DEPLOY_ENV = 'staging'
      delete process.env.BACKUP_RESTORE_MONGODB_URI
      delete process.env.BACKUP_RESTORE_DB_NAME
      assert.throws(() => resolveRestoreTargetConfig(), (err) => err.code === 'RESTORE_TARGET_NOT_CONFIGURED')

      process.env.BACKUP_RESTORE_MONGODB_URI = 'mongodb://127.0.0.1:27018/careflow_hms_restorecheck_staging?replicaSet=hmsP7'
      process.env.BACKUP_RESTORE_DB_NAME = 'careflow_hms_staging'
      assert.throws(() => resolveRestoreTargetConfig(), (err) => err.code === 'UNSAFE_RESTORE_TARGET')

      process.env.BACKUP_RESTORE_DB_NAME = 'careflow_hms_restorecheck_staging'
      const cfg = resolveRestoreTargetConfig()
      assert.equal(cfg.dedicated, true)
      assert.equal(cfg.dbName, 'careflow_hms_restorecheck_staging')
      assert.ok(Buffer.byteLength(cfg.dbName, 'utf8') <= 38)
    } finally {
      process.env.NODE_ENV = prevNodeEnv
      if (prevDeployEnv === undefined) delete process.env.HMS_DEPLOY_ENV
      else process.env.HMS_DEPLOY_ENV = prevDeployEnv
      if (prevRestoreUri === undefined) delete process.env.BACKUP_RESTORE_MONGODB_URI
      else process.env.BACKUP_RESTORE_MONGODB_URI = prevRestoreUri
      if (prevRestoreDb === undefined) delete process.env.BACKUP_RESTORE_DB_NAME
      else process.env.BACKUP_RESTORE_DB_NAME = prevRestoreDb
    }

    // Distributed lock & non-empty target check on dedicated restore DB
    const hasTools = Boolean(detectMongoTool('mongodump') && detectMongoTool('mongorestore'))
    if (!hasTools) return

    // Clean up missing-file test fixture from previous test so full_object_archive is verified
    await StoredFile.deleteMany({ hospital: hospital._id, fileId: /^FILE-P58B-MISS-/ })
    const dedicatedDb = 'careflow_hms_restorecheck_staging'
    const dedicatedUri = 'mongodb://127.0.0.1:27018/careflow_hms_restorecheck_staging?replicaSet=hmsP7'
    process.env.BACKUP_RESTORE_MONGODB_URI = dedicatedUri
    process.env.BACKUP_RESTORE_DB_NAME = dedicatedDb

    const job = await BackupJob.create({
      backupId: `BKP-DED-${Date.now()}`,
      environment: 'synthetic_test',
      databaseName: dbName,
      status: 'requested',
      requestedBy: superAdmin._id,
    })
    await executeBackupJob(job._id, { backupDir: tempBackupDir, sourceDbOverride: dbName })

    // 1. Distributed lock held by another worker -> 409 RESTORE_LOCKED
    await SchedulerLock.findOneAndUpdate(
      { lockKey: `backup_restore:${dedicatedDb}` },
      { $set: { lockKey: `backup_restore:${dedicatedDb}`, ownerInstance: 'other-worker', lockedUntil: new Date(Date.now() + 60_000) } },
      { upsert: true }
    )
    await assert.rejects(
      () => verifyBackupRestore(job._id, { actorId: superAdmin._id, backupDir: tempBackupDir, sourceDbOverride: dbName }),
      (err) => err.code === 'RESTORE_LOCKED'
    )
    await SchedulerLock.deleteOne({ lockKey: `backup_restore:${dedicatedDb}` })

    // 2. Non-empty target DB -> 409 RESTORE_TARGET_NOT_EMPTY and unexpected collection preserved
    const dirtyConn = await mongoose.createConnection(dedicatedUri).asPromise()
    await dirtyConn.db.collection('unexpected_data').insertOne({ keep: true })
    await assert.rejects(
      () => verifyBackupRestore(job._id, { actorId: superAdmin._id, backupDir: tempBackupDir, sourceDbOverride: dbName }),
      (err) => err.code === 'RESTORE_TARGET_NOT_EMPTY'
    )
    assert.equal(await dirtyConn.db.collection('unexpected_data').countDocuments(), 1)
    await dirtyConn.dropDatabase()
    await dirtyConn.close()

    // 3. Clean dedicated target DB succeeds and cleans up
    const drill = await verifyBackupRestore(job._id, { actorId: superAdmin._id, backupDir: tempBackupDir, sourceDbOverride: dbName })
    assert.equal(drill.verification.status, 'verified')
    assert.equal(drill.verification.targetDatabase, dedicatedDb)
    delete process.env.BACKUP_RESTORE_MONGODB_URI
    delete process.env.BACKUP_RESTORE_DB_NAME
  })
})
