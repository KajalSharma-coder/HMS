const WHATSAPP_TEMPLATE_CATALOG = {
  document_available: {
    metaName: 'careflow_document_available',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'serviceName', 'portalLink'],
    en: 'Hello {{patientName}}, your {{serviceName}} from {{hospitalName}} is now available. View securely in Careflow Portal: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} से आपका {{serviceName}} अब उपलब्ध है। सुरक्षित रूप से देखने के लिए पोर्टल खोलें: {{portalLink}}',
  },
  prescription_available: {
    metaName: 'careflow_prescription_available',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'doctorName', 'portalLink'],
    en: 'Hello {{patientName}}, your finalized prescription from {{doctorName}} at {{hospitalName}} is available. Access securely: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} द्वारा आपका प्रिस्क्रिप्शन उपलब्ध है। सुरक्षित रूप से देखें: {{portalLink}}',
  },
  prescription_fulfilled: {
    metaName: 'careflow_prescription_fulfilled',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'status', 'portalLink'],
    en: 'Hello {{patientName}}, pharmacy dispensing status at {{hospitalName}} is updated ({{status}}). View details: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी दवा वितरण स्थिति अपडेट हुई है ({{status}})। विवरण देखें: {{portalLink}}',
  },
  test_results_available: {
    metaName: 'careflow_laboratory_report_available',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'serviceName', 'portalLink'],
    en: 'Hello {{patientName}}, your verified laboratory report ({{serviceName}}) from {{hospitalName}} is ready. View securely: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} से आपकी सत्यापित लैब रिपोर्ट ({{serviceName}}) उपलब्ध है। सुरक्षित रूप से देखें: {{portalLink}}',
  },
  test_booking_confirmation: {
    metaName: 'careflow_test_booking_confirmed',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'serviceName', 'date', 'time'],
    en: 'Hello {{patientName}}, your laboratory booking ({{serviceName}}) at {{hospitalName}} is confirmed for {{date}} at {{time}}.',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी लैब जांच ({{serviceName}}) {{date}} को {{time}} बजे के लिए कन्फर्म हो गई है।',
  },
  test_status_update: {
    metaName: 'careflow_test_status_update',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'serviceName', 'status', 'portalLink'],
    en: 'Hello {{patientName}}, update for your test ({{serviceName}}) at {{hospitalName}}: {{status}}. View details: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी जांच ({{serviceName}}) की स्थिति अपडेट हुई है: {{status}}। देखें: {{portalLink}}',
  },
  appointment_booked: {
    metaName: 'careflow_appointment_confirmed',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'doctorName', 'appointmentDate', 'appointmentTime', 'tokenNumber'],
    en: 'Hello {{patientName}}, your appointment with {{doctorName}} at {{hospitalName}} is booked for {{appointmentDate}} at {{appointmentTime}} (Token {{tokenNumber}}).',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ आपका अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} बजे बुक हो गया है (टोकन {{tokenNumber}})।',
  },
  appointment_confirmed: {
    metaName: 'careflow_appointment_confirmed',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'doctorName', 'appointmentDate', 'appointmentTime', 'tokenNumber'],
    en: 'Hello {{patientName}}, your appointment with {{doctorName}} at {{hospitalName}} is confirmed for {{appointmentDate}} at {{appointmentTime}} (Token {{tokenNumber}}).',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ आपका अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} बजे कन्फर्म है (टोकन {{tokenNumber}})।',
  },
  appointment_reminder: {
    metaName: 'careflow_appointment_reminder',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'doctorName', 'appointmentDate', 'appointmentTime', 'tokenNumber'],
    en: 'Reminder: {{patientName}}, you have an appointment with {{doctorName}} at {{hospitalName}} on {{appointmentDate}} at {{appointmentTime}} (Token {{tokenNumber}}).',
    hi: 'अनुस्मारक: {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ आपका अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} बजे है (टोकन {{tokenNumber}})।',
  },
  appointment_rescheduled: {
    metaName: 'careflow_appointment_rescheduled',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'doctorName', 'appointmentDate', 'appointmentTime'],
    en: 'Hello {{patientName}}, your appointment with {{doctorName}} at {{hospitalName}} has been rescheduled to {{appointmentDate}} at {{appointmentTime}}.',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ आपका अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} बजे पुनर्निर्धारित किया गया है।',
  },
  appointment_cancelled: {
    metaName: 'careflow_appointment_cancelled',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'doctorName', 'appointmentDate'],
    en: 'Hello {{patientName}}, your appointment with {{doctorName}} at {{hospitalName}} on {{appointmentDate}} has been cancelled.',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ {{appointmentDate}} का आपका अपॉइंटमेंट रद्द कर दिया गया है।',
  },
  revisit_confirmation: {
    metaName: 'careflow_revisit_confirmed',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'doctorName', 'appointmentDate', 'appointmentTime'],
    en: 'Hello {{patientName}}, your follow-up revisit with {{doctorName}} at {{hospitalName}} is confirmed for {{appointmentDate}} at {{appointmentTime}}.',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ आपका फॉलो-अप रीविज़िट {{appointmentDate}} को {{appointmentTime}} बजे कन्फर्म हो गया है।',
  },
  admission_confirmation: {
    metaName: 'careflow_admission_confirmed',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'serviceName', 'portalLink'],
    en: 'Hello {{patientName}}, your admission at {{hospitalName}} ({{serviceName}}) is confirmed. View care details: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी भर्ती ({{serviceName}}) कन्फर्म हो गई है। विवरण देखें: {{portalLink}}',
  },
  bed_allocation: {
    metaName: 'careflow_bed_allocated',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'serviceName', 'portalLink'],
    en: 'Hello {{patientName}}, ward/bed assignment updated at {{hospitalName}}: {{serviceName}}. View in portal: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में आपका वार्ड/बेड आवंटन अपडेट हुआ है: {{serviceName}}। पोर्टल में देखें: {{portalLink}}',
  },
  discharge_status_update: {
    metaName: 'careflow_discharge_update',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'status', 'portalLink'],
    en: 'Hello {{patientName}}, your discharge workflow status at {{hospitalName}} is {{status}}. View details: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी डिस्चार्ज प्रक्रिया स्थिति {{status}} है। विवरण देखें: {{portalLink}}',
  },
  discharge_completed: {
    metaName: 'careflow_discharge_document_available',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'portalLink'],
    en: 'Hello {{patientName}}, your discharge at {{hospitalName}} is complete. Access your discharge summary and final bill securely: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी डिस्चार्ज प्रक्रिया पूर्ण हो गई है। डिस्चार्ज सारांश और अंतिम बिल सुरक्षित रूप से देखें: {{portalLink}}',
  },
  discharge_documents_available: {
    metaName: 'careflow_discharge_document_available',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'serviceName', 'portalLink'],
    en: 'Hello {{patientName}}, your {{serviceName}} from {{hospitalName}} is ready. View securely: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} से आपका {{serviceName}} उपलब्ध है। सुरक्षित रूप से देखें: {{portalLink}}',
  },
  payment_success: {
    metaName: 'careflow_payment_receipt',
    category: 'UTILITY',
    variables: ['payerName', 'hospitalName', 'invoiceNumber', 'amount', 'paymentMode', 'portalLink'],
    en: 'Hello {{payerName}}, payment of {{amount}} via {{paymentMode}} received at {{hospitalName}} (Ref: {{invoiceNumber}}). Receipt: {{portalLink}}',
    hi: 'नमस्ते {{payerName}}, {{hospitalName}} में {{paymentMode}} द्वारा {{amount}} का भुगतान प्राप्त हुआ (संदर्भ: {{invoiceNumber}})। रसीद: {{portalLink}}',
  },
  partial_payment_received: {
    metaName: 'careflow_partial_payment_receipt',
    category: 'UTILITY',
    variables: ['payerName', 'hospitalName', 'billNumber', 'amount', 'outstandingBalance', 'portalLink'],
    en: 'Hello {{payerName}}, partial payment of {{amount}} received for {{billNumber}} at {{hospitalName}}. Balance due: {{outstandingBalance}}. Receipt: {{portalLink}}',
    hi: 'नमस्ते {{payerName}}, {{hospitalName}} में {{billNumber}} के लिए {{amount}} का आंशिक भुगतान प्राप्त हुआ। शेष बकाया: {{outstandingBalance}}। रसीद: {{portalLink}}',
  },
  subscription_renewal_success: {
    metaName: 'careflow_saas_subscription_receipt',
    category: 'UTILITY',
    variables: ['payerName', 'hospitalName', 'invoiceNumber', 'amount', 'nextRenewalDate', 'portalLink'],
    en: 'Hello {{payerName}}, subscription payment of {{amount}} for {{hospitalName}} (Ref: {{invoiceNumber}}) succeeded. Next renewal: {{nextRenewalDate}}. Invoice: {{portalLink}}',
    hi: 'नमस्ते {{payerName}}, {{hospitalName}} के लिए {{amount}} का सदस्यता भुगतान सफल रहा (संदर्भ: {{invoiceNumber}})। अगला नवीनीकरण: {{nextRenewalDate}}। चालान: {{portalLink}}',
  },
  license_purchase_success: {
    metaName: 'careflow_saas_license_receipt',
    category: 'UTILITY',
    variables: ['payerName', 'hospitalName', 'invoiceNumber', 'amount', 'subscriptionValidity', 'portalLink'],
    en: 'Hello {{payerName}}, license payment of {{amount}} for {{hospitalName}} (Ref: {{invoiceNumber}}) confirmed. Validity: {{subscriptionValidity}}. Receipt: {{portalLink}}',
    hi: 'नमस्ते {{payerName}}, {{hospitalName}} के लिए {{amount}} का लाइसेंस भुगतान पुष्ट हुआ (संदर्भ: {{invoiceNumber}})। वैधता: {{subscriptionValidity}}। रसीद: {{portalLink}}',
  },
  invoice_available: {
    metaName: 'careflow_invoice_available',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'invoiceNumber', 'amount', 'portalLink'],
    en: 'Hello {{patientName}}, your invoice {{invoiceNumber}} for {{amount}} from {{hospitalName}} is available. View securely: {{portalLink}}',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} से आपका बिल {{invoiceNumber}} ({{amount}}) उपलब्ध है। सुरक्षित रूप से देखें: {{portalLink}}',
  },
  payment_reminder: {
    metaName: 'careflow_payment_reminder',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'invoiceNumber', 'amount', 'portalLink'],
    en: 'Reminder: {{patientName}}, an outstanding balance of {{amount}} (Ref: {{invoiceNumber}}) is due at {{hospitalName}}. Pay securely: {{portalLink}}',
    hi: 'अनुस्मारक: {{patientName}}, {{hospitalName}} में {{amount}} की बकाया राशि (संदर्भ: {{invoiceNumber}}) शेष है। सुरक्षित भुगतान करें: {{portalLink}}',
  },
  refund_initiated: {
    metaName: 'careflow_refund_status',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'invoiceNumber', 'amount', 'status'],
    en: 'Hello {{patientName}}, your refund request for {{amount}} (Ref: {{invoiceNumber}}) at {{hospitalName}} is {{status}}.',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{amount}} (संदर्भ: {{invoiceNumber}}) के लिए आपका रिफंड अनुरोध {{status}} है।',
  },
  refund_completed: {
    metaName: 'careflow_refund_status',
    category: 'UTILITY',
    variables: ['patientName', 'hospitalName', 'invoiceNumber', 'amount', 'status'],
    en: 'Hello {{patientName}}, your refund of {{amount}} (Ref: {{invoiceNumber}}) at {{hospitalName}} has been {{status}}.',
    hi: 'नमस्ते {{patientName}}, {{hospitalName}} में {{amount}} (संदर्भ: {{invoiceNumber}}) का आपका रिफंड {{status}} हो गया है।',
  },
  duty_assigned: {
    metaName: 'careflow_duty_assigned',
    category: 'UTILITY',
    variables: ['staffName', 'hospitalName', 'date', 'time', 'serviceName'],
    en: 'Hello {{staffName}}, a new duty shift at {{hospitalName}} has been assigned on {{date}} ({{time}}) — {{serviceName}}.',
    hi: 'नमस्ते {{staffName}}, {{hospitalName}} में {{date}} ({{time}}) के लिए आपकी नई ड्यूटी शिफ्ट ({{serviceName}}) असाइन की गई है।',
  },
  duty_updated: {
    metaName: 'careflow_duty_updated',
    category: 'UTILITY',
    variables: ['staffName', 'hospitalName', 'date', 'time', 'status'],
    en: 'Hello {{staffName}}, your duty roster at {{hospitalName}} for {{date}} ({{time}}) has been updated: {{status}}.',
    hi: 'नमस्ते {{staffName}}, {{hospitalName}} में {{date}} ({{time}}) के लिए आपका ड्यूटी रोस्टर अपडेट किया गया है: {{status}}।',
  },
  leave_status: {
    metaName: 'careflow_leave_status',
    category: 'UTILITY',
    variables: ['staffName', 'hospitalName', 'date', 'status'],
    en: 'Hello {{staffName}}, your leave request at {{hospitalName}} ({{date}}) has been {{status}}.',
    hi: 'नमस्ते {{staffName}}, {{hospitalName}} में आपका अवकाश अनुरोध ({{date}}) {{status}} कर दिया गया है।',
  },
  task_assigned: {
    metaName: 'careflow_task_assigned',
    category: 'UTILITY',
    variables: ['staffName', 'hospitalName', 'serviceName', 'date'],
    en: 'Hello {{staffName}}, a new task ({{serviceName}}) has been assigned to you at {{hospitalName}} (Due: {{date}}).',
    hi: 'नमस्ते {{staffName}}, {{hospitalName}} में आपको एक नया कार्य ({{serviceName}}) सौंपा गया है (तिथि: {{date}})।',
  },
  employee_announcement: {
    metaName: 'careflow_employee_announcement',
    category: 'UTILITY',
    variables: ['staffName', 'hospitalName', 'serviceName', 'portalLink'],
    en: 'Hello {{staffName}}, {{hospitalName}} announcement: {{serviceName}}. View in Careflow: {{portalLink}}',
    hi: 'नमस्ते {{staffName}}, {{hospitalName}} की सूचना: {{serviceName}}। Careflow में देखें: {{portalLink}}',
  },
}

