const crypto = require('node:crypto')
const zlib = require('node:zlib')
const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const Doctor = require('../models/Doctor')
const Testimonial = require('../models/Testimonial')
const BrandingAsset = require('../models/BrandingAsset')
const StoredFile = require('../models/StoredFile')
const ArchivedLogBatch = require('../models/ArchivedLogBatch')
const AuditLog = require('../models/AuditLog')
const Notification = require('../models/Notification')
const NotificationWebhookEvent = require('../models/NotificationWebhookEvent')
const StaffNotification = require('../models/StaffNotification')
const { RadiologyImageAsset } = require('../models/Radiology')
const { BackupJob } = require('../models/Backup')
const persistentStorage = require('./persistentStorage')

const QUOTA_THRESHOLDS = [95, 85, 75, 60]
const DEFAULT_MONGO_QUOTA_BYTES = Number(process.env.MONGODB_STORAGE_QUOTA_BYTES || 512 * 1024 * 1024) // 512 MiB default (Atlas M0)

const ARCHIVABLE_MODELS = {
  AuditLog: {
    model: AuditLog,
    dateField: 'createdAt',
    baseQuery: () => ({}),
    actionField: 'action',
  },
  NotificationOutbox: {
    model: Notification,
    dateField: 'createdAt',
    baseQuery: () => ({ status: { $in: ['sent', 'delivered', 'read', 'failed', 'cancelled', 'skipped'] } }),
    actionField: 'eventType',
  },
  WebhookEvent: {
    model: NotificationWebhookEvent,
    dateField: 'processedAt',
    baseQuery: () => ({}),
    actionField: 'outcome',
  },
  StaffNotification: {
    model: StaffNotification,
    dateField: 'createdAt',
    baseQuery: () => ({ read: true }),
    actionField: 'serviceType',
  },
}

function computeAlertLevel(usedBytes, quotaBytes) {
  if (!quotaBytes || quotaBytes <= 0) return { usagePercent: 0, alertLevel: null }
  const usagePercent = Number(((Number(usedBytes || 0) / quotaBytes) * 100).toFixed(2))
  const alertLevel = QUOTA_THRESHOLDS.find((t) => usagePercent >= t) || null
  return { usagePercent, alertLevel }
}

function estimateFieldSizes(doc) {
  if (!doc || typeof doc !== 'object') return []
  const sizes = []
  for (const [key, val] of Object.entries(doc)) {
    if (key === '_id' || val === null || val === undefined) continue
    let bytes = 0
    if (Buffer.isBuffer(val)) bytes = val.length
    else if (val && val._bsontype === 'Binary' && val.buffer) bytes = val.buffer.length
    else bytes = Buffer.byteLength(JSON.stringify(val), 'utf8')
    sizes.push({ field: key, bytes })
  }
  return sizes.sort((a, b) => b.bytes - a.bytes).slice(0, 3)
}

