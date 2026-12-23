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
const { protect, requireRoles } = require('../middleware/auth')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const {
  maskKey,
  isDigiskyLiveAllowed,
  resolveDigiskyCredentials,
  verifyDigiskyCheckoutSignature,
  verifyDigiskySubscriptionSignature,
  createSaasInvoice,
  createDigiskyOrder,
  createDigiskyRazorpaySubscription,
  cancelDigiskyRazorpaySubscription,
  finalizeSaasPaymentCapture,
  getHospitalEntitlement,
  createSaasInvoicePdf,
} = require('../services/saasBilling')

const router = Router()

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
          sp.refundedPaise = Math.min(sp.amountPaise, Number(sp.refundedPaise || 0) + Number(refEntity.amount || 0))
          sp.status = sp.refundedPaise >= sp.amountPaise ? 'refunded' : 'partially_refunded'
          await sp.save()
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
router.get('/overview', requireRoles('super_admin'), async (_req, res, next) => {
  try {
    const [plans, subs, invoices, payments, events] = await Promise.all([
      SubscriptionPlan.find({}).sort({ createdAt: -1 }).lean(),
      HospitalSubscription.find({}).populate('hospital', 'name code email publicSlug').populate('plan', 'name planCode billingCycles').sort({ createdAt: -1 }).lean(),
      SaasInvoice.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      SaasPayment.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
      SaasLifecycleEvent.find({}).populate('hospital', 'name code').sort({ createdAt: -1 }).limit(100).lean(),
    ])

    let mrrPaise = 0
    const counts = { active: 0, trialing: 0, past_due: 0, grace_period: 0, expired: 0, cancelled: 0 }
    for (const s of subs) {
      if (counts[s.status] !== undefined) counts[s.status] += 1
      if (['active', 'trialing', 'past_due', 'grace_period'].includes(s.status)) {
        const monthly = s.customPricing?.enabled
          ? Number(s.customPricing.recurringPaise || 0)
          : s.billingCycle === 'yearly'
            ? Math.round(Number(s.plan?.billingCycles?.yearlyPaise || 0) / 12)
            : Number(s.plan?.billingCycles?.monthlyPaise || 0)
        mrrPaise += monthly
      }
    }
    const arrPaise = mrrPaise * 12
    const outstandingInvoices = invoices.filter((i) => ['issued', 'partially_paid'].includes(i.status))
    const totalCollectedPaise = payments.filter((p) => ['captured', 'partially_refunded'].includes(p.status)).reduce((sum, p) => sum + Number(p.amountPaise || 0) - Number(p.refundedPaise || 0), 0)
    const creds = resolveDigiskyCredentials()

    return res.json({
      success: true,
      data: {
        metrics: {
          mrrPaise,
          arrPaise,
          totalCollectedPaise,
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
        plans,
        subscriptions: subs,
        invoices,
        payments,
        events,
      },
    })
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

    const plan = await SubscriptionPlan.create({
      planCode,
      name,
      description: String(b.description || '').slice(0, 500),
      isCustomEnterprise: Boolean(b.isCustomEnterprise),
      isActive: b.isActive !== false,
      billingCycles: {
        monthlyPaise: Math.max(0, Math.round(Number(b.monthlyPaise || 0))),
        yearlyPaise: Math.max(0, Math.round(Number(b.yearlyPaise || 0))),
      },
      setupFeePaise: Math.max(0, Math.round(Number(b.setupFeePaise || 0))),
      trialDays: Math.max(0, Math.min(365, Number(b.trialDays ?? 14))),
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
      enabledModules: Array.isArray(b.enabledModules) ? b.enabledModules.map(String) : [],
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
    if (b.name !== undefined) plan.name = String(b.name).trim()
    if (b.description !== undefined) plan.description = String(b.description).slice(0, 500)
    if (b.isActive !== undefined) plan.isActive = Boolean(b.isActive)
    if (b.monthlyPaise !== undefined) plan.billingCycles.monthlyPaise = Math.max(0, Math.round(Number(b.monthlyPaise)))
    if (b.yearlyPaise !== undefined) plan.billingCycles.yearlyPaise = Math.max(0, Math.round(Number(b.yearlyPaise)))
    if (b.setupFeePaise !== undefined) plan.setupFeePaise = Math.max(0, Math.round(Number(b.setupFeePaise)))
    if (b.trialDays !== undefined) plan.trialDays = Math.max(0, Math.min(365, Number(b.trialDays)))
    if (b.graceDays !== undefined) plan.graceDays = Math.max(0, Math.min(90, Number(b.graceDays)))
    if (b.gstRatePercent !== undefined) plan.gstRatePercent = Math.max(0, Math.min(28, Number(b.gstRatePercent)))
    if (Array.isArray(b.enabledModules)) plan.enabledModules = b.enabledModules.map(String)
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

    const billingCycle = ['monthly', 'yearly', 'custom'].includes(b.billingCycle) ? b.billingCycle : 'monthly'
    const now = new Date()
    const trialDays = b.startWithTrial !== false ? Number(b.trialDays ?? plan.trialDays ?? 14) : 0
    const trialEndAt = trialDays > 0 ? new Date(now.getTime() + trialDays * 86400_000) : null
    const creds = resolveDigiskyCredentials()

    let sub = await HospitalSubscription.findOne({ hospital: hospital._id })
    if (!sub) {
      sub = await HospitalSubscription.create({
        subscriptionId: await nextIdentifier('SUB'),
        hospital: hospital._id,
        plan: plan._id,
        billingCycle,
        status: trialDays > 0 ? 'trialing' : 'active',
        gatewayMode: creds.mode,
        trialStartAt: trialDays > 0 ? now : null,
        trialEndAt,
        currentPeriodStart: now,
        currentPeriodEnd: trialEndAt || new Date(now.getTime() + (billingCycle === 'yearly' ? 365 : 30) * 86400_000),
        nextRenewalAt: trialEndAt || new Date(now.getTime() + (billingCycle === 'yearly' ? 365 : 30) * 86400_000),
        customPricing: {
          enabled: Boolean(b.customPricingEnabled),
          recurringPaise: Math.max(0, Math.round(Number(b.customRecurringPaise || 0))),
          setupFeePaise: Math.max(0, Math.round(Number(b.customSetupFeePaise || 0))),
          discountPercent: Math.max(0, Math.min(100, Number(b.discountPercent || 0))),
          discountPaise: Math.max(0, Math.round(Number(b.discountPaise || 0))),
          notes: String(b.notes || '').slice(0, 500),
        },
        updatedBy: req.user._id,
      })
    } else {
      sub.plan = plan._id
      sub.billingCycle = billingCycle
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
    sub.updatedBy = req.user._id
    await sub.save()
    await SaasLifecycleEvent.create({
      hospital: sub.hospital,
      subscription: sub._id,
      eventType: 'saas.subscription.updated',
      actorRole: req.user.role,
      actor: req.user._id,
      source: 'super_admin_api',
      summary: `Updated subscription ${sub.subscriptionId} (status=${sub.status})`,
    })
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
    if (!sp?.gatewayPaymentId) return res.status(400).json({ success: false, message: 'Gateway payment reference missing' })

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
      sp.refundedPaise = Math.min(sp.amountPaise, Number(sp.refundedPaise || 0) + refund.amountPaise)
      sp.status = sp.refundedPaise >= sp.amountPaise ? 'refunded' : 'partially_refunded'
      await sp.save()
    }
    await refund.save()
    return res.json({ success: true, data: { refund } })
  } catch (err) { return next(err) }
})

// ── Hospital Admin: My Subscription (strictly tenant-scoped) ─────────────────
router.get('/my-subscription', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const [entitlement, subscription, invoices, payments, events, plans] = await Promise.all([
      getHospitalEntitlement(hospitalId),
      HospitalSubscription.findOne({ hospital: hospitalId }).populate('plan').lean(),
      SaasInvoice.find({ hospital: hospitalId }).sort({ createdAt: -1 }).limit(50).lean(),
      SaasPayment.find({ hospital: hospitalId }).sort({ createdAt: -1 }).limit(50).lean(),
      SaasLifecycleEvent.find({ hospital: hospitalId }).sort({ createdAt: -1 }).limit(50).lean(),
      SubscriptionPlan.find({ isActive: true, isCustomEnterprise: false }).sort({ 'billingCycles.monthlyPaise': 1 }).lean(),
    ])
    const creds = resolveDigiskyCredentials()
    return res.json({
      success: true,
      data: {
        entitlement,
        subscription,
        invoices,
        payments,
        events,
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
    const canSimulate = process.env.NODE_ENV !== 'production' && !creds.configured && creds.mode === 'test'
    if (!creds.configured && !canSimulate) {
      return res.status(503).json({ success: false, message: creds.reason || 'DIGISKY payment gateway is not configured' })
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

    if (simulatedSaasPaymentId && process.env.NODE_ENV !== 'production') {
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
    if (!verifyDigiskyCheckoutSignature(sp.gatewayOrderId, razorpay_payment_id, razorpay_signature, sp.gatewayMode)) {
      return res.status(400).json({ success: false, message: 'Invalid SaaS payment signature' })
    }
    const done = await finalizeSaasPaymentCapture(sp, razorpay_payment_id, 'razorpay_checkout', 'hospital_admin_verify')
    return res.json({ success: true, data: { payment: done } })
  } catch (err) { return next(err) }
})

router.post('/my-subscription/upgrade-request', requireRoles('hospital_admin'), async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital
    const { planId, billingCycle, note } = req.body || {}
    if (!mongoose.isValidObjectId(planId)) return res.status(400).json({ success: false, message: 'Valid planId required' })
    const [sub, plan] = await Promise.all([
      HospitalSubscription.findOne({ hospital: hospitalId }),
      SubscriptionPlan.findOne({ _id: planId, isActive: true }),
    ])
    if (!sub || !plan) return res.status(404).json({ success: false, message: 'Subscription or target plan not found' })
    sub.upgradeRequest = {
      requestedPlan: plan._id,
      requestedCycle: ['monthly', 'yearly'].includes(billingCycle) ? billingCycle : sub.billingCycle,
      note: String(note || '').slice(0, 300),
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
      summary: `Requested upgrade to ${plan.planCode}`,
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

module.exports = router

