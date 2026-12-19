const crypto = require('node:crypto')
const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const Patient = require('../models/Patient')
const NotificationOtp = require('../models/NotificationOtp')
const NotificationOtpRateLimit = require('../models/NotificationOtpRateLimit')
const { sendEmailOtp, sendMetaWhatsAppTemplate, mockSendResult, isEmailProviderConfigured } = require('./notificationProviders')

function isLiveOtpEnabled() {
  if (process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT)) return false
  return process.env.PATIENT_OTP_DELIVERY_MODE === 'live' || process.env.NOTIFICATION_DELIVERY_MODE === 'live'
}

function isMockOtpAllowed() {
  return !isLiveOtpEnabled() && (
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.env.HMS_DEMO_MODE === 'true'
  )
}

function secret() {
  return process.env.OTP_HASH_SECRET || process.env.JWT_SECRET || 'local-otp-secret-must-be-configured'
}

function hmac(value) {
  return crypto.createHmac('sha256', secret()).update(String(value)).digest('hex')
}

function generateCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0')
}

function safeEqual(a, b) {
  const x = Buffer.from(a || '', 'hex')
  const y = Buffer.from(b || '', 'hex')
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

function otpTtlMinutes() {
  return Math.min(10, Math.max(2, Number(process.env.PATIENT_OTP_TTL_MINUTES) || 5))
}

function resendCooldownMs() {
  const secs = Math.min(300, Math.max(30, Number(process.env.PATIENT_OTP_RESEND_COOLDOWN_SECONDS) || 60))
  return secs * 1000
}

function resolveOtpChannel(requested, recipient = {}) {
  if (requested === 'whatsapp' || requested === 'email') return requested
  if (requested === 'sms') return 'sms'
  if (recipient?.email && (isEmailProviderConfigured() || isMockOtpAllowed())) return 'email'
  const whatsappConfigured = Boolean(process.env.META_WHATSAPP_TOKEN && process.env.META_WHATSAPP_PHONE_NUMBER_ID && process.env.META_WHATSAPP_AUTH_TEMPLATE_NAME)
  if (recipient?.mobile && (whatsappConfigured || isMockOtpAllowed())) return 'whatsapp'
  if (isEmailProviderConfigured()) return 'email'
  return 'email'
}

function mobileCandidates(rawMobile) {
  const trimmed = String(rawMobile || '').trim()
  if (!trimmed) return []
  const digits = trimmed.replace(/\D/g, '')
  const candidates = new Set([trimmed])
  if (digits) {
    candidates.add(digits)
    if (digits.length === 10) {
      candidates.add(`91${digits}`)
      candidates.add(`+91${digits}`)
      candidates.add(`0${digits}`)
    } else if (digits.length === 12 && digits.startsWith('91')) {
      const last10 = digits.slice(2)
      candidates.add(last10)
      candidates.add(`+${digits}`)
      candidates.add(`0${last10}`)
    } else if (digits.length === 11 && digits.startsWith('0')) {
      const last10 = digits.slice(1)
      candidates.add(last10)
      candidates.add(`91${last10}`)
      candidates.add(`+91${last10}`)
    }
  }
  return [...candidates]
}

async function consumeRate(hospitalId, identity, windowMs, limit, now) {
  const bucket = Math.floor(now.getTime() / windowMs)
  const key = hmac(`${hospitalId}:${identity}:${windowMs}:${bucket}`)
  try {
    await NotificationOtpRateLimit.findOneAndUpdate(
      { key, count: { $lt: limit } },
      { $inc: { count: 1 }, $setOnInsert: { hospital: hospitalId, expiresAt: new Date((bucket + 2) * windowMs) } },
      { upsert: true, returnDocument: 'after' },
    )
    return true
  } catch (error) {
    if (error.code === 11000) return false
    throw error
  }
}

async function releaseRate(hospitalId, identity, windowMs, now) {
  const bucket = Math.floor(now.getTime() / windowMs)
  const key = hmac(`${hospitalId}:${identity}:${windowMs}:${bucket}`)
  await NotificationOtpRateLimit.deleteOne({ key }).catch(() => {})
}

function remainingBucketSeconds(windowMs, now) {
  const bucket = Math.floor(now.getTime() / windowMs)
  const bucketEndMs = (bucket + 1) * windowMs
  return Math.max(1, Math.ceil((bucketEndMs - now.getTime()) / 1000))
}

async function sendCode(recipient, code, options = {}) {
  const channel = resolveOtpChannel(options.channel, recipient)
  if (process.env.NODE_ENV === 'production' && !isLiveOtpEnabled()) {
    throw new Error('OTP provider is not configured for production')
  }
  if (!isLiveOtpEnabled()) {
    return mockSendResult('mock')
  }
  if (channel === 'email') {
    if (!recipient?.email) throw new Error('Verified email address is required for Email OTP')
    const result = await sendEmailOtp({
      to: recipient.email,
      otp: code,
      hospitalName: options.hospitalName || 'Careflow HMS',
      language: options.language === 'hi' ? 'hi' : 'en',
      expiryMinutes: otpTtlMinutes(),
      idempotencyKey: options.challengeId ? `otp:${options.challengeId}` : '',
    })
    if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT) {
      console.info('[patientOtp] Live OTP dispatched', {
        otpDeliveryMode: isLiveOtpEnabled() ? 'live' : 'mock',
        provider: result?.provider || 'smtp',
        channel,
        purpose: options.purpose || 'unknown',
        messageId: result?.id || '',
      })
    }
    return result
  }
  if (channel === 'whatsapp') {
    const templateName = process.env.META_WHATSAPP_AUTH_TEMPLATE_NAME
    if (!process.env.META_WHATSAPP_TOKEN || !process.env.META_WHATSAPP_PHONE_NUMBER_ID || !templateName) {
      throw new Error('WhatsApp OTP provider is not configured')
    }
    if (!recipient?.mobile) throw new Error('Verified mobile number is required for WhatsApp OTP')
    return sendMetaWhatsAppTemplate({
      mobile: recipient.mobile,
      templateName,
      language: options.language === 'hi' ? 'hi' : 'en',
      isAuthOtp: true,
      otpCode: code,
    })
  }
  throw new Error('SMS OTP delivery is disabled; choose Email or WhatsApp')
}

