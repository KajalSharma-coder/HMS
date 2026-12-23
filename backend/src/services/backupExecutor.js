const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const mongoose = require('mongoose')
const { BackupJob, RestoreVerification } = require('../models/Backup')
const { encryptBuffer, decryptBuffer, sha256Hex } = require('./backupCrypto')
const { nextIdentifier } = require('./sequence')
const { isCloudRuntime, getS3Config, buildS3Url, signRequestHeaders } = require('./persistentStorage')

const DEFAULT_BACKUP_DIR = process.env.BACKUP_LOCAL_DIR
  ? path.resolve(process.env.BACKUP_LOCAL_DIR)
  : path.resolve(__dirname, '../../../.private_backups')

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

async function uploadBackupArchive({ mode, environment, fileName, buffer, sha256, backupDir }) {
  if (mode.provider === 's3_private' || mode.provider === 'r2_private') {
    const storageKey = `backups/${environment}/${fileName}`
    const { host, canonicalUri, url } = buildS3Url(mode.s3, storageKey)
    const headers = signRequestHeaders(mode.s3, 'PUT', canonicalUri, host, sha256, {
      'content-type': 'application/octet-stream',
      'content-length': String(buffer.length),
    })
    const resp = await fetch(url, { method: 'PUT', headers, body: buffer, signal: AbortSignal.timeout(30000) })
    if (!resp.ok) {
      throw Object.assign(new Error(`Backup object storage upload failed (HTTP ${resp.status})`), { status: 502, code: 'BACKUP_UPLOAD_FAILED' })
    }
    return { storageProvider: mode.provider, storageBucket: mode.s3.bucket, storageRef: storageKey }
  }

  const safeDir = path.resolve(backupDir)
  fs.mkdirSync(safeDir, { recursive: true })
  const encPath = path.resolve(safeDir, fileName)
  fs.writeFileSync(encPath, buffer)
  const diskHash = sha256Hex(fs.readFileSync(encPath))
  if (diskHash !== sha256) {
    throw Object.assign(new Error('Encrypted archive post-write SHA-256 verification failed'), { status: 500 })
  }
  return { storageProvider: 'local_operator', storageBucket: '', storageRef: fileName }
}

async function downloadBackupArchive(job, { backupDir = DEFAULT_BACKUP_DIR } = {}) {
  if (job.storageProvider === 's3_private' || job.storageProvider === 'r2_private') {
    const s3 = getBackupS3Config()
    if (!s3.configured) {
      throw Object.assign(new Error('Backup S3/R2 storage credentials are not configured to read this archive'), { status: 503, code: 'BACKUP_STORAGE_NOT_CONFIGURED' })
    }
    const { host, canonicalUri, url } = buildS3Url(s3, job.storageRef)
    const headers = signRequestHeaders(s3, 'GET', canonicalUri, host, 'UNSIGNED-PAYLOAD')
    const resp = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(30000) })
    if (resp.status === 404) throw Object.assign(new Error('Encrypted backup archive not found in object storage'), { status: 404 })
    if (!resp.ok) throw Object.assign(new Error(`Backup object storage read failed (HTTP ${resp.status})`), { status: 502 })
    return Buffer.from(await resp.arrayBuffer())
  }

  const safeDir = path.resolve(backupDir)
  const encPath = path.resolve(safeDir, path.basename(job.storageRef))
  if (!encPath.startsWith(safeDir + path.sep) || !fs.existsSync(encPath)) {
    throw Object.assign(new Error('Encrypted backup archive file not found'), { status: 404 })
  }
  return fs.readFileSync(encPath)
}

async function deleteBackupArchive(job, { backupDir = DEFAULT_BACKUP_DIR } = {}) {
  if (!job?.storageRef) return false
  if (job.storageProvider === 's3_private' || job.storageProvider === 'r2_private') {
    const s3 = getBackupS3Config()
    if (!s3.configured) return false
    const { host, canonicalUri, url } = buildS3Url(s3, job.storageRef)
    const headers = signRequestHeaders(s3, 'DELETE', canonicalUri, host, sha256Hex(''))
    const resp = await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) })
    return resp.ok || resp.status === 404
  }
  const safeDir = path.resolve(backupDir)
  const encPath = path.resolve(safeDir, path.basename(job.storageRef))
  if (encPath.startsWith(safeDir + path.sep) && fs.existsSync(encPath)) {
    fs.unlinkSync(encPath)
  }
  return true
}

