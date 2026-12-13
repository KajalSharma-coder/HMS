const crypto = require('node:crypto')
const net = require('node:net')
const webpush = require('web-push')
const PushSubscription = require('../models/PushSubscription')
const { safeFailure, mockSendResult } = require('./notificationProviders')

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /\.localhost$/i,
]

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function isPrivateIpv6(ip) {
  const normalized = ip.toLowerCase()
  return (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80:') ||
    normalized.startsWith('::ffff:127.') ||
    normalized.startsWith('::ffff:10.') ||
    normalized.startsWith('::ffff:192.168.')
  )
}

function validatePushEndpoint(rawEndpoint) {
  if (typeof rawEndpoint !== 'string' || rawEndpoint.length < 12 || rawEndpoint.length > 1000) {
    throw new Error('Invalid push subscription endpoint')
  }
  let parsed
  try {
    parsed = new URL(rawEndpoint)
  } catch {
    throw new Error('Invalid push subscription URL')
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Push subscription endpoint must use HTTPS')
  }
  if (parsed.username || parsed.password) {
    throw new Error('Push subscription endpoint must not contain credentials')
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!host || BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    throw new Error('Push subscription host is not allowed')
  }
  const ipVer = net.isIP(host)
  if (ipVer === 4 && isPrivateIpv4(host)) {
    throw new Error('Private IPv4 push endpoints are not allowed')
  }
  if (ipVer === 6 && isPrivateIpv6(host)) {
    throw new Error('Private IPv6 push endpoints are not allowed')
  }
  return parsed.toString()
}

function hashEndpoint(endpoint) {
  return crypto.createHash('sha256').update(String(endpoint)).digest('hex')
}

function isPushEnabled() {
  return (
    process.env.PUSH_NOTIFICATIONS_ENABLED === 'true' &&
    Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT)
  )
}

function getPublicVapidKey() {
  return isPushEnabled() ? String(process.env.VAPID_PUBLIC_KEY) : ''
}

function isLivePushDelivery() {
  return (
    isPushEnabled() &&
    process.env.NOTIFICATION_DELIVERY_MODE === 'live' &&
    process.env.HMS_DEMO_MODE !== 'true' &&
    process.env.NODE_ENV !== 'test' &&
    !process.env.NODE_TEST_CONTEXT
  )
}

