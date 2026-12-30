const { Router } = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const Discharge = require('../models/DischargeRequest')
const Admission = require('../models/Admission')
const Bed = require('../models/Bed')
const Room = require('../models/Room')
const Hospital = require('../models/Hospital')
const Doctor = require('../models/Doctor')
const Patient = require('../models/Patient')
const TestBooking = require('../models/TestBooking')
const Appointment = require('../models/Appointment')
const Payment = require('../models/Payment')
const { protect, requirePermission, requireAnyPermission, requireRoles } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { hospitalFilter, resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { createTextPdf } = require('../utils/pdf')
const { notifyEvent } = require('../services/notifications')

const router = Router()
router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'discharges' }))

function filterFor(req) {
  const filter = hospitalFilter(req, req.query.hospital)
  if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
  return filter
}

function populate(q) {
  return q
    .populate('patient', 'patientId fullName age dateOfBirth gender mobile')
    .populate({
      path: 'admission',
      select: 'admissionId admissionDate diagnosis status preferredCategory billingCategory room bed',
      populate: [
        { path: 'room', select: 'roomNumber category' },
        { path: 'bed', select: 'bedNumber status' },
      ],
    })
    .populate('doctor', 'doctorId fullName')
    .populate('hospital', 'name logoUrl address phone settings.timezone')
}

function appendHistory(record, req, { action, fromStatus = '', toStatus = '', stage = '', note = '' }) {
  if (!Array.isArray(record.workflowHistory)) record.workflowHistory = []
  record.workflowHistory.push({
    action,
    fromStatus: String(fromStatus || ''),
    toStatus: String(toStatus || ''),
    stage: String(stage || ''),
    note: String(note || '').slice(0, 1000),
    actor: req.user?._id || null,
    actorName: req.user?.fullName || req.user?.name || '',
    actorRole: req.user?.role || '',
    at: new Date(),
  })
}

async function initialBilling(admission, dischargeRecordId = null, session = null) {
  const roomQ = admission.room ? Room.findById(admission.room).select('perDayCharge') : null
  if (roomQ && session) roomQ.session(session)
  const room = roomQ ? await roomQ : null
  const now = Date.now()
  const admDate = admission.admissionDate ? new Date(admission.admissionDate) : new Date()
  const days = Math.max(1, Math.ceil((now - admDate.getTime()) / 86400000))
  let roomCharges
  if (admission.bedHistory?.length) {
    roomCharges = admission.bedHistory.reduce((sum, stay) => {
      const start = new Date(stay.startedAt || admDate).getTime()
      const end = new Date(stay.endedAt || now).getTime()
      const stayDays = Math.max(1, Math.ceil((end - start) / 86400000))
      return sum + Math.round((stay.roomRatePaise || 0) * stayDays) / 100
    }, 0)
  } else {
    roomCharges = Math.round((admission.roomRatePaise ?? Math.round((room?.perDayCharge || 0) * 100)) * days) / 100
  }
  const { DispensingEvent } = require('../models/Operations')
  const testQ = TestBooking.find({
    hospital: admission.hospital,
    patient: admission.patient,
    bookingStatus: { $ne: 'cancelled' },
    bookingDate: { $gte: admDate },
  }).select('totalAmount paymentStatus amountPaid')
  if (session) testQ.session(session)
  const testBookings = await testQ
  const testCharges = testBookings.reduce((sum, b) => sum + (b.paymentStatus === 'paid' ? 0 : Math.max(0, b.totalAmount - (b.amountPaid || 0))), 0)

  const pharmQ = DispensingEvent.find({
    hospital: admission.hospital,
    patient: admission.patient,
    admission: admission._id,
    settledByDischarge: null,
    paymentStatus: { $in: ['pending', 'partially_paid'] },
  }).select('totalAmount totalPaise returnedPaise amountPaidPaise').lean()
  if (session) pharmQ.session(session)
  const unpaidPharmacy = await pharmQ
  const pharmacyCharges = unpaidPharmacy.reduce((sum, d) => sum + Math.max(0, (d.totalPaise ? d.totalPaise / 100 : d.totalAmount) - (d.returnedPaise || 0) / 100 - (d.amountPaidPaise || 0) / 100), 0)

  const visitsQ = Appointment.find({
    hospital: admission.hospital,
    patient: admission.patient,
    bookingStatus: 'completed',
    appointmentDate: { $gte: admDate },
  }).populate('doctor', 'consultationFees').select('doctor')
  if (session) visitsQ.session(session)
  const visits = await visitsQ
  const consultationCharges = visits.reduce((sum, a) => sum + (a.doctor?.consultationFees || 0), 0)

  const totalAmount = roomCharges + testCharges + consultationCharges + pharmacyCharges
  const matchOr = [{ serviceType: 'admission', serviceReference: admission._id }]
  if (dischargeRecordId) {
    matchOr.push({ serviceType: 'discharge', serviceReference: dischargeRecordId })
  }
  const capturedQ = Payment.aggregate([
    {
      $match: {
        hospital: admission.hospital,
        patient: admission.patient,
        status: 'captured',
        $or: matchOr,
      },
    },
    { $group: { _id: null, total: { $sum: '$amountPaise' } } },
  ])
  if (session) capturedQ.session(session)
  const captured = await capturedQ
  const amountPaid = Math.min(totalAmount, (captured[0]?.total || 0) / 100)
  const pendingAmount = Math.max(0, totalAmount - amountPaid)
  return {
    roomCharges,
    occupiedDays: days,
    testCharges,
    consultationCharges,
    pharmacyCharges,
    otherCharges: 0,
    discounts: 0,
    totalAmount,
    amountPaid,
    pendingAmount,
    paymentStatus: amountPaid === 0 ? 'pending' : pendingAmount === 0 ? 'paid' : 'partially_paid',
  }
}

async function computeLiveDischargeBilling(record, admission, session = null) {
  const baseBilling = await initialBilling(admission, record?._id || null, session)
  const existingBilling = record?.billing?.toObject ? record.billing.toObject() : (record?.billing || {})
  const otherCharges = Number(existingBilling.otherCharges || 0)
  const discounts = Number(existingBilling.discounts || 0)
  const totalAmount = Math.max(
    0,
    Math.round(
      (Number(baseBilling.roomCharges || 0) +
        Number(baseBilling.testCharges || 0) +
        Number(baseBilling.consultationCharges || 0) +
        Number(baseBilling.pharmacyCharges || 0) +
        otherCharges -
        discounts) * 100
    ) / 100
  )

  const matchOr = [{ serviceType: 'admission', serviceReference: admission._id }]
  if (record?._id) matchOr.push({ serviceType: 'discharge', serviceReference: record._id })
  const capturedQ = Payment.aggregate([
    {
      $match: {
        hospital: admission.hospital,
        patient: admission.patient,
        status: 'captured',
        $or: matchOr,
      },
    },
    { $group: { _id: null, total: { $sum: '$amountPaise' } } },
  ])
  if (session) capturedQ.session(session)
  const captured = await capturedQ
  const amountPaid = Math.min(totalAmount, Math.round(((captured[0]?.total || 0) / 100) * 100) / 100)
  const pendingAmount = Math.max(0, Math.round((totalAmount - amountPaid) * 100) / 100)
  const paymentStatus = pendingAmount === 0 ? 'paid' : (amountPaid > 0 ? 'partially_paid' : 'pending')

  return {
    ...existingBilling,
    ...baseBilling,
    otherCharges,
    discounts,
    totalAmount,
    amountPaid,
    pendingAmount,
    paymentStatus,
  }
}

function resolveHospitalDischargeMode(hospital) {
  const explicit = hospital?.settings?.dischargeMode
  if (explicit === 'advanced' || explicit === 'simple') return explicit
  return hospital?.settings?.requireDepartmentClearances ? 'advanced' : 'simple'
}

