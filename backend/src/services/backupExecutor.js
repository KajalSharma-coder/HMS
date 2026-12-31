const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { execFileSync, spawn } = require('node:child_process')
const zlib = require('node:zlib')
const mongoose = require('mongoose')
const { BackupJob, BackupSchedule, RestoreVerification } = require('../models/Backup')
const SchedulerLock = require('../models/SchedulerLock')
const PROCESS_BOOT_TIME = new Date()
const {
  encryptFileToFile,
  decryptFileToFile,
  sha256File,
  sha256Hex,
  buildZipArchive,
} = require('./backupCrypto')
const { nextIdentifier } = require('./sequence')
const { isCloudRuntime, getS3Config, getObjectStream, buildS3Url, signRequestHeaders } = require('./persistentStorage')

const DEFAULT_BACKUP_DIR = process.env.BACKUP_LOCAL_DIR
  ? path.resolve(process.env.BACKUP_LOCAL_DIR)
  : path.resolve(__dirname, '../../../.private_backups')

const REPO_ROOT = path.resolve(__dirname, '../../..')

function resolveTimeoutMs(envName, fallbackMs) {
  const n = Number(process.env[envName] || 0)
  return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : fallbackMs
}

function getBackupS3Config() {
  const dedicatedBucket = String(process.env.BACKUP_S3_BUCKET || '').trim()
  const dedicatedKey = String(process.env.BACKUP_S3_ACCESS_KEY_ID || '').trim()
  const dedicatedSecret = String(process.env.BACKUP_S3_SECRET_ACCESS_KEY || '').trim()
  if (dedicatedBucket || dedicatedKey || dedicatedSecret) {
    const endpoint = String(process.env.BACKUP_S3_ENDPOINT || '').trim().replace(/\/+$/, '')
    const region = String(process.env.BACKUP_S3_REGION || 'us-east-1').trim()
    const forcePathStyle = String(process.env.BACKUP_S3_FORCE_PATH_STYLE ?? 'true').toLowerCase() !== 'false'
    return {
      endpoint,
      region,
      bucket: dedicatedBucket,
      accessKeyId: dedicatedKey,
      secretAccessKey: dedicatedSecret,
      forcePathStyle,
      configured: Boolean(dedicatedBucket && dedicatedKey && dedicatedSecret),
      dedicated: true,
    }
  }
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  if (deployEnv === 'production') {
    // Production MUST use dedicated BACKUP_S3_* credentials; never fall back to FILE_STORAGE_*
    return {
      endpoint: '',
      region: 'us-east-1',
      bucket: '',
      accessKeyId: '',
      secretAccessKey: '',
      forcePathStyle: true,
      configured: false,
      dedicated: false,
    }
  }
  return { ...getS3Config(), dedicated: false }
}

function resolveBackupStorageMode() {
  const requested = String(process.env.BACKUP_STORAGE_PROVIDER || '').trim().toLowerCase()
  const s3 = getBackupS3Config()

  if (requested === 's3' || requested === 'r2' || requested === 's3_private' || requested === 'r2_private') {
    if (!s3.configured) {
      throw Object.assign(
        new Error('Persistent S3/R2 backup storage is selected but missing BACKUP_S3_BUCKET/BACKUP_S3_ACCESS_KEY_ID/BACKUP_S3_SECRET_ACCESS_KEY (or FILE_STORAGE_*).'),
        { status: 503, code: 'BACKUP_STORAGE_NOT_CONFIGURED' }
      )
    }
    const isR2 = requested === 'r2' || requested === 'r2_private'
    if (isR2 && !s3.endpoint) {
      throw Object.assign(new Error('Cloudflare R2 backup storage requires BACKUP_S3_ENDPOINT.'), { status: 503, code: 'BACKUP_STORAGE_NOT_CONFIGURED' })
    }
    return { provider: isR2 ? 'r2_private' : 's3_private', s3 }
  }

  if (requested === 'local' || requested === 'local_operator') {
    const allowEphemeral = String(process.env.BACKUP_ALLOW_EPHEMERAL_LOCAL || '').toLowerCase() === 'true'
    if (isCloudRuntime() && !allowEphemeral) {
      throw Object.assign(
        new Error('Ephemeral local backup storage is disabled in staging/production. Configure private S3-compatible or Cloudflare R2 backup storage.'),
        { status: 503, code: 'BACKUP_STORAGE_NOT_CONFIGURED' }
      )
    }
    return { provider: 'local_operator', s3 }
  }

  if (s3.configured) {
    return { provider: s3.endpoint && s3.endpoint.includes('r2.cloudflarestorage.com') ? 'r2_private' : 's3_private', s3 }
  }

  if (isCloudRuntime()) {
    throw Object.assign(
      new Error('Persistent backup object storage is not configured for staging/production. Set BACKUP_STORAGE_PROVIDER=s3 (or r2) and bucket credentials.'),
      { status: 503, code: 'BACKUP_STORAGE_NOT_CONFIGURED' }
    )
  }

  return { provider: 'local_operator', s3 }
}

