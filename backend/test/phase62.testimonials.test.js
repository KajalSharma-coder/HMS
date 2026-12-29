const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Testimonial = require('../src/models/Testimonial')

describe('Phase 62 — Dynamic Client Testimonials', { concurrency: 1 }, () => {
  let server, base, hospital, hospitalAdmin, superAdmin, prefix
  const cookie = process.env.COOKIE_NAME || 'hms_token'
  const createdIds = []

  function token(u) {
    return jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, {
      expiresIn: '1h',
      issuer: 'careflow-hms',
    })
  }

  async function apiCall(path, { as = superAdmin, method = 'GET', body, rawBody, contentType } = {}) {
    const headers = { Origin: 'http://localhost:5173' }
    if (as) headers.Cookie = `${cookie}=${token(as)}`
    if (rawBody !== undefined) {
      headers['Content-Type'] = contentType || 'application/octet-stream'
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
    })
    const ct = res.headers.get('content-type') || ''
    const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.arrayBuffer()
    return { status: res.status, headers: res.headers, data }
  }

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-min-32-characters-long'
    process.env.PORTAL_JWT_SECRET = process.env.PORTAL_JWT_SECRET || 'test-portal-jwt-secret-min-32-chars-long'
    delete process.env.HMS_TEST_MONGODB_URI
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    prefix = `P62-${crypto.randomBytes(3).toString('hex')}`
    hospital = await Hospital.create({
      name: `${prefix} Hospital`,
      code: `${prefix}-H1`,
      slug: `${prefix.toLowerCase()}-h1`,
      email: `${prefix.toLowerCase()}@test.local`,
      phone: '+919999999999',
      isActive: true,
    })
    superAdmin = await User.create({
      name: `${prefix} Super Admin`,
      email: `${prefix.toLowerCase()}-sa@test.local`,
      password: 'TestPassword@123',
      role: 'super_admin',
      isActive: true,
    })
    hospitalAdmin = await User.create({
      name: `${prefix} Hospital Admin`,
      email: `${prefix.toLowerCase()}-ha@test.local`,
      password: 'TestPassword@123',
      role: 'hospital_admin',
      hospital: hospital._id,
      isActive: true,
    })

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        base = `http://127.0.0.1:${addr.port}/api/v1`
        resolve()
      })
    })
  })

  after(async () => {
    if (createdIds.length) {
      await Testimonial.deleteMany({ _id: { $in: createdIds } }).catch(() => {})
    }
    if (hospitalAdmin) await User.deleteOne({ _id: hospitalAdmin._id }).catch(() => {})
    if (superAdmin) await User.deleteOne({ _id: superAdmin._id }).catch(() => {})
    if (hospital) await Hospital.deleteOne({ _id: hospital._id }).catch(() => {})
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
  })

  test('enforces Super Admin authorization on management endpoints', async () => {
    const unauth = await apiCall('/testimonials', { as: null })
    assert.equal(unauth.status, 401)

    const forbidden = await apiCall('/testimonials', { as: hospitalAdmin })
    assert.equal(forbidden.status, 403)

    const forbidCreate = await apiCall('/testimonials', {
      as: hospitalAdmin,
      method: 'POST',
      body: {
        organizationName: 'Test Org',
        clientName: 'Dr. Test',
        designation: 'Director',
        testimonialText: 'Unauthorized attempt',
      },
    })
    assert.equal(forbidCreate.status, 403)
  })

  test('requires client permission confirmation before publishing and validates media URLs', async () => {
    const noConsentPublish = await apiCall('/testimonials', {
      method: 'POST',
      body: {
        organizationName: `${prefix} Clinic`,
        clientName: 'Dr. Kavita Rao',
        designation: 'Medical Director',
        testimonialText: 'Careflow streamlined our OPD.',
        published: true,
        consentConfirmed: false,
      },
    })
    assert.equal(noConsentPublish.status, 400)

    const xssUrl = await apiCall('/testimonials', {
      method: 'POST',
      body: {
        organizationName: `${prefix} Clinic`,
        clientName: 'Dr. Kavita Rao',
        designation: 'Medical Director',
        testimonialText: 'Careflow streamlined our OPD.',
        videoUrl: 'javascript:alert(1)',
        consentConfirmed: true,
        published: false,
      },
    })
    assert.equal(xssUrl.status, 400)

    const unsafeHost = await apiCall('/testimonials', {
      method: 'POST',
      body: {
        organizationName: `${prefix} Clinic`,
        clientName: 'Dr. Kavita Rao',
        designation: 'Medical Director',
        testimonialText: 'Careflow streamlined our OPD.',
        videoUrl: 'https://evil.example.com/embed/123',
        consentConfirmed: true,
        published: false,
      },
    })
    assert.equal(unsafeHost.status, 400)
  })

  test('validates file uploads, creates, publishes, reorders, streams media, and deletes cleanly', async () => {
    // Reject non-image upload for logo
    const badLogo = await apiCall('/testimonials/upload?kind=logo', {
      method: 'POST',
      rawBody: Buffer.from('not-an-image'),
      contentType: 'image/png',
    })
    assert.equal(badLogo.status, 400)

    // Valid PNG logo (8-byte signature + minimal IHDR)
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
    const upLogo = await apiCall('/testimonials/upload?kind=logo', {
      method: 'POST',
      rawBody: pngBuf,
      contentType: 'image/png',
    })
    assert.equal(upLogo.status, 201)
    assert.ok(upLogo.data.data.url.startsWith('/api/v1/public/testimonials/media/logo-'))

    // Valid MP4 video (minimal ftyp box)
    const mp4Buf = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x14]), Buffer.from('ftypisom'), Buffer.alloc(16)])
    const upVideo = await apiCall('/testimonials/upload?kind=video', {
      method: 'POST',
      rawBody: mp4Buf,
      contentType: 'video/mp4',
    })
    assert.equal(upVideo.status, 201)
    assert.ok(upVideo.data.data.url.startsWith('/api/v1/public/testimonials/media/video-'))

    // Create draft testimonial (unpublished -> hidden from public)
    const t1 = await apiCall('/testimonials', {
      method: 'POST',
      body: {
        organizationName: `${prefix} Heart Institute`,
        logoUrl: upLogo.data.data.url,
        clientName: 'Dr. Vikram Sethi',
        designation: 'Chief Cardiologist',
        testimonialText: 'Reliable OPD and IPD coordination.',
        translatedQuotes: { hi: 'विश्वसनीय ओपीडी और आईपीडी समन्वय।' },
        videoUrl: upVideo.data.data.url,
        consentConfirmed: true,
        published: false,
      },
    })
    assert.equal(t1.status, 201)
    const id1 = t1.data.data.testimonial._id
    createdIds.push(id1)

    // Draft media should not be served publicly
    const assetKey = upLogo.data.data.assetKey
    const draftPublicMedia = await apiCall(`/public/testimonials/media/${assetKey}`, { as: null })
    assert.equal(draftPublicMedia.status, 404)

    // Create second published testimonial with normalized YouTube URL
    const t2 = await apiCall('/testimonials', {
      method: 'POST',
      body: {
        organizationName: `${prefix} City Hospital`,
        clientName: 'Meera Nair',
        designation: 'Hospital Administrator',
        testimonialText: 'Split patient and insurance billing saved hours daily.',
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        consentConfirmed: true,
        published: true,
      },
    })
    assert.equal(t2.status, 201)
    const id2 = t2.data.data.testimonial._id
    createdIds.push(id2)
    assert.equal(t2.data.data.testimonial.videoUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')

    // Publish t1 and reorder [id2, id1]
    const pub1 = await apiCall(`/testimonials/${id1}`, { method: 'PATCH', body: { published: true } })
    assert.equal(pub1.status, 200)
    assert.equal(pub1.data.data.testimonial.published, true)

    const reorder = await apiCall('/testimonials/reorder', { method: 'PATCH', body: { orderedIds: [id2, id1] } })
    assert.equal(reorder.status, 200)

    // Public list should return both in reordered sequence
    const pubList = await apiCall('/public/testimonials', { as: null })
    assert.equal(pubList.status, 200)
    const returned = pubList.data.data.testimonials.filter((x) => createdIds.includes(String(x._id)))
    assert.equal(returned.length, 2)
    assert.equal(String(returned[0]._id), id2)
    assert.equal(String(returned[1]._id), id1)

    // Public media should now stream with 200 and 206 partial content
    const pubMedia = await apiCall(`/public/testimonials/media/${assetKey}`, { as: null })
    assert.equal(pubMedia.status, 200)
    assert.equal(pubMedia.headers.get('content-type'), 'image/png')

    const videoKey = upVideo.data.data.assetKey
    const rangeRes = await fetch(`${base}/public/testimonials/media/${videoKey}`, {
      headers: { Range: 'bytes=0-7' },
    })
    assert.equal(rangeRes.status, 206)
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-7/${mp4Buf.length}`)

    // Delete both and confirm public endpoint no longer returns them
    const del1 = await apiCall(`/testimonials/${id1}`, { method: 'DELETE' })
    const del2 = await apiCall(`/testimonials/${id2}`, { method: 'DELETE' })
    assert.equal(del1.status, 200)
    assert.equal(del2.status, 200)

    const afterDel = await apiCall('/public/testimonials', { as: null })
    assert.equal(afterDel.data.data.testimonials.filter((x) => createdIds.includes(String(x._id))).length, 0)
  })
})

