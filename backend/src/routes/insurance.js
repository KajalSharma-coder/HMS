const { Router } = require('express')
const mongoose = require('mongoose')
const crypto = require('node:crypto')
const {
  InsuranceProvider,
  TpaProvider,
  InsuranceTariff,
  InsurancePolicy,
  InsuranceCase,
  InsuranceClaim,
  InsuranceSettlement,
  PAYER_CATEGORIES,
  VERIFICATION_STATUSES,
  PREAUTH_STATUSES,
  CLAIM_STATUSES,
  CASE_MODES,
  ENCOUNTER_TYPES,
} = require('../models/Insurance')
const Patient = require('../models/Patient')
const Hospital = require('../models/Hospital')
const Payment = require('../models/Payment')
const Invoice = require('../models/Invoice')
const LedgerEntry = require('../models/LedgerEntry')
const { protect, requirePermission } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { requirePatientPortal } = require('../middleware/patientPortal')
const { resolveHospital } = require('../services/tenant')
const { nextIdentifier } = require('../services/sequence')
const { recordAudit } = require('../utils/audit')

const router = Router()
const isObjectId = (v) => mongoose.isValidObjectId(v)

// Pure integer-paise co-payment / deductible / limit calculator (zero float rounding drift)
function calculatePatientResponsibilityPaise(grossPaise, policy, nonCoveredPaise = 0) {
  const gross = Math.max(0, Math.floor(Number(grossPaise) || 0))
  const nonCov = Math.min(gross, Math.max(0, Math.floor(Number(nonCoveredPaise) || 0)))
  const eligible = Math.max(0, gross - nonCov)
  const deductible = Math.min(eligible, Math.max(0, Math.floor(Number(policy?.deductiblePaise) || 0)))
  const afterDeductible = Math.max(0, eligible - deductible)
  let copay = 0
  if (policy?.copayType === 'fixed') {
    copay = Math.min(afterDeductible, Math.max(0, Math.floor(Number(policy.copayValue) || 0)))
  } else if (policy?.copayType === 'percent') {
    const pct = Math.min(100, Math.max(0, Number(policy.copayValue) || 0))
    copay = Math.round((afterDeductible * pct) / 100)
  }
  const netBeforeCap = Math.max(0, afterDeductible - copay)
  const availCap = Math.max(0, Math.floor(Number(policy?.availableCoveragePaise) || 0))
  const estimatedInsurerPaise = Math.min(netBeforeCap, availCap)
  const estimatedPatientPaise = Math.max(0, gross - estimatedInsurerPaise)
  return { grossPaise: gross, nonCoveredPaise: nonCov, deductibleAppliedPaise: deductible, copayAppliedPaise: copay, estimatedInsurerPaise, estimatedPatientPaise }
}

const CLAIM_TRANSITIONS = Object.freeze({
  draft: ['documentation_pending', 'ready_for_submission', 'submitted', 'cancelled'],
  documentation_pending: ['ready_for_submission', 'submitted', 'cancelled'],
  ready_for_submission: ['submitted', 'cancelled'],
  submitted: ['under_review', 'query_raised', 'approved', 'partially_approved', 'rejected', 'cancelled'],
  under_review: ['query_raised', 'approved', 'partially_approved', 'rejected'],
  query_raised: ['response_submitted', 'cancelled'],
  response_submitted: ['under_review', 'query_raised', 'approved', 'partially_approved', 'rejected'],
  approved: ['settlement_pending', 'partially_settled', 'settled'],
  partially_approved: ['appeal_pending', 'settlement_pending', 'partially_settled', 'settled'],
  rejected: ['appeal_pending', 'closed'],
  appeal_pending: ['under_review', 'approved', 'partially_approved', 'rejected', 'closed'],
  settlement_pending: ['partially_settled', 'settled'],
  partially_settled: ['settled', 'closed'],
  settled: ['closed'],
  closed: [],
  cancelled: [],
})

// ── Deployment Safety: Fail-Closed Index Write-Guard ─────────────────────────
const REQUIRED_INDEXES = [
  { model: InsuranceProvider, name: 'hospital_1_code_1', unique: true },
  { model: TpaProvider, name: 'hospital_1_code_1', unique: true },
  { model: InsuranceTariff, name: 'hospital_1_code_1', unique: true },
  { model: InsurancePolicy, name: 'hospital_1_patient_1_policyNumber_1', unique: true },
  { model: InsuranceCase, name: 'hospital_1_caseNumber_1', unique: true },
  { model: InsuranceCase, name: 'hospital_1_requestKey_1', unique: true },
  { model: InsuranceClaim, name: 'hospital_1_claimNumber_1', unique: true },
  { model: InsuranceClaim, name: 'hospital_1_invoice_1_payerRole_1', unique: true },
  { model: InsuranceSettlement, name: 'hospital_1_settlementReference_1', unique: true },
  { model: InsuranceSettlement, name: 'hospital_1_bankReference_1', unique: true },
]

