const { Router } = require('express')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const {
  SubscriptionPlan,
  HospitalSubscription,
  SaasInvoice,
  SaasPayment,
  SaasRefund,
  SaasLifecycleEvent,
  SaasWebhookEvent,
} = require('../models/SaasBilling')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const {
  SaasOnboardingSession,
  EnterpriseInquiry,
  SaasQuotation,
  SaasAgreement,
  SaasServiceAgreement,
} = require('../models/SaasCommercial')
const { protect, requireRoles } = require('../middleware/auth')
const { nextIdentifier, nextCounter } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { ALL_HMS_MODULES, expandEffectiveModules, buildModuleMap: buildFullModuleMap } = require('../config/saasModules')
const { retryFailedSalesEnquiryEmails } = require('../services/salesEnquiryEmail')
const {
  buildPlanSnapshot,
  validateHospitalName,
  calculateQuotationBreakdown,
  createQuotationPdf,
  provisionHospitalFromOnboarding,
  buildModuleMap,
  generateUniqueHospitalCode,
} = require('../services/saasCommercial')
const {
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
  getSellerIdentity,
  getServiceDefaultTitle,
  getServiceIdPrefix,
  addBillingPeriod,
  computeServicePeriodEnd,
  buildServicePeriodKey,
  createSaasInvoicePdf,
  createSaasAgreementPdf,
  createSaasServiceAgreementPdf,
  createSaasPaymentReceiptPdf,
} = require('../services/saasBilling')
const { notifySaasPaymentCaptured, notifySaasRefundCompleted } = require('../services/paymentNotifications')
const DigiskyPlatformGateway = require('../models/DigiskyPlatformGateway')
const { encryptGatewaySecret, maskSecret } = require('../utils/gatewayCrypto')

const router = Router()
router.use(async (_req, _res, next) => {
  await loadPlatformGatewayCache()
  return next()
})

// ── Dedicated DIGISKY SaaS Razorpay Webhook (NEVER shares patient payment webhook) ─
router.post('/webhook', async (req, res) => {
  const raw = req.body
  if (!Buffer.isBuffer(raw)) {
    return res.status(400).json({ success: false, message: 'Raw webhook body required' })
  }
  const testCreds = resolveDigiskyCredentials('test')
  const liveAllowed = isDigiskyLiveAllowed()
  const liveCreds = liveAllowed ? resolveDigiskyCredentials('live') : { webhookSecret: '' }
  const candidates = [
    ...(testCreds.webhookSecret ? [{ mode: 'test', secret: testCreds.webhookSecret }] : []),
    ...(liveCreds.webhookSecret ? [{ mode: 'live', secret: liveCreds.webhookSecret }] : []),
  ]
  if (!candidates.length) {
    console.warn('[digisky-saas] webhook.rejected', JSON.stringify({ reason: 'no_webhook_secret_configured' }))
    return res.status(400).json({ success: false, message: 'DIGISKY SaaS webhook is not configured' })
  }

  const signature = req.get('x-razorpay-signature') || ''
  let supplied
  try { supplied = Buffer.from(signature, 'hex') } catch { supplied = Buffer.alloc(0) }
  const matched = candidates.find((c) => {
    const expected = crypto.createHmac('sha256', c.secret).update(raw).digest()
    return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)
  })
  if (!matched) {
    console.warn('[digisky-saas] webhook.rejected', JSON.stringify({ reason: 'signature_mismatch', hasSignature: Boolean(signature) }))
    return res.status(400).json({ success: false, message: 'Invalid webhook signature' })
  }

  let event
  try { event = JSON.parse(raw.toString('utf8')) } catch {
    return res.status(400).json({ success: false, message: 'Invalid JSON payload' })
  }
  const eventId = req.get('x-razorpay-event-id')
  if (!eventId) {
    return res.status(400).json({ success: false, message: 'Missing x-razorpay-event-id header' })
  }

  try {
    const existing = await SaasWebhookEvent.findOne({ eventId }).lean()
    if (existing) return res.json({ success: true, duplicate: true })

    let resolvedHospital = null
    let resolvedSubId = ''
    let resolvedPaymentId = ''

    const payEntity = event.payload?.payment?.entity
    const subEntity = event.payload?.subscription?.entity
    const refEntity = event.payload?.refund?.entity
    const eventAt = event.created_at ? new Date(event.created_at * 1000) : new Date()

    // Explicit cross-billing isolation: ignore patient-billing events on shared Razorpay Test accounts
    const entityScope = payEntity?.notes?.billingScope || subEntity?.notes?.billingScope || refEntity?.notes?.billingScope || ''
    if ((entityScope && entityScope !== 'digisky_saas') || (payEntity?.notes?.paymentId && !payEntity?.notes?.saasPaymentId)) {
      console.info('[digisky-saas] webhook.ignored_patient_scope', JSON.stringify({ eventId, eventType: event.event }))
      return res.status(200).json({ success: true, reconciled: false, ignored: true, reason: 'non_saas_billing_scope' })
    }

    if (event.event === 'payment.captured' && payEntity) {
      const sp = await SaasPayment.findOne({
        $or: [
          ...(payEntity.order_id ? [{ gatewayOrderId: payEntity.order_id }] : []),
          ...(payEntity.notes?.saasPaymentId ? [{ saasPaymentId: payEntity.notes.saasPaymentId }] : []),
        ],
      })
      if (sp && (sp.gatewayMode || 'test') === matched.mode && payEntity.amount === sp.amountPaise && (!payEntity.currency || payEntity.currency === sp.currency)) {
        resolvedHospital = sp.hospital
        resolvedPaymentId = sp.saasPaymentId
        await finalizeSaasPaymentCapture(sp, payEntity.id, payEntity.method || '', 'saas_webhook')
      }
    }

    if (event.event === 'payment.failed' && payEntity) {
      const sp = await SaasPayment.findOne({
        gatewayOrderId: payEntity.order_id,
        status: { $nin: ['captured', 'refunded', 'partially_refunded'] },
      })
      if (sp && (sp.gatewayMode || 'test') === matched.mode) {
        resolvedHospital = sp.hospital
        resolvedPaymentId = sp.saasPaymentId
        sp.status = 'failed'
        sp.gatewayPaymentId = payEntity.id || sp.gatewayPaymentId
        sp.timeline.push({ status: 'failed', source: 'saas_webhook', note: String(payEntity.error_description || '').slice(0, 200) })
        await sp.save()
        const sub = await HospitalSubscription.findById(sp.subscription)
        if (sub && sub.status === 'active') {
          const graceDays = 7
          sub.status = 'past_due'
          sub.graceEndsAt = sub.graceEndsAt || new Date(Date.now() + graceDays * 86400_000)
          await sub.save()
        }
        await SaasLifecycleEvent.create({
          hospital: sp.hospital,
          subscription: sp.subscription,
          eventType: 'saas.payment.failed',
          source: 'saas_webhook',
          summary: `SaaS payment failed (${sp.saasPaymentId})`,
        })
      }
    }

    if (['subscription.activated', 'subscription.charged', 'subscription.pending', 'subscription.halted', 'subscription.cancelled', 'subscription.completed'].includes(event.event) && subEntity) {
      const sub = await HospitalSubscription.findOne({
        $or: [
          { razorpaySubscriptionId: subEntity.id },
          ...(subEntity.notes?.subscriptionId ? [{ subscriptionId: subEntity.notes.subscriptionId }] : []),
        ],
      }).populate('plan')
      if (sub && (sub.gatewayMode || 'test') === matched.mode) {
        // Prevent delayed events from an old/cancelled mandate from affecting a replacement mandate
        if (sub.razorpaySubscriptionId && subEntity.id && sub.razorpaySubscriptionId !== subEntity.id) {
          console.info('[digisky-saas] webhook.ignored_superseded_mandate', JSON.stringify({
            eventId,
            eventType: event.event,
            subscriptionId: sub.subscriptionId,
            incomingRzpSubId: subEntity.id,
          }))
          return res.status(200).json({ success: true, reconciled: false, ignored: true, reason: 'superseded_mandate_event' })
        }
        resolvedHospital = sub.hospital
        resolvedSubId = sub.subscriptionId
        sub.razorpaySubscriptionId = sub.razorpaySubscriptionId || subEntity.id

        if (event.event === 'subscription.activated') {
          if (!sub.cancelledAt || eventAt >= sub.cancelledAt) {
            sub.mandateStatus = 'authorized'
            sub.autoRenew = true
            sub.status = 'active'
          }
          // Preserve existing paid validity: NEVER shrink currentPeriodEnd or nextRenewalAt on mandate authorization
          const remoteEnd = subEntity.current_end ? new Date(subEntity.current_end * 1000) : null
          const remoteChargeAt = subEntity.charge_at ? new Date(subEntity.charge_at * 1000) : null
          if (remoteEnd && (!sub.currentPeriodEnd || remoteEnd > new Date(sub.currentPeriodEnd))) {
            sub.currentPeriodEnd = remoteEnd
          }
          const candidateRenewal = remoteChargeAt || remoteEnd
          if (candidateRenewal && (!sub.nextRenewalAt || candidateRenewal > new Date(sub.nextRenewalAt))) {
            sub.nextRenewalAt = candidateRenewal
          }
        } else if (event.event === 'subscription.charged' && payEntity) {
          sub.mandateStatus = 'authorized'
          sub.autoRenew = true
          sub.status = 'active'
          sub.lastPaymentAt = new Date()
          const remoteStart = subEntity.current_start ? new Date(subEntity.current_start * 1000) : new Date()
          const remoteEnd = subEntity.current_end ? new Date(subEntity.current_end * 1000) : null
          const hospital = await Hospital.findById(sub.hospital).lean()
          const existingPay = await SaasPayment.findOne({ gatewayPaymentId: payEntity.id })
          if (!existingPay && hospital && (!payEntity.currency || payEntity.currency === 'INR') && Number.isSafeInteger(payEntity.amount) && payEntity.amount > 0) {
            // Prevent overlapping invoice periods: if a paid invoice already overlaps remoteStart..remoteEnd, advance periodEnd after existing paid coverage
            const overlappingPaid = remoteEnd
              ? await SaasInvoice.findOne({
                  hospital: sub.hospital,
                  status: 'paid',
                  periodStart: { $lt: remoteEnd },
                  periodEnd: { $gt: remoteStart },
                }).sort({ periodEnd: -1 }).lean()
              : null
            const periodStart = overlappingPaid?.periodEnd && new Date(overlappingPaid.periodEnd) > remoteStart
              ? new Date(overlappingPaid.periodEnd)
              : remoteStart
            const periodEnd = overlappingPaid?.periodEnd && new Date(overlappingPaid.periodEnd) > remoteStart
              ? new Date(new Date(periodStart).getTime() + Math.max(86400_000, (remoteEnd ? remoteEnd.getTime() - remoteStart.getTime() : 30 * 86400_000)))
              : remoteEnd

            const inv = await createSaasInvoice({
              hospital,
              subscription: sub,
              plan: sub.plan,
              includeSetupFee: !sub.setupFeePaid,
              periodStart,
              periodEnd,
            })
            let sp = null
            try {
              sp = await SaasPayment.create({
                saasPaymentId: await nextIdentifier('SPAY'),
                hospital: sub.hospital,
                subscription: sub._id,
                saasInvoice: inv._id,
                paymentKind: 'subscription_charge',
                amountPaise: payEntity.amount,
                currency: 'INR',
                status: 'pending',
                gatewayMode: matched.mode,
                gatewayPaymentId: payEntity.id,
                gatewaySubscriptionId: subEntity.id,
                paymentMethod: payEntity.method || 'autopay',
                description: `Recurring subscription charge (${inv.invoiceNumber})`,
              })
            } catch (dupErr) {
              if (dupErr.code === 11000) {
                await SaasInvoice.deleteOne({ _id: inv._id })
                sp = await SaasPayment.findOne({ gatewayPaymentId: payEntity.id })
              } else {
                throw dupErr
              }
            }
            if (sp && sp.status !== 'captured') {
              await finalizeSaasPaymentCapture(sp, payEntity.id, payEntity.method || 'autopay', 'saas_webhook_subscription_charged')
            }
            if (sp) resolvedPaymentId = sp.saasPaymentId
          }
          // Reload sub after finalizeSaasPaymentCapture so extended validity is preserved, and never shrink dates
          const freshSub = await HospitalSubscription.findById(sub._id).lean()
          if (freshSub?.currentPeriodEnd && (!sub.currentPeriodEnd || new Date(freshSub.currentPeriodEnd) > new Date(sub.currentPeriodEnd))) {
            sub.currentPeriodEnd = freshSub.currentPeriodEnd
            sub.nextRenewalAt = freshSub.nextRenewalAt || freshSub.currentPeriodEnd
          }
          if (remoteEnd && (!sub.currentPeriodEnd || remoteEnd > new Date(sub.currentPeriodEnd))) {
            sub.currentPeriodEnd = remoteEnd
            sub.nextRenewalAt = remoteEnd
          }
        } else if (event.event === 'subscription.pending' || event.event === 'subscription.halted') {
          // Out-of-order guard: do not downgrade if a newer payment/webhook already renewed the subscription
          if (!sub.lastWebhookAt || eventAt >= sub.lastWebhookAt) {
            const graceDays = Number(sub.plan?.graceDays ?? 7)
            sub.status = event.event === 'subscription.halted' ? 'expired' : 'past_due'
            sub.graceEndsAt = sub.graceEndsAt || new Date(Date.now() + graceDays * 86400_000)
          }
        } else if (event.event === 'subscription.cancelled' || event.event === 'subscription.completed') {
          sub.mandateStatus = 'cancelled'
          sub.autoRenew = false
          sub.cancelAtPeriodEnd = true
          sub.cancelledAt = new Date()
          // Preserve active paid license validity until currentPeriodEnd expires
          const hasPaidValidity = Boolean(sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) > new Date())
          sub.status = hasPaidValidity ? 'active' : 'cancelled'
        }
        if (!sub.lastWebhookAt || eventAt > sub.lastWebhookAt) sub.lastWebhookAt = eventAt
        await sub.save()
        await SaasLifecycleEvent.create({
          hospital: sub.hospital,
          subscription: sub._id,
          eventType: `saas.${event.event}`,
          source: 'saas_webhook',
          summary: `Subscription webhook ${event.event} (${sub.subscriptionId})`,
        })
      }
    }

    if (event.event === 'refund.processed' && refEntity) {
      const sp = await SaasPayment.findOne({ gatewayPaymentId: refEntity.payment_id })
      if (sp && (sp.gatewayMode || 'test') === matched.mode && Number.isSafeInteger(refEntity.amount) && refEntity.amount > 0) {
        resolvedHospital = sp.hospital
        resolvedPaymentId = sp.saasPaymentId
        const sr = await SaasRefund.findOneAndUpdate(
          { hospital: sp.hospital, gatewayRefundId: refEntity.id },
          {
            $setOnInsert: {
              saasRefundId: await nextIdentifier('SRFD'),
              hospital: sp.hospital,
              saasPayment: sp._id,
              amountPaise: refEntity.amount,
              reason: 'Processed via DIGISKY Razorpay',
              status: 'processing',
              gatewayRefundId: refEntity.id,
            },
          },
          { upsert: true, returnDocument: 'after' }
        )
        const finalized = await SaasRefund.findOneAndUpdate(
          { _id: sr._id, status: { $ne: 'processed' } },
          { $set: { status: 'processed', processedAt: new Date() } },
          { returnDocument: 'after' }
        )
        if (finalized) {
          await applySaasRefundReconciliation(sp, refEntity.amount)
          const inv = sp.saasInvoice ? await SaasInvoice.findById(sp.saasInvoice).lean() : null
          void notifySaasRefundCompleted({ saasRefund: finalized, saasPayment: sp, saasInvoice: inv })
        }
      }
    }

    const isReconciled = Boolean(resolvedHospital)
    if (!isReconciled) {
      console.warn('[digisky-saas] webhook.unmatched', JSON.stringify({ eventId, eventType: event.event, gatewayMode: matched.mode }))
      return res.status(200).json({ success: true, reconciled: false, unmatched: true })
    }

    await SaasWebhookEvent.create({
      eventId,
      eventType: event.event,
      gatewayMode: matched.mode,
      hospital: resolvedHospital,
      subscriptionId: resolvedSubId,
      saasPaymentId: resolvedPaymentId,
      reconciled: true,
    })
    return res.json({ success: true, reconciled: true, gatewayMode: matched.mode })
  } catch (err) {
    if (err.code === 11000) return res.json({ success: true, duplicate: true })
    return res.status(500).json({ success: false, message: 'DIGISKY SaaS webhook error' })
  }
})

router.use(protect)

