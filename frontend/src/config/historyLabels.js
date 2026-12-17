const EVENT_LABELS = {
  'auth.login': { en: 'Successful Login', hi: 'सफल लॉगिन' },
  'auth.logout': { en: 'Successful Logout', hi: 'सफल लॉगआउट' },
  'auth.password_change': { en: 'Password Updated', hi: 'पासवर्ड अपडेट किया गया' },
  'auth.password_reset_requested': { en: 'Password Reset Requested', hi: 'पासवर्ड रीसेट अनुरोध' },
  'auth.password_reset_completed': { en: 'Password Reset Completed', hi: 'पासवर्ड रीसेट पूर्ण' },
  'patient.create': { en: 'New Patient Registered', hi: 'नया रोगी पंजीकृत' },
  'patient.update': { en: 'Patient Profile Updated', hi: 'रोगी प्रोफ़ाइल अपडेट' },
  'appointment.create': { en: 'Appointment Booked', hi: 'अपॉइंटमेंट बुक किया गया' },
  'appointment.checked_in': { en: 'Patient Checked In', hi: 'रोगी चेक-इन हुआ' },
  'appointment.rescheduled': { en: 'Appointment Rescheduled', hi: 'अपॉइंटमेंट पुनर्निर्धारित' },
  'appointment.vitals.update': { en: 'Vitals Recorded', hi: 'वाइटल्स दर्ज किए गए' },
  'appointment.tests.ordered': { en: 'Laboratory Tests Ordered', hi: 'लैब टेस्ट ऑर्डर किए गए' },
  'appointment.admission.recommended': { en: 'Admission Recommended', hi: 'भर्ती की अनुशंसा' },
  'payment.record': { en: 'Payment Recorded', hi: 'भुगतान दर्ज किया गया' },
  'accounts.offline_payment.record': { en: 'Payment Recorded', hi: 'भुगतान दर्ज किया गया' },
  'accounts.expense.create': { en: 'Expense Recorded', hi: 'व्यय दर्ज किया गया' },
  'accounts.expense.approve': { en: 'Expense Approved', hi: 'व्यय स्वीकृत' },
  'accounts.refund.approve': { en: 'Refund Approved', hi: 'रिफंड स्वीकृत' },
  'accounts.refund.reject': { en: 'Refund Rejected', hi: 'रिफंड अस्वीकृत' },
  'accounts.refund.auto_process_failed': { en: 'Refund Processing Failed', hi: 'रिफंड प्रक्रिया विफल' },
  'accounts.reconciliation.resolved': { en: 'Reconciliation Exception Resolved', hi: 'मिलान अपवाद हल किया गया' },
  'accounts.ledger.adjustment': { en: 'Ledger Adjustment Recorded', hi: 'लेजर समायोजन दर्ज' },
  'accounts.payment_settings.update': { en: 'Payment Settings Updated', hi: 'भुगतान सेटिंग्स अपडेट' },
  'accounts.admission_estimate.update': { en: 'Admission Estimate Updated', hi: 'भर्ती अनुमान अपडेट' },
  'lab.report.publish': { en: 'Laboratory Report Published', hi: 'लैब रिपोर्ट प्रकाशित' },
  'test.create': { en: 'Laboratory Test Added', hi: 'लैब टेस्ट जोड़ा गया' },
  'test.update': { en: 'Laboratory Test Updated', hi: 'लैब टेस्ट अपडेट' },
  'test_booking.manual_create': { en: 'Laboratory Test Booked', hi: 'लैब टेस्ट बुक किया गया' },
  'test_booking.results.verify': { en: 'Laboratory Results Verified', hi: 'लैब परिणाम सत्यापित' },
  'test_booking.report.upload': { en: 'Laboratory Report Uploaded', hi: 'लैब रिपोर्ट अपलोड की गई' },
  'test_booking.doctor_reviewed': { en: 'Doctor Reviewed Lab Report', hi: 'डॉक्टर द्वारा लैब रिपोर्ट समीक्षा' },
  'hospital.create': { en: 'Hospital Onboarded', hi: 'अस्पताल जोड़ा गया' },
  'hospital.update': { en: 'Hospital Details Updated', hi: 'अस्पताल विवरण अपडेट' },
  'hospital.modules.update': { en: 'Hospital Modules Updated', hi: 'अस्पताल मॉड्यूल अपडेट' },
  'hospital.branding.update': { en: 'Hospital Branding Updated', hi: 'अस्पताल ब्रांडिंग अपडेट' },
  'hospital.administrator.create': { en: 'Hospital Administrator Added', hi: 'अस्पताल व्यवस्थापक जोड़ा गया' },
  'hospital.administrator.update': { en: 'Hospital Administrator Updated', hi: 'अस्पताल व्यवस्थापक अपडेट' },
  'hospital.administrator.password_reset': { en: 'Administrator Password Reset', hi: 'व्यवस्थापक पासवर्ड रीसेट' },
  'platform.appearance.update': { en: 'Platform Appearance Updated', hi: 'प्लेटफ़ॉर्म स्वरूप अपडेट' },
  'user.create': { en: 'Staff Account Created', hi: 'स्टाफ खाता बनाया गया' },
  'user.password.reset': { en: 'Staff Password Reset', hi: 'स्टाफ पासवर्ड रीसेट' },
  'doctor.create': { en: 'Doctor Profile Created', hi: 'डॉक्टर प्रोफ़ाइल बनाई गई' },
  'doctor.update': { en: 'Doctor Profile Updated', hi: 'डॉक्टर प्रोफ़ाइल अपडेट' },
  'doctor.photo.upload': { en: 'Doctor Photo Uploaded', hi: 'डॉक्टर फोटो अपलोड' },
  'doctor.photo.remove': { en: 'Doctor Photo Removed', hi: 'डॉक्टर फोटो हटाया गया' },
  'department.create': { en: 'Department Created', hi: 'विभाग बनाया गया' },
  'role.create': { en: 'Custom Role Created', hi: 'कस्टम भूमिका बनाई गई' },
  'role.update': { en: 'Custom Role Updated', hi: 'कस्टम भूमिका अपडेट' },
  'room.create': { en: 'Room & Beds Created', hi: 'कमरा और बेड बनाए गए' },
  'room.update': { en: 'Room & Beds Updated', hi: 'कमरा और बेड अपडेट' },
  'admission.manual_request': { en: 'Admission Requested', hi: 'भर्ती अनुरोध दर्ज' },
  'admission.approve': { en: 'Admission Approved', hi: 'भर्ती स्वीकृत' },
  'admission.doctor_approve': { en: 'Doctor Approved Admission', hi: 'डॉक्टर द्वारा भर्ती स्वीकृत' },
  'admission.admit': { en: 'Patient Admitted', hi: 'रोगी भर्ती किया गया' },
  'admission.transfer': { en: 'Patient Bed Transferred', hi: 'रोगी बेड स्थानांतरित' },
  'admission.cancelled': { en: 'Admission Cancelled', hi: 'भर्ती रद्द' },
  'admission.categories.update': { en: 'Ward Categories Updated', hi: 'वार्ड श्रेणियाँ अपडेट' },
  'discharge.request': { en: 'Discharge Initiated', hi: 'छुट्टी प्रक्रिया शुरू' },
  'discharge.billing.update': { en: 'Discharge Billing Updated', hi: 'छुट्टी बिलिंग अपडेट' },
  'discharge.documentation.update': { en: 'Discharge Summary Updated', hi: 'छुट्टी सारांश अपडेट' },
  'discharge.complete': { en: 'Patient Discharged', hi: 'रोगी को छुट्टी दी गई' },
  'discharge.summary.amended': { en: 'Discharge Summary Amended', hi: 'छुट्टी सारांश संशोधित' },
  'revisit.policy.update': { en: 'Revisit Policy Updated', hi: 'पुनः विज़िट नीति अपडेट' },
  'pharmacy.medicine.created': { en: 'Medicine Added to Catalog', hi: 'दवा सूची में जोड़ी गई' },
  'pharmacy.medicine.updated': { en: 'Medicine Details Updated', hi: 'दवा विवरण अपडेट' },
  'pharmacy.prescription.updated': { en: 'Prescription Updated', hi: 'प्रिस्क्रिप्शन अपडेट' },
  'pharmacy.prescription.finalized': { en: 'Prescription Finalized', hi: 'प्रिस्क्रिप्शन अंतिम रूप दिया गया' },
  'pharmacy.prescription.amended': { en: 'Prescription Amended', hi: 'प्रिस्क्रिप्शन संशोधित' },
  'pharmacy.dispensing.created': { en: 'Medicine Dispensed', hi: 'दवा वितरित की गई' },
  'pharmacy.dispensing.returned': { en: 'Medicine Return Recorded', hi: 'दवा वापसी दर्ज' },
  'pharmacy.stock_request.created': { en: 'Stock Request Submitted', hi: 'स्टॉक अनुरोध भेजा गया' },
  'purchase.order.created': { en: 'Purchase Order Created', hi: 'क्रय आदेश बनाया गया' },
  'purchase.order.submitted': { en: 'Purchase Order Submitted', hi: 'क्रय आदेश भेजा गया' },
  'purchase.order.received': { en: 'Stock Goods Received', hi: 'स्टॉक सामग्री प्राप्त हुई' },
  'purchase.order.cancelled': { en: 'Purchase Order Cancelled', hi: 'क्रय आदेश रद्द' },
  'purchase.supplier.created': { en: 'Supplier Added', hi: 'आपूर्तिकर्ता जोड़ा गया' },
  'purchase.supplier.updated': { en: 'Supplier Updated', hi: 'आपूर्तिकर्ता अपडेट' },
  'inventory.item.created': { en: 'Inventory Item Added', hi: 'इन्वेंटरी आइटम जोड़ा गया' },
  'inventory.item.updated': { en: 'Inventory Item Updated', hi: 'इन्वेंटरी आइटम अपडेट' },
  'inventory.item.adjusted': { en: 'Inventory Item Adjusted', hi: 'इन्वेंटरी आइटम समायोजित' },
  'inventory.opening_stock.recorded': { en: 'Opening Stock Recorded', hi: 'प्रारंभिक स्टॉक दर्ज' },
  'inventory.stock.adjusted': { en: 'Stock Quantity Adjusted', hi: 'स्टॉक मात्रा समायोजित' },
  'inventory.transfer.requested': { en: 'Stock Transfer Requested', hi: 'स्टॉक स्थानांतरण अनुरोध' },
  'inventory.transfer.cancelled': { en: 'Stock Transfer Cancelled', hi: 'स्टॉक स्थानांतरण रद्द' },
  'inventory.general_transfer.requested': { en: 'General Stock Transfer Requested', hi: 'सामान्य स्टॉक स्थानांतरण अनुरोध' },
  'inventory.warehouse.created': { en: 'Warehouse Added', hi: 'गोदाम जोड़ा गया' },
  'inventory.warehouse.updated': { en: 'Warehouse Updated', hi: 'गोदाम अपडेट' },
  'hr.attendance.check_in': { en: 'Staff Checked In', hi: 'स्टाफ चेक-इन' },
  'hr.attendance.check_out': { en: 'Staff Checked Out', hi: 'स्टाफ चेक-आउट' },
  'hr.attendance.corrected': { en: 'Attendance Corrected', hi: 'उपस्थिति संशोधित' },
  'hr.announcement.sent': { en: 'Announcement Published', hi: 'घोषणा प्रकाशित' },
  'hr.announcement.scheduled': { en: 'Announcement Scheduled', hi: 'घोषणा निर्धारित' },
  'hr.announcement.retried': { en: 'Announcement Delivery Retried', hi: 'घोषणा पुनः भेजी गई' },
  'inpatient.vitals.recorded': { en: 'Inpatient Vitals Recorded', hi: 'भर्ती रोगी वाइटल्स दर्ज' },
  'inpatient.vitals.amended': { en: 'Inpatient Vitals Amended', hi: 'भर्ती रोगी वाइटल्स संशोधित' },
  'inpatient.handover.submitted': { en: 'Nursing Handover Submitted', hi: 'नर्सिंग हैंडओवर सबमिट' },
  'inpatient.handover.acknowledged': { en: 'Nursing Handover Acknowledged', hi: 'नर्सिंग हैंडओवर स्वीकृत' },
  'inpatient.order.created': { en: 'Clinical Order Created', hi: 'क्लिनिकल आदेश बनाया गया' },
  'inpatient.order.amended': { en: 'Clinical Order Amended', hi: 'क्लिनिकल आदेश संशोधित' },
  'inpatient.order.discontinued': { en: 'Clinical Order Discontinued', hi: 'क्लिनिकल आदेश बंद' },
  'inpatient.mar.amended': { en: 'Medication Record Amended', hi: 'दवा रिकॉर्ड संशोधित' },
  'inpatient.observation.created': { en: 'Nursing Observation Recorded', hi: 'नर्सिंग अवलोकन दर्ज' },
  'inpatient.doctor_round.created': { en: 'Doctor Round Note Added', hi: 'डॉक्टर राउंड नोट जोड़ा गया' },
  'inpatient.allergy.added': { en: 'Patient Allergy Recorded', hi: 'रोगी एलर्जी दर्ज' },
  'inpatient.care_team.updated': { en: 'Care Team Updated', hi: 'देखभाल टीम अपडेट' },
  'portal.appointment.book': { en: 'Portal Appointment Booked', hi: 'पोर्टल अपॉइंटमेंट बुक' },
  'portal.appointment.cancel': { en: 'Portal Appointment Cancelled', hi: 'पोर्टल अपॉइंटमेंट रद्द' },
  'portal.test_booking.create': { en: 'Portal Lab Test Booked', hi: 'पोर्टल लैब टेस्ट बुक' },
  'portal.admission.request': { en: 'Portal Admission Requested', hi: 'पोर्टल भर्ती अनुरोध' },
  'portal.admission.cancel': { en: 'Portal Admission Cancelled', hi: 'पोर्टल भर्ती रद्द' },
  'portal.discharge.request': { en: 'Portal Discharge Requested', hi: 'पोर्टल छुट्टी अनुरोध' },
  'portal.revisit.book': { en: 'Portal Revisit Booked', hi: 'पोर्टल पुनः विज़िट बुक' },
  'portal.patient.register': { en: 'Patient Self-Registered', hi: 'रोगी स्व-पंजीकृत' },
  'portal.patient.password_login': { en: 'Patient Signed In', hi: 'रोगी लॉगिन' },
  'portal.patient.password_change': { en: 'Patient Password Updated', hi: 'रोगी पासवर्ड अपडेट' },
  'portal.patient.password_reset_completed': { en: 'Patient Password Reset', hi: 'रोगी पासवर्ड रीसेट' },
  'portal.patient.recover_id': { en: 'Patient ID Recovered', hi: 'रोगी ID पुनः प्राप्त' },
  'notifications.patient_consent.update': { en: 'Notification Preferences Updated', hi: 'सूचना प्राथमिकताएं अपडेट' },
}

