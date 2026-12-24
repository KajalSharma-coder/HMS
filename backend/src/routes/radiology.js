const { Router } = require('express')
const express = require('express')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const {
  RadiologyService,
  RadiologyEquipment,
  RadiologyRequest,
  RadiologyImageAsset,
  MODALITIES,
  EQUIPMENT_STATUSES,
  REQUEST_STATUSES,
  SOURCE_TYPES,
  PRIORITIES,
} = require('../models/Radiology')
const Patient = require('../models/Patient')
const Doctor = require('../models/Doctor')
const User = require('../models/User')
const Hospital = require('../models/Hospital')
const EmergencyCase = require('../models/EmergencyCase')
const Admission = require('../models/Admission')
const Appointment = require('../models/Appointment')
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
const storage = require('../services/radiologyStorage')

const router = Router()

const OFFLINE_PAYMENT_MODES = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024 // 25 MB

// ── Deployment Safety: Verify Critical Radiology Indexes Before Accepting Writes ─
const REQUIRED_INDEX_KEYS = [
  { model: RadiologyService, name: 'hospital_1_code_1', unique: true },
  { model: RadiologyEquipment, name: 'hospital_1_equipmentId_1', unique: true },
  { model: RadiologyRequest, name: 'hospital_1_requestNumber_1', unique: true },
  { model: RadiologyRequest, name: 'hospital_1_requestKey_1', unique: true },
  { model: RadiologyRequest, name: 'hospital_1_equipment_1_scheduledStart_1_scheduledEnd_1', unique: false },
  { model: RadiologyImageAsset, name: 'storageKey_1', unique: true },
]

let cachedIndexOkUntil = 0
async function verifyRadiologyIndexes() {
  if (Date.now() < cachedIndexOkUntil) return { ok: true, missing: [] }
  const missing = []
  for (const reqIdx of REQUIRED_INDEX_KEYS) {
    let indexes = []
    try {
      indexes = await reqIdx.model.collection.indexes()
    } catch {
      missing.push(`${reqIdx.model.collection.collectionName}.${reqIdx.name}`)
      continue
    }
    const found = indexes.find((i) => i.name === reqIdx.name)
    if (!found || (reqIdx.unique && !found.unique)) {
      missing.push(`${reqIdx.model.collection.collectionName}.${reqIdx.name}`)
    }
  }
  if (missing.length === 0) {
    cachedIndexOkUntil = Date.now() + 60_000
    return { ok: true, missing: [] }
  }
  return { ok: false, missing }
}

async function requireRadiologyIndexes(req, res, next) {
  try {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next()
    const check = await verifyRadiologyIndexes()
    if (!check.ok) {
      return res.status(503).json({
        success: false,
        code: 'RADIOLOGY_INDEXES_NOT_READY',
        message: 'Radiology writes are disabled until required database uniqueness and scheduling indexes are verified.',
        missingIndexes: check.missing,
      })
    }
    return next()
  } catch (err) {
    return next(err)
  }
}

const ALLOWED_TRANSITIONS = Object.freeze({
  requested: ['scheduled', 'checked_in', 'preparation_pending', 'ready_for_imaging', 'in_progress', 'cancelled'],
  scheduled: ['checked_in', 'preparation_pending', 'ready_for_imaging', 'in_progress', 'cancelled'],
  checked_in: ['preparation_pending', 'ready_for_imaging', 'in_progress', 'cancelled'],
  preparation_pending: ['ready_for_imaging', 'in_progress', 'cancelled'],
  ready_for_imaging: ['in_progress', 'cancelled'],
  in_progress: ['images_acquired', 'cancelled'],
  images_acquired: ['reporting_pending', 'draft_report'],
  reporting_pending: ['draft_report', 'verified'],
  draft_report: ['draft_report', 'verified'],
  verified: ['released'],
  released: [],
  cancelled: [],
})

function hasPerm(user, perm) {
  if (!user) return false
  if (user.role === 'super_admin' || user.role === 'hospital_admin') return true
  const perms = user.effectivePermissions || user.permissions || []
  return perms.includes('*') || perms.includes(perm)
}

function isObjectId(v) {
  return mongoose.isValidObjectId(v)
}

function reqQuery(idParam, hospitalId) {
  if (isObjectId(idParam)) return { _id: idParam, hospital: hospitalId }
  return { requestNumber: String(idParam).trim().toUpperCase(), hospital: hospitalId }
}

function detectValidMedicalMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png'
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf'
  if (buf.length >= 132 && buf.subarray(128, 132).toString('ascii') === 'DICM') return 'application/dicom'
  return null
}

// ── Public Patient Portal: Released Radiology Reports Only ───────────────────
router.get('/portal/:slug/reports', requirePatientPortal, async (req, res, next) => {
  try {
    const hospital = await Hospital.findOne({ publicSlug: req.params.slug, isActive: true }).select('_id').lean()
    if (!hospital || String(hospital._id) !== String(req.patientPortal.hospitalId)) {
      return res.status(403).json({ success: false, message: 'Forbidden' })
    }
    const items = await RadiologyRequest.find({
      hospital: hospital._id,
      patient: req.patientPortal.patientId,
      status: 'released',
      currentReportStatus: 'released',
    })
      .select('requestNumber examinationName modality bodyRegion laterality requestedAt releasedAt scheduledStart priority reportVersions isCritical')
      .sort({ releasedAt: -1 })
      .limit(100)
      .lean()

    const reports = items.map((r) => {
      const released = (r.reportVersions || []).filter((v) => v.status === 'released').pop() || null
      return {
        requestNumber: r.requestNumber,
        examinationName: r.examinationName,
        modality: r.modality,
        bodyRegion: r.bodyRegion,
        laterality: r.laterality,
        requestedAt: r.requestedAt,
        releasedAt: r.releasedAt,
        report: released ? {
          version: released.version,
          findings: released.findings,
          impression: released.impression,
          recommendations: released.recommendations,
          verifiedAt: released.verifiedAt,
          releasedAt: released.releasedAt,
        } : null,
      }
    })

    return res.json({ success: true, data: { reports } })
  } catch (err) {
    return next(err)
  }
})

