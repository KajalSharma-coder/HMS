const { Router } = require('express')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const { rateLimit } = require('express-rate-limit')
const { protect, requirePermission, requireAnyPermission } = require('../middleware/auth')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const { quote, createGatewayOrder, gatewayConfigured, resolveGatewayConfig, resolveModeCredentials, isLiveEnvironmentAllowed, validCheckoutSignature, capture, paise, maskKeyId, computeBillBreakdown, INSURER_PAYER_CATEGORIES } = require('../services/payments')
const { resolveHospitalGatewayCredentials } = require('../services/paymentGateways/gatewayManager')
const { getGatewayAdapter } = require('../services/paymentGateways')
const HospitalPaymentGateway = require('../models/HospitalPaymentGateway')
const Payment = require('../models/Payment')
const Patient = require('../models/Patient')
const Hospital = require('../models/Hospital')
const LedgerEntry = require('../models/LedgerEntry')
const WebhookEvent = require('../models/PaymentWebhookEvent')
const Invoice = require('../models/Invoice')
const Refund = require('../models/Refund')
const Expense = require('../models/Expense')
const { createTextPdf } = require('../utils/pdf')
const { loadReceiptLogo } = require('../utils/receiptLogo')
const { recordAudit } = require('../utils/audit')
const { requirePatientPortal } = require('../middleware/patientPortal')
const { finalizeRefund } = require('../services/payments')
const { generatePatientBillPdf, generateInvoiceReceiptPdf } = require('../services/billingPdf')
const { notifyEvent } = require('../services/notifications')
const router = Router()
const orderLimit = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false })
function message(error) { return error.message || 'Payment request failed' }
function zonedBoundary(date, timeZone, firstOfMonth = false) { const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).reduce((o,p)=>(o[p.type]=p.value,o),{}); const y=Number(parts.year),m=Number(parts.month),d=firstOfMonth?1:Number(parts.day); const localAsUtc=Date.UTC(y,Number(parts.month)-1,Number(parts.day),Number(parts.hour),Number(parts.minute),Number(parts.second)); const offset=localAsUtc-Math.floor(date.getTime()/1000)*1000; return new Date(Date.UTC(y,m-1,d)-offset) }
async function createOrReusePayment(hospitalId, patient, serviceType, serviceReference, { allowSimulated = false, payerCategory = '' } = {}) {
  const hospital = await Hospital.findById(hospitalId).select('name settings.payment')
  let gatewayConfig
  if (allowSimulated) {
    gatewayConfig = { configured: true, mode: 'test', keyId: 'rzp_test_simulated', merchantAccountId: '', keyVersion: 1, provider: 'razorpay' }
  } else {
    const creds = await resolveHospitalGatewayCredentials(hospitalId, { provider: 'razorpay' })
    if (!creds || !creds.keyId || !creds.keySecret) {
      throw Object.assign(new Error('Online payment gateway is not configured or enabled for this hospital'), { status: 400 })
    }
    gatewayConfig = {
      configured: true,
      mode: creds.mode,
      keyId: creds.keyId,
      merchantAccountId: creds.merchantAccountId || '',
      keyVersion: creds.keyVersion || 1,
      provider: creds.provider || 'razorpay',
    }
  }
  const quoteData = await quote(serviceType, serviceReference, hospitalId, patient._id, { payerCategory })
  const activeServiceKey = `${hospitalId}:${serviceType}:${quoteData.service._id}`
  let payment = await Payment.findOne({ activeServiceKey })
  const isReusableOrder = Boolean(
    payment?.gatewayOrderId &&
    payment.amountPaise === quoteData.amountPaise &&
    payment.gatewayMode === gatewayConfig.mode &&
    (allowSimulated
      ? payment.gatewayOrderId.startsWith('order_sim_')
      : (!payment.gatewayOrderId.startsWith('order_sim_') && payment.gatewayKeyId === gatewayConfig.keyId))
  )
  if (isReusableOrder) {
    console.info('[razorpay] order.reused', JSON.stringify({
      paymentId: payment.paymentId,
      orderId: payment.gatewayOrderId,
      gatewayMode: payment.gatewayMode,
      keyId: maskKeyId(gatewayConfig.keyId),
      simulated: payment.gatewayOrderId.startsWith('order_sim_'),
    }))
    return { payment, hospital, gatewayConfig, simulated: payment.gatewayOrderId.startsWith('order_sim_') }
  }
  if (payment) {
    console.info('[razorpay] order.superseded', JSON.stringify({
      paymentId: payment.paymentId,
      oldOrderId: payment.gatewayOrderId || '',
      oldKeyId: maskKeyId(payment.gatewayKeyId),
      newKeyId: maskKeyId(gatewayConfig.keyId),
      reason: payment.amountPaise !== quoteData.amountPaise ? 'stale_quote' : 'key_or_mode_mismatch',
    }))
    payment.status = 'failed'
    payment.activeServiceKey = undefined
    payment.timeline.push({
      status: 'failed',
      source: payment.amountPaise !== quoteData.amountPaise ? 'stale_quote' : 'stale_gateway_order',
      note: 'Superseded by updated service balance or gateway credentials',
    })
    await payment.save()
    payment = null
  }
  try {
    payment = await Payment.create({
      paymentId: `PAY-${crypto.randomUUID()}`,
      hospital: hospitalId,
      patient: patient._id,
      serviceType,
      serviceReference: quoteData.service._id,
      amountPaise: quoteData.amountPaise,
      currency: hospital?.settings?.payment?.currency || 'INR',
      description: quoteData.description,
      status: 'pending',
      gatewayProvider: gatewayConfig.provider || 'razorpay',
      credentialVersion: gatewayConfig.keyVersion || 1,
      gatewayMode: gatewayConfig.mode,
      gatewayKeyId: gatewayConfig.keyId || '',
      merchantAccountId: gatewayConfig.merchantAccountId || '',
      activeServiceKey,
      timeline: [{ status: 'created', source: 'api' }],
    })
  } catch (error) {
    if (error.code === 11000) {
      const concurrent = await Payment.findOne({ activeServiceKey })
      if (concurrent?.gatewayOrderId) return { payment: concurrent, hospital, gatewayConfig, simulated: concurrent.gatewayOrderId.startsWith('order_sim_') }
    }
    throw error
  }
  if (allowSimulated) {
    payment.gatewayOrderId = `order_sim_${crypto.randomUUID()}`
    payment.timeline.push({ status: 'pending', source: 'simulated_order' })
    await payment.save()
    return { payment, hospital, gatewayConfig, simulated: true }
  }
  try {
    const order = await createGatewayOrder(payment, hospital)
    payment.gatewayOrderId = order.id
    payment.gatewayMode = order._gatewayMode || gatewayConfig.mode
    payment.gatewayKeyId = order._gatewayKeyId || gatewayConfig.keyId || ''
    payment.merchantAccountId = order._merchantAccountId || gatewayConfig.merchantAccountId || ''
    payment.credentialVersion = order._credentialVersion || gatewayConfig.keyVersion || 1
    payment.gatewayProvider = order._gatewayProvider || gatewayConfig.provider || 'razorpay'
    payment.timeline.push({ status: 'pending', source: 'gateway_order' })
    await payment.save()
    return { payment, hospital, gatewayConfig, simulated: false }
  } catch (error) {
    payment.status = 'failed'
    payment.activeServiceKey = undefined
    payment.timeline.push({ status: 'failed', source: 'gateway_order' })
    await payment.save()
    throw error
  }
}
async function submitRefundToGateway(refund, actorId, source) {
  const payment = await Payment.findById(refund.payment)
  if (!payment?.gatewayPaymentId) throw new Error('Captured gateway payment reference is unavailable')
  const reserved = await Refund.aggregate([
    { $match: { payment: payment._id, _id: { $ne: refund._id }, status: { $in: ['approved', 'processing'] } } },
    { $group: { _id: null, total: { $sum: '$amountPaise' } } },
  ])
  if ((reserved[0]?.total || 0) + refund.amountPaise > payment.amountPaise - payment.refundPaise) {
    throw new Error('Refund amount is no longer available')
  }

  // Atomically claim refund from requested/failed -> approved -> processing so concurrent approvals cannot double-submit
  const claimed = await Refund.findOneAndUpdate(
    { _id: refund._id, status: { $in: ['requested', 'failed'] } },
    {
      $set: { status: 'approved', approvedBy: actorId },
      $push: { timeline: { status: 'approved', actor: actorId, source } },
    },
    { returnDocument: 'after' }
  )
  if (!claimed) {
    const latest = await Refund.findById(refund._id)
    if (latest && ['approved', 'processing', 'processed'].includes(latest.status)) {
      return latest
    }
    const err = new Error('Refund request is already rejected or unavailable')
    err.status = 409
    throw err
  }
  refund = claimed
  refund.status = 'processing'
  refund.timeline.push({ status: 'processing', actor: actorId, source })
  await refund.save()

  if (payment.gatewayPaymentId.startsWith('OFFLINE-') || (process.env.NODE_ENV !== 'production' && payment.gatewayPaymentId.startsWith('pay_sim_'))) {
    const modeSource = payment.gatewayPaymentId.startsWith('OFFLINE-') ? 'offline_refund' : 'simulated_refund'
    return finalizeRefund(refund, `RFD-${refund.refundId}`, modeSource)
  }

  const refundMode = payment.gatewayMode === 'live' ? 'live' : 'test'
  if (refundMode === 'live' && !isLiveEnvironmentAllowed()) {
    refund.status = 'failed'
    refund.timeline.push({ status: 'failed', actor: actorId, source: 'env_guard' })
    await refund.save()
    throw new Error('Razorpay Live Mode refunds are disabled in this environment')
  }
  let gwCreds
  try {
    gwCreds = await resolveHospitalGatewayCredentials(payment.hospital, {
      provider: payment.gatewayProvider || 'razorpay',
      mode: refundMode,
      allowInactive: true,
      credentialVersion: payment.credentialVersion,
    })
  } catch (credErr) {
    refund.status = 'failed'
    refund.timeline.push({ status: 'failed', actor: actorId, source: 'credential_resolution', note: String(credErr.message || 'Credential error').slice(0, 200) })
    await refund.save()
    throw credErr
  }
  const keyId = gwCreds?.keyId || ''
  const keySecret = gwCreds?.keySecret || ''
  if (!keyId || !keySecret) {
    refund.status = 'failed'
    refund.timeline.push({ status: 'failed', actor: actorId, source: 'missing_credentials' })
    await refund.save()
    throw new Error(`Hospital Razorpay ${refundMode} credentials are not configured`)
  }

  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`

  // Reconcile existing gateway refunds BEFORE submitting another refund (prevents duplicate refunds after ambiguous retries)
  try {
    const listResp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.gatewayPaymentId)}/refunds`, {
      headers: { Authorization: authHeader },
      signal: AbortSignal.timeout(8000),
    })
    if (listResp.ok) {
      const listData = await listResp.json().catch(() => ({}))
      const items = Array.isArray(listData?.items) ? listData.items : []
      const existing = items.find((r) =>
        (refund.gatewayRefundId && r.id === refund.gatewayRefundId) ||
        r.receipt === refund.refundId ||
        r.notes?.refundId === refund.refundId
      )
      if (existing && existing.amount === refund.amountPaise && existing.status !== 'failed') {
        refund.gatewayRefundId = existing.id
        console.info('[razorpay] refund.reconciled_existing', JSON.stringify({
          refundId: refund.refundId,
          gatewayRefundId: existing.id,
          gatewayStatus: existing.status,
          gatewayMode: refundMode,
          keyId: maskKeyId(keyId),
        }))
        if (existing.status === 'processed') {
          return finalizeRefund(refund, existing.id, 'gateway_reconcile')
        }
        refund.timeline.push({ status: 'processing', actor: actorId, source: 'gateway_reconcile' })
        await refund.save()
        return refund
      }
    }
  } catch (reconcileErr) {
    console.warn('[razorpay] refund.pre_reconcile_skipped', JSON.stringify({
      refundId: refund.refundId,
      gatewayMode: refundMode,
      reason: String(reconcileErr.message || 'timeout').slice(0, 120),
    }))
  }

  let response
  let gateway
  try {
    response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.gatewayPaymentId)}/refund`, {
      method: 'POST',
      headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: refund.amountPaise,
        receipt: refund.refundId,
        notes: { refundId: refund.refundId, reason: String(refund.reason || '').slice(0, 200), gatewayMode: refundMode },
      }),
      signal: AbortSignal.timeout(12000),
    })
    gateway = await response.json().catch(() => ({}))
  } catch (error) {
    console.warn('[razorpay] refund.transport_error', JSON.stringify({
      refundId: refund.refundId,
      paymentId: payment.paymentId,
      gatewayPaymentId: payment.gatewayPaymentId,
      gatewayMode: refundMode,
      keyId: maskKeyId(keyId),
      error: String(error.message || 'Network timeout').slice(0, 160),
    }))
    refund.status = 'failed'
    refund.timeline.push({ status: 'failed', actor: actorId, source: 'gateway_transport', note: String(error.message || 'Transport error').slice(0, 200) })
    await refund.save()
    throw Object.assign(new Error('Could not reach Razorpay refund API; safe to retry after checking status.'), { status: 502 })
  }

  if (!response.ok || !gateway?.id || gateway.amount !== refund.amountPaise) {
    const gwErr = gateway?.error || {}
    const safeErrorCode = String(gwErr.code || 'GATEWAY_REJECTED').slice(0, 64)
    const safeErrorDesc = String(gwErr.description || 'Gateway did not accept the refund').slice(0, 200)
    const safeErrorSource = String(gwErr.source || '').slice(0, 64)
    const safeErrorReason = String(gwErr.reason || '').slice(0, 64)
    console.warn('[razorpay] refund.rejected', JSON.stringify({
      refundId: refund.refundId,
      paymentId: payment.paymentId,
      gatewayPaymentId: payment.gatewayPaymentId,
      gatewayMode: refundMode,
      keyId: maskKeyId(keyId),
      amountPaise: refund.amountPaise,
      httpStatus: response.status,
      errorCode: safeErrorCode,
      errorDescription: safeErrorDesc,
      errorSource: safeErrorSource,
      errorReason: safeErrorReason,
    }))
    refund.status = 'failed'
    refund.timeline.push({
      status: 'failed',
      actor: actorId,
      source: 'gateway',
      note: `${safeErrorCode}: ${safeErrorDesc}`.slice(0, 240),
    })
    await refund.save()
    throw Object.assign(new Error(`Gateway did not accept the refund (${safeErrorCode}: ${safeErrorDesc})`), { status: 502 })
  }

  refund.gatewayRefundId = gateway.id
  console.info('[razorpay] refund.submitted', JSON.stringify({
    refundId: refund.refundId,
    gatewayRefundId: gateway.id,
    gatewayStatus: gateway.status,
    gatewayMode: refundMode,
    keyId: maskKeyId(keyId),
    amountPaise: refund.amountPaise,
  }))
  if (gateway.status === 'processed') return finalizeRefund(refund, gateway.id, 'gateway_response')
  if (gateway.status === 'failed') {
    refund.status = 'failed'
    refund.timeline.push({ status: 'failed', actor: actorId, source: 'gateway_response' })
  }
  await refund.save()
  return refund
}

router.post('/portal/:slug/orders', requirePatientPortal, orderLimit, [body('serviceType').isIn(['appointment','test_booking','admission','revisit','discharge','pharmacy_sale','patient_bill']), body('serviceReference').isString().isLength({ min: 3, max: 80 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid payment details' })
    const gwDoc = await HospitalPaymentGateway.findOne({ hospital: req.patientPortal.hospitalId, provider: 'razorpay' }).lean()
    let creds = null
    try {
      creds = await resolveHospitalGatewayCredentials(req.patientPortal.hospitalId, { provider: 'razorpay' })
    } catch (gwErr) {
      return res.status(gwErr.status || 400).json({ success: false, message: gwErr.message })
    }
    const canSimulate = process.env.NODE_ENV === 'test' && !gwDoc && !creds
    if (!creds && !canSimulate) {
      return res.status(503).json({ success: false, message: 'Online payment gateway is not configured or enabled for this hospital' })
    }
    const patient = await Patient.findById(req.patientPortal.patientId).select('_id patientId fullName')
    const portalPayerCategory = req.body.serviceType === 'patient_bill' ? 'patient_attendant' : ''
    const { payment, hospital, gatewayConfig, simulated } = await createOrReusePayment(req.patientPortal.hospitalId, patient, req.body.serviceType, req.body.serviceReference, { allowSimulated: canSimulate, payerCategory: portalPayerCategory })
    return res.status(201).json({ success: true, data: { paymentId: payment.paymentId, orderId: payment.gatewayOrderId, keyId: simulated ? 'rzp_test_simulated' : gatewayConfig.keyId, gatewayMode: simulated ? 'test' : gatewayConfig.mode, amount: payment.amountPaise, currency: payment.currency, hospitalName: hospital?.name || 'Careflow Hospital', patientName: patient.fullName, serviceDescription: payment.description, simulated } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'A payment order is already being created. Retry shortly.' }); if (/not payable|not found|not configured|already paid|no payable|disabled|estimate|approved|merchant|suspended/.test(error.message)) return res.status(error.status || 400).json({ success: false, message: message(error) }); return next(error) }
})

router.post('/portal/:slug/verify-simulated', requirePatientPortal, [body('paymentId').isString().isLength({ min: 4, max: 80 }), body('outcome').isIn(['captured', 'failed', 'cancelled'])], async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === 'production' || gatewayConfigured()) return res.status(403).json({ success: false, message: 'Simulated checkout is disabled when live/gateway mode is active' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid simulated payment request' })
    const payment = await Payment.findOne({ paymentId: req.body.paymentId, hospital: req.patientPortal.hospitalId, patient: req.patientPortal.patientId })
    if (!payment) return res.status(404).json({ success: false, message: 'Payment order not found' })
    if (!payment.gatewayOrderId?.startsWith('order_sim_')) return res.status(400).json({ success: false, message: 'Not a simulated payment order' })
    if (['captured', 'partially_refunded', 'refunded'].includes(payment.status)) return res.json({ success: true, data: { paymentId: payment.paymentId, status: payment.status } })
    if (req.body.outcome === 'captured') {
      const done = await capture(payment, `pay_sim_${crypto.randomUUID()}`, 'simulated_test', 'simulated_checkout')
      return res.json({ success: true, data: { paymentId: done.paymentId, status: done.status } })
    }
    if (req.body.outcome === 'failed') {
      payment.status = 'failed'
      payment.activeServiceKey = undefined
      payment.timeline.push({ status: 'failed', source: 'simulated_checkout' })
      await payment.save()
      return res.json({ success: true, data: { paymentId: payment.paymentId, status: 'failed' } })
    }
    payment.timeline.push({ status: 'cancelled', source: 'simulated_checkout' })
    await payment.save()
    return res.json({ success: true, data: { paymentId: payment.paymentId, status: 'pending' } })
  } catch (error) { return next(error) }
})

router.post('/portal/:slug/verify', requirePatientPortal, [body('razorpay_order_id').isString(), body('razorpay_payment_id').isString(), body('razorpay_signature').isHexadecimal().isLength({ min: 64, max: 64 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid verification details' })
    const payment = await Payment.findOne({ gatewayOrderId: req.body.razorpay_order_id, hospital: req.patientPortal.hospitalId, patient: req.patientPortal.patientId })
    if (!payment) return res.status(404).json({ success: false, message: 'Payment order not found' })
    const mode = payment.gatewayMode === 'live' ? 'live' : 'test'
    if (mode === 'live' && !isLiveEnvironmentAllowed()) return res.status(403).json({ success: false, message: 'Razorpay Live Mode is disabled in this environment' })
    const creds = await resolveHospitalGatewayCredentials(payment.hospital, {
      provider: payment.gatewayProvider || 'razorpay',
      mode,
      allowInactive: true,
      credentialVersion: payment.credentialVersion,
    })
    if (!creds?.keyId || !creds?.keySecret) return res.status(503).json({ success: false, message: `Hospital Razorpay ${mode} credentials are not configured` })
    const adapter = getGatewayAdapter(creds.provider)
    if (!adapter.verifyCheckoutSignature({ keySecret: creds.keySecret }, { orderId: payment.gatewayOrderId, paymentId: req.body.razorpay_payment_id, signature: req.body.razorpay_signature })) {
      return res.status(400).json({ success: false, message: 'Payment signature is invalid' })
    }
    if (['captured','partially_refunded','refunded'].includes(payment.status)) return res.json({ success: true, data: { paymentId: payment.paymentId, status: payment.status } })
    const fetched = await adapter.fetchPaymentStatus({ keyId: creds.keyId, keySecret: creds.keySecret }, { paymentId: req.body.razorpay_payment_id })
    const remote = fetched.remote || {}
    if (!fetched.ok || remote.order_id !== payment.gatewayOrderId || remote.amount !== payment.amountPaise || remote.currency !== payment.currency) return res.status(400).json({ success: false, message: 'Gateway payment does not match this order' })
    if (remote.status === 'captured') { const done = await capture(payment, remote.id, remote.method, 'patient_checkout', { gatewayFeePaise: Number(remote.fee || 0), gatewayTaxPaise: Number(remote.tax || 0) }); return res.json({ success: true, data: { paymentId: done.paymentId, status: done.status } }) }
    if (remote.status === 'authorized') { payment.status = 'authorized'; payment.gatewayPaymentId = remote.id; payment.gatewayStatusAt = remote.created_at ? new Date(remote.created_at * 1000) : new Date(); payment.timeline.push({ status: 'authorized', source: 'patient_checkout' }); await payment.save(); return res.json({ success: true, data: { paymentId: payment.paymentId, status: 'authorized' } }) }
    return res.json({ success: true, data: { paymentId: payment.paymentId, status: 'pending' } })
  } catch (error) { return next(error) }
})

router.get('/portal/:slug/history', requirePatientPortal, async (req, res, next) => {
  try { const rows = await Payment.find({ hospital: req.patientPortal.hospitalId, patient: req.patientPortal.patientId }).select('paymentId serviceType serviceReference description amountPaise currency status createdAt capturedAt').sort({ createdAt: -1 }).limit(50).lean(); const invoices=await Invoice.find({hospital:req.patientPortal.hospitalId,patient:req.patientPortal.patientId,payment:{$in:rows.map(r=>r._id)}}).select('_id payment invoiceNumber').lean(); const map=new Map(invoices.map(i=>[String(i.payment),i])); return res.json({ success: true, data: { payments: rows.map(r=>({...r,invoice:map.get(String(r._id))||null})) } }) } catch (error) { return next(error) }
})
router.get('/portal/:slug/status/:paymentId', requirePatientPortal, async(req,res,next)=>{try{const payment=await Payment.findOne({paymentId:req.params.paymentId,hospital:req.patientPortal.hospitalId,patient:req.patientPortal.patientId}).select('_id paymentId status').lean();if(!payment)return res.status(404).json({success:false,message:'Payment not found'});const invoice=payment.status==='captured'?await Invoice.findOne({payment:payment._id}).select('_id invoiceNumber').lean():null;return res.json({success:true,data:{paymentId:payment.paymentId,status:payment.status,invoice}})}catch(error){return next(error)}})
const PAYER_LABEL_MAP = {
  patient_attendant: 'Patient / Attendant',
  insurance_tpa: 'Insurance Company / TPA',
  government_scheme: 'Government Health Scheme',
  corporate_employer: 'Corporate / Employer',
  charity_sponsor: 'Charity / Sponsor',
  other_authorized: 'Other Authorized Payer',
}
function invoicePdfLines(invoice) {
  const lines = [
    `Receipt ${invoice.invoiceNumber}`,
    invoice.hospitalSnapshot.address,
    `Patient: ${invoice.patientSnapshot.name} (${invoice.patientSnapshot.patientId})`,
    ...(invoice.patientSnapshot.address ? [invoice.patientSnapshot.address] : []),
    `Service: ${invoice.serviceDescription}`,
    ...(invoice.payerCategory ? [`Payment Received From: ${PAYER_LABEL_MAP[invoice.payerCategory] || invoice.payerCategory}${invoice.payerName ? ` (${invoice.payerName})` : ''}`] : []),
    `Actual Amount Received: ${invoice.currency} ${(invoice.amountPaise / 100).toFixed(2)}`,
    `Payment Mode: ${invoice.paymentMethod || 'Razorpay'}`,
    `Transaction Reference: ${invoice.paymentReference || invoice.gatewayPaymentId || 'N/A'}`,
  ]
  if (invoice.billSummary?.totalPaise > 0) {
    const s = invoice.billSummary
    lines.push(
      `Total Medical Bill: ${invoice.currency} ${(s.totalPaise / 100).toFixed(2)}`,
      `Patient Responsibility: ${invoice.currency} ${(s.patientResponsibilityPaise / 100).toFixed(2)} (Paid: ${(s.patientPaidPaise / 100).toFixed(2)}, Remaining: ${(s.patientBalancePaise / 100).toFixed(2)})`,
      `Insurer / Sponsor Responsibility: ${invoice.currency} ${(s.insurerReceivablePaise / 100).toFixed(2)} (Paid: ${(s.insurerPaidPaise / 100).toFixed(2)}, Remaining: ${(s.insurerBalancePaise / 100).toFixed(2)})`,
      `Total Remaining Balance: ${invoice.currency} ${(s.totalBalancePaise / 100).toFixed(2)}`,
    )
  }
  lines.push(`Date: ${new Date(invoice.paidAt).toISOString()}`)
  return lines
}

router.get('/portal/:slug/invoices/:invoiceId.pdf', requirePatientPortal, async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.invoiceId, hospital: req.patientPortal.hospitalId, patient: req.patientPortal.patientId }).lean()
    if (!invoice) return res.status(404).json({ success: false, message: 'Receipt not found' })
    const pdf = await generateInvoiceReceiptPdf({ invoice })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (error) { return next(error) }
})

router.post('/orders', protect, requirePermission('accounts:create'), orderLimit, [body('patientId').isMongoId(), body('serviceType').isIn(['appointment','test_booking','admission','revisit','discharge','pharmacy_sale','patient_bill']), body('serviceReference').isMongoId()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid payment details' })
    const scope = await resolveHospital(req, req.body.hospitalId); if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const patient = await Patient.findOne({ _id: req.body.patientId, hospital: scope.hospitalId, isActive: true }).select('_id patientId fullName')
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })
    const { payment, hospital, gatewayConfig } = await createOrReusePayment(scope.hospitalId, patient, req.body.serviceType, req.body.serviceReference)
    return res.status(201).json({ success: true, data: { paymentId: payment.paymentId, orderId: payment.gatewayOrderId, keyId: gatewayConfig.keyId, gatewayMode: gatewayConfig.mode, amount: payment.amountPaise, currency: payment.currency, hospitalName: hospital.name, patientName: patient.fullName, serviceDescription: payment.description } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'A payment order is already being created for this service. Retry in a moment.' }); if (/not payable|not found|no payable|disabled|configured|estimate|approved|merchant/.test(error.message)) return res.status(400).json({ success: false, message: message(error) }); return next(error) }
})

router.post('/verify', protect, requirePermission('accounts:create'), [body('razorpay_order_id').isString().isLength({ min: 3, max: 100 }), body('razorpay_payment_id').isString().isLength({ min: 3, max: 100 }), body('razorpay_signature').isHexadecimal().isLength({ min: 64, max: 64 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid verification details' })
    const payment = await Payment.findOne({ gatewayOrderId: req.body.razorpay_order_id, ...hospitalFilter(req, req.body.hospitalId) })
    if (!payment) return res.status(404).json({ success: false, message: 'Payment order not found' })
    const mode = payment.gatewayMode === 'live' ? 'live' : 'test'
    if (mode === 'live' && !isLiveEnvironmentAllowed()) return res.status(403).json({ success: false, message: 'Razorpay Live Mode is disabled in this environment' })
    const creds = await resolveHospitalGatewayCredentials(payment.hospital, {
      provider: payment.gatewayProvider || 'razorpay',
      mode,
      allowInactive: true,
      credentialVersion: payment.credentialVersion,
    })
    if (!creds?.keyId || !creds?.keySecret) return res.status(503).json({ success: false, message: `Hospital Razorpay ${mode} credentials are not configured` })
    const adapter = getGatewayAdapter(creds.provider)
    if (!adapter.verifyCheckoutSignature({ keySecret: creds.keySecret }, { orderId: payment.gatewayOrderId, paymentId: req.body.razorpay_payment_id, signature: req.body.razorpay_signature })) {
      return res.status(400).json({ success: false, message: 'Payment signature is invalid' })
    }
    if (['captured','partially_refunded','refunded'].includes(payment.status)) return res.json({ success: true, data: { paymentId: payment.paymentId, status: payment.status } })
    const fetched = await adapter.fetchPaymentStatus({ keyId: creds.keyId, keySecret: creds.keySecret }, { paymentId: req.body.razorpay_payment_id })
    const remote = fetched.remote || {}
    if (!fetched.ok || remote.order_id !== payment.gatewayOrderId || remote.amount !== payment.amountPaise || remote.currency !== payment.currency || !['authorized','captured'].includes(remote.status)) return res.status(400).json({ success: false, message: 'Gateway payment details do not match this order' })
    if (remote.status === 'authorized') { payment.status = 'authorized'; payment.gatewayPaymentId = remote.id; payment.gatewayStatusAt = remote.created_at ? new Date(remote.created_at * 1000) : new Date(); payment.timeline.push({ status: 'authorized', source: 'gateway_verification' }); await payment.save(); return res.json({ success: true, data: { paymentId: payment.paymentId, status: payment.status } }) }
    const updated = await capture(payment, remote.id, remote.method, 'checkout_verification', { gatewayFeePaise: Number(remote.fee || 0), gatewayTaxPaise: Number(remote.tax || 0) })
    return res.json({ success: true, data: { paymentId: updated.paymentId, status: updated.status } })
  } catch (error) { return next(error) }
})

const ALLOWED_OFFLINE_MODES = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other', 'card']
const ALLOWED_PAYER_CATEGORIES = ['patient_attendant', 'insurance_tpa', 'government_scheme', 'corporate_employer', 'charity_sponsor', 'other_authorized']
router.post('/offline-payments', protect, requirePermission('accounts:create'), [
  body('patientId').isMongoId(),
  body('serviceType').isIn(['appointment','test_booking','admission','revisit','discharge','pharmacy_sale','patient_bill']),
  body('serviceReference').isString().isLength({ min: 3, max: 80 }),
  body('amountPaise').isInt({ min: 1 }),
  body('paymentMethod').isIn(ALLOWED_OFFLINE_MODES),
  body('payerCategory').optional({ values: 'falsy' }).isIn(ALLOWED_PAYER_CATEGORIES),
  body('payerName').optional().isString().trim().isLength({ max: 140 }),
  body('referenceNumber').optional({ values: 'falsy' }).isString().trim().isLength({ min: 2, max: 100 }),
  body('transactionDate').optional({ values: 'falsy' }).isISO8601(),
  body('evidenceNote').optional().isString().trim().isLength({ max: 500 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid offline payment details' })
    const mode = req.body.paymentMethod
    const payerCategory = req.body.payerCategory || (req.body.serviceType === 'patient_bill' ? 'patient_attendant' : '')
    const payerName = String(req.body.payerName || '').trim().slice(0, 140)
    const refInput = String(req.body.referenceNumber || '').trim()
    const evidenceNote = String(req.body.evidenceNote || '').trim()
    if (mode !== 'cash' && refInput.length < 3) {
      return res.status(400).json({ success: false, message: 'A payment reference number (min 3 characters) is required for non-cash payments' })
    }
    if (INSURER_PAYER_CATEGORIES.has(payerCategory)) {
      if (refInput.length < 3) {
        return res.status(400).json({ success: false, message: 'A settlement/UTR reference number (min 3 characters) is required for insurer/sponsor settlements' })
      }
      if (evidenceNote.length < 3) {
        return res.status(400).json({ success: false, message: 'An authorization or evidence note (min 3 characters) is required for insurer/sponsor settlements' })
      }
    }
    const scope = await resolveHospital(req, req.body.hospitalId); if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const patient = await Patient.findOne({ _id: req.body.patientId, hospital: scope.hospitalId, isActive: true }).select('_id')
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })
    const idempotencyKey = String(req.get('idempotency-key') || req.body.idempotencyKey || '').trim().slice(0, 100)
    if (idempotencyKey && await Payment.exists({ hospital: scope.hospitalId, idempotencyKey })) {
      return res.status(409).json({ success: false, message: 'Duplicate payment submission detected' })
    }
    const reference = refInput || `CASH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
    if (await Payment.exists({ hospital: scope.hospitalId, gatewayPaymentId: `OFFLINE-${reference}` })) return res.status(409).json({ success: false, message: 'Payment reference already recorded' })
    const quoted = await quote(req.body.serviceType, req.body.serviceReference, scope.hospitalId, patient._id, { payerCategory })
    const amountPaise = Number(req.body.amountPaise); if (amountPaise > quoted.amountPaise) return res.status(400).json({ success: false, message: 'Offline payment exceeds the outstanding balance for the selected payer' })
    const txDate = req.body.transactionDate ? new Date(req.body.transactionDate) : new Date()
    const normalizedMode = mode === 'card' ? 'debit_card' : mode
    const payment = await Payment.create({
      paymentId: `PAY-${crypto.randomUUID()}`,
      hospital: scope.hospitalId,
      patient: patient._id,
      serviceType: req.body.serviceType,
      serviceReference: quoted.service._id,
      amountPaise,
      currency: 'INR',
      description: quoted.description,
      status: 'pending',
      paymentMethod: normalizedMode,
      paymentMode: normalizedMode,
      payerCategory,
      payerName,
      idempotencyKey,
      paymentReference: reference,
      referenceNumber: reference,
      transactionDate: txDate,
      authorizedBy: req.user._id,
      evidenceNote,
      gatewayPaymentId: `OFFLINE-${reference}`,
      timeline: [{ status: 'created', source: 'offline', note: evidenceNote }],
    })
    const captured = await require('../services/payments').capture(payment, `OFFLINE-${reference}`, normalizedMode, 'offline')
    await recordAudit(req, { action: 'accounts.offline_payment.record', hospital: scope.hospitalId, resource: 'Payment', resourceId: captured._id, details: { paymentMode: normalizedMode, payerCategory, reference } })
    return res.status(201).json({ success: true, data: { payment: captured } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'Payment reference or idempotency key already recorded' }); if (error.status === 409) return res.status(409).json({ success: false, message: error.message }); if (/not payable|no payable|not found|already paid|No remaining/.test(error.message)) return res.status(400).json({ success: false, message: error.message }); return next(error) }
})

