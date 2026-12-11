const mongoose = require('mongoose')

const patientSchema = new mongoose.Schema({
  patientId: { type: String, required: true, immutable: true, unique: true, index: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  dateOfBirth: { type: Date, default: null },
  age: { type: Number, min: 0, max: 125, default: null },
  gender: { type: String, required: true, enum: ['female', 'male', 'other', 'prefer_not_to_say'] },
  mobile: { type: String, required: true, trim: true, maxlength: 24 },
  alternateMobile: { type: String, trim: true, maxlength: 24, default: '' },
  email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  address: { type: String, trim: true, maxlength: 500, default: '' },
  bloodGroup: { type: String, enum: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], default: '' },
  emergencyContactName: { type: String, trim: true, maxlength: 100, default: '' },
  emergencyContactMobile: { type: String, trim: true, maxlength: 24, default: '' },
  guardianName: { type: String, trim: true, maxlength: 100, default: '' },
  guardianMobile: { type: String, trim: true, maxlength: 24, default: '' },
  allergies: { type: [String], default: [] },
  isActive: { type: Boolean, default: true, index: true },
  registrationDate: { type: Date, required: true, default: Date.now, immutable: true },
}, { timestamps: true })

patientSchema.index({ hospital: 1, fullName: 1 })
patientSchema.index({ hospital: 1, mobile: 1 })
patientSchema.index({ hospital: 1, registrationDate: -1 })

module.exports = mongoose.models.Patient || mongoose.model('Patient', patientSchema)
