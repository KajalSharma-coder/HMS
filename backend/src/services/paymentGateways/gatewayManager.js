const Hospital = require('../../models/Hospital')
const HospitalPaymentGateway = require('../../models/HospitalPaymentGateway')
const Payment = require('../../models/Payment')
const { encryptGatewaySecret, decryptGatewaySecret, maskSecret } = require('../../utils/gatewayCrypto')
const { getGatewayAdapter, listSupportedProviders } = require('./index')

const ROTATION_GRACE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_ARCHIVED_CREDENTIALS = 5

function isLiveEnvironmentAllowed() {
  const nodeEnv = String(process.env.NODE_ENV || '').trim().toLowerCase()
  const appEnv = String(process.env.APP_ENV || '').trim().toLowerCase()
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  if (nodeEnv !== 'production') return false
  if (appEnv === 'staging' || deployEnv === 'staging') return false
  if (appEnv && appEnv !== 'production') return false
  if (deployEnv && deployEnv !== 'production') return false
  return String(process.env.RAZORPAY_LIVE_ALLOWED || '').trim().toLowerCase() === 'true'
}

function getSlotField(mode) {
  return mode === 'live' ? 'liveCredentials' : 'testCredentials'
}

function buildWebhookPath(provider, webhookId) {
  return `/api/v1/webhooks/payments/${encodeURIComponent(provider)}/${encodeURIComponent(webhookId)}`
}

function sanitizeSlot(slot = {}) {
  return {
    configured: Boolean(slot.keyId && slot.encryptedKeySecret),
    keyId: slot.keyId || '',
    keyIdMasked: slot.keyIdMasked || maskSecret(slot.keyId),
    hasKeySecret: Boolean(slot.encryptedKeySecret),
    hasWebhookSecret: Boolean(slot.encryptedWebhookSecret || slot.webhookSecretConfigured),
    keyVersion: Number(slot.keyVersion || 1),
    updatedAt: slot.updatedAt || null,
  }
}

function sanitizeGatewayForResponse(doc, { hospitalDoc = null, baseUrl = '' } = {}) {
  const provider = doc?.provider || 'razorpay'
  const webhookId = doc?.webhookId || ''
  const webhookPath = webhookId ? buildWebhookPath(provider, webhookId) : ''
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '')
  const testSlot = sanitizeSlot(doc?.testCredentials)
  const liveSlot = sanitizeSlot(doc?.liveCredentials)
  const activeMode = doc?.mode === 'live' ? 'live' : 'test'
  const activeSlot = activeMode === 'live' ? liveSlot : testSlot
  const liveEnvAllowed = isLiveEnvironmentAllowed()

  const effectiveEnabled = Boolean(
    doc?.enabled &&
      !doc?.suspendedBySuperAdmin &&
      activeSlot.configured &&
      (activeMode === 'test' || (liveEnvAllowed && doc?.liveApproved))
  )

  return {
    id: doc?._id ? String(doc._id) : null,
    hospitalId: doc?.hospital ? String(doc.hospital) : hospitalDoc?._id ? String(hospitalDoc._id) : null,
    provider,
    enabled: Boolean(doc?.enabled),
    effectiveEnabled,
    mode: activeMode,
    liveApproved: Boolean(doc?.liveApproved),
    liveEnvironmentAllowed: liveEnvAllowed,
    suspendedBySuperAdmin: Boolean(doc?.suspendedBySuperAdmin),
    suspendedAt: doc?.suspendedAt || null,
    suspensionReason: doc?.suspensionReason || '',
    merchantAccountId: doc?.merchantAccountId || hospitalDoc?.settings?.payment?.merchantAccountId || '',
    merchantName: doc?.merchantName || hospitalDoc?.settings?.payment?.merchantName || hospitalDoc?.name || '',
    webhookId,
    webhookPath,
    webhookUrl: webhookPath && cleanBase ? `${cleanBase}${webhookPath}` : webhookPath,
    verificationStatus: doc?.verificationStatus || 'unconfigured',
    lastVerifiedAt: doc?.lastVerifiedAt || null,
    lastVerificationError: doc?.lastVerificationError || '',
    webhookStatus: doc?.webhookStatus || 'unconfigured',
    lastWebhookAt: doc?.lastWebhookAt || null,
    activeKeyVersion: Number(doc?.activeKeyVersion || 1),
    test: testSlot,
    live: liveSlot,
    previousVersionsCount: Array.isArray(doc?.previousCredentials) ? doc.previousCredentials.length : 0,
    updatedAt: doc?.updatedAt || null,
    supportedProviders: listSupportedProviders(),
  }
}

