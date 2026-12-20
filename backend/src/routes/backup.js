const { Router } = require('express')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const {
  BackupJob,
  BackupSchedule,
  RestoreVerification,
  RestoreRequest,
  ExportJob,
  BACKUP_ENVIRONMENTS,
  EXPORT_DATASETS,
  EXPORT_FORMATS,
} = require('../models/Backup')
const Patient = require('../models/Patient')
const Appointment = require('../models/Appointment')
const Admission = require('../models/Admission')
const EmergencyCase = require('../models/EmergencyCase')
const TestBooking = require('../models/TestBooking')
const { RadiologyRequest } = require('../models/Radiology')
const { SurgeryCase } = require('../models/OperationTheatre')
const { BloodBankRequest } = require('../models/BloodBank')
const { InsuranceClaim } = require('../models/Insurance')
const Payment = require('../models/Payment')
const Invoice = require('../models/Invoice')
const LedgerEntry = require('../models/LedgerEntry')
const Hospital = require('../models/Hospital')
const { protect, requireRoles, requirePermission } = require('../middleware/auth')
const { resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { toSafeCsv, sha256Hex, getEncryptionStatus } = require('../services/backupCrypto')
const { getStorageStatus } = require('../services/radiologyStorage')

const router = Router()
const EXPORT_DIR = process.env.EXPORT_STORAGE_DIR
  ? path.resolve(process.env.EXPORT_STORAGE_DIR)
  : path.resolve(__dirname, '../../../.private_exports')
const EXPORT_MAX_RECORDS = 5000

const DATASET_SPECS = Object.freeze({
  patients: { model: Patient, select: 'patientId fullName age gender mobile bloodGroup visitType allergyStatus createdAt', columns: ['patientId', 'fullName', 'age', 'gender', 'mobile', 'bloodGroup', 'visitType', 'allergyStatus', 'createdAt'] },
  appointments: { model: Appointment, select: 'appointmentId appointmentDate slotStart bookingStatus paymentStatus consultationFee createdAt', columns: ['appointmentId', 'appointmentDate', 'slotStart', 'bookingStatus', 'paymentStatus', 'consultationFee', 'createdAt'] },
  admissions: { model: Admission, select: 'admissionId status preferredCategory admissionDate estimatedChargesPaise advancePaidPaise createdAt', columns: ['admissionId', 'status', 'preferredCategory', 'admissionDate', 'estimatedChargesPaise', 'advancePaidPaise', 'createdAt'] },
  emergency_cases: { model: EmergencyCase, select: 'caseNumber triagePriority arrivalMode status presentingComplaint createdAt', columns: ['caseNumber', 'triagePriority', 'arrivalMode', 'status', 'presentingComplaint', 'createdAt'] },
  lab_bookings: { model: TestBooking, select: 'bookingId preferredDate bookingStatus paymentStatus amountPaid createdAt', columns: ['bookingId', 'preferredDate', 'bookingStatus', 'paymentStatus', 'amountPaid', 'createdAt'] },
  radiology_requests: { model: RadiologyRequest, select: 'requestNumber modality examinationName priority status chargePaise paymentStatus createdAt', columns: ['requestNumber', 'modality', 'examinationName', 'priority', 'status', 'chargePaise', 'paymentStatus', 'createdAt'] },
  surgery_cases: { model: SurgeryCase, select: 'caseNumber procedureName category urgency status chargePaise paymentStatus createdAt', columns: ['caseNumber', 'procedureName', 'category', 'urgency', 'status', 'chargePaise', 'paymentStatus', 'createdAt'] },
  blood_bank_requests: { model: BloodBankRequest, select: 'requestNumber componentType quantity urgency status chargePaise paymentStatus createdAt', columns: ['requestNumber', 'componentType', 'quantity', 'urgency', 'status', 'chargePaise', 'paymentStatus', 'createdAt'] },
  insurance_claims: { model: InsuranceClaim, select: 'claimNumber payerRole claimedPaise approvedPaise settledPaise patientResponsibilityPaise status createdAt', columns: ['claimNumber', 'payerRole', 'claimedPaise', 'approvedPaise', 'settledPaise', 'patientResponsibilityPaise', 'status', 'createdAt'] },
  payments: { model: Payment, select: 'paymentId serviceType amountPaise refundPaise currency status paymentMode paymentReference capturedAt createdAt', columns: ['paymentId', 'serviceType', 'amountPaise', 'refundPaise', 'currency', 'status', 'paymentMode', 'paymentReference', 'capturedAt', 'createdAt'] },
  invoices: { model: Invoice, select: 'invoiceNumber financialYear currency amountPaise taxPaise serviceType serviceDescription paidAt status', columns: ['invoiceNumber', 'financialYear', 'currency', 'amountPaise', 'taxPaise', 'serviceType', 'serviceDescription', 'paidAt', 'status'] },
  ledger_entries: { model: LedgerEntry, select: 'entryId entryType serviceType serviceReference debitPaise creditPaise amountPaise currency description createdAt', columns: ['entryId', 'entryType', 'serviceType', 'serviceReference', 'debitPaise', 'creditPaise', 'amountPaise', 'currency', 'description', 'createdAt'] },
  hospital_config: { model: Hospital, select: 'name code email phone address publicSlug isActive createdAt', columns: ['name', 'code', 'email', 'phone', 'address', 'publicSlug', 'isActive', 'createdAt'], selfQuery: true },
})

const REQUIRED_INDEXES = [
  { model: BackupJob, name: 'backupId_1', unique: true },
  { model: BackupJob, name: 'idempotencyKey_1', unique: true },
  { model: BackupSchedule, name: 'scheduleKey_1', unique: true },
  { model: RestoreVerification, name: 'verificationId_1', unique: true },
  { model: RestoreRequest, name: 'requestId_1', unique: true },
  { model: ExportJob, name: 'exportId_1', unique: true },
  { model: ExportJob, name: 'downloadToken_1', unique: true },
]

let cachedIndexOkUntil = 0
async function verifyBackupIndexes() {
  if (Date.now() < cachedIndexOkUntil) return { ok: true, missing: [] }
  const missing = []
  for (const spec of REQUIRED_INDEXES) {
    let indexes = []
    try { indexes = await spec.model.collection.indexes() } catch { missing.push(`${spec.model.collection.collectionName}.${spec.name}`); continue }
    const found = indexes.find((i) => i.name === spec.name)
    if (!found || (spec.unique && !found.unique)) missing.push(`${spec.model.collection.collectionName}.${spec.name}`)
  }
  if (missing.length === 0) {
    cachedIndexOkUntil = Date.now() + 60_000
    return { ok: true, missing: [] }
  }
  return { ok: false, missing }
}

async function requireBackupIndexes(req, res, next) {
  try {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next()
    const check = await verifyBackupIndexes()
    if (!check.ok) {
      return res.status(503).json({
        success: false,
        code: 'BACKUP_INDEXES_NOT_READY',
        message: 'Backup & Export writes are disabled until required database uniqueness indexes are verified.',
        missingIndexes: check.missing,
      })
    }
    return next()
  } catch (err) { return next(err) }
}

function detectMongoTool(toolName) {
  const candidates = [
    toolName,
    `C:\\Program Files\\MongoDB\\Tools\\100\\bin\\${toolName}.exe`,
  ]
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { timeout: 3000, stdio: 'ignore' })
      return bin
    } catch { /* try next */ }
  }
  return null
}

