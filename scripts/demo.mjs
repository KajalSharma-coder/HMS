import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  checkStartupConflicts,
  removeRuntimeState,
  terminatePidTree,
  writeRuntimeState,
} from './server-control.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const require = createRequire(path.join(rootDir, 'backend', 'package.json'))

// Load .env from root without overwriting explicit env vars
const envPath = path.join(rootDir, '.env')
if (fs.existsSync(envPath)) {
  const dotenv = require('dotenv')
  dotenv.config({ path: envPath })
}

const mongoose = require('mongoose')
const { seedDemo } = await import('../backend/src/scripts/seedDemo.js')

const DEMO_PORT = 27019
const DEMO_DB = 'careflow_hms_demo'
const REPL_SET = 'hmsDemo'
const DEMO_DIR = path.join(rootDir, '.demo-mongo')
const URI_FILE = path.join(DEMO_DIR, '.demo-uri')
const KEY_FILE = path.join(DEMO_DIR, 'hmsDemo.key')
const LOG_FILE = path.join(DEMO_DIR, 'mongod.log')
const { detectActiveLanIPv4 } = require('../backend/src/config/network.js')
const MONGOD_BIN = process.env.MONGOD_PATH || 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe'
const SEED_ONLY = process.argv.includes('--seed-only')
const apiPort = Number(process.env.API_PORT || 5050)
const webPort = Number(process.env.WEB_PORT || 3000)
const detectedLanIp = detectActiveLanIPv4()
const isPublicHttpsPortal = /^https:\/\//i.test(String(process.env.PUBLIC_PORTAL_URL || '')) && !/^https:\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(String(process.env.PUBLIC_PORTAL_URL || ''))
const PUBLIC_PORTAL_BASE = isPublicHttpsPortal ? process.env.PUBLIC_PORTAL_URL : (detectedLanIp ? `http://${detectedLanIp}:${webPort}` : `http://localhost:${webPort}`)

if (!SEED_ONLY) {
  const conflict = await checkStartupConflicts({ mode: 'demo', apiPort, webPort, rootDir })
  if (!conflict.ok) {
    console.error(`[demo] ${conflict.reason}`)
    process.exit(1)
  }
}

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host })
    socket.setTimeout(1000)
    socket.on('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.on('error', () => resolve(false))
    socket.on('timeout', () => {
      socket.destroy()
      resolve(false)
    })
  })
}

async function waitForPort(port, open = true, timeoutMs = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if ((await isPortOpen(port)) === open) return
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for port ${port} to be ${open ? 'open' : 'closed'}`)
}

function startMongod({ auth = false } = {}) {
  fs.mkdirSync(DEMO_DIR, { recursive: true })
  if (auth && !fs.existsSync(KEY_FILE)) {
    fs.writeFileSync(KEY_FILE, crypto.randomBytes(512).toString('base64'), { mode: 0o600 })
  }
  const args = [
    '--port', String(DEMO_PORT),
    '--bind_ip', '127.0.0.1',
    '--replSet', REPL_SET,
    '--dbpath', DEMO_DIR,
    '--logpath', LOG_FILE,
    '--logappend',
  ]
  if (auth) {
    args.push('--auth', '--keyFile', KEY_FILE)
  }
  const child = spawn(MONGOD_BIN, args, {
    stdio: 'ignore',
    windowsHide: true,
  })
  return child
}

async function stopMongod(child) {
  if (!child || child.killed) return
  try {
    child.kill('SIGTERM')
  } catch {}
  await waitForPort(DEMO_PORT, false, 10000).catch(() => {
    try { child.kill('SIGKILL') } catch {}
  })
}

async function ensureDemoUri() {
  if (process.env.HMS_DEMO_MONGODB_URI && !process.env.HMS_DEMO_MONGODB_URI.includes('<')) {
    return { uri: process.env.HMS_DEMO_MONGODB_URI, mongodChild: null }
  }

  if (fs.existsSync(URI_FILE)) {
    const savedUri = fs.readFileSync(URI_FILE, 'utf8').trim()
    let mongodChild = null
    if (!(await isPortOpen(DEMO_PORT))) {
      console.log('[demo] Starting persistent MongoDB demo instance (auth enabled)...')
      mongodChild = startMongod({ auth: true })
      await waitForPort(DEMO_PORT, true, 20000)
    }
    return { uri: savedUri, mongodChild }
  }

  console.log('[demo] Initializing persistent MongoDB demo replica set and restricted user...')
  let setupChild = null
  if (!(await isPortOpen(DEMO_PORT))) {
    setupChild = startMongod({ auth: false })
    await waitForPort(DEMO_PORT, true, 20000)
  }

  const bootstrapConn = await mongoose.createConnection(
    `mongodb://127.0.0.1:${DEMO_PORT}/admin?directConnection=true`
  ).asPromise()

  try {
    const adminDb = bootstrapConn.db
    try {
      await adminDb.command({
        replSetInitiate: {
          _id: REPL_SET,
          members: [{ _id: 0, host: `127.0.0.1:${DEMO_PORT}` }],
        },
      })
    } catch (err) {
      if (!String(err.message).includes('already initialized')) throw err
    }

    // Wait for writable primary
    for (let i = 0; i < 40; i++) {
      const hello = await adminDb.command({ hello: 1 })
      if (hello.isWritablePrimary) break
      await new Promise((r) => setTimeout(r, 250))
    }

    const adminPass = crypto.randomBytes(18).toString('hex')
    const demoPass = crypto.randomBytes(18).toString('hex')

    try {
      await adminDb.command({
        createUser: 'careflow_demo_admin',
        pwd: adminPass,
        roles: [
          { role: 'userAdminAnyDatabase', db: 'admin' },
          { role: 'clusterAdmin', db: 'admin' },
        ],
      })
    } catch (err) {
      if (!String(err.message).includes('already exists')) throw err
    }

    const demoDb = bootstrapConn.useDb(DEMO_DB).db
    try {
      await demoDb.command({
        createUser: 'careflow_demo_user',
        pwd: demoPass,
        roles: [{ role: 'readWrite', db: DEMO_DB }],
      })
    } catch (err) {
      if (!String(err.message).includes('already exists')) {
        throw err
      }
      await demoDb.command({
        updateUser: 'careflow_demo_user',
        pwd: demoPass,
        roles: [{ role: 'readWrite', db: DEMO_DB }],
      })
    }

    const restrictedUri = `mongodb://careflow_demo_user:${demoPass}@127.0.0.1:${DEMO_PORT}/${DEMO_DB}?replicaSet=${REPL_SET}&authSource=${DEMO_DB}`
    fs.writeFileSync(URI_FILE, restrictedUri, { mode: 0o600 })
  } finally {
    await bootstrapConn.close()
  }

  if (setupChild) {
    await stopMongod(setupChild)
  }

  console.log('[demo] Restarting MongoDB demo instance with authentication enabled...')
  const authChild = startMongod({ auth: true })
  await waitForPort(DEMO_PORT, true, 20000)

  // Wait for primary after auth restart
  const uri = fs.readFileSync(URI_FILE, 'utf8').trim()
  for (let i = 0; i < 40; i++) {
    try {
      const checkConn = await mongoose.createConnection(uri).asPromise()
      const hello = await checkConn.db.admin().command({ hello: 1 })
      await checkConn.close()
      if (hello.isWritablePrimary) break
    } catch {}
    await new Promise((r) => setTimeout(r, 300))
  }

  return { uri, mongodChild: authChild }
}