router.get('/patients/:patientId/encounters', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.patientId)) return res.status(400).json({ success: false, message: 'Invalid patient ID' })
    const scope = await resolveHospital(req, req.query.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const Appointment = require('../models/Appointment')
    const Admission = require('../models/Admission')
    const EmergencyCase = require('../models/EmergencyCase')
    const PatientBill = require('../models/PatientBill')
    const [patient, appts, admissions, emergencies, existingBills] = await Promise.all([
      Patient.findOne({ _id: req.params.patientId, hospital: scope.hospitalId }).select('patientId fullName mobile arrivalSource arrivalSourceDetails billingCategory billingInsurance').lean(),
      Appointment.find({ hospital: scope.hospitalId, patient: req.params.patientId, bookingStatus: { $ne: 'cancelled' } }).populate('doctor', 'fullName').sort({ appointmentDate: -1 }).limit(25).lean(),
      Admission.find({ hospital: scope.hospitalId, patient: req.params.patientId, status: { $nin: ['rejected', 'cancelled'] } }).sort({ createdAt: -1 }).limit(25).lean(),
      EmergencyCase.find({ hospital: scope.hospitalId, patient: req.params.patientId }).sort({ arrivedAt: -1 }).limit(25).lean(),
      PatientBill.find({ hospital: scope.hospitalId, patient: req.params.patientId, paymentStatus: { $ne: 'void' } }).select('encounterType encounterId billNumber').lean(),
    ])
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })
    const billedKeys = new Set(existingBills.filter((b) => b.encounterId).map((b) => `${b.encounterType}:${b.encounterId}`))
    const encounters = [
      ...appts.map((a) => ({
        encounterType: 'opd_appointment',
        encounterId: String(a._id),
        encounterRef: a.appointmentId,
        label: `OPD · ${a.appointmentId} (${a.doctor?.fullName || 'Doctor'})`,
        visitType: a.visitType || 'opd',
        date: a.appointmentDate || a.createdAt,
        suggestedFeePaise: a.paymentStatus === 'paid' ? 0 : Math.round(Number(a.consultationFee || 0) * 100),
        arrivalSource: a.arrivalSource || patient.arrivalSource || '',
        arrivalSourceDetails: a.arrivalSourceDetails || patient.arrivalSourceDetails || '',
        billingCategory: a.billingCategory || patient.billingCategory || 'self_pay',
        billingInsurance: a.billingInsurance || patient.billingInsurance || {},
        alreadyBilled: billedKeys.has(`opd_appointment:${a._id}`) || a.paymentStatus === 'paid',
      })),
      ...admissions.map((ad) => ({
        encounterType: 'ipd_admission',
        encounterId: String(ad._id),
        encounterRef: ad.admissionId,
        label: `IPD · ${ad.admissionId} (${ad.status})`,
        visitType: ad.isEmergency ? 'emergency' : 'ipd',
        date: ad.createdAt,
        suggestedFeePaise: 0,
        arrivalSource: ad.arrivalSource || patient.arrivalSource || '',
        arrivalSourceDetails: ad.arrivalSourceDetails || patient.arrivalSourceDetails || '',
        billingCategory: ad.billingCategory || patient.billingCategory || 'self_pay',
        billingInsurance: ad.billingInsurance || patient.billingInsurance || {},
        alreadyBilled: billedKeys.has(`ipd_admission:${ad._id}`),
      })),
      ...emergencies.map((em) => ({
        encounterType: 'emergency',
        encounterId: String(em._id),
        encounterRef: em.caseNumber,
        label: `Emergency · ${em.caseNumber} (${em.status})`,
        visitType: 'emergency',
        date: em.arrivedAt || em.createdAt,
        suggestedFeePaise: 0,
        arrivalSource: em.arrivalSource || patient.arrivalSource || '',
        arrivalSourceDetails: em.arrivalSourceDetails || patient.arrivalSourceDetails || '',
        billingCategory: em.billingCategory || patient.billingCategory || 'self_pay',
        billingInsurance: em.billingInsurance || patient.billingInsurance || {},
        alreadyBilled: billedKeys.has(`emergency:${em._id}`),
      })),
    ]
    return res.json({ success: true, data: { patient, encounters } })
  } catch (error) { return next(error) }
})

