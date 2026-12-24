const { describe, it, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')

const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const SchedulerLock = require('../src/models/SchedulerLock')
const { acquireSchedulerLock, releaseSchedulerLock } = require('../src/services/maintenanceScheduler')

let server = null
let baseUrl = ''

describe('Phase 47 — Scheduler Lease Recovery, Integration Readiness & Security', () => {
  before(async () => {
    resolveTestTarget()
    await connectDatabase(undefined, { allowOffline: false, recordDiagnostics: false })
    await SchedulerLock.createIndexes()
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  beforeEach(async () => {
    await Promise.all([
      SchedulerLock.deleteMany({}),
      Hospital.deleteMany({ code: { $in: ['P47-HOSP-A', 'P47-HOSP-B'] } }),
      User.deleteMany({ email: { $in: ['admin-a@p47.test', 'admin-b@p47.test'] } }),
    ])
  })

  it('recovers expired SchedulerLock leases after interrupted jobs and enforces lockKey uniqueness', async () => {
    await SchedulerLock.create({
      lockKey: 'platform_maintenance',
      ownerInstance: 'crashed-pod:999',
      lockedUntil: new Date(Date.now() - 60_000),
      lastRunKey: 'run-old',
    })

    const acquired = await acquireSchedulerLock({
      lockKey: 'platform_maintenance',
      runKey: 'run-new',
      ownerInstance: 'healthy-pod:101',
    })
    assert.equal(acquired.acquired, true)
    assert.equal(acquired.lock.ownerInstance, 'healthy-pod:101')

    const secondAttempt = await acquireSchedulerLock({
      lockKey: 'platform_maintenance',
      runKey: 'run-new',
      ownerInstance: 'healthy-pod:102',
    })
    assert.equal(secondAttempt.acquired, false)
    assert.equal(secondAttempt.reason, 'lock_held')

    await releaseSchedulerLock({ lockKey: 'platform_maintenance', runKey: 'run-new', result: { ok: true } })
    const replay = await acquireSchedulerLock({
      lockKey: 'platform_maintenance',
      runKey: 'run-new',
      ownerInstance: 'healthy-pod:103',
    })
    assert.equal(replay.acquired, false)
    assert.equal(replay.reason, 'already_executed_for_run_key')
  })

  it('system-status reports accurate integration readiness states without exposing secrets and preserves tenant scope', async () => {
    const [hospA, hospB] = await Promise.all([
      Hospital.create({
        name: 'Phase 47 Hospital A',
        code: 'P47-HOSP-A',
        slug: 'p47-hosp-a',
        isActive: true,
        settings: {
          payment: { enabled: true, mode: 'test', liveApproved: false },
          notifications: {
            whatsappEnabled: false,
            whatsappBusiness: {
              wabaId: 'waba-123',
              phoneNumberId: 'pn-123',
              tokenConfigured: true,
              encryptedAccessToken: 'ENCRYPTED_SECRET_MUST_NOT_LEAK',
              metaVerified: false,
              liveApproved: false,
            },
          },
        },
      }),
      Hospital.create({
        name: 'Phase 47 Hospital B',
        code: 'P47-HOSP-B',
        slug: 'p47-hosp-b',
        isActive: true,
      }),
    ])

    const passwordHash = await User.hashPassword('StrongPassword123!')
    await User.create({
      name: 'Admin A',
      email: 'admin-a@p47.test',
      password: passwordHash,
      role: 'hospital_admin',
      hospital: hospA._id,
      isActive: true,
    })

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin-a@p47.test', password: 'StrongPassword123!' }),
    })
    assert.equal(loginRes.status, 200)
    const cookieHeader = (loginRes.headers.get('set-cookie') || '').split(';')[0]
    assert.ok(cookieHeader)

    // Even if Hospital Admin passes ?hospitalId=<hospB>, endpoint must scope to hospA
    const statusRes = await fetch(`${baseUrl}/api/v1/hospitals/system-status?hospitalId=${hospB._id}`, {
      headers: { Cookie: cookieHeader },
    })
    assert.equal(statusRes.status, 200)
    const body = await statusRes.json()
    assert.equal(String(body.data.hospital._id), String(hospA._id))

    const rawJson = JSON.stringify(body)
    assert.equal(rawJson.includes('ENCRYPTED_SECRET_MUST_NOT_LEAK'), false)

    const byId = Object.fromEntries(body.data.integrations.map((i) => [i.id, i]))
    assert.equal(byId.database.status, 'connected')
    assert.equal(byId.whatsapp.status, 'verification_pending')
    assert.ok(['test_mode', 'not_configured'].includes(byId.razorpay.status))
  })

  it('rejects forged Resend webhook signatures cleanly', async () => {
    const prevSecret = process.env.RESEND_WEBHOOK_SECRET
    try {
      process.env.RESEND_WEBHOOK_SECRET = `whsec_${crypto.randomBytes(24).toString('base64')}`
      const res = await fetch(`${baseUrl}/api/v1/notifications/webhooks/resend`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'svix-id': 'msg_test_1',
          'svix-timestamp': String(Math.floor(Date.now() / 1000)),
          'svix-signature': 'v1,invalidSignatureBase64==',
        },
        body: JSON.stringify({ type: 'email.delivered', data: { email_id: 're_test_1' } }),
      })
      assert.ok([400, 401, 403].includes(res.status))
    } finally {
      if (prevSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET
      else process.env.RESEND_WEBHOOK_SECRET = prevSecret
    }
  })
})
