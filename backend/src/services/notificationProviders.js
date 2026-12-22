const crypto = require('node:crypto')
const nodemailer = require('nodemailer')
const { reserveEmailQuota, getEmailQuotaSnapshot } = require('../models/EmailQuotaUsage')
const { decryptSecret } = require('../utils/secretCrypto')

function normalizePhone(value, countryCode = '+91') {
  const raw = String(value || '').trim()
  const digits = raw.replace(/\D/g, '')
  if (!digits) throw new Error('Recipient phone is invalid')
  if (raw.startsWith('+') && digits.length >= 8 && digits.length <= 15) return digits
  if (digits.length === 10) {
    const cc = String(countryCode || '91').replace(/\D/g, '') || '91'
    return `${cc}${digits}`
  }
  if (digits.length >= 11 && digits.length <= 15) return digits
  throw new Error('Recipient phone is invalid')
}

function normalizeE164Phone(value, countryCode = '+91') {
  return `+${normalizePhone(value, countryCode)}`
}

function isValidE164Phone(value, countryCode = '+91') {
  try {
    normalizePhone(value, countryCode)
    return true
  } catch {
    return false
  }
}

function maskPhone(value) {
  const digits = String(value || '').replace(/\D/g, '')
  if (!digits) return '—'
  if (digits.length <= 4) return `***${digits}`
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`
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

const gmailTokenCache = {
  accessToken: '',
  expiresAtMs: 0,
}

const emailDiag = {
  provider: 'smtp',
  authenticated: false,
  providerAccepted: false,
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastFailureCategory: null,
  lastFailureReason: null,
}

function getMissingGmailApiVars(env = process.env) {
  const missing = []
  if (!String(env.GMAIL_CLIENT_ID || '').trim()) missing.push('GMAIL_CLIENT_ID')
  if (!String(env.GMAIL_CLIENT_SECRET || '').trim()) missing.push('GMAIL_CLIENT_SECRET')
  if (!String(env.GMAIL_REFRESH_TOKEN || '').trim()) missing.push('GMAIL_REFRESH_TOKEN')
  if (!String(env.GMAIL_SENDER_EMAIL || env.SMTP_USER || '').trim()) missing.push('GMAIL_SENDER_EMAIL')
  return missing
}

function hasGmailApiCreds(env = process.env) {
  return getMissingGmailApiVars(env).length === 0
}

function hasSmtpCreds(env = process.env) {
  return Boolean(String(env.SMTP_USER || '').trim() && String(env.SMTP_APP_PASSWORD || '').trim())
}

function getResendConfig(env = process.env) {
  const apiKey = String(env.RESEND_API_KEY || '').trim()
  const fromEmail = String(env.RESEND_FROM_EMAIL || 'noreply@notify.digiskyit.com').trim().toLowerCase()
  const fromName = String(env.RESEND_FROM_NAME || env.SMTP_FROM_NAME || 'Careflow HMS').replace(/[\r\n<>"]/g, '').trim()
  const replyTo = String(env.RESEND_REPLY_TO || '').trim().toLowerCase()
  const webhookSecret = String(env.RESEND_WEBHOOK_SECRET || '').trim()
  const timeoutMs = Math.max(2000, Math.min(30000, Number(env.RESEND_TIMEOUT_MS) || 8000))
  const senderDomain = fromEmail.includes('@') ? fromEmail.split('@')[1] : ''
  return { apiKey, fromEmail, fromName, replyTo, webhookSecret, timeoutMs, senderDomain }
}

function hasResendCreds(env = process.env) {
  const cfg = getResendConfig(env)
  return Boolean(cfg.apiKey && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.fromEmail))
}

function resolveEmailProvider(env = process.env) {
  const explicit = String(env.EMAIL_PROVIDER || '').trim().toLowerCase()
  if (explicit === 'resend') return 'resend'
  if (['gmail_api', 'gmail-api', 'gmail'].includes(explicit)) return 'gmail_api'
  if (explicit === 'smtp') return 'smtp'
  if (hasResendCreds(env)) return 'resend'
  if (hasGmailApiCreds(env)) return 'gmail_api'
  // Render blocks outbound SMTP ports 25/465/587; never silently fall back to SMTP on cloud runtime
  if (env.RENDER === 'true' || env.HMS_CLOUD_RUNTIME === 'true') return 'gmail_api'
  return 'smtp'
}

function isEmailProviderConfigured(env = process.env) {
  const provider = resolveEmailProvider(env)
  if (provider === 'resend') return hasResendCreds(env)
  return provider === 'gmail_api' ? hasGmailApiCreds(env) : hasSmtpCreds(env)
}

function classifyEmailFailure(error, status = null) {
  const code = String(error?.code || '').toUpperCase()
  const msg = String(error?.message || '').toLowerCase()
  if (error?.failureCategory) return error.failureCategory
  if (msg.includes('not configured') || msg.includes('missing')) return 'missing_env'
  if (
    code === 'ETIMEDOUT' ||
    code === 'ESOCKET' ||
    code === 'ECONNREFUSED' ||
    code === 'EHOSTUNREACH' ||
    error?.name === 'TimeoutError' ||
    error?.name === 'AbortError' ||
    msg.includes('timed out') ||
    msg.includes('timeout')
  ) {
    return 'connection_timeout'
  }
  if (
    msg.includes('insufficient authentication scopes') ||
    msg.includes('insufficient_scope') ||
    msg.includes('access_token_scope_insufficient') ||
    msg.includes('insufficient permission')
  ) {
    return 'insufficient_scope'
  }
  if (
    msg.includes('send as') ||
    msg.includes('sender') ||
    msg.includes('delegation denied') ||
    msg.includes('failed precondition')
  ) {
    return 'sender_unauthorized'
  }
  if (
    code === 'EAUTH' ||
    error?.responseCode === 535 ||
    status === 401 ||
    msg.includes('invalid_grant') ||
    msg.includes('invalid_client') ||
    msg.includes('unauthorized') ||
    msg.includes('authentication failed')
  ) {
    return 'invalid_credentials'
  }
  return 'provider_rejected'
}

function createSmtpTransporter() {
  const user = String(process.env.SMTP_USER || '').trim()
  const pass = String(process.env.SMTP_APP_PASSWORD || '').trim()
  if (!user || !pass) {
    throw Object.assign(new Error('SMTP email is not configured'), { permanent: true, failureCategory: 'missing_env' })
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

function encodeMimeHeader(value) {
  const clean = String(value || '').replace(/[\r\n]/g, ' ').trim()
  return /[^\x20-\x7E]/.test(clean)
    ? `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`
    : clean
}

function buildRawMimeMessage({ fromName, fromAddr, to, subject, text, html }) {
  const safeName = String(fromName || 'Careflow HMS').replace(/[\r\n<>"]/g, '').trim()
  const headers = [
    `From: ${safeName} <${fromAddr}>`,
    `To: ${to}`,
    `Subject: ${encodeMimeHeader(subject)}`,
    'MIME-Version: 1.0',
  ]
  if (html) {
    const boundary = `cf_${crypto.randomUUID().replace(/-/g, '')}`
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)
    return [
      ...headers,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(String(text || ''), 'utf8').toString('base64'),
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(String(html), 'utf8').toString('base64'),
      `--${boundary}--`,
      '',
    ].join('\r\n')
  }
  headers.push('Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64')
  return [...headers, '', Buffer.from(String(text || ''), 'utf8').toString('base64'), ''].join('\r\n')
}

async function getGmailAccessToken({ fetchImpl = fetch, env = process.env, forceRefresh = false } = {}) {
  const missing = getMissingGmailApiVars(env).filter((k) => k !== 'GMAIL_SENDER_EMAIL')
  if (missing.length) {
    console.error('[gmail_api] stage=config_check failed', { missingVars: missing })
    throw Object.assign(new Error(`Gmail API OAuth credentials missing: ${missing.join(', ')}`), {
      permanent: true,
      failureCategory: 'missing_env',
      stage: 'config_check',
    })
  }
  const clientId = String(env.GMAIL_CLIENT_ID || '').trim()
  const clientSecret = String(env.GMAIL_CLIENT_SECRET || '').trim()
  const refreshToken = String(env.GMAIL_REFRESH_TOKEN || '').trim()
  if (!forceRefresh && gmailTokenCache.accessToken && Date.now() < gmailTokenCache.expiresAtMs - 60_000) {
    return gmailTokenCache.accessToken
  }
  let response
  try {
    response = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
      signal: AbortSignal.timeout(8000),
    })
  } catch (networkErr) {
    const category = classifyEmailFailure(networkErr)
    console.error('[gmail_api] stage=oauth_token_refresh network_error', { failureCategory: category, reason: safeFailure(networkErr?.message) })
    throw Object.assign(new Error(safeFailure(networkErr?.message || 'OAuth token request timed out')), {
      permanent: false,
      failureCategory: category,
      stage: 'oauth_token_refresh',
    })
  }
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || !payload.access_token) {
    const oauthErr = payload.error || ''
    const errMsg = payload.error_description || payload.error || `OAuth token refresh failed (${response.status})`
    const category = classifyEmailFailure({ message: `${oauthErr} ${errMsg}` }, response.status)
    console.error('[gmail_api] stage=oauth_token_refresh failed', {
      httpStatus: response.status,
      oauthError: safeFailure(oauthErr),
      failureCategory: category,
    })
    throw Object.assign(new Error(safeFailure(errMsg)), {
      permanent: category === 'invalid_credentials' || isPermanentHttpError(response.status),
      failureCategory: category,
      stage: 'oauth_token_refresh',
    })
  }
  const expiresInSec = Math.max(60, Number(payload.expires_in) || 3600)
  gmailTokenCache.accessToken = payload.access_token
  gmailTokenCache.expiresAtMs = Date.now() + expiresInSec * 1000
  emailDiag.authenticated = true
  return payload.access_token
}

async function sendViaGmailApi({ to, subject, text, html, fetchImpl = fetch, env = process.env }) {
  const fromAddr = String(env.GMAIL_SENDER_EMAIL || env.SMTP_USER || '').trim()
  if (!fromAddr) {
    console.error('[gmail_api] stage=config_check failed', { missingVars: ['GMAIL_SENDER_EMAIL'] })
    throw Object.assign(new Error('GMAIL_SENDER_EMAIL is not configured'), {
      permanent: true,
      failureCategory: 'missing_env',
      stage: 'config_check',
    })
  }
  const fromName = String(env.SMTP_FROM_NAME || 'Careflow HMS').replace(/[\r\n<>]/g, '').trim()
  const accessToken = await getGmailAccessToken({ fetchImpl, env })
  const rawMime = buildRawMimeMessage({ fromName, fromAddr, to, subject, text, html })
  const raw = Buffer.from(rawMime, 'utf8').toString('base64url')

  let response
  try {
    response = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(8000),
    })
  } catch (networkErr) {
    const category = classifyEmailFailure(networkErr)
    console.error('[gmail_api] stage=gmail_api_send network_error', { failureCategory: category, reason: safeFailure(networkErr?.message) })
    throw Object.assign(new Error(safeFailure(networkErr?.message || 'Gmail API send timed out')), {
      permanent: false,
      failureCategory: category,
      stage: 'gmail_api_send',
    })
  }
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401) {
      gmailTokenCache.accessToken = ''
      gmailTokenCache.expiresAtMs = 0
    }
    const apiReason = payload.error?.errors?.[0]?.reason || payload.error?.status || ''
    const errMsg = payload.error?.message || `Gmail API send failed (${response.status})`
    const category = classifyEmailFailure({ message: `${apiReason} ${errMsg}` }, response.status)
    console.error('[gmail_api] stage=gmail_api_send failed', {
      httpStatus: response.status,
      apiReason: safeFailure(apiReason),
      failureCategory: category,
    })
    throw Object.assign(new Error(safeFailure(errMsg)), {
      permanent: isPermanentHttpError(response.status),
      failureCategory: category,
      stage: 'gmail_api_send',
    })
  }
  return {
    provider: 'gmail_api',
    id: payload.id || '',
    status: 'sent',
  }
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

async function sendViaResend({
  to,
  subject,
  text,
  html,
  idempotencyKey = '',
  replyTo = '',
  tags = [],
  headers = {},
  fetchImpl = fetch,
  env = process.env,
}) {
  const cfg = getResendConfig(env)
  if (!cfg.apiKey) {
    throw Object.assign(new Error('Resend API key is not configured'), {
      permanent: true,
      failureCategory: 'missing_env',
      stage: 'config_check',
    })
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.fromEmail)) {
    throw Object.assign(new Error('RESEND_FROM_EMAIL is invalid'), {
      permanent: true,
      failureCategory: 'missing_env',
      stage: 'config_check',
    })
  }
  const recipient = normalizeEmail(to)
  const effectiveReplyTo = replyTo || cfg.replyTo
  const reqHeaders = {
    Authorization: `Bearer ${cfg.apiKey}`,
    'Content-Type': 'application/json',
  }
  if (idempotencyKey) {
    reqHeaders['Idempotency-Key'] = String(idempotencyKey).slice(0, 256)
  }

  let response
  try {
    response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({
        from: `${cfg.fromName} <${cfg.fromEmail}>`,
        to: [recipient],
        subject: String(subject || 'Careflow HMS Notification').replace(/[\r\n]/g, ' ').slice(0, 200),
        text: String(text || ''),
        ...(html ? { html: String(html) } : {}),
        ...(effectiveReplyTo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveReplyTo) ? { reply_to: effectiveReplyTo } : {}),
        ...(Array.isArray(tags) && tags.length ? { tags: tags.slice(0, 5) } : {}),
        ...(headers && Object.keys(headers).length ? { headers } : {}),
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    })
  } catch (networkErr) {
    const category = classifyEmailFailure(networkErr)
    throw Object.assign(new Error(safeFailure(networkErr?.message || 'Resend API request timed out')), {
      permanent: false,
      failureCategory: category,
      stage: 'resend_send',
    })
  }

  const payload = await response.json().catch(() => ({}))
  if (!response.ok || !payload.id) {
    const errMsg = payload.message || payload.error?.message || `Resend API failed (${response.status})`
    const rateLimited = response.status === 429
    const retryAfterSec = Number(response.headers?.get?.('retry-after')) || 0
    const category = rateLimited
      ? 'rate_limited'
      : (response.status === 401 || response.status === 403)
        ? 'invalid_credentials'
        : classifyEmailFailure({ message: errMsg }, response.status)
    throw Object.assign(new Error(safeFailure(errMsg)), {
      permanent: !rateLimited && isPermanentHttpError(response.status),
      rateLimited,
      retryAfterSec,
      failureCategory: category,
      stage: 'resend_send',
    })
  }

  return {
    provider: 'resend',
    id: String(payload.id),
    status: 'sent',
  }
}

async function sendEmailMessage({
  to,
  subject,
  text,
  html,
  idempotencyKey = '',
  priority = 'normal',
  replyTo = '',
  tags = [],
  fetchImpl = fetch,
  env = process.env,
}) {
  const recipient = normalizeEmail(to)
  const maskedRecipient = maskEmail(recipient)
  const otpDeliveryMode = env.PATIENT_OTP_DELIVERY_MODE === 'live' ? 'live' : (env.NOTIFICATION_DELIVERY_MODE === 'live' ? 'live' : 'mock')
  const isDev = env.NODE_ENV !== 'production' && env.NODE_ENV !== 'test' && !env.NODE_TEST_CONTEXT
  const provider = resolveEmailProvider(env)
  emailDiag.provider = provider
  emailDiag.lastAttemptAt = new Date().toISOString()

  try {
    if (provider === 'resend') {
      const quota = await reserveEmailQuota({ provider: 'resend', priority, env })
      if (!quota.allowed) {
        throw Object.assign(new Error(quota.reason || 'Email quota exceeded'), {
          permanent: false,
          rateLimited: true,
          retryAfterSec: 3600,
          failureCategory: 'quota_exceeded',
        })
      }
      const result = await sendViaResend({
        to: recipient,
        subject,
        text,
        html,
        idempotencyKey,
        replyTo,
        tags,
        fetchImpl,
        env,
      })
      emailDiag.authenticated = true
      emailDiag.providerAccepted = true
      emailDiag.lastSuccessAt = new Date().toISOString()
      emailDiag.lastFailureCategory = null
      emailDiag.lastFailureReason = null
      if (isDev) {
        console.info('[resend] Email accepted', { otpDeliveryMode, provider: 'resend', recipient: maskedRecipient, id: result.id })
      }
      return result
    }

    if (provider === 'gmail_api') {
      const result = await sendViaGmailApi({
        to: recipient,
        subject: String(subject || 'Careflow HMS Notification').replace(/[\r\n]/g, ' ').slice(0, 200),
        text: String(text || ''),
        html,
        fetchImpl,
        env,
      })
      emailDiag.authenticated = true
      emailDiag.providerAccepted = true
      emailDiag.lastSuccessAt = new Date().toISOString()
      emailDiag.lastFailureCategory = null
      emailDiag.lastFailureReason = null
      if (isDev) {
        console.info('[gmail_api] Email accepted', { otpDeliveryMode, provider: 'gmail_api', recipient: maskedRecipient, id: result.id })
      }
      return result
    }

    const transporter = createSmtpTransporter()
    const fromName = String(env.SMTP_FROM_NAME || 'Careflow HMS').replace(/[\r\n<>]/g, '').trim()
    const fromAddr = String(env.SMTP_USER || '').trim()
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
      throw Object.assign(new Error('SMTP server rejected the recipient address'), { permanent: true, failureCategory: 'provider_rejected' })
    }
    emailDiag.authenticated = true
    emailDiag.providerAccepted = true
    emailDiag.lastSuccessAt = new Date().toISOString()
    emailDiag.lastFailureCategory = null
    emailDiag.lastFailureReason = null
    if (isDev) {
      console.info('[smtp] Email accepted', {
        otpDeliveryMode,
        provider: 'smtp',
        recipient: maskedRecipient,
        accepted,
        rejected,
        messageId: info?.messageId || '',
      })
    }
    return {
      provider: 'smtp',
      id: info?.messageId || '',
      status: 'sent',
    }
  } catch (error) {
    const failureCategory = classifyEmailFailure(error)
    const permanent = Boolean(error?.permanent) || failureCategory === 'invalid_credentials' || failureCategory === 'missing_env' || error?.responseCode === 550
    const failureReason = safeFailure(error?.message || `${provider} delivery failed`)
    emailDiag.lastFailureAt = new Date().toISOString()
    emailDiag.lastFailureCategory = failureCategory
    emailDiag.lastFailureReason = failureReason
    if (failureCategory === 'invalid_credentials') emailDiag.authenticated = false
    console.error(`[${provider}] Email delivery failed`, {
      otpDeliveryMode,
      provider,
      recipient: maskedRecipient,
      failureCategory,
      failureReason,
    })
    throw Object.assign(new Error(failureReason), {
      permanent,
      rateLimited: Boolean(error?.rateLimited),
      retryAfterSec: Number(error?.retryAfterSec) || 0,
      failureCategory,
    })
  }
}

function buildCareflowEmailHtml({
  hospitalName = 'Careflow HMS',
  logoUrl = '',
  subject = 'Careflow HMS Notification',
  text = '',
  language = 'en',
  actionUrl = '',
  actionLabel = '',
}) {
  const safeHospital = escapeHtml(hospitalName)
  const safeSubject = escapeHtml(subject)
  const safeLogo = /^https:\/\/[^\s"'<>]+$/i.test(String(logoUrl || '')) ? escapeHtml(logoUrl) : ''
  const safeAction = /^https:\/\/[^\s"'<>]+$/i.test(String(actionUrl || '')) ? escapeHtml(actionUrl) : ''
  const isHi = language === 'hi'
  const ctaText = escapeHtml(actionLabel || (isHi ? 'Careflow पोर्टल खोलें' : 'Open Careflow Portal'))
  const paragraphs = String(text || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.65;color:#1e293b">${escapeHtml(line)}</p>`)
    .join('')

  return `<!doctype html>
<html lang="${isHi ? 'hi' : 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F8F7F4;font-family:'Plus Jakarta Sans',Inter,Arial,sans-serif;color:#0B1525">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F8F7F4;padding:28px 16px">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:#FFFFFF;border:1px solid rgba(11,21,37,0.1);border-radius:16px;overflow:hidden">
          <tr>
            <td style="background:#0B1525;padding:22px 26px;color:#F8F7F4;border-bottom:3px solid #087F8C">
              ${safeLogo ? `<img src="${safeLogo}" alt="${safeHospital}" style="max-height:34px;max-width:160px;margin-bottom:8px;display:block;border-radius:6px">` : ''}
              <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#DCECE8">Careflow HMS</div>
              <div style="font-size:20px;font-weight:700;margin-top:4px;color:#FFFFFF">${safeHospital}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 26px">
              <div style="font-size:13px;font-weight:700;color:#087F8C;margin-bottom:14px">${safeSubject}</div>
              ${paragraphs || `<p style="margin:0;font-size:15px;line-height:1.65;color:#1e293b">${escapeHtml(text)}</p>`}
              ${safeAction ? `<div style="margin-top:22px"><a href="${safeAction}" style="display:inline-block;background:#087F8C;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;padding:12px 22px;border-radius:999px">${ctaText}</a></div>` : ''}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 26px;background:#F8F7F4;border-top:1px solid rgba(11,21,37,0.08);font-size:12px;line-height:1.5;color:#475569">
              ${isHi
                ? `${safeHospital} की ओर से Careflow HMS द्वारा सुरक्षित रूप से भेजा गया। कृपया इस स्वचालित संदेश का उत्तर न दें।`
                : `Sent securely on behalf of ${safeHospital} via Careflow HMS. Please do not reply to this automated transactional message.`}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

async function sendEmailOtp({ to, otp, hospitalName = 'Careflow HMS', language = 'en', expiryMinutes = 5, idempotencyKey = '' }) {
  const isHi = language === 'hi'
  const subject = isHi
    ? `${hospitalName} पोर्टल कोड`
    : `${hospitalName} Patient Portal Code`
  const text = isHi
    ? `नमस्ते,\n\n${hospitalName} रोगी पोर्टल के लिए आपका कोड ${otp} है। यह ${expiryMinutes} मिनट के लिए मान्य है।\n\nयदि आपने यह अनुरोध नहीं किया है, तो कृपया इस संदेश को अनदेखा करें।`
    : `Hello,\n\nYour ${hospitalName} Patient Portal access code is ${otp}. It is valid for ${expiryMinutes} minutes.\n\nIf you did not request this, please ignore this email.`
  const html = buildCareflowEmailHtml({ hospitalName, subject, text, language })
  return sendEmailMessage({ to, subject, text, html, idempotencyKey, priority: 'critical' })
}

async function sendTransactionalEmail({
  to,
  subject,
  text,
  hospitalName = 'Careflow HMS',
  logoUrl = '',
  language = 'en',
  actionUrl = '',
  actionLabel = '',
  idempotencyKey = '',
  priority = 'normal',
  fetchImpl = fetch,
  env = process.env,
}) {
  const effectiveSubject = subject || `${hospitalName} Notification`
  const html = buildCareflowEmailHtml({ hospitalName, logoUrl, subject: effectiveSubject, text, language, actionUrl, actionLabel })
  return sendEmailMessage({ to, subject: effectiveSubject, text, html, idempotencyKey, priority, fetchImpl, env })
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

function getWhatsAppConfig(env = process.env) {
  const accessToken = String(env.WHATSAPP_ACCESS_TOKEN || env.META_WHATSAPP_TOKEN || '').trim()
  const phoneNumberId = String(env.WHATSAPP_PHONE_NUMBER_ID || env.META_WHATSAPP_PHONE_NUMBER_ID || '').trim()
  const businessAccountId = String(env.WHATSAPP_BUSINESS_ACCOUNT_ID || env.META_WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim()
  const webhookVerifyToken = String(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || env.META_WEBHOOK_VERIFY_TOKEN || '').trim()
  const appSecret = String(env.META_APP_SECRET || '').trim()
  const authTemplateName = String(env.META_WHATSAPP_AUTH_TEMPLATE_NAME || '').trim()
  const enabledFlag = env.WHATSAPP_ENABLED !== 'false'
  const configured = Boolean(accessToken && phoneNumberId && enabledFlag)
  return {
    accessToken,
    phoneNumberId,
    businessAccountId,
    webhookVerifyToken,
    appSecret,
    authTemplateName,
    enabledFlag,
    configured,
    graphVersion: resolveGraphVersion(),
  }
}

function isLiveWhatsAppEnabled(env = process.env) {
  if (env.NODE_ENV === 'test' || Boolean(env.NODE_TEST_CONTEXT) || env.HMS_DEMO_MODE === 'true') {
    return false
  }
  if (String(env.WHATSAPP_LIVE_ENABLED || '').trim().toLowerCase() !== 'true') {
    return false
  }
  const cfg = getWhatsAppConfig(env)
  const liveFlag = env.WHATSAPP_DELIVERY_MODE === 'live' || env.NOTIFICATION_DELIVERY_MODE === 'live'
  return Boolean(liveFlag && cfg.configured)
}

function resolveHospitalWhatsAppConfig(hospital, env = process.env) {
  const wb = hospital?.settings?.notifications?.whatsappBusiness || {}
  const connectionStatus = String(wb.connectionStatus || 'disconnected')
  const metaVerified = Boolean(wb.metaVerified)
  const phoneNumberId = String(wb.phoneNumberId || '').trim()
  const wabaId = String(wb.wabaId || '').trim()
  const businessPhoneNumber = String(wb.businessPhoneNumber || '').trim()
  const displayName = String(wb.displayName || '').trim()
  let accessToken = ''
  if (wb.encryptedAccessToken) {
    try {
      accessToken = decryptSecret(wb.encryptedAccessToken, env)
    } catch {
      accessToken = ''
    }
  }
  const configured = Boolean(
    connectionStatus === 'connected' &&
    metaVerified &&
    phoneNumberId &&
    wabaId &&
    accessToken
  )
  return {
    configured,
    connectionStatus,
    metaVerified,
    phoneNumberId,
    businessAccountId: wabaId,
    businessPhoneNumber,
    displayName,
    accessToken,
    liveApproved: Boolean(wb.liveApproved),
    templateApprovalStatus: wb.templateApprovalStatus || 'not_submitted',
    graphVersion: resolveGraphVersion(),
  }
}

function isHospitalLiveWhatsAppEnabled(hospital, env = process.env) {
  if (env.NODE_ENV === 'test' || Boolean(env.NODE_TEST_CONTEXT) || env.HMS_DEMO_MODE === 'true') {
    return false
  }
  if (String(env.WHATSAPP_LIVE_ENABLED || '').trim().toLowerCase() !== 'true') {
    return false
  }
  const liveFlag = env.WHATSAPP_DELIVERY_MODE === 'live' || env.NOTIFICATION_DELIVERY_MODE === 'live'
  if (!liveFlag) return false
  const cfg = resolveHospitalWhatsAppConfig(hospital, env)
  return Boolean(cfg.configured && cfg.metaVerified && cfg.liveApproved)
}

async function verifyHospitalWhatsAppWithMeta({ wabaId, phoneNumberId, businessPhoneNumber, accessToken }) {
  const graphVersion = resolveGraphVersion()
  const headers = { Authorization: `Bearer ${accessToken}` }
  const phoneRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name`,
    { headers, signal: AbortSignal.timeout(8000) }
  )
  const phonePayload = await phoneRes.json().catch(() => ({}))
  if (!phoneRes.ok || String(phonePayload.id || '') !== String(phoneNumberId)) {
    throw new Error(safeFailure(phonePayload.error?.message || 'Meta could not verify Phone Number ID ownership or token'))
  }
  const expectedDigits = String(businessPhoneNumber || '').replace(/\D/g, '')
  const metaDigits = String(phonePayload.display_phone_number || '').replace(/\D/g, '')
  if (expectedDigits && metaDigits && expectedDigits !== metaDigits) {
    throw new Error('Meta phone number does not match the configured hospital WhatsApp number')
  }
  const wabaRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(wabaId)}/phone_numbers?fields=id,display_phone_number`,
    { headers, signal: AbortSignal.timeout(8000) }
  )
  const wabaPayload = await wabaRes.json().catch(() => ({}))
  const owned = Array.isArray(wabaPayload.data) && wabaPayload.data.some((p) => String(p.id || '') === String(phoneNumberId))
  if (!wabaRes.ok || !owned) {
    throw new Error(safeFailure(wabaPayload.error?.message || 'Phone Number ID does not belong to the specified WhatsApp Business Account ID'))
  }
  return {
    verified: true,
    verifiedName: String(phonePayload.verified_name || ''),
    displayPhoneNumber: String(phonePayload.display_phone_number || ''),
  }
}

async function uploadMetaWhatsAppMedia({ buffer, mimeType, filename, whatsappConfig = null }) {
  const cfg = whatsappConfig || getWhatsAppConfig()
  if (!cfg.configured) {
    throw Object.assign(new Error('Meta WhatsApp is not configured'), { permanent: true })
  }
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw Object.assign(new Error('Document buffer is empty'), { permanent: true })
  }
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', mimeType || 'application/pdf')
  form.append('file', new Blob([buffer], { type: mimeType || 'application/pdf' }), filename || 'document.pdf')

  const response = await fetch(`https://graph.facebook.com/${cfg.graphVersion}/${encodeURIComponent(cfg.phoneNumberId)}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.accessToken}` },
    body: form,
    signal: AbortSignal.timeout(12000),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || !payload.id) {
    const rateLimited = response.status === 429
    const retryAfterSec = Number(response.headers?.get('retry-after')) || 0
    throw Object.assign(new Error(safeFailure(payload.error?.message || 'Meta media upload failed')), {
      permanent: isPermanentHttpError(response.status),
      rateLimited,
      retryAfterSec,
    })
  }
  return { mediaId: String(payload.id) }
}

