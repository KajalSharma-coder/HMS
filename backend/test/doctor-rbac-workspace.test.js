const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'doctor-rbac-workspace-secret-min-32'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const User = require('../src/models/User')

const ORIGIN = 'http://localhost:5173'

function cookieFor(u) {
  const t = jwt.sign(
    { sub: String(u._id), authVersion: u.authVersion || 0 },
    process.env.JWT_SECRET,
    { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' }
  )
  return `${process.env.COOKIE_NAME}=${t}`
}

describe('Doctor Dashboard RBAC — Ordinary vs Specialist Clinical Boundaries', () => {
  let server
  let baseUrl
  let hospital
  let dept
  let ordinaryDoc
  let specialistDoc
  let ordinaryCookie
  let specialistCookie
  let savedOrigins

  async function api(method, urlPath, cookie, body) {
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Origin: ORIGIN,
        Cookie: cookie,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: resp.status, json: await resp.json().catch(() => ({})) }
  }

  before(async () => {
    savedOrigins = process.env.ALLOWED_ORIGINS
    process.env.ALLOWED_ORIGINS = ORIGIN
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    const suffix = Date.now().toString(36)
    hospital = await Hospital.create({
      name: `Doctor RBAC Hosp ${suffix}`,
      code: `DRB-${suffix}`.slice(0, 16),
      email: `drb-${suffix}@example.test`,
      publicSlug: `drb-${suffix}`,
      isActive: true,
    })
    dept = await Department.create({
      hospital: hospital._id,
      name: 'General Medicine',
      slug: `gm-${suffix}`.slice(0, 16),
      code: `GM-${suffix}`.slice(0, 12),
      isActive: true,
    })

    ordinaryDoc = await User.create({
      name: 'Dr. Ordinary',
      email: `ord-doc-${suffix}@example.test`,
      password: 'Password@12345',
      role: 'doctor',
      hospital: hospital._id,
      department: dept._id,
      isActive: true,
    })
    specialistDoc = await User.create({
      name: 'Dr. Specialist Surgeon',
      email: `spec-doc-${suffix}@example.test`,
      password: 'Password@12345',
      role: 'doctor',
      hospital: hospital._id,
      department: dept._id,
      permissionOverrides: { allow: ['emergency:view', 'ot:view', 'bloodbank:view', 'radiology:report'] },
      isActive: true,
    })

    ordinaryCookie = cookieFor(ordinaryDoc)
    specialistCookie = cookieFor(specialistDoc)

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`
        resolve()
      })
    })
  })

  after(async () => {
    try {
      if (server) await new Promise((resolve) => server.close(resolve))
      await Promise.all([
        User.deleteMany({ _id: { $in: [ordinaryDoc?._id, specialistDoc?._id].filter(Boolean) } }),
        Department.deleteMany({ _id: dept?._id }),
        Hospital.deleteMany({ _id: hospital?._id }),
      ])
    } finally {
      if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS
      else process.env.ALLOWED_ORIGINS = savedOrigins
      await mongoose.disconnect()
    }
  })

  it('ordinary doctor can access clinical core but is blocked (403) from Emergency, OT, Blood Bank, Insurance, Pharmacy management, Accounts, and Backup', async () => {
    // Allowed default clinical endpoints
    assert.equal((await api('GET', '/api/v1/dashboard/stats', ordinaryCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/patients', ordinaryCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/appointments', ordinaryCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/operations/prescriptions', ordinaryCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/tests', ordinaryCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/radiology/requests', ordinaryCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/admissions', ordinaryCookie)).status, 200)

    // Blocked specialist / administrative / financial endpoints
    assert.equal((await api('GET', '/api/v1/emergency/cases', ordinaryCookie)).status, 403)
    assert.equal((await api('GET', '/api/v1/ot/cases', ordinaryCookie)).status, 403)
    assert.equal((await api('GET', '/api/v1/blood-bank/requests', ordinaryCookie)).status, 403)
    assert.equal((await api('GET', '/api/v1/insurance/cases', ordinaryCookie)).status, 403)
    assert.equal((await api('POST', '/api/v1/operations/medicines', ordinaryCookie, { code: 'X', name: 'X', sellingPrice: 10 })).status, 403)
    assert.equal((await api('POST', '/api/v1/operations/dispensings', ordinaryCookie, { items: [] })).status, 403)
    assert.equal((await api('GET', '/api/v1/accounts/summary', ordinaryCookie)).status, 403)
    assert.equal((await api('GET', '/api/v1/backup/jobs', ordinaryCookie)).status, 403)
  })

  it('specialist doctor gains conditional Emergency/OT/BloodBank access while still blocked (403) from Insurance, Pharmacy management, Accounts, and Backup', async () => {
    assert.equal((await api('GET', '/api/v1/emergency/cases', specialistCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/ot/cases', specialistCookie)).status, 200)
    assert.equal((await api('GET', '/api/v1/blood-bank/requests', specialistCookie)).status, 200)

    assert.equal((await api('GET', '/api/v1/insurance/cases', specialistCookie)).status, 403)
    assert.equal((await api('POST', '/api/v1/operations/medicines', specialistCookie, { code: 'X', name: 'X', sellingPrice: 10 })).status, 403)
    assert.equal((await api('GET', '/api/v1/accounts/summary', specialistCookie)).status, 403)
    assert.equal((await api('GET', '/api/v1/backup/jobs', specialistCookie)).status, 403)
  })
})

