#!/usr/bin/env node
/**
 * Careflow HMS — Safe Commercial Plan Setup Utility
 * Provisions BASIC, PRO, PREMIUM, and LIFETIME offerings as DRAFTS.
 * - DryRun by default (read-only)
 * - Explicit --apply mode required to create missing plans
 * - Strict staging target guard (careflow_hms_staging, or careflow_hms_phase7_test in NODE_ENV=test)
 * - Never deletes records or overwrites existing plans/subscriptions
 */
const mongoose = require('mongoose')
const { SubscriptionPlan } = require('../models/SaasBilling')
const { ALL_HMS_MODULES } = require('../config/saasModules')

const COMMERCIAL_PLANS = [
  {
    planCode: 'BASIC',
    name: 'Basic',
    publicTitle: 'Basic',
    targetCategory: 'OPD & Clinic Starter',
    description: 'Essential clinic operations: Dashboard, Patients, Appointments, and Accounts.',
    licensingModel: 'subscription',
    displayOrder: 10,
    isRecommended: false,
    allowDirectPurchase: true,
    allowContactSales: true,
    billingCycles: {
      monthlyPaise: 300000,   // INR 3,000
      quarterlyPaise: 700000, // INR 7,000
      yearlyPaise: 1500000,   // INR 15,000
    },
    oneTimePaise: 0,
    setupFeePaise: 2000000,   // INR 20,000
    gstRatePercent: 18,
    supportedBillingCycles: ['monthly', 'quarterly', 'yearly'],
    enabledModules: ['dashboard', 'patients', 'appointments', 'accounts'],
    publicFeatures: ['Dashboard', 'Patients', 'Appointments', 'Accounts & GST Billing'],
  },
  {
    planCode: 'PRO',
    name: 'Pro',
    publicTitle: 'Pro',
    targetCategory: 'Growing Hospitals',
    description: 'Recommended multi-doctor hospital suite with Staff, Workspace, and Accounts.',
    licensingModel: 'subscription',
    displayOrder: 20,
    isRecommended: true,
    allowDirectPurchase: true,
    allowContactSales: true,
    billingCycles: {
      monthlyPaise: 500000,    // INR 5,000
      quarterlyPaise: 1100000, // INR 11,000
      yearlyPaise: 2500000,    // INR 25,000
    },
    oneTimePaise: 0,
    setupFeePaise: 2000000,    // INR 20,000
    gstRatePercent: 18,
    supportedBillingCycles: ['monthly', 'quarterly', 'yearly'],
    enabledModules: ['dashboard', 'patients', 'appointments', 'doctors', 'staff', 'my_workspace', 'accounts'],
    publicFeatures: ['Dashboard', 'Patients', 'Appointments', 'Doctors & Staff', 'My Workspace', 'Accounts & GST Billing'],
  },
  {
    planCode: 'PREMIUM',
    name: 'Premium',
    publicTitle: 'Premium',
    targetCategory: 'Full Multi-Specialty Hospital',
    description: 'Complete Careflow HMS clinical, diagnostic, pharmacy, IPD, OT, and billing suite.',
    licensingModel: 'subscription',
    displayOrder: 30,
    isRecommended: false,
    allowDirectPurchase: true,
    allowContactSales: true,
    billingCycles: {
      monthlyPaise: 700000,    // INR 7,000
      quarterlyPaise: 1500000, // INR 15,000
      yearlyPaise: 3500000,    // INR 35,000
    },
    oneTimePaise: 0,
    setupFeePaise: 2000000,    // INR 20,000
    gstRatePercent: 18,
    supportedBillingCycles: ['monthly', 'quarterly', 'yearly'],
    enabledModules: ALL_HMS_MODULES,
    publicFeatures: ['All Core Clinical & Admin Modules', 'Lab, Radiology & Pharmacy', 'IPD, OT & Emergency', 'Insurance & TPA', 'Backup & Exports'],
  },
  {
    planCode: 'LIFETIME',
    name: 'Lifetime Software License',
    publicTitle: 'Lifetime Software License',
    targetCategory: 'Perpetual Enterprise License',
    description: 'One-time perpetual Careflow HMS license with all modules. AMC & hosting billed separately.',
    licensingModel: 'lifetime_perpetual',
    displayOrder: 40,
    isRecommended: false,
    allowDirectPurchase: false,
    allowContactSales: true,
    billingCycles: {
      monthlyPaise: 0,
      quarterlyPaise: 0,
      yearlyPaise: 0,
    },
    oneTimePaise: 15000000,    // INR 150,000
    setupFeePaise: 0,          // INR 0 additional setup fee
    gstRatePercent: 18,        // INR 27,000 GST -> INR 177,000 total
    supportedBillingCycles: ['one_time'],
    enabledModules: ALL_HMS_MODULES,
    publicFeatures: ['Perpetual Software License', 'All Existing HMS Modules', 'Independent Optional AMC & Hosting'],
  },
]

