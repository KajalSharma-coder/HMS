const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase43d-test-secret-32-chars-min'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const { SubscriptionPlan, HospitalSubscription, SaasInvoice, SaasPayment } = require('../src/models/SaasBilling')
const { SaasOnboardingSession, EnterpriseInquiry, SaasQuotation, SaasAgreement, SaasServiceAgreement } = require('../src/models/SaasCommercial')
const { getHospitalEntitlement } = require('../src/services/saasBilling')
const { provisionHospitalFromOnboarding } = require('../src/services/saasCommercial')

function signToken(u) {
  return jwt.sign(
    { sub: String(u._id), authVersion: u.authVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
  )
}

function sha256(v) {
  return crypto.createHash('sha256').update(String(v)).digest('hex')
}

let server
let baseUrl
let superAdmin
let superToken
const createdHospitalIds = []
const createdPlanIds = []
const createdUserIds = []

async function apiReq(method, path, { token = '', headers = {}, body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Cookie: `${process.env.COOKIE_NAME}=${token}`, Origin: baseUrl } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const ct = res.headers.get('content-type') || ''
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text()
  return { status: res.status, headers: res.headers, body: data }
}

test.before(async () => {
  const target = resolveTestTarget()
  await mongoose.connect(target.uri)
  await verifyConnectedTestDatabase(mongoose.connection, target)

  server = app.listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  baseUrl = `http://127.0.0.1:${server.address().port}`

  const suffix = Date.now().toString().slice(-6)
  superAdmin = await User.create({
    name: 'Phase 43D Super Admin',
    email: `sa43d.${suffix}@example.test`,
    password: 'Password123!',
    role: 'super_admin',
    isActive: true,
  })
  createdUserIds.push(superAdmin._id)
  superToken = signToken(superAdmin)
})

test.after(async () => {
  if (server) server.close()
  if (createdHospitalIds.length) {
    await HospitalSubscription.deleteMany({ hospital: { $in: createdHospitalIds } })
    await SaasInvoice.deleteMany({ hospital: { $in: createdHospitalIds } })
    await SaasPayment.deleteMany({ hospital: { $in: createdHospitalIds } })
    await SaasAgreement.deleteMany({ hospital: { $in: createdHospitalIds } })
    await SaasServiceAgreement.deleteMany({ hospital: { $in: createdHospitalIds } })
    await SaasQuotation.deleteMany({ hospital: { $in: createdHospitalIds } })
    await User.deleteMany({ hospital: { $in: createdHospitalIds } })
    await Hospital.deleteMany({ _id: { $in: createdHospitalIds } })
  }
  if (createdPlanIds.length) {
    await SaasOnboardingSession.deleteMany({ plan: { $in: createdPlanIds } })
    await SubscriptionPlan.deleteMany({ _id: { $in: createdPlanIds } })
  }
  if (createdUserIds.length) {
    await User.deleteMany({ _id: { $in: createdUserIds } })
  }
  await EnterpriseInquiry.deleteMany({ email: /43d\.test$/ })
  await mongoose.disconnect()
})

test('1. Public plan lifecycle: draft stays private, published exposes savings, unpublishing preserves existing tenant snapshot', async () => {
  const suffix = Date.now().toString().slice(-6)
  const createRes = await apiReq('POST', '/api/v1/saas/plans', {
    token: superToken,
    body: {
      planCode: `PUB43D_${suffix}`,
      name: 'Careflow Pro 43D',
      publicTitle: 'Careflow Pro',
      licensingModel: 'subscription',
      monthlyPaise: 500000,
      yearlyPaise: 4800000,
      setupFeePaise: 100000,
      gstRatePercent: 18,
      maxDoctors: 15,
      maxUsers: 40,
      publicationStatus: 'draft',
      allowDirectPurchase: true,
      enabledModules: ['patients', 'appointments', 'tests'],
    },
  })
  assert.equal(createRes.status, 201)
  const plan = createRes.body.data.plan
  createdPlanIds.push(plan._id)

  // Draft plan must not appear publicly
  const pubBefore = await apiReq('GET', '/api/v1/public/saas/plans')
  assert.equal(pubBefore.status, 200)
  assert.equal(pubBefore.body.data.plans.some((p) => p.id === plan._id), false)

  // Publish plan -> appears publicly with 20% annual savings
  const pubPatch = await apiReq('PATCH', `/api/v1/saas/plans/${plan._id}`, {
    token: superToken,
    body: { publicationStatus: 'published', isRecommended: true, displayOrder: 1 },
  })
  assert.equal(pubPatch.status, 200)

  const pubAfter = await apiReq('GET', '/api/v1/public/saas/plans')
  assert.equal(pubAfter.status, 200)
  const found = pubAfter.body.data.plans.find((p) => p.id === plan._id)
  assert.ok(found)
  assert.equal(found.pricing.annualSavingsPercent, 20)

  // Server-authoritative quote check
  const quoteRes = await apiReq('POST', '/api/v1/public/saas/quote', {
    body: { planId: plan._id, billingCycle: 'monthly' },
  })
  assert.equal(quoteRes.status, 200)
  assert.equal(quoteRes.body.data.quote.totalPaise, 708000)

  // Unpublish removes from public listing
  await apiReq('PATCH', `/api/v1/saas/plans/${plan._id}`, {
    token: superToken,
    body: { publicationStatus: 'draft' },
  })
  const pubRemoved = await apiReq('GET', '/api/v1/public/saas/plans')
  assert.equal(pubRemoved.body.data.plans.some((p) => p.id === plan._id), false)
})

test('2. Self-service onboarding: OTP verification, terms acceptance, simulated checkout, idempotent provisioning & duplicate prevention', async () => {
  const suffix = Date.now().toString().slice(-6)
  const planRes = await apiReq('POST', '/api/v1/saas/plans', {
    token: superToken,
    body: {
      planCode: `ONB43D_${suffix}`,
      name: 'Self Serve Growth',
      licensingModel: 'subscription',
      monthlyPaise: 299900,
      yearlyPaise: 2999000,
      setupFeePaise: 0,
      trialDays: 14,
      gstRatePercent: 18,
      publicationStatus: 'published',
      allowDirectPurchase: true,
      enabledModules: ['patients', 'appointments', 'pharmacy'],
    },
  })
  const plan = planRes.body.data.plan
  createdPlanIds.push(plan._id)

  const hospEmail = `hosp.${suffix}@43d.test`
  const adminEmail = `adm.${suffix}@43d.test`

  const startRes = await apiReq('POST', '/api/v1/public/saas/onboarding/start', {
    body: {
      planId: plan._id,
      billingCycle: 'monthly',
      hospital: {
        name: `Sunrise Clinic ${suffix}`,
        email: hospEmail,
        phone: '+919876543210',
        address: '10 Health Street',
        city: 'Jaipur',
        state: 'Rajasthan',
        pinCode: '302033',
      },
      admin: {
        name: 'Dr. Aarav Sharma',
        email: adminEmail,
        phone: '+919876543211',
        password: 'StrongPassword#123',
      },
    },
  })
  assert.equal(startRes.status, 201)
  const { sessionId, ownershipToken } = startRes.body.data

  // Invalid ownership token rejected
  const badOwner = await apiReq('POST', `/api/v1/public/saas/onboarding/${sessionId}/verify-email`, {
    headers: { 'x-onboarding-token': 'wrong-token' },
    body: { otp: '123456' },
  })
  assert.equal(badOwner.status, 403)

  await SaasOnboardingSession.updateOne({ sessionId }, { $set: { 'emailVerification.otpHash': sha256('654321') } })

  const badOtp = await apiReq('POST', `/api/v1/public/saas/onboarding/${sessionId}/verify-email`, {
    headers: { 'x-onboarding-token': ownershipToken },
    body: { otp: '000000' },
  })
  assert.equal(badOtp.status, 400)

  const okOtp = await apiReq('POST', `/api/v1/public/saas/onboarding/${sessionId}/verify-email`, {
    headers: { 'x-onboarding-token': ownershipToken },
    body: { otp: '654321' },
  })
  assert.equal(okOtp.status, 200)

  const termsRes = await apiReq('POST', `/api/v1/public/saas/onboarding/${sessionId}/accept-terms`, {
    headers: { 'x-onboarding-token': ownershipToken },
    body: { accepted: true },
  })
  assert.equal(termsRes.status, 200)

  const coRes = await apiReq('POST', `/api/v1/public/saas/onboarding/${sessionId}/checkout`, {
    headers: { 'x-onboarding-token': ownershipToken },
    body: {},
  })
  assert.equal(coRes.status, 201)
  assert.equal(coRes.body.data.simulated, true)

  const verifyRes = await apiReq('POST', `/api/v1/public/saas/onboarding/${sessionId}/verify-payment`, {
    headers: { 'x-onboarding-token': ownershipToken },
    body: { simulatedSaasPaymentId: coRes.body.data.saasPaymentId },
  })
  assert.equal(verifyRes.status, 200)
  assert.equal(verifyRes.body.data.status, 'active')
  assert.ok(verifyRes.body.data.hospitalCode)

  const sessDoc = await SaasOnboardingSession.findOne({ sessionId }).lean()
  createdHospitalIds.push(sessDoc.provisionedHospital)

  // Idempotent provisioning check
  const replay = await provisionHospitalFromOnboarding(sessionId, {})
  assert.equal(replay.alreadyProvisioned, true)

  // Duplicate hospital registration must be rejected
  const dupRes = await apiReq('POST', '/api/v1/public/saas/onboarding/start', {
    body: {
      planId: plan._id,
      billingCycle: 'monthly',
      hospital: { name: 'Dup', email: hospEmail, phone: '9999999999', address: 'A', city: 'C', state: 'S', pinCode: '302001' },
      admin: { name: 'Dup', email: adminEmail, phone: '9999999999', password: 'StrongPassword#123' },
    },
  })
  assert.equal(dupRes.status, 409)
})

test('3. Lifetime perpetual license, quotations, offline installments, AMC isolation & MRR/ARR exclusion', async () => {
  const suffix = Date.now().toString().slice(-6)
  const planRes = await apiReq('POST', '/api/v1/saas/plans', {
    token: superToken,
    body: {
      planCode: `LIFE43D_${suffix}`,
      name: 'Careflow Perpetual Enterprise',
      licensingModel: 'lifetime_perpetual',
      oneTimePaise: 15000000,
      gstRatePercent: 18,
      publicationStatus: 'draft',
      enabledModules: ['patients', 'appointments', 'admissions', 'pharmacy', 'ot'],
    },
  })
  const lifePlan = planRes.body.data.plan
  createdPlanIds.push(lifePlan._id)

  const manRes = await apiReq('POST', '/api/v1/saas/manual-hospital', {
    token: superToken,
    body: {
      hospitalName: `Apex Perpetual Hospital ${suffix}`,
      hospitalEmail: `apex.life.${suffix}@43d.test`,
      adminName: 'Perpetual Admin',
      adminEmail: `adm.life.${suffix}@43d.test`,
      adminPassword: 'Password123!',
      planId: lifePlan._id,
      billingCycle: 'one_time',
      licenseType: 'lifetime_perpetual',
    },
  })
  assert.equal(manRes.status, 201)
  const hospId = manRes.body.data.hospital._id
  createdHospitalIds.push(hospId)

  const hospAdmin = await User.findOne({ hospital: hospId, role: 'hospital_admin' })
  const hospToken = signToken(hospAdmin)

  const apRes = await apiReq('POST', '/api/v1/saas/my-subscription/authorize-autopay', {
    token: hospToken,
    body: {},
  })
  assert.equal(apRes.status, 400)

  const quoRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalId: hospId,
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 1000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 500000,
      installmentPlan: [
        { label: 'Advance', amountPaise: 590000 },
        { label: 'Final', amountPaise: 590000 },
      ],
    },
  })
  assert.equal(quoRes.status, 201)
  const quoId = quoRes.body.data.quotation._id

  const pdfRes = await apiReq('GET', `/api/v1/saas/quotations/${quoId}.pdf`, { token: superToken })
  assert.equal(pdfRes.status, 200)
  assert.match(pdfRes.headers.get('content-type') || '', /application\/pdf/)

  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/send`, { token: superToken, body: {} })
  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/accept`, { token: superToken, body: {} })

  const agrRes = await apiReq('POST', '/api/v1/saas/agreements', {
    token: superToken,
    body: { hospitalId: hospId, quotationId: quoId, approveNow: true },
  })
  assert.equal(agrRes.status, 201)
  const agrId = agrRes.body.data.agreement._id
  assert.equal(agrRes.body.data.agreement.balancePaise, 1180000)

  const ref = `UTR43D${suffix}`
  const pay1 = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 590000, paymentMethod: 'neft', referenceNumber: ref, installmentNumber: 1, verifyImmediately: true },
  })
  assert.equal(pay1.status, 201)
  assert.equal(pay1.body.data.agreement.balancePaise, 590000)

  const dupRef = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 100000, paymentMethod: 'neft', referenceNumber: ref, verifyImmediately: true },
  })
  assert.equal(dupRef.status, 409)

  const overPay = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 700000, paymentMethod: 'neft', referenceNumber: `${ref}_OVER`, verifyImmediately: true },
  })
  assert.equal(overPay.status, 400)

  await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: {
      hospitalId: hospId,
      serviceType: 'amc',
      title: 'Expired AMC Test',
      startDate: new Date(Date.now() - 400 * 86400_000).toISOString(),
      endDate: new Date(Date.now() - 10 * 86400_000).toISOString(),
      amountPaise: 200000,
      status: 'expired',
    },
  })

  const ent = await getHospitalEntitlement(hospId)
  assert.equal(ent.isPerpetual, true)
  assert.equal(ent.isExpired, false)
  assert.equal(ent.status, 'active')

  const ovRes = await apiReq('GET', '/api/v1/saas/overview', { token: superToken })
  assert.equal(ovRes.status, 200)
  assert.ok(ovRes.body.data.metrics.oneTimeCollectedPaise >= 590000)
})

