const crypto = require('node:crypto')
const Hospital = require('../models/Hospital')
const Patient = require('../models/Patient')
const User = require('../models/User')
const Notification = require('../models/Notification')
const NotificationPreference = require('../models/NotificationPreference')
const AuditLog = require('../models/AuditLog')
const { enqueueNotification } = require('./notifications')
const {
  uploadMetaWhatsAppMedia,
  resolveHospitalWhatsAppConfig,
  isHospitalLiveWhatsAppEnabled,
  maskPhone,
} = require('./notificationProviders')

const DOCUMENT_EVENT_MAP = {
  prescription: 'prescription_available',
  uploaded_prescription: 'prescription_available',
  consultation_summary: 'document_available',
  follow_up_instruction: 'document_available',
  referral_document: 'document_available',
  medical_document: 'document_available',
  lab_report: 'test_results_available',
  uploaded_lab_report: 'test_results_available',
  imaging_report: 'test_results_available',
  revised_lab_report: 'test_results_available',
  discharge_summary: 'discharge_documents_available',
  final_bill: 'discharge_documents_available',
  payment_receipt: 'payment_success',
  invoice: 'invoice_available',
  pharmacy_invoice: 'invoice_available',
  pharmacy_receipt: 'payment_success',
  settlement_document: 'discharge_documents_available',
  employee_document: 'document_available',
}

const ALLOWED_DOCUMENT_TYPES = new Set(Object.keys(DOCUMENT_EVENT_MAP))
const BLOCKED_RELEASE_STATUSES = new Set([
  'draft',
  'pending',
  'unverified',
  'in_progress',
  'sample_collected',
  'sample_rejected',
  'internal',
  'confidential',
  'unpublished',
  'rejected',
  'cancelled',
  'void',
])
const RELEASED_STATUSES = new Set([
  'finalized',
  'published',
  'verified',
  'released',
  'approved',
  'completed',
  'paid',
  'captured',
])

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
])

function getSigningSecret() {
  return process.env.DOCUMENT_LINK_SECRET || process.env.JWT_SECRET || 'careflow-doc-link-fallback-secret-2026'
}

