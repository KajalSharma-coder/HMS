const { Router } = require('express')
const express = require('express')
const mongoose = require('mongoose')
const { body, validationResult } = require('express-validator')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const AuditLog = require('../models/AuditLog')
const PlatformSettings = require('../models/PlatformSettings')
const Patient = require('../models/Patient')
const Appointment = require('../models/Appointment')
const BrandingAsset = require('../models/BrandingAsset')
const { protect, requireRoles } = require('../middleware/auth')
const { presets, safeTheme, safeLayout, validPaletteColor, resolveAppearance, canManageHospital } = require('../config/appearance')
const { storeHospitalImage, storeDurableImage, validateExternalHttpsImageUrl } = require('../utils/hospitalBrandingFiles')
const { nextIdentifier } = require('../services/sequence')
const router = Router()
router.use(protect)
function canAccessHospital(req, id) { return req.user.role === 'super_admin' || String(req.user.hospital?._id) === String(id) }
async function getPlatformAppearance() {
  let settings = await PlatformSettings.findOne({ key: 'appearance' })
  if (!settings) {
    try { settings = await PlatformSettings.create({ key: 'appearance', defaultTheme: presets.defaultTheme, defaultLayout: presets.defaultLayout, availableThemes: presets.themes.map((item) => item.id), availableLayouts: presets.layouts.map((item) => item.id), defaultLanguage: 'en' }) }
    catch (error) { if (error.code !== 11000) throw error; settings = await PlatformSettings.findOne({ key: 'appearance' }) }
  }
  return settings
}
function adminCanAccess(req, id) { return ['super_admin', 'hospital_admin'].includes(req.user.role) && canManageHospital(req.user, id) }
function badFields(res, message = 'Invalid appearance configuration') { return res.status(400).json({ success: false, message }) }
function portalName(value) { return value === 'patient' || value === 'patientPortal' ? 'patientPortal' : 'adminPortal' }
function portalSnapshot(hospital, portal) {
  const saved = hospital.settings?.appearance || {}
  const selected = saved[portal]?.published || (portal === 'adminPortal' ? saved : {})
  return selected
}

router.get('/platform/appearance', requireRoles('super_admin'), async (req, res, next) => {
  try { const settings = await getPlatformAppearance(); return res.json({ success: true, data: { appearance: settings, presets } }) }
  catch (error) { return next(error) }
})

router.put('/platform/appearance', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const body = req.body || {}
    const themeIds = new Set(presets.themes.map((item) => item.id)), layoutIds = new Set(presets.layouts.map((item) => item.id))
    const themes = Array.isArray(body.availableThemes) ? [...new Set(body.availableThemes)] : null
    const layouts = Array.isArray(body.availableLayouts) ? [...new Set(body.availableLayouts)] : null
    if (!themes || !themes.length || themes.length > themeIds.size || themes.some((id) => !themeIds.has(id)) || !layouts || !layouts.length || layouts.length > layoutIds.size || layouts.some((id) => !layoutIds.has(id))) return badFields(res)
    if (!themeIds.has(body.defaultTheme) || !themes.includes(body.defaultTheme) || !layoutIds.has(body.defaultLayout) || !layouts.includes(body.defaultLayout) || !['en', 'hi'].includes(body.defaultLanguage)) return badFields(res)
    const settings = await getPlatformAppearance()
    settings.defaultTheme = body.defaultTheme; settings.defaultLayout = body.defaultLayout
    settings.availableThemes = themes; settings.availableLayouts = layouts; settings.defaultLanguage = body.defaultLanguage
    await settings.save()
    await AuditLog.create({ actor: req.user._id, action: 'platform.appearance.update', resource: 'PlatformSettings', resourceId: String(settings._id), ip: req.ip, metadata: { defaultTheme: settings.defaultTheme, defaultLayout: settings.defaultLayout, availableThemeCount: themes.length, availableLayoutCount: layouts.length, defaultLanguage: settings.defaultLanguage } })
    return res.json({ success: true, data: { appearance: settings } })
  } catch (error) { return next(error) }
})

