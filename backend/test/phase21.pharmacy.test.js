require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const Admission = require('../src/models/Admission')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const { Medicine, Warehouse, StockBatch, StockMovement, Prescription, DispensingEvent, StockRequest } = require('../src/models/Operations')

describe('Phase 21 Pharmacy, Billing, Inventory & Accounts integration', { concurrency: 1 }, () => {
  let server, base
  let hospital, otherHospital, slug
  let adminCookie, doctorCookie, pharmCookie, acctCookie, invCookie, otherCookie
  let doctor, patient, portalToken, appointment, admission, warehouse, medA, medB
  let expiredBatch, earlyBatch, lateBatch, draftRx, activeRx, dispensingId, dispensingReceipt

  const cookie = (user) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms' })}`
  const api = (path, method = 'GET', body, session = adminCookie, bearer, extraHeaders = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: session } : {}),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...extraHeaders,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  before(async () => {
    await connectDatabase()
    await Promise.all([Hospital.init(), User.init(), Department.init(), Doctor.init(), Patient.init(), Appointment.init(), Admission.init(), Medicine.init(), Warehouse.init(), StockBatch.init(), Prescription.init(), DispensingEvent.init(), StockRequest.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 21 Pharmacy Hospital', code: `P21-${stamp}`, settings: { payment: { enabled: true, mode: 'test', currency: 'INR', invoicePrefix: 'P21', refundApprovalRequired: false } } })
    otherHospital = await Hospital.create({ name: 'Phase 21 Other Hospital', code: `P21O-${stamp}` })
    const hash = await User.hashPassword('Synthetic-Test-Password-123')

    const admin = await User.create({ name: 'P21 Admin', email: `p21-admin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospital._id })
    const docUser = await User.create({ name: 'P21 Doctor', email: `p21-doc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospital._id })
    const pharm = await User.create({ name: 'P21 Pharmacist', email: `p21-pharm-${stamp}@example.test`, password: hash, role: 'pharmacist', hospital: hospital._id })
    const acct = await User.create({ name: 'P21 Accountant', email: `p21-acct-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospital._id })
    const inv = await User.create({ name: 'P21 Inventory', email: `p21-inv-${stamp}@example.test`, password: hash, role: 'inventory_manager', hospital: hospital._id })
    const otherAdmin = await User.create({ name: 'P21 Other', email: `p21-other-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: otherHospital._id })

    const dept = await Department.create({ name: 'P21 Medicine', slug: `p21-med-${stamp}`, hospital: hospital._id })
    doctor = await Doctor.create({ doctorId: `DOC-P21-${stamp}`, hospital: hospital._id, department: dept._id, user: docUser._id, fullName: 'Dr. P21 Prescriber', qualification: 'MD', specialization: 'General Medicine', experience: 9, mobile: '9876511111', consultationFees: 500, availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], availableFrom: '08:00', availableTo: '18:00' })
    await User.updateOne({ _id: docUser._id }, { $set: { doctorProfileId: doctor._id } })

    adminCookie = cookie(admin)
    doctorCookie = cookie(docUser)
    pharmCookie = cookie(pharm)
    acctCookie = cookie(acct)
    invCookie = cookie(inv)
    otherCookie = cookie(otherAdmin)

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`

    const qr = await api(`/hospitals/${hospital._id}/qr`)
    slug = new URL((await qr.json()).data.url).pathname.split('/').pop()
    const reg = await api('/patients', 'POST', { fullName: 'Phase 21 Patient', age: 45, gender: 'female', mobile: '9876511199' }, adminCookie)
    assert.equal(reg.status, 201)
    patient = await Patient.findOne({ patientId: (await reg.json()).data.patient.patientId, hospital: hospital._id })
    portalToken = jwt.sign({ sub: String(patient._id), hospital: String(hospital._id), authVersion: patient.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })

    appointment = await Appointment.create({
      appointmentId: `APT-P21-${stamp}`,
      hospital: hospital._id,
      patient: patient._id,
      doctor: doctor._id,
      department: dept._id,
      appointmentDate: new Date(),
      slotStart: '10:00',
      tokenNumber: 1,
      bookingStatus: 'confirmed',
    })
    admission = await Admission.create({
      admissionId: `ADM-P21-${stamp}`,
      hospital: hospital._id,
      patient: patient._id,
      assignedDoctor: doctor._id,
      preferredCategory: 'general_ward',
      reason: 'Inpatient observation',
      status: 'admitted',
      admissionDate: new Date(Date.now() - 86400000),
      roomRatePaise: 100000,
    })

    warehouse = await Warehouse.create({ hospital: hospital._id, name: 'Main Pharmacy Store', code: `WH21-${stamp}` })
    medA = await Medicine.create({ hospital: hospital._id, code: `AMOX21`, name: 'Amoxicillin', strength: '500mg', dosageForm: 'Capsule', sellingPrice: 50, purchasePrice: 20, taxRate: 0, reorderLevel: 10, isActive: true })
    medB = await Medicine.create({ hospital: hospital._id, code: `PARA21`, name: 'Paracetamol', strength: '650mg', dosageForm: 'Tablet', sellingPrice: 20, purchasePrice: 8, taxRate: 0, reorderLevel: 10, isActive: true })

    expiredBatch = await StockBatch.create({ hospital: hospital._id, medicine: medA._id, warehouse: warehouse._id, batchNumber: 'EXP-01', expiryDate: new Date(Date.now() - 86400000), purchaseQuantity: 50, availableQuantity: 50, purchasePrice: 20, sellingPrice: 50 })
    earlyBatch = await StockBatch.create({ hospital: hospital._id, medicine: medA._id, warehouse: warehouse._id, batchNumber: 'FEFO-01', expiryDate: new Date(Date.now() + 30 * 86400000), purchaseQuantity: 5, availableQuantity: 5, purchasePrice: 20, sellingPrice: 50 })
    lateBatch = await StockBatch.create({ hospital: hospital._id, medicine: medA._id, warehouse: warehouse._id, batchNumber: 'FEFO-02', expiryDate: new Date(Date.now() + 180 * 86400000), purchaseQuantity: 5, availableQuantity: 5, purchasePrice: 20, sellingPrice: 50 })
  })

  after(async () => {
    if (server) {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    }
    await mongoose.disconnect()
  })

  test('draft prescription cannot be dispensed; pharmacist cannot amend clinical orders', async () => {
    const draftRes = await api('/operations/prescriptions', 'POST', {
      patient: String(patient._id),
      appointment: String(appointment._id),
      status: 'draft',
      items: [{ medicine: String(medA._id), dosage: '1 cap', frequency: 'TDS', duration: '3 days', quantity: 6 }],
    }, doctorCookie)
    assert.equal(draftRes.status, 201)
    draftRx = (await draftRes.json()).item

    const dispenseDraft = await api('/operations/dispensings', 'POST', { prescriptionId: String(draftRx._id) }, pharmCookie, null, { 'Idempotency-Key': crypto.randomUUID() })
    assert.equal(dispenseDraft.status, 404)

    const finalizeRes = await api(`/operations/prescriptions/${draftRx._id}/finalize`, 'POST', {}, doctorCookie)
    assert.equal(finalizeRes.status, 200)
    activeRx = (await finalizeRes.json()).item

    const pharmAmend = await api(`/operations/prescriptions/${activeRx._id}/amend`, 'POST', { reason: 'Change dose', items: [{ medicine: String(medA._id), dosage: '2 caps', quantity: 6 }] }, pharmCookie)
    assert.equal(pharmAmend.status, 403)
  })

  test('FEFO allocation skips expired batch, supports partial dispensing, prevents substitution, and blocks concurrent oversell', async () => {
    // Unauthorized substitution rejected
    const subRes = await api('/operations/dispensings', 'POST', {
      prescriptionId: String(activeRx._id),
      items: [{ medicine: String(medB._id), quantity: 1 }],
    }, pharmCookie, null, { 'Idempotency-Key': crypto.randomUUID() })
    assert.equal(subRes.status, 400)

    // Partial dispense 4 units -> must take from earlyBatch (FEFO-01), skipping expiredBatch
    const idempKey = crypto.randomUUID()
    const partialRes = await api('/operations/dispensings', 'POST', {
      prescriptionId: String(activeRx._id),
      admissionId: String(admission._id),
      items: [{ medicine: String(medA._id), quantity: 4 }],
    }, pharmCookie, null, { 'Idempotency-Key': idempKey })
    assert.equal(partialRes.status, 201)
    const dispensed = (await partialRes.json()).item
    dispensingId = dispensed._id
    dispensingReceipt = dispensed.receiptNumber
    assert.equal(dispensed.totalAmount, 200) // 4 * 50 server-authoritative price
    assert.equal(dispensed.paymentStatus, 'pending')
    assert.equal(dispensed.items[0].batchAllocations[0].batchNumber, 'FEFO-01')

    // Duplicate idempotency key does not deduct stock twice
    const dupRes = await api('/operations/dispensings', 'POST', {
      prescriptionId: String(activeRx._id),
      items: [{ medicine: String(medA._id), quantity: 4 }],
    }, pharmCookie, null, { 'Idempotency-Key': idempKey })
    assert.equal(dupRes.status, 200)
    assert.equal((await dupRes.json()).duplicate, true)

    // Expired batch remains untouched
    const expAfter = await StockBatch.findById(expiredBatch._id).lean()
    assert.equal(expAfter.availableQuantity, 50)

    // Unpaid bill does NOT create a payment_received LedgerEntry
    const premLedger = await LedgerEntry.exists({ hospital: hospital._id, entryType: 'payment_received', serviceReference: String(dispensingId) })
    assert.equal(premLedger, null)

    // Concurrent dispensing of remaining 2 units -> 1 succeeds, 1 rejected (409)
    const [c1, c2] = await Promise.all([
      api('/operations/dispensings', 'POST', { prescriptionId: String(activeRx._id), items: [{ medicine: String(medA._id), quantity: 2 }] }, pharmCookie, null, { 'Idempotency-Key': crypto.randomUUID() }),
      api('/operations/dispensings', 'POST', { prescriptionId: String(activeRx._id), items: [{ medicine: String(medA._id), quantity: 2 }] }, pharmCookie, null, { 'Idempotency-Key': crypto.randomUUID() }),
    ])
    assert.deepEqual([c1.status, c2.status].sort(), [201, 409])
  })

  test('prescription amendment after dispensing reconciles remaining quantity safely', async () => {
    // Cannot reduce below already dispensed (6)
    const badAmend = await api(`/operations/prescriptions/${activeRx._id}/amend`, 'POST', {
      reason: 'Reduce course',
      items: [{ medicine: String(medA._id), dosage: '1 cap', quantity: 3 }],
    }, doctorCookie)
    assert.equal(badAmend.status, 409)

    // Increasing to 8 succeeds
    const goodAmend = await api(`/operations/prescriptions/${activeRx._id}/amend`, 'POST', {
      reason: 'Extend course by 2 capsules',
      items: [{ medicine: String(medA._id), dosage: '1 cap', quantity: 8 }],
    }, doctorCookie)
    assert.equal(goodAmend.status, 200)
    assert.equal((await goodAmend.json()).item.revisionNumber, 2)
  })

  test('centralized offline payment creates invoice & ledger without discharge double-charging, and My Care shows receipt', async () => {
    const payRef = `CASH-P21-${Date.now()}`
    const payRes = await api('/accounts/offline-payments', 'POST', {
      patientId: String(patient._id),
      serviceType: 'pharmacy_sale',
      serviceReference: dispensingReceipt,
      amountPaise: 20000,
      paymentMethod: 'cash',
      referenceNumber: payRef,
    }, acctCookie)
    assert.equal(payRes.status, 201)

    // Duplicate reference rejected
    const dupPay = await api('/accounts/offline-payments', 'POST', {
      patientId: String(patient._id),
      serviceType: 'pharmacy_sale',
      serviceReference: dispensingReceipt,
      amountPaise: 20000,
      paymentMethod: 'cash',
      referenceNumber: payRef,
    }, acctCookie)
    assert.equal(dupPay.status, 409)

    const saleAfter = await DispensingEvent.findById(dispensingId).lean()
    assert.equal(saleAfter.paymentStatus, 'paid')
    assert.ok(await Invoice.exists({ hospital: hospital._id, serviceType: 'pharmacy_sale', serviceReference: String(dispensingId) }))
    assert.ok(await LedgerEntry.exists({ hospital: hospital._id, entryType: 'payment_received', serviceType: 'pharmacy_sale', serviceReference: String(dispensingId) }))

    // Patient My Care shows remaining quantities & pharmacy bill without purchasePrice
    const myRx = await api(`/public/hospitals/${slug}/my-prescriptions`, 'GET', null, null, portalToken)
    assert.equal(myRx.status, 200)
    const myRxBody = (await myRx.json()).data
    assert.ok(myRxBody.pharmacyBills.some((b) => b.receiptNumber === dispensingReceipt && b.paymentStatus === 'paid'))
    assert.equal(JSON.stringify(myRxBody).includes('purchasePrice'), false)

    // Inpatient discharge bill excludes already-paid pharmacy bill (only 2 days room = 2000, not 2200!)
    const disRes = await api('/discharges', 'POST', { admissionId: admission.admissionId, proposedDate: new Date().toISOString().slice(0, 10), reason: 'Recovered' }, doctorCookie)
    assert.equal(disRes.status, 201)
    const billing = (await disRes.json()).data.discharge.billing
    assert.equal(billing.totalAmount, 2000)
  })

  test('medicine return quarantines stock, prevents over-return, and stock request reaches inventory', async () => {
    const overRet = await api(`/operations/dispensings/${dispensingId}/returns`, 'POST', {
      medicine: String(medA._id),
      quantity: 10,
      reason: 'Excess',
    }, pharmCookie, null, { 'Idempotency-Key': crypto.randomUUID() })
    assert.equal(overRet.status, 409)

    const retRes = await api(`/operations/dispensings/${dispensingId}/returns`, 'POST', {
      medicine: String(medA._id),
      quantity: 1,
      reason: 'Damaged blister',
    }, pharmCookie, null, { 'Idempotency-Key': crypto.randomUUID() })
    assert.equal(retRes.status, 201)
    assert.equal((await retRes.json()).quarantined, true)

    const reqRes = await api('/operations/stock-requests', 'POST', {
      medicine: String(medA._id),
      requestedQuantity: 50,
      reason: 'Low stock after dispensing',
    }, pharmCookie)
    assert.equal(reqRes.status, 201)

    const listReq = await api('/operations/stock-requests', 'GET', null, invCookie)
    assert.equal(listReq.status, 200)
    assert.ok((await listReq.json()).items.length >= 1)

    // Cross-hospital access isolated (returns 0 items for otherHospital and 404 on dispensing receipt)
    const crossRx = await api(`/operations/prescriptions?hospital=${hospital._id}`, 'GET', null, otherCookie)
    assert.equal(crossRx.status, 200)
    assert.equal((await crossRx.json()).items.length, 0)
    const crossReceipt = await api(`/operations/dispensings/${dispensingId}/receipt`, 'GET', null, otherCookie)
    assert.equal(crossReceipt.status, 404)
  })
})
