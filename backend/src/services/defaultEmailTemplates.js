const DEFAULT_EMAIL_TEMPLATES = {
  patient_registered: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'patientId', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Welcome to Patient Portal ({{patientId}})',
      body: 'Hello {{patientName}}, welcome to {{hospitalName}}. Your registration is complete and your Patient ID is {{patientId}}. Keep this ID safe for appointments, reports, and portal sign-in: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — रोगी पोर्टल में स्वागत है ({{patientId}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपका स्वागत है। आपका पंजीकरण पूरा हो गया है और आपकी रोगी ID {{patientId}} है। अपॉइंटमेंट और रिपोर्ट देखने के लिए इसे सुरक्षित रखें: {{portalLink}}',
    },
  },
  patient_login: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'patientId', 'date', 'time', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Patient Portal Sign-In Confirmation',
      body: 'Hello {{patientName}} ({{patientId}}), you signed in to the {{hospitalName}} Patient Portal on {{date}} at {{time}}. If this was not you, please contact the hospital desk: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — रोगी पोर्टल लॉगिन पुष्टि',
      body: 'नमस्ते {{patientName}} ({{patientId}}), आपने {{hospitalName}} रोगी पोर्टल में {{date}} को {{time}} पर साइन इन किया है। यदि यह आप नहीं थे, तो कृपया अस्पताल सहायता डेस्क से संपर्क करें: {{portalLink}}',
    },
  },
  appointment_booked: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'doctorName', 'appointmentDate', 'appointmentTime', 'tokenNumber'],
    en: {
      subject: '{{hospitalName}} — Appointment Confirmed ({{appointmentDate}} {{appointmentTime}})',
      body: 'Hello {{patientName}}, your appointment at {{hospitalName}} with {{doctorName}} is confirmed for {{appointmentDate}} at {{appointmentTime}} (Token #{{tokenNumber}}).',
    },
    hi: {
      subject: '{{hospitalName}} — अपॉइंटमेंट की पुष्टि ({{appointmentDate}} {{appointmentTime}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ आपका अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} बजे (टोकन #{{tokenNumber}}) के लिए पक्का हो गया है।',
    },
  },
  appointment_confirmed: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'date', 'time'],
    en: {
      subject: '{{hospitalName}} — Appointment Confirmed ({{date}} {{time}})',
      body: 'Hello {{patientName}}, your appointment at {{hospitalName}} on {{date}} at {{time}} has been confirmed.',
    },
    hi: {
      subject: '{{hospitalName}} — अपॉइंटमेंट की पुष्टि',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{date}} को {{time}} बजे आपका अपॉइंटमेंट पक्का कर दिया गया है।',
    },
  },
  appointment_rescheduled: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'date', 'time'],
    en: {
      subject: '{{hospitalName}} — Appointment Rescheduled ({{date}} {{time}})',
      body: 'Hello {{patientName}}, your appointment at {{hospitalName}} has been rescheduled to {{date}} at {{time}}.',
    },
    hi: {
      subject: '{{hospitalName}} — अपॉइंटमेंट का समय बदला गया',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपका अपॉइंटमेंट अब {{date}} को {{time}} बजे के लिए पुनर्निर्धारित किया गया है।',
    },
  },
  appointment_cancelled: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'date', 'time'],
    en: {
      subject: '{{hospitalName}} — Appointment Cancelled ({{date}} {{time}})',
      body: 'Hello {{patientName}}, your appointment at {{hospitalName}} scheduled for {{date}} at {{time}} has been cancelled.',
    },
    hi: {
      subject: '{{hospitalName}} — अपॉइंटमेंट रद्द',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{date}} को {{time}} बजे का आपका अपॉइंटमेंट रद्द कर दिया गया है।',
    },
  },
  appointment_reminder: {
    essential: false,
    variables: ['hospitalName', 'patientName', 'doctorName', 'appointmentDate', 'appointmentTime', 'tokenNumber'],
    en: {
      subject: '{{hospitalName}} — Appointment Reminder ({{appointmentDate}} {{appointmentTime}})',
      body: 'Reminder: Hello {{patientName}}, you have an upcoming appointment at {{hospitalName}} with {{doctorName}} on {{appointmentDate}} at {{appointmentTime}} (Token #{{tokenNumber}}).',
    },
    hi: {
      subject: '{{hospitalName}} — अपॉइंटमेंट अनुस्मारक',
      body: 'अनुस्मारक: नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के साथ आपका अपॉइंटमेंट {{appointmentDate}} को {{appointmentTime}} बजे (टोकन #{{tokenNumber}}) है।',
    },
  },
  appointment_completed: {
    essential: false,
    variables: ['hospitalName', 'patientName', 'date', 'time'],
    en: {
      subject: '{{hospitalName}} — Consultation Completed',
      body: 'Hello {{patientName}}, thank you for visiting {{hospitalName}} on {{date}} at {{time}}. Your visit summary is available in your Patient Portal.',
    },
    hi: {
      subject: '{{hospitalName}} — परामर्श पूर्ण',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{date}} को {{time}} बजे आने के लिए धन्यवाद। आपका विज़िट सारांश रोगी पोर्टल में उपलब्ध है।',
    },
  },
  payment_success: {
    essential: true,
    variables: ['hospitalName', 'payerName', 'amount', 'serviceName', 'billNumber', 'paymentReference', 'paymentMode', 'outstandingBalance', 'date', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Payment Receipt {{billNumber}} ({{amount}})',
      body: 'Hello {{payerName}}, we received your payment of {{amount}} via {{paymentMode}} for {{serviceName}} ({{billNumber}}) on {{date}} (Ref: {{paymentReference}}). Outstanding balance: {{outstandingBalance}}. Download receipt: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — भुगतान रसीद {{billNumber}} ({{amount}})',
      body: 'नमस्ते {{payerName}}, {{hospitalName}} में {{serviceName}} ({{billNumber}}) के लिए {{date}} को {{paymentMode}} द्वारा {{amount}} का भुगतान प्राप्त हुआ (संदर्भ: {{paymentReference}})। शेष राशि: {{outstandingBalance}}। रसीद डाउनलोड करें: {{portalLink}}',
    },
  },
  partial_payment_received: {
    essential: true,
    variables: ['hospitalName', 'payerName', 'amount', 'serviceName', 'billNumber', 'paymentReference', 'paymentMode', 'outstandingBalance', 'date', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Partial Payment Received {{billNumber}} ({{amount}})',
      body: 'Hello {{payerName}}, a partial payment of {{amount}} via {{paymentMode}} was received for {{serviceName}} ({{billNumber}}) on {{date}} (Ref: {{paymentReference}}). Remaining balance due: {{outstandingBalance}}. View receipt & pay balance: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — आंशिक भुगतान प्राप्त {{billNumber}} ({{amount}})',
      body: 'नमस्ते {{payerName}}, {{hospitalName}} में {{serviceName}} ({{billNumber}}) के लिए {{date}} को {{paymentMode}} द्वारा {{amount}} का आंशिक भुगतान प्राप्त हुआ (संदर्भ: {{paymentReference}})। शेष बकाया राशि: {{outstandingBalance}}। रसीद देखें: {{portalLink}}',
    },
  },
  subscription_renewal_success: {
    essential: true,
    variables: ['hospitalName', 'payerName', 'amount', 'serviceName', 'invoiceNumber', 'paymentReference', 'paymentMode', 'subscriptionValidity', 'nextRenewalDate', 'portalLink'],
    en: {
      subject: 'Careflow HMS — Subscription Payment Confirmed ({{invoiceNumber}})',
      body: 'Hello {{payerName}}, payment of {{amount}} via {{paymentMode}} for {{hospitalName}} ({{serviceName}}, Invoice: {{invoiceNumber}}, Ref: {{paymentReference}}) is confirmed. Validity: {{subscriptionValidity}}. Next renewal: {{nextRenewalDate}}. Download invoice: {{portalLink}}',
    },
    hi: {
      subject: 'Careflow HMS — सदस्यता भुगतान की पुष्टि ({{invoiceNumber}})',
      body: 'नमस्ते {{payerName}}, {{hospitalName}} ({{serviceName}}, चालान: {{invoiceNumber}}, संदर्भ: {{paymentReference}}) के लिए {{paymentMode}} द्वारा {{amount}} का भुगतान सफल रहा। वैधता: {{subscriptionValidity}}। अगली नवीनीकरण तिथि: {{nextRenewalDate}}। चालान देखें: {{portalLink}}',
    },
  },
  license_purchase_success: {
    essential: true,
    variables: ['hospitalName', 'payerName', 'amount', 'serviceName', 'invoiceNumber', 'paymentReference', 'paymentMode', 'subscriptionValidity', 'portalLink'],
    en: {
      subject: 'Careflow HMS — License & Service Payment Confirmed ({{invoiceNumber}})',
      body: 'Hello {{payerName}}, your payment of {{amount}} via {{paymentMode}} for {{hospitalName}} ({{serviceName}}, Invoice: {{invoiceNumber}}, Ref: {{paymentReference}}) has been verified. Entitlement: {{subscriptionValidity}}. View receipt: {{portalLink}}',
    },
    hi: {
      subject: 'Careflow HMS — लाइसेंस व सेवा भुगतान की पुष्टि ({{invoiceNumber}})',
      body: 'नमस्ते {{payerName}}, {{hospitalName}} ({{serviceName}}, चालान: {{invoiceNumber}}, संदर्भ: {{paymentReference}}) के लिए {{paymentMode}} द्वारा {{amount}} का भुगतान सत्यापित हो गया है। वैधता: {{subscriptionValidity}}। रसीद देखें: {{portalLink}}',
    },
  },
  payment_failed: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'amount', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Payment Could Not Be Completed',
      body: 'Hello {{patientName}}, your payment attempt of {{amount}} at {{hospitalName}} could not be completed. You can retry safely in your Patient Portal: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — भुगतान पूरा नहीं हो सका',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{amount}} का आपका भुगतान पूरा नहीं हो सका। आप रोगी पोर्टल में पुनः प्रयास कर सकते हैं: {{portalLink}}',
    },
  },
  invoice_available: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'invoiceNumber', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Receipt Available ({{invoiceNumber}})',
      body: 'Hello {{patientName}}, your receipt {{invoiceNumber}} from {{hospitalName}} is ready. Sign in to your Patient Portal to download it securely: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — रसीद उपलब्ध ({{invoiceNumber}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} से आपकी रसीद {{invoiceNumber}} तैयार है। इसे सुरक्षित रूप से डाउनलोड करने के लिए रोगी पोर्टल में साइन इन करें: {{portalLink}}',
    },
  },
  refund_initiated: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'amount'],
    en: {
      subject: '{{hospitalName}} — Refund Initiated ({{amount}})',
      body: 'Hello {{patientName}}, a refund of {{amount}} has been initiated by {{hospitalName}} and will be credited to your original payment method.',
    },
    hi: {
      subject: '{{hospitalName}} — रिफंड शुरू किया गया ({{amount}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} द्वारा {{amount}} का रिफंड शुरू कर दिया गया है।',
    },
  },
  refund_completed: {
    essential: true,
    variables: ['hospitalName', 'payerName', 'amount', 'invoiceNumber', 'paymentReference', 'outstandingBalance', 'date'],
    en: {
      subject: '{{hospitalName}} — Refund Processed ({{amount}})',
      body: 'Hello {{payerName}}, your refund of {{amount}} (Receipt: {{invoiceNumber}}, Ref: {{paymentReference}}) from {{hospitalName}} was processed on {{date}}. Updated balance: {{outstandingBalance}}.',
    },
    hi: {
      subject: '{{hospitalName}} — रिफंड पूरा हुआ ({{amount}})',
      body: 'नमस्ते {{payerName}}, {{hospitalName}} से आपका {{amount}} का रिफंड (रसीद: {{invoiceNumber}}, संदर्भ: {{paymentReference}}) {{date}} को पूरा हो गया है। अद्यतन शेष राशि: {{outstandingBalance}}।',
    },
  },
  test_booking_confirmation: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'date', 'time'],
    en: {
      subject: '{{hospitalName}} — Medical Test Booking Confirmed ({{serviceName}})',
      body: 'Hello {{patientName}}, your medical test booking ({{serviceName}}) at {{hospitalName}} is confirmed for {{date}} at {{time}}.',
    },
    hi: {
      subject: '{{hospitalName}} — मेडिकल टेस्ट बुकिंग की पुष्टि ({{serviceName}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी मेडिकल टेस्ट बुकिंग ({{serviceName}}) {{date}} को {{time}} बजे के लिए पक्की हो गई है।',
    },
  },
  test_reminder: {
    essential: false,
    variables: ['hospitalName', 'patientName', 'serviceName', 'date', 'time'],
    en: {
      subject: '{{hospitalName}} — Medical Test Reminder ({{serviceName}})',
      body: 'Reminder: Hello {{patientName}}, your scheduled medical test ({{serviceName}}) at {{hospitalName}} is on {{date}} at {{time}}.',
    },
    hi: {
      subject: '{{hospitalName}} — मेडिकल टेस्ट अनुस्मारक',
      body: 'अनुस्मारक: नमस्ते {{patientName}}, {{hospitalName}} में आपका मेडिकल टेस्ट ({{serviceName}}) {{date}} को {{time}} बजे निर्धारित है।',
    },
  },
  test_status_update: {
    essential: false,
    variables: ['hospitalName', 'patientName', 'serviceName', 'status'],
    en: {
      subject: '{{hospitalName}} — Medical Test Status Update ({{serviceName}})',
      body: 'Hello {{patientName}}, the status of your medical test ({{serviceName}}) at {{hospitalName}} is now: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — मेडिकल टेस्ट स्थिति अपडेट',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपके मेडिकल टेस्ट ({{serviceName}}) की वर्तमान स्थिति है: {{status}}।',
    },
  },
  test_results_available: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Medical Test Report Available ({{serviceName}})',
      body: 'Hello {{patientName}}, your medical test report ({{serviceName}}) at {{hospitalName}} is ready. Sign in to your Patient Portal to view it securely: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — मेडिकल टेस्ट रिपोर्ट उपलब्ध',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी मेडिकल टेस्ट रिपोर्ट ({{serviceName}}) तैयार है। इसे सुरक्षित रूप से देखने के लिए रोगी पोर्टल में साइन इन करें: {{portalLink}}',
    },
  },
  admission_requested: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'status'],
    en: {
      subject: '{{hospitalName}} — Admission Request Received ({{serviceName}})',
      body: 'Hello {{patientName}}, your admission request ({{serviceName}}) at {{hospitalName}} has been received with status: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — भर्ती अनुरोध प्राप्त ({{serviceName}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपका भर्ती अनुरोध ({{serviceName}}) प्राप्त हो गया है। स्थिति: {{status}}।',
    },
  },
  admission_confirmation: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'doctorName'],
    en: {
      subject: '{{hospitalName}} — Admission Confirmed ({{serviceName}})',
      body: 'Hello {{patientName}}, your admission ({{serviceName}}) at {{hospitalName}} under {{doctorName}} is confirmed.',
    },
    hi: {
      subject: '{{hospitalName}} — भर्ती की पुष्टि ({{serviceName}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} के अधीन आपकी भर्ती ({{serviceName}}) पक्की हो गई है।',
    },
  },
  bed_allocation: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'status'],
    en: {
      subject: '{{hospitalName}} — Bed Allocation Update ({{serviceName}})',
      body: 'Hello {{patientName}}, bed allocation has been updated for admission {{serviceName}} at {{hospitalName}} ({{status}}).',
    },
    hi: {
      subject: '{{hospitalName}} — बेड आवंटन अपडेट',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में भर्ती {{serviceName}} के लिए बेड आवंटन अपडेट किया गया है ({{status}})।',
    },
  },
  admission_status_update: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'status'],
    en: {
      subject: '{{hospitalName}} — Admission Status Update ({{serviceName}})',
      body: 'Hello {{patientName}}, your admission ({{serviceName}}) status at {{hospitalName}} is now: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — भर्ती स्थिति अपडेट',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपकी भर्ती ({{serviceName}}) की स्थिति अब {{status}} है।',
    },
  },
  discharge_status_update: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'status'],
    en: {
      subject: '{{hospitalName}} — Discharge Status Update ({{serviceName}})',
      body: 'Hello {{patientName}}, your discharge request ({{serviceName}}) at {{hospitalName}} has been updated to: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — डिस्चार्ज स्थिति अपडेट',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपके डिस्चार्ज अनुरोध ({{serviceName}}) की स्थिति अब {{status}} है।',
    },
  },
  discharge_completed: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Discharge Completed ({{serviceName}})',
      body: 'Hello {{patientName}}, your discharge ({{serviceName}}) at {{hospitalName}} is complete. Sign in to your Patient Portal for your summary and billing details: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — डिस्चार्ज पूर्ण ({{serviceName}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपका डिस्चार्ज ({{serviceName}}) पूरा हो गया है। सारांश देखने के लिए रोगी पोर्टल में साइन इन करें: {{portalLink}}',
    },
  },
  discharge_documents_available: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Discharge Documents Available ({{serviceName}})',
      body: 'Hello {{patientName}}, your discharge documents for {{serviceName}} at {{hospitalName}} are available securely in your Patient Portal: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — डिस्चार्ज दस्तावेज़ उपलब्ध',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{serviceName}} के आपके डिस्चार्ज दस्तावेज़ रोगी पोर्टल में सुरक्षित रूप से उपलब्ध हैं: {{portalLink}}',
    },
  },
  revisit_eligibility: {
    essential: false,
    variables: ['hospitalName', 'patientName', 'serviceName', 'status'],
    en: {
      subject: '{{hospitalName}} — Revisit Eligibility ({{serviceName}})',
      body: 'Hello {{patientName}}, your revisit request ({{serviceName}}) at {{hospitalName}} has status: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — रीविज़िट पात्रता',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपके रीविज़िट अनुरोध ({{serviceName}}) की स्थिति है: {{status}}।',
    },
  },
  revisit_confirmation: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'date', 'time'],
    en: {
      subject: '{{hospitalName}} — Revisit Confirmed ({{date}} {{time}})',
      body: 'Hello {{patientName}}, your revisit ({{serviceName}}) at {{hospitalName}} is scheduled for {{date}} at {{time}}.',
    },
    hi: {
      subject: '{{hospitalName}} — रीविज़िट की पुष्टि',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपका रीविज़िट ({{serviceName}}) {{date}} को {{time}} बजे निर्धारित किया गया है।',
    },
  },
  prescription_fulfilled: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'status'],
    en: {
      subject: '{{hospitalName}} — Pharmacy Dispensing Update ({{serviceName}})',
      body: 'Hello {{patientName}}, your pharmacy order ({{serviceName}}) at {{hospitalName}} has status: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — फ़ार्मेसी अपडेट',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में आपका फ़ार्मेसी ऑर्डर ({{serviceName}}) अब {{status}} है।',
    },
  },
  staff_activation: {
    essential: true,
    variables: ['hospitalName', 'staffName', 'employeeId', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Staff Account Created ({{employeeId}})',
      body: 'Hello {{staffName}}, your Careflow HMS staff account at {{hospitalName}} (Employee ID: {{employeeId}}) has been created. Sign in with the temporary password provided by your administrator and update your password on first login: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — कर्मचारी खाता बनाया गया ({{employeeId}})',
      body: 'नमस्ते {{staffName}}, {{hospitalName}} में आपका Careflow HMS खाता (कर्मचारी ID: {{employeeId}}) बना दिया गया है। व्यवस्थापक द्वारा दिए गए अस्थायी पासवर्ड से साइन इन करें और पहली बार लॉगिन पर पासवर्ड बदलें: {{portalLink}}',
    },
  },
  staff_appointment: {
    essential: true,
    variables: ['hospitalName', 'staffName', 'serviceName', 'patientName', 'status'],
    en: {
      subject: '{{hospitalName}} — Appointment Notification ({{serviceName}})',
      body: 'Hello {{staffName}}, appointment {{serviceName}} for {{patientName}} at {{hospitalName}} has status: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — अपॉइंटमेंट सूचना ({{serviceName}})',
      body: 'नमस्ते {{staffName}}, {{hospitalName}} में {{patientName}} का अपॉइंटमेंट {{serviceName}} अब {{status}} स्थिति में है।',
    },
  },
  prescription_available: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'doctorName', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Finalized Prescription Available',
      body: 'Hello {{patientName}}, your finalized prescription from {{doctorName}} at {{hospitalName}} is available in your Patient Portal: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — प्रिस्क्रिप्शन उपलब्ध',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{doctorName}} द्वारा आपका प्रिस्क्रिप्शन रोगी पोर्टल पर उपलब्ध है: {{portalLink}}',
    },
  },
  document_available: {
    essential: true,
    variables: ['hospitalName', 'patientName', 'serviceName', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — New Document Available',
      body: 'Hello {{patientName}}, your {{serviceName}} from {{hospitalName}} is now available securely in your portal: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — नया दस्तावेज़ उपलब्ध',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} से आपका {{serviceName}} अब पोर्टल में सुरक्षित रूप से उपलब्ध है: {{portalLink}}',
    },
  },
  payment_reminder: {
    essential: false,
    variables: ['hospitalName', 'patientName', 'invoiceNumber', 'amount', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Payment Reminder ({{invoiceNumber}})',
      body: 'Hello {{patientName}}, an outstanding balance of {{amount}} (Ref: {{invoiceNumber}}) is due at {{hospitalName}}. Pay securely: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — भुगतान अनुस्मारक ({{invoiceNumber}})',
      body: 'नमस्ते {{patientName}}, {{hospitalName}} में {{amount}} की बकाया राशि (संदर्भ: {{invoiceNumber}}) शेष है। सुरक्षित भुगतान करें: {{portalLink}}',
    },
  },
  duty_assigned: {
    essential: false,
    variables: ['hospitalName', 'staffName', 'date', 'time', 'serviceName'],
    en: {
      subject: '{{hospitalName}} — Duty Shift Assigned ({{date}})',
      body: 'Hello {{staffName}}, a new duty shift at {{hospitalName}} has been assigned for {{date}} ({{time}}) — {{serviceName}}.',
    },
    hi: {
      subject: '{{hospitalName}} — ड्यूटी शिफ्ट असाइन की गई ({{date}})',
      body: 'नमस्ते {{staffName}}, {{hospitalName}} में {{date}} ({{time}}) के लिए आपकी नई ड्यूटी शिफ्ट ({{serviceName}}) असाइन की गई है।',
    },
  },
  duty_updated: {
    essential: false,
    variables: ['hospitalName', 'staffName', 'date', 'time', 'status'],
    en: {
      subject: '{{hospitalName}} — Duty Roster Updated ({{date}})',
      body: 'Hello {{staffName}}, your duty roster at {{hospitalName}} for {{date}} ({{time}}) has been updated: {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — ड्यूटी रोस्टर अपडेट ({{date}})',
      body: 'नमस्ते {{staffName}}, {{hospitalName}} में {{date}} ({{time}}) के लिए आपका ड्यूटी रोस्टर अपडेट किया गया है: {{status}}।',
    },
  },
  leave_status: {
    essential: false,
    variables: ['hospitalName', 'staffName', 'date', 'status'],
    en: {
      subject: '{{hospitalName}} — Leave Request {{status}}',
      body: 'Hello {{staffName}}, your leave request at {{hospitalName}} ({{date}}) has been {{status}}.',
    },
    hi: {
      subject: '{{hospitalName}} — अवकाश अनुरोध {{status}}',
      body: 'नमस्ते {{staffName}}, {{hospitalName}} में आपका अवकाश अनुरोध ({{date}}) {{status}} कर दिया गया है।',
    },
  },
  task_assigned: {
    essential: false,
    variables: ['hospitalName', 'staffName', 'serviceName', 'date'],
    en: {
      subject: '{{hospitalName}} — Task Assigned',
      body: 'Hello {{staffName}}, a new task ({{serviceName}}) has been assigned to you at {{hospitalName}} (Due: {{date}}).',
    },
    hi: {
      subject: '{{hospitalName}} — नया कार्य सौंपा गया',
      body: 'नमस्ते {{staffName}}, {{hospitalName}} में आपको एक नया कार्य ({{serviceName}}) सौंपा गया है (तिथि: {{date}})।',
    },
  },
  employee_announcement: {
    essential: false,
    variables: ['hospitalName', 'staffName', 'serviceName', 'portalLink'],
    en: {
      subject: '{{hospitalName}} — Staff Announcement',
      body: 'Hello {{staffName}}, {{hospitalName}} announcement: {{serviceName}}. View in Careflow: {{portalLink}}',
    },
    hi: {
      subject: '{{hospitalName}} — कर्मचारी सूचना',
      body: 'नमस्ते {{staffName}}, {{hospitalName}} की सूचना: {{serviceName}}। Careflow में देखें: {{portalLink}}',
    },
  },
}

function getDefaultEmailTemplate(eventType, language = 'en') {
  const entry = DEFAULT_EMAIL_TEMPLATES[eventType]
  if (!entry) return null
  const lang = language === 'hi' && entry.hi ? 'hi' : 'en'
  const copy = entry[lang] || entry.en
  if (!copy) return null
  return {
    _id: null,
    eventType,
    channel: 'email',
    language: lang,
    version: 1,
    essential: Boolean(entry.essential),
    variables: entry.variables || [],
    subject: copy.subject,
    body: copy.body,
    active: true,
  }
}

module.exports = { DEFAULT_EMAIL_TEMPLATES, getDefaultEmailTemplate }

