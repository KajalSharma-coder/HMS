const mongoose = require('mongoose')

const sequenceSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  value: { type: Number, required: true, default: 0, min: 0 },
}, { versionKey: false })

module.exports = mongoose.models.Sequence || mongoose.model('Sequence', sequenceSchema)
