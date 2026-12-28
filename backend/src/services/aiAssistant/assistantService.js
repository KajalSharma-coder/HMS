const { AiPlatformConfig, AiHospitalConfig, AiUsageMetric } = require('../../models/AiAssistant')
const Hospital = require('../../models/Hospital')
const {
  detectLanguageStyle,
  isEmergencyQuery,
  isPromptInjection,
  isPersonalRecordQuery,
  isDiagnosisOrPrescriptionQuery,
  buildEmergencyResponse,
  matchHospitalFaq,
  medicalDisclaimer,
} = require('./safetyAndFaq')
const {
  listAvailableHospitals,
  resolvePublicHospital,
  getHospitalDepartments,
  searchHospitalDoctors,
  searchHospitalMedicalTests,
  getHospitalSlotSummary,
} = require('./hospitalReadTools')
const {
  generateGeminiReply,
  isGeminiConfigured,
  getEnvironmentModel,
  sanitizeModelId,
} = require('./geminiClient')
const { normalizeText, retrieveKnowledge } = require('./hmsKnowledgeBase')

function currentPeriods(timeZone = 'Asia/Kolkata') {
  const now = new Date()
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  return {
    dailyKey: day,
    monthlyKey: day.slice(0, 7),
  }
}

function resolveModelState(platformCfg) {
  const envModel = getEnvironmentModel()
  const rawSaved = sanitizeModelId(platformCfg?.model || '')
  const overrideActive = Boolean(platformCfg?.modelOverrideEnabled && rawSaved)
  const effectiveModel = overrideActive ? rawSaved : envModel
  return {
    envModel,
    savedModelOverride: overrideActive ? rawSaved : '',
    effectiveModel,
    usingEnvDefault: !overrideActive,
  }
}

async function getOrInitPlatformConfig() {
  return AiPlatformConfig.findOneAndUpdate(
    { key: 'global' },
    {
      $setOnInsert: {
        key: 'global',
        modelOverrideEnabled: false,
        model: '',
      },
    },
    { upsert: true, returnDocument: 'after' }
  )
}

async function getOrInitHospitalConfig(hospitalId) {
  let doc = await AiHospitalConfig.findOne({ hospital: hospitalId })
  if (!doc) {
    const hosp = await Hospital.findById(hospitalId).select('phone email').lean()
    doc = await AiHospitalConfig.findOneAndUpdate(
      { hospital: hospitalId },
      {
        $setOnInsert: {
          hospital: hospitalId,
          supportPhone: hosp?.phone || '',
          supportEmail: hosp?.email || '',
        },
      },
      { upsert: true, returnDocument: 'after' }
    )
  }
  return doc
}

async function recordUsage({
  hospitalId = null,
  intent = 'general',
  faqCacheHit = false,
  geminiCall = false,
  emergency = false,
  quotaBlock = false,
  error = false,
  inputTokens = 0,
  outputTokens = 0,
  estimatedCostUsdMicros = 0,
  retentionDays = 30,
}) {
  const { dailyKey, monthlyKey } = currentPeriods()
  const expiresAt = new Date(Date.now() + Math.max(1, Number(retentionDays || 30)) * 24 * 60 * 60 * 1000)

  const inc = {
    totalRequests: 1,
    ...(faqCacheHit ? { faqCacheHits: 1 } : {}),
    ...(geminiCall ? { geminiCalls: 1 } : {}),
    ...(emergency ? { emergencyDetections: 1 } : {}),
    ...(quotaBlock ? { quotaBlocks: 1 } : {}),
    ...(error ? { errorCount: 1 } : {}),
    ...(inputTokens ? { inputTokens } : {}),
    ...(outputTokens ? { outputTokens } : {}),
    ...(estimatedCostUsdMicros ? { estimatedCostUsdMicros } : {}),
    [`intents.${String(intent || 'general').replace(/[^a-zA-Z0-9_]/g, '_')}`]: 1,
  }

  const scopes = [
    { scope: 'global', hospital: null },
    ...(hospitalId ? [{ scope: String(hospitalId), hospital: hospitalId }] : []),
  ]

  const ops = []
  for (const s of scopes) {
    for (const [periodType, periodKey] of [
      ['daily', dailyKey],
      ['monthly', monthlyKey],
    ]) {
      ops.push(
        AiUsageMetric.updateOne(
          { scope: s.scope, periodType, periodKey },
          {
            $inc: inc,
            $setOnInsert: { hospital: s.hospital, expiresAt },
          },
          { upsert: true }
        ).catch(() => {})
      )
    }
  }
  await Promise.all(ops)
}

