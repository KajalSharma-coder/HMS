const fs = require('fs')
const os = require('os')
const path = require('path')
const dns = require('node:dns')
const dnsPromises = require('node:dns/promises')
const net = require('node:net')
const mongoose = require('mongoose')

const { isPlaceholderUri, resolveTestTarget } = require('./testTarget')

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

function attachConnectionListeners() {
  if (listenersAttached) return
  listenersAttached = true
  mongoose.connection.on('connected', () => {
    writeInternalDiag({
      connected: true,
      readyState: mongoose.connection.readyState,
      dbName: mongoose.connection.name,
      txSupported: lastDiag?.txSupported ?? null,
      txError: lastDiag?.txError ?? null,
      failureCategory: null,
      errorName: null,
      errorCode: null,
      codeName: null,
      sanitizedMessage: null,
      timestamp: new Date().toISOString(),
    })
  })
  mongoose.connection.on('disconnected', () => {
    if (lastDiag?.connected) {
      writeInternalDiag({
        ...lastDiag,
        connected: false,
        readyState: mongoose.connection.readyState,
        failureCategory: lastDiag?.failureCategory || 'connection_lost',
        timestamp: new Date().toISOString(),
      })
    }
  })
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

async function connectDatabase(uri, { allowOffline = false, recordDiagnostics = false } = {}) {
  if (isTestRuntime()) allowOffline = false
  if (mongoose.connection.readyState === 1) return mongoose.connection
  if (connectInFlight) return connectInFlight

  connectInFlight = (async () => {
    attachConnectionListeners()
    configureDnsResolver()
    const targetUri = resolveMongoUri(uri)
    if (!targetUri) {
      if (allowOffline) {
        if (recordDiagnostics) {
          writeInternalDiag({
            connected: false,
            readyState: 0,
            dbName: null,
            txSupported: null,
            failureCategory: 'missing_mongodb_uri',
            errorName: 'ConfigurationError',
            errorCode: null,
            codeName: null,
            sanitizedMessage: 'HMS_ATLAS_URI / MONGODB_URI is not configured in server environment',
            timestamp: new Date().toISOString(),
          })
        }
        console.warn('[AI Studio] MongoDB URI not set — running with database offline fallback')
        return null
      }
      throw new Error('MONGODB_URI is required')
    }
    if (isPlaceholderUri(targetUri)) {
      const err = new Error('MongoDB URI contains an unresolved Secret Manager placeholder and cannot be used to connect')
      err.name = 'ConfigurationError'
      if (allowOffline) {
        if (recordDiagnostics) {
          writeInternalDiag({
            connected: false,
            readyState: 0,
            dbName: null,
            txSupported: null,
            failureCategory: 'unresolved_secret_placeholder',
            errorName: 'ConfigurationError',
            errorCode: null,
            codeName: null,
            sanitizedMessage: err.message,
            timestamp: new Date().toISOString(),
          })
        }
        console.warn(`[AI Studio] ${err.message}`)
        return null
      }
      throw err
    }
    try {
      await mongoose.connect(targetUri, { serverSelectionTimeoutMS: 8000 })
      if (recordDiagnostics) {
        const tx = await checkTransactionSupport()
        writeInternalDiag({
          connected: true,
          readyState: mongoose.connection.readyState,
          dbName: mongoose.connection.name,
          txSupported: tx.txSupported,
          txError: tx.txError,
          failureCategory: null,
          errorName: null,
          errorCode: null,
          codeName: null,
          sanitizedMessage: null,
          timestamp: new Date().toISOString(),
        })
      }
      return mongoose.connection
    } catch (err) {
      if (allowOffline) {
        const diag = classifyFailure(err)
        if (recordDiagnostics) writeInternalDiag(diag)
        console.warn(`[AI Studio] MongoDB not connected (${diag.failureCategory}): ${diag.sanitizedMessage}`)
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

module.exports = { connectDatabase, resolveMongoUri, writeInternalDiag, getLastDbDiag, sanitizeMessage, configureDnsResolver }