async function uploadBackupFile({ mode, environment, fileName, filePath, sha256, sizeBytes, backupDir }) {
  if (mode.provider === 's3_private' || mode.provider === 'r2_private') {
    const storageKey = `backups/${environment}/${fileName}`
    const { host, canonicalUri, url } = buildS3Url(mode.s3, storageKey)
    const headers = signRequestHeaders(mode.s3, 'PUT', canonicalUri, host, sha256, {
      'content-type': 'application/octet-stream',
      'content-length': String(sizeBytes),
    })
    const uploadTimeoutMs = resolveTimeoutMs('BACKUP_UPLOAD_TIMEOUT_MS', 180_000)
    const bodyStream = fs.createReadStream(filePath)
    try {
      const resp = await fetch(url, {
        method: 'PUT',
        headers,
        body: bodyStream,
        duplex: 'half',
        signal: AbortSignal.timeout(uploadTimeoutMs),
      })
      if (!resp.ok) {
        throw Object.assign(new Error(`Backup object storage upload failed (HTTP ${resp.status})`), { status: 502, code: 'BACKUP_UPLOAD_FAILED' })
      }
      return { storageProvider: mode.provider, storageBucket: mode.s3.bucket, storageRef: storageKey }
    } finally {
      bodyStream.destroy()
    }
  }

  const safeDir = path.resolve(backupDir)
  fs.mkdirSync(safeDir, { recursive: true })
  const encPath = path.resolve(safeDir, fileName)
  fs.copyFileSync(filePath, encPath)
  const diskHash = await sha256File(encPath)
  if (diskHash !== sha256) {
    throw Object.assign(new Error('Encrypted archive post-write SHA-256 verification failed'), { status: 500 })
  }
  return { storageProvider: 'local_operator', storageBucket: '', storageRef: fileName }
}

async function downloadBackupToFile({ storageProvider, storageRef }, destPath, { backupDir = DEFAULT_BACKUP_DIR } = {}) {
  if (storageProvider === 's3_private' || storageProvider === 'r2_private') {
    const s3 = getBackupS3Config()
    if (!s3.configured) {
      throw Object.assign(new Error('Backup S3/R2 storage credentials are not configured to read this archive'), { status: 503, code: 'BACKUP_STORAGE_NOT_CONFIGURED' })
    }
    const { host, canonicalUri, url } = buildS3Url(s3, storageRef)
    const headers = signRequestHeaders(s3, 'GET', canonicalUri, host, 'UNSIGNED-PAYLOAD')
    const downloadTimeoutMs = resolveTimeoutMs('BACKUP_DOWNLOAD_TIMEOUT_MS', 180_000)
    const resp = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(downloadTimeoutMs) })
    if (resp.status === 404) throw Object.assign(new Error('Encrypted backup archive not found in object storage'), { status: 404 })
    if (!resp.ok) throw Object.assign(new Error(`Backup object storage read failed (HTTP ${resp.status})`), { status: 502 })
    if (!resp.body) throw Object.assign(new Error('Backup object storage returned empty body'), { status: 502 })
    await pipeline(Readable.fromWeb(resp.body), fs.createWriteStream(destPath))
    return destPath
  }

  const safeDir = path.resolve(backupDir)
  const encPath = path.resolve(safeDir, path.basename(storageRef))
  if (!encPath.startsWith(safeDir + path.sep) || !fs.existsSync(encPath)) {
    throw Object.assign(new Error('Encrypted backup archive file not found'), { status: 404 })
  }
  fs.copyFileSync(encPath, destPath)
  return destPath
}

async function deleteObjectRef(storageProvider, storageRef, backupDir) {
  if (!storageRef) return false
  if (storageProvider === 's3_private' || storageProvider === 'r2_private') {
    const s3 = getBackupS3Config()
    if (!s3.configured) return false
    const { host, canonicalUri, url } = buildS3Url(s3, storageRef)
    const headers = signRequestHeaders(s3, 'DELETE', canonicalUri, host, sha256Hex(''))
    const resp = await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) })
    return resp.ok || resp.status === 404
  }
  const safeDir = path.resolve(backupDir)
  const encPath = path.resolve(safeDir, path.basename(storageRef))
  if (encPath.startsWith(safeDir + path.sep) && fs.existsSync(encPath)) {
    fs.unlinkSync(encPath)
  }
  return true
}

async function deleteBackupArchive(job, { backupDir = DEFAULT_BACKUP_DIR } = {}) {
  if (!job?.storageRef) return false
  const mainDeleted = await deleteObjectRef(job.storageProvider, job.storageRef, backupDir)
  if (job.assetArchiveRef) {
    await deleteObjectRef(job.storageProvider, job.assetArchiveRef, backupDir).catch(() => {})
  }
  return mainDeleted
}

function getMongoToolInfo(toolName) {
  const exe = process.platform === 'win32' ? `${toolName}.exe` : toolName
  const envBinDir = String(process.env.MONGO_TOOLS_BIN_DIR || '').trim()
  const candidates = [
    envBinDir ? path.join(envBinDir, exe) : null,
    path.join(REPO_ROOT, '.mongo-tools', 'bin', exe),
    `C:\\Program Files\\MongoDB\\Tools\\100\\bin\\${toolName}.exe`,
    toolName,
  ].filter(Boolean)

  for (const bin of candidates) {
    try {
      const out = execFileSync(bin, ['--version'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      const firstLine = String(out || '').split(/\r?\n/)[0]?.trim() || ''
      return { available: true, path: bin, version: firstLine }
    } catch { /* try next */ }
  }
  return { available: false, path: null, version: '' }
}

function detectMongoTool(toolName) {
  return getMongoToolInfo(toolName).path
}

function redactMongoCredentials(text) {
  return String(text || '').replace(/(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/gi, '$1***:***@')
}

function extractConciseToolError(fullStderr) {
  const redacted = redactMongoCredentials(fullStderr).trim()
  if (!redacted) return ''
  const lines = redacted.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const errorLines = lines.filter(
    (l) => !/\b0 document\(s\) failed to restore\b/i.test(l)
      && /\b(Failed|AtlasError|error|not authorized|Unauthorized|InvalidNamespace|NamespaceNotFound|quota|exceeded|too many|cannot|refused|timeout)\b/i.test(l)
  )
  if (errorLines.length > 0) {
    return errorLines.slice(-4).join(' | ').slice(0, 480)
  }
  return lines.slice(-4).join(' | ').slice(-480)
}

function runChildProcess(bin, args, { timeoutMs = 300_000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    let settled = false

    const finish = (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else resolve()
    }

    const killChild = (reason) => {
      try { child.kill('SIGTERM') } catch { /* ignore */ }
      setTimeout(() => {
        try { if (!child.killed) child.kill('SIGKILL') } catch { /* ignore */ }
      }, 3000).unref?.()
      finish(reason)
    }

    const onAbort = () => killChild(Object.assign(new Error('Backup process aborted'), { status: 499, code: 'BACKUP_ABORTED' }))
    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    }

    const timer = setTimeout(() => {
      killChild(Object.assign(new Error(`${path.basename(bin)} timed out after ${timeoutMs}ms`), { status: 504, code: 'BACKUP_TOOL_TIMEOUT' }))
    }, timeoutMs)
    timer.unref?.()

    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-16000)
    })
    child.on('error', (err) => finish(err))
    child.on('close', (code) => {
      const fullRedacted = redactMongoCredentials(stderr).trim()
      if (code === 0) finish(null)
      else {
        console.error('[backupExecutor] tool_failed', {
          tool: path.basename(bin),
          exitCode: code,
          stderr: fullRedacted,
        })
        const concise = extractConciseToolError(fullRedacted)
        finish(Object.assign(new Error(`${path.basename(bin)} exited with code ${code}: ${concise}`), { status: 500 }))
      }
    })
  })
}

