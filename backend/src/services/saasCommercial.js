const crypto = require('node:crypto')
const mongoose = require('mongoose')
const bcrypt = require('bcryptjs')
const PDFDocument = require('pdfkit')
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
const { getSellerIdentity, resolveDigiskyCredentials, addBillingPeriod } = require('./saasBilling')
const { sendEmailMessage } = require('./notificationProviders')
const { notifySaasPaymentCaptured } = require('./paymentNotifications')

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
    quarterlyPaise: Number(plan.billingCycles?.quarterlyPaise || 0),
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
  const quarterlyPaise = Number(plan.billingCycles?.quarterlyPaise || 0)
  const yearlyPaise = Number(plan.billingCycles?.yearlyPaise || 0)
  const quarterlyBaseline = monthlyPaise * 3
  const quarterlySavingsPaise = monthlyPaise > 0 && quarterlyPaise > 0 && quarterlyBaseline > quarterlyPaise ? quarterlyBaseline - quarterlyPaise : 0
  const quarterlySavingsPercent = quarterlyBaseline > 0 && quarterlySavingsPaise > 0 ? Math.round((quarterlySavingsPaise / quarterlyBaseline) * 100) : 0
  const annualBaseline = monthlyPaise * 12
  const annualSavingsPaise = monthlyPaise > 0 && yearlyPaise > 0 && annualBaseline > yearlyPaise ? annualBaseline - yearlyPaise : 0
  const annualSavingsPercent = annualBaseline > 0 && annualSavingsPaise > 0 ? Math.round((annualSavingsPaise / annualBaseline) * 100) : 0

  const supportedCycles = Array.isArray(plan.supportedBillingCycles) && plan.supportedBillingCycles.length
    ? plan.supportedBillingCycles
    : [
        ...(monthlyPaise > 0 ? ['monthly'] : []),
        ...(quarterlyPaise > 0 ? ['quarterly'] : []),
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
      quarterlyPaise,
      yearlyPaise,
      oneTimePaise: Number(plan.oneTimePaise || 0),
      setupFeePaise: Number(plan.setupFeePaise || 0),
      implementationFeePaise: Number(plan.implementationFeePaise || 0),
      annualAmcPaise: Number(plan.annualAmcPaise || 0),
      quarterlySavingsPaise,
      quarterlySavingsPercent,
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
  const cycle = ['monthly', 'quarterly', 'yearly', 'one_time', 'fixed_term'].includes(billingCycle) ? billingCycle : 'monthly'
  const recurringPaise = cycle === 'one_time'
    ? Number(plan.oneTimePaise || 0)
    : cycle === 'yearly'
      ? Number(plan.billingCycles?.yearlyPaise || 0)
      : cycle === 'quarterly'
        ? Number(plan.billingCycles?.quarterlyPaise || 0)
        : Number(plan.billingCycles?.monthlyPaise || 0)
  const setupFeePaise = Number(plan.setupFeePaise || 0)
  const implementationFeePaise = cycle === 'one_time' ? Number(plan.implementationFeePaise || 0) : 0
  const subtotalPaise = recurringPaise + setupFeePaise + implementationFeePaise
  const discountPaise = 0
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise)
  const gstRatePercent = Number(plan.gstRatePercent ?? 18)
  const totalTaxPaise = Math.round(taxablePaise * (gstRatePercent / 100))
  const totalPaise = taxablePaise + totalTaxPaise
  const renewalBasePaise = cycle === 'one_time' ? 0 : recurringPaise
  const renewalGstPaise = Math.round(renewalBasePaise * (gstRatePercent / 100))
  const renewalTotalPaise = renewalBasePaise + renewalGstPaise
  const now = new Date()
  const nextRenewalAt = cycle === 'one_time' ? null : addBillingPeriod(now, cycle)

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
    renewalBasePaise,
    renewalGstPaise,
    renewalTotalPaise,
    nextRenewalAt,
    trialDays: cycle === 'one_time' ? 0 : Number(plan.trialDays || 0),
    currency: 'INR',
    quotedAt: now,
  }
}

