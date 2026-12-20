const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Notification = require('../src/models/Notification')
const NotificationTemplate = require('../src/models/NotificationTemplate')
const NotificationPreference = require('../src/models/NotificationPreference')
const { EmailQuotaUsage, reserveEmailQuota } = require('../src/models/EmailQuotaUsage')
const {
  resolveEmailProvider,
  isEmailProviderConfigured,
  sendViaResend,
  sendTransactionalEmail,
  isLiveEmailNotificationEnabled,
  getEmailProviderDiagnostics,
  getProviderCapabilities,
} = require('../src/services/notificationProviders')
const { enqueueNotification, processOne, updateDelivery } = require('../src/services/notifications')

const TEST_URI = (process.env.HMS_TEST_MONGODB_URI || '').trim() || (process.env.MONGODB_URI || '').trim() || 'mongodb://127.0.0.1:27017/careflow_hms_test_resend'
let httpServer
let baseUrl

function signResendWebhook({ svixId, svixTimestamp, bodyStr, secret }) {
  const rawSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret
  const key = Buffer.from(rawSecret, 'base64')
  const sig = crypto.createHmac('sha256', key).update(`${svixId}.${svixTimestamp}.${bodyStr}`).digest('base64')
  return `v1,${sig}`
}

async function apiReq(path, { method = 'GET', body = null, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body && typeof body === 'object' ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* plain text */ }
  return { status: res.status, text, json, headers: res.headers }
}

