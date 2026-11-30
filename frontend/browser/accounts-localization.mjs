import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = 'http://127.0.0.1:5197'
const hospitalId = 'accounts-localization-hospital'
const shots = path.join(root, 'test-results', 'phase8a', 'accounts-financial-reports')
const copy = {
  en: {
    nav: { dashboard: 'Accounts Dashboard', transactions: 'Transactions', invoices: 'Invoices', refunds: 'Refund Management', ledger: 'Accounting Ledger', reports: 'Financial Reports' },
    title: { dashboard: 'Accounts dashboard', transactions: 'Transactions', invoices: 'Invoices', refunds: 'Refund management', ledger: 'Accounting ledger', reports: 'Financial Reports' },
    empty: 'No invoices records yet.', refundPrompt: 'Refund amount in rupees', reasonPrompt: 'Refund reason:', refundSuccess: 'Refund request submitted.', export: 'Export CSV', pdf: 'PDF', daily: 'Daily revenue', reportHeading: 'Collections · Daily',
  },
  hi: {
    nav: { dashboard: 'लेखा डैशबोर्ड', transactions: 'लेन-देन', invoices: 'चालान', refunds: 'रिफंड प्रबंधन', ledger: 'लेखा बही', reports: 'वित्तीय रिपोर्ट' },
    title: { dashboard: 'लेखा डैशबोर्ड', transactions: 'लेन-देन', invoices: 'चालान', refunds: 'रिफंड प्रबंधन', ledger: 'लेखा बही', reports: 'वित्तीय रिपोर्ट' },
    empty: 'अभी तक कोई चालान रिकॉर्ड नहीं है।', refundPrompt: 'धनवापसी की राशि रुपये में', reasonPrompt: 'धनवापसी का कारण:', refundSuccess: 'धनवापसी अनुरोध भेजा गया।', export: 'CSV निर्यात करें', pdf: 'पीडीएफ', daily: 'दैनिक राजस्व', reportHeading: 'संग्रह · दैनिक',
  },
}
const json = (body, status = 200, contentType = 'application/json') => ({ status, contentType, body: contentType === 'application/json' ? JSON.stringify(body) : body })
const summary = {
  grossCollections: 12345.67, todayCollections: 1234.5, monthlyCollections: 5678.9, outstandingReceivables: 2500,
  pendingPayments: 200, totalRefunds: 500, failedPayments: 2, netCollections: 11845.67,
  dailyRevenue: [{ date: '2026-11-17', amount: 1234.5 }], monthlyRevenue: [{ month: '2026-11', amount: 1234.5 }],
  serviceRevenue: [{ service: 'appointment', amount: 123450 }], paymentMethods: [{ method: 'upi', amount: 123450 }],
}
const invoice = { _id: 'invoice-row-1', invoiceNumber: 'INV-LOCAL-001', patientSnapshot: { name: 'Stored Patient', patientId: 'PAT-01' }, serviceDescription: 'Consultation', amountPaise: 125000, paidAt: '2026-11-17T06:30:00Z' }
const payment = { _id: 'payment-row-1', paymentId: 'PAY-LOCAL-001', serviceType: 'appointment', patient: { fullName: 'Stored Patient', patientId: 'PAT-01' }, amountPaise: 125000, gatewayPaymentId: 'gateway-reference-01', createdAt: '2026-11-17T06:30:00Z', status: 'captured' }
const paymentStatuses = ['created', 'pending', 'authorized', 'captured', 'failed', 'partially_refunded', 'refunded']
const payments = paymentStatuses.map((status, index) => ({ ...payment, _id: `payment-row-${index + 1}`, paymentId: `PAY-LOCAL-00${index + 1}`, status }))
const refundStatuses = ['requested', 'requested', 'requested', 'approved', 'processing', 'processed', 'failed', 'rejected']

async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5197', '--strictPort'], { cwd: root, stdio: 'ignore', windowsHide: true })
  const start = Date.now()
  while (Date.now() - start < 20000) {
    try { if ((await fetch(`${base}/src/main.jsx`)).ok) return server } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error('Accounts browser test Vite startup timeout')
}

