const mongoose = require('mongoose')
const { Schema } = mongoose

const subscriptionPlanSchema = new Schema({
  planCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  isCustomEnterprise: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true, index: true },
  billingCycles: {
    monthlyPaise: { type: Number, default: 0, min: 0 },
    yearlyPaise: { type: Number, default: 0, min: 0 },
  },
  setupFeePaise: { type: Number, default: 0, min: 0 },
  trialDays: { type: Number, default: 14, min: 0, max: 365 },
  graceDays: { type: Number, default: 7, min: 0, max: 90 },
  gstRatePercent: { type: Number, default: 18, min: 0, max: 28 },
  gstLabel: { type: String, default: 'GST', trim: true },
  hsnSacCode: { type: String, default: '998314', trim: true },
  limits: {
    maxUsers: { type: Number, default: 25, min: 1 },
    maxDoctors: { type: Number, default: 10, min: 1 },
    maxBeds: { type: Number, default: 50, min: 0 },
    maxStorageBytes: { type: Number, default: 5 * 1024 * 1024 * 1024, min: 0 },
  },
  enabledModules: [{ type: String, trim: true }],
  razorpayPlanIds: {
    monthly: { type: String, default: '', trim: true },
    yearly: { type: String, default: '', trim: true },
  },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })

const hospitalSubscriptionSchema = new Schema({
  subscriptionId: { type: String, required: true, unique: true, immutable: true },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, unique: true, index: true },
  plan: { type: Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true },
  billingCycle: { type: String, enum: ['monthly', 'yearly', 'custom'], default: 'monthly' },
  status: {
    type: String,
    enum: ['trialing', 'pending_authorization', 'active', 'past_due', 'grace_period', 'cancelled', 'expired'],
    default: 'trialing',
    index: true,
  },
  gatewayMode: { type: String, enum: ['test', 'live', 'offline'], default: 'test' },
  razorpaySubscriptionId: { type: String, default: '', index: true },
  razorpayCustomerId: { type: String, default: '' },
  mandateStatus: { type: String, enum: ['none', 'pending', 'authorized', 'cancelled'], default: 'none' },
  autoRenew: { type: Boolean, default: false },
  customPricing: {
    enabled: { type: Boolean, default: false },
    recurringPaise: { type: Number, default: 0, min: 0 },
    setupFeePaise: { type: Number, default: 0, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    discountPaise: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: '', maxlength: 500 },
  },
  limitsOverride: {
    maxUsers: { type: Number, default: null },
    maxDoctors: { type: Number, default: null },
    maxBeds: { type: Number, default: null },
    maxStorageBytes: { type: Number, default: null },
  },
  enabledModulesOverride: [{ type: String, trim: true }],
  trialStartAt: { type: Date, default: null },
  trialEndAt: { type: Date, default: null },
  currentPeriodStart: { type: Date, default: null },
  currentPeriodEnd: { type: Date, default: null },
  nextRenewalAt: { type: Date, default: null, index: true },
  graceEndsAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  cancelAtPeriodEnd: { type: Boolean, default: false },
  setupFeePaid: { type: Boolean, default: false },
  lastPaymentAt: { type: Date, default: null },
  lastWebhookAt: { type: Date, default: null },
  upgradeRequest: {
    requestedPlan: { type: Schema.Types.ObjectId, ref: 'SubscriptionPlan', default: null },
    requestedCycle: { type: String, default: '' },
    note: { type: String, default: '' },
    requestedAt: { type: Date, default: null },
  },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })

const saasInvoiceSchema = new Schema({
  invoiceNumber: { type: String, required: true, unique: true, immutable: true },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  subscription: { type: Schema.Types.ObjectId, ref: 'HospitalSubscription', required: true, index: true },
  financialYear: { type: String, required: true },
  currency: { type: String, default: 'INR', immutable: true },
  periodStart: { type: Date, default: null },
  periodEnd: { type: Date, default: null },
  lineItems: [{
    description: { type: String, required: true },
    hsnSac: { type: String, default: '998314' },
    quantity: { type: Number, default: 1, min: 1 },
    unitPaise: { type: Number, required: true, min: 0 },
    amountPaise: { type: Number, required: true, min: 0 },
  }],
  subtotalPaise: { type: Number, required: true, min: 0 },
  discountPaise: { type: Number, default: 0, min: 0 },
  taxablePaise: { type: Number, required: true, min: 0 },
  gstRatePercent: { type: Number, default: 0, min: 0, max: 28 },
  totalTaxPaise: { type: Number, default: 0, min: 0 },
  totalPaise: { type: Number, required: true, min: 0 },
  amountPaidPaise: { type: Number, default: 0, min: 0 },
  balancePaise: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['draft', 'issued', 'partially_paid', 'paid', 'void'], default: 'issued', index: true },
  sellerSnapshot: {
    legalName: { type: String, default: 'DIGISKY' },
    tradeName: { type: String, default: 'Careflow HMS' },
    email: { type: String, default: '' },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    gstin: { type: String, default: '' },
  },
  buyerSnapshot: {
    hospitalName: { type: String, default: '' },
    hospitalCode: { type: String, default: '' },
    address: { type: String, default: '' },
    email: { type: String, default: '' },
    phone: { type: String, default: '' },
    gstin: { type: String, default: '' },
  },
  dueDate: { type: Date, default: null },
  paidAt: { type: Date, default: null },
  saasPayment: { type: Schema.Types.ObjectId, ref: 'SaasPayment', default: null },
}, { timestamps: true })
saasInvoiceSchema.index({ hospital: 1, status: 1, createdAt: -1 })

