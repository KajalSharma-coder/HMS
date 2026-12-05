const os = require('node:os')

const IGNORED_IFACE_PATTERN = /vethernet|wsl|hyper-v|virtualbox|vmware|docker|loopback|tailscale|zerotier|tap|tun|vpn|bluetooth/i
const PREFERRED_IFACE_PATTERN = /wi-?fi|wireless|wlan|ethernet|en\d+|eth\d+/i

function isPrivateLanIPv4(ip) {
  const parts = String(ip || '').split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  if (parts[0] === 10) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  return false
}

function detectActiveLanIPv4() {
  const interfaces = os.networkInterfaces()
  const candidates = []
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!Array.isArray(entries) || IGNORED_IFACE_PATTERN.test(name)) continue
    for (const entry of entries) {
      if (!entry || entry.internal || entry.family !== 'IPv4') continue
      if (entry.address.startsWith('169.254.')) continue
      const isPrivate = isPrivateLanIPv4(entry.address)
      const isWifi = /wi-?fi|wireless|wlan/i.test(name)
      const isPreferred = PREFERRED_IFACE_PATTERN.test(name)
      let score = 0
      if (isPrivate) score += 10
      if (isPreferred) score += 5
      if (isWifi) score += 2
      candidates.push({ name, address: entry.address, score })
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  return candidates[0]?.address || null
}

module.exports = { detectActiveLanIPv4, isPrivateLanIPv4 }