test('Accounts and Financial Reports localize rendered workflows across language, viewport, and theme', { timeout: 240000 }, async () => {
  const server = await startServer()
  const browser = await chromium.launch({ headless: true })
  await fs.mkdir(shots, { recursive: true })
  try {
    for (const language of ['en', 'hi']) for (const mode of ['light', 'dark']) for (const width of [1440, 768, 390]) {
      const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, acceptDownloads: true })
      await context.addInitScript(({ hospitalId, language, mode }) => localStorage.setItem(`hms-customization:${hospitalId}`, JSON.stringify({ theme: 'care-teal', layout: 'classic-sidebar', mode, language, defaultLanguage: 'en' })), { hospitalId, language, mode })
      const page = await context.newPage()
      const browserErrors = []
      page.on('pageerror', (error) => browserErrors.push(error.message))
      const failedRequests = []
      page.on('requestfailed', (request) => failedRequests.push(`${request.url()} ${request.failure()?.errorText}`))
      let refunds = [{ _id: 'refund-row-1', refundId: 'RFD-LOCAL-001', payment: { paymentId: payment.paymentId }, amountPaise: 2500, reason: 'Stored refund reason', status: 'requested' }]
      refunds = [...refunds, ...refundStatuses.slice(1).map((status, index) => ({ _id: `refund-row-${index + 2}`, refundId: `RFD-LOCAL-00${index + 2}`, payment: { paymentId: payment.paymentId }, amountPaise: 1500 + index, reason: 'Stored refund reason', status }))]
      let refundRequests = 0
      let exportRequests = 0
      let invoiceDownloads = 0
      let failSummary = false
      let failRefund = false
      let delayInvoiceOnce = false

      await page.route('**/api/v1/**', async (route) => {
        const request = route.request()
        const endpoint = new URL(request.url()).pathname.replace('/api/v1', '')
        const user = { id: 'accounts-admin', name: 'Accounts Admin', role: 'hospital_admin', hospital: { id: hospitalId, name: 'Example Hospital', settings: { timezone: 'Asia/Kolkata', currency: 'INR' } }, permissions: ['accounts:view', 'accounts:manage', 'reports:view', 'reports:export'] }
        if (endpoint === '/auth/me') return route.fulfill(json({ success: true, data: { user } }))
        if (endpoint === `/hospitals/${hospitalId}/appearance` && request.method() === 'GET') return route.fulfill(json({ success: true, data: { appearance: { theme: 'care-teal', layout: 'classic-sidebar', language }, defaults: { theme: 'care-teal', layout: 'classic-sidebar', language: 'en' }, availableThemes: ['care-teal'], availableLayouts: ['classic-sidebar'] } }))
        if (endpoint === '/dashboard/stats') return route.fulfill(json({ success: true, data: { todayRevenue: 1234, pendingPayments: 200 } }))
        if (endpoint === '/accounts/summary') return route.fulfill(failSummary ? json({ success: false, message: 'Internal database trace 9182' }, 503) : json({ success: true, data: summary }))
        if (endpoint === '/accounts/transactions') return route.fulfill(json({ success: true, data: { transactions: payments, pagination: { page: 1, limit: 100, total: payments.length, pages: 1 } } }))
        if (endpoint === '/accounts/invoices' && request.method() === 'GET') { if (delayInvoiceOnce) { delayInvoiceOnce = false; await new Promise((resolve) => setTimeout(resolve, 500)) } return route.fulfill(json({ success: true, data: { invoices: [invoice], pagination: { page: 1, limit: 100, total: 1, pages: 1 } } })) }
        if (endpoint === '/accounts/invoices/invoice-row-1.pdf') { invoiceDownloads += 1; return route.fulfill(json('%PDF-1.4 test', 200, 'application/pdf')) }
        if (endpoint === '/accounts/refunds' && request.method() === 'GET') return route.fulfill(json({ success: true, data: { refunds } }))
        if (endpoint === '/accounts/refunds' && request.method() === 'POST') {
          refundRequests += 1
          if (failRefund) return route.fulfill(json({ success: false, message: 'Refund amount is no longer available' }, 409))
          refunds = refunds.map((item, index) => index === 0 ? { ...item, status: 'processing' } : item)
          return route.fulfill(json({ success: true, data: { refund: refunds[0] } }, 201))
        }
        if (endpoint.startsWith('/accounts/refunds/') && request.method() === 'POST') {
          const decision = endpoint.endsWith('/approve') ? 'processing' : 'rejected'
          const refundId = endpoint.split('/').at(-2)
          refunds = refunds.map((item) => item._id === refundId ? { ...item, status: decision } : item)
          return route.fulfill(json({ success: true, data: { refund: refunds.find((item) => item._id === refundId) } }))
        }
        if (endpoint === '/accounts/ledger') return route.fulfill(json({ success: true, data: { entries: [{ _id: 'ledger-row-1', entryId: 'LED-LOCAL-001', entryType: 'payment_received', referenceId: 'PAY-LOCAL-001', debitPaise: 0, creditPaise: 125000, createdAt: '2026-11-17T06:30:00Z' }] } }))
        if (endpoint === '/operations/reports/financial') {
          if (new URL(request.url()).searchParams.get('format') === 'csv') { exportRequests += 1; return route.fulfill(json('Metric,Value\nCaptured,125000', 200, 'text/csv')) }
          return route.fulfill(json({ success: true, data: { mode: 'database_only', period: 'daily', capturedPaymentCount: 1, capturedPaise: 125000, pendingPaymentCount: 2, pendingAmountPaise: 5000, failedPaymentCount: 1, refundCount: 1, refundPaise: 2500, netCollectionsPaise: 122500, serviceRevenue: { appointment: 125000 }, paymentMethods: { upi: 125000 }, collectionsByPeriod: { '2026-11-17': 125000 }, pharmacySales: 1000, pharmacyReturnQuantity: 1, pharmacyReturnAmount: 100, netPharmacySales: 900, purchaseExpensePaise: 10000, purchaseExpenseSource: 'Immutable goods-received movements; separate from Accounts ledger entries', ledgerEntryCount: 1 } }))
        }
        return route.fulfill(json({ success: true, data: {}, items: [], total: 0 }))
      })

      const initialResponse = await page.goto(`${base}/dashboard`)
      await page.waitForTimeout(1000)
      await page.getByRole('heading').first().waitFor({ timeout: 12000 }).catch(async () => {
        throw new Error(`Accounts dashboard did not render: ${page.url()} http=${initialResponse?.status()} html=${(await page.content()).slice(0, 700)} body=${(await page.locator('body').innerText()).slice(0, 400)} errors=${browserErrors.join(' | ')} failed=${failedRequests.join(' | ')}`)
      })

      for (const view of ['reports', 'dashboard', 'transactions', 'invoices', 'refunds', 'ledger']) {
        if (width < 600) await page.getByRole('button', { name: 'Open navigation' }).click()
        if (view === 'invoices' && language === 'en' && mode === 'light' && width === 1440) delayInvoiceOnce = true
        await page.getByRole('button', { name: copy[language].nav[view], exact: true }).click()
        await page.getByRole('heading', { name: copy[language].title[view], level: view === 'reports' ? 2 : 1 }).waitFor()
        if (view === 'reports') await page.getByText(copy[language].reportHeading, { exact: true }).waitFor()
        if (view === 'dashboard') await page.getByText(copy[language].daily, { exact: true }).waitFor()
        if (view === 'transactions') await page.getByText('PAY-LOCAL-001', { exact: true }).waitFor()
        if (view === 'invoices' && language === 'en' && mode === 'light' && width === 1440) {
          await page.getByText('Loading records…', { exact: true }).waitFor()
          await page.screenshot({ path: path.join(shots, 'loading-en-light-1440.png'), fullPage: true })
        }
        if (view === 'invoices') await page.getByText('INV-LOCAL-001', { exact: true }).waitFor()
        if (view === 'refunds') await page.getByText('RFD-LOCAL-001', { exact: true }).waitFor()
        if (view === 'ledger') await page.getByText('LED-LOCAL-001', { exact: true }).waitFor()
        const screenshot = path.join(shots, `${view}-${language}-${mode}-${width}.png`)
        await page.screenshot({ path: screenshot, fullPage: true })

        if (view === 'dashboard') {
          await page.getByText(copy[language].daily, { exact: true }).waitFor()
          assert.ok((await page.locator('.accounts-stats').innerText()).includes(language === 'hi' ? '₹' : '₹'))
        }
        if (view === 'transactions') {
          await page.getByText('PAY-LOCAL-001', { exact: true }).waitFor()
          const transactionStatusLabels = language === 'hi' ? ['बनाया गया', 'लंबित', 'अधिकृत', 'प्राप्त', 'असफल', 'आंशिक धनवापसी', 'धनवापसी की गई'] : ['Created', 'Pending', 'Authorized', 'Captured', 'Failed', 'Partially refunded', 'Refunded']
          for (const label of transactionStatusLabels) assert.ok(await page.getByText(label, { exact: true }).count(), `missing rendered payment status: ${label}`)
          const filters = page.locator('.accounts-filters select')
          let filterRequest = page.waitForRequest((request) => request.url().includes('/accounts/transactions?') && request.url().includes('serviceType=test_booking'))
          await filters.nth(0).selectOption('test_booking')
          const serviceRequest = await filterRequest
          assert.equal(new URL(serviceRequest.url()).searchParams.get('serviceType'), 'test_booking')
          filterRequest = page.waitForRequest((request) => request.url().includes('/accounts/transactions?') && request.url().includes('status=partially_refunded'))
          await filters.nth(1).selectOption('partially_refunded')
          const statusRequest = await filterRequest
          assert.equal(new URL(statusRequest.url()).searchParams.get('status'), 'partially_refunded')
          const fromDate = page.locator('.accounts-filters input[type="date"]').first()
          filterRequest = page.waitForRequest((request) => request.url().includes('/accounts/transactions?') && request.url().includes('from=2026-11-01'))
          await fromDate.fill('2026-11-01')
          const dateRequest = await filterRequest
          assert.equal(new URL(dateRequest.url()).searchParams.get('from'), '2026-11-01')
          await filters.nth(0).selectOption('')
          await filters.nth(1).selectOption('')
          await fromDate.fill('')
          let promptIndex = 0
          const prompts = []
          page.on('dialog', async (dialog) => {
            prompts.push(dialog.message())
            await dialog.accept(promptIndex++ === 0 ? '25' : 'Test refund reason')
          })
          await page.getByRole('button', { name: language === 'hi' ? 'धनवापसी अनुरोध करें' : 'Request refund', exact: true }).first().click()
          await page.getByText(language === 'hi' ? 'धनवापसी अनुरोध भेजा गया।' : 'Refund request submitted.', { exact: true }).waitFor()
          assert.equal(prompts.length, 2)
          assert.ok(prompts[0].includes(copy[language].refundPrompt))
          assert.equal(prompts[1], copy[language].reasonPrompt)
          assert.equal(refundRequests, 1)
          await page.screenshot({ path: path.join(shots, `refund-success-${language}-${mode}-${width}.png`), fullPage: true })
          page.removeAllListeners('dialog')
          if (language === 'hi' && mode === 'dark' && width === 390) {
            await page.getByText(language === 'hi' ? 'धनवापसी अनुरोध भेजा गया।' : 'Refund request submitted.', { exact: true }).waitFor({ state: 'hidden' })
            failRefund = true
            let failedPromptIndex = 0
            page.on('dialog', async (dialog) => { await dialog.accept(failedPromptIndex++ === 0 ? '25' : 'Test refund reason') })
            await page.getByRole('button', { name: 'धनवापसी अनुरोध करें', exact: true }).first().click()
            await page.getByRole('alert').getByText('धनवापसी की यह राशि अब उपलब्ध नहीं है').waitFor()
            assert.equal(refundRequests, 2)
            await page.screenshot({ path: path.join(shots, 'refund-error-hi-dark-390.png'), fullPage: true })
            page.removeAllListeners('dialog')
          }
        }
        if (view === 'invoices') {
          await page.getByText('INV-LOCAL-001', { exact: true }).waitFor()
          const pdfRequest = page.waitForRequest((request) => request.url().includes('/accounts/invoices/invoice-row-1.pdf'))
          const pdfDownload = page.waitForEvent('download')
          await page.getByRole('button', { name: copy[language].pdf, exact: true }).click()
          await pdfRequest
          assert.equal((await pdfDownload).suggestedFilename(), 'INV-LOCAL-001.pdf')
          assert.equal(invoiceDownloads, 1)
          const search = page.getByPlaceholder(language === 'hi' ? 'चालान खोजें' : 'Search invoices')
          await search.fill('no matching record')
          await page.getByText(copy[language].empty, { exact: true }).waitFor()
          await search.fill('')
        }
        if (view === 'refunds') {
          await page.getByText('RFD-LOCAL-001', { exact: true }).waitFor()
          const refundStatusLabels = language === 'hi' ? ['अनुरोधित', 'स्वीकृत', 'प्रक्रिया में', 'प्रक्रिया पूरी', 'असफल', 'अस्वीकृत'] : ['Requested', 'Approved', 'Processing', 'Processed', 'Failed', 'Rejected']
          for (const label of refundStatusLabels) assert.ok(await page.getByText(label, { exact: true }).count(), `missing rendered refund status: ${label}`)
          await page.getByRole('button', { name: language === 'hi' ? 'मंज़ूर करें' : 'Approve', exact: true }).first().click()
          await page.getByText(language === 'hi' ? 'धनवापसी स्वीकृत हुई।' : 'Refund approved.', { exact: true }).waitFor()
          await page.getByRole('button', { name: language === 'hi' ? 'अस्वीकार करें' : 'Reject', exact: true }).click()
          await page.getByText(language === 'hi' ? 'धनवापसी अस्वीकृत हुई।' : 'Refund rejected.', { exact: true }).waitFor()
        }
        if (view === 'reports') {
          await page.getByText(copy[language].reportHeading, { exact: true }).waitFor()
          const csvRequest = page.waitForRequest((request) => request.url().includes('/operations/reports/financial') && request.url().includes('format=csv'))
          const csvDownload = page.waitForEvent('download')
          await page.getByRole('button', { name: copy[language].export, exact: true }).click()
          await csvRequest
          assert.equal((await csvDownload).suggestedFilename(), 'financial-report.csv')
          assert.equal(exportRequests, 1)
          assert.ok(await page.getByText(language === 'hi' ? 'प्राप्त भुगतान' : 'Captured payments', { exact: true }).count())
        }
        const overflow = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, offenders: [...document.querySelectorAll('body *')].map((element) => ({ element, rect: element.getBoundingClientRect() })).filter(({ element, rect }) => rect.width && rect.right > innerWidth + 1 && getComputedStyle(element).position !== 'fixed').slice(0, 8).map(({ element, rect }) => `${element.tagName}.${String(element.className?.baseVal || element.className).slice(0, 60)}:${Math.round(rect.left)}-${Math.round(rect.right)} (${element.textContent.trim().slice(0, 40)})`) }))
        assert.ok(overflow.scrollWidth <= overflow.width + 1, `${view} horizontal overflow at ${width}px: ${overflow.scrollWidth}/${overflow.width}; ${overflow.offenders.join('; ')}`)
      }

      if (language === 'hi' && mode === 'dark' && width === 390) {
        failSummary = true
        if (width < 600) await page.getByRole('button', { name: 'Open navigation' }).click()
        await page.getByRole('button', { name: copy[language].nav.transactions, exact: true }).click()
        await page.getByRole('alert').getByText('लेखा जानकारी लोड नहीं हो सकी').waitFor()
        assert.equal(await page.getByText('Internal database trace 9182').count(), 0)
        await page.getByRole('table').getByText('प्राप्त', { exact: true }).waitFor()
        await page.screenshot({ path: path.join(shots, 'api-error-hi-dark-390.png'), fullPage: true })
        failRefund = true
      }
      await context.close()
    }
  } finally {
    await browser.close()
    server.kill()
  }
})
