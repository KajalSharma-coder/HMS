const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f5-fin-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const { InsuranceProvider, TpaProvider, InsuranceTariff, InsurancePolicy, InsuranceCase, InsuranceClaim, InsuranceSettlement } = require('../src/models/Insurance')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospA, hospB, adminA, adminB, doctorA, patientA, insA, pol1, pol2, cAdmA, cAdmB, cDocA

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body, cookie = cAdmA) {
  const resp = await fetch(`${baseUrl}${path}`, { method, headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
}

async function makeInvoice(amountPaise = 1000000) {
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  const pay = await Payment.create({ paymentId: `PAY-F-${tag}`, hospital: hospA._id, patient: patientA._id, serviceType: 'admission', serviceReference: new mongoose.Types.ObjectId(), amountPaise, description: 'Fin Test Bill', status: 'captured' })
  return Invoice.create({ hospital: hospA._id, patient: patientA._id, payment: pay._id, invoiceNumber: `INV/FIN/${tag}`, financialYear: '2026-2027', currency: 'INR', amountPaise, serviceType: 'admission', serviceReference: String(pay.serviceReference), serviceDescription: 'Fin Test Bill', paidAt: new Date() })
}

before(async () => {
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)
  for (const m of [InsuranceProvider, TpaProvider, InsuranceTariff, InsurancePolicy, InsuranceCase, InsuranceClaim, InsuranceSettlement, Payment, Invoice, LedgerEntry]) {
    await m.createIndexes()
  }
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `FIN A ${tag}`, code: `FNA-${tag}`, email: `fna-${tag}@test.local`, publicSlug: `fna-${tag.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `FIN B ${tag}`, code: `FNB-${tag}`, email: `fnb-${tag}@test.local`, publicSlug: `fnb-${tag.toLowerCase()}`, isActive: true })
  adminA = await User.create({ name: 'FIN Admin A', email: `fna-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  adminB = await User.create({ name: 'FIN Admin B', email: `fnb-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospB._id, isActive: true })
  doctorA = await User.create({ name: 'FIN Doc', email: `fna-doc-${tag}@test.local`, password: 'StrongPassword123!', role: 'doctor', hospital: hospA._id, isActive: true })
  cAdmA = cookieFor(adminA); cAdmB = cookieFor(adminB); cDocA = cookieFor(doctorA)

  patientA = await Patient.create({ hospital: hospA._id, patientId: `HMS-FN-${tag}`, fullName: 'Fin Patient', mobile: `95${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'male', age: 41, isActive: true })
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`

  insA = (await api('POST', '/api/v1/insurance/providers', { code: `IFIN-${tag}`, name: 'Fin Insurer', cashlessEnabled: true })).json.data.provider
  pol1 = (await api('POST', '/api/v1/insurance/policies', { patient: String(patientA._id), insurerId: insA._id, policyNumber: `PF1-${tag}`, validFrom: '2026-01-01', validTo: '2027-12-31', sumInsuredPaise: 5000000, availableCoveragePaise: 5000000 })).json.data.policy
  pol2 = (await api('POST', '/api/v1/insurance/policies', { patient: String(patientA._id), insurerId: insA._id, policyNumber: `PF2-${tag}`, validFrom: '2026-01-01', validTo: '2027-12-31', sumInsuredPaise: 5000000, availableCoveragePaise: 5000000 })).json.data.policy
})

after(async () => {
  if (server) await new Promise((r) => server.close(r))
  const ids = [hospA?._id, hospB?._id].filter(Boolean)
  if (ids.length) {
    const f = { hospital: { $in: ids } }
    await Promise.all([InsuranceSettlement.deleteMany(f), InsuranceClaim.deleteMany(f), InsuranceCase.deleteMany(f), InsurancePolicy.deleteMany(f), InsuranceTariff.deleteMany(f), TpaProvider.deleteMany(f), InsuranceProvider.deleteMany(f), Invoice.deleteMany(f), LedgerEntry.deleteMany(f), Payment.deleteMany(f), Patient.deleteMany(f), User.deleteMany(f), Hospital.deleteMany({ _id: { $in: ids } })])
  }
  await mongoose.disconnect()
})

test('1 & 3. Concurrent primary + secondary claims cannot exceed canonical Invoice billable amount', async () => {
  const inv = await makeInvoice(1000000)
  const ic = (await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol1._id, secondaryPolicyId: pol2._id, estimatedChargesPaise: 1000000, requestedCoveragePaise: 1000000 })).json.data.insuranceCase
  const [c1, c2] = await Promise.all([
    api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'primary', claimedPaise: 700000 }),
    api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'secondary', claimedPaise: 700000 }),
  ])
  assert.deepEqual([c1.status, c2.status].sort((a, b) => a - b), [201, 409])
  const allClaims = await InsuranceClaim.find({ hospital: hospA._id, invoice: inv._id }).lean()
  const totalClaimed = allClaims.reduce((s, c) => s + c.claimedPaise, 0)
  assert.ok(totalClaimed <= inv.amountPaise, `Total claimed ${totalClaimed} exceeded invoice ${inv.amountPaise}`)
})

test('2, 3, 4 & 5. Concurrent settlements on primary + secondary claims share Invoice lock & approval != payment', async () => {
  const inv = await makeInvoice(1000000)
  const ic = (await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol1._id, secondaryPolicyId: pol2._id, estimatedChargesPaise: 1000000, requestedCoveragePaise: 1000000 })).json.data.insuranceCase
  const clPrimary = (await api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'primary', claimedPaise: 600000 })).json.data.claim
  const clSecondary = (await api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'secondary', claimedPaise: 400000 })).json.data.claim

  // Adjudicate primary approved=600000; secondary rejected=200000 approved=200000 (rejected must NOT auto-transfer to patient!)
  const origPatResp = clSecondary.patientResponsibilityPaise
  const adj1 = await api('POST', `/api/v1/insurance/claims/${clPrimary._id}/adjudicate`, { approvedPaise: 600000, adjudicationReference: 'A1' })
  assert.equal(adj1.json.data.claim.settledPaise, 0)
  const adj2 = await api('POST', `/api/v1/insurance/claims/${clSecondary._id}/adjudicate`, { approvedPaise: 400000, adjudicationReference: 'A2' })
  assert.equal(adj2.json.data.claim.settledPaise, 0)
  assert.equal(adj2.json.data.claim.patientResponsibilityPaise, origPatResp)
  assert.equal(await LedgerEntry.countDocuments({ hospital: hospA._id, serviceType: 'insurance_settlement' }), 0)

  // Duplicate bankReference rejected (409)
  const st1 = (await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'SET-A1', insurerId: insA._id, bankReference: 'BANK-UNIQ-1', receivedPaise: 1000000 })).json.data.settlement
  assert.equal((await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'SET-A2', insurerId: insA._id, bankReference: 'BANK-UNIQ-1', receivedPaise: 500000 })).status, 409)
  const st2 = (await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'SET-A3', insurerId: insA._id, bankReference: 'BANK-UNIQ-2', receivedPaise: 1000000 })).json.data.settlement

  // Simulate direct DB over-approval on secondary to prove invoice lock caps combined settlements strictly at inv.amountPaise (1000000)
  await InsuranceClaim.updateOne({ _id: clSecondary._id }, { $set: { approvedPaise: 600000 } })
  const [al1, al2] = await Promise.all([
    api('POST', `/api/v1/insurance/settlements/${st1._id}/allocate`, { claimId: clPrimary._id, amountPaise: 600000 }),
    api('POST', `/api/v1/insurance/settlements/${st2._id}/allocate`, { claimId: clSecondary._id, amountPaise: 600000 }),
  ])
  assert.deepEqual([al1.status, al2.status].sort((a, b) => a - b), [200, 409])
  const allInvClaims = await InsuranceClaim.find({ hospital: hospA._id, invoice: inv._id }).lean()
  const totalSettled = allInvClaims.reduce((s, c) => s + c.settledPaise, 0)
  assert.equal(totalSettled, 600000)
  assert.equal(await LedgerEntry.countDocuments({ hospital: hospA._id, serviceType: 'insurance_settlement' }), 1)
})

test('7 & 9. Concurrent duplicate authorization enhancements counted once & cross-hospital/unauthorized rejected', async () => {
  const ic = (await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol1._id, estimatedChargesPaise: 500000, requestedCoveragePaise: 300000 })).json.data.insuranceCase
  const enhKey = `RACE-ENH-${crypto.randomBytes(3).toString('hex')}`
  const [e1, e2] = await Promise.all([
    api('POST', `/api/v1/insurance/cases/${ic._id}/enhancements`, { enhancementKey: enhKey, requestedAdditionalPaise: 200000, approvedAdditionalPaise: 150000, status: 'partially_approved' }),
    api('POST', `/api/v1/insurance/cases/${ic._id}/enhancements`, { enhancementKey: enhKey, requestedAdditionalPaise: 200000, approvedAdditionalPaise: 150000, status: 'partially_approved' }),
  ])
  const statuses = [e1.status, e2.status].sort((a, b) => a - b)
  assert.deepEqual(statuses, [200, 201])
  assert.equal((await InsuranceCase.findById(ic._id).lean()).approvedCoveragePaise, 150000)

  // Cross-hospital & unauthorized doctor rejected
  assert.equal((await api('POST', `/api/v1/insurance/cases/${ic._id}/enhancements`, { enhancementKey: 'X', requestedAdditionalPaise: 10000 }, cAdmB)).status, 404)
  assert.equal((await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'DOC-TRY', insurerId: insA._id, receivedPaise: 1000 }, cDocA)).status, 403)
})

test('4, 5 & 6. Concurrent duplicate bankReference, concurrent adjudication over-approval cap & settlement reversal ledger consistency', async () => {
  // Concurrent settlement creation with identical bankReference -> strictly [201, 409] via partial unique index
  const sharedBank = `UTR-RACE-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  const [sr1, sr2] = await Promise.all([
    api('POST', '/api/v1/insurance/settlements', { settlementReference: `SR1-${Date.now()}`, insurerId: insA._id, bankReference: sharedBank, receivedPaise: 300000 }),
    api('POST', '/api/v1/insurance/settlements', { settlementReference: `SR2-${Date.now()}`, insurerId: insA._id, bankReference: sharedBank, receivedPaise: 300000 }),
  ])
  assert.deepEqual([sr1.status, sr2.status].sort((a, b) => a - b), [201, 409])
  const winningSt = sr1.status === 201 ? sr1.json.data.settlement : sr2.json.data.settlement

  // Concurrent adjudication across primary + secondary claims on same 500000 invoice -> combined approved cannot exceed 500000
  const inv = await makeInvoice(500000)
  const ic = (await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol1._id, secondaryPolicyId: pol2._id, estimatedChargesPaise: 500000, requestedCoveragePaise: 500000 })).json.data.insuranceCase
  const cl1 = (await api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'primary', claimedPaise: 300000 })).json.data.claim
  const cl2 = (await api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'secondary', claimedPaise: 200000 })).json.data.claim
  await InsuranceClaim.updateOne({ _id: cl2._id }, { $set: { claimedPaise: 300000 } })
  const [ad1, ad2] = await Promise.all([
    api('POST', `/api/v1/insurance/claims/${cl1._id}/adjudicate`, { approvedPaise: 300000, adjudicationReference: 'AD-1' }),
    api('POST', `/api/v1/insurance/claims/${cl2._id}/adjudicate`, { approvedPaise: 300000, adjudicationReference: 'AD-2' }),
  ])
  assert.deepEqual([ad1.status, ad2.status].sort((a, b) => a - b), [200, 409])
  const winClaim = ad1.status === 200 ? cl1 : cl2

  // Allocate 300000 -> reverse settlement -> verify claim settledPaise=0 & debit ledger entry posted
  assert.equal((await api('POST', `/api/v1/insurance/settlements/${winningSt._id}/allocate`, { claimId: winClaim._id, amountPaise: 300000 })).status, 200)
  assert.equal((await api('POST', `/api/v1/insurance/settlements/${winningSt._id}/reverse`, { reason: 'Bank return / NSF' })).status, 200)
  assert.equal((await api('POST', `/api/v1/insurance/settlements/${winningSt._id}/reverse`, { reason: 'Double reverse' })).status, 409)
  assert.equal((await InsuranceClaim.findById(winClaim._id).lean()).settledPaise, 0)
  assert.equal((await InsuranceSettlement.findById(winningSt._id).lean()).allocatedPaise, 0)
  assert.equal(await LedgerEntry.countDocuments({ hospital: hospA._id, serviceType: 'insurance_settlement_reversal', referenceId: winningSt._id }), 1)
})
