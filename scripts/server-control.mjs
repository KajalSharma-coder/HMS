import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export function runtimeFilePath(rootDir) {
  return path.join(rootDir, '.hms-runtime.json')
}

export function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: Number(port), host })
    socket.setTimeout(600)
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

export async function waitForPortState(port, shouldBeOpen, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const open = await isPortOpen(port)
    if (open === shouldBeOpen) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

export function getListeningPids(port) {
  const portNum = Number(port)
  if (!Number.isInteger(portNum) || portNum <= 0) return []
  if (process.platform === 'win32') {
    try {
      const ps = `Get-NetTCPConnection -LocalPort ${portNum} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique`
      const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      return [...new Set(out.split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))]
    } catch {
      return []
    }
  }
  return []
}

export function getProcessInfo(pid) {
  const pidNum = Number(pid)
  if (!Number.isInteger(pidNum) || pidNum <= 0) return null
  if (process.platform === 'win32') {
    try {
      const ps = `Get-CimInstance Win32_Process -Filter "ProcessId = ${pidNum}" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`
      const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      if (!out) return null
      return JSON.parse(out)
    } catch {
      return null
    }
  }
  return null
}

export function listAllHmsNodeProcesses(rootDir) {
  if (process.platform !== 'win32') return []
  try {
    const ps = `Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (!out) return []
    const parsed = JSON.parse(out)
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return rows.filter((row) => isHmsProcess(row, rootDir))
  } catch {
    return []
  }
}

export function isHmsProcess(procInfo, rootDir) {
  if (!procInfo || !procInfo.CommandLine) return false
  const name = String(procInfo.Name || '').toLowerCase()
  if (name && name !== 'node.exe' && name !== 'node') return false
  const cmd = String(procInfo.CommandLine).toLowerCase().replaceAll('/', '\\')
  const normalizedRoot = path.resolve(rootDir).toLowerCase().replaceAll('/', '\\')
  const inWorkspace = cmd.includes(normalizedRoot)
  const isBackend = cmd.includes('backend\\src\\server.js')
  const isVite = cmd.includes('vite\\bin\\vite.js') || (cmd.includes('vite') && inWorkspace)
  const isRunner = cmd.includes('scripts\\dev.mjs') || cmd.includes('scripts\\demo.mjs')
  if (!inWorkspace && !isBackend) return false
  return isBackend || isVite || isRunner
}

export function terminatePidTree(pid) {
  const pidNum = Number(pid)
  if (!Number.isInteger(pidNum) || pidNum <= 0 || pidNum === process.pid) return false
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/PID', String(pidNum), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      return true
    } catch {
      return false
    }
  }
  try {
    process.kill(pidNum, 'SIGTERM')
    return true
  } catch {
    return false
  }
}

export function readRuntimeState(rootDir) {
  const file = runtimeFilePath(rootDir)
  if (!fs.existsSync(file)) return null
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

export function writeRuntimeState(rootDir, state) {
  const file = runtimeFilePath(rootDir)
  fs.writeFileSync(file, JSON.stringify(state, null, 2))
}

export function removeRuntimeState(rootDir, ownerPid = process.pid) {
  const file = runtimeFilePath(rootDir)
  if (!fs.existsSync(file)) return
  try {
    const current = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!ownerPid || current.pid === ownerPid) {
      fs.unlinkSync(file)
    }
  } catch {
    try { fs.unlinkSync(file) } catch {}
  }
}

export async function checkStartupConflicts({ mode, apiPort, webPort, rootDir }) {
  const state = readRuntimeState(rootDir)
  if (state?.pid && state.pid !== process.pid) {
    const info = getProcessInfo(state.pid)
    if (info && isHmsProcess(info, rootDir)) {
      return {
        ok: false,
        reason: `Careflow HMS (${state.mode} mode, PID ${state.pid}) is already running. Run "npm run stop" before starting ${mode} mode.`,
      }
    }
    // Stale lock file from an unexpected termination; clean it up
    removeRuntimeState(rootDir, state.pid)
  }

  for (const [label, port] of [['Frontend Vite', webPort], ['Backend API', apiPort]]) {
    const pids = getListeningPids(port)
    const open = pids.length > 0 || (await isPortOpen(port))
    if (open) {
      const details = pids
        .map((pid) => {
          const info = getProcessInfo(pid)
          const hms = isHmsProcess(info, rootDir)
          return `PID ${pid} (${info?.Name || 'unknown'}${hms ? ', Careflow HMS' : ', unrelated process'})`
        })
        .join(', ')
      const hint = pids.some((pid) => isHmsProcess(getProcessInfo(pid), rootDir))
        ? 'Run "npm run stop" to stop the existing HMS server first.'
        : `Free port ${port} before starting Careflow HMS.`
      return {
        ok: false,
        reason: `${label} port ${port} is already in use${details ? ` by ${details}` : ''}. ${hint}`,
      }
    }
  }

  return { ok: true }
}

