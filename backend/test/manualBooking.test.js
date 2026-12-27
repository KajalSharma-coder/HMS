const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')

describe('Hospital Admin & Receptionist Manual Booking Workflow', { concurrency: 1 }, () => {
  let hospitalA, hospitalB, adminUser, receptionistUser, labTechUser
  let deptA, doctorA, patient1, patient2, server, base, prefix
  let futureDate, futureWeekday
  const cookie = process.env.COOKIE_NAME || 'hms_token'

  function token(u) {
    return jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, {
      expiresIn: '1h',
      issuer: 'careflow-hms',
    })
  }

  async function call(path, { as = adminUser, method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        Cookie: `${cookie}=${token(as)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await response.json().catch(() => ({}))
    return { status: response.status, data }
  }

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-characters-long'
    process.env.PORTAL_JWT_SECRET = process.env.PORTAL_JWT_SECRET || 'test-portal-jwt-secret-min-32-chars-long'
    delete process.env.HMS_TEST_MONGODB_URI
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    await Appointment.syncIndexes()

    prefix = `MB-${Date.now().toString(36).toUpperCase()}`
    const d = new Date(Date.now() + 2 * 86400_000)
    futureDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
    futureWeekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(d)

    hospitalA = await Hospital.create({ name: `${prefix} Hospital A`, code: `${prefix}-A`, slug: `${prefix.toLowerCase()}-a` })
    hospitalB = await Hospital.create({ name: `${prefix} Hospital B`, code: `${prefix}-B`, slug: `${prefix.toLowerCase()}-b` })

    adminUser = await User.create({ name: `${prefix} Admin`, email: `${prefix.toLowerCase()}-adm@example.com`, password: 'Password@123', role: 'hospital_admin', hospital: hospitalA._id, status: 'active' })
    receptionistUser = await User.create({ name: `${prefix} Receptionist`, email: `${prefix.toLowerCase()}-rec@example.com`, password: 'Password@123', role: 'receptionist', hospital: hospitalA._id, status: 'active' })
    labTechUser = await User.create({ name: `${prefix} LabStaff`, email: `${prefix.toLowerCase()}-lab@example.com`, password: 'Password@123', role: 'lab_staff', hospital: hospitalA._id, status: 'active' })

    deptA = await Department.create({ hospital: hospitalA._id, name: 'General Medicine', code: `${prefix}-MED`, slug: `${prefix.toLowerCase()}-med`, isActive: true })
    doctorA = await Doctor.create({
      hospital: hospitalA._id,
      department: deptA._id,
      doctorId: `${prefix}-DOC-1`,
      fullName: 'Dr. Kavita Rao',
      qualification: 'MBBS, MD',
      experience: 8,
      mobile: '+919876543210',
      specialization: 'General Medicine',
      consultationFees: 500,
      appointmentDurationMinutes: 30,
      availableDays: [futureWeekday],
      availableFrom: '09:00',
      availableTo: '12:00',
      blockedSlots: [{ date: futureDate, slotStart: '10:30' }],
      isActive: true,
    })

    patient1 = await Patient.create({
      hospital: hospitalA._id,
      patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`,
      fullName: 'Rohan Kulkarni',
      mobile: '+919876500111',
      gender: 'male',
      age: 34,
    })
    patient2 = await Patient.create({
      hospital: hospitalA._id,
      patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`,
      fullName: 'Ananya Verma',
      mobile: '+919876500222',
      gender: 'female',
      age: 29,
    })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (hospitalA?._id) {
      await Promise.all([
        Appointment.deleteMany({ hospital: { $in: [hospitalA._id, hospitalB._id] } }),
        Patient.deleteMany({ hospital: { $in: [hospitalA._id, hospitalB._id] } }),
        Doctor.deleteMany({ hospital: { $in: [hospitalA._id, hospitalB._id] } }),
        Department.deleteMany({ hospital: { $in: [hospitalA._id, hospitalB._id] } }),
        User.deleteMany({ _id: { $in: [adminUser._id, receptionistUser._id, labTechUser._id] } }),
        Hospital.deleteMany({ _id: { $in: [hospitalA._id, hospitalB._id] } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('1. Hospital Admin & Receptionist can search patients by name, ID, and mobile and fetch doctor slots', async () => {
    const byName = await call('/patients?search=Rohan', { as: receptionistUser })
    assert.equal(byName.status, 200)
    assert.ok(byName.data.data.patients.some((p) => p.patientId === patient1.patientId))

    const byMobile = await call('/patients?search=9876500222', { as: adminUser })
    assert.equal(byMobile.status, 200)
    assert.ok(byMobile.data.data.patients.some((p) => p.patientId === patient2.patientId))

    const byId = await call(`/patients?search=${patient1.patientId}`, { as: receptionistUser })
    assert.equal(byId.status, 200)
    assert.equal(byId.data.data.patients.length, 1)

    const slotsRes = await call(`/appointments/slots?doctorId=${doctorA.doctorId}&date=${futureDate}`, { as: receptionistUser })
    assert.equal(slotsRes.status, 200)
    assert.equal(slotsRes.data.data.workingDay, true)
    assert.equal(slotsRes.data.data.onLeave, false)
    const blocked = slotsRes.data.data.slots.find((s) => s.slotStart === '10:30')
    assert.equal(blocked.available, false)
    assert.equal(blocked.reason, 'blocked')
    const open = slotsRes.data.data.slots.find((s) => s.slotStart === '09:00')
    assert.equal(open.available, true)
  })

  test('2. Scheduled booking with Check in now generates token, marks waiting, and blocks duplicate slot/patient booking', async () => {
    const bookRes = await call('/appointments', {
      as: receptionistUser,
      method: 'POST',
      body: {
        patientId: patient1.patientId,
        doctorId: doctorA.doctorId,
        date: futureDate,
        slotStart: '09:00',
        appointmentType: 'scheduled',
        autoCheckIn: true,
      },
    })
    assert.equal(bookRes.status, 201)
    const appt = bookRes.data.data.appointment
    assert.equal(appt.bookingStatus, 'confirmed')
    assert.equal(appt.queueStatus, 'waiting')
    assert.ok(appt.tokenNumber >= 1)
    assert.equal(appt.patient.patientId, patient1.patientId)

    // Slots endpoint now reflects 09:00 as booked
    const slotsAfter = await call(`/appointments/slots?doctorId=${doctorA.doctorId}&date=${futureDate}`, { as: adminUser })
    assert.equal(slotsAfter.data.data.slots.find((s) => s.slotStart === '09:00').available, false)
    assert.equal(slotsAfter.data.data.slots.find((s) => s.slotStart === '09:00').reason, 'booked')

    // Same patient duplicate slot -> 409
    const dupPatient = await call('/appointments', {
      as: adminUser,
      method: 'POST',
      body: { patientId: patient1.patientId, doctorId: doctorA.doctorId, date: futureDate, slotStart: '09:00', appointmentType: 'scheduled' },
    })
    assert.equal(dupPatient.status, 409)

    // Different patient same slot -> 409
    const dupSlot = await call('/appointments', {
      as: receptionistUser,
      method: 'POST',
      body: { patientId: patient2.patientId, doctorId: doctorA.doctorId, date: futureDate, slotStart: '09:00', appointmentType: 'scheduled' },
    })
    assert.equal(dupSlot.status, 409)

    // Blocked slot -> 400
    const blockedRes = await call('/appointments', {
      as: adminUser,
      method: 'POST',
      body: { patientId: patient2.patientId, doctorId: doctorA.doctorId, date: futureDate, slotStart: '10:30', appointmentType: 'scheduled' },
    })
    assert.equal(blockedRes.status, 400)
  })

  test('3. Walk-in booking auto-checks in, increments token, prevents duplicate active walk-in, and enforces RBAC', async () => {
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const walkInRes = await call('/appointments', {
      as: adminUser,
      method: 'POST',
      body: {
        patientId: patient2.patientId,
        doctorId: doctorA.doctorId,
        date: todayIst,
        appointmentType: 'walk_in',
        autoCheckIn: true,
      },
    })
    assert.equal(walkInRes.status, 201)
    assert.equal(walkInRes.data.data.appointment.appointmentType, 'walk_in')
    assert.equal(walkInRes.data.data.appointment.queueStatus, 'waiting')
    assert.ok(walkInRes.data.data.appointment.tokenNumber >= 1)

    // Duplicate active walk-in for same patient + doctor + today -> 409
    const dupWalkIn = await call('/appointments', {
      as: receptionistUser,
      method: 'POST',
      body: {
        patientId: patient2.patientId,
        doctorId: doctorA.doctorId,
        date: todayIst,
        appointmentType: 'walk_in',
        autoCheckIn: true,
      },
    })
    assert.equal(dupWalkIn.status, 409)

    // Unauthorized role cannot book -> 403
    const denied = await call('/appointments', {
      as: labTechUser,
      method: 'POST',
      body: { patientId: patient1.patientId, doctorId: doctorA.doctorId, date: futureDate, slotStart: '09:30', appointmentType: 'scheduled' },
    })
    assert.equal(denied.status, 403)

    // Appointments list shows both newly created appointments
    const listRes = await call('/appointments', { as: receptionistUser })
    assert.equal(listRes.status, 200)
    assert.ok(listRes.data.data.appointments.length >= 2)
  })

  test('4. Concurrent booking requests cannot reserve the same doctor time slot', async () => {
    const [r1, r2] = await Promise.all([
      call('/appointments', {
        as: adminUser,
        method: 'POST',
        body: { patientId: patient1.patientId, doctorId: doctorA.doctorId, date: futureDate, slotStart: '11:00', appointmentType: 'scheduled' },
      }),
      call('/appointments', {
        as: receptionistUser,
        method: 'POST',
        body: { patientId: patient2.patientId, doctorId: doctorA.doctorId, date: futureDate, slotStart: '11:00', appointmentType: 'scheduled' },
      }),
    ])
    const statuses = [r1.status, r2.status].sort((a, b) => a - b)
    assert.deepEqual(statuses, [201, 409])
    const count = await Appointment.countDocuments({ hospital: hospitalA._id, doctor: doctorA._id, slotStart: '11:00', slotReserved: true })
    assert.equal(count, 1)
  })

  test('5. Newly created appointment appears on page 1 above older/future appointments, older remain on page 2, and tenant isolation holds', async () => {
    // Seed 22 older/future-dated appointments so page size (20) would hide the new booking under old sort order
    const seedDate = new Date(Date.now() + 10 * 86400_000)
    const bulk = Array.from({ length: 22 }, (_, i) => ({
      appointmentId: `${prefix}-SEED-${i + 1}`,
      hospital: hospitalA._id,
      patient: patient1._id,
      doctor: doctorA._id,
      department: deptA._id,
      appointmentDate: seedDate,
      slotStart: '09:00',
      durationMinutes: 30,
      consultationFee: 500,
      tokenNumber: i + 1,
      appointmentType: 'scheduled',
      bookingStatus: 'confirmed',
      slotReserved: false,
      createdAt: new Date(Date.now() - 60_000 * (i + 1)),
    }))
    await Appointment.insertMany(bulk)

    const newRes = await call('/appointments', {
      as: receptionistUser,
      method: 'POST',
      body: { patientId: patient1.patientId, doctorId: doctorA.doctorId, date: futureDate, slotStart: '11:30', appointmentType: 'scheduled' },
    })
    assert.equal(newRes.status, 201)
    const createdId = newRes.data.data.appointment.appointmentId

    // Page 1 must return the newly created appointment first
    const page1 = await call('/appointments?page=1&limit=20', { as: adminUser })
    assert.equal(page1.status, 200)
    assert.equal(page1.data.data.appointments[0].appointmentId, createdId)

    // Page 2 must still return older appointments
    const page2 = await call('/appointments?page=2&limit=20', { as: adminUser })
    assert.equal(page2.status, 200)
    assert.ok(page2.data.data.appointments.length >= 1)

    // Cross-hospital admin cannot view Hospital A's appointment
    const adminB = await User.create({ name: `${prefix} AdminB`, email: `${prefix.toLowerCase()}-admb@example.com`, password: 'Password@123', role: 'hospital_admin', hospital: hospitalB._id, status: 'active' })
    try {
      const cross = await call(`/appointments/${createdId}`, { as: adminB })
      assert.equal(cross.status, 404)
    } finally {
      await User.deleteOne({ _id: adminB._id })
    }
  })
})

