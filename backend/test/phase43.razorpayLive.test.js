const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase43-razorpay-live-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Appointment = require('../src/models/Appointment')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const Refund = require('../src/models/Refund')
const LedgerEntry = require('../src/models/LedgerEntry')
const PaymentWebhookEvent = require('../src/models/PaymentWebhookEvent')
const { resolveGatewayConfig, isLiveEnvironmentAllowed, createGatewayOrder } = require('../src/services/payments')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const ORIGIN = 'http://localhost:5173'
let server, baseUrl, hospA, superAdmin, hospAdmin, doctor, dept, patient, cookieSuper, cookieAdmin

function cookieFor(u) {
  const t = jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithm: 'HS256', expiresIn: '1h' })
  return `${process.env.COOKIE_NAME}=${t}`
}

async function api(method, path, body, cookie = cookieAdmin) {
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: resp.status, json: await resp.json().catch(() => ({})) }
}

async function sendWebhook(payload, secret, eventId, modeHeader = {}) {
  const raw = JSON.stringify(payload)
  const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex')
  const resp = await fetch(`${baseUrl}/api/v1/accounts/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': sig,
      'x-razorpay-event-id': eventId,
      ...modeHeader,
    },
    body: raw,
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
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase()
  hospA = await Hospital.create({
    name: `Phase43 Hospital ${tag}`,
    code: `P43H-${tag}`,
    email: `p43-${tag}@example.com`,
    publicSlug: `p43-slug-${tag.toLowerCase()}`,
    settings: {
      payment: { enabled: true, mode: 'test', currency: 'INR', invoicePrefix: 'P43', refundApprovalRequired: true },
    },
  })
  superAdmin = await User.create({ name: 'Super P43', email: `sup43-${tag}@example.com`, password: 'Password123!', role: 'super_admin', isActive: true })
  hospAdmin = await User.create({ name: 'Admin P43', email: `adm43-${tag}@example.com`, password: 'Password123!', role: 'hospital_admin', hospital: hospA._id, isActive: true })
  dept = await Department.create({ hospital: hospA._id, name: 'General Medicine', slug: `gm-${tag.toLowerCase()}`, code: `GM-${tag}`, isActive: true })
  doctor = await Doctor.create({ hospital: hospA._id, doctorId: `DOC-P43-${tag}`, fullName: 'Dr. P43', email: `doc43-${tag}@example.com`, mobile: '9876543211', department: dept._id, specialization: 'Medicine', qualification: 'MBBS', experience: 5, consultationFees: 500, isActive: true })
  patient = await Patient.create({ hospital: hospA._id, patientId: `HMS-P43-${tag}`, fullName: 'Patient P43', mobile: '9876543210', gender: 'male', age: 30, isActive: true })
  cookieSuper = cookieFor(superAdmin)
  cookieAdmin = cookieFor(hospAdmin)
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
  if (hospA) {
    await Promise.all([
      PaymentWebhookEvent.deleteMany({ hospital: hospA._id }),
      Refund.deleteMany({ hospital: hospA._id }),
      LedgerEntry.deleteMany({ hospital: hospA._id }),
      Invoice.deleteMany({ hospital: hospA._id }),
      Payment.deleteMany({ hospital: hospA._id }),
      Appointment.deleteMany({ hospital: hospA._id }),
      Doctor.deleteMany({ hospital: hospA._id }),
      Department.deleteMany({ hospital: hospA._id }),
      Patient.deleteMany({ hospital: hospA._id }),
      User.deleteMany({ _id: { $in: [superAdmin._id, hospAdmin._id] } }),
      Hospital.deleteMany({ _id: hospA._id }),
    ])
  }
  await mongoose.disconnect()
})

test('1. Live Mode is strictly blocked in test, dev, and staging environments', () => {
  process.env.RAZORPAY_LIVE_ENABLED = 'true'
  process.env.RAZORPAY_LIVE_KEY_ID = 'rzp_live_1234567890'
  process.env.RAZORPAY_LIVE_KEY_SECRET = 'live_secret_123'
  process.env.RAZORPAY_LIVE_WEBHOOK_SECRET = 'live_wh_123'

  // Even if NODE_ENV=test (current DB is careflow_hms_phase7_test), live is blocked
  assert.equal(isLiveEnvironmentAllowed(), false)

  // Even if NODE_ENV=production and HMS_DEPLOY_ENV=staging, live is blocked
  process.env.NODE_ENV = 'production'
  process.env.HMS_DEPLOY_ENV = 'staging'
  assert.equal(isLiveEnvironmentAllowed(), false)

  const liveHospital = {
    settings: {
      payment: {
        enabled: true,
        mode: 'live',
        liveApproved: true,
        settlementMode: 'linked_account_route',
        merchantAccountId: 'acc_test123',
      },
    },
  }
  const cfg = resolveGatewayConfig(liveHospital)
  assert.equal(cfg.configured, false)
  assert.match(cfg.reason, /disabled in this environment/i)

  // Restore NODE_ENV=test
  process.env.NODE_ENV = 'test'
  delete process.env.HMS_DEPLOY_ENV
})

test('2. Key prefix validation rejects mismatched test/live keys and unapproved hospitals fail closed', () => {
  // Test mode with live key prefix -> rejected
  process.env.RAZORPAY_MODE = 'test'
  process.env.RAZORPAY_TEST_KEY_ID = 'rzp_live_wrong_prefix'
  process.env.RAZORPAY_TEST_KEY_SECRET = 'secret'
  const badTest = resolveGatewayConfig({ settings: { payment: { enabled: true, mode: 'test' } } })
  assert.equal(badTest.configured, false)
  assert.match(badTest.reason, /invalid key prefix/i)

  // Valid test mode
  process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_valid123'
  process.env.RAZORPAY_TEST_KEY_SECRET = 'test_secret_123'
  const goodTest = resolveGatewayConfig({ settings: { payment: { enabled: true, mode: 'test' } } })
  assert.equal(goodTest.configured, true)
  assert.equal(goodTest.mode, 'test')

  // Simulate production environment with non-test DB name check bypassed?
  // Note: mongoose.connection.name is careflow_hms_phase7_test, so isLiveEnvironmentAllowed() stays false on hmsP7 by design!
  // Let's also verify fail-closed checks when hospital lacks approval or merchantAccountId
  const unapproved = resolveGatewayConfig({ settings: { payment: { enabled: true, mode: 'live', liveApproved: false } } })
  assert.equal(unapproved.configured, false)
})

test('3. Settings API enforces environment and Super Admin merchant approval guards without exposing secrets', async () => {
  process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_valid123'
  process.env.RAZORPAY_TEST_KEY_SECRET = 'super_secret_do_not_leak'
  process.env.RAZORPAY_TEST_WEBHOOK_SECRET = 'wh_secret_do_not_leak'

  const getRes = await api('GET', `/api/v1/accounts/settings?hospitalId=${hospA._id}`, null, cookieSuper)
  assert.equal(getRes.status, 200)
  assert.equal(getRes.json.data.gatewayStatus.liveEnvironmentAllowed, false)
  assert.equal(getRes.json.data.gatewayStatus.testConfigured, true)
  const serialized = JSON.stringify(getRes.json)
  assert.equal(serialized.includes('super_secret_do_not_leak'), false)
  assert.equal(serialized.includes('wh_secret_do_not_leak'), false)

  // Attempting to switch to live mode on test/staging fails closed (403)
  const liveAttempt = await api('PUT', '/api/v1/accounts/settings', {
    hospitalId: String(hospA._id),
    enabled: true,
    mode: 'live',
    liveApproved: true,
    settlementMode: 'linked_account_route',
    merchantAccountId: 'acc_12345',
  }, cookieSuper)
  assert.equal(liveAttempt.status, 403)
  assert.match(liveAttempt.json.message, /cannot be activated/i)
})

test('4. Test-mode order creation, webhook signature, replay protection, out-of-order safety, fee tracking, and refunds', async () => {
  process.env.RAZORPAY_MODE = 'test'
  process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_valid123'
  process.env.RAZORPAY_TEST_KEY_SECRET = 'test_secret_123'
  process.env.RAZORPAY_TEST_WEBHOOK_SECRET = 'test_wh_secret_123'
  const { saveHospitalGatewayConfig, setHospitalGatewayEnabled } = require('../src/services/paymentGateways/gatewayManager')
  await saveHospitalGatewayConfig({
    hospitalId: hospA._id,
    provider: 'razorpay',
    payload: {
      mode: 'test',
      keyId: 'rzp_test_valid123',
      keySecret: 'test_secret_123',
      webhookSecret: 'test_wh_secret_123',
    },
  })
  await setHospitalGatewayEnabled({ hospitalId: hospA._id, provider: 'razorpay', enabled: true })

  const appt = await Appointment.create({
    hospital: hospA._id,
    appointmentId: `APT-P43-${Date.now()}`,
    patient: patient._id,
    doctor: doctor._id,
    department: dept._id,
    appointmentDate: new Date(),
    tokenNumber: 1,
    slotStart: '10:00',
    slotEnd: '10:15',
    consultationFee: 500,
    bookingStatus: 'pending',
    paymentStatus: 'pending',
    source: 'staff',
  })

  // Mock external Razorpay order creation fetch while keeping local server fetch intact
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://api.razorpay.com/')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'order_test_p43_001', amount: 50000, currency: 'INR', status: 'created' }),
      }
    }
    return origFetch(url, opts)
  }

  const orderRes = await api('POST', '/api/v1/accounts/orders', {
    hospitalId: String(hospA._id),
    patientId: String(patient._id),
    serviceType: 'appointment',
    serviceReference: String(appt._id),
  }, cookieAdmin)
  assert.equal(orderRes.status, 201)
  assert.equal(orderRes.json.data.orderId, 'order_test_p43_001')
  assert.equal(orderRes.json.data.gatewayMode, 'test')
  assert.equal(orderRes.json.data.keyId, 'rzp_test_valid123')

  // Invalid webhook signature rejected
  const badSig = await sendWebhook({ event: 'payment.captured', payload: {} }, 'wrong_secret', 'evt_bad_1')
  assert.equal(badSig.status, 400)

  // 1) payment.authorized
  const authEvt = await sendWebhook({
    event: 'payment.authorized',
    payload: {
      payment: {
        entity: { id: 'pay_test_p43_001', order_id: 'order_test_p43_001', amount: 50000, currency: 'INR', method: 'upi', created_at: Math.floor(Date.now() / 1000) },
      },
    },
  }, 'test_wh_secret_123', 'evt_auth_001')
  assert.equal(authEvt.status, 200)
  let payDoc = await Payment.findOne({ gatewayOrderId: 'order_test_p43_001' }).lean()
  assert.equal(payDoc.status, 'authorized')

  // 2) payment.captured with fee and tax
  const capEvt = await sendWebhook({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: { id: 'pay_test_p43_001', order_id: 'order_test_p43_001', amount: 50000, currency: 'INR', method: 'upi', fee: 1000, tax: 180, created_at: Math.floor(Date.now() / 1000) },
      },
    },
  }, 'test_wh_secret_123', 'evt_cap_001')
  assert.equal(capEvt.status, 200)
  payDoc = await Payment.findOne({ gatewayOrderId: 'order_test_p43_001' }).lean()
  assert.equal(payDoc.status, 'captured')
  assert.equal(payDoc.gatewayFeePaise, 1000)
  assert.equal(payDoc.gatewayTaxPaise, 180)
  assert.equal(payDoc.netSettlementPaise, 50000 - 1180)
  assert.equal(payDoc.settlementStatus, 'pending')

  // 3) Replay of same eventId is deduplicated
  const replayEvt = await sendWebhook({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_test_p43_001', order_id: 'order_test_p43_001', amount: 50000, currency: 'INR' } } },
  }, 'test_wh_secret_123', 'evt_cap_001')
  assert.equal(replayEvt.status, 200)
  assert.equal(replayEvt.json.duplicate, true)
  const ledgerCount = await LedgerEntry.countDocuments({ referenceId: payDoc._id, entryType: 'payment_received' })
  assert.equal(ledgerCount, 1)

  // 4) Out-of-order payment.failed after captured does not downgrade payment
  const failAfterCap = await sendWebhook({
    event: 'payment.failed',
    payload: { payment: { entity: { id: 'pay_test_p43_001', order_id: 'order_test_p43_001', amount: 50000, currency: 'INR', created_at: Math.floor(Date.now() / 1000) - 60 } } },
  }, 'test_wh_secret_123', 'evt_fail_late_001')
  assert.equal(failAfterCap.status, 200)
  payDoc = await Payment.findOne({ gatewayOrderId: 'order_test_p43_001' }).lean()
  assert.equal(payDoc.status, 'captured')

  // 5) Refund lifecycle via webhooks: refund.created -> refund.processed
  const refund = await Refund.create({
    refundId: `RFD-P43-${Date.now()}`,
    hospital: hospA._id,
    payment: payDoc._id,
    amountPaise: 20000,
    reason: 'Partial test refund',
    status: 'approved',
    requestedBy: hospAdmin._id,
    approvedBy: hospAdmin._id,
  })
  const rfdCreated = await sendWebhook({
    event: 'refund.created',
    payload: { refund: { entity: { id: 'rfnd_test_p43_001', payment_id: 'pay_test_p43_001', amount: 20000, notes: { refundId: refund.refundId } } } },
  }, 'test_wh_secret_123', 'evt_rfd_created_001')
  assert.equal(rfdCreated.status, 200)
  let rfdDoc = await Refund.findById(refund._id).lean()
  assert.equal(rfdDoc.status, 'processing')
  assert.equal(rfdDoc.gatewayRefundId, 'rfnd_test_p43_001')

  const rfdProcessed = await sendWebhook({
    event: 'refund.processed',
    payload: { refund: { entity: { id: 'rfnd_test_p43_001', payment_id: 'pay_test_p43_001', amount: 20000, notes: { refundId: refund.refundId } } } },
  }, 'test_wh_secret_123', 'evt_rfd_proc_001')
  assert.equal(rfdProcessed.status, 200)
  rfdDoc = await Refund.findById(refund._id).lean()
  assert.equal(rfdDoc.status, 'processed')
  payDoc = await Payment.findById(payDoc._id).lean()
  assert.equal(payDoc.status, 'partially_refunded')
  assert.equal(payDoc.refundPaise, 20000)
})

test('5. Offline payment modes remain unaffected with gatewayMode=offline and settlementStatus=not_applicable', async () => {
  const appt2 = await Appointment.create({
    hospital: hospA._id,
    appointmentId: `APT-P43-OFF-${Date.now()}`,
    patient: patient._id,
    doctor: doctor._id,
    department: dept._id,
    appointmentDate: new Date(),
    tokenNumber: 2,
    slotStart: '11:00',
    slotEnd: '11:15',
    consultationFee: 300,
    bookingStatus: 'pending',
    paymentStatus: 'pending',
    source: 'staff',
  })
  const offRes = await api('POST', '/api/v1/accounts/offline-payments', {
    hospitalId: String(hospA._id),
    patientId: String(patient._id),
    serviceType: 'appointment',
    serviceReference: String(appt2._id),
    amountPaise: 30000,
    paymentMethod: 'upi',
    referenceNumber: `UPI-P43-${Date.now()}`,
  }, cookieAdmin)
  assert.equal(offRes.status, 201)
  assert.equal(offRes.json.data.payment.gatewayMode, 'offline')
  assert.equal(offRes.json.data.payment.settlementStatus, 'not_applicable')
  assert.equal(offRes.json.data.payment.status, 'captured')
})

test('6. Direct merchant settlement requires hospital-specific credentials and explicit approved prod DB', () => {
  const { resolveModeCredentials } = require('../src/services/payments')
  process.env.RAZORPAY_LIVE_KEY_ID = 'rzp_live_digisky_platform'
  process.env.RAZORPAY_LIVE_KEY_SECRET = 'digisky_platform_secret'
  process.env.RAZORPAY_LIVE_WEBHOOK_SECRET = 'digisky_platform_wh'

  const directHosp = { settings: { payment: { enabled: true, mode: 'live', liveApproved: true, settlementMode: 'direct_merchant', merchantAccountId: 'hosp_direct_01' } } }
  const missingCreds = resolveModeCredentials('live', directHosp)
  assert.equal(missingCreds.directMerchant, true)
  assert.equal(missingCreds.keyId, '')
  assert.equal(missingCreds.keySecret, '')

  process.env.RAZORPAY_DIRECT_hosp_direct_01_KEY_ID = 'rzp_live_hosp_direct_01'
  process.env.RAZORPAY_DIRECT_hosp_direct_01_KEY_SECRET = 'hosp_direct_secret_01'
  process.env.RAZORPAY_DIRECT_hosp_direct_01_WEBHOOK_SECRET = 'hosp_direct_wh_01'
  const directCreds = resolveModeCredentials('live', directHosp)
  assert.equal(directCreds.keyId, 'rzp_live_hosp_direct_01')
  assert.equal(directCreds.keySecret, 'hosp_direct_secret_01')
  assert.equal(directCreds.webhookSecret, 'hosp_direct_wh_01')

  // Explicit HMS_DEPLOY_ENV=production & approved DB check: hmsP7 is still blocked even if HMS_DEPLOY_ENV=production
  process.env.NODE_ENV = 'production'
  process.env.HMS_DEPLOY_ENV = 'production'
  process.env.RAZORPAY_LIVE_ENABLED = 'true'
  assert.equal(isLiveEnvironmentAllowed(), false)
  process.env.NODE_ENV = 'test'
  delete process.env.HMS_DEPLOY_ENV
})