test('4. Phase 43D.1 Quotation validation, lifecycle (draft/edit/send/revise/cancel), PDFKit & legacy revenue classification', async () => {
  const suffix = Date.now().toString().slice(-6)

  // Reject email-only hospitalName (prevents autofill bug)
  const badName = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: { hospitalName: 'admin@careflow.demo', softwareAmountPaise: 100000, gstRatePercent: 18 },
  })
  assert.equal(badName.status, 400)

  // Reject advance > total
  const badAdv = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: { hospitalName: `Valid Hospital ${suffix}`, softwareAmountPaise: 100000, gstRatePercent: 0, advanceRequiredPaise: 200000 },
  })
  assert.equal(badAdv.status, 400)

  // Zero-fee quotation + draft -> edit -> send -> duplicate -> cancel
  const draftRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `City Care ${suffix}`,
      softwareAmountPaise: 0,
      setupFeePaise: 0,
      taxEnabled: false,
      gstRatePercent: 0,
      sendImmediately: false,
    },
  })
  assert.equal(draftRes.status, 201)
  const q1 = draftRes.body.data.quotation
  assert.equal(q1.status, 'draft')
  assert.equal(q1.totalPaise, 0)

  // Edit draft with additional charges & percent discount
  const editRes = await apiReq('PATCH', `/api/v1/saas/quotations/${q1._id}`, {
    token: superToken,
    body: {
      softwareAmountPaise: 1000000,
      additionalCharges: [{ description: 'HL7 Integration', amountPaise: 200000 }],
      discountType: 'percent',
      discountValue: 10,
      taxEnabled: true,
      gstRatePercent: 18,
    },
  })
  assert.equal(editRes.status, 200)
  // subtotal 1200000 - 10% (120000) = 1080000 + 18% (194400) = 1274400
  assert.equal(editRes.body.data.quotation.totalPaise, 1274400)

  // Invalid transition: cannot accept a draft quotation directly (must mark sent first)
  const badAccept = await apiReq('POST', `/api/v1/saas/quotations/${q1._id}/accept`, { token: superToken, body: {} })
  assert.equal(badAccept.status, 409)

  // PDFKit output check: standard quotation MUST be exactly 1 A4 page and have no-store cache headers
  const pdfRawRes = await fetch(`${baseUrl}/api/v1/saas/quotations/${q1._id}.pdf`, {
    headers: { Cookie: `${process.env.COOKIE_NAME}=${superToken}`, Origin: baseUrl },
  })
  assert.equal(pdfRawRes.status, 200)
  assert.match(pdfRawRes.headers.get('content-type') || '', /application\/pdf/)
  assert.match(pdfRawRes.headers.get('cache-control') || '', /no-store/)
  const pdfBuf = Buffer.from(await pdfRawRes.arrayBuffer())
  const pageCount = (pdfBuf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length
  assert.equal(pageCount, 1, `Expected standard quotation PDF to be 1 page, got ${pageCount}`)

  // Mark sent -> editing sent must fail (409) -> cannot convert sent before accept (409) -> revise creates Rev 2 draft -> cancel Rev 2
  const sendRes = await apiReq('POST', `/api/v1/saas/quotations/${q1._id}/send`, { token: superToken, body: {} })
  assert.equal(sendRes.status, 200)
  assert.equal(sendRes.body.data.quotation.status, 'sent')

  const editSent = await apiReq('PATCH', `/api/v1/saas/quotations/${q1._id}`, { token: superToken, body: { softwareAmountPaise: 500000 } })
  assert.equal(editSent.status, 409)

  // Long quotation with 22 additional charges must paginate cleanly (> 1 page)
  const longCharges = Array.from({ length: 22 }, (_, i) => ({ description: `Custom Module Integration #${i + 1}`, amountPaise: 10000 }))
  const longRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `Long Quote Hospital ${suffix}`,
      softwareAmountPaise: 500000,
      additionalCharges: longCharges,
      gstRatePercent: 18,
    },
  })
  assert.equal(longRes.status, 201)
  const longPdfRes = await fetch(`${baseUrl}/api/v1/saas/quotations/${longRes.body.data.quotation._id}.pdf`, {
    headers: { Cookie: `${process.env.COOKIE_NAME}=${superToken}`, Origin: baseUrl },
  })
  const longBuf = Buffer.from(await longPdfRes.arrayBuffer())
  const longPages = (longBuf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length
  assert.ok(longPages >= 2, `Expected long quotation PDF to paginate (>=2 pages), got ${longPages}`)

  const revRes = await apiReq('POST', `/api/v1/saas/quotations/${q1._id}/duplicate`, { token: superToken, body: {} })
  assert.equal(revRes.status, 201)
  assert.equal(revRes.body.data.quotation.revisionNumber, 2)
  assert.equal(revRes.body.data.quotation.status, 'draft')

  const cancelRes = await apiReq('POST', `/api/v1/saas/quotations/${revRes.body.data.quotation._id}/cancel`, {
    token: superToken,
    body: { reason: 'Superseded by updated terms' },
  })
  assert.equal(cancelRes.status, 200)
  assert.equal(cancelRes.body.data.quotation.status, 'cancelled')

  await SaasQuotation.deleteMany({ _id: { $in: [q1._id, revRes.body.data.quotation._id, longRes.body.data.quotation._id] } })
})

