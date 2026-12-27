#!/usr/bin/env node
/**
 * Phase 43D.8 — CAREFL-5233 AMC & Hosting Diagnostic and Duplicate Cleanup Utility
 *
 * Inspects all SaasServiceAgreement records for Careflow Enterprise Test Hospital (CAREFL-5233).
 *
 * Usage:
 *   node backend/src/scripts/auditAmc43d8.js --dry-run --allow-cloud
 *   node backend/src/scripts/auditAmc43d8.js --cancel-duplicates --allow-cloud
 */

require('dotenv').config()
const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const { SaasServiceAgreement } = require('../models/SaasCommercial')
const { SaasLifecycleEvent } = require('../models/SaasBilling')

const args = process.argv.slice(2)
const cancelDuplicates = args.includes('--cancel-duplicates')
const allowCloud = args.includes('--allow-cloud')
const codeArg = args.find((a) => a.startsWith('--hospital='))
const hospitalCode = codeArg ? codeArg.split('=')[1].trim() : 'CAREFL-5233'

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
      throw new Error(`ABORTED: Expected careflow_hms_staging for cloud AMC audit, got "${dbName}".`)
    }

    const hospital = await Hospital.findOne({ code: hospitalCode }).select('name code isActive').lean()
    if (!hospital) throw new Error(`Hospital ${hospitalCode} not found in "${dbName}".`)

    const list = await SaasServiceAgreement.find({ hospital: hospital._id }).sort({ createdAt: 1 }).lean()
    const seenKeys = new Map()
    const duplicateIds = []
    for (const sa of list) {
      if (sa.status === 'cancelled') continue
      const key = [
        sa.serviceType,
        sa.amountPaise,
        sa.startDate ? new Date(sa.startDate).toISOString().slice(0, 10) : '',
        sa.endDate ? new Date(sa.endDate).toISOString().slice(0, 10) : '',
      ].join('|')
      if (seenKeys.has(key)) duplicateIds.push(sa._id)
      else seenKeys.set(key, sa.serviceAgreementNumber)
    }

    if (!cancelDuplicates || duplicateIds.length === 0) {
      console.log(JSON.stringify({
        database: dbName,
        mode: cancelDuplicates ? 'APPLY' : 'DRY_RUN',
        hospital,
        totalAgreements: list.length,
        duplicateCount: duplicateIds.length,
        agreements: list.map((sa) => ({
          serviceAgreementNumber: sa.serviceAgreementNumber,
          title: sa.title,
          serviceType: sa.serviceType,
          amountPaise: sa.amountPaise,
          gstRatePercent: sa.gstRatePercent,
          gstAmountPaise: sa.gstAmountPaise,
          totalAmountPaise: sa.totalAmountPaise,
          amountPaidPaise: sa.amountPaidPaise || 0,
          balancePaise: sa.balancePaise ?? (sa.paymentStatus === 'paid' ? 0 : sa.totalAmountPaise),
          startDate: sa.startDate,
          endDate: sa.endDate,
          status: sa.status,
          paymentStatus: sa.paymentStatus,
          isDuplicate: duplicateIds.some((id) => String(id) === String(sa._id)),
        })),
        mutated: false,
      }, null, 2))
      return
    }

    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        for (const dupId of duplicateIds) {
          const doc = await SaasServiceAgreement.findById(dupId).session(session)
          if (doc && doc.status !== 'cancelled') {
            doc.status = 'cancelled'
            doc.cancelledAt = new Date()
            doc.cancellationReason = 'Cancelled duplicate AMC submission (Phase 43D.8 cleanup)'
            await doc.save({ session })
            await SaasLifecycleEvent.create([{
              hospital: hospital._id,
              eventType: 'saas.service_agreement.cancelled',
              actorRole: 'super_admin',
              source: 'auditAmc43d8',
              summary: `Cancelled duplicate ${doc.serviceAgreementNumber}`,
            }], { session })
          }
        }
      })
    } finally {
      await session.endSession()
    }

    console.log(JSON.stringify({
      database: dbName,
      mode: 'APPLY',
      hospital,
      cancelledDuplicates: duplicateIds.length,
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