async function checkQuota(platformCfg, hospitalCfg, hospitalId) {
  const { dailyKey, monthlyKey } = currentPeriods()
  const dailyLimit = hospitalCfg?.dailyRequestLimit > 0 ? hospitalCfg.dailyRequestLimit : platformCfg.dailyRequestLimit
  const monthlyLimit = hospitalCfg?.monthlyRequestLimit > 0 ? hospitalCfg.monthlyRequestLimit : platformCfg.monthlyRequestLimit
  const scope = hospitalId ? String(hospitalId) : 'global'

  const [dailyDoc, monthlyDoc] = await Promise.all([
    AiUsageMetric.findOne({ scope, periodType: 'daily', periodKey: dailyKey }).select('totalRequests').lean(),
    AiUsageMetric.findOne({ scope, periodType: 'monthly', periodKey: monthlyKey }).select('totalRequests').lean(),
  ])

  if (dailyDoc && dailyDoc.totalRequests >= dailyLimit) {
    return { allowed: false, reason: 'daily_quota_exceeded' }
  }
  if (monthlyDoc && monthlyDoc.totalRequests >= monthlyLimit) {
    return { allowed: false, reason: 'monthly_quota_exceeded' }
  }
  return { allowed: true }
}

function buildQuickActions({ hospital, isPortal = false, intent = '' }) {
  const slug = hospital?.publicSlug
  if (!slug) {
    return [
      { label: 'View Hospitals', action: 'list_hospitals' },
      { label: 'Book Appointment', action: 'scroll', target: '#hospitals' },
    ]
  }
  const actions = []
  if (intent === 'lab_tests') {
    actions.push({ label: 'Book Lab Tests', action: 'portal', slug, step: 'tests' })
  } else if (intent === 'payments_refunds') {
    actions.push({ label: isPortal ? 'View Payments & Receipts' : 'Open Patient Portal', action: 'portal', slug, step: isPortal ? 'payments' : 'login' })
  } else {
    actions.push({ label: 'Book Appointment', action: 'portal', slug, step: isPortal ? 'book' : 'home' })
  }
  actions.push({ label: 'Patient Portal', action: 'portal', slug, step: isPortal ? 'my-care' : 'login' })
  return actions
}

function isGreeting(text = '') {
  const s = normalizeText(text)
  return /^(hi|hii|hello|hey|namaste|namaskar|good morning|good afternoon|good evening|hlw|hlo)$/.test(s)
}

function shouldAttachDisclaimer(intent, ragDocs = []) {
  if (['doctors_lookup', 'slots', 'lab_tests', 'departments', 'emergency', 'medical_safety_refusal'].includes(intent)) {
    return true
  }
  const medicalTopics = new Set(['doctors_fees', 'laboratory_tests', 'radiology_imaging', 'prescriptions_records', 'pharmacy', 'emergency_casualty'])
  return ragDocs.some((d) => medicalTopics.has(d.id))
}

