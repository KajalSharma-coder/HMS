const { Router } = require('express')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const {
  BloodBankConfig,
  BloodDonor,
  BloodDonation,
  BloodUnit,
  BloodBankRequest,
  BloodTransfusion,
  BloodRecall,
  BLOOD_GROUPS,
  COMPONENT_TYPES,
  UNIT_STATUSES,
  REQUEST_SOURCES,
  URGENCIES,
} = require('../models/BloodBank')
const Patient = require('../models/Patient')
const Hospital = require('../models/Hospital')
const EmergencyCase = require('../models/EmergencyCase')
const { SurgeryCase } = require('../models/OperationTheatre')
const Payment = require('../models/Payment')
const Invoice = require('../models/Invoice')
const Refund = require('../models/Refund')
const LedgerEntry = require('../models/LedgerEntry')
const { protect, requirePermission } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')
const { notifyStaff } = require('../services/staffNotifications')
const { capture, generateInvoice } = require('../services/payments')

const router = Router()
const OFFLINE_PAYMENT_MODES = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']
const isObjectId = (v) => mongoose.isValidObjectId(v)
function hasPerm(user, perm) {
  if (!user) return false
  if (['super_admin', 'hospital_admin'].includes(user.role)) return true
  const perms = user.effectivePermissions || user.permissions || []
  return perms.includes('*') || perms.includes(perm)
}

// ── Deployment Safety: Fail-Closed Index Write-Guard ─────────────────────────
const REQUIRED_INDEXES = [
  { model: BloodDonor, name: 'hospital_1_donorNumber_1', unique: true },
  { model: BloodDonor, name: 'hospital_1_mobile_1', unique: true },
  { model: BloodDonation, name: 'hospital_1_donationNumber_1', unique: true },
  { model: BloodDonation, name: 'hospital_1_containerId_1', unique: true },
  { model: BloodUnit, name: 'hospital_1_unitNumber_1', unique: true },
  { model: BloodUnit, name: 'hospital_1_donation_1_componentType_1', unique: true },
  { model: BloodBankRequest, name: 'hospital_1_requestNumber_1', unique: true },
  { model: BloodBankRequest, name: 'hospital_1_requestKey_1', unique: true },
  { model: BloodTransfusion, name: 'hospital_1_unit_1', unique: true },
  { model: BloodRecall, name: 'hospital_1_recallNumber_1', unique: true },
]

let cachedIndexOkUntil = 0
async function verifyBloodBankIndexes() {
  if (Date.now() < cachedIndexOkUntil) return { ok: true, missing: [] }
  const missing = []
  for (const spec of REQUIRED_INDEXES) {
    let indexes = []
    try { indexes = await spec.model.collection.indexes() } catch { missing.push(`${spec.model.collection.collectionName}.${spec.name}`); continue }
    const found = indexes.find((i) => i.name === spec.name)
    if (!found || (spec.unique && !found.unique)) missing.push(`${spec.model.collection.collectionName}.${spec.name}`)
  }
  if (missing.length === 0) {
    cachedIndexOkUntil = Date.now() + 60_000
    return { ok: true, missing: [] }
  }
  return { ok: false, missing }
}

async function requireBloodBankIndexes(req, res, next) {
  try {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next()
    const check = await verifyBloodBankIndexes()
    if (!check.ok) {
      return res.status(503).json({
        success: false,
        code: 'BLOODBANK_INDEXES_NOT_READY',
        message: 'Blood Bank writes are disabled until required database uniqueness indexes are verified.',
        missingIndexes: check.missing,
      })
    }
    return next()
  } catch (err) {
    return next(err)
  }
}

// Fail-closed clinical activation gate (independent of DB index readiness)
function isCloudRuntime() {
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').toLowerCase()
  return process.env.NODE_ENV === 'production' || deployEnv === 'staging' || deployEnv === 'production'
}
async function requireClinicalActivation(req, res, next) {
  try {
    if (!isCloudRuntime() && String(process.env.BLOODBANK_ENFORCE_CLINICAL_GATE || '').toLowerCase() !== 'true') {
      return next()
    }
    const scope = await resolveHospital(req, req.body?.hospital || req.query?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const cfg = await BloodBankConfig.findOne({ hospital: scope.hospitalId }).select('clinicalActivationEnabled').lean()
    if (!cfg?.clinicalActivationEnabled) {
      return res.status(403).json({
        success: false,
        code: 'BLOODBANK_CLINICAL_ACTIVATION_REQUIRED',
        message: 'Real clinical Blood Bank operations remain disabled until formal hospital clinical acceptance is recorded.',
      })
    }
    return next()
  } catch (err) {
    return next(err)
  }
}

router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'blood_bank' }))
router.use(requireBloodBankIndexes)

// ── Dashboard Summary ────────────────────────────────────────────────────────
router.get('/summary', requirePermission('bloodbank:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }
    const now = new Date()
    const soon = new Date(now.getTime() + 7 * 86400_000)

    const [byStatusAgg, byGroupAgg, donors, openRequests, expiringSoon, openRecalls, idx] = await Promise.all([
      BloodUnit.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      BloodUnit.aggregate([{ $match: { ...match, status: 'available', expiresAt: { $gt: now } } }, { $group: { _id: '$bloodGroup', count: { $sum: 1 } } }]),
      BloodDonor.countDocuments(match),
      BloodBankRequest.countDocuments({ ...match, status: { $in: ['requested', 'reserved', 'partially_issued'] } }),
      BloodUnit.countDocuments({ ...match, status: { $in: ['available', 'reserved'] }, expiresAt: { $gt: now, $lte: soon } }),
      BloodRecall.countDocuments({ ...match, status: 'open' }),
      verifyBloodBankIndexes(),
    ])
    const byStatus = Object.fromEntries(byStatusAgg.map((r) => [r._id, r.count]))
    return res.json({
      success: true,
      data: {
        totalDonors: donors,
        availableUnits: byStatus.available || 0,
        reservedUnits: byStatus.reserved || 0,
        quarantinedUnits: byStatus.quarantined || 0,
        issuedUnits: byStatus.issued || 0,
        recalledUnits: byStatus.recalled || 0,
        openRequests,
        expiringSoon,
        openRecalls,
        availableByGroup: Object.fromEntries(byGroupAgg.map((r) => [r._id, r.count])),
        indexesReady: idx.ok,
        byStatus,
      },
    })
  } catch (err) { return next(err) }
})

