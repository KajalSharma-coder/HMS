require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const AuditLog = require('../src/models/AuditLog')
const PlatformSettings = require('../src/models/PlatformSettings')

describe('Phase 18 platform and tenant lifecycle', { concurrency: 1 }, () => {
  let server, base, superAdmin, hospital, secondHospital, patient, admin, adminCookie, superCookie, stamp
  const cookieName = () => process.env.COOKIE_NAME || 'hms_token'
  const tokenCookie = (user) => `${cookieName()}=${jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '30m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
  const call = (path, { cookie = adminCookie, method = 'GET', body } = {}) => fetch(`${base}${path}`, { method, headers: { Origin: 'http://localhost:5173', ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })

  before(async () => {
    const target = resolveTestTarget(process.env)
    assert.ok(process.env.JWT_SECRET?.length >= 32, 'Configure a synthetic test JWT secret')
    await connectDatabase()
    await verifyConnectedTestDatabase(mongoose.connection, target)
    stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
    superAdmin = await User.create({ name: 'Synthetic Platform Admin', email: `phase18-platform-${stamp}@example.test`, password: await User.hashPassword('Synthetic-Platform-Password-123'), role: 'super_admin' })
    superCookie = tokenCookie(superAdmin)
    server = app.listen(0)
    await new Promise(resolve => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    const hospitals = [hospital?._id, secondHospital?._id].filter(Boolean)
    if (hospitals.length) {
      await Promise.all([
        Patient.deleteMany({ hospital: { $in: hospitals } }),
        Appointment.deleteMany({ hospital: { $in: hospitals } }),
        AuditLog.deleteMany({ hospital: { $in: hospitals } }),
        User.deleteMany({ hospital: { $in: hospitals } }),
        Hospital.deleteMany({ _id: { $in: hospitals } }),
      ])
    }
    if (superAdmin) await User.deleteOne({ _id: superAdmin._id })
    await mongoose.disconnect()
  })

  test('onboards a hospital, returns no password, and provides defaults and a working QR portal URL', async () => {
    const response = await call('/hospitals', { cookie: superCookie, method: 'POST', body: { name: `Phase 18 Hospital ${stamp}`, code: `P18-${stamp}`, email: `contact-${stamp}@example.test`, admin: { name: 'Synthetic Hospital Admin', email: `admin-${stamp}@example.test`, password: 'Synthetic-Hospital-Password-123' } } })
    assert.equal(response.status, 201)
    const result = (await response.json()).data
    hospital = await Hospital.findById(result.hospital._id)
    assert.ok(hospital.publicSlug)
    assert.equal(hospital.settings.revisitFreeDays, 30)
    assert.equal(hospital.settings.timezone, 'Asia/Kolkata')
    assert.deepEqual(hospital.settings.modules?.toObject?.() || hospital.settings.modules || {}, {})
    assert.equal(Object.hasOwn(result.administrator, 'password'), false)
    assert.equal(Object.hasOwn(result.hospital, 'password'), false)
    admin = await User.findById(result.administrator.id).select('+password')
    assert.equal(admin.role, 'hospital_admin')
    assert.notEqual(admin.password, 'Synthetic-Hospital-Password-123')
    adminCookie = tokenCookie(admin)
    const qr = await call(`/hospitals/${hospital._id}/qr`, { cookie: superCookie })
    assert.equal(qr.status, 200)
    assert.match((await qr.json()).data.url, new RegExp(`/portal/${hospital.publicSlug}$`))
    assert.ok(await AuditLog.exists({ hospital: hospital._id, actor: superAdmin._id, action: 'hospital.create' }))
  })

  test('Super Admin can add a scoped hospital administrator without exposing credentials or granting escalation', async () => {
    const payload = { name: 'Additional Synthetic Administrator', email: `additional-${stamp}@example.test`, password: 'Synthetic-Additional-Password-123' }
    let response = await call(`/hospitals/${hospital._id}/administrators`, { cookie: superCookie, method: 'POST', body: payload })
    assert.equal(response.status, 201)
    const result = (await response.json()).data.administrator
    assert.equal(result.role, 'hospital_admin')
    assert.equal(String(await User.findById(result.id).then(row => row.hospital)), String(hospital._id))
    assert.equal(Object.hasOwn(result, 'password'), false)
    assert.equal(await User.findById(result.id).select('+password').then(row => row.verifyPassword(payload.password)), true)
    assert.equal((await call(`/hospitals/${hospital._id}/administrators`, { cookie: adminCookie, method: 'POST', body: { ...payload, email: `forbidden-${stamp}@example.test` } })).status, 403)
    response = await call(`/hospitals/${hospital._id}/administrators`, { cookie: superCookie, method: 'POST', body: payload })
    assert.equal(response.status, 409)
    assert.ok(await AuditLog.exists({ hospital: hospital._id, actor: superAdmin._id, action: 'hospital.administrator.create', resourceId: String(result.id) }))
  })

  test('administrator suspension and password reset revoke existing sessions without exposing credentials', async () => {
    const record = await call(`/hospitals/${hospital._id}/administrators` , { cookie: superCookie })
    assert.equal(record.status, 200)
    const admins = (await record.json()).data.administrators
    assert.equal(admins.length, 2)
    assert.equal(Object.hasOwn(admins[0], 'password'), false)
    let response = await call(`/hospitals/${hospital._id}/administrators/${admin._id}/status`, { cookie: superCookie, method: 'PATCH', body: { isActive: false } })
    assert.equal(response.status, 200)
    assert.equal((await call('/auth/me')).status, 401)
    await call(`/hospitals/${hospital._id}/administrators/${admin._id}/status`, { cookie: superCookie, method: 'PATCH', body: { isActive: true } })
    admin = await User.findById(admin._id)
    adminCookie = tokenCookie(admin)
    assert.equal((await call(`/hospitals/${hospital._id}/administrators/${admin._id}/reset-password`, { cookie: superCookie, method: 'POST', body: { password: 'Synthetic-Reset-Password-123' } })).status, 200)
    assert.equal((await call('/auth/me')).status, 401)
    response = await call('/auth/login', { cookie: undefined, method: 'POST', body: { email: admin.email, password: 'Synthetic-Reset-Password-123' } })
    assert.equal(response.status, 200)
    assert.equal(JSON.stringify(await response.json()).includes('Synthetic-Reset-Password-123'), false)
    assert.ok(await AuditLog.exists({ hospital: hospital._id, action: 'hospital.administrator.suspend' }))
    assert.ok(await AuditLog.exists({ hospital: hospital._id, action: 'hospital.administrator.password_reset' }))
  })

  test('hospital suspension preserves records, denies tenant APIs, and restoration resumes authorized access', async () => {
    patient = await Patient.create({ hospital: hospital._id, patientId: `P18-${stamp}`, fullName: 'Synthetic Continuity Patient', gender: 'prefer_not_to_say', mobile: '9990001122' })
    admin = await User.findById(admin._id)
    adminCookie = tokenCookie(admin)
    let response = await call(`/hospitals/${hospital._id}/toggle-status`, { cookie: superCookie, method: 'PATCH' })
    assert.equal(response.status, 200)
    let directory = await call('/hospitals?status=inactive', { cookie: superCookie })
    assert.equal((await directory.json()).data.hospitals.some(row => String(row._id) === String(hospital._id)), true)
    assert.equal((await call('/patients')).status, 403)
    assert.ok(await Patient.exists({ _id: patient._id, hospital: hospital._id }))
    response = await call(`/hospitals/${hospital._id}/toggle-status`, { cookie: superCookie, method: 'PATCH' })
    assert.equal(response.status, 200)
    directory = await call('/hospitals?status=active', { cookie: superCookie })
    assert.equal((await directory.json()).data.hospitals.some(row => String(row._id) === String(hospital._id)), true)
    assert.equal((await call(`/patients/${patient.patientId}`)).status, 200)
    assert.ok(await AuditLog.exists({ hospital: hospital._id, action: 'hospital.deactivate' }))
    assert.ok(await AuditLog.exists({ hospital: hospital._id, action: 'hospital.activate' }))
  })

  test('module restrictions apply to direct APIs while unaffected tenant workflows remain available', async () => {
    secondHospital = await Hospital.create({ name: `Phase 18 Other ${stamp}`, code: `P18O-${stamp}` })
    const foreignPatient = await Patient.create({ hospital: secondHospital._id, patientId: `P18O-${stamp}`, fullName: 'Synthetic Other Patient', gender: 'female', mobile: '9990001133' })
    assert.equal((await call(`/patients/${foreignPatient.patientId}`)).status, 404)
    const appointment = await Appointment.create({ appointmentId: `P18A-${stamp}`, hospital: hospital._id, patient: patient._id, doctor: new mongoose.Types.ObjectId(), department: new mongoose.Types.ObjectId(), appointmentDate: new Date(), slotStart: '09:00', tokenNumber: 1 })
    let data = await call('/appointments', { cookie: superCookie })
    assert.equal((await data.json()).data.appointments.length, 0, 'unscoped platform reads do not expose tenant appointment records')
    data = await call(`/appointments?hospital=${hospital._id}`, { cookie: superCookie })
    assert.equal((await data.json()).data.appointments.some(row => row.appointmentId === appointment.appointmentId), true)
    for (let attempt = 0; attempt < 20 && !await AuditLog.exists({ hospital: hospital._id, actor: superAdmin._id, action: 'platform.support.read' }); attempt += 1) await new Promise(resolve => setTimeout(resolve, 10))
    assert.ok(await AuditLog.exists({ hospital: hospital._id, actor: superAdmin._id, action: 'platform.support.read' }))
    const setting = await call(`/hospitals/${hospital._id}/modules`, { cookie: superCookie, method: 'PUT', body: { modules: { patients: false, appointments: true } } })
    assert.equal(setting.status, 200)
    assert.equal((await call('/patients')).status, 403)
    assert.equal((await call(`/patients/${foreignPatient.patientId}`)).status, 403)
    assert.ok(await Patient.exists({ _id: patient._id, hospital: hospital._id }))
    assert.equal((await call('/appointments')).status, 200)
    const dashboard = await call('/dashboard/stats', { cookie: superCookie })
    assert.equal((await dashboard.json()).data.recentTransactions.length, 0, 'platform dashboard does not return patient named payment rows')
    assert.ok(await AuditLog.exists({ hospital: hospital._id, action: 'hospital.modules.update' }))
  })

  test('tenant admins cannot escalate, Super Admin cannot read patient records, and appearance remains preset-governed', async () => {
    let response = await call('/users', { method: 'POST', body: { name: 'Escalation Attempt', email: `escalate-${stamp}@example.test`, password: 'Synthetic-Escalation-123', role: 'super_admin', hospital: hospital._id } })
    assert.equal(response.status, 400)
    assert.equal((await call(`/patients/${patient.patientId}`, { cookie: superCookie })).status, 403)
    const platformAppearance = await call('/hospitals/platform/appearance', { cookie: superCookie })
    assert.equal(platformAppearance.status, 200)
    const { presets } = (await platformAppearance.json()).data
    assert.equal(presets.themes.length, 100)
    assert.equal(presets.layouts.length, 100)
    assert.equal((await call(`/hospitals/${hospital._id}/appearance`, { method: 'PUT', body: { theme: 'not-approved', layout: 'not-approved', language: 'en' } })).status, 400)
  })

  test('platform theme and layout availability gates hospital appearance choices', async () => {
    const original = await PlatformSettings.findOne({ key: 'appearance' }).lean()
    try {
      const get = await call('/hospitals/platform/appearance', { cookie: superCookie })
      const { presets } = (await get.json()).data
      const theme = presets.themes[0].id, layout = presets.layouts[0].id
      const update = await call('/hospitals/platform/appearance', { cookie: superCookie, method: 'PUT', body: { defaultTheme: theme, defaultLayout: layout, availableThemes: [theme], availableLayouts: [layout], defaultLanguage: 'en' } })
      assert.equal(update.status, 200)
      assert.equal((await call(`/hospitals/${hospital._id}/appearance`, { cookie: adminCookie, method: 'PUT', body: { theme, layout, language: 'en' } })).status, 200)
      assert.equal((await call(`/hospitals/${hospital._id}/appearance`, { cookie: adminCookie, method: 'PUT', body: { theme: presets.themes[1].id, layout, language: 'en' } })).status, 400)
    } finally {
      if (original) await PlatformSettings.updateOne({ key: 'appearance' }, { $set: { defaultTheme: original.defaultTheme, defaultLayout: original.defaultLayout, availableThemes: original.availableThemes, availableLayouts: original.availableLayouts, defaultLanguage: original.defaultLanguage } })
      else await PlatformSettings.deleteOne({ key: 'appearance' })
    }
  })
})