function formatVerifiedHospitalFallback({ langStyle, hospital, hospitalCfg, doctors, departments, tests, slots, intent, ragDocs = [] }) {
  const hospName = hospital?.settings?.branding?.displayName || hospital?.name || 'Careflow HMS'
  const lines = []

  if (intent === 'doctors_lookup' && hospital) {
    if (doctors.length) {
      lines.push(
        langStyle === 'hi'
          ? `${hospName} में उपलब्ध डॉक्टर:`
          : langStyle === 'hinglish'
            ? `${hospName} mein available doctors:`
            : `Doctors at ${hospName}:`
      )
      for (const d of doctors.slice(0, 6)) {
        lines.push(`- **${d.name}** (${d.specialization}${d.department ? `, ${d.department}` : ''}) — ₹${d.consultationFeeInr}`)
      }
    } else {
      lines.push(`No matching active doctors were found at ${hospName} right now.`)
    }
  } else if (intent === 'departments' && hospital && departments.length) {
    lines.push(langStyle === 'hi' ? `${hospName} के विभाग:` : `Departments at ${hospName}:`)
    lines.push(departments.slice(0, 10).map((d) => `- **${d.name}**`).join('\n'))
  } else if (intent === 'lab_tests' && hospital) {
    if (tests.length) {
      lines.push(langStyle === 'hi' ? `${hospName} में उपलब्ध लैब टेस्ट:` : `Medical tests at ${hospName}:`)
      for (const t of tests.slice(0, 8)) {
        lines.push(`- **${t.name}** (${t.category}) — ₹${t.priceInr}`)
      }
    } else {
      lines.push(`No matching active tests were found in ${hospName}'s catalog.`)
    }
  } else if (intent === 'slots' && hospital && slots.length) {
    lines.push(`Open appointment slots at ${hospName} (${slots[0]?.date || 'today'}):`)
    for (const s of slots.slice(0, 4)) {
      lines.push(`- **${s.doctor}** (${s.specialization}): ${s.openSlots.length ? s.openSlots.join(', ') : 'No open slots'}`)
    }
  } else if (ragDocs.length) {
    const top = ragDocs[0]
    lines.push(top.summary)
    if (top.details && top.details !== top.summary) {
      lines.push(top.details)
    }
    if (hospital && (top.id === 'hospital_info' || top.id === 'emergency_casualty')) {
      lines.push(
        `- **${hospName}**${hospital.address ? ` · ${hospital.address}` : ''}${hospitalCfg?.supportPhone || hospital?.phone ? ` · ${hospitalCfg?.supportPhone || hospital?.phone}` : ''}`
      )
    }
  } else if (hospital) {
    lines.push(
      langStyle === 'hi'
        ? `${hospName} की जानकारी — समय: ${hospitalCfg?.timings || 'सोम–शनि 9:00 AM – 6:00 PM'}`
        : `**${hospName}** — Timings: ${hospitalCfg?.timings || 'Mon–Sat: 9:00 AM – 6:00 PM (Emergency 24x7)'}`
    )
    if (hospitalCfg?.supportPhone || hospital?.phone) {
      lines.push(`Contact: ${hospitalCfg?.supportPhone || hospital?.phone}`)
    }
  } else {
    lines.push(
      'I can help with Careflow HMS plans, Patient Portal login/registration, doctor fees, lab tests, billing, refunds, and hospital workflows. What would you like to check?'
    )
  }
  return lines.join('\n\n')
}

function classifyIntent(text = '', history = []) {
  const q = normalizeText(text)
  const lastUser = (Array.isArray(history) ? history : [])
    .filter((m) => m && m.role === 'user' && typeof m.text === 'string')
    .slice(-1)
    .map((m) => normalizeText(m.text))
    .join(' ')

  if (/\b(slot|available|timing|schedule|aaj|kal|today|tomorrow)\b/.test(q) && /\b(slot|book|doctor|appointment)\b/.test(q)) return 'slots'
  if (/\b(doctor|dr|specialist|cardio|cardiologist|ortho|pediatric|gynec|neuro|physician|general physician|fee|fees|consultation|kitni)\b/.test(q)) return 'doctors_lookup'
  if (/\b(admit|admission|discharge|room|bed|icu|ot|operation|surgery|blood bank)\b/.test(q) || (/\bblood\b/.test(q) && /\b(availability|donor|plasma|platelets|bank)\b/.test(q))) return 'admission_discharge'
  if (/\b(test|lab|pathology|blood|urine|cbc|x ray|xray|radiology|mri|ct|scan|ultrasound|price)\b/.test(q)) return 'lab_tests'
  if (/\b(departments?|vibhag|wards?|specialit)\b/.test(q)) return 'departments'
  if (/\b(pay|payment|razorpay|receipt|invoice|refund|bill|upi|card|cash|neft|insurance|tpa)\b/.test(q)) return 'payments_refunds'
  if (/\b(admit|admission|discharge|room|bed|icu|ot|operation|surgery|blood bank)\b/.test(q)) return 'admission_discharge'
  if (/\b(plan|pricing|saas|basic|pro|premium|lifetime|quotation|subscription)\b/.test(q)) return 'saas_pricing'
  if (/\b(book|appointment|revisit|opd|cancel|reschedule)\b/.test(q)) return 'booking_guidance'
  if (/\b(hospital|hospitals|branch|location|address|contact|phone)\b/.test(q)) return 'hospital_info'
  if (lastUser && /\b(appointment|doctor|fee|specialist)\b/.test(lastUser) && /\b(cardio|ortho|neuro|physician|general|pediatric|ent|skin|dental|gynec)\b/.test(q)) {
    return 'doctors_lookup'
  }
  return 'general'
}

