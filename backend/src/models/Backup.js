const mongoose = require('mongoose')
const { Schema } = mongoose

const BACKUP_ENVIRONMENTS = ['synthetic_test', 'local_dev', 'staging', 'production']
const BACKUP_STATUSES = [
  'requested',
  'running',
  'archive_created',
  'uploaded',
  'integrity_verified',
  'restore_verified',
  'failed',
  'expired',
  'deleted',
]
const EXPORT_DATASETS = [
  'patients',
  'appointments',
  'admissions',
  'emergency_cases',
  'lab_bookings',
  'radiology_requests',
  'surgery_cases',
  'blood_bank_requests',
  'insurance_claims',
  'payments',
  'invoices',
  'ledger_entries',
  'hospital_config',
]
const EXPORT_FORMATS = ['json', 'csv', 'xlsx', 'pdf']

const backupJobSchema = new Schema({
  backupId: { type: String, required: true, unique: true, immutable: true },
  idempotencyKey: { type: String, trim: true, maxlength: 80, default: '' },
  backupType: { type: String, enum: ['manual', 'scheduled', 'pre_migration', 'synthetic_drill'], default: 'manual' },
  environment: { type: String, enum: BACKUP_ENVIRONMENTS, required: true, index: true },
  databaseName: { type: String, required: true, trim: true },
  scope: { type: String, enum: ['full_platform'], default: 'full_platform' },
  status: { type: String, enum: BACKUP_STATUSES, default: 'requested', index: true },
  consistencyMethod: { type: String, enum: ['controlled_quiesced', 'logical_mongodump', 'snapshot'], default: 'logical_mongodump' },
  compressionFormat: { type: String, default: 'gzip' },
  encrypted: { type: Boolean, default: false },
  encryptionVersion: { type: String, default: '' },
  encryptionKeyId: { type: String, default: '' },
  sizeBytes: { type: Number, default: 0, min: 0 },
  sha256: { type: String, default: '' },
  storageProvider: { type: String, enum: ['local_operator', 's3_private', 'r2_private', 'none'], default: 'none' },
  storageBucket: { type: String, default: '' },
  storageRef: { type: String, default: '' },
  collectionManifest: [{ name: String, documentCount: Number, indexCount: Number }],
  assetManifest: [{
    kind: String,
    count: Number,
    missingCount: Number,
    note: String,
    fileId: String,
    hospital: String,
    module: String,
    storageKey: String,
    sha256: String,
    sizeBytes: Number,
    status: String,
  }],
  assetBackupCoverage: { type: String, enum: ['none', 'metadata_manifest_only', 'partial_object_archive', 'full_object_archive'], default: 'metadata_manifest_only' },
  storedFileManifestCount: { type: Number, default: 0, min: 0 },
  assetArchiveRef: { type: String, default: '' },
  assetArchiveSha256: { type: String, default: '' },
  assetArchiveSizeBytes: { type: Number, default: 0, min: 0 },
  assetEncryptionKeyId: { type: String, default: '' },
  verificationStatus: { type: String, enum: ['pending', 'verified', 'failed'], default: 'pending' },
  verifiedAt: { type: Date, default: null },
  restoreVerificationStatus: { type: String, enum: ['pending', 'verified', 'failed'], default: 'pending' },
  lastRestoreVerifiedAt: { type: Date, default: null },
  protected: { type: Boolean, default: false },
  legalHold: { type: Boolean, default: false },
  expiresAt: { type: Date, default: null, index: true },
  lockOwner: { type: String, default: '' },
  lockUntil: { type: Date, default: null },
  scheduleKey: { type: String, default: '' },
  triggeredBy: { type: String, enum: ['manual_admin', 'scheduler_cron', 'external_webhook', 'system_retry'], default: 'manual_admin' },
  attemptCount: { type: Number, default: 1, min: 1 },
  maxRetries: { type: Number, default: 2, min: 0, max: 5 },
  nextRetryAt: { type: Date, default: null },
  durationMs: { type: Number, default: 0, min: 0 },
  reason: { type: String, trim: true, maxlength: 500, default: '' },
  failureReason: { type: String, trim: true, maxlength: 1000, default: '' },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
}, { timestamps: true })
backupJobSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } })
backupJobSchema.index({ environment: 1, status: 1, createdAt: -1 })

