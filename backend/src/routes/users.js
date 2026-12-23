const { Router } = require('express')
const crypto = require('node:crypto')
const { body, validationResult } = require('express-validator')
const User = require('../models/User')
const Hospital = require('../models/Hospital')
const AuditLog = require('../models/AuditLog')
const Department = require('../models/Department')
const Doctor = require('../models/Doctor')
const CustomRole = require('../models/CustomRole')
const { protect, requirePermission, publicUser } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { PERMISSIONS, ROLE_PERMISSIONS } = require('../config/constants')
const { nextIdentifier } = require('../services/sequence')
const { notifyEvent } = require('../services/notifications')
const mongoose = require('mongoose')
const router = Router()
router.use(protect)
const staffRoles = ['doctor', 'receptionist', 'accountant', 'lab_staff', 'pharmacist', 'ward_manager', 'inventory_manager', 'hr_manager', 'nursing_staff']
function tenantFilter(req, userId = undefined, requestedHospital = undefined) {
  if (req.user.role === 'super_admin') return { ...(userId ? { _id: userId } : { role: { $ne: 'super_admin' } }), ...(requestedHospital ? { hospital: requestedHospital } : {}) }
  return { hospital: req.user.hospital?._id, role: { $nin: ['hospital_admin', 'super_admin'] }, ...(userId ? { _id: userId } : {}) }
}
function actorPermissions(user) { return user.effectivePermissions || (user.customPermissions?.length ? user.customPermissions : ROLE_PERMISSIONS[user.role] || []) }
function mayAssignPermissions(user, requested) { const allowed = actorPermissions(user); return allowed.includes('*') || requested.every(permission => allowed.includes(permission)) }
function mayAssignRole(user, role, customPermissions = []) {
  const requested = customPermissions.length ? customPermissions : ROLE_PERMISSIONS[role] || []
  return mayAssignPermissions(user, requested)
}
async function activeDepartment(hospitalId, departmentId, session) {
  if (!departmentId) return null
  return Department.findOne({ _id: departmentId, hospital: hospitalId, isActive: true }).select('_id').session(session || null)
}
router.get('/', requirePermission('users:view'), async (req, res, next) => {
  try {
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const page = Math.max(Number(req.query.page) || 1, 1), limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100)
    const filter = tenantFilter(req, undefined, req.query.hospital)
    if (req.query.department) {
      if (!mongoose.isValidObjectId(req.query.department)) return res.status(400).json({ success: false, message: 'Invalid department id' })
      filter.department = req.query.department
    }
    if (req.query.role && (staffRoles.includes(req.query.role) || req.user.role === 'super_admin' && req.query.role === 'hospital_admin')) filter.role = req.query.role
    if (req.query.status === 'active') filter.isActive = true
    if (req.query.status === 'inactive') filter.isActive = false
    const search = String(req.query.search || '').trim().slice(0, 80)
    if (search) {
      const safe = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [{ name: new RegExp(safe, 'i') }, { email: new RegExp(safe, 'i') }, { mobile: new RegExp(safe, 'i') }, { jobTitle: new RegExp(safe, 'i') }, { employeeId: new RegExp(safe, 'i') }]
    }
    const [users, total] = await Promise.all([User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('hospital', 'name code').populate('department', 'name isActive').populate('customRole', 'name permissions isActive hospital'), User.countDocuments(filter)])
    return res.json({ success: true, data: { users: users.map(publicUser), pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})
router.get('/:id', requirePermission('users:view'), async (req, res, next) => {
  try {
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const user = await User.findOne(tenantFilter(req, req.params.id, req.query.hospital)).populate('hospital', 'name code').populate('department', 'name isActive').populate('customRole', 'name permissions isActive hospital')
    if (!user || user.role === 'super_admin') return res.status(404).json({ success: false, message: 'Staff account not found' })
    return res.json({ success: true, data: { user: publicUser(user) } })
  } catch (error) { return next(error) }
})
router.post('/', requirePermission('users:create'), enforceSubscriptionEntitlement({ featureModule: 'staff', limitKey: 'maxUsers' }), [body('name').trim().isLength({ min: 2, max: 100 }), body('email').isEmail().normalizeEmail(), body('password').isLength({ min: 10, max: 128 }), body('role').isIn(staffRoles), body('mobile').optional({ values: 'falsy' }).matches(/^[+\d][\d\s().-]{6,22}$/), body('jobTitle').optional().trim().isLength({ max: 100 }), body('employeeId').optional({ values: 'falsy' }).trim().matches(/^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/), body('department').optional({ values: 'falsy' }).isMongoId(), body('customRole').optional({ values: 'falsy' }).isMongoId(), body('permissions').optional().isArray({ max: 100 }), body('permissions.*').optional().isIn(PERMISSIONS), body('permissionOverrides').optional().isObject(), body('permissionOverrides.allow').optional().isArray({ max: 100 }), body('permissionOverrides.allow.*').optional().isIn(PERMISSIONS), body('permissionOverrides.deny').optional().isArray({ max: 100 }), body('permissionOverrides.deny.*').optional().isIn(PERMISSIONS)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check user details and assigned role' })
    const hospitalId = req.user.role === 'super_admin' ? req.body.hospital : req.user.hospital?._id
    if (!hospitalId) return res.status(400).json({ success: false, message: 'A hospital must be assigned to this account' })
    if (!await Hospital.exists({ _id: hospitalId, isActive: true })) return res.status(404).json({ success: false, message: 'Active hospital not found' })
    if (req.body.department && !await activeDepartment(hospitalId, req.body.department)) return res.status(400).json({ success: false, message: 'Select an active department from this hospital' })
    const permissions = [...new Set(Array.isArray(req.body.permissions) ? req.body.permissions : [])]
    const override = { allow: [...new Set(req.body.permissionOverrides?.allow || [])], deny: [...new Set(req.body.permissionOverrides?.deny || [])] }
    const customRole = req.body.customRole ? await CustomRole.findOne({ _id: req.body.customRole, hospital: hospitalId, isActive: true }) : null
    if (req.body.customRole && !customRole) return res.status(400).json({ success: false, message: 'Select an active role from this hospital' })
    const roleBase = customRole ? customRole.permissions : permissions.length ? permissions : ROLE_PERMISSIONS[req.body.role] || []
    const assigned = [...new Set([...roleBase, ...override.allow])].filter(permission => !override.deny.includes(permission))
    if (!mayAssignPermissions(req.user, permissions) || !mayAssignRole(req.user, req.body.role, customRole ? [] : permissions) || !mayAssignPermissions(req.user, roleBase) || !mayAssignPermissions(req.user, override.allow) || !mayAssignPermissions(req.user, assigned)) return res.status(403).json({ success: false, message: 'You cannot assign a role or permissions you do not have' })
    const employeeId = req.body.employeeId?.trim().toUpperCase() || await nextIdentifier('EMP')
    const user = await User.create({ name: req.body.name, email: req.body.email, password: await User.hashPassword(req.body.password), mustChangePassword: true, mobile: req.body.mobile || '', jobTitle: req.body.jobTitle || '', employeeId, department: req.body.department || null, role: req.body.role, hospital: hospitalId, customPermissions: customRole ? [] : permissions, customRole: customRole?._id || null, permissionOverrides: override })
    await AuditLog.create({ actor: req.user._id, hospital: user.hospital, action: 'user.create', resource: 'User', resourceId: user._id.toString(), ip: req.ip, metadata: { role: user.role, customRole: user.customRole, permissionOverrides: override } })
    if (user.email) {
      void notifyEvent({
        hospitalId: user.hospital,
        staffUserId: user._id,
        recipientEmail: user.email,
        recipientPhone: user.mobile || '',
        eventType: 'staff_activation',
        referenceId: user.employeeId,
        idempotencyKey: `staff:activation:${user._id}`,
        variables: {
          staffName: user.name,
          employeeId: user.employeeId,
          portalLink: `${String(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/login`,
        },
      })
    }
    await user.populate([{ path: 'department', select: 'name' }, { path: 'customRole', select: 'name permissions isActive hospital' }])
    return res.status(201).json({ success: true, data: { user: publicUser(user) } })
  } catch (error) {
    if (error.code === 11000 || error.errorResponse?.code === 11000) return res.status(409).json({ success: false, message: 'An account with this email or employee ID already exists' })
    if (error.name === 'ValidationError') return res.status(400).json({ success: false, message: error.message || 'Check user details and try again' })
    return next(error)
  }
})
router.put('/:id', requirePermission('users:edit'), [body('name').optional().trim().isLength({ min: 2, max: 100 }), body('email').optional().isEmail().normalizeEmail(), body('mobile').optional({ values: 'falsy' }).matches(/^[+\d][\d\s().-]{6,22}$/), body('jobTitle').optional().trim().isLength({ max: 100 }), body('employeeId').optional({ values: 'falsy' }).trim().matches(/^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/), body('department').optional({ values: 'falsy' }).isMongoId(), body('role').optional().isIn(staffRoles), body('customRole').optional({ values: 'falsy' }).isMongoId(), body('permissions').optional().isArray({ max: 100 }), body('permissions.*').optional().isIn(PERMISSIONS), body('permissionOverrides').optional().isObject(), body('permissionOverrides.allow').optional().isArray({ max: 100 }), body('permissionOverrides.allow.*').optional().isIn(PERMISSIONS), body('permissionOverrides.deny').optional().isArray({ max: 100 }), body('permissionOverrides.deny.*').optional().isIn(PERMISSIONS)], async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid user fields' })
    const requestedPermissions = req.body.permissions === undefined ? null : [...new Set(req.body.permissions)]
    if (requestedPermissions && !mayAssignPermissions(req.user, requestedPermissions)) return res.status(403).json({ success: false, message: 'You cannot assign permissions you do not have' })
    const requestedOverrides = req.body.permissionOverrides === undefined ? null : { allow: [...new Set(req.body.permissionOverrides.allow || [])], deny: [...new Set(req.body.permissionOverrides.deny || [])] }
    let updated
    await session.withTransaction(async () => {
      const user = await User.findOne(tenantFilter(req, req.params.id)).session(session)
      if (!user || ['super_admin', 'hospital_admin'].includes(user.role) || user._id.equals(req.user._id)) throw Object.assign(new Error('User not found'), { status: 404 })
      const previousDepartment = user.department ? String(user.department) : ''
      const customRoleChanged = req.body.customRole !== undefined && String(req.body.customRole || '') !== String(user.customRole || '')
      const permissionsChanged = requestedPermissions !== null || requestedOverrides !== null || customRoleChanged || req.body.role !== undefined && req.body.role !== user.role
      let selectedRole = user.customRole ? await CustomRole.findOne({ _id: user.customRole, hospital: user.hospital }).session(session) : null
      if (customRoleChanged) {
        selectedRole = req.body.customRole ? await CustomRole.findOne({ _id: req.body.customRole, hospital: user.hospital, isActive: true }).session(session) : null
        if (req.body.customRole && !selectedRole) throw Object.assign(new Error('Select an active role from this hospital'), { status: 400 })
      }
      const nextOverrides = requestedOverrides || user.permissionOverrides || { allow: [], deny: [] }
      const nextLegacyPermissions = requestedPermissions || user.customPermissions || []
      const roleBase = selectedRole ? selectedRole.permissions : nextLegacyPermissions.length ? nextLegacyPermissions : ROLE_PERMISSIONS[req.body.role || user.role] || []
      const effectiveAssignment = [...new Set([...(roleBase.includes('*') ? PERMISSIONS : roleBase), ...(nextOverrides.allow || [])])].filter(permission => !(nextOverrides.deny || []).includes(permission))
      if (permissionsChanged && (!mayAssignRole(req.user, req.body.role || user.role, selectedRole ? [] : nextLegacyPermissions) || !mayAssignPermissions(req.user, roleBase.includes('*') ? PERMISSIONS : roleBase) || !mayAssignPermissions(req.user, nextOverrides.allow || []) || !mayAssignPermissions(req.user, effectiveAssignment))) throw Object.assign(new Error('You cannot assign a role or permissions you do not have'), { status: 403 })
      const nextDepartment = req.body.department === undefined ? previousDepartment : req.body.department || ''
      if (nextDepartment && !await activeDepartment(user.hospital, nextDepartment, session)) throw Object.assign(new Error('Select an active department from this hospital'), { status: 400 })
      if (user.role === 'doctor' && !nextDepartment && await Doctor.exists({ hospital: user.hospital, user: user._id }).session(session)) throw Object.assign(new Error('A linked doctor must remain assigned to an active department'), { status: 400 })
      const prevRole = user.role
      const prevJob = user.jobTitle || ''
      for (const key of ['name', 'email', 'mobile', 'jobTitle', 'employeeId', 'role']) if (req.body[key] !== undefined) user[key] = key === 'employeeId' ? req.body[key].trim().toUpperCase() : req.body[key]
      if (req.body.department !== undefined) user.department = nextDepartment || null
      if (req.body.reportingManager !== undefined) {
        if (req.body.reportingManager && String(req.body.reportingManager) === String(user._id)) throw Object.assign(new Error('An employee cannot report to themselves'), { status: 400 })
        user.reportingManager = req.body.reportingManager || null
      }
      if (previousDepartment !== nextDepartment || prevRole !== user.role || prevJob !== (user.jobTitle || '')) {
        user.departmentHistory.push({ fromDepartment: previousDepartment || null, toDepartment: nextDepartment || null, fromRole: prevRole, toRole: user.role, fromJobTitle: prevJob, toJobTitle: user.jobTitle || '', changedBy: req.user._id, reason: String(req.body.transferReason || 'Profile updated').trim(), changedAt: new Date() })
      }
      if (requestedPermissions !== null) user.customPermissions = requestedPermissions
      if (customRoleChanged) user.customRole = selectedRole?._id || null
      if (requestedOverrides) user.permissionOverrides = requestedOverrides
      if (customRoleChanged && selectedRole) user.customPermissions = []
      if (permissionsChanged) user.authVersion = (user.authVersion || 0) + 1
      await user.save({ session })
      if (previousDepartment !== nextDepartment) {
        await Department.updateMany({ hospital: user.hospital, head: user._id, ...(nextDepartment ? { _id: { $ne: nextDepartment } } : {}) }, { $set: { head: null } }, { session })
        if (nextDepartment && await Department.exists({ _id: nextDepartment, hospital: user.hospital, head: user._id }).session(session)) await Department.updateMany({ hospital: user.hospital, head: user._id, _id: { $ne: nextDepartment } }, { $set: { head: null } }, { session })
        if (user.role === 'doctor') await Doctor.updateOne({ hospital: user.hospital, user: user._id }, { $set: { department: nextDepartment } }, { session })
      }
      await AuditLog.create([{ actor: req.user._id, hospital: user.hospital, action: previousDepartment !== nextDepartment ? 'user.department.transfer' : permissionsChanged ? 'user.permissions.update' : 'user.update', resource: 'User', resourceId: user._id.toString(), ip: req.ip, metadata: { fields: Object.keys(req.body).filter(key => ['name','email','mobile','jobTitle','employeeId','role','department','permissions','customRole','permissionOverrides'].includes(key)), ...(permissionsChanged ? { role: user.role, customRole: user.customRole, permissions: effectiveAssignment, overrides: user.permissionOverrides } : {}), ...(previousDepartment !== nextDepartment ? { fromDepartment: previousDepartment || null, toDepartment: nextDepartment || null } : {}) } }], { session })
      updated = user
    })
    if (!updated.isActive) {
      const { revokeAllSubscriptionsForSubject } = require('../services/webPush')
      await revokeAllSubscriptionsForSubject({ subjectType: 'staff', staffUserId: updated._id, reason: 'suspended' }).catch(() => {})
    }
    await updated.populate([{ path: 'department', select: 'name isActive' }, { path: 'customRole', select: 'name permissions isActive hospital' }])
    return res.json({ success: true, data: { user: publicUser(updated) } })
  } catch (error) {
    if (error.code === 11000 || error.errorResponse?.code === 11000) return res.status(409).json({ success: false, message: 'An account with this email or employee ID already exists' })
    if (error.name === 'ValidationError') return res.status(400).json({ success: false, message: error.message || 'Check user details and try again' })
    return next(error)
  }
  finally { await session.endSession() }
})
router.patch('/:id/toggle-status', requirePermission('users:manage'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    let updated
    await session.withTransaction(async () => {
      const user = await User.findOne(tenantFilter(req, req.params.id)).session(session)
      if (!user || ['super_admin', 'hospital_admin'].includes(user.role) || user._id.equals(req.user._id)) throw Object.assign(new Error('User not found'), { status: 404 })
      user.isActive = !user.isActive
      user.authVersion = (user.authVersion || 0) + 1
      await user.save({ session })
      if (!user.isActive) await Department.updateMany({ hospital: user.hospital, head: user._id }, { $set: { head: null } }, { session })
      await AuditLog.create([{ actor: req.user._id, hospital: user.hospital, action: user.isActive ? 'user.activate' : 'user.deactivate', resource: 'User', resourceId: user._id.toString(), ip: req.ip }], { session })
      updated = user
    })
    if (!updated.isActive) {
      const { revokeAllSubscriptionsForSubject } = require('../services/webPush')
      await revokeAllSubscriptionsForSubject({ subjectType: 'staff', staffUserId: updated._id, reason: 'suspended' }).catch(() => {})
    }
    await updated.populate([{ path: 'department', select: 'name isActive' }, { path: 'customRole', select: 'name permissions isActive hospital' }])
    return res.json({ success: true, data: { user: publicUser(updated) } })
  } catch (error) { return next(error) }
  finally { await session.endSession() }
})

