#!/usr/bin/env node
/**
 * Careflow HMS — Phase 44B.1A Legacy File Migration Utility
 * Migrates BrandingAsset documents to StoredFile + persistentStorage (S3/R2/local).
 * - Default mode: --dry-run (read-only)
 * - --apply: creates StoredFile records + uploads objects without deleting legacy sources
 * - --rollback: marks migrated StoredFile records deleted and removes uploaded objects
 * - --allow-cloud: required for staging/production databases
 */
require('dotenv').config()
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const BrandingAsset = require('../models/BrandingAsset')
const StoredFile = require('../models/StoredFile')
const storage = require('../services/persistentStorage')
const { validateMongoConnectionSecurity } = require('../config/dbSecurity')

async function runMigration({ mode = 'dry-run', allowCloud = false, uri = process.env.MONGODB_URI } = {}) {
  if (!uri) throw new Error('MONGODB_URI is required')
  const isApply = mode === 'apply'
  const isRollback = mode === 'rollback'

  if (!allowCloud && /mongodb\.net|staging|prod/i.test(uri)) {
    throw new Error('Pass --allow-cloud to run against cloud/staging/production URIs')
  }
  validateMongoConnectionSecurity(uri, { allowInsecureLocal: !allowCloud })

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
  try {
    const assets = await BrandingAsset.find({}).select('hospital kind filename mime data sizeBytes sha256').lean()
    let eligible = 0
    let alreadyMigrated = 0
    let migrated = 0
    let rolledBack = 0
    const errors = []

    if (isRollback) {
      const migratedFiles = await StoredFile.find({ entityType: 'BrandingAsset', status: 'active' })
      for (const f of migratedFiles) {
        await storage.deleteObject({ hospitalId: f.hospital, storageKey: f.storageKey, storageProvider: f.storageProvider })
        f.status = 'deleted'
        f.deletedAt = new Date()
        await f.save()
        rolledBack += 1
      }
      return { mode, database: mongoose.connection.name, totalAssets: assets.length, rolledBack }
    }

    for (const asset of assets) {
      if (!asset.hospital || !Buffer.isBuffer(asset.data) && !asset.data?.buffer) continue
      const buf = Buffer.isBuffer(asset.data) ? asset.data : Buffer.from(asset.data.buffer)
      const checksum = asset.sha256 || storage.sha256Hex(buf)
      const existing = await StoredFile.findOne({ hospital: asset.hospital, entityType: 'BrandingAsset', entityId: String(asset._id), status: 'active' }).lean()
      if (existing) {
        alreadyMigrated += 1
        continue
      }
      eligible += 1
      if (isApply) {
        try {
          const mimeType = asset.mime || asset.contentType || 'image/png'
          const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg'
          const mod = asset.kind === 'doctor_photo' ? 'staff_photo' : 'branding'
          const storageKey = storage.buildModuleObjectKey(asset.hospital, mod, String(asset._id), ext)
          const putRes = await storage.putObject({
            hospitalId: asset.hospital,
            storageKey,
            buffer: buf,
            contentType: mimeType,
            sha256: checksum,
          })
          await StoredFile.create({
            fileId: `FILE-${crypto.randomUUID()}`,
            hospital: asset.hospital,
            module: mod,
            visibility: 'public_branding',
            entityType: 'BrandingAsset',
            entityId: String(asset._id),
            originalFilename: asset.filename || `${mod}.${ext}`,
            contentType: mimeType,
            sizeBytes: buf.length,
            sha256: checksum,
            storageProvider: putRes.provider,
            storageBucket: putRes.bucket || '',
            storageKey,
            status: 'active',
          })
          migrated += 1
        } catch (err) {
          errors.push({ assetId: String(asset._id), error: err.message })
        }
      }
    }

    return {
      mode,
      database: mongoose.connection.name,
      totalAssets: assets.length,
      eligible,
      alreadyMigrated,
      migrated,
      errors,
    }
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const mode = args.includes('--rollback') ? 'rollback' : args.includes('--apply') ? 'apply' : 'dry-run'
  const allowCloud = args.includes('--allow-cloud')
  runMigration({ mode, allowCloud })
    .then((res) => { console.log(JSON.stringify(res, null, 2)); process.exit(res.errors?.length ? 1 : 0) })
    .catch((err) => { console.error(err.message); process.exit(1) })
}

module.exports = { runMigration }