function detectMongoTool(toolName) {
  const candidates = [
    `C:\\Program Files\\MongoDB\\Tools\\100\\bin\\${toolName}.exe`,
    toolName,
  ]
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { timeout: 3000, stdio: 'ignore' })
      return bin
    } catch { /* try next */ }
  }
  return null
}

function assertIsolatedRestoreDb(dbName) {
  if (!/^careflow_hms_restorecheck_[a-zA-Z0-9_]+$/.test(String(dbName || ''))) {
    throw Object.assign(
      new Error(`Safety abort: restore verification target '${dbName}' must match ^careflow_hms_restorecheck_[a-zA-Z0-9_]+$`),
      { status: 400, code: 'UNSAFE_RESTORE_TARGET' }
    )
  }
}

function resolveBaseMongoUri() {
  const clientUrl = mongoose.connection?.client?.s?.url
  const uri = String(clientUrl || process.env.MONGODB_URI || '').trim()
  if (!uri) throw Object.assign(new Error('MongoDB connection URI unavailable for backup execution'), { status: 503 })
  const parsed = new URL(uri)
  parsed.pathname = '/'
  return parsed.toString()
}

async function executeBackupJob(jobId, { workerId = `worker-${process.pid}`, lockTtlMs = 5 * 60_000, backupDir = DEFAULT_BACKUP_DIR, sourceDbOverride = '' } = {}) {
  const storageMode = resolveBackupStorageMode()
  const mongodump = detectMongoTool('mongodump')
  if (!mongodump) {
    throw Object.assign(new Error('mongodump binary is not available on this host'), { status: 503, code: 'MONGODUMP_UNAVAILABLE' })
  }

  const startedMs = Date.now()
  const now = new Date()
  const existing = await BackupJob.findById(jobId).lean()
  if (!existing) throw Object.assign(new Error('Backup job not found'), { status: 404 })

  // Enforce environment-level concurrency lock (ignoring expired stale locks)
  const otherRunning = await BackupJob.findOne({
    _id: { $ne: existing._id },
    environment: existing.environment,
    status: 'running',
    lockUntil: { $gt: now },
  }).lean()
  if (otherRunning) {
    throw Object.assign(new Error(`Another backup job (${otherRunning.backupId}) is currently running for ${existing.environment}`), { status: 409 })
  }

  // Atomic claim supporting both 'requested' and stale-worker recovery ('running' with expired lockUntil)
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
    execFileSync(mongodump, [`--uri=${baseUri}`, `--db=${targetDb}`, '--gzip', `--archive=${tempPlain}`], { timeout: 60_000, stdio: 'pipe' })
    const plainBuf = fs.readFileSync(tempPlain)
    if (!plainBuf || plainBuf.length === 0) {
      throw Object.assign(new Error('mongodump produced an empty archive'), { status: 500 })
    }

    const enc = encryptBuffer(plainBuf)
    const uploaded = await uploadBackupArchive({
      mode: storageMode,
      environment: job.environment,
      fileName: encFileName,
      buffer: enc.buffer,
      sha256: enc.sha256,
      backupDir,
    })

    // Collect collection manifest & StoredFile asset manifest from source DB
    const dbUri = new URL(baseUri)
    dbUri.pathname = `/${targetDb}`
    conn = await mongoose.createConnection(dbUri.toString()).asPromise()
    const cols = await conn.db.listCollections({}, { nameOnly: true }).toArray()
    const manifest = []
    let storedFileManifestCount = 0
    for (const col of cols) {
      const [docCount, idxs] = await Promise.all([
        conn.db.collection(col.name).countDocuments(),
        conn.db.collection(col.name).indexes(),
      ])
      manifest.push({ name: col.name, documentCount: docCount, indexCount: idxs.length })
      if (col.name === 'storedfiles') storedFileManifestCount = docCount
    }

    const assetManifest = [
      { kind: 'stored_files', count: storedFileManifestCount, note: 'StoredFile metadata records included in encrypted MongoDB archive' },
    ]
    const durationMs = Date.now() - startedMs

    const finalized = await BackupJob.findOneAndUpdate(
      { _id: job._id, status: 'running', lockOwner: fencedOwner },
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
          assetManifest,
          assetBackupCoverage: 'metadata_manifest_only',
          storedFileManifestCount,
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
        { _id: job._id, status: 'running', lockOwner: fencedOwner },
        { $set: { status: 'failed', failureReason: String(err.message || 'Backup execution failed').slice(0, 1000), lockOwner: '', lockUntil: null } }
      )
    }
    throw err
  } finally {
    clearInterval(leaseTimer)
    if (fs.existsSync(tempPlain)) fs.rmSync(tempPlain, { force: true })
    if (conn) await conn.close().catch(() => {})
  }
}

