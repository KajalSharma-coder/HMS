const fs = require('node:fs')
const path = require('node:path')
const rootEnvPath = path.resolve(process.cwd(), '.env')
const backendEnvPath = path.resolve(__dirname, '../../.env')
const activeEnvPath = fs.existsSync(rootEnvPath) ? rootEnvPath : (fs.existsSync(backendEnvPath) ? backendEnvPath : null)
if (activeEnvPath) require('dotenv').config({ path: activeEnvPath, override: false })

const mongoose = require('mongoose')
const { connectDatabase } = require('../config/db')

async function syncAllIndexes({ dropExisting = false } = {}) {
  await connectDatabase(undefined, { allowOffline: false, recordDiagnostics: false })
  const modelsDir = path.resolve(__dirname, '../models')
  for (const file of fs.readdirSync(modelsDir)) {
    if (file.endsWith('.js')) require(path.join(modelsDir, file))
  }
  const results = []
  for (const modelName of mongoose.modelNames()) {
    const model = mongoose.model(modelName)
    if (dropExisting) {
      await model.syncIndexes()
    } else {
      await model.createIndexes()
    }
    results.push(modelName)
  }
  return results
}

if (require.main === module) {
  const dropExisting = process.argv.includes('--sync')
  syncAllIndexes({ dropExisting })
    .then((models) => {
      console.log(`[db:indexes] Verified ${models.length} model indexes (${dropExisting ? 'syncIndexes' : 'createIndexes'}).`)
    })
    .catch((err) => {
      console.error('[db:indexes] Index verification failed:', err?.message || err)
      process.exitCode = 1
    })
    .finally(() => mongoose.disconnect())
}

module.exports = { syncAllIndexes }

