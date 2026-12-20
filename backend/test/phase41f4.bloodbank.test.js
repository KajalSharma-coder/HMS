const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f4-bb-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const { OperationTheatre, SurgicalProcedure, SurgeryCase } = require('../src/models/OperationTheatre')
const { BloodBankConfig, BloodDonor, BloodDonation, BloodUnit, BloodBankRequest, BloodTransfusion, BloodRecall } = require('../src/models/BloodBank')
const CustomRole = require('../src/models/CustomRole')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const { finalizeRefund } = require('../src/services/payments')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospA, hospB, adminA, adminB, patient1, patient2, scA, cAdmA, cAdmB

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body, cookie = cAdmA) {
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
}

before(async () => {
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)
  for (const m of [BloodBankConfig, BloodDonor, BloodDonation, BloodUnit, BloodBankRequest, BloodTransfusion, BloodRecall, OperationTheatre, SurgicalProcedure, SurgeryCase, Payment, Refund, Invoice, LedgerEntry]) {
    await m.createIndexes()
  }
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `BB A ${tag}`, code: `BBA-${tag}`, email: `bba-${tag}@test.local`, publicSlug: `bba-${tag.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `BB B ${tag}`, code: `BBB-${tag}`, email: `bbb-${tag}@test.local`, publicSlug: `bbb-${tag.toLowerCase()}`, isActive: true })
  adminA = await User.create({ name: 'BB Admin A', email: `bba-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  adminB = await User.create({ name: 'BB Admin B', email: `bbb-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospB._id, isActive: true })
  cAdmA = cookieFor(adminA)
  cAdmB = cookieFor(adminB)
  patient1 = await Patient.create({ hospital: hospA._id, patientId: `HMS-BB1-${tag}`, fullName: 'BB Patient 1', mobile: `97${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'male', age: 40, isActive: true })
  patient2 = await Patient.create({ hospital: hospA._id, patientId: `HMS-BB2-${tag}`, fullName: 'BB Patient 2', mobile: `98${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'female', age: 35, isActive: true })
  const proc = await SurgicalProcedure.create({ hospital: hospA._id, code: `BBP-${tag}`, name: 'Major Surgery', chargePaise: 500000 })
  scA = await SurgeryCase.create({ caseNumber: `OT-BB-${tag}`, hospital: hospA._id, patient: patient1._id, procedure: proc._id, procedureName: proc.name, clinicalIndication: 'Surgical bleeding risk', requestedBy: adminA._id })
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  if (server) await new Promise((r) => server.close(r))
  const ids = [hospA?._id, hospB?._id].filter(Boolean)
  if (ids.length) {
    const f = { hospital: { $in: ids } }
    await Promise.all([
      BloodRecall.deleteMany(f), BloodTransfusion.deleteMany(f), BloodBankRequest.deleteMany(f), BloodUnit.deleteMany(f),
      BloodDonation.deleteMany(f), BloodDonor.deleteMany(f), BloodBankConfig.deleteMany(f),
      SurgeryCase.deleteMany(f), SurgicalProcedure.deleteMany(f), OperationTheatre.deleteMany(f),
      Invoice.deleteMany(f), LedgerEntry.deleteMany(f), Refund.deleteMany(f), Payment.deleteMany(f),
      Patient.deleteMany(f), User.deleteMany(f), Hospital.deleteMany({ _id: { $in: ids } }),
    ])
  }
  await mongoose.disconnect()
})

test('Phase 41F.4: Blood Bank end-to-end traceability, quarantine, concurrency, recall, OT integration & billing', async () => {
  // 1. Donor + duplicate protection + eligibility required before collection
  const d1 = await api('POST', '/api/v1/blood-bank/donors', { fullName: 'Donor One', mobile: '9911223344', bloodGroup: 'O+', age: 29, consentRecorded: true })
  assert.equal(d1.status, 201)
  const donorId = d1.json.data.donor._id
  assert.equal((await api('POST', '/api/v1/blood-bank/donors', { fullName: 'Dup Donor', mobile: '9911223344' })).status, 409)
  assert.equal((await api('POST', '/api/v1/blood-bank/donations', { donorId, containerId: 'BAG-FAIL', volumeMl: 450 })).status, 409)
  assert.equal((await api('POST', `/api/v1/blood-bank/donors/${donorId}/assess`, { decision: 'eligible', observations: 'Authorized medical officer clearance' })).status, 200)

  // 2. Collection + component separation + duplicate component blocked
  const don = await api('POST', '/api/v1/blood-bank/donations', { donorId, containerId: 'BAG-001', volumeMl: 450, bloodGroup: 'O+' })
  assert.equal(don.status, 201)
  const donId = don.json.data.donation._id
  const futureExp = new Date(Date.now() + 30 * 86400_000).toISOString()
  const uRbc = await api('POST', `/api/v1/blood-bank/donations/${donId}/components`, { componentType: 'packed_rbc', volumeMl: 280, expiresAt: futureExp })
  assert.equal(uRbc.status, 201)
  const unitId = uRbc.json.data.unit._id
  assert.equal((await api('POST', `/api/v1/blood-bank/donations/${donId}/components`, { componentType: 'packed_rbc', volumeMl: 280, expiresAt: futureExp })).status, 409)
  const uFfp = await api('POST', `/api/v1/blood-bank/donations/${donId}/components`, { componentType: 'plasma_ffp', volumeMl: 200, expiresAt: futureExp })
  assert.equal(uFfp.status, 201)

  // Expired unit cannot be released
  const uExp = await api('POST', `/api/v1/blood-bank/donations/${donId}/components`, { componentType: 'platelets', volumeMl: 50, expiresAt: new Date(Date.now() - 86400_000).toISOString() })
  assert.equal(uExp.status, 201)

  // 3. Cannot release while screening pending; screen pass -> release succeeds
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${unitId}/release`, {})).status, 409)
  const tests = ['blood_grouping', 'hiv', 'hbv', 'hcv', 'syphilis', 'malaria'].map((t) => ({ testName: t, result: 'negative' }))
  assert.equal((await api('POST', `/api/v1/blood-bank/donations/${donId}/screen`, { results: tests })).status, 200)
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${uExp.json.data.unit._id}/release`, {})).status, 409)
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${unitId}/release`, {})).status, 200)
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${uFfp.json.data.unit._id}/release`, {})).status, 200)

  // 4. OT integration: request replaces SurgeryCase.bloodBankStub
  const r1 = await api('POST', '/api/v1/blood-bank/requests', { patient: String(patient1._id), sourceType: 'ot', surgeryCaseId: String(scA._id), componentType: 'packed_rbc', quantity: 1, urgency: 'urgent', clinicalIndication: 'Intra-op bleed', chargePaise: 300000 })
  assert.equal(r1.status, 201)
  const req1Id = r1.json.data.request._id
  const scCheck = await SurgeryCase.findById(scA._id).lean()
  assert.equal(scCheck.bloodBankStub.status, 'active_phase_41f4')

  const r2 = await api('POST', '/api/v1/blood-bank/requests', { patient: String(patient2._id), sourceType: 'emergency', componentType: 'packed_rbc', quantity: 1, urgency: 'emergency', clinicalIndication: 'Trauma' })
  assert.equal(r2.status, 201)
  const req2Id = r2.json.data.request._id

  // 5. Concurrent reservation of the SAME unit -> strictly [200, 409]
  const [res1, res2] = await Promise.all([
    api('POST', `/api/v1/blood-bank/units/${unitId}/reserve`, { requestId: req1Id }),
    api('POST', `/api/v1/blood-bank/units/${unitId}/reserve`, { requestId: req2Id }),
  ])
  assert.deepEqual([res1.status, res2.status].sort((a, b) => a - b), [200, 409])
  const winReqId = res1.status === 200 ? req1Id : req2Id
  const loseReqId = res1.status === 200 ? req2Id : req1Id

  // 6. Wrong-patient issue & missing crossmatch issue rejected
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${unitId}/issue`, { requestId: loseReqId })).status, 409)
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${unitId}/issue`, { requestId: winReqId })).status, 409)

  // Verified compatible crossmatch -> concurrent issue strictly [200, 409]
  assert.equal((await api('POST', `/api/v1/blood-bank/requests/${winReqId}/compatibility`, { unitId, patientBloodGroup: 'O+', patientSampleRef: 'SMP-1', crossmatchResult: 'compatible', verified: true })).status, 201)
  const [is1, is2] = await Promise.all([
    api('POST', `/api/v1/blood-bank/units/${unitId}/issue`, { requestId: winReqId, receivedBy: 'Nurse A' }),
    api('POST', `/api/v1/blood-bank/units/${unitId}/issue`, { requestId: winReqId, receivedBy: 'Nurse B' }),
  ])
  assert.deepEqual([is1.status, is2.status].sort((a, b) => a - b), [200, 409])

  // 7. Return stays non-available; controlled emergency release documented
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${unitId}/return`, { reason: 'Unused returned from OT' })).status, 200)
  assert.equal((await BloodUnit.findById(unitId).lean()).status, 'returned')

  // Transfusion + duplicate block + adverse reaction on FFP unit via controlled emergency release
  const ffpId = uFfp.json.data.unit._id
  // Emergency release MUST be disabled by default even with a text reason
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${ffpId}/issue`, { requestId: req2Id, emergencyRelease: true, emergencyReason: 'Life-threatening trauma hemorrhage per SOP' })).status, 403)
  // Explicitly record clinical/legal acceptance & enable emergency release for synthetic test
  assert.equal((await api('PUT', '/api/v1/blood-bank/config', { emergencyReleaseEnabled: true, emergencyReleaseSopRef: 'SOP-EMRG-001', recordClinicalAcceptance: true })).status, 200)
  const bbmoRole = await CustomRole.create({ hospital: hospA._id, name: `BBMO-${Date.now()}`, key: `bbmo_${Date.now()}`, permissions: ['bloodbank:view', 'bloodbank:issue', 'bloodbank:release', 'bloodbank:assess'], createdBy: adminA._id, updatedBy: adminA._id })
  const bbmo = await User.create({ name: 'Dr BBMO', email: `bbmo-${Date.now()}@test.local`, password: 'StrongPassword123!', role: 'doctor', customRole: bbmoRole._id, hospital: hospA._id, isActive: true })
  assert.equal((await api('POST', `/api/v1/blood-bank/units/${ffpId}/issue`, { requestId: req2Id, emergencyRelease: true, emergencyReason: 'Life-threatening trauma hemorrhage per SOP', outstandingChecks: 'Pending full crossmatch', clinicianAcknowledgement: true }, cookieFor(bbmo))).status, 200)
  const tx1 = await api('POST', '/api/v1/blood-bank/transfusions', { unitId: ffpId, requestId: req2Id, preAdministrationVerified: true })
  assert.equal(tx1.status, 201)
  assert.equal((await api('POST', '/api/v1/blood-bank/transfusions', { unitId: ffpId, requestId: req2Id, preAdministrationVerified: true })).status, 409)
  assert.equal((await api('POST', `/api/v1/blood-bank/transfusions/${tx1.json.data.transfusion._id}/reaction`, { description: 'Mild fever observed', actionsTaken: 'Stopped transfusion and alerted physician' })).status, 200)

  // 8. Donation-level recall updates non-transfused affected units to recalled
  const rec = await api('POST', '/api/v1/blood-bank/recalls', { scope: 'donation', targetDonationId: donId, reason: 'Post-donation donor callback notice' })
  assert.equal(rec.status, 201)
  assert.equal((await BloodUnit.findById(unitId).lean()).status, 'recalled')

  // 9. Canonical billing + partial refund + cross-hospital isolation
  const p1 = await api('POST', `/api/v1/blood-bank/requests/${req1Id}/record-payment`, { paymentMode: 'upi', amountPaise: 150000 })
  const p2 = await api('POST', `/api/v1/blood-bank/requests/${req1Id}/record-payment`, { paymentMode: 'cash', amountPaise: 150000 })
  assert.equal(p1.status, 201)
  assert.equal(p2.status, 201)
  assert.equal((await api('POST', `/api/v1/blood-bank/requests/${req1Id}/record-payment`, { paymentMode: 'cash', amountPaise: 50000 })).status, 409)
  const refDoc = await Refund.create({ refundId: `REF-BB-${crypto.randomBytes(2).toString('hex').toUpperCase()}`, hospital: hospA._id, payment: p2.json.data.payment._id, amountPaise: 150000, reason: 'Unused unit refund', status: 'approved', requestedBy: adminA._id, approvedBy: adminA._id })
  await finalizeRefund(refDoc, `GW-BB-${Date.now()}`, 'test')
  const bill = await api('GET', `/api/v1/blood-bank/requests/${req1Id}/billing`)
  assert.equal(bill.json.data.paymentStatus, 'partially_paid')
  assert.equal(bill.json.data.outstandingPaise, 150000)
  assert.equal((await api('GET', `/api/v1/blood-bank/requests/${req1Id}/billing`, null, cAdmB)).status, 404)

  // 10. Authoritative unbounded report
  const rep = await api('GET', '/api/v1/blood-bank/reports')
  assert.equal(rep.status, 200)
  assert.equal(rep.json.data.totalDonors, 1)
  assert.equal(rep.json.data.totalDonations, 1)
  assert.equal(rep.json.data.totalRecalls, 1)
})

