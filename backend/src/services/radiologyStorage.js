const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const LOCAL_DIR = process.env.RADIOLOGY_STORAGE_DIR
  ? path.resolve(process.env.RADIOLOGY_STORAGE_DIR)
  : path.resolve(__dirname, '../../../.private_radiology_assets')

const DEFAULT_QUOTA_BYTES = 5 * 1024 * 1024 * 1024 // 5 GiB per hospital
const MAX_PRESIGN_TTL_SECONDS = 900

function isCloudRuntime() {
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').toLowerCase()
  return process.env.NODE_ENV === 'production' || deployEnv === 'staging' || deployEnv === 'production'
}

function getS3Config() {
  const endpoint = String(process.env.RADIOLOGY_S3_ENDPOINT || '').trim().replace(/\/+$/, '')
  const region = String(process.env.RADIOLOGY_S3_REGION || 'us-east-1').trim()
  const bucket = String(process.env.RADIOLOGY_S3_BUCKET || '').trim()
  const accessKeyId = String(process.env.RADIOLOGY_S3_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.RADIOLOGY_S3_SECRET_ACCESS_KEY || '').trim()
  const forcePathStyle = String(process.env.RADIOLOGY_S3_FORCE_PATH_STYLE || 'true').toLowerCase() !== 'false'
  const configured = Boolean(bucket && accessKeyId && secretAccessKey)
  return { endpoint, region, bucket, accessKeyId, secretAccessKey, forcePathStyle, configured }
}

function resolveStorageMode() {
  const requested = String(process.env.RADIOLOGY_STORAGE_PROVIDER || '').trim().toLowerCase()
  const s3 = getS3Config()

  if (requested === 's3') {
    if (!s3.configured) {
      const err = new Error('Persistent S3 radiology storage is selected but missing required configuration (RADIOLOGY_S3_BUCKET, RADIOLOGY_S3_ACCESS_KEY_ID, RADIOLOGY_S3_SECRET_ACCESS_KEY).')
      err.status = 503
      err.code = 'STORAGE_NOT_CONFIGURED'
      throw err
    }
    return { provider: 's3', s3 }
  }

  if (requested === 'local') {
    if (isCloudRuntime() && String(process.env.RADIOLOGY_ALLOW_EPHEMERAL_LOCAL || '').toLowerCase() !== 'true') {
      const err = new Error('Ephemeral local radiology storage is disabled in staging/production. Configure private S3-compatible object storage.')
      err.status = 503
      err.code = 'STORAGE_NOT_CONFIGURED'
      throw err
    }
    return { provider: 'local', s3 }
  }

  // Unspecified provider: use S3 if configured; otherwise fail closed in cloud runtimes.
  if (s3.configured) return { provider: 's3', s3 }
  if (isCloudRuntime()) {
    const err = new Error('Persistent radiology object storage is not configured for staging/production. Set RADIOLOGY_STORAGE_PROVIDER=s3 and bucket credentials.')
    err.status = 503
    err.code = 'STORAGE_NOT_CONFIGURED'
    throw err
  }
  return { provider: 'local', s3 }
}

function getHospitalQuotaBytes() {
  const raw = Number(process.env.RADIOLOGY_HOSPITAL_QUOTA_BYTES || 0)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_QUOTA_BYTES
}

function buildTenantObjectKey(hospitalId, requestId, ext) {
  const safeHospital = String(hospitalId).replace(/[^a-zA-Z0-9_-]/g, '')
  const safeReq = String(requestId).replace(/[^a-zA-Z0-9_-]/g, '')
  const safeExt = String(ext).replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
  return `hospitals/${safeHospital}/radiology/${safeReq}/${crypto.randomUUID()}.${safeExt}`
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

function signRequestHeaders(s3, method, canonicalUri, host, payloadHash, extraHeaders = {}) {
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
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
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
  const safeBase = path.basename(storageKey)
  return path.join(LOCAL_DIR, String(hospitalId), safeBase)
}

async function putObject({ hospitalId, storageKey, buffer, contentType, sha256 }) {
  const mode = resolveStorageMode()
  if (mode.provider === 'local') {
    const dir = path.join(LOCAL_DIR, String(hospitalId))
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
  return { provider: 's3', bucket: mode.s3.bucket }
}

async function getObjectStream({ hospitalId, storageKey, storageProvider, expectedSha256 }) {
  if (storageProvider === 's3') {
    const s3 = getS3Config()
    if (!s3.configured) {
      const err = new Error('S3 storage credentials are not configured to read this asset')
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
      throw Object.assign(new Error('Stored radiology image failed SHA-256 integrity check'), { status: 500 })
    }
    return { buffer: buf }
  }

  const fullPath = localPathForKey(hospitalId, storageKey)
  if (!fs.existsSync(fullPath)) return null
  const buf = fs.readFileSync(fullPath)
  if (expectedSha256 && sha256Hex(buf) !== expectedSha256) {
    throw Object.assign(new Error('Stored radiology image failed SHA-256 integrity check'), { status: 500 })
  }
  return { buffer: buf }
}

async function deleteObject({ hospitalId, storageKey, storageProvider }) {
  if (storageProvider === 's3') {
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
  const requested = String(process.env.RADIOLOGY_STORAGE_PROVIDER || '').trim().toLowerCase() || (s3.configured ? 's3' : 'local')
  const ready = requested === 's3' ? s3.configured : !cloud
  return {
    provider: requested,
    ready,
    cloudRuntime: cloud,
    s3Configured: s3.configured,
    bucketConfigured: Boolean(s3.bucket),
    quotaBytesPerHospital: getHospitalQuotaBytes(),
  }
}

module.exports = {
  resolveStorageMode,
  getS3Config,
  getHospitalQuotaBytes,
  buildTenantObjectKey,
  createPresignedGetUrl,
  putObject,
  getObjectStream,
  deleteObject,
  getStorageStatus,
  sha256Hex,
  LOCAL_DIR,
}