// ── Configuration ────────────────────────────────────────────────────────────
router.get('/config', requirePermission('bloodbank:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const config = await BloodBankConfig.findOne({ hospital: scope.hospitalId }).lean()
    return res.json({ success: true, data: { config: config || null } })
  } catch (err) { return next(err) }
})

router.put('/config', requirePermission('bloodbank:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const config = await BloodBankConfig.findOneAndUpdate(
      { hospital: scope.hospitalId },
      {
        $set: {
          facilities: Array.isArray(b.facilities) ? b.facilities : [],
          storageLocations: Array.isArray(b.storageLocations) ? b.storageLocations : [],
          componentCatalog: Array.isArray(b.componentCatalog) ? b.componentCatalog : [],
          mandatoryScreeningTests: Array.isArray(b.mandatoryScreeningTests) ? b.mandatoryScreeningTests.map(String) : ['blood_grouping', 'hiv', 'hbv', 'hcv', 'syphilis', 'malaria'],
          reservationHoldHours: Math.min(Math.max(Number(b.reservationHoldHours) || 24, 1), 168),
          ...(b.clinicalActivationEnabled !== undefined ? { clinicalActivationEnabled: Boolean(b.clinicalActivationEnabled) } : {}),
          ...(b.emergencyReleaseEnabled !== undefined ? { emergencyReleaseEnabled: Boolean(b.emergencyReleaseEnabled) } : {}),
          ...(b.emergencyReleaseSopRef !== undefined ? { emergencyReleaseSopRef: String(b.emergencyReleaseSopRef).trim().slice(0, 120) } : {}),
          ...(b.recordClinicalAcceptance === true ? { clinicalAcceptanceAt: new Date(), clinicalAcceptanceBy: req.user._id } : {}),
          updatedBy: req.user._id,
        },
      },
      { upsert: true, returnDocument: 'after' }
    )
    return res.json({ success: true, data: { config } })
  } catch (err) { return next(err) }
})

// ── Donor Registration & Authorized Eligibility Assessment ───────────────────
router.get('/donors', requirePermission('bloodbank:donors'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.bloodGroup && BLOOD_GROUPS.includes(req.query.bloodGroup)) filter.bloodGroup = req.query.bloodGroup
    if (req.query.search) {
      const re = new RegExp(String(req.query.search).trim().slice(0, 48).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      filter.$or = [{ donorNumber: re }, { fullName: re }, { mobile: re }]
    }
    const donors = await BloodDonor.find(filter).sort({ createdAt: -1 }).limit(100).lean()
    return res.json({ success: true, data: { donors } })
  } catch (err) { return next(err) }
})

router.post('/donors', requirePermission('bloodbank:donors'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.fullName || !b.mobile) return res.status(400).json({ success: false, message: 'fullName and mobile are required' })
    const donorNumber = await nextIdentifier('DNR')
    const donor = await BloodDonor.create({
      hospital: scope.hospitalId,
      donorNumber,
      fullName: String(b.fullName).trim(),
      age: b.age ? Number(b.age) : null,
      gender: ['male', 'female', 'other', ''].includes(b.gender) ? b.gender : '',
      mobile: String(b.mobile).trim(),
      email: String(b.email || '').trim().toLowerCase(),
      bloodGroup: BLOOD_GROUPS.includes(b.bloodGroup) ? b.bloodGroup : 'unknown',
      consentRecorded: Boolean(b.consentRecorded),
      questionnaireNotes: String(b.questionnaireNotes || '').slice(0, 2000),
      createdBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { donor } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate donor mobile or ID in this hospital' })
    return next(err)
  }
})

router.post('/donors/:id/assess', requirePermission('bloodbank:assess'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const { decision, reason, observations, reassessAfter } = req.body || {}
    if (!['eligible', 'temporary_deferral', 'permanent_deferral'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'decision must be eligible, temporary_deferral, or permanent_deferral' })
    }
    const donor = await BloodDonor.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!donor) return res.status(404).json({ success: false, message: 'Donor not found' })
    donor.eligibilityStatus = decision
    donor.deferralReason = decision === 'eligible' ? '' : String(reason || '').slice(0, 500)
    donor.reassessAfter = reassessAfter ? new Date(reassessAfter) : null
    donor.eligibilityHistory.push({ decision, reason: String(reason || '').slice(0, 500), observations: String(observations || '').slice(0, 1000), reassessAfter: donor.reassessAfter, assessedBy: req.user._id, at: new Date() })
    await donor.save()
    return res.json({ success: true, data: { donor } })
  } catch (err) { return next(err) }
})

// ── Blood Collection, Screening & Component Separation ───────────────────────
router.post('/donations', requirePermission('bloodbank:collect'), requireClinicalActivation, async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!isObjectId(b.donorId) || !b.containerId || !b.volumeMl) {
      return res.status(400).json({ success: false, message: 'donorId, containerId, and volumeMl are required' })
    }
    const donor = await BloodDonor.findOne({ _id: b.donorId, hospital: scope.hospitalId }).lean()
    if (!donor) return res.status(404).json({ success: false, message: 'Donor not found' })
    if (donor.eligibilityStatus !== 'eligible') {
      return res.status(409).json({ success: false, message: `Donor is not authorized as eligible (status: ${donor.eligibilityStatus})` })
    }
    const donationNumber = await nextIdentifier('DON')
    const cfg = await BloodBankConfig.findOne({ hospital: scope.hospitalId }).lean()
    const tests = cfg?.mandatoryScreeningTests?.length ? cfg.mandatoryScreeningTests : ['blood_grouping', 'hiv', 'hbv', 'hcv', 'syphilis', 'malaria']
    const donation = await BloodDonation.create({
      hospital: scope.hospitalId,
      donationNumber,
      donor: donor._id,
      facilityName: String(b.facilityName || 'Main Blood Bank').trim(),
      volumeMl: Number(b.volumeMl),
      containerId: String(b.containerId).trim().toUpperCase(),
      sampleRef: String(b.sampleRef || '').trim(),
      bloodGroupRecorded: BLOOD_GROUPS.includes(b.bloodGroup) ? b.bloodGroup : donor.bloodGroup,
      consentReference: String(b.consentReference || '').trim(),
      status: 'screening_pending',
      screeningResults: tests.map((t) => ({ testName: t, result: 'pending' })),
      collectedBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { donation } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate donation number or containerId' })
    return next(err)
  }
})

