const mongoose = require('mongoose')
const crypto = require('node:crypto')

const CredentialSlotSchema = new mongoose.Schema(
  {
    keyId: { type: String, default: '' },
    keyIdMasked: { type: String, default: '' },
    encryptedKeySecret: { type: String, default: '' },
    encryptedWebhookSecret: { type: String, default: '' },
    webhookSecretConfigured: { type: Boolean, default: false },
    keyVersion: { type: Number, default: 1 },
    updatedAt: { type: Date, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { _id: false }
)

const PreviousCredentialSchema = new mongoose.Schema(
  {
    mode: { type: String, enum: ['test', 'live'], required: true },
    keyVersion: { type: Number, required: true },
    keyId: { type: String, default: '' },
    encryptedKeySecret: { type: String, default: '' },
    encryptedWebhookSecret: { type: String, default: '' },
    rotatedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, default: null },
    rotatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { _id: false }
)

const HospitalPaymentGatewaySchema = new mongoose.Schema(
  {
    hospital: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Hospital',
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['razorpay'],
      required: true,
      default: 'razorpay',
    },
    enabled: { type: Boolean, default: false },
    mode: { type: String, enum: ['test', 'live'], default: 'test' },
    liveApproved: { type: Boolean, default: false },
    suspendedBySuperAdmin: { type: Boolean, default: false },
    suspendedAt: { type: Date, default: null },
    suspendedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    suspensionReason: { type: String, default: '', maxlength: 300 },
    webhookId: {
      type: String,
      required: true,
      default: () => `whk_${crypto.randomBytes(16).toString('hex')}`,
    },
    merchantAccountId: { type: String, default: '', trim: true, maxlength: 80 },
    merchantName: { type: String, default: '', trim: true, maxlength: 140 },
    activeKeyVersion: { type: Number, default: 1 },
    testCredentials: { type: CredentialSlotSchema, default: () => ({}) },
    liveCredentials: { type: CredentialSlotSchema, default: () => ({}) },
    previousCredentials: { type: [PreviousCredentialSchema], default: [] },
    verificationStatus: {
      type: String,
      enum: ['unconfigured', 'configured_unverified', 'verified', 'failed'],
      default: 'unconfigured',
    },
    lastVerifiedAt: { type: Date, default: null },
    lastVerificationError: { type: String, default: '', maxlength: 300 },
    webhookStatus: {
      type: String,
      enum: ['unconfigured', 'configured', 'verified'],
      default: 'unconfigured',
    },
    lastWebhookAt: { type: Date, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
)

HospitalPaymentGatewaySchema.index(
  { hospital: 1, provider: 1 },
  { unique: true, name: 'hospital_provider_unique' }
)
HospitalPaymentGatewaySchema.index(
  { webhookId: 1 },
  { unique: true, name: 'gateway_webhook_id_unique' }
)
HospitalPaymentGatewaySchema.index(
  { suspendedBySuperAdmin: 1, enabled: 1 },
  { name: 'gateway_status_idx' }
)

module.exports = mongoose.model('HospitalPaymentGateway', HospitalPaymentGatewaySchema)

