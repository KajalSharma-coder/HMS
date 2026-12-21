const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const mongoose = require('mongoose')
const { BackupJob, RestoreVerification } = require('../models/Backup')
const { encryptBuffer, decryptBuffer, sha256Hex } = require('./backupCrypto')
const { nextIdentifier } = require('./sequence')

const DEFAULT_BACKUP_DIR = process.env.BACKUP_LOCAL_DIR
  ? path.resolve(process.env.BACKUP_LOCAL_DIR)
  : path.resolve(__dirname, '../../../.private_backups')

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
  const mongodump = detectMongoTool('mongodump')
  if (!mongodump) {
    throw Object.assign(new Error('mongodump binary is not available on this host'), { status: 503, code: 'MONGODUMP_UNAVAILABLE' })
  }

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
  const safeDir = path.resolve(backupDir)
  fs.mkdirSync(safeDir, { recursive: true })

  const tempPlain = path.join(os.tmpdir(), `cf_bkp_${job.backupId}_${fenceId}_${Date.now()}.archive.gz`)
  const encFileName = `${job.backupId}.${fenceId}.archive.gz.cfbk`
  const encPath = path.resolve(safeDir, encFileName)

  let conn = null
  try {
    execFileSync(mongodump, [`--uri=${baseUri}`, `--db=${targetDb}`, '--gzip', `--archive=${tempPlain}`], { timeout: 60_000, stdio: 'pipe' })
    const plainBuf = fs.readFileSync(tempPlain)
    if (!plainBuf || plainBuf.length === 0) {
      throw Object.assign(new Error('mongodump produced an empty archive'), { status: 500 })
    }

    const enc = encryptBuffer(plainBuf)
    fs.writeFileSync(encPath, enc.buffer)
    const diskHash = sha256Hex(fs.readFileSync(encPath))
    if (diskHash !== enc.sha256) {
      throw Object.assign(new Error('Encrypted archive post-write SHA-256 verification failed'), { status: 500 })
    }

    // Collect collection manifest from source DB
    const dbUri = new URL(baseUri)
    dbUri.pathname = `/${targetDb}`
    conn = await mongoose.createConnection(dbUri.toString()).asPromise()
    const cols = await conn.db.listCollections({}, { nameOnly: true }).toArray()
    const manifest = []
    for (const col of cols) {
      const [docCount, idxs] = await Promise.all([
        conn.db.collection(col.name).countDocuments(),
        conn.db.collection(col.name).indexes(),
      ])
      manifest.push({ name: col.name, documentCount: docCount, indexCount: idxs.length })
    }

    const finalized = await BackupJob.findOneAndUpdate(
      { _id: job._id, status: 'running', lockOwner: fencedOwner },
      {
        $set: {
          encrypted: true,
          encryptionVersion: enc.version,
          encryptionKeyId: enc.keyId,
          sizeBytes: enc.sizeBytes,
          sha256: enc.sha256,
          storageProvider: 'local_operator',
          storageRef: encFileName,
          collectionManifest: manifest,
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

  const safeDir = path.resolve(backupDir)
  const encPath = path.resolve(safeDir, path.basename(job.storageRef))
  if (!encPath.startsWith(safeDir + path.sep) || !fs.existsSync(encPath)) {
    throw Object.assign(new Error('Encrypted backup archive file not found'), { status: 404 })
  }

  const packedBuf = fs.readFileSync(encPath)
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
  detectMongoTool,
  assertIsolatedRestoreDb,
  DEFAULT_BACKUP_DIR,
}
