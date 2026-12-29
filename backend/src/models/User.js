const mongoose = require('mongoose')
const bcrypt = require('bcryptjs')
const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, trim: true, lowercase: true, unique: true, index: true },
  mobile: { type: String, trim: true, maxlength: 24, default: '' },
  whatsappNumber: { type: String, trim: true, maxlength: 24, default: '' },
  whatsappCountryCode: { type: String, trim: true, maxlength: 8, default: '+91' },
  whatsappVerified: { type: Boolean, default: false },
  whatsappVerifiedAt: { type: Date, default: null },
  whatsappOptOut: { type: Boolean, default: false },
  preferredLanguage: { type: String, enum: ['en', 'hi', 'mr', 'gu', 'te'], default: 'en' },
  jobTitle: { type: String, trim: true, maxlength: 100, default: '' },
  employeeId: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
  doctorProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null },
  reportingManager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  employmentStatus: { type: String, enum: ['active', 'suspended', 'terminated', 'on_leave'], default: 'active' },
  joiningDate: { type: Date, default: null },
  qualifications: { type: String, trim: true, maxlength: 300, default: '' },
  departmentHistory: [{
    fromDepartment: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    toDepartment: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    fromRole: { type: String, default: '' },
    toRole: { type: String, default: '' },
    fromJobTitle: { type: String, default: '' },
    toJobTitle: { type: String, default: '' },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    changedAt: { type: Date, default: Date.now },
  }],
  customRole: { type: mongoose.Schema.Types.ObjectId, ref: 'CustomRole', default: null, index: true },
  permissionOverrides: { allow: { type: [String], default: [] }, deny: { type: [String], default: [] } },
  authVersion: { type: Number, default: 0 },
  password: { type: String, required: true, select: false, minlength: 10 },
  role: { type: String, required: true, enum: ['super_admin', 'hospital_admin', 'doctor', 'receptionist', 'accountant', 'lab_staff', 'pharmacist', 'ward_manager', 'inventory_manager', 'hr_manager', 'nursing_staff'], index: true },
  assignedWardCategories: { type: [String], default: [] },
  assignedRooms: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Room' }],
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null, index: true },
  customPermissions: { type: [String], default: [] }, isActive: { type: Boolean, default: true, index: true },
  mustChangePassword: { type: Boolean, default: false },
  failedLoginAttempts: { type: Number, default: 0, select: false }, lockUntil: { type: Date, default: null, select: false }, lastLoginAt: Date,
}, { timestamps: true })
userSchema.index({ hospital: 1, role: 1 })
userSchema.index({ hospital: 1, employeeId: 1 }, { unique: true, partialFilterExpression: { employeeId: { $type: 'string', $gt: '' } } })
userSchema.methods.verifyPassword = function (candidate) { return bcrypt.compare(candidate, this.password) }
userSchema.statics.hashPassword = function (password) { return bcrypt.hash(password, 12) }
module.exports = mongoose.models.User || mongoose.model('User', userSchema)
