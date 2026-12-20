require('dotenv').config()
const mongoose = require('mongoose')
const { resolveMongoUri, sanitizeMessage } = require('../config/db')
const LedgerEntry = require('../models/LedgerEntry')

const NON_ADJUSTMENT_TYPES = ['payment_received', 'refund_issued', 'expense_recorded', 'pharmacy_sale']
const TARGET_INDEX_NAME = 'referenceId_1_entryType_1'

function parseArgs(argv) {
  const args = new Set(argv.slice(2))
  const mode = args.has('--rollback') ? 'rollback' : args.has('--apply') ? 'apply' : 'dry-run'
  return {
    mode,
    allowCloud: args.has('--allow-cloud'),
  }
}

async function inspectCollection(collection) {
  const indexes = await collection.indexes()
  const target = indexes.find((idx) => idx.name === TARGET_INDEX_NAME) || null
  const duplicates = await collection.aggregate([
    { $match: { entryType: { $in: NON_ADJUSTMENT_TYPES } } },
    { $group: { _id: { referenceId: '$referenceId', entryType: '$entryType' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: 10 },
  ]).toArray()

  const adjustmentDuplicates = await collection.aggregate([
    { $match: { entryType: 'adjustment' } },
    { $group: { _id: { referenceId: '$referenceId', entryType: '$entryType' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: 10 },
  ]).toArray()

  return { indexes, target, duplicates, adjustmentDuplicates }
}

async function main() {
  const { mode, allowCloud } = parseArgs(process.argv)
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || 'development').toLowerCase()
  if (['staging', 'production'].includes(deployEnv) && mode !== 'dry-run' && !allowCloud) {
    throw new Error(`Refusing to ${mode} index migration in HMS_DEPLOY_ENV=${deployEnv} without --allow-cloud`)
  }

  const uri = resolveMongoUri()
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
  try {
    const dbName = mongoose.connection.name
    const collection = LedgerEntry.collection
    const preflight = await inspectCollection(collection)
    const isAlreadyPartial = Boolean(
      preflight.target?.unique &&
      preflight.target?.partialFilterExpression?.entryType?.$in?.length === NON_ADJUSTMENT_TYPES.length
    )

    console.log(JSON.stringify({
      stage: 'preflight',
      mode,
      dbName,
      deployEnv,
      existingTargetIndex: preflight.target,
      isAlreadyPartial,
      nonAdjustmentDuplicateCount: preflight.duplicates.length,
      multipleAdjustmentsPerPaymentCount: preflight.adjustmentDuplicates.length,
    }, null, 2))

    if (mode === 'dry-run') return

    if (mode === 'apply') {
      if (preflight.duplicates.length > 0) {
        throw new Error(`Cannot create partial unique index: ${preflight.duplicates.length} duplicate non-adjustment entries exist`)
      }
      if (isAlreadyPartial) {
        console.log('Target partial unique index already exists; no changes needed.')
        return
      }
      if (preflight.target) {
        await collection.dropIndex(TARGET_INDEX_NAME)
        console.log(`Dropped legacy index ${TARGET_INDEX_NAME}`)
      }
      await collection.createIndex(
        { referenceId: 1, entryType: 1 },
        {
          name: TARGET_INDEX_NAME,
          unique: true,
          background: true,
          partialFilterExpression: { entryType: { $in: NON_ADJUSTMENT_TYPES } },
        }
      )
      const post = await inspectCollection(collection)
      console.log(JSON.stringify({ stage: 'verified', index: post.target }, null, 2))
      return
    }

    if (mode === 'rollback') {
      if (preflight.adjustmentDuplicates.length > 0) {
        throw new Error('Cannot rollback to full unique index: multiple adjustments per payment already exist')
      }
      if (preflight.target) {
        await collection.dropIndex(TARGET_INDEX_NAME)
      }
      await collection.createIndex(
        { referenceId: 1, entryType: 1 },
        { name: TARGET_INDEX_NAME, unique: true, background: true }
      )
      const post = await inspectCollection(collection)
      console.log(JSON.stringify({ stage: 'rolled_back', index: post.target }, null, 2))
    }
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(sanitizeMessage(err?.message || 'Migration failed'))
    process.exitCode = 1
  })
}

module.exports = { inspectCollection, NON_ADJUSTMENT_TYPES, TARGET_INDEX_NAME }
