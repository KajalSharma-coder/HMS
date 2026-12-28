const express = require('express')
const jwt = require('jsonwebtoken')
const { rateLimit } = require('express-rate-limit')
const { body, validationResult } = require('express-validator')
const { protect, requirePermission, requireRoles } = require('../middleware/auth')
const { recordAudit } = require('../utils/audit')
const Hospital = require('../models/Hospital')
const { AiUsageMetric, AiHospitalConfig } = require('../models/AiAssistant')
const {
  getOrInitPlatformConfig,
  getOrInitHospitalConfig,
  resolveModelState,
  getBootstrapData,
  handleChat,
  currentPeriods,
} = require('../services/aiAssistant/assistantService')
const {
  isGeminiConfigured,
  listAvailableGeminiModels,
  testGeminiModelConnection,
  sanitizeModelId,
} = require('../services/aiAssistant/geminiClient')

const router = express.Router()

const chatLimiter = rateLimit({
  windowMs: 60_000,
  limit: process.env.NODE_ENV === 'test' ? 500 : 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many AI assistant messages. Please wait a moment.' },
})

function hasValidPortalAuth(req) {
  const auth = String(req.headers.authorization || '')
  if (!auth.startsWith('Bearer ')) return false
  try {
    const token = auth.slice(7).trim()
    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      issuer: 'careflow-hms',
      audience: 'hms-patient-portal',
      algorithms: ['HS256'],
    })
    return Boolean(payload?.sub && payload?.hospital)
  } catch {
    return false
  }
}

router.get('/bootstrap', async (req, res, next) => {
  try {
    const data = await getBootstrapData({
      slug: req.query.slug ? String(req.query.slug) : '',
      hospitalId: req.query.hospitalId ? String(req.query.hospitalId) : '',
    })
    return res.json({ success: true, data })
  } catch (err) {
    return next(err)
  }
})

router.post(
  '/chat',
  chatLimiter,
  [
    body('message').isString().trim().isLength({ min: 1, max: 1000 }),
    body('slug').optional().isString().trim().isLength({ max: 100 }),
    body('hospitalId').optional().isString().trim().isLength({ max: 40 }),
    body('history').optional().isArray({ max: 12 }),
    body('languageHint').optional().isIn(['en', 'hi', 'mr', 'gu', 'te']),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Please enter a valid message (1–1000 characters).' })
      }
      const isAuthenticatedPortal = hasValidPortalAuth(req)
      const result = await handleChat({
        message: req.body.message,
        slug: req.body.slug || '',
        hospitalId: req.body.hospitalId || '',
        history: req.body.history || [],
        languageHint: req.body.languageHint || '',
        isAuthenticatedPortal,
      })
      return res.status(result.status).json({ success: true, data: result.payload })
    } catch (err) {
      return next(err)
    }
  }
)

// Hospital Admin Controls
router.get('/hospital/settings', protect, requirePermission('settings:view'), async (req, res, next) => {
  try {
    const hospitalId = req.user.role === 'super_admin' ? req.query.hospitalId : req.user.hospital?._id || req.user.hospital
    if (!hospitalId) return res.status(400).json({ success: false, message: 'Hospital scope is required' })

    const { dailyKey, monthlyKey } = currentPeriods()
    const [platform, config, dailyUsage, monthlyUsage] = await Promise.all([
      getOrInitPlatformConfig(),
      getOrInitHospitalConfig(hospitalId),
      AiUsageMetric.findOne({ scope: String(hospitalId), periodType: 'daily', periodKey: dailyKey }).lean(),
      AiUsageMetric.findOne({ scope: String(hospitalId), periodType: 'monthly', periodKey: monthlyKey }).lean(),
    ])

    return res.json({
      success: true,
      data: {
        config,
        platform: {
          enabledGlobally: platform.enabledGlobally,
          aiConfigured: isGeminiConfigured(),
          model: platform.model,
          dailyRequestLimit: config.dailyRequestLimit > 0 ? config.dailyRequestLimit : platform.dailyRequestLimit,
          monthlyRequestLimit: config.monthlyRequestLimit > 0 ? config.monthlyRequestLimit : platform.monthlyRequestLimit,
        },
        usage: {
          daily: dailyUsage || { totalRequests: 0, faqCacheHits: 0, geminiCalls: 0, emergencyDetections: 0 },
          monthly: monthlyUsage || { totalRequests: 0, faqCacheHits: 0, geminiCalls: 0, emergencyDetections: 0 },
        },
      },
    })
  } catch (err) {
    return next(err)
  }
})

