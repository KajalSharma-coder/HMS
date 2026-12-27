#!/usr/bin/env node
/**
 * Careflow HMS — Staging-Only DIGISKY SaaS Subscription Reconciliation (Phase 43B.3)
 * Safely reconciles CAREFLOW-DEMO / SUB-2026-000001 after AutoPay cancellation & overlapping ₹10 invoices.
 * - Preserves all original SaasInvoice & SaasPayment records.
 * - Idempotent via SaasLifecycleEvent ('saas.reconciliation.43b3').
 * - Keeps AutoPay mandate cancelled until operator explicitly authorizes a replacement mandate.
 *
 * Usage:
 *   node backend/src/scripts/reconcileCareflowDemoSub43b3.js --dry-run --allow-cloud
 *   node backend/src/scripts/reconcileCareflowDemoSub43b3.js --apply --allow-cloud
 */
const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const {
  HospitalSubscription,
  SaasInvoice,
  SaasPayment,
  SaasLifecycleEvent,
} = require('../models/SaasBilling')

function addOneMonthPreservingDay(dateVal) {
  const d = new Date(dateVal)
  const targetMonth = d.getUTCMonth() + 1
  const origDate = d.getUTCDate()
  d.setUTCMonth(targetMonth)
  if (d.getUTCDate() !== origDate) d.setUTCDate(0)
  return d
}