// All routes below require authenticated staff session
router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'radiology' }))
// Deployment safety: keep writes disabled until required indexes exist
router.use(requireRadiologyIndexes)

router.get('/storage-status', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const usedAgg = await RadiologyImageAsset.aggregate([
      { $match: { hospital: new mongoose.Types.ObjectId(scope.hospitalId), deletedAt: null } },
      { $group: { _id: null, usedBytes: { $sum: '$sizeBytes' }, fileCount: { $sum: 1 } } },
    ])
    const indexCheck = await verifyRadiologyIndexes()
    return res.json({
      success: true,
      data: {
        ...storage.getStorageStatus(),
        usedBytes: usedAgg[0]?.usedBytes || 0,
        fileCount: usedAgg[0]?.fileCount || 0,
        indexesReady: indexCheck.ok,
        missingIndexes: indexCheck.missing,
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Summary KPIs ─────────────────────────────────────────────────────────────
router.get('/summary', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }

    const [byStatusAgg, urgentPending, criticalOpen, equipAgg] = await Promise.all([
      RadiologyRequest.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      RadiologyRequest.countDocuments({
        ...match,
        priority: { $in: ['urgent', 'stat'] },
        status: { $nin: ['released', 'cancelled'] },
      }),
      RadiologyRequest.countDocuments({
        ...match,
        isCritical: true,
        'criticalAcknowledgements.0': { $exists: false },
      }),
      RadiologyEquipment.aggregate([{ $match: { ...match, isActive: true } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    ])

    const byStatus = Object.fromEntries(byStatusAgg.map((r) => [r._id, r.count]))
    const equipment = Object.fromEntries(equipAgg.map((r) => [r._id, r.count]))
    return res.json({
      success: true,
      data: {
        totalRequests: Object.values(byStatus).reduce((a, b) => a + b, 0),
        pendingAcquisition: ['requested', 'scheduled', 'checked_in', 'preparation_pending', 'ready_for_imaging', 'in_progress'].reduce((s, k) => s + (byStatus[k] || 0), 0),
        pendingReporting: (byStatus.images_acquired || 0) + (byStatus.reporting_pending || 0) + (byStatus.draft_report || 0),
        verifiedOrReleased: (byStatus.verified || 0) + (byStatus.released || 0),
        urgentPending,
        criticalUnacknowledged: criticalOpen,
        equipmentAvailable: equipment.available || 0,
        equipmentMaintenance: equipment.under_maintenance || 0,
        byStatus,
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Service Catalog ──────────────────────────────────────────────────────────
router.get('/services', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.modality && MODALITIES.includes(req.query.modality)) filter.modality = req.query.modality
    if (req.query.active === 'true') filter.isActive = true
    const services = await RadiologyService.find(filter).sort({ modality: 1, name: 1 }).limit(200).lean()
    return res.json({ success: true, data: { services } })
  } catch (err) {
    return next(err)
  }
})

router.post('/services', requirePermission('radiology:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.code || !b.name || !MODALITIES.includes(b.modality)) {
      return res.status(400).json({ success: false, message: 'code, name, and valid modality are required' })
    }
    const chargePaise = Number(b.chargePaise ?? Math.round(Number(b.price || 0) * 100))
    if (!Number.isFinite(chargePaise) || chargePaise < 0) {
      return res.status(400).json({ success: false, message: 'Invalid charge amount' })
    }
    const service = await RadiologyService.create({
      hospital: scope.hospitalId,
      code: String(b.code).trim().toUpperCase(),
      name: String(b.name).trim(),
      modality: b.modality,
      bodyRegion: String(b.bodyRegion || '').trim(),
      description: String(b.description || '').trim(),
      chargePaise,
      estimatedMinutes: Math.min(Math.max(Number(b.estimatedMinutes) || 20, 5), 480),
      preparationInstructions: String(b.preparationInstructions || '').trim(),
      contrastRequired: Boolean(b.contrastRequired),
      isActive: b.isActive !== false,
    })
    return res.status(201).json({ success: true, data: { service } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Service code already exists in this hospital' })
    return next(err)
  }
})

// ── Equipment Management ─────────────────────────────────────────────────────
router.get('/equipment', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.modality && MODALITIES.includes(req.query.modality)) filter.modality = req.query.modality
    const equipment = await RadiologyEquipment.find(filter).sort({ modality: 1, name: 1 }).limit(200).lean()
    return res.json({ success: true, data: { equipment } })
  } catch (err) {
    return next(err)
  }
})

router.post('/equipment', requirePermission('radiology:equipment'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.equipmentId || !b.name || !MODALITIES.includes(b.modality)) {
      return res.status(400).json({ success: false, message: 'equipmentId, name, and valid modality are required' })
    }
    const status = EQUIPMENT_STATUSES.includes(b.status) ? b.status : 'available'
    const item = await RadiologyEquipment.create({
      hospital: scope.hospitalId,
      equipmentId: String(b.equipmentId).trim().toUpperCase(),
      name: String(b.name).trim(),
      modality: b.modality,
      manufacturer: String(b.manufacturer || '').trim(),
      model: String(b.model || '').trim(),
      roomLocation: String(b.roomLocation || '').trim(),
      status,
      maintenanceNotes: String(b.maintenanceNotes || '').trim(),
      isActive: b.isActive !== false,
    })
    return res.status(201).json({ success: true, data: { equipment: item } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Equipment ID already exists in this hospital' })
    return next(err)
  }
})

router.patch('/equipment/:id', requirePermission('radiology:equipment'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const update = {}
    if (EQUIPMENT_STATUSES.includes(req.body?.status)) update.status = req.body.status
    if (req.body?.maintenanceNotes !== undefined) update.maintenanceNotes = String(req.body.maintenanceNotes).trim().slice(0, 1000)
    if (req.body?.isActive !== undefined) update.isActive = Boolean(req.body.isActive)
    const item = await RadiologyEquipment.findOneAndUpdate(
      { _id: req.params.id, hospital: scope.hospitalId },
      { $set: update },
      { returnDocument: 'after' }
    )
    if (!item) return res.status(404).json({ success: false, message: 'Equipment not found' })
    return res.json({ success: true, data: { equipment: item } })
  } catch (err) {
    return next(err)
  }
})

// ── Radiology Requests ───────────────────────────────────────────────────────
router.get('/requests', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.status && REQUEST_STATUSES.includes(req.query.status)) filter.status = req.query.status
    if (req.query.modality && MODALITIES.includes(req.query.modality)) filter.modality = req.query.modality
    if (req.query.priority && PRIORITIES.includes(req.query.priority)) filter.priority = req.query.priority
    if (req.query.sourceType && SOURCE_TYPES.includes(req.query.sourceType)) filter.sourceType = req.query.sourceType
    if (req.query.admissionId && isObjectId(req.query.admissionId)) filter.admission = req.query.admissionId
    if (req.query.emergencyCaseId && isObjectId(req.query.emergencyCaseId)) filter.emergencyCase = req.query.emergencyCaseId
    if (req.query.search) {
      const re = new RegExp(String(req.query.search).trim().slice(0, 48).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      filter.$or = [{ requestNumber: re }, { examinationName: re }, { clinicalIndication: re }]
    }
    const page = Math.max(Number(req.query.page) || 1, 1)
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100)
    const [requests, total] = await Promise.all([
      RadiologyRequest.find(filter)
        .populate('patient', 'patientId fullName age gender mobile')
        .populate('equipment', 'equipmentId name modality status')
        .populate('technician', 'name role')
        .populate('referringDoctor', 'doctorId fullName')
        .populate('emergencyCase', 'caseNumber triagePriority')
        .sort({ requestedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      RadiologyRequest.countDocuments(filter),
    ])
    return res.json({ success: true, data: { requests, pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 } } })
  } catch (err) {
    return next(err)
  }
})

router.post('/requests', requirePermission('radiology:create'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const b = req.body || {}
    const requestKey = String(req.headers['idempotency-key'] || b.requestKey || '').trim().slice(0, 64)
    if (requestKey) {
      const dup = await RadiologyRequest.findOne({ hospital: scope.hospitalId, requestKey }).lean()
      if (dup) return res.status(200).json({ success: true, duplicate: true, data: { request: dup } })
    }

    const patient = await Patient.findOne({
      ...(isObjectId(b.patient) ? { _id: b.patient } : { patientId: String(b.patientId || '').trim().toUpperCase() }),
      hospital: scope.hospitalId,
    }).select('_id').lean()
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found in this hospital' })

    const service = await RadiologyService.findOne({
      ...(isObjectId(b.serviceId) ? { _id: b.serviceId } : { code: String(b.serviceCode || '').trim().toUpperCase() }),
      hospital: scope.hospitalId,
      isActive: true,
    }).lean()
    if (!service) return res.status(404).json({ success: false, message: 'Active radiology service not found' })

    const clinicalIndication = String(b.clinicalIndication || '').trim()
    if (clinicalIndication.length < 2) {
      return res.status(400).json({ success: false, message: 'Clinical indication is required' })
    }

    const sourceType = SOURCE_TYPES.includes(b.sourceType) ? b.sourceType : 'opd'
    const priority = PRIORITIES.includes(b.priority) ? b.priority : (sourceType === 'emergency' ? 'stat' : 'routine')

    let emergencyCaseId = null
    if (b.emergencyCaseId) {
      const ec = await EmergencyCase.findOne({
        ...(isObjectId(b.emergencyCaseId) ? { _id: b.emergencyCaseId } : { caseNumber: String(b.emergencyCaseId).toUpperCase() }),
        hospital: scope.hospitalId,
      })
      if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })
      emergencyCaseId = ec._id
      // Replace the Phase 41F.1 radiologyIntegrationStub with real linked status
      ec.radiologyIntegrationStub = {
        requested: true,
        notes: `Linked Radiology Request (${service.name})`,
        status: 'active_phase_41f2',
      }
      await ec.save()
    }

    const requestNumber = await nextIdentifier('RAD')
    const created = await RadiologyRequest.create({
      requestNumber,
      requestKey,
      hospital: scope.hospitalId,
      patient: patient._id,
      service: service._id,
      modality: service.modality,
      examinationName: service.name,
      bodyRegion: String(b.bodyRegion || service.bodyRegion || '').trim(),
      laterality: ['', 'left', 'right', 'bilateral', 'na'].includes(b.laterality) ? b.laterality : '',
      chargePaise: service.chargePaise,
      clinicalIndication,
      relevantHistory: String(b.relevantHistory || '').trim().slice(0, 2000),
      specialInstructions: String(b.specialInstructions || '').trim().slice(0, 1000),
      priority,
      sourceType,
      emergencyCase: emergencyCaseId,
      appointment: isObjectId(b.appointmentId) ? b.appointmentId : null,
      admission: isObjectId(b.admissionId) ? b.admissionId : null,
      referringDoctor: isObjectId(b.referringDoctorId) ? b.referringDoctorId : null,
      requestedBy: req.user._id,
      status: 'requested',
      statusHistory: [{ fromStatus: '', toStatus: 'requested', reason: `Created (${sourceType})`, actor: req.user._id, at: new Date() }],
    })

    await recordAudit(req, {
      action: 'radiology.request.create',
      hospital: scope.hospitalId,
      resource: 'RadiologyRequest',
      resourceId: String(created._id),
      details: { requestNumber, modality: service.modality, sourceType, priority },
    })

    return res.status(201).json({ success: true, data: { request: created } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate radiology request' })
    return next(err)
  }
})

