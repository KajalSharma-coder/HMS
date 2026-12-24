const { Router } = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const Patient = require('../models/Patient')
const { protect, requirePermission } = require('../middleware/auth')
const { hospitalFilter, resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')

const router = Router()
router.use(protect)
// Platform administrators manage tenants and aggregate metrics; clinical records stay in tenant workspaces.
router.use((req, res, next) => req.user.role === 'super_admin' ? res.status(403).json({ success: false, message: 'Patient records require an authorized hospital account' }) : next())
const phoneRule = /^[+\d][\d\s().-]{6,22}$/
const patientFields = [
  body('fullName').trim().isLength({ min: 2, max: 120 }),
  body('dateOfBirth').optional({ values: 'falsy' }).isISO8601().toDate(),
  body('age').optional({ values: 'falsy' }).isInt({ min: 0, max: 125 }).toInt(),
  body('gender').isIn(['female', 'male', 'other', 'prefer_not_to_say']),
  body('mobile').trim().matches(phoneRule),
  body('alternateMobile').optional({ values: 'falsy' }).trim().matches(phoneRule),
  body('email').optional({ values: 'falsy' }).isEmail().normalizeEmail(),
  body('address').optional().trim().isLength({ max: 500 }),
  body('bloodGroup').optional({ values: 'falsy' }).isIn(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
  body('emergencyContactName').optional().trim().isLength({ max: 100 }),
  body('emergencyContactMobile').optional({ values: 'falsy' }).trim().matches(phoneRule),
  body('guardianName').optional().trim().isLength({ max: 100 }),
  body('guardianMobile').optional({ values: 'falsy' }).trim().matches(phoneRule),
  body('allergyStatus').optional().isIn(['unknown', 'none_known', 'confirmed']),
  body('allergies').optional().isArray({ max: 40 }),
  body('allergies.*').optional().isString().trim().isLength({ max: 120 }),
  body('chronicConditions').optional().isArray({ max: 40 }),
  body('chronicConditions.*').optional().isString().trim().isLength({ max: 120 }),
  body('previousMedicalHistory').optional().isString().trim().isLength({ max: 4000 }),
  body('visitType').optional().isIn(['', 'general_illness', 'accident', 'emergency', 'surgery', 'routine_checkup', 'follow_up', 'maternity', 'other']),
body('arrivalSource').optional().isIn(['', 'self_walk_in', 'doctor_referral', 'hospital_referral', 'ambulance', 'other']),
body('arrivalSourceDetails').optional().isString().trim().isLength({ max: 300 }),
body('billingCategory').optional().isIn(['self_pay', 'health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored', 'other']),
body('billingInsurance').optional().isObject(),
  body('chiefComplaint').optional().isString().trim().isLength({ max: 1000 }),
  body('medicalCondition').optional().isString().trim().isLength({ max: 1000 }),
]
const listProjection = 'patientId fullName dateOfBirth age gender mobile email bloodGroup allergyStatus visitType arrivalSource arrivalSourceDetails billingCategory billingInsurance medicalCondition isActive registrationDate createdAt'
const profileProjection = '-__v'
const sendScopeError = (res, scope) => res.status(scope.status).json({ success: false, message: scope.error })
function parsePagination(query) {
  const page = Math.max(Number.parseInt(query.page, 10) || 1, 1)
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 20, 1), 100)
  return { page, limit }
}

