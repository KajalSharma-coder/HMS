const mongoose = require('mongoose')
const categories = ['Blood Tests','Urine Tests','Imaging Tests','Heart Tests','Hormone Tests','Other Tests']
const schema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  category: { type: String, required: true, enum: categories, index: true },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  price: { type: Number, required: true, min: 0, max: 10000000 },
  preparationInstructions: { type: String, trim: true, maxlength: 2000, default: '' },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
  laboratorySection: { type: String, trim: true, maxlength: 100, default: '' },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true })
schema.index({ hospital: 1, code: 1 }, { unique: true })
schema.index({ hospital: 1, category: 1, isActive: 1, name: 1 })
module.exports = mongoose.models.MedicalTest || mongoose.model('MedicalTest', schema)
