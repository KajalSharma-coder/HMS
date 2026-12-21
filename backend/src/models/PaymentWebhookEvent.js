const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true, immutable: true },
  eventType: { type: String, required: true },
  gatewayMode: { type: String, enum: ['test', 'live'], default: 'test' },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital' },
  merchantAccountId: { type: String, default: '' },
  paymentId: { type: String, default: '' },
  replayChecked: { type: Boolean, default: true },
  processedAt: { type: Date, default: Date.now },
  outcome: { type: String, default: 'processed' },
  processingError: { type: String, default: '' },
}, { timestamps: true })
module.exports = mongoose.models.PaymentWebhookEvent || mongoose.model('PaymentWebhookEvent', schema)
