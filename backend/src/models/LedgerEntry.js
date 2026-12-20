const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, immutable: true, index: true },
  entryId: { type: String, required: true, unique: true, immutable: true, index: true },
  entryType: { type: String, enum: ['payment_received','refund_issued','expense_recorded','pharmacy_sale','adjustment'], required: true, immutable: true },
  referenceId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true }, patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', default: null, immutable: true }, department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, immutable: true }, serviceType: { type: String, default: '', immutable: true }, serviceReference: { type: String, default: '', immutable: true }, transactionReference: { type: String, default: '', immutable: true }, paymentMethod: { type: String, default: '', immutable: true }, status: { type: String, default: '', immutable: true }, debitPaise: { type: Number, default: 0, min: 0, immutable: true }, creditPaise: { type: Number, default: 0, min: 0, immutable: true },
  amountPaise: { type: Number, required: true, min: 1, immutable: true }, currency: { type: String, default: 'INR', immutable: true }, description: { type: String, required: true, immutable: true }, createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  originalTransactionReference: { type: String, default: '', immutable: true }, adjustmentReference: { type: String, default: '', immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false } })
schema.index({ referenceId: 1, entryType: 1 }, { unique: true, partialFilterExpression: { entryType: { $in: ['payment_received', 'refund_issued', 'expense_recorded', 'pharmacy_sale'] } } })
schema.index({ hospital: 1, createdAt: -1 })
schema.index({ hospital: 1, adjustmentReference: 1 }, { unique: true, partialFilterExpression: { adjustmentReference: { $type: 'string', $gt: '' } } })
module.exports = mongoose.models.LedgerEntry || mongoose.model('LedgerEntry', schema)
