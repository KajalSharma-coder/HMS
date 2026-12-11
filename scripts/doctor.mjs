import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import tls from 'node:tls'
import dns from 'node:dns/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const dotenv = require('dotenv')
const mongoose = require('mongoose')

const rootEnv = path.resolve(process.cwd(), '.env')
const backendEnv = path.resolve(process.cwd(), 'backend/.env')
const activeEnv = fs.existsSync(rootEnv) ? rootEnv : (fs.existsSync(backendEnv) ? backendEnv : null)
if (activeEnv) dotenv.config({ path: activeEnv, override: false })

function sanitize(value) {
  return String(value || '')
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb$1://[REDACTED]')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, (m) => m)
}

async function detectPublicIp() {
  for (const url of ['https://api.ipify.org?format=json', 'https://ifconfig.me/ip']) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) })
      if (!res.ok) continue
      const text = await res.text()
      if (url.includes('ipify')) {
        const parsed = JSON.parse(text)
        if (parsed.ip) return parsed.ip
      } else if (net.isIP(text.trim())) {
        return text.trim()
      }
    } catch {
      // try next provider
    }
  }
  return null
}

function testTcp(host, port, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const start = Date.now()
    const socket = net.connect({ host, port, timeout: timeoutMs }, () => {
      socket.destroy()
      resolve({ ok: true, latencyMs: Date.now() - start })
    })
    socket.on('error', (err) => {
      socket.destroy()
      resolve({ ok: false, error: err.code || err.message })
    })
    socket.on('timeout', () => {
      socket.destroy()
      resolve({ ok: false, error: 'TIMEOUT' })
    })
  })
}

function testTls(host, port, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const start = Date.now()
    const socket = tls.connect({ host, port, servername: host, timeout: timeoutMs }, () => {
      const result = {
        ok: true,
        authorized: socket.authorized,
        protocol: socket.getProtocol(),
        latencyMs: Date.now() - start,
      }
      socket.destroy()
      resolve(result)
    })
    socket.on('error', (err) => {
      socket.destroy()
      resolve({ ok: false, error: err.code || err.message })
    })
    socket.on('timeout', () => {
      socket.destroy()
      resolve({ ok: false, error: 'TLS_TIMEOUT' })
    })
  })
}

async function main() {
  console.log('=== Careflow HMS Connectivity Doctor ===')
  console.log('Env file:', activeEnv ? path.basename(activeEnv) : 'NONE')

  const dnsRaw = String(process.env.HMS_DNS_SERVERS || '').trim()
  const dnsServers = dnsRaw.split(',').map((s) => s.trim()).filter((s) => s && net.isIP(s) !== 0)
  if (dnsServers.length) {
    dns.setServers(dnsServers)
  }
  console.log('HMS_DNS_SERVERS:', dnsServers.length ? dnsServers.join(', ') : '(system default)')

  const rawUri = process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || ''
  const uriSet = Boolean(rawUri)
  let scheme = 'none'
  let atlasHost = 'none'
  let dbName = '(default)'
  if (uriSet) {
    const m = rawUri.match(/^(mongodb(?:\+srv)?):\/\/(?:[^@]+@)?([^/?]+)(?:\/([^?]+))?/i)
    if (m) {
      scheme = m[1]
      atlasHost = m[2].replace(/\.mongodb\.net$/i, '.[ATLAS_DOMAIN]')
      dbName = m[3] || '(default)'
    }
  }
  console.log('Mongo URI configured:', uriSet ? `yes (${scheme}, db=${dbName}, host=${atlasHost})` : 'NO')

  const publicIp = await detectPublicIp()
  console.log('Outbound public IP:', publicIp || 'Unable to detect (check internet access)')

  if (!uriSet) {
    console.error('DIAGNOSIS: HMS_ATLAS_URI / MONGODB_URI is not set in .env')
    process.exit(1)
  }

  const hostOnly = (rawUri.match(/^(?:mongodb(?:\+srv)?):\/\/(?:[^@]+@)?([^/?]+)/i) || [])[1] || ''
  let nodes = []
  if (scheme === 'mongodb+srv') {
    try {
      const srv = await dns.resolveSrv(`_mongodb._tcp.${hostOnly}`)
      nodes = srv.map((r) => ({ host: r.name, port: r.port }))
      console.log(`DNS SRV resolution: OK (${nodes.length} shard nodes discovered)`)
    } catch (err) {
      console.error(`DNS SRV resolution: FAILED (${err.code || err.message})`)
      process.exit(1)
    }
  } else {
    nodes = hostOnly.split(',').map((entry) => {
      const [h, p] = entry.split(':')
      return { host: h, port: Number(p || 27017) }
    })
  }

  let anyTlsRejected = false
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    const label = `Node ${i + 1} (${node.host.split('.')[0]}.[ATLAS_NODE]:${node.port})`
    const tcp = await testTcp(node.host, node.port)
    if (!tcp.ok) {
      console.log(`${label}: TCP FAILED (${tcp.error})`)
      continue
    }
    const tlsRes = await testTls(node.host, node.port)
    if (!tlsRes.ok) {
      anyTlsRejected = true
      console.log(`${label}: TCP OK (${tcp.latencyMs}ms), TLS FAILED (${tlsRes.error})`)
    } else {
      console.log(`${label}: TCP OK (${tcp.latencyMs}ms), TLS OK (${tlsRes.protocol}, authorized=${tlsRes.authorized})`)
    }
  }

  try {
    await mongoose.connect(rawUri, { serverSelectionTimeoutMS: 6000 })
    const hello = await mongoose.connection.db.admin().command({ hello: 1 })
    console.log(`MongoDB Auth & Cluster: OK (db=${mongoose.connection.name}, setName=${hello.setName || 'standalone'}, writablePrimary=${Boolean(hello.isWritablePrimary)})`)
    await mongoose.disconnect()
    console.log('OVERALL STATUS: HEALTHY')
    process.exit(0)
  } catch (err) {
    const msg = sanitize(err?.message || '')
    console.error(`MongoDB Auth & Cluster: FAILED (${err?.name || 'Error'}${err?.code ? ` code=${err.code}` : ''})`)
    console.error(`Sanitized error: ${msg}`)
    if (anyTlsRejected || /tlsv1 alert internal error|ssl alert number 80|whitelist|server selection/i.test(msg)) {
      console.error(`LIKELY CAUSE: Atlas IP Access List is blocking outbound IP ${publicIp || '(current public IP)'} or TLS/firewall is resetting connections on port 27017.`)
    }
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('Doctor error:', sanitize(err?.message || err))
  process.exit(1)
})

