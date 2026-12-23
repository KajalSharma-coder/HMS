const { Router } = require('express')
const express = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const Doctor = require('../models/Doctor')
const Department = require('../models/Department')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const AuditLog = require('../models/AuditLog')
const BrandingAsset = require('../models/BrandingAsset')
const { protect, requirePermission } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { ROLE_PERMISSIONS } = require('../config/constants')
const { hospitalFilter, resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { storeDurableImage, validateExternalHttpsImageUrl } = require('../utils/hospitalBrandingFiles')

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
  body('profilePhoto').optional({ values: 'falsy' }).custom((val) => {
    if (!val) return true
    if (String(val).startsWith('/api/v1/public/hospitals/')) return true
    const check = validateExternalHttpsImageUrl(val)
    if (!check.ok) throw new Error(check.message)
    return true
  }),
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
  body('profilePhoto').optional({ values: 'falsy' }).custom((val) => {
    if (!val) return true
    if (String(val).startsWith('/api/v1/public/hospitals/')) return true
    const check = validateExternalHttpsImageUrl(val)
    if (!check.ok) throw new Error(check.message)
    return true
  }),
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
function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}
function collectDoctorValidationErrors(req) {
  const result = validationResult(req)
  const fieldErrors = {}
  for (const err of result.array({ onlyFirstError: true })) {
    const rawPath = String(err.path || err.param || '')
    const baseField = rawPath.split('.')[0].replace(/\[\d+\]$/, '')
    if (baseField === 'leaveDates') fieldErrors.leaveDates = 'Each leave date must be a valid calendar date (YYYY-MM-DD)'
    else if (baseField === 'blockedSlots') fieldErrors.blockedSlots = 'Each blocked slot must include a valid date and time'
    else if (baseField && !fieldErrors[baseField]) fieldErrors[baseField] = err.msg && err.msg !== 'Invalid value' ? err.msg : `Invalid ${baseField}`
  }
  if (Array.isArray(req.body.leaveDates) && req.body.leaveDates.some((d) => !isValidIsoDate(d))) {
    fieldErrors.leaveDates = 'Each leave date must be a valid calendar date (YYYY-MM-DD)'
  }
  if (Array.isArray(req.body.blockedSlots)) {
    const invalidSlot = req.body.blockedSlots.some((s) => !s || typeof s !== 'object' || !isValidIsoDate(s.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.slotStart || '')))
    if (invalidSlot) fieldErrors.blockedSlots = 'Each blocked slot must include a valid date and time'
  }
  if (req.body.availableFrom && req.body.availableTo) {
    if (req.body.availableTo <= req.body.availableFrom) {
      fieldErrors.availableTo = 'End time must be later than start time'
    } else {
      const [fh, fm] = req.body.availableFrom.split(':').map(Number)
      const [th, tm] = req.body.availableTo.split(':').map(Number)
      const dur = Number(req.body.appointmentDurationMinutes) || 30
      if ((th * 60 + tm) - (fh * 60 + fm) < dur) {
        fieldErrors.availableTo = 'Working hours must be at least as long as one appointment duration'
      }
    }
  }
  const firstMessage = Object.values(fieldErrors)[0]
  return firstMessage ? { message: firstMessage, fieldErrors } : null
}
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

