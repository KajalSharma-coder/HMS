const { Router } = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const Department = require('../models/Department')
const Doctor = require('../models/Doctor')
const User = require('../models/User')
const { protect, requirePermission } = require('../middleware/auth')
const { hospitalFilter, resolveHospital } = require('../services/tenant')
const { recordAudit } = require('../utils/audit')

const router = Router()
router.use(protect)
const defaults = ['General Medicine', 'Cardiology', 'ENT', 'Gynecology', 'Dentistry', 'Orthopedics', 'Neurology', 'Dermatology', 'Pediatrics', 'Ophthalmology']
const slugify = (value) => value.toLowerCase().trim().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')

async function ensureDefaultDepartments(hospitalId) {
  await Promise.all(defaults.map((name) => Department.updateOne(
    { hospital: hospitalId, slug: slugify(name) },
    { $setOnInsert: { hospital: hospitalId, name, slug: slugify(name), isActive: true } },
    { upsert: true },
  )))
}
function sendScopeError(res, scope) { return res.status(scope.status).json({ success: false, message: scope.error }) }

router.get('/', requirePermission('departments:view'), async (req, res, next) => {
  try {
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    if (req.user.role !== 'super_admin' || req.query.hospital) {
      const scope = await resolveHospital(req, req.query.hospital)
      if (scope.error) return sendScopeError(res, scope)
      await ensureDefaultDepartments(scope.hospitalId)
    }
    const filter = hospitalFilter(req, req.query.hospital)
    if (req.query.status === 'active') filter.isActive = true
    if (req.query.status === 'inactive') filter.isActive = false
    const search = String(req.query.search || '').trim().slice(0, 80)
    if (search) filter.name = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    const page = Math.max(Number(req.query.page) || 1, 1)
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100)
    const [departments, total] = await Promise.all([
      Department.find(filter).populate('hospital', 'name code').populate('head', 'name employeeId jobTitle isActive').sort({ name: 1 }).skip((page - 1) * limit).limit(limit),
      Department.countDocuments(filter),
    ])
    const doctorMatch = { isActive: true }
    if (filter.hospital) doctorMatch.hospital = filter.hospital
    const counts = await Doctor.aggregate([
      { $match: doctorMatch },
      { $group: { _id: '$department', count: { $sum: 1 } } },
    ])
    const memberFilter = { department: { $ne: null }, role: { $nin: ['super_admin', 'hospital_admin'] } }
    if (filter.hospital) memberFilter.hospital = filter.hospital
    const memberCounts = await User.aggregate([{ $match: memberFilter }, { $group: { _id: '$department', count: { $sum: 1 } } }])
    const doctorCounts = new Map(counts.map((row) => [String(row._id), row.count])), members = new Map(memberCounts.map((row) => [String(row._id), row.count]))
    return res.json({ success: true, data: { departments: departments.map((department) => ({ ...department.toObject(), doctorCount: doctorCounts.get(String(department._id)) || 0, memberCount: members.get(String(department._id)) || 0 })), pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})

router.post('/', requirePermission('departments:create'), [body('name').trim().isLength({ min: 2, max: 80 }), body('description').optional().trim().isLength({ max: 300 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter a department name (2-80 characters)' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return sendScopeError(res, scope)
    if (!slugify(req.body.name)) return res.status(400).json({ success: false, message: 'Department name must include letters or numbers' })
    const department = await Department.create({ hospital: scope.hospitalId, name: req.body.name, slug: slugify(req.body.name), description: req.body.description || '' })
    await recordAudit(req, { action: 'department.create', hospital: scope.hospitalId, resource: 'Department', resourceId: department._id })
    return res.status(201).json({ success: true, data: { department } })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'A department with this name already exists in this hospital' })
    return next(error)
  }
})

router.get('/:id', requirePermission('departments:view'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid department id' })
    const department = await Department.findOne({ _id: req.params.id, ...hospitalFilter(req, req.query.hospital) }).populate('hospital', 'name code').populate('head', 'name employeeId jobTitle isActive')
    if (!department) return res.status(404).json({ success: false, message: 'Department not found' })
    const [doctorCount, memberCount] = await Promise.all([Doctor.countDocuments({ department: department._id, hospital: department.hospital._id, isActive: true }), User.countDocuments({ department: department._id, hospital: department.hospital._id, role: { $nin: ['super_admin', 'hospital_admin'] } })])
    return res.json({ success: true, data: { department: { ...department.toObject(), doctorCount, memberCount } } })
  } catch (error) { return next(error) }
})

router.put('/:id', requirePermission('departments:edit'), [body('name').optional().trim().isLength({ min: 2, max: 80 }), body('description').optional().trim().isLength({ max: 300 }), body('head').optional({ values: 'falsy' }).isMongoId()], async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid department id' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid department fields' })
    const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
    if (scope.error) return sendScopeError(res, scope)
    if (req.body.name !== undefined && !slugify(req.body.name)) return res.status(400).json({ success: false, message: 'Department name must include letters or numbers' })
    const session = await mongoose.startSession()
    let department
    try {
      await session.withTransaction(async () => {
        department = await Department.findOne({ _id: req.params.id, hospital: scope.hospitalId }).session(session)
        if (!department) return
        const previousHead = department.head ? String(department.head) : ''
        if (req.body.name !== undefined) { department.name = req.body.name; department.slug = slugify(req.body.name) }
        if (req.body.description !== undefined) department.description = req.body.description
        if (req.body.head !== undefined) {
          const nextHead = req.body.head || ''
          if (nextHead) {
            const user = await User.findOne({ _id: nextHead, hospital: scope.hospitalId, isActive: true, role: { $nin: ['hospital_admin', 'super_admin'] } }).session(session)
            if (!user) throw Object.assign(new Error('Select an active staff member from this hospital'), { status: 400 })
            user.department = department._id
            await user.save({ session })
            if (user.role === 'doctor') await Doctor.updateOne({ hospital: scope.hospitalId, user: user._id }, { $set: { department: department._id } }, { session })
            await Department.updateMany({ hospital: scope.hospitalId, head: user._id, _id: { $ne: department._id } }, { $set: { head: null } }, { session })
          }
          department.head = nextHead || null
        }
        await department.save({ session })
        await recordAudit(req, { action: req.body.head !== undefined && previousHead !== String(req.body.head || '') ? 'department.head.assign' : 'department.update', hospital: scope.hospitalId, resource: 'Department', resourceId: department._id, metadata: { fields: Object.keys(req.body).filter((key) => ['name', 'description', 'head'].includes(key)), ...(req.body.head !== undefined ? { previousHead: previousHead || null, head: req.body.head || null } : {}) } }, session)
      })
    } finally { await session.endSession() }
    if (!department) return res.status(404).json({ success: false, message: 'Department not found' })
    await department.populate([{ path: 'hospital', select: 'name code' }, { path: 'head', select: 'name employeeId jobTitle isActive' }])
    return res.json({ success: true, data: { department } })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'A department with this name already exists in this hospital' })
    return next(error)
  }
})

router.patch('/:id/toggle-status', requirePermission('departments:manage'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid department id' })
    const scope = await resolveHospital(req, req.body?.hospital || req.query.hospital)
    if (scope.error) return sendScopeError(res, scope)
    const department = await Department.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!department) return res.status(404).json({ success: false, message: 'Department not found' })
    department.isActive = !department.isActive
    await department.save()
    await recordAudit(req, { action: department.isActive ? 'department.activate' : 'department.deactivate', hospital: scope.hospitalId, resource: 'Department', resourceId: department._id })
    return res.json({ success: true, data: { department } })
  } catch (error) { return next(error) }
})

module.exports = router
