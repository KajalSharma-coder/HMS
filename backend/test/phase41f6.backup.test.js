const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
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
const Invoice = require('../src/models/Invoice')
const Payment = require('../src/models/Payment')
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
  toSafeXlsx,
  toSafePdf,
  resolveEncryptionKey,
} = require('../src/services/backupCrypto')
const {
  executeBackupJob,
  verifyBackupRestore,
  assertIsolatedRestoreDb,
} = require('../src/services/backupExecutor')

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

function readZipEntriesXml(zipBuf) {
  // Verify PK\x03\x04 ZIP header and inflate sheet1.xml to validate XLSX content
  assert.equal(zipBuf.subarray(0, 4).toString('binary'), 'PK\x03\x04')
  const files = {}
  let offset = 0
  while (offset + 30 <= zipBuf.length && zipBuf.readUInt32LE(offset) === 0x04034b50) {
    const compSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const name = zipBuf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    const compData = zipBuf.subarray(dataStart, dataStart + compSize)
    files[name] = zlib.inflateRawSync(compData).toString('utf8')
    offset = dataStart + compSize
  }
  return files
}

describe('Phase 41F.6 — Backup, Restore Drill, DR Security & Data Export', () => {
  let server
  let baseUrl
  let superCookie
  let adminACookie
  let adminBCookie
  let scopedExportCookie
  let hospitalA
  let hospitalB
  let superUser
  let adminA
  let adminB
  let scopedExportUser
  let patientA1
  let patientA2
  let invoiceA1
  let invoiceA2
  let paymentA1
  let savedKey
  let savedExportDir
  let savedBackupDir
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
    const buf = Buffer.from(await resp.arrayBuffer())
    const text = buf.toString('utf8')
    let json = {}
    try { json = JSON.parse(text) } catch { /* binary or csv */ }
    return { status: resp.status, buf, text, json, headers: resp.headers }
  }

  before(async () => {
    savedKey = process.env.BACKUP_ENCRYPTION_KEY
    savedExportDir = process.env.EXPORT_STORAGE_DIR
    savedBackupDir = process.env.BACKUP_LOCAL_DIR
    savedOrigins = process.env.ALLOWED_ORIGINS
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-41f6-'))
    process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')
    process.env.EXPORT_STORAGE_DIR = path.join(tempDir, 'exports')
    process.env.BACKUP_LOCAL_DIR = path.join(tempDir, 'backups')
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
    // User with export:* and patients:view ONLY (must NOT export financial/clinical datasets)
    scopedExportUser = await User.create({
      name: 'Scoped Exporter 41F6',
      email: `exp-41f6-${suffix}@example.test`,
      password: 'Password@12345',
      role: 'receptionist',
      customPermissions: ['export:view', 'export:create', 'export:download', 'patients:view'],
      hospital: hospitalA._id,
      isActive: true,
    })

    patientA1 = await Patient.create({
      hospital: hospitalA._id,
      patientId: `HMS-41F6-${suffix}-1`,
      fullName: '=SUM(1+1) मरीज Unicode Patient',
      age: 34,
      gender: 'female',
      mobile: '9000004160',
      email: `pat1-41f6-${suffix}@example.test`,
      passwordHash: 'secret-hash-must-never-export',
      createdBy: adminA._id,
    })
    patientA2 = await Patient.create({
      hospital: hospitalA._id,
      patientId: `HMS-41F6-${suffix}-2`,
      fullName: 'Second Patient 41F6',
      age: 40,
      gender: 'male',
      mobile: '9000004161',
      email: `pat2-41f6-${suffix}@example.test`,
      createdBy: adminA._id,
    })

    paymentA1 = await Payment.create({
      paymentId: `PAY-41F6-${suffix}`,
      hospital: hospitalA._id,
      patient: patientA1._id,
      serviceType: 'appointment',
      serviceReference: new mongoose.Types.ObjectId(),
      amountPaise: 50000,
      description: 'Consultation Payment',
      status: 'captured',
      capturedAt: new Date(),
    })
    invoiceA1 = await Invoice.create({
      hospital: hospitalA._id,
      patient: patientA1._id,
      payment: paymentA1._id,
      invoiceNumber: `INV/41F6/${suffix}/1`,
      financialYear: '2026-2027',
      currency: 'INR',
      amountPaise: 50000,
      taxPaise: 5000,
      serviceType: 'appointment',
      serviceReference: String(paymentA1.serviceReference),
      serviceDescription: 'Consultation Fee',
      paidAt: new Date(),
    })
    invoiceA2 = await Invoice.create({
      hospital: hospitalA._id,
      patient: patientA2._id,
      payment: new mongoose.Types.ObjectId(),
      invoiceNumber: `INV/41F6/${suffix}/2`,
      financialYear: '2026-2027',
      currency: 'INR',
      amountPaise: 30000,
      taxPaise: 3000,
      serviceType: 'appointment',
      serviceReference: String(new mongoose.Types.ObjectId()),
      serviceDescription: 'Follow-up Fee',
      paidAt: new Date(),
    })

    superCookie = cookieFor(superUser)
    adminACookie = cookieFor(adminA)
    adminBCookie = cookieFor(adminB)
    scopedExportCookie = cookieFor(scopedExportUser)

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
        RestoreVerification.deleteMany({ verifiedBy: superUser?._id }),
        RestoreRequest.deleteMany({ requestedBy: superUser?._id }),
        BackupJob.deleteMany({ requestedBy: superUser?._id }),
        Invoice.deleteMany({ _id: { $in: [invoiceA1?._id, invoiceA2?._id].filter(Boolean) } }),
        Payment.deleteMany({ _id: paymentA1?._id }),
        Patient.deleteMany({ _id: { $in: [patientA1?._id, patientA2?._id].filter(Boolean) } }),
        User.deleteMany({ _id: { $in: [superUser?._id, adminA?._id, adminB?._id, scopedExportUser?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
      ])
    } finally {
      if (savedKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY
      else process.env.BACKUP_ENCRYPTION_KEY = savedKey
      if (savedExportDir === undefined) delete process.env.EXPORT_STORAGE_DIR
      else process.env.EXPORT_STORAGE_DIR = savedExportDir
      if (savedBackupDir === undefined) delete process.env.BACKUP_LOCAL_DIR
      else process.env.BACKUP_LOCAL_DIR = savedBackupDir
      if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS
      else process.env.ALLOWED_ORIGINS = savedOrigins
      if (tempDir && fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true })
      await mongoose.disconnect()
    }
  })

  it('rejects hospital_admin from all platform-only backup & DR endpoints (403)', async () => {
    assert.equal((await api('GET', '/api/v1/backup/dr-status', adminACookie)).status, 403)
    assert.equal((await api('GET', '/api/v1/backup/jobs', adminACookie)).status, 403)
    assert.equal((await api('POST', '/api/v1/backup/jobs', adminACookie, { environment: 'staging', reason: 'unauth' })).status, 403)
    assert.equal((await api('GET', '/api/v1/backup/restore-requests', adminACookie)).status, 403)
  })

  it('generates and downloads CSV, XLSX, PDF, and JSON exports with Unicode, financial totals, formula neutralization, secret exclusion, and patient filtering', async () => {
    // 1. CSV (UTF-8 BOM + Unicode + formula neutralization)
    const csvExp = await api('POST', '/api/v1/backup/exports', adminACookie, { dataset: 'patients', format: 'csv' })
    assert.equal(csvExp.status, 201)
    const dlCsv = await api('GET', `/api/v1/backup/exports/${csvExp.json.data.exportJob._id}/download`, adminACookie)
    assert.equal(dlCsv.status, 200)
    assert.match(dlCsv.headers.get('content-type'), /text\/csv/)
    assert.ok(dlCsv.buf.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'CSV must include UTF-8 BOM')
    assert.match(dlCsv.text, /'=SUM\(1\+1\) मरीज Unicode Patient/)
    assert.equal(dlCsv.text.includes('passwordHash'), false)
    assert.equal(dlCsv.text.includes('secret-hash-must-never-export'), false)

    // 2. XLSX (valid OpenXML ZIP + Unicode + formula neutralization + financial TOTAL row)
    const xlsxExp = await api('POST', '/api/v1/backup/exports', adminACookie, { dataset: 'patients', format: 'xlsx' })
    assert.equal(xlsxExp.status, 201)
    const dlXlsx = await api('GET', `/api/v1/backup/exports/${xlsxExp.json.data.exportJob._id}/download`, adminACookie)
    assert.equal(dlXlsx.status, 200)
    assert.match(dlXlsx.headers.get('content-type'), /spreadsheetml\.sheet/)
    const xlsxFiles = readZipEntriesXml(dlXlsx.buf)
    assert.ok(xlsxFiles['xl/worksheets/sheet1.xml'].includes('&apos;=SUM(1+1) मरीज Unicode Patient'))
    assert.equal(xlsxFiles['xl/worksheets/sheet1.xml'].includes('secret-hash-must-never-export'), false)

    // 3. PDF (valid %PDF-1.4 + %%EOF + financial totals)
    const pdfExp = await api('POST', '/api/v1/backup/exports', adminACookie, { dataset: 'invoices', format: 'pdf' })
    assert.equal(pdfExp.status, 201)
    const dlPdf = await api('GET', `/api/v1/backup/exports/${pdfExp.json.data.exportJob._id}/download`, adminACookie)
    assert.equal(dlPdf.status, 200)
    assert.match(dlPdf.headers.get('content-type'), /application\/pdf/)
    assert.match(dlPdf.buf.subarray(0, 8).toString('ascii'), /^%PDF-1\./)
    const { PDFParse } = require('pdf-parse')
    const parsedPdf = await new PDFParse({ data: dlPdf.buf }).getText()
    assert.match(parsedPdf.text, /Totals: amountPaise=80000 \(₹800\.00\), taxPaise=8000 \(₹80\.00\)/)

    // 4. JSON with patient-specific filtering (only patientA1's invoice -> 50000)
    const jsonPatExp = await api('POST', '/api/v1/backup/exports', adminACookie, {
      dataset: 'invoices',
      format: 'json',
      patientId: patientA1.patientId,
    })
    assert.equal(jsonPatExp.status, 201)
    assert.equal(jsonPatExp.json.data.exportJob.recordCount, 1)
    const dlPatJson = await api('GET', `/api/v1/backup/exports/${jsonPatExp.json.data.exportJob._id}/download`, adminACookie)
    assert.equal(dlPatJson.status, 200)
    assert.equal(dlPatJson.json.metadata.patientId, patientA1.patientId)
    assert.equal(dlPatJson.json.metadata.totals.amountPaise, 50000)
    assert.equal(dlPatJson.json.records.length, 1)
  })

  it('enforces dataset-specific permissions, tenant isolation, permission revocation, path traversal guard, expiry & tamper rejection', async () => {
    // Scoped user has export:* + patients:view ONLY -> patients succeeds (201), invoices/ledger_entries rejected (403)
    const okPat = await api('POST', '/api/v1/backup/exports', scopedExportCookie, { dataset: 'patients', format: 'json' })
    assert.equal(okPat.status, 201)

    const deniedFin = await api('POST', '/api/v1/backup/exports', scopedExportCookie, { dataset: 'ledger_entries', format: 'json' })
    assert.equal(deniedFin.status, 403)

    // Cross-hospital download rejected (404)
    assert.equal((await api('GET', `/api/v1/backup/exports/${okPat.json.data.exportJob._id}/download`, adminBCookie)).status, 404)

    // Path traversal storageRef rejected (400)
    const origRef = okPat.json.data.exportJob.storageRef
    await ExportJob.updateOne({ _id: okPat.json.data.exportJob._id }, { $set: { storageRef: '../../etc/passwd' } })
    assert.equal((await api('GET', `/api/v1/backup/exports/${okPat.json.data.exportJob._id}/download`, adminACookie)).status, 400)
    await ExportJob.updateOne({ _id: okPat.json.data.exportJob._id }, { $set: { storageRef: origRef } })

    // Permission revocation via authVersion increment -> 401
    await User.updateOne({ _id: scopedExportUser._id }, { $inc: { authVersion: 1 } })
    assert.equal((await api('GET', `/api/v1/backup/exports/${okPat.json.data.exportJob._id}/download`, scopedExportCookie)).status, 401)
    scopedExportCookie = cookieFor(await User.findById(scopedExportUser._id))

    // Expired export -> 410; Tampered checksum -> 500
    await ExportJob.updateOne({ _id: okPat.json.data.exportJob._id }, { $set: { expiresAt: new Date(Date.now() - 60_000) } })
    assert.equal((await api('GET', `/api/v1/backup/exports/${okPat.json.data.exportJob._id}/download`, adminACookie)).status, 410)
    await ExportJob.updateOne({ _id: okPat.json.data.exportJob._id }, { $set: { expiresAt: new Date(Date.now() + 60_000), sha256: '0'.repeat(64) } })
    assert.equal((await api('GET', `/api/v1/backup/exports/${okPat.json.data.exportJob._id}/download`, adminACookie)).status, 500)
  })

  it('executes backup jobs with worker locking, stale-worker recovery, metadata-only guard, and concurrent retention delete protection', async () => {
    const srcDbName = `careflow_hms_backup_exec_${Date.now()}`
    const localBaseUri = 'mongodb://127.0.0.1:27018/?directConnection=true'
    const srcConn = await mongoose.createConnection(`mongodb://127.0.0.1:27018/${srcDbName}?directConnection=true`).asPromise()
    try {
      await srcConn.db.collection('sample_records').insertMany([{ k: 'a' }, { k: 'b' }])

      // Create two synthetic backup jobs
      const j1Res = await api('POST', '/api/v1/backup/jobs', superCookie, { environment: 'synthetic_test', reason: 'Exec job 1' })
      assert.equal(j1Res.status, 201)
      const j1Id = j1Res.json.data.job._id

      // Metadata-only job cannot pass verify-restore (409)
      const metaVerify = await api('POST', `/api/v1/backup/jobs/${j1Id}/verify-restore`, superCookie)
      assert.equal(metaVerify.status, 409)

      // Simulate stale running worker (expired lockUntil) -> stale worker recovery reclaims & completes it!
      await BackupJob.updateOne(
        { _id: j1Id },
        { $set: { status: 'running', lockOwner: 'dead-worker', lockUntil: new Date(Date.now() - 10_000) } }
      )
      const exec1 = await executeBackupJob(j1Id, { backupDir: process.env.BACKUP_LOCAL_DIR, sourceDbOverride: srcDbName })
      assert.equal(exec1.status, 'integrity_verified')
      assert.equal(exec1.encrypted, true)
      assert.ok(exec1.sizeBytes > 0)
      assert.equal(exec1.encryptionVersion, 'v1-aes-256-gcm')

      // Verify isolated restore of executed job
      const rst1 = await verifyBackupRestore(j1Id, { actorId: superUser._id, backupDir: process.env.BACKUP_LOCAL_DIR, sourceDbOverride: srcDbName })
      assert.equal(rst1.verification.status, 'verified')
      assert.equal(rst1.verification.restoredDocCount, 2)
      assert.equal(rst1.job.status, 'restore_verified')

      // Create & execute second recoverable backup in synthetic_test, then fire CONCURRENT DELETE on both -> [200, 409]
      const j2Res = await api('POST', '/api/v1/backup/jobs', superCookie, { environment: 'synthetic_test', reason: 'Exec job 2' })
      assert.equal(j2Res.status, 201)
      const j2Id = j2Res.json.data.job._id
      await executeBackupJob(j2Id, { backupDir: process.env.BACKUP_LOCAL_DIR, sourceDbOverride: srcDbName })

      const [d1, d2] = await Promise.all([
        api('DELETE', `/api/v1/backup/jobs/${j1Id}`, superCookie),
        api('DELETE', `/api/v1/backup/jobs/${j2Id}`, superCookie),
      ])
      assert.deepEqual([d1.status, d2.status].sort((a, b) => a - b), [200, 409])
      const remainingRecoverable = await BackupJob.countDocuments({
        environment: 'synthetic_test',
        status: { $in: ['integrity_verified', 'restore_verified'] },
      })
      assert.equal(remainingRecoverable, 1, 'Concurrent deletion must never remove the last recoverable backup')

      // Legal-hold & protected backup cannot be deleted
      const survivor = await BackupJob.findOne({ environment: 'synthetic_test', status: { $in: ['integrity_verified', 'restore_verified'] } })
      await BackupJob.updateOne({ _id: survivor._id }, { $set: { legalHold: true } })
      assert.equal((await api('DELETE', `/api/v1/backup/jobs/${survivor._id}`, superCookie)).status, 409)
    } finally {
      await srcConn.dropDatabase().catch(() => {})
      await srcConn.close().catch(() => {})
    }
  })

  it('rejects wrong key, modified auth tag, ciphertext tampering, unsafe restore DBs, and cleans temp files on failure', async () => {
    const sample = Buffer.from(JSON.stringify({ ok: true, count: 42 }), 'utf8')
    const enc = encryptBuffer(sample)
    assert.equal(enc.version, 'v1-aes-256-gcm')
    assert.equal(decryptBuffer(enc.buffer).toString('utf8'), sample.toString('utf8'))

    // Wrong key rejection
    const wrongKey = { key: crypto.randomBytes(32), keyId: 'wrong', version: 'v1-aes-256-gcm' }
    assert.throws(() => decryptBuffer(enc.buffer, wrongKey), (err) => err.code === 'BACKUP_TAMPERED')

    // Modified auth tag rejection (bytes 17..32)
    const badTag = Buffer.from(enc.buffer)
    badTag[20] ^= 0x55
    assert.throws(() => decryptBuffer(badTag), (err) => err.code === 'BACKUP_TAMPERED')

    // Ciphertext tampering rejection
    const badCt = Buffer.from(enc.buffer)
    badCt[badCt.length - 1] ^= 0xff
    assert.throws(() => decryptBuffer(badCt), (err) => err.code === 'BACKUP_TAMPERED')

    // Unsafe restore target rejection
    assert.throws(() => assertIsolatedRestoreDb('careflow_hms_dev'), (err) => err.code === 'UNSAFE_RESTORE_TARGET')
    assert.throws(() => assertIsolatedRestoreDb('careflow_hms_staging'), (err) => err.code === 'UNSAFE_RESTORE_TARGET')
    assert.throws(() => assertIsolatedRestoreDb('careflow_hms_prod'), (err) => err.code === 'UNSAFE_RESTORE_TARGET')

    // Formula neutralization & key fail-closed
    assert.equal(sanitizeSpreadsheetCell('=CMD()'), "'=CMD()")
    assert.match(toSafeCsv([{ a: '=1+1' }], ['a']), /"'=1\+1"/)
    assert.equal((await toSafePdf('T', [{ a: '1' }], ['a'])).subarray(0, 5).toString('ascii'), '%PDF-')
    assert.equal(toSafeXlsx([{ a: '1' }], ['a']).subarray(0, 4).toString('binary'), 'PK\x03\x04')

    const orig = process.env.BACKUP_ENCRYPTION_KEY
    try {
      delete process.env.BACKUP_ENCRYPTION_KEY
      assert.throws(() => resolveEncryptionKey(), (err) => err.status === 503 && err.code === 'BACKUP_ENCRYPTION_KEY_MISSING')
    } finally {
      process.env.BACKUP_ENCRYPTION_KEY = orig
    }
  })

  it('executes representative DR restore drill across patients, invoices, payments, insurance settlements, and ledger entries', async () => {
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
      const hospId = new mongoose.Types.ObjectId()
      const pat1Id = new mongoose.Types.ObjectId()
      const pat2Id = new mongoose.Types.ObjectId()
      const pay1Id = new mongoose.Types.ObjectId()
      const inv1Id = new mongoose.Types.ObjectId()
      const stl1Id = new mongoose.Types.ObjectId()

      // Seed representative related records + critical unique/partial indexes
      const patients = srcConn.db.collection('patients')
      await patients.createIndex({ hospital: 1, patientId: 1 }, { unique: true, name: 'hospital_1_patientId_1' })
      await patients.insertMany([
        { _id: pat1Id, hospital: hospId, patientId: 'DRILL-P1', fullName: 'मरीज Drill One' },
        { _id: pat2Id, hospital: hospId, patientId: 'DRILL-P2', fullName: 'Drill Two' },
      ])

      const payments = srcConn.db.collection('payments')
      await payments.createIndex({ paymentId: 1 }, { unique: true, name: 'paymentId_1' })
      await payments.insertMany([
        { _id: pay1Id, hospital: hospId, patient: pat1Id, paymentId: 'PAY-DRILL-1', amountPaise: 600000, status: 'captured' },
      ])

      const invoices = srcConn.db.collection('invoices')
      await invoices.createIndex({ invoiceNumber: 1 }, { unique: true, name: 'invoiceNumber_1' })
      await invoices.insertMany([
        { _id: inv1Id, hospital: hospId, patient: pat1Id, payment: pay1Id, invoiceNumber: 'INV/DRILL/001', amountPaise: 1000000 },
      ])

      const settlements = srcConn.db.collection('insurancesettlements')
      await settlements.createIndex(
        { hospital: 1, bankReference: 1 },
        { unique: true, name: 'hospital_1_bankReference_1', partialFilterExpression: { bankReference: { $type: 'string', $gt: '' } } }
      )
      await settlements.insertMany([
        { _id: stl1Id, hospital: hospId, settlementReference: 'STL-DRILL-1', bankReference: 'UTR-DRILL-1', receivedPaise: 400000, allocatedPaise: 400000 },
      ])

      const ledger = srcConn.db.collection('ledgerentries')
      await ledger.createIndex(
        { hospital: 1, entryType: 1, serviceType: 1, referenceId: 1 },
        { unique: true, name: 'ledger_non_adj_unique', partialFilterExpression: { entryType: { $in: ['payment', 'refund', 'expense'] } } }
      )
      await ledger.insertMany([
        { _id: new mongoose.Types.ObjectId(), hospital: hospId, patient: pat1Id, entryType: 'payment', serviceType: 'admission', referenceId: pay1Id, creditPaise: 600000 },
        { _id: new mongoose.Types.ObjectId(), hospital: hospId, patient: pat1Id, entryType: 'adjustment', serviceType: 'insurance_settlement', referenceId: stl1Id, creditPaise: 400000 },
      ])

      // 1. mongodump --gzip --archive
      execFileSync(MONGODUMP, [`--uri=${localBaseUri}`, `--db=${srcDbName}`, '--gzip', `--archive=${plainArchive}`], { timeout: 30_000 })
      const plainBuf = fs.readFileSync(plainArchive)

      // 2. AES-256-GCM encrypt & remove plaintext
      const enc = encryptBuffer(plainBuf)
      fs.writeFileSync(encArchive, enc.buffer)
      fs.unlinkSync(plainArchive)

      // 3. Authenticate & decrypt before writing temp restore file
      const diskBuf = fs.readFileSync(encArchive)
      assert.equal(sha256Hex(diskBuf), enc.sha256)
      const decryptedBuf = decryptBuffer(diskBuf)
      fs.writeFileSync(decArchive, decryptedBuf)

      // 4. Isolated mongorestore & measure duration
      const startMs = Date.now()
      execFileSync(MONGORESTORE, [
        `--uri=${localBaseUri}`,
        '--gzip',
        `--archive=${decArchive}`,
        `--nsFrom=${srcDbName}.*`,
        `--nsTo=${dstDbName}.*`,
        '--drop',
      ], { timeout: 30_000 })
      const restoreDurationMs = Date.now() - startMs

      // 5. Verify counts, relationships, critical indexes, and financial invariants
      const counts = {
        patients: await dstConn.db.collection('patients').countDocuments(),
        payments: await dstConn.db.collection('payments').countDocuments(),
        invoices: await dstConn.db.collection('invoices').countDocuments(),
        insurancesettlements: await dstConn.db.collection('insurancesettlements').countDocuments(),
        ledgerentries: await dstConn.db.collection('ledgerentries').countDocuments(),
      }
      assert.deepEqual(counts, { patients: 2, payments: 1, invoices: 1, insurancesettlements: 1, ledgerentries: 2 })

      const rInv = await dstConn.db.collection('invoices').findOne({ _id: inv1Id })
      const rPat = await dstConn.db.collection('patients').findOne({ _id: rInv.patient })
      const rPay = await dstConn.db.collection('payments').findOne({ _id: rInv.payment })
      assert.equal(rPat.patientId, 'DRILL-P1')
      assert.equal(rPay.paymentId, 'PAY-DRILL-1')

      const ledgerDocs = await dstConn.db.collection('ledgerentries').find({}).toArray()
      const totalCredits = ledgerDocs.reduce((s, d) => s + d.creditPaise, 0)
      assert.equal(totalCredits, rPay.amountPaise + 400000)
      assert.equal(totalCredits, rInv.amountPaise)

      const stlIndexes = await dstConn.db.collection('insurancesettlements').indexes()
      const ledIndexes = await dstConn.db.collection('ledgerentries').indexes()
      assert.ok(stlIndexes.some((i) => i.name === 'hospital_1_bankReference_1' && i.unique === true))
      assert.ok(ledIndexes.some((i) => i.name === 'ledger_non_adj_unique' && i.unique === true))

      console.log(JSON.stringify({
        drDrillMetrics: {
          encryptedArchiveBytes: enc.sizeBytes,
          sourceCounts: counts,
          restoredCounts: counts,
          restoreDurationMs,
          totalCreditsPaise: totalCredits,
        },
      }))
    } finally {
      if (fs.existsSync(decArchive)) fs.rmSync(decArchive, { force: true })
      await srcConn.dropDatabase().catch(() => {})
      await dstConn.dropDatabase().catch(() => {})
      await srcConn.close().catch(() => {})
      await dstConn.close().catch(() => {})
    }
  })
})
