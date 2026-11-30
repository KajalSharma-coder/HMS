import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { translate } from '../src/i18n/messages.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = 'http://127.0.0.1:5210'
const hospitalId = 'date-focus-hospital'
const screenshots = path.join(root, 'test-results', 'phase8b-date-focus')
const reply = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) })
const relativeLuminance = (hex) => {
  const channels = hex.match(/[\da-f]{2}/gi).map((channel) => Number.parseInt(channel, 16) / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}
const contrastRatio = (first, second) => {
  const values = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a)
  return (values[0] + 0.05) / (values[1] + 0.05)
}

async function waitForServer(server) {
  const started = Date.now()
  while (Date.now() - started < 20000) {
    if (server.exitCode !== null) throw new Error(`Vite exited with ${server.exitCode}`)
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('Timed out waiting for the local Vite server')
}

test('date-filter focus indicators work in English/Hindi, light/dark, desktop/mobile', { timeout: 240000 }, async () => {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5210', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  let browser
  try {
    await waitForServer(server)
    browser = await chromium.launch({ headless: true })
    await fs.mkdir(screenshots, { recursive: true })

    for (const language of ['en', 'hi']) for (const mode of ['light', 'dark']) for (const width of [1366, 390]) {
      const height = width < 500 ? 844 : 900
      const context = await browser.newContext({ viewport: { width, height } })
      await context.addInitScript(({ hospitalId, language, mode }) => {
        localStorage.setItem(`hms-customization:${hospitalId}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', language, mode, defaultLanguage: 'en' }))
      }, { hospitalId, language, mode })
      await context.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
      await context.route('**/api/v1/**', async (route) => {
        const { pathname } = new URL(route.request().url())
        if (pathname.endsWith('/auth/me')) return route.fulfill(reply({ user: { id: 'date-focus-admin', name: 'Date Focus Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Test Hospital', settings: { timezone: 'Asia/Kolkata' } } } }))
        if (pathname.endsWith(`/hospitals/${hospitalId}/appearance`)) return route.fulfill(reply({ appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'], defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' } }))
        if (pathname.endsWith('/accounts/summary')) return route.fulfill(reply({ grossCollections: 0, todayCollections: 0, monthlyCollections: 0, outstandingReceivables: 0, pendingPayments: 0, totalRefunds: 0, failedPayments: 0, netCollections: 0, dailyRevenue: [], monthlyRevenue: [], serviceRevenue: [], paymentMethods: [] }))
        if (pathname.endsWith('/accounts/transactions')) return route.fulfill(reply({ transactions: [], pagination: { page: 1, limit: 10, total: 0, pages: 0 } }))
        if (pathname.endsWith('/operations/analytics')) return route.fulfill(reply({ totalPatients: 0, revenueTrends: [], lowStockMedicines: [], nearExpiryMedicines: [] }))
        if (pathname.endsWith('/operations/reports/financial')) return route.fulfill(reply({ period: 'daily', collectionsByPeriod: {}, serviceRevenue: {}, paymentMethods: {} }))
        if (pathname.endsWith('/dashboard/stats')) return route.fulfill(reply({ totalPatients: 0, todayAppointments: 0, availableDoctors: 0, availableBeds: 0, occupiedBeds: 0, bedOccupancy: 0, todayRevenue: 0, pendingPayments: 0, weeklyAppointments: [], recentActivity: [] }))
        return route.fulfill(reply({ items: [], data: [], hospitals: [], pagination: { page: 1, limit: 10, total: 0, pages: 0 } }))
      })

      const page = await context.newPage()
      await page.goto(`${base}/dashboard`)
      await page.locator('.welcome-row h1').waitFor()
      assert.equal(await page.locator('html').getAttribute('lang'), language)
      assert.equal(await page.locator('html').getAttribute('data-mode'), mode)

      async function openView(name) {
        if (width < 761 && !(await page.locator('.sidebar').evaluate((node) => node.classList.contains('mobile-open')))) {
          await page.getByRole('button', { name: 'Open navigation' }).click()
        }
        await page.locator('.nav-item').filter({ hasText: translate(language, name) }).first().click()
        await page.locator('.page-content').waitFor()
        await page.locator('input.date-filter-focus').first().waitFor({ state: 'visible' })
      }

      async function verifyControl(input, id, screenshot) {
        assert.equal(await input.getAttribute('type'), 'date', `${id} preserves a native date input`)
        const initialRect = await input.boundingBox()
        assert.ok(initialRect, `${id} is rendered in the viewport`)
        await page.evaluate(() => document.activeElement?.blur())
        let focused = false
        for (let index = 0; index < 150; index += 1) {
          await page.keyboard.press('Tab')
          focused = await input.evaluate((node) => document.activeElement === node)
          if (focused) break
        }
        assert.equal(focused, true, `${id} is reachable by Tab`)
        async function assertFocusStyle(key) {
          const result = await input.evaluate((node) => {
            const style = getComputedStyle(node)
            const rect = node.getBoundingClientRect()
            return {
              visible: node.matches(':focus-visible'),
              outlineStyle: style.outlineStyle,
              outlineWidth: Number.parseFloat(style.outlineWidth),
              outlineColor: style.outlineColor,
              shadow: style.boxShadow,
              rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
              showPicker: typeof node.showPicker === 'function',
              clipped: [...(function* () { for (let parent = node.parentElement; parent; parent = parent.parentElement) yield parent })()].some((parent) => {
                const style = getComputedStyle(parent)
                if (!['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX) && !['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY)) return false
                const bounds = parent.getBoundingClientRect()
                return rect.left - 6 < bounds.left || rect.right + 6 > bounds.right || rect.top - 6 < bounds.top || rect.bottom + 6 > bounds.bottom
              }),
            }
          })
          assert.equal(result.visible, true, `${id} is focus-visible after ${key}`)
          assert.equal(result.outlineStyle, 'solid', `${id} has a solid focus ring after ${key}`)
          assert.ok(result.outlineWidth >= 3, `${id} focus ring is at least 3px`)
          assert.equal(result.outlineColor, mode === 'dark' ? 'rgb(168, 255, 241)' : 'rgb(7, 94, 100)', `${id} uses the accessible outline color for ${mode} mode`)
          assert.match(result.shadow, /5px/, `${id} has the intended 5px outer halo`)
        const focusColor = mode === 'dark' ? '#a8fff1' : '#075e64'
        const adjacentSurfaces = mode === 'dark' ? ['#111a23', '#1b2733'] : ['#ffffff', '#f4f7f9']
        for (const surface of adjacentSurfaces) assert.ok(contrastRatio(focusColor, surface) >= 3, `${id} focus indicator contrast against ${surface} is at least 3:1`)
          assert.deepEqual(result.rect, { x: initialRect.x, y: initialRect.y, width: initialRect.width, height: initialRect.height }, `${id} focus does not shift layout`)
          assert.equal(result.clipped, false, `${id} focus ring is not clipped by an ancestor`)
          return result
        }
        const focusedStyle = await assertFocusStyle('Tab')
        if (screenshot) await page.screenshot({ path: path.join(screenshots, `${id}-${language}-${mode}-${width}.png`) })

        await page.keyboard.press('Shift+Tab')
        assert.equal(await input.evaluate((node) => document.activeElement === node), false, `${id} moves backward with Shift+Tab`)
        assert.equal(await input.evaluate((node) => node.matches(':focus-visible')), false, `${id} indicator disappears after focus leaves`)
        await page.keyboard.press('Tab')
        assert.equal(await input.evaluate((node) => document.activeElement === node), true, `${id} is reachable again with Tab`)
        await assertFocusStyle('Shift+Tab then Tab')

        await input.evaluate((node) => {
          node.__focusAuditKeys = []
          node.addEventListener('keydown', (event) => node.__focusAuditKeys.push({ key: event.key, prevented: event.defaultPrevented }), { once: false })
        })
        await input.press('Enter')
        await page.keyboard.press('Escape')
        await input.press('Space')
        await page.keyboard.press('Escape')
        const keyEvents = await input.evaluate((node) => node.__focusAuditKeys)
        assert.ok(keyEvents.some((event) => event.key === 'Enter' && !event.prevented), `${id} does not cancel native Enter behavior`)
        assert.ok(keyEvents.some((event) => event.key === ' ' && !event.prevented), `${id} does not cancel native Space behavior`)
        assert.equal(await input.evaluate((node) => typeof node.showPicker === 'function'), focusedStyle.showPicker, `${id} retains native date-picker support`)
        await input.fill('2026-11-20')
        assert.equal(await input.inputValue(), '2026-11-20', `${id} still accepts a native date value`)
        await page.keyboard.press('Shift+Tab')
        assert.equal(await input.evaluate((node) => document.activeElement === node), false, `${id} can leave after native date-key testing`)
        assert.equal(await input.evaluate((node) => node.matches(':focus-visible')), false, `${id} focus ring clears when Tab leaves`)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${id} does not create horizontal overflow`)
      }

      await openView('Accounts Dashboard')
      const accountsFrom = page.locator('input.date-filter-focus').first()
      await verifyControl(accountsFrom, 'accounts-from', language === 'en' && mode === 'light' || language === 'hi' && mode === 'dark')

      await openView('Hospital Analytics')
      const analyticsFrom = page.locator('input.date-filter-focus').first()
      await verifyControl(analyticsFrom, 'operations-analytics-from', language === 'en' && mode === 'light' || language === 'hi' && mode === 'dark')

      await openView('Financial Reports')
      const financialInputs = page.locator('input.date-filter-focus')
      assert.equal(await financialInputs.count(), 2, 'Financial Reports exposes exactly its From and To date filters')
      await verifyControl(financialInputs.nth(0), 'financial-reports-from', language === 'en' && mode === 'light' || language === 'hi' && mode === 'dark')
      await verifyControl(financialInputs.nth(1), 'financial-reports-to', language === 'en' && mode === 'light' || language === 'hi' && mode === 'dark')
      await context.close()
    }
  } finally {
    if (browser) await browser.close()
    if (!server.killed) server.kill()
  }
})
