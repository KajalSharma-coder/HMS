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
  let reconnectDelayMs = 5_000
  let reconnectTimer = null
  const scheduleReconnect = () => {
    if (reconnectTimer || isDbConnected()) return
    const jitter = Math.floor(Math.random() * 1000)
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null
      if (isDbConnected()) {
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
          recordDiagnostics: process.env.NODE_ENV !== 'production',
        })
        if (conn && isDbConnected()) {
          reconnectDelayMs = 5_000
          console.log(`[server] MongoDB connected (${conn.name || 'default'})`)
          void queueDueReminders().catch(() => console.error('Notification reminder scan failed'))
          return
        }
        reconnectDelayMs = Math.min(120_000, reconnectDelayMs * 2)
      } finally {
        reconnecting = false
        if (!isDbConnected()) scheduleReconnect()
      }
    }, reconnectDelayMs + jitter)
    reconnectTimer.unref()
  }
  mongoose.connection.on('disconnected', () => {
    if (!reconnectTimer && !reconnecting) scheduleReconnect()
  })
  if (!isDbConnected()) scheduleReconnect()
  const port = Number(process.env.PORT) || 5000
  const server = app.listen(port, '0.0.0.0', () => console.log(`Careflow API listening on http://0.0.0.0:${port}`))
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[server] Port ${port} is already in use. Stop the existing process before starting Careflow API.`)
    } else {
      console.error('[server] HTTP server error:', error)
    }
    process.exit(1)
  })
  const shutdown = () => {
    clearInterval(notificationWorker)
    clearInterval(reminderWorker)
    if (reconnectTimer) clearTimeout(reconnectTimer)
    server.close(() => process.exit(0))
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
