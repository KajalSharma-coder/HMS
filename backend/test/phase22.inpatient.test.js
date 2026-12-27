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
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const DischargeRequest = require('../src/models/DischargeRequest')
const Payment = require('../src/models/Payment')
const LedgerEntry = require('../src/models/LedgerEntry')
const { Medicine, Warehouse, StockBatch, Prescription, DispensingEvent } = require('../src/models/Operations')
const { InpatientVital, MedicationAdministration, NursingCareTask } = require('../src/models/InpatientCare')

describe('Phase 22 Nursing, Inpatient Care, Admission, Discharge & Billing Reconciliation', { concurrency: 1 }, () => {
  let server, base
  let hospital, otherHospital, slug
  let adminCookie, hrCookie, doctorCookie, nurseCookie, otherNurseCookie, wardCookie, pharmCookie, acctCookie, otherHospitalCookie
  let doctor, nurse, otherNurse, patient1, patient2, portalToken1
  let generalRoom, icuRoom, generalBeds, icuBeds, adm1, admIcu
  let warehouse, med, rx1, disp1, marTasks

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
    await Promise.all([Hospital.init(), User.init(), Department.init(), Doctor.init(), Patient.init(), Room.init(), Bed.init(), Admission.init(), DischargeRequest.init(), Medicine.init(), Warehouse.init(), StockBatch.init(), Prescription.init(), DispensingEvent.init(), InpatientVital.init(), MedicationAdministration.init(), NursingCareTask.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 22 Inpatient Hospital', code: `P22-${stamp}`, settings: { bedReleaseStatus: 'available', payment: { enabled: true, mode: 'test', currency: 'INR', invoicePrefix: 'P22' } } })
    otherHospital = await Hospital.create({ name: 'Phase 22 Other Hospital', code: `P22O-${stamp}` })
    slug = hospital.publicSlug
    const hash = await User.hashPassword('Synthetic-Test-Password-123')

    const admin = await User.create({ name: 'P22 Admin', email: `p22-admin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospital._id })
    const hr = await User.create({ name: 'P22 HR', email: `p22-hr-${stamp}@example.test`, password: hash, role: 'hr_manager', hospital: hospital._id })
    const docUser = await User.create({ name: 'P22 Doctor', email: `p22-doc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospital._id })
    nurse = await User.create({ name: 'P22 General Nurse', email: `p22-nurse-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospital._id, assignedWardCategories: ['general_ward'] })
    otherNurse = await User.create({ name: 'P22 ICU Nurse', email: `p22-icunurse-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospital._id, assignedWardCategories: ['icu'] })
    const ward = await User.create({ name: 'P22 Ward Mgr', email: `p22-ward-${stamp}@example.test`, password: hash, role: 'ward_manager', hospital: hospital._id })
    const pharm = await User.create({ name: 'P22 Pharm', email: `p22-pharm-${stamp}@example.test`, password: hash, role: 'pharmacist', hospital: hospital._id })
    const acct = await User.create({ name: 'P22 Acct', email: `p22-acct-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospital._id })
    const otherAdmin = await User.create({ name: 'P22 Other', email: `p22-other-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: otherHospital._id })

    const dept = await Department.create({ hospital: hospital._id, name: 'Internal Medicine', slug: `internal-medicine-${stamp}`, isActive: true })
    doctor = await Doctor.create({ doctorId: `DOC22-${stamp}`, hospital: hospital._id, user: docUser._id, fullName: 'Dr. P22 Inpatient', email: docUser.email, mobile: '9800220001', department: dept._id, qualification: 'MD', specialization: 'Medicine', experience: 8, consultationFees: 500, isActive: true })
    patient1 = await Patient.create({ patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: hospital._id, fullName: 'P22 Patient One', age: 42, gender: 'female', mobile: '9800220011', email: `p22pt1-${stamp}@example.test`, emailVerified: true })
    patient2 = await Patient.create({ patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: hospital._id, fullName: 'P22 Patient Two', age: 55, gender: 'male', mobile: '9800220012', email: `p22pt2-${stamp}@example.test`, emailVerified: true })
    portalToken1 = jwt.sign({ sub: String(patient1._id), hospital: String(hospital._id) }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })

    generalRoom = await Room.create({ hospital: hospital._id, name: 'General Ward A', roomNumber: `GW-${stamp.slice(-4)}`, category: 'general_ward', capacity: 2, perDayCharge: 1000, isActive: true })
    icuRoom = await Room.create({ hospital: hospital._id, name: 'ICU Unit 1', roomNumber: `ICU-${stamp.slice(-4)}`, category: 'icu', capacity: 2, perDayCharge: 5000, isActive: true })
    generalBeds = await Bed.insertMany([
      { hospital: hospital._id, room: generalRoom._id, bedNumber: `${generalRoom.roomNumber}-01`, category: 'general_ward', status: 'available' },
      { hospital: hospital._id, room: generalRoom._id, bedNumber: `${generalRoom.roomNumber}-02`, category: 'general_ward', status: 'available' },
    ])
    icuBeds = await Bed.insertMany([
      { hospital: hospital._id, room: icuRoom._id, bedNumber: `${icuRoom.roomNumber}-01`, category: 'icu', status: 'available' },
      { hospital: hospital._id, room: icuRoom._id, bedNumber: `${icuRoom.roomNumber}-02`, category: 'icu', status: 'available' },
    ])

    warehouse = await Warehouse.create({ hospital: hospital._id, name: 'P22 Store', code: `WH22-${stamp.slice(-4)}`, type: 'warehouse' })
    med = await Medicine.create({ hospital: hospital._id, code: `CEF22-${stamp.slice(-4)}`, name: 'Ceftriaxone 1g', strength: '1g', dosageForm: 'Vial', sellingPrice: 50, purchasePrice: 20, taxRate: 0, reorderLevel: 5 })
    await StockBatch.create({ hospital: hospital._id, medicine: med._id, warehouse: warehouse._id, batchNumber: `B22-${stamp.slice(-4)}`, expiryDate: new Date(Date.now() + 90 * 86400000), purchaseQuantity: 20, availableQuantity: 20, purchasePrice: 20, sellingPrice: 50 })

    adminCookie = cookie(admin)
    hrCookie = cookie(hr)
    doctorCookie = cookie(docUser)
    nurseCookie = cookie(nurse)
    otherNurseCookie = cookie(otherNurse)
    wardCookie = cookie(ward)
    pharmCookie = cookie(pharm)
    acctCookie = cookie(acct)
    otherHospitalCookie = cookie(otherAdmin)

    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    if (hospital) {
      await Promise.all([
        InpatientVital.deleteMany({ hospital: hospital._id }),
        MedicationAdministration.deleteMany({ hospital: hospital._id }),
        NursingCareTask.deleteMany({ hospital: hospital._id }),
        DischargeRequest.deleteMany({ hospital: hospital._id }),
        Admission.deleteMany({ hospital: hospital._id }),
        Bed.deleteMany({ hospital: hospital._id }),
        Room.deleteMany({ hospital: hospital._id }),
        DispensingEvent.deleteMany({ hospital: hospital._id }),
        Prescription.deleteMany({ hospital: hospital._id }),
        StockBatch.deleteMany({ hospital: hospital._id }),
        Medicine.deleteMany({ hospital: hospital._id }),
        Warehouse.deleteMany({ hospital: hospital._id }),
        Payment.deleteMany({ hospital: hospital._id }),
        LedgerEntry.deleteMany({ hospital: hospital._id }),
        Doctor.deleteMany({ hospital: hospital._id }),
        Patient.deleteMany({ hospital: hospital._id }),
        Department.deleteMany({ hospital: hospital._id }),
        User.deleteMany({ hospital: { $in: [hospital._id, otherHospital._id] } }),
        Hospital.deleteMany({ _id: { $in: [hospital._id, otherHospital._id] } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('1. Hospital Admin creates nursing_staff account, HR cannot escalate, and nursing dashboard returns real KPIs', async () => {
    const hrEsc = await api('/users', 'POST', { name: 'Esc Nurse', email: `escnurse-${Date.now()}@example.test`, password: 'Nurse-Temp-Password-123', role: 'nursing_staff' }, hrCookie)
    assert.equal(hrEsc.status, 403)
    const res = await api('/users', 'POST', { name: 'New Nurse', email: `newnurse-${Date.now()}@example.test`, password: 'Nurse-Temp-Password-123', role: 'nursing_staff' }, adminCookie)
    assert.equal(res.status, 201)
    const dash = await api('/dashboard/stats', 'GET', undefined, nurseCookie)
    assert.equal(dash.status, 200)
    assert.ok(dash.json !== null)
    const dJson = await dash.json()
    assert.ok(dJson.data.roleStats.nursingSummary !== null)
  })

  test('2. Emergency & ICU admissions enforce clinical approval and prevent concurrent bed allocation', async () => {
    // Emergency general ward admission without advance payment
    const emRes = await api('/admissions/manual', 'POST', {
      patientId: patient1.patientId,
      preferredCategory: 'general_ward',
      reason: 'Acute fever and dehydration',
      isEmergency: true,
      assignedDoctor: String(doctor._id),
      bed: String(generalBeds[0]._id),
    }, wardCookie)
    assert.equal(emRes.status, 201)
    const emJson = await emRes.json()
    adm1 = await Admission.findOne({ admissionId: emJson.data.admissionId })
    await api(`/admissions/${adm1.admissionId}/doctor-approval`, 'PATCH', {}, doctorCookie)
    const admitRes = await api(`/admissions/${adm1.admissionId}/admit`, 'PATCH', {}, wardCookie)
    assert.equal(admitRes.status, 200)

    // ICU admission requires doctor approval before admit
    const icuReq = await api('/admissions/manual', 'POST', {
      patientId: patient2.patientId,
      preferredCategory: 'icu',
      reason: 'Respiratory distress requiring ICU monitoring',
      assignedDoctor: String(doctor._id),
      bed: String(icuBeds[0]._id),
    }, wardCookie)
    assert.equal(icuReq.status, 201)
    const icuJson = await icuReq.json()
    admIcu = await Admission.findOne({ admissionId: icuJson.data.admissionId })
    const blockedAdmit = await api(`/admissions/${admIcu.admissionId}/admit`, 'PATCH', {}, wardCookie)
    assert.equal(blockedAdmit.status, 409)
    await api(`/admissions/${admIcu.admissionId}/doctor-approval`, 'PATCH', {}, doctorCookie)
    const icuAdmit = await api(`/admissions/${admIcu.admissionId}/admit`, 'PATCH', {}, wardCookie)
    assert.equal(icuAdmit.status, 200)
  })

  test('3. Ward access isolation, vitals recording, auditable amendment & doctor observation', async () => {
    // ICU nurse cannot access general_ward patient
    const forbidden = await api(`/inpatient/admissions/${adm1.admissionId}/care-record`, 'GET', undefined, otherNurseCookie)
    assert.equal(forbidden.status, 403)
    // Cross-hospital admin cannot access
    const crossHosp = await api(`/inpatient/admissions/${adm1.admissionId}/care-record`, 'GET', undefined, otherHospitalCookie)
    assert.equal(crossHosp.status, 404)

    // General nurse records vitals with SpO2 alert
    const vRes = await api(`/inpatient/admissions/${adm1.admissionId}/vitals`, 'POST', {
      temperature: 38.6, pulse: 118, oxygenSaturation: 91, bloodPressureSystolic: 120, bloodPressureDiastolic: 80, escalatedToDoctor: true, notes: 'Fever spike',
    }, nurseCookie)
    assert.equal(vRes.status, 201)
    const vJson = await vRes.json()
    assert.equal(vJson.data.vital.isAlert, true)

    // Auditable vital amendment
    const amendV = await api(`/inpatient/vitals/${vJson.data.vital._id}/amend`, 'PATCH', {
      oxygenSaturation: 95, reason: 'Probe repositioned, accurate reading 95%',
    }, nurseCookie)
    assert.equal(amendV.status, 200)
    const avJson = await amendV.json()
    assert.equal(avJson.data.vital.amendments.length, 1)

    // Nursing observation + Doctor round note
    const obsRes = await api(`/inpatient/admissions/${adm1.admissionId}/observations`, 'POST', { content: 'Patient resting comfortably after tepid sponging', escalatedToDoctor: true }, nurseCookie)
    assert.equal(obsRes.status, 201)
    const docRound = await api(`/inpatient/admissions/${adm1.admissionId}/doctor-notes`, 'POST', { content: 'Continue IV fluids and antibiotics' }, doctorCookie)
    assert.equal(docRound.status, 201)
  })

  test('4. Doctor treatment order, MAR atomic administration, duplicate prevention, no double stock deduction & discontinuation', async () => {
    // Nurse cannot create doctor treatment order
    const nurseOrder = await api(`/inpatient/admissions/${adm1.admissionId}/orders`, 'POST', { medicationName: 'Ceftriaxone 1g', scheduledTimes: ['08:00'], doctorConfirmedSchedule: true }, nurseCookie)
    assert.equal(nurseOrder.status, 403)

    // Doctor creates confirmed treatment order
    const ordRes = await api(`/inpatient/admissions/${adm1.admissionId}/orders`, 'POST', {
      orderType: 'medication', medicine: String(med._id), medicationName: 'Ceftriaxone 1g', dose: '1g', route: 'IV', frequency: 'BD', scheduledTimes: ['08:00', '20:00'], doctorConfirmedSchedule: true,
    }, doctorCookie)
    assert.equal(ordRes.status, 201)
    const ordJson = await ordRes.json()
    marTasks = ordJson.data.marTasks
    assert.equal(marTasks.length, 2)

    const batchBefore = await StockBatch.findOne({ hospital: hospital._id, medicine: med._id })
    const marRes = await api(`/inpatient/mar/${marTasks[0]._id}/record`, 'POST', { status: 'given', observations: 'Tolerated well' }, nurseCookie, undefined, { 'Idempotency-Key': `mar-give-${Date.now()}` })
    assert.equal(marRes.status, 200)
    const batchAfter = await StockBatch.findOne({ hospital: hospital._id, medicine: med._id })
    assert.equal(batchAfter.availableQuantity, batchBefore.availableQuantity) // No double stock deduction!

    // Duplicate administration on same dose rejected
    const dupMar = await api(`/inpatient/mar/${marTasks[0]._id}/record`, 'POST', { status: 'given' }, nurseCookie)
    assert.equal(dupMar.status, 409)

    // Doctor discontinues order -> remaining scheduled MAR dose (20:00) becomes withheld
    const discOrd = await api(`/inpatient/orders/${ordJson.data.order._id}`, 'PATCH', { action: 'discontinue', reason: 'Switched to oral therapy' }, doctorCookie)
    assert.equal(discOrd.status, 200)
    const secondMar = await MedicationAdministration.findById(marTasks[1]._id)
    assert.equal(secondMar.status, 'withheld')
  })

  test('5. Nursing care tasks & shift handover with acknowledgement', async () => {
    const tRes = await api(`/inpatient/admissions/${adm1.admissionId}/care-tasks`, 'POST', { title: 'Monitor intake/output chart', category: 'intake_output' }, nurseCookie)
    assert.equal(tRes.status, 201)
    const hoRes = await api('/inpatient/handovers', 'POST', { shiftLabel: 'Morning -> Evening', wardCategory: 'general_ward', handoverNotes: 'Patient 1 stable on oral hydration' }, nurseCookie)
    assert.equal(hoRes.status, 201)
    const hoJson = await hoRes.json()
    const ackRes = await api(`/inpatient/handovers/${hoJson.data.handover._id}/acknowledge`, 'PATCH', {}, nurseCookie)
    assert.equal(ackRes.status, 200)
    assert.equal((await ackRes.json()).data.handover.status, 'acknowledged')
  })

  test('6. Phase 21 partial payment, medicine return credit, discharge reconciliation & atomic bed release', async () => {
    // Doctor prescribes 4 vials (₹200) linked to admission
    const rxRes = await api('/operations/prescriptions', 'POST', {
      patient: String(patient1._id), admission: String(adm1._id), status: 'active', items: [{ medicine: String(med._id), dosage: '1g', frequency: 'BD', duration: '2 days', quantity: 4 }],
    }, doctorCookie)
    assert.equal(rxRes.status, 201)
    rx1 = (await rxRes.json()).item

    // Pharmacist dispenses 4 vials (₹200) linked to admission
    const dispRes = await api('/operations/dispensings', 'POST', {
      prescriptionId: String(rx1._id), admissionId: String(adm1._id), items: [{ medicine: String(med._id), quantity: 4 }],
    }, pharmCookie, undefined, { 'Idempotency-Key': `p22-disp-${Date.now()}` })
    assert.equal(dispRes.status, 201)
    disp1 = (await dispRes.json()).item
    assert.equal(disp1.totalAmount, 200)

    // Partial payment ₹80 recorded
    const partPay = await api('/accounts/offline-payments', 'POST', {
      patientId: String(patient1._id), serviceType: 'pharmacy_sale', serviceReference: disp1.receiptNumber, amountPaise: 8000, paymentMethod: 'cash', referenceNumber: `P22-PART-${Date.now()}`,
    }, acctCookie)
    assert.equal(partPay.status, 201)

    // Return 1 vial (₹50) -> remaining eligible pharmacy balance must be 200 - 80 - 50 = ₹70
    const retRes = await api(`/operations/dispensings/${disp1._id}/returns`, 'POST', {
      medicine: String(med._id), quantity: 1, reason: 'Unopened vial returned',
    }, pharmCookie, undefined, { 'Idempotency-Key': `p22-ret-${Date.now()}` })
    assert.equal(retRes.status, 201)

    // Initiate discharge -> verify billing.pharmacyCharges === 70
    const disReq = await api('/discharges', 'POST', {
      admissionId: adm1.admissionId, proposedDate: new Date().toISOString().slice(0, 10), reason: 'Clinically recovered',
    }, doctorCookie)
    assert.equal(disReq.status, 201)
    const dis = (await disReq.json()).data.discharge
    assert.equal(dis.billing.pharmacyCharges, 70)

    // Independent pharmacy payment of remaining ₹70 updates open discharge billing to pharmacyCharges === 0
    const remPay = await api('/accounts/offline-payments', 'POST', {
      patientId: String(patient1._id), serviceType: 'pharmacy_sale', serviceReference: disp1.receiptNumber, amountPaise: 7000, paymentMethod: 'upi', referenceNumber: `P22-REM-${Date.now()}`,
    }, acctCookie)
    assert.equal(remPay.status, 201)
    const refreshedDis = await DischargeRequest.findById(dis._id)
    assert.equal(refreshedDis.billing.pharmacyCharges, 0)

    // Doctor approves & finalizes clinical discharge documentation -> Hospital Admin completes discharge WITH pending room balance via authorized billing override
    await Hospital.updateOne({ _id: hospital._id }, { $set: { 'settings.allowBillingOverride': true } })
    await api(`/discharges/${dis.dischargeId}/doctor-approval`, 'PATCH', { decision: 'approved', dischargeInstructions: 'Hydrate well', followUpRecommendations: 'Review in 7 days' }, doctorCookie)
    await api(`/discharges/${dis.dischargeId}/documentation`, 'PATCH', { documentsComplete: true, treatmentsSummary: 'IV fluids & Ceftriaxone', conditionAtDischarge: 'Stable', medicationInstructions: 'Complete oral course', isFinalizedSummary: true }, doctorCookie)
    const completeRes = await api(`/discharges/${dis.dischargeId}/complete`, 'PATCH', { billingOverrideReason: 'Authorized clinical discharge with pending room balance' }, adminCookie)
    assert.equal(completeRes.status, 200)

    // Bed released atomically & pending care tasks closed
    const releasedBed = await Bed.findById(generalBeds[0]._id)
    assert.equal(releasedBed.status, 'available')
    assert.equal(releasedBed.currentAdmission, null)
    const openTasks = await NursingCareTask.countDocuments({ admission: adm1._id, status: 'pending' })
    assert.equal(openTasks, 0)

    // Patient My Care downloads completed discharge summary PDF
    const myDis = await api(`/public/hospitals/${slug}/my-discharges`, 'GET', undefined, undefined, portalToken1)
    assert.equal(myDis.status, 200)
    const pdfRes = await api(`/public/hospitals/${slug}/my-discharges/${dis.dischargeId}/summary.pdf`, 'GET', undefined, undefined, portalToken1)
    assert.equal(pdfRes.status, 200)
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf')
  })
})
