const mongoose = require('mongoose')
const schema = new mongoose.Schema({ eventId: { type: String, required: true, unique: true, immutable: true }, eventType: { type: String, required: true }, processedAt: { type: Date, default: Date.now }, outcome: { type: String, default: 'processed' } }, { timestamps: true })
module.exports = mongoose.models.PaymentWebhookEvent || mongoose.model('PaymentWebhookEvent', schema)
