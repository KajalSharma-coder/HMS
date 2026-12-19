const { Router } = require('express')
const crypto = require('node:crypto')
const { rateLimit } = require('express-rate-limit')
const { body, validationResult } = require('express-validator')
const jwt = require('jsonwebtoken')
const User = require('../models/User')
const PasswordResetToken = require('../models/PasswordResetToken')
const AuditLog = require('../models/AuditLog')
const { protect, publicUser } = require('../middleware/auth')
const { sendEmail } = require('../services/notificationProviders')
const router = Router()
const cookieName = () => process.env.COOKIE_NAME || 'hms_token'
const resetLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { success: false, message: 'Too many password reset requests. Try again later.' } })
const hashSecret = (v) => crypto.createHash('sha256').update(String(v || '')).digest('hex')

function isAiStudioPreview(req) {
  const host = String(req?.headers?.host || '')
  const origin = String(req?.headers?.origin || '')
  const referer = String(req?.headers?.referer || '')
  const proto = String(req?.headers?.['x-forwarded-proto'] || (req?.secure ? 'https' : ''))
  const isHttps = proto === 'https' || Boolean(process.env.APP_URL && process.env.APP_URL.startsWith('https://'))
  const aisHostPattern = /^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app/i
  const isPreview = aisHostPattern.test(host) ||
    origin.includes('aistudio.google.com') ||
    referer.includes('aistudio.google.com') ||
    /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app/i.test(origin) ||
    /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app/i.test(referer) ||
    Boolean(process.env.APP_URL && /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app/i.test(process.env.APP_URL)) ||
    Boolean(process.env.K_SERVICE && process.env.K_SERVICE.startsWith('ais-'))
  return Boolean(isHttps && isPreview)
}

function cookieOptions(req) {
  if (isAiStudioPreview(req)) {
    return {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    }
  }
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.COOKIE_SAME_SITE || 'lax',
    path: '/',
    maxAge: 24 * 60 * 60 * 1000,
  }
}

function clearCookie(res, req) {
  const { maxAge, ...options } = cookieOptions(req)
  res.clearCookie(cookieName(), options)
  res.clearCookie(cookieName(), { httpOnly: true, path: '/' })
  if (options.partitioned) {
    const { partitioned, ...unpartitioned } = options
    res.clearCookie(cookieName(), unpartitioned)
  }
}
router.post('/login', [body('email').isEmail().normalizeEmail(), body('password').isString().isLength({ min: 1, max: 200 })], async (req, res, next) => {
  try {
    const errors = validationResult(req)
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Enter a valid email and password' })
    const email = req.body.email.toLowerCase().trim()
    const user = await User.findOne({ email }).select('+password +failedLoginAttempts +lockUntil').populate('hospital', 'name code isActive settings.modules').populate('customRole')
    const now = new Date()
    if (user?.lockUntil && user.lockUntil > now) return res.status(423).json({ success: false, message: 'Too many sign-in attempts. Try again later.' })
    if (!user || !await user.verifyPassword(req.body.password)) {
      if (user) {
        user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1
        if (user.failedLoginAttempts >= 5) { user.lockUntil = new Date(Date.now() + 30 * 60 * 1000); user.failedLoginAttempts = 0 }
        await user.save()
      }
      return res.status(401).json({ success: false, message: 'Email or password is incorrect' })
    }
    if (!user.isActive || (user.hospital && !user.hospital.isActive)) return res.status(403).json({ success: false, message: 'This account is currently inactive' })
    user.failedLoginAttempts = 0; user.lockUntil = null; user.lastLoginAt = now
    await user.save()
    const token = jwt.sign({ sub: user._id.toString(), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '1d', issuer: 'careflow-hms' })
    res.cookie(cookieName(), token, cookieOptions(req))
    await AuditLog.create({ actor: user._id, hospital: user.hospital?._id, action: 'auth.login', ip: req.ip })
    return res.json({ success: true, data: { user: publicUser(user) } })
  } catch (error) { return next(error) }
})
router.post('/logout', protect, async (req, res, next) => {
  try {
    const { revokeAllSubscriptionsForSubject } = require('../services/webPush')
    await revokeAllSubscriptionsForSubject({ subjectType: 'staff', staffUserId: req.user._id, reason: 'logout' }).catch(() => {})
    await AuditLog.create({ actor: req.user._id, hospital: req.user.hospital?._id, action: 'auth.logout', ip: req.ip })
    clearCookie(res, req)
    return res.json({ success: true, message: 'Signed out' })
  } catch (error) { return next(error) }
})
router.get('/me', protect, (req, res) => res.json({ success: true, data: { user: publicUser(req.user) } }))

