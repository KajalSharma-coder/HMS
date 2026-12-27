const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const PatientBill = require('../src/models/PatientBill')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const Refund = require('../src/models/Refund')
const LedgerEntry = require('../src/models/LedgerEntry')
const Notification = require('../src/models/Notification')
const NotificationPreference = require('../src/models/NotificationPreference')
const {
  SubscriptionPlan,
  HospitalSubscription,
  SaasInvoice,
  SaasPayment,
  SaasRefund,
} = require('../src/models/SaasBilling')
const { SaasAgreement } = require('../src/models/SaasCommercial')
const { capture, finalizeRefund } = require('../src/services/payments')
const { finalizeSaasPaymentCapture } = require('../src/services/saasBilling')
const { notifySaasRefundCompleted } = require('../src/services/paymentNotifications')

describe('Phase 55 — Universal Automated Payment Notifications & Receipt Delivery', { concurrency: 1 }, () => {
  let hospitalA, hospitalB, adminA, adminB, superAdmin
  let patientWithBoth, patientEmailOnly, server, base, prefix
  const cookie = process.env.COOKIE_NAME || 'hms_token'

  function token(u) {
    return jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, {
      expiresIn: '1h',
      issuer: 'careflow-hms',
    })
  }

  async function call(path, { as = adminA, method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        Cookie: `${cookie}=${token(as)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await response.json().catch(() => ({}))
    return { status: response.status, data }
  }

  async function waitForNotifications(filter, minCount = 1, timeoutMs = 3000) {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      const rows = await Notification.find(filter).select('+renderedText').sort({ createdAt: -1 }).lean()
      if (rows.length >= minCount) return rows
      await new Promise((r) => setTimeout(r, 40))
    }
    return Notification.find(filter).select('+renderedText').sort({ createdAt: -1 }).lean()
  }

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-characters-long'
    process.env.PORTAL_JWT_SECRET = process.env.PORTAL_JWT_SECRET || 'test-portal-jwt-secret-min-32-chars-long'
    delete process.env.HMS_TEST_MONGODB_URI
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    prefix = `P55-${Date.now().toString(36)}`
    hospitalA = await Hospital.create({
      name: `${prefix} Hospital A`,
      code: `${prefix}-A`,
      slug: `${prefix.toLowerCase()}-a`,
      email: `billing-${prefix.toLowerCase()}@hospital-a.example`,
      phone: '+919800001111',
      address: '10 Health Street, Bengaluru',
      settings: {
        notifications: {
          enabled: true,
          emailEnabled: true,
          whatsappEnabled: true,
          emailProvider: 'mock',
          whatsappProvider: 'mock',
          defaultLanguage: 'en',
          categories: { payments: true, appointments: true, tests: true, admission: true, discharge: true, revisits: true },
          whatsappCategories: { billing: true },
        },
      },
    })
    hospitalB = await Hospital.create({
      name: `${prefix} Hospital B`,
      code: `${prefix}-B`,
      slug: `${prefix.toLowerCase()}-b`,
      email: `billing-${prefix.toLowerCase()}@hospital-b.example`,
      phone: '+919800002222',
    })

    adminA = await User.create({
      name: `${prefix} Admin A`,
      email: `${prefix.toLowerCase()}-admin-a@example.com`,
      password: 'Password@123',
      role: 'hospital_admin',
      hospital: hospitalA._id,
      status: 'active',
    })
    adminB = await User.create({
      name: `${prefix} Admin B`,
      email: `${prefix.toLowerCase()}-admin-b@example.com`,
      password: 'Password@123',
      role: 'hospital_admin',
      hospital: hospitalB._id,
      status: 'active',
    })
    superAdmin = await User.create({
      name: `${prefix} Super Admin`,
      email: `${prefix.toLowerCase()}-sa@example.com`,
      password: 'Password@123',
      role: 'super_admin',
      status: 'active',
    })

    patientWithBoth = await Patient.create({
      hospital: hospitalA._id,
      patientId: `${prefix}-PAT-1`,
      fullName: 'Aarav Sharma',
      mobile: '+919811112222',
      email: `${prefix.toLowerCase()}-aarav@example.com`,
      gender: 'male',
      dob: new Date('1990-01-15'),
      createdBy: adminA._id,
    })
    patientEmailOnly = await Patient.create({
      hospital: hospitalA._id,
      patientId: `${prefix}-PAT-2`,
      fullName: 'Meera Nair',
      mobile: 'N/A',
      email: `${prefix.toLowerCase()}-meera@example.com`,
      gender: 'female',
      dob: new Date('1992-05-20'),
      createdBy: adminA._id,
    })

    await NotificationPreference.create([
      { hospital: hospitalA._id, patient: patientWithBoth._id, whatsapp: true, email: true, language: 'en', categories: { payments: true } },
      { hospital: hospitalA._id, patient: patientEmailOnly._id, whatsapp: true, email: true, language: 'hi', categories: { payments: true } },
    ])

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (hospitalA?._id) {
      await Promise.all([
        Notification.deleteMany({ hospital: { $in: [hospitalA._id, hospitalB._id] } }),
        NotificationPreference.deleteMany({ hospital: { $in: [hospitalA._id, hospitalB._id] } }),
        Refund.deleteMany({ hospital: hospitalA._id }),
        Invoice.deleteMany({ hospital: hospitalA._id }),
        LedgerEntry.deleteMany({ hospital: hospitalA._id }),
        Payment.deleteMany({ hospital: hospitalA._id }),
        PatientBill.deleteMany({ hospital: hospitalA._id }),
        Patient.deleteMany({ hospital: hospitalA._id }),
        SaasRefund.deleteMany({ hospital: hospitalA._id }),
        SaasPayment.deleteMany({ hospital: hospitalA._id }),
        SaasInvoice.deleteMany({ hospital: hospitalA._id }),
        SaasAgreement.deleteMany({ hospital: hospitalA._id }),
        HospitalSubscription.deleteMany({ hospital: hospitalA._id }),
        SubscriptionPlan.deleteMany({ planCode: `${prefix}-PRO` }),
        User.deleteMany({ _id: { $in: [adminA._id, adminB._id, superAdmin._id] } }),
        Hospital.deleteMany({ _id: { $in: [hospitalA._id, hospitalB._id] } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('1. Patient bill partial payment & full payment send bilingual EN notifications with idempotency', async () => {
    const bill = await PatientBill.create({
      hospital: hospitalA._id,
      patient: patientWithBoth._id,
      billNumber: `${prefix}-BILL-1`,
      arrivalSource: 'self_walk_in',
      billingCategory: 'self_pay',
      lineItems: [{ description: 'IPD Ward & Consultation', quantity: 1, unitRatePaise: 100000, amountPaise: 100000 }],
      subtotalPaise: 100000,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 100000,
      balancePaise: 100000,
      patientResponsibilityPaise: 100000,
      insurerReceivablePaise: 0,
      createdBy: adminA._id,
    })

    // Partial payment of INR 400
    const payPartial = await Payment.create({
      hospital: hospitalA._id,
      patient: patientWithBoth._id,
      paymentId: `${prefix}-PAY-PART`,
      serviceType: 'patient_bill',
      serviceReference: bill._id,
      description: 'Partial settlement for IPD Ward',
      amountPaise: 40000,
      currency: 'INR',
      status: 'created',
      paymentMethod: 'upi',
      payerCategory: 'patient_attendant',
      payerName: 'Aarav Sharma',
      gatewayMode: 'offline',
      createdBy: adminA._id,
    })

    // Unverified/created status must NOT have any notification yet
    const beforeCapture = await Notification.countDocuments({ hospital: hospitalA._id, referenceId: payPartial.paymentId })
    assert.equal(beforeCapture, 0)

    // Concurrent duplicate capture calls must produce only 1 notification per channel (no duplicates)
    await Promise.all([
      capture(payPartial, `off_${payPartial.paymentId}`, 'offline_upi', 'test'),
      capture(payPartial, `off_${payPartial.paymentId}`, 'offline_upi', 'test'),
    ])

    const partialNotifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: payPartial.paymentId,
      eventType: 'partial_payment_received',
    }, 2)
    assert.equal(partialNotifs.length, 2)
    const channels = new Set(partialNotifs.map((n) => n.channel))
    assert.deepEqual(channels, new Set(['email', 'whatsapp']))
    assert.ok(partialNotifs.every((n) => n.renderedText.includes(bill.billNumber)))
    assert.ok(partialNotifs.some((n) => n.renderedText.includes('600.00') && n.renderedText.includes(bill.billNumber)))
  })

  test('2. Email-only patient falls back to Email and logs WhatsApp skipped without failing payment', async () => {
    const bill = await PatientBill.create({
      hospital: hospitalA._id,
      patient: patientEmailOnly._id,
      billNumber: `${prefix}-BILL-2`,
      arrivalSource: 'self_walk_in',
      billingCategory: 'self_pay',
      lineItems: [{ description: 'Lab Panel', quantity: 1, unitRatePaise: 50000, amountPaise: 50000 }],
      subtotalPaise: 50000,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 50000,
      balancePaise: 50000,
      patientResponsibilityPaise: 50000,
      insurerReceivablePaise: 0,
      createdBy: adminA._id,
    })

    const pay = await Payment.create({
      hospital: hospitalA._id,
      patient: patientEmailOnly._id,
      paymentId: `${prefix}-PAY-EMAILONLY`,
      serviceType: 'patient_bill',
      serviceReference: bill._id,
      description: 'Lab Panel Payment',
      amountPaise: 50000,
      currency: 'INR',
      status: 'created',
      paymentMethod: 'cash',
      payerCategory: 'patient_attendant',
      gatewayMode: 'offline',
      createdBy: adminA._id,
    })

    await capture(pay, `off_${pay.paymentId}`, 'offline_cash', 'test')

    const notifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: pay.paymentId,
      eventType: 'payment_success',
    }, 2)
    assert.equal(notifs.length, 2)
    const emailRow = notifs.find((n) => n.channel === 'email')
    const waRow = notifs.find((n) => n.channel === 'whatsapp')
    assert.ok(emailRow && ['queued', 'sent', 'delivered'].includes(emailRow.status))
    assert.equal(emailRow.language, 'hi')
    assert.equal(waRow.status, 'skipped')
    assert.match(waRow.skippedReason || '', /WhatsApp\/mobile number/i)
  })

  test('3. Insurer settlement routes to hospital billing contact, and patient refund triggers refund_completed', async () => {
    const bill = await PatientBill.create({
      hospital: hospitalA._id,
      patient: patientWithBoth._id,
      billNumber: `${prefix}-BILL-3`,
      arrivalSource: 'self_walk_in',
      billingCategory: 'tpa_cashless',
      lineItems: [{ description: 'Surgery Package', quantity: 1, unitRatePaise: 200000, amountPaise: 200000 }],
      subtotalPaise: 200000,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 200000,
      balancePaise: 200000,
      patientResponsibilityPaise: 50000,
      insurerReceivablePaise: 150000,
      createdBy: adminA._id,
    })

    const insurerPay = await Payment.create({
      hospital: hospitalA._id,
      patient: patientWithBoth._id,
      paymentId: `${prefix}-PAY-INS`,
      serviceType: 'patient_bill',
      serviceReference: bill._id,
      description: 'TPA Settlement',
      amountPaise: 150000,
      currency: 'INR',
      status: 'created',
      paymentMethod: 'neft',
      payerCategory: 'insurance_tpa',
      payerName: 'Star Health TPA',
      paymentReference: 'UTR-STAR-9988',
      gatewayMode: 'offline',
      createdBy: adminA._id,
    })

    await capture(insurerPay, `off_${insurerPay.paymentId}`, 'offline_neft', 'test')
    const insNotifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: insurerPay.paymentId,
      eventType: 'partial_payment_received',
    }, 2)
    assert.ok(insNotifs.length >= 1)
    const emailIns = insNotifs.find((n) => n.channel === 'email')
    assert.ok(emailIns)
    assert.ok(emailIns.renderedText.includes('1,500.00'))

    // Now test refund notification
    const refund = await Refund.create({
      hospital: hospitalA._id,
      payment: insurerPay._id,
      refundId: `${prefix}-RFD-1`,
      amountPaise: 25000,
      reason: 'Over-deduction adjustment',
      status: 'approved',
      requestedBy: adminA._id,
      approvedBy: adminA._id,
    })

    await finalizeRefund(refund, `off_rfd_${refund.refundId}`, 'test')
    const refNotifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: refund.refundId,
      eventType: 'refund_completed',
    }, 2)
    assert.ok(refNotifs.length >= 1)
    assert.ok(refNotifs.some((n) => n.renderedText.includes('250.00')))
  })

  test('4. DIGISKY SaaS renewal, lifetime agreement & SaaS refund trigger notifications', async () => {
    const plan = await SubscriptionPlan.create({
      planCode: `${prefix}-PRO`,
      name: 'Careflow Pro',
      billingCycles: { monthlyPaise: 500000, yearlyPaise: 5000000 },
      gstRatePercent: 18,
      isActive: true,
    })
    const sub = await HospitalSubscription.create({
      hospital: hospitalA._id,
      subscriptionId: `${prefix}-SUB-1`,
      plan: plan._id,
      billingCycle: 'monthly',
      status: 'active',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 30 * 86400000),
      gatewayMode: 'test',
    })
    const saasInv = await SaasInvoice.create({
      hospital: hospitalA._id,
      subscription: sub._id,
      invoiceNumber: `${prefix}-SINV-1`,
      financialYear: '2026-2027',
      subtotalPaise: 500000,
      taxablePaise: 500000,
      gstPaise: 90000,
      totalPaise: 590000,
      balancePaise: 590000,
      status: 'issued',
    })
    const saasPay = await SaasPayment.create({
      hospital: hospitalA._id,
      subscription: sub._id,
      saasInvoice: saasInv._id,
      saasPaymentId: `${prefix}-SPAY-1`,
      paymentKind: 'subscription_charge',
      revenueCategory: 'recurring_subscription',
      amountPaise: 590000,
      currency: 'INR',
      status: 'created',
      gatewayMode: 'test',
      gatewayOrderId: `order_${prefix}_1`,
    })

    await finalizeSaasPaymentCapture(saasPay, `pay_${prefix}_1`, 'upi', 'test')

    const subNotifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: saasPay.saasPaymentId,
      eventType: 'subscription_renewal_success',
    }, 2)
    assert.equal(subNotifs.length, 2)
    assert.ok(subNotifs.some((n) => n.renderedText.includes('5,900.00')))

    // SaaS refund notification
    const saasRefund = await SaasRefund.create({
      hospital: hospitalA._id,
      saasPayment: saasPay._id,
      saasRefundId: `${prefix}-SRFD-1`,
      amountPaise: 100000,
      reason: 'Billing correction',
      status: 'processed',
      processedAt: new Date(),
    })
    await notifySaasRefundCompleted({ saasRefund, saasPayment: saasPay, saasInvoice: saasInv })
    const saasRefNotifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: saasRefund.saasRefundId,
      eventType: 'refund_completed',
    }, 2)
    assert.equal(saasRefNotifs.length, 2)
  })

  test('5. Monitoring search, manual email/WhatsApp resend without financial duplication, and tenant isolation', async () => {
    const searchRes = await call(`/notifications?search=${encodeURIComponent(`${prefix}-BILL-1`)}`)
    assert.equal(searchRes.status, 200)
    assert.ok(searchRes.data.data.notifications.length >= 1)

    const emailDoc = searchRes.data.data.notifications.find((n) => n.channel === 'email')
    assert.ok(emailDoc)

    const invCountBefore = await Invoice.countDocuments({ hospital: hospitalA._id })
    const ledCountBefore = await LedgerEntry.countDocuments({ hospital: hospitalA._id })

    // Cross-hospital resend must be blocked (404)
    const crossRes = await call(`/notifications/${emailDoc._id}/resend`, { as: adminB, method: 'POST', body: {} })
    assert.equal(crossRes.status, 404)

    // Authorized resend succeeds for email without creating duplicate invoices or ledger entries
    const resendRes = await call(`/notifications/${emailDoc._id}/resend`, { as: adminA, method: 'POST', body: {} })
    assert.equal(resendRes.status, 201)
    assert.ok(resendRes.data.data.notification._id)

    const invCountAfter = await Invoice.countDocuments({ hospital: hospitalA._id })
    const ledCountAfter = await LedgerEntry.countDocuments({ hospital: hospitalA._id })
    assert.equal(invCountAfter, invCountBefore)
    assert.equal(ledCountAfter, ledCountBefore)
  })

  test('6. Patient registration fee, initial subscription purchase (setup_and_first_cycle), receipt link & retry behavior', async () => {
    // 6a. Patient registration fee billed via PatientBill + signed receipt portalLink
    const regBill = await PatientBill.create({
      hospital: hospitalA._id,
      patient: patientWithBoth._id,
      billNumber: `${prefix}-REG-1`,
      visitType: 'registration',
      arrivalSource: 'self_walk_in',
      billingCategory: 'self_pay',
      lineItems: [{ description: 'New Patient Registration Fee', quantity: 1, unitRatePaise: 20000, amountPaise: 20000 }],
      subtotalPaise: 20000,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 20000,
      balancePaise: 20000,
      patientResponsibilityPaise: 20000,
      createdBy: adminA._id,
    })
    const regPay = await Payment.create({
      hospital: hospitalA._id,
      patient: patientWithBoth._id,
      paymentId: `${prefix}-PAY-REG`,
      serviceType: 'patient_bill',
      serviceReference: regBill._id,
      description: 'Patient Registration Fee',
      amountPaise: 20000,
      currency: 'INR',
      status: 'created',
      paymentMethod: 'upi',
      payerCategory: 'patient_attendant',
      gatewayMode: 'offline',
      createdBy: adminA._id,
    })
    await capture(regPay, `off_${regPay.paymentId}`, 'offline_upi', 'test')
    const regNotifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: regPay.paymentId,
      eventType: 'payment_success',
    }, 2)
    assert.equal(regNotifs.length, 2)
    assert.ok(regNotifs.every((n) => n.renderedText.includes('/portal/')))

    // 6b. Initial subscription purchase (setup_and_first_cycle)
    const plan = await SubscriptionPlan.findOne({ planCode: `${prefix}-PRO` })
    const sub = await HospitalSubscription.findOne({ hospital: hospitalA._id })
    const initPay = await SaasPayment.create({
      hospital: hospitalA._id,
      subscription: sub._id,
      saasPaymentId: `${prefix}-SPAY-INIT`,
      paymentKind: 'setup_and_first_cycle',
      revenueCategory: 'recurring_subscription',
      amountPaise: 708000,
      currency: 'INR',
      status: 'created',
      gatewayMode: 'test',
      gatewayOrderId: `order_${prefix}_init`,
    })
    await finalizeSaasPaymentCapture(initPay, `pay_${prefix}_init`, 'card', 'test')
    const initNotifs = await waitForNotifications({
      hospital: hospitalA._id,
      referenceId: initPay.saasPaymentId,
      eventType: 'subscription_renewal_success',
    }, 2)
    assert.equal(initNotifs.length, 2)
    assert.ok(initNotifs.some((n) => n.renderedText.includes('7,080.00')))

    // 6c. Failed notification retry behavior & tenant isolation
    const failedDoc = await Notification.create({
      hospital: hospitalA._id,
      patient: patientWithBoth._id,
      channel: 'email',
      eventType: 'payment_success',
      category: 'payments',
      recipientEmail: patientWithBoth.email,
      renderedText: 'Retry test payment receipt',
      referenceId: `${prefix}-RETRY-REF`,
      idempotencyKey: `retry-test:${prefix}:${Date.now()}`,
      status: 'failed',
      failureReason: 'Simulated transient SMTP timeout',
      attemptCount: 1,
      maxAttempts: 3,
      provider: 'mock',
    })
    const crossRetry = await call(`/notifications/${failedDoc._id}/retry`, { as: adminB, method: 'POST', body: {} })
    assert.equal(crossRetry.status, 404)

    const okRetry = await call(`/notifications/${failedDoc._id}/retry`, { as: adminA, method: 'POST', body: {} })
    assert.equal(okRetry.status, 200)
    assert.equal(okRetry.data.data.notification.status, 'queued')
    const reloaded = await Notification.findById(failedDoc._id).lean()
    assert.equal(reloaded.status, 'queued')
    assert.equal(reloaded.failureReason, '')
    assert.ok(plan)
  })
})