async function initialClearances(admission, billing, hospital = null) {
  const mode = resolveHospitalDischargeMode(hospital)
  if (mode === 'simple') {
    const simpleNote = 'Not required by Simple Discharge policy'
    return {
      nursing: { status: 'not_applicable', notes: simpleNote },
      pharmacy: { status: 'not_applicable', notes: simpleNote },
      billing: { status: Number(billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending', notes: '' },
      insurance: { status: 'not_applicable', notes: simpleNote },
      handover: { status: 'not_applicable', notes: simpleNote },
    }
  }
  const { DispensingEvent } = require('../models/Operations')
  const hasUnpaidPharmacy = await DispensingEvent.exists({
    hospital: admission.hospital,
    patient: admission.patient,
    admission: admission._id,
    settledByDischarge: null,
    paymentStatus: { $in: ['pending', 'partially_paid'] },
  })
  let hasInsurance = ['health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored'].includes(admission.billingCategory)
  if (!hasInsurance) {
    try {
      const InsuranceClaim = require('../models/InsuranceClaim')
      hasInsurance = Boolean(await InsuranceClaim.exists({ hospital: admission.hospital, admission: admission._id }))
    } catch {
      hasInsurance = false
    }
  }
  return {
    nursing: { status: 'pending', notes: '' },
    pharmacy: { status: hasUnpaidPharmacy ? 'pending' : 'not_applicable', notes: '' },
    billing: { status: Number(billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending', notes: '' },
    insurance: { status: hasInsurance ? 'pending' : 'not_applicable', notes: '' },
    handover: { status: 'pending', notes: '' },
  }
}

function getPendingClearances(d) {
  const c = d.clearances || {}
  const pending = []
  if (d.doctorApproval === 'pending') pending.push('clinical')
  if ((c.nursing?.status || 'pending') === 'pending') pending.push('nursing')
  if (c.pharmacy?.status === 'pending') pending.push('pharmacy')
  const billingStatus = c.billing?.status || (Number(d.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending')
  if (billingStatus === 'pending') pending.push('billing')
  if (c.insurance?.status === 'pending') pending.push('insurance')
  if (!d.documentsComplete && !d.isFinalizedSummary) pending.push('summary')
  if ((c.handover?.status || 'pending') === 'pending') pending.push('handover')
  return pending
}

function isSameDayInTz(date, tz = 'Asia/Kolkata') {
  if (!date) return false
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    return fmt.format(new Date(date)) === fmt.format(new Date())
  } catch {
    return new Date(date).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10)
  }
}

function matchesQueue(d, queueKey, tz, policySettings = {}) {
  if (!queueKey || queueKey === 'all') return true
  const pending = getPendingClearances(d)
  const deptPending = pending.some((k) => ['nursing', 'pharmacy', 'billing', 'insurance', 'handover'].includes(k))
  switch (queueKey) {
    case 'requested':
      return d.status === 'requested'
    case 'clinical_pending':
    case 'awaitingApproval':
      return d.status === 'requested' && d.doctorApproval === 'pending'
    case 'clearance_pending':
    case 'billingPending':
      return !['completed', 'rejected', 'cancelled', 'on_hold'].includes(d.status) && deptPending
    case 'summary_pending':
      return d.status === 'approved' && d.doctorApproval === 'approved' && !d.documentsComplete && !d.isFinalizedSummary
    case 'ready': {
      if (!(d.status === 'approved' && d.doctorApproval === 'approved' && Boolean(d.documentsComplete))) return false
      const c = d.clearances || {}
      const requireDepts = policySettings.dischargeMode === 'advanced' || Boolean(policySettings.requireDepartmentClearances)
      if (requireDepts) {
        const hasPendingDept = ['nursing', 'pharmacy', 'insurance', 'handover'].some((k) => (c[k]?.status || 'pending') === 'pending')
        if (hasPendingDept) return false
      }
      const requireBilling = policySettings.requireBillingClearance !== false
      if (requireBilling) {
        const pendingAmt = Number(d.billing?.pendingAmount || 0)
        const billSt = c.billing?.status || (pendingAmt === 0 ? 'cleared' : 'pending')
        if (pendingAmt > 0 && billSt !== 'exceptional_override') return false
      }
      return true
    }
    case 'on_hold':
      return d.status === 'on_hold'
    case 'discharged_today':
      return d.status === 'completed' && isSameDayInTz(d.dischargedAt, tz)
    case 'completed':
      return d.status === 'completed'
    case 'cancelled':
      return d.status === 'cancelled'
    case 'rejected':
      return d.status === 'rejected'
    default:
      return true
  }
}

function hasPerm(user, perm) {
  return Array.isArray(user?.permissions) && (user.permissions.includes('*') || user.permissions.includes(perm))
}

function canUpdateDepartment(user, dept) {
  const role = user.role
  if (['super_admin', 'hospital_admin'].includes(role)) return true
  if (dept === 'nursing' || dept === 'handover') {
    return ['nursing_staff', 'ward_manager', 'doctor'].includes(role) || hasPerm(user, 'nursing:handover') || hasPerm(user, 'nursing:manage')
  }
  if (dept === 'pharmacy') {
    return role === 'pharmacist' || hasPerm(user, 'pharmacy:dispense') || hasPerm(user, 'pharmacy:manage')
  }
  if (dept === 'billing') {
    return role === 'accountant' || hasPerm(user, 'accounts:edit')
  }
  if (dept === 'insurance') {
    return role === 'accountant' || hasPerm(user, 'insurance:claims') || hasPerm(user, 'insurance:adjudicate') || hasPerm(user, 'insurance:manage')
  }
  return false
}

async function revalidateClearancesForRecord(record, session = null) {
  if (!record || !['requested', 'approved', 'on_hold'].includes(record.status)) return false
  let changed = false
  if (!record.clearances) record.clearances = {}

  const { DispensingEvent } = require('../models/Operations')
  const unpaidPharmQ = DispensingEvent.exists({
    hospital: record.hospital,
    patient: record.patient,
    admission: record.admission,
    settledByDischarge: null,
    paymentStatus: { $in: ['pending', 'partially_paid'] },
  })
  if (session) unpaidPharmQ.session(session)
  const hasUnpaidPharm = Boolean(await unpaidPharmQ)

  const curPharm = record.clearances.pharmacy?.status || 'not_applicable'
  if (curPharm !== 'exceptional_override') {
    if (hasUnpaidPharm && curPharm === 'not_applicable') {
      record.clearances.pharmacy = { ...(record.clearances.pharmacy || {}), status: 'pending', updatedAt: new Date(), notes: 'Unpaid pharmacy dispensing detected' }
      changed = true
    } else if (!hasUnpaidPharm && curPharm === 'pending') {
      record.clearances.pharmacy = { ...(record.clearances.pharmacy || {}), status: 'cleared', updatedAt: new Date(), notes: 'Pharmacy dues settled' }
      changed = true
    }
  }

  const capturedQ = Payment.aggregate([
    {
      $match: {
        hospital: record.hospital,
        patient: record.patient,
        status: 'captured',
        $or: [
          { serviceType: 'discharge', serviceReference: record._id },
          { serviceType: 'admission', serviceReference: record.admission },
        ],
      },
    },
    { $group: { _id: null, total: { $sum: '$amountPaise' } } },
  ])
  if (session) capturedQ.session(session)
  const captured = await capturedQ
  const totalAmount = Number(record.billing?.totalAmount || 0)
  const amountPaid = Math.min(totalAmount, (captured[0]?.total || 0) / 100)
  const pendingAmount = Math.max(0, totalAmount - amountPaid)
  const paymentStatus = amountPaid === 0 ? 'pending' : pendingAmount === 0 ? 'paid' : 'partially_paid'
  if (record.billing && (record.billing.amountPaid !== amountPaid || record.billing.pendingAmount !== pendingAmount || record.billing.paymentStatus !== paymentStatus)) {
    record.billing.amountPaid = amountPaid
    record.billing.pendingAmount = pendingAmount
    record.billing.paymentStatus = paymentStatus
    changed = true
  }
  const curBill = record.clearances.billing?.status || 'pending'
  if (curBill !== 'exceptional_override') {
    if (pendingAmount === 0 && curBill === 'pending') {
      record.clearances.billing = { ...(record.clearances.billing || {}), status: 'cleared', updatedAt: new Date(), notes: 'Payment reconciled' }
      changed = true
    } else if (pendingAmount > 0 && curBill === 'cleared') {
      record.clearances.billing = { ...(record.clearances.billing || {}), status: 'pending', updatedAt: new Date(), notes: 'Outstanding balance detected' }
      changed = true
    }
  }

  try {
    const InsuranceClaim = require('../models/InsuranceClaim')
    const claimsQ = InsuranceClaim.find({ hospital: record.hospital, admission: record.admission }).select('status').lean()
    if (session) claimsQ.session(session)
    const claims = await claimsQ
    const curIns = record.clearances.insurance?.status || 'not_applicable'
    if (claims.length && curIns !== 'exceptional_override') {
      const hasOpenClaim = claims.some((c) => !['approved', 'settled', 'closed', 'rejected', 'cancelled'].includes(c.status))
      const hasSettledClaim = claims.some((c) => ['approved', 'settled', 'closed'].includes(c.status))
      if (hasOpenClaim && curIns === 'not_applicable') {
        record.clearances.insurance = { ...(record.clearances.insurance || {}), status: 'pending', updatedAt: new Date(), notes: 'Active insurance claim pending' }
        changed = true
      } else if (!hasOpenClaim && hasSettledClaim && curIns === 'pending') {
        record.clearances.insurance = { ...(record.clearances.insurance || {}), status: 'cleared', updatedAt: new Date(), notes: 'Insurance claim settled' }
        changed = true
      }
    }
  } catch {
    // InsuranceClaim model optional
  }

  return changed
}

function matchesRoleQueue(d, role) {
  if (!d || ['completed', 'cancelled', 'rejected'].includes(d.status)) return false
  if (role === 'doctor') {
    return d.doctorApproval === 'pending' || (d.status === 'approved' && !d.documentsComplete && !d.isFinalizedSummary)
  }
  if (role === 'nursing_staff' || role === 'ward_manager') {
    return (d.clearances?.nursing?.status || 'pending') === 'pending' || (d.clearances?.handover?.status || 'pending') === 'pending'
  }
  if (role === 'pharmacist') {
    return d.clearances?.pharmacy?.status === 'pending'
  }
  if (role === 'accountant') {
    const billPending = (d.clearances?.billing?.status || (Number(d.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending')) === 'pending'
    return billPending || d.clearances?.insurance?.status === 'pending'
  }
  return true
}

router.get(
  '/',
  requireAnyPermission('discharges:view', 'nursing:handover', 'nursing:manage', 'pharmacy:dispense', 'accounts:view', 'insurance:claims'),
  async (req, res, next) => {
    try {
      if (req.user.role === 'super_admin' && req.query.hospital && !mongoose.isValidObjectId(req.query.hospital)) {
        return res.status(400).json({ success: false, message: 'Invalid hospital id' })
      }
      const filter = filterFor(req)
      if (['requested', 'approved', 'on_hold', 'cancelled', 'rejected', 'completed'].includes(req.query.status)) {
        filter.status = req.query.status
      }
      const sortOrder = req.query.sort === 'oldest' || req.query.sort === 'waiting_desc' ? { createdAt: 1 } : { createdAt: -1 }
      const allItems = await populate(Discharge.find(filter).sort(sortOrder).limit(500)).lean()
      const openAdmissionIds = allItems
        .filter((d) => ['requested', 'approved', 'on_hold'].includes(d.status) && d.admission?._id)
        .map((d) => d.admission._id)
      if (openAdmissionIds.length) {
        const openAdmissions = await Admission.find({ _id: { $in: openAdmissionIds } }).lean()
        const admMap = new Map(openAdmissions.map((a) => [String(a._id), a]))
        await Promise.all(
          allItems.map(async (d) => {
            if (!['requested', 'approved', 'on_hold'].includes(d.status) || !d.admission?._id) return
            const adm = admMap.get(String(d.admission._id))
            if (!adm) return
            d.billing = await computeLiveDischargeBilling(d, adm)
            if (d.clearances?.billing?.status !== 'exceptional_override') {
              d.clearances = {
                ...(d.clearances || {}),
                billing: {
                  ...(d.clearances?.billing || {}),
                  status: Number(d.billing.pendingAmount || 0) === 0 ? 'cleared' : 'pending',
                },
              }
            }
          })
        )
      }
      const policyHospitalId = filter.hospital || allItems[0]?.hospital?._id || allItems[0]?.hospital || null
      const policyHospital = policyHospitalId
        ? await Hospital.findById(policyHospitalId).select('settings.timezone settings.dischargeMode settings.requireDepartmentClearances settings.requireBillingClearance settings.allowBillingOverride').lean()
        : null
      const policySettings = policyHospital?.settings || allItems[0]?.hospital?.settings || {}
      const tz = policySettings.timezone || 'Asia/Kolkata'

      const summary = {
        requested: 0,
        clinicalPending: 0,
        clearancePending: 0,
        summaryPending: 0,
        ready: 0,
        onHold: 0,
        dischargedToday: 0,
        completed: 0,
        all: allItems.length,
      }
      for (const d of allItems) {
        if (matchesQueue(d, 'requested', tz, policySettings)) summary.requested += 1
        if (matchesQueue(d, 'clinical_pending', tz, policySettings)) summary.clinicalPending += 1
        if (matchesQueue(d, 'clearance_pending', tz, policySettings)) summary.clearancePending += 1
        if (matchesQueue(d, 'summary_pending', tz, policySettings)) summary.summaryPending += 1
        if (matchesQueue(d, 'ready', tz, policySettings)) summary.ready += 1
        if (matchesQueue(d, 'on_hold', tz, policySettings)) summary.onHold += 1
        if (matchesQueue(d, 'discharged_today', tz, policySettings)) summary.dischargedToday += 1
        if (d.status === 'completed') summary.completed += 1
      }

      const term = String(req.query.search || '').trim().toLowerCase()
      const queueKey = String(req.query.queue || 'all')
      const myQueueOnly = String(req.query.myQueue || '').toLowerCase() === 'true'
      const filtered = allItems.filter((d) => {
        if (myQueueOnly && !matchesRoleQueue(d, req.user.role)) return false
        if (!matchesQueue(d, queueKey, tz, policySettings)) return false
        if (!term) return true
        const hay = [
          d.dischargeId,
          d.admission?.admissionId,
          d.patient?.patientId,
          d.patient?.fullName,
          d.doctor?.fullName,
          d.admission?.bed?.bedNumber,
          d.admission?.room?.roomNumber,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        return hay.includes(term)
      })

      const page = Math.max(1, Number(req.query.page || 1))
      const limit = Math.max(1, Math.min(200, Number(req.query.limit || 100)))
      const total = filtered.length
      const paged = filtered.slice((page - 1) * limit, page * limit)

      return res.json({
        success: true,
        data: {
          discharges: paged,
          summary,
          dischargePolicy: {
            dischargeMode: resolveHospitalDischargeMode({ settings: policySettings }),
            requireDepartmentClearances: Boolean(policySettings.requireDepartmentClearances),
            requireBillingClearance: policySettings.requireBillingClearance !== false,
            allowBillingOverride: Boolean(policySettings.allowBillingOverride),
          },
          pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
        },
      })
    } catch (e) {
      return next(e)
    }
  }
)

router.post(
  '/',
  requirePermission('discharges:create'),
  [
    body('admissionId').trim().isLength({ min: 5, max: 40 }),
    body('proposedDate').isISO8601().toDate(),
    body('reason').trim().isLength({ min: 3, max: 1000 }),
    body('notes').optional().trim().isLength({ max: 3000 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Enter valid discharge request details' })
      }
      const scope = await resolveHospital(req, req.body.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const admission = await Admission.findOne({
        admissionId: req.body.admissionId.toUpperCase(),
        hospital: scope.hospitalId,
        status: 'admitted',
      })
      if (!admission) return res.status(404).json({ success: false, message: 'Admitted patient not found' })
      if (req.user.role === 'doctor' && String(admission.assignedDoctor) !== String(req.user.doctorProfileId)) {
        return res.status(404).json({ success: false, message: 'Admitted patient not assigned to this doctor' })
      }
      const doctor = admission.assignedDoctor ? await Doctor.findById(admission.assignedDoctor) : null
      if (!doctor) {
        return res.status(409).json({ success: false, message: 'Assign an attending doctor before initiating discharge' })
      }

      const existing = await Discharge.findOne({ hospital: scope.hospitalId, admission: admission._id })
      if (existing && !['cancelled', 'rejected'].includes(existing.status)) {
        return res.status(409).json({ success: false, message: 'A discharge request already exists for this admission' })
      }

      const hospital = await Hospital.findById(scope.hospitalId).select('settings.dischargeMode settings.requireDepartmentClearances').lean()
      const billing = await initialBilling(admission)
      const clearances = await initialClearances(admission, billing, hospital)

      let record
      if (existing && ['cancelled', 'rejected'].includes(existing.status)) {
        existing.doctor = doctor._id
        existing.proposedDate = req.body.proposedDate
        existing.reason = req.body.reason
        existing.notes = req.body.notes || ''
        existing.doctorApproval = 'pending'
        existing.doctorApprovedAt = null
        existing.doctorNotes = ''
        existing.documentsComplete = false
        existing.isFinalizedSummary = false
        existing.status = 'requested'
        existing.previousStatus = null
        existing.holdReason = ''
        existing.holdBy = null
        existing.holdAt = null
        existing.cancelReason = ''
        existing.cancelledBy = null
        existing.cancelledAt = null
        existing.billing = billing
        existing.clearances = clearances
        existing.bedReleaseStatus = 'pending'
        existing.initiatedBy = req.user._id
        appendHistory(existing, req, {
          action: 'discharge.reinitiated',
          fromStatus: existing.status,
          toStatus: 'requested',
          stage: 'initiation',
          note: req.body.reason,
        })
        await existing.save()
        record = existing
      } else {
        record = await Discharge.create({
          dischargeId: await nextIdentifier('DIS'),
          hospital: scope.hospitalId,
          admission: admission._id,
          patient: admission.patient,
          doctor: doctor._id,
          proposedDate: req.body.proposedDate,
          reason: req.body.reason,
          notes: req.body.notes || '',
          billing,
          clearances,
          bedReleaseStatus: 'pending',
          workflowHistory: [{
            action: 'discharge.requested',
            fromStatus: '',
            toStatus: 'requested',
            stage: 'initiation',
            note: req.body.reason,
            actor: req.user._id,
            actorName: req.user.fullName || req.user.name || '',
            actorRole: req.user.role || '',
            at: new Date(),
          }],
          initiatedBy: req.user._id,
        })
      }

      await recordAudit(req, {
        action: 'discharge.request',
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: record._id,
      })
      void notifyEvent({
        hospitalId: record.hospital,
        patientId: record.patient,
        eventType: 'discharge_status_update',
        idempotencyKey: `discharge:${record._id}:requested:${record.workflowHistory.length}`,
        variables: { serviceName: record.dischargeId, status: 'requested' },
      })
      return res.status(201).json({ success: true, data: { discharge: record } })
    } catch (e) {
      if (e.code === 11000) {
        return res.status(409).json({ success: false, message: 'A discharge request already exists for this admission' })
      }
      return next(e)
    }
  }
)

router.get(
  '/:id',
  requireAnyPermission('discharges:view', 'nursing:handover', 'nursing:manage', 'pharmacy:dispense', 'accounts:view', 'insurance:claims'),
  async (req, res, next) => {
    try {
      const raw = await Discharge.findOne({ dischargeId: String(req.params.id).toUpperCase(), ...filterFor(req) })
      if (!raw) return res.status(404).json({ success: false, message: 'Discharge request not found' })
      if (await revalidateClearancesForRecord(raw)) {
        await raw.save()
      }
      const record = await populate(Discharge.findById(raw._id))
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/doctor-approval',
  requireAnyPermission('discharges:approve', 'discharges:edit'),
  requireRoles('doctor'),
  [
    body('decision').isIn(['approved', 'rejected']),
    body('doctorNotes').optional().trim().isLength({ max: 2000 }),
    body('dischargeInstructions').optional().trim().isLength({ max: 3000 }),
    body('followUpRecommendations').optional().trim().isLength({ max: 2000 }),
  ],
  async (req, res, next) => {
    try {
      if (!req.user.doctorProfileId || !validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid discharge decision' })
      }
      const record = await Discharge.findOne({
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: req.user.hospital._id,
        doctor: req.user.doctorProfileId,
        status: 'requested',
      })
      if (!record) return res.status(404).json({ success: false, message: 'Assigned discharge request not found' })
      const prevStatus = record.status
      record.doctorApproval = req.body.decision
      record.doctorApprovedAt = new Date()
      record.doctorNotes = req.body.doctorNotes || ''
      record.dischargeInstructions = req.body.dischargeInstructions || ''
      record.followUpRecommendations = req.body.followUpRecommendations || ''
      record.status = req.body.decision
      appendHistory(record, req, {
        action: `discharge.doctor_${req.body.decision}`,
        fromStatus: prevStatus,
        toStatus: req.body.decision,
        stage: 'clinical_approval',
        note: req.body.doctorNotes || '',
      })
      await record.save()
      await recordAudit(req, {
        action: `discharge.doctor_${req.body.decision}`,
        hospital: record.hospital,
        resource: 'DischargeRequest',
        resourceId: record._id,
      })
      void notifyEvent({
        hospitalId: record.hospital,
        patientId: record.patient,
        eventType: 'discharge_status_update',
        idempotencyKey: `discharge:${record._id}:${req.body.decision}`,
        variables: { serviceName: record.dischargeId, status: req.body.decision },
      })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/clearance',
  requireAnyPermission('discharges:edit', 'discharges:manage', 'nursing:handover', 'nursing:manage', 'pharmacy:dispense', 'pharmacy:manage', 'accounts:edit', 'insurance:claims', 'insurance:adjudicate', 'insurance:manage'),
  [
    body('department').isIn(['nursing', 'pharmacy', 'billing', 'insurance', 'handover']),
    body('status').isIn(['pending', 'cleared', 'not_applicable']),
    body('notes').optional().trim().isLength({ max: 500 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid clearance update payload' })
      }
      const dept = req.body.department
      if (!canUpdateDepartment(req.user, dept)) {
        return res.status(403).json({ success: false, message: `Not authorized to update ${dept} clearance` })
      }
      const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const record = await Discharge.findOne({
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: scope.hospitalId,
        status: { $in: ['requested', 'approved', 'on_hold'] },
      })
      if (!record) return res.status(404).json({ success: false, message: 'Open discharge request not found' })
      if (!record.clearances) record.clearances = {}
      record.clearances[dept] = {
        status: req.body.status,
        updatedBy: req.user._id,
        updatedAt: new Date(),
        notes: req.body.notes || '',
      }
      appendHistory(record, req, {
        action: `discharge.clearance.${dept}`,
        fromStatus: record.status,
        toStatus: record.status,
        stage: dept,
        note: `${dept}: ${req.body.status}${req.body.notes ? ` (${req.body.notes})` : ''}`,
      })
      await record.save()
      await recordAudit(req, {
        action: `discharge.clearance.${dept}`,
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: record._id,
        details: { department: dept, status: req.body.status, notes: req.body.notes || '' },
      })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/override',
  requireAnyPermission('discharges:manage', 'discharges:edit'),
  requireRoles('super_admin', 'hospital_admin', 'accountant'),
  [
    body('department').isString().trim().isLength({ min: 2, max: 30 }),
    body('reason').trim().isLength({ min: 5, max: 500 }),
    body('medicallyNecessary').optional().isBoolean(),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Provide a valid department and override reason (min 5 characters)' })
      }
      const dept = String(req.body.department).trim().toLowerCase()
      if (dept === 'clinical' || dept === 'doctor') {
        return res.status(403).json({ success: false, message: 'Clinical authorization cannot be overridden; attending doctor approval is mandatory' })
      }
      if (!['nursing', 'pharmacy', 'billing', 'insurance', 'handover'].includes(dept)) {
        return res.status(400).json({ success: false, message: 'Unsupported clearance department for override' })
      }
      if (req.user.role === 'accountant' && !['billing', 'insurance'].includes(dept)) {
        return res.status(403).json({ success: false, message: 'Accountant can only authorize billing or insurance overrides' })
      }
      const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const record = await Discharge.findOne({
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: scope.hospitalId,
        status: { $in: ['requested', 'approved', 'on_hold'] },
      })
      if (!record) return res.status(404).json({ success: false, message: 'Open discharge request not found' })
      if (!record.clearances) record.clearances = {}
      const reason = req.body.reason.trim()
      const now = new Date()
      record.clearances[dept] = {
        status: 'exceptional_override',
        updatedBy: req.user._id,
        updatedAt: now,
        notes: reason,
        overrideBy: req.user._id,
        overrideAt: now,
        overrideReason: reason,
      }
      if (req.body.medicallyNecessary === true) record.medicallyNecessary = true
      if (dept === 'billing') {
        record.billing.billingOverrideReason = reason
        record.billing.billingOverrideBy = req.user._id
        record.billing.billingOverrideAt = now
      }
      appendHistory(record, req, {
        action: `discharge.clearance.${dept}.override`,
        fromStatus: record.status,
        toStatus: record.status,
        stage: dept,
        note: `Exceptional override (${dept}): ${reason}`,
      })
      await record.save()
      await recordAudit(req, {
        action: `discharge.clearance.${dept}.override`,
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: record._id,
        details: { department: dept, reason, medicallyNecessary: Boolean(req.body.medicallyNecessary) },
      })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/hold',
  requireAnyPermission('discharges:edit', 'discharges:manage', 'discharges:approve'),
  [body('reason').trim().isLength({ min: 3, max: 1000 })],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Provide a reason (min 3 characters) to place discharge on hold' })
      }
      const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const filter = {
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: scope.hospitalId,
        status: { $in: ['requested', 'approved'] },
      }
      if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
      const record = await Discharge.findOne(filter)
      if (!record) return res.status(404).json({ success: false, message: 'Active discharge request not found' })
      const prevStatus = record.status
      record.previousStatus = prevStatus
      record.status = 'on_hold'
      record.holdReason = req.body.reason.trim()
      record.holdBy = req.user._id
      record.holdAt = new Date()
      appendHistory(record, req, {
        action: 'discharge.hold',
        fromStatus: prevStatus,
        toStatus: 'on_hold',
        stage: 'hold',
        note: record.holdReason,
      })
      await record.save()
      await recordAudit(req, {
        action: 'discharge.hold',
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: record._id,
        details: { reason: record.holdReason },
      })
      void notifyEvent({
        hospitalId: record.hospital,
        patientId: record.patient,
        eventType: 'discharge_status_update',
        idempotencyKey: `discharge:${record._id}:on_hold:${record.workflowHistory.length}`,
        variables: { serviceName: record.dischargeId, status: 'on_hold' },
      })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/resume',
  requireAnyPermission('discharges:edit', 'discharges:manage', 'discharges:approve'),
  [body('note').optional().trim().isLength({ max: 500 })],
  async (req, res, next) => {
    try {
      const scope = await resolveHospital(req, req.body?.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const filter = {
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: scope.hospitalId,
        status: 'on_hold',
      }
      if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
      const record = await Discharge.findOne(filter)
      if (!record) return res.status(404).json({ success: false, message: 'On-hold discharge request not found' })
      const targetStatus = record.previousStatus || (record.doctorApproval === 'approved' ? 'approved' : 'requested')
      record.status = targetStatus
      record.previousStatus = null
      appendHistory(record, req, {
        action: 'discharge.resume',
        fromStatus: 'on_hold',
        toStatus: targetStatus,
        stage: 'resume',
        note: req.body?.note || 'Workflow resumed',
      })
      await record.save()
      await recordAudit(req, {
        action: 'discharge.resume',
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: record._id,
        details: { restoredStatus: targetStatus },
      })
      void notifyEvent({
        hospitalId: record.hospital,
        patientId: record.patient,
        eventType: 'discharge_status_update',
        idempotencyKey: `discharge:${record._id}:resumed:${record.workflowHistory.length}`,
        variables: { serviceName: record.dischargeId, status: targetStatus },
      })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/cancel',
  requireAnyPermission('discharges:edit', 'discharges:manage', 'discharges:create'),
  [body('reason').trim().isLength({ min: 3, max: 1000 })],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Cancellation reason (min 3 characters) is required' })
      }
      const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const filter = {
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: scope.hospitalId,
        status: { $in: ['requested', 'approved', 'on_hold'] },
      }
      if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId || null
      const record = await Discharge.findOne(filter)
      if (!record) return res.status(404).json({ success: false, message: 'Cancellable discharge request not found' })
      const prevStatus = record.status
      record.status = 'cancelled'
      record.cancelReason = req.body.reason.trim()
      record.cancelledBy = req.user._id
      record.cancelledAt = new Date()
      appendHistory(record, req, {
        action: 'discharge.cancel',
        fromStatus: prevStatus,
        toStatus: 'cancelled',
        stage: 'cancellation',
        note: record.cancelReason,
      })
      await record.save()
      await recordAudit(req, {
        action: 'discharge.cancel',
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: record._id,
        details: { reason: record.cancelReason },
      })
      void notifyEvent({
        hospitalId: record.hospital,
        patientId: record.patient,
        eventType: 'discharge_status_update',
        idempotencyKey: `discharge:${record._id}:cancelled`,
        variables: { serviceName: record.dischargeId, status: 'cancelled' },
      })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/billing',
  requirePermission('accounts:edit'),
  requireRoles('super_admin', 'hospital_admin', 'accountant'),
  [
    body('otherCharges').optional().isFloat({ min: 0, max: 100000000 }).toFloat(),
    body('discounts').optional().isFloat({ min: 0, max: 100000000 }).toFloat(),
    body('amountPaid').optional().isFloat({ min: 0, max: 100000000 }).toFloat(),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid billing values' })
      const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const record = await Discharge.findOne({
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: scope.hospitalId,
        status: { $in: ['requested', 'approved', 'on_hold'] },
      })
      if (!record) return res.status(404).json({ success: false, message: 'Open discharge request not found' })
      if (req.body.otherCharges !== undefined) record.billing.otherCharges = req.body.otherCharges
      if (req.body.discounts !== undefined) record.billing.discounts = req.body.discounts
      const b = record.billing
      b.totalAmount = Math.max(0, b.roomCharges + b.testCharges + b.consultationCharges + (b.pharmacyCharges || 0) + b.otherCharges - b.discounts)
      const captured = await Payment.aggregate([
        {
          $match: {
            hospital: record.hospital,
            patient: record.patient,
            status: 'captured',
            $or: [
              { serviceType: 'discharge', serviceReference: record._id },
              { serviceType: 'admission', serviceReference: record.admission },
            ],
          },
        },
        { $group: { _id: null, total: { $sum: '$amountPaise' } } },
      ])
      b.amountPaid = Math.min(b.totalAmount, (captured[0]?.total || 0) / 100)
      if (b.amountPaid > b.totalAmount) return res.status(400).json({ success: false, message: 'Amount paid cannot exceed the total bill' })
      b.pendingAmount = Math.max(0, b.totalAmount - b.amountPaid)
      b.paymentStatus = b.amountPaid === 0 ? 'pending' : b.pendingAmount === 0 ? 'paid' : 'partially_paid'
      if (!record.clearances) record.clearances = {}
      if (b.pendingAmount === 0) {
        record.clearances.billing = {
          status: 'cleared',
          updatedBy: req.user._id,
          updatedAt: new Date(),
          notes: 'Full payment reconciled',
        }
      }
      appendHistory(record, req, {
        action: 'discharge.billing.update',
        fromStatus: record.status,
        toStatus: record.status,
        stage: 'billing',
        note: `Total: ${b.totalAmount}, Paid: ${b.amountPaid}, Pending: ${b.pendingAmount}`,
      })
      await record.save()
      await recordAudit(req, { action: 'discharge.billing.update', hospital: scope.hospitalId, resource: 'DischargeRequest', resourceId: record._id })
      return res.json({ success: true, data: { billing: b, paymentStatus: b.paymentStatus } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/documentation',
  requirePermission('discharges:edit'),
  requireRoles('super_admin', 'hospital_admin', 'doctor'),
  [
    body('documentsComplete').isBoolean().toBoolean(),
    body('treatmentsSummary').optional().trim().isLength({ max: 3000 }),
    body('medicationInstructions').optional().trim().isLength({ max: 3000 }),
    body('procedures').optional().trim().isLength({ max: 2000 }),
    body('conditionAtDischarge').optional().trim().isLength({ max: 500 }),
    body('clinicalPrecautions').optional().trim().isLength({ max: 2000 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid discharge documentation' })
      const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const filter = { dischargeId: String(req.params.id).toUpperCase(), hospital: scope.hospitalId, status: 'approved' }
      if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId
      const record = await Discharge.findOne(filter)
      if (!record) return res.status(404).json({ success: false, message: 'Doctor-approved discharge request not found' })
      if (record.isFinalizedSummary) {
        return res.status(409).json({ success: false, message: 'Finalized discharge summary cannot be overwritten; use amendment endpoint' })
      }
      record.documentsComplete = req.body.documentsComplete
      if (req.body.treatmentsSummary !== undefined) record.treatmentsSummary = req.body.treatmentsSummary
      if (req.body.medicationInstructions !== undefined) record.medicationInstructions = req.body.medicationInstructions
      if (req.body.procedures !== undefined) record.procedures = req.body.procedures
      if (req.body.conditionAtDischarge !== undefined) record.conditionAtDischarge = req.body.conditionAtDischarge
      if (req.body.clinicalPrecautions !== undefined) record.clinicalPrecautions = req.body.clinicalPrecautions
      if (Array.isArray(req.body.dischargeMedications)) record.dischargeMedications = req.body.dischargeMedications.slice(0, 30)
      if (req.body.isFinalizedSummary === true && req.user.role === 'doctor') record.isFinalizedSummary = true
      appendHistory(record, req, {
        action: 'discharge.documentation.update',
        fromStatus: record.status,
        toStatus: record.status,
        stage: 'discharge_summary',
        note: req.body.documentsComplete ? 'Documentation marked complete' : 'Documentation updated',
      })
      await record.save()
      await recordAudit(req, { action: 'discharge.documentation.update', hospital: scope.hospitalId, resource: 'DischargeRequest', resourceId: record._id })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.patch(
  '/:id/complete',
  requirePermission('discharges:manage'),
  requireRoles('super_admin', 'hospital_admin'),
  async (req, res, next) => {
    const session = await mongoose.startSession()
    let completed
    let overrideReason = ''
    try {
      const scope = await resolveHospital(req, req.body?.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const hospital = await Hospital.findById(scope.hospitalId).select('settings.bedReleaseStatus settings.requireBillingClearance settings.allowBillingOverride settings.requireDepartmentClearances')
      const bedStatus = hospital?.settings?.bedReleaseStatus === 'available' ? 'available' : 'cleaning'

      await session.withTransaction(async () => {
        const record = await Discharge.findOne({
          dischargeId: String(req.params.id).toUpperCase(),
          hospital: scope.hospitalId,
          status: 'approved',
        }).session(session)
        if (!record) throw Object.assign(new Error('Approved discharge request not found'), { status: 404 })
        if (record.doctorApproval !== 'approved') throw Object.assign(new Error('Attending doctor approval is required'), { status: 409 })
        if (!record.documentsComplete) throw Object.assign(new Error('Complete required discharge documentation first'), { status: 409 })

        await revalidateClearancesForRecord(record, session)

        const enforceDepts = Boolean(hospital?.settings?.requireDepartmentClearances || req.body?.enforceClearances === true)
        if (enforceDepts) {
          const c = record.clearances || {}
          const pendingDepts = ['nursing', 'pharmacy', 'insurance', 'handover'].filter((d) => (c[d]?.status || 'pending') === 'pending')
          if (pendingDepts.length) {
            throw Object.assign(new Error(`Required department clearances pending: ${pendingDepts.join(', ')}`), { status: 409 })
          }
        }

        const pendingBalance = Number(record.billing?.pendingAmount || 0)
        const billingOverridden = record.clearances?.billing?.status === 'exceptional_override'
        const medicallyNecessary = Boolean(req.body?.medicallyNecessary || record.medicallyNecessary)
        if (hospital?.settings?.requireBillingClearance && pendingBalance > 0 && !billingOverridden) {
          overrideReason = String(req.body?.billingOverrideReason || '').trim()
          const overrideAuthorized = Boolean(hospital?.settings?.allowBillingOverride || medicallyNecessary)
          if (!overrideAuthorized || overrideReason.length < 5) {
            throw Object.assign(new Error('Billing clearance is required before completing discharge'), { status: 409 })
          }
        }

        const admission = await Admission.findOne({ _id: record.admission, hospital: scope.hospitalId, status: 'admitted' }).session(session)
        if (!admission) throw Object.assign(new Error('Admission is no longer active'), { status: 409 })

        const bed = await Bed.findOneAndUpdate(
          { _id: admission.bed, hospital: scope.hospitalId, status: 'occupied', currentAdmission: admission._id },
          { $set: { status: bedStatus, currentAdmission: null } },
          { returnDocument: 'after', session }
        )
        if (!bed) throw Object.assign(new Error('Assigned bed is no longer occupied by this admission'), { status: 409 })

        const admissionResult = await Admission.updateOne(
          { _id: admission._id, hospital: scope.hospitalId, status: 'admitted' },
          { $set: { status: 'discharged', dischargeDate: new Date() } },
          { session }
        )
        if (admissionResult.modifiedCount !== 1) throw Object.assign(new Error('Admission state changed during discharge'), { status: 409 })

        const { MedicationAdministration, NursingCareTask } = require('../models/InpatientCare')
        await MedicationAdministration.updateMany(
          { hospital: scope.hospitalId, admission: admission._id, status: 'scheduled' },
          { $set: { status: 'withheld', reason: 'Patient discharged' } },
          { session }
        )
        await NursingCareTask.updateMany(
          { hospital: scope.hospitalId, admission: admission._id, status: 'pending' },
          { $set: { status: 'cancelled', notes: 'Closed on discharge' } },
          { session }
        )

        const setFields = {
          status: 'completed',
          isFinalizedSummary: true,
          completedBy: req.user._id,
          dischargedAt: new Date(),
          bedReleaseStatus: bedStatus,
        }
        if (overrideReason) {
          setFields['billing.billingOverrideReason'] = overrideReason
          setFields['billing.billingOverrideBy'] = req.user._id
          setFields['billing.billingOverrideAt'] = new Date()
          setFields['clearances.billing.status'] = 'exceptional_override'
          setFields['clearances.billing.updatedBy'] = req.user._id
          setFields['clearances.billing.updatedAt'] = new Date()
          setFields['clearances.billing.notes'] = overrideReason
        }

        completed = await Discharge.findOneAndUpdate(
          { _id: record._id, hospital: scope.hospitalId, status: 'approved', doctorApproval: 'approved', documentsComplete: true },
          {
            $set: setFields,
            $push: {
              workflowHistory: {
                action: 'discharge.completed',
                fromStatus: 'approved',
                toStatus: 'completed',
                stage: 'final_discharge',
                note: overrideReason ? `Completed with billing override: ${overrideReason}` : `Completed; bed moved to ${bedStatus}`,
                actor: req.user._id,
                actorName: req.user.fullName || req.user.name || '',
                actorRole: req.user.role || '',
                at: new Date(),
              },
            },
          },
          { returnDocument: 'after', session }
        )
        if (!completed) throw Object.assign(new Error('Discharge state changed during confirmation'), { status: 409 })
      })

      await recordAudit(req, {
        action: 'discharge.complete',
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: completed._id,
        details: overrideReason ? { billingOverrideReason: overrideReason } : {},
      })
      void notifyEvent({
        hospitalId: completed.hospital,
        patientId: completed.patient,
        eventType: 'discharge_completed',
        idempotencyKey: `discharge:${completed._id}:completed`,
        variables: { serviceName: completed.dischargeId, portalLink: process.env.FRONTEND_URL ? `${process.env.FRONTEND_URL}/portal` : '/portal' },
      })
      void notifyEvent({
        hospitalId: completed.hospital,
        patientId: completed.patient,
        eventType: 'discharge_documents_available',
        idempotencyKey: `discharge:${completed._id}:documents`,
        variables: { serviceName: completed.dischargeId, portalLink: process.env.FRONTEND_URL ? `${process.env.FRONTEND_URL}/portal` : '/portal' },
      })
      return res.json({ success: true, data: { dischargeId: completed.dischargeId, status: completed.status, dischargedAt: completed.dischargedAt, bedStatus } })
    } catch (e) {
      return next(e)
    } finally {
      await session.endSession()
    }
  }
)

router.post(
  '/:id/simple-complete',
  requireAnyPermission('discharges:approve', 'discharges:edit', 'discharges:manage'),
  requireRoles('super_admin', 'hospital_admin', 'doctor'),
  [
    body('doctorNotes').optional().trim().isLength({ max: 2000 }),
    body('dischargeInstructions').optional().trim().isLength({ max: 3000 }),
    body('followUpRecommendations').optional().trim().isLength({ max: 2000 }),
    body('treatmentsSummary').optional().trim().isLength({ max: 3000 }),
    body('medicationInstructions').optional().trim().isLength({ max: 3000 }),
    body('billingOverrideReason').optional().trim().isLength({ max: 500 }),
    body('medicallyNecessary').optional().isBoolean(),
  ],
  async (req, res, next) => {
    const session = await mongoose.startSession()
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Check simple discharge details and try again' })
      }
      const scope = await resolveHospital(req, req.body.hospital || req.query.hospital)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

      const hospital = await Hospital.findById(scope.hospitalId).select(
        'settings.dischargeMode settings.requireDepartmentClearances settings.requireBillingClearance settings.allowBillingOverride settings.bedReleaseStatus'
      )
      if (resolveHospitalDischargeMode(hospital) !== 'simple') {
        return res.status(409).json({
          success: false,
          message: 'Simple discharge is only available when Simple Discharge Mode is enabled in hospital policy',
        })
      }

      const bedStatus = hospital?.settings?.bedReleaseStatus === 'available' ? 'available' : 'cleaning'
      const simpleNote = 'Not required by Simple Discharge policy'
      let completed
      let overrideReason = ''

      await session.withTransaction(async () => {
        const record = await Discharge.findOne({
          dischargeId: String(req.params.id).toUpperCase(),
          hospital: scope.hospitalId,
          status: { $in: ['requested', 'approved'] },
        }).session(session)
        if (!record) throw Object.assign(new Error('Active discharge request not found'), { status: 404 })
        if (req.user.role === 'doctor' && String(record.doctor) !== String(req.user.doctorProfileId)) {
          throw Object.assign(new Error('Only the assigned attending doctor can approve & discharge this patient'), { status: 403 })
        }

        const admission = await Admission.findOne({ _id: record.admission, hospital: scope.hospitalId, status: 'admitted' }).session(session)
        if (!admission) throw Object.assign(new Error('Admission is no longer active'), { status: 409 })

        record.billing = await computeLiveDischargeBilling(record, admission, session)
        const pendingBalance = Number(record.billing.pendingAmount || 0)

        const billingOverridden = record.clearances?.billing?.status === 'exceptional_override'
        const medicallyNecessary = Boolean(req.body?.medicallyNecessary || record.medicallyNecessary)
        if (hospital?.settings?.requireBillingClearance && pendingBalance > 0 && !billingOverridden) {
          overrideReason = String(req.body?.billingOverrideReason || '').trim()
          const overrideAuthorized = Boolean(hospital?.settings?.allowBillingOverride || medicallyNecessary)
          if (!overrideAuthorized || overrideReason.length < 5) {
            throw Object.assign(new Error('Billing clearance or override reason (min 5 chars) is required for pending dues'), { status: 409 })
          }
        }

        const bed = await Bed.findOneAndUpdate(
          { _id: admission.bed, hospital: scope.hospitalId, status: 'occupied', currentAdmission: admission._id },
          { $set: { status: bedStatus, currentAdmission: null } },
          { returnDocument: 'after', session }
        )
        if (!bed) throw Object.assign(new Error('Assigned bed is no longer occupied by this admission'), { status: 409 })

        const admissionResult = await Admission.updateOne(
          { _id: admission._id, hospital: scope.hospitalId, status: 'admitted' },
          { $set: { status: 'discharged', dischargeDate: new Date() } },
          { session }
        )
        if (admissionResult.modifiedCount !== 1) throw Object.assign(new Error('Admission state changed during discharge'), { status: 409 })

        const { MedicationAdministration, NursingCareTask } = require('../models/InpatientCare')
        await MedicationAdministration.updateMany(
          { hospital: scope.hospitalId, admission: admission._id, status: 'scheduled' },
          { $set: { status: 'withheld', reason: 'Patient discharged' } },
          { session }
        )
        await NursingCareTask.updateMany(
          { hospital: scope.hospitalId, admission: admission._id, status: 'pending' },
          { $set: { status: 'cancelled', notes: 'Closed on discharge' } },
          { session }
        )

        const now = new Date()
        const existingClearances = record.clearances || {}
        const preserveOrNotReq = (dept) =>
          ['cleared', 'exceptional_override'].includes(existingClearances[dept]?.status)
            ? existingClearances[dept]
            : { status: 'not_applicable', notes: simpleNote }

        if (overrideReason) {
          record.billing.billingOverrideReason = overrideReason
          record.billing.billingOverrideBy = req.user._id
          record.billing.billingOverrideAt = now
        }

        const setFields = {
          status: 'completed',
          doctorApproval: 'approved',
          doctorApprovedAt: record.doctorApprovedAt || now,
          doctorNotes: req.body.doctorNotes !== undefined ? req.body.doctorNotes : (record.doctorNotes || ''),
          dischargeInstructions: req.body.dischargeInstructions !== undefined ? req.body.dischargeInstructions : (record.dischargeInstructions || ''),
          followUpRecommendations: req.body.followUpRecommendations !== undefined ? req.body.followUpRecommendations : (record.followUpRecommendations || ''),
          treatmentsSummary: req.body.treatmentsSummary !== undefined ? req.body.treatmentsSummary : (record.treatmentsSummary || ''),
          medicationInstructions: req.body.medicationInstructions !== undefined ? req.body.medicationInstructions : (record.medicationInstructions || ''),
          documentsComplete: true,
          isFinalizedSummary: true,
          completedBy: req.user._id,
          dischargedAt: now,
          bedReleaseStatus: bedStatus,
          billing: record.billing,
          'clearances.nursing': preserveOrNotReq('nursing'),
          'clearances.pharmacy': preserveOrNotReq('pharmacy'),
          'clearances.insurance': preserveOrNotReq('insurance'),
          'clearances.handover': preserveOrNotReq('handover'),
          'clearances.billing': overrideReason
            ? { status: 'exceptional_override', updatedBy: req.user._id, updatedAt: now, notes: overrideReason }
            : (pendingBalance === 0
                ? { status: 'cleared', updatedBy: req.user._id, updatedAt: now, notes: 'Payment reconciled' }
                : (existingClearances.billing || { status: 'pending', notes: '' })),
        }

        completed = await Discharge.findOneAndUpdate(
          { _id: record._id, hospital: scope.hospitalId, status: { $in: ['requested', 'approved'] } },
          {
            $set: setFields,
            $push: {
              workflowHistory: {
                action: 'discharge.simple_completed',
                fromStatus: record.status,
                toStatus: 'completed',
                stage: 'simple_discharge',
                note: overrideReason
                  ? `Simple discharge approved & completed with billing override: ${overrideReason}`
                  : `Simple discharge approved & completed; bed moved to ${bedStatus}`,
                actor: req.user._id,
                actorName: req.user.fullName || req.user.name || '',
                actorRole: req.user.role || '',
                at: now,
              },
            },
          },
          { returnDocument: 'after', session }
        )
        if (!completed) throw Object.assign(new Error('Discharge state changed during confirmation'), { status: 409 })
      })

      await recordAudit(req, {
        action: 'discharge.simple_complete',
        hospital: scope.hospitalId,
        resource: 'DischargeRequest',
        resourceId: completed._id,
        details: overrideReason ? { billingOverrideReason: overrideReason } : {},
      })
      void notifyEvent({
        hospitalId: completed.hospital,
        patientId: completed.patient,
        eventType: 'discharge_completed',
        idempotencyKey: `discharge:${completed._id}:completed`,
        variables: { serviceName: completed.dischargeId, portalLink: process.env.FRONTEND_URL ? `${process.env.FRONTEND_URL}/portal` : '/portal' },
      })
      void notifyEvent({
        hospitalId: completed.hospital,
        patientId: completed.patient,
        eventType: 'discharge_documents_available',
        idempotencyKey: `discharge:${completed._id}:documents`,
        variables: { serviceName: completed.dischargeId, portalLink: process.env.FRONTEND_URL ? `${process.env.FRONTEND_URL}/portal` : '/portal' },
      })
      return res.json({
        success: true,
        data: {
          dischargeId: completed.dischargeId,
          status: completed.status,
          dischargedAt: completed.dischargedAt,
          bedStatus,
          billing: completed.billing,
        },
      })
    } catch (e) {
      return next(e)
    } finally {
      await session.endSession()
    }
  }
)

router.post(
  '/:id/amend-summary',
  requirePermission('discharges:edit'),
  requireRoles('doctor'),
  [
    body('reason').trim().isLength({ min: 3, max: 500 }),
    body('treatmentsSummary').optional().trim().isLength({ max: 3000 }),
    body('medicationInstructions').optional().trim().isLength({ max: 3000 }),
    body('followUpRecommendations').optional().trim().isLength({ max: 2000 }),
    body('clinicalPrecautions').optional().trim().isLength({ max: 2000 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Amendment reason is required' })
      const record = await Discharge.findOne({
        dischargeId: String(req.params.id).toUpperCase(),
        hospital: req.user.hospital._id,
        doctor: req.user.doctorProfileId,
      })
      if (!record) return res.status(404).json({ success: false, message: 'Assigned discharge record not found' })
      record.summaryAmendments.push({
        amendedBy: req.user._id,
        reason: req.body.reason.trim(),
        previousSummary: record.treatmentsSummary || '',
        amendedAt: new Date(),
      })
      if (req.body.treatmentsSummary !== undefined) record.treatmentsSummary = req.body.treatmentsSummary
      if (req.body.medicationInstructions !== undefined) record.medicationInstructions = req.body.medicationInstructions
      if (req.body.followUpRecommendations !== undefined) record.followUpRecommendations = req.body.followUpRecommendations
      if (req.body.clinicalPrecautions !== undefined) record.clinicalPrecautions = req.body.clinicalPrecautions
      appendHistory(record, req, {
        action: 'discharge.summary.amended',
        fromStatus: record.status,
        toStatus: record.status,
        stage: 'discharge_summary',
        note: req.body.reason.trim(),
      })
      await record.save()
      await recordAudit(req, { action: 'discharge.summary.amended', hospital: record.hospital, resource: 'DischargeRequest', resourceId: record._id })
      return res.json({ success: true, data: { discharge: record } })
    } catch (e) {
      return next(e)
    }
  }
)

router.get('/:id/summary.pdf', requirePermission('discharges:view'), async (req, res, next) => {
  try {
    const record = await populate(Discharge.findOne({ dischargeId: String(req.params.id).toUpperCase(), status: 'completed', ...filterFor(req) }))
    if (!record) return res.status(404).json({ success: false, message: 'Completed discharge summary not found' })
    const testBookings = await TestBooking.find({
      hospital: record.hospital._id,
      patient: record.patient._id,
      bookingStatus: 'completed',
      bookingDate: { $gte: record.admission.admissionDate },
    }).select('bookingId items.name')
    const medsList = (record.dischargeMedications || []).map((m) => `${m.name} ${m.dose || ''} ${m.frequency || ''} ${m.duration || ''}`.trim()).join('; ')
    const lines = [
      `Hospital: ${record.hospital.name}`,
      `Logo: ${record.hospital.logoUrl || 'Not configured'}`,
      `Address: ${record.hospital.address || '-'}`,
      `Patient: ${record.patient.fullName}`,
      `Patient ID: ${record.patient.patientId}`,
      `Admission ID: ${record.admission.admissionId}`,
      `Admission date: ${record.admission.admissionDate?.toLocaleDateString('en-IN') || '-'}`,
      `Discharge date: ${record.dischargedAt?.toLocaleDateString('en-IN') || '-'}`,
      `Diagnosis: ${record.admission.diagnosis || '-'}`,
      `Condition at discharge: ${record.conditionAtDischarge || '-'}`,
      `Treatment summary: ${record.treatmentsSummary || '-'}`,
      `Procedures: ${record.procedures || '-'}`,
      `Tests: ${testBookings.flatMap((b) => b.items.map((i) => i.name)).join(', ') || '-'}`,
      `Discharge medications: ${medsList || '-'}`,
      `Medication instructions: ${record.medicationInstructions || '-'}`,
      `Clinical precautions: ${record.clinicalPrecautions || '-'}`,
      `Doctor: ${record.doctor.fullName}`,
      `Doctor notes: ${record.doctorNotes || '-'}`,
      `Follow-up: ${record.followUpRecommendations || '-'}`,
      `Discharge instructions: ${record.dischargeInstructions || '-'}`,
      `Room charges: ${record.billing.roomCharges}`,
      `Test charges: ${record.billing.testCharges}`,
      `Consultation charges: ${record.billing.consultationCharges}`,
      `Pharmacy charges: ${record.billing.pharmacyCharges || 0}`,
      `Other charges: ${record.billing.otherCharges}`,
      `Discounts: ${record.billing.discounts}`,
      `Total: ${record.billing.totalAmount}`,
      `Paid: ${record.billing.amountPaid}`,
      `Pending: ${record.billing.pendingAmount}`,
      `Payment status: ${record.billing.paymentStatus}`,
    ]
    const pdf = createTextPdf('Hospital Discharge Summary', lines)
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${record.dischargeId}-summary.pdf"` })
    return res.send(pdf)
  } catch (e) {
    return next(e)
  }
})

module.exports = router
