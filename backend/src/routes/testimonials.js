const express = require('express')
const { body, param, validationResult } = require('express-validator')
const Testimonial = require('../models/Testimonial')
const { protect, requireRoles } = require('../middleware/auth')
const { recordAudit } = require('../utils/audit')
const storage = require('../services/persistentStorage')
const media = require('../services/testimonialMedia')

const publicRouter = express.Router()
const adminRouter = express.Router()

function contentTypeFromKey(assetKey) {
  const lower = String(assetKey || '').toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.mp4')) return 'video/mp4'
  if (lower.endsWith('.webm')) return 'video/webm'
  return 'application/octet-stream'
}

function sendMediaBuffer(req, res, buffer, contentType, cacheControl) {
  res.setHeader('Content-Type', contentType)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', cacheControl)
  res.setHeader('Accept-Ranges', 'bytes')

  const total = buffer.length
  const range = req.headers.range
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [startStr, endStr] = range.replace('bytes=', '').split('-')
    const start = startStr ? parseInt(startStr, 10) : 0
    const end = endStr ? Math.min(parseInt(endStr, 10), total - 1) : total - 1
    if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
      const chunk = buffer.subarray(start, end + 1)
      res.status(206)
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
      res.setHeader('Content-Length', String(chunk.length))
      return res.send(chunk)
    }
  }
  res.setHeader('Content-Length', String(total))
  return res.send(buffer)
}

function findMediaMetaByKey(doc, assetKey) {
  if (!doc) return null
  if (doc.logoAssetKey === assetKey) return { storageKey: doc.logoStorageKey, storageProvider: doc.logoStorageProvider }
  if (doc.thumbnailAssetKey === assetKey) return { storageKey: doc.thumbnailStorageKey, storageProvider: doc.thumbnailStorageProvider }
  if (doc.videoAssetKey === assetKey) return { storageKey: doc.videoStorageKey, storageProvider: doc.videoStorageProvider }
  return null
}

function sanitizeTranslatedQuotes(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    en: String(src.en || '').trim().slice(0, 2000),
    hi: String(src.hi || '').trim().slice(0, 2000),
    mr: String(src.mr || '').trim().slice(0, 2000),
    gu: String(src.gu || '').trim().slice(0, 2000),
    te: String(src.te || '').trim().slice(0, 2000),
  }
}

function resolveStorageMeta(assetKey, existingProvider = '') {
  if (!assetKey) return { assetKey: '', storageKey: '', storageProvider: '' }
  const mode = storage.resolveStorageMode()
  return {
    assetKey,
    storageKey: `testimonials_${assetKey}`,
    storageProvider: existingProvider || mode.provider,
  }
}

// ============================================================================
// PUBLIC ROUTES (/api/v1/public/testimonials)
// ============================================================================

publicRouter.get('/', async (req, res, next) => {
  try {
    const testimonials = await Testimonial.find({ published: true, consentConfirmed: true })
      .sort({ displayOrder: 1, createdAt: -1 })
      .select('organizationName logoUrl clientName designation testimonialText translatedQuotes videoUrl thumbnailUrl displayOrder createdAt')
      .lean()

    res.json({ success: true, data: { testimonials } })
  } catch (err) {
    next(err)
  }
})

publicRouter.get('/media/:assetKey', async (req, res, next) => {
  try {
    const assetKey = String(req.params.assetKey || '')
    if (!/^[a-zA-Z0-9._-]+$/.test(assetKey)) {
      return res.status(400).json({ success: false, message: 'Invalid media key' })
    }
    const doc = await Testimonial.findOne({
      published: true,
      consentConfirmed: true,
      $or: [
        { logoAssetKey: assetKey },
        { thumbnailAssetKey: assetKey },
        { videoAssetKey: assetKey },
      ],
    }).lean()

    const meta = findMediaMetaByKey(doc, assetKey)
    if (!meta || !meta.storageKey) {
      return res.status(404).json({ success: false, message: 'Testimonial media not found' })
    }

    const obj = await media.readTestimonialMedia(meta)
    if (!obj?.buffer) {
      return res.status(404).json({ success: false, message: 'Testimonial media missing from storage' })
    }

    return sendMediaBuffer(req, res, obj.buffer, contentTypeFromKey(assetKey), 'public, max-age=3600')
  } catch (err) {
    next(err)
  }
})

