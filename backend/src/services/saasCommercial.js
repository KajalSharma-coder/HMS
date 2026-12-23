const crypto = require('node:crypto')
const mongoose = require('mongoose')
const bcrypt = require('bcryptjs')
const {
  SubscriptionPlan,
  HospitalSubscription,
  SaasInvoice,
  SaasPayment,
  SaasLifecycleEvent,
} = require('../models/SaasBilling')
const { SaasOnboardingSession } = require('../models/SaasCommercial')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const { nextIdentifier, nextCounter } = require('./sequence')
const { createTextPdf } = require('../utils/pdf')
const { getSellerIdentity, resolveDigiskyCredentials } = require('./saasBilling')
const { sendEmailMessage } = require('./notificationProviders')

function isProdEnvironment() {
  return process.env.NODE_ENV === 'production' && String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase() === 'production'
}

function buildPlanSnapshot(plan) {
  if (!plan) return null
  return {
    planCode: plan.planCode,
    name: plan.name,
    publicTitle: plan.publicTitle || plan.name,
    licensingModel: plan.licensingModel || 'subscription',
    planVersion: Number(plan.planVersion || 1),
    monthlyPaise: Number(plan.billingCycles?.monthlyPaise || 0),
    yearlyPaise: Number(plan.billingCycles?.yearlyPaise || 0),
    oneTimePaise: Number(plan.oneTimePaise || 0),
    setupFeePaise: Number(plan.setupFeePaise || 0),
    implementationFeePaise: Number(plan.implementationFeePaise || 0),
    annualAmcPaise: Number(plan.annualAmcPaise || 0),
    gstRatePercent: Number(plan.gstRatePercent ?? 18),
    graceDays: Number(plan.graceDays ?? 7),
    limits: {
      maxUsers: Number(plan.limits?.maxUsers ?? 25),
      maxDoctors: Number(plan.limits?.maxDoctors ?? 10),
      maxBeds: Number(plan.limits?.maxBeds ?? 50),
      maxStorageBytes: Number(plan.limits?.maxStorageBytes ?? (5 * 1024 * 1024 * 1024)),
    },
    enabledModules: Array.isArray(plan.enabledModules) ? [...plan.enabledModules] : [],
  }
}

function buildPublicPlanProjection(plan) {
  const monthlyPaise = Number(plan.billingCycles?.monthlyPaise || 0)
  const yearlyPaise = Number(plan.billingCycles?.yearlyPaise || 0)
  const annualBaseline = monthlyPaise * 12
  const annualSavingsPaise = monthlyPaise > 0 && yearlyPaise > 0 && annualBaseline > yearlyPaise ? annualBaseline - yearlyPaise : 0
  const annualSavingsPercent = annualBaseline > 0 && annualSavingsPaise > 0 ? Math.round((annualSavingsPaise / annualBaseline) * 100) : 0

  const supportedCycles = Array.isArray(plan.supportedBillingCycles) && plan.supportedBillingCycles.length
    ? plan.supportedBillingCycles
    : [
        ...(monthlyPaise > 0 ? ['monthly'] : []),
        ...(yearlyPaise > 0 ? ['yearly'] : []),
        ...(Number(plan.oneTimePaise || 0) > 0 ? ['one_time'] : []),
      ]

  return {
    id: String(plan._id),
    planCode: plan.planCode,
    planVersion: Number(plan.planVersion || 1),
    name: plan.publicTitle || plan.name,
    shortDescription: plan.description || '',
    detailedDescription: plan.detailedDescription || '',
    targetCategory: plan.targetCategory || '',
    licensingModel: plan.licensingModel || 'subscription',
    supportedBillingCycles: supportedCycles,
    pricing: {
      currency: 'INR',
      monthlyPaise,
      yearlyPaise,
      oneTimePaise: Number(plan.oneTimePaise || 0),
      setupFeePaise: Number(plan.setupFeePaise || 0),
      implementationFeePaise: Number(plan.implementationFeePaise || 0),
      annualAmcPaise: Number(plan.annualAmcPaise || 0),
      annualSavingsPaise,
      annualSavingsPercent,
      gstRatePercent: Number(plan.gstRatePercent ?? 18),
      gstLabel: plan.gstLabel || 'GST',
      hsnSacCode: plan.hsnSacCode || '998314',
    },
    trialDays: Number(plan.trialDays ?? 0),
    limits: {
      maxUsers: Number(plan.limits?.maxUsers ?? 25),
      maxDoctors: Number(plan.limits?.maxDoctors ?? 10),
      maxBeds: Number(plan.limits?.maxBeds ?? 50),
      maxStorageBytes: Number(plan.limits?.maxStorageBytes ?? 0),
    },
    enabledModules: Array.isArray(plan.enabledModules) ? plan.enabledModules : [],
    publicFeatures: Array.isArray(plan.publicFeatures) ? plan.publicFeatures : [],
    includedServices: Array.isArray(plan.includedServices) ? plan.includedServices : [],
    supportLevel: plan.supportLevel || 'Standard Business Support',
    updatePolicy: plan.updatePolicy || '',
    displayOrder: Number(plan.displayOrder ?? 100),
    isRecommended: Boolean(plan.isRecommended),
    allowDirectPurchase: Boolean(plan.allowDirectPurchase),
    allowContactSales: plan.allowContactSales !== false,
  }
}