async function syncHospitalPaymentMirror(hospitalId, doc) {
  const activeMode = doc.mode === 'live' ? 'live' : 'test'
  await Hospital.updateOne(
    { _id: hospitalId },
    {
      $set: {
        'settings.payment.enabled': Boolean(doc.enabled && !doc.suspendedBySuperAdmin),
        'settings.payment.mode': activeMode,
        'settings.payment.liveApproved': Boolean(doc.liveApproved),
        'settings.payment.merchantAccountId': doc.merchantAccountId || '',
        'settings.payment.merchantName': doc.merchantName || '',
        'settings.payment.settlementMode': doc.testCredentials?.encryptedKeySecret || doc.liveCredentials?.encryptedKeySecret ? 'direct_merchant' : 'unconfigured',
      },
    }
  )
}

async function getOrInitGatewayConfig(hospitalId, provider = 'razorpay') {
  getGatewayAdapter(provider)
  let doc = await HospitalPaymentGateway.findOne({ hospital: hospitalId, provider })
  if (!doc) {
    const hospital = await Hospital.findById(hospitalId).select('name settings.payment').lean()
    doc = await HospitalPaymentGateway.create({
      hospital: hospitalId,
      provider,
      enabled: false,
      mode: hospital?.settings?.payment?.mode === 'live' && isLiveEnvironmentAllowed() ? 'live' : 'test',
      liveApproved: Boolean(hospital?.settings?.payment?.liveApproved),
      merchantAccountId: hospital?.settings?.payment?.merchantAccountId || '',
      merchantName: hospital?.settings?.payment?.merchantName || hospital?.name || '',
    })
  }
  return doc
}

async function getGatewayStatusForHospital(hospitalId, { provider = 'razorpay', baseUrl = '' } = {}) {
  const [doc, hospitalDoc] = await Promise.all([
    getOrInitGatewayConfig(hospitalId, provider),
    Hospital.findById(hospitalId).select('name settings.payment').lean(),
  ])
  return sanitizeGatewayForResponse(doc, { hospitalDoc, baseUrl })
}