router.get('/:id/appearance', requireRoles('super_admin', 'hospital_admin'), async (req, res, next) => {
  try {
    if (!adminCanAccess(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const hospital = await Hospital.findById(req.params.id).select('settings.appearance')
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const platform = await getPlatformAppearance()
    const portal = portalName(req.query.portal)
    const appearance = resolveAppearance(portalSnapshot(hospital, portal), platform)
    const portalState = hospital.settings?.appearance?.[portal] || {}
    return res.json({ success: true, data: { appearance, draft: portalState.draft || appearance, published: portalState.published || appearance, portal: portal === 'patientPortal' ? 'patient' : 'admin', availableThemes: platform.availableThemes, availableLayouts: platform.availableLayouts, defaults: { theme: platform.defaultTheme, layout: platform.defaultLayout, language: platform.defaultLanguage } } })
  } catch (error) { return next(error) }
})

router.put('/:id/appearance', requireRoles('super_admin', 'hospital_admin'), async (req, res, next) => {
  try {
    if (!adminCanAccess(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const platform = await getPlatformAppearance(), body = req.body || {}, { theme, layout, language } = body
    const portal = portalName(body.portal), action = ['save','publish','reset'].includes(body.action) ? body.action : 'publish'
    if (action !== 'reset' && (!platform.availableThemes.includes(theme) || !platform.availableLayouts.includes(layout) || !['en','hi'].includes(language))) return badFields(res)
    const prefix = `settings.appearance.${portal}`
    const legacy = portal === 'adminPortal' ? { 'settings.appearance.theme': theme, 'settings.appearance.layout': layout, 'settings.appearance.defaultLanguage': language } : {}
    let update
    if (action === 'reset') update = { $unset: { [`${prefix}.draft`]: 1, [`${prefix}.published`]: 1 }, $set: legacy }
    else if (action === 'save') update = { $set: { [`${prefix}.draft`]: { theme, layout, defaultLanguage: language } } }
    else update = { $set: { [`${prefix}.published`]: { theme, layout, defaultLanguage: language }, ...legacy } }
    const hospital = await Hospital.findOneAndUpdate({ _id: req.params.id }, update, { returnDocument: 'after', runValidators: true }).select('settings.appearance')
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: `hospital.appearance.${action}`, resource: 'Hospital', resourceId: String(hospital._id), ip: req.ip, metadata: { portal, theme, layout, language } })
    const current = resolveAppearance(portalSnapshot(hospital, portal), platform)
    return res.json({ success: true, data: { appearance: current, action, portal: portal === 'patientPortal' ? 'patient' : 'admin', availableThemes: platform.availableThemes, availableLayouts: platform.availableLayouts } })
  } catch (error) { return next(error) }
})

router.get('/:id/branding', requireRoles('super_admin', 'hospital_admin'), async (req, res, next) => {
  try {
    if (!adminCanAccess(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const hospital = await Hospital.findById(req.params.id).select('name email phone address publicSlug logoUrl settings.branding')
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const base = `/api/v1/public/hospitals/${hospital.publicSlug}/branding`
    const branding = hospital.settings?.branding || {}
    return res.json({ success: true, data: { branding: { displayName: branding.displayName || hospital.name, email: hospital.email || '', phone: hospital.phone || '', address: hospital.address || '', primaryColor: branding.primaryColor || '#176c75', secondaryColor: branding.secondaryColor || '#56b6a5', welcomeMessage: branding.welcomeMessage || '', logoUrl: branding.logoFile ? `${base}/logo` : (hospital.logoUrl || ''), bannerUrl: branding.bannerFile ? `${base}/banner` : '', logoSource: branding.logoFile ? 'upload' : (hospital.logoUrl ? 'url' : 'none') } } })
  } catch (error) { return next(error) }
})

router.put('/:id/branding', requireRoles('super_admin', 'hospital_admin'), async (req, res, next) => {
  try {
    if (!adminCanAccess(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const body = req.body || {}
    if (Object.keys(body).some((key) => !['displayName','welcomeMessage','address','phone','email','primaryColor','secondaryColor','logoUrl'].includes(key))) return badFields(res)
    const stringFields = [['displayName', 2, 120], ['welcomeMessage', 0, 300], ['address', 0, 400], ['phone', 0, 24], ['email', 0, 254]]
    for (const [field, min, max] of stringFields) if (body[field] !== undefined && (typeof body[field] !== 'string' || body[field].trim().length < min || body[field].trim().length > max)) return badFields(res, `Invalid ${field}`)
    if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return badFields(res, 'Invalid email')
    if (body.primaryColor !== undefined && !validPaletteColor(body.primaryColor)) return badFields(res, 'Invalid primary color')
    if (body.secondaryColor !== undefined && !validPaletteColor(body.secondaryColor)) return badFields(res, 'Invalid secondary color')
    const hospital = await Hospital.findById(req.params.id)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const updates = {}
    for (const field of ['displayName','primaryColor','secondaryColor','welcomeMessage']) if (body[field] !== undefined) updates[`settings.branding.${field}`] = body[field].trim()
    for (const field of ['email','phone','address']) if (body[field] !== undefined) updates[field] = body[field].trim()
    if (body.logoUrl !== undefined) {
      const check = validateExternalHttpsImageUrl(body.logoUrl)
      if (!check.ok) return badFields(res, check.message)
      updates.logoUrl = check.url
      if (check.url) updates['settings.branding.logoFile'] = ''
    }
    if (Object.keys(updates).length) await Hospital.updateOne({ _id: hospital._id }, { $set: updates }, { runValidators: true })
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: 'hospital.branding.update', resource: 'Hospital', resourceId: String(hospital._id), ip: req.ip, metadata: { fields: Object.keys(body).filter((key) => ['displayName','primaryColor','secondaryColor','welcomeMessage','address','phone','email','logoUrl'].includes(key)) } })
    return res.json({ success: true, data: { saved: true } })
  } catch (error) { return next(error) }
})

router.post('/:id/branding/:asset', requireRoles('super_admin', 'hospital_admin'), express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '2mb' }), async (req, res, next) => {
  try {
    if (!['logo','banner'].includes(req.params.asset)) return badFields(res, 'Unknown branding image type')
    if (!adminCanAccess(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    if (!Buffer.isBuffer(req.body)) return badFields(res, 'Upload a PNG, JPEG, or WebP image')
    const hospital = await Hospital.findById(req.params.id).select('publicSlug logoUrl settings.branding')
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const oldFilename = hospital.get(`settings.branding.${req.params.asset}File`) || ''
    const stored = await storeDurableImage({ buffer: req.body, claimedMime: req.headers['content-type']?.split(';')[0]?.trim().toLowerCase(), hospitalId: hospital._id, kind: req.params.asset === 'logo' ? 'hospital_logo' : 'hospital_banner' })
    hospital.set(`settings.branding.${req.params.asset}File`, stored.filename)
    if (req.params.asset === 'logo') hospital.logoUrl = ''
    await hospital.save()
    if (oldFilename && oldFilename !== stored.filename) {
      await BrandingAsset.deleteOne({ filename: oldFilename, hospital: hospital._id })
    }
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: `hospital.branding.${req.params.asset}.upload`, resource: 'Hospital', resourceId: String(hospital._id), ip: req.ip, metadata: { mime: stored.mime, width: stored.width, height: stored.height, size: stored.size } })
    return res.status(201).json({ success: true, data: { url: `/api/v1/public/hospitals/${hospital.publicSlug}/branding/${req.params.asset}` } })
  } catch (error) { return next(error) }
})

router.delete('/:id/branding/:asset', requireRoles('super_admin', 'hospital_admin'), async (req, res, next) => {
  try {
    if (!['logo','banner'].includes(req.params.asset)) return badFields(res, 'Unknown branding image type')
    if (!adminCanAccess(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const updates = { [`settings.branding.${req.params.asset}File`]: '' }
    if (req.params.asset === 'logo') updates.logoUrl = ''
    const previous = await Hospital.findByIdAndUpdate(req.params.id, { $set: updates }, { returnDocument: 'before' })
    if (!previous) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const oldFilename = previous.get(`settings.branding.${req.params.asset}File`) || ''
    if (oldFilename) {
      await BrandingAsset.deleteOne({ filename: oldFilename, hospital: previous._id })
    }
    await AuditLog.create({ actor: req.user._id, hospital: previous._id, action: `hospital.branding.${req.params.asset}.remove`, resource: 'Hospital', resourceId: String(previous._id), ip: req.ip })
    return res.json({ success: true, data: { removed: true } })
  } catch (error) { return next(error) }
})

router.get('/', async (req, res, next) => {
  try {
    if (req.user.role !== 'super_admin') {
      if (!req.user.hospital) return res.status(403).json({ success: false, message: 'Hospital scope is required' })
      return res.json({ success: true, data: { hospitals: [req.user.hospital] } })
    }
    const page = Math.max(Number(req.query.page) || 1, 1)
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100)
    const term = String(req.query.search || '').slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const query = { ...(term ? { $or: [{ name: new RegExp(term, 'i') }, { code: new RegExp(term, 'i') }, { email: new RegExp(term, 'i') }] } : {}), ...(['active', 'inactive'].includes(req.query.status) ? { isActive: req.query.status === 'active' } : {}) }
    const [hospitals, total] = await Promise.all([Hospital.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), Hospital.countDocuments(query)])
    return res.json({ success: true, data: { hospitals, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } })
  } catch (error) { return next(error) }
})

router.get('/system-status', async (req, res, next) => {
  try {
    const mongoose = require('mongoose')
    const Notification = require('../models/Notification')
    const Payment = require('../models/Payment')
    const { getStorageStatus } = require('../services/persistentStorage')
    const hospitalId = req.user.role === 'super_admin' ? (req.query.hospitalId || req.user.hospital?._id || req.user.hospital) : (req.user.hospital?._id || req.user.hospital)
    const hospital = hospitalId
      ? await Hospital.findById(hospitalId)
        .select('name code isActive settings.modules settings.payment settings.notifications.whatsappEnabled settings.notifications.whatsappBusiness.wabaId settings.notifications.whatsappBusiness.phoneNumberId settings.notifications.whatsappBusiness.tokenConfigured settings.notifications.whatsappBusiness.metaVerified settings.notifications.whatsappBusiness.liveApproved settings.notifications.whatsappBusiness.verificationError settings.notifications.whatsappBusiness.connectionStatus settings.notifications.whatsappBusiness.templateApprovalStatus settings.timezone')
        .lean()
      : null
    const dbReady = mongoose.connection.readyState === 1
    const { getEmailProviderDiagnostics } = require('../services/notificationProviders')
    const emailDiag = getEmailProviderDiagnostics()
    const otpLive = process.env.PATIENT_OTP_DELIVERY_MODE === 'live'
    const emailLive = process.env.NOTIFICATION_DELIVERY_MODE === 'live' || process.env.EMAIL_NOTIFICATION_DELIVERY_MODE === 'live'
    const vapidConfigured = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
    const pushEnabled = process.env.PUSH_NOTIFICATIONS_ENABLED !== 'false'
    const rzpTestConfigured = Boolean(
      (process.env.RAZORPAY_TEST_KEY_ID || process.env.RAZORPAY_KEY_ID) &&
      (process.env.RAZORPAY_TEST_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET)
    )
    const rzpLiveConfigured = Boolean(process.env.RAZORPAY_LIVE_KEY_ID && process.env.RAZORPAY_LIVE_KEY_SECRET)
    const rzpLiveEnvAllowed = process.env.RAZORPAY_LIVE_ENABLED === 'true' && String(process.env.HMS_DEPLOY_ENV || '').toLowerCase() === 'production'
    const hospPay = hospital?.settings?.payment || {}
    const waBiz = hospital?.settings?.notifications?.whatsappBusiness || {}
    const waGlobalLive = String(process.env.WHATSAPP_DELIVERY_MODE || '').toLowerCase() === 'live'
    const storageInfo = getStorageStatus()

    const [emailVerified, rzpVerified] = await Promise.all([
      dbReady && hospitalId ? Notification.exists({ hospital: hospitalId, channel: 'email', status: { $in: ['sent', 'delivered'] } }) : false,
      dbReady && hospitalId ? Payment.exists({ hospital: hospitalId, status: 'captured', gatewayPaymentId: { $regex: '^pay_' } }) : false,
    ])
    const emailLabelMap = { resend: 'Resend API', gmail_api: 'Gmail API', smtp: 'SMTP' }
    const emailProviderLabel = emailLabelMap[emailDiag.provider] || String(emailDiag.provider || 'SMTP').toUpperCase()
    const emailStatus = !emailDiag.configured
      ? 'not_configured'
      : !(otpLive || emailLive)
        ? 'disabled'
        : emailDiag.lastFailureAt && (!emailDiag.lastSuccessAt || emailDiag.lastFailureAt > emailDiag.lastSuccessAt)
          ? 'configuration_error'
          : (emailDiag.providerAccepted || emailVerified)
            ? 'connected'
            : 'configured'
    const emailDetail = !emailDiag.configured
      ? `${emailDiag.provider} credentials not configured`
      : emailDiag.lastFailureCategory && emailStatus === 'configuration_error'
        ? `${emailDiag.provider} failed (${emailDiag.lastFailureCategory})`
        : emailDiag.providerAccepted
          ? `${emailDiag.provider} provider-accepted`
          : emailDiag.authenticated
            ? `${emailDiag.provider} authenticated`
            : `${emailDiag.provider} configured (${otpLive ? 'live OTP' : 'mock mode'})`

    let rzpStatus = 'disabled'
    let rzpDetail = 'Disabled for hospital'
    if (hospPay.enabled) {
      if (hospPay.mode === 'live') {
        if (!hospPay.liveApproved) {
          rzpStatus = 'approval_required'
          rzpDetail = 'Super Admin live approval required'
        } else if (!rzpLiveConfigured || !rzpLiveEnvAllowed) {
          rzpStatus = 'configuration_error'
          rzpDetail = 'Live credentials or production live gate missing'
        } else {
          rzpStatus = 'live'
          rzpDetail = 'Live Mode active'
        }
      } else if (!rzpTestConfigured) {
        rzpStatus = 'not_configured'
        rzpDetail = 'Test gateway keys missing (simulated fallback only in non-prod)'
      } else {
        rzpStatus = 'test_mode'
        rzpDetail = rzpVerified ? 'Test Mode verified (captured test payment)' : 'Test Mode credentials configured'
      }
    }

    let waStatus = 'not_configured'
    let waDetail = 'Hospital WhatsApp Business Account not configured'
    if (waBiz.verificationError) {
      waStatus = 'configuration_error'
      waDetail = waBiz.verificationError
    } else if (waBiz.wabaId && waBiz.phoneNumberId && waBiz.tokenConfigured) {
      if (!waBiz.metaVerified) {
        waStatus = 'verification_pending'
        waDetail = 'Credentials saved; Meta WABA verification pending'
      } else if (!waBiz.liveApproved) {
        waStatus = 'approval_required'
        waDetail = 'Meta verified; Super Admin live approval required'
      } else if (!waGlobalLive || !hospital?.settings?.notifications?.whatsappEnabled) {
        waStatus = 'connected'
        waDetail = 'Verified & approved (global live delivery gated)'
      } else {
        waStatus = 'live'
        waDetail = 'Hospital WhatsApp Business active'
      }
    }

    const integrations = [
      { id: 'database', label: 'Database (MongoDB)', status: dbReady ? 'connected' : 'configuration_error', detail: dbReady ? 'Connected and ready' : 'Database connection unavailable' },
      { id: 'email_otp', label: `Email & Patient OTP (${emailProviderLabel})`, status: emailStatus, detail: emailDetail },
      { id: 'razorpay', label: 'Hospital Payments (Razorpay)', status: rzpStatus, detail: rzpDetail },
      { id: 'whatsapp', label: 'WhatsApp Business (Multi-Tenant)', status: waStatus, detail: waDetail },
      { id: 'storage', label: `Persistent Storage (${String(storageInfo.provider || 'local').toUpperCase()})`, status: storageInfo.ready ? (storageInfo.s3Configured ? 'connected' : 'configured') : 'not_configured', detail: storageInfo.errorReason || (storageInfo.s3Configured ? 'Private S3/R2 bucket configured' : 'Local development storage active') },
      { id: 'web_push', label: 'Web Push (VAPID)', status: !pushEnabled ? 'disabled' : vapidConfigured ? 'configured' : 'not_configured', detail: !pushEnabled ? 'Disabled by configuration' : vapidConfigured ? 'VAPID keys configured' : 'VAPID keys missing' },
    ]
    return res.json({ success: true, data: { hospital, integrations } })
  } catch (error) { return next(error) }
})

router.get('/platform/overview', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const [hospitals, activeHospitals, administrators, activeAdministrators, patients, appointments] = await Promise.all([
      Hospital.countDocuments(), Hospital.countDocuments({ isActive: true }), User.countDocuments({ role: 'hospital_admin' }), User.countDocuments({ role: 'hospital_admin', isActive: true }), Patient.countDocuments(), Appointment.countDocuments(),
    ])
    return res.json({ success: true, data: { hospitals, activeHospitals, suspendedHospitals: hospitals - activeHospitals, administrators, activeAdministrators, patients, appointments } })
  } catch (error) { return next(error) }
})

