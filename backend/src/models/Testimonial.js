const mongoose = require('mongoose')

const translatedQuotesSchema = new mongoose.Schema(
  {
    en: { type: String, trim: true, maxlength: 2000, default: '' },
    hi: { type: String, trim: true, maxlength: 2000, default: '' },
    mr: { type: String, trim: true, maxlength: 2000, default: '' },
    gu: { type: String, trim: true, maxlength: 2000, default: '' },
    te: { type: String, trim: true, maxlength: 2000, default: '' },
  },
  { _id: false }
)

const testimonialSchema = new mongoose.Schema(
  {
    organizationName: { type: String, required: true, trim: true, maxlength: 160 },
    logoUrl: { type: String, trim: true, maxlength: 500, default: '' },
    logoAssetKey: { type: String, trim: true, maxlength: 180, default: '' },
    logoStorageKey: { type: String, trim: true, maxlength: 260, default: '' },
    logoStorageProvider: { type: String, trim: true, maxlength: 30, default: '' },
    clientName: { type: String, required: true, trim: true, maxlength: 120 },
    designation: { type: String, required: true, trim: true, maxlength: 140 },
    testimonialText: { type: String, required: true, trim: true, maxlength: 2000 },
    translatedQuotes: { type: translatedQuotesSchema, default: () => ({}) },
    videoUrl: { type: String, trim: true, maxlength: 500, default: '' },
    videoAssetKey: { type: String, trim: true, maxlength: 180, default: '' },
    videoStorageKey: { type: String, trim: true, maxlength: 260, default: '' },
    videoStorageProvider: { type: String, trim: true, maxlength: 30, default: '' },
    thumbnailUrl: { type: String, trim: true, maxlength: 500, default: '' },
    thumbnailAssetKey: { type: String, trim: true, maxlength: 180, default: '' },
    thumbnailStorageKey: { type: String, trim: true, maxlength: 260, default: '' },
    thumbnailStorageProvider: { type: String, trim: true, maxlength: 30, default: '' },
    displayOrder: { type: Number, default: 0, index: true },
    published: { type: Boolean, default: false, index: true },
    consentConfirmed: { type: Boolean, required: true, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
)

testimonialSchema.index({ published: 1, consentConfirmed: 1, displayOrder: 1, createdAt: -1 })

module.exports = mongoose.model('Testimonial', testimonialSchema)

