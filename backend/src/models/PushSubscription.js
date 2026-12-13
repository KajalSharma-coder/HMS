const mongoose = require('mongoose')

const pushSubscriptionSchema = new mongoose.Schema(
  {
    hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
    subjectType: { type: String, enum: ['patient', 'staff'], required: true, index: true },
    patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', default: null, index: true },
    staffUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    endpoint: { type: String, required: true, select: false },
    endpointHash: { type: String, required: true, index: true },
    keys: {
      p256dh: { type: String, required: true, select: false },
      auth: { type: String, required: true, select: false },
    },
    deviceLabel: { type: String, trim: true, maxlength: 120, default: 'Browser' },
    userAgent: { type: String, trim: true, maxlength: 240, default: '' },
    isActive: { type: Boolean, default: true, index: true },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, trim: true, maxlength: 80, default: '' },
  },
  { timestamps: true }
)

pushSubscriptionSchema.index({ hospital: 1, patient: 1, isActive: 1 })
pushSubscriptionSchema.index({ hospital: 1, staffUser: 1, isActive: 1 })
pushSubscriptionSchema.index({ endpointHash: 1, subjectType: 1 })

module.exports =
  mongoose.models.PushSubscription || mongoose.model('PushSubscription', pushSubscriptionSchema)

