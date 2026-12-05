const crypto = require('node:crypto')
const nodemailer = require('nodemailer')

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '')
  if (digits.length === 10) return `91${digits}`
  if (digits.length >= 11 && digits.length <= 15) return digits
  throw new Error('Recipient phone is invalid')
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('Recipient email is invalid')
  }
  return email
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function safeFailure(text) {
  return String(text || 'Provider delivery failed')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/(authkey|token|authorization|password|secret|pass)\s*[:=]\s*\S+/ig, '$1=[redacted]')
    .replace(/\+?\d[\d .()-]{7,}\d/g, '[redacted phone]')
    .slice(0, 240)
}

function resolveGraphVersion() {
  const v = String(process.env.META_GRAPH_API_VERSION || 'v23.0').trim()
  return /^v\d+\.\d+$/.test(v) ? v : 'v23.0'
}

function isPermanentHttpError(status) {
  return status >= 400 && status < 500 && status !== 429 && status !== 408
}

function createSmtpTransporter() {
  const user = String(process.env.SMTP_USER || '').trim()
  const pass = String(process.env.SMTP_APP_PASSWORD || '').trim()
  if (!user || !pass) {
    throw Object.assign(new Error('SMTP email is not configured'), { permanent: true })
  }
  const port = Number(process.env.SMTP_PORT) || 587
  return nodemailer.createTransport({
    host: String(process.env.SMTP_HOST || 'smtp.gmail.com').trim(),
    port,
    secure: port === 465,
    requireTLS: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 8000,
  })
}

function maskEmail(email) {
  const value = String(email || '').trim()
  const at = value.indexOf('@')
  if (at <= 1) return value ? `***${at >= 0 ? value.slice(at) : ''}` : ''
  const local = value.slice(0, at)
  const domain = value.slice(at)
  if (local.length <= 4) return `${local.slice(0, 1)}***${domain}`
  return `${local.slice(0, 2)}***${local.slice(-2)}${domain}`
}

async function sendEmailMessage({ to, subject, text, html }) {
  const recipient = normalizeEmail(to)
  const maskedRecipient = maskEmail(recipient)
  const otpDeliveryMode = process.env.PATIENT_OTP_DELIVERY_MODE === 'live' ? 'live' : (process.env.NOTIFICATION_DELIVERY_MODE === 'live' ? 'live' : 'mock')
  const isDev = process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT
  const transporter = createSmtpTransporter()
  const fromName = String(process.env.SMTP_FROM_NAME || 'Careflow HMS').replace(/[\r\n<>]/g, '').trim()
  const fromAddr = String(process.env.SMTP_USER || '').trim()
  let sendMailCalled = false
  try {
    sendMailCalled = true
    const info = await transporter.sendMail({
      from: `${fromName} <${fromAddr}>`,
      to: recipient,
      subject: String(subject || 'Careflow HMS Notification').replace(/[\r\n]/g, ' ').slice(0, 200),
      text: String(text || ''),
      ...(html ? { html } : {}),
    })
    const accepted = Array.isArray(info?.accepted) ? info.accepted.length : 0
    const rejected = Array.isArray(info?.rejected) ? info.rejected.length : 0
    if (accepted === 0 || rejected > 0) {
      throw Object.assign(new Error('SMTP server rejected the recipient address'), { permanent: true })
    }
    if (isDev) {
      console.info('[smtp] Email accepted', {
        otpDeliveryMode,
        provider: 'smtp',
        envelopeFrom: maskEmail(info?.envelope?.from || fromAddr),
        envelopeTo: Array.isArray(info?.envelope?.to) ? info.envelope.to.map(maskEmail) : [maskedRecipient],
        recipient: maskedRecipient,
        sendMailCalled,
        smtpAccepted: true,
        accepted,
        rejected,
        messageId: info?.messageId || '',
        response: info?.response ? String(info.response).slice(0, 80) : '',
        failureReason: null,
      })
    }
    return {
      provider: 'smtp',
      id: info?.messageId || '',
      status: 'sent',
    }
  } catch (error) {
    const msg = String(error?.message || 'SMTP delivery failed')
    const permanent = error?.code === 'EAUTH' || error?.responseCode === 535 || error?.responseCode === 550
    const failureReason = safeFailure(msg)
    if (isDev) {
      console.error('[smtp] Email failed', {
        otpDeliveryMode,
        provider: 'smtp',
        recipient: maskedRecipient,
        sendMailCalled,
        smtpAccepted: false,
        messageId: '',
        failureReason,
      })
    }
    throw Object.assign(new Error(failureReason), { permanent })
  }
}

