const mongoose = require('mongoose')

const archivedLogBatchSchema = new mongoose.Schema({
  batchId: { type: String, required: true, unique: true, index: true, immutable: true },
  sourceCollection: {
    type: String,
    enum: ['AuditLog', 'NotificationOutbox', 'WebhookEvent', 'StaffNotification'],
    required: true,
    index: true,
  },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null, index: true },
  fromDate: { type: Date, required: true },
  toDate: { type: Date, required: true },
  recordCount: { type: Number, required: true, min: 1 },
  rawBytes: { type: Number, required: true, min: 1 },
  compressedBytes: { type: Number, required: true, min: 1 },
  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  storageProvider: { type: String, enum: ['s3', 'r2', 'local'], required: true },
  storageBucket: { type: String, trim: true, maxlength: 120, default: '' },
  storageKey: { type: String, required: true, unique: true },
  sampleActions: [{ type: String, trim: true, maxlength: 100 }],
  archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  status: { type: String, enum: ['archived', 'restored', 'deleted'], default: 'archived', index: true },
}, { timestamps: true })

archivedLogBatchSchema.index({ sourceCollection: 1, createdAt: -1 })
module.exports = mongoose.models.ArchivedLogBatch || mongoose.model('ArchivedLogBatch', archivedLogBatchSchema)

