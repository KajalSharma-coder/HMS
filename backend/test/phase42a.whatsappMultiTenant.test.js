const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase42a-whatsapp-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'
process.env.WHATSAPP_CREDENTIAL_KEY = crypto.randomBytes(32).toString('hex')

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Notification = require('../src/models/Notification')
const NotificationWebhookEvent = require('../src/models/NotificationWebhookEvent')
const { encryptSecret, decryptSecret } = require('../src/utils/secretCrypto')
const { resolveHospitalWhatsAppConfig, isHospitalLiveWhatsAppEnabled } = require('../src/services/notificationProviders')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospA, hospB, adminA, adminB, patientA, patientB, cookieA, cookieB

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body, cookie = cookieA) {
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
}

const savedEnv = { ...process.env }
const origFetch = global.fetch

before(async () => {
  process.env.ALLOWED_ORIGINS = ORIGIN
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)
  await Hospital.createIndexes()
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({ name: `WA Hosp A ${tag}`, code: `WAA-${tag}`, email: `waa-${tag}@example.com`, publicSlug: `wa-hosp-a-${tag.toLowerCase()}`, isActive: true })
  hospB = await Hospital.create({ name: `WA Hosp B ${tag}`, code: `WAB-${tag}`, email: `wab-${tag}@example.com`, publicSlug: `wa-hosp-b-${tag.toLowerCase()}`, isActive: true })
  adminA = await User.create({ name: 'WA Admin A', email: `wa-adm-a-${tag}@example.com`, password: 'Password123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  adminB = await User.create({ name: 'WA Admin B', email: `wa-adm-b-${tag}@example.com`, password: 'Password123!', role: 'hospital_admin', hospital: hospB._id, isActive: true })
  patientA = await Patient.create({ hospital: hospA._id, patientId: `HMS-WAA-${tag}`, fullName: 'Patient WA A', mobile: '9876543210', gender: 'male', age: 30, isActive: true })
  patientB = await Patient.create({ hospital: hospB._id, patientId: `HMS-WAB-${tag}`, fullName: 'Patient WA B', mobile: '9876543211', gender: 'female', age: 29, isActive: true })
  cookieA = cookieFor(adminA)
  cookieB = cookieFor(adminB)
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  global.fetch = origFetch
  Object.keys(process.env).forEach((k) => {
    if (!(k in savedEnv)) delete process.env[k]
    else process.env[k] = savedEnv[k]
  })
  if (server) await new Promise((r) => server.close(r))
  if (hospA && hospB) {
    await Promise.all([
      NotificationWebhookEvent.deleteMany({ hospital: { $in: [hospA._id, hospB._id] } }),
      Notification.deleteMany({ hospital: { $in: [hospA._id, hospB._id] } }),
      Patient.deleteMany({ hospital: { $in: [hospA._id, hospB._id] } }),
      User.deleteMany({ _id: { $in: [adminA._id, adminB._id] } }),
      Hospital.deleteMany({ _id: { $in: [hospA._id, hospB._id] } }),
    ])
  }
  await mongoose.disconnect()
})

test('1. Access tokens require dedicated 32-byte WHATSAPP_CREDENTIAL_KEY (no JWT/backup fallback) and encrypt at rest', () => {
  const plain = 'EAAG_super_secret_meta_token_12345'
  const enc = encryptSecret(plain)
  assert.notEqual(enc, plain)
  assert.ok(enc.startsWith('v1:'))
  assert.equal(decryptSecret(enc), plain)
  assert.throws(() => decryptSecret(`${enc.slice(0, -4)}0000`))
  // Missing or invalid dedicated key fails closed even when JWT_SECRET/BACKUP_ENCRYPTION_KEY exist
  assert.throws(() => encryptSecret(plain, { JWT_SECRET: 'fallback-should-not-work-1234567890', BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') }), /WHATSAPP_CREDENTIAL_KEY/)
  assert.throws(() => encryptSecret(plain, { WHATSAPP_CREDENTIAL_KEY: 'short-invalid-key' }), /32 bytes/)
})

test('2. Hospital WhatsApp save sets pending_verification & resets liveApproved; Meta verify marks connected', async () => {
  const secretToken = 'EAAG_hospA_secret_token_999'
  const uniquePhoneId = `pn_${Date.now()}`
  const uniqueWabaId = `waba_${Date.now()}`
  const res = await api('PUT', '/api/v1/notifications/whatsapp/account', {
    businessPhoneNumber: '+919876543210',
    wabaId: uniqueWabaId,
    phoneNumberId: uniquePhoneId,
    displayName: 'Hospital A Care',
    accessToken: secretToken,
    templateApprovalStatus: 'approved',
    liveApproved: true,
  }, cookieA)
  assert.equal(res.status, 200)
  assert.equal(res.json.data.whatsappBusiness.connectionStatus, 'pending_verification')
  assert.equal(res.json.data.whatsappBusiness.metaVerified, false)
  assert.equal(res.json.data.whatsappBusiness.tokenConfigured, true)
  assert.equal(res.json.data.whatsappBusiness.liveApproved, false)
  assert.equal(JSON.stringify(res.json).includes(secretToken), false)

  // Verify with Meta Graph API (mocked fetch)
  global.fetch = async (url, opts) => {
    const u = String(url)
    if (u.includes(`/${uniquePhoneId}?`)) {
      return { ok: true, status: 200, json: async () => ({ id: uniquePhoneId, display_phone_number: '+91 98765 43210', verified_name: 'Hospital A Care' }) }
    }
    if (u.includes(`/${uniqueWabaId}/phone_numbers`)) {
      return { ok: true, status: 200, json: async () => ({ data: [{ id: uniquePhoneId, display_phone_number: '+91 98765 43210' }] }) }
    }
    return origFetch(url, opts)
  }
  const verifyRes = await api('POST', '/api/v1/notifications/whatsapp/verify', {}, cookieA)
  assert.equal(verifyRes.status, 200)
  assert.equal(verifyRes.json.data.whatsappBusiness.connectionStatus, 'connected')
  assert.equal(verifyRes.json.data.whatsappBusiness.metaVerified, true)

  // GET settings never exposes token
  const getRes = await api('GET', '/api/v1/notifications/settings/current', null, cookieA)
  assert.equal(getRes.status, 200)
  assert.equal(JSON.stringify(getRes.json).includes(secretToken), false)
  assert.equal(getRes.json.data.providerStatus.hospitalWhatsapp.connectionStatus, 'connected')

  // Duplicate phoneNumberId on Hospital B rejected with 409
  const dupRes = await api('PUT', '/api/v1/notifications/whatsapp/account', {
    businessPhoneNumber: '+919876543211',
    wabaId: `waba_b_${Date.now()}`,
    phoneNumberId: uniquePhoneId,
    displayName: 'Hospital B Care',
    accessToken: 'EAAG_hospB_secret_token_888',
  }, cookieB)
  assert.equal(dupRes.status, 409)
})

test('3. Multi-tenant isolation: unconfigured hospital never falls back to DIGISKY global WhatsApp env', async () => {
  process.env.WHATSAPP_ACCESS_TOKEN = 'EAAG_digisky_platform_token'
  process.env.WHATSAPP_PHONE_NUMBER_ID = '999999999999'

  const docB = await Hospital.findById(hospB._id).select('+settings.notifications.whatsappBusiness.encryptedAccessToken').lean()
  const cfgB = resolveHospitalWhatsAppConfig(docB)
  assert.equal(cfgB.configured, false)
  assert.equal(cfgB.accessToken, '')
  assert.equal(isHospitalLiveWhatsAppEnabled(docB), false)

  const docA = await Hospital.findById(hospA._id).select('+settings.notifications.whatsappBusiness.encryptedAccessToken').lean()
  const cfgA = resolveHospitalWhatsAppConfig(docA)
  assert.equal(cfgA.configured, true)
  assert.equal(cfgA.accessToken, 'EAAG_hospA_secret_token_999')
  assert.equal(isHospitalLiveWhatsAppEnabled(docA), false) // liveApproved is false AND NODE_ENV=test
})

test('4. Meta webhook validates HMAC signature, routes by phone_number_id to correct hospital, and deduplicates', async () => {
  process.env.META_APP_SECRET = 'meta_app_secret_p42a'
  const docA = await Hospital.findById(hospA._id).select('settings.notifications.whatsappBusiness.phoneNumberId').lean()
  const phoneIdA = docA.settings.notifications.whatsappBusiness.phoneNumberId

  const notifA = await Notification.create({
    hospital: hospA._id,
    patient: patientA._id,
    channel: 'whatsapp',
    eventType: 'appointment_booked',
    category: 'appointments',
    renderedText: 'Appt booked A',
    idempotencyKey: `p42a-a-${Date.now()}`,
    status: 'sent',
    provider: 'meta',
    providerReference: 'wamid.p42a.hospA.1',
  })
  const notifB = await Notification.create({
    hospital: hospB._id,
    patient: patientB._id,
    channel: 'whatsapp',
    eventType: 'appointment_booked',
    category: 'appointments',
    renderedText: 'Appt booked B',
    idempotencyKey: `p42a-b-${Date.now()}`,
    status: 'sent',
    provider: 'meta',
    providerReference: 'wamid.p42a.hospB.1',
  })

  const payload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: phoneIdA },
          statuses: [
            { id: 'wamid.p42a.hospA.1', status: 'delivered' },
            { id: 'wamid.p42a.hospB.1', status: 'delivered' }, // belongs to hospB, must NOT be updated via hospA phone_number_id
          ],
        },
      }],
    }],
  })

  // Bad signature -> 401
  const badRes = await fetch(`${baseUrl}/api/v1/notifications/webhooks/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
    body: payload,
  })
  assert.equal(badRes.status, 401)

  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(payload).digest('hex')
  const okRes = await fetch(`${baseUrl}/api/v1/notifications/webhooks/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig, 'x-provider-event-id': 'evt_p42a_1' },
    body: payload,
  })
  assert.equal(okRes.status, 200)

  const updatedA = await Notification.findById(notifA._id).lean()
  const updatedB = await Notification.findById(notifB._id).lean()
  assert.equal(updatedA.status, 'delivered')
  assert.equal(updatedB.status, 'sent') // tenant isolation preserved!

  // Duplicate webhook event returns 200
  const dupWh = await fetch(`${baseUrl}/api/v1/notifications/webhooks/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig, 'x-provider-event-id': 'evt_p42a_1' },
    body: payload,
  })
  assert.equal(dupWh.status, 200)
})

test('5. Test message queuing & account disconnect clear encrypted token and reset status', async () => {
  const testRes = await api('POST', '/api/v1/notifications/whatsapp/test-message', { recipientPhone: '+919876543210' }, cookieA)
  assert.equal(testRes.status, 201)
  assert.equal(testRes.json.data.notification.isTest, true)
  assert.equal(testRes.json.data.notification.provider, 'mock')

  const discRes = await api('POST', '/api/v1/notifications/whatsapp/disconnect', {}, cookieA)
  assert.equal(discRes.status, 200)
  assert.equal(discRes.json.data.whatsappBusiness.connectionStatus, 'disconnected')
  assert.equal(discRes.json.data.whatsappBusiness.tokenConfigured, false)

  const docAfter = await Hospital.findById(hospA._id).select('+settings.notifications.whatsappBusiness.encryptedAccessToken').lean()
  assert.equal(docAfter.settings.notifications.whatsappBusiness.encryptedAccessToken, '')
})
