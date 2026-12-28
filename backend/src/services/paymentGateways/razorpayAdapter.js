const crypto = require('node:crypto')

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1'

function basicAuth(keyId, keySecret) {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`
}

function validateCredentials({ keyId, keySecret, webhookSecret, mode = 'test' }) {
  const errors = []
  const cleanKeyId = String(keyId || '').trim()
  const expectedPrefix = mode === 'live' ? 'rzp_live_' : 'rzp_test_'
  if (!cleanKeyId) {
    errors.push('Razorpay Key ID is required')
  } else if (!cleanKeyId.startsWith(expectedPrefix)) {
    errors.push(`Razorpay ${mode} Key ID must start with ${expectedPrefix}`)
  }
  if (keySecret !== undefined && keySecret !== null && String(keySecret).trim() === '') {
    errors.push('Razorpay Key Secret cannot be blank')
  }
  if (webhookSecret !== undefined && webhookSecret !== null && String(webhookSecret).trim() === '') {
    errors.push('Razorpay Webhook Secret cannot be blank')
  }
  return errors
}

async function testConnection({ keyId, keySecret }) {
  if (!keyId || !keySecret) {
    return { ok: false, message: 'Razorpay Key ID and Key Secret are required', httpStatus: 400 }
  }
  try {
    const response = await fetch(`${RAZORPAY_API_BASE}/orders?count=1`, {
      method: 'GET',
      headers: { Authorization: basicAuth(keyId, keySecret) },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok) {
      return { ok: true, message: 'Connected to Razorpay successfully', httpStatus: response.status }
    }
    const body = await response.json().catch(() => ({}))
    const desc = body?.error?.description || (response.status === 401 ? 'Invalid Razorpay Key ID or Key Secret' : 'Razorpay rejected credentials')
    return { ok: false, message: String(desc).slice(0, 200), httpStatus: response.status }
  } catch (error) {
    return { ok: false, message: `Could not reach Razorpay API: ${String(error.message || 'timeout').slice(0, 120)}`, httpStatus: 502 }
  }
}

async function createOrder({ keyId, keySecret }, { amountPaise, currency = 'INR', receipt, notes = {} }) {
  if (!keyId || !keySecret) {
    throw Object.assign(new Error('Hospital Razorpay credentials are not configured'), { status: 400 })
  }
  const response = await fetch(`${RAZORPAY_API_BASE}/orders`, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(keyId, keySecret),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency,
      receipt,
      notes,
    }),
    signal: AbortSignal.timeout(12000),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data?.id) {
    const errDesc = data?.error?.description || 'Failed to create Razorpay order'
    throw Object.assign(new Error(String(errDesc).slice(0, 200)), { status: response.status >= 400 ? response.status : 502 })
  }
  return {
    orderId: data.id,
    amountPaise: data.amount,
    currency: data.currency,
    raw: data,
  }
}

function verifyCheckoutSignature({ keySecret }, { orderId, paymentId, signature }) {
  if (!keySecret || !orderId || !paymentId || !signature) return false
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest()
  let supplied
  try {
    supplied = Buffer.from(String(signature), 'hex')
  } catch {
    return false
  }
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)
}

async function fetchPaymentStatus({ keyId, keySecret }, { paymentId }) {
  if (!keyId || !keySecret) {
    throw Object.assign(new Error('Hospital Razorpay credentials are not configured'), { status: 503 })
  }
  const response = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: basicAuth(keyId, keySecret) },
    signal: AbortSignal.timeout(10000),
  })
  const remote = await response.json().catch(() => ({}))
  return { ok: response.ok, statusCode: response.status, remote }
}

async function fetchOrderPayments({ keyId, keySecret }, { orderId }) {
  if (!keyId || !keySecret) {
    throw Object.assign(new Error('Hospital Razorpay credentials are not configured'), { status: 503 })
  }
  const response = await fetch(`${RAZORPAY_API_BASE}/orders/${encodeURIComponent(orderId)}/payments`, {
    headers: { Authorization: basicAuth(keyId, keySecret) },
    signal: AbortSignal.timeout(10000),
  })
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok, statusCode: response.status, items: Array.isArray(data?.items) ? data.items : [] }
}

async function verifyPayment({ keyId, keySecret }, { orderId, paymentId, signature }) {
  if (!verifyCheckoutSignature({ keySecret }, { orderId, paymentId, signature })) {
    return { valid: false, reason: 'invalid_signature' }
  }
  const fetched = await fetchPaymentStatus({ keyId, keySecret }, { paymentId })
  if (!fetched.ok) {
    return { valid: false, reason: 'gateway_fetch_failed', remote: fetched.remote }
  }
  const remote = fetched.remote
  return {
    valid: true,
    remote,
    status: remote.status,
    orderId: remote.order_id,
    amountPaise: remote.amount,
    currency: remote.currency,
    method: remote.method || '',
    feePaise: Number(remote.fee || 0),
    taxPaise: Number(remote.tax || 0),
  }
}

function verifyWebhook({ webhookSecret }, { rawBody, signature }) {
  if (!webhookSecret || !Buffer.isBuffer(rawBody) || !signature) return false
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest()
  let supplied
  try {
    supplied = Buffer.from(String(signature), 'hex')
  } catch {
    return false
  }
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)
}

async function fetchRefundStatus({ keyId, keySecret }, { gatewayPaymentId }) {
  const response = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(gatewayPaymentId)}/refunds`, {
    headers: { Authorization: basicAuth(keyId, keySecret) },
    signal: AbortSignal.timeout(8000),
  })
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok, statusCode: response.status, items: Array.isArray(data?.items) ? data.items : [] }
}

async function createRefund({ keyId, keySecret }, { gatewayPaymentId, amountPaise, receipt, notes = {} }) {
  const response = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(gatewayPaymentId)}/refund`, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(keyId, keySecret),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      receipt,
      notes,
    }),
    signal: AbortSignal.timeout(12000),
  })
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok, statusCode: response.status, data }
}

module.exports = {
  provider: 'razorpay',
  displayName: 'Razorpay',
  validateCredentials,
  testConnection,
  createOrder,
  verifyCheckoutSignature,
  fetchPaymentStatus,
  fetchOrderPayments,
  verifyPayment,
  verifyWebhook,
  fetchRefundStatus,
  createRefund,
}