// ── Super Admin: Subscription Plans, Overview, Assignments, Invoices, Refunds ─
router.get('/overview', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const [plans, subs, invoices, payments, events, inquiries, quotations, agreements, serviceAgreements, onboardingSessions] = await Promise.all([
      SubscriptionPlan.find({}).sort({ displayOrder: 1, createdAt: -1 }).lean(),
      HospitalSubscription.find({}).populate('hospital', 'name code email publicSlug').populate('plan', 'name planCode billingCycles oneTimePaise licensingModel').sort({ createdAt: -1 }).lean(),
      SaasInvoice.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      SaasPayment.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      SaasLifecycleEvent.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      EnterpriseInquiry.find({}).sort({ createdAt: -1 }).limit(100).lean(),
      SaasQuotation.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      SaasAgreement.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      SaasServiceAgreement.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      SaasOnboardingSession.find({}).populate('plan', 'name planCode').populate('provisionedHospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
    ])

    let mrrPaise = 0
    const counts = { active: 0, trialing: 0, past_due: 0, grace_period: 0, expired: 0, cancelled: 0, perpetual: 0, fixed_term: 0 }
    for (const s of subs) {
      if (counts[s.status] !== undefined) counts[s.status] += 1
      const isPerpetual = Boolean(s.isPerpetual || s.licenseType === 'lifetime_perpetual')
      if (isPerpetual) counts.perpetual += 1
      if (s.licenseType === 'fixed_term') counts.fixed_term += 1

      // Strictly exclude lifetime/perpetual, one-time, and fixed-term sales from recurring MRR & ARR
      if (!isPerpetual && s.licenseType !== 'fixed_term' && s.billingCycle !== 'one_time' && ['active', 'trialing', 'past_due', 'grace_period'].includes(s.status)) {
        const monthly = s.customPricing?.enabled
          ? Number(s.customPricing.recurringPaise || 0)
          : s.billingCycle === 'yearly'
            ? Math.round(Number(s.planSnapshot?.yearlyPaise ?? s.plan?.billingCycles?.yearlyPaise ?? 0) / 12)
            : s.billingCycle === 'quarterly'
              ? Math.round(Number(s.planSnapshot?.quarterlyPaise ?? s.plan?.billingCycles?.quarterlyPaise ?? 0) / 3)
              : Number(s.planSnapshot?.monthlyPaise ?? s.plan?.billingCycles?.monthlyPaise ?? 0)
        mrrPaise += monthly
      }
    }
    const arrPaise = mrrPaise * 12
    const outstandingInvoices = invoices.filter((i) => ['issued', 'partially_paid'].includes(i.status))
    const invoiceById = new Map(invoices.map((i) => [String(i._id), i]))
    const subById = new Map(subs.map((s) => [String(s._id), s]))
    const classifyRevenue = (p) => {
      if (p.paymentKind === 'mandate_authorization' || p.revenueCategory === 'mandate_auth') return 'mandate_auth'
      if (['one_time_license', 'amc_service'].includes(p.revenueCategory)) return p.revenueCategory
      if (['one_time_license', 'advance_payment', 'installment_payment'].includes(p.paymentKind)) return 'one_time_license'
      if (p.paymentKind === 'amc_service') return 'amc_service'
      const inv = p.saasInvoice ? invoiceById.get(String(p.saasInvoice)) : null
      if (inv && ['one_time_license', 'amc_service', 'recurring_subscription'].includes(inv.revenueCategory)) {
        return inv.revenueCategory
      }
      const sub = p.subscription ? subById.get(String(p.subscription)) : null
      if (sub && (sub.isPerpetual || sub.licenseType === 'lifetime_perpetual' || sub.billingCycle === 'one_time')) {
        return 'one_time_license'
      }
      return p.revenueCategory || 'recurring_subscription'
    }

    const capturedPayments = payments.filter((p) => ['captured', 'partially_refunded'].includes(p.status) && classifyRevenue(p) !== 'mandate_auth')
    const netAmount = (p) => Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0))
    const saById = new Map(serviceAgreements.map((sa) => [String(sa._id), sa]))
    const classifyServiceSubtype = (p) => {
      const sa = p.serviceAgreement ? saById.get(String(p.serviceAgreement)) : null
      if (!sa) return 'amc'
      if (['cloud_hosting', 'database_hosting', 'cloud_storage', 'backup_service'].includes(sa.serviceType)) return 'hosting'
      if (['technical_support', 'software_updates', 'messaging_addon'].includes(sa.serviceType)) return 'other_service'
      return 'amc'
    }
    const totalCollectedPaise = capturedPayments.reduce((sum, p) => sum + netAmount(p), 0)
    const recurringCollectedPaise = capturedPayments.filter((p) => classifyRevenue(p) === 'recurring_subscription').reduce((s, p) => s + netAmount(p), 0)
    const oneTimeCollectedPaise = capturedPayments.filter((p) => classifyRevenue(p) === 'one_time_license').reduce((s, p) => s + netAmount(p), 0)
    const allServicePayments = capturedPayments.filter((p) => classifyRevenue(p) === 'amc_service')
    const amcCollectedPaise = allServicePayments.filter((p) => classifyServiceSubtype(p) === 'amc').reduce((s, p) => s + netAmount(p), 0)
    const hostingCollectedPaise = allServicePayments.filter((p) => classifyServiceSubtype(p) === 'hosting').reduce((s, p) => s + netAmount(p), 0)
    const otherServiceCollectedPaise = allServicePayments.filter((p) => classifyServiceSubtype(p) === 'other_service').reduce((s, p) => s + netAmount(p), 0)
    const verifiedOfflineCollectedPaise = capturedPayments.filter((p) => p.gatewayMode === 'offline').reduce((s, p) => s + netAmount(p), 0)
    const capturedOnlineCollectedPaise = capturedPayments.filter((p) => p.gatewayMode !== 'offline').reduce((s, p) => s + netAmount(p), 0)
    const refundedTotalPaise = payments.reduce((s, p) => s + Number(p.refundedPaise || 0), 0)
    const pendingVerificationPaise = payments.filter((p) => p.status === 'pending' && p.offlineDetails?.verificationStatus === 'pending').reduce((s, p) => s + Number(p.amountPaise || 0), 0)
    const installmentReceivablePaise = agreements.filter((a) => ['approved', 'active'].includes(a.status)).reduce((s, a) => s + Number(a.balancePaise || 0), 0)
    const amcHostingOutstandingPaise = serviceAgreements.filter((sa) => sa.status !== 'cancelled').reduce((s, sa) => {
      const bal = sa.balancePaise !== null && sa.balancePaise !== undefined
        ? Number(sa.balancePaise)
        : (sa.paymentStatus === 'paid' ? 0 : Number(sa.totalAmountPaise || sa.amountPaise || 0))
      return s + Math.max(0, bal)
    }, 0)
    const creds = resolveDigiskyCredentials()
    const gwDoc = await DigiskyPlatformGateway.findOne({ singletonKey: 'digisky_platform' }).lean()
    const reqBase = `${req.protocol}://${req.get('host') || ''}`

    return res.json({
      success: true,
      data: {
        metrics: {
          mrrPaise,
          arrPaise,
          totalCollectedPaise,
          recurringCollectedPaise,
          oneTimeCollectedPaise,
          amcCollectedPaise,
          hostingCollectedPaise,
          otherServiceCollectedPaise,
          verifiedOfflineCollectedPaise,
          capturedOnlineCollectedPaise,
          refundedTotalPaise,
          pendingVerificationPaise,
          installmentReceivablePaise,
          amcHostingOutstandingPaise,
          outstandingInvoicesCount: outstandingInvoices.length,
          outstandingBalancePaise: outstandingInvoices.reduce((s, i) => s + Number(i.balancePaise || 0), 0),
          counts,
        },
        gateway: {
          mode: creds.mode,
          configured: creds.configured,
          keyIdMasked: maskKey(creds.keyId),
          liveAllowed: isDigiskyLiveAllowed(),
        },
        platformGateway: sanitizePlatformGateway(gwDoc, reqBase),
        plans,
        subscriptions: subs,
        invoices,
        payments,
        events,
        inquiries,
        quotations,
        agreements,
        serviceAgreements,
        onboardingSessions,
      },
    })
  } catch (err) { return next(err) }
})

// ── Super Admin: DIGISKY Platform Payment Gateway Settings ────────────────────
router.get('/platform-gateway', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const doc = await DigiskyPlatformGateway.findOne({ singletonKey: 'digisky_platform' }).lean()
    setPlatformGatewayCache(doc)
    const reqBase = `${req.protocol}://${req.get('host') || ''}`
    return res.json({ success: true, data: { gateway: sanitizePlatformGateway(doc, reqBase) } })
  } catch (err) { return next(err) }
})

router.put('/platform-gateway', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    let doc = await DigiskyPlatformGateway.findOne({ singletonKey: 'digisky_platform' })
    if (!doc) doc = new DigiskyPlatformGateway({ singletonKey: 'digisky_platform' })

    const nextMode = b.mode === 'live' ? 'live' : 'test'
    if (nextMode === 'live' && !isDigiskyLiveAllowed()) {
      return res.status(403).json({
        success: false,
        message: 'Live Mode is disabled in this environment (requires NODE_ENV=production, HMS_DEPLOY_ENV=production, and RAZORPAY_LIVE_ALLOWED=true).',
      })
    }
    if (nextMode === 'live' && b.liveApproved === false) {
      return res.status(400).json({ success: false, message: 'Explicit live approval is required before switching DIGISKY gateway to Live Mode.' })
    }

    const applySlot = (slotKey, prefix, keyIdVal, keySecretVal, webhookSecretVal) => {
      const slotMode = slotKey === 'liveCredentials' ? 'live' : 'test'
      const slot = doc[slotKey] || {}
      const cleanKeyId = keyIdVal !== undefined ? String(keyIdVal || '').trim() : slot.keyId
      if (cleanKeyId && !cleanKeyId.startsWith(prefix)) {
        throw Object.assign(new Error(`${slotMode === 'live' ? 'Live' : 'Test'} Key ID must start with ${prefix}`), { status: 400 })
      }
      if (keyIdVal !== undefined) {
        slot.keyId = cleanKeyId
        slot.keyIdMasked = maskSecret(cleanKeyId)
      }
      const hasNewSecret = keySecretVal !== undefined && Boolean(String(keySecretVal).trim())
      const hasNewWebhook = webhookSecretVal !== undefined && Boolean(String(webhookSecretVal).trim())
      if (hasNewSecret || hasNewWebhook) {
        const nextVersion = slot.encryptedKeySecret ? Number(slot.keyVersion || 1) + 1 : Number(slot.keyVersion || 1)
        const aad = { hospitalId: 'digisky_platform', provider: 'razorpay', mode: slotMode, keyVersion: nextVersion }
        if (hasNewSecret) {
          slot.encryptedKeySecret = encryptGatewaySecret(String(keySecretVal).trim(), aad)
        }
        if (hasNewWebhook) {
          slot.encryptedWebhookSecret = encryptGatewaySecret(String(webhookSecretVal).trim(), aad)
        }
        slot.keyVersion = nextVersion
      }
      slot.updatedAt = new Date()
      slot.updatedBy = req.user._id
      doc[slotKey] = slot
    }

    applySlot('testCredentials', 'rzp_test_', b.testKeyId, b.testKeySecret, b.testWebhookSecret)
    applySlot('liveCredentials', 'rzp_live_', b.liveKeyId, b.liveKeySecret, b.liveWebhookSecret)

    if (b.enabled !== undefined) doc.enabled = Boolean(b.enabled)
    if (b.mode !== undefined) doc.mode = nextMode
    if (b.liveApproved !== undefined) doc.liveApproved = Boolean(b.liveApproved)
    doc.updatedBy = req.user._id
    const activeSlot = doc.mode === 'live' ? doc.liveCredentials : doc.testCredentials
    doc.verificationStatus = activeSlot?.keyId && activeSlot?.encryptedKeySecret ? 'unverified' : 'unconfigured'
    await doc.save()
    setPlatformGatewayCache(doc)

    await recordAudit(req, {
      action: 'saas.platform_gateway.updated',
      resource: 'DigiskyPlatformGateway',
      resourceId: doc._id,
      metadata: {
        enabled: doc.enabled,
        mode: doc.mode,
        liveApproved: doc.liveApproved,
        testKeyIdMasked: doc.testCredentials?.keyIdMasked || '',
        liveKeyIdMasked: doc.liveCredentials?.keyIdMasked || '',
      },
    })

    const reqBase = `${req.protocol}://${req.get('host') || ''}`
    return res.json({ success: true, data: { gateway: sanitizePlatformGateway(doc.toObject(), reqBase) } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.post('/platform-gateway/test', requireRoles('super_admin'), async (req, res, next) => {
  try {
    let doc = await DigiskyPlatformGateway.findOne({ singletonKey: 'digisky_platform' })
    const requestedMode = req.body?.mode === 'live' ? 'live' : req.body?.mode === 'test' ? 'test' : (doc?.mode || 'test')
    const creds = resolveDigiskyCredentials(requestedMode)
    if (!creds.configured) {
      return res.status(400).json({ success: false, message: creds.reason || 'DIGISKY platform credentials are not configured for this mode' })
    }

    const resp = await fetch('https://api.razorpay.com/v1/orders?count=1', {
      method: 'GET',
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`,
      },
      signal: AbortSignal.timeout(10_000),
    })
    const ok = resp.ok
    if (!doc) doc = new DigiskyPlatformGateway({ singletonKey: 'digisky_platform' })
    doc.verificationStatus = ok ? 'verified' : 'failed'
    doc.lastVerifiedAt = new Date()
    doc.lastVerificationError = ok ? '' : `Razorpay API returned HTTP ${resp.status}`
    doc.updatedBy = req.user._id
    await doc.save()
    setPlatformGatewayCache(doc)

    await recordAudit(req, {
      action: 'saas.platform_gateway.tested',
      resource: 'DigiskyPlatformGateway',
      resourceId: doc._id,
      metadata: { mode: requestedMode, ok, httpStatus: resp.status },
    })

    const reqBase = `${req.protocol}://${req.get('host') || ''}`
    if (!ok) {
      return res.status(502).json({
        success: false,
        message: `Razorpay connection verification failed (HTTP ${resp.status})`,
        data: { gateway: sanitizePlatformGateway(doc.toObject(), reqBase) },
      })
    }
    return res.json({ success: true, data: { gateway: sanitizePlatformGateway(doc.toObject(), reqBase) } })
  } catch (err) { return next(err) }
})

router.get('/plans', requireRoles('super_admin'), async (_req, res, next) => {
  try {
    const plans = await SubscriptionPlan.find({}).sort({ createdAt: -1 }).lean()
    return res.json({ success: true, data: { plans } })
  } catch (err) { return next(err) }
})

router.post('/plans', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    const planCode = String(b.planCode || '').trim().toUpperCase()
    const name = String(b.name || '').trim()
    if (!planCode || !name) return res.status(400).json({ success: false, message: 'planCode and name are required' })

    const pubStatus = ['draft', 'published', 'archived'].includes(b.publicationStatus) ? b.publicationStatus : 'draft'
    const isPublic = pubStatus === 'published' && b.isPublic !== false
    const plan = await SubscriptionPlan.create({
      planCode,
      name,
      publicTitle: String(b.publicTitle || name).trim().slice(0, 140),
      description: String(b.description || '').slice(0, 500),
      detailedDescription: String(b.detailedDescription || '').slice(0, 2000),
      targetCategory: String(b.targetCategory || '').trim().slice(0, 100),
      licensingModel: ['monthly_subscription', 'yearly_subscription', 'subscription', 'lifetime_perpetual', 'fixed_term', 'custom_enterprise'].includes(b.licensingModel) ? b.licensingModel : 'subscription',
      isCustomEnterprise: Boolean(b.isCustomEnterprise),
      isActive: b.isActive !== false,
      isTestPlan: Boolean(b.isTestPlan),
      publicationStatus: pubStatus,
      isPublic,
      displayOrder: Math.max(0, Number(b.displayOrder ?? 100)),
      isRecommended: Boolean(b.isRecommended),
      allowDirectPurchase: Boolean(b.allowDirectPurchase),
      allowContactSales: b.allowContactSales !== false,
      publishedAt: isPublic ? new Date() : null,
      billingCycles: {
        monthlyPaise: Math.max(0, Math.round(Number(b.monthlyPaise || 0))),
        quarterlyPaise: Math.max(0, Math.round(Number(b.quarterlyPaise || 0))),
        yearlyPaise: Math.max(0, Math.round(Number(b.yearlyPaise || 0))),
      },
      oneTimePaise: Math.max(0, Math.round(Number(b.oneTimePaise || 0))),
      setupFeePaise: Math.max(0, Math.round(Number(b.setupFeePaise || 0))),
      implementationFeePaise: Math.max(0, Math.round(Number(b.implementationFeePaise || 0))),
      annualAmcPaise: Math.max(0, Math.round(Number(b.annualAmcPaise || 0))),
      supportedBillingCycles: Array.isArray(b.supportedBillingCycles) ? b.supportedBillingCycles : undefined,
      trialDays: b.licensingModel === 'lifetime_perpetual' || b.freeTrialEnabled === false
        ? 0
        : Math.max(0, Math.min(365, Number(b.trialDays ?? 7))),
      graceDays: Math.max(0, Math.min(90, Number(b.graceDays ?? 7))),
      gstRatePercent: Math.max(0, Math.min(28, Number(b.gstRatePercent ?? 18))),
      gstLabel: String(b.gstLabel || 'GST').trim(),
      hsnSacCode: String(b.hsnSacCode || '998314').trim(),
      limits: {
        maxUsers: Math.max(1, Number(b.maxUsers ?? 25)),
        maxDoctors: Math.max(1, Number(b.maxDoctors ?? 10)),
        maxBeds: Math.max(0, Number(b.maxBeds ?? 50)),
        maxStorageBytes: Math.max(0, Number(b.maxStorageBytes ?? 5 * 1024 * 1024 * 1024)),
      },
      enabledModules: expandEffectiveModules(Array.isArray(b.enabledModules) ? b.enabledModules.map(String) : []),
      publicFeatures: Array.isArray(b.publicFeatures) ? b.publicFeatures.map(String) : [],
      includedServices: Array.isArray(b.includedServices) ? b.includedServices.map(String) : [],
      supportLevel: String(b.supportLevel || 'Standard Business Support').trim().slice(0, 80),
      updatePolicy: String(b.updatePolicy || '').trim().slice(0, 300),
      createdBy: req.user._id,
    })
    await recordAudit(req, { action: 'saas.plan.create', resource: 'SubscriptionPlan', resourceId: String(plan._id), details: { planCode, name } })
    return res.status(201).json({ success: true, data: { plan } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'A plan with this planCode already exists' })
    return next(err)
  }
})

router.patch('/plans/:id', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid plan ID' })
    const plan = await SubscriptionPlan.findById(req.params.id)
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' })
    const b = req.body || {}
    let pricingChanged = false
    if (b.name !== undefined) plan.name = String(b.name).trim()
    if (b.publicTitle !== undefined) plan.publicTitle = String(b.publicTitle).trim().slice(0, 140)
    if (b.description !== undefined) plan.description = String(b.description).slice(0, 500)
    if (b.detailedDescription !== undefined) plan.detailedDescription = String(b.detailedDescription).slice(0, 2000)
    if (b.targetCategory !== undefined) plan.targetCategory = String(b.targetCategory).trim().slice(0, 100)
    if (b.licensingModel && ['monthly_subscription', 'yearly_subscription', 'subscription', 'lifetime_perpetual', 'fixed_term', 'custom_enterprise'].includes(b.licensingModel)) {
      if (b.licensingModel !== plan.licensingModel) {
        const linkedSubs = await HospitalSubscription.countDocuments({ plan: plan._id })
        const switchingPerpetual = (plan.licensingModel === 'lifetime_perpetual') !== (b.licensingModel === 'lifetime_perpetual')
        if (linkedSubs > 0 && switchingPerpetual) {
          return res.status(409).json({
            success: false,
            code: 'PLAN_HAS_ACTIVE_CONTRACTS',
            message: 'Cannot switch between recurring and lifetime license models while hospital contracts reference this plan.',
          })
        }
        plan.licensingModel = b.licensingModel
      }
    }
    if (b.isActive !== undefined) plan.isActive = Boolean(b.isActive)
    if (b.isTestPlan !== undefined) plan.isTestPlan = Boolean(b.isTestPlan)
    if (b.publicationStatus && ['draft', 'published', 'archived'].includes(b.publicationStatus)) {
      plan.publicationStatus = b.publicationStatus
      if (b.publicationStatus === 'published') {
        plan.isPublic = b.isPublic !== false
        plan.publishedAt = plan.publishedAt || new Date()
      } else {
        plan.isPublic = false
      }
    } else if (b.isPublic !== undefined) {
      plan.isPublic = Boolean(b.isPublic) && plan.publicationStatus === 'published'
    }
    if (b.displayOrder !== undefined) plan.displayOrder = Math.max(0, Number(b.displayOrder))
    if (b.isRecommended !== undefined) plan.isRecommended = Boolean(b.isRecommended)
    if (b.allowDirectPurchase !== undefined) plan.allowDirectPurchase = Boolean(b.allowDirectPurchase)
    if (b.allowContactSales !== undefined) plan.allowContactSales = Boolean(b.allowContactSales)
    if (b.monthlyPaise !== undefined) { plan.billingCycles.monthlyPaise = Math.max(0, Math.round(Number(b.monthlyPaise))); pricingChanged = true }
    if (b.quarterlyPaise !== undefined) { plan.billingCycles.quarterlyPaise = Math.max(0, Math.round(Number(b.quarterlyPaise))); pricingChanged = true }
    if (b.yearlyPaise !== undefined) { plan.billingCycles.yearlyPaise = Math.max(0, Math.round(Number(b.yearlyPaise))); pricingChanged = true }
    if (b.oneTimePaise !== undefined) { plan.oneTimePaise = Math.max(0, Math.round(Number(b.oneTimePaise))); pricingChanged = true }
    if (b.setupFeePaise !== undefined) { plan.setupFeePaise = Math.max(0, Math.round(Number(b.setupFeePaise))); pricingChanged = true }
    if (b.implementationFeePaise !== undefined) { plan.implementationFeePaise = Math.max(0, Math.round(Number(b.implementationFeePaise))); pricingChanged = true }
    if (b.annualAmcPaise !== undefined) plan.annualAmcPaise = Math.max(0, Math.round(Number(b.annualAmcPaise)))
    if (b.freeTrialEnabled === false || plan.licensingModel === 'lifetime_perpetual') {
      plan.trialDays = 0
    } else if (b.trialDays !== undefined) {
      plan.trialDays = Math.max(0, Math.min(365, Number(b.trialDays)))
    }
    if (b.graceDays !== undefined) plan.graceDays = Math.max(0, Math.min(90, Number(b.graceDays)))
    if (b.gstRatePercent !== undefined) { plan.gstRatePercent = Math.max(0, Math.min(28, Number(b.gstRatePercent))); pricingChanged = true }
    if (Array.isArray(b.supportedBillingCycles)) {
      plan.supportedBillingCycles = b.supportedBillingCycles.filter((c) => ['monthly', 'quarterly', 'yearly', 'one_time', 'fixed_term', 'custom'].includes(c))
    }
    if (b.maxDoctors !== undefined || b.limits?.maxDoctors !== undefined) {
      plan.limits.maxDoctors = Math.max(1, Math.round(Number(b.maxDoctors ?? b.limits.maxDoctors)))
    }
    if (b.maxUsers !== undefined || b.limits?.maxUsers !== undefined) {
      plan.limits.maxUsers = Math.max(1, Math.round(Number(b.maxUsers ?? b.limits.maxUsers)))
    }
    if (b.maxBeds !== undefined || b.limits?.maxBeds !== undefined) {
      plan.limits.maxBeds = Math.max(0, Math.round(Number(b.maxBeds ?? b.limits.maxBeds)))
    }
    if (b.maxStorageBytes !== undefined || b.limits?.maxStorageBytes !== undefined) {
      plan.limits.maxStorageBytes = Math.max(0, Math.round(Number(b.maxStorageBytes ?? b.limits.maxStorageBytes)))
    }
    if (Array.isArray(b.enabledModules)) plan.enabledModules = expandEffectiveModules(b.enabledModules.map(String))
    if (Array.isArray(b.publicFeatures)) plan.publicFeatures = b.publicFeatures.map(String)
    if (Array.isArray(b.includedServices)) plan.includedServices = b.includedServices.map(String)
    if (b.supportLevel !== undefined) plan.supportLevel = String(b.supportLevel).trim().slice(0, 80)
    if (b.updatePolicy !== undefined) plan.updatePolicy = String(b.updatePolicy).trim().slice(0, 300)
    if (pricingChanged) plan.planVersion = Number(plan.planVersion || 1) + 1
    await plan.save()
    await recordAudit(req, { action: 'saas.plan.update', resource: 'SubscriptionPlan', resourceId: String(plan._id) })
    return res.json({ success: true, data: { plan } })
  } catch (err) { return next(err) }
})

router.post('/subscriptions/assign', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    if (!mongoose.isValidObjectId(b.hospitalId) || !mongoose.isValidObjectId(b.planId)) {
      return res.status(400).json({ success: false, message: 'Valid hospitalId and planId are required' })
    }
    const [hospital, plan] = await Promise.all([
      Hospital.findById(b.hospitalId),
      SubscriptionPlan.findById(b.planId),
    ])
    if (!hospital || !plan) return res.status(404).json({ success: false, message: 'Hospital or plan not found' })

    const billingCycle = ['monthly', 'quarterly', 'yearly', 'one_time', 'fixed_term', 'custom'].includes(b.billingCycle) ? b.billingCycle : 'monthly'
    const licenseType = ['subscription', 'lifetime_perpetual', 'fixed_term', 'custom_enterprise'].includes(b.licenseType)
      ? b.licenseType
      : (billingCycle === 'one_time' ? 'lifetime_perpetual' : 'subscription')
    const isPerpetual = licenseType === 'lifetime_perpetual'
    const now = b.effectiveDate ? new Date(b.effectiveDate) : new Date()
    const trialDays = !isPerpetual && b.startWithTrial !== false ? Number(b.trialDays ?? plan.trialDays ?? 7) : 0
    const trialEndAt = trialDays > 0 ? new Date(now.getTime() + trialDays * 86400_000) : null
    const fixedExpiry = licenseType === 'fixed_term' && b.expiryDate ? new Date(b.expiryDate) : null
    const periodEnd = isPerpetual
      ? null
      : (fixedExpiry || trialEndAt || addBillingPeriod(now, billingCycle))
    const creds = resolveDigiskyCredentials()
    const snapshot = buildPlanSnapshot(plan)

    let sub = await HospitalSubscription.findOne({ hospital: hospital._id })
    if (!sub) {
      sub = await HospitalSubscription.create({
        subscriptionId: await nextIdentifier('SUB'),
        hospital: hospital._id,
        plan: plan._id,
        billingCycle,
        licenseType,
        isPerpetual,
        licenseEffectiveAt: now,
        licenseExpiresAt: fixedExpiry,
        planSnapshot: snapshot,
        status: trialDays > 0 ? 'trialing' : 'active',
        gatewayMode: creds.mode,
        trialStartAt: trialDays > 0 ? now : null,
        trialEndAt,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        nextRenewalAt: isPerpetual || fixedExpiry ? null : periodEnd,
        customPricing: {
          enabled: Boolean(b.customPricingEnabled),
          recurringPaise: Math.max(0, Math.round(Number(b.customRecurringPaise || 0))),
          setupFeePaise: Math.max(0, Math.round(Number(b.customSetupFeePaise || 0))),
          discountPercent: Math.max(0, Math.min(100, Number(b.discountPercent || 0))),
          discountPaise: Math.max(0, Math.round(Number(b.discountPaise || 0))),
          notes: String(b.notes || '').slice(0, 500),
        },
        contractDetails: b.contractDetails ? {
          ...b.contractDetails,
          approvedBy: req.user._id,
          approvedAt: now,
          activatedBy: req.user._id,
          activatedAt: now,
        } : undefined,
        updatedBy: req.user._id,
      })
    } else {
      sub.plan = plan._id
      sub.billingCycle = billingCycle
      sub.licenseType = licenseType
      sub.isPerpetual = isPerpetual
      sub.planSnapshot = snapshot
      if (isPerpetual) {
        sub.licenseExpiresAt = null
        sub.currentPeriodEnd = null
        sub.nextRenewalAt = null
      } else if (fixedExpiry) {
        sub.licenseExpiresAt = fixedExpiry
        sub.currentPeriodEnd = fixedExpiry
        sub.nextRenewalAt = null
      }
      if (b.status && ['trialing', 'active', 'past_due', 'grace_period', 'cancelled', 'expired'].includes(b.status)) {
        sub.status = b.status
      }
      if (b.customPricingEnabled !== undefined) {
        sub.customPricing = {
          enabled: Boolean(b.customPricingEnabled),
          recurringPaise: Math.max(0, Math.round(Number(b.customRecurringPaise ?? sub.customPricing?.recurringPaise ?? 0))),
          setupFeePaise: Math.max(0, Math.round(Number(b.customSetupFeePaise ?? sub.customPricing?.setupFeePaise ?? 0))),
          discountPercent: Math.max(0, Math.min(100, Number(b.discountPercent ?? sub.customPricing?.discountPercent ?? 0))),
          discountPaise: Math.max(0, Math.round(Number(b.discountPaise ?? sub.customPricing?.discountPaise ?? 0))),
          notes: String(b.notes ?? sub.customPricing?.notes ?? '').slice(0, 500),
        }
      }
      sub.updatedBy = req.user._id
      await sub.save()
    }

    let invoice = null
    if (b.generateInvoice !== false) {
      invoice = await createSaasInvoice({
        hospital,
        subscription: sub,
        plan,
        includeSetupFee: !sub.setupFeePaid && Boolean(b.includeSetupFee ?? (plan.setupFeePaise > 0)),
      })
    }

    await SaasLifecycleEvent.create({
      hospital: hospital._id,
      subscription: sub._id,
      eventType: 'saas.subscription.assigned',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: `Assigned plan ${plan.planCode} (${billingCycle}) to ${hospital.code}`,
      metadata: { planCode: plan.planCode, invoiceNumber: invoice?.invoiceNumber || null },
    })
    await recordAudit(req, { action: 'saas.subscription.assign', hospital: hospital._id, resource: 'HospitalSubscription', resourceId: String(sub._id), details: { planCode: plan.planCode, billingCycle } })
    return res.status(201).json({ success: true, data: { subscription: sub, invoice } })
  } catch (err) { return next(err) }
})

