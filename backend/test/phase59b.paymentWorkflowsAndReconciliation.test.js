const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const MedicalTest = require('../src/models/MedicalTest')
const TestBooking = require('../src/models/TestBooking')
const PatientBill = require('../src/models/PatientBill')
const User = require('../src/models/User')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const Refund = require('../src/models/Refund')
const LedgerEntry = require('../src/models/LedgerEntry')
const HospitalPaymentGateway = require('../src/models/HospitalPaymentGateway')

const signStaffToken = (userId) =>
  jwt.sign({ sub: String(userId) }, process.env.JWT_SECRET, { issuer: 'careflow-hms', expiresIn: '1h' })

const signPortalToken = (patientId, hospitalId) =>
  jwt.sign({ sub: String(patientId), hospital: String(hospitalId) }, process.env.JWT_SECRET, {
    issuer: 'careflow-hms',
    audience: 'hms-patient-portal',
    expiresIn: '1h',
  })

test('Phase 59B: End-to-end hospital payment workflows, reconciliation, rotation & CSV export', { timeout: 60000 }, async (t) => {
  const oldKey = process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY
  process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY = crypto.randomBytes(32).toString('hex')
  const oldFetch = global.fetch

  let server
  let baseUrl
  const created = { hospitals: [], users: [], depts: [], docs: [], patients: [], appts: [], tests: [], bookings: [], bills: [] }

  t.after(async () => {
    global.fetch = oldFetch
    if (oldKey === undefined) delete process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY
    else process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY = oldKey
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        LedgerEntry.deleteMany({ hospital: { $in: created.hospitals } }),
        Refund.deleteMany({ hospital: { $in: created.hospitals } }),
        Invoice.deleteMany({ hospital: { $in: created.hospitals } }),
        Payment.deleteMany({ hospital: { $in: created.hospitals } }),
        HospitalPaymentGateway.deleteMany({ hospital: { $in: created.hospitals } }),
        PatientBill.deleteMany({ _id: { $in: created.bills } }),
        TestBooking.deleteMany({ _id: { $in: created.bookings } }),
        MedicalTest.deleteMany({ _id: { $in: created.tests } }),
        Appointment.deleteMany({ _id: { $in: created.appts } }),
        Patient.deleteMany({ _id: { $in: created.patients } }),
        Doctor.deleteMany({ _id: { $in: created.docs } }),
        Department.deleteMany({ _id: { $in: created.depts } }),
        User.deleteMany({ _id: { $in: created.users } }),
        Hospital.deleteMany({ _id: { $in: created.hospitals } }),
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

  async function api(path, { method = 'GET', token = '', bearer = '', body = null } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Cookie: `${process.env.COOKIE_NAME || 'hms_token'}=${token}` } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let data = {}
    try { data = JSON.parse(text) } catch { data = text }
    return { status: res.status, data }
  }

  const suffix = crypto.randomBytes(4).toString('hex')
  const [hospA, hospB] = await Promise.all([
    Hospital.create({ name: `P59B Hosp A ${suffix}`, code: `P59BA-${suffix}`, slug: `p59ba-${suffix}`, publicSlug: `p59ba-${suffix}`, email: `a-${suffix}@test.local`, isActive: true }),
    Hospital.create({ name: `P59B Hosp B ${suffix}`, code: `P59BB-${suffix}`, slug: `p59bb-${suffix}`, publicSlug: `p59bb-${suffix}`, email: `b-${suffix}@test.local`, isActive: true }),
  ])
  created.hospitals.push(hospA._id, hospB._id)

  const pwdHash = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'
  const [adminA, adminB] = await Promise.all([
    User.create({ name: 'Admin A', email: `adm-a-${suffix}@test.local`, password: pwdHash, role: 'hospital_admin', hospital: hospA._id, isActive: true }),
    User.create({ name: 'Admin B', email: `adm-b-${suffix}@test.local`, password: pwdHash, role: 'hospital_admin', hospital: hospB._id, isActive: true }),
  ])
  created.users.push(adminA._id, adminB._id)

  const tokenA = signStaffToken(adminA._id)
  const tokenB = signStaffToken(adminB._id)

  const deptA = await Department.create({ hospital: hospA._id, name: 'Cardiology', slug: `card-${suffix}` })
  created.depts.push(deptA._id)
  const docA = await Doctor.create({ hospital: hospA._id, department: deptA._id, doctorId: `DOC-${suffix}`, fullName: 'Dr. Heart', qualification: 'MD', specialization: 'Cardiology', experience: 8, mobile: '9111111111', consultationFees: 700, isActive: true })
  created.docs.push(docA._id)
  const [patA, patB] = await Promise.all([
    Patient.create({ hospital: hospA._id, patientId: `PAT-A-${suffix}`, fullName: 'Alice Patient', mobile: '9222222221', gender: 'female', isActive: true }),
    Patient.create({ hospital: hospB._id, patientId: `PAT-B-${suffix}`, fullName: 'Bob Patient', mobile: '9222222222', gender: 'male', isActive: true }),
  ])
  created.patients.push(patA._id, patB._id)

  const portalTokenA = signPortalToken(patA._id, hospA._id)
  const portalTokenB = signPortalToken(patB._id, hospB._id)

  const apptA = await Appointment.create({ hospital: hospA._id, department: deptA._id, appointmentId: `APT-${suffix}`, patient: patA._id, doctor: docA._id, appointmentDate: new Date(), slotStart: '09:30', tokenNumber: 1, paymentStatus: 'pending' })
  created.appts.push(apptA._id)

  const testCat = await MedicalTest.create({ hospital: hospA._id, code: `CBC-${suffix}`, name: 'Complete Blood Count', category: 'Blood Tests', price: 350, isActive: true })
  created.tests.push(testCat._id)
  const bookingA = await TestBooking.create({ hospital: hospA._id, bookingId: `TB-${suffix}`, patient: patA._id, preferredDate: new Date(), slotStart: '10:00', items: [{ test: testCat._id, name: 'Complete Blood Count', category: 'Blood Tests', price: 350 }], totalAmount: 350, paymentStatus: 'pending' })
  created.bookings.push(bookingA._id)

  const billA = await PatientBill.create({
    hospital: hospA._id,
    billNumber: `BILL-${suffix}`,
    patient: patA._id,
    visitType: 'opd',
    arrivalSource: 'self_walk_in',
    billingCategory: 'self_pay',
    lineItems: [{ description: 'Procedure Charge', quantity: 1, unitRatePaise: 120000, amountPaise: 120000 }],
    subtotalPaise: 120000,
    totalPaise: 120000,
    patientResponsibilityPaise: 120000,
    balancePaise: 120000,
    patientBalancePaise: 120000,
    paymentStatus: 'unpaid',
    createdBy: adminA._id,
  })
  created.bills.push(billA._id)

  // Mock Razorpay API tracking active credentials
  const orderStore = new Map()
  const paymentStore = new Map()
  const refundStore = new Map()
  let activeSecret = 'secret_A_v1'

  global.fetch = async (url, init = {}) => {
    const target = String(url)
    if (target.startsWith('https://api.razorpay.com/v1/')) {
      const auth = init.headers?.Authorization || init.headers?.authorization || ''
      const decoded = Buffer.from(auth.replace(/^Basic\s+/i, ''), 'base64').toString('utf8')
      const [, suppliedSecret] = decoded.split(':')
      if (suppliedSecret !== activeSecret) {
        return new Response(JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'Invalid/revoked API key' } }), { status: 401 })
      }
      if (target.includes('/orders?count=1')) {
        return new Response(JSON.stringify({ entity: 'collection', count: 0, items: [] }), { status: 200 })
      }
      if (target.endsWith('/orders') && init.method === 'POST') {
        const body = JSON.parse(init.body)
        const orderId = `order_${crypto.randomBytes(6).toString('hex')}`
        orderStore.set(orderId, { id: orderId, amount: body.amount, currency: body.currency, receipt: body.receipt })
        return new Response(JSON.stringify({ id: orderId, amount: body.amount, currency: body.currency, status: 'created' }), { status: 200 })
      }
      const orderPaymentsMatch = target.match(/\/orders\/([^/]+)\/payments$/)
      if (orderPaymentsMatch) {
        const oid = decodeURIComponent(orderPaymentsMatch[1])
        const items = [...paymentStore.values()].filter((p) => p.order_id === oid)
        return new Response(JSON.stringify({ items }), { status: 200 })
      }
      const orderGetMatch = target.match(/\/orders\/([^/?]+)$/)
      if (orderGetMatch) {
        const o = orderStore.get(decodeURIComponent(orderGetMatch[1]))
        return o ? new Response(JSON.stringify(o), { status: 200 }) : new Response(JSON.stringify({}), { status: 404 })
      }
      if (target.includes('/payments/') && target.endsWith('/refund')) {
        const payId = target.split('/payments/')[1].split('/refund')[0]
        const body = JSON.parse(init.body)
        const rfnd = { id: `rfnd_${crypto.randomBytes(6).toString('hex')}`, payment_id: payId, amount: body.amount, status: 'processed' }
        refundStore.set(rfnd.id, rfnd)
        return new Response(JSON.stringify(rfnd), { status: 200 })
      }
      if (target.includes('/payments/') && target.endsWith('/refunds')) {
        const payId = target.split('/payments/')[1].split('/refunds')[0]
        const items = [...refundStore.values()].filter((r) => r.payment_id === payId)
        return new Response(JSON.stringify({ items }), { status: 200 })
      }
      const payGetMatch = target.match(/\/payments\/([^/?]+)$/)
      if (payGetMatch) {
        const p = paymentStore.get(decodeURIComponent(payGetMatch[1]))
        return p ? new Response(JSON.stringify(p), { status: 200 }) : new Response(JSON.stringify({}), { status: 404 })
      }
    }
    return oldFetch(url, init)
  }

  // Configure Hospital A gateway; leave Hospital B disabled
  await api('/payment-gateway/settings', {
    method: 'PUT',
    token: tokenA,
    body: { mode: 'test', merchantAccountId: 'acc_same_merchant_A', keyId: 'rzp_test_A_v1', keySecret: 'secret_A_v1', webhookSecret: 'wh_A_v1' },
  })
  await api('/payment-gateway/enable', { method: 'POST', token: tokenA, body: {} })

  await t.test('1. Portal status & Pay Now gating across enabled Hosp A vs disabled Hosp B', async () => {
    const stA = await api(`/payment-gateway/portal/${hospA.publicSlug}/status`, { bearer: portalTokenA })
    assert.equal(stA.status, 200)
    assert.equal(stA.data.data.enabled, true)

    const stB = await api(`/payment-gateway/portal/${hospB.publicSlug}/status`, { bearer: portalTokenB })
    assert.equal(stB.status, 200)
    assert.equal(stB.data.data.enabled, false)

    // Hosp B portal order must be rejected (no global fallback)
    const ordB = await api(`/accounts/portal/${hospB.publicSlug}/orders`, {
      method: 'POST',
      bearer: portalTokenB,
      body: { serviceType: 'appointment', serviceReference: String(apptA._id) },
    })
    assert.ok([400, 503].includes(ordB.status))
  })

  let apptOrderId = ''
  let apptPayId = ''

  await t.test('2. Patient Portal checkout + tamper rejection + receipt PDF across appointment & lab booking', async () => {
    const ord = await api(`/accounts/portal/${hospA.publicSlug}/orders`, {
      method: 'POST',
      bearer: portalTokenA,
      body: { serviceType: 'appointment', serviceReference: String(apptA._id) },
    })
    assert.equal(ord.status, 201)
    assert.equal(ord.data.data.amount, 70000)
    apptOrderId = ord.data.data.orderId
    apptPayId = ord.data.data.paymentId

    const gwPayId = `pay_${crypto.randomBytes(6).toString('hex')}`
    paymentStore.set(gwPayId, { id: gwPayId, order_id: apptOrderId, amount: 70000, currency: 'INR', status: 'captured', method: 'upi', fee: 140, tax: 25 })

    // Invalid signature rejected
    const badVerify = await api(`/accounts/portal/${hospA.publicSlug}/verify`, {
      method: 'POST',
      bearer: portalTokenA,
      body: { razorpay_order_id: apptOrderId, razorpay_payment_id: gwPayId, razorpay_signature: '0'.repeat(64) },
    })
    assert.equal(badVerify.status, 400)

    // Valid signature captures + creates 1 invoice
    const sig = crypto.createHmac('sha256', 'secret_A_v1').update(`${apptOrderId}|${gwPayId}`).digest('hex')
    const okVerify = await api(`/accounts/portal/${hospA.publicSlug}/verify`, {
      method: 'POST',
      bearer: portalTokenA,
      body: { razorpay_order_id: apptOrderId, razorpay_payment_id: gwPayId, razorpay_signature: sig },
    })
    assert.equal(okVerify.status, 200)
    assert.equal(okVerify.data.data.status, 'captured')

    const hist = await api(`/accounts/portal/${hospA.publicSlug}/history`, { bearer: portalTokenA })
    assert.equal(hist.status, 200)
    const invId = hist.data.data.payments[0]?.invoice?._id
    assert.ok(invId)

    // Lab test booking online order
    const tbOrd = await api(`/accounts/portal/${hospA.publicSlug}/orders`, {
      method: 'POST',
      bearer: portalTokenA,
      body: { serviceType: 'test_booking', serviceReference: String(bookingA._id) },
    })
    assert.equal(tbOrd.status, 201)
    assert.equal(tbOrd.data.data.amount, 35000)
  })

  await t.test('3. Pending payment recovery via manual reconciliation & per-hospital gateway reconciliation', async () => {
    // Create online order for Patient Bill, simulate Razorpay capture WITHOUT frontend callback (pending recovery)
    const billOrd = await api(`/accounts/portal/${hospA.publicSlug}/orders`, {
      method: 'POST',
      bearer: portalTokenA,
      body: { serviceType: 'patient_bill', serviceReference: String(billA._id) },
    })
    assert.equal(billOrd.status, 201)
    const gwBillPayId = `pay_rec_${crypto.randomBytes(6).toString('hex')}`
    paymentStore.set(gwBillPayId, { id: gwBillPayId, order_id: billOrd.data.data.orderId, amount: 120000, currency: 'INR', status: 'captured', method: 'card', fee: 240, tax: 43 })

    // Cross-tenant manual reconciliation by Hospital B admin must fail (404)
    const crossSync = await api(`/accounts/reconciliation/payments/${billOrd.data.data.paymentId}/sync`, {
      method: 'POST',
      token: tokenB,
      body: {},
    })
    assert.equal(crossSync.status, 404)

    // Authorized Hospital A admin reconciles pending payment -> captures & settles PatientBill
    const syncRes = await api(`/accounts/reconciliation/payments/${billOrd.data.data.paymentId}/sync`, {
      method: 'POST',
      token: tokenA,
      body: {},
    })
    assert.equal(syncRes.status, 200)
    assert.equal(syncRes.data.data.outcome, 'captured')

    const updatedBill = await PatientBill.findById(billA._id).lean()
    assert.equal(updatedBill.paymentStatus, 'paid')
    assert.equal(updatedBill.balancePaise, 0)

    // Per-hospital gateway-backed reconciliation
    const gwRecon = await api('/accounts/reconciliation?gateway=true', { token: tokenA })
    assert.equal(gwRecon.status, 200)
    assert.equal(gwRecon.data.data.status, 'reconciled')
  })

  await t.test('4. Same-merchant credential rotation keeps historical refunds & reconciliation working with active v2 key', async () => {
    // Rotate Hospital A credentials to v2 (and simulate v1 key being revoked on Razorpay!)
    activeSecret = 'secret_A_v2'
    const rot = await api('/payment-gateway/rotate', {
      method: 'POST',
      token: tokenA,
      body: { mode: 'test', keyId: 'rzp_test_A_v2', keySecret: 'secret_A_v2', webhookSecret: 'wh_A_v2' },
    })
    assert.equal(rot.status, 200)
    assert.equal(rot.data.data.gateway.activeKeyVersion, 2)

    // Refund the v1 appointment payment using the active v2 same-merchant credentials!
    const payDoc = await Payment.findOne({ paymentId: apptPayId }).lean()
    const rfdReq = await api('/accounts/refunds', {
      method: 'POST',
      token: tokenA,
      body: { paymentId: payDoc._id, amountPaise: 20000, reason: 'Partial consultation refund after rotation' },
    })
    assert.equal(rfdReq.status, 201)

    const rfdApprove = await api(`/accounts/refunds/${rfdReq.data.data.refund._id}/approve`, {
      method: 'POST',
      token: tokenA,
      body: {},
    })
    assert.equal(rfdApprove.status, 200)
    assert.equal(rfdApprove.data.data.refund.status, 'processed')
  })

  await t.test('5. Dashboard summary metrics & safe CSV export (no secrets)', async () => {
    const sum = await api('/accounts/summary', { token: tokenA })
    assert.equal(sum.status, 200)
    assert.equal(sum.data.data.onlineCollections, 1900)
    assert.equal(sum.data.data.successfulTransactions, 2)
    assert.equal(sum.data.data.verifiedSettledAmount, 0)
    assert.equal(sum.data.data.totalRefunds, 200)

    const csv = await api('/accounts/transactions/export.csv', { token: tokenA })
    assert.equal(csv.status, 200)
    assert.ok(String(csv.data).includes('"Payment ID","Date (UTC)","Service Type"'))
    assert.ok(String(csv.data).includes(apptPayId))
    assert.equal(String(csv.data).includes('secret_A_v2'), false)
    assert.equal(String(csv.data).includes('wh_A_v2'), false)
  })

  await t.test('6. APP_ENV=staging blocks live mode even if NODE_ENV=production & RAZORPAY_LIVE_ALLOWED=true, and gateway indexes exist', async () => {
    const gm = require('../src/services/paymentGateways/gatewayManager')
    const paySvc = require('../src/services/payments')
    const saved = {
      NODE_ENV: process.env.NODE_ENV,
      APP_ENV: process.env.APP_ENV,
      HMS_DEPLOY_ENV: process.env.HMS_DEPLOY_ENV,
      RAZORPAY_LIVE_ALLOWED: process.env.RAZORPAY_LIVE_ALLOWED,
      RAZORPAY_LIVE_ENABLED: process.env.RAZORPAY_LIVE_ENABLED,
    }
    try {
      process.env.NODE_ENV = 'production'
      process.env.APP_ENV = 'staging'
      process.env.HMS_DEPLOY_ENV = 'production'
      process.env.RAZORPAY_LIVE_ALLOWED = 'true'
      process.env.RAZORPAY_LIVE_ENABLED = 'true'
      assert.equal(gm.isLiveEnvironmentAllowed(), false)
      assert.equal(paySvc.isLiveEnvironmentAllowed(), false)
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }

    await HospitalPaymentGateway.syncIndexes()
    const indexes = await HospitalPaymentGateway.collection.indexes()
    const names = new Set(indexes.map((i) => i.name))
    assert.ok(names.has('hospital_provider_unique'))
    assert.ok(names.has('gateway_webhook_id_unique'))
    assert.ok(names.has('gateway_status_idx'))
  })

  await t.test('7. Phase 59D: idempotent refund approval, suspended gateway preserves no-failed state, retry & receipt/ledger', async () => {
    // 1. Idempotent duplicate refund approval returns 200 (not 409)
    const payDoc = await Payment.findOne({ paymentId: apptPayId }).lean()
    const rfd2 = await api('/accounts/refunds', {
      method: 'POST',
      token: tokenA,
      body: { paymentId: payDoc._id, amountPaise: 10000, reason: 'Idempotent approval test' },
    })
    assert.equal(rfd2.status, 201)
    const rfdId = rfd2.data.data.refund._id
    const [app1, app2] = await Promise.all([
      api(`/accounts/refunds/${rfdId}/approve`, { method: 'POST', token: tokenA, body: {} }),
      api(`/accounts/refunds/${rfdId}/approve`, { method: 'POST', token: tokenA, body: {} }),
    ])
    assert.equal(app1.status, 200)
    assert.equal(app2.status, 200)
    const app3 = await api(`/accounts/refunds/${rfdId}/approve`, { method: 'POST', token: tokenA, body: {} })
    assert.equal(app3.status, 200)
    assert.equal(app3.data.alreadyHandled, true)

    // Ledger entries for capture + refunds
    const ledEntries = await LedgerEntry.find({ hospital: hospA._id }).lean()
    assert.ok(ledEntries.some((l) => l.entryType === 'payment_received'))
    assert.ok(ledEntries.some((l) => l.entryType === 'refund_issued'))

    // Receipt PDF download
    const inv = await Invoice.findOne({ payment: payDoc._id }).lean()
    const pdfRes = await fetch(`${baseUrl}/accounts/portal/${hospA.publicSlug}/invoices/${inv._id}.pdf`, {
      headers: { Authorization: `Bearer ${portalTokenA}` },
    })
    assert.equal(pdfRes.status, 200)
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf')

    // 2. Super Admin suspends Hospital A -> portal status disabled, order rejected 403 WITHOUT creating failed Payment
    const superAdmin = await User.create({
      name: 'Super Admin 59D',
      email: `sup-59d-${suffix}@test.local`,
      password: pwdHash,
      role: 'super_admin',
      isActive: true,
    })
    created.users.push(superAdmin._id)
    const superTok = signStaffToken(superAdmin._id)

    const suspRes = await api(`/payment-gateway/super-admin/${hospA._id}/suspend`, {
      method: 'POST',
      token: superTok,
      body: { reason: 'Temporary review' },
    })
    assert.equal(suspRes.status, 200)

    const stSusp = await api(`/payment-gateway/portal/${hospA.publicSlug}/status`, { bearer: portalTokenA })
    assert.equal(stSusp.status, 200)
    assert.equal(stSusp.data.data.enabled, false)
    assert.equal(stSusp.data.data.suspendedBySuperAdmin, true)

    const failedBefore = await Payment.countDocuments({ hospital: hospA._id, status: 'failed' })
    const blockedOrd = await api(`/accounts/portal/${hospA.publicSlug}/orders`, {
      method: 'POST',
      bearer: portalTokenA,
      body: { serviceType: 'test_booking', serviceReference: String(bookingA._id) },
    })
    assert.equal(blockedOrd.status, 403)
    const failedAfter = await Payment.countDocuments({ hospital: hospA._id, status: 'failed' })
    assert.equal(failedAfter, failedBefore)

    // Unsuspend & verify checkout retry works
    await api(`/payment-gateway/super-admin/${hospA._id}/unsuspend`, { method: 'POST', token: superTok, body: {} })
    const retryOrd = await api(`/accounts/portal/${hospA.publicSlug}/orders`, {
      method: 'POST',
      bearer: portalTokenA,
      body: { serviceType: 'test_booking', serviceReference: String(bookingA._id) },
    })
    assert.equal(retryOrd.status, 201)
  })
})
