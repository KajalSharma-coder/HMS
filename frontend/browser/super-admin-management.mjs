import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { chromium } from 'playwright'

const frontendRoot = fileURLToPath(new URL('../', import.meta.url))
const viteEntry = path.join(frontendRoot, 'node_modules/vite/bin/vite.js')
const origin = 'http://127.0.0.1:5191'
const hospitalId = 'phase18-browser-hospital'
const adminId = 'phase18-browser-admin'
const hospital = { _id: hospitalId, name: 'Synthetic Phase 18 Hospital', code: 'P18-BROWSER', email: 'contact@example.test', isActive: true, createdAt: '2026-11-29T00:00:00.000Z', settings: { modules: {} } }
const suspendedHospital = { _id: 'phase18-browser-suspended', name: 'Synthetic Suspended Hospital', code: 'P18-SUSPENDED', email: 'suspended@example.test', isActive: false, createdAt: '2026-11-28T00:00:00.000Z', settings: { modules: {} } }

test('Super Admin manages hospitals and module access; hospital navigation respects disabled modules', { timeout: 90000 }, async () => {
  const vite = spawn(process.execPath, [viteEntry, '--host', '127.0.0.1', '--port', '5191', '--strictPort'], { cwd: frontendRoot, stdio: 'ignore', windowsHide: true })
  let browser
  let role = 'super_admin'
  let modules = {}
  let administratorActive = true
  let additionalAdministratorCreated = false
  let moduleSaveBody
  let passwordReset = false
  const administrators = [{ _id: adminId, name: 'Synthetic Hospital Admin', email: 'admin@example.test', role: 'hospital_admin', isActive: administratorActive }]
  const password = 'Synthetic-Reset-Password-123'
  try {
    let ready = false
    for (let i = 0; i < 40 && !ready; i += 1) {
      if (vite.exitCode !== null) throw new Error(`Vite exited with ${vite.exitCode}`)
      try { ready = (await fetch(`${origin}/src/main.jsx`)).ok } catch {}
      if (!ready) await delay(250)
    }
    assert.equal(ready, true, 'Vite test server starts')
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) })
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
    await context.route('**/api/v1/**', async route => {
      const request = route.request(), url = new URL(request.url()), endpoint = url.pathname.replace('/api/v1', '')
      const response = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ success: status < 400, data, ...(status >= 400 ? { message: 'Request denied' } : {}) }) })
      if (endpoint === '/auth/me') return response({ user: { id: 'synthetic-platform', name: 'Synthetic Platform Admin', role, permissions: role === 'hospital_admin' ? ['dashboard:view', 'appointments:view', 'patients:view'] : ['*'], hospital: role === 'hospital_admin' ? { id: hospitalId, name: hospital.name, code: hospital.code, modules } : null } })
      if (endpoint === '/dashboard/stats') return response({ totalPatients: 0, todayAppointments: 0, activeDoctors: 0, pendingActions: {} })
      if (endpoint === '/hospitals' && request.method() === 'GET') return response({ hospitals: [{ ...hospital, settings: { modules } }, suspendedHospital], pagination: { page: 1, limit: 100, total: 2, pages: 1 } })
      if (endpoint === '/hospitals/platform/overview') return response({ hospitals: 2, activeHospitals: 1, suspendedHospitals: 1, administrators: 1, activeAdministrators: 1 })
      if (endpoint === `/hospitals/${hospitalId}/administrators` && request.method() === 'GET') return response({ administrators })
      if (endpoint === `/hospitals/${hospitalId}/administrators` && request.method() === 'POST') { const payload = JSON.parse(request.postData()); additionalAdministratorCreated = true; const row = { _id: 'phase18-browser-admin-2', name: payload.name, email: payload.email, role: 'hospital_admin', isActive: true }; administrators.push(row); return response({ administrator: row }, 201) }
      if (endpoint.endsWith(`/administrators/${adminId}/status`) && request.method() === 'PATCH') { administratorActive = Boolean(JSON.parse(request.postData()).isActive); return response({ administrator: { id: adminId, isActive: administratorActive } }) }
      if (endpoint.endsWith(`/administrators/${adminId}/reset-password`) && request.method() === 'POST') { passwordReset = JSON.parse(request.postData()).password.length >= 10; return response({}) }
      if (endpoint === `/hospitals/${hospitalId}/modules` && request.method() === 'PUT') { moduleSaveBody = JSON.parse(request.postData()); modules = moduleSaveBody.modules; return response({ modules }) }
      if (endpoint.endsWith('/appearance')) return response({ appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'], defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' } })
      if (endpoint === '/hospitals/platform/appearance') return response({ appearance: { defaultTheme: 'care-teal', defaultLayout: 'classic-sidebar', defaultLanguage: 'en' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'] })
      return response({ items: [], data: [], patients: [], doctors: [], departments: [], users: [], appointments: [], pagination: { page: 1, limit: 20, total: 0, pages: 1 }, stats: {} })
    })
    const page = await context.newPage()
    await page.goto(`${origin}/dashboard`)
    await page.getByRole('button', { name: 'Hospitals', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Hospitals', exact: true }).click()
    await page.getByText(hospital.name).waitFor()
    await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('inactive')
    await page.getByText(suspendedHospital.name).waitFor()
    assert.equal(await page.getByText(hospital.name, { exact: true }).count(), 0, 'inactive filter excludes active hospitals')
    await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('active')
    await page.getByText(hospital.name).waitFor()
    await page.getByRole('button', { name: 'Manage', exact: true }).click()
    await page.getByRole('heading', { name: `Manage ${hospital.name}` }).waitFor()
    await page.getByRole('checkbox', { name: /patients/i }).uncheck()
    await page.getByRole('button', { name: 'Save module access' }).click()
    await page.getByLabel('Administrator name').fill('Additional Synthetic Admin')
    await page.getByLabel('Administrator email').fill('additional@example.test')
    await page.getByLabel('Temporary password', { exact: true }).fill('Synthetic-Additional-Password-123')
    await page.getByRole('button', { name: 'Add administrator', exact: true }).click()
    await page.getByText('additional@example.test').waitFor()
    await page.locator('.hospital-cell').filter({ hasText: 'admin@example.test' }).getByRole('button', { name: 'Suspend', exact: true }).click()
    await page.locator('input[aria-label="Temporary password for Synthetic Hospital Admin"]').fill(password)
    await page.locator('.hospital-cell').filter({ hasText: 'admin@example.test' }).getByRole('button', { name: 'Reset password', exact: true }).click()
    await page.getByText('Password reset; administrator sessions were ended').waitFor()
    assert.equal(moduleSaveBody.modules.patients, false)
    assert.equal(administratorActive, false)
    assert.equal(passwordReset, true)
    assert.equal(additionalAdministratorCreated, true)

    role = 'hospital_admin'
    modules = { patients: false, appointments: true }
    await page.reload()
    await page.getByRole('button', { name: 'Appointments', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Patients', exact: true }).count(), 0, 'disabled module is omitted from hospital navigation')
    assert.equal(await page.getByRole('button', { name: 'Doctors', exact: true }).count(), 0, 'navigation is filtered by assigned role permissions')
    assert.equal(await page.getByRole('button', { name: 'Appointments', exact: true }).count(), 1, 'enabled module remains available')
    await context.close()
  } finally {
    if (browser) await browser.close()
    vite.kill()
  }
})
