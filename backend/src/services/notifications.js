const crypto = require('node:crypto')
const Hospital = require('../models/Hospital')
const Patient = require('../models/Patient')
const Notification = require('../models/Notification')
const NotificationTemplate = require('../models/NotificationTemplate')
const NotificationPreference = require('../models/NotificationPreference')
const Appointment = require('../models/Appointment')
const TestBooking = require('../models/TestBooking')
const {
  normalizePhone,
  normalizeEmail,
  safeFailure,
  sendMsg91Flow,
  sendMetaWhatsAppTemplate,
  sendTransactionalEmail,
  isLiveEmailNotificationEnabled,
  mockSendResult,
} = require('./notificationProviders')
const { getDefaultEmailTemplate } = require('./defaultEmailTemplates')

const allowedVariables = new Set([
  'patientName', 'patientId', 'hospitalName', 'doctorName', 'appointmentDate',
  'appointmentTime', 'tokenNumber', 'invoiceNumber', 'amount', 'portalLink',
  'serviceName', 'status', 'date', 'time', 'staffName', 'employeeId',
])

const eventCategory = {
  patient_registered: 'appointments',
  patient_login: 'appointments',
  appointment_booked: 'appointments',
  appointment_confirmed: 'appointments',
  appointment_rescheduled: 'appointments',
  appointment_cancelled: 'appointments',
  appointment_reminder: 'appointments',
  appointment_completed: 'appointments',
  test_booking_confirmation: 'tests',
  test_reminder: 'tests',
  test_status_update: 'tests',
  test_results_available: 'tests',
  admission_requested: 'admission',
  admission_confirmation: 'admission',
  bed_allocation: 'admission',
  admission_status_update: 'admission',
  discharge_status_update: 'discharge',
  discharge_completed: 'discharge',
  discharge_documents_available: 'discharge',
  payment_success: 'payments',
  payment_failed: 'payments',
  refund_initiated: 'payments',
  refund_completed: 'payments',
  invoice_available: 'payments',
  revisit_eligibility: 'revisits',
  revisit_confirmation: 'revisits',
  prescription_fulfilled: 'tests',
  staff_activation: 'staff',
  staff_appointment: 'staff',
  staff_revisit: 'staff',
  staff_test_booking: 'staff',
  staff_admission: 'staff',
  staff_discharge: 'staff',
  staff_payment: 'staff',
  staff_pharmacy: 'staff',
}

