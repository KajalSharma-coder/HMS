const mongoose = require('mongoose')

const schema = new mongoose.Schema(
  {
    hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', default: null },
    staffUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    sms: { type: Boolean, default: false },
    whatsapp: { type: Boolean, default: false },
    whatsappOptOut: { type: Boolean, default: false },
    whatsappOptOutAt: { type: Date, default: null },
    whatsappNumber: { type: String, trim: true, maxlength: 24, default: '' },
    whatsappCountryCode: { type: String, trim: true, maxlength: 8, default: '+91' },
    whatsappVerified: { type: Boolean, default: false },
    email: { type: Boolean, default: false },
    push: { type: Boolean, default: false },
    categories: {
      appointments: { type: Boolean, default: false },
      tests: { type: Boolean, default: false },
      admission: { type: Boolean, default: false },
      discharge: { type: Boolean, default: false },
      payments: { type: Boolean, default: false },
      revisits: { type: Boolean, default: false },
      staff: { type: Boolean, default: true },
    },
    language: { type: String, enum: ['en', 'hi', 'mr', 'gu', 'te'], default: 'en' },
    consentSource: { type: String, default: 'patient_portal' },
    consentedAt: { type: Date, default: null },
    updatedByPatientAt: { type: Date, default: null },
  },
  { timestamps: true }
)

schema.index(
  { hospital: 1, patient: 1 },
  { unique: true, partialFilterExpression: { patient: { $type: 'objectId' } } }
)
schema.index(
  { hospital: 1, staffUser: 1 },
  { unique: true, partialFilterExpression: { staffUser: { $type: 'objectId' } } }
)

module.exports = mongoose.models.NotificationPreference || mongoose.model('NotificationPreference', schema)