function parseZipArchive(zipBuf) {
  const entries = new Map()
  let offset = 0
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const compMethod = zipBuf.readUInt16LE(offset + 8)
    const compSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const compData = zipBuf.subarray(dataStart, dataStart + compSize)
    const data = compMethod === 8 ? zlib.inflateRawSync(compData) : compData
    entries.set(name, data)
    offset = dataStart + compSize
  }
  return entries
}

const ATLAS_MAX_DB_NAME_BYTES = 38

function assertIsolatedRestoreDb(dbName) {
  const name = String(dbName || '')
  if (!/^careflow_hms_restorecheck_[a-zA-Z0-9_]+$/.test(name)) {
    throw Object.assign(
      new Error(`Safety abort: restore verification target '${name}' must match ^careflow_hms_restorecheck_[a-zA-Z0-9_]+$`),
      { status: 400, code: 'UNSAFE_RESTORE_TARGET' }
    )
  }
  if (Buffer.byteLength(name, 'utf8') > ATLAS_MAX_DB_NAME_BYTES) {
    throw Object.assign(
      new Error(`Safety abort: restore verification target '${name}' exceeds ${ATLAS_MAX_DB_NAME_BYTES}-byte MongoDB Atlas limit`),
      { status: 400, code: 'UNSAFE_RESTORE_TARGET' }
    )
  }
}

function generateIsolatedRestoreDbName() {
  // 'careflow_hms_restorecheck_' (26 bytes) + 12 hex chars = 38 bytes exact
  const dbName = `careflow_hms_restorecheck_${crypto.randomBytes(6).toString('hex')}`
  assertIsolatedRestoreDb(dbName)
  return dbName
}

function sanitizeRestoreError(message) {
  return redactMongoCredentials(message || 'Restore verification failed')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
}

function writeMongoConfigFile(filePath, uri) {
  const escaped = String(uri).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  fs.writeFileSync(filePath, `uri: "${escaped}"\n`, { mode: 0o600 })
  return filePath
}

function resolveBaseMongoUri() {
  const clientUrl = mongoose.connection?.client?.s?.url
  const uri = String(clientUrl || process.env.MONGODB_URI || '').trim()
  if (!uri) throw Object.assign(new Error('MongoDB connection URI unavailable for backup execution'), { status: 503 })
  const parsed = new URL(uri)
  parsed.pathname = '/'
  return parsed.toString()
}

function resolveRestoreTargetConfig() {
  const restoreUriRaw = String(process.env.BACKUP_RESTORE_MONGODB_URI || '').trim()
  const restoreDbEnv = String(process.env.BACKUP_RESTORE_DB_NAME || '').trim()
  const cloud = isCloudRuntime()

  if (cloud) {
    if (!restoreUriRaw || !restoreDbEnv) {
      throw Object.assign(
        new Error('Dedicated restore target (BACKUP_RESTORE_MONGODB_URI and BACKUP_RESTORE_DB_NAME) must be configured in staging/production.'),
        { status: 503, code: 'RESTORE_TARGET_NOT_CONFIGURED' }
      )
    }
    assertIsolatedRestoreDb(restoreDbEnv)
    const parsed = new URL(restoreUriRaw)
    parsed.pathname = '/'
    return {
      baseUri: parsed.toString(),
      dbName: restoreDbEnv,
      dedicated: true,
    }
  }

  if (restoreUriRaw && restoreDbEnv) {
    assertIsolatedRestoreDb(restoreDbEnv)
    const parsed = new URL(restoreUriRaw)
    parsed.pathname = '/'
    return {
      baseUri: parsed.toString(),
      dbName: restoreDbEnv,
      dedicated: true,
    }
  }

  return {
    baseUri: resolveBaseMongoUri(),
    dbName: '',
    dedicated: false,
  }
}

async function acquireDistributedRestoreLock(restoreDb, ownerId, ttlMs = 10 * 60_000) {
  const now = new Date()
  const lockKey = `backup_restore:${restoreDb}`
  try {
    const doc = await SchedulerLock.findOneAndUpdate(
      {
        lockKey,
        $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
      },
      {
        $set: {
          lockKey,
          ownerInstance: ownerId,
          lockedUntil: new Date(now.getTime() + ttlMs),
        },
      },
      { upsert: true, returnDocument: 'after' }
    ).lean()
    return Boolean(doc && doc.ownerInstance === ownerId)
  } catch (err) {
    if (err?.code === 11000) return false
    throw err
  }
}

async function releaseDistributedRestoreLock(restoreDb, ownerId) {
  const lockKey = `backup_restore:${restoreDb}`
  await SchedulerLock.updateOne(
    { lockKey, ownerInstance: ownerId },
    { $set: { lockedUntil: null, lastRunAt: new Date() } }
  ).catch(() => {})
}