router.post('/', requirePermission('doctors:create'), enforceSubscriptionEntitlement({ featureModule: 'doctors', limitKey: 'maxDoctors' }), doctorFields, async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const validationErr = collectDoctorValidationErrors(req)
    if (validationErr) return res.status(400).json({ success: false, message: validationErr.message, fieldErrors: validationErr.fieldErrors })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return sendScopeError(res, scope)
    if (!await validateDepartment(req.body.department, scope.hospitalId)) return res.status(400).json({ success: false, message: 'Select an active department in this hospital', fieldErrors: { department: 'Select an active department in this hospital' } })
    if (req.body.user && !await User.exists({ _id: req.body.user, hospital: scope.hospitalId, role: 'doctor', isActive: true })) return res.status(400).json({ success: false, message: 'Select an active doctor staff account in this hospital', fieldErrors: { user: 'Select an active doctor staff account in this hospital' } })

    const shouldCreateLogin = Boolean(req.body.createLoginAccount || req.body.temporaryPassword) && !req.body.user
    if (shouldCreateLogin) {
      if (!req.body.email || !req.body.temporaryPassword || String(req.body.temporaryPassword).length < 10) {
        return res.status(400).json({ success: false, message: 'Email and a temporary password (min 10 characters) are required to create a doctor login account' })
      }
      if (await User.exists({ email: String(req.body.email).toLowerCase().trim() })) {
        return res.status(409).json({ success: false, message: 'A staff or doctor login with this email already exists' })
      }
    }

    const allowedCreateFields = ['fullName', 'department', 'gender', 'dateOfBirth', 'profilePhoto', 'qualification', 'specialization', 'registrationNumber', 'designation', 'experience', 'mobile', 'email', 'consultationFees', 'revisitAllowed', 'appointmentDurationMinutes', 'mobilePublicApproved', 'emailPublicApproved', 'availableDays', 'availableFrom', 'availableTo', 'leaveDates', 'blockedSlots']
    const doctorData = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowedCreateFields.includes(key)))

    let createdDoctorId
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
      const [doc] = await Doctor.create([{
        ...doctorData,
        doctorId: await nextIdentifier('DOC'),
        hospital: scope.hospitalId,
        email: req.body.email || '',
        dateOfBirth: req.body.dateOfBirth || null,
        user: linkedUserId,
      }], { session })
      await AuditLog.create([{ actor: req.user._id, hospital: scope.hospitalId, action: 'doctor.create', resource: 'Doctor', resourceId: doc._id.toString(), ip: req.ip }], { session })
      createdDoctorId = doc._id
    })
    const populatedDoctor = await Doctor.findById(createdDoctorId).populate('department', 'name slug').populate('user', 'name email employeeId')
    return res.status(201).json({ success: true, data: { doctor: populatedDoctor } })
  } catch (error) {
    console.error('[doctors.create] failed:', error?.stack || error?.message || error)
    if (error.code === 11000 || error.errorResponse?.code === 11000) return res.status(409).json({ success: false, message: 'A doctor or staff login with this email or ID already exists' })
    if (error.name === 'ValidationError') return res.status(400).json({ success: false, message: error.message || 'Check the doctor details and try again' })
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
    const validationErr = collectDoctorValidationErrors(req)
    if (validationErr) return res.status(400).json({ success: false, message: validationErr.message, fieldErrors: validationErr.fieldErrors })
    const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
    if (scope.error) return sendScopeError(res, scope)
    if (req.body.department && !await validateDepartment(req.body.department, scope.hospitalId)) return res.status(400).json({ success: false, message: 'Select an active department in this hospital', fieldErrors: { department: 'Select an active department in this hospital' } })
    if (req.body.user && !await require('../models/User').exists({ _id: req.body.user, hospital: scope.hospitalId, role: 'doctor', isActive: true })) return res.status(400).json({ success: false, message: 'Select an active doctor staff account in this hospital', fieldErrors: { user: 'Select an active doctor staff account in this hospital' } })
    const query = mongoose.isValidObjectId(req.params.id) ? { _id: req.params.id } : { doctorId: req.params.id.toUpperCase() }
    const editable = ['fullName', 'department', 'gender', 'dateOfBirth', 'profilePhoto', 'qualification', 'specialization', 'registrationNumber', 'designation', 'experience', 'mobile', 'email', 'consultationFees', 'revisitAllowed', 'appointmentDurationMinutes', 'mobilePublicApproved', 'emailPublicApproved', 'availableDays', 'availableFrom', 'availableTo', 'leaveDates', 'blockedSlots', 'user']
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => editable.includes(key)))
    const doctor = await Doctor.findOneAndUpdate({ ...query, hospital: scope.hospitalId }, { $set: updates }, { returnDocument: 'after', runValidators: true }).populate('department', 'name slug')
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' })
    await recordAudit(req, { action: 'doctor.update', hospital: scope.hospitalId, resource: 'Doctor', resourceId: doctor._id })
    return res.json({ success: true, data: { doctor } })
  } catch (error) {
    if (error.code === 11000 || error.errorResponse?.code === 11000) return res.status(409).json({ success: false, message: 'A doctor or staff login with this email or ID already exists' })
    if (error.name === 'ValidationError') return res.status(400).json({ success: false, message: error.message || 'Check the doctor details and try again' })
    return next(error)
  }
})

router.post('/:id/photo', requirePermission('doctors:edit'), express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '2mb' }), async (req, res, next) => {
  try {
    if (!Buffer.isBuffer(req.body)) return res.status(400).json({ success: false, message: 'Upload a PNG, JPEG, or WebP image' })
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return sendScopeError(res, scope)
    const query = mongoose.isValidObjectId(req.params.id) ? { _id: req.params.id } : { doctorId: req.params.id.toUpperCase() }
    const doctor = await Doctor.findOne({ ...query, hospital: scope.hospitalId })
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' })
    const hospital = await Hospital.findById(scope.hospitalId).select('publicSlug').lean()
    const stored = await storeDurableImage({
      buffer: req.body,
      claimedMime: req.headers['content-type']?.split(';')[0]?.trim().toLowerCase(),
      hospitalId: scope.hospitalId,
      kind: 'doctor_photo',
    })
    const oldFilename = String(doctor.profilePhoto || '').split('/photo/')[1]?.split('?')[0] || ''
    const photoUrl = `/api/v1/public/hospitals/${hospital.publicSlug}/doctors/${doctor.doctorId}/photo/${stored.filename}`
    doctor.profilePhoto = photoUrl
    await doctor.save()
    if (oldFilename && oldFilename !== stored.filename) {
      await BrandingAsset.deleteOne({ filename: oldFilename, hospital: scope.hospitalId })
    }
    await recordAudit(req, { action: 'doctor.photo.upload', hospital: scope.hospitalId, resource: 'Doctor', resourceId: doctor._id })
    return res.status(201).json({ success: true, data: { profilePhoto: photoUrl, doctor } })
  } catch (error) { return next(error) }
})

router.delete('/:id/photo', requirePermission('doctors:edit'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return sendScopeError(res, scope)
    const query = mongoose.isValidObjectId(req.params.id) ? { _id: req.params.id } : { doctorId: req.params.id.toUpperCase() }
    const existing = await Doctor.findOne({ ...query, hospital: scope.hospitalId }).select('profilePhoto').lean()
    const doctor = await Doctor.findOneAndUpdate({ ...query, hospital: scope.hospitalId }, { $set: { profilePhoto: '' } }, { returnDocument: 'after' })
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' })
    const oldFilename = String(existing?.profilePhoto || '').split('/photo/')[1]?.split('?')[0] || ''
    if (oldFilename) {
      await BrandingAsset.deleteOne({ filename: oldFilename, hospital: scope.hospitalId })
    }
    await recordAudit(req, { action: 'doctor.photo.remove', hospital: scope.hospitalId, resource: 'Doctor', resourceId: doctor._id })
    return res.json({ success: true, data: { profilePhoto: '', doctor } })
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
