const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const { AiPlatformConfig, AiHospitalConfig, AiUsageMetric } = require('../src/models/AiAssistant')

const signToken = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { issuer: 'careflow-hms', expiresIn: '1h' })

let server
let baseUrl
let oldFetch
let oldKey
let oldModel

async function api(path, { method = 'GET', token = '', body = null } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Origin: 'http://localhost:5173',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Cookie: `${process.env.COOKIE_NAME || 'hms_token'}=${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

test('Phase 60C: Dynamic Gemini model discovery, precedence, override & Test Connection', { timeout: 60000 }, async (t) => {
  oldFetch = global.fetch
  oldKey = process.env.GEMINI_API_KEY
  oldModel = process.env.GEMINI_MODEL

  process.env.GEMINI_API_KEY = 'AIzaSyTestPhase60CKey1234567890'
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite'

  await connectDatabase()
  await Promise.all([
    AiPlatformConfig.deleteMany({}),
    AiHospitalConfig.deleteMany({}),
    AiUsageMetric.deleteMany({}),
    Hospital.deleteMany({ code: 'P60C-HOSP' }),
    User.deleteMany({ email: { $in: ['super.p60c@test.local', 'admin.p60c@test.local'] } }),
  ])

  const hosp = await Hospital.create({
    code: 'P60C-HOSP',
    name: 'Phase 60C Hospital',
    slug: 'p60c-hosp',
    publicSlug: 'p60c-hosp',
    isActive: true,
  })

  const pwdHash = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'
  const [superUser, hospAdmin] = await Promise.all([
    User.create({ name: 'Super P60C', email: 'super.p60c@test.local', password: pwdHash, role: 'super_admin', isActive: true }),
    User.create({ name: 'Admin P60C', email: 'admin.p60c@test.local', password: pwdHash, role: 'hospital_admin', hospital: hosp._id, isActive: true }),
  ])

  const superToken = signToken({ sub: String(superUser._id), role: 'super_admin' })
  const adminToken = signToken({ sub: String(hospAdmin._id), role: 'hospital_admin', hospital: String(hosp._id) })

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`
      resolve()
    })
  })

  let calledModels = []
  let mockStatus = 200

  global.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u.startsWith('https://generativelanguage.googleapis.com/v1beta/models?')) {
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-3.5-flash-lite',
              displayName: 'Gemini 3.5 Flash Lite',
              supportedGenerationMethods: ['generateContent'],
              inputTokenLimit: 1000000,
              outputTokenLimit: 8192,
            },
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/text-embedding-004',
              displayName: 'Text Embedding 004',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (u.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')) {
      const m = u.match(/\/models\/([^:]+):generateContent/)
      const modelId = decodeURIComponent(m?.[1] || '')
      calledModels.push(modelId)

      if (mockStatus !== 200) {
        return new Response(JSON.stringify({ error: { message: `Mock error ${mockStatus}` } }), {
          status: mockStatus,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: `OK from ${modelId}` }] } }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 6 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    return oldFetch(url, init)
  }

  t.after(async () => {
    global.fetch = oldFetch
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = oldKey
    if (oldModel === undefined) delete process.env.GEMINI_MODEL
    else process.env.GEMINI_MODEL = oldModel
    if (server) await new Promise((r) => server.close(r))
    await Promise.all([
      AiPlatformConfig.deleteMany({}),
      AiHospitalConfig.deleteMany({}),
      AiUsageMetric.deleteMany({}),
      Hospital.deleteMany({ _id: hosp._id }),
      User.deleteMany({ _id: { $in: [superUser._id, hospAdmin._id] } }),
    ])
    await mongoose.disconnect()
  })

  await t.test('1. RBAC blocks Hospital Admin from Super Admin model discovery & test connection', async () => {
    const r1 = await api('/api/v1/ai-assistant/super-admin/models', { token: adminToken })
    assert.equal(r1.status, 403)
    const r2 = await api('/api/v1/ai-assistant/super-admin/test-connection', { method: 'POST', token: adminToken, body: {} })
    assert.equal(r2.status, 403)
  })

  await t.test('2. Dynamic model discovery filters generateContent models and never exposes API key', async () => {
    const res = await api('/api/v1/ai-assistant/super-admin/models', { token: superToken })
    assert.equal(res.status, 200)
    assert.equal(res.data.data.ok, true)
    const ids = res.data.data.models.map((m) => m.id)
    assert.deepEqual(ids, ['gemini-3.5-flash-lite', 'gemini-2.5-flash'])
    assert.equal(JSON.stringify(res.data).includes('AIzaSyTestPhase60CKey'), false)
  })

  await t.test('3. Environment GEMINI_MODEL takes precedence when modelOverrideEnabled is false (even with legacy saved model)', async () => {
    await AiPlatformConfig.create({
      key: 'global',
      enabledGlobally: true,
      modelOverrideEnabled: false,
      model: 'gemini-2.5-flash',
    })

    const ov = await api('/api/v1/ai-assistant/super-admin/overview', { token: superToken })
    assert.equal(ov.status, 200)
    assert.equal(ov.data.data.platform.envModel, 'gemini-3.5-flash-lite')
    assert.equal(ov.data.data.platform.effectiveModel, 'gemini-3.5-flash-lite')
    assert.equal(ov.data.data.platform.usingEnvDefault, true)

    calledModels = []
    const chatRes = await api('/api/v1/ai-assistant/chat', {
      method: 'POST',
      body: { message: 'What is Careflow HMS?', slug: 'p60c-hosp' },
    })
    assert.equal(chatRes.status, 200)
    assert.equal(chatRes.data.data.source, 'gemini')
    assert.equal(calledModels[0], 'gemini-3.5-flash-lite')
  })

  await t.test('4. Super Admin can switch to custom override without redeploy & revert to environment default', async () => {
    const setOverride = await api('/api/v1/ai-assistant/super-admin/global', {
      method: 'PUT',
      token: superToken,
      body: { model: 'gemini-2.5-flash', modelOverrideEnabled: true },
    })
    assert.equal(setOverride.status, 200)
    assert.equal(setOverride.data.data.platform.effectiveModel, 'gemini-2.5-flash')
    assert.equal(setOverride.data.data.platform.usingEnvDefault, false)

    calledModels = []
    await api('/api/v1/ai-assistant/chat', {
      method: 'POST',
      body: { message: 'Tell me about insurance TPA', slug: 'p60c-hosp' },
    })
    assert.equal(calledModels[0], 'gemini-2.5-flash')

    const revert = await api('/api/v1/ai-assistant/super-admin/global', {
      method: 'PUT',
      token: superToken,
      body: { model: '', modelOverrideEnabled: false },
    })
    assert.equal(revert.status, 200)
    assert.equal(revert.data.data.platform.effectiveModel, 'gemini-3.5-flash-lite')
    assert.equal(revert.data.data.platform.usingEnvDefault, true)
  })

  await t.test('5. Test Connection verifies live model and handles 403/404/429 gracefully', async () => {
    const okRes = await api('/api/v1/ai-assistant/super-admin/test-connection', {
      method: 'POST',
      token: superToken,
      body: { model: 'gemini-3.5-flash-lite' },
    })
    assert.equal(okRes.status, 200)
    assert.equal(okRes.data.data.ok, true)
    assert.equal(okRes.data.data.model, 'gemini-3.5-flash-lite')

    for (const code of [403, 404, 429]) {
      mockStatus = code
      const errRes = await api('/api/v1/ai-assistant/super-admin/test-connection', {
        method: 'POST',
        token: superToken,
        body: { model: 'gemini-2.5-flash' },
      })
      assert.equal(errRes.status, 200)
      assert.equal(errRes.data.data.ok, false)
      assert.equal(errRes.data.data.statusCode, code)
      assert.match(errRes.data.data.errorMessage, new RegExp(`HTTP ${code}`))
    }
    mockStatus = 200
  })
})