async function requestOtp({ hospitalId, patientId, mobile, email, dateOfBirth, age, channel, purpose = 'login', ip, deliver = sendCode }) {
  const hospital = await Hospital.findOne({ _id: hospitalId, isActive: true }).select('_id name settings.notifications').lean()
  const query = {
    hospital: hospitalId,
    patientId: String(patientId || '').trim().toUpperCase(),
    isActive: true,
  }
  if (mobile) {
    const mobiles = mobileCandidates(mobile)
    query.mobile = mobiles.length > 1 ? { $in: mobiles } : mobiles[0]
  }
  if (email && !mobile) query.email = String(email).trim().toLowerCase()
  const patient = hospital && await Patient.findOne(query).select('_id patientId mobile email dateOfBirth age').lean()

  const dobOk = !dateOfBirth || (patient?.dateOfBirth && new Date(patient.dateOfBirth).toISOString().slice(0, 10) === new Date(dateOfBirth).toISOString().slice(0, 10))
  const ageOk = (age === undefined || age === null || age === '') || (patient?.age === Number(age))
  const matches = Boolean(patient && dobOk && ageOk)
  const challengeId = crypto.randomUUID()
  if (!matches) return { challengeId, issued: false }

  const targetEmail = String(patient.email || '').trim().toLowerCase()
  const effectivePurpose = purpose
  const selectedChannel = resolveOtpChannel(channel, { mobile: patient.mobile, email: targetEmail })
  if (selectedChannel === 'email' && !targetEmail) {
    return { challengeId, issued: false, channelUnavailable: true, emailEnrollmentRequired: true, channel: selectedChannel }
  }
  if (selectedChannel === 'whatsapp' && !patient.mobile) {
    return { challengeId, issued: false, channelUnavailable: true, channel: selectedChannel }
  }

  const now = new Date()
  const phoneHash = patient.mobile ? hmac(`${hospitalId}:${patient.mobile}`) : ''
  const emailHash = targetEmail ? hmac(`${hospitalId}:${targetEmail}`) : ''
  const contactIdentity = selectedChannel === 'email' ? `email:${emailHash}` : `phone:${phoneHash}`
  const ipHash = hmac(ip || 'unknown')
  const cooldownMs = resendCooldownMs()
  const ipAllowed = await consumeRate(hospitalId, `ip:${ipHash}`, 60 * 60_000, 8, now)
  const contactAllowed = ipAllowed && await consumeRate(hospitalId, contactIdentity, 60 * 60_000, 3, now)
  const cooldownAllowed = contactAllowed && await consumeRate(hospitalId, `patient:${patient._id}`, cooldownMs, 1, now)

  if (!cooldownAllowed) {
    const current = await NotificationOtp.findOne({ hospital: hospitalId, patient: patient._id, status: 'pending', expiresAt: { $gt: now } }).select('_id')
    const retryAfterSeconds = !ipAllowed || !contactAllowed
      ? remainingBucketSeconds(60 * 60_000, now)
      : remainingBucketSeconds(cooldownMs, now)
    return { challengeId: current?._id || challengeId, issued: false, limited: true, retryAfterSeconds }
  }

  await NotificationOtp.updateMany({ hospital: hospitalId, patient: patient._id, status: 'pending' }, { $set: { status: 'expired' } })
  const code = generateCode()
  const ttl = otpTtlMinutes()
  let record
  try {
    record = await NotificationOtp.create({
      _id: challengeId,
      hospital: hospitalId,
      patient: patient._id,
      purpose: effectivePurpose,
      channel: selectedChannel,
      phoneHash,
      emailHash,
      ipHash,
      codeHash: hmac(`${challengeId}:${code}`),
      expiresAt: new Date(now.getTime() + ttl * 60_000),
    })
  } catch (error) {
    if (error.code === 11000) return { challengeId, issued: false, limited: true }
    throw error
  }

  try {
    await deliver({ mobile: patient.mobile, email: targetEmail }, code, {
      channel: selectedChannel,
      purpose: effectivePurpose,
      hospitalName: hospital?.name || 'Careflow HMS',
      language: hospital?.settings?.notifications?.defaultLanguage || 'en',
    })
    return {
      challengeId,
      issued: true,
      channel: selectedChannel,
      purpose: effectivePurpose,
      expiresInSeconds: ttl * 60,
      mockCode: isMockOtpAllowed() ? code : undefined,
    }
  } catch (err) {
    await NotificationOtp.updateOne({ _id: record._id, status: 'pending' }, { $set: { status: 'expired' } })
    await releaseRate(hospitalId, `patient:${patient._id}`, cooldownMs, now)
    console.error('[patientOtp] Login OTP delivery failed:', err?.message || 'unknown error')
    return { challengeId, issued: false, deliveryFailed: true, channel: selectedChannel }
  }
}

