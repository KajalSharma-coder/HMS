import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { themes, layouts } from '../src/customization/presets.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const shots = path.join(root, 'test-results', 'phase8a')
const base = 'http://127.0.0.1:5192'
const hospitalId = 'admissions-browser-hospital'
const user = { id: 'admissions-admin', name: 'Test Admin', role: 'hospital_admin', permissions: ['*'], hospital: { id: hospitalId, name: 'Test Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } } }
let activeUser = user
const admission = { admissionId: 'ADM-260001', preferredCategory: 'general_ward', status: 'requested', createdAt: '2026-11-18T04:30:00.000Z', patient: { fullName: 'Patient Example', patientId: 'PT-1001', mobile: '9999999999' }, diagnosis: '', assignedDoctor: null, bed: null }
const room = { _id: 'room-1', roomNumber: '101', floor: '1', category: 'general_ward', capacity: 1, perDayCharge: 1500, isActive: true, beds: [{ _id: 'bed-1', bedNumber: '101-A', category: 'general_ward', status: 'available' }] }
const doctor = { _id: 'doctor-1', fullName: 'Dr. Example' }
const discharge = { dischargeId: 'DIS-260001', status: 'approved', doctorApproval: 'approved', patient: { fullName: 'Patient Example' }, doctor: { fullName: 'Dr. Example' }, admission: { admissionId: 'ADM-260001' }, treatmentsSummary: '', medicationInstructions: '', billing: { paymentStatus: 'unpaid', roomCharges: 1500, testCharges: 450, consultationCharges: 0, otherCharges: 0, discounts: 0, amountPaid: 0, totalAmount: 1950, pendingAmount: 1950 } }
function json(data, status = 200) { return { status, contentType: 'application/json', body: JSON.stringify({ success: status < 400, ...(status < 400 ? { data } : { message: data }) }) } }
async function launchVite() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5192', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const start = Date.now()
  while (Date.now() - start < 20000) {
    if (server.exitCode !== null) throw new Error(`Vite exited with ${server.exitCode}`)
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  server.kill()
  throw new Error('Timed out waiting for Admissions browser Vite server on port 5192')
}
async function switchLocale(page, locale) {
  const old = await page.locator('html').getAttribute('lang')
  const settings = old === 'hi' ? 'सेटिंग' : 'Settings'
  await page.getByRole('navigation').getByRole('button', { name: settings, exact: true }).click()
  await page.getByRole('heading', { name: old === 'hi' ? 'रूप और भाषा' : 'Appearance & language' }).waitFor()
  await page.locator('.custom-controls label').nth(1).locator('select').selectOption(locale)
  await page.locator('.custom-controls label').nth(0).locator('select').selectOption(locale === 'hi' ? 'dark' : 'light')
  await page.waitForFunction(({ lang, mode }) => document.documentElement.lang === lang && document.documentElement.dataset.mode === mode, { lang: locale, mode: locale === 'hi' ? 'dark' : 'light' })
}

test('Admissions and Discharges rendered workflows in English and Hindi', { timeout: 120000 }, async () => {
  await fs.mkdir(shots, { recursive: true })
  const server = await launchVite()
  let browser
  let language = 'en'
  let appearance = { theme: 'care-teal', layout: 'classic-sidebar', language }
  let currentAdmission = { ...admission }
  let currentDischarge = { ...discharge }
  let admissionFailure = false
  let admissionEmpty = false
  let holdAdmissionFetch = false
  const pendingAdmissionResponses = []
  let releaseAdmissionStarted
  const admissionFetchStarted = new Promise(resolve => { releaseAdmissionStarted = resolve })
  try {
    const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    const executablePath = await fs.stat(process.env.CHROME_PATH || chrome).then(() => process.env.CHROME_PATH || chrome).catch(() => fs.stat(edge).then(() => edge).catch(() => undefined))
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
    await context.route('**/api/v1/**', async route => {
      const req = route.request(); const url = new URL(req.url()); const endpoint = url.pathname.replace('/api/v1', '')
      if (endpoint === '/auth/me') return route.fulfill(json({ user: activeUser }))
      if (endpoint === '/auth/logout') return route.fulfill(json({}))
      if (endpoint === '/dashboard/stats') return route.fulfill(json({ totalPatients: 1, todayAppointments: 0, availableDoctors: 1, availableBeds: 1, occupiedBeds: 0, bedOccupancy: 0, todayRevenue: 0, pendingPayments: 0, weeklyAppointments: [], recentActivity: [] }))
      if (endpoint === '/public/hospitals/clinic-demo') return route.fulfill(json({ hospital: { name: 'Test Hospital', defaultLanguage: 'en', today: '2026-11-18', lastBookingDate: '2027-02-16', theme: 'care-teal', primaryColor: '#176c75', secondaryColor: '#56b6a5' } }))
      if (endpoint === '/public/hospitals/clinic-demo/departments') return route.fulfill(json({ departments: [] }))
      if (endpoint === '/public/hospitals/clinic-demo/doctors') return route.fulfill(json({ doctors: [] }))
      if (endpoint === '/public/hospitals/clinic-demo/patient-access' && req.method() === 'POST') return route.fulfill(json({ challengeId: 'portal-otp' }))
      if (endpoint === '/public/hospitals/clinic-demo/patient-otp/verify' && req.method() === 'POST') return route.fulfill(json({ accessToken: 'portal-access-token', patientId: 'PT-1001' }))
      if (endpoint === '/public/hospitals/clinic-demo/admission-requests' && req.method() === 'POST') return route.fulfill(json({ admissionId: 'ADM-260002', status: 'requested', estimatedChargesPaise: 150000, paymentAvailable: false }, 201))
      if (endpoint === '/public/hospitals/clinic-demo/rooms') return route.fulfill(json({ categories: [{ category: 'general_ward', minimumDailyCharge: 1500, availableBeds: 1 }] }))
      if (endpoint === '/public/hospitals/clinic-demo/portal-patient') return route.fulfill(json({ patient: { patientId: 'PT-1001', fullName: 'Patient Example', age: 42, gender: 'female', mobile: '9999999999' } }))
      if (endpoint === '/public/hospitals/clinic-demo/my-admissions') return route.fulfill(json({ admissions: [{ admissionId: 'ADM-260001', status: 'approved', preferredCategory: 'general_ward', paymentStatus: 'pending', paymentAvailable: false }] }))
      if (endpoint === '/public/hospitals/clinic-demo/my-discharges') return route.fulfill(json({ discharges: [{ dischargeId: 'DIS-260001', status: 'completed', doctorApproval: 'approved', billing: { pendingAmount: 500 } }] }))
      if (endpoint === '/public/hospitals/clinic-demo/my-test-bookings') return route.fulfill(json({ bookings: [] }))
      if (endpoint === '/public/hospitals/clinic-demo/my-revisits') return route.fulfill(json({ revisits: [] }))
      if (endpoint === '/public/hospitals/clinic-demo/my-appointments') return route.fulfill(json({ appointments: [] }))
      if (endpoint === '/accounts/portal/clinic-demo/history') return route.fulfill(json({ payments: [] }))
      if (endpoint === '/notifications/portal/clinic-demo/preferences') return route.fulfill(json({ preferences: { sms: false, whatsapp: false, language: 'en', categories: {} } }))
      if (endpoint === '/notifications/portal/clinic-demo/history') return route.fulfill(json({ notifications: [] }))
      if (endpoint === `/hospitals/${hospitalId}/appearance` && req.method() === 'GET') return route.fulfill(json({ appearance, availableThemes: themes.map(x => x.id), availableLayouts: layouts.map(x => x.id), defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' } }))
      if (endpoint === `/hospitals/${hospitalId}/appearance` && req.method() === 'PUT') { appearance = JSON.parse(req.postData()); language = appearance.language; return route.fulfill(json({ appearance })) }
      if (endpoint === '/admissions' && req.method() === 'GET') { if (holdAdmissionFetch) { releaseAdmissionStarted(); await new Promise(resolve => pendingAdmissionResponses.push(resolve)) } return route.fulfill(json({ admissions: admissionEmpty ? [] : [currentAdmission] })) }
      if (endpoint === '/admissions/categories') return route.fulfill(json({ categories: [{ key: 'general_ward', label: 'General Ward', dailyCharge: 0, isActive: true, requiresClinicalApproval: false }, { key: 'private_room', label: 'Private Room', dailyCharge: 0, isActive: true, requiresClinicalApproval: false }, { key: 'vip_room', label: 'VIP Room', dailyCharge: 0, isActive: true, requiresClinicalApproval: false }, { key: 'icu', label: 'ICU', dailyCharge: 0, isActive: true, requiresClinicalApproval: true }] }))
    if (endpoint === '/admissions/rooms') return route.fulfill(json({ rooms: [room] }))
      if (endpoint === '/doctors') return route.fulfill(json({ doctors: [doctor] }))
      if (endpoint === `/hospitals/${hospitalId}`) return route.fulfill(json({ hospital: { settings: { timezone: 'Asia/Kolkata', currency: 'INR', admissionRequiresDoctorApproval: true, bedReleaseStatus: 'cleaning', requireBillingClearance: true, allowBillingOverride: true } } }))
      if (endpoint === '/discharges' && req.method() === 'GET') return route.fulfill(json({ discharges: [currentDischarge] }))
      if (endpoint === '/discharges' && req.method() === 'POST') return route.fulfill(json({ discharge: { dischargeId: 'DIS-260002' } }, 201))
      if (endpoint === '/admissions/ADM-260001/review') { if (admissionFailure) return route.fulfill(json('Admission is no longer awaiting review', 409)); currentAdmission.status = 'under_review'; return route.fulfill(json({ admission: currentAdmission })) }
      if (endpoint === '/admissions/ADM-260001/approve') { currentAdmission.status = 'approved'; return route.fulfill(json({ admission: currentAdmission })) }
      if (endpoint === '/admissions/ADM-260001/admit') { currentAdmission.status = 'admitted'; return route.fulfill(json({ admission: currentAdmission })) }
      if (endpoint === '/discharges/DIS-260001/doctor-approval') { currentDischarge.status = 'approved'; currentDischarge.doctorApproval = 'approved'; return route.fulfill(json({ discharge: currentDischarge })) }
      if (endpoint.startsWith('/admissions/rooms') || endpoint.startsWith('/admissions/beds')) return route.fulfill(json({ room }))
      if (endpoint === '/discharges/DIS-260001/billing' || endpoint === '/discharges/DIS-260001/documentation' || endpoint === '/discharges/DIS-260001/complete' || endpoint.startsWith('/hospitals/')) return route.fulfill(json({ discharge: currentDischarge }))
      return route.fulfill(json({}))
    })
    const page = await context.newPage(); page.setDefaultTimeout(7000)
    const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message))
    await page.goto(`${base}/dashboard`)
    await page.getByRole('heading', { name: 'Good morning, Test' }).waitFor()
    await page.getByRole('navigation').getByRole('button', { name: 'Admissions', exact: true }).click()
    await page.getByRole('heading', { name: 'Admissions & bed management' }).waitFor()
    await page.getByText('101-A').waitFor().catch(async error => { throw new Error(`${error.message} BODY=${(await page.locator('body').innerText()).slice(-2500)} ERRORS=${pageErrors.join(';')}`) })
    admissionFailure = true
    await page.getByRole('button', { name: 'Review', exact: true }).click()
    await page.getByText('Admission is no longer awaiting review', { exact: true }).waitFor()
    await page.waitForTimeout(4200)
    await page.screenshot({ path: path.join(shots, 'admissions-en-workflow.png'), fullPage: true })
    await switchLocale(page, 'hi'); language = 'hi'
    await page.getByRole('navigation').getByRole('button', { name: 'भर्ती', exact: true }).click()
    await page.getByRole('heading', { name: 'भर्ती और बिस्तर प्रबंधन' }).waitFor()
    const admissionSearch = page.locator('.lifecycle-filters input')
    holdAdmissionFetch = true
    await admissionSearch.fill('loading')
    await admissionFetchStarted
    await page.getByText('भर्ती अनुरोध लोड हो रहे हैं...', { exact: true }).waitFor()
    holdAdmissionFetch = false
    pendingAdmissionResponses.splice(0).forEach(release => release())
    await page.getByText('ADM-260001').waitFor()
    admissionEmpty = true
    await admissionSearch.fill('empty')
    await page.getByText('भर्ती के कोई अनुरोध नहीं मिले।', { exact: true }).waitFor()
    admissionEmpty = false
    await admissionSearch.fill('ADM')
    await page.getByText('ADM-260001').waitFor()
    assert.match(await page.locator('body').innerText(), /सामान्य वार्ड/)
    await page.getByRole('button', { name: 'समीक्षा करें', exact: true }).click()
    await page.getByText('भर्ती अनुरोध अब समीक्षा के लिए लंबित नहीं है', { exact: true }).waitFor()
    admissionFailure = false
    await page.getByRole('button', { name: 'समीक्षा करें', exact: true }).click()
    await page.getByText('भर्ती अनुरोध की समीक्षा की गई', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'मंज़ूर / नियुक्त करें', exact: true }).click()
    await page.getByText('ADM-260001 आवंटित करें').waitFor()
    const assign = page.locator('.lifecycle-assign')
    assert.equal(await assign.locator('select').nth(0).evaluate(el => el.checkValidity()), false, 'required doctor selection validation is present')
    assert.equal(await assign.locator('select').nth(1).evaluate(el => el.checkValidity()), false, 'required bed selection validation is present')
    await assign.locator('select').nth(0).selectOption('doctor-1')
    await assign.locator('select').nth(1).selectOption('bed-1')
    await assign.getByRole('button', { name: 'मंज़ूर करके बिस्तर आरक्षित करें' }).click()
    await page.getByText('भर्ती स्वीकृत हुई और बिस्तर आरक्षित किया गया', { exact: true }).waitFor()
    await page.waitForTimeout(4200)
    await page.screenshot({ path: path.join(shots, 'admissions-hi-workflow.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    const mobile = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }))
    assert.ok(mobile.scroll <= mobile.width + 1, `Hindi admissions mobile overflow ${mobile.scroll}/${mobile.width}`)
    const admissionFilterRects = await page.locator('.lifecycle-admissions-admin .lifecycle-filters').evaluate(el => ({ filterTop: el.getBoundingClientRect().top, headingBottom: el.closest('.panel-header').querySelector('h3').getBoundingClientRect().bottom }))
    assert.ok(admissionFilterRects.filterTop >= admissionFilterRects.headingBottom, `Hindi admissions filters overlap heading: ${JSON.stringify(admissionFilterRects)}`)
    await page.screenshot({ path: path.join(shots, 'admissions-hi-mobile-390.png'), fullPage: true })
    await page.setViewportSize({ width: 768, height: 1000 })
    const tabletAdmissions = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }))
    assert.ok(tabletAdmissions.scroll <= tabletAdmissions.width + 1, `Hindi admissions tablet overflow ${tabletAdmissions.scroll}/${tabletAdmissions.width}`)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('navigation').getByRole('button', { name: 'डिस्चार्ज', exact: true }).click()
    await page.getByRole('heading', { name: 'डिस्चार्ज प्रबंधन' }).waitFor()
    const requestForm = page.locator('section.lifecycle-panel').nth(1).locator('form').first()
    await requestForm.locator('select').selectOption('ADM-260001')
    await requestForm.locator('input[type=date]').fill('2026-11-20')
    await requestForm.locator('input[placeholder]').first().fill('Planned discharge')
    await requestForm.getByRole('button', { name: 'शुरू करें' }).click()
    await page.getByText('डिस्चार्ज अनुरोध शुरू किया गया', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'प्रबंधित करें' }).click()
    await page.getByRole('button', { name: 'बिल सहेजें' }).waitFor()
    const darkLabels = await page.locator('.lifecycle-assign').innerText()
    assert.match(darkLabels, /कमरा .* जाँचें .* परामर्श .* कुल .* बकाया/)
    const darkSurface = await page.locator('.lifecycle-assign').evaluate(el => getComputedStyle(el).backgroundColor)
    assert.equal(darkSurface, 'rgb(38, 53, 66)', 'Hindi dark-mode discharge details use a dark, readable surface')
    const dischargeDetail = page.locator('.lifecycle-assign')
    await dischargeDetail.getByRole('button', { name: 'बिल सहेजें', exact: true }).click()
    await page.getByText('बिल सारांश अपडेट किया गया', { exact: true }).waitFor()
    await dischargeDetail.locator('input[name=treatments]').fill('Care plan completed')
    await dischargeDetail.locator('input[name=meds]').fill('Continue prescribed medicines')
    await dischargeDetail.getByRole('button', { name: 'दस्तावेज़ पूर्ण चिह्नित करें', exact: true }).click()
    await page.getByText('डिस्चार्ज दस्तावेज़ सहेजे गए', { exact: true }).waitFor()
    const override = dischargeDetail.locator('input[minlength="5"]')
    await override.fill('abc')
    assert.equal(await override.evaluate(el => el.checkValidity()), false, 'billing override reason enforces its minimum length')
    await override.fill('Approved override reason')
    await dischargeDetail.getByRole('button', { name: 'छुट्टी की पुष्टि करें', exact: true }).click()
    await page.getByText('मरीज़ को डिस्चार्ज किया गया और बिस्तर खाली हुआ', { exact: true }).waitFor()
    await page.waitForTimeout(4200)
    await page.screenshot({ path: path.join(shots, 'discharges-hi-workflow.png'), fullPage: true })
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 })
      const dimensions = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }))
      assert.ok(dimensions.scroll <= dimensions.width + 1, `Hindi dark discharge layout overflows at ${width}px: ${dimensions.scroll}/${dimensions.width}`)
      if (width === 390) {
        const dischargeFilterRects = await page.locator('.lifecycle-discharges-admin .lifecycle-filters').evaluate(el => ({ filterTop: el.getBoundingClientRect().top, headingBottom: el.closest('.panel-header').querySelector('h3').getBoundingClientRect().bottom }))
        assert.ok(dischargeFilterRects.filterTop >= dischargeFilterRects.headingBottom, `Hindi discharge filters overlap heading: ${JSON.stringify(dischargeFilterRects)}`)
      }
      await page.screenshot({ path: path.join(shots, `discharges-hi-${width}.png`), fullPage: true })
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
    await switchLocale(page, 'en'); language = 'en'
    await page.getByRole('navigation').getByRole('button', { name: 'Discharges', exact: true }).click()
    await page.getByRole('heading', { name: 'Discharge management' }).waitFor()
    await page.getByRole('button', { name: 'Manage', exact: true }).click()
    await page.getByRole('button', { name: 'Save bill' }).waitFor()
    await page.screenshot({ path: path.join(shots, 'discharges-en-workflow.png'), fullPage: true })
    await page.goto(`${base}/portal/clinic-demo`)
    await page.getByRole('heading', { name: 'Care starts here' }).waitFor()
    await page.getByRole('button', { name: /Patient admission/ }).click()
    await page.getByLabel('Patient ID').fill('PT-1001')
    await page.getByLabel('Registered mobile').fill('9999999999')
    await page.getByLabel('Age').fill('42')
    await page.getByRole('button', { name: 'Verify details' }).click()
    await page.getByLabel('One-time code').fill('123456')
    await page.getByRole('button', { name: 'Verify code' }).click()
    await page.getByRole('heading', { name: 'Request admission' }).waitFor()
    await page.getByLabel('Admission reason').fill('Portal test request')
    await page.getByLabel('Guardian name').fill('Guardian Example')
    await page.getByLabel('Guardian mobile').fill('9888888888')
    await page.getByRole('button', { name: 'Submit request' }).click()
    await page.getByText('ADM-260002').waitFor().catch(async error => { throw new Error(`${error.message} PORTAL=${(await page.locator('body').innerText()).slice(-1800)} ERRORS=${pageErrors.join(';')}`) })
    await page.getByRole('button', { name: 'My hospital requests' }).click()
    await page.getByRole('heading', { name: 'My hospital requests' }).waitFor()
    await page.getByRole('button', { name: 'हिन्दी', exact: true }).click()
    await page.getByText(/ADM-260001.*स्थिति: स्वीकृत/).waitFor().catch(async error => { throw new Error(`${error.message} PATIENT=${(await page.locator('body').innerText()).slice(-1800)}`) })
    await page.getByText('DIS-260001', { exact: false }).waitFor()
    await page.getByText(/बकाया:: .*५००/).waitFor().catch(async error => { throw new Error(`${error.message} DISCHARGE=${(await page.locator('body').innerText()).slice(-1000)}`) })
    await page.screenshot({ path: path.join(shots, 'patient-admission-discharge-hi.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    const portalMobile = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }))
    assert.ok(portalMobile.scroll <= portalMobile.width + 1, `Hindi patient portal mobile overflow ${portalMobile.scroll}/${portalMobile.width}`)
    await page.screenshot({ path: path.join(shots, 'patient-admission-discharge-hi-390.png'), fullPage: true })
    activeUser = { ...user, id: 'doctor-user', role: 'doctor', permissions: ['discharges:view'] }
    currentDischarge = { ...discharge, status: 'requested', doctorApproval: 'pending', doctor: { user: 'doctor-user', fullName: 'Dr. Example' } }
    const doctorPage = await context.newPage()
    await doctorPage.goto(`${base}/dashboard`)
    await doctorPage.getByRole('heading', { name: 'Good morning, Test' }).waitFor()
    await doctorPage.getByRole('navigation').getByRole('button', { name: 'Discharges', exact: true }).click()
    await doctorPage.getByRole('heading', { name: 'Discharge management' }).waitFor()
    await doctorPage.getByRole('button', { name: 'Manage', exact: true }).click()
    await doctorPage.getByRole('button', { name: 'Approve discharge', exact: true }).click()
    await doctorPage.getByText('Doctor decision recorded', { exact: true }).waitFor()
    assert.deepEqual(pageErrors, [], `Browser console errors: ${pageErrors.join('; ')}`)
    assert.deepEqual(pageErrors, [], `Browser console errors: ${pageErrors.join('; ')}`)
  } finally { await browser?.close(); server.kill() }
})
