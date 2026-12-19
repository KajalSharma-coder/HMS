const { test } = require('node:test')
const assert = require('node:assert/strict')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-phase41b-secret-key-minimum-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const User = require('../src/models/User')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Hospital = require('../src/models/Hospital')
const mongoose = require('mongoose')
const TestBooking = require('../src/models/TestBooking')
const Admission = require('../src/models/Admission')
const { Prescription, Dispensing, DispensingEvent, StockBatch, Medicine, StockMovement } = require('../src/models/Operations')
const { requirePatientPortal } = require('../src/middleware/patientPortal')

async function withServer(run) {
  const server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  try {
    await run(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function makeChain(result) {
  const chain = {
    select: () => chain,
    populate: () => chain,
    sort: () => chain,
    limit: () => chain,
    session: () => chain,
    lean: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  }
  return chain
}

test('CF-AUDIT-001: doctor lab booking search composes $and without overwriting doctor access $or', async (t) => {
  const doctorUserId = '650000000000000000000011'
  const doctorProfileId = '650000000000000000000012'
  const hospitalId = '650000000000000000000001'
  const staffToken = jwt.sign(
    { sub: doctorUserId, authVersion: 0 },
    process.env.JWT_SECRET,
    { expiresIn: '15m', issuer: 'careflow-hms' }
  )

  t.mock.method(User, 'findById', () =>
    makeChain({
      _id: doctorUserId,
      role: 'doctor',
      isActive: true,
      authVersion: 0,
      hospital: { _id: hospitalId, name: 'Test Hospital', code: 'TH', isActive: true, settings: { modules: {} } },
    })
  )
  t.mock.method(Doctor, 'findOne', () => makeChain({ _id: doctorProfileId }))

  const Appointment = require('../src/models/Appointment')
  t.mock.method(Appointment, 'distinct', async () => ['650000000000000000000099'])
  t.mock.method(Patient, 'find', () => makeChain([{ _id: '650000000000000000000088' }]))

  let capturedFilter = null
  t.mock.method(TestBooking, 'find', (filter) => {
    capturedFilter = filter
    return makeChain([])
  })

  await withServer(async (base) => {
    const res = await fetch(`${base}/api/v1/tests/bookings?search=Riya`, {
      headers: { Cookie: `${process.env.COOKIE_NAME}=${staffToken}` },
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.success, true)
  })

  assert.ok(capturedFilter, 'TestBooking.find should receive a filter')
  assert.ok(Array.isArray(capturedFilter.$or), 'Doctor authorization $or must remain intact')
  assert.ok(Array.isArray(capturedFilter.$and), 'Search condition must be composed via $and')
  assert.equal(capturedFilter.$and.length, 1)
  assert.ok(Array.isArray(capturedFilter.$and[0].$or), 'Search $or must live inside $and')
})

test('CF-AUDIT-002: legacy unverified portal registration endpoint is disabled with 403 OTP_VERIFICATION_REQUIRED', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/v1/public/hospitals/demo-hospital/patients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Test Patient',
        age: 30,
        gender: 'female',
        mobile: '9876543210',
      }),
    })
    assert.equal(res.status, 403)
    const body = await res.json()
    assert.equal(body.success, false)
    assert.equal(body.code, 'OTP_VERIFICATION_REQUIRED')
  })
})

test('CF-AUDIT-003: cookie-authenticated mutating requests require valid Origin/Referer; Bearer and webhooks remain allowed', async () => {
  const staffToken = jwt.sign(
    { sub: '650000000000000000000011', authVersion: 0 },
    process.env.JWT_SECRET,
    { expiresIn: '15m', issuer: 'careflow-hms' }
  )

  await withServer(async (base) => {
    const noOrigin = await fetch(`${base}/api/v1/patients`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${process.env.COOKIE_NAME}=${staffToken}`,
      },
      body: JSON.stringify({ fullName: 'CSRF Test' }),
    })
    assert.equal(noOrigin.status, 403)

    const badReferer = await fetch(`${base}/api/v1/patients`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'not-a-valid-url',
        Cookie: `${process.env.COOKIE_NAME}=${staffToken}`,
      },
      body: JSON.stringify({ fullName: 'CSRF Test' }),
    })
    assert.equal(badReferer.status, 403)

    const evilReferer = await fetch(`${base}/api/v1/patients`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'https://evil.example/attack',
        Cookie: `${process.env.COOKIE_NAME}=${staffToken}`,
      },
      body: JSON.stringify({ fullName: 'CSRF Test' }),
    })
    assert.equal(evilReferer.status, 403)

    // Bearer-only public portal mutation without Origin should reach auth (401), not CSRF (403)
    const bearerOnly = await fetch(`${base}/api/v1/public/hospitals/demo/patients/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid-token',
      },
      body: JSON.stringify({ currentPassword: 'old', newPassword: 'newpassword123' }),
    })
    assert.equal(bearerOnly.status, 401)
  })
})

