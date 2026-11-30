const AuditLog = require('../models/AuditLog')

async function recordAudit(req, { action, hospital, resource, resourceId, metadata }, session) {
  const entry = {
    actor: req.user._id,
    hospital: hospital || req.user.hospital?._id,
    action,
    resource,
    resourceId: resourceId?.toString(),
    ip: req.ip,
    ...(metadata ? { metadata } : {}),
  }
  if (session) await AuditLog.create([entry], { session })
  else await AuditLog.create(entry)
}

module.exports = { recordAudit }
