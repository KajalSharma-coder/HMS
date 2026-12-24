const { Router } = require('express')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const User = require('../models/User')
const Doctor = require('../models/Doctor')
const Department = require('../models/Department')
const Hospital = require('../models/Hospital')
const Appointment = require('../models/Appointment')
const StaffNotification = require('../models/StaffNotification')
const Announcement = require('../models/Announcement')
const { ShiftDefinition, DutyAssignment, AttendanceRecord, LeaveRequest, InternalTask } = require('../models/HrOperations')
const { protect, requireAnyPermission, publicUser } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const { recordAudit } = require('../utils/audit')
const { notifyStaff } = require('../services/staffNotifications')
const { deliverAnnouncement } = require('../services/announcements')

const router = Router()
router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'hr' }))

function validId(v) { return mongoose.isValidObjectId(v) }

function expandDates(startDate, endDate) {
  const out = []
  let cur = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(`${endDate}T00:00:00Z`)
  while (cur <= end && out.length < 60) {
    out.push(cur.toISOString().slice(0, 10))
    cur = new Date(cur.getTime() + 86400000)
  }
  return out
}

const { localInstant } = require('../utils/timezone')

function shiftWindow(dateStr, startTime, endTime, crossesMidnight, timezone = 'Asia/Kolkata') {
  const startAt = localInstant(dateStr, startTime, timezone)
  const endBase = localInstant(dateStr, endTime, timezone)
  const endAt = (crossesMidnight || endTime <= startTime) ? new Date(endBase.getTime() + 86400000) : endBase
  return { startAt, endAt }
}

function localToday(timezone = 'Asia/Kolkata') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

// ---------- SELF-SERVICE (Any authenticated active hospital employee) ----------

router.get('/me/workspace', async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital?._id || req.user.hospital
    if (!hospitalId) return res.status(400).json({ success: false, message: 'Hospital workspace required' })
    const hospital = await Hospital.findById(hospitalId).select('settings.timezone').lean()
    const today = localToday(hospital?.settings?.timezone)
    const userDeptId = req.user.department?._id || req.user.department || null
    const [duties, previousDuties, todayAttendance, attendanceHistory, leaves, tasks, personalNotifications, announcements] = await Promise.all([
      DutyAssignment.find({ hospital: hospitalId, employee: req.user._id, date: { $gte: today }, status: { $ne: 'cancelled' } }).populate('shift', 'name code startTime endTime crossesMidnight').populate('department', 'name').sort({ date: 1, startAt: 1 }).limit(30).lean(),
      DutyAssignment.find({ hospital: hospitalId, employee: req.user._id, date: { $lt: today } }).populate('shift', 'name code startTime endTime crossesMidnight').populate('department', 'name').sort({ date: -1, startAt: -1 }).limit(20).lean(),
      AttendanceRecord.findOne({ hospital: hospitalId, employee: req.user._id, date: today }).sort({ createdAt: -1 }).lean(),
      AttendanceRecord.find({ hospital: hospitalId, employee: req.user._id }).sort({ date: -1, createdAt: -1 }).limit(30).lean(),
      LeaveRequest.find({ hospital: hospitalId, employee: req.user._id }).sort({ createdAt: -1 }).limit(30).lean(),
      InternalTask.find({ hospital: hospitalId, assignedTo: req.user._id }).sort({ dueAt: 1, createdAt: -1 }).limit(30).lean(),
      StaffNotification.find({
        hospital: hospitalId,
        $or: [
          { recipientUser: req.user._id },
          { isAnnouncement: true, $or: [{ targetRoles: req.user.role }, { targetRoles: { $size: 0 } }] },
        ],
      }).sort({ createdAt: -1 }).limit(30).lean(),
      Announcement.find({
        hospital: hospitalId,
        $or: [
          { targetType: 'all' },
          { targetType: 'roles', targetRoles: req.user.role },
          ...(userDeptId ? [{ targetType: 'departments', targetDepartments: userDeptId }] : []),
          { targetType: 'employees', targetEmployees: req.user._id },
        ],
      }).sort({ createdAt: -1 }).limit(20).lean(),
    ])
    const todayDuty = duties.find((d) => d.date === today) || null
    return res.json({ success: true, data: { profile: publicUser(req.user), today, todayDuty, duties, previousWorkHistory: previousDuties, todayAttendance, attendanceHistory, leaves, tasks, personalNotifications, announcements } })
  } catch (e) { return next(e) }
})