let cachedIndexOkUntil = 0
async function verifyInsuranceIndexes() {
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

async function requireInsuranceIndexes(req, res, next) {
  try {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next()
    const check = await verifyInsuranceIndexes()
    if (!check.ok) {
      return res.status(503).json({
        success: false,
        code: 'INSURANCE_INDEXES_NOT_READY',
        message: 'Insurance writes are disabled until required database uniqueness indexes are verified.',
        missingIndexes: check.missing,
      })
    }
    return next()
  } catch (err) { return next(err) }
}

// ── Patient Portal Privacy-Safe Summary (No Internal Negotiations/Notes) ─────
router.get('/portal/:slug/summary', requirePatientPortal, async (req, res, next) => {
  try {
    const hospital = await Hospital.findOne({ publicSlug: req.params.slug, isActive: true }).select('_id').lean()
    if (!hospital || String(hospital._id) !== String(req.patientPortal.hospitalId)) {
      return res.status(403).json({ success: false, message: 'Forbidden' })
    }
    const [policies, cases, claims] = await Promise.all([
      InsurancePolicy.find({ hospital: hospital._id, patient: req.patientPortal.patientId }).select('policyNumber validFrom validTo sumInsuredPaise availableCoveragePaise verificationStatus').lean(),
      InsuranceCase.find({ hospital: hospital._id, patient: req.patientPortal.patientId }).select('caseNumber mode preAuthStatus requestedCoveragePaise approvedCoveragePaise').lean(),
      InsuranceClaim.find({ hospital: hospital._id, patient: req.patientPortal.patientId }).select('claimNumber status claimedPaise approvedPaise patientResponsibilityPaise settledPaise').lean(),
    ])
    return res.json({ success: true, data: { policies, cases, claims } })
  } catch (err) { return next(err) }
})

router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'insurance' }))
router.use(requireInsuranceIndexes)

// ── Summary Dashboard ────────────────────────────────────────────────────────
router.get('/summary', requirePermission('insurance:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }
    const [providers, tpas, policies, pendingPreAuth, claimsByStatus, idx] = await Promise.all([
      InsuranceProvider.countDocuments({ ...match, isActive: true }),
      TpaProvider.countDocuments({ ...match, isActive: true }),
      InsurancePolicy.countDocuments(match),
      InsuranceCase.countDocuments({ ...match, preAuthStatus: { $in: ['submitted', 'under_review', 'info_requested'] } }),
      InsuranceClaim.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, claimedPaise: { $sum: '$claimedPaise' }, approvedPaise: { $sum: '$approvedPaise' }, settledPaise: { $sum: '$settledPaise' } } }]),
      verifyInsuranceIndexes(),
    ])
    const totalClaimedPaise = claimsByStatus.reduce((s, r) => s + r.claimedPaise, 0)
    const totalApprovedPaise = claimsByStatus.reduce((s, r) => s + r.approvedPaise, 0)
    const totalSettledPaise = claimsByStatus.reduce((s, r) => s + r.settledPaise, 0)
    return res.json({
      success: true,
      data: {
        providers, tpas, policies, pendingPreAuth,
        totalClaims: claimsByStatus.reduce((s, r) => s + r.count, 0),
        totalClaimedPaise, totalApprovedPaise, totalSettledPaise,
        receivablePaise: Math.max(0, totalApprovedPaise - totalSettledPaise),
        indexesReady: idx.ok,
        claimsByStatus: Object.fromEntries(claimsByStatus.map((r) => [r._id, r.count])),
      },
    })
  } catch (err) { return next(err) }
})

// ── Insurers, TPAs & Tariffs ─────────────────────────────────────────────────
router.get('/providers', requirePermission('insurance:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const providers = await InsuranceProvider.find({ hospital: scope.hospitalId }).sort({ name: 1 }).limit(150).lean()
    return res.json({ success: true, data: { providers } })
  } catch (err) { return next(err) }
})

router.post('/providers', requirePermission('insurance:providers'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.code || !b.name) return res.status(400).json({ success: false, message: 'code and name required' })
    const provider = await InsuranceProvider.create({
      hospital: scope.hospitalId, code: String(b.code).trim().toUpperCase(), name: String(b.name).trim(),
      category: PAYER_CATEGORIES.includes(b.category) ? b.category : 'private',
      contactName: String(b.contactName || ''), contactEmail: String(b.contactEmail || ''), contactPhone: String(b.contactPhone || ''),
      claimsEmail: String(b.claimsEmail || ''), networkHospital: Boolean(b.networkHospital), cashlessEnabled: Boolean(b.cashlessEnabled),
      settlementTermsDays: Math.min(Math.max(Number(b.settlementTermsDays) || 30, 0), 365),
    })
    return res.status(201).json({ success: true, data: { provider } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Insurer code already exists' })
    return next(err)
  }
})

router.get('/tpas', requirePermission('insurance:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const tpas = await TpaProvider.find({ hospital: scope.hospitalId }).populate('associatedInsurers', 'code name').sort({ name: 1 }).limit(150).lean()
    return res.json({ success: true, data: { tpas } })
  } catch (err) { return next(err) }
})

