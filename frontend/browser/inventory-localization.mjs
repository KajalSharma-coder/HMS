import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = 'http://127.0.0.1:5195'
const hospitalId = 'inventory-localization-hospital'
const item = { _id: 'item-1', code: 'INV-001', name: 'Stored Supply', type: 'medical_consumable', category: 'dressings', unit: 'box', isActive: true, stock: [{ warehouse: { name: 'Main Store' }, quantity: 12 }] }
const warehouse = { _id: 'wh-1', name: 'Main Store', code: 'MAIN', type: 'central' }

function json(body, status = 200) { return { status, contentType: 'application/json', body: JSON.stringify(body) } }
async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5195', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const started = Date.now()
  while (Date.now() - started < 20000) { try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {} await new Promise(resolve => setTimeout(resolve, 150)) }
  throw new Error('Timed out waiting for Vite')
}

test('Inventory and warehouse workflow labels render in English and Hindi responsively', { timeout: 90000 }, async () => {
  const server = await startServer(); const browser = await chromium.launch({ headless: true }); await fs.mkdir(path.join(root, 'test-results', 'phase8a', 'inventory'), { recursive: true }); const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.addInitScript(({ hospitalId }) => localStorage.setItem(`hms-customization:${hospitalId}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', mode: 'light', language: 'hi', defaultLanguage: 'en' })), { hospitalId })
  const page = await context.newPage()
  await page.route('**/api/v1/**', route => { const request = route.request(); const endpoint = new URL(request.url()).pathname.replace('/api/v1', ''); const user = { id: 'inventory-admin', name: 'Inventory Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Example Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: ['inventory:view', 'inventory:manage'] }; if (endpoint === '/auth/me') return route.fulfill(json({ success: true, data: { user } })); if (endpoint.includes('/appearance')) return route.fulfill(json({ success: true, data: { appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'hi' }, defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'] } })); if (endpoint === '/operations/inventory-items') return route.fulfill(json({ success: true, items: [item], page: 1, limit: 25, total: 1 })); if (endpoint === '/operations/warehouses') return route.fulfill(json({ success: true, items: [warehouse], total: 1 })); if (endpoint.includes('/operations/inventory-items/transfers')) return route.fulfill(json({ success: true, items: [], total: 0 })); if (endpoint.includes('/movements')) return route.fulfill(json({ success: true, items: [] })); if (endpoint === '/operations/suppliers' || endpoint === '/operations/medicines' || endpoint === '/operations/stock') return route.fulfill(json({ success: true, items: [] })); return route.fulfill(json({ success: true, data: {}, items: [], total: 0 })) })
  try {
    await page.goto(`${base}/dashboard`); await page.setViewportSize({ width: 1440, height: 1000 }); await page.getByRole('button', { name: 'सामान्य भंडार', exact: true }).click(); await page.getByRole('heading', { name: 'सामान्य भंडार', exact: true }).waitFor({ timeout: 15000 }); await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.getByLabel('रिकॉर्ड खोजें').count() >= 1); assert.ok(await page.getByLabel('वस्तु का नाम').count() >= 1); assert.ok(await page.getByText('Stored Supply', { exact: true }).count() >= 1)
    assert.ok(await page.locator('html').evaluate(el => el.scrollWidth <= 391)); assert.equal(await page.getByRole('heading', { name: 'सामान्य भंडार कार्यप्रवाह', exact: true }).count(), 1); await page.screenshot({ path: path.join(root, 'test-results', 'phase8a', 'inventory', 'general-inventory-hi-390.png'), fullPage: true }); await page.setViewportSize({ width: 1440, height: 1000 }); await page.waitForTimeout(200); assert.equal(await page.getByRole('heading', { name: 'सामान्य भंडार कार्यप्रवाह', exact: true }).count(), 1); await page.screenshot({ path: path.join(root, 'test-results', 'phase8a', 'inventory', 'general-inventory-hi-1440.png'), fullPage: true })
  } finally { await browser.close(); server.kill() }
})
