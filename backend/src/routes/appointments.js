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
const projection = 'appointmentId hospital patient doctor department appointmentDate slotStart appointmentType tokenNumber bookingStatus queueStatus paymentStatus checkedInAt calledAt consultationStartedAt completedAt vitals notes chiefComplaints visitType medicalCondition symptoms examinationFindings clinicalNotes diagnosis treatmentDetails previousMedicalHistory allergyStatus chronicConditions conditionalDetails clinicalStatus clinicalFinalizedAt clinicalAmendments followUpDate followUpInstructions recommendedTests structuredRecommendedTests admissionRecommended admissionRecommendationReason admissionRecommendationRef bookedAt cancelledAt'
const operationalProjection = 'appointmentId hospital patient doctor department appointmentDate slotStart appointmentType tokenNumber bookingStatus queueStatus paymentStatus clinicalStatus checkedInAt calledAt consultationStartedAt completedAt vitals visitType chiefComplaints medicalCondition followUpDate admissionRecommended admissionRecommendationRef bookedAt cancelledAt'
const isClinicalRole = (user) => ['doctor', 'hospital_admin', 'super_admin'].includes(user?.role)
function scoped(req) {
  const filter = hospitalFilter(req, req.query.hospital)
  if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId
  return filter
}
function populate(query) { return query.populate('patient', 'patientId fullName mobile gender age allergies').populate('doctor', 'doctorId fullName').populate('department', 'name').populate('hospital', 'name') }
router.post('/', requirePermission('appointments:create'), [body('patientId').isString().trim().matches(/^HMS-\d{4}-\d{6}$/i), body('doctorId').isString().trim().isLength({ min: 4, max: 40 }), body('date').matches(/^\d{4}-\d{2}-\d{2}$/), body('slotStart').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/), body('appointmentType').optional().isIn(['scheduled', 'walk_in']), body('autoCheckIn').optional().isBoolean()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Choose a patient, doctor, date, and time' })
    const appointmentType = req.body.appointmentType === 'walk_in' ? 'walk_in' : 'scheduled'
    const nowIstTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()).replace(/^24:/, '00:')
    const slotStart = req.body.slotStart || (appointmentType === 'walk_in' ? nowIstTime : '')
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(slotStart)) return res.status(400).json({ success: false, message: 'Choose a valid appointment time' })
    const hospital = hospitalFilter(req, req.body.hospital); const patient = await Patient.findOne({ patientId: req.body.patientId.toUpperCase(), ...hospital, isActive: true }).select('_id patientId fullName arrivalSource arrivalSourceDetails billingCategory')
    const doctor = await Doctor.findOne({ $or: [{ doctorId: req.body.doctorId.toUpperCase() }, ...(mongoose.isValidObjectId(req.body.doctorId) ? [{ _id: req.body.doctorId }] : [])], ...hospital, isActive: true }).populate({ path: 'department', match: { isActive: true } })
    if (req.user.role === 'doctor' && String(doctor?._id) !== String(req.user.doctorProfileId)) return res.status(403).json({ success: false, message: 'Doctors may only book appointments for their own schedule' })
    if (!patient || !doctor?.department) return res.status(404).json({ success: false, message: 'Patient or available doctor not found' })
    const autoCheckIn = appointmentType === 'walk_in' ? req.body.autoCheckIn !== false : Boolean(req.body.autoCheckIn)
    const date = new Date(`${req.body.date}T00:00:00+05:30`); const instant = new Date(`${req.body.date}T${slotStart}:00+05:30`); const duration = doctor.appointmentDurationMinutes || 30
    const day = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(date)
    const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const slot = Number(slotStart.slice(0,2))*60+Number(slotStart.slice(3)); const from = doctor.availableFrom ? Number(doctor.availableFrom.slice(0,2))*60+Number(doctor.availableFrom.slice(3)) : -1; const to = doctor.availableTo ? Number(doctor.availableTo.slice(0,2))*60+Number(doctor.availableTo.slice(3)) : -1
    if (appointmentType === 'scheduled') {
      if (instant <= new Date() || !doctor.availableDays.includes(day) || doctor.leaveDates.includes(req.body.date) || slot < from || slot + duration > to || (slot-from)%duration || doctor.blockedSlots.some((row) => row.date === req.body.date && row.slotStart === slotStart)) return res.status(400).json({ success: false, message: 'Doctor is unavailable at that time' })
    } else if (req.body.date < todayKey || doctor.leaveDates.includes(req.body.date)) {
      return res.status(400).json({ success: false, message: 'Doctor is unavailable on that date' })
    }
    const existingPatientBookings = await Appointment.find({ hospital: doctor.hospital, doctor: doctor._id, patient: patient._id, appointmentDate: date, bookingStatus: { $in: ['pending', 'confirmed'] } }).select('slotStart durationMinutes appointmentType queueStatus').lean()
    if (appointmentType === 'walk_in') {
      if (existingPatientBookings.some((b) => b.appointmentType === 'walk_in' && [null, 'waiting', 'called', 'in_consultation'].includes(b.queueStatus || null))) {
        return res.status(409).json({ success: false, message: 'Patient already has an active walk-in appointment in this doctor’s queue today' })
      }
    } else if (existingPatientBookings.some((b) => { const [h,m]=String(b.slotStart||'00:00').split(':').map(Number); const start=h*60+m; return slot < start+(b.durationMinutes||30) && slot+duration > start })) {
      return res.status(409).json({ success: false, message: 'Patient already has an active appointment with this doctor at that time' })
    }
    const occupied = await Appointment.find({ hospital: doctor.hospital, doctor: doctor._id, appointmentDate: date, slotReserved: true }).select('slotStart durationMinutes').lean()
    const slotTaken = occupied.some((row) => { const [h,m]=row.slotStart.split(':').map(Number); const start=h*60+m; return slot < start+(row.durationMinutes||30) && slot+duration > start })
    if (appointmentType === 'scheduled' && slotTaken) return res.status(409).json({ success: false, message: 'That appointment time is already booked' })
    const tokenNumber = await nextCounter(`token-${doctor.hospital}-${doctor._id}-${req.body.date}`)
    const appointment = await Appointment.create({
      appointmentId: await nextIdentifier('APT'),
      hospital: doctor.hospital,
      patient: patient._id,
      doctor: doctor._id,
      department: doctor.department._id,
      appointmentDate: date,
      slotStart,
      durationMinutes: duration,
      consultationFee: doctor.consultationFees,
      tokenNumber,
      appointmentType,
      bookingStatus: 'confirmed',
      slotReserved: !slotTaken,
      checkedInAt: autoCheckIn ? new Date() : null,
      queueStatus: autoCheckIn ? 'waiting' : null,
      visitType: ['general_illness', 'accident', 'emergency', 'surgery', 'routine_checkup', 'follow_up', 'maternity', 'other'].includes(req.body.visitType) ? req.body.visitType : '',
      arrivalSource: ['self_walk_in', 'doctor_referral', 'hospital_referral', 'ambulance', 'other'].includes(req.body.arrivalSource) ? req.body.arrivalSource : (patient.arrivalSource || 'self_walk_in'),
      arrivalSourceDetails: String(req.body.arrivalSourceDetails || patient.arrivalSourceDetails || '').trim().slice(0, 300),
      billingCategory: ['self_pay', 'health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored', 'other'].includes(req.body.billingCategory) ? req.body.billingCategory : (patient.billingCategory || 'self_pay'),
      chiefComplaints: String(req.body.chiefComplaints || '').trim().slice(0, 1000),
      medicalCondition: String(req.body.medicalCondition || '').trim().slice(0, 1000),
      previousMedicalHistory: String(req.body.previousMedicalHistory || '').trim().slice(0, 4000),
      allergyStatus: ['unknown', 'none_known', 'confirmed'].includes(req.body.allergyStatus) ? req.body.allergyStatus : 'unknown',
      chronicConditions: Array.isArray(req.body.chronicConditions) ? req.body.chronicConditions.map(c => String(c).trim()).filter(Boolean).slice(0, 40) : [],
      conditionalDetails: (req.body.conditionalDetails && typeof req.body.conditionalDetails === 'object' && !Array.isArray(req.body.conditionalDetails)) ? req.body.conditionalDetails : {},
    })
    await appointment.populate([{ path: 'patient', select: 'patientId fullName mobile gender age allergies' }, { path: 'doctor', select: 'doctorId fullName' }, { path: 'department', select: 'name' }])
    await recordAudit(req, { action: appointmentType === 'walk_in' ? 'appointment.walk_in_book' : 'appointment.manual_book', hospital: doctor.hospital, resource: 'Appointment', resourceId: appointment._id })
    if (doctor.user) {
      void notifyStaff({ hospitalId: doctor.hospital, recipientUser: doctor.user, serviceType: 'appointment', referenceId: appointment.appointmentId, title: `${appointmentType === 'walk_in' ? 'Walk-in' : 'New'} appointment (${appointment.appointmentId})`, message: `${patient.fullName} (${patient.patientId}) · Token #${tokenNumber} at ${slotStart}`, patientName: patient.fullName, patientId: patient.patientId, doctorName: doctor.fullName, serviceStatus: autoCheckIn ? 'waiting' : 'confirmed', nextAction: autoCheckIn ? 'Start consultation' : 'Review schedule', targetNav: 'Appointments', targetTab: 'Appointments' })
    }
    return res.status(201).json({ success: true, data: { appointment } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'That appointment time is already booked' }); return next(error) }
})
router.get('/', requirePermission('appointments:view'), [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid appointment filters' })
    if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) return res.status(400).json({ success: false, message: 'Invalid hospital id' })
    const filter = scoped(req); const page = Math.max(Number(req.query.page) || 1, 1); const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100)
    if (req.query.status && ['pending','confirmed','cancelled','completed','no_show'].includes(req.query.status)) filter.bookingStatus = req.query.status
    if (req.query.queueStatus && ['waiting','called','in_consultation','completed','cancelled','no_show'].includes(req.query.queueStatus)) filter.queueStatus = req.query.queueStatus
    if (req.query.department && mongoose.isValidObjectId(req.query.department)) filter.department = req.query.department
    if (req.query.doctor) { const d = await Doctor.findOne({ $or: [{ doctorId: req.query.doctor.toUpperCase() }, ...(mongoose.isValidObjectId(req.query.doctor) ? [{ _id: req.query.doctor }] : [])], ...hospitalFilter(req, req.query.hospital) }).select('_id'); if (!d || (req.user.role === 'doctor' && String(d._id) !== String(req.user.doctorProfileId))) return res.json({ success: true, data: { appointments: [], pagination: { page, limit, total: 0, pages: 0 } } }); filter.doctor = d._id }
    if (req.query.date) { if (!/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) return res.status(400).json({ success: false, message: 'Invalid appointment date' }); const start = new Date(`${req.query.date}T00:00:00+05:30`); filter.appointmentDate = { $gte: start, $lt: new Date(start.getTime() + 86400000) } }
    if (req.query.search) { const term = String(req.query.search).trim().slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const patients = await Patient.find({ ...hospitalFilter(req, req.query.hospital), $or: [{ patientId: new RegExp(`^${term}$`, 'i') }, { fullName: new RegExp(term, 'i') }, { mobile: new RegExp(term, 'i') }] }).select('_id').limit(500).lean(); filter.patient = { $in: patients.map((p) => p._id) } }
    const useQueueSort = req.query.sort === 'queue' || (req.user.role === 'doctor' && req.query.sort !== 'recent')
    const sortOrder = useQueueSort
      ? { appointmentDate: -1, tokenNumber: 1, slotStart: 1 }
      : { createdAt: -1, appointmentDate: -1, tokenNumber: -1 }
    const selectFields = isClinicalRole(req.user) ? projection : operationalProjection
    const [appointments, total] = await Promise.all([populate(Appointment.find(filter).select(selectFields).sort(sortOrder).skip((page - 1) * limit).limit(limit)), Appointment.countDocuments(filter)])
    return res.json({ success: true, data: { appointments, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})
router.get('/patient/:patientId/history', requirePermission('appointments:view'), async (req, res, next) => {
  try {
    if (!['doctor', 'hospital_admin', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Authorized clinical role is required to view medical history' })
    }
    const filter = hospitalFilter(req, req.query.hospital)
    const patient = await Patient.findOne({ patientId: String(req.params.patientId).toUpperCase(), ...filter, isActive: true }).select('_id patientId fullName dateOfBirth age gender bloodGroup allergies').lean()
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found' })
    const { Prescription } = require('../models/Operations')
    const TestBooking = require('../models/TestBooking')
    const [visits, prescriptions, labReports] = await Promise.all([
      Appointment.find({ hospital: filter.hospital || patient.hospital, patient: patient._id })
        .select('appointmentId appointmentDate slotStart bookingStatus clinicalStatus vitals chiefComplaints symptoms examinationFindings diagnosis clinicalNotes followUpDate followUpInstructions recommendedTests admissionRecommended doctor')
        .populate('doctor', 'fullName specialization')
        .sort({ appointmentDate: -1 })
        .limit(20)
        .lean(),
      Prescription.find({ hospital: filter.hospital || patient.hospital, patient: patient._id, status: { $ne: 'cancelled' } })
        .select('consultationReference status finalizedAt revisionNumber items createdAt doctor')
        .populate('doctor', 'fullName')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      TestBooking.find({ hospital: filter.hospital || patient.hospital, patient: patient._id, bookingStatus: 'completed' })
        .select('bookingId preferredDate bookingStatus items results reportRevisions createdAt')
        .sort({ createdAt: -1 })
        .limit(15)
        .lean(),
    ])
    const verifiedLabReports = labReports.map(b => ({
      bookingId: b.bookingId,
      preferredDate: b.preferredDate,
      items: (b.items || []).map(i => i.name),
      results: (b.results || []).filter(r => r.verificationStatus === 'verified').map(r => ({ testName: r.testName, value: r.value, unit: r.unit, referenceRange: r.referenceRange })),
      hasVerifiedReport: (b.reportRevisions || []).some(r => r.status === 'verified'),
    }))
    return res.json({ success: true, data: { patient, visits, prescriptions, labReports: verifiedLabReports } })
  } catch (error) { return next(error) }
})
router.get('/slots', requirePermission('appointments:view'), [query('doctorId').isString().trim().isLength({ min: 4, max: 40 }), query('date').matches(/^\d{4}-\d{2}-\d{2}$/)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Select a valid doctor and date' })
    const hospital = hospitalFilter(req, req.query.hospital)
    const doctor = await Doctor.findOne({ $or: [{ doctorId: String(req.query.doctorId).toUpperCase() }, ...(mongoose.isValidObjectId(req.query.doctorId) ? [{ _id: req.query.doctorId }] : [])], ...hospital, isActive: true }).populate({ path: 'department', match: { isActive: true }, select: 'name' }).lean()
    if (!doctor || !doctor.department) return res.status(404).json({ success: false, message: 'Available doctor not found' })
    const dateStr = String(req.query.date)
    const date = new Date(`${dateStr}T00:00:00+05:30`)
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(date)
    const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const workingDay = Array.isArray(doctor.availableDays) && doctor.availableDays.includes(weekday)
    const onLeave = Array.isArray(doctor.leaveDates) && doctor.leaveDates.includes(dateStr)
    const availableForWalkIn = dateStr >= todayKey && !onLeave
    const duration = Number(doctor.appointmentDurationMinutes || 30)
    const from = doctor.availableFrom ? Number(doctor.availableFrom.slice(0, 2)) * 60 + Number(doctor.availableFrom.slice(3)) : -1
    const to = doctor.availableTo ? Number(doctor.availableTo.slice(0, 2)) * 60 + Number(doctor.availableTo.slice(3)) : -1
    const occupied = await Appointment.find({ hospital: doctor.hospital, doctor: doctor._id, appointmentDate: date, slotReserved: true }).select('slotStart durationMinutes').lean()
    const now = new Date()
    const slots = []
    if (workingDay && !onLeave && from >= 0 && to > from && duration > 0) {
      for (let m = from; m + duration <= to; m += duration) {
        const slotStart = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
        const instant = new Date(`${dateStr}T${slotStart}:00+05:30`)
        const isPast = instant <= now
        const isBlocked = (doctor.blockedSlots || []).some((b) => b.date === dateStr && b.slotStart === slotStart)
        const isBooked = occupied.some((row) => {
          const [rh, rm] = String(row.slotStart || '00:00').split(':').map(Number)
          const rStart = rh * 60 + rm
          return m < rStart + (row.durationMinutes || 30) && m + duration > rStart
        })
        const reason = isPast ? 'past' : isBlocked ? 'blocked' : isBooked ? 'booked' : ''
        slots.push({ slotStart, available: !reason, reason })
      }
    }
    return res.json({
      success: true,
      data: {
        doctor: {
          doctorId: doctor.doctorId,
          fullName: doctor.fullName,
          department: doctor.department,
          consultationFees: doctor.consultationFees,
          appointmentDurationMinutes: duration,
          availableDays: doctor.availableDays || [],
          availableFrom: doctor.availableFrom || '',
          availableTo: doctor.availableTo || '',
        },
        date: dateStr,
        weekday,
        workingDay,
        onLeave,
        availableForWalkIn,
        slots,
      },
    })
  } catch (error) { return next(error) }
})
router.get('/:id', requirePermission('appointments:view'), async (req, res, next) => {
  try {
    const selectFields = isClinicalRole(req.user) ? projection : operationalProjection
    const row = await populate(Appointment.findOne({ appointmentId: String(req.params.id).toUpperCase(), ...scoped(req) }).select(selectFields))
    if (!row) return res.status(404).json({ success: false, message: 'Appointment not found' })
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { return next(error) }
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
    const values = { bookingStatus: req.body.status, slotReserved: false }; if (req.body.status === 'cancelled') { values.cancelledAt = new Date(); values.cancelledBy = 'staff'; values.queueStatus = 'cancelled' } else if (req.body.status === 'no_show') { values.queueStatus = 'no_show' } else if (req.body.status === 'completed') { values.queueStatus = 'completed'; values.completedAt = new Date() }
    if (req.body.status === 'completed') {
      const current = await Appointment.findOne({ ...filter, bookingStatus: { $in: ['pending', 'confirmed'] } }).select('appointmentDate slotStart')
      if (!current) return res.status(404).json({ success: false, message: 'Appointment not found or status cannot be changed' })
      const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(current.appointmentDate)
      if (new Date(`${localDate}T${current.slotStart}:00+05:30`) > new Date()) return res.status(400).json({ success: false, message: 'A consultation can only be completed after its scheduled time' })
    }
    const currentStatuses = req.body.status === 'confirmed' ? ['pending'] : ['pending','confirmed']
    const row = await Appointment.findOneAndUpdate({ ...filter, bookingStatus: { $in: currentStatuses } }, { $set: values }, { returnDocument: 'after' }).select(projection)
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

router.patch('/:id/check-in', requirePermission('appointments:edit'), async (req, res, next) => {
  try {
    const filter = { appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital), bookingStatus: { $in: ['pending', 'confirmed'] } }
    if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
    const existing = await Appointment.findOne(filter).select('checkedInAt queueStatus')
    if (!existing) return res.status(404).json({ success: false, message: 'Active appointment not found for check-in' })
    if (existing.checkedInAt) return res.status(409).json({ success: false, message: 'Patient is already checked in for this appointment' })
    const row = await Appointment.findOneAndUpdate(
      { ...filter, checkedInAt: null },
      { $set: { checkedInAt: new Date(), bookingStatus: 'confirmed', queueStatus: 'waiting' } },
      { returnDocument: 'after' },
    ).select(isClinicalRole(req.user) ? projection : operationalProjection).populate('patient', 'patientId fullName').populate('doctor', 'user fullName')
    if (!row) return res.status(409).json({ success: false, message: 'Patient is already checked in for this appointment' })
    await recordAudit(req, { action: 'appointment.checked_in', hospital: row.hospital, resource: 'Appointment', resourceId: row._id })
    if (row.doctor?.user) {
      void notifyStaff({ hospitalId: row.hospital, recipientUser: row.doctor.user, serviceType: 'appointment', referenceId: row.appointmentId, title: `Patient checked in (${row.appointmentId})`, message: `${row.patient?.fullName || 'Patient'} checked in · Token #${row.tokenNumber}`, patientName: row.patient?.fullName || '', patientId: row.patient?.patientId || '', doctorName: row.doctor.fullName, serviceStatus: 'waiting', nextAction: 'Start consultation', targetNav: 'Appointments', targetTab: 'Appointments' })
    }
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { return next(error) }
})

router.patch('/:id/queue-status', requirePermission('appointments:edit'), [body('queueStatus').isIn(['waiting', 'called', 'in_consultation', 'completed', 'no_show'])], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid queue status' })
    const nextQueue = req.body.queueStatus
    if (['in_consultation', 'completed'].includes(nextQueue) && !isClinicalRole(req.user)) {
      return res.status(403).json({ success: false, message: 'Only an authorized clinician may update consultation state' })
    }
    const filter = { appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital) }
    if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
    const existing = await Appointment.findOne(filter).select('bookingStatus queueStatus checkedInAt')
    if (!existing) return res.status(404).json({ success: false, message: 'Appointment not found' })
    if (['cancelled', 'completed', 'no_show'].includes(existing.bookingStatus)) {
      return res.status(409).json({ success: false, message: 'Queue status cannot be updated for a closed appointment' })
    }
    const updates = { queueStatus: nextQueue }
    if (!existing.checkedInAt && ['waiting', 'called', 'in_consultation'].includes(nextQueue)) updates.checkedInAt = new Date()
    if (nextQueue === 'called') updates.calledAt = new Date()
    if (nextQueue === 'in_consultation') updates.consultationStartedAt = new Date()
    if (nextQueue === 'completed') { updates.completedAt = new Date(); updates.bookingStatus = 'completed'; updates.slotReserved = false }
    if (nextQueue === 'no_show') { updates.bookingStatus = 'no_show'; updates.slotReserved = false }
    const row = await populate(Appointment.findOneAndUpdate(filter, { $set: updates }, { returnDocument: 'after' }).select(isClinicalRole(req.user) ? projection : operationalProjection))
    await recordAudit(req, { action: `appointment.queue.${nextQueue}`, hospital: row.hospital, resource: 'Appointment', resourceId: row._id })
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { return next(error) }
})

router.patch('/:id/vitals', requirePermission('appointments:edit'), [
  body('vitals').isObject(),
  body('vitals.bloodPressure').optional().isString().trim().isLength({ max: 30 }),
  body('vitals.pulseRate').optional({ values: 'falsy' }).isFloat({ min: 20, max: 250 }),
  body('vitals.temperatureC').optional({ values: 'falsy' }).isFloat({ min: 30, max: 45 }),
  body('vitals.spo2').optional({ values: 'falsy' }).isFloat({ min: 40, max: 100 }),
  body('vitals.weightKg').optional({ values: 'falsy' }).isFloat({ min: 0.5, max: 500 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check the vitals values' })
    const filter = { appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital) }
    if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
    const existing = await Appointment.findOne(filter).select('clinicalStatus')
    if (!existing) return res.status(404).json({ success: false, message: 'Appointment not found' })
    if (existing.clinicalStatus === 'finalized') return res.status(409).json({ success: false, message: 'Cannot modify vitals after consultation is finalized' })
    const v = req.body.vitals || {}
    const vitals = {
      bloodPressure: String(v.bloodPressure || '').trim().slice(0, 30),
      pulseRate: v.pulseRate !== '' && v.pulseRate != null ? Number(v.pulseRate) : null,
      temperatureC: v.temperatureC !== '' && v.temperatureC != null ? Number(v.temperatureC) : null,
      spo2: v.spo2 !== '' && v.spo2 != null ? Number(v.spo2) : null,
      weightKg: v.weightKg !== '' && v.weightKg != null ? Number(v.weightKg) : null,
    }
    const row = await populate(Appointment.findOneAndUpdate(filter, { $set: { vitals } }, { returnDocument: 'after', runValidators: true }).select(isClinicalRole(req.user) ? projection : operationalProjection))
    if (!row) return res.status(404).json({ success: false, message: 'Appointment not found' })
    await recordAudit(req, { action: 'appointment.vitals.update', hospital: row.hospital, resource: 'Appointment', resourceId: row._id })
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { return next(error) }
})

router.patch('/:id/clinical', requirePermission('appointments:edit'), [
  body('action').optional().isIn(['draft', 'finalize', 'amend']),
  body('amendmentReason').optional().isString().trim().isLength({ max: 500 }),
  body('chiefComplaints').optional().isString().trim().isLength({ max: 1000 }),
  body('visitType').optional().isIn(['', 'general_illness', 'accident', 'emergency', 'surgery', 'routine_checkup', 'follow_up', 'maternity', 'other']),
  body('medicalCondition').optional().isString().trim().isLength({ max: 1000 }),
  body('symptoms').optional().isString().trim().isLength({ max: 2000 }),
  body('examinationFindings').optional().isString().trim().isLength({ max: 2000 }),
  body('clinicalNotes').optional().isString().trim().isLength({ max: 4000 }),
  body('diagnosis').optional().isString().trim().isLength({ max: 1000 }),
  body('treatmentDetails').optional().isString().trim().isLength({ max: 2000 }),
  body('previousMedicalHistory').optional().isString().trim().isLength({ max: 4000 }),
  body('allergyStatus').optional().isIn(['unknown', 'none_known', 'confirmed']),
  body('chronicConditions').optional().isArray({ max: 40 }),
  body('conditionalDetails').optional().isObject(),
  body('followUpDate').optional({ values: 'falsy' }).isISO8601(),
  body('followUpInstructions').optional().isString().trim().isLength({ max: 2000 }),
  body('vitals').optional().isObject(),
  body('vitals.bloodPressure').optional().isString().trim().isLength({ max: 30 }),
  body('vitals.pulseRate').optional({ values: 'falsy' }).isFloat({ min: 20, max: 250 }),
  body('vitals.temperatureC').optional({ values: 'falsy' }).isFloat({ min: 30, max: 45 }),
  body('vitals.spo2').optional({ values: 'falsy' }).isFloat({ min: 40, max: 100 }),
  body('vitals.weightKg').optional({ values: 'falsy' }).isFloat({ min: 0.5, max: 500 }),
  body('recommendedTests').optional().isArray({ max: 30 }),
  body('recommendedTests.*').optional().isString().trim().isLength({ min: 1, max: 120 }),
  body('admissionRecommended').optional().isBoolean().toBoolean(),
  body('admissionRecommendationReason').optional().isString().trim().isLength({ max: 1000 }),
], async (req, res, next) => {
  try {
    if (!['doctor', 'hospital_admin', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Authorized clinical role is required' })
    }
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check the clinical consultation fields' })
    const filter = { appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital) }
    if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
    const existing = await Appointment.findOne(filter)
    if (!existing) return res.status(404).json({ success: false, message: 'Appointment not found' })
    if (existing.bookingStatus === 'cancelled') return res.status(409).json({ success: false, message: 'Cannot record clinical notes for a cancelled appointment' })

    const action = req.body.action || 'draft'
    if (existing.clinicalStatus === 'finalized' && action !== 'amend') {
      return res.status(409).json({ success: false, message: 'Finalized consultation cannot be overwritten. Submit an authorized amendment with a reason.' })
    }
    if (action === 'amend') {
      if (existing.clinicalStatus !== 'finalized') return res.status(400).json({ success: false, message: 'Only finalized consultations require an amendment' })
      if (!String(req.body.amendmentReason || '').trim() || String(req.body.amendmentReason).trim().length < 3) {
        return res.status(400).json({ success: false, message: 'An amendment reason is required' })
      }
    }
    const nextDiagnosis = req.body.diagnosis !== undefined ? req.body.diagnosis : existing.diagnosis
    const nextNotes = req.body.clinicalNotes !== undefined ? req.body.clinicalNotes : existing.clinicalNotes
    if (action === 'finalize' && !String(nextDiagnosis || '').trim() && !String(nextNotes || '').trim()) {
      return res.status(400).json({ success: false, message: 'Enter a diagnosis or clinical notes before finalizing the consultation' })
    }

    const updates = {}
    for (const key of ['chiefComplaints', 'visitType', 'medicalCondition', 'symptoms', 'examinationFindings', 'clinicalNotes', 'diagnosis', 'treatmentDetails', 'previousMedicalHistory', 'allergyStatus', 'chronicConditions', 'conditionalDetails', 'followUpInstructions', 'recommendedTests', 'admissionRecommended', 'admissionRecommendationReason']) {
      if (req.body[key] !== undefined) updates[key] = req.body[key]
    }
    if (req.body.followUpDate !== undefined) {
      updates.followUpDate = req.body.followUpDate ? new Date(req.body.followUpDate) : null
    }
    if (req.body.vitals && typeof req.body.vitals === 'object') {
      updates.vitals = {
        bloodPressure: String(req.body.vitals.bloodPressure || '').trim().slice(0, 30),
        pulseRate: req.body.vitals.pulseRate !== '' && req.body.vitals.pulseRate != null ? Number(req.body.vitals.pulseRate) : null,
        temperatureC: req.body.vitals.temperatureC !== '' && req.body.vitals.temperatureC != null ? Number(req.body.vitals.temperatureC) : null,
        spo2: req.body.vitals.spo2 !== '' && req.body.vitals.spo2 != null ? Number(req.body.vitals.spo2) : null,
        weightKg: req.body.vitals.weightKg !== '' && req.body.vitals.weightKg != null ? Number(req.body.vitals.weightKg) : null,
      }
    }

    if (action === 'finalize') {
      updates.clinicalStatus = 'finalized'
      updates.clinicalFinalizedAt = new Date()
      updates.clinicalFinalizedBy = req.user._id
      updates.bookingStatus = 'completed'
      updates.queueStatus = 'completed'
      updates.completedAt = new Date()
      updates.slotReserved = false
      if (!existing.consultationStartedAt) updates.consultationStartedAt = new Date()
    } else if (action === 'draft') {
      updates.clinicalStatus = 'draft'
      if (!existing.queueStatus || ['waiting', 'called'].includes(existing.queueStatus)) {
        updates.queueStatus = 'in_consultation'
        updates.consultationStartedAt = existing.consultationStartedAt || new Date()
      }
    }

    const mongoUpdate = { $set: updates }
    if (action === 'amend') {
      mongoUpdate.$push = {
        clinicalAmendments: {
          version: (existing.clinicalAmendments?.length || 0) + 1,
          amendedAt: new Date(),
          amendedBy: req.user._id,
          reason: String(req.body.amendmentReason).trim(),
          previousDiagnosis: existing.diagnosis || '',
          previousClinicalNotes: existing.clinicalNotes || '',
        },
      }
    }

    const row = await populate(Appointment.findOneAndUpdate({ _id: existing._id }, mongoUpdate, { returnDocument: 'after', runValidators: true }).select(projection))
    if (action === 'finalize' || action === 'amend') {
      await Patient.updateOne(
        { _id: row.patient._id || row.patient },
        {
          ...(row.allergyStatus ? { $set: { allergyStatus: row.allergyStatus } } : {}),
          $push: {
            clinicalHistory: {
              encounterType: 'appointment',
              encounterRef: row.appointmentId,
              visitType: row.visitType || '',
              chiefComplaint: row.chiefComplaints || '',
              medicalCondition: row.medicalCondition || '',
              diagnosis: row.diagnosis || '',
              treatmentDetails: row.treatmentDetails || '',
              clinicalNotes: row.clinicalNotes || '',
              conditionalDetails: row.conditionalDetails || {},
              recordedBy: req.user._id,
              recordedByRole: req.user.role,
              recordedAt: new Date(),
            },
          },
        }
      )
    }
    await recordAudit(req, { action: action === 'amend' ? 'appointment.clinical.amended' : action === 'finalize' ? 'appointment.clinical.finalized' : 'appointment.clinical.draft', hospital: row.hospital, resource: 'Appointment', resourceId: row._id })
    if (action === 'finalize') {
      void notifyEvent({ hospitalId: row.hospital, patientId: row.patient._id, eventType: 'appointment_completed', referenceId: row.appointmentId, idempotencyKey: `appointment:${row._id}:completed`, variables: { date: row.appointmentDate.toISOString().slice(0, 10), time: row.slotStart } })
    }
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
        targetNav: 'Admission & Discharge',
      })
    }
    return res.json({ success: true, data: { appointment: row } })
  } catch (error) { return next(error) }
})