router.patch('/me/profile', [
  body('mobile').optional({ values: 'falsy' }).matches(/^[+\d][\d\s().-]{6,22}$/),
  body('qualifications').optional().trim().isLength({ max: 300 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid profile details' })
    const user = await User.findById(req.user._id).populate('hospital', 'name code isActive settings.modules').populate('customRole')
    if (req.body.mobile !== undefined) user.mobile = req.body.mobile
    if (req.body.qualifications !== undefined) user.qualifications = req.body.qualifications
    await user.save()
    return res.json({ success: true, data: { profile: publicUser(user) } })
  } catch (e) { return next(e) }
})

router.post('/me/attendance/check-in', async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital?._id || req.user.hospital
    if (!hospitalId) return res.status(400).json({ success: false, message: 'Hospital workspace required' })
    const open = await AttendanceRecord.findOne({ hospital: hospitalId, employee: req.user._id, checkOutAt: null, checkInAt: { $ne: null } })
    if (open) return res.status(409).json({ success: false, message: 'You already have an active check-in' })
    const hospital = await Hospital.findById(hospitalId).select('settings.timezone').lean()
    const today = localToday(hospital?.settings?.timezone)
    const duty = await DutyAssignment.findOne({ hospital: hospitalId, employee: req.user._id, date: today, status: 'scheduled' }).populate('shift').lean()
    const now = new Date()
    let status = 'present'
    if (duty?.shift) {
      const graceMs = (duty.shift.graceMinutes || 15) * 60_000
      if (now.getTime() > new Date(duty.startAt).getTime() + graceMs) status = 'late'
    }
    const record = await AttendanceRecord.create({
      hospital: hospitalId,
      employee: req.user._id,
      dutyAssignment: duty?._id || null,
      date: today,
      checkInAt: now,
      status,
      notes: String(req.body?.notes || '').trim().slice(0, 500),
    })
    await recordAudit(req, { action: 'hr.attendance.check_in', hospital: hospitalId, resource: 'AttendanceRecord', resourceId: record._id })
    return res.status(201).json({ success: true, data: { attendance: record } })
  } catch (e) { return next(e) }
})

router.post('/me/attendance/check-out', async (req, res, next) => {
  try {
    const hospitalId = req.user.hospital?._id || req.user.hospital
    if (!hospitalId) return res.status(400).json({ success: false, message: 'Hospital workspace required' })
    const open = await AttendanceRecord.findOne({ hospital: hospitalId, employee: req.user._id, checkOutAt: null, checkInAt: { $ne: null } }).sort({ checkInAt: -1 })
    if (!open) return res.status(409).json({ success: false, message: 'No active check-in found to check out' })
    const now = new Date()
    if (now < open.checkInAt) return res.status(409).json({ success: false, message: 'Check-out time cannot be earlier than check-in' })
    open.checkOutAt = now
    await open.save()
    await recordAudit(req, { action: 'hr.attendance.check_out', hospital: hospitalId, resource: 'AttendanceRecord', resourceId: open._id })
    return res.json({ success: true, data: { attendance: open } })
  } catch (e) { return next(e) }
})

router.post('/me/leaves', [
  body('startDate').matches(/^\d{4}-\d{2}-\d{2}$/),
  body('endDate').matches(/^\d{4}-\d{2}-\d{2}$/),
  body('reason').trim().isLength({ min: 3, max: 1000 }),
  body('leaveType').optional().isIn(['casual', 'sick', 'earned', 'emergency', 'unpaid']),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter valid leave dates and reason' })
    const hospitalId = req.user.hospital?._id || req.user.hospital
    if (!hospitalId) return res.status(400).json({ success: false, message: 'Hospital workspace required' })
    if (req.body.endDate < req.body.startDate) return res.status(400).json({ success: false, message: 'End date must be on or after start date' })
    const overlap = await LeaveRequest.exists({
      hospital: hospitalId,
      employee: req.user._id,
      status: { $in: ['pending', 'approved'] },
      startDate: { $lte: req.body.endDate },
      endDate: { $gte: req.body.startDate },
    })
    if (overlap) return res.status(409).json({ success: false, message: 'An overlapping pending or approved leave request already exists' })
    const leave = await LeaveRequest.create({
      hospital: hospitalId,
      employee: req.user._id,
      doctor: req.user.doctorProfileId || null,
      leaveType: req.body.leaveType || 'casual',
      startDate: req.body.startDate,
      endDate: req.body.endDate,
      reason: req.body.reason.trim(),
    })
    void notifyStaff({
      hospitalId,
      targetRoles: ['hr_manager', 'hospital_admin'],
      requiredPermission: 'leaves:approve',
      serviceType: 'hr',
      referenceId: String(leave._id),
      title: `Leave request (${req.user.name})`,
      message: `${req.user.name} requested ${leave.leaveType} leave (${leave.startDate} to ${leave.endDate})`,
      nextAction: 'Review leave request',
      targetNav: 'HR & Duty Roster',
      targetTab: 'Leave Approvals',
    })
    return res.status(201).json({ success: true, data: { leave } })
  } catch (e) { return next(e) }
})