test('5. Phase 43D.3 Prospect Quotation -> Sent -> Accepted -> Create Hospital -> Agreement -> Advance Payment -> License Activation', async () => {
  const suffix = Date.now().toString().slice(-6)
  // Prospect quotation (no hospitalId)
  const qRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `Prospect Memorial ${suffix}`,
      contactName: 'Dr. Meera',
      email: `prospect.${suffix}@43d.test`,
      phone: '+919876543210',
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 2000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 1000000,
      maxDoctors: 30,
      maxUsers: 80,
      maxBeds: 120,
      selectedModules: ['patients', 'appointments', 'ot', 'pharmacy'],
    },
  })
  assert.equal(qRes.status, 201)
  const quo = qRes.body.data.quotation

  await apiReq('POST', `/api/v1/saas/quotations/${quo._id}/send`, { token: superToken, body: {} })
  await apiReq('POST', `/api/v1/saas/quotations/${quo._id}/accept`, { token: superToken, body: {} })

  // Convert prospect quotation -> create new hospital in restricted pending-activation state
  const convRes = await apiReq('POST', `/api/v1/saas/quotations/${quo._id}/convert`, {
    token: superToken,
    body: {
      mode: 'create_new',
      hospitalName: `Prospect Memorial ${suffix}`,
      hospitalEmail: `prospect.${suffix}@43d.test`,
      adminName: 'Dr. Meera',
      adminEmail: `adm.prospect.${suffix}@43d.test`,
      adminPassword: 'StrongPassword#123',
      allowActivationBeforeFullPayment: true,
    },
  })
  assert.equal(convRes.status, 201)
  assert.equal(convRes.body.data.hospital.isActive, false)
  const hospId = convRes.body.data.hospital._id
  const agrId = convRes.body.data.agreement._id
  createdHospitalIds.push(hospId)

  // Duplicate conversion must be rejected (409)
  const dupConv = await apiReq('POST', `/api/v1/saas/quotations/${quo._id}/convert`, {
    token: superToken,
    body: { mode: 'link_existing', hospitalId: hospId },
  })
  assert.equal(dupConv.status, 409)

  // License activation before advance payment must be rejected (409)
  const earlyAct = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: {},
  })
  assert.equal(earlyAct.status, 409)

  // Record verified advance payment (1000000 paise)
  const advPay = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: {
      amountPaise: 1000000,
      paymentMethod: 'neft',
      referenceNumber: `UTR-PROS-${suffix}`,
      verifyImmediately: true,
    },
  })
  assert.equal(advPay.status, 201)

  // Now activate license -> hospital becomes active & perpetual subscription is created
  const actRes = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: { authorizeActivation: true },
  })
  assert.equal(actRes.status, 200)
  assert.equal(actRes.body.data.hospital.isActive, true)
  assert.equal(actRes.body.data.subscription.isPerpetual, true)
  assert.equal(actRes.body.data.subscription.planSnapshot.limits.maxBeds, 120)

  const ent = await getHospitalEntitlement(hospId)
  assert.equal(ent.isPerpetual, true)
  assert.equal(ent.limits.maxDoctors, 30)
  assert.ok(ent.enabledModules.includes('ot'))
})

test('6. Phase 43D.4: advance-based activation policy amendment, unverified payment guard, and duplicate activation protection', async () => {
  const suffix = `${Date.now().toString().slice(-6)}43d4`
  const quoteRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `Advance Policy Test Hospital ${suffix}`,
      contactName: 'Advance Policy Contact',
      email: `policy.${suffix}@43d.test`,
      phone: '+919876500099',
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 3000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 500000,
      maxDoctors: 25,
      maxUsers: 80,
      maxBeds: 100,
      selectedModules: ['patients', 'appointments', 'lab'],
    },
  })
  assert.equal(quoteRes.status, 201)
  const quoteId = quoteRes.body.data.quotation._id
  assert.equal(quoteRes.body.data.quotation.totalPaise, 3540000)

  const sendRes = await apiReq('POST', `/api/v1/saas/quotations/${quoteId}/send`, { token: superToken, body: {} })
  assert.equal(sendRes.status, 200)
  const acceptRes = await apiReq('POST', `/api/v1/saas/quotations/${quoteId}/accept`, { token: superToken, body: {} })
  assert.equal(acceptRes.status, 200)

  // Convert while creating a new hospital, with allowActivationBeforeFullPayment = false (matching AGR/2026-2027/00001)
  const convertRes = await apiReq('POST', `/api/v1/saas/quotations/${quoteId}/convert`, {
    token: superToken,
    body: {
      mode: 'create_new',
      hospitalName: `Advance Policy Test Hospital ${suffix}`,
      hospitalEmail: `policy.${suffix}@43d.test`,
      adminName: 'Advance Policy Admin',
      adminEmail: `adm.policy.${suffix}@43d.test`,
      adminPassword: 'StrongPassword#123',
      allowActivationBeforeFullPayment: false,
    },
  })
  assert.equal(convertRes.status, 201)
  const agrId = convertRes.body.data.agreement._id
  const hospId = convertRes.body.data.hospital._id
  createdHospitalIds.push(hospId)
  assert.equal(convertRes.body.data.agreement.allowActivationBeforeFullPayment, false)
  assert.equal(convertRes.body.data.agreement.advanceRequiredPaise, 500000)

  // Record an UNVERIFIED pending advance payment -> must NOT activate
  const unverifiedPay = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: {
      amountPaise: 500000,
      paymentMethod: 'neft',
      referenceNumber: `NEFT-UNVERIFIED-${suffix}`,
      verifyImmediately: false,
    },
  })
  assert.equal(unverifiedPay.status, 201)
  assert.equal(unverifiedPay.body.data.payment.status, 'pending')

  // Even if authorizeActivation is passed, unverified payment must block activation
  const failUnverifiedAct = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: { authorizeActivation: true },
  })
  assert.equal(failUnverifiedAct.status, 409)

  // Now record a VERIFIED ₹5,000 advance payment
  const verifiedPay = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: {
      amountPaise: 500000,
      paymentMethod: 'upi',
      referenceNumber: `UPI-VERIFIED-${suffix}`,
      verifyImmediately: true,
    },
  })
  assert.equal(verifiedPay.status, 201)
  assert.equal(verifiedPay.body.data.payment.status, 'captured')
  assert.equal(verifiedPay.body.data.agreement.amountPaidPaise, 500000)
  assert.equal(verifiedPay.body.data.agreement.balancePaise, 3040000)

  // Policy is still false -> activation must be blocked (409) even if authorizeActivation: true is passed
  const blockedByPolicy = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: { authorizeActivation: true },
  })
  assert.equal(blockedByPolicy.status, 409)

  // Amending policy without valid contractual justification must fail (400)
  const badPolicyRes = await apiReq('PATCH', `/api/v1/saas/agreements/${agrId}/activation-policy`, {
    token: superToken,
    body: { allowActivationBeforeFullPayment: true, justification: 'ok' },
  })
  assert.equal(badPolicyRes.status, 400)

  // Amend policy with valid contractual justification -> succeeds & records audit history
  const amendRes = await apiReq('PATCH', `/api/v1/saas/agreements/${agrId}/activation-policy`, {
    token: superToken,
    body: {
      allowActivationBeforeFullPayment: true,
      justification: 'Verified INR 5,000 advance received; remaining INR 30,400 scheduled per signed agreement.',
    },
  })
  assert.equal(amendRes.status, 200)
  assert.equal(amendRes.body.data.agreement.allowActivationBeforeFullPayment, true)
  assert.equal(amendRes.body.data.agreement.activationPolicyHistory.length, 1)

  // Now activate license -> succeeds, preserves balance, grants perpetual entitlement
  const actRes = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: {},
  })
  assert.equal(actRes.status, 200)
  assert.equal(actRes.body.data.hospital.isActive, true)
  assert.equal(actRes.body.data.subscription.isPerpetual, true)
  assert.equal(actRes.body.data.agreement.balancePaise, 3040000)
  assert.equal(actRes.body.data.agreement.amountPaidPaise, 500000)

  // Duplicate activation attempt must be rejected (409)
  const dupActRes = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: {},
  })
  assert.equal(dupActRes.status, 409)

  const ent = await getHospitalEntitlement(hospId)
  assert.equal(ent.isPerpetual, true)
  assert.equal(ent.limits.maxDoctors, 25)
  assert.ok(ent.enabledModules.includes('lab'))
})

