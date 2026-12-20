const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const EmergencyCase = require('../src/models/EmergencyCase')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const { InventoryItem, InventoryStock, Warehouse, StockMovement } = require('../src/models/Operations')
const { RadiologyService, RadiologyEquipment, RadiologyRequest, RadiologyImageAsset } = require('../src/models/Radiology')
const { finalizeRefund } = require('../src/services/payments')
const storage = require('../src/services/radiologyStorage')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospital, admin, token, patient, dept, doctor, room, bed, admission, warehouse, item, service

async function api(method, path, body, extraHeaders = {}) {
  const cookieName = process.env.COOKIE_NAME || 'hms_token'
  const headers = { Origin: ORIGIN, Cookie: `${cookieName}=${token}`, ...extraHeaders }
  let payload = body
  if (body && !Buffer.isBuffer(body)) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const resp = await fetch(`${baseUrl}${path}`, { method, headers, body: payload })
  const json = await resp.json().catch(() => ({}))
  return { status: resp.status, json }
}

before(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f2-closure-secret'
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)

  const models = [RadiologyService, RadiologyEquipment, RadiologyRequest, RadiologyImageAsset, InventoryItem, InventoryStock, Warehouse, StockMovement, Payment, Refund, Invoice, LedgerEntry, Admission, EmergencyCase]
  for (const m of models) await m.createIndexes()

  const tag = crypto.randomBytes(4).toString('hex').toUpperCase()
  hospital = await Hospital.create({ name: `RadClose ${tag}`, code: `RC-${tag}`, email: `rc-${tag}@test.local`, publicSlug: `rc-${tag.toLowerCase()}`, isActive: true })
  admin = await User.create({ name: 'Rad Admin', email: `rad-admin-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospital._id, isActive: true })
  token = jwt.sign({ sub: String(admin._id), authVersion: admin.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })

  patient = await Patient.create({ hospital: hospital._id, patientId: `HMS-RC-${tag}`, fullName: 'Test Rad Patient', mobile: `91${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'male', age: 40, isActive: true })
  dept = await Department.create({ hospital: hospital._id, name: 'Radiology', slug: `radiology-${tag.toLowerCase()}`, code: `RAD-${tag}` })
  doctor = await Doctor.create({ hospital: hospital._id, doctorId: `DOC-RC-${tag}`, fullName: 'Dr Rad', department: dept._id, specialization: 'Radiology', qualification: 'MD Radiology', experience: 8, mobile: `92${Math.floor(10000000 + Math.random() * 89999999)}`, consultationFees: 500, isActive: true })
  room = await Room.create({ hospital: hospital._id, name: `Ward ${tag}`, roomNumber: `W-${tag}`, category: 'general', floor: '1', capacity: 4, perDayCharge: 1000, isActive: true })
  bed = await Bed.create({ hospital: hospital._id, room: room._id, bedNumber: `B-${tag}`, category: 'general', status: 'occupied', isActive: true })
  admission = await Admission.create({ hospital: hospital._id, admissionId: `ADM-RC-${tag}`, patient: patient._id, assignedDoctor: doctor._id, department: dept._id, room: room._id, bed: bed._id, preferredCategory: 'general', status: 'admitted', reason: 'Chest trauma' })

  warehouse = await Warehouse.create({ hospital: hospital._id, name: 'Rad Store', code: `WH-RC-${tag}`, type: 'department', isActive: true })
  item = await InventoryItem.create({ hospital: hospital._id, code: `CONTRAST-${tag}`, name: 'Iohexol Contrast Vial', type: 'medical_consumable', unit: 'vial', isActive: true })
  await InventoryStock.create({ hospital: hospital._id, item: item._id, warehouse: warehouse._id, quantity: 5 })

  service = await RadiologyService.create({ hospital: hospital._id, code: `CT-${tag}`, name: 'CT Chest', modality: 'ct', chargePaise: 450000, isActive: true })

  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  if (server) await new Promise((r) => server.close(r))
  if (hospital) {
    const h = { hospital: hospital._id }
    await Promise.all([
      RadiologyImageAsset.deleteMany(h),
      RadiologyRequest.deleteMany(h),
      RadiologyEquipment.deleteMany(h),
      RadiologyService.deleteMany(h),
      StockMovement.deleteMany(h),
      InventoryStock.deleteMany(h),
      InventoryItem.deleteMany(h),
      Warehouse.deleteMany(h),
      Invoice.deleteMany(h),
      LedgerEntry.deleteMany(h),
      Refund.deleteMany(h),
      Payment.deleteMany(h),
      Admission.deleteMany(h),
      EmergencyCase.deleteMany(h),
      Bed.deleteMany(h),
      Room.deleteMany(h),
      Doctor.deleteMany(h),
      Department.deleteMany(h),
      Patient.deleteMany(h),
      User.deleteMany(h),
      Hospital.deleteOne({ _id: hospital._id }),
    ])
  }
  await mongoose.disconnect()
})

