const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41d-test-jwt-secret-key-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const MedicalTest = require('../src/models/MedicalTest')
const TestBooking = require('../src/models/TestBooking')
const { Medicine, Prescription } = require('../src/models/Operations')
const { AttendanceRecord } = require('../src/models/HrOperations')
const { localInstant } = require('../src/utils/timezone')

let server
let baseUrl
let hospital
let adminUser
let adminCookie
let doctorUser
let doctorProfile
let doctorCookie
let labStaffUser
let labStaffCookie
let patient
let department

const ORIGIN = 'http://localhost:5173'

function signCookie(user) {
  const token = jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: '1h',
    issuer: 'careflow-hms',
  })
  return `${process.env.COOKIE_NAME}=${token}`
}

before(async () => {
  const target = resolveTestTarget(process.env)
  await mongoose.connect(target.uri, { serverSelectionTimeoutMS: 8000 })
  await verifyConnectedTestDatabase(mongoose.connection, target)

  await Promise.all([
    TestBooking.syncIndexes(),
    AttendanceRecord.syncIndexes(),
  ])

  const suffix = crypto.randomUUID().slice(0, 8)
  hospital = await Hospital.create({
    name: `Phase 41D Hospital ${suffix}`,
    code: `P41D-${suffix.toUpperCase()}`,
    publicSlug: `p41d-${suffix}`,
    isActive: true,
    settings: { timezone: 'Asia/Kolkata', labSlotCapacity: 3 },
  })

  department = await Department.create({
    hospital: hospital._id,
    name: 'Pathology',
    slug: `path-${suffix}`,
    isActive: true,
  })

  adminUser = await User.create({
    hospital: hospital._id,
    name: 'Phase41D Admin',
    email: `admin-${suffix}@p41d.test`,
    password: '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    role: 'hospital_admin',
    employeeId: `EMP-ADM-${suffix}`,
    isActive: true,
  })

  doctorUser = await User.create({
    hospital: hospital._id,
    name: 'Dr. Phase41D',
    email: `doc-${suffix}@p41d.test`,
    password: '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    role: 'doctor',
    employeeId: `EMP-DOC-${suffix}`,
    isActive: true,
  })

  doctorProfile = await Doctor.create({
    hospital: hospital._id,
    user: doctorUser._id,
    doctorId: `DOC-${suffix.toUpperCase()}`,
    fullName: 'Dr. Phase41D',
    department: department._id,
    specialization: 'General Medicine',
    qualification: 'MBBS',
    experience: 5,
    mobile: '9876512345',
    consultationFees: 500,
    isActive: true,
  })

  labStaffUser = await User.create({
    hospital: hospital._id,
    name: 'Lab Tech 41D',
    email: `lab-${suffix}@p41d.test`,
    password: '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    role: 'lab_staff',
    jobTitle: 'Junior Technician',
    employeeId: `EMP-LAB-${suffix}`,
    isActive: true,
  })

  patient = await Patient.create({
    hospital: hospital._id,
    patientId: `HMS-2026-${Math.floor(100000 + Math.random() * 899999)}`,
    fullName: 'Phase41D Patient',
    age: 29,
    gender: 'male',
    mobile: '9876543211',
    email: `pt-${suffix}@p41d.test`,
    emailVerified: true,
    isActive: true,
  })

  adminCookie = signCookie(adminUser)
  doctorCookie = signCookie(doctorUser)
  labStaffCookie = signCookie(labStaffUser)

  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve))
  if (hospital?._id) {
    const h = hospital._id
    await Promise.all([
      Refund.deleteMany({ hospital: h }),
      Payment.deleteMany({ hospital: h }),
      Bed.deleteMany({ hospital: h }),
      Room.deleteMany({ hospital: h }),
      TestBooking.deleteMany({ hospital: h }),
      MedicalTest.deleteMany({ hospital: h }),
      Appointment.deleteMany({ hospital: h }),
      Prescription.deleteMany({ hospital: h }),
      Medicine.deleteMany({ hospital: h }),
      AttendanceRecord.deleteMany({ hospital: h }),
      Patient.deleteMany({ hospital: h }),
      Doctor.deleteMany({ hospital: h }),
      Department.deleteMany({ hospital: h }),
      User.deleteMany({ hospital: h }),
      Hospital.deleteMany({ _id: h }),
    ])
  }
  await mongoose.disconnect()
})

test('CF-AUDIT-018: concurrent refund requests cannot over-refund a captured payment', async () => {
  const payment = await Payment.create({
    hospital: hospital._id,
    paymentId: `PAY-41D-${crypto.randomUUID().slice(0, 8)}`,
    patient: patient._id,
    serviceType: 'appointment',
    serviceReference: new mongoose.Types.ObjectId(),
    amountPaise: 10000,
    currency: 'INR',
    status: 'captured',
    paymentMethod: 'upi',
    description: 'Concurrent refund test',
    capturedAt: new Date(),
  })

  const [r1, r2] = await Promise.all([
    fetch(`${baseUrl}/api/v1/accounts/refunds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
      body: JSON.stringify({ paymentId: String(payment._id), amountPaise: 6000, reason: 'First partial refund' }),
    }),
    fetch(`${baseUrl}/api/v1/accounts/refunds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
      body: JSON.stringify({ paymentId: String(payment._id), amountPaise: 6000, reason: 'Concurrent over-refund' }),
    }),
  ])

  const statuses = [r1.status, r2.status].sort((a, b) => a - b)
  assert.equal(statuses[0], 201)
  assert.ok([400, 409].includes(statuses[1]), `Expected 400 or 409 for concurrent over-refund, got ${statuses[1]}`)
})

