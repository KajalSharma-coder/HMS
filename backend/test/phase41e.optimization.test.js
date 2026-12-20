const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const sharp = require('sharp')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase41e-test-jwt-secret-key-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const AuditLog = require('../src/models/AuditLog')
const Payment = require('../src/models/Payment')
const Expense = require('../src/models/Expense')
const Notification = require('../src/models/Notification')
const BrandingAsset = require('../src/models/BrandingAsset')
const { Prescription } = require('../src/models/Operations')
const { findOrphanBrandingAssets } = require('../src/scripts/cleanupOrphanBrandingAssets')

let server
let baseUrl
let hospital
let adminUser
let adminCookie
let department
let doctor

const ORIGIN = 'http://localhost:5173'

function signCookie(user) {
  const token = jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: '1h',
    issuer: 'careflow-hms',
    audience: 'careflow-users',
  })
  return `${process.env.COOKIE_NAME}=${token}`
}

async function apiJson(route, { method = 'GET', cookie = '', body } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

async function makePngBuffer(r = 8, g = 126, b = 139) {
  return sharp({
    create: { width: 16, height: 16, channels: 4, background: { r, g, b, alpha: 1 } },
  }).png().toBuffer()
}

before(async () => {
  const target = resolveTestTarget()
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(target.uri)
  }
  await verifyConnectedTestDatabase(mongoose.connection, target)

  const code = `P41E-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  hospital = await Hospital.create({
    code,
    name: 'Phase 41E Test Hospital',
    publicSlug: `p41e-${crypto.randomBytes(4).toString('hex')}`,
    email: `${code.toLowerCase()}@test.local`,
    phone: '9998887776',
    address: '100 Optimization Way',
    isActive: true,
    settings: { currency: 'INR', timezone: 'Asia/Kolkata' },
  })

  adminUser = await User.create({
    employeeId: `ADM-${code}`,
    name: 'Phase 41E Admin',
    email: `admin-${code.toLowerCase()}@test.local`,
    password: '$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    role: 'hospital_admin',
    hospital: hospital._id,
    isActive: true,
  })
  adminCookie = signCookie(adminUser)

  department = await Department.create({
    hospital: hospital._id,
    slug: `dept-${code.toLowerCase()}`,
    name: 'General Medicine',
    isActive: true,
  })

  doctor = await Doctor.create({
    hospital: hospital._id,
    doctorId: `DOC-${code}`,
    fullName: 'Dr. Optimization Test',
    department: department._id,
    qualification: 'MBBS, MD',
    specialization: 'Internal Medicine',
    experience: 5,
    mobile: '9876543210',
    consultationFees: 500,
    isActive: true,
  })

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      baseUrl = `http://127.0.0.1:${addr.port}`
      resolve()
    })
  })
})

after(async () => {
  if (hospital?._id) {
    await Promise.all([
      BrandingAsset.deleteMany({ hospital: hospital._id }),
      Doctor.deleteMany({ hospital: hospital._id }),
      Department.deleteMany({ hospital: hospital._id }),
      User.deleteMany({ hospital: hospital._id }),
      AuditLog.deleteMany({ hospital: hospital._id }),
      Hospital.deleteMany({ _id: hospital._id }),
    ])
  }
  if (server) await new Promise((resolve) => server.close(resolve))
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
})

test('CF-AUDIT-034: required compound indexes and bounded report queries exist', async () => {
  const hasIndex = (schema, expected) =>
    schema.indexes().some(([fields]) => Object.entries(expected).every(([k, v]) => fields[k] === v))

  assert.ok(hasIndex(AuditLog.schema, { hospital: 1, createdAt: -1 }), 'AuditLog needs { hospital: 1, createdAt: -1 }')
  assert.ok(hasIndex(AuditLog.schema, { hospital: 1, action: 1, createdAt: -1 }), 'AuditLog needs { hospital: 1, action: 1, createdAt: -1 }')
  assert.ok(hasIndex(Payment.schema, { hospital: 1, status: 1, capturedAt: -1 }), 'Payment needs { hospital: 1, status: 1, capturedAt: -1 }')
  assert.ok(hasIndex(Payment.schema, { hospital: 1, serviceType: 1, status: 1 }), 'Payment needs { hospital: 1, serviceType: 1, status: -1 }')
  assert.ok(hasIndex(Expense.schema, { hospital: 1, status: 1, createdAt: -1 }), 'Expense needs { hospital: 1, status: 1, createdAt: -1 }')
  assert.ok(hasIndex(Notification.schema, { hospital: 1, channel: 1, status: 1, createdAt: -1 }), 'Notification needs channel+status compound index')
  assert.ok(hasIndex(Notification.schema, { hospital: 1, staffUser: 1, createdAt: -1 }), 'Notification needs staffUser compound index')
  assert.ok(hasIndex(Patient.schema, { hospital: 1, email: 1 }), 'Patient needs { hospital: 1, email: 1 }')
  assert.ok(hasIndex(Prescription.schema, { hospital: 1, status: 1, createdAt: -1 }), 'Prescription needs { hospital: 1, status: 1, createdAt: -1 }')

  const reportsSrc = fs.readFileSync(path.resolve(__dirname, '../src/routes/operationsReports.js'), 'utf8')
  assert.ok(reportsSrc.includes('.limit(10000).lean()'), 'operationsReports should bound large report queries')

  const appointmentsSrc = fs.readFileSync(path.resolve(__dirname, '../src/routes/appointments.js'), 'utf8')
  assert.ok(appointmentsSrc.includes('.select(\'_id\').limit(500).lean()'), 'appointments search should bound patient lookup')

  const res = await apiJson('/api/v1/operations/analytics', { cookie: adminCookie })
  assert.equal(res.status, 200)
  assert.equal(res.data.success, true)

  const finRes = await apiJson('/api/v1/operations/reports/financial', { cookie: adminCookie })
  assert.equal(finRes.status, 200)
  assert.equal(finRes.data.success, true)
})

