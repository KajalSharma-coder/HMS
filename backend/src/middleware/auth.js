const jwt = require('jsonwebtoken')
const User = require('../models/User')
const { ROLE_PERMISSIONS } = require('../config/constants')
const Doctor = require('../models/Doctor')
const { PERMISSIONS } = require('../config/constants')

function resolveEffectivePermissions(user) {
  if (user.role === 'super_admin') return ['*']
  let base
  if (user.customRole) {
    const role = user.customRole
    const roleHospital = role.hospital?._id || role.hospital
    base = role.isActive && String(roleHospital) === String(user.hospital?._id || user.hospital) ? role.permissions || [] : []
  } else base = user.customPermissions?.length ? user.customPermissions : ROLE_PERMISSIONS[user.role] || []
  const allow = user.permissionOverrides?.allow || [], deny = new Set(user.permissionOverrides?.deny || [])
  const effective = new Set(base.includes('*') ? PERMISSIONS : base)
  for (const permission of allow) effective.add(permission)
  for (const permission of deny) effective.delete(permission)
  return [...effective]
}
async function protect(req, res, next) {
  try {
    const token = req.cookies?.[process.env.COOKIE_NAME || 'hms_token']
    if (!token) return res.status(401).json({ success: false, message: 'Please sign in to continue' })
    const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'careflow-hms', algorithms: ['HS256'] })
    const user = await User.findById(payload.sub).populate('hospital', 'name code isActive settings.modules').populate('customRole')
    if (!user || !user.isActive) return res.status(401).json({ success: false, message: 'Account is unavailable' })
    if (payload.authVersion !== undefined && payload.authVersion !== user.authVersion) return res.status(401).json({ success: false, message: 'Session permissions changed. Please sign in again.' })
    if (user.hospital && !user.hospital.isActive) return res.status(403).json({ success: false, message: 'Hospital account is inactive' })
    req.user = user
    req.user.effectivePermissions = resolveEffectivePermissions(user)
    if (user.role === 'doctor') { const doctor = await Doctor.findOne({ user: user._id, hospital: user.hospital?._id, isActive: true }).select('_id'); req.user.doctorProfileId = doctor?._id || null }
    return next()
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') return res.status(401).json({ success: false, message: 'Session expired. Please sign in again.' })
    return next(error)
  }
}
function requireRoles(...roles) { return (req, res, next) => roles.includes(req.user?.role) ? next() : res.status(403).json({ success: false, message: 'You do not have access to this resource' }) }
function requirePermission(permission) {
  return requireAnyPermission(permission)
}
function requireAnyPermission(...requested) { return (req, res, next) => { const permissions = req.user?.effectivePermissions || resolveEffectivePermissions(req.user || {}); if (!permissions.includes('*') && !requested.some(permission => permissions.includes(permission))) return res.status(403).json({ success: false, message: 'You do not have permission to perform this action' }); if (req.user?.role !== 'super_admin') { const aliases = { patients: 'patients', doctors: 'doctors', departments: 'departments', users: 'staff', appointments: 'appointments', tests: 'tests', admissions: 'admissions', discharges: 'discharges', revisits: 'revisits', accounts: 'accounts', pharmacy: 'pharmacy', inventory: 'inventory', purchase: 'inventory', analytics: 'reports', audit: 'audit', reports: 'reports', notifications: 'notifications' }; const modules = req.user?.hospital?.settings?.modules || {}; const disabled = requested.some(permission => { const module = aliases[permission.split(':')[0]]; return module && modules[module] === false }); if (disabled) return res.status(403).json({ success: false, message: 'This module is disabled for this hospital' }) } return next() } }
function publicUser(user) { const department = user.department?._id ? { id: String(user.department._id), name: user.department.name } : user.department ? { id: String(user.department), name: '' } : null; const customRole = user.customRole?._id ? { id: String(user.customRole._id), name: user.customRole.name, isActive: user.customRole.isActive } : null; return { id: user._id, name: user.name, email: user.email, mobile: user.mobile || '', jobTitle: user.jobTitle || '', employeeId: user.employeeId || '', department, role: user.role, customRole, permissionOverrides: user.permissionOverrides || { allow: [], deny: [] }, isActive: user.isActive, mustChangePassword: Boolean(user.mustChangePassword), hospital: user.hospital ? { id: user.hospital._id, name: user.hospital.name, code: user.hospital.code, modules: user.hospital.settings?.modules || {} } : null, permissions: user.effectivePermissions || resolveEffectivePermissions(user) } }
module.exports = { protect, requireRoles, requirePermission, requireAnyPermission, publicUser, resolveEffectivePermissions }
