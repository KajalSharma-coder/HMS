// Structured Careflow HMS Knowledge Base grounded in implemented platform & hospital workflows.
// Used for Retrieval-Augmented Generation (RAG) and deterministic fallback when Gemini is unavailable.

const TYPO_MAP = {
  docter: 'doctor',
  doctr: 'doctor',
  daktar: 'doctor',
  apointment: 'appointment',
  appoinment: 'appointment',
  apoinment: 'appointment',
  appointmnt: 'appointment',
  fess: 'fee',
  feess: 'fee',
  chargs: 'charges',
  insurence: 'insurance',
  insuranse: 'insurance',
  refnd: 'refund',
  refud: 'refund',
  wapas: 'refund',
  passwrd: 'password',
  pasword: 'password',
  radiolgy: 'radiology',
  pharmcy: 'pharmacy',
  emergncy: 'emergency',
  dischrge: 'discharge',
  chhutti: 'discharge',
  bharti: 'admission',
  admit: 'admission',
  jaanch: 'lab',
  bhugtan: 'payment',
  paisa: 'payment',
  rased: 'receipt',
  rasid: 'receipt',
  pर्ची: 'prescription',
  parchi: 'prescription',
  dawai: 'pharmacy',
  dava: 'pharmacy',
  khoon: 'blood',
}

function normalizeText(text = '') {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => TYPO_MAP[w] || w)
  return words.join(' ')
}

