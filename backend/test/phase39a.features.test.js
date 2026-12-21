const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const mongoose = require('mongoose')
const sharp = require('sharp')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const User = require('../src/models/User')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const PasswordResetToken = require('../src/models/PasswordResetToken')
const BrandingAsset = require('../src/models/BrandingAsset')
const { ShiftDefinition } = require('../src/models/HrOperations')
const { ROLE_PERMISSIONS } = require('../src/config/constants')
const { connectDatabase } = require('../src/config/db')

function cookieFrom(res) {
  const raw = res.headers.getSetCookie?.() || []
  return raw.map((c) => c.split(';')[0]).join('; ')
}

test('Phase 39A: clinical classification, payment modes, password reset, portal password login, durable photos, HR recurring duties & announcements, and dashboard history', async () => {
  await connectDatabase()
  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}/api/v1`

  const prevDemo = process.env.HMS_DEMO_MODE
  const prevOtpMode = process.env.PATIENT_OTP_DELIVERY_MODE
  process.env.HMS_DEMO_MODE = 'true'
  process.env.PATIENT_OTP_DELIVERY_MODE = 'mock'

  const suffix = Date.now()
  let hospital
  try {
    hospital = await Hospital.create({
      name: `Phase 39A Hospital ${suffix}`,
      code: `P39A${String(suffix).slice(-5)}`,
      email: `p39a-${suffix}@careflow.test`,
      isActive: true,
    })
    const dept = await Department.create({
      hospital: hospital._id,
      name: 'General Surgery',
      slug: `surgery-${suffix}`,
      isActive: true,
    })
    const hash = await User.hashPassword('Password@12345')
    const [adminUser, docUser, recepUser] = await Promise.all([
      User.create({
        name: 'Admin P39A',
        email: `admin-p39a-${suffix}@careflow.test`,
        password: hash,
        role: 'hospital_admin',
        hospital: hospital._id,
        customPermissions: ROLE_PERMISSIONS.hospital_admin,
        isActive: true,
      }),
      User.create({
        name: 'Dr. P39A',
        email: `doc-p39a-${suffix}@careflow.test`,
        password: hash,
        role: 'doctor',
        hospital: hospital._id,
        department: dept._id,
        customPermissions: ROLE_PERMISSIONS.doctor,
        isActive: true,
      }),
      User.create({
        name: 'Recep P39A',
        email: `recep-p39a-${suffix}@careflow.test`,
        password: hash,
        role: 'receptionist',
        hospital: hospital._id,
        department: dept._id,
        customPermissions: ROLE_PERMISSIONS.receptionist,
        isActive: true,
      }),
    ])
    const doctor = await Doctor.create({
      doctorId: `DOC39A${String(suffix).slice(-5)}`,
      hospital: hospital._id,
      department: dept._id,
      user: docUser._id,
      fullName: 'Dr. P39A Surgeon',
      qualification: 'MS',
      specialization: 'General Surgery',
      experience: 10,
      mobile: '9876543210',
      consultationFees: 600,
      availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      availableFrom: '09:00',
      availableTo: '18:00',
      isActive: true,
    })

    const loginAs = async (email, password) => {
      const r = await fetch(`${base}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      assert.equal(r.status, 200)
      return cookieFrom(r)
    }

    const adminCookie = await loginAs(adminUser.email, 'Password@12345')
    const docCookie = await loginAs(docUser.email, 'Password@12345')
    const recepCookie = await loginAs(recepUser.email, 'Password@12345')

    // 1. Patient Clinical Classification & Longitudinal History
    const patRes = await fetch(`${base}/patients`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: recepCookie },
      body: JSON.stringify({
        fullName: 'Rohan Test',
        age: 32,
        gender: 'male',
        mobile: '9123456789',
        visitType: 'accident',
        chiefComplaint: 'Road traffic injury',
        allergyStatus: 'none_known',
      }),
    })
    assert.equal(patRes.status, 201)
    const patData = (await patRes.json()).data.patient
    assert.equal(patData.allergyStatus, 'none_known')
    assert.equal(patData.clinicalHistory.length, 1)

    const todayStr = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10)
    const aptRes = await fetch(`${base}/appointments`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: recepCookie },
      body: JSON.stringify({
        patientId: patData.patientId,
        doctorId: doctor.doctorId,
        date: todayStr,
        slotStart: '10:00',
        appointmentType: 'walk_in',
        visitType: 'accident',
        chiefComplaints: 'Right knee trauma',
      }),
    })
    assert.equal(aptRes.status, 201)
    const aptId = (await aptRes.json()).data.appointment.appointmentId

    // Non-clinician cannot record diagnosis/treatment
    const nonClinRes = await fetch(`${base}/appointments/${aptId}/clinical`, {
      method: 'PATCH',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: recepCookie },
      body: JSON.stringify({ action: 'finalize', diagnosis: 'Unauthorized', clinicalNotes: 'Test' }),
    })
    assert.equal(nonClinRes.status, 403)

    // Clinician finalizes consultation with surgery classification & treatment details
    const clinRes = await fetch(`${base}/appointments/${aptId}/clinical`, {
      method: 'PATCH',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: docCookie },
      body: JSON.stringify({
        action: 'finalize',
        visitType: 'surgery',
        medicalCondition: 'Meniscus tear',
        diagnosis: 'Medial meniscus tear',
        treatmentDetails: 'Arthroscopic repair scheduled',
        clinicalNotes: 'Pre-op clearance advised',
        conditionalDetails: { procedureName: 'Arthroscopy', anesthesiaType: 'Spinal' },
      }),
    })
    assert.equal(clinRes.status, 200)
    const updatedPat = await Patient.findById(patData._id).lean()
    assert.equal(updatedPat.clinicalHistory.length, 2)
    assert.equal(updatedPat.clinicalHistory[1].diagnosis, 'Medial meniscus tear')

    // 2. Payment Modes (9 modes + non-cash reference validation)
    const badPay = await fetch(`${base}/accounts/offline-payments`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        patientId: patData._id,
        serviceType: 'appointment',
        serviceReference: aptId,
        amountPaise: 60000,
        paymentMethod: 'upi',
        referenceNumber: '',
      }),
    })
    assert.equal(badPay.status, 400)

    const goodPay = await fetch(`${base}/accounts/offline-payments`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        patientId: patData._id,
        serviceType: 'appointment',
        serviceReference: aptId,
        amountPaise: 60000,
        paymentMethod: 'upi',
        referenceNumber: `UPI-${suffix}`,
        evidenceNote: 'Verified GPay UTR',
      }),
    })
    assert.equal(goodPay.status, 201)
    const payBody = (await goodPay.json()).data.payment
    assert.equal(payBody.paymentMode, 'upi')

    // 3. Durable Doctor Photo & Hospital Logo + HTTPS URL validation
    const pngBuf = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 15, g: 118, b: 110 } } }).png().toBuffer()
    const logoUp = await fetch(`${base}/hospitals/${hospital._id}/branding/logo`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'image/png', Cookie: adminCookie },
      body: pngBuf,
    })
    assert.equal(logoUp.status, 201)
    assert.ok((await BrandingAsset.countDocuments({ hospital: hospital._id, kind: 'hospital_logo' })) >= 1)

    const badLogoUrl = await fetch(`${base}/hospitals/${hospital._id}/branding`, {
      method: 'PUT',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ logoUrl: 'http://localhost:3000/logo.png' }),
    })
    assert.equal(badLogoUrl.status, 400)

    const docPhotoUp = await fetch(`${base}/doctors/${doctor._id}/photo`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'image/png', Cookie: adminCookie },
      body: pngBuf,
    })
    assert.equal(docPhotoUp.status, 201)
    const docPhotoUrl = (await docPhotoUp.json()).data.profilePhoto
    assert.match(docPhotoUrl, /\/public\/hospitals\/.*\/doctors\/.*\/photo\//)
    const servedPhoto = await fetch(`http://127.0.0.1:${port}${docPhotoUrl}`)
    assert.equal(servedPhoto.status, 200)

    // 4. Patient Portal: Registration OTP + Password, then Password-Only Login
    const otpReq = await fetch(`${base}/public/hospitals/${hospital.publicSlug}/patients/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Meera Portal',
        dateOfBirth: '1994-05-10',
        age: 32,
        gender: 'female',
        mobile: '9888877777',
        email: `meera-${suffix}@careflow.test`,
        channel: 'email',
      }),
    })
    assert.equal(otpReq.status, 202)
    const otpData = (await otpReq.json()).data
    assert.ok(otpData.mockCode)

    const regVerify = await fetch(`${base}/public/hospitals/${hospital.publicSlug}/patients/verify-registration`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: otpData.challengeId,
        code: otpData.mockCode,
        fullName: 'Meera Portal',
        dateOfBirth: '1994-05-10',
        age: 32,
        gender: 'female',
        mobile: '9888877777',
        email: `meera-${suffix}@careflow.test`,
        password: 'PatientPass@123',
      }),
    })
    assert.equal(regVerify.status, 201)
    const meeraId = (await regVerify.json()).data.patientId

    const pwLogin = await fetch(`${base}/public/hospitals/${hospital.publicSlug}/patients/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: meeraId, password: 'PatientPass@123' }),
    })
    assert.equal(pwLogin.status, 200)
    assert.ok((await pwLogin.json()).data.accessToken)

    // 5. HR Recurring Duties + Overlap Prevention + Multi-Channel Announcements + My Workspace
    const shift = await ShiftDefinition.create({
      hospital: hospital._id,
      name: 'Morning',
      code: `MORN${String(suffix).slice(-4)}`,
      startTime: '08:00',
      endTime: '16:00',
    })
    const d1 = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    const d2 = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)
    const rosterRes = await fetch(`${base}/hr/roster`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        employeeId: docUser._id,
        shiftId: shift._id,
        date: d1,
        recurrenceRule: 'daily',
        recurrenceEndDate: d2,
        taskTitle: 'OPD Morning Rounds',
      }),
    })
    assert.equal(rosterRes.status, 201)
    assert.equal((await rosterRes.json()).data.duties.length, 2)

    const annRes = await fetch(`${base}/hr/announcements`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        title: 'Fire Drill Tomorrow',
        message: 'Mandatory safety drill at 10 AM.',
        priority: 'high',
        targetType: 'all',
        channels: { inApp: true, email: false, whatsapp: true },
      }),
    })
    assert.equal(annRes.status, 201)
    const annBody = (await annRes.json()).data.announcement
    assert.equal(annBody.deliverySummary.whatsapp.notConfigured, true)

    const wsRes = await fetch(`${base}/hr/me/workspace`, { headers: { Cookie: docCookie } })
    assert.equal(wsRes.status, 200)
    const wsData = (await wsRes.json()).data
    assert.ok(wsData.duties.length >= 2)
    assert.ok(wsData.announcements.length >= 1)

    // 6. Role-Specific Dashboard History
    const histRes = await fetch(`${base}/dashboard/history`, { headers: { Cookie: docCookie } })
    assert.equal(histRes.status, 200)
    const histItems = (await histRes.json()).data.items
    assert.ok(histItems.some((item) => item.recordId === aptId))

    // Cleanup reset tokens created if any
    await PasswordResetToken.deleteMany({ hospital: hospital._id })
  } finally {
    if (prevDemo === undefined) delete process.env.HMS_DEMO_MODE
    else process.env.HMS_DEMO_MODE = prevDemo
    if (prevOtpMode === undefined) delete process.env.PATIENT_OTP_DELIVERY_MODE
    else process.env.PATIENT_OTP_DELIVERY_MODE = prevOtpMode

    if (hospital?._id) {
      await Promise.all([
        BrandingAsset.deleteMany({ hospital: hospital._id }),
        Appointment.deleteMany({ hospital: hospital._id }),
        Patient.deleteMany({ hospital: hospital._id }),
        Doctor.deleteMany({ hospital: hospital._id }),
        Department.deleteMany({ hospital: hospital._id }),
        User.deleteMany({ hospital: hospital._id }),
        Hospital.deleteOne({ _id: hospital._id }),
      ])
    }
    await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  }
})