router.patch('/subscriptions/:id', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid subscription ID' })
    const sub = await HospitalSubscription.findById(req.params.id)
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' })
    const b = req.body || {}
    if (b.status && ['trialing', 'pending_authorization', 'active', 'past_due', 'grace_period', 'cancelled', 'expired'].includes(b.status)) {
      sub.status = b.status
    }
    if (b.graceEndsAt !== undefined) sub.graceEndsAt = b.graceEndsAt ? new Date(b.graceEndsAt) : null
    if (b.currentPeriodEnd !== undefined) {
      sub.currentPeriodEnd = b.currentPeriodEnd ? new Date(b.currentPeriodEnd) : null
      sub.nextRenewalAt = sub.currentPeriodEnd
    }
    if (b.discountPercent !== undefined || b.discountPaise !== undefined || b.customPricingEnabled !== undefined) {
      sub.customPricing = {
        ...sub.customPricing,
        enabled: b.customPricingEnabled !== undefined ? Boolean(b.customPricingEnabled) : Boolean(sub.customPricing?.enabled),
        discountPercent: b.discountPercent !== undefined ? Math.max(0, Math.min(100, Number(b.discountPercent))) : Number(sub.customPricing?.discountPercent || 0),
        discountPaise: b.discountPaise !== undefined ? Math.max(0, Math.round(Number(b.discountPaise))) : Number(sub.customPricing?.discountPaise || 0),
      }
    }
    let entitlementCorrected = false
    if (b.enabledModulesOverride !== undefined || b.limitsOverride !== undefined) {
      const reason = String(b.entitlementReason || b.reason || '').trim()
      if (reason.length < 5) {
        return res.status(400).json({ success: false, message: 'An audit reason (min 5 characters) is required to update entitlement overrides.' })
      }
      if (b.enabledModulesOverride !== undefined) {
        sub.enabledModulesOverride = Array.isArray(b.enabledModulesOverride)
          ? expandEffectiveModules(b.enabledModulesOverride.map(String))
          : []
      }
      if (b.limitsOverride && typeof b.limitsOverride === 'object') {
        sub.limitsOverride = {
          ...(sub.limitsOverride?.toObject ? sub.limitsOverride.toObject() : (sub.limitsOverride || {})),
          ...(b.limitsOverride.maxUsers !== undefined ? { maxUsers: Math.max(1, Number(b.limitsOverride.maxUsers)) } : {}),
          ...(b.limitsOverride.maxDoctors !== undefined ? { maxDoctors: Math.max(1, Number(b.limitsOverride.maxDoctors)) } : {}),
          ...(b.limitsOverride.maxBeds !== undefined ? { maxBeds: Math.max(0, Number(b.limitsOverride.maxBeds)) } : {}),
          ...(b.limitsOverride.maxStorageBytes !== undefined ? { maxStorageBytes: Math.max(0, Number(b.limitsOverride.maxStorageBytes)) } : {}),
        }
      }
      const effectiveAfter = sub.enabledModulesOverride?.length
        ? sub.enabledModulesOverride
        : expandEffectiveModules(sub.planSnapshot?.enabledModules || [])
      if (effectiveAfter.length > 0) {
        await Hospital.updateOne(
          { _id: sub.hospital },
          { $set: { 'settings.modules': buildFullModuleMap(effectiveAfter) } },
        )
      }
      entitlementCorrected = true
    }
    sub.updatedBy = req.user._id
    await sub.save()
    await SaasLifecycleEvent.create({
      hospital: sub.hospital,
      subscription: sub._id,
      eventType: entitlementCorrected ? 'saas.subscription.entitlement_corrected' : 'saas.subscription.updated',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: entitlementCorrected
        ? `Corrected entitlements for ${sub.subscriptionId} (${String(b.entitlementReason || b.reason || '').trim()})`
        : `Updated subscription ${sub.subscriptionId} (status=${sub.status})`,
    })
    if (entitlementCorrected) {
      await recordAudit(req, {
        action: 'saas.subscription.entitlement_corrected',
        hospital: sub.hospital,
        resource: 'HospitalSubscription',
        resourceId: sub._id,
        metadata: {
          reason: String(b.entitlementReason || b.reason || '').trim(),
          enabledModulesOverride: sub.enabledModulesOverride,
          limitsOverride: sub.limitsOverride,
        },
      })
    }
    return res.json({ success: true, data: { subscription: sub } })
  } catch (err) { return next(err) }
})

router.get('/invoices/:id.pdf', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid invoice ID' })
    const inv = await SaasInvoice.findById(req.params.id).lean()
    if (!inv) return res.status(404).json({ success: false, message: 'SaaS invoice not found' })
    const pdf = createSaasInvoicePdf(inv)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${inv.invoiceNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (err) { return next(err) }
})

router.post('/refunds', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    if (!mongoose.isValidObjectId(b.saasPaymentId)) return res.status(400).json({ success: false, message: 'Valid saasPaymentId required' })
    const sp = await SaasPayment.findById(b.saasPaymentId)
    if (!sp || !['captured', 'partially_refunded'].includes(sp.status)) {
      return res.status(404).json({ success: false, message: 'Captured SaaS payment not found' })
    }
    const amountPaise = Math.round(Number(b.amountPaise || 0))
    if (amountPaise <= 0 || amountPaise > sp.amountPaise - Number(sp.refundedPaise || 0)) {
      return res.status(400).json({ success: false, message: 'Refund exceeds remaining SaaS payment balance' })
    }
    const refund = await SaasRefund.create({
      saasRefundId: await nextIdentifier('SRFD'),
      hospital: sp.hospital,
      saasPayment: sp._id,
      amountPaise,
      reason: String(b.reason || 'DIGISKY SaaS refund').slice(0, 500),
      status: 'requested',
      requestedBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { refund } })
  } catch (err) { return next(err) }
})