router.post('/tpas', requirePermission('insurance:providers'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.code || !b.name) return res.status(400).json({ success: false, message: 'code and name required' })
    const tpa = await TpaProvider.create({
      hospital: scope.hospitalId, code: String(b.code).trim().toUpperCase(), name: String(b.name).trim(),
      associatedInsurers: Array.isArray(b.associatedInsurers) ? b.associatedInsurers.filter(isObjectId) : [],
      contactEmail: String(b.contactEmail || ''), contactPhone: String(b.contactPhone || ''), claimsChannel: String(b.claimsChannel || 'manual_portal'),
    })
    return res.status(201).json({ success: true, data: { tpa } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'TPA code already exists' })
    return next(err)
  }
})

router.post('/tariffs', requirePermission('insurance:manage'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!b.code || !b.name) return res.status(400).json({ success: false, message: 'code and name required' })
    const tariff = await InsuranceTariff.create({
      hospital: scope.hospitalId, code: String(b.code).trim().toUpperCase(), name: String(b.name).trim(),
      insurer: isObjectId(b.insurerId) ? b.insurerId : null, category: PAYER_CATEGORIES.includes(b.category) ? b.category : 'private',
      packageRatePaise: Math.max(0, Math.floor(Number(b.packageRatePaise) || 0)),
      roomRateCapPaise: Math.max(0, Math.floor(Number(b.roomRateCapPaise) || 0)),
      contractReference: String(b.contractReference || ''),
    })
    return res.status(201).json({ success: true, data: { tariff } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Tariff code already exists' })
    return next(err)
  }
})

// ── Patient Insurance Policies & Verification ────────────────────────────────
router.get('/policies', requirePermission('insurance:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.patient && isObjectId(req.query.patient)) filter.patient = req.query.patient
    if (req.query.verificationStatus && VERIFICATION_STATUSES.includes(req.query.verificationStatus)) filter.verificationStatus = req.query.verificationStatus
    const policies = await InsurancePolicy.find(filter).populate('patient', 'patientId fullName').populate('insurer', 'code name').populate('tpa', 'code name').sort({ createdAt: -1 }).limit(150).lean()
    return res.json({ success: true, data: { policies } })
  } catch (err) { return next(err) }
})

router.post('/policies', requirePermission('insurance:policies'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const patient = await Patient.findOne({ ...(isObjectId(b.patient) ? { _id: b.patient } : { patientId: String(b.patientId || '').trim().toUpperCase() }), hospital: scope.hospitalId }).select('_id').lean()
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found in this hospital' })
    const insurer = await InsuranceProvider.findOne({ _id: b.insurerId, hospital: scope.hospitalId }).select('_id').lean()
    if (!insurer) return res.status(404).json({ success: false, message: 'Insurer not found in this hospital' })
    if (!b.policyNumber || !b.validFrom || !b.validTo) return res.status(400).json({ success: false, message: 'policyNumber, validFrom, validTo required' })
    const sum = Math.max(0, Math.floor(Number(b.sumInsuredPaise) || 0))
    const avail = b.availableCoveragePaise !== undefined ? Math.max(0, Math.floor(Number(b.availableCoveragePaise))) : sum
    const policy = await InsurancePolicy.create({
      hospital: scope.hospitalId, patient: patient._id, insurer: insurer._id, tpa: isObjectId(b.tpaId) ? b.tpaId : null,
      policyNumber: String(b.policyNumber).trim().toUpperCase(), memberId: String(b.memberId || ''), policyholderName: String(b.policyholderName || ''),
      validFrom: new Date(b.validFrom), validTo: new Date(b.validTo), sumInsuredPaise: sum, availableCoveragePaise: avail,
      copayType: ['none', 'fixed', 'percent'].includes(b.copayType) ? b.copayType : 'none',
      copayValue: Math.max(0, Number(b.copayValue) || 0),
      deductiblePaise: Math.max(0, Math.floor(Number(b.deductiblePaise) || 0)),
      roomLimitPaise: Math.max(0, Math.floor(Number(b.roomLimitPaise) || 0)),
      exclusions: String(b.exclusions || ''), verificationStatus: 'unverified', createdBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { policy } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate policy number for this patient' })
    return next(err)
  }
})

router.post('/policies/:id/verify', requirePermission('insurance:verify'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const { status, source, reference, notes, availableCoveragePaise } = req.body || {}
    if (!VERIFICATION_STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid verification status' })
    const policy = await InsurancePolicy.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!policy) return res.status(404).json({ success: false, message: 'Policy not found' })
    policy.verificationStatus = status
    if (availableCoveragePaise !== undefined) policy.availableCoveragePaise = Math.max(0, Math.floor(Number(availableCoveragePaise)))
    policy.verificationHistory.push({ status, source: String(source || ''), reference: String(reference || ''), notes: String(notes || ''), verifiedBy: req.user._id, at: new Date() })
    await policy.save()
    return res.json({ success: true, data: { policy } })
  } catch (err) { return next(err) }
})

