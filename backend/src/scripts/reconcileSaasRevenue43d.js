/* eslint-disable no-console */
const mongoose = require('mongoose')
const { SaasPayment, SaasInvoice, HospitalSubscription } = require('../models/SaasBilling')

const args = new Set(process.argv.slice(2))
const apply = args.has('--apply')
const allowCloud = args.has('--allow-cloud')

async function main() {
  const uri = process.env.MONGODB_URI || ''
  if (!uri) throw new Error('MONGODB_URI is required')
  const isCloud = uri.startsWith('mongodb+srv://') || (!uri.includes('127.0.0.1') && !uri.includes('localhost'))
  if (isCloud && !allowCloud) {
    throw new Error('Refusing cloud database connection without --allow-cloud')
  }

  await mongoose.connect(uri, { autoIndex: false, autoCreate: false })
  try {
    const dbName = mongoose.connection.name
    const [payments, invoices, subs] = await Promise.all([
      SaasPayment.find({}).lean(),
      SaasInvoice.find({}).sort({ hospital: 1, periodStart: 1 }).lean(),
      HospitalSubscription.find({}).lean(),
    ])

    const invMap = new Map(invoices.map((i) => [String(i._id), i]))
    const subMap = new Map(subs.map((s) => [String(s._id), s]))

    const updates = []
    for (const p of payments) {
      let targetCat = null
      if (p.paymentKind === 'mandate_authorization') targetCat = 'mandate_auth'
      else if (['one_time_license', 'advance_payment', 'installment_payment'].includes(p.paymentKind)) targetCat = 'one_time_license'
      else if (p.paymentKind === 'amc_service') targetCat = 'amc_service'
      else {
        const inv = p.saasInvoice ? invMap.get(String(p.saasInvoice)) : null
        const sub = p.subscription ? subMap.get(String(p.subscription)) : null
        if (inv?.revenueCategory) targetCat = inv.revenueCategory
        else if (sub?.isPerpetual || sub?.licenseType === 'lifetime_perpetual' || sub?.billingCycle === 'one_time') targetCat = 'one_time_license'
        else targetCat = 'recurring_subscription'
      }

      if (!p.revenueCategory || p.revenueCategory !== targetCat) {
        updates.push({ _id: p._id, saasPaymentId: p.saasPaymentId, from: p.revenueCategory || null, to: targetCat, amountPaise: p.amountPaise })
      }
    }

    // Audit overlapping invoice billing periods without mutating issued invoices
    const overlappingInvoices = []
    const byHospital = new Map()
    for (const inv of invoices) {
      if (!inv.periodStart || !inv.periodEnd || inv.status === 'void') continue
      const key = String(inv.hospital)
      const list = byHospital.get(key) || []
      for (const prev of list) {
        if (new Date(inv.periodStart) < new Date(prev.periodEnd) && new Date(inv.periodEnd) > new Date(prev.periodStart)) {
          overlappingInvoices.push({ first: prev.invoiceNumber, second: inv.invoiceNumber, hospital: key })
        }
      }
      list.push(inv)
      byHospital.set(key, list)
    }

    if (apply && updates.length > 0) {
      for (const u of updates) {
        await SaasPayment.updateOne({ _id: u._id }, { $set: { revenueCategory: u.to } })
      }
    }

    console.log(JSON.stringify({
      mode: apply ? 'apply' : 'dry-run',
      database: dbName,
      totalPayments: payments.length,
      paymentsRequiringClassificationUpdate: updates.length,
      updatesPreview: updates.slice(0, 20),
      overlappingInvoicesAuditCount: overlappingInvoices.length,
      overlappingInvoicesPreview: overlappingInvoices.slice(0, 10),
    }, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})

