const { Router } = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const Admission = require('../models/Admission')
const DischargeRequest = require('../models/DischargeRequest')
const Doctor = require('../models/Doctor')
const Hospital = require('../models/Hospital')
const Room = require('../models/Room')
const User = require('../models/User')
const TestBooking = require('../models/TestBooking')
const { Prescription, DispensingEvent, Medicine } = require('../models/Operations')
const { InpatientVital, InpatientNote, TreatmentOrder, MedicationAdministration, NursingCareTask, NursingHandover } = require('../models/InpatientCare')
const { protect, requirePermission, requireAnyPermission, requireRoles } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const { recordAudit } = require('../utils/audit')
const { notifyStaff } = require('../services/staffNotifications')

const router = Router()
router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'nursing' }))

function validId(v) { return mongoose.isValidObjectId(v) }

async function loadAdmission(hospitalId, idOrCode) {
  const query = validId(idOrCode) ? { _id: idOrCode, hospital: hospitalId } : { admissionId: String(idOrCode).toUpperCase(), hospital: hospitalId }
  return Admission.findOne(query)
    .populate('patient', 'patientId fullName age dateOfBirth gender mobile guardianName guardianMobile emergencyContactName emergencyContactMobile')
    .populate('assignedDoctor', 'doctorId fullName specialization user')
    .populate('assignedNurses', 'name employeeId email jobTitle')
    .populate('room', 'name roomNumber category floor perDayCharge')
    .populate('bed', 'bedNumber status category')
}

function nurseHasAccess(user, admission) {
  const uid = String(user._id)
  if ((admission.assignedNurses || []).some(n => String(n._id || n) === uid)) return true
  const roomId = String(admission.room?._id || admission.room || '')
  if (roomId && (user.assignedRooms || []).some(r => String(r) === roomId)) return true
  const cat = admission.room?.category || admission.preferredCategory || ''
  if (cat && (user.assignedWardCategories || []).includes(cat)) return true
  return false
}

function assertClinicalAccess(req, res, admission) {
  if (!admission) { res.status(404).json({ success: false, message: 'Admission not found' }); return false }
  if (req.user.role === 'nursing_staff' && !nurseHasAccess(req.user, admission)) {
    res.status(403).json({ success: false, message: 'You are not assigned to this patient or ward' })
    return false
  }
  if (req.user.role === 'doctor' && String(admission.assignedDoctor?._id || admission.assignedDoctor || '') !== String(req.user.doctorProfileId || '')) {
    res.status(403).json({ success: false, message: 'This inpatient admission is not assigned to you' })
    return false
  }
  return true
}

function evaluateVitalAlerts(v) {
  const reasons = []
  const tempC = v.temperature?.value !== null && v.temperature?.value !== undefined
    ? (v.temperature.unit === 'F' ? (v.temperature.value - 32) * 5 / 9 : v.temperature.value)
    : null
  if (tempC !== null && (tempC >= 38.0 || tempC <= 35.0)) reasons.push(`Temperature ${v.temperature.value}°${v.temperature.unit}`)
  if (v.pulse !== null && v.pulse !== undefined && (v.pulse < 50 || v.pulse > 110)) reasons.push(`Pulse ${v.pulse} bpm`)
  if (v.respiratoryRate !== null && v.respiratoryRate !== undefined && (v.respiratoryRate < 10 || v.respiratoryRate > 28)) reasons.push(`Resp rate ${v.respiratoryRate}/min`)
  if (v.oxygenSaturation !== null && v.oxygenSaturation !== undefined && v.oxygenSaturation < 94) reasons.push(`SpO2 ${v.oxygenSaturation}%`)
  if (v.bloodPressureSystolic !== null && v.bloodPressureSystolic !== undefined && (v.bloodPressureSystolic < 90 || v.bloodPressureSystolic > 160)) reasons.push(`BP ${v.bloodPressureSystolic}/${v.bloodPressureDiastolic ?? '-'} mmHg`)
  return reasons
}

