const mongoose = require('mongoose')

const passwordResetTokenSchema = new mongoose.Schema({
  userType: { type: String, enum: ['staff', 'patient'], required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', default: null, index: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null, index: true },
  emailHash: { type: String, required: true, index: true },
  tokenHash: { type: String, required: true, unique: true, index: true },
  codeHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  usedAt: { type: Date, default: null },
  attempts: { type: Number, default: 0, min: 0 },
  requestedIp: { type: String, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })

module.exports = mongoose.models.PasswordResetToken || mongoose.model('PasswordResetToken', passwordResetTokenSchema)

