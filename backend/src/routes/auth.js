const { Router } = require('express')
const { body, validationResult } = require('express-validator')
const jwt = require('jsonwebtoken')
const User = require('../models/User')
const AuditLog = require('../models/AuditLog')
const { protect, publicUser } = require('../middleware/auth')
const router = Router()
const cookieName = () => process.env.COOKIE_NAME || 'hms_token'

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
router.put('/change-password', protect, [body('currentPassword').isString().notEmpty(), body('newPassword').isString().isLength({ min: 10, max: 128 })], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'New password must be at least 10 characters' })
    const user = await User.findById(req.user._id).select('+password')
    if (!await user.verifyPassword(req.body.currentPassword)) return res.status(400).json({ success: false, message: 'Current password is incorrect' })
    user.password = await User.hashPassword(req.body.newPassword); user.mustChangePassword = false; user.authVersion = (user.authVersion || 0) + 1; await user.save(); clearCookie(res, req)
    return res.json({ success: true, message: 'Password changed. Please sign in again.' })
  } catch (error) { return next(error) }
})
module.exports = router
