const crypto = require('node:crypto')
const Hospital = require('../models/Hospital')
const Patient = require('../models/Patient')
const Notification = require('../models/Notification')
const NotificationTemplate = require('../models/NotificationTemplate')
const NotificationPreference = require('../models/NotificationPreference')
const Appointment = require('../models/Appointment')
const TestBooking = require('../models/TestBooking')
const {
  normalizePhone,
  normalizeEmail,
  safeFailure,
  sendMsg91Flow,
  sendMetaWhatsAppTemplate,
  resolveHospitalWhatsAppConfig,
  isHospitalLiveWhatsAppEnabled,
  sendTransactionalEmail,
  resolveEmailProvider,
  isLiveEmailNotificationEnabled,
  isLiveWhatsAppEnabled,
  mockSendResult,
} = require('./notificationProviders')
const PushSubscription = require('../models/PushSubscription')
const User = require('../models/User')
const { sendWebPushNotification } = require('./webPush')
const { getDefaultEmailTemplate } = require('./defaultEmailTemplates')
const { getDefaultWhatsAppTemplate } = require('./defaultWhatsAppTemplates')

const allowedVariables = new Set([
  'patientName', 'patientId', 'hospitalName', 'doctorName', 'appointmentDate',
  'appointmentTime', 'tokenNumber', 'invoiceNumber', 'amount', 'portalLink',
  'serviceName', 'status', 'date', 'time', 'staffName', 'employeeId',
  'payerName', 'billNumber', 'paymentReference', 'paymentMode', 'outstandingBalance',
  'subscriptionValidity', 'nextRenewalDate', 'refundAmount',
])

const eventCategory = {
  patient_registered: 'appointments',
  patient_login: 'appointments',
  appointment_booked: 'appointments',
  appointment_confirmed: 'appointments',
  appointment_rescheduled: 'appointments',
  appointment_cancelled: 'appointments',
  appointment_reminder: 'appointments',
  appointment_completed: 'appointments',
  patient_checkin: 'appointments',
  doctor_ready_consultation: 'appointments',
  test_booking_confirmation: 'tests',
  test_reminder: 'tests',
  test_status_update: 'tests',
  test_results_available: 'tests',
  prescription_available: 'tests',
  admission_requested: 'admission',
  admission_confirmation: 'admission',
  bed_allocation: 'admission',
  admission_status_update: 'admission',
  discharge_status_update: 'discharge',
  discharge_completed: 'discharge',
  discharge_documents_available: 'discharge',
  payment_success: 'payments',
  partial_payment_received: 'payments',
  subscription_renewal_success: 'payments',
  license_purchase_success: 'payments',
  payment_failed: 'payments',
  refund_initiated: 'payments',
  refund_completed: 'payments',
  invoice_available: 'payments',
  revisit_eligibility: 'revisits',
  revisit_confirmation: 'revisits',
  prescription_fulfilled: 'tests',
  document_available: 'tests',
  payment_reminder: 'payments',
  duty_assigned: 'staff',
  duty_updated: 'staff',
  leave_status: 'staff',
  task_assigned: 'staff',
  employee_announcement: 'staff',
  staff_activation: 'staff',
  staff_appointment: 'staff',
  staff_revisit: 'staff',
  staff_test_booking: 'staff',
  staff_admission: 'staff',
  staff_discharge: 'staff',
  staff_payment: 'staff',
  staff_pharmacy: 'staff',
  staff_nursing: 'staff',
  staff_hr: 'staff',
  staff_inventory: 'staff',
  staff_admin_alert: 'staff',
}