const KNOWLEDGE_BASE = [
  {
    id: 'platform_overview',
    topic: 'Careflow HMS Platform Overview',
    keywords: ['careflow', 'hms', 'platform', 'software', 'about', 'features', 'modules', 'what is careflow', 'kya hai'],
    summary:
      'Careflow HMS is a multi-tenant cloud Hospital Management System by DIGISKY IT covering OPD/IPD, Appointments, Laboratory, Radiology, Pharmacy, Inventory, Accounts & Billing, Insurance/TPA, HR, and QR Patient Portals.',
    details:
      'Each hospital operates in an isolated tenant workspace with its own doctors, departments, billing, WhatsApp Business integration, Razorpay merchant gateway, and Patient Portal (/portal/<slug>).',
  },
  {
    id: 'hospital_info',
    topic: 'Hospital Information & Contact Details',
    keywords: ['hospital', 'address', 'location', 'contact', 'phone', 'email', 'timings', 'hours', 'open', 'branch', 'branches', 'kahan', 'pata'],
    summary:
      'You can view active Careflow hospitals, addresses, phone numbers, email, and OPD timings directly by selecting a hospital.',
    details:
      'Each hospital configures its own display name, address, phone, email, OPD timings, and emergency contact in Hospital Settings.',
  },
  {
    id: 'patient_registration_login',
    topic: 'Patient Registration & Patient Portal Login',
    keywords: ['register', 'registration', 'signup', 'sign up', 'login', 'sign in', 'portal', 'qr', 'otp', 'account', 'new patient', 'panjikaran'],
    summary:
      'Patients can register or log in via their hospital’s QR code or Patient Portal (/portal/<hospital-slug>) using Email OTP verification or Patient ID + Password.',
    details:
      'New patients receive a unique hospital-scoped Patient ID (e.g. PAT-...) after registration. Existing patients can sign in with Email OTP or password to access appointments, lab reports, prescriptions, and payments.',
  },
  {
    id: 'patient_id_password_recovery',
    topic: 'Patient ID & Password Recovery',
    keywords: ['forgot', 'password', 'reset', 'recover', 'recovery', 'patient id', 'lost id', 'bhul', 'bhool', 'bhul gaya'],
    summary:
      'Use "Forgot Password" on the Patient Portal login screen to reset your password via Email OTP, or sign in directly with Email OTP to view your Patient ID in your profile.',
    details:
      'If you do not have access to your registered email, contact your hospital’s Reception desk with your registered mobile number to verify and retrieve your Patient ID.',
  },
  {
    id: 'doctors_fees',
    topic: 'Doctors, Specializations & Consultation Fees',
    keywords: ['doctor', 'specialization', 'specialist', 'fee', 'fees', 'consultation', 'cardiologist', 'physician', 'ortho', 'pediatric', 'gynec', 'neuro', 'available', 'kitni'],
    summary:
      'Doctor profiles, specializations, qualifications, available days, and exact consultation fees are maintained per hospital.',
    details:
      'Always verify consultation fees and available days from the selected hospital’s live doctor directory before booking.',
  },
  {
    id: 'appointment_booking_cancel_reschedule',
    topic: 'Appointment Booking, Cancellation & Rescheduling',
    keywords: ['appointment', 'book', 'booking', 'slot', 'slots', 'schedule', 'walk in', 'walk-in', 'cancel', 'reschedule', 'token', 'queue', 'check in', 'leni hai', 'book karna'],
    summary:
      'Appointments can be booked online via the hospital’s Patient Portal (select department/doctor, date, and open time slot) or at the Reception desk (Scheduled or Walk-in).',
    details:
      'Patients receive a token number upon check-in. To cancel or reschedule an upcoming appointment, open My Care in the Patient Portal or contact the hospital reception before the slot time.',
  },
  {
    id: 'opd_ipd_revisit',
    topic: 'OPD, IPD & Revisit Workflows',
    keywords: ['opd', 'ipd', 'revisit', 'follow up', 'followup', 'outpatient', 'inpatient', 'visit', 'dobara'],
    summary:
      'Careflow HMS supports OPD consultations with token queues, follow-up/revisit scheduling, and IPD inpatient admissions.',
    details:
      'Doctors record OPD vitals, clinical notes, diagnoses, prescriptions, and lab/radiology orders, and can schedule revisits or recommend IPD admission directly from their workspace.',
  },
  {
    id: 'laboratory_tests',
    topic: 'Laboratory & Medical Tests',
    keywords: ['lab', 'laboratory', 'test', 'tests', 'blood', 'urine', 'cbc', 'pathology', 'sample', 'report', 'reports', 'price', 'jaanch'],
    summary:
      'Hospitals maintain a catalog of Blood, Urine, Hormone, Heart, and other medical tests with transparent pricing and sample requirements.',
    details:
      'Lab orders support barcode sample tracking, quality verification, and downloadable PDF lab reports in the Patient Portal (My Care) once verified.',
  },
  {
    id: 'radiology_imaging',
    topic: 'Radiology & Imaging',
    keywords: ['radiology', 'imaging', 'xray', 'x-ray', 'mri', 'ct', 'scan', 'ultrasound', 'sonography', 'ecg', 'echo'],
    summary:
      'Careflow HMS includes a dedicated Radiology workflow covering X-Ray, CT, MRI, Ultrasound, and diagnostic imaging orders with report verification.',
    details:
      'Imaging tests and prices vary by hospital. Verified radiology reports and attachments are accessible through the Patient Portal or hospital diagnostic desk.',
  },
  {
    id: 'prescriptions_records',
    topic: 'Prescriptions & Medical Reports',
    keywords: ['prescription', 'prescriptions', 'medical report', 'records', 'my care', 'download', 'pdf', 'parchi', 'riport'],
    summary:
      'Finalized doctor prescriptions, consultation summaries, and verified lab/radiology reports are available in the "My Care" section of your hospital’s Patient Portal.',
    details:
      'For patient privacy, personal prescriptions and medical reports are only shown after signing in to the Patient Portal.',
  },
  {
    id: 'pharmacy',
    topic: 'Pharmacy & Medicine Dispensing',
    keywords: ['pharmacy', 'medicine', 'medicines', 'chemist', 'dispense', 'dispensing', 'tablet', 'fefo', 'medical store', 'dawai', 'dukaan'],
    summary:
      'The hospital Pharmacy dispenses medicines linked to finalized doctor prescriptions using FEFO (First-Expired, First-Out) batch tracking, with support for returns and pharmacy billing.',
    details:
      'Pharmacy bills can be settled at the pharmacy counter or via integrated hospital billing, with itemized receipts.',
  },
  {
    id: 'emergency_casualty',
    topic: 'Emergency & Casualty Services',
    keywords: ['emergency', 'casualty', 'ambulance', 'urgent', 'critical', 'accident', 'trauma', '108', '112', 'aapatkalin'],
    summary:
      'Hospital Emergency & Casualty handles urgent/critical arrivals with triage priority, emergency intake, and rapid stabilization.',
    details:
      'For life-threatening symptoms (chest pain, breathing difficulty, severe bleeding, unconsciousness, stroke signs), go to the nearest Emergency department immediately or call 108 / 112.',
  },
  {
    id: 'admission_discharge',
    topic: 'Admission & Discharge',
    keywords: ['admission', 'admit', 'discharge', 'clearance', 'summary', 'bill', 'bharti', 'chhutti'],
    summary:
      'IPD admissions allocate a ward and bed, track daily clinical progress, require clinical/nursing/pharmacy clearances for discharge, and generate an itemized discharge bill.',
    details:
      'Patients or attendants can view admission charge estimates and settle discharge balances before final discharge.',
  },
  {
    id: 'beds_rooms',
    topic: 'Hospital Beds & Rooms',
    keywords: ['bed', 'beds', 'room', 'rooms', 'ward', 'icu', 'private', 'semi private', 'general ward', 'occupancy', 'kamra'],
    summary:
      'Careflow HMS manages wards and bed categories (such as General Ward, Semi-Private, Private, and ICU) with real-time occupancy and daily bed charges.',
    details:
      'Exact room/bed availability and daily tariffs depend on the selected hospital and can be confirmed at the IPD / Admission desk.',
  },
  {
    id: 'operation_theatre',
    topic: 'Operation Theatre (OT)',
    keywords: ['operation', 'theatre', 'theater', 'ot', 'surgery', 'surgical', 'anesthesia', 'procedure', 'operation theatre'],
    summary:
      'The Operation Theatre module manages OT room scheduling, surgical team assignments, pre-operative clearances, and post-operative notes.',
    details:
      'Surgery scheduling and cost estimates are coordinated by your consulting surgeon and hospital admission team.',
  },
  {
    id: 'blood_bank',
    topic: 'Blood Bank',
    keywords: ['blood', 'blood bank', 'donor', 'donation', 'plasma', 'platelets', 'rbc', 'cross match', 'khoon'],
    summary:
      'Careflow HMS Blood Bank tracks blood component inventory by blood group, donor screening, cross-matching requests, and safe blood issue.',
    details:
      'Availability of specific blood units (A+, B+, O+, AB+, etc.) is managed by the hospital Blood Bank team.',
  },
  {
    id: 'insurance_tpa',
    topic: 'Insurance, TPA & Sponsored Billing',
    keywords: ['insurance', 'tpa', 'cashless', 'claim', 'scheme', 'ayushman', 'corporate', 'sponsor', 'policy', 'coverage', 'bima'],
    summary:
      'Careflow HMS supports Health Insurance, TPA/Cashless, Government Schemes, and Corporate/Charity sponsors with separate tracking for insurer responsibility vs patient responsibility.',
    details:
      'Approved insurance coverage is tracked independently from patient out-of-pocket dues so both patient and insurer payments and outstanding balances stay accurate.',
  },
  {
    id: 'billing_invoices',
    topic: 'Patient Billing & Invoices',
    keywords: ['bill', 'billing', 'invoice', 'invoices', 'charges', 'gst', 'discount', 'estimate', 'kharcha', 'hisab'],
    summary:
      'Patient bills consolidate consultations, lab tests, radiology, pharmacy, room/bed, and procedure charges with applicable discounts, tax, and A4 PDF invoices.',
    details:
      'Signed-in patients can view itemized bills and download PDF invoices from the Payments tab in the Patient Portal.',
  },
  {
    id: 'payments_refunds',
    topic: 'Online Payments, Offline Modes & Refunds',
    keywords: ['pay', 'payment', 'payments', 'razorpay', 'upi', 'card', 'cash', 'neft', 'cheque', 'receipt', 'refund', 'refunds', 'paisa', 'bhugtan', 'wapas'],
    summary:
      'Patients can pay online via the hospital’s own Razorpay checkout (UPI, cards, netbanking) in the Patient Portal or offline (Cash, UPI, Card, Cheque, NEFT) at the hospital counter, with instant PDF receipts.',
    details:
      'Refund Workflow: A refund request is submitted against a captured payment (for eligible cancellations/adjustments) -> reviewed and approved by the Hospital Accounts/Admin team -> processed back to the original payment method (or recorded for offline modes) with a refund receipt and ledger entry.',
  },
  {
    id: 'notifications_whatsapp_email',
    topic: 'WhatsApp & Email Notifications',
    keywords: ['whatsapp', 'email', 'notification', 'notifications', 'alert', 'sms', 'message', 'sandesh'],
    summary:
      'Hospitals can send automated WhatsApp Business and email notifications for appointment confirmations, verified payment receipts, refund updates, and lab report availability.',
    details:
      'Each hospital connects its own verified WhatsApp Business Account (no shared global sender is used for patient notifications).',
  },
  {
    id: 'patient_portal_features',
    topic: 'Patient Portal Features',
    keywords: ['patient portal', 'portal features', 'my care', 'qr portal', 'self service', 'portal me kya'],
    summary:
      'The Patient Portal lets you browse doctors, book appointments, order lab tests, view My Care records (prescriptions & reports), check admission estimates, pay bills online, and download PDF receipts.',
    details:
      'Access your hospital’s portal by scanning its reception QR code or visiting /portal/<hospital-slug>.',
  },
  {
    id: 'privacy_terms_support',
    topic: 'Privacy Policy, Terms & Support',
    keywords: ['privacy', 'terms', 'policy', 'refund policy', 'support', 'help', 'helpline', 'digisky', 'grievance', 'contact support'],
    summary:
      'Careflow HMS enforces strict hospital tenant isolation and does not sell or train on patient conversations. Legal pages (/privacy-policy, /terms-of-service, /refund-policy) and DIGISKY support (support@digiskyit.com, +91 9119115813) are linked in the footer.',
    details:
      'For hospital-specific clinical or billing queries, use the hospital’s registered phone or email shown in the assistant header.',
  },
  {
    id: 'saas_pricing_plans',
    topic: 'Careflow HMS SaaS Plans & Pricing',
    keywords: ['plan', 'plans', 'pricing', 'saas', 'subscription', 'basic', 'pro', 'premium', 'lifetime', 'quotation', 'enterprise', 'amc', 'hosting', 'buy careflow'],
    summary:
      'Careflow HMS offers Basic (₹3,000/mo, ₹7,000/qtr, ₹15,000/yr), Pro (₹5,000/mo, ₹11,000/qtr, ₹30,000/yr — Recommended), Premium (₹7,000/mo, ₹15,000/qtr, ₹40,000/yr), and Lifetime Software License (₹1,50,000 + GST).',
    details:
      'All subscription prices are before 18% GST. Visit Services & Pricing (/services) to subscribe online, or click Request Quotation for Lifetime, Fixed-Term, AMC, Hosting, or Custom Enterprise agreements.',
  },
]

