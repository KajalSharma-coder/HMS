const fs = require('fs')
const os = require('os')
const path = require('path')
const dns = require('node:dns')
const dnsPromises = require('node:dns/promises')
const net = require('node:net')
const mongoose = require('mongoose')

const { isPlaceholderUri, resolveTestTarget } = require('./testTarget')
const {
  resolveDeploymentEnv,
  isCloudHostedEnv,
  validateMongoConnectionSecurity,
  buildMongooseConnectOptions,
} = require('./dbSecurity')

mongoose.set('strictQuery', true)
mongoose.set('bufferCommands', false)

const DIAG_FILE = path.join(os.tmpdir(), 'careflow-db-diag.json')

function sanitizeMessage(msg) {
  if (!msg) return ''
  return String(msg)
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb$1://[REDACTED]')
    .replace(/[a-z0-9.-]+\.mongodb\.net(:\d+)?/gi, '[ATLAS_HOST]')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '[HOST_IP]')
}

function classifyFailure(err) {
  const name = err?.name || ''
  const code = err?.code ?? null
  const codeName = err?.codeName || null
  const msg = String(err?.message || '')
  const lower = msg.toLowerCase()
  const reasonMsg = String(err?.reason?.message || '').toLowerCase()
  const combined = `${lower} ${reasonMsg}`

  let failureCategory = 'connection_timeout'
  if (name === 'MongoParseError' || combined.includes('invalid scheme') || combined.includes('uri malformed') || combined.includes('unescaped') || combined.includes('cannot be parsed')) {
    failureCategory = 'invalid_uri_or_encoding'
  } else if (combined.includes('querysrv') || combined.includes('enotfound') || combined.includes('eservfail') || combined.includes('getaddrinfo')) {
    failureCategory = 'dns_srv_resolution'
  } else if (combined.includes('tlsv1 alert internal error') || combined.includes('ssl alert number 80') || combined.includes('whitelist') || combined.includes('ip address') || combined.includes('could not connect to any servers in your mongodb atlas cluster') || name === 'MongoServerSelectionError') {
    failureCategory = 'atlas_ip_allowlist_or_timeout'
  } else if (combined.includes('ssl') || combined.includes('tls') || combined.includes('cert_') || combined.includes('err_ssl')) {
    failureCategory = 'tls_handshake'
  } else if (code === 8000 || code === 18 || combined.includes('authentication failed') || combined.includes('bad auth')) {
    failureCategory = 'incorrect_username_or_password'
  } else if (code === 13 || combined.includes('not authorized') || combined.includes('unauthorized')) {
    failureCategory = 'database_permissions'
  } else if (combined.includes('timed out') || combined.includes('timeout')) {
    failureCategory = 'connection_timeout'
  }

  let serverErrorTypes = []
  if (err?.reason?.servers && typeof err.reason.servers.values === 'function') {
    for (const s of err.reason.servers.values()) {
      if (s?.error?.name || s?.error?.message) {
        serverErrorTypes.push(`${s.error.name || 'Error'}: ${sanitizeMessage(s.error.message || '')}`)
      }
    }
  }

  return {
    connected: false,
    readyState: mongoose.connection.readyState,
    dbName: null,
    txSupported: null,
    failureCategory,
    errorName: name,
    errorCode: code,
    codeName,
    reasonType: err?.reason?.type || null,
    serverErrorTypes: [...new Set(serverErrorTypes)].slice(0, 3),
    sanitizedMessage: sanitizeMessage(msg),
    timestamp: new Date().toISOString(),
  }
}

let lastDiag = null
let connectInFlight = null
let listenersAttached = false
const logThrottleMap = new Map()
const dbMetrics = {
  connectSuccessCount: 0,
  connectFailureCount: 0,
  reconnectCount: 0,
  disconnectCount: 0,
  lastConnectedAt: null,
  lastDisconnectedAt: null,
  lastFailureAt: null,
  lastFailureCategory: null,
}

const PERMANENT_CATEGORIES = new Set([
  'missing_mongodb_uri',
  'unresolved_secret_placeholder',
  'invalid_uri_or_encoding',
  'unsafe_connection_config',
  'environment_mismatch',
  'incorrect_username_or_password',
  'database_permissions',
])

function isTransientDbFailure(category) {
  return !PERMANENT_CATEGORIES.has(String(category || ''))
}

