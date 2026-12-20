const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')

process.env.NODE_ENV = 'test'

const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const {
  inspectLabSlotCollection,
  applyLabSlotMigration,
  rollbackLabSlotMigration,
} = require('../src/scripts/migrateLabSlotIndex41d')

let colName
let collection
let hospitalId
let patientId
let testId
let activeLegacyId
let cancelledLegacyId

before(async () => {
  const target = resolveTestTarget()
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(target.uri, { autoIndex: false, autoCreate: false })
  }
  await verifyConnectedTestDatabase(mongoose.connection, target)

  colName = `tb_mig_test_${crypto.randomBytes(4).toString('hex')}`
  collection = mongoose.connection.db.collection(colName)
  hospitalId = new mongoose.Types.ObjectId()
  patientId = new mongoose.Types.ObjectId()
  testId = new mongoose.Types.ObjectId()

  // Seed legacy obsolete unique slot index + 1 active legacy booking missing slotNumber + 1 cancelled legacy booking missing slotNumber
  await collection.createIndex(
    { hospital: 1, preferredDate: 1, slotStart: 1 },
    { name: 'hospital_1_preferredDate_1_slotStart_1', unique: true, partialFilterExpression: { slotReserved: true } }
  )
  activeLegacyId = `TB-HIST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  cancelledLegacyId = `TB-CANC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  await collection.insertMany([
    {
      bookingId: activeLegacyId,
      hospital: hospitalId,
      patient: patientId,
      sampleId: `SMP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      items: [{ test: testId, name: 'CBC', category: 'Blood Tests', price: 300, requiresSample: true }],
      totalAmount: 300,
      preferredDate: new Date('2026-12-25T00:00:00.000Z'),
      slotStart: '09:00',
      slotReserved: true,
      assignedLab: 'General Lab',
      bookingStatus: 'confirmed',
    },
    {
      bookingId: cancelledLegacyId,
      hospital: hospitalId,
      patient: patientId,
      items: [{ test: testId, name: 'CBC', category: 'Blood Tests', price: 300, requiresSample: true }],
      totalAmount: 300,
      preferredDate: new Date('2026-12-25T00:00:00.000Z'),
      slotStart: '09:00',
      slotReserved: false,
      assignedLab: 'General Lab',
      bookingStatus: 'cancelled',
    },
  ])
})

after(async () => {
  if (collection) {
    await collection.drop().catch(() => {})
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect()
  }
})

test('migrateLabSlotIndex41d: backfills active legacy slotNumber=1, leaves cancelled untouched, replaces index safely, enforces capacity, and guards rollback', async () => {
  // 1. Dry-run reports exact active vs inactive counts without modifying documents
  const pre = await inspectLabSlotCollection(collection)
  assert.equal(pre.isAlreadyMigrated, false)
  assert.equal(pre.totalDocuments, 2)
  assert.equal(pre.checks.missingSlotNumberCount, 2)
  assert.equal(pre.checks.backfillEligibleActiveCount, 1)
  assert.equal(pre.checks.inactiveMissingSlotNumberCount, 1)
  assert.equal(pre.checks.proposedBackfillConflicts, 0)
  assert.equal(pre.obsoleteIndexes.length, 1)
  assert.equal(pre.obsoleteIndexes[0].name, 'hospital_1_preferredDate_1_slotStart_1')

  // 2. Apply backfills active reserved booking ONLY, creates replacement index BEFORE dropping obsolete index
  const applied = await applyLabSlotMigration(collection)
  assert.equal(applied.stage, 'verified')
  assert.equal(applied.backfilledActiveCount, 1)
  assert.equal(applied.inactiveUntouchedCount, 1)
  assert.deepEqual(applied.droppedObsoleteIndexes, ['hospital_1_preferredDate_1_slotStart_1'])
  assert.equal(applied.totalDocumentsBefore, 2)
  assert.equal(applied.totalDocumentsAfter, 2)

  // Verify active legacy booking got slotNumber=1 while cancelled stayed missing
  const activeDoc = await collection.findOne({ bookingId: activeLegacyId })
  const cancelledDoc = await collection.findOne({ bookingId: cancelledLegacyId })
  assert.equal(activeDoc.slotNumber, 1)
  assert.equal(cancelledDoc.slotNumber, undefined)

  // 3. Repeated apply is safely idempotent (no-op)
  const repeat = await applyLabSlotMigration(collection)
  assert.equal(repeat.stage, 'no_op')

  // 4. Attempting to book slotNumber=1 over the backfilled legacy booking is rejected (E11000)
  const slotDate = new Date('2026-12-25T00:00:00.000Z')
  await assert.rejects(
    () => collection.insertOne({
      bookingId: `TB-OVER-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      hospital: hospitalId,
      patient: patientId,
      items: [{ test: testId, name: 'CBC', category: 'Blood Tests', price: 300, requiresSample: true }],
      totalAmount: 300,
      preferredDate: slotDate,
      slotStart: '09:00',
      slotNumber: 1,
      slotReserved: true,
      assignedLab: 'General Lab',
      bookingStatus: 'pending',
    }),
    (err) => err && err.code === 11000
  )

  // 5. Multiple valid bookings within capacity (slotNumber 2) succeed
  await collection.insertOne({
    bookingId: `TB-CAP2-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    hospital: hospitalId,
    patient: patientId,
    items: [{ test: testId, name: 'CBC', category: 'Blood Tests', price: 300, requiresSample: true }],
    totalAmount: 300,
    preferredDate: slotDate,
    slotStart: '09:00',
    slotNumber: 2,
    slotReserved: true,
    assignedLab: 'General Lab',
    bookingStatus: 'confirmed',
  })

  // 6. Rollback MUST refuse when multi-capacity bookings share the same legacy slot
  await assert.rejects(
    () => rollbackLabSlotMigration(collection),
    /Cannot rollback to legacy unique slot index/
  )

  // 7. After removing the extra capacity booking, rollback succeeds cleanly
  await collection.deleteOne({ slotNumber: 2 })
  const rolledBack = await rollbackLabSlotMigration(collection)
  assert.equal(rolledBack.stage, 'rolled_back')
  assert.equal(rolledBack.totalDocumentsAfter, 2)
})
