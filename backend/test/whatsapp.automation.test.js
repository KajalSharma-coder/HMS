const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')

const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Notification = require('../src/models/Notification')
const NotificationPreference = require('../src/models/NotificationPreference')
const Announcement = require('../src/models/Announcement')
const { processOne, notifyEvent } = require('../src/services/notifications')
const {
  releaseDocumentForWhatsApp,
  verifySignedDocumentAccessToken,
  getDocumentDeliveryStatus,
  resendDocumentNotification,
} = require('../src/services/whatsappDocumentService')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const { deliverAnnouncement } = require('../src/services/announcements')

let httpServer
let baseUrl

async function apiReq(path, { method = 'GET', body = null, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Origin: 'http://localhost:5173',
      ...(body && typeof body === 'object' ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* plain text */ }
  return { status: res.status, text, json, headers: res.headers }
}

async function authHeaders(email, password) {
  const res = await apiReq('/api/v1/auth/login', { method: 'POST', body: { email, password } })
  assert.equal(res.status, 200)
  const cookie = res.headers.get('set-cookie') || ''
  return { Cookie: cookie.split(';')[0] }
}

async function cleanupWhatsappFixtures() {
  const NotificationWebhookEvent = require('../src/models/NotificationWebhookEvent')
  await NotificationWebhookEvent.deleteMany({ eventId: 'meta:evt-wa-1' })
  const existing = await Hospital.find({ code: { $in: ['ALPHA-WA', 'BETA-WA', 'WA-HOSP-A', 'WA-HOSP-B', 'WA-TEST-A', 'WA-TEST-B'] } }).select('_id').lean()
  const ids = existing.map((h) => h._id)
  if (ids.length) {
    await Promise.all([
      Notification.deleteMany({ hospital: { $in: ids } }),
      NotificationPreference.deleteMany({ hospital: { $in: ids } }),
      Announcement.deleteMany({ hospital: { $in: ids } }),
      Patient.deleteMany({ hospital: { $in: ids } }),
      User.deleteMany({ hospital: { $in: ids } }),
      Hospital.deleteMany({ _id: { $in: ids } }),
    ])
  }
}

test.before(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-careflow-whatsapp-2026-123456'
  process.env.META_APP_SECRET = 'test-meta-app-secret-2026'
  process.env.META_WEBHOOK_VERIFY_TOKEN = 'test-verify-token-2026'
  const target = resolveTestTarget()
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(target.uri)
  }
  await verifyConnectedTestDatabase(mongoose.connection, target)
  await cleanupWhatsappFixtures()
  await Promise.all([
    Hospital.init(),
    User.init(),
    Patient.init(),
    Notification.init(),
    NotificationPreference.init(),
    Announcement.init(),
  ])
  await cleanupWhatsappFixtures()
  httpServer = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => httpServer.once('listening', resolve))
  const { port } = httpServer.address()
  baseUrl = `http://127.0.0.1:${port}`
})

test.after(async () => {
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve))
  if (mongoose.connection.readyState === 1) {
    await cleanupWhatsappFixtures()
  }
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect()
  }
})

