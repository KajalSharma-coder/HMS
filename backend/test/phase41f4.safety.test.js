const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f4-safety-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const CustomRole = require('../src/models/CustomRole')
const Patient = require('../src/models/Patient')
const { BloodBankConfig, BloodDonor, BloodDonation, BloodUnit, BloodBankRequest, BloodTransfusion, BloodRecall } = require('../src/models/BloodBank')
const AuditLog = require('../src/models/AuditLog')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospA, hospB, adminA, adminB, techOnly, p1, p2, donor, cAdmA, cAdmB, cTech

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body, cookie = cAdmA) {
  const resp = await fetch(`${baseUrl}${path}`, { method, headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
}

async function makeDonationAndUnit(componentType = 'packed_rbc', expiresInMs = 30 * 86400_000, release = true) {
  const bag = `BAG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
  const don = (await api('POST', '/api/v1/blood-bank/donations', { donorId: String(donor._id), containerId: bag, volumeMl: 450, bloodGroup: 'O+' })).json.data.donation
  const unit = (await api('POST', `/api/v1/blood-bank/donations/${don._id}/components`, { componentType, volumeMl: 280, expiresAt: new Date(Date.now() + expiresInMs).toISOString() })).json.data.unit
  if (release) {
    const tests = ['blood_grouping', 'hiv', 'hbv', 'hcv', 'syphilis', 'malaria'].map((t) => ({ testName: t, result: 'negative' }))
    await api('POST', `/api/v1/blood-bank/donations/${don._id}/screen`, { results: tests })
    await api('POST', `/api/v1/blood-bank/units/${unit._id}/release`, {})
  }
  return { don, unit }
}

before(async () => {
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)
  for (const m of [BloodBankConfig, BloodDonor, BloodDonation, BloodUnit, BloodBankRequest, BloodTransfusion, BloodRecall]) await m.createIndexes()

  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `BBS A ${tag}`, code: `BBSA-${tag}`, email: `bbsa-${tag}@test.local`, publicSlug: `bbsa-${tag.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `BBS B ${tag}`, code: `BBSB-${tag}`, email: `bbsb-${tag}@test.local`, publicSlug: `bbsb-${tag.toLowerCase()}`, isActive: true })
  adminA = await User.create({ name: 'BBS Admin A', email: `bbsa-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  adminB = await User.create({ name: 'BBS Admin B', email: `bbsb-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospB._id, isActive: true })
  const issueOnlyRole = await CustomRole.create({ hospital: hospA._id, name: `IssueOnly ${tag}`, key: `issue_${tag.toLowerCase()}`, permissions: ['bloodbank:view', 'bloodbank:issue'], createdBy: adminA._id, updatedBy: adminA._id })
  techOnly = await User.create({ name: 'Issue Only Tech', email: `bbs-tech-${tag}@test.local`, password: 'StrongPassword123!', role: 'lab_staff', customRole: issueOnlyRole._id, hospital: hospA._id, isActive: true })
  cAdmA = cookieFor(adminA); cAdmB = cookieFor(adminB); cTech = cookieFor(techOnly)

  p1 = await Patient.create({ hospital: hospA._id, patientId: `HMS-S1-${tag}`, fullName: 'Safety P1', mobile: `91${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'male', age: 30, isActive: true })
  p2 = await Patient.create({ hospital: hospA._id, patientId: `HMS-S2-${tag}`, fullName: 'Safety P2', mobile: `92${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'female', age: 32, isActive: true })

  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`

  donor = (await api('POST', '/api/v1/blood-bank/donors', { fullName: 'Safety Donor', mobile: `93${Math.floor(10000000 + Math.random() * 89999999)}`, bloodGroup: 'O+', age: 27, consentRecorded: true })).json.data.donor
  await api('POST', `/api/v1/blood-bank/donors/${donor._id}/assess`, { decision: 'eligible' })
})

after(async () => {
  if (server) await new Promise((r) => server.close(r))
  const ids = [hospA?._id, hospB?._id].filter(Boolean)
  if (ids.length) {
    const f = { hospital: { $in: ids } }
    await Promise.all([BloodRecall.deleteMany(f), BloodTransfusion.deleteMany(f), BloodBankRequest.deleteMany(f), BloodUnit.deleteMany(f), BloodDonation.deleteMany(f), BloodDonor.deleteMany(f), BloodBankConfig.deleteMany(f), Patient.deleteMany(f), User.deleteMany(f), CustomRole.deleteMany(f), Hospital.deleteMany({ _id: { $in: ids } })])
  }
  await mongoose.disconnect()
})

test('1 & 2. Concurrent recall vs reservation and recall vs issuance never leave invalid DB state', async () => {
  const { unit: u1 } = await makeDonationAndUnit()
  const req1 = (await api('POST', '/api/v1/blood-bank/requests', { patient: String(p1._id), componentType: 'packed_rbc', quantity: 1, clinicalIndication: 'Anemia' })).json.data.request
  const [rc, rv] = await Promise.all([
    api('POST', '/api/v1/blood-bank/recalls', { scope: 'unit', targetUnitId: u1._id, reason: 'Contamination suspicion' }),
    api('POST', `/api/v1/blood-bank/units/${u1._id}/reserve`, { requestId: req1._id }),
  ])
  assert.equal(rc.status, 201)
  assert.ok([200, 409].includes(rv.status))
  const dbUnit1 = await BloodUnit.findById(u1._id).lean()
  assert.equal(dbUnit1.status, 'recalled')
  assert.equal(dbUnit1.reservation?.request || null, null)

  const { unit: u2 } = await makeDonationAndUnit()
  await api('POST', `/api/v1/blood-bank/requests/${req1._id}/compatibility`, { unitId: u2._id, patientBloodGroup: 'O+', patientSampleRef: 'S-2', crossmatchResult: 'compatible', verified: true })
  await Promise.all([
    api('POST', '/api/v1/blood-bank/recalls', { scope: 'unit', targetUnitId: u2._id, reason: 'Urgent recall during issue' }),
    api('POST', `/api/v1/blood-bank/units/${u2._id}/issue`, { requestId: req1._id }),
  ])
  const dbUnit2 = await BloodUnit.findById(u2._id).lean()
  assert.ok(['recalled', 'issued'].includes(dbUnit2.status))
  if (dbUnit2.status === 'issued') {
    const rec = await BloodRecall.findOne({ hospital: hospA._id, targetUnit: u2._id }).lean()
    assert.ok(rec.previouslyIssuedUnits.some((x) => String(x.unit) === String(u2._id)))
  }
})

test('3. Concurrent temperature excursion quarantine vs issuance enforces consistent final state', async () => {
  const { unit } = await makeDonationAndUnit()
  const req = (await api('POST', '/api/v1/blood-bank/requests', { patient: String(p1._id), componentType: 'packed_rbc', quantity: 1, clinicalIndication: 'GI bleed' })).json.data.request
  await api('POST', `/api/v1/blood-bank/requests/${req._id}/compatibility`, { unitId: unit._id, patientBloodGroup: 'O+', patientSampleRef: 'S-3', crossmatchResult: 'compatible', verified: true })
  await Promise.all([
    api('POST', `/api/v1/blood-bank/units/${unit._id}/excursion`, { recordedCondition: '12C fridge alarm', quarantine: true }),
    api('POST', `/api/v1/blood-bank/units/${unit._id}/issue`, { requestId: req._id }),
  ])
  const after = await BloodUnit.findById(unit._id).lean()
  assert.ok(['quarantined', 'issued'].includes(after.status))
  assert.ok(after.temperatureExcursions.length === 1)
})

test('4 & 9. Parent whole_blood vs child component separation conflict & donation-level recall restricts all children', async () => {
  const { don, unit: parent } = await makeDonationAndUnit('whole_blood')
  const req = (await api('POST', '/api/v1/blood-bank/requests', { patient: String(p1._id), componentType: 'whole_blood', quantity: 1, clinicalIndication: 'Hemorrhage' })).json.data.request
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${parent._id}/reserve`, { requestId: req._id })).status, 200)
  // Cannot separate child component once parent whole_blood is reserved
  const sep = await api('POST', `/api/v1/blood-bank/donations/${don._id}/components`, { componentType: 'packed_rbc', volumeMl: 250, expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString() })
  assert.equal(sep.status, 409)

  // Fresh donation with two children -> donation recall restricts ALL children
  const { don: don2, unit: c1 } = await makeDonationAndUnit('packed_rbc')
  const c2 = (await api('POST', `/api/v1/blood-bank/donations/${don2._id}/components`, { componentType: 'plasma_ffp', volumeMl: 200, expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString() })).json.data.unit
  assert.equal((await api('POST', '/api/v1/blood-bank/recalls', { scope: 'donation', targetDonationId: don2._id, reason: 'Donor screening callback' })).status, 201)
  assert.equal((await BloodUnit.findById(c1._id).lean()).status, 'recalled')
  assert.equal((await BloodUnit.findById(c2._id).lean()).status, 'recalled')
})