test('CF-AUDIT-035: BrandingAsset lifecycle cleans up replaced and deleted hospital logos and doctor photos', async () => {
  const png1 = await makePngBuffer(8, 126, 139)
  const png2 = await makePngBuffer(16, 180, 190)

  const up1 = await fetch(`${baseUrl}/api/v1/hospitals/${hospital._id}/branding/logo`, {
    method: 'POST',
    headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'image/png' },
    body: png1,
  })
  assert.equal(up1.status, 201)
  const hAfter1 = await Hospital.findById(hospital._id).select('settings.branding.logoFile').lean()
  const firstLogoFile = hAfter1.settings.branding.logoFile
  assert.ok(firstLogoFile)

  const up2 = await fetch(`${baseUrl}/api/v1/hospitals/${hospital._id}/branding/logo`, {
    method: 'POST',
    headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'image/png' },
    body: png2,
  })
  assert.equal(up2.status, 201)
  const hAfter2 = await Hospital.findById(hospital._id).select('settings.branding.logoFile').lean()
  const secondLogoFile = hAfter2.settings.branding.logoFile
  assert.notEqual(secondLogoFile, firstLogoFile)
  assert.equal(await BrandingAsset.countDocuments({ filename: firstLogoFile }), 0, 'Replaced logo BrandingAsset should be deleted')
  assert.equal(await BrandingAsset.countDocuments({ filename: secondLogoFile }), 1, 'New logo BrandingAsset should exist')

  const delLogo = await fetch(`${baseUrl}/api/v1/hospitals/${hospital._id}/branding/logo`, {
    method: 'DELETE',
    headers: { Origin: ORIGIN, Cookie: adminCookie },
  })
  assert.equal(delLogo.status, 200)
  assert.equal(await BrandingAsset.countDocuments({ filename: secondLogoFile }), 0, 'Deleted logo BrandingAsset should be removed')

  const docUp1 = await fetch(`${baseUrl}/api/v1/doctors/${doctor._id}/photo`, {
    method: 'POST',
    headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'image/png' },
    body: png1,
  })
  assert.equal(docUp1.status, 201)
  const doc1 = await Doctor.findById(doctor._id).select('profilePhoto').lean()
  const docFile1 = doc1.profilePhoto.split('/photo/')[1]
  assert.ok(docFile1)

  const docUp2 = await fetch(`${baseUrl}/api/v1/doctors/${doctor._id}/photo`, {
    method: 'POST',
    headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'image/png' },
    body: png2,
  })
  assert.equal(docUp2.status, 201)
  const doc2 = await Doctor.findById(doctor._id).select('profilePhoto').lean()
  const docFile2 = doc2.profilePhoto.split('/photo/')[1]
  assert.notEqual(docFile2, docFile1)
  assert.equal(await BrandingAsset.countDocuments({ filename: docFile1 }), 0, 'Replaced doctor photo BrandingAsset should be deleted')

  const orphan = await BrandingAsset.create({
    filename: `orphan-${crypto.randomBytes(4).toString('hex')}.png`,
    hospital: hospital._id,
    kind: 'hospital_logo',
    mime: 'image/png',
    data: png1,
    sizeBytes: png1.length,
  })
  const dryRun = await findOrphanBrandingAssets()
  assert.ok(dryRun.orphans.some((o) => String(o._id) === String(orphan._id)), 'Orphan cleanup scanner should detect unreferenced BrandingAsset')
  await BrandingAsset.deleteOne({ _id: orphan._id })

  const docDel = await fetch(`${baseUrl}/api/v1/doctors/${doctor._id}/photo`, {
    method: 'DELETE',
    headers: { Origin: ORIGIN, Cookie: adminCookie },
  })
  assert.equal(docDel.status, 200)
  assert.equal(await BrandingAsset.countDocuments({ filename: docFile2 }), 0, 'Deleted doctor photo BrandingAsset should be removed')
})

