const mongoose = require('mongoose')
const { Schema } = mongoose

const ARRIVAL_SOURCES = ['', 'self_walk_in', 'doctor_referral', 'hospital_referral', 'ambulance', 'other']
const BILLING_CATEGORIES = ['self_pay', 'health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored', 'other']
const CLAIM_STATUSES = ['not_submitted', 'pre_auth_pending', 'pre_auth_approved', 'submitted', 'approved', 'partially_approved', 'rejected', 'settled']

const lineItemSchema = new Schema({
  description: { type: String, required: true, trim: true, maxlength: 240 },
  serviceCode: { type: String, trim: true, maxlength: 60, default: '' },
  sourceServiceType: { type: String, trim: true, maxlength: 40, default: '' },
  sourceServiceId: { type: String, trim: true, maxlength: 80, default: '' },
  quantity: { type: Number, required: true, min: 1, max: 10000 },
  unitRatePaise: { type: Number, required: true, min: 0 },
  amountPaise: { type: Number, required: true, min: 0 },
}, { _id: false })

const patientBillSchema = new Schema({
  billNumber: { type: String, required: true, immutable: true, trim: true },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, immutable: true, index: true },
  patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, immutable: true, index: true },
  encounterType: { type: String, enum: ['opd_appointment', 'ipd_admission', 'emergency', 'other'], default: 'other' },
  encounterId: { type: String, trim: true, maxlength: 80, default: '' },
  encounterRef: { type: String, trim: true, maxlength: 80, default: '' },
  visitType: { type: String, trim: true, maxlength: 60, default: 'opd' },
  arrivalSource: { type: String, enum: ARRIVAL_SOURCES, default: '' },
  arrivalSourceDetails: { type: String, trim: true, maxlength: 300, default: '' },
  billingCategory: { type: String, enum: BILLING_CATEGORIES, default: 'self_pay', index: true },
  insuranceDetails: {
    providerName: { type: String, trim: true, maxlength: 140, default: '' },
    policyNumber: { type: String, trim: true, maxlength: 80, default: '' },
    membershipId: { type: String, trim: true, maxlength: 80, default: '' },
    authorizationRef: { type: String, trim: true, maxlength: 80, default: '' },
    claimStatus: { type: String, enum: CLAIM_STATUSES, default: 'not_submitted' },
    approvedCoveragePaise: { type: Number, min: 0, default: 0 },
    insuranceClaimId: { type: Schema.Types.ObjectId, ref: 'InsuranceClaim', default: null },
  },
  billDate: { type: Date, required: true, default: Date.now },
  dueDate: { type: Date, default: null },
  lineItems: { type: [lineItemSchema], validate: [(v) => Array.isArray(v) && v.length > 0, 'At least one line item is required'] },
  subtotalPaise: { type: Number, required: true, min: 0 },
  discountPaise: { type: Number, default: 0, min: 0 },
  discountReason: { type: String, trim: true, maxlength: 240, default: '' },
  taxRatePercent: { type: Number, default: 0, min: 0, max: 28 },
  taxPaise: { type: Number, default: 0, min: 0 },
  totalPaise: { type: Number, required: true, min: 1 },
  amountPaidPaise: { type: Number, default: 0, min: 0 },
  balancePaise: { type: Number, required: true, min: 0 },
  patientResponsibilityPaise: { type: Number, default: 0, min: 0 },
  insurerReceivablePaise: { type: Number, default: 0, min: 0 },
  patientPaidPaise: { type: Number, default: 0, min: 0 },
  insurerPaidPaise: { type: Number, default: 0, min: 0 },
  patientBalancePaise: { type: Number, default: 0, min: 0 },
  insurerBalancePaise: { type: Number, default: 0, min: 0 },
  paymentStatus: { type: String, enum: ['unpaid', 'partially_paid', 'paid', 'void'], default: 'unpaid', index: true },
  notes: { type: String, trim: true, maxlength: 1000, default: '' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })

patientBillSchema.index({ hospital: 1, billNumber: 1 }, { unique: true })
patientBillSchema.index({ hospital: 1, patient: 1, createdAt: -1 })
patientBillSchema.index({ hospital: 1, paymentStatus: 1, billingCategory: 1, billDate: -1 })

module.exports = mongoose.models.PatientBill || mongoose.model('PatientBill', patientBillSchema)
module.exports.ARRIVAL_SOURCES = ARRIVAL_SOURCES
module.exports.BILLING_CATEGORIES = BILLING_CATEGORIES
module.exports.CLAIM_STATUSES = CLAIM_STATUSES

