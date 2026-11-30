const APPROVED_TEST_DATABASES = Object.freeze([
  'careflow_hms_test',
  'careflow_hms_integration_test',
  'careflow_hms_phase7_test',
  'careflow_hms_phase18_test',
  'careflow_hms_phase19_test',
])

const LOCAL_REPLICA_EXPECTED = Object.freeze({
  host: '127.0.0.1:27018',
  database: 'careflow_hms_phase7_test',
  replicaSet: 'hmsP7',
})

const BLOCKED_DB_NAMES = new Set([
  'careflow_hms_dev',
  'careflow_hms',
  'careflow_hms_prod',
  'careflow_hms_production',
  'careflow_hms_staging',
  'admin',
  'local',
  'config',
])

const BLOCKED_USERNAMES = new Set([
  'kajaldixit2105_hms_user',
  'admin',
  'root',
  'atlasadmin',
  'superuser',
])

const FORBIDDEN_ROLES = new Set([
  'atlasAdmin',
  'root',
  'superuser',
  'readWriteAnyDatabase',
  'readAnyDatabase',
  'dbAdminAnyDatabase',
  'userAdminAnyDatabase',
  'clusterAdmin',
  'clusterManager',
  'clusterMonitor',
  'hostManager',
  'backup',
  'restore',
  '__system',
])

const ALLOWED_SCOPED_TEST_ROLES = new Set(['readWrite', 'dbAdmin', 'dbOwner'])

function isPlaceholderUri(uri) {
  const lower = String(uri || '').trim().toLowerCase()
  return (
    !lower ||
    lower.includes('replace_with_secret_manager_value') ||
    lower.includes('replace_database') ||
    lower.includes('replace-with-') ||
    lower.includes('<username>') ||
    lower.includes('<password>') ||
    lower.includes('<cluster>')
  )
}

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

function collectBlockedIdentities(env = process.env) {
  const blockedDbs = new Set(BLOCKED_DB_NAMES)
  const blockedUsers = new Set(BLOCKED_USERNAMES)

  for (const extra of String(env.HMS_BLOCKED_DB_NAMES || '').split(',')) {
    const clean = extra.trim().toLowerCase()
    if (clean) blockedDbs.add(clean)
  }
  for (const extra of String(env.HMS_BLOCKED_USERNAMES || '').split(',')) {
    const clean = extra.trim().toLowerCase()
    if (clean) blockedUsers.add(clean)
  }

  for (const candidate of [env.HMS_ATLAS_URI, env.MONGODB_URI]) {
    const parsed = safeParseMongoUri(candidate)
    if (!parsed) continue
    const isLegacyLocalTest =
      parsed.parsed.protocol === 'mongodb:' &&
      parsed.parsed.host === LOCAL_REPLICA_EXPECTED.host &&
      parsed.dbName === LOCAL_REPLICA_EXPECTED.database &&
      parsed.parsed.searchParams.get('replicaSet') === LOCAL_REPLICA_EXPECTED.replicaSet &&
      !parsed.username
    if (isLegacyLocalTest) continue
    if (parsed.dbName) blockedDbs.add(parsed.dbName.toLowerCase())
    if (parsed.username) blockedUsers.add(parsed.username.toLowerCase())
  }

  return { blockedDbs, blockedUsers }
}

function isLocalReplicaUri(parsedInfo) {
  if (!parsedInfo) return false
  const { parsed, dbName, username, hasPassword } = parsedInfo
  return (
    parsed.protocol === 'mongodb:' &&
    parsed.host === LOCAL_REPLICA_EXPECTED.host &&
    dbName === LOCAL_REPLICA_EXPECTED.database &&
    parsed.searchParams.get('replicaSet') === LOCAL_REPLICA_EXPECTED.replicaSet &&
    ![...parsed.searchParams.keys()].some((k) => k !== 'replicaSet') &&
    !username &&
    !hasPassword
  )
}

function validateRemoteTestUri(rawUri, env = process.env) {
  if (isPlaceholderUri(rawUri)) {
    throw new Error('HMS_TEST_MONGODB_URI is missing or contains an unresolved placeholder; refusing to run tests')
  }
  const info = safeParseMongoUri(rawUri)
  if (!info) {
    throw new Error('HMS_TEST_MONGODB_URI is invalid; refusing to run tests')
  }

  const { parsed, dbName, username, hasPassword, trimmed } = info
  if (isLocalReplicaUri(info)) {
    throw new Error('HMS_TEST_MONGODB_URI should not point to the unauthenticated local replica set; use MONGODB_URI for local hmsP7')
  }

  const tlsParam = (parsed.searchParams.get('tls') || parsed.searchParams.get('ssl') || '').toLowerCase()
  if (
    tlsParam === 'false' ||
    parsed.searchParams.get('tlsInsecure') === 'true' ||
    parsed.searchParams.get('tlsAllowInvalidCertificates') === 'true'
  ) {
    throw new Error('Refusing to run tests: TLS cannot be disabled or weakened on HMS_TEST_MONGODB_URI')
  }

  if (!dbName) {
    throw new Error('Refusing to run tests: HMS_TEST_MONGODB_URI must specify an approved isolated test database name')
  }
  const lowerDb = dbName.toLowerCase()
  const { blockedDbs, blockedUsers } = collectBlockedIdentities(env)

  if (blockedDbs.has(lowerDb) || /(^|_)(dev|prod|production|staging|live)($|_)/i.test(lowerDb)) {
    throw new Error(`Refusing to run tests: database "${dbName}" is blocked or targets non-test data`)
  }
  if (!APPROVED_TEST_DATABASES.includes(dbName)) {
    throw new Error(
      `Refusing to run tests: database "${dbName}" is not in approved isolated test databases (${APPROVED_TEST_DATABASES.join(', ')})`
    )
  }

  if (!username || !hasPassword) {
    throw new Error('Refusing to run tests: HMS_TEST_MONGODB_URI requires dedicated restricted test database credentials')
  }
  const lowerUser = username.toLowerCase()
  if (blockedUsers.has(lowerUser)) {
    throw new Error('Refusing to run tests: HMS_TEST_MONGODB_URI must use a dedicated test database user, not a development/admin user')
  }
  if (!lowerUser.includes('test')) {
    throw new Error('Refusing to run tests: dedicated test database username must clearly identify a test role (include "test")')
  }

  if (env.HMS_ATLAS_URI && trimmed === String(env.HMS_ATLAS_URI).trim()) {
    throw new Error('Refusing to run tests: HMS_TEST_MONGODB_URI cannot match HMS_ATLAS_URI')
  }
  if (env.MONGODB_URI && trimmed === String(env.MONGODB_URI).trim()) {
    throw new Error('Refusing to run tests: HMS_TEST_MONGODB_URI cannot match MONGODB_URI')
  }

  return {
    mode: 'atlas_test',
    uri: trimmed,
    dbName,
    username,
    host: parsed.host,
    isLocalReplicaSet: false,
  }
}

