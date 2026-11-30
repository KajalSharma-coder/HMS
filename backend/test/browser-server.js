const mongoose = require('mongoose')
const app = require('../src/app')
const { LOCAL_REPLICA_EXPECTED, resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

const EXPECTED = Object.freeze({ ...LOCAL_REPLICA_EXPECTED })

async function verifyTarget(explicitUri) {
  const target = resolveTestTarget(
    explicitUri ? { ...process.env, HMS_TEST_MONGODB_URI: explicitUri, MONGODB_URI: '' } : process.env
  )
  await mongoose.connect(target.uri, { serverSelectionTimeoutMS: 8000 })
  try {
    await verifyConnectedTestDatabase(mongoose.connection, target)
  } catch (error) {
    await mongoose.disconnect().catch(() => {})
    throw error
  }
}

async function start() {
  if (process.env.NODE_ENV !== 'test') throw new Error('Browser test server requires NODE_ENV=test')
  if (process.env.RAZORPAY_MODE !== 'test' || process.env.NOTIFICATION_DELIVERY_MODE !== 'mock') throw new Error('Browser test server requires Razorpay test mode and mocked notifications')
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be set for the synthetic test session')
  await verifyTarget()
  const port = Number(process.env.PORT || 5100)
  const server = app.listen(port, '127.0.0.1', () => process.stdout.write(`Verified isolated browser test database; API bound to 127.0.0.1:${port}.\n`))
  const stop = async () => { server.close(async () => { await mongoose.disconnect(); process.exit(0) }) }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

if (require.main === module) start().catch(async error => { process.stderr.write(`${error.message}\n`); await mongoose.disconnect().catch(() => {}); process.exitCode = 1 })
module.exports = { EXPECTED, verifyTarget }
