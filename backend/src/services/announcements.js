const User = require('../models/User')
const StaffNotification = require('../models/StaffNotification')
const Announcement = require('../models/Announcement')
const { sendEmailMessage, getWhatsAppConfig, safeFailure } = require('./notificationProviders')
const { notifyEvent } = require('./notifications')

async function resolveAnnouncementRecipients(announcement) {
  const userFilter = { hospital: announcement.hospital, isActive: true }
  if (announcement.targetType === 'departments' && announcement.targetDepartments?.length) {
    userFilter.department = { $in: announcement.targetDepartments }
  } else if (announcement.targetType === 'roles' && announcement.targetRoles?.length) {
    userFilter.role = { $in: announcement.targetRoles }
  } else if (announcement.targetType === 'employees' && announcement.targetEmployees?.length) {
    userFilter._id = { $in: announcement.targetEmployees }
  }
  return User.find(userFilter).select('_id name email mobile role department').lean()
}

async function sendEmailWithRetry(payload, maxRetries = 2) {
  let attempt = 0
  while (attempt <= maxRetries) {
    try {
      return await sendEmailMessage(payload)
    } catch (error) {
      attempt += 1
      if (error?.permanent || attempt > maxRetries) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt))
    }
  }
}

async function deliverAnnouncement(announcement, { maxEmailRetries = 2 } = {}) {
  const recipients = await resolveAnnouncementRecipients(announcement)
  const channels = announcement.channels || { inApp: true, email: false, whatsapp: false }
  const existingSummary = announcement.deliverySummary || {}
  const alreadyDeliveredEmails = new Set((announcement.deliveredEmailRecipients || []).map((e) => String(e).toLowerCase()))
  const logs = Array.isArray(announcement.deliveryLogs) ? [...announcement.deliveryLogs] : []

  const summary = {
    inApp: {
      sent: existingSummary.inApp?.sent || 0,
      failed: existingSummary.inApp?.failed || 0,
    },
    email: {
      sent: alreadyDeliveredEmails.size,
      failed: 0,
      skipped: 0,
    },
    whatsapp: {
      sent: existingSummary.whatsapp?.sent || 0,
      failed: 0,
      skipped: 0,
      notConfigured: false,
      note: '',
    },
  }

  if (channels.inApp && recipients.length && summary.inApp.sent === 0) {
    await StaffNotification.create({
      hospital: announcement.hospital,
      targetRoles: announcement.targetType === 'roles' && announcement.targetRoles?.length
        ? announcement.targetRoles
        : [...new Set(recipients.map((r) => r.role))],
      serviceType: 'announcement',
      isAnnouncement: true,
      referenceId: `ANN-${announcement._id}`,
      title: announcement.title,
      message: String(announcement.message || '').slice(0, 400),
      nextAction: 'Acknowledge announcement',
      targetNav: 'My Workspace',
    })
    summary.inApp.sent = recipients.length
  }

  if (channels.email) {
    for (const recipient of recipients) {
      const email = String(recipient.email || '').trim().toLowerCase()
      if (!email) {
        summary.email.skipped += 1
        logs.push({ channel: 'email', recipient: recipient.name || '', status: 'skipped', error: 'No email address', attemptedAt: new Date() })
        continue
      }
      if (alreadyDeliveredEmails.has(email)) {
        continue
      }
      try {
        const result = await sendEmailWithRetry({
          to: email,
          subject: `[${String(announcement.priority || 'normal').toUpperCase()}] ${announcement.title}`,
          text: `Hello ${recipient.name},\n\n${announcement.message}\n\n— Careflow HMS`,
        }, maxEmailRetries)
        alreadyDeliveredEmails.add(email)
        summary.email.sent += 1
        logs.push({ channel: 'email', recipient: email, status: 'sent', messageId: result?.id || result?.messageId || '', attemptedAt: new Date() })
      } catch (err) {
        summary.email.failed += 1
        logs.push({ channel: 'email', recipient: email, status: 'failed', error: safeFailure(err), attemptedAt: new Date() })
      }
    }
  }

  if (channels.whatsapp) {
    const waCfg = getWhatsAppConfig()
    const isMockMode = process.env.NOTIFICATION_DELIVERY_MODE !== 'live' && process.env.WHATSAPP_DELIVERY_MODE !== 'live'
    const waConfigured = Boolean(waCfg.configured && (process.env.META_WHATSAPP_ANNOUNCEMENT_TEMPLATE_NAME || process.env.META_WHATSAPP_TEMPLATE_EMPLOYEE_ANNOUNCEMENT))
    if (!waConfigured && !isMockMode) {
      summary.whatsapp.notConfigured = true
      summary.whatsapp.skipped = recipients.length
      summary.whatsapp.note = 'Meta WhatsApp Cloud API credentials (WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, META_WHATSAPP_ANNOUNCEMENT_TEMPLATE_NAME) are not configured.'
    } else {
      for (const recipient of recipients) {
        if (!recipient.mobile && !recipient.whatsappNumber) { summary.whatsapp.skipped += 1; continue }
        try {
          const rows = await notifyEvent({
            hospitalId: announcement.hospital,
            staffUserId: recipient._id,
            eventType: 'employee_announcement',
            referenceId: `ANN-${announcement._id}`,
            idempotencyKey: `announcement:${announcement._id}:staff:${recipient._id}`,
            variables: { serviceName: announcement.title },
          })
          const waRow = Array.isArray(rows) ? rows.find((r) => r.channel === 'whatsapp') : null
          if (waRow) summary.whatsapp.sent += 1
          else summary.whatsapp.skipped += 1
        } catch {
          summary.whatsapp.failed += 1
        }
      }
      if (!waConfigured && isMockMode && summary.whatsapp.sent === 0 && summary.whatsapp.skipped === recipients.length) {
        summary.whatsapp.notConfigured = true
        summary.whatsapp.note = 'Enable hospital WhatsApp notifications or configure Meta WhatsApp Cloud API credentials.'
      }
    }
  }

  const hasFailures = summary.email.failed > 0 || summary.whatsapp.failed > 0 || summary.whatsapp.notConfigured
  const hasSuccesses = summary.inApp.sent > 0 || summary.email.sent > 0 || summary.whatsapp.sent > 0
  const status = hasFailures ? (hasSuccesses ? 'partially_failed' : 'failed') : 'sent'

  announcement.status = status
  announcement.recipientCount = recipients.length
  announcement.deliverySummary = summary
  announcement.deliveredEmailRecipients = [...alreadyDeliveredEmails]
  announcement.emailAttempts = (announcement.emailAttempts || 0) + (channels.email ? 1 : 0)
  announcement.lastAttemptAt = new Date()
  announcement.deliveryLogs = logs.slice(-100)
  await announcement.save()
  return announcement
}

async function processDueAnnouncements() {
  const now = new Date()
  let processed = 0
  for (let i = 0; i < 10; i += 1) {
    const claimed = await Announcement.findOneAndUpdate(
      { status: 'scheduled', scheduledFor: { $lte: now } },
      { $set: { status: 'processing' } },
      { sort: { scheduledFor: 1 }, returnDocument: 'after' },
    )
    if (!claimed) break
    await deliverAnnouncement(claimed)
    processed += 1
  }
  return processed
}

module.exports = {
  resolveAnnouncementRecipients,
  deliverAnnouncement,
  processDueAnnouncements,
}

