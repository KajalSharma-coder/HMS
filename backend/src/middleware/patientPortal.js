const jwt = require('jsonwebtoken')
const Patient = require('../models/Patient')
const Hospital = require('../models/Hospital')

async function requirePatientPortal(req, res, next) {
  try {
    const header = req.get('authorization') || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (!token) return res.status(401).json({ success: false, message: 'Please verify your patient details first' })
    const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'careflow-hms', audience: 'hms-patient-portal', algorithms: ['HS256'] })
    const [patient, hospital] = await Promise.all([Patient.findOne({ _id: payload.sub, hospital: payload.hospital, isActive: true }).select('_id hospital authVersion'), Hospital.findOne({ _id: payload.hospital, publicSlug: req.params.slug, isActive: true }).select('_id')])
    if (!patient || !hospital) return res.status(401).json({ success: false, message: 'Patient access is no longer available' })
    if (Number(patient.authVersion || 0) !== Number(payload.authVersion || 0)) {
      return res.status(401).json({ success: false, message: 'Session expired after security update. Please sign in again.' })
    }
    req.patientPortal = { patientId: patient._id, hospitalId: hospital._id }
    return next()
  } catch (error) {
    if (['JsonWebTokenError', 'TokenExpiredError'].includes(error.name)) return res.status(401).json({ success: false, message: 'Patient verification expired. Verify again.' })
    return next(error)
  }
}
module.exports = { requirePatientPortal }
