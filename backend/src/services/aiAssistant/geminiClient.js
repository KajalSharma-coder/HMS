const { redactPii, sanitizeOutputText } = require('./safetyAndFaq')

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

function getEnvironmentModel() {
  return String(process.env.GEMINI_MODEL || '').trim() || 'gemini-2.5-flash'
}

function sanitizeModelId(model = '') {
  return String(model || '')
    .trim()
    .replace(/^models\//i, '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
}

function isGeminiConfigured() {
  return Boolean(String(process.env.GEMINI_API_KEY || '').trim())
}

function estimateCostUsdMicros(model, inputTokens, outputTokens) {
  // Approximate standard Gemini Flash / Pro rates in micro-USD per token
  const isPro = String(model || '').toLowerCase().includes('pro')
  const inPer1M = isPro ? 1_250_000 : 150_000 // $1.25 vs $0.15 per 1M input tokens
  const outPer1M = isPro ? 5_000_000 : 600_000 // $5.00 vs $0.60 per 1M output tokens
  const micros = Math.round(
    (Number(inputTokens || 0) * inPer1M + Number(outputTokens || 0) * outPer1M) / 1_000_000
  )
  return Math.max(0, micros)
}

function buildSystemInstruction({ langStyle, hospitalContext, retrievedKnowledge = [], isAuthenticatedPortal }) {
  const kbSection =
    Array.isArray(retrievedKnowledge) && retrievedKnowledge.length
      ? `CAREFLOW_HMS_KNOWLEDGE:\n${JSON.stringify(
          retrievedKnowledge.map((k) => ({ topic: k.topic, summary: k.summary, details: k.details }))
        )}`
      : ''

  return [
    'You are Careflow Assistant for Careflow HMS, a hospital management and patient care platform.',
    'STRICT RULES:',
    '1. Language & Tone: Reply naturally in the user’s language/script (English, Hindi, Marathi, Gujarati, Telugu, or Hinglish). Be concise, warm, and direct. Do NOT repeat greetings or long disclaimers on every turn.',
    '2. Context & Follow-ups: Use conversation history to resolve follow-up questions (e.g. specialization, fees, or next steps) and address multi-part questions cleanly. Ask for clarification only when essential.',
    '3. Medical Safety: NEVER diagnose diseases, NEVER prescribe medicines, NEVER recommend dosages, and NEVER claim to replace a qualified doctor. If emergency symptoms appear, advise immediate Emergency/108/112.',
    '4. Strict Grounding: Use ONLY VERIFIED_HOSPITAL_DATA for hospital names, doctors, specializations, consultation fees, departments, lab tests, prices, timings, and slots, and CAREFLOW_HMS_KNOWLEDGE for Careflow HMS workflows. NEVER invent doctors, fees, slots, or unsupported features. If data is missing for the selected hospital, state that clearly.',
    '5. Privacy & Auth: Never ask for or output passwords, OTPs, API keys, internal admin procedures, or private patient records. If an unauthenticated user asks for personal prescriptions/reports/bills, direct them to sign in to the Patient Portal.',
    '6. General Non-Medical Questions: Answer brief general questions concisely and helpfully without forcing an unrelated hospital blurb.',
    `Detected user language style: ${langStyle}`,
    `isAuthenticatedPortal: ${Boolean(isAuthenticatedPortal)}`,
    kbSection,
    `VERIFIED_HOSPITAL_DATA: ${JSON.stringify(hospitalContext)}`,
  ]
    .filter(Boolean)
    .join('\n')
}

async function generateGeminiReply({
  model = 'gemini-2.5-flash',
  maxOutputTokens = 450,
  maxContextTurns = 6,
  userMessage,
  history = [],
  langStyle = 'en',
  hospitalContext = {},
  retrievedKnowledge = [],
  isAuthenticatedPortal = false,
}) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim()
  if (!apiKey) {
    return { ok: false, reason: 'missing_api_key' }
  }

  const safeModel = String(model || 'gemini-2.5-flash').replace(/[^a-zA-Z0-9._-]/g, '') || 'gemini-2.5-flash'
  const safeHistory = (Array.isArray(history) ? history : [])
    .slice(-Math.max(0, Math.min(12, Number(maxContextTurns || 6))))
    .filter((m) => m && ['user', 'assistant', 'model'].includes(m.role) && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({
      role: m.role === 'assistant' || m.role === 'model' ? 'model' : 'user',
      parts: [{ text: redactPii(m.text).slice(0, 600) }],
    }))

  const contents = [
    ...safeHistory,
    { role: 'user', parts: [{ text: redactPii(userMessage).slice(0, 1000) }] },
  ]

  try {
    const response = await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: buildSystemInstruction({
                langStyle,
                hospitalContext,
                retrievedKnowledge,
                isAuthenticatedPortal,
              }),
            },
          ],
        },
        contents,
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: Math.min(1024, Math.max(64, Number(maxOutputTokens || 450))),
        },
      }),
      signal: AbortSignal.timeout(10000),
    })

    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      return {
        ok: false,
        reason: 'gemini_http_error',
        statusCode: response.status,
        errorMessage: String(data?.error?.message || 'Gemini API error').slice(0, 160),
      }
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || ''
    const cleanText = sanitizeOutputText(rawText)
    if (!cleanText) {
      return { ok: false, reason: 'empty_response' }
    }

    const inputTokens = Number(data?.usageMetadata?.promptTokenCount || 0)
    const outputTokens = Number(data?.usageMetadata?.candidatesTokenCount || 0)

    return {
      ok: true,
      text: cleanText,
      model: safeModel,
      inputTokens,
      outputTokens,
      estimatedCostUsdMicros: estimateCostUsdMicros(safeModel, inputTokens, outputTokens),
    }
  } catch (err) {
    return {
      ok: false,
      reason: err.name === 'TimeoutError' ? 'gemini_timeout' : 'gemini_network_error',
      errorMessage: String(err.message || 'Network error').slice(0, 160),
    }
  }
}