test('CF-AUDIT-005: staff JWT rejects wrong issuer/alg and patient portal JWT enforces authVersion', async (t) => {
  const wrongIssuer = jwt.sign(
    { sub: '650000000000000000000011', authVersion: 0 },
    process.env.JWT_SECRET,
    { expiresIn: '15m', issuer: 'wrong-issuer' }
  )
  const unsignedHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const unsignedPayload = Buffer.from(JSON.stringify({ sub: '650000000000000000000011', iss: 'careflow-hms' })).toString('base64url')
  const algNoneToken = `${unsignedHeader}.${unsignedPayload}.`

  await withServer(async (base) => {
    const r1 = await fetch(`${base}/api/v1/dashboard/stats`, {
      headers: { Cookie: `${process.env.COOKIE_NAME}=${wrongIssuer}` },
    })
    assert.equal(r1.status, 401)

    const r2 = await fetch(`${base}/api/v1/dashboard/stats`, {
      headers: { Cookie: `${process.env.COOKIE_NAME}=${algNoneToken}` },
    })
    assert.equal(r2.status, 401)
  })

  const patientId = '650000000000000000000021'
  const hospitalId = '650000000000000000000001'
  t.mock.method(Patient, 'findOne', () => makeChain({ _id: patientId, hospital: hospitalId, authVersion: 2 }))
  t.mock.method(Hospital, 'findOne', () => makeChain({ _id: hospitalId }))

  const staleToken = jwt.sign(
    { sub: patientId, hospital: hospitalId, authVersion: 1 },
    process.env.JWT_SECRET,
    { expiresIn: '15m', issuer: 'careflow-hms', audience: 'hms-patient-portal' }
  )
  const reqStale = {
    params: { slug: 'demo' },
    get: (h) => (h.toLowerCase() === 'authorization' ? `Bearer ${staleToken}` : ''),
  }
  let statusCode = null
  let jsonBody = null
  const resStale = {
    status(code) { statusCode = code; return this },
    json(body) { jsonBody = body; return this },
  }
  let nextCalled = false
  await requirePatientPortal(reqStale, resStale, () => { nextCalled = true })
  assert.equal(nextCalled, false)
  assert.equal(statusCode, 401)
  assert.match(jsonBody.message, /Session expired/i)

  const freshToken = jwt.sign(
    { sub: patientId, hospital: hospitalId, authVersion: 2 },
    process.env.JWT_SECRET,
    { expiresIn: '15m', issuer: 'careflow-hms', audience: 'hms-patient-portal' }
  )
  const reqFresh = {
    params: { slug: 'demo' },
    get: (h) => (h.toLowerCase() === 'authorization' ? `Bearer ${freshToken}` : ''),
  }
  let freshNext = false
  await requirePatientPortal(reqFresh, resStale, () => { freshNext = true })
  assert.equal(freshNext, true)
  assert.equal(String(reqFresh.patientPortal.patientId), patientId)
})

test('CF-AUDIT-006: global sanitizer blocks NoSQL $ operators and prototype pollution keys', async () => {
  await withServer(async (base) => {
    const queryAttack = await fetch(`${base}/api/v1/health?filter%5B%24ne%5D=1`)
    assert.equal(queryAttack.status, 400)

    const bodyAttack = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: { $ne: '' }, password: 'secret' }),
    })
    assert.equal(bodyAttack.status, 400)

    const protoAttack = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"__proto__":{"polluted":true},"email":"a@b.com","password":"secret"}',
    })
    assert.equal(protoAttack.status, 400)
    assert.equal(({}).polluted, undefined)
  })
})

test('CF-AUDIT-004: pharmacy dispensing rejects unowned or inactive admissionId', async (t) => {
  const pharmacistId = '650000000000000000000031'
  const hospitalId = '650000000000000000000001'
  const patientId = '650000000000000000000041'
  const prescriptionId = '650000000000000000000051'
  const medicineId = '650000000000000000000061'
  const otherAdmissionId = '650000000000000000000071'

  const staffToken = jwt.sign(
    { sub: pharmacistId, authVersion: 0 },
    process.env.JWT_SECRET,
    { expiresIn: '15m', issuer: 'careflow-hms' }
  )

  t.mock.method(User, 'findById', () =>
    makeChain({
      _id: pharmacistId,
      role: 'pharmacist',
      isActive: true,
      authVersion: 0,
      hospital: { _id: hospitalId, name: 'Test Hospital', code: 'TH', isActive: true, settings: { modules: {} } },
    })
  )

  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (fn) => fn({}),
    endSession: async () => {},
  }))

  t.mock.method(DispensingEvent, 'findOne', () => makeChain(null))
  const prescriptionDoc = {
    _id: prescriptionId,
    hospital: hospitalId,
    patient: patientId,
    status: 'finalized',
    items: [{ medicine: medicineId, medicineName: 'Paracetamol', quantity: 2 }],
  }
  t.mock.method(Prescription, 'findOne', () => makeChain(prescriptionDoc))
  t.mock.method(Prescription, 'findOneAndUpdate', () => makeChain(prescriptionDoc))
  t.mock.method(DispensingEvent, 'find', () => makeChain([]))
  t.mock.method(Dispensing, 'find', () => makeChain([]))
  t.mock.method(StockBatch, 'find', () =>
    makeChain([{ _id: '650000000000000000000081', medicine: medicineId, warehouse: '650000000000000000000082', batchNumber: 'B1', expiryDate: new Date(Date.now() + 86400000), availableQuantity: 10 }])
  )
  t.mock.method(StockBatch, 'findOneAndUpdate', async () => ({ _id: '650000000000000000000081', availableQuantity: 8 }))
  t.mock.method(StockMovement, 'create', async () => ([{}]))
  t.mock.method(Medicine, 'findOne', () => makeChain({ _id: medicineId, name: 'Paracetamol', sellingPrice: 10, taxRate: 0 }))
  t.mock.method(Admission, 'findOne', () => makeChain(null))

  await withServer(async (base) => {
    const res = await fetch(`${base}/api/v1/operations/dispensings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'Idempotency-Key': 'test-idem-41b-004',
        Cookie: `${process.env.COOKIE_NAME}=${staffToken}`,
      },
      body: JSON.stringify({
        prescriptionId,
        admissionId: otherAdmissionId,
        items: [{ medicine: medicineId, quantity: 1 }],
      }),
    })
    assert.equal(res.status, 404)
    const body = await res.json()
    assert.match(body.message, /admission not found/i)
  })
})