async function runProvisionCommercialPlans({
  apply = false,
  allowCloud = false,
  production = false,
  expectedDb = undefined,
  env = process.env,
} = {}) {
  const dbName = mongoose.connection?.db?.databaseName || mongoose.connection?.name || ''
  const deployEnv = String(env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  const isTest = String(env.NODE_ENV || '').trim().toLowerCase() === 'test' && dbName === 'careflow_hms_phase7_test'

  if (production && deployEnv !== 'production') {
    throw new Error('ABORTED: --production requires HMS_DEPLOY_ENV=production.')
  }
  if (!production && deployEnv === 'production' && !isTest) {
    throw new Error('ABORTED: HMS_DEPLOY_ENV=production requires explicit --production flag.')
  }

  const prodDb = String(env.HMS_PROD_DB_NAME || 'careflow_hms_prod').trim()
  const targetDb = expectedDb || (production ? prodDb : 'careflow_hms_staging')

  if (!isTest && dbName !== targetDb) {
    throw new Error(`ABORTED: Connected database "${dbName}" does not match strict target "${targetDb}".`)
  }
  if (!isTest && apply && !allowCloud) {
    throw new Error(`ABORTED: --apply against ${production ? 'production' : 'staging'} requires explicit --allow-cloud flag.`)
  }
  if (!isTest && apply && production && (!allowCloud || deployEnv !== 'production')) {
    throw new Error('ABORTED: Production --apply requires HMS_DEPLOY_ENV=production, --production, and --allow-cloud.')
  }

  const report = {
    database: dbName,
    target: production ? 'production' : 'staging',
    mode: apply ? 'Apply' : 'DryRun',
    conflicts: [],
    created: [],
    skipped: [],
  }

  for (const spec of COMMERCIAL_PLANS) {
    const existing = await SubscriptionPlan.findOne({ planCode: spec.planCode }).lean()
    if (existing) {
      report.conflicts.push({
        planCode: spec.planCode,
        existingId: String(existing._id),
        publicationStatus: existing.publicationStatus,
        reason: 'Plan code already exists; preserved without modification',
      })
      report.skipped.push(spec.planCode)
      continue
    }

    if (apply) {
      const created = await SubscriptionPlan.create({
        ...spec,
        publicationStatus: 'draft',
        isPublic: false,
        isActive: true,
        isTestPlan: false,
      })
      report.created.push({ planCode: created.planCode, id: String(created._id), publicationStatus: created.publicationStatus })
    } else {
      report.created.push({ planCode: spec.planCode, publicationStatus: 'draft', dryRun: true })
    }
  }

  return report
}

if (require.main === module) {
  const apply = process.argv.includes('--apply')
  const allowCloud = process.argv.includes('--allow-cloud')
  const production = process.argv.includes('--production')
  const uri = process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || ''
  if (!uri) {
    console.error('ERROR: Set MONGODB_URI or HMS_ATLAS_URI to the target database.')
    process.exit(1)
  }
  mongoose.connect(uri, { autoIndex: false, autoCreate: false })
    .then(() => runProvisionCommercialPlans({ apply, allowCloud, production }))
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error(err?.message || err)
      process.exitCode = 1
    })
    .finally(() => mongoose.disconnect().catch(() => {}))
}

module.exports = { COMMERCIAL_PLANS, ALL_HMS_MODULES, runProvisionCommercialPlans }

