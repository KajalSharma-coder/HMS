const { redactPii, sanitizeOutputText } = require('./safetyAndFaq')

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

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

function buildSystemInstruction({ langStyle, hospitalContext, isAuthenticatedPortal }) {
  return [
    'You are Careflow AI Assistant for Careflow HMS, a hospital management and patient care platform.',
    'STRICT RULES:',
    '1. Language: Reply naturally in the same language/script as the user (English, Hindi Devanagari, or Hinglish).',
    '2. Medical Safety: NEVER diagnose diseases, NEVER prescribe medicines, NEVER recommend medication dosages, and NEVER claim to replace a qualified doctor.',
    '3. Grounding: Use ONLY the VERIFIED_HOSPITAL_DATA JSON provided below for hospital names, doctors, specializations, consultation fees, departments, lab tests, prices, timings, and available slots. NEVER invent or guess doctors, prices, slots, or hospital details.',
    '4. Privacy & Auth: Never ask for or output passwords, OTPs, API keys, or other patients’ data. If the user asks for personal prescriptions, lab reports, or bills and isAuthenticatedPortal is false, instruct them to sign in to the Hospital Patient Portal first.',
    '5. Actions: Guide patients to the appropriate portal workflow (Book Appointment, Lab Tests, Payments & Receipts, My Care) instead of claiming a booking or payment was executed.',
    '6. Keep responses concise, helpful, well-structured, and under 220 words.',
    `Detected user language style: ${langStyle}`,
    `isAuthenticatedPortal: ${Boolean(isAuthenticatedPortal)}`,
    `VERIFIED_HOSPITAL_DATA: ${JSON.stringify(hospitalContext)}`,
  ].join('\n')
}

async function generateGeminiReply({
  model = 'gemini-2.5-flash',
  maxOutputTokens = 450,
  maxContextTurns = 6,
  userMessage,
  history = [],
  langStyle = 'en',
  hospitalContext = {},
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
          parts: [{ text: buildSystemInstruction({ langStyle, hospitalContext, isAuthenticatedPortal }) }],
        },
        contents,
        generationConfig: {
          temperature: 0.25,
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

module.exports = {
  isGeminiConfigured,
  generateGeminiReply,
  estimateCostUsdMicros,
}