router.put(
  '/hospital/settings',
  protect,
  requirePermission('settings:edit'),
  [
    body('enabled').optional().isBoolean(),
    body('welcomeMessage').optional().isString().trim().isLength({ max: 400 }),
    body('supportPhone').optional().isString().trim().isLength({ max: 40 }),
    body('supportEmail').optional().isString().trim().isLength({ max: 120 }),
    body('timings').optional().isString().trim().isLength({ max: 160 }),
    body('faqs').optional().isArray({ max: 30 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid AI assistant settings' })
      }
      const hospitalId = req.user.role === 'super_admin' ? req.body.hospitalId : req.user.hospital?._id || req.user.hospital
      if (!hospitalId) return res.status(400).json({ success: false, message: 'Hospital scope is required' })

      const config = await getOrInitHospitalConfig(hospitalId)
      if (req.body.enabled !== undefined) config.enabled = Boolean(req.body.enabled)
      if (req.body.welcomeMessage !== undefined) config.welcomeMessage = req.body.welcomeMessage
      if (req.body.supportPhone !== undefined) config.supportPhone = req.body.supportPhone
      if (req.body.supportEmail !== undefined) config.supportEmail = req.body.supportEmail
      if (req.body.timings !== undefined) config.timings = req.body.timings
      if (Array.isArray(req.body.faqs)) {
        config.faqs = req.body.faqs
          .filter((f) => f && String(f.question || '').trim() && String(f.answer || '').trim())
          .slice(0, 30)
          .map((f) => ({
            question: String(f.question).trim().slice(0, 200),
            answer: String(f.answer).trim().slice(0, 800),
            keywords: Array.isArray(f.keywords)
              ? f.keywords.map((k) => String(k).trim().slice(0, 40)).filter(Boolean).slice(0, 10)
              : String(f.keywords || '')
                  .split(',')
                  .map((k) => k.trim().slice(0, 40))
                  .filter(Boolean)
                  .slice(0, 10),
          }))
      }
      config.updatedBy = req.user._id
      await config.save()

      await recordAudit(req, {
        action: 'ai_assistant.hospital_settings.update',
        hospital: hospitalId,
        resource: 'AiHospitalConfig',
        resourceId: config._id,
        details: { enabled: config.enabled, faqCount: config.faqs.length },
      })

      return res.json({ success: true, data: { config } })
    } catch (err) {
      return next(err)
    }
  }
)

// Super Admin Controls
router.get('/super-admin/overview', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const { dailyKey, monthlyKey } = currentPeriods()
    const [platform, hospitals, configs, dailyMetrics, monthlyMetrics] = await Promise.all([
      getOrInitPlatformConfig(),
      Hospital.find({ isActive: true }).select('name code publicSlug').sort({ name: 1 }).lean(),
      AiHospitalConfig.find().lean(),
      AiUsageMetric.find({ periodType: 'daily', periodKey: dailyKey }).lean(),
      AiUsageMetric.find({ periodType: 'monthly', periodKey: monthlyKey }).lean(),
    ])

    const cfgMap = new Map(configs.map((c) => [String(c.hospital), c]))
    const dailyMap = new Map(dailyMetrics.map((m) => [m.scope, m]))
    const monthlyMap = new Map(monthlyMetrics.map((m) => [m.scope, m]))

    const emptyMetric = {
      totalRequests: 0,
      faqCacheHits: 0,
      geminiCalls: 0,
      emergencyDetections: 0,
      quotaBlocks: 0,
      errorCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsdMicros: 0,
    }

    const modelState = resolveModelState(platform)

    return res.json({
      success: true,
      data: {
        platform: {
          ...platform.toObject(),
          aiConfigured: isGeminiConfigured(),
          envModel: modelState.envModel,
          savedModelOverride: modelState.savedModelOverride,
          effectiveModel: modelState.effectiveModel,
          usingEnvDefault: modelState.usingEnvDefault,
        },
        globalUsage: {
          daily: dailyMap.get('global') || emptyMetric,
          monthly: monthlyMap.get('global') || emptyMetric,
        },
        hospitals: hospitals.map((h) => {
          const hid = String(h._id)
          const cfg = cfgMap.get(hid)
          return {
            hospital: { id: hid, name: h.name, code: h.code, publicSlug: h.publicSlug },
            config: {
              allowedBySuperAdmin: cfg ? cfg.allowedBySuperAdmin : true,
              enabled: cfg ? cfg.enabled : true,
              dailyRequestLimit: cfg?.dailyRequestLimit || 0,
              monthlyRequestLimit: cfg?.monthlyRequestLimit || 0,
              faqCount: cfg?.faqs?.length || 0,
            },
            dailyUsage: dailyMap.get(hid) || emptyMetric,
            monthlyUsage: monthlyMap.get(hid) || emptyMetric,
          }
        }),
      },
    })
  } catch (err) {
    return next(err)
  }
})

router.get('/super-admin/models', protect, requireRoles('super_admin'), async (_req, res, next) => {
  try {
    const result = await listAvailableGeminiModels()
    return res.json({ success: true, data: result })
  } catch (err) {
    return next(err)
  }
})

