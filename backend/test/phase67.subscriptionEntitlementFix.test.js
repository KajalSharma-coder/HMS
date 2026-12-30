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
const { HospitalSubscription, SaasLifecycleEvent } = require('../src/models/SaasBilling')
const { getHospitalEntitlement } = require('../src/services/saasBilling')
const { ALL_HMS_MODULES, expandEffectiveModules, buildModuleMap } = require('../src/config/saasModules')
const { ROLE_PERMISSIONS } = require('../src/config/constants')

describe('Phase 67 — Subscription Entitlement & Discharge Dependency Fix', { concurrency: 1 }, () => {
  let server
  let base
  let superCookie
  let enterpriseHospital
  let enterpriseAdminCookie
  let basicHospital
  let basicAdminCookie
  let enterpriseSub
  let admissionId

  const signCookie = (user) =>
    `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign(
      { sub: String(user._id) },
      process.env.JWT_SECRET,
      { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' },
    )}`

  async function api(path, method = 'GET', body = undefined, cookie = superCookie) {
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
      HospitalSubscription.init(),
    ])

    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    const superUser = await User.create({
      name: 'P67 Super Admin',
      email: `p67-super-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Super-Pass-123!'),
      role: 'super_admin',
    })
    superCookie = signCookie(superUser)

    enterpriseHospital = await Hospital.create({
      name: 'P67 Enterprise Test Hospital',
      code: `P67ENT-${stamp}`,
      settings: { modules: { patients: true, appointments: true, doctors: true, staff: true, tests: true, admissions: true, pharmacy: true, accounts: true } },
    })
    const entAdmin = await User.create({
      name: 'P67 Ent Admin',
      email: `p67-ent-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Admin-Pass-123!'),
      role: 'hospital_admin',
      hospital: enterpriseHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    enterpriseAdminCookie = signCookie(entAdmin)

    enterpriseSub = await HospitalSubscription.create({
      subscriptionId: `SUB-P67E-${stamp}`,
      hospital: enterpriseHospital._id,
      billingCycle: 'one_time',
      licenseType: 'lifetime_perpetual',
      isPerpetual: true,
      status: 'active',
      planSnapshot: {
        planCode: `AGR/P67/${stamp}`,
        name: 'LIFETIME PERPETUAL Agreement',
        licensingModel: 'lifetime_perpetual',
        enabledModules: ['patients', 'appointments', 'doctors', 'staff', 'tests', 'admissions', 'pharmacy', 'accounts'],
      },
    })

    const dept = await Department.create({ name: 'General Medicine', slug: `p67-gen-${stamp}`, hospital: enterpriseHospital._id })
    const doc = await Doctor.create({
      doctorId: `DOC-P67-${stamp}`,
      hospital: enterpriseHospital._id,
      department: dept._id,
      fullName: 'P67 Doctor',
      qualification: 'MBBS',
      specialization: 'General Medicine',
      experience: 5,
      mobile: '9876502233',
      consultationFees: 500,
    })
    const patient = await Patient.create({
      patientId: `HMS-2099-${String(Math.floor(Math.random() * 999999)).padStart(6, '0')}`,
      hospital: enterpriseHospital._id,
      fullName: 'P67 Admitted Patient',
      age: 40,
      gender: 'male',
      mobile: '9876502244',
    })
    const room = await Room.create({
      hospital: enterpriseHospital._id,
      roomNumber: `R67-${stamp}`,
      wardName: 'General Ward',
      category: 'general',
      perDayCharge: 1000,
      capacity: 1,
    })
    const bed = await Bed.create({
      hospital: enterpriseHospital._id,
      room: room._id,
      bedNumber: 'B1',
      category: 'general',
      status: 'occupied',
    })
    const adm = await Admission.create({
      admissionId: `ADM-P67-${stamp}`,
      hospital: enterpriseHospital._id,
      patient: patient._id,
      assignedDoctor: doc._id,
      room: room._id,
      bed: bed._id,
      preferredCategory: 'general',
      admissionDate: new Date(),
      status: 'admitted',
      reason: 'Observation',
    })
    admissionId = adm.admissionId

    basicHospital = await Hospital.create({
      name: 'P67 Basic Hospital',
      code: `P67BAS-${stamp}`,
    })
    const basicAdmin = await User.create({
      name: 'P67 Basic Admin',
      email: `p67-basic-${stamp}@example.test`,
      password: await User.hashPassword('Synthetic-Admin-Pass-123!'),
      role: 'hospital_admin',
      hospital: basicHospital._id,
      customPermissions: ROLE_PERMISSIONS.hospital_admin || [],
    })
    basicAdminCookie = signCookie(basicAdmin)
    await HospitalSubscription.create({
      subscriptionId: `SUB-P67B-${stamp}`,
      hospital: basicHospital._id,
      billingCycle: 'monthly',
      licenseType: 'subscription',
      status: 'active',
      planSnapshot: {
        planCode: 'BASIC',
        name: 'Basic',
        licensingModel: 'subscription',
        enabledModules: ['dashboard', 'patients', 'appointments', 'accounts'],
      },
    })

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  test('expandEffectiveModules and buildModuleMap normalize aliases and enforce admissions->discharges dependency', () => {
    const expanded = expandEffectiveModules(['admissions', 'bloodbank'])
    assert.ok(expanded.includes('discharges'))
    assert.ok(expanded.includes('nursing'))
    assert.ok(expanded.includes('blood_bank'))
    const map = buildModuleMap(['admissions'])
    assert.equal(map.admissions, true)
    assert.equal(map.discharges, true)
    assert.equal(map.pharmacy, false)
  })

  test('lifetime agreement omitting discharges still allows discharge when admissions enabled, while Basic plan without admissions stays blocked', async () => {
    const ent = await getHospitalEntitlement(enterpriseHospital._id)
    assert.ok(ent.enabledModules.includes('discharges'))

    const disRes = await api('/discharges', 'POST', {
      admissionId: String(admissionId),
      proposedDate: new Date().toISOString(),
      reason: 'Recovered and stable',
    }, enterpriseAdminCookie)
    assert.equal(disRes.status, 201)

    const basicDisRes = await api('/discharges', 'POST', {
      admissionId: String(admissionId),
      proposedDate: new Date().toISOString(),
      reason: 'Should be blocked by Basic plan',
    }, basicAdminCookie)
    assert.equal(basicDisRes.status, 403)
    const basicErr = await basicDisRes.json()
    assert.equal(basicErr.code, 'MODULE_NOT_IN_PLAN')
  })

  test('new lifetime_perpetual quotation defaults to all 24 HMS modules', async () => {
    const qRes = await api('/saas/quotations', 'POST', {
      hospitalId: String(enterpriseHospital._id),
      hospitalName: enterpriseHospital.name,
      licensingModel: 'lifetime_perpetual',
      softwareAmountPaise: 15000000,
    }, superCookie)
    assert.equal(qRes.status, 201)
    const qJson = await qRes.json()
    for (const mod of ALL_HMS_MODULES) {
      assert.ok(qJson.data.quotation.selectedModules.includes(mod), `Missing ${mod}`)
    }
  })

  test('PATCH /saas/subscriptions/:id requires audit reason for module override and syncs Hospital.settings.modules', async () => {
    const missingReasonRes = await api(`/saas/subscriptions/${enterpriseSub._id}`, 'PATCH', {
      enabledModulesOverride: ALL_HMS_MODULES,
    }, superCookie)
    assert.equal(missingReasonRes.status, 400)

    const okRes = await api(`/saas/subscriptions/${enterpriseSub._id}`, 'PATCH', {
      enabledModulesOverride: ALL_HMS_MODULES,
      entitlementReason: 'Sync all Enterprise modules for test hospital',
    }, superCookie)
    assert.equal(okRes.status, 200)

    const updatedHospital = await Hospital.findById(enterpriseHospital._id).lean()
    assert.equal(updatedHospital.settings.modules.discharges, true)
    assert.equal(updatedHospital.settings.modules.blood_bank, true)

    const evt = await SaasLifecycleEvent.findOne({
      subscription: enterpriseSub._id,
      eventType: 'saas.subscription.entitlement_corrected',
    }).lean()
    assert.ok(evt)
  })
})