router.post('/bills', protect, requirePermission('accounts:create'), [
  body('patientId').isMongoId(),
  body('lineItems').isArray({ min: 1, max: 50 }),
  body('lineItems.*.description').isString().trim().isLength({ min: 2, max: 240 }),
  body('lineItems.*.quantity').isInt({ min: 1, max: 10000 }),
  body('lineItems.*.unitRatePaise').isInt({ min: 0, max: 1000000000 }),
  body('encounterType').optional().isIn(['opd_appointment', 'ipd_admission', 'emergency', 'other']),
  body('arrivalSource').optional().isIn(['', 'self_walk_in', 'doctor_referral', 'hospital_referral', 'ambulance', 'other']),
  body('billingCategory').optional().isIn(['self_pay', 'health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored', 'other']),
  body('discountPaise').optional().isInt({ min: 0, max: 1000000000 }),
  body('taxRatePercent').optional().isFloat({ min: 0, max: 28 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid bill details' })
    const scope = await resolveHospital(req, req.body.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const PatientBill = require('../models/PatientBill')
    const { nextCounter } = require('../services/sequence')
    const patient = await Patient.findOne({ _id: req.body.patientId, hospital: scope.hospitalId, isActive: true }).select('patientId fullName arrivalSource arrivalSourceDetails billingCategory billingInsurance').lean()
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })

    const discountPaise = Math.max(0, Math.round(Number(req.body.discountPaise || 0)))
    if (discountPaise > 0) {
      const perms = req.user?.effectivePermissions || []
      const canDiscount = req.user.role === 'super_admin' || req.user.role === 'hospital_admin' || perms.includes('*') || perms.includes('accounts:manage') || perms.includes('accounts:approve')
      if (!canDiscount) {
        return res.status(403).json({ success: false, message: 'You do not have permission to apply discounts' })
      }
    }

    const encounterType = req.body.encounterType || 'other'
    const encounterId = String(req.body.encounterId || '').trim()
    if (encounterId && encounterType !== 'other') {
      const dupBill = await PatientBill.findOne({ hospital: scope.hospitalId, encounterType, encounterId, paymentStatus: { $ne: 'void' } }).select('billNumber').lean()
      if (dupBill) {
        return res.status(409).json({ success: false, message: `An active bill (${dupBill.billNumber}) already exists for this encounter` })
      }
      if (encounterType === 'opd_appointment' && mongoose.isValidObjectId(encounterId)) {
        const paidAppt = await require('../models/Appointment').findOne({ _id: encounterId, hospital: scope.hospitalId, paymentStatus: 'paid' }).select('appointmentId').lean()
        if (paidAppt) {
          return res.status(409).json({ success: false, message: `Appointment ${paidAppt.appointmentId} is already paid` })
        }
      }
    }

    const normalizedItems = req.body.lineItems.map((item) => {
      const qty = Math.max(1, Math.round(Number(item.quantity || 1)))
      const unitRatePaise = Math.max(0, Math.round(Number(item.unitRatePaise || 0)))
      return {
        description: String(item.description).trim().slice(0, 240),
        serviceCode: String(item.serviceCode || '').trim().slice(0, 60),
        sourceServiceType: String(item.sourceServiceType || '').trim().slice(0, 40),
        sourceServiceId: String(item.sourceServiceId || '').trim().slice(0, 80),
        quantity: qty,
        unitRatePaise,
        amountPaise: qty * unitRatePaise,
      }
    })
    const subtotalPaise = normalizedItems.reduce((s, x) => s + x.amountPaise, 0)
    if (subtotalPaise <= 0) return res.status(400).json({ success: false, message: 'Bill subtotal must be greater than zero' })
    const clampedDiscount = Math.min(subtotalPaise, discountPaise)
    const taxablePaise = Math.max(0, subtotalPaise - clampedDiscount)
    const taxRatePercent = Math.min(28, Math.max(0, Number(req.body.taxRatePercent ?? 0)))
    const taxPaise = Math.round(taxablePaise * (taxRatePercent / 100))
    const totalPaise = taxablePaise + taxPaise
    if (totalPaise <= 0) return res.status(400).json({ success: false, message: 'Total payable must be greater than zero' })

    const billingCategory = req.body.billingCategory || patient.billingCategory || 'self_pay'
    const insInput = req.body.insuranceDetails || {}
    const isInsuredCategory = ['health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored'].includes(billingCategory)
    const approvedCoveragePaise = isInsuredCategory ? Math.min(totalPaise, Math.max(0, Math.round(Number(insInput.approvedCoveragePaise || 0)))) : 0
    const claimStatus = ['not_submitted', 'pre_auth_pending', 'pre_auth_approved', 'submitted', 'approved', 'partially_approved', 'rejected', 'settled'].includes(insInput.claimStatus) ? insInput.claimStatus : 'not_submitted'
    const insurerReceivablePaise = isInsuredCategory && ['pre_auth_approved', 'approved', 'partially_approved', 'settled'].includes(claimStatus) ? approvedCoveragePaise : 0
    const patientResponsibilityPaise = Math.max(0, totalPaise - insurerReceivablePaise)

    const seq = await nextCounter(`patient-bill-${scope.hospitalId}-${new Date().getFullYear()}`)
    const billNumber = `BILL-${new Date().getFullYear()}-${String(seq).padStart(6, '0')}`
    const bill = await PatientBill.create({
      billNumber,
      hospital: scope.hospitalId,
      patient: patient._id,
      encounterType,
      encounterId,
      encounterRef: String(req.body.encounterRef || '').trim().slice(0, 80),
      visitType: String(req.body.visitType || (encounterType === 'emergency' ? 'emergency' : encounterType === 'ipd_admission' ? 'ipd' : 'opd')).trim().slice(0, 60),
      arrivalSource: req.body.arrivalSource !== undefined ? req.body.arrivalSource : (patient.arrivalSource || ''),
      arrivalSourceDetails: String(req.body.arrivalSourceDetails ?? patient.arrivalSourceDetails ?? '').trim().slice(0, 300),
      billingCategory,
      insuranceDetails: {
        providerName: String(insInput.providerName || '').trim().slice(0, 140),
        policyNumber: String(insInput.policyNumber || '').trim().slice(0, 80),
        membershipId: String(insInput.membershipId || '').trim().slice(0, 80),
        authorizationRef: String(insInput.authorizationRef || '').trim().slice(0, 80),
        claimStatus,
        approvedCoveragePaise,
      },
      billDate: req.body.billDate ? new Date(req.body.billDate) : new Date(),
      dueDate: req.body.dueDate ? new Date(req.body.dueDate) : null,
      lineItems: normalizedItems,
      subtotalPaise,
      discountPaise: clampedDiscount,
      discountReason: String(req.body.discountReason || '').trim().slice(0, 240),
      taxRatePercent,
      taxPaise,
      totalPaise,
      amountPaidPaise: 0,
      balancePaise: totalPaise,
      patientResponsibilityPaise,
      insurerReceivablePaise,
      patientPaidPaise: 0,
      insurerPaidPaise: 0,
      patientBalancePaise: patientResponsibilityPaise,
      insurerBalancePaise: insurerReceivablePaise,
      paymentStatus: 'unpaid',
      notes: String(req.body.notes || '').trim().slice(0, 1000),
      createdBy: req.user._id,
    })

    await recordAudit(req, { action: 'accounts.bill.create', hospital: scope.hospitalId, resource: 'PatientBill', resourceId: bill._id, details: { billNumber, billingCategory, totalPaise } })
    const populated = await PatientBill.findById(bill._id).populate('patient', 'patientId fullName mobile').lean()
    return res.status(201).json({ success: true, data: { bill: populated } })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate bill number or encounter bill' })
    return next(error)
  }
})

