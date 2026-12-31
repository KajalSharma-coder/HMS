const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const rootEnvPath = path.resolve(process.cwd(), '.env')
const backendEnvPath = path.resolve(__dirname, '../.env')
const activeEnvPath = fs.existsSync(rootEnvPath) ? rootEnvPath : (fs.existsSync(backendEnvPath) ? backendEnvPath : null)
if (activeEnvPath) require('dotenv').config({ path: activeEnvPath, override: false })
const mongoose = require('mongoose')
const app = require('./app')
const { connectDatabase, resolveMongoUri, getLastDbDiag, isTransientDbFailure } = require('./config/db')
const { resolveDeploymentEnv, isCloudHostedEnv, assertCloudRuntimeEnv, validateMongoConnectionSecurity } = require('./config/dbSecurity')

async function start() {
  const cloudCheck = assertCloudRuntimeEnv()
  if (!cloudCheck.ok) {
    throw new Error(cloudCheck.message)
  }
  const deployEnv = resolveDeploymentEnv()
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    if (process.env.NODE_ENV === 'production' || process.env.STRICT_JWT_CHECK === 'true') {
      throw new Error('JWT_SECRET must be at least 32 characters')
    }
    console.warn('[AI Studio] JWT_SECRET not configured — using stable session secret fallback')
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'careflow-hms-stable-jwt-secret-fallback-key-2026-9876543210'
  }
  if (isCloudHostedEnv(deployEnv)) {
    const sec = validateMongoConnectionSecurity(resolveMongoUri(), deployEnv)
    if (!sec.ok) {
      const err = new Error(sec.message)
      err.name = 'ConfigurationError'
      err.failureCategory = sec.failureCategory
      throw err
    }
  }
  const port = Number(process.env.PORT) || 5000
  const server = app.listen(port, '0.0.0.0', () => console.log(`Careflow API listening on http://0.0.0.0:${port} (env=${deployEnv})`))
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[server] Port ${port} is already in use. Stop the existing process before starting Careflow API.`)
    } else {
      console.error('[server] HTTP server error:', error)
    }
    process.exitCode = 1
  })
  if (process.env.NODE_ENV !== 'production' && process.env.HMS_RUN_ISOLATED_TESTS) {
    const { runIsolatedTestsFromManagedRuntime } = require('./scripts/isolatedTestRunner')
    void runIsolatedTestsFromManagedRuntime(process.env.HMS_RUN_ISOLATED_TESTS)
  }
  const { processOne, queueDueReminders } = require('./services/notifications')
  const { processDueAnnouncements } = require('./services/announcements')
  const isDbConnected = () => mongoose.connection.readyState === 1
  const notificationWorker = setInterval(() => {
    if (isDbConnected()) processOne().catch(() => console.error('Notification queue worker failed'))
  }, Number(process.env.NOTIFICATION_POLL_MS) || 3000)
  const reminderWorker = setInterval(() => {
    if (isDbConnected()) {
      queueDueReminders().catch(() => console.error('Notification reminder scan failed'))
      processDueAnnouncements().catch(() => console.error('Scheduled announcement worker failed'))
    }
  }, 60_000)
  notificationWorker.unref()
  reminderWorker.unref()
  if (isDbConnected()) {
    void queueDueReminders().catch(() => console.error('Notification reminder scan failed'))
  }
  let reconnecting = false
  let shuttingDown = false
  let reconnectDelayMs = 5_000
  let reconnectTimer = null
  const scheduleReconnect = () => {
    if (shuttingDown || reconnectTimer || isDbConnected()) return
    const lastDiag = getLastDbDiag()
    if (lastDiag?.permanentFailure || (lastDiag?.failureCategory && !isTransientDbFailure(lastDiag.failureCategory))) {
      return
    }
    const jitter = Math.floor(Math.random() * 1000)
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null
      if (shuttingDown || isDbConnected()) {
        reconnectDelayMs = 5_000
        return
      }
      if (reconnecting) {
        scheduleReconnect()
        return
      }
      reconnecting = true
      try {
        const conn = await connectDatabase(undefined, {
          allowOffline: process.env.NODE_ENV !== 'production',
          allowTransientOffline: true,
          recordDiagnostics: true,
        })
        if (conn && isDbConnected()) {
          reconnectDelayMs = 5_000
          console.log(`[server] MongoDB connected (${conn.name || 'default'}, env=${deployEnv})`)
          void queueDueReminders().catch(() => console.error('Notification reminder scan failed'))
          const { reconcileInterruptedBackupOperations } = require('./services/backupExecutor')
          const { resolveActiveBackupEnvironment } = require('./services/backupScheduler')
          void reconcileInterruptedBackupOperations({ environment: resolveActiveBackupEnvironment(), onStartup: true }).catch(() => {})
          return
        }
        reconnectDelayMs = Math.min(120_000, reconnectDelayMs * 2)
      } finally {
        reconnecting = false
        if (!shuttingDown && !isDbConnected()) scheduleReconnect()
      }
    }, reconnectDelayMs + jitter)
    reconnectTimer.unref()
  }
  mongoose.connection.on('disconnected', () => {
    if (!shuttingDown && !reconnectTimer && !reconnecting) scheduleReconnect()
  })
  void connectDatabase(undefined, {
    allowOffline: process.env.NODE_ENV !== 'production',
    allowTransientOffline: true,
    recordDiagnostics: true,
  })
    .then((conn) => {
      if (conn && isDbConnected()) {
        void queueDueReminders().catch(() => console.error('Notification reminder scan failed'))
        const { reconcileInterruptedBackupOperations } = require('./services/backupExecutor')
        const { resolveActiveBackupEnvironment } = require('./services/backupScheduler')
        void reconcileInterruptedBackupOperations({ environment: resolveActiveBackupEnvironment(), onStartup: true }).catch(() => {})
      } else if (!shuttingDown) {
        scheduleReconnect()
      }
    })
    .catch((err) => {
      console.error('[server] Initial MongoDB connection failed:', err?.message || err)
      if (!shuttingDown && isTransientDbFailure(err?.failureCategory)) scheduleReconnect()
    })
  const shutdown = () => {
    if (shuttingDown) return
    shuttingDown = true
    clearInterval(notificationWorker)
    clearInterval(reminderWorker)
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    server.close(async () => {
      try {
        await mongoose.disconnect()
      } catch {}
      process.exitCode = 0
    })
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

process.on('unhandledRejection', (reason) => {
  console.error('[server] Unhandled promise rejection:', reason)
})
process.on('uncaughtException', (error) => {
  console.error('[server] Uncaught exception:', error)
  process.exit(1)
})

if (require.main === module) start().catch((error) => { console.error(error?.stack || error.message); process.exit(1) })
module.exports = { start }
