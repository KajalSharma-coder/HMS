import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const TEST_HOST = '127.0.0.1'
const TEST_PORT = 27018
const LOCAL_TEST_URI = `mongodb://${TEST_HOST}:${TEST_PORT}/careflow_hms_phase7_test?replicaSet=hmsP7`

function checkPortOpen(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const done = (ok) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

async function main() {
  const open = await checkPortOpen(TEST_HOST, TEST_PORT)
  if (!open) {
    console.error(`Isolated local test MongoDB replica set (hmsP7) is not listening on ${TEST_HOST}:${TEST_PORT}.`)
    console.error('See CAREFLOW_TEST_DATABASE_CONFIGURATION_GUIDE.md for Windows PowerShell startup commands.')
    process.exit(1)
  }

  const env = {
    ...process.env,
    HMS_TEST_MONGODB_URI: ' ',
    MONGODB_URI: LOCAL_TEST_URI,
    NODE_ENV: 'test',
    JWT_SECRET: process.env.JWT_SECRET || 'careflow-hms-local-test-jwt-secret-min-32-chars',
  }

  const root = process.cwd()
  const guard = spawnSync(process.execPath, [path.join(root, 'backend/test/guard.js')], { stdio: 'inherit', env })
  if (guard.status !== 0) process.exit(guard.status ?? 1)

  const extraArgs = process.argv.slice(2)
  const testFiles = extraArgs.length
    ? extraArgs
    : fs.readdirSync(path.join(root, 'backend/test'))
        .filter((f) => f.endsWith('.test.js'))
        .sort()
        .map((f) => path.join('backend/test', f))
  const testArgs = ['--test', '--test-concurrency=1', ...testFiles]

  const run = spawnSync(process.execPath, testArgs, { stdio: 'inherit', env })
  process.exit(run.status ?? 1)
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exit(1)
})
