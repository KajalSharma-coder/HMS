const crypto = require('node:crypto')

const ENC_MAGIC = Buffer.from('CFBK1') // Careflow Backup Format v1 (AES-256-GCM)
const IV_BYTES = 12
const TAG_BYTES = 16

function resolveEncryptionKey() {
  const raw = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim()
  if (!raw) {
    const err = new Error('Backup encryption key (BACKUP_ENCRYPTION_KEY) is not configured.')
    err.status = 503
    err.code = 'BACKUP_ENCRYPTION_KEY_MISSING'
    throw err
  }
  // Accept 64-char hex or base64 encoding of 32 bytes; otherwise derive SHA-256 deterministically? No — enforce strict 32-byte key!
  let key
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, 'hex')
  } else {
    key = Buffer.from(raw, 'base64')
  }
  if (key.length !== 32) {
    const err = new Error('BACKUP_ENCRYPTION_KEY must decode to exactly 32 bytes (256-bit).')
    err.status = 503
    err.code = 'BACKUP_ENCRYPTION_KEY_INVALID'
    throw err
  }
  const keyId = String(process.env.BACKUP_ENCRYPTION_KEY_ID || crypto.createHash('sha256').update(key).digest('hex').slice(0, 12))
  return { key, keyId, version: 'v1-aes-256-gcm' }
}

function encryptBuffer(plainBuf, keyOverride) {
  const { key, keyId, version } = keyOverride || resolveEncryptionKey()
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()])
  const authTag = cipher.getAuthTag()
  const packed = Buffer.concat([ENC_MAGIC, iv, authTag, ciphertext])
  const sha256 = crypto.createHash('sha256').update(packed).digest('hex')
  return { buffer: packed, sha256, keyId, version, sizeBytes: packed.length }
}

function decryptBuffer(packedBuf, keyOverride) {
  if (!Buffer.isBuffer(packedBuf) || packedBuf.length < ENC_MAGIC.length + IV_BYTES + TAG_BYTES) {
    throw Object.assign(new Error('Encrypted archive is truncated or malformed'), { code: 'BACKUP_CORRUPTED' })
  }
  if (!packedBuf.subarray(0, ENC_MAGIC.length).equals(ENC_MAGIC)) {
    throw Object.assign(new Error('Invalid encrypted archive header'), { code: 'BACKUP_CORRUPTED' })
  }
  const { key } = keyOverride || resolveEncryptionKey()
  const ivStart = ENC_MAGIC.length
  const tagStart = ivStart + IV_BYTES
  const ctStart = tagStart + TAG_BYTES
  const iv = packedBuf.subarray(ivStart, tagStart)
  const authTag = packedBuf.subarray(tagStart, ctStart)
  const ciphertext = packedBuf.subarray(ctStart)
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(authTag)
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } catch {
    throw Object.assign(new Error('Backup authentication failed: archive tampered or wrong encryption key'), { code: 'BACKUP_TAMPERED' })
  }
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

// Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return ''
  const str = String(value)
  if (/^[=+\-@\t\r]/.test(str)) return `'${str}`
  return str
}

function toSafeCsv(rows, columns) {
  const esc = (v) => {
    const safe = sanitizeSpreadsheetCell(v).replace(/"/g, '""')
    return `"${safe}"`
  }
  const header = columns.map(esc).join(',')
  const lines = rows.map((r) => columns.map((c) => esc(r[c])).join(','))
  return [header, ...lines].join('\r\n')
}

function getEncryptionStatus() {
  try {
    const { keyId, version } = resolveEncryptionKey()
    return { configured: true, keyId, version }
  } catch {
    return { configured: false, keyId: '', version: 'v1-aes-256-gcm' }
  }
}

module.exports = {
  resolveEncryptionKey,
  encryptBuffer,
  decryptBuffer,
  sha256Hex,
  sanitizeSpreadsheetCell,
  toSafeCsv,
  getEncryptionStatus,
}

