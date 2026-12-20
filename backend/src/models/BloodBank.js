const mongoose = require('mongoose')
const { Schema } = mongoose

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown']
const COMPONENT_TYPES = ['whole_blood', 'packed_rbc', 'plasma_ffp', 'platelets', 'cryoprecipitate', 'other']
const UNIT_STATUSES = [
  'quarantined',
  'available',
  'reserved',
  'issued',
  'returned',
  'transfused',
  'expired',
  'recalled',
  'rejected',
  'discarded',
]
const REQUEST_SOURCES = ['emergency', 'ot', 'ipd', 'other']
const URGENCIES = ['routine', 'urgent', 'emergency']

const bloodBankConfigSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, unique: true, index: true },
  facilities: [{ name: String, code: String, type: { type: String, default: 'blood_bank' } }],
  storageLocations: [{ code: String, name: String, equipmentType: String, targetRangeLabel: String, status: { type: String, default: 'active' } }],
  componentCatalog: [{
    componentType: { type: String, enum: COMPONENT_TYPES, required: true },
    label: { type: String, required: true },
    defaultShelfLifeDays: { type: Number, default: 35, min: 1 },
    approvedServiceChargePaise: { type: Number, default: 0, min: 0 },
  }],
  mandatoryScreeningTests: { type: [String], default: ['blood_grouping', 'hiv', 'hbv', 'hcv', 'syphilis', 'malaria'] },
  reservationHoldHours: { type: Number, default: 24, min: 1, max: 168 },
  // Disabled by default until hospital clinical & legal acceptance is explicitly recorded
  clinicalActivationEnabled: { type: Boolean, default: false },
  emergencyReleaseEnabled: { type: Boolean, default: false },
  emergencyReleaseSopRef: { type: String, trim: true, maxlength: 120, default: '' },
  clinicalAcceptanceAt: { type: Date, default: null },
  clinicalAcceptanceBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })

const bloodDonorSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  donorNumber: { type: String, required: true, immutable: true },
  fullName: { type: String, required: true, trim: true, maxlength: 140 },
  age: { type: Number, min: 18, max: 100, default: null },
  gender: { type: String, enum: ['male', 'female', 'other', ''], default: '' },
  mobile: { type: String, required: true, trim: true, maxlength: 24 },
  email: { type: String, trim: true, lowercase: true, default: '' },
  bloodGroup: { type: String, enum: BLOOD_GROUPS, default: 'unknown' },
  consentRecorded: { type: Boolean, default: false },
  questionnaireNotes: { type: String, trim: true, maxlength: 2000, default: '' },
  eligibilityStatus: { type: String, enum: ['pending', 'eligible', 'temporary_deferral', 'permanent_deferral'], default: 'pending', index: true },
  deferralReason: { type: String, trim: true, maxlength: 500, default: '' },
  reassessAfter: { type: Date, default: null },
  eligibilityHistory: [{
    decision: { type: String, enum: ['eligible', 'temporary_deferral', 'permanent_deferral'], required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    observations: { type: String, trim: true, maxlength: 1000, default: '' },
    reassessAfter: { type: Date, default: null },
    assessedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
bloodDonorSchema.index({ hospital: 1, donorNumber: 1 }, { unique: true })
bloodDonorSchema.index({ hospital: 1, mobile: 1 }, { unique: true })

const bloodDonationSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  donationNumber: { type: String, required: true, immutable: true },
  donor: { type: Schema.Types.ObjectId, ref: 'BloodDonor', required: true, index: true },
  facilityName: { type: String, trim: true, maxlength: 120, default: 'Main Blood Bank' },
  collectedAt: { type: Date, default: Date.now },
  volumeMl: { type: Number, required: true, min: 50, max: 600 },
  containerId: { type: String, required: true, trim: true, uppercase: true, maxlength: 60 },
  sampleRef: { type: String, trim: true, maxlength: 80, default: '' },
  bloodGroupRecorded: { type: String, enum: BLOOD_GROUPS, default: 'unknown' },
  consentReference: { type: String, trim: true, maxlength: 120, default: '' },
  incidents: { type: String, trim: true, maxlength: 1000, default: '' },
  status: { type: String, enum: ['collected', 'screening_pending', 'screened_pass', 'screened_fail', 'separated', 'recalled'], default: 'screening_pending', index: true },
  screeningResults: [{
    testName: { type: String, required: true, trim: true },
    sampleRef: { type: String, trim: true, default: '' },
    result: { type: String, enum: ['pending', 'negative', 'positive', 'inconclusive', 'repeat_required'], default: 'pending' },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    verifiedAt: { type: Date, default: null },
  }],
  componentsSeparated: { type: Boolean, default: false },
  collectedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
bloodDonationSchema.index({ hospital: 1, donationNumber: 1 }, { unique: true })
bloodDonationSchema.index({ hospital: 1, containerId: 1 }, { unique: true })

const bloodUnitSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  unitNumber: { type: String, required: true, immutable: true },
  donation: { type: Schema.Types.ObjectId, ref: 'BloodDonation', required: true, index: true },
  componentType: { type: String, enum: COMPONENT_TYPES, required: true, index: true },
  bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true, index: true },
  volumeMl: { type: Number, required: true, min: 10, max: 600 },
  preparedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true, index: true },
  storageLocation: { type: String, trim: true, maxlength: 120, default: 'Quarantine Cold Storage' },
  screeningStatus: { type: String, enum: ['pending', 'passed', 'failed'], default: 'pending' },
  releaseStatus: { type: String, enum: ['quarantined', 'released', 'rejected'], default: 'quarantined' },
  releasedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  releasedAt: { type: Date, default: null },
  status: { type: String, enum: UNIT_STATUSES, default: 'quarantined', index: true },
  reservation: {
    request: { type: Schema.Types.ObjectId, ref: 'BloodBankRequest', default: null },
    patient: { type: Schema.Types.ObjectId, ref: 'Patient', default: null },
    reservedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reservedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
  },
  issuedTo: {
    request: { type: Schema.Types.ObjectId, ref: 'BloodBankRequest', default: null },
    patient: { type: Schema.Types.ObjectId, ref: 'Patient', default: null },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    receivedBy: { type: String, trim: true, maxlength: 140, default: '' },
    issuedAt: { type: Date, default: null },
    emergencyRelease: { type: Boolean, default: false },
    emergencyReason: { type: String, trim: true, maxlength: 500, default: '' },
    outstandingChecks: { type: String, trim: true, maxlength: 500, default: '' },
    clinicianAcknowledgement: { type: Boolean, default: false },
    reconciliationPending: { type: Boolean, default: false },
    reconciledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reconciledAt: { type: Date, default: null },
    reconciliationNotes: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  temperatureExcursions: [{
    recordedCondition: { type: String, required: true, maxlength: 200 },
    notes: { type: String, maxlength: 500, default: '' },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  disposal: {
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    disposedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    disposedAt: { type: Date, default: null },
  },
  history: [{
    fromStatus: { type: String, default: '' },
    toStatus: { type: String, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
}, { timestamps: true })
bloodUnitSchema.index({ hospital: 1, unitNumber: 1 }, { unique: true })
bloodUnitSchema.index({ hospital: 1, donation: 1, componentType: 1 }, { unique: true })
bloodUnitSchema.index({ hospital: 1, status: 1, bloodGroup: 1, componentType: 1, expiresAt: 1 })

const compatibilitySchema = new Schema({
  unit: { type: Schema.Types.ObjectId, ref: 'BloodUnit', required: true },
  patientBloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
  patientSampleRef: { type: String, required: true, trim: true, maxlength: 80 },
  crossmatchResult: { type: String, enum: ['compatible', 'incompatible', 'pending', 'inconclusive'], required: true },
  verified: { type: Boolean, default: false },
  notes: { type: String, trim: true, maxlength: 1000, default: '' },
  testedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  testedAt: { type: Date, default: Date.now },
  verifiedAt: { type: Date, default: null },
}, { _id: true })

const bloodBankRequestSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  requestNumber: { type: String, required: true, immutable: true },
  requestKey: { type: String, trim: true, maxlength: 64, default: '' },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  sourceType: { type: String, enum: REQUEST_SOURCES, default: 'ipd' },
  emergencyCase: { type: Schema.Types.ObjectId, ref: 'EmergencyCase', default: null },
  surgeryCase: { type: Schema.Types.ObjectId, ref: 'SurgeryCase', default: null },
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', default: null },
  componentType: { type: String, enum: COMPONENT_TYPES, required: true },
  quantity: { type: Number, required: true, min: 1, max: 20 },
  urgency: { type: String, enum: URGENCIES, default: 'routine', index: true },
  clinicalIndication: { type: String, required: true, trim: true, maxlength: 1000 },
  sampleRef: { type: String, trim: true, maxlength: 80, default: '' },
  requiredAt: { type: Date, default: null },
  specialRequirements: { type: String, trim: true, maxlength: 500, default: '' },
  compatibilityRecords: { type: [compatibilitySchema], default: [] },
  chargePaise: { type: Number, default: 0, min: 0 },
  paymentStatus: { type: String, enum: ['pending', 'partially_paid', 'paid', 'refunded'], default: 'pending', index: true },
  amountPaidPaise: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ['requested', 'reserved', 'partially_issued', 'issued', 'completed', 'cancelled'], default: 'requested', index: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
bloodBankRequestSchema.index({ hospital: 1, requestNumber: 1 }, { unique: true })
bloodBankRequestSchema.index({ hospital: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } } })
bloodBankRequestSchema.index({ hospital: 1, status: 1, urgency: 1, createdAt: -1 })

const bloodTransfusionSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  unit: { type: Schema.Types.ObjectId, ref: 'BloodUnit', required: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  request: { type: Schema.Types.ObjectId, ref: 'BloodBankRequest', required: true },
  startedAt: { type: Date, default: Date.now },
  completedAt: { type: Date, default: null },
  preAdministrationVerified: { type: Boolean, default: false },
  observations: [{ vitals: String, note: String, actor: { type: Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now } }],
  interrupted: { type: Boolean, default: false },
  interruptionReason: { type: String, trim: true, maxlength: 500, default: '' },
  adverseReaction: {
    suspected: { type: Boolean, default: false },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    actionsTaken: { type: String, trim: true, maxlength: 2000, default: '' },
    investigationStatus: { type: String, enum: ['none', 'open', 'closed'], default: 'none' },
    reportedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reportedAt: { type: Date, default: null },
  },
  disposition: { type: String, enum: ['in_progress', 'completed', 'stopped_reaction', 'stopped_other'], default: 'in_progress' },
  documentedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
// Guarantees a single blood unit can NEVER be documented as transfused to multiple patients
bloodTransfusionSchema.index({ hospital: 1, unit: 1 }, { unique: true })

const bloodRecallSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  recallNumber: { type: String, required: true, immutable: true },
  scope: { type: String, enum: ['unit', 'donation'], required: true },
  targetUnit: { type: Schema.Types.ObjectId, ref: 'BloodUnit', default: null },
  targetDonation: { type: Schema.Types.ObjectId, ref: 'BloodDonation', default: null },
  affectedUnits: [{ type: Schema.Types.ObjectId, ref: 'BloodUnit' }],
  previouslyIssuedUnits: [{ unit: { type: Schema.Types.ObjectId, ref: 'BloodUnit' }, patient: { type: Schema.Types.ObjectId, ref: 'Patient' } }],
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  status: { type: String, enum: ['open', 'resolved'], default: 'open' },
  initiatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  resolvedAt: { type: Date, default: null },
}, { timestamps: true })
bloodRecallSchema.index({ hospital: 1, recallNumber: 1 }, { unique: true })

const BloodBankConfig = mongoose.models.BloodBankConfig || mongoose.model('BloodBankConfig', bloodBankConfigSchema)
const BloodDonor = mongoose.models.BloodDonor || mongoose.model('BloodDonor', bloodDonorSchema)
const BloodDonation = mongoose.models.BloodDonation || mongoose.model('BloodDonation', bloodDonationSchema)
const BloodUnit = mongoose.models.BloodUnit || mongoose.model('BloodUnit', bloodUnitSchema)
const BloodBankRequest = mongoose.models.BloodBankRequest || mongoose.model('BloodBankRequest', bloodBankRequestSchema)
const BloodTransfusion = mongoose.models.BloodTransfusion || mongoose.model('BloodTransfusion', bloodTransfusionSchema)
const BloodRecall = mongoose.models.BloodRecall || mongoose.model('BloodRecall', bloodRecallSchema)

module.exports = {
  BloodBankConfig,
  BloodDonor,
  BloodDonation,
  BloodUnit,
  BloodBankRequest,
  BloodTransfusion,
  BloodRecall,
  BLOOD_GROUPS,
  COMPONENT_TYPES,
  UNIT_STATUSES,
  REQUEST_SOURCES,
  URGENCIES,
}