router.get('/administrators', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20))
    const filter = { role: 'hospital_admin' }
    if (req.query.hospital) {
      if (!mongoose.isValidObjectId(req.query.hospital)) return badFields(res, 'Invalid hospital id')
      filter.hospital = req.query.hospital
    }
    if (req.query.status === 'active') filter.isActive = true
    if (req.query.status === 'inactive') filter.isActive = false
    const search = String(req.query.search || '').trim().slice(0, 80)
    if (search) {
      const safe = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { name: new RegExp(safe, 'i') },
        { email: new RegExp(safe, 'i') },
        { employeeId: new RegExp(safe, 'i') },
        { mobile: new RegExp(safe, 'i') },
      ]
    }
    const [rows, total, allTotal, allActive] = await Promise.all([
      User.find(filter)
        .select('name email mobile employeeId role isActive mustChangePassword hospital createdAt lastLoginAt')
        .populate('hospital', 'name code isActive')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
      User.countDocuments({ role: 'hospital_admin' }),
      User.countDocuments({ role: 'hospital_admin', isActive: true }),
    ])
    return res.json({
      success: true,
      data: {
        administrators: rows,
        summary: { total: allTotal, active: allActive, inactive: allTotal - allActive },
        pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      },
    })
  } catch (error) { return next(error) }
})

