const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const sharp = require('sharp')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41f2-test-jwt-secret-key-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const EmergencyCase = require('../src/models/EmergencyCase')
const AuditLog = require('../src/models/AuditLog')
const StaffNotification = require('../src/models/StaffNotification')
const { RadiologyService, RadiologyEquipment, RadiologyRequest, RadiologyImageAsset } = require('../src/models/Radiology')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl
let hospA, hospB, patientA, ecA, adminCookie, docCookie, techCookie, otherAdminCookie, portalToken

function signCookie(user) {
  const token = jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: '1h',
    issuer: 'careflow-hms',
    audience: 'careflow-users',
  })
  return `${process.env.COOKIE_NAME}=${token}`
}

async function api(route, { method = 'GET', cookie = '', bearer = '', body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}/api/v1${route}`, {
    method,
    headers: {
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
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

  const s = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `Rad Hosp A ${s}`, code: `RADA-${s}`, publicSlug: `rada-${s.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `Rad Hosp B ${s}`, code: `RADB-${s}`, publicSlug: `radb-${s.toLowerCase()}`, isActive: true })

  const pwd = '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234'
  const adminA = await User.create({ hospital: hospA._id, name: 'Rad Admin', email: `rad-adm-${s}@test.local`, password: pwd, role: 'hospital_admin', employeeId: `RA-${s}`, isActive: true })
  const docA = await User.create({
    hospital: hospA._id, name: 'Dr. Radiologist', email: `rad-doc-${s}@test.local`, password: pwd, role: 'doctor', employeeId: `RD-${s}`, isActive: true,
    permissionOverrides: { allow: ['radiology:report', 'radiology:verify', 'radiology:amend'] },
  })
  const techA = await User.create({ hospital: hospA._id, name: 'Rad Tech', email: `rad-tech-${s}@test.local`, password: pwd, role: 'lab_staff', employeeId: `RT-${s}`, isActive: true })
  const otherAdmin = await User.create({ hospital: hospB._id, name: 'Other Admin', email: `rad-oadm-${s}@test.local`, password: pwd, role: 'hospital_admin', employeeId: `RO-${s}`, isActive: true })

  adminCookie = signCookie(adminA)
  docCookie = signCookie(docA)
  techCookie = signCookie(techA)
  otherAdminCookie = signCookie(otherAdmin)

  patientA = await Patient.create({
    hospital: hospA._id,
    patientId: `HMS-2099-${crypto.randomInt(100000, 999999)}`,
    fullName: 'Radiology Test Patient',
    age: 38,
    gender: 'female',
    mobile: '9876543219',
    isActive: true,
  })
  portalToken = jwt.sign({ sub: String(patientA._id), hospital: String(hospA._id) }, process.env.JWT_SECRET, {
    expiresIn: '1h',
    issuer: 'careflow-hms',
    audience: 'hms-patient-portal',
  })

  ecA = await EmergencyCase.create({
    caseNumber: `EMG-2099-${crypto.randomInt(100000, 999999)}`,
    hospital: hospA._id,
    patient: patientA._id,
    presentingComplaint: 'Head injury trauma',
    emergencyCategory: 'trauma',
    createdBy: adminA._id,
  })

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
    const assets = await RadiologyImageAsset.find({ hospital: { $in: hIds } }).select('storageKey hospital').lean()
    const baseDir = process.env.RADIOLOGY_STORAGE_DIR
      ? path.resolve(process.env.RADIOLOGY_STORAGE_DIR)
      : path.resolve(__dirname, '../../.private_radiology_assets')
    for (const a of assets) {
      const p = path.join(baseDir, String(a.hospital), path.basename(a.storageKey))
      if (fs.existsSync(p)) fs.unlinkSync(p)
    }
    await Promise.all([
      RadiologyImageAsset.deleteMany({ hospital: { $in: hIds } }),
      RadiologyRequest.deleteMany({ hospital: { $in: hIds } }),
      RadiologyEquipment.deleteMany({ hospital: { $in: hIds } }),
      RadiologyService.deleteMany({ hospital: { $in: hIds } }),
      EmergencyCase.deleteMany({ hospital: { $in: hIds } }),
      Patient.deleteMany({ hospital: { $in: hIds } }),
      User.deleteMany({ hospital: { $in: hIds } }),
      AuditLog.deleteMany({ hospital: { $in: hIds } }),
      StaffNotification.deleteMany({ hospital: { $in: hIds } }),
      Hospital.deleteMany({ _id: { $in: hIds } }),
    ])
  }
  if (server) await new Promise((resolve) => server.close(resolve))
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
})

