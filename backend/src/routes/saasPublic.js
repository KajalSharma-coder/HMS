const { Router } = require('express')
const crypto = require('node:crypto')
const rateLimit = require('express-rate-limit')
const { SubscriptionPlan, SaasPayment } = require('../models/SaasBilling')
const { SaasOnboardingSession, EnterpriseInquiry } = require('../models/SaasCommercial')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const { nextIdentifier } = require('../services/sequence')
const {
  isSaasSimulationAllowed,
  resolveDigiskyCredentials,
  verifyAndFetchDigiskyPayment,
  createDigiskyOrder,
} = require('../services/saasBilling')
const {
  isProdEnvironment,
  buildPublicPlanProjection,
  calculatePublicQuote,
  provisionHospitalFromOnboarding,
  hashPassword,
} = require('../services/saasCommercial')
const { sendEmailOtp } = require('../services/notificationProviders')
const { deliverSalesEnquiryEmails } = require('../services/salesEnquiryEmail')

const router = Router()

const publicReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
})

const publicWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { success: false, message: 'Too many requests. Please try again shortly.' },
})

function sha256(val) {
  return crypto.createHash('sha256').update(String(val || '')).digest('hex')
}

function safeTokenEqual(a, b) {
  const ba = Buffer.from(String(a || ''))
  const bb = Buffer.from(String(b || ''))
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb)
}

async function verifyOnboardingSession(req, res) {
  const token = req.get('x-onboarding-token') || req.body?.ownershipToken || ''
  const session = await SaasOnboardingSession.findOne({ sessionId: req.params.sessionId })
    .select('+ownershipTokenHash +adminInfo.passwordHash +emailVerification.otpHash')
  if (!session) {
    res.status(404).json({ success: false, message: 'Onboarding session not found' })
    return null
  }
  if (new Date() > new Date(session.expiresAt) && session.status !== 'active') {
    session.status = 'expired'
    await session.save()
    res.status(410).json({ success: false, message: 'Onboarding session has expired. Please start a new registration.' })
    return null
  }
  if (!safeTokenEqual(sha256(token), session.ownershipTokenHash)) {
    res.status(403).json({ success: false, message: 'Invalid onboarding session token' })
    return null
  }
  return session
}