async function saveHospitalGatewayConfig({ hospitalId, provider = 'razorpay', payload = {}, userId = null, isSuperAdmin = false, baseUrl = '' }) {
  const adapter = getGatewayAdapter(provider)
  const doc = await getOrInitGatewayConfig(hospitalId, provider)
  const targetMode = payload.mode === 'live' ? 'live' : payload.mode === 'test' ? 'test' : doc.mode || 'test'

  if (targetMode === 'live') {
    if (!isLiveEnvironmentAllowed()) {
      throw Object.assign(new Error('Live mode is disabled in this environment'), { status: 403, code: 'LIVE_MODE_DISABLED' })
    }
    const nextApproved = isSuperAdmin && payload.liveApproved !== undefined ? Boolean(payload.liveApproved) : doc.liveApproved
    if (!nextApproved) {
      throw Object.assign(new Error('Super Admin live approval is required before switching to Live mode'), { status: 403, code: 'LIVE_APPROVAL_REQUIRED' })
    }
  }

  const slotField = getSlotField(targetMode)
  const currentSlot = doc[slotField] || {}
  const nextKeyId = payload.keyId !== undefined ? String(payload.keyId).trim() : currentSlot.keyId || ''
  const incomingKeySecret = payload.keySecret !== undefined ? String(payload.keySecret).trim() : ''
  const incomingWebhookSecret = payload.webhookSecret !== undefined ? String(payload.webhookSecret).trim() : ''

  const credentialsProvided = Boolean(payload.keyId !== undefined || incomingKeySecret || incomingWebhookSecret)
  if (credentialsProvided) {
    const errors = adapter.validateCredentials({
      keyId: nextKeyId,
      keySecret: incomingKeySecret || undefined,
      webhookSecret: incomingWebhookSecret || undefined,
      mode: targetMode,
    })
    if (errors.length) {
      throw Object.assign(new Error(errors[0]), { status: 400, code: 'INVALID_GATEWAY_CREDENTIALS' })
    }
    if (!incomingKeySecret && !currentSlot.encryptedKeySecret) {
      throw Object.assign(new Error('Gateway Key Secret is required for initial configuration'), { status: 400, code: 'KEY_SECRET_REQUIRED' })
    }
  }

  const keyVersion = Number(currentSlot.keyVersion || doc.activeKeyVersion || 1)
  const ctx = { hospitalId, provider, mode: targetMode, keyVersion }

  if (payload.merchantAccountId !== undefined) doc.merchantAccountId = String(payload.merchantAccountId).trim()
  if (payload.merchantName !== undefined) doc.merchantName = String(payload.merchantName).trim()
  if (isSuperAdmin && payload.liveApproved !== undefined) doc.liveApproved = Boolean(payload.liveApproved)
  doc.mode = targetMode
  doc.updatedBy = userId

  if (credentialsProvided) {
    const nextEncryptedKeySecret = incomingKeySecret
      ? encryptGatewaySecret(incomingKeySecret, ctx)
      : currentSlot.encryptedKeySecret
    const nextEncryptedWebhookSecret = incomingWebhookSecret
      ? encryptGatewaySecret(incomingWebhookSecret, ctx)
      : currentSlot.encryptedWebhookSecret

    doc[slotField] = {
      keyId: nextKeyId,
      keyIdMasked: maskSecret(nextKeyId),
      encryptedKeySecret: nextEncryptedKeySecret,
      encryptedWebhookSecret: nextEncryptedWebhookSecret,
      webhookSecretConfigured: Boolean(nextEncryptedWebhookSecret),
      keyVersion,
      updatedAt: new Date(),
      updatedBy: userId,
    }
    doc.verificationStatus = 'configured_unverified'
    doc.lastVerificationError = ''
    if (nextEncryptedWebhookSecret && doc.webhookStatus === 'unconfigured') {
      doc.webhookStatus = 'configured'
    }
  }

  if (payload.enabled !== undefined) {
    const wantEnabled = Boolean(payload.enabled)
    if (wantEnabled) {
      if (doc.suspendedBySuperAdmin) {
        throw Object.assign(new Error('Online payments for this hospital are suspended by Super Admin'), { status: 403, code: 'GATEWAY_SUSPENDED' })
      }
      const slotAfter = doc[slotField]
      if (!slotAfter?.keyId || !slotAfter?.encryptedKeySecret) {
        throw Object.assign(new Error(`Configure ${targetMode} API credentials before enabling the gateway`), { status: 400, code: 'GATEWAY_NOT_CONFIGURED' })
      }
    }
    doc.enabled = wantEnabled
  }

  await doc.save()
  await syncHospitalPaymentMirror(hospitalId, doc)
  return sanitizeGatewayForResponse(doc, { baseUrl })
}

