const express = require('express')
const mongoose = require('mongoose')
const { protect, requirePermission } = require('../middleware/auth')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const Patient = require('../models/Patient')
const Appointment = require('../models/Appointment')
const Admission = require('../models/Admission')
const DischargeRequest = require('../models/DischargeRequest')
const TestBooking = require('../models/TestBooking')
const Payment = require('../models/Payment')
const Refund = require('../models/Refund')
const LedgerEntry = require('../models/LedgerEntry')
const Expense = require('../models/Expense')
const Department = require('../models/Department')
const Bed = require('../models/Bed')
const AuditLog = require('../models/AuditLog')
const { Medicine, InventoryItem, InventoryStock, StockBatch, Dispensing, DispensingEvent, StockMovement } = require('../models/Operations')

const router = express.Router()
router.use(protect)

async function getHospital(req, res) {
  if (req.user.role === 'super_admin' && !req.query.hospital) return null
  const scope = await resolveHospital(req, req.query.hospital)
  if (scope.error) { res.status(scope.status).json({ success: false, message: scope.error }); return false }
  return scope.hospitalId
}

const { resolveEffectivePermissions } = require('../middleware/auth')
function hasPermission(user, permission) {
  const permissions = user.effectivePermissions || resolveEffectivePermissions(user)
  return permissions.includes('*') || permissions.includes(permission)
}

function dateRange(req) {
  const start = req.query.start ? new Date(req.query.start) : new Date(Date.now() - 30 * 86400000)
  const end = req.query.end ? new Date(req.query.end) : new Date()
  if (Number.isNaN(+start) || Number.isNaN(+end) || start > end) throw Object.assign(new Error('Invalid date range'), { status: 400 })
  end.setHours(23, 59, 59, 999)
  return { start, end }
}