async function sendEmailOtp({ to, otp, hospitalName = 'Careflow HMS', language = 'en', expiryMinutes = 5 }) {
  const isHi = language === 'hi'
  const subject = isHi
    ? `${hospitalName} पोर्टल कोड`
    : `${hospitalName} Patient Portal Code`
  const text = isHi
    ? `नमस्ते,\n\n${hospitalName} रोगी पोर्टल के लिए आपका कोड ${otp} है। यह ${expiryMinutes} मिनट के लिए मान्य है।\n\nयदि आपने यह अनुरोध नहीं किया है, तो कृपया इस संदेश को अनदेखा करें।`
    : `Hello,\n\nYour ${hospitalName} Patient Portal access code is ${otp}. It is valid for ${expiryMinutes} minutes.\n\nIf you did not request this, please ignore this email.`
  return sendEmailMessage({ to, subject, text })
}

async function sendTransactionalEmail({ to, subject, text, hospitalName = 'Careflow HMS' }) {
  const safeHospital = escapeHtml(hospitalName)
  const paragraphs = String(text || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:#1e293b">${escapeHtml(line)}</p>`)
    .join('')
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;color:#1e293b">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
        <div style="background:#176c75;padding:16px 24px;color:#ffffff">
          <div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.9">Careflow HMS</div>
          <div style="font-size:18px;font-weight:700;margin-top:4px">${safeHospital}</div>
        </div>
        <div style="padding:24px">
          ${paragraphs || `<p style="margin:0;font-size:14px;line-height:1.65;color:#1e293b">${escapeHtml(text)}</p>`}
        </div>
        <div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">
          Sent securely by ${safeHospital} via Careflow HMS. Please do not reply to this automated message.
        </div>
      </div>
    </div>`
  return sendEmailMessage({ to, subject: subject || `${hospitalName} Notification`, text, html })
}

// Inactive optional MSG91 SMS adapter (retained for backward compatibility when explicitly enabled)
async function sendMsg91Flow({ mobile, templateId, variables = {}, senderId = '', dltTeId = '' }) {
  const authKey = process.env.MSG91_AUTH_KEY
  if (!authKey || !templateId) {
    throw Object.assign(new Error('MSG91 is not configured'), { permanent: true })
  }
  const recipient = { mobiles: normalizePhone(mobile), ...variables }
  const body = { template_id: templateId, realTimeResponse: '1', recipients: [recipient] }
  const effectiveSender = senderId || process.env.MSG91_SENDER_ID || ''
  if (effectiveSender) body.sender = effectiveSender
  const effectiveDlt = dltTeId || process.env.MSG91_DLT_TE_ID || ''
  if (effectiveDlt) body.DLT_TE_ID = effectiveDlt

  const response = await fetch('https://control.msg91.com/api/v5/flow', {
    method: 'POST',
    headers: { authkey: authKey, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload.hasError || payload.type === 'error') {
    throw Object.assign(new Error(safeFailure(payload.message || 'MSG91 delivery failed')), {
      permanent: isPermanentHttpError(response.status),
    })
  }
  return { provider: 'msg91', id: payload.request_id || payload.message_uuid || payload.message || '', status: 'sent' }
}

async function sendMsg91Otp({ mobile, templateId, otp, expiryMinutes = 5, senderId = '' }) {
  const authKey = process.env.MSG91_AUTH_KEY
  if (!authKey || !templateId) {
    throw Object.assign(new Error('MSG91 OTP is not configured'), { permanent: true })
  }
  const params = new URLSearchParams({
    template_id: String(templateId),
    mobile: normalizePhone(mobile),
    otp: String(otp),
    otp_length: String(String(otp).length || 6),
    otp_expiry: String(expiryMinutes),
    realTimeResponse: '1',
  })
  const effectiveSender = senderId || process.env.MSG91_SENDER_ID || ''
  if (effectiveSender) params.set('sender', effectiveSender)

  const response = await fetch(`https://control.msg91.com/api/v5/otp?${params.toString()}`, {
    method: 'POST',
    headers: { authkey: authKey, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ OTP: String(otp), VAR1: String(otp) }),
    signal: AbortSignal.timeout(8000),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload.hasError || payload.type === 'error') {
    throw Object.assign(new Error(safeFailure(payload.message || 'MSG91 OTP delivery failed')), {
      permanent: isPermanentHttpError(response.status),
    })
  }
  return { provider: 'msg91', id: payload.request_id || payload.message_uuid || payload.message || '', status: 'sent' }
}