function resolveEnvTemplateName(eventType, defaultName) {
  const key = `META_WHATSAPP_TEMPLATE_${String(eventType || '').toUpperCase()}`
  const override = String(process.env[key] || '').trim()
  if (override) return { metaName: override, configuredInEnv: true }
  if (eventType === 'employee_announcement' && process.env.META_WHATSAPP_ANNOUNCEMENT_TEMPLATE_NAME) {
    return { metaName: String(process.env.META_WHATSAPP_ANNOUNCEMENT_TEMPLATE_NAME).trim(), configuredInEnv: true }
  }
  return { metaName: defaultName, configuredInEnv: false }
}

function getDefaultWhatsAppTemplate(eventType, language = 'en') {
  const entry = WHATSAPP_TEMPLATE_CATALOG[eventType]
  if (!entry) return null
  const lang = language === 'hi' ? 'hi' : 'en'
  const { metaName, configuredInEnv } = resolveEnvTemplateName(eventType, entry.metaName)
  return {
    _id: null,
    eventType,
    channel: 'whatsapp',
    language: lang,
    category: entry.category,
    body: entry[lang] || entry.en,
    variables: entry.variables,
    whatsappTemplateName: metaName,
    essential: ['prescription_available', 'test_results_available', 'discharge_completed', 'discharge_documents_available', 'payment_success', 'partial_payment_received', 'subscription_renewal_success', 'license_purchase_success', 'refund_completed'].includes(eventType),
    version: 1,
    active: true,
    isDefaultFallback: true,
    metaApprovalStatus: configuredInEnv ? 'env_configured' : 'unverified_local_default',
  }
}

function listWhatsAppTemplateCatalog() {
  return Object.entries(WHATSAPP_TEMPLATE_CATALOG).map(([eventType, entry]) => {
    const { metaName, configuredInEnv } = resolveEnvTemplateName(eventType, entry.metaName)
    return {
      eventType,
      metaTemplateName: metaName,
      category: entry.category,
      languages: ['en', 'hi'],
      variables: entry.variables,
      metaApprovalStatus: configuredInEnv ? 'env_configured' : 'unverified_local_default',
    }
  })
}

module.exports = {
  WHATSAPP_TEMPLATE_CATALOG,
  getDefaultWhatsAppTemplate,
  listWhatsAppTemplateCatalog,
}

