const crypto = require('node:crypto')
const mongoose = require('mongoose')
const {
  SubscriptionPlan,
  HospitalSubscription,
  SaasInvoice,
  SaasPayment,
  SaasLifecycleEvent,
} = require('../models/SaasBilling')
const { SaasAgreement, SaasServiceAgreement } = require('../models/SaasCommercial')
const DigiskyPlatformGateway = require('../models/DigiskyPlatformGateway')
const { decryptGatewaySecret, maskSecret } = require('../utils/gatewayCrypto')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const Doctor = require('../models/Doctor')
const Bed = require('../models/Bed')
const StoredFile = require('../models/StoredFile')
const { nextCounter } = require('./sequence')
const { expandEffectiveModules } = require('../config/saasModules')
const { createTextPdf } = require('../utils/pdf')
const { notifySaasPaymentCaptured } = require('./paymentNotifications')

function maskKey(keyId) {
  const s = String(keyId || '').trim()
  if (!s) return 'none'
  return s.length <= 12 ? `${s.slice(0, 4)}****` : `${s.slice(0, 9)}****${s.slice(-4)}`
}

let cachedPlatformGateway = null
let cachedPlatformGatewayLoadedAt = 0

function setPlatformGatewayCache(doc) {
  cachedPlatformGateway = doc && typeof doc.toObject === 'function' ? doc.toObject() : (doc || null)
  cachedPlatformGatewayLoadedAt = Date.now()
}

async function loadPlatformGatewayCache(force = false) {
  if (!force && cachedPlatformGateway && Date.now() - cachedPlatformGatewayLoadedAt < 30_000) {
    return cachedPlatformGateway
  }
  try {
    const doc = await DigiskyPlatformGateway.findOne({ singletonKey: 'digisky_platform' }).lean()
    setPlatformGatewayCache(doc)
    return doc
  } catch {
    return cachedPlatformGateway
  }
}

function isDigiskyLiveAllowed() {
  if (process.env.NODE_ENV !== 'production') return false
  const appEnv = String(process.env.APP_ENV || '').trim().toLowerCase()
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  if (appEnv === 'staging' || deployEnv !== 'production') return false
  if (appEnv && appEnv !== 'production') return false
  const liveFlag =
    String(process.env.RAZORPAY_LIVE_ALLOWED || '').trim().toLowerCase() === 'true' ||
    String(process.env.DIGISKY_RAZORPAY_LIVE_ENABLED || '').trim().toLowerCase() === 'true'
  if (!liveFlag) return false
  const dbName = String(mongoose.connection?.name || '').trim().toLowerCase()
  if (!dbName || ['careflow_hms_staging', 'careflow_hms_dev', 'careflow_hms_phase7_test'].includes(dbName) || dbName.startsWith('careflow_hms_restorecheck_')) {
    return false
  }
  const prodDb = String(process.env.HMS_PROD_DB_NAME || 'careflow_hms_prod').trim().toLowerCase()
  return dbName === prodDb
}

function resolveDigiskyCredentials(requestedMode = null) {
  const dbGw = cachedPlatformGateway
  const dbMode = dbGw?.mode === 'live' ? 'live' : dbGw?.mode === 'test' ? 'test' : null
  const envMode = String(process.env.DIGISKY_RAZORPAY_MODE || 'test').trim().toLowerCase()
  const mode = requestedMode === 'live' ? 'live' : requestedMode === 'test' ? 'test' : (dbMode || (envMode === 'live' ? 'live' : 'test'))

  if (dbGw && dbGw.enabled === false) {
    return {
      configured: false,
      mode,
      keyId: '',
      keySecret: '',
      webhookSecret: '',
      source: 'db',
      reason: 'DIGISKY platform payment gateway is disabled by Super Admin',
    }
  }

  if (mode === 'live') {
    if (!isDigiskyLiveAllowed()) {
      return { configured: false, mode: 'live', keyId: '', keySecret: '', webhookSecret: '', reason: 'DIGISKY SaaS Live Mode is disabled in this environment' }
    }
    const slot = dbGw?.liveCredentials || {}
    if (slot.keyId && slot.encryptedKeySecret) {
      const aad = { hospitalId: 'digisky_platform', provider: 'razorpay', mode: 'live', keyVersion: Number(slot.keyVersion || 1) }
      const keySecret = decryptGatewaySecret(slot.encryptedKeySecret, aad)
      const webhookSecret = slot.encryptedWebhookSecret ? decryptGatewaySecret(slot.encryptedWebhookSecret, aad) : ''
      const configured = Boolean(String(slot.keyId).startsWith('rzp_live_') && keySecret)
      return {
        configured,
        mode: 'live',
        keyId: slot.keyId,
        keySecret,
        webhookSecret,
        source: 'db',
        reason: configured ? '' : 'DIGISKY live Razorpay credentials not configured',
      }
    }
    const keyId = String(process.env.DIGISKY_RAZORPAY_LIVE_KEY_ID || '').trim()
    const keySecret = String(process.env.DIGISKY_RAZORPAY_LIVE_KEY_SECRET || '').trim()
    const webhookSecret = String(process.env.DIGISKY_RAZORPAY_LIVE_WEBHOOK_SECRET || '').trim()
    const configured = Boolean(keyId.startsWith('rzp_live_') && keySecret)
    return { configured, mode: 'live', keyId, keySecret, webhookSecret, source: 'env', reason: configured ? '' : 'DIGISKY live Razorpay credentials not configured' }
  }

  const slot = dbGw?.testCredentials || {}
  if (slot.keyId && slot.encryptedKeySecret) {
    const aad = { hospitalId: 'digisky_platform', provider: 'razorpay', mode: 'test', keyVersion: Number(slot.keyVersion || 1) }
    const keySecret = decryptGatewaySecret(slot.encryptedKeySecret, aad)
    const webhookSecret = slot.encryptedWebhookSecret ? decryptGatewaySecret(slot.encryptedWebhookSecret, aad) : ''
    const configured = Boolean(String(slot.keyId).startsWith('rzp_test_') && keySecret)
    return {
      configured,
      mode: 'test',
      keyId: slot.keyId,
      keySecret,
      webhookSecret,
      source: 'db',
      reason: configured ? '' : 'DIGISKY test Razorpay credentials not configured',
    }
  }
  const keyId = String(process.env.DIGISKY_RAZORPAY_TEST_KEY_ID || '').trim()
  const keySecret = String(process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET || '').trim()
  const webhookSecret = String(process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET || '').trim()
  const configured = Boolean(keyId.startsWith('rzp_test_') && keySecret)
  return { configured, mode: 'test', keyId, keySecret, webhookSecret, source: 'env', reason: configured ? '' : 'DIGISKY test Razorpay credentials not configured' }
}