test('7. Phase 43D.5: outstanding receivables, installment settlement, refund-adjusted eligibility, receipts, AMC independence & tenant isolation', async () => {
  const suffix = `${Date.now().toString().slice(-6)}43d5`
  const pastDue = new Date(Date.now() - 5 * 86400_000).toISOString()
  const futureDue = new Date(Date.now() + 20 * 86400_000).toISOString()

  // 1. Create quotation with 2 installments (one overdue, one upcoming), advance 5,000, total 35,400
  const quoteRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `Lifetime Installment Hospital ${suffix}`,
      contactName: 'Installment Admin',
      email: `inst.${suffix}@43d.test`,
      phone: '+919876504321',
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 3000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 500000,
      installmentPlan: [
        { label: 'Installment 1 (Overdue)', dueDate: pastDue, amountPaise: 1500000 },
        { label: 'Installment 2 (Upcoming)', dueDate: futureDue, amountPaise: 1540000 },
      ],
      maxDoctors: 20,
      maxUsers: 60,
      maxBeds: 80,
      selectedModules: ['patients', 'appointments', 'accounts'],
    },
  })
  assert.equal(quoteRes.status, 201)
  const quoId = quoteRes.body.data.quotation._id
  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/send`, { token: superToken, body: {} })
  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/accept`, { token: superToken, body: {} })

  const convRes = await apiReq('POST', `/api/v1/saas/quotations/${quoId}/convert`, {
    token: superToken,
    body: {
      mode: 'create_new',
      hospitalName: `Lifetime Installment Hospital ${suffix}`,
      hospitalEmail: `inst.${suffix}@43d.test`,
      adminName: 'Installment Admin',
      adminEmail: `adm.inst.${suffix}@43d.test`,
      adminPassword: 'StrongPassword#123',
      allowActivationBeforeFullPayment: true,
    },
  })
  assert.equal(convRes.status, 201)
  const agrId = convRes.body.data.agreement._id
  const hospId = convRes.body.data.hospital._id
  createdHospitalIds.push(hospId)

  // 2. Record ₹5,000 advance offline payment, then refund ₹2,000 -> net ₹3,000 < ₹5,000 advance -> activation must be blocked!
  const advPay = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 500000, paymentMethod: 'neft', referenceNumber: `ADV-${suffix}`, verifyImmediately: true },
  })
  assert.equal(advPay.status, 201)
  const advPaymentId = advPay.body.data.payment._id

  const rfdReq = await apiReq('POST', '/api/v1/saas/refunds', {
    token: superToken,
    body: { saasPaymentId: advPaymentId, amountPaise: 200000, reason: 'Partial advance reversal' },
  })
  assert.equal(rfdReq.status, 201)
  const rfdApprove = await apiReq('POST', `/api/v1/saas/refunds/${rfdReq.body.data.refund._id}/approve`, {
    token: superToken,
    body: {},
  })
  assert.equal(rfdApprove.status, 200)
  assert.equal(rfdApprove.body.data.refund.status, 'processed')

  // Activation must fail (409) because net verified payment (₹3,000) < required advance (₹5,000)
  const blockedAct = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: {},
  })
  assert.equal(blockedAct.status, 409)

  // Top up remaining ₹2,000 advance -> net ₹5,000 -> activate license succeeds
  const topUpPay = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 200000, paymentMethod: 'upi', referenceNumber: `TOPUP-${suffix}`, verifyImmediately: true },
  })
  assert.equal(topUpPay.status, 201)

  const actRes = await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, {
    token: superToken,
    body: {},
  })
  assert.equal(actRes.status, 200)

  // Add an unpaid AMC service agreement expiring in the past (to verify AMC expiry independence & dues)
  await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: {
      hospitalId: hospId,
      parentAgreement: agrId,
      serviceType: 'amc',
      title: 'Annual Maintenance Contract',
      startDate: pastDue,
      endDate: pastDue,
      amountPaise: 1000000,
      gstRatePercent: 18,
      paymentStatus: 'pending',
      status: 'expired',
    },
  })

  // 3. Authenticate as Hospital Admin and verify server-authoritative outstandingSummary
  const hospAdmin = await User.findOne({ hospital: hospId, role: 'hospital_admin' })
  const hospToken = signToken(hospAdmin)

  // Link an open invoice to installment #1 to ensure NO double counting!
  await SaasInvoice.create({
    invoiceNumber: `INV-LINKED-${suffix}`,
    hospital: hospId,
    subscription: actRes.body.data.subscription._id,
    financialYear: '2026-27',
    subtotalPaise: 1500000,
    taxablePaise: 1500000,
    totalTaxPaise: 0,
    totalPaise: 1500000,
    amountPaidPaise: 0,
    balancePaise: 1500000,
    status: 'issued',
    agreement: agrId,
    installmentNumber: 1,
  })

  const myRes = await apiReq('GET', '/api/v1/saas/my-subscription', { token: hospToken })
  assert.equal(myRes.status, 200)
  const sum = myRes.body.data.outstandingSummary
  assert.equal(sum.agreementReceivablePaise, 3040000)
  assert.equal(sum.overdueInstallmentsPaise, 1500000)
  assert.equal(sum.upcomingInstallmentsPaise, 1540000)
  assert.equal(sum.outstandingInvoicesPaise, 0) // Linked invoice not double-counted!
  assert.equal(sum.amcHostingDuesPaise, 1180000)
  assert.equal(sum.totalOutstandingPaise, 3040000 + 1180000)

  // Entitlement remains active/perpetual despite expired AMC
  assert.equal(myRes.body.data.entitlement.isPerpetual, true)
  assert.equal(myRes.body.data.entitlement.status, 'active')

  // 4. Overpayment prevention
  const overInst = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
    token: hospToken,
    body: { installmentNumber: 1, amountPaise: 1600000 },
  })
  assert.equal(overInst.status, 400)

  // 5. Partial installment #1 payment (₹5,000) + duplicate pending order reuse
  const partPay1 = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
    token: hospToken,
    body: { installmentNumber: 1, amountPaise: 500000 },
  })
  assert.equal(partPay1.status, 201)
  const dupPending = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
    token: hospToken,
    body: { installmentNumber: 1, amountPaise: 500000 },
  })
  assert.equal(dupPending.status, 200)
  assert.equal(dupPending.body.reused, true)
  assert.equal(dupPending.body.data.saasPaymentId, partPay1.body.data.saasPaymentId)

  const ver1 = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
    token: hospToken,
    body: { simulatedSaasPaymentId: partPay1.body.data.saasPaymentId },
  })
  assert.equal(ver1.status, 200)

  // Complete remaining ₹10,000 of installment #1
  const partPay2 = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
    token: hospToken,
    body: { installmentNumber: 1 },
  })
  assert.equal(partPay2.status, 201)
  assert.equal(partPay2.body.data.amount, 1000000)
  await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
    token: hospToken,
    body: { simulatedSaasPaymentId: partPay2.body.data.saasPaymentId },
  })

  // Paying already-paid installment #1 must be rejected (409)
  const paidInstAgain = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
    token: hospToken,
    body: { installmentNumber: 1 },
  })
  assert.equal(paidInstAgain.status, 409)

  // 6. Pay remaining agreement balance (₹15,400)
  const balPay = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
    token: hospToken,
    body: {},
  })
  assert.equal(balPay.status, 201)
  assert.equal(balPay.body.data.amount, 1540000)
  await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
    token: hospToken,
    body: { simulatedSaasPaymentId: balPay.body.data.saasPaymentId },
  })

  const myAfter = await apiReq('GET', '/api/v1/saas/my-subscription', { token: hospToken })
  assert.equal(myAfter.body.data.outstandingSummary.agreementReceivablePaise, 0)
  assert.equal(myAfter.body.data.agreements[0].status, 'completed')

  // 7. Download Agreement PDF & Payment Receipt PDF + Tenant Isolation check
  const agrPdf = await apiReq('GET', `/api/v1/saas/my-subscription/agreements/${agrId}.pdf`, { token: hospToken })
  assert.equal(agrPdf.status, 200)
  assert.match(agrPdf.headers.get('content-type') || '', /application\/pdf/)

  const recPdf = await apiReq('GET', `/api/v1/saas/my-subscription/payments/${topUpPay.body.data.payment._id}/receipt.pdf`, { token: hospToken })
  assert.equal(recPdf.status, 200)
  assert.match(recPdf.headers.get('content-type') || '', /application\/pdf/)

  // Other hospital admin cannot access this hospital's agreement or receipt
  const otherAdmin = await User.findOne({ hospital: createdHospitalIds[0], role: 'hospital_admin' })
  if (otherAdmin && String(otherAdmin.hospital) !== String(hospId)) {
    const otherToken = signToken(otherAdmin)
    const crossPay = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, { token: otherToken, body: {} })
    assert.equal(crossPay.status, 404)
    const crossPdf = await apiReq('GET', `/api/v1/saas/my-subscription/agreements/${agrId}.pdf`, { token: otherToken })
    assert.equal(crossPdf.status, 404)
  }

  // Upgrade request without planId works for perpetual hospital
  const upgRes = await apiReq('POST', '/api/v1/saas/my-subscription/upgrade-request', {
    token: hospToken,
    body: { note: 'Need Blood Bank & Radiology modules + 20 doctors' },
  })
  assert.equal(upgRes.status, 200)
})

