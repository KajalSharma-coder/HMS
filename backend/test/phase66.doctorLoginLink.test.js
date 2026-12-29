require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const DischargeRequest = require('../src/models/DischargeRequest')
const { ROLE_PERMISSIONS } = require('../src/config/constants')

describe('Phase 66 — Doctor login account creation, linking & password reset', { concurrency: 1 }, () => {
  let server
  let base
  let hospital
  let otherHospital
  let adminCookie
  let otherAdminCookie
  let department
  let unlinkedDoctor
  let secondDoctor
  let existingDoctorUser
  let patient

  const signCookie = (user) =>
    `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign(
      { sub: String(user._id) },
      process.env.JWT_SECRET,
      { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' },
    )}`

  async function api(path, method = 'GET', body = undefined, cookie = adminCookie) {
    return fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  }

  before(async () => {
    assert.ok(process.env.JWT_SECRET?.length >= 32, 'Configure JWT_SECRET before tests')
    await connectDatabase()
    await Promise.all([
      Hospital.init(),
      User.init(),
      Department.init(),
      Doctor.init(),
      Patient.init(),
      Appointment.init(),
      Room.init(),
      Bed.init(),
      Admission.init(),
      DischargeRequest.init(),
    ])

    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 66 Test Hospital', code: `P66-${stamp}` })
    otherHospital = await Hospital.create({ name: 'Phase 66 Other Hospital', code: `P66O-${stamp}` })

    const admin = await User.create({
      name: 'P66 Admin',
      email: `p66-admin-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Admin-Pass-123!'),
      role: 'hospital_admin',
      hospital: hospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    const otherAdmin = await User.create({
      name: 'P66 Other Admin',
      email: `p66-other-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Admin-Pass-123!'),
      role: 'hospital_admin',
      hospital: otherHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    adminCookie = signCookie(admin)
    otherAdminCookie = signCookie(otherAdmin)

    department = await Department.create({
      name: 'General Medicine',
      slug: `p66-gen-${stamp}`,
      hospital: hospital._id,
    })

    unlinkedDoctor = await Doctor.create({
      doctorId: `DOC-P66A-${stamp}`,
      hospital: hospital._id,
      department: department._id,
      fullName: 'Demo Doctor Alpha',
      qualification: 'MBBS, MD',
      specialization: 'General Medicine',
      experience: 7,
      mobile: '9876501122',
      email: `demo.alpha.${stamp}@example.test`,
      consultationFees: 500,
      availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
      availableFrom: '09:00',
      availableTo: '17:00',
    })

    secondDoctor = await Doctor.create({
      doctorId: `DOC-P66B-${stamp}`,
      hospital: hospital._id,
      department: department._id,
      fullName: 'Demo Doctor Beta',
      qualification: 'MBBS',
      specialization: 'General Medicine',
      experience: 5,
      mobile: '9876501133',
      email: `demo.beta.${stamp}@example.test`,
      consultationFees: 400,
      availableDays: ['Monday', 'Tuesday'],
      availableFrom: '09:00',
      availableTo: '13:00',
    })

    existingDoctorUser = await User.create({
      name: 'Existing Doctor Staff',
      email: `p66-existing-doc-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Doc-Pass-123!'),
      role: 'doctor',
      hospital: hospital._id,
      department: department._id,
      customPermissions: ROLE_PERMISSIONS.doctor || [],
    })

    patient = await Patient.create({
      patientId: `HMS-2098-${String(Math.floor(Math.random() * 999999)).padStart(6, '0')}`,
      hospital: hospital._id,
      fullName: 'P66 Synthetic Patient',
      age: 35,
      gender: 'female',
      mobile: '9876509988',
    })

    const room = await Room.create({
      hospital: hospital._id,
      roomNumber: `R66-${stamp}`,
      wardName: 'General Ward',
      category: 'general',
      perDayCharge: 1200,
      capacity: 1,
    })
    const bed = await Bed.create({
      hospital: hospital._id,
      room: room._id,
      bedNumber: 'B1',
      category: 'general',
      status: 'occupied',
    })
    await Appointment.create({
      appointmentId: `APT-P66-${stamp}`,
      tokenNumber: 1,
      hospital: hospital._id,
      patient: patient._id,
      doctor: unlinkedDoctor._id,
      department: department._id,
      appointmentDate: new Date(),
      slotStart: '10:00',
      slotEnd: '10:30',
      status: 'scheduled',
      consultationFee: 500,
    })
    const admission = await Admission.create({
      admissionId: `ADM-P66-${stamp}`,
      hospital: hospital._id,
      patient: patient._id,
      assignedDoctor: unlinkedDoctor._id,
      room: room._id,
      bed: bed._id,
      preferredCategory: 'general',
      status: 'admitted',
      reason: 'Observation',
    })
    await DischargeRequest.create({
      dischargeId: `DIS-P66-${stamp}`,
      hospital: hospital._id,
      admission: admission._id,
      patient: patient._id,
      doctor: unlinkedDoctor._id,
      initiatedBy: admin._id,
      proposedDate: new Date(),
      reason: 'Ready for clinical review',
      status: 'requested',
    })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  test('cross-hospital admin cannot create login account for another hospital doctor', async () => {
    const res = await api(`/doctors/${unlinkedDoctor._id}/login-account`, 'POST', {}, otherAdminCookie)
    assert.equal(res.status, 404)
  })

  test('creates login account for unlinked doctor, prevents duplicate creation, and syncs doctorProfileId', async () => {
    const createRes = await api(`/doctors/${unlinkedDoctor._id}/login-account`, 'POST', {})
    assert.equal(createRes.status, 201)
    const payload = await createRes.json()
    assert.equal(payload.success, true)
    assert.ok(payload.data.temporaryPassword?.length >= 10)
    assert.equal(payload.data.user.role, 'doctor')
    assert.equal(String(payload.data.doctor.user._id), String(payload.data.user.id))

    const dbUser = await User.findById(payload.data.user.id).lean()
    assert.equal(String(dbUser.doctorProfileId), String(unlinkedDoctor._id))
    assert.equal(dbUser.mustChangePassword, true)

    // Duplicate call on already linked doctor must return 409
    const dupRes = await api(`/doctors/${unlinkedDoctor._id}/login-account`, 'POST', {})
    assert.equal(dupRes.status, 409)

    // Duplicate email on second doctor must return 409
    const dupEmailRes = await api(`/doctors/${secondDoctor._id}/login-account`, 'POST', { email: dbUser.email })
    assert.equal(dupEmailRes.status, 409)

    // Newly linked doctor can log in and view assigned appointment, admission, and discharge queue
    const loginRes = await api('/auth/login', 'POST', {
      email: dbUser.email,
      password: payload.data.temporaryPassword,
    }, null)
    assert.equal(loginRes.status, 200)
    const setCookie = loginRes.headers.get('set-cookie')
    assert.ok(setCookie, 'Expected auth cookie on login')
    const docCookie = setCookie.split(';')[0]

    const [apptRes, admRes, disRes] = await Promise.all([
      api('/appointments', 'GET', undefined, docCookie),
      api('/admissions', 'GET', undefined, docCookie),
      api('/discharges', 'GET', undefined, docCookie),
    ])
    assert.equal(apptRes.status, 200)
    assert.equal(admRes.status, 200)
    assert.equal(disRes.status, 200)
    const [apptJson, admJson, disJson] = await Promise.all([apptRes.json(), admRes.json(), disRes.json()])
    assert.equal(apptJson.data.appointments.length, 1)
    assert.equal(admJson.data.admissions.length, 1)
    assert.equal(disJson.data.discharges.length, 1)

    // Admin resets password -> old password fails, new temporary password succeeds
    const resetRes = await api(`/users/${dbUser._id}/reset-password`, 'POST', {})
    assert.equal(resetRes.status, 200)
    const resetJson = await resetRes.json()
    const newTempPw = resetJson.data.temporaryPassword
    assert.ok(newTempPw && newTempPw !== payload.data.temporaryPassword)

    const oldLoginRes = await api('/auth/login', 'POST', {
      email: dbUser.email,
      password: payload.data.temporaryPassword,
    }, null)
    assert.equal(oldLoginRes.status, 401)

    const newLoginRes = await api('/auth/login', 'POST', {
      email: dbUser.email,
      password: newTempPw,
    }, null)
    assert.equal(newLoginRes.status, 200)

    // Deactivating login blocks sign-in; reactivating restores sign-in
    const deactRes = await api(`/users/${dbUser._id}/toggle-status`, 'PATCH', {})
    assert.equal(deactRes.status, 200)
    const blockedLogin = await api('/auth/login', 'POST', { email: dbUser.email, password: newTempPw }, null)
    assert.ok([401, 403].includes(blockedLogin.status))

    const reactRes = await api(`/users/${dbUser._id}/toggle-status`, 'PATCH', {})
    assert.equal(reactRes.status, 200)
  })

  test('PUT /doctors/:id syncs User.doctorProfileId and blocks linking same user to two doctors', async () => {
    const linkRes = await api(`/doctors/${secondDoctor._id}`, 'PUT', { user: String(existingDoctorUser._id) })
    assert.equal(linkRes.status, 200)
    const syncedUser = await User.findById(existingDoctorUser._id).lean()
    assert.equal(String(syncedUser.doctorProfileId), String(secondDoctor._id))

    // Unlinked doctor cannot also link to existingDoctorUser
    const conflictRes = await api(`/doctors/${unlinkedDoctor._id}`, 'PUT', { user: String(existingDoctorUser._id) })
    assert.equal(conflictRes.status, 409)

    // Unlinking clears doctorProfileId
    const unlinkRes = await api(`/doctors/${secondDoctor._id}`, 'PUT', { user: null })
    assert.equal(unlinkRes.status, 200)
    const clearedUser = await User.findById(existingDoctorUser._id).lean()
    assert.equal(clearedUser.doctorProfileId, null)
  })
})

