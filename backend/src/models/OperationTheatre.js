const mongoose = require('mongoose')
const { Schema } = mongoose

const THEATRE_STATUSES = ['available', 'reserved', 'occupied', 'cleaning', 'maintenance', 'out_of_service']
const SOURCE_TYPES = ['opd', 'ipd', 'emergency', 'external_referral']
const URGENCY_LEVELS = ['elective', 'urgent', 'emergency']
const CASE_STATUSES = [
  'requested',
  'scheduled',
  'pre_op_pending',
  'preparation_in_progress',
  'ready_for_surgery',
  'patient_in_theatre',
  'surgery_in_progress',
  'surgery_completed',
  'recovery',
  'transferred_to_ward_icu',
  'discharged_closed',
  'postponed',
  'cancelled',
]
const TEAM_ROLES = ['primary_surgeon', 'assistant_surgeon', 'anaesthetist', 'scrub_nurse', 'circulating_nurse', 'ot_technician', 'other']
const CONSENT_TYPES = ['surgical', 'anaesthesia', 'blood_transfusion', 'procedure_specific', 'emergency_exception']

const operationTheatreSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  theatreCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 30 },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  location: { type: String, trim: true, maxlength: 120, default: '' },
  supportedCategories: { type: [String], default: [] },
  equipmentList: [{ name: { type: String, trim: true, maxlength: 100 }, code: { type: String, trim: true, maxlength: 40 }, exclusive: { type: Boolean, default: false } }],
  operatingHours: {
    start: { type: String, default: '08:00' },
    end: { type: String, default: '20:00' },
    is24x7: { type: Boolean, default: false },
  },
  status: { type: String, enum: THEATRE_STATUSES, default: 'available', index: true },
  cleaningStatus: { type: String, enum: ['clean', 'in_progress', 'pending'], default: 'clean' },
  maintenanceNotes: { type: String, trim: true, maxlength: 1000, default: '' },
  downtimeStart: { type: Date, default: null },
  downtimeEnd: { type: Date, default: null },
  lastScheduledAt: { type: Date, default: null },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
operationTheatreSchema.index({ hospital: 1, theatreCode: 1 }, { unique: true })
operationTheatreSchema.index({ hospital: 1, status: 1, isActive: 1 })

const surgicalProcedureSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  specialty: { type: String, trim: true, maxlength: 80, default: '' },
  category: { type: String, trim: true, maxlength: 80, default: 'general' },
  estimatedMinutes: { type: Number, default: 60, min: 15, max: 1440 },
  chargePaise: { type: Number, required: true, min: 0 },
  theatreChargePaise: { type: Number, default: 0, min: 0 },
  surgeonChargePaise: { type: Number, default: 0, min: 0 },
  anaesthesiaChargePaise: { type: Number, default: 0, min: 0 },
  requiredEquipment: { type: [String], default: [] },
  preparationInstructions: { type: String, trim: true, maxlength: 2000, default: '' },
  requiredStaffConfig: {
    surgeons: { type: Number, default: 1, min: 0 },
    anaesthetists: { type: Number, default: 1, min: 0 },
    nurses: { type: Number, default: 2, min: 0 },
    technicians: { type: Number, default: 1, min: 0 },
  },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
surgicalProcedureSchema.index({ hospital: 1, code: 1 }, { unique: true })
surgicalProcedureSchema.index({ hospital: 1, category: 1, isActive: 1 })

const teamMemberSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: TEAM_ROLES, required: true },
  nameSnapshot: { type: String, default: '' },
  assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  assignedAt: { type: Date, default: Date.now },
}, { _id: true })

const consentEntrySchema = new Schema({
  version: { type: Number, required: true },
  consentType: { type: String, enum: CONSENT_TYPES, required: true },
  status: { type: String, enum: ['obtained', 'withdrawn', 'emergency_exception'], default: 'obtained' },
  acknowledgedBy: { type: String, required: true, trim: true, maxlength: 140 },
  relationship: { type: String, trim: true, maxlength: 80, default: 'self' },
  witnessName: { type: String, trim: true, maxlength: 140, default: '' },
  documentReference: { type: String, trim: true, maxlength: 200, default: '' },
  notes: { type: String, trim: true, maxlength: 2000, default: '' },
  withdrawalReason: { type: String, trim: true, maxlength: 500, default: '' },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recordedAt: { type: Date, default: Date.now },
}, { _id: true })

const checklistStageSchema = new Schema({
  items: [{
    key: { type: String, required: true },
    label: { type: String, required: true },
    confirmed: { type: Boolean, default: false },
    exceptionReason: { type: String, trim: true, maxlength: 300, default: '' },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    confirmedAt: { type: Date, default: null },
  }],
  completed: { type: Boolean, default: false },
  completedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  completedAt: { type: Date, default: null },
}, { _id: false })

