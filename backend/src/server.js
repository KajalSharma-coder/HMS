const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const rootEnvPath = path.resolve(process.cwd(), '.env')
const backendEnvPath = path.resolve(__dirname, '../.env')
const activeEnvPath = fs.existsSync(rootEnvPath) ? rootEnvPath : (fs.existsSync(backendEnvPath) ? backendEnvPath : null)
if (activeEnvPath) require('dotenv').config({ path: activeEnvPath, override: false })
const mongoose = require('mongoose')
const app = require('./app')
const { connectDatabase } = require('./config/db')

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    if (process.env.NODE_ENV === 'production' && process.env.STRICT_JWT_CHECK === 'true') {
      throw new Error('JWT_SECRET must be at least 32 characters')
    }
    console.warn('[AI Studio] JWT_SECRET not configured — using stable session secret fallback')
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'careflow-hms-stable-jwt-secret-fallback-key-2026-9876543210'
  }
  await connectDatabase(undefined, {
    allowOffline: process.env.NODE_ENV !== 'production',
    recordDiagnostics: process.env.NODE_ENV !== 'production',
  })
  if (process.env.NODE_ENV !== 'production' && process.env.HMS_RUN_ISOLATED_TESTS) {
    const { runIsolatedTestsFromManagedRuntime } = require('./scripts/isolatedTestRunner')
    void runIsolatedTestsFromManagedRuntime(process.env.HMS_RUN_ISOLATED_TESTS)
  }
  const { processOne, queueDueReminders } = require('./services/notifications')
  const isDbConnected = () => mongoose.connection.readyState === 1
  const notificationWorker = setInterval(() => {
    if (isDbConnected()) processOne().catch(() => console.error('Notification queue worker failed'))
  }, Number(process.env.NOTIFICATION_POLL_MS) || 3000)
  const reminderWorker = setInterval(() => {
    if (isDbConnected()) queueDueReminders().catch(() => console.error('Notification reminder scan failed'))
  }, 60_000)
  notificationWorker.unref()
  reminderWorker.unref()
  if (isDbConnected()) {
    void queueDueReminders().catch(() => console.error('Notification reminder scan failed'))
  }
  let reconnecting = false
  const reconnectTimer = setInterval(() => {
    if (!isDbConnected() && !reconnecting) {
      reconnecting = true
      void connectDatabase(undefined, {
        allowOffline: process.env.NODE_ENV !== 'production',
        recordDiagnostics: process.env.NODE_ENV !== 'production',
      }).finally(() => { reconnecting = false })
    }
  }, 15_000)
  reconnectTimer.unref()
  const port = Number(process.env.PORT) || 5000
  const server = app.listen(port, '0.0.0.0', () => console.log(`Careflow API listening on http://0.0.0.0:${port}`))
  const shutdown = () => {
    clearInterval(notificationWorker)
    clearInterval(reminderWorker)
    clearInterval(reconnectTimer)
    server.close(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (require.main === module) start().catch((error) => { console.error(error.message); process.exit(1) })
module.exports = { start }
