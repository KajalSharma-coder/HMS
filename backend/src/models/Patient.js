const mongoose = require('mongoose')

const patientSchema = new mongoose.Schema({
  patientId: { type: String, required: true, immutable: true, unique: true, index: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  dateOfBirth: { type: Date, default: null },
  age: { type: Number, min: 0, max: 125, default: null },
  gender: { type: String, required: true, enum: ['female', 'male', 'other', 'prefer_not_to_say'] },
  mobile: { type: String, required: true, trim: true, maxlength: 24 },
  whatsappNumber: { type: String, trim: true, maxlength: 24, default: '' },
  whatsappCountryCode: { type: String, trim: true, maxlength: 8, default: '+91' },
  whatsappVerified: { type: Boolean, default: false },
  whatsappVerifiedAt: { type: Date, default: null },
  whatsappOptOut: { type: Boolean, default: false },
  preferredLanguage: { type: String, enum: ['en', 'hi'], default: 'en' },
  alternateMobile: { type: String, trim: true, maxlength: 24, default: '' },
  email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  address: { type: String, trim: true, maxlength: 500, default: '' },
  bloodGroup: { type: String, enum: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], default: '' },
  emergencyContactName: { type: String, trim: true, maxlength: 100, default: '' },
  emergencyContactMobile: { type: String, trim: true, maxlength: 24, default: '' },
  guardianName: { type: String, trim: true, maxlength: 100, default: '' },
  guardianMobile: { type: String, trim: true, maxlength: 24, default: '' },
  allergies: { type: [String], default: [] },
  allergyStatus: { type: String, enum: ['unknown', 'none_known', 'confirmed'], default: 'unknown' },
  chronicConditions: { type: [String], default: [] },
  previousMedicalHistory: { type: String, trim: true, maxlength: 4000, default: '' },
  visitType: { type: String, enum: ['', 'general_illness', 'accident', 'emergency', 'surgery', 'routine_checkup', 'follow_up', 'maternity', 'other'], default: '' },
  chiefComplaint: { type: String, trim: true, maxlength: 1000, default: '' },
  medicalCondition: { type: String, trim: true, maxlength: 1000, default: '' },
  clinicalHistory: [{
    encounterType: { type: String, enum: ['registration', 'appointment', 'admission', 'update'], default: 'update' },
    encounterRef: { type: String, trim: true, maxlength: 80, default: '' },
    visitType: { type: String, trim: true, maxlength: 40, default: '' },
    chiefComplaint: { type: String, trim: true, maxlength: 1000, default: '' },
    medicalCondition: { type: String, trim: true, maxlength: 1000, default: '' },
    diagnosis: { type: String, trim: true, maxlength: 2000, default: '' },
    treatmentDetails: { type: String, trim: true, maxlength: 2000, default: '' },
    clinicalNotes: { type: String, trim: true, maxlength: 4000, default: '' },
    conditionalDetails: { type: mongoose.Schema.Types.Mixed, default: {} },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    recordedByRole: { type: String, trim: true, maxlength: 40, default: '' },
    recordedAt: { type: Date, default: Date.now },
  }],
  passwordHash: { type: String, select: false, default: '' },
  emailVerified: { type: Boolean, default: false },
  passwordSetAt: { type: Date, default: null },
  authVersion: { type: Number, default: 0 },
  failedPortalLoginAttempts: { type: Number, default: 0, select: false },
  portalLockUntil: { type: Date, default: null, select: false },
  isActive: { type: Boolean, default: true, index: true },
  registrationDate: { type: Date, required: true, default: Date.now, immutable: true },
}, { timestamps: true })

patientSchema.index({ hospital: 1, fullName: 1 })
patientSchema.index({ hospital: 1, mobile: 1 })
patientSchema.index({ hospital: 1, registrationDate: -1 })
patientSchema.index({ hospital: 1, email: 1 })

module.exports = mongoose.models.Patient || mongoose.model('Patient', patientSchema)