async function handleChangePassword(req, res, next) {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'New password must be at least 10 characters' })
    const user = await User.findById(req.user._id).select('+password')
    if (user.role === 'hospital_admin' && !user.mustChangePassword) {
      return res.status(403).json({ success: false, message: 'Hospital administrators must contact a Super Admin to reset their password.' })
    }
    if (!await user.verifyPassword(req.body.currentPassword)) return res.status(400).json({ success: false, message: 'Current password is incorrect' })
    user.password = await User.hashPassword(req.body.newPassword); user.mustChangePassword = false; user.authVersion = (user.authVersion || 0) + 1; await user.save(); clearCookie(res, req)
    await AuditLog.create({ actor: user._id, hospital: user.hospital?._id || user.hospital || null, action: 'auth.password_change', ip: req.ip })
    return res.json({ success: true, message: 'Password changed. Please sign in again.' })
  } catch (error) { return next(error) }
}
router.put('/change-password', protect, [body('currentPassword').isString().notEmpty(), body('newPassword').isString().isLength({ min: 10, max: 128 })], handleChangePassword)
router.post('/change-password', protect, [body('currentPassword').isString().notEmpty(), body('newPassword').isString().isLength({ min: 10, max: 128 })], handleChangePassword)

router.post('/forgot-password', resetLimiter, [body('email').isEmail().normalizeEmail()], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter a valid email address' })
    const email = req.body.email.toLowerCase().trim()
    const user = await User.findOne({ email, isActive: true }).populate('hospital', 'name isActive')
    if (user && (!user.hospital || user.hospital.isActive)) {
      const rawToken = crypto.randomBytes(24).toString('base64url')
      const code = String(crypto.randomInt(100000, 1000000))
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000)
      await PasswordResetToken.updateMany({ userType: 'staff', userId: user._id, usedAt: null }, { $set: { usedAt: new Date() } })
      await PasswordResetToken.create({
        userType: 'staff',
        userId: user._id,
        hospital: user.hospital?._id || null,
        emailHash: hashSecret(email),
        tokenHash: hashSecret(rawToken),
        codeHash: hashSecret(code),
        expiresAt,
        requestedIp: req.ip || '',
      })
      const origin = process.env.HMS_PUBLIC_ORIGIN || process.env.FRONTEND_URL || ''
      const resetLink = origin ? `${origin.replace(/\/$/, '')}/login?resetToken=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(email)}` : ''
      const hospitalLabel = user.hospital?.name || 'Careflow HMS'
      const text = `Hello ${user.name},\n\nYour ${hospitalLabel} password reset code is: ${code}\nIt expires in 15 minutes.${resetLink ? `\n\nOr open: ${resetLink}` : ''}\n\nIf you did not request this, ignore this email.`
      await sendEmail({
        to: email,
        subject: `${hospitalLabel} — Password Reset Code`,
        text,
        hospitalName: hospitalLabel,
        priority: 'critical',
        idempotencyKey: `staff-reset:${user._id}:${rawToken}`,
      }).catch(() => {})
      await AuditLog.create({ actor: user._id, hospital: user.hospital?._id || null, action: 'auth.password_reset_requested', ip: req.ip })
    }
    return res.json({ success: true, message: 'If an active account exists for this email, a password reset code has been sent.' })
  } catch (error) { return next(error) }
})

router.post('/reset-password', resetLimiter, [
  body('email').isEmail().normalizeEmail(),
  body('code').optional({ values: 'falsy' }).trim().matches(/^\d{6}$/),
  body('token').optional({ values: 'falsy' }).trim().isLength({ min: 16, max: 128 }),
  body('newPassword').isString().isLength({ min: 10, max: 128 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty() || (!req.body.code && !req.body.token)) {
      return res.status(400).json({ success: false, message: 'Provide a valid email, reset code/token, and a new password (min 10 characters).' })
    }
    const email = req.body.email.toLowerCase().trim()
    const record = await PasswordResetToken.findOne({
      userType: 'staff',
      emailHash: hashSecret(email),
      usedAt: null,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 })
    if (!record || record.attempts >= 5) {
      return res.status(400).json({ success: false, message: 'Invalid or expired reset code. Request a new one.' })
    }
    const matches = (req.body.code && hashSecret(req.body.code) === record.codeHash) ||
      (req.body.token && hashSecret(req.body.token) === record.tokenHash)
    if (!matches) {
      record.attempts += 1
      await record.save()
      return res.status(400).json({ success: false, message: 'Invalid or expired reset code.' })
    }
    const user = await User.findOne({ _id: record.userId, email, isActive: true }).select('+password')
    if (!user) return res.status(400).json({ success: false, message: 'Invalid or expired reset code.' })
    user.password = await User.hashPassword(req.body.newPassword)
    user.mustChangePassword = false
    user.failedLoginAttempts = 0
    user.lockUntil = null
    user.authVersion = (user.authVersion || 0) + 1
    await user.save()
    record.usedAt = new Date()
    await record.save()
    clearCookie(res, req)
    await AuditLog.create({ actor: user._id, hospital: user.hospital || null, action: 'auth.password_reset_completed', ip: req.ip })
    return res.json({ success: true, message: 'Password has been reset. You can now sign in with your new password.' })
  } catch (error) { return next(error) }
})

module.exports = router
