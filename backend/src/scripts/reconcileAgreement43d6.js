#!/usr/bin/env node
/**
 * Phase 43D.6 — Staging-Only Agreement Installment Reconciliation Utility
 *
 * Safely reconciles installment paid/remaining/status fields on an existing
 * SaasAgreement (default: AGR/2026-2027/00001) from existing net verified
 * SaasPayments without creating new payments or altering contract totals.
 *
 * Usage:
 *   node backend/src/scripts/reconcileAgreement43d6.js --dry-run --allow-cloud
 *   node backend/src/scripts/reconcileAgreement43d6.js --apply --allow-cloud
 */

require('dotenv').config()
const mongoose = require('mongoose')
const { SaasAgreement } = require('../models/SaasCommercial')
const { SaasPayment, SaasLifecycleEvent } = require('../models/SaasBilling')
const { reconcileAgreementPayments } = require('../services/saasBilling')

const args = process.argv.slice(2)
const applyMode = args.includes('--apply')
const allowCloud = args.includes('--allow-cloud')
const agrArg = args.find((a) => a.startsWith('--agreement='))
const agreementNumber = agrArg ? agrArg.split('=')[1].trim() : 'AGR/2026-2027/00001'

function summarizeInstallments(agr) {
  return (agr.installments || []).map((i) => ({
    installmentNumber: i.installmentNumber,
    label: i.label,
    amountPaise: i.amountPaise,
    paidPaise: i.paidPaise || 0,
    remainingPaise: Math.max(0, Number(i.amountPaise || 0) - Number(i.paidPaise || 0)),
    status: i.status,
  }))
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
      throw new Error(`ABORTED: Expected careflow_hms_staging for cloud reconciliation, got "${dbName}".`)
    }

    const agr = await SaasAgreement.findOne({ agreementNumber })
    if (!agr) {
      throw new Error(`Agreement ${agreementNumber} not found in database "${dbName}".`)
    }

    const payments = await SaasPayment.find({
      agreement: agr._id,
      status: { $in: ['captured', 'partially_refunded'] },
    }).sort({ capturedAt: 1, createdAt: 1 }).lean()

    const verifiedNetPaidPaise = payments.reduce(
      (s, p) => s + Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0)),
      0
    )

    const before = {
      database: dbName,
      mode: applyMode ? 'APPLY' : 'DRY_RUN',
      agreementNumber: agr.agreementNumber,
      totalContractPaise: agr.totalContractPaise,
      amountPaidPaise: agr.amountPaidPaise,
      balancePaise: agr.balancePaise,
      verifiedNetPaidPaise,
      paymentCount: payments.length,
      installments: summarizeInstallments(agr),
    }

    if (!applyMode) {
      // Simulate in-memory without writing
      const cloned = new SaasAgreement(agr.toObject())
      const netByInst = new Map()
      let unallocatedNetPaise = 0
      for (const p of payments) {
        const net = Math.max(0, Number(p.amountPaise || 0) - Number(p.refundedPaise || 0))
        if (net <= 0) continue
        if (p.installmentIndex !== null && p.installmentIndex !== undefined) {
          netByInst.set(Number(p.installmentIndex), (netByInst.get(Number(p.installmentIndex)) || 0) + net)
        } else {
          unallocatedNetPaise += net
        }
      }
      const sorted = [...cloned.installments].sort((a, b) => Number(a.installmentNumber) - Number(b.installmentNumber))
      const totalInstPaise = sorted.reduce((s, i) => s + Number(i.amountPaise || 0), 0)
      const unscheduled = Math.max(0, Number(cloned.totalContractPaise || 0) - totalInstPaise)
      let excess = unallocatedNetPaise - Math.min(unscheduled, unallocatedNetPaise)
      for (const inst of sorted) {
        const explicit = Math.min(Number(inst.amountPaise || 0), netByInst.get(Number(inst.installmentNumber)) || 0)
        const rem = Math.max(0, Number(inst.amountPaise || 0) - explicit)
        const casc = Math.min(rem, excess)
        excess -= casc
        inst.paidPaise = Math.min(Number(inst.amountPaise || 0), explicit + casc)
        inst.status = inst.paidPaise >= inst.amountPaise ? 'paid' : (inst.paidPaise > 0 ? 'partial' : 'pending')
      }
      console.log(JSON.stringify({
        before,
        projectedAfter: {
          amountPaidPaise: Math.min(cloned.totalContractPaise, verifiedNetPaidPaise),
          balancePaise: Math.max(0, cloned.totalContractPaise - Math.min(cloned.totalContractPaise, verifiedNetPaidPaise)),
          installments: summarizeInstallments(cloned),
        },
        mutated: false,
      }, null, 2))
      return
    }

    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        const lockedAgr = await SaasAgreement.findById(agr._id).session(session)
        await reconcileAgreementPayments(lockedAgr, session)
        await SaasLifecycleEvent.create([{
          hospital: lockedAgr.hospital,
          subscription: lockedAgr.subscription,
          eventType: 'saas.agreement.installments_reconciled',
          actorRole: 'super_admin',
          source: 'reconcileAgreement43d6',
          summary: `Reconciled installment allocation for ${lockedAgr.agreementNumber} (net paid ${lockedAgr.amountPaidPaise} paise, balance ${lockedAgr.balancePaise} paise).`,
        }], { session })
      })
    } finally {
      await session.endSession()
    }

    const refreshed = await SaasAgreement.findById(agr._id).lean()
    console.log(JSON.stringify({
      before,
      after: {
        amountPaidPaise: refreshed.amountPaidPaise,
        balancePaise: refreshed.balancePaise,
        status: refreshed.status,
        installments: summarizeInstallments(refreshed),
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

