const { Router } = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const Doctor = require('../models/Doctor')
const Department = require('../models/Department')
const User = require('../models/User')
const AuditLog = require('../models/AuditLog')
const { protect, requirePermission } = require('../middleware/auth')
const { ROLE_PERMISSIONS } = require('../config/constants')
const { hospitalFilter, resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')

const router = Router()
router.use(protect)
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const phoneRule = /^[+\d][\d\s().-]{6,22}$/
const doctorFields = [
  body('fullName').trim().isLength({ min: 2, max: 120 }),
  body('department').isMongoId(),
  body('qualification').trim().isLength({ min: 2, max: 160 }),
  body('specialization').trim().isLength({ min: 2, max: 120 }),
  body('experience').isInt({ min: 0, max: 80 }).toInt(),
  body('mobile').trim().matches(phoneRule),
  body('email').optional({ values: 'falsy' }).isEmail().normalizeEmail(),
  body('consultationFees').isFloat({ min: 0, max: 10000000 }).toFloat(),
  body('appointmentDurationMinutes').optional().isInt({ min: 15, max: 240 }).toInt(),
  body('mobilePublicApproved').optional().isBoolean().toBoolean(), body('emailPublicApproved').optional().isBoolean().toBoolean(),
  body('leaveDates').optional().isArray({ max: 366 }), body('leaveDates.*').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('blockedSlots').optional().isArray({ max: 500 }), body('blockedSlots.*.date').optional().matches(/^\d{4}-\d{2}-\d{2}$/), body('blockedSlots.*.slotStart').optional().matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('profilePhoto').optional({ values: 'falsy' }).isURL({ require_protocol: true, protocols: ['http', 'https'] }),
  body('availableDays').optional().isArray({ max: 7 }),
  body('availableDays.*').optional().isIn(weekdays),
  body('availableFrom').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('availableTo').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('user').optional({ values: 'falsy' }).isMongoId(),
  body('gender').optional({ values: 'falsy' }).isIn(['female', 'male', 'other', 'prefer_not_to_say']),
  body('dateOfBirth').optional({ values: 'falsy' }).isISO8601(),
  body('registrationNumber').optional().trim().isLength({ max: 80 }),
  body('designation').optional().trim().isLength({ max: 100 }),
  body('revisitAllowed').optional().isBoolean().toBoolean(),
  body('createLoginAccount').optional().isBoolean().toBoolean(),
  body('temporaryPassword').optional({ values: 'falsy' }).isString().isLength({ min: 10, max: 128 }),
]
const doctorUpdateFields = [
  body('fullName').optional().trim().isLength({ min: 2, max: 120 }),
  body('department').optional().isMongoId(),
  body('qualification').optional().trim().isLength({ min: 2, max: 160 }),
  body('specialization').optional().trim().isLength({ min: 2, max: 120 }),
  body('experience').optional().isInt({ min: 0, max: 80 }).toInt(),
  body('mobile').optional().trim().matches(phoneRule),
  body('email').optional({ values: 'falsy' }).isEmail().normalizeEmail(),
  body('consultationFees').optional().isFloat({ min: 0, max: 10000000 }).toFloat(),
  body('appointmentDurationMinutes').optional().isInt({ min: 15, max: 240 }).toInt(),
  body('mobilePublicApproved').optional().isBoolean().toBoolean(), body('emailPublicApproved').optional().isBoolean().toBoolean(),
  body('leaveDates').optional().isArray({ max: 366 }), body('leaveDates.*').optional().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('blockedSlots').optional().isArray({ max: 500 }), body('blockedSlots.*.date').optional().matches(/^\d{4}-\d{2}-\d{2}$/), body('blockedSlots.*.slotStart').optional().matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('profilePhoto').optional({ values: 'falsy' }).isURL({ require_protocol: true, protocols: ['http', 'https'] }),
  body('availableDays').optional().isArray({ max: 7 }),
  body('availableDays.*').optional().isIn(weekdays),
  body('availableFrom').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('availableTo').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('user').optional({ values: 'falsy' }).isMongoId(),
  body('gender').optional({ values: 'falsy' }).isIn(['female', 'male', 'other', 'prefer_not_to_say']),
  body('dateOfBirth').optional({ values: 'falsy' }).isISO8601(),
  body('registrationNumber').optional().trim().isLength({ max: 80 }),
  body('designation').optional().trim().isLength({ max: 100 }),
  body('revisitAllowed').optional().isBoolean().toBoolean(),
]
const sendScopeError = (res, scope) => res.status(scope.status).json({ success: false, message: scope.error })
function pagination(query) {
  const page = Math.max(Number.parseInt(query.page, 10) || 1, 1)
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 20, 1), 100)
  return { page, limit }
}

