const { Router } = require('express')
const { rateLimit } = require('express-rate-limit')
const { body, validationResult } = require('express-validator')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')
const crypto = require('node:crypto')
const Hospital = require('../models/Hospital')
const PlatformSettings = require('../models/PlatformSettings')
const PasswordResetToken = require('../models/PasswordResetToken')
const { presets, resolveAppearance } = require('../config/appearance')
const Department = require('../models/Department')
const Doctor = require('../models/Doctor')
const Patient = require('../models/Patient')
const NotificationPreference = require('../models/NotificationPreference')
const Appointment = require('../models/Appointment')
const AuditLog = require('../models/AuditLog')
const { nextIdentifier, nextCounter } = require('../services/sequence')
const { requirePatientPortal } = require('../middleware/patientPortal')
const { requestOtp, requestRegistrationOtp, requestPatientIdRecoveryOtp, verifyOtp, hmac, mobileCandidates } = require('../services/patientOtp')
const { notifyEvent, cancelPendingReminders } = require('../services/notifications')
const { getProviderCapabilities, sendEmail } = require('../services/notificationProviders')
const { notifyStaff } = require('../services/staffNotifications')
const { readHospitalImage } = require('../utils/hospitalBrandingFiles')
const router = Router()
const publicLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false })
const verifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false, message: { success: false, message: 'Too many verification attempts. Try again later.' } })
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  skipFailedRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => {
    const resetTime = req.rateLimit?.resetTime ? new Date(req.rateLimit.resetTime).getTime() : Date.now() + 60_000
    const retryAfterSeconds = Math.max(1, Math.ceil((resetTime - Date.now()) / 1000))
    res.set('Retry-After', String(retryAfterSeconds))
    return res.status(429).json({
      success: false,
      code: 'RATE_LIMITED',
      retryAfterSeconds,
      message: `Too many verification requests. Please wait ${retryAfterSeconds} seconds before trying again.`,
    })
  },
})
router.use(publicLimiter)
const phoneRule = /^[+\d][\d\s().-]{6,22}$/
const safeSlug = /^[A-Za-z0-9_-]{16,80}$/
async function activeHospital(slug) {
  if (!safeSlug.test(String(slug || ''))) return null
  return Hospital.findOne({ publicSlug: slug, isActive: true })
}
function safeHospital(h, platform = {}) { const timezone=h.settings?.timezone||'Asia/Kolkata';const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const last=new Date(`${today}T00:00:00Z`);last.setUTCDate(last.getUTCDate()+90);const branding=h.settings?.branding||{};const saved=h.settings?.appearance||{};const patientAppearance=saved.patientPortal?.published||saved;const appearance=resolveAppearance(patientAppearance, {defaultTheme:platform.defaultTheme||presets.defaultTheme,defaultLayout:platform.defaultLayout||presets.layouts.map((item)=>item.id),defaultLanguage:platform.defaultLanguage||'en',availableThemes:platform.availableThemes?.length?platform.availableThemes:presets.themes.map((item)=>item.id),availableLayouts:platform.availableLayouts?.length?platform.availableLayouts:presets.layouts.map((item)=>item.id)});return { name: branding.displayName||h.name, logoUrl: branding.logoFile?`/api/v1/public/hospitals/${h.publicSlug}/branding/logo`:(h.logoUrl||''), bannerUrl: branding.bannerFile?`/api/v1/public/hospitals/${h.publicSlug}/branding/banner`:'', welcomeMessage:branding.welcomeMessage||'', primaryColor:branding.primaryColor||'#176c75',secondaryColor:branding.secondaryColor||'#56b6a5',theme:appearance.theme,layout:appearance.layout,defaultLanguage:appearance.language,modules:h.settings?.modules||{},paymentEnabled:Boolean(h.settings?.payment?.enabled),email: h.email || '', phone: h.phone || '', address: h.address || '', timezone, today, lastBookingDate:last.toISOString().slice(0,10) } }
function tokenFor(patient, hospital) {
  return jwt.sign({ sub: String(patient._id), hospital: String(hospital._id) }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })
}
function dayName(date) { return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(date) }
function localDateAt(date, time = '00:00') {
  const [year, month, day] = date.split('-').map(Number); const [hour, minute] = time.split(':').map(Number)
  return new Date(Date.UTC(year, month - 1, day, hour - 5, minute - 30))
}
function validDateString(value) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false; const [year,month,day]=value.split('-').map(Number); const parsed=new Date(Date.UTC(year,month-1,day)); return parsed.getUTCFullYear()===year&&parsed.getUTCMonth()===month-1&&parsed.getUTCDate()===day }
function calculateAgeFromDob(dobString, referenceDate = new Date()) {
  if (!dobString) return null
  const match = String(dobString).trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  const birthYear = Number(match[1])
  const birthMonth = Number(match[2])
  const birthDay = Number(match[3])
  const todayYear = referenceDate.getFullYear()
  const todayMonth = referenceDate.getMonth() + 1
  const todayDay = referenceDate.getDate()
  let age = todayYear - birthYear
  if (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay)) age -= 1
  return age >= 0 && age <= 125 ? age : null
}