// Pure calculation preview endpoint
router.post('/calculate-responsibility', requirePermission('insurance:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const policy = await InsurancePolicy.findOne({ _id: req.body?.policyId, hospital: scope.hospitalId }).lean()
    if (!policy) return res.status(404).json({ success: false, message: 'Policy not found' })
    return res.json({ success: true, data: calculatePatientResponsibilityPaise(req.body?.grossPaise, policy, req.body?.nonCoveredPaise) })
  } catch (err) { return next(err) }
})

// ── Insurance Cases, Pre-Authorization & Enhancements ────────────────────────
router.get('/cases', requirePermission('insurance:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const cases = await InsuranceCase.find({ hospital: scope.hospitalId }).populate('patient', 'patientId fullName').populate('primaryPolicy', 'policyNumber verificationStatus').sort({ createdAt: -1 }).limit(150).lean()
    return res.json({ success: true, data: { cases } })
  } catch (err) { return next(err) }
})

router.post('/cases', requirePermission('insurance:create'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const requestKey = String(req.headers['idempotency-key'] || b.requestKey || '').trim().slice(0, 64)
    if (requestKey) {
      const dup = await InsuranceCase.findOne({ hospital: scope.hospitalId, requestKey }).lean()
      if (dup) return res.status(200).json({ success: true, duplicate: true, data: { insuranceCase: dup } })
    }
    const policy = await InsurancePolicy.findOne({ _id: b.primaryPolicyId, hospital: scope.hospitalId }).lean()
    if (!policy) return res.status(404).json({ success: false, message: 'Primary policy not found in this hospital' })
    const caseNumber = await nextIdentifier('INS')
    const ic = await InsuranceCase.create({
      hospital: scope.hospitalId, caseNumber, requestKey, patient: policy.patient,
      encounterType: ENCOUNTER_TYPES.includes(b.encounterType) ? b.encounterType : 'ipd',
      appointment: isObjectId(b.appointmentId) ? b.appointmentId : null,
      admission: isObjectId(b.admissionId) ? b.admissionId : null,
      emergencyCase: isObjectId(b.emergencyCaseId) ? b.emergencyCaseId : null,
      surgeryCase: isObjectId(b.surgeryCaseId) ? b.surgeryCaseId : null,
      primaryPolicy: policy._id, secondaryPolicy: isObjectId(b.secondaryPolicyId) ? b.secondaryPolicyId : null,
      mode: CASE_MODES.includes(b.mode) ? b.mode : 'cashless',
      treatmentSummary: String(b.treatmentSummary || '').slice(0, 2000),
      estimatedChargesPaise: Math.max(0, Math.floor(Number(b.estimatedChargesPaise) || 0)),
      requestedCoveragePaise: Math.max(0, Math.floor(Number(b.requestedCoveragePaise) || 0)),
      coordinator: req.user._id, createdBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { insuranceCase: ic } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate insurance case prevented' })
    return next(err)
  }
})

router.post('/cases/:id/preauth', requirePermission('insurance:preauth'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    if (!PREAUTH_STATUSES.includes(b.status)) return res.status(400).json({ success: false, message: 'Invalid preAuth status' })
    const ic = await InsuranceCase.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!ic) return res.status(404).json({ success: false, message: 'Insurance case not found' })
    const approved = Math.max(0, Math.floor(Number(b.approvedAmountPaise) || 0))
    const version = (ic.preAuthVersions?.length || 0) + 1
    ic.preAuthStatus = b.status
    if (['approved', 'partially_approved'].includes(b.status)) ic.approvedCoveragePaise = approved
    ic.preAuthVersions.push({ version, status: b.status, requestedAmountPaise: Math.max(0, Math.floor(Number(b.requestedAmountPaise ?? ic.requestedCoveragePaise))), approvedAmountPaise: approved, externalReference: String(b.externalReference || ''), source: String(b.source || 'manual'), notes: String(b.notes || ''), recordedBy: req.user._id, at: new Date() })
    await ic.save()
    return res.json({ success: true, data: { insuranceCase: ic } })
  } catch (err) { return next(err) }
})