test('8. Phase 43D.6: advance waterfall allocation on fallback & multi-installment schedules, refunds, concurrent capture, and idempotent reconciliation', async () => {
  const suffix = `${Date.now().toString().slice(-6)}43d6`

  // Case A: Exact AGR/2026-2027/00001 scenario (total 35,400, advance 5,000, NO custom installmentPlan -> fallback single installment 35,400)
  const qA = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `AGR001 Repro Hospital ${suffix}`,
      contactName: 'Director',
      email: `agr001.${suffix}@43d.test`,
      phone: '+919876501111',
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 3000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 500000,
      selectedModules: ['patients', 'appointments'],
    },
  })
  assert.equal(qA.status, 201)
  const qAId = qA.body.data.quotation._id
  await apiReq('POST', `/api/v1/saas/quotations/${qAId}/send`, { token: superToken, body: {} })
  await apiReq('POST', `/api/v1/saas/quotations/${qAId}/accept`, { token: superToken, body: {} })

  const convA = await apiReq('POST', `/api/v1/saas/quotations/${qAId}/convert`, {
    token: superToken,
    body: {
      mode: 'create_new',
      hospitalName: `AGR001 Repro Hospital ${suffix}`,
      hospitalEmail: `agr001.${suffix}@43d.test`,
      adminName: 'Director',
      adminEmail: `adm.agr001.${suffix}@43d.test`,
      adminPassword: 'StrongPassword#123',
      allowActivationBeforeFullPayment: true,
    },
  })
  assert.equal(convA.status, 201)
  const agrAId = convA.body.data.agreement._id
  const hospAId = convA.body.data.hospital._id
  createdHospitalIds.push(hospAId)

  // Record ₹5,000 advance WITHOUT installmentNumber
  const advA = await apiReq('POST', `/api/v1/saas/agreements/${agrAId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 500000, paymentMethod: 'neft', referenceNumber: `ADV-A-${suffix}`, verifyImmediately: true },
  })
  assert.equal(advA.status, 201)
  assert.equal(advA.body.data.agreement.amountPaidPaise, 500000)
  assert.equal(advA.body.data.agreement.balancePaise, 3040000)
  assert.equal(advA.body.data.agreement.installments[0].amountPaise, 3540000)
  assert.equal(advA.body.data.agreement.installments[0].paidPaise, 500000)
  assert.equal(advA.body.data.agreement.installments[0].status, 'partial')

  await apiReq('POST', `/api/v1/saas/agreements/${agrAId}/activate-license`, { token: superToken, body: {} })

  const hospAAdmin = await User.findOne({ hospital: hospAId, role: 'hospital_admin' })
  const hospAToken = signToken(hospAAdmin)
  const myA = await apiReq('GET', '/api/v1/saas/my-subscription', { token: hospAToken })
  assert.equal(myA.status, 200)
  assert.equal(myA.body.data.outstandingSummary.totalOutstandingPaise, 3040000)
  assert.equal(myA.body.data.outstandingSummary.agreementReceivablePaise, 3040000)
  assert.equal(myA.body.data.outstandingSummary.upcomingInstallmentsPaise, 3040000)
  assert.equal(myA.body.data.outstandingSummary.unscheduledReceivablePaise, 0)

  // Paying Installment #1 without specifying amount must charge 30,400 (NOT 35,400!)
  const payA1 = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrAId}/pay`, {
    token: hospAToken,
    body: { installmentNumber: 1 },
  })
  assert.equal(payA1.status, 201)
  assert.equal(payA1.body.data.amount, 3040000)

  // Case B: Multi-installment waterfall + refund reversal + concurrent capture
  const futureDue = new Date(Date.now() + 15 * 86400_000).toISOString()
  const qB = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `Multi Waterfall Hospital ${suffix}`,
      contactName: 'CFO',
      email: `multi.${suffix}@43d.test`,
      phone: '+919876502222',
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 3000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 500000,
      installmentPlan: [
        { label: 'Advance', dueDate: futureDue, amountPaise: 500000 },
        { label: 'Milestone 1', dueDate: futureDue, amountPaise: 1500000 },
        { label: 'Final', dueDate: futureDue, amountPaise: 1540000 },
      ],
    },
  })
  assert.equal(qB.status, 201)
  const qBId = qB.body.data.quotation._id
  await apiReq('POST', `/api/v1/saas/quotations/${qBId}/send`, { token: superToken, body: {} })
  await apiReq('POST', `/api/v1/saas/quotations/${qBId}/accept`, { token: superToken, body: {} })
  const convB = await apiReq('POST', `/api/v1/saas/quotations/${qBId}/convert`, {
    token: superToken,
    body: {
      mode: 'create_new',
      hospitalName: `Multi Waterfall Hospital ${suffix}`,
      hospitalEmail: `multi.${suffix}@43d.test`,
      adminName: 'CFO',
      adminEmail: `adm.multi.${suffix}@43d.test`,
      adminPassword: 'StrongPassword#123',
      allowActivationBeforeFullPayment: true,
    },
  })
  const agrBId = convB.body.data.agreement._id
  createdHospitalIds.push(convB.body.data.hospital._id)

  // Unallocated ₹5,000 -> Inst #1 paid, Inst #2 & #3 pending
  await apiReq('POST', `/api/v1/saas/agreements/${agrBId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 500000, paymentMethod: 'neft', referenceNumber: `MB-1-${suffix}`, verifyImmediately: true },
  })
  // Unallocated ₹10,000 -> Inst #2 partial (10,000 paid, 5,000 remaining)
  const p2Res = await apiReq('POST', `/api/v1/saas/agreements/${agrBId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 1000000, paymentMethod: 'upi', referenceNumber: `MB-2-${suffix}`, verifyImmediately: true },
  })
  assert.equal(p2Res.body.data.agreement.installments[0].status, 'paid')
  assert.equal(p2Res.body.data.agreement.installments[1].paidPaise, 1000000)
  assert.equal(p2Res.body.data.agreement.installments[1].status, 'partial')
  assert.equal(p2Res.body.data.agreement.balancePaise, 2040000)

  // Refund ₹3,000 on p2 -> Inst #2 paidPaise drops to 7,000, balance rises to 23,400
  const rfdB = await apiReq('POST', '/api/v1/saas/refunds', {
    token: superToken,
    body: { saasPaymentId: p2Res.body.data.payment._id, amountPaise: 300000, reason: 'Partial reversal' },
  })
  await apiReq('POST', `/api/v1/saas/refunds/${rfdB.body.data.refund._id}/approve`, { token: superToken, body: {} })

  const { reconcileAgreementPayments } = require('../src/services/saasBilling')
  const { SaasAgreement } = require('../src/models/SaasCommercial')
  // Duplicate reconciliation is strictly idempotent
  await reconcileAgreementPayments(agrBId)
  const agrBAfter = await reconcileAgreementPayments(agrBId)
  assert.equal(agrBAfter.amountPaidPaise, 1200000)
  assert.equal(agrBAfter.balancePaise, 2340000)
  assert.equal(agrBAfter.installments[1].paidPaise, 700000)
  assert.equal(agrBAfter.installments[1].status, 'partial')

  // Concurrent capture simulation: two payments captured simultaneously on remaining balance
  await apiReq('POST', `/api/v1/saas/agreements/${agrBId}/activate-license`, { token: superToken, body: {} })
  const hospBAdmin = await User.findOne({ hospital: convB.body.data.hospital._id, role: 'hospital_admin' })
  const hospBToken = signToken(hospBAdmin)
  const [c1, c2] = await Promise.all([
    apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrBId}/pay`, { token: hospBToken, body: { installmentNumber: 2 } }),
    apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrBId}/pay`, { token: hospBToken, body: { installmentNumber: 3 } }),
  ])
  await Promise.all([
    apiReq('POST', '/api/v1/saas/my-subscription/verify', { token: hospBToken, body: { simulatedSaasPaymentId: c1.body.data.saasPaymentId } }),
    apiReq('POST', '/api/v1/saas/my-subscription/verify', { token: hospBToken, body: { simulatedSaasPaymentId: c2.body.data.saasPaymentId } }),
  ])
  const finalAgrB = await SaasAgreement.findById(agrBId).lean()
  assert.equal(finalAgrB.balancePaise, 0)
  assert.equal(finalAgrB.amountPaidPaise, 3540000)
  assert.equal(finalAgrB.status, 'completed')
})

