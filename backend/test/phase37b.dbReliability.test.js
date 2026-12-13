const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const mongoose = require('mongoose')

const {
  resolveDeploymentEnv,
  assertCloudRuntimeEnv,
  validateMongoConnectionSecurity,
  buildMongooseConnectOptions,
} = require('../src/config/dbSecurity')
const { isTransientDbFailure, getDbMonitoringSnapshot } = require('../src/config/db')
const { seed } = require('../src/scripts/seed')
const app = require('../src/app')

test('Phase 37B: deployment environment resolution distinguishes staging under NODE_ENV=production', () => {
  assert.equal(resolveDeploymentEnv({ NODE_ENV: 'production', HMS_DEPLOY_ENV: 'staging' }), 'staging')
  assert.equal(resolveDeploymentEnv({ NODE_ENV: 'production', HMS_DEPLOY_ENV: 'production' }), 'production')
  assert.equal(resolveDeploymentEnv({ NODE_ENV: 'production' }), 'production')
  assert.equal(resolveDeploymentEnv({ NODE_ENV: 'development' }), 'development')
  assert.equal(resolveDeploymentEnv({ NODE_ENV: 'development', HMS_DEPLOY_ENV: 'demo' }), 'demo')
  assert.equal(resolveDeploymentEnv({ NODE_ENV: 'test' }), 'test')
})

test('Phase 37B: strict environment isolation rejects cross-environment databases', () => {
  const prodDev = validateMongoConnectionSecurity('mongodb+srv://u:p@cluster.mongodb.net/careflow_hms_dev', 'production')
  assert.equal(prodDev.ok, false)
  assert.equal(prodDev.failureCategory, 'environment_mismatch')

  const prodStaging = validateMongoConnectionSecurity('mongodb+srv://u:p@cluster.mongodb.net/careflow_hms_staging', 'production')
  assert.equal(prodStaging.ok, false)
  assert.equal(prodStaging.failureCategory, 'environment_mismatch')

  const stagingProd = validateMongoConnectionSecurity('mongodb+srv://u:p@cluster.mongodb.net/careflow_hms_prod', 'staging')
  assert.equal(stagingProd.ok, false)
  assert.equal(stagingProd.failureCategory, 'environment_mismatch')

  const devProd = validateMongoConnectionSecurity('mongodb+srv://u:p@cluster.mongodb.net/careflow_hms_prod', 'development')
  assert.equal(devProd.ok, false)
  assert.equal(devProd.failureCategory, 'environment_mismatch')

  const validProd = validateMongoConnectionSecurity('mongodb+srv://prod_app:secret@prod.mongodb.net/careflow_hms_prod?retryWrites=true&w=majority', 'production')
  assert.equal(validProd.ok, true)

  const validStaging = validateMongoConnectionSecurity('mongodb+srv://stg_app:secret@stg.mongodb.net/careflow_hms_staging', 'staging')
  assert.equal(validStaging.ok, true)
})

test('Phase 37B: connection security rejects unsafe TLS, placeholders, missing credentials, and non-SRV cloud URIs', () => {
  const invalidCert = validateMongoConnectionSecurity('mongodb+srv://u:p@c.mongodb.net/careflow_hms_prod?tlsAllowInvalidCertificates=true', 'production')
  assert.equal(invalidCert.ok, false)
  assert.equal(invalidCert.failureCategory, 'unsafe_connection_config')

  const invalidHost = validateMongoConnectionSecurity('mongodb+srv://u:p@c.mongodb.net/careflow_hms_prod?tlsAllowInvalidHostnames=true', 'production')
  assert.equal(invalidHost.ok, false)
  assert.equal(invalidHost.failureCategory, 'unsafe_connection_config')

  const tlsInsecure = validateMongoConnectionSecurity('mongodb+srv://u:p@c.mongodb.net/careflow_hms_prod?tlsInsecure=true', 'production')
  assert.equal(tlsInsecure.ok, false)
  assert.equal(tlsInsecure.failureCategory, 'unsafe_connection_config')

  const nonSrvProd = validateMongoConnectionSecurity('mongodb://u:p@10.0.0.5:27017/careflow_hms_prod', 'production')
  assert.equal(nonSrvProd.ok, false)
  assert.equal(nonSrvProd.failureCategory, 'unsafe_connection_config')

  const missingCreds = validateMongoConnectionSecurity('mongodb+srv://c.mongodb.net/careflow_hms_prod', 'production')
  assert.equal(missingCreds.ok, false)
  assert.equal(missingCreds.failureCategory, 'incorrect_username_or_password')

  const placeholder = validateMongoConnectionSecurity('mongodb+srv://<username>:<password>@<cluster>.mongodb.net/careflow_hms_prod', 'production')
  assert.equal(placeholder.ok, false)
  assert.equal(placeholder.failureCategory, 'unresolved_secret_placeholder')
})

