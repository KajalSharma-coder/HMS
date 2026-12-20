const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const http = require('node:http')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const { MedicationAdministration, NursingHandover } = require('../src/models/InpatientCare')
const { Medicine, Supplier, Warehouse, Prescription, PurchaseOrder } = require('../src/models/Operations')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const jwt = require('jsonwebtoken')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

describe('Phase 31 dashboard, nursing, stock request & canonical pharmacy fixes', () => {
  let server, baseUrl
  let hospA, hospB
  let unlinkedDocCookie, nurseACookie, pharmCookie, invCookie, acctCookie, otherAcctCookie
  let nurseA, nurseB, ptA, admGW, admICU, med, supplier, warehouse, realDoc

  const cookieFor = (u) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' })}`

  async function api(p, method = 'GET', body, cookie) {
    const headers = { Origin: 'http://localhost:5173' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    const res = await fetch(`${baseUrl}/api/v1${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
    const data = await res.json().catch(() => ({}))
    return { status: res.status, data }
  }

  before(async () => {
    const target = resolveTestTarget()
    if (mongoose.connection.readyState === 0) await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    server = http.createServer(app)
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    baseUrl = `http://127.0.0.1:${server.address().port}`

    const stamp = Date.now().toString(36)
    hospA = await Hospital.create({ name: `P31 Hosp A ${stamp}`, code: `P31A-${stamp}`, portalSlug: `p31a-${stamp}` })
    hospB = await Hospital.create({ name: `P31 Hosp B ${stamp}`, code: `P31B-${stamp}`, portalSlug: `p31b-${stamp}` })

    const hash = await User.hashPassword('TestPass@2026!')
    const unlinkedDoc = await User.create({ name: 'Unlinked Doc', email: `p31-udoc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospA._id })
    nurseA = await User.create({ name: 'Nurse GW', email: `p31-na-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospA._id, assignedWardCategories: ['general_ward'] })
    nurseB = await User.create({ name: 'Nurse ICU', email: `p31-nb-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospA._id, assignedWardCategories: ['icu'] })
    const pharmU = await User.create({ name: 'Pharm 31', email: `p31-ph-${stamp}@example.test`, password: hash, role: 'pharmacist', hospital: hospA._id })
    const invU = await User.create({ name: 'Inv 31', email: `p31-inv-${stamp}@example.test`, password: hash, role: 'inventory_manager', hospital: hospA._id })
    const acctU = await User.create({ name: 'Acct 31', email: `p31-ac-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospA._id })
    const otherAcct = await User.create({ name: 'Other Acct', email: `p31-oac-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospB._id })

    unlinkedDocCookie = cookieFor(unlinkedDoc)
    nurseACookie = cookieFor(nurseA)
    pharmCookie = cookieFor(pharmU)
    invCookie = cookieFor(invU)
    acctCookie = cookieFor(acctU)
    otherAcctCookie = cookieFor(otherAcct)

    const dept = await Department.create({ hospital: hospA._id, name: 'Medicine', slug: `med31-${stamp}` })
    const realDocU = await User.create({ name: 'Linked Doc', email: `p31-ldoc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospA._id })
    realDoc = await Doctor.create({ doctorId: `DOC31-${stamp}`, hospital: hospA._id, user: realDocU._id, fullName: 'Dr. Real', email: realDocU.email, mobile: '9800310001', department: dept._id, qualification: 'MD', specialization: 'Med', experience: 5, consultationFees: 500 })

    ptA = await Patient.create({ patientId: `HMS-2099-${String(Date.now()).slice(-6)}`, hospital: hospA._id, fullName: 'Phase 31 Patient', age: 40, gender: 'male', mobile: '9831000001' })
    const ptB = await Patient.create({ patientId: `HMS-2098-${String(Date.now()).slice(-6)}`, hospital: hospA._id, fullName: 'Phase 31 ICU Patient', age: 52, gender: 'female', mobile: '9831000002' })
    await Appointment.create({ appointmentId: `APT31-${stamp}`, hospital: hospA._id, patient: ptA._id, doctor: realDoc._id, department: dept._id, appointmentDate: new Date(), slotStart: '10:00', durationMinutes: 30, consultationFee: 500, tokenNumber: 1, bookingStatus: 'confirmed' })

    const roomGW = await Room.create({ hospital: hospA._id, name: 'GW 31', roomNumber: `GW31-${stamp}`, category: 'general_ward', capacity: 1, perDayCharge: 1000 })
    const bedGW = await Bed.create({ hospital: hospA._id, room: roomGW._id, bedNumber: `GW31-${stamp}-1`, category: 'general_ward', status: 'occupied' })
    admGW = await Admission.create({ admissionId: `ADM31G-${stamp}`, hospital: hospA._id, patient: ptA._id, preferredCategory: 'general_ward', room: roomGW._id, bed: bedGW._id, assignedDoctor: realDoc._id, reason: 'GW observation', status: 'admitted', admissionDate: new Date() })

    const roomICU = await Room.create({ hospital: hospA._id, name: 'ICU 31', roomNumber: `ICU31-${stamp}`, category: 'icu', capacity: 1, perDayCharge: 5000 })
    const bedICU = await Bed.create({ hospital: hospA._id, room: roomICU._id, bedNumber: `ICU31-${stamp}-1`, category: 'icu', status: 'occupied' })
    admICU = await Admission.create({ admissionId: `ADM31I-${stamp}`, hospital: hospA._id, patient: ptB._id, preferredCategory: 'icu', room: roomICU._id, bed: bedICU._id, assignedDoctor: realDoc._id, reason: 'ICU monitoring', status: 'admitted', admissionDate: new Date() })

    // Delayed MAR task on admGW
    await MedicationAdministration.create({
      hospital: hospA._id,
      admission: admGW._id,
      patient: ptA._id,
      order: new mongoose.Types.ObjectId(),
      medicationName: 'Amoxicillin',
      dose: '500mg',
      route: 'Oral',
      scheduledSlot: '08:00',
      scheduledFor: new Date(Date.now() - 3600_000),
      status: 'delayed',
    })

    // Handover in general_ward vs icu
    await NursingHandover.create({ hospital: hospA._id, wardCategory: 'general_ward', shiftLabel: 'Morning', outgoingNurse: nurseA._id, handoverNotes: 'GW handover' })
    await NursingHandover.create({ hospital: hospA._id, wardCategory: 'icu', shiftLabel: 'Night', outgoingNurse: nurseB._id, handoverNotes: 'ICU confidential handover' })

    supplier = await Supplier.create({ hospital: hospA._id, name: 'Supplier 31', code: `SUP31-${stamp}` })
    warehouse = await Warehouse.create({ hospital: hospA._id, name: 'Store 31', code: `WH31-${stamp}`, type: 'warehouse' })
    med = await Medicine.create({ hospital: hospA._id, code: `MED31-${stamp}`, name: 'Paracetamol 500', strength: '500mg', dosageForm: 'Tablet', sellingPrice: 20, purchasePrice: 10, reorderLevel: 5 })
  })

  after(async () => {
    await new Promise((r) => server?.close(r))
    await mongoose.disconnect()
  })

  test('1. Doctor dashboard fails closed when doctorProfileId is missing', async () => {
    const res = await api('/dashboard/stats', 'GET', undefined, unlinkedDocCookie)
    assert.equal(res.status, 200)
    assert.equal(res.data.data.todayAppointments, 0)
    assert.equal(res.data.data.admittedPatients, 0)
  })

  test('2. Nursing dashboard scopes handovers by ward assignment and counts delayed MAR tasks', async () => {
    const res = await api('/dashboard/stats', 'GET', undefined, nurseACookie)
    assert.equal(res.status, 200)
    const ns = res.data.data.roleStats.nursingSummary
    assert.equal(ns.assignedPatients, 1)
    assert.equal(ns.medicationsDue, 1)
    assert.equal(ns.upcomingMedications.length, 1)
    assert.equal(ns.upcomingMedications[0].admission.admissionId, admGW.admissionId)
    assert.equal(ns.recentHandovers.length, 1)
    assert.equal(ns.recentHandovers[0].wardCategory, 'general_ward')
  })

  test('3. Stock requests prevent duplicates, link to PO, and enforce valid status transitions', async () => {
    const req1 = await api('/operations/stock-requests', 'POST', { medicine: String(med._id), requestedQuantity: 25, reason: 'Ward shortage' }, pharmCookie)
    assert.equal(req1.status, 201)
    const reqId = req1.data.item._id

    const dup = await api('/operations/stock-requests', 'POST', { medicine: String(med._id), requestedQuantity: 15, reason: 'Duplicate' }, pharmCookie)
    assert.equal(dup.status, 409)

    const appv = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'approved' }, invCookie)
    assert.equal(appv.status, 200)

    const po = await api('/operations/purchase-orders', 'POST', { supplier: String(supplier._id), warehouse: String(warehouse._id), items: [{ medicine: String(med._id), quantity: 25, purchasePrice: 10 }] }, invCookie)
    assert.equal(po.status, 201)

    const ord = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'ordered', purchaseOrder: po.data.item._id }, invCookie)
    assert.equal(ord.status, 200)
    assert.equal(String(ord.data.item.purchaseOrder), String(po.data.item._id))

    await PurchaseOrder.updateOne({ _id: po.data.item._id }, { $set: { status: 'received', 'items.0.receivedQuantity': 25 } })
    const rec = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'received' }, invCookie)
    assert.equal(rec.status, 200)
  })

  test('4. Canonical dispensing rejects draft prescriptions and reconciliation endpoints enforce tenant isolation', async () => {
    const draftRx = await Prescription.create({
      hospital: hospA._id,
      patient: ptA._id,
      doctor: realDoc._id,
      doctorName: 'Dr. Real',
      status: 'draft',
      items: [{ medicine: med._id, medicineName: med.name, dosage: '1 tab', quantity: 2, dispensedQuantity: 0, remainingQuantity: 2 }],
      createdBy: nurseA._id,
    })
    const disp = await api('/operations/dispensings', 'POST', { prescriptionId: String(draftRx._id), items: [{ medicine: String(med._id), quantity: 2 }] }, pharmCookie)
    assert.ok([400, 404, 409].includes(disp.status))

    const pay = await Payment.create({
      paymentId: `PAY31-${Date.now()}`,
      hospital: hospA._id,
      patient: ptA._id,
      serviceType: 'appointment',
      serviceReference: new mongoose.Types.ObjectId(),
      description: 'Reconciliation test',
      amountPaise: 50000,
      currency: 'INR',
      status: 'captured',
      timeline: [{ status: 'reconciliation_exception', source: 'webhook', note: 'Duplicate capture alert' }],
    })
    const listA = await api('/accounts/reconciliation/exceptions', 'GET', undefined, acctCookie)
    assert.equal(listA.status, 200)
    assert.equal(listA.data.data.exceptions.length, 1)
    assert.equal(listA.data.data.exceptions[0].resolved, false)

    const crossResolve = await api(`/accounts/reconciliation/exceptions/${pay.paymentId}/resolve`, 'POST', { resolution: 'refunded', note: 'Cross tenant attempt' }, otherAcctCookie)
    assert.equal(crossResolve.status, 404)

    await Refund.create({
      hospital: hospA._id,
      payment: pay._id,
      patient: ptA._id,
      refundId: `REF31-${Date.now()}`,
      amountPaise: 50000,
      reason: 'Duplicate capture refund',
      status: 'processed',
      requestedBy: realDoc._id,
    })
    const resolveA = await api(`/accounts/reconciliation/exceptions/${pay.paymentId}/resolve`, 'POST', { resolution: 'refunded', note: 'Verified duplicate refund issued' }, acctCookie)
    assert.equal(resolveA.status, 200)

    const listAfter = await api('/accounts/reconciliation/exceptions', 'GET', undefined, acctCookie)
    assert.equal(listAfter.data.data.exceptions[0].resolved, true)
  })
})
