const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-characters-long'
process.env.JWT_ISSUER = process.env.JWT_ISSUER || 'careflow-hms'
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const User = require('../src/models/User')
const Appointment = require('../src/models/Appointment')
const { Medicine, Prescription } = require('../src/models/Operations')

let server
let baseUrl

async function api(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      Origin: 'http://localhost:5173',
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.status, json, headers: res.headers }
}

async function loginAs(email, password) {
  const res = await api('/auth/login', { method: 'POST', body: { email, password } })
  assert.equal(res.status, 200)
  const raw = res.headers.get('set-cookie')
  assert.ok(raw)
  return raw.split(';')[0]
}

test('Clinical workflow: check-in, vitals, draft/finalize/amend prescription, RBAC, and My Care', async (t) => {
  await connectDatabase()
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}`
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  const suffix = Date.now().toString(36)
  const hospital = await Hospital.create({
    name: `Clinical Test Hospital ${suffix}`,
    code: `CTH${suffix.slice(-4).toUpperCase()}`,
    publicSlug: `clinical-test-hosp-${suffix}`,
    isActive: true,
  })
  const dept = await Department.create({ hospital: hospital._id, name: 'General Medicine', slug: `gen-${suffix}`, isActive: true })
  const passwordHash = await User.hashPassword('StrongPass!12345')
  const docUser = await User.create({
    name: 'Dr Clinical Test',
    email: `doc-${suffix}@example.com`,
    password: passwordHash,
    role: 'doctor',
    hospital: hospital._id,
    department: dept._id,
    mustChangePassword: false,
    isActive: true,
  })
  const doctor = await Doctor.create({
    doctorId: `DOC-${suffix.slice(-6).toUpperCase()}`,
    hospital: hospital._id,
    department: dept._id,
    user: docUser._id,
    fullName: 'Dr Clinical Test',
    qualification: 'MD',
    specialization: 'Internal Medicine',
    experience: 5,
    mobile: '9876543211',
    consultationFees: 500,
    availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    availableFrom: '08:00',
    availableTo: '22:00',
    isActive: true,
  })
  docUser.doctorProfileId = doctor._id
  await docUser.save()

  const receptionUser = await User.create({
    name: 'Rec Clinical Test',
    email: `rec-${suffix}@example.com`,
    password: passwordHash,
    role: 'receptionist',
    hospital: hospital._id,
    mustChangePassword: false,
    isActive: true,
  })
  const patient = await Patient.create({
    patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`,
    hospital: hospital._id,
    fullName: 'Clinical Workflow Patient',
    age: 34,
    gender: 'female',
    mobile: '9876543299',
    email: `pat-${suffix}@example.com`,
    isActive: true,
  })
  const med = await Medicine.create({
    hospital: hospital._id,
    code: `MED-${suffix.toUpperCase()}`,
    name: 'Paracetamol',
    strength: '500mg',
    sellingPrice: 10,
    isActive: true,
  })
  const appt = await Appointment.create({
    appointmentId: `APT-2026-${String(Math.floor(100000 + Math.random() * 899999))}`,
    hospital: hospital._id,
    patient: patient._id,
    doctor: doctor._id,
    department: dept._id,
    appointmentDate: new Date(),
    slotStart: '10:00',
    tokenNumber: 1,
    bookingStatus: 'confirmed',
  })

  const recCookie = await loginAs(receptionUser.email, 'StrongPass!12345')
  const docCookie = await loginAs(docUser.email, 'StrongPass!12345')

  // Receptionist can check in patient
  const checkInRes = await api(`/appointments/${appt.appointmentId}/check-in`, { method: 'PATCH', cookie: recCookie })
  assert.equal(checkInRes.status, 200)
  assert.ok(checkInRes.json.data.appointment.checkedInAt)

  // Receptionist cannot view confidential medical history or edit clinical notes
  const recHistory = await api(`/appointments/patient/${patient.patientId}/history`, { cookie: recCookie })
  assert.equal(recHistory.status, 403)
  const recClinical = await api(`/appointments/${appt.appointmentId}/clinical`, { method: 'PATCH', cookie: recCookie, body: { diagnosis: 'Denied' } })
  assert.equal(recClinical.status, 403)

  // Doctor records vitals, diagnosis, follow-up date, and recommended tests
  const docClinical = await api(`/appointments/${appt.appointmentId}/clinical`, {
    method: 'PATCH',
    cookie: docCookie,
    body: {
      symptoms: 'Fever and headache',
      diagnosis: 'Viral pyrexia',
      clinicalNotes: 'Rest and hydration',
      followUpDate: '2026-12-20',
      followUpInstructions: 'Return if fever persists after 3 days',
      vitals: { bloodPressure: '118/76', pulseRate: 78, temperatureC: 38.2, spo2: 98, weightKg: 62 },
      recommendedTests: ['CBC'],
    },
  })
  assert.equal(docClinical.status, 200)
  assert.equal(docClinical.json.data.appointment.vitals.bloodPressure, '118/76')

  // Doctor creates a draft prescription (hidden from pharmacy) and then finalizes & amends it
  const draftRx = await api('/operations/prescriptions', {
    method: 'POST',
    cookie: docCookie,
    body: {
      patient: patient._id,
      appointment: appt._id,
      consultationReference: appt.appointmentId,
      status: 'draft',
      items: [{ medicine: med._id, strength: '500mg', dosage: '1 tablet', frequency: 'TID', route: 'Oral', duration: '3 days', quantity: 9, instructions: 'After food' }],
    },
  })
  assert.equal(draftRx.status, 201)
  assert.equal(draftRx.json.item.status, 'draft')

  const rxId = draftRx.json.item._id
  const finRx = await api(`/operations/prescriptions/${rxId}/finalize`, { method: 'POST', cookie: docCookie })
  assert.equal(finRx.status, 200)
  assert.equal(finRx.json.item.status, 'active')

  const amendRx = await api(`/operations/prescriptions/${rxId}/amend`, {
    method: 'POST',
    cookie: docCookie,
    body: {
      reason: 'Adjusted duration to 5 days',
      items: [{ medicine: med._id, strength: '500mg', dosage: '1 tablet', frequency: 'TID', route: 'Oral', duration: '5 days', quantity: 15, instructions: 'After food' }],
    },
  })
  assert.equal(amendRx.status, 200)
  assert.equal(amendRx.json.item.revisionNumber, 2)

  // Doctor can read patient history and doctor-scoped dashboard
  const docHistory = await api(`/appointments/patient/${patient.patientId}/history`, { cookie: docCookie })
  assert.equal(docHistory.status, 200)
  assert.equal(docHistory.json.data.visits.length, 1)
  assert.equal(docHistory.json.data.prescriptions.length, 1)

  const docDash = await api('/dashboard/stats', { cookie: docCookie })
  assert.equal(docDash.status, 200)
  assert.equal(docDash.json.data.todayAppointments, 1)

  // Patient My Care returns finalized prescription with JWT
  const jwt = require('jsonwebtoken')
  const portalToken = jwt.sign({ sub: String(patient._id), hospital: String(hospital._id) }, process.env.JWT_SECRET || 'careflow-hms-stable-jwt-secret-fallback-key-2026-9876543210', { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })
  const myRx = await api(`/public/hospitals/${hospital.publicSlug}/my-prescriptions`, { headers: { Authorization: `Bearer ${portalToken}` } })
  assert.equal(myRx.status, 200)
  assert.equal(myRx.json.data.prescriptions.length, 1)
  assert.equal(myRx.json.data.prescriptions[0].revisionNumber, 2)
})