// List active admitted patients scoped by role (nurse -> assigned wards/patients, doctor -> assigned patients)
router.get('/admissions', requireAnyPermission('nursing:view', 'admissions:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId, status: req.query.status || 'admitted' }
    if (req.user.role === 'doctor') filter.assignedDoctor = req.user.doctorProfileId || null
    if (req.user.role === 'nursing_staff') {
      const or = [{ assignedNurses: req.user._id }]
      if (req.user.assignedRooms?.length) or.push({ room: { $in: req.user.assignedRooms } })
      if (req.user.assignedWardCategories?.length) or.push({ preferredCategory: { $in: req.user.assignedWardCategories } })
      filter.$or = or
    }
    if (req.query.ward) filter.preferredCategory = String(req.query.ward)
    const admissions = await Admission.find(filter)
      .populate('patient', 'patientId fullName age gender mobile')
      .populate('assignedDoctor', 'doctorId fullName specialization')
      .populate('assignedNurses', 'name employeeId')
      .populate('room', 'name roomNumber category floor')
      .populate('bed', 'bedNumber status category')
      .sort({ admissionDate: -1 })
      .limit(100)
      .lean()
    return res.json({ success: true, data: { admissions } })
  } catch (e) { return next(e) }
})

// Canonical Inpatient Care Record
router.get('/admissions/:id/care-record', requireAnyPermission('nursing:view', 'admissions:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await loadAdmission(scope.hospitalId, req.params.id)
    if (!assertClinicalAccess(req, res, admission)) return

    const admId = admission._id
    const ptId = admission.patient._id
    const since = admission.admissionDate || admission.createdAt
    const [vitals, notes, orders, marTasks, careTasks, testBookings, prescriptions, dispensings, discharge] = await Promise.all([
      InpatientVital.find({ hospital: scope.hospitalId, admission: admId }).populate('recordedBy', 'name role employeeId').sort({ recordedAt: -1 }).limit(100).lean(),
      InpatientNote.find({ hospital: scope.hospitalId, admission: admId }).populate('author', 'name role employeeId').sort({ createdAt: -1 }).limit(100).lean(),
      TreatmentOrder.find({ hospital: scope.hospitalId, admission: admId }).populate('doctor', 'doctorId fullName').populate('medicine', 'name strength dosageForm').sort({ createdAt: -1 }).lean(),
      MedicationAdministration.find({ hospital: scope.hospitalId, admission: admId }).populate('administeredBy', 'name role employeeId').sort({ scheduledFor: 1 }).limit(200).lean(),
      NursingCareTask.find({ hospital: scope.hospitalId, admission: admId }).populate('assignedTo completedBy', 'name role employeeId').sort({ dueAt: 1 }).limit(100).lean(),
      TestBooking.find({ hospital: scope.hospitalId, patient: ptId, bookingDate: { $gte: since }, bookingStatus: { $ne: 'cancelled' } }).select('bookingId workflowStage bookingStatus paymentStatus items reportUrl reportPublishedAt resultSummary').sort({ bookingDate: -1 }).lean(),
      Prescription.find({ hospital: scope.hospitalId, patient: ptId, $or: [{ admission: admId }, { createdAt: { $gte: since } }] }).populate('doctor', 'doctorId fullName').sort({ createdAt: -1 }).lean(),
      DispensingEvent.find({ hospital: scope.hospitalId, patient: ptId, $or: [{ admission: admId }, { occurredAt: { $gte: since } }] }).select('receiptNumber prescription items totalAmount totalPaise amountPaidPaise returnedPaise paymentStatus occurredAt').sort({ occurredAt: -1 }).lean(),
      DischargeRequest.findOne({ hospital: scope.hospitalId, admission: admId }).lean(),
    ])

    return res.json({
      success: true,
      data: { admission, vitals, notes, orders, marTasks, careTasks, testBookings, prescriptions, dispensings, discharge },
    })
  } catch (e) { return next(e) }
})

