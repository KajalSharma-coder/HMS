#!/usr/bin/env node
/**
 * Careflow HMS — Safe, Idempotent Razorpay Missed Refund Reconciliation Utility
 * Usage:
 *   node backend/src/scripts/reconcileMissedRazorpayRefunds.js --dry-run [--allow-cloud] [--paymentId=PAY-...]
 *   node backend/src/scripts/reconcileMissedRazorpayRefunds.js --apply [--allow-cloud] [--paymentId=PAY-...]
 */
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const Payment = require('../models/Payment')
const Refund = require('../models/Refund')
const { resolveModeCredentials, finalizeRefund, maskKeyId } = require('../services/payments')

async function reconcileMissedRefunds({
  mode = 'test',
  apply = false,
  paymentId = '',
  hospitalId = '',
  fetchImpl = global.fetch,
} = {}) {
  if (mode === 'live') {
    throw new Error('Refusing live-mode reconciliation via CLI without explicit hospital settlement routing')
  }
  const { keyId, keySecret } = resolveModeCredentials(mode)
  if (!keyId || !keySecret) {
    throw new Error(`Razorpay ${mode} credentials are not configured`)
  }
  const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`

  const filter = {
    gatewayMode: mode,
    gatewayPaymentId: /^pay_/,
    status: { $in: ['captured', 'partially_refunded', 'refunded'] },
  }
  if (paymentId) filter.paymentId = paymentId
  if (hospitalId) filter.hospital = hospitalId

  const payments = await Payment.find(filter).sort({ capturedAt: -1 }).limit(200)
  const summary = {
    mode: apply ? 'apply' : 'dry_run',
    gatewayMode: mode,
    keyId: maskKeyId(keyId),
    checkedPayments: payments.length,
    alreadyReconciled: 0,
    wouldCreateOrFinalize: 0,
    reconciledCount: 0,
    totalReconciledPaise: 0,
    items: [],
  }

  for (const payment of payments) {
    const resp = await fetchImpl(`https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.gatewayPaymentId)}/refunds`, {
      headers: { Authorization: authHeader },
      signal: AbortSignal.timeout(10_000),
    })
    if (!resp.ok) continue
    const payload = await resp.json().catch(() => ({}))
    const gwRefunds = Array.isArray(payload?.items) ? payload.items : []

    for (const r of gwRefunds) {
      if (!r?.id || !Number.isSafeInteger(r.amount) || r.amount <= 0) continue
      if (r.status === 'failed') continue

      let refund = await Refund.findOne({
        hospital: payment.hospital,
        $or: [{ gatewayRefundId: r.id }, ...(r.notes?.refundId ? [{ refundId: r.notes.refundId }] : [])],
      })

      if (refund && refund.status === 'processed') {
        summary.alreadyReconciled += 1
        continue
      }

      const action = !refund ? 'create_and_finalize' : 'finalize_existing'
      summary.wouldCreateOrFinalize += 1
      summary.items.push({
        paymentId: payment.paymentId,
        gatewayPaymentId: payment.gatewayPaymentId,
        gatewayRefundId: r.id,
        amountPaise: r.amount,
        gatewayStatus: r.status,
        action,
      })

      if (!apply) continue

      if (!refund) {
        refund = await Refund.create({
          refundId: `RFD-${crypto.randomUUID()}`,
          hospital: payment.hospital,
          payment: payment._id,
          amountPaise: r.amount,
          reason: String(r.notes?.reason || 'Reconciled from Razorpay Dashboard').slice(0, 500),
          status: 'processing',
          gatewayRefundId: r.id,
          timeline: [{ status: 'processing', source: 'reconcile_script' }],
        })
      } else {
        refund.gatewayRefundId = refund.gatewayRefundId || r.id
        if (['requested', 'approved'].includes(refund.status)) refund.status = 'processing'
        await refund.save()
      }

      if (r.status === 'processed') {
        await finalizeRefund(refund, r.id, 'reconcile_script')
        summary.reconciledCount += 1
        summary.totalReconciledPaise += r.amount
      }
    }
  }
  return summary
}

if (require.main === module) {
  ;(async () => {
    const apply = process.argv.includes('--apply')
    const allowCloud = process.argv.includes('--allow-cloud')
    const paymentArg = process.argv.find((a) => a.startsWith('--paymentId='))
    const paymentId = paymentArg ? paymentArg.split('=')[1] : ''
    const uri = String(process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || '').trim()
    if (!uri) throw new Error('MONGODB_URI is required')
    if (/mongodb\+srv:|\.mongodb\.net/i.test(uri) && !allowCloud) {
      throw new Error('Cloud database URI detected; pass --allow-cloud explicitly')
    }
    await mongoose.connect(uri)
    try {
      const result = await reconcileMissedRefunds({ apply, paymentId })
      console.log(JSON.stringify(result, null, 2))
    } finally {
      await mongoose.disconnect()
    }
  })().catch((err) => {
    console.error(err.message)
    process.exit(1)
  })
}

module.exports = { reconcileMissedRefunds }