function resolveTestTarget(env = process.env) {
  const rawTestUri = String(env.HMS_TEST_MONGODB_URI || '').trim()
  const rawMongoUri = String(env.MONGODB_URI || '').trim()

  if (rawTestUri) {
    const mongoInfo = safeParseMongoUri(rawMongoUri)
    if (isLocalReplicaUri(mongoInfo)) {
      throw new Error('Ambiguous test database configuration: unset local MONGODB_URI or HMS_TEST_MONGODB_URI before running tests')
    }
    return validateRemoteTestUri(rawTestUri, env)
  }

  if (!rawMongoUri || isPlaceholderUri(rawMongoUri)) {
    throw new Error(
      'Isolated test database is not configured: set HMS_TEST_MONGODB_URI (with a dedicated restricted test user and approved test database) or local hmsP7 MONGODB_URI'
    )
  }

  const localInfo = safeParseMongoUri(rawMongoUri)
  if (!isLocalReplicaUri(localInfo)) {
    throw new Error(
      'Refusing to run tests: MONGODB_URI may only target the isolated local hmsP7 replica set; configure HMS_TEST_MONGODB_URI for Atlas isolated testing'
    )
  }

  return {
    mode: 'local_replica',
    uri: localInfo.trimmed,
    dbName: LOCAL_REPLICA_EXPECTED.database,
    username: null,
    host: LOCAL_REPLICA_EXPECTED.host,
    isLocalReplicaSet: true,
  }
}

async function verifyConnectedTestDatabase(connection, target) {
  if (!connection || connection.readyState !== 1 || !connection.db) {
    throw new Error('Test database connection is not established')
  }
  const connectedDb = connection.name
  if (connectedDb !== target.dbName || BLOCKED_DB_NAMES.has(String(connectedDb || '').toLowerCase())) {
    throw new Error(`Refusing to run tests: connected database "${connectedDb}" does not match expected isolated target "${target.dbName}"`)
  }

  const adminDb = connection.db.admin()
  const hello = await adminDb.command({ hello: 1 })
  if (!hello?.setName || (!hello.isWritablePrimary && !hello.ismaster)) {
    throw new Error('Refusing to run tests: connected MongoDB target is not a writable replica-set primary supporting transactions')
  }

  if (target.isLocalReplicaSet) {
    if (hello.setName !== LOCAL_REPLICA_EXPECTED.replicaSet || !hello.hosts?.includes(LOCAL_REPLICA_EXPECTED.host)) {
      throw new Error('Refusing to run tests: connected MongoDB is not the expected isolated local hmsP7 replica set')
    }
    return { dbName: connectedDb, setName: hello.setName, mode: target.mode }
  }

  const status = await adminDb.command({ connectionStatus: 1 })
  const authUsers = status?.authInfo?.authenticatedUsers || []
  const authRoles = status?.authInfo?.authenticatedUserRoles || []

  if (!authUsers.length || !authUsers.some((entry) => entry.user === target.username)) {
    throw new Error('Refusing to run tests: authenticated MongoDB user does not match dedicated HMS_TEST_MONGODB_URI user')
  }
  if (authUsers.some((entry) => BLOCKED_USERNAMES.has(String(entry.user || '').toLowerCase()))) {
    throw new Error('Refusing to run tests: authenticated MongoDB user is a blocked development/admin account')
  }
  if (!authRoles.length) {
    throw new Error('Refusing to run tests: test database user has no verifiable scoped roles')
  }

  for (const role of authRoles) {
    if (FORBIDDEN_ROLES.has(role.role)) {
      throw new Error(`Refusing to run tests: test database user holds overly broad role "${role.role}"`)
    }
    if (role.db !== target.dbName || !ALLOWED_SCOPED_TEST_ROLES.has(role.role)) {
      throw new Error(
        `Refusing to run tests: test user role "${role.role}@${role.db}" is not strictly scoped to approved test database "${target.dbName}"`
      )
    }
  }

  const session = await connection.startSession()
  try {
    await session.withTransaction(async () => {
      await connection.db.collection('__tx_probe').findOne({}, { session })
    })
  } finally {
    await session.endSession()
  }

  return { dbName: connectedDb, setName: hello.setName, mode: target.mode }
}

module.exports = {
  APPROVED_TEST_DATABASES,
  LOCAL_REPLICA_EXPECTED,
  BLOCKED_DB_NAMES,
  BLOCKED_USERNAMES,
  isPlaceholderUri,
  resolveTestTarget,
  verifyConnectedTestDatabase,
}
