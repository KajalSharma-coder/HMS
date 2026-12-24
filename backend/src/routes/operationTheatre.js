const { Router } = require('express')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const {
  OperationTheatre,
  SurgicalProcedure,
  SurgeryCase,
  THEATRE_STATUSES,
  SOURCE_TYPES,
  URGENCY_LEVELS,
  CASE_STATUSES,
  TEAM_ROLES,
  CONSENT_TYPES,
} = require('../models/OperationTheatre')
const Patient = require('../models/Patient')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const Bed = require('../models/Bed')
const Admission = require('../models/Admission')
const EmergencyCase = require('../models/EmergencyCase')
const Payment = require('../models/Payment')
const Invoice = require('../models/Invoice')
const Refund = require('../models/Refund')
const LedgerEntry = require('../models/LedgerEntry')
const { InventoryItem, InventoryStock, Warehouse, StockMovement } = require('../models/Operations')
const { protect, requirePermission } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { requirePatientPortal } = require('../middleware/patientPortal')
const { resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { notifyStaff } = require('../services/staffNotifications')
const { capture, generateInvoice } = require('../services/payments')

const router = Router()
const OFFLINE_PAYMENT_MODES = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']

const ALLOWED_TRANSITIONS = Object.freeze({
  requested: ['scheduled', 'pre_op_pending', 'patient_in_theatre', 'postponed', 'cancelled'],
  scheduled: ['pre_op_pending', 'preparation_in_progress', 'ready_for_surgery', 'patient_in_theatre', 'postponed', 'cancelled'],
  pre_op_pending: ['preparation_in_progress', 'ready_for_surgery', 'patient_in_theatre', 'postponed', 'cancelled'],
  preparation_in_progress: ['ready_for_surgery', 'patient_in_theatre', 'postponed', 'cancelled'],
  ready_for_surgery: ['patient_in_theatre', 'postponed', 'cancelled'],
  patient_in_theatre: ['surgery_in_progress', 'postponed', 'cancelled'],
  surgery_in_progress: ['surgery_completed'],
  surgery_completed: ['recovery', 'transferred_to_ward_icu'],
  recovery: ['transferred_to_ward_icu', 'discharged_closed'],
  transferred_to_ward_icu: ['discharged_closed'],
  discharged_closed: [],
  postponed: ['scheduled', 'pre_op_pending', 'cancelled'],
  cancelled: [],
})

function isObjectId(v) { return mongoose.isValidObjectId(v) }
function caseQuery(idParam, hospitalId) {
  return isObjectId(idParam)
    ? { _id: idParam, hospital: hospitalId }
    : { caseNumber: String(idParam).trim().toUpperCase(), hospital: hospitalId }
}
function hasPerm(user, perm) {
  if (!user) return false
  if (user.role === 'super_admin' || user.role === 'hospital_admin') return true
  const perms = user.effectivePermissions || user.permissions || []
  return perms.includes('*') || perms.includes(perm)
}

// ── Deployment Safety: Fail-Closed Index Write-Guard ─────────────────────────
const REQUIRED_INDEXES = [
  { model: OperationTheatre, name: 'hospital_1_theatreCode_1', unique: true },
  { model: SurgicalProcedure, name: 'hospital_1_code_1', unique: true },
  { model: SurgeryCase, name: 'hospital_1_caseNumber_1', unique: true },
  { model: SurgeryCase, name: 'hospital_1_requestKey_1', unique: true },
  { model: SurgeryCase, name: 'hospital_1_theatre_1_scheduledStart_1_scheduledEnd_1', unique: false },
]

let cachedIndexOkUntil = 0
async function verifyOtIndexes() {
  if (Date.now() < cachedIndexOkUntil) return { ok: true, missing: [] }
  const missing = []
  for (const spec of REQUIRED_INDEXES) {
    let indexes = []
    try { indexes = await spec.model.collection.indexes() } catch { missing.push(`${spec.model.collection.collectionName}.${spec.name}`); continue }
    const found = indexes.find((i) => i.name === spec.name)
    if (!found || (spec.unique && !found.unique)) missing.push(`${spec.model.collection.collectionName}.${spec.name}`)
  }
  if (missing.length === 0) {
    cachedIndexOkUntil = Date.now() + 60_000
    return { ok: true, missing: [] }
  }
  return { ok: false, missing }
}

async function requireOtIndexes(req, res, next) {
  try {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next()
    const check = await verifyOtIndexes()
    if (!check.ok) {
      return res.status(503).json({
        success: false,
        code: 'OT_INDEXES_NOT_READY',
        message: 'Operation Theatre writes are disabled until required database uniqueness and scheduling indexes are verified.',
        missingIndexes: check.missing,
      })
    }
    return next()
  } catch (err) {
    return next(err)
  }
}

// ── Patient Portal: Released Surgery Summaries Only (No Drafts / Internal Notes) ─
router.get('/portal/:slug/surgeries', requirePatientPortal, async (req, res, next) => {
  try {
    const hospital = await Hospital.findOne({ publicSlug: req.params.slug, isActive: true }).select('_id').lean()
    if (!hospital || String(hospital._id) !== String(req.patientPortal.hospitalId)) {
      return res.status(403).json({ success: false, message: 'Forbidden' })
    }
    const cases = await SurgeryCase.find({
      hospital: hospital._id,
      patient: req.patientPortal.patientId,
      releasedToPortal: true,
    })
      .select('caseNumber procedureName category urgency status scheduledStart releasedAt releasedSummary')
      .sort({ releasedAt: -1 })
      .limit(50)
      .lean()
    return res.json({ success: true, data: { surgeries: cases } })
  } catch (err) {
    return next(err)
  }
})

// Authenticated staff routes
router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'ot' }))
router.use(requireOtIndexes)

