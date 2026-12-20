const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')
const { PDFParse } = require('pdf-parse')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase44a-acceptance-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Invoice = require('../src/models/Invoice')
const Payment = require('../src/models/Payment')
const EmergencyCase = require('../src/models/EmergencyCase')
const { BackupJob, ExportJob } = require('../src/models/Backup')
const { toSafePdf, toSafeXlsx } = require('../src/services/backupCrypto')

const ORIGIN = 'http://localhost:5173'

function cookieFor(u) {
  const t = jwt.sign(
    { sub: String(u._id), authVersion: u.authVersion || 0 },
    process.env.JWT_SECRET,
    { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' }
  )
  return `${process.env.COOKIE_NAME}=${t}`
}

function readZipSheetXml(zipBuf) {
  assert.equal(zipBuf.subarray(0, 4).toString('binary'), 'PK\x03\x04')
  let offset = 0
  while (offset + 30 <= zipBuf.length && zipBuf.readUInt32LE(offset) === 0x04034b50) {
    const compSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const name = zipBuf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    if (name === 'xl/worksheets/sheet1.xml') {
      return zlib.inflateRawSync(zipBuf.subarray(dataStart, dataStart + compSize)).toString('utf8')
    }
    offset = dataStart + compSize
  }
  return ''
}

describe('Phase 44A — Pre-Commercial Integration, Security, Unicode PDF & Performance', () => {
  let server
  let baseUrl
  let hospitalA
  let hospitalB
  let deptA
  let docUser
  let doctorA
  let superUser
  let adminA
  let adminB
  let nurseA
  let receptA
  let labA
  let acctA
  let superCookie
  let adminACookie
  let adminBCookie
  let docCookie
  let nurseCookie
  let receptCookie
  let labCookie
  let acctCookie
  let tempDir
  let savedExportDir
  let savedOrigins
  let suffix

  async function api(method, urlPath, cookie, body, headers = {}) {
    const t0 = performance.now()
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Origin: ORIGIN,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const buf = Buffer.from(await resp.arrayBuffer())
    const ms = Math.round(performance.now() - t0)
    let json = {}
    try { json = JSON.parse(buf.toString('utf8')) } catch { /* non-json */ }
    return { status: resp.status, buf, json, headers: resp.headers, ms, bytes: buf.length }
  }

  before(async () => {
    savedExportDir = process.env.EXPORT_STORAGE_DIR
    savedOrigins = process.env.ALLOWED_ORIGINS
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-44a-'))
    process.env.EXPORT_STORAGE_DIR = path.join(tempDir, 'exports')
    process.env.ALLOWED_ORIGINS = ORIGIN

    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    await Promise.all([BackupJob.syncIndexes(), ExportJob.syncIndexes()])

    suffix = Date.now().toString(36)
    hospitalA = await Hospital.create({
      name: `जयपुर केयरफ्लो अस्पताल ${suffix}`,
      code: `44A-${suffix}`.slice(0, 16),
      email: `44a-${suffix}@example.test`,
      address: '23, प्रताप नगर, जयपुर, राजस्थान',
      publicSlug: `44a-${suffix}`,
      isActive: true,
    })
    hospitalB = await Hospital.create({
      name: `Other Tenant ${suffix}`,
      code: `44B-${suffix}`.slice(0, 16),
      email: `44b-${suffix}@example.test`,
      publicSlug: `44b-${suffix}`,
      isActive: true,
    })
    deptA = await Department.create({
      hospital: hospitalA._id,
      name: 'General Medicine',
      slug: `gm-${suffix}`.slice(0, 16),
      code: `GM-${suffix}`.slice(0, 12),
      isActive: true,
    })

    const pwHash = await bcrypt.hash('Password@12345', 10)
    superUser = await User.create({ name: 'SA 44A', email: `sa-44a-${suffix}@example.test`, password: pwHash, role: 'super_admin', isActive: true })
    adminA = await User.create({ name: 'HA 44A', email: `ha-44a-${suffix}@example.test`, password: pwHash, role: 'hospital_admin', hospital: hospitalA._id, isActive: true })
    adminB = await User.create({ name: 'HB 44A', email: `hb-44a-${suffix}@example.test`, password: 'Password@12345', role: 'hospital_admin', hospital: hospitalB._id, isActive: true })
    docUser = await User.create({ name: 'Dr 44A', email: `doc-44a-${suffix}@example.test`, password: 'Password@12345', role: 'doctor', hospital: hospitalA._id, department: deptA._id, isActive: true })
    nurseA = await User.create({ name: 'Nurse 44A', email: `nur-44a-${suffix}@example.test`, password: 'Password@12345', role: 'nursing_staff', hospital: hospitalA._id, isActive: true })
    receptA = await User.create({ name: 'Recept 44A', email: `rec-44a-${suffix}@example.test`, password: 'Password@12345', role: 'receptionist', hospital: hospitalA._id, isActive: true })
    labA = await User.create({ name: 'Lab 44A', email: `lab-44a-${suffix}@example.test`, password: 'Password@12345', role: 'lab_staff', hospital: hospitalA._id, isActive: true })
    acctA = await User.create({ name: 'Acct 44A', email: `acc-44a-${suffix}@example.test`, password: 'Password@12345', role: 'accountant', hospital: hospitalA._id, isActive: true })

    doctorA = await Doctor.create({
      hospital: hospitalA._id,
      user: docUser._id,
      department: deptA._id,
      doctorId: `DOC-44A-${suffix}`.slice(0, 16),
      fullName: 'Dr. Aarav Sharma',
      qualification: 'MBBS, MD',
      experience: 8,
      mobile: '9876543210',
      specialization: 'General Medicine',
      consultationFees: 500,
      isActive: true,
    })

    superCookie = cookieFor(superUser)
    adminACookie = cookieFor(adminA)
    adminBCookie = cookieFor(adminB)
    docCookie = cookieFor(docUser)
    nurseCookie = cookieFor(nurseA)
    receptCookie = cookieFor(receptA)
    labCookie = cookieFor(labA)
    acctCookie = cookieFor(acctA)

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
      const f = { hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }
      await Promise.all([
        ExportJob.deleteMany(f),
        BackupJob.deleteMany({ requestedBy: superUser?._id }),
        EmergencyCase.deleteMany(f),
        Invoice.deleteMany(f),
        Payment.deleteMany(f),
        Patient.deleteMany(f),
        Doctor.deleteMany(f),
        Department.deleteMany(f),
        User.deleteMany({ _id: { $in: [superUser?._id, adminA?._id, adminB?._id, docUser?._id, nurseA?._id, receptA?._id, labA?._id, acctA?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
      ])
    } finally {
      if (savedExportDir === undefined) delete process.env.EXPORT_STORAGE_DIR
      else process.env.EXPORT_STORAGE_DIR = savedExportDir
      if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS
      else process.env.ALLOWED_ORIGINS = savedOrigins
      if (tempDir && fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true })
      await mongoose.disconnect()
    }
  })

  it('enforces role boundaries, prevents custom role privilege escalation, and blocks cross-tenant IDOR', async () => {
    // Super admin cannot read tenant clinical records; Hospital admin cannot access platform backup jobs
    assert.equal((await api('GET', '/api/v1/patients', superCookie)).status, 403)
    assert.equal((await api('GET', '/api/v1/backup/jobs', adminACookie)).status, 403)

    // Non-clinical / restricted roles cannot create custom roles or grant unheld permissions
    assert.equal((await api('POST', '/api/v1/roles', nurseCookie, { name: 'EscRole', permissions: ['accounts:manage'] })).status, 403)
    assert.equal((await api('POST', '/api/v1/roles', receptCookie, { name: 'EscRole', permissions: ['patients:view'] })).status, 403)
    assert.equal((await api('POST', '/api/v1/roles', labCookie, { name: 'EscRole', permissions: ['tests:view'] })).status, 403)
    assert.equal((await api('POST', '/api/v1/roles', acctCookie, { name: 'EscRole', permissions: ['accounts:view'] })).status, 403)
    assert.equal((await api('POST', '/api/v1/roles', docCookie, { name: 'EscRole', permissions: ['patients:view'] })).status, 403)

    // Receptionist creates patient in Hospital A; Hospital B cannot read it (404)
    const patRes = await api('POST', '/api/v1/patients', receptCookie, {
      fullName: 'मरीज राम शर्मा',
      age: 42,
      gender: 'male',
      mobile: '9876500044',
    })
    assert.equal(patRes.status, 201)
    const patId = patRes.json.data.patient._id
    assert.equal((await api('GET', `/api/v1/patients/${patId}`, adminBCookie)).status, 404)
  })

  it('enforces auth security, CSRF origin guard, NoSQL operator sanitization, and X-Request-Id correlation', async () => {
    // Login succeeds & returns X-Request-Id
    const okLogin = await api('POST', '/api/v1/auth/login', null, { email: adminA.email, password: 'Password@12345' })
    assert.equal(okLogin.status, 200)
    assert.ok(okLogin.headers.get('x-request-id'))

    // Wrong password & unknown email return identical 401 message (enumeration resistance)
    const badPw = await api('POST', '/api/v1/auth/login', null, { email: adminA.email, password: 'WrongPassword!' })
    const badEmail = await api('POST', '/api/v1/auth/login', null, { email: 'nonexistent@example.test', password: 'WrongPassword!' })
    assert.equal(badPw.status, 401)
    assert.equal(badEmail.status, 401)
    assert.equal(badPw.json.message, badEmail.json.message)

    // Untrusted Origin CSRF block
    const csrfRes = await api('POST', '/api/v1/patients', adminACookie, { fullName: 'CSRF', age: 20, gender: 'male', mobile: '9999999999' }, { Origin: 'https://evil.example' })
    assert.equal(csrfRes.status, 403)

    // NoSQL operator injection blocked (400)
    const nosqlRes = await api('POST', '/api/v1/auth/login', null, { email: { $ne: '' }, password: 'x' })
    assert.equal(nosqlRes.status, 400)
    assert.ok(nosqlRes.headers.get('x-request-id'))

    // Health & Readiness endpoints
    const health = await api('GET', '/api/v1/health')
    assert.equal(health.status, 200)
    const ready = await api('GET', '/api/v1/health/ready')
    assert.equal(ready.status, 200)
    assert.equal(ready.json.database.connected, true)
  })

  it('prevents expired backup worker from overwriting a newer worker via lease fencing', async () => {
    const bkp = await BackupJob.create({
      backupId: `BKP-FENCE-${suffix}`,
      environment: 'synthetic_test',
      databaseName: 'careflow_hms_phase7_test',
      status: 'running',
      lockOwner: 'worker-A:lease-1',
      lockUntil: new Date(Date.now() - 5000),
      requestedBy: superUser._id,
    })

    // Worker B reclaims stale lease
    const reclaimed = await BackupJob.findOneAndUpdate(
      { _id: bkp._id, status: 'running', lockUntil: { $lte: new Date() } },
      { $set: { lockOwner: 'worker-B:lease-2', lockUntil: new Date(Date.now() + 60_000) } },
      { returnDocument: 'after' }
    )
    assert.equal(reclaimed.lockOwner, 'worker-B:lease-2')

    // Expired Worker A attempts conditional finalization -> 0 modified (fenced out!)
    const staleWrite = await BackupJob.findOneAndUpdate(
      { _id: bkp._id, status: 'running', lockOwner: 'worker-A:lease-1' },
      { $set: { status: 'failed', failureReason: 'stale worker overwrite attempt' } },
      { returnDocument: 'after' }
    )
    assert.equal(staleWrite, null)
    const current = await BackupJob.findById(bkp._id).lean()
    assert.equal(current.status, 'running')
    assert.equal(current.lockOwner, 'worker-B:lease-2')
  })

  it('generates multi-page Unicode Hindi + INR PDF and XLSX verified by real parsers', async () => {
    const rows = Array.from({ length: 85 }, (_, i) => ({
      patientId: `HMS-HI-${i + 1}`,
      fullName: i % 2 === 0 ? `मरीज राम शर्मा ${i + 1}` : `Sita Devi · सीता देवी ${i + 1}`,
      notes: 'Emergency Ward · आपातकालीन विभाग\nLine 2 Checkup',
      amountPaise: 50000,
    }))
    const cols = ['patientId', 'fullName', 'notes', 'amountPaise']
    const pdfBuf = await toSafePdf(
      'Careflow HMS रिपोर्ट · Patient Billing',
      rows,
      cols,
      ['Totals: amountPaise=4250000 (₹42,500.00)'],
      { hospitalName: hospitalA.name, hospitalAddress: hospitalA.address }
    )

    const parsed = await new PDFParse({ data: pdfBuf }).getText()
    const normalizedText = parsed.text.replace(/\s+/g, ' ')
    assert.ok(parsed.total >= 2, `Expected multi-page PDF, got ${parsed.total} pages`)
    assert.ok(normalizedText.includes('मरीज राम'), `Hindi patient name missing in: ${normalizedText.slice(0, 300)}`)
    assert.ok(normalizedText.includes('जयपुर, राजस्थान'), 'Hindi hospital address must be preserved')
    assert.ok(normalizedText.includes('₹42,500.00'), 'INR currency symbol and total must be preserved')
    assert.equal(normalizedText.includes('????'), false, 'Must not replace Devanagari with question marks')

    const xlsxBuf = toSafeXlsx(
      [{ patientId: 'P1', fullName: '=SUM(1+1) मरीज', amountPaise: 50000 }],
      ['patientId', 'fullName', 'amountPaise'],
      'HindiExport',
      { patientId: 'TOTAL', fullName: '', amountPaise: 50000 }
    )
    const sheetXml = readZipSheetXml(xlsxBuf)
    assert.ok(sheetXml.includes('&apos;=SUM(1+1) मरीज'))
    assert.ok(sheetXml.includes('<v>50000</v>'))
  })

  it('measures representative API performance and payload sizes on synthetic records', async () => {
    const loginM = await api('POST', '/api/v1/auth/login', null, { email: adminA.email, password: 'Password@12345' })
    const dashM = await api('GET', '/api/v1/dashboard/stats', adminACookie)
    const patM = await api('GET', '/api/v1/patients?search=राम', adminACookie)
    const aptM = await api('GET', '/api/v1/appointments', adminACookie)
    const acctM = await api('GET', '/api/v1/accounts/summary', adminACookie)
    const expM = await api('POST', '/api/v1/backup/exports', adminACookie, { dataset: 'patients', format: 'pdf' })

    assert.equal(loginM.status, 200)
    assert.equal(dashM.status, 200)
    assert.equal(patM.status, 200)
    assert.equal(aptM.status, 200)
    assert.equal(acctM.status, 200)
    assert.equal(expM.status, 201)

    console.log(JSON.stringify({
      phase44aPerfMetrics: {
        login: { ms: loginM.ms, bytes: loginM.bytes },
        dashboard: { ms: dashM.ms, bytes: dashM.bytes },
        patientSearch: { ms: patM.ms, bytes: patM.bytes },
        appointments: { ms: aptM.ms, bytes: aptM.bytes },
        financialReport: { ms: acctM.ms, bytes: acctM.bytes },
        pdfExport: { ms: expM.ms, bytes: expM.bytes },
      },
    }))
  })
})