async function getBootstrapData({ slug = '', hospitalId = '' } = {}) {
  const platformCfg = await getOrInitPlatformConfig()
  const hospital = await resolvePublicHospital({ slug, hospitalId })
  const hospitals = hospital ? [] : await listAvailableHospitals(15)

  let hospitalCfg = null
  if (hospital) {
    hospitalCfg = await getOrInitHospitalConfig(hospital._id)
  }

  const enabled = Boolean(
    platformCfg.enabledGlobally &&
      (!hospital || (hospitalCfg?.allowedBySuperAdmin !== false && hospitalCfg?.enabled !== false))
  )

  const { effectiveModel } = resolveModelState(platformCfg)

  return {
    enabled,
    aiConfigured: isGeminiConfigured(),
    model: effectiveModel,
    welcomeMessage:
      (hospitalCfg?.welcomeMessage && hospitalCfg.welcomeMessage.trim()) || platformCfg.defaultWelcomeMessage,
    hospitalSelected: Boolean(hospital),
    selectedHospital: hospital
      ? {
          id: String(hospital._id),
          name: hospital.settings?.branding?.displayName || hospital.name,
          publicSlug: hospital.publicSlug,
          phone: hospitalCfg?.supportPhone || hospital.phone || '',
          email: hospitalCfg?.supportEmail || hospital.email || '',
          address: hospital.address || '',
          timings: hospitalCfg?.timings || '',
        }
      : null,
    hospitals,
    disclosure: 'Powered by Careflow AI. General guidance only — not a medical diagnosis. Never share passwords or sensitive IDs.',
    quickQuestions: hospital
      ? [
          'Show available doctors and fees',
          'Which departments are available?',
          'List lab tests and prices',
          'How do I book an appointment?',
          'How do payments and refunds work?',
        ]
      : [
          'Which hospitals are available?',
          'How do I book an appointment?',
          'How do payments and receipts work?',
        ],
  }
}

