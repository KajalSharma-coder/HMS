const mongoose = require('mongoose')

const brandingAssetSchema = new mongoose.Schema({
  filename: { type: String, required: true, unique: true, index: true, maxlength: 120 },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  kind: { type: String, enum: ['hospital_logo', 'hospital_banner', 'doctor_photo'], required: true },
  mime: { type: String, required: true, enum: ['image/png', 'image/jpeg', 'image/webp'] },
  data: { type: Buffer, required: true },
  sizeBytes: { type: Number, required: true, min: 1 },
}, { timestamps: true })

module.exports = mongoose.models.BrandingAsset || mongoose.model('BrandingAsset', brandingAssetSchema)