router.get('/requests/:id', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const doc = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
      .populate('patient', 'patientId fullName age gender mobile allergyStatus allergies')
      .populate('service', 'code name modality preparationInstructions contrastRequired estimatedMinutes')
      .populate('equipment', 'equipmentId name modality status roomLocation')
      .populate('technician', 'name role')
      .populate('referringDoctor', 'doctorId fullName specialization')
      .populate('imageAssets', 'originalName mimeType sizeBytes sha256 uploadedAt dicomMeta')
      .populate('reportVersions.authoredBy', 'name role')
      .populate('reportVersions.verifiedBy', 'name role')
      .populate('criticalAcknowledgements.acknowledgedBy', 'name role')
    if (!doc) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    return res.json({ success: true, data: { request: doc } })
  } catch (err) {
    return next(err)
  }
})

// ── Transaction-Safe Equipment Scheduling (Prevents Overlapping Double-Booking) ─
router.post('/requests/:id/schedule', requirePermission('radiology:schedule'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const { equipmentId, scheduledStart, durationMinutes, technicianId } = req.body || {}
    if (!isObjectId(equipmentId) || !scheduledStart) {
      return res.status(400).json({ success: false, message: 'equipmentId and scheduledStart are required' })
    }
    const start = new Date(scheduledStart)
    const dur = Math.min(Math.max(Number(durationMinutes) || 30, 5), 480)
    const end = new Date(start.getTime() + dur * 60000)

    let updated
    await session.withTransaction(async () => {
      const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId)).session(session)
      if (!rr) throw Object.assign(new Error('Radiology request not found'), { status: 404 })
      if (['released', 'cancelled'].includes(rr.status)) {
        throw Object.assign(new Error('Cannot schedule a released or cancelled request'), { status: 409 })
      }
      // Atomically touch the equipment document inside the transaction so concurrent
      // bookings for the same equipment serialize (prevents snapshot-isolation write skew).
      const eq = await RadiologyEquipment.findOneAndUpdate(
        { _id: equipmentId, hospital: scope.hospitalId, isActive: true },
        { $inc: { __v: 1 }, $set: { lastScheduledAt: new Date() } },
        { session, returnDocument: 'after' }
      )
      if (!eq) throw Object.assign(new Error('Equipment not found'), { status: 404 })
      if (['under_maintenance', 'out_of_service'].includes(eq.status)) {
        throw Object.assign(new Error(`Equipment is unavailable (${eq.status})`), { status: 409 })
      }

      const overlap = await RadiologyRequest.findOne({
        hospital: scope.hospitalId,
        equipment: eq._id,
        _id: { $ne: rr._id },
        status: { $nin: ['cancelled', 'released'] },
        scheduledStart: { $lt: end },
        scheduledEnd: { $gt: start },
      }).session(session)
      if (overlap) {
        throw Object.assign(new Error(`Equipment already reserved by ${overlap.requestNumber} in that time slot`), { status: 409 })
      }

      const prev = rr.status
      rr.equipment = eq._id
      rr.scheduledStart = start
      rr.scheduledEnd = end
      if (isObjectId(technicianId)) rr.technician = technicianId
      if (prev === 'requested') {
        rr.status = 'scheduled'
        rr.statusHistory.push({ fromStatus: prev, toStatus: 'scheduled', reason: 'Equipment slot reserved', actor: req.user._id, at: new Date() })
      }
      await rr.save({ session })
      updated = rr
    })

    return res.json({ success: true, data: { request: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Validated Status Transition ──────────────────────────────────────────────
router.patch('/requests/:id/status', requirePermission('radiology:acquire'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const nextStatus = String(req.body?.status || '').trim()
    if (!REQUEST_STATUSES.includes(nextStatus)) return res.status(400).json({ success: false, message: 'Invalid status' })
    if (['verified', 'released'].includes(nextStatus) && !hasPerm(req.user, 'radiology:verify')) {
      return res.status(403).json({ success: false, message: 'radiology:verify permission required to verify or release reports' })
    }
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    if (!(ALLOWED_TRANSITIONS[rr.status] || []).includes(nextStatus)) {
      return res.status(409).json({ success: false, message: `Invalid transition from ${rr.status} to ${nextStatus}` })
    }
    const prev = rr.status
    rr.status = nextStatus
    rr.statusHistory.push({ fromStatus: prev, toStatus: nextStatus, reason: String(req.body?.reason || '').trim(), actor: req.user._id, at: new Date() })
    await rr.save()
    return res.json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

// ── Safety Checklist & Technician Acquisition ────────────────────────────────
router.patch('/requests/:id/checklist', requirePermission('radiology:acquire'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    const b = req.body || {}
    rr.safetyChecklist = {
      ...rr.safetyChecklist,
      allergyChecked: Boolean(b.allergyChecked),
      contrastConsiderations: String(b.contrastConsiderations || '').trim().slice(0, 500),
      implantsOrDevices: String(b.implantsOrDevices || '').trim().slice(0, 500),
      mriSafetyCleared: Boolean(b.mriSafetyCleared),
      pregnancyScreened: Boolean(b.pregnancyScreened),
      consentRecorded: Boolean(b.consentRecorded),
      notes: String(b.notes || '').trim().slice(0, 1000),
      completedBy: req.user._id,
      completedAt: new Date(),
    }
    await rr.save()
    return res.json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

router.post('/requests/:id/acquire', requirePermission('radiology:acquire'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    if (['verified', 'released', 'cancelled'].includes(rr.status)) {
      return res.status(409).json({ success: false, message: 'Cannot acquire images for a finalized or cancelled request' })
    }
    const prev = rr.status
    rr.acquisitionNotes = String(req.body?.acquisitionNotes || '').trim().slice(0, 2000)
    rr.acquiredAt = new Date()
    rr.status = 'reporting_pending'
    rr.technician = rr.technician || req.user._id
    rr.statusHistory.push({ fromStatus: prev, toStatus: 'reporting_pending', reason: 'Images acquired and handed to radiologist', actor: req.user._id, at: new Date() })
    await rr.save()
    return res.json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

// ── Secure Private Medical Image/Document Upload & Streaming (S3 / Local Dev) ─
router.post(
  '/requests/:id/images',
  requirePermission('radiology:acquire'),
  express.raw({ type: ['image/jpeg', 'image/png', 'application/pdf', 'application/dicom', 'application/octet-stream'], limit: MAX_UPLOAD_BYTES }),
  async (req, res, next) => {
    let uploaded = null
    let storageKey = ''
    try {
      const scope = await resolveHospital(req, req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      // Fail safely in staging/production before touching disk/DB if persistent storage isn't configured
      storage.resolveStorageMode()

      const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
      if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ success: false, message: 'Empty file payload' })
      }
      const detectedMime = detectValidMedicalMime(req.body)
      if (!detectedMime) {
        return res.status(400).json({ success: false, message: 'Unsupported or malformed medical image signature. Allowed: DICOM, JPEG, PNG, PDF.' })
      }

      // Per-hospital storage quota enforcement
      const quotaBytes = storage.getHospitalQuotaBytes()
      const usedAgg = await RadiologyImageAsset.aggregate([
        { $match: { hospital: new mongoose.Types.ObjectId(scope.hospitalId), deletedAt: null } },
        { $group: { _id: null, usedBytes: { $sum: '$sizeBytes' } } },
      ])
      const usedBytes = usedAgg[0]?.usedBytes || 0
      if (usedBytes + req.body.length > quotaBytes) {
        return res.status(507).json({ success: false, code: 'STORAGE_QUOTA_EXCEEDED', message: 'Hospital radiology storage quota exceeded' })
      }

      const extMap = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf', 'application/dicom': 'dcm' }
      storageKey = storage.buildTenantObjectKey(scope.hospitalId, rr._id, extMap[detectedMime])
      const sha256 = storage.sha256Hex(req.body)
      uploaded = await storage.putObject({
        hospitalId: scope.hospitalId,
        storageKey,
        buffer: req.body,
        contentType: detectedMime,
        sha256,
      })

      const asset = await RadiologyImageAsset.create({
        hospital: scope.hospitalId,
        request: rr._id,
        storageKey,
        storageProvider: uploaded.provider,
        storageBucket: uploaded.bucket,
        originalName: String(req.headers['x-file-name'] || `imaging-${Date.now()}.${extMap[detectedMime]}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120),
        mimeType: detectedMime,
        sizeBytes: req.body.length,
        sha256,
        uploadedBy: req.user._id,
        dicomMeta: { modality: rr.modality },
      })
      rr.imageAssets.push(asset._id)
      await rr.save()

      await recordAudit(req, {
        action: 'radiology.image.upload',
        hospital: scope.hospitalId,
        resource: 'RadiologyImageAsset',
        resourceId: String(asset._id),
        details: { requestNumber: rr.requestNumber, mimeType: detectedMime, sizeBytes: req.body.length, provider: uploaded.provider },
      })
      return res.status(201).json({ success: true, data: { asset } })
    } catch (err) {
      // Upload failure cleanup: remove orphaned stored object if DB write failed
      if (uploaded && storageKey) {
        await storage.deleteObject({ hospitalId: req.query.hospital || req.user?.hospital, storageKey, storageProvider: uploaded.provider }).catch(() => {})
      }
      if (err.status) return res.status(err.status).json({ success: false, code: err.code, message: err.message })
      return next(err)
    }
  }
)

router.get('/images/:assetId/stream', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    if (!isObjectId(req.params.assetId)) return res.status(400).json({ success: false, message: 'Invalid asset ID' })
    const asset = await RadiologyImageAsset.findOne({ _id: req.params.assetId, hospital: scope.hospitalId, deletedAt: null }).lean()
    if (!asset) return res.status(404).json({ success: false, message: 'Image asset not found' })
    const obj = await storage.getObjectStream({
      hospitalId: scope.hospitalId,
      storageKey: asset.storageKey,
      storageProvider: asset.storageProvider || 'local',
      expectedSha256: asset.sha256,
    })
    if (!obj) return res.status(404).json({ success: false, message: 'Stored file missing' })
    res.setHeader('Content-Type', asset.mimeType)
    res.setHeader('Content-Disposition', `inline; filename="${asset.originalName}"`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, no-store')
    return res.send(obj.buffer)
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  }
})

router.get('/images/:assetId/signed-url', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    if (!isObjectId(req.params.assetId)) return res.status(400).json({ success: false, message: 'Invalid asset ID' })
    const asset = await RadiologyImageAsset.findOne({ _id: req.params.assetId, hospital: scope.hospitalId, deletedAt: null }).lean()
    if (!asset) return res.status(404).json({ success: false, message: 'Image asset not found' })
    if (asset.storageProvider === 's3') {
      const s3 = storage.getS3Config()
      if (!s3.configured) return res.status(503).json({ success: false, code: 'STORAGE_NOT_CONFIGURED', message: 'S3 storage credentials are not configured' })
      const signed = storage.createPresignedGetUrl(s3, asset.storageKey, req.query.expiresIn || 300)
      return res.json({ success: true, data: { url: signed.url, expiresInSeconds: signed.expiresInSeconds, provider: 's3' } })
    }
    return res.json({
      success: true,
      data: { url: `/api/v1/radiology/images/${asset._id}/stream`, expiresInSeconds: null, provider: 'local' },
    })
  } catch (err) {
    return next(err)
  }
})

router.delete('/images/:assetId', requirePermission('radiology:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital || req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    if (!isObjectId(req.params.assetId)) return res.status(400).json({ success: false, message: 'Invalid asset ID' })
    const asset = await RadiologyImageAsset.findOne({ _id: req.params.assetId, hospital: scope.hospitalId, deletedAt: null })
    if (!asset) return res.status(404).json({ success: false, message: 'Image asset not found' })
    if (asset.retentionUntil && new Date(asset.retentionUntil) > new Date()) {
      return res.status(409).json({ success: false, message: 'Asset is locked by retention policy and cannot be deleted yet' })
    }
    const reason = String(req.body?.reason || req.query?.reason || 'Deleted by authorized administrator').trim().slice(0, 300)
    await storage.deleteObject({ hospitalId: scope.hospitalId, storageKey: asset.storageKey, storageProvider: asset.storageProvider || 'local' }).catch(() => {})
    asset.deletedAt = new Date()
    asset.deletedBy = req.user._id
    asset.deleteReason = reason
    await asset.save()
    await recordAudit(req, {
      action: 'radiology.image.delete',
      hospital: scope.hospitalId,
      resource: 'RadiologyImageAsset',
      resourceId: String(asset._id),
      details: { reason, storageProvider: asset.storageProvider || 'local' },
    })
    return res.json({ success: true, data: { deleted: true, assetId: asset._id } })
  } catch (err) {
    return next(err)
  }
})

// ── Radiologist Draft Report, Verification, Release & Amendments ─────────────
router.post('/requests/:id/report', requirePermission('radiology:report'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    if (['verified', 'released'].includes(rr.currentReportStatus)) {
      return res.status(409).json({ success: false, message: 'Verified or released report cannot be overwritten. Use /amend instead.' })
    }
    const b = req.body || {}
    const version = (rr.reportVersions?.length || 0) + 1
    rr.reportVersions.push({
      version,
      status: 'draft',
      findings: String(b.findings || '').trim().slice(0, 8000),
      impression: String(b.impression || '').trim().slice(0, 4000),
      comparison: String(b.comparison || '').trim().slice(0, 2000),
      recommendations: String(b.recommendations || '').trim().slice(0, 2000),
      authoredBy: req.user._id,
      authoredAt: new Date(),
    })
    rr.currentReportStatus = 'draft'
    rr.status = 'draft_report'
    await rr.save()
    return res.status(201).json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

router.post('/requests/:id/verify', requirePermission('radiology:verify'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    const latest = rr.reportVersions[rr.reportVersions.length - 1]
    if (!latest) return res.status(400).json({ success: false, message: 'Cannot verify without a draft report' })

    const now = new Date()
    const releaseNow = req.body?.release !== false
    latest.status = releaseNow ? 'released' : 'verified'
    latest.verifiedBy = req.user._id
    latest.verifiedAt = now
    if (releaseNow) latest.releasedAt = now

    const prev = rr.status
    rr.currentReportStatus = latest.status
    rr.status = latest.status
    rr.verifiedAt = now
    if (releaseNow) rr.releasedAt = now
    rr.statusHistory.push({ fromStatus: prev, toStatus: latest.status, reason: releaseNow ? 'Verified and released' : 'Verified', actor: req.user._id, at: now })
    await rr.save()

    const { releaseDocumentForWhatsApp } = require('../services/whatsappDocumentService')
    if (releaseNow) {
      void releaseDocumentForWhatsApp({
        hospitalId: scope.hospitalId,
        patientId: rr.patient,
        documentType: 'imaging_report',
        documentId: String(rr._id),
        documentVersion: latest.version || 1,
        releaseStatus: 'released',
        serviceName: rr.examinationName || 'Radiology Report',
        actorId: req.user._id,
      }).catch(() => {})
    }

    await recordAudit(req, {
      action: releaseNow ? 'radiology.report.release' : 'radiology.report.verify',
      hospital: scope.hospitalId,
      resource: 'RadiologyRequest',
      resourceId: String(rr._id),
      details: { requestNumber: rr.requestNumber, version: latest.version },
    })
    return res.json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

router.post('/requests/:id/amend', requirePermission('radiology:amend'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    const reason = String(req.body?.amendmentReason || '').trim()
    if (reason.length < 5) return res.status(400).json({ success: false, message: 'Amendment reason (min 5 characters) is required' })

    const now = new Date()
    const version = (rr.reportVersions?.length || 0) + 1
    rr.reportVersions.push({
      version,
      status: 'released',
      findings: String(req.body?.findings || '').trim().slice(0, 8000),
      impression: String(req.body?.impression || '').trim().slice(0, 4000),
      comparison: String(req.body?.comparison || '').trim().slice(0, 2000),
      recommendations: String(req.body?.recommendations || '').trim().slice(0, 2000),
      amendmentReason: reason,
      authoredBy: req.user._id,
      authoredAt: now,
      verifiedBy: req.user._id,
      verifiedAt: now,
      releasedAt: now,
    })
    rr.currentReportStatus = 'released'
    rr.status = 'released'
    rr.releasedAt = now
    await rr.save()

    await recordAudit(req, {
      action: 'radiology.report.amend',
      hospital: scope.hospitalId,
      resource: 'RadiologyRequest',
      resourceId: String(rr._id),
      details: { requestNumber: rr.requestNumber, version, reason },
    })
    return res.status(201).json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

// ── Clinician-Triggered Critical Finding & Acknowledgement ───────────────────
router.post('/requests/:id/critical', requirePermission('radiology:verify'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    rr.isCritical = true
    rr.criticalNote = String(req.body?.note || '').trim().slice(0, 1000)
    rr.criticalMarkedBy = req.user._id
    rr.criticalMarkedAt = new Date()
    await rr.save()

    void notifyStaff({
      hospitalId: scope.hospitalId,
      roles: ['doctor', 'nursing_staff', 'hospital_admin'],
      title: `Critical Radiology Finding: ${rr.requestNumber}`,
      message: `${rr.examinationName} flagged critical by clinician. Acknowledgement required.`,
      category: 'radiology',
      referenceId: String(rr._id),
    }).catch(() => {})
    return res.json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

router.post('/requests/:id/critical/ack', requirePermission('radiology:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    rr.criticalAcknowledgements.push({
      acknowledgedBy: req.user._id,
      note: String(req.body?.note || '').trim().slice(0, 500),
      at: new Date(),
    })
    await rr.save()
    return res.json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

// ── Emergency-to-IPD Continuity ──────────────────────────────────────────────
router.post('/requests/:id/link-admission', requirePermission('radiology:create'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    const admId = req.body?.admissionId
    if (!isObjectId(admId)) return res.status(400).json({ success: false, message: 'Valid admissionId is required' })
    const adm = await Admission.findOne({ _id: admId, hospital: scope.hospitalId, patient: rr.patient }).select('_id status').lean()
    if (!adm) return res.status(404).json({ success: false, message: 'Matching patient admission not found in this hospital' })
    rr.admission = adm._id
    rr.statusHistory.push({ fromStatus: rr.status, toStatus: rr.status, reason: `Linked to IPD admission ${adm._id}`, actor: req.user._id, at: new Date() })
    await rr.save()
    return res.json({ success: true, data: { request: rr } })
  } catch (err) {
    return next(err)
  }
})

// ── Canonical Billing & Nine Payment Modes (Reuses Payment/Invoice/Ledger) ──
router.get('/requests/:id/billing', requirePermission('radiology:billing'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId)).lean()
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    const payments = await Payment.find({ hospital: scope.hospitalId, serviceType: 'radiology', serviceReference: rr._id }).sort({ createdAt: -1 }).lean()
    const paymentIds = payments.map((p) => p._id)
    const [invoices, refunds, ledger] = await Promise.all([
      Invoice.find({ hospital: scope.hospitalId, payment: { $in: paymentIds } }).lean(),
      Refund.find({ hospital: scope.hospitalId, payment: { $in: paymentIds } }).lean(),
      LedgerEntry.find({ hospital: scope.hospitalId, serviceType: 'radiology', serviceReference: String(rr._id) }).sort({ createdAt: -1 }).lean(),
    ])
    const paidPaise = payments.filter((p) => ['captured', 'partially_refunded', 'refunded'].includes(p.status)).reduce((s, p) => s + p.amountPaise, 0)
    const refundedPaise = payments.reduce((s, p) => s + (p.refundPaise || 0), 0)
    const netPaidPaise = Math.max(0, paidPaise - refundedPaise)
    const outstandingPaise = rr.status === 'cancelled' ? 0 : Math.max(0, rr.chargePaise - netPaidPaise)
    return res.json({
      success: true,
      data: {
        requestNumber: rr.requestNumber,
        chargePaise: rr.chargePaise,
        paidPaise,
        refundedPaise,
        netPaidPaise,
        outstandingPaise,
        paymentStatus: rr.paymentStatus,
        payments,
        invoices,
        refunds,
        ledger,
      },
    })
  } catch (err) {
    return next(err)
  }
})

router.post('/requests/:id/record-payment', requirePermission('radiology:billing'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId))
    if (!rr) return res.status(404).json({ success: false, message: 'Radiology request not found' })
    if (rr.status === 'cancelled') return res.status(409).json({ success: false, message: 'Cancelled radiology request cannot be billed' })
    const b = req.body || {}
    const paymentMode = String(b.paymentMode || '').trim()
    if (!OFFLINE_PAYMENT_MODES.includes(paymentMode)) {
      return res.status(400).json({ success: false, message: `Invalid paymentMode. Supported: ${OFFLINE_PAYMENT_MODES.join(', ')}` })
    }
    const existingCaptured = await Payment.find({ hospital: scope.hospitalId, serviceType: 'radiology', serviceReference: rr._id, status: { $in: ['captured', 'partially_refunded'] } }).lean()
    const alreadyNetPaid = existingCaptured.reduce((s, p) => s + Math.max(0, p.amountPaise - (p.refundPaise || 0)), 0)
    const remainingPaise = Math.max(0, rr.chargePaise - alreadyNetPaid)
    if (remainingPaise <= 0) {
      return res.status(409).json({ success: false, message: 'Radiology request is already fully paid (duplicate charge prevented)' })
    }
    const amountPaise = b.amountPaise !== undefined ? Math.round(Number(b.amountPaise)) : remainingPaise
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > remainingPaise) {
      return res.status(400).json({ success: false, message: `Payment amount must be between 1 and ${remainingPaise} paise` })
    }
    const refNumber = String(b.paymentReference || `OFFLINE-RAD-${rr.requestNumber}-${crypto.randomUUID().slice(0, 8)}`).trim().slice(0, 120)
    const payment = await Payment.create({
      paymentId: `PAY-${crypto.randomUUID()}`,
      hospital: scope.hospitalId,
      patient: rr.patient,
      serviceType: 'radiology',
      serviceReference: rr._id,
      amountPaise,
      currency: 'INR',
      status: 'created',
      paymentMethod: paymentMode,
      paymentMode,
      paymentReference: refNumber,
      transactionDate: b.transactionDate ? new Date(b.transactionDate) : new Date(),
      authorizedBy: req.user._id,
      evidenceNote: String(b.evidenceNote || '').trim().slice(0, 500),
      description: `Radiology: ${rr.examinationName} (${rr.requestNumber})`,
      referenceNumber: refNumber,
      timeline: [{ status: 'created', source: 'radiology_billing', note: `Recorded offline (${paymentMode})` }],
    })
    const captured = await capture(payment, refNumber, paymentMode, 'radiology_billing')
    const invoice = await generateInvoice(captured)
    return res.status(201).json({ success: true, data: { payment: captured, invoice } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate payment or invoice prevented' })
    return next(err)
  }
})

// ── Consumable Inventory Deduction (Atomic, Negative-Stock & Duplicate Safe) ─
router.post('/requests/:id/consumables', requirePermission('radiology:acquire'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const itemId = b.itemId
    const warehouseId = b.warehouseId
    const qty = Math.floor(Number(b.quantity))
    const idempotencyKey = String(req.headers['idempotency-key'] || b.idempotencyKey || '').trim().slice(0, 100)
    if (!isObjectId(itemId) || !isObjectId(warehouseId) || !Number.isFinite(qty) || qty <= 0 || !idempotencyKey) {
      return res.status(400).json({ success: false, message: 'itemId, warehouseId, positive integer quantity, and idempotencyKey are required' })
    }

    let result
    await session.withTransaction(async () => {
      const rr = await RadiologyRequest.findOne(reqQuery(req.params.id, scope.hospitalId)).session(session)
      if (!rr) throw Object.assign(new Error('Radiology request not found'), { status: 404 })
      if (rr.status === 'cancelled') throw Object.assign(new Error('Cannot deduct consumables for a cancelled request'), { status: 409 })

      const existingMove = await StockMovement.findOne({ hospital: scope.hospitalId, idempotencyKey }).session(session)
      if (existingMove) {
        result = { duplicate: true, movement: existingMove, request: rr }
        return
      }

      const [item, warehouse] = await Promise.all([
        InventoryItem.findOne({ _id: itemId, hospital: scope.hospitalId, isActive: true }).session(session),
        Warehouse.findOne({ _id: warehouseId, hospital: scope.hospitalId, isActive: true }).session(session),
      ])
      if (!item || !warehouse) throw Object.assign(new Error('Active inventory item and warehouse required'), { status: 404 })

      const stock = await InventoryStock.findOneAndUpdate(
        { hospital: scope.hospitalId, item: item._id, warehouse: warehouse._id, quantity: { $gte: qty } },
        { $inc: { quantity: -qty } },
        { session, returnDocument: 'after' }
      )
      if (!stock) {
        throw Object.assign(new Error(`Insufficient stock for ${item.name} (negative stock prevented)`), { status: 409 })
      }

      const [movement] = await StockMovement.create([{
        hospital: scope.hospitalId,
        inventoryItem: item._id,
        warehouse: warehouse._id,
        kind: 'issue',
        quantityDelta: -qty,
        reason: String(b.reason || `Radiology consumable for ${rr.requestNumber}`).trim().slice(0, 500),
        actor: req.user._id,
        reference: rr.requestNumber,
        idempotencyKey,
      }], { session })

      rr.consumablesUsed.push({
        item: item._id,
        itemName: item.name,
        warehouse: warehouse._id,
        quantity: qty,
        idempotencyKey,
        stockMovement: movement._id,
        deductedBy: req.user._id,
        deductedAt: new Date(),
      })
      await rr.save({ session })
      result = { duplicate: false, movement, remainingStock: stock.quantity, request: rr }
    })

    return res.status(result.duplicate ? 200 : 201).json({ success: true, duplicate: result.duplicate, data: result })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate consumable deduction prevented' })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Authoritative Radiology Reports (Unbounded MongoDB Aggregations) ─────────
router.get('/reports', requirePermission('radiology:reports'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }

    const [total, byModality, bySource, byStatus, tatAgg, revenueAgg] = await Promise.all([
      RadiologyRequest.countDocuments(match),
      RadiologyRequest.aggregate([{ $match: match }, { $group: { _id: '$modality', count: { $sum: 1 } } }]),
      RadiologyRequest.aggregate([{ $match: match }, { $group: { _id: '$sourceType', count: { $sum: 1 } } }]),
      RadiologyRequest.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      RadiologyRequest.aggregate([
        { $match: { ...match, verifiedAt: { $ne: null } } },
        { $project: { tatMinutes: { $divide: [{ $subtract: ['$verifiedAt', '$requestedAt'] }, 60000] } } },
        { $group: { _id: null, avgTatMinutes: { $avg: '$tatMinutes' }, maxTatMinutes: { $max: '$tatMinutes' }, verifiedCount: { $sum: 1 } } },
      ]),
      RadiologyRequest.aggregate([
        { $match: { ...match, status: { $ne: 'cancelled' } } },
        { $group: { _id: null, totalBilledPaise: { $sum: '$chargePaise' } } },
      ]),
    ])

    return res.json({
      success: true,
      data: {
        totalRequests: total,
        byModality: Object.fromEntries(byModality.map((r) => [r._id, r.count])),
        bySourceType: Object.fromEntries(bySource.map((r) => [r._id, r.count])),
        byStatus: Object.fromEntries(byStatus.map((r) => [r._id, r.count])),
        turnaroundStats: {
          avgTatMinutes: tatAgg[0]?.avgTatMinutes ? Math.round(tatAgg[0].avgTatMinutes) : 0,
          maxTatMinutes: tatAgg[0]?.maxTatMinutes ? Math.round(tatAgg[0].maxTatMinutes) : 0,
          verifiedCount: tatAgg[0]?.verifiedCount || 0,
        },
        totalBilledPaise: revenueAgg[0]?.totalBilledPaise || 0,
        pacsIntegrationStatus: process.env.PACS_DICOMWEB_BASE_URL ? 'configured_external' : 'not_configured_local_private_storage',
      },
    })
  } catch (err) {
    return next(err)
  }
})

module.exports = router