router.post('/donations/:id/screen', requirePermission('bloodbank:screen'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const donation = await BloodDonation.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!donation) return res.status(404).json({ success: false, message: 'Donation not found' })
    const results = req.body?.results
    if (!Array.isArray(results) || results.length === 0) return res.status(400).json({ success: false, message: 'results array required' })
    const now = new Date()
    for (const r of results) {
      const existing = donation.screeningResults.find((s) => s.testName === r.testName)
      const val = ['pending', 'negative', 'positive', 'inconclusive', 'repeat_required'].includes(r.result) ? r.result : 'pending'
      if (existing) {
        existing.result = val
        existing.notes = String(r.notes || '').slice(0, 500)
        existing.sampleRef = String(r.sampleRef || existing.sampleRef || '')
        existing.verifiedBy = req.user._id
        existing.verifiedAt = now
      } else {
        donation.screeningResults.push({ testName: String(r.testName), result: val, notes: String(r.notes || '').slice(0, 500), verifiedBy: req.user._id, verifiedAt: now })
      }
    }
    const anyFailed = donation.screeningResults.some((s) => s.result === 'positive')
    const allNegative = donation.screeningResults.every((s) => s.result === 'negative' && s.verifiedBy)
    if (anyFailed) {
      donation.status = 'screened_fail'
      await BloodUnit.updateMany({ hospital: scope.hospitalId, donation: donation._id, status: 'quarantined' }, { $set: { screeningStatus: 'failed', releaseStatus: 'rejected', status: 'rejected' } })
    } else if (allNegative) {
      donation.status = 'screened_pass'
      await BloodUnit.updateMany({ hospital: scope.hospitalId, donation: donation._id }, { $set: { screeningStatus: 'passed' } })
    }
    await donation.save()
    return res.json({ success: true, data: { donation } })
  } catch (err) { return next(err) }
})

router.post('/donations/:id/components', requirePermission('bloodbank:inventory'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!COMPONENT_TYPES.includes(b.componentType) || !b.volumeMl || !b.expiresAt) {
      return res.status(400).json({ success: false, message: 'componentType, volumeMl, and expiresAt are required' })
    }
    let unit
    await session.withTransaction(async () => {
      // Lock the parent donation inside the transaction to serialize component separation
      const donation = await BloodDonation.findOneAndUpdate(
        { _id: req.params.id, hospital: scope.hospitalId },
        { $inc: { __v: 1 } },
        { session, returnDocument: 'after' }
      )
      if (!donation) throw Object.assign(new Error('Donation not found'), { status: 404 })
      if (donation.status === 'recalled') throw Object.assign(new Error('Cannot prepare components from a recalled donation'), { status: 409 })

      // Guard parent whole_blood vs derived child component conflict
      if (b.componentType !== 'whole_blood') {
        const parentLocked = await BloodUnit.findOne({
          hospital: scope.hospitalId,
          donation: donation._id,
          componentType: 'whole_blood',
          status: { $in: ['reserved', 'issued', 'transfused'] },
        }).session(session).lean()
        if (parentLocked) {
          throw Object.assign(new Error('Cannot separate components after parent whole_blood unit has been reserved/issued/transfused'), { status: 409 })
        }
      } else {
        const childExists = await BloodUnit.findOne({
          hospital: scope.hospitalId,
          donation: donation._id,
          componentType: { $ne: 'whole_blood' },
        }).session(session).lean()
        if (childExists) {
          throw Object.assign(new Error('Cannot create parent whole_blood unit after derived components already exist'), { status: 409 })
        }
      }

      const unitNumber = await nextIdentifier('BU')
      const [created] = await BloodUnit.create([{
        hospital: scope.hospitalId,
        unitNumber,
        donation: donation._id,
        componentType: b.componentType,
        bloodGroup: BLOOD_GROUPS.includes(b.bloodGroup) ? b.bloodGroup : donation.bloodGroupRecorded,
        volumeMl: Number(b.volumeMl),
        expiresAt: new Date(b.expiresAt),
        storageLocation: String(b.storageLocation || 'Quarantine Cold Storage').trim(),
        screeningStatus: donation.status === 'screened_pass' ? 'passed' : donation.status === 'screened_fail' ? 'failed' : 'pending',
        releaseStatus: 'quarantined',
        status: 'quarantined',
        history: [{ fromStatus: '', toStatus: 'quarantined', reason: `Prepared from donation ${donation.donationNumber}`, actor: req.user._id, at: new Date() }],
      }], { session })
      donation.componentsSeparated = true
      await donation.save({ session })
      unit = created
    })
    return res.status(201).json({ success: true, data: { unit } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate component unit for this donation (double-counting prevented)' })
    return next(err)
  } finally { await session.endSession() }
})

// ── Unit-Level Inventory, Release, Excursion, Return & Disposal ──────────────
router.get('/units', requirePermission('bloodbank:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.status && UNIT_STATUSES.includes(req.query.status)) filter.status = req.query.status
    if (req.query.bloodGroup && BLOOD_GROUPS.includes(req.query.bloodGroup)) filter.bloodGroup = req.query.bloodGroup
    if (req.query.componentType && COMPONENT_TYPES.includes(req.query.componentType)) filter.componentType = req.query.componentType
    const units = await BloodUnit.find(filter).populate('donation', 'donationNumber status').sort({ expiresAt: 1 }).limit(150).lean()
    return res.json({ success: true, data: { units } })
  } catch (err) { return next(err) }
})