router.use(protect)
router.use(requireBackupIndexes)

// ── Platform-Only Disaster Recovery Status & Capabilities (Super Admin ONLY) ─
router.get('/dr-status', requireRoles('super_admin'), async (_req, res, next) => {
  try {
    const [latestVerified, latestRestore, totalBackups, schedules, idx] = await Promise.all([
      BackupJob.findOne({ status: { $in: ['integrity_verified', 'restore_verified'] } }).sort({ completedAt: -1 }).lean(),
      RestoreVerification.findOne({ status: 'verified' }).sort({ createdAt: -1 }).lean(),
      BackupJob.countDocuments({ status: { $ne: 'deleted' } }),
      BackupSchedule.find({}).lean(),
      verifyBackupIndexes(),
    ])
    const mongodumpPath = detectMongoTool('mongodump')
    const mongorestorePath = detectMongoTool('mongorestore')
    const storageStatus = getStorageStatus()
    const encryptionStatus = getEncryptionStatus()

    return res.json({
      success: true,
      data: {
        latestVerifiedBackup: latestVerified || null,
        latestRestoreDrill: latestRestore || null,
        totalBackups,
        schedules,
        backupAgeHours: latestVerified?.completedAt ? Math.round((Date.now() - new Date(latestVerified.completedAt).getTime()) / 3600_000) : null,
        runtimeCapabilities: {
          mongodumpAvailable: Boolean(mongodumpPath),
          mongorestoreAvailable: Boolean(mongorestorePath),
          persistentStorageConfigured: storageStatus.s3Configured,
          encryptionConfigured: encryptionStatus.configured,
          encryptionVersion: encryptionStatus.version,
          unattendedSchedulingReady: Boolean(storageStatus.s3Configured && encryptionStatus.configured && mongodumpPath),
        },
        rpoTargetHours: Number(process.env.DR_RPO_TARGET_HOURS || 24),
        rtoTargetHours: Number(process.env.DR_RTO_TARGET_HOURS || 4),
        indexesReady: idx.ok,
        externalStorageStatus: storageStatus.s3Configured ? 'configured' : 'deferred_not_configured',
      },
    })
  } catch (err) { return next(err) }
})