// ── Public Published Plans ───────────────────────────────────────────────────
router.get('/plans', publicReadLimiter, async (_req, res, next) => {
  try {
    const query = {
      publicationStatus: 'published',
      isPublic: true,
      isActive: true,
      ...(isProdEnvironment() ? { isTestPlan: { $ne: true } } : {}),
    }
    const plans = await SubscriptionPlan.find(query)
      .sort({ displayOrder: 1, createdAt: 1 })
      .lean()
    return res.json({
      success: true,
      data: {
        plans: plans.map(buildPublicPlanProjection),
        currency: 'INR',
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Server-Authoritative Public Quote ────────────────────────────────────────
router.post('/quote', publicReadLimiter, async (req, res, next) => {
  try {
    const { planId, billingCycle = 'monthly' } = req.body || {}
    const plan = await SubscriptionPlan.findOne({
      _id: planId,
      publicationStatus: 'published',
      isPublic: true,
      isActive: true,
      ...(isProdEnvironment() ? { isTestPlan: { $ne: true } } : {}),
    }).lean()
    if (!plan) return res.status(404).json({ success: false, message: 'Published plan not found' })

    const quote = calculatePublicQuote(plan, billingCycle)
    return res.json({
      success: true,
      data: {
        plan: buildPublicPlanProjection(plan),
        quote,
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Enterprise / Custom Quotation Inquiry ────────────────────────────────────
const stripHtml = (val) => String(val || '').replace(/<[^>]*>/g, '').trim()
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

router.post('/inquiries', publicWriteLimiter, async (req, res, next) => {
  try {
    const b = req.body || {}
    if (String(b.website || b.honeypot || '').trim()) {
      return res.status(400).json({ success: false, message: 'Invalid enquiry submission' })
    }

    const hospitalName = stripHtml(b.hospitalName)
    const contactName = stripHtml(b.contactName)
    const email = stripHtml(b.email).toLowerCase()
    const phone = stripHtml(b.phone)
    if (!hospitalName || !contactName || !email || !phone) {
      return res.status(400).json({ success: false, message: 'Hospital name, contact name, email, and phone are required' })
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' })
    }
    const phoneDigits = phone.replace(/\D/g, '')
    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      return res.status(400).json({ success: false, message: 'Please provide a valid mobile or phone number' })
    }

    const preferredLicensingModel = ['monthly_subscription', 'yearly_subscription', 'lifetime_perpetual', 'fixed_term', 'custom_enterprise'].includes(b.preferredLicensingModel)
      ? b.preferredLicensingModel
      : 'custom_enterprise'
    const preferredBillingCycle = ['monthly', 'quarterly', 'yearly', 'one_time', 'custom', ''].includes(String(b.preferredBillingCycle || '').trim())
      ? String(b.preferredBillingCycle || '').trim()
      : 'custom'
    const selectedPlan = stripHtml(b.selectedPlan).slice(0, 120) || 'Custom Enterprise'
    const sourceSection = stripHtml(b.sourceSection).slice(0, 80)
    const language = b.language === 'hi' ? 'hi' : 'en'

    const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000)
    const duplicate = await EnterpriseInquiry.findOne({
      email: email.slice(0, 254),
      selectedPlan,
      createdAt: { $gte: fiveMinsAgo },
    }).lean()
    if (duplicate && String(duplicate.hospitalName || '').toLowerCase() === hospitalName.slice(0, 140).toLowerCase()) {
      return res.status(409).json({
        success: false,
        message: 'A similar enquiry was already submitted recently. Please wait a few minutes before submitting again.',
        data: { inquiryNumber: duplicate.inquiryNumber },
      })
    }

    const inquiry = await EnterpriseInquiry.create({
      inquiryNumber: await nextIdentifier('INQ'),
      hospitalName: hospitalName.slice(0, 140),
      contactName: contactName.slice(0, 120),
      email: email.slice(0, 254),
      phone: phone.slice(0, 24),
      city: stripHtml(b.city).slice(0, 80),
      state: stripHtml(b.state).slice(0, 80),
      estimatedDoctors: Math.max(0, Number(b.estimatedDoctors || 0) || 0),
      estimatedBeds: Math.max(0, Number(b.estimatedBeds || 0) || 0),
      preferredLicensingModel,
      selectedPlan,
      preferredBillingCycle,
      sourceSection,
      language,
      requirements: stripHtml(b.requirements).slice(0, 2000),
    })

    const updatedInquiry = await deliverSalesEnquiryEmails(inquiry)

    return res.status(201).json({
      success: true,
      data: {
        inquiryNumber: inquiry.inquiryNumber,
        status: inquiry.status,
        selectedPlan: inquiry.selectedPlan,
        preferredBillingCycle: inquiry.preferredBillingCycle,
        emailDelivery: {
          salesStatus: updatedInquiry?.emailDelivery?.salesStatus || 'pending',
          ackStatus: updatedInquiry?.emailDelivery?.ackStatus || 'pending',
        },
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Self-Service Hospital Onboarding: Start ──────────────────────────────────
router.post('/onboarding/start', publicWriteLimiter, async (req, res, next) => {
  try {
    const b = req.body || {}
    const { planId, billingCycle = 'monthly', hospital = {}, admin = {}, enableAutopay = false } = b

    const plan = await SubscriptionPlan.findOne({
      _id: planId,
      publicationStatus: 'published',
      isPublic: true,
      isActive: true,
      allowDirectPurchase: true,
      ...(isProdEnvironment() ? { isTestPlan: { $ne: true } } : {}),
    }).lean()
    if (!plan) {
      return res.status(404).json({ success: false, message: 'Selected plan is not available for self-service purchase' })
    }

    const hospName = String(hospital.name || '').trim()
    const hospEmail = String(hospital.email || '').trim().toLowerCase()
    const hospPhone = String(hospital.phone || '').trim()
    const hospAddress = String(hospital.address || '').trim()
    const hospCity = String(hospital.city || '').trim()
    const hospState = String(hospital.state || '').trim()
    const hospPin = String(hospital.pinCode || '').trim()

    const admName = String(admin.name || '').trim()
    const admEmail = String(admin.email || '').trim().toLowerCase()
    const admPhone = String(admin.phone || '').trim()
    const admPassword = String(admin.password || '')

    if (!hospName || !hospEmail || !hospPhone || !hospAddress || !hospCity || !hospState || !hospPin) {
      return res.status(400).json({ success: false, message: 'Complete hospital details are required' })
    }
    if (!admName || !admEmail || !admPhone || admPassword.length < 8) {
      return res.status(400).json({ success: false, message: 'Administrator details and a password of at least 8 characters are required' })
    }

    // Prevent duplicate hospital or admin accounts
    const [existingHosp, existingUser] = await Promise.all([
      Hospital.findOne({ email: hospEmail }).lean(),
      User.findOne({ email: admEmail }).lean(),
    ])
    if (existingHosp || existingUser) {
      return res.status(409).json({
        success: false,
        code: 'ACCOUNT_ALREADY_EXISTS',
        message: 'A hospital or administrator account with this email already exists. Please sign in to your existing workspace.',
      })
    }

    const quote = calculatePublicQuote(plan, billingCycle)
    const ownershipToken = crypto.randomBytes(24).toString('hex')
    const otp = String(crypto.randomInt(100000, 999999))
    const passwordHash = await hashPassword(admPassword)

    const session = await SaasOnboardingSession.create({
      sessionId: await nextIdentifier('ONB'),
      ownershipTokenHash: sha256(ownershipToken),
      status: 'email_verification_pending',
      plan: plan._id,
      planVersion: Number(plan.planVersion || 1),
      licensingModel: plan.licensingModel || 'subscription',
      billingCycle: quote.billingCycle,
      enableAutopay: Boolean(enableAutopay) && quote.billingCycle !== 'one_time',
      quoteSnapshot: quote,
      hospitalInfo: {
        name: hospName.slice(0, 120),
        businessType: String(hospital.businessType || 'Hospital').trim().slice(0, 80),
        email: hospEmail.slice(0, 254),
        phone: hospPhone.slice(0, 24),
        address: hospAddress.slice(0, 300),
        city: hospCity.slice(0, 80),
        state: hospState.slice(0, 80),
        pinCode: hospPin.slice(0, 12),
        website: String(hospital.website || '').trim().slice(0, 200),
        gstin: String(hospital.gstin || '').trim().toUpperCase().slice(0, 20),
        registrationNumber: String(hospital.registrationNumber || '').trim().slice(0, 80),
      },
      adminInfo: {
        name: admName.slice(0, 120),
        email: admEmail.slice(0, 254),
        phone: admPhone.slice(0, 24),
        passwordHash,
      },
      emailVerification: {
        otpHash: sha256(otp),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        attempts: 0,
      },
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })

    await sendEmailOtp({
      to: admEmail,
      otp,
      hospitalName: `${hospName} — Careflow HMS Onboarding`,
      expiryMinutes: 15,
      idempotencyKey: `onb-otp-${session.sessionId}`,
    }).catch(() => {})

    return res.status(201).json({
      success: true,
      data: {
        sessionId: session.sessionId,
        ownershipToken,
        status: session.status,
        quoteSnapshot: session.quoteSnapshot,
        plan: buildPublicPlanProjection(plan),
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Verify Email OTP ─────────────────────────────────────────────────────────
router.post('/onboarding/:sessionId/verify-email', publicWriteLimiter, async (req, res, next) => {
  try {
    const session = await verifyOnboardingSession(req, res)
    if (!session) return

    if (session.emailVerification?.verifiedAt) {
      return res.json({ success: true, data: { status: session.status, verified: true } })
    }
    const otp = String(req.body?.otp || '').trim()
    if (!otp) return res.status(400).json({ success: false, message: 'Verification code is required' })

    if ((session.emailVerification?.attempts || 0) >= 5) {
      return res.status(429).json({ success: false, message: 'Too many invalid verification attempts' })
    }
    if (!session.emailVerification?.expiresAt || new Date() > new Date(session.emailVerification.expiresAt)) {
      return res.status(400).json({ success: false, message: 'Verification code has expired. Please request a new code.' })
    }
    if (!safeTokenEqual(sha256(otp), session.emailVerification.otpHash)) {
      session.emailVerification.attempts = Number(session.emailVerification.attempts || 0) + 1
      await session.save()
      return res.status(400).json({ success: false, message: 'Invalid verification code' })
    }

    session.emailVerification.verifiedAt = new Date()
    session.status = 'verified'
    await session.save()
    return res.json({ success: true, data: { status: session.status, verified: true } })
  } catch (err) {
    return next(err)
  }
})

// ── Resend Email OTP ─────────────────────────────────────────────────────────
router.post('/onboarding/:sessionId/resend-otp', publicWriteLimiter, async (req, res, next) => {
  try {
    const session = await verifyOnboardingSession(req, res)
    if (!session) return
    if (session.emailVerification?.verifiedAt) {
      return res.json({ success: true, data: { status: session.status, verified: true } })
    }
    const otp = String(crypto.randomInt(100000, 999999))
    session.emailVerification.otpHash = sha256(otp)
    session.emailVerification.expiresAt = new Date(Date.now() + 15 * 60 * 1000)
    session.emailVerification.attempts = 0
    await session.save()

    await sendEmailOtp({
      to: session.adminInfo.email,
      otp,
      hospitalName: `${session.hospitalInfo.name} — Careflow HMS Onboarding`,
      expiryMinutes: 15,
      idempotencyKey: `onb-otp-${session.sessionId}-${Date.now()}`,
    }).catch(() => {})

    return res.json({ success: true, data: { resent: true } })
  } catch (err) {
    return next(err)
  }
})

// ── Accept Terms & Disclosures ───────────────────────────────────────────────
router.post('/onboarding/:sessionId/accept-terms', publicWriteLimiter, async (req, res, next) => {
  try {
    const session = await verifyOnboardingSession(req, res)
    if (!session) return
    if (!session.emailVerification?.verifiedAt) {
      return res.status(400).json({ success: false, message: 'Please verify your email address first' })
    }
    if (!req.body?.accepted) {
      return res.status(400).json({ success: false, message: 'You must accept the Privacy Policy, Terms of Service, and Refund Policy to continue' })
    }
    session.termsAcceptance = {
      accepted: true,
      privacyVersion: '2026-12',
      termsVersion: '2026-12',
      refundVersion: '2026-12',
      acceptedAt: new Date(),
      ipAddress: String(req.ip || ''),
    }
    await session.save()
    return res.json({ success: true, data: { accepted: true, acceptedAt: session.termsAcceptance.acceptedAt } })
  } catch (err) {
    return next(err)
  }
})

// ── Initiate Payment / Trial Activation ──────────────────────────────────────
router.post('/onboarding/:sessionId/checkout', publicWriteLimiter, async (req, res, next) => {
  try {
    const session = await verifyOnboardingSession(req, res)
    if (!session) return
    if (session.status === 'active' && session.provisionedHospital) {
      return res.json({ success: true, data: { alreadyActive: true, status: 'active' } })
    }
    if (!session.emailVerification?.verifiedAt) {
      return res.status(400).json({ success: false, message: 'Email verification required before checkout' })
    }
    if (!session.termsAcceptance?.accepted) {
      return res.status(400).json({ success: false, message: 'Please accept terms and license disclosures before checkout' })
    }

    const plan = await SubscriptionPlan.findOne({
      _id: session.plan,
      publicationStatus: 'published',
      isPublic: true,
      isActive: true,
      allowDirectPurchase: true,
    }).lean()
    if (!plan) return res.status(404).json({ success: false, message: 'Selected plan is no longer available' })

    // Price change protection: require updated quote review if planVersion changed
    if (Number(plan.planVersion || 1) !== Number(session.planVersion || 1)) {
      const updatedQuote = calculatePublicQuote(plan, session.billingCycle)
      session.quoteSnapshot = updatedQuote
      session.planVersion = Number(plan.planVersion || 1)
      await session.save()
      return res.status(409).json({
        success: false,
        code: 'PLAN_PRICE_UPDATED',
        message: 'Plan pricing was updated. Please review the refreshed quote before proceeding.',
        data: { quoteSnapshot: updatedQuote },
      })
    }

    // Approved free trial path (when requested and plan offers trialDays > 0 and not one_time)
    if (req.body?.startTrial && session.billingCycle !== 'one_time' && Number(session.quoteSnapshot?.trialDays || 0) > 0) {
      const result = await provisionHospitalFromOnboarding(session.sessionId, { source: 'self_service_free_trial' })
      return res.json({
        success: true,
        data: {
          trialActivated: true,
          status: 'active',
          hospitalCode: result.hospital?.code,
          subscriptionId: result.subscription?.subscriptionId,
          invoiceNumber: result.invoice?.invoiceNumber,
        },
      })
    }

    const amountPaise = Number(session.quoteSnapshot?.totalPaise || 0)
    if (amountPaise <= 0) {
      const result = await provisionHospitalFromOnboarding(session.sessionId, { source: 'self_service_zero_due' })
      return res.json({
        success: true,
        data: {
          trialActivated: true,
          status: 'active',
          hospitalCode: result.hospital?.code,
          subscriptionId: result.subscription?.subscriptionId,
          invoiceNumber: result.invoice?.invoiceNumber,
        },
      })
    }

    const creds = resolveDigiskyCredentials()
    const canSimulate = !creds.configured && creds.mode === 'test' && isSaasSimulationAllowed()
    if (!creds.configured && !canSimulate) {
      return res.status(503).json({ success: false, message: `${creds.reason || 'DIGISKY payment gateway is not configured'} (simulated checkout is disabled in deployed environments)` })
    }

    // Idempotent reuse of existing pending order for this onboarding session
    const existingPending = await SaasPayment.findOne({
      onboardingSession: session._id,
      status: 'pending',
      amountPaise,
      gatewayMode: creds.mode,
    })
    if (existingPending?.gatewayOrderId) {
      return res.json({
        success: true,
        reused: true,
        data: {
          simulated: canSimulate,
          saasPaymentId: existingPending.saasPaymentId,
          orderId: existingPending.gatewayOrderId,
          keyId: canSimulate ? 'rzp_test_simulated' : creds.keyId,
          amount: existingPending.amountPaise,
          currency: 'INR',
        },
      })
    }

    const sp = await SaasPayment.create({
      saasPaymentId: await nextIdentifier('SPAY'),
      onboardingSession: session._id,
      paymentKind: session.billingCycle === 'one_time' ? 'one_time_license' : 'setup_and_first_cycle',
      revenueCategory: session.billingCycle === 'one_time' ? 'one_time_license' : 'recurring_subscription',
      amountPaise,
      currency: 'INR',
      status: 'pending',
      gatewayMode: creds.mode,
      gatewayKeyId: creds.keyId || '',
      description: `Careflow HMS Onboarding (${plan.publicTitle || plan.name})`,
      timeline: [{ status: 'pending', source: 'public_onboarding_checkout' }],
    })

    if (canSimulate) {
      sp.gatewayOrderId = `order_onb_sim_${crypto.randomUUID()}`
      await sp.save()
      session.status = 'payment_pending'
      session.gatewayMode = creds.mode
      session.razorpayOrderId = sp.gatewayOrderId
      await session.save()
      return res.status(201).json({
        success: true,
        data: {
          simulated: true,
          saasPaymentId: sp.saasPaymentId,
          orderId: sp.gatewayOrderId,
          keyId: 'rzp_test_simulated',
          amount: sp.amountPaise,
          currency: 'INR',
        },
      })
    }

    const { order, keyId } = await createDigiskyOrder(sp, { invoiceNumber: session.sessionId })
    sp.gatewayOrderId = order.id
    sp.gatewayKeyId = keyId
    await sp.save()

    session.status = 'payment_pending'
    session.gatewayMode = creds.mode
    session.razorpayOrderId = order.id
    await session.save()

    return res.status(201).json({
      success: true,
      data: {
        simulated: false,
        saasPaymentId: sp.saasPaymentId,
        orderId: order.id,
        keyId,
        amount: sp.amountPaise,
        currency: 'INR',
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Verify Payment & Provision Hospital ──────────────────────────────────────
router.post('/onboarding/:sessionId/verify-payment', publicWriteLimiter, async (req, res, next) => {
  try {
    const session = await verifyOnboardingSession(req, res)
    if (!session) return

    if (session.status === 'active' && session.provisionedHospital) {
      const hosp = await Hospital.findById(session.provisionedHospital).select('code name').lean()
      return res.json({
        success: true,
        alreadyProvisioned: true,
        data: { status: 'active', hospitalCode: hosp?.code, hospitalName: hosp?.name },
      })
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, simulatedSaasPaymentId } = req.body || {}
    let sp = null
    let gwPayId = razorpay_payment_id

    let verifiedMethod = 'razorpay_checkout'
    if (simulatedSaasPaymentId) {
      if (!isSaasSimulationAllowed()) {
        return res.status(403).json({ success: false, message: 'Simulated onboarding checkout is disabled in this environment' })
      }
      sp = await SaasPayment.findOne({ saasPaymentId: simulatedSaasPaymentId, onboardingSession: session._id })
      if (!sp || !sp.gatewayOrderId?.startsWith('order_onb_sim_')) {
        return res.status(404).json({ success: false, message: 'Simulated onboarding payment not found' })
      }
      gwPayId = `pay_onb_sim_${crypto.randomUUID()}`
      verifiedMethod = 'simulated_test'
    } else {
      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        return res.status(400).json({ success: false, message: 'Missing Razorpay payment verification fields' })
      }
      sp = await SaasPayment.findOne({ gatewayOrderId: razorpay_order_id, onboardingSession: session._id })
      if (!sp) return res.status(404).json({ success: false, message: 'Onboarding payment order not found' })
      const verified = await verifyAndFetchDigiskyPayment({
        orderId: sp.gatewayOrderId,
        paymentId: razorpay_payment_id,
        signature: razorpay_signature,
        mode: sp.gatewayMode,
        expectedAmountPaise: sp.amountPaise,
        expectedCurrency: sp.currency,
        expectedKeyId: sp.gatewayKeyId,
      })
      if (!verified.ok) {
        session.status = 'payment_failed'
        await session.save()
        return res.status(verified.status).json({ success: false, message: verified.message })
      }
      verifiedMethod = verified.gwPayment?.method || 'razorpay_checkout'
    }

    // Atomic capture claim
    const captured = await SaasPayment.findOneAndUpdate(
      { _id: sp._id, status: { $in: ['created', 'pending', 'authorized'] } },
      {
        $set: {
          status: 'captured',
          gatewayPaymentId: gwPayId,
          paymentMethod: verifiedMethod,
          capturedAt: new Date(),
        },
        $push: { timeline: { status: 'captured', source: 'public_onboarding_verify' } },
      },
      { returnDocument: 'after' }
    )

    const paymentDoc = captured || await SaasPayment.findById(sp._id)
    session.status = 'payment_verified'
    session.razorpayPaymentId = paymentDoc.gatewayPaymentId
    await session.save()

    const result = await provisionHospitalFromOnboarding(session.sessionId, {
      paymentDoc,
      source: 'public_onboarding_verify',
    })

    return res.json({
      success: true,
      data: {
        status: 'active',
        hospitalCode: result.hospital?.code,
        hospitalName: result.hospital?.name,
        adminEmail: session.adminInfo.email,
        subscriptionId: result.subscription?.subscriptionId,
        invoiceNumber: result.invoice?.invoiceNumber,
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Safe Session Status / Resume ─────────────────────────────────────────────
router.get('/onboarding/:sessionId', publicReadLimiter, async (req, res, next) => {
  try {
    const session = await verifyOnboardingSession(req, res)
    if (!session) return
    const hosp = session.provisionedHospital
      ? await Hospital.findById(session.provisionedHospital).select('name code').lean()
      : null
    return res.json({
      success: true,
      data: {
        sessionId: session.sessionId,
        status: session.status,
        billingCycle: session.billingCycle,
        licensingModel: session.licensingModel,
        quoteSnapshot: session.quoteSnapshot,
        hospitalInfo: session.hospitalInfo,
        emailVerified: Boolean(session.emailVerification?.verifiedAt),
        termsAccepted: Boolean(session.termsAcceptance?.accepted),
        provisionedHospital: hosp,
        failureReason: session.failureReason || '',
      },
    })
  } catch (err) {
    return next(err)
  }
})

module.exports = router

