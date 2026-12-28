import { translate } from '../i18n/messages'

export const VISIT_TYPES = [
  { value: 'general_illness', label: 'General Illness', labelHi: 'सामान्य बीमारी' },
  { value: 'accident', label: 'Accident', labelHi: 'दुर्घटना' },
  { value: 'emergency', label: 'Emergency', labelHi: 'आपातकालीन' },
  { value: 'surgery', label: 'Surgery / Operation', labelHi: 'सर्जरी / ऑपरेशन' },
  { value: 'routine_checkup', label: 'Routine Checkup', labelHi: 'नियमित जांच' },
  { value: 'follow_up', label: 'Follow-up', labelHi: 'फॉलो-अप' },
  { value: 'maternity', label: 'Maternity', labelHi: 'मातृत्व' },
  { value: 'other', label: 'Other', labelHi: 'अन्य' },
]

export const ALLERGY_STATUSES = [
  { value: 'unknown', label: 'Unknown (Not yet assessed)', labelHi: 'अज्ञात (मूल्यांकन शेष)' },
  { value: 'none_known', label: 'No Known Allergies', labelHi: 'कोई ज्ञात एलर्जी नहीं' },
  { value: 'confirmed', label: 'Confirmed Allergies', labelHi: 'पुष्ट एलर्जी' },
]

export const PAYMENT_MODES = [
  { value: 'cash', label: 'Cash', labelHi: 'नकद' },
  { value: 'upi', label: 'UPI', labelHi: 'यूपीआई (UPI)' },
  { value: 'debit_card', label: 'Debit Card', labelHi: 'डेबिट कार्ड' },
  { value: 'credit_card', label: 'Credit Card', labelHi: 'क्रेडिट कार्ड' },
  { value: 'net_banking', label: 'Net Banking', labelHi: 'नेट बैंकिंग' },
  { value: 'bank_transfer', label: 'Bank Transfer', labelHi: 'बैंक ट्रांसफर' },
  { value: 'cheque', label: 'Cheque', labelHi: 'चेक' },
  { value: 'health_insurance', label: 'Health Insurance', labelHi: 'स्वास्थ्य बीमा' },
  { value: 'other', label: 'Other', labelHi: 'अन्य' },
]

export function paymentModeLabel(mode, lang = 'en') {
  const found = PAYMENT_MODES.find((m) => m.value === mode)
  if (!found) return mode || '-'
  const translated = translate(lang, found.label)
  if (lang === 'hi' && translated === found.label) return found.labelHi
  return translated
}

export function visitTypeLabel(type, lang = 'en') {
  const found = VISIT_TYPES.find((v) => v.value === type)
  if (!found) return type || '-'
  const translated = translate(lang, found.label)
  if (lang === 'hi' && translated === found.label) return found.labelHi
  return translated
}