test('Phase 41F.2 Closure: emergency-to-IPD continuity, 9 payment modes, refunds, duplicate prevention & consumables', async () => {
  // 1. Emergency case -> radiology request -> link to IPD admission
  const ec = await EmergencyCase.create({
    hospital: hospital._id,
    caseNumber: `EMG-RC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    patient: patient._id,
    presentingComplaint: 'Chest injury',
    triagePriority: 'urgent',
    arrivalMode: 'ambulance',
    createdBy: admin._id,
  })
  const createRes = await api('POST', '/api/v1/radiology/requests', {
    patient: String(patient._id),
    serviceId: String(service._id),
    clinicalIndication: 'Rule out pneumothorax',
    sourceType: 'emergency',
    emergencyCaseId: String(ec._id),
  })
  assert.equal(createRes.status, 201)
  const reqId = createRes.json.data.request._id

  const linkRes = await api('POST', `/api/v1/radiology/requests/${reqId}/link-admission`, { admissionId: String(admission._id) })
  assert.equal(linkRes.status, 200)
  assert.equal(String(linkRes.json.data.request.admission), String(admission._id))

  const listByAdm = await api('GET', `/api/v1/radiology/requests?admissionId=${admission._id}`)
  assert.equal(listByAdm.status, 200)
  assert.ok(listByAdm.json.data.requests.some((r) => String(r._id) === String(reqId)))

  // 2. All 9 offline payment modes work cleanly (partial 50000 paise each across 9 modes = 450000 total!)
  const modes = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']
  let lastPaymentId
  for (const mode of modes) {
    const payRes = await api('POST', `/api/v1/radiology/requests/${reqId}/record-payment`, { paymentMode: mode, amountPaise: 50000 })
    assert.equal(payRes.status, 201, `Mode ${mode} failed: ${JSON.stringify(payRes.json)}`)
    assert.ok(payRes.json.data.invoice?.invoiceNumber, `Invoice missing for ${mode}`)
    lastPaymentId = payRes.json.data.payment._id
  }

  // Duplicate / overpayment charge blocked
  const dupPay = await api('POST', `/api/v1/radiology/requests/${reqId}/record-payment`, { paymentMode: 'cash', amountPaise: 50000 })
  assert.equal(dupPay.status, 409)

  // Billing summary confirms 0 outstanding, 9 payments, 9 invoices, 9 ledger entries
  const bill1 = await api('GET', `/api/v1/radiology/requests/${reqId}/billing`)
  assert.equal(bill1.status, 200)
  assert.equal(bill1.json.data.netPaidPaise, 450000)
  assert.equal(bill1.json.data.outstandingPaise, 0)
  assert.equal(bill1.json.data.paymentStatus, 'paid')
  assert.equal(bill1.json.data.payments.length, 9)
  assert.equal(bill1.json.data.invoices.length, 9)
  assert.equal(bill1.json.data.ledger.length, 9)

  // 3. Refund recalculates outstanding balance & paymentStatus
  const refDoc = await Refund.create({
    refundId: `REF-RC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    hospital: hospital._id,
    payment: lastPaymentId,
    amountPaise: 50000,
    reason: 'Duplicate mode correction',
    status: 'approved',
    requestedBy: admin._id,
    approvedBy: admin._id,
  })
  await finalizeRefund(refDoc, `GW-REF-${Date.now()}`, 'test')

  const bill2 = await api('GET', `/api/v1/radiology/requests/${reqId}/billing`)
  assert.equal(bill2.json.data.refundedPaise, 50000)
  assert.equal(bill2.json.data.outstandingPaise, 50000)
  assert.equal(bill2.json.data.paymentStatus, 'partially_paid')

  // 4. Consumable inventory deduction + idempotency + negative-stock block
  const cKey = `RAD-CONS-${crypto.randomBytes(4).toString('hex')}`
  const cons1 = await api('POST', `/api/v1/radiology/requests/${reqId}/consumables`, {
    itemId: String(item._id),
    warehouseId: String(warehouse._id),
    quantity: 3,
    idempotencyKey: cKey,
  })
  assert.equal(cons1.status, 201)
  assert.equal(cons1.json.data.remainingStock, 2)

  // Duplicate deduction with same key must NOT deduct again
  const consDup = await api('POST', `/api/v1/radiology/requests/${reqId}/consumables`, {
    itemId: String(item._id),
    warehouseId: String(warehouse._id),
    quantity: 3,
    idempotencyKey: cKey,
  })
  assert.equal(consDup.status, 200)
  assert.equal(consDup.json.duplicate, true)

  // Negative stock prevented
  const consOver = await api('POST', `/api/v1/radiology/requests/${reqId}/consumables`, {
    itemId: String(item._id),
    warehouseId: String(warehouse._id),
    quantity: 3,
    idempotencyKey: `RAD-OVER-${crypto.randomBytes(4).toString('hex')}`,
  })
  assert.equal(consOver.status, 409)
  const stockAfter = await InventoryStock.findOne({ hospital: hospital._id, item: item._id, warehouse: warehouse._id }).lean()
  assert.equal(stockAfter.quantity, 2)
})

