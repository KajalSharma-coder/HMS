const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const LOCAL_DIR = process.env.FILE_STORAGE_LOCAL_DIR
  ? path.resolve(process.env.FILE_STORAGE_LOCAL_DIR)
  : process.env.RADIOLOGY_STORAGE_DIR
    ? path.resolve(process.env.RADIOLOGY_STORAGE_DIR)
    : path.resolve(__dirname, '../../../.private_radiology_assets')

const DEFAULT_QUOTA_BYTES = 5 * 1024 * 1024 * 1024 // 5 GiB per hospital
const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024 // 15 MiB per file
const MAX_PRESIGN_TTL_SECONDS = 900

const ALLOWED_MODULES = [
  'branding',
  'staff_photo',
  'patient_photo',
  'patient_document',
  'prescription',
  'laboratory',
  'radiology',
  'medical_record',
  'admission_discharge',
  'insurance',
  'billing',
  'hr',
  'other',
]

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/dicom',
])

function isCloudRuntime() {
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').toLowerCase()
  return process.env.NODE_ENV === 'production' || deployEnv === 'staging' || deployEnv === 'production'
}

function getS3Config() {
  const endpoint = String(process.env.FILE_STORAGE_ENDPOINT || process.env.RADIOLOGY_S3_ENDPOINT || '').trim().replace(/\/+$/, '')
  const region = String(process.env.FILE_STORAGE_REGION || process.env.RADIOLOGY_S3_REGION || 'us-east-1').trim()
  const bucket = String(process.env.FILE_STORAGE_BUCKET || process.env.RADIOLOGY_S3_BUCKET || '').trim()
  const accessKeyId = String(process.env.FILE_STORAGE_ACCESS_KEY_ID || process.env.RADIOLOGY_S3_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.FILE_STORAGE_SECRET_ACCESS_KEY || process.env.RADIOLOGY_S3_SECRET_ACCESS_KEY || '').trim()
  const forcePathStyleRaw = process.env.FILE_STORAGE_FORCE_PATH_STYLE ?? process.env.RADIOLOGY_S3_FORCE_PATH_STYLE ?? 'true'
  const forcePathStyle = String(forcePathStyleRaw).toLowerCase() !== 'false'
  const configured = Boolean(bucket && accessKeyId && secretAccessKey)
  return { endpoint, region, bucket, accessKeyId, secretAccessKey, forcePathStyle, configured }
}

function resolveStorageMode() {
  const requested = String(process.env.FILE_STORAGE_PROVIDER || process.env.RADIOLOGY_STORAGE_PROVIDER || '').trim().toLowerCase()
  const s3 = getS3Config()

  if (requested === 's3' || requested === 'r2') {
    if (!s3.configured) {
      const err = new Error('Persistent S3/R2 storage is selected but missing required configuration (FILE_STORAGE_BUCKET, FILE_STORAGE_ACCESS_KEY_ID, FILE_STORAGE_SECRET_ACCESS_KEY).')
      err.status = 503
      err.code = 'STORAGE_NOT_CONFIGURED'
      throw err
    }
    if (requested === 'r2' && !s3.endpoint) {
      const err = new Error('Cloudflare R2 storage requires FILE_STORAGE_ENDPOINT (https://<accountid>.r2.cloudflarestorage.com).')
      err.status = 503
      err.code = 'STORAGE_NOT_CONFIGURED'
      throw err
    }
    return { provider: requested, s3 }
  }

  if (requested === 'local') {
    const allowEphemeral = String(process.env.FILE_STORAGE_ALLOW_EPHEMERAL_LOCAL || process.env.RADIOLOGY_ALLOW_EPHEMERAL_LOCAL || '').toLowerCase() === 'true'
    if (isCloudRuntime() && !allowEphemeral) {
      const err = new Error('Ephemeral local storage is disabled in staging/production. Configure private S3-compatible or Cloudflare R2 object storage.')
      err.status = 503
      err.code = 'STORAGE_NOT_CONFIGURED'
      throw err
    }
    return { provider: 'local', s3 }
  }

  if (s3.configured) return { provider: 's3', s3 }
  if (isCloudRuntime()) {
    const err = new Error('Persistent object storage is not configured for staging/production. Set FILE_STORAGE_PROVIDER=s3 (or r2) and bucket credentials.')
    err.status = 503
    err.code = 'STORAGE_NOT_CONFIGURED'
    throw err
  }
  return { provider: 'local', s3 }
}

function getHospitalQuotaBytes() {
  const raw = Number(process.env.FILE_STORAGE_HOSPITAL_QUOTA_BYTES || process.env.RADIOLOGY_HOSPITAL_QUOTA_BYTES || 0)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_QUOTA_BYTES
}

function sanitizeFilename(name, fallbackExt = 'bin') {
  const base = path.basename(String(name || 'document')).replace(/[^a-zA-Z0-9._-]/g, '_')
  if (!base || base === '.' || base === '..') return `document.${fallbackExt}`
  return base.slice(0, 140)
}