function sanitizePlatformGateway(doc = null, baseUrl = '') {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '')
  const testSlot = doc?.testCredentials || {}
  const liveSlot = doc?.liveCredentials || {}
  const testEnvCreds = {
    keyId: String(process.env.DIGISKY_RAZORPAY_TEST_KEY_ID || '').trim(),
    hasSecret: Boolean(process.env.DIGISKY_RAZORPAY_TEST_KEY_SECRET),
    hasWebhookSecret: Boolean(process.env.DIGISKY_RAZORPAY_TEST_WEBHOOK_SECRET),
  }
  const liveEnvCreds = {
    keyId: String(process.env.DIGISKY_RAZORPAY_LIVE_KEY_ID || '').trim(),
    hasSecret: Boolean(process.env.DIGISKY_RAZORPAY_LIVE_KEY_SECRET),
    hasWebhookSecret: Boolean(process.env.DIGISKY_RAZORPAY_LIVE_WEBHOOK_SECRET),
  }
  const activeMode = doc?.mode === 'live' ? 'live' : 'test'
  const resolved = resolveDigiskyCredentials(activeMode)
  return {
    provider: 'razorpay',
    enabled: doc ? Boolean(doc.enabled) : true,
    mode: activeMode,
    liveApproved: Boolean(doc?.liveApproved),
    liveAllowed: isDigiskyLiveAllowed(),
    configured: resolved.configured,
    source: resolved.source || (resolved.configured ? 'env' : 'unconfigured'),
    verificationStatus: doc?.verificationStatus || (resolved.configured ? 'unverified' : 'unconfigured'),
    lastVerifiedAt: doc?.lastVerifiedAt || null,
    lastVerificationError: doc?.lastVerificationError || '',
    webhookLastReceivedAt: doc?.webhookLastReceivedAt || null,
    webhookPath: '/api/v1/saas/webhook',
    webhookUrl: cleanBase ? `${cleanBase}/api/v1/saas/webhook` : '/api/v1/saas/webhook',
    testCredentials: {
      configured: Boolean((testSlot.keyId && testSlot.encryptedKeySecret) || (testEnvCreds.keyId && testEnvCreds.hasSecret)),
      keyId: testSlot.keyId || '',
      keyIdMasked: testSlot.keyIdMasked || maskSecret(testSlot.keyId || testEnvCreds.keyId),
      hasKeySecret: Boolean(testSlot.encryptedKeySecret || testEnvCreds.hasSecret),
      hasWebhookSecret: Boolean(testSlot.encryptedWebhookSecret || testEnvCreds.hasWebhookSecret),
      keyVersion: Number(testSlot.keyVersion || 1),
      updatedAt: testSlot.updatedAt || null,
    },
    liveCredentials: {
      configured: Boolean((liveSlot.keyId && liveSlot.encryptedKeySecret) || (liveEnvCreds.keyId && liveEnvCreds.hasSecret)),
      keyId: liveSlot.keyId || '',
      keyIdMasked: liveSlot.keyIdMasked || maskSecret(liveSlot.keyId || liveEnvCreds.keyId),
      hasKeySecret: Boolean(liveSlot.encryptedKeySecret || liveEnvCreds.hasSecret),
      hasWebhookSecret: Boolean(liveSlot.encryptedWebhookSecret || liveEnvCreds.hasWebhookSecret),
      keyVersion: Number(liveSlot.keyVersion || 1),
      updatedAt: liveSlot.updatedAt || null,
    },
  }
}

function verifyDigiskyCheckoutSignature(orderId, paymentId, signature, mode = 'test') {
  const { keySecret } = resolveDigiskyCredentials(mode)
  if (!keySecret) return false
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest()
  let supplied
  try { supplied = Buffer.from(signature || '', 'hex') } catch { return false }
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)
}

function verifyDigiskySubscriptionSignature(subscriptionId, paymentId, signature, mode = 'test') {
  const { keySecret } = resolveDigiskyCredentials(mode)
  if (!keySecret) return false
  const expected = crypto.createHmac('sha256', keySecret).update(`${paymentId}|${subscriptionId}`).digest()
  let supplied
  try { supplied = Buffer.from(signature || '', 'hex') } catch { return false }
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)
}

function isSaasSimulationAllowed() {
  if (process.env.NODE_ENV === 'production') return false
  if (String(process.env.RENDER || '').trim().toLowerCase() === 'true') return false
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  if (['staging', 'production', 'prod'].includes(deployEnv)) return false
  const dbName = String(mongoose.connection?.name || '').trim().toLowerCase()
  if (['careflow_hms_staging', 'careflow_hms_prod'].includes(dbName) || dbName.startsWith('careflow_hms_restorecheck_')) {
    return false
  }
  const envMode = String(process.env.DIGISKY_RAZORPAY_MODE || 'test').trim().toLowerCase()
  if (envMode === 'live') return false
  if (process.env.NODE_ENV === 'test') return true
  return String(process.env.HMS_ALLOW_TEST_SIMULATION || '').trim().toLowerCase() === 'true'
}

