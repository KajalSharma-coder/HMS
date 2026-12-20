const { Router } = require('express')
const mongoose = require('mongoose')
const EmergencyCase = require('../models/EmergencyCase')
const Patient = require('../models/Patient')
const Doctor = require('../models/Doctor')
const User = require('../models/User')
const Hospital = require('../models/Hospital')
const Room = require('../models/Room')
const Bed = require('../models/Bed')
const Admission = require('../models/Admission')
const TestBooking = require('../models/TestBooking')
const { Prescription } = require('../models/Operations')
const Payment = require('../models/Payment')
const { protect, requirePermission } = require('../middleware/auth')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { notifyStaff } = require('../services/staffNotifications')

const router = Router()
router.use(protect)

const ACTIVE_STATUSES = [
  'arrived',
  'awaiting_triage',
  'triaged',
  'awaiting_assessment',
  'under_treatment',
  'under_observation',
  'disposition_planned',
]
const CLINICAL_FINAL_STATUSES = ['admitted', 'transferred', 'discharged', 'closed']

const ALLOWED_TRANSITIONS = Object.freeze({
  arrived: ['awaiting_triage', 'triaged', 'under_treatment', 'transferred', 'closed'],
  awaiting_triage: ['triaged', 'under_treatment', 'transferred', 'closed'],
  triaged: ['awaiting_assessment', 'under_treatment', 'under_observation', 'disposition_planned', 'admitted', 'transferred', 'discharged'],
  awaiting_assessment: ['under_treatment', 'under_observation', 'disposition_planned', 'admitted', 'transferred', 'discharged'],
  under_treatment: ['under_observation', 'disposition_planned', 'admitted', 'transferred', 'discharged'],
  under_observation: ['under_treatment', 'disposition_planned', 'admitted', 'transferred', 'discharged'],
  disposition_planned: ['under_treatment', 'under_observation', 'admitted', 'transferred', 'discharged'],
  admitted: ['closed'],
  transferred: ['closed'],
  discharged: ['closed'],
  closed: [],
})

const PRIORITY_RANK = {
  immediate: 1,
  very_urgent: 2,
  urgent: 3,
  less_urgent: 4,
  non_urgent: 5,
  not_yet_assessed: 6,
}

function hasPerm(user, perm) {
  if (!user) return false
  if (user.role === 'super_admin' || user.role === 'hospital_admin') return true
  const perms = user.effectivePermissions || user.permissions || []
  return perms.includes('*') || perms.includes(perm)
}

function canViewMlc(user) {
  return hasPerm(user, 'emergency:mlc')
}

function canViewClinical(user) {
  return hasPerm(user, 'emergency:clinical') || hasPerm(user, 'emergency:triage') || hasPerm(user, 'emergency:dispose')
}

function sanitizeCaseForUser(doc, user) {
  const obj = doc && typeof doc.toObject === 'function' ? doc.toObject() : { ...doc }
  const nowMs = Date.now()
  obj.waitingMinutes = obj.arrivedAt
    ? Math.max(0, Math.round((((obj.firstTriagedAt || obj.closedAt) ? new Date(obj.firstTriagedAt || obj.closedAt).getTime() : nowMs) - new Date(obj.arrivedAt).getTime()) / 60000))
    : 0
  obj.priorityRank = PRIORITY_RANK[obj.triagePriority] || 6

  if (!canViewMlc(user)) {
    delete obj.mlc
  }
  if (!canViewClinical(user)) {
    obj.clinicalNotes = []
    obj.diagnosis = ''
    obj.treatmentPlan = ''
    obj.medicalHistory = ''
    if (obj.disposition) {
      obj.disposition = {
        type: obj.disposition.type,
        receivingFacility: obj.disposition.receivingFacility,
        clinicianApprovedAt: obj.disposition.clinicianApprovedAt,
        patientAcknowledged: obj.disposition.patientAcknowledged,
      }
    }
  }
  return obj
}

function isObjectId(val) {
  return mongoose.isValidObjectId(val)
}

function buildCaseQuery(idParam, tenantFilter) {
  if (isObjectId(idParam)) return { _id: idParam, ...tenantFilter }
  return { caseNumber: String(idParam).trim().toUpperCase(), ...tenantFilter }
}

function normalizeVitalsInput(input, userId) {
  if (!input || typeof input !== 'object') return null
  const numOrNull = (v, min, max) => {
    if (v === '' || v === null || v === undefined) return null
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max) return null
    return n
  }
  return {
    recordedAt: new Date(),
    recordedBy: userId,
    bpSystolic: numOrNull(input.bpSystolic, 0, 400),
    bpDiastolic: numOrNull(input.bpDiastolic, 0, 300),
    pulse: numOrNull(input.pulse, 0, 300),
    temperatureC: numOrNull(input.temperatureC, 20, 45),
    respiratoryRate: numOrNull(input.respiratoryRate, 0, 120),
    spo2: numOrNull(input.spo2, 0, 100),
    weightKg: numOrNull(input.weightKg, 0, 500),
    painScore: numOrNull(input.painScore, 0, 10),
    bloodGlucose: numOrNull(input.bloodGlucose, 0, 2000),
    notes: String(input.notes || '').trim().slice(0, 500),
  }
}

