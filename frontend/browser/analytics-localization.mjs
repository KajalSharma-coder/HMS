import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { formatCurrency, formatDateTime, formatNumber, formatPercent, translate } from '../src/i18n/messages.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = 'http://127.0.0.1:5198'
const hospitalId = 'analytics-localization-hospital'
const shots = path.join(root, 'test-results', 'phase8a', 'analytics')
const copy = {
  en: {
    title: 'Hospital Analytics',
    capturedOverTime: 'Captured collections over time',
    available: 'Available',
    low: 'Low stock',
    expiry: 'Near expiry',
    error: 'Analytics query trace 4811',
  },
  hi: {
    title: 'अस्पताल विश्लेषण',
    capturedOverTime: 'समय के साथ प्राप्त संग्रह',
    available: 'उपलब्ध',
    low: 'कम स्टॉक',
    expiry: 'समाप्ति निकट',
    error: 'विश्लेषण लोड नहीं हो सका।',
  },
}

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const analytics = {
  totalPatients: 42,
  newPatients: 4,
  appointmentVolume: 12,
  completedAppointments: 9,
  completionRate: 0.75,
  cancellationRate: 0.08,
  admissions: 3,
  discharges: 2,
  laboratoryBookings: 7,
  pharmacySales: 2500,
  capturedRevenuePaise: 450000,
  refundsPaise: 12000,
  outstandingPayments: 2,
  outstandingAmountPaise: 100000,
  occupiedBeds: 8,
  bedOccupancy: 67,
  revenueTrends: [
    { date: '2026-11-17T06:30:00.000Z', amountPaise: 125000, serviceType: 'appointment' },
    { date: '2026-11-18T06:30:00.000Z', amountPaise: 325000, serviceType: 'admission' },
  ],
  lowStockMedicines: [{ name: 'Stored Medicine A', available: 0, low: true, nearExpiry: true }],
  nearExpiryMedicines: [{ name: 'Stored Medicine B', available: 12, low: false, nearExpiry: true }],
  inventoryAlerts: [{ name: 'Stored Supply C', available: 3, low: true, outOfStock: false }],
  doctorWorkload: [{ doctor: 'Stored Doctor', appointments: 5 }],
  departmentPerformance: [{ department: 'Stored Department', appointments: 5, completed: 4 }],
}

async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5198', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const startedAt = Date.now()
  while (Date.now() - startedAt < 20000) {
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('Analytics browser test Vite startup timeout')
}

