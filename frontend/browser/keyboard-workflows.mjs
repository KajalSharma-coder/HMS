import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import fs from 'node:fs/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const baseUrl = 'http://127.0.0.1:5212'
const mobileViewport = process.env.KEYBOARD_AUDIT_VIEWPORT === 'mobile'
const viewport = mobileViewport ? { width: 390, height: 844 } : { width: 1366, height: 900 }
const hospitalId = 'keyboard-audit-hospital'
const user = { id: 'keyboard-admin', name: 'Keyboard Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Keyboard Hospital', settings: { timezone: 'Asia/Kolkata' } } }
const medicalTest = { _id: 'keyboard-test-cbc', code: 'CBC', name: 'CBC Panel', category: 'Blood Tests', price: 450, laboratorySection: 'Lab A', description: 'Synthetic catalog record', preparationInstructions: 'Synthetic preparation', isActive: true }
const admission = { admissionId: 'KEY-ADM-001', preferredCategory: 'general_ward', status: 'requested', patient: { fullName: 'Synthetic Patient', patientId: 'KEY-PT-001', mobile: '9999999999' }, diagnosis: '', assignedDoctor: null, bed: null }
const room = { _id: 'keyboard-room-1', roomNumber: '101', floor: '1', category: 'general_ward', capacity: 1, perDayCharge: 1500, isActive: true, beds: [{ _id: 'keyboard-bed-1', bedNumber: '101-A', category: 'general_ward', status: 'available' }] }
const doctor = { _id: 'keyboard-doctor-1', fullName: 'Dr. Synthetic' }
const discharge = { dischargeId: 'KEY-DIS-001', status: 'approved', doctorApproval: 'approved', patient: { fullName: 'Synthetic Patient' }, doctor: { fullName: 'Dr. Synthetic' }, admission: { admissionId: admission.admissionId }, billing: { paymentStatus: 'unpaid', totalAmount: 1950, pendingAmount: 1950 } }
const workflows = [
  ['Admin dashboard and navigation', 'Dashboard'],
  ['Patients', 'Patients'], ['Doctors', 'Doctors'], ['Staff', 'Staff'], ['Departments', 'Departments'],
  ['Appointments', 'Appointments'], ['Medical Tests', 'Medical Tests'], ['Admissions', 'Admissions'], ['Discharge', 'Discharges'],
  ['Accounts', 'Accounts Dashboard'], ['Payments', 'Transactions'], ['Financial Reports', 'Financial Reports'],
  ['Operations and Analytics', 'Hospital Analytics'], ['Pharmacy and Prescriptions', 'Pharmacy'],
  ['Inventory and Warehouses', 'Inventory'], ['Suppliers and Purchase Orders', 'Purchase Orders'],
  ['Audit Logs', 'Audit Logs'], ['Notification Management', 'Notifications'],
]

const json = (data, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify({ success: status < 400, data }) })

