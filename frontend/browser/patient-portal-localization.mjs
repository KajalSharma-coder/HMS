import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { getPortalMessages } from '../src/i18n/portal.js'
import { translate } from '../src/i18n/messages.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const shots = path.join(root, 'test-results', 'phase8a')
const base = 'http://127.0.0.1:5193'
let theme = 'care-teal'
let withPayments = false
const payments = [
  { paymentId: 'PAY-987', description: 'Admission advance', amountPaise: 150000, status: 'captured', serviceType: 'admission', serviceReference: 'ADM-260010', invoice: { _id: 'INV-987' } },
  { paymentId: 'PAY-988', description: 'Follow-up charge', amountPaise: 50000, status: 'pending', serviceType: 'revisit', serviceReference: 'REV-260011' },
]
const appointments = [{ _id: 'appt-row-1', appointmentId: 'APT-260021', appointmentDate: '2026-12-01T00:00:00.000Z', slotStart: '10:30', tokenNumber: 12, bookingStatus: 'confirmed', paymentStatus: 'pending', doctor: { fullName: 'Dr. Test', specialization: 'Cardiology', consultationFees: 750 }, department: { name: 'Heart Care' } }]
function response(data, status = 200) { return { status, contentType: 'application/json', body: JSON.stringify({ success: status < 400, ...(status < 400 ? { data } : { message: data }) }) } }
async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5193', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const start = Date.now()
  while (Date.now() - start < 20000) {
    if (server.exitCode !== null) throw new Error(`Vite exited with ${server.exitCode}`)
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {}
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  server.kill()
  throw new Error('Timed out waiting for Patient Portal localization Vite server on port 5193')
}
async function checkResponsive(page, label) {
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 })
    const metrics = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, flow: document.querySelector('.portal-flow')?.getBoundingClientRect().toJSON() }))
    assert.ok(metrics.scroll <= width + 1, `${label} portal overflows at ${width}px: ${metrics.scroll}/${width}`)
    assert.ok(metrics.flow && metrics.flow.left >= 0 && metrics.flow.right <= width + 1, `${label} history card is clipped at ${width}px: ${JSON.stringify(metrics.flow)}`)
  }
}

