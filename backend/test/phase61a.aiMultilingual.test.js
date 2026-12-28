const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { AiPlatformConfig, AiUsageMetric } = require('../src/models/AiAssistant')
const { detectLanguageStyle } = require('../src/services/aiAssistant/safetyAndFaq')

let server
let baseUrl

async function chat(body) {
  const res = await fetch(`${baseUrl}/api/v1/ai-assistant/chat`, {
    method: 'POST',
    headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: await res.json() }
}

test('Phase 61A: AI Assistant 5-language detection, greetings & emergency handling', { timeout: 30000 }, async (t) => {
  await connectDatabase()
  await Promise.all([AiPlatformConfig.deleteMany({}), AiUsageMetric.deleteMany({})])

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`
      resolve()
    })
  })

  t.after(async () => {
    if (server) await new Promise((r) => server.close(r))
    await Promise.all([AiPlatformConfig.deleteMany({}), AiUsageMetric.deleteMany({})])
    await mongoose.disconnect()
  })

  assert.equal(detectLanguageStyle('नमस्कार, मला मदत हवी आहे', 'mr'), 'mr')
  assert.equal(detectLanguageStyle('નમસ્તે, મને મદદ જોઈએ છે'), 'gu')
  assert.equal(detectLanguageStyle('నమస్కారం, నాకు సహాయం కావాలి'), 'te')
  assert.equal(detectLanguageStyle('नमस्ते, मुझे मदद चाहिए'), 'hi')

  const gMr = await chat({ message: 'Hi', languageHint: 'mr' })
  assert.equal(gMr.status, 200)
  assert.match(gMr.data.data.reply, /नमस्कार/)

  const gGu = await chat({ message: 'Hi', languageHint: 'gu' })
  assert.equal(gGu.status, 200)
  assert.match(gGu.data.data.reply, /નમસ્તે/)

  const gTe = await chat({ message: 'Hi', languageHint: 'te' })
  assert.equal(gTe.status, 200)
  assert.match(gTe.data.data.reply, /నమస్కారం/)

  const emMr = await chat({ message: 'छातीत दुखणे आणि श्वास घेण्यास त्रास' })
  assert.equal(emMr.data.data.emergency, true)
  assert.match(emMr.data.data.reply, /108 \/ 112/)

  const emGu = await chat({ message: 'છાતીમાં દુખાવો અને શ્વાસ લેવામાં તકલીફ' })
  assert.equal(emGu.data.data.emergency, true)
  assert.match(emGu.data.data.reply, /108 \/ 112/)

  const emTe = await chat({ message: 'ఛాతీ నొప్పి మరియు శ్వాస తీసుకోవడంలో ఇబ్బంది' })
  assert.equal(emTe.data.data.emergency, true)
  assert.match(emTe.data.data.reply, /108 \/ 112/)
})

