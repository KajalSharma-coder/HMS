const mongoose = require('mongoose')
const { Schema } = mongoose

const tenant = { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true }

const vitalSchema = new Schema({
  hospital: tenant,
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', required: true, index: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recordedAt: { type: Date, default: Date.now, index: true },
  temperature: { value: { type: Number, default: null }, unit: { type: String, enum: ['C', 'F'], default: 'C' } },
  pulse: { type: Number, min: 0, max: 350, default: null },
  respiratoryRate: { type: Number, min: 0, max: 120, default: null },
  bloodPressureSystolic: { type: Number, min: 0, max: 350, default: null },
  bloodPressureDiastolic: { type: Number, min: 0, max: 250, default: null },
  oxygenSaturation: { type: Number, min: 0, max: 100, default: null },
  painScore: { type: Number, min: 0, max: 10, default: null },
  notes: { type: String, trim: true, maxlength: 1000, default: '' },
  isAlert: { type: Boolean, default: false },
  alertReasons: { type: [String], default: [] },
  escalatedToDoctor: { type: Boolean, default: false },
  amendments: [{
    amendedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    previousValues: { type: Schema.Types.Mixed, default: {} },
    amendedAt: { type: Date, default: Date.now },
  }],
}, { timestamps: true })
vitalSchema.index({ hospital: 1, admission: 1, recordedAt: -1 })

const noteSchema = new Schema({
  hospital: tenant,
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', required: true, index: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  authorRole: { type: String, enum: ['doctor', 'nursing_staff', 'hospital_admin'], required: true },
  noteType: { type: String, enum: ['doctor_round', 'nursing_observation', 'escalation'], required: true },
  content: { type: String, required: true, trim: true, maxlength: 4000 },
  isInternalStaffOnly: { type: Boolean, default: true },
  escalatedToDoctor: { type: Boolean, default: false },
  acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  acknowledgedAt: { type: Date, default: null },
  amendments: [{
    amendedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    previousContent: { type: String, default: '' },
    amendedAt: { type: Date, default: Date.now },
  }],
}, { timestamps: true })
noteSchema.index({ hospital: 1, admission: 1, createdAt: -1 })

const treatmentOrderSchema = new Schema({
  hospital: tenant,
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', required: true, index: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  doctor: { type: Schema.Types.ObjectId, ref: 'Doctor', required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  orderType: { type: String, enum: ['medication', 'care', 'monitoring', 'diet'], default: 'medication' },
  medicine: { type: Schema.Types.ObjectId, ref: 'Medicine', default: null },
  prescription: { type: Schema.Types.ObjectId, ref: 'Prescription', default: null },
  medicationName: { type: String, required: true, trim: true, maxlength: 200 },
  dose: { type: String, trim: true, maxlength: 120, default: '' },
  route: { type: String, trim: true, maxlength: 80, default: '' },
  frequency: { type: String, trim: true, maxlength: 120, default: '' },
  duration: { type: String, trim: true, maxlength: 120, default: '' },
  instructions: { type: String, trim: true, maxlength: 1000, default: '' },
  scheduledTimes: { type: [String], default: [] },
  doctorConfirmedSchedule: { type: Boolean, default: false },
  status: { type: String, enum: ['active', 'amended', 'discontinued', 'completed'], default: 'active', index: true },
  revisionNumber: { type: Number, default: 1 },
  discontinuedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  discontinuedAt: { type: Date, default: null },
  discontinueReason: { type: String, trim: true, maxlength: 500, default: '' },
  revisions: [{
    revisionNumber: Number,
    changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reason: { type: String, trim: true, maxlength: 500 },
    previousDose: String,
    previousFrequency: String,
    previousInstructions: String,
    changedAt: { type: Date, default: Date.now },
  }],
}, { timestamps: true })
treatmentOrderSchema.index({ hospital: 1, admission: 1, status: 1 })