router.get('/', requirePermission('patients:view'), async (req, res, next) => {
  try {
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const filter = hospitalFilter(req, req.query.hospital)
    if (req.user.role === 'nursing_staff') {
      const { assignedPatientIdsForNurse } = require('../services/nursingScope')
      filter._id = { $in: await assignedPatientIdsForNurse(filter.hospital, req.user) }
    }
    const search = String(req.query.search || '').trim().slice(0, 80)
    if (search) {
      const safe = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [{ patientId: new RegExp(`^${safe}$`, 'i') }, { fullName: new RegExp(safe, 'i') }, { mobile: new RegExp(safe, 'i') }]
    }
    if (['female', 'male', 'other', 'prefer_not_to_say'].includes(req.query.gender)) filter.gender = req.query.gender
    if (req.query.status === 'active') filter.isActive = true
    if (req.query.status === 'inactive') filter.isActive = false
    if (['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].includes(req.query.bloodGroup)) filter.bloodGroup = req.query.bloodGroup
    const { page, limit } = parsePagination(req.query)
    const [patients, total] = await Promise.all([
      Patient.find(filter).select(listProjection).sort({ registrationDate: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
      Patient.countDocuments(filter),
    ])
    return res.json({ success: true, data: { patients, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})

router.post('/', requirePermission('patients:create'), patientFields, async (req, res, next) => {
  try {
    if (!req.body.dateOfBirth && req.body.age === undefined) return res.status(400).json({ success: false, message: 'Date of birth or age is required' })
    if (req.body.dateOfBirth && new Date(req.body.dateOfBirth) > new Date()) return res.status(400).json({ success: false, message: 'Date of birth cannot be in the future' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check the patient details and try again' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return sendScopeError(res, scope)
    const normalizedMobile = String(req.body.mobile || '').replace(/\D/g, '').slice(-10)
    const normalizedName = String(req.body.fullName || '').trim().toLowerCase()
    if (normalizedMobile && normalizedName && !req.body.allowDuplicate) {
      const candidates = await Patient.find({
        hospital: scope.hospitalId,
        isActive: true,
        mobile: new RegExp(`${normalizedMobile}$`),
      }).select('fullName patientId').lean()
      const dup = candidates.find(c => String(c.fullName || '').trim().toLowerCase() === normalizedName)
      if (dup) {
        return res.status(409).json({
          success: false,
          message: `A patient with this name and mobile number is already registered (${dup.patientId})`,
          existingPatientId: dup.patientId,
        })
      }
    }
    const patientId = await nextIdentifier('HMS')
    const allergies = Array.isArray(req.body.allergies) ? req.body.allergies.map((a) => String(a).trim()).filter(Boolean) : []
    const allergyStatus = req.body.allergyStatus || (allergies.length ? 'confirmed' : 'unknown')
    const chronicConditions = Array.isArray(req.body.chronicConditions) ? req.body.chronicConditions.map((c) => String(c).trim()).filter(Boolean) : []
    const initialHistory = (req.body.visitType || req.body.chiefComplaint || req.body.medicalCondition) ? [{
      encounterType: 'registration',
      encounterRef: patientId,
      visitType: req.body.visitType || '',
      chiefComplaint: req.body.chiefComplaint || '',
      medicalCondition: req.body.medicalCondition || '',
      recordedBy: req.user._id,
      recordedByRole: req.user.role,
      recordedAt: new Date(),
    }] : []
    const allowed = ['fullName', 'dateOfBirth', 'age', 'gender', 'mobile', 'whatsappNumber', 'whatsappCountryCode', 'preferredLanguage', 'alternateMobile', 'email', 'address', 'bloodGroup', 'emergencyContactName', 'emergencyContactMobile', 'guardianName', 'guardianMobile', 'previousMedicalHistory', 'visitType', 'arrivalSource', 'arrivalSourceDetails', 'billingCategory', 'billingInsurance', 'chiefComplaint', 'medicalCondition']
    const payload = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)))
    const patient = await Patient.create({
      ...payload,
      patientId,
      hospital: scope.hospitalId,
      email: req.body.email || '',
      bloodGroup: req.body.bloodGroup || '',
      allergies: allergyStatus === 'none_known' ? [] : allergies,
      allergyStatus,
      chronicConditions,
      clinicalHistory: initialHistory,
    })
    await recordAudit(req, { action: 'patient.create', hospital: scope.hospitalId, resource: 'Patient', resourceId: patient._id })
    return res.status(201).json({ success: true, data: { patient } })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'This patient ID is already in use. Please retry.' })
    return next(error)
  }
})

function patientLookup(req) {
  const tenant = hospitalFilter(req, req.query.hospital)
  const id = req.params.id
  const idFilter = mongoose.isValidObjectId(id) ? { _id: id } : { patientId: id.toUpperCase() }
  return { ...tenant, ...idFilter }
}

router.get('/:id', requirePermission('patients:view'), async (req, res, next) => {
  try {
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const patient = await Patient.findOne(patientLookup(req)).select(profileProjection)
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })
    return res.json({ success: true, data: { patient } })
  } catch (error) { return next(error) }
})

router.put('/:id', requirePermission('patients:edit'), patientFields, async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check the patient details and try again' })
    if (req.body.dateOfBirth && new Date(req.body.dateOfBirth) > new Date()) return res.status(400).json({ success: false, message: 'Date of birth cannot be in the future' })
    const filter = patientLookup(req)
    const editable = ['fullName', 'dateOfBirth', 'age', 'gender', 'mobile', 'alternateMobile', 'email', 'address', 'bloodGroup', 'emergencyContactName', 'emergencyContactMobile', 'guardianName', 'guardianMobile', 'allergyStatus', 'allergies', 'chronicConditions', 'previousMedicalHistory', 'visitType', 'arrivalSource', 'arrivalSourceDetails', 'billingCategory', 'billingInsurance', 'chiefComplaint', 'medicalCondition']
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => editable.includes(key)))
    if (updates.allergyStatus === 'none_known') updates.allergies = []
    else if (Array.isArray(updates.allergies) && updates.allergies.length && !updates.allergyStatus) updates.allergyStatus = 'confirmed'
    if (updates.email === undefined && req.body.email === '') updates.email = ''
    if (updates.bloodGroup === undefined && req.body.bloodGroup === '') updates.bloodGroup = ''
    const patient = await Patient.findOneAndUpdate(filter, { $set: updates }, { returnDocument: 'after', runValidators: true }).select(profileProjection)
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })
    await recordAudit(req, { action: 'patient.update', hospital: patient.hospital, resource: 'Patient', resourceId: patient._id })
    return res.json({ success: true, data: { patient } })
  } catch (error) { return next(error) }
})

router.patch('/:id/toggle-status', requirePermission('patients:manage'), async (req, res, next) => {
  try {
    const patient = await Patient.findOne(patientLookup(req))
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })
    patient.isActive = !patient.isActive
    patient.authVersion = Number(patient.authVersion || 0) + 1
    await patient.save()
    await recordAudit(req, { action: patient.isActive ? 'patient.activate' : 'patient.deactivate', hospital: patient.hospital, resource: 'Patient', resourceId: patient._id })
    return res.json({ success: true, data: { patient: { patientId: patient.patientId, isActive: patient.isActive } } })
  } catch (error) { return next(error) }
})

module.exports = router