// ── Platform-Only Backup Jobs (Hospital Admin STRICTLY Blocked: 403) ─────────
router.get('/jobs', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const filter = {}
    if (req.query.environment && BACKUP_ENVIRONMENTS.includes(req.query.environment)) filter.environment = req.query.environment
    const jobs = await BackupJob.find(filter).sort({ createdAt: -1 }).limit(100).lean()
    return res.json({ success: true, data: { jobs } })
  } catch (err) { return next(err) }
})

router.post('/jobs', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    const environment = String(b.environment || '').trim()
    if (!BACKUP_ENVIRONMENTS.includes(environment)) {
      return res.status(400).json({ success: false, message: `Invalid environment. Allowed: ${BACKUP_ENVIRONMENTS.join(', ')}` })
    }
    const idempotencyKey = String(req.headers['idempotency-key'] || b.idempotencyKey || '').trim().slice(0, 80)
    if (idempotencyKey) {
      const dup = await BackupJob.findOne({ idempotencyKey }).lean()
      if (dup) return res.status(200).json({ success: true, duplicate: true, data: { job: dup } })
    }
    // Never accept arbitrary MongoDB URIs, shell commands, or paths from API
    const envDbMap = {
      synthetic_test: 'careflow_hms_backup_drill_src',
      local_dev: 'careflow_hms_dev',
      staging: 'careflow_hms_staging',
      production: 'careflow_hms_prod',
    }
    const activeLock = await BackupJob.findOne({
      environment,
      status: 'running',
      lockUntil: { $gt: new Date() },
    }).lean()
    if (activeLock) {
      return res.status(409).json({ success: false, message: `Backup job ${activeLock.backupId} is already running for ${environment}` })
    }

    const backupId = await nextIdentifier('BKP')
    const job = await BackupJob.create({
      backupId,
      idempotencyKey,
      backupType: 'manual',
      environment,
      databaseName: envDbMap[environment],
      status: 'requested',
      consistencyMethod: b.consistencyMethod === 'controlled_quiesced' ? 'controlled_quiesced' : 'logical_mongodump',
      storageProvider: getStorageStatus().s3Configured ? 's3_private' : 'none',
      reason: String(b.reason || '').slice(0, 500),
      protected: Boolean(b.protected),
      legalHold: Boolean(b.legalHold),
      requestedBy: req.user._id,
    })
    await recordAudit(req, { action: 'backup.job.request', resource: 'BackupJob', resourceId: String(job._id), details: { backupId, environment } })
    return res.status(201).json({ success: true, data: { job } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate backup request prevented' })
    return next(err)
  }
})

// Protected Retention Delete Guard (blocks deleting protected, legalHold, or last recoverable backup)
router.delete('/jobs/:id', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const job = await BackupJob.findById(req.params.id)
    if (!job) return res.status(404).json({ success: false, message: 'Backup job not found' })
    if (job.protected || job.legalHold) {
      return res.status(409).json({ success: false, message: 'Protected or legal-hold backup cannot be deleted' })
    }
    const recoverableStatuses = ['integrity_verified', 'restore_verified']
    if (recoverableStatuses.includes(job.status)) {
      const otherRecoverable = await BackupJob.countDocuments({ _id: { $ne: job._id }, environment: job.environment, status: { $in: recoverableStatuses } })
      if (otherRecoverable === 0) {
        return res.status(409).json({ success: false, message: 'Cannot delete the last known recoverable backup for this environment' })
      }
    }
    job.status = 'deleted'
    await job.save()
    await recordAudit(req, { action: 'backup.job.delete', resource: 'BackupJob', resourceId: String(job._id), details: { backupId: job.backupId } })
    return res.json({ success: true, data: { deleted: true, backupId: job.backupId } })
  } catch (err) { return next(err) }
})

// ── Restore Request Workflow (NO one-click production restore!) ──────────────
router.get('/restore-requests', requireRoles('super_admin'), async (_req, res, next) => {
  try {
    const requests = await RestoreRequest.find({}).populate('backupJob', 'backupId environment status').sort({ createdAt: -1 }).limit(100).lean()
    return res.json({ success: true, data: { requests } })
  } catch (err) { return next(err) }
})