async function verifyAndFetchDigiskyPayment({
  orderId,
  paymentId,
  signature,
  mode = 'test',
  expectedAmountPaise,
  expectedCurrency = 'INR',
  expectedKeyId = '',
}) {
  const creds = resolveDigiskyCredentials(mode)
  if (!creds.configured) {
    return { ok: false, status: 503, message: creds.reason || 'DIGISKY Razorpay credentials not configured' }
  }
  if (expectedKeyId && expectedKeyId !== creds.keyId) {
    return { ok: false, status: 400, message: 'Gateway key mismatch for this payment order' }
  }
  if (!verifyDigiskyCheckoutSignature(orderId, paymentId, signature, creds.mode)) {
    return { ok: false, status: 400, message: 'Invalid SaaS payment signature' }
  }

  let gwPayment = null
  try {
    const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`,
      },
      signal: AbortSignal.timeout(12_000),
    })
    gwPayment = await resp.json().catch(() => null)
    if (!resp.ok || !gwPayment?.id) {
      return {
        ok: false,
        status: 502,
        message: gwPayment?.error?.description || 'Unable to verify payment with DIGISKY Razorpay gateway',
      }
    }
  } catch {
    return { ok: false, status: 502, message: 'Unable to reach DIGISKY Razorpay gateway for verification' }
  }

  if (gwPayment.id !== paymentId || gwPayment.order_id !== orderId) {
    return { ok: false, status: 400, message: 'Razorpay payment does not match this order' }
  }
  if (Number(gwPayment.amount) !== Number(expectedAmountPaise)) {
    return { ok: false, status: 400, message: 'Razorpay payment amount mismatch' }
  }
  if (String(gwPayment.currency || '').toUpperCase() !== String(expectedCurrency || 'INR').toUpperCase()) {
    return { ok: false, status: 400, message: 'Razorpay payment currency mismatch' }
  }
  if (gwPayment.status !== 'captured') {
    return { ok: false, status: 409, message: `Razorpay payment is not captured (status: ${gwPayment.status})` }
  }

  return { ok: true, gwPayment }
}

function calculateInvoiceBreakdown(plan, subscription, { includeSetupFee = false, includeImplementationFee = false, billingCycle = null } = {}) {
  const cycle = billingCycle || subscription?.billingCycle || 'monthly'
  const custom = subscription?.customPricing?.enabled ? subscription.customPricing : null
  const snap = subscription?.planSnapshot || null

  const baseRecurring = custom
    ? Number(custom.recurringPaise || 0)
    : cycle === 'one_time'
      ? Number(snap?.oneTimePaise ?? plan?.oneTimePaise ?? 0)
      : cycle === 'yearly'
        ? Number(snap?.yearlyPaise ?? plan?.billingCycles?.yearlyPaise ?? 0)
        : cycle === 'quarterly'
          ? Number(snap?.quarterlyPaise ?? plan?.billingCycles?.quarterlyPaise ?? 0)
          : Number(snap?.monthlyPaise ?? plan?.billingCycles?.monthlyPaise ?? 0)

  const setupFeePaise = includeSetupFee
    ? (custom ? Number(custom.setupFeePaise || 0) : Number(snap?.setupFeePaise ?? plan?.setupFeePaise ?? 0))
    : 0
  const implementationFeePaise = includeImplementationFee
    ? Number(subscription?.contractDetails?.implementationFeePaise ?? snap?.implementationFeePaise ?? plan?.implementationFeePaise ?? 0)
    : 0

  const lineItems = []
  if (baseRecurring > 0) {
    const label = cycle === 'one_time'
      ? `${plan?.name || 'Careflow HMS'} (Perpetual Software License)`
      : `${plan?.name || 'Careflow HMS'} (${cycle} subscription)`
    lineItems.push({
      description: label,
      hsnSac: plan?.hsnSacCode || '998314',
      quantity: 1,
      unitPaise: baseRecurring,
      amountPaise: baseRecurring,
    })
  }
  if (setupFeePaise > 0) {
    lineItems.push({
      description: 'One-time installation & onboarding charge',
      hsnSac: plan?.hsnSacCode || '998314',
      quantity: 1,
      unitPaise: setupFeePaise,
      amountPaise: setupFeePaise,
    })
  }
  if (implementationFeePaise > 0) {
    lineItems.push({
      description: 'Custom implementation & deployment charge',
      hsnSac: plan?.hsnSacCode || '998314',
      quantity: 1,
      unitPaise: implementationFeePaise,
      amountPaise: implementationFeePaise,
    })
  }

  const subtotalPaise = lineItems.reduce((sum, l) => sum + l.amountPaise, 0)
  const pctDiscount = custom?.discountPercent ? Math.round(subtotalPaise * (Number(custom.discountPercent) / 100)) : 0
  const flatDiscount = custom?.discountPaise ? Number(custom.discountPaise) : 0
  const discountPaise = Math.min(subtotalPaise, Math.max(0, pctDiscount + flatDiscount))
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise)
  const gstRatePercent = Number(plan?.gstRatePercent ?? 0)
  const totalTaxPaise = Math.round(taxablePaise * (gstRatePercent / 100))
  const totalPaise = taxablePaise + totalTaxPaise

  return {
    cycle,
    lineItems,
    subtotalPaise,
    discountPaise,
    taxablePaise,
    gstRatePercent,
    totalTaxPaise,
    totalPaise,
  }
}

function getSellerIdentity() {
  return {
    legalName: String(process.env.DIGISKY_BUSINESS_NAME || 'DIGISKY').trim(),
    tradeName: String(process.env.DIGISKY_TRADE_NAME || 'Careflow HMS').trim(),
    email: String(process.env.DIGISKY_BILLING_EMAIL || 'info@digiskyit.com').trim(),
    supportEmail: String(process.env.DIGISKY_SUPPORT_EMAIL || 'support@digiskyit.com').trim(),
    phone: String(process.env.DIGISKY_BILLING_PHONE || '+91 9119115813').trim(),
    address: String(process.env.DIGISKY_BILLING_ADDRESS || '23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan - 302033, India').trim(),
    gstin: String(process.env.DIGISKY_GSTIN || '').trim(),
  }
}

async function createSaasInvoice({ hospital, subscription, plan, includeSetupFee = false, includeImplementationFee = false, periodStart = null, periodEnd = null, billingCycle = null }) {
  const breakdown = calculateInvoiceBreakdown(plan, subscription, { includeSetupFee, includeImplementationFee, billingCycle })
  const seller = getSellerIdentity()
  const isProd = process.env.NODE_ENV === 'production' && String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase() === 'production'
  if (isProd && breakdown.totalTaxPaise > 0 && !seller.gstin) {
    throw Object.assign(new Error('DIGISKY_GSTIN must be configured before issuing production tax invoices.'), { status: 503 })
  }
  const at = new Date()
  const month = at.getMonth() + 1
  const fy = month >= 4 ? `${at.getFullYear()}-${at.getFullYear() + 1}` : `${at.getFullYear() - 1}-${at.getFullYear()}`
  const seq = await nextCounter(`digisky-saas-inv-${fy}`)
  const invoiceNumber = `DIGI/${fy}/${String(seq).padStart(6, '0')}`

  return SaasInvoice.create({
    invoiceNumber,
    hospital: hospital._id,
    subscription: subscription._id,
    financialYear: fy,
    currency: 'INR',
    periodStart: periodStart || subscription.currentPeriodStart || at,
    periodEnd: periodEnd || subscription.currentPeriodEnd || null,
    lineItems: breakdown.lineItems,
    subtotalPaise: breakdown.subtotalPaise,
    discountPaise: breakdown.discountPaise,
    taxablePaise: breakdown.taxablePaise,
    gstRatePercent: breakdown.gstRatePercent,
    totalTaxPaise: breakdown.totalTaxPaise,
    totalPaise: breakdown.totalPaise,
    amountPaidPaise: 0,
    balancePaise: breakdown.totalPaise,
    status: breakdown.totalPaise === 0 ? 'paid' : 'issued',
    sellerSnapshot: seller,
    buyerSnapshot: {
      hospitalName: hospital.name || '',
      hospitalCode: hospital.code || '',
      address: hospital.address || '',
      email: hospital.email || '',
      phone: hospital.phone || '',
      gstin: hospital.gstin || '',
    },
    dueDate: new Date(at.getTime() + 7 * 86400_000),
    ...(breakdown.totalPaise === 0 ? { paidAt: at } : {}),
  })
}

async function createDigiskyOrder(saasPayment, invoice) {
  const creds = resolveDigiskyCredentials(saasPayment.gatewayMode)
  if (!creds.configured) throw new Error(creds.reason || 'DIGISKY Razorpay credentials are not configured')
  const resp = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: saasPayment.amountPaise,
      currency: saasPayment.currency || 'INR',
      receipt: saasPayment.saasPaymentId,
      notes: {
        saasPaymentId: saasPayment.saasPaymentId,
        hospitalId: String(saasPayment.hospital),
        invoiceNumber: invoice?.invoiceNumber || '',
        billingScope: 'digisky_saas',
      },
    }),
    signal: AbortSignal.timeout(12_000),
  })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok || !data?.id) {
    throw new Error(data?.error?.description || 'Failed to create DIGISKY Razorpay order')
  }
  return { order: data, keyId: creds.keyId, mode: creds.mode }
}

async function createDigiskyRazorpaySubscription({ subscription, plan, hospital }) {
  const creds = resolveDigiskyCredentials(subscription.gatewayMode)
  if (!creds.configured) throw new Error(creds.reason || 'DIGISKY Razorpay credentials are not configured')
  const cycle = ['yearly', 'quarterly', 'monthly'].includes(subscription.billingCycle) ? subscription.billingCycle : 'monthly'
  let razorpayPlanId = plan?.razorpayPlanIds?.[cycle] || ''

  if (!razorpayPlanId) {
    const breakdown = calculateInvoiceBreakdown(plan, subscription, { includeSetupFee: false, billingCycle: cycle })
    const rzpPeriod = cycle === 'yearly' ? 'yearly' : 'monthly'
    const rzpInterval = cycle === 'quarterly' ? 3 : 1
    const planResp = await fetch('https://api.razorpay.com/v1/plans', {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        period: rzpPeriod,
        interval: rzpInterval,
        item: {
          name: `${plan.name} (${cycle})`,
          amount: breakdown.totalPaise,
          currency: 'INR',
          description: `Careflow HMS ${plan.planCode} ${cycle} SaaS license`,
        },
        notes: { planCode: plan.planCode, billingScope: 'digisky_saas', billingCycle: cycle },
      }),
      signal: AbortSignal.timeout(12_000),
    })
    const planData = await planResp.json().catch(() => ({}))
    if (!planResp.ok || !planData?.id) {
      throw new Error(planData?.error?.description || 'Failed to create DIGISKY Razorpay subscription plan')
    }
    razorpayPlanId = planData.id
  }

  const nowSec = Math.floor(Date.now() / 1000)
  const paidUntilSec = subscription?.currentPeriodEnd ? Math.floor(new Date(subscription.currentPeriodEnd).getTime() / 1000) : 0
  // Preserve existing paid validity: schedule first recurring charge at currentPeriodEnd (min +60s buffer if future)
  const startAt = paidUntilSec > nowSec + 60 ? paidUntilSec : undefined

  const subResp = await fetch('https://api.razorpay.com/v1/subscriptions', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plan_id: razorpayPlanId,
      total_count: cycle === 'yearly' ? 10 : cycle === 'quarterly' ? 40 : 120,
      customer_notify: 1,
      ...(startAt ? { start_at: startAt } : {}),
      notes: {
        subscriptionId: subscription.subscriptionId,
        hospitalId: String(hospital._id),
        hospitalCode: hospital.code || '',
        billingScope: 'digisky_saas',
      },
    }),
    signal: AbortSignal.timeout(12_000),
  })
  const subData = await subResp.json().catch(() => ({}))
  if (!subResp.ok || !subData?.id) {
    throw new Error(subData?.error?.description || 'Failed to create DIGISKY Razorpay subscription')
  }
  return { razorpaySubscription: subData, razorpayPlanId, keyId: creds.keyId, mode: creds.mode }
}

async function cancelDigiskyRazorpaySubscription(subscription, { cancelAtPeriodEnd = true } = {}) {
  if (!subscription?.razorpaySubscriptionId) return { cancelledRemote: false }
  const creds = resolveDigiskyCredentials(subscription.gatewayMode)
  if (!creds.configured) return { cancelledRemote: false }
  const resp = await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscription.razorpaySubscriptionId)}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cancel_at_cycle_end: cancelAtPeriodEnd ? 1 : 0 }),
    signal: AbortSignal.timeout(10_000),
  })
  return { cancelledRemote: resp.ok }
}

function addCalendarMonths(fromDate, months) {
  const src = new Date(fromDate || Date.now())
  const origDay = src.getUTCDate()
  const targetMonthIndex = src.getUTCMonth() + months
  const year = src.getUTCFullYear() + Math.floor(targetMonthIndex / 12)
  const month = ((targetMonthIndex % 12) + 12) % 12
  const lastDayOfTargetMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const clampedDay = Math.min(origDay, lastDayOfTargetMonth)
  return new Date(Date.UTC(
    year,
    month,
    clampedDay,
    src.getUTCHours(),
    src.getUTCMinutes(),
    src.getUTCSeconds(),
    src.getUTCMilliseconds()
  ))
}

function addBillingPeriod(fromDate, cycle = 'monthly') {
  if (cycle === 'yearly') return addCalendarMonths(fromDate, 12)
  if (cycle === 'quarterly') return addCalendarMonths(fromDate, 3)
  return addCalendarMonths(fromDate, 1)
}

const SERVICE_DEFAULT_TITLES = {
  amc: 'Annual Maintenance & Support Agreement',
  cloud_hosting: 'Cloud Hosting Agreement',
  database_hosting: 'Database Hosting Agreement',
  cloud_storage: 'Cloud Storage Agreement',
  backup_service: 'Backup & Disaster Recovery Service Agreement',
  technical_support: 'Technical Support Agreement',
  software_updates: 'Software Updates & Patch Agreement',
  messaging_addon: 'Messaging Add-on Service Agreement',
}

const SERVICE_ID_PREFIXES = {
  amc: 'AMC',
  cloud_hosting: 'HST',
  database_hosting: 'HST',
  cloud_storage: 'HST',
  backup_service: 'HST',
  technical_support: 'SUP',
  software_updates: 'SUP',
  messaging_addon: 'SUP',
}

function getServiceDefaultTitle(serviceType) {
  return SERVICE_DEFAULT_TITLES[serviceType] || 'Annual Maintenance & Support Agreement'
}

function getServiceIdPrefix(serviceType) {
  return SERVICE_ID_PREFIXES[serviceType] || 'AMC'
}

function computeServicePeriodEnd(startDate, renewalFrequency = 'yearly') {
  const start = new Date(startDate)
  if (renewalFrequency === 'one_time') return new Date(start)
  return addBillingPeriod(start, renewalFrequency)
}

function buildServicePeriodKey(serviceType, startDate, endDate, amountPaise) {
  return `${serviceType}:${new Date(startDate).toISOString().slice(0, 10)}:${new Date(endDate).toISOString().slice(0, 10)}:${Math.round(Number(amountPaise || 0))}`
}

async function finalizeSaasPaymentCapture(saasPayment, gatewayPaymentId, method = '', source = 'verification') {
  if (['refunded', 'partially_refunded'].includes(saasPayment.status)) return saasPayment
  if (saasPayment.status === 'captured') return saasPayment

  const session = await mongoose.startSession()
  let capturedDoc = null
  try {
    await session.withTransaction(async () => {
      const now = new Date()
      const updated = await SaasPayment.findOneAndUpdate(
        { _id: saasPayment._id, status: { $in: ['created', 'pending', 'authorized'] } },
        {
          $set: {
            status: 'captured',
            gatewayPaymentId: gatewayPaymentId || saasPayment.gatewayPaymentId,
            paymentMethod: method || saasPayment.paymentMethod || '',
            capturedAt: now,
          },
          $push: { timeline: { status: 'captured', source } },
        },
        { returnDocument: 'after', session }
      )
      if (!updated) {
        capturedDoc = await SaasPayment.findById(saasPayment._id).session(session)
        return
      }
      capturedDoc = updated

      if (updated.saasInvoice) {
        const inv = await SaasInvoice.findById(updated.saasInvoice).session(session)
        if (inv && inv.status !== 'paid') {
          inv.amountPaidPaise = Math.min(inv.totalPaise, Number(inv.amountPaidPaise || 0) + updated.amountPaise)
          inv.balancePaise = Math.max(0, inv.totalPaise - inv.amountPaidPaise)
          inv.status = inv.balancePaise === 0 ? 'paid' : 'partially_paid'
          if (inv.status === 'paid') inv.paidAt = now
          inv.saasPayment = updated._id
          await inv.save({ session })
        }
      }

      const sub = updated.subscription ? await HospitalSubscription.findById(updated.subscription).session(session) : null
      if (sub) {
        if (updated.paymentKind === 'amc_service' || updated.serviceAgreement) {
          // AMC / hosting service payments are tracked independently and never alter software license validity
          sub.lastPaymentAt = now
        } else if (sub.isPerpetual || sub.licenseType === 'lifetime_perpetual') {
          sub.status = 'active'
          sub.isPerpetual = true
          sub.licenseEffectiveAt = sub.licenseEffectiveAt || now
          sub.licenseExpiresAt = null
          sub.currentPeriodStart = sub.currentPeriodStart || now
          sub.currentPeriodEnd = null
          sub.nextRenewalAt = null
          sub.graceEndsAt = null
          sub.lastPaymentAt = now
        } else if (sub.licenseType === 'fixed_term' && sub.licenseExpiresAt) {
          sub.status = 'active'
          sub.licenseEffectiveAt = sub.licenseEffectiveAt || now
          sub.currentPeriodStart = sub.currentPeriodStart || now
          sub.currentPeriodEnd = sub.licenseExpiresAt
          sub.nextRenewalAt = null
          sub.graceEndsAt = null
          sub.lastPaymentAt = now
        } else {
          const baseStart = sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) > now ? new Date(sub.currentPeriodEnd) : now
          const nextEnd = addBillingPeriod(baseStart, sub.billingCycle)
          sub.status = 'active'
          sub.currentPeriodStart = sub.currentPeriodStart || now
          sub.currentPeriodEnd = nextEnd
          sub.nextRenewalAt = nextEnd
          sub.graceEndsAt = null
          sub.lastPaymentAt = now
        }
        if (updated.paymentKind === 'setup_and_first_cycle') sub.setupFeePaid = true
        await sub.save({ session })
      }

      if (updated.agreement) {
        const agr = await SaasAgreement.findById(updated.agreement).session(session)
        if (agr) {
          const priorBalance = Number(agr.balancePaise || 0)
          if (updated.amountPaise > priorBalance) {
            await SaasLifecycleEvent.create([{
              hospital: updated.hospital,
              subscription: updated.subscription,
              eventType: 'saas.payment.overpayment_detected',
              actorRole: 'system',
              source,
              summary: `Captured gateway payment ${updated.saasPaymentId} (${updated.amountPaise} paise) exceeded remaining balance (${priorBalance} paise); flagged for refund reconciliation.`,
              metadata: { saasPaymentId: updated.saasPaymentId, gatewayPaymentId, excessPaise: updated.amountPaise - priorBalance },
            }], { session })
          }
          await reconcileAgreementPayments(agr, session)
        }
      }

      if (updated.serviceAgreement) {
        await reconcileServiceAgreementPayments(updated.serviceAgreement, session)
      }

      await SaasLifecycleEvent.create([{
        hospital: updated.hospital,
        subscription: updated.subscription,
        eventType: 'saas.payment.captured',
        actorRole: 'system',
        source,
        summary: `Captured INR ${(updated.amountPaise / 100).toFixed(2)} (${updated.saasPaymentId})`,
        metadata: { saasPaymentId: updated.saasPaymentId, gatewayPaymentId, method },
      }], { session })
    })
  } finally {
    await session.endSession()
  }
  if (capturedDoc?.status === 'captured') {
    const [saasInvoice, subscription, agreement, serviceAgreement] = await Promise.all([
      capturedDoc.saasInvoice ? SaasInvoice.findById(capturedDoc.saasInvoice).lean() : null,
      capturedDoc.subscription ? HospitalSubscription.findById(capturedDoc.subscription).lean() : null,
      capturedDoc.agreement ? SaasAgreement.findById(capturedDoc.agreement).lean() : null,
      capturedDoc.serviceAgreement ? SaasServiceAgreement.findById(capturedDoc.serviceAgreement).lean() : null,
    ])
    void notifySaasPaymentCaptured({
      saasPayment: capturedDoc,
      saasInvoice,
      subscription,
      agreement,
      serviceAgreement,
    })
  }
  return capturedDoc || SaasPayment.findById(saasPayment._id)
}

async function getHospitalEntitlement(hospitalId) {
  const sub = await HospitalSubscription.findOne({ hospital: hospitalId }).populate('plan').lean()
  if (!sub) {
    return {
      hasSubscription: false,
      status: 'unassigned',
      planCode: 'NONE',
      planName: 'No Plan Assigned',
      inTrial: false,
      inGrace: false,
      isExpired: false,
      clinicalReadAccessPreserved: true,
      emergencyBypass: true,
      limits: null,
      enabledModules: null,
      usage: null,
    }
  }

  const now = new Date()
  let effectiveStatus = sub.status
  const isPerpetual = Boolean(sub.isPerpetual || sub.licenseType === 'lifetime_perpetual')
  if (isPerpetual) {
    // Perpetual software licenses do not expire due to recurring subscription periods or AMC expiry
    if (effectiveStatus === 'expired' || effectiveStatus === 'cancelled') effectiveStatus = 'active'
  } else if (sub.licenseType === 'fixed_term' && sub.licenseExpiresAt && now > new Date(sub.licenseExpiresAt)) {
    const graceDays = Number(sub.planSnapshot?.graceDays ?? sub.plan?.graceDays ?? 7)
    const graceEnd = sub.graceEndsAt ? new Date(sub.graceEndsAt) : new Date(new Date(sub.licenseExpiresAt).getTime() + graceDays * 86400_000)
    effectiveStatus = now <= graceEnd ? 'grace_period' : 'expired'
  } else if (effectiveStatus === 'cancelled' && sub.currentPeriodEnd && now <= new Date(sub.currentPeriodEnd)) {
    // Cancelling AutoPay does not revoke already-paid active license validity
    effectiveStatus = 'active'
  } else if (effectiveStatus === 'trialing' && sub.trialEndAt && now > new Date(sub.trialEndAt)) {
    effectiveStatus = sub.graceEndsAt && now <= new Date(sub.graceEndsAt) ? 'grace_period' : 'expired'
  } else if (['active', 'past_due'].includes(effectiveStatus) && sub.currentPeriodEnd && now > new Date(sub.currentPeriodEnd)) {
    const graceDays = Number(sub.planSnapshot?.graceDays ?? sub.plan?.graceDays ?? 7)
    const graceEnd = sub.graceEndsAt ? new Date(sub.graceEndsAt) : new Date(new Date(sub.currentPeriodEnd).getTime() + graceDays * 86400_000)
    effectiveStatus = now <= graceEnd ? 'grace_period' : 'expired'
  }

  const [usersCount, doctorsCount, bedsCount, storageAgg, serviceAgreements] = await Promise.all([
    User.countDocuments({ hospital: hospitalId, isActive: true }),
    Doctor.countDocuments({ hospital: hospitalId, isActive: true }),
    Bed.countDocuments({ hospital: hospitalId, isActive: true }),
    StoredFile.aggregate([{ $match: { hospital: new mongoose.Types.ObjectId(hospitalId), status: 'active' } }, { $group: { _id: null, bytes: { $sum: '$sizeBytes' } } }]),
    SaasServiceAgreement.find({ hospital: hospitalId }).sort({ endDate: -1 }).lean(),
  ])

  const planLimits = sub.planSnapshot?.limits || sub.plan?.limits || {}
  const limits = {
    maxUsers: sub.limitsOverride?.maxUsers ?? planLimits.maxUsers ?? 25,
    maxDoctors: sub.limitsOverride?.maxDoctors ?? planLimits.maxDoctors ?? 10,
    maxBeds: sub.limitsOverride?.maxBeds ?? planLimits.maxBeds ?? 50,
    maxStorageBytes: sub.limitsOverride?.maxStorageBytes ?? planLimits.maxStorageBytes ?? (5 * 1024 * 1024 * 1024),
  }

  const rawEnabledModules = sub.enabledModulesOverride?.length
    ? sub.enabledModulesOverride
    : (sub.planSnapshot?.enabledModules?.length ? sub.planSnapshot.enabledModules : (sub.plan?.enabledModules || []))
  const enabledModules = expandEffectiveModules(rawEnabledModules)

  return {
    hasSubscription: true,
    subscriptionId: sub.subscriptionId,
    status: effectiveStatus,
    licenseType: sub.licenseType || 'subscription',
    isPerpetual,
    licenseEffectiveAt: sub.licenseEffectiveAt || sub.currentPeriodStart || sub.createdAt,
    licenseExpiresAt: isPerpetual ? null : (sub.licenseExpiresAt || sub.currentPeriodEnd),
    contractDetails: sub.contractDetails || null,
    planCode: sub.planSnapshot?.planCode || sub.plan?.planCode || '',
    planName: sub.planSnapshot?.name || sub.plan?.name || '',
    billingCycle: sub.billingCycle,
    inTrial: effectiveStatus === 'trialing',
    inGrace: effectiveStatus === 'grace_period' || effectiveStatus === 'past_due',
    isExpired: !isPerpetual && (effectiveStatus === 'expired' || effectiveStatus === 'cancelled'),
    clinicalReadAccessPreserved: true,
    emergencyBypass: true,
    limits,
    enabledModules,
    serviceAgreements,
    usage: {
      users: usersCount,
      doctors: doctorsCount,
      beds: bedsCount,
      storageBytes: Number(storageAgg?.[0]?.bytes || 0),
    },
    trialEndAt: sub.trialEndAt,
    currentPeriodEnd: sub.currentPeriodEnd,
    nextRenewalAt: sub.nextRenewalAt,
    graceEndsAt: sub.graceEndsAt,
  }
}

function formatInr(paiseVal) {
  return `INR ${(Number(paiseVal || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatInDate(dateVal) {
  if (!dateVal) return 'N/A'
  return new Date(dateVal).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
}

function createSaasInvoicePdf(invoice) {
  const seller = invoice.sellerSnapshot || {}
  const buyer = invoice.buyerSnapshot || {}
  const lines = [
    `Invoice Number: ${invoice.invoiceNumber}`,
    `Issue Date: ${formatInDate(invoice.createdAt)} | Status: ${String(invoice.status || '').toUpperCase()}`,
    `Seller: ${seller.legalName || 'DIGISKY'} (${seller.tradeName || 'Careflow HMS'})`,
    ...(seller.gstin ? [`Seller GSTIN: ${seller.gstin}`] : ['Seller GSTIN: Not configured']),
    ...(seller.address ? [`Seller Address: ${seller.address}`] : []),
    `Seller Contact: ${seller.email || 'info@digiskyit.com'}${seller.phone ? ` | ${seller.phone}` : ''}`,
    `Billed To: ${buyer.hospitalName || 'Hospital'} (${buyer.hospitalCode || ''})`,
    ...(buyer.address ? [`Hospital Address: ${buyer.address}`] : []),
    `Billing Period: ${formatInDate(invoice.periodStart)} to ${formatInDate(invoice.periodEnd)}`,
    '--- Itemized Charges ---',
    ...(invoice.lineItems || []).map((li) => `${li.description} [SAC ${li.hsnSac || '998314'}]: ${formatInr(li.amountPaise)}`),
    `Subtotal: ${formatInr(invoice.subtotalPaise)}`,
    ...(invoice.discountPaise > 0 ? [`Discount: -${formatInr(invoice.discountPaise)}`] : []),
    `Taxable Value: ${formatInr(invoice.taxablePaise)}`,
    `Tax (${invoice.gstRatePercent || 0}%): ${formatInr(invoice.totalTaxPaise)}`,
    `Total Payable: ${formatInr(invoice.totalPaise)}`,
    `Amount Paid: ${formatInr(invoice.amountPaidPaise)} | Balance: ${formatInr(invoice.balancePaise)}`,
    ...(invoice.paidAt ? [`Paid On: ${formatInDate(invoice.paidAt)}`] : []),
  ]
  return createTextPdf(`${seller.legalName || 'DIGISKY'} — Careflow HMS Tax Invoice`, lines)
}

async function reconcileAgreementPayments(agreementOrId, session = null) {
  const agr = typeof agreementOrId?.save === 'function'
    ? agreementOrId
    : await SaasAgreement.findById(agreementOrId).session(session)
  if (!agr) return null

  const payments = await SaasPayment.find({
    agreement: agr._id,
    status: { $in: ['captured', 'partially_refunded'] },
  }).sort({ capturedAt: 1, createdAt: 1 }).session(session).lean()

  const netPaidPaise = payments.reduce(
    (sum, p) => sum + Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0)),
    0
  )

  agr.amountPaidPaise = Math.min(agr.totalContractPaise, netPaidPaise)
  agr.balancePaise = Math.max(0, agr.totalContractPaise - agr.amountPaidPaise)

  if (Array.isArray(agr.installments) && agr.installments.length > 0) {
    const netByInst = new Map()
    let unallocatedNetPaise = 0
    for (const p of payments) {
      const net = Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0))
      if (net <= 0) continue
      if (p.installmentIndex !== null && p.installmentIndex !== undefined) {
        const idx = Number(p.installmentIndex)
        netByInst.set(idx, (netByInst.get(idx) || 0) + net)
      } else {
        unallocatedNetPaise += net
      }
    }

    const sortedInstallments = [...agr.installments].sort((a, b) => Number(a.installmentNumber) - Number(b.installmentNumber))
    const totalInstallmentsPaise = sortedInstallments.reduce((s, i) => s + Number(i.amountPaise || 0), 0)
    const unscheduledPortionPaise = Math.max(0, Number(agr.totalContractPaise || 0) - totalInstallmentsPaise)
    const usedForUnscheduled = Math.min(unscheduledPortionPaise, unallocatedNetPaise)
    let excessUnallocated = unallocatedNetPaise - usedForUnscheduled

    const now = new Date()
    for (const inst of sortedInstallments) {
      const explicitNet = Math.min(Number(inst.amountPaise || 0), netByInst.get(Number(inst.installmentNumber)) || 0)
      const remainingBeforeCascade = Math.max(0, Number(inst.amountPaise || 0) - explicitNet)
      const cascaded = Math.min(remainingBeforeCascade, excessUnallocated)
      excessUnallocated -= cascaded

      const instNet = Math.min(Number(inst.amountPaise || 0), explicitNet + cascaded)
      inst.paidPaise = instNet
      if (instNet >= Number(inst.amountPaise || 0)) {
        inst.status = 'paid'
        inst.paidAt = inst.paidAt || now
      } else if (instNet > 0) {
        inst.status = 'partial'
        inst.paidAt = null
      } else {
        inst.status = inst.dueDate && new Date(inst.dueDate) < now ? 'overdue' : 'pending'
        inst.paidAt = null
      }
    }
  }

  if (agr.status !== 'cancelled') {
    agr.status = agr.balancePaise === 0 ? 'completed' : 'active'
  }
  await agr.save({ session })
  return agr
}

async function applySaasRefundReconciliation(sp, refundAmountPaise, session = null) {
  const amt = Math.max(0, Math.round(Number(refundAmountPaise || 0)))
  if (!sp || amt <= 0) return null

  sp.refundedPaise = Math.min(sp.amountPaise, Number(sp.refundedPaise || 0) + amt)
  sp.status = sp.refundedPaise >= sp.amountPaise ? 'refunded' : 'partially_refunded'
  await sp.save({ session })

  if (sp.saasInvoice) {
    const inv = await SaasInvoice.findById(sp.saasInvoice).session(session)
    if (inv) {
      inv.amountPaidPaise = Math.max(0, Number(inv.amountPaidPaise || 0) - amt)
      inv.balancePaise = Math.max(0, inv.totalPaise - inv.amountPaidPaise)
      inv.status = inv.balancePaise === 0 ? 'paid' : (inv.amountPaidPaise > 0 ? 'partially_paid' : 'issued')
      if (inv.status !== 'paid') inv.paidAt = null
      await inv.save({ session })
    }
  }

  if (sp.agreement) {
    await reconcileAgreementPayments(sp.agreement, session)
  }
  if (sp.serviceAgreement) {
    await reconcileServiceAgreementPayments(sp.serviceAgreement, session)
  }
  return sp
}

async function reconcileServiceAgreementPayments(serviceAgreementOrId, session = null) {
  const sa = typeof serviceAgreementOrId?.save === 'function'
    ? serviceAgreementOrId
    : await SaasServiceAgreement.findById(serviceAgreementOrId).session(session)
  if (!sa) return null

  const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
  const payments = await SaasPayment.find({
    serviceAgreement: sa._id,
    status: { $in: ['captured', 'partially_refunded'] },
  }).session(session).lean()

  const netPaidPaise = payments.reduce(
    (sum, p) => sum + Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0)),
    0
  )
  sa.amountPaidPaise = Math.min(totalPaise, netPaidPaise)
  sa.balancePaise = Math.max(0, totalPaise - sa.amountPaidPaise)
  if (sa.balancePaise === 0) {
    sa.paymentStatus = 'paid'
  } else {
    sa.paymentStatus = sa.endDate && new Date(sa.endDate) < new Date() ? 'overdue' : 'pending'
  }
  await sa.save({ session })

  if (sa.invoiceId) {
    const inv = await SaasInvoice.findById(sa.invoiceId).session(session)
    if (inv && inv.status !== 'void') {
      inv.amountPaidPaise = Math.min(inv.totalPaise, sa.amountPaidPaise)
      inv.balancePaise = Math.max(0, inv.totalPaise - inv.amountPaidPaise)
      inv.status = inv.balancePaise === 0 ? 'paid' : (inv.amountPaidPaise > 0 ? 'partially_paid' : 'issued')
      inv.paidAt = inv.status === 'paid' ? (inv.paidAt || new Date()) : null
      await inv.save({ session })
    }
  }
  return sa
}