function cleanValue(value) {
  const out = String(value ?? '').replace(/[<>\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (out.length > 160) throw new Error('Template value is too long')
  return out
}

function renderTemplate(body, declared, values) {
  const vars = [...String(body).matchAll(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g)].map((m) => m[1])
  if (/[<>]/.test(body)) throw new Error('Template cannot contain HTML')
  if (vars.some((v) => !allowedVariables.has(v) || !declared.includes(v))) {
    throw new Error('Template contains an undeclared variable')
  }
  for (const variable of declared) {
    if (!allowedVariables.has(variable)) throw new Error('Unsupported template variable')
  }
  const missing = [...new Set(vars)].filter((v) => values[v] === undefined || values[v] === null || values[v] === '')
  if (missing.length) throw new Error(`Missing template variables: ${missing.join(', ')}`)
  return body.replace(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g, (_match, key) => cleanValue(values[key]))
}

function formatDateInTimezone(dateObj, timeZone = 'Asia/Kolkata') {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(dateObj)
  } catch {
    return new Date(dateObj.getTime() + 330 * 60_000).toISOString().slice(0, 10)
  }
}

function portalUrlForHospital(hospital) {
  const base = String(process.env.PUBLIC_PORTAL_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '')
  const slug = hospital?.publicSlug || ''
  return slug ? `${base}/portal/${slug}` : `${base}/portal`
}

async function enqueueNotification({
  hospitalId,
  patientId = null,
  staffUserId = null,
  eventType,
  variables = {},
  idempotencyKey,
  referenceId = '',
  isTest = false,
  recipientPhone = '',
  recipientEmail = '',
  preferredLanguageOverride = '',
}) {
  const category = eventCategory[eventType]
  if (!category || !idempotencyKey) return null
  const hospital = await Hospital.findById(hospitalId).select('name publicSlug settings.notifications settings.timezone').lean()
  const settings = hospital?.settings?.notifications
  if (!settings?.enabled) return null
  if (category !== 'staff' && settings.categories?.[category] === false) return null

  const patient = patientId
    ? await Patient.findOne({ _id: patientId, hospital: hospitalId, isActive: true }).select('fullName patientId mobile email').lean()
    : null
  if (patientId && !patient) return null

  const prefs = patient ? await NotificationPreference.findOne({ hospital: hospitalId, patient: patientId }).lean() : null
  const rawPhone = recipientPhone || patient?.mobile || ''
  const rawEmail = recipientEmail || patient?.email || ''
  const phone = rawPhone ? normalizePhone(rawPhone) : ''
  const email = rawEmail ? normalizeEmail(rawEmail) : ''

  const channels = []
  for (const channel of ['whatsapp', 'email', 'sms']) {
    const enabled = channel === 'whatsapp' ? settings.whatsappEnabled : channel === 'email' ? settings.emailEnabled : settings.smsEnabled
    const consented = staffUserId ? true : (channel === 'whatsapp' ? prefs?.whatsapp : channel === 'email' ? prefs?.email : prefs?.sms)
    if (!enabled || !consented) continue
    if (channel === 'email' && !email) continue
    if ((channel === 'whatsapp' || channel === 'sms') && !phone) continue

    const preferredLanguage = preferredLanguageOverride || prefs?.language || settings.defaultLanguage || 'en'
    const languages = [preferredLanguage, ...['en', 'hi'].filter((l) => l !== preferredLanguage)]
    let template = null
    for (const language of languages) {
      template = await NotificationTemplate.findOne({
        hospital: hospitalId,
        eventType,
        channel,
        language,
        active: true,
      }).lean()
      if (template) break
    }
    if (!template && channel === 'email' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT) {
      template = getDefaultEmailTemplate(eventType, preferredLanguage)
    }
    if (!template) continue
    if (!staffUserId && !template.essential && !prefs?.categories?.[category]) continue

    const context = {
      hospitalName: hospital.name,
      portalLink: portalUrlForHospital(hospital),
      ...(patient ? { patientName: patient.fullName, patientId: patient.patientId } : {}),
      ...variables,
    }
    const renderedText = renderTemplate(template.body, template.variables, context)
    const provider = channel === 'email'
      ? (isLiveEmailNotificationEnabled() ? (settings.emailProvider || 'smtp') : 'mock')
      : (process.env.NOTIFICATION_DELIVERY_MODE === 'live' && process.env.HMS_DEMO_MODE !== 'true' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT
        ? (channel === 'whatsapp' ? settings.whatsappProvider : settings.smsProvider)
        : 'mock')

    channels.push({
      hospital: hospitalId,
      patient: patient?._id || null,
      staffUser: staffUserId || null,
      recipientPhone: phone,
      recipientEmail: email,
      channel,
      eventType,
      category,
      referenceId: String(referenceId || ''),
      essential: template.essential,
      template: template._id,
      templateVersion: template.version,
      language: template.language,
      templateParameters: template.variables.map((name) => cleanValue(context[name])),
      renderedText,
      idempotencyKey: `${idempotencyKey}:${channel}`,
      status: 'queued',
      provider,
      maxAttempts: settings.retryLimit || 3,
      isTest,
    })
  }

  const rows = []
  for (const record of channels) {
    try {
      rows.push(await Notification.create(record))
    } catch (error) {
      if (error.code === 11000) rows.push(await Notification.findOne({ idempotencyKey: record.idempotencyKey }))
      else throw error
    }
  }
  return rows
}

async function enqueueTestNotification(hospitalId, channel, templateId) {
  const hospital = await Hospital.findById(hospitalId).select('name publicSlug settings.notifications').lean()
  const settings = hospital?.settings?.notifications
  if (!settings?.enabled || (channel === 'email' ? !settings.testEmail : !settings.testRecipient)) {
    throw new Error('Configure notifications and an explicit test recipient first')
  }
  const template = await NotificationTemplate.findOne({ _id: templateId, hospital: hospitalId, channel, active: true }).lean()
  if (!template) throw new Error('Select an active hospital template')
  const values = {
    patientName: 'Test recipient',
    patientId: 'TEST-RECIPIENT',
    hospitalName: hospital.name,
    doctorName: 'Test doctor',
    appointmentDate: '2026-01-01',
    appointmentTime: '10:00',
    tokenNumber: '1',
    invoiceNumber: 'TEST-INV',
    amount: 'INR 1.00',
    portalLink: portalUrlForHospital(hospital),
    serviceName: 'Synthetic test message',
    status: 'Test',
    date: '2026-01-01',
    time: '10:00',
    staffName: 'Test staff',
    employeeId: 'EMP-TEST',
  }
  const renderedText = renderTemplate(template.body, template.variables, values)
  return Notification.create({
    hospital: hospitalId,
    recipientPhone: channel === 'email' ? '' : normalizePhone(settings.testRecipient),
    recipientEmail: channel === 'email' ? normalizeEmail(settings.testEmail) : '',
    channel,
    eventType: 'test_notification',
    category: 'test',
    essential: true,
    template: template._id,
    templateVersion: template.version,
    language: template.language,
    templateParameters: template.variables.map((v) => values[v]),
    renderedText,
    idempotencyKey: `test:${crypto.randomUUID()}`,
    status: 'queued',
    provider: channel === 'email'
      ? (isLiveEmailNotificationEnabled() ? (settings.emailProvider || 'smtp') : 'mock')
      : (process.env.NOTIFICATION_DELIVERY_MODE === 'live' && process.env.HMS_DEMO_MODE !== 'true' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT
        ? (channel === 'whatsapp' ? settings.whatsappProvider : settings.smsProvider)
        : 'mock'),
    maxAttempts: 1,
    isTest: true,
  })
}

async function notifyEvent(input) {
  try {
    return await enqueueNotification(input)
  } catch {
    return null
  }
}

async function providerSend(notification) {
  if (notification.provider === 'mock') return mockSendResult('mock')
  const hospital = await Hospital.findById(notification.hospital).select('settings.notifications').lean()
  const settings = hospital?.settings?.notifications || {}
  const template = await NotificationTemplate.findById(notification.template).lean()

  if (notification.provider === 'msg91') {
    const templateId = template?.msg91TemplateId || process.env.MSG91_TEMPLATE_ID
    const variables = {}
    ;(template?.variables || []).forEach((_name, index) => {
      variables[`VAR${index + 1}`] = notification.templateParameters[index]
    })
    return sendMsg91Flow({
      mobile: notification.recipientPhone,
      templateId,
      variables,
      senderId: settings.senderId || '',
      dltTeId: template?.dltTemplateId || '',
    })
  }

  if (notification.provider === 'meta') {
    return sendMetaWhatsAppTemplate({
      mobile: notification.recipientPhone,
      templateName: template?.whatsappTemplateName,
      language: notification.language || 'en',
      parameters: notification.templateParameters || [],
    })
  }

  if (notification.provider === 'smtp') {
    const hosp = await Hospital.findById(notification.hospital).select('name').lean()
    const effectiveTemplate = template || getDefaultEmailTemplate(notification.eventType, notification.language)
    let subject = `${hosp?.name || 'Careflow HMS'} — Notification`
    if (effectiveTemplate?.subject) {
      const paramValues = Object.fromEntries(
        (effectiveTemplate.variables || []).map((name, idx) => [name, notification.templateParameters?.[idx] ?? '']),
      )
      try {
        subject = renderTemplate(effectiveTemplate.subject, effectiveTemplate.variables || [], {
          hospitalName: hosp?.name || 'Careflow HMS',
          ...paramValues,
        })
      } catch {
        subject = effectiveTemplate.subject.replace(/\{\{[^}]+\}\}/g, '').replace(/\s+/g, ' ').trim() || subject
      }
    }
    return sendTransactionalEmail({
      to: notification.recipientEmail,
      subject,
      text: notification.renderedText,
      hospitalName: hosp?.name || 'Careflow HMS',
    })
  }

  throw Object.assign(new Error('Notification provider is unsupported'), { permanent: true })
}

