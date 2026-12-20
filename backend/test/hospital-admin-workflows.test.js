require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const User = require('../src/models/User')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const StaffNotification = require('../src/models/StaffNotification')
const Payment = require('../src/models/Payment')

describe('Hospital Admin complete workflows', { concurrency: 1 }, () => {
  let server, base, hospital, dept, admin, adminCookie, stamp
  const cookieName = () => process.env.COOKIE_NAME || 'hms_token'
  const tokenCookie = (user) => `${cookieName()}=${jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '30m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
  const call = (path, { cookie = adminCookie, method = 'GET', body } = {}) => fetch(`${base}${path}`, {
    method,
    headers: { Origin: 'http://localhost:5173', ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  before(async () => {
    const target = resolveTestTarget(process.env)
    await connectDatabase()
    await verifyConnectedTestDatabase(mongoose.connection, target)
    stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
    hospital = await Hospital.create({ name: `Workflow Test Hospital ${stamp}`, code: `WFH-${stamp}`.slice(0, 20), isActive: true })
    dept = await Department.create({ hospital: hospital._id, name: 'Cardiology', slug: `cardiology-${stamp}` })
    admin = await User.create({ name: 'Admin WF', email: `admin-wf-${stamp}@example.test`, password: await User.hashPassword('AdminPass@2026!'), role: 'hospital_admin', hospital: hospital._id })
    adminCookie = tokenCookie(admin)
    server = app.listen(0)
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((r) => server.close(r))
    if (hospital) {
      await Promise.all([
        StaffNotification.deleteMany({ hospital: hospital._id }),
        Appointment.deleteMany({ hospital: hospital._id }),
        Patient.deleteMany({ hospital: hospital._id }),
        Doctor.deleteMany({ hospital: hospital._id }),
        Department.deleteMany({ hospital: hospital._id }),
        User.deleteMany({ hospital: hospital._id }),
        Hospital.deleteOne({ _id: hospital._id }),
      ])
    }
    await mongoose.disconnect()
  })

  test('one-step doctor creation, forced temp password change, staff reset-password, activity & clinical notes', async () => {
    const docEmail = `doc-wf-${stamp}@example.test`
    const tempPass = 'TempDoctorPass@2026!'
    const createDoc = await call('/doctors', {
      method: 'POST',
      body: {
        fullName: 'Dr. Kavita Rao',
        department: String(dept._id),
        qualification: 'MD Cardiology',
        specialization: 'Cardiology',
        registrationNumber: 'MCI-998811',
        designation: 'Senior Consultant',
        experience: 12,
        gender: 'female',
        mobile: '9811223344',
        email: docEmail,
        consultationFees: 800,
        appointmentDurationMinutes: 30,
        availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        availableFrom: '09:00',
        availableTo: '17:00',
        revisitAllowed: true,
        createLoginAccount: true,
        temporaryPassword: tempPass,
      },
    })
    assert.equal(createDoc.status, 201, await createDoc.clone().text())
    const docData = (await createDoc.json()).data.doctor
    assert.ok(docData.user?.employeeId?.startsWith('EMP-'))
    assert.equal(docData.registrationNumber, 'MCI-998811')

    // Doctor login -> mustChangePassword === true
    const loginRes = await call('/auth/login', { cookie: null, method: 'POST', body: { email: docEmail, password: tempPass } })
    assert.equal(loginRes.status, 200)
    const loginJson = await loginRes.json()
    assert.equal(loginJson.data.user.mustChangePassword, true)
    assert.ok(loginJson.data.user.permissions.includes('appointments:edit'))
    const docCookie = loginRes.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')

    // Doctor changes temporary password
    const newPass = 'DoctorFinalPass@2026!'
    const chgRes = await call('/auth/change-password', { cookie: docCookie, method: 'PUT', body: { currentPassword: tempPass, newPassword: newPass } })
    assert.equal(chgRes.status, 200)

    const reLogin = await call('/auth/login', { cookie: null, method: 'POST', body: { email: docEmail, password: newPass } })
    assert.equal(reLogin.status, 200)
    const reLoginJson = await reLogin.json()
    assert.equal(reLoginJson.data.user.mustChangePassword, false)
    const docCookie2 = reLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')

    // Create lab_staff & ward_manager & receptionist without customRole -> default permissions + reset-password + activity
    const recRes = await call('/users', {
      method: 'POST',
      body: { name: 'Rina Desk', email: `rec-wf-${stamp}@example.test`, password: 'TempRecPass@2026!', role: 'receptionist', department: String(dept._id) },
    })
    assert.equal(recRes.status, 201)
    const recUser = (await recRes.json()).data.user
    assert.ok(recUser.permissions.includes('appointments:create'))
    assert.equal(recUser.mustChangePassword, true)

    const resetRes = await call(`/users/${recUser.id}/reset-password`, { method: 'POST', body: {} })
    assert.equal(resetRes.status, 200)
    const resetJson = await resetRes.json()
    assert.ok(resetJson.data.temporaryPassword.length >= 10)

    const actRes = await call(`/users/${recUser.id}/activity`)
    assert.equal(actRes.status, 200)
    assert.ok(Array.isArray((await actRes.json()).data.activity))

    await call('/users', { method: 'POST', body: { name: 'Lab Tech', email: `lab-wf-${stamp}@example.test`, password: 'TempLabPass@2026!', role: 'lab_staff' } })
    await call('/users', { method: 'POST', body: { name: 'Ward Mgr', email: `ward-wf-${stamp}@example.test`, password: 'TempWardPass@2026!', role: 'ward_manager' } })

    // Doctor clinical consultation + notifications to lab & ward without auto-charging patient
    const patient = await Patient.create({ patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: hospital._id, fullName: 'Test Patient WF', age: 40, gender: 'male', mobile: '9811998877' })
    const apt = await Appointment.create({ appointmentId: `APT-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: hospital._id, patient: patient._id, doctor: docData._id, department: dept._id, appointmentDate: new Date(), slotStart: '10:00', tokenNumber: 1 })

    const clinRes = await call(`/appointments/${apt.appointmentId}/clinical`, {
      cookie: docCookie2,
      method: 'PATCH',
      body: {
        symptoms: 'Chest discomfort on exertion',
        diagnosis: 'Suspected angina',
        clinicalNotes: 'ECG and lipid profile advised',
        followUpInstructions: 'Review in 3 days with reports',
        recommendedTests: ['ECG', 'Lipid Profile'],
        admissionRecommended: true,
        admissionRecommendationReason: 'Observation in cardiac ward',
      },
    })
    assert.equal(clinRes.status, 200, await clinRes.clone().text())
    const clinApt = (await clinRes.json()).data.appointment
    assert.equal(clinApt.diagnosis, 'Suspected angina')
    assert.deepEqual(clinApt.recommendedTests, ['ECG', 'Lipid Profile'])
    assert.equal(clinApt.admissionRecommended, true)

    // Ensure patient was NOT auto-charged for recommendations
    assert.equal(await Payment.countDocuments({ hospital: hospital._id, patient: patient._id }), 0)

    await new Promise((r) => setTimeout(r, 300))
    const notifs = await StaffNotification.find({ hospital: hospital._id, referenceId: apt.appointmentId }).lean()
    assert.ok(notifs.some((n) => n.serviceType === 'test_booking'))
    assert.ok(notifs.some((n) => n.serviceType === 'admission'))
  })
})