test('Patient Portal history and communication preferences render and persist in English and Hindi across themes and viewports', { timeout: 300000 }, async () => {
  await fs.mkdir(shots, { recursive: true })
  const server = await startServer()
  let browser
  try {
    const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    const executablePath = await fs.stat(process.env.CHROME_PATH || chrome).then(() => process.env.CHROME_PATH || chrome).catch(() => fs.stat(edge).then(() => edge).catch(() => undefined))
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })

    for (const selectedTheme of ['care-teal', 'midnight']) {
      theme = selectedTheme
      withPayments = false
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
      await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
      let savedPreferences = { sms: false, whatsapp: false, language: 'en', categories: { appointments: false, tests: false, admission: false, discharge: false, payments: false, revisits: false } }
      let notificationRows = []
      let preferenceLoadScenario = 'normal'
      let preferenceSaveScenario = 'normal'
      let holdPreferenceLoad = false
      let releasePreferenceLoad
      let markPreferenceRequestStarted
      const preferenceGate = new Promise(resolve => { releasePreferenceLoad = resolve })
      const preferenceRequestStarted = new Promise(resolve => { markPreferenceRequestStarted = resolve })
      await context.route('**/api/v1/**', async route => {
        const req = route.request(); const url = new URL(req.url()); const endpoint = url.pathname.replace('/api/v1', '')
        if (endpoint === '/public/hospitals/clinic-demo') return route.fulfill(response({ hospital: { name: 'Test Hospital', defaultLanguage: 'en', today: '2026-11-18', lastBookingDate: '2027-02-16', theme, primaryColor: '#176c75', secondaryColor: '#56b6a5', currency: 'INR', timezone: 'Asia/Kolkata' } }))
        if (endpoint === '/public/hospitals/clinic-demo/departments') return route.fulfill(response({ departments: [] }))
        if (endpoint === '/public/hospitals/clinic-demo/doctors') return route.fulfill(response({ doctors: [] }))
        if (endpoint === '/public/hospitals/clinic-demo/patient-access' && req.method() === 'POST') return route.fulfill(response({ challengeId: 'portal-otp' }))
        if (endpoint === '/public/hospitals/clinic-demo/patient-otp/verify' && req.method() === 'POST') return route.fulfill(response({ accessToken: 'portal-access-token', patientId: 'PT-1001' }))
        if (endpoint === '/public/hospitals/clinic-demo/rooms') return route.fulfill(response({ categories: [{ category: 'general_ward', minimumDailyCharge: 1500, availableBeds: 1 }] }))
        if (endpoint === '/public/hospitals/clinic-demo/portal-patient') return route.fulfill(response({ patient: { patientId: 'PT-1001', fullName: 'Portal Patient', age: 30, gender: 'female', mobile: '9999999999' } }))
        if (endpoint === '/public/hospitals/clinic-demo/admission-requests' && req.method() === 'POST') return route.fulfill(response({ admissionId: 'ADM-260010' }, 201))
        if (endpoint === '/public/hospitals/clinic-demo/my-admissions') return route.fulfill(response({ admissions: [] }))
        if (endpoint === '/public/hospitals/clinic-demo/my-discharges') return route.fulfill(response({ discharges: [] }))
        if (endpoint === '/public/hospitals/clinic-demo/my-test-bookings') return route.fulfill(response({ bookings: [] }))
        if (endpoint === '/public/hospitals/clinic-demo/my-revisits') return route.fulfill(response({ revisits: [] }))
        if (endpoint === '/public/hospitals/clinic-demo/my-appointments') return route.fulfill(response({ appointments }))
        if (endpoint === '/accounts/portal/clinic-demo/history') return route.fulfill(response({ payments: withPayments ? payments : [] }))
        if (endpoint === '/notifications/portal/clinic-demo/preferences' && req.method() === 'GET') {
          markPreferenceRequestStarted()
          if (holdPreferenceLoad) await preferenceGate
          if (preferenceLoadScenario === 'error') return route.fulfill(response('Synthetic preferences service trace', 503))
          return route.fulfill(response({ preferences: savedPreferences }))
        }
        if (endpoint === '/notifications/portal/clinic-demo/preferences' && req.method() === 'PUT') {
          if (preferenceSaveScenario === 'error') return route.fulfill(response('Synthetic preferences save trace', 503))
          savedPreferences = req.postDataJSON()
          return route.fulfill(response({ preferences: savedPreferences }))
        }
        if (endpoint === '/notifications/portal/clinic-demo/history') return route.fulfill(response({ notifications: notificationRows }))
        return route.fulfill(response({}))
      })

      const page = await context.newPage()
      page.setDefaultTimeout(7000)
      const pageErrors = []
      page.on('pageerror', error => pageErrors.push(error.message))
      await page.goto(`${base}/portal/clinic-demo`)
      await page.getByRole('heading', { name: 'Care starts here' }).waitFor()
      await page.getByRole('button', { name: /Patient admission/ }).click()
      await page.getByLabel('Patient ID').fill('PT-1001')
      await page.getByLabel('Registered mobile').fill('9999999999')
      await page.getByLabel('Age').fill('30')
      await page.getByRole('button', { name: 'Verify details' }).click()
      await page.getByLabel('One-time code').fill('123456')
      await page.getByRole('button', { name: 'Verify code' }).click()
      await page.getByRole('heading', { name: 'Request admission' }).waitFor()
      await page.getByText('Portal Patient', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Patient services' }).click()
      await page.getByRole('button', { name: /Discharge/ }).click()
      await page.getByRole('heading', { name: 'My hospital requests' }).waitFor()
      assert.equal(await page.getByRole('heading', { name: 'Payment history', exact: true }).count(), 1, `${selectedTheme}: English payment heading`)
      assert.ok(await page.getByText('No records to show yet.', { exact: true }).count() >= 4, `${selectedTheme}: English empty states render in patient history`)
      await page.screenshot({ path: path.join(shots, `patient-portal-${selectedTheme}-en-1440.png`), fullPage: true })

      await page.getByRole('button', { name: 'हिन्दी', exact: true }).click()
      await page.getByRole('heading', { name: 'भुगतान का इतिहास', exact: true }).waitFor()
      assert.ok(await page.getByText('अभी दिखाने के लिए कोई रिकॉर्ड नहीं है।', { exact: true }).count() >= 4, `${selectedTheme}: Hindi empty states render in patient history`)
      await page.screenshot({ path: path.join(shots, `patient-portal-${selectedTheme}-hi-1440.png`), fullPage: true })
      await checkResponsive(page, `${selectedTheme}/Hindi`)
      await page.screenshot({ path: path.join(shots, `patient-portal-${selectedTheme}-hi-390.png`), fullPage: true })
      await page.setViewportSize({ width: 768, height: 1000 })
      await page.screenshot({ path: path.join(shots, `patient-portal-${selectedTheme}-hi-768.png`), fullPage: true })

      withPayments = true
      await page.getByRole('button', { name: 'मरीज़ सेवाएँ', exact: true }).click()
      await page.getByRole('button', { name: /डिस्चार्ज/ }).click()
      await page.getByRole('heading', { name: 'भुगतान का इतिहास', exact: true }).waitFor()
      await page.getByText('PAY-987', { exact: false }).waitFor()
      await page.getByText('APT-260021', { exact: false }).waitFor()
      const appointmentCards = await page.locator('.portal-ticket').allInnerTexts()
      assert.ok(appointmentCards.some(text => text.includes('APT-260021') && text.includes('Dr. Test') && text.includes('परामर्श शुल्क') && text.includes('₹')), `appointment history shows doctor, booking ID, and consultation fee: ${JSON.stringify(appointmentCards)}`)
      const history = await page.locator('.portal-history-row').allInnerTexts()
      assert.ok(history.some(text => text.includes('PAY-987') && text.includes('Admission advance')), 'payment ID and stored description remain unchanged')
      assert.ok(history.some(text => text.includes('PAY-987') && text.includes('प्राप्त')), 'captured payment status is localized')
      assert.equal(await page.getByRole('button', { name: 'रसीद', exact: true }).count(), 1, 'receipt action is localized')
      assert.equal(await page.getByRole('button', { name: 'भुगतान फिर से करें', exact: true }).count(), 1, 'retry action is localized')
      await page.getByRole('button', { name: 'English', exact: true }).click()
      await page.getByRole('heading', { name: 'Payment history', exact: true }).waitFor()
      assert.ok((await page.locator('.portal-history-row').allInnerTexts()).some(text => text.includes('PAY-987') && text.includes('Admission advance')), 'English populated payment history preserves business data')

      const en = getPortalMessages('en')
      const hi = getPortalMessages('hi')
      await page.getByRole('button', { name: en.services, exact: true }).click()
      holdPreferenceLoad = true
      await page.getByRole('button', { name: en.communicationPreferences, exact: true }).click()
      await preferenceRequestStarted
      await page.getByRole('status').getByText(en.loadingPreferences, { exact: true }).waitFor()
      await page.screenshot({ path: path.join(shots, `communication-preferences-loading-${selectedTheme}-en-1440.png`), fullPage: true })
      releasePreferenceLoad()
      holdPreferenceLoad = false
      await page.getByRole('heading', { name: en.communicationPreferences, exact: true }).waitFor()
      await page.getByText(en.noNotifications, { exact: true }).waitFor()
      assert.equal(await page.getByLabel(en.smsNotifications).isChecked(), false)
      assert.equal(await page.getByLabel(en.whatsappNotifications).isChecked(), false)
      assert.equal(await page.getByLabel(en.language).inputValue(), 'en')
      await page.screenshot({ path: path.join(shots, `communication-preferences-empty-${selectedTheme}-en-1440.png`), fullPage: true })

      if (selectedTheme === 'care-teal') {
        await page.getByRole('button', { name: en.backToMyCare, exact: true }).click()
        await page.getByRole('button', { name: en.services, exact: true }).click()
        preferenceLoadScenario = 'error'
        await page.getByRole('button', { name: en.communicationPreferences, exact: true }).click()
        await page.getByRole('alert').getByText(en.preferencesLoadFailed, { exact: true }).waitFor()
        assert.equal((await page.locator('body').innerText()).includes('Synthetic preferences service trace'), false)
        await page.screenshot({ path: path.join(shots, 'communication-preferences-load-error-care-teal-en-1440.png'), fullPage: true })
        preferenceLoadScenario = 'normal'
        await page.getByRole('button', { name: en.backToMyCare, exact: true }).click()
        await page.getByRole('button', { name: en.services, exact: true }).click()
        await page.getByRole('button', { name: en.communicationPreferences, exact: true }).click()
        await page.getByRole('heading', { name: en.communicationPreferences, exact: true }).waitFor()
      }

      await page.getByLabel(en.smsNotifications).check()
      await page.getByLabel(en.whatsappNotifications).check()
      await page.getByLabel(en.language).selectOption('hi')
      await page.getByLabel(en.appointmentUpdates).check()
      await page.getByLabel(en.paymentUpdates).check()
      preferenceSaveScenario = 'error'
      await page.getByRole('button', { name: en.savePreferences, exact: true }).click()
      await page.getByRole('alert').getByText(en.preferencesSaveFailed, { exact: true }).waitFor()
      assert.equal(savedPreferences.sms, false, 'failed save leaves the persisted preference record unchanged')
      assert.equal((await page.locator('.portal-flow').innerText()).includes('Synthetic preferences save trace'), false, 'provider/API error details are not exposed')
      await page.screenshot({ path: path.join(shots, `communication-preferences-save-error-${selectedTheme}-en-1440.png`), fullPage: true })
      preferenceSaveScenario = 'normal'
      await page.getByRole('button', { name: en.savePreferences, exact: true }).click()
      await page.getByRole('status').getByText(en.preferencesSaved, { exact: true }).waitFor()
      assert.deepEqual(savedPreferences, { sms: true, whatsapp: true, language: 'hi', categories: { appointments: true, tests: false, admission: false, discharge: false, payments: true, revisits: false } })

      notificationRows = [
        { _id: 'synthetic-notification-1', eventType: 'appointment_booked', channel: 'sms', status: 'delivered', renderedText: 'Synthetic patient-authored message content' },
        { _id: 'synthetic-notification-2', eventType: 'test_results_available', channel: 'whatsapp', status: 'failed', renderedText: 'Synthetic patient-authored message content' },
      ]
      await page.getByRole('button', { name: en.backToMyCare, exact: true }).click()
      await page.getByRole('button', { name: en.services, exact: true }).click()
      await page.getByRole('button', { name: en.communicationPreferences, exact: true }).click()
      await page.getByText(translate('en', 'appointment_booked'), { exact: false }).waitFor()
      const enHistory = await page.locator('.portal-history-row').allInnerTexts()
      assert.ok(enHistory.some(row => row.includes('Appointment booked') && row.includes('SMS') && row.includes('Delivered')))
      assert.ok(enHistory.some(row => row.includes('Test results available') && row.includes('WhatsApp') && row.includes('Failed')))
      assert.equal((await page.locator('.portal-flow').innerText()).includes('Synthetic patient-authored message content'), false, 'actual notification content is not rendered')
      await page.screenshot({ path: path.join(shots, `communication-preferences-history-${selectedTheme}-en-1440.png`), fullPage: true })

      await page.locator('.portal-header .portal-language').click()
      await page.getByRole('heading', { name: hi.communicationPreferences, exact: true }).waitFor()
      assert.equal(await page.getByLabel(hi.smsNotifications).isChecked(), true)
      assert.equal(await page.getByLabel(hi.whatsappNotifications).isChecked(), true)
      assert.equal(await page.getByLabel(hi.language).inputValue(), 'hi')
      assert.equal(await page.getByLabel(hi.appointmentUpdates).isChecked(), true)
      const hiHistory = await page.locator('.portal-history-row').allInnerTexts()
      assert.ok(hiHistory.some(row => row.includes(translate('hi', 'appointment_booked')) && row.includes(translate('hi', 'SMS')) && row.includes(translate('hi', 'delivered'))), JSON.stringify({ hiHistory, event: translate('hi', 'appointment_booked'), delivered: translate('hi', 'delivered') }))
      assert.ok(hiHistory.some(row => row.includes(translate('hi', 'test_results_available')) && row.includes(translate('hi', 'WhatsApp')) && row.includes(translate('hi', 'failed'))), JSON.stringify({ hiHistory, event: translate('hi', 'test_results_available'), failed: translate('hi', 'failed') }))
      await page.screenshot({ path: path.join(shots, `communication-preferences-history-${selectedTheme}-hi-1440.png`), fullPage: true })

      if (selectedTheme === 'care-teal') {
        await page.getByLabel(hi.testUpdates).check()
        preferenceSaveScenario = 'error'
        await page.getByRole('button', { name: hi.savePreferences, exact: true }).click()
        await page.getByRole('alert').getByText(hi.preferencesSaveFailed, { exact: true }).waitFor()
        preferenceSaveScenario = 'normal'
        await page.getByRole('button', { name: hi.savePreferences, exact: true }).click()
        await page.getByRole('status').getByText(hi.preferencesSaved, { exact: true }).waitFor()
      }
      await checkResponsive(page, `${selectedTheme}/communication preferences Hindi`)
      await page.screenshot({ path: path.join(shots, `communication-preferences-hi-${selectedTheme}-390.png`), fullPage: true })
      await page.setViewportSize({ width: 768, height: 1000 })
      await page.screenshot({ path: path.join(shots, `communication-preferences-hi-${selectedTheme}-768.png`), fullPage: true })
      await page.setViewportSize({ width: 390, height: 844 })

      await page.locator('.portal-header .portal-language').click()
      await page.getByRole('heading', { name: en.communicationPreferences, exact: true }).waitFor()
      await checkResponsive(page, `${selectedTheme}/communication preferences English`)
      await page.screenshot({ path: path.join(shots, `communication-preferences-en-${selectedTheme}-390.png`), fullPage: true })

      if (selectedTheme === 'care-teal') {
        await page.locator('.portal-header .portal-language').click()
        await page.getByRole('heading', { name: hi.communicationPreferences, exact: true }).waitFor()
        await page.locator('.portal-header .portal-language').click()
        await page.reload()
        await page.getByRole('heading', { name: en.welcome, exact: true }).waitFor()
        await page.getByRole('button', { name: /Discharge/ }).click()
        await page.getByLabel('Patient ID').fill('PT-1001')
        await page.getByLabel('Registered mobile').fill('9999999999')
        await page.getByLabel('Age').fill('30')
        await page.getByRole('button', { name: en.verify, exact: true }).click()
        await page.getByLabel('One-time code').fill('123456')
        await page.getByRole('button', { name: 'Verify code', exact: true }).click()
        await page.getByRole('heading', { name: en.requests, exact: true }).waitFor()
        await page.getByRole('button', { name: en.services, exact: true }).click()
        await page.getByRole('button', { name: en.communicationPreferences, exact: true }).click()
        await page.getByRole('heading', { name: en.communicationPreferences, exact: true }).waitFor()
        assert.equal(await page.getByLabel(en.smsNotifications).isChecked(), true, 'SMS preference reloads from the mocked server record')
        assert.equal(await page.getByLabel(en.whatsappNotifications).isChecked(), true, 'WhatsApp preference reloads from the mocked server record')
        assert.equal(await page.getByLabel(en.language).inputValue(), 'hi', 'notification language reloads from the mocked server record')
        assert.equal(await page.getByLabel(en.testUpdates).isChecked(), true, 'category preference reloads from the mocked server record')
        await page.screenshot({ path: path.join(shots, 'communication-preferences-reloaded-care-teal-en-1440.png'), fullPage: true })
      }
      assert.deepEqual(pageErrors, [], `${selectedTheme}: browser errors ${pageErrors.join('; ')}`)
      await context.close()
    }
  } finally { await browser?.close(); server.kill() }
})
