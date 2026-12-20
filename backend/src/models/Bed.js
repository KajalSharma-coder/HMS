const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true, index: true },
  bedNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  category: { type: String, required: true },
  status: { type: String, enum: ['available','reserved','occupied','cleaning','maintenance'], default: 'available', index: true },
  isActive: { type: Boolean, default: true, index: true },
  currentAdmission: { type: mongoose.Schema.Types.ObjectId, ref: 'Admission', default: null },
}, { timestamps: true })
schema.index({ hospital: 1, bedNumber: 1 }, { unique: true })
schema.index({ hospital: 1, room: 1, status: 1 })
module.exports = mongoose.models.Bed || mongoose.model('Bed', schema)