async function handleChat({ message, slug = '', hospitalId = '', history = [], languageHint = '', isAuthenticatedPortal = false }) {
  const platformCfg = await getOrInitPlatformConfig()
  const langStyle = detectLanguageStyle(message, languageHint)

  if (!platformCfg.enabledGlobally) {
    return {
      status: 200,
      payload: {
        enabled: false,
        reply: 'Careflow AI Assistant is currently disabled by platform administration.',
        source: 'disabled',
        quickActions: [],
      },
    }
  }

  const hospital = await resolvePublicHospital({ slug, hospitalId })
  const hospitalCfg = hospital ? await getOrInitHospitalConfig(hospital._id) : null

  if (hospital && (hospitalCfg?.allowedBySuperAdmin === false || hospitalCfg?.enabled === false)) {
    return {
      status: 200,
      payload: {
        enabled: false,
        reply: `Careflow AI Assistant is currently disabled for ${hospital.name}. Please contact ${hospitalCfg?.supportPhone || hospital.phone || 'the hospital desk'}.`,
        source: 'disabled',
        quickActions: [],
      },
    }
  }

  // 1. Prompt injection / abuse guard
  if (isPromptInjection(message)) {
    await recordUsage({ hospitalId: hospital?._id || null, intent: 'blocked_injection', retentionDays: platformCfg.retentionDays })
    return {
      status: 200,
      payload: {
        enabled: true,
        reply: 'I can only help with hospital information, doctor availability, lab tests, appointment guidance, and general non-diagnostic health questions.',
        disclaimer: medicalDisclaimer(langStyle),
        source: 'safety_guard',
        quickActions: buildQuickActions({ hospital, isPortal: isAuthenticatedPortal }),
      },
    }
  }

  // 2. Emergency guard (never wait for Gemini)
  if (isEmergencyQuery(message)) {
    const em = buildEmergencyResponse(langStyle, {
      phone: hospital?.phone,
      supportPhone: hospitalCfg?.supportPhone,
    })
    await recordUsage({
      hospitalId: hospital?._id || null,
      intent: 'emergency',
      emergency: true,
      retentionDays: platformCfg.retentionDays,
    })
    return {
      status: 200,
      payload: {
        enabled: true,
        emergency: true,
        reply: em.reply,
        disclaimer: em.disclaimer,
        source: 'emergency',
        supportContact: {
          phone: hospitalCfg?.supportPhone || hospital?.phone || '',
          email: hospitalCfg?.supportEmail || hospital?.email || '',
        },
        quickActions: [],
      },
    }
  }

  // 3. Personal records auth guard (never send PHI or leak records)
  if (isPersonalRecordQuery(message)) {
    await recordUsage({
      hospitalId: hospital?._id || null,
      intent: 'personal_record_auth_guard',
      faqCacheHit: true,
      retentionDays: platformCfg.retentionDays,
    })
    return {
      status: 200,
      payload: {
        enabled: true,
        reply: isAuthenticatedPortal
          ? 'For your privacy, please open the **My Care** or **Payments** tab in your Patient Portal to view your verified prescriptions, lab reports, appointments, and receipts.'
          : 'To view your personal prescriptions, lab reports, bills, or appointment status, please sign in to your hospital’s **Patient Portal** first using your Patient ID or registered email.',
        disclaimer: medicalDisclaimer(langStyle),
        source: 'auth_guard',
        quickActions: buildQuickActions({ hospital, isPortal: isAuthenticatedPortal, intent: 'payments_refunds' }),
      },
    }
  }

  // 4. Diagnosis / prescription refusal guard
  if (isDiagnosisOrPrescriptionQuery(message)) {
    await recordUsage({
      hospitalId: hospital?._id || null,
      intent: 'medical_safety_refusal',
      faqCacheHit: true,
      retentionDays: platformCfg.retentionDays,
    })
    const reply =
      langStyle === 'hi'
        ? 'मैं किसी बीमारी का निदान नहीं कर सकता और न ही कोई दवा या खुराक बता सकता हूँ। कृपया सही जांच और उपचार के लिए हमारे योग्य डॉक्टर से परामर्श लें।'
        : langStyle === 'hinglish'
          ? 'Main kisi bimari ka diagnosis nahi kar sakta aur na hi dawai ya dosage bata sakta hoon. Kripya sahi checkup ke liye qualified doctor se appointment book karein.'
          : 'I cannot diagnose conditions or prescribe medications or dosages. Please book a consultation with a qualified doctor for proper medical evaluation.'
    return {
      status: 200,
      payload: {
        enabled: true,
        reply,
        disclaimer: medicalDisclaimer(langStyle),
        source: 'medical_safety',
        quickActions: buildQuickActions({ hospital, isPortal: isAuthenticatedPortal }),
      },
    }
  }

  // 5. Hospital-configured FAQ deterministic match (saves Gemini tokens!)
  if (hospitalCfg?.faqs?.length) {
    const matchedFaq = matchHospitalFaq(message, hospitalCfg.faqs)
    if (matchedFaq) {
      await recordUsage({
        hospitalId: hospital._id,
        intent: 'hospital_faq',
        faqCacheHit: true,
        retentionDays: platformCfg.retentionDays,
      })
      return {
        status: 200,
        payload: {
          enabled: true,
          reply: matchedFaq.answer,
          disclaimer: medicalDisclaimer(langStyle),
          source: 'faq',
          hospital: { id: String(hospital._id), name: hospital.name, publicSlug: hospital.publicSlug },
          quickActions: buildQuickActions({ hospital, isPortal: isAuthenticatedPortal }),
        },
      }
    }
  }

  const intent = classifyIntent(message, history)
  const ragDocs = retrieveKnowledge(message, history, { topK: 4 })

  // 5b. Fast conversational greeting (no Gemini tokens wasted, no generic hospital dump)
  if (isGreeting(message)) {
    await recordUsage({ hospitalId: hospital?._id || null, intent: 'greeting', faqCacheHit: true, retentionDays: platformCfg.retentionDays })
    const greeting =
      langStyle === 'hi'
        ? 'नमस्ते! मैं आपकी क्या मदद कर सकता हूँ?'
        : langStyle === 'mr'
          ? 'नमस्कार! मी तुम्हाला कशी मदत करू शकतो?'
          : langStyle === 'gu'
            ? 'નમસ્તે! હું તમને કેવી રીતે મદદ કરી શકું?'
            : langStyle === 'te'
              ? 'నమస్కారం! నేను మీకు ఎలా సహాయం చేయగలను?'
              : langStyle === 'hinglish'
                ? 'Hello! Main aapki kya madad kar sakta hoon?'
                : 'Hello! How can I help you today?'
    return {
      status: 200,
      payload: {
        enabled: true,
        reply: greeting,
        disclaimer: '',
        source: 'greeting',
        hospital: hospital ? { id: String(hospital._id), name: hospital.name, publicSlug: hospital.publicSlug } : null,
        quickActions: [],
      },
    }
  }

  // 6. Homepage with no hospital selected yet: list available hospitals only when live hospital data is requested
  if (!hospital) {
    const hospitals = await listAvailableHospitals(15)
    const isGeneralFeatureQuestion = /\b(do you support|does careflow|how does|what is|explain|workflow)\b/i.test(message)
    if (['doctors_lookup', 'lab_tests', 'departments', 'slots'].includes(intent) && !isGeneralFeatureQuestion) {
      await recordUsage({ intent: 'select_hospital_prompt', faqCacheHit: true, retentionDays: platformCfg.retentionDays })
      const names = hospitals.slice(0, 6).map((h) => `- **${h.name}** (${h.address || h.code})`).join('\n')
      return {
        status: 200,
        payload: {
          enabled: true,
          needsHospitalSelection: true,
          hospitals,
          reply: `Please select a hospital from the list so I can check verified doctors, fees, departments, and lab tests for that hospital.\n\nAvailable hospitals:\n${names || 'No active hospitals found.'}`,
          disclaimer: '',
          source: 'hospital_data',
          quickActions: [{ label: 'Select Hospital', action: 'focus_hospital' }],
        },
      }
    }
  }

  // 7. Quota check before Gemini call
  const quota = await checkQuota(platformCfg, hospitalCfg, hospital?._id || null)
  if (!quota.allowed) {
    await recordUsage({
      hospitalId: hospital?._id || null,
      intent,
      quotaBlock: true,
      retentionDays: platformCfg.retentionDays,
    })
    return {
      status: 200,
      payload: {
        enabled: true,
        reply: `AI assistant usage limit has been reached for now. Please use the hospital portal menus directly or contact ${hospitalCfg?.supportPhone || hospital?.phone || 'hospital support'}.`,
        disclaimer: medicalDisclaimer(langStyle),
        source: 'quota_fallback',
        quickActions: buildQuickActions({ hospital, isPortal: isAuthenticatedPortal, intent }),
      },
    }
  }

  // 8. Gather restricted read-only verified hospital context
  let hospitalContext = {}
  let departments = []
  let doctors = []
  let tests = []
  let slots = []

  if (hospital) {
    ;[departments, doctors, tests, slots] = await Promise.all([
      getHospitalDepartments(hospital._id),
      searchHospitalDoctors(hospital._id, message),
      searchHospitalMedicalTests(hospital._id, message),
      intent === 'slots' ? getHospitalSlotSummary(hospital._id) : Promise.resolve([]),
    ])
    hospitalContext = {
      hospital: {
        name: hospital.settings?.branding?.displayName || hospital.name,
        address: hospital.address || '',
        phone: hospitalCfg?.supportPhone || hospital.phone || '',
        email: hospitalCfg?.supportEmail || hospital.email || '',
        timings: hospitalCfg?.timings || '',
        onlinePaymentsEnabled: Boolean(hospital.settings?.payment?.enabled),
      },
      departments,
      doctors,
      medicalTests: tests,
      ...(slots.length ? { openSlotsSample: slots } : {}),
    }
  } else {
    hospitalContext = {
      availableHospitals: await listAvailableHospitals(15),
    }
  }

  // 9. Call Gemini API if configured; fall back cleanly to verified DB + RAG response on missing key or error
  const { effectiveModel } = resolveModelState(platformCfg)
  const geminiRes = await generateGeminiReply({
    model: effectiveModel,
    maxOutputTokens: platformCfg.maxOutputTokens,
    maxContextTurns: platformCfg.maxContextTurns,
    userMessage: message,
    history,
    langStyle,
    hospitalContext,
    retrievedKnowledge: ragDocs,
    isAuthenticatedPortal,
  })

  const attachDisclaimer = shouldAttachDisclaimer(intent, ragDocs)

  if (geminiRes.ok) {
    await recordUsage({
      hospitalId: hospital?._id || null,
      intent,
      geminiCall: true,
      inputTokens: geminiRes.inputTokens,
      outputTokens: geminiRes.outputTokens,
      estimatedCostUsdMicros: geminiRes.estimatedCostUsdMicros,
      retentionDays: platformCfg.retentionDays,
    })
    return {
      status: 200,
      payload: {
        enabled: true,
        reply: geminiRes.text,
        disclaimer: attachDisclaimer ? medicalDisclaimer(langStyle) : '',
        source: 'gemini',
        hospital: hospital ? { id: String(hospital._id), name: hospital.name, publicSlug: hospital.publicSlug } : null,
        supportContact: hospital
          ? { phone: hospitalCfg?.supportPhone || hospital.phone || '', email: hospitalCfg?.supportEmail || hospital.email || '' }
          : null,
        quickActions: buildQuickActions({ hospital, isPortal: isAuthenticatedPortal, intent }),
      },
    }
  }

  // Graceful fallback (Gemini missing/timeout/error) using verified DB + RAG knowledge base
  const hadApiError = geminiRes.reason && geminiRes.reason !== 'missing_api_key'
  if (hadApiError) {
    console.warn('[ai-assistant] Gemini fallback triggered', {
      reason: geminiRes.reason,
      statusCode: geminiRes.statusCode || null,
      model: effectiveModel,
      errorMessage: geminiRes.errorMessage || '',
    })
  }
  await recordUsage({
    hospitalId: hospital?._id || null,
    intent,
    faqCacheHit: !hadApiError,
    error: Boolean(hadApiError),
    retentionDays: platformCfg.retentionDays,
  })

  const fallbackReply = formatVerifiedHospitalFallback({
    langStyle,
    hospital,
    hospitalCfg,
    doctors,
    departments,
    tests,
    slots,
    intent,
    ragDocs,
  })

  return {
    status: 200,
    payload: {
      enabled: true,
      reply: fallbackReply,
      disclaimer: attachDisclaimer ? medicalDisclaimer(langStyle) : '',
      source: hadApiError ? 'fallback' : 'hospital_data',
      hospital: hospital ? { id: String(hospital._id), name: hospital.name, publicSlug: hospital.publicSlug } : null,
      supportContact: hospital
        ? { phone: hospitalCfg?.supportPhone || hospital.phone || '', email: hospitalCfg?.supportEmail || hospital.email || '' }
        : null,
      quickActions: buildQuickActions({ hospital, isPortal: isAuthenticatedPortal, intent }),
    },
  }
}

module.exports = {
  getOrInitPlatformConfig,
  getOrInitHospitalConfig,
  resolveModelState,
  getBootstrapData,
  handleChat,
  currentPeriods,
}

