const mongoose = require('mongoose')

const schedulerLockSchema = new mongoose.Schema({
  lockKey: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
  ownerInstance: { type: String, default: '', maxlength: 120 },
  lockedUntil: { type: Date, default: null },
  lastRunKey: { type: String, default: '', maxlength: 120 },
  lastRunAt: { type: Date, default: null },
  lastResult: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true })

module.exports = mongoose.model('SchedulerLock', schedulerLockSchema)

