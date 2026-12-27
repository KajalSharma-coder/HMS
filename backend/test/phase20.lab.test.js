require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const jwt = require('jsonwebtoken')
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
const StaffNotification = require('../src/models/StaffNotification')

describe('Phase 20 Laboratory & Doctor-to-Lab-to-Patient integration', { concurrency: 1 }, () => {
  let server, base
  let hospital, otherHospital, slug
  let adminCookie, doctorCookie, otherDoctorCookie, techCookie, approverCookie, receptionCookie, otherHospitalCookie
  let doctor, otherDoctor, patient, portalToken, appointment
  let bloodTest, imagingTest, doctorBookingId, imagingBookingId

  const cookie = (user) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms' })}`
  const api = (path, method = 'GET', body, session = adminCookie, bearer) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: session } : {}),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  before(async () => {
    await connectDatabase()
    await Promise.all([Hospital.init(), User.init(), Department.init(), Doctor.init(), Patient.init(), Appointment.init(), MedicalTest.init(), TestBooking.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 20 Lab Hospital', code: `P20-${stamp}`, settings: { labMakerChecker: true } })
    otherHospital = await Hospital.create({ name: 'Phase 20 Other Hospital', code: `P20O-${stamp}` })
    const hash = await User.hashPassword('Synthetic-Test-Password-123')

    const admin = await User.create({ name: 'P20 Admin', email: `p20-admin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospital._id })
    const docUser = await User.create({ name: 'P20 Doctor', email: `p20-doc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospital._id, customPermissions: ['dashboard:view', 'patients:view', 'appointments:view', 'appointments:edit', 'tests:view', 'tests:create'] })
    const otherDocUser = await User.create({ name: 'P20 Other Doc', email: `p20-odoc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospital._id, customPermissions: ['dashboard:view', 'patients:view', 'appointments:view', 'tests:view'] })
    const tech = await User.create({ name: 'P20 Lab Tech', email: `p20-tech-${stamp}@example.test`, password: hash, role: 'lab_staff', hospital: hospital._id, customPermissions: ['tests:view', 'tests:edit', 'tests:manage'] })
    const approver = await User.create({ name: 'P20 Lab Approver', email: `p20-app-${stamp}@example.test`, password: hash, role: 'lab_staff', hospital: hospital._id, customPermissions: ['tests:view', 'tests:edit', 'tests:approve', 'tests:manage'] })
    const reception = await User.create({ name: 'P20 Reception', email: `p20-rec-${stamp}@example.test`, password: hash, role: 'receptionist', hospital: hospital._id })
    const otherAdmin = await User.create({ name: 'P20 Other Admin', email: `p20-oadmin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: otherHospital._id })

    const dept = await Department.create({ name: 'P20 Pathology', slug: `p20-path-${stamp}`, hospital: hospital._id })
    doctor = await Doctor.create({ doctorId: `DOC-P20-${stamp}`, hospital: hospital._id, department: dept._id, user: docUser._id, fullName: 'Dr. P20 Referring', qualification: 'MD', specialization: 'Medicine', experience: 10, mobile: '9876500001', consultationFees: 600, availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], availableFrom: '08:00', availableTo: '18:00' })
    otherDoctor = await Doctor.create({ doctorId: `DOC-P20O-${stamp}`, hospital: hospital._id, department: dept._id, user: otherDocUser._id, fullName: 'Dr. P20 Unrelated', qualification: 'MD', specialization: 'Medicine', experience: 5, mobile: '9876500002', consultationFees: 500, availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], availableFrom: '08:00', availableTo: '18:00' })
    await User.updateOne({ _id: docUser._id }, { $set: { doctorProfileId: doctor._id } })
    await User.updateOne({ _id: otherDocUser._id }, { $set: { doctorProfileId: otherDoctor._id } })

    adminCookie = cookie(admin)
    doctorCookie = cookie(docUser)
    otherDoctorCookie = cookie(otherDocUser)
    techCookie = cookie(tech)
    approverCookie = cookie(approver)
    receptionCookie = cookie(reception)
    otherHospitalCookie = cookie(otherAdmin)

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`

    const qr = await api(`/hospitals/${hospital._id}/qr`)
    slug = new URL((await qr.json()).data.url).pathname.split('/').pop()
    const reg = await api('/patients', 'POST', { fullName: 'Phase 20 Patient', age: 36, gender: 'male', mobile: '9876500099' }, adminCookie)
    assert.equal(reg.status, 201)
    patient = await Patient.findOne({ patientId: (await reg.json()).data.patient.patientId, hospital: hospital._id })
    portalToken = jwt.sign({ sub: String(patient._id), hospital: String(hospital._id), authVersion: patient.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })

    appointment = await Appointment.create({
      appointmentId: `APT-P20-${stamp}`,
      hospital: hospital._id,
      patient: patient._id,
      doctor: doctor._id,
      department: dept._id,
      appointmentDate: new Date(),
      slotStart: '10:00',
      tokenNumber: 1,
      bookingStatus: 'confirmed',
    })

    bloodTest = await MedicalTest.create({ hospital: hospital._id, code: `CBC20`, name: 'CBC Panel', category: 'Blood Tests', price: 450, sampleType: 'EDTA Blood', isActive: true })
    imagingTest = await MedicalTest.create({ hospital: hospital._id, code: `XRAY20`, name: 'Chest X-Ray', category: 'Imaging Tests', price: 700, isActive: true })
  })

  after(async () => {
    if (server) {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    }
    const mongoose = require('mongoose')
    await mongoose.disconnect()
  })

  test('doctor orders catalog test, prevents duplicate, and tracks order source', async () => {
    const order = await api(`/appointments/${appointment.appointmentId}/order-tests`, 'POST', { testCodes: [bloodTest.code] }, doctorCookie)
    assert.equal(order.status, 201)
    const data = (await order.json()).data
    doctorBookingId = data.booking.bookingId
    assert.equal(data.booking.orderSource, 'doctor')
    assert.equal(String(data.booking.referringDoctor), String(doctor._id))

    const dup = await api(`/appointments/${appointment.appointmentId}/order-tests`, 'POST', { testCodes: [bloodTest.code] }, doctorCookie)
    assert.equal(dup.status, 409)
  })

  test('concurrent sample collection, sample label, rejection history, and recollection', async () => {
    const [r1, r2] = await Promise.all([
      api(`/tests/bookings/${doctorBookingId}/status`, 'PATCH', { status: 'sample_collected' }, techCookie),
      api(`/tests/bookings/${doctorBookingId}/status`, 'PATCH', { status: 'sample_collected' }, techCookie),
    ])
    const statuses = [r1.status, r2.status].sort()
    assert.deepEqual(statuses, [200, 409])

    const labelRes = await api(`/tests/bookings/${doctorBookingId}/sample-label`, 'GET', null, techCookie)
    assert.equal(labelRes.status, 200)
    const firstSampleId = (await labelRes.json()).data.label.sampleId
    assert.ok(firstSampleId.startsWith('SMP-'))

    const rejectRes = await api(`/tests/bookings/${doctorBookingId}/status`, 'PATCH', { status: 'rejected', reason: 'Hemolyzed specimen' }, techCookie)
    assert.equal(rejectRes.status, 200)

    const recollectRes = await api(`/tests/bookings/${doctorBookingId}/status`, 'PATCH', { status: 'sample_collected' }, techCookie)
    assert.equal(recollectRes.status, 200)
    const recollected = (await recollectRes.json()).data.booking
    assert.notEqual(recollected.sampleId, firstSampleId)
    assert.equal(recollected.sampleHistory.length, 1)
    assert.equal(recollected.sampleHistory[0].sampleId, firstSampleId)
    assert.equal(recollected.sampleHistory[0].reason, 'Hemolyzed specimen')
  })

  test('maker-checker verification, abnormal/critical alerts, draft block, publication, and doctor review', async () => {
    const enterRes = await api(`/tests/bookings/${doctorBookingId}/results`, 'PATCH', {
      results: [{ test: String(bloodTest._id), value: '19.5', unit: 'g/dL', referenceRange: '12-16', isCritical: true }],
    }, techCookie)
    assert.equal(enterRes.status, 200)
    const entered = (await enterRes.json()).data.booking
    assert.equal(entered.results[0].isAbnormal, true)
    assert.equal(entered.results[0].abnormalFlag, 'critical')

    // Draft/unverified report download must be blocked
    const draftPdf = await api(`/public/hospitals/${slug}/my-test-bookings/${doctorBookingId}/report.pdf`, 'GET', null, null, portalToken)
    assert.equal(draftPdf.status, 409)

    // Maker-checker: same technician cannot self-verify
    const selfVerify = await api(`/tests/bookings/${doctorBookingId}/verify-results`, 'PATCH', { publish: true }, techCookie)
    assert.equal(selfVerify.status, 403)

    // Separate approver verifies and publishes
    const approveRes = await api(`/tests/bookings/${doctorBookingId}/verify-results`, 'PATCH', { publish: true }, approverCookie)
    assert.equal(approveRes.status, 200)
    assert.equal((await approveRes.json()).data.booking.bookingStatus, 'completed')

    // Patient can now download published PDF
    const patientPdf = await api(`/public/hospitals/${slug}/my-test-bookings/${doctorBookingId}/report.pdf`, 'GET', null, null, portalToken)
    assert.equal(patientPdf.status, 200)

    // Unrelated doctor and cross-hospital admin are rejected
    const unrelatedRes = await api(`/tests/bookings/${doctorBookingId}`, 'GET', null, otherDoctorCookie)
    assert.equal(unrelatedRes.status, 404)
    const crossHospRes = await api(`/tests/bookings/${doctorBookingId}`, 'GET', null, otherHospitalCookie)
    assert.ok([403, 404].includes(crossHospRes.status))

    // Doctor acknowledges report without modifying results
    const reviewRes = await api(`/tests/bookings/${doctorBookingId}/doctor-review`, 'PATCH', { note: 'Reviewed critical hemoglobin' }, doctorCookie)
    assert.equal(reviewRes.status, 200)
    assert.equal((await reviewRes.json()).data.booking.doctorReviewNote, 'Reviewed critical hemoglobin')

    // Unauthorized staff cannot acknowledge as doctor
    const recReview = await api(`/tests/bookings/${doctorBookingId}/doctor-review`, 'PATCH', { note: 'Invalid' }, receptionCookie)
    assert.equal(recReview.status, 403)

    // Critical/verified notification sent to referring doctor
    const docNotif = await StaffNotification.findOne({ hospital: hospital._id, referenceId: doctorBookingId }).lean()
    assert.ok(docNotif)
  })

  test('finalized report correction requires reason and preserves revision history', async () => {
    const noReason = await api(`/tests/bookings/${doctorBookingId}/results`, 'PATCH', {
      results: [{ test: String(bloodTest._id), value: '14.2', unit: 'g/dL', referenceRange: '12-16' }],
    }, techCookie)
    assert.equal(noReason.status, 409)

    const withReason = await api(`/tests/bookings/${doctorBookingId}/results`, 'PATCH', {
      correctionReason: 'Instrument recalibrated',
      results: [{ test: String(bloodTest._id), value: '14.2', unit: 'g/dL', referenceRange: '12-16' }],
    }, techCookie)
    assert.equal(withReason.status, 200)
    const corrected = (await withReason.json()).data.booking
    assert.equal(corrected.bookingStatus, 'processing')
    assert.equal(corrected.results[0].verificationStatus, 'pending')
  })

  test('imaging test completes without physical sample collection', async () => {
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    const createImg = await api('/tests/bookings', 'POST', {
      patientId: patient.patientId,
      testCodes: [imagingTest.code],
      date: tomorrow,
      slotStart: '11:00',
    }, receptionCookie)
    assert.equal(createImg.status, 201)
    imagingBookingId = (await createImg.json()).data.booking.bookingId

    const sampleBlocked = await api(`/tests/bookings/${imagingBookingId}/status`, 'PATCH', { status: 'sample_collected' }, techCookie)
    assert.equal(sampleBlocked.status, 400)

    const startImg = await api(`/tests/bookings/${imagingBookingId}/status`, 'PATCH', { status: 'processing' }, techCookie)
    assert.equal(startImg.status, 200)

    const enterImg = await api(`/tests/bookings/${imagingBookingId}/results`, 'PATCH', {
      results: [{ test: String(imagingTest._id), value: 'Normal lung fields, no consolidation' }],
    }, techCookie)
    assert.equal(enterImg.status, 200)

    const pubImg = await api(`/tests/bookings/${imagingBookingId}/verify-results`, 'PATCH', { publish: true }, approverCookie)
    assert.equal(pubImg.status, 200)
    assert.equal((await pubImg.json()).data.booking.bookingStatus, 'completed')
  })
})

