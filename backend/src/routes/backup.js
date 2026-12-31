const { Router } = require('express')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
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
const { protect, requireRoles, requirePermission, resolveEffectivePermissions } = require('../middleware/auth')
const { resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { toSafeCsv, toSafeXlsx, toSafePdf, sha256Hex, getEncryptionStatus } = require('../services/backupCrypto')
const { executeBackupJob, verifyBackupRestore, reconcileInterruptedBackupOperations, detectMongoTool, getMongoToolInfo, getBackupS3Config, resolveBackupStorageMode, resolveRestoreTargetConfig } = require('../services/backupExecutor')
const {
  resolveActiveBackupEnvironment,
  isValidTimeZone,
  computeNextRunAt,
  detectMissedBackup,
  enforceBackupRetention,
  ensureBackupSchedule,
  runScheduledBackupTick,
} = require('../services/backupScheduler')
const { getStorageStatus } = require('../services/radiologyStorage')

const router = Router()
function resolveExportDir() {
  return process.env.EXPORT_STORAGE_DIR
    ? path.resolve(process.env.EXPORT_STORAGE_DIR)
    : path.resolve(__dirname, '../../../.private_exports')
}
const EXPORT_MAX_RECORDS = 5000

const DATASET_SPECS = Object.freeze({
  patients: {
    model: Patient,
    select: 'patientId fullName age gender mobile bloodGroup visitType allergyStatus createdAt',
    columns: ['patientId', 'fullName', 'age', 'gender', 'mobile', 'bloodGroup', 'visitType', 'allergyStatus', 'createdAt'],
    requiredPermissions: ['patients:view', 'patients:export'],
    patientField: '_id',
  },
  appointments: {
    model: Appointment,
    select: 'appointmentId appointmentDate slotStart bookingStatus paymentStatus consultationFee createdAt',
    columns: ['appointmentId', 'appointmentDate', 'slotStart', 'bookingStatus', 'paymentStatus', 'consultationFee', 'createdAt'],
    requiredPermissions: ['appointments:view', 'appointments:export'],
    patientField: 'patient',
    financialFields: ['consultationFee'],
  },
  admissions: {
    model: Admission,
    select: 'admissionId status preferredCategory admissionDate estimatedChargesPaise advancePaidPaise createdAt',
    columns: ['admissionId', 'status', 'preferredCategory', 'admissionDate', 'estimatedChargesPaise', 'advancePaidPaise', 'createdAt'],
    requiredPermissions: ['admissions:view', 'admissions:export'],
    patientField: 'patient',
    financialFields: ['estimatedChargesPaise', 'advancePaidPaise'],
  },
  emergency_cases: {
    model: EmergencyCase,
    select: 'caseNumber triagePriority arrivalMode status presentingComplaint createdAt',
    columns: ['caseNumber', 'triagePriority', 'arrivalMode', 'status', 'presentingComplaint', 'createdAt'],
    requiredPermissions: ['emergency:view', 'emergency:reports'],
    patientField: 'patient',
  },
  lab_bookings: {
    model: TestBooking,
    select: 'bookingId preferredDate bookingStatus paymentStatus amountPaid createdAt',
    columns: ['bookingId', 'preferredDate', 'bookingStatus', 'paymentStatus', 'amountPaid', 'createdAt'],
    requiredPermissions: ['tests:view', 'tests:export'],
    patientField: 'patient',
    financialFields: ['amountPaid'],
  },
  radiology_requests: {
    model: RadiologyRequest,
    select: 'requestNumber modality examinationName priority status chargePaise paymentStatus createdAt',
    columns: ['requestNumber', 'modality', 'examinationName', 'priority', 'status', 'chargePaise', 'paymentStatus', 'createdAt'],
    requiredPermissions: ['radiology:view', 'radiology:reports'],
    patientField: 'patient',
    financialFields: ['chargePaise'],
  },
  surgery_cases: {
    model: SurgeryCase,
    select: 'caseNumber procedureName category urgency status chargePaise paymentStatus createdAt',
    columns: ['caseNumber', 'procedureName', 'category', 'urgency', 'status', 'chargePaise', 'paymentStatus', 'createdAt'],
    requiredPermissions: ['ot:view', 'ot:reports'],
    patientField: 'patient',
    financialFields: ['chargePaise'],
  },
  blood_bank_requests: {
    model: BloodBankRequest,
    select: 'requestNumber componentType quantity urgency status chargePaise paymentStatus createdAt',
    columns: ['requestNumber', 'componentType', 'quantity', 'urgency', 'status', 'chargePaise', 'paymentStatus', 'createdAt'],
    requiredPermissions: ['bloodbank:view', 'bloodbank:reports'],
    patientField: 'patient',
    financialFields: ['chargePaise'],
  },
  insurance_claims: {
    model: InsuranceClaim,
    select: 'claimNumber payerRole claimedPaise approvedPaise settledPaise patientResponsibilityPaise status createdAt',
    columns: ['claimNumber', 'payerRole', 'claimedPaise', 'approvedPaise', 'settledPaise', 'patientResponsibilityPaise', 'status', 'createdAt'],
    requiredPermissions: ['insurance:view', 'insurance:reports'],
    patientField: 'patient',
    financialFields: ['claimedPaise', 'approvedPaise', 'settledPaise', 'patientResponsibilityPaise'],
  },
  payments: {
    model: Payment,
    select: 'paymentId serviceType amountPaise refundPaise currency status paymentMode paymentReference capturedAt createdAt',
    columns: ['paymentId', 'serviceType', 'amountPaise', 'refundPaise', 'currency', 'status', 'paymentMode', 'paymentReference', 'capturedAt', 'createdAt'],
    requiredPermissions: ['accounts:view', 'accounts:export'],
    patientField: 'patient',
    financialFields: ['amountPaise', 'refundPaise'],
  },
  invoices: {
    model: Invoice,
    select: 'invoiceNumber financialYear currency amountPaise taxPaise serviceType serviceDescription paidAt status',
    columns: ['invoiceNumber', 'financialYear', 'currency', 'amountPaise', 'taxPaise', 'serviceType', 'serviceDescription', 'paidAt', 'status'],
    requiredPermissions: ['accounts:view', 'accounts:export'],
    patientField: 'patient',
    financialFields: ['amountPaise', 'taxPaise'],
  },
  ledger_entries: {
    model: LedgerEntry,
    select: 'entryId entryType serviceType serviceReference debitPaise creditPaise amountPaise currency description createdAt',
    columns: ['entryId', 'entryType', 'serviceType', 'serviceReference', 'debitPaise', 'creditPaise', 'amountPaise', 'currency', 'description', 'createdAt'],
    requiredPermissions: ['accounts:view', 'accounts:export'],
    patientField: 'patient',
    financialFields: ['debitPaise', 'creditPaise', 'amountPaise'],
  },
  hospital_config: {
    model: Hospital,
    select: 'name code email phone address publicSlug isActive createdAt',
    columns: ['name', 'code', 'email', 'phone', 'address', 'publicSlug', 'isActive', 'createdAt'],
    requiredPermissions: ['settings:view'],
    selfQuery: true,
  },
})

function hasDatasetPermission(user, requiredPermissions = []) {
  if (!requiredPermissions.length) return true
  const perms = user?.effectivePermissions || resolveEffectivePermissions(user || {})
  if (perms.includes('*')) return true
  return requiredPermissions.some((p) => perms.includes(p))
}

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

// External Scheduler / Cron Trigger (accepts super_admin JWT OR timing-safe X-Backup-Scheduler-Token)
router.post('/schedule/run', requireBackupIndexes, async (req, res, next) => {
  const tokenHeader = String(req.headers['x-backup-scheduler-token'] || '').trim()
  if (tokenHeader) {
    const expected = String(process.env.BACKUP_SCHEDULER_TOKEN || '').trim()
    if (!expected || expected.length < 24) {
      return res.status(503).json({ success: false, code: 'SCHEDULER_TOKEN_NOT_CONFIGURED', message: 'External backup scheduler token is not configured.' })
    }
    const a = crypto.createHash('sha256').update(tokenHeader).digest()
    const b = crypto.createHash('sha256').update(expected).digest()
    if (!crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ success: false, message: 'Invalid backup scheduler token' })
    }
    try {
      const environment = BACKUP_ENVIRONMENTS.includes(req.body?.environment) ? req.body.environment : resolveActiveBackupEnvironment()
      const force = Boolean(req.body?.force)
      const result = await runScheduledBackupTick({ environment, force, triggerSource: 'external_webhook' })
      return res.status(result.skipped ? 200 : 201).json({ success: true, data: result })
    } catch (err) {
      if (err.status) return res.status(err.status).json({ success: false, code: err.code, message: err.message })
      return next(err)
    }
  }

  return protect(req, res, (authErr) => {
    if (authErr) return next(authErr)
    return requireRoles('super_admin')(req, res, async (roleErr) => {
      if (roleErr) return next(roleErr)
      try {
        const environment = BACKUP_ENVIRONMENTS.includes(req.body?.environment) ? req.body.environment : resolveActiveBackupEnvironment()
        const force = req.body?.force !== undefined ? Boolean(req.body.force) : true
        const asyncMode = Boolean(req.body?.async)
        const result = await runScheduledBackupTick({
          environment,
          force,
          async: asyncMode,
          triggerSource: 'manual_admin',
          actorId: req.user._id,
        })
        await recordAudit(req, {
          action: 'backup.schedule.run',
          resource: 'BackupSchedule',
          resourceId: String(result.schedule?._id || result.job?._id || environment),
          details: { environment, skipped: result.skipped, accepted: Boolean(result.accepted), backupId: result.job?.backupId || null },
        })
        return res.status(result.skipped ? 200 : (result.accepted ? 202 : 201)).json({ success: true, data: result })
      } catch (err) {
        if (err.status) return res.status(err.status).json({ success: false, code: err.code, message: err.message })
        return next(err)
      }
    })
  })
})