function detectFileSignature(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { mime: 'image/png', ext: 'png' }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' }
  }
  if (buf.length >= 132 && buf.subarray(128, 132).toString('ascii') === 'DICM') {
    return { mime: 'application/dicom', ext: 'dcm' }
  }
  return null
}

function validateUploadBuffer(buf, claimedMime, originalFilename = '') {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw Object.assign(new Error('File payload is empty'), { status: 400 })
  }
  if (buf.length > MAX_FILE_SIZE_BYTES) {
    throw Object.assign(new Error(`File exceeds maximum allowed size (${Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB)`), { status: 413 })
  }
  const normalizedMime = String(claimedMime || '').trim().toLowerCase()
  if (normalizedMime && !ALLOWED_MIME_TYPES.has(normalizedMime)) {
    throw Object.assign(new Error('Unsupported file media type'), { status: 400 })
  }
  const detected = detectFileSignature(buf)
  if (!detected) {
    throw Object.assign(new Error('File content signature is invalid or unsupported (only PDF, PNG, JPEG, WebP, DICOM allowed)'), { status: 400 })
  }
  if (normalizedMime && detected.mime !== normalizedMime) {
    throw Object.assign(new Error('File content signature does not match declared MIME type'), { status: 400 })
  }
  return {
    contentType: detected.mime,
    ext: detected.ext,
    safeFilename: sanitizeFilename(originalFilename, detected.ext),
  }
}

function buildModuleObjectKey(hospitalId, moduleName, entityId, ext) {
  const safeHospital = String(hospitalId).replace(/[^a-zA-Z0-9_-]/g, '')
  const safeModule = ALLOWED_MODULES.includes(moduleName) ? moduleName : 'other'
  const safeEntity = String(entityId || 'general').replace(/[^a-zA-Z0-9_-]/g, '') || 'general'
  const safeExt = String(ext || 'bin').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'bin'
  return `hospitals/${safeHospital}/${safeModule}/${safeEntity}/${crypto.randomUUID()}.${safeExt}`
}

function buildTenantObjectKey(hospitalId, requestId, ext) {
  return buildModuleObjectKey(hospitalId, 'radiology', requestId, ext)
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest()
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

function buildS3Url(s3, objectKey) {
  const encodedKey = objectKey.split('/').map(encodeRfc3986).join('/')
  const base = s3.endpoint || `https://s3.${s3.region}.amazonaws.com`
  const u = new URL(base)
  if (s3.forcePathStyle) {
    return {
      host: u.host,
      canonicalUri: `/${encodeRfc3986(s3.bucket)}/${encodedKey}`,
      url: `${u.origin}/${encodeRfc3986(s3.bucket)}/${encodedKey}`,
    }
  }
  const host = `${s3.bucket}.${u.host}`
  return {
    host,
    canonicalUri: `/${encodedKey}`,
    url: `${u.protocol}//${host}/${encodedKey}`,
  }
}

function signingKey(secret, dateStamp, region, service = 's3') {
  const kDate = hmacSha256(`AWS4${secret}`, dateStamp)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, service)
  return hmacSha256(kService, 'aws4_request')
}

function formatAmzDate(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

function signRequestHeaders(s3, method, canonicalUri, host, payloadHash, extraHeaders = {}, canonicalQuery = '') {
  const { amzDate, dateStamp } = formatAmzDate()
  const headers = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...extraHeaders,
  }
  const sortedKeys = Object.keys(headers).map((k) => k.toLowerCase()).sort()
  const headerMap = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()]))
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headerMap[k]}\n`).join('')
  const signedHeaders = sortedKeys.join(';')
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${dateStamp}/${s3.region}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const signature = crypto.createHmac('sha256', signingKey(s3.secretAccessKey, dateStamp, s3.region)).update(stringToSign).digest('hex')
  headerMap.authorization = `AWS4-HMAC-SHA256 Credential=${s3.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  delete headerMap.host
  return headerMap
}

function createPresignedGetUrl(s3, objectKey, ttlSeconds = 300) {
  const expires = Math.min(Math.max(Math.floor(Number(ttlSeconds) || 300), 30), MAX_PRESIGN_TTL_SECONDS)
  const { amzDate, dateStamp } = formatAmzDate()
  const { host, canonicalUri, url } = buildS3Url(s3, objectKey)
  const scope = `${dateStamp}/${s3.region}/s3/aws4_request`
  const params = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${s3.accessKeyId}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'host'],
  ].sort((a, b) => a[0].localeCompare(b[0]))
  const canonicalQuery = params.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join('&')
  const canonicalRequest = ['GET', canonicalUri, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const signature = crypto.createHmac('sha256', signingKey(s3.secretAccessKey, dateStamp, s3.region)).update(stringToSign).digest('hex')
  return { url: `${url}?${canonicalQuery}&X-Amz-Signature=${signature}`, expiresInSeconds: expires }
}

