const crypto = require('node:crypto')

const PREFIX = 'gwv1'
let cachedTestKey = null

function parseKeyMaterial(raw) {
  const value = String(raw || '').trim()
  if (!value) return null
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    return Buffer.from(value, 'hex')
  }
  const b64 = Buffer.from(value, 'base64')
  if (b64.length === 32) {
    return b64
  }
  return null
}

function isStrictEnvironment() {
  const nodeEnv = String(process.env.NODE_ENV || '').toLowerCase()
  const appEnv = String(process.env.APP_ENV || '').toLowerCase()
  return nodeEnv === 'production' || nodeEnv === 'staging' || appEnv === 'staging' || process.env.RENDER === 'true'
}

function resolveGatewayMasterKey() {
  const configured = parseKeyMaterial(process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY)
  if (configured) return configured

  if (process.env.PAYMENT_GATEWAY_CREDENTIAL_KEY && !configured) {
    throw Object.assign(
      new Error('PAYMENT_GATEWAY_CREDENTIAL_KEY must be a valid 32-byte hex (64 chars) or base64 key'),
      { status: 500, code: 'PAYMENT_GATEWAY_KEY_INVALID' }
    )
  }

  if (isStrictEnvironment()) {
    throw Object.assign(
      new Error('PAYMENT_GATEWAY_CREDENTIAL_KEY is required in staging and production'),
      { status: 500, code: 'PAYMENT_GATEWAY_KEY_MISSING' }
    )
  }

  // Isolated local development/test fallback only (never used in staging/production)
  if (!cachedTestKey) {
    const seed = process.env.JWT_SECRET || 'careflow-local-dev-gateway-key-seed'
    cachedTestKey = crypto.createHash('sha256').update(`careflow-gw:${seed}`).digest()
  }
  return cachedTestKey
}

function buildAad({ hospitalId, provider, mode, keyVersion }) {
  const hid = String(hospitalId?._id || hospitalId)
  return Buffer.from(
    `${hid}|${String(provider)}|${String(mode)}|v${Number(keyVersion || 1)}`,
    'utf8'
  )
}

function encryptGatewaySecret(plaintext, context) {
  const raw = String(plaintext || '')
  if (!raw) return ''
  const key = resolveGatewayMasterKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(buildAad(context))
  const ct = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
}

function decryptGatewaySecret(envelope, context) {
  if (!envelope) return ''
  const str = String(envelope)
  const parts = str.split(':')
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw Object.assign(new Error('Invalid encrypted gateway credential envelope'), {
      status: 500,
      code: 'PAYMENT_GATEWAY_DECRYPT_FAILED',
    })
  }
  const key = resolveGatewayMasterKey()
  const iv = Buffer.from(parts[1], 'base64')
  const tag = Buffer.from(parts[2], 'base64')
  const ct = Buffer.from(parts[3], 'base64')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAAD(buildAad(context))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
}

function maskSecret(value) {
  const str = String(value || '').trim()
  if (!str) return ''
  if (str.length <= 4) return '****'
  if (str.length <= 8) return `${str.slice(0, 2)}****${str.slice(-2)}`
  return `${str.slice(0, 6)}****${str.slice(-4)}`
}

module.exports = {
  encryptGatewaySecret,
  decryptGatewaySecret,
  maskSecret,
  resolveGatewayMasterKey,
  isStrictEnvironment,
}