router.get('/:id/administrators', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const rows = await User.find({ hospital: req.params.id, role: 'hospital_admin' }).select('name email mobile employeeId role isActive mustChangePassword authVersion createdAt lastLoginAt').sort({ createdAt: 1 }).lean()
    return res.json({ success: true, data: { administrators: rows } })
  } catch (error) { return next(error) }
})

router.post('/:id/administrators', requireRoles('super_admin'), [body('name').trim().isLength({ min: 2, max: 100 }), body('email').isEmail().normalizeEmail(), body('password').isString().isLength({ min: 10, max: 128 }), body('mobile').optional({ values: 'falsy' }).matches(/^[+\d][\d\s().-]{6,22}$/), body('isActive').optional().isBoolean()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return badFields(res, 'Check administrator name, email, mobile, and password')
    const hospital = await Hospital.findOne({ _id: req.params.id, isActive: true }).select('_id')
    if (!hospital) return res.status(404).json({ success: false, message: 'Active hospital not found' })
    const employeeId = await nextIdentifier('ADM')
    const isActive = req.body.isActive !== undefined ? Boolean(req.body.isActive) : true
    const admin = await User.create({ name: req.body.name, email: req.body.email, mobile: req.body.mobile || '', employeeId, password: await User.hashPassword(req.body.password), mustChangePassword: true, role: 'hospital_admin', hospital: hospital._id, isActive })
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: 'hospital.administrator.create', resource: 'User', resourceId: String(admin._id), ip: req.ip, metadata: { role: admin.role, employeeId } })
    return res.status(201).json({ success: true, data: { administrator: { id: admin._id, _id: admin._id, name: admin.name, email: admin.email, mobile: admin.mobile, employeeId: admin.employeeId, role: admin.role, isActive: admin.isActive, mustChangePassword: admin.mustChangePassword, createdAt: admin.createdAt } } })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'An account with this email already exists' })
    return next(error)
  }
})