function inferDeviceLabel(userAgent = '', explicitLabel = '') {
  if (explicitLabel && typeof explicitLabel === 'string') return explicitLabel.trim().slice(0, 120)
  const ua = String(userAgent || '')
  if (/iphone|ipad/i.test(ua)) return 'iPhone / iPad'
  if (/android/i.test(ua)) return 'Android Browser'
  if (/edg\//i.test(ua)) return 'Microsoft Edge'
  if (/chrome/i.test(ua)) return 'Chrome Browser'
  if (/firefox/i.test(ua)) return 'Firefox Browser'
  if (/safari/i.test(ua)) return 'Safari Browser'
  return 'Web Browser'
}

async function registerPushSubscription({
  hospitalId,
  subjectType,
  patientId = null,
  staffUserId = null,
  subscription,
  deviceLabel = '',
  userAgent = '',
}) {
  if (!hospitalId || !['patient', 'staff'].includes(subjectType)) {
    throw new Error('Invalid subscription scope')
  }
  const endpoint = validatePushEndpoint(subscription?.endpoint)
  const p256dh = String(subscription?.keys?.p256dh || '').trim()
  const auth = String(subscription?.keys?.auth || '').trim()
  if (p256dh.length < 16 || auth.length < 8) {
    throw new Error('Invalid push subscription keys')
  }
  const endpointHash = hashEndpoint(endpoint)

  // Deactivate any previous binding on another account sharing this browser/device
  const conflictFilter = { endpointHash, isActive: true }
  if (subjectType === 'patient') {
    conflictFilter.$or = [{ subjectType: 'staff' }, { patient: { $ne: patientId } }]
  } else {
    conflictFilter.$or = [{ subjectType: 'patient' }, { staffUser: { $ne: staffUserId } }]
  }
  await PushSubscription.updateMany(conflictFilter, {
    $set: { isActive: false, revokedAt: new Date(), revokedReason: 'account_switch' },
  })

  const ownerFilter =
    subjectType === 'patient'
      ? { hospital: hospitalId, subjectType: 'patient', patient: patientId, endpointHash }
      : { hospital: hospitalId, subjectType: 'staff', staffUser: staffUserId, endpointHash }

  return PushSubscription.findOneAndUpdate(
    ownerFilter,
    {
      $set: {
        hospital: hospitalId,
        subjectType,
        patient: subjectType === 'patient' ? patientId : null,
        staffUser: subjectType === 'staff' ? staffUserId : null,
        endpoint,
        endpointHash,
        keys: { p256dh, auth },
        deviceLabel: inferDeviceLabel(userAgent, deviceLabel),
        userAgent: String(userAgent || '').slice(0, 240),
        isActive: true,
        revokedAt: null,
        revokedReason: '',
        lastUsedAt: new Date(),
      },
    },
    { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
  )
}

async function revokePushSubscription({
  hospitalId,
  subjectType,
  patientId = null,
  staffUserId = null,
  endpoint = '',
  subscriptionId = '',
  reason = 'user_disabled',
}) {
  const filter = { hospital: hospitalId, subjectType, isActive: true }
  if (subjectType === 'patient') filter.patient = patientId
  else filter.staffUser = staffUserId
  if (subscriptionId) filter._id = subscriptionId
  else if (endpoint) filter.endpointHash = hashEndpoint(endpoint)

  return PushSubscription.updateMany(filter, {
    $set: { isActive: false, revokedAt: new Date(), revokedReason: reason },
  })
}

async function revokeAllSubscriptionsForSubject({ subjectType, patientId = null, staffUserId = null, reason = 'logout' }) {
  const filter = { subjectType, isActive: true }
  if (subjectType === 'patient' && patientId) filter.patient = patientId
  else if (subjectType === 'staff' && staffUserId) filter.staffUser = staffUserId
  else return { modifiedCount: 0 }

  return PushSubscription.updateMany(filter, {
    $set: { isActive: false, revokedAt: new Date(), revokedReason: reason },
  })
}

let customTransport = null
function setPushTransportForTest(fn) {
  customTransport = typeof fn === 'function' ? fn : null
}

async function sendWebPushNotification({
  hospitalId,
  subjectType,
  patientId = null,
  staffUserId = null,
  payload,
}) {
  const ownerFilter = { hospital: hospitalId, subjectType, isActive: true }
  if (subjectType === 'patient') ownerFilter.patient = patientId
  else ownerFilter.staffUser = staffUserId

  const subs = await PushSubscription.find(ownerFilter).select('+endpoint +keys.p256dh +keys.auth').limit(10)
  if (!subs.length) {
    throw Object.assign(new Error('No active push subscriptions for recipient'), { permanent: true })
  }

  if (!isLivePushDelivery() && !customTransport) {
    return mockSendResult('webpush_mock')
  }

  if (!customTransport) {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT,
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY
    )
  }

  const bodyJson = JSON.stringify(payload)
  let deliveredCount = 0
  let lastError = null

  for (const sub of subs) {
    const pushSub = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }
    try {
      if (customTransport) {
        await customTransport(pushSub, bodyJson)
      } else {
        await webpush.sendNotification(pushSub, bodyJson, { TTL: 3600 })
      }
      deliveredCount += 1
      sub.lastUsedAt = new Date()
      await sub.save()
    } catch (err) {
      const code = Number(err?.statusCode || err?.status || 0)
      if (code === 404 || code === 410) {
        sub.isActive = false
        sub.revokedAt = new Date()
        sub.revokedReason = `expired_${code}`
        await sub.save()
      }
      lastError = err
    }
  }

  if (deliveredCount > 0) {
    return {
      id: `push_${Date.now()}_${deliveredCount}`,
      provider: customTransport ? 'webpush_test' : 'webpush',
      deliveredCount,
    }
  }

  const code = Number(lastError?.statusCode || lastError?.status || 0)
  const permanent = code === 400 || code === 401 || code === 403 || code === 404 || code === 410
  throw Object.assign(new Error(safeFailure(lastError) || 'Web push delivery failed'), { permanent })
}

module.exports = {
  validatePushEndpoint,
  hashEndpoint,
  isPushEnabled,
  getPublicVapidKey,
  registerPushSubscription,
  revokePushSubscription,
  revokeAllSubscriptionsForSubject,
  sendWebPushNotification,
  setPushTransportForTest,
}