test('Phase 41F.2 Closure: S3 storage fail-safe in cloud runtimes, tenant keys & presigned URL signing', () => {
  const prevDeploy = process.env.HMS_DEPLOY_ENV
  const prevProvider = process.env.RADIOLOGY_STORAGE_PROVIDER
  const prevBucket = process.env.RADIOLOGY_S3_BUCKET
  const prevKey = process.env.RADIOLOGY_S3_ACCESS_KEY_ID
  const prevSecret = process.env.RADIOLOGY_S3_SECRET_ACCESS_KEY
  try {
    delete process.env.RADIOLOGY_S3_BUCKET
    delete process.env.RADIOLOGY_S3_ACCESS_KEY_ID
    delete process.env.RADIOLOGY_S3_SECRET_ACCESS_KEY
    delete process.env.RADIOLOGY_STORAGE_PROVIDER
    process.env.HMS_DEPLOY_ENV = 'staging'

    assert.throws(() => storage.resolveStorageMode(), (err) => err.status === 503 && err.code === 'STORAGE_NOT_CONFIGURED')

    // Tenant-isolated object key structure
    const key = storage.buildTenantObjectKey('hosp123', 'req456', 'dcm')
    assert.match(key, /^hospitals\/hosp123\/radiology\/req456\/.+\.dcm$/)

    // Presigned GET URL enforces max TTL cap (900s) and includes SigV4 params
    const signed = storage.createPresignedGetUrl(
      { endpoint: 'https://r2.example.com', region: 'auto', bucket: 'careflow-priv', accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'SECRETEXAMPLE', forcePathStyle: true },
      key,
      9999
    )
    assert.equal(signed.expiresInSeconds, 900)
    assert.ok(signed.url.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256'))
    assert.ok(signed.url.includes('X-Amz-Signature='))
    assert.ok(signed.url.includes('X-Amz-Expires=900'))
  } finally {
    if (prevDeploy === undefined) delete process.env.HMS_DEPLOY_ENV; else process.env.HMS_DEPLOY_ENV = prevDeploy
    if (prevProvider === undefined) delete process.env.RADIOLOGY_STORAGE_PROVIDER; else process.env.RADIOLOGY_STORAGE_PROVIDER = prevProvider
    if (prevBucket === undefined) delete process.env.RADIOLOGY_S3_BUCKET; else process.env.RADIOLOGY_S3_BUCKET = prevBucket
    if (prevKey === undefined) delete process.env.RADIOLOGY_S3_ACCESS_KEY_ID; else process.env.RADIOLOGY_S3_ACCESS_KEY_ID = prevKey
    if (prevSecret === undefined) delete process.env.RADIOLOGY_S3_SECRET_ACCESS_KEY; else process.env.RADIOLOGY_S3_SECRET_ACCESS_KEY = prevSecret
  }
})
