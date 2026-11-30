const { Router } = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const CustomRole = require('../models/CustomRole')
const User = require('../models/User')
const AuditLog = require('../models/AuditLog')
const { PERMISSIONS } = require('../config/constants')
const { protect, requirePermission } = require('../middleware/auth')
const { resolveHospital } = require('../services/tenant')

const router = Router()
router.use(protect)
const keyFor = name => name.toLowerCase().trim().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-')
const canGrant = (actor, permissions) => actor.role === 'super_admin' || actor.effectivePermissions?.includes('*') || permissions.every(value => actor.effectivePermissions?.includes(value))
function scopeError(res, result) { return res.status(result.status).json({ success: false, message: result.error }) }

router.get('/', requirePermission('roles:view'), async (req, res, next) => {
  try {
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return scopeError(res, scope)
    const filter = { hospital: scope.hospitalId }
    if (req.query.status === 'active') filter.isActive = true
    if (req.query.status === 'inactive') filter.isActive = false
    const roles = await CustomRole.find(filter).sort({ name: 1 }).limit(200)
    return res.json({ success: true, data: { roles } })
  } catch (error) { return next(error) }
})

router.post('/', requirePermission('roles:create'), [body('name').trim().isLength({ min: 2, max: 80 }), body('description').optional().trim().isLength({ max: 300 }), body('permissions').isArray({ max: 100 }), body('permissions.*').isIn(PERMISSIONS)], async (req, res, next) => {
  let session
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Role name or permission selection is invalid' })
    if (!keyFor(req.body.name)) return res.status(400).json({ success: false, message: 'Enter a role name containing letters or numbers' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return scopeError(res, scope)
    const permissions = [...new Set(req.body.permissions)]
    if (!canGrant(req.user, permissions)) return res.status(403).json({ success: false, message: 'You cannot grant permissions you do not have' })
    session = await mongoose.startSession()
    let role
    await session.withTransaction(async () => {
      role = (await CustomRole.create([{ hospital: scope.hospitalId, name: req.body.name, key: keyFor(req.body.name), description: req.body.description || '', permissions, createdBy: req.user._id, updatedBy: req.user._id }], { session }))[0]
      await AuditLog.create([{ actor: req.user._id, hospital: scope.hospitalId, action: 'role.create', resource: 'CustomRole', resourceId: String(role._id), ip: req.ip, metadata: { name: role.name, permissions } }], { session })
    })
    return res.status(201).json({ success: true, data: { role } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'A role with this name already exists in this hospital' }); return next(error) }
  finally { if (session) await session.endSession() }
})

router.put('/:id', requirePermission('roles:edit'), [body('name').optional().trim().isLength({ min: 2, max: 80 }), body('description').optional().trim().isLength({ max: 300 }), body('permissions').optional().isArray({ max: 100 }), body('permissions.*').optional().isIn(PERMISSIONS)], async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid role id' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Role fields or permission selection are invalid' })
    const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
    if (scope.error) return scopeError(res, scope)
    let role
    await session.withTransaction(async () => {
      role = await CustomRole.findOne({ _id: req.params.id, hospital: scope.hospitalId }).session(session)
      if (!role) return
      const permissions = req.body.permissions === undefined ? role.permissions : [...new Set(req.body.permissions)]
      if (!canGrant(req.user, permissions)) throw Object.assign(new Error('You cannot grant permissions you do not have'), { status: 403 })
      const previous = role.permissions
      if (req.body.name !== undefined) { role.name = req.body.name; role.key = keyFor(req.body.name) }
      if (req.body.description !== undefined) role.description = req.body.description
      role.permissions = permissions
      role.updatedBy = req.user._id
      await role.save({ session })
      if (JSON.stringify(previous.slice().sort()) !== JSON.stringify(permissions.slice().sort())) await User.updateMany({ hospital: scope.hospitalId, customRole: role._id }, { $inc: { authVersion: 1 } }, { session })
      await AuditLog.create([{ actor: req.user._id, hospital: scope.hospitalId, action: 'role.update', resource: 'CustomRole', resourceId: String(role._id), ip: req.ip, metadata: { name: role.name, previousPermissions: previous, permissions } }], { session })
    })
    if (!role) return res.status(404).json({ success: false, message: 'Custom role not found' })
    return res.json({ success: true, data: { role } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'A role with this name already exists in this hospital' }); return next(error) }
  finally { await session.endSession() }
})

router.patch('/:id/toggle-status', requirePermission('roles:manage'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid role id' })
    const scope = await resolveHospital(req, req.body?.hospital || req.query.hospital)
    if (scope.error) return scopeError(res, scope)
    let role
    await session.withTransaction(async () => {
      role = await CustomRole.findOne({ _id: req.params.id, hospital: scope.hospitalId }).session(session)
      if (!role) return
      role.isActive = !role.isActive
      role.updatedBy = req.user._id
      await role.save({ session })
      await User.updateMany({ hospital: scope.hospitalId, customRole: role._id }, { $inc: { authVersion: 1 } }, { session })
      await AuditLog.create([{ actor: req.user._id, hospital: scope.hospitalId, action: role.isActive ? 'role.activate' : 'role.deactivate', resource: 'CustomRole', resourceId: String(role._id), ip: req.ip, metadata: { name: role.name } }], { session })
    })
    if (!role) return res.status(404).json({ success: false, message: 'Custom role not found' })
    return res.json({ success: true, data: { role } })
  } catch (error) { return next(error) }
  finally { await session.endSession() }
})

module.exports = router
