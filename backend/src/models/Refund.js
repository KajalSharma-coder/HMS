const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  refundId: { type: String, required: true, unique: true, immutable: true }, hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, immutable: true, index: true }, payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true, index: true, immutable: true }, amountPaise: { type: Number, required: true, min: 1, immutable: true }, reason: { type: String, required: true, maxlength: 500, immutable: true }, status: { type: String, enum: ['requested','approved','processing','processed','failed','rejected'], default: 'requested', index: true }, requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', immutable: true }, approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, gatewayRefundId: { type: String, default: '' }, processedAt: { type: Date, default: null }, timeline: [{ status: String, at: { type: Date, default: Date.now }, actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, source: String }],
}, { timestamps: true })
schema.index({ payment: 1, status: 1 })
schema.index({ hospital: 1, gatewayRefundId: 1 }, { unique: true, partialFilterExpression: { gatewayRefundId: { $type: 'string', $gt: '' } }, name: 'hospital_gateway_refund_unique' })
module.exports = mongoose.models.Refund || mongoose.model('Refund', schema)
