const { Router } = require('express')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const { protect, requireAnyPermission, requireRoles } = require('../middleware/auth')
const { requirePatientPortal } = require('../middleware/patientPortal')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const { recordAudit } = require('../utils/audit')
const StoredFile = require('../models/StoredFile')
const ArchivedLogBatch = require('../models/ArchivedLogBatch')
const Hospital = require('../models/Hospital')
const Patient = require('../models/Patient')
const AuditLog = require('../models/AuditLog')
const { RadiologyImageAsset } = require('../models/Radiology')
const storage = require('../services/persistentStorage')
const storageOptimization = require('../services/storageOptimization')

const router = Router()

const MODULE_READ_PERMS = {
  branding: ['settings:view', 'hospitals:view', 'settings:edit'],
  staff_photo: ['hr:view', 'users:view', 'doctors:view'],
  patient_photo: ['patients:view'],
  patient_document: ['patients:view'],
  prescription: ['pharmacy:view', 'appointments:view', 'patients:view'],
  laboratory: ['tests:view', 'patients:view'],
  radiology: ['radiology:view', 'patients:view'],
  medical_record: ['patients:view', 'appointments:view', 'inpatient:view'],
  admission_discharge: ['admissions:view', 'discharges:view', 'patients:view'],
  insurance: ['insurance:view', 'accounts:view'],
  billing: ['accounts:view'],
  hr: ['hr:view'],
  other: ['settings:view', 'patients:view'],
}

const MODULE_WRITE_PERMS = {
  branding: ['settings:edit', 'hospitals:edit'],
  staff_photo: ['hr:manage', 'users:edit', 'doctors:edit'],
  patient_photo: ['patients:edit', 'patients:create'],
  patient_document: ['patients:edit', 'patients:create'],
  prescription: ['pharmacy:create', 'pharmacy:manage', 'appointments:edit'],
  laboratory: ['tests:edit', 'tests:verify'],
  radiology: ['radiology:upload', 'radiology:edit'],
  medical_record: ['patients:edit', 'appointments:edit', 'inpatient:edit'],
  admission_discharge: ['admissions:edit', 'discharges:edit'],
  insurance: ['insurance:edit', 'insurance:manage'],
  billing: ['accounts:create', 'accounts:manage'],
  hr: ['hr:manage'],
  other: ['settings:edit'],
}

function hasAnyPerm(user, perms = []) {
  if (!user) return false
  if (user.role === 'super_admin') return true
  const eff = user.effectivePermissions || user.permissions || []
  if (eff.includes('*')) return true
  return perms.some((p) => eff.includes(p))
}

