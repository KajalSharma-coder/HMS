const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f5-pvi-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const { InsuranceProvider, TpaProvider, InsuranceTariff, InsurancePolicy, InsuranceCase, InsuranceClaim, InsuranceSettlement } = require('../src/models/Insurance')
const { capture } = require('../src/services/payments')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospital, admin, patient, ins, pol, adminCookie

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body) {
  const resp = await fetch(`${baseUrl}${path}`, { method, headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
}

async function makeCanonicalInvoiceAndAnchor(amountPaise = 1000000, initialCapturedPaise = 0) {
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  const svcRef = new mongoose.Types.ObjectId()
  // Anchor payment represents the invoice reference; if initialCapturedPaise=0 keep status='created'
  const anchorPay = await Payment.create({
    paymentId: `PAY-PVI-${tag}`, hospital: hospital._id, patient: patient._id,
    serviceType: 'admission', serviceReference: svcRef,
    amountPaise: initialCapturedPaise > 0 ? initialCapturedPaise : amountPaise,
    description: 'IPD Invoice Anchor',
    status: initialCapturedPaise > 0 ? 'captured' : 'created',
    ...(initialCapturedPaise > 0 ? { capturedAt: new Date() } : {}),
  })
  const inv = await Invoice.create({
    hospital: hospital._id, patient: patient._id, payment: anchorPay._id,
    invoiceNumber: `INV/PVI/${tag}`, financialYear: '2026-2027', currency: 'INR',
    amountPaise, serviceType: 'admission', serviceReference: String(svcRef),
    serviceDescription: 'IPD Bill', paidAt: new Date(),
  })
  return { inv, svcRef, anchorPay }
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
  hospital = await Hospital.create({ name: `PVI ${tag}`, code: `PVI-${tag}`, email: `pvi-${tag}@test.local`, publicSlug: `pvi-${tag.toLowerCase()}`, isActive: true })
  admin = await User.create({ name: 'PVI Admin', email: `pvi-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospital._id, isActive: true })
  patient = await Patient.create({ hospital: hospital._id, patientId: `HMS-PVI-${tag}`, fullName: 'PVI Patient', mobile: `96${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'male', age: 45, isActive: true })
  adminCookie = cookieFor(admin)

  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`

  ins = (await api('POST', '/api/v1/insurance/providers', { code: `IPVI-${tag}`, name: 'PVI Insurer', cashlessEnabled: true })).json.data.provider
  pol = (await api('POST', '/api/v1/insurance/policies', { patient: String(patient._id), insurerId: ins._id, policyNumber: `POL-PVI-${tag}`, validFrom: '2026-01-01', validTo: '2027-12-31', sumInsuredPaise: 5000000, availableCoveragePaise: 5000000 })).json.data.policy
})

after(async () => {
  if (server) await new Promise((r) => server.close(r))
  if (hospital) {
    const f = { hospital: hospital._id }
    await Promise.all([InsuranceSettlement.deleteMany(f), InsuranceClaim.deleteMany(f), InsuranceCase.deleteMany(f), InsurancePolicy.deleteMany(f), InsuranceProvider.deleteMany(f), Invoice.deleteMany(f), LedgerEntry.deleteMany(f), Payment.deleteMany(f), Patient.deleteMany(f), User.deleteMany(f), Hospital.deleteOne({ _id: hospital._id })])
  }
  await mongoose.disconnect()
})

test('1. ₹10,000 invoice + ₹6,000 patient payment blocks ₹7,000 insurer allocation; ₹4,000 succeeds leaving ₹3,000 unallocated', async () => {
  const { inv } = await makeCanonicalInvoiceAndAnchor(1000000, 600000)
  const ic = (await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol._id, estimatedChargesPaise: 1000000, requestedCoveragePaise: 1000000 })).json.data.insuranceCase
  const cl = (await api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'primary', claimedPaise: 700000 })).json.data.claim
  await api('POST', `/api/v1/insurance/claims/${cl._id}/adjudicate`, { approvedPaise: 700000, adjudicationReference: 'ADJ-PVI-1' })

  const st = (await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'UTR-PVI-1', insurerId: ins._id, bankReference: 'BNK-PVI-1', receivedPaise: 700000 })).json.data.settlement

  // Excess ₹7,000 allocation MUST be blocked (₹6,000 + ₹7,000 > ₹10,000)
  const excess = await api('POST', `/api/v1/insurance/settlements/${st._id}/allocate`, { claimId: cl._id, amountPaise: 700000 })
  assert.equal(excess.status, 409)
  const stAfterFail = await InsuranceSettlement.findById(st._id).lean()
  assert.equal(stAfterFail.allocatedPaise, 0)
  assert.equal(stAfterFail.receivedPaise - stAfterFail.allocatedPaise, 700000)

  // Remaining legitimate ₹4,000 succeeds, leaving ₹3,000 explicitly unallocated
  const ok = await api('POST', `/api/v1/insurance/settlements/${st._id}/allocate`, { claimId: cl._id, amountPaise: 400000 })
  assert.equal(ok.status, 200)
  const stAfterOk = await InsuranceSettlement.findById(st._id).lean()
  const clAfterOk = await InsuranceClaim.findById(cl._id).lean()
  assert.equal(stAfterOk.allocatedPaise, 400000)
  assert.equal(stAfterOk.receivedPaise - stAfterOk.allocatedPaise, 300000)
  assert.equal(clAfterOk.settledPaise, 400000)
  assert.equal(600000 + clAfterOk.settledPaise, inv.amountPaise)
})

test('2, 3 & 4. Genuine Promise.all concurrent patient payment capture (₹6k) vs insurer settlement allocation (₹6k) on ₹10k invoice + reversal', async () => {
  const { inv, svcRef } = await makeCanonicalInvoiceAndAnchor(1000000, 0)
  const ic = (await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol._id, estimatedChargesPaise: 1000000, requestedCoveragePaise: 600000 })).json.data.insuranceCase
  const cl = (await api('POST', '/api/v1/insurance/claims', { insuranceCaseId: ic._id, invoiceId: String(inv._id), payerRole: 'primary', claimedPaise: 600000 })).json.data.claim
  await api('POST', `/api/v1/insurance/claims/${cl._id}/adjudicate`, { approvedPaise: 600000, adjudicationReference: 'ADJ-PVI-2' })
  const st = (await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'UTR-PVI-2', insurerId: ins._id, bankReference: 'BNK-PVI-2', receivedPaise: 600000 })).json.data.settlement

  const pendingPatPay = await Payment.create({
    paymentId: `PAY-RACE-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    hospital: hospital._id, patient: patient._id, serviceType: 'admission', serviceReference: svcRef,
    amountPaise: 600000, description: 'Concurrent patient payment', status: 'created',
  })

  const [patOutcome, insOutcome] = await Promise.all([
    capture(pendingPatPay, `GW-PVI-${Date.now()}`, 'upi', 'test').then(() => ({ ok: true })).catch((e) => ({ ok: false, status: e.status, message: e.message })),
    api('POST', `/api/v1/insurance/settlements/${st._id}/allocate`, { claimId: cl._id, amountPaise: 600000 }),
  ])

  const patWon = patOutcome.ok === true
  const insWon = insOutcome.status === 200
  assert.equal([patWon, insWon].filter(Boolean).length, 1, `Expected strictly 1 winner! pat=${JSON.stringify(patOutcome)} ins=${JSON.stringify(insOutcome)}`)

  const finalPat = await Payment.findById(pendingPatPay._id).lean()
  const finalCl = await InsuranceClaim.findById(cl._id).lean()
  const netPat = finalPat.status === 'captured' ? finalPat.amountPaise : 0
  assert.equal(netPat + finalCl.settledPaise, 600000)

  // If insurer won, reversing the settlement (under shared Invoice lock) restores balance & posts debit ledger entry
  if (insWon) {
    const rev = await api('POST', `/api/v1/insurance/settlements/${st._id}/reverse`, { reason: 'Remittance returned' })
    assert.equal(rev.status, 200)
    assert.equal((await InsuranceClaim.findById(cl._id).lean()).settledPaise, 0)
    assert.equal(await LedgerEntry.countDocuments({ hospital: hospital._id, serviceType: 'insurance_settlement_reversal', referenceId: st._id }), 1)
    // Now patient payment capture succeeds cleanly
    const capAfter = await capture(pendingPatPay, `GW-PVI-AFTER-${Date.now()}`, 'upi', 'test')
    assert.equal(capAfter.status, 'captured')
  }
})