router.post('/units/:id/release', requirePermission('bloodbank:release'), requireClinicalActivation, async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const unit = await BloodUnit.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!unit) return res.status(404).json({ success: false, message: 'Blood unit not found' })
    if (unit.status !== 'quarantined') return res.status(409).json({ success: false, message: `Only quarantined units can be released (current: ${unit.status})` })
    if (unit.screeningStatus !== 'passed') return res.status(409).json({ success: false, message: 'Mandatory screening must pass before releasing blood unit' })
    if (new Date(unit.expiresAt) <= new Date()) return res.status(409).json({ success: false, message: 'Cannot release an expired blood unit' })
    unit.releaseStatus = 'released'
    unit.status = 'available'
    unit.releasedBy = req.user._id
    unit.releasedAt = new Date()
    unit.history.push({ fromStatus: 'quarantined', toStatus: 'available', reason: String(req.body?.reason || 'Authorized release after screening').slice(0, 500), actor: req.user._id, at: new Date() })
    await unit.save()
    return res.json({ success: true, data: { unit } })
  } catch (err) { return next(err) }
})

router.post('/units/:id/excursion', requirePermission('bloodbank:inventory'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const unit = await BloodUnit.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!unit) return res.status(404).json({ success: false, message: 'Blood unit not found' })
    unit.temperatureExcursions.push({ recordedCondition: String(req.body?.recordedCondition || '').slice(0, 200), notes: String(req.body?.notes || '').slice(0, 500), recordedBy: req.user._id, at: new Date() })
    if (req.body?.quarantine !== false && ['available', 'reserved'].includes(unit.status)) {
      const prev = unit.status
      unit.status = 'quarantined'
      unit.releaseStatus = 'quarantined'
      unit.history.push({ fromStatus: prev, toStatus: 'quarantined', reason: 'Quarantined due to temperature excursion', actor: req.user._id, at: new Date() })
    }
    await unit.save()
    return res.json({ success: true, data: { unit } })
  } catch (err) { return next(err) }
})

router.post('/units/:id/return', requirePermission('bloodbank:issue'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const unit = await BloodUnit.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!unit) return res.status(404).json({ success: false, message: 'Blood unit not found' })
    if (unit.status !== 'issued') return res.status(409).json({ success: false, message: 'Only issued units can be returned' })
    // Returned units NEVER automatically return to available stock
    unit.status = 'returned'
    unit.releaseStatus = 'quarantined'
    unit.history.push({ fromStatus: 'issued', toStatus: 'returned', reason: String(req.body?.reason || 'Returned pending evaluation').slice(0, 500), actor: req.user._id, at: new Date() })
    await unit.save()
    return res.json({ success: true, data: { unit } })
  } catch (err) { return next(err) }
})

router.post('/units/:id/dispose', requirePermission('bloodbank:inventory'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const reason = String(req.body?.reason || '').trim()
    if (reason.length < 5) return res.status(400).json({ success: false, message: 'Disposal reason (min 5 chars) required' })
    const unit = await BloodUnit.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!unit) return res.status(404).json({ success: false, message: 'Blood unit not found' })
    if (['transfused', 'discarded'].includes(unit.status)) return res.status(409).json({ success: false, message: `Unit already ${unit.status}` })
    const prev = unit.status
    unit.status = 'discarded'
    unit.disposal = { reason, disposedBy: req.user._id, disposedAt: new Date() }
    unit.history.push({ fromStatus: prev, toStatus: 'discarded', reason, actor: req.user._id, at: new Date() })
    await unit.save()
    return res.json({ success: true, data: { unit } })
  } catch (err) { return next(err) }
})

// ── Patient Blood Requests & Crossmatch Compatibility ────────────────────────
router.get('/requests', requirePermission('bloodbank:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.status) filter.status = req.query.status
    if (req.query.sourceType && REQUEST_SOURCES.includes(req.query.sourceType)) filter.sourceType = req.query.sourceType
    const requests = await BloodBankRequest.find(filter)
      .populate('patient', 'patientId fullName age gender bloodGroup')
      .populate('emergencyCase', 'caseNumber triagePriority')
      .populate('surgeryCase', 'caseNumber procedureName')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()
    return res.json({ success: true, data: { requests } })
  } catch (err) { return next(err) }
})