async function rotateHospitalGatewayCredentials({ hospitalId, provider = 'razorpay', mode = 'test', keyId, keySecret, webhookSecret, userId = null, baseUrl = '' }) {
  const adapter = getGatewayAdapter(provider)
  const doc = await getOrInitGatewayConfig(hospitalId, provider)
  const targetMode = mode === 'live' ? 'live' : 'test'
  const slotField = getSlotField(targetMode)
  const currentSlot = doc[slotField] || {}

  const cleanKeyId = keyId !== undefined && String(keyId).trim() ? String(keyId).trim() : currentSlot.keyId
  const cleanKeySecret = String(keySecret || '').trim()
  const cleanWebhookSecret = String(webhookSecret || '').trim()

  if (!cleanKeySecret && !cleanWebhookSecret) {
    throw Object.assign(new Error('Provide a new Key Secret or Webhook Secret to rotate credentials'), { status: 400 })
  }
  const errors = adapter.validateCredentials({
    keyId: cleanKeyId,
    keySecret: cleanKeySecret || undefined,
    webhookSecret: cleanWebhookSecret || undefined,
    mode: targetMode,
  })
  if (errors.length) {
    throw Object.assign(new Error(errors[0]), { status: 400 })
  }

  const oldVersion = Number(currentSlot.keyVersion || doc.activeKeyVersion || 1)
  if (currentSlot.encryptedKeySecret || currentSlot.encryptedWebhookSecret) {
    doc.previousCredentials = [
      ...(doc.previousCredentials || []).slice(-(MAX_ARCHIVED_CREDENTIALS - 1)),
      {
        mode: targetMode,
        keyVersion: oldVersion,
        keyId: currentSlot.keyId || '',
        encryptedKeySecret: currentSlot.encryptedKeySecret || '',
        encryptedWebhookSecret: currentSlot.encryptedWebhookSecret || '',
        rotatedAt: new Date(),
        expiresAt: new Date(Date.now() + ROTATION_GRACE_MS),
        rotatedBy: userId,
      },
    ]
  }

  const nextVersion = Math.max(oldVersion, Number(doc.activeKeyVersion || 1)) + 1
  const newCtx = { hospitalId, provider, mode: targetMode, keyVersion: nextVersion }

  let nextEncryptedKeySecret = currentSlot.encryptedKeySecret || ''
  if (cleanKeySecret) {
    nextEncryptedKeySecret = encryptGatewaySecret(cleanKeySecret, newCtx)
  } else if (currentSlot.encryptedKeySecret) {
    // Re-encrypt existing keySecret under new version AAD so active version stays consistent
    const plain = decryptGatewaySecret(currentSlot.encryptedKeySecret, { hospitalId, provider, mode: targetMode, keyVersion: oldVersion })
    nextEncryptedKeySecret = encryptGatewaySecret(plain, newCtx)
  }

  let nextEncryptedWebhookSecret = currentSlot.encryptedWebhookSecret || ''
  if (cleanWebhookSecret) {
    nextEncryptedWebhookSecret = encryptGatewaySecret(cleanWebhookSecret, newCtx)
  } else if (currentSlot.encryptedWebhookSecret) {
    const plainWh = decryptGatewaySecret(currentSlot.encryptedWebhookSecret, { hospitalId, provider, mode: targetMode, keyVersion: oldVersion })
    nextEncryptedWebhookSecret = encryptGatewaySecret(plainWh, newCtx)
  }

  doc.activeKeyVersion = nextVersion
  doc[slotField] = {
    keyId: cleanKeyId,
    keyIdMasked: maskSecret(cleanKeyId),
    encryptedKeySecret: nextEncryptedKeySecret,
    encryptedWebhookSecret: nextEncryptedWebhookSecret,
    webhookSecretConfigured: Boolean(nextEncryptedWebhookSecret),
    keyVersion: nextVersion,
    updatedAt: new Date(),
    updatedBy: userId,
  }
  doc.verificationStatus = 'configured_unverified'
  doc.lastVerificationError = ''
  doc.updatedBy = userId
  if (nextEncryptedWebhookSecret && doc.webhookStatus === 'unconfigured') {
    doc.webhookStatus = 'configured'
  }

  await doc.save()
  await syncHospitalPaymentMirror(hospitalId, doc)
  return sanitizeGatewayForResponse(doc, { baseUrl })
}

async function testHospitalGatewayConnection({ hospitalId, provider = 'razorpay', mode = null, baseUrl = '' }) {
  const adapter = getGatewayAdapter(provider)
  const doc = await getOrInitGatewayConfig(hospitalId, provider)
  const targetMode = mode === 'live' ? 'live' : mode === 'test' ? 'test' : doc.mode || 'test'
  const slot = doc[getSlotField(targetMode)]
  if (!slot?.keyId || !slot?.encryptedKeySecret) {
    doc.verificationStatus = 'failed'
    doc.lastVerificationError = `No ${targetMode} credentials configured for this hospital`
    await doc.save()
    return {
      ok: false,
      message: doc.lastVerificationError,
      gateway: sanitizeGatewayForResponse(doc, { baseUrl }),
    }
  }
  const ctx = { hospitalId, provider, mode: targetMode, keyVersion: slot.keyVersion || 1 }
  const keySecret = decryptGatewaySecret(slot.encryptedKeySecret, ctx)
  const result = await adapter.testConnection({ keyId: slot.keyId, keySecret, mode: targetMode })

  doc.verificationStatus = result.ok ? 'verified' : 'failed'
  doc.lastVerifiedAt = result.ok ? new Date() : doc.lastVerifiedAt
  doc.lastVerificationError = result.ok ? '' : String(result.message || 'Verification failed').slice(0, 300)
  await doc.save()

  return {
    ok: result.ok,
    message: result.message,
    gateway: sanitizeGatewayForResponse(doc, { baseUrl }),
  }
}