function buildPrivacySafePushCopy(eventType, language = 'en', isStaff = false) {
  const hi = language === 'hi'
  if (isStaff) {
    const staffMap = {
      staff_appointment: hi ? 'एक नए अपॉइंटमेंट पर आपका ध्यान आवश्यक है।' : 'A new appointment requires your attention.',
      staff_revisit: hi ? 'एक नए रीविज़िट अनुरोध पर आपका ध्यान आवश्यक है।' : 'A revisit update requires your attention.',
      staff_test_booking: hi ? 'एक लैब परीक्षण कार्य पर आपका ध्यान आवश्यक है।' : 'A laboratory task requires your attention.',
      staff_admission: hi ? 'एक भर्ती/बेड आवंटन कार्य पर आपका ध्यान आवश्यक है।' : 'An admission or bed update requires your attention.',
      staff_discharge: hi ? 'एक डिस्चार्ज कार्य पर आपका ध्यान आवश्यक है।' : 'A discharge workflow requires your attention.',
      staff_payment: hi ? 'एक वित्तीय/भुगतान अपडेट पर आपका ध्यान आवश्यक है।' : 'A payment or accounts update requires your attention.',
      staff_pharmacy: hi ? 'एक फार्मेसी/स्टॉक कार्य पर आपका ध्यान आवश्यक है।' : 'A pharmacy or stock update requires your attention.',
      staff_nursing: hi ? 'एक नर्सिंग देखभाल कार्य पर आपका ध्यान आवश्यक है।' : 'A nursing care task requires your attention.',
      staff_hr: hi ? 'एक HR/रोस्टर या अवकाश अपडेट उपलब्ध है।' : 'An HR, roster, or leave update is available.',
      staff_inventory: hi ? 'एक इन्वेंटरी या स्टॉक अनुरोध पर ध्यान आवश्यक है।' : 'An inventory or stock request requires your attention.',
      staff_admin_alert: hi ? 'अस्पताल संचालन चेतावनी उपलब्ध है।' : 'A hospital operational alert requires your attention.',
    }
    return staffMap[eventType] || (hi ? 'नया कार्य अपडेट। विवरण देखने के लिए Careflow खोलें।' : 'New work update. Open Careflow to view details.')
  }
  const patientMap = {
    appointment_booked: hi ? 'आपका अपॉइंटमेंट बुक हो गया है। विवरण देखने के लिए Careflow खोलें।' : 'Appointment booked. Open Careflow to view details.',
    appointment_confirmed: hi ? 'अपॉइंटमेंट की पुष्टि हो गई है। विवरण देखने के लिए Careflow खोलें।' : 'Appointment confirmed. Open Careflow to view details.',
    appointment_rescheduled: hi ? 'आपका अपॉइंटमेंट पुनर्निर्धारित किया गया है। Careflow में देखें।' : 'Your appointment was rescheduled. Open Careflow to view details.',
    appointment_cancelled: hi ? 'आपका अपॉइंटमेंट रद्द कर दिया गया है। Careflow में विवरण देखें।' : 'Your appointment was cancelled. Open Careflow to view details.',
    appointment_reminder: hi ? 'आगामी अपॉइंटमेंट अनुस्मारक। Careflow में विवरण देखें।' : 'Upcoming appointment reminder. Open Careflow to view details.',
    patient_checkin: hi ? 'चेक-इन और टोकन अपडेट। Careflow में स्थिति देखें।' : 'Check-in and token updated. Open Careflow to view status.',
    doctor_ready_consultation: hi ? 'डॉक्टर परामर्श के लिए तैयार हैं। कृपया Careflow देखें।' : 'Doctor is ready for your consultation. Open Careflow for details.',
    test_booking_confirmation: hi ? 'लैब जांच बुकिंग की पुष्टि हो गई है। Careflow में देखें।' : 'Medical test booking confirmed. Open Careflow to view details.',
    test_reminder: hi ? 'आगामी लैब जांच अनुस्मारक। Careflow में देखें।' : 'Upcoming medical test reminder. Open Careflow to view details.',
    test_results_available: hi ? 'आपकी सत्यापित मेडिकल रिपोर्ट My Care में उपलब्ध है।' : 'Your verified medical report is available in My Care.',
    prescription_available: hi ? 'आपका नया प्रिस्क्रिप्शन My Care में उपलब्ध है।' : 'Your finalized prescription is available in My Care.',
    prescription_fulfilled: hi ? 'आपकी दवा वितरण स्थिति My Care में अपडेट हुई है।' : 'Your pharmacy dispensing update is available in My Care.',
    admission_requested: hi ? 'भर्ती अनुरोध प्राप्त हुआ। Careflow में स्थिति देखें।' : 'Admission request received. Open Careflow to view status.',
    admission_confirmation: hi ? 'भर्ती स्वीकृत हो गई है। Careflow में विवरण देखें।' : 'Admission approved. Open Careflow to view details.',
    bed_allocation: hi ? 'कमरा और बेड आवंटन अपडेट। Careflow में देखें।' : 'Room and bed allocation updated. Open Careflow to view details.',
    payment_success: hi ? 'भुगतान सफल रहा। रसीद के लिए Careflow खोलें।' : 'Payment successful. Open Careflow to view your receipt.',
    refund_completed: hi ? 'रिफंड प्रोसेस हो गया है। Careflow में विवरण देखें।' : 'Refund processed. Open Careflow to view details.',
    revisit_eligibility: hi ? 'रीविज़िट पात्रता अपडेट। Careflow में विवरण देखें।' : 'Revisit update available. Open Careflow to view details.',
    revisit_confirmation: hi ? 'रीविज़िट बुकिंग की पुष्टि हो गई है। Careflow में देखें।' : 'Revisit booking confirmed. Open Careflow to view details.',
    discharge_completed: hi ? 'डिस्चार्ज प्रक्रिया पूर्ण हुई। Careflow में विवरण देखें।' : 'Discharge completed. Open Careflow to view details.',
    discharge_documents_available: hi ? 'डिस्चार्ज दस्तावेज़ My Care में उपलब्ध हैं।' : 'Discharge documents are available in My Care.',
  }
  return patientMap[eventType] || (hi ? 'Careflow में नया अपडेट उपलब्ध है।' : 'You have a new update in Careflow.')
}

