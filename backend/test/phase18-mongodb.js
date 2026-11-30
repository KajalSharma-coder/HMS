const mongoose = require('mongoose')
const path = require('node:path')

const HOST = '127.0.0.1:27018'
const DATABASE = 'careflow_hms_phase7_test'
const REPLICA_SET = 'hmsP7'
const DBPATH = process.env.HMS_PHASE18_DBPATH

function assertConfig() {
  const uri = process.env.MONGODB_URI
  const expectedUri = `mongodb://${HOST}/${DATABASE}?replicaSet=${REPLICA_SET}`
  if (uri !== expectedUri) throw new Error('Refusing MongoDB operation: MONGODB_URI is not the exact isolated Phase 18 test URI')
  if (!DBPATH || !path.isAbsolute(DBPATH)) throw new Error('Refusing MongoDB operation: isolated dedicated test dbPath is missing')
}

async function checkServer(admin) {
  const options = await admin.command({ getCmdLineOpts: 1 })
  const parsed = options.parsed || {}
  const dbPath = path.resolve(parsed.storage?.dbPath || parsed.args?.[parsed.args.indexOf('--dbpath') + 1] || '')
  const port = Number(parsed.net?.port || parsed.args?.[parsed.args.indexOf('--port') + 1])
  const setName = parsed.replication?.replSetName || parsed.replication?.replSet || parsed.args?.[parsed.args.indexOf('--replSet') + 1]
  if (dbPath.toLowerCase() !== path.resolve(DBPATH).toLowerCase() || port !== 27018 || setName !== REPLICA_SET) {
    throw new Error('Refusing MongoDB operation: listener is not the isolated Phase 18 dbPath/port/replica set')
  }
  return admin.command({ hello: 1 })
}

async function connect(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 1500, connectTimeoutMS: 1500 })
  return mongoose.connection.db.admin()
}

async function main() {
  assertConfig()
  const mode = process.argv[2]
  if (mode === 'initialize') {
    try {
      const admin = await connect(`mongodb://${HOST}/admin?directConnection=true`)
      const hello = await checkServer(admin)
      if (hello.setName && hello.setName !== REPLICA_SET) throw new Error(`Refusing MongoDB operation: existing replica set is ${hello.setName}`)
      if (!hello.setName) {
        try { await admin.command({ replSetGetStatus: 1 }) }
        catch (error) {
          if (error.codeName !== 'NotYetInitialized' && error.code !== 94) throw error
          await admin.command({ replSetInitiate: { _id: REPLICA_SET, members: [{ _id: 0, host: HOST }] } })
        }
      }
      await mongoose.disconnect()
      const deadline = Date.now() + 60000
      while (Date.now() < deadline) {
        try {
          const primaryAdmin = await connect(`mongodb://${HOST}/${DATABASE}?replicaSet=${REPLICA_SET}`)
          const primary = await checkServer(primaryAdmin)
          await mongoose.disconnect()
          if (primary.setName === REPLICA_SET && primary.isWritablePrimary && primary.hosts?.includes(HOST)) {
            process.stdout.write('Verified isolated hmsP7 primary at 127.0.0.1:27018.\n')
            return
          }
        } catch { await mongoose.disconnect().catch(() => {}) }
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      throw new Error('Timed out waiting for the isolated MongoDB replica-set primary')
    } finally { await mongoose.disconnect().catch(() => {}) }
  }
  if (mode === 'verify') {
    try {
      const admin = await connect(`mongodb://${HOST}/${DATABASE}?replicaSet=${REPLICA_SET}`)
      const hello = await checkServer(admin)
      if (hello.setName !== REPLICA_SET || !hello.isWritablePrimary || !hello.hosts?.includes(HOST)) throw new Error('MongoDB hmsP7 is not the expected writable local primary')
      process.stdout.write('Verified isolated test database, dedicated dbPath, and writable hmsP7 primary.\n')
    } finally { await mongoose.disconnect().catch(() => {}) }
    return
  }
  throw new Error('Usage: node test/phase18-mongodb.js initialize|verify')
}

main().catch(async error => {
  process.stderr.write(`${error.message}\n`)
  await mongoose.disconnect().catch(() => {})
  process.exitCode = 1
})
