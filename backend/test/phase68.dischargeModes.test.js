require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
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
const Payment = require('../src/models/Payment')
const { ROLE_PERMISSIONS } = require('../src/config/constants')

describe('Phase 68 — Simple & Advanced Discharge Modes + Ready Counter', { concurrency: 1 }, () => {
  let server
  let base
  let simpleHospital
  let advHospital
  let simpleAdminCookie
  let simpleDocCookie
  let otherDocCookie
  let advAdminCookie
  let advDocCookie
  let simpleDoc
  let advDoc
  let patient
  let advPatient
  let simpleRoom
  let simpleBed1
  let simpleBed2
  let advRoom
  let advBed

  const signCookie = (user) =>
    `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign(
      { sub: String(user._id) },
      process.env.JWT_SECRET,
      { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' },
    )}`

  async function api(path, method = 'GET', body = undefined, cookie = simpleAdminCookie) {
    return fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  }

  before(async () => {
    assert.ok(process.env.JWT_SECRET?.length >= 32, 'Configure JWT_SECRET before tests')
    await connectDatabase()
    await Promise.all([
      Hospital.init(),
      User.init(),
      Department.init(),
      Doctor.init(),
      Patient.init(),
      Room.init(),
      Bed.init(),
      Admission.init(),
      DischargeRequest.init(),
    ])

    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    simpleHospital = await Hospital.create({
      name: 'P68 Simple Hospital',
      code: `P68S-${stamp}`,
      settings: { requireBillingClearance: false },
    })
    assert.equal(simpleHospital.settings.dischargeMode, 'simple')

    const simpleAdmin = await User.create({
      name: 'P68 Simple Admin',
      email: `p68-sadmin-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'hospital_admin',
      hospital: simpleHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    simpleAdminCookie = signCookie(simpleAdmin)

    const deptS = await Department.create({ name: 'Medicine', slug: `p68s-${stamp}`, hospital: simpleHospital._id })
    const docUserSId = new mongoose.Types.ObjectId()
    const docProfileSId = new mongoose.Types.ObjectId()
    const docUserS = await User.create({
      _id: docUserSId,
      name: 'Dr. Simple One',
      email: `p68-sdoc1-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'doctor',
      hospital: simpleHospital._id,
      department: deptS._id,
      doctorProfileId: docProfileSId,
      customPermissions: [...(ROLE_PERMISSIONS.doctor || []), 'discharges:view', 'discharges:create', 'discharges:edit', 'discharges:approve'],
    })
    simpleDoc = await Doctor.create({
      _id: docProfileSId,
      doctorId: `DOC-P68S1-${stamp}`,
      hospital: simpleHospital._id,
      department: deptS._id,
      user: docUserS._id,
      fullName: 'Dr. Simple One',
      qualification: 'MBBS',
      specialization: 'Medicine',
      experience: 5,
      mobile: '9876501111',
      consultationFees: 500,
    })
    simpleDocCookie = signCookie(docUserS)

    const otherDocUser = await User.create({
      name: 'Dr. Simple Two',
      email: `p68-sdoc2-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'doctor',
      hospital: simpleHospital._id,
      department: deptS._id,
      customPermissions: [...(ROLE_PERMISSIONS.doctor || []), 'discharges:view', 'discharges:approve'],
    })
    await Doctor.create({
      doctorId: `DOC-P68S2-${stamp}`,
      hospital: simpleHospital._id,
      department: deptS._id,
      user: otherDocUser._id,
      fullName: 'Dr. Simple Two',
      qualification: 'MBBS',
      specialization: 'Medicine',
      experience: 3,
      mobile: '9876501112',
      consultationFees: 400,
    })
    otherDocCookie = signCookie(otherDocUser)

    patient = await Patient.create({
      patientId: `HMS-2099-${String(Math.floor(Math.random() * 999999)).padStart(6, '0')}`,
      hospital: simpleHospital._id,
      fullName: 'P68 Simple Patient',
      age: 45,
      gender: 'male',
      mobile: '9876501199',
    })
    simpleRoom = await Room.create({
      hospital: simpleHospital._id,
      roomNumber: `RS-${stamp}`,
      wardName: 'General Ward',
      category: 'general',
      perDayCharge: 1500,
      capacity: 2,
    })
    simpleBed1 = await Bed.create({
      hospital: simpleHospital._id,
      room: simpleRoom._id,
      bedNumber: 'B1',
      category: 'general',
      status: 'occupied',
    })
    simpleBed2 = await Bed.create({
      hospital: simpleHospital._id,
      room: simpleRoom._id,
      bedNumber: 'B2',
      category: 'general',
      status: 'available',
    })

    // Advanced hospital
    advHospital = await Hospital.create({
      name: 'P68 Advanced Hospital',
      code: `P68A-${stamp}`,
      settings: { dischargeMode: 'advanced', requireDepartmentClearances: true, requireBillingClearance: false },
    })
    const advAdmin = await User.create({
      name: 'P68 Adv Admin',
      email: `p68-aadmin-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'hospital_admin',
      hospital: advHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    advAdminCookie = signCookie(advAdmin)
    const deptA = await Department.create({ name: 'Surgery', slug: `p68a-${stamp}`, hospital: advHospital._id })
    const advDocUser = await User.create({
      name: 'Dr. Advanced',
      email: `p68-adoc-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'doctor',
      hospital: advHospital._id,
      department: deptA._id,
      customPermissions: [...(ROLE_PERMISSIONS.doctor || []), 'discharges:view', 'discharges:create', 'discharges:edit', 'discharges:approve'],
    })
    advDoc = await Doctor.create({
      doctorId: `DOC-P68A-${stamp}`,
      hospital: advHospital._id,
      department: deptA._id,
      user: advDocUser._id,
      fullName: 'Dr. Advanced',
      qualification: 'MS',
      specialization: 'Surgery',
      experience: 10,
      mobile: '9876502222',
      consultationFees: 800,
    })
    advDocCookie = signCookie(advDocUser)
    advPatient = await Patient.create({
      patientId: `HMS-2099-${String(Math.floor(Math.random() * 999999)).padStart(6, '0')}`,
      hospital: advHospital._id,
      fullName: 'P68 Advanced Patient',
      age: 50,
      gender: 'female',
      mobile: '9876502299',
    })
    advRoom = await Room.create({
      hospital: advHospital._id,
      roomNumber: `RA-${stamp}`,
      wardName: 'Surgical Ward',
      category: 'semi_private',
      perDayCharge: 2000,
      capacity: 1,
    })
    advBed = await Bed.create({
      hospital: advHospital._id,
      room: advRoom._id,
      bedNumber: 'B1',
      category: 'semi_private',
      status: 'occupied',
    })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  test('Simple Mode: doctor initiates & approves+discharges in one step, marks dept clearances not_applicable, preserves unpaid balance, releases bed & generates PDF', async () => {
    const adm = await Admission.create({
      admissionId: `ADM-P68S-${Date.now()}`,
      hospital: simpleHospital._id,
      patient: patient._id,
      assignedDoctor: simpleDoc._id,
      room: simpleRoom._id,
      bed: simpleBed1._id,
      preferredCategory: 'general',
      admissionDate: new Date(),
      status: 'admitted',
      reason: 'Fever',
    })
    await Bed.updateOne({ _id: simpleBed1._id }, { $set: { currentAdmission: adm._id, status: 'occupied' } })

    const initRes = await api('/discharges', 'POST', {
      admissionId: adm.admissionId,
      proposedDate: new Date().toISOString(),
      reason: 'Recovered well',
    }, simpleDocCookie)
    assert.equal(initRes.status, 201)
    const initJson = await initRes.json()
    const dis = initJson.data.discharge
    assert.equal(dis.clearances.nursing.status, 'not_applicable')
    assert.equal(dis.clearances.pharmacy.status, 'not_applicable')
    assert.equal(dis.clearances.insurance.status, 'not_applicable')
    assert.equal(dis.clearances.handover.status, 'not_applicable')
    assert.equal(dis.clearances.nursing.notes, 'Not required by Simple Discharge policy')

    // Unassigned doctor cannot approve & discharge
    const unauthRes = await api(`/discharges/${dis.dischargeId}/simple-complete`, 'POST', {
      treatmentsSummary: 'IV fluids',
    }, otherDocCookie)
    assert.equal(unauthRes.status, 403)

    // Assigned doctor clicks Approve & Discharge
    const completeRes = await api(`/discharges/${dis.dischargeId}/simple-complete`, 'POST', {
      doctorNotes: 'Afebrile for 48 hours',
      treatmentsSummary: 'Supportive care and antipyretics',
      medicationInstructions: 'Paracetamol SOS',
      dischargeInstructions: 'Hydrate well',
      followUpRecommendations: 'Follow up in 5 days',
    }, simpleDocCookie)
    assert.equal(completeRes.status, 200)
    const completeJson = await completeRes.json()
    assert.equal(completeJson.data.status, 'completed')
    assert.equal(completeJson.data.bedStatus, 'cleaning')
    // Unpaid balance is preserved, never marked paid automatically!
    assert.ok(completeJson.data.billing.pendingAmount > 0)
    assert.equal(completeJson.data.billing.paymentStatus, 'pending')

    const updatedAdm = await Admission.findById(adm._id).lean()
    assert.equal(updatedAdm.status, 'discharged')
    const updatedBed = await Bed.findById(simpleBed1._id).lean()
    assert.equal(updatedBed.status, 'cleaning')
    assert.equal(updatedBed.currentAdmission, null)

    const pdfRes = await api(`/discharges/${dis.dischargeId}/summary.pdf`, 'GET', undefined, simpleDocCookie)
    assert.equal(pdfRes.status, 200)
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf')
  })

  test('Advanced Mode: blocks simple-complete and accurately computes Ready for Discharge counter', async () => {
    const admA = await Admission.create({
      admissionId: `ADM-P68A-${Date.now()}`,
      hospital: advHospital._id,
      patient: advPatient._id,
      assignedDoctor: advDoc._id,
      room: advRoom._id,
      bed: advBed._id,
      preferredCategory: 'semi_private',
      admissionDate: new Date(),
      status: 'admitted',
      reason: 'Post-op care',
    })
    await Bed.updateOne({ _id: advBed._id }, { $set: { currentAdmission: admA._id, status: 'occupied' } })

    const initRes = await api('/discharges', 'POST', {
      admissionId: admA.admissionId,
      proposedDate: new Date().toISOString(),
      reason: 'Ready for post-op discharge',
    }, advDocCookie)
    assert.equal(initRes.status, 201)
    const dis = (await initRes.json()).data.discharge
    assert.equal(dis.clearances.nursing.status, 'pending')
    assert.equal(dis.clearances.handover.status, 'pending')

    // Simple-complete blocked in Advanced Mode
    const blockedSimple = await api(`/discharges/${dis.dischargeId}/simple-complete`, 'POST', {}, advDocCookie)
    assert.equal(blockedSimple.status, 409)

    // Doctor approves & finalizes documentation, while nursing/handover are still pending
    await api(`/discharges/${dis.dischargeId}/doctor-approval`, 'PATCH', { decision: 'approved' }, advDocCookie)
    await api(`/discharges/${dis.dischargeId}/documentation`, 'PATCH', { documentsComplete: true, treatmentsSummary: 'Surgery complete' }, advDocCookie)

    // Ready for Discharge counter MUST be 0 while nursing/handover clearances are pending
    const listBefore = await api('/discharges', 'GET', undefined, advAdminCookie)
    const listBeforeJson = await listBefore.json()
    assert.equal(listBeforeJson.data.summary.ready, 0)
    assert.equal(listBeforeJson.data.dischargePolicy.dischargeMode, 'advanced')

    // Clear nursing & handover -> Ready for Discharge counter becomes 1
    await api(`/discharges/${dis.dischargeId}/clearance`, 'PATCH', { department: 'nursing', status: 'cleared' }, advAdminCookie)
    await api(`/discharges/${dis.dischargeId}/clearance`, 'PATCH', { department: 'handover', status: 'cleared' }, advAdminCookie)
    const listAfter = await api('/discharges', 'GET', undefined, advAdminCookie)
    const listAfterJson = await listAfter.json()
    assert.equal(listAfterJson.data.summary.ready, 1)

    // Update policy via PUT /hospitals/:id to simple -> verify persists cleanly
    const polRes = await api(`/hospitals/${advHospital._id}`, 'PUT', { settings: { dischargeMode: 'simple' } }, advAdminCookie)
    assert.equal(polRes.status, 200)
    assert.equal((await polRes.json()).data.hospital.settings.dischargeMode, 'simple')
  })

  test('Migrated approved & documented request with unpaid balance + billingOverrideReason completes cleanly in Simple Mode', async () => {
    const migHospital = await Hospital.create({
      name: 'P68 Migrated Hospital',
      code: `P68M-${Date.now()}`,
      settings: { dischargeMode: 'simple', requireBillingClearance: true, allowBillingOverride: true, bedReleaseStatus: 'cleaning' },
    })
    const migAdmin = await User.create({
      name: 'P68 Mig Admin',
      email: `p68-madmin-${Date.now()}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'hospital_admin',
      hospital: migHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    const migAdminCookie = signCookie(migAdmin)
    const migDept = await Department.create({ name: 'Cardiology', slug: `p68m-${Date.now()}`, hospital: migHospital._id })
    const migDocUser = await User.create({
      name: 'Dr. Migrated',
      email: `p68-mdoc-${Date.now()}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'doctor',
      hospital: migHospital._id,
      department: migDept._id,
      customPermissions: [...(ROLE_PERMISSIONS.doctor || []), 'discharges:view', 'discharges:edit', 'discharges:approve'],
    })
    const migDoc = await Doctor.create({
      doctorId: `DOC-P68M-${Date.now()}`,
      hospital: migHospital._id,
      department: migDept._id,
      user: migDocUser._id,
      fullName: 'Dr. Migrated',
      qualification: 'MD',
      specialization: 'Cardiology',
      experience: 12,
      mobile: '9876503333',
      consultationFees: 1000,
    })
    const migDocCookie = signCookie(migDocUser)
    const migPatient = await Patient.create({
      patientId: `HMS-2099-${String(Math.floor(Math.random() * 999999)).padStart(6, '0')}`,
      hospital: migHospital._id,
      fullName: 'P68 Migrated Patient',
      age: 60,
      gender: 'male',
      mobile: '9876503399',
    })
    const migRoom = await Room.create({
      hospital: migHospital._id,
      roomNumber: `RM-${Date.now()}`,
      wardName: 'Cardio Ward',
      category: 'general',
      perDayCharge: 1000,
      capacity: 1,
    })
    const migBed = await Bed.create({
      hospital: migHospital._id,
      room: migRoom._id,
      bedNumber: 'B1',
      category: 'general',
      status: 'occupied',
    })
    const migAdm = await Admission.create({
      admissionId: `ADM-P68M-${Date.now()}`,
      hospital: migHospital._id,
      patient: migPatient._id,
      assignedDoctor: migDoc._id,
      room: migRoom._id,
      bed: migBed._id,
      preferredCategory: 'general',
      admissionDate: new Date(),
      status: 'admitted',
      reason: 'Chest pain evaluation',
    })
    await Bed.updateOne({ _id: migBed._id }, { $set: { currentAdmission: migAdm._id } })

    // Simulate a discharge request created earlier under Advanced Mode, already approved & documented
    const migDis = await DischargeRequest.create({
      dischargeId: `DIS-P68M-${Date.now()}`,
      hospital: migHospital._id,
      admission: migAdm._id,
      patient: migPatient._id,
      doctor: migDoc._id,
      initiatedBy: migAdmin._id,
      proposedDate: new Date(),
      reason: 'Stable for discharge',
      status: 'approved',
      doctorApproval: 'approved',
      doctorApprovedAt: new Date(),
      documentsComplete: true,
      isFinalizedSummary: true,
      billing: { roomCharges: 1000, totalAmount: 1000, amountPaid: 0, pendingAmount: 1000, paymentStatus: 'pending' },
      clearances: {
        nursing: { status: 'pending' },
        pharmacy: { status: 'not_applicable' },
        billing: { status: 'pending' },
        insurance: { status: 'not_applicable' },
        handover: { status: 'pending' },
      },
    })

    // Without billingOverrideReason, returns meaningful 409 (not 500)
    const noOverrideRes = await api(`/discharges/${migDis.dischargeId}/simple-complete`, 'POST', {}, migDocCookie)
    assert.equal(noOverrideRes.status, 409)

    // With valid billingOverrideReason, completes atomically & preserves INR 1000 unpaid balance
    const okRes = await api(`/discharges/${migDis.dischargeId}/simple-complete`, 'POST', {
      billingOverrideReason: 'Approved deferred settlement by hospital admin',
      medicallyNecessary: true,
    }, migDocCookie)
    assert.equal(okRes.status, 200)
    const okJson = await okRes.json()
    assert.equal(okJson.data.status, 'completed')
    assert.equal(okJson.data.billing.pendingAmount, 1000)
    assert.equal(okJson.data.billing.paymentStatus, 'pending')
    assert.equal(okJson.data.billing.billingOverrideReason, 'Approved deferred settlement by hospital admin')

    const dbDis = await DischargeRequest.findById(migDis._id).lean()
    assert.equal(dbDis.clearances.nursing.status, 'not_applicable')
    assert.equal(dbDis.clearances.handover.status, 'not_applicable')
    assert.equal(dbDis.clearances.billing.status, 'exceptional_override')

    const dbBed = await Bed.findById(migBed._id).lean()
    assert.equal(dbBed.status, 'cleaning')
    assert.equal(dbBed.currentAdmission, null)
  })

  test('Consistent billing across GET & simple-complete: paid discharge succeeds, partial/manual-cleared stays pending', async () => {
    const payHospital = await Hospital.create({
      name: 'P68 Payment Sync Hospital',
      code: `P68P-${Date.now()}`,
      settings: { dischargeMode: 'simple', requireBillingClearance: true, allowBillingOverride: false, bedReleaseStatus: 'cleaning' },
    })
    const payAdmin = await User.create({
      name: 'P68 Pay Admin',
      email: `p68-padmin-${Date.now()}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'hospital_admin',
      hospital: payHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    const payAdminCookie = signCookie(payAdmin)
    const payDept = await Department.create({ name: 'Ortho', slug: `p68p-${Date.now()}`, hospital: payHospital._id })
    const payDocUser = await User.create({
      name: 'Dr. PaySync',
      email: `p68-pdoc-${Date.now()}@example.test`,
      password: await User.hashPassword('Synthetic-Pass-123!'),
      role: 'doctor',
      hospital: payHospital._id,
      department: payDept._id,
      customPermissions: [...(ROLE_PERMISSIONS.doctor || []), 'discharges:view', 'discharges:edit', 'discharges:approve'],
    })
    const payDoc = await Doctor.create({
      doctorId: `DOC-P68P-${Date.now()}`,
      hospital: payHospital._id,
      department: payDept._id,
      user: payDocUser._id,
      fullName: 'Dr. PaySync',
      qualification: 'MS',
      specialization: 'Ortho',
      experience: 8,
      mobile: '9876504444',
      consultationFees: 500,
    })
    const payDocCookie = signCookie(payDocUser)
    const payPatient = await Patient.create({
      patientId: `HMS-2099-${String(Math.floor(Math.random() * 999999)).padStart(6, '0')}`,
      hospital: payHospital._id,
      fullName: 'P68 Pay Patient',
      age: 42,
      gender: 'female',
      mobile: '9876504499',
    })
    const payRoom = await Room.create({
      hospital: payHospital._id,
      roomNumber: `RP-${Date.now()}`,
      wardName: 'Ortho Ward',
      category: 'general',
      perDayCharge: 1000,
      capacity: 1,
    })
    const payBed = await Bed.create({
      hospital: payHospital._id,
      room: payRoom._id,
      bedNumber: 'B1',
      category: 'general',
      status: 'occupied',
    })
    const payAdm = await Admission.create({
      admissionId: `ADM-P68P-${Date.now()}`,
      hospital: payHospital._id,
      patient: payPatient._id,
      assignedDoctor: payDoc._id,
      room: payRoom._id,
      bed: payBed._id,
      preferredCategory: 'general',
      admissionDate: new Date(),
      status: 'admitted',
      reason: 'Fracture care',
    })
    await Bed.updateOne({ _id: payBed._id }, { $set: { currentAdmission: payAdm._id } })

    const payDis = await DischargeRequest.create({
      dischargeId: `DIS-P68P-${Date.now()}`,
      hospital: payHospital._id,
      admission: payAdm._id,
      patient: payPatient._id,
      doctor: payDoc._id,
      initiatedBy: payAdmin._id,
      proposedDate: new Date(),
      reason: 'Ready',
      status: 'approved',
      doctorApproval: 'approved',
      documentsComplete: true,
      billing: { roomCharges: 0, totalAmount: 0, amountPaid: 0, pendingAmount: 0, paymentStatus: 'paid' },
      clearances: { billing: { status: 'cleared', notes: 'Manual stale' } },
    })

    const list1 = await (await api('/discharges', 'GET', undefined, payAdminCookie)).json()
    const item1 = list1.data.discharges.find((d) => d.dischargeId === payDis.dischargeId)
    assert.equal(item1.billing.pendingAmount, 1000)
    assert.equal(item1.clearances.billing.status, 'pending')

    await Payment.create({
      paymentId: `PAY-P68P1-${Date.now()}`,
      hospital: payHospital._id,
      patient: payPatient._id,
      serviceType: 'discharge',
      serviceReference: payDis._id,
      description: 'Partial discharge bill payment',
      amountPaise: 40000,
      paymentMode: 'upi',
      status: 'captured',
    })
    const list2 = await (await api('/discharges', 'GET', undefined, payAdminCookie)).json()
    const item2 = list2.data.discharges.find((d) => d.dischargeId === payDis.dischargeId)
    assert.equal(item2.billing.amountPaid, 400)
    assert.equal(item2.billing.pendingAmount, 600)
    assert.equal(item2.billing.paymentStatus, 'partially_paid')
    assert.equal(item2.clearances.billing.status, 'pending')

    const partialRes = await api(`/discharges/${payDis.dischargeId}/simple-complete`, 'POST', {}, payDocCookie)
    assert.equal(partialRes.status, 409)

    await Payment.create({
      paymentId: `PAY-P68P2-${Date.now()}`,
      hospital: payHospital._id,
      patient: payPatient._id,
      serviceType: 'discharge',
      serviceReference: payDis._id,
      description: 'Remaining discharge bill payment',
      amountPaise: 60000,
      paymentMode: 'upi',
      status: 'captured',
    })
    const list3 = await (await api('/discharges', 'GET', undefined, payAdminCookie)).json()
    const item3 = list3.data.discharges.find((d) => d.dischargeId === payDis.dischargeId)
    assert.equal(item3.billing.pendingAmount, 0)
    assert.equal(item3.billing.paymentStatus, 'paid')
    assert.equal(item3.clearances.billing.status, 'cleared')

    const paidRes = await api(`/discharges/${payDis.dischargeId}/simple-complete`, 'POST', {}, payDocCookie)
    assert.equal(paidRes.status, 200)
    const paidJson = await paidRes.json()
    assert.equal(paidJson.data.status, 'completed')
    assert.equal(paidJson.data.billing.pendingAmount, 0)
    assert.equal(paidJson.data.billing.amountPaid, 1000)
  })
})