router.get('/', requirePermission('doctors:view'), async (req, res, next) => {
  try {
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const filter = hospitalFilter(req, req.query.hospital)
    if (req.query.department) {
      if (!mongoose.isValidObjectId(req.query.department)) return res.status(400).json({ success: false, message: 'Invalid department id' })
      filter.department = req.query.department
    }
    if (req.query.status === 'active') filter.isActive = true
    if (req.query.status === 'inactive') filter.isActive = false
    const term = String(req.query.search || '').trim().slice(0, 80)
    if (term) {
      const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [{ doctorId: new RegExp(`^${safe}$`, 'i') }, { fullName: new RegExp(safe, 'i') }, { mobile: new RegExp(safe, 'i') }, { specialization: new RegExp(safe, 'i') }]
    }
    const { page, limit } = pagination(req.query)
    const [doctors, total] = await Promise.all([
      Doctor.find(filter).populate('department', 'name slug').populate('hospital', 'name code').populate('user', 'name email').sort({ fullName: 1 }).skip((page - 1) * limit).limit(limit),
      Doctor.countDocuments(filter),
    ])
    return res.json({ success: true, data: { doctors, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})

async function validateDepartment(departmentId, hospitalId) {
  if (!mongoose.isValidObjectId(departmentId)) return false
  return Boolean(await Department.exists({ _id: departmentId, hospital: hospitalId, isActive: true }))
}

router.post('/', requirePermission('doctors:create'), doctorFields, async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check the doctor details and try again' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return sendScopeError(res, scope)
    if (!await validateDepartment(req.body.department, scope.hospitalId)) return res.status(400).json({ success: false, message: 'Select an active department in this hospital' })
    if (req.body.user && !await User.exists({ _id: req.body.user, hospital: scope.hospitalId, role: 'doctor', isActive: true })) return res.status(400).json({ success: false, message: 'Select an active doctor staff account in this hospital' })
    if (req.body.availableFrom && req.body.availableTo && req.body.availableTo <= req.body.availableFrom) return res.status(400).json({ success: false, message: 'End time must be later than start time' })

    const shouldCreateLogin = Boolean(req.body.createLoginAccount || req.body.temporaryPassword) && !req.body.user
    if (shouldCreateLogin && (!req.body.email || !req.body.temporaryPassword)) {
      return res.status(400).json({ success: false, message: 'Email and a temporary password (min 10 characters) are required to create a doctor login account' })
    }

    let createdDoctor
    await session.withTransaction(async () => {
      let linkedUserId = req.body.user || null
      if (shouldCreateLogin) {
        const employeeId = await nextIdentifier('EMP')
        const [newUser] = await User.create([{
          name: req.body.fullName,
          email: req.body.email,
          mobile: req.body.mobile || '',
          jobTitle: req.body.designation || req.body.specialization || 'Doctor',
          employeeId,
          department: req.body.department,
          password: await User.hashPassword(req.body.temporaryPassword),
          mustChangePassword: true,
          role: 'doctor',
          hospital: scope.hospitalId,
          customPermissions: ROLE_PERMISSIONS.doctor || [],
        }], { session })
        linkedUserId = newUser._id
        await AuditLog.create([{ actor: req.user._id, hospital: scope.hospitalId, action: 'user.create', resource: 'User', resourceId: newUser._id.toString(), ip: req.ip, metadata: { role: 'doctor', employeeId } }], { session })
      }
      const { createLoginAccount, temporaryPassword, ...doctorPayload } = req.body
      const [doc] = await Doctor.create([{
        ...doctorPayload,
        doctorId: await nextIdentifier('DOC'),
        hospital: scope.hospitalId,
        email: req.body.email || '',
        dateOfBirth: req.body.dateOfBirth || null,
        user: linkedUserId,
      }], { session })
      await AuditLog.create([{ actor: req.user._id, hospital: scope.hospitalId, action: 'doctor.create', resource: 'Doctor', resourceId: doc._id.toString(), ip: req.ip }], { session })
      createdDoctor = doc
    })
    await createdDoctor.populate([{ path: 'department', select: 'name slug' }, { path: 'user', select: 'name email employeeId' }])
    return res.status(201).json({ success: true, data: { doctor: createdDoctor } })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'A doctor or staff login with this email or ID already exists' })
    return next(error)
  } finally {
    await session.endSession()
  }
})

