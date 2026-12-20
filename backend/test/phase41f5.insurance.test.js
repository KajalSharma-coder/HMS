const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f5-ins-secret-min-32-chars'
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
let server, baseUrl, hospA, hospB, adminA, adminB, doctorA, patientA, invA, cAdmA, cAdmB, cDocA, portalToken

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body, cookie = cAdmA) {
  const resp = await fetch(`${baseUrl}${path}`, { method, headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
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
  hospA = await Hospital.create({ name: `INS A ${tag}`, code: `INA-${tag}`, email: `ina-${tag}@test.local`, publicSlug: `ina-${tag.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `INS B ${tag}`, code: `INB-${tag}`, email: `inb-${tag}@test.local`, publicSlug: `inb-${tag.toLowerCase()}`, isActive: true })
  adminA = await User.create({ name: 'INS Admin A', email: `ina-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  adminB = await User.create({ name: 'INS Admin B', email: `inb-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospB._id, isActive: true })
  doctorA = await User.create({ name: 'INS Doctor', email: `ina-doc-${tag}@test.local`, password: 'StrongPassword123!', role: 'doctor', hospital: hospA._id, isActive: true })
  cAdmA = cookieFor(adminA); cAdmB = cookieFor(adminB); cDocA = cookieFor(doctorA)

  patientA = await Patient.create({ hospital: hospA._id, patientId: `HMS-IN-${tag}`, fullName: 'Ins Patient A', mobile: `91${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'female', age: 36, isActive: true })
  portalToken = jwt.sign({ sub: String(patientA._id), hospital: String(hospA._id), authVersion: 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', audience: 'hms-patient-portal', algorithm: 'HS256', expiresIn: '1h' })

  const pay = await Payment.create({ paymentId: `PAY-IN-${tag}`, hospital: hospA._id, patient: patientA._id, serviceType: 'admission', serviceReference: new mongoose.Types.ObjectId(), amountPaise: 1000000, description: 'IPD Bill', status: 'captured' })
  invA = await Invoice.create({ hospital: hospA._id, patient: patientA._id, payment: pay._id, invoiceNumber: `INV/2026-2027/IN-${tag}`, financialYear: '2026-2027', currency: 'INR', amountPaise: 1000000, serviceType: 'admission', serviceReference: String(pay.serviceReference), serviceDescription: 'IPD Bill', paidAt: new Date() })

  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`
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

test('Phase 41F.5: Insurers, TPAs, policies, co-pay calc, pre-auth, concurrent claims/settlements, ledger & portal privacy', async () => {
  // 1. Insurer, TPA & duplicate protection
  const ins1 = await api('POST', '/api/v1/insurance/providers', { code: 'STAR-01', name: 'Star Health Synth', category: 'private', cashlessEnabled: true })
  assert.equal(ins1.status, 201)
  assert.equal((await api('POST', '/api/v1/insurance/providers', { code: 'STAR-01', name: 'Dup' })).status, 409)
  const insId = ins1.json.data.provider._id

  const tpa = await api('POST', '/api/v1/insurance/tpas', { code: 'TPA-01', name: 'MediAssist Synth', associatedInsurers: [insId] })
  assert.equal(tpa.status, 201)

  // 2. Policy registration (starts unverified) + verification + integer-paise co-pay calculation
  const pol1 = await api('POST', '/api/v1/insurance/policies', {
    patient: String(patientA._id), insurerId: insId, tpaId: tpa.json.data.tpa._id,
    policyNumber: 'POL-1001', validFrom: '2026-01-01', validTo: '2027-12-31',
    sumInsuredPaise: 5000000, availableCoveragePaise: 5000000,
    copayType: 'percent', copayValue: 10, deductiblePaise: 100000,
  })
  assert.equal(pol1.status, 201)
  assert.equal(pol1.json.data.policy.verificationStatus, 'unverified')
  const pol1Id = pol1.json.data.policy._id
  assert.equal((await api('POST', `/api/v1/insurance/policies/${pol1Id}/verify`, { status: 'verified', source: 'insurer_portal', reference: 'VER-01' })).status, 200)

  // Gross 1000000, nonCovered 100000 -> eligible 900000 -> deductible 100000 -> 800000 -> 10% copay 80000 -> insurer 720000, patient 280000
  const calc = await api('POST', '/api/v1/insurance/calculate-responsibility', { policyId: pol1Id, grossPaise: 1000000, nonCoveredPaise: 100000 })
  assert.equal(calc.json.data.estimatedInsurerPaise, 720000)
  assert.equal(calc.json.data.estimatedPatientPaise, 280000)

  // Secondary policy for multi-payer test
  const pol2 = (await api('POST', '/api/v1/insurance/policies', { patient: String(patientA._id), insurerId: insId, policyNumber: 'POL-2002', validFrom: '2026-01-01', validTo: '2027-12-31', sumInsuredPaise: 2000000, availableCoveragePaise: 2000000 })).json.data.policy

  // 3. Insurance case idempotency + pre-auth + enhancement idempotency
  const caseKey = `ic-${crypto.randomBytes(4).toString('hex')}`
  const ic1 = await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol1Id, secondaryPolicyId: pol2._id, encounterType: 'ipd', mode: 'cashless', estimatedChargesPaise: 1000000, requestedCoveragePaise: 800000, requestKey: caseKey })
  assert.equal(ic1.status, 201)
  const icDup = await api('POST', '/api/v1/insurance/cases', { primaryPolicyId: pol1Id, requestKey: caseKey })
  assert.equal(icDup.status, 200)
  assert.equal(icDup.json.duplicate, true)
  const icId = ic1.json.data.insuranceCase._id

  assert.equal((await api('POST', `/api/v1/insurance/cases/${icId}/preauth`, { status: 'partially_approved', approvedAmountPaise: 600000, externalReference: 'PA-01' })).status, 200)
  const enhKey = `enh-${crypto.randomBytes(3).toString('hex')}`
  assert.equal((await api('POST', `/api/v1/insurance/cases/${icId}/enhancements`, { enhancementKey: enhKey, requestedAdditionalPaise: 200000, approvedAdditionalPaise: 150000, status: 'partially_approved' })).status, 201)
  const enhDup = await api('POST', `/api/v1/insurance/cases/${icId}/enhancements`, { enhancementKey: enhKey, requestedAdditionalPaise: 200000, approvedAdditionalPaise: 150000, status: 'partially_approved' })
  assert.equal(enhDup.status, 200)
  assert.equal(enhDup.json.duplicate, true)
  assert.equal((await InsuranceCase.findById(icId).lean()).approvedCoveragePaise, 750000)

  // 4. Concurrent duplicate claims against the SAME invoice/payer -> strictly [201, 409]
  const [cl1, cl2] = await Promise.all([
    api('POST', '/api/v1/insurance/claims', { insuranceCaseId: icId, invoiceId: String(invA._id), payerRole: 'primary', claimedPaise: 750000 }),
    api('POST', '/api/v1/insurance/claims', { insuranceCaseId: icId, invoiceId: String(invA._id), payerRole: 'primary', claimedPaise: 750000 }),
  ])
  assert.deepEqual([cl1.status, cl2.status].sort((a, b) => a - b), [201, 409])
  const claimId = cl1.status === 201 ? cl1.json.data.claim._id : cl2.json.data.claim._id

  // Secondary claim allowed on same invoice under distinct payerRole
  assert.equal((await api('POST', '/api/v1/insurance/claims', { insuranceCaseId: icId, invoiceId: String(invA._id), payerRole: 'secondary', claimedPaise: 250000 })).status, 201)

  // 5. Claim lifecycle, query, unauthorized doctor adjudication block (403) & adjudication != settled
  assert.equal((await api('PATCH', `/api/v1/insurance/claims/${claimId}/status`, { status: 'submitted' })).status, 200)
  assert.equal((await api('POST', `/api/v1/insurance/claims/${claimId}/queries`, { kind: 'query', message: 'Attach discharge summary' })).status, 201)
  assert.equal((await api('POST', `/api/v1/insurance/claims/${claimId}/adjudicate`, { approvedPaise: 700000 }, cDocA)).status, 403)
  const adj = await api('POST', `/api/v1/insurance/claims/${claimId}/adjudicate`, { approvedPaise: 700000, deductionPaise: 50000, adjudicationReference: 'ADJ-01' })
  assert.equal(adj.status, 200)
  assert.equal(adj.json.data.claim.status, 'partially_approved')
  assert.equal(adj.json.data.claim.settledPaise, 0)

  // 6. Settlement duplicate block + concurrent allocation beyond available remittance funds -> strictly [200, 409]
  const st = await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'UTR-9988', insurerId: insId, receivedPaise: 500000 })
  assert.equal(st.status, 201)
  assert.equal((await api('POST', '/api/v1/insurance/settlements', { settlementReference: 'UTR-9988', insurerId: insId, receivedPaise: 500000 })).status, 409)
  const stId = st.json.data.settlement._id

  const [al1, al2] = await Promise.all([
    api('POST', `/api/v1/insurance/settlements/${stId}/allocate`, { claimId, amountPaise: 400000 }),
    api('POST', `/api/v1/insurance/settlements/${stId}/allocate`, { claimId, amountPaise: 400000 }),
  ])
  assert.deepEqual([al1.status, al2.status].sort((a, b) => a - b), [200, 409])
  const finalSt = await InsuranceSettlement.findById(stId).lean()
  const finalCl = await InsuranceClaim.findById(claimId).lean()
  assert.equal(finalSt.allocatedPaise, 400000)
  assert.equal(finalCl.settledPaise, 400000)
  assert.equal(finalCl.status, 'partially_settled')
  assert.equal(await LedgerEntry.countDocuments({ hospital: hospA._id, serviceType: 'insurance_settlement' }), 1)

  // Cross-hospital isolation
  assert.equal((await api('GET', '/api/v1/insurance/claims', null, cAdmB)).json.data.claims.length, 0)

  // 7. Patient Portal privacy summary (no internal queries/adjudication notes leaked)
  const portalRes = await fetch(`${baseUrl}/api/v1/insurance/portal/${hospA.publicSlug}/summary`, { headers: { Authorization: `Bearer ${portalToken}` } }).then((r) => r.json())
  assert.equal(portalRes.success, true)
  assert.equal(portalRes.data.claims[0].queries, undefined)
  assert.equal(portalRes.data.claims[0].adjudicationNotes, undefined)

  // 8. Authoritative unbounded report aggregation
  const rep = await api('GET', '/api/v1/insurance/reports')
  assert.equal(rep.status, 200)
  assert.equal(rep.json.data.count, 2)
  assert.equal(rep.json.data.approvedPaise, 700000)
  assert.equal(rep.json.data.settledPaise, 400000)
  assert.equal(rep.json.data.receivablePaise, 300000)
})