router.post('/restore-requests', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    if (!mongoose.isValidObjectId(b.backupJobId) || !BACKUP_ENVIRONMENTS.includes(b.targetEnvironment) || !b.reason) {
      return res.status(400).json({ success: false, message: 'backupJobId, valid targetEnvironment, and reason required' })
    }
    const job = await BackupJob.findById(b.backupJobId).lean()
    if (!job) return res.status(404).json({ success: false, message: 'Backup job not found' })
    const requestId = await nextIdentifier('RST')
    const rr = await RestoreRequest.create({
      requestId, backupJob: job._id, targetEnvironment: b.targetEnvironment,
      reason: String(b.reason).slice(0, 1000), maintenanceWindow: String(b.maintenanceWindow || '').slice(0, 200),
      status: 'pending_approval', requestedBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { restoreRequest: rr } })
  } catch (err) { return next(err) }
})

// ── Hospital-Scoped Logical Data Exports (Single Tenant Only, No Secrets) ────
router.get('/exports', requirePermission('export:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const exportsList = await ExportJob.find({ hospital: scope.hospitalId }).sort({ createdAt: -1 }).limit(100).lean()
    return res.json({ success: true, data: { exports: exportsList, datasets: EXPORT_DATASETS, formats: EXPORT_FORMATS } })
  } catch (err) { return next(err) }
})

router.post('/exports', requirePermission('export:create'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const dataset = String(b.dataset || '').trim()
    if (!EXPORT_DATASETS.includes(dataset)) {
      return res.status(400).json({ success: false, message: `Invalid dataset. Allowed allowlist: ${EXPORT_DATASETS.join(', ')}` })
    }
    const format = EXPORT_FORMATS.includes(b.format) ? b.format : 'json'
    const spec = DATASET_SPECS[dataset]
    const filter = spec.selfQuery ? { _id: scope.hospitalId } : { hospital: scope.hospitalId }
    if (b.from || b.to) {
      filter.createdAt = {}
      if (b.from) filter.createdAt.$gte = new Date(b.from)
      if (b.to) filter.createdAt.$lte = new Date(b.to)
    }

    const totalEligible = await spec.model.countDocuments(filter)
    const rows = await spec.model.find(filter).select(spec.select).limit(EXPORT_MAX_RECORDS).lean()
    const truncated = totalEligible > EXPORT_MAX_RECORDS

    let payloadBuf
    if (format === 'csv') {
      payloadBuf = Buffer.from(toSafeCsv(rows, spec.columns), 'utf8')
    } else {
      payloadBuf = Buffer.from(JSON.stringify({
        metadata: { dataset, hospitalId: String(scope.hospitalId), exportedAt: new Date().toISOString(), totalEligible, recordCount: rows.length, truncated },
        records: rows,
      }, null, 2), 'utf8')
    }

    fs.mkdirSync(path.join(EXPORT_DIR, String(scope.hospitalId)), { recursive: true })
    const exportId = await nextIdentifier('EXP')
    const ext = format === 'csv' ? 'csv' : 'json'
    const fileName = `${exportId}.${ext}`
    const fullPath = path.join(EXPORT_DIR, String(scope.hospitalId), fileName)
    fs.writeFileSync(fullPath, payloadBuf)
    const sha256 = sha256Hex(payloadBuf)

    const job = await ExportJob.create({
      exportId, hospital: scope.hospitalId, dataset, format,
      status: 'completed', recordCount: rows.length, sizeBytes: payloadBuf.length, sha256,
      downloadToken: crypto.randomBytes(24).toString('hex'),
      storageRef: fileName, truncated,
      expiresAt: new Date(Date.now() + 24 * 3600_000),
      requestedBy: req.user._id,
    })
    await recordAudit(req, { action: 'export.create', hospital: scope.hospitalId, resource: 'ExportJob', resourceId: String(job._id), details: { exportId, dataset, format, recordCount: rows.length } })
    return res.status(201).json({ success: true, data: { exportJob: job } })
  } catch (err) { return next(err) }
})

router.get('/exports/:id/download', requirePermission('export:download'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid export ID' })
    const job = await ExportJob.findOne({ _id: req.params.id, hospital: scope.hospitalId }).lean()
    if (!job) return res.status(404).json({ success: false, message: 'Export not found' })
    if (job.status !== 'completed') return res.status(409).json({ success: false, message: `Export not downloadable (status: ${job.status})` })
    if (new Date(job.expiresAt) <= new Date()) return res.status(410).json({ success: false, message: 'Export download has expired' })
    const fullPath = path.join(EXPORT_DIR, String(scope.hospitalId), path.basename(job.storageRef))
    if (!fs.existsSync(fullPath)) return res.status(404).json({ success: false, message: 'Export file missing' })
    const buf = fs.readFileSync(fullPath)
    if (sha256Hex(buf) !== job.sha256) return res.status(500).json({ success: false, message: 'Export integrity verification failed' })
    const mime = job.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8'
    res.setHeader('Content-Type', mime)
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(job.storageRef)}"`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, no-store')
    return res.send(buf)
  } catch (err) { return next(err) }
})

module.exports = router