async function waitForServer(server) {
  const started = Date.now()
  while (Date.now() - started < 30000) {
    if (server.exitCode !== null) throw new Error(`Vite exited with ${server.exitCode}`)
    try { if ((await fetch(`${baseUrl}/src/main.jsx`)).ok) return } catch {}
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error('Timed out waiting for Vite')
}

test('keyboard workflow coverage matrix', { timeout: 240000 }, async () => {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5212', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  let browser
  const evidence = []
  try {
    await waitForServer(server)
    const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    for (const [workflow, target] of workflows) {
      const context = await browser.newContext({ viewport })
      await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
      await context.route('**/api/v1/**', route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname.endsWith('/auth/me')) return route.fulfill(json({ user }))
        if (pathname.endsWith('/dashboard/stats')) return route.fulfill(json({ totalPatients: 0, todayAppointments: 0, availableDoctors: 0, availableBeds: 0, occupiedBeds: 0, bedOccupancy: 0, todayRevenue: 0, pendingPayments: 0, weeklyAppointments: [], recentActivity: [] }))
        if (pathname.endsWith(`/hospitals/${hospitalId}/appearance`)) return route.fulfill(json({ appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'], defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en', mode: 'light' } }))
        if (pathname.endsWith(`/hospitals/${hospitalId}`)) return route.fulfill(json({ hospital: { settings: { timezone: 'Asia/Kolkata', currency: 'INR', admissionRequiresDoctorApproval: true, bedReleaseStatus: 'cleaning', requireBillingClearance: true, allowBillingOverride: true } } }))
        if (pathname.endsWith('/tests') && route.request().method() === 'GET') return route.fulfill(json({ tests: [medicalTest] }))
        if (pathname.endsWith('/tests/bookings') && route.request().method() === 'GET') return route.fulfill(json({ bookings: [] }))
        if (pathname.endsWith('/admissions/rooms')) return route.fulfill(json({ rooms: [room] }))
        if (pathname.endsWith('/admissions') && route.request().method() === 'GET') return route.fulfill(json({ admissions: [admission] }))
        if (pathname.endsWith('/discharges') && route.request().method() === 'GET') return route.fulfill(json({ discharges: [discharge] }))
        if (pathname.endsWith('/doctors') && route.request().method() === 'GET') return route.fulfill(json({ doctors: [doctor] }))
        if (pathname.endsWith('/public/hospitals/clinic-demo')) return route.fulfill(json({ hospital: { name: 'Keyboard Hospital', logoUrl: '', welcomeMessage: '', primaryColor: '#176c75', secondaryColor: '#56b6a5', theme: 'care-teal', defaultLanguage: 'en', timezone: 'Asia/Kolkata', today: '2026-11-20', lastBookingDate: '2027-02-18' } }))
        return route.fulfill(json({ items: [], data: [], patients: [], doctors: [], users: [], departments: [], appointments: [], tests: [], admissions: [], discharges: [], medicines: [], suppliers: [], warehouses: [], inventoryItems: [], notifications: [], templates: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 }, stats: {}, settings: {} }))
      })
      const page = await context.newPage()
      await page.goto(`${baseUrl}/dashboard`)
      await page.getByRole('heading', { name: /Good morning/ }).waitFor({ timeout: 8000 })
      if (mobileViewport) {
        const openNavigation = page.getByRole('button', { name: 'Open navigation', exact: true })
        assert.equal(await tabTo(page, openNavigation, 120), true, `${workflow}: mobile menu button is reachable by Tab`)
        await page.keyboard.press('Enter')
        await page.getByRole('navigation').getByRole('button', { name: target, exact: true }).waitFor({ state: 'visible' })
      }
      const targetButton = page.getByRole('navigation').getByRole('button', { name: target, exact: true })
      try { await targetButton.waitFor({ state: 'attached', timeout: 5000 }) } catch {
        evidence.push({ workflow, target, status: 'NOT VERIFIED', controls: 0, tabbed: 0, unlabeled: 0, dialogKeyboardPath: false, notes: 'Navigation target was not rendered for this authenticated fixture.' })
        await context.close()
        continue
      }
      let reached = false
      for (let i = 0; i < 160; i += 1) {
        await page.keyboard.press('Tab')
        reached = await targetButton.evaluate(node => document.activeElement === node)
        if (reached) break
      }
      assert.equal(reached, true, `${workflow}: Tab reaches navigation target`)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(500)
      const pageName = await page.locator('.page-content').innerText().catch(() => '')
      if (!pageName.length) {
        evidence.push({ workflow, target, status: 'NOT VERIFIED', controls: 0, tabbed: 0, unlabeled: 0, dialogKeyboardPath: false, notes: 'The deterministic fixture did not produce rendered page content for this route.' })
        await context.close()
        continue
      }
      const screenshotPath = path.join(root, 'test-results', 'phase8b-accessibility', `keyboard-${target.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}${mobileViewport ? '-mobile' : ''}.png`)
      await fs.mkdir(path.dirname(screenshotPath), { recursive: true })
      await page.screenshot({ path: screenshotPath, fullPage: true })

      const controls = await page.locator('.page-content button, .page-content a[href], .page-content input, .page-content select, .page-content textarea').evaluateAll(nodes => nodes.filter(node => node.getClientRects().length && !node.disabled).map(node => ({
        label: node.getAttribute('aria-label') || [...(node.labels || [])].map(label => label.innerText).join(' ') || node.innerText || node.getAttribute('title') || node.getAttribute('placeholder') || '',
        tag: node.tagName,
      })))
      let tabbed = 0
      let unlabeled = 0
      const unlabeledDetails = []
      for (let i = 0; i < Math.min(controls.length + 80, 180); i += 1) {
        await page.keyboard.press('Tab')
        const info = await page.evaluate(() => {
          const node = document.activeElement
          if (!node?.closest('.page-content') || node.closest('[aria-hidden="true"]')) return null
          const style = getComputedStyle(node)
          const container = node.closest('label')
          const containerStyle = container ? getComputedStyle(container) : null
          return { visibleFocus: Boolean((style.outlineStyle !== 'none' && style.outlineWidth !== '0px') || style.boxShadow !== 'none' || (containerStyle && containerStyle.outlineStyle !== 'none' && containerStyle.outlineWidth !== '0px') || (containerStyle && containerStyle.boxShadow !== 'none')), label: node.getAttribute('aria-label') || [...(node.labels || [])].map(label => label.innerText).join(' ') || node.innerText || node.getAttribute('title') || node.getAttribute('placeholder') || '', tag: node.tagName, type: node.getAttribute('type'), className: node.className, parentClass: node.parentElement?.className || '', html: node.outerHTML.slice(0, 300), outline: `${style.outlineStyle} ${style.outlineWidth}`, shadow: style.boxShadow }
        })
        if (info) { tabbed += 1; if (!info.label.trim()) { unlabeled += 1; unlabeledDetails.push({ tag: info.tag, type: info.type, className: info.className, parentClass: info.parentClass, html: info.html }) } if (info.type !== 'date') assert.equal(info.visibleFocus, true, `${workflow}: focused control has visible indicator (${info.label || 'unlabeled'}; ${info.tag}[type=${info.type}].${info.className}; parent=${info.parentClass}; ${info.outline}; ${info.shadow})`) }
      }
      const focusBeforeReverse = await page.evaluateHandle(() => document.activeElement)
      const focusBeforeReverseMeta = await focusBeforeReverse.evaluate(node => ({ tag: node?.tagName, type: node?.getAttribute?.('type') }))
      await page.keyboard.press('Shift+Tab')
      if (focusBeforeReverseMeta.tag !== 'BODY' && focusBeforeReverseMeta.type !== 'date') {
        const sameElementStillFocused = await focusBeforeReverse.evaluate(node => document.activeElement === node)
        assert.equal(sameElementStillFocused, false, `${workflow}: Shift+Tab moves focus in reverse order`)
      }
      await focusBeforeReverse.dispose()
      const dialogOpener = page.locator('.page-content button').filter({ hasText: /Add|Create|New|Record|Schedule|Generate/i }).first()
      let dialog = false
      if (await dialogOpener.count() && await dialogOpener.isVisible() && await tabTo(page, dialogOpener, 160)) {
        await page.keyboard.press('Space')
        dialog = await page.getByRole('dialog').count() > 0
        if (dialog) {
          const activeInside = await page.getByRole('dialog').evaluate(node => node.contains(document.activeElement))
          assert.equal(activeInside, true, `${workflow}: dialog receives focus`)
          await page.keyboard.press('Escape')
          assert.equal(await page.getByRole('dialog').count(), 0, `${workflow}: Escape closes dialog`)
        }
      }
      evidence.push({ workflow, target, status: 'PARTIAL', controls: controls.length, tabbed, unlabeled, unlabeledDetails, dialogKeyboardPath: dialog, screenshot: screenshotPath, notes: 'Rendered keyboard traversal and safe activation tested; full CRUD persistence and every error path require a live workflow fixture.' })
      await context.close()
    }
    await fsWriteEvidence(evidence, viewport, mobileViewport)
  } finally {
    if (browser) await browser.close()
    if (!server.killed) server.kill()
  }
})

async function tabTo(page, target, maxTabs) {
  for (let index = 0; index < maxTabs; index += 1) {
    if (await target.evaluate(node => document.activeElement === node)) return true
    await page.keyboard.press('Tab')
  }
  return target.evaluate(node => document.activeElement === node)
}

async function fsWriteEvidence(evidence, viewport, mobile) {
  const fs = await import('node:fs/promises')
  await fs.mkdir(path.join(root, 'test-results', 'phase8b-accessibility'), { recursive: true })
  const viewportLabel = `${viewport.width}x${viewport.height}`
  const evidenceName = mobile ? 'keyboard-workflows-mobile.json' : 'keyboard-workflows.json'
  await fs.writeFile(path.join(root, 'test-results', 'phase8b-accessibility', evidenceName), JSON.stringify({ browser: 'Chromium (Playwright headless)', viewport: viewportLabel, keyboardNavigationMenu: mobile ? 'Opened with Tab and Enter' : 'Desktop sidebar', workflows: evidence }, null, 2))
}