router.put('/:id/administrators/:adminId', requireRoles('super_admin'), [body('name').optional().trim().isLength({ min: 2, max: 100 }), body('email').optional().isEmail().normalizeEmail(), body('mobile').optional({ values: 'falsy' }).matches(/^[+\d][\d\s().-]{6,22}$/), body('hospitalId').optional().isMongoId()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return badFields(res, 'Check administrator details')
    const admin = await User.findOne({ _id: req.params.adminId, hospital: req.params.id, role: 'hospital_admin' })
    if (!admin) return res.status(404).json({ success: false, message: 'Hospital administrator not found' })
    if (req.body.name !== undefined) admin.name = req.body.name
    if (req.body.email !== undefined) admin.email = req.body.email
    if (req.body.mobile !== undefined) admin.mobile = req.body.mobile || ''
    if (req.body.hospitalId && String(req.body.hospitalId) !== String(admin.hospital)) {
      const targetHospital = await Hospital.findOne({ _id: req.body.hospitalId, isActive: true }).select('_id')
      if (!targetHospital) return res.status(404).json({ success: false, message: 'Target active hospital not found' })
      admin.hospital = targetHospital._id
      admin.authVersion = (admin.authVersion || 0) + 1
    }
    await admin.save()
    await AuditLog.create({ actor: req.user._id, hospital: admin.hospital, action: 'hospital.administrator.update', resource: 'User', resourceId: String(admin._id), ip: req.ip })
    return res.json({ success: true, data: { administrator: { id: admin._id, _id: admin._id, name: admin.name, email: admin.email, mobile: admin.mobile, employeeId: admin.employeeId, role: admin.role, isActive: admin.isActive, hospital: admin.hospital } } })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'An account with this email already exists' })
    return next(error)
  }
})

