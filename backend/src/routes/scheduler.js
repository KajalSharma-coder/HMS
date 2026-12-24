const crypto = require('node:crypto')
const express = require('express')
const { protect, requireRoles } = require('../middleware/auth')
const { executeMaintenanceRun, getOperationalHealthSnapshot } = require('../services/maintenanceScheduler')

const router = express.Router()

function verifySchedulerToken(req, res, next) {
  const tokenHeader = String(req.headers['x-scheduler-token'] || req.headers['x-backup-scheduler-token'] || '').trim()
  if (tokenHeader) {
    const expected = String(process.env.MAINTENANCE_SCHEDULER_TOKEN || process.env.BACKUP_SCHEDULER_TOKEN || '').trim()
    if (!expected || expected.length < 24) {
      return res.status(503).json({
        success: false,
        code: 'SCHEDULER_TOKEN_NOT_CONFIGURED',
        message: 'External scheduler token is not configured.',
      })
    }
    const a = crypto.createHash('sha256').update(tokenHeader).digest()
    const b = crypto.createHash('sha256').update(expected).digest()
    if (!crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ success: false, message: 'Invalid scheduler token' })
    }
    req.schedulerTriggerSource = 'external_scheduler'
    return next()
  }

  return protect(req, res, (authErr) => {
    if (authErr) return next(authErr)
    return requireRoles('super_admin')(req, res, (roleErr) => {
      if (roleErr) return next(roleErr)
      req.schedulerTriggerSource = 'manual_admin'
      return next()
    })
  })
}

router.post('/run', verifySchedulerToken, async (req, res, next) => {
  try {
    const tasks = Array.isArray(req.body?.tasks) ? req.body.tasks : undefined
    const runKey = String(req.body?.runKey || '').trim().slice(0, 120)
    const result = await executeMaintenanceRun({
      tasks,
      runKey,
      triggerSource: req.schedulerTriggerSource || 'external_scheduler',
    })
    return res.status(result.skipped ? 200 : 201).json({ success: true, data: result })
  } catch (err) {
    return next(err)
  }
})

router.get('/status', verifySchedulerToken, async (req, res, next) => {
  try {
    const snapshot = await getOperationalHealthSnapshot()
    return res.json({ success: true, data: snapshot })
  } catch (err) {
    return next(err)
  }
})

module.exports = router