// ============================================================================
// SUPER ADMIN ROUTES (/api/v1/testimonials)
// ============================================================================

adminRouter.use(protect, requireRoles('super_admin'))

adminRouter.get('/', async (req, res, next) => {
  try {
    const testimonials = await Testimonial.find({})
      .sort({ displayOrder: 1, createdAt: -1 })
      .lean()
    const storageStatus = storage.getStorageStatus()
    res.json({ success: true, data: { testimonials, storageStatus } })
  } catch (err) {
    next(err)
  }
})

adminRouter.post(
  '/upload',
  express.raw({
    type: ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm', 'application/octet-stream'],
    limit: '26mb',
  }),
  async (req, res, next) => {
    try {
      const kind = String(req.query.kind || '').trim().toLowerCase()
      const claimedMime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
      const validated = media.validateTestimonialUpload(kind, buffer, claimedMime === 'application/octet-stream' ? '' : claimedMime)
      const stored = await media.storeTestimonialMedia({
        kind,
        buffer,
        contentType: validated.mime,
        ext: validated.ext,
      })

      await recordAudit(req, {
        action: 'testimonial.media.upload',
        resource: 'Testimonial',
        details: { kind, assetKey: stored.assetKey, sizeBytes: stored.sizeBytes, provider: stored.storageProvider },
      })

      res.status(201).json({ success: true, data: stored })
    } catch (err) {
      next(err)
    }
  }
)

adminRouter.get('/media/:assetKey', async (req, res, next) => {
  try {
    const assetKey = String(req.params.assetKey || '')
    if (!/^[a-zA-Z0-9._-]+$/.test(assetKey)) {
      return res.status(400).json({ success: false, message: 'Invalid media key' })
    }
    const mode = storage.resolveStorageMode()
    const doc = await Testimonial.findOne({
      $or: [
        { logoAssetKey: assetKey },
        { thumbnailAssetKey: assetKey },
        { videoAssetKey: assetKey },
      ],
    }).lean()
    const meta = findMediaMetaByKey(doc, assetKey) || {
      storageKey: `testimonials_${assetKey}`,
      storageProvider: mode.provider,
    }
    const obj = await media.readTestimonialMedia(meta)
    if (!obj?.buffer) {
      return res.status(404).json({ success: false, message: 'Media not found' })
    }
    return sendMediaBuffer(req, res, obj.buffer, contentTypeFromKey(assetKey), 'private, max-age=300')
  } catch (err) {
    next(err)
  }
})

const upsertValidators = [
  body('organizationName').isString().trim().isLength({ min: 2, max: 160 }),
  body('clientName').isString().trim().isLength({ min: 2, max: 120 }),
  body('designation').isString().trim().isLength({ min: 2, max: 140 }),
  body('testimonialText').isString().trim().isLength({ min: 5, max: 2000 }),
  body('logoUrl').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }),
  body('videoUrl').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }),
  body('thumbnailUrl').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }),
  body('displayOrder').optional().isInt({ min: 0, max: 10000 }),
  body('published').optional().isBoolean(),
  body('consentConfirmed').optional().isBoolean(),
]

