const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const http = require('node:http')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Patient = require('../src/models/Patient')
const Notification = require('../src/models/Notification')
const NotificationPreference = require('../src/models/NotificationPreference')
const PushSubscription = require('../src/models/PushSubscription')
const { notifyEvent, processOne } = require('../src/services/notifications')
const { notifyStaff } = require('../src/services/staffNotifications')
const { validatePushEndpoint, setPushTransportForTest } = require('../src/services/webPush')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

describe('Phase 35 Web Push, VAPID security, privacy & outbox delivery', () => {
  let server, baseUrl
  let hospA, hospB, deptA
  let adminA, docUser, staffUser, patientA, patientB
  let adminACookie, staffCookie, ptAToken, ptBToken

  const staffCookieFor = (u) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
  const patientTokenFor = (p, h) => jwt.sign({ sub: String(p._id), hospital: String(h._id) }, process.env.JWT_SECRET, { issuer: 'careflow-hms', audience: 'hms-patient-portal', expiresIn: '15m' })

  async function api(p, method = 'GET', body, { cookie = '', bearer = '' } = {}) {
    const headers = { Origin: 'http://localhost:5173' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    if (bearer) headers.Authorization = `Bearer ${bearer}`
    const res = await fetch(`${baseUrl}/api/v1${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
    const data = await res.json().catch(() => ({}))
    return { status: res.status, data }
  }

  before(async () => {
    const target = resolveTestTarget()
    if (mongoose.connection.readyState === 0) await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    await new Promise((resolve) => {
      server = http.createServer(app)
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`
        resolve()
      })
    })

    const stamp = Date.now().toString(36)
    const hash = await User.hashPassword('Phase35Test@123')
    hospA = await Hospital.create({
      name: `P35 Hospital A ${stamp}`,
      code: `P35A-${stamp}`,
      slug: `p35a-${stamp}`,
      qrSlug: `p35a-${stamp}`,
      publicSlug: `p35a-${stamp}`,
      isActive: true,
      settings: { notifications: { enabled: true, pushEnabled: true, emailEnabled: false, whatsappEnabled: false, smsEnabled: false } },
    })
    hospB = await Hospital.create({
      name: `P35 Hospital B ${stamp}`,
      code: `P35B-${stamp}`,
      slug: `p35b-${stamp}`,
      qrSlug: `p35b-${stamp}`,
      publicSlug: `p35b-${stamp}`,
      isActive: true,
    })
    deptA = await Department.create({ hospital: hospA._id, name: 'Cardiology', code: `CAR-${stamp}`, slug: `cardio-${stamp}` })
    adminA = await User.create({ name: 'P35 Admin', email: `admin35-${stamp}@p35.test`, password: hash, role: 'hospital_admin', hospital: hospA._id, employeeId: `EMP35-ADM-${stamp}`, customPermissions: ['*'] })
    docUser = await User.create({ name: 'P35 Doctor', email: `doc35-${stamp}@p35.test`, password: hash, role: 'doctor', hospital: hospA._id, employeeId: `EMP35-DOC-${stamp}` })
    staffUser = await User.create({ name: 'P35 Reception', email: `rec35-${stamp}@p35.test`, password: hash, role: 'receptionist', hospital: hospA._id, employeeId: `EMP35-REC-${stamp}` })
    adminACookie = staffCookieFor(adminA)
    staffCookie = staffCookieFor(staffUser)

    patientA = await Patient.create({ hospital: hospA._id, patientId: `HMS-2026-95${String(Date.now()).slice(-4)}`, fullName: 'Secret Patient Name A', age: 29, gender: 'female', mobile: '9876500001', email: `pta-${stamp}@p35.test`, emailVerified: true, department: deptA._id })
    patientB = await Patient.create({ hospital: hospB._id, patientId: `HMS-2026-96${String(Date.now()).slice(-4)}`, fullName: 'Secret Patient Name B', age: 40, gender: 'male', mobile: '9876500002', email: `ptb-${stamp}@p35.test`, emailVerified: true })
    ptAToken = patientTokenFor(patientA, hospA)
    ptBToken = patientTokenFor(patientB, hospB)
  })

  after(async () => {
    setPushTransportForTest(null)
    if (server) await new Promise((resolve) => server.close(resolve))
    const hIds = [hospA?._id, hospB?._id].filter(Boolean)
    if (hIds.length) {
      await Promise.all([
        PushSubscription.deleteMany({ hospital: { $in: hIds } }),
        Notification.deleteMany({ hospital: { $in: hIds } }),
        NotificationPreference.deleteMany({ hospital: { $in: hIds } }),
        Patient.deleteMany({ hospital: { $in: hIds } }),
        User.deleteMany({ hospital: { $in: hIds } }),
        Department.deleteMany({ hospital: { $in: hIds } }),
        Hospital.deleteMany({ _id: { $in: hIds } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('SSRF validation rejects non-HTTPS, localhost, and private IP push endpoints', () => {
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://localhost/push',
      'https://127.0.0.1/push',
      'https://169.254.169.254/latest/meta-data/',
      'https://192.168.1.10/push',
      'https://10.0.0.5/push',
      'https://[::1]/push',
      'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    ]) {
      assert.throws(() => validatePushEndpoint(bad), /HTTPS|Private|not allowed|credentials/)
    }
    const valid = validatePushEndpoint('https://fcm.googleapis.com/fcm/send/valid-token-123456')
    assert.ok(valid.startsWith('https://fcm.googleapis.com/'))
  })

  test('subscription registration, account-switch isolation, logout revocation, and suspension revocation', async () => {
    const sharedEndpoint = `https://fcm.googleapis.com/fcm/send/shared-${Date.now()}`
    const subPayload = { endpoint: sharedEndpoint, keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8', auth: 'tBHItJI5svbpez7KI4CCXg' } }

    // Cross-hospital patient token cannot subscribe on hospA portal
    const cross = await api(`/notifications/portal/${hospA.publicSlug}/push/subscribe`, 'POST', { subscription: subPayload }, { bearer: ptBToken })
    assert.ok([401, 403, 404].includes(cross.status))

    // Patient A subscribes
    const pSub = await api(`/notifications/portal/${hospA.publicSlug}/push/subscribe`, 'POST', { subscription: subPayload }, { bearer: ptAToken })
    assert.equal(pSub.status, 201)

    // Staff B subscribes on the same browser endpoint -> Patient A binding must be deactivated
    const sSub = await api('/notifications/push/subscribe', 'POST', { subscription: subPayload }, { cookie: staffCookie })
    assert.equal(sSub.status, 201)

    const ptActiveCount = await PushSubscription.countDocuments({ patient: patientA._id, isActive: true })
    assert.equal(ptActiveCount, 0)
    const staffActiveCount = await PushSubscription.countDocuments({ staffUser: staffUser._id, isActive: true })
    assert.equal(staffActiveCount, 1)

    // Staff logout revokes their active push subscription
    const out = await api('/auth/logout', 'POST', {}, { cookie: staffCookie })
    assert.equal(out.status, 200)
    assert.equal(await PushSubscription.countDocuments({ staffUser: staffUser._id, isActive: true }), 0)

    // Re-subscribe and suspend employee -> revokes subscription
    await api('/notifications/push/subscribe', 'POST', { subscription: subPayload }, { cookie: staffCookie })
    assert.equal(await PushSubscription.countDocuments({ staffUser: staffUser._id, isActive: true }), 1)
    const susp = await api(`/users/${staffUser._id}/toggle-status`, 'PATCH', {}, { cookie: adminACookie })
    assert.equal(susp.status, 200)
    assert.equal(await PushSubscription.countDocuments({ staffUser: staffUser._id, isActive: true }), 0)
  })

  test('privacy-preserving push payloads omit PHI, deduplicate events, honor opt-out, expire stale jobs, and clean up 410 subscriptions', async () => {
    const ptEndpoint = `https://updates.push.services.mozilla.com/wpush/v2/pt-${Date.now()}`
    const docEndpoint = `https://updates.push.services.mozilla.com/wpush/v2/doc-${Date.now()}`
    const keys = { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8', auth: 'tBHItJI5svbpez7KI4CCXg' }

    await api(`/notifications/portal/${hospA.publicSlug}/push/subscribe`, 'POST', { subscription: { endpoint: ptEndpoint, keys } }, { bearer: ptAToken })
    await api('/notifications/push/subscribe', 'POST', { subscription: { endpoint: docEndpoint, keys } }, { cookie: staffCookieFor(docUser) })

    // Trigger patient booking event + duplicate
    const key = `p35:apt:${Date.now()}`
    const r1 = await notifyEvent({ hospitalId: hospA._id, patientId: patientA._id, eventType: 'appointment_booked', referenceId: 'APT-35-01', idempotencyKey: key })
    const r2 = await notifyEvent({ hospitalId: hospA._id, patientId: patientA._id, eventType: 'appointment_booked', referenceId: 'APT-35-01', idempotencyKey: key })
    assert.equal(r1.length, 1)
    assert.equal(r2.length, 1)
    assert.equal(String(r1[0]._id), String(r2[0]._id))

    // Trigger staff notification -> lock-screen text must NOT contain patient name
    await notifyStaff({
      hospitalId: hospA._id,
      recipientUser: docUser._id,
      serviceType: 'appointment',
      referenceId: 'APT-35-01',
      title: 'New Appointment',
      message: 'Appointment booked',
      patientName: 'Secret Patient Name A',
      targetNav: 'Appointments',
    })
    await new Promise((r) => setTimeout(r, 150))

    const sentPayloads = []
    setPushTransportForTest(async (sub, json) => {
      sentPayloads.push({ endpoint: sub.endpoint, payload: JSON.parse(json) })
      if (sub.endpoint === docEndpoint) {
        const err = new Error('Gone')
        err.statusCode = 410
        throw err
      }
    })

    while (await processOne({ hospitalId: hospA._id })) { /* drain queue */ }

    const docPayload = sentPayloads.find((p) => p.endpoint === docEndpoint)
    assert.ok(docPayload, 'Doctor push transport should have been invoked')
    assert.equal(docPayload.payload.body.includes('Secret Patient Name A'), false, 'Staff push must not expose patient name')
    assert.ok(docPayload.payload.url.startsWith('/?nav='), 'Push click URL must be a safe internal route')

    // 410 response must have deactivated docUser's expired subscription
    assert.equal(await PushSubscription.countDocuments({ staffUser: docUser._id, isActive: true }), 0)

    // Expired notification is cancelled without invoking transport
    const beforeExpiredCount = sentPayloads.length
    await Notification.create({
      hospital: hospA._id,
      patient: patientA._id,
      channel: 'push',
      eventType: 'appointment_reminder',
      category: 'appointments',
      renderedText: 'Expired reminder',
      idempotencyKey: `p35:expired:${Date.now()}`,
      status: 'queued',
      provider: 'webpush',
      expiresAt: new Date(Date.now() - 60_000),
    })
    await processOne({ hospitalId: hospA._id })
    assert.equal(sentPayloads.length, beforeExpiredCount)

    // Patient opt-out prevents queuing new push notifications
    await NotificationPreference.updateOne({ hospital: hospA._id, patient: patientA._id }, { $set: { push: false } })
    const optedOut = await notifyEvent({ hospitalId: hospA._id, patientId: patientA._id, eventType: 'payment_success', referenceId: 'PAY-35', idempotencyKey: `p35:optout:${Date.now()}` })
    assert.equal(optedOut.length, 0)
  })
})

