const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f3-ot-test-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const CustomRole = require('../src/models/CustomRole')
const Patient = require('../src/models/Patient')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const EmergencyCase = require('../src/models/EmergencyCase')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const { InventoryItem, InventoryStock, Warehouse, StockMovement } = require('../src/models/Operations')
const { OperationTheatre, SurgicalProcedure, SurgeryCase } = require('../src/models/OperationTheatre')
const { finalizeRefund } = require('../src/services/payments')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospA, hospB, adminA, adminB, surgeonA, anaesA, nurseA, recepA, patientA, roomA, bedA, whA, itemA, portalToken

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body, cookie, extraHeaders = {}) {
  const headers = { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders }
  let payload = body
  if (body && !Buffer.isBuffer(body)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body) }
  const resp = await fetch(`${baseUrl}${path}`, { method, headers, body: payload })
  const json = await resp.json().catch(() => ({}))
  return { status: resp.status, json }
}

before(async () => {
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)
  for (const m of [OperationTheatre, SurgicalProcedure, SurgeryCase, InventoryItem, InventoryStock, Warehouse, StockMovement, Payment, Refund, Invoice, LedgerEntry, Bed, Room, EmergencyCase]) {
    await m.createIndexes()
  }

  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `OT Hosp A ${tag}`, code: `OTA-${tag}`, email: `ota-${tag}@test.local`, publicSlug: `ota-${tag.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `OT Hosp B ${tag}`, code: `OTB-${tag}`, email: `otb-${tag}@test.local`, publicSlug: `otb-${tag.toLowerCase()}`, isActive: true })

  adminA = await User.create({ name: 'OT Admin A', email: `ota-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  adminB = await User.create({ name: 'OT Admin B', email: `otb-adm-${tag}@test.local`, password: 'StrongPassword123!', role: 'hospital_admin', hospital: hospB._id, isActive: true })

  const anaesRole = await CustomRole.create({ hospital: hospA._id, name: `Anaes ${tag}`, key: `anaes_${tag.toLowerCase()}`, permissions: ['dashboard:view', 'ot:view', 'ot:assessment', 'ot:anaesthesia'], createdBy: adminA._id, updatedBy: adminA._id })
  surgeonA = await User.create({
    name: 'Dr Surgeon', email: `ota-surg-${tag}@test.local`, password: 'StrongPassword123!', role: 'doctor', hospital: hospA._id, isActive: true,
    permissionOverrides: { allow: ['ot:view', 'ot:create', 'ot:assessment', 'ot:consent', 'ot:clinical', 'ot:recovery', 'ot:reports'] },
  })
  anaesA = await User.create({ name: 'Dr Anaes', email: `ota-anaes-${tag}@test.local`, password: 'StrongPassword123!', role: 'doctor', customRole: anaesRole._id, hospital: hospA._id, isActive: true })
  nurseA = await User.create({ name: 'OT Nurse', email: `ota-nrs-${tag}@test.local`, password: 'StrongPassword123!', role: 'nursing_staff', hospital: hospA._id, isActive: true })
  recepA = await User.create({ name: 'OT Recep', email: `ota-rcp-${tag}@test.local`, password: 'StrongPassword123!', role: 'receptionist', hospital: hospA._id, isActive: true })

  patientA = await Patient.create({ hospital: hospA._id, patientId: `HMS-OT-${tag}`, fullName: 'OT Patient A', mobile: `94${Math.floor(10000000 + Math.random() * 89999999)}`, gender: 'male', age: 42, isActive: true })
  portalToken = jwt.sign({ sub: String(patientA._id), hospital: String(hospA._id), authVersion: 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', audience: 'hms-patient-portal', algorithm: 'HS256', expiresIn: '1h' })

  roomA = await Room.create({ hospital: hospA._id, name: `Recovery ${tag}`, roomNumber: `REC-${tag}`, category: 'icu', floor: '2', capacity: 2, perDayCharge: 2000, isActive: true })
  bedA = await Bed.create({ hospital: hospA._id, room: roomA._id, bedNumber: `RB-${tag}`, category: 'icu', status: 'available', isActive: true })
  whA = await Warehouse.create({ hospital: hospA._id, name: 'OT Store', code: `WH-OT-${tag}`, type: 'department', isActive: true })
  itemA = await InventoryItem.create({ hospital: hospA._id, code: `SUTURE-${tag}`, name: 'Vicryl Suture Pack', type: 'medical_consumable', unit: 'pack', isActive: true })
  await InventoryStock.create({ hospital: hospA._id, item: itemA._id, warehouse: whA._id, quantity: 4 })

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
      SurgeryCase.deleteMany(f), OperationTheatre.deleteMany(f), SurgicalProcedure.deleteMany(f),
      StockMovement.deleteMany(f), InventoryStock.deleteMany(f), InventoryItem.deleteMany(f), Warehouse.deleteMany(f),
      Invoice.deleteMany(f), LedgerEntry.deleteMany(f), Refund.deleteMany(f), Payment.deleteMany(f),
      EmergencyCase.deleteMany(f), Bed.deleteMany(f), Room.deleteMany(f),
      Patient.deleteMany(f), User.deleteMany(f), CustomRole.deleteMany(f), Hospital.deleteMany({ _id: { $in: ids } }),
    ])
  }
  await mongoose.disconnect()
})

