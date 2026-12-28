const mongoose = require('mongoose')

const PAYER_CATEGORIES = ['', 'patient_attendant', 'insurance_tpa', 'government_scheme', 'corporate_employer', 'charity_sponsor', 'other_authorized']

const schema = new mongoose.Schema({
  paymentId: { type: String, required: true, unique: true, immutable: true, index: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true, immutable: true },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true, immutable: true },
  serviceType: { type: String, enum: ['appointment','test_booking','admission','revisit','discharge','pharmacy_sale','radiology','surgery','blood_bank','patient_bill'], required: true, immutable: true },
  serviceReference: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  amountPaise: { type: Number, required: true, min: 1, immutable: true }, currency: { type: String, required: true, default: 'INR', immutable: true },
  status: { type: String, enum: ['created','pending','authorized','captured','failed','cancelled','expired','partially_refunded','refunded'], default: 'created', index: true },
  paymentMethod: { type: String, default: '' },
  paymentMode: { type: String, enum: ['', 'cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other', 'razorpay', 'mock'], default: '' },
  payerCategory: { type: String, enum: PAYER_CATEGORIES, default: '' },
  payerName: { type: String, trim: true, maxlength: 140, default: '' },
  idempotencyKey: { type: String, trim: true, maxlength: 100, default: '' },
  paymentReference: { type: String, trim: true, maxlength: 120, default: '' },
  transactionDate: { type: Date, default: null },
  authorizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  evidenceNote: { type: String, trim: true, maxlength: 500, default: '' },
  gatewayOrderId: { type: String, default: '', index: true }, gatewayPaymentId: { type: String, default: '', index: true },
  gatewayProvider: { type: String, enum: ['razorpay', 'offline', ''], default: 'razorpay' },
  credentialVersion: { type: Number, default: 1 },
  gatewayMode: { type: String, enum: ['test', 'live', 'offline'], default: 'test' },
  gatewayKeyId: { type: String, default: '' },
  merchantAccountId: { type: String, default: '' },
  gatewayFeePaise: { type: Number, default: 0, min: 0 },
  gatewayTaxPaise: { type: Number, default: 0, min: 0 },
  netSettlementPaise: { type: Number, default: 0, min: 0 },
  settlementStatus: { type: String, enum: ['not_applicable', 'pending', 'settled'], default: 'not_applicable' },
  settlementId: { type: String, default: '' },
  settledAt: { type: Date, default: null },
  activeServiceKey: { type: String, default: undefined },
  description: { type: String, required: true }, referenceNumber: { type: String, default: '', immutable: true }, capturedAt: { type: Date, default: null }, refundPaise: { type: Number, default: 0, min: 0 },
  gatewayStatusAt: { type: Date, default: null },
  timeline: [{ status: String, at: { type: Date, default: Date.now }, source: String, note: String }],
}, { timestamps: true })
schema.index({ hospital: 1, gatewayOrderId: 1 }, { unique: true, partialFilterExpression: { gatewayOrderId: { $type: 'string', $gt: '' } } })
schema.index({ hospital: 1, gatewayPaymentId: 1 }, { unique: true, partialFilterExpression: { gatewayPaymentId: { $type: 'string', $gt: '' } }, name: 'hospital_gateway_payment_unique' })
schema.index({ hospital: 1, patient: 1, createdAt: -1 })
schema.index({ activeServiceKey: 1 }, { unique: true, sparse: true })
schema.index({ serviceType: 1, serviceReference: 1, status: 1 })
schema.index({ hospital: 1, status: 1, capturedAt: -1 })
schema.index({ hospital: 1, serviceType: 1, status: 1 })
schema.index({ hospital: 1, gatewayMode: 1, settlementStatus: 1 })
schema.index({ hospital: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } }, name: 'hospital_idempotency_key_unique' })
module.exports = mongoose.models.Payment || mongoose.model('Payment', schema)
module.exports.PAYER_CATEGORIES = PAYER_CATEGORIES