test('Phase 37B: Mongoose pooling & write/read concern options are bounded and production-safe', () => {
  const prodOpts = buildMongooseConnectOptions('production', {})
  assert.equal(prodOpts.maxPoolSize, 20)
  assert.equal(prodOpts.minPoolSize, 2)
  assert.equal(prodOpts.maxConnecting, 4)
  assert.equal(prodOpts.autoIndex, false)
  assert.equal(prodOpts.w, 'majority')
  assert.deepEqual(prodOpts.readConcern, { level: 'majority' })

  const devOpts = buildMongooseConnectOptions('development', {})
  assert.equal(devOpts.maxPoolSize, 10)
  assert.equal(devOpts.autoIndex, true)
})

test('Phase 37B: transient vs permanent failure classification prevents endless auth/config retry loops', () => {
  assert.equal(isTransientDbFailure('connection_timeout'), true)
  assert.equal(isTransientDbFailure('dns_srv_resolution'), true)
  assert.equal(isTransientDbFailure('atlas_ip_allowlist_or_timeout'), true)
  assert.equal(isTransientDbFailure('incorrect_username_or_password'), false)
  assert.equal(isTransientDbFailure('environment_mismatch'), false)
  assert.equal(isTransientDbFailure('unsafe_connection_config'), false)
})

test('Phase 37B: seed script refuses to execute in staging or production', async () => {
  const prevDeploy = process.env.HMS_DEPLOY_ENV
  process.env.HMS_DEPLOY_ENV = 'staging'
  try {
    await assert.rejects(() => seed({ manageConnection: false }), /Refusing to run development seed script/i)
  } finally {
    if (prevDeploy === undefined) delete process.env.HMS_DEPLOY_ENV
    else process.env.HMS_DEPLOY_ENV = prevDeploy
  }
})

test('Phase 37B: atlas-connect refuses to run in staging or production HMS_DEPLOY_ENV', async () => {
  const { runAtlasConnect } = await import('../../scripts/atlas-connect.mjs')
  const prevDeploy = process.env.HMS_DEPLOY_ENV
  process.env.HMS_DEPLOY_ENV = 'production'
  try {
    const res = await runAtlasConnect()
    assert.equal(res.ok, false)
    assert.equal(res.reason, 'production_blocked')
  } finally {
    if (prevDeploy === undefined) delete process.env.HMS_DEPLOY_ENV
    else process.env.HMS_DEPLOY_ENV = prevDeploy
  }
})

test('Phase 37B: health liveness, readiness, and sanitized diagnostics snapshot', async () => {
  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/v1/health`)
    assert.equal(healthRes.status, 200)
    const healthBody = await healthRes.json()
    assert.equal(healthBody.status, 'ok')

    const readyRes = await fetch(`http://127.0.0.1:${port}/api/v1/health/ready`)
    const readyBody = await readyRes.json()
    if (mongoose.connection.readyState === 1) {
      assert.equal(readyRes.status, 200)
      assert.equal(readyBody.status, 'ready')
    } else {
      assert.equal(readyRes.status, 503)
      assert.equal(readyBody.status, 'unavailable')
    }

    const diagUnauth = await fetch(`http://127.0.0.1:${port}/api/v1/health/db-diagnostics`)
    assert.ok([401, 503].includes(diagUnauth.status))

    const snap = getDbMonitoringSnapshot()
    assert.equal(typeof snap.connected, 'boolean')
    assert.equal(JSON.stringify(snap).includes('mongodb+srv'), false)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Phase 37D: cloud runtime refuses development/demo startup and requires staging or production', () => {
  assert.equal(assertCloudRuntimeEnv({ RENDER: 'true', NODE_ENV: 'development' }).ok, false)
  assert.equal(assertCloudRuntimeEnv({ RENDER: 'true', NODE_ENV: 'production', HMS_DEPLOY_ENV: 'development' }).ok, false)
  assert.equal(assertCloudRuntimeEnv({ RENDER: 'true', NODE_ENV: 'production', HMS_DEPLOY_ENV: 'staging' }).ok, true)
  assert.equal(assertCloudRuntimeEnv({ RENDER: 'true', NODE_ENV: 'production', HMS_DEPLOY_ENV: 'production' }).ok, true)
  assert.equal(assertCloudRuntimeEnv({ NODE_ENV: 'development' }).ok, true)
})

