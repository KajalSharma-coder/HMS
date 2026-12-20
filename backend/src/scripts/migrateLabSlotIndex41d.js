require('dotenv').config({ quiet: true })
const mongoose = require('mongoose')
const { resolveMongoUri, sanitizeMessage } = require('../config/db')
const TestBooking = require('../models/TestBooking')

const VALID_BOOKING_STATUSES = ['pending', 'confirmed', 'sample_collected', 'processing', 'completed', 'cancelled', 'rejected']
const TARGET_INDEX_NAME = 'hospital_1_assignedLab_1_preferredDate_1_slotStart_1_slotNumber_1'
const TARGET_KEY = { hospital: 1, assignedLab: 1, preferredDate: 1, slotStart: 1, slotNumber: 1 }
const TARGET_PARTIAL = { slotReserved: true }

function parseArgs(argv) {
  const args = new Set(argv.slice(2))
  const mode = args.has('--rollback') ? 'rollback' : args.has('--apply') ? 'apply' : 'dry-run'
  return {
    mode,
    allowCloud: args.has('--allow-cloud'),
  }
}

function stableJson(value) {
  if (value === null || value === undefined) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']'
  const keys = Object.keys(value).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableJson(value[k])).join(',') + '}'
}

function keySignature(keyObj) {
  return JSON.stringify(Object.entries(keyObj || {}))
}

function isTargetIndex(idx) {
  return (
    idx &&
    keySignature(idx.key) === keySignature(TARGET_KEY) &&
    Boolean(idx.unique) === true &&
    stableJson(idx.partialFilterExpression || null) === stableJson(TARGET_PARTIAL)
  )
}

function isObsoleteSlotIndex(idx) {
  if (!idx || !idx.unique) return false
  if (isTargetIndex(idx)) return false
  const keys = Object.keys(idx.key || {})
  return keys.includes('preferredDate') && keys.includes('slotStart')
}