// ── Summary KPIs ─────────────────────────────────────────────────────────────
router.get('/summary', requirePermission('ot:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }
    const [byStatusAgg, byUrgencyAgg, theatreAgg, idxStatus] = await Promise.all([
      SurgeryCase.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      SurgeryCase.aggregate([{ $match: { ...match, status: { $nin: ['cancelled', 'discharged_closed'] } } }, { $group: { _id: '$urgency', count: { $sum: 1 } } }]),
      OperationTheatre.aggregate([{ $match: { ...match, isActive: true } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      verifyOtIndexes(),
    ])
    const byStatus = Object.fromEntries(byStatusAgg.map((r) => [r._id, r.count]))
    const byUrgency = Object.fromEntries(byUrgencyAgg.map((r) => [r._id, r.count]))
    const theatres = Object.fromEntries(theatreAgg.map((r) => [r._id, r.count]))
    return res.json({
      success: true,
      data: {
        totalCases: Object.values(byStatus).reduce((a, b) => a + b, 0),
        scheduledCount: byStatus.scheduled || 0,
        inProgressCount: (byStatus.patient_in_theatre || 0) + (byStatus.surgery_in_progress || 0),
        recoveryCount: byStatus.recovery || 0,
        completedCount: (byStatus.surgery_completed || 0) + (byStatus.transferred_to_ward_icu || 0) + (byStatus.discharged_closed || 0),
        emergencyActive: byUrgency.emergency || 0,
        theatresAvailable: theatres.available || 0,
        theatresMaintenance: (theatres.maintenance || 0) + (theatres.out_of_service || 0),
        indexesReady: idxStatus.ok,
        byStatus,
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Operation Theatre Master Management ──────────────────────────────────────
router.get('/theatres', requirePermission('ot:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const theatres = await OperationTheatre.find({ hospital: scope.hospitalId }).sort({ theatreCode: 1 }).limit(100).lean()
    return res.json({ success: true, data: { theatres } })
  } catch (err) { return next(err) }
})

router.post('/theatres', requirePermission('ot:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.theatreCode || !b.name) return res.status(400).json({ success: false, message: 'theatreCode and name are required' })
    const theatre = await OperationTheatre.create({
      hospital: scope.hospitalId,
      theatreCode: String(b.theatreCode).trim().toUpperCase(),
      name: String(b.name).trim(),
      location: String(b.location || '').trim(),
      supportedCategories: Array.isArray(b.supportedCategories) ? b.supportedCategories.map(String) : [],
      equipmentList: Array.isArray(b.equipmentList) ? b.equipmentList : [],
      operatingHours: b.operatingHours || { start: '08:00', end: '20:00', is24x7: false },
      status: THEATRE_STATUSES.includes(b.status) ? b.status : 'available',
      maintenanceNotes: String(b.maintenanceNotes || '').trim(),
      isActive: b.isActive !== false,
    })
    return res.status(201).json({ success: true, data: { theatre } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Theatre code already exists in this hospital' })
    return next(err)
  }
})

router.patch('/theatres/:id', requirePermission('ot:equipment'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const update = {}
    if (THEATRE_STATUSES.includes(req.body?.status)) update.status = req.body.status
    if (['clean', 'in_progress', 'pending'].includes(req.body?.cleaningStatus)) update.cleaningStatus = req.body.cleaningStatus
    if (req.body?.maintenanceNotes !== undefined) update.maintenanceNotes = String(req.body.maintenanceNotes).trim().slice(0, 1000)
    if (req.body?.isActive !== undefined) update.isActive = Boolean(req.body.isActive)
    const theatre = await OperationTheatre.findOneAndUpdate({ _id: req.params.id, hospital: scope.hospitalId }, { $set: update }, { returnDocument: 'after' })
    if (!theatre) return res.status(404).json({ success: false, message: 'Operation theatre not found' })
    return res.json({ success: true, data: { theatre } })
  } catch (err) { return next(err) }
})

// ── Surgical Procedure Catalog ───────────────────────────────────────────────
router.get('/procedures', requirePermission('ot:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.active === 'true') filter.isActive = true
    const procedures = await SurgicalProcedure.find(filter).sort({ category: 1, name: 1 }).limit(200).lean()
    return res.json({ success: true, data: { procedures } })
  } catch (err) { return next(err) }
})

router.post('/procedures', requirePermission('ot:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.code || !b.name) return res.status(400).json({ success: false, message: 'code and name are required' })
    const chargePaise = Number(b.chargePaise ?? Math.round(Number(b.price || 0) * 100))
    if (!Number.isFinite(chargePaise) || chargePaise < 0) return res.status(400).json({ success: false, message: 'Invalid chargePaise' })
    const proc = await SurgicalProcedure.create({
      hospital: scope.hospitalId,
      code: String(b.code).trim().toUpperCase(),
      name: String(b.name).trim(),
      specialty: String(b.specialty || '').trim(),
      category: String(b.category || 'general').trim(),
      estimatedMinutes: Math.min(Math.max(Number(b.estimatedMinutes) || 60, 15), 1440),
      chargePaise,
      theatreChargePaise: Math.max(0, Number(b.theatreChargePaise) || 0),
      surgeonChargePaise: Math.max(0, Number(b.surgeonChargePaise) || 0),
      anaesthesiaChargePaise: Math.max(0, Number(b.anaesthesiaChargePaise) || 0),
      requiredEquipment: Array.isArray(b.requiredEquipment) ? b.requiredEquipment.map(String) : [],
      preparationInstructions: String(b.preparationInstructions || '').trim(),
      requiredStaffConfig: b.requiredStaffConfig || undefined,
      approvedBy: req.user._id,
      isActive: b.isActive !== false,
    })
    return res.status(201).json({ success: true, data: { procedure: proc } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Procedure code already exists in this hospital' })
    return next(err)
  }
})

// ── Surgery Registration & Listing ───────────────────────────────────────────
router.get('/cases', requirePermission('ot:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.status && CASE_STATUSES.includes(req.query.status)) filter.status = req.query.status
    if (req.query.urgency && URGENCY_LEVELS.includes(req.query.urgency)) filter.urgency = req.query.urgency
    if (req.query.sourceType && SOURCE_TYPES.includes(req.query.sourceType)) filter.sourceType = req.query.sourceType
    if (req.query.theatre && isObjectId(req.query.theatre)) filter.theatre = req.query.theatre
    if (req.query.from || req.query.to) {
      filter.scheduledStart = {}
      if (req.query.from) filter.scheduledStart.$gte = new Date(req.query.from)
      if (req.query.to) filter.scheduledStart.$lte = new Date(req.query.to)
    }
    if (req.query.search) {
      const re = new RegExp(String(req.query.search).trim().slice(0, 48).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      filter.$or = [{ caseNumber: re }, { procedureName: re }, { clinicalIndication: re }]
    }
    const page = Math.max(Number(req.query.page) || 1, 1)
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100)
    const [cases, total] = await Promise.all([
      SurgeryCase.find(filter)
        .populate('patient', 'patientId fullName age gender mobile')
        .populate('theatre', 'theatreCode name status location')
        .populate('operatingSurgeon', 'name role')
        .populate('emergencyCase', 'caseNumber triagePriority')
        .sort({ scheduledStart: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      SurgeryCase.countDocuments(filter),
    ])
    return res.json({ success: true, data: { cases, pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 } } })
  } catch (err) { return next(err) }
})

router.post('/cases', requirePermission('ot:create'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const requestKey = String(req.headers['idempotency-key'] || b.requestKey || '').trim().slice(0, 64)
    if (requestKey) {
      const dup = await SurgeryCase.findOne({ hospital: scope.hospitalId, requestKey }).lean()
      if (dup) return res.status(200).json({ success: true, duplicate: true, data: { surgeryCase: dup } })
    }
    const patient = await Patient.findOne({
      ...(isObjectId(b.patient) ? { _id: b.patient } : { patientId: String(b.patientId || '').trim().toUpperCase() }),
      hospital: scope.hospitalId,
    }).select('_id').lean()
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found in this hospital' })

    const procedure = await SurgicalProcedure.findOne({
      ...(isObjectId(b.procedureId) ? { _id: b.procedureId } : { code: String(b.procedureCode || '').trim().toUpperCase() }),
      hospital: scope.hospitalId,
      isActive: true,
    }).lean()
    if (!procedure) return res.status(404).json({ success: false, message: 'Active surgical procedure not found' })

    const clinicalIndication = String(b.clinicalIndication || '').trim()
    if (clinicalIndication.length < 2) return res.status(400).json({ success: false, message: 'clinicalIndication is required' })

    const sourceType = SOURCE_TYPES.includes(b.sourceType) ? b.sourceType : 'ipd'
    const urgency = URGENCY_LEVELS.includes(b.urgency) ? b.urgency : (sourceType === 'emergency' ? 'emergency' : 'elective')

    let emergencyCaseId = null
    if (b.emergencyCaseId && isObjectId(b.emergencyCaseId)) {
      const ec = await EmergencyCase.findOne({ _id: b.emergencyCaseId, hospital: scope.hospitalId }).select('_id').lean()
      if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })
      emergencyCaseId = ec._id
    }

    const totalChargePaise = procedure.chargePaise + (procedure.theatreChargePaise || 0) + (procedure.surgeonChargePaise || 0) + (procedure.anaesthesiaChargePaise || 0)
    const caseNumber = await nextIdentifier('OT')

    const created = await SurgeryCase.create({
      caseNumber,
      requestKey,
      hospital: scope.hospitalId,
      patient: patient._id,
      sourceType,
      urgency,
      appointment: isObjectId(b.appointmentId) ? b.appointmentId : null,
      admission: isObjectId(b.admissionId) ? b.admissionId : null,
      emergencyCase: emergencyCaseId,
      procedure: procedure._id,
      procedureName: procedure.name,
      category: procedure.category,
      operatingSurgeon: isObjectId(b.operatingSurgeonId) ? b.operatingSurgeonId : null,
      clinicalIndication,
      diagnosis: String(b.diagnosis || '').trim().slice(0, 2000),
      medicalHistory: String(b.medicalHistory || '').trim().slice(0, 4000),
      specialRequirements: String(b.specialRequirements || '').trim().slice(0, 1000),
      requestedDate: b.requestedDate ? new Date(b.requestedDate) : new Date(),
      estimatedMinutes: Math.min(Math.max(Number(b.estimatedMinutes) || procedure.estimatedMinutes || 60, 15), 1440),
      requestedBy: req.user._id,
      chargePaise: totalChargePaise,
      status: 'requested',
      statusHistory: [{ fromStatus: '', toStatus: 'requested', reason: `Registered (${sourceType}/${urgency})`, actor: req.user._id, at: new Date() }],
    })

    await recordAudit(req, {
      action: 'ot.case.create',
      hospital: scope.hospitalId,
      resource: 'SurgeryCase',
      resourceId: String(created._id),
      details: { caseNumber, sourceType, urgency, procedureCode: procedure.code },
    })

    return res.status(201).json({ success: true, data: { surgeryCase: created } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate surgery case prevented' })
    return next(err)
  }
})

router.get('/cases/:id', requirePermission('ot:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
      .populate('patient', 'patientId fullName age gender mobile allergyStatus allergies')
      .populate('theatre', 'theatreCode name location status')
      .populate('operatingSurgeon', 'name role')
      .populate('team.user', 'name role')
      .populate('recovery.bed', 'bedNumber category status')
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    return res.json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Transaction-Safe OT Scheduling (Theatre + Staff Conflict Prevention) ─────
router.post('/cases/:id/schedule', requirePermission('ot:schedule'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const { theatreId, scheduledStart, durationMinutes, prepBufferMinutes, cleanBufferMinutes, reason, exclusiveEquipment } = req.body || {}
    if (!isObjectId(theatreId) || !scheduledStart) {
      return res.status(400).json({ success: false, message: 'theatreId and scheduledStart are required' })
    }
    const start = new Date(scheduledStart)
    const prep = Math.min(Math.max(Number(prepBufferMinutes ?? 15), 0), 120)
    const clean = Math.min(Math.max(Number(cleanBufferMinutes ?? 15), 0), 120)
    const dur = Math.min(Math.max(Number(durationMinutes) || 60, 15), 1440)
    const blockStart = new Date(start.getTime() - prep * 60000)
    const blockEnd = new Date(start.getTime() + (dur + clean) * 60000)
    const eqList = Array.isArray(exclusiveEquipment)
      ? exclusiveEquipment.map((e) => String(e).trim().toUpperCase()).filter(Boolean)
      : []

    let updated
    await session.withTransaction(async () => {
      // Hospital-scoped serialization lock prevents cross-theatre MVCC write skew
      // for shared clinicians (surgeon/anaesthetist/nurse) and exclusive equipment.
      await Hospital.findOneAndUpdate(
        { _id: scope.hospitalId },
        { $inc: { __v: 1 } },
        { session }
      )

      const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId)).session(session)
      if (!sc) throw Object.assign(new Error('Surgery case not found'), { status: 404 })
      if (['cancelled', 'discharged_closed'].includes(sc.status)) {
        throw Object.assign(new Error('Cannot schedule a cancelled or closed surgery case'), { status: 409 })
      }
      const theatre = await OperationTheatre.findOne({ _id: theatreId, hospital: scope.hospitalId, isActive: true }).session(session)
      if (!theatre) throw Object.assign(new Error('Operation theatre not found'), { status: 404 })
      if (['maintenance', 'out_of_service'].includes(theatre.status)) {
        throw Object.assign(new Error(`Theatre is unavailable (${theatre.status})`), { status: 409 })
      }

      const overlap = await SurgeryCase.findOne({
        hospital: scope.hospitalId,
        theatre: theatre._id,
        _id: { $ne: sc._id },
        status: { $nin: ['cancelled', 'postponed', 'discharged_closed'] },
        scheduledStart: { $lt: blockEnd },
        scheduledEnd: { $gt: blockStart },
      }).session(session)
      if (overlap) {
        throw Object.assign(new Error(`Theatre already reserved by ${overlap.caseNumber} during that time window`), { status: 409 })
      }

      // Check overlapping clinical staff across ALL theatres in this hospital
      const staffIds = new Set()
      if (sc.operatingSurgeon) staffIds.add(String(sc.operatingSurgeon))
      for (const m of sc.team || []) if (m.user) staffIds.add(String(m.user))
      if (staffIds.size > 0) {
        const ids = Array.from(staffIds).map((id) => new mongoose.Types.ObjectId(id))
        const staffConflict = await SurgeryCase.findOne({
          hospital: scope.hospitalId,
          _id: { $ne: sc._id },
          status: { $nin: ['cancelled', 'postponed', 'discharged_closed'] },
          scheduledStart: { $lt: blockEnd },
          scheduledEnd: { $gt: blockStart },
          $or: [{ operatingSurgeon: { $in: ids } }, { 'team.user': { $in: ids } }],
        }).session(session)
        if (staffConflict) {
          throw Object.assign(new Error(`Assigned clinical staff conflict with ${staffConflict.caseNumber}`), { status: 409 })
        }
      }

      // Check overlapping exclusive equipment across ALL theatres in this hospital
      const requestedEq = eqList.length > 0 ? eqList : (sc.exclusiveEquipment || [])
      if (requestedEq.length > 0) {
        const eqConflict = await SurgeryCase.findOne({
          hospital: scope.hospitalId,
          _id: { $ne: sc._id },
          status: { $nin: ['cancelled', 'postponed', 'discharged_closed'] },
          scheduledStart: { $lt: blockEnd },
          scheduledEnd: { $gt: blockStart },
          exclusiveEquipment: { $in: requestedEq },
        }).session(session)
        if (eqConflict) {
          throw Object.assign(new Error(`Exclusive equipment conflict with ${eqConflict.caseNumber}`), { status: 409 })
        }
      }

      const prev = sc.status
      sc.theatre = theatre._id
      sc.scheduledStart = start
      sc.scheduledEnd = blockEnd
      sc.prepBufferMinutes = prep
      sc.cleanBufferMinutes = clean
      if (eqList.length > 0) sc.exclusiveEquipment = eqList
      if (['requested', 'postponed'].includes(prev)) {
        sc.status = 'scheduled'
        sc.statusHistory.push({ fromStatus: prev, toStatus: 'scheduled', reason: String(reason || 'OT slot reserved').trim(), actor: req.user._id, at: new Date() })
      }
      await sc.save({ session })
      updated = sc
    })

    void notifyStaff({
      hospitalId: scope.hospitalId,
      roles: ['doctor', 'nursing_staff', 'hospital_admin'],
      title: `Surgery Scheduled: ${updated.caseNumber}`,
      message: `${updated.procedureName} scheduled at ${start.toISOString()}`,
      category: 'ot',
      referenceId: String(updated._id),
    }).catch(() => {})

    return res.json({ success: true, data: { surgeryCase: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Surgical Team Assignment (Transaction-Safe Cross-Theatre Conflict Check) ──
router.post('/cases/:id/team', requirePermission('ot:team'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const { userId, role, handoverNote } = req.body || {}
    if (!isObjectId(userId) || !TEAM_ROLES.includes(role)) {
      return res.status(400).json({ success: false, message: `Valid userId and role (${TEAM_ROLES.join(', ')}) required` })
    }

    let updated
    await session.withTransaction(async () => {
      // Acquire the same hospital-scoped serialization lock used by /schedule
      await Hospital.findOneAndUpdate(
        { _id: scope.hospitalId },
        { $inc: { __v: 1 } },
        { session }
      )

      const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId)).session(session)
      if (!sc) throw Object.assign(new Error('Surgery case not found'), { status: 404 })
      const staff = await User.findOne({ _id: userId, hospital: scope.hospitalId, isActive: true }).select('_id name role').session(session).lean()
      if (!staff) throw Object.assign(new Error('Active staff member not found in this hospital'), { status: 404 })

      // If this case already has a scheduled window, prevent assigning staff already
      // booked on an overlapping case in ANY theatre in this hospital.
      if (sc.scheduledStart && sc.scheduledEnd) {
        const blockStart = new Date(sc.scheduledStart.getTime() - (sc.prepBufferMinutes || 0) * 60000)
        const blockEnd = sc.scheduledEnd
        const staffConflict = await SurgeryCase.findOne({
          hospital: scope.hospitalId,
          _id: { $ne: sc._id },
          status: { $nin: ['cancelled', 'postponed', 'discharged_closed'] },
          scheduledStart: { $lt: blockEnd },
          scheduledEnd: { $gt: blockStart },
          $or: [{ operatingSurgeon: staff._id }, { 'team.user': staff._id }],
        }).session(session)
        if (staffConflict) {
          throw Object.assign(new Error(`Staff member ${staff.name} is already assigned to overlapping surgery ${staffConflict.caseNumber}`), { status: 409 })
        }
      }

      sc.team.push({ user: staff._id, role, nameSnapshot: staff.name, assignedBy: req.user._id, assignedAt: new Date() })
      if (role === 'primary_surgeon') sc.operatingSurgeon = staff._id
      if (handoverNote) sc.teamHandoverHistory.push({ note: String(handoverNote).trim().slice(0, 1000), toUser: staff._id, recordedBy: req.user._id, at: new Date() })
      await sc.save({ session })
      updated = sc
    })

    return res.status(201).json({ success: true, data: { surgeryCase: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Pre-Operative Assessment (Append-Only History) ───────────────────────────
router.patch('/cases/:id/pre-op', requirePermission('ot:assessment'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    const b = req.body || {}
    const snap = {
      medicalSurgicalHistory: String(b.medicalSurgicalHistory ?? sc.preOpAssessment?.medicalSurgicalHistory ?? '').slice(0, 3000),
      allergies: String(b.allergies ?? sc.preOpAssessment?.allergies ?? '').slice(0, 1000),
      chronicConditions: String(b.chronicConditions ?? sc.preOpAssessment?.chronicConditions ?? '').slice(0, 1000),
      currentMedications: String(b.currentMedications ?? sc.preOpAssessment?.currentMedications ?? '').slice(0, 1000),
      vitalsSummary: String(b.vitalsSummary ?? sc.preOpAssessment?.vitalsSummary ?? '').slice(0, 1000),
      labFindings: String(b.labFindings ?? sc.preOpAssessment?.labFindings ?? '').slice(0, 1500),
      radiologyFindings: String(b.radiologyFindings ?? sc.preOpAssessment?.radiologyFindings ?? '').slice(0, 1500),
      anaesthesiaAssessment: String(b.anaesthesiaAssessment ?? sc.preOpAssessment?.anaesthesiaAssessment ?? '').slice(0, 2000),
      clearanceStatus: ['pending', 'cleared', 'postponed', 'rejected'].includes(b.clearanceStatus) ? b.clearanceStatus : (sc.preOpAssessment?.clearanceStatus || 'pending'),
      clearanceNotes: String(b.clearanceNotes ?? sc.preOpAssessment?.clearanceNotes ?? '').slice(0, 1000),
      clearedBy: b.clearanceStatus === 'cleared' ? req.user._id : (sc.preOpAssessment?.clearedBy || null),
      clearedAt: b.clearanceStatus === 'cleared' ? new Date() : (sc.preOpAssessment?.clearedAt || null),
    }
    sc.preOpAssessment = snap
    sc.preOpHistory.push({ snapshot: snap, actor: req.user._id, at: new Date() })
    await sc.save()
    return res.json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Consent Management (Versioned, Never Fabricated) ─────────────────────────
router.post('/cases/:id/consents', requirePermission('ot:consent'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    const b = req.body || {}
    if (!CONSENT_TYPES.includes(b.consentType) || !b.acknowledgedBy) {
      return res.status(400).json({ success: false, message: `consentType (${CONSENT_TYPES.join(', ')}) and acknowledgedBy are required` })
    }
    const status = ['obtained', 'withdrawn', 'emergency_exception'].includes(b.status) ? b.status : 'obtained'
    const version = (sc.consents?.length || 0) + 1
    sc.consents.push({
      version,
      consentType: b.consentType,
      status,
      acknowledgedBy: String(b.acknowledgedBy).trim().slice(0, 140),
      relationship: String(b.relationship || 'self').trim().slice(0, 80),
      witnessName: String(b.witnessName || '').trim().slice(0, 140),
      documentReference: String(b.documentReference || '').trim().slice(0, 200),
      notes: String(b.notes || '').trim().slice(0, 2000),
      withdrawalReason: String(b.withdrawalReason || '').trim().slice(0, 500),
      recordedBy: req.user._id,
      recordedAt: new Date(),
    })
    await sc.save()
    await recordAudit(req, { action: `ot.consent.${status}`, hospital: scope.hospitalId, resource: 'SurgeryCase', resourceId: String(sc._id), details: { caseNumber: sc.caseNumber, consentType: b.consentType, version } })
    return res.status(201).json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── 3-Stage Surgical Safety Checklist ────────────────────────────────────────
router.patch('/cases/:id/checklist', requirePermission('ot:clinical'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    const { stage, items, completed } = req.body || {}
    if (!['signIn', 'timeOut', 'signOut'].includes(stage) || !Array.isArray(items)) {
      return res.status(400).json({ success: false, message: 'stage (signIn|timeOut|signOut) and items array are required' })
    }
    const mapped = items.map((it) => ({
      key: String(it.key || '').trim().slice(0, 60),
      label: String(it.label || '').trim().slice(0, 200),
      confirmed: Boolean(it.confirmed),
      exceptionReason: String(it.exceptionReason || '').trim().slice(0, 300),
      confirmedBy: it.confirmed ? req.user._id : null,
      confirmedAt: it.confirmed ? new Date() : null,
    }))
    sc.safetyChecklist[stage] = {
      items: mapped,
      completed: Boolean(completed),
      completedBy: completed ? req.user._id : null,
      completedAt: completed ? new Date() : null,
    }
    await sc.save()
    return res.json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Validated Lifecycle State Machine ────────────────────────────────────────
router.patch('/cases/:id/status', requirePermission('ot:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const nextStatus = String(req.body?.status || '').trim()
    if (!CASE_STATUSES.includes(nextStatus)) return res.status(400).json({ success: false, message: 'Invalid status' })
    if (['surgery_in_progress', 'surgery_completed'].includes(nextStatus) && !hasPerm(req.user, 'ot:clinical')) {
      return res.status(403).json({ success: false, message: 'ot:clinical permission required for operative transitions' })
    }
    if (['recovery', 'transferred_to_ward_icu'].includes(nextStatus) && !hasPerm(req.user, 'ot:recovery') && !hasPerm(req.user, 'ot:clinical')) {
      return res.status(403).json({ success: false, message: 'ot:recovery or ot:clinical permission required' })
    }
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    if (!(ALLOWED_TRANSITIONS[sc.status] || []).includes(nextStatus)) {
      return res.status(409).json({ success: false, message: `Invalid transition from ${sc.status} to ${nextStatus}` })
    }
    const prev = sc.status
    sc.status = nextStatus
    sc.statusHistory.push({ fromStatus: prev, toStatus: nextStatus, reason: String(req.body?.reason || '').trim().slice(0, 500), actor: req.user._id, at: new Date() })
    await sc.save()
    return res.json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Anaesthesia Workspace ────────────────────────────────────────────────────
router.patch('/cases/:id/anaesthesia', requirePermission('ot:anaesthesia'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    const b = req.body || {}
    const ar = sc.anaesthesiaRecord || {}
    if (b.anaesthesiaType !== undefined) ar.anaesthesiaType = String(b.anaesthesiaType).trim().slice(0, 120)
    if (b.plan !== undefined) ar.plan = String(b.plan).trim().slice(0, 2000)
    if (b.startedAt) ar.startedAt = new Date(b.startedAt)
    if (b.endedAt) ar.endedAt = new Date(b.endedAt)
    if (b.complications !== undefined) ar.complications = String(b.complications).trim().slice(0, 2000)
    if (b.recoveryAssessment !== undefined) ar.recoveryAssessment = String(b.recoveryAssessment).trim().slice(0, 2000)
    if (b.handoverNote !== undefined) ar.handoverNote = String(b.handoverNote).trim().slice(0, 1000)
    if (b.observation) {
      ar.observations = ar.observations || []
      ar.observations.push({
        vitals: String(b.observation.vitals || '').slice(0, 500),
        medication: String(b.observation.medication || '').slice(0, 500),
        event: String(b.observation.event || '').slice(0, 500),
        actor: req.user._id,
        at: new Date(),
      })
    }
    ar.documentedBy = req.user._id
    ar.updatedAt = new Date()
    sc.anaesthesiaRecord = ar
    await sc.save()
    return res.json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Append-Only Versioned Intra-Operative Records ────────────────────────────
router.post('/cases/:id/operative-record', requirePermission('ot:clinical'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    const b = req.body || {}
    const hasVerified = (sc.operativeRecords || []).some((r) => r.status === 'verified')
    if (hasVerified && String(b.amendmentReason || '').trim().length < 5) {
      return res.status(409).json({ success: false, message: 'Verified operative record cannot be overwritten without an amendmentReason (min 5 chars)' })
    }
    const now = new Date()
    const version = (sc.operativeRecords?.length || 0) + 1
    const isVerify = b.verify === true
    sc.operativeRecords.push({
      version,
      startedAt: b.startedAt ? new Date(b.startedAt) : null,
      completedAt: b.completedAt ? new Date(b.completedAt) : null,
      proceduresPerformed: String(b.proceduresPerformed || '').slice(0, 2000),
      findings: String(b.findings || '').slice(0, 4000),
      operativeNotes: String(b.operativeNotes || '').slice(0, 8000),
      medicationsAndFluids: String(b.medicationsAndFluids || '').slice(0, 2000),
      bloodLossMl: b.bloodLossMl !== undefined ? Math.max(0, Number(b.bloodLossMl)) : null,
      implantsSummary: String(b.implantsSummary || '').slice(0, 1000),
      specimenReferences: Array.isArray(b.specimenReferences) ? b.specimenReferences.map(String) : [],
      events: String(b.events || '').slice(0, 2000),
      complications: String(b.complications || '').slice(0, 2000),
      postOpInstructions: String(b.postOpInstructions || '').slice(0, 3000),
      amendmentReason: String(b.amendmentReason || '').trim().slice(0, 500),
      status: isVerify ? 'verified' : 'draft',
      authoredBy: req.user._id,
      authoredAt: now,
      verifiedBy: isVerify ? req.user._id : null,
      verifiedAt: isVerify ? now : null,
    })
    await sc.save()
    return res.status(201).json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Consumable Inventory Deduction (Atomic, Negative-Stock & Duplicate Safe) ─
router.post('/cases/:id/consumables', requirePermission('ot:inventory'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const qty = Math.floor(Number(b.quantity))
    const idempotencyKey = String(req.headers['idempotency-key'] || b.idempotencyKey || '').trim().slice(0, 100)
    if (!isObjectId(b.itemId) || !isObjectId(b.warehouseId) || !Number.isFinite(qty) || qty <= 0 || !idempotencyKey) {
      return res.status(400).json({ success: false, message: 'itemId, warehouseId, positive integer quantity, and idempotencyKey are required' })
    }
    let result
    await session.withTransaction(async () => {
      const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId)).session(session)
      if (!sc) throw Object.assign(new Error('Surgery case not found'), { status: 404 })
      const dup = await StockMovement.findOne({ hospital: scope.hospitalId, idempotencyKey }).session(session)
      if (dup) { result = { duplicate: true, movement: dup }; return }
      const [item, wh] = await Promise.all([
        InventoryItem.findOne({ _id: b.itemId, hospital: scope.hospitalId, isActive: true }).session(session),
        Warehouse.findOne({ _id: b.warehouseId, hospital: scope.hospitalId, isActive: true }).session(session),
      ])
      if (!item || !wh) throw Object.assign(new Error('Active inventory item and warehouse required'), { status: 404 })
      const stock = await InventoryStock.findOneAndUpdate(
        { hospital: scope.hospitalId, item: item._id, warehouse: wh._id, quantity: { $gte: qty } },
        { $inc: { quantity: -qty } },
        { session, returnDocument: 'after' }
      )
      if (!stock) throw Object.assign(new Error(`Insufficient stock for ${item.name} (negative stock prevented)`), { status: 409 })
      const [movement] = await StockMovement.create([{
        hospital: scope.hospitalId, inventoryItem: item._id, warehouse: wh._id, kind: 'issue', quantityDelta: -qty,
        reason: String(b.reason || `OT consumable for ${sc.caseNumber}`).slice(0, 500),
        actor: req.user._id, reference: sc.caseNumber, idempotencyKey,
      }], { session })
      sc.consumablesUsed.push({ item: item._id, itemName: item.name, warehouse: wh._id, quantity: qty, idempotencyKey, stockMovement: movement._id, deductedBy: req.user._id, deductedAt: new Date() })
      await sc.save({ session })
      result = { duplicate: false, movement, remainingStock: stock.quantity }
    })
    return res.status(result.duplicate ? 200 : 201).json({ success: true, duplicate: result.duplicate, data: result })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate consumption prevented' })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Instrument Counts & Sterilization Confirmation ───────────────────────────
router.post('/cases/:id/instruments', requirePermission('ot:inventory'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    const b = req.body || {}
    if (!['pre_op', 'closing', 'final'].includes(b.stage) || !b.setName) {
      return res.status(400).json({ success: false, message: 'stage (pre_op|closing|final) and setName required' })
    }
    sc.instrumentCounts.push({
      stage: b.stage,
      setName: String(b.setName).trim().slice(0, 120),
      expectedCount: Math.max(0, Math.floor(Number(b.expectedCount) || 0)),
      actualCount: Math.max(0, Math.floor(Number(b.actualCount) || 0)),
      sterilizationConfirmed: Boolean(b.sterilizationConfirmed),
      discrepancyNote: String(b.discrepancyNote || '').trim().slice(0, 500),
      confirmedBy: req.user._id,
      at: new Date(),
    })
    await sc.save()
    return res.status(201).json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Recovery Workspace (Atomic Bed Allocation & Observations) ────────────────
router.post('/cases/:id/recovery', requirePermission('ot:recovery'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    let updated
    await session.withTransaction(async () => {
      const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId)).session(session)
      if (!sc) throw Object.assign(new Error('Surgery case not found'), { status: 404 })
      if (b.bedId && isObjectId(b.bedId)) {
        const bed = await Bed.findOneAndUpdate(
          { _id: b.bedId, hospital: scope.hospitalId, isActive: true, status: 'available' },
          { $set: { status: 'occupied' } },
          { session, returnDocument: 'after' }
        )
        if (!bed) throw Object.assign(new Error('Recovery bed unavailable or already occupied'), { status: 409 })
        sc.recovery.bed = bed._id
        sc.recovery.room = bed.room || null
      }
      if (b.observation) {
        sc.recovery.observations.push({
          vitals: String(b.observation.vitals || '').slice(0, 500),
          painScore: String(b.observation.painScore || '').slice(0, 40),
          note: String(b.observation.note || '').slice(0, 1000),
          actor: req.user._id,
          at: new Date(),
        })
      }
      if (b.handoverNote !== undefined) sc.recovery.handoverNote = String(b.handoverNote).slice(0, 1000)
      if (b.transferredTo !== undefined) sc.recovery.transferredTo = String(b.transferredTo).slice(0, 120)
      if (b.clearedForTransfer === true) {
        sc.recovery.clearedForTransfer = true
        sc.recovery.clearedBy = req.user._id
        sc.recovery.clearedAt = new Date()
      }
      await sc.save({ session })
      updated = sc
    })
    return res.json({ success: true, data: { surgeryCase: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Release Safe Summary to Patient Portal ───────────────────────────────────
router.post('/cases/:id/release-portal', requirePermission('ot:clinical'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const summary = String(req.body?.releasedSummary || '').trim().slice(0, 2000)
    if (summary.length < 3) return res.status(400).json({ success: false, message: 'releasedSummary is required' })
    const sc = await SurgeryCase.findOneAndUpdate(
      caseQuery(req.params.id, scope.hospitalId),
      { $set: { releasedToPortal: true, releasedSummary: summary, releasedAt: new Date() } },
      { returnDocument: 'after' }
    )
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    return res.json({ success: true, data: { surgeryCase: sc } })
  } catch (err) { return next(err) }
})

// ── Canonical Surgery Billing (9 Payment Modes, Zero Duplicate Ledger) ───────
router.get('/cases/:id/billing', requirePermission('ot:billing'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId)).lean()
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    const payments = await Payment.find({ hospital: scope.hospitalId, serviceType: 'surgery', serviceReference: sc._id }).sort({ createdAt: -1 }).lean()
    const paymentIds = payments.map((p) => p._id)
    const [invoices, refunds, ledger] = await Promise.all([
      Invoice.find({ hospital: scope.hospitalId, payment: { $in: paymentIds } }).lean(),
      Refund.find({ hospital: scope.hospitalId, payment: { $in: paymentIds } }).lean(),
      LedgerEntry.find({ hospital: scope.hospitalId, serviceType: 'surgery', serviceReference: String(sc._id) }).sort({ createdAt: -1 }).lean(),
    ])
    const paidPaise = payments.filter((p) => ['captured', 'partially_refunded', 'refunded'].includes(p.status)).reduce((s, p) => s + p.amountPaise, 0)
    const refundedPaise = payments.reduce((s, p) => s + (p.refundPaise || 0), 0)
    const netPaidPaise = Math.max(0, paidPaise - refundedPaise)
    const outstandingPaise = sc.status === 'cancelled' ? 0 : Math.max(0, sc.chargePaise - netPaidPaise)
    return res.json({ success: true, data: { caseNumber: sc.caseNumber, chargePaise: sc.chargePaise, paidPaise, refundedPaise, netPaidPaise, outstandingPaise, paymentStatus: sc.paymentStatus, payments, invoices, refunds, ledger } })
  } catch (err) { return next(err) }
})

router.post('/cases/:id/record-payment', requirePermission('ot:billing'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const sc = await SurgeryCase.findOne(caseQuery(req.params.id, scope.hospitalId))
    if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
    if (sc.status === 'cancelled') return res.status(409).json({ success: false, message: 'Cancelled surgery case cannot be billed' })
    const b = req.body || {}
    const paymentMode = String(b.paymentMode || '').trim()
    if (!OFFLINE_PAYMENT_MODES.includes(paymentMode)) return res.status(400).json({ success: false, message: `Invalid paymentMode. Supported: ${OFFLINE_PAYMENT_MODES.join(', ')}` })
    const existingCaptured = await Payment.find({ hospital: scope.hospitalId, serviceType: 'surgery', serviceReference: sc._id, status: { $in: ['captured', 'partially_refunded'] } }).lean()
    const alreadyNetPaid = existingCaptured.reduce((s, p) => s + Math.max(0, p.amountPaise - (p.refundPaise || 0)), 0)
    const remainingPaise = Math.max(0, sc.chargePaise - alreadyNetPaid)
    if (remainingPaise <= 0) return res.status(409).json({ success: false, message: 'Surgery case is already fully paid (duplicate charge prevented)' })
    const amountPaise = b.amountPaise !== undefined ? Math.round(Number(b.amountPaise)) : remainingPaise
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > remainingPaise) {
      return res.status(400).json({ success: false, message: `Payment amount must be between 1 and ${remainingPaise} paise` })
    }
    const refNumber = String(b.paymentReference || `OFFLINE-OT-${sc.caseNumber}-${crypto.randomUUID().slice(0, 8)}`).trim().slice(0, 120)
    const payment = await Payment.create({
      paymentId: `PAY-${crypto.randomUUID()}`,
      hospital: scope.hospitalId,
      patient: sc.patient,
      serviceType: 'surgery',
      serviceReference: sc._id,
      amountPaise,
      currency: 'INR',
      status: 'created',
      paymentMethod: paymentMode,
      paymentMode,
      paymentReference: refNumber,
      transactionDate: b.transactionDate ? new Date(b.transactionDate) : new Date(),
      authorizedBy: req.user._id,
      description: `Surgery: ${sc.procedureName} (${sc.caseNumber})`,
      referenceNumber: refNumber,
      timeline: [{ status: 'created', source: 'ot_billing', note: `Recorded offline (${paymentMode})` }],
    })
    const captured = await capture(payment, refNumber, paymentMode, 'ot_billing')
    const invoice = await generateInvoice(captured)
    return res.status(201).json({ success: true, data: { payment: captured, invoice } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate payment or invoice prevented' })
    return next(err)
  }
})

// ── Unbounded MongoDB Aggregation Reports ────────────────────────────────────
router.get('/reports', requirePermission('ot:reports'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }
    if (req.query.from || req.query.to) {
      match.createdAt = {}
      if (req.query.from) match.createdAt.$gte = new Date(req.query.from)
      if (req.query.to) match.createdAt.$lte = new Date(req.query.to)
    }
    const [total, byStatus, byUrgency, byCategory, revenueAgg, outstandingAgg] = await Promise.all([
      SurgeryCase.countDocuments(match),
      SurgeryCase.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      SurgeryCase.aggregate([{ $match: match }, { $group: { _id: '$urgency', count: { $sum: 1 } } }]),
      SurgeryCase.aggregate([{ $match: match }, { $group: { _id: '$category', count: { $sum: 1 } } }]),
      SurgeryCase.aggregate([{ $match: { ...match, status: { $ne: 'cancelled' } } }, { $group: { _id: null, totalBilledPaise: { $sum: '$chargePaise' }, totalCollectedPaise: { $sum: '$amountPaidPaise' } } }]),
      SurgeryCase.aggregate([{ $match: { ...match, status: { $ne: 'cancelled' } } }, { $project: { pending: { $max: [0, { $subtract: ['$chargePaise', '$amountPaidPaise'] }] } } }, { $group: { _id: null, totalPendingPaise: { $sum: '$pending' } } }]),
    ])
    return res.json({
      success: true,
      data: {
        totalCases: total,
        byStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.count])),
        byUrgency: Object.fromEntries(byUrgency.map((r) => [r._id, r.count])),
        byCategory: Object.fromEntries(byCategory.map((r) => [r._id, r.count])),
        totalBilledPaise: revenueAgg[0]?.totalBilledPaise || 0,
        totalCollectedPaise: revenueAgg[0]?.totalCollectedPaise || 0,
        totalPendingPaise: outstandingAgg[0]?.totalPendingPaise || 0,
        bloodBankIntegrationStatus: 'unavailable_pending_blood_bank_module',
      },
    })
  } catch (err) { return next(err) }
})

module.exports = router

