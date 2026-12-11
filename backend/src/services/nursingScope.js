const Admission = require('../models/Admission')

async function assignedPatientIdsForNurse(hospitalId, user) {
  const or = [{ assignedNurses: user._id }]
  if (user.assignedRooms?.length) or.push({ room: { $in: user.assignedRooms } })
  if (user.assignedWardCategories?.length) or.push({ preferredCategory: { $in: user.assignedWardCategories } })
  const rows = await Admission.find({ hospital: hospitalId, status: 'admitted', $or: or }).select('patient').lean()
  return rows.map(r => r.patient)
}

module.exports = { assignedPatientIdsForNurse }

