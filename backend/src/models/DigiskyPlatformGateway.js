const mongoose = require('mongoose')
const { Schema } = mongoose

const credentialSlotSchema = new Schema({
  keyId: { type: String, trim: true, default: '' },
  keyIdMasked: { type: String, trim: true, default: '' },
  encryptedKeySecret: { type: String, default: '' },
  encryptedWebhookSecret: { type: String, default: '' },
  keyVersion: { type: Number, default: 1, min: 1 },
  updatedAt: { type: Date, default: null },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { _id: false })

const digiskyPlatformGatewaySchema = new Schema({
  singletonKey: { type: String, required: true, unique: true, default: 'digisky_platform', immutable: true },
  provider: { type: String, enum: ['razorpay'], default: 'razorpay' },
  enabled: { type: Boolean, default: true },
  mode: { type: String, enum: ['test', 'live'], default: 'test' },
  liveApproved: { type: Boolean, default: false },
  testCredentials: { type: credentialSlotSchema, default: () => ({}) },
  liveCredentials: { type: credentialSlotSchema, default: () => ({}) },
  verificationStatus: {
    type: String,
    enum: ['unconfigured', 'unverified', 'verified', 'failed'],
    default: 'unconfigured',
  },
  lastVerifiedAt: { type: Date, default: null },
  lastVerificationError: { type: String, trim: true, maxlength: 400, default: '' },
  webhookLastReceivedAt: { type: Date, default: null },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })

module.exports = mongoose.models.DigiskyPlatformGateway || mongoose.model('DigiskyPlatformGateway', digiskyPlatformGatewaySchema)