function formatGeminiHttpError(status, data) {
  const rawMsg = String(data?.error?.message || 'Gemini API error').slice(0, 180)
  if (status === 403) {
    return `HTTP 403: Access denied or free-tier unavailable for this model/project. (${rawMsg})`
  }
  if (status === 404) {
    return `HTTP 404: Model ID not found or unsupported for generateContent. (${rawMsg})`
  }
  if (status === 429) {
    return `HTTP 429: Gemini rate limit or quota exceeded. (${rawMsg})`
  }
  return `HTTP ${status}: ${rawMsg}`
}

async function listAvailableGeminiModels() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim()
  if (!apiKey) {
    return { ok: false, reason: 'missing_api_key', statusCode: null, errorMessage: 'GEMINI_API_KEY is not configured.', models: [] }
  }

  try {
    const response = await fetch(`${GEMINI_API_BASE}?pageSize=100`, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(10000),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      return {
        ok: false,
        reason: 'gemini_http_error',
        statusCode: response.status,
        errorMessage: formatGeminiHttpError(response.status, data),
        models: [],
      }
    }

    const models = (Array.isArray(data?.models) ? data.models : [])
      .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => ({
        id: sanitizeModelId(m.name),
        displayName: String(m.displayName || sanitizeModelId(m.name)),
        description: String(m.description || '').slice(0, 180),
        inputTokenLimit: Number(m.inputTokenLimit || 0),
        outputTokenLimit: Number(m.outputTokenLimit || 0),
      }))
      .filter((m) => m.id)

    return { ok: true, statusCode: 200, models }
  } catch (err) {
    return {
      ok: false,
      reason: err.name === 'TimeoutError' ? 'gemini_timeout' : 'gemini_network_error',
      statusCode: null,
      errorMessage: String(err.message || 'Network error').slice(0, 160),
      models: [],
    }
  }
}

async function testGeminiModelConnection(modelId) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim()
  const safeModel = sanitizeModelId(modelId) || getEnvironmentModel()
  if (!apiKey) {
    return {
      ok: false,
      model: safeModel,
      statusCode: null,
      latencyMs: 0,
      reason: 'missing_api_key',
      errorMessage: 'GEMINI_API_KEY is not configured in backend environment.',
    }
  }

  const startedAt = Date.now()
  try {
    const response = await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 16 },
      }),
      signal: AbortSignal.timeout(10000),
    })

    const latencyMs = Date.now() - startedAt
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      return {
        ok: false,
        model: safeModel,
        statusCode: response.status,
        latencyMs,
        reason: 'gemini_http_error',
        errorMessage: formatGeminiHttpError(response.status, data),
      }
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ') || ''
    const sampleReply = sanitizeOutputText(rawText)
    if (!sampleReply) {
      return {
        ok: false,
        model: safeModel,
        statusCode: 200,
        latencyMs,
        reason: 'empty_response',
        errorMessage: 'Gemini returned HTTP 200 but an empty response.',
      }
    }

    return {
      ok: true,
      model: safeModel,
      statusCode: 200,
      latencyMs,
      sampleReply: sampleReply.slice(0, 80),
    }
  } catch (err) {
    return {
      ok: false,
      model: safeModel,
      statusCode: null,
      latencyMs: Date.now() - startedAt,
      reason: err.name === 'TimeoutError' ? 'gemini_timeout' : 'gemini_network_error',
      errorMessage: String(err.message || 'Network error').slice(0, 160),
    }
  }
}

module.exports = {
  getEnvironmentModel,
  sanitizeModelId,
  isGeminiConfigured,
  listAvailableGeminiModels,
  testGeminiModelConnection,
  generateGeminiReply,
  estimateCostUsdMicros,
}