router.patch('/:id/administrators/:adminId/status', requireRoles('super_admin'), async (req, res, next) => {
  try {
    if (typeof req.body?.isActive !== 'boolean') return badFields(res, 'isActive must be boolean')
    const admin = await User.findOne({ _id: req.params.adminId, hospital: req.params.id, role: 'hospital_admin' })
    if (!admin) return res.status(404).json({ success: false, message: 'Hospital administrator not found' })
    admin.isActive = req.body.isActive; admin.authVersion = (admin.authVersion || 0) + 1; await admin.save()
    await AuditLog.create({ actor: req.user._id, hospital: req.params.id, action: admin.isActive ? 'hospital.administrator.activate' : 'hospital.administrator.suspend', resource: 'User', resourceId: String(admin._id), ip: req.ip })
    return res.json({ success: true, data: { administrator: { id: admin._id, name: admin.name, email: admin.email, role: admin.role, isActive: admin.isActive } } })
  } catch (error) { return next(error) }
})

router.post('/:id/administrators/:adminId/reset-password', requireRoles('super_admin'), [body('password').isString().isLength({ min: 10, max: 128 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return badFields(res, 'Password must be at least 10 characters')
    const admin = await User.findOne({ _id: req.params.adminId, hospital: req.params.id, role: 'hospital_admin' })
    if (!admin) return res.status(404).json({ success: false, message: 'Hospital administrator not found' })
    admin.password = await User.hashPassword(req.body.password); admin.mustChangePassword = true; admin.authVersion = (admin.authVersion || 0) + 1; await admin.save()
    await AuditLog.create({ actor: req.user._id, hospital: req.params.id, action: 'hospital.administrator.password_reset', resource: 'User', resourceId: String(admin._id), ip: req.ip })
    return res.json({ success: true, message: 'Administrator password reset; sign in again.' })
  } catch (error) { return next(error) }
})

router.put('/:id/modules', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const modules = req.body?.modules
    if (!modules || typeof modules !== 'object' || Array.isArray(modules) || Object.values(modules).some(value => typeof value !== 'boolean')) return badFields(res, 'Modules must be a map of boolean values')
    const hospital = await Hospital.findByIdAndUpdate(req.params.id, { $set: { 'settings.modules': modules } }, { returnDocument: 'after', runValidators: true }).select('name code settings.modules')
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: 'hospital.modules.update', resource: 'Hospital', resourceId: String(hospital._id), ip: req.ip, metadata: { modules } })
    return res.json({ success: true, data: { modules: hospital.settings.modules } })
  } catch (error) { return next(error) }
})