router.post('/refunds/:id/approve', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid refund ID' })
    const refund = await SaasRefund.findById(req.params.id)
    if (!refund || !['requested', 'failed'].includes(refund.status)) {
      return res.status(409).json({ success: false, message: 'SaaS refund is not awaiting approval' })
    }
    const sp = await SaasPayment.findById(refund.saasPayment)
    if (!sp) return res.status(404).json({ success: false, message: 'SaaS payment not found' })

    if (sp.gatewayMode === 'offline') {
      refund.approvedBy = req.user._id
      refund.status = 'processed'
      refund.processedAt = new Date()
      refund.gatewayRefundId = refund.gatewayRefundId || `off_rfd_${refund.saasRefundId}`
      await applySaasRefundReconciliation(sp, refund.amountPaise)
      await refund.save()
      const inv = sp.saasInvoice ? await SaasInvoice.findById(sp.saasInvoice).lean() : null
      void notifySaasRefundCompleted({ saasRefund: refund, saasPayment: sp, saasInvoice: inv })
      return res.json({ success: true, data: { refund } })
    }

    if (!sp.gatewayPaymentId) return res.status(400).json({ success: false, message: 'Gateway payment reference missing' })

    const creds = resolveDigiskyCredentials(sp.gatewayMode)
    if (!creds.configured) return res.status(503).json({ success: false, message: creds.reason })

    const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(sp.gatewayPaymentId)}/refund`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: refund.amountPaise, receipt: refund.saasRefundId, notes: { saasRefundId: refund.saasRefundId, billingScope: 'digisky_saas' } }),
      signal: AbortSignal.timeout(12_000),
    })
    const gw = await resp.json().catch(() => ({}))
    if (!resp.ok || !gw?.id) {
      refund.status = 'failed'
      await refund.save()
      return res.status(502).json({ success: false, message: gw?.error?.description || 'Gateway rejected DIGISKY SaaS refund' })
    }
    refund.gatewayRefundId = gw.id
    refund.approvedBy = req.user._id
    refund.status = gw.status === 'processed' ? 'processed' : 'processing'
    if (refund.status === 'processed') {
      refund.processedAt = new Date()
      await applySaasRefundReconciliation(sp, refund.amountPaise)
    }
    await refund.save()
    if (refund.status === 'processed') {
      const inv = sp.saasInvoice ? await SaasInvoice.findById(sp.saasInvoice).lean() : null
      void notifySaasRefundCompleted({ saasRefund: refund, saasPayment: sp, saasInvoice: inv })
    }
    return res.json({ success: true, data: { refund } })
  } catch (err) { return next(err) }
})

// ── Super Admin: Manual Hospital + Admin + License Onboarding ────────────────
router.post('/manual-hospital', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    const { hospitalName, hospitalCode, hospitalEmail, hospitalPhone, hospitalAddress, adminName, adminEmail, adminPhone, adminPassword, planId, billingCycle = 'monthly', licenseType = 'subscription', discountPercent = 0, effectiveDate, expiryDate, notes = '' } = b
    if (!hospitalName || !hospitalEmail || !adminName || !adminEmail || !adminPassword || String(adminPassword).length < 8) {
      return res.status(400).json({ success: false, message: 'Hospital details, admin details, and password (min 8 chars) are required' })
    }
    const [dupHosp, dupUser] = await Promise.all([
      Hospital.findOne({ email: String(hospitalEmail).trim().toLowerCase() }).lean(),
      User.findOne({ email: String(adminEmail).trim().toLowerCase() }).lean(),
    ])
    if (dupHosp || dupUser) {
      return res.status(409).json({ success: false, message: 'Hospital or administrator email already exists' })
    }
    const plan = planId ? await SubscriptionPlan.findById(planId) : null
    if (planId && !plan) return res.status(404).json({ success: false, message: 'Selected plan not found' })

    const code = hospitalCode ? String(hospitalCode).trim().toUpperCase() : await generateUniqueHospitalCode(hospitalName)
    const hospital = await Hospital.create({
      name: String(hospitalName).trim(),
      code,
      email: String(hospitalEmail).trim().toLowerCase(),
      phone: String(hospitalPhone || '').trim(),
      address: String(hospitalAddress || '').trim(),
      isActive: true,
      settings: { modules: buildModuleMap(plan?.enabledModules || ['patients', 'appointments', 'doctors', 'staff']) },
    })

    const adminUser = await User.create({
      name: String(adminName).trim(),
      email: String(adminEmail).trim().toLowerCase(),
      phone: String(adminPhone || '').trim(),
      password: String(adminPassword),
      role: 'hospital_admin',
      hospital: hospital._id,
      isActive: true,
    })

    let subscription = null
    if (plan) {
      const isPerpetual = licenseType === 'lifetime_perpetual' || billingCycle === 'one_time'
      const now = effectiveDate ? new Date(effectiveDate) : new Date()
      const fixedExp = licenseType === 'fixed_term' && expiryDate ? new Date(expiryDate) : null
      const periodEnd = isPerpetual ? null : (fixedExp || new Date(now.getTime() + (billingCycle === 'yearly' ? 365 : 30) * 86400_000))
      subscription = await HospitalSubscription.create({
        subscriptionId: await nextIdentifier('SUB'),
        hospital: hospital._id,
        plan: plan._id,
        billingCycle,
        licenseType,
        isPerpetual,
        licenseEffectiveAt: now,
        licenseExpiresAt: fixedExp,
        planSnapshot: buildPlanSnapshot(plan),
        status: 'active',
        gatewayMode: resolveDigiskyCredentials().mode,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        nextRenewalAt: isPerpetual || fixedExp ? null : periodEnd,
        customPricing: { enabled: Number(discountPercent) > 0, discountPercent: Math.max(0, Math.min(100, Number(discountPercent || 0))), notes: String(notes).slice(0, 500) },
        contractDetails: { approvedBy: req.user._id, approvedAt: now, activatedBy: req.user._id, activatedAt: now, specialTerms: String(notes).slice(0, 1000) },
        updatedBy: req.user._id,
      })
    }

    await recordAudit(req, { action: 'saas.manual_hospital.onboard', hospital: hospital._id, resource: 'Hospital', resourceId: String(hospital._id), details: { code, adminEmail: adminUser.email, licenseType } })
    return res.status(201).json({ success: true, data: { hospital, adminUser: { _id: adminUser._id, name: adminUser.name, email: adminUser.email }, subscription } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate hospital code or email' })
    return next(err)
  }
})

// ── Super Admin: Enterprise Inquiries, Quotations, Agreements, AMC & Onboarding ─
router.patch('/inquiries/:id', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid inquiry ID' })
    const status = req.body?.status
    if (!['new', 'contacted', 'quoted', 'converted', 'closed'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid inquiry status' })
    const inquiry = await EnterpriseInquiry.findByIdAndUpdate(req.params.id, { $set: { status } }, { returnDocument: 'after' })
    if (!inquiry) return res.status(404).json({ success: false, message: 'Inquiry not found' })
    return res.json({ success: true, data: { inquiry } })
  } catch (err) { return next(err) }
})

router.post('/inquiries/:id/retry-email', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid inquiry ID' })
    const existing = await EnterpriseInquiry.findById(req.params.id)
    if (!existing) return res.status(404).json({ success: false, message: 'Inquiry not found' })
    const updated = await retryFailedSalesEnquiryEmails(existing)
    await recordAudit(req, {
      action: 'saas.inquiry.retry_email',
      resource: 'EnterpriseInquiry',
      resourceId: String(existing._id),
      details: {
        inquiryNumber: existing.inquiryNumber,
        salesStatus: updated?.emailDelivery?.salesStatus,
        ackStatus: updated?.emailDelivery?.ackStatus,
      },
    })
    return res.json({ success: true, data: { inquiry: updated } })
  } catch (err) { return next(err) }
})

router.post('/quotations/preview', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const breakdown = calculateQuotationBreakdown(req.body || {})
    return res.json({ success: true, data: { breakdown } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.post('/quotations', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    const hospital = b.hospitalId && mongoose.isValidObjectId(b.hospitalId) ? await Hospital.findById(b.hospitalId).lean() : null
    const nameCheck = validateHospitalName(b.hospitalName || hospital?.name || '')
    if (!nameCheck.valid) return res.status(400).json({ success: false, message: nameCheck.message })

    const calc = calculateQuotationBreakdown(b)
    const now = new Date()
    const fy = (now.getMonth() + 1) >= 4 ? `${now.getFullYear()}-${now.getFullYear() + 1}` : `${now.getFullYear() - 1}-${now.getFullYear()}`
    const qSeq = await nextCounter(`digisky-quo-${fy}`)
    const quotationNumber = `QUO/${fy}/${String(qSeq).padStart(5, '0')}`

    const quotation = await SaasQuotation.create({
      quotationNumber,
      inquiry: b.inquiryId && mongoose.isValidObjectId(b.inquiryId) ? b.inquiryId : null,
      hospital: hospital?._id || null,
      customerSnapshot: {
        hospitalName: nameCheck.value,
        contactName: String(b.contactName || '').trim(),
        email: String(b.email || hospital?.email || '').trim().toLowerCase(),
        phone: String(b.phone || hospital?.phone || '').trim(),
        address: String(b.address || hospital?.address || '').trim(),
        gstin: String(b.gstin || '').trim().toUpperCase(),
      },
      licensingModel: ['monthly_subscription', 'yearly_subscription', 'lifetime_perpetual', 'fixed_term', 'custom_enterprise'].includes(b.licensingModel) ? b.licensingModel : 'lifetime_perpetual',
      termMonths: b.termMonths ? Number(b.termMonths) : null,
      selectedModules: expandEffectiveModules(
        Array.isArray(b.selectedModules) && b.selectedModules.length
          ? b.selectedModules.map(String)
          : ((b.licensingModel || 'lifetime_perpetual') === 'lifetime_perpetual'
              ? ALL_HMS_MODULES
              : ['dashboard', 'patients', 'appointments', 'doctors', 'staff', 'tests', 'admissions', 'discharges', 'nursing', 'pharmacy', 'accounts'])
      ),
      limits: {
        maxUsers: Math.max(1, Number(b.maxUsers ?? 50)),
        maxDoctors: Math.max(1, Number(b.maxDoctors ?? 20)),
        maxBeds: Math.max(0, Number(b.maxBeds ?? 100)),
        maxStorageBytes: Math.max(0, Number(b.maxStorageBytes ?? 10 * 1024 * 1024 * 1024)),
      },
      softwareAmountPaise: calc.softwareAmountPaise,
      setupFeePaise: calc.setupFeePaise,
      implementationFeePaise: calc.implementationFeePaise,
      additionalCharges: calc.additionalCharges,
      subtotalPaise: calc.subtotalPaise,
      discountType: calc.discountType,
      discountValue: calc.discountValue,
      discountPaise: calc.discountPaise,
      taxablePaise: calc.taxablePaise,
      taxEnabled: calc.taxEnabled,
      gstRatePercent: calc.gstRatePercent,
      totalTaxPaise: calc.totalTaxPaise,
      totalPaise: calc.totalPaise,
      advanceRequiredPaise: calc.advanceRequiredPaise,
      remainingPayablePaise: calc.remainingPayablePaise,
      installmentPlan: calc.installmentPlan,
      licenseConfig: {
        startDate: b.licenseStartDate ? new Date(b.licenseStartDate) : now,
        expiryDate: b.licenseExpiryDate ? new Date(b.licenseExpiryDate) : null,
        additionalModules: Array.isArray(b.additionalModules) ? b.additionalModules.map(String) : [],
        usageRights: String(b.usageRights || 'Non-exclusive, non-transferable hospital operational usage license.').slice(0, 400),
      },
      serviceConfig: {
        hostingResponsibility: ['digisky_managed', 'hospital_self_hosted', 'hybrid'].includes(b.hostingResponsibility) ? b.hostingResponsibility : 'digisky_managed',
        supportDurationMonths: Math.max(0, Number(b.supportDurationMonths ?? 12)),
        amcApplicable: Boolean(b.amcApplicable),
        amcAmountPaise: Math.max(0, Math.round(Number(b.amcAmountPaise || 0))),
        updateEligibility: String(b.updateEligibility || 'Security and minor updates during active support/AMC.').slice(0, 300),
        implementationScope: String(b.implementationScope || 'Initial tenant setup, master configuration, and admin training.').slice(0, 600),
      },
      hostingTerms: b.hostingTerms,
      supportTerms: b.supportTerms,
      amcTerms: b.amcTerms,
      specialConditions: b.specialConditions,
      validUntil: b.validUntil ? new Date(b.validUntil) : new Date(Date.now() + 30 * 86400_000),
      status: b.sendImmediately ? 'sent' : 'draft',
      ...(b.sendImmediately ? { sentAt: now, sentBy: req.user._id } : {}),
      createdBy: req.user._id,
    })

    if (quotation.inquiry) {
      await EnterpriseInquiry.updateOne({ _id: quotation.inquiry }, { $set: { status: 'quoted', linkedQuotation: quotation._id } })
    }
    return res.status(201).json({ success: true, data: { quotation } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.patch('/quotations/:id', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid quotation ID' })
    const quotation = await SaasQuotation.findById(req.params.id)
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' })
    if (quotation.status !== 'draft') {
      return res.status(409).json({ success: false, message: 'Only draft quotations can be edited. Duplicate/revise to create a new revision.' })
    }
    const b = req.body || {}
    if (b.hospitalName !== undefined) {
      const nameCheck = validateHospitalName(b.hospitalName)
      if (!nameCheck.valid) return res.status(400).json({ success: false, message: nameCheck.message })
      quotation.customerSnapshot.hospitalName = nameCheck.value
    }
    if (b.contactName !== undefined) quotation.customerSnapshot.contactName = String(b.contactName).trim()
    if (b.email !== undefined) quotation.customerSnapshot.email = String(b.email).trim().toLowerCase()
    if (b.phone !== undefined) quotation.customerSnapshot.phone = String(b.phone).trim()
    if (b.address !== undefined) quotation.customerSnapshot.address = String(b.address).trim()
    if (b.gstin !== undefined) quotation.customerSnapshot.gstin = String(b.gstin).trim().toUpperCase()
    if (b.licensingModel) quotation.licensingModel = b.licensingModel
    if (Array.isArray(b.selectedModules)) quotation.selectedModules = expandEffectiveModules(b.selectedModules.map(String))
    if (b.maxDoctors !== undefined || b.maxUsers !== undefined || b.maxBeds !== undefined || b.maxStorageBytes !== undefined) {
      quotation.limits = {
        maxDoctors: Math.max(1, Number(b.maxDoctors ?? quotation.limits?.maxDoctors ?? 20)),
        maxUsers: Math.max(1, Number(b.maxUsers ?? quotation.limits?.maxUsers ?? 50)),
        maxBeds: Math.max(0, Number(b.maxBeds ?? quotation.limits?.maxBeds ?? 100)),
        maxStorageBytes: Math.max(0, Number(b.maxStorageBytes ?? quotation.limits?.maxStorageBytes ?? 10 * 1024 * 1024 * 1024)),
      }
    }
    if (b.licenseStartDate !== undefined || b.licenseExpiryDate !== undefined) {
      quotation.licenseConfig = {
        ...quotation.licenseConfig,
        ...(b.licenseStartDate !== undefined ? { startDate: b.licenseStartDate ? new Date(b.licenseStartDate) : null } : {}),
        ...(b.licenseExpiryDate !== undefined ? { expiryDate: b.licenseExpiryDate ? new Date(b.licenseExpiryDate) : null } : {}),
      }
    }
    if (b.hostingResponsibility !== undefined || b.amcApplicable !== undefined || b.amcAmountPaise !== undefined || b.updateEligibility !== undefined) {
      quotation.serviceConfig = {
        ...quotation.serviceConfig,
        ...(b.hostingResponsibility !== undefined ? { hostingResponsibility: b.hostingResponsibility } : {}),
        ...(b.amcApplicable !== undefined ? { amcApplicable: Boolean(b.amcApplicable) } : {}),
        ...(b.amcAmountPaise !== undefined ? { amcAmountPaise: Math.max(0, Math.round(Number(b.amcAmountPaise))) } : {}),
        ...(b.updateEligibility !== undefined ? { updateEligibility: String(b.updateEligibility).slice(0, 300) } : {}),
      }
    }
    if (b.hostingTerms !== undefined) quotation.hostingTerms = b.hostingTerms
    if (b.supportTerms !== undefined) quotation.supportTerms = b.supportTerms
    if (b.amcTerms !== undefined) quotation.amcTerms = b.amcTerms
    if (b.specialConditions !== undefined) quotation.specialConditions = b.specialConditions
    const calc = calculateQuotationBreakdown({
      softwareAmountPaise: b.softwareAmountPaise ?? quotation.softwareAmountPaise,
      setupFeePaise: b.setupFeePaise ?? quotation.setupFeePaise,
      implementationFeePaise: b.implementationFeePaise ?? quotation.implementationFeePaise,
      additionalCharges: b.additionalCharges ?? quotation.additionalCharges,
      discountType: b.discountType ?? quotation.discountType,
      discountValue: b.discountValue ?? quotation.discountValue,
      discountPaise: b.discountPaise ?? quotation.discountPaise,
      taxEnabled: b.taxEnabled ?? quotation.taxEnabled,
      gstRatePercent: b.gstRatePercent ?? quotation.gstRatePercent,
      advanceRequiredPaise: b.advanceRequiredPaise ?? quotation.advanceRequiredPaise,
      installmentPlan: b.installmentPlan ?? quotation.installmentPlan,
    })
    Object.assign(quotation, {
      softwareAmountPaise: calc.softwareAmountPaise,
      setupFeePaise: calc.setupFeePaise,
      implementationFeePaise: calc.implementationFeePaise,
      additionalCharges: calc.additionalCharges,
      subtotalPaise: calc.subtotalPaise,
      discountType: calc.discountType,
      discountValue: calc.discountValue,
      discountPaise: calc.discountPaise,
      taxablePaise: calc.taxablePaise,
      taxEnabled: calc.taxEnabled,
      gstRatePercent: calc.gstRatePercent,
      totalTaxPaise: calc.totalTaxPaise,
      totalPaise: calc.totalPaise,
      advanceRequiredPaise: calc.advanceRequiredPaise,
      remainingPayablePaise: calc.remainingPayablePaise,
      installmentPlan: calc.installmentPlan,
    })
    if (b.validUntil) quotation.validUntil = new Date(b.validUntil)
    await quotation.save()
    return res.json({ success: true, data: { quotation } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.post('/quotations/:id/send', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid quotation ID' })
    const quotation = await SaasQuotation.findById(req.params.id)
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' })
    if (!['draft', 'sent'].includes(quotation.status)) {
      return res.status(409).json({ success: false, message: `Cannot mark ${quotation.status} quotation as sent` })
    }
    quotation.status = 'sent'
    quotation.sentAt = quotation.sentAt || new Date()
    quotation.sentBy = req.user._id
    await quotation.save()
    return res.json({ success: true, data: { quotation } })
  } catch (err) { return next(err) }
})

router.post('/quotations/:id/duplicate', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid quotation ID' })
    const src = await SaasQuotation.findById(req.params.id).lean()
    if (!src) return res.status(404).json({ success: false, message: 'Quotation not found' })
    const now = new Date()
    const fy = (now.getMonth() + 1) >= 4 ? `${now.getFullYear()}-${now.getFullYear() + 1}` : `${now.getFullYear() - 1}-${now.getFullYear()}`
    const qSeq = await nextCounter(`digisky-quo-${fy}`)
    const quotationNumber = `QUO/${fy}/${String(qSeq).padStart(5, '0')}`
    const copy = await SaasQuotation.create({
      ...src,
      _id: undefined,
      createdAt: undefined,
      updatedAt: undefined,
      quotationNumber,
      status: 'draft',
      revisedFrom: src._id,
      revisionNumber: Number(src.revisionNumber || 1) + 1,
      sentAt: null,
      sentBy: null,
      acceptedAt: null,
      acceptedByNote: '',
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: '',
      createdBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { quotation: copy } })
  } catch (err) { return next(err) }
})

router.post('/quotations/:id/cancel', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid quotation ID' })
    const quotation = await SaasQuotation.findById(req.params.id)
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' })
    if (quotation.status === 'converted') {
      return res.status(409).json({ success: false, message: 'Converted quotations cannot be cancelled' })
    }
    const reason = String(req.body?.reason || '').trim()
    if (!reason) return res.status(400).json({ success: false, message: 'Cancellation reason is required' })
    quotation.status = 'cancelled'
    quotation.cancelledAt = new Date()
    quotation.cancelledBy = req.user._id
    quotation.cancellationReason = reason.slice(0, 400)
    await quotation.save()
    await recordAudit(req, { action: 'saas.quotation.cancel', resource: 'SaasQuotation', resourceId: String(quotation._id), details: { quotationNumber: quotation.quotationNumber, reason } })
    return res.json({ success: true, data: { quotation } })
  } catch (err) { return next(err) }
})

router.post('/quotations/:id/accept', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid quotation ID' })
    const quotation = await SaasQuotation.findById(req.params.id)
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' })
    if (quotation.status !== 'sent') {
      return res.status(409).json({ success: false, message: `Only sent quotations can be accepted (current status: ${quotation.status}).` })
    }
    quotation.status = 'accepted'
    quotation.acceptedAt = new Date()
    quotation.acceptedByNote = String(req.body?.note || 'Customer acceptance recorded by Super Admin').slice(0, 300)
    await quotation.save()
    return res.json({ success: true, data: { quotation } })
  } catch (err) { return next(err) }
})

router.post('/quotations/:id/convert', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid quotation ID' })
    const quotation = await SaasQuotation.findById(req.params.id)
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' })
    if (quotation.status !== 'accepted') {
      return res.status(409).json({ success: false, message: `Only accepted quotations can be converted (current status: ${quotation.status}).` })
    }
    const existingAgreement = await SaasAgreement.findOne({ quotation: quotation._id }).lean()
    if (existingAgreement) {
      return res.status(409).json({ success: false, message: `Quotation already converted to agreement ${existingAgreement.agreementNumber}.` })
    }

    const b = req.body || {}
    const mode = b.mode === 'link_existing' ? 'link_existing' : (b.mode === 'create_new' ? 'create_new' : (quotation.hospital ? 'link_existing' : 'create_new'))

    let hospital = null
    let adminUser = null
    let createdNewHospital = false

    if (mode === 'link_existing') {
      const targetHospitalId = b.hospitalId || quotation.hospital
      if (!mongoose.isValidObjectId(targetHospitalId)) {
        return res.status(400).json({ success: false, message: 'Valid hospitalId is required to link an existing hospital.' })
      }
      hospital = await Hospital.findById(targetHospitalId)
      if (!hospital) return res.status(404).json({ success: false, message: 'Selected hospital not found' })
    } else {
      const hNameCheck = validateHospitalName(b.hospitalName || quotation.customerSnapshot?.hospitalName || '')
      if (!hNameCheck.valid) return res.status(400).json({ success: false, message: hNameCheck.message })

      const hEmail = String(b.hospitalEmail || quotation.customerSnapshot?.email || '').trim().toLowerCase()
      const hPhone = String(b.hospitalPhone || quotation.customerSnapshot?.phone || '').trim()
      const hAddress = String(b.hospitalAddress || quotation.customerSnapshot?.address || '').trim()
      const admName = String(b.adminName || quotation.customerSnapshot?.contactName || '').trim()
      const admEmail = String(b.adminEmail || '').trim().toLowerCase()
      const admPhone = String(b.adminPhone || hPhone).trim()
      const admPassword = String(b.adminPassword || '')

      if (!hEmail || !admName || !admEmail || admPassword.length < 8) {
        return res.status(400).json({ success: false, message: 'Hospital email, administrator name, administrator email, and password (min 8 chars) are required.' })
      }

      const [dupHosp, dupUser] = await Promise.all([
        Hospital.findOne({ email: hEmail }).lean(),
        User.findOne({ email: admEmail }).lean(),
      ])
      if (dupHosp || dupUser) {
        return res.status(409).json({ success: false, message: 'A hospital or administrator account with this email already exists. Link the existing hospital instead.' })
      }

      const code = await generateUniqueHospitalCode(hNameCheck.value)
      // Restricted pending-activation state until contractual payment/approval conditions are met
      hospital = await Hospital.create({
        name: hNameCheck.value,
        code,
        email: hEmail,
        phone: hPhone,
        address: hAddress,
        isActive: false,
        settings: {
          modules: buildModuleMap(quotation.selectedModules || []),
          branding: { displayName: hNameCheck.value },
        },
      })
      createdNewHospital = true

      try {
        adminUser = await User.create({
          name: admName,
          email: admEmail,
          phone: admPhone,
          password: admPassword,
          role: 'hospital_admin',
          hospital: hospital._id,
          isActive: true,
        })
      } catch (userErr) {
        await Hospital.deleteOne({ _id: hospital._id }).catch(() => {})
        throw userErr
      }
    }

    const now = new Date()
    const fy = (now.getMonth() + 1) >= 4 ? `${now.getFullYear()}-${now.getFullYear() + 1}` : `${now.getFullYear() - 1}-${now.getFullYear()}`
    const aSeq = await nextCounter(`digisky-agr-${fy}`)
    const agreementNumber = `AGR/${fy}/${String(aSeq).padStart(5, '0')}`
    const isPerpetual = quotation.licensingModel === 'lifetime_perpetual'
    const totalContractPaise = Number(quotation.totalPaise || 0)
    const advanceRequiredPaise = Math.min(totalContractPaise, Number(quotation.advanceRequiredPaise || 0))
    const rawInstallments = quotation.installmentPlan?.length
      ? quotation.installmentPlan
      : [{ label: 'Full / Initial Settlement', amountPaise: Math.max(1, totalContractPaise) }]

    let agreement
    try {
      agreement = await SaasAgreement.create({
        agreementNumber,
        hospital: hospital._id,
        quotation: quotation._id,
        licensingModel: quotation.licensingModel,
        isPerpetual,
        effectiveDate: quotation.licenseConfig?.startDate || now,
        expiryDate: isPerpetual ? null : (quotation.licenseConfig?.expiryDate || null),
        totalContractPaise,
        softwareAmountPaise: quotation.softwareAmountPaise,
        setupFeePaise: quotation.setupFeePaise,
        implementationFeePaise: quotation.implementationFeePaise,
        additionalCharges: quotation.additionalCharges || [],
        discountPaise: quotation.discountPaise,
        gstRatePercent: quotation.gstRatePercent,
        totalTaxPaise: quotation.totalTaxPaise,
        selectedModules: quotation.selectedModules || [],
        limits: quotation.limits,
        implementationScope: quotation.serviceConfig?.implementationScope || '',
        updateEligibility: quotation.serviceConfig?.updateEligibility || '',
        advanceRequiredPaise,
        amountPaidPaise: 0,
        balancePaise: totalContractPaise,
        allowActivationBeforeFullPayment: Boolean(b.allowActivationBeforeFullPayment),
        installments: rawInstallments.map((inst, idx) => ({
          installmentNumber: idx + 1,
          label: String(inst.label || `Installment ${idx + 1}`).trim(),
          dueDate: inst.dueDate ? new Date(inst.dueDate) : null,
          amountPaise: Math.max(1, Math.round(Number(inst.amountPaise || 0))),
          paidPaise: 0,
          status: 'pending',
        })),
        hostingResponsibility: quotation.serviceConfig?.hostingResponsibility || 'digisky_managed',
        supportTerms: quotation.supportTerms || '',
        amcTerms: quotation.amcTerms || '',
        sourceCodeTransferred: false,
        specialTerms: quotation.specialConditions || '',
        status: b.approveNow !== false ? 'approved' : 'pending_approval',
        createdBy: req.user._id,
        ...(b.approveNow !== false ? { approvedBy: req.user._id, approvedAt: now } : {}),
      })
    } catch (agrErr) {
      if (createdNewHospital) {
        if (adminUser) await User.deleteOne({ _id: adminUser._id }).catch(() => {})
        await Hospital.deleteOne({ _id: hospital._id }).catch(() => {})
      }
      throw agrErr
    }

    quotation.hospital = hospital._id
    quotation.status = 'converted'
    await quotation.save()
    if (quotation.inquiry) {
      await EnterpriseInquiry.updateOne({ _id: quotation.inquiry }, { $set: { status: 'converted' } })
    }

    await recordAudit(req, {
      action: 'saas.quotation.convert',
      hospital: hospital._id,
      resource: 'SaasAgreement',
      resourceId: String(agreement._id),
      details: { quotationNumber: quotation.quotationNumber, agreementNumber, mode, createdNewHospital },
    })

    return res.status(201).json({
      success: true,
      data: {
        agreement,
        quotation,
        hospital: { _id: hospital._id, name: hospital.name, code: hospital.code, isActive: hospital.isActive },
        adminUser: adminUser ? { _id: adminUser._id, name: adminUser.name, email: adminUser.email } : null,
      },
    })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate hospital, administrator, or agreement record' })
    return next(err)
  }
})

router.patch('/agreements/:id/activation-policy', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid agreement ID' })
    const agr = await SaasAgreement.findById(req.params.id)
    if (!agr) return res.status(404).json({ success: false, message: 'Agreement not found' })

    const allow = Boolean(req.body?.allowActivationBeforeFullPayment)
    const justification = String(req.body?.justification || '').trim()
    if (justification.length < 5) {
      return res.status(400).json({ success: false, message: 'Contractual justification (min 5 characters) is required to amend activation policy.' })
    }

    agr.allowActivationBeforeFullPayment = allow
    agr.activationPolicyHistory.push({
      allowActivationBeforeFullPayment: allow,
      justification: justification.slice(0, 500),
      amendedBy: req.user._id,
      amendedAt: new Date(),
    })
    await agr.save()

    await SaasLifecycleEvent.create({
      hospital: agr.hospital,
      eventType: 'saas.agreement.activation_policy_amended',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: `Amended activation policy for ${agr.agreementNumber}: allowActivationBeforeFullPayment=${allow}`,
      metadata: { justification },
    })
    await recordAudit(req, {
      action: 'saas.agreement.activation_policy_amended',
      hospital: agr.hospital,
      resource: 'SaasAgreement',
      resourceId: String(agr._id),
      details: { agreementNumber: agr.agreementNumber, allowActivationBeforeFullPayment: allow, justification },
    })

    return res.json({ success: true, data: { agreement: agr } })
  } catch (err) { return next(err) }
})

router.post('/agreements/:id/activate-license', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid agreement ID' })
    const agr = await SaasAgreement.findById(req.params.id)
    if (!agr) return res.status(404).json({ success: false, message: 'Agreement not found' })
    const hospital = await Hospital.findById(agr.hospital)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })

    if (agr.subscription && hospital.isActive) {
      return res.status(409).json({ success: false, message: 'License is already activated for this agreement.' })
    }

    const verifiedPayments = await SaasPayment.find({
      agreement: agr._id,
      status: { $in: ['captured', 'partially_refunded'] },
    }).lean()
    const verifiedPaidPaise = verifiedPayments.reduce((sum, p) => sum + Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0)), 0)

    const fullPaid = agr.balancePaise === 0 && verifiedPaidPaise >= agr.totalContractPaise
    const advancePaid = agr.allowActivationBeforeFullPayment && verifiedPaidPaise >= Number(agr.advanceRequiredPaise || 0) && (Number(agr.advanceRequiredPaise || 0) > 0 || verifiedPaidPaise > 0 || agr.totalContractPaise === 0)

    if (!fullPaid && !advancePaid) {
      const reason = !agr.allowActivationBeforeFullPayment && agr.balancePaise > 0
        ? 'Full payment is required by the current agreement policy. Amend the activation policy if advance-based activation is contractually approved.'
        : 'Verified advance or full payment requirement is not yet satisfied for license activation.'
      return res.status(409).json({ success: false, message: reason })
    }

    const now = new Date()
    const isPerpetual = Boolean(agr.isPerpetual || agr.licensingModel === 'lifetime_perpetual')
    const effectiveAgrModules = expandEffectiveModules(
      Array.isArray(agr.selectedModules) && agr.selectedModules.length
        ? agr.selectedModules
        : (isPerpetual ? ALL_HMS_MODULES : [])
    )
    const snapshot = {
      planCode: agr.agreementNumber,
      name: `${String(agr.licensingModel || '').replace(/_/g, ' ').toUpperCase()} Agreement`,
      licensingModel: agr.licensingModel,
      limits: agr.limits || { maxUsers: 50, maxDoctors: 20, maxBeds: 100, maxStorageBytes: 10 * 1024 * 1024 * 1024 },
      enabledModules: effectiveAgrModules,
    }

    let sub = await HospitalSubscription.findOne({ hospital: hospital._id })
    if (!sub) {
      sub = await HospitalSubscription.create({
        subscriptionId: await nextIdentifier('SUB'),
        hospital: hospital._id,
        billingCycle: isPerpetual ? 'one_time' : (agr.licensingModel === 'fixed_term' ? 'fixed_term' : 'custom'),
        licenseType: isPerpetual ? 'lifetime_perpetual' : (agr.licensingModel === 'fixed_term' ? 'fixed_term' : 'custom_enterprise'),
        isPerpetual,
        licenseEffectiveAt: agr.effectiveDate || now,
        licenseExpiresAt: isPerpetual ? null : (agr.expiryDate || null),
        planSnapshot: snapshot,
        status: 'active',
        gatewayMode: 'offline',
        currentPeriodStart: agr.effectiveDate || now,
        currentPeriodEnd: isPerpetual ? null : (agr.expiryDate || null),
        nextRenewalAt: null,
        contractDetails: {
          agreementNumber: agr.agreementNumber,
          oneTimePurchasePaise: agr.softwareAmountPaise || agr.totalContractPaise,
          implementationFeePaise: agr.implementationFeePaise || 0,
          hostingResponsibility: agr.hostingResponsibility,
          updateEligibility: agr.updateEligibility || '',
          sourceCodeTransferred: Boolean(agr.sourceCodeTransferred),
          specialTerms: agr.specialTerms || '',
          approvedBy: agr.approvedBy || req.user._id,
          approvedAt: agr.approvedAt || now,
          activatedBy: req.user._id,
          activatedAt: now,
        },
        updatedBy: req.user._id,
      })
    } else {
      sub.licenseType = isPerpetual ? 'lifetime_perpetual' : (agr.licensingModel === 'fixed_term' ? 'fixed_term' : 'custom_enterprise')
      sub.isPerpetual = isPerpetual
      sub.planSnapshot = snapshot
      sub.status = 'active'
      sub.licenseEffectiveAt = agr.effectiveDate || now
      sub.licenseExpiresAt = isPerpetual ? null : (agr.expiryDate || null)
      sub.currentPeriodEnd = isPerpetual ? null : (agr.expiryDate || null)
      sub.nextRenewalAt = null
      sub.updatedBy = req.user._id
      await sub.save()
    }

    hospital.isActive = true
    hospital.settings = { ...(hospital.settings || {}), modules: buildFullModuleMap(effectiveAgrModules) }
    await hospital.save()

    agr.subscription = sub._id
    agr.status = agr.balancePaise === 0 ? 'completed' : 'active'
    if (req.body?.authorizeActivation) agr.allowActivationBeforeFullPayment = true
    await agr.save()

    await SaasLifecycleEvent.create({
      hospital: hospital._id,
      subscription: sub._id,
      eventType: 'saas.agreement.license_activated',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: `Activated ${agr.licensingModel} license for ${hospital.code} under ${agr.agreementNumber}`,
    })
    await recordAudit(req, { action: 'saas.agreement.activate_license', hospital: hospital._id, resource: 'SaasAgreement', resourceId: String(agr._id) })

    return res.json({ success: true, data: { agreement: agr, subscription: sub, hospital: { _id: hospital._id, code: hospital.code, isActive: hospital.isActive } } })
  } catch (err) { return next(err) }
})

router.get('/quotations/:id.pdf', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid quotation ID' })
    const quotation = await SaasQuotation.findById(req.params.id).lean()
    if (!quotation) return res.status(404).json({ success: false, message: 'Quotation not found' })
    const pdf = await createQuotationPdf(quotation)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')
    res.setHeader('Content-Disposition', `attachment; filename="${quotation.quotationNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (err) { return next(err) }
})

