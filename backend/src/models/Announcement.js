const mongoose = require('mongoose')

const announcementSchema = new mongoose.Schema({
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  message: { type: String, required: true, trim: true, maxlength: 2000 },
  priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], default: 'normal' },
  targetType: { type: String, enum: ['all', 'departments', 'roles', 'employees'], default: 'all' },
  targetDepartments: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Department' }],
  targetRoles: [{ type: String, trim: true }],
  targetEmployees: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  channels: {
    inApp: { type: Boolean, default: true },
    email: { type: Boolean, default: false },
    whatsapp: { type: Boolean, default: false },
  },
  scheduledFor: { type: Date, default: null },
  status: { type: String, enum: ['scheduled', 'processing', 'sent', 'partially_failed', 'failed'], default: 'sent', index: true },
  recipientCount: { type: Number, default: 0 },
  deliverySummary: {
    inApp: { sent: { type: Number, default: 0 }, failed: { type: Number, default: 0 } },
    email: { sent: { type: Number, default: 0 }, failed: { type: Number, default: 0 }, skipped: { type: Number, default: 0 } },
    whatsapp: {
      sent: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      notConfigured: { type: Boolean, default: false },
      note: { type: String, default: '' },
    },
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })

announcementSchema.index({ hospital: 1, createdAt: -1 })

module.exports = mongoose.models.Announcement || mongoose.model('Announcement', announcementSchema)