async function setHospitalGatewayEnabled({ hospitalId, provider = 'razorpay', enabled, userId = null, baseUrl = '' }) {
  const doc = await getOrInitGatewayConfig(hospitalId, provider)
  if (enabled) {
    if (doc.suspendedBySuperAdmin) {
      throw Object.assign(new Error('Online payments for this hospital are suspended by Super Admin'), { status: 403, code: 'GATEWAY_SUSPENDED' })
    }
    const targetMode = doc.mode === 'live' ? 'live' : 'test'
    if (targetMode === 'live' && (!isLiveEnvironmentAllowed() || !doc.liveApproved)) {
      throw Object.assign(new Error('Live mode requires Super Admin approval and production enablement'), { status: 403 })
    }
    const slot = doc[getSlotField(targetMode)]
    if (!slot?.keyId || !slot?.encryptedKeySecret) {
      throw Object.assign(new Error(`Configure ${targetMode} gateway credentials before enabling online payments`), { status: 400, code: 'GATEWAY_NOT_CONFIGURED' })
    }
  }
  doc.enabled = Boolean(enabled)
  doc.updatedBy = userId
  await doc.save()
  await syncHospitalPaymentMirror(hospitalId, doc)
  return sanitizeGatewayForResponse(doc, { baseUrl })
}

function decryptSlotCredentials(doc, slot, mode) {
  if (!slot?.keyId || !slot?.encryptedKeySecret) return null
  const keyVersion = Number(slot.keyVersion || 1)
  const ctx = {
    hospitalId: doc.hospital,
    provider: doc.provider,
    mode,
    keyVersion,
  }
  return {
    hospitalId: String(doc.hospital),
    provider: doc.provider,
    mode,
    keyVersion,
    keyId: slot.keyId,
    keySecret: decryptGatewaySecret(slot.encryptedKeySecret, ctx),
    webhookSecret: slot.encryptedWebhookSecret ? decryptGatewaySecret(slot.encryptedWebhookSecret, ctx) : '',
    merchantAccountId: doc.merchantAccountId || '',
    merchantName: doc.merchantName || '',
    webhookId: doc.webhookId,
  }
}

async function resolveHospitalGatewayCredentials(
  hospitalId,
  { provider = 'razorpay', mode = null, allowInactive = false, credentialVersion = null } = {}
) {
  if (!hospitalId) return null
  const doc = await HospitalPaymentGateway.findOne({ hospital: hospitalId, provider })
  if (!doc) return null

  const targetMode = mode === 'live' ? 'live' : mode === 'test' ? 'test' : doc.mode || 'test'
  if (targetMode === 'live' && !isLiveEnvironmentAllowed()) {
    throw Object.assign(new Error('Razorpay Live Mode is disabled in this environment'), { status: 403, code: 'LIVE_MODE_DISABLED' })
  }
  if (!allowInactive) {
    if (doc.suspendedBySuperAdmin) {
      throw Object.assign(new Error('Online payments are temporarily suspended for this hospital'), { status: 403, code: 'GATEWAY_SUSPENDED' })
    }
    if (!doc.enabled) {
      throw Object.assign(new Error('Online payments are disabled for this hospital'), { status: 400, code: 'GATEWAY_DISABLED' })
    }
    if (targetMode === 'live' && !doc.liveApproved) {
      throw Object.assign(new Error('Hospital is not approved for Live Mode'), { status: 403, code: 'LIVE_APPROVAL_REQUIRED' })
    }
  }

  const slot = doc[getSlotField(targetMode)]
  // Verified same-merchant credential strategy:
  // Always prefer active verified credentials when configured for the same merchant/mode,
  // because active API keys on the same Razorpay merchant can query/refund historical payments
  // without relying on potentially revoked old API keys. Only fall back to non-expired
  // previousCredentials if the active slot has no configured credentials.
  if (slot?.keyId && slot?.encryptedKeySecret) {
    return decryptSlotCredentials(doc, slot, targetMode)
  }

  if (credentialVersion != null) {
    const now = Date.now()
    const archived = (doc.previousCredentials || []).find(
      (p) =>
        p.mode === targetMode &&
        Number(p.keyVersion) === Number(credentialVersion) &&
        (!p.expiresAt || new Date(p.expiresAt).getTime() >= now)
    )
    if (archived && archived.encryptedKeySecret) {
      return decryptSlotCredentials(doc, archived, targetMode)
    }
  }

  return null
}

