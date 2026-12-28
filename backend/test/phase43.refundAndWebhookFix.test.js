const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase43-refund-fix-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const LedgerEntry = require('../src/models/LedgerEntry')
const WebhookEvent = require('../src/models/PaymentWebhookEvent')
const { reconcileMissedRefunds } = require('../src/scripts/reconcileMissedRazorpayRefunds')

const ORIGIN = 'http://localhost:5173'

describe('Phase 43 — Razorpay Refund & Webhook Final Fix (Mocked Gateway)', () => {
  let server
  let baseUrl = ''
  let hospital
  let admin
  let patient
  let payment
  let adminCookie = ''
  const savedEnv = {}

  before(async () => {
    for (const k of ['RAZORPAY_MODE', 'RAZORPAY_TEST_KEY_ID', 'RAZORPAY_TEST_KEY_SECRET', 'RAZORPAY_TEST_WEBHOOK_SECRET', 'HMS_DEPLOY_ENV']) {
      savedEnv[k] = process.env[k]
    }
    process.env.HMS_DEPLOY_ENV = 'staging'
    process.env.RAZORPAY_MODE = 'test'
    process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_refund123456'
    process.env.RAZORPAY_TEST_KEY_SECRET = 'refund_test_secret_123456'
    process.env.RAZORPAY_TEST_WEBHOOK_SECRET = 'whsec_refund_test_123456'

    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    const suffix = Date.now().toString().slice(-6)
    hospital = await Hospital.create({
      name: `RZP Refund Hospital ${suffix}`,
      code: `RZPRFD-${suffix}`,
      email: `rzprfd-${suffix}@example.test`,
      phone: '+919876543210',
      publicSlug: `rzprfd-${suffix}`,
      settings: { payment: { enabled: true, mode: 'test', currency: 'INR', refundApprovalRequired: true } },
    })
    const { saveHospitalGatewayConfig, setHospitalGatewayEnabled } = require('../src/services/paymentGateways/gatewayManager')
    await saveHospitalGatewayConfig({
      hospitalId: hospital._id,
      provider: 'razorpay',
      payload: {
        mode: 'test',
        keyId: 'rzp_test_refund123456',
        keySecret: 'test_refund_secret_123456',
        webhookSecret: 'test_refund_wh_123456',
      },
    })
    await setHospitalGatewayEnabled({ hospitalId: hospital._id, provider: 'razorpay', enabled: true })
    admin = await User.create({
      name: 'RZP Accounts Admin',
      email: `rzp.acct.${suffix}@example.test`,
      password: 'Password123!',
      role: 'hospital_admin',
      hospital: hospital._id,
      isActive: true,
    })
    patient = await Patient.create({
      hospital: hospital._id,
      patientId: `HMS-RFD-${suffix}`,
      fullName: 'RFD Patient',
      age: 31,
      gender: 'female',
      mobile: '9000077777',
      createdBy: admin._id,
    })
    payment = await Payment.create({
      paymentId: `PAY-RFD-${suffix}`,
      hospital: hospital._id,
      patient: patient._id,
      serviceType: 'appointment',
      serviceReference: new mongoose.Types.ObjectId(),
      amountPaise: 100,
      currency: 'INR',
      description: 'Consultation ₹1',
      status: 'captured',
      gatewayOrderId: `order_rfd_${suffix}`,
      gatewayPaymentId: `pay_rfd_${suffix}`,
      gatewayMode: 'test',
      gatewayKeyId: 'rzp_test_refund123456',
      capturedAt: new Date(),
    })

    const token = jwt.sign(
      { sub: String(admin._id), authVersion: admin.authVersion || 0 },
      process.env.JWT_SECRET,
      { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
    )
    adminCookie = `${process.env.COOKIE_NAME}=${token}`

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
        Refund.deleteMany({ hospital: hospital?._id }),
        Payment.deleteMany({ _id: payment?._id }),
        Patient.deleteMany({ _id: patient?._id }),
        User.deleteMany({ _id: admin?._id }),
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

  it('surfaces Razorpay error details on 502, keeps ledger clean, and reconciles existing gateway refund on retry without double-refunding', async () => {
    const createRes = await fetch(`${baseUrl}/accounts/refunds`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId: String(payment._id), amountPaise: 100, reason: 'Patient cancellation' }),
    })
    assert.equal(createRes.status, 201)
    const { data: { refund } } = await createRes.json()

    const origFetch = global.fetch
    let postRefundCalls = 0
    let listRefundMode = 'empty'

    global.fetch = async (url, opts = {}) => {
      const u = String(url)
      if (u.endsWith('/refunds') && (!opts.method || opts.method === 'GET')) {
        if (listRefundMode === 'empty') {
          return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify({
          items: [{ id: 'rfnd_reconciled_001', payment_id: payment.gatewayPaymentId, amount: 100, status: 'processed', receipt: refund.refundId, notes: { refundId: refund.refundId } }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (u.endsWith('/refund') && opts.method === 'POST') {
        postRefundCalls += 1
        return new Response(JSON.stringify({
          error: {
            code: 'BAD_REQUEST_ERROR',
            description: 'Your account does not have enough balance to carry out the refund operation.',
            source: 'business',
            reason: 'insufficient_balance',
          },
        }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      }
      return origFetch(url, opts)
    }

    try {
      // 1. First approval fails at Razorpay -> returns 502 with sanitized error code/description, zero ledger entries
      const failRes = await fetch(`${baseUrl}/accounts/refunds/${refund._id}/approve`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const failJson = await failRes.json()
      assert.equal(failRes.status, 502)
      assert.ok(failJson.message.includes('BAD_REQUEST_ERROR'))
      assert.equal(failJson.data.refund.status, 'failed')
      assert.equal(postRefundCalls, 1)
      assert.equal(await LedgerEntry.countDocuments({ hospital: hospital._id, entryType: 'refund_issued' }), 0)

      // 2. Retry when gateway actually already processed it -> pre-reconciliation catches it without calling POST /refund again!
      listRefundMode = 'processed'
      const retryRes = await fetch(`${baseUrl}/accounts/refunds/${refund._id}/approve`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const retryJson = await retryRes.json()
      assert.equal(retryRes.status, 200)
      assert.equal(retryJson.data.refund.status, 'processed')
      assert.equal(retryJson.data.refund.gatewayRefundId, 'rfnd_reconciled_001')
      assert.equal(postRefundCalls, 1)
      assert.equal(await LedgerEntry.countDocuments({ hospital: hospital._id, entryType: 'refund_issued' }), 1)
    } finally {
      global.fetch = origFetch
    }
  })

  it('rejects invalid webhook signatures with 400 and synchronizes refund.processed webhooks idempotently', async () => {
    const badWh = await fetch(`${baseUrl}/accounts/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'deadbeef', 'x-razorpay-event-id': 'evt_bad_1' },
      body: JSON.stringify({ event: 'refund.processed' }),
    })
    assert.equal(badWh.status, 400)

    const whBody = JSON.stringify({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_reconciled_001', payment_id: payment.gatewayPaymentId, amount: 100 } } },
    })
    const whSig = crypto.createHmac('sha256', process.env.RAZORPAY_TEST_WEBHOOK_SECRET).update(whBody).digest('hex')
    const okWh = await fetch(`${baseUrl}/accounts/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': `evt_rfd_${Date.now()}` },
      body: whBody,
    })
    assert.equal(okWh.status, 200)
    assert.equal(await LedgerEntry.countDocuments({ hospital: hospital._id, entryType: 'refund_issued' }), 1)
  })

  it('reconciles external Razorpay Dashboard partial/full refunds, out-of-order events, unmatched 202s, and CLI dry-run/apply idempotently', async () => {
    const extPay = await Payment.create({
      paymentId: `PAY-EXT-${Date.now()}`,
      hospital: hospital._id,
      patient: patient._id,
      serviceType: 'appointment',
      serviceReference: new mongoose.Types.ObjectId(),
      amountPaise: 1000, // ₹10 captured
      currency: 'INR',
      description: 'Consultation ₹10',
      status: 'captured',
      gatewayOrderId: `order_ext_${Date.now()}`,
      gatewayPaymentId: `pay_ext_${Date.now()}`,
      gatewayMode: 'test',
      gatewayKeyId: 'rzp_test_refund123456',
      capturedAt: new Date(),
    })

    const sendWh = async (eventId, payloadObj) => {
      const body = JSON.stringify(payloadObj)
      const sig = crypto.createHmac('sha256', process.env.RAZORPAY_TEST_WEBHOOK_SECRET).update(body).digest('hex')
      const resp = await fetch(`${baseUrl}/accounts/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': eventId },
        body,
      })
      return { status: resp.status, json: await resp.json() }
    }

    // 1. Unmatched refund event -> 200 { reconciled: false, unmatched: true }, no WebhookEvent persisted
    const unmatched = await sendWh(`evt_unmatched_${Date.now()}`, {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_unknown_1', payment_id: 'pay_does_not_exist', amount: 500 } } },
    })
    assert.equal(unmatched.status, 200)
    assert.equal(unmatched.json.reconciled, false)
    assert.equal(unmatched.json.unmatched, true)

    // 2. External ₹5 partial refund via Dashboard: refund.created then refund.processed
    const r1Created = await sendWh(`evt_ext_c1_${Date.now()}`, {
      event: 'refund.created',
      payload: { refund: { entity: { id: 'rfnd_ext_500_1', payment_id: extPay.gatewayPaymentId, amount: 500, status: 'pending', notes: {} } } },
    })
    assert.equal(r1Created.status, 200)
    assert.equal(r1Created.json.reconciled, true)

    const r1ProcessedEvt = `evt_ext_p1_${Date.now()}`
    const r1Processed = await sendWh(r1ProcessedEvt, {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_ext_500_1', payment_id: extPay.gatewayPaymentId, amount: 500, status: 'processed', notes: {} } } },
    })
    assert.equal(r1Processed.status, 200)

    // Duplicate replay -> 200 duplicate:true, no double refund
    const r1Dup = await sendWh(r1ProcessedEvt, {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_ext_500_1', payment_id: extPay.gatewayPaymentId, amount: 500, status: 'processed', notes: {} } } },
    })
    assert.equal(r1Dup.json.duplicate, true)

    let refreshedPay = await Payment.findById(extPay._id)
    assert.equal(refreshedPay.refundPaise, 500)
    assert.equal(refreshedPay.status, 'partially_refunded')

    // 3. Out-of-order second ₹5 partial refund: refund.processed arrives BEFORE refund.created
    const r2Processed = await sendWh(`evt_ext_p2_${Date.now()}`, {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_ext_500_2', payment_id: extPay.gatewayPaymentId, amount: 500, status: 'processed', notes: {} } } },
    })
    assert.equal(r2Processed.status, 200)
    const r2CreatedLate = await sendWh(`evt_ext_c2_${Date.now()}`, {
      event: 'refund.created',
      payload: { refund: { entity: { id: 'rfnd_ext_500_2', payment_id: extPay.gatewayPaymentId, amount: 500, status: 'pending', notes: {} } } },
    })
    assert.equal(r2CreatedLate.status, 200)

    refreshedPay = await Payment.findById(extPay._id)
    assert.equal(refreshedPay.refundPaise, 1000)
    assert.equal(refreshedPay.status, 'refunded')
    const r2Doc = await Refund.findOne({ hospital: hospital._id, gatewayRefundId: 'rfnd_ext_500_2' })
    assert.equal(r2Doc.status, 'processed')

    // 4. Missed refund reconciliation utility (DryRun -> Apply -> Idempotent re-run)
    const missedPay = await Payment.create({
      paymentId: `PAY-MISSED-${Date.now()}`,
      hospital: hospital._id,
      patient: patient._id,
      serviceType: 'appointment',
      serviceReference: new mongoose.Types.ObjectId(),
      amountPaise: 1000,
      currency: 'INR',
      description: 'Missed Refund Test ₹10',
      status: 'captured',
      gatewayOrderId: `order_missed_${Date.now()}`,
      gatewayPaymentId: `pay_missed_${Date.now()}`,
      gatewayMode: 'test',
      gatewayKeyId: 'rzp_test_refund123456',
      capturedAt: new Date(),
    })

    const mockFetch = async () => new Response(JSON.stringify({
      items: [{ id: 'rfnd_missed_500', payment_id: missedPay.gatewayPaymentId, amount: 500, status: 'processed', notes: {} }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })

    const dry = await reconcileMissedRefunds({ mode: 'test', apply: false, paymentId: missedPay.paymentId, fetchImpl: mockFetch })
    assert.equal(dry.wouldCreateOrFinalize, 1)
    assert.equal(dry.reconciledCount, 0)

    const applied = await reconcileMissedRefunds({ mode: 'test', apply: true, paymentId: missedPay.paymentId, fetchImpl: mockFetch })
    assert.equal(applied.reconciledCount, 1)
    assert.equal(applied.totalReconciledPaise, 500)

    const rerun = await reconcileMissedRefunds({ mode: 'test', apply: true, paymentId: missedPay.paymentId, fetchImpl: mockFetch })
    assert.equal(rerun.wouldCreateOrFinalize, 0)
    assert.equal(rerun.alreadyReconciled, 1)

    await Promise.all([
      Refund.deleteMany({ payment: { $in: [extPay._id, missedPay._id] } }),
      Payment.deleteMany({ _id: { $in: [extPay._id, missedPay._id] } }),
    ])
  })
})