async function verifyOtp({ challengeId, code, hospitalId, purpose }) {
  for (let retry = 0; retry < 6; retry++) {
    const filter = {
      _id: challengeId,
      status: 'pending',
      expiresAt: { $gt: new Date() },
      attempts: { $lt: 5 },
      ...(hospitalId ? { hospital: hospitalId } : {}),
      ...(purpose ? { purpose } : {}),
    }
    const record = await NotificationOtp.findOne(filter).select('+codeHash')
    if (!record) return null
    const candidate = hmac(`${challengeId}:${String(code || '')}`)
    if (!safeEqual(record.codeHash, candidate)) {
      const nextAttempts = record.attempts + 1
      const updated = await NotificationOtp.findOneAndUpdate(
        { ...filter, attempts: record.attempts, codeHash: record.codeHash },
        { $inc: { attempts: 1 }, ...(nextAttempts >= 5 ? { $set: { status: 'locked' } } : {}) },
        { returnDocument: 'after' },
      ).select('attempts')
      if (updated) return null
      continue
    }
    return NotificationOtp.findOneAndUpdate(
      { ...filter, attempts: record.attempts, codeHash: record.codeHash },
      { $set: { status: 'verified', consumedAt: new Date() }, $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    ).select('patient hospital purpose channel phoneHash emailHash')
  }
  return null
}

async function requestRegistrationOtp({ hospitalId, mobile = '', email = '', channel, purpose = 'registration', patientId = null, ip, deliver = sendCode }) {
  const hospital = await Hospital.findOne({ _id: hospitalId, isActive: true }).select('_id name settings.notifications').lean()
  if (!hospital) return { challengeId: crypto.randomUUID(), issued: false }
  const selectedChannel = resolveOtpChannel(channel, { mobile, email })
  const cleanEmail = String(email || '').trim().toLowerCase()
  const cleanMobile = String(mobile || '').trim()
  if (selectedChannel === 'email' && !cleanEmail) {
    return { challengeId: crypto.randomUUID(), issued: false, channelUnavailable: true, channel: selectedChannel }
  }
  if (selectedChannel === 'whatsapp' && !cleanMobile) {
    return { challengeId: crypto.randomUUID(), issued: false, channelUnavailable: true, channel: selectedChannel }
  }

  const now = new Date()
  const phoneHash = cleanMobile ? hmac(`${hospitalId}:${cleanMobile}`) : ''
  const emailHash = cleanEmail ? hmac(`${hospitalId}:${cleanEmail}`) : ''
  const primaryHash = selectedChannel === 'email' ? emailHash : phoneHash
  const ipHash = hmac(ip || 'unknown')
  const cooldownMs = resendCooldownMs()
  const ipAllowed = await consumeRate(hospitalId, `ip:${ipHash}`, 60 * 60_000, 8, now)
  const contactAllowed = ipAllowed && await consumeRate(hospitalId, `reg:${primaryHash}`, 60 * 60_000, 5, now)
  const cooldownAllowed = contactAllowed && await consumeRate(hospitalId, `reg-cool:${primaryHash}`, cooldownMs, 1, now)
  if (!cooldownAllowed) {
    const current = await NotificationOtp.findOne({ hospital: hospitalId, ...(selectedChannel === 'email' ? { emailHash } : { phoneHash }), status: 'pending', expiresAt: { $gt: now } }).select('_id')
    const retryAfterSeconds = !ipAllowed || !contactAllowed
      ? remainingBucketSeconds(60 * 60_000, now)
      : remainingBucketSeconds(cooldownMs, now)
    return { challengeId: current?._id || crypto.randomUUID(), issued: false, limited: true, retryAfterSeconds }
  }

  const pendingMatch = selectedChannel === 'email' ? { hospital: hospitalId, emailHash, status: 'pending' } : { hospital: hospitalId, phoneHash, status: 'pending' }
  await NotificationOtp.updateMany(pendingMatch, { $set: { status: 'expired' } })
  const challengeId = crypto.randomUUID()
  const code = generateCode()
  const ttl = otpTtlMinutes()
  let record
  try {
    record = await NotificationOtp.create({
      _id: challengeId,
      hospital: hospitalId,
      patient: patientId || new mongoose.Types.ObjectId(),
      purpose,
      channel: selectedChannel,
      phoneHash,
      emailHash,
      ipHash,
      codeHash: hmac(`${challengeId}:${code}`),
      expiresAt: new Date(now.getTime() + ttl * 60_000),
    })
  } catch (error) {
    if (error.code === 11000) return { challengeId, issued: false, limited: true }
    throw error
  }
  try {
    await deliver({ mobile: cleanMobile, email: cleanEmail }, code, {
      channel: selectedChannel,
      purpose,
      hospitalName: hospital.name || 'Careflow HMS',
      language: hospital?.settings?.notifications?.defaultLanguage || 'en',
    })
    return {
      challengeId,
      issued: true,
      channel: selectedChannel,
      expiresInSeconds: ttl * 60,
      mockCode: isMockOtpAllowed() ? code : undefined,
    }
  } catch (err) {
    await NotificationOtp.updateOne({ _id: record._id, status: 'pending' }, { $set: { status: 'expired' } })
    await releaseRate(hospitalId, `reg-cool:${primaryHash}`, cooldownMs, now)
    console.error('[patientOtp] Registration OTP delivery failed:', err?.message || 'unknown error')
    return { challengeId, issued: false, deliveryFailed: true, channel: selectedChannel }
  }
}

async function requestPatientIdRecoveryOtp({ hospitalId, mobile, email, ip, deliver = sendCode }) {
  const hospital = await Hospital.findOne({ _id: hospitalId, isActive: true }).select('_id name settings.notifications').lean()
  const cleanEmail = String(email || '').trim().toLowerCase()
  const mobiles = mobileCandidates(mobile)
  const challengeId = crypto.randomUUID()
  if (!hospital || !cleanEmail || !mobiles.length) return { challengeId, issued: false }

  const patient = await Patient.findOne({
    hospital: hospitalId,
    mobile: mobiles.length > 1 ? { $in: mobiles } : mobiles[0],
    email: cleanEmail,
    isActive: true,
  }).select('_id mobile email').lean()
  if (!patient) return { challengeId, issued: false }

  const now = new Date()
  const phoneHash = patient.mobile ? hmac(`${hospitalId}:${patient.mobile}`) : ''
  const emailHash = hmac(`${hospitalId}:${cleanEmail}`)
  const ipHash = hmac(ip || 'unknown')
  const cooldownMs = resendCooldownMs()
  const ipAllowed = await consumeRate(hospitalId, `ip:${ipHash}`, 60 * 60_000, 8, now)
  const contactAllowed = ipAllowed && await consumeRate(hospitalId, `recover:${emailHash}`, 60 * 60_000, 5, now)
  const cooldownAllowed = contactAllowed && await consumeRate(hospitalId, `patient:${patient._id}`, cooldownMs, 1, now)
  if (!cooldownAllowed) {
    const current = await NotificationOtp.findOne({ hospital: hospitalId, patient: patient._id, status: 'pending', expiresAt: { $gt: now } }).select('_id')
    const retryAfterSeconds = !ipAllowed || !contactAllowed
      ? remainingBucketSeconds(60 * 60_000, now)
      : remainingBucketSeconds(cooldownMs, now)
    return { challengeId: current?._id || challengeId, issued: false, limited: true, retryAfterSeconds }
  }

  await NotificationOtp.updateMany({ hospital: hospitalId, patient: patient._id, status: 'pending' }, { $set: { status: 'expired' } })
  const code = generateCode()
  const ttl = otpTtlMinutes()
  let record
  try {
    record = await NotificationOtp.create({
      _id: challengeId,
      hospital: hospitalId,
      patient: patient._id,
      purpose: 'patient_id_recovery',
      channel: 'email',
      phoneHash,
      emailHash,
      ipHash,
      codeHash: hmac(`${challengeId}:${code}`),
      expiresAt: new Date(now.getTime() + ttl * 60_000),
    })
  } catch (error) {
    if (error.code === 11000) return { challengeId, issued: false, limited: true, retryAfterSeconds: remainingBucketSeconds(cooldownMs, now) }
    throw error
  }

  try {
    await deliver({ mobile: patient.mobile, email: cleanEmail }, code, {
      channel: 'email',
      purpose: 'patient_id_recovery',
      hospitalName: hospital?.name || 'Careflow HMS',
      language: hospital?.settings?.notifications?.defaultLanguage || 'en',
    })
    return {
      challengeId,
      issued: true,
      channel: 'email',
      expiresInSeconds: ttl * 60,
      mockCode: isMockOtpAllowed() ? code : undefined,
    }
  } catch (err) {
    await NotificationOtp.updateOne({ _id: record._id, status: 'pending' }, { $set: { status: 'expired' } })
    await releaseRate(hospitalId, `patient:${patient._id}`, cooldownMs, now)
    console.error('[patientOtp] Patient ID recovery OTP delivery failed:', err?.message || 'unknown error')
    return { challengeId, issued: false, deliveryFailed: true, channel: 'email' }
  }
}

module.exports = {
  requestOtp,
  requestRegistrationOtp,
  requestPatientIdRecoveryOtp,
  verifyOtp,
  generateCode,
  hmac,
  sendCode,
  mobileCandidates,
}