router.use(protect)
router.use(requireBackupIndexes)

// ── Platform-Only Disaster Recovery Status & Capabilities (Super Admin ONLY) ─
router.get('/dr-status', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const activeEnvironment = BACKUP_ENVIRONMENTS.includes(req.query.environment)
      ? req.query.environment
      : resolveActiveBackupEnvironment()
    await reconcileInterruptedBackupOperations({ environment: activeEnvironment }).catch(() => {})
    const activeSchedule = await ensureBackupSchedule(activeEnvironment)

    const [latestVerified, latestRestore, activeRestoreVerification, restoreHistory, totalBackups, failedBackupsCount, successfulVerificationsCount, failedVerificationsCount, schedules, idx] = await Promise.all([
      BackupJob.findOne({ status: { $in: ['integrity_verified', 'restore_verified'] } }).sort({ completedAt: -1 }).lean(),
      RestoreVerification.findOne({ status: 'verified' }).sort({ createdAt: -1 }).lean(),
      RestoreVerification.findOne({ status: 'running' }).sort({ createdAt: -1 }).lean(),
      RestoreVerification.find({}).sort({ createdAt: -1 }).limit(10).lean(),
      BackupJob.countDocuments({ status: { $ne: 'deleted' } }),
      BackupJob.countDocuments({ status: 'failed' }),
      RestoreVerification.countDocuments({ status: 'verified' }),
      RestoreVerification.countDocuments({ status: 'failed' }),
      BackupSchedule.find({}).sort({ environment: 1 }).lean(),
      verifyBackupIndexes(),
    ])
    const mongodumpInfo = getMongoToolInfo('mongodump')
    const mongorestoreInfo = getMongoToolInfo('mongorestore')
    const mongodumpPath = mongodumpInfo.path
    const mongorestorePath = mongorestoreInfo.path
    const storageStatus = getStorageStatus()
    const backupS3 = getBackupS3Config()
    const encryptionStatus = getEncryptionStatus()
    let backupStorageMode = null
    let backupStorageError = ''
    try {
      backupStorageMode = resolveBackupStorageMode()
    } catch (err) {
      backupStorageError = err.message
    }
    const missedBackupAlert = detectMissedBackup(activeSchedule)
    let restoreTarget = { dedicated: false, dbName: '' }
    let restoreTargetError = ''
    try {
      restoreTarget = resolveRestoreTargetConfig()
    } catch (err) {
      restoreTargetError = err.message
    }
    const configuredReady = Boolean((backupS3.configured || storageStatus.s3Configured) && encryptionStatus.configured && mongodumpPath && mongorestorePath)
    const testedReady = Boolean(latestRestore && latestRestore.status === 'verified')
    const alertEmail = String(process.env.BACKUP_ALERT_EMAIL || process.env.SUPER_ADMIN_EMAIL || 'info@digiskyit.com').trim()

    return res.json({
      success: true,
      data: {
        activeEnvironment,
        activeSchedule: activeSchedule.toObject(),
        latestVerifiedBackup: latestVerified || null,
        latestRestoreDrill: latestRestore || null,
        activeRestoreVerification: activeRestoreVerification || null,
        restoreHistory,
        totalBackups,
        failedBackupsCount,
        successfulVerificationsCount,
        failedVerificationsCount,
        schedules,
        missedBackupAlert,
        backupAgeHours: latestVerified?.completedAt ? Math.round((Date.now() - new Date(latestVerified.completedAt).getTime()) / 3600_000) : null,
        rpoMinutes: latestVerified?.completedAt ? Math.round((Date.now() - new Date(latestVerified.completedAt).getTime()) / 60_000) : null,
        lastRtoMs: latestRestore?.durationMs || null,
        assetBackupCoverage: latestVerified?.assetBackupCoverage || 'metadata_manifest_only',
        objectContentBackupNote: 'MongoDB encrypted archives include StoredFile metadata manifests, and active StoredFile binary objects are archived into a separate encrypted, checksummed object bundle when storage is reachable; Atlas PITR snapshots remain recommended for multi-collection point-in-time recovery.',
        consistencyModel: {
          method: 'logical_mongodump',
          oplogCombinedWithDb: false,
          pointInTimeRecovery: false,
          atlasPitrRecommended: true,
        },
        readinessSummary: {
          configuredReady,
          testedReady,
          lastTestedAt: latestRestore?.createdAt || null,
          rpoTargetMinutes: Number(activeSchedule.rpoTargetMinutes || 1440),
          rtoTargetMinutes: Number(activeSchedule.rtoTargetMinutes || 60),
          alertEmail,
        },
        runtimeCapabilities: {
          mongodumpAvailable: Boolean(mongodumpPath),
          mongodumpVersion: mongodumpInfo.version || '',
          mongorestoreAvailable: Boolean(mongorestorePath),
          mongorestoreVersion: mongorestoreInfo.version || '',
          persistentStorageConfigured: Boolean(backupS3.configured || storageStatus.s3Configured),
          dedicatedBackupBucketConfigured: Boolean(backupS3.dedicated && backupS3.configured),
          backupStorageProvider: backupStorageMode?.provider || 'unavailable',
          backupStorageError,
          encryptionConfigured: encryptionStatus.configured,
          encryptionKeyId: encryptionStatus.keyId || '',
          encryptionKeyringCount: encryptionStatus.keyringCount || 0,
          encryptionVersion: encryptionStatus.version,
          schedulerTokenConfigured: Boolean(String(process.env.BACKUP_SCHEDULER_TOKEN || '').trim().length >= 24),
          restoreTargetConfigured: Boolean(restoreTarget.dedicated && restoreTarget.dbName),
          restoreDbName: restoreTarget.dbName || '',
          restoreTargetError,
          unattendedSchedulingReady: Boolean((backupS3.configured || storageStatus.s3Configured) && encryptionStatus.configured && mongodumpPath),
        },
        rpoTargetHours: Math.round(Number(activeSchedule.rpoTargetMinutes || 1440) / 60),
        rtoTargetHours: Math.round((Number(activeSchedule.rtoTargetMinutes || 60) / 60) * 10) / 10,
        indexesReady: idx.ok,
        externalStorageStatus: (backupS3.configured || storageStatus.s3Configured) ? 'configured' : 'deferred_not_configured',
      },
    })
  } catch (err) { return next(err) }
})