router.post('/agreements', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    if (!mongoose.isValidObjectId(b.hospitalId)) return res.status(400).json({ success: false, message: 'Valid hospitalId is required' })
    const hospital = await Hospital.findById(b.hospitalId)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })

    const quotation = b.quotationId && mongoose.isValidObjectId(b.quotationId) ? await SaasQuotation.findById(b.quotationId) : null
    if (b.quotationId && !quotation) return res.status(404).json({ success: false, message: 'Quotation not found' })
    if (quotation && quotation.status !== 'accepted') {
      return res.status(409).json({ success: false, message: `Only accepted quotations can be converted to an agreement (current status: ${quotation.status}).` })
    }
    const licensingModel = b.licensingModel || quotation?.licensingModel || 'lifetime_perpetual'
    const isPerpetual = licensingModel === 'lifetime_perpetual'
    const totalContractPaise = Math.max(0, Math.round(Number(b.totalContractPaise ?? quotation?.totalPaise ?? 0)))
    const advanceRequiredPaise = Math.max(0, Math.min(totalContractPaise, Math.round(Number(b.advanceRequiredPaise ?? quotation?.advanceRequiredPaise ?? 0))))

    const rawInstallments = Array.isArray(b.installments) && b.installments.length
      ? b.installments
      : (quotation?.installmentPlan?.length ? quotation.installmentPlan : [{ label: 'Full / Initial Settlement', amountPaise: Math.max(1, totalContractPaise) }])

    const installments = rawInstallments.map((inst, idx) => ({
      installmentNumber: idx + 1,
      label: String(inst.label || `Installment ${idx + 1}`).trim(),
      dueDate: inst.dueDate ? new Date(inst.dueDate) : null,
      amountPaise: Math.max(1, Math.round(Number(inst.amountPaise || 0))),
      paidPaise: 0,
      status: 'pending',
    }))

    const now = new Date()
    const fy = (now.getMonth() + 1) >= 4 ? `${now.getFullYear()}-${now.getFullYear() + 1}` : `${now.getFullYear() - 1}-${now.getFullYear()}`
    const aSeq = await nextCounter(`digisky-agr-${fy}`)
    const agreementNumber = `AGR/${fy}/${String(aSeq).padStart(5, '0')}`

    const agreement = await SaasAgreement.create({
      agreementNumber,
      hospital: hospital._id,
      quotation: quotation?._id || null,
      licensingModel,
      isPerpetual,
      effectiveDate: b.effectiveDate ? new Date(b.effectiveDate) : (quotation?.licenseConfig?.startDate || now),
      expiryDate: isPerpetual ? null : (b.expiryDate ? new Date(b.expiryDate) : (quotation?.licenseConfig?.expiryDate || null)),
      totalContractPaise,
      softwareAmountPaise: Number(b.softwareAmountPaise ?? quotation?.softwareAmountPaise ?? 0),
      setupFeePaise: Number(b.setupFeePaise ?? quotation?.setupFeePaise ?? 0),
      implementationFeePaise: Number(b.implementationFeePaise ?? quotation?.implementationFeePaise ?? 0),
      additionalCharges: b.additionalCharges ?? quotation?.additionalCharges ?? [],
      discountPaise: Number(b.discountPaise ?? quotation?.discountPaise ?? 0),
      gstRatePercent: Number(b.gstRatePercent ?? quotation?.gstRatePercent ?? 18),
      totalTaxPaise: Number(b.totalTaxPaise ?? quotation?.totalTaxPaise ?? 0),
      selectedModules: expandEffectiveModules(
        Array.isArray(b.selectedModules) && b.selectedModules.length
          ? b.selectedModules
          : (Array.isArray(quotation?.selectedModules) && quotation.selectedModules.length
              ? quotation.selectedModules
              : (isPerpetual ? ALL_HMS_MODULES : []))
      ),
      limits: b.limits ?? quotation?.limits ?? undefined,
      implementationScope: String(b.implementationScope || quotation?.serviceConfig?.implementationScope || ''),
      updateEligibility: String(b.updateEligibility || quotation?.serviceConfig?.updateEligibility || ''),
      advanceRequiredPaise,
      amountPaidPaise: 0,
      balancePaise: totalContractPaise,
      allowActivationBeforeFullPayment: Boolean(b.allowActivationBeforeFullPayment),
      installments,
      hostingResponsibility: ['digisky_managed', 'hospital_self_hosted', 'hybrid'].includes(b.hostingResponsibility) ? b.hostingResponsibility : 'digisky_managed',
      supportTerms: String(b.supportTerms || quotation?.supportTerms || ''),
      amcTerms: String(b.amcTerms || quotation?.amcTerms || ''),
      sourceCodeTransferred: false,
      specialTerms: String(b.specialTerms || quotation?.specialConditions || ''),
      status: b.approveNow ? 'approved' : 'pending_approval',
      createdBy: req.user._id,
      ...(b.approveNow ? { approvedBy: req.user._id, approvedAt: now } : {}),
    })

    if (quotation) {
      quotation.status = 'converted'
      await quotation.save()
      if (quotation.inquiry) await EnterpriseInquiry.updateOne({ _id: quotation.inquiry }, { $set: { status: 'converted' } })
    }
    return res.status(201).json({ success: true, data: { agreement } })
  } catch (err) { return next(err) }
})

