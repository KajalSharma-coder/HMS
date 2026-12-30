require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const jwt = require('jsonwebtoken')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Room = require('../src/models/Room')
const Bed = require('../src/models/Bed')
const Admission = require('../src/models/Admission')
const DischargeRequest = require('../src/models/DischargeRequest')
const AuditLog = require('../src/models/AuditLog')

describe('Phase 64 — Discharge Status Queue, Clearances, Hold/Resume/Cancel, RBAC & Portal', { concurrency: 1 }, () => {
  let server
  let base
  let hospital
  let otherHospital
  let slug
  let adminCookie
  let doctorCookie
  let nurseCookie
  let pharmCookie
  let acctCookie
  let otherAdminCookie
  let portalToken
  let bed
  let admission
  let dischargeId

  const cookie = (user) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms' })}`
  const api = (path, method = 'GET', body, session = adminCookie, bearer) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: session } : {}),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  before(async () => {
    await connectDatabase()
    await Promise.all([Hospital.init(), User.init(), Department.init(), Doctor.init(), Patient.init(), Room.init(), Bed.init(), Admission.init(), DischargeRequest.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({
      name: 'Phase 64 Discharge Hospital',
      code: `P64-${stamp}`,
      settings: { dischargeMode: 'advanced', bedReleaseStatus: 'cleaning', requireBillingClearance: false },
    })
    otherHospital = await Hospital.create({ name: 'Phase 64 Other Hospital', code: `P64O-${stamp}` })
    slug = hospital.publicSlug
    const hash = await User.hashPassword('Synthetic-Test-Password-123')

    const [admin, docUser, nurse, pharm, acct, otherAdmin] = await Promise.all([
      User.create({ name: 'P64 Admin', email: `p64-admin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospital._id }),
      User.create({ name: 'P64 Doctor', email: `p64-doc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospital._id }),
      User.create({ name: 'P64 Nurse', email: `p64-nurse-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospital._id }),
      User.create({ name: 'P64 Pharm', email: `p64-pharm-${stamp}@example.test`, password: hash, role: 'pharmacist', hospital: hospital._id }),
      User.create({ name: 'P64 Acct', email: `p64-acct-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospital._id }),
      User.create({ name: 'P64 Other Admin', email: `p64-other-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: otherHospital._id }),
    ])

    const dept = await Department.create({ hospital: hospital._id, name: 'General Medicine', slug: `med-${stamp}`, code: `MED-${stamp}` })
    const doctor = await Doctor.create({
      hospital: hospital._id,
      user: docUser._id,
      doctorId: `DOC64-${stamp}`,
      fullName: 'Dr. P64 Clinician',
      department: dept._id,
      specialization: 'Internal Medicine',
      qualification: 'MD',
      experience: 8,
      mobile: `9${String(Date.now()).slice(-9)}`,
      consultationFees: 500,
    })
    await User.updateOne({ _id: docUser._id }, { $set: { doctorProfileId: doctor._id } })

    const patient = await Patient.create({
      hospital: hospital._id,
      patientId: `PAT64-${stamp}`,
      fullName: 'P64 Patient',
      mobile: `9${String(Date.now()).slice(-9)}`,
      gender: 'male',
      age: 42,
    })

    const room = await Room.create({ hospital: hospital._id, roomNumber: `W64-${stamp.slice(-4)}`, category: 'general_ward', capacity: 4, perDayCharge: 1200 })
    bed = await Bed.create({ hospital: hospital._id, room: room._id, bedNumber: `B64-${stamp.slice(-4)}`, category: 'general_ward', status: 'occupied' })
    admission = await Admission.create({
      admissionId: `ADM64-${stamp.slice(-6)}`,
      hospital: hospital._id,
      patient: patient._id,
      assignedDoctor: doctor._id,
      room: room._id,
      bed: bed._id,
      preferredCategory: 'general_ward',
      billingCategory: 'health_insurance',
      reason: 'Fever observation',
      status: 'admitted',
      admissionDate: new Date(Date.now() - 2 * 86400_000),
      roomRatePaise: 120000,
    })
    await Bed.updateOne({ _id: bed._id }, { $set: { currentAdmission: admission._id } })

    adminCookie = cookie(admin)
    doctorCookie = cookie(docUser)
    nurseCookie = cookie(nurse)
    pharmCookie = cookie(pharm)
    acctCookie = cookie(acct)
    otherAdminCookie = cookie(otherAdmin)
    portalToken = jwt.sign({ sub: String(patient._id), hospital: String(hospital._id) }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  test('1. Initiates discharge, populates summary counts, and enforces RBAC on clinical approval and department clearances', async () => {
    const createRes = await api('/discharges', 'POST', {
      admissionId: admission.admissionId,
      proposedDate: new Date().toISOString().slice(0, 10),
      reason: 'Clinically stable for discharge',
    })
    assert.equal(createRes.status, 201)
    const dis = (await createRes.json()).data.discharge
    dischargeId = dis.dischargeId
    assert.equal(dis.status, 'requested')
    assert.equal(dis.clearances.nursing.status, 'pending')
    assert.equal(dis.clearances.insurance.status, 'pending')
    assert.equal(dis.clearances.pharmacy.status, 'not_applicable')

    // Duplicate discharge request rejected
    const dupRes = await api('/discharges', 'POST', {
      admissionId: admission.admissionId,
      proposedDate: new Date().toISOString().slice(0, 10),
      reason: 'Duplicate request',
    })
    assert.equal(dupRes.status, 409)

    // Summary counts returned by GET /discharges
    const listRes = await api('/discharges?queue=clinical_pending')
    assert.equal(listRes.status, 200)
    const listBody = await listRes.json()
    assert.ok(listBody.data.summary.requested >= 1)
    assert.ok(listBody.data.summary.clinicalPending >= 1)
    assert.ok(listBody.data.discharges.some((d) => d.dischargeId === dischargeId))

    // Hospital Admin cannot impersonate doctor clinical approval
    const adminApprove = await api(`/discharges/${dischargeId}/doctor-approval`, 'PATCH', { decision: 'approved' }, adminCookie)
    assert.equal(adminApprove.status, 403)

    // Nurse can clear nursing, cannot clear billing
    const nurseClear = await api(`/discharges/${dischargeId}/clearance`, 'PATCH', { department: 'nursing', status: 'cleared', notes: 'Vitals stable' }, nurseCookie)
    assert.equal(nurseClear.status, 200)
    const nurseBilling = await api(`/discharges/${dischargeId}/clearance`, 'PATCH', { department: 'billing', status: 'cleared' }, nurseCookie)
    assert.equal(nurseBilling.status, 403)

    // Pharmacist cannot clear nursing
    const pharmNursing = await api(`/discharges/${dischargeId}/clearance`, 'PATCH', { department: 'nursing', status: 'cleared' }, pharmCookie)
    assert.equal(pharmNursing.status, 403)

    // Accountant can clear insurance
    const acctIns = await api(`/discharges/${dischargeId}/clearance`, 'PATCH', { department: 'insurance', status: 'cleared', notes: 'TPA approved' }, acctCookie)
    assert.equal(acctIns.status, 200)

    // Cross-tenant hospital admin cannot access or modify
    const crossGet = await api(`/discharges/${dischargeId}`, 'GET', null, otherAdminCookie)
    assert.equal(crossGet.status, 404)
  })

  test('2. Supports Hold, Resume, Cancel & Re-initiation while keeping bed occupied until final discharge', async () => {
    // Put on hold
    const holdRes = await api(`/discharges/${dischargeId}/hold`, 'PATCH', { reason: 'Awaiting repeat blood report' })
    assert.equal(holdRes.status, 200)
    assert.equal((await holdRes.json()).data.discharge.status, 'on_hold')

    // Patient portal reflects on_hold status and holdReason
    const portalRes = await api(`/public/hospitals/${slug}/my-discharge-billing`, 'GET', null, null, portalToken)
    assert.equal(portalRes.status, 200)
    const portalData = (await portalRes.json()).data
    assert.equal(portalData.dischargeRequest.status, 'on_hold')
    assert.equal(portalData.dischargeRequest.holdReason, 'Awaiting repeat blood report')

    // Resume workflow
    const resumeRes = await api(`/discharges/${dischargeId}/resume`, 'PATCH', {})
    assert.equal(resumeRes.status, 200)
    assert.equal((await resumeRes.json()).data.discharge.status, 'requested')

    // Cancel request — bed remains occupied and admission remains admitted
    const cancelRes = await api(`/discharges/${dischargeId}/cancel`, 'PATCH', { reason: 'Patient opted for extended observation' })
    assert.equal(cancelRes.status, 200)
    assert.equal((await cancelRes.json()).data.discharge.status, 'cancelled')
    const bedStillOccupied = await Bed.findById(bed._id)
    assert.equal(bedStillOccupied.status, 'occupied')

    // Re-initiate discharge for same admission
    const reinitRes = await api('/discharges', 'POST', {
      admissionId: admission.admissionId,
      proposedDate: new Date().toISOString().slice(0, 10),
      reason: 'Ready for discharge after observation',
    })
    assert.equal(reinitRes.status, 201)
    const reinitDis = (await reinitRes.json()).data.discharge
    dischargeId = reinitDis.dischargeId
    assert.equal(reinitDis.status, 'requested')
  })

  test('3. Completes full clinical approval, documentation, atomic bed release to cleaning, and audit history', async () => {
    const docApprove = await api(`/discharges/${dischargeId}/doctor-approval`, 'PATCH', {
      decision: 'approved',
      doctorNotes: 'Cleared for home recovery',
      dischargeInstructions: 'Rest and hydrate',
      followUpRecommendations: 'Review in 7 days',
    }, doctorCookie)
    assert.equal(docApprove.status, 200)

    const docSave = await api(`/discharges/${dischargeId}/documentation`, 'PATCH', {
      documentsComplete: true,
      treatmentsSummary: 'IV fluids and antipyretics',
      medicationInstructions: 'Paracetamol SOS',
    }, doctorCookie)
    assert.equal(docSave.status, 200)

    const completeRes = await api(`/discharges/${dischargeId}/complete`, 'PATCH', {})
    assert.equal(completeRes.status, 200)
    const compBody = (await completeRes.json()).data
    assert.equal(compBody.status, 'completed')
    assert.equal(compBody.bedStatus, 'cleaning')

    // Prevent duplicate completion
    const dupComplete = await api(`/discharges/${dischargeId}/complete`, 'PATCH', {})
    assert.equal(dupComplete.status, 404)

    const bedAfter = await Bed.findById(bed._id)
    assert.equal(bedAfter.status, 'cleaning')
    assert.equal(bedAfter.currentAdmission, null)

    const admAfter = await Admission.findById(admission._id)
    assert.equal(admAfter.status, 'discharged')

    const disAfter = await DischargeRequest.findOne({ dischargeId }).lean()
    assert.ok(Array.isArray(disAfter.workflowHistory) && disAfter.workflowHistory.length >= 4)

    const auditCount = await AuditLog.countDocuments({ hospital: hospital._id, resource: 'DischargeRequest', resourceId: disAfter._id })
    assert.ok(auditCount >= 3)
  })

  test('4. Enforces mandatory clearances when enabled via Hospital Admin settings, blocks clinical override, supports exceptional override & concurrent completion safety', async () => {
    // Non-admin cannot change hospital discharge policy
    const nursePolicy = await api(`/hospitals/${hospital._id}`, 'PUT', { settings: { requireDepartmentClearances: true } }, nurseCookie)
    assert.equal(nursePolicy.status, 403)

    // Hospital Admin enables strict department & billing clearances via PUT /hospitals/:id
    const adminPolicy = await api(`/hospitals/${hospital._id}`, 'PUT', { settings: { requireDepartmentClearances: true, requireBillingClearance: true } }, adminCookie)
    assert.equal(adminPolicy.status, 200)
    assert.equal((await adminPolicy.json()).data.hospital.settings.requireDepartmentClearances, true)
    const doc = await Doctor.findOne({ hospital: hospital._id })
    const pt = await Patient.findOne({ hospital: hospital._id })
    const rm = await Room.findOne({ hospital: hospital._id })
    const bed2 = await Bed.create({ hospital: hospital._id, room: rm._id, bedNumber: `B64B-${Date.now().toString().slice(-4)}`, category: 'general_ward', status: 'occupied' })
    const adm2 = await Admission.create({
      admissionId: `ADM64B-${Date.now().toString().slice(-5)}`,
      hospital: hospital._id,
      patient: pt._id,
      assignedDoctor: doc._id,
      room: rm._id,
      bed: bed2._id,
      preferredCategory: 'general_ward',
      billingCategory: 'health_insurance',
      reason: 'Post-op monitoring',
      status: 'admitted',
      admissionDate: new Date(Date.now() - 86400_000),
      roomRatePaise: 150000,
    })
    await Bed.updateOne({ _id: bed2._id }, { $set: { currentAdmission: adm2._id } })

    const disRes = await api('/discharges', 'POST', { admissionId: adm2.admissionId, proposedDate: new Date().toISOString().slice(0, 10), reason: 'Ready for discharge' })
    assert.equal(disRes.status, 201)
    const dis2Id = (await disRes.json()).data.discharge.dischargeId

    // Role-specific queue: doctor sees it awaiting clinical approval
    const docQ = await api('/discharges?myQueue=true', 'GET', null, doctorCookie)
    assert.equal(docQ.status, 200)
    assert.ok((await docQ.json()).data.discharges.some((d) => d.dischargeId === dis2Id))

    // Cannot override clinical authorization
    const clinOv = await api(`/discharges/${dis2Id}/override`, 'PATCH', { department: 'clinical', reason: 'Admin trying to bypass doctor' }, adminCookie)
    assert.equal(clinOv.status, 403)

    // Accountant cannot override nursing
    const acctOv = await api(`/discharges/${dis2Id}/override`, 'PATCH', { department: 'nursing', reason: 'Accountant override attempt' }, acctCookie)
    assert.equal(acctOv.status, 403)

    // Doctor approves & finalizes summary
    assert.equal((await api(`/discharges/${dis2Id}/doctor-approval`, 'PATCH', { decision: 'approved' }, doctorCookie)).status, 200)
    assert.equal((await api(`/discharges/${dis2Id}/documentation`, 'PATCH', { documentsComplete: true, treatmentsSummary: 'Stable' }, doctorCookie)).status, 200)

    // Complete blocked while nursing/insurance/handover clearances are pending
    const blocked = await api(`/discharges/${dis2Id}/complete`, 'PATCH', {})
    assert.equal(blocked.status, 409)

    // Clear nursing & handover, override insurance & medically necessary billing
    assert.equal((await api(`/discharges/${dis2Id}/clearance`, 'PATCH', { department: 'nursing', status: 'cleared' }, nurseCookie)).status, 200)
    assert.equal((await api(`/discharges/${dis2Id}/clearance`, 'PATCH', { department: 'handover', status: 'cleared' }, nurseCookie)).status, 200)
    assert.equal((await api(`/discharges/${dis2Id}/override`, 'PATCH', { department: 'insurance', reason: 'TPA verbal pre-auth confirmed' }, adminCookie)).status, 200)
    assert.equal((await api(`/discharges/${dis2Id}/override`, 'PATCH', { department: 'billing', reason: 'Medically necessary discharge; deferred payment', medicallyNecessary: true }, adminCookie)).status, 200)

    // Concurrent completion safety: only one succeeds, bed is released atomically once
    const [c1, c2] = await Promise.all([
      api(`/discharges/${dis2Id}/complete`, 'PATCH', {}),
      api(`/discharges/${dis2Id}/complete`, 'PATCH', {}),
    ])
    const statuses = [c1.status, c2.status].sort((a, b) => a - b)
    assert.equal(statuses[0], 200)
    assert.ok([404, 409].includes(statuses[1]))
  })
})