router.get('/hospitals/:slug', async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    const platform = await PlatformSettings.findOne({ key: 'appearance' }).lean()
    const caps = getProviderCapabilities()
    const allowMockOtp = caps.otpMode === 'mock' && process.env.HMS_DEMO_MODE === 'true'
    const otpChannels = {
      email: allowMockOtp || caps.email.otpConfigured,
      whatsapp: allowMockOtp || caps.meta.otpConfigured,
    }
    return res.json({ success: true, data: { hospital: { ...safeHospital(hospital, platform || {}), otpChannels } } })
  } catch (error) { return next(error) }
})
router.get('/hospitals/:slug/branding/:asset', async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital || !['logo','banner'].includes(req.params.asset)) return res.status(404).json({ success: false, message: 'Branding image not found' })
    const filename = hospital.settings?.branding?.[`${req.params.asset}File`]
    const file = filename && await readHospitalImage(filename)
    if (!file) return res.status(404).json({ success: false, message: 'Branding image not found' })
    res.set({ 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=300' })
    return res.send(file.data)
  } catch (error) { return next(error) }
})
router.get('/hospitals/:slug/doctors/:doctorId/photo/:filename', async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Doctor photo not found' })
    const doctor = await Doctor.findOne({ hospital: hospital._id, doctorId: String(req.params.doctorId).toUpperCase(), isActive: true }).select('profilePhoto').lean()
    if (!doctor || !String(doctor.profilePhoto || '').endsWith(`/${req.params.filename}`)) {
      return res.status(404).json({ success: false, message: 'Doctor photo not found' })
    }
    const file = await readHospitalImage(req.params.filename)
    if (!file) return res.status(404).json({ success: false, message: 'Doctor photo not found' })
    res.set({ 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=300' })
    return res.send(file.data)
  } catch (error) { return next(error) }
})
router.get('/hospitals/:slug/departments', async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    const departments = await Department.find({ hospital: hospital._id, isActive: true }).select('-_id name slug description').sort({ name: 1 }).lean()
    return res.json({ success: true, data: { departments } })
  } catch (error) { return next(error) }
})
router.get('/hospitals/:slug/doctors', async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    const query = { hospital: hospital._id, isActive: true }
    if (req.query.department) {
      const dept = await Department.findOne({ hospital: hospital._id, slug: String(req.query.department).slice(0, 80), isActive: true }).select('_id')
      if (!dept) return res.json({ success: true, data: { doctors: [] } })
      query.department = dept._id
    }
    const term = String(req.query.search || '').trim().slice(0, 80)
    if (term) { const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); query.$or = [{ fullName: new RegExp(escaped, 'i') }, { specialization: new RegExp(escaped, 'i') }] }
    const doctors = await Doctor.find(query).select('-_id doctorId fullName profilePhoto qualification specialization experience consultationFees mobile email mobilePublicApproved emailPublicApproved appointmentDurationMinutes availableDays availableFrom availableTo leaveDates blockedSlots').populate({ path: 'department', select: '-_id name slug', match: { isActive: true } }).sort({ fullName: 1 }).lean()
    return res.json({ success: true, data: { doctors: doctors.filter((d) => d.department).map(({ mobile, email, mobilePublicApproved, emailPublicApproved, ...doctor }) => ({ ...doctor, publicMobile: mobilePublicApproved ? mobile : '', publicEmail: emailPublicApproved ? email : '' })) } })
  } catch (error) { return next(error) }
})
router.get('/hospitals/:slug/doctors/:doctorId/slots', async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    const date = String(req.query.date || '')
    if (!validDateString(date)) return res.status(400).json({ success: false, message: 'Choose a valid appointment date' })
    const startDate = localDateAt(date)
    const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
    const dayStart = localDateAt(`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`)
    if (startDate < dayStart || startDate > new Date(dayStart.getTime() + 90 * 86400000)) return res.status(400).json({ success: false, message: 'Choose a date within the next 90 days' })
    const doctor = await Doctor.findOne({ hospital: hospital._id, doctorId: String(req.params.doctorId).toUpperCase(), isActive: true }).select('_id availableDays availableFrom availableTo appointmentDurationMinutes leaveDates blockedSlots')
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor is unavailable' })
    if (!doctor.availableDays.includes(dayName(startDate)) || !doctor.availableFrom || !doctor.availableTo || doctor.leaveDates.includes(date)) return res.json({ success: true, data: { slots: [] } })
    const [fromH, fromM] = doctor.availableFrom.split(':').map(Number); const [toH, toM] = doctor.availableTo.split(':').map(Number)
    const duration = doctor.appointmentDurationMinutes || 30
    const reserved = await Appointment.find({ hospital: hospital._id, doctor: doctor._id, appointmentDate: startDate, slotReserved: true }).select('slotStart durationMinutes').lean()
    const occupied = reserved.map((row) => { const [h,m] = row.slotStart.split(':').map(Number); return [h*60+m, h*60+m+(row.durationMinutes||30)] }); const slots = []
    const blocked = new Set((doctor.blockedSlots || []).filter((row) => row.date === date).map((row) => row.slotStart))
    for (let minutes = fromH * 60 + fromM; minutes + duration <= toH * 60 + toM; minutes += duration) {
      const slot = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
      if (!blocked.has(slot) && !occupied.some(([from,to]) => minutes < to && minutes + duration > from) && localDateAt(date, slot) > new Date()) slots.push(slot)
    }
    return res.json({ success: true, data: { slots } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patients/request-otp', otpLimiter, [body('fullName').trim().isLength({ min: 2, max: 120 }), body('dateOfBirth').optional({ values: 'falsy' }).isISO8601(), body('age').optional({ values: 'falsy' }).isInt({ min: 0, max: 125 }).toInt(), body('gender').isIn(['female','male','other','prefer_not_to_say']), body('mobile').trim().matches(phoneRule), body('email').trim().isEmail().normalizeEmail(), body('channel').optional().isIn(['whatsapp', 'email'])], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    if (!validationResult(req).isEmpty() || (!req.body.dateOfBirth && req.body.age === undefined)) return res.status(400).json({ success: false, message: 'Check the required patient information' })
    if (req.body.dateOfBirth && new Date(req.body.dateOfBirth) > new Date()) return res.status(400).json({ success: false, message: 'Date of birth cannot be in the future' })
    const escapedName = req.body.fullName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const duplicate = await Patient.exists({ hospital: hospital._id, mobile: req.body.mobile.trim(), fullName: new RegExp(`^${escapedName}$`, 'i'), isActive: true })
    if (duplicate) return res.status(409).json({ success: false, message: 'A patient with this name and mobile number is already registered. Please sign in as an existing patient.' })
    const challenge = await requestRegistrationOtp({ hospitalId: hospital._id, mobile: req.body.mobile.trim(), email: req.body.email, channel: req.body.channel, ip: req.ip })
    if (challenge.limited) {
      const retryAfterSeconds = challenge.retryAfterSeconds || 60
      res.set('Retry-After', String(retryAfterSeconds))
      return res.status(429).json({ success: false, code: 'RATE_LIMITED', retryAfterSeconds, message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.` })
    }
    if (challenge.deliveryFailed || !challenge.issued) return res.status(503).json({ success: false, message: 'OTP delivery is currently unavailable. Please verify your email and try again.' })
    return res.status(202).json({ success: true, message: 'A one-time verification code has been sent.', data: { challengeId: challenge.challengeId, channel: challenge.channel || 'email', mockCode: challenge.mockCode } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patients/verify-registration', verifyLimiter, [body('challengeId').isUUID(), body('code').matches(/^\d{6}$/), body('fullName').trim().isLength({ min: 2, max: 120 }), body('dateOfBirth').optional({ values: 'falsy' }).isISO8601(), body('age').optional({ values: 'falsy' }).isInt({ min: 0, max: 125 }).toInt(), body('gender').isIn(['female','male','other','prefer_not_to_say']), body('mobile').trim().matches(phoneRule), body('email').optional({ values: 'falsy' }).isEmail().normalizeEmail(), body('password').optional({ values: 'falsy' }).isString().isLength({ min: 8, max: 128 })], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    if (!validationResult(req).isEmpty() || (!req.body.dateOfBirth && req.body.age === undefined)) return res.status(400).json({ success: false, message: 'Check the required patient information' })
    const verified = await verifyOtp({ challengeId: req.body.challengeId, code: req.body.code, hospitalId: hospital._id, purpose: 'registration' })
    if (!verified) return res.status(401).json({ success: false, message: 'Invalid or expired verification code' })
    const escapedName = req.body.fullName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const duplicate = await Patient.exists({ hospital: hospital._id, mobile: req.body.mobile.trim(), fullName: new RegExp(`^${escapedName}$`, 'i'), isActive: true })
    if (duplicate) return res.status(409).json({ success: false, message: 'A patient with this name and mobile number is already registered. Please sign in as an existing patient.' })
    const computedAge = req.body.dateOfBirth ? calculateAgeFromDob(req.body.dateOfBirth) : null
    const passwordHash = req.body.password ? await bcrypt.hash(req.body.password, 12) : ''
    const patient = await Patient.create({
      patientId: await nextIdentifier('HMS'),
      hospital: hospital._id,
      fullName: req.body.fullName,
      dateOfBirth: req.body.dateOfBirth || null,
      age: computedAge ?? req.body.age ?? null,
      gender: req.body.gender,
      mobile: req.body.mobile.trim(),
      email: req.body.email || '',
      emailVerified: verified.channel === 'email' && Boolean(req.body.email),
      passwordHash,
      passwordSetAt: passwordHash ? new Date() : null,
    })
    if (verified.channel === 'email' && req.body.email) {
      await NotificationPreference.findOneAndUpdate(
        { hospital: hospital._id, patient: patient._id },
        {
          $set: {
            email: true,
            consentSource: 'patient_portal',
            consentedAt: new Date(),
            updatedByPatientAt: new Date(),
          },
          $setOnInsert: {
            language: hospital.settings?.appearance?.defaultLanguage || hospital.settings?.notifications?.defaultLanguage || 'en',
            categories: { appointments: true, tests: true, admission: true, discharge: true, payments: true, revisits: true },
          },
        },
        { upsert: true, setDefaultsOnInsert: true },
      )
    }
    await AuditLog.create({ hospital: hospital._id, action: 'portal.patient.register', resource: 'Patient', resourceId: patient._id.toString(), ip: req.ip })
    void notifyEvent({ hospitalId: hospital._id, patientId: patient._id, eventType: 'patient_registered', referenceId: patient.patientId, idempotencyKey: `patient:${patient._id}:registered` })
    return res.status(201).json({ success: true, data: { patientId: patient.patientId, accessToken: tokenFor(patient, hospital) } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patients/login', verifyLimiter, [
  body('identifier').trim().isLength({ min: 3, max: 254 }),
  body('password').isString().isLength({ min: 1, max: 128 }),
], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter your Patient ID or registered email and password' })
    const rawId = req.body.identifier.trim()
    const patient = await Patient.findOne({
      hospital: hospital._id,
      isActive: true,
      $or: [{ patientId: rawId.toUpperCase() }, { email: rawId.toLowerCase() }],
    }).select('+passwordHash +failedPortalLoginAttempts +portalLockUntil patientId email fullName')
    if (!patient) return res.status(401).json({ success: false, message: 'Invalid Patient ID/email or password' })
    if (patient.portalLockUntil && patient.portalLockUntil > new Date()) {
      return res.status(423).json({ success: false, message: 'Too many sign-in attempts. Try again later or reset your password.' })
    }
    if (!patient.passwordHash) {
      return res.status(409).json({
        success: false,
        code: 'PASSWORD_SETUP_REQUIRED',
        message: 'Your account does not have a password set yet. Use Forgot / Set Password to verify your registered email and establish a password.',
      })
    }
    const ok = await bcrypt.compare(req.body.password, patient.passwordHash)
    if (!ok) {
      patient.failedPortalLoginAttempts = (patient.failedPortalLoginAttempts || 0) + 1
      if (patient.failedPortalLoginAttempts >= 5) {
        patient.portalLockUntil = new Date(Date.now() + 30 * 60 * 1000)
        patient.failedPortalLoginAttempts = 0
      }
      await patient.save()
      return res.status(401).json({ success: false, message: 'Invalid Patient ID/email or password' })
    }
    patient.failedPortalLoginAttempts = 0
    patient.portalLockUntil = null
    await patient.save()
    const loginWindow = Math.floor(Date.now() / (15 * 60_000))
    const tz = hospital.settings?.timezone || 'Asia/Kolkata'
    const nowDate = new Date()
    const loginDate = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(nowDate)
    const loginTime = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: true }).format(nowDate)
    void notifyEvent({ hospitalId: hospital._id, patientId: patient._id, eventType: 'patient_login', referenceId: patient.patientId, idempotencyKey: `patient:${patient._id}:login:${loginWindow}`, variables: { date: loginDate, time: loginTime } })
    await AuditLog.create({ hospital: hospital._id, action: 'portal.patient.password_login', resource: 'Patient', resourceId: String(patient._id), ip: req.ip })
    return res.json({ success: true, data: { accessToken: tokenFor(patient, hospital), patientId: patient.patientId } })
  } catch (error) { return next(error) }
})

router.post('/hospitals/:slug/patients/forgot-password', otpLimiter, [body('identifier').trim().isLength({ min: 3, max: 254 })], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter your Patient ID or registered email' })
    const rawId = req.body.identifier.trim()
    const patient = await Patient.findOne({
      hospital: hospital._id,
      isActive: true,
      $or: [{ patientId: rawId.toUpperCase() }, { email: rawId.toLowerCase() }],
    }).select('_id patientId email fullName')
    let mockCode
    if (patient?.email) {
      const code = String(crypto.randomInt(100000, 1000000))
      const rawToken = crypto.randomBytes(24).toString('base64url')
      const hashVal = (v) => crypto.createHash('sha256').update(String(v)).digest('hex')
      await PasswordResetToken.updateMany({ userType: 'patient', patientId: patient._id, usedAt: null }, { $set: { usedAt: new Date() } })
      await PasswordResetToken.create({
        userType: 'patient',
        patientId: patient._id,
        hospital: hospital._id,
        emailHash: hashVal(patient.email.toLowerCase()),
        tokenHash: hashVal(rawToken),
        codeHash: hashVal(code),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        requestedIp: req.ip || '',
      })
      if (process.env.NODE_ENV === 'test' || (process.env.HMS_DEMO_MODE === 'true' && process.env.PATIENT_OTP_DELIVERY_MODE === 'mock')) {
        mockCode = code
      } else {
        await sendEmail({
          to: patient.email,
          subject: `${hospital.name} — Patient Portal Password Reset Code`,
          text: `Hello ${patient.fullName},\n\nYour password setup/reset verification code for ${hospital.name} (${patient.patientId}) is: ${code}\nIt expires in 15 minutes.`,
          hospitalName: hospital.name,
          priority: 'critical',
          idempotencyKey: `patient-reset:${patient._id}:${rawToken}`,
        }).catch(() => {})
      }
      await AuditLog.create({ hospital: hospital._id, action: 'portal.patient.password_reset_requested', resource: 'Patient', resourceId: String(patient._id), ip: req.ip })
    }
    return res.status(202).json({
      success: true,
      message: 'If a matching patient account with a registered email exists, a verification code has been sent.',
      data: mockCode ? { mockCode } : {},
    })
  } catch (error) { return next(error) }
})

router.post('/hospitals/:slug/patients/reset-password', verifyLimiter, [
  body('identifier').trim().isLength({ min: 3, max: 254 }),
  body('code').trim().matches(/^\d{6}$/),
  body('newPassword').isString().isLength({ min: 8, max: 128 }),
], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Provide your Patient ID/email, 6-digit code, and a new password (min 8 characters).' })
    const rawId = req.body.identifier.trim()
    const patient = await Patient.findOne({
      hospital: hospital._id,
      isActive: true,
      $or: [{ patientId: rawId.toUpperCase() }, { email: rawId.toLowerCase() }],
    }).select('+passwordHash patientId email')
    if (!patient || !patient.email) return res.status(400).json({ success: false, message: 'Invalid or expired verification code.' })
    const hashVal = (v) => crypto.createHash('sha256').update(String(v)).digest('hex')
    const record = await PasswordResetToken.findOne({
      userType: 'patient',
      patientId: patient._id,
      hospital: hospital._id,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 })
    if (!record || record.attempts >= 5) return res.status(400).json({ success: false, message: 'Invalid or expired verification code.' })
    if (hashVal(req.body.code) !== record.codeHash) {
      record.attempts += 1
      await record.save()
      return res.status(400).json({ success: false, message: 'Invalid or expired verification code.' })
    }
    patient.passwordHash = await bcrypt.hash(req.body.newPassword, 12)
    patient.passwordSetAt = new Date()
    patient.emailVerified = true
    patient.failedPortalLoginAttempts = 0
    patient.portalLockUntil = null
    await patient.save()
    record.usedAt = new Date()
    await record.save()
    await AuditLog.create({ hospital: hospital._id, action: 'portal.patient.password_reset_completed', resource: 'Patient', resourceId: String(patient._id), ip: req.ip })
    return res.json({ success: true, message: 'Password updated. You can now sign in with your Patient ID or email and password.' })
  } catch (error) { return next(error) }
})

router.post('/hospitals/:slug/patients/change-password', requirePatientPortal, [
  body('currentPassword').isString().notEmpty(),
  body('newPassword').isString().isLength({ min: 8, max: 128 }),
], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'New password must be at least 8 characters' })
    const { hospitalId, patientId } = req.patientPortal
    const patient = await Patient.findOne({ _id: patientId, hospital: hospitalId, isActive: true }).select('+passwordHash')
    if (!patient || !patient.passwordHash || !await bcrypt.compare(req.body.currentPassword, patient.passwordHash)) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect' })
    }
    patient.passwordHash = await bcrypt.hash(req.body.newPassword, 12)
    patient.passwordSetAt = new Date()
    await patient.save()
    await AuditLog.create({ hospital: hospitalId, action: 'portal.patient.password_change', resource: 'Patient', resourceId: String(patient._id), ip: req.ip })
    return res.json({ success: true, message: 'Password changed successfully.' })
  } catch (error) { return next(error) }
})

router.get('/hospitals/:slug/portal-dashboard', requirePatientPortal, async (req, res, next) => {
  try {
    const { hospitalId, patientId } = req.patientPortal
    const Admission = require('../models/Admission')
    const Notification = require('../models/Notification')
    const [patient, upcomingAppointment, activeAdmission, notifications] = await Promise.all([
      Patient.findOne({ _id: patientId, hospital: hospitalId, isActive: true }).select('patientId fullName dateOfBirth age gender mobile email').lean(),
      Appointment.findOne({ hospital: hospitalId, patient: patientId, bookingStatus: { $in: ['pending', 'confirmed'] }, appointmentDate: { $gte: new Date(Date.now() - 86400000) } }).select('appointmentId appointmentDate slotStart tokenNumber bookingStatus paymentStatus').populate('doctor', 'fullName specialization').populate('department', 'name').sort({ appointmentDate: 1, slotStart: 1 }).lean(),
      Admission.findOne({ hospital: hospitalId, patient: patientId, status: { $in: ['requested', 'under_review', 'approved', 'admitted'] } }).select('admissionId status preferredCategory').lean(),
      Notification.find({ hospital: hospitalId, patient: patientId }).select('eventType channel status createdAt').sort({ createdAt: -1 }).limit(5).lean(),
    ])
    return res.json({ success: true, data: { patient, upcomingAppointment, activeAdmission, notifications } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patients', verifyLimiter, [body('fullName').trim().isLength({ min: 2, max: 120 }), body('dateOfBirth').optional({ values: 'falsy' }).isISO8601(), body('age').optional({ values: 'falsy' }).isInt({ min: 0, max: 125 }).toInt(), body('gender').isIn(['female','male','other','prefer_not_to_say']), body('mobile').trim().matches(phoneRule), body('email').optional({ values: 'falsy' }).isEmail().normalizeEmail()], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    if (!validationResult(req).isEmpty() || (!req.body.dateOfBirth && req.body.age === undefined)) return res.status(400).json({ success: false, message: 'Check the required patient information' })
    if (req.body.dateOfBirth && new Date(req.body.dateOfBirth) > new Date()) return res.status(400).json({ success: false, message: 'Date of birth cannot be in the future' })
    const escapedName = req.body.fullName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const duplicate = await Patient.exists({ hospital: hospital._id, mobile: req.body.mobile.trim(), fullName: new RegExp(`^${escapedName}$`, 'i'), isActive: true })
    if (duplicate) return res.status(409).json({ success: false, message: 'A patient with this name and mobile number is already registered. Please sign in as an existing patient.' })
    const patient = await Patient.create({ patientId: await nextIdentifier('HMS'), hospital: hospital._id, fullName: req.body.fullName, dateOfBirth: req.body.dateOfBirth || null, age: req.body.age ?? null, gender: req.body.gender, mobile: req.body.mobile, email: req.body.email || '' })
    await AuditLog.create({ hospital: hospital._id, action: 'portal.patient.register', resource: 'Patient', resourceId: patient._id.toString(), ip: req.ip })
    return res.status(201).json({ success: true, data: { patientId: patient.patientId, accessToken: tokenFor(patient, hospital) } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patient-access', verifyLimiter, [body('patientId').trim().matches(/^HMS-\d{4}-\d{6}$/i), body('mobile').trim().matches(phoneRule), body('dateOfBirth').optional({ values: 'falsy' }).isISO8601(), body('age').optional({ values: 'falsy' }).isInt({ min: 0, max: 125 }), body('channel').optional().isIn(['whatsapp', 'email'])], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter your Patient ID and registered mobile number' })
    const mobiles = mobileCandidates(req.body.mobile)
    const patient = hospital && await Patient.findOne({ hospital: hospital._id, patientId: req.body.patientId.trim().toUpperCase(), mobile: mobiles.length > 1 ? { $in: mobiles } : mobiles[0], isActive: true }).select('_id patientId mobile dateOfBirth age email')
    const dobOk = !req.body.dateOfBirth || (patient?.dateOfBirth && new Date(patient.dateOfBirth).toISOString().slice(0,10) === new Date(req.body.dateOfBirth).toISOString().slice(0,10))
    const ageOk = (req.body.age === undefined || req.body.age === null || req.body.age === '') || (patient?.age === Number(req.body.age))
    const matches = Boolean(patient && dobOk && ageOk)
    const challenge = matches ? await requestOtp({ hospitalId: hospital._id, patientId: patient.patientId, mobile: patient.mobile, dateOfBirth: req.body.dateOfBirth, age: req.body.age, channel: req.body.channel, purpose: 'login', ip: req.ip }) : { challengeId: crypto.randomUUID() }
    if (challenge.emailEnrollmentRequired) {
      return res.status(409).json({ success: false, code: 'EMAIL_ENROLLMENT_REQUIRED', message: 'No verified email is on file for this Patient ID. Please contact the hospital reception desk to verify your identity and enroll your email address.' })
    }
    if (challenge.limited) {
      const retryAfterSeconds = challenge.retryAfterSeconds || 60
      res.set('Retry-After', String(retryAfterSeconds))
      return res.status(429).json({ success: false, code: 'RATE_LIMITED', retryAfterSeconds, message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.` })
    }
    if (challenge.deliveryFailed) return res.status(503).json({ success: false, message: 'OTP delivery is currently unavailable on the selected channel. Please try again.' })
    return res.status(202).json({ success: true, message: 'If the details match, a one-time code has been sent.', data: { challengeId: challenge.challengeId, channel: challenge.channel || 'email', purpose: challenge.purpose || 'login', mockCode: challenge.mockCode } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patient-otp', otpLimiter, [body('patientId').trim().matches(/^HMS-\d{4}-\d{6}$/i), body('mobile').trim().matches(phoneRule), body('dateOfBirth').optional({ values: 'falsy' }).isISO8601(), body('age').optional({ values: 'falsy' }).isInt({ min: 0, max: 125 }), body('channel').optional().isIn(['whatsapp', 'email'])], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    const valid = validationResult(req).isEmpty()
    const result = hospital && valid
      ? await requestOtp({ hospitalId: hospital._id, ...req.body, channel: req.body.channel, purpose: 'login', ip: req.ip })
      : { challengeId: crypto.randomUUID() }
    if (result.emailEnrollmentRequired) {
      return res.status(409).json({ success: false, code: 'EMAIL_ENROLLMENT_REQUIRED', message: 'No verified email is on file for this Patient ID. Please contact the hospital reception desk to verify your identity and enroll your email address.' })
    }
    if (result.limited) {
      const retryAfterSeconds = result.retryAfterSeconds || 60
      res.set('Retry-After', String(retryAfterSeconds))
      return res.status(429).json({ success: false, code: 'RATE_LIMITED', retryAfterSeconds, message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.` })
    }
    if (result.deliveryFailed) {
      return res.status(503).json({ success: false, message: 'OTP delivery is currently unavailable on the selected channel. Please try again.' })
    }
    return res.status(202).json({
      success: true,
      message: 'If the details match, a one-time code has been sent.',
      data: { challengeId: result.challengeId, channel: result.channel || 'email', mockCode: result.mockCode },
    })
  } catch (e) { return next(e) }
})
router.post('/hospitals/:slug/patient-otp/verify', otpLimiter, [body('challengeId').isUUID(), body('code').matches(/^\d{6}$/)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Verification could not be completed' })
    const hospital = await activeHospital(req.params.slug)
    const verified = hospital && await verifyOtp({ challengeId: req.body.challengeId, code: req.body.code, hospitalId: hospital._id, purpose: 'login' })
    if (!verified) return res.status(401).json({ success: false, message: 'Verification could not be completed' })
    const patient = await Patient.findOne({ _id: verified.patient, hospital: hospital._id, isActive: true }).select('_id patientId email')
    if (!patient) return res.status(401).json({ success: false, message: 'Verification could not be completed' })
    const loginWindow = Math.floor(Date.now() / (15 * 60_000))
    const tz = hospital.settings?.timezone || 'Asia/Kolkata'
    const nowDate = new Date()
    const loginDate = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(nowDate)
    const loginTime = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: true }).format(nowDate)
    void notifyEvent({ hospitalId: hospital._id, patientId: patient._id, eventType: 'patient_login', referenceId: patient.patientId, idempotencyKey: `patient:${patient._id}:login:${loginWindow}`, variables: { date: loginDate, time: loginTime } })
    return res.json({ success: true, data: { accessToken: tokenFor(patient, hospital), patientId: patient.patientId } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patient-id/recover/request-otp', verifyLimiter, [body('mobile').trim().matches(phoneRule), body('email').trim().isEmail().normalizeEmail()], async (req, res, next) => {
  try {
    const hospital = await activeHospital(req.params.slug)
    if (!hospital) return res.status(404).json({ success: false, message: 'Hospital portal is unavailable' })
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter your registered mobile number and email address' })
    const challenge = await requestPatientIdRecoveryOtp({ hospitalId: hospital._id, mobile: req.body.mobile, email: req.body.email, ip: req.ip })
    if (challenge.limited) {
      const retryAfterSeconds = challenge.retryAfterSeconds || 60
      res.set('Retry-After', String(retryAfterSeconds))
      return res.status(429).json({ success: false, code: 'RATE_LIMITED', retryAfterSeconds, message: `Please wait ${retryAfterSeconds} seconds before requesting another verification code.` })
    }
    if (challenge.deliveryFailed) {
      return res.status(503).json({ success: false, message: 'OTP delivery is currently unavailable. Please try again.' })
    }
    return res.status(202).json({
      success: true,
      message: 'If matching patient records exist, a verification code has been sent to the registered email.',
      data: { challengeId: challenge.challengeId, mockCode: challenge.mockCode },
    })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patient-id/recover/verify', verifyLimiter, [body('challengeId').isUUID(), body('code').matches(/^\d{6}$/)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Verification could not be completed' })
    const hospital = await activeHospital(req.params.slug)
    const verified = hospital && await verifyOtp({ challengeId: req.body.challengeId, code: req.body.code, hospitalId: hospital._id, purpose: 'patient_id_recovery' })
    if (!verified) return res.status(401).json({ success: false, message: 'Invalid or expired verification code' })
    const matchedPatient = await Patient.findOne({ _id: verified.patient, hospital: hospital._id, isActive: true }).select('_id patientId mobile email').lean()
    if (!matchedPatient) return res.status(401).json({ success: false, message: 'Verification could not be completed' })
    const mobiles = mobileCandidates(matchedPatient.mobile)
    const matches = await Patient.find({
      hospital: hospital._id,
      mobile: mobiles.length > 1 ? { $in: mobiles } : mobiles[0],
      email: matchedPatient.email,
      isActive: true,
    }).select('patientId -_id').sort({ createdAt: -1 }).lean()
    await AuditLog.create({ hospital: hospital._id, action: 'portal.patient.recover_id', resource: 'Patient', resourceId: String(matchedPatient._id), ip: req.ip })
    return res.json({ success: true, data: { patientIds: matches.map((p) => p.patientId) } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patient-mobile/request-otp', requirePatientPortal, otpLimiter, [body('mobile').trim().matches(phoneRule), body('channel').optional().isIn(['sms', 'whatsapp'])], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Enter a valid mobile number' })
    const { hospitalId, patientId } = req.patientPortal
    const challenge = await requestRegistrationOtp({ hospitalId, mobile: req.body.mobile.trim(), channel: req.body.channel || 'sms', purpose: 'mobile_change', patientId, ip: req.ip })
    if (challenge.deliveryFailed) return res.status(503).json({ success: false, message: 'OTP delivery is currently unavailable. Please try again.' })
    return res.status(202).json({ success: true, message: 'A verification code has been sent to the new mobile number.', data: { challengeId: challenge.challengeId, mockCode: challenge.mockCode } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/patient-mobile/verify', requirePatientPortal, verifyLimiter, [body('challengeId').isUUID(), body('code').matches(/^\d{6}$/), body('mobile').trim().matches(phoneRule)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Verification could not be completed' })
    const { hospitalId, patientId } = req.patientPortal
    const verified = await verifyOtp({ challengeId: req.body.challengeId, code: req.body.code, hospitalId, purpose: 'mobile_change' })
    if (!verified || String(verified.patient) !== String(patientId)) return res.status(401).json({ success: false, message: 'Invalid or expired verification code' })
    const updated = await Patient.findOneAndUpdate({ _id: patientId, hospital: hospitalId, isActive: true }, { $set: { mobile: req.body.mobile.trim() } }, { returnDocument: 'after' }).select('patientId mobile')
    if (!updated) return res.status(404).json({ success: false, message: 'Patient not found' })
    await AuditLog.create({ hospital: hospitalId, action: 'portal.patient.mobile_change', resource: 'Patient', resourceId: String(patientId), ip: req.ip })
    return res.json({ success: true, data: { patientId: updated.patientId, mobile: updated.mobile } })
  } catch (error) { return next(error) }
})
router.get('/hospitals/:slug/my-appointments', requirePatientPortal, async (req, res, next) => {
  try {
    const { hospitalId, patientId } = req.patientPortal
    const rows = await Appointment.find({ hospital: hospitalId, patient: patientId })
      .select('appointmentId appointmentDate slotStart appointmentType tokenNumber bookingStatus queueStatus paymentStatus clinicalStatus clinicalFinalizedAt checkedInAt diagnosis followUpDate followUpInstructions recommendedTests admissionRecommended admissionRecommendationRef slotReserved bookedAt cancelledAt doctor department')
      .populate({ path: 'doctor', select: 'doctorId fullName specialization qualification consultationFees' })
      .populate({ path: 'department', select: 'name' })
      .sort({ appointmentDate: -1, slotStart: 1 }).limit(50).lean()
    const appointments = rows.map(row => {
      const finalized = row.clinicalStatus === 'finalized' || row.bookingStatus === 'completed'
      return {
        ...row,
        diagnosis: finalized ? (row.diagnosis || '') : '',
        followUpDate: finalized ? row.followUpDate : null,
        followUpInstructions: finalized ? (row.followUpInstructions || '') : '',
        recommendedTests: finalized ? (row.recommendedTests || []) : [],
        admissionRecommended: finalized ? Boolean(row.admissionRecommended) : false,
        admissionRecommendationRef: finalized ? (row.admissionRecommendationRef || '') : '',
      }
    })
    return res.json({ success: true, data: { appointments } })
  } catch (error) { return next(error) }
})
router.get('/hospitals/:slug/my-prescriptions', requirePatientPortal, async (req, res, next) => {
  try {
    const { hospitalId, patientId } = req.patientPortal
    const { Prescription, DispensingEvent } = require('../models/Operations')
    const [prescriptions, dispensings] = await Promise.all([
      Prescription.find({ hospital: hospitalId, patient: patientId, status: 'active' })
        .select('consultationReference status finalizedAt revisionNumber items createdAt doctor')
        .populate({ path: 'doctor', select: 'doctorId fullName specialization' })
        .sort({ finalizedAt: -1, createdAt: -1 })
        .limit(50)
        .lean(),
      DispensingEvent.find({ hospital: hospitalId, patient: patientId })
        .select('prescription receiptNumber totalAmount totalPaise amountPaidPaise paymentStatus items.medicine items.medicineName items.quantity items.unitPrice occurredAt')
        .sort({ occurredAt: -1 })
        .limit(50)
        .lean(),
    ])
    const dispensedByRxMed = new Map()
    for (const d of dispensings) {
      for (const it of d.items || []) {
        const key = `${d.prescription}:${it.medicine}`
        dispensedByRxMed.set(key, (dispensedByRxMed.get(key) || 0) + it.quantity)
      }
    }
    const enriched = prescriptions.map(rx => ({
      ...rx,
      items: (rx.items || []).map(it => {
        const dispensed = dispensedByRxMed.get(`${rx._id}:${it.medicine}`) || 0
        return { ...it, dispensedQuantity: dispensed, remainingQuantity: Math.max(0, it.quantity - dispensed) }
      }),
      dispensings: dispensings.filter(d => String(d.prescription) === String(rx._id)),
    }))
    return res.json({ success: true, data: { prescriptions: enriched, pharmacyBills: dispensings } })
  } catch (error) { return next(error) }
})
router.post('/hospitals/:slug/appointments', requirePatientPortal, [body('doctorId').trim().isLength({ min: 4, max: 40 }), body('date').matches(/^\d{4}-\d{2}-\d{2}$/), body('slotStart').matches(/^([01]\d|2[0-3]):[0-5]\d$/)], async (req, res, next) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Choose a valid doctor, date, and time' })
    const { hospitalId, patientId } = req.patientPortal
    const doctor = await Doctor.findOne({ doctorId: req.body.doctorId.toUpperCase(), hospital: hospitalId, isActive: true }).populate({ path: 'department', match: { isActive: true } })
    if (!doctor || !doctor.department) return res.status(404).json({ success: false, message: 'Doctor is unavailable' })
    const date = localDateAt(req.body.date)
    const todayIST = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })); const todayKey = `${todayIST.getFullYear()}-${String(todayIST.getMonth()+1).padStart(2,'0')}-${String(todayIST.getDate()).padStart(2,'0')}`
    const dayDelta = (localDateAt(req.body.date) - localDateAt(todayKey)) / 86400000
    const duration = doctor.appointmentDurationMinutes || 30
    if (!validDateString(req.body.date) || dayDelta < 0 || dayDelta > 90 || doctor.leaveDates.includes(req.body.date) || !doctor.availableDays.includes(dayName(date)) || !doctor.availableFrom || !doctor.availableTo || req.body.slotStart < doctor.availableFrom || req.body.slotStart >= doctor.availableTo) return res.status(400).json({ success: false, message: 'This doctor does not have availability at that time' })
    const slotMinute = Number(req.body.slotStart.slice(0,2)) * 60 + Number(req.body.slotStart.slice(3)); const fromMinute = Number(doctor.availableFrom.slice(0,2)) * 60 + Number(doctor.availableFrom.slice(3)); if ((slotMinute - fromMinute) % duration || slotMinute + duration > Number(doctor.availableTo.slice(0,2))*60 + Number(doctor.availableTo.slice(3)) || doctor.blockedSlots.some((row) => row.date === req.body.date && row.slotStart === req.body.slotStart)) return res.status(400).json({ success: false, message: 'Choose an available appointment slot' })
    if (localDateAt(req.body.date, req.body.slotStart) <= new Date()) return res.status(400).json({ success: false, message: 'Appointment time must be in the future' })
    const [year, month, day] = req.body.date.split('-'); const apptDate = localDateAt(`${year}-${month}-${day}`)
    const reserved = await Appointment.find({ hospital: hospitalId, doctor: doctor._id, appointmentDate: apptDate, slotReserved: true }).select('slotStart durationMinutes').lean()
    if (reserved.some((row) => { const [h,m]=row.slotStart.split(':').map(Number); const begin=h*60+m; return slotMinute < begin+(row.durationMinutes||30) && slotMinute+duration > begin })) return res.status(409).json({ success: false, message: 'That time was just booked. Choose another slot.' })
    const serial = await nextCounter(`token-${hospitalId}-${doctor._id}-${req.body.date}`)
    const appointment = await Appointment.create({ appointmentId: await nextIdentifier('APT'), hospital: hospitalId, patient: patientId, doctor: doctor._id, department: doctor.department._id, appointmentDate: apptDate, slotStart: req.body.slotStart, durationMinutes: duration, consultationFee: doctor.consultationFees, tokenNumber: serial })
    await AuditLog.create({ hospital: hospitalId, action: 'portal.appointment.book', resource: 'Appointment', resourceId: appointment._id.toString(), ip: req.ip })
    void notifyEvent({hospitalId,patientId,eventType:'appointment_booked',idempotencyKey:`appointment:${appointment._id}:booked`,variables:{doctorName:doctor.fullName,appointmentDate:req.body.date,appointmentTime:appointment.slotStart,tokenNumber:appointment.tokenNumber}})
    const pt = await Patient.findById(patientId).select('patientId fullName').lean()
    if (doctor.user) {
      void notifyStaff({ hospitalId, recipientUser: doctor.user, serviceType: 'appointment', referenceId: appointment.appointmentId, title: `New appointment (${appointment.appointmentId})`, message: `${pt?.fullName || 'Patient'} booked ${req.body.date} at ${appointment.slotStart} (Token #${appointment.tokenNumber})`, patientName: pt?.fullName || '', patientId: pt?.patientId || '', departmentName: doctor.department.name, doctorName: doctor.fullName, serviceStatus: appointment.bookingStatus, paymentStatus: appointment.paymentStatus, nextAction: 'Review consultation queue', targetNav: 'Appointments', targetTab: 'Appointments' })
    } else if (doctor.email && doctor.emailPublicApproved) {
      void notifyEvent({ hospitalId, recipientEmail: doctor.email, eventType: 'staff_appointment', referenceId: appointment.appointmentId, idempotencyKey: `staff:staff_appointment:${appointment._id}:doctor:${doctor._id}`, variables: { staffName: doctor.fullName, employeeId: doctor.doctorId, serviceName: appointment.appointmentId, patientName: pt?.fullName || 'Patient', status: appointment.bookingStatus } })
    }
    void notifyStaff({ hospitalId, targetRoles: ['receptionist', 'hospital_admin'], requiredPermission: 'appointments:view', serviceType: 'appointment', referenceId: appointment.appointmentId, title: `New appointment (${appointment.appointmentId})`, message: `${pt?.fullName || 'Patient'} with ${doctor.fullName} on ${req.body.date} at ${appointment.slotStart}`, patientName: pt?.fullName || '', patientId: pt?.patientId || '', departmentName: doctor.department.name, doctorName: doctor.fullName, serviceStatus: appointment.bookingStatus, paymentStatus: appointment.paymentStatus, nextAction: 'Manage appointment queue', targetNav: 'Appointments', targetTab: 'Appointments' })
    return res.status(201).json({ success: true, data: { appointmentId: appointment.appointmentId, tokenNumber: appointment.tokenNumber, date: req.body.date, time: appointment.slotStart, status: appointment.bookingStatus, doctorName: doctor.fullName, departmentName: doctor.department.name } })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ success: false, message: 'That time was just booked. Choose another slot.' }); return next(error) }
})
router.post('/hospitals/:slug/appointments/:appointmentId/cancel', requirePatientPortal, async (req, res, next) => {
  try {
    const { hospitalId, patientId } = req.patientPortal
    const hospital = await Hospital.findById(hospitalId).select('settings.appointmentCancellationCutoffHours')
    const appointment = await Appointment.findOne({ appointmentId: req.params.appointmentId.toUpperCase(), hospital: hospitalId, patient: patientId, bookingStatus: { $in: ['pending','confirmed'] } })
    if (!appointment) return res.status(404).json({ success: false, message: 'Appointment not found or already cancelled' })
    const cutoff = hospital?.settings?.appointmentCancellationCutoffHours ?? 2
    const visitTime = appointment.appointmentDate.getTime() + Number(appointment.slotStart.slice(0,2)) * 3600000 + Number(appointment.slotStart.slice(3)) * 60000
    if (visitTime - Date.now() < cutoff * 3600000) return res.status(400).json({ success: false, message: `Appointments must be cancelled at least ${cutoff} hours before the visit` })
    const updated = await Appointment.findOneAndUpdate({ _id: appointment._id, bookingStatus: { $in: ['pending','confirmed'] } }, { $set: { bookingStatus: 'cancelled', slotReserved: false, cancelledAt: new Date(), cancelledBy: 'patient' } }, { returnDocument: 'after' })
    if (!updated) return res.status(409).json({ success: false, message: 'Appointment status changed. Refresh and try again.' })
    await AuditLog.create({ hospital: hospitalId, action: 'portal.appointment.cancel', resource: 'Appointment', resourceId: updated._id.toString(), ip: req.ip })
    void cancelPendingReminders(`appointment:${updated._id}:reminder:`)
    void notifyEvent({hospitalId,patientId,eventType:'appointment_cancelled',referenceId:updated.appointmentId,idempotencyKey:`appointment:${updated._id}:cancelled`,variables:{date:updated.appointmentDate.toISOString().slice(0,10),time:updated.slotStart}})
    const doc = await Doctor.findById(updated.doctor).select('user fullName').lean()
    if (doc?.user) {
      void notifyStaff({ hospitalId, recipientUser: doc.user, serviceType: 'appointment', referenceId: updated.appointmentId, title: `Appointment cancelled (${updated.appointmentId})`, message: `Appointment on ${updated.appointmentDate.toISOString().slice(0,10)} at ${updated.slotStart} was cancelled by patient`, patientId: String(patientId), doctorName: doc.fullName, serviceStatus: 'cancelled', nextAction: 'Schedule updated', targetNav: 'Appointments', targetTab: 'Appointments' })
    }
    return res.json({ success: true, data: { appointmentId: updated.appointmentId, status: updated.bookingStatus } })
  } catch (error) { return next(error) }
})
module.exports = router
