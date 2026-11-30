import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { formatDateTime, formatPercent, translate } from '../src/i18n/messages.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = 'http://127.0.0.1:5203'
const hospitalId = 'notification-localization-hospital'
const shots = path.join(root, 'test-results', 'phase8a', 'notification-management')
const text = {
  en: {
    title: 'Notifications', history: 'Notification history', loading: 'Loading notifications…', empty: 'No notifications yet. Configure a channel, consent, and an active template to queue messages.',
    error: 'Notifications could not be loaded', unknownError: 'Settings could not be loaded', queued: 'Queued', delivered: 'Delivered', failed: 'Failed', sent: 'Sent', processing: 'Processing', cancelled: 'Cancelled',
    booked: 'Appointment booked', results: 'Test results available', queueToast: 'Test notification queued (Queued)', provider: 'Provider credentials missing',
  },
  hi: {
    title: 'सूचनाएँ', history: 'सूचना इतिहास', loading: 'सूचनाएँ लोड हो रही हैं…', empty: 'अभी कोई सूचना नहीं है। संदेश कतार में रखने के लिए माध्यम, सहमति और सक्रिय टेम्पलेट सेट करें।',
    error: 'सूचनाएँ लोड नहीं हो सकीं', unknownError: 'सेटिंग लोड नहीं हो सकीं', queued: 'कतार में', delivered: 'डिलीवर हुआ', failed: 'असफल', sent: 'भेजा गया', processing: 'प्रक्रिया में', cancelled: 'रद्द',
    booked: 'अपॉइंटमेंट बुक हुई', results: 'जाँच के परिणाम उपलब्ध हैं', queueToast: 'परीक्षण सूचना कतार में है (कतार में)', provider: 'प्रदाता के क्रेडेंशियल उपलब्ध नहीं हैं',
  },
}

const eventTypes = [
  'appointment_booked', 'appointment_confirmed', 'appointment_rescheduled', 'appointment_cancelled', 'appointment_reminder', 'appointment_completed',
  'test_booking_confirmation', 'test_reminder', 'test_status_update', 'test_results_available', 'admission_confirmation', 'bed_allocation',
  'admission_status_update', 'discharge_status_update', 'discharge_completed', 'discharge_documents_available', 'payment_success', 'payment_failed',
  'refund_initiated', 'refund_completed', 'invoice_available', 'revisit_eligibility', 'revisit_confirmation',
]

const statusValues = ['queued', 'processing', 'sent', 'delivered', 'failed', 'cancelled']
const at = '2026-11-19T10:30:00.000Z'
const ids = ['650000000000000000000001', '650000000000000000000002', '650000000000000000000003', '650000000000000000000004', '650000000000000000000005', '650000000000000000000006']
const notificationRows = statusValues.map((status, index) => ({
  _id: ids[index], hospital: hospitalId, patient: { patientId: `SYNTHETIC-PATIENT-${index + 1}` }, channel: index % 2 ? 'whatsapp' : 'sms',
  eventType: eventTypes[index], status, createdAt: new Date(Date.parse(at) - index * 60_000).toISOString(), isTest: index === 0,
}))
notificationRows[0].eventType = 'appointment_booked'
notificationRows[1].eventType = 'test_results_available'
const detailRecord = {
  ...notificationRows[4],
  eventType: 'payment_failed',
  renderedText: 'Synthetic historical message body for visual verification.',
  failureReason: 'Synthetic provider delivery failure',
  attempts: [{ status: 'failed', at, failureReason: 'Synthetic provider delivery failure', provider: 'mock', providerReference: 'SYNTHETIC-REFERENCE' }],
}
const templates = [
  { _id: '660000000000000000000001', eventType: 'appointment_booked', channel: 'sms', language: 'en', body: 'Synthetic saved message for {{patientName}}.', variables: ['patientName'], essential: true, active: true, version: 2, whatsappTemplateName: '' },
  { _id: '660000000000000000000002', eventType: 'test_results_available', channel: 'whatsapp', language: 'hi', body: 'Synthetic Hindi variant for {{patientName}}.', variables: ['patientName'], essential: true, active: true, version: 1, whatsappTemplateName: 'synthetic_approved_template' },
]

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5203', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const startedAt = Date.now()
  while (Date.now() - startedAt < 20000) {
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('Notification Management browser test Vite startup timeout')
}

