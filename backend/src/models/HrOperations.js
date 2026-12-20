const mongoose = require('mongoose')
const { Schema } = mongoose

const tenant = { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true }

const shiftSchema = new Schema({
  hospital: tenant,
  name: { type: String, required: true, trim: true, maxlength: 80 },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
  startTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  endTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  crossesMidnight: { type: Boolean, default: false },
  graceMinutes: { type: Number, min: 0, max: 120, default: 15 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
shiftSchema.index({ hospital: 1, code: 1 }, { unique: true })

const dutyAssignmentSchema = new Schema({
  hospital: tenant,
  employee: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  department: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
  shift: { type: Schema.Types.ObjectId, ref: 'ShiftDefinition', required: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, index: true },
  startAt: { type: Date, required: true, index: true },
  endAt: { type: Date, required: true, index: true },
  wardCategory: { type: String, trim: true, default: '' },
  room: { type: Schema.Types.ObjectId, ref: 'Room', default: null },
  taskTitle: { type: String, trim: true, maxlength: 200, default: '' },
  taskDescription: { type: String, trim: true, maxlength: 1000, default: '' },
  recurrenceRule: { type: String, enum: ['none', 'daily', 'weekly', 'weekdays'], default: 'none' },
  recurrenceGroupId: { type: String, trim: true, maxlength: 80, default: '' },
  status: { type: String, enum: ['scheduled', 'completed', 'cancelled', 'on_leave_conflict'], default: 'scheduled', index: true },
  notes: { type: String, trim: true, maxlength: 500, default: '' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })
dutyAssignmentSchema.index({ hospital: 1, employee: 1, date: 1 })

const attendanceSchema = new Schema({
  hospital: tenant,
  employee: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  dutyAssignment: { type: Schema.Types.ObjectId, ref: 'DutyAssignment', default: null },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, index: true },
  checkInAt: { type: Date, default: null },
  checkOutAt: { type: Date, default: null },
  status: { type: String, enum: ['present', 'late', 'absent', 'on_leave', 'scheduled_off', 'incomplete'], default: 'present', index: true },
  notes: { type: String, trim: true, maxlength: 500, default: '' },
  corrections: [{
    correctedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    previousStatus: String,
    previousCheckInAt: Date,
    previousCheckOutAt: Date,
    correctedAt: { type: Date, default: Date.now },
  }],
}, { timestamps: true })
attendanceSchema.index({ hospital: 1, employee: 1, date: 1 })
attendanceSchema.index({ hospital: 1, employee: 1 }, { unique: true, partialFilterExpression: { checkOutAt: null, checkInAt: { $type: 'date' } } })

const leaveSchema = new Schema({
  hospital: tenant,
  employee: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  doctor: { type: Schema.Types.ObjectId, ref: 'Doctor', default: null },
  leaveType: { type: String, enum: ['casual', 'sick', 'earned', 'emergency', 'unpaid'], default: 'casual' },
  startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled', 'withdrawn'], default: 'pending', index: true },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
  reviewReason: { type: String, trim: true, maxlength: 500, default: '' },
  affectedAppointmentsCount: { type: Number, default: 0 },
}, { timestamps: true })
leaveSchema.index({ hospital: 1, employee: 1, startDate: 1, endDate: 1 })

const internalTaskSchema = new Schema({
  hospital: tenant,
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  department: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },
  dueAt: { type: Date, default: null },
  status: { type: String, enum: ['pending', 'in_progress', 'completed', 'overdue'], default: 'pending', index: true },
  linkedResourceType: { type: String, trim: true, maxlength: 60, default: '' },
  linkedResourceId: { type: String, trim: true, maxlength: 80, default: '' },
  acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  acknowledgedAt: { type: Date, default: null },
  completedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  completedAt: { type: Date, default: null },
  history: [{
    action: String,
    actor: { type: Schema.Types.ObjectId, ref: 'User' },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    at: { type: Date, default: Date.now },
  }],
}, { timestamps: true })
internalTaskSchema.index({ hospital: 1, assignedTo: 1, status: 1 })

const ShiftDefinition = mongoose.models.ShiftDefinition || mongoose.model('ShiftDefinition', shiftSchema)
const DutyAssignment = mongoose.models.DutyAssignment || mongoose.model('DutyAssignment', dutyAssignmentSchema)
const AttendanceRecord = mongoose.models.AttendanceRecord || mongoose.model('AttendanceRecord', attendanceSchema)
const LeaveRequest = mongoose.models.LeaveRequest || mongoose.model('LeaveRequest', leaveSchema)
const InternalTask = mongoose.models.InternalTask || mongoose.model('InternalTask', internalTaskSchema)

module.exports = { ShiftDefinition, DutyAssignment, AttendanceRecord, LeaveRequest, InternalTask }