test('Phase 41F.3: OT master, concurrent scheduling, RBAC, clinical lifecycle, consumables, recovery, billing (9 modes) & portal', async () => {
  const cAdm = cookieFor(adminA)
  const cAdmB = cookieFor(adminB)
  const cSurg = cookieFor(surgeonA)
  const cAnaes = cookieFor(anaesA)
  const cNurse = cookieFor(nurseA)
  const cRecep = cookieFor(recepA)

  // 1. Theatres & Procedures + duplicate block
  const th1 = await api('POST', '/api/v1/ot/theatres', { theatreCode: 'OT-1', name: 'Main OT 1', location: '2F' }, cAdm)
  assert.equal(th1.status, 201)
  const thDup = await api('POST', '/api/v1/ot/theatres', { theatreCode: 'OT-1', name: 'Dup OT' }, cAdm)
  assert.equal(thDup.status, 409)
  const thMaint = await api('POST', '/api/v1/ot/theatres', { theatreCode: 'OT-M', name: 'Maint OT', status: 'maintenance' }, cAdm)
  assert.equal(thMaint.status, 201)

  const proc = await api('POST', '/api/v1/ot/procedures', { code: 'LAP-APP', name: 'Laparoscopic Appendectomy', category: 'general_surgery', estimatedMinutes: 60, chargePaise: 900000 }, cAdm)
  assert.equal(proc.status, 201)

  // 2. Emergency case -> Surgery without advance payment + idempotency
  const ec = await EmergencyCase.create({ hospital: hospA._id, caseNumber: `EMG-OT-${crypto.randomBytes(2).toString('hex').toUpperCase()}`, patient: patientA._id, presentingComplaint: 'Acute abdomen', triagePriority: 'immediate', arrivalMode: 'ambulance', createdBy: adminA._id })
  const reqKey = `ot-key-${crypto.randomBytes(4).toString('hex')}`
  const c1 = await api('POST', '/api/v1/ot/cases', { patient: String(patientA._id), procedureId: proc.json.data.procedure._id, sourceType: 'emergency', urgency: 'emergency', emergencyCaseId: String(ec._id), clinicalIndication: 'Acute appendicitis', operatingSurgeonId: String(surgeonA._id), requestKey: reqKey }, cSurg)
  assert.equal(c1.status, 201)
  const case1Id = c1.json.data.surgeryCase._id
  const c1Dup = await api('POST', '/api/v1/ot/cases', { patient: String(patientA._id), procedureId: proc.json.data.procedure._id, clinicalIndication: 'Dup', requestKey: reqKey }, cSurg)
  assert.equal(c1Dup.status, 200)
  assert.equal(c1Dup.json.duplicate, true)

  const c2 = await api('POST', '/api/v1/ot/cases', { patient: String(patientA._id), procedureId: proc.json.data.procedure._id, sourceType: 'ipd', urgency: 'elective', clinicalIndication: 'Elective case' }, cSurg)
  assert.equal(c2.status, 201)
  const case2Id = c2.json.data.surgeryCase._id

  // Cross-hospital isolation
  const cross = await api('GET', `/api/v1/ot/cases/${case1Id}`, null, cAdmB)
  assert.equal(cross.status, 404)

  // Maintenance theatre blocked
  const maintRes = await api('POST', `/api/v1/ot/cases/${case1Id}/schedule`, { theatreId: thMaint.json.data.theatre._id, scheduledStart: '2026-12-25T09:00:00Z', durationMinutes: 60 }, cRecep)
  assert.equal(maintRes.status, 409)

  // 3. Concurrent OT theatre reservation -> strictly [200, 409]
  const [s1, s2] = await Promise.all([
    api('POST', `/api/v1/ot/cases/${case1Id}/schedule`, { theatreId: th1.json.data.theatre._id, scheduledStart: '2026-12-25T10:00:00Z', durationMinutes: 60 }, cRecep),
    api('POST', `/api/v1/ot/cases/${case2Id}/schedule`, { theatreId: th1.json.data.theatre._id, scheduledStart: '2026-12-25T10:30:00Z', durationMinutes: 60 }, cRecep),
  ])
  const codes = [s1.status, s2.status].sort((a, b) => a - b)
  assert.deepEqual(codes, [200, 409])

  // 4. Team, Pre-op, Consent, Checklist, Anaesthesia & Unauthorized Action
  assert.equal((await api('POST', `/api/v1/ot/cases/${case1Id}/team`, { userId: String(anaesA._id), role: 'anaesthetist' }, cAdm)).status, 201)
  assert.equal((await api('PATCH', `/api/v1/ot/cases/${case1Id}/pre-op`, { allergies: 'None known', clearanceStatus: 'cleared' }, cAnaes)).status, 200)
  assert.equal((await api('POST', `/api/v1/ot/cases/${case1Id}/consents`, { consentType: 'surgical', status: 'obtained', acknowledgedBy: 'OT Patient A', witnessName: 'Family Member' }, cNurse)).status, 201)
  assert.equal((await api('PATCH', `/api/v1/ot/cases/${case1Id}/checklist`, { stage: 'signIn', items: [{ key: 'identity', label: 'Identity confirmed', confirmed: true }], completed: true }, cSurg)).status, 200)

  // Receptionist blocked from clinical transition (403)
  assert.equal((await api('PATCH', `/api/v1/ot/cases/${case1Id}/status`, { status: 'surgery_in_progress' }, cRecep)).status, 403)

  // Anaesthesia documentation
  assert.equal((await api('PATCH', `/api/v1/ot/cases/${case1Id}/anaesthesia`, { anaesthesiaType: 'General', plan: 'Standard GA', observation: { vitals: 'BP 118/76 HR 78' } }, cAnaes)).status, 200)

  // 5. Append-only operative record: verify v1, block overwrite without reason, amend v2
  assert.equal((await api('POST', `/api/v1/ot/cases/${case1Id}/operative-record`, { findings: 'Inflamed appendix', operativeNotes: 'Removed intact', verify: true }, cSurg)).status, 201)
  assert.equal((await api('POST', `/api/v1/ot/cases/${case1Id}/operative-record`, { findings: 'Tamper' }, cSurg)).status, 409)
  const amend = await api('POST', `/api/v1/ot/cases/${case1Id}/operative-record`, { findings: 'Inflamed appendix, clean margins', amendmentReason: 'Added pathology note', verify: true }, cSurg)
  assert.equal(amend.status, 201)
  assert.equal(amend.json.data.surgeryCase.operativeRecords.length, 2)

  // 6. Consumables (atomic + idempotent + negative-stock block) & instruments
  const cKey = `OT-SUT-${crypto.randomBytes(3).toString('hex')}`
  const con1 = await api('POST', `/api/v1/ot/cases/${case1Id}/consumables`, { itemId: String(itemA._id), warehouseId: String(whA._id), quantity: 3, idempotencyKey: cKey }, cNurse)
  assert.equal(con1.status, 201)
  assert.equal(con1.json.data.remainingStock, 1)
  const conDup = await api('POST', `/api/v1/ot/cases/${case1Id}/consumables`, { itemId: String(itemA._id), warehouseId: String(whA._id), quantity: 3, idempotencyKey: cKey }, cNurse)
  assert.equal(conDup.status, 200)
  assert.equal(conDup.json.duplicate, true)
  const conOver = await api('POST', `/api/v1/ot/cases/${case1Id}/consumables`, { itemId: String(itemA._id), warehouseId: String(whA._id), quantity: 2, idempotencyKey: `OT-OVER-${Date.now()}` }, cNurse)
  assert.equal(conOver.status, 409)
  assert.equal((await api('POST', `/api/v1/ot/cases/${case1Id}/instruments`, { stage: 'final', setName: 'Laparoscopy Set', expectedCount: 12, actualCount: 12, sterilizationConfirmed: true }, cNurse)).status, 201)

  // 7. Recovery bed allocation (atomic, prevents double occupancy)
  const rec1 = await api('POST', `/api/v1/ot/cases/${case1Id}/recovery`, { bedId: String(bedA._id), observation: { vitals: 'SpO2 99%', painScore: '2/10' }, clearedForTransfer: true }, cNurse)
  assert.equal(rec1.status, 200)
  const rec2 = await api('POST', `/api/v1/ot/cases/${case2Id}/recovery`, { bedId: String(bedA._id) }, cNurse)
  assert.equal(rec2.status, 409)

  // 8. Billing: all 9 payment modes + duplicate block + partial refund
  const modes = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']
  let lastPayId
  for (const m of modes) {
    const p = await api('POST', `/api/v1/ot/cases/${case1Id}/record-payment`, { paymentMode: m, amountPaise: 100000 }, cAdm)
    assert.equal(p.status, 201, `Mode ${m} failed: ${JSON.stringify(p.json)}`)
    assert.ok(p.json.data.invoice?.invoiceNumber)
    lastPayId = p.json.data.payment._id
  }
  assert.equal((await api('POST', `/api/v1/ot/cases/${case1Id}/record-payment`, { paymentMode: 'cash', amountPaise: 10000 }, cAdm)).status, 409)
  const refDoc = await Refund.create({ refundId: `REF-OT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`, hospital: hospA._id, payment: lastPayId, amountPaise: 100000, reason: 'Billing adjustment', status: 'approved', requestedBy: adminA._id, approvedBy: adminA._id })
  await finalizeRefund(refDoc, `GW-OT-${Date.now()}`, 'test')
  const bill = await api('GET', `/api/v1/ot/cases/${case1Id}/billing`, null, cAdm)
  assert.equal(bill.json.data.outstandingPaise, 100000)
  assert.equal(bill.json.data.paymentStatus, 'partially_paid')

  // 9. Patient Portal released-only visibility (never exposes operative notes/drafts)
  const pBefore = await fetch(`${baseUrl}/api/v1/ot/portal/${hospA.publicSlug}/surgeries`, { headers: { Authorization: `Bearer ${portalToken}` } }).then((r) => r.json())
  assert.equal(pBefore.data.surgeries.length, 0)
  assert.equal((await api('POST', `/api/v1/ot/cases/${case1Id}/release-portal`, { releasedSummary: 'Procedure completed smoothly. Follow post-op care plan.' }, cSurg)).status, 200)
  const pAfter = await fetch(`${baseUrl}/api/v1/ot/portal/${hospA.publicSlug}/surgeries`, { headers: { Authorization: `Bearer ${portalToken}` } }).then((r) => r.json())
  assert.equal(pAfter.data.surgeries.length, 1)
  assert.equal(pAfter.data.surgeries[0].operativeRecords, undefined)

  // 10. Authoritative unbounded report aggregations
  const rep = await api('GET', '/api/v1/ot/reports', null, cAdm)
  assert.equal(rep.status, 200)
  assert.equal(rep.json.data.totalCases, 2)
  assert.equal(rep.json.data.byUrgency.emergency, 1)
  assert.equal(rep.json.data.totalBilledPaise, 1800000)
})

