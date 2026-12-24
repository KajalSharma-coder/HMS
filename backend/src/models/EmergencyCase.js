const mongoose = require('mongoose')
const { Schema } = mongoose

const TRIAGE_PRIORITIES = ['not_yet_assessed', 'immediate', 'very_urgent', 'urgent', 'less_urgent', 'non_urgent']
const EMERGENCY_STATUSES = [
  'arrived',
  'awaiting_triage',
  'triaged',
  'awaiting_assessment',
  'under_treatment',
  'under_observation',
  'disposition_planned',
  'admitted',
  'transferred',
  'discharged',
  'closed',
]
const ARRIVAL_MODES = ['walk_in', 'ambulance', 'referral', 'police', 'other']
const EMERGENCY_CATEGORIES = [
  'trauma',
  'cardiac',
  'respiratory',
  'neurological',
  'pediatric',
  'obstetric',
  'toxicology',
  'burn',
  'surgical',
  'general_emergency',
  'other',
]

const vitalsEntrySchema = new Schema({
  recordedAt: { type: Date, default: Date.now },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  bpSystolic: { type: Number, min: 0, max: 400, default: null },
  bpDiastolic: { type: Number, min: 0, max: 300, default: null },
  pulse: { type: Number, min: 0, max: 300, default: null },
  temperatureC: { type: Number, min: 20, max: 45, default: null },
  respiratoryRate: { type: Number, min: 0, max: 120, default: null },
  spo2: { type: Number, min: 0, max: 100, default: null },
  weightKg: { type: Number, min: 0, max: 500, default: null },
  painScore: { type: Number, min: 0, max: 10, default: null },
  bloodGlucose: { type: Number, min: 0, max: 2000, default: null },
  notes: { type: String, trim: true, maxlength: 500, default: '' },
}, { _id: true })

const triageEntrySchema = new Schema({
  priority: { type: String, enum: TRIAGE_PRIORITIES, required: true },
  previousPriority: { type: String, enum: TRIAGE_PRIORITIES, default: 'not_yet_assessed' },
  isReassessment: { type: Boolean, default: false },
  presentingComplaint: { type: String, trim: true, maxlength: 1000, default: '' },
  observations: { type: String, trim: true, maxlength: 2000, default: '' },
  notes: { type: String, trim: true, maxlength: 2000, default: '' },
  changeReason: { type: String, trim: true, maxlength: 500, default: '' },
  vitals: { type: vitalsEntrySchema, default: null },
  assessedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  assessedByRole: { type: String, trim: true, maxlength: 40, default: '' },
  assessedAt: { type: Date, default: Date.now },
}, { _id: true })

const clinicalNoteSchema = new Schema({
  noteType: {
    type: String,
    enum: ['initial_assessment', 'examination', 'reassessment', 'nursing', 'handover', 'procedure', 'amendment'],
    default: 'examination',
  },
  content: { type: String, required: true, trim: true, maxlength: 4000 },
  amendedFrom: { type: Schema.Types.ObjectId, default: null },
  amendmentReason: { type: String, trim: true, maxlength: 500, default: '' },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recordedByRole: { type: String, trim: true, maxlength: 40, default: '' },
  recordedAt: { type: Date, default: Date.now },
}, { _id: true })

const mlcNoteSchema = new Schema({
  content: { type: String, required: true, trim: true, maxlength: 2000 },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recordedAt: { type: Date, default: Date.now },
}, { _id: true })

