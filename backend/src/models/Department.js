const mongoose = require('mongoose')

const departmentSchema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 90 },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  head: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true })

departmentSchema.index({ hospital: 1, slug: 1 }, { unique: true })
departmentSchema.index({ hospital: 1, isActive: 1, name: 1 })

module.exports = mongoose.models.Department || mongoose.model('Department', departmentSchema)
