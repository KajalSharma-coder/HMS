const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  revisitId: { type: String, required: true, unique: true, index: true, immutable: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  originalAppointment: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', required: true },
  appointment: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', required: true },
  originalVisitDate: { type: Date, required: true }, revisitDate: { type: Date, required: true },
  eligible: { type: Boolean, required: true }, freePeriodDays: { type: Number, required: true }, applicableFee: { type: Number, required: true, min: 0 },
  paymentStatus: { type: String, enum: ['pending','partially_paid','paid','not_required'], default: 'pending' },
  status: { type: String, enum: ['confirmed','cancelled','completed'], default: 'confirmed' },
  reason: { type: String, trim: true, maxlength: 500, default: '' },
}, { timestamps: true })
schema.index({ hospital: 1, patient: 1, revisitDate: -1 })
schema.index({ hospital: 1, patient: 1, originalAppointment: 1 }, { unique: true, partialFilterExpression: { eligible: true } })
module.exports = mongoose.models.Revisit || mongoose.model('Revisit', schema)
