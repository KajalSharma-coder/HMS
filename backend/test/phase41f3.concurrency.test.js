const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f3-conc-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const { OperationTheatre, SurgicalProcedure, SurgeryCase } = require('../src/models/OperationTheatre')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospital, admin, surgeon, anaes, nurse, patient, otA, otB, proc, adminCookie

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body) {
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
}

async function makeCase(extra = {}) {
  const r = await api('POST', '/api/v1/ot/cases', {
    patient: String(patient._id),
    procedureId: String(proc._id),
    clinicalIndication: 'Cross-theatre concurrency test',
    ...extra,
  })
  assert.equal(r.status, 201)
  return r.json.data.surgeryCase._id
}

before(async () => {
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)
  for (const m of [OperationTheatre, SurgicalProcedure, SurgeryCase]) await m.createIndexes()

  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospital = await Hospital.create({ name: `OT Conc ${tag}`, code: `OTC-${tag}`, email: `otc-${tag}@test.local`, publicSlug: `otc-${tag.toLowerCase()}`, isActive: true })
  admin = await User.create({ name: 'OT Conc Admin', email: `otc-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospital._id, isActive: true })
  surgeon = await User.create({ name: 'Dr Shared Surgeon', email: `otc-surg-${tag}@test.local`, password: 'StrongPassword123!', role: 'doctor', hospital: hospital._id, isActive: true })
  anaes = await User.create({ name: 'Dr Shared Anaes', email: `otc-anaes-${tag}@test.local`, password: 'StrongPassword123!', role: 'doctor', hospital: hospital._id, isActive: true })
  nurse = await User.create({ name: 'Shared Scrub Nurse', email: `otc-nrs-${tag}@test.local`, password: 'StrongPassword123!', role: 'nursing_staff', hospital: hospital._id, isActive: true })
  patient = await Patient.create({ hospital: hospital._id, patientId: `HMS-OTC-${tag}`, fullName: 'Conc Patient', mobile: `96${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'male', age: 38, isActive: true })
  adminCookie = cookieFor(admin)

  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`

  otA = (await api('POST', '/api/v1/ot/theatres', { theatreCode: 'OT-A', name: 'Theatre A' })).json.data.theatre
  otB = (await api('POST', '/api/v1/ot/theatres', { theatreCode: 'OT-B', name: 'Theatre B' })).json.data.theatre
  proc = (await api('POST', '/api/v1/ot/procedures', { code: 'CONC-P', name: 'Concurrency Procedure', chargePaise: 100000 })).json.data.procedure
})

after(async () => {
  if (server) await new Promise((r) => server.close(r))
  if (hospital) {
    const f = { hospital: hospital._id }
    await Promise.all([SurgeryCase.deleteMany(f), OperationTheatre.deleteMany(f), SurgicalProcedure.deleteMany(f), Patient.deleteMany(f), User.deleteMany(f), Hospital.deleteOne({ _id: hospital._id })])
  }
  await mongoose.disconnect()
})

test('Cross-theatre concurrent scheduling blocks double-booking of shared surgeon', async () => {
  const c1 = await makeCase({ operatingSurgeonId: String(surgeon._id) })
  const c2 = await makeCase({ operatingSurgeonId: String(surgeon._id) })
  const [r1, r2] = await Promise.all([
    api('POST', `/api/v1/ot/cases/${c1}/schedule`, { theatreId: otA._id, scheduledStart: '2027-01-10T09:00:00Z', durationMinutes: 60 }),
    api('POST', `/api/v1/ot/cases/${c2}/schedule`, { theatreId: otB._id, scheduledStart: '2027-01-10T09:30:00Z', durationMinutes: 60 }),
  ])
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409])
})

test('Cross-theatre concurrent scheduling blocks double-booking of shared anaesthetist', async () => {
  const c1 = await makeCase()
  const c2 = await makeCase()
  assert.equal((await api('POST', `/api/v1/ot/cases/${c1}/team`, { userId: String(anaes._id), role: 'anaesthetist' })).status, 201)
  assert.equal((await api('POST', `/api/v1/ot/cases/${c2}/team`, { userId: String(anaes._id), role: 'anaesthetist' })).status, 201)
  const [r1, r2] = await Promise.all([
    api('POST', `/api/v1/ot/cases/${c1}/schedule`, { theatreId: otA._id, scheduledStart: '2027-01-11T09:00:00Z', durationMinutes: 60 }),
    api('POST', `/api/v1/ot/cases/${c2}/schedule`, { theatreId: otB._id, scheduledStart: '2027-01-11T09:15:00Z', durationMinutes: 60 }),
  ])
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409])
})

test('Cross-theatre concurrent scheduling blocks double-booking of shared nurse', async () => {
  const c1 = await makeCase()
  const c2 = await makeCase()
  assert.equal((await api('POST', `/api/v1/ot/cases/${c1}/team`, { userId: String(nurse._id), role: 'scrub_nurse' })).status, 201)
  assert.equal((await api('POST', `/api/v1/ot/cases/${c2}/team`, { userId: String(nurse._id), role: 'scrub_nurse' })).status, 201)
  const [r1, r2] = await Promise.all([
    api('POST', `/api/v1/ot/cases/${c1}/schedule`, { theatreId: otA._id, scheduledStart: '2027-01-12T09:00:00Z', durationMinutes: 60 }),
    api('POST', `/api/v1/ot/cases/${c2}/schedule`, { theatreId: otB._id, scheduledStart: '2027-01-12T09:20:00Z', durationMinutes: 60 }),
  ])
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409])
})

test('Cross-theatre concurrent scheduling blocks double-booking of exclusive equipment', async () => {
  const c1 = await makeCase()
  const c2 = await makeCase()
  const [r1, r2] = await Promise.all([
    api('POST', `/api/v1/ot/cases/${c1}/schedule`, { theatreId: otA._id, scheduledStart: '2027-01-13T09:00:00Z', durationMinutes: 60, exclusiveEquipment: ['C-ARM-01'] }),
    api('POST', `/api/v1/ot/cases/${c2}/schedule`, { theatreId: otB._id, scheduledStart: '2027-01-13T09:30:00Z', durationMinutes: 60, exclusiveEquipment: ['c-arm-01'] }),
  ])
  assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409])
})

test('Concurrent team reassignment onto two overlapping scheduled cases across different theatres rejects second assignment', async () => {
  const c1 = await makeCase()
  const c2 = await makeCase()
  assert.equal((await api('POST', `/api/v1/ot/cases/${c1}/schedule`, { theatreId: otA._id, scheduledStart: '2027-01-14T09:00:00Z', durationMinutes: 60 })).status, 200)
  assert.equal((await api('POST', `/api/v1/ot/cases/${c2}/schedule`, { theatreId: otB._id, scheduledStart: '2027-01-14T09:30:00Z', durationMinutes: 60 })).status, 200)

  const [t1, t2] = await Promise.all([
    api('POST', `/api/v1/ot/cases/${c1}/team`, { userId: String(anaes._id), role: 'anaesthetist' }),
    api('POST', `/api/v1/ot/cases/${c2}/team`, { userId: String(anaes._id), role: 'anaesthetist' }),
  ])
  assert.deepEqual([t1.status, t2.status].sort((a, b) => a - b), [201, 409])
})