function createSignedDocumentAccessToken({
  hospitalId,
  patientId = null,
  staffUserId = null,
  documentType,
  documentId,
  documentVersion = 1,
  expiresInHours = 72,
}) {
  const exp = Date.now() + Math.max(1, Number(expiresInHours) || 72) * 3600_000
  const payload = {
    h: String(hospitalId),
    p: patientId ? String(patientId) : '',
    s: staffUserId ? String(staffUserId) : '',
    t: String(documentType),
    d: String(documentId),
    v: Number(documentVersion || 1),
    exp,
    jti: crypto.randomBytes(8).toString('hex'),
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

function verifySignedDocumentAccessToken(token, expectedHospitalId, expectedRecipient = {}) {
  const raw = String(token || '')
  const parts = raw.split('.')
  if (parts.length !== 2) return { valid: false, reason: 'Invalid token format' }
  const [encoded, suppliedSig] = parts
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url')
  if (suppliedSig.length !== expectedSig.length) return { valid: false, reason: 'Invalid signature' }
  if (!crypto.timingSafeEqual(Buffer.from(suppliedSig), Buffer.from(expectedSig))) {
    return { valid: false, reason: 'Invalid signature' }
  }
  let payload
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch {
    return { valid: false, reason: 'Malformed payload' }
  }
  if (!payload || Number(payload.exp || 0) < Date.now()) {
    return { valid: false, reason: 'Link expired' }
  }
  if (expectedHospitalId && String(payload.h) !== String(expectedHospitalId)) {
    return { valid: false, reason: 'Hospital mismatch' }
  }
  if (expectedRecipient.patientId && String(payload.p) !== String(expectedRecipient.patientId)) {
    return { valid: false, reason: 'Recipient mismatch' }
  }
  if (expectedRecipient.staffUserId && String(payload.s) !== String(expectedRecipient.staffUserId)) {
    return { valid: false, reason: 'Recipient mismatch' }
  }
  return { valid: true, payload }
}

function buildSecureDocumentPortalUrl(hospital, token) {
  const base = String(process.env.PUBLIC_PORTAL_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '')
  const slug = hospital?.publicSlug || ''
  const query = `tab=my-care&docToken=${encodeURIComponent(token)}`
  if (base && base.startsWith('https://')) {
    return slug ? `${base}/portal/${slug}?${query}` : `${base}/portal?${query}`
  }
  return slug ? `/portal/${slug}?${query}` : `/?${query}`
}

function validateFileAttachment({ fileBuffer, mimeType, filename }) {
  if (!fileBuffer) return { ok: true, hasFile: false }
  if (!Buffer.isBuffer(fileBuffer) || !fileBuffer.length) {
    return { ok: false, reason: 'Uploaded document content is empty' }
  }
  if (fileBuffer.length > 10 * 1024 * 1024) {
    return { ok: false, reason: 'Document exceeds 10 MB WhatsApp limit' }
  }
  const normalizedMime = String(mimeType || '').toLowerCase().trim()
  if (!ALLOWED_ATTACHMENT_MIMES.has(normalizedMime)) {
    return { ok: false, reason: 'Unsupported file type for WhatsApp attachment' }
  }
  const safeName = String(filename || 'document.pdf').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
  return { ok: true, hasFile: true, mimeType: normalizedMime, filename: safeName }
}

async function releaseDocumentForWhatsApp({
  hospitalId,
  patientId = null,
  staffUserId = null,
  documentType,
  documentId,
  documentVersion = 1,
  releaseStatus = 'released',
  uploaderId = null,
  uploaderRole = '',
  uploaderPermissions = [],
  title = '',
  targetPath = '',
  fileBuffer = null,
  mimeType = '',
  filename = '',
  variables = {},
  idempotencyKey = '',
  forceDirectAttachment = false,
}) {
  // 1. Identify & validate document type
  if (!ALLOWED_DOCUMENT_TYPES.has(documentType)) {
    return { delivered: false, status: 'skipped', reason: 'Unsupported document type' }
  }

  // 2. Verify uploader/releaser authorization when uploader context is supplied
  if (uploaderId && uploaderRole && uploaderRole !== 'super_admin' && uploaderRole !== 'hospital_admin') {
    const allowedClinicianOrStaffRoles = new Set([
      'doctor', 'lab_staff', 'pharmacist', 'ward_manager', 'nursing_staff', 'accountant', 'hr_manager', 'receptionist',
    ])
    if (!allowedClinicianOrStaffRoles.has(uploaderRole) && !uploaderPermissions.includes('*')) {
      return { delivered: false, status: 'rejected', reason: 'Uploader lacks document release permission' }
    }
  }

  // 3. Identify associated patient or employee
  if (!patientId && !staffUserId) {
    return { delivered: false, status: 'skipped', reason: 'Associated patient or employee is required' }
  }

  // 4. Validate hospital tenant ownership
  const hospital = await Hospital.findById(hospitalId)
    .select('name publicSlug isActive settings.notifications')
    .lean()
  if (!hospital || !hospital.isActive) {
    return { delivered: false, status: 'skipped', reason: 'Hospital not found or inactive' }
  }

  const settings = hospital.settings?.notifications || {}
  if (!settings.enabled || !settings.whatsappEnabled) {
    return { delivered: false, status: 'not_configured', reason: 'WhatsApp notifications are disabled for this hospital' }
  }

  // 5. Validate file type and contents if attachment provided
  const fileCheck = validateFileAttachment({ fileBuffer, mimeType, filename })
  if (!fileCheck.ok) {
    return { delivered: false, status: 'rejected', reason: fileCheck.reason }
  }

  // 6. Check document approval and release status (NEVER send drafts, unverified reports, or unpublished records)
  const normalizedStatus = String(releaseStatus || '').toLowerCase().trim()
  if (BLOCKED_RELEASE_STATUSES.has(normalizedStatus) || !RELEASED_STATUSES.has(normalizedStatus)) {
    return { delivered: false, status: 'blocked_unreleased', reason: 'Document is not finalized or approved for external release' }
  }

  // 7 & 8. Resolve verified recipient, consent, and opt-out status
  const [patient, staffUser, prefs] = await Promise.all([
    patientId
      ? Patient.findOne({ _id: patientId, hospital: hospitalId, isActive: true })
          .select('fullName patientId mobile whatsappNumber whatsappCountryCode whatsappVerified whatsappOptOut preferredLanguage')
          .lean()
      : null,
    staffUserId
      ? User.findOne({ _id: staffUserId, hospital: hospitalId, isActive: true })
          .select('name employeeId mobile whatsappNumber whatsappCountryCode whatsappVerified whatsappOptOut preferredLanguage')
          .lean()
      : null,
    NotificationPreference.findOne({
      hospital: hospitalId,
      ...(patientId ? { patient: patientId } : { staffUser: staffUserId }),
    }).lean(),
  ])

  if ((patientId && !patient) || (staffUserId && !staffUser)) {
    return { delivered: false, status: 'rejected', reason: 'Recipient does not belong to this hospital' }
  }

  const optedOut = Boolean(prefs?.whatsappOptOut || patient?.whatsappOptOut || staffUser?.whatsappOptOut)
  if (optedOut) {
    return { delivered: false, status: 'skipped', reason: 'Recipient opted out of WhatsApp communications' }
  }

  const hasConsent = staffUserId ? (prefs ? prefs.whatsapp !== false : true) : Boolean(prefs?.whatsapp)
  if (!hasConsent) {
    return { delivered: false, status: 'consent_required', reason: 'Recipient WhatsApp consent is required' }
  }

  // 9. Determine delivery mode (Mode A: Secure Document Link by default; Mode B: Direct Attachment only when explicitly approved)
  const wantsDirect = Boolean(
    fileCheck.hasFile &&
    (forceDirectAttachment || settings.whatsappMode === 'direct_attachment') &&
    settings.whatsappDirectAttachmentApproved === true,
  )
  const recipientVerified = Boolean(prefs?.whatsappVerified || patient?.whatsappVerified || staffUser?.whatsappVerified)
  let deliveryMode = 'secure_link'
  let mediaId = ''

  if (wantsDirect && recipientVerified) {
    deliveryMode = 'direct_attachment'
    const hospitalWithToken = await Hospital.findById(hospitalId)
      .select('+settings.notifications.whatsappBusiness.encryptedAccessToken')
      .lean()
    const hospitalWaCfg = resolveHospitalWhatsAppConfig(hospitalWithToken)
    if (isHospitalLiveWhatsAppEnabled(hospitalWithToken) && settings.whatsappProvider === 'meta' && hospitalWaCfg.configured) {
      try {
        const uploaded = await uploadMetaWhatsAppMedia({
          buffer: fileBuffer,
          mimeType: fileCheck.mimeType,
          filename: fileCheck.filename,
          whatsappConfig: hospitalWaCfg,
        })
        mediaId = uploaded.mediaId
      } catch {
        // Fall back safely to Mode A secure portal link if media upload fails
        deliveryMode = 'secure_link'
      }
    }
  }

  // Create expiring signed link for Mode A (never exposes PHI in URL)
  const token = createSignedDocumentAccessToken({
    hospitalId,
    patientId,
    staffUserId,
    documentType,
    documentId: String(documentId || ''),
    documentVersion,
    expiresInHours: settings.whatsappLinkExpiryHours || 72,
  })
  const secureUrl = buildSecureDocumentPortalUrl(hospital, token)
  const eventType = DOCUMENT_EVENT_MAP[documentType] || 'document_available'
  const effectiveKey = idempotencyKey || `doc:${documentType}:${documentId}:v${documentVersion}:${patientId || staffUserId}`

  // 10. Queue notification via centralized persistent outbox
  const rows = await enqueueNotification({
    hospitalId,
    patientId,
    staffUserId,
    eventType,
    referenceId: String(documentId || ''),
    idempotencyKey: effectiveKey,
    targetUrl: targetPath || secureUrl,
    deliveryMode,
    documentType,
    documentId: String(documentId || ''),
    documentVersion: Number(documentVersion || 1),
    mediaId,
    attachmentFilename: deliveryMode === 'direct_attachment' ? fileCheck.filename : '',
    attachmentMimeType: deliveryMode === 'direct_attachment' ? fileCheck.mimeType : '',
    variables: {
      serviceName: title || documentType.replace(/_/g, ' '),
      portalLink: secureUrl,
      ...variables,
    },
  })

  const whatsappRow = Array.isArray(rows) ? rows.find((r) => r.channel === 'whatsapp') : null
  if (!whatsappRow) {
    return { delivered: false, status: 'skipped', reason: 'WhatsApp channel skipped by hospital or recipient preference' }
  }

  if (uploaderId) {
    await AuditLog.create({
      actor: uploaderId,
      hospital: hospitalId,
      action: 'whatsapp.document.queued',
      resource: 'Notification',
      resourceId: String(whatsappRow._id),
      metadata: {
        documentType,
        documentId: String(documentId || ''),
        documentVersion: Number(documentVersion || 1),
        deliveryMode,
        maskedPhone: maskPhone(whatsappRow.recipientPhone || ''),
      },
    }).catch(() => {})
  }

  return {
    delivered: true,
    status: whatsappRow.status,
    deliveryMode,
    notificationId: String(whatsappRow._id),
  }
}

async function getDocumentDeliveryStatus({ hospitalId, referenceId = '', documentId = '', documentType = '' }) {
  const filter = { hospital: hospitalId, channel: 'whatsapp' }
  if (documentId) filter.documentId = String(documentId)
  if (documentType) filter.documentType = String(documentType)
  if (referenceId && !documentId) filter.referenceId = String(referenceId)

  const latest = await Notification.findOne(filter)
    .select('status provider deliveryMode documentType documentId referenceId attemptCount maxAttempts failureReason skippedReason sentAt deliveredAt readAt createdAt statusUpdatedAt')
    .sort({ createdAt: -1 })
    .lean()
  if (!latest) return null
  const labelMap = {
    queued: 'Queued',
    processing: 'Sending',
    sent: 'Accepted by provider',
    delivered: 'Delivered',
    read: 'Read',
    failed: 'Failed',
    skipped: 'Skipped',
    cancelled: 'Cancelled',
  }
  return {
    ...latest,
    displayStatus: labelMap[latest.status] || latest.status,
  }
}

async function resendDocumentNotification({ hospitalId, notificationId, actorId }) {
  const existing = await Notification.findOne({ _id: notificationId, hospital: hospitalId, channel: 'whatsapp' })
    .select('+recipientPhone +recipientEmail +renderedText +templateParameters')
    .lean()
  if (!existing) return null
  const clone = await Notification.create({
    hospital: existing.hospital,
    patient: existing.patient,
    staffUser: existing.staffUser,
    recipientPhone: existing.recipientPhone,
    recipientEmail: existing.recipientEmail,
    channel: 'whatsapp',
    eventType: existing.eventType,
    category: existing.category,
    referenceId: existing.referenceId,
    targetUrl: existing.targetUrl,
    essential: existing.essential,
    template: existing.template,
    templateVersion: existing.templateVersion,
    language: existing.language,
    templateParameters: existing.templateParameters,
    renderedText: existing.renderedText,
    deliveryMode: existing.deliveryMode || 'template_text',
    documentType: existing.documentType || '',
    documentId: existing.documentId || '',
    documentVersion: existing.documentVersion || 1,
    mediaId: existing.mediaId || '',
    attachmentFilename: existing.attachmentFilename || '',
    attachmentMimeType: existing.attachmentMimeType || '',
    consentCheckedAt: new Date(),
    idempotencyKey: `resend:${existing._id}:${crypto.randomUUID()}`,
    status: 'queued',
    provider: existing.provider,
    maxAttempts: existing.maxAttempts || 3,
    isTest: existing.isTest,
  })
  if (actorId) {
    await AuditLog.create({
      actor: actorId,
      hospital: hospitalId,
      action: 'whatsapp.notification.resend',
      resource: 'Notification',
      resourceId: String(clone._id),
      metadata: { originalId: String(existing._id) },
    }).catch(() => {})
  }
  return clone
}

module.exports = {
  DOCUMENT_EVENT_MAP,
  ALLOWED_DOCUMENT_TYPES,
  BLOCKED_RELEASE_STATUSES,
  RELEASED_STATUSES,
  createSignedDocumentAccessToken,
  verifySignedDocumentAccessToken,
  buildSecureDocumentPortalUrl,
  releaseDocumentForWhatsApp,
  getDocumentDeliveryStatus,
  resendDocumentNotification,
}