test('Analytics localizes rendered dashboard, chart, filters, alerts and states in language/theme/viewport matrix', { timeout: 240000 }, async () => {
  const server = await startServer()
  const browser = await chromium.launch({ headless: true })
  await fs.mkdir(shots, { recursive: true })
  try {
    for (const language of ['en', 'hi']) for (const mode of ['light', 'dark']) for (const width of [1440, 768, 390]) {
      const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 } })
      await context.addInitScript(({ hospitalId: scope, language: lang, mode: colorMode }) => {
        localStorage.setItem(`hms-customization:${scope}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', mode: colorMode, language: lang, defaultLanguage: 'en' }))
      }, { hospitalId, language, mode })
      const page = await context.newPage()
      const pageErrors = []
      page.on('pageerror', (error) => pageErrors.push(error.message))
      let scenario = 'success'
      let delayNextAnalytics = false
      let releaseDelayedAnalytics
      const queries = []
      await page.route('**/api/v1/**', async (route) => {
        const request = route.request()
        const endpoint = new URL(request.url()).pathname.replace('/api/v1', '')
        const user = { id: 'analytics-admin', name: 'Analytics Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Example Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: ['analytics:view'] }
        if (endpoint === '/auth/me') return route.fulfill(json({ success: true, data: { user } }))
        if (endpoint === `/hospitals/${hospitalId}/appearance` && request.method() === 'GET') return route.fulfill(json({ success: true, data: { appearance: { theme: 'care-teal', layout: 'classic-sidebar', language }, defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'] } }))
        if (endpoint === '/dashboard/stats') return route.fulfill(json({ success: true, data: { todayRevenue: 4500, pendingPayments: 2, occupiedBeds: 8, availableBeds: 4 } }))
        if (endpoint === '/operations/analytics') {
          queries.push(new URL(request.url()).searchParams)
          if (delayNextAnalytics) {
            delayNextAnalytics = false
            await new Promise((resolve) => { releaseDelayedAnalytics = resolve })
          }
          if (scenario === 'error') return route.fulfill(json({ success: false, message: 'Analytics query trace 4811' }, 503))
          if (scenario === 'empty') return route.fulfill(json({ success: true, data: { ...analytics, revenueTrends: [], lowStockMedicines: [], nearExpiryMedicines: [], inventoryAlerts: [], doctorWorkload: [], departmentPerformance: [] } }))
          return route.fulfill(json({ success: true, data: analytics }))
        }
        return route.fulfill(json({ success: true, data: {}, items: [], total: 0 }))
      })

      await page.goto(`${base}/dashboard`)
      await page.getByRole('heading').first().waitFor({ timeout: 12000 })
      if (width < 600) await page.getByRole('button', { name: 'Open navigation' }).click()
      await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Hospital Analytics'), exact: true }).click()
      await page.getByRole('heading', { name: copy[language].title, level: 2 }).waitFor()
      await page.getByText(copy[language].capturedOverTime, { exact: true }).waitFor()
      await page.getByText(translate(language, 'Registered patients'), { exact: true }).waitFor()
      await page.getByText(translate(language, 'New registrations'), { exact: true }).waitFor()
      await page.getByText(translate(language, 'Completion rate'), { exact: true }).waitFor()
      const refundsCard = page.locator('.stat-card').filter({ hasText: translate(language, 'Refunds') })
      assert.ok((await refundsCard.innerText()).includes(formatCurrency(120, language, 'INR')), 'refund paise are displayed as correctly converted currency')
      await page.getByText(translate(language, 'Stock alerts'), { exact: true }).waitFor()
      const firstAlert = page.locator('p').filter({ hasText: 'Stored Medicine A' })
      assert.equal(await firstAlert.count(), 1, 'stored medicine name remains unchanged')
      const firstAlertText = await firstAlert.innerText()
      assert.ok(firstAlertText.includes(formatNumber(0, language)), 'alert quantities use the locale number formatter')
      assert.ok(firstAlertText.includes(copy[language].available), 'availability label is localized')
      assert.ok(firstAlertText.includes(copy[language].low), 'low stock label is localized')
      assert.ok(firstAlertText.includes(copy[language].expiry), 'near expiry label is localized')
      assert.ok((await page.locator('body').innerText()).includes(formatCurrency(4500, language, 'INR')), 'currency uses the configured locale formatter')
      assert.ok((await page.locator('body').innerText()).includes(formatPercent(75, language)), 'completion rate uses the locale percent formatter')
      const expectedDate = formatDateTime(analytics.revenueTrends[0].date, language, 'Asia/Kolkata', { dateStyle: 'medium' })
      const chartTicks = (await page.locator('.recharts-surface text').allTextContents()).join(' ')
      assert.ok(chartTicks.includes(expectedDate), `chart dates use the hospital timezone and selected locale; expected ${expectedDate}, got ${chartTicks}`)
      const bars = page.locator('.recharts-bar-rectangle path')
      await bars.first().scrollIntoViewIfNeeded()
      const firstBar = await bars.first().boundingBox()
      assert.ok(firstBar, 'revenue chart bar is rendered')
      await page.mouse.move(firstBar.x + firstBar.width / 2, firstBar.y + firstBar.height / 2)
      const tooltip = page.locator('.recharts-tooltip-wrapper')
      await tooltip.waitFor({ state: 'visible' })
      assert.ok((await tooltip.innerText()).includes(translate(language, 'Captured collections')), 'chart tooltip series label is localized')
      assert.ok((await tooltip.innerText()).includes(formatCurrency(1250, language, 'INR')), 'chart tooltip value is locale formatted')
      const tooltipStyle = await tooltip.locator('.recharts-default-tooltip').evaluate((node) => ({ background: getComputedStyle(node).backgroundColor, color: getComputedStyle(node.querySelector('.recharts-tooltip-label')).color }))
      assert.deepEqual(tooltipStyle, mode === 'dark' ? { background: 'rgb(36, 52, 66)', color: 'rgb(241, 245, 248)' } : { background: 'rgb(255, 255, 255)', color: 'rgb(23, 37, 54)' }, 'chart tooltip has readable theme contrast')
      if (language === 'hi' && mode === 'dark' && width === 390) await page.screenshot({ path: path.join(shots, 'analytics-tooltip-hi-dark-390.png'), fullPage: true })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Analytics page has no document-level horizontal overflow')
      assert.equal(await page.locator('.stat-card').evaluateAll((cards) => cards.every((card) => card.scrollWidth <= card.clientWidth + 1)), true, 'KPI card content does not overflow at this viewport')
      assert.equal(await page.locator('html').getAttribute('data-mode'), mode)
      if (mode === 'dark') {
        assert.equal(await page.locator('.stat-card .stat-number').first().evaluate((node) => getComputedStyle(node).color), 'rgb(241, 245, 248)', 'dark mode KPI values use a readable foreground')
        const axisFill = await page.locator('.recharts-surface text').first().evaluate((node) => getComputedStyle(node).fill)
        assert.equal(axisFill, 'rgb(192, 204, 214)', `dark mode chart labels use a readable foreground; got ${axisFill}`)
      }
      await page.mouse.move(5, 5)
      await page.screenshot({ path: path.join(shots, `analytics-${language}-${mode}-${width}.png`), fullPage: true })

      delayNextAnalytics = true
      const firstFilterResponse = page.waitForResponse((response) => response.url().includes('/operations/analytics') && new URL(response.url()).searchParams.get('start') === '2026-11-01')
      await page.locator('input[type="date"]').nth(0).fill('2026-11-01')
      const loadingState = page.locator('p[role="status"]')
      await loadingState.waitFor()
      assert.equal(await loadingState.innerText(), translate(language, 'Loading…'), 'loading state is localized')
      await page.screenshot({ path: path.join(shots, `analytics-loading-${language}-${mode}-${width}.png`), fullPage: true })
      releaseDelayedAnalytics?.()
      await firstFilterResponse
      const finalFilterResponse = page.waitForResponse((response) => response.url().includes('/operations/analytics') && new URL(response.url()).searchParams.get('start') === '2026-11-01' && new URL(response.url()).searchParams.get('end') === '2026-11-18')
      await page.locator('input[type="date"]').nth(1).fill('2026-11-18')
      await finalFilterResponse
      await page.waitForFunction(() => document.querySelectorAll('.recharts-bar-rectangle').length > 0)
      assert.ok(queries.some((query) => query.get('start') === '2026-11-01' && query.get('end') === '2026-11-18'), 'date range filters preserve their API values')

      scenario = 'empty'
      const emptyResponse = page.waitForResponse((response) => response.url().includes('/operations/analytics') && new URL(response.url()).searchParams.get('end') === '2026-11-19')
      await page.locator('input[type="date"]').nth(1).fill('2026-11-19')
      await emptyResponse
      await page.getByText(translate(language, 'No revenue captured in this date range.'), { exact: true }).waitFor()
      await page.screenshot({ path: path.join(shots, `analytics-empty-${language}-${mode}-${width}.png`), fullPage: true })

      scenario = 'error'
      const errorResponse = page.waitForResponse((response) => response.url().includes('/operations/analytics') && new URL(response.url()).searchParams.get('end') === '2026-11-20')
      await page.locator('input[type="date"]').nth(1).fill('2026-11-20')
      await errorResponse
      await page.getByRole('alert').getByText(copy[language].error, { exact: true }).waitFor()
      await page.screenshot({ path: path.join(shots, `analytics-error-${language}-${mode}-${width}.png`), fullPage: true })
      assert.deepEqual(pageErrors, [], `browser errors: ${pageErrors.join(' | ')}`)
      await context.close()
    }
  } finally {
    await browser.close()
    server.kill()
  }
})