async function sendMetaWhatsAppTemplate({ mobile, templateName, language = 'en', parameters = [], isAuthOtp = false, otpCode = '' }) {
  const token = process.env.META_WHATSAPP_TOKEN
  const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneNumberId || !templateName) {
    throw Object.assign(new Error('Meta WhatsApp is not configured with an approved template'), { permanent: true })
  }
  const components = []
  if (isAuthOtp) {
    components.push({ type: 'body', parameters: [{ type: 'text', text: String(otpCode) }] })
    components.push({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: String(otpCode) }],
    })
  } else if (parameters.length) {
    components.push({
      type: 'body',
      parameters: parameters.map((text) => ({ type: 'text', text: String(text ?? '') })),
    })
  }

  const graph = resolveGraphVersion()
  const response = await fetch(`https://graph.facebook.com/${graph}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: normalizePhone(mobile),
      type: 'template',
      template: {
        name: templateName,
        language: { code: language === 'hi' ? 'hi' : 'en' },
        ...(components.length ? { components } : {}),
      },
    }),
    signal: AbortSignal.timeout(8000),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw Object.assign(new Error(safeFailure(payload.error?.message || 'Meta WhatsApp delivery failed')), {
      permanent: isPermanentHttpError(response.status),
    })
  }
  return {
    provider: 'meta',
    id: payload.messages?.[0]?.id || '',
    status: 'sent',
  }
}

function isLiveEmailNotificationEnabled() {
  if (process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT) || process.env.HMS_DEMO_MODE === 'true') {
    return false
  }
  const liveFlag = process.env.EMAIL_NOTIFICATION_DELIVERY_MODE === 'live' || process.env.NOTIFICATION_DELIVERY_MODE === 'live'
  return liveFlag && Boolean(process.env.SMTP_USER && process.env.SMTP_APP_PASSWORD)
}

function getProviderCapabilities() {
  const mode = process.env.NOTIFICATION_DELIVERY_MODE === 'live' ? 'live' : 'mock'
  const emailMode = isLiveEmailNotificationEnabled() ? 'live' : 'mock'
  const otpMode = (
    process.env.NODE_ENV !== 'test' &&
    !process.env.NODE_TEST_CONTEXT &&
    (process.env.PATIENT_OTP_DELIVERY_MODE === 'live' || process.env.NOTIFICATION_DELIVERY_MODE === 'live')
  ) ? 'live' : 'mock'
  const emailConfigured = Boolean(process.env.SMTP_USER && process.env.SMTP_APP_PASSWORD)
  const metaConfigured = Boolean(process.env.META_WHATSAPP_TOKEN && process.env.META_WHATSAPP_PHONE_NUMBER_ID)
  const metaOtpConfigured = Boolean(metaConfigured && process.env.META_WHATSAPP_AUTH_TEMPLATE_NAME)
  return {
    mode,
    emailMode,
    otpMode,
    email: { configured: emailConfigured, otpConfigured: emailConfigured },
    meta: { configured: metaConfigured, otpConfigured: metaOtpConfigured, graphVersion: resolveGraphVersion() },
    msg91: { configured: false, otpConfigured: false, inactiveOptional: true },
  }
}

function mockSendResult(provider = 'mock') {
  return { provider, id: `mock_${crypto.randomUUID()}`, status: 'sent' }
}

module.exports = {
  normalizePhone,
  normalizeEmail,
  safeFailure,
  resolveGraphVersion,
  sendEmailMessage,
  sendEmailOtp,
  sendTransactionalEmail,
  sendMsg91Flow,
  sendMsg91Otp,
  sendMetaWhatsAppTemplate,
  getProviderCapabilities,
  isLiveEmailNotificationEnabled,
  mockSendResult,
}