test('CF-AUDIT-020: deactivating a room deactivates its beds and excludes them from dashboard availableBeds', async () => {
  const room = await Room.create({
    hospital: hospital._id,
    roomNumber: `R41D-${crypto.randomUUID().slice(0, 4)}`,
    name: 'Ward 41D',
    category: 'general_ward',
    perDayCharge: 500,
    capacity: 2,
    isActive: true,
  })
  await Bed.insertMany([
    { hospital: hospital._id, room: room._id, bedNumber: `${room.roomNumber}-01`, category: 'general_ward', status: 'available', isActive: true },
    { hospital: hospital._id, room: room._id, bedNumber: `${room.roomNumber}-02`, category: 'general_ward', status: 'available', isActive: true },
  ])

  const beforeDash = await (await fetch(`${baseUrl}/api/v1/dashboard/stats`, { headers: { Cookie: adminCookie } })).json()
  assert.equal(beforeDash.data.availableBeds, 2)

  const toggleRes = await fetch(`${baseUrl}/api/v1/admissions/rooms/${room._id}/toggle-status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
    body: '{}',
  })
  assert.equal(toggleRes.status, 200)

  const bedsAfter = await Bed.find({ room: room._id }).lean()
  assert.equal(bedsAfter.every((b) => b.isActive === false), true)

  const afterDash = await (await fetch(`${baseUrl}/api/v1/dashboard/stats`, { headers: { Cookie: adminCookie } })).json()
  assert.equal(afterDash.data.availableBeds, 0)
})

test('CF-AUDIT-021 & CF-AUDIT-022: staff cannot self-edit jobTitle and lab slots support section capacity', async () => {
  const profRes = await fetch(`${baseUrl}/api/v1/hr/me/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: labStaffCookie },
    body: JSON.stringify({ qualifications: 'DMLT', jobTitle: 'Lab Director' }),
  })
  assert.equal(profRes.status, 200)
  const updatedLabUser = await User.findById(labStaffUser._id).lean()
  assert.equal(updatedLabUser.jobTitle, 'Junior Technician')

  const testItem = await MedicalTest.create({
    hospital: hospital._id,
    code: `CBC-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    name: 'Complete Blood Count',
    category: 'Blood Tests',
    laboratorySection: 'Pathology',
    price: 300,
    isActive: true,
  })
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  for (let i = 0; i < 3; i += 1) {
    const bRes = await fetch(`${baseUrl}/api/v1/tests/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
      body: JSON.stringify({ patientId: patient.patientId, testCodes: [testItem.code], date: tomorrow, slotStart: '10:00' }),
    })
    assert.equal(bRes.status, 201)
  }
  const overCap = await fetch(`${baseUrl}/api/v1/tests/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
    body: JSON.stringify({ patientId: patient.patientId, testCodes: [testItem.code], date: tomorrow, slotStart: '10:00' }),
  })
  assert.equal(overCap.status, 409)
})

test('CF-AUDIT-023: finalized appointment blocks vitals overwrite and prescription amendment snapshots previousItems', async () => {
  const appt = await Appointment.create({
    appointmentId: `APT-41D-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    hospital: hospital._id,
    patient: patient._id,
    doctor: doctorProfile._id,
    department: department._id,
    appointmentDate: new Date(),
    slotStart: '11:00',
    tokenNumber: 1,
    clinicalStatus: 'finalized',
    bookingStatus: 'completed',
  })

  const vitRes = await fetch(`${baseUrl}/api/v1/appointments/${appt.appointmentId}/vitals`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: adminCookie },
    body: JSON.stringify({ vitals: { pulseRate: 82 } }),
  })
  assert.equal(vitRes.status, 409)

  const med = await Medicine.create({
    hospital: hospital._id,
    code: `M41D-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    name: 'Cefixime 200mg',
    sellingPrice: 15,
    isActive: true,
  })
  const rx = await Prescription.create({
    hospital: hospital._id,
    prescriptionNumber: `RX-41D-${crypto.randomUUID().slice(0, 6)}`,
    patient: patient._id,
    doctor: doctorProfile._id,
    createdBy: doctorUser._id,
    status: 'active',
    items: [{ medicine: med._id, medicineName: med.name, dosage: '1 tab', frequency: 'BD', duration: '3 days', quantity: 6 }],
  })

  const amendRes = await fetch(`${baseUrl}/api/v1/operations/prescriptions/${rx._id}/amend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: doctorCookie },
    body: JSON.stringify({ reason: 'Extend course', items: [{ medicine: String(med._id), dosage: '1 tab', frequency: 'BD', duration: '5 days', quantity: 10 }] }),
  })
  assert.equal(amendRes.status, 200)
  const amended = (await amendRes.json()).item
  assert.equal(amended.amendments.length, 1)
  assert.equal(amended.amendments[0].previousItems.length, 1)
  assert.equal(amended.amendments[0].previousItems[0].quantity, 6)
})

test('CF-AUDIT-025 & CF-AUDIT-026: IST timezone conversion is exact and open check-in partial unique index blocks duplicates', async () => {
  const istInstant = localInstant('2026-12-20', '09:00', 'Asia/Kolkata')
  assert.equal(istInstant.toISOString(), '2026-12-20T03:30:00.000Z')

  await AttendanceRecord.create({
    hospital: hospital._id,
    employee: labStaffUser._id,
    date: '2026-12-20',
    checkInAt: new Date(),
    checkOutAt: null,
    status: 'present',
  })

  await assert.rejects(
    () => AttendanceRecord.create({
      hospital: hospital._id,
      employee: labStaffUser._id,
      date: '2026-12-20',
      checkInAt: new Date(),
      checkOutAt: null,
      status: 'present',
    }),
    (err) => err.code === 11000
  )
})