router.patch('/me/leaves/:id/withdraw', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid leave id' })
    const hospitalId = req.user.hospital?._id || req.user.hospital
    const leave = await LeaveRequest.findOne({ _id: req.params.id, hospital: hospitalId, employee: req.user._id, status: { $in: ['pending', 'approved'] } })
    if (!leave) return res.status(404).json({ success: false, message: 'Withdrawable leave request not found' })
    const wasApproved = leave.status === 'approved'
    leave.status = 'withdrawn'
    await leave.save()
    if (wasApproved) {
      await DutyAssignment.updateMany({ hospital: hospitalId, employee: leave.employee, date: { $gte: leave.startDate, $lte: leave.endDate }, status: 'on_leave_conflict' }, { $set: { status: 'scheduled' } })
      if (leave.doctor) {
        const otherApproved = await LeaveRequest.find({ hospital: hospitalId, doctor: leave.doctor, status: 'approved', _id: { $ne: leave._id } }).lean()
        const keepDates = new Set(otherApproved.flatMap(l => expandDates(l.startDate, l.endDate)))
        const removeDates = expandDates(leave.startDate, leave.endDate).filter(d => !keepDates.has(d))
        if (removeDates.length) {
          await Doctor.updateOne({ _id: leave.doctor, hospital: hospitalId }, { $pull: { leaveDates: { $in: removeDates } } })
        }
      }
    }
    return res.json({ success: true, data: { leave } })
  } catch (e) { return next(e) }
})

// ---------- SHIFTS & DUTY ROSTERS ----------

router.get('/shifts', requireAnyPermission('shifts:view', 'hr:view', 'dashboard:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const shifts = await ShiftDefinition.find({ hospital: scope.hospitalId, isActive: true }).sort({ startTime: 1 }).lean()
    return res.json({ success: true, data: { shifts } })
  } catch (e) { return next(e) }
})

router.post('/shifts', requireAnyPermission('shifts:manage', 'hr:manage'), [
  body('name').trim().isLength({ min: 2, max: 80 }),
  body('code').trim().isLength({ min: 2, max: 20 }),
  body('startTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('endTime').matches(/^([01]\d|2[0-3]):[0-5]\d$/),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter valid shift details' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const crossesMidnight = req.body.endTime <= req.body.startTime
    const shift = await ShiftDefinition.create({
      hospital: scope.hospitalId,
      name: req.body.name.trim(),
      code: req.body.code.trim().toUpperCase(),
      startTime: req.body.startTime,
      endTime: req.body.endTime,
      crossesMidnight,
      graceMinutes: Number.isFinite(Number(req.body.graceMinutes)) ? Number(req.body.graceMinutes) : 15,
    })
    return res.status(201).json({ success: true, data: { shift } })
  } catch (e) { if (e.code === 11000) return res.status(409).json({ success: false, message: 'Shift code already exists' }); return next(e) }
})

router.get('/roster', requireAnyPermission('shifts:view', 'hr:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.date) filter.date = String(req.query.date)
    if (req.query.employee && validId(req.query.employee)) filter.employee = req.query.employee
    if (req.query.department && validId(req.query.department)) filter.department = req.query.department
    const duties = await DutyAssignment.find(filter)
      .populate('employee', 'name employeeId role jobTitle isActive')
      .populate('department', 'name')
      .populate('shift', 'name code startTime endTime crossesMidnight')
      .sort({ date: 1, startAt: 1 })
      .limit(200)
      .lean()
    return res.json({ success: true, data: { duties } })
  } catch (e) { return next(e) }
})

function buildRecurringDates(startDate, recurrenceRule, recurrenceEndDate) {
  if (!recurrenceRule || recurrenceRule === 'none' || !recurrenceEndDate || recurrenceEndDate < startDate) {
    return [startDate]
  }
  const dates = []
  let cur = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(`${recurrenceEndDate}T00:00:00Z`)
  while (cur <= end && dates.length < 31) {
    const day = cur.getUTCDay()
    const iso = cur.toISOString().slice(0, 10)
    if (recurrenceRule === 'daily') dates.push(iso)
    else if (recurrenceRule === 'weekdays' && day >= 1 && day <= 5) dates.push(iso)
    else if (recurrenceRule === 'weekly' && dates.length === 0 ? true : (recurrenceRule === 'weekly' && Math.round((cur - new Date(`${startDate}T00:00:00Z`)) / 86400000) % 7 === 0)) dates.push(iso)
    cur = new Date(cur.getTime() + 86400000)
  }
  return dates.length ? dates : [startDate]
}

