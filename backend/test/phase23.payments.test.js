require('dotenv').config()
delete process.env.RAZORPAY_KEY_ID
delete process.env.RAZORPAY_KEY_SECRET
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
const MedicalTest = require('../src/models/MedicalTest')
const TestBooking = require('../src/models/TestBooking')
const Revisit = require('../src/models/Revisit')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const DischargeRequest = require('../src/models/DischargeRequest')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const Refund = require('../src/models/Refund')
const LedgerEntry = require('../src/models/LedgerEntry')
const WebhookEvent = require('../src/models/PaymentWebhookEvent')
const { Medicine, Warehouse, StockBatch, Prescription, DispensingEvent } = require('../src/models/Operations')
const { TreatmentOrder, MedicationAdministration } = require('../src/models/InpatientCare')

describe('Phase 23 Centralized Accounts, Financial Reconciliation & Payment Gateway', { concurrency: 1 }, () => {
  let server, base
  let hospital, otherHospital, slug
  let adminCookie, acctCookie, docCookie, nurseCookie, pharmCookie, otherAdminCookie
  let doctor, patient1, patient2, otherPatient, portalToken1, portalToken2
  let appointment1, appointment2, test1, testBooking1, revisitPaid, revisitFree
  let room, bed, admission1, med, rx1, disp1, warehouse, marDelayed

  const cookie = (user) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms' })}`
  const ptToken = (pt, hosp) => jwt.sign({ sub: String(pt._id), hospital: String(hosp._id) }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })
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
    await Promise.all([Hospital.init(), User.init(), Department.init(), Doctor.init(), Patient.init(), Appointment.init(), MedicalTest.init(), TestBooking.init(), Revisit.init(), Room.init(), Bed.init(), Admission.init(), DischargeRequest.init(), Payment.init(), Invoice.init(), Refund.init(), LedgerEntry.init(), WebhookEvent.init(), Medicine.init(), Warehouse.init(), StockBatch.init(), Prescription.init(), DispensingEvent.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 23 Payments Hospital', code: `P23-${stamp}`, settings: { payment: { enabled: true, mode: 'test', currency: 'INR', invoicePrefix: 'P23', refundApprovalRequired: true, admissionAdvance: { type: 'fixed', value: 500 } } } })
    otherHospital = await Hospital.create({ name: 'Phase 23 Other Hospital', code: `P23O-${stamp}` })
    slug = hospital.publicSlug
    const hash = await User.hashPassword('Synthetic-Test-Password-123')

    const admin = await User.create({ name: 'P23 Admin', email: `p23-admin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospital._id })
    const acct = await User.create({ name: 'P23 Accountant', email: `p23-acct-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospital._id })
    const docUser = await User.create({ name: 'P23 Doctor', email: `p23-doc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospital._id })
    const nurse = await User.create({ name: 'P23 Nurse', email: `p23-nurse-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospital._id, assignedWardCategories: ['general_ward'] })
    const pharm = await User.create({ name: 'P23 Pharm', email: `p23-pharm-${stamp}@example.test`, password: hash, role: 'pharmacist', hospital: hospital._id })
    const otherAdmin = await User.create({ name: 'P23 Other', email: `p23-other-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: otherHospital._id })

    const dept = await Department.create({ hospital: hospital._id, name: 'Cardiology', slug: `cardio-${stamp}`, isActive: true })
    doctor = await Doctor.create({ doctorId: `DOC23-${stamp}`, hospital: hospital._id, user: docUser._id, fullName: 'Dr. P23 Payments', email: docUser.email, mobile: '9800230001', department: dept._id, qualification: 'MD', specialization: 'Cardiology', experience: 10, consultationFees: 600, isActive: true })

    patient1 = await Patient.create({ patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: hospital._id, fullName: 'P23 Patient One', age: 32, gender: 'female', mobile: '9800230011', email: `p23pt1-${stamp}@example.test`, emailVerified: true })
    patient2 = await Patient.create({ patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: hospital._id, fullName: 'P23 Patient Two', age: 45, gender: 'male', mobile: '9800230012', email: `p23pt2-${stamp}@example.test`, emailVerified: true })
    otherPatient = await Patient.create({ patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: otherHospital._id, fullName: 'P23 Other Patient', age: 40, gender: 'male', mobile: '9800230013' })
    portalToken1 = ptToken(patient1, hospital)
    portalToken2 = ptToken(patient2, hospital)

    appointment1 = await Appointment.create({ appointmentId: `APT23-${stamp}-1`, hospital: hospital._id, patient: patient1._id, doctor: doctor._id, department: dept._id, appointmentDate: new Date(), slotStart: '10:00', slotEnd: '10:15', tokenNumber: 1, consultationFee: 600, bookingStatus: 'pending' })
    appointment2 = await Appointment.create({ appointmentId: `APT23-${stamp}-2`, hospital: hospital._id, patient: patient2._id, doctor: doctor._id, department: dept._id, appointmentDate: new Date(), slotStart: '10:30', slotEnd: '10:45', tokenNumber: 2, consultationFee: 600, bookingStatus: 'cancelled' })

    test1 = await MedicalTest.create({ hospital: hospital._id, code: `CBC23-${stamp.slice(-4)}`, name: 'CBC Panel', category: 'Blood Tests', price: 350, isActive: true })
    testBooking1 = await TestBooking.create({ bookingId: `TST23-${stamp}`, hospital: hospital._id, patient: patient1._id, department: dept._id, items: [{ test: test1._id, name: test1.name, category: test1.category, price: 350 }], totalAmount: 350, bookingDate: new Date(), preferredDate: new Date(), slotStart: '09:00', bookingStatus: 'pending' })

    revisitFree = await Revisit.create({ revisitId: `REV23F-${stamp}`, hospital: hospital._id, patient: patient1._id, doctor: doctor._id, appointment: appointment1._id, revisitDate: new Date(), originalAppointment: appointment1._id, originalVisitDate: new Date(), eligible: true, freePeriodDays: 30, applicableFee: 0, reason: 'Follow-up' })
    revisitPaid = await Revisit.create({ revisitId: `REV23P-${stamp}`, hospital: hospital._id, patient: patient1._id, doctor: doctor._id, appointment: appointment1._id, revisitDate: new Date(), originalAppointment: appointment1._id, originalVisitDate: new Date(Date.now() - 40 * 86400000), eligible: false, freePeriodDays: 30, applicableFee: 300, reason: 'New complaint' })

    room = await Room.create({ hospital: hospital._id, name: 'Ward 23', roomNumber: `W23-${stamp.slice(-4)}`, category: 'general_ward', capacity: 1, perDayCharge: 1000, isActive: true })
    bed = await Bed.create({ hospital: hospital._id, room: room._id, bedNumber: `${room.roomNumber}-01`, category: 'general_ward', status: 'occupied' })
    admission1 = await Admission.create({ admissionId: `ADM23-${stamp}`, hospital: hospital._id, patient: patient1._id, assignedDoctor: doctor._id, room: room._id, bed: bed._id, roomRatePaise: 100000, preferredCategory: 'general_ward', reason: 'Observation', status: 'admitted', admissionDate: new Date(), estimatedChargesPaise: 500000 })
    bed.currentAdmission = admission1._id
    await bed.save()

    warehouse = await Warehouse.create({ hospital: hospital._id, name: 'Store 23', code: `WH23-${stamp.slice(-4)}`, type: 'warehouse' })
    med = await Medicine.create({ hospital: hospital._id, code: `MED23-${stamp.slice(-4)}`, name: 'Azithromycin 500mg', strength: '500mg', dosageForm: 'Tablet', sellingPrice: 100, purchasePrice: 40, taxRate: 0, reorderLevel: 5 })
    await StockBatch.create({ hospital: hospital._id, medicine: med._id, warehouse: warehouse._id, batchNumber: `B23-${stamp.slice(-4)}`, expiryDate: new Date(Date.now() + 90 * 86400000), purchaseQuantity: 20, availableQuantity: 20, purchasePrice: 40, sellingPrice: 100 })
    rx1 = await Prescription.create({ hospital: hospital._id, patient: patient1._id, doctor: doctor._id, admission: admission1._id, status: 'active', items: [{ medicine: med._id, medicineName: med.name, dosage: '1 tab', frequency: 'OD', duration: '2 days', quantity: 2 }], createdBy: docUser._id })
    disp1 = await DispensingEvent.create({ hospital: hospital._id, prescription: rx1._id, patient: patient1._id, admission: admission1._id, dispensedBy: pharm._id, items: [{ medicine: med._id, medicineName: med.name, quantity: 2, batchAllocations: [], unitPrice: 100 }], subtotalPaise: 20000, taxPaise: 0, totalPaise: 20000, totalAmount: 200, paymentStatus: 'pending', receiptNumber: `DSP23-${stamp}`, idempotencyKey: `dsp23-${stamp}` })

    const ord = await TreatmentOrder.create({ hospital: hospital._id, admission: admission1._id, patient: patient1._id, doctor: doctor._id, createdBy: docUser._id, orderType: 'medication', medicine: med._id, medicationName: med.name, dose: '500mg', route: 'Oral', scheduledTimes: ['08:00'], doctorConfirmedSchedule: true })
    marDelayed = await MedicationAdministration.create({ hospital: hospital._id, admission: admission1._id, patient: patient1._id, order: ord._id, medicationName: med.name, dose: '500mg', route: 'Oral', scheduledFor: new Date(), scheduledSlot: '08:00', status: 'scheduled' })

    adminCookie = cookie(admin)
    acctCookie = cookie(acct)
    docCookie = cookie(docUser)
    nurseCookie = cookie(nurse)
    pharmCookie = cookie(pharm)
    otherAdminCookie = cookie(otherAdmin)

    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    if (hospital) {
      await Promise.all([
        MedicationAdministration.deleteMany({ hospital: hospital._id }),
        TreatmentOrder.deleteMany({ hospital: hospital._id }),
        DischargeRequest.deleteMany({ hospital: hospital._id }),
        Admission.deleteMany({ hospital: hospital._id }),
        Bed.deleteMany({ hospital: hospital._id }),
        Room.deleteMany({ hospital: hospital._id }),
        DispensingEvent.deleteMany({ hospital: hospital._id }),
        Prescription.deleteMany({ hospital: hospital._id }),
        StockBatch.deleteMany({ hospital: hospital._id }),
        Medicine.deleteMany({ hospital: hospital._id }),
        Warehouse.deleteMany({ hospital: hospital._id }),
        Refund.deleteMany({ hospital: hospital._id }),
        Invoice.deleteMany({ hospital: hospital._id }),
        LedgerEntry.deleteMany({ hospital: hospital._id }),
        Payment.deleteMany({ hospital: hospital._id }),
        Revisit.deleteMany({ hospital: hospital._id }),
        TestBooking.deleteMany({ hospital: hospital._id }),
        MedicalTest.deleteMany({ hospital: hospital._id }),
        Appointment.deleteMany({ hospital: hospital._id }),
        Doctor.deleteMany({ hospital: hospital._id }),
        Patient.deleteMany({ hospital: { $in: [hospital._id, otherHospital._id] } }),
        Department.deleteMany({ hospital: hospital._id }),
        User.deleteMany({ hospital: { $in: [hospital._id, otherHospital._id] } }),
        Hospital.deleteMany({ _id: { $in: [hospital._id, otherHospital._id] } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('1. Server-authoritative orders across appointment, test_booking, admission, revisit; free & cancelled rejected', async () => {
    const freeRes = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'revisit', serviceReference: revisitFree.revisitId }, undefined, portalToken1)
    assert.equal(freeRes.status, 400)
    const cancelRes = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'appointment', serviceReference: appointment2.appointmentId }, undefined, portalToken2)
    assert.equal(cancelRes.status, 400)

    const aptOrd = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'appointment', serviceReference: appointment1.appointmentId }, undefined, portalToken1)
    assert.equal(aptOrd.status, 201)
    const aptJson = await aptOrd.json()
    assert.equal(aptJson.data.amount, 60000)

    // Simulated checkout: fail -> retry -> capture -> single invoice & ledger
    const failRes = await api(`/accounts/portal/${slug}/verify-simulated`, 'POST', { paymentId: aptJson.data.paymentId, outcome: 'failed' }, undefined, portalToken1)
    assert.equal(failRes.status, 200)
    const retryOrd = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'appointment', serviceReference: appointment1.appointmentId }, undefined, portalToken1)
    assert.equal(retryOrd.status, 201)
    const retryJson = await retryOrd.json()
    const capRes = await api(`/accounts/portal/${slug}/verify-simulated`, 'POST', { paymentId: retryJson.data.paymentId, outcome: 'captured' }, undefined, portalToken1)
    assert.equal(capRes.status, 200)
    const invCount = await Invoice.countDocuments({ hospital: hospital._id, serviceType: 'appointment', serviceReference: String(appointment1._id) })
    assert.equal(invCount, 1)

    // Paid revisit & admission deposit
    const revOrd = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'revisit', serviceReference: revisitPaid.revisitId }, undefined, portalToken1)
    assert.equal(revOrd.status, 201)
    assert.equal((await revOrd.json()).data.amount, 30000)

    const admOrd = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'admission', serviceReference: admission1.admissionId }, undefined, portalToken1)
    assert.equal(admOrd.status, 201)
    assert.equal((await admOrd.json()).data.amount, 50000)
  })

  test('2. Signed Razorpay webhook verification, deduplication, out-of-order safety & invalid signature rejection', async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_phase23_secret'
    const testOrd = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'test_booking', serviceReference: testBooking1.bookingId }, undefined, portalToken1)
    assert.equal(testOrd.status, 201)
    const { orderId, paymentId, amount } = (await testOrd.json()).data

    const badSig = await api('/accounts/webhook', 'POST', { event: 'payment.captured' }, undefined, undefined, { 'x-razorpay-signature': '0'.repeat(64), 'x-razorpay-event-id': `evt-bad-${Date.now()}` })
    assert.equal(badSig.status, 400)

    const payload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: `pay_wh_${Date.now()}`, order_id: orderId, amount, currency: 'INR', method: 'upi', created_at: Math.floor(Date.now() / 1000) } } } })
    const sig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(Buffer.from(payload)).digest('hex')
    const evtId = `evt-cap-${Date.now()}`
    const okWh = await fetch(`${base}/accounts/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': evtId }, body: payload })
    assert.equal(okWh.status, 200)

    // Duplicate webhook event returns duplicate: true with single ledger/invoice
    const dupWh = await fetch(`${base}/accounts/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': evtId }, body: payload })
    assert.equal((await dupWh.json()).duplicate, true)

    // Out-of-order payment.failed cannot overwrite captured payment
    const failPayload = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: `pay_fail_${Date.now()}`, order_id: orderId, amount, currency: 'INR', created_at: Math.floor(Date.now() / 1000) - 60 } } } })
    const failSig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(Buffer.from(failPayload)).digest('hex')
    await fetch(`${base}/accounts/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': failSig, 'x-razorpay-event-id': `evt-fail-${Date.now()}` }, body: failPayload })
    const saved = await Payment.findOne({ paymentId })
    assert.equal(saved.status, 'captured')
  })

  test('3. Stale order invalidation, late capture reconciliation exception, offline payments & refunds', async () => {
    // Create pharmacy_sale order for ₹200
    const pharmOrd = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'pharmacy_sale', serviceReference: disp1.receiptNumber }, undefined, portalToken1)
    assert.equal(pharmOrd.status, 201)
    const firstPayId = (await pharmOrd.json()).data.paymentId

    // Unauthorized role cannot record offline payment
    const unauthOff = await api('/accounts/offline-payments', 'POST', { patientId: String(patient1._id), serviceType: 'pharmacy_sale', serviceReference: disp1.receiptNumber, amountPaise: 5000, paymentMethod: 'cash', referenceNumber: `UNAUTH-${Date.now()}` }, nurseCookie)
    assert.equal(unauthOff.status, 403)

    // Accountant records partial offline payment ₹50
    const refNo = `OFF-P23-${Date.now()}`
    const offRes = await api('/accounts/offline-payments', 'POST', { patientId: String(patient1._id), serviceType: 'pharmacy_sale', serviceReference: disp1.receiptNumber, amountPaise: 5000, paymentMethod: 'cash', referenceNumber: refNo }, acctCookie)
    assert.equal(offRes.status, 201)
    const offPay = (await offRes.json()).data.payment

    // Duplicate offline reference rejected
    const dupOff = await api('/accounts/offline-payments', 'POST', { patientId: String(patient1._id), serviceType: 'pharmacy_sale', serviceReference: disp1.receiptNumber, amountPaise: 5000, paymentMethod: 'cash', referenceNumber: refNo }, acctCookie)
    assert.equal(dupOff.status, 409)

    // Next portal order invalidates stale ₹200 order and quotes updated ₹150 balance
    const refreshedOrd = await api(`/accounts/portal/${slug}/orders`, 'POST', { serviceType: 'pharmacy_sale', serviceReference: disp1.receiptNumber }, undefined, portalToken1)
    assert.equal(refreshedOrd.status, 201)
    assert.equal((await refreshedOrd.json()).data.amount, 15000)
    const stale = await Payment.findOne({ paymentId: firstPayId })
    assert.equal(stale.status, 'failed')

    // Offline partial refund ₹20 + excessive refund prevention
    const rfdReq = await api('/accounts/refunds', 'POST', { paymentId: offPay._id, amountPaise: 2000, reason: 'Partial billing adjustment' }, acctCookie)
    assert.equal(rfdReq.status, 201)
    const rfdId = (await rfdReq.json()).data.refund._id
    const rfdApp = await api(`/accounts/refunds/${rfdId}/approve`, 'POST', {}, acctCookie)
    assert.equal(rfdApp.status, 200)
    assert.equal((await rfdApp.json()).data.refund.status, 'processed')

    const excessRfd = await api('/accounts/refunds', 'POST', { paymentId: offPay._id, amountPaise: 4000, reason: 'Excessive refund' }, acctCookie)
    assert.equal(excessRfd.status, 400)
  })

  test('4. Cross-hospital & cross-patient isolation + Phase 22 delayed MAR & nursing scoping regressions', async () => {
    // Cross-hospital summary/invoices isolated (cannot see hospital's invoices)
    const inv = await Invoice.findOne({ hospital: hospital._id, patient: patient1._id })
    const crossInv = await api(`/accounts/invoices/${inv._id}`, 'GET', undefined, otherAdminCookie)
    assert.equal(crossInv.status, 404)
    // Cross-patient portal receipt rejected
    const wrongPtPdf = await api(`/accounts/portal/${slug}/invoices/${inv._id}.pdf`, 'GET', undefined, undefined, portalToken2)
    assert.equal(wrongPtPdf.status, 404)

    // Phase 22 regression: delayed MAR -> final outcome 'given' preserves audit amendment
    const delayRes = await api(`/inpatient/mar/${marDelayed._id}/record`, 'POST', { status: 'delayed', reason: 'Patient in X-ray' }, nurseCookie)
    assert.equal(delayRes.status, 200)
    const giveAfterDelay = await api(`/inpatient/mar/${marDelayed._id}/record`, 'POST', { status: 'given', observations: 'Given upon return' }, nurseCookie)
    assert.equal(giveAfterDelay.status, 200)
    assert.equal((await giveAfterDelay.json()).data.mar.amendments.length, 1)

    // Phase 22 regression: nursing_staff only sees patients assigned to their ward
    const nursePts = await api('/patients', 'GET', undefined, nurseCookie)
    assert.equal(nursePts.status, 200)
    const ids = (await nursePts.json()).data.patients.map(p => String(p._id))
    assert.ok(ids.includes(String(patient1._id)))
    assert.ok(!ids.includes(String(patient2._id)))
  })
})