// ── Automated Backup Schedule Management (Super Admin ONLY) ──────────────────
router.get('/schedule', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const environment = BACKUP_ENVIRONMENTS.includes(req.query.environment)
      ? req.query.environment
      : resolveActiveBackupEnvironment()
    const schedule = await ensureBackupSchedule(environment)
    const missed = detectMissedBackup(schedule)
    return res.json({ success: true, data: { schedule: schedule.toObject(), missed } })
  } catch (err) { return next(err) }
})

router.put('/schedule', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const b = req.body || {}
    const environment = BACKUP_ENVIRONMENTS.includes(b.environment)
      ? b.environment
      : resolveActiveBackupEnvironment()
    const schedule = await ensureBackupSchedule(environment)

    if (b.frequency !== undefined) {
      if (!['daily', 'weekly', 'monthly', 'custom'].includes(b.frequency)) {
        return res.status(400).json({ success: false, message: 'Invalid frequency. Allowed: daily, weekly, monthly, custom' })
      }
      schedule.frequency = b.frequency
    }
    if (b.timezone !== undefined) {
      if (!isValidTimeZone(b.timezone)) {
        return res.status(400).json({ success: false, message: `Invalid IANA timezone: ${b.timezone}` })
      }
      schedule.timezone = String(b.timezone).trim()
    }
    if (b.cronExpression !== undefined) schedule.cronExpression = String(b.cronExpression).trim().slice(0, 60) || '0 2 * * *'
    if (b.retentionDays !== undefined) {
      const days = Number(b.retentionDays)
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        return res.status(400).json({ success: false, message: 'retentionDays must be between 1 and 3650' })
      }
      schedule.retentionDays = Math.floor(days)
    }
    if (b.maxRetries !== undefined) {
      const retries = Number(b.maxRetries)
      if (!Number.isFinite(retries) || retries < 0 || retries > 5) {
        return res.status(400).json({ success: false, message: 'maxRetries must be between 0 and 5' })
      }
      schedule.maxRetries = Math.floor(retries)
    }
    if (b.rpoTargetMinutes !== undefined) {
      const rpo = Number(b.rpoTargetMinutes)
      if (Number.isFinite(rpo) && rpo >= 15 && rpo <= 43200) schedule.rpoTargetMinutes = Math.floor(rpo)
    }
    if (b.rtoTargetMinutes !== undefined) {
      const rto = Number(b.rtoTargetMinutes)
      if (Number.isFinite(rto) && rto >= 5 && rto <= 1440) schedule.rtoTargetMinutes = Math.floor(rto)
    }
    if (b.enabled !== undefined) schedule.enabled = Boolean(b.enabled)
    schedule.nextRunAt = computeNextRunAt(schedule, new Date())
    schedule.updatedBy = req.user._id
    await schedule.save()

    await recordAudit(req, {
      action: 'backup.schedule.update',
      resource: 'BackupSchedule',
      resourceId: String(schedule._id),
      details: { environment, frequency: schedule.frequency, timezone: schedule.timezone, enabled: schedule.enabled, retentionDays: schedule.retentionDays },
    })
    return res.json({ success: true, data: { schedule: schedule.toObject() } })
  } catch (err) { return next(err) }
})