async function mapWithConcurrency(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : []
  if (list.length === 0) return []
  const results = new Array(list.length)
  let nextIdx = 0
  const limit = Math.max(1, Math.min(concurrency, list.length))
  async function runner() {
    while (nextIdx < list.length) {
      const idx = nextIdx++
      results[idx] = await worker(list[idx], idx)
    }
  }
  await Promise.all(Array.from({ length: limit }, () => runner()))
  return results
}

async function collectAndBackupStoredAssets({ conn, job, fenceId, storageMode, backupDir, tempFiles }) {
  const storedFiles = await conn.db.collection('storedfiles').find({ status: 'active' }).toArray()
  if (storedFiles.length === 0) {
    return {
      assetManifest: [{ kind: 'stored_files', count: 0, missingCount: 0, note: 'No active StoredFile binary objects present' }],
      assetBackupCoverage: 'full_object_archive',
      storedFileManifestCount: 0,
      assetArchiveRef: '',
      assetArchiveSha256: '',
      assetArchiveSizeBytes: 0,
      assetEncryptionKeyId: '',
    }
  }

  let missingCount = 0
  const fetched = await mapWithConcurrency(storedFiles, 6, async (sf) => {
    const safeName = path.basename(String(sf.originalFilename || 'asset.bin')).replace(/[^a-zA-Z0-9._-]/g, '_')
    const entryName = `objects/${sf.fileId}_${safeName}`
    try {
      const obj = await getObjectStream({
        hospitalId: sf.hospital,
        storageKey: sf.storageKey,
        storageProvider: sf.storageProvider,
        expectedSha256: sf.sha256,
      })
      if (!obj || !obj.buffer) {
        return {
          entry: null,
          manifest: {
            kind: 'stored_file_object',
            fileId: sf.fileId,
            hospital: String(sf.hospital),
            module: sf.module,
            storageKey: sf.storageKey,
            sha256: sf.sha256,
            sizeBytes: sf.sizeBytes,
            status: 'missing',
          },
          missing: true,
        }
      }
      return {
        entry: { name: entryName, data: obj.buffer },
        manifest: {
          kind: 'stored_file_object',
          fileId: sf.fileId,
          hospital: String(sf.hospital),
          module: sf.module,
          storageKey: sf.storageKey,
          sha256: sf.sha256,
          sizeBytes: obj.buffer.length,
          status: 'backed_up',
        },
        missing: false,
      }
    } catch {
      return {
        entry: null,
        manifest: {
          kind: 'stored_file_object',
          fileId: sf.fileId,
          hospital: String(sf.hospital),
          module: sf.module,
          storageKey: sf.storageKey,
          sha256: sf.sha256,
          sizeBytes: sf.sizeBytes,
          status: 'missing',
        },
        missing: true,
      }
    }
  })

  const zipEntries = []
  const objectManifest = []
  for (const item of fetched) {
    if (item.missing) missingCount += 1
    if (item.entry) zipEntries.push(item.entry)
    objectManifest.push(item.manifest)
  }

  const summary = {
    kind: 'stored_files',
    count: storedFiles.length,
    missingCount,
    note: missingCount === 0
      ? `All ${storedFiles.length} active StoredFile binary objects archived & encrypted`
      : `${storedFiles.length - missingCount}/${storedFiles.length} active StoredFile binary objects archived (${missingCount} missing in source storage)`,
  }
  zipEntries.unshift({
    name: 'manifest.json',
    data: JSON.stringify({ backupId: job.backupId, environment: job.environment, generatedAt: new Date().toISOString(), objects: objectManifest }, null, 2),
  })

  const tempAssetZip = path.join(os.tmpdir(), `cf_assets_${job.backupId}_${fenceId}_${Date.now()}.zip`)
  const tempAssetEnc = path.join(os.tmpdir(), `cf_assets_${job.backupId}_${fenceId}_${Date.now()}.zip.cfbk`)
  tempFiles.push(tempAssetZip, tempAssetEnc)

  const zipBuf = buildZipArchive(zipEntries)
  fs.writeFileSync(tempAssetZip, zipBuf)
  const enc = await encryptFileToFile(tempAssetZip, tempAssetEnc)
  const assetFileName = `${job.backupId}.${fenceId}.assets.zip.cfbk`
  const uploaded = await uploadBackupFile({
    mode: storageMode,
    environment: job.environment,
    fileName: assetFileName,
    filePath: tempAssetEnc,
    sha256: enc.sha256,
    sizeBytes: enc.sizeBytes,
    backupDir,
  })

  return {
    assetManifest: [summary, ...objectManifest],
    assetBackupCoverage: missingCount === 0 ? 'full_object_archive' : 'partial_object_archive',
    storedFileManifestCount: storedFiles.length,
    assetArchiveRef: uploaded.storageRef,
    assetArchiveSha256: enc.sha256,
    assetArchiveSizeBytes: enc.sizeBytes,
    assetEncryptionKeyId: enc.keyId,
  }
}