// Record allergy
router.post('/admissions/:id/allergies', requireAnyPermission('nursing:vitals', 'admissions:edit'), [
  body('substance').trim().isLength({ min: 2, max: 120 }),
  body('reaction').optional().trim().isLength({ max: 300 }),
  body('severity').optional().isIn(['mild', 'moderate', 'severe', 'unknown']),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter valid allergy details' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await loadAdmission(scope.hospitalId, req.params.id)
    if (!assertClinicalAccess(req, res, admission)) return
    admission.allergies.push({ substance: req.body.substance.trim(), reaction: req.body.reaction || '', severity: req.body.severity || 'unknown', recordedBy: req.user._id, recordedAt: new Date() })
    await admission.save()
    await recordAudit(req, { action: 'inpatient.allergy.added', hospital: scope.hospitalId, resource: 'Admission', resourceId: admission._id })
    return res.status(201).json({ success: true, data: { allergies: admission.allergies } })
  } catch (e) { return next(e) }
})

// Record vitals
router.post('/admissions/:id/vitals', requirePermission('nursing:vitals'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await loadAdmission(scope.hospitalId, req.params.id)
    if (!assertClinicalAccess(req, res, admission)) return
    if (admission.status !== 'admitted') return res.status(409).json({ success: false, message: 'Vitals can only be recorded for admitted patients' })
    const payload = {
      hospital: scope.hospitalId,
      admission: admission._id,
      patient: admission.patient._id,
      recordedBy: req.user._id,
      recordedAt: req.body.recordedAt ? new Date(req.body.recordedAt) : new Date(),
      temperature: { value: req.body.temperature ?? null, unit: req.body.temperatureUnit === 'F' ? 'F' : 'C' },
      pulse: req.body.pulse ?? null,
      respiratoryRate: req.body.respiratoryRate ?? null,
      bloodPressureSystolic: req.body.bloodPressureSystolic ?? null,
      bloodPressureDiastolic: req.body.bloodPressureDiastolic ?? null,
      oxygenSaturation: req.body.oxygenSaturation ?? null,
      painScore: req.body.painScore ?? null,
      notes: String(req.body.notes || '').trim().slice(0, 1000),
      escalatedToDoctor: Boolean(req.body.escalatedToDoctor),
    }
    const alertReasons = evaluateVitalAlerts(payload)
    payload.alertReasons = alertReasons
    payload.isAlert = alertReasons.length > 0
    const vital = await InpatientVital.create(payload)
    await recordAudit(req, { action: 'inpatient.vitals.recorded', hospital: scope.hospitalId, resource: 'InpatientVital', resourceId: vital._id })
    if (payload.escalatedToDoctor || payload.isAlert) {
      void notifyStaff({
        hospitalId: scope.hospitalId,
        targetRoles: ['doctor'],
        requiredPermission: 'nursing:view',
        serviceType: 'admission',
        referenceId: admission.admissionId,
        title: `Inpatient vital alert (${admission.patient.patientId})`,
        message: `${admission.patient.fullName} (${admission.admissionId}): ${alertReasons.join(', ') || payload.notes || 'Escalated by nursing staff'}`,
        patientName: admission.patient.fullName,
        patientId: admission.patient.patientId,
        nextAction: 'Review inpatient care record',
        targetNav: 'Dashboard',
      })
    }
    return res.status(201).json({ success: true, data: { vital } })
  } catch (e) { return next(e) }
})