async function sendMetaWhatsAppTemplate({
  mobile,
  templateName,
  language = 'en',
  parameters = [],
  headerDocument = null,
  headerImage = null,
  buttonUrlParam = '',
  isAuthOtp = false,
  otpCode = '',
  whatsappConfig = null,
}) {
  const cfg = whatsappConfig || getWhatsAppConfig()
  if (!cfg.configured || !templateName) {
    throw Object.assign(new Error('Meta WhatsApp is not configured with an approved template'), { permanent: true })
  }
  const components = []
  if (headerDocument?.id) {
    components.push({
      type: 'header',
      parameters: [{
        type: 'document',
        document: {
          id: String(headerDocument.id),
          ...(headerDocument.filename ? { filename: String(headerDocument.filename).slice(0, 120) } : {}),
        },
      }],
    })
  } else if (headerImage?.id) {
    components.push({
      type: 'header',
      parameters: [{ type: 'image', image: { id: String(headerImage.id) } }],
    })
  }

  if (isAuthOtp) {
    components.push({ type: 'body', parameters: [{ type: 'text', text: String(otpCode) }] })
    components.push({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: String(otpCode) }],
    })
  } else {
    if (parameters.length) {
      components.push({
        type: 'body',
        parameters: parameters.map((text) => ({ type: 'text', text: String(text ?? '') })),
      })
    }
    if (buttonUrlParam) {
      components.push({
        type: 'button',
        sub_type: 'url',
        index: '0',
        parameters: [{ type: 'text', text: String(buttonUrlParam) }],
      })
    }
  }

  const response = await fetch(`https://graph.facebook.com/${cfg.graphVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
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
    const rateLimited = response.status === 429
    const retryAfterSec = Number(response.headers?.get('retry-after')) || 0
    throw Object.assign(new Error(safeFailure(payload.error?.message || 'Meta WhatsApp delivery failed')), {
      permanent: isPermanentHttpError(response.status),
      rateLimited,
      retryAfterSec,
    })
  }
  return {
    provider: 'meta',
    id: payload.messages?.[0]?.id || '',
    status: 'sent',
  }
}

async function sendMetaWhatsAppText({ mobile, text, whatsappConfig = null }) {
  const cfg = whatsappConfig || getWhatsAppConfig()
  if (!cfg.configured) {
    throw Object.assign(new Error('Meta WhatsApp is not configured'), { permanent: true })
  }
  const response = await fetch(`https://graph.facebook.com/${cfg.graphVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizePhone(mobile),
      type: 'text',
      text: { preview_url: false, body: String(text || '').slice(0, 1024) },
    }),
    signal: AbortSignal.timeout(8000),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const rateLimited = response.status === 429
    const retryAfterSec = Number(response.headers?.get('retry-after')) || 0
    throw Object.assign(new Error(safeFailure(payload.error?.message || 'Meta WhatsApp text delivery failed')), {
      permanent: isPermanentHttpError(response.status),
      rateLimited,
      retryAfterSec,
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
  return liveFlag && isEmailProviderConfigured()
}

function getEmailProviderDiagnostics(env = process.env) {
  const provider = resolveEmailProvider(env)
  const configured = isEmailProviderConfigured(env)
  const resendCfg = getResendConfig(env)
  return {
    provider,
    configured,
    authenticated: emailDiag.authenticated,
    providerAccepted: emailDiag.providerAccepted,
    senderDomain: provider === 'resend' ? resendCfg.senderDomain : '',
    fromEmail: provider === 'resend' ? resendCfg.fromEmail : '',
    webhookConfigured: provider === 'resend' ? Boolean(resendCfg.webhookSecret) : false,
    lastAttemptAt: emailDiag.lastAttemptAt,
    lastSuccessAt: emailDiag.lastSuccessAt,
    lastFailureAt: emailDiag.lastFailureAt,
    lastFailureCategory: emailDiag.lastFailureCategory,
    lastFailureReason: emailDiag.lastFailureReason,
  }
}

function getProviderCapabilities() {
  const mode = process.env.NOTIFICATION_DELIVERY_MODE === 'live' ? 'live' : 'mock'
  const emailMode = isLiveEmailNotificationEnabled() ? 'live' : 'mock'
  const otpMode = (
    process.env.NODE_ENV !== 'test' &&
    !process.env.NODE_TEST_CONTEXT &&
    (process.env.PATIENT_OTP_DELIVERY_MODE === 'live' || process.env.NOTIFICATION_DELIVERY_MODE === 'live')
  ) ? 'live' : 'mock'
  const emailConfigured = isEmailProviderConfigured()
  const resendCfg = getResendConfig()
  const waCfg = getWhatsAppConfig()
  const metaConfigured = waCfg.configured
  const metaOtpConfigured = Boolean(metaConfigured && waCfg.authTemplateName)
  return {
    mode,
    emailMode,
    whatsappMode: isLiveWhatsAppEnabled() ? 'live' : 'mock',
    otpMode,
    email: {
      configured: emailConfigured,
      otpConfigured: emailConfigured,
      provider: resolveEmailProvider(),
      senderDomain: resendCfg.senderDomain,
      fromEmail: resendCfg.fromEmail,
      webhookConfigured: Boolean(resendCfg.webhookSecret),
    },
    meta: {
      configured: metaConfigured,
      otpConfigured: metaOtpConfigured,
      businessAccountConfigured: Boolean(waCfg.businessAccountId),
      webhookConfigured: Boolean(waCfg.webhookVerifyToken && waCfg.appSecret),
      graphVersion: waCfg.graphVersion,
    },
    msg91: { configured: false, otpConfigured: false, inactiveOptional: true },
  }
}

function mockSendResult(provider = 'mock') {
  return { provider, id: `mock_${crypto.randomUUID()}`, status: 'sent' }
}

module.exports = {
  normalizePhone,
  normalizeE164Phone,
  isValidE164Phone,
  maskPhone,
  normalizeEmail,
  safeFailure,
  resolveGraphVersion,
  getWhatsAppConfig,
  resolveHospitalWhatsAppConfig,
  isLiveWhatsAppEnabled,
  isHospitalLiveWhatsAppEnabled,
  verifyHospitalWhatsAppWithMeta,
  uploadMetaWhatsAppMedia,
  resolveEmailProvider,
  hasResendCreds,
  getResendConfig,
  sendViaResend,
  getEmailQuotaSnapshot,
  isEmailProviderConfigured,
  classifyEmailFailure,
  getGmailAccessToken,
  buildRawMimeMessage,
  sendViaGmailApi,
  getEmailProviderDiagnostics,
  sendEmailMessage,
  sendEmailOtp,
  sendTransactionalEmail,
  sendEmail: sendTransactionalEmail,
  sendMsg91Flow,
  sendMsg91Otp,
  sendMetaWhatsAppTemplate,
  sendMetaWhatsAppText,
  getProviderCapabilities,
  isLiveEmailNotificationEnabled,
  mockSendResult,
}