const backupScheduleSchema = new Schema({
  scheduleKey: { type: String, required: true, unique: true, trim: true },
  environment: { type: String, enum: BACKUP_ENVIRONMENTS, required: true },
  frequency: { type: String, enum: ['daily', 'weekly', 'monthly', 'custom'], default: 'daily' },
  cronExpression: { type: String, default: '0 2 * * *' },
  timezone: { type: String, default: 'Asia/Kolkata' },
  enabled: { type: Boolean, default: false }, // Disabled until persistent storage & worker verified
  maxRetries: { type: Number, default: 2, min: 0, max: 5 },
  retentionDays: { type: Number, default: 30, min: 1, max: 3650 },
  lastAttemptAt: { type: Date, default: null },
  lastSuccessAt: { type: Date, default: null },
  lastFailureAt: { type: Date, default: null },
  consecutiveFailures: { type: Number, default: 0, min: 0 },
  nextRunAt: { type: Date, default: null },
  rpoTargetMinutes: { type: Number, default: 1440, min: 15, max: 43200 },
  rtoTargetMinutes: { type: Number, default: 60, min: 5, max: 1440 },
  lockOwner: { type: String, default: '' },
  lockUntil: { type: Date, default: null },
  lastAlertAt: { type: Date, default: null },
  lastAlertType: { type: String, default: '' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })

const restoreVerificationSchema = new Schema({
  verificationId: { type: String, required: true, unique: true, immutable: true },
  backupJob: { type: Schema.Types.ObjectId, ref: 'BackupJob', required: true, index: true },
  targetDatabase: { type: String, required: true },
  status: { type: String, enum: ['running', 'verified', 'failed'], default: 'running' },
  sourceDocCount: { type: Number, default: 0 },
  restoredDocCount: { type: Number, default: 0 },
  collectionCountsMatch: { type: Boolean, default: false },
  indexesMatch: { type: Boolean, default: false },
  sourceAssetCount: { type: Number, default: 0 },
  restoredAssetCount: { type: Number, default: 0 },
  assetsMatch: { type: Boolean, default: true },
  durationMs: { type: Number, default: 0 },
  notes: { type: String, trim: true, maxlength: 1000, default: '' },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })

const restoreRequestSchema = new Schema({
  requestId: { type: String, required: true, unique: true, immutable: true },
  backupJob: { type: Schema.Types.ObjectId, ref: 'BackupJob', required: true },
  targetEnvironment: { type: String, enum: BACKUP_ENVIRONMENTS, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  maintenanceWindow: { type: String, trim: true, maxlength: 200, default: '' },
  status: { type: String, enum: ['pending_approval', 'approved', 'rejected', 'completed'], default: 'pending_approval' },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  decisionNotes: { type: String, trim: true, maxlength: 500, default: '' },
}, { timestamps: true })

const exportJobSchema = new Schema({
  exportId: { type: String, required: true, unique: true, immutable: true },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', default: null },
  dataset: { type: String, enum: EXPORT_DATASETS, required: true },
  format: { type: String, enum: EXPORT_FORMATS, default: 'json' },
  filters: { type: Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ['queued', 'running', 'completed', 'failed', 'cancelled', 'expired'], default: 'queued', index: true },
  recordCount: { type: Number, default: 0 },
  sizeBytes: { type: Number, default: 0 },
  sha256: { type: String, default: '' },
  downloadToken: { type: String, required: true, unique: true },
  storageRef: { type: String, default: '' },
  truncated: { type: Boolean, default: false },
  expiresAt: { type: Date, required: true, index: true },
  failureReason: { type: String, trim: true, maxlength: 500, default: '' },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
exportJobSchema.index({ hospital: 1, createdAt: -1 })

const BackupJob = mongoose.models.BackupJob || mongoose.model('BackupJob', backupJobSchema)
const BackupSchedule = mongoose.models.BackupSchedule || mongoose.model('BackupSchedule', backupScheduleSchema)
const RestoreVerification = mongoose.models.RestoreVerification || mongoose.model('RestoreVerification', restoreVerificationSchema)
const RestoreRequest = mongoose.models.RestoreRequest || mongoose.model('RestoreRequest', restoreRequestSchema)
const ExportJob = mongoose.models.ExportJob || mongoose.model('ExportJob', exportJobSchema)

module.exports = {
  BackupJob,
  BackupSchedule,
  RestoreVerification,
  RestoreRequest,
  ExportJob,
  BACKUP_ENVIRONMENTS,
  BACKUP_STATUSES,
  EXPORT_DATASETS,
  EXPORT_FORMATS,
}

