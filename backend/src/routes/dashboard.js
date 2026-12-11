const { Router } = require('express')
const User = require('../models/User')
const Hospital = require('../models/Hospital')
const AuditLog = require('../models/AuditLog')
const Patient = require('../models/Patient')
const Doctor = require('../models/Doctor')
const Appointment = require('../models/Appointment')
const Admission = require('../models/Admission')
const Bed = require('../models/Bed')
const TestBooking = require('../models/TestBooking')
const Payment = require('../models/Payment')
const { Medicine, StockBatch, Prescription } = require('../models/Operations')
const { ROLE_PERMISSIONS } = require('../config/constants')
const { protect, requirePermission } = require('../middleware/auth')
const router = Router()

function localDateKey(date, timezone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}
function zonedMidnight(key, timezone) {
  const [year, month, day] = key.split('-').map(Number)
  const target = Date.UTC(year, month - 1, day)
  let instant = target
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant)).map(part => [part.type, part.value]))
    instant += target - Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second))
  }
  return new Date(instant)
}
function hasPermission(user, permission) {
  const permissions = user.effectivePermissions || (user.customPermissions?.length ? user.customPermissions : ROLE_PERMISSIONS[user.role] || [])
  return permissions.includes('*') || permissions.includes(permission)
}
function shiftDay(key, amount) {
  const date = new Date(`${key}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + amount)
  return date.toISOString().slice(0, 10)
}

router.get('/stats', protect, requirePermission('dashboard:view'), async (req, res, next) => {
  try {
    const isSuperAdmin = req.user.role === 'super_admin'
    if (!isSuperAdmin && !req.user.hospital?._id) return res.status(403).json({ success: false, message: 'An active hospital workspace is required' })
    const hospitalId = isSuperAdmin ? null : req.user.hospital._id
    const tenant = hospitalId ? { hospital: hospitalId } : {}
    const hospital = hospitalId ? await Hospital.findOne({ _id: hospitalId, isActive: true }).select('settings.timezone') : null
    if (hospitalId && !hospital) return res.status(403).json({ success: false, message: 'Hospital account is inactive' })
    const timezone = hospital?.settings?.timezone || 'Asia/Kolkata'
    const todayKey = localDateKey(new Date(), timezone)
    const todayStart = zonedMidnight(todayKey, timezone), tomorrowStart = zonedMidnight(shiftDay(todayKey, 1), timezone)
    const weekStart = zonedMidnight(shiftDay(todayKey, -6), timezone)
    const appointmentsAllowed = hasPermission(req.user, 'appointments:view')
    const patientsAllowed = hasPermission(req.user, 'patients:view')
    const doctorsAllowed = hasPermission(req.user, 'doctors:view')
    const admissionsAllowed = hasPermission(req.user, 'admissions:view')
    const testsAllowed = hasPermission(req.user, 'tests:view')
    const dischargesAllowed = hasPermission(req.user, 'discharges:view')
    const accountsAllowed = hasPermission(req.user, 'accounts:view')
    const pharmacyAllowed = hasPermission(req.user, 'pharmacy:view')
    const inventoryAllowed = hasPermission(req.user, 'inventory:view')
    const recentTransactionsAllowed = accountsAllowed && !isSuperAdmin
    const auditAllowed = hasPermission(req.user, 'audit:view')
    const apptScope = req.user.role === 'doctor' && req.user.doctorProfileId ? { ...tenant, doctor: req.user.doctorProfileId } : tenant
    const reportPending = { ...tenant, bookingStatus: { $ne: 'cancelled' }, results: { $elemMatch: { verificationStatus: 'pending' } } }
    const labActions = { $or: [
      { ...tenant, bookingStatus: { $in: ['pending', 'confirmed', 'sample_collected', 'processing'] } },
      { ...tenant, bookingStatus: { $ne: 'cancelled' }, results: { $elemMatch: { verificationStatus: 'pending' } } },
    ] }
    const expiryCutoff = new Date(Date.now() + 30 * 86400_000)
    const [totalUsers, activeHospitals, totalPatients, activeDoctors, todayAppointments, checkedInAppointments, todayAppointmentsRows, admittedPatients, availableBeds, occupiedBeds, pendingTestReports, pendingLabActions, todayCollections, pendingPayments, pendingAdmissions, pendingDischarges, pendingAppointments, recentActivity, paymentRows, weeklyRows, pendingPrescriptions, expiringStockCount, lowStockRows] = await Promise.all([
      User.countDocuments(tenant),
      isSuperAdmin ? Hospital.countDocuments({ isActive: true }) : Promise.resolve(null),
      Patient.countDocuments(tenant),
      Doctor.countDocuments({ ...tenant, isActive: true }),
      Appointment.countDocuments({ ...apptScope, appointmentDate: { $gte: todayStart, $lt: tomorrowStart }, bookingStatus: { $in: ['pending', 'confirmed'] } }),
      Appointment.countDocuments({ ...apptScope, appointmentDate: { $gte: todayStart, $lt: tomorrowStart }, bookingStatus: { $in: ['pending', 'confirmed'] }, checkedInAt: { $ne: null } }),
      appointmentsAllowed ? Appointment.find({ ...apptScope, appointmentDate: { $gte: todayStart, $lt: tomorrowStart }, bookingStatus: { $in: ['pending', 'confirmed'] } }).sort({ slotStart: 1, createdAt: 1 }).limit(8).select('appointmentId slotStart bookingStatus checkedInAt patient doctor department').populate('patient', 'patientId fullName').populate('doctor', 'fullName').populate('department', 'name').lean() : Promise.resolve([]),
      Admission.countDocuments({ ...tenant, status: 'admitted' }),
      Bed.countDocuments({ ...tenant, status: 'available' }),
      Bed.countDocuments({ ...tenant, status: 'occupied' }),
      TestBooking.countDocuments(reportPending),
      TestBooking.countDocuments(labActions),
      Payment.aggregate([{ $match: { ...tenant, status: 'captured', capturedAt: { $gte: todayStart, $lt: tomorrowStart } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Payment.aggregate([{ $match: { ...tenant, status: { $in: ['created', 'pending', 'authorized'] } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Admission.countDocuments({ ...tenant, status: { $in: ['requested', 'under_review'] } }),
      require('../models/DischargeRequest').countDocuments({ ...tenant, status: 'requested' }),
      Appointment.countDocuments({ ...apptScope, bookingStatus: 'pending' }),
      auditAllowed ? AuditLog.find(tenant).sort({ createdAt: -1 }).limit(6).select('action createdAt resource').lean() : Promise.resolve([]),
      recentTransactionsAllowed ? Payment.find(tenant).sort({ createdAt: -1 }).limit(6).select('paymentId patient serviceType amountPaise currency status paymentMethod createdAt capturedAt').populate({ path: 'patient', match: { hospital: hospitalId }, select: 'patientId fullName' }).lean() : Promise.resolve([]),
      Appointment.aggregate([{ $match: { ...apptScope, appointmentDate: { $gte: weekStart, $lt: tomorrowStart }, bookingStatus: { $ne: 'cancelled' } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$appointmentDate', timezone } }, value: { $sum: 1 } } }]),
      pharmacyAllowed ? Prescription.countDocuments({ ...tenant, status: 'active' }) : Promise.resolve(null),
      (pharmacyAllowed || inventoryAllowed) ? StockBatch.countDocuments({ ...tenant, quantity: { $gt: 0 }, expiryDate: { $lte: expiryCutoff } }) : Promise.resolve(null),
      (pharmacyAllowed || inventoryAllowed) ? Medicine.aggregate([
        { $match: { ...tenant, isActive: true, reorderLevel: { $gt: 0 } } },
        { $lookup: { from: 'stockbatches', let: { medId: '$_id' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$medicine', '$$medId'] }, { $gt: ['$quantity', 0] }] } } }, { $group: { _id: null, qty: { $sum: '$quantity' } } }], as: 'stock' } },
        { $addFields: { totalQty: { $ifNull: [{ $arrayElemAt: ['$stock.qty', 0] }, 0] } } },
        { $match: { $expr: { $lte: ['$totalQty', '$reorderLevel'] } } },
        { $count: 'count' },
      ]) : Promise.resolve([]),
    ])
    const weeklyByDay = new Map(weeklyRows.map(row => [row._id, row.value]))
    const weeklyAppointments = Array.from({ length: 7 }, (_, index) => {
      const date = shiftDay(todayKey, index - 6)
      return { day: new Intl.DateTimeFormat('en', { timeZone: timezone, weekday: 'short' }).format(zonedMidnight(date, timezone)), value: weeklyByDay.get(date) || 0 }
    })
    const visible = {
      totalPatients: patientsAllowed ? totalPatients : null,
      activeDoctors: doctorsAllowed ? activeDoctors : null,
      todayAppointments: appointmentsAllowed ? todayAppointments : null,
      checkedInAppointments: appointmentsAllowed ? checkedInAppointments : null,
      todayAppointmentsList: appointmentsAllowed ? todayAppointmentsRows.map(row => ({
        appointmentId: row.appointmentId,
        slotStart: row.slotStart || '',
        bookingStatus: row.bookingStatus,
        checkedIn: Boolean(row.checkedInAt),
        patientName: row.patient?.fullName || '',
        patientId: row.patient?.patientId || '',
        doctorName: row.doctor?.fullName || '',
        departmentName: row.department?.name || '',
      })) : [],
      admittedPatients: admissionsAllowed ? admittedPatients : null,
      availableBeds: admissionsAllowed ? availableBeds : null,
      occupiedBeds: admissionsAllowed ? occupiedBeds : null,
      pendingTestReports: testsAllowed ? pendingTestReports : null,
      pendingPrescriptions: pharmacyAllowed ? pendingPrescriptions : null,
      lowStockCount: (pharmacyAllowed || inventoryAllowed) ? (lowStockRows[0]?.count || 0) : null,
      expiringStockCount: (pharmacyAllowed || inventoryAllowed) ? expiringStockCount : null,
      todayRevenue: accountsAllowed ? (todayCollections[0]?.total || 0) / 100 : null,
      pendingPayments: accountsAllowed ? (pendingPayments[0]?.total || 0) / 100 : null,
      pendingActions: {
        appointments: appointmentsAllowed ? pendingAppointments : null,
        admissions: admissionsAllowed ? pendingAdmissions : null,
        discharges: dischargesAllowed ? pendingDischarges : null,
        laboratory: testsAllowed ? pendingLabActions : null,
        pharmacy: pharmacyAllowed ? pendingPrescriptions : null,
        inventory: (pharmacyAllowed || inventoryAllowed) ? ((lowStockRows[0]?.count || 0) + (expiringStockCount || 0)) : null,
      },
      recentTransactions: recentTransactionsAllowed ? paymentRows.map(row => ({ paymentId: row.paymentId, patientId: row.patient?.patientId || '', patientName: row.patient?.fullName || '', serviceType: row.serviceType, amount: row.amountPaise / 100, currency: row.currency, status: row.status, paymentMethod: row.paymentMethod, createdAt: row.capturedAt || row.createdAt })) : [],
      recentActivity,
      weeklyAppointments: appointmentsAllowed ? weeklyAppointments : [],
    }
    const totalBeds = (visible.availableBeds || 0) + (visible.occupiedBeds || 0)
    return res.json({ success: true, data: { totalUsers, activeHospitals, ...visible, availableDoctors: visible.activeDoctors, bedOccupancy: totalBeds ? Math.round((visible.occupiedBeds / totalBeds) * 100) : 0, timezone } })
  } catch (error) { return next(error) }
})
module.exports = router
