const mongoose = require('mongoose')
const { Schema } = mongoose

const MODALITIES = ['xray', 'ct', 'mri', 'ultrasound', 'doppler', 'mammography', 'fluoroscopy', 'other']
const EQUIPMENT_STATUSES = ['available', 'reserved', 'in_use', 'under_maintenance', 'out_of_service']
const REQUEST_STATUSES = [
  'requested',
  'scheduled',
  'checked_in',
  'preparation_pending',
  'ready_for_imaging',
  'in_progress',
  'images_acquired',
  'reporting_pending',
  'draft_report',
  'verified',
  'released',
  'cancelled',
]
const SOURCE_TYPES = ['opd', 'emergency', 'ipd', 'standalone']
const PRIORITIES = ['routine', 'urgent', 'stat']

const radiologyServiceSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 140 },
  modality: { type: String, enum: MODALITIES, required: true },
  bodyRegion: { type: String, trim: true, maxlength: 100, default: '' },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  chargePaise: { type: Number, required: true, min: 0 },
  estimatedMinutes: { type: Number, default: 20, min: 5, max: 480 },
  preparationInstructions: { type: String, trim: true, maxlength: 2000, default: '' },
  contrastRequired: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
radiologyServiceSchema.index({ hospital: 1, code: 1 }, { unique: true })
radiologyServiceSchema.index({ hospital: 1, modality: 1, isActive: 1 })

const radiologyEquipmentSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  equipmentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 140 },
  modality: { type: String, enum: MODALITIES, required: true },
  manufacturer: { type: String, trim: true, maxlength: 100, default: '' },
  model: { type: String, trim: true, maxlength: 100, default: '' },
  roomLocation: { type: String, trim: true, maxlength: 120, default: '' },
  status: { type: String, enum: EQUIPMENT_STATUSES, default: 'available', index: true },
  maintenanceNotes: { type: String, trim: true, maxlength: 1000, default: '' },
  downtimeStart: { type: Date, default: null },
  downtimeEnd: { type: Date, default: null },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
radiologyEquipmentSchema.index({ hospital: 1, equipmentId: 1 }, { unique: true })
radiologyEquipmentSchema.index({ hospital: 1, modality: 1, status: 1 })

const reportVersionSchema = new Schema({
  version: { type: Number, required: true },
  status: { type: String, enum: ['draft', 'verified', 'released'], required: true },
  findings: { type: String, trim: true, maxlength: 8000, default: '' },
  impression: { type: String, trim: true, maxlength: 4000, default: '' },
  comparison: { type: String, trim: true, maxlength: 2000, default: '' },
  recommendations: { type: String, trim: true, maxlength: 2000, default: '' },
  amendmentReason: { type: String, trim: true, maxlength: 500, default: '' },
  authoredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  authoredAt: { type: Date, default: Date.now },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  verifiedAt: { type: Date, default: null },
  releasedAt: { type: Date, default: null },
}, { _id: true })

