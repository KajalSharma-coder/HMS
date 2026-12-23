#!/usr/bin/env node
/**
 * Phase 43D.7 — Read-Only SaaS Payment Diagnostic Utility
 *
 * Inspects a SaasPayment (default: SPAY-2026-000005) and its associated agreement/hospital,
 * and optionally checks Razorpay gateway capture status (read-only) without exposing secrets.
 *
 * Usage:
 *   node backend/src/scripts/diagnoseSaasPayment43d7.js --payment=SPAY-2026-000005 --allow-cloud
 */

require('dotenv').config()
const mongoose = require('mongoose')
const { SaasPayment, HospitalSubscription } = require('../models/SaasBilling')
const { SaasAgreement } = require('../models/SaasCommercial')
const Hospital = require('../models/Hospital')
const { maskKey, resolveDigiskyCredentials } = require('../services/saasBilling')

const args = process.argv.slice(2)
const allowCloud = args.includes('--allow-cloud')
const payArg = args.find((a) => a.startsWith('--payment='))
const saasPaymentId = payArg ? payArg.split('=')[1].trim() : 'SPAY-2026-000005'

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
    const sp = await SaasPayment.findOne({ saasPaymentId }).lean()
    if (!sp) {
      throw new Error(`Payment ${saasPaymentId} not found in database "${dbName}".`)
    }

    const [agr, hosp, sub] = await Promise.all([
      sp.agreement ? SaasAgreement.findById(sp.agreement).lean() : null,
      sp.hospital ? Hospital.findById(sp.hospital).select('name code isActive').lean() : null,
      sp.subscription ? HospitalSubscription.findById(sp.subscription).select('subscriptionId status isPerpetual').lean() : null,
    ])

    const isSimulatedOrder = /^order_(saas|onb)_sim_/i.test(String(sp.gatewayOrderId || ''))
    const isSimulatedPayment = /^pay_(saas|onb)_sim_/i.test(String(sp.gatewayPaymentId || '')) || sp.paymentMethod === 'simulated_test'

    let gatewayCheck = { checked: false, reason: 'Not applicable' }
    const creds = resolveDigiskyCredentials(sp.gatewayMode === 'live' ? 'live' : 'test')
    if (sp.gatewayMode === 'offline') {
      gatewayCheck = { checked: false, reason: 'Offline payment' }
    } else if (isSimulatedOrder || isSimulatedPayment) {
      gatewayCheck = { checked: false, reason: 'Simulated order/payment ID — never sent to Razorpay' }
    } else if (!creds.configured) {
      gatewayCheck = { checked: false, reason: creds.reason || 'DIGISKY Razorpay credentials not configured in this shell' }
    } else if (sp.gatewayPaymentId) {
      try {
        const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(sp.gatewayPaymentId)}`, {
          method: 'GET',
          headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}` },
          signal: AbortSignal.timeout(10_000),
        })
        const gw = await resp.json().catch(() => ({}))
        gatewayCheck = resp.ok && gw?.id
          ? {
            checked: true,
            gatewayHttpStatus: resp.status,
            gatewayStatus: gw.status,
            gatewayAmountPaise: gw.amount,
            gatewayOrderIdMatch: gw.order_id === sp.gatewayOrderId,
            activeKeyMatchesOrderKey: !sp.gatewayKeyId || sp.gatewayKeyId === creds.keyId,
          }
          : {
            checked: true,
            gatewayHttpStatus: resp.status,
            error: gw?.error?.description || 'Payment not found on active DIGISKY Razorpay account',
          }
      } catch (err) {
        gatewayCheck = { checked: true, error: err.message }
      }
    }

    let classification = 'UNKNOWN'
    if (sp.gatewayMode === 'offline') classification = 'OFFLINE_PAYMENT'
    else if (isSimulatedOrder || isSimulatedPayment) classification = 'SIMULATED_PAYMENT'
    else if (gatewayCheck.checked && gatewayCheck.gatewayStatus === 'captured' && gatewayCheck.gatewayOrderIdMatch) classification = 'GENUINE_RAZORPAY_CAPTURED'
    else if (gatewayCheck.checked) classification = 'RAZORPAY_MISMATCH_OR_UNCAPTURED'

    console.log(JSON.stringify({
      database: dbName,
      readOnly: true,
      classification,
      payment: {
        saasPaymentId: sp.saasPaymentId,
        status: sp.status,
        paymentProvider: sp.gatewayMode === 'offline' ? 'offline' : 'razorpay',
        gatewayMode: sp.gatewayMode,
        gatewayKeyIdMasked: maskKey(sp.gatewayKeyId),
        gatewayOrderId: sp.gatewayOrderId,
        gatewayPaymentId: sp.gatewayPaymentId,
        paymentMethod: sp.paymentMethod,
        amountPaise: sp.amountPaise,
        refundedPaise: sp.refundedPaise || 0,
        capturedAt: sp.capturedAt,
        verificationSource: (sp.timeline || []).map((t) => `${t.status}@${t.source}`).join(' -> '),
      },
      gatewayCheck,
      agreement: agr ? {
        agreementNumber: agr.agreementNumber,
        status: agr.status,
        totalContractPaise: agr.totalContractPaise,
        amountPaidPaise: agr.amountPaidPaise,
        balancePaise: agr.balancePaise,
        allowActivationBeforeFullPayment: agr.allowActivationBeforeFullPayment,
      } : null,
      hospital: hosp,
      subscription: sub,
    }, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})