const STATUS_LABELS = {
  recorded: { en: 'Activity Logged', hi: 'गतिविधि दर्ज' },
  completed: { en: 'Completed', hi: 'पूर्ण' },
  confirmed: { en: 'Confirmed', hi: 'पुष्ट' },
  pending: { en: 'Pending', hi: 'लंबित' },
  captured: { en: 'Payment Captured', hi: 'भुगतान प्राप्त' },
  paid: { en: 'Paid', hi: 'भुगतान पूर्ण' },
  partial: { en: 'Partially Paid', hi: 'आंशिक भुगतान' },
  scheduled: { en: 'Scheduled', hi: 'निर्धारित' },
  cancelled: { en: 'Cancelled', hi: 'रद्द' },
  finalized: { en: 'Finalized', hi: 'अंतिम रूप दिया गया' },
  admitted: { en: 'Admitted', hi: 'भर्ती' },
  discharged: { en: 'Discharged', hi: 'छुट्टी दी गई' },
  rejected: { en: 'Rejected', hi: 'अस्वीकृत' },
  sample_collected: { en: 'Sample Collected', hi: 'सैंपल एकत्रित' },
  processing: { en: 'In Progress', hi: 'प्रगति में' },
  in_consultation: { en: 'In Consultation', hi: 'परामर्श में' },
  waiting: { en: 'Waiting', hi: 'प्रतीक्षा में' },
  checked_in: { en: 'Checked In', hi: 'चेक-इन' },
  received: { en: 'Received', hi: 'प्राप्त' },
  ordered: { en: 'Ordered', hi: 'आदेशित' },
  sent: { en: 'Sent', hi: 'भेजा गया' },
  failed: { en: 'Failed', hi: 'विफल' },
  partially_failed: { en: 'Partially Sent', hi: 'आंशिक रूप से भेजा गया' },
  published: { en: 'Published', hi: 'प्रकाशित' },
  active: { en: 'Active', hi: 'सक्रिय' },
  inactive: { en: 'Inactive', hi: 'निष्क्रिय' },
}