// Auditable vital amendment (never silent overwrite)
router.patch('/vitals/:vitalId/amend', requirePermission('nursing:vitals'), [body('reason').trim().isLength({ min: 3, max: 500 })], async (req, res, next) => {
  try {
    if (!validId(req.params.vitalId) || !validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Valid vital ID and amendment reason are required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const vital = await InpatientVital.findOne({ _id: req.params.vitalId, hospital: scope.hospitalId })
    if (!vital) return res.status(404).json({ success: false, message: 'Vital record not found' })
    const admission = await loadAdmission(scope.hospitalId, vital.admission)
    if (!assertClinicalAccess(req, res, admission)) return
    const previousValues = { temperature: vital.temperature, pulse: vital.pulse, respiratoryRate: vital.respiratoryRate, bloodPressureSystolic: vital.bloodPressureSystolic, bloodPressureDiastolic: vital.bloodPressureDiastolic, oxygenSaturation: vital.oxygenSaturation, notes: vital.notes }
    vital.amendments.push({ amendedBy: req.user._id, reason: req.body.reason.trim(), previousValues, amendedAt: new Date() })
    if (req.body.temperature !== undefined) vital.temperature = { value: req.body.temperature, unit: req.body.temperatureUnit === 'F' ? 'F' : (vital.temperature?.unit || 'C') }
    if (req.body.pulse !== undefined) vital.pulse = req.body.pulse
    if (req.body.respiratoryRate !== undefined) vital.respiratoryRate = req.body.respiratoryRate
    if (req.body.bloodPressureSystolic !== undefined) vital.bloodPressureSystolic = req.body.bloodPressureSystolic
    if (req.body.bloodPressureDiastolic !== undefined) vital.bloodPressureDiastolic = req.body.bloodPressureDiastolic
    if (req.body.oxygenSaturation !== undefined) vital.oxygenSaturation = req.body.oxygenSaturation
    if (req.body.notes !== undefined) vital.notes = String(req.body.notes).trim().slice(0, 1000)
    const alertReasons = evaluateVitalAlerts(vital)
    vital.alertReasons = alertReasons
    vital.isAlert = alertReasons.length > 0
    await vital.save()
    await recordAudit(req, { action: 'inpatient.vitals.amended', hospital: scope.hospitalId, resource: 'InpatientVital', resourceId: vital._id })
    return res.json({ success: true, data: { vital } })
  } catch (e) { return next(e) }
})

// Nursing observation / escalation
router.post('/admissions/:id/observations', requirePermission('nursing:observations'), [body('content').trim().isLength({ min: 3, max: 4000 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter observation notes' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await loadAdmission(scope.hospitalId, req.params.id)
    if (!assertClinicalAccess(req, res, admission)) return
    const escalated = Boolean(req.body.escalatedToDoctor)
    const note = await InpatientNote.create({
      hospital: scope.hospitalId,
      admission: admission._id,
      patient: admission.patient._id,
      author: req.user._id,
      authorRole: req.user.role === 'doctor' ? 'doctor' : req.user.role === 'hospital_admin' ? 'hospital_admin' : 'nursing_staff',
      noteType: escalated ? 'escalation' : 'nursing_observation',
      content: req.body.content.trim(),
      isInternalStaffOnly: true,
      escalatedToDoctor: escalated,
    })
    await recordAudit(req, { action: 'inpatient.observation.created', hospital: scope.hospitalId, resource: 'InpatientNote', resourceId: note._id })
    if (escalated) {
      void notifyStaff({
        hospitalId: scope.hospitalId,
        targetRoles: ['doctor'],
        requiredPermission: 'nursing:view',
        serviceType: 'admission',
        referenceId: admission.admissionId,
        title: `Nursing escalation (${admission.patient.patientId})`,
        message: `${admission.patient.fullName}: ${req.body.content.trim().slice(0, 140)}`,
        patientName: admission.patient.fullName,
        patientId: admission.patient.patientId,
        nextAction: 'Review inpatient observation',
        targetNav: 'Dashboard',
      })
    }
    return res.status(201).json({ success: true, data: { note } })
  } catch (e) { return next(e) }
})

// Doctor round progress note (Doctor only)
router.post('/admissions/:id/doctor-notes', requireRoles('doctor'), [body('content').trim().isLength({ min: 3, max: 4000 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter progress note' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await loadAdmission(scope.hospitalId, req.params.id)
    if (!assertClinicalAccess(req, res, admission)) return
    const note = await InpatientNote.create({
      hospital: scope.hospitalId,
      admission: admission._id,
      patient: admission.patient._id,
      author: req.user._id,
      authorRole: 'doctor',
      noteType: 'doctor_round',
      content: req.body.content.trim(),
      isInternalStaffOnly: req.body.isInternalStaffOnly !== false,
    })
    await recordAudit(req, { action: 'inpatient.doctor_round.created', hospital: scope.hospitalId, resource: 'InpatientNote', resourceId: note._id })
    return res.status(201).json({ success: true, data: { note } })
  } catch (e) { return next(e) }
})

// Care team assignment / reassignment (Ward Manager / Hospital Admin)
router.patch('/admissions/:id/care-team', requireAnyPermission('admissions:manage', 'nursing:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await Admission.findOne(validId(req.params.id) ? { _id: req.params.id, hospital: scope.hospitalId } : { admissionId: String(req.params.id).toUpperCase(), hospital: scope.hospitalId })
    if (!admission) return res.status(404).json({ success: false, message: 'Admission not found' })
    if (Array.isArray(req.body.assignedNurses)) {
      const nurses = await User.find({ _id: { $in: req.body.assignedNurses }, hospital: scope.hospitalId, role: 'nursing_staff', isActive: true }).select('_id').lean()
      admission.assignedNurses = nurses.map(n => n._id)
    }
    if (req.body.assignedDoctor) {
      const doc = await Doctor.findOne({ _id: req.body.assignedDoctor, hospital: scope.hospitalId, isActive: true }).select('_id')
      if (!doc) return res.status(400).json({ success: false, message: 'Active doctor not found in this hospital' })
      admission.assignedDoctor = doc._id
    }
    admission.careTeamHistory.push({ action: 'care_team.updated', actor: req.user._id, doctor: admission.assignedDoctor, nurses: admission.assignedNurses, reason: String(req.body.reason || 'Care team assignment updated').trim(), at: new Date() })
    await admission.save()
    await recordAudit(req, { action: 'inpatient.care_team.updated', hospital: scope.hospitalId, resource: 'Admission', resourceId: admission._id })
    const updated = await loadAdmission(scope.hospitalId, admission._id)
    return res.json({ success: true, data: { admission: updated } })
  } catch (e) { return next(e) }
})

// Create doctor treatment order + optional doctor-confirmed MAR schedule (Doctor only)
router.post('/admissions/:id/orders', requireRoles('doctor'), [body('medicationName').trim().isLength({ min: 2, max: 200 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Order name is required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await loadAdmission(scope.hospitalId, req.params.id)
    if (!assertClinicalAccess(req, res, admission)) return
    if (admission.status !== 'admitted') return res.status(409).json({ success: false, message: 'Treatment orders require an active admitted patient' })
    let medicineId = null
    if (req.body.medicine && validId(req.body.medicine)) {
      const med = await Medicine.findOne({ _id: req.body.medicine, hospital: scope.hospitalId }).select('_id').lean()
      if (!med) return res.status(400).json({ success: false, message: 'Medicine not found in this hospital' })
      medicineId = med._id
    }
    const scheduledTimes = Array.isArray(req.body.scheduledTimes) ? req.body.scheduledTimes.map(s => String(s).trim()).filter(Boolean).slice(0, 12) : []
    const doctorConfirmedSchedule = Boolean(req.body.doctorConfirmedSchedule && scheduledTimes.length > 0)
    const order = await TreatmentOrder.create({
      hospital: scope.hospitalId,
      admission: admission._id,
      patient: admission.patient._id,
      doctor: req.user.doctorProfileId,
      createdBy: req.user._id,
      orderType: ['medication', 'care', 'monitoring', 'diet'].includes(req.body.orderType) ? req.body.orderType : 'medication',
      medicine: medicineId,
      prescription: validId(req.body.prescription) ? req.body.prescription : null,
      medicationName: req.body.medicationName.trim(),
      dose: String(req.body.dose || '').trim().slice(0, 120),
      route: String(req.body.route || '').trim().slice(0, 80),
      frequency: String(req.body.frequency || '').trim().slice(0, 120),
      duration: String(req.body.duration || '').trim().slice(0, 120),
      instructions: String(req.body.instructions || '').trim().slice(0, 1000),
      scheduledTimes,
      doctorConfirmedSchedule,
    })
    let createdTasks = []
    if (doctorConfirmedSchedule && order.orderType === 'medication') {
      const baseDate = req.body.scheduleDate ? new Date(req.body.scheduleDate) : new Date()
      const dateStr = baseDate.toISOString().slice(0, 10)
      const docs = scheduledTimes.map(slot => ({
        hospital: scope.hospitalId,
        admission: admission._id,
        patient: admission.patient._id,
        order: order._id,
        prescription: order.prescription,
        medicine: order.medicine,
        medicationName: order.medicationName,
        dose: order.dose,
        route: order.route,
        instructions: order.instructions,
        scheduledFor: /^\d{2}:\d{2}$/.test(slot) ? new Date(`${dateStr}T${slot}:00.000Z`) : baseDate,
        scheduledSlot: slot,
        status: 'scheduled',
      }))
      createdTasks = await MedicationAdministration.insertMany(docs)
    }
    await recordAudit(req, { action: 'inpatient.order.created', hospital: scope.hospitalId, resource: 'TreatmentOrder', resourceId: order._id })
    return res.status(201).json({ success: true, data: { order, marTasks: createdTasks } })
  } catch (e) { return next(e) }
})

// Amend or discontinue treatment order (Doctor only; nurses cannot modify)
router.patch('/orders/:orderId', requireRoles('doctor'), [body('reason').trim().isLength({ min: 3, max: 500 })], async (req, res, next) => {
  try {
    if (!validId(req.params.orderId) || !validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Valid order ID and reason are required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const order = await TreatmentOrder.findOne({ _id: req.params.orderId, hospital: scope.hospitalId })
    if (!order) return res.status(404).json({ success: false, message: 'Treatment order not found' })
    if (String(order.doctor) !== String(req.user.doctorProfileId)) return res.status(403).json({ success: false, message: 'Only the treating doctor may modify this order' })

    if (req.body.action === 'discontinue') {
      order.status = 'discontinued'
      order.discontinuedBy = req.user._id
      order.discontinuedAt = new Date()
      order.discontinueReason = req.body.reason.trim()
      await order.save()
      await MedicationAdministration.updateMany(
        { hospital: scope.hospitalId, order: order._id, status: 'scheduled' },
        { $set: { status: 'withheld', reason: `Order discontinued: ${req.body.reason.trim()}` } }
      )
      await recordAudit(req, { action: 'inpatient.order.discontinued', hospital: scope.hospitalId, resource: 'TreatmentOrder', resourceId: order._id })
      return res.json({ success: true, data: { order } })
    }

    order.revisions.push({
      revisionNumber: order.revisionNumber || 1,
      changedBy: req.user._id,
      reason: req.body.reason.trim(),
      previousDose: order.dose,
      previousFrequency: order.frequency,
      previousInstructions: order.instructions,
      changedAt: new Date(),
    })
    order.revisionNumber = (order.revisionNumber || 1) + 1
    if (req.body.dose !== undefined) order.dose = String(req.body.dose).trim()
    if (req.body.frequency !== undefined) order.frequency = String(req.body.frequency).trim()
    if (req.body.instructions !== undefined) order.instructions = String(req.body.instructions).trim()
    order.status = 'amended'
    await order.save()
    await MedicationAdministration.updateMany(
      { hospital: scope.hospitalId, order: order._id, status: 'scheduled' },
      { $set: { dose: order.dose, instructions: order.instructions } }
    )
    await recordAudit(req, { action: 'inpatient.order.amended', hospital: scope.hospitalId, resource: 'TreatmentOrder', resourceId: order._id })
    return res.json({ success: true, data: { order } })
  } catch (e) { return next(e) }
})

// Record Medication Administration (atomic, idempotent, never deducts stock)
router.post('/mar/:marId/record', requirePermission('nursing:mar'), [
  body('status').isIn(['given', 'delayed', 'withheld', 'missed', 'refused']),
  body('reason').optional().trim().isLength({ max: 500 }),
  body('observations').optional().trim().isLength({ max: 1000 }),
], async (req, res, next) => {
  try {
    if (!validId(req.params.marId) || !validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid MAR administration payload' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const status = req.body.status
    const reason = String(req.body.reason || '').trim()
    if (status !== 'given' && !reason) return res.status(400).json({ success: false, message: 'A reason is required for delayed, withheld, missed, or refused doses' })
    const existing = await MedicationAdministration.findOne({ _id: req.params.marId, hospital: scope.hospitalId })
    if (!existing) return res.status(404).json({ success: false, message: 'Medication administration task not found' })
    const admission = await loadAdmission(scope.hospitalId, existing.admission)
    if (!assertClinicalAccess(req, res, admission)) return
    if (admission.status !== 'admitted') return res.status(409).json({ success: false, message: 'Medication administration is closed for discharged admissions' })

    const key = String(req.get('idempotency-key') || req.body.idempotencyKey || '').trim()
    if (key) {
      const dup = await MedicationAdministration.findOne({ hospital: scope.hospitalId, idempotencyKey: key })
      if (dup) return res.json({ success: true, duplicate: true, data: { mar: dup } })
    }
    const order = await TreatmentOrder.findById(existing.order).select('status')
    if (!order || order.status === 'discontinued') return res.status(409).json({ success: false, message: 'Cannot administer a discontinued medication order' })

    const update = {
      $set: { status, administeredBy: req.user._id, administeredAt: new Date(), reason, observations: String(req.body.observations || '').trim(), ...(key ? { idempotencyKey: key } : {}) },
      ...(existing.status === 'delayed' ? { $push: { amendments: { amendedBy: req.user._id, reason: reason || 'Finalized after delay', previousStatus: 'delayed', previousReason: existing.reason || '', amendedAt: new Date() } } } : {}),
    }
    const updated = await MedicationAdministration.findOneAndUpdate(
      { _id: existing._id, hospital: scope.hospitalId, status: { $in: ['scheduled', 'delayed'] } },
      update,
      { returnDocument: 'after' }
    )
    if (!updated) return res.status(409).json({ success: false, message: 'This scheduled dose has already been recorded' })
    await recordAudit(req, { action: `inpatient.mar.${status}`, hospital: scope.hospitalId, resource: 'MedicationAdministration', resourceId: updated._id })
    return res.json({ success: true, data: { mar: updated } })
  } catch (e) { return next(e) }
})

// Auditable MAR correction
router.patch('/mar/:marId/amend', requirePermission('nursing:mar'), [
  body('status').isIn(['given', 'delayed', 'withheld', 'missed', 'refused']),
  body('reason').trim().isLength({ min: 3, max: 500 }),
], async (req, res, next) => {
  try {
    if (!validId(req.params.marId) || !validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Valid MAR ID and correction reason are required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const mar = await MedicationAdministration.findOne({ _id: req.params.marId, hospital: scope.hospitalId })
    if (!mar) return res.status(404).json({ success: false, message: 'MAR record not found' })
    const admission = await loadAdmission(scope.hospitalId, mar.admission)
    if (!assertClinicalAccess(req, res, admission)) return
    mar.amendments.push({ amendedBy: req.user._id, reason: req.body.reason.trim(), previousStatus: mar.status, previousReason: mar.reason, amendedAt: new Date() })
    mar.status = req.body.status
    mar.reason = req.body.reason.trim()
    await mar.save()
    await recordAudit(req, { action: 'inpatient.mar.amended', hospital: scope.hospitalId, resource: 'MedicationAdministration', resourceId: mar._id })
    return res.json({ success: true, data: { mar } })
  } catch (e) { return next(e) }
})

// Nursing Care Tasks
router.post('/admissions/:id/care-tasks', requireAnyPermission('nursing:tasks', 'admissions:edit'), [body('title').trim().isLength({ min: 2, max: 200 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Task title is required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const admission = await loadAdmission(scope.hospitalId, req.params.id)
    if (!assertClinicalAccess(req, res, admission)) return
    const task = await NursingCareTask.create({
      hospital: scope.hospitalId,
      admission: admission._id,
      patient: admission.patient._id,
      title: req.body.title.trim(),
      category: ['vitals', 'hygiene', 'mobility', 'dressing', 'intake_output', 'general'].includes(req.body.category) ? req.body.category : 'general',
      dueAt: req.body.dueAt ? new Date(req.body.dueAt) : new Date(),
      assignedTo: validId(req.body.assignedTo) ? req.body.assignedTo : null,
      notes: String(req.body.notes || '').trim(),
      createdBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { task } })
  } catch (e) { return next(e) }
})

router.patch('/care-tasks/:taskId/complete', requirePermission('nursing:tasks'), async (req, res, next) => {
  try {
    if (!validId(req.params.taskId)) return res.status(400).json({ success: false, message: 'Invalid task id' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const task = await NursingCareTask.findOne({ _id: req.params.taskId, hospital: scope.hospitalId })
    if (!task) return res.status(404).json({ success: false, message: 'Care task not found' })
    const admission = await loadAdmission(scope.hospitalId, task.admission)
    if (!assertClinicalAccess(req, res, admission)) return
    task.status = 'completed'
    task.completedBy = req.user._id
    task.completedAt = new Date()
    if (req.body.notes) task.notes = String(req.body.notes).trim()
    await task.save()
    return res.json({ success: true, data: { task } })
  } catch (e) { return next(e) }
})

// Shift Handovers
router.get('/handovers', requirePermission('nursing:handover'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.status) filter.status = req.query.status
    const handovers = await NursingHandover.find(filter).populate('outgoingNurse incomingNurse acknowledgedBy', 'name employeeId').sort({ createdAt: -1 }).limit(50).lean()
    return res.json({ success: true, data: { handovers } })
  } catch (e) { return next(e) }
})

router.post('/handovers', requirePermission('nursing:handover'), [
  body('shiftLabel').trim().isLength({ min: 2, max: 80 }),
  body('handoverNotes').trim().isLength({ min: 3, max: 4000 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Shift label and handover notes are required' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const handover = await NursingHandover.create({
      hospital: scope.hospitalId,
      wardCategory: String(req.body.wardCategory || 'all'),
      room: validId(req.body.room) ? req.body.room : null,
      shiftLabel: req.body.shiftLabel.trim(),
      outgoingNurse: req.user._id,
      incomingNurse: validId(req.body.incomingNurse) ? req.body.incomingNurse : null,
      admissionsSummary: Array.isArray(req.body.admissionsSummary) ? req.body.admissionsSummary : [],
      handoverNotes: req.body.handoverNotes.trim(),
    })
    await recordAudit(req, { action: 'inpatient.handover.submitted', hospital: scope.hospitalId, resource: 'NursingHandover', resourceId: handover._id })
    return res.status(201).json({ success: true, data: { handover } })
  } catch (e) { return next(e) }
})

router.patch('/handovers/:id/acknowledge', requirePermission('nursing:handover'), async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid handover id' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const handover = await NursingHandover.findOneAndUpdate(
      { _id: req.params.id, hospital: scope.hospitalId, status: 'submitted' },
      { $set: { status: 'acknowledged', acknowledgedBy: req.user._id, acknowledgedAt: new Date(), incomingNurse: req.user._id } },
      { returnDocument: 'after' }
    )
    if (!handover) return res.status(404).json({ success: false, message: 'Pending shift handover not found' })
    await recordAudit(req, { action: 'inpatient.handover.acknowledged', hospital: scope.hospitalId, resource: 'NursingHandover', resourceId: handover._id })
    return res.json({ success: true, data: { handover } })
  } catch (e) { return next(e) }
})

// Nurse directory & ward assignment for Ward Manager / Hospital Admin
router.get('/nurses', requireAnyPermission('admissions:view', 'nursing:view', 'users:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const nurses = await User.find({ hospital: scope.hospitalId, role: 'nursing_staff', isActive: true })
      .select('name email employeeId jobTitle assignedWardCategories assignedRooms')
      .sort({ name: 1 })
      .lean()
    return res.json({ success: true, data: { nurses } })
  } catch (e) { return next(e) }
})

router.patch('/nurses/:userId/wards', requireAnyPermission('admissions:manage', 'nursing:manage', 'users:manage'), async (req, res, next) => {
  try {
    if (!validId(req.params.userId)) return res.status(400).json({ success: false, message: 'Invalid user id' })
    const scope = await resolveHospital(req, req.body.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const nurse = await User.findOne({ _id: req.params.userId, hospital: scope.hospitalId, role: 'nursing_staff' })
    if (!nurse) return res.status(404).json({ success: false, message: 'Nurse not found' })
    if (Array.isArray(req.body.assignedWardCategories)) nurse.assignedWardCategories = req.body.assignedWardCategories.map(s => String(s).trim()).filter(Boolean)
    if (Array.isArray(req.body.assignedRooms)) {
      const rooms = await Room.find({ _id: { $in: req.body.assignedRooms }, hospital: scope.hospitalId }).select('_id').lean()
      nurse.assignedRooms = rooms.map(r => r._id)
    }
    await nurse.save()
    return res.json({ success: true, data: { nurse: { _id: nurse._id, name: nurse.name, assignedWardCategories: nurse.assignedWardCategories, assignedRooms: nurse.assignedRooms } } })
  } catch (e) { return next(e) }
})

module.exports = router

