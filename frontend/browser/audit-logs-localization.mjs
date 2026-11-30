import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { formatDateTime, formatNumber, translate } from '../src/i18n/messages.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = 'http://127.0.0.1:5201'
const hospitalId = 'audit-localization-hospital'
const actorId = '64f000000000000000000001'
const shots = path.join(root, 'test-results', 'phase8a', 'audit-logs')

const copy = {
  en: {
    title: 'Audit Logs', page1: 'Page 1 of 2', page2: 'Page 2 of 2',
    createPatient: 'Patient created', testCompleted: 'Test booking completed', transferDispatched: 'Stock transfer dispatched',
    unknownAction: 'custom.audit.action', actor: 'Stored Audit Actor', actorEmail: 'audit.actor@example.invalid',
    actionFilter: 'patient.create', moduleFilter: 'Patient', metadataValue: 'pending',
  },
  hi: {
    title: 'ऑडिट लॉग', page1: 'पृष्ठ 1 / 2', page2: 'पृष्ठ 2 / 2',
    createPatient: 'मरीज़ बनाया गया', testCompleted: 'जाँच बुकिंग पूरी हुई', transferDispatched: 'स्टॉक स्थानांतरण भेजा गया',
    unknownAction: 'custom.audit.action', actor: 'Stored Audit Actor', actorEmail: 'audit.actor@example.invalid',
    actionFilter: 'patient.create', moduleFilter: 'Patient', metadataValue: 'pending',
  },
}

const json = (body, status = 200, contentType = 'application/json') => ({ status, contentType, body: contentType === 'application/json' ? JSON.stringify(body) : body })
const auditRows = Array.from({ length: 26 }, (_, index) => {
  const actionCycle = ['patient.create', 'test_booking.completed', 'inventory.transfer.dispatchd', 'custom.audit.action', 'accounts.refund.request', 'user.update']
  const resourceCycle = ['Patient', 'TestBooking', 'StockTransfer', 'CustomEntity', 'Refund', 'User']
  const action = index === 0 ? 'patient.create' : actionCycle[index % actionCycle.length]
  const resource = index === 0 ? 'Patient' : resourceCycle[index % resourceCycle.length]
  const createdAt = new Date(Date.UTC(2026, 10, 19, 10, 0, 0) - index * 60_000).toISOString()
  return {
    _id: `audit-row-${index + 1}`,
    actor: { _id: actorId, name: copy.en.actor, email: copy.en.actorEmail, role: 'secret-role-value' },
    hospital: 'private-hospital-id',
    action,
    resource,
    resourceId: index === 0 ? 'PAT-REC-0001' : `REF-REC-${String(index + 1).padStart(4, '0')}`,
    ip: '198.51.100.77',
    createdAt,
    metadata: index === 0 ? { status: 'active', fromStatus: 'pending', toStatus: 'active', count: 2, mode: 'standard', resourceType: 'Patient' } : {},
  }
})

async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5201', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const startedAt = Date.now()
  while (Date.now() - startedAt < 20000) {
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('Audit Logs browser test Vite startup timeout')
}