async function auditDatabaseStorage() {
  const db = mongoose.connection.db
  if (!db) throw new Error('MongoDB connection is not ready')

  const dbStats = await db.stats().catch(() => ({}))
  const collectionInfos = await db.listCollections().toArray()
  const collections = []

  for (const info of collectionInfos) {
    const name = info.name
    if (name.startsWith('system.')) continue
    try {
      const stats = await db.command({ collStats: name }).catch(() => null)
      const col = db.collection(name)
      const count = stats?.count ?? await col.estimatedDocumentCount()
      const sampleDocs = count > 0 ? await col.find({}).sort({ _id: -1 }).limit(3).toArray().catch(() => []) : []
      const fieldTotals = new Map()
      for (const doc of sampleDocs) {
        for (const f of estimateFieldSizes(doc)) {
          fieldTotals.set(f.field, Math.max(fieldTotals.get(f.field) || 0, f.bytes))
        }
      }
      const largestFields = [...fieldTotals.entries()]
        .map(([field, approxBytes]) => ({ field, approxBytes }))
        .sort((a, b) => b.approxBytes - a.approxBytes)
        .slice(0, 3)

      collections.push({
        name,
        count: Number(count || 0),
        dataSize: Number(stats?.size || 0),
        storageSize: Number(stats?.storageSize || 0),
        indexSize: Number(stats?.totalIndexSize || 0),
        nindexes: Number(stats?.nindexes || 0),
        avgObjSize: Number(stats?.avgObjSize || 0),
        largestFields,
      })
    } catch {
      // Skip restricted collections cleanly
    }
  }

  collections.sort((a, b) => (b.storageSize + b.indexSize) - (a.storageSize + a.indexSize))

  const mongoUsedBytes = Number(dbStats.dataSize || 0) + Number(dbStats.indexSize || 0)
  const mongoQuota = computeAlertLevel(mongoUsedBytes, DEFAULT_MONGO_QUOTA_BYTES)

  const [brandingAgg, base64Hospitals, base64Doctors, base64Testimonials] = await Promise.all([
    BrandingAsset.aggregate([{ $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } }]).catch(() => []),
    Hospital.find({ logoUrl: /^data:/i }).select('logoUrl').lean().catch(() => []),
    Doctor.find({ photoUrl: /^data:/i }).select('photoUrl').lean().catch(() => []),
    Testimonial.find({ logoUrl: /^data:/i }).select('logoUrl').lean().catch(() => []),
  ])

  const base64Items = [...base64Hospitals, ...base64Doctors, ...base64Testimonials]
  const base64Bytes = base64Items.reduce((sum, item) => sum + Buffer.byteLength(item.logoUrl || item.photoUrl || '', 'utf8'), 0)

  const cutoff90 = new Date(Date.now() - 90 * 86400_000)
  const archivableLogs = {}
  for (const [key, cfg] of Object.entries(ARCHIVABLE_MODELS)) {
    archivableLogs[key] = await cfg.model.countDocuments({ ...cfg.baseQuery(), [cfg.dateField]: { $lt: cutoff90 } }).catch(() => 0)
  }

  return {
    mongo: {
      database: mongoose.connection.name,
      collectionsCount: collections.length,
      objects: Number(dbStats.objects || 0),
      dataSize: Number(dbStats.dataSize || 0),
      storageSize: Number(dbStats.storageSize || 0),
      indexSize: Number(dbStats.indexSize || 0),
      totalSize: mongoUsedBytes,
      quotaBytes: DEFAULT_MONGO_QUOTA_BYTES,
      usagePercent: mongoQuota.usagePercent,
      alertLevel: mongoQuota.alertLevel,
      collections,
    },
    bloatAudit: {
      brandingAssetCount: Number(brandingAgg[0]?.count || 0),
      brandingAssetBytes: Number(brandingAgg[0]?.bytes || 0),
      base64Count: base64Items.length,
      base64Bytes,
      archivableLogs,
    },
  }
}

