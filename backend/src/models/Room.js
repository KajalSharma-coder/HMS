const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  name: { type: String, trim: true, maxlength: 80, default: '' },
  roomNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 30 },
  floor: { type: String, trim: true, maxlength: 40, default: '' },
  category: { type: String, required: true },
  capacity: { type: Number, required: true, min: 1, max: 100 },
  perDayCharge: { type: Number, required: true, min: 0, max: 10000000 },
  facilities: { type: [String], default: [] }, isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true })
schema.index({ hospital: 1, roomNumber: 1 }, { unique: true })
module.exports = mongoose.models.Room || mongoose.model('Room', schema)
