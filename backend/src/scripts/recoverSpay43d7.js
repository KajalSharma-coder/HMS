#!/usr/bin/env node
/**
 * Phase 43D.7 — Staging Payment Recovery Utility (SPAY-2026-000005 / AGR/2026-2027/00001)
 *
 * Reverses an unverified/simulated online payment capture without deleting historical records
 * and without fabricating refunds, then reconciles the agreement balance and installments.
 *
 * Usage:
 *   node backend/src/scripts/recoverSpay43d7.js --dry-run --allow-cloud
 *   node backend/src/scripts/recoverSpay43d7.js --apply --allow-cloud
 */

require('dotenv').config()
const mongoose = require('mongoose')
const { SaasPayment, SaasLifecycleEvent } = require('../models/SaasBilling')
const { SaasAgreement } = require('../models/SaasCommercial')
const { reconcileAgreementPayments, resolveDigiskyCredentials } = require('../services/saasBilling')

const args = process.argv.slice(2)
const applyMode = args.includes('--apply')
const allowCloud = args.includes('--allow-cloud')
const payArg = args.find((a) => a.startsWith('--payment='))
const saasPaymentId = payArg ? payArg.split('=')[1].trim() : 'SPAY-2026-000005'

async function verifySimulatedOrUncaptured(sp) {
  const isSimulated = /^order_(saas|onb)_sim_/i.test(String(sp.gatewayOrderId || ''))
    || /^pay_(saas|onb)_sim_/i.test(String(sp.gatewayPaymentId || ''))
    || sp.paymentMethod === 'simulated_test'
  if (isSimulated) return { eligible: true, reason: 'Confirmed simulated payment (no Razorpay transaction exists)' }

  const creds = resolveDigiskyCredentials(sp.gatewayMode === 'live' ? 'live' : 'test')
  if (!creds.configured) {
    return { eligible: false, reason: 'Cannot confirm non-simulated payment without DIGISKY Razorpay credentials' }
  }
  if (!sp.gatewayPaymentId) {
    return { eligible: true, reason: 'Missing gatewayPaymentId' }
  }
  const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(sp.gatewayPaymentId)}`, {
    method: 'GET',
    headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}` },
    signal: AbortSignal.timeout(10_000),
  })
  const gw = await resp.json().catch(() => ({}))
  if (resp.ok && gw?.status === 'captured' && gw?.order_id === sp.gatewayOrderId) {
    return { eligible: false, reason: 'Payment is genuinely captured at Razorpay; recovery aborted' }
  }
  return { eligible: true, reason: `Gateway verification returned HTTP ${resp.status} / status ${gw?.status || 'none'}` }
}

async function main() {
  const uri = process.env.MONGODB_URI || process.env.HMS_TEST_MONGODB_URI
  if (!uri) {
    console.error('ABORTED: MONGODB_URI is not set.')
    process.exit(1)
  }
  const isCloud = /^mongodb\+srv:\/\//i.test(uri) || !/127\.0\.0\.1|localhost/i.test(uri)
  if (isCloud && !allowCloud) {
    console.error('ABORTED: Cloud URI detected without --allow-cloud flag.')
    process.exit(1)
  }

  await mongoose.connect(uri, { autoIndex: false })
  try {
    const dbName = mongoose.connection.db.databaseName
    if (isCloud && dbName !== 'careflow_hms_staging') {
      throw new Error(`ABORTED: Expected careflow_hms_staging for cloud recovery, got "${dbName}".`)
    }

    const sp = await SaasPayment.findOne({ saasPaymentId })
    if (!sp) throw new Error(`Payment ${saasPaymentId} not found.`)
    if (!sp.agreement) throw new Error(`Payment ${saasPaymentId} is not linked to a SaasAgreement.`)

    const agr = await SaasAgreement.findById(sp.agreement)
    if (!agr) throw new Error('Linked agreement not found.')

    const check = await verifySimulatedOrUncaptured(sp)
    if (!check.eligible) {
      throw new Error(`ABORTED: ${check.reason}`)
    }

    const before = {
      database: dbName,
      mode: applyMode ? 'APPLY' : 'DRY_RUN',
      eligibilityReason: check.reason,
      payment: { saasPaymentId: sp.saasPaymentId, status: sp.status, amountPaise: sp.amountPaise, gatewayOrderId: sp.gatewayOrderId, gatewayPaymentId: sp.gatewayPaymentId },
      agreement: { agreementNumber: agr.agreementNumber, status: agr.status, amountPaidPaise: agr.amountPaidPaise, balancePaise: agr.balancePaise },
    }

    if (!applyMode) {
      const otherNetPaise = await SaasPayment.find({
        agreement: agr._id,
        _id: { $ne: sp._id },
        status: { $in: ['captured', 'partially_refunded'] },
      }).lean().then((rows) => rows.reduce((s, p) => s + Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0)), 0))

      console.log(JSON.stringify({
        before,
        projectedAfter: {
          paymentStatus: 'failed',
          agreementAmountPaidPaise: Math.min(agr.totalContractPaise, otherNetPaise),
          agreementBalancePaise: Math.max(0, agr.totalContractPaise - Math.min(agr.totalContractPaise, otherNetPaise)),
          agreementStatus: Math.max(0, agr.totalContractPaise - otherNetPaise) === 0 ? 'completed' : 'active',
        },
        mutated: false,
      }, null, 2))
      return
    }

    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        const lockedSp = await SaasPayment.findById(sp._id).session(session)
        const lockedAgr = await SaasAgreement.findById(agr._id).session(session)
        if (lockedSp.status === 'captured') {
          lockedSp.status = 'failed'
          lockedSp.timeline.push({
            status: 'failed',
            source: 'phase43d7_recovery',
            note: check.reason,
          })
          await lockedSp.save({ session })
        }
        await reconcileAgreementPayments(lockedAgr, session)
        await SaasLifecycleEvent.create([{
          hospital: lockedAgr.hospital,
          subscription: lockedAgr.subscription,
          eventType: 'saas.payment.simulated_capture_reversed',
          actorRole: 'super_admin',
          source: 'recoverSpay43d7',
          summary: `Reversed unverified/simulated payment ${lockedSp.saasPaymentId} (${lockedSp.amountPaise} paise) on ${lockedAgr.agreementNumber}; restored balance ${lockedAgr.balancePaise} paise.`,
          metadata: { saasPaymentId: lockedSp.saasPaymentId, reason: check.reason },
        }], { session })
      })
    } finally {
      await session.endSession()
    }

    const [finalSp, finalAgr] = await Promise.all([
      SaasPayment.findById(sp._id).lean(),
      SaasAgreement.findById(agr._id).lean(),
    ])
    console.log(JSON.stringify({
      before,
      after: {
        payment: { saasPaymentId: finalSp.saasPaymentId, status: finalSp.status },
        agreement: {
          agreementNumber: finalAgr.agreementNumber,
          status: finalAgr.status,
          amountPaidPaise: finalAgr.amountPaidPaise,
          balancePaise: finalAgr.balancePaise,
          installments: finalAgr.installments,
        },
      },
      mutated: true,
    }, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})

