const mongoose = require('mongoose')
const schema = new mongoose.Schema({ actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true }, hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', index: true }, action: { type: String, required: true, maxlength: 100 }, resource: { type: String, maxlength: 100 }, resourceId: String, ip: String, metadata: { type: mongoose.Schema.Types.Mixed, default: {} } }, { timestamps: true, versionKey: false })
schema.index({ createdAt: -1 })
module.exports = mongoose.models.AuditLog || mongoose.model('AuditLog', schema)
