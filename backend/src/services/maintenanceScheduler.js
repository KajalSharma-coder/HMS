const crypto = require('node:crypto')
const os = require('node:os')
const mongoose = require('mongoose')
const SchedulerLock = require('../models/SchedulerLock')
const Notification = require('../models/Notification')
const { HospitalSubscription, SaasPayment } = require('../models/SaasBilling')
const { SaasServiceAgreement } = require('../models/SaasCommercial')
const Payment = require('../models/Payment')
const { processOne, queueDueReminders } = require('./notifications')
const { processDueAnnouncements } = require('./announcements')
const { runScheduledBackupTick, resolveActiveBackupEnvironment } = require('./backupScheduler')

const LOCK_LEASE_MS = 120_000

async function acquireSchedulerLock({ lockKey, runKey = '', ownerInstance = `${os.hostname()}:${process.pid}` }) {
  const now = new Date()
  const leaseUntil = new Date(now.getTime() + LOCK_LEASE_MS)

  if (runKey) {
    const alreadyRan = await SchedulerLock.findOne({ lockKey, lastRunKey: runKey }).lean()
    if (alreadyRan) {
      return { acquired: false, reason: 'already_executed_for_run_key', lock: alreadyRan }
    }
  }

  try {
    const doc = await SchedulerLock.findOneAndUpdate(
      {
        lockKey,
        $or: [
          { lockedUntil: null },
          { lockedUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          lockKey,
          ownerInstance,
          lockedUntil: leaseUntil,
        },
      },
      { upsert: true, new: true }
    ).lean()
    return { acquired: true, lock: doc }
  } catch (err) {
    if (err?.code === 11000) {
      return { acquired: false, reason: 'lock_held' }
    }
    throw err
  }
}

async function releaseSchedulerLock({ lockKey, runKey = '', result = null }) {
  const update = {
    lockedUntil: null,
    lastRunAt: new Date(),
    lastResult: result,
  }
  if (runKey) update.lastRunKey = runKey
  await SchedulerLock.updateOne({ lockKey }, { $set: update })
}

async function runNotificationRetries({ limit = 25 } = {}) {
  const maxItems = Math.min(100, Math.max(1, Number(limit) || 25))
  let processed = 0
  for (let i = 0; i < maxItems; i++) {
    const didWork = await processOne()
    if (!didWork) break
    processed += 1
  }
  await queueDueReminders().catch(() => {})
  await processDueAnnouncements().catch(() => {})
  return { processed }
}

async function runSubscriptionExpiryCheck({ now = new Date() } = {}) {
  const expiredTrials = await HospitalSubscription.updateMany(
    {
      status: 'trialing',
      trialEndsAt: { $ne: null, $lt: now },
      $or: [{ currentPeriodEnd: null }, { currentPeriodEnd: { $lt: now } }],
    },
    { $set: { status: 'expired' } }
  )

  const pastDueSubs = await HospitalSubscription.updateMany(
    {
      status: 'active',
      currentPeriodEnd: { $ne: null, $lt: now },
      gracePeriodEndsAt: { $ne: null, $lt: now },
    },
    { $set: { status: 'past_due' } }
  )

  return {
    expiredTrialsUpdated: expiredTrials.modifiedCount || 0,
    pastDueUpdated: pastDueSubs.modifiedCount || 0,
  }
}

async function runAmcRenewalReminders({ now = new Date(), windowDays = 30 } = {}) {
  const cutoff = new Date(now.getTime() + windowDays * 86_400_000)
  const expiringCount = await SaasServiceAgreement.countDocuments({
    status: 'active',
    expiryDate: { $gte: now, $lte: cutoff },
  })
  return { expiringWithinDays: windowDays, expiringCount }
}

async function runPaymentReconciliationScan({ now = new Date() } = {}) {
  const staleCutoff = new Date(now.getTime() - 30 * 60_000)
  const [stalePatientPayments, staleSaasPayments] = await Promise.all([
    Payment.countDocuments({ status: { $in: ['created', 'pending'] }, createdAt: { $lte: staleCutoff } }),
    SaasPayment.countDocuments({ status: { $in: ['created', 'pending'] }, createdAt: { $lte: staleCutoff } }),
  ])
  return { stalePatientPayments, staleSaasPayments }
}

async function executeMaintenanceRun({
  tasks = ['notifications_retry', 'subscription_expiry', 'amc_reminders', 'payment_reconciliation'],
  runKey = '',
  triggerSource = 'external_scheduler',
} = {}) {
  const normalizedTasks = Array.isArray(tasks) && tasks.length > 0
    ? tasks
    : ['notifications_retry', 'subscription_expiry', 'amc_reminders', 'payment_reconciliation']
  const lockKey = 'platform_maintenance'
  const ownerInstance = `${os.hostname()}:${process.pid}:${crypto.randomBytes(4).toString('hex')}`

  const lockRes = await acquireSchedulerLock({ lockKey, runKey, ownerInstance })
  if (!lockRes.acquired) {
    return {
      skipped: true,
      reason: lockRes.reason || 'lock_held',
      lockKey,
      triggerSource,
    }
  }

  const results = {}
  try {
    if (normalizedTasks.includes('notifications_retry')) {
      results.notifications_retry = await runNotificationRetries()
    }
    if (normalizedTasks.includes('subscription_expiry')) {
      results.subscription_expiry = await runSubscriptionExpiryCheck()
    }
    if (normalizedTasks.includes('amc_reminders')) {
      results.amc_reminders = await runAmcRenewalReminders()
    }
    if (normalizedTasks.includes('payment_reconciliation')) {
      results.payment_reconciliation = await runPaymentReconciliationScan()
    }
    if (normalizedTasks.includes('backup_tick')) {
      results.backup_tick = await runScheduledBackupTick({
        environment: resolveActiveBackupEnvironment(),
        force: false,
        triggerSource: 'external_webhook',
      })
    }
    await releaseSchedulerLock({ lockKey, runKey, result: { ok: true, tasks: normalizedTasks } })
    return {
      skipped: false,
      lockKey,
      runKey: runKey || null,
      triggerSource,
      results,
    }
  } catch (err) {
    await releaseSchedulerLock({ lockKey, runKey: '', result: { ok: false, error: err?.message || 'maintenance_failed' } }).catch(() => {})
    throw err
  }
}

async function getOperationalHealthSnapshot() {
  const mem = process.memoryUsage()
  const [queuedNotifications, failedNotifications, locks] = await Promise.all([
    Notification.countDocuments({ status: 'queued' }),
    Notification.countDocuments({ status: 'failed' }),
    SchedulerLock.find({}, { lockKey: 1, lockedUntil: 1, lastRunAt: 1, lastRunKey: 1 }).lean(),
  ])
  return {
    uptimeSeconds: Math.round(process.uptime()),
    memoryMb: {
      rss: Math.round(mem.rss / 1048576),
      heapUsed: Math.round(mem.heapUsed / 1048576),
      heapTotal: Math.round(mem.heapTotal / 1048576),
    },
    database: {
      readyState: mongoose.connection.readyState,
      connected: mongoose.connection.readyState === 1,
    },
    notifications: {
      queued: queuedNotifications,
      failed: failedNotifications,
    },
    schedulerLocks: locks.map((l) => ({
      lockKey: l.lockKey,
      locked: Boolean(l.lockedUntil && new Date(l.lockedUntil).getTime() > Date.now()),
      lastRunAt: l.lastRunAt,
      lastRunKey: l.lastRunKey || null,
    })),
  }
}

module.exports = {
  acquireSchedulerLock,
  releaseSchedulerLock,
  executeMaintenanceRun,
  getOperationalHealthSnapshot,
  runNotificationRetries,
  runSubscriptionExpiryCheck,
  runAmcRenewalReminders,
  runPaymentReconciliationScan,
}

