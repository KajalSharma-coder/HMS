const assert = require('node:assert/strict')
const { describe, it, before, after } = require('node:test')
const mongoose = require('mongoose')
const express = require('express')
const cookieParser = require('cookie-parser')
const jwt = require('jsonwebtoken')
const http = require('node:http')

const saasPublicRouter = require('../src/routes/saasPublic')
const saasBillingRouter = require('../src/routes/saasBilling')
const { protect } = require('../src/middleware/auth')
const { EnterpriseInquiry } = require('../src/models/SaasCommercial')
const User = require('../src/models/User')
require('../src/models/CustomRole')
const {
  resolveSalesRecipient,
  buildSalesEnquiryHtml,
  buildCustomerAckEmail,
  deliverSalesEnquiryEmails,
} = require('../src/services/salesEnquiryEmail')

function signTestToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role }, process.env.JWT_SECRET, {
    issuer: 'careflow-hms',
    algorithm: 'HS256',
    expiresIn: '1h',
  })
}

const TEST_URI =
  (process.env.HMS_TEST_MONGODB_URI || '').trim() ||
  process.env.MONGODB_URI ||
  'mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7'

function createTestApp() {
  const app = express()
  app.use(express.json())
  app.use(cookieParser())
  app.use('/api/v1/public/saas', saasPublicRouter)
  app.use('/api/v1/saas', protect, saasBillingRouter)
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ success: false, message: err.message })
  })
  return app
}

