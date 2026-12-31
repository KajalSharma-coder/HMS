const crypto = require('node:crypto')
const { BackupJob, BackupSchedule } = require('../models/Backup')
const AuditLog = require('../models/AuditLog')
const { executeBackupJob, deleteBackupArchive, resolveBackupStorageMode, reconcileInterruptedBackupOperations, DEFAULT_BACKUP_DIR } = require('./backupExecutor')
const { sendTransactionalEmail } = require('./notificationProviders')
const { nextIdentifier } = require('./sequence')

const ENV_DB_MAP = Object.freeze({
  synthetic_test: 'careflow_hms_phase7_test',
  local_dev: 'careflow_hms_dev',
  staging: 'careflow_hms_staging',
  production: 'careflow_hms_prod',
})

const ALERT_COOLDOWN_MS = 6 * 3600_000

function resolveActiveBackupEnvironment() {
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || process.env.NODE_ENV || 'development').trim().toLowerCase()
  if (deployEnv === 'production') return 'production'
  if (deployEnv === 'staging') return 'staging'
  if (deployEnv === 'test') return 'synthetic_test'
  return 'local_dev'
}

function isValidTimeZone(tz) {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: String(tz || 'Asia/Kolkata') })
    return true
  } catch {
    return false
  }
}

function parseCronHourMinute(cronExpression = '0 2 * * *') {
  const parts = String(cronExpression || '0 2 * * *').trim().split(/\s+/)
  const minute = Number.parseInt(parts[0], 10)
  const hour = Number.parseInt(parts[1], 10)
  return {
    minute: Number.isFinite(minute) && minute >= 0 && minute <= 59 ? minute : 0,
    hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : 2,
  }
}

function getTimeZoneOffsetMs(date, timeZone) {
  const tz = isValidTimeZone(timeZone) ? timeZone : 'UTC'
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour === '24' ? '00' : map.hour),
    Number(map.minute),
    Number(map.second)
  )
  return asUtc - date.getTime()
}

function computeNextRunAt(schedule, fromDate = new Date()) {
  const tz = isValidTimeZone(schedule?.timezone) ? schedule.timezone : 'Asia/Kolkata'
  const freq = String(schedule?.frequency || 'daily')
  const { hour, minute } = parseCronHourMinute(schedule?.cronExpression)
  const offsetMs = getTimeZoneOffsetMs(fromDate, tz)
  const localNow = new Date(fromDate.getTime() + offsetMs)

  const targetLocal = new Date(Date.UTC(
    localNow.getUTCFullYear(),
    localNow.getUTCMonth(),
    localNow.getUTCDate(),
    hour,
    minute,
    0,
    0
  ))

  if (freq === 'weekly') {
    targetLocal.setUTCDate(targetLocal.getUTCDate() + 7)
  } else if (freq === 'monthly') {
    targetLocal.setUTCMonth(targetLocal.getUTCMonth() + 1)
  } else {
    if (targetLocal.getTime() <= localNow.getTime()) {
      targetLocal.setUTCDate(targetLocal.getUTCDate() + 1)
    }
  }
  return new Date(targetLocal.getTime() - offsetMs)
}

function detectMissedBackup(schedule, now = new Date()) {
  if (!schedule || !schedule.enabled) return { missed: false, reason: 'disabled', overdueMinutes: 0 }
  const rpoMs = Number(schedule.rpoTargetMinutes || 1440) * 60_000
  if (schedule.nextRunAt) {
    const overdueMs = now.getTime() - new Date(schedule.nextRunAt).getTime()
    if (overdueMs > 60 * 60_000) {
      return { missed: true, reason: 'scheduled_window_missed', overdueMinutes: Math.round(overdueMs / 60_000) }
    }
  }
  if (schedule.lastSuccessAt) {
    const ageMs = now.getTime() - new Date(schedule.lastSuccessAt).getTime()
    if (ageMs > rpoMs) {
      return { missed: true, reason: 'rpo_target_exceeded', overdueMinutes: Math.round((ageMs - rpoMs) / 60_000) }
    }
  }
  return { missed: false, reason: 'on_track', overdueMinutes: 0 }
}

