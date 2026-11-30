const mongoose = require('mongoose')
const schema = new mongoose.Schema({ name: { type: String, required: true, trim: true }, key: { type: String, required: true, trim: true, lowercase: true }, hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null }, permissions: { type: [String], default: [] }, isSystem: { type: Boolean, default: false } }, { timestamps: true })
schema.index({ hospital: 1, key: 1 }, { unique: true })
module.exports = mongoose.models.Role || mongoose.model('Role', schema)
