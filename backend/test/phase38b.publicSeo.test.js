const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const app = require('../src/app')
const { renderPublicHtmlDocument } = require('../src/services/publicHtml')

test('Phase 38B: public routes return HTTP 200 with static crawler-readable content and verification support', async () => {
  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}`

  try {
    const homeRes = await fetch(`${baseUrl}/`)
    assert.equal(homeRes.status, 200)
    const homeHtml = await homeRes.text()
    assert.match(homeHtml, /Careflow HMS/i)
    assert.match(homeHtml, /href="\/privacy-policy"/i)
    assert.match(homeHtml, /href="\/login"/i)

    const privacyRes = await fetch(`${baseUrl}/privacy-policy`)
    assert.equal(privacyRes.status, 200)
    const privacyHtml = await privacyRes.text()
    assert.match(privacyHtml, /Privacy Policy — Careflow HMS/i)
    assert.match(privacyHtml, /https:\/\/www\.googleapis\.com\/auth\/gmail\.send/i)
    assert.match(privacyHtml, /Google API Services User Data Policy/i)
    assert.match(privacyHtml, /Limited Use/i)
    assert.match(privacyHtml, /not<\/strong>\s*read/i)
    assert.match(privacyHtml, /myaccount\.google\.com\/permissions/i)
    assert.match(privacyHtml, /staging mode/i)
    assert.match(privacyHtml, /Patients Do Not Authorize Personal Gmail Accounts/i)
    assert.match(privacyHtml, /providerMessageId/i)
    assert.match(privacyHtml, /hms_token/i)
    assert.match(privacyHtml, /Authorized Gmail Sender Account Owners/i)
    assert.ok(!privacyHtml.includes('<div id="root"></div>'), 'privacy-policy should not serve an empty React root')

    for (const route of ['/terms-of-service', '/refund-policy', '/contact', '/about', '/services']) {
      const res = await fetch(`${baseUrl}${route}`)
      assert.equal(res.status, 200, `${route} should return 200`)
      const html = await res.text()
      assert.match(html, /Careflow HMS/i)
    }

    const robotsRes = await fetch(`${baseUrl}/robots.txt`)
    assert.equal(robotsRes.status, 200)
    const robotsTxt = await robotsRes.text()
    assert.match(robotsTxt, /Allow:\s*\//i)

    const prevToken = process.env.GOOGLE_SITE_VERIFICATION
    const prevFile = process.env.GOOGLE_SITE_VERIFICATION_FILE
    try {
      process.env.GOOGLE_SITE_VERIFICATION = 'test-owner-token-123'
      process.env.GOOGLE_SITE_VERIFICATION_FILE = 'googleabc12345.html'

      const verifiedHtml = renderPublicHtmlDocument(
        '<!doctype html><html><head><title>Careflow HMS</title></head><body><div id="root"></div></body></html>',
        '/'
      )
      assert.match(verifiedHtml, /<meta name="google-site-verification" content="test-owner-token-123" \/>/)

      const fileRes = await fetch(`${baseUrl}/googleabc12345.html`)
      assert.equal(fileRes.status, 200)
      assert.equal(await fileRes.text(), 'google-site-verification: googleabc12345.html')
    } finally {
      if (prevToken === undefined) delete process.env.GOOGLE_SITE_VERIFICATION
      else process.env.GOOGLE_SITE_VERIFICATION = prevToken
      if (prevFile === undefined) delete process.env.GOOGLE_SITE_VERIFICATION_FILE
      else process.env.GOOGLE_SITE_VERIFICATION_FILE = prevFile
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