router.post('/roster', requireAnyPermission('shifts:manage', 'hr:manage'), [
  body('employeeId').isMongoId(),
  body('shiftId').isMongoId(),
  body('date').matches(/^\d{4}-\d{2}-\d{2}$/),
  body('recurrenceRule').optional().isIn(['none', 'daily', 'weekly', 'weekdays']),
  body('recurrenceEndDate').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Select employee, shift, and date' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const [employee, shift] = await Promise.all([
      User.findOne({ _id: req.body.employeeId, hospital: scope.hospitalId }),
      ShiftDefinition.findOne({ _id: req.body.shiftId, hospital: scope.hospitalId, isActive: true }),
    ])
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found in this hospital' })
    if (!employee.isActive || employee.employmentStatus === 'suspended' || employee.employmentStatus === 'terminated') {
      return res.status(409).json({ success: false, message: 'Cannot assign duties to inactive or suspended employees' })
    }
    if (!shift) return res.status(404).json({ success: false, message: 'Active shift not found' })

    const rule = req.body.recurrenceRule || 'none'
    const dates = buildRecurringDates(req.body.date, rule, req.body.recurrenceEndDate)
    const recurrenceGroupId = dates.length > 1 ? `REC-${crypto.randomUUID().slice(0, 8)}` : ''

    for (const d of dates) {
      const { startAt, endAt } = shiftWindow(d, shift.startTime, shift.endTime, shift.crossesMidnight)
      const overlap = await DutyAssignment.exists({
        hospital: scope.hospitalId,
        employee: employee._id,
        status: { $ne: 'cancelled' },
        startAt: { $lt: endAt },
        endAt: { $gt: startAt },
      })
      if (overlap) return res.status(409).json({ success: false, message: `Conflicting or overlapping shift assignment exists for this employee on ${d}` })
    }

    const createdDuties = []
    for (const d of dates) {
      const { startAt, endAt } = shiftWindow(d, shift.startTime, shift.endTime, shift.crossesMidnight)
      const onLeave = await LeaveRequest.exists({
        hospital: scope.hospitalId,
        employee: employee._id,
        status: 'approved',
        startDate: { $lte: d },
        endDate: { $gte: d },
      })
      const duty = await DutyAssignment.create({
        hospital: scope.hospitalId,
        employee: employee._id,
        department: validId(req.body.department) ? req.body.department : (employee.department || null),
        shift: shift._id,
        date: d,
        startAt,
        endAt,
        wardCategory: String(req.body.wardCategory || '').trim(),
        room: validId(req.body.room) ? req.body.room : null,
        taskTitle: String(req.body.taskTitle || '').trim().slice(0, 200),
        taskDescription: String(req.body.taskDescription || '').trim().slice(0, 1000),
        recurrenceRule: rule,
        recurrenceGroupId,
        status: onLeave ? 'on_leave_conflict' : 'scheduled',
        notes: String(req.body.notes || '').trim(),
        createdBy: req.user._id,
      })
      createdDuties.push(duty)
    }

    if (employee.role === 'nursing_staff' && req.body.wardCategory && !employee.assignedWardCategories.includes(String(req.body.wardCategory).trim())) {
      employee.assignedWardCategories.push(String(req.body.wardCategory).trim())
      await employee.save()
    }
    const firstDuty = createdDuties[0]
    void notifyStaff({
      hospitalId: scope.hospitalId,
      recipientUser: employee._id,
      serviceType: 'hr',
      referenceId: String(firstDuty._id),
      title: createdDuties.length > 1 ? `Recurring shifts assigned (${shift.name})` : `Shift assigned (${shift.name})`,
      message: createdDuties.length > 1
        ? `Assigned ${shift.name} (${shift.startTime}-${shift.endTime}) for ${createdDuties.length} dates starting ${firstDuty.date}`
        : `Assigned ${shift.name} (${shift.startTime}-${shift.endTime}) on ${firstDuty.date}`,
      nextAction: 'View My Workspace',
      targetNav: 'My Workspace',
    })
    const { notifyEvent } = require('../services/notifications')
    void notifyEvent({
      hospitalId: scope.hospitalId,
      staffUserId: employee._id,
      eventType: 'duty_assigned',
      referenceId: String(firstDuty._id),
      idempotencyKey: `duty:${firstDuty._id}:assigned`,
      variables: {
        date: firstDuty.date,
        time: `${shift.startTime}-${shift.endTime}`,
        serviceName: shift.name,
      },
    })
    return res.status(201).json({ success: true, data: { duty: firstDuty, duties: createdDuties } })
  } catch (e) { return next(e) }
})