const emergencyCaseSchema = new Schema({
  caseNumber: { type: String, required: true, immutable: true },
  requestKey: { type: String, trim: true, maxlength: 64, default: '' },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  isUnidentifiedPatient: { type: Boolean, default: false },
  temporaryIdentityLabel: { type: String, trim: true, maxlength: 160, default: '' },
  identityReconciliations: [{
    previousPatient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    newPatient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    reconciledBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reconciledAt: { type: Date, default: Date.now },
  }],
  arrivedAt: { type: Date, required: true, default: Date.now },
  arrivalMode: { type: String, enum: ARRIVAL_MODES, default: 'walk_in' },
  presentingComplaint: { type: String, required: true, trim: true, maxlength: 1000 },
  emergencyCategory: { type: String, enum: EMERGENCY_CATEGORIES, default: 'general_emergency' },
  incidentLocation: { type: String, trim: true, maxlength: 300, default: '' },
  referringFacility: { type: String, trim: true, maxlength: 200, default: '' },
  accompanyingPerson: { type: String, trim: true, maxlength: 160, default: '' },
  accompanyingContact: { type: String, trim: true, maxlength: 24, default: '' },
  emergencyContactName: { type: String, trim: true, maxlength: 120, default: '' },
  emergencyContactMobile: { type: String, trim: true, maxlength: 24, default: '' },
  status: { type: String, enum: EMERGENCY_STATUSES, default: 'awaiting_triage', index: true },
  statusHistory: [{
    fromStatus: { type: String, default: '' },
    toStatus: { type: String, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorRole: { type: String, trim: true, maxlength: 40, default: '' },
    at: { type: Date, default: Date.now },
  }],
  triagePriority: { type: String, enum: TRIAGE_PRIORITIES, default: 'not_yet_assessed', index: true },
  firstTriagedAt: { type: Date, default: null },
  lastTriagedAt: { type: Date, default: null },
  triageHistory: { type: [triageEntrySchema], default: [] },
  vitals: { type: [vitalsEntrySchema], default: [] },
  clinicalNotes: { type: [clinicalNoteSchema], default: [] },
  allergyStatus: { type: String, enum: ['unknown', 'none_known', 'confirmed'], default: 'unknown' },
  allergies: { type: [String], default: [] },
  chronicConditions: { type: [String], default: [] },
  medicalHistory: { type: String, trim: true, maxlength: 4000, default: '' },
  diagnosis: { type: String, trim: true, maxlength: 2000, default: '' },
  treatmentPlan: { type: String, trim: true, maxlength: 2000, default: '' },
  isClinicalFinalized: { type: Boolean, default: false },
  assignedDoctor: { type: Schema.Types.ObjectId, ref: 'Doctor', default: null, index: true },
  assignedNurses: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  careTeamHistory: [{
    action: { type: String, trim: true, maxlength: 60 },
    doctor: { type: Schema.Types.ObjectId, ref: 'Doctor', default: null },
    nurses: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  room: { type: Schema.Types.ObjectId, ref: 'Room', default: null },
  bed: { type: Schema.Types.ObjectId, ref: 'Bed', default: null },
  bedHistory: [{
    room: { type: Schema.Types.ObjectId, ref: 'Room' },
    bed: { type: Schema.Types.ObjectId, ref: 'Bed' },
    allocatedAt: Date,
    releasedAt: Date,
    actor: { type: Schema.Types.ObjectId, ref: 'User' },
  }],
  linkedTestBookings: [{ type: Schema.Types.ObjectId, ref: 'TestBooking' }],
  linkedPrescriptions: [{ type: Schema.Types.ObjectId, ref: 'Prescription' }],
  linkedAdmission: { type: Schema.Types.ObjectId, ref: 'Admission', default: null },
  radiologyIntegrationStub: {
    requested: { type: Boolean, default: false },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    status: { type: String, default: 'unavailable_pending_phase_41f2' },
  },
  isMlc: { type: Boolean, default: false, index: true },
  mlc: {
    mlcReference: { type: String, trim: true, maxlength: 80, default: '' },
    incidentCategory: { type: String, trim: true, maxlength: 100, default: '' },
    incidentAt: { type: Date, default: null },
    circumstances: { type: String, trim: true, maxlength: 2000, default: '' },
    policeNotified: { type: Boolean, default: false },
    policeNotificationRef: { type: String, trim: true, maxlength: 120, default: '' },
    notes: { type: [mlcNoteSchema], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedAt: { type: Date, default: null },
  },
  disposition: {
    type: { type: String, enum: ['', 'admitted', 'transferred', 'discharged', 'referred', 'ama', 'closed'], default: '' },
    receivingFacility: { type: String, trim: true, maxlength: 200, default: '' },
    transportDetails: { type: String, trim: true, maxlength: 300, default: '' },
    referralSummary: { type: String, trim: true, maxlength: 2000, default: '' },
    dischargeSummary: { type: String, trim: true, maxlength: 4000, default: '' },
    followUpInstructions: { type: String, trim: true, maxlength: 2000, default: '' },
    clinicianApprovedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    clinicianApprovedAt: { type: Date, default: null },
    patientAcknowledged: { type: Boolean, default: false },
  },
  closedAt: { type: Date, default: null },
  arrivalSource: { type: String, enum: ['', 'self_walk_in', 'doctor_referral', 'hospital_referral', 'ambulance', 'other'], default: '' },
  arrivalSourceDetails: { type: String, trim: true, maxlength: 300, default: '' },
  billingCategory: { type: String, enum: ['self_pay', 'health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored', 'other'], default: 'self_pay' },
  billingInsurance: {
    providerName: { type: String, trim: true, maxlength: 140, default: '' },
    policyNumber: { type: String, trim: true, maxlength: 80, default: '' },
    membershipId: { type: String, trim: true, maxlength: 80, default: '' },
    authorizationRef: { type: String, trim: true, maxlength: 80, default: '' },
    claimStatus: { type: String, enum: ['not_submitted', 'pre_auth_pending', 'approved', 'partially_approved', 'rejected', 'settled'], default: 'not_submitted' },
    approvedCoveragePaise: { type: Number, min: 0, default: 0 },
  },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })

emergencyCaseSchema.index({ hospital: 1, caseNumber: 1 }, { unique: true })
emergencyCaseSchema.index({ hospital: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } } })
emergencyCaseSchema.index({ hospital: 1, status: 1, arrivedAt: -1 })
emergencyCaseSchema.index({ hospital: 1, triagePriority: 1, status: 1 })
emergencyCaseSchema.index({ hospital: 1, patient: 1, arrivedAt: -1 })

const EmergencyCase = mongoose.models.EmergencyCase || mongoose.model('EmergencyCase', emergencyCaseSchema)
EmergencyCase.TRIAGE_PRIORITIES = TRIAGE_PRIORITIES
EmergencyCase.EMERGENCY_STATUSES = EMERGENCY_STATUSES
EmergencyCase.ARRIVAL_MODES = ARRIVAL_MODES
EmergencyCase.EMERGENCY_CATEGORIES = EMERGENCY_CATEGORIES

module.exports = EmergencyCase

