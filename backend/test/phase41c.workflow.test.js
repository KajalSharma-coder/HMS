const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41c-test-jwt-secret-key-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Doctor = require('../src/models/Doctor')
const Department = require('../src/models/Department')
const Patient = require('../src/models/Patient')
const Payment = require('../src/models/Payment')
const LedgerEntry = require('../src/models/LedgerEntry')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const DischargeRequest = require('../src/models/DischargeRequest')
const { Medicine, Warehouse, Supplier, StockBatch, PurchaseOrder, StockTransfer, Prescription, DispensingEvent } = require('../src/models/Operations')

let server
let baseUrl
let hospital
let adminUser
let adminCookie
let pharmacistCookie
let doctorUser
let doctorProfile
let patient
let department

const ORIGIN = 'http://localhost:5173'

function signCookie(user) {
  const token = jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: '1h',
    issuer: 'careflow-hms',
  })
  return `${process.env.COOKIE_NAME}=${token}`
}

before(async () => {
  const target = resolveTestTarget(process.env)
  await mongoose.connect(target.uri, { serverSelectionTimeoutMS: 8000 })
  await verifyConnectedTestDatabase(mongoose.connection, target)

  await Promise.all([
    LedgerEntry.syncIndexes(),
    StockBatch.syncIndexes(),
  ])

  const suffix = crypto.randomUUID().slice(0, 8)
  hospital = await Hospital.create({
    name: `Phase 41C Test Hospital ${suffix}`,
    code: `P41C-${suffix.toUpperCase()}`,
    publicSlug: `p41c-${suffix}`,
    isActive: true,
    settings: {
      timezone: 'Asia/Kolkata',
      requireBillingClearance: true,
      allowBillingOverride: true,
      bedReleaseStatus: 'available',
    },
  })

  department = await Department.create({
    hospital: hospital._id,
    name: 'General Medicine',
    slug: `general-medicine-${suffix}`,
    isActive: true,
  })

  adminUser = await User.create({
    hospital: hospital._id,
    name: 'Phase41C Admin',
    email: `admin-${suffix}@p41c.test`,
    password: '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    role: 'hospital_admin',
    employeeId: `EMP-ADM-${suffix}`,
    isActive: true,
  })

  const pharmacistUser = await User.create({
    hospital: hospital._id,
    name: 'Phase41C Pharmacist',
    email: `pharm-${suffix}@p41c.test`,
    password: '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    role: 'pharmacist',
    employeeId: `EMP-PHM-${suffix}`,
    isActive: true,
  })

  doctorUser = await User.create({
    hospital: hospital._id,
    name: 'Dr. Phase41C',
    email: `doc-${suffix}@p41c.test`,
    password: '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    role: 'doctor',
    employeeId: `EMP-DOC-${suffix}`,
    isActive: true,
  })

  doctorProfile = await Doctor.create({
    hospital: hospital._id,
    user: doctorUser._id,
    doctorId: `DOC-${suffix.toUpperCase()}`,
    fullName: 'Dr. Phase41C',
    department: department._id,
    specialization: 'General Medicine',
    qualification: 'MBBS, MD',
    experience: 8,
    mobile: '9876500001',
    consultationFees: 500,
    isActive: true,
  })

  patient = await Patient.create({
    hospital: hospital._id,
    patientId: `HMS-2026-${Math.floor(100000 + Math.random() * 899999)}`,
    fullName: 'Phase41C Synthetic Patient',
    age: 34,
    gender: 'female',
    mobile: '9876543210',
    email: `patient-${suffix}@p41c.test`,
    emailVerified: true,
    isActive: true,
  })

  adminCookie = signCookie(adminUser)
  pharmacistCookie = signCookie(pharmacistUser)

  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve))
  if (hospital?._id) {
    const h = hospital._id
    await Promise.all([
      LedgerEntry.deleteMany({ hospital: h }),
      Payment.deleteMany({ hospital: h }),
      DischargeRequest.deleteMany({ hospital: h }),
      Admission.deleteMany({ hospital: h }),
      Bed.deleteMany({ hospital: h }),
      Room.deleteMany({ hospital: h }),
      DispensingEvent.deleteMany({ hospital: h }),
      Prescription.deleteMany({ hospital: h }),
      StockTransfer.deleteMany({ hospital: h }),
      PurchaseOrder.deleteMany({ hospital: h }),
      StockBatch.deleteMany({ hospital: h }),
      Medicine.deleteMany({ hospital: h }),
      Warehouse.deleteMany({ hospital: h }),
      Supplier.deleteMany({ hospital: h }),
      Patient.deleteMany({ hospital: h }),
      Doctor.deleteMany({ hospital: h }),
      Department.deleteMany({ hospital: h }),
      User.deleteMany({ hospital: h }),
      Hospital.deleteMany({ _id: h }),
    ])
  }
  await mongoose.disconnect()
})