const saasPaymentSchema = new Schema({
  saasPaymentId: { type: String, required: true, unique: true, immutable: true },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  subscription: { type: Schema.Types.ObjectId, ref: 'HospitalSubscription', required: true, index: true },
  saasInvoice: { type: Schema.Types.ObjectId, ref: 'SaasInvoice', default: null },
  paymentKind: { type: String, enum: ['one_time_order', 'subscription_charge', 'setup_and_first_cycle', 'manual_offline'], default: 'one_time_order' },
  amountPaise: { type: Number, required: true, min: 1 },
  refundedPaise: { type: Number, default: 0, min: 0 },
  currency: { type: String, default: 'INR', immutable: true },
  status: { type: String, enum: ['created', 'pending', 'authorized', 'captured', 'failed', 'partially_refunded', 'refunded'], default: 'pending', index: true },
  gatewayMode: { type: String, enum: ['test', 'live', 'offline'], default: 'test' },
  gatewayKeyId: { type: String, default: '' },
  gatewayOrderId: { type: String, default: '' },
  gatewayPaymentId: { type: String, default: '' },
  gatewaySubscriptionId: { type: String, default: '' },
  paymentMethod: { type: String, default: '' },
  description: { type: String, default: '' },
  capturedAt: { type: Date, default: null },
  timeline: [{ status: String, at: { type: Date, default: Date.now }, source: String, note: String }],
}, { timestamps: true })
saasPaymentSchema.index({ gatewayOrderId: 1 }, { unique: true, partialFilterExpression: { gatewayOrderId: { $type: 'string', $gt: '' } } })
saasPaymentSchema.index({ gatewayPaymentId: 1 }, { unique: true, partialFilterExpression: { gatewayPaymentId: { $type: 'string', $gt: '' } } })

const saasRefundSchema = new Schema({
  saasRefundId: { type: String, required: true, unique: true, immutable: true },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  saasPayment: { type: Schema.Types.ObjectId, ref: 'SaasPayment', required: true, index: true },
  amountPaise: { type: Number, required: true, min: 1 },
  reason: { type: String, required: true, maxlength: 500 },
  status: { type: String, enum: ['requested', 'approved', 'processing', 'processed', 'failed', 'rejected'], default: 'requested', index: true },
  gatewayRefundId: { type: String, default: '' },
  processedAt: { type: Date, default: null },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  timeline: [{ status: String, at: { type: Date, default: Date.now }, source: String, note: String }],
}, { timestamps: true })

const saasLifecycleEventSchema = new Schema({
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  subscription: { type: Schema.Types.ObjectId, ref: 'HospitalSubscription', default: null, index: true },
  eventType: { type: String, required: true, trim: true, index: true },
  actorRole: { type: String, default: 'system' },
  actor: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  source: { type: String, default: 'api' },
  summary: { type: String, required: true, maxlength: 500 },
  metadata: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true })

const saasWebhookEventSchema = new Schema({
  eventId: { type: String, required: true, unique: true, immutable: true },
  eventType: { type: String, required: true },
  gatewayMode: { type: String, enum: ['test', 'live'], default: 'test' },
  hospital: { type: Schema.Types.ObjectId, ref: 'Hospital', default: null },
  subscriptionId: { type: String, default: '' },
  saasPaymentId: { type: String, default: '' },
  reconciled: { type: Boolean, default: true },
}, { timestamps: true })

module.exports = {
  SubscriptionPlan: mongoose.models.SubscriptionPlan || mongoose.model('SubscriptionPlan', subscriptionPlanSchema),
  HospitalSubscription: mongoose.models.HospitalSubscription || mongoose.model('HospitalSubscription', hospitalSubscriptionSchema),
  SaasInvoice: mongoose.models.SaasInvoice || mongoose.model('SaasInvoice', saasInvoiceSchema),
  SaasPayment: mongoose.models.SaasPayment || mongoose.model('SaasPayment', saasPaymentSchema),
  SaasRefund: mongoose.models.SaasRefund || mongoose.model('SaasRefund', saasRefundSchema),
  SaasLifecycleEvent: mongoose.models.SaasLifecycleEvent || mongoose.model('SaasLifecycleEvent', saasLifecycleEventSchema),
  SaasWebhookEvent: mongoose.models.SaasWebhookEvent || mongoose.model('SaasWebhookEvent', saasWebhookEventSchema),
}
