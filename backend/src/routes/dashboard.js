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
const { Medicine, StockBatch, Prescription, Dispensing, PurchaseOrder, StockTransfer, GeneralInventoryTransfer } = require('../models/Operations')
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
    const purchaseAllowed = hasPermission(req.user, 'purchase:view')
    const revisitsAllowed = hasPermission(req.user, 'revisits:view')
    const usersAllowed = hasPermission(req.user, 'users:view')
    const departmentsAllowed = hasPermission(req.user, 'departments:view')
    const rolesAllowed = hasPermission(req.user, 'roles:view')
    const recentTransactionsAllowed = accountsAllowed && !isSuperAdmin
    const auditAllowed = hasPermission(req.user, 'audit:view')
    const apptScope = req.user.role === 'doctor' && req.user.doctorProfileId ? { ...tenant, doctor: req.user.doctorProfileId } : tenant
    const admScope = req.user.role === 'doctor' && req.user.doctorProfileId ? { ...tenant, assignedDoctor: req.user.doctorProfileId } : tenant
    const disScope = req.user.role === 'doctor' && req.user.doctorProfileId ? { ...tenant, doctor: req.user.doctorProfileId } : tenant
    const rxScope = req.user.role === 'doctor' && req.user.doctorProfileId ? { ...tenant, doctor: req.user.doctorProfileId } : tenant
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
      Bed.countDocuments({ ...tenant, status: 'available' }),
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
      (pharmacyAllowed || inventoryAllowed) ? StockBatch.countDocuments({ ...tenant, quantity: { $gt: 0 }, expiryDate: { $lte: expiryCutoff } }) : Promise.resolve(null),
      (pharmacyAllowed || inventoryAllowed) ? Medicine.aggregate([
        { $match: { ...tenant, isActive: true, reorderLevel: { $gt: 0 } } },
        { $lookup: { from: 'stockbatches', let: { medId: '$_id' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$medicine', '$$medId'] }, { $gt: ['$quantity', 0] }] } } }, { $group: { _id: null, qty: { $sum: '$quantity' } } }], as: 'stock' } },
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
      testsAllowed ? TestBooking.find({ ...tenant, bookingStatus: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(6).select('bookingId bookingStatus preferredDate slotStart patient items').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
      pharmacyAllowed ? Prescription.countDocuments({ ...rxScope, status: 'active', 'items.dispensedQuantity': { $gt: 0 } }) : Promise.resolve(null),
      pharmacyAllowed ? Medicine.countDocuments({ ...tenant, isActive: true }) : Promise.resolve(null),
      pharmacyAllowed ? Dispensing.countDocuments({ ...tenant, createdAt: { $gte: todayStart, $lt: tomorrowStart } }) : Promise.resolve(null),
      pharmacyAllowed ? Dispensing.find(tenant).sort({ createdAt: -1 }).limit(6).select('receiptNumber totalAmount createdAt patient items').populate('patient', 'patientId fullName').lean() : Promise.resolve([]),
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
    const [presentTodayCount, pendingLeavesCount, upcomingDutiesCount] = usersAllowed ? await Promise.all([
      AttendanceRecord.countDocuments({ ...tenant, date: todayKey, status: { $in: ['present', 'late'] } }),
      LeaveRequest.countDocuments({ ...tenant, status: 'pending' }),
      DutyAssignment.countDocuments({ ...tenant, date: { $gte: todayKey }, status: 'scheduled' }),
    ]) : [null, null, null]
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
      } else if (req.user.role === 'doctor' && req.user.doctorProfileId) {
        nurseScope.assignedDoctor = req.user.doctorProfileId
      }
      const admittedRows = await Admission.find(nurseScope)
        .populate('patient', 'patientId fullName age gender')
        .populate('room', 'name roomNumber category')
        .populate('bed', 'bedNumber')
        .populate('assignedDoctor', 'doctorId fullName')
        .sort({ admissionDate: -1 })
        .limit(50)
        .lean()
      const admIds = admittedRows.map(a => a._id)
      if (req.user.role === 'doctor') inpatientRounds = admittedRows
      if (nursingAllowed) {
        const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000)
        const [upcomingMeds, pendingTasksList, recentVitals, recentObs, activeOrders, handovers] = await Promise.all([
          admIds.length ? MedicationAdministration.find({ ...tenant, admission: { $in: admIds }, status: 'scheduled' }).populate('patient', 'patientId fullName').sort({ scheduledFor: 1 }).limit(20).lean() : Promise.resolve([]),
          admIds.length ? NursingCareTask.find({ ...tenant, admission: { $in: admIds }, status: 'pending' }).populate('patient', 'patientId fullName').sort({ dueAt: 1 }).limit(20).lean() : Promise.resolve([]),
          admIds.length ? InpatientVital.find({ ...tenant, admission: { $in: admIds }, recordedAt: { $gte: sixHoursAgo } }).select('admission isAlert alertReasons recordedAt').lean() : Promise.resolve([]),
          admIds.length ? InpatientNote.find({ ...tenant, admission: { $in: admIds }, noteType: { $in: ['nursing_observation', 'escalation'] } }).populate('patient', 'patientId fullName').populate('author', 'name').sort({ createdAt: -1 }).limit(10).lean() : Promise.resolve([]),
          admIds.length ? TreatmentOrder.find({ ...tenant, admission: { $in: admIds }, status: { $in: ['active', 'amended'] } }).populate('patient', 'patientId fullName').sort({ createdAt: -1 }).limit(15).lean() : Promise.resolve([]),
          NursingHandover.find(tenant).populate('outgoingNurse acknowledgedBy', 'name').sort({ createdAt: -1 }).limit(5).lean(),
        ])
        const recentVitalAdms = new Set(recentVitals.map(v => String(v.admission)))
        const vitalsDueCount = admittedRows.filter(a => !recentVitalAdms.has(String(a._id))).length
        const safetyAlerts = recentVitals.filter(v => v.isAlert).map(v => {
          const adm = admittedRows.find(a => String(a._id) === String(v.admission))
          return { admissionId: adm?.admissionId || '', patientName: adm?.patient?.fullName || '', reasons: v.alertReasons || [], recordedAt: v.recordedAt }
        })
        nursingSummary = {
          assignedPatients: admittedRows.length,
          vitalsDue: vitalsDueCount,
          medicationsDue: upcomingMeds.length,
          pendingTasks: pendingTasksList.length,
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
        labQueueList: testsAllowed ? labQueueRows.map(b => ({ bookingId: b.bookingId, bookingStatus: b.bookingStatus, preferredDate: b.preferredDate, slotStart: b.slotStart || '', patientName: b.patient?.fullName || '', patientId: b.patient?.patientId || '', testCount: (b.items || []).length })) : [],
        partiallyDispensed,
        availableMedicines,
        todayDispensingsCount,
        recentDispensingsList: pharmacyAllowed ? recentDispensingsRows.map(d => ({ receiptNumber: d.receiptNumber, totalAmount: d.totalAmount, createdAt: d.createdAt, patientName: d.patient?.fullName || '', patientId: d.patient?.patientId || '', itemCount: (d.items || []).length })) : [],
        admissionRequestsList: admissionsAllowed ? admissionRequestsRows.map(a => ({ admissionId: a.admissionId, preferredCategory: a.preferredCategory, status: a.status, isEmergency: Boolean(a.isEmergency), patientName: a.patient?.fullName || '', patientId: a.patient?.patientId || '' })) : [],
        dischargeRequestsList: dischargesAllowed ? dischargeRequestsRows.map(d => ({ dischargeId: d.dischargeId, status: d.status, doctorApproval: d.doctorApproval, documentsComplete: Boolean(d.documentsComplete), patientName: d.patient?.fullName || '', patientId: d.patient?.patientId || '' })) : [],
        offlinePaymentsToday: accountsAllowed ? (offlinePaymentsAgg[0]?.total || 0) / 100 : null,
        invoicesCount,
        pendingRefundsCount,
        openPurchaseOrders,
        incomingStockOrders,
        pendingTransfers: inventoryAllowed ? ((medTransfersPending || 0) + (genTransfersPending || 0)) : null,
        recentPurchaseOrders: purchaseAllowed ? recentPurchaseOrderRows.map(po => ({ orderNumber: po.orderNumber, status: po.status, supplierName: po.supplier?.name || '', createdAt: po.createdAt })) : [],
        activeEmployees,
        presentTodayCount,
        pendingLeavesCount,
        upcomingDutiesCount,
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
module.exports = router