router.post('/agreements/:id/approve', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid agreement ID' })
    const agreement = await SaasAgreement.findById(req.params.id)
    if (!agreement) return res.status(404).json({ success: false, message: 'Agreement not found' })
    agreement.status = 'approved'
    agreement.approvedBy = req.user._id
    agreement.approvedAt = new Date()
    if (req.body?.allowActivationBeforeFullPayment !== undefined) {
      agreement.allowActivationBeforeFullPayment = Boolean(req.body.allowActivationBeforeFullPayment)
    }
    await agreement.save()
    return res.json({ success: true, data: { agreement } })
  } catch (err) { return next(err) }
})

router.post('/agreements/:id/record-payment', requireRoles('super_admin'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid agreement ID' })
    const b = req.body || {}
    const amountPaise = Math.round(Number(b.amountPaise || 0))
    const paymentMethod = String(b.paymentMethod || 'neft').toLowerCase()
    const referenceNumber = String(b.referenceNumber || '').trim()
    if (amountPaise <= 0) return res.status(400).json({ success: false, message: 'Positive amountPaise is required' })
    if (!['cash', 'bank_transfer', 'neft', 'rtgs', 'imps', 'upi', 'cheque'].includes(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid offline payment method' })
    }
    if (!referenceNumber) return res.status(400).json({ success: false, message: 'Payment referenceNumber is required for offline payments' })

    let resultPayment = null
    let resultAgreement = null
    await session.withTransaction(async () => {
      const agr = await SaasAgreement.findById(req.params.id).session(session)
      if (!agr) throw Object.assign(new Error('Agreement not found'), { status: 404 })
      if (amountPaise > agr.balancePaise) {
        throw Object.assign(new Error(`Payment exceeds remaining agreement balance (${agr.balancePaise} paise)`), { status: 400 })
      }

      const verifyNow = b.verifyImmediately === true
      const payment = await SaasPayment.create([{
        saasPaymentId: await nextIdentifier('SPAY'),
        hospital: agr.hospital,
        agreement: agr._id,
        installmentIndex: b.installmentNumber ? Number(b.installmentNumber) : null,
        paymentKind: b.installmentNumber ? 'installment_payment' : (agr.amountPaidPaise === 0 && amountPaise < agr.totalContractPaise ? 'advance_payment' : 'one_time_license'),
        revenueCategory: agr.isPerpetual || agr.licensingModel === 'lifetime_perpetual' ? 'one_time_license' : 'recurring_subscription',
        amountPaise,
        currency: 'INR',
        status: verifyNow ? 'captured' : 'pending',
        gatewayMode: 'offline',
        paymentMethod,
        description: `Agreement ${agr.agreementNumber} (${paymentMethod.toUpperCase()})`,
        capturedAt: verifyNow ? new Date() : null,
        offlineDetails: {
          referenceNumber,
          paymentDate: b.paymentDate ? new Date(b.paymentDate) : new Date(),
          evidenceNote: String(b.evidenceNote || '').slice(0, 500),
          recordedBy: req.user._id,
          verifiedBy: verifyNow ? req.user._id : null,
          verifiedAt: verifyNow ? new Date() : null,
          verificationStatus: verifyNow ? 'verified' : 'pending',
        },
        timeline: [{ status: verifyNow ? 'captured' : 'pending', source: 'super_admin_offline', note: referenceNumber }],
      }], { session })

      resultPayment = payment[0]
      if (verifyNow) {
        await reconcileAgreementPayments(agr, session)
      }
      resultAgreement = agr
    })

    if (resultPayment?.status === 'captured') {
      void notifySaasPaymentCaptured({ saasPayment: resultPayment, agreement: resultAgreement })
    }
    return res.status(201).json({ success: true, data: { payment: resultPayment, agreement: resultAgreement } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate offline payment referenceNumber' })
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

router.post('/agreements/:id/payments/:paymentId/verify', requireRoles('super_admin'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const action = req.body?.action === 'reject' ? 'reject' : 'verify'
    let updatedPayment = null
    let updatedAgreement = null
    await session.withTransaction(async () => {
      const [agr, sp] = await Promise.all([
        SaasAgreement.findById(req.params.id).session(session),
        SaasPayment.findOne({ _id: req.params.paymentId, agreement: req.params.id }).session(session),
      ])
      if (!agr || !sp) throw Object.assign(new Error('Agreement or payment not found'), { status: 404 })
      if (sp.offlineDetails?.verificationStatus !== 'pending') {
        throw Object.assign(new Error('Payment is not pending verification'), { status: 409 })
      }
      if (action === 'reject') {
        sp.status = 'failed'
        sp.offlineDetails.verificationStatus = 'rejected'
        sp.offlineDetails.rejectionReason = String(req.body?.reason || 'Rejected by verifier').slice(0, 300)
        sp.offlineDetails.verifiedBy = req.user._id
        sp.offlineDetails.verifiedAt = new Date()
        await sp.save({ session })
      } else {
        if (sp.amountPaise > agr.balancePaise) {
          throw Object.assign(new Error('Payment exceeds remaining agreement balance'), { status: 400 })
        }
        sp.status = 'captured'
        sp.capturedAt = new Date()
        sp.offlineDetails.verificationStatus = 'verified'
        sp.offlineDetails.verifiedBy = req.user._id
        sp.offlineDetails.verifiedAt = new Date()
        await sp.save({ session })

        await reconcileAgreementPayments(agr, session)
      }
      updatedPayment = sp
      updatedAgreement = agr
    })
    if (updatedPayment?.status === 'captured') {
      void notifySaasPaymentCaptured({ saasPayment: updatedPayment, agreement: updatedAgreement })
    }
    return res.json({ success: true, data: { payment: updatedPayment, agreement: updatedAgreement } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

router.post('/service-agreements', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    if (!mongoose.isValidObjectId(b.hospitalId)) return res.status(400).json({ success: false, message: 'Valid hospitalId is required' })
    const serviceType = b.serviceType || 'amc'
    const renewalFrequency = ['monthly', 'quarterly', 'yearly', 'one_time'].includes(b.renewalFrequency) ? b.renewalFrequency : 'yearly'
    const startDate = b.startDate ? new Date(b.startDate) : new Date()
    const endDate = b.endDate ? new Date(b.endDate) : computeServicePeriodEnd(startDate, renewalFrequency)
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      return res.status(400).json({ success: false, message: 'Valid startDate and endDate (endDate >= startDate) are required' })
    }
    const amountPaise = Math.max(0, Math.round(Number(b.amountPaise || 0)))
    const gstRatePercent = Math.max(0, Math.min(28, Number(b.gstRatePercent ?? 18)))
    const gstAmountPaise = Math.round(amountPaise * (gstRatePercent / 100))
    const totalAmountPaise = amountPaise + gstAmountPaise
    // Never initialize a non-zero AMC/hosting agreement as paid without verified payment
    const paymentStatus = totalAmountPaise === 0 ? 'paid' : 'pending'
    const periodKey = buildServicePeriodKey(serviceType, startDate, endDate, amountPaise)

    // Prevent duplicate or overlapping non-cancelled service agreements (adjacent endDate == startDate is allowed)
    const overlap = await SaasServiceAgreement.findOne({
      hospital: b.hospitalId,
      serviceType,
      status: { $ne: 'cancelled' },
      startDate: { $lt: endDate },
      endDate: { $gt: startDate },
    }).lean()
    if (overlap) {
      return res.status(409).json({
        success: false,
        message: `Overlapping or duplicate service agreement already exists (${overlap.serviceAgreementNumber}) for this hospital and service type.`,
      })
    }

    const sa = await SaasServiceAgreement.create({
      serviceAgreementNumber: await nextIdentifier(getServiceIdPrefix(serviceType)),
      hospital: b.hospitalId,
      parentAgreement: b.parentAgreementId && mongoose.isValidObjectId(b.parentAgreementId) ? b.parentAgreementId : null,
      serviceType,
      title: String(b.title || '').trim() || getServiceDefaultTitle(serviceType),
      startDate,
      endDate,
      nextRenewalDate: renewalFrequency === 'one_time' ? null : (b.nextRenewalDate ? new Date(b.nextRenewalDate) : endDate),
      renewalFrequency,
      amountPaise,
      gstRatePercent,
      gstAmountPaise,
      totalAmountPaise,
      amountPaidPaise: 0,
      balancePaise: totalAmountPaise,
      renewalTerms: String(b.renewalTerms || '').trim().slice(0, 400),
      paymentStatus,
      status: ['active', 'expiring_soon', 'expired', 'cancelled'].includes(b.status) ? b.status : 'active',
      includedServices: Array.isArray(b.includedServices) ? b.includedServices.map(String) : [],
      contractReference: String(b.contractReference || '').trim(),
      periodKey,
      createdBy: req.user._id,
    })

    await SaasLifecycleEvent.create({
      hospital: b.hospitalId,
      eventType: 'saas.service_agreement.created',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: `Created ${sa.serviceAgreementNumber} (${serviceType}, INR ${(totalAmountPaise / 100).toFixed(2)})`,
    })
    await recordAudit(req, { action: 'saas.service_agreement.create', hospital: b.hospitalId, resource: 'SaasServiceAgreement', resourceId: String(sa._id) })

    const populated = await SaasServiceAgreement.findById(sa._id).populate('hospital', 'name code').lean()
    return res.status(201).json({ success: true, data: { serviceAgreement: populated } })
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ success: false, message: 'Duplicate service agreement already exists for this hospital, service type, and period.' })
    }
    return next(err)
  }
})

router.patch('/service-agreements/:id', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const existing = await SaasServiceAgreement.findById(req.params.id)
    if (!existing) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    if (existing.status === 'cancelled') return res.status(409).json({ success: false, message: 'Cancelled service agreement cannot be modified' })

    const b = req.body || {}
    if (['active', 'expiring_soon', 'expired'].includes(b.status)) existing.status = b.status
    if (['pending', 'overdue'].includes(b.paymentStatus)) {
      existing.paymentStatus = b.paymentStatus
    } else if (b.paymentStatus === 'paid') {
      const totalPaise = Number(existing.totalAmountPaise || existing.amountPaise || 0)
      const currentPaid = Number(existing.amountPaidPaise || 0)
      if (totalPaise > 0 && currentPaid < totalPaise) {
        return res.status(409).json({ success: false, message: 'Cannot mark unpaid service agreement as paid without verified payment.' })
      }
      existing.paymentStatus = 'paid'
    }
    if (b.title) existing.title = String(b.title).trim().slice(0, 140)
    if (['monthly', 'quarterly', 'yearly', 'one_time'].includes(b.renewalFrequency)) {
      existing.renewalFrequency = b.renewalFrequency
    }
    const nextStart = b.startDate ? new Date(b.startDate) : new Date(existing.startDate)
    const nextEnd = b.endDate ? new Date(b.endDate) : new Date(existing.endDate)
    if (Number.isNaN(nextStart.getTime()) || Number.isNaN(nextEnd.getTime()) || nextEnd < nextStart) {
      return res.status(400).json({ success: false, message: 'Valid startDate and endDate (endDate >= startDate) are required' })
    }
    if (b.startDate || b.endDate) {
      const overlap = await SaasServiceAgreement.findOne({
        _id: { $ne: existing._id },
        hospital: existing.hospital,
        serviceType: existing.serviceType,
        status: { $ne: 'cancelled' },
        startDate: { $lt: nextEnd },
        endDate: { $gt: nextStart },
      }).lean()
      if (overlap) {
        return res.status(409).json({
          success: false,
          message: `Edited dates overlap with existing service agreement (${overlap.serviceAgreementNumber}).`,
        })
      }
      existing.startDate = nextStart
      existing.endDate = nextEnd
    }

    // Keep nextRenewalDate synchronized when dates or frequency change unless explicitly overridden
    if (existing.renewalFrequency === 'one_time') {
      existing.nextRenewalDate = null
    } else if (b.nextRenewalDate !== undefined) {
      existing.nextRenewalDate = b.nextRenewalDate ? new Date(b.nextRenewalDate) : existing.endDate
    } else if (b.endDate || b.renewalFrequency) {
      existing.nextRenewalDate = existing.endDate
    }

    if (b.renewalTerms !== undefined) existing.renewalTerms = String(b.renewalTerms).trim().slice(0, 400)
    if (b.contractReference !== undefined) existing.contractReference = String(b.contractReference).trim().slice(0, 100)
    if (Array.isArray(b.includedServices)) existing.includedServices = b.includedServices.map(String)

    if ((b.amountPaise !== undefined || b.gstRatePercent !== undefined) && Number(existing.amountPaidPaise || 0) === 0 && !existing.invoiceId) {
      const amt = b.amountPaise !== undefined ? Math.max(0, Math.round(Number(b.amountPaise))) : existing.amountPaise
      const gst = b.gstRatePercent !== undefined ? Math.max(0, Math.min(28, Number(b.gstRatePercent))) : existing.gstRatePercent
      existing.amountPaise = amt
      existing.gstRatePercent = gst
      existing.gstAmountPaise = Math.round(amt * (gst / 100))
      existing.totalAmountPaise = amt + existing.gstAmountPaise
      existing.balancePaise = existing.paymentStatus === 'paid' ? 0 : existing.totalAmountPaise
    }

    existing.periodKey = buildServicePeriodKey(existing.serviceType, existing.startDate, existing.endDate, existing.amountPaise)
    await existing.save()
    const populated = await SaasServiceAgreement.findById(existing._id).populate('hospital', 'name code').lean()
    return res.json({ success: true, data: { serviceAgreement: populated } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate service agreement period conflict' })
    return next(err)
  }
})

router.get('/service-agreements/:id.pdf', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const sa = await SaasServiceAgreement.findById(req.params.id).lean()
    if (!sa) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    const hospital = await Hospital.findById(sa.hospital).select('name code').lean()
    const pdf = createSaasServiceAgreementPdf(sa, hospital)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${sa.serviceAgreementNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (err) { return next(err) }
})

router.post('/service-agreements/:id/generate-invoice', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const sa = await SaasServiceAgreement.findById(req.params.id)
    if (!sa) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    if (sa.status === 'cancelled') return res.status(409).json({ success: false, message: 'Cannot invoice a cancelled service agreement' })

    if (sa.invoiceId) {
      const existingInv = await SaasInvoice.findById(sa.invoiceId).lean()
      if (existingInv && existingInv.status !== 'void') {
        return res.json({ success: true, reused: true, data: { invoice: existingInv } })
      }
    }

    const [hospital, sub] = await Promise.all([
      Hospital.findById(sa.hospital).lean(),
      HospitalSubscription.findOne({ hospital: sa.hospital }).lean(),
    ])
    const now = new Date()
    const fy = (now.getMonth() + 1) >= 4 ? `${now.getFullYear()}-${now.getFullYear() + 1}` : `${now.getFullYear() - 1}-${now.getFullYear()}`
    const seq = await nextCounter(`digisky-inv-${fy}`)
    const invoiceNumber = `DIGI/${fy}/${String(seq).padStart(5, '0')}`
    const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
    const paidPaise = Math.min(totalPaise, Number(sa.amountPaidPaise || 0))
    const balancePaise = Math.max(0, totalPaise - paidPaise)

    const inv = await SaasInvoice.create({
      invoiceNumber,
      hospital: sa.hospital,
      subscription: sub?._id || null,
      serviceAgreement: sa._id,
      revenueCategory: 'amc_service',
      financialYear: fy,
      periodStart: sa.startDate,
      periodEnd: sa.endDate,
      lineItems: [{
        description: `${sa.title} (${sa.serviceAgreementNumber})`,
        hsnSac: '998314',
        quantity: 1,
        unitPaise: sa.amountPaise,
        amountPaise: sa.amountPaise,
      }],
      subtotalPaise: sa.amountPaise,
      discountPaise: 0,
      taxablePaise: sa.amountPaise,
      gstRatePercent: sa.gstRatePercent || 0,
      totalTaxPaise: sa.gstAmountPaise || 0,
      totalPaise,
      amountPaidPaise: paidPaise,
      balancePaise,
      status: balancePaise === 0 ? 'paid' : (paidPaise > 0 ? 'partially_paid' : 'issued'),
      paidAt: balancePaise === 0 ? now : null,
      dueDate: sa.endDate,
      sellerSnapshot: getSellerIdentity(),
      buyerSnapshot: {
        hospitalName: hospital?.name || '',
        hospitalCode: hospital?.code || '',
        address: hospital?.address || '',
        email: hospital?.email || '',
        phone: hospital?.phone || '',
      },
    })
    sa.invoiceId = inv._id
    await sa.save()
    return res.status(201).json({ success: true, data: { invoice: inv } })
  } catch (err) { return next(err) }
})

router.post('/service-agreements/:id/record-payment', requireRoles('super_admin'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const b = req.body || {}
    const amountPaise = Math.round(Number(b.amountPaise || 0))
    const paymentMethod = String(b.paymentMethod || 'neft').toLowerCase()
    const referenceNumber = String(b.referenceNumber || '').trim()
    if (amountPaise <= 0) return res.status(400).json({ success: false, message: 'Positive amountPaise is required' })
    if (!['cash', 'bank_transfer', 'neft', 'rtgs', 'imps', 'upi', 'cheque'].includes(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid offline payment method' })
    }
    if (!referenceNumber) return res.status(400).json({ success: false, message: 'Payment referenceNumber is required' })

    let resultPayment = null
    let resultSa = null
    await session.withTransaction(async () => {
      const sa = await SaasServiceAgreement.findById(req.params.id).session(session)
      if (!sa) throw Object.assign(new Error('Service agreement not found'), { status: 404 })
      if (sa.status === 'cancelled') throw Object.assign(new Error('Cannot record payment for a cancelled service agreement'), { status: 409 })
      const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
      const currentBal = sa.balancePaise !== null && sa.balancePaise !== undefined
        ? Number(sa.balancePaise)
        : (sa.paymentStatus === 'paid' ? 0 : Math.max(0, totalPaise - Number(sa.amountPaidPaise || 0)))
      if (amountPaise > currentBal) {
        throw Object.assign(new Error(`Payment exceeds remaining service balance (${currentBal} paise)`), { status: 400 })
      }
      const verifyNow = b.verifyImmediately === true
      const sub = await HospitalSubscription.findOne({ hospital: sa.hospital }).session(session)
      const created = await SaasPayment.create([{
        saasPaymentId: await nextIdentifier('SPAY'),
        hospital: sa.hospital,
        subscription: sub?._id || null,
        serviceAgreement: sa._id,
        saasInvoice: sa.invoiceId || null,
        paymentKind: 'amc_service',
        revenueCategory: 'amc_service',
        amountPaise,
        currency: 'INR',
        status: verifyNow ? 'captured' : 'pending',
        gatewayMode: 'offline',
        paymentMethod,
        description: `${sa.serviceAgreementNumber} (${paymentMethod.toUpperCase()})`,
        capturedAt: verifyNow ? new Date() : null,
        offlineDetails: {
          referenceNumber,
          paymentDate: b.paymentDate ? new Date(b.paymentDate) : new Date(),
          evidenceNote: String(b.evidenceNote || '').slice(0, 500),
          recordedBy: req.user._id,
          verifiedBy: verifyNow ? req.user._id : null,
          verifiedAt: verifyNow ? new Date() : null,
          verificationStatus: verifyNow ? 'verified' : 'pending',
        },
        timeline: [{ status: verifyNow ? 'captured' : 'pending', source: 'super_admin_service_offline', note: referenceNumber }],
      }], { session })
      resultPayment = created[0]
      if (verifyNow) {
        await reconcileServiceAgreementPayments(sa, session)
      }
      resultSa = sa
    })
    if (resultPayment?.status === 'captured') {
      const inv = resultPayment.saasInvoice ? await SaasInvoice.findById(resultPayment.saasInvoice).lean() : null
      void notifySaasPaymentCaptured({ saasPayment: resultPayment, saasInvoice: inv, serviceAgreement: resultSa })
    }
    return res.status(201).json({ success: true, data: { payment: resultPayment, serviceAgreement: resultSa } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate offline payment referenceNumber' })
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

router.post('/service-agreements/:id/payments/:paymentId/verify', requireRoles('super_admin'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const action = req.body?.action === 'reject' ? 'reject' : 'verify'
    let updatedPayment = null
    let updatedSa = null
    await session.withTransaction(async () => {
      const sa = await SaasServiceAgreement.findById(req.params.id).session(session)
      const sp = await SaasPayment.findOne({ _id: req.params.paymentId, serviceAgreement: req.params.id }).session(session)
      if (!sa || !sp) throw Object.assign(new Error('Service agreement or payment not found'), { status: 404 })
      if (sp.offlineDetails?.verificationStatus !== 'pending') {
        throw Object.assign(new Error('Payment is not pending verification'), { status: 409 })
      }
      if (action === 'reject') {
        sp.status = 'failed'
        sp.offlineDetails.verificationStatus = 'rejected'
        sp.offlineDetails.rejectionReason = String(req.body?.reason || 'Rejected by verifier').slice(0, 300)
        sp.offlineDetails.verifiedBy = req.user._id
        sp.offlineDetails.verifiedAt = new Date()
        await sp.save({ session })
      } else {
        const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
        const currentBal = sa.balancePaise !== null && sa.balancePaise !== undefined
          ? Number(sa.balancePaise)
          : (sa.paymentStatus === 'paid' ? 0 : Math.max(0, totalPaise - Number(sa.amountPaidPaise || 0)))
        if (sp.amountPaise > currentBal) {
          throw Object.assign(new Error('Payment exceeds remaining service agreement balance'), { status: 400 })
        }
        sp.status = 'captured'
        sp.capturedAt = new Date()
        sp.offlineDetails.verificationStatus = 'verified'
        sp.offlineDetails.verifiedBy = req.user._id
        sp.offlineDetails.verifiedAt = new Date()
        await sp.save({ session })
        await reconcileServiceAgreementPayments(sa, session)
      }
      updatedPayment = sp
      updatedSa = sa
    })
    if (updatedPayment?.status === 'captured') {
      const inv = updatedPayment.saasInvoice ? await SaasInvoice.findById(updatedPayment.saasInvoice).lean() : null
      void notifySaasPaymentCaptured({ saasPayment: updatedPayment, saasInvoice: inv, serviceAgreement: updatedSa })
    }
    return res.json({ success: true, data: { payment: updatedPayment, serviceAgreement: updatedSa } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

router.post('/service-agreements/:id/renew', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const oldSa = await SaasServiceAgreement.findById(req.params.id)
    if (!oldSa) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    if (oldSa.status === 'cancelled') return res.status(409).json({ success: false, message: 'Cancelled service agreement cannot be renewed' })

    const b = req.body || {}
    const startDate = b.startDate ? new Date(b.startDate) : new Date(oldSa.endDate)
    const endDate = b.endDate ? new Date(b.endDate) : computeServicePeriodEnd(startDate, oldSa.renewalFrequency)

    const existingRenewal = await SaasServiceAgreement.findOne({ renewedFrom: oldSa._id, status: { $ne: 'cancelled' } }).lean()
    if (existingRenewal) {
      return res.status(409).json({ success: false, message: `A renewal (${existingRenewal.serviceAgreementNumber}) already exists for this agreement.` })
    }

    const amountPaise = b.amountPaise !== undefined ? Math.max(0, Math.round(Number(b.amountPaise))) : oldSa.amountPaise
    const gstRatePercent = b.gstRatePercent !== undefined ? Math.max(0, Math.min(28, Number(b.gstRatePercent))) : oldSa.gstRatePercent
    const gstAmountPaise = Math.round(amountPaise * (gstRatePercent / 100))
    const totalAmountPaise = amountPaise + gstAmountPaise

    const renewed = await SaasServiceAgreement.create({
      serviceAgreementNumber: await nextIdentifier(getServiceIdPrefix(oldSa.serviceType)),
      hospital: oldSa.hospital,
      parentAgreement: oldSa.parentAgreement || null,
      renewedFrom: oldSa._id,
      serviceType: oldSa.serviceType,
      title: String(b.title || `${oldSa.title} (Renewal)`).trim().slice(0, 140),
      startDate,
      endDate,
      nextRenewalDate: oldSa.renewalFrequency === 'one_time' ? null : endDate,
      renewalFrequency: oldSa.renewalFrequency,
      amountPaise,
      gstRatePercent,
      gstAmountPaise,
      totalAmountPaise,
      amountPaidPaise: 0,
      balancePaise: totalAmountPaise,
      renewalTerms: oldSa.renewalTerms || '',
      paymentStatus: 'pending',
      status: 'active',
      includedServices: oldSa.includedServices || [],
      contractReference: oldSa.contractReference || '',
      periodKey: `${oldSa.serviceType}:${startDate.toISOString().slice(0, 10)}:${endDate.toISOString().slice(0, 10)}:${amountPaise}`,
      createdBy: req.user._id,
    })

    await SaasLifecycleEvent.create({
      hospital: oldSa.hospital,
      eventType: 'saas.service_agreement.renewed',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: `Renewed ${oldSa.serviceAgreementNumber} as ${renewed.serviceAgreementNumber}`,
    })
    const populated = await SaasServiceAgreement.findById(renewed._id).populate('hospital', 'name code').lean()
    return res.status(201).json({ success: true, data: { serviceAgreement: populated } })
  } catch (err) { return next(err) }
})

router.post('/service-agreements/:id/cancel', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const reason = String(req.body?.reason || '').trim()
    if (reason.length < 5) return res.status(400).json({ success: false, message: 'Cancellation reason (min 5 characters) is required' })
    const sa = await SaasServiceAgreement.findById(req.params.id)
    if (!sa) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    if (sa.status === 'cancelled') return res.status(409).json({ success: false, message: 'Service agreement is already cancelled' })

    sa.status = 'cancelled'
    sa.cancelledAt = new Date()
    sa.cancelledBy = req.user._id
    sa.cancellationReason = reason.slice(0, 400)
    await sa.save()

    await SaasLifecycleEvent.create({
      hospital: sa.hospital,
      eventType: 'saas.service_agreement.cancelled',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: `Cancelled ${sa.serviceAgreementNumber}: ${sa.cancellationReason}`,
    })
    await recordAudit(req, { action: 'saas.service_agreement.cancel', hospital: sa.hospital, resource: 'SaasServiceAgreement', resourceId: String(sa._id) })
    const populated = await SaasServiceAgreement.findById(sa._id).populate('hospital', 'name code').lean()
    return res.json({ success: true, data: { serviceAgreement: populated } })
  } catch (err) { return next(err) }
})

router.post('/onboarding-sessions/:sessionId/retry-provisioning', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const sess = await SaasOnboardingSession.findOne({ sessionId: req.params.sessionId })
    if (!sess) return res.status(404).json({ success: false, message: 'Onboarding session not found' })
    const paymentDoc = sess.provisionedPayment ? await SaasPayment.findById(sess.provisionedPayment) : await SaasPayment.findOne({ onboardingSession: sess._id, status: 'captured' })
    const result = await provisionHospitalFromOnboarding(sess.sessionId, { paymentDoc, source: 'super_admin_retry' })
    return res.json({ success: true, data: result })
  } catch (err) { return next(err) }
})

router.post('/onboarding-sessions/:sessionId/cancel', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const sess = await SaasOnboardingSession.findOneAndUpdate(
      { sessionId: req.params.sessionId, status: { $ne: 'active' } },
      { $set: { status: 'cancelled' } },
      { returnDocument: 'after' }
    )
    if (!sess) return res.status(404).json({ success: false, message: 'Active onboarding session cannot be cancelled or not found' })
    return res.json({ success: true, data: { session: sess } })
  } catch (err) { return next(err) }
})

// ── Hospital Admin: My Subscription (strictly tenant-scoped) ─────────────────
router.get('/my-subscription', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const [entitlement, subscription, invoices, payments, events, plans, agreements, serviceAgreements] = await Promise.all([
      getHospitalEntitlement(hospitalId),
      HospitalSubscription.findOne({ hospital: hospitalId }).populate('plan').lean(),
      SaasInvoice.find({ hospital: hospitalId }).sort({ createdAt: -1 }).limit(50).lean(),
      SaasPayment.find({ hospital: hospitalId }).sort({ createdAt: -1 }).limit(50).lean(),
      SaasLifecycleEvent.find({ hospital: hospitalId }).sort({ createdAt: -1 }).limit(50).lean(),
      SubscriptionPlan.find({ isActive: true, isCustomEnterprise: false }).sort({ 'billingCycles.monthlyPaise': 1 }).lean(),
      SaasAgreement.find({ hospital: hospitalId }).sort({ createdAt: -1 }).limit(20).lean(),
      SaasServiceAgreement.find({ hospital: hospitalId }).sort({ endDate: -1 }).limit(20).lean(),
    ])
    const creds = resolveDigiskyCredentials()
    const outstandingSummary = computeHospitalOutstandingSummary({ invoices, agreements, serviceAgreements })
    return res.json({
      success: true,
      data: {
        entitlement,
        subscription,
        invoices,
        payments,
        events,
        agreements,
        serviceAgreements,
        outstandingSummary,
        availablePlans: plans,
        gateway: { mode: creds.mode, configured: creds.configured },
      },
    })
  } catch (err) { return next(err) }
})