async function emitBackupAlert({ schedule, alertType, subject, summary, emailSender }) {
  const now = new Date()
  if (
    schedule?.lastAlertType === alertType &&
    schedule?.lastAlertAt &&
    now.getTime() - new Date(schedule.lastAlertAt).getTime() < ALERT_COOLDOWN_MS
  ) {
    return { alerted: false, deduplicated: true }
  }

  await BackupSchedule.updateOne(
    { _id: schedule._id },
    { $set: { lastAlertAt: now, lastAlertType: alertType } }
  )

  await AuditLog.create({
    actorRole: 'system',
    action: `backup.alert.${alertType}`,
    resource: 'BackupSchedule',
    resourceId: String(schedule._id),
    status: 'failure',
    details: { scheduleKey: schedule.scheduleKey, environment: schedule.environment, summary },
  }).catch(() => {})

  const alertRecipient = String(process.env.BACKUP_ALERT_EMAIL || process.env.SUPER_ADMIN_EMAIL || 'info@digiskyit.com').trim()
  if (alertRecipient) {
    const sender = emailSender || sendTransactionalEmail
    await sender({
      to: alertRecipient,
      subject: `[Careflow HMS DR Alert] ${subject}`,
      text: `${summary}\nEnvironment: ${schedule.environment}\nSchedule: ${schedule.scheduleKey}\nTime: ${now.toISOString()}`,
    }).catch(() => {})
  }
  return { alerted: true, deduplicated: false }
}

async function enforceBackupRetention({ environment, retentionDays = 30, backupDir = DEFAULT_BACKUP_DIR, dryRun = false } = {}) {
  const cutoff = new Date(Date.now() - Math.max(1, Number(retentionDays || 30)) * 86400_000)
  const recoverableStatuses = ['integrity_verified', 'restore_verified']

  const latestRecoverable = await BackupJob.findOne({
    environment,
    status: { $in: recoverableStatuses },
  }).sort({ completedAt: -1, createdAt: -1 }).select('_id backupId').lean()

  const candidates = await BackupJob.find({
    environment,
    status: { $in: ['integrity_verified', 'restore_verified', 'failed'] },
    protected: { $ne: true },
    legalHold: { $ne: true },
    ...(latestRecoverable ? { _id: { $ne: latestRecoverable._id } } : {}),
    $or: [
      { expiresAt: { $ne: null, $lte: new Date() } },
      { completedAt: { $ne: null, $lt: cutoff } },
      { status: 'failed', createdAt: { $lt: cutoff } },
    ],
  }).lean()

  if (dryRun) {
    return { eligibleCount: candidates.length, expiredIds: candidates.map((c) => c.backupId), preservedLatestId: latestRecoverable?.backupId || null }
  }

  const expiredIds = []
  for (const job of candidates) {
    await deleteBackupArchive(job, { backupDir }).catch(() => {})
    await BackupJob.updateOne({ _id: job._id }, { $set: { status: 'expired' } })
    expiredIds.push(job.backupId)
  }

  return { eligibleCount: candidates.length, expiredIds, preservedLatestId: latestRecoverable?.backupId || null }
}

async function ensureBackupSchedule(environment = resolveActiveBackupEnvironment()) {
  const scheduleKey = `default:${environment}`
  let schedule = await BackupSchedule.findOne({ scheduleKey })
  if (!schedule) {
    schedule = await BackupSchedule.create({
      scheduleKey,
      environment,
      frequency: 'daily',
      cronExpression: '0 2 * * *',
      timezone: 'Asia/Kolkata',
      enabled: false,
      maxRetries: 2,
      retentionDays: 30,
      rpoTargetMinutes: 1440,
      rtoTargetMinutes: 60,
      nextRunAt: computeNextRunAt({ frequency: 'daily', timezone: 'Asia/Kolkata', cronExpression: '0 2 * * *' }),
    })
  }
  return schedule
}