function computeHospitalOutstandingSummary({ invoices = [], agreements = [], serviceAgreements = [] } = {}) {
  const now = new Date()
  const openInvoices = (invoices || []).filter((i) => ['issued', 'partially_paid'].includes(i.status) && Number(i.balancePaise || 0) > 0)
  // Prevent double-counting when an invoice is linked to a commercial or service agreement
  const standaloneOpenInvoices = openInvoices.filter((i) => !i.agreement && !i.serviceAgreement)
  const linkedOpenInvoices = openInvoices.filter((i) => Boolean(i.agreement || i.serviceAgreement))

  const outstandingInvoicesPaise = standaloneOpenInvoices.reduce((s, i) => s + Number(i.balancePaise || 0), 0)
  const linkedInvoicesPaise = linkedOpenInvoices.reduce((s, i) => s + Number(i.balancePaise || 0), 0)

  const payableAgreements = (agreements || []).filter((a) => !['draft', 'cancelled'].includes(a.status) && Number(a.balancePaise || 0) > 0)
  const agreementReceivablePaise = payableAgreements.reduce((s, a) => s + Number(a.balancePaise || 0), 0)

  let upcomingInstallmentsPaise = 0
  let upcomingInstallmentsCount = 0
  let overdueInstallmentsPaise = 0
  let overdueInstallmentsCount = 0

  for (const agr of payableAgreements) {
    for (const inst of (agr.installments || [])) {
      const rem = Math.max(0, Number(inst.amountPaise || 0) - Number(inst.paidPaise || 0))
      if (inst.status === 'paid' || rem <= 0) continue
      const isOverdue = Boolean(inst.dueDate && new Date(inst.dueDate) < now) || inst.status === 'overdue'
      if (isOverdue) {
        overdueInstallmentsPaise += rem
        overdueInstallmentsCount += 1
      } else {
        upcomingInstallmentsPaise += rem
        upcomingInstallmentsCount += 1
      }
    }
  }

  const unpaidServices = (serviceAgreements || []).filter((sa) => {
    if (sa.status === 'cancelled') return false
    const bal = sa.balancePaise !== null && sa.balancePaise !== undefined
      ? Number(sa.balancePaise)
      : (sa.paymentStatus === 'paid' ? 0 : Number(sa.totalAmountPaise || sa.amountPaise || 0))
    return bal > 0
  })
  const amcHostingDuesPaise = unpaidServices.reduce((s, sa) => {
    const bal = sa.balancePaise !== null && sa.balancePaise !== undefined
      ? Number(sa.balancePaise)
      : Number(sa.totalAmountPaise || sa.amountPaise || 0)
    return s + Math.max(0, bal)
  }, 0)

  const scheduledInstallmentsRemainingPaise = upcomingInstallmentsPaise + overdueInstallmentsPaise
  const unscheduledReceivablePaise = Math.max(0, agreementReceivablePaise - scheduledInstallmentsRemainingPaise)

  return {
    outstandingInvoicesPaise,
    linkedInvoicesPaise,
    openInvoicesCount: openInvoices.length,
    standaloneOpenInvoicesCount: standaloneOpenInvoices.length,
    agreementReceivablePaise,
    scheduledInstallmentsRemainingPaise,
    unscheduledReceivablePaise,
    upcomingInstallmentsPaise,
    upcomingInstallmentsCount,
    overdueInstallmentsPaise,
    overdueInstallmentsCount,
    amcHostingDuesPaise,
    amcHostingDuesCount: unpaidServices.length,
    totalOutstandingPaise: outstandingInvoicesPaise + agreementReceivablePaise + amcHostingDuesPaise,
  }
}