const marSchema = new Schema({
  hospital: tenant,
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', required: true, index: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  order: { type: Schema.Types.ObjectId, ref: 'TreatmentOrder', required: true, index: true },
  prescription: { type: Schema.Types.ObjectId, ref: 'Prescription', default: null },
  dispensingEvent: { type: Schema.Types.ObjectId, ref: 'DispensingEvent', default: null },
  medicine: { type: Schema.Types.ObjectId, ref: 'Medicine', default: null },
  medicationName: { type: String, required: true, trim: true, maxlength: 200 },
  dose: { type: String, trim: true, maxlength: 120, default: '' },
  route: { type: String, trim: true, maxlength: 80, default: '' },
  instructions: { type: String, trim: true, maxlength: 1000, default: '' },
  scheduledFor: { type: Date, required: true, index: true },
  scheduledSlot: { type: String, required: true, trim: true, maxlength: 40 },
  status: { type: String, enum: ['scheduled', 'given', 'delayed', 'withheld', 'missed', 'refused'], default: 'scheduled', index: true },
  administeredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  administeredAt: { type: Date, default: null },
  reason: { type: String, trim: true, maxlength: 500, default: '' },
  observations: { type: String, trim: true, maxlength: 1000, default: '' },
  idempotencyKey: { type: String, trim: true, default: null },
  amendments: [{
    amendedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    previousStatus: String,
    previousReason: String,
    amendedAt: { type: Date, default: Date.now },
  }],
}, { timestamps: true })
marSchema.index({ hospital: 1, order: 1, scheduledSlot: 1, scheduledFor: 1 }, { unique: true })
marSchema.index({ hospital: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } })

const careTaskSchema = new Schema({
  hospital: tenant,
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', required: true, index: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  category: { type: String, enum: ['vitals', 'hygiene', 'mobility', 'dressing', 'intake_output', 'general'], default: 'general' },
  dueAt: { type: Date, default: Date.now },
  status: { type: String, enum: ['pending', 'completed', 'cancelled'], default: 'pending', index: true },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  completedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  completedAt: { type: Date, default: null },
  notes: { type: String, trim: true, maxlength: 1000, default: '' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
careTaskSchema.index({ hospital: 1, status: 1, dueAt: 1 })

const handoverSchema = new Schema({
  hospital: tenant,
  wardCategory: { type: String, trim: true, default: 'all' },
  room: { type: Schema.Types.ObjectId, ref: 'Room', default: null },
  shiftLabel: { type: String, required: true, trim: true, maxlength: 80 },
  outgoingNurse: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  incomingNurse: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  admissionsSummary: [{
    admission: { type: Schema.Types.ObjectId, ref: 'Admission' },
    patient: { type: Schema.Types.ObjectId, ref: 'Patient' },
    highlights: { type: String, trim: true, maxlength: 1000, default: '' },
    pendingMedications: { type: Number, default: 0 },
    pendingTasks: { type: Number, default: 0 },
    alerts: { type: Number, default: 0 },
  }],
  handoverNotes: { type: String, required: true, trim: true, maxlength: 4000 },
  status: { type: String, enum: ['submitted', 'acknowledged'], default: 'submitted', index: true },
  acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  acknowledgedAt: { type: Date, default: null },
}, { timestamps: true })
handoverSchema.index({ hospital: 1, status: 1, createdAt: -1 })

const InpatientVital = mongoose.models.InpatientVital || mongoose.model('InpatientVital', vitalSchema)
const InpatientNote = mongoose.models.InpatientNote || mongoose.model('InpatientNote', noteSchema)
const TreatmentOrder = mongoose.models.TreatmentOrder || mongoose.model('TreatmentOrder', treatmentOrderSchema)
const MedicationAdministration = mongoose.models.MedicationAdministration || mongoose.model('MedicationAdministration', marSchema)
const NursingCareTask = mongoose.models.NursingCareTask || mongoose.model('NursingCareTask', careTaskSchema)
const NursingHandover = mongoose.models.NursingHandover || mongoose.model('NursingHandover', handoverSchema)

module.exports = { InpatientVital, InpatientNote, TreatmentOrder, MedicationAdministration, NursingCareTask, NursingHandover }