test('Audit Logs localize rendered events, filters, details, paging and states without exposing extra fields', { timeout: 240000 }, async () => {
  const server = await startServer()
  const browser = await chromium.launch({ headless: true })
  await fs.mkdir(shots, { recursive: true })
  try {
    for (const language of ['en', 'hi']) for (const mode of ['light', 'dark']) for (const width of [1440, 768, 390]) {
      const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, acceptDownloads: true })
      await context.addInitScript(({ scope, lang, colorMode }) => {
        localStorage.setItem(`hms-customization:${scope}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', mode: colorMode, language: lang, defaultLanguage: 'en' }))
      }, { scope: hospitalId, lang: language, colorMode: mode })
      const page = await context.newPage()
      const pageErrors = []
      page.on('pageerror', (error) => pageErrors.push(error.message))
      let scenario = 'list'
      let delayNextList = false
      let releaseDelayedList
      let exportAllowed = false
      let listRequests = 0
      let exportRequests = 0
      const requests = []

      await page.route('**/api/v1/**', async (route) => {
        const request = route.request()
        const endpoint = new URL(request.url()).pathname.replace('/api/v1', '')
        const user = { id: 'audit-user', name: 'Audit User', role: 'accountant', hospital: { id: hospitalId, name: 'Example Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: ['audit:view'] }
        if (endpoint === '/auth/me') return route.fulfill(json({ success: true, data: { user } }))
        if (endpoint === `/hospitals/${hospitalId}/appearance` && request.method() === 'GET') return route.fulfill(json({ success: true, data: { appearance: { theme: 'care-teal', layout: 'classic-sidebar', language }, defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'] } }))
        if (endpoint === '/dashboard/stats') return route.fulfill(json({ success: true, data: {} }))
        if (endpoint === '/operations/audit') {
          const query = new URL(request.url()).searchParams
          requests.push(query)
          if (query.get('format') === 'csv') {
            exportRequests += 1
            if (!exportAllowed) return route.fulfill(json({ success: false, message: 'Export permission required' }, 403))
            return route.fulfill(json('Date,Actor,Action,Module,Resource ID\n2026-11-19,Stored Audit Actor,patient.create,Patient,PAT-REC-0001', 200, 'text/csv'))
          }
          listRequests += 1
          if (delayNextList) {
            delayNextList = false
            await new Promise((resolve) => { releaseDelayedList = resolve })
          }
          if (scenario === 'error') return route.fulfill(json({ success: false, message: 'Sensitive internal audit query trace 7315' }, 503))
          if (scenario === 'empty') return route.fulfill(json({ success: true, items: [], page: Number(query.get('page') || 1), limit: 25, total: 0 }))
          if (query.get('actor') && query.get('actor') !== actorId) return route.fulfill(json({ success: false, message: 'Invalid user filter' }, 400))
          let filtered = [...auditRows].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
          if (query.get('actor')) filtered = filtered.filter((row) => row.actor._id === query.get('actor'))
          if (query.get('action')) filtered = filtered.filter((row) => row.action.toLowerCase().includes(query.get('action').toLowerCase()))
          if (query.get('module')) filtered = filtered.filter((row) => row.resource.toLowerCase().includes(query.get('module').toLowerCase()))
          const limit = Number(query.get('limit') || 25)
          const pageNumber = Number(query.get('page') || 1)
          const items = filtered.slice((pageNumber - 1) * limit, pageNumber * limit).map(({ _id, actor, action, resource, resourceId, createdAt, metadata }) => ({ _id, actor, action, resource, resourceId, createdAt, metadata }))
          return route.fulfill(json({ success: true, items, page: pageNumber, limit, total: filtered.length }))
        }
        return route.fulfill(json({ success: true, data: {}, items: [], total: 0 }))
      })

      await page.goto(`${base}/dashboard`)
      await page.getByRole('heading').first().waitFor({ timeout: 12000 })
      if (width < 600) await page.getByRole('button', { name: translate(language, 'Open navigation'), exact: true }).click()
      await page.getByRole('navigation').getByRole('button', { name: translate(language, 'Audit Logs'), exact: true }).click()
      await page.getByRole('heading', { name: copy[language].title, level: 2 }).waitFor()
      await page.getByRole('columnheader', { name: translate(language, 'When'), exact: true }).waitFor()
      await page.getByRole('columnheader', { name: translate(language, 'Action'), exact: true }).waitFor()
      await page.getByRole('columnheader', { name: translate(language, 'Module'), exact: true }).waitFor()

      const firstRow = page.locator('tbody tr').first()
      await firstRow.waitFor()
      assert.equal(await firstRow.locator('td').nth(2).innerText(), copy[language].createPatient, 'known action category is translated')
      assert.equal(await firstRow.locator('td').nth(3).innerText(), translate(language, 'Patient'), 'resource category is translated')
      assert.equal(await firstRow.locator('td').nth(0).innerText(), formatDateTime(auditRows[0].createdAt, language, 'Asia/Kolkata'), 'timestamp respects locale and hospital timezone')
      assert.equal(await firstRow.locator('summary').innerText(), 'PAT-REC-0001', 'record reference is preserved as business data')
      assert.equal(await page.getByText(copy[language].testCompleted, { exact: true }).count(), auditRows.slice(0, 25).filter((row) => row.action === 'test_booking.completed').length, 'test booking action is translated')
      assert.equal(await page.getByText(copy[language].transferDispatched, { exact: true }).count(), auditRows.slice(0, 25).filter((row) => row.action === 'inventory.transfer.dispatchd').length, 'stock transfer action is translated')
      assert.equal(await page.getByText(copy[language].unknownAction, { exact: true }).count(), auditRows.slice(0, 25).filter((row) => row.action === 'custom.audit.action').length, 'unknown action safely falls back to its stored code')
      if (width < 600) {
        const tableScroller = page.locator('table').first().locator('xpath=..')
        const beforeScroll = await tableScroller.evaluate((element) => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }))
        assert.ok(beforeScroll.scrollWidth > beforeScroll.clientWidth, 'mobile audit table remains inside a horizontally scrollable wrapper')
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'mobile table does not create page-level horizontal overflow')
        await tableScroller.evaluate((element) => { element.scrollLeft = element.scrollWidth })
        const endScroll = await tableScroller.evaluate((element) => ({ scrollLeft: element.scrollLeft, wrapper: element.getBoundingClientRect().toJSON(), lastCell: element.querySelector('tbody tr td:last-child').getBoundingClientRect().toJSON() }))
        assert.ok(endScroll.scrollLeft > 0, 'mobile audit table can be scrolled horizontally')
        assert.ok(endScroll.lastCell.right <= endScroll.wrapper.right + 1, 'reference column is reachable inside the mobile table wrapper')
        await page.screenshot({ path: path.join(shots, `audit-table-scroll-${language}-${mode}-${width}.png`), fullPage: true })
        await tableScroller.evaluate((element) => { element.scrollLeft = 0 })
      }
      const renderedText = await page.locator('body').innerText()
      for (const hiddenValue of [copy[language].actorEmail, 'secret-role-value', 'private-hospital-id', '198.51.100.77']) assert.equal(renderedText.includes(hiddenValue), false, `sensitive or unused actor/audit field is not rendered: ${hiddenValue}`)

      await firstRow.locator('summary').click()
      const details = await firstRow.locator('pre').innerText()
      assert.ok(details.includes('"fromStatus": "pending"') && details.includes('"toStatus": "active"'), 'allow-listed event metadata remains raw and unchanged')
      assert.equal(details.includes('actorEmail'), false, 'redacted metadata stays absent')

      assert.equal(await page.getByText(translate(language, 'Page {page} of {pages}', { page: formatNumber(1, language), pages: formatNumber(2, language) }), { exact: true }).count(), 1, 'pagination summary is localized')
      const pageTwoResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && new URL(response.url()).searchParams.get('page') === '2')
      await page.getByRole('button', { name: translate(language, 'Next'), exact: true }).click()
      await pageTwoResponse
      await page.getByText('REF-REC-0026', { exact: true }).waitFor()
      assert.equal(await page.getByText(translate(language, 'Page {page} of {pages}', { page: formatNumber(2, language), pages: formatNumber(2, language) }), { exact: true }).count(), 1)
      const pageOneResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && new URL(response.url()).searchParams.get('page') === '1')
      await page.getByRole('button', { name: translate(language, 'Previous'), exact: true }).click()
      await pageOneResponse
      await page.getByText('PAT-REC-0001', { exact: true }).waitFor()

      delayNextList = true
      const actorResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && new URL(response.url()).searchParams.get('actor') === actorId)
      await page.getByLabel(translate(language, 'Filter by user ID'), { exact: true }).fill(actorId)
      const loading = page.locator('p[role="status"]')
      await loading.waitFor()
      assert.equal(await loading.innerText(), translate(language, 'Loading…'), 'loading status is localized')
      await page.screenshot({ path: path.join(shots, `audit-loading-${language}-${mode}-${width}.png`), fullPage: true })
      releaseDelayedList?.()
      await actorResponse

      const actionResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && new URL(response.url()).searchParams.get('action') === copy[language].actionFilter)
      await page.getByLabel(translate(language, 'Filter audit action'), { exact: true }).fill(copy[language].actionFilter)
      await actionResponse
      const moduleResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && new URL(response.url()).searchParams.get('module') === copy[language].moduleFilter)
      await page.getByLabel(translate(language, 'Filter audit module'), { exact: true }).fill(copy[language].moduleFilter)
      await moduleResponse
      const from = page.locator('input[type="date"]').nth(0)
      const to = page.locator('input[type="date"]').nth(1)
      const dateResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && new URL(response.url()).searchParams.get('start') === '2026-11-01' && new URL(response.url()).searchParams.get('end') === '2026-11-19')
      await from.fill('2026-11-01')
      await to.fill('2026-11-19')
      await dateResponse
      assert.ok(requests.some((query) => query.get('actor') === actorId && query.get('action') === copy[language].actionFilter && query.get('module') === copy[language].moduleFilter && query.get('start') === '2026-11-01' && query.get('end') === '2026-11-19'), 'search filters and date range reach the API unchanged')
      await page.screenshot({ path: path.join(shots, `audit-list-${language}-${mode}-${width}.png`), fullPage: true })

      if (language === 'en' && mode === 'light' && width === 1440) {
        exportAllowed = true
        const downloadPromise = page.waitForEvent('download')
        await page.getByRole('button', { name: translate(language, 'Export CSV'), exact: true }).click()
        const download = await downloadPromise
        assert.equal(download.suggestedFilename(), 'audit-log.csv')
        assert.equal(exportRequests, 1, 'successful export request count')
      }
      if (language === 'hi' && mode === 'dark' && width === 390) {
        await page.getByRole('button', { name: translate(language, 'Export CSV'), exact: true }).click()
        await page.getByRole('alert').getByText(translate(language, 'Export permission required'), { exact: true }).waitFor()
        assert.equal(exportRequests, 1, 'permission-denied export request count')
        await page.screenshot({ path: path.join(shots, 'audit-export-denied-hi-dark-390.png'), fullPage: true })
      }

      scenario = 'empty'
      const emptyResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && response.status() === 200)
      await page.getByLabel(translate(language, 'Filter audit module'), { exact: true }).fill('NoMatchingModule')
      await emptyResponse
      await page.getByText(translate(language, 'No records found.'), { exact: true }).waitFor()
      await page.screenshot({ path: path.join(shots, `audit-empty-${language}-${mode}-${width}.png`), fullPage: true })

      scenario = 'error'
      const errorResponse = page.waitForResponse((response) => response.url().includes('/operations/audit') && response.status() === 503)
      await page.getByLabel(translate(language, 'Filter audit module'), { exact: true }).fill('ErrorScenario')
      await errorResponse
      await page.getByRole('alert').getByText(translate(language, 'Unable to load audit logs.'), { exact: true }).waitFor()
      assert.equal((await page.locator('body').innerText()).includes('Sensitive internal audit query trace 7315'), false, 'unknown server details are not exposed in audit UI')
      await page.screenshot({ path: path.join(shots, `audit-error-${language}-${mode}-${width}.png`), fullPage: true })
      assert.deepEqual(pageErrors, [], 'Audit Logs rendered without browser exceptions')
      await context.close()
    }

    const deniedContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    await deniedContext.addInitScript(({ scope }) => localStorage.setItem(`hms-customization:${scope}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', mode: 'light', language: 'en', defaultLanguage: 'en' })), { scope: hospitalId })
    const deniedPage = await deniedContext.newPage()
    let deniedAuditRequests = 0
    await deniedPage.route('**/api/v1/**', async (route) => {
      const endpoint = new URL(route.request().url()).pathname.replace('/api/v1', '')
      const user = { id: 'restricted-user', role: 'receptionist', hospital: { id: hospitalId, name: 'Example Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: [] }
      if (endpoint === '/auth/me') return route.fulfill(json({ success: true, data: { user } }))
      if (endpoint === `/hospitals/${hospitalId}/appearance`) return route.fulfill(json({ success: true, data: { appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' } } }))
      if (endpoint === '/dashboard/stats') return route.fulfill(json({ success: true, data: {} }))
      if (endpoint === '/operations/audit') deniedAuditRequests += 1
      return route.fulfill(json({ success: true, data: {}, items: [], total: 0 }))
    })
    await deniedPage.goto(`${base}/dashboard`)
    await deniedPage.getByRole('heading').first().waitFor()
    assert.equal(await deniedPage.getByRole('navigation').getByRole('button', { name: 'Audit Logs', exact: true }).count(), 0, 'navigation hides Audit Logs without audit:view')
    assert.equal(deniedAuditRequests, 0, 'no audit data request occurs without view permission')
    await deniedContext.close()
  } finally {
    await browser.close()
    server.kill()
  }
})
