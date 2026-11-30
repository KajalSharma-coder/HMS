const { test } = require('node:test')
const assert = require('node:assert/strict')
const app = require('../src/app')
const { requirePermission, requireAnyPermission } = require('../src/middleware/auth')

async function withServer(run) {
  const server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  try { await run(`http://127.0.0.1:${server.address().port}`) } finally { await new Promise((resolve) => server.close(resolve)) }
}

test('health endpoint responds without exposing configuration', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/v1/health`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { success: true, service: 'careflow-hms-api', status: 'ok' })
    assert.ok(response.headers.get('x-content-type-options'))
  })
})

test('unknown routes return a JSON 404', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/v1/not-a-route`)
    assert.equal(response.status, 404)
    assert.equal((await response.json()).success, false)
  })
})

test('protected API rejects requests without a session cookie', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/v1/dashboard/stats`)
    assert.equal(response.status, 401)
    assert.equal((await response.json()).message, 'Please sign in to continue')
  })
})

test('appearance governance and branding endpoints reject unauthenticated reads and changes', async () => {
  await withServer(async (base) => {
    const reads = await Promise.all([
      fetch(`${base}/api/v1/hospitals/platform/appearance`),
      fetch(`${base}/api/v1/hospitals/64b000000000000000000001/appearance`),
      fetch(`${base}/api/v1/hospitals/64b000000000000000000001/branding`),
    ])
    const writes = await Promise.all([
      fetch(`${base}/api/v1/hospitals/platform/appearance`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
      fetch(`${base}/api/v1/hospitals/64b000000000000000000001/appearance`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
      fetch(`${base}/api/v1/hospitals/64b000000000000000000001/branding/logo`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: Buffer.from('not-an-image') }),
    ])
    for (const response of [...reads, ...writes]) assert.equal(response.status, 401)
  })
})

test('permission middleware denies roles without the requested capability', () => {
  const middleware = requirePermission('hospitals:create')
  let statusCode = 200, payload
  const response = { status(code) { statusCode = code; return this }, json(body) { payload = body; return this } }
  middleware({ user: { role: 'doctor', customPermissions: [] } }, response, () => assert.fail('Unexpected permission grant'))
  assert.equal(statusCode, 403)
  assert.equal(payload.success, false)
})

test('permission middleware honors an explicit role capability', () => {
  let passed = false
  requirePermission('users:create')({ user: { role: 'hospital_admin', customPermissions: [] } }, {}, () => { passed = true })
  assert.equal(passed, true)
})

test('approval permissions satisfy existing approval actions without granting management rights', () => {
  let approved = false
  requireAnyPermission('accounts:approve', 'accounts:manage')({ user: { role: 'accountant', effectivePermissions: ['accounts:approve'] } }, {}, () => { approved = true })
  assert.equal(approved, true)
  let statusCode = 200
  const response = { status(code) { statusCode = code; return this }, json() { return this } }
  requireAnyPermission('accounts:approve', 'accounts:manage')({ user: { role: 'accountant', effectivePermissions: ['accounts:view'] } }, response, () => assert.fail('Unexpected permission grant'))
  assert.equal(statusCode, 403)
})
