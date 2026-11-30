import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { themes, layouts } from '../src/customization/presets.js'
import { translate } from '../src/i18n/messages.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const shots = path.join(root, 'test-results', 'phase8a')
const url = 'http://127.0.0.1:5191'
const hospitalId = 'medical-tests-browser-hospital'
const user = { id: 'medical-tests-admin', name: 'Test Admin', role: 'hospital_admin', permissions: ['dashboard:view','settings:view','settings:edit','tests:view','tests:create','tests:edit','tests:manage','tests:approve'], hospital: { id: hospitalId, name: 'Test Hospital', settings: { timezone: 'Asia/Kolkata' } } }
const catalog = [{ _id: 'test-cbc-id', code: 'CBC', name: 'CBC Panel', category: 'Blood Tests', price: 450, laboratorySection: 'Lab A', description: 'Catalog description', preparationInstructions: 'Stored preparation text', isActive: true }]
const booking = { bookingId: 'TB-2026-0001', patient: { fullName: 'Patient Example', patientId: 'PT-1001' }, items: [{ test: 'test-cbc-id', name: 'CBC Panel' }], preferredDate: '2026-11-20T04:30:00.000Z', slotStart: '10:00', totalAmount: 450, paymentStatus: 'paid', bookingStatus: 'pending', results: [] }
function response(data, status = 200) { return { status, contentType: 'application/json', body: JSON.stringify({ success: status < 400, ...(status < 400 ? { data } : { message: data }) }) } }
async function startServer() {
  const child = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5191', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const started = Date.now()
  while (Date.now() - started < 20000) {
    if (child.exitCode !== null) throw new Error(`Vite exited with ${child.exitCode}`)
    try { const res = await fetch(`${url}/src/main.jsx`); if (res.ok) return child } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  child.kill()
  throw new Error('Timed out waiting for the targeted Medical Tests Vite server on port 5191')
}
async function switchLanguage(page, language, mode) {
  const previous = await page.locator('html').getAttribute('lang')
  await page.getByRole('navigation').getByRole('button', { name: translate(previous, 'Settings'), exact: true }).click()
  await page.getByRole('heading', { name: translate(previous, 'Appearance & language') }).waitFor()
  await page.locator('.custom-controls label').nth(1).locator('select').selectOption(language)
  await page.locator('.custom-controls label').nth(0).locator('select').selectOption(mode)
  await page.waitForFunction(({ lang, colorMode }) => document.documentElement.lang === lang && document.documentElement.dataset.mode === colorMode, { lang: language, colorMode: mode })
  await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Medical Tests'), exact: true }).click()
  await page.getByRole('heading', { name: translate(language, 'Medical tests & laboratory') }).waitFor()
}
function assertNoClipping(page) {
  return page.evaluate(() => {
    const clipped = [...document.querySelectorAll('.lifecycle-panel, .lifecycle-inline-form input, .lifecycle-filters input, .hospital-table-wrap, .result-grid button')].filter((el) => {
      const rect = el.getBoundingClientRect()
      return rect.width && (rect.left < -1 || rect.right > innerWidth + 1)
    }).map((el) => { const rect = el.getBoundingClientRect(); return `${el.tagName}.${typeof el.className === 'string' ? el.className : ''}:${Math.round(rect.left)}-${Math.round(rect.right)}` })
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clipped }
  })
}
async function checkWidths(page, widths, language, mode) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 })
    if (width <= 760) await page.waitForFunction(() => getComputedStyle(document.querySelector('.main-panel')).marginLeft === '0px')
    const metrics = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, language: document.documentElement.lang, mode: document.documentElement.dataset.mode }))
    assert.equal(metrics.language, language, `${language} page language at ${width}px`)
    assert.equal(metrics.mode, mode, `${language} ${mode} color mode at ${width}px`)
    assert.ok(metrics.scrollWidth <= metrics.width + 1, `${language}/${mode} page overflows at ${width}px: ${JSON.stringify(metrics)}`)
    if (width <= 760) assert.deepEqual((await assertNoClipping(page)).clipped, [], `${language}/${mode} mobile controls remain in viewport`)
  }
}

