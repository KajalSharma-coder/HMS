/**
 * CF-AUDIT-035: Safe dry-run / apply cleanup utility for orphaned BrandingAsset documents.
 * Usage:
 *   node backend/src/scripts/cleanupOrphanBrandingAssets.js           # Dry run (default)
 *   node backend/src/scripts/cleanupOrphanBrandingAssets.js --apply   # Delete confirmed orphans
 */
const path = require('node:path')
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env'), quiet: true })
const mongoose = require('mongoose')
const { connectDatabase } = require('../config/db')
const BrandingAsset = require('../models/BrandingAsset')
const Hospital = require('../models/Hospital')
const Doctor = require('../models/Doctor')

async function findOrphanBrandingAssets() {
  const [hospitals, doctors, assets] = await Promise.all([
    Hospital.find({}).select('settings.branding').lean(),
    Doctor.find({ profilePhoto: { $ne: '' } }).select('profilePhoto').lean(),
    BrandingAsset.find({}).select('_id filename hospital kind sizeBytes createdAt').lean(),
  ])

  const referencedFilenames = new Set()
  for (const h of hospitals) {
    const logoFile = h?.settings?.branding?.logoFile
    const bannerFile = h?.settings?.branding?.bannerFile
    if (logoFile) referencedFilenames.add(logoFile)
    if (bannerFile) referencedFilenames.add(bannerFile)
  }
  for (const d of doctors) {
    const filename = String(d?.profilePhoto || '').split('/photo/')[1]?.split('?')[0]
    if (filename) referencedFilenames.add(filename)
  }

  const orphans = assets.filter((a) => !referencedFilenames.has(a.filename))
  return {
    totalAssets: assets.length,
    referencedCount: referencedFilenames.size,
    orphanCount: orphans.length,
    orphanBytes: orphans.reduce((sum, a) => sum + (Number(a.sizeBytes) || 0), 0),
    orphans,
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  await connectDatabase(undefined, { allowOffline: false, recordDiagnostics: false })
  const report = await findOrphanBrandingAssets()
  console.log(JSON.stringify({
    mode: apply ? 'apply' : 'dry_run',
    totalAssets: report.totalAssets,
    referencedCount: report.referencedCount,
    orphanCount: report.orphanCount,
    orphanBytes: report.orphanBytes,
    sampleFilenames: report.orphans.slice(0, 10).map((o) => o.filename),
  }, null, 2))

  if (apply && report.orphans.length > 0) {
    const result = await BrandingAsset.deleteMany({ _id: { $in: report.orphans.map((o) => o._id) } })
    console.log(JSON.stringify({ deletedCount: result.deletedCount }))
  }
  await mongoose.disconnect()
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message)
    process.exit(1)
  })
}

module.exports = { findOrphanBrandingAssets }
