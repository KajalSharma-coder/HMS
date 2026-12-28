const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const User = require('../src/models/User')
const Role = require('../src/models/Role')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const HospitalPaymentGateway = require('../src/models/HospitalPaymentGateway')
const jwt = require('jsonwebtoken')
const { encryptGatewaySecret, decryptGatewaySecret } = require('../src/utils/gatewayCrypto')
const { connectDatabase } = require('../src/config/db')

const signToken = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { issuer: 'careflow-hms', expiresIn: '1h' })

let server
let baseUrl
let oldFetch
let oldKey

async function api(path, { method = 'GET', token = '', body = null, headers = {} } = {}) {
  const isRaw = Buffer.isBuffer(body) || typeof body === 'string'
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Origin: 'http://localhost:5173',
      ...(body && !isRaw ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Cookie: `${process.env.COOKIE_NAME || 'hms_token'}=${token}` } : {}),
      ...headers,
    },
    body: body ? (isRaw ? body : JSON.stringify(body)) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

test('Phase 59A: Multi-tenant hospital-wise payment gateway end-to-end', { timeout: 60000 }, async (t) => {
  oldKey = process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY
  process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY = crypto.randomBytes(32).toString('hex')
  oldFetch = global.fetch

  const createdIds = { hospitals: [], users: [], departments: [], doctors: [], patients: [], appointments: [] }
  t.after(async () => {
    global.fetch = oldFetch
    if (oldKey === undefined) delete process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY
    else process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY = oldKey
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        HospitalPaymentGateway.deleteMany({ hospital: { $in: createdIds.hospitals } }),
        Payment.deleteMany({ hospital: { $in: createdIds.hospitals } }),
        Invoice.deleteMany({ hospital: { $in: createdIds.hospitals } }),
        Appointment.deleteMany({ _id: { $in: createdIds.appointments } }),
        Patient.deleteMany({ _id: { $in: createdIds.patients } }),
        Doctor.deleteMany({ _id: { $in: createdIds.doctors } }),
        Department.deleteMany({ _id: { $in: createdIds.departments } }),
        User.deleteMany({ _id: { $in: createdIds.users } }),
        Hospital.deleteMany({ _id: { $in: createdIds.hospitals } }),
      ]).catch(() => {})
    }
    server?.closeAllConnections?.()
    server?.close?.()
    await mongoose.disconnect().catch(() => {})
  })

  delete process.env.HMS_TEST_MONGODB_URI
  await connectDatabase()
  server = app.listen(0)
  const { port } = server.address()
  baseUrl = `http://127.0.0.1:${port}/api/v1`

  const suffix = crypto.randomBytes(4).toString('hex')
  const [hospA, hospB, hospC] = await Promise.all([
    Hospital.create({ name: `Gateway Hosp A ${suffix}`, code: `GWA-${suffix}`, slug: `gwa-${suffix}`, email: `gwa-${suffix}@test.local`, isActive: true }),
    Hospital.create({ name: `Gateway Hosp B ${suffix}`, code: `GWB-${suffix}`, slug: `gwb-${suffix}`, email: `gwb-${suffix}@test.local`, isActive: true }),
    Hospital.create({ name: `Gateway Hosp C ${suffix}`, code: `GWC-${suffix}`, slug: `gwc-${suffix}`, email: `gwc-${suffix}@test.local`, isActive: true }),
  ])
  createdIds.hospitals.push(hospA._id, hospB._id, hospC._id)

  const pwdHash = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'
  const [adminA, adminB, superAdmin] = await Promise.all([
    User.create({ name: 'Admin A', email: `admin-a-${suffix}@test.local`, password: pwdHash, role: 'hospital_admin', hospital: hospA._id, isActive: true }),
    User.create({ name: 'Admin B', email: `admin-b-${suffix}@test.local`, password: pwdHash, role: 'hospital_admin', hospital: hospB._id, isActive: true }),
    User.create({ name: 'Super Admin', email: `super-${suffix}@test.local`, password: pwdHash, role: 'super_admin', isActive: true }),
  ])
  createdIds.users.push(adminA._id, adminB._id, superAdmin._id)

  const tokenA = signToken({ sub: adminA._id, role: 'hospital_admin', hospital: hospA._id })
  const tokenB = signToken({ sub: adminB._id, role: 'hospital_admin', hospital: hospB._id })
  const tokenSuper = signToken({ sub: superAdmin._id, role: 'super_admin' })

  const [deptA, deptB, deptC] = await Promise.all([
    Department.create({ hospital: hospA._id, name: 'General A', slug: `gen-a-${suffix}` }),
    Department.create({ hospital: hospB._id, name: 'General B', slug: `gen-b-${suffix}` }),
    Department.create({ hospital: hospC._id, name: 'General C', slug: `gen-c-${suffix}` }),
  ])
  createdIds.departments.push(deptA._id, deptB._id, deptC._id)

  const [docA, docB, docC] = await Promise.all([
    Doctor.create({ hospital: hospA._id, department: deptA._id, doctorId: `DOC-A-${suffix}`, fullName: 'Dr. Alpha', qualification: 'MBBS', specialization: 'General', experience: 5, mobile: '9000000011', consultationFees: 500, isActive: true }),
    Doctor.create({ hospital: hospB._id, department: deptB._id, doctorId: `DOC-B-${suffix}`, fullName: 'Dr. Beta', qualification: 'MBBS', specialization: 'General', experience: 5, mobile: '9000000012', consultationFees: 800, isActive: true }),
    Doctor.create({ hospital: hospC._id, department: deptC._id, doctorId: `DOC-C-${suffix}`, fullName: 'Dr. Gamma', qualification: 'MBBS', specialization: 'General', experience: 5, mobile: '9000000013', consultationFees: 600, isActive: true }),
  ])
  createdIds.doctors.push(docA._id, docB._id, docC._id)

  const [patA, patB, patC] = await Promise.all([
    Patient.create({ hospital: hospA._id, patientId: `PAT-A-${suffix}`, fullName: 'Patient A', mobile: '9000000001', gender: 'male', isActive: true }),
    Patient.create({ hospital: hospB._id, patientId: `PAT-B-${suffix}`, fullName: 'Patient B', mobile: '9000000002', gender: 'female', isActive: true }),
    Patient.create({ hospital: hospC._id, patientId: `PAT-C-${suffix}`, fullName: 'Patient C', mobile: '9000000003', gender: 'male', isActive: true }),
  ])
  createdIds.patients.push(patA._id, patB._id, patC._id)

  const [apptA, apptB, apptC] = await Promise.all([
    Appointment.create({ hospital: hospA._id, department: deptA._id, appointmentId: `APT-A-${suffix}`, patient: patA._id, doctor: docA._id, appointmentDate: new Date(), slotStart: '10:00', tokenNumber: 1, paymentStatus: 'pending' }),
    Appointment.create({ hospital: hospB._id, department: deptB._id, appointmentId: `APT-B-${suffix}`, patient: patB._id, doctor: docB._id, appointmentDate: new Date(), slotStart: '11:00', tokenNumber: 1, paymentStatus: 'pending' }),
    Appointment.create({ hospital: hospC._id, department: deptC._id, appointmentId: `APT-C-${suffix}`, patient: patC._id, doctor: docC._id, appointmentDate: new Date(), slotStart: '12:00', tokenNumber: 1, paymentStatus: 'pending' }),
  ])
  createdIds.appointments.push(apptA._id, apptB._id, apptC._id)

  // Track outbound Razorpay API calls to verify exact Basic Auth credentials per hospital
  const razorpayAuthCalls = []
  global.fetch = async (url, init = {}) => {
    const target = String(url)
    if (target.startsWith('https://api.razorpay.com/v1/')) {
      const auth = init.headers?.Authorization || init.headers?.authorization || ''
      razorpayAuthCalls.push({ url: target, auth, method: init.method || 'GET', body: init.body })
      if (target.includes('/orders?count=1')) {
        const decoded = Buffer.from(auth.replace(/^Basic\s+/i, ''), 'base64').toString('utf8')
        if (decoded.includes('invalid_secret')) {
          return new Response(JSON.stringify({ error: { description: 'Authentication failed' } }), { status: 401 })
        }
        return new Response(JSON.stringify({ entity: 'collection', count: 0, items: [] }), { status: 200 })
      }
      if (target.endsWith('/orders') && init.method === 'POST') {
        const parsed = JSON.parse(init.body)
        return new Response(JSON.stringify({ id: `order_${crypto.randomBytes(6).toString('hex')}`, amount: parsed.amount, currency: parsed.currency }), { status: 200 })
      }
      if (target.includes('/payments/') && target.endsWith('/refund')) {
        const parsed = JSON.parse(init.body)
        return new Response(JSON.stringify({ id: `rfnd_${crypto.randomBytes(6).toString('hex')}`, amount: parsed.amount, status: 'processed' }), { status: 200 })
      }
      if (target.includes('/payments/') && target.endsWith('/refunds')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 })
      }
      if (target.includes('/payments/')) {
        const payId = target.split('/payments/')[1].split('?')[0]
        return new Response(JSON.stringify({ id: payId, order_id: razorpayAuthCalls.at(-2)?.orderId || '', amount: 50000, currency: 'INR', status: 'captured', method: 'upi', fee: 100, tax: 18 }), { status: 200 })
      }
    }
    return oldFetch(url, init)
  }

  await t.test('1. AES-256-GCM AAD binding & strict environment key check', () => {
    const ct = encryptGatewaySecret('my-hospital-secret', { hospitalId: hospA._id, provider: 'razorpay', mode: 'test', keyVersion: 1 })
    assert.ok(ct.startsWith('gwv1:'))
    assert.equal(decryptGatewaySecret(ct, { hospitalId: hospA._id, provider: 'razorpay', mode: 'test', keyVersion: 1 }), 'my-hospital-secret')
    assert.throws(() => decryptGatewaySecret(ct, { hospitalId: hospB._id, provider: 'razorpay', mode: 'test', keyVersion: 1 }))
    assert.throws(() => decryptGatewaySecret(ct, { hospitalId: hospA._id, provider: 'razorpay', mode: 'live', keyVersion: 1 }))
    assert.throws(() => decryptGatewaySecret(ct, { hospitalId: hospA._id, provider: 'razorpay', mode: 'test', keyVersion: 2 }))
  })

  let webhookIdA = ''
  let webhookIdB = ''

  await t.test('2. Hospital A & B configure independent encrypted gateways; secrets never exposed', async () => {
    const resA = await api('/payment-gateway/settings', {
      method: 'PUT',
      token: tokenA,
      body: {
        provider: 'razorpay',
        mode: 'test',
        merchantAccountId: 'acc_hosp_A',
        merchantName: 'Hospital A Care',
        keyId: 'rzp_test_hospA_111111',
        keySecret: 'secret_hosp_A_v1',
        webhookSecret: 'whsec_hosp_A_v1',
      },
    })
    assert.equal(resA.status, 200)
    assert.equal(resA.data.data.gateway.test.hasKeySecret, true)
    assert.equal(resA.data.data.gateway.test.hasWebhookSecret, true)
    assert.equal(JSON.stringify(resA.data).includes('secret_hosp_A_v1'), false)
    assert.equal(JSON.stringify(resA.data).includes('whsec_hosp_A_v1'), false)
    webhookIdA = resA.data.data.gateway.webhookId

    const resB = await api('/payment-gateway/settings', {
      method: 'PUT',
      token: tokenB,
      body: {
        provider: 'razorpay',
        mode: 'test',
        merchantAccountId: 'acc_hosp_B',
        merchantName: 'Hospital B Care',
        keyId: 'rzp_test_hospB_222222',
        keySecret: 'secret_hosp_B_v1',
        webhookSecret: 'whsec_hosp_B_v1',
      },
    })
    assert.equal(resB.status, 200)
    webhookIdB = resB.data.data.gateway.webhookId
    assert.notEqual(webhookIdA, webhookIdB)

    // Test connection + enable for both
    const testA = await api('/payment-gateway/test-connection', { method: 'POST', token: tokenA, body: { mode: 'test' } })
    assert.equal(testA.status, 200)
    assert.equal(testA.data.data.gateway.verificationStatus, 'verified')

    const enA = await api('/payment-gateway/enable', { method: 'POST', token: tokenA, body: {} })
    assert.equal(enA.status, 200)
    assert.equal(enA.data.data.gateway.effectiveEnabled, true)

    await api('/payment-gateway/test-connection', { method: 'POST', token: tokenB, body: { mode: 'test' } })
    await api('/payment-gateway/enable', { method: 'POST', token: tokenB, body: {} })

    // Live mode blocked in test/staging
    const liveAttempt = await api('/payment-gateway/settings', { method: 'PUT', token: tokenA, body: { mode: 'live' } })
    assert.equal(liveAttempt.status, 403)
  })

  let orderIdA = ''
  let paymentIdA = ''

  await t.test('3. Orders route strictly to each hospital merchant; unconfigured Hospital C fails with no global fallback', async () => {
    const prevGlobalKey = process.env.RAZORPAY_TEST_KEY_ID
    const prevGlobalSecret = process.env.RAZORPAY_TEST_KEY_SECRET
    process.env.RAZORPAY_TEST_KEY_ID = 'rzp_test_global_should_never_be_used'
    process.env.RAZORPAY_TEST_KEY_SECRET = 'global_secret_never_used'

    try {
      razorpayAuthCalls.length = 0
      const ordA = await api('/accounts/orders', {
        method: 'POST',
        token: tokenA,
        body: { patientId: patA._id, serviceType: 'appointment', serviceReference: apptA._id },
      })
      assert.equal(ordA.status, 201)
      assert.equal(ordA.data.data.keyId, 'rzp_test_hospA_111111')
      orderIdA = ordA.data.data.orderId
      paymentIdA = ordA.data.data.paymentId
      const authA = Buffer.from(razorpayAuthCalls.at(-1).auth.replace(/^Basic\s+/i, ''), 'base64').toString('utf8')
      assert.equal(authA, 'rzp_test_hospA_111111:secret_hosp_A_v1')

      const ordB = await api('/accounts/orders', {
        method: 'POST',
        token: tokenB,
        body: { patientId: patB._id, serviceType: 'appointment', serviceReference: apptB._id },
      })
      assert.equal(ordB.status, 201)
      assert.equal(ordB.data.data.keyId, 'rzp_test_hospB_222222')
      const authB = Buffer.from(razorpayAuthCalls.at(-1).auth.replace(/^Basic\s+/i, ''), 'base64').toString('utf8')
      assert.equal(authB, 'rzp_test_hospB_222222:secret_hosp_B_v1')

      // Hospital C has NO gateway configured -> must NOT fall back to global env or Hospital A/B
      const ordC = await api('/accounts/orders', {
        method: 'POST',
        token: tokenSuper,
        body: { hospitalId: hospC._id, patientId: patC._id, serviceType: 'appointment', serviceReference: apptC._id },
      })
      assert.equal(ordC.status, 400)
    } finally {
      if (prevGlobalKey === undefined) delete process.env.RAZORPAY_TEST_KEY_ID
      else process.env.RAZORPAY_TEST_KEY_ID = prevGlobalKey
      if (prevGlobalSecret === undefined) delete process.env.RAZORPAY_TEST_KEY_SECRET
      else process.env.RAZORPAY_TEST_KEY_SECRET = prevGlobalSecret
    }
  })

  await t.test('4. Tenant-specific webhook verifies raw-body HMAC, isolates tenants, and blocks duplicates', async () => {
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_${crypto.randomBytes(6).toString('hex')}`,
            order_id: orderIdA,
            amount: 50000,
            currency: 'INR',
            method: 'upi',
            fee: 100,
            tax: 18,
          },
        },
      },
    })

    // Cross-tenant attempt: signed with Hospital A secret sent to Hospital B webhook URL -> rejected
    const sigA = crypto.createHmac('sha256', 'whsec_hosp_A_v1').update(payload).digest('hex')
    const crossTenant = await api(`/webhooks/payments/razorpay/${webhookIdB}`, {
      method: 'POST',
      body: payload,
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sigA, 'x-razorpay-event-id': `evt_cross_${suffix}` },
    })
    assert.equal(crossTenant.status, 400)

    // Valid webhook to Hospital A URL -> captures payment & marks webhook verified
    const validRes = await api(`/webhooks/payments/razorpay/${webhookIdA}`, {
      method: 'POST',
      body: payload,
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sigA, 'x-razorpay-event-id': `evt_cap_${suffix}` },
    })
    assert.equal(validRes.status, 200)
    assert.equal(validRes.data.reconciled, true)

    const payDoc = await Payment.findOne({ paymentId: paymentIdA }).lean()
    assert.equal(payDoc.status, 'captured')
    const invCount = await Invoice.countDocuments({ payment: payDoc._id })
    assert.equal(invCount, 1)

    // Duplicate replay -> returns duplicate: true without second invoice
    const replayRes = await api(`/webhooks/payments/razorpay/${webhookIdA}`, {
      method: 'POST',
      body: payload,
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sigA, 'x-razorpay-event-id': `evt_cap_${suffix}` },
    })
    assert.equal(replayRes.status, 200)
    assert.equal(replayRes.data.duplicate, true)
    assert.equal(await Invoice.countDocuments({ payment: payDoc._id }), 1)
  })

  await t.test('5. Credential rotation preserves previous webhook secret within grace window', async () => {
    const rot = await api('/payment-gateway/rotate', {
      method: 'POST',
      token: tokenA,
      body: { mode: 'test', keySecret: 'secret_hosp_A_v2', webhookSecret: 'whsec_hosp_A_v2' },
    })
    assert.equal(rot.status, 200)
    assert.equal(rot.data.data.gateway.activeKeyVersion, 2)
    assert.equal(rot.data.data.gateway.previousVersionsCount, 1)

    // Old v1 webhook secret still verifies during rotation grace period
    const ping = JSON.stringify({ event: 'payment.authorized', payload: {} })
    const oldSig = crypto.createHmac('sha256', 'whsec_hosp_A_v1').update(ping).digest('hex')
    const oldWh = await api(`/webhooks/payments/razorpay/${webhookIdA}`, {
      method: 'POST',
      body: ping,
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': oldSig, 'x-razorpay-event-id': `evt_v1_${suffix}` },
    })
    assert.equal(oldWh.status, 200)

    // New v2 webhook secret also verifies
    const newSig = crypto.createHmac('sha256', 'whsec_hosp_A_v2').update(ping).digest('hex')
    const newWh = await api(`/webhooks/payments/razorpay/${webhookIdA}`, {
      method: 'POST',
      body: ping,
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': newSig, 'x-razorpay-event-id': `evt_v2_${suffix}` },
    })
    assert.equal(newWh.status, 200)
  })

  await t.test('6. Super Admin oversight & suspend blocks new orders while allowing refunds', async () => {
    const ov = await api('/payment-gateway/super-admin/overview', { token: tokenSuper })
    assert.equal(ov.status, 200)
    assert.equal(JSON.stringify(ov.data).includes('secret_hosp_A_v2'), false)

    const susp = await api(`/payment-gateway/super-admin/${hospA._id}/suspend`, {
      method: 'POST',
      token: tokenSuper,
      body: { reason: 'Compliance review' },
    })
    assert.equal(susp.status, 200)
    assert.equal(susp.data.data.gateway.suspendedBySuperAdmin, true)

    // Hospital Admin cannot re-enable while suspended
    const enableAttempt = await api('/payment-gateway/enable', { method: 'POST', token: tokenA, body: {} })
    assert.equal(enableAttempt.status, 403)

    // Existing captured payment can still be refunded even while gateway is suspended
    const payDoc = await Payment.findOne({ paymentId: paymentIdA }).lean()
    const refReq = await api('/accounts/refunds', {
      method: 'POST',
      token: tokenA,
      body: { paymentId: payDoc._id, amountPaise: 10000, reason: 'Patient partial refund' },
    })
    assert.equal(refReq.status, 201)
    const refApprove = await api(`/accounts/refunds/${refReq.data.data.refund._id}/approve`, {
      method: 'POST',
      token: tokenA,
      body: {},
    })
    assert.equal(refApprove.status, 200)
    assert.equal(refApprove.data.data.refund.status, 'processed')

    // Unsuspend restores gateway
    const unsusp = await api(`/payment-gateway/super-admin/${hospA._id}/unsuspend`, {
      method: 'POST',
      token: tokenSuper,
      body: {},
    })
    assert.equal(unsusp.status, 200)
    assert.equal(unsusp.data.data.gateway.suspendedBySuperAdmin, false)
  })
})