function createSaasAgreementPdf(agreement, hospital) {
  const seller = getSellerIdentity()
  const lines = [
    `Agreement Number: ${agreement.agreementNumber}`,
    `Status: ${String(agreement.status || '').toUpperCase()} | Licensing Model: ${String(agreement.licensingModel || '').replace(/_/g, ' ').toUpperCase()}`,
    `Seller: ${seller.legalName || 'DIGISKY'} (${seller.tradeName || 'Careflow HMS'})`,
    ...(seller.gstin ? [`Seller GSTIN: ${seller.gstin}`] : []),
    `Hospital: ${hospital?.name || 'Hospital'} (${hospital?.code || ''})`,
    `Effective Date: ${formatInDate(agreement.effectiveDate)} | Expiry: ${agreement.isPerpetual ? 'Perpetual (No Expiry)' : formatInDate(agreement.expiryDate)}`,
    `Activation Policy: ${agreement.allowActivationBeforeFullPayment ? 'Advance-Based Activation Authorized' : 'Full Payment Required'}`,
    '--- Financial Summary ---',
    `Software Amount: ${formatInr(agreement.softwareAmountPaise)}`,
    ...(agreement.setupFeePaise > 0 ? [`Setup Fee: ${formatInr(agreement.setupFeePaise)}`] : []),
    ...(agreement.implementationFeePaise > 0 ? [`Implementation Fee: ${formatInr(agreement.implementationFeePaise)}`] : []),
    ...(agreement.discountPaise > 0 ? [`Discount: -${formatInr(agreement.discountPaise)}`] : []),
    `GST (${agreement.gstRatePercent || 0}%): ${formatInr(agreement.totalTaxPaise)}`,
    `Total Contract Value: ${formatInr(agreement.totalContractPaise)}`,
    `Required Advance: ${formatInr(agreement.advanceRequiredPaise)}`,
    `Verified Paid Amount: ${formatInr(agreement.amountPaidPaise)}`,
    `Outstanding Balance: ${formatInr(agreement.balancePaise)}`,
    ...((agreement.installments || []).length > 0 ? ['--- Installment Schedule ---'] : []),
    ...(agreement.installments || []).map(
      (i) => `#${i.installmentNumber} ${i.label} | Due: ${formatInDate(i.dueDate)} | Total: ${formatInr(i.amountPaise)} | Paid: ${formatInr(i.paidPaise)} | Status: ${String(i.status || 'pending').toUpperCase()}`
    ),
  ]
  return createTextPdf(`${seller.legalName || 'DIGISKY'} — Careflow HMS Commercial Agreement`, lines)
}