test('CF-AUDIT-012 & CF-AUDIT-013: multiple ledger adjustments succeed and /summary returns non-zero date-filtered ledger totals', async () => {
  const payment = await Payment.create({
    hospital: hospital._id,
    paymentId: `PAY-41C-${crypto.randomUUID().slice(0, 8)}`,
    patient: patient._id,
    serviceType: 'appointment',
    serviceReference: new mongoose.Types.ObjectId(),
    amountPaise: 50000,
    currency: 'INR',
    status: 'captured',
    paymentMethod: 'upi',
    description: 'Consultation fee',
    capturedAt: new Date(),
  })

  await LedgerEntry.create({
    hospital: hospital._id,
    entryId: `LED-${crypto.randomUUID()}`,
    entryType: 'payment_received',
    referenceId: payment._id,
    patient: patient._id,
    serviceType: 'appointment',
    transactionReference: payment.paymentId,
    paymentMethod: 'upi',
    status: 'captured',
    creditPaise: 50000,
    amountPaise: 50000,
    description: 'Consultation fee captured',
    createdBy: adminUser._id,
  })

  const adj1 = await fetch(`${baseUrl}/api/v1/accounts/ledger/adjustments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie, 'Idempotency-Key': `adj-1-${payment.paymentId}` },
    body: JSON.stringify({ paymentId: String(payment._id), amountPaise: 5000, direction: 'debit', reason: 'First fee correction' }),
  })
  assert.equal(adj1.status, 201)

  const adj2 = await fetch(`${baseUrl}/api/v1/accounts/ledger/adjustments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie, 'Idempotency-Key': `adj-2-${payment.paymentId}` },
    body: JSON.stringify({ paymentId: String(payment._id), amountPaise: 2500, direction: 'credit', reason: 'Second fee correction' }),
  })
  assert.equal(adj2.status, 201)

  const dupAdj = await fetch(`${baseUrl}/api/v1/accounts/ledger/adjustments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie, 'Idempotency-Key': `adj-2-${payment.paymentId}` },
    body: JSON.stringify({ paymentId: String(payment._id), amountPaise: 2500, direction: 'credit', reason: 'Duplicate submission' }),
  })
  assert.equal(dupAdj.status, 409)

  const from = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  const to = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  const summaryRes = await fetch(`${baseUrl}/api/v1/accounts/summary?from=${from}&to=${to}`, {
    headers: { Cookie: adminCookie },
  })
  assert.equal(summaryRes.status, 200)
  const summaryBody = await summaryRes.json()
  assert.ok(Array.isArray(summaryBody.data.ledger) && summaryBody.data.ledger.length >= 2)
  const paymentReceivedLedger = summaryBody.data.ledger.find((x) => x.type === 'payment_received')
  const adjustmentLedger = summaryBody.data.ledger.find((x) => x.type === 'adjustment')
  assert.equal(paymentReceivedLedger.amount, 500)
  assert.equal(adjustmentLedger.amount, 75)
})

test('CF-AUDIT-014 & CF-AUDIT-015: PO partial receive & repeated transfer upserts StockBatch and dashboard KPIs reflect real stock', async () => {
  const med = await Medicine.create({
    hospital: hospital._id,
    code: `MED41C-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    name: 'Amoxicillin 500mg',
    sellingPrice: 20,
    reorderLevel: 50,
    isActive: true,
  })
  const mainWh = await Warehouse.create({ hospital: hospital._id, name: 'Main Store', code: `WH1-${crypto.randomUUID().slice(0, 4)}`, type: 'warehouse', isActive: true })
  const wardWh = await Warehouse.create({ hospital: hospital._id, name: 'Ward Store', code: `WH2-${crypto.randomUUID().slice(0, 4)}`, type: 'store', isActive: true })
  const supplier = await Supplier.create({ hospital: hospital._id, name: 'MedSupply Co', isActive: true })

  const po = await PurchaseOrder.create({
    hospital: hospital._id,
    orderNumber: `PO-41C-${crypto.randomUUID().slice(0, 6)}`,
    supplier: supplier._id,
    warehouse: mainWh._id,
    status: 'submitted',
    createdBy: adminUser._id,
    items: [{ medicine: med._id, quantity: 20, receivedQuantity: 0, purchasePrice: 10 }],
  })

  const expirySoon = new Date(Date.now() + 15 * 86400000).toISOString()
  const lineId = String(po.items[0]._id)

  const rec1 = await fetch(`${baseUrl}/api/v1/operations/purchase-orders/${po._id}/receive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie, 'Idempotency-Key': `po-rec-1-${po._id}` },
    body: JSON.stringify({ receipts: [{ lineId, quantity: 10, batchNumber: 'BATCH-SHARED-01', expiryDate: expirySoon, sellingPrice: 20 }] }),
  })
  assert.equal(rec1.status, 200)

  const rec2 = await fetch(`${baseUrl}/api/v1/operations/purchase-orders/${po._id}/receive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie, 'Idempotency-Key': `po-rec-2-${po._id}` },
    body: JSON.stringify({ receipts: [{ lineId, quantity: 10, batchNumber: 'BATCH-SHARED-01', expiryDate: expirySoon, sellingPrice: 20 }] }),
  })
  assert.equal(rec2.status, 200)

  const mainBatch = await StockBatch.findOne({ hospital: hospital._id, medicine: med._id, warehouse: mainWh._id, batchNumber: 'BATCH-SHARED-01' })
  assert.equal(mainBatch.availableQuantity, 20)

  for (const qty of [3, 4]) {
    const trCreate = await fetch(`${baseUrl}/api/v1/operations/transfers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
      body: JSON.stringify({ source: String(mainWh._id), destination: String(wardWh._id), medicine: String(med._id), batch: String(mainBatch._id), quantity: qty }),
    })
    assert.equal(trCreate.status, 201)
    const { item: tr } = await trCreate.json()
    for (const stage of ['approve', 'dispatch', 'receive']) {
      const sRes = await fetch(`${baseUrl}/api/v1/operations/transfers/${tr._id}/${stage}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
        body: '{}',
      })
      assert.equal(sRes.status, 200)
    }
  }

  const wardBatch = await StockBatch.findOne({ hospital: hospital._id, medicine: med._id, warehouse: wardWh._id, batchNumber: 'BATCH-SHARED-01' })
  assert.equal(wardBatch.availableQuantity, 7)

  const rx = await Prescription.create({
    hospital: hospital._id,
    prescriptionNumber: `RX-41C-${crypto.randomUUID().slice(0, 6)}`,
    patient: patient._id,
    doctor: doctorProfile._id,
    createdBy: doctorUser._id,
    status: 'active',
    items: [{ medicine: med._id, medicineName: med.name, dosage: '500mg', frequency: 'BD', durationDays: 5, quantity: 5 }],
  })
  await DispensingEvent.create({
    hospital: hospital._id,
    prescription: rx._id,
    patient: patient._id,
    dispensedBy: adminUser._id,
    items: [{ medicine: med._id, medicineName: med.name, quantity: 2, unitPrice: 20 }],
    subtotalPaise: 4000,
    taxPaise: 0,
    totalPaise: 4000,
    totalAmount: 40,
    receiptNumber: `DSP-41C-${crypto.randomUUID().slice(0, 6)}`,
    idempotencyKey: `dsp-41c-${crypto.randomUUID()}`,
  })

  const dashRes = await fetch(`${baseUrl}/api/v1/dashboard/stats`, {
    headers: { Cookie: pharmacistCookie },
  })
  assert.equal(dashRes.status, 200)
  const dash = (await dashRes.json()).data
  assert.equal(dash.expiringStockCount, 2)
  assert.equal(dash.lowStockCount, 1)
  assert.equal(dash.roleStats.partiallyDispensed, 1)
  assert.equal(dash.roleStats.todayDispensingsCount, 1)
})

