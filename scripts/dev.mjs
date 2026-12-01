import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const frontendDir = path.join(rootDir, 'frontend')
const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js')

const apiPort = Number(process.env.API_PORT || 5050)
const webPort = Number(process.env.WEB_PORT || 3000)
const children = []
let shuttingDown = false

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host })
    socket.setTimeout(800)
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

async function ensurePortsFree() {
  for (const [label, port] of [['Backend API', apiPort], ['Frontend Vite', webPort]]) {
    if (await isPortOpen(port)) {
      console.error(`[dev] ${label} port ${port} is already in use. Stop the existing process and retry.`)
      process.exit(1)
    }
  }
}

function launch(name, args, { cwd = rootDir, env = {} } = {}) {
  const child = spawn(process.execPath, args, {
    cwd,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, ...env },
  })
  child.on('exit', (code, signal) => {
    if (!shuttingDown && code !== 0) {
      console.error(`[${name}] exited with code ${code ?? 'null'} (signal ${signal ?? 'none'})`)
      shutdown(typeof code === 'number' ? code : 1)
    }
  })
  children.push(child)
  return child
}

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const child of children) {
    if (!child.killed) {
      try { child.kill('SIGTERM') } catch {}
    }
  }
  process.exit(code)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

await ensurePortsFree()

launch('api', ['--watch', '--watch-path=backend/src', 'backend/src/server.js'], {
  env: {
    NODE_ENV: process.env.NODE_ENV || 'development',
    PORT: String(apiPort),
  },
})

launch('web', [viteBin], {
  cwd: frontendDir,
  env: {
    VITE_API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
  },
})