router.get('/bills/:id.pdf', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid bill ID' })
    const PatientBill = require('../models/PatientBill')
    const bill = await PatientBill.findOne({ _id: req.params.id, ...hospitalFilter(req, req.query.hospitalId) }).populate('patient', 'patientId fullName mobile address').populate('hospital', 'name address phone email logoUrl settings.branding settings.currency').lean()
    if (!bill) return res.status(404).json({ success: false, message: 'Patient bill not found' })
    const billPayments = await Payment.find({ hospital: bill.hospital?._id || bill.hospital, serviceType: 'patient_bill', serviceReference: bill._id, status: { $in: ['captured', 'partially_refunded', 'refunded'] } }).select('paymentId amountPaise refundPaise paymentMethod paymentMode payerCategory payerName paymentReference referenceNumber gatewayPaymentId transactionDate capturedAt createdAt').sort({ capturedAt: 1, createdAt: 1 }).lean()
    const pdf = await generatePatientBillPdf({
      bill,
      hospital: bill.hospital,
      patient: bill.patient,
      payments: billPayments,
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${bill.billNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (error) { return next(error) }
})

router.get('/bills', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const PatientBill = require('../models/PatientBill')
    const filter = hospitalFilter(req, req.query.hospitalId)
    if (req.query.billingCategory && req.query.billingCategory !== 'all') filter.billingCategory = req.query.billingCategory
    if (req.query.paymentStatus && ['unpaid', 'partially_paid', 'paid', 'void'].includes(req.query.paymentStatus)) {
      filter.paymentStatus = req.query.paymentStatus
    }
    if (req.query.from || req.query.to) {
      filter.billDate = {}
      if (req.query.from && !Number.isNaN(Date.parse(req.query.from))) filter.billDate.$gte = new Date(req.query.from)
      if (req.query.to && !Number.isNaN(Date.parse(req.query.to))) {
        const toDt = new Date(req.query.to)
        toDt.setUTCHours(23, 59, 59, 999)
        filter.billDate.$lte = toDt
      }
    }
    let bills = await PatientBill.find(filter)
      .populate('patient', 'patientId fullName mobile')
      .sort({ billDate: -1, createdAt: -1 })
      .limit(200)
      .lean()
    const billIds = bills.map((b) => b._id)
    const payStats = billIds.length
      ? await Payment.aggregate([
          { $match: { hospital: bills[0].hospital, serviceType: 'patient_bill', serviceReference: { $in: billIds } } },
          { $group: { _id: '$serviceReference', count: { $sum: 1 }, refundedPaise: { $sum: '$refundPaise' } } },
        ])
      : []
    const statMap = new Map(payStats.map((s) => [String(s._id), s]))
    let mapped = bills.map((b) => {
      const bd = computeBillBreakdown(b)
      const st = statMap.get(String(b._id))
      return {
        ...b,
        ...bd,
        id: String(b._id),
        billId: String(b._id),
        reference: b.billNumber,
        serviceType: 'patient_bill',
        paidPaise: bd.amountPaidPaise,
        balancePaise: bd.totalBalancePaise,
        amountPaise: bd.totalBalancePaise,
        status: b.paymentStatus,
        paymentsCount: st?.count || 0,
        refundedPaise: st?.refundedPaise || 0,
      }
    })
    if (req.query.paymentStatus === 'refunded') {
      mapped = mapped.filter((b) => b.refundedPaise > 0)
    }
    const q = String(req.query.search || '').trim().toLowerCase()
    if (q) {
      mapped = mapped.filter((b) =>
        String(b.billNumber || '').toLowerCase().includes(q) ||
        String(b.patient?.fullName || '').toLowerCase().includes(q) ||
        String(b.patient?.patientId || '').toLowerCase().includes(q) ||
        String(b.patient?.mobile || '').toLowerCase().includes(q) ||
        String(b.insuranceDetails?.providerName || '').toLowerCase().includes(q)
      )
    }
    return res.json({ success: true, data: { bills: mapped } })
  } catch (error) { return next(error) }
})

router.get('/bills/:id', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid bill ID' })
    const PatientBill = require('../models/PatientBill')
    const bill = await PatientBill.findOne({ _id: req.params.id, ...hospitalFilter(req, req.query.hospitalId) }).populate('patient', 'patientId fullName mobile address').lean()
    if (!bill) return res.status(404).json({ success: false, message: 'Patient bill not found' })
    const b = computeBillBreakdown(bill)
    const payments = await Payment.find({ hospital: bill.hospital, serviceType: 'patient_bill', serviceReference: bill._id }).select('paymentId amountPaise refundPaise status paymentMethod payerCategory payerName paymentReference gatewayPaymentId evidenceNote capturedAt createdAt').sort({ createdAt: -1 }).lean()
    return res.json({ success: true, data: { bill: { ...bill, ...b, payments } } })
  } catch (error) { return next(error) }
})

router.get('/outstanding', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const filter = hospitalFilter(req, req.query.hospitalId)
    const Appointment = require('../models/Appointment')
    const TestBooking = require('../models/TestBooking')
    const DischargeRequest = require('../models/DischargeRequest')
    const { DispensingEvent } = require('../models/Operations')
    const PatientBill = require('../models/PatientBill')
    const [customBills, appts, tests, discharges, dispensings] = await Promise.all([
      PatientBill.find({ ...filter, paymentStatus: { $in: ['unpaid', 'partially_paid'] }, balancePaise: { $gt: 0 } }).populate('patient', 'patientId fullName mobile').sort({ billDate: -1, createdAt: -1 }).limit(100).lean(),
      Appointment.find({ ...filter, bookingStatus: { $ne: 'cancelled' }, paymentStatus: { $ne: 'paid' }, consultationFee: { $gt: 0 } }).populate('patient', 'patientId fullName').populate('doctor', 'fullName').sort({ createdAt: -1 }).limit(50).lean(),
      TestBooking.find({ ...filter, bookingStatus: { $nin: ['cancelled', 'rejected'] }, paymentStatus: { $ne: 'paid' } }).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).limit(50).lean(),
      DischargeRequest.find({ ...filter, status: { $ne: 'rejected' }, 'billing.pendingAmount': { $gt: 0 } }).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).limit(50).lean(),
      DispensingEvent.find({ ...filter, settledByDischarge: null, paymentStatus: { $in: ['pending', 'partially_paid'] } }).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).limit(50).lean(),
    ])
    const billedEncounterIds = new Set(customBills.filter((b) => b.encounterId).map((b) => String(b.encounterId)))
    let bills = [
      ...customBills.map((b) => {
        const bd = computeBillBreakdown(b)
        return {
          id: String(b._id),
          billId: String(b._id),
          reference: b.billNumber,
          billNumber: b.billNumber,
          serviceType: 'patient_bill',
          patient: b.patient,
          description: b.lineItems?.map((i) => i.description).slice(0, 2).join(', ') || b.billNumber,
          visitType: b.visitType || 'opd',
          billingCategory: b.billingCategory || 'self_pay',
          insuranceDetails: b.insuranceDetails || {},
          billDate: b.billDate || b.createdAt,
          dueDate: b.dueDate || null,
          totalPaise: bd.totalPaise,
          paidPaise: bd.amountPaidPaise,
          balancePaise: bd.totalBalancePaise,
          amountPaise: bd.totalBalancePaise,
          patientResponsibilityPaise: bd.patientResponsibilityPaise,
          insurerReceivablePaise: bd.insurerResponsibilityPaise,
          patientPaidPaise: bd.patientPaidPaise,
          insurerPaidPaise: bd.insurerPaidPaise,
          patientBalancePaise: bd.patientBalancePaise,
          insurerBalancePaise: bd.insurerBalancePaise,
          status: b.paymentStatus,
          createdAt: b.createdAt,
        }
      }),
      ...appts.filter((a) => !billedEncounterIds.has(String(a._id))).map((a) => {
        const tp = Math.round(Number(a.consultationFee || 0) * 100)
        return { id: String(a._id), reference: a.appointmentId, billNumber: a.appointmentId, serviceType: 'appointment', patient: a.patient, description: `Consultation · ${a.doctor?.fullName || a.appointmentId}`, visitType: a.visitType || 'opd', billingCategory: a.billingCategory || 'self_pay', billDate: a.appointmentDate || a.createdAt, dueDate: null, totalPaise: tp, paidPaise: 0, balancePaise: tp, amountPaise: tp, status: a.paymentStatus || 'pending', createdAt: a.createdAt }
      }),
      ...tests.map((t) => {
        const tp = Math.round((t.items || []).reduce((s, i) => s + Number(i.price || 0), 0) * 100)
        return { id: String(t._id), reference: t.bookingId, billNumber: t.bookingId, serviceType: 'test_booking', patient: t.patient, description: `Medical tests · ${t.bookingId}`, visitType: 'lab', billingCategory: 'self_pay', billDate: t.createdAt, dueDate: null, totalPaise: tp, paidPaise: 0, balancePaise: tp, amountPaise: tp, status: t.paymentStatus || 'pending', createdAt: t.createdAt }
      }).filter((b) => b.amountPaise > 0),
      ...discharges.map((d) => {
        const tp = Math.round(Number(d.billing?.totalAmount || d.billing?.pendingAmount || 0) * 100)
        const paid = Math.round(Number(d.billing?.amountPaid || 0) * 100)
        const due = Math.round(Number(d.billing?.pendingAmount || 0) * 100)
        return { id: String(d._id), reference: d.dischargeId, billNumber: d.dischargeId, serviceType: 'discharge', patient: d.patient, description: `Discharge bill · ${d.dischargeId}`, visitType: 'ipd', billingCategory: 'self_pay', billDate: d.createdAt, dueDate: null, totalPaise: tp, paidPaise: paid, balancePaise: due, amountPaise: due, status: 'pending', createdAt: d.createdAt }
      }),
      ...dispensings.map((p) => {
        const tp = p.totalPaise > 0 ? p.totalPaise : Math.round(Number(p.totalAmount || 0) * 100)
        const paid = Number(p.amountPaidPaise || 0)
        const due = Math.max(0, tp - Number(p.returnedPaise || 0) - paid)
        return { id: String(p._id), reference: p.receiptNumber, billNumber: p.receiptNumber, serviceType: 'pharmacy_sale', patient: p.patient, description: `Pharmacy · ${p.receiptNumber}`, visitType: 'pharmacy', billingCategory: 'self_pay', billDate: p.occurredAt || p.createdAt, dueDate: null, totalPaise: tp, paidPaise: paid, balancePaise: due, amountPaise: due, status: p.paymentStatus || 'pending', createdAt: p.occurredAt || p.createdAt }
      }).filter((b) => b.amountPaise > 0),
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))

    const catFilter = String(req.query.billingCategory || '').trim()
    if (catFilter && catFilter !== 'all') {
      bills = bills.filter((b) => b.billingCategory === catFilter)
    }
    const q = String(req.query.search || '').trim().toLowerCase()
    if (q) {
      bills = bills.filter((b) =>
        String(b.billNumber || b.reference || '').toLowerCase().includes(q) ||
        String(b.patient?.fullName || '').toLowerCase().includes(q) ||
        String(b.patient?.patientId || '').toLowerCase().includes(q) ||
        String(b.description || '').toLowerCase().includes(q)
      )
    }
    return res.json({ success: true, data: { bills } })
  } catch (error) { return next(error) }
})

