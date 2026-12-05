const { Router } = require('express')
const mongoose = require('mongoose')
const { query, body, validationResult } = require('express-validator')
const Appointment = require('../models/Appointment')
const Doctor = require('../models/Doctor')
const Patient = require('../models/Patient')
const { protect, requirePermission } = require('../middleware/auth')
const { hospitalFilter } = require('../services/tenant')
const { recordAudit } = require('../utils/audit')
const { notifyEvent, cancelPendingReminders } = require('../services/notifications')
const { notifyStaff } = require('../services/staffNotifications')
const { nextIdentifier, nextCounter } = require('../services/sequence')
const router = Router()
router.use(protect)
const projection = 'appointmentId hospital patient doctor department appointmentDate slotStart tokenNumber bookingStatus notes symptoms clinicalNotes diagnosis followUpInstructions recommendedTests admissionRecommended admissionRecommendationReason bookedAt cancelledAt'
function scoped(req) {
  const filter = hospitalFilter(req, req.query.hospital)
  if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId
  return filter
}
function populate(query) { return query.populate('patient', 'patientId fullName mobile').populate('doctor', 'doctorId fullName').populate('department', 'name').populate('hospital', 'name') }
router.post('/', requirePermission('appointments:create'), [body('patientId').isString().trim().matches(/^HMS-\d{4}-\d{6}$/i), body('doctorId').isString().trim().isLength({ min: 4, max: 40 }), body('date').matches(/^\d{4}-\d{2}-\d{2}$/), body('slotStart').matches(/^([01]\d|2[0-3]):[0-5]\d$/)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Choose a patient, doctor, date, and time' })
    const hospital = hospitalFilter(req, req.body.hospital); const patient = await Patient.findOne({ patientId: req.body.patientId.toUpperCase(), ...hospital }).select('_id')
    const doctor = await Doctor.findOne({ $or: [{ doctorId: req.body.doctorId.toUpperCase() }, ...(mongoose.isValidObjectId(req.body.doctorId) ? [{ _id: req.body.doctorId }] : [])], ...hospital, isActive: true }).populate({ path: 'department', match: { isActive: true } })
    if (req.user.role === 'doctor' && String(doctor?._id) !== String(req.user.doctorProfileId)) return res.status(403).json({ success: false, message: 'Doctors may only book appointments for their own schedule' })
    if (!patient || !doctor?.department) return res.status(404).json({ success: false, message: 'Patient or available doctor not found' })
    const date = new Date(`${req.body.date}T00:00:00+05:30`); const instant = new Date(`${req.body.date}T${req.body.slotStart}:00+05:30`); const duration = doctor.appointmentDurationMinutes || 30
    const day = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(date)
    const slot = Number(req.body.slotStart.slice(0,2))*60+Number(req.body.slotStart.slice(3)); const from = doctor.availableFrom ? Number(doctor.availableFrom.slice(0,2))*60+Number(doctor.availableFrom.slice(3)) : -1; const to = doctor.availableTo ? Number(doctor.availableTo.slice(0,2))*60+Number(doctor.availableTo.slice(3)) : -1
    if (instant <= new Date() || !doctor.availableDays.includes(day) || doctor.leaveDates.includes(req.body.date) || slot < from || slot + duration > to || (slot-from)%duration || doctor.blockedSlots.some((row) => row.date === req.body.date && row.slotStart === req.body.slotStart)) return res.status(400).json({ success: false, message: 'Doctor is unavailable at that time' })
    const occupied = await Appointment.find({ hospital: doctor.hospital, doctor: doctor._id, appointmentDate: date, slotReserved: true }).select('slotStart durationMinutes').lean()
    if (occupied.some((row) => { const [h,m]=row.slotStart.split(':').map(Number); const start=h*60+m; return slot < start+(row.durationMinutes||30) && slot+duration > start })) return res.status(409).json({ success: false, message: 'That appointment time is already booked' })
    const tokenNumber = await nextCounter(`token-${doctor.hospital}-${doctor._id}-${req.body.date}`)
    const appointment = await Appointment.create({ appointmentId: await nextIdentifier('APT'), hospital: doctor.hospital, patient: patient._id, doctor: doctor._id, department: doctor.department._id, appointmentDate: date, slotStart: req.body.slotStart, durationMinutes: duration, consultationFee: doctor.consultationFees, tokenNumber, bookingStatus: 'confirmed' })
    await recordAudit(req, { action: 'appointment.manual_book', hospital: doctor.hospital, resource: 'Appointment', resourceId: appointment._id })
    return res.status(201).json({ success: true, data: { appointment } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'That appointment time is already booked' }); return next(error) }
})
router.get('/', requirePermission('appointments:view'), [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid appointment filters' })
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const filter = scoped(req); const page = Math.max(Number(req.query.page) || 1, 1); const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100)
    if (req.query.status && ['pending','confirmed','cancelled','completed','no_show'].includes(req.query.status)) filter.bookingStatus = req.query.status
    if (req.query.doctor) { const d = await Doctor.findOne({ $or: [{ doctorId: req.query.doctor.toUpperCase() }, ...(mongoose.isValidObjectId(req.query.doctor) ? [{ _id: req.query.doctor }] : [])], ...hospitalFilter(req, req.query.hospital) }).select('_id'); if (!d || (req.user.role === 'doctor' && String(d._id) !== String(req.user.doctorProfileId))) return res.json({ success: true, data: { appointments: [], pagination: { page, limit, total: 0, pages: 0 } } }); filter.doctor = d._id }
    if (req.query.date) { if (!/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) return res.status(400).json({ success: false, message: 'Invalid appointment date' }); const start = new Date(`${req.query.date}T00:00:00+05:30`); filter.appointmentDate = { $gte: start, $lt: new Date(start.getTime() + 86400000) } }
    if (req.query.search) { const term = String(req.query.search).trim().slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const patients = await Patient.find({ ...hospitalFilter(req, req.query.hospital), $or: [{ patientId: new RegExp(`^${term}$`, 'i') }, { fullName: new RegExp(term, 'i') }, { mobile: new RegExp(term, 'i') }] }).select('_id'); filter.patient = { $in: patients.map((p) => p._id) } }
    const [appointments, total] = await Promise.all([populate(Appointment.find(filter).select(projection).sort({ appointmentDate: -1, slotStart: 1 }).skip((page - 1) * limit).limit(limit)), Appointment.countDocuments(filter)])
    return res.json({ success: true, data: { appointments, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})
router.get('/:id', requirePermission('appointments:view'), async (req, res, next) => {
  try { const row = await populate(Appointment.findOne({ appointmentId: String(req.params.id).toUpperCase(), ...scoped(req) }).select(projection)); if (!row) return res.status(404).json({ success: false, message: 'Appointment not found' }); return res.json({ success: true, data: { appointment: row } }) } catch (error) { return next(error) }
})
router.patch('/:id/reschedule', requirePermission('appointments:edit'), [body('date').matches(/^\d{4}-\d{2}-\d{2}$/), body('slotStart').matches(/^([01]\d|2[0-3]):[0-5]\d$/)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Choose a valid appointment date and time' })
    const filter = { appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital) }; if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId
    const row = await Appointment.findOne({ ...filter, bookingStatus: { $in: ['pending', 'confirmed'] } }); if (!row) return res.status(404).json({ success: false, message: 'Active appointment not found' })
    const doctor = await Doctor.findOne({ _id: row.doctor, hospital: row.hospital, isActive: true }); if (!doctor) return res.status(404).json({ success: false, message: 'Doctor is unavailable' })
    const date = new Date(`${req.body.date}T00:00:00+05:30`), requested = new Date(`${req.body.date}T${req.body.slotStart}:00+05:30`), day = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(date)
    const minutes = Number(req.body.slotStart.slice(0,2))*60+Number(req.body.slotStart.slice(3)), from = doctor.availableFrom ? Number(doctor.availableFrom.slice(0,2))*60+Number(doctor.availableFrom.slice(3)) : -1, duration = row.durationMinutes || 30, to = doctor.availableTo ? Number(doctor.availableTo.slice(0,2))*60+Number(doctor.availableTo.slice(3)) : -1
    if (requested <= new Date() || doctor.leaveDates.includes(req.body.date) || !doctor.availableDays.includes(day) || minutes < from || minutes + duration > to || (minutes-from) % (doctor.appointmentDurationMinutes || 30) || doctor.blockedSlots.some((item) => item.date === req.body.date && item.slotStart === req.body.slotStart)) return res.status(400).json({ success: false, message: 'The doctor is not available at that time' })
    const reserved = await Appointment.find({ hospital: row.hospital, doctor: row.doctor, appointmentDate: date, slotReserved: true, _id: { $ne: row._id } }).select('slotStart durationMinutes').lean()
    if (reserved.some((item) => { const [h,m]=item.slotStart.split(':').map(Number); const start=h*60+m; return minutes < start+(item.durationMinutes||30) && minutes+duration > start })) return res.status(409).json({ success: false, message: 'That appointment time is already booked' })
    row.appointmentDate = date; row.slotStart = req.body.slotStart; row.tokenNumber = await nextCounter(`token-${row.hospital}-${row.doctor}-${req.body.date}`); await row.save()
    await recordAudit(req, { action: 'appointment.rescheduled', hospital: row.hospital, resource: 'Appointment', resourceId: row._id })
    void cancelPendingReminders(`appointment:${row._id}:reminder:`)
    void notifyEvent({ hospitalId: row.hospital, patientId: row.patient, eventType: 'appointment_rescheduled', referenceId: row.appointmentId, idempotencyKey: `appointment:${row._id}:rescheduled:${date.toISOString().slice(0,10)}:${row.slotStart}`, variables: { date: req.body.date, time: row.slotStart } })
    if (doctor.user) {
      void notifyStaff({ hospitalId: row.hospital, recipientUser: doctor.user, serviceType: 'appointment', referenceId: row.appointmentId, title: `Appointment rescheduled (${row.appointmentId})`, message: `Appointment moved to ${req.body.date} at ${row.slotStart}`, doctorName: doctor.fullName, serviceStatus: 'rescheduled', nextAction: 'Review updated schedule', targetNav: 'Appointments', targetTab: 'Appointments' })
    }
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'That appointment time is already booked' }); return next(error) }
})
router.patch('/:id/status', requirePermission('appointments:edit'), [body('status').isIn(['confirmed','cancelled','completed','no_show'])], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid appointment status' })
    const filter = { appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital) }
    if (req.user.role === 'doctor') { const doctor = await Doctor.findOne({ user: req.user._id }).select('_id'); filter.doctor = doctor?._id || null }
    const values = { bookingStatus: req.body.status, slotReserved: false }; if (req.body.status === 'cancelled') { values.cancelledAt = new Date(); values.cancelledBy = 'staff' }
    if (req.body.status === 'completed') {
      const current = await Appointment.findOne({ ...filter, bookingStatus: { $in: ['pending', 'confirmed'] } }).select('appointmentDate slotStart')
      if (!current) return res.status(404).json({ success: false, message: 'Appointment not found or status cannot be changed' })
      const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(current.appointmentDate)
      if (new Date(`${localDate}T${current.slotStart}:00+05:30`) > new Date()) return res.status(400).json({ success: false, message: 'A consultation can only be completed after its scheduled time' })
    }
    const currentStatuses = req.body.status === 'confirmed' ? ['pending'] : ['pending','confirmed']
    const row = await Appointment.findOneAndUpdate({ ...filter, bookingStatus: { $in: currentStatuses } }, { $set: values }, { new: true }).select(projection)
    if (!row) return res.status(404).json({ success: false, message: 'Appointment not found or status cannot be changed' })
    await recordAudit(req, { action: `appointment.${req.body.status}`, hospital: row.hospital, resource: 'Appointment', resourceId: row._id })
    if (req.body.status === 'cancelled') void cancelPendingReminders(`appointment:${row._id}:reminder:`)
    const event=req.body.status==='confirmed'?'appointment_confirmed':req.body.status==='cancelled'?'appointment_cancelled':req.body.status==='completed'?'appointment_completed':null
    if(event)void notifyEvent({hospitalId:row.hospital,patientId:row.patient,eventType:event,referenceId:row.appointmentId,idempotencyKey:`appointment:${row._id}:${event}`,variables:{date:row.appointmentDate.toISOString().slice(0,10),time:row.slotStart}})
    if (req.body.status === 'cancelled') {
      const doc = await Doctor.findById(row.doctor).select('user fullName').lean()
      if (doc?.user) void notifyStaff({ hospitalId: row.hospital, recipientUser: doc.user, serviceType: 'appointment', referenceId: row.appointmentId, title: `Appointment cancelled (${row.appointmentId})`, message: `Appointment on ${row.appointmentDate.toISOString().slice(0,10)} at ${row.slotStart} was cancelled`, doctorName: doc.fullName, serviceStatus: 'cancelled', nextAction: 'Schedule updated', targetNav: 'Appointments', targetTab: 'Appointments' })
    }
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { return next(error) }
})