async function runScheduledBackupTick({
  environment = resolveActiveBackupEnvironment(),
  force = false,
  async: asyncMode = false,
  triggerSource = 'scheduler_cron',
  actorId = null,
  backupDir = DEFAULT_BACKUP_DIR,
  sourceDbOverride = '',
  emailSender,
} = {}) {
  const now = new Date()
  await reconcileInterruptedBackupOperations({ environment, now }).catch(() => {})
  const schedule = await ensureBackupSchedule(environment)
  const missed = detectMissedBackup(schedule, now)
  if (missed.missed) {
    await emitBackupAlert({
      schedule,
      alertType: 'missed_backup',
      subject: `Missed backup detected (${environment})`,
      summary: `Backup schedule ${schedule.scheduleKey} missed window (${missed.reason}, overdue ~${missed.overdueMinutes} min).`,
      emailSender,
    })
  }

  if (!force && !schedule.enabled) {
    return { skipped: true, reason: 'schedule_disabled', missed, schedule: schedule.toObject() }
  }
  const due = force || !schedule.nextRunAt || new Date(schedule.nextRunAt).getTime() <= now.getTime()
  if (!due) {
    return { skipped: true, reason: 'not_due_yet', missed, schedule: schedule.toObject() }
  }

  const activeJob = await BackupJob.findOne({
    environment,
    status: { $in: ['requested', 'running', 'archive_created', 'uploaded'] },
    $or: [
      { lockUntil: { $gt: now } },
      { status: 'requested', createdAt: { $gt: new Date(now.getTime() - 10 * 60_000) } },
    ],
  }).lean()
  if (activeJob) {
    return { skipped: true, reason: 'backup_already_running', activeJob, missed, schedule: schedule.toObject() }
  }

  const workerId = `sched-${crypto.randomUUID().slice(0, 8)}`
  const locked = await BackupSchedule.findOneAndUpdate(
    {
      _id: schedule._id,
      $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }],
    },
    {
      $set: {
        lockOwner: workerId,
        lockUntil: new Date(now.getTime() + 10 * 60_000),
        lastAttemptAt: now,
      },
    },
    { returnDocument: 'after' }
  )
  if (!locked) {
    return { skipped: true, reason: 'concurrent_schedule_locked', missed, schedule: schedule.toObject() }
  }

  let job = null
  const finalizeSuccess = async (completedJob) => {
    const nextRunAt = computeNextRunAt(locked, new Date())
    await BackupSchedule.updateOne(
      { _id: locked._id, lockOwner: workerId },
      {
        $set: {
          lastSuccessAt: new Date(),
          consecutiveFailures: 0,
          nextRunAt,
          lockOwner: '',
          lockUntil: null,
        },
      }
    )

    const retention = await enforceBackupRetention({
      environment,
      retentionDays: locked.retentionDays,
      backupDir,
    })

    return {
      skipped: false,
      job: completedJob,
      retention,
      nextRunAt,
      missed,
    }
  }

  const handleFailure = async (err) => {
    const failures = Number(locked.consecutiveFailures || 0) + 1
    const backoffMinutes = Math.min(60, Math.pow(2, Math.max(0, failures - 1)) * 5)
    const retryAt = new Date(Date.now() + backoffMinutes * 60_000)

    if (job) {
      await BackupJob.updateOne(
        { _id: job._id, status: { $in: ['requested', 'running', 'archive_created', 'uploaded'] } },
        {
          $set: {
            status: 'failed',
            failureReason: String(err.message || 'Scheduled backup failed').slice(0, 1000),
            nextRetryAt: failures <= Number(locked.maxRetries || 2) ? retryAt : null,
            lockOwner: '',
            lockUntil: null,
          },
        }
      ).catch(() => {})
    }

    await BackupSchedule.updateOne(
      { _id: locked._id, lockOwner: workerId },
      {
        $set: {
          lastFailureAt: new Date(),
          consecutiveFailures: failures,
          nextRunAt: failures <= Number(locked.maxRetries || 2) ? retryAt : computeNextRunAt(locked, new Date()),
          lockOwner: '',
          lockUntil: null,
        },
      }
    ).catch(() => {})

    await emitBackupAlert({
      schedule: locked,
      alertType: 'backup_failed',
      subject: `Backup failed (${environment})`,
      summary: `Scheduled backup failed (attempt #${failures}): ${err.message}`,
      emailSender,
    })
  }

  try {
    // Validate persistent storage config before creating/running scheduled backup
    resolveBackupStorageMode()

    const backupId = await nextIdentifier('BKP')
    const idempotencyKey = `sched:${environment}:${now.toISOString().slice(0, 16)}:${crypto.randomUUID().slice(0, 6)}`
    job = await BackupJob.create({
      backupId,
      idempotencyKey,
      backupType: triggerSource === 'manual_admin' ? 'manual' : 'scheduled',
      triggeredBy: triggerSource,
      scheduleKey: locked.scheduleKey,
      environment,
      databaseName: ENV_DB_MAP[environment] || 'careflow_hms_dev',
      status: 'requested',
      consistencyMethod: 'logical_mongodump',
      maxRetries: locked.maxRetries,
      expiresAt: new Date(now.getTime() + Number(locked.retentionDays || 30) * 86400_000),
      reason: `Automated ${locked.frequency} backup (${triggerSource})`,
      requestedBy: actorId || null,
    })

    if (asyncMode) {
      setImmediate(() => {
        executeBackupJob(job._id, { workerId, backupDir, sourceDbOverride })
          .then((completedJob) => finalizeSuccess(completedJob))
          .catch((err) => handleFailure(err))
      })
      return {
        skipped: false,
        accepted: true,
        job: job.toObject(),
        missed,
      }
    }

    const completedJob = await executeBackupJob(job._id, { workerId, backupDir, sourceDbOverride })
    return await finalizeSuccess(completedJob)
  } catch (err) {
    await handleFailure(err)
    throw err
  }
}

module.exports = {
  ENV_DB_MAP,
  resolveActiveBackupEnvironment,
  isValidTimeZone,
  computeNextRunAt,
  detectMissedBackup,
  emitBackupAlert,
  enforceBackupRetention,
  ensureBackupSchedule,
  runScheduledBackupTick,
}