export function sanitizeHistoryText(value) {
  if (value === null || value === undefined || typeof value === 'object') return ''
  const str = String(value).trim()
  if (!str || str === 'undefined' || str === 'null' || str.includes('[object Object]')) return ''
  if (str.startsWith('{') && str.endsWith('}')) return ''
  return str.replace(/\b[a-f0-9]{24}\b/gi, '').replace(/\s{2,}/g, ' ').replace(/·\s*$/g, '').trim()
}

export function formatHistoryEventTitle(rawTitle, language = 'en') {
  const isHi = language === 'hi'
  const clean = sanitizeHistoryText(rawTitle)
  if (!clean) return isHi ? 'अस्पताल गतिविधि' : 'Hospital Activity'
  const mapped = EVENT_LABELS[clean] || EVENT_LABELS[clean.toLowerCase()]
  if (mapped) return isHi ? mapped.hi : mapped.en
  if (/^[a-z0-9]+([._-][a-z0-9]+)+$/i.test(clean)) {
    return clean
      .split(/[._-]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ')
  }
  return clean
}

export function formatHistoryStatus(rawStatus, language = 'en') {
  const isHi = language === 'hi'
  const clean = sanitizeHistoryText(rawStatus).toLowerCase()
  if (!clean) return isHi ? 'अद्यतन' : 'Updated'
  const mapped = STATUS_LABELS[clean]
  if (mapped) return isHi ? mapped.hi : mapped.en
  return clean.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

export function formatHistorySubtitle(rawSubtitle, language = 'en') {
  const isHi = language === 'hi'
  const clean = sanitizeHistoryText(rawSubtitle)
  if (!clean) return isHi ? 'सिस्टम गतिविधि' : 'System activity'
  return clean
    .replace(/\bOperation\b/g, isHi ? 'अस्पताल कार्य' : 'Hospital Activity')
    .replace(/·\s*·/g, '·')
    .replace(/^\s*·\s*|\s*·\s*$/g, '')
    .trim()
}

