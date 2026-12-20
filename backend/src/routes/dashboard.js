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
const DischargeRequest = require('../models/DischargeRequest')
const Revisit = require('../models/Revisit')
const Department = require('../models/Department')
const CustomRole = require('../models/CustomRole')
const Invoice = require('../models/Invoice')
const Refund = require('../models/Refund')
const Expense = require('../models/Expense')
const { Medicine, StockBatch, Prescription, DispensingEvent, PurchaseOrder, StockTransfer, GeneralInventoryTransfer, StockRequest } = require('../models/Operations')
const { ROLE_PERMISSIONS } = require('../config/constants')
const { protect, requirePermission } = require('../middleware/auth')
const { hospitalFilter } = require('../services/tenant')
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
    const purchaseAllowed = hasPermission(req.user, 'purchase:view')
    const revisitsAllowed = hasPermission(req.user, 'revisits:view')
    const usersAllowed = hasPermission(req.user, 'users:view')
    const departmentsAllowed = hasPermission(req.user, 'departments:view')
    const rolesAllowed = hasPermission(req.user, 'roles:view')
    const recentTransactionsAllowed = accountsAllowed && !isSuperAdmin
    const auditAllowed = hasPermission(req.user, 'audit:view')
    const isDoctor = req.user.role === 'doctor'
    const doctorId = req.user.doctorProfileId || null
    const apptScope = isDoctor ? { ...tenant, doctor: doctorId } : tenant
    const admScope = isDoctor ? { ...tenant, assignedDoctor: doctorId } : tenant
    const disScope = isDoctor ? { ...tenant, doctor: doctorId } : tenant
    const rxScope = isDoctor ? { ...tenant, doctor: doctorId } : tenant
    const followUpEnd = zonedMidnight(shiftDay(todayKey, 7), timezone)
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
      appointmentsAllowed ? Appointment.find({ ...apptScope, appointmentDate: { $gte: todayStart, $lt: tomorrowStart }, bookingStatus: { $in: ['pending', 'confirmed'] } }).sort({ slotStart: 1, createdAt: 1 }).limit(8).select('appointmentId slotStart bookingStatus queueStatus clinicalStatus checkedInAt tokenNumber patient doctor department').populate('patient', 'patientId fullName').populate('doctor', 'fullName').populate('department', 'name').lean() : Promise.resolve([]),
      Admission.countDocuments({ ...admScope, status: 'admitted' }),
      Bed.countDocuments({ ...tenant, status: 'available', isActive: { $ne: false } }),
      Bed.countDocuments({ ...tenant, status: 'occupied' }),
      TestBooking.countDocuments(reportPending),
      TestBooking.countDocuments(labActions),
      Payment.aggregate([{ $match: { ...tenant, status: 'captured', capturedAt: { $gte: todayStart, $lt: tomorrowStart } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Payment.aggregate([{ $match: { ...tenant, status: { $in: ['created', 'pending', 'authorized'] } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Admission.countDocuments({ ...admScope, status: { $in: ['requested', 'under_review'] } }),
      DischargeRequest.countDocuments({ ...disScope, status: 'requested' }),
      Appointment.countDocuments({ ...apptScope, bookingStatus: 'pending' }),
      auditAllowed ? AuditLog.find(tenant).sort({ createdAt: -1 }).limit(6).select('action createdAt resource').lean() : Promise.resolve([]),
      recentTransactionsAllowed ? Payment.find(tenant).sort({ createdAt: -1 }).limit(6).select('paymentId patient serviceType amountPaise currency status paymentMethod createdAt capturedAt').populate({ path: 'patient', match: { hospital: hospitalId }, select: 'patientId fullName' }).lean() : Promise.resolve([]),
      Appointment.aggregate([{ $match: { ...apptScope, appointmentDate: { $gte: weekStart, $lt: tomorrowStart }, bookingStatus: { $ne: 'cancelled' } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$appointmentDate', timezone } }, value: { $sum: 1 } } }]),
      pharmacyAllowed ? Prescription.countDocuments({ ...rxScope, status: 'active' }) : Promise.resolve(null),
      (pharmacyAllowed || inventoryAllowed) ? StockBatch.countDocuments({ ...tenant, availableQuantity: { $gt: 0 }, recalled: false, expiryDate: { $gt: new Date(), $lte: expiryCutoff } }) : Promise.resolve(null),
      (pharmacyAllowed || inventoryAllowed) ? Medicine.aggregate([
        { $match: { ...tenant, isActive: true, reorderLevel: { $gt: 0 } } },
        { $lookup: { from: 'stockbatches', let: { medId: '$_id', hospId: '$hospital' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$medicine', '$$medId'] }, { $eq: ['$hospital', '$$hospId'] }, { $eq: ['$recalled', false] }, { $gt: ['$expiryDate', new Date()] }, { $gt: ['$availableQuantity', 0] }] } } }, { $group: { _id: null, qty: { $sum: '$availableQuantity' } } }], as: 'stock' } },
        { $addFields: { totalQty: { $ifNull: [{ $arrayElemAt: ['$stock.qty', 0] }, 0] } } },
        { $match: { $expr: { $lte: ['$totalQty', '$reorderLevel'] } } },
        { $count: 'count' },
      ]) : Promise.resolve([]),
    ])
    const [
      completedConsultationsToday,
      upcomingFollowUps,
      followUpRows,
      cancelledToday,
      revisitsToday,
      awaitingCollection,
      collectedSamples,
      inProgressTests,
      publishedReports,
      labQueueRows,
      partiallyDispensed,
      availableMedicines,
      todayDispensingsCount,
      recentDispensingsRows,
      admissionRequestsRows,
      dischargeRequestsRows,
      offlinePaymentsAgg,
      invoicesCount,
      pendingRefundsCount,
      openPurchaseOrders,
      incomingStockOrders,
      medTransfersPending,
      genTransfersPending,
      recentPurchaseOrderRows,
      activeEmployees,
      departmentsCount,
      customRolesCount,
      departmentRows,
      deptDoctorCounts,
      recentEmployeeRows,
    ] = await Promise.all([
      appointmentsAllowed ? Appointment.countDocuments({ ...apptScope, appointmentDate: { $gte: todayStart, $lt: tomorrowStart }, bookingStatus: 'completed' }) : Promise.resolve(null),
      appointmentsAllowed ? Appointment.countDocuments({ ...apptScope, followUpDate: { $gte: todayStart, $lt: followUpEnd }, bookingStatus: { $ne: 'cancelled' } }) : Promise.resolve(null),
      appointmentsAllowed ? Appointment.find({ ...apptScope, followUpDate: { $gte: todayStart, $lt: followUpEnd }, bookingStatus: { $ne: 'cancelled' } }).sort({ followUpDate: 1 }).limit(5).select('appointmentId followUpDate followUpInstructions patient').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
      appointmentsAllowed ? Appointment.countDocuments({ ...apptScope, appointmentDate: { $gte: todayStart, $lt: tomorrowStart }, bookingStatus: 'cancelled' }) : Promise.resolve(null),
      revisitsAllowed ? Revisit.countDocuments({ ...tenant, createdAt: { $gte: todayStart, $lt: tomorrowStart } }) : Promise.resolve(null),
      testsAllowed ? TestBooking.countDocuments({ ...tenant, bookingStatus: { $in: ['pending', 'confirmed'] } }) : Promise.resolve(null),
      testsAllowed ? TestBooking.countDocuments({ ...tenant, bookingStatus: 'sample_collected' }) : Promise.resolve(null),
      testsAllowed ? TestBooking.countDocuments({ ...tenant, bookingStatus: 'processing' }) : Promise.resolve(null),
      testsAllowed ? TestBooking.countDocuments({ ...tenant, bookingStatus: 'completed' }) : Promise.resolve(null),
      testsAllowed ? TestBooking.find({ ...tenant, bookingStatus: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(6).select('bookingId bookingStatus preferredDate slotStart sampleId patient items').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
      pharmacyAllowed ? DispensingEvent.distinct('prescription', { ...tenant, prescription: { $ne: null } }).then((rxIds) => rxIds.length ? Prescription.countDocuments({ ...rxScope, status: 'active', _id: { $in: rxIds } }) : 0) : Promise.resolve(null),
      pharmacyAllowed ? Medicine.countDocuments({ ...tenant, isActive: true }) : Promise.resolve(null),
      pharmacyAllowed ? DispensingEvent.countDocuments({ ...tenant, createdAt: { $gte: todayStart, $lt: tomorrowStart } }) : Promise.resolve(null),
      pharmacyAllowed ? DispensingEvent.find(tenant).sort({ createdAt: -1 }).limit(6).select('receiptNumber totalAmount createdAt patient items').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
      admissionsAllowed ? Admission.find({ ...admScope, status: { $in: ['requested', 'under_review', 'approved'] } }).sort({ createdAt: -1 }).limit(6).select('admissionId preferredCategory status isEmergency patient').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
      dischargesAllowed ? DischargeRequest.find({ ...disScope, status: { $in: ['requested', 'approved'] } }).sort({ createdAt: -1 }).limit(6).select('dischargeId status doctorApproval documentsComplete patient').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
      accountsAllowed ? Payment.aggregate([{ $match: { ...tenant, status: 'captured', capturedAt: { $gte: todayStart, $lt: tomorrowStart }, paymentMethod: { $in: ['cash', 'card', 'upi', 'bank_transfer', 'offline'] } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]) : Promise.resolve([]),
      accountsAllowed ? Invoice.countDocuments(tenant) : Promise.resolve(null),
      accountsAllowed ? Refund.countDocuments({ ...tenant, status: { $in: ['requested', 'pending', 'initiated', 'processing'] } }) : Promise.resolve(null),
      purchaseAllowed ? PurchaseOrder.countDocuments({ ...tenant, status: { $in: ['draft', 'submitted', 'partially_received'] } }) : Promise.resolve(null),
      purchaseAllowed ? PurchaseOrder.countDocuments({ ...tenant, status: { $in: ['submitted', 'partially_received'] } }) : Promise.resolve(null),
      inventoryAllowed ? StockTransfer.countDocuments({ ...tenant, status: { $in: ['requested', 'approved', 'dispatched'] } }) : Promise.resolve(0),
      inventoryAllowed ? GeneralInventoryTransfer.countDocuments({ ...tenant, status: { $in: ['requested', 'approved', 'dispatched'] } }) : Promise.resolve(0),
      purchaseAllowed ? PurchaseOrder.find(tenant).sort({ createdAt: -1 }).limit(5).select('orderNumber status totalAmount createdAt supplier').populate('supplier', 'name').lean() : Promise.resolve([]),
      usersAllowed ? User.countDocuments({ ...tenant, isActive: true }) : Promise.resolve(null),
      departmentsAllowed ? Department.countDocuments({ ...tenant, isActive: true }) : Promise.resolve(null),
      rolesAllowed ? CustomRole.countDocuments({ ...tenant, isActive: true }) : Promise.resolve(null),
      departmentsAllowed ? Department.find({ ...tenant, isActive: true }).sort({ name: 1 }).limit(6).select('name').lean() : Promise.resolve([]),
      departmentsAllowed ? Doctor.aggregate([{ $match: { ...tenant, isActive: true } }, { $group: { _id: '$department', count: { $sum: 1 } } }]) : Promise.resolve([]),
      usersAllowed ? User.find(tenant).sort({ createdAt: -1 }).limit(6).select('name role employeeId isActive createdAt').lean() : Promise.resolve([]),
    ])
    const deptDoctorCountMap = new Map(deptDoctorCounts.map(row => [String(row._id), row.count]))
    const { AttendanceRecord, LeaveRequest, DutyAssignment } = require('../models/HrOperations')
    const [presentTodayCount, pendingLeavesCount, upcomingDutiesCount, pendingLeaveRows] = usersAllowed ? await Promise.all([
      AttendanceRecord.countDocuments({ ...tenant, date: todayKey, status: { $in: ['present', 'late'] } }),
      LeaveRequest.countDocuments({ ...tenant, status: 'pending' }),
      DutyAssignment.countDocuments({ ...tenant, date: { $gte: todayKey }, status: 'scheduled' }),
      LeaveRequest.find({ ...tenant, status: 'pending' }).sort({ createdAt: -1 }).limit(6).select('leaveType startDate endDate status employee').populate('employee', 'name employeeId role').lean(),
    ]) : [null, null, null, []]
    const [pendingRxRows, pendingStockReqCount, stockReqRows, outstandingAgg, expensesAgg, pendingExceptionsCount, exceptionRows] = await Promise.all([
      pharmacyAllowed ? Prescription.find({ ...rxScope, status: 'active' }).sort({ createdAt: -1 }).limit(6).select('prescriptionNumber status patient doctor items createdAt').populate('patient', 'patientId fullName').populate('doctor', 'fullName').lean() : Promise.resolve([]),
      (inventoryAllowed || purchaseAllowed) ? StockRequest.countDocuments({ ...tenant, status: { $in: ['requested', 'approved', 'ordered'] } }) : Promise.resolve(null),
      (inventoryAllowed || purchaseAllowed) ? StockRequest.find({ ...tenant, status: { $in: ['requested', 'approved', 'ordered'] } }).sort({ createdAt: -1 }).limit(6).select('requestNumber requestedQuantity status medicine requestedBy createdAt').populate('medicine', 'name code').populate('requestedBy', 'name').lean() : Promise.resolve([]),
      accountsAllowed ? DischargeRequest.aggregate([{ $match: { ...tenant, status: { $ne: 'rejected' }, 'billing.pendingAmount': { $gt: 0 } } }, { $group: { _id: null, total: { $sum: '$billing.pendingAmount' } } }]) : Promise.resolve([]),
      accountsAllowed ? Expense.aggregate([{ $match: { ...tenant, status: 'approved', createdAt: { $gte: todayStart, $lt: tomorrowStart } } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]) : Promise.resolve([]),
      accountsAllowed ? Payment.countDocuments({ ...tenant, 'timeline.status': 'reconciliation_exception', timeline: { $not: { $elemMatch: { status: 'reconciliation_resolved' } } } }) : Promise.resolve(null),
      accountsAllowed ? Payment.find({ ...tenant, 'timeline.status': 'reconciliation_exception', timeline: { $not: { $elemMatch: { status: 'reconciliation_resolved' } } } }).sort({ updatedAt: -1 }).limit(5).select('paymentId serviceType amountPaise currency status patient').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
    ])
    const stockReqMedIds = stockReqRows.map(r => r.medicine?._id).filter(Boolean)
    const stockReqAvailRows = stockReqMedIds.length ? await StockBatch.aggregate([
      { $match: { ...tenant, medicine: { $in: stockReqMedIds }, availableQuantity: { $gt: 0 }, expiryDate: { $gt: new Date() }, recalled: false } },
      { $group: { _id: '$medicine', qty: { $sum: '$availableQuantity' } } },
    ]) : []
    const stockReqAvailMap = new Map(stockReqAvailRows.map(r => [String(r._id), r.qty]))
    const nursingAllowed = hasPermission(req.user, 'nursing:view')
    let nursingSummary = null
    let inpatientRounds = []
    if (nursingAllowed || req.user.role === 'doctor') {
      const { InpatientVital, InpatientNote, TreatmentOrder, MedicationAdministration, NursingCareTask, NursingHandover } = require('../models/InpatientCare')
      const nurseScope = { ...tenant, status: 'admitted' }
      if (req.user.role === 'nursing_staff') {
        const or = [{ assignedNurses: req.user._id }]
        if (req.user.assignedRooms?.length) or.push({ room: { $in: req.user.assignedRooms } })
        if (req.user.assignedWardCategories?.length) or.push({ preferredCategory: { $in: req.user.assignedWardCategories } })
        nurseScope.$or = or
      } else if (isDoctor) {
        nurseScope.assignedDoctor = doctorId
      }
      const [allAdmittedIds, admittedRows] = await Promise.all([
        Admission.find(nurseScope).distinct('_id'),
        Admission.find(nurseScope)
          .populate('patient', 'patientId fullName age gender')
          .populate('room', 'name roomNumber category')
          .populate('bed', 'bedNumber')
          .populate('assignedDoctor', 'doctorId fullName')
          .sort({ admissionDate: -1 })
          .limit(50)
          .lean(),
      ])
      const admIds = admittedRows.map(a => a._id)
      if (isDoctor) inpatientRounds = admittedRows
      if (nursingAllowed) {
        const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000)
        const handoverScope = { ...tenant }
        if (req.user.role === 'nursing_staff') {
          const hOr = [{ outgoingNurse: req.user._id }, { incomingNurse: req.user._id }, { acknowledgedBy: req.user._id }]
          if (req.user.assignedWardCategories?.length) hOr.push({ wardCategory: { $in: req.user.assignedWardCategories } })
          if (req.user.assignedRooms?.length) hOr.push({ room: { $in: req.user.assignedRooms } })
          handoverScope.$or = hOr
        }
        const marFilter = { ...tenant, admission: { $in: allAdmittedIds }, status: { $in: ['scheduled', 'delayed'] }, scheduledFor: { $lt: tomorrowStart } }
        const taskFilter = { ...tenant, admission: { $in: allAdmittedIds }, status: 'pending' }
        const [medsDueCount, pendingTasksCount, recentVitalAdms, upcomingMeds, pendingTasksList, recentVitals, recentObs, activeOrders, handovers] = await Promise.all([
          allAdmittedIds.length ? MedicationAdministration.countDocuments(marFilter) : Promise.resolve(0),
          allAdmittedIds.length ? NursingCareTask.countDocuments(taskFilter) : Promise.resolve(0),
          allAdmittedIds.length ? InpatientVital.distinct('admission', { ...tenant, admission: { $in: allAdmittedIds }, recordedAt: { $gte: sixHoursAgo } }) : Promise.resolve([]),
          allAdmittedIds.length ? MedicationAdministration.find(marFilter).populate('patient', 'patientId fullName').populate('admission', 'admissionId').sort({ scheduledFor: 1 }).limit(20).lean() : Promise.resolve([]),
          allAdmittedIds.length ? NursingCareTask.find(taskFilter).populate('patient', 'patientId fullName').populate('admission', 'admissionId').sort({ dueAt: 1 }).limit(20).lean() : Promise.resolve([]),
          admIds.length ? InpatientVital.find({ ...tenant, admission: { $in: admIds }, recordedAt: { $gte: sixHoursAgo } }).select('admission isAlert alertReasons recordedAt').lean() : Promise.resolve([]),
          admIds.length ? InpatientNote.find({ ...tenant, admission: { $in: admIds }, noteType: { $in: ['nursing_observation', 'escalation'] } }).populate('patient', 'patientId fullName').populate('author', 'name').sort({ createdAt: -1 }).limit(10).lean() : Promise.resolve([]),
          admIds.length ? TreatmentOrder.find({ ...tenant, admission: { $in: admIds }, status: { $in: ['active', 'amended'] } }).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).limit(15).lean() : Promise.resolve([]),
          NursingHandover.find(handoverScope).populate('outgoingNurse acknowledgedBy', 'name').sort({ createdAt: -1 }).limit(5).lean(),
        ])
        const vitalsDueCount = Math.max(0, allAdmittedIds.length - recentVitalAdms.length)
        const safetyAlerts = recentVitals.filter(v => v.isAlert).map(v => {
          const adm = admittedRows.find(a => String(a._id) === String(v.admission))
          return { admissionId: adm?.admissionId || '', patientName: adm?.patient?.fullName || '', reasons: v.alertReasons || [], recordedAt: v.recordedAt }
        })
        nursingSummary = {
          assignedPatients: allAdmittedIds.length,
          vitalsDue: vitalsDueCount,
          medicationsDue: medsDueCount,
          pendingTasks: pendingTasksCount,
          assignedAdmissions: admittedRows,
          upcomingMedications: upcomingMeds,
          pendingCareTasks: pendingTasksList,
          recentObservations: recentObs,
          doctorInstructions: activeOrders,
          safetyAlerts,
          recentHandovers: handovers,
        }
      }
    }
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
        queueStatus: row.queueStatus || (row.checkedInAt ? 'waiting' : null),
        clinicalStatus: row.clinicalStatus || 'not_started',
        tokenNumber: row.tokenNumber,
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
      roleStats: {
        completedConsultationsToday,
        upcomingFollowUps,
        followUpList: appointmentsAllowed ? followUpRows.map(r => ({ appointmentId: r.appointmentId, followUpDate: r.followUpDate, followUpInstructions: r.followUpInstructions || '', patientName: r.patient?.fullName || '', patientId: r.patient?.patientId || '' })) : [],
        cancelledToday,
        revisitsToday,
        awaitingCollection,
        collectedSamples,
        inProgressTests,
        publishedReports,
        labQueueList: testsAllowed ? labQueueRows.map(b => ({ bookingId: b.bookingId, bookingStatus: b.bookingStatus, preferredDate: b.preferredDate, slotStart: b.slotStart || '', sampleId: b.sampleId || '', patientName: b.patient?.fullName || '', patientId: b.patient?.patientId || '', testNames: (b.items || []).map(i => i.name).filter(Boolean), testCount: (b.items || []).length })) : [],
        partiallyDispensed,
        availableMedicines,
        todayDispensingsCount,
        pendingPrescriptionsList: pharmacyAllowed ? pendingRxRows.map(rx => {
          const anyDisp = (rx.items || []).some(i => Number(i.dispensedQuantity || 0) > 0)
          return { _id: rx._id, prescriptionNumber: rx.prescriptionNumber || String(rx._id).slice(-6).toUpperCase(), patientName: rx.patient?.fullName || '', patientId: rx.patient?.patientId || '', doctorName: rx.doctor?.fullName || '', dispensingStatus: anyDisp ? 'partially_dispensed' : 'pending', itemCount: (rx.items || []).length }
        }) : [],
        recentDispensingsList: pharmacyAllowed ? recentDispensingsRows.map(d => ({ receiptNumber: d.receiptNumber, totalAmount: d.totalAmount, createdAt: d.createdAt, patientName: d.patient?.fullName || '', patientId: d.patient?.patientId || '', itemCount: (d.items || []).length })) : [],
        admissionRequestsList: admissionsAllowed ? admissionRequestsRows.map(a => ({ admissionId: a.admissionId, preferredCategory: a.preferredCategory, status: a.status, isEmergency: Boolean(a.isEmergency), patientName: a.patient?.fullName || '', patientId: a.patient?.patientId || '' })) : [],
        dischargeRequestsList: dischargesAllowed ? dischargeRequestsRows.map(d => ({ dischargeId: d.dischargeId, status: d.status, doctorApproval: d.doctorApproval, documentsComplete: Boolean(d.documentsComplete), patientName: d.patient?.fullName || '', patientId: d.patient?.patientId || '' })) : [],
        offlinePaymentsToday: accountsAllowed ? (offlinePaymentsAgg[0]?.total || 0) / 100 : null,
        invoicesCount,
        pendingRefundsCount,
        outstandingBalances: accountsAllowed ? (outstandingAgg[0]?.total || 0) : null,
        expensesToday: accountsAllowed ? (expensesAgg[0]?.total || 0) / 100 : null,
        pendingExceptionsCount,
        reconciliationQueueList: accountsAllowed ? exceptionRows.map(p => ({ paymentId: p.paymentId, serviceType: p.serviceType, amount: (p.amountPaise || 0) / 100, currency: p.currency || 'INR', status: p.status, patientName: p.patient?.fullName || '', patientId: p.patient?.patientId || '' })) : [],
        openPurchaseOrders,
        incomingStockOrders,
        pendingStockRequestsCount: pendingStockReqCount,
        stockRequestsList: (inventoryAllowed || purchaseAllowed) ? stockReqRows.map(r => ({ _id: r._id, requestNumber: r.requestNumber, medicineName: r.medicine?.name || '', medicineCode: r.medicine?.code || '', requestedQuantity: r.requestedQuantity, availableQuantity: stockReqAvailMap.get(String(r.medicine?._id)) || 0, requestedBy: r.requestedBy?.name || '', status: r.status })) : [],
        pendingTransfers: inventoryAllowed ? ((medTransfersPending || 0) + (genTransfersPending || 0)) : null,
        recentPurchaseOrders: purchaseAllowed ? recentPurchaseOrderRows.map(po => ({ orderNumber: po.orderNumber, status: po.status, supplierName: po.supplier?.name || '', createdAt: po.createdAt })) : [],
        activeEmployees,
        presentTodayCount,
        pendingLeavesCount,
        upcomingDutiesCount,
        pendingLeaveList: usersAllowed ? pendingLeaveRows.map(l => ({ _id: l._id, leaveType: l.leaveType, startDate: l.startDate, endDate: l.endDate, status: l.status, employeeName: l.employee?.name || '', employeeId: l.employee?.employeeId || '', role: l.employee?.role || '' })) : [],
        departmentsCount,
        customRolesCount,
        departmentStaffing: departmentsAllowed ? departmentRows.map(d => ({ ...d, doctorCount: deptDoctorCountMap.get(String(d._id)) || 0 })) : [],
        recentEmployeesList: usersAllowed ? recentEmployeeRows : [],
        nursingSummary,
        inpatientRounds,
      },
    }
    const totalBeds = (visible.availableBeds || 0) + (visible.occupiedBeds || 0)
    return res.json({ success: true, data: { totalUsers, activeHospitals, ...visible, availableDoctors: visible.activeDoctors, bedOccupancy: totalBeds ? Math.round((visible.occupiedBeds / totalBeds) * 100) : 0, timezone } })
  } catch (error) { return next(error) }
})

router.get('/history', protect, requirePermission('dashboard:view'), async (req, res, next) => {
  try {
    const role = req.user.role
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1)
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 10, 1), 50)
    const search = String(req.query.search || '').trim().slice(0, 80)
    const status = String(req.query.status || '').trim()
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? new Date(`${req.query.from}T00:00:00.000Z`) : null
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? new Date(`${req.query.to}T23:59:59.999Z`) : null
    const dateRange = (from || to) ? { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } : null
    const re = search ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null

    let items = []
    let total = 0

    if (role === 'super_admin') {
      const AuditLog = require('../models/AuditLog')
      const filter = {
        action: { $regex: /^(hospital\.|user\.|platform\.)/i },
        ...(dateRange ? { createdAt: dateRange } : {}),
        ...(re ? { $or: [{ action: re }, { resource: re }] } : {}),
      }
      const [rows, count] = await Promise.all([
        AuditLog.find(filter).populate('actor', 'name role').populate('hospital', 'name code').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        AuditLog.countDocuments(filter),
      ])
      total = count
      items = rows.map(r => ({
        id: String(r._id),
        eventKey: r.action,
        title: r.action,
        subtitle: `${r.hospital?.name || 'Platform'} · ${r.actor?.name || 'System'}`,
        status: r.action?.includes('create') ? 'completed' : r.action?.includes('reset') ? 'confirmed' : 'recorded',
        timestamp: r.createdAt,
        targetNav: r.resource === 'User' ? 'Administrators' : 'Hospitals',
        recordId: r.resourceId || '',
      }))
    } else {
      const tenant = hospitalFilter(req, req.query.hospital)
      if (!tenant.hospital) return res.json({ success: true, data: { items: [], pagination: { page, limit, total: 0, pages: 0 } } })

      if (role === 'doctor') {
        const filter = {
          ...tenant,
          doctor: req.user.doctorProfileId || null,
          ...(status ? { bookingStatus: status } : {}),
          ...(dateRange ? { appointmentDate: dateRange } : {}),
        }
        const [rows, count] = await Promise.all([
          Appointment.find(filter).populate('patient', 'patientId fullName').sort({ appointmentDate: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          Appointment.countDocuments(filter),
        ])
        total = count
        items = rows
          .filter(r => !re || re.test(r.appointmentId) || re.test(r.patient?.fullName || '') || re.test(r.diagnosis || ''))
          .map(r => ({
            id: r.appointmentId,
            title: `${r.patient?.fullName || 'Patient'} (${r.patient?.patientId || ''})`,
            subtitle: `${r.appointmentId} · ${r.diagnosis || r.chiefComplaints || 'Consultation'}`,
            status: r.clinicalStatus === 'finalized' ? 'finalized' : r.bookingStatus,
            timestamp: r.clinicalFinalizedAt || r.appointmentDate || r.createdAt,
            targetNav: 'Appointments',
            targetTab: 'Appointments',
            recordId: r.appointmentId,
          }))
      } else if (role === 'receptionist') {
        const filter = {
          ...tenant,
          ...(status ? { bookingStatus: status } : {}),
          ...(dateRange ? { createdAt: dateRange } : {}),
        }
        const [rows, count] = await Promise.all([
          Appointment.find(filter).populate('patient', 'patientId fullName').populate('doctor', 'fullName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          Appointment.countDocuments(filter),
        ])
        total = count
        items = rows
          .filter(r => !re || re.test(r.appointmentId) || re.test(r.patient?.fullName || '') || re.test(r.doctor?.fullName || ''))
          .map(r => ({
            id: r.appointmentId,
            title: `${r.patient?.fullName || 'Patient'} (${r.patient?.patientId || ''})`,
            subtitle: `${r.appointmentId} · ${r.doctor?.fullName || ''} · Token #${r.tokenNumber}`,
            status: r.bookingStatus,
            timestamp: r.createdAt,
            targetNav: 'Appointments',
            targetTab: 'Appointments',
            recordId: r.appointmentId,
          }))
      } else if (role === 'lab_staff') {
        const filter = {
          ...tenant,
          ...(status ? { bookingStatus: status } : {}),
          ...(dateRange ? { createdAt: dateRange } : {}),
        }
        const [rows, count] = await Promise.all([
          TestBooking.find(filter).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          TestBooking.countDocuments(filter),
        ])
        total = count
        items = rows
          .filter(r => !re || re.test(r.bookingId) || re.test(r.patient?.fullName || ''))
          .map(r => ({
            id: r.bookingId,
            title: `${r.bookingId} · ${r.patient?.fullName || 'Patient'}`,
            subtitle: (r.items || []).map(i => i.name).join(', '),
            status: r.bookingStatus,
            timestamp: r.updatedAt || r.createdAt,
            targetNav: 'Laboratory',
            recordId: r.bookingId,
          }))
      } else if (role === 'nursing_staff' || role === 'ward_manager') {
        const { DutyAssignment } = require('../models/HrOperations')
        if (role === 'nursing_staff') {
          const filter = { ...tenant, employee: req.user._id, ...(status ? { status } : {}), ...(dateRange ? { startAt: dateRange } : {}) }
          const [rows, count] = await Promise.all([
            DutyAssignment.find(filter).populate('shift', 'name startTime endTime').sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            DutyAssignment.countDocuments(filter),
          ])
          total = count
          items = rows.map(d => ({
            id: String(d._id),
            title: `${d.shift?.name || 'Duty'} (${d.date})`,
            subtitle: d.taskTitle || d.wardCategory || `${d.shift?.startTime || ''}-${d.shift?.endTime || ''}`,
            status: d.status,
            timestamp: d.startAt || d.createdAt,
            targetNav: 'Nursing',
            recordId: String(d._id),
          }))
        } else {
          const filter = { ...tenant, ...(status ? { status } : {}), ...(dateRange ? { createdAt: dateRange } : {}) }
          const [rows, count] = await Promise.all([
            Admission.find(filter).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Admission.countDocuments(filter),
          ])
          total = count
          items = rows
            .filter(r => !re || re.test(r.admissionId) || re.test(r.patient?.fullName || ''))
            .map(a => ({
              id: a.admissionId,
              title: `${a.admissionId} · ${a.patient?.fullName || 'Patient'}`,
              subtitle: `${a.preferredCategory} · ${a.reason || ''}`,
              status: a.status,
              timestamp: a.updatedAt || a.createdAt,
              targetNav: 'Admission & Discharge',
              targetTab: 'Admissions',
              recordId: a.admissionId,
            }))
        }
      } else if (role === 'pharmacist') {
        const { DispensingEvent } = require('../models/Operations')
        const filter = { ...tenant, ...(status ? { paymentStatus: status } : {}), ...(dateRange ? { createdAt: dateRange } : {}) }
        const [rows, count] = await Promise.all([
          DispensingEvent.find(filter).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          DispensingEvent.countDocuments(filter),
        ])
        total = count
        items = rows
          .filter(r => !re || re.test(r.receiptNumber) || re.test(r.patient?.fullName || ''))
          .map(d => ({
            id: d.receiptNumber,
            title: `${d.receiptNumber} · ${d.patient?.fullName || 'Patient'}`,
            subtitle: `${(d.items || []).length} items · ₹${Number(d.totalAmount || 0).toFixed(2)}`,
            status: d.paymentStatus,
            timestamp: d.createdAt,
            targetNav: 'Pharmacy',
            targetTab: 'Pharmacy',
            recordId: d.receiptNumber,
          }))
      } else if (role === 'inventory_manager') {
        const { StockRequest, PurchaseOrder } = require('../models/Operations')
        const filter = { ...tenant, ...(status ? { status } : {}), ...(dateRange ? { createdAt: dateRange } : {}) }
        const [pos, reqs, count] = await Promise.all([
          PurchaseOrder.find(filter).populate('supplier', 'name').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          StockRequest.find(filter).populate('medicine', 'name').sort({ createdAt: -1 }).limit(limit).lean(),
          PurchaseOrder.countDocuments(filter),
        ])
        total = count
        items = [
          ...pos.map(p => ({ id: p.orderNumber, title: `PO ${p.orderNumber}`, subtitle: p.supplier?.name || 'Supplier', status: p.status, timestamp: p.createdAt, targetNav: 'Inventory', targetTab: 'Purchase Orders', recordId: p.orderNumber })),
          ...reqs.map(r => ({ id: r.requestNumber, title: `REQ ${r.requestNumber}`, subtitle: `${r.medicine?.name || 'Medicine'} (${r.requestedQuantity})`, status: r.status, timestamp: r.createdAt, targetNav: 'Inventory', targetTab: 'Inventory', recordId: r.requestNumber })),
        ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, limit)
      } else if (role === 'accountant') {
        const filter = { ...tenant, ...(status ? { status } : {}), ...(dateRange ? { createdAt: dateRange } : {}) }
        const [rows, count] = await Promise.all([
          Payment.find(filter).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          Payment.countDocuments(filter),
        ])
        total = count
        items = rows
          .filter(r => !re || re.test(r.paymentId) || re.test(r.patient?.fullName || ''))
          .map(p => ({
            id: p.paymentId,
            title: `${p.paymentId} · ₹${((p.amountPaise || 0) / 100).toFixed(2)}`,
            subtitle: `${p.patient?.fullName || 'Patient'} · ${p.paymentMode || p.paymentMethod || p.serviceType}`,
            status: p.status,
            timestamp: p.capturedAt || p.createdAt,
            targetNav: 'Accounts',
            targetTab: 'Transactions',
            recordId: p.paymentId,
          }))
      } else if (role === 'hr_manager') {
        const { DutyAssignment } = require('../models/HrOperations')
        const filter = { ...tenant, ...(status ? { status } : {}), ...(dateRange ? { startAt: dateRange } : {}) }
        const [rows, count] = await Promise.all([
          DutyAssignment.find(filter).populate('employee', 'name employeeId').populate('shift', 'name').sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          DutyAssignment.countDocuments(filter),
        ])
        total = count
        items = rows
          .filter(r => !re || re.test(r.employee?.name || '') || re.test(r.shift?.name || ''))
          .map(d => ({
            id: String(d._id),
            title: `${d.employee?.name || 'Employee'} (${d.date})`,
            subtitle: `${d.shift?.name || 'Shift'}${d.taskTitle ? ` · ${d.taskTitle}` : ''}`,
            status: d.status,
            timestamp: d.startAt || d.createdAt,
            targetNav: 'HR & Duty Roster',
            recordId: String(d._id),
          }))
      } else {
        const AuditLog = require('../models/AuditLog')
        const filter = {
          ...tenant,
          action: { $nin: ['auth.login', 'auth.logout'] },
          ...(dateRange ? { createdAt: dateRange } : {}),
          ...(re ? { $or: [{ action: re }, { resource: re }] } : {}),
        }
        const [rows, count] = await Promise.all([
          AuditLog.find(filter).populate('actor', 'name role').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          AuditLog.countDocuments(filter),
        ])
        total = count
        items = rows.map(r => ({
          id: String(r._id),
          eventKey: r.action,
          title: r.action,
          subtitle: `${r.actor?.name || 'Staff'}${r.resource ? ` · ${r.resource}` : ''}`,
          status: r.action?.includes('create') || r.action?.includes('complete') ? 'completed' : r.action?.includes('cancel') || r.action?.includes('reject') ? 'cancelled' : 'recorded',
          timestamp: r.createdAt,
          targetNav: r.resource === 'Patient' ? 'Patients' : r.resource === 'Appointment' ? 'Appointments' : r.resource === 'Payment' ? 'Accounts' : r.resource === 'TestBooking' ? 'Laboratory' : 'Dashboard',
          recordId: r.resourceId || '',
        }))
      }
    }

    return res.json({ success: true, data: { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})
module.exports = router
