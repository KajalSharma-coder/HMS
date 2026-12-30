require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const { SubscriptionPlan, HospitalSubscription, SaasInvoice, SaasPayment } = require('../src/models/SaasBilling')
const DigiskyPlatformGateway = require('../src/models/DigiskyPlatformGateway')
const { resolveDigiskyCredentials, isDigiskyLiveAllowed, setPlatformGatewayCache } = require('../src/services/saasBilling')
const { ROLE_PERMISSIONS } = require('../src/config/constants')

describe('Phase 69 — Digisky Platform Payment Gateway & Live Safeguards', { concurrency: 1 }, () => {
  let server
  let base
  let superCookie
  let hospital
  let adminCookie
  let otherHospital
  let otherAdminCookie

  const signCookie = (user) =>
    `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign(
      { sub: String(user._id) },
      process.env.JWT_SECRET,
      { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' },
    )}`

  async function api(path, method = 'GET', body = undefined, cookie = superCookie) {
    return fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  }

  before(async () => {
    assert.ok(process.env.JWT_SECRET?.length >= 32, 'Configure JWT_SECRET before tests')
    process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY = process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    await connectDatabase()
    await Promise.all([
      Hospital.init(),
      User.init(),
      SubscriptionPlan.init(),
      HospitalSubscription.init(),
      SaasInvoice.init(),
      SaasPayment.init(),
      DigiskyPlatformGateway.init(),
    ])
    await DigiskyPlatformGateway.deleteMany({})
    setPlatformGatewayCache(null)

    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    const superUser = await User.create({
      name: 'P69 Super Admin',
      email: `p69-super-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Super-Pass-123!'),
      role: 'super_admin',
    })
    superCookie = signCookie(superUser)

    hospital = await Hospital.create({ name: 'P69 Hospital', code: `P69-${stamp}` })
    otherHospital = await Hospital.create({ name: 'P69 Other Hospital', code: `P69O-${stamp}` })

    const admin = await User.create({
      name: 'P69 Hospital Admin',
      email: `p69-admin-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Admin-Pass-123!'),
      role: 'hospital_admin',
      hospital: hospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    const otherAdmin = await User.create({
      name: 'P69 Other Admin',
      email: `p69-oadmin-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Admin-Pass-123!'),
      role: 'hospital_admin',
      hospital: otherHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    adminCookie = signCookie(admin)
    otherAdminCookie = signCookie(otherAdmin)

    const plan = await SubscriptionPlan.create({
      planCode: `P69PRO-${stamp}`,
      name: 'P69 Pro',
      billingCycles: { monthlyPaise: 300000, quarterlyPaise: 700000, yearlyPaise: 1500000 },
      setupFeePaise: 0,
      gstRatePercent: 18,
    })
    await HospitalSubscription.create({
      subscriptionId: `SUB-P69-${stamp}`,
      hospital: hospital._id,
      plan: plan._id,
      billingCycle: 'monthly',
      status: 'active',
      planSnapshot: { planCode: plan.planCode, name: plan.name, limits: plan.limits, enabledModules: ['dashboard', 'patients'] },
    })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    await DigiskyPlatformGateway.deleteMany({})
    setPlatformGatewayCache(null)
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  test('non-super-admin cannot access or modify DIGISKY platform gateway settings', async () => {
    const getRes = await api('/saas/platform-gateway', 'GET', undefined, adminCookie)
    assert.equal(getRes.status, 403)
    const putRes = await api('/saas/platform-gateway', 'PUT', { mode: 'test' }, adminCookie)
    assert.equal(putRes.status, 403)
  })

  test('saves encrypted DIGISKY test credentials, masks secrets, blocks Live Mode in test/staging, and enforces gateway enable/disable', async () => {
    const badPrefixRes = await api('/saas/platform-gateway', 'PUT', {
      testKeyId: 'rzp_live_wrong_prefix',
      testKeySecret: 'secret_123456',
    }, superCookie)
    assert.equal(badPrefixRes.status, 400)

    assert.equal(isDigiskyLiveAllowed(), false)
    const liveBlockedRes = await api('/saas/platform-gateway', 'PUT', {
      mode: 'live',
      liveApproved: true,
      liveKeyId: 'rzp_live_testonly123',
      liveKeySecret: 'live_secret_xyz',
    }, superCookie)
    assert.equal(liveBlockedRes.status, 403)

    const saveRes = await api('/saas/platform-gateway', 'PUT', {
      enabled: true,
      mode: 'test',
      testKeyId: 'rzp_test_p69demo1234',
      testKeySecret: 'p69_test_secret_value',
      testWebhookSecret: 'p69_webhook_secret_value',
    }, superCookie)
    assert.equal(saveRes.status, 200)
    const saveJson = await saveRes.json()
    assert.equal(saveJson.data.gateway.configured, true)
    assert.equal(saveJson.data.gateway.testCredentials.hasKeySecret, true)
    assert.equal(saveJson.data.gateway.testCredentials.hasWebhookSecret, true)
    assert.ok(!JSON.stringify(saveJson).includes('p69_test_secret_value'))
    assert.ok(!JSON.stringify(saveJson).includes('p69_webhook_secret_value'))

    const dbDoc = await DigiskyPlatformGateway.findOne({ singletonKey: 'digisky_platform' }).lean()
    assert.ok(dbDoc.testCredentials.encryptedKeySecret)
    assert.notEqual(dbDoc.testCredentials.encryptedKeySecret, 'p69_test_secret_value')

    const resolved = resolveDigiskyCredentials('test')
    assert.equal(resolved.configured, true)
    assert.equal(resolved.source, 'db')
    assert.equal(resolved.keySecret, 'p69_test_secret_value')
    assert.equal(resolved.webhookSecret, 'p69_webhook_secret_value')

    // Disabling gateway blocks hospital subscription checkout
    const disableRes = await api('/saas/platform-gateway', 'PUT', { enabled: false, mode: 'test' }, superCookie)
    assert.equal(disableRes.status, 200)
    const payBlockedRes = await api('/saas/my-subscription/pay', 'POST', {}, adminCookie)
    assert.equal(payBlockedRes.status, 503)

    // Re-enable for clean state
    await api('/saas/platform-gateway', 'PUT', { enabled: true, mode: 'test' }, superCookie)
  })

  test('rejects invalid signature and cross-tenant verification on SaaS checkout', async () => {
    const verifyBadSig = await api('/saas/my-subscription/verify', 'POST', {
      saasPaymentId: 'SPAY-NONEXISTENT',
      razorpay_order_id: 'order_fake',
      razorpay_payment_id: 'pay_fake',
      razorpay_signature: '0000',
    }, adminCookie)
    assert.ok([400, 404].includes(verifyBadSig.status))

    const crossTenantRes = await api('/saas/my-subscription/pay', 'POST', {}, otherAdminCookie)
    assert.equal(crossTenantRes.status, 404)
  })
})