test('CF-AUDIT-016: discharge completion enforces requireBillingClearance and allows authorized override with reason', async () => {
  const room = await Room.create({
    hospital: hospital._id,
    roomNumber: `R41C-${crypto.randomUUID().slice(0, 4)}`,
    name: 'General Ward A',
    category: 'general_ward',
    perDayCharge: 1000,
    capacity: 1,
    isActive: true,
  })
  const bed = await Bed.create({
    hospital: hospital._id,
    room: room._id,
    bedNumber: 'B1',
    category: 'general_ward',
    status: 'occupied',
    isActive: true,
  })
  const admission = await Admission.create({
    hospital: hospital._id,
    admissionId: `ADM-41C-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    patient: patient._id,
    room: room._id,
    bed: bed._id,
    assignedDoctor: doctorProfile._id,
    preferredCategory: 'general_ward',
    reason: 'Observation',
    status: 'admitted',
    admissionDate: new Date(Date.now() - 86400000),
  })
  bed.currentAdmission = admission._id
  await bed.save()

  const dischargeId = `DIS-41C-${crypto.randomUUID().slice(0, 6).toUpperCase()}`
  await DischargeRequest.create({
    dischargeId,
    hospital: hospital._id,
    admission: admission._id,
    patient: patient._id,
    doctor: doctorProfile._id,
    proposedDate: new Date(),
    reason: 'Clinically stable',
    status: 'approved',
    doctorApproval: 'approved',
    documentsComplete: true,
    initiatedBy: adminUser._id,
    billing: {
      roomCharges: 1000,
      totalAmount: 1000,
      amountPaid: 0,
      pendingAmount: 1000,
      paymentStatus: 'pending',
    },
  })

  const blocked = await fetch(`${baseUrl}/api/v1/discharges/${dischargeId}/complete`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
    body: JSON.stringify({}),
  })
  assert.equal(blocked.status, 409)
  const blockedBody = await blocked.json()
  assert.match(blockedBody.message, /Billing clearance is required/i)

  const overridden = await fetch(`${baseUrl}/api/v1/discharges/${dischargeId}/complete`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
    body: JSON.stringify({ billingOverrideReason: 'Emergency financial waiver approved by Medical Superintendent' }),
  })
  assert.equal(overridden.status, 200)
  const updatedBed = await Bed.findById(bed._id).lean()
  assert.equal(updatedBed.status, 'available')
  assert.equal(updatedBed.currentAdmission, null)
})
