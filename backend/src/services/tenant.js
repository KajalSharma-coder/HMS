const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const AuditLog = require('../models/AuditLog')

async function resolveHospital(req, requestedId) {
  if (req.user.role !== 'super_admin') {
    const id = req.user.hospital?._id
    if (!id || !mongoose.isValidObjectId(id)) return { error: 'Hospital scope is required', status: 403 }
    return { hospitalId: id }
  }
  if (!requestedId || !mongoose.isValidObjectId(requestedId)) return { error: 'Select a valid hospital', status: 400 }
  const hospital = await Hospital.findOne({ _id: requestedId, isActive: true }).select('_id')
  if (!hospital) return { error: 'Active hospital not found', status: 404 }
  return { hospitalId: hospital._id }
}

function hospitalFilter(req, requestedId) {
  if (req.user.role !== 'super_admin') return { hospital: req.user.hospital?._id }
  if (!requestedId || !mongoose.isValidObjectId(requestedId)) return { hospital: null }
  if (req.method === 'GET' && !req.platformSupportReadAuditRegistered) {
    req.platformSupportReadAuditRegistered = true
    req.res.once('finish', () => {
      if (req.res.statusCode >= 200 && req.res.statusCode < 300) {
        void AuditLog.create({ actor: req.user._id, hospital: requestedId, action: 'platform.support.read', resource: 'TenantRecords', ip: req.ip, metadata: { path: req.path } }).catch(() => {})
      }
    })
  }
  return { hospital: requestedId }
}

module.exports = { resolveHospital, hospitalFilter }
