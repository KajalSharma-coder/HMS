import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(import.meta.url)
const fixture = require(path.join(repoRoot, 'backend/test/browser-fixture.js'))
const frontendOrigin = process.env.PHASE8B_FRONTEND_ORIGIN || 'http://127.0.0.1:5173'
const apiBase = process.env.PHASE8B_API_ORIGIN || 'http://127.0.0.1:5100/api/v1'
const evidenceDir = path.join(repoRoot, 'frontend/test-results/phase8b-patient-persistence')
const runId = `patient-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`

function assertLoopback(value, label) {
  const url = new URL(value)
  assert.equal(url.protocol, 'http:', `${label} must use HTTP`)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), `${label} must be loopback`)
  return url.origin
}

test('Existing Patient Directory reload, update and deactivate persistence', async () => {
  assert.equal(process.env.NODE_ENV, 'test', 'Set NODE_ENV=test in the isolated server environment')
  assert.equal(process.env.RAZORPAY_MODE, 'test')
  assert.equal(process.env.NOTIFICATION_DELIVERY_MODE, 'mock')
  const frontOrigin = assertLoopback(frontendOrigin, 'Frontend')
  const backendOrigin = assertLoopback(apiBase, 'Backend')
  assert.equal(frontOrigin, 'http://127.0.0.1:5173')
  assert.equal(apiBase, 'http://127.0.0.1:5100/api/v1')
  assert.notEqual(frontOrigin, backendOrigin)
  await mkdir(evidenceDir, { recursive: true })
  const health = await fetch(`${apiBase}/health`, { redirect: 'error' })
  assert.equal(health.status, 200)
  assert.equal((await health.json()).service, 'careflow-hms-api')

  let auth
  let fixtureCreated = false
  let patientMongoId
  let patientPublicId
  const evidence = { runId, workflow: 'Patient Directory', browser: 'Chromium (Playwright)', viewport: { width: 1366, height: 900 }, backendOrigin, stages: [], api: [], cleanup: 'fixture not created' }
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: evidence.viewport, serviceWorkers: 'block' })
  const page = await context.newPage()
  let probePage
  const lifecycle = []
  const recordLifecycle = checkpoint => {
    const pageState = target => ({ closed: target ? target.isClosed() : null, url: target && !target.isClosed() ? target.url() : null })
    lifecycle.push({
      checkpoint,
      at: new Date().toISOString(),
      browserConnected: browser.isConnected(),
      pageCount: context.pages().length,
      originalPage: pageState(page),
      probePage: pageState(probePage)
    })
  }
  let cleanupStarted = false
  let originalError
  recordLifecycle('page-created')
  browser.on('disconnected', () => recordLifecycle('browser-disconnected'))
  context.on('close', () => recordLifecycle('context-closed'))
  page.on('close', () => recordLifecycle('page-closed'))
  page.on('crash', error => {
    evidence.pageCrash = { message: error?.message || 'Page crashed' }
    recordLifecycle('page-crashed')
  })
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) evidence.navigations = [...(evidence.navigations || []), frame.url()]
  })
  const unexpectedApiUrls = []
  const apiResponses = []
  const navigationResponses = []
  page.on('response', response => {
    if (new URL(response.url()).origin === frontOrigin) navigationResponses.push({ url: response.url(), status: response.status(), redirected: response.request().redirectedFrom() !== null })
  })
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/v1/')) {
      if (url.origin !== backendOrigin) unexpectedApiUrls.push(`${request.method()} ${url.origin}${url.pathname}`)
      evidence.api.push({ method: request.method(), path: url.pathname.replace('/api/v1', '') })
    }
  })
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/api/v1/')) {
      apiResponses.push({ origin: url.origin, path: url.pathname, status: response.status(), redirected: response.request().redirectedFrom() !== null })
      const entry = [...evidence.api].reverse().find(item => item.path === url.pathname.replace('/api/v1', '') && item.status === undefined)
      if (entry) entry.status = response.status()
    }
  })

  const save = async (stage, identifier) => {
    assert.deepEqual(unexpectedApiUrls, [], 'API request escaped the configured isolated backend')
    await page.screenshot({ path: path.join(evidenceDir, `${runId}-${stage}.png`), fullPage: true })
    evidence.stages.push({ stage, patientId: identifier || patientPublicId || null, url: page.url() })
    await writeFile(path.join(evidenceDir, `${runId}.json`), JSON.stringify(evidence, null, 2))
  }
  const patientRow = () => page.locator('.directory-table tbody tr').filter({ hasText: patientPublicId })
  const openPatients = async () => {
    await page.getByRole('button', { name: 'Patients', exact: true }).click()
    await page.getByRole('heading', { name: 'Patients', exact: true }).waitFor()
  }

  try {
    await page.goto(frontOrigin, { waitUntil: 'domcontentloaded' })
    const effectiveApiBase = await page.evaluate(() => window.__HMS_API_BASE_URL__)
    recordLifecycle('rendered-api-base-inspected')
    assert.equal(effectiveApiBase, apiBase, 'Rendered frontend API target does not match runner backend')
    assert.equal(new URL(page.url()).origin, frontOrigin, 'Frontend navigated away from the approved origin')
    assert.deepEqual(unexpectedApiUrls, [], 'Unexpected API destination observed during page initialization')
    await page.getByLabel(/email address/i).waitFor({ state: 'visible', timeout: 10000 })
    assert.equal(new URL(page.url()).pathname, '/login', 'Application did not settle on the login route')
    const originalLoginUrl = page.url()
    const routingProbeUrl = `${effectiveApiBase}/health`
    probePage = await context.newPage()
    const probeRequests = []
    const probeResponses = []
    const probeFailures = []
    const probeNavigations = []
    probePage.on('request', request => probeRequests.push({ url: request.url(), method: request.method() }))
    probePage.on('response', response => probeResponses.push({
      url: response.url(),
      status: response.status(),
      redirected: response.request().redirectedFrom() !== null
    }))
    probePage.on('requestfailed', request => probeFailures.push({
      url: request.url(),
      method: request.method(),
      error: request.failure()?.errorText || 'request failed'
    }))
    probePage.on('framenavigated', frame => {
      if (frame === probePage.mainFrame()) probeNavigations.push(frame.url())
    })
    evidence.routingProbe = { url: routingProbeUrl, requests: probeRequests, responses: probeResponses, failures: probeFailures, navigations: probeNavigations }
    // Listeners are installed before navigating the dedicated probe page; the login page remains untouched.
    const routingRequestPromise = probePage.waitForRequest(request => request.url() === routingProbeUrl, { timeout: 10000 })
    const routingProbeResponsePromise = probePage.waitForResponse(response => response.url() === routingProbeUrl, { timeout: 10000 })
    recordLifecycle('before-browser-health-probe')
    const routingProbePromises = await Promise.allSettled([
      probePage.goto(routingProbeUrl, { waitUntil: 'domcontentloaded', timeout: 10000 }),
      routingRequestPromise,
      routingProbeResponsePromise
    ])
    recordLifecycle('browser-health-probe-settled')
    const [routingNavigationState, routingRequestState, routingProbeResponseState] = routingProbePromises
    if (routingNavigationState.status === 'rejected') throw routingNavigationState.reason
    if (routingRequestState.status === 'rejected') throw routingRequestState.reason
    if (routingProbeResponseState.status === 'rejected') throw routingProbeResponseState.reason
    const routingNavigationResponse = routingNavigationState.value
    const routingRequest = routingRequestState.value
    const routingProbeResponse = routingProbeResponseState.value
    assert.equal(routingRequest.method(), 'GET')
    assert.equal(routingRequest.url(), routingProbeUrl)
    assert.equal(routingProbeResponse.url(), routingProbeUrl, 'Health probe request URL did not use the exact configured API base')
    assert.equal(routingProbeResponse.request().method(), 'GET')
    assert.equal(routingProbeResponse.status(), 200)
    assert.equal(routingNavigationResponse.url(), routingProbeUrl)
    assert.equal(new URL(routingProbeResponse.url()).origin, backendOrigin)
    assert.equal(routingProbeResponse.request().redirectedFrom(), null, 'Health probe must not be redirected')
    assert.deepEqual(JSON.parse(await routingProbeResponse.text()), { success: true, service: 'careflow-hms-api', status: 'ok' })
    assert.deepEqual(probeFailures, [], 'Health probe navigation must not have failed requests')
    assert.deepEqual(probeNavigations, [routingProbeUrl], 'Probe page must navigate only to the exact health URL')
    assert.ok(probeResponses.some(response => response.url === routingProbeUrl && response.status === 200 && !response.redirected))
    assert.ok(apiResponses.every(response => response.origin === backendOrigin), 'Frontend API request used an unexpected origin')
    assert.ok(apiResponses.every(response => !response.redirected && (response.status < 300 || (response.path.endsWith('/auth/me') && response.status === 401))), 'Frontend API request redirected or returned an unexpected status during preflight')
    assert.ok(navigationResponses.length > 0 && navigationResponses.every(response => !response.redirected && response.status < 400), 'Frontend navigation redirected or failed during preflight')
    assert.equal(page.isClosed(), false, 'Original login page closed during routing probe')
    assert.equal(page.url(), originalLoginUrl, 'Original login page navigated during routing probe')
    assert.equal(await page.evaluate(() => window.__HMS_API_BASE_URL__), apiBase, 'Original login page API base changed during routing probe')
    await probePage.close()
    recordLifecycle('probe-page-closed-after-assertions')
    assert.equal(context.pages().length, 1, 'Only the original login page should remain after probe cleanup')
    recordLifecycle('all-routing-preflight-passed')

    // All routing checks pass before resetting credentials for the exact existing synthetic account.
    auth = await fixture.resumeExistingPatientFixture({
      hospitalId: '6b005b3743f98d130cb180a2',
      patientMongoId: '6b005b39f15a0f217b822758',
      patientPublicId: 'HMS-2026-000201'
    })
    fixtureCreated = true
    patientMongoId = auth.patientMongoId
    patientPublicId = auth.patientPublicId
    await page.getByLabel(/email address/i).fill(auth.email)
    await page.getByLabel(/password/i).fill(auth.password)
    await page.getByRole('button', { name: /sign in/i }).click()
    await page.getByRole('heading', { name: /good morning/i }).waitFor()
    await openPatients()

    const row = patientRow()
    await row.waitFor()
    assert.equal(await row.locator('small').innerText(), patientPublicId)
    assert.ok(await row.locator('.record-status.active').count(), 'Existing patient must be active before continuation')
    const existingName = await row.locator('.directory-person b').innerText()
    const rowBeforeReload = await row.innerText()
    await save('existing-listed')
    await row.getByRole('button', { name: /view profile/i }).click()
    await page.getByRole('dialog').getByText(existingName).waitFor()
    await page.getByRole('dialog').getByText('9876543210').waitFor()
    await save('existing-detail')
    await page.reload()
    await page.getByRole('heading', { name: /good morning/i }).waitFor()
    await openPatients()
    await patientRow().getByText(existingName).waitFor()
    assert.equal(await patientRow().innerText(), rowBeforeReload, 'Existing patient row values changed after reload')
    await save('reload-existing')

    await patientRow().getByRole('button', { name: 'Edit' }).click()
    const form = page.locator('#directory-form')
    const updatedName = `${existingName} Updated ${runId}`
    await form.getByLabel(/full name/i).fill(updatedName)
    await page.getByRole('button', { name: /save changes/i }).click()
    await patientRow().getByText(updatedName).waitFor()
    await save('updated')
    await page.reload()
    await page.getByRole('heading', { name: /good morning/i }).waitFor()
    await openPatients()
    await patientRow().getByText(updatedName).waitFor()
    await save('reload-updated')

    await patientRow().getByRole('button', { name: /deactivate/i }).click()
    await page.getByRole('dialog').getByRole('button', { name: /deactivate/i }).click()
    await patientRow().getByText(/inactive/i).waitFor()
    await save('deactivated')
    await page.reload()
    await page.getByRole('heading', { name: /good morning/i }).waitFor()
    await openPatients()
    await page.getByLabel(/filter by status/i).selectOption('inactive')
    await patientRow().getByText(updatedName).waitFor()
    await patientRow().getByText(/inactive/i).waitFor()
    await save('reload-deactivated')
    evidence.result = 'PASS; existing patient reload, update, and deactivate persistence verified'
  } catch (error) {
    originalError = error
    evidence.originalException = {
      name: error?.name || 'Error',
      message: error?.message || String(error),
      stack: error?.stack || null
    }
    recordLifecycle('original-exception-captured')
    evidence.lifecycle = lifecycle
    evidence.result = 'FAILED'
    await writeFile(path.join(evidenceDir, `${runId}.json`), JSON.stringify(evidence, null, 2))
    throw error
  } finally {
    if (!cleanupStarted) {
      cleanupStarted = true
      recordLifecycle('cleanup-started')
      try {
      if (probePage && !probePage.isClosed()) await probePage.close()
      if (fixtureCreated && patientMongoId) {
        const cleanup = await fixture.cleanup()
        evidence.cleanup = cleanup.find(item => item.mongoId === patientMongoId)?.outcome || 'not_reported'
      } else if (fixtureCreated) evidence.cleanup = 'fixture created; no patient ID registered; no patient cleanup attempted'
      } finally {
        recordLifecycle('before-context-close')
        evidence.lifecycle = lifecycle
        if (originalError) evidence.originalException = {
          name: originalError?.name || 'Error',
          message: originalError?.message || String(originalError),
          stack: originalError?.stack || null
        }
        await writeFile(path.join(evidenceDir, `${runId}.json`), JSON.stringify(evidence, null, 2))
        await context.close()
        recordLifecycle('after-context-close')
        if (browser.isConnected()) await browser.close()
        recordLifecycle('after-browser-close')
      }
    }
  }
})