// ── Retention & Legal Hold Controls (Super Admin ONLY) ───────────────────────
router.patch('/jobs/:id/retention', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid backup job ID' })
    const job = await BackupJob.findById(req.params.id)
    if (!job) return res.status(404).json({ success: false, message: 'Backup job not found' })
    if (req.body?.protected !== undefined) job.protected = Boolean(req.body.protected)
    if (req.body?.legalHold !== undefined) job.legalHold = Boolean(req.body.legalHold)
    if (req.body?.expiresAt !== undefined) {
      job.expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null
    }
    await job.save()
    await recordAudit(req, {
      action: 'backup.job.retention_update',
      resource: 'BackupJob',
      resourceId: String(job._id),
      details: { backupId: job.backupId, protected: job.protected, legalHold: job.legalHold, expiresAt: job.expiresAt },
    })
    return res.json({ success: true, data: { job: job.toObject() } })
  } catch (err) { return next(err) }
})

router.post('/retention/enforce', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const environment = BACKUP_ENVIRONMENTS.includes(req.body?.environment)
      ? req.body.environment
      : resolveActiveBackupEnvironment()
    const schedule = await ensureBackupSchedule(environment)
    const dryRun = Boolean(req.body?.dryRun)
    const result = await enforceBackupRetention({ environment, retentionDays: schedule.retentionDays, dryRun })
    await recordAudit(req, {
      action: 'backup.retention.enforce',
      resource: 'BackupSchedule',
      resourceId: String(schedule._id),
      details: { environment, dryRun, eligibleCount: result.eligibleCount, expiredCount: result.expiredIds.length },
    })
    return res.json({ success: true, data: result })
  } catch (err) { return next(err) }
})