router.post('/my-subscription/pay', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const sub = await HospitalSubscription.findOne({ hospital: hospitalId }).populate('plan')
    if (!sub) return res.status(404).json({ success: false, message: 'No subscription assigned to this hospital' })
    const hospital = await Hospital.findById(hospitalId).lean()

    let invoice = req.body?.invoiceId
      ? await SaasInvoice.findOne({ _id: req.body.invoiceId, hospital: hospitalId, status: { $in: ['issued', 'partially_paid'] } })
      : await SaasInvoice.findOne({ hospital: hospitalId, status: { $in: ['issued', 'partially_paid'] } }).sort({ createdAt: -1 })

    if (!invoice) {
      invoice = await createSaasInvoice({
        hospital,
        subscription: sub,
        plan: sub.plan,
        includeSetupFee: !sub.setupFeePaid && Number(sub.plan?.setupFeePaise || 0) > 0,
      })
    }
    if (invoice.balancePaise <= 0) {
      return res.status(400).json({ success: false, message: 'This software invoice has no outstanding balance' })
    }

    const creds = resolveDigiskyCredentials(sub.gatewayMode)
    const canSimulate = !creds.configured && creds.mode === 'test' && isSaasSimulationAllowed()
    if (!creds.configured && !canSimulate) {
      return res.status(503).json({ success: false, message: `${creds.reason || 'DIGISKY payment gateway is not configured'} (simulated checkout is disabled in deployed environments)` })
    }

    // Idempotent reuse of an existing pending order for this invoice & active key (prevents duplicate concurrent renewal orders)
    const existingPending = await SaasPayment.findOne({
      hospital: hospitalId,
      saasInvoice: invoice._id,
      status: 'pending',
      amountPaise: invoice.balancePaise,
      gatewayMode: creds.mode,
      gatewayKeyId: creds.keyId || '',
      gatewayOrderId: canSimulate ? /^order_saas_sim_/ : /^order_/,
    })
    if (existingPending) {
      return res.status(200).json({
        success: true,
        reused: true,
        data: {
          simulated: canSimulate,
          saasPaymentId: existingPending.saasPaymentId,
          orderId: existingPending.gatewayOrderId,
          keyId: canSimulate ? 'rzp_test_simulated' : creds.keyId,
          amount: existingPending.amountPaise,
          currency: 'INR',
          invoiceNumber: invoice.invoiceNumber,
        },
      })
    }

    const sp = await SaasPayment.create({
      saasPaymentId: await nextIdentifier('SPAY'),
      hospital: hospitalId,
      subscription: sub._id,
      saasInvoice: invoice._id,
      paymentKind: !sub.setupFeePaid ? 'setup_and_first_cycle' : 'one_time_order',
      amountPaise: invoice.balancePaise,
      currency: 'INR',
      status: 'pending',
      gatewayMode: creds.mode,
      gatewayKeyId: creds.keyId || '',
      description: `Careflow HMS ${sub.plan?.name || 'SaaS'} (${invoice.invoiceNumber})`,
      timeline: [{ status: 'pending', source: 'hospital_admin_checkout' }],
    })

    if (canSimulate) {
      sp.gatewayOrderId = `order_saas_sim_${crypto.randomUUID()}`
      await sp.save()
      return res.status(201).json({
        success: true,
        data: {
          simulated: true,
          saasPaymentId: sp.saasPaymentId,
          orderId: sp.gatewayOrderId,
          keyId: 'rzp_test_simulated',
          amount: sp.amountPaise,
          currency: 'INR',
          invoiceNumber: invoice.invoiceNumber,
        },
      })
    }

    const { order, keyId } = await createDigiskyOrder(sp, invoice)
    sp.gatewayOrderId = order.id
    sp.gatewayKeyId = keyId
    await sp.save()

    return res.status(201).json({
      success: true,
      data: {
        simulated: false,
        saasPaymentId: sp.saasPaymentId,
        orderId: order.id,
        keyId,
        amount: sp.amountPaise,
        currency: 'INR',
        invoiceNumber: invoice.invoiceNumber,
      },
    })
  } catch (err) { return next(err) }
})

router.post('/my-subscription/authorize-autopay', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const existing = await HospitalSubscription.findOne({ hospital: hospitalId }).populate('plan')
    if (!existing) return res.status(404).json({ success: false, message: 'No subscription assigned to this hospital' })
    if (existing.isPerpetual || existing.licenseType === 'lifetime_perpetual') {
      return res.status(400).json({ success: false, message: 'Recurring AutoPay is not applicable to perpetual software licenses.' })
    }
    if (existing.mandateStatus === 'authorized' && existing.razorpaySubscriptionId) {
      return res.status(409).json({ success: false, code: 'MANDATE_ALREADY_AUTHORIZED', message: 'AutoPay mandate is already authorized for this subscription.' })
    }

    // Atomic claim prevents concurrent duplicate Razorpay subscription creation
    const sub = await HospitalSubscription.findOneAndUpdate(
      { _id: existing._id, mandateStatus: { $in: ['none', 'cancelled'] } },
      { $set: { mandateStatus: 'pending' } },
      { returnDocument: 'after' }
    ).populate('plan')
    if (!sub) {
      return res.status(409).json({ success: false, code: 'MANDATE_IN_PROGRESS', message: 'An AutoPay authorization is already pending or active.' })
    }

    const hospital = await Hospital.findById(hospitalId).lean()
    const creds = resolveDigiskyCredentials(sub.gatewayMode)
    if (!creds.configured) {
      await HospitalSubscription.updateOne({ _id: sub._id, mandateStatus: 'pending' }, { $set: { mandateStatus: 'none' } })
      return res.status(503).json({ success: false, message: creds.reason || 'DIGISKY Razorpay is not configured for AutoPay' })
    }

    let created
    try {
      created = await createDigiskyRazorpaySubscription({ subscription: sub, plan: sub.plan, hospital })
    } catch (gwErr) {
      await HospitalSubscription.updateOne({ _id: sub._id, mandateStatus: 'pending' }, { $set: { mandateStatus: 'none' } })
      throw gwErr
    }
    const { razorpaySubscription, keyId } = created
    sub.razorpaySubscriptionId = razorpaySubscription.id
    sub.mandateStatus = 'pending'
    await sub.save()

    await SaasLifecycleEvent.create({
      hospital: hospitalId,
      subscription: sub._id,
      eventType: 'saas.autopay.initiated',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'hospital_admin_api',
      summary: `Initiated recurring Razorpay mandate (${razorpaySubscription.id})`,
    })

    return res.status(201).json({
      success: true,
      data: {
        razorpaySubscriptionId: razorpaySubscription.id,
        keyId,
        shortUrl: razorpaySubscription.short_url || '',
        subscriptionId: sub.subscriptionId,
      },
    })
  } catch (err) { return next(err) }
})