router.post('/cases/:id/enhancements', requirePermission('insurance:preauth'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const enhancementKey = String(req.headers['idempotency-key'] || b.enhancementKey || '').trim().slice(0, 64)
    const reqAdd = Math.floor(Number(b.requestedAdditionalPaise) || 0)
    if (!enhancementKey || reqAdd <= 0) return res.status(400).json({ success: false, message: 'enhancementKey and positive requestedAdditionalPaise required' })
    let updated, duplicate = false
    await session.withTransaction(async () => {
      const ic = await InsuranceCase.findOneAndUpdate({ _id: req.params.id, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session, returnDocument: 'after' })
      if (!ic) throw Object.assign(new Error('Insurance case not found'), { status: 404 })
      if ((ic.enhancements || []).some((e) => e.enhancementKey === enhancementKey)) { duplicate = true; updated = ic; return }
      const status = ['requested', 'approved', 'partially_approved', 'rejected'].includes(b.status) ? b.status : 'requested'
      const approvedAdd = ['approved', 'partially_approved'].includes(status) ? Math.max(0, Math.floor(Number(b.approvedAdditionalPaise) || 0)) : 0
      ic.enhancements.push({ enhancementKey, requestedAdditionalPaise: reqAdd, approvedAdditionalPaise: approvedAdd, justification: String(b.justification || ''), externalReference: String(b.externalReference || ''), status, recordedBy: req.user._id, at: new Date() })
      // Only increase approvedCoveragePaise when an insurer decision actually approves additional coverage
      if (approvedAdd > 0) ic.approvedCoveragePaise += approvedAdd
      await ic.save({ session })
      updated = ic
    })
    return res.status(duplicate ? 200 : 201).json({ success: true, duplicate, data: { insuranceCase: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally { await session.endSession() }
})

// ── Claims Lifecycle, Queries & Adjudication ─────────────────────────────────
router.get('/claims', requirePermission('insurance:view'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const filter = { hospital: scope.hospitalId }
    if (req.query.status && CLAIM_STATUSES.includes(req.query.status)) filter.status = req.query.status
    const claims = await InsuranceClaim.find(filter).populate('patient', 'patientId fullName').populate('insurer', 'code name').sort({ createdAt: -1 }).limit(150).lean()
    return res.json({ success: true, data: { claims } })
  } catch (err) { return next(err) }
})

router.post('/claims', requirePermission('insurance:claims'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const payerRole = b.payerRole === 'secondary' ? 'secondary' : 'primary'
    const claimedPaise = Math.floor(Number(b.claimedPaise) || 0)
    if (claimedPaise <= 0) return res.status(400).json({ success: false, message: 'Positive claimedPaise required' })

    let created, calc
    await session.withTransaction(async () => {
      const ic = await InsuranceCase.findOne({ _id: b.insuranceCaseId, hospital: scope.hospitalId }).session(session).lean()
      if (!ic) throw Object.assign(new Error('Insurance case not found'), { status: 404 })
      const policyId = payerRole === 'secondary' ? ic.secondaryPolicy : ic.primaryPolicy
      if (!policyId) throw Object.assign(new Error(`No ${payerRole} policy configured on this case`), { status: 400 })
      const policy = await InsurancePolicy.findOne({ _id: policyId, hospital: scope.hospitalId }).session(session).lean()
      if (!policy) throw Object.assign(new Error('Policy not found in this hospital'), { status: 404 })

      // Invoice-level serialization lock prevents concurrent primary + secondary claims
      // from collectively exceeding the canonical Invoice billable amount.
      if (b.invoiceId && isObjectId(b.invoiceId)) {
        const inv = await Invoice.findOneAndUpdate(
          { _id: b.invoiceId, hospital: scope.hospitalId },
          { $inc: { __v: 1 } },
          { session, returnDocument: 'after' }
        )
        if (!inv) throw Object.assign(new Error('Invoice not found in this hospital'), { status: 404 })
        const existingClaims = await InsuranceClaim.find({
          hospital: scope.hospitalId,
          invoice: inv._id,
          status: { $nin: ['cancelled', 'rejected'] },
        }).select('claimedPaise').session(session).lean()
        const alreadyClaimed = existingClaims.reduce((s, c) => s + Number(c.claimedPaise || 0), 0)
        if (alreadyClaimed + claimedPaise > Number(inv.amountPaise || 0)) {
          throw Object.assign(
            new Error(`Combined claims (${alreadyClaimed + claimedPaise} paise) exceed invoice billable amount (${inv.amountPaise} paise)`),
            { status: 409 }
          )
        }
      }

      calc = calculatePatientResponsibilityPaise(claimedPaise, policy, b.nonCoveredPaise)
      const claimNumber = await nextIdentifier('CLM')
      const [claim] = await InsuranceClaim.create([{
        hospital: scope.hospitalId, claimNumber, requestKey: String(req.headers['idempotency-key'] || b.requestKey || '').trim().slice(0, 64),
        insuranceCase: ic._id, patient: ic.patient, policy: policy._id, insurer: policy.insurer, tpa: policy.tpa || null,
        invoice: isObjectId(b.invoiceId) ? b.invoiceId : null, payerRole,
        claimedPaise, nonCoveredPaise: calc.nonCoveredPaise, deductibleAppliedPaise: calc.deductibleAppliedPaise, copayAppliedPaise: calc.copayAppliedPaise,
        patientResponsibilityPaise: calc.estimatedPatientPaise, status: 'draft',
        statusHistory: [{ fromStatus: '', toStatus: 'draft', reason: 'Claim drafted', actor: req.user._id, at: new Date() }],
        createdBy: req.user._id,
      }], { session })
      created = claim
    })

    return res.status(201).json({ success: true, data: { claim: created, calculation: calc } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate claim for this invoice/payer prevented' })
    return next(err)
  } finally { await session.endSession() }
})

router.patch('/claims/:id/status', requirePermission('insurance:claims'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const nextStatus = String(req.body?.status || '').trim()
    const claim = await InsuranceClaim.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!claim) return res.status(404).json({ success: false, message: 'Claim not found' })
    if (!(CLAIM_TRANSITIONS[claim.status] || []).includes(nextStatus)) {
      return res.status(409).json({ success: false, message: `Invalid claim transition from ${claim.status} to ${nextStatus}` })
    }
    const prev = claim.status
    claim.status = nextStatus
    if (nextStatus === 'submitted' && !claim.submittedAt) claim.submittedAt = new Date()
    claim.statusHistory.push({ fromStatus: prev, toStatus: nextStatus, reason: String(req.body?.reason || '').slice(0, 500), actor: req.user._id, at: new Date() })
    await claim.save()
    return res.json({ success: true, data: { claim } })
  } catch (err) { return next(err) }
})

router.post('/claims/:id/queries', requirePermission('insurance:claims'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const claim = await InsuranceClaim.findOne({ _id: req.params.id, hospital: scope.hospitalId })
    if (!claim) return res.status(404).json({ success: false, message: 'Claim not found' })
    const b = req.body || {}
    const kind = ['query', 'response', 'appeal'].includes(b.kind) ? b.kind : 'query'
    claim.queries.push({ kind, message: String(b.message || '').slice(0, 2000), externalRef: String(b.externalRef || ''), actor: req.user._id, at: new Date() })
    await claim.save()
    return res.status(201).json({ success: true, data: { claim } })
  } catch (err) { return next(err) }
})