router.get('/:id', requirePermission('doctors:view'), async (req, res, next) => {
  try {
    const query = mongoose.isValidObjectId(req.params.id) ? { _id: req.params.id } : { doctorId: req.params.id.toUpperCase() }
    const doctor = await Doctor.findOne({ ...query, ...hospitalFilter(req, req.query.hospital) }).populate('department', 'name slug').populate('hospital', 'name code').populate('user', 'name email')
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' })
    return res.json({ success: true, data: { doctor } })
  } catch (error) { return next(error) }
})

router.put('/:id', requirePermission('doctors:edit'), doctorUpdateFields, async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check the doctor details and try again' })
    const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
    if (scope.error) return sendScopeError(res, scope)
    if (req.body.department && !await validateDepartment(req.body.department, scope.hospitalId)) return res.status(400).json({ success: false, message: 'Select an active department in this hospital' })
    if (req.body.user && !await require('../models/User').exists({ _id: req.body.user, hospital: scope.hospitalId, role: 'doctor', isActive: true })) return res.status(400).json({ success: false, message: 'Select an active doctor staff account in this hospital' })
    if (req.body.availableFrom && req.body.availableTo && req.body.availableTo <= req.body.availableFrom) return res.status(400).json({ success: false, message: 'End time must be later than start time' })
    const query = mongoose.isValidObjectId(req.params.id) ? { _id: req.params.id } : { doctorId: req.params.id.toUpperCase() }
    const editable = ['fullName', 'department', 'gender', 'dateOfBirth', 'profilePhoto', 'qualification', 'specialization', 'registrationNumber', 'designation', 'experience', 'mobile', 'email', 'consultationFees', 'revisitAllowed', 'appointmentDurationMinutes', 'mobilePublicApproved', 'emailPublicApproved', 'availableDays', 'availableFrom', 'availableTo', 'leaveDates', 'blockedSlots', 'user']
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => editable.includes(key)))
    const doctor = await Doctor.findOneAndUpdate({ ...query, hospital: scope.hospitalId }, { $set: updates }, { new: true, runValidators: true }).populate('department', 'name slug')
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' })
    await recordAudit(req, { action: 'doctor.update', hospital: scope.hospitalId, resource: 'Doctor', resourceId: doctor._id })
    return res.json({ success: true, data: { doctor } })
  } catch (error) { return next(error) }
})

router.patch('/:id/toggle-status', requirePermission('doctors:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital || req.query.hospital)
    if (scope.error) return sendScopeError(res, scope)
    const query = mongoose.isValidObjectId(req.params.id) ? { _id: req.params.id } : { doctorId: req.params.id.toUpperCase() }
    const doctor = await Doctor.findOne({ ...query, hospital: scope.hospitalId })
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' })
    doctor.isActive = !doctor.isActive
    await doctor.save()
    await recordAudit(req, { action: doctor.isActive ? 'doctor.activate' : 'doctor.deactivate', hospital: scope.hospitalId, resource: 'Doctor', resourceId: doctor._id })
    return res.json({ success: true, data: { doctor: { doctorId: doctor.doctorId, isActive: doctor.isActive } } })
  } catch (error) { return next(error) }
})

module.exports = router