test('5, 6, 7, 8 & 10. Expiry, duplicate transfusion, wrong-patient compatibility, returned stays non-available, quantity cap & strict emergency release', async () => {
  // 5. Expired unit cannot be reserved or issued even if status was available
  const { unit: expUnit } = await makeDonationAndUnit('packed_rbc', -3600_000, false)
  const reqOne = (await api('POST', '/api/v1/blood-bank/requests', { patient: String(p1._id), componentType: 'packed_rbc', quantity: 1, clinicalIndication: 'Qty cap test' })).json.data.request
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${expUnit._id}/reserve`, { requestId: reqOne._id })).status, 409)
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${expUnit._id}/issue`, { requestId: reqOne._id })).status, 409)

  // 10. Concurrent reservation & issuance cannot exceed authorized request quantity (1)
  const { unit: a1 } = await makeDonationAndUnit()
  const { unit: a2 } = await makeDonationAndUnit()
  const [rv1, rv2] = await Promise.all([
    api('POST', `/api/v1/blood-bank/units/${a1._id}/reserve`, { requestId: reqOne._id }),
    api('POST', `/api/v1/blood-bank/units/${a2._id}/reserve`, { requestId: reqOne._id }),
  ])
  assert.deepEqual([rv1.status, rv2.status].sort((a, b) => a - b), [200, 409])
  const reservedUnit = rv1.status === 200 ? a1 : a2

  // 7. Wrong-patient & cross-hospital compatibility record rejection
  const reqP2 = (await api('POST', '/api/v1/blood-bank/requests', { patient: String(p2._id), componentType: 'packed_rbc', quantity: 1, clinicalIndication: 'Other patient' })).json.data.request
  assert.equal((await api('POST', `/api/v1/blood-bank/requests/${reqP2._id}/compatibility`, { unitId: reservedUnit._id, patientBloodGroup: 'O+', patientSampleRef: 'SX', crossmatchResult: 'compatible', verified: true })).status, 409)
  assert.equal((await api('POST', `/api/v1/blood-bank/requests/${reqP2._id}/compatibility`, { unitId: reservedUnit._id, patientBloodGroup: 'O+', patientSampleRef: 'SX', crossmatchResult: 'compatible', verified: true }, cAdmB)).status, 404)

  // 6 & 8. Issue -> concurrent duplicate transfusion strictly [201, 409]; returned stays 'returned'
  await api('POST', `/api/v1/blood-bank/requests/${reqOne._id}/compatibility`, { unitId: reservedUnit._id, patientBloodGroup: 'O+', patientSampleRef: 'S-OK', crossmatchResult: 'compatible', verified: true })
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${reservedUnit._id}/issue`, { requestId: reqOne._id })).status, 200)
  const [tx1, tx2] = await Promise.all([
    api('POST', '/api/v1/blood-bank/transfusions', { unitId: reservedUnit._id, requestId: reqOne._id, preAdministrationVerified: true }),
    api('POST', '/api/v1/blood-bank/transfusions', { unitId: reservedUnit._id, requestId: reqOne._id, preAdministrationVerified: true }),
  ])
  assert.deepEqual([tx1.status, tx2.status].sort((a, b) => a - b), [201, 409])
  assert.equal(await BloodTransfusion.countDocuments({ unit: reservedUnit._id }), 1)

  // Returned unit cannot automatically become available
  const { unit: retUnit } = await makeDonationAndUnit()
  await api('POST', `/api/v1/blood-bank/requests/${reqP2._id}/compatibility`, { unitId: retUnit._id, patientBloodGroup: 'O+', patientSampleRef: 'S-RET', crossmatchResult: 'compatible', verified: true })
  await api('POST', `/api/v1/blood-bank/units/${retUnit._id}/issue`, { requestId: reqP2._id })
  await api('POST', `/api/v1/blood-bank/units/${retUnit._id}/return`, { reason: 'Unused returned' })
  assert.equal((await BloodUnit.findById(retUnit._id).lean()).status, 'returned')
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${retUnit._id}/reserve`, { requestId: reqP2._id })).status, 409)

  // Emergency release strict policy verification
  const { unit: emgUnit } = await makeDonationAndUnit('packed_rbc', 20 * 86400_000, false)
  // Default disabled even with text reason
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${emgUnit._id}/issue`, { requestId: reqP2._id, emergencyRelease: true, emergencyReason: 'Long enough text reason alone must fail', outstandingChecks: 'Pending', clinicianAcknowledgement: true })).status, 403)
  // Enable config -> issue-only technician STILL denied (403)
  await api('PUT', '/api/v1/blood-bank/config', { emergencyReleaseEnabled: true, recordClinicalAcceptance: true })
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${emgUnit._id}/issue`, { requestId: reqP2._id, emergencyRelease: true, emergencyReason: 'Long enough text reason alone', outstandingChecks: 'Pending', clinicianAcknowledgement: true }, cTech)).status, 403)
  // Missing clinicianAcknowledgement or outstandingChecks -> 400 (even as authorized clinical doctor)
  const docRole = await CustomRole.create({ hospital: hospA._id, name: `BBMO-S-${Date.now()}`, key: `bbmos_${Date.now()}`, permissions: ['bloodbank:view', 'bloodbank:issue', 'bloodbank:release', 'bloodbank:assess'], createdBy: adminA._id, updatedBy: adminA._id })
  const clinicianDoc = await User.create({ name: 'Dr Clinician', email: `doc-s-${Date.now()}@test.local`, password: 'StrongPassword123!', role: 'doctor', customRole: docRole._id, hospital: hospA._id, isActive: true })
  const cDoc = cookieFor(clinicianDoc)

  // Admin (non-doctor) is rejected from clinical emergency release even when config enabled & checked
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${emgUnit._id}/issue`, { requestId: reqP2._id, emergencyRelease: true, emergencyReason: 'Life threatening bleed SOP', outstandingChecks: 'Pending', clinicianAcknowledgement: true }, cAdmA)).status, 403)
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${emgUnit._id}/issue`, { requestId: reqP2._id, emergencyRelease: true, emergencyReason: 'Life threatening bleed SOP' }, cDoc)).status, 400)

  // Authorized clinical doctor succeeds -> reconciliationPending=true -> audited reconciliation clears it
  const emgOk = await api('POST', `/api/v1/blood-bank/units/${emgUnit._id}/issue`, { requestId: reqP2._id, emergencyRelease: true, emergencyReason: 'Life threatening bleed SOP', outstandingChecks: 'Crossmatch pending', clinicianAcknowledgement: true }, cDoc)
  assert.equal(emgOk.status, 200)
  assert.equal((await BloodUnit.findById(emgUnit._id).lean()).issuedTo.reconciliationPending, true)
  const recOk = await api('POST', `/api/v1/blood-bank/units/${emgUnit._id}/reconcile-emergency`, { reconciliationNotes: 'Post-event crossmatch completed and verified' }, cDoc)
  assert.equal(recOk.status, 200)
  assert.equal((await BloodUnit.findById(emgUnit._id).lean()).issuedTo.reconciliationPending, false)
  assert.ok(await AuditLog.findOne({ hospital: hospA._id, action: 'bloodbank.emergency_release.reconcile', resourceId: String(emgUnit._id) }).lean())
})