async function inspectLabSlotCollection(collection) {
  const indexes = await collection.indexes()
  const targetIndex = indexes.find(isTargetIndex) || null
  const obsoleteIndexes = indexes.filter(isObsoleteSlotIndex)

  const [
    totalDocuments,
    newKeyDuplicates,
    legacyKeyDuplicates,
    missingSlotNumber,
    missingActiveSlotNumber,
    missingInactiveSlotNumber,
    backfillConflicts,
    missingAssignedLab,
    missingSlotReserved,
    invalidBookingStatus,
  ] = await Promise.all([
    collection.countDocuments({}),
    collection.aggregate([
      { $match: { slotReserved: true } },
      {
        $group: {
          _id: {
            hospital: '$hospital',
            assignedLab: '$assignedLab',
            preferredDate: '$preferredDate',
            slotStart: '$slotStart',
            slotNumber: '$slotNumber',
          },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
      { $count: 'count' },
    ]).toArray(),
    collection.aggregate([
      { $match: { slotReserved: true } },
      {
        $group: {
          _id: {
            hospital: '$hospital',
            preferredDate: '$preferredDate',
            slotStart: '$slotStart',
          },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
      { $count: 'count' },
    ]).toArray(),
    collection.countDocuments({ $or: [{ slotNumber: null }, { slotNumber: { $exists: false } }] }),
    collection.countDocuments({ slotReserved: true, $or: [{ slotNumber: null }, { slotNumber: { $exists: false } }] }),
    collection.countDocuments({ slotReserved: { $ne: true }, $or: [{ slotNumber: null }, { slotNumber: { $exists: false } }] }),
    collection.aggregate([
      { $match: { slotReserved: true, $or: [{ slotNumber: null }, { slotNumber: { $exists: false } }] } },
      {
        $group: {
          _id: {
            hospital: '$hospital',
            assignedLab: '$assignedLab',
            preferredDate: '$preferredDate',
            slotStart: '$slotStart',
          },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
      { $count: 'count' },
    ]).toArray(),
    collection.countDocuments({ assignedLab: { $exists: false } }),
    collection.countDocuments({ slotReserved: { $exists: false } }),
    collection.countDocuments({ bookingStatus: { $nin: VALID_BOOKING_STATUSES } }),
  ])

  return {
    totalDocuments,
    indexes,
    targetIndex,
    isAlreadyMigrated: Boolean(targetIndex && obsoleteIndexes.length === 0 && missingActiveSlotNumber === 0),
    obsoleteIndexes: obsoleteIndexes.map((idx) => ({
      name: idx.name,
      key: idx.key,
      unique: Boolean(idx.unique),
      partialFilterExpression: idx.partialFilterExpression || null,
    })),
    checks: {
      newKeyDuplicateCount: newKeyDuplicates[0]?.count || 0,
      legacyKeyDuplicateCount: legacyKeyDuplicates[0]?.count || 0,
      missingSlotNumberCount: missingSlotNumber,
      backfillEligibleActiveCount: missingActiveSlotNumber,
      inactiveMissingSlotNumberCount: missingInactiveSlotNumber,
      proposedBackfillConflicts: backfillConflicts[0]?.count || 0,
      missingAssignedLabCount: missingAssignedLab,
      missingSlotReservedCount: missingSlotReserved,
      invalidBookingStatusCount: invalidBookingStatus,
    },
  }
}

async function applyLabSlotMigration(collection) {
  const preflight = await inspectLabSlotCollection(collection)
  if (preflight.checks.newKeyDuplicateCount > 0) {
    throw new Error(`Cannot create replacement slot index: ${preflight.checks.newKeyDuplicateCount} duplicate slot reservations exist under the new capacity key`)
  }
  if (preflight.checks.invalidBookingStatusCount > 0) {
    throw new Error(`Cannot safely migrate: ${preflight.checks.invalidBookingStatusCount} bookings have invalid bookingStatus values`)
  }
  if (preflight.checks.proposedBackfillConflicts > 0) {
    throw new Error(`Cannot safely backfill slotNumber=1: ${preflight.checks.proposedBackfillConflicts} active slot groups have multiple legacy bookings missing slotNumber`)
  }
  if (preflight.checks.backfillEligibleActiveCount > 0 && preflight.checks.legacyKeyDuplicateCount > 0) {
    throw new Error(`Cannot safely assign deterministic slotNumber=1: ${preflight.checks.legacyKeyDuplicateCount} legacy slot duplicates exist`)
  }
  if (preflight.isAlreadyMigrated) {
    return { stage: 'no_op', message: 'Replacement partial unique index exists, no obsolete slot index remains, and all active reserved bookings have slotNumber.', preflight }
  }

  // Step 1: Idempotently backfill slotNumber=1 ONLY for active reserved legacy bookings missing slotNumber.
  // Inactive/cancelled/rejected bookings (slotReserved !== true) are intentionally left untouched.
  let backfilledActiveCount = 0
  if (preflight.checks.backfillEligibleActiveCount > 0) {
    const backfillRes = await collection.updateMany(
      { slotReserved: true, $or: [{ slotNumber: null }, { slotNumber: { $exists: false } }] },
      { $set: { slotNumber: 1 } }
    )
    backfilledActiveCount = backfillRes.modifiedCount
  }

  const afterBackfill = await inspectLabSlotCollection(collection)
  if (afterBackfill.checks.backfillEligibleActiveCount > 0) {
    throw new Error(`Backfill incomplete: ${afterBackfill.checks.backfillEligibleActiveCount} active reserved bookings still missing slotNumber`)
  }
  if (afterBackfill.checks.newKeyDuplicateCount > 0) {
    throw new Error(`Backfill introduced ${afterBackfill.checks.newKeyDuplicateCount} slot conflicts; aborting before index change`)
  }

  // Step 2: Create and verify the replacement partial unique index BEFORE removing obsolete index(es)
  if (!afterBackfill.targetIndex) {
    await collection.createIndex(TARGET_KEY, {
      name: TARGET_INDEX_NAME,
      unique: true,
      background: true,
      partialFilterExpression: TARGET_PARTIAL,
    })
  }
  const midIndexes = await collection.indexes()
  const verifiedTarget = midIndexes.find(isTargetIndex)
  if (!verifiedTarget) {
    throw new Error('Replacement partial unique index could not be verified; obsolete indexes were NOT dropped.')
  }

  // Step 3: Drop only confirmed obsolete slot unique index(es)
  const dropped = []
  for (const obs of afterBackfill.obsoleteIndexes) {
    await collection.dropIndex(obs.name)
    dropped.push(obs.name)
  }

  const postflight = await inspectLabSlotCollection(collection)
  if (!postflight.isAlreadyMigrated) {
    throw new Error('Post-migration verification failed: expected index and backfill state was not achieved.')
  }

  return {
    stage: 'verified',
    backfilledActiveCount,
    inactiveUntouchedCount: preflight.checks.inactiveMissingSlotNumberCount,
    createdOrVerifiedIndex: postflight.targetIndex.name,
    droppedObsoleteIndexes: dropped,
    totalDocumentsBefore: preflight.totalDocuments,
    totalDocumentsAfter: postflight.totalDocuments,
    checks: postflight.checks,
  }
}

async function rollbackLabSlotMigration(collection, { legacyKey = { hospital: 1, preferredDate: 1, slotStart: 1 } } = {}) {
  const preflight = await inspectLabSlotCollection(collection)
  if (preflight.checks.legacyKeyDuplicateCount > 0) {
    throw new Error(`Cannot rollback to legacy unique slot index: ${preflight.checks.legacyKeyDuplicateCount} slots already contain multiple reserved bookings under capacity rules`)
  }
  const legacyName = Object.entries(legacyKey).map(([k, v]) => `${k}_${v}`).join('_')
  const alreadyHasLegacy = preflight.indexes.some((idx) => keySignature(idx.key) === keySignature(legacyKey) && idx.unique)
  if (!alreadyHasLegacy) {
    await collection.createIndex(legacyKey, {
      name: legacyName,
      unique: true,
      background: true,
      partialFilterExpression: { slotReserved: true },
    })
  }
  if (preflight.targetIndex) {
    await collection.dropIndex(preflight.targetIndex.name)
  }
  const postflight = await inspectLabSlotCollection(collection)
  return {
    stage: 'rolled_back',
    restoredLegacyIndex: legacyName,
    droppedTargetIndex: preflight.targetIndex?.name || null,
    totalDocumentsAfter: postflight.totalDocuments,
  }
}

async function main() {
  const { mode, allowCloud } = parseArgs(process.argv)
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || 'development').toLowerCase()
  if (['staging', 'production'].includes(deployEnv) && mode !== 'dry-run' && !allowCloud) {
    throw new Error(`Refusing to ${mode} lab slot index migration in HMS_DEPLOY_ENV=${deployEnv} without --allow-cloud`)
  }

  const uri = resolveMongoUri()
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: false,
    autoCreate: false,
  })
  try {
    const dbName = mongoose.connection.name
    const collection = TestBooking.collection
    const preflight = await inspectLabSlotCollection(collection)

    console.log(JSON.stringify({
      stage: 'preflight',
      mode,
      dbName,
      deployEnv,
      totalDocuments: preflight.totalDocuments,
      targetIndexPresent: Boolean(preflight.targetIndex),
      isAlreadyMigrated: preflight.isAlreadyMigrated,
      obsoleteIndexes: preflight.obsoleteIndexes,
      checks: preflight.checks,
    }, null, 2))

    if (mode === 'dry-run') return

    if (mode === 'apply') {
      const result = await applyLabSlotMigration(collection)
      console.log(JSON.stringify(result, null, 2))
      return
    }

    if (mode === 'rollback') {
      const result = await rollbackLabSlotMigration(collection)
      console.log(JSON.stringify(result, null, 2))
    }
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(sanitizeMessage(err?.message || 'Lab slot index migration failed'))
    process.exitCode = 1
  })
}

module.exports = {
  inspectLabSlotCollection,
  applyLabSlotMigration,
  rollbackLabSlotMigration,
  isTargetIndex,
  isObsoleteSlotIndex,
  TARGET_INDEX_NAME,
  TARGET_KEY,
  TARGET_PARTIAL,
}

