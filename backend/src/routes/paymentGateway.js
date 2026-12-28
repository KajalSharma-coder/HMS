const express = require('express')
const { body, validationResult } = require('express-validator')
const { protect, requirePermission, requireRoles } = require('../middleware/auth')
const { requirePatientPortal } = require('../middleware/patientPortal')
const { recordAudit } = require('../utils/audit')
const Hospital = require('../models/Hospital')
const HospitalPaymentGateway = require('../models/HospitalPaymentGateway')
const { listSupportedProviders } = require('../services/paymentGateways')
const {
  getGatewayStatusForHospital,
  saveHospitalGatewayConfig,
  rotateHospitalGatewayCredentials,
  testHospitalGatewayConnection,
  setHospitalGatewayEnabled,
  superAdminListGateways,
  superAdminSetSuspension,
  sanitizeGatewayForResponse,
} = require('../services/paymentGateways/gatewayManager')

const router = express.Router()

function getBaseUrl(req) {
  const configured = String(process.env.PUBLIC_PORTAL_URL || process.env.API_PUBLIC_URL || '').trim()
  if (configured) return configured.replace(/\/+$/, '')
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https'
  const host = req.get('host')
  return host ? `${proto}://${host}` : ''
}

async function resolveTargetHospitalId(req, explicitHospitalId) {
  if (req.user.role === 'super_admin') {
    const target = explicitHospitalId || req.query.hospitalId || req.body?.hospitalId
    if (!target) return { error: 'Hospital ID is required', status: 400 }
    const exists = await Hospital.findById(target).select('_id').lean()
    if (!exists) return { error: 'Hospital not found', status: 404 }
    return { hospitalId: exists._id }
  }
  if (!req.user.hospital) return { error: 'Hospital scope is required', status: 400 }
  return { hospitalId: req.user.hospital?._id || req.user.hospital }
}

router.get('/providers', protect, (_req, res) => {
  return res.json({ success: true, data: { providers: listSupportedProviders() } })
})

router.get('/portal/:slug/status', requirePatientPortal, async (req, res, next) => {
  try {
    const doc = await HospitalPaymentGateway.findOne({ hospital: req.patientPortal.hospitalId, provider: 'razorpay' }).lean()
    const status = sanitizeGatewayForResponse(doc, { baseUrl: getBaseUrl(req) })
    return res.json({
      success: true,
      data: {
        provider: status.provider,
        enabled: status.effectiveEnabled,
        mode: status.mode,
        suspendedBySuperAdmin: status.suspendedBySuperAdmin,
        configured: status.mode === 'live' ? status.live.configured : status.test.configured,
        message: status.suspendedBySuperAdmin
          ? 'Online payments are temporarily suspended by platform administration'
          : !status.effectiveEnabled
            ? 'Online payments are currently disabled by this hospital'
            : '',
      },
    })
  } catch (error) {
    return next(error)
  }
})

router.get('/settings', protect, requirePermission('accounts:view'), async (req, res, next) => {
  try {
    const scope = await resolveTargetHospitalId(req, req.query.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const gateway = await getGatewayStatusForHospital(scope.hospitalId, {
      provider: req.query.provider || 'razorpay',
      baseUrl: getBaseUrl(req),
    })
    return res.json({ success: true, data: { gateway } })
  } catch (error) {
    return next(error)
  }
})

router.put(
  '/settings',
  protect,
  requirePermission('accounts:manage'),
  [
    body('provider').optional().isIn(['razorpay']),
    body('mode').optional().isIn(['test', 'live']),
    body('enabled').optional().isBoolean(),
    body('liveApproved').optional().isBoolean(),
    body('merchantAccountId').optional().isString().trim().isLength({ max: 80 }),
    body('merchantName').optional().isString().trim().isLength({ max: 140 }),
    body('keyId').optional().isString().trim().isLength({ max: 120 }),
    body('keySecret').optional().isString().trim().isLength({ max: 200 }),
    body('webhookSecret').optional().isString().trim().isLength({ max: 200 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid payment gateway configuration' })
      }
      const scope = await resolveTargetHospitalId(req, req.body.hospitalId)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

      const gateway = await saveHospitalGatewayConfig({
        hospitalId: scope.hospitalId,
        provider: req.body.provider || 'razorpay',
        payload: req.body,
        userId: req.user._id,
        isSuperAdmin: req.user.role === 'super_admin',
        baseUrl: getBaseUrl(req),
      })

      await recordAudit(req, {
        action: 'payment_gateway.settings.update',
        hospital: scope.hospitalId,
        resource: 'HospitalPaymentGateway',
        resourceId: gateway.id || scope.hospitalId,
        details: {
          provider: gateway.provider,
          mode: gateway.mode,
          enabled: gateway.enabled,
          keyIdUpdated: Boolean(req.body.keyId),
          keySecretUpdated: Boolean(req.body.keySecret),
          webhookSecretUpdated: Boolean(req.body.webhookSecret),
        },
      })

      return res.json({ success: true, data: { gateway } })
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message, code: error.code })
      return next(error)
    }
  }
)

router.post(
  '/test-connection',
  protect,
  requirePermission('accounts:manage'),
  [
    body('provider').optional().isIn(['razorpay']),
    body('mode').optional().isIn(['test', 'live']),
  ],
  async (req, res, next) => {
    try {
      const scope = await resolveTargetHospitalId(req, req.body.hospitalId)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })

      const result = await testHospitalGatewayConnection({
        hospitalId: scope.hospitalId,
        provider: req.body.provider || 'razorpay',
        mode: req.body.mode || null,
        baseUrl: getBaseUrl(req),
      })

      await recordAudit(req, {
        action: 'payment_gateway.connection_tested',
        hospital: scope.hospitalId,
        resource: 'HospitalPaymentGateway',
        resourceId: result.gateway?.id || scope.hospitalId,
        details: { ok: result.ok, mode: result.gateway?.mode, verificationStatus: result.gateway?.verificationStatus },
      })

      return res.status(result.ok ? 200 : 400).json({
        success: result.ok,
        message: result.message,
        data: { gateway: result.gateway },
      })
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message })
      return next(error)
    }
  }
)

