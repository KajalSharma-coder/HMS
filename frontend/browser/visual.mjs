import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { themes, layouts } from '../src/customization/presets.js'
import { translate } from '../src/i18n/messages.js'

const frontendRoot = fileURLToPath(new URL('../', import.meta.url))
const screenshotRoot = path.join(frontendRoot, 'test-results', 'phase8a')
const baseUrl = 'http://127.0.0.1:5188'
const hospitalId = 'browser-visual-hospital'
const doctorlessHospital = {
  name: '\u0938\u093f\u091f\u0940 \u0905\u0938\u094d\u092a\u0924\u093e\u0932', logoUrl: '', bannerUrl: '',
  welcomeMessage: '\u0906\u092a\u0915\u093e \u0938\u094d\u0935\u093e\u0917\u0924 \u0939\u0948', primaryColor: '#176c75', secondaryColor: '#56b6a5', theme: 'ocean-blue', defaultLanguage: 'en',
  timezone: 'Asia/Kolkata', today: '2026-11-18', lastBookingDate: '2027-02-16',
}
const adminUser = { id: 'visual-admin', name: 'Visual Admin', role: 'hospital_admin', permissions: ['*'], hospital: { id: hospitalId, name: 'City Hospital', settings: { timezone: 'Asia/Kolkata' } } }
const stats = { totalPatients: 12500, todayAppointments: 12, activeDoctors: 8, availableDoctors: 8, admittedPatients: 16, pendingTestReports: 3, pendingActions: { appointments: 4, admissions: 2, discharges: 1, laboratory: 3 }, availableBeds: 34, occupiedBeds: 16, bedOccupancy: 32, todayRevenue: 42750, pendingPayments: 3200, recentTransactions: [{ paymentId: 'PAY-VISUAL-1', patientId: 'PT-VISUAL-1', patientName: 'Synthetic Patient', serviceType: 'appointment', amount: 450, currency: 'INR', status: 'captured', createdAt: '2026-11-18T10:30:00.000Z' }], weeklyAppointments: [{ day: 'Mon', value: 4 }, { day: 'Tue', value: 8 }, { day: 'Wed', value: 5 }, { day: 'Thu', value: 9 }, { day: 'Fri', value: 6 }, { day: 'Sat', value: 7 }, { day: 'Sun', value: 2 }], recentActivity: [{ _id: 'visual-event', action: 'patient.register', createdAt: '2026-11-18T10:30:00.000Z' }] }

