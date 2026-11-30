import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { themes, layouts } from '../src/customization/presets.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = 'http://127.0.0.1:5205'
const hospitalId = 'phase8b-performance-hospital'
const user = { id: 'perf-admin', name: 'Performance Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Synthetic Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: ['analytics:view', 'notifications:view'] }
const stats = { totalPatients: 125, todayAppointments: 12, availableDoctors: 8, availableBeds: 34, occupiedBeds: 16, bedOccupancy: 32, todayRevenue: 42750, pendingPayments: 3200, weeklyAppointments: [{ day: 'Mon', value: 4 }, { day: 'Tue', value: 8 }, { day: 'Wed', value: 5 }, { day: 'Thu', value: 9 }, { day: 'Fri', value: 6 }, { day: 'Sat', value: 7 }, { day: 'Sun', value: 2 }], recentActivity: [] }
const analytics = { totalPatients: 125, newPatients: 12, appointmentVolume: 40, completedAppointments: 31, completionRate: 0.775, cancellationRate: 0.04, admissions: 4, discharges: 3, laboratoryBookings: 14, pharmacySales: 18000, capturedRevenuePaise: 4275000, refundsPaise: 2500, outstandingPayments: 9, outstandingAmountPaise: 320000, occupiedBeds: 16, bedOccupancy: 32, revenueTrends: Array.from({ length: 14 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}T06:30:00.000Z`, amountPaise: 125000 + i * 1000, serviceType: 'appointment' })), lowStockMedicines: [], nearExpiryMedicines: [], inventoryAlerts: [], doctorWorkload: [], departmentPerformance: [] }
const response = (data) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) })

async function waitForServer(server) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Vite preview exited with ${server.exitCode}`)
    try { if ((await fetch(base)).ok) return } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error('Timed out waiting for the local production preview')
}

function percentile(values, percent) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(percent * sorted.length) - 1)].toFixed(1))
}

async function installMockApi(page, apiTimings) {
  await page.route('**/api/v1/**', async (route) => {
    const started = Date.now()
    const { pathname } = new URL(route.request().url())
    let result
    if (pathname.endsWith('/auth/me')) result = response({ user })
    else if (pathname.endsWith('/dashboard/stats')) result = response(stats)
    else if (pathname.endsWith(`/hospitals/${hospitalId}/appearance`)) result = response({ appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' }, availableThemes: themes.map(x => x.id), availableLayouts: layouts.map(x => x.id), defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' } })
    else if (pathname.endsWith('/operations/analytics')) result = response(analytics)
    else if (pathname.endsWith('/notifications/dashboard')) result = response({ total: 16, sent: 12, delivered: 10, failed: 1, pending: 3, deliveryRate: 0.83 })
    else if (pathname.endsWith('/notifications')) result = response({ notifications: [] })
    else if (pathname.endsWith('/public/hospitals/clinic-demo')) result = response({ hospital: { name: 'Synthetic Hospital', logoUrl: '', bannerUrl: '', welcomeMessage: '', primaryColor: '#176c75', secondaryColor: '#56b6a5', theme: 'care-teal', defaultLanguage: 'en', timezone: 'Asia/Kolkata', today: '2026-11-19', lastBookingDate: '2027-02-17' } })
    else if (pathname.endsWith('/public/hospitals/clinic-demo/departments')) result = response({ departments: [] })
    else if (pathname.endsWith('/public/hospitals/clinic-demo/doctors')) result = response({ doctors: [] })
    else result = response({ items: [], data: [], hospitals: [], patients: [], doctors: [], departments: [], notifications: [], templates: [], stats: {}, pagination: { page: 1, limit: 25, total: 0, pages: 0 } })
    await route.fulfill(result)
    apiTimings.push(Date.now() - started)
  })
}

async function collectPageMetrics(page) {
  return page.evaluate(() => {
    const navigation = performance.getEntriesByType('navigation')[0]
    const scripts = performance.getEntriesByType('resource').filter(entry => entry.initiatorType === 'script' && new URL(entry.name).origin === location.origin)
    return {
      lcpMs: window.__phase8bMetrics.lcp.at(-1) ?? null,
      cls: Number(window.__phase8bMetrics.cls.toFixed(4)),
      eventTimingMaxMs: window.__phase8bMetrics.events.length ? Math.max(...window.__phase8bMetrics.events) : null,
      navigation: navigation ? { responseStartMs: Number(navigation.responseStart.toFixed(1)), domContentLoadedMs: Number(navigation.domContentLoadedEventEnd.toFixed(1)), loadEventMs: Number(navigation.loadEventEnd.toFixed(1)), transferBytes: navigation.transferSize, decodedDocumentBytes: navigation.decodedBodySize } : null,
      scriptCount: scripts.length,
      scriptTransferBytes: scripts.reduce((sum, entry) => sum + entry.transferSize, 0),
      scriptDecodedBytes: scripts.reduce((sum, entry) => sum + entry.decodedBodySize, 0),
      supportedObservers: window.__phase8bMetrics.supported,
    }
  })
}