function buildSafeTargetUrl({ hospital, staffUserId, eventType, referenceId, targetUrl = '' }) {
  if (typeof targetUrl === 'string' && targetUrl.startsWith('/') && !targetUrl.startsWith('//')) {
    return targetUrl.slice(0, 240)
  }
  if (staffUserId) {
    const ref = encodeURIComponent(String(referenceId || ''))
    const navMap = {
      staff_appointment: 'Appointments',
      staff_revisit: 'Appointments',
      staff_test_booking: 'Laboratory',
      staff_admission: 'Admission & Discharge',
      staff_discharge: 'Admission & Discharge',
      staff_nursing: 'Nursing & Inpatient Care',
      staff_pharmacy: 'Pharmacy & Inventory',
      staff_inventory: 'Pharmacy & Inventory',
      staff_payment: 'Accounts',
      staff_hr: 'HR & Duty Roster',
    }
    const nav = encodeURIComponent(navMap[eventType] || 'Dashboard')
    return `/?nav=${nav}${ref ? `&ref=${ref}` : ''}`
  }
  const slug = hospital?.publicSlug ? encodeURIComponent(hospital.publicSlug) : ''
  return slug ? `/portal/${slug}?tab=my-care` : '/'
}

function resolveWhatsAppSubcategory(eventType) {
  if (['prescription_available', 'prescription_fulfilled'].includes(eventType)) return 'prescriptions'
  if (['test_booking_confirmation', 'test_reminder', 'test_status_update', 'test_results_available'].includes(eventType)) return 'labReports'
  if (['appointment_booked', 'appointment_confirmed', 'appointment_rescheduled', 'appointment_cancelled', 'appointment_reminder', 'appointment_completed', 'patient_checkin', 'doctor_ready_consultation', 'revisit_eligibility', 'revisit_confirmation'].includes(eventType)) return 'appointments'
  if (['payment_success', 'payment_failed', 'refund_initiated', 'refund_completed', 'invoice_available', 'payment_reminder'].includes(eventType)) return 'billing'
  if (['admission_requested', 'admission_confirmation', 'bed_allocation', 'admission_status_update', 'discharge_status_update', 'discharge_completed', 'discharge_documents_available'].includes(eventType)) return 'admissionDischarge'
  if (eventType === 'document_available') return 'documents'
  if (['duty_assigned', 'duty_updated'].includes(eventType)) return 'employeeDuty'
  if (eventType === 'employee_announcement') return 'announcements'
  if (['leave_status', 'task_assigned'].includes(eventType)) return 'leaveAndTasks'
  return null
}