router.post('/claims/:id/adjudicate', requirePermission('insurance:adjudicate'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const approved = Math.max(0, Math.floor(Number(b.approvedPaise) || 0))
    const rejected = Math.max(0, Math.floor(Number(b.rejectedPaise) || 0))
    const deduction = Math.max(0, Math.floor(Number(b.deductionPaise) || 0))

    let updated
    await session.withTransaction(async () => {
      const claim = await InsuranceClaim.findOneAndUpdate({ _id: req.params.id, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session, returnDocument: 'after' })
      if (!claim) throw Object.assign(new Error('Claim not found'), { status: 404 })
      if (approved + rejected + deduction > claim.claimedPaise) {
        throw Object.assign(new Error('approved + rejected + deduction cannot exceed claimedPaise'), { status: 400 })
      }
      // Invoice-level lock prevents concurrent adjudications from approving more than inv.amountPaise
      if (claim.invoice && approved > 0) {
        const inv = await Invoice.findOneAndUpdate({ _id: claim.invoice, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session, returnDocument: 'after' })
        if (inv) {
          const others = await InsuranceClaim.find({ hospital: scope.hospitalId, invoice: inv._id, _id: { $ne: claim._id }, status: { $nin: ['cancelled', 'rejected'] } }).select('approvedPaise').session(session).lean()
          const otherApproved = others.reduce((s, c) => s + Number(c.approvedPaise || 0), 0)
          if (otherApproved + approved > Number(inv.amountPaise || 0)) {
            throw Object.assign(new Error(`Combined approved amounts (${otherApproved + approved} paise) exceed invoice amount (${inv.amountPaise} paise)`), { status: 409 })
          }
        }
      }
      const prev = claim.status
      claim.approvedPaise = approved
      claim.rejectedPaise = rejected
      claim.deductionPaise = deduction
      if (b.patientResponsibilityPaise !== undefined) claim.patientResponsibilityPaise = Math.max(0, Math.floor(Number(b.patientResponsibilityPaise)))
      claim.adjudicationReference = String(b.adjudicationReference || '')
      claim.adjudicationNotes = String(b.adjudicationNotes || '')
      claim.status = approved === 0 ? 'rejected' : approved < claim.claimedPaise ? 'partially_approved' : 'approved'
      claim.statusHistory.push({ fromStatus: prev, toStatus: claim.status, reason: `Adjudicated: ${claim.adjudicationReference}`, actor: req.user._id, at: new Date() })
      await claim.save({ session })
      updated = claim
    })
    return res.json({ success: true, data: { claim: updated } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally { await session.endSession() }
})

// ── Settlements & Transaction-Safe Bulk Allocation ───────────────────────────
router.post('/settlements', requirePermission('insurance:settle'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const b = req.body || {}
    const received = Math.floor(Number(b.receivedPaise) || 0)
    if (!b.settlementReference || !isObjectId(b.insurerId) || received <= 0) {
      return res.status(400).json({ success: false, message: 'settlementReference, insurerId, and positive receivedPaise required' })
    }
    const insurer = await InsuranceProvider.findOne({ _id: b.insurerId, hospital: scope.hospitalId }).select('_id').lean()
    if (!insurer) return res.status(404).json({ success: false, message: 'Insurer not found in this hospital' })
    const bankRef = String(b.bankReference || '').trim()
    if (bankRef) {
      const dupBank = await InsuranceSettlement.findOne({ hospital: scope.hospitalId, bankReference: bankRef }).select('_id').lean()
      if (dupBank) return res.status(409).json({ success: false, message: 'Duplicate bank reference prevented' })
    }
    const settlement = await InsuranceSettlement.create({
      hospital: scope.hospitalId, settlementReference: String(b.settlementReference).trim().toUpperCase(),
      insurer: b.insurerId, tpa: isObjectId(b.tpaId) ? b.tpaId : null,
      paymentDate: b.paymentDate ? new Date(b.paymentDate) : new Date(),
      paymentMode: b.paymentMode || 'bank_transfer', bankReference: bankRef,
      receivedPaise: received, recordedBy: req.user._id,
    })
    return res.status(201).json({ success: true, data: { settlement } })
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Duplicate settlement reference prevented' })
    return next(err)
  }
})

router.post('/settlements/:id/allocate', requirePermission('insurance:reconcile'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const { claimId, amountPaise } = req.body || {}
    const amt = Math.floor(Number(amountPaise) || 0)
    if (!isObjectId(claimId) || amt <= 0) return res.status(400).json({ success: false, message: 'claimId and positive amountPaise required' })

    let result
    await session.withTransaction(async () => {
      // Lock BOTH settlement AND claim inside the transaction to prevent over-allocation races
      const settlement = await InsuranceSettlement.findOneAndUpdate({ _id: req.params.id, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session, returnDocument: 'after' })
      if (!settlement) throw Object.assign(new Error('Settlement not found'), { status: 404 })
      const available = settlement.receivedPaise - settlement.allocatedPaise
      if (amt > available) throw Object.assign(new Error(`Allocation exceeds available settlement funds (${amt} > ${available})`), { status: 409 })

      const claim = await InsuranceClaim.findOneAndUpdate({ _id: claimId, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session, returnDocument: 'after' })
      if (!claim) throw Object.assign(new Error('Claim not found'), { status: 404 })
      const maxForClaim = Math.max(0, claim.approvedPaise - claim.settledPaise)
      if (amt > maxForClaim) throw Object.assign(new Error(`Allocation exceeds approved unpaid balance (${amt} > ${maxForClaim})`), { status: 409 })

      // Invoice-level serialization lock prevents concurrent settlements against DIFFERENT
      // claims (primary + secondary) linked to the same Invoice from exceeding amountPaise.
      if (claim.invoice) {
        const inv = await Invoice.findOneAndUpdate(
          { _id: claim.invoice, hospital: scope.hospitalId },
          { $inc: { __v: 1 } },
          { session, returnDocument: 'after' }
        )
        if (inv) {
          const [allInvClaims, patientPayments] = await Promise.all([
            InsuranceClaim.find({ hospital: scope.hospitalId, invoice: inv._id }).select('settledPaise').session(session).lean(),
            Payment.find({
              hospital: scope.hospitalId,
              serviceType: inv.serviceType,
              serviceReference: mongoose.isValidObjectId(inv.serviceReference) ? new mongoose.Types.ObjectId(inv.serviceReference) : inv.serviceReference,
              status: { $in: ['captured', 'partially_refunded'] },
            }).select('amountPaise refundPaise').session(session).lean(),
          ])
          const totalSettledInv = allInvClaims.reduce((s, c) => s + Number(c.settledPaise || 0), 0)
          const patientNetPaidPaise = patientPayments.reduce((s, p) => s + Math.max(0, Number(p.amountPaise || 0) - Number(p.refundPaise || 0)), 0)
          if (patientNetPaidPaise + totalSettledInv + amt > Number(inv.amountPaise || 0)) {
            const maxAllowed = Math.max(0, Number(inv.amountPaise || 0) - patientNetPaidPaise - totalSettledInv)
            throw Object.assign(
              new Error(`Excess allocation prevented: patient paid ${patientNetPaidPaise} + insurer settled ${totalSettledInv} + requested ${amt} exceeds invoice ${inv.amountPaise} paise (max allowed ${maxAllowed} paise; excess remains unallocated)`),
              { status: 409 }
            )
          }
        }
      }

      settlement.allocatedPaise += amt
      settlement.allocations.push({ claim: claim._id, amountPaise: amt, allocatedBy: req.user._id, at: new Date() })
      settlement.status = settlement.allocatedPaise >= settlement.receivedPaise ? 'allocated' : 'partially_allocated'
      await settlement.save({ session })

      claim.settledPaise += amt
      const prev = claim.status
      claim.status = claim.settledPaise >= claim.approvedPaise ? 'settled' : 'partially_settled'
      claim.statusHistory.push({ fromStatus: prev, toStatus: claim.status, reason: `Settlement ${settlement.settlementReference} (+${amt} paise)`, actor: req.user._id, at: new Date() })
      await claim.save({ session })

      await LedgerEntry.create([{
        hospital: scope.hospitalId, entryId: `LED-${crypto.randomUUID()}`, entryType: 'adjustment',
        referenceId: settlement._id, patient: claim.patient, serviceType: 'insurance_settlement',
        serviceReference: claim.claimNumber, transactionReference: settlement.settlementReference,
        adjustmentReference: `INS-SET-${settlement._id}-${claim._id}-${settlement.allocations.length}`,
        creditPaise: amt, amountPaise: amt, currency: 'INR',
        description: `Insurance settlement ${settlement.settlementReference} allocated to ${claim.claimNumber}`,
        createdBy: req.user._id,
      }], { session })

      result = { settlement, claim }
    })

    await recordAudit(req, { action: 'insurance.settlement.allocate', hospital: scope.hospitalId, resource: 'InsuranceSettlement', resourceId: String(result.settlement._id), details: { claimNumber: result.claim.claimNumber, amountPaise: amt } })
    return res.json({ success: true, data: result })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally { await session.endSession() }
})

// ── Settlement Reversal (Atomic Offsetting Ledger Entry & Balance Restore) ───
router.post('/settlements/:id/reverse', requirePermission('insurance:reconcile'), async (req, res, next) => {
  const session = await mongoose.startSession()
  try {
    const scope = await resolveHospital(req, req.body?.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const reason = String(req.body?.reason || '').trim()
    if (reason.length < 5) return res.status(400).json({ success: false, message: 'Reversal reason (min 5 chars) required' })

    let reversed
    await session.withTransaction(async () => {
      const settlement = await InsuranceSettlement.findOneAndUpdate(
        { _id: req.params.id, hospital: scope.hospitalId, status: { $ne: 'reversed' } },
        { $set: { status: 'reversed' }, $inc: { __v: 1 } },
        { session, returnDocument: 'after' }
      )
      if (!settlement) throw Object.assign(new Error('Active settlement not found or already reversed'), { status: 409 })

      for (const alloc of settlement.allocations || []) {
        const claim = await InsuranceClaim.findOneAndUpdate({ _id: alloc.claim, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session, returnDocument: 'after' })
        if (claim?.invoice) {
          // Acquire the shared canonical Invoice lock during reversal
          await Invoice.findOneAndUpdate({ _id: claim.invoice, hospital: scope.hospitalId }, { $inc: { __v: 1 } }, { session })
        }
        if (claim) {
          claim.settledPaise = Math.max(0, Number(claim.settledPaise || 0) - Number(alloc.amountPaise || 0))
          const prev = claim.status
          claim.status = claim.settledPaise === 0 ? (claim.approvedPaise > 0 ? 'approved' : 'submitted') : 'partially_settled'
          claim.statusHistory.push({ fromStatus: prev, toStatus: claim.status, reason: `Settlement ${settlement.settlementReference} reversed: ${reason}`, actor: req.user._id, at: new Date() })
          await claim.save({ session })
        }
        await LedgerEntry.create([{
          hospital: scope.hospitalId, entryId: `LED-${crypto.randomUUID()}`, entryType: 'adjustment',
          referenceId: settlement._id, patient: claim?.patient || null, serviceType: 'insurance_settlement_reversal',
          serviceReference: claim?.claimNumber || String(alloc.claim), transactionReference: settlement.settlementReference,
          adjustmentReference: `INS-REV-${settlement._id}-${alloc._id || crypto.randomUUID().slice(0, 8)}`,
          debitPaise: alloc.amountPaise, amountPaise: alloc.amountPaise, currency: 'INR',
          description: `Reversal of settlement ${settlement.settlementReference}: ${reason}`,
          createdBy: req.user._id,
        }], { session })
      }
      settlement.allocatedPaise = 0
      await settlement.save({ session })
      reversed = settlement
    })
    return res.json({ success: true, data: { settlement: reversed } })
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message })
    return next(err)
  } finally { await session.endSession() }
})