adminRouter.post('/', upsertValidators, async (req, res, next) => {
  try {
    const errors = validationResult(req)
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, message: 'Please complete all required testimonial fields', errors: errors.array() })
    }

    const consentConfirmed = Boolean(req.body.consentConfirmed)
    const published = Boolean(req.body.published)
    if (published && !consentConfirmed) {
      return res.status(400).json({
        success: false,
        message: 'Client permission confirmation is required before publishing a testimonial.',
      })
    }

    const logoUrl = media.validateImageUrl(req.body.logoUrl, 'Logo URL')
    const thumbnailUrl = media.validateImageUrl(req.body.thumbnailUrl, 'Thumbnail URL')
    const videoUrl = media.validateVideoUrl(req.body.videoUrl)

    const logoMeta = resolveStorageMeta(media.extractAssetKeyFromUrl(logoUrl))
    const thumbMeta = resolveStorageMeta(media.extractAssetKeyFromUrl(thumbnailUrl))
    const videoMeta = resolveStorageMeta(media.extractAssetKeyFromUrl(videoUrl))

    const maxOrderDoc = await Testimonial.findOne({}).sort({ displayOrder: -1 }).select('displayOrder').lean()
    const nextOrder = Number.isFinite(Number(req.body.displayOrder))
      ? Number(req.body.displayOrder)
      : ((maxOrderDoc?.displayOrder ?? -1) + 1)

    const created = await Testimonial.create({
      organizationName: req.body.organizationName.trim(),
      logoUrl,
      logoAssetKey: logoMeta.assetKey,
      logoStorageKey: logoMeta.storageKey,
      logoStorageProvider: logoMeta.storageProvider,
      clientName: req.body.clientName.trim(),
      designation: req.body.designation.trim(),
      testimonialText: req.body.testimonialText.trim(),
      translatedQuotes: sanitizeTranslatedQuotes(req.body.translatedQuotes),
      videoUrl,
      videoAssetKey: videoMeta.assetKey,
      videoStorageKey: videoMeta.storageKey,
      videoStorageProvider: videoMeta.storageProvider,
      thumbnailUrl,
      thumbnailAssetKey: thumbMeta.assetKey,
      thumbnailStorageKey: thumbMeta.storageKey,
      thumbnailStorageProvider: thumbMeta.storageProvider,
      displayOrder: nextOrder,
      published,
      consentConfirmed,
      createdBy: req.user._id,
      updatedBy: req.user._id,
    })

    await recordAudit(req, {
      action: 'testimonial.create',
      resource: 'Testimonial',
      resourceId: String(created._id),
      details: { organizationName: created.organizationName, published: created.published },
    })

    res.status(201).json({ success: true, data: { testimonial: created } })
  } catch (err) {
    next(err)
  }
})

adminRouter.patch('/reorder', [
  body('orderedIds').isArray({ min: 1, max: 200 }),
  body('orderedIds.*').isMongoId(),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) {
      return res.status(400).json({ success: false, message: 'Invalid reorder payload' })
    }
    const { orderedIds } = req.body
    await Promise.all(
      orderedIds.map((id, index) =>
        Testimonial.updateOne({ _id: id }, { $set: { displayOrder: index, updatedBy: req.user._id } })
      )
    )
    const testimonials = await Testimonial.find({}).sort({ displayOrder: 1, createdAt: -1 }).lean()
    await recordAudit(req, {
      action: 'testimonial.reorder',
      resource: 'Testimonial',
      details: { count: orderedIds.length },
    })
    res.json({ success: true, data: { testimonials } })
  } catch (err) {
    next(err)
  }
})