function createSaasPaymentReceiptPdf(payment, hospital, agreement = null) {
  const seller = getSellerIdentity()
  const netPaid = Math.max(0, Number(payment.amountPaise || 0) - Number(payment.refundedPaise || 0))
  const lines = [
    `Receipt / Payment ID: ${payment.saasPaymentId}`,
    `Status: ${String(payment.status || '').toUpperCase()} | Mode: ${String(payment.gatewayMode || '').toUpperCase()}`,
    `Seller: ${seller.legalName || 'DIGISKY'} (${seller.tradeName || 'Careflow HMS'})`,
    ...(seller.gstin ? [`Seller GSTIN: ${seller.gstin}`] : []),
    `Hospital: ${hospital?.name || 'Hospital'} (${hospital?.code || ''})`,
    ...(agreement ? [`Agreement Reference: ${agreement.agreementNumber}`] : []),
    ...(payment.installmentIndex ? [`Installment Number: #${payment.installmentIndex}`] : []),
    `Payment Date: ${formatInDate(payment.capturedAt || payment.createdAt)}`,
    `Payment Method: ${String(payment.paymentMethod || payment.gatewayMode || 'N/A').toUpperCase()}`,
    ...(payment.gatewayPaymentId ? [`Gateway Payment ID: ${payment.gatewayPaymentId}`] : []),
    ...(payment.offlineDetails?.referenceNumber ? [`Offline Reference: ${payment.offlineDetails.referenceNumber}`] : []),
    `Gross Amount: ${formatInr(payment.amountPaise)}`,
    ...(payment.refundedPaise > 0 ? [`Refunded Amount: ${formatInr(payment.refundedPaise)}`] : []),
    `Net Verified Amount: ${formatInr(netPaid)}`,
    `Description: ${payment.description || 'Careflow HMS Software Payment'}`,
  ]
  return createTextPdf(`${seller.legalName || 'DIGISKY'} — Careflow HMS Payment Receipt`, lines)
}