router.get('/expenses', protect, requirePermission('accounts:view'), async (req, res, next) => { try { const filter = hospitalFilter(req, req.query.hospitalId); if (req.query.status) filter.status = req.query.status; const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25)); const [expenses, total] = await Promise.all([Expense.find(filter).populate('createdBy approvedBy', 'name').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Expense.countDocuments(filter)]); return res.json({ success: true, data: { expenses, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } }) } catch (error) { return next(error) } })
router.post('/expenses', protect, requirePermission('accounts:create'), [body('category').isString().trim().isLength({ min: 2, max: 80 }), body('amountPaise').isInt({ min: 1 }), body('description').isString().trim().isLength({ min: 3, max: 500 }), body('referenceNumber').isString().trim().isLength({ min: 3, max: 100 }), body('paymentMethod').isIn(['cash', 'bank_transfer', 'card', 'upi'])], async (req, res, next) => { try { if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid expense details' }); const scope = await resolveHospital(req, req.body.hospitalId); if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error }); const allowed = ['category', 'amountPaise', 'description', 'referenceNumber', 'paymentMethod', 'expenseDate', 'vendorName', 'notes']; const payload = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k))); const expense = await Expense.create({ ...payload, hospital: scope.hospitalId, createdBy: req.user._id }); await recordAudit(req, { action: 'accounts.expense.create', hospital: scope.hospitalId, resource: 'Expense', resourceId: expense._id }); return res.status(201).json({ success: true, data: { expense } }) } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'Expense reference already recorded' }); return next(error) } })
router.post('/expenses/:id/approve', protect, requireAnyPermission('accounts:approve', 'accounts:manage'), async (req, res, next) => { const session = await mongoose.startSession(); try { const scope = await resolveHospital(req, req.body.hospitalId); if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error }); let expense; await session.withTransaction(async () => { expense = await Expense.findOne({ _id: req.params.id, hospital: scope.hospitalId, status: 'requested' }).session(session); if (!expense) throw Object.assign(new Error('Expense request not found'), { status: 404 }); expense.status = 'approved'; expense.approvedBy = req.user._id; await expense.save({ session }); await LedgerEntry.create([{ hospital: expense.hospital, entryId: `LED-${crypto.randomUUID()}`, entryType: 'expense_recorded', referenceId: expense._id, transactionReference: expense.referenceNumber, paymentMethod: expense.paymentMethod, status: expense.status, debitPaise: expense.amountPaise, amountPaise: expense.amountPaise, currency: 'INR', description: `${expense.category}: ${expense.description}`, createdBy: req.user._id }], { session }) }); await recordAudit(req, { action: 'accounts.expense.approve', hospital: scope.hospitalId, resource: 'Expense', resourceId: expense._id }); return res.json({ success: true, data: { expense } }) } catch (error) { return next(error) } finally { await session.endSession() } })

router.get('/transactions', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const filter = hospitalFilter(req, req.query.hospitalId)
    if (req.query.status) filter.status = req.query.status
    if (req.query.serviceType) filter.serviceType = req.query.serviceType
    if (req.query.payerCategory && req.query.payerCategory !== 'all') filter.payerCategory = req.query.payerCategory
    if (req.query.paymentMode && req.query.paymentMode !== 'all') filter.paymentMethod = req.query.paymentMode
    if (req.query.from || req.query.to) { filter.createdAt = {}; if (req.query.from && !Number.isNaN(Date.parse(req.query.from))) filter.createdAt.$gte = new Date(req.query.from); if (req.query.to && !Number.isNaN(Date.parse(req.query.to))) { const toDt = new Date(req.query.to); toDt.setUTCHours(23, 59, 59, 999); filter.createdAt.$lte = toDt } }
    if (req.query.search) {
      const safe = String(req.query.search).trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const rx = new RegExp(safe, 'i')
      const PatientBill = require('../models/PatientBill')
      const [matchingPatients, matchingBills] = await Promise.all([
        Patient.find({ ...hospitalFilter(req, req.query.hospitalId), $or: [{ fullName: rx }, { patientId: rx }] }).select('_id').limit(50).lean(),
        PatientBill.find({ ...hospitalFilter(req, req.query.hospitalId), billNumber: rx }).select('_id').limit(50).lean(),
      ])
      filter.$or = [
        { paymentId: rx },
        { gatewayPaymentId: rx },
        { gatewayOrderId: rx },
        { paymentReference: rx },
        { referenceNumber: rx },
        { payerName: rx },
        { description: rx },
        ...(matchingPatients.length ? [{ patient: { $in: matchingPatients.map((p) => p._id) } }] : []),
        ...(matchingBills.length ? [{ serviceType: 'patient_bill', serviceReference: { $in: matchingBills.map((b) => b._id) } }] : []),
      ]
    }
    const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20))
    const [rows, total] = await Promise.all([Payment.find(filter).populate('patient','patientId fullName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Payment.countDocuments(filter)])
    const PatientBill = require('../models/PatientBill')
    const billRefs = rows.filter((r) => r.serviceType === 'patient_bill' && r.serviceReference).map((r) => r.serviceReference)
    const payIds = rows.map((r) => r._id)
    const [bills, invoices] = await Promise.all([
      billRefs.length ? PatientBill.find({ _id: { $in: billRefs } }).select('billNumber').lean() : [],
      payIds.length ? Invoice.find({ payment: { $in: payIds } }).select('_id payment invoiceNumber').lean() : [],
    ])
    const billMap = new Map(bills.map((b) => [String(b._id), b.billNumber]))
    const invMap = new Map(invoices.map((i) => [String(i.payment), i]))
    const enriched = rows.map((r) => {
      const inv = invMap.get(String(r._id))
      return {
        ...r,
        billNumber: r.serviceType === 'patient_bill' ? (billMap.get(String(r.serviceReference)) || '') : '',
        invoiceId: inv?._id ? String(inv._id) : '',
        invoiceNumber: inv?.invoiceNumber || '',
      }
    })
    return res.json({ success: true, data: { transactions: enriched, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})
function csvCell(value) {
  let s = String(value ?? '')
  if (/^[=+\-@]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

router.get('/transactions/export.csv', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const filter = hospitalFilter(req, req.query.hospitalId)
    if (req.query.status) filter.status = req.query.status
    if (req.query.serviceType) filter.serviceType = req.query.serviceType
    if (req.query.payerCategory && req.query.payerCategory !== 'all') filter.payerCategory = req.query.payerCategory
    if (req.query.paymentMode && req.query.paymentMode !== 'all') filter.paymentMethod = req.query.paymentMode
    if (req.query.from || req.query.to) {
      filter.createdAt = {}
      if (req.query.from && !Number.isNaN(Date.parse(req.query.from))) filter.createdAt.$gte = new Date(req.query.from)
      if (req.query.to && !Number.isNaN(Date.parse(req.query.to))) {
        const toDt = new Date(req.query.to)
        toDt.setUTCHours(23, 59, 59, 999)
        filter.createdAt.$lte = toDt
      }
    }
    const rows = await Payment.find(filter)
      .populate('patient', 'patientId fullName')
      .sort({ createdAt: -1 })
      .limit(1000)
      .lean()
    const header = [
      'Payment ID',
      'Date (UTC)',
      'Service Type',
      'Description',
      'Patient Name',
      'Patient ID',
      'Gateway Mode',
      'Payment Method',
      'Status',
      'Amount (INR)',
      'Refunded (INR)',
      'Gateway Order ID',
      'Gateway Payment ID',
      'Settlement Status',
    ]
    const lines = [header.map(csvCell).join(',')]
    for (const r of rows) {
      lines.push(
        [
          r.paymentId,
          r.createdAt ? new Date(r.createdAt).toISOString() : '',
          r.serviceType,
          r.description,
          r.patient?.fullName || '',
          r.patient?.patientId || '',
          r.gatewayMode || '',
          r.paymentMethod || '',
          r.status,
          (Number(r.amountPaise || 0) / 100).toFixed(2),
          (Number(r.refundPaise || 0) / 100).toFixed(2),
          r.gatewayOrderId || '',
          r.gatewayPaymentId || '',
          r.settlementStatus || 'not_applicable',
        ]
          .map(csvCell)
          .join(',')
      )
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="careflow-transactions.csv"')
    return res.send(lines.join('\r\n'))
  } catch (error) {
    return next(error)
  }
})

router.get('/transactions/:id', protect, requirePermission('accounts:view'), async (req,res,next)=>{try{const ref=mongoose.isValidObjectId(req.params.id)?[{_id:req.params.id}]:[];const payment=await Payment.findOne({$or:[...ref,{paymentId:req.params.id}],...hospitalFilter(req,req.query.hospitalId)}).populate('patient','patientId fullName').populate('hospital','name code').lean();if(!payment)return res.status(404).json({success:false,message:'Transaction not found'});const refunds=await Refund.find({payment:payment._id}).sort({createdAt:1}).lean();const invoice=await Invoice.findOne({payment:payment._id}).lean();const timeline=[...(payment.timeline||[]),...refunds.flatMap(r=>(r.timeline||[]).map(e=>({...e,refund:true})))].sort((a,b)=>new Date(a.at)-new Date(b.at));return res.json({success:true,data:{transaction:payment,refunds,invoice,timeline}})}catch(error){return next(error)}})

router.get('/summary', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const filter = hospitalFilter(req, req.query.hospitalId), now = new Date(); const timezoneHospitalId=req.user.role==='super_admin'?req.query.hospitalId:req.user.hospital?._id; const timezoneHospital=timezoneHospitalId?await Hospital.findById(timezoneHospitalId).select('settings.timezone'):null; const timezone=timezoneHospital?.settings?.timezone||'Asia/Kolkata'; const today=zonedBoundary(now,timezone); const month=zonedBoundary(now,timezone,true)
    if (req.query.from || req.query.to) { filter.capturedAt = {}; if (req.query.from && Number.isNaN(Date.parse(req.query.from))) return res.status(400).json({ success:false,message:'Invalid start date' }); if (req.query.to && Number.isNaN(Date.parse(req.query.to))) return res.status(400).json({ success:false,message:'Invalid end date' }); if(req.query.from)filter.capturedAt.$gte=new Date(req.query.from);if(req.query.to)filter.capturedAt.$lte=new Date(req.query.to) }
    if (req.query.serviceType && ['appointment','test_booking','admission','revisit','discharge','pharmacy_sale'].includes(req.query.serviceType)) filter.serviceType = req.query.serviceType
    const capturedFilter = { ...filter, status: { $in: ['captured','partially_refunded','refunded'] } }
    const expenseFilter = { ...hospitalFilter(req, req.query.hospitalId), status: 'approved' }; if (filter.capturedAt) expenseFilter.createdAt = filter.capturedAt
    const ledgerFilter = hospitalFilter(req, req.query.hospitalId); if (filter.capturedAt) ledgerFilter.createdAt = filter.capturedAt; if (filter.serviceType) ledgerFilter.serviceType = filter.serviceType
    const [captured, pending, failed, refunds, todayRows, monthRows, ledger, expenses, departmentRevenue, onlineAgg, settledAgg, countAgg] = await Promise.all([
      Payment.aggregate([{ $match: capturedFilter }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Payment.aggregate([{ $match: { ...filter, status: { $in: ['created','pending','authorized'] } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Payment.countDocuments({ ...filter, status: 'failed' }),
      Payment.aggregate([{ $match: { ...filter } }, { $group: { _id: null, total: { $sum: '$refundPaise' } } }]),
      Payment.aggregate([{ $match: { ...capturedFilter, capturedAt: { $gte: today } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Payment.aggregate([{ $match: { ...capturedFilter, capturedAt: { $gte: month } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      LedgerEntry.aggregate([{ $match: ledgerFilter }, { $group: { _id: '$entryType', total: { $sum: '$amountPaise' } } }]),
      Expense.aggregate([{ $match: expenseFilter }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      LedgerEntry.aggregate([{ $match: { ...ledgerFilter, entryType: 'payment_received' } }, { $group: { _id: '$department', amount: { $sum: '$creditPaise' } } }, { $sort: { amount: -1 } }]),
      Payment.aggregate([{ $match: { ...capturedFilter, gatewayMode: { $in: ['test', 'live'] } } }, { $group: { _id: null, total: { $sum: '$amountPaise' }, count: { $sum: 1 } } }]),
      Payment.aggregate([{ $match: { ...capturedFilter, settlementStatus: 'settled' } }, { $group: { _id: null, total: { $sum: '$netSettlementPaise' }, count: { $sum: 1 } } }]),
      Payment.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    ])
    const [dailyRevenue, monthlyRevenue, serviceRevenue, paymentMethods, outstanding, admissions] = await Promise.all([
      Payment.aggregate([{ $match: capturedFilter }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$capturedAt', timezone: 'Asia/Kolkata' } }, amount: { $sum: '$amountPaise' } } }, { $sort: { _id: 1 } }, { $limit: 90 }]),
      Payment.aggregate([{ $match: capturedFilter }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$capturedAt', timezone: 'Asia/Kolkata' } }, amount: { $sum: '$amountPaise' } } }, { $sort: { _id: 1 } }, { $limit: 36 }]),
      Payment.aggregate([{ $match: capturedFilter }, { $group: { _id: '$serviceType', amount: { $sum: '$amountPaise' } } }]),
      Payment.aggregate([{ $match: capturedFilter }, { $group: { _id: { $ifNull: ['$paymentMethod','Unknown'] }, amount: { $sum: '$amountPaise' } } }]),
      require('../models/DischargeRequest').aggregate([{ $match: hospitalFilter(req, req.query.hospitalId) }, { $group: { _id: null, amount: { $sum: '$billing.pendingAmount' } } }]),
      require('../models/Admission').find({ ...hospitalFilter(req, req.query.hospitalId), estimatedChargesPaise: { $gt: 0 }, status: { $nin: ['rejected','cancelled','discharged'] } }).select('hospital estimatedChargesPaise advancePaidPaise').lean(),
    ])
    const totalCollections = captured[0]?.total || 0, totalRefunds = refunds[0]?.total || 0
    const admissionHospitals = await Hospital.find({ _id: { $in: admissions.map(a=>a.hospital) } }).select('settings.payment.admissionAdvance').lean(); const policyByHospital = new Map(admissionHospitals.map(h=>[String(h._id),h.settings?.payment?.admissionAdvance]))
    const admissionOutstanding = admissions.reduce((sum,a)=>{const p=policyByHospital.get(String(a.hospital));if(!p?.value)return sum;const due=p.type==='percentage'?Math.round(a.estimatedChargesPaise*p.value/100):paise(p.value);return sum+Math.max(0,due-a.advancePaidPaise)},0)
    const expensePaise = expenses[0]?.total || 0
    const statusMap = new Map(countAgg.map((x) => [x._id, x.count]))
    const successfulTransactions = (statusMap.get('captured') || 0) + (statusMap.get('partially_refunded') || 0) + (statusMap.get('refunded') || 0)
    const pendingTransactions = (statusMap.get('created') || 0) + (statusMap.get('pending') || 0) + (statusMap.get('authorized') || 0)
    const refundedTransactions = (statusMap.get('partially_refunded') || 0) + (statusMap.get('refunded') || 0)
    return res.json({ success: true, data: { currency: 'INR', grossCollections: totalCollections / 100, totalCollections: totalCollections / 100, onlineCollections: (onlineAgg[0]?.total || 0) / 100, onlineTransactionCount: onlineAgg[0]?.count || 0, verifiedSettledAmount: (settledAgg[0]?.total || 0) / 100, verifiedSettledCount: settledAgg[0]?.count || 0, successfulTransactions, pendingTransactions, refundedTransactions, todayCollections: (todayRows[0]?.total || 0) / 100, monthlyCollections: (monthRows[0]?.total || 0) / 100, pendingPayments: (pending[0]?.total || 0) / 100, pendingAmount: (pending[0]?.total || 0) / 100, failedPayments: failed, totalRefunds: totalRefunds / 100, netCollections: (totalCollections - totalRefunds) / 100, expenses: expensePaise / 100, netCashFlow: (totalCollections - totalRefunds - expensePaise) / 100, outstandingReceivables: (outstanding[0]?.amount || 0) + admissionOutstanding / 100, dailyRevenue: dailyRevenue.map(x=>({date:x._id,amount:x.amount/100})), monthlyRevenue:monthlyRevenue.map(x=>({month:x._id,amount:x.amount/100})), serviceRevenue:serviceRevenue.map(x=>({service:x._id,amount:x.amount/100})), departmentRevenue:departmentRevenue.map(x=>({department:x._id,amount:x.amount/100})), paymentMethods:paymentMethods.map(x=>({method:x._id,amount:x.amount/100})), ledger: ledger.map((row) => ({ type: row._id, amount: row.total / 100 })) } })
  } catch (error) { return next(error) }
})

router.get('/settings', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospitalId); if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const hospital = await Hospital.findById(scope.hospitalId).select('settings.payment')
    const payment = hospital?.settings?.payment || { enabled: false, mode: 'test', liveApproved: false, merchantAccountId: '', merchantName: '', settlementMode: 'unconfigured', platformFeePercent: 0, currency: 'INR', invoicePrefix: 'INV', refundApprovalRequired: true }
    const testCreds = resolveModeCredentials('test')
    const liveCreds = resolveModeCredentials('live')
    const liveEnvAllowed = isLiveEnvironmentAllowed()
    const gatewayStatus = {
      liveEnvironmentAllowed: liveEnvAllowed,
      testConfigured: testCreds.keyId.startsWith('rzp_test_') && Boolean(testCreds.keySecret),
      liveConfigured: liveEnvAllowed && liveCreds.keyId.startsWith('rzp_live_') && Boolean(liveCreds.keySecret),
      testWebhookConfigured: Boolean(testCreds.webhookSecret),
      liveWebhookConfigured: liveEnvAllowed && Boolean(liveCreds.webhookSecret),
      resolved: resolveGatewayConfig(hospital),
    }
    delete gatewayStatus.resolved.keySecret
    delete gatewayStatus.resolved.webhookSecret
    return res.json({ success: true, data: { payment, gatewayStatus } })
  } catch (error) { return next(error) }
})
router.put('/settings', protect, requirePermission('accounts:manage'), [
  body('enabled').isBoolean(),
  body('mode').optional().isIn(['test', 'live']),
  body('liveApproved').optional().isBoolean(),
  body('merchantAccountId').optional().isString().trim().isLength({ max: 80 }),
  body('merchantName').optional().isString().trim().isLength({ max: 140 }),
  body('settlementMode').optional().isIn(['unconfigured', 'linked_account_route', 'direct_merchant']),
  body('platformFeePercent').optional().isFloat({ min: 0, max: 30 }),
  body('currency').optional().equals('INR'),
  body('invoicePrefix').optional().isString().trim().isLength({ min: 1, max: 12 }).matches(/^[A-Za-z0-9-]+$/),
  body('refundApprovalRequired').optional().isBoolean(),
  body('admissionAdvance.type').optional().isIn(['fixed','percentage']),
  body('admissionAdvance.value').optional().isFloat({ min: 0.01 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid payment settings' })
    const scope = await resolveHospital(req, req.body.hospitalId); if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const hospital = await Hospital.findById(scope.hospitalId)
    const current = hospital.settings.payment?.toObject?.() || {}
    const policy = req.body.admissionAdvance
    if (policy?.type === 'percentage' && Number(policy.value) > 100) return res.status(400).json({ success: false, message: 'Admission advance percentage cannot exceed 100' })
    if (policy && (policy.type !== 'fixed' && policy.type !== 'percentage')) return res.status(400).json({ success: false, message: 'Admission advance policy type is required' })

    const isSuperAdmin = req.user.role === 'super_admin'
    const nextLiveApproved = isSuperAdmin && req.body.liveApproved !== undefined ? Boolean(req.body.liveApproved) : Boolean(current.liveApproved)
    const nextMerchantAccountId = isSuperAdmin && req.body.merchantAccountId !== undefined ? String(req.body.merchantAccountId).trim() : (current.merchantAccountId || '')
    const nextMerchantName = isSuperAdmin && req.body.merchantName !== undefined ? String(req.body.merchantName).trim() : (current.merchantName || '')
    const nextSettlementMode = isSuperAdmin && req.body.settlementMode !== undefined ? req.body.settlementMode : (current.settlementMode || 'unconfigured')
    const nextPlatformFeePercent = isSuperAdmin && req.body.platformFeePercent !== undefined ? Number(req.body.platformFeePercent) : Number(current.platformFeePercent || 0)
    const requestedMode = req.body.mode || current.mode || 'test'

    if (requestedMode === 'live') {
      if (!isLiveEnvironmentAllowed()) return res.status(403).json({ success: false, message: 'Razorpay Live Mode cannot be activated in staging, development, or non-production environments' })
      if (!nextLiveApproved) return res.status(403).json({ success: false, message: 'Hospital must be approved for Live Mode by Super Admin before activation' })
      if (!['linked_account_route', 'direct_merchant'].includes(nextSettlementMode) || !nextMerchantAccountId) {
        return res.status(400).json({ success: false, message: 'Hospital merchant account ID and settlement mode must be configured before enabling Live Mode' })
      }
      const liveCreds = resolveModeCredentials('live', { settings: { payment: { settlementMode: nextSettlementMode, merchantAccountId: nextMerchantAccountId } } })
      if (!liveCreds.keyId.startsWith('rzp_live_') || !liveCreds.keySecret || !liveCreds.webhookSecret) {
        return res.status(400).json({ success: false, message: liveCreds.directMerchant ? 'Direct merchant Razorpay live credentials and webhook secret for this hospital must be configured on the server' : 'Live Razorpay API keys and webhook secret must be configured on the server' })
      }
    }

    hospital.settings.payment = {
      ...current,
      enabled: req.body.enabled,
      mode: requestedMode,
      liveApproved: nextLiveApproved,
      merchantAccountId: nextMerchantAccountId,
      merchantName: nextMerchantName,
      settlementMode: nextSettlementMode,
      platformFeePercent: nextPlatformFeePercent,
      currency: 'INR',
      invoicePrefix: req.body.invoicePrefix || current.invoicePrefix || 'INV',
      refundApprovalRequired: req.body.refundApprovalRequired ?? true,
      ...(policy ? { admissionAdvance: policy } : {}),
    }
    await hospital.save(); await recordAudit(req, { action: 'accounts.payment_settings.update', hospital: hospital._id, resource: 'HospitalPaymentSettings', resourceId: hospital._id, details: { mode: requestedMode, enabled: req.body.enabled, settlementMode: nextSettlementMode } })
    return res.json({ success: true, data: { payment: hospital.settings.payment } })
  } catch (error) { return next(error) }
})

router.patch('/admissions/:id/estimate', protect, requirePermission('accounts:edit'), [body('estimatedCharges').isFloat({ min: 0.01, max: 100000000 })], async (req, res, next) => {
  try { if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid admission estimate' }); const scope = await resolveHospital(req, req.body.hospitalId); if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error }); const Admission = require('../models/Admission'); const admission = await Admission.findOne({ hospital: scope.hospitalId, $or: [{ admissionId: req.params.id.toUpperCase() }, ...(mongoose.isValidObjectId(req.params.id) ? [{ _id: req.params.id }] : [])] }); if (!admission) return res.status(404).json({ success: false, message: 'Admission not found' }); const estimate = paise(Number(req.body.estimatedCharges)); if (estimate < admission.advancePaidPaise) return res.status(400).json({ success:false,message:'Estimate cannot be lower than the advance already paid' }); admission.estimatedChargesPaise = estimate; await admission.save(); await recordAudit(req, { action: 'accounts.admission_estimate.update', hospital: admission.hospital, resource: 'Admission', resourceId: admission._id }); return res.json({ success: true, data: { admissionId: admission.admissionId, estimatedChargesPaise: admission.estimatedChargesPaise } }) } catch (error) { return next(error) }
})

router.post('/refunds', protect, requirePermission('accounts:create'), [body('paymentId').isMongoId(), body('amountPaise').isInt({ min: 1 }), body('reason').isString().trim().isLength({ min: 3, max: 500 })], async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid refund request' })
    const amountPaise = Number(req.body.amountPaise)
    let payment
    let refund
    await session.withTransaction(async () => {
      payment = await Payment.findOneAndUpdate(
        { _id: req.body.paymentId, ...hospitalFilter(req, req.body.hospitalId), status: { $in: ['captured', 'partially_refunded'] } },
        { $inc: { __v: 1 } },
        { returnDocument: 'after', session }
      )
      if (!payment) throw Object.assign(new Error('Captured payment not found'), { status: 404 })
      const reserved = await Refund.aggregate([
        { $match: { payment: payment._id, status: { $in: ['requested', 'approved', 'processing', 'processed'] } } },
        { $group: { _id: null, total: { $sum: '$amountPaise' } } },
      ]).session(session)
      const remaining = payment.amountPaise - (reserved[0]?.total || 0)
      if (amountPaise > remaining) throw Object.assign(new Error('Refund exceeds remaining refundable amount'), { status: 400 })
      const duplicate = await Refund.findOne({ payment: payment._id, amountPaise, status: { $in: ['requested', 'approved', 'processing', 'processed'] } }).session(session)
      if (duplicate) throw Object.assign(new Error('A refund for this amount is already active or completed'), { status: 409 })
      ;[refund] = await Refund.create([{ refundId: `RFD-${crypto.randomUUID()}`, hospital: payment.hospital, payment: payment._id, amountPaise, reason: req.body.reason, requestedBy: req.user._id, timeline: [{ status: 'requested', actor: req.user._id, source: 'api' }] }], { session })
    })
    void notifyEvent({hospitalId:payment.hospital,patientId:payment.patient,eventType:'refund_initiated',idempotencyKey:'refund:'+refund._id+':initiated',variables:{amount:'INR '+(amountPaise/100).toFixed(2)}}); const setting=await Hospital.findById(payment.hospital).select('settings.payment.refundApprovalRequired'); if(setting?.settings?.payment?.refundApprovalRequired===false){try{await submitRefundToGateway(refund,req.user._id,'self_service_permission')}catch(error){await recordAudit(req,{action:'accounts.refund.auto_process_failed',hospital:payment.hospital,resource:'Refund',resourceId:refund._id});return res.status(502).json({success:false,message:error.message,data:{refund}})}} await recordAudit(req, { action: setting?.settings?.payment?.refundApprovalRequired===false?'accounts.refund.auto_process':'accounts.refund.request', hospital: payment.hospital, resource: 'Refund', resourceId: refund._id }); return res.status(201).json({ success: true, data: { refund } })
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message })
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate refund request' })
    return next(error)
  } finally {
    await session.endSession()
  }
})
router.get('/refunds', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try { const filter = hospitalFilter(req, req.query.hospitalId); if (req.query.status) filter.status = req.query.status; const rows = await Refund.find(filter).populate('payment','paymentId amountPaise patient').populate('requestedBy','name').populate('approvedBy','name').sort({ createdAt: -1 }).limit(200).lean(); return res.json({ success: true, data: { refunds: rows } }) } catch (error) { return next(error) }
})
router.post('/refunds/:id/approve', protect, requireAnyPermission('accounts:approve','accounts:manage'), async (req, res, next) => {
  try {
    const refund = await Refund.findOne({ _id: req.params.id, ...hospitalFilter(req, req.body.hospitalId) })
    if (!refund) return res.status(404).json({ success: false, message: 'Refund request not found' })
    if (['approved', 'processing', 'processed'].includes(refund.status)) {
      return res.json({
        success: true,
        alreadyHandled: true,
        message: refund.status === 'processed' ? 'Refund already processed' : 'Refund is already being processed',
        data: { refund },
      })
    }
    if (!['requested', 'failed'].includes(refund.status)) {
      return res.status(409).json({ success: false, message: 'Refund request is not awaiting approval or retry' })
    }
    let resultRefund = refund
    try {
      resultRefund = await submitRefundToGateway(refund, req.user._id, refund.status === 'failed' ? 'retry_approval' : 'approval')
    } catch (error) {
      const latestRefund = await Refund.findById(refund._id).lean()
      const status = error.status || (error.message === 'Refund amount is no longer available' ? 409 : 502)
      return res.status(status).json({ success: false, message: error.message, data: { refund: latestRefund || refund } })
    }
    await recordAudit(req, { action: 'accounts.refund.approve', hospital: refund.hospital, resource: 'Refund', resourceId: refund._id })
    return res.json({ success: true, data: { refund: resultRefund } })
  } catch (error) { return next(error) }
})
router.post('/refunds/:id/reject', protect, requireAnyPermission('accounts:approve','accounts:manage'), async (req, res, next) => {
  try { const refund = await Refund.findOne({ _id: req.params.id, status: 'requested', ...hospitalFilter(req, req.body.hospitalId) }); if (!refund) return res.status(404).json({ success: false, message: 'Refund request not found' }); refund.status = 'rejected'; refund.approvedBy = req.user._id; refund.timeline.push({ status: 'rejected', actor: req.user._id, source: 'admin' }); await refund.save(); await recordAudit(req, { action: 'accounts.refund.reject', hospital: refund.hospital, resource: 'Refund', resourceId: refund._id }); return res.json({ success: true, data: { refund } }) } catch (error) { return next(error) }
})

router.get('/invoices', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const filter = hospitalFilter(req, req.query.hospitalId)
    if (req.query.patientId) filter.patient = req.query.patientId
    if (req.query.payerCategory && req.query.payerCategory !== 'all') filter.payerCategory = req.query.payerCategory
    if (req.query.paymentMode && req.query.paymentMode !== 'all') filter.paymentMethod = req.query.paymentMode
    if (req.query.from || req.query.to) {
      filter.paidAt = {}
      if (req.query.from && !Number.isNaN(Date.parse(req.query.from))) filter.paidAt.$gte = new Date(req.query.from)
      if (req.query.to && !Number.isNaN(Date.parse(req.query.to))) {
        const toDt = new Date(req.query.to)
        toDt.setUTCHours(23, 59, 59, 999)
        filter.paidAt.$lte = toDt
      }
    }
    const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25))
    if (req.query.search) {
      const safe = String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 60)
      const rx = new RegExp(safe, 'i')
      const PatientBill = require('../models/PatientBill')
      const matchingBills = await PatientBill.find({ ...hospitalFilter(req, req.query.hospitalId), billNumber: rx }).select('_id').limit(50).lean()
      filter.$or = [
        { invoiceNumber: rx },
        { serviceDescription: rx },
        { 'patientSnapshot.name': rx },
        { 'patientSnapshot.patientId': rx },
        { payerName: rx },
        { paymentReference: rx },
        { gatewayPaymentId: rx },
        ...(matchingBills.length ? [{ serviceType: 'patient_bill', serviceReference: { $in: matchingBills.map((b) => String(b._id)) } }] : []),
      ]
    }
    const [invoices, total] = await Promise.all([
      Invoice.find(filter).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Invoice.countDocuments(filter),
    ])
    const PatientBill = require('../models/PatientBill')
    const billRefs = invoices.filter((i) => i.serviceType === 'patient_bill' && mongoose.isValidObjectId(i.serviceReference)).map((i) => i.serviceReference)
    const bills = billRefs.length ? await PatientBill.find({ _id: { $in: billRefs } }).select('billNumber').lean() : []
    const billMap = new Map(bills.map((b) => [String(b._id), b.billNumber]))
    const enriched = invoices.map((inv) => ({
      ...inv,
      billNumber: inv.serviceType === 'patient_bill' ? (billMap.get(String(inv.serviceReference)) || '') : '',
    }))
    return res.json({ success: true, data: { invoices: enriched, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})
router.get('/invoices/:id.pdf', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, ...hospitalFilter(req, req.query.hospitalId) }).lean()
    if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' })
    const PatientBill = require('../models/PatientBill')
    const bill = invoice.serviceType === 'patient_bill' && mongoose.isValidObjectId(invoice.serviceReference)
      ? await PatientBill.findById(invoice.serviceReference).select('billNumber totalPaise patientResponsibilityPaise insurerReceivablePaise patientPaidPaise insurerPaidPaise patientBalancePaise insurerBalancePaise amountPaidPaise balancePaise').lean()
      : null
    const pdf = await generateInvoiceReceiptPdf({ invoice, bill })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (error) { return next(error) }
})
router.get('/invoices/:id', protect, requirePermission('accounts:view'), async (req,res,next)=>{ try { const invoice=await Invoice.findOne({ _id:req.params.id, ...hospitalFilter(req,req.query.hospitalId) }).populate('patient','patientId fullName').lean(); if(!invoice)return res.status(404).json({success:false,message:'Invoice not found'}); return res.json({success:true,data:{invoice}}) } catch(error){return next(error)} })
router.get('/ledger', protect, requirePermission('accounts:view'), async(req,res,next)=>{try{const filter=hospitalFilter(req,req.query.hospitalId);const entries=await LedgerEntry.find(filter).sort({createdAt:-1}).limit(500).lean();return res.json({success:true,data:{entries}})}catch(error){return next(error)}})
router.post('/ledger/adjustments', protect, requirePermission('accounts:manage'), [body('paymentId').isMongoId(), body('amountPaise').isInt({min:1,max:100000000000}), body('direction').isIn(['debit','credit']), body('reason').isString().trim().isLength({min:5,max:500})], async(req,res,next)=>{
  try {
    if(!validationResult(req).isEmpty())return res.status(400).json({success:false,message:'Invalid ledger correction'})
    const scope=await resolveHospital(req,req.body.hospitalId);if(scope.error)return res.status(scope.status).json({success:false,message:scope.error})
    const payment=await Payment.findOne({_id:req.body.paymentId,hospital:scope.hospitalId,status:{$in:['captured','partially_refunded','refunded']}}).select('_id paymentId hospital amountPaise')
    if(!payment)return res.status(404).json({success:false,message:'Captured transaction not found'})
    const amountPaise=Number(req.body.amountPaise);if(!Number.isSafeInteger(amountPaise)||amountPaise>payment.amountPaise)return res.status(400).json({success:false,message:'Correction amount must be a positive paise amount no greater than the original capture'})
    const clientAdjRef = String(req.get('idempotency-key') || req.body.adjustmentReference || '').trim().slice(0, 80)
    const adjustmentReference = clientAdjRef || `ADJ-${crypto.randomUUID()}`, session = await mongoose.startSession(); let entry
    try{await session.withTransaction(async()=>{[entry]=await LedgerEntry.create([{hospital:payment.hospital,entryId:`LED-${crypto.randomUUID()}`,entryType:'adjustment',referenceId:payment._id,originalTransactionReference:payment.paymentId,adjustmentReference,debitPaise:req.body.direction==='debit'?amountPaise:0,creditPaise:req.body.direction==='credit'?amountPaise:0,amountPaise,currency:'INR',description:req.body.reason.trim(),createdBy:req.user._id}],{session});await require('../models/AuditLog').create([{actor:req.user._id,hospital:payment.hospital,action:'accounts.ledger.adjustment',resource:'LedgerEntry',resourceId:String(entry._id),ip:req.ip}],{session})})}finally{await session.endSession()}
    return res.status(201).json({success:true,data:{entry}})
  }catch(error){if(error.code===11000)return res.status(409).json({success:false,message:'An adjustment already exists for this transaction'});return next(error)}
})
router.get('/reconciliation', protect, requirePermission('accounts:manage'), async(req,res,next)=>{try{
  const filter=hospitalFilter(req,req.query.hospitalId),gatewayBacked=req.query.gateway==='true'||req.query.mode==='gateway'
  const [payments,paymentLedger,refunds,refundLedger,invoices,missingPaymentRefs,missingRefundRefs]=await Promise.all([
    Payment.aggregate([{$match:{...filter,status:{$in:['captured','partially_refunded','refunded']}}},{$group:{_id:null,total:{$sum:'$amountPaise'},count:{$sum:1}}}]),LedgerEntry.aggregate([{$match:{...filter,entryType:'payment_received'}},{$group:{_id:null,total:{$sum:'$creditPaise'},count:{$sum:1}}}]),Refund.aggregate([{$match:{...filter,status:'processed'}},{$group:{_id:null,total:{$sum:'$amountPaise'},count:{$sum:1}}}]),LedgerEntry.aggregate([{$match:{...filter,entryType:'refund_issued'}},{$group:{_id:null,total:{$sum:'$debitPaise'},count:{$sum:1}}}]),Invoice.aggregate([{$match:filter},{$group:{_id:null,total:{$sum:'$amountPaise'},count:{$sum:1}}}]),Payment.countDocuments({...filter,status:{$in:['captured','partially_refunded','refunded']},gatewayPaymentId:{$in:['',null]}}),Refund.countDocuments({...filter,status:'processed',gatewayRefundId:{$in:['',null]}})
  ])
  const p=payments[0]||{total:0,count:0},pl=paymentLedger[0]||{total:0,count:0},r=refunds[0]||{total:0,count:0},rl=refundLedger[0]||{total:0,count:0},i=invoices[0]||{total:0,count:0},discrepancies=[]
  if(p.total!==pl.total||p.count!==pl.count)discrepancies.push({type:'payment_ledger',payments:p,ledger:pl});if(r.total!==rl.total||r.count!==rl.count)discrepancies.push({type:'refund_ledger',refunds:r,ledger:rl});if(p.total!==i.total||p.count!==i.count)discrepancies.push({type:'invoice_payment',payments:p,invoices:i});if(missingPaymentRefs)discrepancies.push({type:'captured_payment_missing_gateway_reference',count:missingPaymentRefs});if(missingRefundRefs)discrepancies.push({type:'processed_refund_missing_gateway_reference',count:missingRefundRefs})
  if(!gatewayBacked)return res.json({success:true,data:{mode:'database_only',label:'Database-only reconciliation',status:discrepancies.length?'discrepancy':'reconciled',discrepancies}})
  const scope = await resolveHospital(req, req.query.hospitalId)
  if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
  const gwCreds = await resolveHospitalGatewayCredentials(scope.hospitalId, { allowInactive: true }).catch(() => null)
  if (!gwCreds?.keyId || !gwCreds?.keySecret) {
    return res.status(503).json({ success: false, message: 'Hospital payment gateway credentials are not configured for gateway reconciliation', data: { mode: 'gateway_backed', label: 'Gateway-backed reconciliation' } })
  }
  const localPayments=await Payment.find({...filter,status:{$in:['captured','partially_refunded','refunded']},gatewayPaymentId:{$not:/^OFFLINE-/i}}).sort({capturedAt:1}).limit(100).lean(),localRefunds=await Refund.find({...filter,status:{$in:['processed','processing','approved']}}).limit(300).lean(),byPayment=new Map(localPayments.map(x=>[String(x._id),x])),gatewayFindings=[]
  const auth=`Basic ${Buffer.from(`${gwCreds.keyId}:${gwCreds.keySecret}`).toString('base64')}`
  for(const payment of localPayments){
    if(!payment.gatewayPaymentId){gatewayFindings.push({type:'missing_gateway_payment_id',paymentId:payment.paymentId});continue}
    try{
      const response=await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.gatewayPaymentId)}`,{headers:{Authorization:auth},signal:AbortSignal.timeout(8000)});if(response.status===404){gatewayFindings.push({type:'gateway_payment_missing',paymentId:payment.paymentId});continue}if(!response.ok){gatewayFindings.push({type:'gateway_api_failure',paymentId:payment.paymentId,httpStatus:response.status});continue}
      const remote=await response.json();const localEntry=await LedgerEntry.findOne({hospital:payment.hospital,referenceId:payment._id,entryType:'payment_received'}).select('creditPaise').lean();const invoice=await Invoice.findOne({payment:payment._id}).select('amountPaise gatewayPaymentId').lean()
      if(remote.id!==payment.gatewayPaymentId||remote.order_id!==payment.gatewayOrderId)gatewayFindings.push({type:'gateway_payment_reference_mismatch',paymentId:payment.paymentId})
      const orderResponse=await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(payment.gatewayOrderId)}`,{headers:{Authorization:auth},signal:AbortSignal.timeout(8000)});if(orderResponse.status===404)gatewayFindings.push({type:'gateway_order_missing',paymentId:payment.paymentId});else if(!orderResponse.ok)gatewayFindings.push({type:'gateway_api_failure',paymentId:payment.paymentId,httpStatus:orderResponse.status});else{const remoteOrder=await orderResponse.json();if(remoteOrder.id!==payment.gatewayOrderId||remoteOrder.receipt!==payment.paymentId)gatewayFindings.push({type:'gateway_local_payment_reference_mismatch',paymentId:payment.paymentId});if(remoteOrder.amount!==payment.amountPaise||remoteOrder.currency!==payment.currency)gatewayFindings.push({type:'gateway_order_amount_mismatch',paymentId:payment.paymentId})}
      if(remote.amount!==payment.amountPaise||remote.currency!==payment.currency)gatewayFindings.push({type:'gateway_payment_amount_mismatch',paymentId:payment.paymentId,localAmountPaise:payment.amountPaise,gatewayAmountPaise:remote.amount})
      const expectedStatus=payment.status==='captured'?'captured':payment.status==='refunded'?'captured':'captured';if(remote.status!==expectedStatus)gatewayFindings.push({type:'gateway_payment_status_mismatch',paymentId:payment.paymentId,localStatus:payment.status,gatewayStatus:remote.status})
      if(!localEntry||localEntry.creditPaise!==payment.amountPaise)gatewayFindings.push({type:'gateway_payment_ledger_mismatch',paymentId:payment.paymentId})
      if(!invoice||invoice.amountPaise!==payment.amountPaise||invoice.gatewayPaymentId!==payment.gatewayPaymentId)gatewayFindings.push({type:'gateway_payment_invoice_mismatch',paymentId:payment.paymentId})
    }catch{gatewayFindings.push({type:'gateway_api_failure',paymentId:payment.paymentId})}
  }
  for(const refund of localRefunds){const payment=byPayment.get(String(refund.payment))||await Payment.findOne({_id:refund.payment,...filter}).lean();if(payment&&/^OFFLINE-/i.test(String(payment.gatewayPaymentId||'')))continue;if(!payment?.gatewayPaymentId){gatewayFindings.push({type:'refund_missing_gateway_payment',refundId:refund.refundId});continue}try{const response=await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.gatewayPaymentId)}/refunds`,{headers:{Authorization:auth},signal:AbortSignal.timeout(8000)});if(!response.ok){gatewayFindings.push({type:response.status===404?'gateway_refund_records_missing':'gateway_api_failure',refundId:refund.refundId,httpStatus:response.status});continue}const payload=await response.json(),items=payload.items||[],remote=items.find(x=>x.id===refund.gatewayRefundId);if(!remote){gatewayFindings.push({type:'gateway_refund_missing',refundId:refund.refundId});continue}if(remote.amount!==refund.amountPaise||remote.payment_id!==payment.gatewayPaymentId||remote.status!==(refund.status==='processed'?'processed':refund.status))gatewayFindings.push({type:'gateway_refund_mismatch',refundId:refund.refundId,localStatus:refund.status,gatewayStatus:remote.status});const entry=await LedgerEntry.findOne({hospital:refund.hospital,referenceId:refund._id,entryType:'refund_issued'}).select('debitPaise').lean();if(refund.status==='processed'&&(!entry||entry.debitPaise!==refund.amountPaise))gatewayFindings.push({type:'gateway_refund_ledger_mismatch',refundId:refund.refundId})}catch{gatewayFindings.push({type:'gateway_api_failure',refundId:refund.refundId})}}
  return res.json({success:true,data:{mode:'gateway_backed',label:'Razorpay Test Mode gateway-backed reconciliation (read-only)',status:gatewayFindings.length||discrepancies.length?'discrepancy':'reconciled',databaseDiscrepancies:discrepancies,gatewayDiscrepancies:gatewayFindings,checkedPayments:localPayments.length,checkedRefunds:localRefunds.length,limit:100}})
}catch(error){return next(error)}})

router.post('/reconciliation/payments/:paymentId/sync', protect, requirePermission('accounts:manage'), async (req, res, next) => {
  try {
    const ref = mongoose.isValidObjectId(req.params.paymentId) ? [{ _id: req.params.paymentId }] : []
    const payment = await Payment.findOne({
      $or: [...ref, { paymentId: req.params.paymentId }],
      ...hospitalFilter(req, req.body?.hospitalId || req.query.hospitalId),
    })
    if (!payment) return res.status(404).json({ success: false, message: 'Payment record not found' })
    if (payment.gatewayMode === 'offline' || /^OFFLINE-/i.test(String(payment.gatewayPaymentId || ''))) {
      return res.status(400).json({ success: false, message: 'Offline payments cannot be synced with online gateway' })
    }
    if (['captured', 'partially_refunded', 'refunded'].includes(payment.status)) {
      const invoice = await Invoice.findOne({ payment: payment._id }).lean()
      return res.json({ success: true, data: { payment, invoice, outcome: 'already_captured' } })
    }
    const mode = payment.gatewayMode === 'live' ? 'live' : 'test'
    const creds = await resolveHospitalGatewayCredentials(payment.hospital, {
      provider: payment.gatewayProvider || 'razorpay',
      mode,
      allowInactive: true,
      credentialVersion: payment.credentialVersion,
    })
    if (!creds?.keyId || !creds?.keySecret) {
      return res.status(503).json({ success: false, message: `Hospital ${mode} gateway credentials are not configured` })
    }
    const adapter = getGatewayAdapter(creds.provider)
    let remote = null
    if (payment.gatewayPaymentId) {
      const fetched = await adapter.fetchPaymentStatus({ keyId: creds.keyId, keySecret: creds.keySecret }, { paymentId: payment.gatewayPaymentId })
      if (fetched.ok) remote = fetched.remote
    } else if (payment.gatewayOrderId && !payment.gatewayOrderId.startsWith('order_sim_')) {
      const orderPays = await adapter.fetchOrderPayments({ keyId: creds.keyId, keySecret: creds.keySecret }, { orderId: payment.gatewayOrderId })
      if (orderPays.ok && orderPays.items.length) {
        remote =
          orderPays.items.find((x) => x.status === 'captured') ||
          orderPays.items.find((x) => x.status === 'authorized') ||
          orderPays.items[0]
      }
    }
    if (!remote) {
      return res.json({ success: true, data: { payment, outcome: 'no_gateway_payment_found' } })
    }
    if (remote.order_id !== payment.gatewayOrderId || remote.amount !== payment.amountPaise || remote.currency !== payment.currency) {
      return res.status(409).json({ success: false, message: 'Gateway payment details do not match local order amount or currency' })
    }
    let updated = payment
    let outcome = remote.status || 'pending'
    if (remote.status === 'captured') {
      updated = await capture(payment, remote.id, remote.method, 'manual_reconciliation', {
        gatewayFeePaise: Number(remote.fee || 0),
        gatewayTaxPaise: Number(remote.tax || 0),
      })
      outcome = 'captured'
    } else if (remote.status === 'authorized') {
      payment.status = 'authorized'
      payment.gatewayPaymentId = remote.id
      payment.gatewayStatusAt = remote.created_at ? new Date(remote.created_at * 1000) : new Date()
      payment.timeline.push({ status: 'authorized', source: 'manual_reconciliation', actor: req.user._id })
      await payment.save()
      outcome = 'authorized'
    } else if (remote.status === 'failed' && ['created', 'pending'].includes(payment.status)) {
      payment.status = 'failed'
      payment.gatewayPaymentId = remote.id
      payment.activeServiceKey = undefined
      payment.timeline.push({ status: 'failed', source: 'manual_reconciliation', actor: req.user._id })
      await payment.save()
      outcome = 'failed'
    }
    await recordAudit(req, {
      action: 'accounts.payment.manual_reconcile',
      hospital: payment.hospital,
      resource: 'Payment',
      resourceId: payment._id,
      details: { paymentId: payment.paymentId, outcome, gatewayPaymentId: remote.id },
    })
    const invoice = updated.status === 'captured' ? await Invoice.findOne({ payment: updated._id }).lean() : null
    return res.json({ success: true, data: { payment: updated, invoice, outcome } })
  } catch (error) {
    return next(error)
  }
})

router.get('/reconciliation/exceptions', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const filter = { ...hospitalFilter(req, req.query.hospitalId), 'timeline.status': 'reconciliation_exception' }
    const rows = await Payment.find(filter).populate('patient', 'patientId fullName').sort({ updatedAt: -1 }).limit(100).lean()
    const paymentIds = rows.map((p) => p._id)
    const refunds = paymentIds.length ? await Refund.find({ payment: { $in: paymentIds } }).select('payment amountPaise status').lean() : []
    const refundsByPayment = new Map()
    for (const r of refunds) {
      const k = String(r.payment)
      if (!refundsByPayment.has(k)) refundsByPayment.set(k, [])
      refundsByPayment.get(k).push(r)
    }
    const exceptions = rows.map((p) => {
      const resolved = (p.timeline || []).some((e) => e.status === 'reconciliation_resolved')
      const pRefunds = refundsByPayment.get(String(p._id)) || []
      const processedRefundPaise = pRefunds.filter((r) => r.status === 'processed').reduce((sum, r) => sum + (r.amountPaise || 0), 0)
      const pendingRefundPaise = pRefunds.filter((r) => ['requested', 'approved', 'processing'].includes(r.status)).reduce((sum, r) => sum + (r.amountPaise || 0), 0)
      const resolutionState = resolved ? 'resolved' : processedRefundPaise > 0 && processedRefundPaise < (p.amountPaise || 0) ? 'partially_resolved' : pendingRefundPaise > 0 ? 'processing' : 'pending'
      return {
        ...p,
        resolved,
        processedRefundPaise,
        pendingRefundPaise,
        unresolvedAmountPaise: resolved ? 0 : Math.max(0, (p.amountPaise || 0) - processedRefundPaise),
        resolutionState,
      }
    })
    return res.json({ success: true, data: { exceptions } })
  } catch (error) { return next(error) }
})

router.post('/reconciliation/exceptions/:paymentId/resolve', protect, requirePermission('accounts:manage'), [
  body('resolution').isIn(['refunded', 'credited', 'adjusted']),
  body('note').trim().isLength({ min: 3, max: 500 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Resolution and note are required' })
    const ref = mongoose.isValidObjectId(req.params.paymentId) ? [{ _id: req.params.paymentId }] : []
    const payment = await Payment.findOne({ $or: [...ref, { paymentId: req.params.paymentId }], ...hospitalFilter(req, req.body.hospitalId), 'timeline.status': 'reconciliation_exception' })
    if (!payment) return res.status(404).json({ success: false, message: 'Reconciliation exception not found' })
    if ((payment.timeline || []).some((e) => e.status === 'reconciliation_resolved')) {
      return res.status(409).json({ success: false, message: 'Reconciliation exception is already resolved' })
    }
    const resolution = req.body.resolution
    const txRefs = [payment.paymentId, payment.transactionId, payment.gatewayPaymentId].filter(Boolean)
    if (resolution === 'refunded') {
      const processedRefunds = await Refund.find({ hospital: payment.hospital, payment: payment._id, status: 'processed' }).select('amountPaise').lean()
      const processedTotal = processedRefunds.reduce((sum, r) => sum + (r.amountPaise || 0), 0)
      if (processedTotal <= 0 && payment.status !== 'refunded') {
        return res.status(409).json({ success: false, message: 'Cannot mark as refunded without a confirmed processed refund record' })
      }
      if (processedTotal < (payment.amountPaise || 0) && payment.status !== 'refunded') {
        return res.status(409).json({ success: false, message: 'Partial refund leaves an unresolved amount; process the full refund or record a credit/adjustment for the remainder' })
      }
    } else if (resolution === 'credited') {
      const creditEntries = await LedgerEntry.find({
        hospital: payment.hospital,
        creditPaise: { $gt: 0 },
        entryType: { $in: ['refund_issued', 'adjustment'] },
        $or: [
          { referenceId: payment._id },
          ...(txRefs.length ? [{ originalTransactionReference: { $in: txRefs } }] : []),
        ],
      }).select('creditPaise').lean()
      const totalCreditPaise = creditEntries.reduce((sum, e) => sum + (e.creditPaise || 0), 0)
      if (totalCreditPaise <= 0) {
        return res.status(409).json({ success: false, message: 'Cannot mark as credited without a corresponding credit ledger entry' })
      }
      if (totalCreditPaise < (payment.amountPaise || 0)) {
        return res.status(409).json({ success: false, message: 'Credit ledger entry amount is insufficient to resolve this exception' })
      }
    } else if (resolution === 'adjusted') {
      const hasAdjustment = await LedgerEntry.exists({
        hospital: payment.hospital,
        entryType: 'adjustment',
        $or: [
          { referenceId: payment._id },
          ...(txRefs.length ? [{ originalTransactionReference: { $in: txRefs } }] : []),
        ],
      })
      if (!hasAdjustment) {
        return res.status(409).json({ success: false, message: 'Cannot mark as adjusted without a corresponding adjustment ledger entry' })
      }
    }
    payment.timeline.push({ status: 'reconciliation_resolved', source: 'accounts_review', note: `${resolution}: ${req.body.note.trim()}` })
    await payment.save()
    await recordAudit(req, { action: 'accounts.reconciliation.resolved', hospital: payment.hospital, resource: 'Payment', resourceId: payment._id })
    return res.json({ success: true, data: { payment } })
  } catch (error) { return next(error) }
})

router.post('/webhook', async (req, res) => {
  const raw = req.body
  if (!Buffer.isBuffer(raw)) {
    console.warn('[razorpay] webhook.rejected', JSON.stringify({ reason: 'non_buffer_body' }))
    return res.status(400).json({ success: false, message: 'Webhook is not configured' })
  }
  const testCreds = resolveModeCredentials('test')
  const testSecret = testCreds.webhookSecret
  const liveAllowed = isLiveEnvironmentAllowed()
  const liveSecret = liveAllowed ? resolveModeCredentials('live').webhookSecret : ''
  const directHospitals = liveAllowed ? await Hospital.find({ 'settings.payment.mode': 'live', 'settings.payment.liveApproved': true, 'settings.payment.settlementMode': 'direct_merchant' }).select('_id settings.payment').lean() : []
  const directCandidates = directHospitals.map((dh) => {
    const creds = resolveModeCredentials('live', dh)
    return creds.webhookSecret ? { mode: 'live', secret: creds.webhookSecret, hospitalId: String(dh._id), merchantAccountId: creds.merchantAccountId } : null
  }).filter(Boolean)
  const candidates = [
    ...(testSecret ? [{ mode: 'test', secret: testSecret }] : []),
    ...(liveSecret ? [{ mode: 'live', secret: liveSecret }] : []),
    ...directCandidates,
  ]
  if (!candidates.length) {
    console.warn('[razorpay] webhook.rejected', JSON.stringify({ reason: 'no_webhook_secret_configured', liveAllowed }))
    return res.status(400).json({ success: false, message: 'Webhook is not configured' })
  }
  const signature = req.get('x-razorpay-signature') || ''
  let supplied
  try { supplied = Buffer.from(signature, 'hex') } catch { supplied = Buffer.alloc(0) }
  const matched = candidates.find((c) => {
    const expected = crypto.createHmac('sha256', c.secret).update(raw).digest()
    return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)
  })
  if (!matched) {
    console.warn('[razorpay] webhook.rejected', JSON.stringify({
      reason: 'signature_mismatch',
      hasSignature: Boolean(signature),
      candidateModes: candidates.map((c) => c.mode),
      bodyBytes: raw.length,
    }))
    return res.status(400).json({ success: false, message: 'Invalid webhook signature' })
  }
  let event; try { event = JSON.parse(raw.toString('utf8')) } catch {
    console.warn('[razorpay] webhook.rejected', JSON.stringify({ reason: 'invalid_json_payload', matchedMode: matched.mode }))
    return res.status(400).json({ success: false, message: 'Invalid webhook payload' })
  }
  const eventId = req.get('x-razorpay-event-id'); if (!eventId) {
    console.warn('[razorpay] webhook.rejected', JSON.stringify({ reason: 'missing_event_id', eventType: event?.event || 'unknown', matchedMode: matched.mode }))
    return res.status(400).json({ success: false, message: 'Missing webhook event identifier' })
  }
  try {
    const exists = await WebhookEvent.findOne({ eventId }); if (exists) return res.json({ success: true, duplicate: true })
    const webhookMatchesPayment = (p) => Boolean(p && (p.gatewayMode || 'test') === matched.mode && (!matched.hospitalId || String(p.hospital) === matched.hospitalId))
    let resolvedHospital = null, resolvedMerchant = '', resolvedPaymentId = ''
    if (event.event === 'payment.captured') {
      const entity = event.payload?.payment?.entity
      const payment = entity && await Payment.findOne({ gatewayOrderId: entity.order_id })
      if (webhookMatchesPayment(payment) && entity.amount === payment.amountPaise && entity.currency === payment.currency) {
        resolvedHospital = payment.hospital; resolvedMerchant = payment.merchantAccountId || ''; resolvedPaymentId = payment.paymentId
        await capture(payment, entity.id, entity.method, 'webhook', { gatewayFeePaise: Number(entity.fee || 0), gatewayTaxPaise: Number(entity.tax || 0) })
      }
    }
    if (event.event === 'order.paid') {
      const orderEntity = event.payload?.order?.entity
      const payEntity = event.payload?.payment?.entity
      const orderId = orderEntity?.id || payEntity?.order_id
      const payment = orderId && await Payment.findOne({ gatewayOrderId: orderId })
      if (webhookMatchesPayment(payment) && (orderEntity?.amount ?? payEntity?.amount) === payment.amountPaise && (orderEntity?.currency ?? payEntity?.currency) === payment.currency) {
        resolvedHospital = payment.hospital; resolvedMerchant = payment.merchantAccountId || ''; resolvedPaymentId = payment.paymentId
        if (payEntity?.id && !['captured', 'partially_refunded', 'refunded'].includes(payment.status)) {
          await capture(payment, payEntity.id, payEntity.method || 'order_paid', 'webhook_order_paid', { gatewayFeePaise: Number(payEntity.fee || 0), gatewayTaxPaise: Number(payEntity.tax || 0) })
        }
      }
    }
    if (event.event === 'payment.failed') {
      const entity = event.payload?.payment?.entity; const payment = entity && await Payment.findOne({ gatewayOrderId: entity.order_id, status: { $nin: ['captured','partially_refunded','refunded'] } })
      const eventAt=entity?.created_at?new Date(entity.created_at*1000):new Date()
      if (webhookMatchesPayment(payment) && entity.amount === payment.amountPaise && entity.currency === payment.currency && (!payment.gatewayStatusAt||eventAt>=payment.gatewayStatusAt)) {
        resolvedHospital = payment.hospital; resolvedMerchant = payment.merchantAccountId || ''; resolvedPaymentId = payment.paymentId
        payment.status = 'failed'; payment.gatewayStatusAt=eventAt; payment.gatewayPaymentId = entity.id || payment.gatewayPaymentId; payment.activeServiceKey = undefined; payment.timeline.push({ status: 'failed', source: 'webhook' }); await payment.save(); void notifyEvent({hospitalId:payment.hospital,patientId:payment.patient,eventType:'payment_failed',idempotencyKey:`payment:${payment._id}:failed:${eventId}`,variables:{amount:`INR ${(payment.amountPaise/100).toFixed(2)}`}})
      }
    }
    if (event.event === 'payment.authorized') {
      const entity=event.payload?.payment?.entity; const payment=entity&&await Payment.findOne({gatewayOrderId:entity.order_id,status:{$nin:['captured','partially_refunded','refunded']}})
      const eventAt=entity?.created_at?new Date(entity.created_at*1000):new Date()
      if(webhookMatchesPayment(payment) && entity.amount===payment.amountPaise&&entity.currency===payment.currency&&(!payment.gatewayStatusAt||eventAt>=payment.gatewayStatusAt)){
        resolvedHospital = payment.hospital; resolvedMerchant = payment.merchantAccountId || ''; resolvedPaymentId = payment.paymentId
        payment.status='authorized';payment.gatewayStatusAt=eventAt;payment.gatewayPaymentId=entity.id;payment.timeline.push({status:'authorized',source:'webhook'});await payment.save()
      }
    }
    if (['refund.created', 'refund.processed', 'refund.failed'].includes(event.event)) {
      const entity = event.payload?.refund?.entity
      let refund = entity && await Refund.findOne({ $or: [{ gatewayRefundId: entity.id }, ...(entity.notes?.refundId ? [{ refundId: entity.notes.refundId }] : [])] })
      let refundPayment = refund
        ? await Payment.findById(refund.payment)
        : (entity?.payment_id
            ? await Payment.findOne({
                gatewayPaymentId: entity.payment_id,
                ...(matched.hospitalId ? { hospital: matched.hospitalId } : {}),
              })
            : null)

      if (refundPayment && (refundPayment.gatewayMode || 'test') !== matched.mode) {
        refundPayment = null
      }

      // Support refunds initiated directly from Razorpay Dashboard (no prior internal Refund doc)
      if (!refund && refundPayment && entity?.id && Number.isSafeInteger(entity.amount) && entity.amount > 0 && ['refund.created', 'refund.processed'].includes(event.event)) {
        const remainingRefundable = Math.max(0, Number(refundPayment.amountPaise || 0) - Number(refundPayment.refundPaise || 0))
        if (entity.amount <= remainingRefundable) {
          try {
            refund = await Refund.findOneAndUpdate(
              { hospital: refundPayment.hospital, gatewayRefundId: entity.id },
              {
                $setOnInsert: {
                  refundId: `RFD-${crypto.randomUUID()}`,
                  hospital: refundPayment.hospital,
                  payment: refundPayment._id,
                  amountPaise: entity.amount,
                  reason: String(entity.notes?.reason || 'Initiated via Razorpay Dashboard').slice(0, 500),
                  status: 'processing',
                  gatewayRefundId: entity.id,
                  timeline: [{ status: 'processing', source: 'webhook_external_dashboard' }],
                },
              },
              { upsert: true, returnDocument: 'after' }
            )
          } catch (upsertErr) {
            if (upsertErr.code === 11000) {
              refund = await Refund.findOne({ hospital: refundPayment.hospital, gatewayRefundId: entity.id })
            } else {
              throw upsertErr
            }
          }
        } else {
          console.warn('[razorpay] webhook.refund_exceeds_balance', JSON.stringify({
            eventId,
            eventType: event.event,
            paymentId: refundPayment.paymentId,
            gatewayRefundId: entity.id,
            refundAmountPaise: entity.amount,
            remainingRefundable,
          }))
        }
      }

      if (refund && refundPayment && (refundPayment.gatewayMode || 'test') === matched.mode) {
        resolvedHospital = refundPayment.hospital
        resolvedMerchant = refundPayment.merchantAccountId || ''
        resolvedPaymentId = refundPayment.paymentId
        if (event.event === 'refund.created' && refundPayment.gatewayPaymentId === entity.payment_id && entity.amount === refund.amountPaise) {
          refund.gatewayRefundId = refund.gatewayRefundId || entity.id
          if (['requested', 'approved'].includes(refund.status)) refund.status = 'processing'
          if (refund.status === 'processing') {
            refund.timeline.push({ status: 'processing', source: 'webhook_refund_created' })
            await refund.save()
          }
        }
        if (event.event === 'refund.processed' && refundPayment.gatewayPaymentId === entity.payment_id && entity.amount === refund.amountPaise) {
          await finalizeRefund(refund, entity.id, 'webhook_refund_processed')
        }
        if (event.event === 'refund.failed' && ['processing', 'approved'].includes(refund.status)) {
          refund.status = 'failed'
          refund.timeline.push({ status: 'failed', source: 'webhook', note: String(entity?.failure_reason || '').slice(0, 200) })
          await refund.save()
        }
      }
    }
    const isFinancialEvent = ['payment.captured', 'order.paid', 'payment.failed', 'payment.authorized', 'refund.created', 'refund.processed', 'refund.failed'].includes(event.event)
    if (isFinancialEvent && !resolvedPaymentId) {
      console.warn('[razorpay] webhook.unmatched', JSON.stringify({ eventId, eventType: event.event, gatewayMode: matched.mode }))
      return res.status(200).json({ success: true, reconciled: false, unmatched: true, gatewayMode: matched.mode, message: 'No matching HMS payment found for webhook event' })
    }
    await WebhookEvent.create({ eventId, eventType: event.event, gatewayMode: matched.mode, hospital: resolvedHospital, merchantAccountId: resolvedMerchant, paymentId: resolvedPaymentId, replayChecked: true })
    console.info('[razorpay] webhook.processed', JSON.stringify({ eventId, eventType: event.event, gatewayMode: matched.mode, paymentId: resolvedPaymentId }))
    return res.json({ success: true, reconciled: true, gatewayMode: matched.mode })
  } catch (error) { if (error.code === 11000) return res.json({ success: true, duplicate: true }); console.error('Payment webhook processing failed'); return res.status(500).json({ success: false, message: 'Webhook processing failed' }) }
})
module.exports = router