router.post('/requests', requirePermission('bloodbank:request'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const requestKey = String(req.headers['idempotency-key'] || b.requestKey || '').trim().slice(0, 64)
    if (requestKey) {
      const dup = await BloodBankRequest.findOne({ hospital: scope.hospitalId, requestKey }).lean()
      if (dup) return res.status(200).json({ success: true, duplicate: true, data: { request: dup } })
    }
    const patient = await Patient.findOne({ ...(isObjectId(b.patient) ? { _id: b.patient } : { patientId: String(b.patientId || '').trim().toUpperCase() }), hospital: scope.hospitalId }).select('_id').lean()
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found in this hospital' })
    if (!COMPONENT_TYPES.includes(b.componentType) || !b.clinicalIndication) {
      return res.status(400).json({ success: false, message: 'componentType and clinicalIndication are required' })
    }
    const sourceType = REQUEST_SOURCES.includes(b.sourceType) ? b.sourceType : 'ipd'
    const urgency = URGENCIES.includes(b.urgency) ? b.urgency : (sourceType === 'emergency' ? 'emergency' : 'routine')
    const cfg = await BloodBankConfig.findOne({ hospital: scope.hospitalId }).lean()
    const catEntry = cfg?.componentCatalog?.find((c) => c.componentType === b.componentType)
    const qty = Math.min(Math.max(Math.floor(Number(b.quantity) || 1), 1), 20)
    const chargePaise = Number(b.chargePaise ?? ((catEntry?.approvedServiceChargePaise || 0) * qty))

    let surgeryCaseId = null
    if (b.surgeryCaseId && isObjectId(b.surgeryCaseId)) {
      const sc = await SurgeryCase.findOne({ _id: b.surgeryCaseId, hospital: scope.hospitalId })
      if (!sc) return res.status(404).json({ success: false, message: 'Surgery case not found' })
      surgeryCaseId = sc._id
      sc.bloodBankStub = { requested: true, bloodGroupNote: `${b.componentType} x${qty} (${urgency})`, status: 'active_phase_41f4' }
      await sc.save()
    }
    let emergencyCaseId = null
    if (b.emergencyCaseId && isObjectId(b.emergencyCaseId)) {
      const ec = await EmergencyCase.findOne({ _id: b.emergencyCaseId, hospital: scope.hospitalId }).select('_id').lean()
      if (!ec) return res.status(404).json({ success: false, message: 'Emergency case not found' })
      emergencyCaseId = ec._id
    }

    const requestNumber = await nextIdentifier('BBR')
    const created = await BloodBankRequest.create({
      hospital: scope.hospitalId,
      requestNumber,
      requestKey,
      patient: patient._id,
      sourceType,
      emergencyCase: emergencyCaseId,
      surgeryCase: surgeryCaseId,
      admission: isObjectId(b.admissionId) ? b.admissionId : null,
      componentType: b.componentType,
      quantity: qty,
      urgency,
      clinicalIndication: String(b.clinicalIndication).trim().slice(0, 1000),
      sampleRef: String(b.sampleRef || '').trim(),
      chargePaise: Math.max(0, Math.floor(chargePaise)),
      requestedBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { request: created } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate blood bank request prevented' })
    return next(err)
  }
})

router.post('/requests/:id/compatibility', requirePermission('bloodbank:compatibility'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const br = await BloodBankRequest.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!br) return res.status(404).json({ success: false, message: 'Blood request not found' })
    const b = req.body || {}
    if (!isObjectId(b.unitId) || !BLOOD_GROUPS.includes(b.patientBloodGroup) || !b.patientSampleRef || !['compatible', 'incompatible', 'pending', 'inconclusive'].includes(b.crossmatchResult)) {
      return res.status(400).json({ success: false, message: 'unitId, patientBloodGroup, patientSampleRef, and valid crossmatchResult are required' })
    }
    const unit = await BloodUnit.findOne({ _id: b.unitId, hospital: scope.hospitalId }).lean()
    if (!unit) return res.status(404).json({ success: false, message: 'Blood unit not found' })
    // Reject recording compatibility for a unit reserved/issued to a DIFFERENT patient
    if (unit.status === 'reserved' && String(unit.reservation?.patient) !== String(br.patient)) {
      return res.status(409).json({ success: false, message: 'Blood unit is reserved for a different patient' })
    }
    if (unit.status === 'issued' && String(unit.issuedTo?.patient) !== String(br.patient)) {
      return res.status(409).json({ success: false, message: 'Blood unit is issued to a different patient' })
    }
    const verified = Boolean(b.verified)
    br.compatibilityRecords.push({
      unit: unit._id,
      patientBloodGroup: b.patientBloodGroup,
      patientSampleRef: String(b.patientSampleRef).trim(),
      crossmatchResult: b.crossmatchResult,
      verified,
      notes: String(b.notes || '').slice(0, 1000),
      testedBy: req.user._id,
      verifiedBy: verified ? req.user._id : null,
      testedAt: new Date(),
      verifiedAt: verified ? new Date() : null,
    })
    await br.save()
    return res.status(201).json({ success: true, data: { request: br } })
  } catch (err) { return next(err) }
})