router.patch('/roster/:id', requireAnyPermission('shifts:manage', 'hr:manage'), async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid duty assignment id' })
    const scope = await resolveHospital(req, req.body?.hospital || req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const duty = await DutyAssignment.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!duty) return res.status(404).json({ success: false, message: 'Duty assignment not found' })

    const nextEmployeeId = validId(req.body.employeeId) ? req.body.employeeId : duty.employee
    const nextShiftId = validId(req.body.shiftId) ? req.body.shiftId : duty.shift
    const nextDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.date || '')) ? req.body.date : duty.date
    const nextStatus = ['scheduled', 'completed', 'cancelled', 'on_leave_conflict'].includes(req.body.status) ? req.body.status : duty.status

    const [employee, shift] = await Promise.all([
      User.findOne({ _id: nextEmployeeId, hospital: scope.hospitalId }),
      ShiftDefinition.findOne({ _id: nextShiftId, hospital: scope.hospitalId }),
    ])
    if (!employee || !shift) return res.status(404).json({ success: false, message: 'Employee or shift not found' })

    const { startAt, endAt } = shiftWindow(nextDate, shift.startTime, shift.endTime, shift.crossesMidnight)
    if (nextStatus !== 'cancelled') {
      const overlap = await DutyAssignment.exists({
        _id: { $ne: duty._id },
        hospital: scope.hospitalId,
        employee: employee._id,
        status: { $ne: 'cancelled' },
        startAt: { $lt: endAt },
        endAt: { $gt: startAt },
      })
      if (overlap) return res.status(409).json({ success: false, message: 'Conflicting or overlapping shift assignment exists for this employee' })
    }

    duty.employee = employee._id
    duty.shift = shift._id
    duty.date = nextDate
    duty.startAt = startAt
    duty.endAt = endAt
    duty.status = nextStatus
    if (req.body.department !== undefined) duty.department = validId(req.body.department) ? req.body.department : null
    if (req.body.wardCategory !== undefined) duty.wardCategory = String(req.body.wardCategory || '').trim()
    if (req.body.taskTitle !== undefined) duty.taskTitle = String(req.body.taskTitle || '').trim().slice(0, 200)
    if (req.body.taskDescription !== undefined) duty.taskDescription = String(req.body.taskDescription || '').trim().slice(0, 1000)
    if (req.body.notes !== undefined) duty.notes = String(req.body.notes || '').trim().slice(0, 500)
    duty.updatedBy = req.user._id
    await duty.save()

    void notifyStaff({
      hospitalId: scope.hospitalId,
      recipientUser: employee._id,
      serviceType: 'hr',
      referenceId: String(duty._id),
      title: nextStatus === 'cancelled' ? `Duty cancelled (${shift.name})` : `Duty updated (${shift.name})`,
      message: nextStatus === 'cancelled'
        ? `Your ${shift.name} duty on ${duty.date} was cancelled.`
        : `Your duty on ${duty.date} (${shift.startTime}-${shift.endTime}) was updated.`,
      nextAction: 'View My Workspace',
      targetNav: 'My Workspace',
    })
    const { notifyEvent } = require('../services/notifications')
    void notifyEvent({
      hospitalId: scope.hospitalId,
      staffUserId: employee._id,
      eventType: 'duty_updated',
      referenceId: String(duty._id),
      idempotencyKey: `duty:${duty._id}:updated:${duty.updatedAt?.getTime() || Date.now()}`,
      variables: {
        date: duty.date,
        time: `${shift.startTime}-${shift.endTime}`,
        status: nextStatus,
      },
    })
    await recordAudit(req, { action: nextStatus === 'cancelled' ? 'hr.duty.cancelled' : 'hr.duty.updated', hospital: scope.hospitalId, resource: 'DutyAssignment', resourceId: duty._id })
    return res.json({ success: true, data: { duty } })
  } catch (e) { return next(e) }
})

// ---------- ATTENDANCE MANAGEMENT ----------

router.get('/attendance', requireAnyPermission('attendance:view', 'hr:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.date) filter.date = String(req.query.date)
    if (req.query.employee && validId(req.query.employee)) filter.employee = req.query.employee
    const records = await AttendanceRecord.find(filter).populate('employee', 'name employeeId role').sort({ date: -1, createdAt: -1 }).limit(200).lean()
    return res.json({ success: true, data: { records } })
  } catch (e) { return next(e) }
})

