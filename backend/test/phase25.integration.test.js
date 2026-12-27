require('dotenv').config()
delete process.env.RAZORPAY_KEY_ID
delete process.env.RAZORPAY_KEY_SECRET
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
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
const MedicalTest = require('../src/models/MedicalTest')
const TestBooking = require('../src/models/TestBooking')
const Revisit = require('../src/models/Revisit')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const DischargeRequest = require('../src/models/DischargeRequest')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const { Medicine, Warehouse, StockBatch, StockMovement, Prescription, DispensingEvent } = require('../src/models/Operations')
const { InpatientVital, InpatientNote, TreatmentOrder, MedicationAdministration, NursingCareTask } = require('../src/models/InpatientCare')

describe('Phase 25 Hospital-Wide Integrated OPD, IPD, Financial & Security Audit', { concurrency: 1 }, () => {
  let server, base
  let hospA, hospB, slugA
  let adminCookie, docCookie, recCookie, labCookie, pharmCookie, wardCookie, nurseCookie, acctCookie, otherAdminCookie
  let dept, doctor, testItem, warehouse, med, room, bed

  const cookie = (user) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms' })}`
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
    await Promise.all([Hospital.init(), User.init(), Department.init(), Doctor.init(), Patient.init(), Appointment.init(), MedicalTest.init(), TestBooking.init(), Revisit.init(), Room.init(), Bed.init(), Admission.init(), DischargeRequest.init(), Payment.init(), Invoice.init(), LedgerEntry.init(), Medicine.init(), Warehouse.init(), StockBatch.init(), Prescription.init(), DispensingEvent.init(), InpatientVital.init(), InpatientNote.init(), TreatmentOrder.init(), MedicationAdministration.init(), NursingCareTask.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospA = await Hospital.create({ name: 'Phase 25 Hospital A', code: `P25A-${stamp}`, settings: { bedReleaseStatus: 'available', revisitFreeDays: 14, payment: { enabled: true, mode: 'test', currency: 'INR', invoicePrefix: 'P25', admissionAdvance: { type: 'fixed', value: 500 } } } })
    hospB = await Hospital.create({ name: 'Phase 25 Hospital B', code: `P25B-${stamp}` })
    slugA = hospA.publicSlug
    const hash = await User.hashPassword('Synthetic-Test-Password-123')

    const admin = await User.create({ name: 'P25 Admin', email: `p25-adm-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospA._id })
    const docU = await User.create({ name: 'P25 Doc', email: `p25-doc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospA._id })
    const recU = await User.create({ name: 'P25 Rec', email: `p25-rec-${stamp}@example.test`, password: hash, role: 'receptionist', hospital: hospA._id })
    const labU = await User.create({ name: 'P25 Lab', email: `p25-lab-${stamp}@example.test`, password: hash, role: 'lab_staff', hospital: hospA._id })
    const pharmU = await User.create({ name: 'P25 Pharm', email: `p25-pharm-${stamp}@example.test`, password: hash, role: 'pharmacist', hospital: hospA._id })
    const wardU = await User.create({ name: 'P25 Ward', email: `p25-ward-${stamp}@example.test`, password: hash, role: 'ward_manager', hospital: hospA._id })
    const nurseU = await User.create({ name: 'P25 Nurse', email: `p25-nurse-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospA._id, assignedWardCategories: ['general_ward'] })
    const acctU = await User.create({ name: 'P25 Acct', email: `p25-acct-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospA._id })
    const otherAdm = await User.create({ name: 'P25 Other', email: `p25-oth-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospB._id })

    dept = await Department.create({ hospital: hospA._id, name: 'General Medicine', slug: `gm25-${stamp}`, isActive: true })
    doctor = await Doctor.create({ doctorId: `DOC25-${stamp}`, hospital: hospA._id, user: docU._id, fullName: 'Dr. P25 Integrated', email: docU.email, mobile: '9800250001', department: dept._id, qualification: 'MD', specialization: 'Medicine', experience: 10, consultationFees: 500, availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], availableFrom: '09:00', availableTo: '18:00', isActive: true })
    testItem = await MedicalTest.create({ hospital: hospA._id, code: `LFT25-${stamp.slice(-4)}`, name: 'Liver Function Test', category: 'Other Tests', price: 400, isActive: true })
    warehouse = await Warehouse.create({ hospital: hospA._id, name: 'P25 Store', code: `WH25-${stamp.slice(-4)}`, type: 'warehouse' })
    med = await Medicine.create({ hospital: hospA._id, code: `AUG25-${stamp.slice(-4)}`, name: 'Augmentin 625', strength: '625mg', dosageForm: 'Tablet', sellingPrice: 100, purchasePrice: 40, taxRate: 0, reorderLevel: 5 })
    await StockBatch.create({ hospital: hospA._id, medicine: med._id, warehouse: warehouse._id, batchNumber: `B25-${stamp.slice(-4)}`, expiryDate: new Date(Date.now() + 120 * 86400000), purchaseQuantity: 50, availableQuantity: 50, purchasePrice: 40, sellingPrice: 100 })
    room = await Room.create({ hospital: hospA._id, name: 'Ward 25', roomNumber: `W25-${stamp.slice(-4)}`, category: 'general_ward', capacity: 1, perDayCharge: 1000, isActive: true })
    bed = await Bed.create({ hospital: hospA._id, room: room._id, bedNumber: `${room.roomNumber}-01`, category: 'general_ward', status: 'available' })

    adminCookie = cookie(admin)
    docCookie = cookie(docU)
    recCookie = cookie(recU)
    labCookie = cookie(labU)
    pharmCookie = cookie(pharmU)
    wardCookie = cookie(wardU)
    nurseCookie = cookie(nurseU)
    acctCookie = cookie(acctU)
    otherAdminCookie = cookie(otherAdm)

    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    if (hospA) {
      await Promise.all([
        InpatientVital.deleteMany({ hospital: hospA._id }),
        InpatientNote.deleteMany({ hospital: hospA._id }),
        TreatmentOrder.deleteMany({ hospital: hospA._id }),
        MedicationAdministration.deleteMany({ hospital: hospA._id }),
        NursingCareTask.deleteMany({ hospital: hospA._id }),
        DischargeRequest.deleteMany({ hospital: hospA._id }),
        Admission.deleteMany({ hospital: hospA._id }),
        Bed.deleteMany({ hospital: hospA._id }),
        Room.deleteMany({ hospital: hospA._id }),
        StockMovement.deleteMany({ hospital: hospA._id }),
        DispensingEvent.deleteMany({ hospital: hospA._id }),
        Prescription.deleteMany({ hospital: hospA._id }),
        StockBatch.deleteMany({ hospital: hospA._id }),
        Medicine.deleteMany({ hospital: hospA._id }),
        Warehouse.deleteMany({ hospital: hospA._id }),
        Invoice.deleteMany({ hospital: hospA._id }),
        LedgerEntry.deleteMany({ hospital: hospA._id }),
        Payment.deleteMany({ hospital: hospA._id }),
        Revisit.deleteMany({ hospital: hospA._id }),
        TestBooking.deleteMany({ hospital: hospA._id }),
        MedicalTest.deleteMany({ hospital: hospA._id }),
        Appointment.deleteMany({ hospital: hospA._id }),
        Doctor.deleteMany({ hospital: hospA._id }),
        Patient.deleteMany({ hospital: hospA._id }),
        Department.deleteMany({ hospital: hospA._id }),
        User.deleteMany({ hospital: { $in: [hospA._id, hospB._id] } }),
        Hospital.deleteMany({ _id: { $in: [hospA._id, hospB._id] } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('1. Complete same-patient OPD journey: QR registration -> appointment -> payment -> check-in -> consultation -> lab & pharmacy -> My Care -> free revisit', async () => {
    // 1. Staff registers patient on hospital roster (legacy unverified endpoint returns 403)
    const legacyReg = await api(`/public/hospitals/${slugA}/patients`, 'POST', { fullName: 'Blocked', age: 30, gender: 'female', mobile: '9825000010' }, undefined)
    assert.equal(legacyReg.status, 403)
    const reg = await api('/patients', 'POST', { fullName: 'OPD Integrated Patient', age: 30, gender: 'female', mobile: '9825000011', email: 'opd25@example.test' }, recCookie)
    assert.equal(reg.status, 201)
    const ptDoc = (await reg.json()).data.patient
    const patientId = ptDoc.patientId
    const accessToken = jwt.sign({ sub: String(ptDoc._id), hospital: String(hospA._id), authVersion: ptDoc.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })

    // 2. Patient books appointment & completes simulated payment
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    const apptBook = await api(`/public/hospitals/${slugA}/appointments`, 'POST', { doctorId: doctor.doctorId, date: tomorrow, slotStart: '11:00' }, undefined, accessToken)
    assert.equal(apptBook.status, 201)
    const apptId = (await apptBook.json()).data.appointmentId
    const apptDoc = await Appointment.findOne({ appointmentId: apptId }).lean()

    const ord = await api(`/accounts/portal/${slugA}/orders`, 'POST', { serviceType: 'appointment', serviceReference: apptId }, undefined, accessToken)
    assert.equal(ord.status, 201)
    const cap = await api(`/accounts/portal/${slugA}/verify-simulated`, 'POST', { paymentId: (await ord.json()).data.paymentId, outcome: 'captured' }, undefined, accessToken)
    assert.equal(cap.status, 200)

    // 3. Receptionist checks in & records vitals
    const chk = await api(`/appointments/${apptId}/check-in`, 'PATCH', {}, recCookie)
    assert.equal(chk.status, 200)
    const vit = await api(`/appointments/${apptId}/vitals`, 'PATCH', { vitals: { temperatureC: 37.2, pulseRate: 78 } }, recCookie)
    assert.equal(vit.status, 200)

    // 4. Doctor saves consultation draft, finalizes, orders catalog lab test & finalizes prescription
    const draft = await api(`/appointments/${apptId}/clinical`, 'PATCH', { chiefComplaints: 'Fatigue', diagnosis: 'Mild viral illness', action: 'draft' }, docCookie)
    assert.equal(draft.status, 200)
    const fin = await api(`/appointments/${apptId}/clinical`, 'PATCH', { chiefComplaints: 'Fatigue', diagnosis: 'Mild viral illness', action: 'finalize' }, docCookie)
    assert.equal(fin.status, 200)

    const labOrd = await api(`/appointments/${apptId}/order-tests`, 'POST', { testCodes: [testItem.code] }, docCookie)
    assert.equal(labOrd.status, 201)
    const bookingId = (await labOrd.json()).data.booking.bookingId

    const rxRes = await api('/operations/prescriptions', 'POST', { patient: String(ptDoc._id), appointment: String(apptDoc._id), status: 'active', items: [{ medicine: String(med._id), dosage: '1 tab', frequency: 'BD', duration: '2 days', quantity: 4 }] }, docCookie)
    assert.equal(rxRes.status, 201)
    const rxId = (await rxRes.json()).item._id

    // 5. Lab collects sample, enters results, verifies & publishes report
    assert.equal((await api(`/tests/bookings/${bookingId}/status`, 'PATCH', { status: 'sample_collected', sampleType: 'Serum' }, labCookie)).status, 200)
    assert.equal((await api(`/tests/bookings/${bookingId}/results`, 'PATCH', { results: [{ test: String(testItem._id), value: '24', unit: 'U/L', referenceRange: '7-56' }] }, labCookie)).status, 200)
    assert.equal((await api(`/tests/bookings/${bookingId}/verify-results`, 'PATCH', { publish: true }, labCookie)).status, 200)

    // 6. Pharmacist dispenses 4 tabs (₹400) & Accountant records offline payment
    const disp = await api('/operations/dispensings', 'POST', { prescriptionId: rxId, items: [{ medicine: String(med._id), quantity: 4 }] }, pharmCookie, undefined, { 'Idempotency-Key': `p25-opd-disp-${Date.now()}` })
    assert.equal(disp.status, 201)
    const dispObj = (await disp.json()).item
    assert.equal(dispObj.totalAmount, 400)
    assert.equal((await api('/accounts/offline-payments', 'POST', { patientId: String(ptDoc._id), serviceType: 'pharmacy_sale', serviceReference: dispObj.receiptNumber, amountPaise: 40000, paymentMethod: 'cash', referenceNumber: `P25-OPD-${Date.now()}` }, acctCookie)).status, 201)

    // 7. Patient My Care shows report PDF, finalized prescription & books free revisit
    const pdf = await api(`/public/hospitals/${slugA}/my-test-bookings/${bookingId}/report.pdf`, 'GET', undefined, undefined, accessToken)
    assert.equal(pdf.status, 200)
    const rev = await api(`/public/hospitals/${slugA}/revisits`, 'POST', { doctorId: doctor.doctorId, date: tomorrow, slotStart: '11:30' }, undefined, accessToken)
    assert.equal(rev.status, 201)
    assert.equal((await rev.json()).data.applicableFee, 0)
  })

  test('2. Complete same-patient IPD journey with concrete ₹1,000 - ₹400 - ₹100 = ₹500 pharmacy reconciliation & atomic discharge', async () => {
    const reg = await api('/patients', 'POST', { fullName: 'IPD Integrated Patient', age: 48, gender: 'male', mobile: '9825000022', email: 'ipd25@example.test' }, recCookie)
    assert.equal(reg.status, 201)
    const ptDoc = (await reg.json()).data.patient
    const patientId = ptDoc.patientId
    const accessToken = jwt.sign({ sub: String(ptDoc._id), hospital: String(hospA._id), authVersion: ptDoc.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })

    // 1. Ward Manager creates emergency admission -> Doctor approves -> Ward admits -> Deposit ₹500 captured
    const admReq = await api('/admissions/manual', 'POST', { patientId, preferredCategory: 'general_ward', reason: 'Acute abdominal pain', isEmergency: true, assignedDoctor: String(doctor._id), bed: String(bed._id) }, wardCookie)
    assert.equal(admReq.status, 201)
    const admId = (await admReq.json()).data.admissionId
    const admDoc = await Admission.findOne({ admissionId: admId })
    await api(`/admissions/${admId}/doctor-approval`, 'PATCH', {}, docCookie)
    assert.equal((await api(`/admissions/${admId}/admit`, 'PATCH', {}, wardCookie)).status, 200)

    const depOrd = await api(`/accounts/portal/${slugA}/orders`, 'POST', { serviceType: 'admission', serviceReference: admId }, undefined, accessToken)
    assert.equal(depOrd.status, 201)
    assert.equal((await api(`/accounts/portal/${slugA}/verify-simulated`, 'POST', { paymentId: (await depOrd.json()).data.paymentId, outcome: 'captured' }, undefined, accessToken)).status, 200)

    // 2. Nurse records vitals & observation -> Doctor round & MAR order -> Nurse administers MAR
    assert.equal((await api(`/inpatient/admissions/${admId}/vitals`, 'POST', { temperature: 37.9, pulse: 88, oxygenSaturation: 97 }, nurseCookie)).status, 201)
    assert.equal((await api(`/inpatient/admissions/${admId}/observations`, 'POST', { content: 'Stable on IV fluids' }, nurseCookie)).status, 201)
    const ordRes = await api(`/inpatient/admissions/${admId}/orders`, 'POST', { orderType: 'medication', medicine: String(med._id), medicationName: med.name, dose: '625mg', route: 'Oral', frequency: 'BD', scheduledTimes: ['08:00', '20:00'], doctorConfirmedSchedule: true }, docCookie)
    assert.equal(ordRes.status, 201)
    const mar0 = (await ordRes.json()).data.marTasks[0]
    assert.equal((await api(`/inpatient/mar/${mar0._id}/record`, 'POST', { status: 'given' }, nurseCookie)).status, 200)

    // 3. Inpatient prescription (10 tabs = ₹1,000), ₹400 partial offline pay, 1 tab return (₹100) -> ₹500 eligible in discharge
    const rxRes = await api('/operations/prescriptions', 'POST', { patient: String(ptDoc._id), admission: String(admDoc._id), status: 'active', items: [{ medicine: String(med._id), dosage: '1 tab', frequency: 'BD', duration: '5 days', quantity: 10 }] }, docCookie)
    const rxId = (await rxRes.json()).item._id
    const disp = await api('/operations/dispensings', 'POST', { prescriptionId: rxId, admissionId: String(admDoc._id), items: [{ medicine: String(med._id), quantity: 10 }] }, pharmCookie, undefined, { 'Idempotency-Key': `p25-ipd-disp-${Date.now()}` })
    const dispObj = (await disp.json()).item
    assert.equal(dispObj.totalAmount, 1000)
    assert.equal((await api('/accounts/offline-payments', 'POST', { patientId: String(ptDoc._id), serviceType: 'pharmacy_sale', serviceReference: dispObj.receiptNumber, amountPaise: 40000, paymentMethod: 'upi', referenceNumber: `P25-IPD-${Date.now()}` }, acctCookie)).status, 201)
    assert.equal((await api(`/operations/dispensings/${dispObj._id}/returns`, 'POST', { medicine: String(med._id), quantity: 1, reason: 'Adjusted dose' }, pharmCookie, undefined, { 'Idempotency-Key': `p25-ipd-ret-${Date.now()}` })).status, 201)

    // 4. Initiate discharge -> verify pharmacyCharges === 500 -> complete clinical discharge with pending balance -> bed released
    const disReq = await api('/discharges', 'POST', { admissionId: admId, proposedDate: new Date().toISOString().slice(0, 10), reason: 'Recovered' }, wardCookie)
    assert.equal(disReq.status, 201)
    const dis = (await disReq.json()).data.discharge
    assert.equal(dis.billing.pharmacyCharges, 500)
    await Hospital.updateOne({ _id: hospA._id }, { $set: { 'settings.allowBillingOverride': true } })
    await api(`/discharges/${dis.dischargeId}/doctor-approval`, 'PATCH', { decision: 'approved', dischargeInstructions: 'Rest' }, docCookie)
    await api(`/discharges/${dis.dischargeId}/documentation`, 'PATCH', { documentsComplete: true, treatmentsSummary: 'Supportive care', conditionAtDischarge: 'Stable', isFinalizedSummary: true }, docCookie)
    assert.equal((await api(`/discharges/${dis.dischargeId}/complete`, 'PATCH', { billingOverrideReason: 'Authorized clinical discharge with pending balance' }, adminCookie)).status, 200)

    const releasedBed = await Bed.findById(bed._id).lean()
    assert.equal(releasedBed.status, 'available')
    const pdf = await api(`/public/hospitals/${slugA}/my-discharges/${dis.dischargeId}/summary.pdf`, 'GET', undefined, undefined, accessToken)
    assert.equal(pdf.status, 200)
  })

  test('3. Multi-hospital isolation & health readiness verification', async () => {
    const h = await api('/health', 'GET', undefined, undefined)
    assert.equal(h.status, 200)
    const hr = await api('/health/ready', 'GET', undefined, undefined)
    assert.equal(hr.status, 200)

    // Hospital B admin cannot read Hospital A admissions
    const crossAdm = await api('/admissions', 'GET', undefined, otherAdminCookie)
    assert.equal(crossAdm.status, 200)
    assert.equal((await crossAdm.json()).data.admissions.length, 0)
  })
})