async function verifyBackupRestore(jobId, { actorId, backupDir = DEFAULT_BACKUP_DIR, sourceDbOverride = '' } = {}) {
  const mongorestore = detectMongoTool('mongorestore')
  if (!mongorestore) {
    throw Object.assign(new Error('mongorestore binary is not available on this host'), { status: 503, code: 'MONGORESTORE_UNAVAILABLE' })
  }

  const job = await BackupJob.findById(jobId)
  if (!job) throw Object.assign(new Error('Backup job not found'), { status: 404 })
  if (!job.encrypted || !job.sha256 || !job.sizeBytes || !job.storageRef) {
    throw Object.assign(new Error('Cannot verify restore for metadata-only or unencrypted backup job'), { status: 409, code: 'METADATA_ONLY_BACKUP' })
  }

  const packedBuf = await downloadBackupArchive(job, { backupDir })
  if (sha256Hex(packedBuf) !== job.sha256) {
    throw Object.assign(new Error('Backup archive SHA-256 mismatch; refusing to restore'), { status: 409, code: 'BACKUP_TAMPERED' })
  }

  // Authenticate & decrypt BEFORE writing any plaintext temp file!
  const plainBuf = decryptBuffer(packedBuf)

  const restoreDb = `careflow_hms_restorecheck_${job.backupId.replace(/[^a-zA-Z0-9_]/g, '_')}_${Date.now()}`
  assertIsolatedRestoreDb(restoreDb)

  const tempPlain = path.join(os.tmpdir(), `cf_rst_${job.backupId}_${Date.now()}.archive.gz`)
  const baseUri = resolveBaseMongoUri()
  const sourceDb = sourceDbOverride || job.databaseName
  let dstConn = null
  const startedMs = Date.now()

  try {
    fs.writeFileSync(tempPlain, plainBuf)
    execFileSync(mongorestore, [
      `--uri=${baseUri}`,
      '--gzip',
      `--archive=${tempPlain}`,
      `--nsFrom=${sourceDb}.*`,
      `--nsTo=${restoreDb}.*`,
      '--drop',
    ], { timeout: 60_000, stdio: 'pipe' })

    const dstUri = new URL(baseUri)
    dstUri.pathname = `/${restoreDb}`
    dstConn = await mongoose.createConnection(dstUri.toString()).asPromise()

    let sourceDocCount = 0
    let restoredDocCount = 0
    let collectionCountsMatch = true
    let indexesMatch = true

    for (const col of job.collectionManifest || []) {
      sourceDocCount += Number(col.documentCount || 0)
      const dstCount = await dstConn.db.collection(col.name).countDocuments()
      restoredDocCount += dstCount
      if (dstCount !== Number(col.documentCount || 0)) collectionCountsMatch = false
      const dstIdxs = await dstConn.db.collection(col.name).indexes()
      if (dstIdxs.length < Number(col.indexCount || 0)) indexesMatch = false
    }

    const durationMs = Date.now() - startedMs
    const verificationId = await nextIdentifier('RVF')
    const verification = await RestoreVerification.create({
      verificationId,
      backupJob: job._id,
      targetDatabase: restoreDb,
      status: collectionCountsMatch && indexesMatch ? 'verified' : 'failed',
      sourceDocCount,
      restoredDocCount,
      collectionCountsMatch,
      indexesMatch,
      durationMs,
      notes: `Isolated restore drill into ${restoreDb} (${restoredDocCount}/${sourceDocCount} docs, ${durationMs}ms)`,
      verifiedBy: actorId,
    })

    if (collectionCountsMatch && indexesMatch) {
      job.restoreVerificationStatus = 'verified'
      job.lastRestoreVerifiedAt = new Date()
      job.status = 'restore_verified'
      await job.save()
    }
    return { verification: verification.toObject(), job: job.toObject(), durationMs }
  } finally {
    if (fs.existsSync(tempPlain)) fs.rmSync(tempPlain, { force: true })
    if (dstConn) {
      await dstConn.dropDatabase().catch(() => {})
      await dstConn.close().catch(() => {})
    }
  }
}

module.exports = {
  executeBackupJob,
  verifyBackupRestore,
  deleteBackupArchive,
  getBackupS3Config,
  resolveBackupStorageMode,
  detectMongoTool,
  assertIsolatedRestoreDb,
  DEFAULT_BACKUP_DIR,
}