function cleanValue(value) {
  const out = String(value ?? '').replace(/[<>\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (out.length > 512) throw new Error('Template value is too long')
  return out
}

function renderTemplate(body, declared, values) {
  const vars = [...String(body).matchAll(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g)].map((m) => m[1])
  if (/[<>]/.test(body)) throw new Error('Template cannot contain HTML')
  if (vars.some((v) => !allowedVariables.has(v) || !declared.includes(v))) {
    throw new Error('Template contains an undeclared variable')
  }
  for (const variable of declared) {
    if (!allowedVariables.has(variable)) throw new Error('Unsupported template variable')
  }
  const missing = [...new Set(vars)].filter((v) => values[v] === undefined || values[v] === null || values[v] === '')
  if (missing.length) throw new Error(`Missing template variables: ${missing.join(', ')}`)
  return body.replace(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g, (_match, key) => cleanValue(values[key]))
}

function formatDateInTimezone(dateObj, timeZone = 'Asia/Kolkata') {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(dateObj)
  } catch {
    return new Date(dateObj.getTime() + 330 * 60_000).toISOString().slice(0, 10)
  }
}

function portalUrlForHospital(hospital) {
  const base = String(process.env.PUBLIC_PORTAL_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '')
  const slug = hospital?.publicSlug || ''
  return slug ? `${base}/portal/${slug}` : `${base}/portal`
}

async function enqueueNotification({
  hospitalId,
  patientId = null,
  staffUserId = null,
  eventType,
  variables = {},
  idempotencyKey,
  referenceId = '',
  isTest = false,
  recipientPhone = '',
  recipientEmail = '',
  preferredLanguageOverride = '',
  targetUrl = '',
  expiresAt = null,
  deliveryMode = 'template_text',
  documentType = '',
  documentId = '',
  documentVersion = 1,
  mediaId = '',
  attachmentFilename = '',
  attachmentMimeType = '',
  requireVerifiedWhatsApp = false,
  allowDefaultTemplate = false,
}) {
  const category = eventCategory[eventType]
  if (!category || !idempotencyKey) return null
  const hospital = await Hospital.findById(hospitalId).select('name publicSlug settings.notifications settings.timezone').lean()
  const settings = hospital?.settings?.notifications
  if (!settings?.enabled) return null
  if (category !== 'staff' && settings.categories?.[category] === false) return null

  const patient = patientId
    ? await Patient.findOne({ _id: patientId, hospital: hospitalId, isActive: true })
      .select('fullName patientId mobile whatsappNumber whatsappCountryCode whatsappVerified whatsappOptOut preferredLanguage email')
      .lean()
    : null
  if (patientId && !patient) return null

  const staffUser = staffUserId
    ? await User.findOne({ _id: staffUserId, hospital: hospitalId, isActive: true })
      .select('name employeeId mobile whatsappNumber whatsappCountryCode whatsappVerified whatsappOptOut preferredLanguage email')
      .lean()
    : null
  if (staffUserId && !staffUser) return null

  const prefs = patient
    ? await NotificationPreference.findOne({ hospital: hospitalId, patient: patientId }).lean()
    : staffUserId
      ? await NotificationPreference.findOne({ hospital: hospitalId, staffUser: staffUserId }).lean()
      : null
  const countryCode = prefs?.whatsappCountryCode || patient?.whatsappCountryCode || staffUser?.whatsappCountryCode || '+91'
  const rawPhone = recipientPhone || prefs?.whatsappNumber || patient?.whatsappNumber || patient?.mobile || staffUser?.whatsappNumber || staffUser?.mobile || ''
  const rawEmail = recipientEmail || patient?.email || staffUser?.email || ''
  let phone = ''
  if (rawPhone) {
    try {
      phone = normalizePhone(rawPhone, countryCode)
    } catch {
      phone = ''
    }
  }
  const email = rawEmail ? normalizeEmail(rawEmail) : ''
  const safeTargetUrl = buildSafeTargetUrl({ hospital, staffUserId, eventType, referenceId, targetUrl })

  const channels = []
  for (const channel of ['whatsapp', 'email', 'sms', 'push']) {
    if (channel === 'push') {
      if (settings.pushEnabled === false) continue
      if (!patient && !staffUserId) continue
      const pushConsented = staffUserId ? (prefs ? prefs.push !== false : true) : Boolean(prefs?.push)
      if (!pushConsented) continue
      if (!staffUserId && prefs?.categories?.[category] === false) continue
      if (staffUserId && prefs?.categories?.staff === false) continue
      const hasSub = await PushSubscription.exists({
        hospital: hospitalId,
        subjectType: staffUserId ? 'staff' : 'patient',
        ...(staffUserId ? { staffUser: staffUserId } : { patient: patient._id }),
        isActive: true,
      })
      if (!hasSub) continue

      const pushLang = preferredLanguageOverride || prefs?.language || settings.defaultLanguage || 'en'
      channels.push({
        hospital: hospitalId,
        patient: patient?._id || null,
        staffUser: staffUserId || null,
        channel: 'push',
        eventType,
        category,
        referenceId: String(referenceId || ''),
        targetUrl: safeTargetUrl,
        expiresAt: expiresAt || null,
        essential: false,
        language: ['en', 'hi'].includes(pushLang) ? pushLang : 'en',
        renderedText: buildPrivacySafePushCopy(eventType, pushLang, Boolean(staffUserId)),
        idempotencyKey: `${idempotencyKey}:push`,
        status: 'queued',
        provider: 'webpush',
        maxAttempts: settings.retryLimit || 3,
        isTest,
      })
      continue
    }

    const enabled = channel === 'whatsapp' ? settings.whatsappEnabled : channel === 'email' ? settings.emailEnabled : settings.smsEnabled
    const whatsappSub = channel === 'whatsapp' ? resolveWhatsAppSubcategory(eventType) : null
    if (channel === 'whatsapp' && whatsappSub && settings.whatsappCategories?.[whatsappSub] === false) continue

    const isOptedOut = channel === 'whatsapp' && Boolean(prefs?.whatsappOptOut || patient?.whatsappOptOut || staffUser?.whatsappOptOut)
    if (isOptedOut) continue

    if (channel === 'whatsapp' && requireVerifiedWhatsApp) {
      const isVerified = Boolean(prefs?.whatsappVerified || patient?.whatsappVerified || staffUser?.whatsappVerified)
      if (!isVerified) continue
    }

    const consented = staffUserId
      ? (channel === 'whatsapp' ? (prefs ? prefs.whatsapp !== false : true) : true)
      : (channel === 'whatsapp' ? prefs?.whatsapp : channel === 'email' ? prefs?.email : prefs?.sms)
    if (!enabled || !consented) continue
    if (channel === 'email' && !email) continue
    if ((channel === 'whatsapp' || channel === 'sms') && !phone) continue

    const preferredLanguage = preferredLanguageOverride || prefs?.language || patient?.preferredLanguage || staffUser?.preferredLanguage || settings.defaultLanguage || 'en'
    const languages = [preferredLanguage, ...['en', 'hi'].filter((l) => l !== preferredLanguage)]
    let template = null
    for (const language of languages) {
      template = await NotificationTemplate.findOne({
        hospital: hospitalId,
        eventType,
        channel,
        language,
        active: true,
      }).lean()
      if (template) break
    }
    if (!template && channel === 'email' && (allowDefaultTemplate || (process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT))) {
      template = getDefaultEmailTemplate(eventType, preferredLanguage)
    }
    if (!template && channel === 'whatsapp') {
      template = getDefaultWhatsAppTemplate(eventType, preferredLanguage)
    }
    if (!template) continue
    if (!staffUserId && !template.essential && !prefs?.categories?.[category]) continue

    const context = {
      hospitalName: hospital.name,
      portalLink: targetUrl && targetUrl.startsWith('https://') ? targetUrl : portalUrlForHospital(hospital),
      ...(patient ? { patientName: patient.fullName, patientId: patient.patientId } : {}),
      ...(staffUser ? { staffName: staffUser.name, employeeId: staffUser.employeeId || '' } : {}),
      ...variables,
    }
    const renderedText = renderTemplate(template.body, template.variables, context)
    const provider = channel === 'email'
      ? (isLiveEmailNotificationEnabled()
        ? (resolveEmailProvider() === 'resend' || settings.emailProvider === 'resend'
          ? 'resend'
          : (settings.emailProvider && settings.emailProvider !== 'mock' ? settings.emailProvider : resolveEmailProvider()))
        : 'mock')
      : channel === 'whatsapp'
        ? (isHospitalLiveWhatsAppEnabled(hospital) && settings.whatsappProvider === 'meta' ? 'meta' : 'mock')
        : (process.env.NOTIFICATION_DELIVERY_MODE === 'live' && process.env.HMS_DEMO_MODE !== 'true' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT
          ? settings.smsProvider
          : 'mock')

    channels.push({
      hospital: hospitalId,
      patient: patient?._id || null,
      staffUser: staffUserId || null,
      recipientPhone: phone,
      recipientEmail: email,
      channel,
      eventType,
      category,
      referenceId: String(referenceId || ''),
      targetUrl: safeTargetUrl,
      expiresAt: expiresAt || null,
      essential: template.essential,
      template: template._id || null,
      templateVersion: template.version || 1,
      language: template.language,
      templateParameters: template.variables.map((name) => cleanValue(context[name])),
      renderedText,
      deliveryMode: channel === 'whatsapp' ? deliveryMode : 'template_text',
      documentType: channel === 'whatsapp' ? String(documentType || '') : '',
      documentId: channel === 'whatsapp' ? String(documentId || '') : '',
      documentVersion: channel === 'whatsapp' ? Number(documentVersion || 1) : 1,
      mediaId: channel === 'whatsapp' ? String(mediaId || '') : '',
      attachmentFilename: channel === 'whatsapp' ? String(attachmentFilename || '') : '',
      attachmentMimeType: channel === 'whatsapp' ? String(attachmentMimeType || '') : '',
      consentCheckedAt: new Date(),
      idempotencyKey: `${idempotencyKey}:${channel}`,
      status: 'queued',
      provider,
      maxAttempts: settings.retryLimit || 3,
      isTest,
    })
  }

  const rows = []
  for (const record of channels) {
    try {
      rows.push(await Notification.create(record))
    } catch (error) {
      if (error.code === 11000) rows.push(await Notification.findOne({ idempotencyKey: record.idempotencyKey }))
      else throw error
    }
  }
  return rows
}

async function enqueueTestNotification(hospitalId, channel, templateId) {
  const hospital = await Hospital.findById(hospitalId).select('name publicSlug settings.notifications').lean()
  const settings = hospital?.settings?.notifications
  if (!settings?.enabled || (channel === 'email' ? !settings.testEmail : !settings.testRecipient)) {
    throw new Error('Configure notifications and an explicit test recipient first')
  }
  const template = await NotificationTemplate.findOne({ _id: templateId, hospital: hospitalId, channel, active: true }).lean()
  if (!template) throw new Error('Select an active hospital template')
  const values = {
    patientName: 'Test recipient',
    patientId: 'TEST-RECIPIENT',
    hospitalName: hospital.name,
    doctorName: 'Test doctor',
    appointmentDate: '2026-01-01',
    appointmentTime: '10:00',
    tokenNumber: '1',
    invoiceNumber: 'TEST-INV',
    amount: 'INR 1.00',
    portalLink: portalUrlForHospital(hospital),
    serviceName: 'Synthetic test message',
    status: 'Test',
    date: '2026-01-01',
    time: '10:00',
    staffName: 'Test staff',
    employeeId: 'EMP-TEST',
  }
  const renderedText = renderTemplate(template.body, template.variables, values)
  return Notification.create({
    hospital: hospitalId,
    recipientPhone: channel === 'email' ? '' : normalizePhone(settings.testRecipient),
    recipientEmail: channel === 'email' ? normalizeEmail(settings.testEmail) : '',
    channel,
    eventType: 'test_notification',
    category: 'test',
    essential: true,
    template: template._id,
    templateVersion: template.version,
    language: template.language,
    templateParameters: template.variables.map((v) => values[v]),
    renderedText,
    idempotencyKey: `test:${crypto.randomUUID()}`,
    status: 'queued',
    provider: channel === 'email'
      ? (isLiveEmailNotificationEnabled() ? (settings.emailProvider || 'smtp') : 'mock')
      : (process.env.NOTIFICATION_DELIVERY_MODE === 'live' && process.env.HMS_DEMO_MODE !== 'true' && process.env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT
        ? (channel === 'whatsapp' ? settings.whatsappProvider : settings.smsProvider)
        : 'mock'),
    maxAttempts: 1,
    isTest: true,
  })
}

async function notifyEvent(input) {
  try {
    return await enqueueNotification(input)
  } catch {
    return null
  }
}

async function providerSend(notification) {
  if (notification.channel === 'push' || notification.provider === 'webpush') {
    const hosp = await Hospital.findById(notification.hospital).select('name').lean()
    return sendWebPushNotification({
      hospitalId: notification.hospital,
      subjectType: notification.staffUser ? 'staff' : 'patient',
      patientId: notification.patient,
      staffUserId: notification.staffUser,
      payload: {
        title: hosp?.name || 'Careflow HMS',
        body: notification.renderedText,
        tag: notification.eventType,
        url: notification.targetUrl || '/',
        notificationId: String(notification._id),
      },
    })
  }

  if (notification.provider === 'mock') return mockSendResult('mock')
  const hospital = await Hospital.findById(notification.hospital).select('settings.notifications').lean()
  const settings = hospital?.settings?.notifications || {}
  const template = await NotificationTemplate.findById(notification.template).lean()

  if (notification.provider === 'msg91') {
    const templateId = template?.msg91TemplateId || process.env.MSG91_TEMPLATE_ID
    const variables = {}
      ; (template?.variables || []).forEach((_name, index) => {
        variables[`VAR${index + 1}`] = notification.templateParameters[index]
      })
    return sendMsg91Flow({
      mobile: notification.recipientPhone,
      templateId,
      variables,
      senderId: settings.senderId || '',
      dltTeId: template?.dltTemplateId || '',
    })
  }

  if (notification.provider === 'meta') {
    const hospitalWithToken = await Hospital.findById(notification.hospital)
      .select('+settings.notifications.whatsappBusiness.encryptedAccessToken')
      .lean()
    const hospitalWaCfg = resolveHospitalWhatsAppConfig(hospitalWithToken)
    if (!hospitalWaCfg.configured || !isHospitalLiveWhatsAppEnabled(hospitalWithToken)) {
      throw Object.assign(new Error('Hospital WhatsApp live delivery is not verified and approved'), { permanent: true })
    }
    if (notification.patient) {
      const pref = await NotificationPreference.findOne({ hospital: notification.hospital, patient: notification.patient }).select('whatsapp').lean()
      if (!pref?.whatsapp) {
        throw Object.assign(new Error('Patient has opted out of WhatsApp notifications'), { permanent: true })
      }
    }
    const effectiveTemplate = template || getDefaultWhatsAppTemplate(notification.eventType, notification.language)
    return sendMetaWhatsAppTemplate({
      mobile: notification.recipientPhone,
      templateName: effectiveTemplate?.whatsappTemplateName,
      language: notification.language || 'en',
      parameters: notification.templateParameters || [],
      headerDocument: notification.deliveryMode === 'direct_attachment' && notification.mediaId
        ? { id: notification.mediaId, filename: notification.attachmentFilename || 'document.pdf' }
        : null,
      whatsappConfig: hospitalWaCfg,
    })
  }

  if (['smtp', 'resend', 'gmail_api'].includes(notification.provider)) {
    const hosp = await Hospital.findById(notification.hospital).select('name logoUrl publicSlug').lean()
    const effectiveTemplate = template || getDefaultEmailTemplate(notification.eventType, notification.language)
    let subject = `${hosp?.name || 'Careflow HMS'} — Notification`
    if (effectiveTemplate?.subject) {
      const paramValues = Object.fromEntries(
        (effectiveTemplate.variables || []).map((name, idx) => [name, notification.templateParameters?.[idx] ?? '']),
      )
      try {
        subject = renderTemplate(effectiveTemplate.subject, effectiveTemplate.variables || [], {
          hospitalName: hosp?.name || 'Careflow HMS',
          ...paramValues,
        })
      } catch {
        subject = effectiveTemplate.subject.replace(/\{\{[^}]+\}\}/g, '').replace(/\s+/g, ' ').trim() || subject
      }
    }
    const actionUrl = /^https:\/\/[^\s"'<>]+$/i.test(String(notification.targetUrl || ''))
      ? notification.targetUrl
      : (/^https:\/\/[^\s"'<>]+$/i.test(portalUrlForHospital(hosp)) ? portalUrlForHospital(hosp) : '')
    return sendTransactionalEmail({
      to: notification.recipientEmail,
      subject,
      text: notification.renderedText,
      hospitalName: hosp?.name || 'Careflow HMS',
      logoUrl: hosp?.logoUrl || '',
      language: notification.language || 'en',
      actionUrl,
      idempotencyKey: notification.idempotencyKey || String(notification._id),
      priority: notification.essential ? 'critical' : 'normal',
    })
  }

  throw Object.assign(new Error('Notification provider is unsupported'), { permanent: true })
}

async function processOne(options = {}) {
  const now = new Date()
  const eligible = {
    $or: [
      { status: 'queued', nextAttemptAt: { $lte: now } },
      { status: 'processing', lockedAt: { $lt: new Date(now.getTime() - 5 * 60_000) } },
    ],
  }
  const filter = options.hospitalId ? { $and: [eligible, { hospital: options.hospitalId }] } : eligible
  const notification = await Notification.findOneAndUpdate(
    filter,
    { $set: { status: 'processing', lockedAt: now, statusUpdatedAt: now }, $inc: { attemptCount: 1 } },
    { sort: { nextAttemptAt: 1, createdAt: 1 }, returnDocument: 'after' },
  ).select('+recipientPhone +recipientEmail +renderedText +templateParameters')
  if (!notification) return false

  if (notification.expiresAt && notification.expiresAt < now) {
    notification.status = 'cancelled'
    notification.failureReason = 'Notification expired before delivery'
    notification.lockedAt = null
    notification.statusUpdatedAt = now
    await notification.save()
    return true
  }

  // Revalidate recipient consent & opt-out immediately before sending WhatsApp
  if (notification.channel === 'whatsapp' && !notification.isTest && (notification.patient || notification.staffUser)) {
    const prefQuery = notification.patient
      ? { hospital: notification.hospital, patient: notification.patient }
      : { hospital: notification.hospital, staffUser: notification.staffUser }
    const [latestPref, latestPatient, latestStaff] = await Promise.all([
      NotificationPreference.findOne(prefQuery).lean(),
      notification.patient ? Patient.findOne({ _id: notification.patient, hospital: notification.hospital, isActive: true }).select('whatsappOptOut').lean() : null,
      notification.staffUser ? User.findOne({ _id: notification.staffUser, hospital: notification.hospital, isActive: true }).select('whatsappOptOut').lean() : null,
    ])
    const revoked = Boolean(
      latestPref?.whatsappOptOut ||
      latestPatient?.whatsappOptOut ||
      latestStaff?.whatsappOptOut ||
      (notification.patient && !latestPatient) ||
      (notification.staffUser && !latestStaff) ||
      (notification.patient && !latestPref?.whatsapp) ||
      (notification.staffUser && latestPref && latestPref.whatsapp === false),
    )
    if (revoked) {
      notification.status = 'skipped'
      notification.skippedReason = 'Recipient consent revoked or opted out'
      notification.failureReason = 'Consent required or recipient opted out'
      notification.lockedAt = null
      notification.statusUpdatedAt = now
      await notification.save()
      return true
    }
  }

  try {
    const result = await providerSend(notification)
    const sentAt = new Date()
    notification.status = 'sent'
    notification.providerReference = result.id || ''
    notification.failureReason = ''
    notification.sentAt = notification.sentAt || sentAt
    notification.attempts.push({ provider: notification.provider, status: 'sent', providerReference: notification.providerReference })
    notification.statusUpdatedAt = sentAt
    notification.lockedAt = null
    await notification.save()
  } catch (error) {
    const permanent = error.permanent === true
    const terminal = permanent || notification.attemptCount >= notification.maxAttempts
    notification.status = terminal ? 'failed' : 'queued'
    notification.failureReason = safeFailure(error.message)
    const backoffMs = error.rateLimited && error.retryAfterSec > 0
      ? Math.min(6 * 60 * 60_000, error.retryAfterSec * 1000)
      : Math.min(6 * 60 * 60_000, 60_000 * (2 ** Math.max(0, notification.attemptCount - 1)))
    notification.nextAttemptAt = new Date(Date.now() + backoffMs)
    notification.lockedAt = null
    notification.statusUpdatedAt = new Date()
    notification.attempts.push({ provider: notification.provider, status: 'failed', failureReason: notification.failureReason })
    await notification.save()
  }
  return true
}

async function cancelPendingReminders(referencePrefix) {
  if (!referencePrefix) return 0
  const safe = String(referencePrefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const res = await Notification.updateMany(
    { idempotencyKey: new RegExp(`^${safe}`), status: 'queued' },
    { $set: { status: 'cancelled', statusUpdatedAt: new Date(), failureReason: 'Cancelled due to booking update' } },
  )
  return res.modifiedCount || 0
}

async function queueDueReminders() {
  const hospitals = await Hospital.find({ 'settings.notifications.enabled': true })
    .select('_id publicSlug settings.notifications settings.timezone')
    .lean()
  const config = new Map(hospitals.map((h) => [String(h._id), h]))
  const now = Date.now()
  const from = new Date(now - 8 * 86400_000)
  const to = new Date(now + 8 * 86400_000)
  const hospitalIds = hospitals.map((h) => h._id)

  const [appointments, bookings] = await Promise.all([
    Appointment.find({
      hospital: { $in: hospitalIds },
      bookingStatus: { $in: ['pending', 'confirmed'] },
      appointmentDate: { $gte: from, $lte: to },
    })
      .select('_id appointmentId hospital patient appointmentDate slotStart doctor tokenNumber')
      .populate('doctor', 'fullName')
      .lean(),
    TestBooking.find({
      hospital: { $in: hospitalIds },
      bookingStatus: 'confirmed',
      preferredDate: { $gte: from, $lte: to },
    })
      .select('_id hospital patient bookingId preferredDate slotStart')
      .lean(),
  ])

  for (const row of appointments) {
    const hospital = config.get(String(row.hospital))
    const setting = hospital?.settings?.notifications
    const tz = hospital?.settings?.timezone || 'Asia/Kolkata'
    const date = formatDateInTimezone(row.appointmentDate, tz)
    const visitAt = new Date(`${date}T${row.slotStart}:00+05:30`).getTime()
    const reminderWindows = [
      { minutes: Number(setting?.appointmentReminderMinutes ?? 1440), keySuffix: '' },
      { minutes: Number(setting?.secondaryReminderMinutes ?? 60), keySuffix: ':60m' },
    ].filter((w, idx, arr) => w.minutes > 0 && arr.findIndex((x) => x.minutes === w.minutes) === idx)

    for (const win of reminderWindows) {
      const dueAt = visitAt - win.minutes * 60_000
      if (dueAt <= now && visitAt > now) {
        await notifyEvent({
          hospitalId: row.hospital,
          patientId: row.patient,
          eventType: 'appointment_reminder',
          referenceId: row.appointmentId || String(row._id),
          idempotencyKey: `appointment:${row._id}:reminder:${date}:${row.slotStart}${win.keySuffix}`,
          expiresAt: new Date(visitAt),
          variables: {
            doctorName: row.doctor?.fullName || 'Doctor',
            appointmentDate: date,
            appointmentTime: row.slotStart,
            tokenNumber: row.tokenNumber,
          },
        })
      }
    }
  }

  for (const row of bookings) {
    const hospital = config.get(String(row.hospital))
    const setting = hospital?.settings?.notifications
    const minutes = Number(setting?.testBookingReminderMinutes ?? 1440)
    if (minutes <= 0) continue
    const tz = hospital?.settings?.timezone || 'Asia/Kolkata'
    const date = formatDateInTimezone(row.preferredDate, tz)
    const visitAt = new Date(`${date}T${row.slotStart}:00+05:30`).getTime()
    const dueAt = visitAt - minutes * 60_000
    if (dueAt <= now && visitAt > now) {
      await notifyEvent({
        hospitalId: row.hospital,
        patientId: row.patient,
        eventType: 'test_reminder',
        referenceId: row.bookingId || String(row._id),
        idempotencyKey: `test-booking:${row._id}:reminder:${date}:${row.slotStart}`,
        variables: { serviceName: row.bookingId, date, time: row.slotStart },
      })
    }
  }
  return appointments.length + bookings.length
}

async function updateDelivery(providerReference, status, provider, failureReason = '', hospitalId = null) {
  if (!providerReference || !['sent', 'delivered', 'read', 'bounced', 'complained', 'failed'].includes(status)) return null
  const notification = await Notification.findOne({ providerReference, ...(provider ? { provider } : {}), ...(hospitalId ? { hospital: hospitalId } : {}) })
  if (!notification) return null
  const ranks = { queued: 0, processing: 0, sent: 1, failed: 1, delivered: 2, read: 3, bounced: 4, complained: 4, cancelled: 5 }
  if ((ranks[status] || 0) <= (ranks[notification.status] || 0)) return notification
  const now = new Date()
  notification.status = status
  notification.statusUpdatedAt = now
  if (status === 'sent' && !notification.sentAt) notification.sentAt = now
  if (status === 'delivered') {
    notification.deliveredAt = notification.deliveredAt || now
    notification.failureReason = ''
  }
  if (status === 'read') {
    notification.deliveredAt = notification.deliveredAt || now
    notification.readAt = notification.readAt || now
    notification.failureReason = ''
  }
  if (status === 'bounced') {
    notification.bouncedAt = notification.bouncedAt || now
    notification.failureReason = safeFailure(failureReason || 'Email bounced by recipient server')
  }
  if (status === 'complained') {
    notification.complainedAt = notification.complainedAt || now
    notification.failureReason = safeFailure(failureReason || 'Recipient marked email as spam')
  }
  if (status === 'failed') notification.failureReason = safeFailure(failureReason || 'Provider reported delivery failure')
  notification.attempts.push({ provider: notification.provider, status, providerReference, ...(notification.failureReason ? { failureReason: notification.failureReason } : {}) })
  await notification.save()
  return notification
}

module.exports = {
  allowedVariables,
  eventCategory,
  renderTemplate,
  normalizePhone,
  enqueueNotification,
  notifyEvent,
  enqueueTestNotification,
  providerSend,
  processOne,
  queueDueReminders,
  cancelPendingReminders,
  updateDelivery,
  safeFailure,
}
