const mongoose = require('mongoose')

const AiPlatformConfigSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'global' },
    enabledGlobally: { type: Boolean, default: true },
    modelOverrideEnabled: { type: Boolean, default: false },
    model: { type: String, trim: true, maxlength: 80, default: '' },
    defaultWelcomeMessage: {
      type: String,
      trim: true,
      maxlength: 400,
      default: 'Hello! I am Careflow AI Assistant. Ask me about hospitals, doctors, fees, lab tests, or appointment booking.',
    },
    dailyRequestLimit: { type: Number, min: 1, max: 1000000, default: 500 },
    monthlyRequestLimit: { type: Number, min: 1, max: 10000000, default: 10000 },
    maxOutputTokens: { type: Number, min: 64, max: 2048, default: 450 },
    maxContextTurns: { type: Number, min: 1, max: 12, default: 6 },
    retentionDays: { type: Number, min: 1, max: 365, default: 30 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
)

const FaqItemSchema = new mongoose.Schema(
  {
    question: { type: String, required: true, trim: true, maxlength: 200 },
    answer: { type: String, required: true, trim: true, maxlength: 800 },
    keywords: { type: [String], default: [] },
  },
  { _id: false }
)

const AiHospitalConfigSchema = new mongoose.Schema(
  {
    hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, unique: true },
    allowedBySuperAdmin: { type: Boolean, default: true },
    enabled: { type: Boolean, default: true },
    welcomeMessage: { type: String, trim: true, maxlength: 400, default: '' },
    supportPhone: { type: String, trim: true, maxlength: 40, default: '' },
    supportEmail: { type: String, trim: true, maxlength: 120, default: '' },
    timings: { type: String, trim: true, maxlength: 160, default: 'Mon–Sat: 9:00 AM – 6:00 PM (Emergency 24x7)' },
    faqs: { type: [FaqItemSchema], default: [] },
    dailyRequestLimit: { type: Number, min: 0, max: 1000000, default: 0 },
    monthlyRequestLimit: { type: Number, min: 0, max: 10000000, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
)

const AiUsageMetricSchema = new mongoose.Schema(
  {
    scope: { type: String, required: true }, // 'global' or String(hospitalId)
    hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', default: null },
    periodType: { type: String, enum: ['daily', 'monthly'], required: true },
    periodKey: { type: String, required: true }, // YYYY-MM-DD or YYYY-MM
    totalRequests: { type: Number, default: 0 },
    faqCacheHits: { type: Number, default: 0 },
    geminiCalls: { type: Number, default: 0 },
    emergencyDetections: { type: Number, default: 0 },
    quotaBlocks: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    estimatedCostUsdMicros: { type: Number, default: 0 },
    intents: { type: Map, of: Number, default: () => new Map() },
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true }
)

AiUsageMetricSchema.index({ scope: 1, periodType: 1, periodKey: 1 }, { unique: true, name: 'ai_usage_scope_period_unique' })
AiUsageMetricSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'ai_usage_ttl_idx' })

const AiPlatformConfig = mongoose.models.AiPlatformConfig || mongoose.model('AiPlatformConfig', AiPlatformConfigSchema)
const AiHospitalConfig = mongoose.models.AiHospitalConfig || mongoose.model('AiHospitalConfig', AiHospitalConfigSchema)
const AiUsageMetric = mongoose.models.AiUsageMetric || mongoose.model('AiUsageMetric', AiUsageMetricSchema)

module.exports = {
  AiPlatformConfig,
  AiHospitalConfig,
  AiUsageMetric,
}

