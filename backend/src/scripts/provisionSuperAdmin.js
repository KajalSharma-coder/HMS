const readline = require('node:readline')
const mongoose = require('mongoose')
const { connectDatabase } = require('../config/db')
const { resolveDeploymentEnv, validateMongoConnectionSecurity } = require('../config/dbSecurity')
const User = require('../models/User')
const Role = require('../models/Role')
const { ROLE_PERMISSIONS } = require('../config/constants')
const { syncAllIndexes } = require('./syncIndexes')

const STRONG_PW_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,128}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    const origWrite = rl._writeToOutput
    rl._writeToOutput = function muted(str) {
      if (str.includes(question)) origWrite.call(this, str)
    }
    rl.question(question, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

async function provisionSuperAdmin({
  env = process.env,
  manageConnection = true,
  ensureIndexes = true,
} = {}) {
  const deployEnv = resolveDeploymentEnv(env)
  if (!['staging', 'production'].includes(deployEnv)) {
    throw new Error(`HMS_DEPLOY_ENV must be explicitly set to "staging" or "production" (received "${deployEnv}")`)
  }

  const confirmed = env.HMS_PROVISION_CONFIRM === 'true' || process.argv.includes('--confirm')
  if (!confirmed) {
    throw new Error('Operator confirmation required: pass --confirm or set HMS_PROVISION_CONFIRM=true')
  }

  const uri = env.HMS_ATLAS_URI || env.MONGODB_URI
  const sec = validateMongoConnectionSecurity(uri, deployEnv)
  if (!sec.ok) {
    throw new Error(`Database security validation failed (${sec.failureCategory}): ${sec.message}`)
  }

  const email = String(env.HMS_ADMIN_EMAIL || '').trim().toLowerCase()
  const name = String(env.HMS_ADMIN_NAME || 'System Administrator').trim()
  let password = String(env.HMS_ADMIN_PASSWORD || '')

  if (!EMAIL_RE.test(email)) {
    throw new Error('Valid HMS_ADMIN_EMAIL is required')
  }
  if (!password && process.stdin.isTTY) {
    password = await promptHidden('Enter strong Super Admin password (min 12 chars, upper/lower/digit/symbol): ')
  }
  if (!STRONG_PW_RE.test(password)) {
    throw new Error('Password must be 12-128 characters and include uppercase, lowercase, digit, and symbol')
  }

  if (manageConnection) {
    await connectDatabase(uri, { allowOffline: false, recordDiagnostics: false })
  }

  try {
    const existingSuperAdmin = await User.findOne({ role: 'super_admin' }).select('_id email').lean()
    if (existingSuperAdmin) {
      throw new Error('A Super Admin account already exists in this database; refusing duplicate creation or password reset')
    }
    const existingEmail = await User.exists({ email })
    if (existingEmail) {
      throw new Error('An account with this email already exists; refusing overwrite')
    }

    if (ensureIndexes) {
      await syncAllIndexes({ dropExisting: false })
    }

    const passwordHash = await User.hashPassword(password)
    const user = await User.create({
      name,
      email,
      role: 'super_admin',
      hospital: null,
      password: passwordHash,
      customPermissions: [],
      isActive: true,
      mustChangePassword: false,
    })

    if (!(await Role.exists({ key: 'super_admin', hospital: null }))) {
      await Role.create({
        key: 'super_admin',
        name: 'Super Admin',
        hospital: null,
        permissions: ROLE_PERMISSIONS.super_admin,
        isSystem: true,
      })
    }

    return {
      created: true,
      deployEnv,
      dbName: mongoose.connection.name || sec.dbName,
      email: user.email,
      role: user.role,
    }
  } finally {
    if (manageConnection) {
      await mongoose.disconnect()
    }
  }
}

if (require.main === module) {
  provisionSuperAdmin()
    .then((res) => {
      console.log(`[admin:provision] Super Admin provisioned successfully (env=${res.deployEnv}, db=${res.dbName}, email=${res.email}).`)
    })
    .catch((err) => {
      console.error('[admin:provision] Failed:', err?.message || err)
      process.exitCode = 1
    })
}

module.exports = { provisionSuperAdmin }