router.post('/', requireRoles('super_admin'), [body('name').trim().isLength({ min: 2, max: 120 }), body('code').trim().isLength({ min: 2, max: 30 }).matches(/^[a-z0-9-]+$/i), body('logoUrl').optional({ values: 'falsy' }).isURL({ require_protocol: true, protocols: ['http','https'] }), body('admin.name').trim().isLength({ min: 2, max: 100 }), body('admin.email').isEmail().normalizeEmail(), body('admin.password').isLength({ min: 10, max: 128 })], async (req, res, next) => {
  let hospital
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Check hospital and administrator fields' })
    hospital = await Hospital.create({ name: req.body.name, code: req.body.code, logoUrl: req.body.logoUrl || '', email: req.body.email, phone: req.body.phone, address: req.body.address })
    const admin = await User.create({ name: req.body.admin.name, email: req.body.admin.email, password: await User.hashPassword(req.body.admin.password), role: 'hospital_admin', hospital: hospital._id })
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: 'hospital.create', resource: 'Hospital', resourceId: hospital._id.toString(), ip: req.ip, metadata: { code: hospital.code, administrator: String(admin._id) } })
    return res.status(201).json({ success: true, data: { hospital, administrator: { id: admin._id, name: admin.name, email: admin.email, role: admin.role } } })
  } catch (error) {
    if (hospital) await Promise.all([Hospital.deleteOne({ _id: hospital._id }), User.deleteOne({ hospital: hospital._id })])
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'Hospital code or administrator email is already in use' })
    return next(error)
  }
})

