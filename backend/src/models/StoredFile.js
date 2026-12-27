const mongoose = require('mongoose')

const storedFileSchema = new mongoose.Schema({
  fileId: { type: String, required: true, unique: true, immutable: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  module: {
    type: String,
    enum: [
      'branding',
      'staff_photo',
      'patient_photo',
      'patient_document',
      'prescription',
      'laboratory',
      'radiology',
      'medical_record',
      'admission_discharge',
      'insurance',
      'billing',
      'hr',
      'other',
    ],
    required: true,
    index: true,
  },
  visibility: { type: String, enum: ['public_branding', 'private_clinical'], default: 'private_clinical', required: true },
  entityType: { type: String, trim: true, maxlength: 60, default: '' },
  entityId: { type: String, trim: true, maxlength: 80, default: '' },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', default: null, index: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  originalFilename: { type: String, trim: true, maxlength: 160, required: true },
  contentType: { type: String, trim: true, maxlength: 80, required: true },
  sizeBytes: { type: Number, required: true, min: 1 },
  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  storageProvider: { type: String, enum: ['s3', 'r2', 'local'], required: true },
  storageBucket: { type: String, trim: true, maxlength: 120, default: '' },
  storageKey: { type: String, required: true, unique: true },
  status: { type: String, enum: ['active', 'deleted', 'migrated'], default: 'active', index: true },
  deletedAt: { type: Date, default: null },
}, { timestamps: true })

storedFileSchema.index({ hospital: 1, module: 1, createdAt: -1 })
storedFileSchema.index({ hospital: 1, patient: 1, status: 1 })
storedFileSchema.index({ hospital: 1, status: 1, sizeBytes: 1 })

module.exports = mongoose.models.StoredFile || mongoose.model('StoredFile', storedFileSchema)