const rangeFilter = (field, range) => ({ [field]: { $gte: range.start, $lte: range.end } })
const escaped = value => String(value || '').slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function sendCsv(res, rows, name) {
  const quote = value => {
    let text = String(value ?? '')
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return `"${text.replace(/"/g, '""')}"`
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`)
  return res.send(rows.map(row => row.map(quote).join(',')).join('\r\n'))
}

function bucketDate(value, period) {
  const date = new Date(value)
  if (period === 'yearly') return String(date.getUTCFullYear())
  if (period === 'monthly') return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
  if (period === 'weekly') {
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
    return date.toISOString().slice(0, 10)
  }
  return date.toISOString().slice(0, 10)
}

router.get('/analytics', requirePermission('analytics:view'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (hospital === false) return
    const range = dateRange(req)
    const tenant = hospitalFilter(req, hospital)
    let departmentFilter = {}
    if (req.query.department) {
      if (!mongoose.isValidObjectId(req.query.department) || !await Department.exists({ _id: req.query.department, ...tenant })) return res.status(400).json({ success: false, message: 'Department is not in this hospital' })
      departmentFilter = { department: new mongoose.Types.ObjectId(req.query.department) }
    }
    const [totalPatients, newPatients, appointmentVolume, completedAppointments, cancelledAppointments, admissions, discharges, laboratoryBookings, departments, occupiedBeds, totalBeds, payments, refunds, medicines, batches, legacyDispensings, dispensingEvents, inventoryItems, inventoryStocks, outstanding] = await Promise.all([
      Patient.countDocuments(tenant),
      Patient.countDocuments({ ...tenant, ...rangeFilter('registrationDate', range) }),
      Appointment.countDocuments({ ...tenant, ...rangeFilter('appointmentDate', range), ...departmentFilter }),
      Appointment.countDocuments({ ...tenant, ...rangeFilter('appointmentDate', range), ...departmentFilter, bookingStatus: 'completed' }),
      Appointment.countDocuments({ ...tenant, ...rangeFilter('appointmentDate', range), ...departmentFilter, bookingStatus: 'cancelled' }),
      Admission.countDocuments({ ...tenant, ...rangeFilter('createdAt', range) }),
      DischargeRequest.countDocuments({ ...tenant, ...rangeFilter('dischargedAt', range), status: 'completed' }),
      TestBooking.countDocuments({ ...tenant, ...rangeFilter('createdAt', range) }),
      Department.find(tenant).select('_id name').limit(500).lean(),
      Bed.countDocuments({ ...tenant, status: 'occupied' }),
      Bed.countDocuments(tenant),
      Payment.find({ ...tenant, ...rangeFilter('capturedAt', range), status: { $in: ['captured', 'partially_refunded', 'refunded'] } }).select('amountPaise serviceType capturedAt').limit(10000).lean(),
      Refund.find({ ...tenant, ...rangeFilter('processedAt', range), status: 'processed' }).select('amountPaise processedAt').limit(5000).lean(),
      Medicine.find(tenant).select('_id name isActive reorderLevel minimumStock').limit(5000).lean(),
      StockBatch.find({ ...tenant, availableQuantity: { $gt: 0 }, recalled: false }).select('medicine availableQuantity expiryDate').limit(10000).lean(),
      Dispensing.find({ ...tenant, ...rangeFilter('createdAt', range) }).select('totalAmount').limit(10000).lean(),
      DispensingEvent.find({ ...tenant, ...rangeFilter('occurredAt', range) }).select('totalAmount').limit(10000).lean(),
      InventoryItem.find({ ...tenant, isActive: true }).select('_id name type reorderLevel minimumStock').limit(5000).lean(),
      InventoryStock.find(tenant).select('item quantity').limit(10000).lean(),
      Payment.find({ ...tenant, status: { $in: ['created', 'pending', 'authorized'] } }).select('amountPaise').limit(5000).lean(),
    ])

    const appointmentMatch = { ...tenant, ...rangeFilter('appointmentDate', range), ...departmentFilter }
    const [doctorWorkload, departmentPerformance] = await Promise.all([
      Appointment.aggregate([
        { $match: appointmentMatch }, { $group: { _id: '$doctor', appointments: { $sum: 1 } } }, { $sort: { appointments: -1 } }, { $limit: 20 },
        { $lookup: { from: 'doctors', localField: '_id', foreignField: '_id', as: 'doctor' } },
        { $project: { appointments: 1, doctor: { $arrayElemAt: ['$doctor.fullName', 0] } } },
      ]),
      Appointment.aggregate([
        { $match: appointmentMatch }, { $group: { _id: '$department', appointments: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$bookingStatus', 'completed'] }, 1, 0] } } } },
        { $lookup: { from: 'departments', localField: '_id', foreignField: '_id', as: 'department' } },
        { $project: { appointments: 1, completed: 1, department: { $arrayElemAt: ['$department.name', 0] } } },
      ]),
    ])

    const medicineAlerts = medicines.filter(item => item.isActive).map(item => {
      const lots = batches.filter(batch => String(batch.medicine) === String(item._id))
      const available = lots.filter(batch => batch.expiryDate > new Date()).reduce((sum, batch) => sum + batch.availableQuantity, 0)
      const nearExpiry = lots.filter(batch => batch.expiryDate > new Date() && batch.expiryDate <= new Date(Date.now() + 90 * 86400000)).reduce((sum, batch) => sum + batch.availableQuantity, 0)
      const threshold = Number(item.reorderLevel || item.minimumStock || 0)
      return { name: item.name, available, low: available <= threshold, nearExpiry }
    }).filter(item => item.low || item.nearExpiry)
    const generalInventoryAlerts = inventoryItems.map(item => {
      const available = inventoryStocks.filter(stock => String(stock.item) === String(item._id)).reduce((sum, stock) => sum + stock.quantity, 0)
      const threshold = Number(item.reorderLevel || item.minimumStock || 0)
      return { name: item.name, type: item.type, available, low: available <= threshold, outOfStock: available === 0 }
    }).filter(item => item.low || item.outOfStock)
    const capturedPaise = payments.reduce((sum, payment) => sum + payment.amountPaise, 0)
    const refundPaise = refunds.reduce((sum, refund) => sum + refund.amountPaise, 0)
    return res.json({
      success: true, range,
      data: {
        totalPatients, newPatients, appointmentVolume, completedAppointments,
        cancellationRate: appointmentVolume ? cancelledAppointments / appointmentVolume : 0,
        completionRate: appointmentVolume ? completedAppointments / appointmentVolume : 0,
        doctorWorkload, departmentPerformance, departments,
        occupiedBeds, bedOccupancy: totalBeds ? Math.round(occupiedBeds / totalBeds * 100) : 0,
        admissions, discharges, laboratoryBookings,
        pharmacySales: [...legacyDispensings, ...dispensingEvents].reduce((sum, item) => sum + item.totalAmount, 0),
        lowStockMedicines: medicineAlerts.filter(item => item.low), nearExpiryMedicines: medicineAlerts.filter(item => item.nearExpiry),
        inventoryAlerts: generalInventoryAlerts,
        capturedRevenuePaise: capturedPaise, refundsPaise: refundPaise, netCollectionsPaise: capturedPaise - refundPaise,
        outstandingPayments: outstanding.length, outstandingAmountPaise: outstanding.reduce((sum, item) => sum + item.amountPaise, 0),
        revenueTrends: payments.map(payment => ({ date: payment.capturedAt, amountPaise: payment.amountPaise, serviceType: payment.serviceType })),
        refundTrends: refunds.map(refund => ({ date: refund.processedAt, amountPaise: refund.amountPaise })),
      },
    })
  } catch (cause) { if (cause.status) return res.status(cause.status).json({ success: false, message: cause.message }); return next(cause) }
})

router.get('/reports/financial', requirePermission('reports:view'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (hospital === false) return
    const range = dateRange(req)
    const period = ['daily', 'weekly', 'monthly', 'yearly'].includes(req.query.period) ? req.query.period : 'daily'
    const tenant = hospitalFilter(req, hospital)
    const capturedMatch = { ...tenant, ...rangeFilter('capturedAt', range), status: { $in: ['captured', 'partially_refunded', 'refunded'] } }
    const [
      capturedTotalsAgg,
      serviceRevenueAgg,
      paymentMethodsAgg,
      refundAgg,
      legacyDispensingAgg,
      dispensingEventAgg,
      returnsAgg,
      purchasesAgg,
      ledgerEntryCount,
      outstandingAgg,
      expenseAgg,
      paymentsForTrend,
    ] = await Promise.all([
      Payment.aggregate([{ $match: capturedMatch }, { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amountPaise' } } }]),
      Payment.aggregate([{ $match: capturedMatch }, { $group: { _id: '$serviceType', total: { $sum: '$amountPaise' } } }]),
      Payment.aggregate([{ $match: capturedMatch }, { $group: { _id: { $ifNull: ['$paymentMethod', 'unknown'] }, total: { $sum: '$amountPaise' } } }]),
      Refund.aggregate([{ $match: { ...tenant, ...rangeFilter('processedAt', range), status: 'processed' } }, { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amountPaise' } } }]),
      Dispensing.aggregate([{ $match: { ...tenant, ...rangeFilter('createdAt', range) } }, { $group: { _id: null, total: { $sum: '$totalAmount' } } }]),
      DispensingEvent.aggregate([{ $match: { ...tenant, ...rangeFilter('occurredAt', range) } }, { $group: { _id: null, total: { $sum: '$totalAmount' } } }]),
      StockMovement.aggregate([{ $match: { ...tenant, ...rangeFilter('createdAt', range), kind: 'return' } }, { $group: { _id: null, qty: { $sum: '$quantityDelta' }, amount: { $sum: { $multiply: ['$quantityDelta', { $ifNull: ['$unitPrice', 0] }] } } } }]),
      StockMovement.aggregate([{ $match: { ...tenant, ...rangeFilter('createdAt', range), kind: 'purchase_receipt' } }, { $group: { _id: null, amountPaise: { $sum: { $multiply: ['$quantityDelta', { $ifNull: ['$unitPrice', 0] }, 100] } } } }]),
      LedgerEntry.countDocuments({ ...tenant, ...rangeFilter('createdAt', range) }),
      Payment.aggregate([{ $match: { ...tenant, status: { $in: ['created', 'pending', 'authorized'] } } }, { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amountPaise' } } }]),
      Expense.aggregate([{ $match: { ...tenant, status: 'approved', ...rangeFilter('createdAt', range) } }, { $group: { _id: null, total: { $sum: '$amountPaise' } } }]),
      Payment.find(capturedMatch).select('amountPaise capturedAt').sort({ capturedAt: -1 }).limit(10000).lean(),
    ])
    const capturedPaise = capturedTotalsAgg[0]?.total || 0
    const capturedPaymentCount = capturedTotalsAgg[0]?.count || 0
    const refundPaise = refundAgg[0]?.total || 0
    const refundCount = refundAgg[0]?.count || 0
    const serviceRevenue = Object.fromEntries(serviceRevenueAgg.map((r) => [r._id, r.total]))
    const paymentMethods = Object.fromEntries(paymentMethodsAgg.map((r) => [r._id || 'unknown', r.total]))
    const collectionsByPeriod = {}
    for (const payment of paymentsForTrend) { const bucket = bucketDate(payment.capturedAt, period); collectionsByPeriod[bucket] = (collectionsByPeriod[bucket] || 0) + payment.amountPaise }
    const pharmacySales = (legacyDispensingAgg[0]?.total || 0) + (dispensingEventAgg[0]?.total || 0)
    const pharmacyReturnQuantity = returnsAgg[0]?.qty || 0
    const pharmacyReturnAmount = returnsAgg[0]?.amount || 0
    const purchaseExpensePaise = purchasesAgg[0]?.amountPaise || 0
    const expensePaise = expenseAgg[0]?.total || 0
    const pendingPaymentCount = outstandingAgg[0]?.count || 0
    const pendingAmountPaise = outstandingAgg[0]?.total || 0
    const data = {
      mode: 'database_only', range, period, collectionsByPeriod,
      collectionsByPeriodTruncated: capturedPaymentCount > paymentsForTrend.length,
      capturedPaymentCount, capturedPaise,
      pendingPaymentCount, pendingAmountPaise,
      failedPaymentCount: await Payment.countDocuments({ ...tenant, status: 'failed', ...rangeFilter('updatedAt', range) }),
      refundCount, refundPaise, netCollectionsPaise: capturedPaise - refundPaise,
      expensePaise, netCashFlowPaise: capturedPaise - refundPaise - expensePaise,
      serviceRevenue, paymentMethods, pharmacySales, pharmacyReturnQuantity, pharmacyReturnAmount,
      netPharmacySales: pharmacySales - pharmacyReturnAmount,
      purchaseExpensePaise, purchaseExpenseSource: 'Immutable goods-received movements; separate from Accounts ledger entries',
      ledgerEntryCount,
    }
    if (req.query.format === 'csv') {
      if (!hasPermission(req.user, 'reports:export')) return res.status(403).json({ success: false, message: 'Export permission required' })
      return sendCsv(res, [['Metric', 'Value'], ...Object.entries(data).filter(([, value]) => typeof value !== 'object').map(([key, value]) => [key, value]), ['Collections by period', JSON.stringify(collectionsByPeriod)], ['Service revenue', JSON.stringify(serviceRevenue)], ['Payment methods', JSON.stringify(paymentMethods)]], 'financial-report')
    }
    return res.json({ success: true, data })
  } catch (cause) { if (cause.status) return res.status(cause.status).json({ success: false, message: cause.message }); return next(cause) }
})

router.get('/audit', requirePermission('audit:view'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (hospital === false) return
    const range = dateRange(req)
    const filter = { ...hospitalFilter(req, hospital), createdAt: { $gte: range.start, $lte: range.end } }
    const actor = req.query.actor || req.query.user
    if (actor) {
      if (!mongoose.isValidObjectId(actor)) return res.status(400).json({ success: false, message: 'Invalid user filter' })
      filter.actor = actor
    }
    if (req.query.action || req.query.search) filter.action = new RegExp(escaped(req.query.action || req.query.search), 'i')
    if (req.query.module) filter.resource = new RegExp(escaped(req.query.module), 'i')
    const page = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50))
    const [items, total] = await Promise.all([
      AuditLog.find(filter).select('actor hospital action resource resourceId metadata createdAt').populate('actor', 'name email role').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ])
    const safeItems = items.map(item => ({ ...item, metadata: redact(item.metadata) }))
    if (req.query.format === 'csv') {
      if (!hasPermission(req.user, 'audit:export')) return res.status(403).json({ success: false, message: 'Export permission required' })
      return sendCsv(res, [['Date', 'Actor', 'Action', 'Module', 'Resource ID'], ...safeItems.map(item => [item.createdAt, item.actor?.name, item.action, item.resource, item.resourceId])], 'audit-log')
    }
    return res.json({ success: true, items: safeItems, page, limit, total })
  } catch (cause) { if (cause.status) return res.status(cause.status).json({ success: false, message: cause.message }); return next(cause) }
})

const safeAuditFields = new Set(['status', 'fromStatus', 'toStatus', 'count', 'mode', 'resourceType'])
function redact(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => safeAuditFields.has(key) && ['string', 'number', 'boolean'].includes(typeof item)).map(([key, item]) => [key, String(item).slice(0, 80)]))
}

module.exports = router