function calculatePublicQuote(plan, billingCycle = 'monthly') {
  const cycle = ['monthly', 'yearly', 'one_time', 'fixed_term'].includes(billingCycle) ? billingCycle : 'monthly'
  const recurringPaise = cycle === 'one_time'
    ? Number(plan.oneTimePaise || 0)
    : cycle === 'yearly'
      ? Number(plan.billingCycles?.yearlyPaise || 0)
      : Number(plan.billingCycles?.monthlyPaise || 0)
  const setupFeePaise = Number(plan.setupFeePaise || 0)
  const implementationFeePaise = cycle === 'one_time' ? Number(plan.implementationFeePaise || 0) : 0
  const subtotalPaise = recurringPaise + setupFeePaise + implementationFeePaise
  const discountPaise = 0
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise)
  const gstRatePercent = Number(plan.gstRatePercent ?? 18)
  const totalTaxPaise = Math.round(taxablePaise * (gstRatePercent / 100))
  const totalPaise = taxablePaise + totalTaxPaise

  return {
    billingCycle: cycle,
    recurringPaise,
    setupFeePaise,
    implementationFeePaise,
    subtotalPaise,
    discountPaise,
    taxablePaise,
    gstRatePercent,
    totalTaxPaise,
    totalPaise,
    trialDays: cycle === 'one_time' ? 0 : Number(plan.trialDays || 0),
    currency: 'INR',
    quotedAt: new Date(),
  }
}

function formatInr(paise) {
  return `INR ${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function createQuotationPdf(quotation) {
  const seller = getSellerIdentity()
  const cust = quotation.customerSnapshot || {}
  const lines = [
    `Quotation Number: ${quotation.quotationNumber}`,
    `Status: ${String(quotation.status || '').toUpperCase()} | Valid Until: ${new Date(quotation.validUntil).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    `Prepared By: ${seller.legalName} (${seller.tradeName})`,
    ...(seller.gstin ? [`Seller GSTIN: ${seller.gstin}`] : ['Seller GSTIN: Not configured']),
    `Seller Contact: ${seller.email}${seller.phone ? ` | ${seller.phone}` : ''}`,
    `Customer: ${cust.hospitalName || 'Hospital'}${cust.contactName ? ` (Attn: ${cust.contactName})` : ''}`,
    ...(cust.email ? [`Customer Email: ${cust.email}`] : []),
    `Licensing Model: ${String(quotation.licensingModel || '').replace(/_/g, ' ').toUpperCase()}`,
    `Limits: ${quotation.limits?.maxDoctors ?? 10} Doctors | ${quotation.limits?.maxUsers ?? 25} Staff | ${quotation.limits?.maxBeds ?? 50} Beds`,
    `Modules: ${(quotation.selectedModules || []).join(', ') || 'Standard HMS Modules'}`,
    '--- Commercial Summary ---',
    `Software License Amount: ${formatInr(quotation.softwareAmountPaise)}`,
    ...(quotation.setupFeePaise > 0 ? [`Setup Fee: ${formatInr(quotation.setupFeePaise)}`] : []),
    ...(quotation.implementationFeePaise > 0 ? [`Implementation Fee: ${formatInr(quotation.implementationFeePaise)}`] : []),
    ...(quotation.discountPaise > 0 ? [`Negotiated Discount: -${formatInr(quotation.discountPaise)}`] : []),
    `Taxable Value: ${formatInr(quotation.taxablePaise)}`,
    `GST (${quotation.gstRatePercent || 0}%): ${formatInr(quotation.totalTaxPaise)}`,
    `Total Quotation Value: ${formatInr(quotation.totalPaise)}`,
    ...(quotation.advanceRequiredPaise > 0 ? [`Advance Required: ${formatInr(quotation.advanceRequiredPaise)}`] : []),
    '--- Contractual & Service Terms ---',
    `Hosting: ${quotation.hostingTerms || 'As agreed'}`,
    `Support: ${quotation.supportTerms || 'As agreed'}`,
    `AMC: ${quotation.amcTerms || 'Optional separate agreement'}`,
    `Conditions: ${quotation.specialConditions || 'Usage license only; IP and source code remain with DIGISKY.'}`,
  ]
  return createTextPdf(`${seller.legalName} — Careflow HMS Commercial Quotation`, lines)
}

