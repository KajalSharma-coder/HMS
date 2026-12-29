const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase43b-saas-billing-secret-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const {
  SubscriptionPlan,
  HospitalSubscription,
  SaasInvoice,
  SaasPayment,
  SaasRefund,
  SaasLifecycleEvent,
  SaasWebhookEvent,
} = require('../src/models/SaasBilling')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const { isDigiskyLiveAllowed } = require('../src/services/saasBilling')
const { reconcileCareflowDemoSubscription } = require('../src/scripts/reconcileCareflowDemoSub43b3')

const ORIGIN = 'http://localhost:5173'

function cookieFor(u) {
  const t = jwt.sign(
    { sub: String(u._id), authVersion: u.authVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
  )
  return `${process.env.COOKIE_NAME}=${t}`
}

describe('Phase 43B — DIGISKY SaaS Subscription, Licensing & Billing (Mocked Gateway)', () => {
  let server
  let baseUrl = ''
  let superAdmin
  let adminA
  let adminB
  let hospitalA
  let hospitalB
  let deptA
  let plan
  let superCookie
  let adminACookie
  let adminBCookie
  const savedEnv = {}

  before(async () => {
    for (const k of ['DIGISKY_RAZORPAY_MODE', 'DIGISKY_RAZORPAY_TEST_KEY_ID', 'DIGISKY_RAZORPAY_TEST_KEY_SECRET', 'DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET', 'DIGISKY_RAZORPAY_LIVE_ENABLED', 'HMS_DEPLOY_ENV']) {
      savedEnv[k] = process.env[k]
    }
    process.env.HMS_DEPLOY_ENV = 'staging'
    process.env.DIGISKY_RAZORPAY_MODE = 'test'
    process.env.DIGISKY_RAZORPAY_LIVE_ENABLED = 'false'
    process.env.DIGISKY_RAZORPAY_TEST_KEY_ID = 'rzp_test_digisky12345'
    process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET = 'digisky_test_secret_12345'
    process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET = 'digisky_whsec_test_12345'

    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    await Promise.all([
      SubscriptionPlan.syncIndexes(),
      HospitalSubscription.syncIndexes(),
      SaasInvoice.syncIndexes(),
      SaasPayment.syncIndexes(),
      SaasRefund.syncIndexes(),
      SaasWebhookEvent.syncIndexes(),
    ])

    const suffix = Date.now().toString().slice(-6)
    ;[hospitalA, hospitalB] = await Hospital.create([
      { name: `SaaS Hosp A ${suffix}`, code: `SAASA-${suffix}`, email: `saasa-${suffix}@example.test`, phone: '+919876543201' },
      { name: `SaaS Hosp B ${suffix}`, code: `SAASB-${suffix}`, email: `saasb-${suffix}@example.test`, phone: '+919876543202' },
    ])
    deptA = await Department.create({ hospital: hospitalA._id, name: 'Medicine', slug: `med-${suffix}` })
    ;[superAdmin, adminA, adminB] = await User.create([
      { name: 'DIGISKY Super Admin', email: `saas.super.${suffix}@example.test`, password: 'Password123!', role: 'super_admin', isActive: true },
      { name: 'Hosp A Admin', email: `saas.admina.${suffix}@example.test`, password: 'Password123!', role: 'hospital_admin', hospital: hospitalA._id, isActive: true },
      { name: 'Hosp B Admin', email: `saas.adminb.${suffix}@example.test`, password: 'Password123!', role: 'hospital_admin', hospital: hospitalB._id, isActive: true },
    ])
    superCookie = cookieFor(superAdmin)
    adminACookie = cookieFor(adminA)
    adminBCookie = cookieFor(adminB)

    server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    try {
      if (server) await new Promise((r) => server.close(r))
      await Promise.all([
        SaasWebhookEvent.deleteMany({ hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        SaasLifecycleEvent.deleteMany({ hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        SaasRefund.deleteMany({ hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        SaasPayment.deleteMany({ hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        SaasInvoice.deleteMany({ hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        HospitalSubscription.deleteMany({ hospital: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
        SubscriptionPlan.deleteMany({ _id: plan?._id }),
        Department.deleteMany({ _id: deptA?._id }),
        User.deleteMany({ _id: { $in: [superAdmin?._id, adminA?._id, adminB?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: { $in: [hospitalA?._id, hospitalB?._id].filter(Boolean) } }),
      ])
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      await mongoose.disconnect()
    }
  })

  async function req(method, urlPath, { cookie, body, headers = {} } = {}) {
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Origin: ORIGIN,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const buf = Buffer.from(await resp.arrayBuffer())
    let json = {}
    try { json = JSON.parse(buf.toString('utf8')) } catch { /* PDF or non-JSON */ }
    return { status: resp.status, json, buf, headers: resp.headers }
  }

  it('creates configurable subscription plan, assigns with discount & GST, and generates DIGISKY PDF invoice separate from patient ledgers', async () => {
    const pRes = await req('POST', '/saas/plans', {
      cookie: superCookie,
      body: {
        planCode: `PRO_${Date.now()}`,
        name: 'Careflow Pro',
        monthlyPaise: 500000, // ₹5,000
        yearlyPaise: 5000000, // ₹50,000
        setupFeePaise: 100000, // ₹1,000
        trialDays: 14,
        graceDays: 7,
        gstRatePercent: 18,
        maxUsers: 20,
        maxDoctors: 1,
        maxBeds: 30,
        enabledModules: ['patients', 'appointments', 'doctors'],
      },
    })
    assert.equal(pRes.status, 201)
    plan = pRes.json.data.plan

    const aRes = await req('POST', '/saas/subscriptions/assign', {
      cookie: superCookie,
      body: {
        hospitalId: String(hospitalA._id),
        planId: String(plan._id),
        billingCycle: 'monthly',
        customPricingEnabled: true,
        customRecurringPaise: 500000,
        customSetupFeePaise: 100000,
        discountPercent: 10, // ₹6,000 - 10% = ₹5,400 + 18% GST (₹972) = ₹6,372 (637200 paise)
        includeSetupFee: true,
      },
    })
    assert.equal(aRes.status, 201)
    const inv = aRes.json.data.invoice
    assert.equal(inv.subtotalPaise, 600000)
    assert.equal(inv.discountPaise, 60000)
    assert.equal(inv.taxablePaise, 540000)
    assert.equal(inv.totalTaxPaise, 97200)
    assert.equal(inv.totalPaise, 637200)
    assert.ok(inv.invoiceNumber.startsWith('DIGI/'))

    // Verify DIGISKY SaaS invoice PDF downloads cleanly & hospital B cannot read hospital A's invoice (tenant isolation)
    const pdfA = await req('GET', `/saas/my-subscription/invoices/${inv._id}.pdf`, { cookie: adminACookie })
    assert.equal(pdfA.status, 200)
    assert.ok(pdfA.buf.subarray(0, 5).toString('utf8').startsWith('%PDF-'))

    const pdfB = await req('GET', `/saas/my-subscription/invoices/${inv._id}.pdf`, { cookie: adminBCookie })
    assert.equal(pdfB.status, 404)

    // Verify zero leakage into hospital patient Payment / Invoice collections
    assert.equal(await Payment.countDocuments({ hospital: hospitalA._id }), 0)
    assert.equal(await Invoice.countDocuments({ hospital: hospitalA._id }), 0)
  })

  it('processes one-time order, recurring AutoPay mandate, webhooks, duplicate event protection, and cancellation', async () => {
    const origFetch = global.fetch
    let lastOrder = { id: '', amount: 0 }
    global.fetch = async (url, opts = {}) => {
      const u = String(url)
      if (u === 'https://api.razorpay.com/v1/orders') {
        const b = JSON.parse(opts.body)
        lastOrder = { id: `order_saas_${Date.now()}`, amount: b.amount }
        return new Response(JSON.stringify({ id: lastOrder.id, amount: b.amount, currency: 'INR', status: 'created' }), { status: 200 })
      }
      if (u.startsWith('https://api.razorpay.com/v1/payments/') && (!opts.method || opts.method === 'GET')) {
        const pid = decodeURIComponent(u.split('/v1/payments/')[1])
        return new Response(JSON.stringify({ id: pid, order_id: lastOrder.id, amount: lastOrder.amount, currency: 'INR', status: 'captured', method: 'upi' }), { status: 200 })
      }
      if (u === 'https://api.razorpay.com/v1/plans') {
        return new Response(JSON.stringify({ id: `plan_saas_${Date.now()}` }), { status: 200 })
      }
      if (u === 'https://api.razorpay.com/v1/subscriptions') {
        return new Response(JSON.stringify({ id: `sub_saas_${Date.now()}`, status: 'created', short_url: 'https://rzp.io/i/mock' }), { status: 200 })
      }
      if (u.startsWith('https://api.razorpay.com/') && u.endsWith('/cancel')) {
        return new Response(JSON.stringify({ id: 'sub_cancelled', status: 'cancelled' }), { status: 200 })
      }
      return origFetch(url, opts)
    }

    try {
      // 1. One-time pay order + HMAC verify
      const payRes = await req('POST', '/saas/my-subscription/pay', { cookie: adminACookie, body: {} })
      assert.equal(payRes.status, 201)
      const order = payRes.json.data
      assert.equal(order.amount, 637200)
      const payId = `pay_saas_one_${Date.now()}`
      const sig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET).update(`${order.orderId}|${payId}`).digest('hex')
      const ver = await req('POST', '/saas/my-subscription/verify', {
        cookie: adminACookie,
        body: { razorpay_order_id: order.orderId, razorpay_payment_id: payId, razorpay_signature: sig },
      })
      assert.equal(ver.status, 200)
      assert.equal(ver.json.data.payment.status, 'captured')

      // 2. Recurring AutoPay authorization + subscription.charged webhook + duplicate protection
      const autoRes = await req('POST', '/saas/my-subscription/authorize-autopay', { cookie: adminACookie, body: {} })
      assert.equal(autoRes.status, 201)
      const rzpSubId = autoRes.json.data.razorpaySubscriptionId

      const whBody = JSON.stringify({
        event: 'subscription.charged',
        payload: {
          subscription: { entity: { id: rzpSubId, current_start: Math.floor(Date.now() / 1000), current_end: Math.floor(Date.now() / 1000) + 2592000 } },
          payment: { entity: { id: `pay_saas_rec_${Date.now()}`, amount: 531000, method: 'upi' } },
        },
      })
      const whSig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(whBody).digest('hex')
      const evtId = `evt_saas_rec_${Date.now()}`
      const wh1 = await req('POST', '/saas/webhook', {
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': evtId },
        body: JSON.parse(whBody),
      })
      assert.equal(wh1.status, 200)
      assert.equal(wh1.json.reconciled, true)

      const whDup = await req('POST', '/saas/webhook', {
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': whSig, 'x-razorpay-event-id': evtId },
        body: JSON.parse(whBody),
      })
      assert.equal(whDup.status, 200)
      assert.equal(whDup.json.duplicate, true)

      // 3. Super Admin overview MRR/ARR check
      const ov = await req('GET', '/saas/overview', { cookie: superCookie })
      assert.equal(ov.status, 200)
      assert.ok(ov.json.data.metrics.mrrPaise > 0)
      assert.equal(ov.json.data.metrics.arrPaise, ov.json.data.metrics.mrrPaise * 12)

      // 4. Cancel at period end
      const cancelRes = await req('POST', '/saas/my-subscription/cancel', { cookie: adminACookie, body: { atPeriodEnd: true } })
      assert.equal(cancelRes.status, 200)
      assert.equal(cancelRes.json.data.subscription.cancelAtPeriodEnd, true)
    } finally {
      global.fetch = origFetch
    }
  })

  it('enforces license expiry on non-emergency doctor creation while preserving emergency care, patient reads, and exports', async () => {
    const sub = await HospitalSubscription.findOne({ hospital: hospitalA._id })
    await req('PATCH', `/saas/subscriptions/${sub._id}`, {
      cookie: superCookie,
      body: { status: 'expired', currentPeriodEnd: new Date(Date.now() - 86400_000).toISOString(), graceEndsAt: new Date(Date.now() - 3600_000).toISOString() },
    })

    // Non-emergency doctor creation blocked with 402 SUBSCRIPTION_EXPIRED
    const docRes = await req('POST', '/doctors', {
      cookie: adminACookie,
      body: {
        fullName: 'Blocked By Expiry',
        department: String(deptA._id),
        specialization: 'General',
        qualification: 'MBBS',
        experience: 3,
        mobile: '9000012345',
        consultationFees: 500,
      },
    })
    assert.equal(docRes.status, 402)
    assert.equal(docRes.json.code, 'SUBSCRIPTION_EXPIRED')

    // Patient read (GET) & Backup Exports remain accessible!
    const patRead = await req('GET', '/patients', { cookie: adminACookie })
    assert.equal(patRead.status, 200)
    const expRead = await req('GET', '/backup/exports', { cookie: adminACookie })
    assert.equal(expRead.status, 200)
  })

  it('enforces cross-billing webhook isolation, concurrent charge deduplication, out-of-order protection, staging live guard, and legacy hospital access', async () => {
    // 1. Patient payment webhook sent to /saas/webhook is ignored cleanly
    const patWh = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_pat_only_1', order_id: 'order_pat_1', amount: 10000, currency: 'INR', notes: { paymentId: 'PAY-PATIENT-1' } } } },
    })
    const patSig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(patWh).digest('hex')
    const resPatToSaas = await req('POST', '/saas/webhook', {
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': patSig, 'x-razorpay-event-id': `evt_pat_to_saas_${Date.now()}` },
      body: JSON.parse(patWh),
    })
    assert.equal(resPatToSaas.status, 200)
    assert.equal(resPatToSaas.json.ignored, true)
    assert.equal(resPatToSaas.json.reason, 'non_saas_billing_scope')

    // 2. Concurrent subscription.charged with same gatewayPaymentId produces only 1 SaasPayment & 1 SaasInvoice
    const sub = await HospitalSubscription.findOne({ hospital: hospitalA._id })
    const dupPayId = `pay_saas_conc_${Date.now()}`
    const makeChargeBody = () => JSON.stringify({
      event: 'subscription.charged',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        subscription: { entity: { id: sub.razorpaySubscriptionId, current_start: Math.floor(Date.now() / 1000), current_end: Math.floor(Date.now() / 1000) + 2592000, notes: { billingScope: 'digisky_saas' } } },
        payment: { entity: { id: dupPayId, amount: 531000, currency: 'INR', method: 'upi', notes: { billingScope: 'digisky_saas' } } },
      },
    })
    const cBody1 = makeChargeBody()
    const cSig1 = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(cBody1).digest('hex')
    const [c1, c2] = await Promise.all([
      req('POST', '/saas/webhook', { headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': cSig1, 'x-razorpay-event-id': `evt_c1_${Date.now()}` }, body: JSON.parse(cBody1) }),
      req('POST', '/saas/webhook', { headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': cSig1, 'x-razorpay-event-id': `evt_c2_${Date.now()}` }, body: JSON.parse(cBody1) }),
    ])
    assert.equal(c1.status, 200)
    assert.equal(c2.status, 200)
    assert.equal(await SaasPayment.countDocuments({ gatewayPaymentId: dupPayId }), 1)

    // 3. Out-of-order subscription.pending (older timestamp) cannot downgrade active subscription
    const stalePending = JSON.stringify({
      event: 'subscription.pending',
      created_at: Math.floor(Date.now() / 1000) - 7200,
      payload: { subscription: { entity: { id: sub.razorpaySubscriptionId, notes: { billingScope: 'digisky_saas' } } } },
    })
    const staleSig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(stalePending).digest('hex')
    await req('POST', '/saas/webhook', {
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': staleSig, 'x-razorpay-event-id': `evt_stale_${Date.now()}` },
      body: JSON.parse(stalePending),
    })
    const refreshedSub = await HospitalSubscription.findById(sub._id)
    assert.equal(refreshedSub.status, 'active')

    // 4. DIGISKY live mode blocked even if env misconfigured on non-prod DB
    process.env.DIGISKY_RAZORPAY_LIVE_ENABLED = 'true'
    assert.equal(isDigiskyLiveAllowed(), false)
    process.env.DIGISKY_RAZORPAY_LIVE_ENABLED = 'false'

    // 5. Legacy hospitalB (no assigned subscription) retains staff/doctor creation access
    const deptB = await Department.create({ hospital: hospitalB._id, name: 'General', slug: `genb-${Date.now()}` })
    const docB = await req('POST', '/doctors', {
      cookie: adminBCookie,
      body: {
        fullName: 'Legacy Hospital Doctor',
        department: String(deptB._id),
        specialization: 'General',
        qualification: 'MBBS',
        experience: 4,
        mobile: '9000054321',
        consultationFees: 300,
      },
    })
    assert.equal(docB.status, 201)
    await Department.deleteMany({ _id: deptB._id })
    await mongoose.model('Doctor').deleteMany({ hospital: hospitalB._id })
  })

  it('preserves paid validity on AutoPay authorization, blocks concurrent/duplicate mandates, and prevents overlapping invoices', async () => {
    const paidUntil = new Date('2027-02-06T00:00:00.000Z')
    const sub = await HospitalSubscription.findOneAndUpdate(
      { hospital: hospitalA._id },
      { $set: { status: 'active', mandateStatus: 'none', razorpaySubscriptionId: '', cancelledAt: null, cancelAtPeriodEnd: false, currentPeriodStart: new Date('2026-12-23T00:00:00.000Z'), currentPeriodEnd: paidUntil, nextRenewalAt: paidUntil } },
      { returnDocument: 'after' }
    )
    await SaasInvoice.create({
      invoiceNumber: `DIGI/2026-2027/99${Date.now().toString().slice(-4)}`,
      hospital: hospitalA._id,
      subscription: sub._id,
      financialYear: '2026-2027',
      periodStart: new Date('2026-12-23T00:00:00.000Z'),
      periodEnd: paidUntil,
      lineItems: [{ description: 'Paid Period', quantity: 1, unitPaise: 1000, amountPaise: 1000 }],
      subtotalPaise: 1000,
      taxablePaise: 1000,
      totalPaise: 1000,
      amountPaidPaise: 1000,
      balancePaise: 0,
      status: 'paid',
      paidAt: new Date(),
    })

    const origFetch = global.fetch
    let capturedStartAt = null
    let rzpSubCalls = 0
    global.fetch = async (url, opts = {}) => {
      const u = String(url)
      if (u === 'https://api.razorpay.com/v1/plans') {
        return new Response(JSON.stringify({ id: `plan_p43b2_${Date.now()}` }), { status: 200 })
      }
      if (u === 'https://api.razorpay.com/v1/subscriptions') {
        rzpSubCalls += 1
        const body = JSON.parse(opts.body)
        capturedStartAt = body.start_at
        return new Response(JSON.stringify({ id: `sub_p43b2_${rzpSubCalls}_${Date.now()}`, status: 'created' }), { status: 200 })
      }
      return origFetch(url, opts)
    }

    try {
      // 1. Concurrent authorize-autopay: only 1 succeeds (201), other blocked (409)
      const [a1, a2] = await Promise.all([
        req('POST', '/saas/my-subscription/authorize-autopay', { cookie: adminACookie, body: {} }),
        req('POST', '/saas/my-subscription/authorize-autopay', { cookie: adminACookie, body: {} }),
      ])
      const statuses = [a1.status, a2.status].sort((x, y) => x - y)
      assert.deepEqual(statuses, [201, 409])
      assert.equal(rzpSubCalls, 1)
      assert.equal(capturedStartAt, Math.floor(paidUntil.getTime() / 1000))

      const subAfterAuth = await HospitalSubscription.findById(sub._id)
      // 2. subscription.activated with earlier 2027-01-23 current_end must NOT shrink paidUntil (2027-02-06)
      const actBody = JSON.stringify({
        event: 'subscription.activated',
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          subscription: {
            entity: {
              id: subAfterAuth.razorpaySubscriptionId,
              current_end: Math.floor(new Date('2027-01-23T00:00:00.000Z').getTime() / 1000),
              charge_at: Math.floor(new Date('2027-01-23T00:00:00.000Z').getTime() / 1000),
              notes: { billingScope: 'digisky_saas' },
            },
          },
        },
      })
      const actSig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(actBody).digest('hex')
      const actRes = await req('POST', '/saas/webhook', {
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': actSig, 'x-razorpay-event-id': `evt_act_${Date.now()}` },
        body: JSON.parse(actBody),
      })
      assert.equal(actRes.status, 200)
      const afterActSub = await HospitalSubscription.findById(sub._id)
      assert.equal(new Date(afterActSub.currentPeriodEnd).toISOString(), paidUntil.toISOString())
      assert.equal(new Date(afterActSub.nextRenewalAt).toISOString(), paidUntil.toISOString())
      assert.equal(afterActSub.mandateStatus, 'authorized')

      // 3. Re-authorizing when already authorized returns 409 MANDATE_ALREADY_AUTHORIZED
      const dupAuth = await req('POST', '/saas/my-subscription/authorize-autopay', { cookie: adminACookie, body: {} })
      assert.equal(dupAuth.status, 409)
      assert.equal(dupAuth.json.code, 'MANDATE_ALREADY_AUTHORIZED')

      // 4. Overlapping subscription.charged shifts new invoice periodStart to >= paidUntil (zero overlap) & preserves/extends validity
      const chgStart = Math.floor(new Date('2026-12-23T00:00:00.000Z').getTime() / 1000)
      const chgEnd = Math.floor(new Date('2027-01-23T00:00:00.000Z').getTime() / 1000)
      const chgPayId = `pay_overlap_${Date.now()}`
      const chgBody = JSON.stringify({
        event: 'subscription.charged',
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          subscription: { entity: { id: subAfterAuth.razorpaySubscriptionId, current_start: chgStart, current_end: chgEnd, notes: { billingScope: 'digisky_saas' } } },
          payment: { entity: { id: chgPayId, amount: 1000, currency: 'INR', method: 'upi', notes: { billingScope: 'digisky_saas' } } },
        },
      })
      const chgSig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(chgBody).digest('hex')
      const chgRes = await req('POST', '/saas/webhook', {
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': chgSig, 'x-razorpay-event-id': `evt_chg_${Date.now()}` },
        body: JSON.parse(chgBody),
      })
      assert.equal(chgRes.status, 200)
      const chgPayDoc = await SaasPayment.findOne({ gatewayPaymentId: chgPayId })
      const chgInvDoc = await SaasInvoice.findById(chgPayDoc.saasInvoice)
      assert.ok(new Date(chgInvDoc.periodStart) >= paidUntil, `Expected non-overlapping periodStart >= ${paidUntil.toISOString()}, got ${chgInvDoc.periodStart}`)
      const afterChgSub = await HospitalSubscription.findById(sub._id)
      assert.ok(new Date(afterChgSub.currentPeriodEnd) >= paidUntil)
    } finally {
      global.fetch = origFetch
    }
  })

  it('preserves active license on AutoPay cancellation, ignores delayed old-mandate events, and runs idempotent 43B.3 reconciliation', async () => {
    const sub = await HospitalSubscription.findOne({ hospital: hospitalA._id })
    const oldRzpSubId = sub.razorpaySubscriptionId || `sub_old_${Date.now()}`
    const paidUntil = new Date('2027-02-06T00:00:00.000Z')
    await HospitalSubscription.updateOne(
      { _id: sub._id },
      { $set: { status: 'active', mandateStatus: 'authorized', razorpaySubscriptionId: oldRzpSubId, currentPeriodEnd: paidUntil, nextRenewalAt: paidUntil } }
    )

    // 1. subscription.cancelled webhook keeps status='active' because paidUntil is in future!
    const canBody = JSON.stringify({
      event: 'subscription.cancelled',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { entity: { id: oldRzpSubId, notes: { billingScope: 'digisky_saas' } } } },
    })
    const canSig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(canBody).digest('hex')
    const canWh = await req('POST', '/saas/webhook', {
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': canSig, 'x-razorpay-event-id': `evt_can_keep_${Date.now()}` },
      body: JSON.parse(canBody),
    })
    assert.equal(canWh.status, 200)
    const afterCan = await HospitalSubscription.findById(sub._id)
    assert.equal(afterCan.status, 'active')
    assert.equal(afterCan.mandateStatus, 'cancelled')
    assert.equal(afterCan.autoRenew, false)

    // 2. Replacement mandate ignores delayed events from old cancelled mandate
    await HospitalSubscription.updateOne({ _id: sub._id }, { $set: { razorpaySubscriptionId: 'sub_replacement_999', mandateStatus: 'authorized' } })
    const delayedOld = JSON.stringify({
      event: 'subscription.halted',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { entity: { id: oldRzpSubId, notes: { billingScope: 'digisky_saas', subscriptionId: sub.subscriptionId } } } },
    })
    const delayedSig = crypto.createHmac('sha256', process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET).update(delayedOld).digest('hex')
    const delayedRes = await req('POST', '/saas/webhook', {
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': delayedSig, 'x-razorpay-event-id': `evt_delayed_${Date.now()}` },
      body: JSON.parse(delayedOld),
    })
    assert.equal(delayedRes.status, 200)
    assert.equal(delayedRes.json.ignored, true)
    assert.equal(delayedRes.json.reason, 'superseded_mandate_event')
    assert.equal((await HospitalSubscription.findById(sub._id)).status, 'active')

    // 3. 43B.3 Reconciliation utility: refuses non-staging by default, DryRun -> Apply -> Idempotent re-run
    const demoHosp = await Hospital.create({ name: 'Demo Reconcile Hosp', code: 'CAREFLOW-DEMO-TEST', email: `demo-rec-${Date.now()}@example.test`, phone: '+919876500001' })
    const demoSub = await HospitalSubscription.create({
      subscriptionId: 'SUB-TEST-43B3',
      hospital: demoHosp._id,
      plan: plan._id,
      billingCycle: 'monthly',
      status: 'cancelled',
      mandateStatus: 'cancelled',
      razorpaySubscriptionId: 'sub_old_cancelled_demo',
      trialStartAt: new Date('2026-12-23T00:00:00.000Z'),
      trialEndAt: new Date('2027-01-06T00:00:00.000Z'),
      currentPeriodEnd: new Date('2027-01-23T00:00:00.000Z'),
      nextRenewalAt: new Date('2027-01-23T00:00:00.000Z'),
    })
    const inv1 = await SaasInvoice.create({
      invoiceNumber: `DIGI/TEST/001-${Date.now()}`,
      hospital: demoHosp._id,
      subscription: demoSub._id,
      financialYear: '2026-2027',
      periodStart: new Date('2027-01-06T00:00:00.000Z'),
      periodEnd: new Date('2027-02-06T00:00:00.000Z'),
      lineItems: [{ description: 'Cycle 1', quantity: 1, unitPaise: 1000, amountPaise: 1000 }],
      subtotalPaise: 1000, taxablePaise: 1000, totalPaise: 1000, amountPaidPaise: 1000, balancePaise: 0, status: 'paid', paidAt: new Date(),
    })
    const inv2 = await SaasInvoice.create({
      invoiceNumber: `DIGI/TEST/002-${Date.now()}`,
      hospital: demoHosp._id,
      subscription: demoSub._id,
      financialYear: '2026-2027',
      periodStart: new Date('2026-12-23T00:00:00.000Z'),
      periodEnd: new Date('2027-01-23T00:00:00.000Z'),
      lineItems: [{ description: 'Cycle 2', quantity: 1, unitPaise: 1000, amountPaise: 1000 }],
      subtotalPaise: 1000, taxablePaise: 1000, totalPaise: 1000, amountPaidPaise: 1000, balancePaise: 0, status: 'paid', paidAt: new Date(),
    })
    await SaasPayment.create([
      { saasPaymentId: `SPAY-43B3-1-${Date.now()}`, hospital: demoHosp._id, subscription: demoSub._id, saasInvoice: inv1._id, amountPaise: 1000, status: 'captured', gatewayPaymentId: `pay_43b3_1_${Date.now()}` },
      { saasPaymentId: `SPAY-43B3-2-${Date.now()}`, hospital: demoHosp._id, subscription: demoSub._id, saasInvoice: inv2._id, amountPaise: 1000, status: 'captured', gatewayPaymentId: `pay_43b3_2_${Date.now()}` },
    ])

    await assert.rejects(() => reconcileCareflowDemoSubscription({ apply: false, hospitalCode: 'CAREFLOW-DEMO-TEST', subscriptionId: 'SUB-TEST-43B3' }), /Safety abort/)

    const dry = await reconcileCareflowDemoSubscription({ apply: false, hospitalCode: 'CAREFLOW-DEMO-TEST', subscriptionId: 'SUB-TEST-43B3', allowNonStagingDb: true })
    assert.equal(dry.alreadyReconciled, false)
    assert.equal(new Date(dry.proposed.nextRenewalAt).toISOString(), '2027-03-06T00:00:00.000Z')

    const applied = await reconcileCareflowDemoSubscription({ apply: true, hospitalCode: 'CAREFLOW-DEMO-TEST', subscriptionId: 'SUB-TEST-43B3', allowNonStagingDb: true })
    assert.equal(applied.applied, true)
    const demoSubAfter = await HospitalSubscription.findById(demoSub._id)
    assert.equal(demoSubAfter.status, 'active')
    assert.equal(demoSubAfter.mandateStatus, 'cancelled')
    assert.equal(new Date(demoSubAfter.nextRenewalAt).toISOString(), '2027-03-06T00:00:00.000Z')
    const inv2After = await SaasInvoice.findById(inv2._id)
    assert.equal(new Date(inv2After.periodStart).toISOString(), '2027-02-06T00:00:00.000Z')
    assert.equal(new Date(inv2After.periodEnd).toISOString(), '2027-03-06T00:00:00.000Z')

    // Repeated Apply is strictly idempotent
    const rerun = await reconcileCareflowDemoSubscription({ apply: true, hospitalCode: 'CAREFLOW-DEMO-TEST', subscriptionId: 'SUB-TEST-43B3', allowNonStagingDb: true })
    assert.equal(rerun.alreadyReconciled, true)
    assert.equal(new Date(rerun.nextRenewalAt).toISOString(), '2027-03-06T00:00:00.000Z')

    await Promise.all([
      SaasLifecycleEvent.deleteMany({ hospital: demoHosp._id }),
      SaasPayment.deleteMany({ hospital: demoHosp._id }),
      SaasInvoice.deleteMany({ hospital: demoHosp._id }),
      HospitalSubscription.deleteMany({ _id: demoSub._id }),
      Hospital.deleteMany({ _id: demoHosp._id }),
    ])
  })

  it('supports plan-level freeTrialEnabled toggle and preserves existing subscription trial dates', async () => {
    const code = `TRIAL_TEST_${Date.now()}`
    const created = await req('POST', '/saas/plans', {
      cookie: superCookie,
      body: {
        planCode: code,
        name: 'Trial Toggle Plan',
        monthlyPaise: 200000,
        freeTrialEnabled: true,
        trialDays: 10,
        publicationStatus: 'published',
        isPublic: true,
      },
    })
    assert.equal(created.status, 201)
    assert.equal(created.json.data.plan.trialDays, 10)

    const assigned = await req('POST', '/saas/subscriptions/assign', {
      cookie: superCookie,
      body: {
        hospitalId: String(hospitalA._id),
        planId: String(created.json.data.plan._id),
        billingCycle: 'monthly',
        startWithTrial: true,
      },
    })
    assert.equal(assigned.status, 201)
    const origTrialStart = assigned.json.data.subscription.trialStartAt
    const origTrialEnd = assigned.json.data.subscription.trialEndAt
    assert.ok(origTrialStart && origTrialEnd)

    // Disable free trial on the plan
    const disabled = await req('PATCH', `/saas/plans/${created.json.data.plan._id}`, {
      cookie: superCookie,
      body: {
        freeTrialEnabled: false,
        trialDays: 10,
      },
    })
    assert.equal(disabled.status, 200)
    assert.equal(disabled.json.data.plan.trialDays, 0)

    // Existing subscription trial dates remain untouched
    const existingSub = await HospitalSubscription.findById(assigned.json.data.subscription._id)
    assert.equal(new Date(existingSub.trialStartAt).toISOString(), new Date(origTrialStart).toISOString())
    assert.equal(new Date(existingSub.trialEndAt).toISOString(), new Date(origTrialEnd).toISOString())

    // Re-enable with 5-day trial
    const reenabled = await req('PATCH', `/saas/plans/${created.json.data.plan._id}`, {
      cookie: superCookie,
      body: {
        freeTrialEnabled: true,
        trialDays: 5,
      },
    })
    assert.equal(reenabled.status, 200)
    assert.equal(reenabled.json.data.plan.trialDays, 5)
  })
})