router.patch('/attendance/:id/correct', requireAnyPermission('attendance:manage', 'hr:manage'), [
  body('status').isIn(['present', 'late', 'absent', 'on_leave', 'scheduled_off', 'incomplete']),
  body('reason').trim().isLength({ min: 3, max: 500 }),
], async (req, res, next) => {
  try {
    if (!validId(req.params.id) || !validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Valid attendance ID, status, and reason are required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const record = await AttendanceRecord.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!record) return res.status(404).json({ success: false, message: 'Attendance record not found' })
    record.corrections.push({
      correctedBy: req.user._id,
      reason: req.body.reason.trim(),
      previousStatus: record.status,
      previousCheckInAt: record.checkInAt,
      previousCheckOutAt: record.checkOutAt,
      correctedAt: new Date(),
    })
    record.status = req.body.status
    if (req.body.checkInAt) record.checkInAt = new Date(req.body.checkInAt)
    if (req.body.checkOutAt) record.checkOutAt = new Date(req.body.checkOutAt)
    await record.save()
    await recordAudit(req, { action: 'hr.attendance.corrected', hospital: scope.hospitalId, resource: 'AttendanceRecord', resourceId: record._id })
    return res.json({ success: true, data: { attendance: record } })
  } catch (e) { return next(e) }
})

// ---------- LEAVE APPROVALS & DOCTOR AVAILABILITY INTEGRATION ----------

router.get('/leaves', requireAnyPermission('leaves:view', 'hr:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.status) filter.status = String(req.query.status)
    const leaves = await LeaveRequest.find(filter).populate('employee', 'name employeeId role department').populate('reviewedBy', 'name').sort({ createdAt: -1 }).limit(200).lean()
    return res.json({ success: true, data: { leaves } })
  } catch (e) { return next(e) }
})

router.patch('/leaves/:id/review', requireAnyPermission('leaves:approve', 'hr:manage'), [
  body('decision').isIn(['approved', 'rejected']),
  body('reviewReason').optional().trim().isLength({ max: 500 }),
], async (req, res, next) => {
  try {
    if (!validId(req.params.id) || !validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid leave review payload' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    if (req.body.decision === 'rejected' && !String(req.body.reviewReason || '').trim()) {
      return res.status(400).json({ success: false, message: 'A rejection reason is required' })
    }
    const leave = await LeaveRequest.findOne({ _id: req.params.id, hospital: scope.hospitalId, status: 'pending' }).populate('employee', 'name')
    if (!leave) return res.status(404).json({ success: false, message: 'Pending leave request not found' })

    leave.status = req.body.decision
    leave.reviewedBy = req.user._id
    leave.reviewedAt = new Date()
    leave.reviewReason = String(req.body.reviewReason || '').trim()

    if (req.body.decision === 'approved') {
      await DutyAssignment.updateMany(
        { hospital: scope.hospitalId, employee: leave.employee._id, date: { $gte: leave.startDate, $lte: leave.endDate }, status: 'scheduled' },
        { $set: { status: 'on_leave_conflict' } }
      )
      if (leave.doctor) {
        const dates = expandDates(leave.startDate, leave.endDate)
        await Doctor.updateOne({ _id: leave.doctor, hospital: scope.hospitalId }, { $addToSet: { leaveDates: { $each: dates } } })
        const startInstant = new Date(`${leave.startDate}T00:00:00.000Z`)
        const endInstant = new Date(`${leave.endDate}T23:59:59.999Z`)
        const affected = await Appointment.countDocuments({ hospital: scope.hospitalId, doctor: leave.doctor, bookingStatus: { $in: ['pending', 'confirmed'] }, appointmentDate: { $gte: startInstant, $lte: endInstant } })
        leave.affectedAppointmentsCount = affected
        if (affected > 0) {
          void notifyStaff({
            hospitalId: scope.hospitalId,
            targetRoles: ['receptionist', 'hospital_admin'],
            requiredPermission: 'appointments:edit',
            serviceType: 'appointment',
            referenceId: String(leave._id),
            title: `Doctor leave impacts ${affected} appointment(s)`,
            message: `${leave.employee.name} leave (${leave.startDate} to ${leave.endDate}) affects ${affected} booked appointment(s). Review & reschedule.`,
            nextAction: 'Reschedule affected appointments',
            targetNav: 'Appointments',
          })
        }
      }
    }
    await leave.save()
    void notifyStaff({
      hospitalId: scope.hospitalId,
      recipientUser: leave.employee._id,
      serviceType: 'hr',
      referenceId: String(leave._id),
      title: `Leave ${leave.status}`,
      message: `Your leave request (${leave.startDate} to ${leave.endDate}) was ${leave.status}.`,
      nextAction: 'View My Workspace',
      targetNav: 'My Workspace',
    })
    const { notifyEvent } = require('../services/notifications')
    void notifyEvent({
      hospitalId: scope.hospitalId,
      staffUserId: leave.employee._id,
      eventType: 'leave_status',
      referenceId: String(leave._id),
      idempotencyKey: `leave:${leave._id}:${leave.status}`,
      variables: {
        date: `${leave.startDate} to ${leave.endDate}`,
        status: leave.status,
      },
    })
    await recordAudit(req, { action: `hr.leave.${leave.status}`, hospital: scope.hospitalId, resource: 'LeaveRequest', resourceId: leave._id })
    return res.json({ success: true, data: { leave } })
  } catch (e) { return next(e) }
})

