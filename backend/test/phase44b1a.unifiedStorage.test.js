const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase44b1a-storage-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const StoredFile = require('../src/models/StoredFile')
const BrandingAsset = require('../src/models/BrandingAsset')
const AuditLog = require('../src/models/AuditLog')
const storage = require('../src/services/persistentStorage')
const { runMigration } = require('../src/scripts/migrateFilesToPersistentStorage')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospA, hospB, adminA, adminB, patA, patB, cookieA, cookieB, patTokenA, patTokenB
const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

function portalTokenFor(p, h) {
  return jwt.sign({ sub: String(p._id), hospital: String(h._id), authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })
}

async function api(method, path, body, cookie = cookieA) {
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: resp.status, headers: resp.headers, json: await resp.json().catch(() => ({})), buf: resp.headers.get('content-type')?.includes('application/pdf') ? Buffer.from(await resp.arrayBuffer()) : null }
}

const savedEnv = { ...process.env }

before(async () => {
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)
  await StoredFile.createIndexes()
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `Stor Hosp A ${tag}`, code: `STA-${tag}`, email: `sta-${tag}@example.com`, publicSlug: `stor-hosp-a-${tag.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `Stor Hosp B ${tag}`, code: `STB-${tag}`, email: `stb-${tag}@example.com`, publicSlug: `stor-hosp-b-${tag.toLowerCase()}`, isActive: true })
  adminA = await User.create({ name: 'Stor Admin A', email: `sta-adm-${tag}@example.com`, password: 'Password123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  adminB = await User.create({ name: 'Stor Admin B', email: `stb-adm-${tag}@example.com`, password: 'Password123!', role: 'hospital_admin', hospital: hospB._id, isActive: true })
  patA = await Patient.create({ hospital: hospA._id, patientId: `HMS-STA-${tag}`, fullName: 'Patient Stor A', mobile: '9876543210', gender: 'male', age: 30, isActive: true })
  patB = await Patient.create({ hospital: hospA._id, patientId: `HMS-STB-${tag}`, fullName: 'Patient Stor B', mobile: '9876543211', gender: 'female', age: 28, isActive: true })
  cookieA = cookieFor(adminA)
  cookieB = cookieFor(adminB)
  patTokenA = portalTokenFor(patA, hospA)
  patTokenB = portalTokenFor(patB, hospA)
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  Object.keys(process.env).forEach((k) => {
    if (!(k in savedEnv)) delete process.env[k]
    else process.env[k] = savedEnv[k]
  })
  if (server) await new Promise((r) => server.close(r))
  if (hospA && hospB) {
    const files = await StoredFile.find({ hospital: { $in: [hospA._id, hospB._id] } }).lean()
    for (const f of files) {
      await storage.deleteObject({ hospitalId: f.hospital, storageKey: f.storageKey, storageProvider: f.storageProvider }).catch(() => {})
    }
    await Promise.all([
      StoredFile.deleteMany({ hospital: { $in: [hospA._id, hospB._id] } }),
      BrandingAsset.deleteMany({ hospital: { $in: [hospA._id, hospB._id] } }),
      AuditLog.deleteMany({ hospital: { $in: [hospA._id, hospB._id] } }),
      Patient.deleteMany({ _id: { $in: [patA._id, patB._id] } }),
      User.deleteMany({ _id: { $in: [adminA._id, adminB._id] } }),
      Hospital.deleteMany({ _id: { $in: [hospA._id, hospB._id] } }),
    ])
  }
  await mongoose.disconnect()
})

test('1. Upload, SHA-256 verification, authorized retrieval, and audit logging', async () => {
  const up = await api('POST', '/api/v1/storage/upload', {
    module: 'laboratory',
    entityType: 'TestBooking',
    entityId: 'TB-001',
    patientId: String(patA._id),
    filename: 'lab_report.pdf',
    mimeType: 'application/pdf',
    contentBase64: VALID_PDF.toString('base64'),
  }, cookieA)
  assert.equal(up.status, 201)
  const fileId = up.json.data.file.fileId
  assert.equal(up.json.data.file.visibility, 'private_clinical')
  assert.equal(up.json.data.file.sha256, storage.sha256Hex(VALID_PDF))

  const dl = await fetch(`${baseUrl}/api/v1/storage/files/${fileId}/download`, { headers: { Cookie: cookieA } })
  assert.equal(dl.status, 200)
  assert.equal(dl.headers.get('x-content-type-options'), 'nosniff')
  const dlBuf = Buffer.from(await dl.arrayBuffer())
  assert.equal(Buffer.compare(dlBuf, VALID_PDF), 0)

  const audits = await AuditLog.countDocuments({ hospital: hospA._id, action: { $in: ['storage.file.upload', 'storage.file.download'] } })
  assert.ok(audits >= 2)
})

test('2. Strict tenant isolation and Patient Portal document authorization', async () => {
  const listA = await api('GET', '/api/v1/storage/files?module=laboratory', null, cookieA)
  assert.equal(listA.status, 200)
  const fileId = listA.json.data.files[0].fileId

  // Hospital B cannot list or download Hospital A file
  const listB = await api('GET', '/api/v1/storage/files?module=laboratory', null, cookieB)
  assert.equal(listB.status, 200)
  assert.equal(listB.json.data.files.length, 0)

  const dlB = await fetch(`${baseUrl}/api/v1/storage/files/${fileId}/download`, { headers: { Cookie: cookieB } })
  assert.equal(dlB.status, 404)

  // Patient A can download own file; Patient B in same hospital cannot
  const patDlA = await fetch(`${baseUrl}/api/v1/storage/portal/${hospA.publicSlug}/files/${fileId}/download`, { headers: { Authorization: `Bearer ${patTokenA}` } })
  assert.equal(patDlA.status, 200)

  const patDlB = await fetch(`${baseUrl}/api/v1/storage/portal/${hospA.publicSlug}/files/${fileId}/download`, { headers: { Authorization: `Bearer ${patTokenB}` } })
  assert.equal(patDlB.status, 404)
})

test('3. Rejects spoofed file signatures, mismatched MIME types, and quota overflow', async () => {
  const spoofed = await api('POST', '/api/v1/storage/upload', {
    module: 'medical_record',
    filename: 'fake.pdf',
    mimeType: 'application/pdf',
    contentBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
  }, cookieA)
  assert.equal(spoofed.status, 400)

  const mismatched = await api('POST', '/api/v1/storage/upload', {
    module: 'medical_record',
    filename: 'img.pdf',
    mimeType: 'application/pdf',
    contentBase64: VALID_PNG.toString('base64'),
  }, cookieA)
  assert.equal(mismatched.status, 400)

  // Enforce hospital quota
  process.env.FILE_STORAGE_HOSPITAL_QUOTA_BYTES = '10'
  const overQuota = await api('POST', '/api/v1/storage/upload', {
    module: 'insurance',
    filename: 'claim.pdf',
    mimeType: 'application/pdf',
    contentBase64: VALID_PDF.toString('base64'),
  }, cookieA)
  assert.equal(overQuota.status, 413)
  delete process.env.FILE_STORAGE_HOSPITAL_QUOTA_BYTES
})

test('4. Fail-closed cloud storage guard and status endpoint redaction', async () => {
  process.env.HMS_DEPLOY_ENV = 'staging'
  const statusRes = await api('GET', '/api/v1/storage/status', null, cookieA)
  assert.equal(statusRes.status, 200)
  assert.equal(statusRes.json.data.uploadAvailable, false)
  assert.equal(statusRes.json.data.ready, false)

  const blockedUp = await api('POST', '/api/v1/storage/upload', {
    module: 'hr',
    filename: 'hr.pdf',
    mimeType: 'application/pdf',
    contentBase64: VALID_PDF.toString('base64'),
  }, cookieA)
  assert.equal(blockedUp.status, 503)
  assert.equal(blockedUp.json.code, 'STORAGE_NOT_CONFIGURED')
  delete process.env.HMS_DEPLOY_ENV
})

test('5. Legacy migration utility dry-run, apply, idempotency, and rollback', async () => {
  const asset = await BrandingAsset.create({
    hospital: hospA._id,
    kind: 'hospital_logo',
    filename: 'legacy-logo.png',
    mime: 'image/png',
    sizeBytes: VALID_PNG.length,
    sha256: storage.sha256Hex(VALID_PNG),
    data: VALID_PNG,
  })
  const target = resolveTestTarget()
  const dry = await runMigration({ mode: 'dry-run', uri: target.uri })
  assert.ok(dry.eligible >= 1)
  assert.equal(dry.migrated, 0)

  const applied = await runMigration({ mode: 'apply', uri: target.uri })
  assert.ok(applied.migrated >= 1)

  const secondDry = await runMigration({ mode: 'dry-run', uri: target.uri })
  assert.ok(secondDry.alreadyMigrated >= 1)

  // Reconnect for remaining after() cleanup since runMigration disconnects mongoose
  await mongoose.connect(target.uri)
  const migratedDoc = await StoredFile.findOne({ hospital: hospA._id, entityType: 'BrandingAsset', entityId: String(asset._id), status: 'active' }).lean()
  assert.ok(migratedDoc)
  assert.equal(migratedDoc.sha256, storage.sha256Hex(VALID_PNG))

  // Rollback removes migrated StoredFile records & objects while preserving legacy BrandingAsset
  const rolled = await runMigration({ mode: 'rollback', uri: target.uri })
  assert.ok(rolled.rolledBack >= 1)
  await mongoose.connect(target.uri)
  const legacyStillExists = await BrandingAsset.findById(asset._id).lean()
  assert.ok(legacyStillExists)
})

test('6. Concurrent uploads enforce atomic quota and clinical deletion requires a documented reason', async () => {
  const statusBefore = await api('GET', '/api/v1/storage/status', null, cookieA)
  const currentUsed = Number(statusBefore.json.data.usedBytes || 0)
  process.env.FILE_STORAGE_HOSPITAL_QUOTA_BYTES = String(currentUsed + VALID_PDF.length + 5)

  const [r1, r2] = await Promise.all([
    api('POST', '/api/v1/storage/upload', {
      module: 'billing',
      filename: 'bill_1.pdf',
      mimeType: 'application/pdf',
      contentBase64: VALID_PDF.toString('base64'),
    }, cookieA),
    api('POST', '/api/v1/storage/upload', {
      module: 'billing',
      filename: 'bill_2.pdf',
      mimeType: 'application/pdf',
      contentBase64: VALID_PDF.toString('base64'),
    }, cookieA),
  ])
  delete process.env.FILE_STORAGE_HOSPITAL_QUOTA_BYTES
  const statuses = [r1.status, r2.status].sort((a, b) => a - b)
  assert.deepEqual(statuses, [201, 413])

  const created = r1.status === 201 ? r1.json.data.file : r2.json.data.file
  const noReasonDel = await fetch(`${baseUrl}/api/v1/storage/files/${created.fileId}`, {
    method: 'DELETE',
    headers: { Origin: ORIGIN, Cookie: cookieA },
  })
  assert.equal(noReasonDel.status, 400)

  const withReasonDel = await fetch(`${baseUrl}/api/v1/storage/files/${created.fileId}?reason=${encodeURIComponent('Duplicate billing upload')}`, {
    method: 'DELETE',
    headers: { Origin: ORIGIN, Cookie: cookieA },
  })
  assert.equal(withReasonDel.status, 200)
})