function formatInr(paise) {
  return `INR ${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function validateHospitalName(name) {
  const clean = String(name || '').trim()
  if (clean.length < 2) return { valid: false, message: 'Hospital name must be at least 2 characters.' }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { valid: false, message: 'Hospital name cannot be an email address. Enter the registered hospital name.' }
  }
  return { valid: true, value: clean }
}

function calculateQuotationBreakdown(input = {}) {
  const softwareAmountPaise = Math.max(0, Math.round(Number(input.softwareAmountPaise || 0)))
  const setupFeePaise = Math.max(0, Math.round(Number(input.setupFeePaise || 0)))
  const implementationFeePaise = Math.max(0, Math.round(Number(input.implementationFeePaise || 0)))
  const additionalCharges = Array.isArray(input.additionalCharges)
    ? input.additionalCharges
        .filter((c) => String(c?.description || '').trim() && Number(c?.amountPaise || 0) >= 0)
        .map((c) => ({
          description: String(c.description).trim().slice(0, 160),
          amountPaise: Math.max(0, Math.round(Number(c.amountPaise || 0))),
        }))
    : []
  const additionalTotalPaise = additionalCharges.reduce((s, c) => s + c.amountPaise, 0)
  const subtotalPaise = softwareAmountPaise + setupFeePaise + implementationFeePaise + additionalTotalPaise

  const discountType = input.discountType === 'percent' ? 'percent' : 'flat'
  const rawDiscountVal = Math.max(0, Number(input.discountValue ?? input.discountPaise ?? 0))
  const computedDiscount = discountType === 'percent'
    ? Math.round(subtotalPaise * (Math.min(100, rawDiscountVal) / 100))
    : Math.round(rawDiscountVal)
  const discountPaise = Math.min(subtotalPaise, Math.max(0, computedDiscount))
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise)

  const taxEnabled = input.taxEnabled !== false
  const gstRatePercent = taxEnabled ? Math.max(0, Math.min(28, Number(input.gstRatePercent ?? 0))) : 0
  const totalTaxPaise = Math.round(taxablePaise * (gstRatePercent / 100))
  const totalPaise = taxablePaise + totalTaxPaise

  const advanceRequiredPaise = Math.max(0, Math.round(Number(input.advanceRequiredPaise || 0)))
  if (advanceRequiredPaise > totalPaise) {
    throw Object.assign(new Error('Advance required cannot exceed the total quotation amount'), { status: 400 })
  }
  const remainingPayablePaise = Math.max(0, totalPaise - advanceRequiredPaise)

  const installmentPlan = Array.isArray(input.installmentPlan)
    ? input.installmentPlan
        .filter((i) => Number(i?.amountPaise || 0) > 0)
        .map((i, idx) => ({
          label: String(i.label || `Installment ${idx + 1}`).trim().slice(0, 120),
          dueDate: i.dueDate ? new Date(i.dueDate) : null,
          amountPaise: Math.max(1, Math.round(Number(i.amountPaise || 0))),
        }))
    : []
  const installmentSum = installmentPlan.reduce((s, i) => s + i.amountPaise, 0)
  if (installmentPlan.length > 0 && installmentSum > totalPaise) {
    throw Object.assign(new Error('Total installment schedule cannot exceed the quotation total'), { status: 400 })
  }

  return {
    softwareAmountPaise,
    setupFeePaise,
    implementationFeePaise,
    additionalCharges,
    additionalTotalPaise,
    subtotalPaise,
    discountType,
    discountValue: rawDiscountVal,
    discountPaise,
    taxablePaise,
    taxEnabled,
    gstRatePercent,
    totalTaxPaise,
    totalPaise,
    advanceRequiredPaise,
    remainingPayablePaise,
    installmentPlan,
  }
}

function createQuotationPdf(quotation) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 36, bottom: 18, left: 40, right: 40 }, bufferPages: true })
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const seller = getSellerIdentity()
    const cust = quotation.customerSnapshot || {}
    const PAGE_W = doc.page.width
    const CONTENT_W = PAGE_W - 80
    const BOTTOM_LIMIT = doc.page.height - 54
    const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : 'N/A')

    const drawHeader = (isCont = false) => {
      doc.rect(0, 0, PAGE_W, isCont ? 52 : 82).fill('#0b1525')
      if (!isCont) {
        doc.roundedRect(40, 20, 32, 32, 7).fill('#087f8c')
        doc.lineWidth(2).strokeColor('#ffffff')
          .moveTo(46, 36).lineTo(51, 36).lineTo(54, 28).lineTo(58, 44).lineTo(61, 36).lineTo(66, 36).stroke()
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16)
          .text(`${seller.tradeName} - Commercial Quotation`, 82, 22, { lineBreak: false })
        doc.fillColor('#94a3b8').font('Helvetica').fontSize(9)
          .text(`Issued by ${seller.legalName} | ${seller.email} | ${seller.phone}`, 82, 43, { lineBreak: false })
        doc.fillColor('#5eead4').font('Helvetica-Bold').fontSize(10)
          .text(String(quotation.quotationNumber || ''), 380, 23, { width: 175, align: 'right', lineBreak: false })
        doc.fillColor('#cbd5e1').font('Helvetica').fontSize(8.5)
          .text(`Status: ${String(quotation.status || 'draft').toUpperCase()} | Rev ${quotation.revisionNumber || 1}`, 380, 39, { width: 175, align: 'right', lineBreak: false })
          .text(`Date: ${fmtDate(quotation.createdAt)} | Valid: ${fmtDate(quotation.validUntil)}`, 340, 52, { width: 215, align: 'right', lineBreak: false })
        return 96
      }
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11)
        .text(`${seller.tradeName} - ${quotation.quotationNumber} (Continued)`, 40, 19, { lineBreak: false })
      return 66
    }

    const drawTableHeader = (yPos) => {
      doc.rect(40, yPos, CONTENT_W, 20).fill('#0f172a')
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5)
        .text('LINE ITEM DESCRIPTION', 48, yPos + 6, { lineBreak: false })
        .text('SAC', 370, yPos + 6, { lineBreak: false })
        .text('AMOUNT (INR)', 435, yPos + 6, { width: 108, align: 'right', lineBreak: false })
      return yPos + 20
    }

    let y = drawHeader(false)
    const ensureSpace = (needed, onNewPage = null) => {
      if (y + needed <= BOTTOM_LIMIT) return
      doc.addPage()
      y = drawHeader(true)
      if (onNewPage) y = onNewPage(y)
    }

    // Seller & Customer Two-Column Cards
    doc.roundedRect(40, y, 249, 80, 6).fillAndStroke('#f8fafc', '#e2e8f0')
    doc.roundedRect(306, y, 249, 80, 6).fillAndStroke('#f8fafc', '#e2e8f0')

    doc.fillColor('#0f766e').font('Helvetica-Bold').fontSize(8).text('PREPARED BY (SELLER)', 50, y + 9)
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5).text(`${seller.legalName} (${seller.tradeName})`, 50, y + 21, { width: 229 })
    doc.fillColor('#475569').font('Helvetica').fontSize(8)
      .text(`GSTIN: ${seller.gstin || 'Pending GST Certificate Confirmation'}`, 50, y + 34, { width: 229 })
      .text(seller.address, 50, y + 46, { width: 229 })

    doc.fillColor('#0f766e').font('Helvetica-Bold').fontSize(8).text('QUOTATION FOR (CUSTOMER)', 316, y + 9)
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5).text(cust.hospitalName || 'Hospital', 316, y + 21, { width: 229 })
    doc.fillColor('#475569').font('Helvetica').fontSize(8)
      .text(`${cust.contactName ? `Attn: ${cust.contactName} | ` : ''}${cust.phone || ''}`, 316, y + 34, { width: 229 })
      .text(`${cust.email || ''}${cust.gstin ? ` | GSTIN: ${cust.gstin}` : ''}`, 316, y + 46, { width: 229 })
      .text(cust.address || '', 316, y + 58, { width: 229 })

    y += 92

    // Itemized Commercial Table
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10.5).text('Commercial Breakdown', 40, y)
    y += 15
    y = drawTableHeader(y)

    const items = [
      { desc: `${String(quotation.licensingModel || '').replace(/_/g, ' ').toUpperCase()} - Careflow HMS Software License`, amt: quotation.softwareAmountPaise },
      ...(quotation.setupFeePaise > 0 ? [{ desc: 'Initial Setup & Onboarding Fee', amt: quotation.setupFeePaise }] : []),
      ...(quotation.implementationFeePaise > 0 ? [{ desc: 'Custom Implementation & Training Fee', amt: quotation.implementationFeePaise }] : []),
      ...(quotation.additionalCharges || []).map((c) => ({ desc: c.description, amt: c.amountPaise })),
    ]

    items.forEach((it, idx) => {
      ensureSpace(22, drawTableHeader)
      doc.rect(40, y, CONTENT_W, 20).fillAndStroke(idx % 2 === 0 ? '#ffffff' : '#f8fafc', '#e2e8f0')
      doc.fillColor('#0f172a').font('Helvetica').fontSize(8.5).text(it.desc, 48, y + 6, { width: 315, lineBreak: false })
      doc.fillColor('#64748b').text('998314', 370, y + 6, { lineBreak: false })
      doc.fillColor('#0f172a').font('Helvetica-Bold').text(formatInr(it.amt), 435, y + 6, { width: 108, align: 'right', lineBreak: false })
      y += 20
    })

    // Totals Block
    ensureSpace(95)
    y += 8
    const totRows = [
      ['Subtotal', formatInr(quotation.subtotalPaise ?? (Number(quotation.taxablePaise || 0) + Number(quotation.discountPaise || 0)))],
      ...(quotation.discountPaise > 0 ? [['Discount', `-${formatInr(quotation.discountPaise)}`]] : []),
      ['Taxable Value', formatInr(quotation.taxablePaise)],
      [`GST (${quotation.gstRatePercent || 0}%)`, formatInr(quotation.totalTaxPaise)],
    ]
    totRows.forEach(([lbl, val]) => {
      doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(lbl, 340, y, { width: 95, lineBreak: false })
      doc.fillColor('#0f172a').font('Helvetica-Bold').text(val, 435, y, { width: 108, align: 'right', lineBreak: false })
      y += 14
    })

    doc.roundedRect(332, y + 2, 223, 24, 4).fill('#ecfdf5')
    doc.fillColor('#047857').font('Helvetica-Bold').fontSize(10)
      .text('GRAND TOTAL', 342, y + 8, { lineBreak: false })
      .text(formatInr(quotation.totalPaise), 435, y + 8, { width: 108, align: 'right', lineBreak: false })
    y += 30

    if (quotation.advanceRequiredPaise > 0) {
      doc.fillColor('#334155').font('Helvetica').fontSize(8.5)
        .text(`Advance Payable: ${formatInr(quotation.advanceRequiredPaise)}   |   Remaining Balance: ${formatInr(quotation.remainingPayablePaise ?? Math.max(0, Number(quotation.totalPaise || 0) - Number(quotation.advanceRequiredPaise || 0)))}`, 40, y)
      y += 14
    }

    // Installments if present
    if (quotation.installmentPlan?.length > 0) {
      ensureSpace(24)
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5).text('Installment Schedule', 40, y)
      y += 13
      quotation.installmentPlan.forEach((inst, i) => {
        ensureSpace(14)
        doc.fillColor('#334155').font('Helvetica').fontSize(8.2)
          .text(`${i + 1}. ${inst.label} - ${formatInr(inst.amountPaise)}${inst.dueDate ? ` (Due: ${fmtDate(inst.dueDate)})` : ''}`, 48, y)
        y += 12
      })
      y += 4
    }

    // License Limits, Modules & Terms
    const storageGb = ((quotation.limits?.maxStorageBytes || 0) / (1024 * 1024 * 1024)).toFixed(1)
    const detailLines = [
      `Limits: ${quotation.limits?.maxDoctors ?? 10} Doctors | ${quotation.limits?.maxUsers ?? 25} Staff | ${quotation.limits?.maxBeds ?? 50} Beds | ${storageGb} GB Cloud Storage`,
      ...(quotation.licenseConfig?.startDate ? [`License Effective: ${fmtDate(quotation.licenseConfig.startDate)}${quotation.licenseConfig?.expiryDate ? ` | Expiry: ${fmtDate(quotation.licenseConfig.expiryDate)}` : ' | Perpetual / Ongoing'}`] : []),
      `Included Modules: ${(quotation.selectedModules || []).join(', ') || 'Standard HMS Modules'}`,
      `Hosting: ${quotation.hostingTerms || 'As agreed'}`,
      `Support & Updates: ${quotation.supportTerms || 'As agreed'}${quotation.serviceConfig?.updateEligibility ? ` (${quotation.serviceConfig.updateEligibility})` : ''}`,
      `AMC: ${quotation.serviceConfig?.amcApplicable ? `Applicable (${formatInr(quotation.serviceConfig.amcAmountPaise)}/yr) - ` : ''}${quotation.amcTerms || 'Optional separate agreement'}`,
      `Conditions: ${quotation.specialConditions || 'Software usage license only; IP and source code remain with DIGISKY.'}`,
    ]
    ensureSpace(24)
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5).text('License Scope, Resource Limits & Terms', 40, y)
    y += 13
    detailLines.forEach((line) => {
      const h = doc.heightOfString(line, { width: CONTENT_W }) + 3
      ensureSpace(h)
      doc.fillColor('#334155').font('Helvetica').fontSize(8.2).text(line, 40, y, { width: CONTENT_W })
      y += h
    })

    // Natural Signature Block (no excessive gap, stays within page bounds)
    ensureSpace(58)
    y += 22
    doc.moveTo(40, y).lineTo(220, y).strokeColor('#cbd5e1').stroke()
    doc.moveTo(375, y).lineTo(555, y).strokeColor('#cbd5e1').stroke()
    doc.fillColor('#475569').font('Helvetica').fontSize(8)
      .text(`Authorized Signatory (${seller.legalName})`, 40, y + 5, { lineBreak: false })
      .text(`Customer Acceptance (${cust.hospitalName || 'Hospital'})`, 375, y + 5, { lineBreak: false })

    // Draw consistent footer across every buffered page inside printable boundary (prevents extra blank page)
    const range = doc.bufferedPageRange()
    for (let p = 0; p < range.count; p += 1) {
      doc.switchToPage(range.start + p)
      const fy = doc.page.height - 32
      doc.fillColor('#64748b').font('Helvetica').fontSize(7.5)
        .text(`Support: ${seller.supportEmail || 'support@digiskyit.com'} | Phone: ${seller.phone} | Page ${p + 1} of ${range.count}`, 40, fy, { width: CONTENT_W, align: 'center', lineBreak: false })
    }

    doc.end()
  })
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
        notifications: { enabled: true, emailEnabled: true, whatsappEnabled: false, categories: { payments: true } },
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
      const linkedPayment = await SaasPayment.findById(paymentDoc._id).lean()
      if (linkedPayment?.status === 'captured') {
        void notifySaasPaymentCaptured({
          saasPayment: linkedPayment,
          saasInvoice: invoice.toObject?.() || invoice,
          subscription: sub.toObject?.() || sub,
        })
      }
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
  validateHospitalName,
  calculateQuotationBreakdown,
  createQuotationPdf,
  generateUniqueHospitalCode,
  buildModuleMap,
  provisionHospitalFromOnboarding,
  hashPassword,
}