async function verifyHospitalWebhookSignature({ webhookId, provider = 'razorpay', rawBody, signature }) {
  const adapter = getGatewayAdapter(provider)
  const doc = await HospitalPaymentGateway.findOne({ webhookId, provider })
  if (!doc) return { matched: false, reason: 'unknown_webhook_id' }

  const candidateModes = ['test', ...(isLiveEnvironmentAllowed() ? ['live'] : [])]
  for (const m of candidateModes) {
    const slot = doc[getSlotField(m)]
    if (slot?.encryptedWebhookSecret) {
      const ctx = { hospitalId: doc.hospital, provider, mode: m, keyVersion: Number(slot.keyVersion || 1) }
      const secret = decryptGatewaySecret(slot.encryptedWebhookSecret, ctx)
      if (adapter.verifyWebhook({ webhookSecret: secret }, { rawBody, signature })) {
        return { matched: true, gatewayDoc: doc, hospitalId: String(doc.hospital), mode: m, keyVersion: ctx.keyVersion }
      }
    }
    const now = Date.now()
    const archivedList = (doc.previousCredentials || []).filter(
      (p) => p.mode === m && p.encryptedWebhookSecret && (!p.expiresAt || new Date(p.expiresAt).getTime() >= now)
    )
    for (const prev of archivedList) {
      const prevCtx = { hospitalId: doc.hospital, provider, mode: m, keyVersion: Number(prev.keyVersion || 1) }
      const prevSecret = decryptGatewaySecret(prev.encryptedWebhookSecret, prevCtx)
      if (adapter.verifyWebhook({ webhookSecret: prevSecret }, { rawBody, signature })) {
        return { matched: true, gatewayDoc: doc, hospitalId: String(doc.hospital), mode: m, keyVersion: prevCtx.keyVersion }
      }
    }
  }

  return { matched: false, reason: 'signature_mismatch', hospitalId: String(doc.hospital) }
}

async function superAdminListGateways({ baseUrl = '' } = {}) {
  const [hospitals, gateways, stats] = await Promise.all([
    Hospital.find({ isActive: true }).select('name code slug settings.payment').sort({ name: 1 }).lean(),
    HospitalPaymentGateway.find().lean(),
    Payment.aggregate([
      {
        $group: {
          _id: '$hospital',
          capturedCount: { $sum: { $cond: [{ $in: ['$status', ['captured', 'partially_refunded', 'refunded']] }, 1, 0] } },
          failedCount: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          totalCapturedPaise: { $sum: { $cond: [{ $in: ['$status', ['captured', 'partially_refunded', 'refunded']] }, '$amountPaise', 0] } },
        },
      },
    ]),
  ])

  const gwMap = new Map(gateways.map((g) => [`${String(g.hospital)}:${g.provider}`, g]))
  const statMap = new Map(stats.map((s) => [String(s._id), s]))

  return hospitals.map((h) => {
    const gw = gwMap.get(`${String(h._id)}:razorpay`) || null
    const st = statMap.get(String(h._id)) || { capturedCount: 0, failedCount: 0, totalCapturedPaise: 0 }
    return {
      hospital: {
        id: String(h._id),
        name: h.name,
        code: h.code,
        slug: h.slug,
      },
      gateway: sanitizeGatewayForResponse(gw, { hospitalDoc: h, baseUrl }),
      stats: {
        capturedCount: st.capturedCount,
        failedCount: st.failedCount,
        totalCapturedPaise: st.totalCapturedPaise,
      },
    }
  })
}

async function superAdminSetSuspension({ hospitalId, provider = 'razorpay', suspended, reason = '', adminId = null, baseUrl = '' }) {
  const doc = await getOrInitGatewayConfig(hospitalId, provider)
  doc.suspendedBySuperAdmin = Boolean(suspended)
  doc.suspendedAt = suspended ? new Date() : null
  doc.suspendedBy = suspended ? adminId : null
  doc.suspensionReason = suspended ? String(reason || 'Suspended by Super Admin').slice(0, 300) : ''
  doc.updatedBy = adminId
  await doc.save()
  await syncHospitalPaymentMirror(hospitalId, doc)
  return sanitizeGatewayForResponse(doc, { baseUrl })
}

module.exports = {
  isLiveEnvironmentAllowed,
  getOrInitGatewayConfig,
  getGatewayStatusForHospital,
  saveHospitalGatewayConfig,
  rotateHospitalGatewayCredentials,
  testHospitalGatewayConnection,
  setHospitalGatewayEnabled,
  resolveHospitalGatewayCredentials,
  verifyHospitalWebhookSignature,
  superAdminListGateways,
  superAdminSetSuspension,
  sanitizeGatewayForResponse,
  buildWebhookPath,
}