async function request(server, method, path, body = null, token = null) {
  const addr = server.address()
  const url = `http://127.0.0.1:${addr.port}${path}`
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Cookie = `hms_token=${token}`
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

describe('Phase 57 — Automated Sales Enquiry Email Delivery', () => {
  let server
  let superAdminToken
  let hospitalAdminToken
  const createdEmails = []

  before(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(TEST_URI)
    }
    const app = createTestApp()
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

    const suffix = Date.now()
    const superAdmin = await User.create({
      name: 'Phase57 SuperAdmin',
      email: `p57.super.${suffix}@careflow-test.example`,
      password: 'TestPassword!123',
      role: 'super_admin',
      isActive: true,
    })
    superAdminToken = signTestToken(superAdmin)

    const hospitalAdmin = await User.create({
      name: 'Phase57 HospAdmin',
      email: `p57.hosp.${suffix}@careflow-test.example`,
      password: 'TestPassword!123',
      role: 'hospital_admin',
      isActive: true,
    })
    hospitalAdminToken = signTestToken(hospitalAdmin)
  })

  after(async () => {
    if (createdEmails.length) {
      await EnterpriseInquiry.deleteMany({ email: { $in: createdEmails } })
    }
    await User.deleteMany({ email: { $regex: /^p57\.(super|hosp)\./ } })
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  it('persists all 6 public enquiry contexts and records emailDelivery state', async () => {
    const suffix = Date.now()
    const contexts = [
      { selectedPlan: 'Basic', preferredBillingCycle: 'monthly', preferredLicensingModel: 'monthly_subscription', sourceSection: 'pricing_basic' },
      { selectedPlan: 'Pro', preferredBillingCycle: 'quarterly', preferredLicensingModel: 'monthly_subscription', sourceSection: 'pricing_pro' },
      { selectedPlan: 'Premium', preferredBillingCycle: 'yearly', preferredLicensingModel: 'yearly_subscription', sourceSection: 'pricing_premium' },
      { selectedPlan: 'Lifetime Software License', preferredBillingCycle: 'one_time', preferredLicensingModel: 'lifetime_perpetual', sourceSection: 'pricing_lifetime' },
      { selectedPlan: 'Custom Enterprise', preferredBillingCycle: 'custom', preferredLicensingModel: 'custom_enterprise', sourceSection: 'enterprise_banner' },
      { selectedPlan: 'General Enquiry', preferredBillingCycle: 'custom', preferredLicensingModel: 'custom_enterprise', sourceSection: 'homepage_contact_sales' },
    ]

    for (let i = 0; i < contexts.length; i += 1) {
      const ctx = contexts[i]
      const email = `p57.ctx${i}.${suffix}@careflow-test.example`
      createdEmails.push(email)

      const res = await request(server, 'POST', '/api/v1/public/saas/inquiries', {
        hospitalName: `Careflow Test Hospital ${i}`,
        contactName: `Dr. Tester ${i}`,
        email,
        phone: `+91 987654321${i}`,
        city: 'Jaipur',
        ...ctx,
        requirements: `Enquiry from ${ctx.sourceSection}`,
        language: i % 2 === 0 ? 'en' : 'hi',
      })

      assert.equal(res.status, 201)
      assert.equal(res.data.success, true)
      assert.match(res.data.data.inquiryNumber, /^INQ-/)
      assert.equal(res.data.data.selectedPlan, ctx.selectedPlan)
      assert.equal(res.data.data.preferredBillingCycle, ctx.preferredBillingCycle)
      assert.ok(['sent', 'failed', 'pending'].includes(res.data.data.emailDelivery.salesStatus))

      const saved = await EnterpriseInquiry.findOne({ email }).lean()
      assert.ok(saved)
      assert.equal(saved.sourceSection, ctx.sourceSection)
      assert.equal(saved.selectedPlan, ctx.selectedPlan)
      assert.ok(saved.emailDelivery.salesAttempts >= 1)
      assert.ok(saved.emailDelivery.ackAttempts >= 1)
    }
  })

  it('rejects honeypot spam, invalid input, and 5-minute duplicate submissions', async () => {
    const suffix = Date.now()
    const spamRes = await request(server, 'POST', '/api/v1/public/saas/inquiries', {
      hospitalName: 'Spam Hospital',
      contactName: 'Bot',
      email: `p57.spam.${suffix}@careflow-test.example`,
      phone: '9876543210',
      website: 'https://spam.example',
    })
    assert.equal(spamRes.status, 400)

    const badEmailRes = await request(server, 'POST', '/api/v1/public/saas/inquiries', {
      hospitalName: 'Bad Email Hospital',
      contactName: 'Tester',
      email: 'not-an-email',
      phone: '9876543210',
    })
    assert.equal(badEmailRes.status, 400)

    const dupEmail = `p57.dup.${suffix}@careflow-test.example`
    createdEmails.push(dupEmail)
    const firstRes = await request(server, 'POST', '/api/v1/public/saas/inquiries', {
      hospitalName: 'Duplicate Check Hospital',
      contactName: 'Dr. Duplicate',
      email: dupEmail,
      phone: '9876543210',
      selectedPlan: 'Pro',
    })
    assert.equal(firstRes.status, 201)

    const dupRes = await request(server, 'POST', '/api/v1/public/saas/inquiries', {
      hospitalName: 'Duplicate Check Hospital',
      contactName: 'Dr. Duplicate',
      email: dupEmail,
      phone: '9876543210',
      selectedPlan: 'Pro',
    })
    assert.equal(dupRes.status, 409)
  })

  it('sends branded sales HTML with Reply-To and bilingual customer acknowledgement', async () => {
    const suffix = Date.now()
    const email = `p57.email.${suffix}@careflow-test.example`
    createdEmails.push(email)

    const inquiry = await EnterpriseInquiry.create({
      inquiryNumber: `INQ-P57-${suffix}`,
      hospitalName: 'Sunrise <script>alert(1)</script> Hospital',
      contactName: 'Ananya Sharma',
      email,
      phone: '+91 9119115813',
      city: 'Jaipur',
      selectedPlan: 'Lifetime Software License',
      preferredBillingCycle: 'one_time',
      preferredLicensingModel: 'lifetime_perpetual',
      requirements: 'Need 30 beds & pharmacy module',
      language: 'hi',
    })

    const sentPayloads = []
    const mockSend = async (payload) => {
      sentPayloads.push(payload)
      return { accepted: true, provider: 'resend', messageId: `re_mock_${sentPayloads.length}` }
    }

    const updated = await deliverSalesEnquiryEmails(inquiry, { sendEmailFn: mockSend })

    assert.equal(sentPayloads.length, 2)
    const salesMail = sentPayloads[0]
    const ackMail = sentPayloads[1]

    assert.equal(salesMail.to, resolveSalesRecipient())
    assert.equal(salesMail.replyTo, email)
    assert.equal(
      salesMail.subject,
      `New Careflow HMS Sales Enquiry | Lifetime Software License | Sunrise <script>alert(1)</script> Hospital`,
    )
    assert.ok(salesMail.html.includes('INQ-P57-'))
    assert.ok(salesMail.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
    assert.ok(!salesMail.html.includes('<script>alert(1)</script>'))
    assert.ok(salesMail.html.includes('IST'))

    assert.equal(ackMail.to, email)
    assert.equal(ackMail.replyTo, resolveSalesRecipient())
    assert.ok(ackMail.html.includes('INQ-P57-'))
    assert.ok(ackMail.subject.includes('Careflow HMS'))

    assert.equal(updated.emailDelivery.salesStatus, 'sent')
    assert.equal(updated.emailDelivery.ackStatus, 'sent')
    assert.equal(updated.emailDelivery.salesMessageId, 're_mock_1')
    assert.equal(updated.emailDelivery.ackMessageId, 're_mock_2')

    const htmlPreview = buildSalesEnquiryHtml(inquiry)
    assert.ok(htmlPreview.includes('Jaipur'))
    const ackEn = buildCustomerAckEmail({ ...inquiry.toObject(), language: 'en' })
    assert.ok(ackEn.subject.includes('We received your Careflow HMS enquiry'))
  })

  it('records failed delivery without dropping enquiry and enforces Super Admin on retry endpoint', async () => {
    const suffix = Date.now()
    const email = `p57.fail.${suffix}@careflow-test.example`
    createdEmails.push(email)

    const inquiry = await EnterpriseInquiry.create({
      inquiryNumber: `INQ-FAIL-${suffix}`,
      hospitalName: 'Retry Test Hospital',
      contactName: 'Rahul Verma',
      email,
      phone: '9876500001',
      selectedPlan: 'Basic',
      preferredBillingCycle: 'monthly',
      preferredLicensingModel: 'monthly_subscription',
    })

    const failed = await deliverSalesEnquiryEmails(inquiry, {
      sendEmailFn: async () => {
        throw new Error('Simulated Resend timeout')
      },
    })
    assert.equal(failed.emailDelivery.salesStatus, 'failed')
    assert.match(failed.emailDelivery.salesError, /Simulated Resend timeout/)

    const forbidden = await request(
      server,
      'POST',
      `/api/v1/saas/inquiries/${inquiry._id}/retry-email`,
      {},
      hospitalAdminToken,
    )
    assert.equal(forbidden.status, 403)

    const retryRes = await request(
      server,
      'POST',
      `/api/v1/saas/inquiries/${inquiry._id}/retry-email`,
      {},
      superAdminToken,
    )
    assert.equal(retryRes.status, 200)
    assert.equal(retryRes.data.success, true)
    assert.ok(retryRes.data.data.inquiry.emailDelivery.salesAttempts >= 2)
  })
})
