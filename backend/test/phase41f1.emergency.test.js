const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f1-test-jwt-secret-key-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const EmergencyCase = require('../src/models/EmergencyCase')
const AuditLog = require('../src/models/AuditLog')
const StaffNotification = require('../src/models/StaffNotification')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl
let hospA, hospB, deptA, docA, roomA, bedA, bedB
let docUser, recepUser, otherAdminUser
let docCookie, recepCookie, otherAdminCookie
let existingPatient

function signCookie(user) {
  const token = jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: '1h',
    issuer: 'careflow-hms',
    audience: 'careflow-users',
  })
  return `${process.env.COOKIE_NAME}=${token}`
}

async function api(route, { method = 'GET', cookie = '', body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}/api/v1${route}`, {
    method,
    headers: {
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

before(async () => {
  const target = resolveTestTarget()
  if (mongoose.connection.readyState === 0) await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)

  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `EMG Hosp A ${suffix}`, code: `EMGA-${suffix}`, isActive: true })
  hospB = await Hospital.create({ name: `EMG Hosp B ${suffix}`, code: `EMGB-${suffix}`, isActive: true })
  deptA = await Department.create({ hospital: hospA._id, name: 'Emergency', slug: `emg-${suffix.toLowerCase()}`, isActive: true })

  const pwd = '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234'
  docUser = await User.create({
    hospital: hospA._id, name: 'Dr. Emergency', email: `doc-emg-${suffix}@test.local`, password: pwd, role: 'doctor', employeeId: `ED-${suffix}`, isActive: true,
    permissionOverrides: { allow: ['emergency:view', 'emergency:create', 'emergency:triage', 'emergency:clinical', 'emergency:beds', 'emergency:dispose', 'emergency:mlc', 'emergency:reports'] },
  })
  recepUser = await User.create({ hospital: hospA._id, name: 'Reception EMG', email: `rec-emg-${suffix}@test.local`, password: pwd, role: 'receptionist', employeeId: `ER-${suffix}`, isActive: true })
  otherAdminUser = await User.create({ hospital: hospB._id, name: 'Other Admin', email: `oadm-emg-${suffix}@test.local`, password: pwd, role: 'hospital_admin', employeeId: `EO-${suffix}`, isActive: true })

  docA = await Doctor.create({
    hospital: hospA._id,
    user: docUser._id,
    doctorId: `DOC-EMG-${suffix}`,
    fullName: 'Dr. Emergency Lead',
    department: deptA._id,
    qualification: 'MBBS, MD',
    specialization: 'Emergency Medicine',
    experience: 8,
    mobile: '9876543210',
    consultationFees: 600,
    isActive: true,
  })

  docCookie = signCookie(docUser)
  recepCookie = signCookie(recepUser)
  otherAdminCookie = signCookie(otherAdminUser)

  existingPatient = await Patient.create({
    hospital: hospA._id,
    patientId: `HMS-2099-${crypto.randomInt(100000, 999999)}`,
    fullName: 'Confirmed Existing Patient',
    age: 45,
    gender: 'male',
    mobile: '9876500001',
    isActive: true,
  })

  roomA = await Room.create({ hospital: hospA._id, roomNumber: `ER-${suffix}`, category: 'emergency', floor: 'G', capacity: 2, perDayCharge: 1500, isActive: true })
  bedA = await Bed.create({ hospital: hospA._id, room: roomA._id, category: 'emergency', bedNumber: `ER-B1-${suffix}`, status: 'available', isActive: true })
  bedB = await Bed.create({ hospital: hospA._id, room: roomA._id, category: 'emergency', bedNumber: `ER-B2-${suffix}`, status: 'available', isActive: true })

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`
      resolve()
    })
  })
})

after(async () => {
  const hIds = [hospA?._id, hospB?._id].filter(Boolean)
  if (hIds.length) {
    await Promise.all([
      EmergencyCase.deleteMany({ hospital: { $in: hIds } }),
      Admission.deleteMany({ hospital: { $in: hIds } }),
      Bed.deleteMany({ hospital: { $in: hIds } }),
      Room.deleteMany({ hospital: { $in: hIds } }),
      Patient.deleteMany({ hospital: { $in: hIds } }),
      Doctor.deleteMany({ hospital: { $in: hIds } }),
      Department.deleteMany({ hospital: { $in: hIds } }),
      User.deleteMany({ hospital: { $in: hIds } }),
      AuditLog.deleteMany({ hospital: { $in: hIds } }),
      StaffNotification.deleteMany({ hospital: { $in: hIds } }),
      Hospital.deleteMany({ _id: { $in: hIds } }),
    ])
  }
  if (server) await new Promise((resolve) => server.close(resolve))
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
})