const { uri, mongodChild } = await ensureDemoUri()

console.log('[demo] Seeding persistent demo database (idempotent)...')
const seedResult = await seedDemo({ uri, publicPortalBase: PUBLIC_PORTAL_BASE })
console.log(`[demo] Seeded ${seedResult.dbName} (${seedResult.hospitals} hospitals). Accounts written to ${seedResult.demoAccountsPath}`)

if (SEED_ONLY) {
  if (mongodChild) {
    await stopMongod(mongodChild)
  }
  process.exit(0)
}

const frontendDir = path.join(rootDir, 'frontend')
const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js')
const children = []
let shuttingDown = false

function syncRuntimeState() {
  writeRuntimeState(rootDir, {
    mode: 'demo',
    pid: process.pid,
    apiPort,
    webPort,
    startedAt: new Date().toISOString(),
    children: children.map((c) => ({ name: c.name, pid: c.child.pid })),
  })
}

function launch(name, args, { cwd = rootDir, env = {} } = {}) {
  const child = spawn(process.execPath, args, {
    cwd,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, ...env },
  })
  children.push({ name, child })
  syncRuntimeState()
  child.on('exit', (code, signal) => {
    if (!shuttingDown && code !== 0) {
      console.error(`[${name}] exited with code ${code ?? 'null'} (signal ${signal ?? 'none'})`)
      shutdown(typeof code === 'number' ? code : 1)
    }
  })
  return child
}

async function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const { child } of children) {
    if (child.pid) {
      terminatePidTree(child.pid)
    }
  }
  removeRuntimeState(rootDir, process.pid)
  if (mongodChild) {
    await stopMongod(mongodChild)
  }
  process.exit(code)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
process.on('SIGBREAK', () => shutdown(0))
process.on('exit', () => {
  if (!shuttingDown) {
    for (const { child } of children) {
      if (child.pid) terminatePidTree(child.pid)
    }
    removeRuntimeState(rootDir, process.pid)
  }
})

launch('api', ['backend/src/server.js'], {
  env: {
    NODE_ENV: 'development',
    PORT: String(apiPort),
    HMS_ATLAS_URI: uri,
    MONGODB_URI: uri,
    NOTIFICATION_DELIVERY_MODE: 'mock',
    PATIENT_OTP_DELIVERY_MODE: 'mock',
    HMS_DEMO_MODE: 'true',
    RAZORPAY_MODE: 'test',
    PUBLIC_PORTAL_URL: PUBLIC_PORTAL_BASE,
    HMS_WEB_PORT: String(webPort),
    ...(detectedLanIp ? { HMS_DETECTED_LAN_IP: detectedLanIp } : {}),
  },
})

launch('web', [viteBin], {
  cwd: frontendDir,
  env: {
    VITE_API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
  },
})
