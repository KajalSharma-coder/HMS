const crypto = require('node:crypto')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const AuditLog = require('../src/models/AuditLog')
const { verifyTarget } = require('./browser-server')

const created = { hospitals: [], users: [], patients: [], auditLogs: [] }
let identity

async function createFixture() {
  if (process.env.NODE_ENV !== 'test' || process.env.RAZORPAY_MODE !== 'test' || process.env.NOTIFICATION_DELIVERY_MODE !== 'mock') throw new Error('Fixture is available only in isolated test mode')
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('Explicit isolated database and test authentication configuration are required')
  await verifyTarget()
  const stamp = crypto.randomUUID()
  const hospital = await Hospital.create({ name: `Browser Test ${stamp}`, code: `BT-${stamp.slice(0, 12)}` })
  created.hospitals.push(hospital._id)
  const password = crypto.randomBytes(24).toString('base64url')
  const user = await User.create({ name: 'Synthetic Browser Administrator', email: `browser-${stamp}@example.test`, password: await User.hashPassword(password), role: 'hospital_admin', hospital: hospital._id })
  created.users.push(user._id)
  identity = { email: user.email, password, hospitalId: String(hospital._id) }
  return { ...identity }
}

async function resumeExistingPatientFixture({ hospitalId, patientMongoId, patientPublicId }) {
  if (process.env.NODE_ENV !== 'test' || process.env.RAZORPAY_MODE !== 'test' || process.env.NOTIFICATION_DELIVERY_MODE !== 'mock') throw new Error('Fixture is available only in isolated test mode')
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('Explicit isolated database and test authentication configuration are required')
  if (!/^[a-f\d]{24}$/i.test(String(hospitalId)) || !/^[a-f\d]{24}$/i.test(String(patientMongoId)) || patientPublicId !== 'HMS-2026-000201') throw new Error('Refusing resume: identifiers do not match the approved existing synthetic patient')
  await verifyTarget()

  const hospital = await Hospital.findById(hospitalId).select('_id').lean()
  if (!hospital) throw new Error('Refusing resume: exact fixture hospital was not found')
  const patient = await Patient.findOne({ _id: patientMongoId, hospital: hospitalId, patientId: patientPublicId, isActive: true }).select('_id patientId hospital isActive').lean()
  if (!patient) throw new Error('Refusing resume: exact active patient and hospital ownership could not be verified')
  const users = await User.find({
    hospital: hospitalId,
    name: 'Synthetic Browser Administrator',
    role: 'hospital_admin',
    isActive: true,
    email: /^browser-[a-f\d-]+@example\.test$/i,
  }).limit(2)
  if (users.length !== 1) throw new Error(`Refusing resume: expected exactly one active synthetic administrator in the fixture hospital; found ${users.length}`)

  const password = crypto.randomBytes(24).toString('base64url')
  users[0].password = await User.hashPassword(password)
  await users[0].save()
  identity = { email: users[0].email, password, hospitalId: String(hospital._id) }
  created.hospitals.push(hospital._id)
  created.users.push(users[0]._id)
  track('patients', patient._id)
  return { ...identity, patientMongoId: String(patient._id), patientPublicId: patient.patientId }
}

function track(collection, id) {
  if (!Object.hasOwn(created, collection) || !['hospitals', 'users', 'patients', 'auditLogs'].includes(collection)) throw new Error('Unsupported fixture collection')
  if (!id) throw new Error('An explicit created record ID is required')
  if (collection === 'patients') {
    const normalized = String(id)
    if (!/^[a-f\d]{24}$/i.test(normalized)) throw new Error('Patient ownership must use the exact Mongo record ID returned by creation')
    if (created.patients.some(record => record.id === normalized)) throw new Error('Patient ID is already registered in this test cleanup ledger')
    created.patients.push({ id: normalized, hospitalId: String(created.hospitals[0]) })
    return
  }
  created[collection].push(id)
}

async function cleanup() {
  if (!identity || created.hospitals.length !== 1) throw new Error('Refusing cleanup without the active owned fixture identity')
  const hospitalId = String(created.hospitals[0])
  const outcomes = []
  for (const record of created.patients) {
    if (record.hospitalId !== hospitalId) throw new Error(`Refusing patient cleanup for ${record.id}: fixture ownership mismatch`)
    const patient = await Patient.findOne({ _id: record.id, hospital: hospitalId }).select('_id patientId isActive').lean()
    if (!patient) { outcomes.push({ id: record.id, outcome: 'already_absent' }); continue }
    // Patients have a supported deactivate operation, not a permanent-delete API.
    // Preserve audit/history and avoid deleting records that may have acquired relationships.
    outcomes.push({ id: patient.patientId, outcome: 'retained_inactive_orphan_review', mongoId: record.id })
  }
  for (const id of created.auditLogs) {
    const result = await AuditLog.deleteOne({ _id: id, hospital: hospitalId })
    outcomes.push({ id: String(id), outcome: result.deletedCount === 1 ? 'deleted' : 'already_absent' })
  }
  // Keep fixture user/hospital so retained patient records remain tenant-resolvable.
  return outcomes
}

module.exports = { createFixture, resumeExistingPatientFixture, track, cleanup }
