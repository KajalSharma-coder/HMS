#!/usr/bin/env node
/**
 * Phase 43D.9 — Safe Staging Recovery for CAREFL-5233 Legacy AMC Agreements
 *
 * Targets ONLY Careflow Enterprise Test Hospital (CAREFL-5233) and
 * AMC-2026-000001 (original) / AMC-2026-000002 (duplicate).
 *
 * Verifies zero payments, invoices, refunds, or credits exist for either AMC
 * before reconciling AMC-2026-000001 to unpaid (balancePaise: 2832000) and
 * cancelling duplicate AMC-2026-000002. Preserves the INR 35,400 lifetime
 * software agreement and active perpetual license.
 *
 * Usage:
 *   node backend/src/scripts/reconcileAmc43d9.js --dry-run --allow-cloud
 *   node backend/src/scripts/reconcileAmc43d9.js --apply --allow-cloud
 */

require('dotenv').config()
const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const { SaasAgreement, SaasServiceAgreement } = require('../models/SaasCommercial')
const { HospitalSubscription, SaasInvoice, SaasPayment, SaasRefund, SaasLifecycleEvent } = require('../models/SaasBilling')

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
      throw new Error(`ABORTED: Expected careflow_hms_staging for cloud recovery, got "${dbName}".`)
    }

    const hospital = await Hospital.findOne({ code: 'CAREFL-5233' }).select('name code isActive').lean()
    if (!hospital) throw new Error('Hospital CAREFL-5233 not found.')

    const [amc1, amc2, lifetimeAgr, sub] = await Promise.all([
      SaasServiceAgreement.findOne({ hospital: hospital._id, serviceAgreementNumber: 'AMC-2026-000001' }),
      SaasServiceAgreement.findOne({ hospital: hospital._id, serviceAgreementNumber: 'AMC-2026-000002' }),
      SaasAgreement.findOne({ hospital: hospital._id, agreementNumber: 'AGR/2026-2027/00001' }).lean(),
      HospitalSubscription.findOne({ hospital: hospital._id }).select('subscriptionId status isPerpetual').lean(),
    ])
    if (!amc1 || !amc2) {
      throw new Error(`Expected both AMC-2026-000001 and AMC-2026-000002 for CAREFL-5233 (found: ${Boolean(amc1)}, ${Boolean(amc2)}).`)
    }

    const amcIds = [amc1._id, amc2._id]
    const [linkedPayments, linkedInvoices, amcKindPayments, amcKindInvoices] = await Promise.all([
      SaasPayment.find({ serviceAgreement: { $in: amcIds } }).lean(),
      SaasInvoice.find({ serviceAgreement: { $in: amcIds }, status: { $ne: 'void' } }).lean(),
      SaasPayment.find({ hospital: hospital._id, $or: [{ paymentKind: 'amc_service' }, { revenueCategory: 'amc_service' }], status: { $in: ['captured', 'partially_refunded', 'pending'] } }).lean(),
      SaasInvoice.find({ hospital: hospital._id, revenueCategory: 'amc_service', status: { $ne: 'void' } }).lean(),
    ])
    const paymentIds = [...linkedPayments, ...amcKindPayments].map((p) => p._id)
    const linkedRefunds = paymentIds.length ? await SaasRefund.find({ saasPayment: { $in: paymentIds } }).lean() : []

    if (linkedPayments.length > 0 || linkedInvoices.length > 0 || amcKindPayments.length > 0 || amcKindInvoices.length > 0 || linkedRefunds.length > 0) {
      throw new Error(
        `ABORTED: Conflicting AMC financial records detected (linkedPayments=${linkedPayments.length}, linkedInvoices=${linkedInvoices.length}, amcPayments=${amcKindPayments.length}, amcInvoices=${amcKindInvoices.length}, refunds=${linkedRefunds.length}).`
      )
    }

    const before = {
      database: dbName,
      mode: applyMode ? 'APPLY' : 'DRY_RUN',
      hospital,
      lifetimeAgreement: lifetimeAgr ? {
        agreementNumber: lifetimeAgr.agreementNumber,
        totalContractPaise: lifetimeAgr.totalContractPaise,
        amountPaidPaise: lifetimeAgr.amountPaidPaise,
        balancePaise: lifetimeAgr.balancePaise,
        status: lifetimeAgr.status,
      } : null,
      perpetualSubscription: sub,
      amc1: {
        serviceAgreementNumber: amc1.serviceAgreementNumber,
        totalAmountPaise: amc1.totalAmountPaise,
        amountPaidPaise: amc1.amountPaidPaise || 0,
        balancePaise: amc1.balancePaise,
        paymentStatus: amc1.paymentStatus,
        status: amc1.status,
      },
      amc2: {
        serviceAgreementNumber: amc2.serviceAgreementNumber,
        totalAmountPaise: amc2.totalAmountPaise,
        amountPaidPaise: amc2.amountPaidPaise || 0,
        balancePaise: amc2.balancePaise,
        paymentStatus: amc2.paymentStatus,
        status: amc2.status,
      },
    }

    if (!applyMode) {
      console.log(JSON.stringify({
        before,
        projectedAfter: {
          amc1: { status: 'active', paymentStatus: 'pending', amountPaidPaise: 0, balancePaise: 2832000 },
          amc2: { status: 'cancelled', paymentStatus: 'pending', amountPaidPaise: 0, balancePaise: 2832000 },
          netAmcReceivablePaise: 2832000,
          lifetimeLicensePreserved: Boolean(sub?.isPerpetual && sub?.status === 'active'),
        },
        mutated: false,
      }, null, 2))
      return
    }

    let mutated = false
    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        const locked1 = await SaasServiceAgreement.findById(amc1._id).session(session)
        const locked2 = await SaasServiceAgreement.findById(amc2._id).session(session)
        const eventsToCreate = []

        const total1 = Number(locked1.totalAmountPaise || locked1.amountPaise || 2832000)
        const expectedPeriodKey1 = locked1.startDate && locked1.endDate
          ? `${locked1.serviceType}:${new Date(locked1.startDate).toISOString().slice(0, 10)}:${new Date(locked1.endDate).toISOString().slice(0, 10)}:${locked1.amountPaise}`
          : locked1.periodKey
        const needsReconcile1 = (
          Number(locked1.amountPaidPaise || 0) !== 0
          || Number(locked1.balancePaise ?? -1) !== total1
          || locked1.paymentStatus !== 'pending'
          || locked1.status !== 'active'
          || locked1.periodKey !== expectedPeriodKey1
        )
        if (needsReconcile1) {
          locked1.amountPaidPaise = 0
          locked1.balancePaise = total1
          locked1.paymentStatus = 'pending'
          locked1.status = 'active'
          if (expectedPeriodKey1) locked1.periodKey = expectedPeriodKey1
          await locked1.save({ session })
          eventsToCreate.push({
            hospital: hospital._id,
            eventType: 'saas.service_agreement.reconciled',
            actorRole: 'super_admin',
            source: 'reconcileAmc43d9',
            summary: `Reconciled ${locked1.serviceAgreementNumber} to unpaid pending balance (${total1} paise) after verifying zero payments/credits.`,
          })
          mutated = true
        }

        const total2 = Number(locked2.totalAmountPaise || locked2.amountPaise || 2832000)
        const cancelReason = 'Cancelled duplicate unpaid AMC submission (Phase 43D.9 financial reconciliation)'
        const needsCancel2 = (
          locked2.status !== 'cancelled'
          || Number(locked2.amountPaidPaise || 0) !== 0
          || Number(locked2.balancePaise ?? -1) !== total2
          || locked2.paymentStatus !== 'pending'
        )
        if (needsCancel2) {
          locked2.amountPaidPaise = 0
          locked2.balancePaise = total2
          locked2.paymentStatus = 'pending'
          locked2.status = 'cancelled'
          locked2.cancelledAt = locked2.cancelledAt || new Date()
          locked2.cancellationReason = locked2.cancellationReason || cancelReason
          await locked2.save({ session })
          eventsToCreate.push({
            hospital: hospital._id,
            eventType: 'saas.service_agreement.cancelled',
            actorRole: 'super_admin',
            source: 'reconcileAmc43d9',
            summary: `Cancelled duplicate ${locked2.serviceAgreementNumber}: ${locked2.cancellationReason}`,
          })
          mutated = true
        }

        if (eventsToCreate.length > 0) {
          await SaasLifecycleEvent.create(eventsToCreate, { session, ordered: true })
        }
      })
    } finally {
      await session.endSession()
    }

    const [final1, final2] = await Promise.all([
      SaasServiceAgreement.findById(amc1._id).lean(),
      SaasServiceAgreement.findById(amc2._id).lean(),
    ])
    console.log(JSON.stringify({
      before,
      after: {
        amc1: {
          serviceAgreementNumber: final1.serviceAgreementNumber,
          status: final1.status,
          paymentStatus: final1.paymentStatus,
          amountPaidPaise: final1.amountPaidPaise,
          balancePaise: final1.balancePaise,
          periodKey: final1.periodKey,
        },
        amc2: {
          serviceAgreementNumber: final2.serviceAgreementNumber,
          status: final2.status,
          paymentStatus: final2.paymentStatus,
          amountPaidPaise: final2.amountPaidPaise,
          balancePaise: final2.balancePaise,
          cancellationReason: final2.cancellationReason,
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