// ── Platform-Only Backup Jobs (Hospital Admin STRICTLY Blocked: 403) ─────────
router.get('/jobs', requireRoles('super_admin'), async (req, res, next) => {
  try {
    await reconcileInterruptedBackupOperations({
      environment: BACKUP_ENVIRONMENTS.includes(req.query.environment) ? req.query.environment : undefined,
    }).catch(() => {})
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
    const envDbMap = {
      synthetic_test: 'careflow_hms_phase7_test',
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
      backupType: b.backupType === 'synthetic_drill' ? 'synthetic_drill' : 'manual',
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

// Execute local/synthetic backup job -> mongodump + AES-256-GCM + SHA-256 manifest
router.post('/jobs/:id/execute', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid backup job ID' })
    const job = await executeBackupJob(req.params.id, { workerId: `api-${req.user._id}` })
    await recordAudit(req, { action: 'backup.job.execute', resource: 'BackupJob', resourceId: String(job._id), details: { backupId: job.backupId, sizeBytes: job.sizeBytes } })
    return res.json({ success: true, data: { job } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, code: err.code, message: err.message })
    return next(err)
  }
})

// Isolated restore verification drill for an encrypted backup job
router.post('/jobs/:id/verify-restore', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid backup job ID' })
    await reconcileInterruptedBackupOperations().catch(() => {})
    const asyncMode = Boolean(req.body?.async)
    if (asyncMode) {
      const job = await BackupJob.findById(req.params.id).lean()
      if (!job) return res.status(404).json({ success: false, message: 'Backup job not found' })
      if (['deleted', 'failed', 'running', 'requested'].includes(job.status)) {
        return res.status(409).json({ success: false, code: 'INVALID_BACKUP_STATUS', message: `Backup job ${job.backupId} cannot be verified in status '${job.status}'` })
      }
      if (!job.encrypted || !job.sha256 || !job.sizeBytes || !job.storageRef) {
        return res.status(409).json({ success: false, code: 'METADATA_ONLY_BACKUP', message: 'Cannot verify restore for metadata-only or unencrypted backup job' })
      }
      const runningVerification = await RestoreVerification.findOne({
        status: 'running',
        createdAt: { $gt: new Date(Date.now() - 10 * 60_000) },
      }).lean()
      if (runningVerification) {
        return res.status(409).json({ success: false, code: 'RESTORE_ALREADY_RUNNING', message: `Restore verification ${runningVerification.verificationId} is already in progress` })
      }
      setImmediate(() => {
        verifyBackupRestore(req.params.id, { actorId: req.user._id })
          .then((result) => recordAudit(req, {
            action: 'backup.job.verify_restore',
            resource: 'BackupJob',
            resourceId: String(req.params.id),
            details: { verificationId: result.verification.verificationId, restoredDocCount: result.verification.restoredDocCount },
          }))
          .catch(() => {})
      })
      return res.status(202).json({
        success: true,
        data: {
          accepted: true,
          jobId: String(job._id),
          backupId: job.backupId,
          status: 'verifying',
        },
      })
    }

    const result = await verifyBackupRestore(req.params.id, { actorId: req.user._id })
    await recordAudit(req, { action: 'backup.job.verify_restore', resource: 'BackupJob', resourceId: String(req.params.id), details: { verificationId: result.verification.verificationId, restoredDocCount: result.verification.restoredDocCount } })
    return res.json({ success: true, data: result })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, code: err.code, message: err.message })
    return next(err)
  }
})

