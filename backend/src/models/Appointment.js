const mongoose = require('mongoose')

const appointmentSchema = new mongoose.Schema({
  appointmentId: { type: String, required: true, immutable: true, unique: true, index: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  doctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, index: true },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true },
  appointmentDate: { type: Date, required: true },
  slotStart: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  durationMinutes: { type: Number, min: 15, max: 240, default: 30 },
  consultationFee: { type: Number, min: 0, default: null },
  tokenNumber: { type: Number, required: true, min: 1 },
  appointmentType: { type: String, enum: ['scheduled', 'walk_in'], default: 'scheduled' },
  bookingStatus: { type: String, enum: ['pending', 'confirmed', 'cancelled', 'completed', 'no_show'], default: 'confirmed', index: true },
  queueStatus: { type: String, enum: ['waiting', 'called', 'in_consultation', 'completed', 'cancelled', 'no_show', null], default: null, index: true },
  paymentStatus: { type: String, enum: ['pending','paid','not_required'], default: 'pending', index: true },
  slotReserved: { type: Boolean, default: true },
  bookedAt: { type: Date, default: Date.now },
  cancelledAt: { type: Date, default: null },
  cancelledBy: { type: String, enum: ['patient', 'staff', null], default: null },
  checkedInAt: { type: Date, default: null },
  calledAt: { type: Date, default: null },
  consultationStartedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  vitals: {
    bloodPressure: { type: String, trim: true, maxlength: 30, default: '' },
    pulseRate: { type: Number, min: 20, max: 250, default: null },
    temperatureC: { type: Number, min: 30, max: 45, default: null },
    spo2: { type: Number, min: 40, max: 100, default: null },
    weightKg: { type: Number, min: 0.5, max: 500, default: null },
  },
  notes: { type: String, trim: true, maxlength: 300, default: '' },
  chiefComplaints: { type: String, trim: true, maxlength: 1000, default: '' },
  symptoms: { type: String, trim: true, maxlength: 2000, default: '' },
  examinationFindings: { type: String, trim: true, maxlength: 2000, default: '' },
  clinicalNotes: { type: String, trim: true, maxlength: 4000, default: '' },
  diagnosis: { type: String, trim: true, maxlength: 1000, default: '' },
  clinicalStatus: { type: String, enum: ['not_started', 'draft', 'finalized'], default: 'not_started' },
  clinicalFinalizedAt: { type: Date, default: null },
  clinicalFinalizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  clinicalAmendments: [{
    version: { type: Number, required: true },
    amendedAt: { type: Date, default: Date.now },
    amendedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, trim: true, maxlength: 500, required: true },
    previousDiagnosis: { type: String, default: '' },
    previousClinicalNotes: { type: String, default: '' },
  }],
  followUpDate: { type: Date, default: null },
  followUpInstructions: { type: String, trim: true, maxlength: 2000, default: '' },
  recommendedTests: { type: [String], default: [] },
  structuredRecommendedTests: [{
    test: { type: mongoose.Schema.Types.ObjectId, ref: 'MedicalTest' },
    code: { type: String, default: '' },
    name: { type: String, default: '' },
    category: { type: String, default: '' },
    price: { type: Number, default: 0 },
    ordered: { type: Boolean, default: false },
    testBookingId: { type: String, default: '' },
  }],
  admissionRecommended: { type: Boolean, default: false },
  admissionRecommendationReason: { type: String, trim: true, maxlength: 1000, default: '' },
  admissionRecommendationRef: { type: String, default: '' },
}, { timestamps: true })

appointmentSchema.index({ hospital: 1, doctor: 1, appointmentDate: 1, slotStart: 1 }, { unique: true, partialFilterExpression: { slotReserved: true } })
appointmentSchema.index({ hospital: 1, doctor: 1, appointmentDate: 1, tokenNumber: 1 }, { unique: true })
appointmentSchema.index({ hospital: 1, patient: 1, appointmentDate: -1 })
appointmentSchema.index({ hospital: 1, appointmentDate: 1, bookingStatus: 1 })

module.exports = mongoose.models.Appointment || mongoose.model('Appointment', appointmentSchema)
