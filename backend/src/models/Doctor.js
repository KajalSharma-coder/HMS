const mongoose = require('mongoose')

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const doctorSchema = new mongoose.Schema({
  doctorId: { type: String, required: true, immutable: true, unique: true, index: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  gender: { type: String, enum: ['female', 'male', 'other', 'prefer_not_to_say', ''], default: '' },
  dateOfBirth: { type: Date, default: null },
  profilePhoto: { type: String, trim: true, maxlength: 1000, default: '' },
  qualification: { type: String, required: true, trim: true, maxlength: 160 },
  specialization: { type: String, required: true, trim: true, maxlength: 120 },
  registrationNumber: { type: String, trim: true, maxlength: 80, default: '' },
  designation: { type: String, trim: true, maxlength: 100, default: '' },
  experience: { type: Number, required: true, min: 0, max: 80 },
  mobile: { type: String, required: true, trim: true, maxlength: 24 },
  email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  consultationFees: { type: Number, required: true, min: 0, max: 10000000 },
  revisitAllowed: { type: Boolean, default: true },
  mobilePublicApproved: { type: Boolean, default: false },
  emailPublicApproved: { type: Boolean, default: false },
  appointmentDurationMinutes: { type: Number, min: 15, max: 240, default: 30 },
  availableDays: { type: [{ type: String, enum: days }], default: [] },
  availableFrom: { type: String, trim: true, match: /^$|^([01]\d|2[0-3]):[0-5]\d$/, default: '' },
  availableTo: { type: String, trim: true, match: /^$|^([01]\d|2[0-3]):[0-5]\d$/, default: '' },
  leaveDates: { type: [{ type: String, match: /^\d{4}-\d{2}-\d{2}$/ }], default: [] },
  blockedSlots: { type: [{ date: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ }, slotStart: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ } }], default: [] },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true })

doctorSchema.index({ hospital: 1, department: 1, isActive: 1 })
doctorSchema.index({ hospital: 1, fullName: 1 })
doctorSchema.index({ hospital: 1, mobile: 1 })
doctorSchema.index({ hospital: 1, user: 1 }, { unique: true, partialFilterExpression: { user: { $type: 'objectId' } } })

module.exports = mongoose.models.Doctor || mongoose.model('Doctor', doctorSchema)
