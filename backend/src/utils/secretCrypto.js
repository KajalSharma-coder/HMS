const crypto = require('node:crypto')

function deriveKey(env = process.env) {
  const raw = String(env.WHATSAPP_CREDENTIAL_KEY || '').trim()
  if (!raw) {
    throw new Error('WHATSAPP_CREDENTIAL_KEY is required to encrypt or decrypt WhatsApp credentials')
  }
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64')
  if (key.length !== 32) {
    throw new Error('WHATSAPP_CREDENTIAL_KEY must decode to exactly 32 bytes (64 hex chars or 32-byte base64)')
  }
  return key
}

function encryptSecret(plaintext, env = process.env) {
  const value = String(plaintext || '').trim()
  if (!value) return ''
  const key = deriveKey(env)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

function decryptSecret(payload, env = process.env) {
  const raw = String(payload || '').trim()
  if (!raw) return ''
  const parts = raw.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted credential format')
  }
  const key = deriveKey(env)
  const iv = Buffer.from(parts[1], 'hex')
  const tag = Buffer.from(parts[2], 'hex')
  const encrypted = Buffer.from(parts[3], 'hex')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}

module.exports = { encryptSecret, decryptSecret }

