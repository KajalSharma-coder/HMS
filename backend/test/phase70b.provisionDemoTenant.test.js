require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Admission = require('../src/models/Admission')
const DischargeRequest = require('../src/models/DischargeRequest')
const { SaasPayment, SaasInvoice, HospitalSubscription } = require('../src/models/SaasBilling')
const { DEMO_HOSPITAL_CODE, runProvisionDemoTenant } = require('../src/scripts/provisionDemoTenant')

describe('Phase 70B — Production Demo Hospital Seeder Safety & Idempotency', { concurrency: 1 }, () => {
  before(async () => {
    await connectDatabase()
    await Promise.all([
      Hospital.init(),
      User.init(),
      Doctor.init(),
      Patient.init(),
      Admission.init(),
      DischargeRequest.init(),
    ])
    const existing = await Hospital.findOne({ code: DEMO_HOSPITAL_CODE }).lean()
    if (existing) {
      await Promise.all([
        User.deleteMany({ hospital: existing._id }),
        Doctor.deleteMany({ hospital: existing._id }),
        Patient.deleteMany({ hospital: existing._id }),
        Admission.deleteMany({ hospital: existing._id }),
        DischargeRequest.deleteMany({ hospital: existing._id }),
        HospitalSubscription.deleteMany({ hospital: existing._id }),
        Hospital.deleteOne({ _id: existing._id }),
      ])
    }
  })

  after(async () => {
    await mongoose.disconnect()
  })

  test('blocks production target without HMS_DEPLOY_ENV=production and --production', async () => {
    await assert.rejects(
      () => runProvisionDemoTenant({ production: true, env: { NODE_ENV: 'test', HMS_DEPLOY_ENV: 'staging' } }),
      /--production requires HMS_DEPLOY_ENV=production/
    )
    await assert.rejects(
      () => runProvisionDemoTenant({ production: false, env: { NODE_ENV: 'production', HMS_DEPLOY_ENV: 'production' } }),
      /requires explicit --production flag/
    )
    await assert.rejects(
      () =>
        runProvisionDemoTenant({
          production: true,
          apply: true,
          allowCloud: true,
          env: { NODE_ENV: 'production', HMS_DEPLOY_ENV: 'production', HMS_PROD_DB_NAME: 'careflow_hms_prod' },
        }),
      /does not match strict target "careflow_hms_prod"/
    )
  })

  test('dry-run writes nothing, --apply creates isolated DEMO tenant without Digisky revenue, and re-run is idempotent', async () => {
    const dry = await runProvisionDemoTenant({ apply: false, production: true, env: { NODE_ENV: 'test', HMS_DEPLOY_ENV: 'production' } })
    assert.equal(dry.mode, 'DryRun')
    assert.equal(dry.hospitalExists, false)
    assert.equal(await Hospital.countDocuments({ code: DEMO_HOSPITAL_CODE }), 0)

    const saasPayBefore = await SaasPayment.countDocuments({})
    const saasInvBefore = await SaasInvoice.countDocuments({})

    const applied = await runProvisionDemoTenant({ apply: true, allowCloud: true, production: true, env: { NODE_ENV: 'test', HMS_DEPLOY_ENV: 'production' } })
    assert.equal(applied.mode, 'Apply')
    assert.equal(applied.createdCounts.hospital, 1)
    assert.equal(applied.createdCounts.users, 5)
    assert.equal(applied.createdCounts.doctors, 4)
    assert.equal(applied.createdCounts.patients, 5)
    assert.equal(applied.createdCounts.discharges, 1)

    const hosp = await Hospital.findOne({ code: DEMO_HOSPITAL_CODE }).lean()
    assert.equal(hosp.settings.payment.enabled, false)
    assert.equal(hosp.settings.payment.liveApproved, false)
    assert.equal(hosp.settings.notifications.enabled, false)

    // Zero real DIGISKY revenue generated
    assert.equal(await SaasPayment.countDocuments({}), saasPayBefore)
    assert.equal(await SaasInvoice.countDocuments({}), saasInvBefore)

    // Second run is 100% idempotent
    const second = await runProvisionDemoTenant({ apply: true, allowCloud: true, production: true, env: { NODE_ENV: 'test', HMS_DEPLOY_ENV: 'production' } })
    assert.equal(second.hospitalExists, true)
    assert.equal(second.createdCounts.hospital, 0)
    assert.equal(second.createdCounts.users, 0)
    assert.equal(second.createdCounts.doctors, 0)
    assert.equal(second.createdCounts.patients, 0)
  })
})
