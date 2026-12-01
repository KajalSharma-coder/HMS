import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  getListeningPids,
  getProcessInfo,
  isHmsProcess,
  listAllHmsNodeProcesses,
  readRuntimeState,
  removeRuntimeState,
  terminatePidTree,
  waitForPortState,
} from './server-control.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const apiPort = Number(process.env.API_PORT || 5050)
const webPort = Number(process.env.WEB_PORT || 3000)

const candidatePids = new Set()
const state = readRuntimeState(rootDir)

if (state) {
  if (state.pid) candidatePids.add(Number(state.pid))
  for (const child of state.children || []) {
    if (child?.pid) candidatePids.add(Number(child.pid))
  }
}

for (const port of [webPort, apiPort]) {
  for (const pid of getListeningPids(port)) {
    candidatePids.add(pid)
  }
}

for (const proc of listAllHmsNodeProcesses(rootDir)) {
  if (proc?.ProcessId) candidatePids.add(Number(proc.ProcessId))
}

const stopped = []
const skipped = []

for (const pid of candidatePids) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue
  const info = getProcessInfo(pid)
  if (!info) continue
  if (isHmsProcess(info, rootDir)) {
    if (terminatePidTree(pid)) {
      stopped.push(pid)
    }
  } else {
    skipped.push(`${pid} (${info.Name || 'unknown'})`)
  }
}

removeRuntimeState(rootDir, 0)

const [webFree, apiFree] = await Promise.all([
  waitForPortState(webPort, false, 10000),
  waitForPortState(apiPort, false, 10000),
])

if (stopped.length) {
  console.log(`[stop] Stopped Careflow HMS process(es): ${stopped.join(', ')}`)
} else {
  console.log('[stop] No running Careflow HMS frontend/backend processes found.')
}

if (skipped.length) {
  console.warn(`[stop] Skipped unrelated process(es): ${skipped.join(', ')}`)
}

if (!webFree || !apiFree) {
  console.error(`[stop] Ports still in use after stop (${!webFree ? `web:${webPort} ` : ''}${!apiFree ? `api:${apiPort}` : ''}).`)
  process.exit(1)
}

console.log(`[stop] Ports ${webPort} and ${apiPort} are free.`)

