require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { SubscriptionPlan } = require('../src/models/SaasBilling')
const { COMMERCIAL_PLANS, runProvisionCommercialPlans } = require('../src/scripts/provisionCommercialPlans')

describe('Phase 70 — Commercial Plan Provisioning Safety Guards', { concurrency: 1 }, () => {
  before(async () => {
    await connectDatabase()
    await SubscriptionPlan.init()
    await SubscriptionPlan.deleteMany({ planCode: { $in: COMMERCIAL_PLANS.map((p) => p.planCode) } })
  })

  after(async () => {
    await mongoose.disconnect()
  })

  test('blocks --production when HMS_DEPLOY_ENV is not production', async () => {
    await assert.rejects(
      () => runProvisionCommercialPlans({ production: true, env: { NODE_ENV: 'test', HMS_DEPLOY_ENV: 'staging' } }),
      /--production requires HMS_DEPLOY_ENV=production/
    )
  })

  test('blocks HMS_DEPLOY_ENV=production without --production in non-test mode', async () => {
    await assert.rejects(
      () => runProvisionCommercialPlans({ production: false, env: { NODE_ENV: 'production', HMS_DEPLOY_ENV: 'production' } }),
      /requires explicit --production flag/
    )
  })

  test('blocks non-test target mismatch against HMS_PROD_DB_NAME', async () => {
    await assert.rejects(
      () =>
        runProvisionCommercialPlans({
          production: true,
          apply: true,
          allowCloud: true,
          env: { NODE_ENV: 'production', HMS_DEPLOY_ENV: 'production', HMS_PROD_DB_NAME: 'careflow_hms_prod' },
        }),
      /does not match strict target "careflow_hms_prod"/
    )
  })

  test('dry-run is default and --apply creates missing plans without overwriting existing ones', async () => {
    const dry = await runProvisionCommercialPlans({ apply: false, production: true, env: { NODE_ENV: 'test', HMS_DEPLOY_ENV: 'production' } })
    assert.equal(dry.mode, 'DryRun')
    assert.equal(dry.target, 'production')
    assert.equal(dry.created.length, COMMERCIAL_PLANS.length)
    assert.equal(await SubscriptionPlan.countDocuments({ planCode: { $in: COMMERCIAL_PLANS.map((p) => p.planCode) } }), 0)

    // Pre-create BASIC with custom name to ensure it is NOT overwritten
    await SubscriptionPlan.create({
      planCode: 'BASIC',
      name: 'Custom Basic Preserved',
      billingCycles: { monthlyPaise: 99900 },
      publicationStatus: 'published',
      isPublic: true,
    })

    const applied = await runProvisionCommercialPlans({ apply: true, allowCloud: true, production: true, env: { NODE_ENV: 'test', HMS_DEPLOY_ENV: 'production' } })
    assert.equal(applied.mode, 'Apply')
    assert.equal(applied.skipped.length, 1)
    assert.equal(applied.skipped[0], 'BASIC')
    assert.equal(applied.created.length, COMMERCIAL_PLANS.length - 1)

    const basic = await SubscriptionPlan.findOne({ planCode: 'BASIC' }).lean()
    assert.equal(basic.name, 'Custom Basic Preserved')
    assert.equal(basic.publicationStatus, 'published')
  })
})