function localPathForKey(hospitalId, storageKey) {
  const safeHospital = String(hospitalId).replace(/[^a-zA-Z0-9_-]/g, '')
  const safeBase = path.basename(String(storageKey))
  if (!safeHospital || !safeBase || safeBase === '.' || safeBase === '..') {
    throw Object.assign(new Error('Invalid storage path'), { status: 400 })
  }
  const resolved = path.resolve(LOCAL_DIR, safeHospital, safeBase)
  const expectedPrefix = path.resolve(LOCAL_DIR, safeHospital) + path.sep
  if (!resolved.startsWith(expectedPrefix)) {
    throw Object.assign(new Error('Invalid storage path traversal'), { status: 400 })
  }
  return resolved
}

async function putObject({ hospitalId, storageKey, buffer, contentType, sha256 }) {
  const mode = resolveStorageMode()
  if (mode.provider === 'local') {
    const dir = path.resolve(LOCAL_DIR, String(hospitalId).replace(/[^a-zA-Z0-9_-]/g, ''))
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(localPathForKey(hospitalId, storageKey), buffer)
    return { provider: 'local', bucket: '' }
  }
  const { host, canonicalUri, url } = buildS3Url(mode.s3, storageKey)
  const headers = signRequestHeaders(mode.s3, 'PUT', canonicalUri, host, sha256, {
    'content-type': contentType,
    'content-length': String(buffer.length),
  })
  const resp = await fetch(url, { method: 'PUT', headers, body: buffer, signal: AbortSignal.timeout(20000) })
  if (!resp.ok) {
    const err = new Error(`Object storage upload failed (HTTP ${resp.status})`)
    err.status = 502
    throw err
  }
  return { provider: mode.provider, bucket: mode.s3.bucket }
}

async function getObjectStream({ hospitalId, storageKey, storageProvider, expectedSha256 }) {
  if (storageProvider === 's3' || storageProvider === 'r2') {
    const s3 = getS3Config()
    if (!s3.configured) {
      const err = new Error('S3/R2 storage credentials are not configured to read this asset')
      err.status = 503
      throw err
    }
    const { host, canonicalUri, url } = buildS3Url(s3, storageKey)
    const headers = signRequestHeaders(s3, 'GET', canonicalUri, host, 'UNSIGNED-PAYLOAD')
    const resp = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(20000) })
    if (resp.status === 404) return null
    if (!resp.ok) throw Object.assign(new Error(`Object storage read failed (HTTP ${resp.status})`), { status: 502 })
    const buf = Buffer.from(await resp.arrayBuffer())
    if (expectedSha256 && sha256Hex(buf) !== expectedSha256) {
      throw Object.assign(new Error('Stored object failed SHA-256 integrity check'), { status: 500 })
    }
    return { buffer: buf }
  }

  const fullPath = localPathForKey(hospitalId, storageKey)
  if (!fs.existsSync(fullPath)) return null
  const buf = fs.readFileSync(fullPath)
  if (expectedSha256 && sha256Hex(buf) !== expectedSha256) {
    throw Object.assign(new Error('Stored object failed SHA-256 integrity check'), { status: 500 })
  }
  return { buffer: buf }
}

async function deleteObject({ hospitalId, storageKey, storageProvider }) {
  if (storageProvider === 's3' || storageProvider === 'r2') {
    const s3 = getS3Config()
    if (!s3.configured) return false
    const { host, canonicalUri, url } = buildS3Url(s3, storageKey)
    const headers = signRequestHeaders(s3, 'DELETE', canonicalUri, host, sha256Hex(''))
    const resp = await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) })
    return resp.ok || resp.status === 404
  }
  const fullPath = localPathForKey(hospitalId, storageKey)
  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath)
  return true
}

function getStorageStatus() {
  const s3 = getS3Config()
  const cloud = isCloudRuntime()
  const requested = String(process.env.FILE_STORAGE_PROVIDER || process.env.RADIOLOGY_STORAGE_PROVIDER || '').trim().toLowerCase() || (s3.configured ? 's3' : 'local')
  let ready = false
  let errorReason = ''
  try {
    resolveStorageMode()
    ready = true
  } catch (err) {
    ready = false
    errorReason = err.message
  }
  return {
    provider: requested,
    ready,
    uploadAvailable: ready,
    cloudRuntime: cloud,
    s3Configured: s3.configured,
    bucketConfigured: Boolean(s3.bucket),
    quotaBytesPerHospital: getHospitalQuotaBytes(),
    maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
    errorReason,
  }
}

module.exports = {
  ALLOWED_MODULES,
  MAX_FILE_SIZE_BYTES,
  isCloudRuntime,
  resolveStorageMode,
  getS3Config,
  getHospitalQuotaBytes,
  sanitizeFilename,
  detectFileSignature,
  validateUploadBuffer,
  buildModuleObjectKey,
  buildTenantObjectKey,
  buildS3Url,
  signRequestHeaders,
  createPresignedGetUrl,
  putObject,
  getObjectStream,
  deleteObject,
  getStorageStatus,
  sha256Hex,
  LOCAL_DIR,
}

