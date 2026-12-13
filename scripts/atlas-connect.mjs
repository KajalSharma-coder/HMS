import crypto from 'node:crypto'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectPublicIp, runDoctor, sanitize } from './doctor.mjs'

const ATLAS_API_BASE = 'https://cloud.mongodb.com/api/atlas/v2'
const ATLAS_OAUTH_URL = 'https://cloud.mongodb.com/api/oauth/token'
const ATLAS_ACCEPT = 'application/vnd.atlas.2024-08-05+json'

export function assertValidLocalIpv4(ip) {
  const clean = String(ip || '').trim()
  if (!net.isIPv4(clean)) {
    throw new Error('Detected outbound address is not a valid IPv4 address')
  }
  if (clean === '0.0.0.0' || clean.startsWith('0.')) {
    throw new Error('Refusing unsafe wildcard or zero-network IPv4 address')
  }
  return clean
}

export function clampTtlHours(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 12
  return Math.min(168, Math.max(1, Math.round(n)))
}

export function buildAccessListEntry(ip, ttlHours = 12) {
  const validIp = assertValidLocalIpv4(ip)
  const clamped = clampTtlHours(ttlHours)
  const deleteAfterDate = new Date(Date.now() + clamped * 3600_000).toISOString()
  return {
    cidrBlock: `${validIp}/32`,
    ipAddress: validIp,
    comment: 'Careflow HMS local dev (auto)',
    deleteAfterDate,
  }
}

export function isIpAllowlisted(entries = [], ip) {
  const validIp = assertValidLocalIpv4(ip)
  const targetCidr = `${validIp}/32`
  const now = Date.now()
  return entries.some((entry) => {
    const matches = entry?.cidrBlock === targetCidr || entry?.ipAddress === validIp
    if (!matches) return false
    if (!entry?.deleteAfterDate) return true
    const exp = Date.parse(entry.deleteAfterDate)
    return Number.isNaN(exp) || exp > now
  })
}

function parseDigestChallenge(header) {
  const params = {}
  const regex = /([a-zA-Z0-9_]+)=(?:"([^"]+)"|([^,\s]+))/g
  let match
  while ((match = regex.exec(String(header || ''))) !== null) {
    params[match[1].toLowerCase()] = match[2] ?? match[3]
  }
  return params
}