async function computeHospitalUsage(hospitalId, session = null) {
  const hid = new mongoose.Types.ObjectId(String(hospitalId))
  const storedAggQ = StoredFile.aggregate([
    { $match: { hospital: hid, status: 'active' } },
    { $group: { _id: '$module', bytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
  ])
  if (session) storedAggQ.session(session)
  const radAggQ = RadiologyImageAsset.aggregate([
    { $match: { hospital: hid, status: 'active' } },
    { $group: { _id: null, bytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
  ])
  if (session) radAggQ.session(session)
  const [storedAgg, radAgg] = await Promise.all([storedAggQ, radAggQ.catch(() => [])])
  const storedBytes = storedAgg.reduce((s, r) => s + Number(r.bytes || 0), 0)
  const radBytes = Number(radAgg[0]?.bytes || 0)
  const usedBytes = storedBytes + radBytes
  const byModule = Object.fromEntries(storedAgg.map((r) => [r._id, { bytes: r.bytes, count: r.count }]))
  if (radBytes > 0) {
    byModule.radiology_assets = { bytes: radBytes, count: Number(radAgg[0]?.count || 0) }
  }
  return { usedBytes, byModule }
}

router.get('/status', protect, requireAnyPermission('settings:view', 'hospitals:view', 'accounts:view', 'backup:view', 'patients:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const status = storage.getStorageStatus()
    const { usedBytes, byModule } = await computeHospitalUsage(scope.hospitalId)
    const quotaBytes = status.quotaBytesPerHospital
    return res.json({
      success: true,
      data: {
        provider: status.provider,
        ready: status.ready,
        uploadAvailable: status.uploadAvailable,
        cloudRuntime: status.cloudRuntime,
        s3Configured: status.s3Configured,
        bucketConfigured: status.bucketConfigured,
        usedBytes,
        quotaBytes,
        usagePercent: quotaBytes > 0 ? Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(2))) : 0,
        maxFileSizeBytes: status.maxFileSizeBytes,
        byModule,
        errorReason: status.errorReason || '',
      },
    })
  } catch (err) {
    return next(err)
  }
})

router.post('/upload', protect, [
  body('module').isIn(storage.ALLOWED_MODULES),
  body('visibility').optional().isIn(['public_branding', 'private_clinical']),
  body('filename').isString().trim().isLength({ min: 1, max: 160 }),
  body('mimeType').optional().isString().trim().isLength({ max: 80 }),
  body('contentBase64').isString().isLength({ min: 4 }),
  body('entityType').optional().isString().trim().isLength({ max: 60 }),
  body('entityId').optional().isString().trim().isLength({ max: 80 }),
  body('patientId').optional({ values: 'falsy' }).isMongoId(),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) {
      return res.status(400).json({ success: false, message: 'Invalid file upload payload' })
    }
    const mod = req.body.module
    if (!hasAnyPerm(req.user, MODULE_WRITE_PERMS[mod] || ['settings:edit'])) {
      return res.status(403).json({ success: false, message: `Insufficient permission to upload files to module "${mod}"` })
    }
    const scope = await resolveHospital(req, req.body.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    if (req.body.patientId) {
      const patient = await Patient.findOne({ _id: req.body.patientId, hospital: scope.hospitalId }).select('_id').lean()
      if (!patient) return res.status(404).json({ success: false, message: 'Patient not found in this hospital' })
    }

    const buffer = Buffer.from(String(req.body.contentBase64), 'base64')
    const validated = storage.validateUploadBuffer(buffer, req.body.mimeType, req.body.filename)
    const quotaBytes = storage.getHospitalQuotaBytes()
    const visibility = mod === 'branding' ? (req.body.visibility || 'public_branding') : 'private_clinical'
    const sha256 = storage.sha256Hex(buffer)
    const storageKey = storage.buildModuleObjectKey(scope.hospitalId, mod, req.body.entityId || req.body.patientId || 'general', validated.ext)

    const stored = await storage.putObject({
      hospitalId: scope.hospitalId,
      storageKey,
      buffer,
      contentType: validated.contentType,
      sha256,
    })

    let fileDoc
    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        await Hospital.findOneAndUpdate(
          { _id: scope.hospitalId },
          { $inc: { __v: 1 } },
          { session, returnDocument: 'after' }
        )
        const { usedBytes } = await computeHospitalUsage(scope.hospitalId, session)
        if (usedBytes + buffer.length > quotaBytes) {
          throw Object.assign(new Error('Hospital storage quota exceeded'), { status: 413 })
        }
        ;[fileDoc] = await StoredFile.create([{
          fileId: `FILE-${crypto.randomUUID()}`,
          hospital: scope.hospitalId,
          module: mod,
          visibility,
          entityType: req.body.entityType || '',
          entityId: req.body.entityId || '',
          patient: req.body.patientId || null,
          uploadedBy: req.user._id,
          originalFilename: validated.safeFilename,
          contentType: validated.contentType,
          sizeBytes: buffer.length,
          sha256,
          storageProvider: stored.provider,
          storageBucket: stored.bucket || '',
          storageKey,
          status: 'active',
        }], { session })
      })
    } catch (dbErr) {
      await storage.deleteObject({ hospitalId: scope.hospitalId, storageKey, storageProvider: stored.provider }).catch(() => {})
      throw dbErr
    } finally {
      await session.endSession()
    }

    await recordAudit(req, {
      action: 'storage.file.upload',
      hospital: scope.hospitalId,
      resource: 'StoredFile',
      resourceId: fileDoc._id,
      details: { module: mod, sizeBytes: buffer.length, provider: stored.provider },
    })

    return res.status(201).json({
      success: true,
      data: {
        file: {
          fileId: fileDoc.fileId,
          module: fileDoc.module,
          visibility: fileDoc.visibility,
          originalFilename: fileDoc.originalFilename,
          contentType: fileDoc.contentType,
          sizeBytes: fileDoc.sizeBytes,
          sha256: fileDoc.sha256,
          storageProvider: fileDoc.storageProvider,
          createdAt: fileDoc.createdAt,
        },
      },
    })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message, code: err.code })
    return next(err)
  }
})

router.get('/files', protect, async (req, res, next) => {
  try {
    const filter = { ...hospitalFilter(req, req.query.hospitalId), status: 'active' }
    if (req.query.module) {
      if (!storage.ALLOWED_MODULES.includes(req.query.module)) {
        return res.status(400).json({ success: false, message: 'Invalid module filter' })
      }
      if (!hasAnyPerm(req.user, MODULE_READ_PERMS[req.query.module] || [])) {
        return res.status(403).json({ success: false, message: 'Insufficient permission to list files for this module' })
      }
      filter.module = req.query.module
    } else {
      const allowedMods = storage.ALLOWED_MODULES.filter((m) => hasAnyPerm(req.user, MODULE_READ_PERMS[m] || []))
      filter.module = { $in: allowedMods }
    }
    if (req.query.entityType) filter.entityType = String(req.query.entityType).trim()
    if (req.query.entityId) filter.entityId = String(req.query.entityId).trim()
    if (req.query.patientId && mongoose.isValidObjectId(req.query.patientId)) filter.patient = req.query.patientId

    const files = await StoredFile.find(filter)
      .select('fileId module visibility entityType entityId patient originalFilename contentType sizeBytes sha256 storageProvider createdAt')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()
    return res.json({ success: true, data: { files } })
  } catch (err) {
    return next(err)
  }
})