const radiologyRequestSchema = new Schema({
  requestNumber: { type: String, required: true, immutable: true },
  requestKey: { type: String, trim: true, maxlength: 64, default: '' },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  service: { type: Schema.Types.ObjectId, ref: 'RadiologyService', required: true },
  modality: { type: String, enum: MODALITIES, required: true },
  examinationName: { type: String, required: true, trim: true },
  bodyRegion: { type: String, trim: true, maxlength: 100, default: '' },
  laterality: { type: String, enum: ['', 'left', 'right', 'bilateral', 'na'], default: '' },
  chargePaise: { type: Number, required: true, min: 0 },
  paymentStatus: { type: String, enum: ['pending', 'partially_paid', 'paid', 'refunded'], default: 'pending', index: true },
  amountPaidPaise: { type: Number, default: 0, min: 0 },
  consumablesUsed: [{
    item: { type: Schema.Types.ObjectId, ref: 'InventoryItem', required: true },
    itemName: { type: String, default: '' },
    warehouse: { type: Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    quantity: { type: Number, required: true, min: 1 },
    idempotencyKey: { type: String, required: true },
    stockMovement: { type: Schema.Types.ObjectId, ref: 'StockMovement', default: null },
    deductedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deductedAt: { type: Date, default: Date.now },
  }],
  clinicalIndication: { type: String, required: true, trim: true, maxlength: 2000 },
  relevantHistory: { type: String, trim: true, maxlength: 2000, default: '' },
  specialInstructions: { type: String, trim: true, maxlength: 1000, default: '' },
  priority: { type: String, enum: PRIORITIES, default: 'routine', index: true },
  sourceType: { type: String, enum: SOURCE_TYPES, default: 'opd' },
  emergencyCase: { type: Schema.Types.ObjectId, ref: 'EmergencyCase', default: null },
  appointment: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null },
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', default: null },
  referringDoctor: { type: Schema.Types.ObjectId, ref: 'Doctor', default: null },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  requestedAt: { type: Date, default: Date.now },
  status: { type: String, enum: REQUEST_STATUSES, default: 'requested', index: true },
  statusHistory: [{
    fromStatus: { type: String, default: '' },
    toStatus: { type: String, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  equipment: { type: Schema.Types.ObjectId, ref: 'RadiologyEquipment', default: null },
  technician: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  scheduledStart: { type: Date, default: null },
  scheduledEnd: { type: Date, default: null },
  safetyChecklist: {
    allergyChecked: { type: Boolean, default: false },
    contrastConsiderations: { type: String, trim: true, maxlength: 500, default: '' },
    implantsOrDevices: { type: String, trim: true, maxlength: 500, default: '' },
    mriSafetyCleared: { type: Boolean, default: false },
    pregnancyScreened: { type: Boolean, default: false },
    consentRecorded: { type: Boolean, default: false },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    completedAt: { type: Date, default: null },
    clinicalClearanceBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    clinicalClearanceAt: { type: Date, default: null },
  },
  acquisitionNotes: { type: String, trim: true, maxlength: 2000, default: '' },
  acquiredAt: { type: Date, default: null },
  reportVersions: { type: [reportVersionSchema], default: [] },
  currentReportStatus: { type: String, enum: ['none', 'draft', 'verified', 'released'], default: 'none' },
  verifiedAt: { type: Date, default: null },
  releasedAt: { type: Date, default: null },
  isCritical: { type: Boolean, default: false },
  criticalNote: { type: String, trim: true, maxlength: 1000, default: '' },
  criticalMarkedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  criticalMarkedAt: { type: Date, default: null },
  criticalAcknowledgements: [{
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    at: { type: Date, default: Date.now },
  }],
  imageAssets: [{ type: Schema.Types.ObjectId, ref: 'RadiologyImageAsset' }],
}, { timestamps: true })

radiologyRequestSchema.index({ hospital: 1, requestNumber: 1 }, { unique: true })
radiologyRequestSchema.index({ hospital: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } } })
radiologyRequestSchema.index({ hospital: 1, equipment: 1, scheduledStart: 1, scheduledEnd: 1 })
radiologyRequestSchema.index({ hospital: 1, status: 1, priority: 1, requestedAt: -1 })
radiologyRequestSchema.index({ hospital: 1, patient: 1, requestedAt: -1 })

// Metadata-only document (no large imaging binaries stored inside MongoDB docs)
const radiologyImageAssetSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  request: { type: Schema.Types.ObjectId, ref: 'RadiologyRequest', required: true, index: true },
  storageKey: { type: String, required: true, unique: true },
  originalName: { type: String, required: true, maxlength: 180 },
  mimeType: { type: String, enum: ['application/dicom', 'image/jpeg', 'image/png', 'application/pdf'], required: true },
  sizeBytes: { type: Number, required: true, min: 1 },
  sha256: { type: String, required: true },
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  uploadedAt: { type: Date, default: Date.now },
  dicomMeta: {
    modality: { type: String, default: '' },
    studyInstanceUidHash: { type: String, default: '' },
  },
  storageProvider: { type: String, enum: ['local', 's3'], default: 'local' },
  storageBucket: { type: String, default: '' },
  retentionUntil: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  deleteReason: { type: String, trim: true, maxlength: 300, default: '' },
}, { timestamps: true })

const RadiologyService = mongoose.models.RadiologyService || mongoose.model('RadiologyService', radiologyServiceSchema)
const RadiologyEquipment = mongoose.models.RadiologyEquipment || mongoose.model('RadiologyEquipment', radiologyEquipmentSchema)
const RadiologyRequest = mongoose.models.RadiologyRequest || mongoose.model('RadiologyRequest', radiologyRequestSchema)
const RadiologyImageAsset = mongoose.models.RadiologyImageAsset || mongoose.model('RadiologyImageAsset', radiologyImageAssetSchema)

module.exports = {
  RadiologyService,
  RadiologyEquipment,
  RadiologyRequest,
  RadiologyImageAsset,
  MODALITIES,
  EQUIPMENT_STATUSES,
  REQUEST_STATUSES,
  SOURCE_TYPES,
  PRIORITIES,
}

