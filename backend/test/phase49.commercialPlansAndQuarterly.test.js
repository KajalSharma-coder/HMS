const { describe, it, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')

const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const { SubscriptionPlan, HospitalSubscription } = require('../src/models/SaasBilling')
const { calculateInvoiceBreakdown, addBillingPeriod, createDigiskyRazorpaySubscription } = require('../src/services/saasBilling')
const { calculatePublicQuote } = require('../src/services/saasCommercial')
const { runProvisionCommercialPlans } = require('../src/scripts/provisionCommercialPlans')

let server = null
let baseUrl = ''

describe('Commercial Plans, Quarterly Billing, Dynamic Pricing & Module Entitlements', () => {
  before(async () => {
    resolveTestTarget()
    await connectDatabase(undefined, { allowOffline: false, recordDiagnostics: false })
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  beforeEach(async () => {
    await Promise.all([
      SubscriptionPlan.deleteMany({ planCode: { $in: ['BASIC', 'PRO', 'PREMIUM', 'LIFETIME'] } }),
      HospitalSubscription.deleteMany({ subscriptionId: /^SUB-P49-/ }),
      Hospital.deleteMany({ code: /^P49-/ }),
      User.deleteMany({ email: /@p49\.test$/ }),
    ])
  })

  it('provisions BASIC, PRO, PREMIUM, and LIFETIME idempotently as drafts and verifies all 9 first-purchase, 9 renewal, and lifetime totals', async () => {
    const dry = await runProvisionCommercialPlans({ apply: false })
    assert.equal(dry.mode, 'DryRun')
    assert.equal(dry.created.length, 4)
    assert.equal(await SubscriptionPlan.countDocuments({ planCode: { $in: ['BASIC', 'PRO', 'PREMIUM', 'LIFETIME'] } }), 0)

    const applied = await runProvisionCommercialPlans({ apply: true })
    assert.equal(applied.mode, 'Apply')
    assert.equal(applied.created.length, 4)
    assert.ok(applied.created.every((c) => c.publicationStatus === 'draft'))

    // Idempotent second run reports conflicts without mutating
    const replay = await runProvisionCommercialPlans({ apply: true })
    assert.equal(replay.created.length, 0)
    assert.equal(replay.conflicts.length, 4)

    const plans = await SubscriptionPlan.find({ planCode: { $in: ['BASIC', 'PRO', 'PREMIUM', 'LIFETIME'] } }).lean()
    const byCode = Object.fromEntries(plans.map((p) => [p.planCode, p]))

    const expectedFirstRupees = {
      BASIC: { monthly: 27140, quarterly: 31860, yearly: 41300 },
      PRO: { monthly: 29500, quarterly: 36580, yearly: 59000 },
      PREMIUM: { monthly: 31860, quarterly: 41300, yearly: 70800 },
    }
    const expectedRenewalRupees = {
      BASIC: { monthly: 3540, quarterly: 8260, yearly: 17700 },
      PRO: { monthly: 5900, quarterly: 12980, yearly: 35400 },
      PREMIUM: { monthly: 8260, quarterly: 17700, yearly: 47200 },
    }

    for (const code of ['BASIC', 'PRO', 'PREMIUM']) {
      for (const cycle of ['monthly', 'quarterly', 'yearly']) {
        const first = calculateInvoiceBreakdown(byCode[code], null, { includeSetupFee: true, billingCycle: cycle })
        const renewal = calculateInvoiceBreakdown(byCode[code], null, { includeSetupFee: false, billingCycle: cycle })
        const quote = calculatePublicQuote(byCode[code], cycle)
        assert.equal(first.totalPaise, expectedFirstRupees[code][cycle] * 100, `${code} ${cycle} first purchase`)
        assert.equal(renewal.totalPaise, expectedRenewalRupees[code][cycle] * 100, `${code} ${cycle} renewal`)
        assert.equal(quote.totalPaise, expectedFirstRupees[code][cycle] * 100, `${code} ${cycle} quote total`)
        assert.equal(quote.renewalTotalPaise, expectedRenewalRupees[code][cycle] * 100, `${code} ${cycle} quote renewal`)
      }
    }

    const lifetimeQuote = calculatePublicQuote(byCode.LIFETIME, 'one_time')
    assert.equal(lifetimeQuote.totalPaise, 17700000) // INR 177,000
    assert.equal(lifetimeQuote.setupFeePaise, 0)
    assert.equal(byCode.PRO.isRecommended, true)
  })

  it('computes calendar-based quarterly and leap-year renewal dates without fixed 90-day drift', () => {
    // Jan 31 + 3 calendar months -> Apr 30 (clamped)
    const jan31 = new Date('2026-01-31T10:00:00.000Z')
    assert.equal(addBillingPeriod(jan31, 'quarterly').toISOString(), '2026-04-30T10:00:00.000Z')

    // Nov 30 + 3 calendar months -> Feb 28 (non-leap) or Feb 29 (leap)
    assert.equal(addBillingPeriod(new Date('2026-11-30T10:00:00.000Z'), 'quarterly').toISOString(), '2027-02-28T10:00:00.000Z')
    assert.equal(addBillingPeriod(new Date('2027-11-30T10:00:00.000Z'), 'quarterly').toISOString(), '2028-02-29T10:00:00.000Z')

    // Feb 29 leap year + 1 year -> Feb 28
    assert.equal(addBillingPeriod(new Date('2024-02-29T10:00:00.000Z'), 'yearly').toISOString(), '2025-02-28T10:00:00.000Z')
  })

  it('creates Razorpay quarterly AutoPay plan with period=monthly, interval=3, and renewal amount excluding setup fee', async () => {
    await runProvisionCommercialPlans({ apply: true })
    const pro = await SubscriptionPlan.findOne({ planCode: 'PRO' }).lean()
    const hosp = await Hospital.create({ name: 'P49 AutoPay Hosp', code: 'P49-AUTO', isActive: true })
    const sub = await HospitalSubscription.create({
      subscriptionId: 'SUB-P49-001',
      hospital: hosp._id,
      plan: pro._id,
      billingCycle: 'quarterly',
      gatewayMode: 'test',
      status: 'active',
      setupFeePaid: true,
      currentPeriodEnd: new Date(Date.now() + 15 * 86400_000),
    })

    const prevKeyId = process.env.DIGISKY_RAZORPAY_TEST_KEY_ID
    const prevKeySecret = process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET
    const prevFetch = global.fetch
    const capturedCalls = []
    try {
      process.env.DIGISKY_RAZORPAY_TEST_KEY_ID = 'rzp_test_p49_dummy'
      process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET = 'rzp_test_p49_secret'
      global.fetch = async (url, opts) => {
        capturedCalls.push({ url, body: JSON.parse(opts.body) })
        if (url.endsWith('/v1/plans')) return { ok: true, json: async () => ({ id: 'plan_p49_q' }) }
        return { ok: true, json: async () => ({ id: 'sub_p49_q', status: 'created' }) }
      }

      const res = await createDigiskyRazorpaySubscription({ subscription: sub, plan: pro, hospital: hosp })
      assert.equal(res.razorpayPlanId, 'plan_p49_q')
      assert.equal(capturedCalls[0].body.period, 'monthly')
      assert.equal(capturedCalls[0].body.interval, 3)
      assert.equal(capturedCalls[0].body.item.amount, 1298000) // Pro Quarterly renewal INR 12,980 (no setup fee)
    } finally {
      global.fetch = prevFetch
      if (prevKeyId === undefined) delete process.env.DIGISKY_RAZORPAY_TEST_KEY_ID
      else process.env.DIGISKY_RAZORPAY_TEST_KEY_ID = prevKeyId
      if (prevKeySecret === undefined) delete process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET
      else process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET = prevKeySecret
    }
  })

  it('publishes plans dynamically on public endpoint, enforces BASIC plan module access, and calculates quarterly MRR/ARR', async () => {
    await runProvisionCommercialPlans({ apply: true })
    // Draft plans are hidden from public endpoint
    const draftRes = await fetch(`${baseUrl}/api/v1/public/saas/plans`)
    const draftBody = await draftRes.json()
    assert.equal(draftBody.data.plans.some((p) => ['BASIC', 'PRO', 'PREMIUM', 'LIFETIME'].includes(p.planCode)), false)

    // Publish plans
    await SubscriptionPlan.updateMany(
      { planCode: { $in: ['BASIC', 'PRO', 'PREMIUM', 'LIFETIME'] } },
      { $set: { publicationStatus: 'published', isPublic: true } }
    )

    const pubRes = await fetch(`${baseUrl}/api/v1/public/saas/plans`)
    const pubBody = await pubRes.json()
    const pubPro = pubBody.data.plans.find((p) => p.planCode === 'PRO')
    assert.ok(pubPro)
    assert.equal(pubPro.isRecommended, true)
    assert.equal(pubPro.pricing.quarterlyPaise, 1100000)
    assert.ok(pubPro.pricing.quarterlySavingsPercent > 0)

    // Assign BASIC plan to hospital & verify module entitlement blocks POST /api/v1/tests while allowing emergency & GET
    const basic = await SubscriptionPlan.findOne({ planCode: 'BASIC' }).lean()
    const pro = await SubscriptionPlan.findOne({ planCode: 'PRO' }).lean()
    const lifetime = await SubscriptionPlan.findOne({ planCode: 'LIFETIME' }).lean()
    const [hospBasic, hospPro, hospLife, superAdmin] = await Promise.all([
      Hospital.create({ name: 'P49 Basic Hosp', code: 'P49-BASIC', isActive: true }),
      Hospital.create({ name: 'P49 Pro Hosp', code: 'P49-PRO', isActive: true }),
      Hospital.create({ name: 'P49 Life Hosp', code: 'P49-LIFE', isActive: true }),
      User.create({ name: 'Super P49', email: 'super@p49.test', password: await User.hashPassword('StrongPassword123!'), role: 'super_admin', isActive: true }),
    ])
    const basicAdmin = await User.create({
      name: 'Basic Admin',
      email: 'basic@p49.test',
      password: await User.hashPassword('StrongPassword123!'),
      role: 'hospital_admin',
      hospital: hospBasic._id,
      isActive: true,
    })

    const futureEnd = new Date(Date.now() + 30 * 86400_000)
    await HospitalSubscription.create([
      { subscriptionId: 'SUB-P49-B', hospital: hospBasic._id, plan: basic._id, billingCycle: 'quarterly', status: 'active', currentPeriodEnd: futureEnd },
      { subscriptionId: 'SUB-P49-P', hospital: hospPro._id, plan: pro._id, billingCycle: 'quarterly', status: 'active', currentPeriodEnd: futureEnd },
      { subscriptionId: 'SUB-P49-L', hospital: hospLife._id, plan: lifetime._id, billingCycle: 'one_time', licenseType: 'lifetime_perpetual', isPerpetual: true, status: 'active' },
    ])

    // Login basicAdmin
    const loginBasic = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'basic@p49.test', password: 'StrongPassword123!' }),
    })
    const basicCookie = (loginBasic.headers.get('set-cookie') || '').split(';')[0]

    // POST /api/v1/tests should be blocked (403 MODULE_NOT_IN_PLAN) for BASIC plan
    const blockedLab = await fetch(`${baseUrl}/api/v1/tests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: basicCookie, Origin: baseUrl },
      body: JSON.stringify({ name: 'CBC', category: 'Blood Tests', fee: 300 }),
    })
    assert.equal(blockedLab.status, 403)
    const blockedBody = await blockedLab.json()
    assert.equal(blockedBody.code, 'MODULE_NOT_IN_PLAN')

    // GET /api/v1/tests remains readable
    const readLab = await fetch(`${baseUrl}/api/v1/tests`, { headers: { Cookie: basicCookie } })
    assert.equal(readLab.status, 200)

    // BASIC plan also blocks pharmacy, inventory, and admissions writes with 403 MODULE_NOT_IN_PLAN
    for (const [ep, payload] of [
      ['/api/v1/operations/medicines', { name: 'Paracetamol', code: 'PCM-1' }],
      ['/api/v1/admissions', { patientId: new mongoose.Types.ObjectId() }],
    ]) {
      const blocked = await fetch(`${baseUrl}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: basicCookie, Origin: baseUrl },
        body: JSON.stringify(payload),
      })
      assert.equal(blocked.status, 403, `Expected 403 on ${ep}`)
      const bJson = await blocked.json()
      assert.equal(bJson.code, 'MODULE_NOT_IN_PLAN', `Expected MODULE_NOT_IN_PLAN on ${ep}`)
    }

    // Emergency care and permitted exports remain exempt
    const emergRes = await fetch(`${baseUrl}/api/v1/emergency/cases`, { headers: { Cookie: basicCookie } })
    assert.notEqual(emergRes.status, 403)

    // Login superAdmin & verify PATCH /plans/:id limits update + destructive license-type guard
    const loginSuper = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@p49.test', password: 'StrongPassword123!' }),
    })
    const superCookie = (loginSuper.headers.get('set-cookie') || '').split(';')[0]

    const patchLimits = await fetch(`${baseUrl}/api/v1/saas/plans/${basic._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie, Origin: baseUrl },
      body: JSON.stringify({ maxDoctors: 15, maxUsers: 40, maxBeds: 0, maxStorageBytes: 0 }),
    })
    assert.equal(patchLimits.status, 200)
    const patchLimitsJson = await patchLimits.json()
    assert.equal(patchLimitsJson.data.plan.limits.maxDoctors, 15)
    assert.equal(patchLimitsJson.data.plan.limits.maxBeds, 0)

    const destructiveSwitch = await fetch(`${baseUrl}/api/v1/saas/plans/${basic._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: superCookie, Origin: baseUrl },
      body: JSON.stringify({ licensingModel: 'lifetime_perpetual' }),
    })
    assert.equal(destructiveSwitch.status, 409)
    const destrJson = await destructiveSwitch.json()
    assert.equal(destrJson.code, 'PLAN_HAS_ACTIVE_CONTRACTS')

    const ovRes = await fetch(`${baseUrl}/api/v1/saas/overview`, { headers: { Cookie: superCookie } })
    const ovBody = await ovRes.json()
    assert.equal(ovRes.status, 200)
    assert.ok(ovBody.data.metrics.mrrPaise >= Math.round(700000 / 3) + Math.round(1100000 / 3))
    assert.equal(ovBody.data.metrics.arrPaise, ovBody.data.metrics.mrrPaise * 12)
  })
})
