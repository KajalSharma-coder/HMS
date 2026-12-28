const mongoose = require('mongoose')

const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'appearance' },
  defaultTheme: { type: String, default: 'care-teal', maxlength: 40 },
  defaultLayout: { type: String, default: 'classic', maxlength: 40 },
  availableThemes: { type: [String], default: [] },
  availableLayouts: { type: [String], default: [] },
  defaultLanguage: { type: String, enum: ['en', 'hi', 'mr', 'gu', 'te'], default: 'en' },
}, { timestamps: true, versionKey: false })

module.exports = mongoose.models.PlatformSettings || mongoose.model('PlatformSettings', schema)