// Protected Retention Delete Guard (transaction-locked against concurrent last-backup deletion)
router.delete('/jobs/:id', requireRoles('super_admin'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid backup job ID' })
    let deletedBackupId = ''
    const recoverableStatuses = ['integrity_verified', 'restore_verified']

    await session.withTransaction(async () => {
      const job = await BackupJob.findOneAndUpdate(
        { _id: req.params.id, status: { $ne: 'deleted' } },
        { $inc: { __v: 1 } },
        { session, returnDocument: 'after' }
      )
      if (!job) throw Object.assign(new Error('Backup job not found'), { status: 404 })
      if (job.protected || job.legalHold) {
        throw Object.assign(new Error('Protected or legal-hold backup cannot be deleted'), { status: 409 })
      }
      if (recoverableStatuses.includes(job.status)) {
        // Lock all recoverable jobs in the same environment so concurrent DELETE calls serialize cleanly
        await BackupJob.updateMany(
          { environment: job.environment, status: { $in: recoverableStatuses } },
          { $inc: { __v: 1 } },
          { session }
        )
        const otherRecoverable = await BackupJob.countDocuments({
          _id: { $ne: job._id },
          environment: job.environment,
          status: { $in: recoverableStatuses },
        }).session(session)
        if (otherRecoverable === 0) {
          throw Object.assign(new Error('Cannot delete the last known recoverable backup for this environment'), { status: 409 })
        }
      }
      job.status = 'deleted'
      await job.save({ session })
      deletedBackupId = job.backupId
    })

    await recordAudit(req, { action: 'backup.job.delete', resource: 'BackupJob', resourceId: String(req.params.id), details: { backupId: deletedBackupId } })
    return res.json({ success: true, data: { deleted: true, backupId: deletedBackupId } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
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
    await recordAudit(req, { action: 'backup.restore_request.create', resource: 'RestoreRequest', resourceId: String(rr._id), details: { requestId, targetEnvironment: b.targetEnvironment } })
    return res.status(201).json({ success: true, data: { restoreRequest: rr } })
  } catch (err) { return next(err) }
})

router.patch('/restore-requests/:id', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid restore request ID' })
    const decision = String(req.body?.status || '').trim()
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'Status must be approved or rejected' })
    }
    const rr = await RestoreRequest.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          status: decision,
          approvedBy: req.user._id,
          approvedAt: new Date(),
          decisionNotes: String(req.body?.decisionNotes || '').slice(0, 500),
        },
      },
      { returnDocument: 'after' }
    ).populate('backupJob', 'backupId environment status')
    if (!rr) return res.status(404).json({ success: false, message: 'Restore request not found' })
    await recordAudit(req, { action: `backup.restore_request.${decision}`, resource: 'RestoreRequest', resourceId: String(rr._id), details: { requestId: rr.requestId, targetEnvironment: rr.targetEnvironment } })
    return res.json({ success: true, data: { restoreRequest: rr } })
  } catch (err) { return next(err) }
})