// ── Atomic Reservation, Issue & Controlled Emergency Release ─────────────────
router.post('/units/:id/reserve', requirePermission('bloodbank:reserve'), requireClinicalActivation, async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const { requestId } = req.body || {}
    if (!isObjectId(requestId)) return res.status(400).json({ success: false, message: 'Valid requestId required' })
    let updated
    await session.withTransaction(async () => {
      // Lock the unit's parent BloodDonation FIRST (shared lock with /donations/:id/components)
      const preUnit = await BloodUnit.findOne({ _id: req.params.id, hospital: scope.hospitalId }).select('donation').session(session).lean()
      if (!preUnit) throw Object.assign(new Error('Blood unit not found'), { status: 404 })
      await BloodDonation.findOneAndUpdate({ _id: preUnit.donation, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session })

      // Lock the request to serialize concurrent reservations & enforce quantity cap
      const br = await BloodBankRequest.findOneAndUpdate(
        { _id: requestId, hospital: scope.hospitalId },
        { $inc: { __v: 1 } },
        { session, returnDocument: 'after' }
      )
      if (!br) throw Object.assign(new Error('Blood request not found'), { status: 404 })
      const allocatedCount = await BloodUnit.countDocuments({
        hospital: scope.hospitalId,
        $or: [
          { 'reservation.request': br._id, status: 'reserved' },
          { 'issuedTo.request': br._id, status: { $in: ['issued', 'transfused'] } },
        ],
      }).session(session)
      if (allocatedCount >= br.quantity) {
        throw Object.assign(new Error(`Request quantity limit reached (${allocatedCount}/${br.quantity})`), { status: 409 })
      }

      const now = new Date()
      const holdMs = 24 * 3600_000
      const unit = await BloodUnit.findOneAndUpdate(
        { _id: req.params.id, hospital: scope.hospitalId, status: 'available', releaseStatus: 'released', expiresAt: { $gt: now } },
        {
          $set: {
            status: 'reserved',
            reservation: { request: br._id, patient: br.patient, reservedBy: req.user._id, reservedAt: now, expiresAt: new Date(now.getTime() + holdMs) },
          },
          $push: { history: { fromStatus: 'available', toStatus: 'reserved', reason: `Reserved for ${br.requestNumber}`, actor: req.user._id, at: now } },
        },
        { session, returnDocument: 'after' }
      )
      if (!unit) throw Object.assign(new Error('Unit is unavailable, expired, quarantined, recalled, or already reserved'), { status: 409 })
      // Prevent reserving a parent whole_blood unit if child components were already separated
      if (unit.componentType === 'whole_blood') {
        const child = await BloodUnit.findOne({ hospital: scope.hospitalId, donation: unit.donation, componentType: { $ne: 'whole_blood' } }).session(session).lean()
        if (child) throw Object.assign(new Error('Parent whole_blood unit cannot be reserved after component separation'), { status: 409 })
      }
      if (br.status === 'requested') { br.status = 'reserved'; await br.save({ session }) }
      updated = unit
    })
    return res.json({ success: true, data: { unit: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally { await session.endSession() }
})

router.post('/units/:id/issue', requirePermission('bloodbank:issue'), requireClinicalActivation, async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!isObjectId(b.requestId)) return res.status(400).json({ success: false, message: 'Valid requestId required' })
    const emergencyRelease = Boolean(b.emergencyRelease)
    if (emergencyRelease) {
      // Must be an authorized clinical actor (doctor with both release & assess capabilities),
      // never a checkbox or operational/admin-only role alone.
      if (req.user.role !== 'doctor' || !hasPerm(req.user, 'bloodbank:release') || !hasPerm(req.user, 'bloodbank:assess')) {
        return res.status(403).json({
          success: false,
          code: 'EMERGENCY_RELEASE_CLINICIAN_REQUIRED',
          message: 'Emergency release requires an authorized clinical doctor with bloodbank:release and bloodbank:assess permissions.',
        })
      }
      const cfg = await BloodBankConfig.findOne({ hospital: scope.hospitalId }).lean()
      if (!cfg?.emergencyReleaseEnabled) {
        return res.status(403).json({
          success: false,
          code: 'EMERGENCY_RELEASE_DISABLED',
          message: 'Emergency release is disabled until hospital clinical and legal acceptance is configured in Blood Bank settings.',
        })
      }
      if (String(b.emergencyReason || '').trim().length < 10) {
        return res.status(400).json({ success: false, message: 'Controlled emergency release requires an explicit emergencyReason (min 10 chars)' })
      }
      if (!String(b.outstandingChecks || '').trim()) {
        return res.status(400).json({ success: false, message: 'Controlled emergency release must document outstandingChecks' })
      }
      if (b.clinicianAcknowledgement !== true) {
        return res.status(400).json({ success: false, message: 'Controlled emergency release requires explicit clinicianAcknowledgement: true' })
      }
    }
    let updated
    await session.withTransaction(async () => {
      // Shared BloodDonation lock prevents concurrent parent-unit issue vs child-component separation
      const preUnit = await BloodUnit.findOne({ _id: req.params.id, hospital: scope.hospitalId }).select('donation').session(session).lean()
      if (!preUnit) throw Object.assign(new Error('Blood unit not found'), { status: 404 })
      await BloodDonation.findOneAndUpdate({ _id: preUnit.donation, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session })

      // Lock the request to serialize concurrent issuances & enforce quantity cap
      const br = await BloodBankRequest.findOneAndUpdate(
        { _id: b.requestId, hospital: scope.hospitalId },
        { $inc: { __v: 1 } },
        { session, returnDocument: 'after' }
      )
      if (!br) throw Object.assign(new Error('Blood request not found'), { status: 404 })
      const issuedCount = await BloodUnit.countDocuments({
        hospital: scope.hospitalId,
        'issuedTo.request': br._id,
        status: { $in: ['issued', 'transfused'] },
      }).session(session)
      if (issuedCount >= br.quantity) {
        throw Object.assign(new Error(`Request quantity limit already issued (${issuedCount}/${br.quantity})`), { status: 409 })
      }

      const now = new Date()
      const existing = await BloodUnit.findOne({ _id: req.params.id, hospital: scope.hospitalId }).session(session)
      if (!existing) throw Object.assign(new Error('Blood unit not found'), { status: 404 })
      if (existing.componentType === 'whole_blood') {
        const child = await BloodUnit.findOne({ hospital: scope.hospitalId, donation: existing.donation, componentType: { $ne: 'whole_blood' } }).session(session).lean()
        if (child) throw Object.assign(new Error('Parent whole_blood unit cannot be issued after component separation'), { status: 409 })
      }
      if (['recalled', 'rejected', 'discarded', 'issued', 'transfused', 'returned', 'expired'].includes(existing.status)) {
        throw Object.assign(new Error(`Unit cannot be issued in status: ${existing.status}`), { status: 409 })
      }
      if (new Date(existing.expiresAt) <= now) throw Object.assign(new Error('Cannot issue an expired blood unit'), { status: 409 })
      if (existing.status === 'reserved' && String(existing.reservation?.patient) !== String(br.patient)) {
        throw Object.assign(new Error('Unit is reserved for a different patient'), { status: 409 })
      }
      if (!emergencyRelease) {
        if (existing.releaseStatus !== 'released') throw Object.assign(new Error('Quarantined unit cannot be issued routinely'), { status: 409 })
        const compat = (br.compatibilityRecords || []).find((c) => String(c.unit) === String(existing._id) && c.crossmatchResult === 'compatible' && c.verified)
        if (!compat) throw Object.assign(new Error('Verified compatible crossmatch documentation is required before routine issue'), { status: 409 })
      }

      const issued = await BloodUnit.findOneAndUpdate(
        { _id: existing._id, hospital: scope.hospitalId, status: existing.status, releaseStatus: emergencyRelease ? existing.releaseStatus : 'released', expiresAt: { $gt: now } },
        {
          $set: {
            status: 'issued',
            issuedTo: {
              request: br._id,
              patient: br.patient,
              issuedBy: req.user._id,
              receivedBy: String(b.receivedBy || '').trim(),
              issuedAt: now,
              emergencyRelease,
              emergencyReason: emergencyRelease ? String(b.emergencyReason).trim() : '',
              outstandingChecks: emergencyRelease ? String(b.outstandingChecks).trim() : '',
              clinicianAcknowledgement: emergencyRelease ? true : false,
              reconciliationPending: emergencyRelease ? true : false,
            },
          },
          $push: { history: { fromStatus: existing.status, toStatus: 'issued', reason: emergencyRelease ? `EMERGENCY RELEASE: ${b.emergencyReason}` : `Issued for ${br.requestNumber}`, actor: req.user._id, at: now } },
        },
        { session, returnDocument: 'after' }
      )
      if (!issued) throw Object.assign(new Error('Unit status changed concurrently; issue aborted'), { status: 409 })
      br.status = issuedCount + 1 >= br.quantity ? 'issued' : 'partially_issued'
      await br.save({ session })
      updated = issued
    })
    return res.json({ success: true, data: { unit: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally { await session.endSession() }
})

// ── Post-Emergency-Release Reconciliation (Authorized & Audited) ────────────
router.post('/units/:id/reconcile-emergency', requirePermission('bloodbank:release'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const notes = String(req.body?.reconciliationNotes || '').trim()
    if (notes.length < 5) {
      return res.status(400).json({ success: false, message: 'reconciliationNotes (min 5 chars) required' })
    }
    const unit = await BloodUnit.findOneAndUpdate(
      { _id: req.params.id, hospital: scope.hospitalId, 'issuedTo.emergencyRelease': true, 'issuedTo.reconciliationPending': true },
      {
        $set: {
          'issuedTo.reconciliationPending': false,
          'issuedTo.reconciledBy': req.user._id,
          'issuedTo.reconciledAt': new Date(),
          'issuedTo.reconciliationNotes': notes.slice(0, 1000),
        },
        $push: { history: { fromStatus: 'issued', toStatus: 'issued', reason: `Emergency release reconciled: ${notes.slice(0, 200)}`, actor: req.user._id, at: new Date() } },
      },
      { returnDocument: 'after' }
    )
    if (!unit) return res.status(404).json({ success: false, message: 'Pending emergency-released blood unit not found' })
    await recordAudit(req, {
      action: 'bloodbank.emergency_release.reconcile',
      hospital: scope.hospitalId,
      resource: 'BloodUnit',
      resourceId: String(unit._id),
      details: { unitNumber: unit.unitNumber, reconciliationNotes: notes.slice(0, 300) },
    })
    return res.json({ success: true, data: { unit } })
  } catch (err) { return next(err) }
})

// ── Transfusion Documentation & Adverse Reactions ────────────────────────────
router.post('/transfusions', requirePermission('bloodbank:transfusion'), requireClinicalActivation, async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!isObjectId(b.unitId) || !isObjectId(b.requestId)) return res.status(400).json({ success: false, message: 'unitId and requestId required' })
    const [unit, br] = await Promise.all([
      BloodUnit.findOne({ _id: b.unitId, hospital: scope.hospitalId }),
      BloodBankRequest.findOne({ _id: b.requestId, hospital: scope.hospitalId }).lean(),
    ])
    if (!unit || !br) return res.status(404).json({ success: false, message: 'Unit or request not found' })
    if (unit.status !== 'issued' || String(unit.issuedTo?.patient) !== String(br.patient)) {
      return res.status(409).json({ success: false, message: 'Unit must be issued to this patient before documenting transfusion' })
    }
    const tx = await BloodTransfusion.create({
      hospital: scope.hospitalId,
      unit: unit._id,
      patient: br.patient,
      request: br._id,
      preAdministrationVerified: Boolean(b.preAdministrationVerified),
      observations: b.observation ? [{ vitals: String(b.observation.vitals || ''), note: String(b.observation.note || ''), actor: req.user._id, at: new Date() }] : [],
      disposition: b.disposition || 'completed',
      completedAt: new Date(),
      documentedBy: req.user._id,
    })
    unit.status = 'transfused'
    unit.history.push({ fromStatus: 'issued', toStatus: 'transfused', reason: 'Transfusion documented', actor: req.user._id, at: new Date() })
    await unit.save()
    return res.status(201).json({ success: true, data: { transfusion: tx } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'This blood unit already has a transfusion record (duplicate prevented)' })
    return next(err)
  }
})

