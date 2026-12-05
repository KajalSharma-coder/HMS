import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import {
  checkStartupConflicts,
  removeRuntimeState,
  terminatePidTree,
  writeRuntimeState,
} from './server-control.mjs'

const require = createRequire(import.meta.url)
const { detectActiveLanIPv4 } = require('../backend/src/config/network.js')

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const frontendDir = path.join(rootDir, 'frontend')
const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js')

const apiPort = Number(process.env.API_PORT || 5050)
const webPort = Number(process.env.WEB_PORT || 3000)
const children = []
let shuttingDown = false

const conflict = await checkStartupConflicts({ mode: 'dev', apiPort, webPort, rootDir })
if (!conflict.ok) {
  console.error(`[dev] ${conflict.reason}`)
  process.exit(1)
}

function syncRuntimeState() {
  writeRuntimeState(rootDir, {
    mode: 'dev',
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

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const { child } of children) {
    if (child.pid) {
      terminatePidTree(child.pid)
    }
  }
  removeRuntimeState(rootDir, process.pid)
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

const detectedLanIp = detectActiveLanIPv4()

launch('api', ['--watch', '--watch-path=backend/src', 'backend/src/server.js'], {
  env: {
    NODE_ENV: process.env.NODE_ENV || 'development',
    PORT: String(apiPort),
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
