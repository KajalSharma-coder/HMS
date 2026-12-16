const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  admissionId: { type: String, required: true, unique: true, index: true, immutable: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  assignedDoctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null, index: true },
  assignedNurses: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true }],
  careTeamHistory: [{
    action: { type: String, trim: true, maxlength: 80 },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null },
    nurses: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    at: { type: Date, default: Date.now },
  }],
  allergies: [{
    substance: { type: String, required: true, trim: true, maxlength: 120 },
    reaction: { type: String, trim: true, maxlength: 300, default: '' },
    severity: { type: String, enum: ['mild', 'moderate', 'severe', 'unknown'], default: 'unknown' },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    recordedAt: { type: Date, default: Date.now },
  }],
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', default: null }, bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed', default: null },
  roomRatePaise: { type: Number, min: 0, default: null },
  bedHistory: [{ room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room' }, bed: { type: mongoose.Schema.Types.ObjectId, ref: 'Bed' }, roomRatePaise: { type: Number, min: 0 }, startedAt: Date, endedAt: Date }],
  admissionDate: { type: Date, default: null }, preferredCategory: { type: String, required: true },
  visitType: { type: String, enum: ['', 'general_illness', 'accident', 'emergency', 'surgery', 'routine_checkup', 'follow_up', 'maternity', 'other'], default: '' },
  medicalCondition: { type: String, trim: true, maxlength: 1000, default: '' },
  reason: { type: String, required: true, trim: true, maxlength: 1000 }, diagnosis: { type: String, trim: true, maxlength: 2000, default: '' },
  treatmentDetails: { type: String, trim: true, maxlength: 2000, default: '' },
  previousMedicalHistory: { type: String, trim: true, maxlength: 4000, default: '' },
  allergyStatus: { type: String, enum: ['unknown', 'none_known', 'confirmed'], default: 'unknown' },
  chronicConditions: { type: [String], default: [] },
  conditionalDetails: { type: mongoose.Schema.Types.Mixed, default: {} },
  referringDoctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null }, guardianName: { type: String, trim: true, maxlength: 120, default: '' },
  guardianMobile: { type: String, trim: true, maxlength: 24, default: '' }, emergencyContactName: { type: String, trim: true, maxlength: 120, default: '' },
  emergencyContactMobile: { type: String, trim: true, maxlength: 24, default: '' }, address: { type: String, trim: true, maxlength: 500, default: '' },
  status: { type: String, enum: ['requested','under_review','approved','admitted','rejected','cancelled','discharged'], default: 'requested', index: true },
  estimatedChargesPaise: { type: Number, min: 0, default: null }, advancePaidPaise: { type: Number, min: 0, default: 0 },
  rejectionReason: { type: String, trim: true, maxlength: 500, default: '' }, requiresDoctorApproval: { type: Boolean, default: true },
  isEmergency: { type: Boolean, default: false },
  doctorApprovedAt: { type: Date, default: null }, doctorApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  admissionNotes: { type: String, trim: true, maxlength: 2000, default: '' }, dischargeDate: { type: Date, default: null },
}, { timestamps: true })
schema.index({ hospital: 1, patient: 1, createdAt: -1 })
schema.index({ hospital: 1, status: 1, createdAt: -1 })
schema.index({ hospital: 1, patient: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['requested','under_review','approved','admitted'] } } })
module.exports = mongoose.models.Admission || mongoose.model('Admission', schema)