async function processOne(options = {}) {
  const now = new Date()
  const eligible = {
    $or: [
      { status: 'queued', nextAttemptAt: { $lte: now } },
      { status: 'processing', lockedAt: { $lt: new Date(now.getTime() - 5 * 60_000) } },
    ],
  }
  const filter = options.hospitalId ? { $and: [eligible, { hospital: options.hospitalId }] } : eligible
  const notification = await Notification.findOneAndUpdate(
    filter,
    { $set: { status: 'processing', lockedAt: now, statusUpdatedAt: now }, $inc: { attemptCount: 1 } },
    { sort: { nextAttemptAt: 1, createdAt: 1 }, new: true },
  ).select('+recipientPhone +recipientEmail +renderedText +templateParameters')
  if (!notification) return false

  try {
    const result = await providerSend(notification)
    const sentAt = new Date()
    notification.status = 'sent'
    notification.providerReference = result.id || ''
    notification.failureReason = ''
    notification.sentAt = notification.sentAt || sentAt
    notification.attempts.push({ provider: notification.provider, status: 'sent', providerReference: notification.providerReference })
    notification.statusUpdatedAt = sentAt
    notification.lockedAt = null
    await notification.save()
  } catch (error) {
    const permanent = error.permanent === true
    const terminal = permanent || notification.attemptCount >= notification.maxAttempts
    notification.status = terminal ? 'failed' : 'queued'
    notification.failureReason = safeFailure(error.message)
    notification.nextAttemptAt = new Date(Date.now() + Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.max(0, notification.attemptCount - 1))))
    notification.lockedAt = null
    notification.statusUpdatedAt = new Date()
    notification.attempts.push({ provider: notification.provider, status: 'failed', failureReason: notification.failureReason })
    await notification.save()
  }
  return true
}