test('Concurrent Promise.all parent whole_blood reserve/issue vs child component separation & clinical activation gate', async () => {
  // Concurrent reserve vs child separation sharing BloodDonation lock
  const { don: d1, unit: wb1 } = await makeDonationAndUnit('whole_blood')
  const rq1 = (await api('POST', '/api/v1/blood-bank/requests', { patient: String(p1._id), componentType: 'whole_blood', quantity: 1, clinicalIndication: 'Race test 1' })).json.data.request
  const [rv, sp1] = await Promise.all([
    api('POST', `/api/v1/blood-bank/units/${wb1._id}/reserve`, { requestId: rq1._id }),
    api('POST', `/api/v1/blood-bank/donations/${d1._id}/components`, { componentType: 'packed_rbc', volumeMl: 250, expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString() }),
  ])
  const pair1 = [rv.status === 200, sp1.status === 201].filter(Boolean).length
  assert.equal(pair1, 1, `Expected strictly one winner between reserve (${rv.status}) and separate (${sp1.status})`)

  // Concurrent issue vs child separation sharing BloodDonation lock
  const { don: d2, unit: wb2 } = await makeDonationAndUnit('whole_blood')
  const rq2 = (await api('POST', '/api/v1/blood-bank/requests', { patient: String(p1._id), componentType: 'whole_blood', quantity: 1, clinicalIndication: 'Race test 2' })).json.data.request
  await api('POST', `/api/v1/blood-bank/requests/${rq2._id}/compatibility`, { unitId: wb2._id, patientBloodGroup: 'O+', patientSampleRef: 'S-WB2', crossmatchResult: 'compatible', verified: true })
  const [is, sp2] = await Promise.all([
    api('POST', `/api/v1/blood-bank/units/${wb2._id}/issue`, { requestId: rq2._id }),
    api('POST', `/api/v1/blood-bank/donations/${d2._id}/components`, { componentType: 'plasma_ffp', volumeMl: 200, expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString() }),
  ])
  const pair2 = [is.status === 200, sp2.status === 201].filter(Boolean).length
  assert.equal(pair2, 1, `Expected strictly one winner between issue (${is.status}) and separate (${sp2.status})`)

  // Fail-closed clinical activation gate (independent of DB index readiness)
  process.env.BLOODBANK_ENFORCE_CLINICAL_GATE = 'true'
  try {
    await api('PUT', '/api/v1/blood-bank/config', { clinicalActivationEnabled: false })
    const blocked = await api('POST', '/api/v1/blood-bank/donations', { donorId: String(donor._id), containerId: `BAG-GATE-${Date.now()}`, volumeMl: 450 })
    assert.equal(blocked.status, 403)
    assert.equal(blocked.json.code, 'BLOODBANK_CLINICAL_ACTIVATION_REQUIRED')
  } finally {
    delete process.env.BLOODBANK_ENFORCE_CLINICAL_GATE
  }
})

