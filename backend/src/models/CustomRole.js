const mongoose = require('mongoose')
const { PERMISSIONS } = require('../config/constants')

const customRoleSchema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  key: { type: String, required: true, trim: true, lowercase: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  permissions: { type: [String], default: [], validate: { validator: values => values.every(value => PERMISSIONS.includes(value)), message: 'Role includes an unknown permission' } },
  isActive: { type: Boolean, default: true, index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })

customRoleSchema.index({ hospital: 1, key: 1 }, { unique: true })
module.exports = mongoose.models.CustomRole || mongoose.model('CustomRole', customRoleSchema)
