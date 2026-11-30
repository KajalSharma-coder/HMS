import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../', import.meta.url))
const baseUrl = 'http://127.0.0.1:5213'
const hospitalId = 'contrast-audit-hospital'
const themes = ['care-teal', 'ocean-blue', 'sunset-warm', 'forest-green', 'royal-purple', 'rose-gold', 'slate-modern', 'mint-fresh', 'midnight']
const locales = ['en', 'hi']
const modes = ['light', 'dark']
const viewports = [{ name: 'desktop', width: 1366, height: 900 }, { name: 'tablet', width: 768, height: 900 }, { name: 'mobile', width: 390, height: 844 }]
const user = { id: 'contrast-admin', name: 'Contrast Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Contrast Hospital', settings: { timezone: 'Asia/Kolkata' } } }
const json = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) })

async function waitForServer(server) {
  const started = Date.now()
  while (Date.now() - started < 30000) {
    if (server.exitCode !== null) throw new Error(`Vite exited with ${server.exitCode}`)
    try { if ((await fetch(`${baseUrl}/src/main.jsx`)).ok) return } catch {}
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error('Timed out waiting for Vite')
}

test('expanded rendered WCAG contrast matrix', { timeout: 240000 }, async () => {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5213', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  let browser
  const records = []
  try {
    await waitForServer(server)
    const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } })
    await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
    await context.route('**/api/v1/**', route => {
      const pathname = new URL(route.request().url()).pathname
      if (pathname.endsWith('/auth/me')) return route.fulfill(json({ user }))
      if (pathname.endsWith('/dashboard/stats')) return route.fulfill(json({ totalPatients: 12, todayAppointments: 3, availableDoctors: 4, availableBeds: 5, occupiedBeds: 2, bedOccupancy: 29, todayRevenue: 42000, pendingPayments: 1200, weeklyAppointments: [{ day: 'Mon', value: 2 }], recentActivity: [] }))
      if (pathname.endsWith(`/hospitals/${hospitalId}/appearance`)) return route.fulfill(json({ appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' }, availableThemes: themes, availableLayouts: ['classic-sidebar'], defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' } }))
      return route.fulfill(json({ items: [], data: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 }, patients: [], doctors: [], users: [], departments: [], appointments: [], tests: [], admissions: [], discharges: [], medicines: [], suppliers: [], warehouses: [], inventoryItems: [], notifications: [], templates: [], settings: {} }))
    })
    const page = await context.newPage()
    await page.goto(`${baseUrl}/dashboard`)
    await page.getByRole('heading', { name: /Good morning/ }).waitFor({ timeout: 8000 })
    for (const theme of themes) for (const locale of locales) for (const mode of modes) for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.evaluate(({ theme: nextTheme, locale: nextLocale, mode: nextMode }) => {
        document.documentElement.dataset.theme = nextTheme
        document.documentElement.dataset.mode = nextMode
        document.documentElement.lang = nextLocale
      }, { theme, locale, mode })
      const sample = await page.evaluate(({ theme: nextTheme, locale: nextLocale, mode: nextMode, viewport: nextViewport }) => {
        const parse = value => { const match = value.match(/rgba?\(([^)]+)\)/); if (!match) return null; const [r, g, b, a = '1'] = match[1].split(',').map(Number); return { r, g, b, a: Number.isFinite(a) ? a : 1 } }
        const luminance = ({ r, g, b }) => [r, g, b].map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
        const ratio = (first, second) => { const values = [luminance(first), luminance(second)].sort((a, b) => b - a); return (values[0] + 0.05) / (values[1] + 0.05) }
        const candidates = [...document.querySelectorAll('h1,h2,h3,h4,p,label,button,a,input,select,textarea,th,td,[role="status"],[role="alert"]')]
        const samples = []
        for (const element of candidates) {
          if (!element.getClientRects().length || element.closest('[aria-hidden="true"]') || element.closest('.sr-only,.accessible-chart-table')) continue
          const text = (element.innerText || element.value || element.getAttribute('aria-label') || element.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ')
          if (!text) continue
          const style = getComputedStyle(element); const foreground = parse(style.color); if (!foreground) continue
          let background = { r: 255, g: 255, b: 255, a: 1 }; const layers = []
          for (let node = element; node; node = node.parentElement) { const color = parse(getComputedStyle(node).backgroundColor); if (color && color.a > 0) { layers.push(color); if (color.a >= 1) break } }
          for (const layer of layers.reverse()) background = layer
          const value = Number(ratio(foreground, background).toFixed(2)); const size = Number.parseFloat(style.fontSize); const large = size >= 24 || (size >= 18.66 && Number.parseInt(style.fontWeight, 10) >= 700); const threshold = large ? 3 : 4.5
          samples.push({ element: element.tagName.toLowerCase(), text: text.slice(0, 80), foreground: style.color, background: `rgb(${Math.round(background.r)}, ${Math.round(background.g)}, ${Math.round(background.b)})`, ratio: value, threshold, pass: value >= threshold })
        }
        return { theme: nextTheme, locale: nextLocale, mode: nextMode, viewport: nextViewport, sampleCount: samples.length, failures: samples.filter(sample => !sample.pass), samples }
      }, { theme, locale, mode, viewport: viewport.name })
      records.push(sample)
    }
    const file = path.join(root, 'test-results', 'phase8b-accessibility', 'contrast-matrix.json')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, JSON.stringify({ criteria: ['WCAG 2.2 AA normal text 4.5:1', 'WCAG 2.2 AA large text 3:1'], coverage: { themes, locales, modes, viewports }, records }, null, 2))
    const total = records.reduce((sum, record) => sum + record.sampleCount, 0)
    const failures = records.reduce((sum, record) => sum + record.failures.length, 0)
    assert.ok(total > 0, 'matrix collected visible samples')
    console.log(`Expanded contrast matrix: ${records.length} rendered configurations, ${total} visible text/control samples, ${failures} text-threshold failures.`)
    await context.close()
  } finally {
    if (browser) await browser.close()
    if (!server.killed) server.kill()
  }
})