router.post('/:id/order-tests', requirePermission('appointments:edit'), [
  body('testCodes').isArray({ min: 1, max: 20 }),
  body('testCodes.*').isString().trim().isLength({ min: 2, max: 40 }),
], async (req, res, next) => {
  try {
    if (req.user.role !== 'doctor' || !req.user.doctorProfileId) {
      return res.status(403).json({ success: false, message: 'Only an authorized doctor can order laboratory tests' })
    }
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Select at least one laboratory test' })
    const appt = await Appointment.findOne({ appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital), doctor: req.user.doctorProfileId }).populate('patient', '_id patientId fullName').populate('doctor', 'fullName')
    if (!appt) return res.status(404).json({ success: false, message: 'Assigned appointment not found' })
    if (appt.bookingStatus === 'cancelled') return res.status(409).json({ success: false, message: 'Cannot order tests for a cancelled appointment' })

    const MedicalTest = require('../models/MedicalTest')
    const TestBooking = require('../models/TestBooking')
    const codes = [...new Set(req.body.testCodes.map(c => c.toUpperCase()))]
    const alreadyOrdered = new Set((appt.structuredRecommendedTests || []).filter(t => t.ordered).map(t => t.code))
    const newCodes = codes.filter(c => !alreadyOrdered.has(c))
    if (!newCodes.length) return res.status(409).json({ success: false, message: 'Selected laboratory tests are already ordered for this consultation' })

    const tests = await MedicalTest.find({ hospital: appt.hospital, isActive: true, code: { $in: newCodes } }).lean()
    if (tests.length !== newCodes.length) return res.status(400).json({ success: false, message: 'One or more selected tests are unavailable' })

    const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const preferredDate = new Date(`${todayKey}T00:00:00+05:30`)
    const labs = [...new Set(tests.map(t => t.laboratorySection).filter(Boolean))]
    const booking = await TestBooking.create({
      bookingId: await nextIdentifier('LAB'),
      hospital: appt.hospital,
      patient: appt.patient._id,
      orderSource: 'doctor',
      referringDoctor: req.user.doctorProfileId,
      sourceAppointment: appt._id,
      items: tests.map(t => ({ test: t._id, name: t.name, category: t.category, price: t.price, requiresSample: t.category !== 'Imaging Tests' })),
      totalAmount: tests.reduce((s, t) => s + t.price, 0),
      paymentStatus: 'pending',
      bookingStatus: 'pending',
      preferredDate,
      slotStart: appt.slotStart || '09:00',
      slotReserved: false,
      assignedLab: labs.length === 1 ? labs[0] : '',
    })

    const addedStructured = tests.map(t => ({ test: t._id, code: t.code, name: t.name, category: t.category, price: t.price, ordered: true, testBookingId: booking.bookingId }))
    appt.structuredRecommendedTests = [...(appt.structuredRecommendedTests || []), ...addedStructured]
    appt.recommendedTests = [...new Set([...(appt.recommendedTests || []), ...tests.map(t => t.name)])]
    await appt.save()

    await recordAudit(req, { action: 'appointment.tests.ordered', hospital: appt.hospital, resource: 'TestBooking', resourceId: booking._id })
    void notifyStaff({
      hospitalId: appt.hospital,
      targetRoles: ['lab_staff'],
      requiredPermission: 'tests:view',
      serviceType: 'test_booking',
      referenceId: booking.bookingId,
      title: `Doctor ordered tests (${booking.bookingId})`,
      message: `${appt.doctor?.fullName || 'Doctor'} ordered ${tests.map(t => t.name).join(', ')} for ${appt.patient.fullName}`,
      patientName: appt.patient.fullName,
      patientId: appt.patient.patientId,
      doctorName: appt.doctor?.fullName || '',
      nextAction: 'Process laboratory order',
      targetNav: 'Laboratory',
    })
    return res.status(201).json({ success: true, data: { booking, appointment: appt } })
  } catch (error) { return next(error) }
})

