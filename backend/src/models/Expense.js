const mongoose = require('mongoose')

const schema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, immutable: true, index: true },
  category: { type: String, required: true, trim: true, maxlength: 80, immutable: true },
  amountPaise: { type: Number, required: true, min: 1, immutable: true },
  description: { type: String, required: true, trim: true, maxlength: 500, immutable: true },
  referenceNumber: { type: String, required: true, trim: true, maxlength: 100, immutable: true },
  paymentMethod: { type: String, enum: ['cash', 'bank_transfer', 'card', 'upi'], required: true, immutable: true },
  status: { type: String, enum: ['requested', 'approved', 'rejected'], default: 'requested', index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })
schema.index({ hospital: 1, referenceNumber: 1 }, { unique: true })
schema.index({ hospital: 1, status: 1, createdAt: -1 })
module.exports = mongoose.models.Expense || mongoose.model('Expense', schema)