test.before(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-careflow-resend-2026-123456'
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_' + Buffer.from('careflow-resend-webhook-secret-2026').toString('base64')
  await mongoose.connect(TEST_URI)
  await mongoose.connection.dropDatabase()
  await Promise.all([
    Hospital.init(),
    User.init(),
    Patient.init(),
    Notification.init(),
    NotificationPreference.init(),
    EmailQuotaUsage.init(),
  ])
  httpServer = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => httpServer.once('listening', resolve))
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`
})

test.after(async () => {
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve))
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})

test('Phase 40A Resend provider, quota, templates, webhooks & auth preservation', async () => {
  // 1. Provider resolution & Gmail/SMTP compatibility
  assert.equal(resolveEmailProvider({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test' }), 'resend')
  assert.equal(resolveEmailProvider({ EMAIL_PROVIDER: 'gmail_api', GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'sec', GMAIL_REFRESH_TOKEN: 'ref', GMAIL_SENDER_EMAIL: 'a@b.com' }), 'gmail_api')
  assert.equal(resolveEmailProvider({ EMAIL_PROVIDER: 'smtp', SMTP_USER: 'a@b.com', SMTP_APP_PASSWORD: 'pass' }), 'smtp')
  assert.equal(isEmailProviderConfigured({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test', RESEND_FROM_EMAIL: 'noreply@notify.digiskyit.com' }), true)
  assert.equal(isEmailProviderConfigured({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: '' }), false)

  // 2. Demo / test safety: bulk synthetic live delivery must remain disabled
  assert.equal(isLiveEmailNotificationEnabled(), false)
  assert.equal(getProviderCapabilities().otpMode, 'mock')

  // 3. sendViaResend: successful acceptance + Idempotency-Key + reply_to
  let capturedReq = null
  const okFetch = async (url, opts) => {
    capturedReq = { url, opts, body: JSON.parse(opts.body) }
    return {
      ok: true,
      status: 200,
      headers: new Map(),
      json: async () => ({ id: 're_msg_001' }),
    }
  }
  const okRes = await sendViaResend({
    to: 'patient@example.com',
    subject: 'Careflow Appointment',
    text: 'Hello Aarav,\n\nYour appointment is confirmed.',
    html: '<p>Hello</p>',
    idempotencyKey: 'idem-001',
    fetchImpl: okFetch,
    env: {
      RESEND_API_KEY: 're_test_secret_key',
      RESEND_FROM_EMAIL: 'noreply@notify.digiskyit.com',
      RESEND_FROM_NAME: 'Careflow HMS',
      RESEND_REPLY_TO: 'support@digiskyit.com',
    },
  })
  assert.equal(okRes.provider, 'resend')
  assert.equal(okRes.id, 're_msg_001')
  assert.equal(capturedReq.url, 'https://api.resend.com/emails')
  assert.equal(capturedReq.opts.headers['Idempotency-Key'], 'idem-001')
  assert.equal(capturedReq.body.from, 'Careflow HMS <noreply@notify.digiskyit.com>')
  assert.equal(capturedReq.body.reply_to, 'support@digiskyit.com')

  // 4. Missing credentials
  await assert.rejects(
    () => sendViaResend({ to: 'a@b.com', subject: 'Hi', text: 'Test', env: {} }),
    (err) => err.permanent === true && err.failureCategory === 'missing_env',
  )

  // 5. Invalid API key (401)
  await assert.rejects(
    () => sendViaResend({
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Test',
      env: { RESEND_API_KEY: 'bad_key', RESEND_FROM_EMAIL: 'noreply@notify.digiskyit.com' },
      fetchImpl: async () => ({ ok: false, status: 401, headers: new Map(), json: async () => ({ message: 'API key is invalid' }) }),
    }),
    (err) => err.permanent === true && err.failureCategory === 'invalid_credentials',
  )

  // 6. Rate limiting (429 + Retry-After)
  await assert.rejects(
    () => sendViaResend({
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Test',
      env: { RESEND_API_KEY: 're_ok', RESEND_FROM_EMAIL: 'noreply@notify.digiskyit.com' },
      fetchImpl: async () => ({
        ok: false,
        status: 429,
        headers: new Map([['retry-after', '45']]),
        json: async () => ({ message: 'Too many requests' }),
      }),
    }),
    (err) => err.permanent === false && err.rateLimited === true && err.retryAfterSec === 45 && err.failureCategory === 'rate_limited',
  )

  // 7. Network timeout
  await assert.rejects(
    () => sendViaResend({
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Test',
      env: { RESEND_API_KEY: 're_ok', RESEND_FROM_EMAIL: 'noreply@notify.digiskyit.com' },
      fetchImpl: async () => {
        const e = new Error('The operation timed out')
        e.name = 'TimeoutError'
        throw e
      },
    }),
    (err) => err.permanent === false && err.failureCategory === 'connection_timeout',
  )

  // 8. Premium HTML & plain-text template rendering (no API key exposure in diagnostics)
  let renderedHtml = ''
  await sendTransactionalEmail({
    to: 'patient@example.com',
    subject: 'Prescription Ready',
    text: 'Your prescription is available.',
    hospitalName: 'Careflow Alpha Hospital',
    language: 'en',
    actionUrl: 'https://hms-1ddd.onrender.com/portal/alpha',
    fetchImpl: async (_url, opts) => {
      renderedHtml = JSON.parse(opts.body).html
      return { ok: true, status: 200, headers: new Map(), json: async () => ({ id: 're_html_1' }) }
    },
    env: { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_secret_123', RESEND_FROM_EMAIL: 'noreply@notify.digiskyit.com' },
  })
  assert(renderedHtml.includes('#0B1525'))
  assert(renderedHtml.includes('#087F8C'))
  assert(renderedHtml.includes('Careflow Alpha Hospital'))
  assert(renderedHtml.includes('Open Careflow Portal'))
  const diag = getEmailProviderDiagnostics({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_secret_123', RESEND_FROM_EMAIL: 'noreply@notify.digiskyit.com' })
  assert.equal(diag.senderDomain, 'notify.digiskyit.com')
  assert.equal(JSON.stringify(diag).includes('re_secret_123'), false)

  // 9. Free-plan quota enforcement & critical auth reserve
  await EmailQuotaUsage.deleteMany({})
  const quotaEnv = { RESEND_DAILY_LIMIT: '4', RESEND_MONTHLY_LIMIT: '10', RESEND_CRITICAL_RESERVE: '2' }
  const q1 = await reserveEmailQuota({ priority: 'normal', env: quotaEnv })
  const q2 = await reserveEmailQuota({ priority: 'normal', env: quotaEnv })
  const q3Blocked = await reserveEmailQuota({ priority: 'normal', env: quotaEnv })
  assert.equal(q1.allowed, true)
  assert.equal(q2.allowed, true)
  assert.equal(q3Blocked.allowed, false)
  // Critical OTP/password reset still uses reserved capacity up to dailyLimit=4
  const c1 = await reserveEmailQuota({ priority: 'critical', env: quotaEnv })
  const c2 = await reserveEmailQuota({ priority: 'critical', env: quotaEnv })
  const c3Blocked = await reserveEmailQuota({ priority: 'critical', env: quotaEnv })
  assert.equal(c1.allowed, true)
  assert.equal(c2.allowed, true)
  assert.equal(c3Blocked.allowed, false)

  // 10. Outbox duplicate prevention, preference enforcement, expired cancellation, tenant isolation & webhook
  const hospA = await Hospital.create({
    name: 'Resend Alpha Hospital',
    code: 'RSND-A',
    email: 'alpha@resend.test',
    phone: '9876500010',
    settings: {
      notifications: {
        enabled: true,
        emailEnabled: true,
        emailProvider: 'resend',
        defaultLanguage: 'en',
        categories: { appointments: true, tests: true, admission: true, discharge: true, payments: true, revisits: true },
      },
    },
  })
  const hospB = await Hospital.create({ name: 'Resend Beta Hospital', code: 'RSND-B', email: 'beta@resend.test', phone: '9876500011' })
  const pwdHash = await User.hashPassword('AdminPass!2026')
  await User.create({ name: 'Beta Admin', email: 'beta.admin@resend.test', mobile: '9876500012', password: pwdHash, role: 'hospital_admin', hospital: hospB._id })

  const ptConsented = await Patient.create({ patientId: 'HMS-RSND-1', hospital: hospA._id, fullName: 'Riya Sen', gender: 'female', mobile: '9876512345', email: 'riya@resend.test', emailVerified: true, passwordHash: pwdHash })
  const ptNoEmailConsent = await Patient.create({ patientId: 'HMS-RSND-2', hospital: hospA._id, fullName: 'Kabir Das', gender: 'male', mobile: '9876512346', email: 'kabir@resend.test', emailVerified: true })
  await NotificationPreference.create({ hospital: hospA._id, patient: ptConsented._id, email: true, language: 'en', categories: { appointments: true, tests: true, admission: true, discharge: true, payments: true, revisits: true } })
  await NotificationPreference.create({ hospital: hospA._id, patient: ptNoEmailConsent._id, email: false, language: 'en', categories: { appointments: true } })
  await NotificationTemplate.create([
    {
      hospital: hospA._id,
      eventType: 'appointment_confirmed',
      channel: 'email',
      language: 'en',
      subject: '{{hospitalName}} — Appointment Confirmed',
      body: 'Hello {{patientName}}, your appointment with {{doctorName}} is confirmed on {{appointmentDate}} at {{appointmentTime}} (Token {{tokenNumber}}).',
      variables: ['hospitalName', 'patientName', 'doctorName', 'appointmentDate', 'appointmentTime', 'tokenNumber'],
      essential: true,
      active: true,
    },
    {
      hospital: hospA._id,
      eventType: 'appointment_reminder',
      channel: 'email',
      language: 'en',
      subject: '{{hospitalName}} — Appointment Reminder',
      body: 'Reminder for {{patientName}} with {{doctorName}} on {{appointmentDate}} at {{appointmentTime}} (Token {{tokenNumber}}).',
      variables: ['hospitalName', 'patientName', 'doctorName', 'appointmentDate', 'appointmentTime', 'tokenNumber'],
      essential: false,
      active: true,
    },
  ])

  // Patient without email consent receives nothing for non-essential events
  const skippedRows = await enqueueNotification({
    hospitalId: hospA._id,
    patientId: ptNoEmailConsent._id,
    eventType: 'appointment_reminder',
    idempotencyKey: 'rsnd-no-consent-1',
    variables: { doctorName: 'Dr. Rao', appointmentDate: '2026-12-25', appointmentTime: '10:00', tokenNumber: '4' },
  })
  assert.equal(skippedRows.filter((r) => r.channel === 'email').length, 0)

  // Consented patient: duplicate prevention via idempotencyKey
  const first = await enqueueNotification({
    hospitalId: hospA._id,
    patientId: ptConsented._id,
    eventType: 'appointment_confirmed',
    referenceId: 'APT-RSND-1',
    idempotencyKey: 'rsnd-apt-1',
    variables: { doctorName: 'Dr. Rao', appointmentDate: '2026-12-25', appointmentTime: '10:00', tokenNumber: '4' },
  })
  const dup = await enqueueNotification({
    hospitalId: hospA._id,
    patientId: ptConsented._id,
    eventType: 'appointment_confirmed',
    referenceId: 'APT-RSND-1',
    idempotencyKey: 'rsnd-apt-1',
    variables: { doctorName: 'Dr. Rao', appointmentDate: '2026-12-25', appointmentTime: '10:00', tokenNumber: '4' },
  })
  assert.equal(String(first[0]._id), String(dup[0]._id))

  // Expired notification is cancelled instead of sent
  await enqueueNotification({
    hospitalId: hospA._id,
    patientId: ptConsented._id,
    eventType: 'appointment_reminder',
    idempotencyKey: 'rsnd-expired-1',
    expiresAt: new Date(Date.now() - 60_000),
    variables: { doctorName: 'Dr. Rao', appointmentDate: '2026-12-20', appointmentTime: '10:00', tokenNumber: '4' },
  })

  while (await processOne({ hospitalId: hospA._id })) {
    // drain
  }

  const expiredDoc = await Notification.findOne({ idempotencyKey: 'rsnd-expired-1:email' }).lean()
  assert.equal(expiredDoc.status, 'cancelled')

  // Simulate provider='resend' message ID and test Svix webhook verification, transitions, out-of-order & deduplication
  await Notification.updateOne({ _id: first[0]._id }, { $set: { provider: 'resend', providerReference: 're_webhook_123', status: 'sent' } })
  const ts = String(Math.floor(Date.now() / 1000))
  const deliveredPayload = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_webhook_123' } })
  const badRes = await apiReq('/api/v1/notifications/webhooks/resend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'svix-id': 'msg_bad', 'svix-timestamp': ts, 'svix-signature': 'v1,aW52YWxpZA==' },
    body: deliveredPayload,
  })
  assert.equal(badRes.status, 401)

  const validSig = signResendWebhook({ svixId: 'msg_1', svixTimestamp: ts, bodyStr: deliveredPayload, secret: process.env.RESEND_WEBHOOK_SECRET })
  const okWh = await apiReq('/api/v1/notifications/webhooks/resend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': validSig },
    body: deliveredPayload,
  })
  assert.equal(okWh.status, 200)
  let updatedNotif = await Notification.findById(first[0]._id).lean()
  assert.equal(updatedNotif.status, 'delivered')

  // Out-of-order 'sent' cannot downgrade 'delivered'
  await updateDelivery('re_webhook_123', 'sent', 'resend')
  updatedNotif = await Notification.findById(first[0]._id).lean()
  assert.equal(updatedNotif.status, 'delivered')

  // Duplicate webhook idempotently returns 200
  const dupWh = await apiReq('/api/v1/notifications/webhooks/resend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': validSig },
    body: deliveredPayload,
  })
  assert.equal(dupWh.status, 200)

  // Bounced transition works
  const bouncePayload = JSON.stringify({ type: 'email.bounced', data: { email_id: 're_webhook_123', bounce: { message: 'Mailbox full' } } })
  const bounceSig = signResendWebhook({ svixId: 'msg_2', svixTimestamp: ts, bodyStr: bouncePayload, secret: process.env.RESEND_WEBHOOK_SECRET })
  const bounceWh = await apiReq('/api/v1/notifications/webhooks/resend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'svix-id': 'msg_2', 'svix-timestamp': ts, 'svix-signature': bounceSig },
    body: bouncePayload,
  })
  assert.equal(bounceWh.status, 200)
  updatedNotif = await Notification.findById(first[0]._id).lean()
  assert.equal(updatedNotif.status, 'bounced')

  // Tenant isolation: Beta Admin cannot read Alpha's notification
  const loginB = await apiReq('/api/v1/auth/login', { method: 'POST', body: { email: 'beta.admin@resend.test', password: 'AdminPass!2026' } })
  assert.equal(loginB.status, 200)
  const cookieB = (loginB.headers.get('set-cookie') || '').split(';')[0]
  const crossRead = await apiReq(`/api/v1/notifications/detail/${first[0]._id}`, { headers: { Cookie: cookieB } })
  assert.equal(crossRead.status, 404)

  // Routine patient login remains password-only (does not issue OTP)
  const portalLogin = await apiReq(`/api/v1/public/hospitals/${hospA.publicSlug}/patients/login`, {
    method: 'POST',
    body: { identifier: ptConsented.patientId, password: 'AdminPass!2026' },
  })
  assert.equal(portalLogin.status, 200)
  assert.equal(Boolean(portalLogin.json?.data?.accessToken), true)
  assert.equal(Boolean(portalLogin.json?.data?.challengeId), false)
})