// ---------- INTERNAL TASKS & ANNOUNCEMENTS ----------

router.get('/tasks', requireAnyPermission('tasks:view', 'hr:view', 'dashboard:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.mine === 'true') filter.assignedTo = req.user._id
    if (req.query.status) filter.status = String(req.query.status)
    const tasks = await InternalTask.find(filter).populate('assignedTo createdBy', 'name employeeId role').populate('department', 'name').sort({ createdAt: -1 }).limit(100).lean()
    return res.json({ success: true, data: { tasks } })
  } catch (e) { return next(e) }
})

router.post('/tasks', requireAnyPermission('tasks:manage', 'hr:manage'), [body('title').trim().isLength({ min: 2, max: 200 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Task title is required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    let assignedTo = null
    if (req.body.assignedTo && validId(req.body.assignedTo)) {
      const emp = await User.findOne({ _id: req.body.assignedTo, hospital: scope.hospitalId, isActive: true }).select('_id name')
      if (!emp) return res.status(404).json({ success: false, message: 'Assigned employee not found in this hospital' })
      assignedTo = emp._id
    }
    const task = await InternalTask.create({
      hospital: scope.hospitalId,
      title: req.body.title.trim(),
      description: String(req.body.description || '').trim(),
      department: validId(req.body.department) ? req.body.department : null,
      assignedTo,
      createdBy: req.user._id,
      priority: ['low', 'medium', 'high', 'urgent'].includes(req.body.priority) ? req.body.priority : 'medium',
      dueAt: req.body.dueAt ? new Date(req.body.dueAt) : null,
      linkedResourceType: String(req.body.linkedResourceType || '').trim(),
      linkedResourceId: String(req.body.linkedResourceId || '').trim(),
      history: [{ action: 'created', actor: req.user._id, note: 'Task created' }],
    })
    if (assignedTo) {
      void notifyStaff({
        hospitalId: scope.hospitalId,
        recipientUser: assignedTo,
        serviceType: 'task',
        referenceId: String(task._id),
        title: `New task: ${task.title}`,
        message: task.description || `Priority: ${task.priority}`,
        nextAction: 'Acknowledge task',
        targetNav: 'My Workspace',
      })
      const { notifyEvent } = require('../services/notifications')
      void notifyEvent({
        hospitalId: scope.hospitalId,
        staffUserId: assignedTo,
        eventType: 'task_assigned',
        referenceId: String(task._id),
        idempotencyKey: `task:${task._id}:assigned`,
        variables: {
          serviceName: task.title,
          date: task.dueAt ? task.dueAt.toISOString().slice(0, 10) : 'As scheduled',
        },
      })
    }
    return res.status(201).json({ success: true, data: { task } })
  } catch (e) { return next(e) }
})

router.patch('/tasks/:id/status', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid task id' })
    const hospitalId = req.user.hospital?._id || req.user.hospital
    const task = await InternalTask.findOne({ _id: req.params.id, hospital: hospitalId })
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' })
    const isAdminOrHr = ['hospital_admin', 'super_admin', 'hr_manager'].includes(req.user.role)
    if (!isAdminOrHr && String(task.assignedTo) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'You can only update your own assigned tasks' })
    }
    if (req.body.action === 'acknowledge') {
      task.acknowledgedBy = req.user._id
      task.acknowledgedAt = new Date()
      if (task.status === 'pending') task.status = 'in_progress'
      task.history.push({ action: 'acknowledged', actor: req.user._id, note: 'Task acknowledged' })
    } else if (['pending', 'in_progress', 'completed', 'overdue'].includes(req.body.status)) {
      task.status = req.body.status
      if (req.body.status === 'completed') { task.completedBy = req.user._id; task.completedAt = new Date() }
      task.history.push({ action: `status.${req.body.status}`, actor: req.user._id, note: String(req.body.note || '').trim() })
    }
    await task.save()
    return res.json({ success: true, data: { task } })
  } catch (e) { return next(e) }
})