router.patch('/:id/clinical', requirePermission('appointments:edit'), [
  body('symptoms').optional().isString().trim().isLength({ max: 2000 }),
  body('clinicalNotes').optional().isString().trim().isLength({ max: 4000 }),
  body('diagnosis').optional().isString().trim().isLength({ max: 1000 }),
  body('followUpInstructions').optional().isString().trim().isLength({ max: 2000 }),
  body('recommendedTests').optional().isArray({ max: 30 }),
  body('recommendedTests.*').optional().isString().trim().isLength({ min: 1, max: 120 }),
  body('admissionRecommended').optional().isBoolean().toBoolean(),
  body('admissionRecommendationReason').optional().isString().trim().isLength({ max: 1000 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check the clinical consultation fields' })
    const filter = { appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital) }
    if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
    const updates = {}
    for (const key of ['symptoms', 'clinicalNotes', 'diagnosis', 'followUpInstructions', 'recommendedTests', 'admissionRecommended', 'admissionRecommendationReason']) {
      if (req.body[key] !== undefined) updates[key] = req.body[key]
    }
    const row = await Appointment.findOneAndUpdate(filter, { $set: updates }, { new: true, runValidators: true })
      .select(projection)
      .populate('patient', 'patientId fullName mobile')
      .populate('doctor', 'doctorId fullName')
    if (!row) return res.status(404).json({ success: false, message: 'Appointment not found' })
    await recordAudit(req, { action: 'appointment.clinical.update', hospital: row.hospital, resource: 'Appointment', resourceId: row._id })
    if (Array.isArray(updates.recommendedTests) && updates.recommendedTests.length) {
      void notifyStaff({
        hospitalId: row.hospital,
        targetRoles: ['lab_staff'],
        requiredPermission: 'tests:view',
        serviceType: 'test_booking',
        referenceId: row.appointmentId,
        title: `Lab tests recommended (${row.appointmentId})`,
        message: `${row.doctor?.fullName || 'Doctor'} recommended: ${updates.recommendedTests.join(', ')}`,
        patientName: row.patient?.fullName || '',
        patientId: row.patient?.patientId || '',
        doctorName: row.doctor?.fullName || '',
        nextAction: 'Review recommended tests',
        targetNav: 'Laboratory',
      })
    }
    if (updates.admissionRecommended) {
      void notifyStaff({
        hospitalId: row.hospital,
        targetRoles: ['ward_manager'],
        requiredPermission: 'admissions:view',
        serviceType: 'admission',
        referenceId: row.appointmentId,
        title: `Admission recommended (${row.appointmentId})`,
        message: updates.admissionRecommendationReason || `${row.doctor?.fullName || 'Doctor'} recommended inpatient admission`,
        patientName: row.patient?.fullName || '',
        patientId: row.patient?.patientId || '',
        doctorName: row.doctor?.fullName || '',
        nextAction: 'Review admission recommendation',
        targetNav: 'Admissions',
      })
    }
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { return next(error) }
})

module.exports = router