function retrieveKnowledge(query = '', history = [], { topK = 4 } = {}) {
  const normQuery = normalizeText(query)
  const queryTokens = new Set(normQuery.split(' ').filter((w) => w.length >= 2))

  // Include light context from last 2 user messages for multi-turn continuity
  const recentUserText = (Array.isArray(history) ? history : [])
    .filter((m) => m && m.role === 'user' && typeof m.text === 'string')
    .slice(-2)
    .map((m) => normalizeText(m.text))
    .join(' ')
  const contextTokens = new Set(recentUserText.split(' ').filter((w) => w.length >= 3))

  const scored = KNOWLEDGE_BASE.map((entry) => {
    let score = 0
    for (const kw of entry.keywords) {
      const nkw = normalizeText(kw)
      if (!nkw) continue
      if (nkw.includes(' ')) {
        if (normQuery.includes(nkw)) {
          score += 6
        } else {
          for (const p of nkw.split(' ')) {
            if (queryTokens.has(p)) score += 2.5
            else if (contextTokens.has(p)) score += 0.8
          }
        }
      } else if (queryTokens.has(nkw)) {
        score += 4.5
      } else if (contextTokens.has(nkw)) {
        score += 1.0
      }
    }
    const topicTokens = normalizeText(entry.topic).split(' ')
    for (const t of topicTokens) {
      if (t.length >= 3 && queryTokens.has(t)) score += 1.5
    }
    return { ...entry, score }
  })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)

  return scored
}

module.exports = {
  KNOWLEDGE_BASE,
  normalizeText,
  retrieveKnowledge,
}

