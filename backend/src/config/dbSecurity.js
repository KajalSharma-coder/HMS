const { isPlaceholderUri } = require('./testTarget')

function safeParseMongoUri(rawUri) {
  if (!rawUri || typeof rawUri !== 'string') return null
  const trimmed = rawUri.trim()
  if (!trimmed || isPlaceholderUri(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) return null
    const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] || '')
    const username = parsed.username ? decodeURIComponent(parsed.username) : ''
    return { parsed, dbName, username, hasPassword: Boolean(parsed.password), trimmed }
  } catch {
    return null
  }
}

const DEPLOY_ENV_DB_MAP = Object.freeze({
  development: 'careflow_hms_dev',
  demo: 'careflow_hms_demo',
  staging: 'careflow_hms_staging',
  production: 'careflow_hms_prod',
})

const PROTECTED_CLOUD_DBS = new Set(['careflow_hms_prod', 'careflow_hms_staging'])
const UNSAFE_TLS_PARAMS = ['tlsallowinvalidcertificates', 'tlsallowinvalidhostnames', 'tlsinsecure']

function resolveDeploymentEnv(env = process.env) {
  const explicit = String(env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  if (['development', 'demo', 'test', 'staging', 'production'].includes(explicit)) {
    return explicit
  }
  const nodeEnv = String(env.NODE_ENV || 'development').trim().toLowerCase()
  if (nodeEnv === 'test' || Boolean(env.NODE_TEST_CONTEXT)) return 'test'
  if (nodeEnv === 'production') return 'production'
  return 'development'
}

function isCloudHostedEnv(deployEnv) {
  return deployEnv === 'production' || deployEnv === 'staging'
}

function assertCloudRuntimeEnv(env = process.env) {
  const isCloudPlatform = env.RENDER === 'true' || env.HMS_CLOUD_RUNTIME === 'true'
  if (!isCloudPlatform) return { ok: true }
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase()
  const deployEnv = resolveDeploymentEnv(env)
  if (nodeEnv !== 'production') {
    return { ok: false, message: `Cloud runtime requires NODE_ENV=production (received "${env.NODE_ENV || 'unset'}")` }
  }
  if (!isCloudHostedEnv(deployEnv)) {
    return { ok: false, message: `Cloud runtime requires HMS_DEPLOY_ENV=staging or HMS_DEPLOY_ENV=production (received "${deployEnv}")` }
  }
  return { ok: true, deployEnv }
}

function isLocalHostname(hostname = '') {
  const clean = String(hostname || '').toLowerCase()
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1'
}

function validateMongoConnectionSecurity(rawUri, deployEnv = resolveDeploymentEnv()) {
  if (!rawUri || typeof rawUri !== 'string' || !rawUri.trim()) {
    return { ok: false, failureCategory: 'missing_mongodb_uri', message: 'MongoDB URI is not configured' }
  }
  if (isPlaceholderUri(rawUri)) {
    return { ok: false, failureCategory: 'unresolved_secret_placeholder', message: 'MongoDB URI contains an unresolved placeholder' }
  }
  const parsedInfo = safeParseMongoUri(rawUri)
  if (!parsedInfo) {
    return { ok: false, failureCategory: 'invalid_uri_or_encoding', message: 'MongoDB URI is malformed or uses an unsupported scheme' }
  }

  const { parsed, dbName, username, hasPassword } = parsedInfo
  const lowerDb = dbName.toLowerCase()

  // Reject unsafe TLS flags in every non-test environment (and in cloud environments)
  for (const [key, val] of parsed.searchParams.entries()) {
    const k = key.toLowerCase()
    const v = String(val || '').trim().toLowerCase()
    if (UNSAFE_TLS_PARAMS.includes(k) && v !== 'false' && v !== '0') {
      return {
        ok: false,
        failureCategory: 'unsafe_connection_config',
        message: `Unsafe TLS parameter "${key}" is prohibited`,
      }
    }
    if ((k === 'tls' || k === 'ssl') && (v === 'false' || v === '0') && !isLocalHostname(parsed.hostname)) {
      return {
        ok: false,
        failureCategory: 'unsafe_connection_config',
        message: `Disabling TLS/SSL ("${key}=${val}") is prohibited for remote MongoDB connections`,
      }
    }
  }

  // Require credentials for any remote connection
  if (!isLocalHostname(parsed.hostname) && (!username || !hasPassword)) {
    return {
      ok: false,
      failureCategory: 'incorrect_username_or_password',
      message: 'Remote MongoDB connections require both username and password',
    }
  }

  if (isCloudHostedEnv(deployEnv)) {
    if (parsed.protocol !== 'mongodb+srv:') {
      return {
        ok: false,
        failureCategory: 'unsafe_connection_config',
        message: `${deployEnv} requires a secure mongodb+srv:// Atlas connection string`,
      }
    }
    const expectedDb = DEPLOY_ENV_DB_MAP[deployEnv]
    if (!lowerDb || lowerDb !== expectedDb) {
      return {
        ok: false,
        failureCategory: 'environment_mismatch',
        message: `${deployEnv} must connect only to "${expectedDb}" (received "${dbName || 'none'}")`,
      }
    }
  } else if (deployEnv === 'development' || deployEnv === 'demo') {
    if (PROTECTED_CLOUD_DBS.has(lowerDb)) {
      return {
        ok: false,
        failureCategory: 'environment_mismatch',
        message: `Local ${deployEnv} runtime is prohibited from connecting to protected cloud database "${dbName}"`,
      }
    }
  }

  return { ok: true, dbName, deployEnv }
}

function buildMongooseConnectOptions(deployEnv = resolveDeploymentEnv(), env = process.env) {
  const num = (key, fallback, min = 0, max = 120_000) => {
    const val = Number(env[key])
    if (!Number.isFinite(val) || val < min) return fallback
    return Math.min(max, Math.floor(val))
  }
  const isCloud = isCloudHostedEnv(deployEnv)
  return {
    maxPoolSize: num('HMS_DB_MAX_POOL_SIZE', deployEnv === 'production' ? 20 : 10, 2, 100),
    minPoolSize: num('HMS_DB_MIN_POOL_SIZE', deployEnv === 'production' ? 2 : 0, 0, 20),
    maxConnecting: num('HMS_DB_MAX_CONNECTING', 4, 1, 10),
    maxIdleTimeMS: num('HMS_DB_MAX_IDLE_TIME_MS', 60_000, 5_000, 600_000),
    serverSelectionTimeoutMS: num('HMS_DB_SERVER_SELECTION_TIMEOUT_MS', 8_000, 1_000, 30_000),
    connectTimeoutMS: num('HMS_DB_CONNECT_TIMEOUT_MS', 10_000, 1_000, 30_000),
    socketTimeoutMS: num('HMS_DB_SOCKET_TIMEOUT_MS', 45_000, 5_000, 120_000),
    waitQueueTimeoutMS: num('HMS_DB_WAIT_QUEUE_TIMEOUT_MS', 10_000, 1_000, 60_000),
    retryWrites: true,
    w: 'majority',
    readConcern: { level: 'majority' },
    autoIndex: !isCloud,
  }
}

module.exports = {
  DEPLOY_ENV_DB_MAP,
  PROTECTED_CLOUD_DBS,
  resolveDeploymentEnv,
  isCloudHostedEnv,
  assertCloudRuntimeEnv,
  validateMongoConnectionSecurity,
  buildMongooseConnectOptions,
}
