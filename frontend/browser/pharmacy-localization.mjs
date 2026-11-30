import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../', import.meta.url))
const screenshots = path.join(root, 'test-results', 'phase8a', 'pharmacy')
const base = 'http://127.0.0.1:5194'
const hospitalId = 'pharmacy-localization-hospital'
const patient = { _id: 'patient-1', patientId: 'PT-260001', fullName: 'Patient Example' }
const medicineSeed = { _id: 'med-1', code: 'MED-001', name: 'Metformin XR', genericName: 'Metformin', brand: 'Care brand', category: 'diabetes', manufacturer: 'Example Labs', dosageForm: 'tablet', strength: '500 mg', unit: 'tablet', purchasePrice: 12, sellingPrice: 18, taxRate: 5, minimumStock: 10, reorderLevel: 20, prescriptionRequired: true, isActive: true }
const rxSeed = { _id: 'rx-1', patient, doctor: { fullName: 'Dr Example' }, status: 'active', items: [{ medicine: 'med-1', medicineName: 'Metformin XR', dosage: '500 mg each morning', quantity: 4, dispensedQuantity: 0, remainingQuantity: 4, instructions: 'Take after breakfast' }] }

function json(body, status = 200) { return { status, contentType: 'application/json', body: JSON.stringify(body) } }
async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5194', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const started = Date.now()
  while (Date.now() - started < 25000) {
    if (server.exitCode !== null) throw new Error(`Vite exited with ${server.exitCode}`)
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {}
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  server.kill()
  throw new Error('Timed out waiting for Pharmacy localization Vite server')
}
async function responsiveCheck(page, label) {
  const original = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 })
    await page.waitForTimeout(300)
    const result = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, panel: document.querySelector('.panel')?.getBoundingClientRect().toJSON(), main: document.querySelector('.main-panel')?.getBoundingClientRect().toJSON(), mobile: matchMedia('(max-width:760px)').matches, sidebar: document.querySelector('.sidebar')?.className }))
    assert.ok(result.document <= width + 1, `${label}: page overflows at ${width}px (${result.document}px)`)
    assert.ok(result.panel && result.panel.left >= 0 && result.panel.right <= width + 1, `${label}: Pharmacy panel clipped at ${width}px: ${JSON.stringify(result)}`)
  }
  await page.setViewportSize(original)
  await page.waitForTimeout(300)
}
async function mountContext(browser, role = 'hospital_admin', language = 'en') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await context.addInitScript(({ hospitalId, language }) => {
    localStorage.setItem(`hms-customization:${hospitalId}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', mode: 'light', language, defaultLanguage: 'en' }))
  }, { hospitalId, language })
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
  let medicines = [{ ...medicineSeed }]
  let prescriptions = [{ ...rxSeed, items: rxSeed.items.map(item => ({ ...item })) }]
  let dispensed = false
  let failMedicineSave = false
  let failPrescriptionSave = false
  let forcePagination = false
  const page = await context.newPage()
  await context.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const endpoint = url.pathname.replace('/api/v1', '')
    const admin = { id: 'pharmacy-admin', name: 'Pharmacy Admin', role, hospital: { id: hospitalId, name: 'Example Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: ['pharmacy:view', 'pharmacy:manage', 'pharmacy:dispense', 'settings:view'] }
    if (endpoint === '/auth/me') return route.fulfill(json({ success: true, data: { user: admin } }))
    if (endpoint === `/hospitals/${hospitalId}/appearance` && request.method() === 'GET') return route.fulfill(json({ success: true, data: { appearance: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, availableThemes: ['care-teal', 'midnight'], availableLayouts: ['classic-sidebar'] } }))
    if (endpoint === `/hospitals/${hospitalId}/appearance` && request.method() === 'PUT') return route.fulfill(json({ success: true, data: { appearance: {} } }))
    if (endpoint === '/dashboard/stats') return route.fulfill(json({ success: true, data: {} }))
    if (endpoint === '/operations/medicines' && request.method() === 'GET') {
      if (url.searchParams.has('search')) await new Promise(resolve => setTimeout(resolve, 1200))
      const search = url.searchParams.get('search')?.toLowerCase() || ''
      const rows = medicines.filter(item => !search || JSON.stringify(item).toLowerCase().includes(search))
      return route.fulfill(json({ success: true, items: rows, page: Number(url.searchParams.get('page') || 1), limit: 25, total: forcePagination ? 41 : rows.length }))
    }
    if (endpoint === '/operations/medicines' && request.method() === 'POST') {
      const body = request.postDataJSON()
      if (failMedicineSave) { failMedicineSave = false; return route.fulfill(json({ success: false, message: 'Medicine code already exists' }, 409)) }
      const row = { ...medicineSeed, ...body, _id: `med-${medicines.length + 1}`, isActive: true }
      medicines.push(row)
      return route.fulfill(json({ success: true, item: row }, 201))
    }
    if (endpoint.startsWith('/operations/medicines/') && request.method() === 'PATCH') {
      const id = endpoint.split('/').at(-1)
      medicines = medicines.map(item => item._id === id ? { ...item, ...request.postDataJSON() } : item)
      return route.fulfill(json({ success: true, item: medicines.find(item => item._id === id) }))
    }
    if (endpoint === '/operations/dispensings' && request.method() === 'GET') return route.fulfill(json({ success: true, items: dispensed ? [{ _id: 'disp-1', receiptNumber: 'DSP-260001', patient, items: [{ medicine: 'med-1', quantity: 2, unitPrice: 18 }], totalAmount: 36, occurredAt: '2026-11-18T08:30:00.000Z' }] : [], page: 1, limit: 25, total: dispensed ? 1 : 0 }))
    if (endpoint === '/operations/prescriptions' && request.method() === 'GET') {
      const rows = prescriptions.filter(p => p.items.some(item => item.remainingQuantity > 0))
      return route.fulfill(json({ success: true, items: rows, page: 1, limit: 100, total: rows.length }))
    }
    if (endpoint === '/operations/prescriptions' && request.method() === 'POST') {
      if (failPrescriptionSave) { failPrescriptionSave = false; return route.fulfill(json({ success: false, message: 'Each medicine requires dosage and a valid quantity' }, 400)) }
      const body = request.postDataJSON()
      const row = { ...rxSeed, _id: `rx-${prescriptions.length + 1}`, patient, items: body.items.map(line => ({ ...line, medicineName: medicines.find(item => item._id === line.medicine)?.name || 'Stored medicine', dispensedQuantity: 0, remainingQuantity: line.quantity })) }
      prescriptions.push(row)
      return route.fulfill(json({ success: true, item: row }, 201))
    }
    if (endpoint.startsWith('/operations/prescriptions/') && request.method() === 'PATCH') {
      if (failPrescriptionSave) { failPrescriptionSave = false; return route.fulfill(json({ success: false, message: 'Each medicine requires dosage and a valid quantity' }, 400)) }
      return route.fulfill(json({ success: true, item: request.postDataJSON() }))
    }
    if (endpoint === '/operations/dispensings' && request.method() === 'POST') {
      const { prescriptionId, items } = request.postDataJSON()
      const target = prescriptions.find(item => item._id === prescriptionId)
      if (!target) throw new Error(`mock dispensing could not find prescription ${prescriptionId}`)
      for (const requested of items || target.items) {
        const line = target.items.find(item => item.medicine === requested.medicine)
        line.dispensedQuantity += requested.quantity
        line.remainingQuantity = line.quantity - line.dispensedQuantity
      }
      dispensed = true
      return route.fulfill(json({ success: true, item: { receiptNumber: 'DSP-260001' } }, 201))
    }
    if (endpoint === '/patients') return route.fulfill(json({ success: true, data: { patients: [patient] } }))
    if (endpoint === '/operations/suppliers' || endpoint === '/operations/warehouses' || endpoint === '/operations/stock') return route.fulfill(json({ success: true, items: [] }))
    return route.fulfill(json({ success: true, data: {}, items: [], total: 0 }))
  })
  page.setDefaultTimeout(8000)
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  return { context, page, pageErrors, setFailMedicineSave: value => { failMedicineSave = value }, setFailPrescriptionSave: value => { failPrescriptionSave = value }, setForcePagination: value => { forcePagination = value } }
}

test('Pharmacy and prescription workflows render in English and Hindi across light/dark desktop, tablet, and mobile', { timeout: 180000 }, async () => {
  await fs.mkdir(screenshots, { recursive: true })
  const server = await startServer()
  let browser
  try {
    const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    const executablePath = await fs.stat(chrome).then(() => chrome).catch(() => fs.stat(edge).then(() => edge).catch(() => undefined))
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })

    const admin = await mountContext(browser)
    const { page } = admin
    await page.goto(`${base}/dashboard`)
    await page.getByRole('button', { name: 'Pharmacy', exact: true }).click()
    await page.getByRole('heading', { name: 'Pharmacy', exact: true }).waitFor()
    await page.getByText('Metformin XR', { exact: true }).waitFor()
    assert.equal(await page.getByRole('columnheader', { name: 'Name' }).count(), 1)
    assert.equal(await page.getByRole('columnheader', { name: 'Code / details' }).count(), 1)
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    assert.equal(await page.getByLabel('Medicine name').inputValue(), 'Metformin XR', 'stored medicine name is preserved in edit form')
    await page.getByLabel('Medicine name').fill('Metformin XR Updated')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Metformin XR Updated', { exact: true }).waitFor()
    await responsiveCheck(page, 'English Pharmacy light')
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-light-en-1440.png'), fullPage: true })
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-light-en-390.png'), fullPage: true })
    await page.setViewportSize({ width: 768, height: 1000 }); await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-light-en-768.png'), fullPage: true })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByLabel('Search records').fill('no matching medicine')
    await page.getByRole('status').filter({ hasText: 'Loading…' }).waitFor()
    assert.equal(await page.getByRole('status').filter({ hasText: 'Loading…' }).count(), 1, 'medicine search exposes loading state')
    await page.getByText('No records found.', { exact: true }).waitFor()
    await page.getByLabel('Search records').fill('')
    await page.getByPlaceholder('Medicine code').fill('MED-002')
    await page.getByPlaceholder('Medicine name').fill('Stored Sample')
    await page.getByPlaceholder('Selling price').fill('22.5')
    assert.deepEqual(await page.locator('form input[required]').evaluateAll(inputs => inputs.map(input => [input.placeholder, input.value, input.validity.valid])), [['Medicine code','MED-002',true],['Medicine name','Stored Sample',true],['Selling price','22.5',true]])
    await page.getByRole('button', { name: 'Add medicine' }).click()
    await page.getByText('Stored Sample', { exact: true }).waitFor().catch(async error => { throw new Error(`${error.message}\nPharmacy after create: ${(await page.locator('.panel').innerText()).slice(0, 900)}`) })
    admin.setFailMedicineSave(true)
    await page.getByPlaceholder('Medicine code').fill('MED-DUP')
    await page.getByPlaceholder('Medicine name').fill('Another stored name')
    await page.getByPlaceholder('Selling price').fill('20')
    await page.getByRole('button', { name: 'Add medicine' }).click()
    await page.getByRole('alert').getByText('Medicine code already exists').waitFor().catch(async error => { throw new Error(`${error.message}\nAPI failure UI: ${(await page.locator('.panel').innerText()).slice(0, 600)}`) })

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.custom-controls label').nth(0).locator('select').selectOption('dark')
    await page.getByRole('button', { name: 'Pharmacy', exact: true }).click()
    await page.getByRole('heading', { name: 'Pharmacy', exact: true }).waitFor()
    await responsiveCheck(page, 'English Pharmacy dark')
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-dark-en-1440.png'), fullPage: true })
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-dark-en-390.png'), fullPage: true })
    await page.setViewportSize({ width: 768, height: 1000 }); await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-dark-en-768.png'), fullPage: true })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('.custom-controls label').nth(1).locator('select').selectOption('hi')
    await page.getByRole('button', { name: 'फ़ार्मेसी', exact: true }).click()
    await page.getByRole('heading', { name: 'फ़ार्मेसी', exact: true }).waitFor()
    admin.setFailMedicineSave(true)
    await page.getByPlaceholder('दवा कोड').fill('MED-DUP-HI')
    await page.getByPlaceholder('दवा का नाम').fill('दूसरा सहेजा हुआ नाम')
    await page.getByPlaceholder('विक्रय मूल्य').fill('20')
    await page.getByRole('button', { name: 'दवा जोड़ें' }).click()
    await page.getByRole('alert').getByText('दवा कोड पहले से मौजूद है').waitFor()
    assert.equal(await page.getByRole('columnheader', { name: 'नाम' }).count(), 1, 'catalog heading translates')
    assert.equal(await page.getByPlaceholder('दवा का नाम').count(), 1, 'catalog form label translates')
    assert.equal(await page.getByPlaceholder('रिकॉर्ड खोजें').count(), 1, 'search placeholder translates')
    assert.equal(await page.getByRole('alert').getByText('दवा कोड पहले से मौजूद है').count(), 1, 'API error translates')
    const storedRow = page.locator('tbody tr').filter({ hasText: 'Stored Sample' })
    assert.equal(await storedRow.locator('td').nth(2).innerText(), 'सक्रिय', 'dynamic active status translates')
    const statusDialogs = []
    page.once('dialog', async dialog => { statusDialogs.push(dialog.message()); await dialog.accept() })
    await storedRow.getByRole('button', { name: 'निष्क्रिय करें', exact: true }).click()
    assert.deepEqual(statusDialogs, ['Stored Sample को निष्क्रिय करें?'], 'confirmation preserves stored name and translates interface text')
    await page.locator('tbody tr').filter({ hasText: 'Stored Sample' }).locator('td').nth(2).getByText('निष्क्रिय').waitFor()
    admin.setForcePagination(true)
    await page.getByPlaceholder('रिकॉर्ड खोजें').fill('Stored')
    await page.getByRole('button', { name: 'अगला', exact: true }).click()
    await page.getByText('पृष्ठ २ / २', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'पिछला', exact: true }).click()
    await page.getByPlaceholder('रिकॉर्ड खोजें').fill('')
    await responsiveCheck(page, 'Hindi Pharmacy dark')
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-dark-hi-1440.png'), fullPage: true })
    await page.setViewportSize({ width: 768, height: 1000 })
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-dark-hi-768.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-dark-hi-390.png'), fullPage: true })

    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.waitForTimeout(300)
    await page.getByRole('button', { name: 'सेटिंग', exact: true }).click()
    await page.locator('.custom-controls label').nth(0).locator('select').selectOption('light')
    await page.getByRole('button', { name: 'फ़ार्मेसी', exact: true }).click()
    await page.getByRole('heading', { name: 'फ़ार्मेसी', exact: true }).waitFor()
    await responsiveCheck(page, 'Hindi Pharmacy light')
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-light-hi-1440.png'), fullPage: true })
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-light-hi-390.png'), fullPage: true })
    await page.setViewportSize({ width: 768, height: 1000 }); await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(screenshots, 'pharmacy-light-hi-768.png'), fullPage: true })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('button', { name: 'दवा सूची', exact: true }).click()
    await page.getByRole('heading', { name: 'दवा सूची', exact: true }).waitFor()
    await page.screenshot({ path: path.join(screenshots, 'medicine-directory-light-hi-1440.png'), fullPage: true })

    await page.getByRole('button', { name: 'दवा वितरण', exact: true }).click()
    await page.getByRole('heading', { name: 'दवा वितरण', exact: true }).waitFor()
    await page.getByRole('heading', { name: 'पात्र नुस्खे', exact: true }).waitFor()
    await page.getByText('Metformin XR', { exact: false }).waitFor()
    assert.match(await page.locator('text=निर्धारित').first().textContent(), /निर्धारित/)
    const qty = page.getByLabel('Metformin XR वितरित करें')
    await qty.fill('0')
    const dialogs = []
    const handleDialog = async dialog => { dialogs.push(dialog.message()); await dialog.accept() }
    page.on('dialog', handleDialog)
    await page.getByRole('button', { name: 'चुनी गई मात्रा वितरित करें' }).click()
    assert.deepEqual(dialogs, ['वितरण के लिए शून्य से अधिक मात्रा चुनें।'], 'empty partial quantity validation is localized')
    await qty.fill('2')
    await page.getByRole('button', { name: 'चुनी गई मात्रा वितरित करें' }).click()
    assert.deepEqual(dialogs.slice(-2), ['चुनी गई निर्धारित मात्राओं के वितरण की पुष्टि करें?','पात्र और वैध स्टॉक से सभी निर्धारित दवाएँ वितरित करने की पुष्टि करें?'], 'both partial and dispensing confirmations are localized')
    page.off('dialog', handleDialog)
    await page.getByText(/शेष: २/).waitFor().catch(async error => { throw new Error(`${error.message}\nDispensing view: ${(await page.locator('.panel').innerText()).slice(0, 1200)}`) })
    await page.screenshot({ path: path.join(screenshots, 'dispensing-partial-light-hi-1440.png'), fullPage: true })
    await responsiveCheck(page, 'Hindi partial dispensing light')
    await page.screenshot({ path: path.join(screenshots, 'dispensing-partial-light-hi-390.png'), fullPage: true })

    const doctor = await mountContext(browser, 'doctor', 'hi')
    await doctor.page.goto(`${base}/dashboard`)
    await doctor.page.getByRole('button', { name: 'दवा वितरण', exact: true }).click()
    await doctor.page.getByRole('heading', { name: 'डॉक्टर का नुस्खा लिखें', exact: true }).waitFor()
    await doctor.page.getByRole('button', { name: 'दवा जोड़ें', exact: true }).click()
    await doctor.page.getByRole('alert').getByText('दवा, खुराक और शून्य से अधिक पूर्ण संख्या वाली मात्रा चुनें।').waitFor()
    await doctor.page.getByLabel('प्रिस्क्रिप्शन का मरीज').selectOption('patient-1')
    await doctor.page.getByLabel('निर्धारित दवा').selectOption('med-1')
    await doctor.page.getByLabel('खुराक').fill('500 mg each morning')
    await doctor.page.getByLabel('निर्धारित मात्रा').fill('3')
    await doctor.page.getByPlaceholder('निर्देश (वैकल्पिक)').fill('Take with breakfast')
    await doctor.page.getByRole('button', { name: 'दवा जोड़ें', exact: true }).click()
    assert.equal(await doctor.page.getByText('500 mg each morning', { exact: false }).count(), 1, 'clinical dosage remains unchanged')
    await doctor.page.getByRole('button', { name: 'नुस्खा सहेजें', exact: true }).click()
    await doctor.page.getByText('नुस्खा सहेजा गया।', { exact: true }).waitFor().catch(async error => { throw new Error(`${error.message}\nAuthoring UI: ${(await doctor.page.locator('.panel').innerText()).slice(0, 1100)}`) })
    await doctor.page.screenshot({ path: path.join(screenshots, 'prescription-authoring-light-hi-1440.png'), fullPage: true })
    await doctor.page.getByRole('button', { name: 'संपादित करें', exact: true }).first().click()
    assert.equal(await doctor.page.getByText(/Metformin XR · 500 mg each morning · मात्रा ४/).count(), 1, 'editing retains doctor-entered dosage and quantity')
    assert.equal(await doctor.page.getByRole('button', { name: 'नुस्खा अपडेट करें', exact: true }).count(), 1)
    doctor.setFailPrescriptionSave(true)
    await doctor.page.getByRole('button', { name: 'नुस्खा अपडेट करें', exact: true }).click()
    await doctor.page.getByRole('alert').getByText('हर दवा के लिए खुराक और मान्य मात्रा आवश्यक है').waitFor()
    assert.deepEqual(await doctor.pageErrors, [])
    await doctor.context.close()
    await admin.context.close()
  } finally { await browser?.close(); server.kill() }
})