router.post('/transfusions/:id/reaction', requirePermission('bloodbank:transfusion'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const tx = await BloodTransfusion.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!tx) return res.status(404).json({ success: false, message: 'Transfusion record not found' })
    tx.adverseReaction = {
      suspected: true,
      description: String(req.body?.description || '').slice(0, 2000),
      actionsTaken: String(req.body?.actionsTaken || '').slice(0, 2000),
      investigationStatus: 'open',
      reportedBy: req.user._id,
      reportedAt: new Date(),
    }
    tx.disposition = 'stopped_reaction'
    await tx.save()
    return res.json({ success: true, data: { transfusion: tx } })
  } catch (err) { return next(err) }
})

// ── Unit & Donation-Level Recall ─────────────────────────────────────────────
router.post('/recalls', requirePermission('bloodbank:recall'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const { scope: recallScope, targetUnitId, targetDonationId, reason } = req.body || {}
    if (!['unit', 'donation'].includes(recallScope) || String(reason || '').trim().length < 5) {
      return res.status(400).json({ success: false, message: 'scope (unit|donation) and reason (min 5 chars) are required' })
    }
    let recall
    await session.withTransaction(async () => {
      const unitFilter = { hospital: scope.hospitalId }
      if (recallScope === 'unit') {
        if (!isObjectId(targetUnitId)) throw Object.assign(new Error('Valid targetUnitId required'), { status: 400 })
        unitFilter._id = targetUnitId
      } else {
        if (!isObjectId(targetDonationId)) throw Object.assign(new Error('Valid targetDonationId required'), { status: 400 })
        unitFilter.donation = targetDonationId
      }
      const units = await BloodUnit.find(unitFilter).session(session)
      if (units.length === 0) throw Object.assign(new Error('No matching blood units found for recall'), { status: 404 })
      const previouslyIssued = units.filter((u) => ['issued', 'transfused'].includes(u.status)).map((u) => ({ unit: u._id, patient: u.issuedTo?.patient || null }))
      const now = new Date()
      for (const u of units) {
        if (!['transfused', 'discarded'].includes(u.status)) {
          const prev = u.status
          u.status = 'recalled'
          u.releaseStatus = 'rejected'
          u.reservation = { request: null, patient: null, reservedBy: null, reservedAt: null, expiresAt: null }
          u.history.push({ fromStatus: prev, toStatus: 'recalled', reason: `RECALL: ${reason}`, actor: req.user._id, at: now })
          await u.save({ session })
        }
      }
      const recallNumber = await nextIdentifier('BRC')
      const [created] = await BloodRecall.create([{
        hospital: scope.hospitalId,
        recallNumber,
        scope: recallScope,
        targetUnit: recallScope === 'unit' ? targetUnitId : null,
        targetDonation: recallScope === 'donation' ? targetDonationId : null,
        affectedUnits: units.map((u) => u._id),
        previouslyIssuedUnits: previouslyIssued,
        reason: String(reason).trim().slice(0, 1000),
        initiatedBy: req.user._id,
      }], { session })
      recall = created
    })
    void notifyStaff({ hospitalId: scope.hospitalId, roles: ['doctor', 'nursing_staff', 'hospital_admin'], title: `Blood Recall Initiated: ${recall.recallNumber}`, message: `Recall scope: ${recall.scope}. Review affected stock immediately.`, category: 'bloodbank', referenceId: String(recall._id) }).catch(() => {})
    return res.status(201).json({ success: true, data: { recall } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally { await session.endSession() }
})

// ── Canonical Billing (9 Modes, Zero Duplicate Ledger) ───────────────────────
router.get('/requests/:id/billing', requirePermission('bloodbank:billing'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const br = await BloodBankRequest.findOne({ _id: req.params.id, hospital: scope.hospitalId }).lean()
    if (!br) return res.status(404).json({ success: false, message: 'Blood request not found' })
    const payments = await Payment.find({ hospital: scope.hospitalId, serviceType: 'blood_bank', serviceReference: br._id }).lean()
    const pIds = payments.map((p) => p._id)
    const [invoices, refunds, ledger] = await Promise.all([
      Invoice.find({ hospital: scope.hospitalId, payment: { $in: pIds } }).lean(),
      Refund.find({ hospital: scope.hospitalId, payment: { $in: pIds } }).lean(),
      LedgerEntry.find({ hospital: scope.hospitalId, serviceType: 'blood_bank', serviceReference: String(br._id) }).lean(),
    ])
    const paidPaise = payments.filter((p) => ['captured', 'partially_refunded', 'refunded'].includes(p.status)).reduce((s, p) => s + p.amountPaise, 0)
    const refundedPaise = payments.reduce((s, p) => s + (p.refundPaise || 0), 0)
    const netPaidPaise = Math.max(0, paidPaise - refundedPaise)
    const outstandingPaise = br.status === 'cancelled' ? 0 : Math.max(0, br.chargePaise - netPaidPaise)
    return res.json({ success: true, data: { requestNumber: br.requestNumber, chargePaise: br.chargePaise, paidPaise, refundedPaise, netPaidPaise, outstandingPaise, paymentStatus: br.paymentStatus, payments, invoices, refunds, ledger } })
  } catch (err) { return next(err) }
})

router.post('/requests/:id/record-payment', requirePermission('bloodbank:billing'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const br = await BloodBankRequest.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!br) return res.status(404).json({ success: false, message: 'Blood request not found' })
    const paymentMode = String(req.body?.paymentMode || '').trim()
    if (!OFFLINE_PAYMENT_MODES.includes(paymentMode)) return res.status(400).json({ success: false, message: 'Invalid paymentMode' })
    const existing = await Payment.find({ hospital: scope.hospitalId, serviceType: 'blood_bank', serviceReference: br._id, status: { $in: ['captured', 'partially_refunded'] } }).lean()
    const already = existing.reduce((s, p) => s + Math.max(0, p.amountPaise - (p.refundPaise || 0)), 0)
    const remaining = Math.max(0, br.chargePaise - already)
    if (remaining <= 0) return res.status(409).json({ success: false, message: 'Already fully paid (duplicate charge prevented)' })
    const amountPaise = req.body?.amountPaise !== undefined ? Math.round(Number(req.body.amountPaise)) : remaining
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > remaining) return res.status(400).json({ success: false, message: `Amount must be 1..${remaining} paise` })
    const refNumber = String(req.body?.paymentReference || `OFFLINE-BB-${br.requestNumber}-${crypto.randomUUID().slice(0, 8)}`).trim()
    const payment = await Payment.create({
      paymentId: `PAY-${crypto.randomUUID()}`, hospital: scope.hospitalId, patient: br.patient, serviceType: 'blood_bank', serviceReference: br._id,
      amountPaise, currency: 'INR', status: 'created', paymentMethod: paymentMode, paymentMode, paymentReference: refNumber,
      authorizedBy: req.user._id, description: `Blood Bank Service: ${br.componentType} (${br.requestNumber})`, referenceNumber: refNumber,
      timeline: [{ status: 'created', source: 'bloodbank_billing', note: `Recorded offline (${paymentMode})` }],
    })
    const captured = await capture(payment, refNumber, paymentMode, 'bloodbank_billing')
    const invoice = await generateInvoice(captured)
    return res.status(201).json({ success: true, data: { payment: captured, invoice } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate payment prevented' })
    return next(err)
  }
})