router.get('/:id', async (req, res, next) => {
  try {
    if (!canAccessHospital(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const hospital = await Hospital.findById(req.params.id)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    return res.json({ success: true, data: { hospital } })
  } catch (error) { return next(error) }
})

function classifyPortalHost(hostname) {
  const host = String(hostname || '').toLowerCase()
  if (!host) return 'local'
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return 'local'
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith('.local')) return 'lan'
  if (/^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(host) || host.endsWith('.aistudio.google.com')) return 'preview'
  return 'public'
}

const { detectActiveLanIPv4 } = require('../config/network')

function resolvePortalBaseUrl(req) {
  const webPort = Number(process.env.HMS_WEB_PORT) || 3000
  const detectedLanIp = process.env.HMS_DETECTED_LAN_IP || detectActiveLanIPv4()
  const localBaseUrl = `http://localhost:${webPort}`
  const lanBaseUrl = detectedLanIp ? `http://${detectedLanIp}:${webPort}` : null
  let outdatedConfiguredUrl = ''

  const candidates = [process.env.PUBLIC_PORTAL_URL, process.env.FRONTEND_URL]
  for (const raw of candidates) {
    if (!raw) continue
    try {
      const parsed = new URL(String(raw).trim())
      if (['http:', 'https:'].includes(parsed.protocol)) {
        const accessibility = classifyPortalHost(parsed.hostname)
        if (process.env.NODE_ENV === 'production' && accessibility === 'public' && parsed.protocol !== 'https:') {
          continue
        }
        if (accessibility === 'public' && parsed.protocol === 'https:') {
          return {
            baseUrl: parsed.origin,
            localBaseUrl,
            lanBaseUrl,
            detectedLanIp,
            outdatedConfiguredUrl: '',
            accessibility,
            isPubliclyAccessible: true,
          }
        }
        if (process.env.NODE_ENV !== 'production' && accessibility === 'lan' && detectedLanIp && parsed.hostname !== detectedLanIp) {
          outdatedConfiguredUrl = parsed.origin
          continue
        }
        if (process.env.NODE_ENV !== 'production' && accessibility === 'local' && lanBaseUrl) {
          continue
        }
        return {
          baseUrl: parsed.origin,
          localBaseUrl,
          lanBaseUrl,
          detectedLanIp,
          outdatedConfiguredUrl,
          accessibility,
          isPubliclyAccessible: false,
        }
      }
    } catch {
      // Ignore malformed configured URL
    }
  }
  if (process.env.NODE_ENV !== 'production' && lanBaseUrl) {
    return {
      baseUrl: lanBaseUrl,
      localBaseUrl,
      lanBaseUrl,
      detectedLanIp,
      outdatedConfiguredUrl,
      accessibility: 'lan',
      isPubliclyAccessible: false,
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    const rawHost = String(req.get('host') || '').trim()
    const hostMatch = rawHost.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/i)
    if (hostMatch) {
      const hostname = hostMatch[1]
      const accessibility = classifyPortalHost(hostname)
      if (['local', 'lan', 'preview'].includes(accessibility)) {
        const proto = accessibility === 'preview' ? 'https' : req.protocol
        return {
          baseUrl: `${proto}://${rawHost}`,
          localBaseUrl,
          lanBaseUrl,
          detectedLanIp,
          outdatedConfiguredUrl,
          accessibility,
          isPubliclyAccessible: false,
        }
      }
    }
  }
  return {
    baseUrl: localBaseUrl,
    localBaseUrl,
    lanBaseUrl,
    detectedLanIp,
    outdatedConfiguredUrl,
    accessibility: 'local',
    isPubliclyAccessible: false,
  }
}

router.get('/:id/qr', async (req, res, next) => {
  try {
    if (!canAccessHospital(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const hospital = await Hospital.findById(req.params.id)
    if (!hospital || !hospital.isActive) return res.status(404).json({ success: false, message: 'Only active hospitals have a patient portal QR code' })
    if (!hospital.publicSlug) { hospital.publicSlug = require('node:crypto').randomBytes(18).toString('base64url'); await hospital.save() }
    const { baseUrl, localBaseUrl, lanBaseUrl, detectedLanIp, outdatedConfiguredUrl, accessibility, isPubliclyAccessible } = resolvePortalBaseUrl(req)
    const slug = encodeURIComponent(hospital.publicSlug)
    const branding = hospital.settings?.branding || {}
    return res.json({
      success: true,
      data: {
        url: `${baseUrl}/portal/${slug}`,
        localUrl: `${localBaseUrl}/portal/${slug}`,
        lanUrl: lanBaseUrl ? `${lanBaseUrl}/portal/${slug}` : '',
        detectedLanIp: detectedLanIp || '',
        outdatedConfiguredUrl: outdatedConfiguredUrl ? `${outdatedConfiguredUrl}/portal/${slug}` : '',
        slug: hospital.publicSlug,
        accessibility,
        isPubliclyAccessible,
        hospitalName: branding.displayName || hospital.name,
        logoUrl: branding.logoFile ? `/api/v1/public/hospitals/${slug}/branding/logo` : '',
      },
    })
  } catch (error) { return next(error) }
})

router.put('/:id', requireRoles('super_admin', 'hospital_admin'), [body('name').optional().trim().isLength({ min: 2, max: 120 }), body('logoUrl').optional({ values: 'falsy' }).isURL({ require_protocol: true, protocols: ['http','https'] }), body('email').optional({ nullable: true }).isEmail(), body('settings.revisitFreeDays').optional().isInt({ min: 0, max: 365 }), body('settings.appointmentCancellationCutoffHours').optional().isInt({ min: 0, max: 168 }), body('settings.timezone').optional().isString().isLength({ min: 3, max: 80 }), body('settings.admissionRequiresDoctorApproval').optional().isBoolean(), body('settings.requireBillingClearance').optional().isBoolean(), body('settings.allowBillingOverride').optional().isBoolean(), body('settings.dischargeMode').optional().isIn(['simple', 'advanced']), body('settings.requireDepartmentClearances').optional().isBoolean(), body('settings.bedReleaseStatus').optional().isIn(['cleaning','available'])], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid hospital fields' })
    if (!['super_admin', 'hospital_admin'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Hospital administration access is required' })
    if (!canAccessHospital(req, req.params.id)) return res.status(404).json({ success: false, message: 'Hospital not found' })
    const allowed = ['name', 'logoUrl', 'email', 'phone', 'address', 'settings']
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)))
    const set = { ...updates }
    if (updates.settings) {
      delete set.settings
      if (updates.settings.timezone) { try { new Intl.DateTimeFormat('en-US', { timeZone: updates.settings.timezone }) } catch { return res.status(400).json({ success: false, message: 'Invalid hospital timezone' }) } }
      for (const [key, value] of Object.entries(updates.settings)) if (['revisitFreeDays','appointmentCancellationCutoffHours','timezone','admissionRequiresDoctorApproval','requireBillingClearance','allowBillingOverride','dischargeMode','requireDepartmentClearances','bedReleaseStatus'].includes(key)) set[`settings.${key}`] = value
      if (updates.settings.dischargeMode === 'simple' && updates.settings.requireDepartmentClearances === undefined) {
        set['settings.requireDepartmentClearances'] = false
      } else if (updates.settings.dischargeMode === 'advanced' && updates.settings.requireDepartmentClearances === undefined) {
        set['settings.requireDepartmentClearances'] = true
      }
    }
    const hospital = await Hospital.findByIdAndUpdate(req.params.id, { $set: set }, { returnDocument: 'after', runValidators: true })
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: 'hospital.update', resource: 'Hospital', resourceId: hospital._id.toString(), ip: req.ip })
    return res.json({ success: true, data: { hospital } })
  } catch (error) { return next(error) }
})

router.patch('/:id/toggle-status', requireRoles('super_admin'), async (req, res, next) => {
  try {
    const hospital = await Hospital.findById(req.params.id)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital not found' })
    hospital.isActive = !hospital.isActive; await hospital.save()
    await AuditLog.create({ actor: req.user._id, hospital: hospital._id, action: hospital.isActive ? 'hospital.activate' : 'hospital.deactivate', resource: 'Hospital', resourceId: hospital._id.toString(), ip: req.ip })
    return res.json({ success: true, data: { hospital } })
  } catch (error) { return next(error) }
})
module.exports = router