// ── Unbounded Authoritative Reports ──────────────────────────────────────────
router.get('/reports', requirePermission('insurance:reports'), async (req, res, next) => {
  try {
    const scope = await resolveHospital(req, req.query.hospital)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const match = { hospital: new mongoose.Types.ObjectId(scope.hospitalId) }
    const [totalsAgg, byInsurerAgg, byStatusAgg] = await Promise.all([
      InsuranceClaim.aggregate([{ $match: match }, { $group: { _id: null, count: { $sum: 1 }, claimedPaise: { $sum: '$claimedPaise' }, approvedPaise: { $sum: '$approvedPaise' }, rejectedPaise: { $sum: '$rejectedPaise' }, deductionPaise: { $sum: '$deductionPaise' }, patientResponsibilityPaise: { $sum: '$patientResponsibilityPaise' }, settledPaise: { $sum: '$settledPaise' } } }]),
      InsuranceClaim.aggregate([{ $match: match }, { $group: { _id: '$insurer', claimedPaise: { $sum: '$claimedPaise' }, approvedPaise: { $sum: '$approvedPaise' }, settledPaise: { $sum: '$settledPaise' } } }]),
      InsuranceClaim.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    ])
    const t = totalsAgg[0] || { count: 0, claimedPaise: 0, approvedPaise: 0, rejectedPaise: 0, deductionPaise: 0, patientResponsibilityPaise: 0, settledPaise: 0 }
    return res.json({
      success: true,
      data: {
        ...t,
        receivablePaise: Math.max(0, t.approvedPaise - t.settledPaise),
        byInsurer: byInsurerAgg,
        byStatus: Object.fromEntries(byStatusAgg.map((r) => [r._id, r.count])),
        externalInsurerIntegrationStatus: 'manual_mode_no_external_api_configured',
      },
    })
  } catch (err) { return next(err) }
})

module.exports = router