function createSaasServiceAgreementPdf(sa, hospital) {
  const seller = getSellerIdentity()
  const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
  const paidPaise = Number(sa.amountPaidPaise || 0)
  const balancePaise = sa.balancePaise !== null && sa.balancePaise !== undefined
    ? Number(sa.balancePaise)
    : (sa.paymentStatus === 'paid' ? 0 : Math.max(0, totalPaise - paidPaise))
  const lines = [
    `Service Agreement Number: ${sa.serviceAgreementNumber}`,
    `Title: ${sa.title}`,
    `Service Type: ${String(sa.serviceType || '').replace(/_/g, ' ').toUpperCase()} | Frequency: ${String(sa.renewalFrequency || '').toUpperCase()}`,
    `Status: ${String(sa.status || '').toUpperCase()} | Payment Status: ${String(sa.paymentStatus || '').toUpperCase()}`,
    `Seller: ${seller.legalName || 'DIGISKY'} (${seller.tradeName || 'Careflow HMS'})`,
    ...(seller.gstin ? [`Seller GSTIN: ${seller.gstin}`] : []),
    `Hospital: ${hospital?.name || 'Hospital'} (${hospital?.code || ''})`,
    `Validity Period: ${formatInDate(sa.startDate)} to ${formatInDate(sa.endDate)}`,
    ...(sa.nextRenewalDate ? [`Next Renewal Date: ${formatInDate(sa.nextRenewalDate)}`] : []),
    '--- Financial Summary ---',
    `Base Service Amount: ${formatInr(sa.amountPaise)}`,
    `GST (${sa.gstRatePercent || 0}%): ${formatInr(sa.gstAmountPaise)}`,
    `Total Payable: ${formatInr(totalPaise)}`,
    `Verified Paid Amount: ${formatInr(paidPaise)}`,
    `Outstanding Balance: ${formatInr(balancePaise)}`,
    ...(sa.renewalTerms ? [`Renewal Terms: ${sa.renewalTerms}`] : []),
    ...(sa.cancellationReason ? [`Cancellation Reason: ${sa.cancellationReason}`] : []),
    'Note: AMC and hosting agreements are billed and tracked independently from software usage licenses.',
  ]
  return createTextPdf(`${seller.legalName || 'DIGISKY'} — Careflow HMS Service Agreement`, lines)
}

module.exports = {
  maskKey,
  isDigiskyLiveAllowed,
  isSaasSimulationAllowed,
  resolveDigiskyCredentials,
  loadPlatformGatewayCache,
  setPlatformGatewayCache,
  sanitizePlatformGateway,
  verifyDigiskyCheckoutSignature,
  verifyDigiskySubscriptionSignature,
  verifyAndFetchDigiskyPayment,
  calculateInvoiceBreakdown,
  getSellerIdentity,
  createSaasInvoice,
  createDigiskyOrder,
  createDigiskyRazorpaySubscription,
  cancelDigiskyRazorpaySubscription,
  finalizeSaasPaymentCapture,
  reconcileAgreementPayments,
  reconcileServiceAgreementPayments,
  applySaasRefundReconciliation,
  computeHospitalOutstandingSummary,
  getHospitalEntitlement,
  getServiceDefaultTitle,
  getServiceIdPrefix,
  addCalendarMonths,
  addBillingPeriod,
  computeServicePeriodEnd,
  buildServicePeriodKey,
  createSaasInvoicePdf,
  createSaasAgreementPdf,
  createSaasServiceAgreementPdf,
  createSaasPaymentReceiptPdf,
}
