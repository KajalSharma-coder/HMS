const test = require('node:test')
const assert = require('node:assert/strict')

const { provisionSuperAdmin } = require('../src/scripts/provisionSuperAdmin')
const User = require('../src/models/User')
const Role = require('../src/models/Role')

const STAGING_URI = 'mongodb+srv://stg_user:stg_pass@cluster.mongodb.net/careflow_hms_staging?retryWrites=true&w=majority'

test('Phase 37E: refuses provisioning in development or without operator confirmation', async () => {
  await assert.rejects(
    () => provisionSuperAdmin({
      env: { HMS_DEPLOY_ENV: 'development', HMS_PROVISION_CONFIRM: 'true', HMS_ATLAS_URI: STAGING_URI },
      manageConnection: false,
      ensureIndexes: false,
    }),
    /HMS_DEPLOY_ENV must be explicitly set to "staging" or "production"/
  )

  await assert.rejects(
    () => provisionSuperAdmin({
      env: { HMS_DEPLOY_ENV: 'staging', HMS_ATLAS_URI: STAGING_URI },
      manageConnection: false,
      ensureIndexes: false,
    }),
    /Operator confirmation required/
  )

  await assert.rejects(
    () => provisionSuperAdmin({
      env: {
        HMS_DEPLOY_ENV: 'staging',
        HMS_PROVISION_CONFIRM: 'true',
        HMS_ATLAS_URI: 'mongodb+srv://u:p@c.mongodb.net/careflow_hms_dev',
        HMS_ADMIN_EMAIL: 'ops@careflow.example',
        HMS_ADMIN_PASSWORD: 'StrongPassword@2026!',
      },
      manageConnection: false,
      ensureIndexes: false,
    }),
    /environment_mismatch/
  )

  await assert.rejects(
    () => provisionSuperAdmin({
      env: {
        HMS_DEPLOY_ENV: 'staging',
        HMS_PROVISION_CONFIRM: 'true',
        HMS_ATLAS_URI: STAGING_URI,
        HMS_ADMIN_EMAIL: 'ops@careflow.example',
        HMS_ADMIN_PASSWORD: 'weak',
      },
      manageConnection: false,
      ensureIndexes: false,
    }),
    /Password must be 12-128 characters/
  )
})

test('Phase 37E: hashes password, creates one Super Admin, and blocks duplicate creation or password reset', async () => {
  const origFindOne = User.findOne
  const origExists = User.exists
  const origCreate = User.create
  const origRoleExists = Role.exists
  const origRoleCreate = Role.create

  let storedAdmin = null
  User.findOne = (q) => ({
    select: () => ({
      lean: async () => (q?.role === 'super_admin' ? storedAdmin : null),
    }),
  })
  User.exists = async (q) => Boolean(storedAdmin && q?.email === storedAdmin.email)
  User.create = async (doc) => {
    storedAdmin = { ...doc, _id: 'mock_admin_id' }
    return storedAdmin
  }
  Role.exists = async () => true
  Role.create = async (doc) => doc

  try {
    const res = await provisionSuperAdmin({
      env: {
        HMS_DEPLOY_ENV: 'staging',
        HMS_PROVISION_CONFIRM: 'true',
        HMS_ATLAS_URI: STAGING_URI,
        HMS_ADMIN_EMAIL: 'staging.superadmin@careflow.example',
        HMS_ADMIN_NAME: 'Staging Super Admin',
        HMS_ADMIN_PASSWORD: 'StagingSuper@2026!',
      },
      manageConnection: false,
      ensureIndexes: false,
    })

    assert.equal(res.created, true)
    assert.equal(res.email, 'staging.superadmin@careflow.example')
    assert.ok(storedAdmin)
    assert.equal(storedAdmin.role, 'super_admin')
    assert.notEqual(storedAdmin.password, 'StagingSuper@2026!')
    assert.ok(storedAdmin.password.startsWith('$2'))

    await assert.rejects(
      () => provisionSuperAdmin({
        env: {
          HMS_DEPLOY_ENV: 'staging',
          HMS_PROVISION_CONFIRM: 'true',
          HMS_ATLAS_URI: STAGING_URI,
          HMS_ADMIN_EMAIL: 'second.superadmin@careflow.example',
          HMS_ADMIN_PASSWORD: 'AnotherStrong@2026!',
        },
        manageConnection: false,
        ensureIndexes: false,
      }),
      /Super Admin account already exists/
    )
  } finally {
    User.findOne = origFindOne
    User.exists = origExists
    User.create = origCreate
    Role.exists = origRoleExists
    Role.create = origRoleCreate
  }
})