test('WhatsApp Centralized Document & Notification Automation End-to-End', async () => {
  const hospitalA = await Hospital.create({
    name: 'Careflow Alpha Hospital',
    code: 'ALPHA-WA',
    email: 'alpha@careflow.test',
    phone: '9876543210',
    settings: {
      notifications: {
        enabled: true,
        whatsappEnabled: true,
        whatsappProvider: 'mock',
        whatsappMode: 'secure_link',
        whatsappDirectAttachmentApproved: false,
        defaultLanguage: 'en',
        categories: { appointments: true, tests: true, admission: true, discharge: true, payments: true, revisits: true },
        whatsappCategories: {
          prescriptions: true,
          labReports: true,
          appointments: true,
          billing: true,
          admissionDischarge: true,
          documents: true,
          employeeDuty: true,
          announcements: true,
          leaveAndTasks: true,
        },
      },
    },
  })

  const hospitalB = await Hospital.create({
    name: 'Careflow Beta Hospital',
    code: 'BETA-WA',
    email: 'beta@careflow.test',
    phone: '9876543211',
  })

  const pwdHash = await User.hashPassword('AdminPass!2026')
  const adminA = await User.create({
    name: 'Alpha Admin',
    email: 'admin.alpha@careflow.test',
    mobile: '9876500001',
    password: pwdHash,
    role: 'hospital_admin',
    hospital: hospitalA._id,
  })
  const staffA = await User.create({
    name: 'Nurse Priya',
    email: 'nurse.alpha@careflow.test',
    mobile: '9876500002',
    whatsappNumber: '+919876500002',
    whatsappVerified: true,
    employeeId: 'EMP-WA-01',
    password: pwdHash,
    role: 'nursing_staff',
    hospital: hospitalA._id,
  })
  const adminB = await User.create({
    name: 'Beta Admin',
    email: 'admin.beta@careflow.test',
    mobile: '9876500003',
    password: pwdHash,
    role: 'hospital_admin',
    hospital: hospitalB._id,
  })

  const patientA = await Patient.create({
    patientId: 'HMS-WA-001',
    hospital: hospitalA._id,
    fullName: 'Aarav Sharma',
    gender: 'male',
    mobile: '9876511111',
    whatsappNumber: '9876511111',
    whatsappCountryCode: '+91',
    whatsappVerified: true,
    email: 'aarav@careflow.test',
  })

  const patientNoConsent = await Patient.create({
    patientId: 'HMS-WA-002',
    hospital: hospitalA._id,
    fullName: 'Meera Verma',
    gender: 'female',
    mobile: '9876522222',
  })

  await NotificationPreference.create({
    hospital: hospitalA._id,
    patient: patientA._id,
    whatsapp: true,
    whatsappVerified: true,
    language: 'en',
    categories: { appointments: true, tests: true, admission: true, discharge: true, payments: true, revisits: true },
  })

  // 1. Draft/unverified/unpublished documents MUST be blocked
  const blockedDraft = await releaseDocumentForWhatsApp({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    documentType: 'prescription',
    documentId: 'RX-DRAFT-1',
    releaseStatus: 'draft',
    uploaderId: adminA._id,
    uploaderRole: 'doctor',
  })
  assert.equal(blockedDraft.delivered, false)
  assert.equal(blockedDraft.status, 'blocked_unreleased')

  const blockedUnverified = await releaseDocumentForWhatsApp({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    documentType: 'lab_report',
    documentId: 'LAB-UNVERIFIED-1',
    releaseStatus: 'unverified',
    uploaderId: adminA._id,
    uploaderRole: 'lab_staff',
  })
  assert.equal(blockedUnverified.delivered, false)
  assert.equal(blockedUnverified.status, 'blocked_unreleased')

  // 2. Consent enforcement: patient without consent must NOT receive WhatsApp
  const noConsentRes = await releaseDocumentForWhatsApp({
    hospitalId: hospitalA._id,
    patientId: patientNoConsent._id,
    documentType: 'prescription',
    documentId: 'RX-NOCONSENT-1',
    releaseStatus: 'finalized',
    uploaderId: adminA._id,
    uploaderRole: 'doctor',
  })
  assert.equal(noConsentRes.delivered, false)
  assert.equal(noConsentRes.status, 'consent_required')

  // 3. Finalized prescription -> Mode A secure link delivery
  const rxRelease = await releaseDocumentForWhatsApp({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    documentType: 'prescription',
    documentId: 'RX-FINAL-1',
    documentVersion: 1,
    releaseStatus: 'finalized',
    uploaderId: adminA._id,
    uploaderRole: 'doctor',
    title: 'Finalized Prescription',
    variables: { doctorName: 'Dr. Mehta' },
  })
  assert.equal(rxRelease.delivered, true)
  assert.equal(rxRelease.deliveryMode, 'secure_link')

  // Verify signed document link token & cross-hospital isolation
  const rxDoc = await Notification.findById(rxRelease.notificationId).select('+renderedText').lean()
  assert(rxDoc.renderedText.includes('docToken='))
  assert(!rxDoc.renderedText.includes(patientA.patientId), 'Public message/URL must not leak Patient ID in token')
  const tokenMatch = rxDoc.renderedText.match(/docToken=([^\s]+)/)
  assert(tokenMatch)
  const rawToken = decodeURIComponent(tokenMatch[1])
  const okToken = verifySignedDocumentAccessToken(rawToken, hospitalA._id, { patientId: patientA._id })
  assert.equal(okToken.valid, true)
  const wrongHospital = verifySignedDocumentAccessToken(rawToken, hospitalB._id, { patientId: patientA._id })
  assert.equal(wrongHospital.valid, false)
  const wrongPatient = verifySignedDocumentAccessToken(rawToken, hospitalA._id, { patientId: patientNoConsent._id })
  assert.equal(wrongPatient.valid, false)

  // 4. Duplicate prevention (same idempotency key returns same notification without duplicate)
  const rxDup = await releaseDocumentForWhatsApp({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    documentType: 'prescription',
    documentId: 'RX-FINAL-1',
    documentVersion: 1,
    releaseStatus: 'finalized',
    uploaderId: adminA._id,
    uploaderRole: 'doctor',
    title: 'Finalized Prescription',
    variables: { doctorName: 'Dr. Mehta' },
  })
  assert.equal(rxDup.notificationId, rxRelease.notificationId)

  // 5. Verified Lab Report PDF with Mode B enabled + approved + consented + verified
  await Hospital.updateOne(
    { _id: hospitalA._id },
    { $set: { 'settings.notifications.whatsappMode': 'direct_attachment', 'settings.notifications.whatsappDirectAttachmentApproved': true } },
  )
  const pdfBuf = Buffer.from('%PDF-1.4\n%MockLabReport\n', 'utf8')
  const labRelease = await releaseDocumentForWhatsApp({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    documentType: 'lab_report',
    documentId: 'LAB-VERIFIED-1',
    documentVersion: 1,
    releaseStatus: 'verified',
    uploaderId: adminA._id,
    uploaderRole: 'lab_staff',
    title: 'CBC Report',
    fileBuffer: pdfBuf,
    mimeType: 'application/pdf',
    filename: 'CBC-Report.pdf',
  })
  assert.equal(labRelease.delivered, true)
  assert.equal(labRelease.deliveryMode, 'direct_attachment')

  // 6. Payment receipt, appointment confirmation, duty assignment, announcement
  await notifyEvent({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    eventType: 'payment_success',
    referenceId: 'PAY-WA-1',
    idempotencyKey: 'pay-wa-1',
    variables: { invoiceNumber: 'INV-WA-1', amount: 'INR 500.00' },
  })
  await notifyEvent({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    eventType: 'appointment_confirmed',
    referenceId: 'APT-WA-1',
    idempotencyKey: 'apt-wa-1',
    variables: { doctorName: 'Dr. Mehta', appointmentDate: '2026-12-20', appointmentTime: '10:30', tokenNumber: '12' },
  })
  await notifyEvent({
    hospitalId: hospitalA._id,
    staffUserId: staffA._id,
    eventType: 'duty_assigned',
    referenceId: 'DUTY-WA-1',
    idempotencyKey: 'duty-wa-1',
    variables: { date: '2026-12-20', time: '08:00-16:00', serviceName: 'Morning Shift' },
  })
  const ann = await Announcement.create({
    hospital: hospitalA._id,
    title: 'Ward Safety Briefing',
    message: 'All nursing staff attend safety briefing at 9 AM.',
    targetType: 'all',
    channels: { inApp: true, email: false, whatsapp: true },
    createdBy: adminA._id,
  })
  await deliverAnnouncement(ann)

  // Process outbox queue
  while (await processOne({ hospitalId: hospitalA._id })) {
    // drain queue
  }

  const sentRx = await Notification.findById(rxRelease.notificationId).lean()
  assert.equal(sentRx.status, 'sent')
  assert(sentRx.providerReference)
  await Notification.updateOne({ _id: sentRx._id }, { $set: { provider: 'meta' } })

  // 7. Webhook verification + status progression + out-of-order + duplicate protection
  const verifyRes = await apiReq('/api/v1/notifications/webhooks/meta?hub.mode=subscribe&hub.verify_token=test-verify-token-2026&hub.challenge=challenge-ok')
  assert.equal(verifyRes.status, 200)
  assert.equal(verifyRes.text, 'challenge-ok')

  const webhookBody = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{
      changes: [{
        value: {
          statuses: [
            { id: sentRx.providerReference, status: 'delivered' },
            { id: sentRx.providerReference, status: 'read' },
          ],
        },
      }],
    }],
  })
  const sig = `sha256=${crypto.createHmac('sha256', 'test-meta-app-secret-2026').update(Buffer.from(webhookBody)).digest('hex')}`

  const badSig = await apiReq('/api/v1/notifications/webhooks/meta', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
    body: webhookBody,
  })
  assert.equal(badSig.status, 401)

  const whOk = await apiReq('/api/v1/notifications/webhooks/meta', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig, 'x-provider-event-id': 'evt-wa-1' },
    body: webhookBody,
  })
  assert.equal(whOk.status, 200)

  const readRx = await Notification.findById(rxRelease.notificationId).lean()
  assert.equal(readRx.status, 'read')

  // Duplicate webhook idempotency
  const whDup = await apiReq('/api/v1/notifications/webhooks/meta', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig, 'x-provider-event-id': 'evt-wa-1' },
    body: webhookBody,
  })
  assert.equal(whDup.status, 200)

  // 8. Opt-out mid-queue revalidation -> marked 'skipped'
  const optOutNotif = await releaseDocumentForWhatsApp({
    hospitalId: hospitalA._id,
    patientId: patientA._id,
    documentType: 'invoice',
    documentId: 'INV-OPTOUT-1',
    documentVersion: 1,
    releaseStatus: 'released',
    uploaderId: adminA._id,
    uploaderRole: 'accountant',
    variables: { invoiceNumber: 'INV-OPTOUT-1', amount: 'INR 100.00' },
  })
  assert.equal(optOutNotif.delivered, true)
  await NotificationPreference.updateOne({ hospital: hospitalA._id, patient: patientA._id }, { $set: { whatsappOptOut: true, whatsapp: false } })
  await processOne({ hospitalId: hospitalA._id })
  const skippedDoc = await Notification.findById(optOutNotif.notificationId).lean()
  assert.equal(skippedDoc.status, 'skipped')

  // 9. Delivery status lookup, manual resend, and cross-hospital isolation via API
  const statusInfo = await getDocumentDeliveryStatus({ hospitalId: hospitalA._id, documentId: 'RX-FINAL-1', documentType: 'prescription' })
  assert.equal(statusInfo.displayStatus, 'Read')

  const cloned = await resendDocumentNotification({ hospitalId: hospitalA._id, notificationId: rxRelease.notificationId, actorId: adminA._id })
  assert(cloned._id)
  assert.equal(cloned.status, 'queued')

  const headersB = await authHeaders('admin.beta@careflow.test', 'AdminPass!2026')
  const crossRes = await apiReq(`/api/v1/notifications/detail/${rxRelease.notificationId}`, { headers: headersB })
  assert.equal(crossRes.status, 404)
})