test('Phase 41F.1: complete Emergency & Casualty workflow, RBAC, concurrency, reconciliation, MLC, IPD conversion & reports', async () => {
  // 1. Register unidentified/unconscious patient without OTP or advance payment + idempotency
  const idemKey = `emg-idem-${crypto.randomBytes(4).toString('hex')}`
  const reg1 = await api('/emergency/cases', {
    method: 'POST',
    cookie: recepCookie,
    headers: { 'Idempotency-Key': idemKey },
    body: {
      isUnidentifiedPatient: true,
      temporaryIdentityLabel: 'Unknown Male ~40y',
      arrivalMode: 'ambulance',
      emergencyCategory: 'trauma',
      presentingComplaint: 'Road traffic accident, unconscious',
      isMlc: true,
      mlcReference: 'MLC-2026-001',
    },
  })
  assert.equal(reg1.status, 201)
  const ec1 = reg1.data.data.emergencyCase
  assert.match(ec1.caseNumber, /^EMG-\d{4}-\d{6}$/)
  assert.equal(ec1.isUnidentifiedPatient, true)
  // MLC details MUST be stripped for receptionist lacking emergency:mlc
  assert.equal(ec1.mlc, undefined)

  // Duplicate Idempotency-Key returns same case
  const regDup = await api('/emergency/cases', {
    method: 'POST',
    cookie: recepCookie,
    headers: { 'Idempotency-Key': idemKey },
    body: { isUnidentifiedPatient: true, presentingComplaint: 'Road traffic accident, unconscious' },
  })
  assert.equal(regDup.status, 200)
  assert.equal(regDup.data.duplicate, true)
  assert.equal(regDup.data.data.emergencyCase.caseNumber, ec1.caseNumber)

  // 2. Cross-hospital access rejected (404)
  const crossHosp = await api(`/emergency/cases/${ec1.caseNumber}`, { cookie: otherAdminCookie })
  assert.equal(crossHosp.status, 404)

  // 3. Unauthorized triage rejected (receptionist lacks emergency:triage)
  const unauthTriage = await api(`/emergency/cases/${ec1._id}/triage`, {
    method: 'POST',
    cookie: recepCookie,
    body: { priority: 'immediate', observations: 'Should be blocked' },
  })
  assert.equal(unauthTriage.status, 403)

  // 4. Unauthorized MLC update rejected (receptionist lacks emergency:mlc)
  const unauthMlc = await api(`/emergency/cases/${ec1._id}/mlc`, {
    method: 'PATCH',
    cookie: recepCookie,
    body: { policeNotified: true },
  })
  assert.equal(unauthMlc.status, 403)

  // 5. Clinician-led initial triage + reassessment preserves full append-only history
  const tri1 = await api(`/emergency/cases/${ec1._id}/triage`, {
    method: 'POST',
    cookie: docCookie,
    body: {
      priority: 'very_urgent',
      observations: 'GCS 11, laceration on forehead',
      vitals: { bpSystolic: 100, bpDiastolic: 65, pulse: 112, spo2: 94 },
    },
  })
  assert.equal(tri1.status, 201)
  assert.equal(tri1.data.data.emergencyCase.triagePriority, 'very_urgent')
  assert.equal(tri1.data.data.emergencyCase.status, 'triaged')

  // Changing priority without reason rejected (400)
  const badReassess = await api(`/emergency/cases/${ec1._id}/triage`, {
    method: 'POST',
    cookie: docCookie,
    body: { priority: 'immediate', observations: 'SpO2 dropping' },
  })
  assert.equal(badReassess.status, 400)

  const tri2 = await api(`/emergency/cases/${ec1._id}/triage`, {
    method: 'POST',
    cookie: docCookie,
    body: { priority: 'immediate', changeReason: 'Acute desaturation', observations: 'Airway intervention required' },
  })
  assert.equal(tri2.status, 201)
  assert.equal(tri2.data.data.emergencyCase.triageHistory.length, 2)

  // 6. Invalid status transition rejected (409) & non-clinician cannot finalize outcome (403)
  const badStatus = await api(`/emergency/cases/${ec1._id}/status`, {
    method: 'PATCH',
    cookie: docCookie,
    body: { status: 'closed' },
  })
  assert.equal(badStatus.status, 409)

  const unauthDispose = await api(`/emergency/cases/${ec1._id}/status`, {
    method: 'PATCH',
    cookie: recepCookie,
    body: { status: 'discharged' },
  })
  assert.equal(unauthDispose.status, 403)

  // 7. Identity reconciliation: temporary -> confirmed patient succeeds; second reconciliation blocked (409)
  const recOk = await api(`/emergency/cases/${ec1._id}/reconcile-identity`, {
    method: 'POST',
    cookie: recepCookie,
    body: { targetPatientId: existingPatient.patientId, reason: 'Confirmed via family ID card' },
  })
  assert.equal(recOk.status, 200)
  assert.equal(recOk.data.data.emergencyCase.isUnidentifiedPatient, false)

  const recAgain = await api(`/emergency/cases/${ec1._id}/reconcile-identity`, {
    method: 'POST',
    cookie: recepCookie,
    body: { targetPatientId: existingPatient.patientId, reason: 'Attempt accidental merge' },
  })
  assert.equal(recAgain.status, 409)

  // 8. Register second case and test concurrent emergency bed allocation (one 200, one 409)
  const reg2 = await api('/emergency/cases', {
    method: 'POST',
    cookie: docCookie,
    body: {
      patientName: 'Walk-in Cardiac Patient',
      mobile: '9876500002',
      arrivalMode: 'walk_in',
      emergencyCategory: 'cardiac',
      presentingComplaint: 'Acute chest pain',
    },
  })
  assert.equal(reg2.status, 201)
  const ec2 = reg2.data.data.emergencyCase

  const [alloc1, alloc2] = await Promise.all([
    api(`/emergency/cases/${ec1._id}/allocate-bed`, { method: 'POST', cookie: docCookie, body: { bedId: String(bedA._id) } }),
    api(`/emergency/cases/${ec2._id}/allocate-bed`, { method: 'POST', cookie: docCookie, body: { bedId: String(bedA._id) } }),
  ])
  const allocStatuses = [alloc1.status, alloc2.status].sort()
  assert.deepEqual(allocStatuses, [200, 409])

  // 9. Authorized MLC update by doctor succeeds
  const mlcOk = await api(`/emergency/cases/${ec1._id}/mlc`, {
    method: 'PATCH',
    cookie: docCookie,
    body: { policeNotified: true, policeNotificationRef: 'GD-2026-88', note: 'Intimation logged by duty doctor' },
  })
  assert.equal(mlcOk.status, 200)
  assert.equal(mlcOk.data.data.emergencyCase.mlc.policeNotified, true)

  // 10. Emergency-to-IPD conversion + duplicate admission prevention
  const conv = await api(`/emergency/cases/${ec1._id}/convert-to-admission`, {
    method: 'POST',
    cookie: docCookie,
    body: { preferredCategory: 'emergency' },
  })
  assert.equal(conv.status, 201)
  assert.ok(conv.data.data.admission.admissionId)

  const convDup = await api(`/emergency/cases/${ec1._id}/convert-to-admission`, {
    method: 'POST',
    cookie: docCookie,
    body: { preferredCategory: 'emergency' },
  })
  assert.equal(convDup.status, 409)

  // 11. Finalized clinical record blocks silent overwrite (409) and requires amendment reason
  const overwriteBlocked = await api(`/emergency/cases/${ec1._id}/clinical`, {
    method: 'PATCH',
    cookie: docCookie,
    body: { treatmentPlan: 'Silent overwrite attempt' },
  })
  assert.equal(overwriteBlocked.status, 409)

  const amendNoReason = await api(`/emergency/cases/${ec1._id}/notes`, {
    method: 'POST',
    cookie: docCookie,
    body: { content: 'Addendum note without reason' },
  })
  assert.equal(amendNoReason.status, 400)

  const amendOk = await api(`/emergency/cases/${ec1._id}/notes`, {
    method: 'POST',
    cookie: docCookie,
    body: { content: 'Clarified tetanus booster administered', amendmentReason: 'Late nursing chart entry' },
  })
  assert.equal(amendOk.status, 201)

  // 12. Summary & authoritative aggregation reports return real counts
  const sumRes = await api('/emergency/summary', { cookie: docCookie })
  assert.equal(sumRes.status, 200)
  assert.equal(sumRes.data.data.activeCases, 1)
  assert.equal(sumRes.data.data.completedCases, 1)

  const repRes = await api('/emergency/reports', { cookie: docCookie })
  assert.equal(repRes.status, 200)
  assert.equal(repRes.data.data.totalCases, 2)

  // 13. Non-blocking canonical billing summary reuses Payment/TestBooking without duplicate ledger
  const billRes = await api(`/emergency/cases/${ec1._id}/billing-summary`, { cookie: docCookie })
  assert.equal(billRes.status, 200)
  assert.equal(billRes.data.data.careBlockedByPayment, false)
  assert.equal(billRes.data.data.caseNumber, ec1.caseNumber)
})
