const crypto = require('node:crypto')
const storage = require('./persistentStorage')

const TESTIMONIAL_STORAGE_SCOPE = 'platform-testimonials'
const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MiB
const MAX_VIDEO_BYTES = 25 * 1024 * 1024 // 25 MiB

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm'])

function detectVideoSignature(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null
  // ISO BMFF / MP4: bytes 4..7 == 'ftyp'
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { mime: 'video/mp4', ext: 'mp4' }
  }
  // WebM / EBML: 0x1A 0x45 0xDF 0xA3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mime: 'video/webm', ext: 'webm' }
  }
  return null
}

function validateTestimonialUpload(kind, buffer, claimedMime = '') {
  if (!['logo', 'thumbnail', 'video'].includes(kind)) {
    throw Object.assign(new Error('Invalid upload kind (expected logo, thumbnail, or video)'), { status: 400 })
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw Object.assign(new Error('Uploaded file is empty'), { status: 400 })
  }

  const normalizedMime = String(claimedMime || '').split(';')[0].trim().toLowerCase()

  if (kind === 'video') {
    if (buffer.length > MAX_VIDEO_BYTES) {
      throw Object.assign(new Error('Video exceeds maximum allowed size (25 MB)'), { status: 413 })
    }
    if (normalizedMime && !ALLOWED_VIDEO_MIMES.has(normalizedMime)) {
      throw Object.assign(new Error('Only MP4 and WebM video uploads are supported'), { status: 400 })
    }
    const detected = detectVideoSignature(buffer)
    if (!detected) {
      throw Object.assign(new Error('Invalid video file signature (only MP4 and WebM are allowed)'), { status: 400 })
    }
    if (normalizedMime && detected.mime !== normalizedMime) {
      throw Object.assign(new Error('Video file content does not match declared MIME type'), { status: 400 })
    }
    return detected
  }

  // logo or thumbnail
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw Object.assign(new Error('Image exceeds maximum allowed size (5 MB)'), { status: 413 })
  }
  if (normalizedMime && !ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    throw Object.assign(new Error('Only PNG, JPEG, and WebP images are supported'), { status: 400 })
  }
  const detected = storage.detectFileSignature(buffer)
  if (!detected || !ALLOWED_IMAGE_MIMES.has(detected.mime)) {
    throw Object.assign(new Error('Invalid image file signature (only PNG, JPEG, and WebP are allowed)'), { status: 400 })
  }
  if (normalizedMime && detected.mime !== normalizedMime) {
    throw Object.assign(new Error('Image file content does not match declared MIME type'), { status: 400 })
  }
  return detected
}

function isInternalMediaPath(val) {
  return /^\/api\/v1\/(public\/)?testimonials\/media\/[a-zA-Z0-9._-]+$/.test(val)
}

function extractAssetKeyFromUrl(val) {
  const m = String(val || '').match(/^\/api\/v1\/(?:public\/)?testimonials\/media\/([a-zA-Z0-9._-]+)$/)
  return m ? m[1] : ''
}

function validateImageUrl(rawUrl, fieldLabel = 'Image URL') {
  const val = String(rawUrl || '').trim()
  if (!val) return ''
  if (isInternalMediaPath(val)) {
    return `/api/v1/public/testimonials/media/${extractAssetKeyFromUrl(val)}`
  }
  let parsed
  try {
    parsed = new URL(val)
  } catch {
    throw Object.assign(new Error(`${fieldLabel} must be a valid HTTPS URL or uploaded asset`), { status: 400 })
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error(`${fieldLabel} must use HTTPS`), { status: 400 })
  }
  return parsed.toString()
}

function validateVideoUrl(rawUrl) {
  const val = String(rawUrl || '').trim()
  if (!val) return ''
  if (isInternalMediaPath(val)) {
    return `/api/v1/public/testimonials/media/${extractAssetKeyFromUrl(val)}`
  }
  let parsed
  try {
    parsed = new URL(val)
  } catch {
    throw Object.assign(new Error('Video URL must be a valid HTTPS YouTube, Vimeo, or MP4/WebM URL'), { status: 400 })
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Video URL must use HTTPS'), { status: 400 })
  }

  const host = parsed.hostname.toLowerCase()
  // YouTube
  if (host === 'youtu.be' || host === 'www.youtube.com' || host === 'youtube.com' || host === 'www.youtube-nocookie.com') {
    let videoId = ''
    if (host === 'youtu.be') {
      videoId = parsed.pathname.slice(1).split('/')[0]
    } else if (parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.split('/')[2] || ''
    } else if (parsed.pathname.startsWith('/shorts/')) {
      videoId = parsed.pathname.split('/')[2] || ''
    } else {
      videoId = parsed.searchParams.get('v') || ''
    }
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      throw Object.assign(new Error('Invalid YouTube video URL'), { status: 400 })
    }
    return `https://www.youtube-nocookie.com/embed/${videoId}`
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    const parts = parsed.pathname.split('/').filter(Boolean)
    const videoId = parts[parts.length - 1] || ''
    if (!/^\d{5,15}$/.test(videoId)) {
      throw Object.assign(new Error('Invalid Vimeo video URL'), { status: 400 })
    }
    return `https://player.vimeo.com/video/${videoId}`
  }

  // Direct MP4 / WebM
  if (/\.(mp4|webm)$/i.test(parsed.pathname)) {
    return parsed.toString()
  }

  throw Object.assign(
    new Error('Unsupported video URL. Upload an MP4/WebM file or provide a valid HTTPS YouTube, Vimeo, or direct MP4/WebM URL.'),
    { status: 400 }
  )
}

async function storeTestimonialMedia({ kind, buffer, contentType, ext }) {
  const assetKey = `${kind}-${crypto.randomUUID()}.${ext}`
  const storageKey = `testimonials_${assetKey}`
  const sha256 = storage.sha256Hex(buffer)
  const stored = await storage.putObject({
    hospitalId: TESTIMONIAL_STORAGE_SCOPE,
    storageKey,
    buffer,
    contentType,
    sha256,
  })
  return {
    assetKey,
    storageKey,
    storageProvider: stored.provider,
    contentType,
    sizeBytes: buffer.length,
    url: `/api/v1/public/testimonials/media/${assetKey}`,
    previewUrl: `/api/v1/testimonials/media/${assetKey}`,
  }
}

async function readTestimonialMedia({ storageKey, storageProvider }) {
  return storage.getObjectStream({
    hospitalId: TESTIMONIAL_STORAGE_SCOPE,
    storageKey,
    storageProvider,
  })
}

async function removeTestimonialMedia({ storageKey, storageProvider }) {
  if (!storageKey) return false
  return storage.deleteObject({
    hospitalId: TESTIMONIAL_STORAGE_SCOPE,
    storageKey,
    storageProvider,
  })
}

module.exports = {
  TESTIMONIAL_STORAGE_SCOPE,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  validateTestimonialUpload,
  validateImageUrl,
  validateVideoUrl,
  extractAssetKeyFromUrl,
  storeTestimonialMedia,
  readTestimonialMedia,
  removeTestimonialMedia,
}

