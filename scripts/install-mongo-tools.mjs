#!/usr/bin/env node
/**
 * Version-pinned MongoDB Database Tools installer for Linux (Render) and Windows dev hosts.
 * Installs mongodump & mongorestore into <repo>/.mongo-tools/bin without changing render.yaml runtime.
 * Usage:
 *   node scripts/install-mongo-tools.mjs           # installs only if INSTALL_MONGO_TOOLS=true or --force
 *   node scripts/install-mongo-tools.mjs --force   # always installs if missing
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const TOOLS_VERSION = '100.10.0'
const REPO_ROOT = path.resolve(__dirname, '..')
const BIN_DIR = process.env.MONGO_TOOLS_BIN_DIR
  ? path.resolve(process.env.MONGO_TOOLS_BIN_DIR)
  : path.join(REPO_ROOT, '.mongo-tools', 'bin')

const DOWNLOADS = {
  'linux-x64': {
    url: `https://fastdl.mongodb.org/tools/db/mongodb-database-tools-ubuntu2204-x86_64-${TOOLS_VERSION}.tgz`,
    sha256: 'e92ef9448aeb347216f253ca3cd34ef5490102d4c6269353c799f51b69206e4a',
    ext: 'tgz',
  },
  'win32-x64': {
    url: `https://fastdl.mongodb.org/tools/db/mongodb-database-tools-windows-x86_64-${TOOLS_VERSION}.zip`,
    sha256: '',
    ext: 'zip',
  },
}

function hasBinary(name, isWin = process.platform === 'win32') {
  const exe = isWin ? `${name}.exe` : name
  const local = path.join(BIN_DIR, exe)
  if (fs.existsSync(local)) return local
  if (process.env.MONGO_TOOLS_PLATFORM && process.env.MONGO_TOOLS_PLATFORM !== `${process.platform}-${process.arch}`) {
    return null
  }
  try {
    execFileSync(name, ['--version'], { stdio: 'ignore', timeout: 3000 })
    return name
  } catch {
    return null
  }
}

async function main() {
  const force = process.argv.includes('--force')
  const enabled = force || String(process.env.INSTALL_MONGO_TOOLS || '').toLowerCase() === 'true'
  if (!enabled) {
    console.log('[mongo-tools] Skipping install (set INSTALL_MONGO_TOOLS=true or pass --force to install).')
    return
  }

  const targetKey = String(process.env.MONGO_TOOLS_PLATFORM || `${process.platform}-${process.arch}`).trim()
  const isWinTarget = targetKey.startsWith('win32')
  const dumpBin = hasBinary('mongodump', isWinTarget)
  const restoreBin = hasBinary('mongorestore', isWinTarget)
  if (dumpBin && restoreBin) {
    console.log(`[mongo-tools] Already available: ${dumpBin}, ${restoreBin}`)
    return
  }

  const spec = DOWNLOADS[targetKey]
  if (!spec) {
    console.warn(`[mongo-tools] Unsupported platform ${targetKey}; install mongodb-database-tools ${TOOLS_VERSION} manually.`)
    return
  }

  fs.mkdirSync(BIN_DIR, { recursive: true })
  const tmpDir = fs.mkdtempSync(path.join(path.dirname(BIN_DIR), 'tmp-'))
  const archivePath = path.join(tmpDir, `tools.${spec.ext}`)

  try {
    console.log(`[mongo-tools] Downloading MongoDB Database Tools ${TOOLS_VERSION} (${targetKey})...`)
    const resp = await fetch(spec.url, { signal: AbortSignal.timeout(120_000) })
    if (!resp.ok) throw new Error(`Download failed: HTTP ${resp.status}`)
    const buf = Buffer.from(await resp.arrayBuffer())
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex')
    let expectedSha = String(process.env.MONGO_TOOLS_SHA256 || spec.sha256 || '').trim().toLowerCase()
    if (!expectedSha) {
      const shaResp = await fetch(`${spec.url}.sha256`, { signal: AbortSignal.timeout(15_000) }).catch(() => null)
      if (shaResp?.ok) {
        expectedSha = String(await shaResp.text()).trim().split(/\s+/)[0].toLowerCase()
      }
    }
    if (!expectedSha || actualSha !== expectedSha) {
      throw new Error(`SHA-256 verification failed for ${path.basename(spec.url)} (expected ${expectedSha || 'missing'}, got ${actualSha})`)
    }
    fs.writeFileSync(archivePath, buf)

    if (spec.ext === 'tgz') {
      execFileSync('tar', ['-xzf', archivePath, '-C', tmpDir], { stdio: 'inherit', timeout: 60_000 })
    } else {
      execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path '${archivePath}' -DestinationPath '${tmpDir}' -Force`], { stdio: 'inherit', timeout: 60_000 })
    }

    const extractedRoot = fs.readdirSync(tmpDir).find((d) => d.startsWith('mongodb-database-tools-'))
    if (!extractedRoot) throw new Error('Extracted tools directory not found')
    const srcBinDir = path.join(tmpDir, extractedRoot, 'bin')
    for (const tool of ['mongodump', 'mongorestore']) {
      const file = isWinTarget ? `${tool}.exe` : tool
      const src = path.join(srcBinDir, file)
      const dst = path.join(BIN_DIR, file)
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, dst)
        if (!isWinTarget && process.platform !== 'win32') fs.chmodSync(dst, 0o755)
      }
    }
    console.log(`[mongo-tools] Installed pinned ${TOOLS_VERSION} binaries into ${BIN_DIR}`)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('[mongo-tools] Install failed:', err.message)
  process.exitCode = 1
})