function rateLimitedDbLog(key, message, level = 'warn', windowMs = 60_000) {
  const now = Date.now()
  const prev = logThrottleMap.get(key) || 0
  if (now - prev < windowMs) return false
  logThrottleMap.set(key, now)
  const logger = typeof console[level] === 'function' ? console[level] : console.warn
  logger(message)
  return true
}

function attachConnectionListeners() {
  if (listenersAttached) return
  listenersAttached = true
  mongoose.connection.on('connected', () => {
    dbMetrics.connectSuccessCount += 1
    dbMetrics.lastConnectedAt = new Date().toISOString()
    writeInternalDiag({
      connected: true,
      readyState: mongoose.connection.readyState,
      dbName: mongoose.connection.name,
      txSupported: lastDiag?.txSupported ?? null,
      txError: lastDiag?.txError ?? null,
      failureCategory: null,
      permanentFailure: false,
      errorName: null,
      errorCode: null,
      codeName: null,
      sanitizedMessage: null,
      timestamp: dbMetrics.lastConnectedAt,
    })
  })
  mongoose.connection.on('reconnected', () => {
    dbMetrics.reconnectCount += 1
    dbMetrics.lastConnectedAt = new Date().toISOString()
    console.log(JSON.stringify({ event: 'db.reconnected', dbName: mongoose.connection.name, timestamp: dbMetrics.lastConnectedAt }))
  })
  mongoose.connection.on('disconnected', () => {
    dbMetrics.disconnectCount += 1
    dbMetrics.lastDisconnectedAt = new Date().toISOString()
    if (lastDiag?.connected) {
      writeInternalDiag({
        ...lastDiag,
        connected: false,
        readyState: mongoose.connection.readyState,
        failureCategory: lastDiag?.failureCategory || 'connection_lost',
        timestamp: dbMetrics.lastDisconnectedAt,
      })
    }
    rateLimitedDbLog('db_disconnected', JSON.stringify({ event: 'db.disconnected', timestamp: dbMetrics.lastDisconnectedAt }), 'warn')
  })
  mongoose.connection.on('error', (err) => {
    const diag = classifyFailure(err)
    dbMetrics.connectFailureCount += 1
    dbMetrics.lastFailureAt = diag.timestamp
    dbMetrics.lastFailureCategory = diag.failureCategory
    rateLimitedDbLog(
      `db_err_${diag.failureCategory}`,
      JSON.stringify({ event: 'db.error', failureCategory: diag.failureCategory, message: diag.sanitizedMessage, timestamp: diag.timestamp }),
      'error'
    )
  })
}

function getDbMonitoringSnapshot() {
  const client = mongoose.connection?.getClient?.()
  const poolStats = client?.topology?.s?.servers
    ? [...client.topology.s.servers.values()].map((srv) => ({
      state: srv?.description?.type || 'unknown',
      roundTripTimeMs: srv?.description?.roundTripTime ?? null,
    }))
    : []
  return {
    deployEnv: resolveDeploymentEnv(),
    connected: mongoose.connection.readyState === 1,
    readyState: mongoose.connection.readyState,
    dbName: mongoose.connection.name || null,
    txSupported: lastDiag?.txSupported ?? null,
    lastFailureCategory: lastDiag?.failureCategory || dbMetrics.lastFailureCategory || null,
    permanentFailure: Boolean(lastDiag?.permanentFailure),
    metrics: { ...dbMetrics },
    topology: poolStats,
  }
}

function writeInternalDiag(payload) {
  lastDiag = payload
  try {
    fs.writeFileSync(DIAG_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 })
  } catch {
    // Ignore internal diag write issues
  }
}
function getLastDbDiag() { return lastDiag }

async function checkTransactionSupport() {
  let txSupported = false
  let txError = null
  const session = await mongoose.startSession()
  try {
    await session.withTransaction(async () => {
      await mongoose.connection.db.collection('__tx_probe').findOne({}, { session })
    })
    txSupported = true
  } catch (err) {
    txError = sanitizeMessage(err?.message || 'Transaction unsupported')
  } finally {
    await session.endSession()
  }
  return { txSupported, txError }
}

function isTestRuntime() {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT)
}