async function executeBackupJob(jobId, { workerId = `worker-${process.pid}`, lockTtlMs = 5 * 60_000, backupDir = DEFAULT_BACKUP_DIR, sourceDbOverride = '', signal } = {}) {
  const storageMode = resolveBackupStorageMode()
  const mongodump = detectMongoTool('mongodump')
  if (!mongodump) {
    throw Object.assign(new Error('mongodump binary is not available on this host'), { status: 503, code: 'MONGODUMP_UNAVAILABLE' })
  }

  const startedMs = Date.now()
  const now = new Date()
  const existing = await BackupJob.findById(jobId).lean()
  if (!existing) throw Object.assign(new Error('Backup job not found'), { status: 404 })

  const otherRunning = await BackupJob.findOne({
    _id: { $ne: existing._id },
    environment: existing.environment,
    status: 'running',
    lockUntil: { $gt: now },
  }).lean()
  if (otherRunning) {
    throw Object.assign(new Error(`Another backup job (${otherRunning.backupId}) is currently running for ${existing.environment}`), { status: 409 })
  }

  const lockUntil = new Date(now.getTime() + lockTtlMs)
  const fenceId = crypto.randomUUID().slice(0, 8)
  const fencedOwner = `${workerId}:${fenceId}`
  const job = await BackupJob.findOneAndUpdate(
    {
      _id: existing._id,
      $or: [
        { status: 'requested' },
        { status: 'running', lockUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'running',
        lockOwner: fencedOwner,
        lockUntil,
        startedAt: existing.startedAt || now,
        failureReason: '',
      },
    },
    { returnDocument: 'after' }
  )
  if (!job) {
    throw Object.assign(new Error('Backup job is already locked by an active worker or already completed'), { status: 409 })
  }

  const targetDb = sourceDbOverride || job.databaseName
  const baseUri = resolveBaseMongoUri()

  const tempPlain = path.join(os.tmpdir(), `cf_bkp_${job.backupId}_${fenceId}_${Date.now()}.archive.gz`)
  const tempEnc = path.join(os.tmpdir(), `cf_bkp_${job.backupId}_${fenceId}_${Date.now()}.archive.gz.cfbk`)
  const tempCfg = path.join(os.tmpdir(), `cf_bkp_cfg_${job.backupId}_${fenceId}_${Date.now()}.yaml`)
  const tempFiles = [tempPlain, tempEnc, tempCfg]
  const encFileName = `${job.backupId}.${fenceId}.archive.gz.cfbk`

  let conn = null
  const leaseIntervalMs = Math.max(500, Math.floor(lockTtlMs / 3))
  const leaseTimer = setInterval(() => {
    void BackupJob.updateOne(
      { _id: job._id, status: 'running', lockOwner: fencedOwner },
      { $set: { lockUntil: new Date(Date.now() + lockTtlMs) } }
    ).catch(() => {})
  }, leaseIntervalMs)
  if (typeof leaseTimer.unref === 'function') leaseTimer.unref()

  try {
    const dumpTimeoutMs = resolveTimeoutMs('BACKUP_DUMP_TIMEOUT_MS', 300_000)
    writeMongoConfigFile(tempCfg, baseUri)
    // Note: Never combine --db with --oplog; pass credentials via --config (0600) instead of argv --uri.
    await runChildProcess(mongodump, [`--config=${tempCfg}`, `--db=${targetDb}`, '--gzip', `--archive=${tempPlain}`], {
      timeoutMs: dumpTimeoutMs,
      signal,
    })

    const plainStat = fs.existsSync(tempPlain) ? fs.statSync(tempPlain) : null
    if (!plainStat || plainStat.size === 0) {
      throw Object.assign(new Error('mongodump produced an empty archive'), { status: 500 })
    }

    const enc = await encryptFileToFile(tempPlain, tempEnc)

    const canReusePrimary = mongoose.connection?.readyState === 1 && mongoose.connection?.db?.databaseName === targetDb
    let dbHandle
    if (canReusePrimary) {
      dbHandle = mongoose.connection.db
    } else {
      const dbUri = new URL(baseUri)
      dbUri.pathname = `/${targetDb}`
      conn = await mongoose.createConnection(dbUri.toString()).asPromise()
      dbHandle = conn.db
    }
    const dbConnProxy = { db: dbHandle }

    const [uploaded, manifest, assetResult] = await Promise.all([
      uploadBackupFile({
        mode: storageMode,
        environment: job.environment,
        fileName: encFileName,
        filePath: tempEnc,
        sha256: enc.sha256,
        sizeBytes: enc.sizeBytes,
        backupDir,
      }),
      (async () => {
        const cols = await dbHandle.listCollections({}, { nameOnly: true }).toArray()
        return mapWithConcurrency(cols, 12, async (col) => {
          const [docCount, idxs] = await Promise.all([
            dbHandle.collection(col.name).countDocuments(),
            dbHandle.collection(col.name).indexes(),
          ])
          return { name: col.name, documentCount: docCount, indexCount: idxs.length }
        })
      })(),
      collectAndBackupStoredAssets({
        conn: dbConnProxy,
        job,
        fenceId,
        storageMode,
        backupDir,
        tempFiles,
      }),
    ])
    const durationMs = Date.now() - startedMs

    await BackupJob.updateOne(
      { _id: job._id, status: 'running', lockOwner: fencedOwner },
      { $set: { status: 'uploaded' } }
    ).catch(() => {})

    const finalized = await BackupJob.findOneAndUpdate(
      { _id: job._id, status: { $in: ['running', 'uploaded'] }, lockOwner: fencedOwner },
      {
        $set: {
          encrypted: true,
          encryptionVersion: enc.version,
          encryptionKeyId: enc.keyId,
          sizeBytes: enc.sizeBytes,
          sha256: enc.sha256,
          storageProvider: uploaded.storageProvider,
          storageBucket: uploaded.storageBucket,
          storageRef: uploaded.storageRef,
          collectionManifest: manifest,
          assetManifest: assetResult.assetManifest,
          assetBackupCoverage: assetResult.assetBackupCoverage,
          storedFileManifestCount: assetResult.storedFileManifestCount,
          assetArchiveRef: assetResult.assetArchiveRef,
          assetArchiveSha256: assetResult.assetArchiveSha256,
          assetArchiveSizeBytes: assetResult.assetArchiveSizeBytes,
          assetEncryptionKeyId: assetResult.assetEncryptionKeyId,
          durationMs,
          verificationStatus: 'verified',
          verifiedAt: new Date(),
          status: 'integrity_verified',
          completedAt: new Date(),
          lockOwner: '',
          lockUntil: null,
        },
      },
      { returnDocument: 'after' }
    ).lean()
    if (!finalized) {
      throw Object.assign(new Error('Backup worker lease was superseded by a newer worker (fenced out)'), { status: 409, code: 'STALE_WORKER_FENCED' })
    }
    return finalized
  } catch (err) {
    if (err.code !== 'STALE_WORKER_FENCED') {
      await BackupJob.updateOne(
        { _id: job._id, status: { $in: ['running', 'uploaded'] }, lockOwner: fencedOwner },
        { $set: { status: 'failed', failureReason: String(err.message || 'Backup execution failed').slice(0, 1000), lockOwner: '', lockUntil: null } }
      )
    }
    throw err
  } finally {
    clearInterval(leaseTimer)
    for (const f of tempFiles) {
      if (f && fs.existsSync(f)) fs.rmSync(f, { force: true })
    }
    if (conn) await conn.close().catch(() => {})
  }
}

const activeRestoreJobs = new Set()

async function verifyBackupRestore(jobId, { actorId, backupDir = DEFAULT_BACKUP_DIR, sourceDbOverride = '', signal } = {}) {
  const jobKey = String(jobId || '')
  if (activeRestoreJobs.has(jobKey)) {
    throw Object.assign(new Error('Restore verification is already running for this backup job'), { status: 409, code: 'RESTORE_ALREADY_RUNNING' })
  }
  activeRestoreJobs.add(jobKey)
  const lockOwnerId = `${process.pid}:${crypto.randomUUID().slice(0, 8)}`
  let restoreDb = ''
  let restoreBaseUri = ''
  let distributedLockHeld = false
  let ownedByThisJob = false
  let tempFiles = []
  let isolatedAssetDir = ''
  let dstConn = null
  let job = null
  let verificationDoc = null
  const startedMs = Date.now()
  try {
    const mongorestore = detectMongoTool('mongorestore')
    if (!mongorestore) {
      throw Object.assign(new Error('mongorestore binary is not available on this host'), { status: 503, code: 'MONGORESTORE_UNAVAILABLE' })
    }

    job = await BackupJob.findById(jobId)
    if (!job) throw Object.assign(new Error('Backup job not found'), { status: 404 })
    if (['deleted', 'failed', 'running', 'requested'].includes(job.status)) {
      throw Object.assign(new Error(`Backup job ${job.backupId} cannot be verified in status '${job.status}'`), { status: 409, code: 'INVALID_BACKUP_STATUS' })
    }
    if (!job.encrypted || !job.sha256 || !job.sizeBytes || !job.storageRef) {
      throw Object.assign(new Error('Cannot verify restore for metadata-only or unencrypted backup job'), { status: 409, code: 'METADATA_ONLY_BACKUP' })
    }

    const targetCfg = resolveRestoreTargetConfig()
    restoreBaseUri = targetCfg.baseUri

    if (targetCfg.dedicated) {
      restoreDb = targetCfg.dbName
      assertIsolatedRestoreDb(restoreDb)
      distributedLockHeld = await acquireDistributedRestoreLock(restoreDb, lockOwnerId)
      if (!distributedLockHeld) {
        throw Object.assign(
          new Error(`Another restore verification is currently running on ${restoreDb}`),
          { status: 409, code: 'RESTORE_LOCKED' }
        )
      }
      // Fail closed if the dedicated restore DB cannot be inspected or already contains unexpected collections
      const inspectUri = new URL(restoreBaseUri)
      inspectUri.pathname = `/${restoreDb}`
      dstConn = await mongoose.createConnection(inspectUri.toString()).asPromise()
      const existingCols = (await dstConn.db.listCollections({}, { nameOnly: true }).toArray())
        .filter((c) => !String(c.name || '').startsWith('system.'))
      if (existingCols.length > 0) {
        throw Object.assign(
          new Error(`Restore target ${restoreDb} contains ${existingCols.length} unexpected collection(s); refusing to overwrite`),
          { status: 409, code: 'RESTORE_TARGET_NOT_EMPTY' }
        )
      }
      await dstConn.close().catch(() => {})
      dstConn = null
    } else {
      const existingDbs = new Set()
      if (mongoose.connection?.readyState === 1 && mongoose.connection?.db) {
        const listed = await mongoose.connection.db.admin().listDatabases({ nameOnly: true }).catch(() => ({ databases: [] }))
        for (const d of listed.databases || []) existingDbs.add(d.name)
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const candidate = generateIsolatedRestoreDbName()
        if (!existingDbs.has(candidate)) {
          restoreDb = candidate
          break
        }
      }
      if (!restoreDb) {
        throw Object.assign(new Error('Could not allocate a unique temporary restore database name'), { status: 409, code: 'RESTORE_DB_COLLISION' })
      }
      assertIsolatedRestoreDb(restoreDb)
      distributedLockHeld = await acquireDistributedRestoreLock(restoreDb, lockOwnerId)
      if (!distributedLockHeld) {
        throw Object.assign(new Error(`Restore target ${restoreDb} is locked`), { status: 409, code: 'RESTORE_LOCKED' })
      }
    }

    if (distributedLockHeld && restoreDb && actorId) {
      const verificationId = await nextIdentifier('RVF')
      verificationDoc = await RestoreVerification.create({
        verificationId,
        backupJob: job._id,
        targetDatabase: restoreDb,
        status: 'running',
        notes: `Isolated restore drill running on ${restoreDb}`,
        verifiedBy: actorId,
      })
    }

    const tempEnc = path.join(os.tmpdir(), `cf_rst_${job.backupId}_${Date.now()}.archive.gz.cfbk`)
    const tempPlain = path.join(os.tmpdir(), `cf_rst_${job.backupId}_${Date.now()}.archive.gz`)
    const tempCfg = path.join(os.tmpdir(), `cf_rst_cfg_${job.backupId}_${Date.now()}.yaml`)
    const tempAssetEnc = path.join(os.tmpdir(), `cf_rst_assets_${job.backupId}_${Date.now()}.zip.cfbk`)
    const tempAssetZip = path.join(os.tmpdir(), `cf_rst_assets_${job.backupId}_${Date.now()}.zip`)
    isolatedAssetDir = path.join(os.tmpdir(), `cf_rst_assets_dir_${job.backupId}_${Date.now()}`)
    tempFiles = [tempEnc, tempPlain, tempCfg, tempAssetEnc, tempAssetZip]

    const sourceDb = sourceDbOverride || job.databaseName
    await downloadBackupToFile({ storageProvider: job.storageProvider, storageRef: job.storageRef }, tempEnc, { backupDir })
    if ((await sha256File(tempEnc)) !== job.sha256) {
      throw Object.assign(new Error('Backup archive SHA-256 mismatch; refusing to restore'), { status: 409, code: 'BACKUP_TAMPERED' })
    }

    // Authenticate & decrypt BEFORE writing plaintext temp archive
    await decryptFileToFile(tempEnc, tempPlain, { keyId: job.encryptionKeyId })

    const restoreTimeoutMs = resolveTimeoutMs('BACKUP_RESTORE_TIMEOUT_MS', 300_000)
    writeMongoConfigFile(tempCfg, restoreBaseUri)
    ownedByThisJob = true
    await runChildProcess(mongorestore, [
      `--config=${tempCfg}`,
      '--gzip',
      `--archive=${tempPlain}`,
      `--nsFrom=${sourceDb}.*`,
      `--nsTo=${restoreDb}.*`,
      '--drop',
    ], { timeoutMs: restoreTimeoutMs, signal })

    const dstUri = new URL(restoreBaseUri)
    dstUri.pathname = `/${restoreDb}`
    dstConn = await mongoose.createConnection(dstUri.toString()).asPromise()

    let sourceDocCount = 0
    let restoredDocCount = 0
    let collectionCountsMatch = true
    let indexesMatch = true

    const colChecks = await mapWithConcurrency(job.collectionManifest || [], 12, async (col) => {
      const [dstCount, dstIdxs] = await Promise.all([
        dstConn.db.collection(col.name).countDocuments(),
        dstConn.db.collection(col.name).indexes(),
      ])
      return {
        expectedDocs: Number(col.documentCount || 0),
        dstCount,
        expectedIndexes: Number(col.indexCount || 0),
        dstIndexCount: dstIdxs.length,
      }
    })
    for (const c of colChecks) {
      sourceDocCount += c.expectedDocs
      restoredDocCount += c.dstCount
      if (c.dstCount !== c.expectedDocs) collectionCountsMatch = false
      if (c.dstIndexCount < c.expectedIndexes) indexesMatch = false
    }

    // Isolated binary asset verification
    let sourceAssetCount = 0
    let restoredAssetCount = 0
    const missingObjects = (job.assetManifest || []).filter((a) => a.kind === 'stored_file_object' && a.status === 'missing')
    let assetsMatch = job.assetBackupCoverage !== 'partial_object_archive' && job.assetBackupCoverage !== 'none' && missingObjects.length === 0
    if (job.assetArchiveRef && job.assetArchiveSha256) {
      await downloadBackupToFile({ storageProvider: job.storageProvider, storageRef: job.assetArchiveRef }, tempAssetEnc, { backupDir })
      if ((await sha256File(tempAssetEnc)) !== job.assetArchiveSha256) {
        throw Object.assign(new Error('Backup asset archive SHA-256 mismatch; refusing to restore'), { status: 409, code: 'BACKUP_TAMPERED' })
      }
      await decryptFileToFile(tempAssetEnc, tempAssetZip, { keyId: job.assetEncryptionKeyId || job.encryptionKeyId })
      const entries = parseZipArchive(fs.readFileSync(tempAssetZip))
      fs.mkdirSync(isolatedAssetDir, { recursive: true })
      const backedObjects = (job.assetManifest || []).filter((a) => a.kind === 'stored_file_object' && a.status === 'backed_up')
      sourceAssetCount = backedObjects.length + missingObjects.length
      for (const [entryName, data] of entries.entries()) {
        if (!entryName.startsWith('objects/')) continue
        const targetPath = path.resolve(isolatedAssetDir, path.basename(entryName))
        if (!targetPath.startsWith(isolatedAssetDir + path.sep)) continue
        fs.writeFileSync(targetPath, data)
        const expected = backedObjects.find((o) => entryName.startsWith(`objects/${o.fileId}_`))
        if (expected && sha256Hex(data) === expected.sha256) {
          restoredAssetCount += 1
        } else {
          assetsMatch = false
        }
      }
      if (restoredAssetCount !== sourceAssetCount) assetsMatch = false
    }

    const durationMs = Date.now() - startedMs
    const allMatched = collectionCountsMatch && indexesMatch && assetsMatch
    const verificationPayload = {
      status: allMatched ? 'verified' : 'failed',
      sourceDocCount,
      restoredDocCount,
      collectionCountsMatch,
      indexesMatch,
      sourceAssetCount,
      restoredAssetCount,
      assetsMatch,
      durationMs,
      notes: `Isolated restore drill into ${restoreDb} (${restoredDocCount}/${sourceDocCount} docs, ${restoredAssetCount}/${sourceAssetCount} binary assets, ${durationMs}ms)`,
    }
    const verification = verificationDoc
      ? await RestoreVerification.findByIdAndUpdate(
        verificationDoc._id,
        { $set: verificationPayload },
        { returnDocument: 'after' }
      )
      : await RestoreVerification.create({
        verificationId: await nextIdentifier('RVF'),
        backupJob: job._id,
        targetDatabase: restoreDb,
        verifiedBy: actorId,
        ...verificationPayload,
      })

    if (allMatched) {
      job.restoreVerificationStatus = 'verified'
      job.lastRestoreVerifiedAt = new Date()
      job.status = 'restore_verified'
      await job.save()
    }
    return { verification: verification.toObject(), job: job.toObject(), durationMs }
  } catch (err) {
    if (verificationDoc) {
      await RestoreVerification.updateOne(
        { _id: verificationDoc._id },
        { $set: { status: 'failed', durationMs: Date.now() - startedMs, notes: sanitizeRestoreError(err.message) } }
      ).catch(() => {})
    } else if (job && actorId && restoreDb) {
      const verificationId = await nextIdentifier('RVF').catch(() => `RVF-${Date.now()}`)
      await RestoreVerification.create({
        verificationId,
        backupJob: job._id,
        targetDatabase: restoreDb,
        status: 'failed',
        durationMs: Date.now() - startedMs,
        notes: sanitizeRestoreError(err.message),
        verifiedBy: actorId,
      }).catch(() => {})
    }
    const cleanMsg = sanitizeRestoreError(err.message)
    throw Object.assign(new Error(cleanMsg), { status: err.status || 500, code: err.code })
  } finally {
    activeRestoreJobs.delete(jobKey)
    for (const f of tempFiles) {
      if (f && fs.existsSync(f)) fs.rmSync(f, { force: true })
    }
    if (isolatedAssetDir && fs.existsSync(isolatedAssetDir)) fs.rmSync(isolatedAssetDir, { recursive: true, force: true })
    if (dstConn) {
      if (ownedByThisJob) await dstConn.dropDatabase().catch(() => {})
      await dstConn.close().catch(() => {})
    } else if (ownedByThisJob && restoreDb && restoreBaseUri) {
      try {
        assertIsolatedRestoreDb(restoreDb)
        const cleanupUri = new URL(restoreBaseUri)
        cleanupUri.pathname = `/${restoreDb}`
        const c = await mongoose.createConnection(cleanupUri.toString()).asPromise()
        await c.dropDatabase().catch(() => {})
        await c.close().catch(() => {})
      } catch { /* ignore cleanup errors */ }
    }
    if (distributedLockHeld && restoreDb) {
      await releaseDistributedRestoreLock(restoreDb, lockOwnerId)
    }
  }
}

async function reconcileInterruptedBackupOperations({ environment, onStartup = false, now = new Date(), bootTime = PROCESS_BOOT_TIME } = {}) {
  const staleCutoff = new Date(now.getTime() - 10 * 60_000)
  const envFilter = environment ? { environment } : {}

  // 1. Recover interrupted or lease-expired BackupJobs
  const jobOrConditions = [
    { lockUntil: { $ne: null, $lte: now } },
    { status: 'requested', lockUntil: null, createdAt: { $lte: staleCutoff } },
    { status: { $in: ['running', 'archive_created', 'uploaded'] }, lockUntil: null, updatedAt: { $lte: staleCutoff } },
  ]
  if (onStartup) {
    jobOrConditions.push({ updatedAt: { $lt: bootTime } })
  }

  const jobReason = onStartup
    ? 'Interrupted by server restart before completion. Safe to retry.'
    : 'Interrupted before completion (worker lease expired). Safe to retry.'

  const jobsResult = await BackupJob.updateMany(
    {
      ...envFilter,
      status: { $in: ['requested', 'running', 'archive_created', 'uploaded'] },
      $or: jobOrConditions,
    },
    {
      $set: {
        status: 'failed',
        failureReason: jobReason,
        lockOwner: '',
        lockUntil: null,
      },
    }
  )

  // 2. Clear stale BackupSchedule locks
  const schedOrConditions = [{ lockUntil: { $ne: null, $lte: now } }]
  if (onStartup) {
    schedOrConditions.push({ lockOwner: { $ne: '' }, updatedAt: { $lt: bootTime } })
  }
  const scheduleResult = await BackupSchedule.updateMany(
    {
      ...envFilter,
      $or: schedOrConditions,
    },
    {
      $set: {
        lockOwner: '',
        lockUntil: null,
      },
    }
  )

  // 3. Recover interrupted RestoreVerifications (only when not actively running in this process)
  let verificationsModified = 0
  if (onStartup || activeRestoreJobs.size === 0) {
    const verOrConditions = [{ createdAt: { $lte: staleCutoff } }]
    if (onStartup) {
      verOrConditions.push({ updatedAt: { $lt: bootTime } })
    }
    const verReason = onStartup
      ? 'Restore verification interrupted by server restart. Safe to retry.'
      : 'Restore verification interrupted (worker lease expired). Safe to retry.'
    const verResult = await RestoreVerification.updateMany(
      {
        status: 'running',
        $or: verOrConditions,
      },
      {
        $set: {
          status: 'failed',
          notes: verReason,
        },
      }
    )
    verificationsModified = verResult.modifiedCount || 0

    // Release stale distributed restore locks
    const lockOrConditions = [{ lockedUntil: { $ne: null, $lte: now } }]
    if (onStartup) {
      lockOrConditions.push({ lockedUntil: { $ne: null }, updatedAt: { $lt: bootTime } })
    }
    await SchedulerLock.updateMany(
      {
        lockKey: /^backup_restore:/,
        $or: lockOrConditions,
      },
      {
        $set: { lockedUntil: null },
      }
    )
  }

  return {
    failedBackupJobs: jobsResult.modifiedCount || 0,
    clearedScheduleLocks: scheduleResult.modifiedCount || 0,
    failedRestoreVerifications: verificationsModified,
  }
}

module.exports = {
  executeBackupJob,
  verifyBackupRestore,
  reconcileInterruptedBackupOperations,
  deleteBackupArchive,
  getBackupS3Config,
  resolveBackupStorageMode,
  detectMongoTool,
  getMongoToolInfo,
  assertIsolatedRestoreDb,
  generateIsolatedRestoreDbName,
  resolveRestoreTargetConfig,
  extractConciseToolError,
  DEFAULT_BACKUP_DIR,
}