function digestHeader({ method, uriPath, username, password, challenge }) {
  const realm = challenge.realm || ''
  const nonce = challenge.nonce || ''
  const qop = (challenge.qop || 'auth').split(',').map((s) => s.trim()).includes('auth') ? 'auth' : ''
  const algoRaw = (challenge.algorithm || 'MD5').toUpperCase()
  const hashName = algoRaw.startsWith('SHA-256') ? 'sha256' : 'md5'
  const h = (v) => crypto.createHash(hashName).update(v).digest('hex')

  const ha1 = h(`${username}:${realm}:${password}`)
  const ha2 = h(`${method.toUpperCase()}:${uriPath}`)
  const nc = '00000001'
  const cnonce = crypto.randomBytes(8).toString('hex')
  const response = qop
    ? h(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : h(`${ha1}:${nonce}:${ha2}`)

  const parts = [
    `username="${username}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${uriPath}"`,
    `algorithm=${algoRaw}`,
    `response="${response}"`,
  ]
  if (challenge.opaque) parts.push(`opaque="${challenge.opaque}"`)
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`)
  return `Digest ${parts.join(', ')}`
}

async function getOAuthToken(clientId, clientSecret) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
  const res = await fetch(ATLAS_OAUTH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(10000),
  })
  const raw = await res.text().catch(() => '')
  let data = {}
  try { data = raw ? JSON.parse(raw) : {} } catch {}
  if (!res.ok) {
    const code = data?.error || data?.errorCode || `http_${res.status}`
    const desc = data?.error_description || data?.detail || data?.reason || 'Authentication rejected'
    const err = new Error(`Atlas OAuth authentication failed (HTTP ${res.status}, code=${code}): ${sanitize(desc)}`)
    err.oauthCode = code
    err.httpStatus = res.status
    throw err
  }
  if (!data?.access_token) {
    throw new Error('Atlas OAuth response did not include an access token')
  }
  return data.access_token
}

async function atlasRequest(urlPath, { method = 'GET', body, auth }) {
  const url = `${ATLAS_API_BASE}${urlPath}`
  const headers = { Accept: ATLAS_ACCEPT }
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  if (auth.type === 'oauth') {
    headers.Authorization = `Bearer ${auth.token}`
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    })
    return res
  }

  // HTTP Digest Auth (Project API Key)
  const first = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  })
  if (first.status !== 401) return first
  const wwwAuth = first.headers.get('www-authenticate') || ''
  if (!/^Digest\s+/i.test(wwwAuth)) return first

  const challenge = parseDigestChallenge(wwwAuth)
  const parsedUrl = new URL(url)
  headers.Authorization = digestHeader({
    method,
    uriPath: `${parsedUrl.pathname}${parsedUrl.search}`,
    username: auth.publicKey,
    password: auth.privateKey,
    challenge,
  })
  return fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  })
}

async function resolveAuth() {
  const projectId = String(process.env.ATLAS_PROJECT_ID || '').trim()
  const clientId = String(process.env.ATLAS_CLIENT_ID || '').trim()
  const clientSecret = String(process.env.ATLAS_CLIENT_SECRET || '').trim()
  const publicKey = String(process.env.ATLAS_PUBLIC_KEY || '').trim()
  const privateKey = String(process.env.ATLAS_PRIVATE_KEY || '').trim()

  if (!projectId) return { configured: false, reason: 'ATLAS_PROJECT_ID is not set' }
  if (clientId && clientSecret) {
    if (!clientSecret.startsWith('mdb_sa_sk_')) {
      console.warn(`[atlas:connect] Warning: ATLAS_CLIENT_SECRET (length=${clientSecret.length}) does not start with "mdb_sa_sk_". Verify you copied the full Service Account secret, not a secret ID/label.`)
    }
    const token = await getOAuthToken(clientId, clientSecret)
    return { configured: true, projectId, auth: { type: 'oauth', token, mode: 'service_account' } }
  }
  if (publicKey && privateKey) {
    return { configured: true, projectId, auth: { type: 'digest', publicKey, privateKey, mode: 'api_key' } }
  }
  return {
    configured: false,
    reason: 'Set ATLAS_CLIENT_ID + ATLAS_CLIENT_SECRET (recommended Service Account) or ATLAS_PUBLIC_KEY + ATLAS_PRIVATE_KEY in .env',
  }
}

export async function runAtlasConnect() {
  const deployEnv = String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  if (process.env.NODE_ENV === 'production' || deployEnv === 'production' || deployEnv === 'staging') {
    console.error('[atlas:connect] Refusing to run in NODE_ENV=production or staging/production HMS_DEPLOY_ENV. This utility is strictly for local development.')
    return { ok: false, reason: 'production_blocked' }
  }

  console.log('=== Careflow HMS Atlas Local-Dev IP Allowlist Utility ===')
  const rawIp = await detectPublicIp()
  if (!rawIp) {
    console.error('[atlas:connect] Could not detect outbound public IPv4 address.')
    return { ok: false, reason: 'ip_detection_failed' }
  }
  const ip = assertValidLocalIpv4(rawIp)
  console.log(`[atlas:connect] Detected outbound public IPv4: ${ip}`)

  const authInfo = await resolveAuth().catch((err) => {
    console.error(`[atlas:connect] Atlas Admin API authentication failed: ${sanitize(err.message)}`)
    return { configured: false, authError: true, reason: err.message }
  })

  if (authInfo.authError) {
    console.error('[atlas:connect] Note: If your Atlas Organization/Project restricts the Admin API itself by IP access list, allowlist your current IP or use a Service Account without API IP lock for local dev.')
    return { ok: false, reason: 'atlas_auth_failed' }
  }

  if (!authInfo.configured) {
    console.log(`[atlas:connect] Atlas Admin API credentials not configured (${authInfo.reason}).`)
    console.log('[atlas:connect] Running connectivity diagnostics via npm run doctor...')
    const diag = await runDoctor()
    if (!diag.ok) {
      console.log(`[atlas:connect] Action required: Add ${ip}/32 manually in Atlas Network Access, or configure ATLAS_PROJECT_ID + ATLAS_CLIENT_ID + ATLAS_CLIENT_SECRET in .env.`)
    }
    return diag
  }

  const { projectId, auth } = authInfo
  console.log(`[atlas:connect] Authenticated to Atlas Admin API (${auth.mode}). Checking project access list...`)

  if (auth.type === 'oauth') {
    const clientId = String(process.env.ATLAS_CLIENT_ID || '').trim()
    const saRes = await atlasRequest(`/groups/${encodeURIComponent(projectId)}/serviceAccounts?itemsPerPage=100`, { auth }).catch(() => null)
    if (saRes?.ok) {
      const saJson = await saRes.json().catch(() => ({}))
      const selfSa = (saJson?.results || []).find((s) => s.clientId === clientId)
      if (selfSa) {
        const roles = Array.isArray(selfSa.roles) ? selfSa.roles : []
        if (!roles.includes('GROUP_NETWORK_ACCESS_MANAGER') && !roles.includes('GROUP_OWNER')) {
          console.error(`[atlas:connect] Role mismatch: Service Account "${selfSa.name || clientId}" has role(s) [${roles.join(', ') || 'none'}], but requires GROUP_NETWORK_ACCESS_MANAGER (Project Network Access Manager) on project ${projectId}.`)
          return { ok: false, reason: 'insufficient_project_role', roles }
        }
      }
    }
  }

  const listRes = await atlasRequest(`/groups/${encodeURIComponent(projectId)}/accessList?itemsPerPage=500`, { auth })
  if (!listRes.ok) {
    const errBody = await listRes.text().catch(() => '')
    console.error(`[atlas:connect] Failed to read Atlas access list (HTTP ${listRes.status}). ${sanitize(errBody).slice(0, 160)}`)
    if (listRes.status === 401 || listRes.status === 403) {
      console.error('[atlas:connect] Check project permissions (Project IP Access List Admin / Project Owner) and whether Atlas API access-list restriction blocks this source IP.')
    }
    return { ok: false, reason: 'access_list_read_failed' }
  }

  const listJson = await listRes.json()
  const entries = Array.isArray(listJson?.results) ? listJson.results : []
  if (isIpAllowlisted(entries, ip)) {
    console.log(`[atlas:connect] ${ip}/32 is already present and active in Atlas IP Access List.`)
  } else {
    const ttlHours = clampTtlHours(process.env.ATLAS_ALLOWLIST_TTL_HOURS)
    const entry = buildAccessListEntry(ip, ttlHours)
    console.log(`[atlas:connect] Adding ${entry.cidrBlock} (expires in ${ttlHours}h at ${entry.deleteAfterDate})...`)

    const addRes = await atlasRequest(`/groups/${encodeURIComponent(projectId)}/accessList`, {
      method: 'POST',
      body: [{ ipAddress: entry.ipAddress, comment: entry.comment, deleteAfterDate: entry.deleteAfterDate }],
      auth,
    })
    if (!addRes.ok) {
      const errBody = await addRes.text().catch(() => '')
      console.error(`[atlas:connect] Failed to add ${entry.cidrBlock} (HTTP ${addRes.status}). ${sanitize(errBody).slice(0, 160)}`)
      return { ok: false, reason: 'access_list_add_failed' }
    }

    // Bounded polling until ACTIVE (max 12 attempts * 5s = 60s)
    const maxAttempts = 12
    let active = false
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const statusRes = await atlasRequest(
        `/groups/${encodeURIComponent(projectId)}/accessList/${encodeURIComponent(entry.cidrBlock)}/status`,
        { auth },
      )
      if (statusRes.ok) {
        const st = await statusRes.json().catch(() => ({}))
        const state = String(st?.STATUS || st?.status || '').toUpperCase()
        console.log(`[atlas:connect] Allowlist propagation check ${attempt}/${maxAttempts}: ${state || 'PENDING'}`)
        if (state === 'ACTIVE') {
          active = true
          break
        }
        if (state === 'FAILED') {
          console.error('[atlas:connect] Atlas reported FAILED status for access-list entry.')
          return { ok: false, reason: 'access_list_failed' }
        }
      }
      if (attempt < maxAttempts) await new Promise((r) => setTimeout(r, 5000))
    }
    if (!active) {
      console.error('[atlas:connect] Timed out waiting for Atlas access-list entry to become ACTIVE.')
      return { ok: false, reason: 'access_list_timeout' }
    }
  }

  console.log('[atlas:connect] Verifying MongoDB Atlas connectivity via doctor...')
  return runDoctor()
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  runAtlasConnect()
    .then((res) => { process.exitCode = res.ok ? 0 : 1 })
    .catch((err) => {
      console.error('[atlas:connect] Error:', sanitize(err?.message || err))
      process.exitCode = 1
    })
}