test('Notification Management localizes dashboard, details, templates, settings and safe mocked outcomes', { timeout: 300000 }, async () => {
  const server = await startServer()
  const browser = await chromium.launch({ headless: true })
  await fs.mkdir(shots, { recursive: true })
  try {
    for (const language of ['en', 'hi']) for (const mode of ['light', 'dark']) for (const width of [1440, 768, 390]) {
      const context = await browser.newContext({ viewport: { width, height: width < 500 ? 920 : 1080 } })
      await context.addInitScript(({ scope, lang, colorMode }) => {
        localStorage.setItem(`hms-customization:${scope}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', mode: colorMode, language: lang, defaultLanguage: 'en' }))
      }, { scope: hospitalId, lang: language, colorMode: mode })
      const page = await context.newPage()
      const pageErrors = []
      page.on('pageerror', error => pageErrors.push(error.message))
      let dashboardScenario = 'normal'
      let listScenario = 'normal'
      let detailScenario = 'normal'
      let templateScenario = 'normal'
      let settingsScenario = 'normal'
      let templateGateEnabled = false
      let settingsGateEnabled = false
      let releaseTemplate
      let releaseSettings
      let templateGateResolved = false
      let settingsGateResolved = false
      const templateGate = new Promise(resolve => { releaseTemplate = () => { templateGateResolved = true; resolve() } })
      const settingsGate = new Promise(resolve => { releaseSettings = () => { settingsGateResolved = true; resolve() } })
      let releaseDashboard
      let dashboardGateResolved = false
      const dashboardGate = new Promise(resolve => { releaseDashboard = () => { dashboardGateResolved = true; resolve() } })
      let testPosts = []
      let settingsPuts = []
      let templatePosts = []
      const templatePuts = []
      const statusPatches = []
      const apiRequests = []

      await page.route('**/api/v1/**', async route => {
        const request = route.request()
        const url = new URL(request.url())
        const endpoint = url.pathname.replace('/api/v1', '')
        const method = request.method()
        apiRequests.push(`${method} ${endpoint}`)
        const user = { id: 'notification-admin', name: 'Synthetic Notification Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Synthetic Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: ['notifications:view', 'notifications:manage'] }
        if (endpoint === '/auth/me') return route.fulfill(json({ success: true, data: { user } }))
        if (endpoint === `/hospitals/${hospitalId}/appearance` && method === 'GET') return route.fulfill(json({ success: true, data: { appearance: { theme: 'care-teal', layout: 'classic-sidebar', language }, defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'] } }))
        if (endpoint === '/dashboard/stats') return route.fulfill(json({ success: true, data: {} }))
        if (endpoint === '/notifications/dashboard' && method === 'GET') {
          if (!dashboardGateResolved) await dashboardGate
          if (dashboardScenario === 'error') return route.fulfill(json({ success: false, message: 'Sensitive notification provider stack trace 8812' }, 503))
          const data = dashboardScenario === 'empty' ? { total: 0, sent: 0, delivered: 0, failed: 0, pending: 0, deliveryRate: 0 } : { total: 6, sent: 1, delivered: 1, failed: 1, pending: 2, deliveryRate: 17 }
          return route.fulfill(json({ success: true, data }))
        }
        if (endpoint === '/notifications' && method === 'GET') {
          const notifications = listScenario === 'empty' ? [] : notificationRows
          return route.fulfill(json({ success: true, data: { notifications, pagination: { page: 1, limit: 25, total: notifications.length, pages: notifications.length ? 1 : 0 } } }))
        }
        if (endpoint === `/notifications/detail/${ids[4]}` && method === 'GET') {
          if (detailScenario === 'error') return route.fulfill(json({ success: false, message: 'Synthetic detail backend trace 5521' }, 503))
          return route.fulfill(json({ success: true, data: { notification: detailRecord } }))
        }
        if (endpoint === '/notifications/templates/list' && method === 'GET') {
          if (templateGateEnabled && !templateGateResolved) await templateGate
          if (templateScenario === 'error') return route.fulfill(json({ success: false, message: 'Synthetic templates backend trace 9912' }, 503))
          return route.fulfill(json({ success: true, data: { templates: templateScenario === 'empty' ? [] : templates } }))
        }
        if (endpoint === '/notifications/settings/current' && method === 'GET') {
          if (settingsGateEnabled && !settingsGateResolved) await settingsGate
          if (settingsScenario === 'error') return route.fulfill(json({ success: false, message: 'Synthetic credentials inspection trace 7781' }, 503))
          return route.fulfill(json({ success: true, data: { settings: { enabled: true, smsEnabled: true, whatsappEnabled: true, smsProvider: 'mock', whatsappProvider: 'mock', categories: { appointments: true, tests: true, admission: true, discharge: true, payments: true, revisits: true }, senderId: 'SYNTH', testRecipient: '+910000000000', defaultLanguage: 'hi', retryLimit: 3, appointmentReminderMinutes: 1440, testBookingReminderMinutes: 1440 }, providerStatus: { sms: 'mock', whatsapp: 'mock' } } }))
        }
        if (endpoint === '/notifications/test' && method === 'POST') {
          const body = request.postDataJSON()
          testPosts.push(body)
          return route.fulfill(json({ success: true, data: { notification: { _id: `synthetic-test-${testPosts.length}`, status: 'queued', isTest: true } } }, 201))
        }
        if (endpoint === '/notifications/settings/current' && method === 'PUT') {
          const body = request.postDataJSON()
          settingsPuts.push(body)
          if (settingsScenario === 'save-error') return route.fulfill(json({ success: false, message: 'Synthetic settings internal trace 1138' }, 503))
          return route.fulfill(json({ success: true, data: { settings: body } }))
        }
        if (endpoint === '/notifications/templates' && method === 'POST') {
          const body = request.postDataJSON()
          templatePosts.push(body)
          if (templateScenario === 'save-error') return route.fulfill(json({ success: false, message: 'Template text or variables are invalid' }, 400))
          return route.fulfill(json({ success: true, data: { template: { ...body, _id: 'synthetic-created-template', active: false, version: 1 } } }, 201))
        }
        if (endpoint.endsWith(`/notifications/templates/${templates[0]._id}`) && method === 'PUT') {
          templatePuts.push(request.postDataJSON())
          return route.fulfill(json({ success: true, data: { template: { ...request.postDataJSON(), _id: templates[0]._id, active: true, version: 3 } } }))
        }
        if (endpoint.endsWith(`/notifications/templates/${templates[0]._id}/active`) && method === 'PATCH') {
          statusPatches.push(request.postDataJSON())
          return route.fulfill(json({ success: true, data: { template: { _id: templates[0]._id, active: request.postDataJSON().active } } }))
        }
        return route.fulfill(json({ success: true, data: {}, items: [], total: 0 }))
      })

      await page.goto(`${base}/dashboard`)
      await page.getByRole('heading').first().waitFor({ timeout: 12000 })
      if (width < 600) await page.getByRole('button', { name: translate(language, 'Open navigation'), exact: true }).click()
      await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notifications'), exact: true }).click()
      const history = page.locator('.notify-page')
      await history.getByRole('heading', { name: text[language].title, level: 1 }).waitFor()
      const loading = history.getByRole('status')
      await page.waitForTimeout(500)
      if (!await loading.count()) {
        process.stdout.write(`Notification loading diagnostic (${language}, ${width}): ${await history.innerText()}\nAPI requests: ${apiRequests.join(' | ')}\n`)
        throw new Error('Rendered notification loading role is missing')
      }
      await loading.getByText(text[language].loading, { exact: true }).waitFor({ timeout: 3000 })
      await page.screenshot({ path: path.join(shots, `dashboard-loading-${language}-${mode}-${width}.png`), fullPage: true })
      releaseDashboard?.()
      await history.getByRole('columnheader', { name: translate(language, 'Status'), exact: true }).waitFor()
      await history.locator('.notify-table-wrap tbody tr').first().waitFor()
      assert.equal(translate(language, 'Notifications'), text[language].title, 'page title matches the selected language')
      assert.equal(await history.locator('.notify-stats article').nth(5).locator('strong').innerText(), formatPercent(17, language), 'delivery percentage uses shared locale formatter')
      const rows = history.locator('.notify-table-wrap tbody tr')
      assert.equal(await rows.count(), 6, 'all supported delivery statuses are rendered')
      assert.ok((await rows.first().locator('td').first().innerText()).includes('SYNTHETIC-PATIENT-1'), 'synthetic patient reference remains visible as stored data')
      const expectedStatus = text[language]
      for (let index = 0; index < statusValues.length; index += 1) {
        const label = expectedStatus[statusValues[index]]
        assert.notEqual(translate(language, statusValues[index]), statusValues[index], `${statusValues[index]} has a localized label`)
        assert.equal(await rows.nth(index).locator('.notify-status').innerText(), label, `${statusValues[index]} renders in ${language}`)
      }
      assert.equal(await rows.nth(0).locator('td').nth(1).innerText(), 'SMS', 'SMS channel label is preserved')
      assert.equal(await rows.nth(1).locator('td').nth(1).innerText(), 'WhatsApp', 'WhatsApp channel label is preserved')
      assert.equal(await rows.nth(0).locator('td').nth(2).innerText(), text[language].booked, 'known event category is localized')
      assert.equal(await rows.nth(1).locator('td').nth(2).innerText(), text[language].results, 'test-results event category is localized')
      assert.equal(await rows.nth(0).locator('td').nth(4).innerText(), formatDateTime(notificationRows[0].createdAt, language, 'Asia/Kolkata'), 'history timestamp respects selected language and hospital timezone')
      assert.equal(await page.locator('body').innerText().then(value => value.includes('+910000000000')), false, 'test phone number is never rendered')
      await page.screenshot({ path: path.join(shots, `dashboard-list-${language}-${mode}-${width}.png`), fullPage: true })

      await rows.nth(4).getByRole('button', { name: translate(language, 'Details'), exact: true }).click()
      const detail = page.locator('.notify-detail')
      await detail.waitFor()
      assert.ok(await detail.getByText(text[language].booked, { exact: true }).count() === 0, 'detail retains the actual event label for the selected record')
        assert.equal(await detail.locator('p').nth(0).innerText(), `${translate(language, 'payment_failed')} · ${text[language].failed} · SMS`)
      assert.equal(await detail.locator('p').nth(1).innerText(), detailRecord.renderedText, 'stored notification body remains unchanged')
      assert.equal((await page.locator('body').innerText()).includes('OTP'), false, 'no OTP value or OTP field appears in the rendered interface')
      await page.screenshot({ path: path.join(shots, `notification-detail-${language}-${mode}-${width}.png`), fullPage: true })
      if (width < 600) {
        const panel = await detail.evaluate(element => element.getBoundingClientRect().toJSON())
        assert.ok(panel.left >= 0 && panel.right <= width, 'notification detail remains inside the mobile viewport')
      }
      await detail.getByRole('button', { name: translate(language, 'Close'), exact: true }).click()

      if (width < 600) {
        const tableWrap = history.locator('.notify-table-wrap').first()
        const metrics = await tableWrap.evaluate(element => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }))
        assert.ok(metrics.scrollWidth > metrics.clientWidth, 'notification table fits in a horizontal scroller on mobile')
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'notification table does not create page-level horizontal overflow')
        await tableWrap.evaluate(element => { element.scrollLeft = element.scrollWidth })
        assert.ok(await tableWrap.evaluate(element => element.scrollLeft > 0), 'mobile notification table scrolls to the status/actions columns')
        await page.screenshot({ path: path.join(shots, `dashboard-table-scroll-${language}-${mode}-${width}.png`), fullPage: true })
        await tableWrap.evaluate(element => { element.scrollLeft = 0 })
      }

      dashboardScenario = 'empty'
      listScenario = 'empty'
      await history.getByRole('button', { name: translate(language, 'Refresh'), exact: true }).click()
      await history.getByText(text[language].empty, { exact: true }).waitFor()
      await page.screenshot({ path: path.join(shots, `dashboard-empty-${language}-${mode}-${width}.png`), fullPage: true })
      dashboardScenario = 'error'
      const errorResponse = page.waitForResponse(response => response.url().includes('/notifications/dashboard') && response.status() === 503)
      await history.getByRole('button', { name: translate(language, 'Refresh'), exact: true }).click()
      await errorResponse
      await page.waitForTimeout(400)
      await history.getByRole('alert').getByText(translate(language, 'Unable to refresh notifications'), { exact: true }).waitFor()
      assert.equal((await page.locator('body').innerText()).includes('Sensitive notification provider stack trace 8812'), false, 'unknown API detail is not exposed')
      await page.screenshot({ path: path.join(shots, `dashboard-error-${language}-${mode}-${width}.png`), fullPage: true })
      dashboardScenario = 'normal'
      listScenario = 'normal'

      if (width < 600) await page.getByRole('button', { name: translate(language, 'Open navigation'), exact: true }).click()
      await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notification Templates'), exact: true }).click()
      const templatePage = page.locator('.notify-page')
      await templatePage.getByRole('heading', { name: translate(language, 'Notification templates'), level: 1 }).waitFor()
      const templateRows = templatePage.locator('.notify-table-wrap tbody tr')
      await templateRows.first().waitFor()
      assert.equal(await templateRows.nth(0).locator('td').nth(0).innerText(), `${text[language].booked}\nSynthetic saved message for {{patientName}}.`, 'event label translates while stored template body is preserved')
      assert.equal(await templateRows.nth(1).locator('td').nth(1).innerText(), 'WhatsApp')
      assert.equal(await templateRows.nth(1).locator('td').nth(2).innerText(), translate(language, 'Hindi'))
      assert.equal(await templateRows.nth(1).locator('td').nth(4).innerText(), translate(language, 'Active'))
      const eventSelect = templatePage.locator('select').first()
      for (const eventType of eventTypes) {
        const optionText = await eventSelect.locator(`option[value="${eventType}"]`).innerText()
        assert.notEqual(optionText, eventType, `template event type ${eventType} is translated`)
      }
      await page.screenshot({ path: path.join(shots, `templates-list-${language}-${mode}-${width}.png`), fullPage: true })

      const firstTemplateRow = templateRows.nth(0)
      await firstTemplateRow.getByRole('button', { name: translate(language, 'Edit'), exact: true }).click()
      assert.equal(await templatePage.locator('textarea').inputValue(), templates[0].body, 'stored message body is not translated')
      await templatePage.getByRole('button', { name: translate(language, 'Cancel edit'), exact: true }).click()
      await firstTemplateRow.getByRole('button', { name: translate(language, 'Test'), exact: true }).click()
      await page.getByText(text[language].queueToast, { exact: true }).last().waitFor()
      await templateRows.nth(1).getByRole('button', { name: translate(language, 'Test'), exact: true }).click()
      await page.getByText(text[language].queueToast, { exact: true }).last().waitFor()
      assert.equal(testPosts.length, 2, 'both SMS and WhatsApp test actions send only their mocked API requests')
      assert.deepEqual(testPosts.map(item => item.channel), ['sms', 'whatsapp'])
      assert.ok(testPosts.every(item => templates.some(row => row._id === item.templateId)), 'test actions reference only synthetic active templates')
      assert.equal(apiRequests.some(request => request.includes('/otp')), false, 'no OTP endpoint was called')
      await page.screenshot({ path: path.join(shots, `templates-test-toast-${language}-${mode}-${width}.png`), fullPage: true })

      await templateRows.nth(0).getByRole('button', { name: translate(language, 'Edit'), exact: true }).click()
      await templatePage.locator('textarea').fill('Synthetic edited message for {{patientName}}.')
      const editResponse = page.waitForResponse(response => response.url().endsWith(`/notifications/templates/${templates[0]._id}`) && response.request().method() === 'PUT')
      await templatePage.getByRole('button', { name: translate(language, 'Save template'), exact: true }).click()
      await editResponse
      assert.equal(templatePuts.length, 1, 'editing an existing template uses the existing API')
      assert.equal(templatePuts[0].body, 'Synthetic edited message for {{patientName}}.')
      const statusResponse = page.waitForResponse(response => response.url().endsWith(`/notifications/templates/${templates[0]._id}/active`) && response.request().method() === 'PATCH')
      await templateRows.nth(0).getByRole('button', { name: translate(language, 'Disable'), exact: true }).click()
      await statusResponse
      assert.deepEqual(statusPatches, [{ active: false }], 'template activation toggle preserves the existing status API')

      assert.equal(await templatePage.locator('textarea').inputValue(), blankTemplateBody(), 'template editor resets to the existing default message content')
      await templatePage.locator('textarea').fill('Synthetic new template body for {{patientName}}.')
      const createResponse = page.waitForResponse(response => response.url().endsWith('/notifications/templates') && response.request().method() === 'POST')
      await templatePage.getByRole('button', { name: translate(language, 'Save template'), exact: true }).click()
      await createResponse
      await page.getByText(translate(language, 'Template saved as a new version'), { exact: true }).last().waitFor()
      assert.equal(templatePosts.length, 1)
      assert.equal(templatePosts[0].body, 'Synthetic new template body for {{patientName}}.')
      assert.deepEqual(templatePosts[0].variables, ['patientName', 'doctorName', 'appointmentDate', 'appointmentTime'])
      await page.screenshot({ path: path.join(shots, `templates-success-${language}-${mode}-${width}.png`), fullPage: true })

      if (width < 600) await page.getByRole('button', { name: translate(language, 'Open navigation'), exact: true }).click()
      await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notification Settings'), exact: true }).click()
      const settingsPage = page.locator('.notify-page')
      await settingsPage.getByRole('heading', { name: translate(language, 'Notification settings'), level: 1 }).waitFor()
      await settingsPage.locator('.notify-provider').waitFor()
      assert.equal(await settingsPage.locator('.notify-provider').innerText(), `MSG91: ${translate(language, 'Mock')} · Meta: ${translate(language, 'Mock')}. ${translate(language, 'Credentials are server-side only; live sending is disabled unless server environment is explicitly configured.')}`)
      await page.screenshot({ path: path.join(shots, `settings-${language}-${mode}-${width}.png`), fullPage: true })
      const saveSettings = settingsPage.getByRole('button', { name: translate(language, 'Save settings'), exact: true })
      await saveSettings.click()
      await page.getByText(translate(language, 'Notification settings saved'), { exact: true }).waitFor()
      assert.equal(settingsPuts.length, 1)
      assert.equal(settingsPuts[0].smsProvider, 'mock', 'settings test keeps SMS provider in mock mode')
      assert.equal(settingsPuts[0].whatsappProvider, 'mock', 'settings test keeps WhatsApp provider in mock mode')
      assert.equal(settingsPuts[0].testRecipient, '+910000000000', 'synthetic test recipient remains mock-only')
      if (language === 'hi' && mode === 'dark' && width === 390) {
        settingsScenario = 'save-error'
        await saveSettings.click()
        await page.getByText(translate(language, 'Settings could not be saved'), { exact: true }).waitFor()
        assert.equal((await page.locator('body').innerText()).includes('Synthetic settings internal trace 1138'), false)
        await page.screenshot({ path: path.join(shots, 'settings-error-hi-dark-390.png'), fullPage: true })
      }

      if (language === 'en' && mode === 'light' && width === 1440) {
        templateGateEnabled = true
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notification Templates'), exact: true }).click()
        const templateLoading = page.locator('.notify-page').getByRole('status')
        await templateLoading.getByText(translate(language, 'Loading templates…'), { exact: true }).waitFor()
        await page.screenshot({ path: path.join(shots, 'templates-loading-en-light-1440.png'), fullPage: true })
        releaseTemplate()
        await page.locator('.notify-page').getByRole('heading', { name: translate(language, 'Templates'), level: 2 }).waitFor()
        templateScenario = 'empty'
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notifications'), exact: true }).click()
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notification Templates'), exact: true }).click()
        const emptyTemplatePage = page.locator('.notify-page')
        await emptyTemplatePage.getByText(translate(language, 'No templates configured.'), { exact: true }).waitFor()
        await page.screenshot({ path: path.join(shots, 'templates-empty-en-light-1440.png'), fullPage: true })
        templateScenario = 'error'
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notifications'), exact: true }).click()
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notification Templates'), exact: true }).click()
        await page.locator('.notify-page').getByRole('alert').getByText(translate(language, 'Templates could not be loaded'), { exact: true }).waitFor()
        assert.equal((await page.locator('body').innerText()).includes('Synthetic templates backend trace 9912'), false)
        await page.screenshot({ path: path.join(shots, 'templates-error-en-light-1440.png'), fullPage: true })

        settingsGateEnabled = true
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notification Settings'), exact: true }).click()
        const settingsLoading = page.locator('.notify-page').getByRole('status')
        await settingsLoading.getByText(translate(language, 'Loading notification settings…'), { exact: true }).waitFor()
        await page.screenshot({ path: path.join(shots, 'settings-loading-en-light-1440.png'), fullPage: true })
        releaseSettings()
        await page.locator('.notify-page').locator('.notify-provider').waitFor()
        settingsScenario = 'error'
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notifications'), exact: true }).click()
        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notification Settings'), exact: true }).click()
        await page.locator('.notify-page').getByRole('alert').getByText(translate(language, 'Settings could not be loaded'), { exact: true }).waitFor()
        assert.equal((await page.locator('body').innerText()).includes('Synthetic credentials inspection trace 7781'), false)
        await page.screenshot({ path: path.join(shots, 'settings-load-error-en-light-1440.png'), fullPage: true })

        await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Notifications'), exact: true }).click()
        detailScenario = 'error'
        await page.locator('.notify-table-wrap tbody tr').nth(4).getByRole('button', { name: translate(language, 'Details'), exact: true }).click()
        await page.getByText(translate(language, 'Notification details unavailable'), { exact: true }).waitFor()
        assert.equal((await page.locator('body').innerText()).includes('Synthetic detail backend trace 5521'), false)
        await page.screenshot({ path: path.join(shots, 'notification-detail-error-en-light-1440.png'), fullPage: true })
      }

      if (width < 600) {
        const settingsPanel = settingsPage.locator('.notify-form').boundingBox()
        const bounds = await settingsPanel
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, 'settings form stays within mobile viewport')
      }
      assert.deepEqual(pageErrors, [], 'Notification Management rendered without browser exceptions')
      await context.close()
    }
  } finally {
    await browser.close()
    server.kill()
  }
})

function blankTemplateBody() {
  return 'Hello {{patientName}}, your appointment with {{doctorName}} is on {{appointmentDate}} at {{appointmentTime}}.'
}
