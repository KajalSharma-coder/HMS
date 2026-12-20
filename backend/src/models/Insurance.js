const mongoose = require('mongoose')
const { Schema } = mongoose

const PAYER_CATEGORIES = ['private', 'corporate', 'government_scheme', 'self_funded', 'other']
const VERIFICATION_STATUSES = ['unverified', 'pending', 'verified', 'info_required', 'expired', 'rejected', 'inactive']
const PREAUTH_STATUSES = ['draft', 'ready_for_submission', 'submitted', 'under_review', 'info_requested', 'approved', 'partially_approved', 'rejected', 'cancelled']
const CLAIM_STATUSES = [
  'draft',
  'documentation_pending',
  'ready_for_submission',
  'submitted',
  'under_review',
  'query_raised',
  'response_submitted',
  'approved',
  'partially_approved',
  'rejected',
  'appeal_pending',
  'settlement_pending',
  'partially_settled',
  'settled',
  'closed',
  'cancelled',
]
const CASE_MODES = ['cashless', 'reimbursement', 'corporate', 'other']
const ENCOUNTER_TYPES = ['opd', 'ipd', 'emergency', 'surgery', 'other']

const insuranceProviderSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  category: { type: String, enum: PAYER_CATEGORIES, default: 'private' },
  contactName: { type: String, trim: true, maxlength: 120, default: '' },
  contactEmail: { type: String, trim: true, lowercase: true, default: '' },
  contactPhone: { type: String, trim: true, maxlength: 30, default: '' },
  claimsEmail: { type: String, trim: true, lowercase: true, default: '' },
  networkHospital: { type: Boolean, default: false },
  cashlessEnabled: { type: Boolean, default: false },
  settlementTermsDays: { type: Number, default: 30, min: 0, max: 365 },
  contractValidFrom: { type: Date, default: null },
  contractValidTo: { type: Date, default: null },
  processingNotes: { type: String, trim: true, maxlength: 2000, default: '' },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
insuranceProviderSchema.index({ hospital: 1, code: 1 }, { unique: true })
insuranceProviderSchema.index({ hospital: 1, category: 1, isActive: 1 })

const tpaProviderSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  associatedInsurers: [{ type: Schema.Types.ObjectId, ref: 'InsuranceProvider' }],
  contactEmail: { type: String, trim: true, lowercase: true, default: '' },
  contactPhone: { type: String, trim: true, maxlength: 30, default: '' },
  claimsChannel: { type: String, trim: true, maxlength: 200, default: 'manual_portal' },
  escalationContact: { type: String, trim: true, maxlength: 200, default: '' },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
tpaProviderSchema.index({ hospital: 1, code: 1 }, { unique: true })

const insuranceTariffSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  insurer: { type: Schema.Types.ObjectId, ref: 'InsuranceProvider', default: null },
  category: { type: String, enum: PAYER_CATEGORIES, default: 'private' },
  packageRatePaise: { type: Number, required: true, min: 0 },
  roomRateCapPaise: { type: Number, default: 0, min: 0 },
  inclusions: { type: [String], default: [] },
  exclusions: { type: [String], default: [] },
  effectiveFrom: { type: Date, default: Date.now },
  effectiveTo: { type: Date, default: null },
  contractReference: { type: String, trim: true, maxlength: 120, default: '' },
  version: { type: Number, default: 1 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true })
insuranceTariffSchema.index({ hospital: 1, code: 1 }, { unique: true })

const insurancePolicySchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  insurer: { type: Schema.Types.ObjectId, ref: 'InsuranceProvider', required: true },
  tpa: { type: Schema.Types.ObjectId, ref: 'TpaProvider', default: null },
  policyNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
  memberId: { type: String, trim: true, maxlength: 80, default: '' },
  policyholderName: { type: String, trim: true, maxlength: 140, default: '' },
  relationship: { type: String, trim: true, maxlength: 60, default: 'self' },
  validFrom: { type: Date, required: true },
  validTo: { type: Date, required: true },
  sumInsuredPaise: { type: Number, required: true, min: 0 },
  availableCoveragePaise: { type: Number, required: true, min: 0 },
  copayType: { type: String, enum: ['none', 'fixed', 'percent'], default: 'none' },
  copayValue: { type: Number, default: 0, min: 0 },
  deductiblePaise: { type: Number, default: 0, min: 0 },
  roomLimitPaise: { type: Number, default: 0, min: 0 },
  exclusions: { type: String, trim: true, maxlength: 1000, default: '' },
  verificationStatus: { type: String, enum: VERIFICATION_STATUSES, default: 'unverified', index: true },
  verificationHistory: [{
    status: { type: String, enum: VERIFICATION_STATUSES, required: true },
    source: { type: String, trim: true, maxlength: 120, default: '' },
    reference: { type: String, trim: true, maxlength: 120, default: '' },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
insurancePolicySchema.index({ hospital: 1, patient: 1, policyNumber: 1 }, { unique: true })
insurancePolicySchema.index({ hospital: 1, verificationStatus: 1, validTo: 1 })

const insuranceCaseSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  caseNumber: { type: String, required: true, immutable: true },
  requestKey: { type: String, trim: true, maxlength: 64, default: '' },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  encounterType: { type: String, enum: ENCOUNTER_TYPES, default: 'ipd' },
  appointment: { type: Schema.Types.ObjectId, ref: 'Appointment', default: null },
  admission: { type: Schema.Types.ObjectId, ref: 'Admission', default: null },
  emergencyCase: { type: Schema.Types.ObjectId, ref: 'EmergencyCase', default: null },
  surgeryCase: { type: Schema.Types.ObjectId, ref: 'SurgeryCase', default: null },
  primaryPolicy: { type: Schema.Types.ObjectId, ref: 'InsurancePolicy', required: true },
  secondaryPolicy: { type: Schema.Types.ObjectId, ref: 'InsurancePolicy', default: null },
  mode: { type: String, enum: CASE_MODES, default: 'cashless' },
  treatmentSummary: { type: String, trim: true, maxlength: 2000, default: '' },
  estimatedChargesPaise: { type: Number, required: true, min: 0 },
  requestedCoveragePaise: { type: Number, required: true, min: 0 },
  approvedCoveragePaise: { type: Number, default: 0, min: 0 },
  preAuthStatus: { type: String, enum: PREAUTH_STATUSES, default: 'draft', index: true },
  preAuthVersions: [{
    version: { type: Number, required: true },
    status: { type: String, enum: PREAUTH_STATUSES, required: true },
    requestedAmountPaise: { type: Number, min: 0, default: 0 },
    approvedAmountPaise: { type: Number, min: 0, default: 0 },
    externalReference: { type: String, trim: true, maxlength: 120, default: '' },
    source: { type: String, trim: true, maxlength: 120, default: '' },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  enhancements: [{
    enhancementKey: { type: String, required: true },
    requestedAdditionalPaise: { type: Number, required: true, min: 1 },
    approvedAdditionalPaise: { type: Number, default: 0, min: 0 },
    justification: { type: String, trim: true, maxlength: 1000, default: '' },
    externalReference: { type: String, trim: true, maxlength: 120, default: '' },
    status: { type: String, enum: ['requested', 'approved', 'partially_approved', 'rejected'], default: 'requested' },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  coordinator: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  status: { type: String, enum: ['open', 'closed', 'cancelled'], default: 'open' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
insuranceCaseSchema.index({ hospital: 1, caseNumber: 1 }, { unique: true })
insuranceCaseSchema.index({ hospital: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } } })

const insuranceClaimSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  claimNumber: { type: String, required: true, immutable: true },
  requestKey: { type: String, trim: true, maxlength: 64, default: '' },
  insuranceCase: { type: Schema.Types.ObjectId, ref: 'InsuranceCase', required: true, index: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  policy: { type: Schema.Types.ObjectId, ref: 'InsurancePolicy', required: true },
  insurer: { type: Schema.Types.ObjectId, ref: 'InsuranceProvider', required: true, index: true },
  tpa: { type: Schema.Types.ObjectId, ref: 'TpaProvider', default: null },
  invoice: { type: Schema.Types.ObjectId, ref: 'Invoice', default: null },
  payerRole: { type: String, enum: ['primary', 'secondary'], default: 'primary' },
  claimedPaise: { type: Number, required: true, min: 1 },
  approvedPaise: { type: Number, default: 0, min: 0 },
  rejectedPaise: { type: Number, default: 0, min: 0 },
  deductionPaise: { type: Number, default: 0, min: 0 },
  deductibleAppliedPaise: { type: Number, default: 0, min: 0 },
  copayAppliedPaise: { type: Number, default: 0, min: 0 },
  nonCoveredPaise: { type: Number, default: 0, min: 0 },
  patientResponsibilityPaise: { type: Number, default: 0, min: 0 },
  writeOffPaise: { type: Number, default: 0, min: 0 },
  settledPaise: { type: Number, default: 0, min: 0 },
  externalClaimReference: { type: String, trim: true, maxlength: 120, default: '' },
  adjudicationReference: { type: String, trim: true, maxlength: 120, default: '' },
  adjudicationNotes: { type: String, trim: true, maxlength: 1000, default: '' },
  submittedAt: { type: Date, default: null },
  status: { type: String, enum: CLAIM_STATUSES, default: 'draft', index: true },
  queries: [{
    kind: { type: String, enum: ['query', 'response', 'appeal'], default: 'query' },
    message: { type: String, required: true, maxlength: 2000 },
    externalRef: { type: String, trim: true, maxlength: 120, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  statusHistory: [{
    fromStatus: { type: String, default: '' },
    toStatus: { type: String, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  }],
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
insuranceClaimSchema.index({ hospital: 1, claimNumber: 1 }, { unique: true })
insuranceClaimSchema.index({ hospital: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } } })
// Prevents duplicate active claims against the same canonical invoice for the same payer slot
insuranceClaimSchema.index({ hospital: 1, invoice: 1, payerRole: 1 }, { unique: true, partialFilterExpression: { invoice: { $type: 'objectId' } } })
insuranceClaimSchema.index({ hospital: 1, insurer: 1, status: 1, createdAt: -1 })

const insuranceSettlementSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  settlementReference: { type: String, required: true, trim: true, uppercase: true, maxlength: 100 },
  insurer: { type: Schema.Types.ObjectId, ref: 'InsuranceProvider', required: true },
  tpa: { type: Schema.Types.ObjectId, ref: 'TpaProvider', default: null },
  paymentDate: { type: Date, default: Date.now },
  paymentMode: { type: String, enum: ['bank_transfer', 'neft', 'rtgs', 'cheque', 'upi', 'other'], default: 'bank_transfer' },
  bankReference: { type: String, trim: true, maxlength: 120, default: '' },
  receivedPaise: { type: Number, required: true, min: 1 },
  allocatedPaise: { type: Number, default: 0, min: 0 },
  allocations: [{
    claim: { type: Schema.Types.ObjectId, ref: 'InsuranceClaim', required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    allocatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    allocatedAt: { type: Date, default: Date.now },
  }],
  status: { type: String, enum: ['unallocated', 'partially_allocated', 'allocated', 'reversed'], default: 'unallocated', index: true },
  recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
insuranceSettlementSchema.index({ hospital: 1, settlementReference: 1 }, { unique: true })
insuranceSettlementSchema.index({ hospital: 1, bankReference: 1 }, { unique: true, partialFilterExpression: { bankReference: { $type: 'string', $gt: '' } } })

const InsuranceProvider = mongoose.models.InsuranceProvider || mongoose.model('InsuranceProvider', insuranceProviderSchema)
const TpaProvider = mongoose.models.TpaProvider || mongoose.model('TpaProvider', tpaProviderSchema)
const InsuranceTariff = mongoose.models.InsuranceTariff || mongoose.model('InsuranceTariff', insuranceTariffSchema)
const InsurancePolicy = mongoose.models.InsurancePolicy || mongoose.model('InsurancePolicy', insurancePolicySchema)
const InsuranceCase = mongoose.models.InsuranceCase || mongoose.model('InsuranceCase', insuranceCaseSchema)
const InsuranceClaim = mongoose.models.InsuranceClaim || mongoose.model('InsuranceClaim', insuranceClaimSchema)
const InsuranceSettlement = mongoose.models.InsuranceSettlement || mongoose.model('InsuranceSettlement', insuranceSettlementSchema)

module.exports = {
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
}