// ── Summary KPIs (database-backed MongoDB aggregations) ──────────────────────
router.get('/summary', requirePermission('emergency:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }

    const [statusCounts, priorityCounts, activeMlcCount, bedStats] = await Promise.all([
      EmergencyCase.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      EmergencyCase.aggregate([{ $match: { ...match, status: { $in: ACTIVE_STATUSES } } }, { $group: { _id: '$triagePriority', count: { $sum: 1 } } }]),
      canViewMlc(req.user)
        ? EmergencyCase.countDocuments({ ...match, isMlc: true, status: { $in: ACTIVE_STATUSES } })
        : Promise.resolve(0),
      Bed.aggregate([
        { $match: { hospital: match.hospital, isActive: { $ne: false } } },
        {
          $lookup: {
            from: 'rooms',
            localField: 'room',
            foreignField: '_id',
            as: 'roomDoc',
          },
        },
        { $unwind: '$roomDoc' },
        { $match: { 'roomDoc.isActive': { $ne: false } } },
        {
          $group: {
            _id: '$status',
            total: { $sum: 1 },
            emergencyBeds: {
              $sum: {
                $cond: [
                  { $regexMatch: { input: { $ifNull: ['$roomDoc.category', ''] }, regex: /emergency|casualty|trauma|observation|icu/i } },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
    ])

    const byStatus = Object.fromEntries(statusCounts.map((r) => [r._id, r.count]))
    const byPriority = Object.fromEntries(priorityCounts.map((r) => [r._id, r.count]))
    const activeCases = ACTIVE_STATUSES.reduce((sum, s) => sum + (byStatus[s] || 0), 0)
    const completedCases = ['admitted', 'transferred', 'discharged', 'closed'].reduce((sum, s) => sum + (byStatus[s] || 0), 0)
    const availableBeds = bedStats.find((b) => b._id === 'available')?.total || 0
    const occupiedBeds = bedStats.find((b) => b._id === 'occupied')?.total || 0
    const totalActiveBeds = bedStats.reduce((sum, b) => sum + b.total, 0)
    const availableEmergencyBeds = bedStats.find((b) => b._id === 'available')?.emergencyBeds || 0

    return res.json({
      success: true,
      data: {
        activeCases,
        awaitingTriage: (byStatus.arrived || 0) + (byStatus.awaiting_triage || 0),
        awaitingAssessment: (byStatus.triaged || 0) + (byStatus.awaiting_assessment || 0),
        underTreatment: byStatus.under_treatment || 0,
        underObservation: byStatus.under_observation || 0,
        awaitingDisposition: byStatus.disposition_planned || 0,
        completedCases,
        activeMlcCount: canViewMlc(req.user) ? activeMlcCount : null,
        byPriority,
        beds: {
          totalActiveBeds,
          availableBeds,
          occupiedBeds,
          availableEmergencyBeds,
        },
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── List Emergency Cases (search, filter, sort, pagination) ──────────────────
router.get('/cases', requirePermission('emergency:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const filter = { hospital: scope.hospitalId }
    if (req.query.status === 'active') {
      filter.status = { $in: ACTIVE_STATUSES }
    } else if (req.query.status && EmergencyCase.EMERGENCY_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status
    }
    if (req.query.priority && EmergencyCase.TRIAGE_PRIORITIES.includes(req.query.priority)) {
      filter.triagePriority = req.query.priority
    }
    if (req.query.category && EmergencyCase.EMERGENCY_CATEGORIES.includes(req.query.category)) {
      filter.emergencyCategory = req.query.category
    }
    if (req.query.arrivalMode && EmergencyCase.ARRIVAL_MODES.includes(req.query.arrivalMode)) {
      filter.arrivalMode = req.query.arrivalMode
    }
    if (req.query.isMlc === 'true' && canViewMlc(req.user)) {
      filter.isMlc = true
    }

    if (req.query.search) {
      const term = String(req.query.search).trim().slice(0, 48).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(term, 'i')
      const matchingPatients = await Patient.find({
        hospital: scope.hospitalId,
        $or: [{ patientId: re }, { fullName: re }, { mobile: re }],
      }).select('_id').limit(200).lean()
      filter.$and = (filter.$and || []).concat([{
        $or: [
          { caseNumber: re },
          { presentingComplaint: re },
          { temporaryIdentityLabel: re },
          ...(matchingPatients.length ? [{ patient: { $in: matchingPatients.map((p) => p._id) } }] : []),
        ],
      }])
    }

    const page = Math.max(Number(req.query.page) || 1, 1)
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100)
    const sortMap = {
      newest: { arrivedAt: -1 },
      oldest: { arrivedAt: 1 },
      updated: { updatedAt: -1 },
    }
    const sort = sortMap[req.query.sort] || { arrivedAt: -1 }

    const [cases, total] = await Promise.all([
      EmergencyCase.find(filter)
        .populate('patient', 'patientId fullName age gender mobile bloodGroup allergyStatus allergies')
        .populate('assignedDoctor', 'doctorId fullName specialization')
        .populate('assignedNurses', 'name email role')
        .populate('room', 'roomNumber category floor')
        .populate('bed', 'bedNumber status')
        .populate('linkedAdmission', 'admissionId status')
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit),
      EmergencyCase.countDocuments(filter),
    ])

    return res.json({
      success: true,
      data: {
        cases: cases.map((c) => sanitizeCaseForUser(c, req.user)),
        pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 },
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Register Emergency Case (NO OTP or advance payment required) ─────────────
router.post('/cases', requirePermission('emergency:create'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const body = req.body || {}
    const presentingComplaint = String(body.presentingComplaint || '').trim()
    if (presentingComplaint.length < 2) {
      return res.status(400).json({ success: false, message: 'Presenting complaint is required' })
    }

    const requestKey = String(req.headers['idempotency-key'] || body.requestKey || '').trim().slice(0, 64)
    if (requestKey) {
      const existing = await EmergencyCase.findOne({ hospital: scope.hospitalId, requestKey })
        .populate('patient', 'patientId fullName age gender mobile')
      if (existing) {
        return res.status(200).json({ success: true, duplicate: true, data: { emergencyCase: sanitizeCaseForUser(existing, req.user) } })
      }
    }

    const isUnidentified = Boolean(body.isUnidentifiedPatient)
    let patientDoc = null

    if (body.patientId || body.patient) {
      const pQuery = isObjectId(body.patient)
        ? { _id: body.patient, hospital: scope.hospitalId }
        : { patientId: String(body.patientId || body.patient).trim().toUpperCase(), hospital: scope.hospitalId }
      patientDoc = await Patient.findOne(pQuery)
      if (!patientDoc) {
        return res.status(404).json({ success: false, message: 'Patient not found in this hospital' })
      }
    } else {
      // Create either a quick new patient OR temporary unidentified identity without OTP/payment
      const patientId = await nextIdentifier('HMS')
      const safeName = isUnidentified
        ? String(body.temporaryIdentityLabel || `Unidentified Emergency Patient (${patientId})`).trim().slice(0, 120)
        : String(body.patientName || '').trim().slice(0, 120)
      if (!safeName) {
        return res.status(400).json({ success: false, message: 'Provide existing patient, patientName, or mark as unidentified patient' })
      }
      const allowedGenders = ['female', 'male', 'other', 'prefer_not_to_say']
      const gender = allowedGenders.includes(body.gender) ? body.gender : 'prefer_not_to_say'
      const mobile = String(body.mobile || (isUnidentified ? 'UNIDENTIFIED' : 'PENDING')).trim().slice(0, 24)
      const ageNum = body.age !== undefined && body.age !== '' && body.age !== null ? Number(body.age) : null
      patientDoc = await Patient.create({
        patientId,
        hospital: scope.hospitalId,
        fullName: safeName,
        age: Number.isFinite(ageNum) && ageNum >= 0 && ageNum <= 125 ? ageNum : null,
        gender,
        mobile,
        emergencyContactName: String(body.emergencyContactName || '').trim().slice(0, 100),
        emergencyContactMobile: String(body.emergencyContactMobile || '').trim().slice(0, 24),
        allergyStatus: 'unknown',
        visitType: 'emergency',
        chiefComplaint: presentingComplaint,
      })
    }

    const arrivalMode = EmergencyCase.ARRIVAL_MODES.includes(body.arrivalMode) ? body.arrivalMode : 'walk_in'
    const emergencyCategory = EmergencyCase.EMERGENCY_CATEGORIES.includes(body.emergencyCategory) ? body.emergencyCategory : 'general_emergency'
    const caseNumber = await nextIdentifier('EMG')

    const isMlcFlag = Boolean(body.isMlc)
    const initialDoctorId = isObjectId(body.assignedDoctor) ? body.assignedDoctor : null
    if (initialDoctorId) {
      const validDoc = await Doctor.findOne({ _id: initialDoctorId, hospital: scope.hospitalId, isActive: true }).select('_id').lean()
      if (!validDoc) return res.status(400).json({ success: false, message: 'Assigned doctor not found in this hospital' })
    }

    const created = await EmergencyCase.create({
      caseNumber,
      requestKey,
      hospital: scope.hospitalId,
      patient: patientDoc._id,
      isUnidentifiedPatient: isUnidentified,
      temporaryIdentityLabel: isUnidentified ? patientDoc.fullName : '',
      arrivedAt: body.arrivedAt ? new Date(body.arrivedAt) : new Date(),
      arrivalMode,
      presentingComplaint,
      emergencyCategory,
      incidentLocation: String(body.incidentLocation || '').trim().slice(0, 300),
      referringFacility: String(body.referringFacility || '').trim().slice(0, 200),
      accompanyingPerson: String(body.accompanyingPerson || '').trim().slice(0, 160),
      accompanyingContact: String(body.accompanyingContact || '').trim().slice(0, 24),
      emergencyContactName: String(body.emergencyContactName || '').trim().slice(0, 120),
      emergencyContactMobile: String(body.emergencyContactMobile || '').trim().slice(0, 24),
      status: 'awaiting_triage',
      statusHistory: [{
        fromStatus: '',
        toStatus: 'awaiting_triage',
        reason: `Emergency arrival (${arrivalMode})`,
        actor: req.user._id,
        actorRole: req.user.role,
        at: new Date(),
      }],
      assignedDoctor: initialDoctorId,
      isMlc: isMlcFlag,
      mlc: isMlcFlag ? {
        mlcReference: String(body.mlcReference || '').trim().slice(0, 80),
        incidentCategory: String(body.mlcIncidentCategory || '').trim().slice(0, 100),
        incidentAt: body.mlcIncidentAt ? new Date(body.mlcIncidentAt) : null,
        circumstances: String(body.mlcCircumstances || '').trim().slice(0, 2000),
        policeNotified: false,
        updatedBy: req.user._id,
        updatedAt: new Date(),
      } : undefined,
      createdBy: req.user._id,
    })

    await recordAudit(req, {
      action: 'emergency.case.create',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(created._id),
      details: { caseNumber, arrivalMode, emergencyCategory, isUnidentified, isMlc: isMlcFlag },
    })

    void notifyStaff({
      hospitalId: scope.hospitalId,
      roles: ['doctor', 'nursing_staff', 'hospital_admin'],
      title: `New Emergency Case ${caseNumber}`,
      message: `${emergencyCategory.replace(/_/g, ' ')} arrival (${arrivalMode.replace(/_/g, ' ')}) awaiting triage.`,
      category: 'emergency',
      referenceId: String(created._id),
    }).catch(() => {})

    const populated = await EmergencyCase.findById(created._id)
      .populate('patient', 'patientId fullName age gender mobile allergyStatus allergies')
      .populate('assignedDoctor', 'doctorId fullName specialization')

    return res.status(201).json({ success: true, data: { emergencyCase: sanitizeCaseForUser(populated, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Case Details ─────────────────────────────────────────────────────────────
router.get('/cases/:id', requirePermission('emergency:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const doc = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
      .populate('patient', 'patientId fullName age gender mobile email bloodGroup allergyStatus allergies chronicConditions')
      .populate('assignedDoctor', 'doctorId fullName specialization')
      .populate('assignedNurses', 'name email role')
      .populate('room', 'roomNumber category floor perDayCharge')
      .populate('bed', 'bedNumber status')
      .populate('linkedAdmission', 'admissionId status preferredCategory')
      .populate('linkedTestBookings', 'bookingId bookingStatus paymentStatus sampleId totalAmount')
      .populate('linkedPrescriptions', 'status items createdAt finalizedAt')
      .populate('triageHistory.assessedBy', 'name role')
      .populate('clinicalNotes.recordedBy', 'name role')
      .populate('statusHistory.actor', 'name role')
      .populate('identityReconciliations.reconciledBy', 'name role')

    if (!doc) return res.status(404).json({ success: false, message: 'Emergency case not found' })
    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(doc, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Identity Reconciliation (Unidentified -> Confirmed Patient) ──────────────
router.post('/cases/:id/reconcile-identity', requirePermission('emergency:create'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })

    if (!ec.isUnidentifiedPatient) {
      return res.status(409).json({
        success: false,
        message: 'Identity reconciliation is restricted to temporary unidentified emergency records to prevent merging unrelated patients',
      })
    }

    const reason = String(req.body?.reason || '').trim()
    if (reason.length < 5) {
      return res.status(400).json({ success: false, message: 'A verification reason (min 5 characters) is required' })
    }

    const targetId = req.body?.targetPatientId || req.body?.targetPatient
    if (!targetId) {
      return res.status(400).json({ success: false, message: 'targetPatientId is required' })
    }
    const targetPatient = await Patient.findOne({
      ...(isObjectId(targetId) ? { _id: targetId } : { patientId: String(targetId).trim().toUpperCase() }),
      hospital: scope.hospitalId,
      isActive: true,
    })
    if (!targetPatient) {
      return res.status(404).json({ success: false, message: 'Target patient record not found in this hospital' })
    }
    if (String(targetPatient._id) === String(ec.patient)) {
      return res.status(409).json({ success: false, message: 'Target patient is already linked to this emergency case' })
    }

    const previousPatient = ec.patient
    ec.identityReconciliations.push({
      previousPatient,
      newPatient: targetPatient._id,
      reason,
      reconciledBy: req.user._id,
      reconciledAt: new Date(),
    })
    ec.patient = targetPatient._id
    ec.isUnidentifiedPatient = false
    await ec.save()

    await recordAudit(req, {
      action: 'emergency.identity.reconcile',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(ec._id),
      details: { previousPatient: String(previousPatient), newPatient: String(targetPatient._id), reason },
    })

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(ec, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Clinician-Led Triage & Reassessment (Append-Only History) ────────────────
router.post('/cases/:id/triage', requirePermission('emergency:triage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })
    if (ec.status === 'closed') return res.status(409).json({ success: false, message: 'Closed emergency case cannot be triaged' })

    const priority = String(req.body?.priority || '').trim()
    if (!EmergencyCase.TRIAGE_PRIORITIES.includes(priority) || priority === 'not_yet_assessed') {
      return res.status(400).json({ success: false, message: 'Valid clinician-assigned triage priority is required' })
    }

    const isReassessment = ec.triageHistory.length > 0
    const changeReason = String(req.body?.changeReason || '').trim()
    if (isReassessment && priority !== ec.triagePriority && changeReason.length < 3) {
      return res.status(400).json({ success: false, message: 'Provide a reason when changing triage priority' })
    }

    const vitals = normalizeVitalsInput(req.body?.vitals, req.user._id)
    const entry = {
      priority,
      previousPriority: ec.triagePriority,
      isReassessment,
      presentingComplaint: String(req.body?.presentingComplaint || ec.presentingComplaint).trim().slice(0, 1000),
      observations: String(req.body?.observations || '').trim().slice(0, 2000),
      notes: String(req.body?.notes || '').trim().slice(0, 2000),
      changeReason,
      vitals,
      assessedBy: req.user._id,
      assessedByRole: req.user.role,
      assessedAt: new Date(),
    }

    ec.triageHistory.push(entry)
    if (vitals) ec.vitals.push(vitals)
    ec.triagePriority = priority
    if (!ec.firstTriagedAt) ec.firstTriagedAt = entry.assessedAt
    ec.lastTriagedAt = entry.assessedAt

    if (['arrived', 'awaiting_triage'].includes(ec.status)) {
      ec.statusHistory.push({
        fromStatus: ec.status,
        toStatus: 'triaged',
        reason: `Initial clinician triage (${priority})`,
        actor: req.user._id,
        actorRole: req.user.role,
        at: entry.assessedAt,
      })
      ec.status = 'triaged'
    }
    await ec.save()

    await recordAudit(req, {
      action: isReassessment ? 'emergency.triage.reassess' : 'emergency.triage.initial',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(ec._id),
      details: { caseNumber: ec.caseNumber, priority, previousPriority: entry.previousPriority, changeReason },
    })

    if (['immediate', 'very_urgent'].includes(priority)) {
      void notifyStaff({
        hospitalId: scope.hospitalId,
        roles: ['doctor', 'nursing_staff'],
        title: `Urgent Escalation: ${ec.caseNumber}`,
        message: `Clinician assigned priority ${priority.replace(/_/g, ' ').toUpperCase()}.`,
        category: 'emergency',
        referenceId: String(ec._id),
      }).catch(() => {})
    }

    return res.status(201).json({ success: true, data: { emergencyCase: sanitizeCaseForUser(ec, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── State Machine Status Transition ──────────────────────────────────────────
router.patch('/cases/:id/status', requirePermission('emergency:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const nextStatus = String(req.body?.status || '').trim()
    const reason = String(req.body?.reason || '').trim()
    if (!EmergencyCase.EMERGENCY_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ success: false, message: 'Invalid emergency status' })
    }

    if (CLINICAL_FINAL_STATUSES.includes(nextStatus) && !hasPerm(req.user, 'emergency:dispose')) {
      return res.status(403).json({ success: false, message: 'Authorized clinician permission (emergency:dispose) is required to finalize clinical outcomes' })
    }
    if (!CLINICAL_FINAL_STATUSES.includes(nextStatus) && !hasPerm(req.user, 'emergency:clinical') && !hasPerm(req.user, 'emergency:triage')) {
      return res.status(403).json({ success: false, message: 'Clinical permission required to advance emergency case status' })
    }

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })

    const allowed = ALLOWED_TRANSITIONS[ec.status] || []
    if (!allowed.includes(nextStatus)) {
      return res.status(409).json({ success: false, message: `Cannot transition emergency case from ${ec.status} to ${nextStatus}` })
    }

    const prev = ec.status
    ec.status = nextStatus
    if (nextStatus === 'closed') ec.closedAt = new Date()
    ec.statusHistory.push({
      fromStatus: prev,
      toStatus: nextStatus,
      reason,
      actor: req.user._id,
      actorRole: req.user.role,
      at: new Date(),
    })
    await ec.save()

    await recordAudit(req, {
      action: 'emergency.status.change',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(ec._id),
      details: { caseNumber: ec.caseNumber, fromStatus: prev, toStatus: nextStatus, reason },
    })

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(ec, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Append Vitals ────────────────────────────────────────────────────────────
router.post('/cases/:id/vitals', requirePermission('emergency:clinical'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })
    if (ec.status === 'closed') return res.status(409).json({ success: false, message: 'Cannot record vitals on a closed case' })

    const vitals = normalizeVitalsInput(req.body, req.user._id)
    ec.vitals.push(vitals)
    await ec.save()
    return res.status(201).json({ success: true, data: { vitals: ec.vitals[ec.vitals.length - 1] } })
  } catch (err) {
    return next(err)
  }
})

// ── Append Clinical / Nursing / Handover Note (No Silent Overwrite) ─────────
router.post('/cases/:id/notes', requirePermission('emergency:clinical'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })

    const content = String(req.body?.content || '').trim()
    if (content.length < 2) return res.status(400).json({ success: false, message: 'Note content is required' })

    const allowedTypes = ['initial_assessment', 'examination', 'reassessment', 'nursing', 'handover', 'procedure', 'amendment']
    const noteType = allowedTypes.includes(req.body?.noteType) ? req.body.noteType : 'examination'
    const amendmentReason = String(req.body?.amendmentReason || '').trim().slice(0, 500)
    if ((noteType === 'amendment' || ec.isClinicalFinalized) && amendmentReason.length < 3) {
      return res.status(400).json({ success: false, message: 'An amendment reason is required for finalized clinical records' })
    }

    ec.clinicalNotes.push({
      noteType: ec.isClinicalFinalized ? 'amendment' : noteType,
      content: content.slice(0, 4000),
      amendedFrom: isObjectId(req.body?.amendedFrom) ? req.body.amendedFrom : null,
      amendmentReason,
      recordedBy: req.user._id,
      recordedByRole: req.user.role,
      recordedAt: new Date(),
    })
    await ec.save()
    return res.status(201).json({ success: true, data: { note: ec.clinicalNotes[ec.clinicalNotes.length - 1] } })
  } catch (err) {
    return next(err)
  }
})

// ── Clinician Diagnosis, Allergies & Treatment Plan ──────────────────────────
router.patch('/cases/:id/clinical', requirePermission('emergency:clinical'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })
    if (ec.isClinicalFinalized) {
      return res.status(409).json({ success: false, message: 'Finalized clinical record cannot be overwritten. Append an amendment note instead.' })
    }

    const body = req.body || {}
    if (body.allergyStatus && ['unknown', 'none_known', 'confirmed'].includes(body.allergyStatus)) {
      ec.allergyStatus = body.allergyStatus
    }
    if (Array.isArray(body.allergies)) {
      ec.allergies = body.allergies.map((s) => String(s).trim()).filter(Boolean).slice(0, 40)
    }
    if (Array.isArray(body.chronicConditions)) {
      ec.chronicConditions = body.chronicConditions.map((s) => String(s).trim()).filter(Boolean).slice(0, 40)
    }
    if (body.medicalHistory !== undefined) ec.medicalHistory = String(body.medicalHistory).trim().slice(0, 4000)
    if (body.diagnosis !== undefined && hasPerm(req.user, 'emergency:dispose')) {
      ec.diagnosis = String(body.diagnosis).trim().slice(0, 2000)
    }
    if (body.treatmentPlan !== undefined) ec.treatmentPlan = String(body.treatmentPlan).trim().slice(0, 2000)
    await ec.save()

    await recordAudit(req, {
      action: 'emergency.clinical.update',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(ec._id),
      details: { caseNumber: ec.caseNumber },
    })

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(ec, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Assign Clinical Team (Doctor / Nurses) ───────────────────────────────────
router.post('/cases/:id/assign-team', requirePermission('emergency:beds'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })

    const body = req.body || {}
    if (body.doctorId) {
      const doctor = await Doctor.findOne({ _id: body.doctorId, hospital: scope.hospitalId, isActive: true }).select('_id').lean()
      if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found in this hospital' })
      ec.assignedDoctor = doctor._id
    }
    if (Array.isArray(body.nurseIds)) {
      const validIds = body.nurseIds.filter(isObjectId)
      const nurses = await User.find({ _id: { $in: validIds }, hospital: scope.hospitalId, isActive: true }).select('_id').lean()
      ec.assignedNurses = nurses.map((n) => n._id)
    }
    ec.careTeamHistory.push({
      action: 'team_assigned',
      doctor: ec.assignedDoctor,
      nurses: ec.assignedNurses,
      reason: String(body.reason || '').trim().slice(0, 500),
      actor: req.user._id,
      at: new Date(),
    })
    await ec.save()

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(ec, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Transaction-Safe Emergency Bed Allocation / Transfer (Reuses Room/Bed) ───
router.post('/cases/:id/allocate-bed', requirePermission('emergency:beds'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const bedId = req.body?.bedId || req.body?.bed
    if (!isObjectId(bedId)) return res.status(400).json({ success: false, message: 'Valid bedId is required' })

    let updatedCase
    await session.withTransaction(async () => {
      const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId })).session(session)
      if (!ec) throw Object.assign(new Error('Emergency case not found'), { status: 404 })
      if (['closed', 'discharged', 'transferred', 'admitted'].includes(ec.status)) {
        throw Object.assign(new Error('Cannot allocate an emergency bed for a finalized case'), { status: 409 })
      }

      const candidate = await Bed.findOne({ _id: bedId, hospital: scope.hospitalId, isActive: { $ne: false } }).session(session)
      if (!candidate) throw Object.assign(new Error('Bed not found or inactive'), { status: 404 })
      const room = await Room.findOne({ _id: candidate.room, hospital: scope.hospitalId, isActive: { $ne: false } }).session(session)
      if (!room) throw Object.assign(new Error('Room is inactive or unavailable'), { status: 409 })

      const reservedBed = await Bed.findOneAndUpdate(
        { _id: candidate._id, hospital: scope.hospitalId, isActive: { $ne: false }, status: 'available' },
        { $set: { status: 'occupied', currentAdmission: null } },
        { returnDocument: 'after', session }
      )
      if (!reservedBed) throw Object.assign(new Error('Selected bed is already occupied or unavailable'), { status: 409 })

      if (ec.bed && String(ec.bed) !== String(reservedBed._id)) {
        await Bed.updateOne(
          { _id: ec.bed, hospital: scope.hospitalId, status: 'occupied' },
          { $set: { status: 'cleaning', currentAdmission: null } },
          { session }
        )
        const lastHist = ec.bedHistory[ec.bedHistory.length - 1]
        if (lastHist && !lastHist.releasedAt) lastHist.releasedAt = new Date()
      }

      ec.room = room._id
      ec.bed = reservedBed._id
      ec.bedHistory.push({ room: room._id, bed: reservedBed._id, allocatedAt: new Date(), releasedAt: null, actor: req.user._id })
      await ec.save({ session })
      updatedCase = ec
    })

    await recordAudit(req, {
      action: 'emergency.bed.allocate',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(updatedCase._id),
      details: { caseNumber: updatedCase.caseNumber, bedId: String(bedId) },
    })

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(updatedCase, req.user) } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Release Emergency Bed ────────────────────────────────────────────────────
router.post('/cases/:id/release-bed', requirePermission('emergency:beds'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    let updatedCase
    await session.withTransaction(async () => {
      const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId })).session(session)
      if (!ec) throw Object.assign(new Error('Emergency case not found'), { status: 404 })
      if (!ec.bed) throw Object.assign(new Error('No bed is currently allocated to this case'), { status: 409 })

      const hospital = await Hospital.findById(scope.hospitalId).select('settings.bedReleaseStatus').session(session)
      const releaseStatus = hospital?.settings?.bedReleaseStatus === 'available' ? 'available' : 'cleaning'
      await Bed.updateOne(
        { _id: ec.bed, hospital: scope.hospitalId, status: 'occupied' },
        { $set: { status: releaseStatus, currentAdmission: null } },
        { session }
      )
      const lastHist = ec.bedHistory[ec.bedHistory.length - 1]
      if (lastHist && !lastHist.releasedAt) lastHist.releasedAt = new Date()
      ec.room = null
      ec.bed = null
      await ec.save({ session })
      updatedCase = ec
    })

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(updatedCase, req.user) } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Link Existing TestBooking / Prescription ─────────────────────────────────
router.post('/cases/:id/link-investigation', requirePermission('emergency:clinical'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })

    const { type, referenceId } = req.body || {}
    if (!['test_booking', 'prescription'].includes(type) || !referenceId) {
      return res.status(400).json({ success: false, message: 'type (test_booking|prescription) and referenceId are required' })
    }

    if (type === 'test_booking') {
      const tb = await TestBooking.findOne({
        ...(isObjectId(referenceId) ? { _id: referenceId } : { bookingId: String(referenceId).toUpperCase() }),
        hospital: scope.hospitalId,
      }).select('_id')
      if (!tb) return res.status(404).json({ success: false, message: 'Test booking not found in this hospital' })
      if (!ec.linkedTestBookings.some((id) => String(id) === String(tb._id))) {
        ec.linkedTestBookings.push(tb._id)
      }
    } else {
      const rx = await Prescription.findOne({ _id: referenceId, hospital: scope.hospitalId }).select('_id')
      if (!rx) return res.status(404).json({ success: false, message: 'Prescription not found in this hospital' })
      if (!ec.linkedPrescriptions.some((id) => String(id) === String(rx._id))) {
        ec.linkedPrescriptions.push(rx._id)
      }
    }
    await ec.save()
    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(ec, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Transaction-Safe Emergency-to-IPD Conversion (Reuses Admission) ──────────
router.post('/cases/:id/convert-to-admission', requirePermission('emergency:dispose'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    let admissionDoc
    let updatedCase
    await session.withTransaction(async () => {
      const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId })).session(session)
      if (!ec) throw Object.assign(new Error('Emergency case not found'), { status: 404 })
      if (ec.linkedAdmission || ec.status === 'admitted') {
        throw Object.assign(new Error('Emergency case is already converted to an inpatient admission'), { status: 409 })
      }
      if (['closed', 'discharged', 'transferred'].includes(ec.status)) {
        throw Object.assign(new Error('Cannot admit a closed, discharged, or transferred emergency case'), { status: 409 })
      }

      const existingActive = await Admission.findOne({
        hospital: scope.hospitalId,
        patient: ec.patient,
        status: { $in: ['requested', 'under_review', 'approved', 'admitted'] },
      }).session(session)
      if (existingActive) {
        throw Object.assign(new Error(`Patient already has active admission ${existingActive.admissionId}`), { status: 409 })
      }

      const preferredCategory = String(req.body?.preferredCategory || 'general_ward').trim()
      const bedId = isObjectId(req.body?.bedId) ? req.body.bedId : ec.bed
      let roomDoc = null
      let bedDoc = null
      if (bedId) {
        bedDoc = await Bed.findOne({ _id: bedId, hospital: scope.hospitalId, isActive: { $ne: false } }).session(session)
        if (bedDoc) {
          roomDoc = await Room.findOne({ _id: bedDoc.room, hospital: scope.hospitalId, isActive: { $ne: false } }).session(session)
        }
      }

      const admissionId = await nextIdentifier('ADM')
      const shouldAdmitNow = Boolean(bedDoc && roomDoc && (bedDoc.status === 'available' || String(ec.bed) === String(bedDoc._id)))

      const [createdAdm] = await Admission.create([{
        admissionId,
        hospital: scope.hospitalId,
        patient: ec.patient,
        assignedDoctor: ec.assignedDoctor || null,
        assignedNurses: ec.assignedNurses || [],
        preferredCategory,
        visitType: 'emergency',
        isEmergency: true,
        reason: String(req.body?.reason || ec.presentingComplaint).trim().slice(0, 1000),
        diagnosis: ec.diagnosis || '',
        treatmentDetails: ec.treatmentPlan || '',
        previousMedicalHistory: ec.medicalHistory || '',
        allergyStatus: ec.allergyStatus || 'unknown',
        chronicConditions: ec.chronicConditions || [],
        emergencyContactName: ec.emergencyContactName || '',
        emergencyContactMobile: ec.emergencyContactMobile || '',
        admissionNotes: `Converted from Emergency Case ${ec.caseNumber}.`,
        room: shouldAdmitNow ? roomDoc._id : null,
        bed: shouldAdmitNow ? bedDoc._id : null,
        roomRatePaise: shouldAdmitNow ? Math.round(Number(roomDoc.perDayCharge || 0) * 100) : null,
        status: shouldAdmitNow ? 'admitted' : 'requested',
        admissionDate: shouldAdmitNow ? new Date() : null,
        doctorApprovedAt: new Date(),
        doctorApprovedBy: req.user._id,
        createdBy: req.user._id,
      }], { session })

      if (shouldAdmitNow) {
        await Bed.updateOne(
          { _id: bedDoc._id, hospital: scope.hospitalId },
          { $set: { status: 'occupied', currentAdmission: createdAdm._id } },
          { session }
        )
      }

      const prevStatus = ec.status
      ec.linkedAdmission = createdAdm._id
      ec.status = 'admitted'
      ec.isClinicalFinalized = true
      ec.disposition = {
        ...ec.disposition,
        type: 'admitted',
        clinicianApprovedBy: req.user._id,
        clinicianApprovedAt: new Date(),
      }
      ec.statusHistory.push({
        fromStatus: prevStatus,
        toStatus: 'admitted',
        reason: `Converted to IPD Admission ${admissionId}`,
        actor: req.user._id,
        actorRole: req.user.role,
        at: new Date(),
      })
      await ec.save({ session })

      admissionDoc = createdAdm
      updatedCase = ec
    })

    await recordAudit(req, {
      action: 'emergency.convert_to_ipd',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(updatedCase._id),
      details: { caseNumber: updatedCase.caseNumber, admissionId: admissionDoc.admissionId },
    })

    return res.status(201).json({
      success: true,
      data: {
        emergencyCase: sanitizeCaseForUser(updatedCase, req.user),
        admission: { _id: admissionDoc._id, admissionId: admissionDoc.admissionId, status: admissionDoc.status },
      },
    })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Disposition / Transfer / Discharge (Clinician Approved) ──────────────────
router.post('/cases/:id/disposition', requirePermission('emergency:dispose'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const body = req.body || {}
    const dispType = String(body.type || '').trim()
    if (!['transferred', 'discharged', 'referred', 'ama'].includes(dispType)) {
      return res.status(400).json({ success: false, message: 'Disposition type must be transferred, discharged, referred, or ama' })
    }

    let updatedCase
    await session.withTransaction(async () => {
      const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId })).session(session)
      if (!ec) throw Object.assign(new Error('Emergency case not found'), { status: 404 })
      if (['closed', 'admitted', 'transferred', 'discharged'].includes(ec.status)) {
        throw Object.assign(new Error(`Case already finalized with status ${ec.status}`), { status: 409 })
      }

      if (ec.bed) {
        const hospital = await Hospital.findById(scope.hospitalId).select('settings.bedReleaseStatus').session(session)
        const releaseStatus = hospital?.settings?.bedReleaseStatus === 'available' ? 'available' : 'cleaning'
        await Bed.updateOne(
          { _id: ec.bed, hospital: scope.hospitalId, status: 'occupied' },
          { $set: { status: releaseStatus, currentAdmission: null } },
          { session }
        )
        const lastHist = ec.bedHistory[ec.bedHistory.length - 1]
        if (lastHist && !lastHist.releasedAt) lastHist.releasedAt = new Date()
        ec.room = null
        ec.bed = null
      }

      const nextStatus = dispType === 'discharged' || dispType === 'ama' ? 'discharged' : 'transferred'
      const prevStatus = ec.status
      ec.status = nextStatus
      ec.isClinicalFinalized = true
      ec.disposition = {
        type: dispType,
        receivingFacility: String(body.receivingFacility || '').trim().slice(0, 200),
        transportDetails: String(body.transportDetails || '').trim().slice(0, 300),
        referralSummary: String(body.referralSummary || '').trim().slice(0, 2000),
        dischargeSummary: String(body.dischargeSummary || '').trim().slice(0, 4000),
        followUpInstructions: String(body.followUpInstructions || '').trim().slice(0, 2000),
        clinicianApprovedBy: req.user._id,
        clinicianApprovedAt: new Date(),
        patientAcknowledged: Boolean(body.patientAcknowledged),
      }
      ec.statusHistory.push({
        fromStatus: prevStatus,
        toStatus: nextStatus,
        reason: String(body.reason || `Clinician disposition: ${dispType}`).trim().slice(0, 500),
        actor: req.user._id,
        actorRole: req.user.role,
        at: new Date(),
      })
      await ec.save({ session })
      updatedCase = ec
    })

    await recordAudit(req, {
      action: `emergency.disposition.${dispType}`,
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(updatedCase._id),
      details: { caseNumber: updatedCase.caseNumber, type: dispType },
    })

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(updatedCase, req.user) } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally {
    await session.endSession()
  }
})

// ── Restricted Medico-Legal Case (MLC) Documentation ─────────────────────────
router.patch('/cases/:id/mlc', requirePermission('emergency:mlc'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })

    const body = req.body || {}
    ec.isMlc = body.isMlc !== undefined ? Boolean(body.isMlc) : ec.isMlc
    if (!ec.mlc) ec.mlc = {}
    if (body.mlcReference !== undefined) ec.mlc.mlcReference = String(body.mlcReference).trim().slice(0, 80)
    if (body.incidentCategory !== undefined) ec.mlc.incidentCategory = String(body.incidentCategory).trim().slice(0, 100)
    if (body.incidentAt !== undefined) ec.mlc.incidentAt = body.incidentAt ? new Date(body.incidentAt) : null
    if (body.circumstances !== undefined) ec.mlc.circumstances = String(body.circumstances).trim().slice(0, 2000)
    if (body.policeNotified !== undefined) ec.mlc.policeNotified = Boolean(body.policeNotified)
    if (body.policeNotificationRef !== undefined) ec.mlc.policeNotificationRef = String(body.policeNotificationRef).trim().slice(0, 120)
    if (body.note && String(body.note).trim()) {
      ec.mlc.notes = ec.mlc.notes || []
      ec.mlc.notes.push({ content: String(body.note).trim().slice(0, 2000), recordedBy: req.user._id, recordedAt: new Date() })
    }
    ec.mlc.updatedBy = req.user._id
    ec.mlc.updatedAt = new Date()
    await ec.save()

    await recordAudit(req, {
      action: 'emergency.mlc.update',
      hospital: scope.hospitalId,
      resource: 'EmergencyCase',
      resourceId: String(ec._id),
      details: { caseNumber: ec.caseNumber, isMlc: ec.isMlc, policeNotified: ec.mlc.policeNotified },
    })

    return res.json({ success: true, data: { emergencyCase: sanitizeCaseForUser(ec, req.user) } })
  } catch (err) {
    return next(err)
  }
})

// ── Non-Blocking Canonical Billing Summary (Reuses Payment/TestBooking) ──────
router.get('/cases/:id/billing-summary', requirePermission('emergency:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const ec = await EmergencyCase.findOne(buildCaseQuery(req.params.id, { hospital: scope.hospitalId }))
      .select('caseNumber patient linkedAdmission linkedTestBookings status')
      .lean()
    if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })

    const serviceRefs = [
      ...(ec.linkedAdmission ? [ec.linkedAdmission] : []),
      ...(ec.linkedTestBookings || []),
    ]
    const [payments, bookings] = await Promise.all([
      serviceRefs.length
        ? Payment.find({ hospital: scope.hospitalId, serviceReference: { $in: serviceRefs } })
            .select('paymentId serviceType amountPaise refundPaise status paymentMode capturedAt')
            .lean()
        : Promise.resolve([]),
      ec.linkedTestBookings?.length
        ? TestBooking.find({ hospital: scope.hospitalId, _id: { $in: ec.linkedTestBookings } })
            .select('bookingId totalAmount amountPaid paymentStatus')
            .lean()
        : Promise.resolve([]),
    ])

    const capturedPaise = payments
      .filter((p) => ['captured', 'partially_refunded', 'refunded'].includes(p.status))
      .reduce((sum, p) => sum + Number(p.amountPaise || 0), 0)
    const refundedPaise = payments.reduce((sum, p) => sum + Number(p.refundPaise || 0), 0)
    const pendingPaise = payments
      .filter((p) => ['created', 'pending', 'authorized'].includes(p.status))
      .reduce((sum, p) => sum + Number(p.amountPaise || 0), 0)
    const testTotalRupees = bookings.reduce((sum, b) => sum + Number(b.totalAmount || 0), 0)

    return res.json({
      success: true,
      data: {
        caseNumber: ec.caseNumber,
        careBlockedByPayment: false,
        linkedAdmissionId: ec.linkedAdmission || null,
        linkedTestBookingCount: bookings.length,
        testTotalRupees,
        capturedPaise,
        refundedPaise,
        netPaidPaise: capturedPaise - refundedPaise,
        pendingPaise,
        paymentCount: payments.length,
        payments,
      },
    })
  } catch (err) {
    return next(err)
  }
})

// ── Authoritative Emergency Reports (Unbounded MongoDB Aggregations) ─────────
router.get('/reports', requirePermission('emergency:reports'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }
    if (req.query.from || req.query.to) {
      match.arrivedAt = {}
      if (req.query.from) match.arrivedAt.$gte = new Date(req.query.from)
      if (req.query.to) {
        const end = new Date(req.query.to)
        end.setHours(23, 59, 59, 999)
        match.arrivedAt.$lte = end
      }
    }

    const [totals, byArrivalMode, byCategory, byPriority, byDisposition, waitingAgg] = await Promise.all([
      EmergencyCase.countDocuments(match),
      EmergencyCase.aggregate([{ $match: match }, { $group: { _id: '$arrivalMode', count: { $sum: 1 } } }]),
      EmergencyCase.aggregate([{ $match: match }, { $group: { _id: '$emergencyCategory', count: { $sum: 1 } } }]),
      EmergencyCase.aggregate([{ $match: match }, { $group: { _id: '$triagePriority', count: { $sum: 1 } } }]),
      EmergencyCase.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      EmergencyCase.aggregate([
        { $match: { ...match, firstTriagedAt: { $ne: null } } },
        {
          $project: {
            waitMinutes: { $divide: [{ $subtract: ['$firstTriagedAt', '$arrivedAt'] }, 60000] },
          },
        },
        {
          $group: {
            _id: null,
            avgWaitMinutes: { $avg: '$waitMinutes' },
            maxWaitMinutes: { $max: '$waitMinutes' },
            triagedCount: { $sum: 1 },
          },
        },
      ]),
    ])

    return res.json({
      success: true,
      data: {
        totalCases: totals,
        byArrivalMode: Object.fromEntries(byArrivalMode.map((r) => [r._id, r.count])),
        byCategory: Object.fromEntries(byCategory.map((r) => [r._id, r.count])),
        byPriority: Object.fromEntries(byPriority.map((r) => [r._id, r.count])),
        byStatus: Object.fromEntries(byDisposition.map((r) => [r._id, r.count])),
        triageWaitStats: {
          avgWaitMinutes: waitingAgg[0]?.avgWaitMinutes ? Math.round(waitingAgg[0].avgWaitMinutes) : 0,
          maxWaitMinutes: waitingAgg[0]?.maxWaitMinutes ? Math.round(waitingAgg[0].maxWaitMinutes) : 0,
          triagedCount: waitingAgg[0]?.triagedCount || 0,
        },
      },
    })
  } catch (err) {
    return next(err)
  }
})

module.exports = router