function json(data, status = 200) { return { status, contentType: 'application/json', body: JSON.stringify({ success: true, data }) } }
async function waitForServer(server) {
  const started = Date.now()
  while (Date.now() - started < 30000) {
    if (server.exitCode !== null) throw new Error(`Vite exited with ${server.exitCode}`)
    try {
      const response = await fetch(`${baseUrl}/src/main.jsx`)
      if (response.ok && (await response.text()).includes('createRoot')) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error('Timed out waiting for the local Vite server')
}
async function fulfillApi(route, response) { await route.fulfill(response) }

test('local visual matrix: presets, modes, languages, layouts, portal and responsive admin', { timeout: 600000 }, async () => {
  await fs.mkdir(screenshotRoot, { recursive: true })
  const server = spawn(process.execPath, [path.join(frontendRoot, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5188', '--strictPort'], { cwd: frontendRoot, stdio: 'ignore', windowsHide: true })
  let browser
  try {
    await waitForServer(server)
    const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    const edgePath = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    const executablePath = (await fs.stat(chromePath).then(() => chromePath).catch(() => edgePath))
    browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
    await context.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
    let appearance = { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }
    await context.route('**/api/v1/**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const endpoint = url.pathname.replace('/api/v1', '')
      if (endpoint === '/auth/me') return fulfillApi(route, json({ user: adminUser }))
      if (endpoint === '/auth/logout') return fulfillApi(route, json({}))
      if (endpoint === '/dashboard/stats') return fulfillApi(route, json(stats))
      if (endpoint === `/hospitals/${hospitalId}/appearance` && request.method() === 'GET') return fulfillApi(route, json({ appearance, availableThemes: themes.map((item) => item.id), availableLayouts: layouts.map((item) => item.id), defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' } }))
      if (endpoint === `/hospitals/${hospitalId}/appearance` && request.method() === 'PUT') { appearance = JSON.parse(request.postData() || '{}'); return fulfillApi(route, json({ appearance })) }
      if (endpoint === `/hospitals/${hospitalId}/branding`) return fulfillApi(route, json({ branding: { displayName: 'City Hospital', email: 'care@example.test', phone: '011-5550100', address: 'New Delhi', primaryColor: '#176c75', secondaryColor: '#56b6a5', welcomeMessage: 'Welcome to City Hospital', logoUrl: '', bannerUrl: '' } }))
      if (endpoint === `/public/hospitals/clinic-demo`) return fulfillApi(route, json({ hospital: { ...doctorlessHospital, name: doctorlessHospital.name } }))
      if (endpoint === `/public/hospitals/clinic-demo/departments`) return fulfillApi(route, json({ departments: [] }))
      if (endpoint === `/public/hospitals/clinic-demo/doctors`) return fulfillApi(route, json({ doctors: [] }))
      if (endpoint === '/patients') return fulfillApi(route, json({ patients: [], pagination: { page: 1, limit: 10, total: 0, pages: 1 } }))
      if (endpoint === '/departments') return fulfillApi(route, json({ departments: [], pagination: { page: 1, limit: 10, total: 0, pages: 1 } }))
      if (endpoint === '/doctors') return fulfillApi(route, json({ doctors: [], pagination: { page: 1, limit: 10, total: 0, pages: 1 } }))
      if (endpoint === '/users') return fulfillApi(route, json({ users: [], pagination: { page: 1, limit: 10, total: 0, pages: 1 } }))
      if (endpoint.includes('/branding/logo') || endpoint.includes('/branding/banner')) return route.fulfill({ status: 404, body: '' })
      return fulfillApi(route, json({ items: [], data: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 }, appointments: [], tests: [], bookings: [], admissions: [], rooms: [], discharges: [], revisits: [], doctors: [], suppliers: [], warehouses: [], medicines: [], stock: [], inventoryItems: [], invoices: [], transactions: [], refunds: [], entries: [], notifications: [], templates: [], settings: {}, providerStatus: { sms: 'mock', whatsapp: 'mock' }, stats: {}, dailyRevenue: [], monthlyRevenue: [], serviceRevenue: [], paymentMethods: [], lowStockMedicines: [], nearExpiryMedicines: [], revenueTrends: [], collectionsByPeriod: {} }))
    })

    const page = await context.newPage()
    page.on('pageerror', (error) => process.stderr.write(`Admin browser error: ${error.message}\n`))
    page.on('console', (message) => { if (message.type() === 'error') process.stderr.write(`Admin console error: ${message.text()}\n`) })
    page.on('requestfailed', (request) => process.stderr.write(`Admin request failed: ${request.url()} ${request.failure()?.errorText}\n`))
    const adminResponse = await page.goto(`${baseUrl}/dashboard`)
    await page.getByRole('heading', { name: 'Good morning, Visual' }).waitFor({ timeout: 8000 }).catch(async () => { throw new Error(`Admin dashboard did not render (HTTP ${adminResponse?.status()}, ${page.url()}): ${(await page.locator('body').innerText()).slice(0, 500)}; html=${(await page.content()).slice(0, 500)}`) })
    await page.getByRole('heading', { name: 'Pending actions' }).waitFor()
    await page.getByRole('heading', { name: 'Recent transactions' }).waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('heading', { name: 'Appearance & language' }).waitFor()
    const mode = page.locator('.custom-controls label').nth(1).locator('select')
    const language = page.locator('.custom-controls label').nth(2).locator('select')
    const card = (index) => page.locator('.theme-card').nth(index)

    for (let index = 0; index < Math.min(themes.length, 10); index += 1) {
      const theme = themes[index]
      if (appearance.theme !== theme.id) await card(index).getByRole('button').click()
      await page.waitForFunction((id) => document.documentElement.dataset.theme === id, theme.id)
      for (const locale of ['en', 'hi']) {
        await language.selectOption(locale)
        assert.equal(await page.locator('html').getAttribute('lang'), locale, `document language for ${theme.id}/${locale}`)
        for (const colorMode of ['light', 'dark', 'system']) {
          if (colorMode === 'system') await page.emulateMedia({ colorScheme: 'dark' })
          await mode.selectOption(colorMode)
          await page.waitForFunction((expected) => document.documentElement.dataset.mode === expected, colorMode === 'system' ? 'dark' : colorMode)
          const metrics = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode, layout: document.documentElement.dataset.layout, lang: document.documentElement.lang }))
          assert.ok(metrics.scrollWidth <= metrics.width + 1, `no horizontal overflow for ${theme.id}/${colorMode}/${locale}: ${metrics.scrollWidth}/${metrics.width}`)
          assert.equal(metrics.theme, theme.id)
          if (index === 0 && colorMode === 'light' && locale === 'en') await page.screenshot({ path: path.join(screenshotRoot, 'admin-care-teal-light-en.png'), fullPage: true })
          if (index === 8 && colorMode === 'dark' && locale === 'hi') await page.screenshot({ path: path.join(screenshotRoot, 'admin-midnight-dark-hi.png'), fullPage: true })
        }
      }
    }

    await page.emulateMedia({ colorScheme: 'light' })
    await language.selectOption('en')
    for (let index = 0; index < Math.min(layouts.length, 10); index += 1) {
      const layout = layouts[index]
      await page.locator('.layout-card').nth(index).click()
      await page.waitForFunction((id) => document.documentElement.dataset.layout === id, layout.id)
      for (const width of [1440, 900, 390]) {
        await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 })
        const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, layout: document.documentElement.dataset.layout }))
        assert.equal(dimensions.layout, layout.id)
        assert.ok(dimensions.scrollWidth <= dimensions.width + 1, `no horizontal overflow for ${layout.id} at ${width}px: ${dimensions.scrollWidth}/${dimensions.width}; ${await page.evaluate(() => [...document.querySelectorAll('body *')].filter((node) => node.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map((node) => `${node.tagName}.${node.className?.baseVal || node.className}:${Math.round(node.getBoundingClientRect().right)}`).join(', '))}`)
        if (layout.id === 'top-nav' && width === 390) await page.screenshot({ path: path.join(screenshotRoot, 'admin-top-nav-mobile.png'), fullPage: true })
      }
    }

    const targetScreens = ['Medical Tests', 'Admissions', 'Discharges', 'Pharmacy', 'Dispensing', 'Suppliers', 'Purchase Orders', 'Warehouses', 'Inventory', 'General Inventory', 'Stock Transfers', 'Accounts Dashboard', 'Transactions', 'Invoices', 'Refund Management', 'Financial Reports', 'Hospital Analytics', 'Audit Logs', 'Notifications', 'Notification Templates', 'Notification Settings']
    const screenshots = new Set(['Medical Tests', 'Admissions', 'Pharmacy', 'Purchase Orders', 'Invoices', 'Financial Reports', 'Hospital Analytics', 'Audit Logs', 'Notifications'])
    const renderedAudit = []
    for (const view of targetScreens) {
      for (const locale of ['en', 'hi']) {
        const colorMode = locale === 'en' ? 'light' : 'dark'
        await page.setViewportSize({ width: 1440, height: 1000 })
        const currentLanguage = await page.locator('html').getAttribute('lang')
        await page.getByRole('button', { name: translate(currentLanguage, 'Settings'), exact: true }).click()
        await page.locator('.custom-controls label').nth(2).locator('select').selectOption(locale)
        await page.locator('.custom-controls label').nth(1).locator('select').selectOption(colorMode)
        await page.waitForFunction(({ locale: expectedLocale, colorMode: expectedMode }) => document.documentElement.lang === expectedLocale && document.documentElement.dataset.mode === expectedMode, { locale, colorMode })
        const navLabel = translate(locale, view)
        await page.getByRole('navigation').getByRole('button', { name: navLabel, exact: true }).click()
        await page.waitForTimeout(90)
        const widths = [1440, 1366, 900, 768, 390, 360]
        for (const width of widths) {
          await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 })
          await page.waitForTimeout(150)
          const rendered = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, language: document.documentElement.lang, mode: document.documentElement.dataset.mode, text: document.body.innerText }))
          assert.equal(rendered.language, locale, `${view} language`)
          assert.equal(rendered.mode, colorMode, `${view} color mode`)
          assert.ok(rendered.text.includes(navLabel), `${view} screen renders its localized navigation label (${locale})`)
          if (locale === 'hi') {
            const heading = await page.locator('h1, h2').first().innerText().catch(() => '')
            assert.match(heading, /[\u0900-\u097f]/, `${view} renders a Hindi page heading`)
          }
          renderedAudit.push({ view, locale, mode: colorMode, width, text: rendered.text })
          assert.ok(rendered.scrollWidth <= rendered.width + 1, `${view} fits ${width}px (${locale}/${colorMode}): ${rendered.scrollWidth}/${rendered.width}; ${await page.evaluate(() => [...document.querySelectorAll('body *')].filter((node) => node.scrollWidth > node.clientWidth + 2).slice(0, 8).map((node) => `${node.tagName}.${node.className?.baseVal || node.className}:${node.clientWidth}/${node.scrollWidth}`).join(', '))}`)
          if (width === 390) {
            await page.getByRole('button', { name: 'Open navigation' }).click()
            assert.ok(await page.locator('.sidebar.mobile-open').isVisible(), `${view} mobile navigation opens`)
            await page.locator('.sidebar .mobile-close').evaluate((button) => button.click())
            await page.waitForFunction(() => !document.querySelector('.sidebar')?.classList.contains('mobile-open'))
            await page.waitForTimeout(250)
            assert.ok(await page.locator('.sidebar').evaluate((node) => node.getBoundingClientRect().right <= 1), `${view} mobile navigation closes off-canvas`)
          }
          if (screenshots.has(view) && ((locale === 'en' && width === 1440) || (locale === 'hi' && width === 390))) {
            await page.screenshot({ path: path.join(screenshotRoot, `${view.toLowerCase().replaceAll(' ', '-')}-${locale}-${width}.png`), fullPage: true })
          }
        }
      }
    }
    await fs.writeFile(path.join(screenshotRoot, 'rendered-admin-audit.json'), JSON.stringify(renderedAudit, null, 2))

    await page.setViewportSize({ width: 1440, height: 1000 })
    const finalLanguage = await page.locator('html').getAttribute('lang')
    await page.getByRole('navigation').getByRole('button', { name: translate(finalLanguage, 'Hospital Branding'), exact: true }).click()
    await page.getByRole('heading', { name: translate(finalLanguage, 'Hospital branding') }).waitFor()
    assert.equal(await page.locator('.branding-fields').count(), 1)
    await page.screenshot({ path: path.join(screenshotRoot, 'admin-branding-desktop.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'branding page fits mobile width')

    const portal = await context.newPage()
    portal.on('pageerror', (error) => process.stderr.write(`Portal browser error: ${error.message}\n`))
    await portal.goto(baseUrl)
    await portal.evaluate(() => localStorage.removeItem('hms-language:portal-clinic-demo'))
    await portal.goto(`${baseUrl}/portal/clinic-demo`)
    await portal.locator('.patient-portal').waitFor({ timeout: 5000 }).catch(async () => { throw new Error(`Portal did not render at ${portal.url()}: ${(await portal.locator('body').innerText()).slice(0, 500)}`) })
    await portal.getByRole('heading', { name: 'Care starts here' }).waitFor()
    if (await portal.locator('html').getAttribute('lang') !== 'en') {
      await portal.locator('.portal-language').click()
      await portal.waitForFunction(() => document.documentElement.lang === 'en')
    }
    assert.equal(await portal.locator('html').getAttribute('lang'), 'en')
    await portal.screenshot({ path: path.join(screenshotRoot, 'patient-portal-desktop-en.png'), fullPage: true })
    await portal.locator('.portal-language').click()
    await portal.waitForFunction(() => document.documentElement.lang === 'hi')
    assert.match(await portal.locator('body').innerText(), /[\u0900-\u097f]/)
    assert.equal(await portal.locator('html').getAttribute('lang'), 'hi')
    assert.match(await portal.locator('body').evaluate((node) => getComputedStyle(node).fontFamily), /Noto Sans Devanagari|Nirmala UI/)
    await portal.setViewportSize({ width: 390, height: 844 })
    assert.ok(await portal.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'patient portal fits mobile width')
    await portal.screenshot({ path: path.join(screenshotRoot, 'patient-portal-mobile-hi.png'), fullPage: true })
    await browser.close()
    browser = null
  } finally {
    if (browser) await browser.close()
    if (!server.killed) server.kill()
  }
})