async function getSuperAdminStorageOverview() {
  const audit = await auditDatabaseStorage()
  const storageStatus = persistentStorage.getStorageStatus()
  const quotaPerHospital = storageStatus.quotaBytesPerHospital

  const [storedByModule, storedByHospital, radByHospital, brandingByHospital, backupStats, archiveStats, hospitals] = await Promise.all([
    StoredFile.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: '$module', bytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
    ]).catch(() => []),
    StoredFile.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: '$hospital', bytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
    ]).catch(() => []),
    RadiologyImageAsset.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: '$hospital', bytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
    ]).catch(() => []),
    BrandingAsset.aggregate([
      { $group: { _id: '$hospital', bytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
    ]).catch(() => []),
    BackupJob.aggregate([
      { $match: { status: { $in: ['completed', 'verified', 'restore_verified'] } } },
      { $group: { _id: null, bytes: { $sum: '$archiveSizeBytes' }, count: { $sum: 1 } } },
    ]).catch(() => []),
    ArchivedLogBatch.aggregate([
      { $match: { status: 'archived' } },
      { $group: { _id: null, bytes: { $sum: '$compressedBytes' }, rawBytes: { $sum: '$rawBytes' }, count: { $sum: 1 }, records: { $sum: '$recordCount' } } },
    ]).catch(() => []),
    Hospital.find({}).select('name code').lean(),
  ])

  const storedMap = new Map(storedByHospital.map((r) => [String(r._id), r]))
  const radMap = new Map(radByHospital.map((r) => [String(r._id), r]))
  const brandMap = new Map(brandingByHospital.map((r) => [String(r._id), r]))

  const hospitalBreakdown = hospitals.map((h) => {
    const id = String(h._id)
    const sf = storedMap.get(id)
    const rad = radMap.get(id)
    const br = brandMap.get(id)
    const r2Bytes = Number(sf?.bytes || 0) + Number(rad?.bytes || 0)
    const legacyMongoBytes = Number(br?.bytes || 0)
    const q = computeAlertLevel(r2Bytes, quotaPerHospital)
    return {
      hospitalId: id,
      name: h.name,
      code: h.code,
      filesCount: Number(sf?.count || 0) + Number(rad?.count || 0),
      r2Bytes,
      legacyMongoBytes,
      quotaBytes: quotaPerHospital,
      usagePercent: q.usagePercent,
      alertLevel: q.alertLevel,
    }
  }).sort((a, b) => (b.r2Bytes + b.legacyMongoBytes) - (a.r2Bytes + a.legacyMongoBytes))

  const r2StoredBytes = storedByModule.reduce((s, r) => s + Number(r.bytes || 0), 0)
  const r2StoredCount = storedByModule.reduce((s, r) => s + Number(r.count || 0), 0)
  const radTotalBytes = radByHospital.reduce((s, r) => s + Number(r.bytes || 0), 0)
  const radTotalCount = radByHospital.reduce((s, r) => s + Number(r.count || 0), 0)
  const backupTotalBytes = Number(backupStats[0]?.bytes || 0)
  const archiveTotalBytes = Number(archiveStats[0]?.bytes || 0)

  const since30 = new Date(Date.now() - 30 * 86400_000)
  const dailyFiles = await StoredFile.aggregate([
    { $match: { status: 'active', createdAt: { $gte: since30 } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, bytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]).catch(() => [])

  const quotaAlerts = []
  if (audit.mongo.alertLevel) {
    quotaAlerts.push({
      scope: 'mongodb',
      target: audit.mongo.database,
      threshold: audit.mongo.alertLevel,
      usagePercent: audit.mongo.usagePercent,
      usedBytes: audit.mongo.totalSize,
      quotaBytes: audit.mongo.quotaBytes,
    })
  }
  for (const h of hospitalBreakdown) {
    if (h.alertLevel) {
      quotaAlerts.push({
        scope: 'hospital_r2',
        target: `${h.name} (${h.code})`,
        threshold: h.alertLevel,
        usagePercent: h.usagePercent,
        usedBytes: h.r2Bytes,
        quotaBytes: h.quotaBytes,
      })
    }
  }

  return {
    mongo: audit.mongo,
    bloatAudit: audit.bloatAudit,
    r2: {
      provider: storageStatus.provider,
      configured: storageStatus.s3Configured,
      ready: storageStatus.ready,
      bucket: persistentStorage.getS3Config().bucket || '',
      storedFilesCount: r2StoredCount + radTotalCount,
      storedFilesBytes: r2StoredBytes + radTotalBytes,
      backupBytes: backupTotalBytes,
      archiveBytes: archiveTotalBytes,
      totalR2Bytes: r2StoredBytes + radTotalBytes + backupTotalBytes + archiveTotalBytes,
      byModule: Object.fromEntries(storedByModule.map((r) => [r._id, { bytes: r.bytes, count: r.count }])),
    },
    hospitals: hospitalBreakdown,
    trends: dailyFiles.map((d) => ({ date: d._id, bytes: d.bytes, count: d.count })),
    quotaAlerts,
  }
}

async function migrateBrandingAssetsToR2({ mode = 'dry-run', purgeVerifiedSource = false, batchSize = 50 } = {}) {
  const isApply = mode === 'apply'
  const isRollback = mode === 'rollback'

  if (isRollback) {
    const migratedFiles = await StoredFile.find({ entityType: 'BrandingAsset', status: 'active' })
    let rolledBack = 0
    for (const f of migratedFiles) {
      await persistentStorage.deleteObject({ hospitalId: f.hospital, storageKey: f.storageKey, storageProvider: f.storageProvider })
      f.status = 'deleted'
      f.deletedAt = new Date()
      await f.save()
      rolledBack += 1
    }
    return { mode, rolledBack, errors: [] }
  }

  const assets = await BrandingAsset.find({}).select('hospital kind filename mime data sizeBytes').limit(Math.max(1, Math.min(500, Number(batchSize) || 50))).lean()
  let eligible = 0
  let alreadyMigrated = 0
  let migrated = 0
  let verifiedPurged = 0
  let reclaimableBytes = 0
  const errors = []

  for (const asset of assets) {
    if (!asset.hospital || (!Buffer.isBuffer(asset.data) && !asset.data?.buffer)) continue
    const buf = Buffer.isBuffer(asset.data) ? asset.data : Buffer.from(asset.data.buffer)
    const checksum = persistentStorage.sha256Hex(buf)
    const existing = await StoredFile.findOne({
      hospital: asset.hospital,
      entityType: 'BrandingAsset',
      $or: [{ entityId: String(asset._id) }, { originalFilename: asset.filename }],
      status: 'active',
    }).lean()

    if (existing) {
      alreadyMigrated += 1
      if (isApply && purgeVerifiedSource) {
        const verified = await persistentStorage.getObjectStream({
          hospitalId: existing.hospital,
          storageKey: existing.storageKey,
          storageProvider: existing.storageProvider,
          expectedSha256: existing.sha256,
        }).catch(() => null)
        if (verified?.buffer) {
          await BrandingAsset.deleteOne({ _id: asset._id })
          verifiedPurged += 1
        }
      }
      continue
    }

    eligible += 1
    reclaimableBytes += buf.length
    if (!isApply) continue

    try {
      const mimeType = asset.mime || 'image/png'
      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg'
      const mod = asset.kind === 'doctor_photo' ? 'staff_photo' : 'branding'
      const storageKey = persistentStorage.buildModuleObjectKey(asset.hospital, mod, String(asset._id), ext)
      const putRes = await persistentStorage.putObject({
        hospitalId: asset.hospital,
        storageKey,
        buffer: buf,
        contentType: mimeType,
        sha256: checksum,
      })
      const verified = await persistentStorage.getObjectStream({
        hospitalId: asset.hospital,
        storageKey,
        storageProvider: putRes.provider,
        expectedSha256: checksum,
      })
      if (!verified?.buffer || verified.buffer.length !== buf.length) {
        throw new Error('Checksum verification failed after object upload')
      }
      await StoredFile.create({
        fileId: `FILE-${crypto.randomUUID()}`,
        hospital: asset.hospital,
        module: mod,
        visibility: 'public_branding',
        entityType: 'BrandingAsset',
        entityId: String(asset._id),
        originalFilename: asset.filename || `${mod}.${ext}`,
        contentType: mimeType,
        sizeBytes: buf.length,
        sha256: checksum,
        storageProvider: putRes.provider,
        storageBucket: putRes.bucket || '',
        storageKey,
        status: 'active',
      })
      migrated += 1
      if (purgeVerifiedSource) {
        await BrandingAsset.deleteOne({ _id: asset._id })
        verifiedPurged += 1
      }
    } catch (err) {
      errors.push({ assetId: String(asset._id), filename: asset.filename, error: err.message })
    }
  }

  return {
    mode,
    totalScanned: assets.length,
    eligible,
    alreadyMigrated,
    migrated,
    verifiedPurged,
    reclaimableBytes,
    errors,
  }
}

async function archiveHistoricalLogs({ mode = 'dry-run', sourceCollection = 'AuditLog', olderThanDays = 90, limit = 500, userId = null } = {}) {
  const cfg = ARCHIVABLE_MODELS[sourceCollection]
  if (!cfg) {
    throw Object.assign(new Error('Unsupported collection for archival'), { status: 400 })
  }
  const days = Math.max(30, Number(olderThanDays) || 90)
  const cutoff = new Date(Date.now() - days * 86400_000)
  const query = { ...cfg.baseQuery(), [cfg.dateField]: { $lt: cutoff } }
  const totalEligible = await cfg.model.countDocuments(query)
  const docs = await cfg.model.find(query).sort({ [cfg.dateField]: 1 }).limit(Math.max(1, Math.min(2000, Number(limit) || 500))).lean()

  if (!docs.length || mode !== 'apply') {
    const rawBytes = docs.reduce((s, d) => s + Buffer.byteLength(JSON.stringify(d), 'utf8'), 0)
    return {
      mode,
      sourceCollection,
      olderThanDays: days,
      cutoff,
      totalEligible,
      batchCount: docs.length,
      estimatedRawBytes: rawBytes,
      archived: 0,
    }
  }

  const ndjson = docs.map((d) => JSON.stringify(d)).join('\n')
  const rawBytes = Buffer.byteLength(ndjson, 'utf8')
  const compressed = zlib.gzipSync(Buffer.from(ndjson, 'utf8'))
  const sha256 = persistentStorage.sha256Hex(compressed)
  const batchId = `ARC-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
  const storageKey = `archives/logs/${sourceCollection}/${batchId}.ndjson.gz`
  const putRes = await persistentStorage.putObject({
    hospitalId: 'platform',
    storageKey,
    buffer: compressed,
    contentType: 'application/gzip',
    sha256,
  })
  const verified = await persistentStorage.getObjectStream({
    hospitalId: 'platform',
    storageKey,
    storageProvider: putRes.provider,
    expectedSha256: sha256,
  })
  if (!verified?.buffer) {
    throw new Error('Archive upload verification failed; original logs preserved')
  }

  const sampleActions = [...new Set(docs.map((d) => String(d[cfg.actionField] || '')).filter(Boolean))].slice(0, 15)
  const batch = await ArchivedLogBatch.create({
    batchId,
    sourceCollection,
    hospital: null,
    fromDate: new Date(docs[0][cfg.dateField] || cutoff),
    toDate: new Date(docs[docs.length - 1][cfg.dateField] || cutoff),
    recordCount: docs.length,
    rawBytes,
    compressedBytes: compressed.length,
    sha256,
    storageProvider: putRes.provider,
    storageBucket: putRes.bucket || '',
    storageKey,
    sampleActions,
    archivedBy: userId || null,
    status: 'archived',
  })

  await cfg.model.deleteMany({ _id: { $in: docs.map((d) => d._id) } })

  return {
    mode,
    sourceCollection,
    olderThanDays: days,
    batchId: batch.batchId,
    archived: docs.length,
    rawBytes,
    compressedBytes: compressed.length,
    sha256,
  }
}

async function retrieveArchivedLogBatch(batchId) {
  const batch = await ArchivedLogBatch.findOne({ batchId: String(batchId).toUpperCase(), status: 'archived' }).lean()
  if (!batch) return null
  const obj = await persistentStorage.getObjectStream({
    hospitalId: 'platform',
    storageKey: batch.storageKey,
    storageProvider: batch.storageProvider,
    expectedSha256: batch.sha256,
  })
  if (!obj?.buffer) {
    throw Object.assign(new Error('Archived log object missing from storage'), { status: 404 })
  }
  const text = zlib.gunzipSync(obj.buffer).toString('utf8')
  const records = text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  return { batch, records }
}

module.exports = {
  QUOTA_THRESHOLDS,
  ARCHIVABLE_MODELS: Object.keys(ARCHIVABLE_MODELS),
  computeAlertLevel,
  auditDatabaseStorage,
  getSuperAdminStorageOverview,
  migrateBrandingAssetsToR2,
  archiveHistoricalLogs,
  retrieveArchivedLogBatch,
}