function resolveMongoUri(explicitUri) {
  if (isTestRuntime()) {
    const resolved = resolveTestTarget(
      explicitUri ? { ...process.env, HMS_TEST_MONGODB_URI: explicitUri, MONGODB_URI: '' } : process.env
    )
    return resolved.uri
  }
  if (explicitUri && !isPlaceholderUri(explicitUri)) return explicitUri
  const atlasUri = process.env.HMS_ATLAS_URI
  if (atlasUri && !isPlaceholderUri(atlasUri)) return atlasUri
  return explicitUri || process.env.MONGODB_URI
}

function configureDnsResolver(rawServers = process.env.HMS_DNS_SERVERS) {
  const value = String(rawServers || '').trim()
  if (!value) return null
  const servers = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry && net.isIP(entry) !== 0)
  if (!servers.length) {
    console.warn('[db] HMS_DNS_SERVERS is set but contains no valid IP addresses; using default DNS')
    return null
  }
  dns.setServers(servers)
  dnsPromises.setServers(servers)
  return servers
}

async function connectDatabase(uri, { allowOffline = false, allowTransientOffline = false, recordDiagnostics = false } = {}) {
  if (isTestRuntime()) {
    allowOffline = false
    allowTransientOffline = false
  }
  if (mongoose.connection.readyState === 1) return mongoose.connection
  if (connectInFlight) return connectInFlight

  connectInFlight = (async () => {
    attachConnectionListeners()
    const deployEnv = resolveDeploymentEnv()
    // Only apply HMS_DNS_SERVERS when explicitly set (cloud platforms should use native DNS by default)
    if (!isCloudHostedEnv(deployEnv) || process.env.HMS_DNS_SERVERS) {
      configureDnsResolver()
    }
    const targetUri = resolveMongoUri(uri)
    if (!isTestRuntime()) {
      const sec = validateMongoConnectionSecurity(targetUri, deployEnv)
      if (!sec.ok) {
        const err = new Error(sec.message)
        err.name = 'ConfigurationError'
        err.failureCategory = sec.failureCategory
        err.permanent = true
        if (allowOffline && !isCloudHostedEnv(deployEnv)) {
          if (recordDiagnostics) {
            writeInternalDiag({
              connected: false,
              readyState: 0,
              dbName: null,
              txSupported: null,
              failureCategory: sec.failureCategory,
              permanentFailure: true,
              errorName: 'ConfigurationError',
              errorCode: null,
              codeName: null,
              sanitizedMessage: sec.message,
              timestamp: new Date().toISOString(),
            })
          }
          rateLimitedDbLog(`db_cfg_${sec.failureCategory}`, `[db] ${sec.message}`, 'warn')
          return null
        }
        throw err
      }
    } else if (!targetUri) {
      throw new Error('MONGODB_URI is required')
    }

    try {
      const connectOptions = buildMongooseConnectOptions(deployEnv)
      await mongoose.connect(targetUri, connectOptions)
      if (recordDiagnostics) {
        const tx = await checkTransactionSupport()
        writeInternalDiag({
          connected: true,
          readyState: mongoose.connection.readyState,
          dbName: mongoose.connection.name,
          txSupported: tx.txSupported,
          txError: tx.txError,
          failureCategory: null,
          permanentFailure: false,
          errorName: null,
          errorCode: null,
          codeName: null,
          sanitizedMessage: null,
          timestamp: new Date().toISOString(),
        })
      }
      return mongoose.connection
    } catch (err) {
      const diag = classifyFailure(err)
      const transient = isTransientDbFailure(diag.failureCategory)
      diag.permanentFailure = !transient
      dbMetrics.connectFailureCount += 1
      dbMetrics.lastFailureAt = diag.timestamp
      dbMetrics.lastFailureCategory = diag.failureCategory
      if ((allowOffline || (allowTransientOffline && transient))) {
        if (recordDiagnostics) writeInternalDiag(diag)
        rateLimitedDbLog(`db_fail_${diag.failureCategory}`, `[db] MongoDB not connected (${diag.failureCategory}): ${diag.sanitizedMessage}`, 'warn')
        return null
      }
      throw err
    }
  })()

  try {
    return await connectInFlight
  } finally {
    connectInFlight = null
  }
}

module.exports = {
  connectDatabase,
  resolveMongoUri,
  writeInternalDiag,
  getLastDbDiag,
  sanitizeMessage,
  configureDnsResolver,
  isTransientDbFailure,
  getDbMonitoringSnapshot,
  rateLimitedDbLog,
}
