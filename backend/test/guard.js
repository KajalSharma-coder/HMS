const mongoose = require('mongoose')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const { sanitizeMessage } = require('../src/config/db')

async function main() {
  const target = resolveTestTarget(process.env)
  await mongoose.connect(target.uri, { serverSelectionTimeoutMS: 8000 })
  try {
    const info = await verifyConnectedTestDatabase(mongoose.connection, target)
    process.stdout.write(`Verified isolated test MongoDB (${info.mode}: ${info.dbName}, replicaSet=${info.setName}).\n`)
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((error) => {
  process.stderr.write(`${sanitizeMessage(error?.message || 'Test database guard failed')}\n`)
  process.exitCode = 1
})