// ── Hospital-Scoped Logical Data Exports (Single Tenant Only, No Secrets) ────
router.get('/exports', requirePermission('export:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const exportsList = await ExportJob.find({ hospital: scope.hospitalId }).sort({ createdAt: -1 }).limit(100).lean()
    const allowedDatasets = EXPORT_DATASETS.filter((ds) => hasDatasetPermission(req.user, DATASET_SPECS[ds].requiredPermissions))
    return res.json({ success: true, data: { exports: exportsList, datasets: allowedDatasets, formats: EXPORT_FORMATS } })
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
    const spec = DATASET_SPECS[dataset]
    if (!hasDatasetPermission(req.user, spec.requiredPermissions)) {
      return res.status(403).json({ success: false, message: `Missing dataset-specific permission for ${dataset}` })
    }

    const format = EXPORT_FORMATS.includes(b.format) ? b.format : 'json'
    const filter = spec.selfQuery ? { _id: scope.hospitalId } : { hospital: scope.hospitalId }
    let patientDoc = null
    if (b.patientId) {
      if (!spec.patientField) {
        return res.status(400).json({ success: false, message: `Dataset ${dataset} does not support patient-specific export` })
      }
      const patientQuery = mongoose.isValidObjectId(b.patientId)
        ? { hospital: scope.hospitalId, _id: b.patientId }
        : { hospital: scope.hospitalId, patientId: String(b.patientId).trim() }
      patientDoc = await Patient.findOne(patientQuery).select('_id patientId').lean()
      if (!patientDoc) return res.status(404).json({ success: false, message: 'Patient not found in this hospital' })
      filter[spec.patientField] = patientDoc._id
    }

    if (b.from || b.to) {
      filter.createdAt = {}
      if (b.from) filter.createdAt.$gte = new Date(b.from)
      if (b.to) filter.createdAt.$lte = new Date(b.to)
    }

    const totalEligible = await spec.model.countDocuments(filter)
    const rows = await spec.model.find(filter).select(spec.select).limit(EXPORT_MAX_RECORDS).lean()
    const truncated = totalEligible > EXPORT_MAX_RECORDS

    // Compute financial totals for datasets with monetary/numeric summary fields
    let totals = null
    let summaryRow = null
    if (spec.financialFields?.length) {
      totals = {}
      summaryRow = { [spec.columns[0]]: 'TOTAL' }
      for (const f of spec.financialFields) {
        const sum = rows.reduce((acc, r) => acc + Number(r[f] || 0), 0)
        totals[f] = sum
        summaryRow[f] = sum
      }
    }

    let payloadBuf
    if (format === 'csv') {
      payloadBuf = Buffer.from(toSafeCsv(rows, spec.columns, summaryRow), 'utf8')
    } else if (format === 'xlsx') {
      payloadBuf = toSafeXlsx(rows, spec.columns, dataset, summaryRow)
    } else if (format === 'pdf') {
      const hospDoc = await Hospital.findById(scope.hospitalId).select('name address').lean()
      const summaryLines = totals
        ? [`Totals: ${Object.entries(totals).map(([k, v]) => `${k}=${v} (₹${(v / 100).toFixed(2)})`).join(', ')}`]
        : []
      payloadBuf = await toSafePdf(`Careflow HMS Export - ${dataset}`, rows, spec.columns, summaryLines, {
        hospitalName: hospDoc?.name || '',
        hospitalAddress: hospDoc?.address || '',
      })
    } else {
      payloadBuf = Buffer.from(JSON.stringify({
        metadata: {
          dataset,
          hospitalId: String(scope.hospitalId),
          patientId: patientDoc ? patientDoc.patientId : null,
          exportedAt: new Date().toISOString(),
          totalEligible,
          recordCount: rows.length,
          truncated,
          ...(totals ? { totals } : {}),
        },
        records: rows,
      }, null, 2), 'utf8')
    }

    const exportBase = path.join(resolveExportDir(), String(scope.hospitalId))
    fs.mkdirSync(exportBase, { recursive: true })
    const exportId = await nextIdentifier('EXP')
    const fileName = `${exportId}.${format}`
    const fullPath = path.join(exportBase, fileName)
    fs.writeFileSync(fullPath, payloadBuf)
    const sha256 = sha256Hex(payloadBuf)

    const job = await ExportJob.create({
      exportId,
      hospital: scope.hospitalId,
      patient: patientDoc ? patientDoc._id : null,
      dataset,
      format,
      status: 'completed',
      recordCount: rows.length,
      sizeBytes: payloadBuf.length,
      sha256,
      downloadToken: crypto.randomBytes(24).toString('hex'),
      storageRef: fileName,
      truncated,
      expiresAt: new Date(Date.now() + 24 * 3600_000),
      requestedBy: req.user._id,
    })
    await recordAudit(req, { action: 'export.create', hospital: scope.hospitalId, resource: 'ExportJob', resourceId: String(job._id), details: { exportId, dataset, format, recordCount: rows.length, patientScoped: Boolean(patientDoc) } })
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

    const spec = DATASET_SPECS[job.dataset]
    if (spec && !hasDatasetPermission(req.user, spec.requiredPermissions)) {
      return res.status(403).json({ success: false, message: `Missing dataset-specific permission for ${job.dataset}` })
    }
    if (job.status !== 'completed') return res.status(409).json({ success: false, message: `Export not downloadable (status: ${job.status})` })
    if (new Date(job.expiresAt) <= new Date()) return res.status(410).json({ success: false, message: 'Export download has expired' })

    const baseDir = path.resolve(resolveExportDir(), String(scope.hospitalId))
    const safeName = path.basename(String(job.storageRef || ''))
    const fullPath = path.resolve(baseDir, safeName)
    if (!safeName || safeName !== job.storageRef || !fullPath.startsWith(baseDir + path.sep)) {
      return res.status(400).json({ success: false, message: 'Invalid export storage path' })
    }
    if (!fs.existsSync(fullPath)) return res.status(404).json({ success: false, message: 'Export file missing' })
    const buf = fs.readFileSync(fullPath)
    if (sha256Hex(buf) !== job.sha256) return res.status(500).json({ success: false, message: 'Export integrity verification failed' })

    const mimeMap = {
      csv: 'text/csv; charset=utf-8',
      json: 'application/json; charset=utf-8',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pdf: 'application/pdf',
    }
    res.setHeader('Content-Type', mimeMap[job.format] || 'application/octet-stream')
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, no-store')
    return res.send(buf)
  } catch (err) { return next(err) }
})

module.exports = router