test('Phase 41F.2: Radiology catalog, emergency stub replacement, concurrent scheduling, DICOM/PNG upload, RBAC, report lifecycle & portal isolation', async () => {
  // 1. Service catalog & equipment
  const svcRes = await api('/radiology/services', {
    method: 'POST',
    cookie: adminCookie,
    body: { code: 'CT-HEAD', name: 'CT Head Non-Contrast', modality: 'ct', bodyRegion: 'Head', price: 2500, estimatedMinutes: 30 },
  })
  assert.equal(svcRes.status, 201)
  const svc = svcRes.data.data.service

  const eqRes = await api('/radiology/equipment', {
    method: 'POST',
    cookie: adminCookie,
    body: { equipmentId: 'CT-01', name: 'CT Scanner 1', modality: 'ct', roomLocation: 'Imaging Room 2', status: 'available' },
  })
  assert.equal(eqRes.status, 201)
  const eq = eqRes.data.data.equipment

  const eqMaintRes = await api('/radiology/equipment', {
    method: 'POST',
    cookie: adminCookie,
    body: { equipmentId: 'CT-02', name: 'CT Scanner 2', modality: 'ct', status: 'under_maintenance' },
  })
  assert.equal(eqMaintRes.status, 201)
  const eqMaint = eqMaintRes.data.data.equipment

  // 2. Emergency radiology request replaces EmergencyCase.radiologyIntegrationStub + idempotency
  const idem = `rad-idem-${crypto.randomBytes(4).toString('hex')}`
  const r1 = await api('/radiology/requests', {
    method: 'POST',
    cookie: docCookie,
    headers: { 'Idempotency-Key': idem },
    body: {
      patientId: patientA.patientId,
      serviceId: svc._id,
      sourceType: 'emergency',
      emergencyCaseId: ecA.caseNumber,
      clinicalIndication: 'Acute head trauma, rule out hemorrhage',
    },
  })
  assert.equal(r1.status, 201)
  const req1 = r1.data.data.request
  assert.match(req1.requestNumber, /^RAD-\d{4}-\d{6}$/)

  const refreshedEc = await EmergencyCase.findById(ecA._id).lean()
  assert.equal(refreshedEc.radiologyIntegrationStub.requested, true)
  assert.equal(refreshedEc.radiologyIntegrationStub.status, 'active_phase_41f2')

  const rDup = await api('/radiology/requests', {
    method: 'POST',
    cookie: docCookie,
    headers: { 'Idempotency-Key': idem },
    body: { patientId: patientA.patientId, serviceId: svc._id, clinicalIndication: 'Duplicate test' },
  })
  assert.equal(rDup.status, 200)
  assert.equal(rDup.data.duplicate, true)

  // 3. Second request for concurrent scheduling & maintenance block
  const r2 = await api('/radiology/requests', {
    method: 'POST',
    cookie: docCookie,
    body: { patientId: patientA.patientId, serviceId: svc._id, sourceType: 'opd', clinicalIndication: 'Persistent headache' },
  })
  assert.equal(r2.status, 201)
  const req2 = r2.data.data.request

  const slotTime = new Date(Date.now() + 86400000).toISOString()
  const maintBlock = await api(`/radiology/requests/${req1._id}/schedule`, {
    method: 'POST',
    cookie: techCookie,
    body: { equipmentId: eqMaint._id, scheduledStart: slotTime, durationMinutes: 30 },
  })
  assert.equal(maintBlock.status, 409)

  const [s1, s2] = await Promise.all([
    api(`/radiology/requests/${req1._id}/schedule`, { method: 'POST', cookie: techCookie, body: { equipmentId: eq._id, scheduledStart: slotTime, durationMinutes: 30 } }),
    api(`/radiology/requests/${req2._id}/schedule`, { method: 'POST', cookie: techCookie, body: { equipmentId: eq._id, scheduledStart: slotTime, durationMinutes: 30 } }),
  ])
  assert.deepEqual([s1.status, s2.status].sort(), [200, 409])

  // 4. Secure upload rejects malformed file & accepts valid PNG + DICOM magic bytes
  const badUp = await fetch(`${baseUrl}/api/v1/radiology/requests/${req1._id}/images`, {
    method: 'POST',
    headers: { Origin: ORIGIN, Cookie: techCookie, 'Content-Type': 'application/octet-stream' },
    body: Buffer.from('<svg>malicious</svg>'),
  })
  assert.equal(badUp.status, 400)

  const pngBuf = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 1 } } }).png().toBuffer()
  const pngUp = await fetch(`${baseUrl}/api/v1/radiology/requests/${req1._id}/images`, {
    method: 'POST',
    headers: { Origin: ORIGIN, Cookie: techCookie, 'Content-Type': 'image/png', 'X-File-Name': 'ct-slice.png' },
    body: pngBuf,
  })
  assert.equal(pngUp.status, 201)
  const assetId = (await pngUp.json()).data.asset._id

  const dicomBuf = Buffer.alloc(140)
  dicomBuf.write('DICM', 128, 'ascii')
  const dicomUp = await fetch(`${baseUrl}/api/v1/radiology/requests/${req1._id}/images`, {
    method: 'POST',
    headers: { Origin: ORIGIN, Cookie: techCookie, 'Content-Type': 'application/dicom', 'X-File-Name': 'study.dcm' },
    body: dicomBuf,
  })
  assert.equal(dicomUp.status, 201)

  // Cross-hospital stream blocked (404)
  const crossStream = await fetch(`${baseUrl}/api/v1/radiology/images/${assetId}/stream`, {
    headers: { Origin: ORIGIN, Cookie: otherAdminCookie },
  })
  assert.equal(crossStream.status, 404)

  // 5. Technician acquisition succeeds; technician CANNOT author/verify report (403)
  const acq = await api(`/radiology/requests/${req1._id}/acquire`, { method: 'POST', cookie: techCookie, body: { acquisitionNotes: 'Good image quality' } })
  assert.equal(acq.status, 200)
  assert.equal(acq.data.data.request.status, 'reporting_pending')

  const techReportDenied = await api(`/radiology/requests/${req1._id}/report`, { method: 'POST', cookie: techCookie, body: { findings: 'Unauthorized', impression: 'No' } })
  assert.equal(techReportDenied.status, 403)

  // 6. Radiologist drafts report — Patient Portal MUST NOT see draft report!
  const draft = await api(`/radiology/requests/${req1._id}/report`, {
    method: 'POST',
    cookie: docCookie,
    body: { findings: 'No acute intracranial hemorrhage.', impression: 'Normal non-contrast CT head.' },
  })
  assert.equal(draft.status, 201)

  const portalDraftCheck = await api(`/radiology/portal/${hospA.publicSlug}/reports`, { bearer: portalToken })
  assert.equal(portalDraftCheck.status, 200)
  assert.equal(portalDraftCheck.data.data.reports.length, 0)

  // 7. Verify & release -> visible on Patient Portal; silent overwrite blocked (409); amend preserves v1
  const ver = await api(`/radiology/requests/${req1._id}/verify`, { method: 'POST', cookie: docCookie, body: { release: true } })
  assert.equal(ver.status, 200)
  assert.equal(ver.data.data.request.status, 'released')

  const portalReleased = await api(`/radiology/portal/${hospA.publicSlug}/reports`, { bearer: portalToken })
  assert.equal(portalReleased.status, 200)
  assert.equal(portalReleased.data.data.reports.length, 1)

  const overwriteBlocked = await api(`/radiology/requests/${req1._id}/report`, { method: 'POST', cookie: docCookie, body: { findings: 'Overwrite' } })
  assert.equal(overwriteBlocked.status, 409)

  const amended = await api(`/radiology/requests/${req1._id}/amend`, {
    method: 'POST',
    cookie: docCookie,
    body: { findings: 'Updated addendum.', impression: 'Normal study; minor artifact noted.', amendmentReason: 'Quality review addendum' },
  })
  assert.equal(amended.status, 201)
  assert.equal(amended.data.data.request.reportVersions.length, 2)

  // 8. Critical finding mark & acknowledgement + authoritative reports
  const crit = await api(`/radiology/requests/${req1._id}/critical`, { method: 'POST', cookie: docCookie, body: { note: 'Urgent callback requested' } })
  assert.equal(crit.status, 200)
  assert.equal(crit.data.data.request.isCritical, true)

  const ack = await api(`/radiology/requests/${req1._id}/critical/ack`, { method: 'POST', cookie: docCookie, body: { note: 'Acknowledged by duty team' } })
  assert.equal(ack.status, 200)
  assert.equal(ack.data.data.request.criticalAcknowledgements.length, 1)

  const repRes = await api('/radiology/reports', { cookie: adminCookie })
  assert.equal(repRes.status, 200)
  assert.equal(repRes.data.data.totalRequests, 2)
  assert.equal(repRes.data.data.totalBilledPaise, 500000)
})