router.post(
  '/super-admin/test-connection',
  protect,
  requireRoles('super_admin'),
  [body('model').optional({ nullable: true }).isString().trim().isLength({ max: 80 })],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid model ID' })
      }
      const platform = await getOrInitPlatformConfig()
      const requestedModel = sanitizeModelId(req.body?.model || '')
      const targetModel = requestedModel || resolveModelState(platform).effectiveModel
      const result = await testGeminiModelConnection(targetModel)
      return res.json({ success: true, data: result })
    } catch (err) {
      return next(err)
    }
  }
)

router.put(
  '/super-admin/global',
  protect,
  requireRoles('super_admin'),
  [
    body('enabledGlobally').optional().isBoolean(),
    body('modelOverrideEnabled').optional().isBoolean(),
    body('model').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
    body('defaultWelcomeMessage').optional().isString().trim().isLength({ min: 5, max: 400 }),
    body('dailyRequestLimit').optional().isInt({ min: 1, max: 1000000 }),
    body('monthlyRequestLimit').optional().isInt({ min: 1, max: 10000000 }),
    body('maxOutputTokens').optional().isInt({ min: 64, max: 2048 }),
    body('maxContextTurns').optional().isInt({ min: 1, max: 12 }),
    body('retentionDays').optional().isInt({ min: 1, max: 365 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid global AI settings' })
      }
      const platform = await getOrInitPlatformConfig()
      for (const field of [
        'enabledGlobally',
        'defaultWelcomeMessage',
        'dailyRequestLimit',
        'monthlyRequestLimit',
        'maxOutputTokens',
        'maxContextTurns',
        'retentionDays',
      ]) {
        if (req.body[field] !== undefined) platform[field] = req.body[field]
      }

      if (req.body.model !== undefined) {
        const cleanModel = sanitizeModelId(req.body.model || '')
        if (!cleanModel) {
          platform.model = ''
          platform.modelOverrideEnabled = false
        } else {
          platform.model = cleanModel
          platform.modelOverrideEnabled =
            req.body.modelOverrideEnabled !== undefined ? Boolean(req.body.modelOverrideEnabled) : true
        }
      } else if (req.body.modelOverrideEnabled !== undefined) {
        platform.modelOverrideEnabled = Boolean(req.body.modelOverrideEnabled)
        if (!platform.modelOverrideEnabled) {
          platform.model = ''
        }
      }

      platform.updatedBy = req.user._id
      await platform.save()

      const modelState = resolveModelState(platform)

      await recordAudit(req, {
        action: 'ai_assistant.super_admin_global.update',
        resource: 'AiPlatformConfig',
        resourceId: platform._id,
        details: {
          enabledGlobally: platform.enabledGlobally,
          effectiveModel: modelState.effectiveModel,
          usingEnvDefault: modelState.usingEnvDefault,
        },
      })

      return res.json({
        success: true,
        data: {
          platform: {
            ...platform.toObject(),
            aiConfigured: isGeminiConfigured(),
            envModel: modelState.envModel,
            savedModelOverride: modelState.savedModelOverride,
            effectiveModel: modelState.effectiveModel,
            usingEnvDefault: modelState.usingEnvDefault,
          },
        },
      })
    } catch (err) {
      return next(err)
    }
  }
)

router.put(
  '/super-admin/hospitals/:hospitalId',
  protect,
  requireRoles('super_admin'),
  [
    body('allowedBySuperAdmin').optional().isBoolean(),
    body('dailyRequestLimit').optional().isInt({ min: 0, max: 1000000 }),
    body('monthlyRequestLimit').optional().isInt({ min: 0, max: 10000000 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid hospital AI limits' })
      }
      const hosp = await Hospital.findById(req.params.hospitalId).select('_id').lean()
      if (!hosp) return res.status(404).json({ success: false, message: 'Hospital not found' })

      const cfg = await getOrInitHospitalConfig(hosp._id)
      if (req.body.allowedBySuperAdmin !== undefined) cfg.allowedBySuperAdmin = Boolean(req.body.allowedBySuperAdmin)
      if (req.body.dailyRequestLimit !== undefined) cfg.dailyRequestLimit = Number(req.body.dailyRequestLimit)
      if (req.body.monthlyRequestLimit !== undefined) cfg.monthlyRequestLimit = Number(req.body.monthlyRequestLimit)
      cfg.updatedBy = req.user._id
      await cfg.save()

      await recordAudit(req, {
        action: 'ai_assistant.super_admin_hospital.update',
        hospital: hosp._id,
        resource: 'AiHospitalConfig',
        resourceId: cfg._id,
        details: { allowedBySuperAdmin: cfg.allowedBySuperAdmin },
      })

      return res.json({ success: true, data: { config: cfg } })
    } catch (err) {
      return next(err)
    }
  }
)

module.exports = router