test('Medical Tests catalog and result workflows render in English and Hindi', { timeout: 90000 }, async () => {
  await fs.mkdir(shots, { recursive: true })
  const server = await startServer()
  let browser
  try {
    const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    const executablePath = await fs.stat(chrome).then(() => chrome).catch(() => fs.stat(edge).then(() => edge).catch(() => undefined))
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
    await context.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
    let appearance = { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }
    let showEmptyCatalog = false
    let holdCatalogRequest = true
    let catalogRequestCount = 0
    const releaseCatalogResponses = []
    let markCatalogRequestStarted
    const catalogRequestStarted = new Promise((resolve) => { markCatalogRequestStarted = resolve })
    let actionError = ''
    let createdPayload
    await context.route('**/api/v1/**', async (route) => {
      const req = route.request(); const u = new URL(req.url()); const endpoint = u.pathname.replace('/api/v1', '')
      if (endpoint === '/auth/me') return route.fulfill(response({ user }))
      if (endpoint === '/auth/logout') return route.fulfill(response({}))
      if (endpoint === '/dashboard/stats') return route.fulfill(response({ totalPatients: 1, todayAppointments: 0, availableDoctors: 0, availableBeds: 0, occupiedBeds: 0, bedOccupancy: 0, todayRevenue: 0, pendingPayments: 0, weeklyAppointments: [], recentActivity: [] }))
      if (endpoint === `/hospitals/${hospitalId}/appearance` && req.method() === 'GET') return route.fulfill(response({ appearance, availableThemes: themes.map((x) => x.id), availableLayouts: layouts.map((x) => x.id), defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' } }))
      if (endpoint === `/hospitals/${hospitalId}/appearance` && req.method() === 'PUT') { appearance = JSON.parse(req.postData() || '{}'); return route.fulfill(response({ appearance })) }
      if (endpoint === '/public/hospitals/clinic-demo') return route.fulfill(response({ hospital: { name: 'Clinic Demo', defaultLanguage: 'en', theme: 'care-teal', primaryColor: '#176c75', secondaryColor: '#56b6a5', today: '2026-11-18', lastBookingDate: '2027-02-16', phone: '', address: '' } }))
      if (endpoint === '/public/hospitals/clinic-demo/departments' || endpoint === '/public/hospitals/clinic-demo/doctors') return route.fulfill(response({ departments: [], doctors: [] }))
      if (endpoint === '/public/hospitals/clinic-demo/tests' && req.method() === 'GET') return route.fulfill(response({ tests: [{ code: 'CBC', name: 'CBC Panel', category: 'Blood Tests', price: 450, description: 'Catalog description', preparationInstructions: 'Stored preparation text' }] }))
      if (endpoint === '/public/hospitals/clinic-demo/tests/slots') return route.fulfill(response({ slots: ['10:00'] }))
      if (endpoint === '/public/hospitals/clinic-demo/test-bookings' && req.method() === 'POST') return route.fulfill(response({ bookingId: 'TB-2026-0002', totalAmount: 450, bookingStatus: 'pending', paymentStatus: 'pending' }, 201))
      if (endpoint === '/public/hospitals/clinic-demo/patient-access' && req.method() === 'POST') return route.fulfill(response({ challengeId: 'otp-challenge' }))
      if (endpoint === '/public/hospitals/clinic-demo/patient-otp/verify' && req.method() === 'POST') return route.fulfill(response({ accessToken: 'portal-test-token', patientId: 'PT-1001' }))
      if (endpoint === '/public/hospitals/clinic-demo/my-test-bookings') return route.fulfill(response({ bookings: [{ _id: 'test-booking-row', bookingId: 'TB-2026-0001', items: [{ name: 'CBC Panel', price: 450 }], totalAmount: 450, amountPaid: 0, preferredDate: '2026-11-20T00:00:00.000Z', slotStart: '10:00', paymentStatus: 'pending', bookingStatus: 'sample_collected', reportAvailable: false, results: [] }] }))
      if (endpoint === '/public/hospitals/clinic-demo/my-appointments') return route.fulfill(response({ appointments: [] }))
      if (['/public/hospitals/clinic-demo/my-admissions','/public/hospitals/clinic-demo/my-discharges','/public/hospitals/clinic-demo/my-revisits'].includes(endpoint)) return route.fulfill(response({ admissions: [], discharges: [], revisits: [] }))
      if (endpoint === '/accounts/portal/clinic-demo/history') return route.fulfill(response({ payments: [] }))
      if (endpoint === '/notifications/portal/clinic-demo/preferences') return route.fulfill(response({ preferences: { sms: false, whatsapp: false, language: 'en', categories: {} } }))
      if (endpoint === '/notifications/portal/clinic-demo/history') return route.fulfill(response({ notifications: [] }))
      if (endpoint === '/tests' && req.method() === 'GET') { if (holdCatalogRequest) { catalogRequestCount += 1; markCatalogRequestStarted(); await new Promise((resolve) => releaseCatalogResponses.push(resolve)) } return route.fulfill(response({ tests: showEmptyCatalog ? [] : catalog })) }
      if (endpoint === '/tests' && req.method() === 'POST') { createdPayload = JSON.parse(req.postData()); return route.fulfill(response(actionError || { test: catalog[0] }, actionError ? 400 : 201)) }
      if (endpoint === '/tests/test-cbc-id' && req.method() === 'PUT') { const edit = JSON.parse(req.postData()); catalog[0] = { ...catalog[0], ...edit }; return route.fulfill(response({ test: catalog[0] })) }
      if (endpoint === '/tests/test-cbc-id/toggle-status') { catalog[0].isActive = !catalog[0].isActive; return route.fulfill(response({ test: catalog[0] })) }
      if (endpoint === '/tests/bookings' && req.method() === 'GET') {
        const search = u.searchParams.get('search') || ''
        const status = u.searchParams.get('status') || ''
        const rows = [booking].filter((row) => (!search || `${row.bookingId} ${row.patient.patientId}`.toLowerCase().includes(search.toLowerCase())) && (!status || row.bookingStatus === status))
        return route.fulfill(response({ bookings: rows }))
      }
      if (endpoint === '/tests/bookings/TB-2026-0001' && req.method() === 'GET') return route.fulfill(response({ booking }))
      if (endpoint.endsWith('/results') && req.method() === 'PATCH') { booking.results = JSON.parse(req.postData()).results.map((r) => ({ ...r, verificationStatus: 'pending' })); return route.fulfill(response({ booking })) }
      if (endpoint.endsWith('/verify-results')) { booking.results = booking.results.map((r) => ({ ...r, verificationStatus: 'verified' })); return route.fulfill(response({ booking })) }
      if (endpoint.endsWith('/status')) { booking.bookingStatus = JSON.parse(req.postData()).status; return route.fulfill(response({ booking })) }
      return route.fulfill(response({}))
    })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await page.goto(`${url}/dashboard`)
    await page.getByRole('heading', { name: 'Good morning, Test' }).waitFor()
    await page.getByRole('navigation').getByRole('button', { name: 'Medical Tests', exact: true }).click()
    await page.getByRole('heading', { name: 'Medical tests & laboratory' }).waitFor()
    await catalogRequestStarted
    await page.waitForTimeout(150)
    try { await page.getByText('Loading catalog…').waitFor({ timeout: 2000 }) } catch { throw new Error(`Catalog loading indicator not rendered while its API request is held. Body: ${(await page.locator('body').innerText()).slice(-1000)}`) }
    holdCatalogRequest = false
    releaseCatalogResponses.forEach((release) => release())
    try { await page.locator('.lifecycle-panel').first().locator('tbody').getByText('CBC Panel').first().waitFor({ timeout: 5000 }) } catch {
      const apiCalls = await page.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name).filter((x) => x.includes('/tests')))
      const body = (await page.locator('body').innerText()).slice(0, 1600)
      throw new Error(`Catalog fixture did not render. API calls: ${apiCalls.join(', ')}. Browser errors: ${pageErrors.join('; ')}. Body: ${body}`)
    }
    await page.getByRole('cell', { name: 'Blood Tests' }).waitFor()
    assert.equal(await page.locator('.lifecycle-inline-form').first().evaluate((form) => form.checkValidity()), false, 'required catalog fields prevent an incomplete submission')
    const search = page.getByPlaceholder('Booking ID or Patient ID')
    await search.fill('not-a-booking')
    await page.getByText('No test bookings found.').waitFor()
    await search.fill('TB-2026-0001')
    await page.getByRole('row', { name: /TB-2026-0001/ }).waitFor()
    await page.locator('.lifecycle-filters select').selectOption('pending')
    await page.getByRole('row', { name: /TB-2026-0001/ }).waitFor()
    await page.locator('.lifecycle-filters select').selectOption('')
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    assert.equal(await page.getByPlaceholder('Test name').inputValue(), 'CBC Panel')
    await page.getByPlaceholder('Test name').fill('CBC Panel Updated')
    await page.getByRole('button', { name: 'Save test' }).click()
    await page.getByText('Test details updated').waitFor()
    await page.getByPlaceholder('Test name').fill('New Catalog Test')
    await page.getByPlaceholder('Code').fill('NEW01')
    await page.getByPlaceholder('Price').fill('250')
    await page.getByRole('button', { name: 'Add test' }).click()
    assert.equal(createdPayload.name, 'New Catalog Test')
    await page.getByRole('row', { name: /TB-2026-0001/ }).getByRole('button', { name: 'Open' }).click()
    await page.getByPlaceholder('Result value').fill('12.4')
    await page.getByRole('button', { name: 'Save results' }).click()
    await page.getByText('Results saved as pending verification').waitFor()
    await page.getByRole('button', { name: 'Verify results' }).click()
    await page.getByText('Results verified').waitFor()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await page.getByText('Test booking status updated').waitFor()
    await page.screenshot({ path: path.join(shots, 'medical-tests-en-workflow-desktop.png'), fullPage: true })
    await checkWidths(page, [1440, 900, 390], 'en', 'light')
    await page.setViewportSize({ width: 1440, height: 1000 })
    await switchLanguage(page, 'en', 'dark')
    await checkWidths(page, [1440, 900, 390], 'en', 'dark')
    await page.setViewportSize({ width: 1440, height: 1000 })

    await switchLanguage(page, 'hi', 'dark')
    await page.screenshot({ path: path.join(shots, 'medical-tests-hi-workflow-desktop.png'), fullPage: true })
    await checkWidths(page, [1440, 900, 390], 'hi', 'dark')
    await page.setViewportSize({ width: 1440, height: 1000 })
    await switchLanguage(page, 'hi', 'light')
    await checkWidths(page, [1440, 900, 390], 'hi', 'light')
    await page.setViewportSize({ width: 1440, height: 1000 })
    await switchLanguage(page, 'hi', 'dark')
    await page.getByRole('heading', { name: 'जाँच सूची' }).waitFor()
    await page.getByRole('cell', { name: 'CBC Panel Updated' }).waitFor()
    await page.getByRole('cell', { name: 'रक्त जाँच' }).waitFor()
    for (const header of ['बुकिंग','मरीज','जाँचें','पसंदीदा समय','कुल','भुगतान','स्थिति']) assert.ok(await page.getByRole('columnheader', { name: header, exact: true }).count() > 0, `localized Hindi table header: ${header}`)
    await page.getByRole('cell', { name: 'पुष्ट', exact: true }).waitFor()
    await page.getByRole('button', { name: 'संपादित करें', exact: true }).waitFor()
    await page.getByRole('row', { name: /TB-2026-0001/ }).getByRole('button', { name: 'खोलें' }).click()
    await page.getByPlaceholder('परिणाम').waitFor()
    await page.locator('.result-grid small').filter({ hasText: 'सत्यापित' }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.main-panel')).marginLeft === '0px')
    const layout = await assertNoClipping(page)
    assert.ok(layout.scrollWidth <= layout.width + 1, `Hindi mobile page overflows: ${JSON.stringify(layout)}`)
    const mobileLayout = await page.evaluate(() => ({ viewport: innerWidth, media: matchMedia('(max-width: 760px)').matches, mainClass: document.querySelector('.main-panel')?.className, mainMargin: getComputedStyle(document.querySelector('.main-panel')).marginLeft, moduleCss: [...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules].map((rule) => rule.cssText) } catch { return [] } }).filter((rule) => rule.includes('medical-tests-main')) }))
    assert.deepEqual(layout.clipped, [], `Hindi controls and panels remain within viewport (${JSON.stringify({ ...layout, mobileLayout })})`)
    await page.screenshot({ path: path.join(shots, 'medical-tests-hi-workflow-mobile.png'), fullPage: true })

    showEmptyCatalog = true
    await page.getByRole('button', { name: 'रीफ़्रेश करें' }).click()
    await page.getByText('जाँच सूची में कोई जाँच नहीं मिली।').waitFor()
    actionError = 'Check the test details and price'
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('navigation').getByRole('button', { name: 'जाँच', exact: true }).click()
    await page.getByPlaceholder('कोड').fill('BAD01')
    await page.getByPlaceholder('जाँच का नाम').fill('Bad Entry')
    await page.getByPlaceholder('मूल्य').fill('10')
    await page.getByRole('button', { name: 'जाँच जोड़ें' }).click()
    await page.getByText('जाँच का विवरण और मूल्य जाँचें').waitFor()
    const portal = await context.newPage()
    portal.setDefaultTimeout(5000)
    await portal.goto(`${url}/portal/clinic-demo`)
    await portal.getByRole('heading', { name: 'Care starts here' }).waitFor()
    await portal.getByRole('button', { name: /Medical tests/ }).click()
    await portal.getByRole('checkbox').check()
    await portal.getByLabel('Choose a date').fill('2026-11-20')
    await portal.getByRole('button', { name: '10:00' }).click()
    await portal.getByRole('button', { name: 'Continue', exact: true }).click()
    await portal.getByLabel('Patient ID').fill('PT-1001')
    await portal.getByLabel('Registered mobile').fill('9999999999')
    await portal.getByLabel('Age').fill('30')
    await portal.getByRole('button', { name: 'Verify details' }).click()
    await portal.getByLabel('One-time code').fill('123456')
    await portal.getByRole('button', { name: 'Verify code' }).click()
    await portal.getByRole('heading', { name: 'Confirm appointment' }).waitFor()
    await portal.getByRole('button', { name: 'Confirm appointment', exact: true }).click()
    await portal.getByText('TB-2026-0002').waitFor()
    await portal.getByText(/Test booking ID: TB-2026-0002/).waitFor()
    await portal.getByText(/₹450/).waitFor()
    await portal.getByRole('button', { name: 'My hospital requests' }).click()
    await portal.getByRole('heading', { name: 'My hospital requests' }).waitFor()
    await portal.getByText(/TB-2026-0001/).waitFor()
    await portal.getByText(/Sample collected/).waitFor()
    const testHistory = await portal.locator('.portal-ticket').allInnerTexts()
    assert.ok(testHistory.some(text => text.includes('TB-2026-0001') && text.includes('CBC Panel') && text.includes('Test fees') && text.includes('₹450') && text.includes('Payment status')), 'patient test history includes booking, test, fee, and separate payment status')
    await portal.screenshot({ path: path.join(shots, 'medical-tests-patient-history-en.png'), fullPage: true })
    await portal.locator('.portal-language').click()
    await portal.waitForFunction(() => document.documentElement.lang === 'hi')
    await portal.getByText(/नमूना संग्रहित/).waitFor()
    await portal.screenshot({ path: path.join(shots, 'medical-tests-patient-history-hi.png'), fullPage: true })
    assert.deepEqual(pageErrors, [], `browser errors: ${pageErrors.join('; ')}`)
  } finally {
    if (browser) await browser.close()
    if (server.exitCode === null) server.kill()
  }
})