const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1', '--port', '5205', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
let browser
try {
  await waitForServer(server)
  const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  const edgePath = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  const executablePath = await fs.stat(chromePath).then(() => chromePath).catch(() => edgePath)
  browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const results = []
  for (let iteration = 1; iteration <= 5; iteration += 1) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    const apiTimings = []
    await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.hostname === 'fonts.googleapis.com') return route.fulfill({ status: 200, contentType: 'text/css', body: '' })
      if (url.protocol.startsWith('http') && url.origin !== base) return route.abort()
      return route.continue()
    })
    await page.addInitScript(() => {
      const metrics = window.__phase8bMetrics = { lcp: [], cls: 0, events: [], supported: PerformanceObserver.supportedEntryTypes || [] }
      if (metrics.supported.includes('largest-contentful-paint')) new PerformanceObserver(list => { list.getEntries().forEach(entry => metrics.lcp.push(Number(entry.startTime.toFixed(1)))) }).observe({ type: 'largest-contentful-paint', buffered: true })
      if (metrics.supported.includes('layout-shift')) new PerformanceObserver(list => { list.getEntries().forEach(entry => { if (!entry.hadRecentInput) metrics.cls += entry.value }) }).observe({ type: 'layout-shift', buffered: true })
      if (metrics.supported.includes('event')) new PerformanceObserver(list => { list.getEntries().forEach(entry => { if (entry.interactionId) metrics.events.push(Number(entry.duration.toFixed(1))) }) }).observe({ type: 'event', buffered: true, durationThreshold: 16 })
    })
    await installMockApi(page, apiTimings)
    const started = Date.now()
    const home = await page.goto(`${base}/dashboard`, { waitUntil: 'load' })
    assert.equal(home?.status(), 200, 'production preview serves dashboard shell')
    await page.getByRole('heading', { name: /Good morning/ }).waitFor()
    const dashboardReadyMs = Date.now() - started
    await page.waitForTimeout(300)
    const dashboard = await collectPageMetrics(page)

    const transitions = []
    for (const [label, heading] of [['analytics', 'Hospital Analytics'], ['notifications', 'Notifications']]) {
      const began = Date.now()
      await page.getByRole('navigation').getByRole('button', { name: label === 'analytics' ? 'Hospital Analytics' : 'Notifications', exact: true }).click()
      await page.getByRole('heading', { name: heading }).first().waitFor({ timeout: 10000 })
      await page.waitForTimeout(100)
      transitions.push({ route: label, clickToHeadingMs: Date.now() - began })
    }
    const portalStarted = Date.now()
    const portal = await context.newPage()
    await installMockApi(portal, apiTimings)
    await portal.goto(`${base}/portal/clinic-demo`, { waitUntil: 'load' })
    await portal.getByRole('heading', { name: 'Care starts here' }).waitFor()
    transitions.push({ route: 'patient portal', clickToHeadingMs: Date.now() - portalStarted })
    await page.waitForTimeout(200)
    const interactionMetrics = await collectPageMetrics(page)
    results.push({ iteration, dashboardReadyMs, dashboard, transitions, interactionMetrics, apiMockCount: apiTimings.length, apiMockP95Ms: percentile(apiTimings, 0.95) })
    await context.close()
  }
  const report = {
    conditions: { environment: 'local Vite production preview', browser: await browser.version(), viewport: '1366x768 CSS px', repetitions: 5, context: 'fresh browser context per repetition', api: 'deterministic Playwright route mocks; no backend', externalNetwork: 'blocked except the mocked Google Fonts stylesheet', measure: 'Navigation Timing, PerformanceObserver LCP/CLS and Event Timing samples; click-to-heading route transition', browserCache: 'fresh isolated context, no shared browser storage' },
    summary: Object.fromEntries(['dashboard', 'analytics', 'notifications', 'patient portal'].map(route => {
      const values = results.flatMap(result => route === 'dashboard' ? [result.dashboardReadyMs] : result.transitions.filter(item => item.route === route).map(item => item.clickToHeadingMs)).filter(Number.isFinite)
      return [route, { samples: values.length, medianMs: percentile(values, 0.5), p95Ms: percentile(values, 0.95) }]
    })),
    vitals: { dashboardLcpMs: results.map(x => x.dashboard.lcpMs), dashboardCls: results.map(x => x.dashboard.cls), eventTimingMaxMs: results.map(x => x.interactionMetrics.eventTimingMaxMs), eventTimingSupported: results[0]?.interactionMetrics.supportedObservers.includes('event') },
    assets: results.map(x => ({ iteration: x.iteration, sameOriginScriptCount: x.dashboard.scriptCount, sameOriginScriptTransferBytes: x.dashboard.scriptTransferBytes, sameOriginScriptDecodedBytes: x.dashboard.scriptDecodedBytes })),
    apiMocks: { countPerIteration: results.map(x => x.apiMockCount), mockedResponseP95Ms: results.map(x => x.apiMockP95Ms) },
    runs: results,
  }
  const output = path.join(root, 'test-results', 'phase8b-performance.json')
  await fs.mkdir(path.dirname(output), { recursive: true })
  await fs.writeFile(output, JSON.stringify(report, null, 2))
  process.stdout.write(`${JSON.stringify({ output, conditions: report.conditions, summary: report.summary, vitals: report.vitals, assets: report.assets, apiMocks: report.apiMocks }, null, 2)}\n`)
} finally {
  if (browser) await browser.close()
  if (!server.killed) server.kill()
}