router.post('/enable', protect, requirePermission('accounts:manage'), async (req, res, next) => {
  try {
    const scope = await resolveTargetHospitalId(req, req.body.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const gateway = await setHospitalGatewayEnabled({
      hospitalId: scope.hospitalId,
      provider: req.body.provider || 'razorpay',
      enabled: true,
      userId: req.user._id,
      baseUrl: getBaseUrl(req),
    })
    await recordAudit(req, {
      action: 'payment_gateway.enabled',
      hospital: scope.hospitalId,
      resource: 'HospitalPaymentGateway',
      resourceId: gateway.id || scope.hospitalId,
    })
    return res.json({ success: true, data: { gateway } })
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message, code: error.code })
    return next(error)
  }
})

router.post('/disable', protect, requirePermission('accounts:manage'), async (req, res, next) => {
  try {
    const scope = await resolveTargetHospitalId(req, req.body.hospitalId)
    if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
    const gateway = await setHospitalGatewayEnabled({
      hospitalId: scope.hospitalId,
      provider: req.body.provider || 'razorpay',
      enabled: false,
      userId: req.user._id,
      baseUrl: getBaseUrl(req),
    })
    await recordAudit(req, {
      action: 'payment_gateway.disabled',
      hospital: scope.hospitalId,
      resource: 'HospitalPaymentGateway',
      resourceId: gateway.id || scope.hospitalId,
    })
    return res.json({ success: true, data: { gateway } })
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message })
    return next(error)
  }
})

router.post(
  '/rotate',
  protect,
  requirePermission('accounts:manage'),
  [
    body('provider').optional().isIn(['razorpay']),
    body('mode').optional().isIn(['test', 'live']),
    body('keyId').optional().isString().trim().isLength({ max: 120 }),
    body('keySecret').optional().isString().trim().isLength({ max: 200 }),
    body('webhookSecret').optional().isString().trim().isLength({ max: 200 }),
  ],
  async (req, res, next) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ success: false, message: 'Invalid credential rotation request' })
      }
      const scope = await resolveTargetHospitalId(req, req.body.hospitalId)
      if (scope.error) return res.status(scope.status).json({ success: false, message: scope.error })
      const gateway = await rotateHospitalGatewayCredentials({
        hospitalId: scope.hospitalId,
        provider: req.body.provider || 'razorpay',
        mode: req.body.mode || 'test',
        keyId: req.body.keyId,
        keySecret: req.body.keySecret,
        webhookSecret: req.body.webhookSecret,
        userId: req.user._id,
        baseUrl: getBaseUrl(req),
      })
      await recordAudit(req, {
        action: 'payment_gateway.credentials.rotated',
        hospital: scope.hospitalId,
        resource: 'HospitalPaymentGateway',
        resourceId: gateway.id || scope.hospitalId,
        details: { newKeyVersion: gateway.activeKeyVersion, mode: req.body.mode || 'test' },
      })
      return res.json({ success: true, data: { gateway } })
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, message: error.message })
      return next(error)
    }
  }
)

router.get('/super-admin/overview', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const items = await superAdminListGateways({ baseUrl: getBaseUrl(req) })
    return res.json({ success: true, data: { hospitals: items } })
  } catch (error) {
    return next(error)
  }
})

router.post(
  '/super-admin/:hospitalId/suspend',
  protect,
  requireRoles('super_admin'),
  [body('reason').optional().isString().trim().isLength({ max: 300 })],
  async (req, res, next) => {
    try {
      const exists = await Hospital.findById(req.params.hospitalId).select('_id').lean()
      if (!exists) return res.status(404).json({ success: false, message: 'Hospital not found' })
      const gateway = await superAdminSetSuspension({
        hospitalId: exists._id,
        provider: req.body.provider || 'razorpay',
        suspended: true,
        reason: req.body.reason || 'Suspended by Super Admin',
        adminId: req.user._id,
        baseUrl: getBaseUrl(req),
      })
      await recordAudit(req, {
        action: 'payment_gateway.super_admin.suspended',
        hospital: exists._id,
        resource: 'HospitalPaymentGateway',
        resourceId: gateway.id || exists._id,
        details: { reason: gateway.suspensionReason },
      })
      return res.json({ success: true, data: { gateway } })
    } catch (error) {
      return next(error)
    }
  }
)

router.post('/super-admin/:hospitalId/unsuspend', protect, requireRoles('super_admin'), async (req, res, next) => {
  try {
    const exists = await Hospital.findById(req.params.hospitalId).select('_id').lean()
    if (!exists) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const gateway = await superAdminSetSuspension({
      hospitalId: exists._id,
      provider: req.body.provider || 'razorpay',
      suspended: false,
      reason: '',
      adminId: req.user._id,
      baseUrl: getBaseUrl(req),
    })
    await recordAudit(req, {
      action: 'payment_gateway.super_admin.unsuspended',
      hospital: exists._id,
      resource: 'HospitalPaymentGateway',
      resourceId: gateway.id || exists._id,
    })
    return res.json({ success: true, data: { gateway } })
  } catch (error) {
    return next(error)
  }
})

module.exports = router
