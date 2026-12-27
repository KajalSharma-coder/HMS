const Hospital = require('../models/Hospital')
const User = require('../models/User')
const Patient = require('../models/Patient')
const Notification = require('../models/Notification')
const NotificationPreference = require('../models/NotificationPreference')
const { notifyEvent } = require('./notifications')
const { createSignedDocumentAccessToken } = require('./whatsappDocumentService')

const PAYMENT_MODE_LABELS = {
  razorpay: 'Razorpay Online',
  upi: 'UPI',
  card: 'Card',
  cash: 'Cash',
  cheque: 'Cheque',
  neft: 'NEFT / RTGS / IMPS',
  bank_transfer: 'Bank Transfer',
  insurance_tpa: 'Insurance / TPA Settlement',
  government_scheme: 'Government Scheme',
  corporate_employer: 'Corporate / Employer',
  charity_sponsor: 'Charity / Sponsor',
  other: 'Other',
}

const INSURER_PAYER_CATEGORIES = new Set([
  'insurance_tpa',
  'government_scheme',
  'corporate_employer',
  'charity_sponsor',
])

function formatInr(paise, currency = 'INR') {
  const num = (Number(paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return currency === 'INR' ? `INR ${num}` : `${currency} ${num}`
}

function formatDateStr(d) {
  if (!d) return 'N/A'
  const dt = new Date(d)
  if (Number.isNaN(dt.getTime())) return 'N/A'
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

function readableMode(mode) {
  const k = String(mode || '').trim()
  if (!k) return 'Online Payment'
  return PAYMENT_MODE_LABELS[k] || k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function signedReceiptUrl(hospital, { documentType, documentId, patientId = null }) {
  const base = String(process.env.FRONTEND_URL || '').replace(/\/$/, '')
  const slug = hospital?.publicSlug || hospital?.slug || ''
  if (!slug) return `${base}/portal`
  try {
    const token = createSignedDocumentAccessToken({
      hospitalId: hospital._id,
      patientId: patientId || hospital._id,
      documentType,
      documentId: String(documentId),
    })
    return `${base}/portal/${slug}?doc=${encodeURIComponent(token)}`
  } catch {
    return `${base}/portal/${slug}`
  }
}

async function resolveHospitalBillingContact(hospitalId) {
  const [hospital, adminUser] = await Promise.all([
    Hospital.findById(hospitalId).select('name email phone publicSlug settings.notifications settings.timezone').lean(),
    User.findOne({ hospital: hospitalId, role: 'hospital_admin', isActive: true })
      .select('name email phone mobile preferredLanguage')
      .sort({ createdAt: 1 })
      .lean(),
  ])
  if (!hospital) return { hospital: null, adminUser: null, email: '', phone: '' }
  const email = String(adminUser?.email || hospital.email || '').trim().toLowerCase()
  const phone = String(adminUser?.mobile || adminUser?.phone || hospital.phone || '').trim()
  return { hospital, adminUser, email, phone }
}

async function recordSkippedChannel({ hospitalId, patientId = null, staffUserId = null, channel, eventType, referenceId, idempotencyKey, reason }) {
  try {
    await Notification.updateOne(
      { idempotencyKey: `${idempotencyKey}:${channel}` },
      {
        $setOnInsert: {
          hospital: hospitalId,
          patient: patientId,
          staffUser: staffUserId,
          channel,
          eventType,
          category: 'payments',
          referenceId: String(referenceId || ''),
          idempotencyKey: `${idempotencyKey}:${channel}`,
          status: 'skipped',
          skippedReason: String(reason || 'Channel unavailable').slice(0, 180),
          provider: 'none',
          renderedText: `Skipped (${channel}): ${reason}`,
          statusUpdatedAt: new Date(),
        },
      },
      { upsert: true }
    )
  } catch {
    // Non-blocking audit record
  }
}

async function notifyPatientPaymentCaptured({ payment, invoice = null, bill = null }) {
  try {
    if (!payment || payment.status !== 'captured') return null
    const [hospital, patient, pref] = await Promise.all([
      Hospital.findById(payment.hospital).select('name publicSlug email phone settings.notifications').lean(),
      Patient.findById(payment.patient).select('patientId fullName email mobile preferredLanguage whatsappOptOut whatsappVerified').lean(),
      NotificationPreference.findOne({ hospital: payment.hospital, patient: payment.patient }).lean(),
    ])
    if (!hospital || !patient) return null

    const isInsurerPayer = INSURER_PAYER_CATEGORIES.has(payment.payerCategory)
    const outstandingPaise = bill ? Math.max(0, Number(bill.balancePaise || 0)) : 0
    const isPartial = Boolean(bill && bill.paymentStatus === 'partially_paid' && outstandingPaise > 0)
    const eventType = isPartial ? 'partial_payment_received' : 'payment_success'
    const idempotencyKey = `payment:${payment._id}:success`
    const billNumber = bill?.billNumber || invoice?.invoiceNumber || payment.paymentId
    const paymentRef = payment.paymentReference || payment.referenceNumber || payment.gatewayPaymentId || payment.paymentId
    const paymentMode = readableMode(payment.paymentMethod || payment.paymentMode)
    const amount = formatInr(payment.amountPaise, payment.currency)
    const outstandingBalance = formatInr(outstandingPaise, payment.currency)
    const portalLink = signedReceiptUrl(hospital, {
      documentType: invoice ? 'invoice' : 'patient_bill',
      documentId: invoice?._id || bill?._id || payment._id,
      patientId: patient._id,
    })

    // For insurer/TPA/sponsor settlements, notify the hospital's authorized billing contact (never leak to unauthorized third parties)
    if (isInsurerPayer) {
      const { adminUser, email, phone } = await resolveHospitalBillingContact(hospital._id)
      if (!adminUser && !email && !phone) return null
      return await notifyEvent({
        hospitalId: hospital._id,
        staffUserId: adminUser?._id || null,
        recipientEmail: email,
        recipientPhone: phone,
        eventType,
        idempotencyKey: `${idempotencyKey}:payer_settlement`,
        referenceId: payment.paymentId,
        targetUrl: portalLink,
        allowDefaultTemplate: true,
        variables: {
          hospitalName: hospital.name,
          payerName: payment.payerName || patient.fullName,
          patientName: patient.fullName,
          patientId: patient.patientId,
          amount,
          serviceName: payment.description,
          billNumber,
          invoiceNumber: invoice?.invoiceNumber || billNumber,
          paymentReference: paymentRef,
          paymentMode,
          outstandingBalance,
          date: formatDateStr(payment.capturedAt || payment.createdAt),
          portalLink,
        },
      })
    }

    const res = await notifyEvent({
      hospitalId: hospital._id,
      patientId: patient._id,
      eventType,
      idempotencyKey,
      referenceId: payment.paymentId,
      targetUrl: portalLink,
      allowDefaultTemplate: true,
      variables: {
        hospitalName: hospital.name,
        payerName: payment.payerName || patient.fullName,
        patientName: patient.fullName,
        patientId: patient.patientId,
        amount,
        serviceName: payment.description,
        billNumber,
        invoiceNumber: invoice?.invoiceNumber || billNumber,
        paymentReference: paymentRef,
        paymentMode,
        outstandingBalance,
        date: formatDateStr(payment.capturedAt || payment.createdAt),
        portalLink,
      },
    })

    // If WhatsApp was unavailable/unconsented/opted-out, record explicit skipped status for auditability
    const settings = hospital.settings?.notifications || {}
    const hasValidMobile = /\d{7,}/.test(String(patient.mobile || ''))
    if (!settings.whatsappEnabled || pref?.whatsappOptOut || !pref?.whatsapp || !hasValidMobile) {
      const reason = !hasValidMobile
        ? 'Missing recipient WhatsApp/mobile number'
        : pref?.whatsappOptOut
          ? 'Patient opted out of WhatsApp'
          : !pref?.whatsapp
            ? 'WhatsApp consent not granted'
            : 'Hospital WhatsApp disabled (email fallback)'
      await recordSkippedChannel({
        hospitalId: hospital._id,
        patientId: patient._id,
        channel: 'whatsapp',
        eventType,
        referenceId: payment.paymentId,
        idempotencyKey,
        reason,
      })
    }

    return res
  } catch (err) {
    console.warn('[paymentNotifications] patient capture notify failed:', err?.message || err)
    return null
  }
}

async function notifyPatientRefundCompleted({ refund, payment, invoice = null, bill = null }) {
  try {
    if (!refund || refund.status !== 'processed' || !payment) return null
    const [hospital, patient] = await Promise.all([
      Hospital.findById(payment.hospital).select('name publicSlug settings.notifications').lean(),
      Patient.findById(payment.patient).select('patientId fullName email mobile preferredLanguage').lean(),
    ])
    if (!hospital || !patient) return null

    const isInsurerPayer = INSURER_PAYER_CATEGORIES.has(payment.payerCategory)
    const outstandingBalance = bill ? formatInr(bill.balancePaise, payment.currency) : formatInr(0, payment.currency)
    const idempotencyKey = `refund:${refund._id}:completed`
    const vars = {
      hospitalName: hospital.name,
      payerName: payment.payerName || patient.fullName,
      patientName: patient.fullName,
      amount: formatInr(refund.amountPaise, payment.currency),
      refundAmount: formatInr(refund.amountPaise, payment.currency),
      invoiceNumber: invoice?.invoiceNumber || refund.refundId,
      paymentReference: refund.gatewayRefundId || refund.refundId,
      outstandingBalance,
      date: formatDateStr(refund.processedAt || new Date()),
      status: 'processed',
    }

    if (isInsurerPayer) {
      const { adminUser, email, phone } = await resolveHospitalBillingContact(hospital._id)
      if (!adminUser && !email && !phone) return null
      return await notifyEvent({
        hospitalId: hospital._id,
        staffUserId: adminUser?._id || null,
        recipientEmail: email,
        recipientPhone: phone,
        eventType: 'refund_completed',
        idempotencyKey: `${idempotencyKey}:payer`,
        referenceId: refund.refundId,
        allowDefaultTemplate: true,
        variables: vars,
      })
    }

    return await notifyEvent({
      hospitalId: hospital._id,
      patientId: patient._id,
      eventType: 'refund_completed',
      idempotencyKey,
      referenceId: refund.refundId,
      allowDefaultTemplate: true,
      variables: vars,
    })
  } catch (err) {
    console.warn('[paymentNotifications] patient refund notify failed:', err?.message || err)
    return null
  }
}

async function notifySaasPaymentCaptured({ saasPayment, saasInvoice = null, subscription = null, agreement = null, serviceAgreement = null }) {
  try {
    if (!saasPayment || saasPayment.status !== 'captured') return null
    const { hospital, adminUser, email, phone } = await resolveHospitalBillingContact(saasPayment.hospital)
    if (!hospital || (!adminUser && !email && !phone)) return null

    const isRenewal = Boolean(
      subscription &&
      !subscription.isPerpetual &&
      subscription.licenseType !== 'lifetime_perpetual' &&
      ['recurring', 'renewal', 'subscription_charge', 'setup_and_first_cycle', 'one_time_order', 'upgrade', 'plan_upgrade'].includes(saasPayment.paymentKind)
    )
    const eventType = isRenewal ? 'subscription_renewal_success' : 'license_purchase_success'
    const idempotencyKey = `saas_payment:${saasPayment._id}:success`
    const invoiceNumber = saasInvoice?.invoiceNumber || saasPayment.saasPaymentId
    const paymentRef = saasPayment.offlineDetails?.referenceNumber || saasPayment.gatewayPaymentId || saasPayment.saasPaymentId
    const paymentMode = readableMode(saasPayment.paymentMethod || (saasPayment.gatewayMode === 'offline' ? 'bank_transfer' : 'razorpay'))
    const validity = subscription?.isPerpetual || subscription?.licenseType === 'lifetime_perpetual'
      ? 'Lifetime / Perpetual'
      : subscription?.currentPeriodEnd
        ? `Valid until ${formatDateStr(subscription.currentPeriodEnd)}`
        : agreement?.agreementNumber
          ? `Agreement ${agreement.agreementNumber}`
          : serviceAgreement?.agreementNumber
            ? `Service ${serviceAgreement.agreementNumber}`
            : 'Active'
    const nextRenewalDate = subscription?.nextRenewalAt ? formatDateStr(subscription.nextRenewalAt) : 'Not applicable'
    const base = String(process.env.FRONTEND_URL || '').replace(/\/$/, '')
    const portalLink = `${base}/dashboard/subscription`

    return await notifyEvent({
      hospitalId: hospital._id,
      staffUserId: adminUser?._id || null,
      recipientEmail: email,
      recipientPhone: phone,
      eventType,
      idempotencyKey,
      referenceId: saasPayment.saasPaymentId,
      targetUrl: portalLink,
      allowDefaultTemplate: true,
      variables: {
        hospitalName: hospital.name,
        payerName: adminUser?.name || hospital.name,
        patientName: adminUser?.name || hospital.name,
        amount: formatInr(saasPayment.amountPaise, saasPayment.currency || 'INR'),
        serviceName: saasInvoice?.description || saasPayment.paymentKind?.replace(/_/g, ' ') || 'Careflow HMS Software',
        invoiceNumber,
        paymentReference: paymentRef,
        paymentMode,
        subscriptionValidity: validity,
        nextRenewalDate,
        date: formatDateStr(saasPayment.capturedAt || saasPayment.createdAt),
        portalLink,
      },
    })
  } catch (err) {
    console.warn('[paymentNotifications] saas capture notify failed:', err?.message || err)
    return null
  }
}

async function notifySaasRefundCompleted({ saasRefund, saasPayment, saasInvoice = null }) {
  try {
    if (!saasRefund || saasRefund.status !== 'processed' || !saasPayment) return null
    const { hospital, adminUser, email, phone } = await resolveHospitalBillingContact(saasPayment.hospital)
    if (!hospital || (!adminUser && !email && !phone)) return null

    return await notifyEvent({
      hospitalId: hospital._id,
      staffUserId: adminUser?._id || null,
      recipientEmail: email,
      recipientPhone: phone,
      eventType: 'refund_completed',
      idempotencyKey: `saas_refund:${saasRefund._id}:completed`,
      referenceId: saasRefund.saasRefundId,
      allowDefaultTemplate: true,
      variables: {
        hospitalName: hospital.name,
        payerName: adminUser?.name || hospital.name,
        patientName: adminUser?.name || hospital.name,
        amount: formatInr(saasRefund.amountPaise, saasPayment.currency || 'INR'),
        refundAmount: formatInr(saasRefund.amountPaise, saasPayment.currency || 'INR'),
        invoiceNumber: saasInvoice?.invoiceNumber || saasRefund.saasRefundId,
        paymentReference: saasRefund.gatewayRefundId || saasRefund.saasRefundId,
        outstandingBalance: formatInr(saasInvoice?.balancePaise || 0, saasPayment.currency || 'INR'),
        date: formatDateStr(saasRefund.processedAt || new Date()),
        status: 'processed',
      },
    })
  } catch (err) {
    console.warn('[paymentNotifications] saas refund notify failed:', err?.message || err)
    return null
  }
}

module.exports = {
  notifyPatientPaymentCaptured,
  notifyPatientRefundCompleted,
  notifySaasPaymentCaptured,
  notifySaasRefundCompleted,
  formatInr,
  readableMode,
}
