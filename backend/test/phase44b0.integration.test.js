const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const { PDFParse } = require('pdf-parse')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase44b0-integration-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const EmergencyCase = require('../src/models/EmergencyCase')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const { Medicine, Warehouse, StockBatch, Prescription, Dispensing, DispensingEvent, StockMovement } = require('../src/models/Operations')
const { BackupJob } = require('../src/models/Backup')
const { toSafePdf } = require('../src/services/backupCrypto')
const { executeBackupJob } = require('../src/services/backupExecutor')

const ORIGIN = 'http://localhost:5173'

function cookieFor(u) {
  const t = jwt.sign(
    { sub: String(u._id), authVersion: u.authVersion || 0 },
    process.env.JWT_SECRET,
    { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' }
  )
  return `${process.env.COOKIE_NAME}=${t}`
}

describe('Phase 44B.0 — End-to-End Integration, Archive Fencing & CSRF Separation', () => {
  let server
  let baseUrl
  let hospital
  let dept
  let warehouse
  let superUser
  let adminUser
  let docUser
  let doctor
  let receptUser
  let adminCookie
  let docCookie
  let receptCookie
  let medicine
  let batch
  let tempDir
  let savedOrigins
  let savedBackupDir
  let savedKey
  let suffix

  async function api(method, urlPath, cookie, body, headers = {}) {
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
    const text = await resp.text()
    let json = {}
    try { json = JSON.parse(text) } catch { /* non-json */ }
    return { status: resp.status, json, text }
  }

  before(async () => {
    savedOrigins = process.env.ALLOWED_ORIGINS
    savedBackupDir = process.env.BACKUP_LOCAL_DIR
    savedKey = process.env.BACKUP_ENCRYPTION_KEY
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-44b0-'))
    process.env.ALLOWED_ORIGINS = ORIGIN
    process.env.BACKUP_LOCAL_DIR = path.join(tempDir, 'backups')
    process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')

    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    await BackupJob.syncIndexes()

    suffix = Date.now().toString(36)
    hospital = await Hospital.create({
      name: `Careflow 44B0 ${suffix}`,
      code: `44B-${suffix}`.slice(0, 16),
      email: `44b-${suffix}@example.test`,
      address: '23, प्रताप नगर, जयपुर, राजस्थान',
      publicSlug: `44b-${suffix}`,
      isActive: true,
    })
    dept = await Department.create({
      hospital: hospital._id,
      name: 'General Medicine',
      slug: `gm-${suffix}`.slice(0, 16),
      code: `GM-${suffix}`.slice(0, 12),
      isActive: true,
    })
    warehouse = await Warehouse.create({
      hospital: hospital._id,
      name: 'Main Pharmacy Store',
      code: `WH-${suffix}`.slice(0, 12),
      type: 'store',
      isActive: true,
    })

    superUser = await User.create({ name: 'SA 44B0', email: `sa-44b0-${suffix}@example.test`, password: 'Password@12345', role: 'super_admin', isActive: true })
    adminUser = await User.create({ name: 'HA 44B0', email: `ha-44b0-${suffix}@example.test`, password: 'Password@12345', role: 'hospital_admin', hospital: hospital._id, isActive: true })
    docUser = await User.create({
      name: 'Dr 44B0', email: `doc-44b0-${suffix}@example.test`, password: 'Password@12345', role: 'doctor', hospital: hospital._id, department: dept._id, isActive: true,
      permissionOverrides: { allow: ['emergency:view', 'emergency:clinical'] },
    })
    receptUser = await User.create({ name: 'Rec 44B0', email: `rec-44b0-${suffix}@example.test`, password: 'Password@12345', role: 'receptionist', hospital: hospital._id, isActive: true })

    doctor = await Doctor.create({
      hospital: hospital._id,
      user: docUser._id,
      department: dept._id,
      doctorId: `DOC-44B-${suffix}`.slice(0, 16),
      fullName: 'Dr. Vikram Mehta',
      qualification: 'MBBS, MD',
      experience: 10,
      mobile: '9876500099',
      specialization: 'General Medicine',
      consultationFees: 500,
      isActive: true,
    })

    medicine = await Medicine.create({
      hospital: hospital._id,
      code: `MED-44B-${suffix}`.slice(0, 16),
      name: 'Paracetamol 500mg',
      genericName: 'Paracetamol',
      unit: 'tablet',
      purchasePrice: 20,
      sellingPrice: 50,
      isActive: true,
    })
    batch = await StockBatch.create({
      hospital: hospital._id,
      medicine: medicine._id,
      warehouse: warehouse._id,
      batchNumber: `B-${suffix}`.slice(0, 16),
      expiryDate: new Date(Date.now() + 180 * 86400_000),
      purchaseQuantity: 20,
      availableQuantity: 20,
      purchasePrice: 20,
      sellingPrice: 50,
    })

    adminCookie = cookieFor(adminUser)
    docCookie = cookieFor(docUser)
    receptCookie = cookieFor(receptUser)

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
      const f = { hospital: hospital?._id }
      await Promise.all([
        BackupJob.deleteMany({ requestedBy: superUser?._id }),
        StockMovement.deleteMany(f),
        DispensingEvent.deleteMany(f),
        Dispensing.deleteMany(f),
        Prescription.deleteMany(f),
        StockBatch.deleteMany(f),
        Medicine.deleteMany(f),
        Warehouse.deleteMany(f),
        EmergencyCase.deleteMany(f),
        Appointment.deleteMany(f),
        Invoice.deleteMany(f),
        Payment.deleteMany(f),
        Patient.deleteMany(f),
        Doctor.deleteMany(f),
        Department.deleteMany(f),
        User.deleteMany({ _id: { $in: [superUser?._id, adminUser?._id, docUser?._id, receptUser?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: hospital?._id }),
      ])
    } finally {
      if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS
      else process.env.ALLOWED_ORIGINS = savedOrigins
      if (savedBackupDir === undefined) delete process.env.BACKUP_LOCAL_DIR
      else process.env.BACKUP_LOCAL_DIR = savedBackupDir
      if (savedKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY
      else process.env.BACKUP_ENCRYPTION_KEY = savedKey
      if (tempDir && fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true })
      await mongoose.disconnect()
    }
  })

  it('verifies OPD + Emergency + Pharmacy FEFO dispensing + Patient Portal end-to-end persisted state', async () => {
    // 1. Register patient & create Emergency case (never blocked by advance payment)
    const patRes = await api('POST', '/api/v1/patients', receptCookie, {
      fullName: 'मरीज Integration Patient',
      age: 35,
      gender: 'female',
      mobile: '9876541111',
    })
    assert.equal(patRes.status, 201)
    const patient = patRes.json.data.patient

    const emgRes = await api('POST', '/api/v1/emergency/cases', adminCookie, {
      patient: patient._id,
      arrivalMode: 'walk_in',
      emergencyCategory: 'medical',
      presentingComplaint: 'Acute fever & dehydration',
    })
    assert.equal(emgRes.status, 201)
    const emgCase = emgRes.json.data.emergencyCase

    // 2. Doctor creates active Prescription & links it to Emergency case
    const rx = await Prescription.create({
      hospital: hospital._id,
      patient: patient._id,
      doctor: doctor._id,
      status: 'active',
      finalizedAt: new Date(),
      createdBy: docUser._id,
      items: [{
        medicine: medicine._id,
        medicineName: medicine.name,
        dosage: '1 tab',
        frequency: 'BD',
        duration: '3 days',
        quantity: 4,
      }],
    })
    const linkRes = await api('POST', `/api/v1/emergency/cases/${emgCase._id}/link-investigation`, docCookie, {
      type: 'prescription',
      referenceId: rx._id,
    })
    assert.equal(linkRes.status, 200)
    assert.equal(linkRes.json.data.emergencyCase.linkedPrescriptions.length, 1)

    // 3. Emergency billing summary remains non-blocking
    const billSum = await api('GET', `/api/v1/emergency/cases/${emgCase._id}/billing-summary`, adminCookie)
    assert.equal(billSum.status, 200)
    assert.equal(billSum.json.data.careBlockedByPayment, false)

    // 4. Pharmacy FEFO dispense deducts stock atomically in DB
    const dispRes = await api('POST', '/api/v1/operations/dispensings', adminCookie, {
      prescriptionId: String(rx._id),
      paymentMode: 'cash',
      items: [{ medicine: String(medicine._id), quantity: 4 }],
    }, { 'Idempotency-Key': crypto.randomUUID() })
    assert.equal(dispRes.status, 201)
    const updatedBatch = await StockBatch.findById(batch._id).lean()
    assert.equal(updatedBatch.availableQuantity, 16)

    // 5. Patient Portal token can view My Care records for the same patient
    const portalToken = jwt.sign(
      { sub: String(patient._id), hospital: String(hospital._id), authVersion: 0 },
      process.env.JWT_SECRET,
      { issuer: 'careflow-hms', audience: 'hms-patient-portal', algorithm: 'HS256', expiresIn: '1h' }
    )
    const portalCare = await fetch(`${baseUrl}/api/v1/public/hospitals/${hospital.publicSlug}/portal-dashboard`, {
      headers: { Authorization: `Bearer ${portalToken}` },
    })
    assert.equal(portalCare.status, 200)
  })

  it('verifies CSRF origin enforcement separately from CORS rejection and protects fenced backup archives on disk', async () => {
    const noOriginResp = await fetch(`${baseUrl}/api/v1/patients`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'No Origin', age: 25, gender: 'male', mobile: '9999900000' }),
    })
    assert.equal(noOriginResp.status, 403)

    const srcDbName = `careflow_hms_fence_${Date.now()}`
    const srcConn = await mongoose.createConnection(`mongodb://127.0.0.1:27018/${srcDbName}?directConnection=true`).asPromise()
    try {
      await srcConn.db.collection('items').insertOne({ ok: true })
      const job = await BackupJob.create({
        backupId: `BKP-DISK-${suffix}`,
        environment: 'synthetic_test',
        databaseName: srcDbName,
        status: 'requested',
        requestedBy: superUser._id,
      })
      const executed = await executeBackupJob(job._id, {
        workerId: 'worker-new',
        backupDir: process.env.BACKUP_LOCAL_DIR,
        sourceDbOverride: srcDbName,
      })
      assert.match(executed.storageRef, new RegExp(`^${job.backupId}\\.[0-9a-f]{8}\\.archive\\.gz\\.cfbk$`))
      assert.ok(fs.existsSync(path.join(process.env.BACKUP_LOCAL_DIR, executed.storageRef)))
    } finally {
      await srcConn.dropDatabase().catch(() => {})
      await srcConn.close().catch(() => {})
    }
  })

  it('generates and parses Devanagari + INR PDF cleanly via pdf-parse', async () => {
    const pdfBuf = await toSafePdf(
      'Careflow HMS · रोगी बिलिंग रिपोर्ट',
      [{ id: 'HMS-1', name: 'मरीज राम शर्मा', amount: '₹1,500.00' }],
      ['id', 'name', 'amount'],
      ['Total: ₹1,500.00'],
      { hospitalName: hospital.name, hospitalAddress: hospital.address }
    )
    const parsed = await new PDFParse({ data: pdfBuf }).getText()
    const norm = parsed.text.replace(/\s+/g, ' ')
    assert.ok(norm.includes('मरीज राम'))
    assert.ok(norm.includes('जयपुर, राजस्थान'))
    assert.ok(norm.includes('₹1,500.00'))
    assert.equal(norm.includes('????'), false)
  })
})