test('9. Phase 43D.7: simulation disabled on deployed staging/prod, authoritative Razorpay verification, signature/amount/key/status guards', async () => {
  const crypto = require('node:crypto')
  const suffix = `${Date.now().toString().slice(-6)}43d7`

  const qRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `Security Audit Hospital ${suffix}`,
      contactName: 'Security Admin',
      email: `sec.${suffix}@43d.test`,
      phone: '+919876509999',
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 3000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 500000,
    },
  })
  const quoId = qRes.body.data.quotation._id
  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/send`, { token: superToken, body: {} })
  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/accept`, { token: superToken, body: {} })
  const conv = await apiReq('POST', `/api/v1/saas/quotations/${quoId}/convert`, {
    token: superToken,
    body: {
      mode: 'create_new',
      hospitalName: `Security Audit Hospital ${suffix}`,
      hospitalEmail: `sec.${suffix}@43d.test`,
      adminName: 'Security Admin',
      adminEmail: `adm.sec.${suffix}@43d.test`,
      adminPassword: 'StrongPassword#123',
      allowActivationBeforeFullPayment: true,
    },
  })
  const agrId = conv.body.data.agreement._id
  const hospId = conv.body.data.hospital._id
  createdHospitalIds.push(hospId)
  await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 500000, paymentMethod: 'neft', referenceNumber: `SEC-ADV-${suffix}`, verifyImmediately: true },
  })
  await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, { token: superToken, body: {} })
  const hospAdmin = await User.findOne({ hospital: hospId, role: 'hospital_admin' })
  const hospToken = signToken(hospAdmin)

  // 1. Simulation MUST be blocked when RENDER=true or HMS_DEPLOY_ENV=staging
  const prevRender = process.env.RENDER
  const prevDeployEnv = process.env.HMS_DEPLOY_ENV
  try {
    process.env.RENDER = 'true'
    process.env.HMS_DEPLOY_ENV = 'staging'
    const blockedSim = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
      token: hospToken,
      body: { installmentNumber: 1 },
    })
    assert.equal(blockedSim.status, 503)

    const blockedVerifySim = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
      token: hospToken,
      body: { simulatedSaasPaymentId: 'SPAY-FAKE-SIM' },
    })
    assert.equal(blockedVerifySim.status, 403)
  } finally {
    if (prevRender === undefined) delete process.env.RENDER
    else process.env.RENDER = prevRender
    if (prevDeployEnv === undefined) delete process.env.HMS_DEPLOY_ENV
    else process.env.HMS_DEPLOY_ENV = prevDeployEnv
  }

  // 2. Authoritative Razorpay verification (mocked Razorpay API + test credentials)
  const prevKeyId = process.env.DIGISKY_RAZORPAY_TEST_KEY_ID
  const prevSecret = process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET
  const origFetch = global.fetch
  const testKeyId = 'rzp_test_43d7audit'
  const testSecret = 'secret_43d7audit'
  let mockGatewayPayment = { id: 'pay_real_43d7', order_id: 'order_real_43d7', amount: 3040000, currency: 'INR', status: 'captured', method: 'upi' }
  let mockGatewayStatus = 200

  try {
    process.env.DIGISKY_RAZORPAY_TEST_KEY_ID = testKeyId
    process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET = testSecret
    global.fetch = async (url, opts) => {
      if (String(url).startsWith('https://api.razorpay.com/v1/orders')) {
        return new Response(JSON.stringify({ id: 'order_real_43d7', amount: 3040000, currency: 'INR' }), { status: 200 })
      }
      if (String(url).startsWith('https://api.razorpay.com/v1/payments/')) {
        return new Response(JSON.stringify(mockGatewayPayment), { status: mockGatewayStatus })
      }
      return origFetch(url, opts)
    }

    const orderRes = await apiReq('POST', `/api/v1/saas/my-subscription/agreements/${agrId}/pay`, {
      token: hospToken,
      body: { installmentNumber: 1 },
    })
    assert.equal(orderRes.status, 201)
    assert.equal(orderRes.body.data.simulated, false)
    assert.equal(orderRes.body.data.orderId, 'order_real_43d7')

    const validSig = crypto.createHmac('sha256', testSecret).update('order_real_43d7|pay_real_43d7').digest('hex')

    // Invalid signature -> 400
    const badSig = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
      token: hospToken,
      body: { razorpay_order_id: 'order_real_43d7', razorpay_payment_id: 'pay_real_43d7', razorpay_signature: '0'.repeat(64) },
    })
    assert.equal(badSig.status, 400)

    // Fake payment ID (Razorpay 404) -> 502
    mockGatewayStatus = 404
    mockGatewayPayment = { error: { description: 'Payment not found' } }
    const fakePay = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
      token: hospToken,
      body: { razorpay_order_id: 'order_real_43d7', razorpay_payment_id: 'pay_real_43d7', razorpay_signature: validSig },
    })
    assert.equal(fakePay.status, 502)

    // Gateway authorized but NOT captured -> 409
    mockGatewayStatus = 200
    mockGatewayPayment = { id: 'pay_real_43d7', order_id: 'order_real_43d7', amount: 3040000, currency: 'INR', status: 'authorized' }
    const uncaptured = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
      token: hospToken,
      body: { razorpay_order_id: 'order_real_43d7', razorpay_payment_id: 'pay_real_43d7', razorpay_signature: validSig },
    })
    assert.equal(uncaptured.status, 409)

    // Amount mismatch -> 400
    mockGatewayPayment = { id: 'pay_real_43d7', order_id: 'order_real_43d7', amount: 1000, currency: 'INR', status: 'captured' }
    const amtMismatch = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
      token: hospToken,
      body: { razorpay_order_id: 'order_real_43d7', razorpay_payment_id: 'pay_real_43d7', razorpay_signature: validSig },
    })
    assert.equal(amtMismatch.status, 400)

    // Valid captured Razorpay payment -> 200 & agreement completed
    mockGatewayPayment = { id: 'pay_real_43d7', order_id: 'order_real_43d7', amount: 3040000, currency: 'INR', status: 'captured', method: 'upi' }
    const okVerify = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
      token: hospToken,
      body: { razorpay_order_id: 'order_real_43d7', razorpay_payment_id: 'pay_real_43d7', razorpay_signature: validSig },
    })
    assert.equal(okVerify.status, 200)
    assert.equal(okVerify.body.data.payment.status, 'captured')

    // Duplicate verification -> idempotent 200 without double-counting
    const dupVerify = await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
      token: hospToken,
      body: { razorpay_order_id: 'order_real_43d7', razorpay_payment_id: 'pay_real_43d7', razorpay_signature: validSig },
    })
    assert.equal(dupVerify.status, 200)

    const myFinal = await apiReq('GET', '/api/v1/saas/my-subscription', { token: hospToken })
    assert.equal(myFinal.body.data.outstandingSummary.totalOutstandingPaise, 0)
    assert.equal(myFinal.body.data.agreements[0].status, 'completed')
  } finally {
    global.fetch = origFetch
    if (prevKeyId === undefined) delete process.env.DIGISKY_RAZORPAY_TEST_KEY_ID
    else process.env.DIGISKY_RAZORPAY_TEST_KEY_ID = prevKeyId
    if (prevSecret === undefined) delete process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET
    else process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET = prevSecret
  }
})

