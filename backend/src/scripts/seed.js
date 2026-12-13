const fs = require('fs')
const path = require('path')
const rootEnvPath = path.resolve(process.cwd(), '.env')
const backendEnvPath = path.resolve(__dirname, '../../.env')
const activeEnvPath = fs.existsSync(rootEnvPath) ? rootEnvPath : (fs.existsSync(backendEnvPath) ? backendEnvPath : null)
if (activeEnvPath) require('dotenv').config({ path: activeEnvPath, override: false })
const mongoose = require('mongoose')
const { connectDatabase } = require('../config/db')
const { resolveDeploymentEnv } = require('../config/dbSecurity')
const User = require('../models/User')
const Hospital = require('../models/Hospital')
const Role = require('../models/Role')
const { ROLE_PERMISSIONS } = require('../config/constants')

async function seed({ manageConnection = true } = {}) {
  const deployEnv = resolveDeploymentEnv()
  if (process.env.NODE_ENV === 'production' || deployEnv === 'production' || deployEnv === 'staging') {
    throw new Error(`Refusing to run development seed script in ${deployEnv} environment`)
  }
  if (manageConnection) await connectDatabase()
  let hospital = await Hospital.findOne({ code: 'CITY-GENERAL' })
  if (!hospital) hospital = await Hospital.create({ name: 'City General Hospital', code: 'CITY-GENERAL', email: 'admin@cityhospital.com', address: 'Development sample organization' })
  const accounts = [
    { name: 'System Administrator', email: 'superadmin@hms.com', role: 'super_admin', hospital: null, password: process.env.SEED_SUPER_ADMIN_PASSWORD || 'SuperAdmin@123' },
    { name: 'Hospital Administrator', email: 'admin@cityhospital.com', role: 'hospital_admin', hospital: hospital._id, password: process.env.SEED_HOSPITAL_ADMIN_PASSWORD || 'HospitalAdmin@123' },
  ]
  for (const account of accounts) {
    if (!await User.exists({ email: account.email })) await User.create({ ...account, password: await User.hashPassword(account.password), customPermissions: [] })
  }
  for (const [key, name, hospitalRef] of [['super_admin', 'Super Admin', null], ['hospital_admin', 'Hospital Admin', hospital._id]]) {
    if (!await Role.exists({ key, hospital: hospitalRef })) await Role.create({ key, name, hospital: hospitalRef, permissions: ROLE_PERMISSIONS[key], isSystem: true })
  }
  console.log('Development accounts are ready. Set SEED_*_PASSWORD values before using outside a local development environment.')
}

if (require.main === module) {
  seed().catch((error) => { console.error(error); process.exitCode = 1 }).finally(() => mongoose.disconnect())
}

module.exports = { seed }