async function reconcileCareflowDemoSubscription({
  apply = false,
  hospitalCode = 'CAREFLOW-DEMO',
  subscriptionId = 'SUB-2026-000001',
  allowNonStagingDb = false,
} = {}) {
  const dbName = String(mongoose.connection?.name || '').trim()
  if (!allowNonStagingDb && dbName !== 'careflow_hms_staging') {
    throw new Error(`Safety abort: expected database 'careflow_hms_staging', connected to '${dbName}'`)
  }

  const hospital = await Hospital.findOne({ code: hospitalCode }).lean()
  if (!hospital) throw new Error(`Hospital '${hospitalCode}' not found`)

  const sub = await HospitalSubscription.findOne({ hospital: hospital._id, subscriptionId }).populate('plan')
  if (!sub) throw new Error(`Subscription '${subscriptionId}' not found for '${hospitalCode}'`)

  const existingRecon = await SaasLifecycleEvent.findOne({
    hospital: hospital._id,
    subscription: sub._id,
    eventType: 'saas.reconciliation.43b3',
  }).lean()

  const [capturedPayments, paidInvoices] = await Promise.all([
    SaasPayment.find({ hospital: hospital._id, subscription: sub._id, status: 'captured' }).sort({ capturedAt: 1, createdAt: 1 }).lean(),
    SaasInvoice.find({ hospital: hospital._id, subscription: sub._id, status: 'paid' }).sort({ createdAt: 1 }).lean(),
  ])

  if (existingRecon) {
    return {
      mode: apply ? 'apply' : 'dry_run',
      alreadyReconciled: true,
      database: dbName,
      hospitalCode,
      subscriptionId,
      currentStatus: sub.status,
      mandateStatus: sub.mandateStatus,
      currentPeriodEnd: sub.currentPeriodEnd,
      nextRenewalAt: sub.nextRenewalAt,
      capturedPaymentsCount: capturedPayments.length,
      paidInvoicesCount: paidInvoices.length,
      reconciledAt: existingRecon.createdAt,
    }
  }

  if (capturedPayments.length < 2 || paidInvoices.length < 2) {
    throw new Error(`Expected at least 2 captured payments and 2 paid invoices for reconciliation; found ${capturedPayments.length} payments and ${paidInvoices.length} invoices`)
  }

  // Compute restored validity:
  // Original trialEndAt (if set) + 1 cycle per verified captured payment, or baseline 2027-02-06 + 1 month -> 2027-03-06
  const firstInvEnd = paidInvoices[0]?.periodEnd ? new Date(paidInvoices[0].periodEnd) : null
  const feb6 = new Date('2027-02-06T00:00:00.000Z')
  const basePaidEnd = firstInvEnd && firstInvEnd > feb6 ? firstInvEnd : (sub.trialEndAt ? addOneMonthPreservingDay(sub.trialEndAt) : feb6)
  // Ensure basePaidEnd is at least 2027-02-06 if trial + 1 month was 2027-02-06
  const restoredFirstEnd = basePaidEnd < feb6 && sub.trialEndAt && new Date(sub.trialEndAt) >= new Date('2027-01-06T00:00:00.000Z')
    ? addOneMonthPreservingDay(sub.trialEndAt)
    : basePaidEnd
  const targetSecondEnd = addOneMonthPreservingDay(restoredFirstEnd)

  const plan = {
    hospitalCode,
    subscriptionId,
    database: dbName,
    before: {
      status: sub.status,
      mandateStatus: sub.mandateStatus,
      autoRenew: sub.autoRenew,
      razorpaySubscriptionId: sub.razorpaySubscriptionId ? 'present' : 'none',
      currentPeriodEnd: sub.currentPeriodEnd,
      nextRenewalAt: sub.nextRenewalAt,
      invoices: paidInvoices.map((i) => ({ invoiceNumber: i.invoiceNumber, totalPaise: i.totalPaise, periodStart: i.periodStart, periodEnd: i.periodEnd })),
      capturedPayments: capturedPayments.map((p) => ({ saasPaymentId: p.saasPaymentId, amountPaise: p.amountPaise, gatewayPaymentId: p.gatewayPaymentId })),
    },
    proposed: {
      status: 'active',
      mandateStatus: 'cancelled',
      autoRenew: false,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: targetSecondEnd,
      nextRenewalAt: targetSecondEnd,
      secondInvoicePeriodStart: restoredFirstEnd,
      secondInvoicePeriodEnd: targetSecondEnd,
    },
  }

  if (!apply) {
    return { mode: 'dry_run', alreadyReconciled: false, ...plan }
  }

  const archivedOldRzpSubId = sub.razorpaySubscriptionId || ''
  sub.status = 'active'
  sub.mandateStatus = 'cancelled'
  sub.autoRenew = false
  sub.cancelAtPeriodEnd = false
  sub.currentPeriodEnd = targetSecondEnd
  sub.nextRenewalAt = targetSecondEnd
  sub.razorpaySubscriptionId = '' // Clear cancelled mandate ID so replacement mandate is cleanly isolated
  await sub.save()

  // Update overlapping second invoice period metadata without deleting or altering amounts/numbers
  const secondInv = paidInvoices[1]
  await SaasInvoice.updateOne(
    { _id: secondInv._id },
    { $set: { periodStart: restoredFirstEnd, periodEnd: targetSecondEnd } }
  )

  await SaasLifecycleEvent.create({
    hospital: hospital._id,
    subscription: sub._id,
    eventType: 'saas.reconciliation.43b3',
    actorRole: 'system',
    source: 'reconcileCareflowDemoSub43b3',
    summary: `Reconciled ${subscriptionId}: restored active license, credited 2nd ₹10 capture to ${targetSecondEnd.toISOString().slice(0, 10)}, kept AutoPay cancelled`,
    metadata: {
      archivedOldRzpSubId,
      previousPeriodEnd: plan.before.currentPeriodEnd,
      newPeriodEnd: targetSecondEnd,
      adjustedInvoiceNumber: secondInv.invoiceNumber,
      capturedPaymentIds: capturedPayments.map((p) => p.saasPaymentId),
    },
  })

  return { mode: 'apply', alreadyReconciled: false, applied: true, ...plan }
}

if (require.main === module) {
  ;(async () => {
    const apply = process.argv.includes('--apply')
    const allowCloud = process.argv.includes('--allow-cloud')
    const uri = String(process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || '').trim()
    if (!uri) throw new Error('MONGODB_URI is required')
    if (/mongodb\+srv:|\.mongodb\.net/i.test(uri) && !allowCloud) {
      throw new Error('Cloud database URI detected; pass --allow-cloud explicitly')
    }
    await mongoose.connect(uri)
    try {
      const res = await reconcileCareflowDemoSubscription({ apply })
      console.log(JSON.stringify(res, null, 2))
    } finally {
      await mongoose.disconnect()
    }
  })().catch((err) => {
    console.error(err.message)
    process.exit(1)
  })
}

module.exports = { reconcileCareflowDemoSubscription }