// ── Unbounded MongoDB Aggregation Reports ────────────────────────────────────
router.get('/reports', requirePermission('bloodbank:reports'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }
    const [totalDonors, totalDonations, unitsByStatus, reqBySource, recalls, revAgg] = await Promise.all([
      BloodDonor.countDocuments(match),
      BloodDonation.countDocuments(match),
      BloodUnit.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      BloodBankRequest.aggregate([{ $match: match }, { $group: { _id: '$sourceType', count: { $sum: 1 } } }]),
      BloodRecall.countDocuments(match),
      BloodBankRequest.aggregate([{ $match: { ...match, status: { $ne: 'cancelled' } } }, { $group: { _id: null, totalBilledPaise: { $sum: '$chargePaise' }, totalCollectedPaise: { $sum: '$amountPaidPaise' } } }]),
    ])
    return res.json({
      success: true,
      data: {
        totalDonors, totalDonations, totalRecalls: recalls,
        unitsByStatus: Object.fromEntries(unitsByStatus.map((r) => [r._id, r.count])),
        requestsBySource: Object.fromEntries(reqBySource.map((r) => [r._id, r.count])),
        totalBilledPaise: revAgg[0]?.totalBilledPaise || 0,
        totalCollectedPaise: revAgg[0]?.totalCollectedPaise || 0,
      },
    })
  } catch (err) { return next(err) }
})

module.exports = router

