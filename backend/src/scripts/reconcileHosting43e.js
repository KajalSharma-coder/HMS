#!/usr/bin/env node
/**
 * Phase 43E — Staging Hosting Renewal & Commercial Audit Utility (CAREFL-5233)
 *
 * Targets CAREFL-5233 AMC-2026-000005 to fix stale nextRenewalDate (2027-12-24 -> 2027-01-24)
 * and populate canonical periodKey, while auditing AMC-2026-000001..000005, AGR/2026-2027/00001,
 * and SPAY-2026-000006 without altering any paid amounts or creating payments.
 *
 * Usage:
 *   node backend/src/scripts/reconcileHosting43e.js --dry-run --allow-cloud
 *   node backend/src/scripts/reconcileHosting43e.js --apply --allow-cloud
 */

require('dotenv').config()
const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const { SaasAgreement, SaasServiceAgreement } = require('../models/SaasCommercial')
const { HospitalSubscription, SaasPayment, SaasLifecycleEvent } = require('../models/SaasBilling')
const { buildServicePeriodKey, maskKey, resolveDigiskyCredentials } = require('../services/saasBilling')

const args = process.argv.slice(2)
const applyMode = args.includes('--apply')
const allowCloud = args.includes('--allow-cloud')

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
      throw new Error(`ABORTED: Expected careflow_hms_staging for cloud reconciliation, got "${dbName}".`)
    }

    const hospital = await Hospital.findOne({ code: 'CAREFL-5233' }).select('name code isActive').lean()
    if (!hospital) throw new Error('Hospital CAREFL-5233 not found.')

    const [hosting5, allAmcs, lifetimeAgr, sub, spay6] = await Promise.all([
      SaasServiceAgreement.findOne({ hospital: hospital._id, serviceAgreementNumber: 'AMC-2026-000005' }),
      SaasServiceAgreement.find({ hospital: hospital._id }).sort({ createdAt: 1 }).lean(),
      SaasAgreement.findOne({ hospital: hospital._id, agreementNumber: 'AGR/2026-2027/00001' }).lean(),
      HospitalSubscription.findOne({ hospital: hospital._id }).select('subscriptionId status isPerpetual').lean(),
      SaasPayment.findOne({ saasPaymentId: 'SPAY-2026-000006' }).lean(),
    ])
    if (!hosting5) throw new Error('AMC-2026-000005 not found for CAREFL-5233.')

    let spay6GatewayCheck = { checked: false, reason: 'No SPAY-2026-000006 or credentials missing' }
    if (spay6?.gatewayPaymentId) {
      const creds = resolveDigiskyCredentials(spay6.gatewayMode === 'live' ? 'live' : 'test')
      if (creds.configured) {
        try {
          const resp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(spay6.gatewayPaymentId)}`, {
            method: 'GET',
            headers: { Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}` },
            signal: AbortSignal.timeout(10_000),
          })
          const gw = await resp.json().catch(() => ({}))
          spay6GatewayCheck = {
            checked: true,
            httpStatus: resp.status,
            gatewayStatus: gw?.status || null,
            gatewayAmountPaise: gw?.amount || null,
            gatewayOrderIdMatch: gw?.order_id === spay6.gatewayOrderId,
          }
        } catch (err) {
          spay6GatewayCheck = { checked: true, error: err.message }
        }
      }
    }

    const expectedEnd = new Date(hosting5.endDate)
    const expectedPeriodKey = buildServicePeriodKey(hosting5.serviceType, hosting5.startDate, hosting5.endDate, hosting5.amountPaise)
    const before = {
      database: dbName,
      mode: applyMode ? 'APPLY' : 'DRY_RUN',
      hospital,
      perpetualSubscription: sub,
      lifetimeAgreement: lifetimeAgr ? { agreementNumber: lifetimeAgr.agreementNumber, status: lifetimeAgr.status, amountPaidPaise: lifetimeAgr.amountPaidPaise, balancePaise: lifetimeAgr.balancePaise } : null,
      spay6: spay6 ? {
        saasPaymentId: spay6.saasPaymentId,
        status: spay6.status,
        gatewayMode: spay6.gatewayMode,
        gatewayKeyIdMasked: maskKey(spay6.gatewayKeyId),
        gatewayOrderId: spay6.gatewayOrderId,
        gatewayPaymentId: spay6.gatewayPaymentId,
        amountPaise: spay6.amountPaise,
        gatewayCheck: spay6GatewayCheck,
      } : null,
      hosting5: {
        serviceAgreementNumber: hosting5.serviceAgreementNumber,
        serviceType: hosting5.serviceType,
        renewalFrequency: hosting5.renewalFrequency,
        startDate: hosting5.startDate,
        endDate: hosting5.endDate,
        nextRenewalDate: hosting5.nextRenewalDate,
        periodKey: hosting5.periodKey || '',
        expectedNextRenewalDate: expectedEnd,
        expectedPeriodKey,
      },
      serviceAgreementsCount: allAmcs.length,
    }

    if (!applyMode) {
      console.log(JSON.stringify({ before, mutated: false }, null, 2))
      return
    }

    let mutated = false
    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        const locked = await SaasServiceAgreement.findById(hosting5._id).session(session)
        const curNext = locked.nextRenewalDate ? new Date(locked.nextRenewalDate).toISOString().slice(0, 10) : ''
        const expNext = expectedEnd.toISOString().slice(0, 10)
        if (curNext !== expNext || locked.periodKey !== expectedPeriodKey) {
          locked.nextRenewalDate = expectedEnd
          locked.periodKey = expectedPeriodKey
          await locked.save({ session })
          await SaasLifecycleEvent.create([{
            hospital: hospital._id,
            eventType: 'saas.service_agreement.reconciled',
            actorRole: 'super_admin',
            source: 'reconcileHosting43e',
            summary: `Reconciled ${locked.serviceAgreementNumber} nextRenewalDate to ${expNext} and populated canonical periodKey.`,
          }], { session, ordered: true })
          mutated = true
        }
      })
    } finally {
      await session.endSession()
    }

    const final5 = await SaasServiceAgreement.findById(hosting5._id).lean()
    console.log(JSON.stringify({
      before,
      after: {
        hosting5: {
          serviceAgreementNumber: final5.serviceAgreementNumber,
          nextRenewalDate: final5.nextRenewalDate,
          periodKey: final5.periodKey,
          amountPaidPaise: final5.amountPaidPaise,
          balancePaise: final5.balancePaise,
          paymentStatus: final5.paymentStatus,
          status: final5.status,
        },
      },
      mutated,
    }, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})

