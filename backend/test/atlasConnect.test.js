const test = require('node:test')
const assert = require('node:assert/strict')

test('Atlas allowlist utility enforces strict /32 IPv4, TTL bounds, expiry matching, and production guard', async () => {
  const mod = await import('../../scripts/atlas-connect.mjs')

  // Reject wildcard, zero-network, IPv6, or invalid strings
  assert.throws(() => mod.assertValidLocalIpv4('0.0.0.0'))
  assert.throws(() => mod.assertValidLocalIpv4('0.0.0.0/0'))
  assert.throws(() => mod.assertValidLocalIpv4('::1'))
  assert.throws(() => mod.assertValidLocalIpv4('not-an-ip'))
  assert.equal(mod.assertValidLocalIpv4('203.0.113.42'), '203.0.113.42')

  // Clamp TTL between 1 and 168 hours (default 12)
  assert.equal(mod.clampTtlHours(undefined), 12)
  assert.equal(mod.clampTtlHours(0), 12)
  assert.equal(mod.clampTtlHours(999), 168)
  assert.equal(mod.clampTtlHours(6), 6)

  // Build /32 entry with temporary deleteAfterDate
  const entry = mod.buildAccessListEntry('203.0.113.42', 8)
  assert.equal(entry.cidrBlock, '203.0.113.42/32')
  assert.equal(entry.ipAddress, '203.0.113.42')
  assert.ok(Date.parse(entry.deleteAfterDate) > Date.now() + 7 * 3600_000)

  // Allowlist matching ignores expired entries and matches active /32 or ipAddress
  assert.equal(mod.isIpAllowlisted([{ cidrBlock: '203.0.113.42/32', deleteAfterDate: new Date(Date.now() - 60_000).toISOString() }], '203.0.113.42'), false)
  assert.equal(mod.isIpAllowlisted([{ cidrBlock: '203.0.113.42/32', deleteAfterDate: new Date(Date.now() + 3600_000).toISOString() }], '203.0.113.42'), true)
  assert.equal(mod.isIpAllowlisted([{ ipAddress: '198.51.100.10' }], '203.0.113.42'), false)

  // Refuse execution in production
  const prevEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const res = await mod.runAtlasConnect()
    assert.equal(res.ok, false)
    assert.equal(res.reason, 'production_blocked')
  } finally {
    process.env.NODE_ENV = prevEnv
  }
})

