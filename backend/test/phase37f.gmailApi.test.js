const test = require('node:test')
const assert = require('node:assert/strict')

const {
  resolveEmailProvider,
  isEmailProviderConfigured,
  classifyEmailFailure,
  getGmailAccessToken,
  buildRawMimeMessage,
  sendViaGmailApi,
  getEmailProviderDiagnostics,
  getProviderCapabilities,
} = require('../src/services/notificationProviders')

const GMAIL_ENV = {
  EMAIL_PROVIDER: 'gmail_api',
  GMAIL_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
  GMAIL_CLIENT_SECRET: 'test-client-secret',
  GMAIL_REFRESH_TOKEN: 'test-refresh-token',
  GMAIL_SENDER_EMAIL: 'sender@careflow.example',
  SMTP_FROM_NAME: 'Careflow HMS',
}

test('Phase 37F: resolveEmailProvider and isEmailProviderConfigured support gmail_api and smtp', () => {
  assert.equal(resolveEmailProvider({ EMAIL_PROVIDER: 'gmail_api' }), 'gmail_api')
  assert.equal(resolveEmailProvider({ EMAIL_PROVIDER: 'smtp' }), 'smtp')
  assert.equal(resolveEmailProvider(GMAIL_ENV), 'gmail_api')
  assert.equal(isEmailProviderConfigured(GMAIL_ENV), true)
  assert.equal(isEmailProviderConfigured({ EMAIL_PROVIDER: 'gmail_api' }), false)
  assert.equal(isEmailProviderConfigured({ EMAIL_PROVIDER: 'smtp', SMTP_USER: 'a@b.com', SMTP_APP_PASSWORD: 'app' }), true)
})

test('Phase 37F: classifyEmailFailure distinguishes timeout, credentials, missing env, and rejection', () => {
  assert.equal(classifyEmailFailure({ message: 'SMTP email is not configured' }), 'missing_env')
  assert.equal(classifyEmailFailure({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' }), 'connection_timeout')
  assert.equal(classifyEmailFailure({ name: 'TimeoutError', message: 'The operation timed out' }), 'connection_timeout')
  assert.equal(classifyEmailFailure({ message: 'invalid_grant' }, 400), 'invalid_credentials')
  assert.equal(classifyEmailFailure({ code: 'EAUTH', responseCode: 535, message: 'Invalid login' }), 'invalid_credentials')
  assert.equal(classifyEmailFailure({ message: 'Daily user sending quota exceeded' }, 403), 'provider_rejected')
})

test('Phase 37F: buildRawMimeMessage encodes Hindi subject and multipart MIME cleanly', () => {
  const mime = buildRawMimeMessage({
    fromName: 'Careflow HMS',
    fromAddr: 'sender@careflow.example',
    to: 'patient@careflow.example',
    subject: 'सिटी हॉस्पिटल पोर्टल कोड',
    text: 'Your code is 123456',
    html: '<p>Your code is <b>123456</b></p>',
  })
  assert.ok(mime.includes('From: Careflow HMS <sender@careflow.example>'))
  assert.ok(mime.includes('To: patient@careflow.example'))
  assert.ok(mime.includes('Subject: =?UTF-8?B?'))
  assert.ok(mime.includes('multipart/alternative'))
})

test('Phase 37F: sendViaGmailApi refreshes OAuth token and sends via Gmail REST API over HTTPS', async () => {
  const calls = []
  const mockFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body })
    if (url.includes('oauth2.googleapis.com/token')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'ya29.mock-access-token', expires_in: 3600 }),
      }
    }
    if (url.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'gmail_msg_123' }),
      }
    }
    throw new Error(`Unexpected URL: ${url}`)
  }

  const res = await sendViaGmailApi({
    to: 'patient@careflow.example',
    subject: 'Test OTP',
    text: 'Your code is 654321',
    fetchImpl: mockFetch,
    env: GMAIL_ENV,
  })

  assert.equal(res.provider, 'gmail_api')
  assert.equal(res.id, 'gmail_msg_123')
  assert.equal(res.status, 'sent')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token')
  assert.ok(calls[0].body.includes('grant_type=refresh_token'))
  assert.equal(calls[1].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
  assert.equal(calls[1].headers.Authorization, 'Bearer ya29.mock-access-token')
  const sentPayload = JSON.parse(calls[1].body)
  assert.ok(sentPayload.raw)
})

test('Phase 37F: diagnostics and capabilities never expose secrets', () => {
  const diag = getEmailProviderDiagnostics(GMAIL_ENV)
  assert.equal(diag.provider, 'gmail_api')
  assert.equal(diag.configured, true)
  const serialized = JSON.stringify(diag)
  assert.equal(serialized.includes('test-client-secret'), false)
  assert.equal(serialized.includes('test-refresh-token'), false)

  const caps = getProviderCapabilities()
  assert.ok(['smtp', 'gmail_api'].includes(caps.email.provider))
})

test('Phase 37F: prevents SMTP fallback on Render and diagnoses invalid_grant / insufficient_scope per stage', async () => {
  assert.equal(resolveEmailProvider({ RENDER: 'true' }), 'gmail_api')

  await assert.rejects(
    () => getGmailAccessToken({
      env: GMAIL_ENV,
      forceRefresh: true,
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }),
      }),
    }),
    (err) => err.failureCategory === 'invalid_credentials' && err.stage === 'oauth_token_refresh'
  )

  await assert.rejects(
    () => sendViaGmailApi({
      to: 'patient@careflow.example',
      subject: 'Test',
      text: 'Test',
      env: GMAIL_ENV,
      fetchImpl: async (url) => {
        if (url.includes('oauth2.googleapis.com/token')) {
          return { ok: true, status: 200, json: async () => ({ access_token: 'ya29.fresh', expires_in: 3600 }) }
        }
        return {
          ok: false,
          status: 403,
          json: async () => ({ error: { message: 'Request had insufficient authentication scopes.', errors: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }),
        }
      },
    }),
    (err) => err.failureCategory === 'insufficient_scope' && err.stage === 'gmail_api_send'
  )
})

