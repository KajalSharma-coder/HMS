const { getHospitalEntitlement } = require('../services/saasBilling')
const Admission = require('../models/Admission')

const EXEMPT_PATH_PREFIXES = ['/api/v1/emergency', '/api/v1/backup/exports', '/api/v1/saas', '/api/v1/auth']

function enforceSubscriptionEntitlement({ featureModule = '', limitKey = '' } = {}) {
  return async (req, res, next) => {
    try {
      if (!req.user || req.user.role === 'super_admin' || !req.user.hospital) return next()
      const fullPath = `${req.baseUrl || ''}${req.path || ''}`
      if (EXEMPT_PATH_PREFIXES.some((prefix) => fullPath.startsWith(prefix))) return next()
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()

      const ent = await getHospitalEntitlement(req.user.hospital)
      if (!ent.hasSubscription) return next()

      if (ent.isExpired) {
        return res.status(402).json({
          success: false,
          code: 'SUBSCRIPTION_EXPIRED',
          message: 'Your hospital Careflow HMS subscription has expired. Existing clinical records, emergency care, and data exports remain accessible; please renew under My Subscription.',
          entitlement: { status: ent.status, clinicalReadAccessPreserved: true, emergencyBypass: true },
        })
      }

      if (featureModule && Array.isArray(ent.enabledModules) && ent.enabledModules.length > 0 && !ent.enabledModules.includes(featureModule)) {
        // Clinical safety net: never trap already-admitted patients without a discharge workflow
        const hasDischargeBypass =
          featureModule === 'discharges' &&
          (ent.enabledModules.includes('admissions') ||
            Boolean(await Admission.exists({ hospital: req.user.hospital?._id || req.user.hospital, status: { $in: ['admitted', 'discharge_requested'] } })))
        if (!hasDischargeBypass) {
          return res.status(403).json({
            success: false,
            code: 'MODULE_NOT_IN_PLAN',
            message: `Module '${featureModule}' is not included in your current subscription plan (${ent.planName}).`,
          })
        }
      }

      if (limitKey && req.method === 'POST' && ent.limits && ent.usage) {
        const usageKey = limitKey === 'maxUsers' ? 'users' : limitKey === 'maxDoctors' ? 'doctors' : limitKey === 'maxBeds' ? 'beds' : ''
        if (usageKey && Number(ent.usage[usageKey]) >= Number(ent.limits[limitKey])) {
          return res.status(402).json({
            success: false,
            code: 'PLAN_LIMIT_REACHED',
            message: `Your subscription plan limit (${limitKey}: ${ent.limits[limitKey]}) has been reached. Upgrade your plan to add more.`,
          })
        }
      }

      req.saasEntitlement = ent
      return next()
    } catch (err) {
      return next(err)
    }
  }
}

module.exports = { enforceSubscriptionEntitlement }