router.post('/my-subscription/verify', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const { razorpay_order_id, razorpay_subscription_id, razorpay_payment_id, razorpay_signature, simulatedSaasPaymentId } = req.body || {}

    if (simulatedSaasPaymentId) {
      if (!isSaasSimulationAllowed()) {
        return res.status(403).json({ success: false, message: 'Simulated SaaS checkout is disabled in this environment' })
      }
      const sp = await SaasPayment.findOne({ saasPaymentId: simulatedSaasPaymentId, hospital: hospitalId })
      if (!sp || !sp.gatewayOrderId?.startsWith('order_saas_sim_')) return res.status(404).json({ success: false, message: 'Simulated SaaS payment not found' })
      const done = await finalizeSaasPaymentCapture(sp, `pay_saas_sim_${crypto.randomUUID()}`, 'simulated_test', 'simulated_checkout')
      return res.json({ success: true, data: { payment: done } })
    }

    if (!razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, message: 'Missing Razorpay payment verification fields' })
    }

    if (razorpay_subscription_id) {
      const sub = await HospitalSubscription.findOne({ hospital: hospitalId, razorpaySubscriptionId: razorpay_subscription_id })
      if (!sub) return res.status(404).json({ success: false, message: 'Subscription mandate not found' })
      if (!verifyDigiskySubscriptionSignature(razorpay_subscription_id, razorpay_payment_id, razorpay_signature, sub.gatewayMode)) {
        return res.status(400).json({ success: false, message: 'Invalid subscription signature' })
      }
      sub.mandateStatus = 'authorized'
      sub.autoRenew = true
      sub.status = 'active'
      await sub.save()
      return res.json({ success: true, data: { subscription: sub } })
    }

    const sp = await SaasPayment.findOne({ gatewayOrderId: razorpay_order_id, hospital: hospitalId })
    if (!sp) return res.status(404).json({ success: false, message: 'SaaS payment order not found' })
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
      return res.status(verified.status).json({ success: false, message: verified.message })
    }
    const done = await finalizeSaasPaymentCapture(sp, razorpay_payment_id, verified.gwPayment?.method || 'razorpay_checkout', 'hospital_admin_verify')
    return res.json({ success: true, data: { payment: done } })
  } catch (err) { return next(err) }
})

router.post('/my-subscription/upgrade-request', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const { planId, billingCycle, note, requestedModules } = req.body || {}
    const sub = await HospitalSubscription.findOne({ hospital: hospitalId })
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' })

    let plan = null
    if (planId) {
      if (!mongoose.isValidObjectId(planId)) return res.status(400).json({ success: false, message: 'Valid planId required' })
      plan = await SubscriptionPlan.findOne({ _id: planId, isActive: true })
      if (!plan) return res.status(404).json({ success: false, message: 'Target plan not found' })
    } else if (!String(note || '').trim() && (!Array.isArray(requestedModules) || requestedModules.length === 0)) {
      return res.status(400).json({ success: false, message: 'Specify a target plan, modules, or upgrade note' })
    }

    const moduleNote = Array.isArray(requestedModules) && requestedModules.length > 0
      ? `Modules: ${requestedModules.join(', ')}. `
      : ''
    sub.upgradeRequest = {
      requestedPlan: plan?._id || null,
      requestedCycle: ['monthly', 'quarterly', 'yearly', 'one_time'].includes(billingCycle) ? billingCycle : sub.billingCycle,
      note: `${moduleNote}${String(note || '')}`.trim().slice(0, 300),
      requestedAt: new Date(),
    }
    await sub.save()
    await SaasLifecycleEvent.create({
      hospital: hospitalId,
      subscription: sub._id,
      eventType: 'saas.upgrade.requested',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'hospital_admin_api',
      summary: plan ? `Requested upgrade to ${plan.planCode}` : `Requested license upgrade / module addition`,
    })
    return res.json({ success: true, data: { subscription: sub } })
  } catch (err) { return next(err) }
})

router.post('/my-subscription/cancel', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const sub = await HospitalSubscription.findOne({ hospital: hospitalId })
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' })
    const atPeriodEnd = req.body?.atPeriodEnd !== false
    await cancelDigiskyRazorpaySubscription(sub, { cancelAtPeriodEnd: atPeriodEnd })
    sub.autoRenew = false
    sub.mandateStatus = 'cancelled'
    sub.cancelAtPeriodEnd = atPeriodEnd
    sub.cancelledAt = new Date()
    const hasPaidValidity = Boolean(sub.currentPeriodEnd && new Date(sub.currentPeriodEnd) > new Date())
    if (!atPeriodEnd && !hasPaidValidity) {
      sub.status = 'cancelled'
    } else if (hasPaidValidity && sub.status === 'cancelled') {
      sub.status = 'active'
    }
    await sub.save()
    await SaasLifecycleEvent.create({
      hospital: hospitalId,
      subscription: sub._id,
      eventType: 'saas.subscription.cancel_requested',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'hospital_admin_api',
      summary: atPeriodEnd ? 'Scheduled cancellation at period end' : 'Cancelled subscription immediately',
    })
    return res.json({ success: true, data: { subscription: sub } })
  } catch (err) { return next(err) }
})

router.get('/my-subscription/invoices/:id.pdf', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid invoice ID' })
    const inv = await SaasInvoice.findOne({ _id: req.params.id, hospital: req.user.hospital }).lean()
    if (!inv) return res.status(404).json({ success: false, message: 'Invoice not found' })
    const pdf = createSaasInvoicePdf(inv)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${inv.invoiceNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (err) { return next(err) }
})

router.post('/my-subscription/agreements/:agreementId/pay', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    if (!mongoose.isValidObjectId(req.params.agreementId)) {
      return res.status(400).json({ success: false, message: 'Invalid agreement ID' })
    }
    const agr = await SaasAgreement.findOne({ _id: req.params.agreementId, hospital: hospitalId })
    if (!agr) return res.status(404).json({ success: false, message: 'Commercial agreement not found' })
    if (['draft', 'cancelled'].includes(agr.status)) {
      return res.status(409).json({ success: false, message: 'Agreement is not payable in its current status' })
    }
    if (Number(agr.balancePaise || 0) <= 0) {
      return res.status(400).json({ success: false, message: 'This agreement has no outstanding balance' })
    }

    const sub = await HospitalSubscription.findOne({ hospital: hospitalId })
    const instNum = req.body?.installmentNumber !== undefined && req.body?.installmentNumber !== null && req.body?.installmentNumber !== ''
      ? Number(req.body.installmentNumber)
      : null

    let targetAmountPaise = Number(agr.balancePaise)
    let linkedInvoiceId = null
    if (instNum !== null) {
      const inst = (agr.installments || []).find((i) => Number(i.installmentNumber) === instNum)
      if (!inst) return res.status(404).json({ success: false, message: 'Installment not found on this agreement' })
      const instRemaining = Math.min(
        Number(agr.balancePaise || 0),
        Math.max(0, Number(inst.amountPaise || 0) - Number(inst.paidPaise || 0))
      )
      if (inst.status === 'paid' || instRemaining <= 0) {
        return res.status(409).json({ success: false, message: `Installment #${instNum} is already paid` })
      }
      const requested = req.body?.amountPaise ? Math.round(Number(req.body.amountPaise)) : instRemaining
      if (!Number.isSafeInteger(requested) || requested <= 0 || requested > instRemaining) {
        return res.status(400).json({ success: false, message: `Installment payment must be between 1 and ${instRemaining} paise` })
      }
      targetAmountPaise = requested
      linkedInvoiceId = inst.invoiceId || null
    } else if (req.body?.amountPaise !== undefined && req.body?.amountPaise !== null && req.body?.amountPaise !== '') {
      const requested = Math.round(Number(req.body.amountPaise))
      if (!Number.isSafeInteger(requested) || requested <= 0 || requested > Number(agr.balancePaise || 0)) {
        return res.status(400).json({ success: false, message: `Payment must be between 1 and ${agr.balancePaise} paise` })
      }
      targetAmountPaise = requested
    }

    const creds = resolveDigiskyCredentials(sub?.gatewayMode === 'live' ? 'live' : 'test')
    const canSimulate = !creds.configured && creds.mode === 'test' && isSaasSimulationAllowed()
    if (!creds.configured && !canSimulate) {
      return res.status(503).json({ success: false, message: `${creds.reason || 'DIGISKY payment gateway is not configured'} (simulated checkout is disabled in deployed environments)` })
    }

    const existingPending = await SaasPayment.findOne({
      hospital: hospitalId,
      agreement: agr._id,
      installmentIndex: instNum,
      status: 'pending',
      amountPaise: targetAmountPaise,
      gatewayMode: creds.mode,
      gatewayKeyId: creds.keyId || '',
      gatewayOrderId: canSimulate ? /^order_saas_sim_/ : /^order_/,
    })
    if (existingPending) {
      return res.status(200).json({
        success: true,
        reused: true,
        data: {
          simulated: canSimulate,
          saasPaymentId: existingPending.saasPaymentId,
          orderId: existingPending.gatewayOrderId,
          keyId: canSimulate ? 'rzp_test_simulated' : creds.keyId,
          amount: existingPending.amountPaise,
          currency: 'INR',
          agreementNumber: agr.agreementNumber,
          installmentNumber: instNum,
        },
      })
    }

    const sp = await SaasPayment.create({
      saasPaymentId: await nextIdentifier('SPAY'),
      hospital: hospitalId,
      subscription: sub?._id || null,
      agreement: agr._id,
      installmentIndex: instNum,
      saasInvoice: linkedInvoiceId,
      paymentKind: instNum ? 'installment_payment' : 'one_time_license',
      revenueCategory: agr.isPerpetual || agr.licensingModel === 'lifetime_perpetual' ? 'one_time_license' : 'recurring_subscription',
      amountPaise: targetAmountPaise,
      currency: 'INR',
      status: 'pending',
      gatewayMode: creds.mode,
      gatewayKeyId: creds.keyId || '',
      description: instNum
        ? `${agr.agreementNumber} — Installment #${instNum}`
        : `${agr.agreementNumber} — Agreement Balance Payment`,
      timeline: [{ status: 'pending', source: 'hospital_admin_agreement_checkout' }],
    })

    if (canSimulate) {
      sp.gatewayOrderId = `order_saas_sim_${crypto.randomUUID()}`
      await sp.save()
      return res.status(201).json({
        success: true,
        data: {
          simulated: true,
          saasPaymentId: sp.saasPaymentId,
          orderId: sp.gatewayOrderId,
          keyId: 'rzp_test_simulated',
          amount: sp.amountPaise,
          currency: 'INR',
          agreementNumber: agr.agreementNumber,
          installmentNumber: instNum,
        },
      })
    }

    const linkedInv = linkedInvoiceId ? await SaasInvoice.findById(linkedInvoiceId).lean() : null
    const { order, keyId } = await createDigiskyOrder(sp, linkedInv)
    sp.gatewayOrderId = order.id
    sp.gatewayKeyId = keyId
    await sp.save()

    return res.status(201).json({
      success: true,
      data: {
        simulated: false,
        saasPaymentId: sp.saasPaymentId,
        orderId: order.id,
        keyId,
        amount: sp.amountPaise,
        currency: 'INR',
        agreementNumber: agr.agreementNumber,
        installmentNumber: instNum,
      },
    })
  } catch (err) { return next(err) }
})

router.get('/my-subscription/agreements/:agreementId.pdf', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.agreementId)) {
      return res.status(400).json({ success: false, message: 'Invalid agreement ID' })
    }
    const [agr, hospital] = await Promise.all([
      SaasAgreement.findOne({ _id: req.params.agreementId, hospital: req.user.hospital }).lean(),
      Hospital.findById(req.user.hospital).select('name code').lean(),
    ])
    if (!agr) return res.status(404).json({ success: false, message: 'Agreement not found' })
    const pdf = createSaasAgreementPdf(agr, hospital)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${agr.agreementNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (err) { return next(err) }
})

router.get('/my-subscription/payments/:paymentId/receipt.pdf', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.paymentId)) {
      return res.status(400).json({ success: false, message: 'Invalid payment ID' })
    }
    const [sp, hospital] = await Promise.all([
      SaasPayment.findOne({
        _id: req.params.paymentId,
        hospital: req.user.hospital,
        status: { $in: ['captured', 'partially_refunded', 'refunded'] },
      }).lean(),
      Hospital.findById(req.user.hospital).select('name code').lean(),
    ])
    if (!sp) return res.status(404).json({ success: false, message: 'Verified payment receipt not found' })
    const agr = sp.agreement ? await SaasAgreement.findById(sp.agreement).select('agreementNumber').lean() : null
    const pdf = createSaasPaymentReceiptPdf(sp, hospital, agr)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${sp.saasPaymentId.replace(/[^A-Za-z0-9-]/g, '_')}_receipt.pdf"`)
    return res.send(pdf)
  } catch (err) { return next(err) }
})

router.post('/my-subscription/service-agreements/:id/pay', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    }
    const sa = await SaasServiceAgreement.findOne({ _id: req.params.id, hospital: hospitalId })
    if (!sa) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    if (sa.status === 'cancelled') {
      return res.status(409).json({ success: false, message: 'Cancelled service agreement is not payable' })
    }
    const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
    const balancePaise = sa.balancePaise !== null && sa.balancePaise !== undefined
      ? Number(sa.balancePaise)
      : (sa.paymentStatus === 'paid' ? 0 : Math.max(0, totalPaise - Number(sa.amountPaidPaise || 0)))
    if (balancePaise <= 0) {
      return res.status(400).json({ success: false, message: 'Service agreement has no outstanding balance' })
    }
    const requested = req.body?.amountPaise ? Math.round(Number(req.body.amountPaise)) : balancePaise
    if (!Number.isSafeInteger(requested) || requested <= 0 || requested > balancePaise) {
      return res.status(400).json({ success: false, message: `Payment must be between 1 and ${balancePaise} paise` })
    }

    const sub = await HospitalSubscription.findOne({ hospital: hospitalId })
    const creds = resolveDigiskyCredentials(sub?.gatewayMode === 'live' ? 'live' : 'test')
    const canSimulate = !creds.configured && creds.mode === 'test' && isSaasSimulationAllowed()
    if (!creds.configured && !canSimulate) {
      return res.status(503).json({ success: false, message: `${creds.reason || 'DIGISKY payment gateway is not configured'} (simulated checkout is disabled in deployed environments)` })
    }

    const existingPending = await SaasPayment.findOne({
      hospital: hospitalId,
      serviceAgreement: sa._id,
      status: 'pending',
      amountPaise: requested,
      gatewayMode: creds.mode,
      gatewayKeyId: creds.keyId || '',
      gatewayOrderId: canSimulate ? /^order_saas_sim_/ : /^order_/,
    })
    if (existingPending) {
      return res.status(200).json({
        success: true,
        reused: true,
        data: {
          simulated: canSimulate,
          saasPaymentId: existingPending.saasPaymentId,
          orderId: existingPending.gatewayOrderId,
          keyId: canSimulate ? 'rzp_test_simulated' : creds.keyId,
          amount: existingPending.amountPaise,
          currency: 'INR',
          serviceAgreementNumber: sa.serviceAgreementNumber,
        },
      })
    }

    const sp = await SaasPayment.create({
      saasPaymentId: await nextIdentifier('SPAY'),
      hospital: hospitalId,
      subscription: sub?._id || null,
      serviceAgreement: sa._id,
      saasInvoice: sa.invoiceId || null,
      paymentKind: 'amc_service',
      revenueCategory: 'amc_service',
      amountPaise: requested,
      currency: 'INR',
      status: 'pending',
      gatewayMode: creds.mode,
      gatewayKeyId: creds.keyId || '',
      description: `${sa.serviceAgreementNumber} — ${sa.title}`,
      timeline: [{ status: 'pending', source: 'hospital_admin_service_checkout' }],
    })

    if (canSimulate) {
      sp.gatewayOrderId = `order_saas_sim_${crypto.randomUUID()}`
      await sp.save()
      return res.status(201).json({
        success: true,
        data: {
          simulated: true,
          saasPaymentId: sp.saasPaymentId,
          orderId: sp.gatewayOrderId,
          keyId: 'rzp_test_simulated',
          amount: sp.amountPaise,
          currency: 'INR',
          serviceAgreementNumber: sa.serviceAgreementNumber,
        },
      })
    }

    const linkedInv = sa.invoiceId ? await SaasInvoice.findById(sa.invoiceId).lean() : null
    const { order, keyId } = await createDigiskyOrder(sp, linkedInv)
    sp.gatewayOrderId = order.id
    sp.gatewayKeyId = keyId
    await sp.save()

    return res.status(201).json({
      success: true,
      data: {
        simulated: false,
        saasPaymentId: sp.saasPaymentId,
        orderId: order.id,
        keyId,
        amount: sp.amountPaise,
        currency: 'INR',
        serviceAgreementNumber: sa.serviceAgreementNumber,
      },
    })
  } catch (err) { return next(err) }
})

router.post('/my-subscription/service-agreements/:id/renew-request', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const sa = await SaasServiceAgreement.findOne({ _id: req.params.id, hospital: req.user.hospital })
    if (!sa) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    await SaasLifecycleEvent.create({
      hospital: req.user.hospital,
      eventType: 'saas.service_agreement.renewal_requested',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'hospital_admin_api',
      summary: `Hospital requested renewal of ${sa.serviceAgreementNumber} (${sa.title})`,
      metadata: { serviceAgreementId: String(sa._id), note: String(req.body?.note || '').slice(0, 300) },
    })
    return res.json({ success: true, data: { requested: true, serviceAgreementNumber: sa.serviceAgreementNumber } })
  } catch (err) { return next(err) }
})

router.get('/my-subscription/service-agreements/:id.pdf', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid service agreement ID' })
    const [sa, hospital] = await Promise.all([
      SaasServiceAgreement.findOne({ _id: req.params.id, hospital: req.user.hospital }).lean(),
      Hospital.findById(req.user.hospital).select('name code').lean(),
    ])
    if (!sa) return res.status(404).json({ success: false, message: 'Service agreement not found' })
    const pdf = createSaasServiceAgreementPdf(sa, hospital)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${sa.serviceAgreementNumber.replace(/[^A-Za-z0-9-]/g, '_')}.pdf"`)
    return res.send(pdf)
  } catch (err) { return next(err) }
})

module.exports = router

