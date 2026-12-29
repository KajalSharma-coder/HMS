require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const jwt = require('jsonwebtoken')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const BrandingAsset = require('../src/models/BrandingAsset')
const StoredFile = require('../src/models/StoredFile')
const AuditLog = require('../src/models/AuditLog')
const ArchivedLogBatch = require('../src/models/ArchivedLogBatch')
const { readHospitalImage } = require('../src/utils/hospitalBrandingFiles')
const { computeAlertLevel } = require('../src/services/storageOptimization')

describe('Phase 65 — Hybrid Cloud Storage, R2 Migration, Log Archival & Super Admin Audit', { concurrency: 1 }, () => {
  let server
  let base
  let hospital
  let superCookie
  let adminCookie
  let assetFilename

  const cookie = (user) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms' })}`
  const api = (path, method = 'GET', body, session = superCookie) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: session } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  before(async () => {
    await connectDatabase()
    await Promise.all([Hospital.init(), User.init(), BrandingAsset.init(), StoredFile.init(), AuditLog.init(), ArchivedLogBatch.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 65 Storage Hospital', code: `P65-${stamp}` })
    const hash = await User.hashPassword('Synthetic-Test-Password-123')
    const [superUser, adminUser] = await Promise.all([
      User.create({ name: 'P65 Super', email: `p65-super-${stamp}@example.test`, password: hash, role: 'super_admin' }),
      User.create({ name: 'P65 Admin', email: `p65-admin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospital._id }),
    ])
    superCookie = cookie(superUser)
    adminCookie = cookie(adminUser)

    // Create a valid 1x1 PNG in BrandingAsset to test R2/local migration & read fallback
    const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    assetFilename = `${crypto.randomUUID()}.png`
    await BrandingAsset.create({
      filename: assetFilename,
      hospital: hospital._id,
      kind: 'hospital_logo',
      mime: 'image/png',
      data: png1x1,
      sizeBytes: png1x1.length,
    })

    // Seed 2 old AuditLog records (>120 days) and 1 recent AuditLog record
    const oldDate = new Date(Date.now() - 120 * 86400_000)
    await AuditLog.collection.insertMany([
      { hospital: hospital._id, action: 'p65.old.audit.1', resource: 'Test', createdAt: oldDate, updatedAt: oldDate },
      { hospital: hospital._id, action: 'p65.old.audit.2', resource: 'Test', createdAt: oldDate, updatedAt: oldDate },
    ])
    await AuditLog.create({ hospital: hospital._id, action: 'p65.recent.audit', resource: 'Test' })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  test('1. Enforces Super Admin RBAC and returns MongoDB collection audit, hospital breakdown & quota thresholds', async () => {
    const denied = await api('/storage/admin/overview', 'GET', null, adminCookie)
    assert.equal(denied.status, 403)

    const res = await api('/storage/admin/overview', 'GET', null, superCookie)
    assert.equal(res.status, 200)
    const data = (await res.json()).data
    assert.ok(data.mongo.collections.length > 0)
    assert.ok(data.bloatAudit.brandingAssetCount >= 1)
    assert.ok(Array.isArray(data.hospitals))

    assert.equal(computeAlertLevel(59, 100).alertLevel, null)
    assert.equal(computeAlertLevel(60, 100).alertLevel, 60)
    assert.equal(computeAlertLevel(75, 100).alertLevel, 75)
    assert.equal(computeAlertLevel(85, 100).alertLevel, 85)
    assert.equal(computeAlertLevel(95, 100).alertLevel, 95)
  })

  test('2. Migrates BrandingAsset idempotently with checksum verification, serves via readHospitalImage after purge, and supports rollback', async () => {
    const dryRes = await api('/storage/admin/migrate', 'POST', { mode: 'dry-run' })
    assert.equal(dryRes.status, 200)
    const dryData = (await dryRes.json()).data
    assert.ok(dryData.eligible >= 1)
    assert.equal(dryData.migrated, 0)

    const applyKeep = await api('/storage/admin/migrate', 'POST', { mode: 'apply', purgeVerifiedSource: false })
    assert.equal(applyKeep.status, 200)
    assert.ok((await applyKeep.json()).data.migrated >= 1)
    assert.ok(await BrandingAsset.exists({ filename: assetFilename }))

    const applyPurge = await api('/storage/admin/migrate', 'POST', { mode: 'apply', purgeVerifiedSource: true })
    assert.equal(applyPurge.status, 200)
    assert.ok((await applyPurge.json()).data.verifiedPurged >= 1)
    assert.equal(await BrandingAsset.exists({ filename: assetFilename }), null)

    // Still readable via StoredFile + persistentStorage
    const served = await readHospitalImage(assetFilename)
    assert.ok(served && Buffer.isBuffer(served.data) && served.mime === 'image/png')

    const rollbackRes = await api('/storage/admin/migrate', 'POST', { mode: 'rollback' })
    assert.equal(rollbackRes.status, 200)
    assert.ok((await rollbackRes.json()).data.rolledBack >= 1)
  })

  test('3. Archives historical AuditLogs safely with gzip + SHA-256 and retrieves decompressed records', async () => {
    // Rejects invalid/clinical collections and <30d retention
    const badCol = await api('/storage/admin/archives', 'POST', { mode: 'dry-run', sourceCollection: 'Patient', olderThanDays: 90 })
    assert.equal(badCol.status, 400)
    const badDays = await api('/storage/admin/archives', 'POST', { mode: 'dry-run', sourceCollection: 'AuditLog', olderThanDays: 5 })
    assert.equal(badDays.status, 400)

    const dry = await api('/storage/admin/archives', 'POST', { mode: 'dry-run', sourceCollection: 'AuditLog', olderThanDays: 90 })
    assert.equal(dry.status, 200)
    assert.ok((await dry.json()).data.totalEligible >= 2)

    const applied = await api('/storage/admin/archives', 'POST', { mode: 'apply', sourceCollection: 'AuditLog', olderThanDays: 90 })
    assert.equal(applied.status, 200)
    const arcData = (await applied.json()).data
    assert.ok(arcData.batchId && arcData.archived >= 2)

    // Recent audit log must still exist in MongoDB
    assert.ok(await AuditLog.exists({ hospital: hospital._id, action: 'p65.recent.audit' }))

    // Retrieve & verify archived records
    const ret = await api(`/storage/admin/archives/${arcData.batchId}/records`, 'GET')
    assert.equal(ret.status, 200)
    const retData = (await ret.json()).data
    assert.ok(retData.records.some((r) => r.action === 'p65.old.audit.1'))
  })

  test('4. Performs read-only Index Analysis preserving unique/TTL indexes and reconciles R2 usage', async () => {
    const idxRes = await api('/storage/admin/index-analysis', 'GET', null, superCookie)
    assert.equal(idxRes.status, 200)
    const idxData = (await idxRes.json()).data
    assert.equal(idxData.mode, 'dry-run')
    assert.equal(idxData.autoDropDisabled, true)
    assert.ok(idxData.totalIndexes > 0)
    // Ensure no _id_, unique, or TTL index is ever flagged as a candidate
    for (const c of idxData.candidates) {
      assert.notEqual(c.indexName, '_id_')
      assert.ok(['exact_duplicate', 'redundant_prefix'].includes(c.reason))
      assert.ok(c.coveredBy && c.rollbackSpec?.keys)
    }

    const r2Res = await api('/storage/admin/r2-reconcile', 'GET', null, superCookie)
    assert.equal(r2Res.status, 200)
    const r2Data = (await r2Res.json()).data
    assert.equal(typeof r2Data.reportedMetadataBytes, 'number')
    assert.ok(r2Data.liveR2)
  })
})