adminRouter.patch('/:id', [param('id').isMongoId(), ...upsertValidators.map((v) => v.optional())], async (req, res, next) => {
  try {
    const errors = validationResult(req)
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, message: 'Invalid testimonial update payload', errors: errors.array() })
    }
    const existing = await Testimonial.findById(req.params.id)
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Testimonial not found' })
    }

    const nextConsent = req.body.consentConfirmed !== undefined ? Boolean(req.body.consentConfirmed) : existing.consentConfirmed
    const nextPublished = req.body.published !== undefined ? Boolean(req.body.published) : existing.published
    if (nextPublished && !nextConsent) {
      return res.status(400).json({
        success: false,
        message: 'Client permission confirmation is required before publishing a testimonial.',
      })
    }

    if (req.body.organizationName !== undefined) existing.organizationName = String(req.body.organizationName).trim()
    if (req.body.clientName !== undefined) existing.clientName = String(req.body.clientName).trim()
    if (req.body.designation !== undefined) existing.designation = String(req.body.designation).trim()
    if (req.body.testimonialText !== undefined) existing.testimonialText = String(req.body.testimonialText).trim()
    if (req.body.translatedQuotes !== undefined) existing.translatedQuotes = sanitizeTranslatedQuotes(req.body.translatedQuotes)
    if (req.body.displayOrder !== undefined) existing.displayOrder = Number(req.body.displayOrder)

    if (req.body.logoUrl !== undefined) {
      const logoUrl = media.validateImageUrl(req.body.logoUrl, 'Logo URL')
      const newKey = media.extractAssetKeyFromUrl(logoUrl)
      if (existing.logoStorageKey && existing.logoAssetKey !== newKey) {
        await media.removeTestimonialMedia({ storageKey: existing.logoStorageKey, storageProvider: existing.logoStorageProvider }).catch(() => {})
      }
      const meta = resolveStorageMeta(newKey, existing.logoStorageProvider)
      existing.logoUrl = logoUrl
      existing.logoAssetKey = meta.assetKey
      existing.logoStorageKey = meta.storageKey
      existing.logoStorageProvider = meta.storageProvider
    }

    if (req.body.thumbnailUrl !== undefined) {
      const thumbnailUrl = media.validateImageUrl(req.body.thumbnailUrl, 'Thumbnail URL')
      const newKey = media.extractAssetKeyFromUrl(thumbnailUrl)
      if (existing.thumbnailStorageKey && existing.thumbnailAssetKey !== newKey) {
        await media.removeTestimonialMedia({ storageKey: existing.thumbnailStorageKey, storageProvider: existing.thumbnailStorageProvider }).catch(() => {})
      }
      const meta = resolveStorageMeta(newKey, existing.thumbnailStorageProvider)
      existing.thumbnailUrl = thumbnailUrl
      existing.thumbnailAssetKey = meta.assetKey
      existing.thumbnailStorageKey = meta.storageKey
      existing.thumbnailStorageProvider = meta.storageProvider
    }

    if (req.body.videoUrl !== undefined) {
      const videoUrl = media.validateVideoUrl(req.body.videoUrl)
      const newKey = media.extractAssetKeyFromUrl(videoUrl)
      if (existing.videoStorageKey && existing.videoAssetKey !== newKey) {
        await media.removeTestimonialMedia({ storageKey: existing.videoStorageKey, storageProvider: existing.videoStorageProvider }).catch(() => {})
      }
      const meta = resolveStorageMeta(newKey, existing.videoStorageProvider)
      existing.videoUrl = videoUrl
      existing.videoAssetKey = meta.assetKey
      existing.videoStorageKey = meta.storageKey
      existing.videoStorageProvider = meta.storageProvider
    }

    existing.consentConfirmed = nextConsent
    existing.published = nextPublished
    existing.updatedBy = req.user._id
    await existing.save()

    await recordAudit(req, {
      action: 'testimonial.update',
      resource: 'Testimonial',
      resourceId: String(existing._id),
      details: { organizationName: existing.organizationName, published: existing.published },
    })

    res.json({ success: true, data: { testimonial: existing } })
  } catch (err) {
    next(err)
  }
})

adminRouter.delete('/:id', [param('id').isMongoId()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) {
      return res.status(400).json({ success: false, message: 'Invalid testimonial ID' })
    }
    const doc = await Testimonial.findByIdAndDelete(req.params.id)
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Testimonial not found' })
    }

    await Promise.all([
      media.removeTestimonialMedia({ storageKey: doc.logoStorageKey, storageProvider: doc.logoStorageProvider }).catch(() => {}),
      media.removeTestimonialMedia({ storageKey: doc.thumbnailStorageKey, storageProvider: doc.thumbnailStorageProvider }).catch(() => {}),
      media.removeTestimonialMedia({ storageKey: doc.videoStorageKey, storageProvider: doc.videoStorageProvider }).catch(() => {}),
    ])

    await recordAudit(req, {
      action: 'testimonial.delete',
      resource: 'Testimonial',
      resourceId: String(doc._id),
      details: { organizationName: doc.organizationName },
    })

    res.json({ success: true, message: 'Testimonial deleted' })
  } catch (err) {
    next(err)
  }
})

module.exports = { publicRouter, adminRouter }