async function generateUniqueHospitalCode(hospitalName) {
  const base = String(hospitalName || 'HOSP')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6) || 'HOSP'
  for (let i = 0; i < 6; i += 1) {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase()
    const code = `${base}-${suffix}`
    const exists = await Hospital.exists({ code })
    if (!exists) return code
  }
  return `CF-${Date.now().toString(36).toUpperCase()}`
}

function buildModuleMap(enabledModules = []) {
  const map = {}
  for (const m of enabledModules) {
    const key = String(m || '').trim()
    if (key) map[key] = true
  }
  return map
}

async function provisionHospitalFromOnboarding(sessionId, { paymentDoc = null, source = 'self_service_onboarding' } = {}) {
  // Atomic claim prevents concurrent duplicate provisioning
  const claimed = await SaasOnboardingSession.findOneAndUpdate(
    {
      sessionId,
      status: { $in: ['verified', 'payment_verified', 'failed_provisioning'] },
    },
    { $set: { status: 'provisioning', failureReason: '' } },
    { returnDocument: 'after' }
  ).select('+adminInfo.passwordHash')

  if (!claimed) {
    const current = await SaasOnboardingSession.findOne({ sessionId }).lean()
    if (current?.status === 'active' && current.provisionedHospital) {
      return {
        alreadyProvisioned: true,
        session: current,
      }
    }
    throw new Error('Onboarding session is not eligible for provisioning or is already in progress')
  }

  try {
    if (claimed.provisionedHospital) {
      claimed.status = 'active'
      await claimed.save()
      return { alreadyProvisioned: true, session: claimed }
    }

    const [dupHospital, dupUser, plan] = await Promise.all([
      Hospital.findOne({ email: claimed.hospitalInfo.email }).lean(),
      User.findOne({ email: claimed.adminInfo.email }).lean(),
      SubscriptionPlan.findById(claimed.plan),
    ])

    if (dupHospital || dupUser) {
      claimed.status = 'failed_provisioning'
      claimed.failureReason = 'A hospital or administrator account with this email already exists. Please sign in to your existing account.'
      claimed.retryCount = Number(claimed.retryCount || 0) + 1
      await claimed.save()
      throw new Error(claimed.failureReason)
    }

    if (!plan) {
      throw new Error('Selected subscription plan no longer exists')
    }

    const now = new Date()
    const isPerpetual = claimed.licensingModel === 'lifetime_perpetual' || claimed.billingCycle === 'one_time'
    const trialDays = !paymentDoc && !isPerpetual ? Number(claimed.quoteSnapshot?.trialDays || 0) : 0
    const trialEndAt = trialDays > 0 ? new Date(now.getTime() + trialDays * 86400_000) : null
    const periodEnd = isPerpetual
      ? null
      : (trialEndAt || new Date(now.getTime() + (claimed.billingCycle === 'yearly' ? 365 : 30) * 86400_000))

    const code = await generateUniqueHospitalCode(claimed.hospitalInfo.name)
    const creds = resolveDigiskyCredentials()

    const hospital = await Hospital.create({
      name: claimed.hospitalInfo.name,
      code,
      email: claimed.hospitalInfo.email,
      phone: claimed.hospitalInfo.phone,
      address: `${claimed.hospitalInfo.address}, ${claimed.hospitalInfo.city}, ${claimed.hospitalInfo.state} - ${claimed.hospitalInfo.pinCode}`,
      isActive: true,
      settings: {
        modules: buildModuleMap(plan.enabledModules),
        branding: { displayName: claimed.hospitalInfo.name },
      },
    })

    // User schema pre-save hashes password if modified; insert directly or use a temporary password then update passwordHash
    const adminUser = new User({
      name: claimed.adminInfo.name,
      email: claimed.adminInfo.email,
      phone: claimed.adminInfo.phone,
      password: crypto.randomBytes(16).toString('hex'),
      role: 'hospital_admin',
      hospital: hospital._id,
      isActive: true,
    })
    await adminUser.save()
    await User.updateOne({ _id: adminUser._id }, { $set: { password: claimed.adminInfo.passwordHash } })

    const sub = await HospitalSubscription.create({
      subscriptionId: await nextIdentifier('SUB'),
      hospital: hospital._id,
      plan: plan._id,
      billingCycle: claimed.billingCycle,
      licenseType: isPerpetual ? 'lifetime_perpetual' : 'subscription',
      isPerpetual,
      licenseEffectiveAt: now,
      licenseExpiresAt: null,
      planSnapshot: buildPlanSnapshot(plan),
      status: trialDays > 0 ? 'trialing' : 'active',
      gatewayMode: creds.mode,
      trialStartAt: trialDays > 0 ? now : null,
      trialEndAt,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      nextRenewalAt: isPerpetual ? null : periodEnd,
      setupFeePaid: Boolean(paymentDoc),
      lastPaymentAt: paymentDoc ? now : null,
      contractDetails: isPerpetual
        ? {
            oneTimePurchasePaise: Number(plan.oneTimePaise || 0),
            implementationFeePaise: Number(plan.implementationFeePaise || 0),
            hostingResponsibility: 'digisky_managed',
            supportDurationMonths: 12,
            updateEligibility: plan.updatePolicy || 'Minor & security updates during active support/AMC',
            sourceCodeTransferred: false,
            activatedAt: now,
          }
        : undefined,
    })

    const month = now.getMonth() + 1
    const fy = month >= 4 ? `${now.getFullYear()}-${now.getFullYear() + 1}` : `${now.getFullYear() - 1}-${now.getFullYear()}`
    const invSeq = await nextCounter(`digisky-saas-inv-${fy}`)
    const invoiceNumber = `DIGI/${fy}/${String(invSeq).padStart(6, '0')}`
    const quote = claimed.quoteSnapshot || {}
    const totalPaise = Number(quote.totalPaise || 0)
    const paidPaise = paymentDoc ? Math.min(totalPaise, Number(paymentDoc.amountPaise || 0)) : 0
    const balancePaise = Math.max(0, totalPaise - paidPaise)

    const invoice = await SaasInvoice.create({
      invoiceNumber,
      hospital: hospital._id,
      subscription: sub._id,
      financialYear: fy,
      currency: 'INR',
      periodStart: now,
      periodEnd,
      lineItems: [
        ...(Number(quote.recurringPaise || 0) > 0
          ? [{
              description: `${plan.publicTitle || plan.name} (${isPerpetual ? 'Perpetual Software License' : `${claimed.billingCycle} subscription`})`,
              hsnSac: plan.hsnSacCode || '998314',
              quantity: 1,
              unitPaise: Number(quote.recurringPaise),
              amountPaise: Number(quote.recurringPaise),
            }]
          : []),
        ...(Number(quote.setupFeePaise || 0) > 0
          ? [{
              description: 'One-time setup & onboarding charge',
              hsnSac: plan.hsnSacCode || '998314',
              quantity: 1,
              unitPaise: Number(quote.setupFeePaise),
              amountPaise: Number(quote.setupFeePaise),
            }]
          : []),
        ...(Number(quote.implementationFeePaise || 0) > 0
          ? [{
              description: 'Implementation & deployment charge',
              hsnSac: plan.hsnSacCode || '998314',
              quantity: 1,
              unitPaise: Number(quote.implementationFeePaise),
              amountPaise: Number(quote.implementationFeePaise),
            }]
          : []),
      ],
      subtotalPaise: Number(quote.subtotalPaise || 0),
      discountPaise: Number(quote.discountPaise || 0),
      taxablePaise: Number(quote.taxablePaise || 0),
      gstRatePercent: Number(quote.gstRatePercent ?? 18),
      totalTaxPaise: Number(quote.totalTaxPaise || 0),
      totalPaise,
      amountPaidPaise: paidPaise,
      balancePaise,
      status: balancePaise === 0 ? 'paid' : 'issued',
      revenueCategory: isPerpetual ? 'one_time_license' : 'recurring_subscription',
      sellerSnapshot: getSellerIdentity(),
      buyerSnapshot: {
        hospitalName: hospital.name,
        hospitalCode: hospital.code,
        address: hospital.address,
        email: hospital.email,
        phone: hospital.phone,
        gstin: claimed.hospitalInfo.gstin || '',
      },
      paidAt: balancePaise === 0 ? now : null,
      saasPayment: paymentDoc?._id || null,
    })

    if (paymentDoc) {
      await SaasPayment.updateOne(
        { _id: paymentDoc._id },
        { $set: { hospital: hospital._id, subscription: sub._id, saasInvoice: invoice._id } }
      )
    }

    await SaasLifecycleEvent.create({
      hospital: hospital._id,
      subscription: sub._id,
      eventType: 'saas.hospital.self_service_provisioned',
      actorRole: 'system',
      source,
      summary: `Provisioned ${hospital.name} (${hospital.code}) via ${plan.planCode} (${claimed.billingCycle})`,
      metadata: { sessionId: claimed.sessionId, invoiceNumber: invoice.invoiceNumber },
    })

    claimed.status = 'active'
    claimed.provisionedHospital = hospital._id
    claimed.provisionedUser = adminUser._id
    claimed.provisionedSubscription = sub._id
    claimed.provisionedInvoice = invoice._id
    claimed.provisionedPayment = paymentDoc?._id || null
    await claimed.save()

    // Non-blocking welcome email (never includes password)
    sendEmailMessage({
      to: adminUser.email,
      subject: `Welcome to Careflow HMS — ${hospital.name} Workspace Active`,
      text: `Hello ${adminUser.name},\n\nYour hospital workspace for ${hospital.name} (${hospital.code}) is now active under ${plan.publicTitle || plan.name}.\nInvoice: ${invoice.invoiceNumber}\nSign in at your Careflow HMS portal using your registered email address.\n\nRegards,\nDIGISKY — Careflow HMS`,
      html: `<p>Hello ${adminUser.name},</p><p>Your hospital workspace for <strong>${hospital.name}</strong> (<code>${hospital.code}</code>) is now active under <strong>${plan.publicTitle || plan.name}</strong>.</p><p>Invoice Reference: <strong>${invoice.invoiceNumber}</strong></p><p>Please sign in using your registered email address and the password you set during registration.</p><p>Regards,<br/>DIGISKY — Careflow HMS</p>`,
    }).catch(() => {})

    return {
      alreadyProvisioned: false,
      session: claimed,
      hospital,
      adminUser: { _id: adminUser._id, name: adminUser.name, email: adminUser.email, role: adminUser.role },
      subscription: sub,
      invoice,
    }
  } catch (err) {
    await SaasOnboardingSession.updateOne(
      { _id: claimed._id, status: 'provisioning' },
      {
        $set: { status: 'failed_provisioning', failureReason: String(err.message || 'Provisioning failed').slice(0, 500) },
        $inc: { retryCount: 1 },
      }
    )
    throw err
  }
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), 10)
}

module.exports = {
  isProdEnvironment,
  buildPlanSnapshot,
  buildPublicPlanProjection,
  calculatePublicQuote,
  createQuotationPdf,
  generateUniqueHospitalCode,
  buildModuleMap,
  provisionHospitalFromOnboarding,
  hashPassword,
}