router.get('/files/:fileId/download', protect, async (req, res, next) => {
  try {
    const fileDoc = await StoredFile.findOne({
      fileId: req.params.fileId,
      ...hospitalFilter(req, req.query.hospitalId),
      status: 'active',
    }).lean()
    if (!fileDoc) return res.status(404).json({ success: false, message: 'File not found' })
    if (!hasAnyPerm(req.user, MODULE_READ_PERMS[fileDoc.module] || [])) {
      return res.status(403).json({ success: false, message: 'Insufficient permission to access this file' })
    }

    if (req.query.presigned === 'true' && ['s3', 'r2'].includes(fileDoc.storageProvider)) {
      const s3 = storage.getS3Config()
      if (!s3.configured) return res.status(503).json({ success: false, message: 'Object storage is not configured' })
      const signed = storage.createPresignedGetUrl(s3, fileDoc.storageKey, Number(req.query.ttl || 300))
      await recordAudit(req, { action: 'storage.file.presign', hospital: fileDoc.hospital, resource: 'StoredFile', resourceId: fileDoc._id })
      return res.json({ success: true, data: { url: signed.url, expiresInSeconds: signed.expiresInSeconds, sha256: fileDoc.sha256 } })
    }

    const obj = await storage.getObjectStream({
      hospitalId: fileDoc.hospital,
      storageKey: fileDoc.storageKey,
      storageProvider: fileDoc.storageProvider,
      expectedSha256: fileDoc.sha256,
    })
    if (!obj) return res.status(404).json({ success: false, message: 'Stored object is missing' })

    await recordAudit(req, { action: 'storage.file.download', hospital: fileDoc.hospital, resource: 'StoredFile', resourceId: fileDoc._id })
    res.setHeader('Content-Type', fileDoc.contentType)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Disposition', `attachment; filename="${storage.sanitizeFilename(fileDoc.originalFilename)}"`)
    return res.send(obj.buffer)
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.delete('/files/:fileId', protect, async (req, res, next) => {
  try {
    const fileDoc = await StoredFile.findOne({
      fileId: req.params.fileId,
      ...hospitalFilter(req, req.body?.hospitalId || req.query.hospitalId),
      status: 'active',
    })
    if (!fileDoc) return res.status(404).json({ success: false, message: 'File not found' })
    if (!hasAnyPerm(req.user, MODULE_WRITE_PERMS[fileDoc.module] || [])) {
      return res.status(403).json({ success: false, message: 'Insufficient permission to delete this file' })
    }
    const reason = String(req.body?.reason || req.query?.reason || '').trim()
    if (fileDoc.visibility === 'private_clinical' && reason.length < 5) {
      return res.status(400).json({ success: false, message: 'A deletion reason (min 5 characters) is required for clinical/financial records' })
    }
    await storage.deleteObject({
      hospitalId: fileDoc.hospital,
      storageKey: fileDoc.storageKey,
      storageProvider: fileDoc.storageProvider,
    })
    fileDoc.status = 'deleted'
    fileDoc.deletedAt = new Date()
    await fileDoc.save()
    await recordAudit(req, { action: 'storage.file.delete', hospital: fileDoc.hospital, resource: 'StoredFile', resourceId: fileDoc._id, details: { reason: reason || 'branding_cleanup' } })
    return res.json({ success: true, data: { fileId: fileDoc.fileId, status: 'deleted' } })
  } catch (err) {
    return next(err)
  }
})

router.get('/portal/:slug/files/:fileId/download', requirePatientPortal, async (req, res, next) => {
  try {
    const fileDoc = await StoredFile.findOne({
      fileId: req.params.fileId,
      hospital: req.patientPortal.hospitalId,
      patient: req.patientPortal.patientId,
      status: 'active',
    }).lean()
    if (!fileDoc) return res.status(404).json({ success: false, message: 'Document not found' })
    const obj = await storage.getObjectStream({
      hospitalId: fileDoc.hospital,
      storageKey: fileDoc.storageKey,
      storageProvider: fileDoc.storageProvider,
      expectedSha256: fileDoc.sha256,
    })
    if (!obj) return res.status(404).json({ success: false, message: 'Stored document is missing' })
    await AuditLog.create({ hospital: fileDoc.hospital, action: 'storage.portal_file.download', resource: 'StoredFile', resourceId: String(fileDoc._id), ip: req.ip })
    res.setHeader('Content-Type', fileDoc.contentType)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Disposition', `attachment; filename="${storage.sanitizeFilename(fileDoc.originalFilename)}"`)
    return res.send(obj.buffer)
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

// Super Admin: Storage Management & Database Optimization
router.get('/admin/overview', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const overview = await storageOptimization.getSuperAdminStorageOverview()
    return res.json({ success: true, data: overview })
  } catch (err) {
    return next(err)
  }
})

router.post('/admin/migrate', protect, requireRoles('super_admin'), [
  body('mode').optional().isIn(['dry-run', 'apply', 'rollback']),
  body('purgeVerifiedSource').optional().isBoolean(),
  body('batchSize').optional().isInt({ min: 1, max: 500 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) {
      return res.status(400).json({ success: false, message: 'Invalid migration parameters' })
    }
    const mode = req.body.mode || 'dry-run'
    const purgeVerifiedSource = Boolean(req.body.purgeVerifiedSource)
    const batchSize = Number(req.body.batchSize || 50)
    const result = await storageOptimization.migrateBrandingAssetsToR2({ mode, purgeVerifiedSource, batchSize })
    await recordAudit(req, {
      action: `storage.migration.${mode}`,
      resource: 'StorageMigration',
      details: { mode, purgeVerifiedSource, migrated: result.migrated || 0, verifiedPurged: result.verifiedPurged || 0, rolledBack: result.rolledBack || 0 },
    })
    return res.json({ success: true, data: result })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.get('/admin/archives', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const filter = { status: 'archived' }
    if (storageOptimization.ARCHIVABLE_MODELS.includes(req.query.sourceCollection)) {
      filter.sourceCollection = req.query.sourceCollection
    }
    if (req.query.search) {
      const term = String(req.query.search).trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { batchId: new RegExp(term, 'i') },
        { sampleActions: new RegExp(term, 'i') },
      ]
    }
    const batches = await ArchivedLogBatch.find(filter).sort({ createdAt: -1 }).limit(100).lean()
    return res.json({ success: true, data: { batches } })
  } catch (err) {
    return next(err)
  }
})

router.post('/admin/archives', protect, requireRoles('super_admin'), [
  body('mode').optional().isIn(['dry-run', 'apply']),
  body('sourceCollection').isIn(storageOptimization.ARCHIVABLE_MODELS),
  body('olderThanDays').optional().isInt({ min: 30, max: 3650 }),
  body('limit').optional().isInt({ min: 1, max: 2000 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) {
      return res.status(400).json({ success: false, message: 'Invalid archive parameters (minimum retention is 30 days)' })
    }
    const mode = req.body.mode || 'dry-run'
    const result = await storageOptimization.archiveHistoricalLogs({
      mode,
      sourceCollection: req.body.sourceCollection,
      olderThanDays: Number(req.body.olderThanDays || 90),
      limit: Number(req.body.limit || 500),
      userId: req.user._id,
    })
    await recordAudit(req, {
      action: `storage.archive.${mode}`,
      resource: 'ArchivedLogBatch',
      details: { sourceCollection: req.body.sourceCollection, mode, archived: result.archived || 0, batchId: result.batchId || '' },
    })
    return res.json({ success: true, data: result })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.get('/admin/archives/:batchId/records', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const data = await storageOptimization.retrieveArchivedLogBatch(req.params.batchId)
    if (!data) return res.status(404).json({ success: false, message: 'Archived log batch not found' })
    await recordAudit(req, {
      action: 'storage.archive.retrieve',
      resource: 'ArchivedLogBatch',
      resourceId: String(data.batch._id),
      details: { batchId: data.batch.batchId },
    })
    return res.json({ success: true, data: { batch: data.batch, records: data.records.slice(0, 200), totalRecords: data.records.length } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.get('/admin/index-analysis', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const analysis = await storageOptimization.analyzeDatabaseIndexes()
    return res.json({ success: true, data: analysis })
  } catch (err) {
    return next(err)
  }
})

router.get('/admin/r2-reconcile', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const [overview, liveR2] = await Promise.all([
      storageOptimization.getSuperAdminStorageOverview(),
      storageOptimization.reconcileR2BucketUsage(),
    ])
    return res.json({
      success: true,
      data: {
        reportedMetadataBytes: overview.r2.totalR2Bytes,
        reportedObjectsCount: overview.r2.storedFilesCount,
        liveR2,
      },
    })
  } catch (err) {
    return next(err)
  }
})

module.exports = router