async function cancelPendingReminders(referencePrefix) {
  if (!referencePrefix) return 0
  const safe = String(referencePrefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const res = await Notification.updateMany(
    { idempotencyKey: new RegExp(`^${safe}`), status: 'queued' },
    { $set: { status: 'cancelled', statusUpdatedAt: new Date(), failureReason: 'Cancelled due to booking update' } },
  )
  return res.modifiedCount || 0
}

async function queueDueReminders() {
  const hospitals = await Hospital.find({ 'settings.notifications.enabled': true })
    .select('_id publicSlug settings.notifications settings.timezone')
    .lean()
  const config = new Map(hospitals.map((h) => [String(h._id), h]))
  const now = Date.now()
  const from = new Date(now - 8 * 86400_000)
  const to = new Date(now + 8 * 86400_000)
  const hospitalIds = hospitals.map((h) => h._id)

  const [appointments, bookings] = await Promise.all([
    Appointment.find({
      hospital: { $in: hospitalIds },
      bookingStatus: { $in: ['pending', 'confirmed'] },
      appointmentDate: { $gte: from, $lte: to },
    })
      .select('_id appointmentId hospital patient appointmentDate slotStart doctor tokenNumber')
      .populate('doctor', 'fullName')
      .lean(),
    TestBooking.find({
      hospital: { $in: hospitalIds },
      bookingStatus: 'confirmed',
      preferredDate: { $gte: from, $lte: to },
    })
      .select('_id hospital patient bookingId preferredDate slotStart')
      .lean(),
  ])

  for (const row of appointments) {
    const hospital = config.get(String(row.hospital))
    const setting = hospital?.settings?.notifications
    const minutes = Number(setting?.appointmentReminderMinutes ?? 1440)
    if (minutes <= 0) continue
    const tz = hospital?.settings?.timezone || 'Asia/Kolkata'
    const date = formatDateInTimezone(row.appointmentDate, tz)
    const visitAt = new Date(`${date}T${row.slotStart}:00+05:30`).getTime()
    const dueAt = visitAt - minutes * 60_000
    if (dueAt <= now && visitAt > now) {
      await notifyEvent({
        hospitalId: row.hospital,
        patientId: row.patient,
        eventType: 'appointment_reminder',
        referenceId: row.appointmentId || String(row._id),
        idempotencyKey: `appointment:${row._id}:reminder:${date}:${row.slotStart}`,
        variables: {
          doctorName: row.doctor?.fullName || 'Doctor',
          appointmentDate: date,
          appointmentTime: row.slotStart,
          tokenNumber: row.tokenNumber,
        },
      })
    }
  }

  for (const row of bookings) {
    const hospital = config.get(String(row.hospital))
    const setting = hospital?.settings?.notifications
    const minutes = Number(setting?.testBookingReminderMinutes ?? 1440)
    if (minutes <= 0) continue
    const tz = hospital?.settings?.timezone || 'Asia/Kolkata'
    const date = formatDateInTimezone(row.preferredDate, tz)
    const visitAt = new Date(`${date}T${row.slotStart}:00+05:30`).getTime()
    const dueAt = visitAt - minutes * 60_000
    if (dueAt <= now && visitAt > now) {
      await notifyEvent({
        hospitalId: row.hospital,
        patientId: row.patient,
        eventType: 'test_reminder',
        referenceId: row.bookingId || String(row._id),
        idempotencyKey: `test-booking:${row._id}:reminder:${date}:${row.slotStart}`,
        variables: { serviceName: row.bookingId, date, time: row.slotStart },
      })
    }
  }
  return appointments.length + bookings.length
}

async function updateDelivery(providerReference, status, provider) {
  if (!providerReference || !['sent', 'delivered', 'read', 'failed'].includes(status)) return null
  const notification = await Notification.findOne({ providerReference, ...(provider ? { provider } : {}) })
  if (!notification) return null
  const ranks = { queued: 0, processing: 0, sent: 1, failed: 1, delivered: 2, read: 3, cancelled: 4 }
  if ((ranks[status] || 0) <= (ranks[notification.status] || 0)) return notification
  const now = new Date()
  notification.status = status
  notification.statusUpdatedAt = now
  if (status === 'sent' && !notification.sentAt) notification.sentAt = now
  if (status === 'delivered') {
    notification.deliveredAt = notification.deliveredAt || now
    notification.failureReason = ''
  }
  if (status === 'read') {
    notification.deliveredAt = notification.deliveredAt || now
    notification.readAt = notification.readAt || now
    notification.failureReason = ''
  }
  if (status === 'failed') notification.failureReason = 'Provider reported delivery failure'
  notification.attempts.push({ provider: notification.provider, status, providerReference })
  await notification.save()
  return notification
}

module.exports = {
  allowedVariables,
  eventCategory,
  renderTemplate,
  normalizePhone,
  enqueueNotification,
  notifyEvent,
  enqueueTestNotification,
  providerSend,
  processOne,
  queueDueReminders,
  cancelPendingReminders,
  updateDelivery,
  safeFailure,
}