router.post('/:id/recommend-admission', requirePermission('appointments:edit'), [
  body('preferredCategory').optional().matches(/^[a-z][a-z0-9_]{1,39}$/),
  body('reason').isString().trim().isLength({ min: 5, max: 1000 }),
  body('diagnosis').optional().isString().trim().isLength({ max: 1000 }),
], async (req, res, next) => {
  try {
    if (req.user.role !== 'doctor' || !req.user.doctorProfileId) {
      return res.status(403).json({ success: false, message: 'Only an authorized doctor can submit an admission recommendation' })
    }
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Provide a clear admission reason (at least 5 characters)' })
    const appt = await Appointment.findOne({ appointmentId: String(req.params.id).toUpperCase(), ...hospitalFilter(req, req.body.hospital), doctor: req.user.doctorProfileId }).populate('patient', '_id patientId fullName').populate('doctor', 'fullName')
    if (!appt) return res.status(404).json({ success: false, message: 'Assigned appointment not found' })
    if (appt.admissionRecommendationRef) return res.status(409).json({ success: false, message: `Admission request ${appt.admissionRecommendationRef} is already created for this consultation` })

    const Admission = require('../models/Admission')
    const admission = await Admission.create({
      admissionId: await nextIdentifier('ADM'),
      hospital: appt.hospital,
      patient: appt.patient._id,
      assignedDoctor: req.user.doctorProfileId,
      preferredCategory: req.body.preferredCategory || 'general_ward',
      diagnosis: req.body.diagnosis || appt.diagnosis || '',
      reason: req.body.reason,
      status: 'requested',
      requestedBy: 'staff',
    })
    appt.admissionRecommended = true
    appt.admissionRecommendationReason = req.body.reason
    appt.admissionRecommendationRef = admission.admissionId
    await appt.save()

    await recordAudit(req, { action: 'appointment.admission.recommended', hospital: appt.hospital, resource: 'Admission', resourceId: admission._id })
    void notifyStaff({
      hospitalId: appt.hospital,
      targetRoles: ['ward_manager', 'hospital_admin'],
      requiredPermission: 'admissions:view',
      serviceType: 'admission',
      referenceId: admission.admissionId,
      title: `Admission request (${admission.admissionId})`,
      message: `${appt.doctor?.fullName || 'Doctor'} recommended admission for ${appt.patient.fullName}: ${req.body.reason}`,
      patientName: appt.patient.fullName,
      patientId: appt.patient.patientId,
      doctorName: appt.doctor?.fullName || '',
      nextAction: 'Allocate bed and process admission',
      targetNav: 'Admission & Discharge',
      targetTab: 'Admissions',
    })
    return res.status(201).json({ success: true, data: { admission, appointment: appt } })
  } catch (error) { return next(error) }
})

module.exports = router