router.post('/:id/reset-password', requirePermission('users:manage'), [body('password').optional({ values: 'falsy' }).isString().isLength({ min: 10, max: 128 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Temporary password must be between 10 and 128 characters' })
    const user = await User.findOne(tenantFilter(req, req.params.id))
    if (!user || ['super_admin', 'hospital_admin'].includes(user.role) || user._id.equals(req.user._id)) return res.status(404).json({ success: false, message: 'Staff account not found' })
    const temporaryPassword = req.body.password ? String(req.body.password) : `Tmp${crypto.randomBytes(6).toString('hex')}!9`
    user.password = await User.hashPassword(temporaryPassword)
    user.mustChangePassword = true
    user.authVersion = (user.authVersion || 0) + 1
    user.failedLoginAttempts = 0
    user.lockUntil = null
    await user.save()
    await AuditLog.create({ actor: req.user._id, hospital: user.hospital, action: 'user.password.reset', resource: 'User', resourceId: user._id.toString(), ip: req.ip })
    return res.json({ success: true, data: { temporaryPassword } })
  } catch (error) { return next(error) }
})

router.get('/:id/activity', requirePermission('users:view'), async (req, res, next) => {
  try {
    const user = await User.findOne(tenantFilter(req, req.params.id, req.query.hospital)).select('_id hospital role')
    if (!user || user.role === 'super_admin') return res.status(404).json({ success: false, message: 'Staff account not found' })
    const logs = await AuditLog.find({ hospital: user.hospital, actor: user._id }).select('action resource resourceId metadata createdAt').sort({ createdAt: -1 }).limit(30).lean()
    return res.json({ success: true, data: { activity: logs } })
  } catch (error) { return next(error) }
})

module.exports = router
