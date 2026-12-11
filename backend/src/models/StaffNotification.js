const mongoose = require('mongoose')

const staffNotificationSchema = new mongoose.Schema(
  {
    hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
    recipientUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    targetRoles: [{ type: String, trim: true }],
    requiredPermission: { type: String, trim: true, default: '' },
    serviceType: {
      type: String,
      required: true,
      enum: ['appointment', 'test_booking', 'admission', 'revisit', 'discharge', 'payment', 'pharmacy', 'activation', 'hr', 'task', 'announcement'],
    },
    isAnnouncement: { type: Boolean, default: false },
    acknowledgedBy: [{ user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now } }],
    referenceId: { type: String, required: true, trim: true, maxlength: 80 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 400 },
    patientName: { type: String, trim: true, maxlength: 120, default: '' },
    patientId: { type: String, trim: true, maxlength: 40, default: '' },
    departmentName: { type: String, trim: true, maxlength: 120, default: '' },
    doctorName: { type: String, trim: true, maxlength: 120, default: '' },
    serviceStatus: { type: String, trim: true, maxlength: 40, default: 'pending' },
    paymentStatus: { type: String, trim: true, maxlength: 40, default: 'pending' },
    nextAction: { type: String, trim: true, maxlength: 160, default: '' },
    targetNav: { type: String, trim: true, maxlength: 60, default: 'Dashboard' },
    targetTab: { type: String, trim: true, maxlength: 60, default: '' },
    readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
)

staffNotificationSchema.index({ hospital: 1, createdAt: -1 })
staffNotificationSchema.index({ hospital: 1, recipientUser: 1, createdAt: -1 })

module.exports =
  mongoose.models.StaffNotification || mongoose.model('StaffNotification', staffNotificationSchema)