router.get('/announcements', requireAnyPermission('announcements:manage', 'hr:manage', 'dashboard:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const announcements = await Announcement.find({ hospital: scope.hospitalId }).populate('createdBy', 'name role').sort({ createdAt: -1 }).limit(50).lean()
    return res.json({ success: true, data: { announcements } })
  } catch (e) { return next(e) }
})

router.post('/announcements', requireAnyPermission('announcements:manage', 'hr:manage'), [
  body('title').trim().isLength({ min: 3, max: 160 }),
  body('message').trim().isLength({ min: 3, max: 2000 }),
  body('priority').optional().isIn(['low', 'normal', 'high', 'urgent']),
  body('targetType').optional().isIn(['all', 'departments', 'roles', 'employees']),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Title and message are required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const targetType = req.body.targetType || 'all'
    const targetDepartments = Array.isArray(req.body.targetDepartments) ? req.body.targetDepartments.filter(validId) : []
    const targetRoles = Array.isArray(req.body.targetRoles) ? req.body.targetRoles.filter(Boolean) : []
    const targetEmployees = Array.isArray(req.body.targetEmployees) ? req.body.targetEmployees.filter(validId) : []
    const channels = {
      inApp: req.body.channels?.inApp !== false,
      email: Boolean(req.body.channels?.email),
      whatsapp: Boolean(req.body.channels?.whatsapp),
    }

    const rawIdempotency = String(req.body.idempotencyKey || '').trim()
    const contentKey = rawIdempotency || crypto.createHash('sha256').update(JSON.stringify({
      hospital: String(scope.hospitalId),
      title: req.body.title.trim(),
      message: req.body.message.trim(),
      targetType,
      targetDepartments,
      targetRoles,
      targetEmployees,
      channels,
      scheduledFor: req.body.scheduledFor || null,
    })).digest('hex').slice(0, 32)

    const existingDuplicate = await Announcement.findOne({
      hospital: scope.hospitalId,
      idempotencyKey: contentKey,
      ...(rawIdempotency ? {} : { createdAt: { $gte: new Date(Date.now() - 2 * 60 * 1000) } }),
    })
    if (existingDuplicate) {
      return res.status(200).json({ success: true, duplicate: true, data: { announcement: existingDuplicate } })
    }

    const scheduledFor = req.body.scheduledFor ? new Date(req.body.scheduledFor) : null
    const isFutureScheduled = Boolean(scheduledFor && !Number.isNaN(scheduledFor.getTime()) && scheduledFor.getTime() > Date.now() + 5000)

    const announcement = await Announcement.create({
      hospital: scope.hospitalId,
      title: req.body.title.trim(),
      message: req.body.message.trim(),
      priority: req.body.priority || 'normal',
      targetType,
      targetDepartments,
      targetRoles,
      targetEmployees,
      channels,
      scheduledFor,
      idempotencyKey: contentKey,
      status: isFutureScheduled ? 'scheduled' : 'processing',
      createdBy: req.user._id,
    })

    if (!isFutureScheduled) {
      await deliverAnnouncement(announcement)
    }

    await recordAudit(req, {
      action: isFutureScheduled ? 'hr.announcement.scheduled' : 'hr.announcement.sent',
      hospital: scope.hospitalId,
      resource: 'Announcement',
      resourceId: announcement._id,
      details: { channels, recipientCount: announcement.recipientCount, status: announcement.status },
    })
    return res.status(201).json({ success: true, data: { announcement } })
  } catch (e) { return next(e) }
})

router.post('/announcements/:id/retry', requireAnyPermission('announcements:manage', 'hr:manage'), async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid announcement ID' })
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const announcement = await Announcement.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!announcement) return res.status(404).json({ success: false, message: 'Announcement not found' })
    if (!['failed', 'partially_failed'].includes(announcement.status)) {
      return res.status(409).json({ success: false, message: 'Only failed or partially failed announcements can be retried' })
    }
    await deliverAnnouncement(announcement)
    await recordAudit(req, { action: 'hr.announcement.retried', hospital: scope.hospitalId, resource: 'Announcement', resourceId: announcement._id, details: { status: announcement.status, emailAttempts: announcement.emailAttempts } })
    return res.json({ success: true, data: { announcement } })
  } catch (e) { return next(e) }
})

module.exports = router