const operativeVersionSchema = new Schema({
  version: { type: Number, required: true },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  proceduresPerformed: { type: String, trim: true, maxlength: 2000, default: '' },
  findings: { type: String, trim: true, maxlength: 4000, default: '' },
  operativeNotes: { type: String, trim: true, maxlength: 8000, default: '' },
  medicationsAndFluids: { type: String, trim: true, maxlength: 2000, default: '' },
  bloodLossMl: { type: Number, min: 0, default: null },
  implantsSummary: { type: String, trim: true, maxlength: 1000, default: '' },
  specimenReferences: { type: [String], default: [] },
  events: { type: String, trim: true, maxlength: 2000, default: '' },
  complications: { type: String, trim: true, maxlength: 2000, default: '' },
  postOpInstructions: { type: String, trim: true, maxlength: 3000, default: '' },
  amendmentReason: { type: String, trim: true, maxlength: 500, default: '' },
  status: { type: String, enum: ['draft', 'verified'], default: 'draft' },
  authoredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  authoredAt: { type: Date, default: Date.now },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  verifiedAt: { type: Date, default: null },
}, { _id: true })

const surgeryCaseSchema = new Schema({
  caseNumber: { type: String, required: true, immutable: true },
  requestKey: { type: String, trim: true, maxlength: 64, default: '' },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  sourceType: { type: String, enum: SOURCE_TYPES, default: 'ipd' },
  urgency: { type: String, enum: URGENCY_LEVELS, default: 'elective', index: true },
  appointment: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null },
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', default: null },
  emergencyCase: { type: Schema.Types.ObjectId, ref: 'EmergencyCase', default: null },
  procedure: { type: Schema.Types.ObjectId, ref: 'SurgicalProcedure', required: true },
  procedureName: { type: String, required: true, trim: true },
  category: { type: String, trim: true, default: 'general' },
  operatingSurgeon: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  clinicalIndication: { type: String, required: true, trim: true, maxlength: 2000 },
  diagnosis: { type: String, trim: true, maxlength: 2000, default: '' },
  medicalHistory: { type: String, trim: true, maxlength: 4000, default: '' },
  specialRequirements: { type: String, trim: true, maxlength: 1000, default: '' },
  labBookings: [{ type: Schema.Types.ObjectId, ref: 'TestBooking' }],
  radiologyRequests: [{ type: Schema.Types.ObjectId, ref: 'RadiologyRequest' }],
  bloodBankStub: {
    requested: { type: Boolean, default: false },
    bloodGroupNote: { type: String, default: '' },
    status: { type: String, default: 'unavailable_pending_blood_bank_module' },
  },
  requestedDate: { type: Date, default: null },
  estimatedMinutes: { type: Number, default: 60, min: 15, max: 1440 },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  // Scheduling
  theatre: { type: Schema.Types.ObjectId, ref: 'OperationTheatre', default: null },
  scheduledStart: { type: Date, default: null },
  scheduledEnd: { type: Date, default: null },
  prepBufferMinutes: { type: Number, default: 15, min: 0, max: 120 },
  cleanBufferMinutes: { type: Number, default: 15, min: 0, max: 120 },
  exclusiveEquipment: { type: [String], default: [] },
  // Team
  team: { type: [teamMemberSchema], default: [] },
  teamHandoverHistory: [{
    note: { type: String, trim: true, maxlength: 1000 },
    fromUser: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    toUser: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  // Pre-op assessment (history preserved append-only)
  preOpAssessment: {
    medicalSurgicalHistory: { type: String, trim: true, maxlength: 3000, default: '' },
    allergies: { type: String, trim: true, maxlength: 1000, default: '' },
    chronicConditions: { type: String, trim: true, maxlength: 1000, default: '' },
    currentMedications: { type: String, trim: true, maxlength: 1000, default: '' },
    vitalsSummary: { type: String, trim: true, maxlength: 1000, default: '' },
    labFindings: { type: String, trim: true, maxlength: 1500, default: '' },
    radiologyFindings: { type: String, trim: true, maxlength: 1500, default: '' },
    anaesthesiaAssessment: { type: String, trim: true, maxlength: 2000, default: '' },
    clearanceStatus: { type: String, enum: ['pending', 'cleared', 'postponed', 'rejected'], default: 'pending' },
    clearanceNotes: { type: String, trim: true, maxlength: 1000, default: '' },
    clearedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    clearedAt: { type: Date, default: null },
  },
  preOpHistory: [{
    snapshot: { type: Schema.Types.Mixed, required: true },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  // Consent history
  consents: { type: [consentEntrySchema], default: [] },
  // 3-stage Surgical Safety Checklist
  safetyChecklist: {
    version: { type: String, default: 'WHO-SSC-v1-hospital-configurable' },
    signIn: { type: checklistStageSchema, default: () => ({ items: [] }) },
    timeOut: { type: checklistStageSchema, default: () => ({ items: [] }) },
    signOut: { type: checklistStageSchema, default: () => ({ items: [] }) },
  },
  // Anaesthesia workspace
  anaesthesiaRecord: {
    anaesthesiaType: { type: String, trim: true, maxlength: 120, default: '' },
    plan: { type: String, trim: true, maxlength: 2000, default: '' },
    startedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    observations: [{ vitals: { type: String, maxlength: 500 }, medication: { type: String, maxlength: 500 }, event: { type: String, maxlength: 500 }, actor: { type: Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now } }],
    complications: { type: String, trim: true, maxlength: 2000, default: '' },
    recoveryAssessment: { type: String, trim: true, maxlength: 2000, default: '' },
    handoverNote: { type: String, trim: true, maxlength: 1000, default: '' },
    documentedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedAt: { type: Date, default: null },
  },
  // Append-only versioned intra-operative records
  operativeRecords: { type: [operativeVersionSchema], default: [] },
  // Inventory & Instruments
  consumablesUsed: [{
    item: { type: Schema.Types.ObjectId, ref: 'InventoryItem', required: true },
    itemName: { type: String, default: '' },
    warehouse: { type: Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    quantity: { type: Number, required: true, min: 1 },
    returnedQuantity: { type: Number, default: 0, min: 0 },
    idempotencyKey: { type: String, required: true },
    stockMovement: { type: Schema.Types.ObjectId, ref: 'StockMovement', default: null },
    deductedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deductedAt: { type: Date, default: Date.now },
  }],
  instrumentCounts: [{
    stage: { type: String, enum: ['pre_op', 'closing', 'final'], required: true },
    setName: { type: String, required: true, trim: true, maxlength: 120 },
    expectedCount: { type: Number, required: true, min: 0 },
    actualCount: { type: Number, required: true, min: 0 },
    sterilizationConfirmed: { type: Boolean, default: false },
    discrepancyNote: { type: String, trim: true, maxlength: 500, default: '' },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  // Recovery workspace
  recovery: {
    bed: { type: Schema.Types.ObjectId, ref: 'Bed', default: null },
    room: { type: Schema.Types.ObjectId, ref: 'Room', default: null },
    observations: [{ vitals: { type: String, maxlength: 500 }, painScore: { type: String, maxlength: 40 }, note: { type: String, maxlength: 1000 }, actor: { type: Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now } }],
    handoverNote: { type: String, trim: true, maxlength: 1000, default: '' },
    clearedForTransfer: { type: Boolean, default: false },
    clearedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    clearedAt: { type: Date, default: null },
    transferredTo: { type: String, trim: true, maxlength: 120, default: '' },
  },
  // Billing (reuses canonical Payment/Invoice/Refund/LedgerEntry)
  chargePaise: { type: Number, default: 0, min: 0 },
  paymentStatus: { type: String, enum: ['pending', 'partially_paid', 'paid', 'refunded'], default: 'pending', index: true },
  amountPaidPaise: { type: Number, default: 0, min: 0 },
  // Lifecycle
  status: { type: String, enum: CASE_STATUSES, default: 'requested', index: true },
  statusHistory: [{
    fromStatus: { type: String, default: '' },
    toStatus: { type: String, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  // Patient Portal safe released summary (never exposes internal operative drafts/notes)
  releasedToPortal: { type: Boolean, default: false },
  releasedSummary: { type: String, trim: true, maxlength: 2000, default: '' },
  releasedAt: { type: Date, default: null },
}, { timestamps: true })

surgeryCaseSchema.index({ hospital: 1, caseNumber: 1 }, { unique: true })
surgeryCaseSchema.index({ hospital: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } } })
surgeryCaseSchema.index({ hospital: 1, theatre: 1, scheduledStart: 1, scheduledEnd: 1 })
surgeryCaseSchema.index({ hospital: 1, status: 1, urgency: 1, scheduledStart: 1 })
surgeryCaseSchema.index({ hospital: 1, patient: 1, createdAt: -1 })

const OperationTheatre = mongoose.models.OperationTheatre || mongoose.model('OperationTheatre', operationTheatreSchema)
const SurgicalProcedure = mongoose.models.SurgicalProcedure || mongoose.model('SurgicalProcedure', surgicalProcedureSchema)
const SurgeryCase = mongoose.models.SurgeryCase || mongoose.model('SurgeryCase', surgeryCaseSchema)

module.exports = {
  OperationTheatre,
  SurgicalProcedure,
  SurgeryCase,
  THEATRE_STATUSES,
  SOURCE_TYPES,
  URGENCY_LEVELS,
  CASE_STATUSES,
  TEAM_ROLES,
  CONSENT_TYPES,
}

