const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase43-checkout-fix-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const Patient = require('../src/models/Patient')
const Doctor = require('../src/models/Doctor')
const Department = require('../src/models/Department')
const Appointment = require('../src/models/Appointment')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const LedgerEntry = require('../src/models/LedgerEntry')
const WebhookEvent = require('../src/models/PaymentWebhookEvent')

const ORIGIN = 'http://localhost:5173'

describe('Phase 43 — Razorpay Test Payment Integration Fix (Mocked Gateway)', () => {
  let server
  let baseUrl = ''
  let hospital
  let patient
  let doctor
  let dept
  let appt
  let portalToken = ''
  const savedEnv = {}

  before(async () => {
    for (const k of ['RAZORPAY_MODE', 'RAZORPAY_TEST_KEY_ID', 'RAZORPAY_TEST_KEY_SECRET', 'RAZORPAY_TEST_WEBHOOK_SECRET', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'HMS_DEPLOY_ENV']) {
      savedEnv[k] = process.env[k]
    }
    process.env.HMS_DEPLOY_ENV = 'staging'
    process.env.RAZORPAY_MODE = 'test'
    process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_oldkey123456'
    process.env.RAZORPAY_TEST_KEY_SECRET = 'old_test_secret_123456'
    process.env.RAZORPAY_TEST_WEBHOOK_SECRET = 'whsec_test_secret_123456'

    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    const suffix = Date.now().toString().slice(-6)
    hospital = await Hospital.create({
      name: `RZP Fix Hospital ${suffix}`,
      code: `RZPFX-${suffix}`,
      email: `rzpfx-${suffix}@example.test`,
      phone: '+919876543210',
      publicSlug: `rzpfx-${suffix}`,
      settings: {
        payment: {
          enabled: true,
          mode: 'test',
          currency: 'INR',
        },
      },
    })
    const { saveHospitalGatewayConfig, setHospitalGatewayEnabled } = require('../src/services/paymentGateways/gatewayManager')
    await saveHospitalGatewayConfig({
      hospitalId: hospital._id,
      provider: 'razorpay',
      payload: {
        mode: 'test',
        keyId: 'rzp_test_oldkey123456',
        keySecret: 'old_test_secret_123456',
        webhookSecret: 'whsec_test_secret_123456',
      },
    })
    await setHospitalGatewayEnabled({ hospitalId: hospital._id, provider: 'razorpay', enabled: true })
    dept = await Department.create({ hospital: hospital._id, name: 'General Medicine', slug: `general-medicine-${suffix}` })
    doctor = await Doctor.create({
      hospital: hospital._id,
      department: dept._id,
      doctorId: `DOC-RZP-${suffix}`,
      fullName: 'Dr. RZP Test',
      specialization: 'General',
      qualification: 'MBBS',
      experience: 5,
      mobile: '9000088888',
      consultationFees: 1,
      isActive: true,
    })
    patient = await Patient.create({
      hospital: hospital._id,
      patientId: `HMS-RZP-${suffix}`,
      fullName: 'RZP Review Patient',
      age: 30,
      gender: 'male',
      mobile: '9000099999',
      email: `rzp.pat.${suffix}@example.test`,
    })
    appt = await Appointment.create({
      hospital: hospital._id,
      patient: patient._id,
      doctor: doctor._id,
      department: dept._id,
      appointmentId: `APT-RZP-${suffix}`,
      tokenNumber: 1,
      appointmentDate: new Date(),
      slotStart: '10:00',
      slotEnd: '10:15',
      consultationFee: 1,
      bookingStatus: 'pending',
      paymentStatus: 'pending',
    })

    portalToken = jwt.sign(
      { sub: String(patient._id), hospital: String(hospital._id), authVersion: patient.authVersion || 0 },
      process.env.JWT_SECRET,
      { expiresIn: '1h', issuer: 'careflow-hms', audience: 'hms-patient-portal', algorithm: 'HS256' }
    )

    server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    try {
      if (server) await new Promise((r) => server.close(r))
      await Promise.all([
        WebhookEvent.deleteMany({ hospital: hospital?._id }),
        LedgerEntry.deleteMany({ hospital: hospital?._id }),
        Invoice.deleteMany({ hospital: hospital?._id }),
        Payment.deleteMany({ hospital: hospital?._id }),
        Appointment.deleteMany({ _id: appt?._id }),
        Patient.deleteMany({ _id: patient?._id }),
        Doctor.deleteMany({ _id: doctor?._id }),
        Department.deleteMany({ _id: dept?._id }),
        Hospital.deleteMany({ _id: hospital?._id }),
      ])
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      await mongoose.disconnect()
    }
  })

  it('sets Razorpay-compatible CSP form-action, connect-src, and COOP headers', async () => {
    const resp = await fetch(`${baseUrl}/health`)
    assert.equal(resp.status, 200)
    const csp = resp.headers.get('content-security-policy') || ''
    const coop = resp.headers.get('cross-origin-opener-policy') || ''
    assert.ok(csp.includes('form-action') && csp.includes('https://api.razorpay.com'), `Expected form-action for Razorpay in CSP: ${csp}`)
    assert.ok(csp.includes('https://lumberjack.razorpay.com'), `Expected lumberjack.razorpay.com in CSP: ${csp}`)
    assert.equal(coop, 'same-origin-allow-popups')
  })

  it('supersedes stale/mismatched-key orders, creates a genuine Razorpay order, reuses matching orders, and verifies checkout + webhook idempotently', async () => {
    const origFetch = global.fetch
    let orderCreateCalls = 0
    const createdOrders = []

    global.fetch = async (url, opts = {}) => {
      const u = String(url)
      if (u === 'https://api.razorpay.com/v1/orders') {
        orderCreateCalls += 1
        const body = JSON.parse(opts.body)
        const orderId = `order_test_${orderCreateCalls}_${Date.now()}`
        createdOrders.push({ orderId, auth: opts.headers?.Authorization, body })
        return new Response(JSON.stringify({ id: orderId, amount: body.amount, currency: body.currency, status: 'created' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (u.startsWith('https://api.razorpay.com/v1/payments/')) {
        const latestOrderId = createdOrders[createdOrders.length - 1].orderId
        return new Response(JSON.stringify({
          id: 'pay_test_captured_001',
          order_id: latestOrderId,
          amount: 100,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
          fee: 2,
          tax: 0,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return origFetch(url, opts)
    }

    try {
      // 1. First order creation with old key
      const r1 = await fetch(`${baseUrl}/accounts/portal/${hospital.publicSlug}/orders`, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Authorization: `Bearer ${portalToken}` },
        body: JSON.stringify({ serviceType: 'appointment', serviceReference: String(appt._id) }),
      })
      const d1 = await r1.json()
      assert.equal(r1.status, 201)
      assert.equal(d1.data.simulated, false)
      assert.equal(d1.data.keyId, 'rzp_test_oldkey123456')
      assert.equal(d1.data.amount, 100)
      assert.equal(orderCreateCalls, 1)

      // 2. Same key -> idempotent reuse (no second Razorpay order call)
      const r2 = await fetch(`${baseUrl}/accounts/portal/${hospital.publicSlug}/orders`, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Authorization: `Bearer ${portalToken}` },
        body: JSON.stringify({ serviceType: 'appointment', serviceReference: String(appt._id) }),
      })
      const d2 = await r2.json()
      assert.equal(r2.status, 201)
      assert.equal(d2.data.orderId, d1.data.orderId)
      assert.equal(orderCreateCalls, 1)

      // 3. Key rotated -> MUST supersede stale order and create fresh Razorpay order!
      process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_newkey789012'
      process.env.RAZORPAY_TEST_KEY_SECRET = 'new_test_secret_789012'
      const { rotateHospitalGatewayCredentials } = require('../src/services/paymentGateways/gatewayManager')
      await rotateHospitalGatewayCredentials({
        hospitalId: hospital._id,
        provider: 'razorpay',
        mode: 'test',
        keyId: 'rzp_test_newkey789012',
        keySecret: 'new_test_secret_789012',
      })
      const r3 = await fetch(`${baseUrl}/accounts/portal/${hospital.publicSlug}/orders`, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Authorization: `Bearer ${portalToken}` },
        body: JSON.stringify({ serviceType: 'appointment', serviceReference: String(appt._id) }),
      })
      const d3 = await r3.json()
      assert.equal(r3.status, 201)
      assert.notEqual(d3.data.orderId, d1.data.orderId)
      assert.equal(d3.data.keyId, 'rzp_test_newkey789012')
      assert.equal(orderCreateCalls, 2)

      // 4. Verify checkout signature & capture
      const payId = 'pay_test_captured_001'
      const sig = crypto.createHmac('sha256', process.env.RAZORPAY_TEST_KEY_SECRET).update(`${d3.data.orderId}|${payId}`).digest('hex')
      const ver = await fetch(`${baseUrl}/accounts/portal/${hospital.publicSlug}/verify`, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Authorization: `Bearer ${portalToken}` },
        body: JSON.stringify({ razorpay_order_id: d3.data.orderId, razorpay_payment_id: payId, razorpay_signature: sig }),
      })
      const verJson = await ver.json()
      assert.equal(ver.status, 200)
      assert.equal(verJson.data.status, 'captured')

      // 5. Webhook delivery & replay idempotency
      const whPayload = JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: payId, order_id: d3.data.orderId, amount: 100, currency: 'INR', method: 'upi', fee: 2, tax: 0 } } },
      })
      const whSig = crypto.createHmac('sha256', process.env.RAZORPAY_TEST_WEBHOOK_SECRET).update(whPayload).digest('hex')
      const wh1 = await fetch(`${baseUrl}/accounts/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': `evt_${Date.now()}` },
        body: whPayload,
      })
      assert.equal(wh1.status, 200)
      const wh2 = await fetch(`${baseUrl}/accounts/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': wh1.headers.get('x-razorpay-event-id') || 'evt_replay' },
        body: whPayload,
      })
      assert.equal(wh2.status, 200)
    } finally {
      global.fetch = origFetch
    }
  })
})