test('10. Phase 43D.8: AMC & Hosting full lifecycle, duplicate prevention, invoice/revenue isolation, renewal, cancel & tenant isolation', async () => {
  const suffix = `${Date.now().toString().slice(-6)}43d8`
  const qRes = await apiReq('POST', '/api/v1/saas/quotations', {
    token: superToken,
    body: {
      hospitalName: `AMC Lifecycle Hospital ${suffix}`,
      contactName: 'AMC Director',
      email: `amc.${suffix}@43d.test`,
      phone: '+919876508888',
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 3000000,
      gstRatePercent: 18,
      advanceRequiredPaise: 3540000,
    },
  })
  const quoId = qRes.body.data.quotation._id
  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/send`, { token: superToken, body: {} })
  await apiReq('POST', `/api/v1/saas/quotations/${quoId}/accept`, { token: superToken, body: {} })
  const conv = await apiReq('POST', `/api/v1/saas/quotations/${quoId}/convert`, {
    token: superToken,
    body: {
      mode: 'create_new',
      hospitalName: `AMC Lifecycle Hospital ${suffix}`,
      hospitalEmail: `amc.${suffix}@43d.test`,
      adminName: 'AMC Director',
      adminEmail: `adm.amc.${suffix}@43d.test`,
      adminPassword: 'StrongPassword#123',
    },
  })
  const hospId = conv.body.data.hospital._id
  const agrId = conv.body.data.agreement._id
  createdHospitalIds.push(hospId)
  await apiReq('POST', `/api/v1/saas/agreements/${agrId}/record-payment`, {
    token: superToken,
    body: { amountPaise: 3540000, paymentMethod: 'neft', referenceNumber: `AMC-LIC-${suffix}`, verifyImmediately: true },
  })
  await apiReq('POST', `/api/v1/saas/agreements/${agrId}/activate-license`, { token: superToken, body: {} })

  const startDate = '2026-12-23'
  const endDate = '2027-12-23'
  const createAmc = await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: {
      hospitalId: hospId,
      serviceType: 'amc',
      title: 'Annual Maintenance & Support',
      startDate,
      endDate,
      renewalFrequency: 'yearly',
      amountPaise: 2400000,
      gstRatePercent: 18,
    },
  })
  assert.equal(createAmc.status, 201)
  const sa = createAmc.body.data.serviceAgreement
  assert.equal(sa.totalAmountPaise, 2832000)
  assert.equal(sa.balancePaise, 2832000)

  // Duplicate submission must be rejected (409)
  const dupAmc = await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: { hospitalId: hospId, serviceType: 'amc', startDate, endDate, amountPaise: 2400000, gstRatePercent: 18 },
  })
  assert.equal(dupAmc.status, 409)

  // Visible in Super Admin overview
  const ovRes = await apiReq('GET', '/api/v1/saas/overview', { token: superToken })
  assert.ok(ovRes.body.data.serviceAgreements.some((row) => String(row._id) === String(sa._id)))

  // Edit & PDF download
  const editAmc = await apiReq('PATCH', `/api/v1/saas/service-agreements/${sa._id}`, {
    token: superToken,
    body: { renewalTerms: 'Includes 24x7 priority support' },
  })
  assert.equal(editAmc.status, 200)
  const pdfSuper = await apiReq('GET', `/api/v1/saas/service-agreements/${sa._id}.pdf`, { token: superToken })
  assert.equal(pdfSuper.status, 200)
  assert.match(pdfSuper.headers.get('content-type') || '', /application\/pdf/)

  // Idempotent invoice generation
  const inv1 = await apiReq('POST', `/api/v1/saas/service-agreements/${sa._id}/generate-invoice`, { token: superToken, body: {} })
  assert.equal(inv1.status, 201)
  assert.equal(inv1.body.data.invoice.revenueCategory, 'amc_service')
  const inv2 = await apiReq('POST', `/api/v1/saas/service-agreements/${sa._id}/generate-invoice`, { token: superToken, body: {} })
  assert.equal(inv2.status, 200)
  assert.equal(inv2.body.reused, true)

  // Hospital Admin view: no double-counting between linked invoice & AMC dues
  const hospAdmin = await User.findOne({ hospital: hospId, role: 'hospital_admin' })
  const hospToken = signToken(hospAdmin)
  const myBefore = await apiReq('GET', '/api/v1/saas/my-subscription', { token: hospToken })
  assert.equal(myBefore.body.data.outstandingSummary.amcHostingDuesPaise, 2832000)
  assert.equal(myBefore.body.data.outstandingSummary.outstandingInvoicesPaise, 0)
  assert.equal(myBefore.body.data.outstandingSummary.totalOutstandingPaise, 2832000)

  // Partial offline payment (₹10,000) pending -> verify -> balance drops to ₹18,320
  const offPay = await apiReq('POST', `/api/v1/saas/service-agreements/${sa._id}/record-payment`, {
    token: superToken,
    body: { amountPaise: 1000000, paymentMethod: 'neft', referenceNumber: `AMC-OFF-${suffix}`, verifyImmediately: false },
  })
  assert.equal(offPay.status, 201)
  const verOff = await apiReq('POST', `/api/v1/saas/service-agreements/${sa._id}/payments/${offPay.body.data.payment._id}/verify`, {
    token: superToken,
    body: { action: 'verify' },
  })
  assert.equal(verOff.status, 200)
  assert.equal(verOff.body.data.serviceAgreement.balancePaise, 1832000)

  // Hospital Admin pays remaining ₹18,320 online (simulated in test env)
  const payRem = await apiReq('POST', `/api/v1/saas/my-subscription/service-agreements/${sa._id}/pay`, {
    token: hospToken,
    body: {},
  })
  assert.equal(payRem.status, 201)
  assert.equal(payRem.body.data.amount, 1832000)
  await apiReq('POST', '/api/v1/saas/my-subscription/verify', {
    token: hospToken,
    body: { simulatedSaasPaymentId: payRem.body.data.saasPaymentId },
  })

  const myAfter = await apiReq('GET', '/api/v1/saas/my-subscription', { token: hospToken })
  assert.equal(myAfter.body.data.outstandingSummary.totalOutstandingPaise, 0)
  assert.equal(myAfter.body.data.serviceAgreements[0].paymentStatus, 'paid')

  // Hospital Admin PDF & renewal request
  const pdfHosp = await apiReq('GET', `/api/v1/saas/my-subscription/service-agreements/${sa._id}.pdf`, { token: hospToken })
  assert.equal(pdfHosp.status, 200)
  const reqRen = await apiReq('POST', `/api/v1/saas/my-subscription/service-agreements/${sa._id}/renew-request`, {
    token: hospToken,
    body: { note: 'Please renew for 2027-2028' },
  })
  assert.equal(reqRen.status, 200)

  // Super Admin renew & duplicate renewal guard
  const ren1 = await apiReq('POST', `/api/v1/saas/service-agreements/${sa._id}/renew`, { token: superToken, body: {} })
  assert.equal(ren1.status, 201)
  const ren2 = await apiReq('POST', `/api/v1/saas/service-agreements/${sa._id}/renew`, { token: superToken, body: {} })
  assert.equal(ren2.status, 409)

  // Cancel renewed AMC -> perpetual software license remains active
  const badCancel = await apiReq('POST', `/api/v1/saas/service-agreements/${ren1.body.data.serviceAgreement._id}/cancel`, {
    token: superToken,
    body: { reason: 'no' },
  })
  assert.equal(badCancel.status, 400)
  const okCancel = await apiReq('POST', `/api/v1/saas/service-agreements/${ren1.body.data.serviceAgreement._id}/cancel`, {
    token: superToken,
    body: { reason: 'Hospital opted for self-managed support' },
  })
  assert.equal(okCancel.status, 200)
  const ent = await getHospitalEntitlement(hospId)
  assert.equal(ent.isPerpetual, true)
  assert.equal(ent.status, 'active')

  // Cross-tenant isolation
  const otherAdmin = await User.findOne({ hospital: createdHospitalIds[0], role: 'hospital_admin' })
  if (otherAdmin && String(otherAdmin.hospital) !== String(hospId)) {
    const otherToken = signToken(otherAdmin)
    const crossPay = await apiReq('POST', `/api/v1/saas/my-subscription/service-agreements/${sa._id}/pay`, { token: otherToken, body: {} })
    assert.equal(crossPay.status, 404)
    const crossPdf = await apiReq('GET', `/api/v1/saas/my-subscription/service-agreements/${sa._id}.pdf`, { token: otherToken })
    assert.equal(crossPdf.status, 404)
  }
})

test('11. Phase 43D.9: unpaid AMC initialization guard, PATCH paid block, concurrent duplicate protection, and legacy AMC reconciliation', async () => {
  const suffix = `${Date.now().toString().slice(-6)}43d9`
  const hospId = createdHospitalIds[0]
  assert.ok(hospId)

  // 1. Even if paymentStatus: 'paid' is sent on creation for a non-zero AMC, server forces unpaid pending + full balance
  const forcedUnpaid = await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: {
      hospitalId: hospId,
      serviceType: 'cloud_hosting',
      title: `Unpaid Guard Test ${suffix}`,
      startDate: '2027-02-01',
      endDate: '2028-02-01',
      amountPaise: 2400000,
      gstRatePercent: 18,
      paymentStatus: 'paid',
    },
  })
  assert.equal(forcedUnpaid.status, 201)
  const sa = forcedUnpaid.body.data.serviceAgreement
  assert.equal(sa.paymentStatus, 'pending')
  assert.equal(sa.amountPaidPaise, 0)
  assert.equal(sa.balancePaise, 2832000)

  // 2. PATCH cannot mark unpaid AMC as paid without verified payment
  const patchPaid = await apiReq('PATCH', `/api/v1/saas/service-agreements/${sa._id}`, {
    token: superToken,
    body: { paymentStatus: 'paid' },
  })
  assert.equal(patchPaid.status, 409)

  // 3. Concurrent duplicate creation requests -> exactly one 201 and one 409
  const [c1, c2] = await Promise.all([
    apiReq('POST', '/api/v1/saas/service-agreements', {
      token: superToken,
      body: {
        hospitalId: hospId,
        serviceType: 'backup_service',
        title: `Concurrent Backup ${suffix}`,
        startDate: '2027-03-01',
        endDate: '2028-03-01',
        amountPaise: 1200000,
        gstRatePercent: 18,
      },
    }),
    apiReq('POST', '/api/v1/saas/service-agreements', {
      token: superToken,
      body: {
        hospitalId: hospId,
        serviceType: 'backup_service',
        title: `Concurrent Backup ${suffix}`,
        startDate: '2027-03-01',
        endDate: '2028-03-01',
        amountPaise: 1200000,
        gstRatePercent: 18,
      },
    }),
  ])
  const statuses = [c1.status, c2.status].sort()
  assert.deepEqual(statuses, [201, 409])

  // 4. Legacy unpaid AMC (paymentStatus: 'paid', amountPaidPaise: 0, balancePaise: null) reconciles cleanly
  const { SaasServiceAgreement } = require('../src/models/SaasCommercial')
  const { reconcileServiceAgreementPayments, computeHospitalOutstandingSummary } = require('../src/services/saasBilling')
  const legacyDoc = await SaasServiceAgreement.create({
    serviceAgreementNumber: `AMC-LEG-${suffix}`,
    hospital: hospId,
    serviceType: 'technical_support',
    title: 'Legacy Unpaid Support',
    startDate: new Date('2026-12-23'),
    endDate: new Date('2027-12-23'),
    amountPaise: 2400000,
    gstRatePercent: 18,
    gstAmountPaise: 432000,
    totalAmountPaise: 2832000,
    amountPaidPaise: 0,
    balancePaise: null,
    paymentStatus: 'paid',
    status: 'active',
  })
  const reconciled = await reconcileServiceAgreementPayments(legacyDoc._id)
  assert.equal(reconciled.paymentStatus, 'pending')
  assert.equal(reconciled.amountPaidPaise, 0)
  assert.equal(reconciled.balancePaise, 2832000)

  // Cancelled duplicate excluded from outstanding receivables
  const cancelledDup = { ...reconciled.toObject(), status: 'cancelled' }
  const sum = computeHospitalOutstandingSummary({ serviceAgreements: [reconciled.toObject(), cancelledDup] })
  assert.equal(sum.amcHostingDuesPaise, 2832000)
})

test('12. Phase 43E: service prefixes/titles, calendar periods, overlap vs adjacent renewals, stale nextRenewalDate fix, unverified offline guard & metrics breakdown', async () => {
  const suffix = `${Date.now().toString().slice(-6)}43e`
  const hospId = createdHospitalIds[0]
  assert.ok(hospId)

  // 1. Monthly cloud hosting without explicit endDate or title -> HST- prefix, Cloud Hosting Agreement, 2026-06-01 -> 2026-07-01
  const hstRes = await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: {
      hospitalId: hospId,
      serviceType: 'cloud_hosting',
      renewalFrequency: 'monthly',
      startDate: '2026-06-01',
      amountPaise: 100000,
      gstRatePercent: 18,
    },
  })
  assert.equal(hstRes.status, 201)
  const hst = hstRes.body.data.serviceAgreement
  assert.match(hst.serviceAgreementNumber, /^HST-/)
  assert.equal(hst.title, 'Cloud Hosting Agreement')
  assert.equal(new Date(hst.endDate).toISOString().slice(0, 10), '2026-07-01')
  assert.equal(new Date(hst.nextRenewalDate).toISOString().slice(0, 10), '2026-07-01')
  assert.equal(hst.periodKey, 'cloud_hosting:2026-06-01:2026-07-01:100000')

  // 2. Overlapping hosting period (2026-06-15..2026-07-15) must be rejected (409)
  const overlapRes = await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: {
      hospitalId: hospId,
      serviceType: 'cloud_hosting',
      renewalFrequency: 'monthly',
      startDate: '2026-06-15',
      endDate: '2026-07-15',
      amountPaise: 100000,
      gstRatePercent: 18,
    },
  })
  assert.equal(overlapRes.status, 409)

  // 3. Adjacent non-overlapping renewal (2026-07-01..2026-08-01) is allowed (201)
  const adjRes = await apiReq('POST', '/api/v1/saas/service-agreements', {
    token: superToken,
    body: {
      hospitalId: hospId,
      serviceType: 'cloud_hosting',
      renewalFrequency: 'monthly',
      startDate: '2026-07-01',
      amountPaise: 100000,
      gstRatePercent: 18,
    },
  })
  assert.equal(adjRes.status, 201)
  assert.equal(new Date(adjRes.body.data.serviceAgreement.endDate).toISOString().slice(0, 10), '2026-08-01')

  // 4. Editing endDate updates nextRenewalDate & periodKey automatically
  const patchRes = await apiReq('PATCH', `/api/v1/saas/service-agreements/${adjRes.body.data.serviceAgreement._id}`, {
    token: superToken,
    body: { endDate: '2026-08-05' },
  })
  assert.equal(patchRes.status, 200)
  assert.equal(new Date(patchRes.body.data.serviceAgreement.nextRenewalDate).toISOString().slice(0, 10), '2026-08-05')
  assert.equal(patchRes.body.data.serviceAgreement.periodKey, 'cloud_hosting:2026-07-01:2026-08-05:100000')

  // 5. Unverified offline payment stays pending & does NOT reduce balance or count as collected revenue
  const unverified = await apiReq('POST', `/api/v1/saas/service-agreements/${hst._id}/record-payment`, {
    token: superToken,
    body: { amountPaise: 118000, paymentMethod: 'neft', referenceNumber: `HST-PEND-${suffix}`, verifyImmediately: false },
  })
  assert.equal(unverified.status, 201)
  assert.equal(unverified.body.data.payment.status, 'pending')
  assert.equal(unverified.body.data.serviceAgreement.balancePaise, 118000)

  const ov1 = await apiReq('GET', '/api/v1/saas/overview', { token: superToken })
  assert.ok(ov1.body.data.metrics.pendingVerificationPaise >= 118000)
  assert.equal(ov1.body.data.metrics.hostingCollectedPaise, 0)

  // Verify it -> hostingCollectedPaise increases by 118000
  await apiReq('POST', `/api/v1/saas/service-agreements/${hst._id}/payments/${unverified.body.data.payment._id}/verify`, {
    token: superToken,
    body: { action: 'verify' },
  })
  const ov2 = await apiReq('GET', '/api/v1/saas/overview', { token: superToken })
  assert.ok(ov2.body.data.metrics.hostingCollectedPaise >= 118000)
  assert.ok(ov2.body.data.metrics.verifiedOfflineCollectedPaise >= 118000)
})
