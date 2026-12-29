import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  Activity, ArrowLeft, Bell, Calendar, Copy, CreditCard, Download,
  Home, Languages, LogOut, MapPin, Phone, Search, ShieldCheck,
  Stethoscope, User, FolderHeart,
} from 'lucide-react'
import api from '../services/api'
import { getPortalMessages } from '../i18n/portal'
import { portalText } from '../i18n/portalInlineI18n'
import { loadLanguagePreference, saveLanguagePreference, formatCurrency, formatDateTime, formatNumber, translate } from '../i18n/messages'
import { themes } from '../customization/presets'
import { readableText } from '../customization/colors'
import { PushNotificationsControl } from './PushNotificationsControl'
import { PreviousHistoryButton, PreviousHistoryDrawer } from './ui/PreviousHistoryPanel'
import { unsubscribeCurrentDevice } from '../utils/webPush'
import CareflowAiAssistant from './common/CareflowAiAssistant'
import LanguageSelector from './common/LanguageSelector'
import './PatientPortal.css'

const lifecycleServices = [
  ['tests', '🧪', 'tests'],
  ['admission', '🏥', 'admissions'],
  ['revisit', '🔁', 'revisits'],
  ['discharge', '📋', 'discharges'],
]

function formatTestBookingStatus(status, language) {
  const labels = {
    pending: 'Pending',
    confirmed: 'Confirmed',
    sample_collected: 'Sample collected',
    processing: 'Processing',
    completed: 'Completed',
    cancelled: 'Cancelled',
  }
  return translate(language, labels[status] || status)
}

function errorMessage(error, lang, t) {
  const message = error.response?.data?.message
  if (!message) return t.failed
  const localized = translate(lang, message)
  if (localized !== message) return localized
  if (lang === 'en') return message
  if (message?.includes('verified')) return 'मरीज़ की जानकारी सत्यापित नहीं हो सकी।'
  if (message?.includes('booked')) return 'यह समय अभी बुक हो गया। दूसरा समय चुनें।'
  if (message?.includes('cancelled at least')) return 'अस्पताल की रद्द करने की समय-सीमा लागू है।'
  return t.failed
}

function formatLifecycleStatus(status, language) {
  const labels = {
    requested: 'Requested',
    under_review: 'Under review',
    approved: 'Approved',
    admitted: 'Admitted',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
    discharged: 'Discharged',
    pending: 'Pending',
    not_required: 'Not required',
    completed: 'Completed',
    paid: 'Paid',
    unpaid: 'Unpaid',
    partially_paid: 'Partially paid',
  }
  return translate(language, labels[status] || status)
}

function formatPortalPaymentStatus(status, language) {
  if (status === 'not_required') {
    return translate(language, 'Not required')
  }
  return translate(language, status || 'pending')
}

function calculateAgeFromDob(dobString, referenceDate = new Date()) {
  if (!dobString) return null
  const match = String(dobString).trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return null
  const birthYear = Number(match[1])
  const birthMonth = Number(match[2])
  const birthDay = Number(match[3])
  const todayYear = referenceDate.getFullYear()
  const todayMonth = referenceDate.getMonth() + 1
  const todayDay = referenceDate.getDate()
  let age = todayYear - birthYear
  if (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay)) {
    age -= 1
  }
  return age >= 0 && age <= 125 ? age : null
}

function notificationHistoryLabel(value, language, channel = false, messages = {}) {
  if (channel && value === 'email') return messages.emailChannel || 'Email'
  const channelLabels = { email: 'Email', whatsapp: 'WhatsApp' }
  return translate(language, channel ? (channelLabels[value] || value) : (value || ''))
}

export default function PatientPortal() {
  const { slug } = useParams()
  const languageScope = `portal-${slug}`
  const [lang, setLang] = useState(() => loadLanguagePreference(localStorage, languageScope, 'en'))
  const t = getPortalMessages(lang)

  const [hospital, setHospital] = useState(null)
  const [error, setError] = useState('')
  const [departments, setDepartments] = useState([])
  const [doctors, setDoctors] = useState([])
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState('')
  const [doctor, setDoctor] = useState(null)
  const [date, setDate] = useState('')
  const [slots, setSlots] = useState([])
  const [slot, setSlot] = useState('')

  const [token, setToken] = useState(() => sessionStorage.getItem(`hms_portal_token_${slug}`) || '')
  const [patientId, setPatientId] = useState(() => sessionStorage.getItem(`hms_portal_patient_${slug}`) || '')
  const [step, setStep] = useState(() => (sessionStorage.getItem(`hms_portal_token_${slug}`) ? 'home' : 'auth'))
  const [historyOpen, setHistoryOpen] = useState(false)
  const [existing, setExisting] = useState(true)
  const [form, setForm] = useState({})
  const [otpChallenge, setOtpChallenge] = useState('')
  const [otpMode, setOtpMode] = useState('login')
  const otpChannel = 'email'
  const [otpCode, setOtpCode] = useState('')
  const [recoveryForm, setRecoveryForm] = useState({ mobile: '', email: '' })
  const [recoveryChallenge, setRecoveryChallenge] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [recoveredIds, setRecoveredIds] = useState([])
  const [resendCooldown, setResendCooldown] = useState(0)
  const [registeredId, setRegisteredId] = useState('')

  const [dashboard, setDashboard] = useState({ patient: null, upcomingAppointment: null, activeAdmission: null, notifications: [] })
  const [confirmation, setConfirmation] = useState(null)
  const [cancelId, setCancelId] = useState('')
  const [message, setMessage] = useState('')
  const [messageTone, setMessageTone] = useState('error')
  const [logoBroken, setLogoBroken] = useState(false)
  const [rateLimitCooldown, setRateLimitCooldown] = useState(0)
  const [busy, setBusy] = useState(false)
  const [doctorsLoading, setDoctorsLoading] = useState(false)

  const [myAppointments, setMyAppointments] = useState([])
  const [myPrescriptions, setMyPrescriptions] = useState([])
  const [serviceTests, setServiceTests] = useState([])
  const [testCodes, setTestCodes] = useState([])
  const [selectedTestDetails, setSelectedTestDetails] = useState([])
  const [testBookingRequestKey, setTestBookingRequestKey] = useState('')
  const [testCatalogLoading, setTestCatalogLoading] = useState(false)
  const [testCatalogFailed, setTestCatalogFailed] = useState(false)
  const [serviceSearch, setServiceSearch] = useState('')
  const [testCategory, setTestCategory] = useState('')
  const [eligibility, setEligibility] = useState(null)
  const [selectedConsultation, setSelectedConsultation] = useState(null)
  const [revisitReason, setRevisitReason] = useState('')
  const [dischargeBillingData, setDischargeBillingData] = useState(null)
  const [dischargeLoading, setDischargeLoading] = useState(false)
  const [expandedDischargeId, setExpandedDischargeId] = useState('')
  const [lifecycleResult, setLifecycleResult] = useState(null)
  const [myAdmissions, setMyAdmissions] = useState([])
  const [myDischarges, setMyDischarges] = useState([])
  const [myTestBookings, setMyTestBookings] = useState([])
  const [myRevisits, setMyRevisits] = useState([])
  const [admissionForm, setAdmissionForm] = useState({
    preferredCategory: 'general_ward',
    guardianName: '',
    guardianMobile: '',
    reason: '',
    diagnosis: '',
    emergencyContactName: '',
    emergencyContactMobile: '',
    address: '',
    referringDoctor: '',
  })
  const [dischargeForm, setDischargeForm] = useState({ reason: '', notes: '' })
  const [roomCategories, setRoomCategories] = useState([])
  const [portalPatient, setPortalPatient] = useState(null)

  const [paymentResult, setPaymentResult] = useState(null)
  const [simCheckout, setSimCheckout] = useState(null)
  const [myPayments, setMyPayments] = useState([])
  const [portalGatewayStatus, setPortalGatewayStatus] = useState(null)
  const onlinePaymentsAllowed = !portalGatewayStatus || Boolean(portalGatewayStatus.enabled)
  const gatewayBlockedNotice = portalGatewayStatus && !portalGatewayStatus.enabled
    ? (portalGatewayStatus.message || (portalText(lang, 'Online payments are currently disabled or suspended for this hospital. Please pay at the hospital counter.', 'इस अस्पताल के लिए ऑनलाइन भुगतान अस्थायी रूप से बंद हैं। कृपया अस्पताल काउंटर पर भुगतान करें।')))
    : ''
  const [activeDischargeBilling, setActiveDischargeBilling] = useState(null)
  const [notificationPrefs, setNotificationPrefs] = useState({
    email: false,
    whatsapp: false,
    language: 'en',
    categories: { appointments: false, tests: false, admission: false, discharge: false, payments: false, revisits: false },
  })
  const [notificationHistory, setNotificationHistory] = useState([])
  const [communicationsLoadState, setCommunicationsLoadState] = useState(null)
  const [preferencesSaving, setPreferencesSaving] = useState(false)
  const [communicationsFeedback, setCommunicationsFeedback] = useState(null)
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)
  const communicationsLoading = step === 'communications' && communicationsLoadState === null

  useEffect(() => {
    saveLanguagePreference(localStorage, languageScope, lang)
  }, [languageScope, lang])

  useEffect(() => {
    if (token) sessionStorage.setItem(`hms_portal_token_${slug}`, token)
    else sessionStorage.removeItem(`hms_portal_token_${slug}`)
  }, [token, slug])

  useEffect(() => {
    if (patientId) sessionStorage.setItem(`hms_portal_patient_${slug}`, patientId)
    else sessionStorage.removeItem(`hms_portal_patient_${slug}`)
  }, [patientId, slug])

  useEffect(() => {
    if (resendCooldown <= 0) return undefined
    const timer = setTimeout(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000)
    return () => clearTimeout(timer)
  }, [resendCooldown])

  useEffect(() => {
    if (rateLimitCooldown <= 0) return undefined
    const timer = setTimeout(() => setRateLimitCooldown((s) => Math.max(0, s - 1)), 1000)
    return () => clearTimeout(timer)
  }, [rateLimitCooldown])

  useEffect(() => {
    setHospital(null)
    setError('')
    const savedToken = sessionStorage.getItem(`hms_portal_token_${slug}`) || ''
    setToken(savedToken)
    setPatientId(sessionStorage.getItem(`hms_portal_patient_${slug}`) || '')
    setStep(savedToken ? 'home' : 'auth')
    setForm({})
    setDoctor(null)
    setDate('')
    setSlot('')
    setSlots([])
    setOtpChallenge('')
    setMessage('')
  }, [slug])

  useEffect(() => {
    const expired = () => {
      setToken('')
      setPatientId('')
      sessionStorage.removeItem(`hms_portal_token_${slug}`)
      sessionStorage.removeItem(`hms_portal_patient_${slug}`)
      setMessageTone('error')
      setMessage(portalText(lang, 'Your session expired. Please verify again.', 'आपका सत्र समाप्त हो गया। कृपया फिर सत्यापित करें।'))
      setStep('auth')
    }
    window.addEventListener('patient-portal-session-expired', expired)
    return () => window.removeEventListener('patient-portal-session-expired', expired)
  }, [lang, slug])

  useEffect(() => {
    const root = document.documentElement
    const previous = root.lang
    root.lang = lang
    return () => { root.lang = previous }
  }, [lang])

  useEffect(() => {
    setLogoBroken(false)
    if (!hospital) return
    const selected = themes.find((item) => item.id === hospital.theme) || themes[0]
    const root = document.documentElement
    root.style.setProperty('--portal-on-primary', readableText(hospital.primaryColor || selected.vars.primary))
    return () => root.style.removeProperty('--portal-on-primary')
  }, [hospital])

  useEffect(() => {
    let live = true
    Promise.all([api.get(`/public/hospitals/${slug}`), api.get(`/public/hospitals/${slug}/departments`)])
      .then(([h, d]) => {
        if (live) {
          const hospitalData = h.data.data.hospital
          setHospital(hospitalData)
          setDepartments(d.data.data.departments)
          setLang(loadLanguagePreference(localStorage, languageScope, hospitalData.defaultLanguage || 'en'))
        }
      })
      .catch(() => live && setError('invalid'))
    return () => { live = false }
  }, [slug, languageScope])

  useEffect(() => {
    setLogoBroken(false)
    if (!hospital) return
    const selected = themes.find((item) => item.id === hospital.theme) || themes[0]
    const root = document.documentElement
    root.style.setProperty('--portal-primary', hospital.primaryColor || selected.vars.primary)
    root.style.setProperty('--portal-secondary', hospital.secondaryColor || selected.vars.secondary)
    root.style.setProperty('--portal-bg', selected.vars.bg)
    root.style.setProperty('--portal-surface', selected.vars.surface)
    root.style.setProperty('--portal-text', selected.vars.text)
    root.style.setProperty('--portal-border', selected.vars.border)
    root.style.setProperty('--portal-banner', hospital.bannerUrl ? `url("${hospital.bannerUrl}")` : 'none')
    root.dataset.portalTheme = hospital.theme || 'care-teal'
    return () => {
      for (const key of ['--portal-primary', '--portal-secondary', '--portal-bg', '--portal-surface', '--portal-text', '--portal-border', '--portal-banner']) {
        root.style.removeProperty(key)
      }
      delete root.dataset.portalTheme
    }
  }, [hospital])

  useEffect(() => {
    if (!token || !hospital) return
    let live = true
    const headers = { Authorization: `Bearer ${token}` }
    api.get(`/public/hospitals/${slug}/portal-dashboard`, { headers })
      .then(({ data }) => {
        if (live) {
          setDashboard(data.data)
          if (data.data.patient) setPortalPatient(data.data.patient)
        }
      })
      .catch(() => {})
    return () => { live = false }
  }, [token, hospital, slug, step])

  useEffect(() => {
    if (step !== 'admission-form' || !token) return
    let live = true
    const headers = { Authorization: `Bearer ${token}` }
    Promise.all([
      api.get(`/public/hospitals/${slug}/rooms`),
      api.get(`/public/hospitals/${slug}/portal-patient`, { headers }),
    ])
      .then(([rooms, patient]) => {
        if (live) {
          setRoomCategories(rooms.data.data.categories)
          setPortalPatient(patient.data.data.patient)
        }
      })
      .catch(() => live && setMessage(t.retry))
    return () => { live = false }
  }, [step, token, slug, t.retry])

  useEffect(() => {
    setLogoBroken(false)
    if (!hospital) return
    let live = true
    setDoctorsLoading(true)
    api.get(`/public/hospitals/${slug}/doctors`, { params: { search, department } })
      .then(({ data }) => live && setDoctors(data.data.doctors))
      .catch(() => live && setError('retry'))
      .finally(() => live && setDoctorsLoading(false))
    return () => { live = false }
  }, [hospital, slug, search, department])

  useEffect(() => {
    if (!doctor || !date) { setSlots([]); return }
    let live = true
    setSlots([])
    api.get(`/public/hospitals/${slug}/doctors/${doctor.doctorId}/slots`, { params: { date } })
      .then(({ data }) => live && setSlots(data.data.slots))
      .catch(() => setSlots([]))
    return () => { live = false }
  }, [doctor, date, slug])

  useEffect(() => {
    if (step !== 'tests' || !date) return
    let live = true
    api.get(`/public/hospitals/${slug}/tests/slots`, { params: { date } })
      .then(({ data }) => live && setSlots(data.data.slots))
      .catch(() => setSlots([]))
    return () => { live = false }
  }, [step, slug, date])

  useEffect(() => {
    if (step !== 'tests') return
    let live = true
    setTestCatalogLoading(true)
    setTestCatalogFailed(false)
    api.get(`/public/hospitals/${slug}/tests`, { params: { search: serviceSearch || undefined, category: testCategory || undefined } })
      .then(({ data }) => live && setServiceTests(data.data.tests))
      .catch(() => { if (live) { setTestCatalogFailed(true); setMessage(t.retry) } })
      .finally(() => live && setTestCatalogLoading(false))
    return () => { live = false }
  }, [step, slug, serviceSearch, testCategory, t.retry])

  useEffect(() => {
    if (step !== 'revisit' || !token) return
    let live = true
    const headers = { Authorization: `Bearer ${token}` }
    Promise.all([
      api.get(`/public/hospitals/${slug}/revisit-eligibility`, {
        params: { date: date || undefined, appointmentId: selectedConsultation?.appointmentId || undefined },
        headers,
      }),
      api.get(`/public/hospitals/${slug}/my-revisits`, { headers }).catch(() => ({ data: { data: { revisits: [] } } })),
    ])
      .then(([eligRes, revRes]) => {
        if (!live) return
        setEligibility(eligRes.data.data)
        setMyRevisits(revRes.data.data.revisits || [])
      })
      .catch(() => live && setEligibility(null))
    return () => { live = false }
  }, [step, slug, token, date, selectedConsultation?.appointmentId])

  useEffect(() => {
    if (step !== 'discharge-form' || !token) return
    let live = true
    const headers = { Authorization: `Bearer ${token}` }
    setDischargeLoading(true)
    Promise.all([
      api.get(`/public/hospitals/${slug}/my-discharge-billing`, { headers }),
      api.get(`/public/hospitals/${slug}/my-admissions`, { headers }),
      api.get(`/public/hospitals/${slug}/my-discharges`, { headers }),
    ])
      .then(([billRes, admRes, disRes]) => {
        if (!live) return
        setDischargeBillingData(billRes.data.data || null)
        setMyAdmissions(admRes.data.data.admissions || [])
        setMyDischarges(disRes.data.data.discharges || [])
      })
      .catch(() => live && setMessage(t.retry))
      .finally(() => live && setDischargeLoading(false))
    return () => { live = false }
  }, [step, slug, token, t.retry])

  const loadMyCare = async () => {
    if (!token) return
    const headers = { Authorization: `Bearer ${token}` }
    const [a, d, b, r, p, ap, rx] = await Promise.all([
      api.get(`/public/hospitals/${slug}/my-admissions`, { headers }),
      api.get(`/public/hospitals/${slug}/my-discharges`, { headers }),
      api.get(`/public/hospitals/${slug}/my-test-bookings`, { headers }),
      api.get(`/public/hospitals/${slug}/my-revisits`, { headers }),
      api.get(`/accounts/portal/${slug}/history`, { headers }),
      api.get(`/public/hospitals/${slug}/my-appointments`, { headers }),
      api.get(`/public/hospitals/${slug}/my-prescriptions`, { headers }).catch(() => ({ data: { data: { prescriptions: [] } } })),
    ])
    setMyAdmissions(a.data.data.admissions)
    setMyDischarges(d.data.data.discharges)
    setMyTestBookings(b.data.data.bookings)
    setMyRevisits(r.data.data.revisits)
    setMyPayments(p.data.data.payments)
    setMyAppointments(ap.data.data.appointments)
    setMyPrescriptions(rx.data.data.prescriptions || [])
    const billRes = await api.get(`/public/hospitals/${slug}/my-discharge-billing`, { headers }).catch(() => null)
    setActiveDischargeBilling(billRes?.data?.data || null)
    const gwRes = await api.get(`/payment-gateway/portal/${slug}/status`, { headers }).catch(() => null)
    setPortalGatewayStatus(gwRes?.data?.data || null)
  }

  useEffect(() => {
    if (!token || !slug) { setPortalGatewayStatus(null); return }
    let live = true
    api.get(`/payment-gateway/portal/${slug}/status`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => { if (live) setPortalGatewayStatus(res.data?.data || null) })
      .catch(() => {})
    return () => { live = false }
  }, [token, slug, step])

  useEffect(() => {
    if (!['my-care', 'payments', 'discharge-form'].includes(step) || !token) return
    let live = true
    loadMyCare().catch(() => live && setMessage(t.retry))
    return () => { live = false }
  }, [step, slug, token])

  useEffect(() => {
    if (!['home', 'communications', 'profile'].includes(step) || !token) return
    let live = true
    const headers = { Authorization: `Bearer ${token}` }
    Promise.all([
      api.get(`/notifications/portal/${slug}/preferences`, { headers }),
      api.get(`/notifications/portal/${slug}/history`, { headers }),
    ])
      .then(([preferences, history]) => {
        if (live) {
          setNotificationPrefs(preferences.data.data.preferences)
          setNotificationHistory(history.data.data.notifications)
          setCommunicationsLoadState('loaded')
        }
      })
      .catch(() => {
        if (live) {
          setCommunicationsFeedback({ type: 'error', reason: 'load' })
          setCommunicationsLoadState('error')
        }
      })
    return () => { live = false }
  }, [step, slug, token])

  async function saveNotificationPreferences(event) {
    event.preventDefault()
    setPreferencesSaving(true)
    setCommunicationsFeedback(null)
    try {
      const headers = { Authorization: `Bearer ${token}` }
      const { data } = await api.put(`/notifications/portal/${slug}/preferences`, notificationPrefs, { headers })
      setNotificationPrefs(data.data.preferences)
      setCommunicationsFeedback({ type: 'success', reason: 'save' })
    } catch {
      setCommunicationsFeedback({ type: 'error', reason: 'save' })
    } finally {
      setPreferencesSaving(false)
    }
  }

  function applyCapturedPayment(serviceType, serviceReference, order, invoice) {
    setPaymentResult({ status: 'captured', paymentId: order.paymentId, invoice })
    setMyPayments((rows) =>
      rows.some((row) => row.paymentId === order.paymentId)
        ? rows.map((row) => (row.paymentId === order.paymentId ? { ...row, status: 'captured', invoice } : row))
        : [{ paymentId: order.paymentId, serviceType, serviceReference, description: order.serviceDescription, amountPaise: order.amount, currency: order.currency, status: 'captured', invoice }, ...rows]
    )
    setMyAppointments((rows) => rows.map((row) => (row.appointmentId === serviceReference ? { ...row, paymentStatus: 'paid' } : row)))
    setMyTestBookings((rows) => rows.map((row) => (row.bookingId === serviceReference ? { ...row, paymentStatus: 'paid' } : row)))
    setMyRevisits((rows) => rows.map((row) => (row.revisitId === serviceReference ? { ...row, paymentStatus: 'paid', receipt: invoice || row.receipt } : row)))
    setMyDischarges((rows) =>
      rows.map((row) =>
        row.dischargeId === serviceReference
          ? {
              ...row,
              billing: {
                ...row.billing,
                amountPaid: Math.min(row.billing.totalAmount, (row.billing.amountPaid || 0) + order.amount / 100),
                pendingAmount: Math.max(0, (row.billing.pendingAmount || 0) - order.amount / 100),
                paymentStatus: Math.max(0, (row.billing.pendingAmount || 0) - order.amount / 100) === 0 ? 'paid' : 'partially_paid',
              },
              receipt: invoice || row.receipt,
            }
          : row
      )
    )
    setMessage(portalText(lang, 'Payment confirmed. Your receipt is ready.', 'भुगतान की पुष्टि हो गई। आपकी रसीद तैयार है।'))
  }

  async function runSimulatedOutcome(outcome) {
    if (!simCheckout || busy) return
    setBusy(true)
    setMessage('')
    try {
      const headers = { Authorization: `Bearer ${token}` }
      const { order, serviceType, serviceReference } = simCheckout
      await api.post(`/accounts/portal/${slug}/verify-simulated`, { paymentId: order.paymentId, outcome }, { headers })
      if (outcome === 'captured') {
        const statusRes = await api.get(`/accounts/portal/${slug}/status/${order.paymentId}`, { headers })
        applyCapturedPayment(serviceType, serviceReference, order, statusRes.data.data.invoice)
      } else if (outcome === 'failed') {
        setPaymentResult({ status: 'failed', paymentId: order.paymentId })
        setMessage(portalText(lang, 'Payment failed. You can safely retry.', 'भुगतान विफल रहा। आप सुरक्षित रूप से पुनः प्रयास कर सकते हैं।'))
      } else {
        setPaymentResult({ status: 'cancelled', paymentId: order.paymentId })
        setMessage(portalText(lang, 'Payment dismissed. You can retry anytime.', 'भुगतान रद्द किया गया। आप बाद में भुगतान कर सकते हैं।'))
      }
      setSimCheckout(null)
    } catch (e) {
      setMessage(e.response?.data?.message || 'Unable to process simulated payment.')
    } finally {
      setBusy(false)
    }
  }

  async function startPayment(serviceType, serviceReference) {
    if (busy) return
    setBusy(true)
    setMessage('')
    setPaymentResult({ status: 'pending' })
    try {
      const headers = { Authorization: `Bearer ${token}` }
      const { data } = await api.post(`/accounts/portal/${slug}/orders`, { serviceType, serviceReference }, { headers })
      const order = data.data
      if (order.simulated) {
        setSimCheckout({ order, serviceType, serviceReference })
        setBusy(false)
        return
      }
      if (!order?.orderId || !String(order?.keyId || '').startsWith('rzp_')) {
        throw new Error('Invalid payment order received from server. Please refresh and try again.')
      }
      if (typeof window.Razorpay !== 'function') {
        let script = document.querySelector('script[data-razorpay]')
        if (!script) {
          script = document.createElement('script')
          script.src = 'https://checkout.razorpay.com/v1/checkout.js'
          script.dataset.razorpay = 'true'
          document.body.appendChild(script)
        }
        await new Promise((resolve, reject) => {
          if (typeof window.Razorpay === 'function') { resolve(); return }
          script.addEventListener('load', resolve, { once: true })
          script.addEventListener('error', () => reject(new Error('Unable to load Razorpay checkout script')), { once: true })
        })
      }
      if (typeof window.Razorpay !== 'function') {
        throw new Error('Razorpay checkout failed to initialize')
      }
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: order.hospitalName,
        description: order.serviceDescription,
        order_id: order.orderId,
        prefill: { name: order.patientName },
        retry: { enabled: true },
        theme: { color: '#087E8B' },
        modal: { ondismiss: () => setPaymentResult({ status: 'cancelled', paymentId: order.paymentId }) },
        handler: async (response) => {
          try {
            await api.post(`/accounts/portal/${slug}/verify`, response, { headers })
            for (let i = 0; i < 20; i++) {
              const status = (await api.get(`/accounts/portal/${slug}/status/${order.paymentId}`, { headers })).data.data
              if (status.status === 'captured') {
                applyCapturedPayment(serviceType, serviceReference, order, status.invoice)
                return
              }
              if (status.status === 'failed') { setPaymentResult({ status: 'failed', paymentId: order.paymentId }); return }
              if (status.status === 'authorized') { setPaymentResult({ status: 'authorized', paymentId: order.paymentId }) }
              await new Promise((r) => setTimeout(r, 1500))
            }
            setPaymentResult((prev) => (prev?.status === 'authorized' ? prev : { status: 'pending', paymentId: order.paymentId }))
            setMessage('Payment received by the gateway. Confirmation is still processing; check My Care shortly.')
          } catch (e) {
            setPaymentResult({ status: 'pending', paymentId: order.paymentId })
            setMessage(e.response?.data?.message || 'Payment confirmation is processing. Check My Care before retrying.')
          }
        },
      })
      checkout.on('payment.failed', (response) => {
        setPaymentResult({ status: 'failed', paymentId: order.paymentId })
        setMessage(response.error?.description || 'Payment did not complete. You can retry.')
      })
      checkout.open()
    } catch (e) {
      const status = e.response?.status
      const code = e.response?.data?.code
      const errMsg = String(e.response?.data?.message || '')
      const isGatewayUnavailable =
        ['GATEWAY_SUSPENDED', 'GATEWAY_DISABLED', 'GATEWAY_NOT_CONFIGURED', 'LIVE_MODE_DISABLED', 'LIVE_APPROVAL_REQUIRED'].includes(code) ||
        (status === 503 && /gateway|razorpay|online payment/i.test(errMsg)) ||
        (status === 403 && /suspended|live mode/i.test(errMsg))
      if (isGatewayUnavailable) {
        setPaymentResult(null)
        setPortalGatewayStatus((prev) => ({
          ...(prev || {}),
          enabled: false,
          suspendedBySuperAdmin: code === 'GATEWAY_SUSPENDED' || /suspended/i.test(errMsg) || prev?.suspendedBySuperAdmin,
          message: errMsg || prev?.message || 'Online payments are temporarily unavailable.',
        }))
        setMessage(errMsg || 'Online payments are currently unavailable for this hospital.')
      } else {
        setPaymentResult({ status: 'failed' })
        setMessage(errMsg || 'Unable to start payment. Please try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function downloadReceipt(invoiceId) {
    try {
      const { data } = await api.get(`/accounts/portal/${slug}/invoices/${invoiceId}.pdf`, { headers: { Authorization: `Bearer ${token}` }, responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const a = document.createElement('a')
      a.href = url
      a.download = 'Careflow-receipt.pdf'
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setMessage('Receipt could not be downloaded.')
    }
  }

  async function downloadTestReport(bookingId) {
    try {
      const { data } = await api.get(`/public/hospitals/${slug}/my-test-bookings/${bookingId}/report.pdf`, { headers: { Authorization: `Bearer ${token}` }, responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const a = document.createElement('a')
      a.href = url
      a.download = `${bookingId}-report.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    }
  }

  async function downloadDischargeSummary(dischargeId) {
    try {
      const { data } = await api.get(`/public/hospitals/${slug}/my-discharges/${dischargeId}/summary.pdf`, { headers: { Authorization: `Bearer ${token}` }, responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const a = document.createElement('a')
      a.href = url
      a.download = `${dischargeId}-summary.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    }
  }

  const today = hospital?.today
  const portalLastDate = hospital?.lastBookingDate
  const portalCurrency = hospital?.currency || 'INR'
  const portalTimezone = hospital?.timezone || 'Asia/Kolkata'
  const formatAmount = (value) => formatCurrency(Number(value || 0), lang, portalCurrency)
  const formatPortalDate = (value, withTime = false) => formatDateTime(value, lang, portalTimezone, withTime ? undefined : { dateStyle: 'medium' })
  const formatPortalNumber = (value) => formatNumber(Number(value || 0), lang)

  function continueAfterPatientAuth(accessToken, id) {
    setToken(accessToken)
    setPatientId(id)
    sessionStorage.setItem(`hms_portal_token_${slug}`, accessToken)
    sessionStorage.setItem(`hms_portal_patient_${slug}`, id)
    setOtpChallenge('')
    setOtpCode('')
    setStep('home')
  }

  const calculatedRegistrationAge = calculateAgeFromDob(form.dateOfBirth)

  const [pwResetIdentifier, setPwResetIdentifier] = useState('')
  const [pwResetCode, setPwResetCode] = useState('')
  const [pwResetNew, setPwResetNew] = useState('')
  const [pwResetSent, setPwResetSent] = useState(false)

  async function submitAuth(event) {
    event.preventDefault()
    if (busy || rateLimitCooldown > 0) return
    if (existing) {
      if (!String(form.identifier || form.patientId || '').trim() || !String(form.password || '').trim()) {
        setMessageTone('error')
        setMessage(portalText(lang, 'Enter your Patient ID or registered email and password.', 'रोगी ID या ईमेल और पासवर्ड दर्ज करें।'))
        return
      }
    } else {
      if (calculatedRegistrationAge === null) {
        setMessageTone('error')
        setMessage(portalText(lang, 'Please enter a valid date of birth.', 'कृपया वैध जन्मतिथि दर्ज करें।'))
        return
      }
      if (!form.password || form.password.length < 8) {
        setMessageTone('error')
        setMessage(portalText(lang, 'Password must be at least 8 characters.', 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।'))
        return
      }
      if (form.password !== form.confirmPassword) {
        setMessageTone('error')
        setMessage(portalText(lang, 'Passwords do not match.', 'पासवर्ड मेल नहीं खाते।'))
        return
      }
    }
    setBusy(true)
    setMessage('')
    try {
      if (existing) {
        const { data } = await api.post(`/public/hospitals/${slug}/patients/login`, {
          identifier: String(form.identifier || form.patientId || '').trim(),
          password: form.password,
        })
        continueAfterPatientAuth(data.data.accessToken, data.data.patientId)
      } else {
        const { data } = await api.post(`/public/hospitals/${slug}/patients/request-otp`, {
          fullName: form.fullName,
          dateOfBirth: form.dateOfBirth,
          age: calculatedRegistrationAge,
          gender: form.gender,
          mobile: form.mobile,
          email: form.email || undefined,
          channel: 'email',
        })
        setOtpMode('register')
        setOtpChallenge(data.data.challengeId)
        setResendCooldown(60)
        setOtpCode('')
        setMessage(data.message)
        setStep('patient-otp')
        setMessageTone('success')
      }
    } catch (e) {
      if (e.response?.data?.code === 'PASSWORD_SETUP_REQUIRED') {
        setPwResetIdentifier(String(form.identifier || form.patientId || '').trim())
        setPwResetSent(false)
        setStep('patient-forgot-password')
      }
      if (e.response?.status === 429) {
        const retryAfter = Math.max(1, Number(e.response?.data?.retryAfterSeconds || e.response?.headers?.['retry-after'] || 60))
        setRateLimitCooldown(retryAfter)
        setResendCooldown((prev) => Math.max(prev, retryAfter))
      }
      setMessageTone('error')
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function requestPatientPasswordReset(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/patients/forgot-password`, { identifier: pwResetIdentifier })
      setPwResetSent(true)
      setMessageTone('success')
      setMessage(data.message)
    } catch (e) {
      setMessageTone('error')
      setMessage(e.response?.data?.message || 'Could not send reset code.')
    } finally {
      setBusy(false)
    }
  }

  async function completePatientPasswordReset(event) {
    event.preventDefault()
    if (busy) return
    if (pwResetNew.length < 8) {
      setMessageTone('error')
      setMessage(portalText(lang, 'New password must be at least 8 characters.', 'नया पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।'))
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/patients/reset-password`, {
        identifier: pwResetIdentifier,
        code: pwResetCode,
        newPassword: pwResetNew,
      })
      setMessageTone('success')
      setMessage(data.message)
      setForm((prev) => ({ ...prev, identifier: pwResetIdentifier, password: '' }))
      setPwResetCode('')
      setPwResetNew('')
      setPwResetSent(false)
      setExisting(true)
      setStep('auth')
    } catch (e) {
      setMessageTone('error')
      setMessage(e.response?.data?.message || 'Could not reset password.')
    } finally {
      setBusy(false)
    }
  }

  async function verifyPatientOtp(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (otpMode === 'register') {
        const { data } = await api.post(`/public/hospitals/${slug}/patients/verify-registration`, {
          challengeId: otpChallenge,
          code: otpCode,
          fullName: form.fullName,
          dateOfBirth: form.dateOfBirth,
          age: calculatedRegistrationAge ?? undefined,
          gender: form.gender,
          mobile: form.mobile,
          email: form.email || undefined,
          password: form.password || undefined,
        })
        setRegisteredId(data.data.patientId)
        continueAfterPatientAuth(data.data.accessToken, data.data.patientId)
      } else {
        const { data } = await api.post(`/public/hospitals/${slug}/patient-otp/verify`, {
          challengeId: otpChallenge,
          code: otpCode,
        })
        continueAfterPatientAuth(data.data.accessToken, data.data.patientId || String(form.patientId || '').trim().toUpperCase())
      }
    } catch (e) {
      setMessageTone('error')
      setMessage(e.response?.data?.message || 'Verification could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  async function resendPatientOtp() {
    if (busy || resendCooldown > 0 || rateLimitCooldown > 0) return
    setBusy(true)
    setMessage('')
    try {
      const endpoint = otpMode === 'register' ? 'patients/request-otp' : 'patient-access'
      const payload = otpMode === 'register'
        ? { fullName: form.fullName, dateOfBirth: form.dateOfBirth, age: calculatedRegistrationAge ?? undefined, gender: form.gender, mobile: form.mobile, email: form.email || undefined, channel: otpChannel }
        : { patientId: form.patientId, mobile: form.mobile, channel: 'email' }
      const { data } = await api.post(`/public/hospitals/${slug}/${endpoint}`, payload)
      setOtpChallenge(data.data.challengeId)
      setResendCooldown(60)
      setOtpCode('')
      setMessage(data.message)
      setMessageTone('success')
    } catch (e) {
      if (e.response?.status === 429) {
        const retryAfter = Math.max(1, Number(e.response?.data?.retryAfterSeconds || e.response?.headers?.['retry-after'] || 60))
        setRateLimitCooldown(retryAfter)
        setResendCooldown(retryAfter)
      }
      setMessageTone('error')
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function requestRecoveryOtp(event) {
    event.preventDefault()
    if (busy || rateLimitCooldown > 0) return
    setBusy(true)
    setMessage('')
    setRecoveredIds([])
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/patient-id/recover/request-otp`, {
        mobile: recoveryForm.mobile,
        email: recoveryForm.email,
      })
      setRecoveryChallenge(data.data.challengeId)
      setRecoveryCode('')
      setMessageTone('success')
      setMessage(data.message)
    } catch (e) {
      if (e.response?.status === 429) {
        const retryAfter = Math.max(1, Number(e.response?.data?.retryAfterSeconds || e.response?.headers?.['retry-after'] || 60))
        setRateLimitCooldown(retryAfter)
      }
      setMessageTone('error')
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function verifyRecoveryOtp(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/patient-id/recover/verify`, {
        challengeId: recoveryChallenge,
        code: recoveryCode,
      })
      const ids = data.data.patientIds || []
      setRecoveredIds(ids)
      setMessageTone('success')
      setMessage(ids.length ? (portalText(lang, 'Your Patient ID is shown below.', 'आपकी रोगी ID नीचे दी गई है।')) : (portalText(lang, 'No Patient ID found.', 'कोई रोगी ID नहीं मिली।')))
    } catch (e) {
      setMessageTone('error')
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function book() {
    setBusy(true)
    setMessage('')
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/appointments`, { doctorId: doctor.doctorId, date, slotStart: slot }, { headers: { Authorization: `Bearer ${token}` } })
      setConfirmation(data.data)
      setCancelId(data.data.appointmentId)
      setStep('done')
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function cancel(appointmentReference = cancelId) {
    if (busy || !appointmentReference) return
    setBusy(true)
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/appointments/${appointmentReference}/cancel`, {}, { headers: { Authorization: `Bearer ${token}` } })
      setMyAppointments((rows) => rows.map((row) => (row.appointmentId === data.data.appointmentId ? { ...row, bookingStatus: 'cancelled', slotReserved: false } : row)))
      setMessage(`${data.data.appointmentId}: ${portalText(lang, 'cancelled', 'रद्द कर दिया गया')}`)
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function cancelAdmission(admissionId) {
    if (busy || !admissionId) return
    setBusy(true)
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/my-admissions/${admissionId}/cancel`, {}, { headers: { Authorization: `Bearer ${token}` } })
      setMyAdmissions((rows) => rows.map((row) => (row.admissionId === data.data.admissionId ? { ...row, status: 'cancelled' } : row)))
      setMessage(portalText(lang, 'Admission request cancelled', 'भर्ती अनुरोध रद्द किया गया'))
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function bookTests() {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const { data } = await api.post(`/public/hospitals/${slug}/test-bookings`, { testCodes, date, slotStart: slot, requestKey: testBookingRequestKey }, { headers: { Authorization: `Bearer ${token}` } })
      setLifecycleResult(data.data)
      setStep('lifecycle-done')
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function requestAdmission(event) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const payload = { ...admissionForm, referringDoctor: admissionForm.referringDoctor || undefined }
      const { data } = await api.post(`/public/hospitals/${slug}/admission-requests`, payload, { headers: { Authorization: `Bearer ${token}` } })
      setLifecycleResult(data.data)
      setStep('lifecycle-done')
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function requestDischarge(event) {
    event.preventDefault()
    if (!dashboard.activeAdmission) return
    setBusy(true)
    setMessage('')
    try {
      const { data } = await api.post(
        `/public/hospitals/${slug}/discharge-requests`,
        { admissionId: dashboard.activeAdmission.admissionId, reason: dischargeForm.reason, notes: dischargeForm.notes },
        { headers: { Authorization: `Bearer ${token}` } }
      )
      setLifecycleResult(data.data)
      setDischargeForm({ reason: '', notes: '' })
      setStep('lifecycle-done')
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  async function bookRevisit() {
    setBusy(true)
    setMessage('')
    try {
      const payload = {
        originalAppointmentId: selectedConsultation?.appointmentId || undefined,
        doctorId: doctor.doctorId,
        date,
        slotStart: slot,
        reason: revisitReason || undefined,
      }
      const { data } = await api.post(`/public/hospitals/${slug}/revisits`, payload, { headers: { Authorization: `Bearer ${token}` } })
      setLifecycleResult(data.data)
      setStep('lifecycle-done')
    } catch (e) {
      setMessage(errorMessage(e, lang, t))
    } finally {
      setBusy(false)
    }
  }

  function logout() {
    if (token && slug) {
      const auth = { Authorization: `Bearer ${token}` }
      void unsubscribeCurrentDevice()
        .then((ep) => ep && api.delete(`/notifications/portal/${slug}/push/subscribe`, { headers: auth, data: { endpoint: ep } }))
        .catch(() => {})
    }
    setToken('')
    setPatientId('')
    setRegisteredId('')
    setOtpChallenge('')
    setOtpCode('')
    setMessage('')
    setExisting(true)
    setForm({})
    setDashboard({ patient: null, upcomingAppointment: null, activeAdmission: null, notifications: [] })
    setMyAdmissions([])
    setMyDischarges([])
    setActiveDischargeBilling(null)
    setMyTestBookings([])
    setMyRevisits([])
    setMyPayments([])
    setNotificationHistory([])
    setStep('auth')
  }

  function openService(service) {
    setMessage('')
    setLifecycleResult(null)
    setPaymentResult(null)
    if (!token) {
      setStep('auth')
      return
    }
    if (service === 'doctors') {
      setStep('doctors')
      return
    }
    if (service === 'tests') {
      setTestCodes([])
      setSelectedTestDetails([])
      setTestBookingRequestKey(window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`)
      setDate('')
      setSlot('')
      setStep('tests')
      return
    }
    if (service === 'discharge') {
      setStep('discharge-form')
      return
    }
    if (service === 'payments') {
      setStep('payments')
      return
    }
    if (service === 'my-care') {
      setStep('my-care')
      return
    }
    setDate('')
    setSlot('')
    setDoctor(null)
    setSelectedConsultation(null)
    setRevisitReason('')
    setStep(service === 'admission' ? 'admission-form' : 'revisit')
  }

  function toggleTestSelection(test, checked) {
    setTestCodes((current) => (checked ? (current.includes(test.code) ? current : [...current, test.code]) : current.filter((c) => c !== test.code)))
    setSelectedTestDetails((current) => (checked ? (current.some((item) => item.code === test.code) ? current : [...current, test]) : current.filter((item) => item.code !== test.code)))
  }

  const moduleEnabled = (key) => hospital?.modules?.[key] !== false

  if (error) return <main className="portal-error" role="alert">{error === 'retry' ? t.retry : t.invalid}</main>
  if (!hospital) return <main className="portal-loading" role="status">{t.loading}</main>

  return (
    <main className={`patient-portal ${token ? 'has-bottom-nav' : ''}`} dir="ltr">
      <header className="portal-header">
        {hospital.logoUrl && !logoBroken ? <img src={hospital.logoUrl} alt="" onError={() => setLogoBroken(true)} /> : <span className="portal-logo"><Activity /></span>}
        <strong>{hospital.name}</strong>
        <LanguageSelector value={lang} onChange={setLang} variant="portal" />
        {token && (
          <button
            type="button"
            className="portal-language"
            onClick={() => setStep('communications')}
            aria-label={t.communicationPreferences}
          >
            <Bell size={16} />
            {notificationHistory.filter((n) => !n.read).length > 0 && <span style={{ fontWeight: 700, fontSize: 12 }}>{notificationHistory.filter((n) => !n.read).length}</span>}
          </button>
        )}
        {token && (
          <button className="portal-logout" onClick={() => setLogoutConfirmOpen(true)} aria-label={portalText(lang, 'Log out', 'लॉग आउट')}>
            <LogOut size={16} /><span>{portalText(lang, 'Log out', 'लॉग आउट')}</span>
          </button>
        )}
      </header>

      {!token && step === 'auth' && (
        <>
          <section className="portal-hero">
            <span className="portal-eyebrow">{hospital.name}</span>
            <h1>{t.welcome}</h1>
          </section>
          <section className="portal-flow">
            <h2>{t.patient}</h2>
            <div className="portal-toggle" role="tablist">
              <button type="button" className={existing ? 'active' : ''} onClick={() => { setExisting(true); setMessage('') }}>{t.existing}</button>
              <button type="button" className={!existing ? 'active' : ''} onClick={() => { setExisting(false); setMessage('') }}>{t.new}</button>
            </div>
            <form className="portal-form" onSubmit={submitAuth}>
              {existing ? (
                <>
                  <label>{portalText(lang, 'Patient ID or registered email', 'रोगी ID या पंजीकृत ईमेल')}<input required placeholder="HMS-2026-000001 or you@example.com" value={form.identifier || ''} onChange={(e) => setForm({ ...form, identifier: e.target.value })} /></label>
                  <label>{portalText(lang, 'Password', 'पासवर्ड')}<input required type="password" placeholder="Enter your password" value={form.password || ''} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
                </>
              ) : (
                <>
                  <label>{t.name}<input required minLength={2} value={form.fullName || ''} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></label>
                  <label>{t.mobile}<input required type="tel" value={form.mobile || ''} onChange={(e) => setForm({ ...form, mobile: e.target.value })} /></label>
                  <label>{portalText(lang, 'Email address (verified via OTP)', 'ईमेल पता (OTP सत्यापन के लिए)')}<input required type="email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                  <label>{portalText(lang, 'Create password (min 8 characters)', 'पासवर्ड बनाएं (न्यूनतम 8 अक्षर)')}<input required type="password" minLength={8} value={form.password || ''} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
                  <label>{portalText(lang, 'Confirm password', 'पासवर्ड की पुष्टि करें')}<input required type="password" minLength={8} value={form.confirmPassword || ''} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} /></label>
                  <label>{t.dob}<input required type="date" max={hospital.today || undefined} value={form.dateOfBirth || ''} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></label>
                  {calculatedRegistrationAge !== null && (
                    <small className="portal-hint">{lang === 'hi' ? `गणित उम्र: ${calculatedRegistrationAge} वर्ष` : `Calculated age: ${calculatedRegistrationAge} years`}</small>
                  )}
                  <label>{t.gender}
                    <select required value={form.gender || ''} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
                      <option value="">{portalText(lang, 'Select gender', 'लिंग चुनें')}</option>
                      <option value="female">{t.female}</option>
                      <option value="male">{t.male}</option>
                      <option value="other">{t.other}</option>
                    </select>
                  </label>
                </>
              )}
              {message && <p className={`portal-message${messageTone === 'success' ? ' is-success' : ''}`} role="alert">{message}</p>}
              {rateLimitCooldown > 0 && (
                <small className="portal-hint" role="status">
                  {lang === 'hi' ? `कृपया ${rateLimitCooldown} सेकंड प्रतीक्षा करें।` : `Retry available in ${rateLimitCooldown}s`}
                </small>
              )}
              <button className="portal-cta" disabled={busy || rateLimitCooldown > 0}>
                <ShieldCheck size={16} /> {busy ? t.loading : existing ? (portalText(lang, 'Sign in', 'साइन इन करें')) : (portalText(lang, 'Verify Email & Register', 'ईमेल सत्यापित करें और पंजीकरण करें'))}
              </button>
              {existing && (
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <button type="button" className="portal-receipt-link" onClick={() => { setStep('patient-forgot-password'); setPwResetIdentifier(form.identifier || ''); setPwResetSent(false); setMessage('') }}>
                    {portalText(lang, 'Forgot / Set Password?', 'पासवर्ड भूल गए / सेट करें?')}
                  </button>
                  <button type="button" className="portal-receipt-link" onClick={() => { setStep('recover-id'); setMessage(''); setRecoveryChallenge(''); setRecoveryCode(''); setRecoveredIds([]) }}>
                    {portalText(lang, 'Forgot Patient ID?', 'रोगी ID भूल गए?')}
                  </button>
                </div>
              )}
            </form>
          </section>
          <section className="portal-contact">
            <b>{t.contact}</b>
            {hospital.phone && <a href={`tel:${hospital.phone}`}><Phone size={16} />{hospital.phone}</a>}
            {hospital.address && <span><MapPin size={16} />{hospital.address}</span>}
            {hospital.email && <a href={`mailto:${hospital.email}`}>{hospital.email}</a>}
          </section>
          <PreviousHistoryDrawer
            isOpen={historyOpen}
            onClose={() => setHistoryOpen(false)}
            role="patient"
            languageOverride={lang}
            onNavigate={(nav) => openService(nav)}
            customItems={[
              ...(myAppointments || []).map((a) => ({
                id: a.appointmentId,
                title: 'appointment.create',
                subtitle: `${a.doctor?.fullName || t.doctors} · ${a.appointmentId}`,
                status: a.bookingStatus || 'confirmed',
                timestamp: a.appointmentDate || a.createdAt,
                targetNav: 'my-care',
                recordId: a.appointmentId,
              })),
              ...(myTestBookings || []).map((tb) => ({
                id: tb.bookingId,
                title: tb.reportStatus === 'published' ? 'lab.report.publish' : 'portal.test_booking.create',
                subtitle: `${tb.bookingId} · ${(tb.items || []).map((i) => i.name).join(', ')}`,
                status: tb.bookingStatus || 'pending',
                timestamp: tb.reportPublishedAt || tb.createdAt,
                targetNav: 'my-care',
                recordId: tb.bookingId,
              })),
              ...(myAdmissions || []).map((adm) => ({
                id: adm.admissionId,
                title: 'portal.admission.request',
                subtitle: `${adm.admissionId} · ${adm.preferredCategory || ''}`,
                status: adm.status || 'pending',
                timestamp: adm.createdAt,
                targetNav: 'my-care',
                recordId: adm.admissionId,
              })),
              ...(myPayments || []).map((pay) => ({
                id: pay.paymentId,
                title: 'payment.record',
                subtitle: `${pay.paymentId} · ₹${((pay.amountPaise || 0) / 100).toFixed(2)}`,
                status: pay.status || 'captured',
                timestamp: pay.capturedAt || pay.createdAt,
                targetNav: 'payments',
                recordId: pay.paymentId,
              })),
            ].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))}
          />
        </>
      )}

      {!token && step === 'patient-forgot-password' && (
        <section className="portal-flow">
          <button type="button" className="portal-back" onClick={() => { setStep('auth'); setMessage('') }}>← {t.back}</button>
          <h2>{portalText(lang, 'Reset or Set Password', 'पासवर्ड रीसेट / सेट करें')}</h2>
          {!pwResetSent ? (
            <form className="portal-form" onSubmit={requestPatientPasswordReset}>
              <label>{portalText(lang, 'Patient ID or registered email', 'रोगी ID या पंजीकृत ईमेल')}<input required value={pwResetIdentifier} onChange={(e) => setPwResetIdentifier(e.target.value)} placeholder="HMS-2026-000001" /></label>
              {message && <p className={`portal-message${messageTone === 'success' ? ' is-success' : ''}`} role="alert">{message}</p>}
              <button className="portal-cta" disabled={busy}>{busy ? t.loading : (portalText(lang, 'Send verification code to registered email', 'पंजीकृत ईमेल पर कोड भेजें'))}</button>
            </form>
          ) : (
            <form className="portal-form" onSubmit={completePatientPasswordReset}>
              <label>{portalText(lang, '6-digit verification code', '6-अंकीय सत्यापन कोड')}<input required inputMode="numeric" pattern="\d{6}" value={pwResetCode} onChange={(e) => setPwResetCode(e.target.value)} placeholder="123456" /></label>
              <label>{portalText(lang, 'New password (min 8 characters)', 'नया पासवर्ड (न्यूनतम 8 अक्षर)')}<input required type="password" minLength={8} value={pwResetNew} onChange={(e) => setPwResetNew(e.target.value)} /></label>
              {message && <p className={`portal-message${messageTone === 'success' ? ' is-success' : ''}`} role="alert">{message}</p>}
              <button className="portal-cta" disabled={busy}>{busy ? t.loading : (portalText(lang, 'Update password', 'पासवर्ड अपडेट करें'))}</button>
            </form>
          )}
        </section>
      )}

      {!token && step === 'recover-id' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => { setStep('auth'); setMessage('') }}><ArrowLeft size={16} />{portalText(lang, 'Back', 'वापस')}</button>
          <h2>{portalText(lang, 'Recover Patient ID', 'रोगी ID पुनः प्राप्त करें')}</h2>
          {!recoveryChallenge ? (
            <form className="portal-form" onSubmit={requestRecoveryOtp}>
              <label>{t.mobile}<input required type="tel" placeholder="9876543210" value={recoveryForm.mobile} onChange={(e) => setRecoveryForm({ ...recoveryForm, mobile: e.target.value })} /></label>
              <label>{portalText(lang, 'Registered email', 'पंजीकृत ईमेल')}<input required type="email" value={recoveryForm.email} onChange={(e) => setRecoveryForm({ ...recoveryForm, email: e.target.value })} /></label>
              {message && <p className={`portal-message${messageTone === 'success' ? ' is-success' : ''}`} role="alert">{message}</p>}
              <button className="portal-cta" disabled={busy || rateLimitCooldown > 0}>{busy ? t.loading : (portalText(lang, 'Send verification code', 'सत्यापन कोड भेजें'))}</button>
            </form>
          ) : (
            <form className="portal-form" onSubmit={verifyRecoveryOtp}>
              <label>{portalText(lang, 'One-time code', 'एक बार का कोड')}<input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label>
              {message && <p className={`portal-message${messageTone === 'success' ? ' is-success' : ''}`} role="status">{message}</p>}
              {recoveredIds.length > 0 && (
                <div className="portal-registered-id" role="status">
                  {recoveredIds.map((id) => (
                    <div key={id}>
                      <span>{t.patientId}: <b>{id}</b></span>
                      <button type="button" onClick={() => { setForm({ ...form, identifier: id, patientId: id, mobile: recoveryForm.mobile }); setExisting(true); setStep('auth'); setMessage('') }}>
                        {portalText(lang, 'Use to sign in', 'इस ID से साइन इन करें')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <button className="portal-cta" disabled={busy || recoveryCode.length !== 6}>{busy ? t.loading : (portalText(lang, 'Verify code', 'सत्यापित करें'))}</button>
            </form>
          )}
        </section>
      )}

      {step === 'patient-otp' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('auth')}><ArrowLeft size={16} />{portalText(lang, 'Back', 'वापस')}</button>
          <h2>{portalText(lang, 'Verify your code', 'सत्यापन कोड दर्ज करें')}</h2>
          <form className="portal-form" onSubmit={verifyPatientOtp}>
            <label>
              {portalText(lang, 'One-time code', 'एक बार का कोड')}
              <input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={otpCode} onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required />
            </label>
            {message && <p className={`portal-message${messageTone === 'success' ? ' is-success' : ''}`} role="status">{message}</p>}
            <button className="portal-cta" disabled={busy || otpCode.length !== 6}>{busy ? t.loading : (portalText(lang, 'Verify code', 'सत्यापित करें'))}</button>
            <button type="button" className="portal-receipt-link" onClick={resendPatientOtp} disabled={busy || resendCooldown > 0}>
              {resendCooldown > 0 ? `${portalText(lang, 'Resend code', 'पुनः भेजें')} (${resendCooldown}s)` : (portalText(lang, 'Resend code', 'कोड फिर भेजें'))}
            </button>
          </form>
        </section>
      )}

      {token && registeredId && (
        <aside className="portal-registered-id" role="status">
          <strong>{portalText(lang, 'Registration complete. Save your Patient ID.', 'पंजीकरण पूरा हुआ। Patient ID सुरक्षित रखें।')}</strong>
          <span>{t.patientId}: <b>{registeredId}</b></span>
          <button type="button" onClick={() => navigator.clipboard?.writeText(registeredId)}><Copy size={15} />{portalText(lang, 'Copy ID', 'ID कॉपी करें')}</button>
        </aside>
      )}

      {token && step === 'home' && (
        <>
          <section className="portal-patient-banner">
            <div>
              <small>{portalText(lang, 'Verified patient', 'सत्यापित मरीज़')}</small>
              <strong>{dashboard.patient?.fullName || portalPatient?.fullName || t.patient}</strong>
              <span>{t.patientId}: <b>{patientId}</b></span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn-secondary" onClick={() => navigator.clipboard?.writeText(patientId)}>
                <Copy size={14} /> {portalText(lang, 'Copy ID', 'ID कॉपी करें')}
              </button>
              <PreviousHistoryButton
                languageOverride={lang}
                onClick={() => {
                  setHistoryOpen(true)
                  if (!myAppointments.length && !myTestBookings.length && !myAdmissions.length) {
                    void loadMyCare().catch(() => {})
                  }
                }}
              />
            </div>
          </section>

          {dashboard.upcomingAppointment && (
            <section className="portal-upcoming-card" onClick={() => setStep('my-care')}>
              <Calendar size={18} />
              <div>
                <small>{portalText(lang, 'Upcoming appointment', 'आगामी अपॉइंटमेंट')}</small>
                <strong>{dashboard.upcomingAppointment.doctor?.fullName} · {formatPortalDate(dashboard.upcomingAppointment.appointmentDate)} · {dashboard.upcomingAppointment.slotStart}</strong>
                <span>{t.appointmentId}: {dashboard.upcomingAppointment.appointmentId} · {t.token}: {dashboard.upcomingAppointment.tokenNumber}</span>
              </div>
            </section>
          )}

          {dashboard.notifications?.length > 0 && (
            <section className="portal-notif-strip" onClick={() => setStep('profile')}>
              <Bell size={16} />
              <span>{portalText(lang, 'Latest update', 'नवीनतम सूचना')}: {notificationHistoryLabel(dashboard.notifications[0].eventType, lang)} ({notificationHistoryLabel(dashboard.notifications[0].status, lang)})</span>
            </section>
          )}

          <h2 className="portal-section-title">{t.services}</h2>
          <div className="portal-services">
            {moduleEnabled('appointments') && (
              <button className="portal-service primary" onClick={() => openService('doctors')}>
                <span>🩺</span><b>{t.doctors}</b><small>{t.browse}</small>
              </button>
            )}
            {lifecycleServices
              .filter(([, , mod]) => moduleEnabled(mod))
              .map(([key, emoji]) => (
                <button className="portal-service primary" key={key} onClick={() => openService(key)}>
                  <span>{emoji}</span><b>{t[key]}</b><small>{key === 'discharge' ? t.status : t.continue}</small>
                </button>
              ))}
            <button className="portal-service primary" onClick={() => openService('my-care')}>
              <span>🗂️</span><b>{portalText(lang, 'My Care', 'मेरी देखभाल')}</b><small>{t.requests}</small>
            </button>
          </div>

          <section className="portal-contact">
            <b>{t.contact}</b>
            {hospital.phone && <a href={`tel:${hospital.phone}`}><Phone size={16} />{hospital.phone}</a>}
            {hospital.address && <span><MapPin size={16} />{hospital.address}</span>}
            {hospital.email && <a href={`mailto:${hospital.email}`}>{hospital.email}</a>}
          </section>
          <PreviousHistoryDrawer
            isOpen={historyOpen}
            onClose={() => setHistoryOpen(false)}
            role="patient"
            languageOverride={lang}
            onNavigate={(nav) => openService(nav)}
            customItems={[
              ...(myAppointments || []).map((a) => ({
                id: a.appointmentId,
                title: 'appointment.create',
                subtitle: `${a.doctor?.fullName || t.doctors} · ${a.appointmentId}`,
                status: a.bookingStatus || 'confirmed',
                timestamp: a.appointmentDate || a.createdAt,
                targetNav: 'my-care',
                recordId: a.appointmentId,
              })),
              ...(myTestBookings || []).map((tb) => ({
                id: tb.bookingId,
                title: tb.reportStatus === 'published' ? 'lab.report.publish' : 'portal.test_booking.create',
                subtitle: `${tb.bookingId} · ${(tb.items || []).map((i) => i.name).join(', ')}`,
                status: tb.bookingStatus || 'pending',
                timestamp: tb.reportPublishedAt || tb.createdAt,
                targetNav: 'my-care',
                recordId: tb.bookingId,
              })),
              ...(myAdmissions || []).map((adm) => ({
                id: adm.admissionId,
                title: 'portal.admission.request',
                subtitle: `${adm.admissionId} · ${adm.preferredCategory || ''}`,
                status: adm.status || 'pending',
                timestamp: adm.createdAt,
                targetNav: 'my-care',
                recordId: adm.admissionId,
              })),
              ...(myPayments || []).map((pay) => ({
                id: pay.paymentId,
                title: 'payment.record',
                subtitle: `${pay.paymentId} · ₹${((pay.amountPaise || 0) / 100).toFixed(2)}`,
                status: pay.status || 'captured',
                timestamp: pay.capturedAt || pay.createdAt,
                targetNav: 'payments',
                recordId: pay.paymentId,
              })),
            ].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))}
          />
        </>
      )}

      {token && step === 'doctors' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.browse}</h2>
          <div className="portal-search"><Search size={17} /><input placeholder={t.search} value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <select value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">{t.departments}</option>
            {departments.map((d) => <option key={d.slug} value={d.slug}>{d.name}</option>)}
          </select>
          <div className="portal-doctors">
            {doctors.map((d) => (
              <article key={d.doctorId} className="portal-doctor">
                {d.profilePhoto ? <img src={d.profilePhoto} alt="" /> : <span className="doctor-placeholder"><Stethoscope /></span>}
                <div className="portal-doctor-info">
                  <h3>{d.fullName}</h3>
                  <p>{d.specialization} · {d.department?.name}</p>
                  <small>{d.qualification} · {formatPortalNumber(d.experience)} {portalText(lang, 'years experience', 'वर्ष अनुभव')}</small>
                  <small>{t.fee}: {formatAmount(d.consultationFees)}</small>
                  <small>{d.availableDays?.join(', ')} · {d.availableFrom}–{d.availableTo}</small>
                  {d.publicMobile && <small>{portalText(lang, 'Phone', 'फोन')}: {d.publicMobile}</small>}
                  {d.publicEmail && <small>{portalText(lang, 'Email', 'ईमेल')}: {d.publicEmail}</small>}
                </div>
                <button onClick={() => { setDoctor(d); setStep('schedule') }}>{t.book}</button>
              </article>
            ))}
            {!doctors.length && <p>{doctorsLoading ? t.loading : t.noDoctors}</p>}
          </div>
        </section>
      )}

      {token && step === 'schedule' && doctor && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('doctors')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.profile}: {doctor.fullName}</h2>
          <label>{t.choose}<input type="date" min={today} max={portalLastDate} value={date} onChange={(e) => { setDate(e.target.value); setSlot('') }} /></label>
          {date && (
            <>
              <h3>{t.slots}</h3>
              <div className="portal-slots">
                {slots.map((s) => <button className={slot === s ? 'selected' : ''} key={s} onClick={() => setSlot(s)}>{s}</button>)}
                {!slots.length && <p>{t.noSlots}</p>}
              </div>
            </>
          )}
          {message && <p className="portal-message">{message}</p>}
          <div className="portal-ticket">
            <strong>{t.consultationFee}: {formatAmount(doctor.consultationFees)}</strong>
            <span>{doctor.specialization} · {doctor.qualification}</span>
          </div>
          <button className="portal-cta" disabled={!date || !slot} onClick={() => setStep('confirm')}>{t.continue}</button>
        </section>
      )}

      {token && step === 'tests' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.selectTests}</h2>
          <div className="portal-test-controls">
            <div className="portal-search"><Search size={17} /><input placeholder={t.searchTests} value={serviceSearch} onChange={(e) => setServiceSearch(e.target.value)} /></div>
            <select aria-label={t.testCategory} value={testCategory} onChange={(e) => setTestCategory(e.target.value)}>
              <option value="">{t.testCategory}</option>
              {['Blood Tests', 'Urine Tests', 'Imaging Tests', 'Heart Tests', 'Hormone Tests', 'Other Tests'].map((c) => <option key={c} value={c}>{translate(lang, c)}</option>)}
            </select>
          </div>
          <div className="portal-test-list">
            {serviceTests.map((test) => {
              const checked = testCodes.includes(test.code)
              const cleanDesc = test.description && !/^Sample catalog entry\./i.test(test.description) ? test.description : ''
              return (
                <label className={`portal-test-card ${checked ? 'selected' : ''}`} key={test.code}>
                  <input type="checkbox" checked={checked} onChange={(e) => toggleTestSelection(test, e.target.checked)} />
                  <span className="portal-test-info">
                    <b>{test.name}</b>
                    <small className="portal-test-cat">{translate(lang, test.category)}</small>
                    {cleanDesc && <small>{cleanDesc}</small>}
                    {test.preparationInstructions && <small>{t.preparation}: {test.preparationInstructions}</small>}
                  </span>
                  <span className="portal-test-price">
                    {Number(test.price) === 0 ? (portalText(lang, 'Free', 'निःशुल्क')) : formatAmount(test.price)}
                  </span>
                </label>
              )
            })}
            {!serviceTests.length && <p className="portal-test-empty" role="status">{testCatalogLoading ? t.loadingTests : testCatalogFailed ? t.retry : t.noResults}</p>}
          </div>
          <label>{t.choose}<input type="date" min={today} max={portalLastDate} value={date} onChange={(e) => { setDate(e.target.value); setSlot('') }} /></label>
          {date && (
            <>
              <h3>{t.slots}</h3>
              <div className="portal-slots">
                {slots.map((s) => <button className={slot === s ? 'selected' : ''} key={s} onClick={() => setSlot(s)}>{s}</button>)}
                {!slots.length && <p>{t.noSlots}</p>}
              </div>
            </>
          )}
          <div className="portal-test-selection">
            <div className="portal-test-summary-left">
              <strong>
                {t.selectedTests} ({selectedTestDetails.length})
              </strong>
              <small>{selectedTestDetails.map((test) => test.name).join(' · ') || t.noResults}</small>
            </div>
            <div className="portal-test-summary-right">
              <span className="portal-test-total">{t.estimatedTotal}: {formatAmount(selectedTestDetails.reduce((sum, x) => sum + Number(x.price), 0))}</span>
              {selectedTestDetails.length > 0 && (
                <button
                  type="button"
                  className="portal-test-clear"
                  onClick={() => { setTestCodes([]); setSelectedTestDetails([]) }}
                >
                  {portalText(lang, 'Clear', 'साफ़ करें')}
                </button>
              )}
            </div>
          </div>
          {message && <p className="portal-message">{message}</p>}
          <button className="portal-cta" disabled={!testCodes.length || !date || !slot} onClick={() => setStep('test-confirm')}>{portalText(lang, 'Continue Booking', 'बुकिंग जारी रखें')}</button>
        </section>
      )}

      {token && step === 'admission-form' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.requestAdmission}</h2>
          {portalPatient && (
            <div className="portal-ticket">
              <strong>{portalPatient.fullName}</strong>
              <span>{t.patientId}: {portalPatient.patientId} · {portalPatient.mobile}</span>
              <span>{portalPatient.age != null ? `${t.age}: ${portalPatient.age} · ` : ''}{portalPatient.gender || ''}</span>
            </div>
          )}
          <form className="portal-form" onSubmit={requestAdmission}>
            <label>
              {t.roomCategory}
              <select required value={admissionForm.preferredCategory} onChange={(e) => setAdmissionForm({ ...admissionForm, preferredCategory: e.target.value })}>
                {roomCategories.map(({ category, minimumDailyCharge, availableBeds, labelHi, label }) => (
                  <option key={category} value={category} disabled={!availableBeds}>
                    {(lang === 'hi' && labelHi ? labelHi : translate(lang, ({ general_ward: 'General Ward', private_room: 'Private Room', vip_room: 'VIP Room', icu: 'ICU' })[category] || label || category))} · {formatAmount(minimumDailyCharge)} / day · {availableBeds} {portalText(lang, 'beds available', 'बिस्तर उपलब्ध')}
                  </option>
                ))}
              </select>
              <small>{portalText(lang, 'Room choice is a preference; the hospital allocates based on availability and clinical need.', 'कमरे का चयन केवल प्राथमिकता है; अस्पताल उपलब्धता और चिकित्सकीय आवश्यकता के अनुसार आवंटित करेगा।')}</small>
            </label>
            {admissionForm.preferredCategory === 'icu' && <p className="portal-message">{portalText(lang, 'ICU admission requires clinical approval.', 'ICU भर्ती के लिए चिकित्सकीय स्वीकृति आवश्यक है।')}</p>}
            <label>{t.reason}<textarea required minLength="5" maxLength="1000" value={admissionForm.reason} onChange={(e) => setAdmissionForm({ ...admissionForm, reason: e.target.value })} /></label>
            <label>{t.diagnosis}<textarea maxLength="2000" value={admissionForm.diagnosis} onChange={(e) => setAdmissionForm({ ...admissionForm, diagnosis: e.target.value })} /></label>
            <label>{t.guardian}<input required minLength="2" value={admissionForm.guardianName} onChange={(e) => setAdmissionForm({ ...admissionForm, guardianName: e.target.value })} /></label>
            <label>{t.guardianMobile}<input required type="tel" value={admissionForm.guardianMobile} onChange={(e) => setAdmissionForm({ ...admissionForm, guardianMobile: e.target.value })} /></label>
            <label>{t.emergency}<input value={admissionForm.emergencyContactName} onChange={(e) => setAdmissionForm({ ...admissionForm, emergencyContactName: e.target.value })} /></label>
            <label>{t.emergencyMobile}<input type="tel" value={admissionForm.emergencyContactMobile} onChange={(e) => setAdmissionForm({ ...admissionForm, emergencyContactMobile: e.target.value })} /></label>
            <label>{t.address}<textarea maxLength="500" value={admissionForm.address} onChange={(e) => setAdmissionForm({ ...admissionForm, address: e.target.value })} /></label>
            <label>{t.referringDoctor}
              <select value={admissionForm.referringDoctor} onChange={(e) => setAdmissionForm({ ...admissionForm, referringDoctor: e.target.value })}>
                <option value="">—</option>
                {doctors.map((d) => <option key={d.doctorId} value={d.doctorId}>{d.fullName}</option>)}
              </select>
            </label>
            {message && <p className="portal-message">{message}</p>}
            <button className="portal-cta" disabled={busy || roomCategories.length === 0}>{busy ? t.loading : t.sendRequest}</button>
          </form>
        </section>
      )}

      {token && step === 'discharge-form' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.discharge}</h2>
          {dischargeLoading && <p role="status">{t.loading}</p>}

          {!dischargeLoading && dischargeBillingData?.admission && (
            <div className="portal-discharge-workspace">
              <div className="portal-ticket portal-discharge-summary-card">
                <div className="portal-card-head">
                  <strong>{t.admission}: {dischargeBillingData.admission.admissionId}</strong>
                  <span className="portal-badge is-teal">{formatLifecycleStatus(dischargeBillingData.admission.status, lang)}</span>
                </div>
                <div className="portal-meta-grid">
                  <div><small>{portalText(lang, 'Admission date', 'भर्ती तिथि')}</small><span>{formatPortalDate(dischargeBillingData.admission.admissionDate)}</span></div>
                  <div><small>{portalText(lang, 'Ward & Bed', 'वार्ड / बिस्तर')}</small><span>{dischargeBillingData.admission.ward} {dischargeBillingData.admission.bedNumber ? `· ${dischargeBillingData.admission.bedNumber}` : ''}</span></div>
                  <div><small>{portalText(lang, 'Assigned doctor', 'नियुक्त डॉक्टर')}</small><span>{dischargeBillingData.admission.doctor || '—'}</span></div>
                  <div><small>{portalText(lang, 'Admission reason', 'भर्ती कारण')}</small><span>{dischargeBillingData.admission.reason || '—'}</span></div>
                </div>
              </div>

              {dischargeBillingData.clearances && (
                <div className="portal-ticket">
                  <strong>{portalText(lang, 'Pending Services & Clearances', 'लंबित सेवाएं और स्वीकृतियां')}</strong>
                  <div className="portal-meta-grid">
                    <div><small>{portalText(lang, 'Doctor clinical clearance', 'डॉक्टर क्लिनिकल स्वीकृति')}</small><span>{formatLifecycleStatus(dischargeBillingData.clearances.doctorClearance, lang)}</span></div>
                    <div><small>{portalText(lang, 'Pending lab tests', 'लंबित लैब टेस्ट')}</small><span>{dischargeBillingData.clearances.pendingLabTests}</span></div>
                    <div><small>{portalText(lang, 'Unpaid pharmacy bills', 'बकाया फार्मेसी बिल')}</small><span>{dischargeBillingData.clearances.unpaidPharmacyCount}</span></div>
                    <div><small>{portalText(lang, 'Discharge documents', 'डिस्चार्ज दस्तावेज़')}</small><span>{dischargeBillingData.clearances.documentsComplete ? (portalText(lang, 'Complete', 'पूर्ण')) : (portalText(lang, 'Pending', 'प्रक्रिया में'))}</span></div>
                  </div>
                </div>
              )}

              {dischargeBillingData.billing && (
                <div className="portal-ticket">
                  <div className="portal-card-head">
                    <strong>{portalText(lang, 'Billing Summary', 'बिलिंग विवरण')}</strong>
                    <span className="portal-badge">{formatLifecycleStatus(dischargeBillingData.billing.paymentStatus, lang)}</span>
                  </div>
                  <div className="portal-billing-rows">
                    <div><span>{portalText(lang, 'Room & bed charges', 'कक्ष एवं बिस्तर शुल्क')} ({dischargeBillingData.billing.occupiedDays} {portalText(lang, 'days', 'दिन')})</span><b>{formatAmount(dischargeBillingData.billing.roomCharges)}</b></div>
                    <div><span>{portalText(lang, 'Consultation charges', 'परामर्श शुल्क')}</span><b>{formatAmount(dischargeBillingData.billing.consultationCharges)}</b></div>
                    <div><span>{portalText(lang, 'Laboratory charges', 'प्रयोगशाला शुल्क')}</span><b>{formatAmount(dischargeBillingData.billing.testCharges)}</b></div>
                    <div><span>{portalText(lang, 'Pharmacy charges', 'फार्मेसी शुल्क')}</span><b>{formatAmount(dischargeBillingData.billing.pharmacyCharges || 0)}</b></div>
                    {Number(dischargeBillingData.billing.otherCharges) > 0 && <div><span>{portalText(lang, 'Other charges', 'अन्य शुल्क')}</span><b>{formatAmount(dischargeBillingData.billing.otherCharges)}</b></div>}
                    {Number(dischargeBillingData.billing.discounts) > 0 && <div><span>{portalText(lang, 'Discounts / adjustments', 'छूट / समायोजन')}</span><b>-{formatAmount(dischargeBillingData.billing.discounts)}</b></div>}
                    <div className="is-total"><span>{t.total}</span><b>{formatAmount(dischargeBillingData.billing.totalAmount)}</b></div>
                    <div><span>{portalText(lang, 'Previous payments', 'पूर्व भुगतान')}</span><b>{formatAmount(dischargeBillingData.billing.amountPaid)}</b></div>
                    <div className="is-pending"><span>{portalText(lang, 'Outstanding balance', 'बकाया राशि')}</span><b>{formatAmount(dischargeBillingData.billing.pendingAmount)}</b></div>
                  </div>
                  {(dischargeBillingData.verifiedPayments || []).length > 0 && (
                    <div className="portal-receipt-list">
                      {dischargeBillingData.verifiedPayments.map((vp) => (
                        <span key={vp.paymentId}>
                          {vp.paymentId} · {formatAmount(vp.amountPaise / 100)}
                          {vp.receipt && <button type="button" className="portal-receipt-link" onClick={() => downloadReceipt(vp.receipt)}><Download size={13} />{t.receipt}</button>}
                        </span>
                      ))}
                    </div>
                  )}
                  {Number(dischargeBillingData.billing.pendingAmount) > 0 && dischargeBillingData.dischargeRequest && onlinePaymentsAllowed && (
                    <button
                      type="button"
                      className="portal-cta"
                      disabled={busy}
                      onClick={() => startPayment('discharge', dischargeBillingData.dischargeRequest.dischargeId)}
                    >
                      <CreditCard size={16} /> {portalText(lang, 'Pay Outstanding Balance', 'बकाया राशि का भुगतान करें')} ({formatAmount(dischargeBillingData.billing.pendingAmount)})
                    </button>
                  )}
                  {Number(dischargeBillingData.billing.pendingAmount) > 0 && !onlinePaymentsAllowed && (
                    <p className="portal-message" role="status">{gatewayBlockedNotice}</p>
                  )}
                </div>
              )}

              {dischargeBillingData.dischargeRequest && !['cancelled', 'rejected'].includes(dischargeBillingData.dischargeRequest.status) ? (
                <div className="portal-ticket">
                  <div className="portal-card-head">
                    <strong>{portalText(lang, 'Discharge Progress', 'डिस्चार्ज प्रगति')}: {dischargeBillingData.dischargeRequest.dischargeId}</strong>
                    <span className={`portal-badge ${dischargeBillingData.dischargeRequest.status === 'on_hold' ? 'is-red' : dischargeBillingData.dischargeRequest.status === 'completed' ? 'is-teal' : 'is-amber'}`}>{formatLifecycleStatus(dischargeBillingData.dischargeRequest.status, lang)}</span>
                  </div>
                  {dischargeBillingData.dischargeRequest.status === 'on_hold' && dischargeBillingData.dischargeRequest.holdReason && (
                    <p className="portal-message" role="status">
                      {portalText(lang, 'Discharge on hold', 'डिस्चार्ज होल्ड पर है')}: {dischargeBillingData.dischargeRequest.holdReason}
                    </p>
                  )}
                  <ol className="portal-progress-tracker">
                    {[
                      { label: portalText(lang, 'Request submitted', 'अनुरोध सबमिट किया गया'), done: true },
                      { label: portalText(lang, 'Clinical authorization', 'क्लिनिकल स्वीकृति'), done: dischargeBillingData.dischargeRequest.doctorApproval === 'approved' || ['approved', 'completed'].includes(dischargeBillingData.dischargeRequest.status) },
                      { label: portalText(lang, 'Nursing checklist', 'नर्सिंग चेकलिस्ट'), done: dischargeBillingData.dischargeRequest.clearances?.nursing?.status === 'cleared' || dischargeBillingData.dischargeRequest.status === 'completed' },
                      ...(dischargeBillingData.dischargeRequest.clearances?.pharmacy?.status && dischargeBillingData.dischargeRequest.clearances.pharmacy.status !== 'not_applicable'
                        ? [{ label: portalText(lang, 'Pharmacy clearance', 'फार्मेसी स्वीकृति'), done: dischargeBillingData.dischargeRequest.clearances.pharmacy.status === 'cleared' || dischargeBillingData.dischargeRequest.status === 'completed' }]
                        : []),
                      ...(dischargeBillingData.dischargeRequest.clearances?.insurance?.status && dischargeBillingData.dischargeRequest.clearances.insurance.status !== 'not_applicable'
                        ? [{ label: portalText(lang, 'Insurance / TPA clearance', 'बीमा / टीपीए स्वीकृति'), done: dischargeBillingData.dischargeRequest.clearances.insurance.status === 'cleared' || dischargeBillingData.dischargeRequest.status === 'completed' }]
                        : []),
                      { label: portalText(lang, 'Final billing & payment review', 'अंतिम बिलिंग और भुगतान समीक्षा'), done: dischargeBillingData.billing?.paymentStatus === 'paid' || ['cleared', 'exceptional_override'].includes(dischargeBillingData.dischargeRequest.clearances?.billing?.status) || dischargeBillingData.dischargeRequest.status === 'completed' },
                      { label: portalText(lang, 'Discharge summary & handover', 'डिस्चार्ज सारांश और हैंडओवर'), done: Boolean(dischargeBillingData.dischargeRequest.documentsComplete) || dischargeBillingData.dischargeRequest.status === 'completed' },
                      { label: portalText(lang, 'Authorized discharge completion', 'अधिकृत डिस्चार्ज पूर्ण'), done: dischargeBillingData.dischargeRequest.status === 'completed' },
                    ].map((st, idx) => (
                      <li key={st.label} className={st.done ? 'done' : ''}>{idx + 1}. {st.label}</li>
                    ))}
                  </ol>
                  {(dischargeBillingData.dischargeRequest.dischargeInstructions || dischargeBillingData.dischargeRequest.followUpRecommendations) && (
                    <div className="portal-discharge-details">
                      {dischargeBillingData.dischargeRequest.dischargeInstructions && (
                        <div><b>{portalText(lang, 'Discharge instructions', 'डिस्चार्ज निर्देश')}:</b> {dischargeBillingData.dischargeRequest.dischargeInstructions}</div>
                      )}
                      {dischargeBillingData.dischargeRequest.followUpRecommendations && (
                        <div><b>{portalText(lang, 'Follow-up instructions', 'फॉलो-अप निर्देश')}:</b> {dischargeBillingData.dischargeRequest.followUpRecommendations}</div>
                      )}
                    </div>
                  )}
                  <small>{portalText(lang, 'Only authorized hospital personnel may approve and finalize discharge.', 'केवल अधिकृत अस्पताल कर्मचारी ही डिस्चार्ज को स्वीकृत और पूर्ण कर सकते हैं।')}</small>
                </div>
              ) : (
                <form className="portal-form portal-ticket" onSubmit={requestDischarge}>
                  <strong>{portalText(lang, 'Request Discharge', 'डिस्चार्ज का अनुरोध करें')}</strong>
                  <label>
                    {portalText(lang, 'Reason for discharge request', 'डिस्चार्ज अनुरोध का कारण')}
                    <textarea required minLength={3} maxLength={1000} value={dischargeForm.reason} onChange={(e) => setDischargeForm({ ...dischargeForm, reason: e.target.value })} />
                  </label>
                  <label>
                    {portalText(lang, 'Additional notes (optional)', 'अतिरिक्त टिप्पणियाँ (वैकल्पिक)')}
                    <textarea maxLength={2000} value={dischargeForm.notes} onChange={(e) => setDischargeForm({ ...dischargeForm, notes: e.target.value })} />
                  </label>
                  {message && <p className="portal-message">{message}</p>}
                  <button className="portal-cta" disabled={busy}>{busy ? t.loading : t.sendRequest}</button>
                </form>
              )}
            </div>
          )}

          {!dischargeLoading && !dischargeBillingData?.admission && !myDischarges.length && !myAdmissions.length && (
            <div className="portal-ticket">
              <p>{portalText(lang, 'No active admission or discharge records found yet.', 'अभी कोई सक्रिय भर्ती या पिछला डिस्चार्ज रिकॉर्ड उपलब्ध नहीं है।')}</p>
              <button className="portal-cta" onClick={() => setStep('my-care')}>{t.requests}</button>
            </div>
          )}

          {!dischargeLoading && (myDischarges.length > 0 || myAdmissions.length > 0) && (
            <div className="portal-discharge-history">
              <h3>{portalText(lang, 'Previous Admissions & Completed Discharges', 'पिछली भर्तियाँ और डिस्चार्ज इतिहास')}</h3>
              {myDischarges.map((d) => (
                <article className="portal-ticket" key={d.dischargeId}>
                  <div className="portal-card-head">
                    <strong>{d.dischargeId} {d.admission?.admissionId ? `(${d.admission.admissionId})` : ''}</strong>
                    <span className={`portal-badge ${d.status === 'completed' ? 'is-teal' : 'is-amber'}`}>{formatLifecycleStatus(d.status, lang)}</span>
                  </div>
                  <span>
                    {d.admission?.admissionDate ? `${portalText(lang, 'Admitted', 'भर्ती')}: ${formatPortalDate(d.admission.admissionDate)}` : ''}
                    {d.dischargedAt ? ` · ${portalText(lang, 'Discharged', 'डिस्चार्ज')}: ${formatPortalDate(d.dischargedAt)}` : ''}
                  </span>
                  {d.doctor?.fullName && <span>{portalText(lang, 'Doctor', 'डॉक्टर')}: {d.doctor.fullName}</span>}
                  {d.billing && <span>{t.total}: {formatAmount(d.billing.totalAmount)} · {portalText(lang, 'Paid', 'भुगतान')}: {formatAmount(d.billing.amountPaid)}</span>}
                  <div className="portal-card-actions">
                    {d.summaryAvailable && (
                      <button type="button" className="portal-btn-outline" onClick={() => downloadDischargeSummary(d.dischargeId)}>
                        {portalText(lang, 'Discharge Summary PDF', 'डिस्चार्ज सारांश PDF')}
                      </button>
                    )}
                    {d.receipt?._id && (
                      <button type="button" className="portal-btn-outline" onClick={() => downloadReceipt(d.receipt._id)}>
                        <Download size={14} /> {portalText(lang, 'Final Invoice', 'अंतिम चालान')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="portal-btn-outline"
                      onClick={() => setExpandedDischargeId((prev) => prev === d.dischargeId ? '' : d.dischargeId)}
                    >
                      {expandedDischargeId === d.dischargeId ? (portalText(lang, 'Hide Details', 'विवरण छुपाएं')) : (portalText(lang, 'View Details', 'विवरण देखें'))}
                    </button>
                  </div>
                  {expandedDischargeId === d.dischargeId && (
                    <div className="portal-discharge-details">
                      {d.conditionAtDischarge && <div><b>{portalText(lang, 'Condition at discharge', 'डिस्चार्ज के समय स्थिति')}:</b> {d.conditionAtDischarge}</div>}
                      {d.treatmentsSummary && <div><b>{portalText(lang, 'Treatments summary', 'उपचार सारांश')}:</b> {d.treatmentsSummary}</div>}
                      {d.medicationInstructions && <div><b>{portalText(lang, 'Medication instructions', 'दवा निर्देश')}:</b> {d.medicationInstructions}</div>}
                      {d.followUpRecommendations && <div><b>{portalText(lang, 'Follow-up instructions', 'फॉलो-अप निर्देश')}:</b> {d.followUpRecommendations}</div>}
                      {d.dischargeInstructions && <div><b>{portalText(lang, 'Discharge instructions', 'डिस्चार्ज निर्देश')}:</b> {d.dischargeInstructions}</div>}
                    </div>
                  )}
                </article>
              ))}
              {myAdmissions.filter((a) => !myDischarges.some((d) => d.admission?.admissionId === a.admissionId)).map((a) => (
                <article className="portal-ticket" key={a.admissionId}>
                  <div className="portal-card-head">
                    <strong>{a.admissionId}</strong>
                    <span className="portal-badge">{formatLifecycleStatus(a.status, lang)}</span>
                  </div>
                  <span>{formatPortalDate(a.admissionDate || a.createdAt)} · {translate(lang, a.preferredCategory)}</span>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {token && step === 'revisit' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.revisit}</h2>
          {!eligibility ? (
            <p role="status">{t.loading}</p>
          ) : (eligibility.consultations || []).length > 0 ? (
            <>
              <p className="portal-hint-muted">
                {portalText(lang, 'Select a completed consultation for revisit within', 'निःशुल्क रीविज़िट अवधि के भीतर परामर्श चुनें:')} {eligibility.freePeriodDays} {portalText(lang, 'days', 'दिन')}
              </p>
              <div className="portal-revisit-list">
                {eligibility.consultations.map((c) => {
                  const isSelected = selectedConsultation?.appointmentId === c.appointmentId
                  return (
                    <article className={`portal-revisit-card ${isSelected ? 'selected' : ''}`} key={c.appointmentId}>
                      <div className="portal-revisit-card-top">
                        {c.doctorPhoto ? <img src={c.doctorPhoto} alt={c.doctor} className="portal-doc-avatar" /> : <span className="doctor-placeholder"><User size={22} /></span>}
                        <div className="portal-revisit-card-info">
                          <strong>{c.doctor}</strong>
                          <small>{c.department}{c.specialization ? ` · ${c.specialization}` : ''}</small>
                          <small>{c.appointmentId} · {formatPortalDate(c.date)}</small>
                        </div>
                        <span className={`portal-badge ${c.eligible ? 'is-teal' : ''}`}>
                          {c.eligible ? t.free : formatAmount(c.applicableFee)}
                        </span>
                      </div>
                      {c.diagnosis && <p className="portal-revisit-note"><b>{portalText(lang, 'Summary', 'निदान')}:</b> {c.diagnosis}{c.treatmentDetails ? ` — ${c.treatmentDetails}` : ''}</p>}
                      {(c.followUpDate || c.followUpInstructions) && (
                        <p className="portal-revisit-note"><b>{portalText(lang, 'Follow-up', 'फॉलो-अप')}:</b> {c.followUpDate ? `${formatPortalDate(c.followUpDate)} ` : ''}{c.followUpInstructions}</p>
                      )}
                      <div className="portal-card-actions">
                        <button
                          type="button"
                          className={isSelected ? 'portal-cta' : 'portal-btn-outline'}
                          onClick={() => {
                            setSelectedConsultation(c)
                            const matched = doctors.find((d) => d.doctorId === c.doctorId)
                            setDoctor(c.doctorAvailable && matched ? matched : null)
                            setSlot('')
                          }}
                        >
                          {isSelected ? (portalText(lang, 'Selected', 'चयनित')) : (portalText(lang, 'Book Revisit', 'रीविज़िट बुक करें'))}
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>

              {selectedConsultation && (
                <div className="portal-ticket portal-revisit-booking-box">
                  <strong>{portalText(lang, 'Selected Consultation', 'चयनित परामर्श')}: {selectedConsultation.appointmentId}</strong>
                  <span>{selectedConsultation.doctor} · {formatPortalDate(selectedConsultation.date)}</span>
                  <span>{portalText(lang, 'Applicable revisit fee', 'लागू शुल्क')}: <b>{eligibility.eligible ? t.free : formatAmount(eligibility.applicableFee)}</b></span>
                  {!selectedConsultation.doctorAvailable && (
                    <p className="portal-message">
                      {portalText(lang, 'The original doctor is currently unavailable. Please select an available alternative doctor below.', 'मूल डॉक्टर वर्तमान में उपलब्ध नहीं हैं। कृपया नीचे उपलब्ध वैकल्पिक डॉक्टर चुनें।')}
                    </p>
                  )}
                  <label>{t.chooseDoctor}
                    <select value={doctor?.doctorId || ''} onChange={(e) => { const found = doctors.find((d) => d.doctorId === e.target.value); setDoctor(found || null); setSlot('') }}>
                      <option value="">{t.chooseDoctor}</option>
                      {doctors.map((d) => <option key={d.doctorId} value={d.doctorId}>{d.fullName} · {d.specialization}</option>)}
                    </select>
                  </label>
                  <label>{t.choose}<input type="date" min={today} max={portalLastDate} value={date} onChange={(e) => { setDate(e.target.value); setSlot('') }} /></label>
                  <label>{portalText(lang, 'Reason for revisit', 'पुनः परामर्श का कारण')}
                    <input maxLength={500} placeholder={portalText(lang, 'Enter symptoms or follow-up reason', 'लक्षण या फॉलो-अप विवरण लिखें')} value={revisitReason} onChange={(e) => setRevisitReason(e.target.value)} />
                  </label>
                  {doctor && date && (
                    <>
                      <h3>{t.slots}</h3>
                      <div className="portal-slots">
                        {slots.map((s) => <button type="button" className={slot === s ? 'selected' : ''} key={s} onClick={() => setSlot(s)}>{s}</button>)}
                        {!slots.length && <p>{t.noSlots}</p>}
                      </div>
                    </>
                  )}
                  {message && <p className="portal-message">{message}</p>}
                  <button className="portal-cta" disabled={busy || !doctor || !slot} onClick={bookRevisit}>{busy ? t.loading : t.confirm}</button>
                </div>
              )}
            </>
          ) : (
            <div className="portal-ticket">
              <p>{t.noHistory}</p>
              <div className="portal-card-actions">
                <button type="button" className="portal-cta" onClick={() => openService('doctors')}>{t.bookAppointment}</button>
                <button type="button" className="portal-btn-outline" onClick={() => setStep('my-care')}>{t.requests}</button>
              </div>
            </div>
          )}

          {myRevisits.length > 0 && (
            <div className="portal-discharge-history">
              <h3>{portalText(lang, 'Previous Revisit Appointments', 'पिछली रीविज़िट बुकिंग')}</h3>
              {myRevisits.map((r) => (
                <article className="portal-ticket" key={r.revisitId}>
                  <div className="portal-card-head">
                    <strong>{r.revisitId} ({r.appointmentId})</strong>
                    <span className="portal-badge is-teal">{formatLifecycleStatus(r.status, lang)}</span>
                  </div>
                  <span>{r.doctor} · {formatPortalDate(r.appointmentDate)} {r.slotStart || ''}</span>
                  <span>{t.charge}: {r.applicableFee === 0 ? t.free : formatAmount(r.applicableFee)} · {t.paymentStatus}: {translate(lang, r.paymentStatus)}</span>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {token && step === 'payments' && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.paymentHistory}</h2>
          {portalGatewayStatus && !portalGatewayStatus.enabled && (
            <p className="portal-message" role="status" data-testid="portal-gateway-disabled-notice">
              {portalGatewayStatus.message || 'Online payments are currently disabled for this hospital. Please pay at the hospital counter.'}
            </p>
          )}
          {hospital?.paymentMode !== 'live' && (!portalGatewayStatus || portalGatewayStatus.enabled) && (
            <p className="portal-message">
              {portalText(lang, 'Test Mode: Razorpay sandbox checkout is active. No real money will be charged.', 'टेस्ट मोड: कोई वास्तविक धनराशि नहीं काटी जाएगी।')}
            </p>
          )}
          {message && <p className="portal-message">{message}</p>}
          {myPayments.length ? myPayments.map((p) => (
            <article className="portal-ticket" key={p.paymentId}>
              <strong>{p.description}</strong>
              <span>{p.paymentId} · {formatAmount(p.amountPaise / 100)}</span>
              <span>{t.paymentStatus}: {translate(lang, p.status)}</span>
              {p.invoice && <button className="portal-receipt-link" onClick={() => downloadReceipt(p.invoice._id)}><Download size={13} /> {t.receipt} ({p.invoice.invoiceNumber})</button>}
              {['pending', 'failed'].includes(p.status) && (!portalGatewayStatus || portalGatewayStatus.enabled) && <button className="portal-receipt-link" onClick={() => startPayment(p.serviceType, p.serviceReference)}><CreditCard size={13} /> {t.retryPayment}</button>}
            </article>
          )) : <p>{t.noResults}</p>}
        </section>
      )}

      {token && (step === 'profile' || step === 'communications') && (
        <section className="portal-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.patient}</h2>
          {dashboard.patient && (
            <div className="portal-ticket">
              <strong>{dashboard.patient.fullName}</strong>
              <span>{t.patientId}: <b>{dashboard.patient.patientId}</b></span>
              <span>{t.mobile}: {dashboard.patient.mobile}</span>
              <span>{dashboard.patient.age != null ? `${t.age}: ${dashboard.patient.age}` : ''} · {translate(lang, dashboard.patient.gender || '')}</span>
            </div>
          )}
          <h3>{t.communicationPreferences}</h3>
          <p>{t.communicationPreferencesHelp}</p>
          {communicationsLoading ? <p className="portal-message" role="status">{t.loadingPreferences}</p> : communicationsFeedback?.reason === 'load' ? <p className="portal-message" role="alert">{t.preferencesLoadFailed}</p> : (
            <>
              <div style={{ marginBottom: 14 }}>
                <PushNotificationsControl mode="patient" slug={slug} authHeaders={{ Authorization: `Bearer ${token}` }} lang={lang} />
              </div>
              <form className="portal-form portal-communications-form" onSubmit={saveNotificationPreferences}>
                <label className="portal-consent-row"><input type="checkbox" checked={Boolean(notificationPrefs.email)} onChange={(e) => setNotificationPrefs({ ...notificationPrefs, email: e.target.checked })} />{portalText(lang, 'Email notifications', 'ईमेल सूचनाएं')}</label>
                <label className="portal-consent-row"><input type="checkbox" checked={Boolean(notificationPrefs.whatsapp)} onChange={(e) => setNotificationPrefs({ ...notificationPrefs, whatsapp: e.target.checked, whatsappOptOut: e.target.checked ? false : notificationPrefs.whatsappOptOut })} />{t.whatsappNotifications}</label>
                <label className="portal-consent-row"><input type="checkbox" checked={Boolean(notificationPrefs.whatsappOptOut)} onChange={(e) => setNotificationPrefs({ ...notificationPrefs, whatsappOptOut: e.target.checked, whatsapp: e.target.checked ? false : notificationPrefs.whatsapp })} />{portalText(lang, 'Opt out of WhatsApp messages', 'WhatsApp संदेशों से ऑप्ट-आउट करें')}</label>
                <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 8 }}>
                  <label>{portalText(lang, 'Country code', 'देश कोड')}<input value={notificationPrefs.whatsappCountryCode || '+91'} maxLength={8} onChange={(e) => setNotificationPrefs({ ...notificationPrefs, whatsappCountryCode: e.target.value })} placeholder="+91" /></label>
                  <label>{portalText(lang, 'WhatsApp number (optional)', 'WhatsApp नंबर (वैकल्पिक)')}<input type="tel" value={notificationPrefs.whatsappNumber || ''} maxLength={24} onChange={(e) => setNotificationPrefs({ ...notificationPrefs, whatsappNumber: e.target.value })} placeholder={portalText(lang, 'Same as registered mobile', 'पंजीकृत मोबाइल जैसा')} /></label>
                </div>
                <label>{t.language}<select value={notificationPrefs.language || 'en'} onChange={(e) => setNotificationPrefs({ ...notificationPrefs, language: e.target.value })}><option value="en">{t.english}</option><option value="hi">{t.hindi}</option></select></label>
                <h3>{t.optionalCategories}</h3>
                {Object.entries({ appointments: t.appointmentUpdates, tests: t.testUpdates, admission: t.admissionUpdates, discharge: t.dischargeUpdates, payments: t.paymentUpdates, revisits: t.revisitUpdates }).map(([key, label]) => (
                  <label className="portal-consent-row" key={key}><input type="checkbox" checked={Boolean(notificationPrefs.categories?.[key])} onChange={(e) => setNotificationPrefs({ ...notificationPrefs, categories: { ...notificationPrefs.categories, [key]: e.target.checked } })} />{label}</label>
                ))}
                {communicationsFeedback && <p className="portal-message" role={communicationsFeedback.type === 'error' ? 'alert' : 'status'}>{communicationsFeedback.reason === 'save' ? (communicationsFeedback.type === 'error' ? t.preferencesSaveFailed : t.preferencesSaved) : ''}</p>}
                <button className="portal-cta" disabled={preferencesSaving}>{preferencesSaving ? t.savingPreferences : t.savePreferences}</button>
              </form>
              <h3>{t.notificationHistory}</h3>
              {notificationHistory.length ? (
                <div className="portal-communications-history">
                  {notificationHistory.map((item) => <p className="portal-history-row" key={item._id}>{notificationHistoryLabel(item.eventType, lang)} | {notificationHistoryLabel(item.channel, lang, true, t)} | {notificationHistoryLabel(item.status, lang)}</p>)}
                </div>
              ) : <p>{t.noNotifications}</p>}
            </>
          )}
        </section>
      )}

      {token && step === 'my-care' && (
        <section className="portal-flow portal-care-flow">
          <button className="portal-back" onClick={() => setStep('home')}><ArrowLeft size={16} />{t.services}</button>
          <h2>{t.requests}</h2>
          {!onlinePaymentsAllowed && (
            <p className="portal-message" role="status" data-testid="portal-gateway-disabled-notice">{gatewayBlockedNotice}</p>
          )}
          {message && <p className="portal-message">{message}</p>}

          <div className="portal-care-group">
            <div className="portal-care-group-head">
              <h3>{t.appointments}</h3>
              <span className="portal-care-count">{myAppointments.length}</span>
            </div>
            {myAppointments.length ? myAppointments.map((a) => {
              const payment = myPayments.find((p) => p.serviceType === 'appointment' && String(p.serviceReference) === String(a._id))
              return (
                <article className="portal-ticket" key={a.appointmentId}>
                  <strong>{a.doctor?.fullName} · {a.doctor?.specialization}</strong>
                  <span>{a.department?.name} · {formatPortalDate(a.appointmentDate)} · {a.slotStart}</span>
                  <span>{t.patientId}: {patientId}</span>
                  <span>{t.appointmentId}: {a.appointmentId} · {t.token}: {a.tokenNumber}</span>
                  <span>{t.consultationFee}: {formatAmount(a.doctor?.consultationFees)}</span>
                  <span>{t.bookingStatus}: {translate(lang, a.bookingStatus)} · {t.paymentStatus}: {translate(lang, payment?.status || a.paymentStatus)}</span>
                  {a.queueStatus && <span>{portalText(lang, 'Queue', 'कतार स्थिति')}: {translate(lang, a.queueStatus)}</span>}
                  {a.diagnosis && <span>{portalText(lang, 'Diagnosis', 'निदान')}: {a.diagnosis}</span>}
                  {a.followUpDate && <span>{portalText(lang, 'Follow-up', 'अगली विज़िट')}: {formatPortalDate(a.followUpDate)}</span>}
                  {a.followUpInstructions && <span>{portalText(lang, 'Instructions', 'निर्देश')}: {a.followUpInstructions}</span>}
                  {Array.isArray(a.recommendedTests) && a.recommendedTests.length > 0 && (
                    <span>{portalText(lang, 'Recommended tests', 'सुझाए गए टेस्ट')}: {a.recommendedTests.join(', ')}</span>
                  )}
                  {a.admissionRecommended && (
                    <span>{portalText(lang, 'Admission recommended', 'भर्ती अनुशंसा')}{a.admissionRecommendationRef ? ` (${a.admissionRecommendationRef})` : ''}</span>
                  )}
                  {payment?.invoice && <button className="portal-receipt-link" onClick={() => downloadReceipt(payment.invoice._id)}><Download size={13} />{t.receipt}</button>}
                  {a.bookingStatus !== 'cancelled' && a.paymentStatus !== 'paid' && payment?.status !== 'authorized' && onlinePaymentsAllowed && (
                    <button className="portal-receipt-link" disabled={busy} onClick={() => startPayment('appointment', a.appointmentId)}>
                      <CreditCard size={13} />{payment?.status === 'failed' ? t.retryPayment : t.payConsultation}
                    </button>
                  )}
                  {['pending', 'confirmed'].includes(a.bookingStatus) && <button className="portal-receipt-link" disabled={busy} onClick={() => cancel(a.appointmentId)}>{t.cancel}</button>}
                </article>
              )
            }) : <p className="portal-care-empty">{t.noAppointments}</p>}
          </div>

          <div className="portal-care-group">
            <div className="portal-care-group-head">
              <h3>{portalText(lang, 'Prescriptions', 'प्रिस्क्रिप्शन')}</h3>
              <span className="portal-care-count">{myPrescriptions.length}</span>
            </div>
            {myPrescriptions.length ? myPrescriptions.map((rx) => (
              <article className="portal-ticket" key={rx._id}>
                <strong>{rx.consultationReference || (portalText(lang, 'Consultation Prescription', 'परामर्श प्रिस्क्रिप्शन'))} · {rx.doctor?.fullName || ''}</strong>
                <span>{formatPortalDate(rx.finalizedAt || rx.createdAt)} · {lang === 'hi' ? `संस्करण ${rx.revisionNumber || 1}` : `Rev ${rx.revisionNumber || 1}`}</span>
                {(rx.items || []).map((it, idx) => (
                  <span key={idx}>
                    {it.medicineName}{it.strength ? ` (${it.strength})` : ''} · {it.dosage}{it.frequency ? ` · ${it.frequency}` : ''}{it.duration ? ` · ${it.duration}` : ''} ({portalText(lang, 'Qty', 'मात्रा')}: {it.quantity}{it.remainingQuantity !== undefined ? ` · ${portalText(lang, 'Remaining', 'शेष')}: ${it.remainingQuantity}` : ''}){it.instructions ? ` — ${it.instructions}` : ''}
                  </span>
                ))}
                {(rx.dispensings || []).map((d) => {
                  const payment = myPayments.find((p) => p.serviceType === 'pharmacy_sale' && String(p.serviceReference) === String(d._id))
                  return (
                    <div key={d._id} style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid #e2e8f0', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span>{d.receiptNumber} · {formatAmount(d.totalAmount)} · {translate(lang, payment?.status || d.paymentStatus || 'pending')}</span>
                      {payment?.invoice && <button className="portal-receipt-link" onClick={() => downloadReceipt(payment.invoice._id)}><Download size={13} />{t.receipt}</button>}
                      {d.paymentStatus !== 'paid' && payment?.status !== 'authorized' && onlinePaymentsAllowed && (
                        <button className="portal-receipt-link" disabled={busy} onClick={() => startPayment('pharmacy_sale', d.receiptNumber)}>
                          <CreditCard size={13} />{portalText(lang, 'Pay pharmacy bill', 'बिल भुगतान करें')}
                        </button>
                      )}
                    </div>
                  )
                })}
              </article>
            )) : <p className="portal-care-empty">{portalText(lang, 'No finalized prescriptions available yet.', 'कोई अंतिम प्रिस्क्रिप्शन उपलब्ध नहीं है।')}</p>}
          </div>

          <div className="portal-care-group">
            <div className="portal-care-group-head">
              <h3>{t.tests}</h3>
              <span className="portal-care-count">{myTestBookings.length}</span>
            </div>
            {myTestBookings.length ? myTestBookings.map((b) => {
              const payment = myPayments.find((p) => p.serviceType === 'test_booking' && String(p.serviceReference) === String(b._id))
              return (
                <article className="portal-ticket" key={b.bookingId}>
                  <strong>{t.testBookingId}: {b.bookingId}{b.sampleId ? ` · ${b.sampleId}` : ''}</strong>
                  <span>{b.items.map((i) => i.name).join(' · ')}</span>
                  {b.items.some((i) => i.preparationInstructions) && (
                    <span>{portalText(lang, 'Preparation', 'तैयारी निर्देश')}: {b.items.map((i) => i.preparationInstructions).filter(Boolean).join('; ')}</span>
                  )}
                  <span>{formatPortalDate(b.preferredDate)} · {b.slotStart}</span>
                  <span>{t.testFees}: {formatAmount(b.totalAmount)}</span>
                  <span>{t.testStatus}: {formatTestBookingStatus(b.bookingStatus, lang)} · {t.paymentStatus}: {translate(lang, payment?.status || b.paymentStatus)}</span>
                  {payment?.invoice && <button className="portal-receipt-link" onClick={() => downloadReceipt(payment.invoice._id)}><Download size={13} />{t.receipt}</button>}
                  {b.bookingStatus !== 'cancelled' && b.paymentStatus !== 'paid' && payment?.status !== 'authorized' && onlinePaymentsAllowed && (
                    <button className="portal-receipt-link" disabled={busy} onClick={() => startPayment('test_booking', b.bookingId)}>
                      <CreditCard size={13} />{payment?.status === 'failed' ? t.retryPayment : t.payTests}
                    </button>
                  )}
                  {b.reportAvailable && <button className="portal-receipt-link" onClick={() => downloadTestReport(b.bookingId)}><Download size={13} />{t.reportDownload}</button>}
                </article>
              )
            }) : <p className="portal-care-empty">{t.noTestBookings}</p>}
          </div>

          <div className="portal-care-group">
            <div className="portal-care-group-head">
              <h3>{t.revisit}</h3>
              <span className="portal-care-count">{myRevisits.length}</span>
            </div>
            {myRevisits.length ? myRevisits.map((r) => (
              <article className="portal-ticket" key={r.revisitId}>
                <strong>{t.revisitBooking}: {r.revisitId} · {r.appointmentId}</strong>
                <span>{r.doctor} · {formatPortalDate(r.appointmentDate, true)} · {r.slotStart}</span>
                <span>{t.lastVisit}: {r.originalDoctor} · {formatPortalDate(r.originalVisitDate)}</span>
                <span>{t.charge}: {formatAmount(r.applicableFee)} · {t.status}: {formatLifecycleStatus(r.status, lang)}</span>
                <span>{t.paymentStatus}: {formatPortalPaymentStatus(r.paymentStatus, lang)}</span>
                {r.receipt && <button className="portal-receipt-link" onClick={() => downloadReceipt(r.receipt._id)}><Download size={13} />{t.receipt}</button>}
                {Number(r.applicableFee) > 0 && ['pending', 'failed', 'authorized'].includes(r.paymentStatus) && onlinePaymentsAllowed && (
                  <button className="portal-receipt-link" disabled={busy || r.paymentStatus === 'authorized'} onClick={() => startPayment('revisit', r.revisitId)}>
                    <CreditCard size={13} />{r.paymentStatus === 'failed' ? t.retryPayment : t.charge}
                  </button>
                )}
              </article>
            )) : <p className="portal-care-empty">{t.noResults}</p>}
          </div>

          <div className="portal-care-group">
            <div className="portal-care-group-head">
              <h3>{t.admission}</h3>
              <span className="portal-care-count">{myAdmissions.length}</span>
            </div>
            {myAdmissions.length ? myAdmissions.map((a) => (
              <article className="portal-ticket" key={a.admissionId}>
                <strong>{t.admissionRequest}: {a.admissionId}</strong>
                <span>{t.roomCategory}: {translate(lang, ({ general_ward: 'General Ward', private_room: 'Private Room', vip_room: 'VIP Room', icu: 'ICU' })[a.preferredCategory] || a.preferredCategory)} · {t.status}: {formatLifecycleStatus(a.status, lang)}</span>
                {a.bed?.bedNumber && <span>{portalText(lang, 'Allocated bed', 'आवंटित बिस्तर')}: {a.bed.bedNumber}</span>}
                <span>{portalText(lang, 'Approval', 'स्वीकृति')}: {a.requiresDoctorApproval && !a.doctorApprovedAt ? (portalText(lang, 'Clinical approval pending', 'चिकित्सकीय स्वीकृति लंबित')) : formatLifecycleStatus(a.status, lang)}</span>
                <span>{t.paymentStatus}: {translate(lang, a.paymentStatus || 'pending')}</span>
                {a.receipt && <button className="portal-receipt-link" onClick={() => downloadReceipt(a.receipt._id)}><Download size={13} />{t.receipt}</button>}
                {a.status === 'requested' && a.paymentAvailable && a.paymentStatus !== 'paid' && onlinePaymentsAllowed && (
                  <button className="portal-receipt-link" disabled={busy} onClick={() => startPayment('admission', a.admissionId)}>
                    <CreditCard size={13} />{a.paymentStatus === 'failed' || a.paymentStatus === 'cancelled' ? t.retryPayment : (portalText(lang, 'Pay admission advance', 'भर्ती अग्रिम भुगतान'))}
                  </button>
                )}
                {['requested', 'under_review'].includes(a.status) && a.paymentStatus !== 'paid' && <button className="portal-receipt-link" disabled={busy} onClick={() => cancelAdmission(a.admissionId)}>{t.cancel}</button>}
              </article>
            )) : <p className="portal-care-empty">{t.noResults}</p>}
          </div>

          {activeDischargeBilling?.billing && (
            <div className="portal-care-group">
              <article className="portal-ticket" style={{ margin: 0 }}>
                <strong>{portalText(lang, 'Active admission billing', 'वर्तमान भर्ती का बिल')} · {activeDischargeBilling.admissionId}</strong>
                <div className="portal-discharge-bill">
                  <span>{portalText(lang, 'Room charges', 'कमरा शुल्क')}: {formatAmount(activeDischargeBilling.billing.roomCharges)}</span>
                  <span>{portalText(lang, 'Test charges', 'जाँच शुल्क')}: {formatAmount(activeDischargeBilling.billing.testCharges)}</span>
                  <span>{portalText(lang, 'Consultation charges', 'परामर्श शुल्क')}: {formatAmount(activeDischargeBilling.billing.consultationCharges)}</span>
                  <span>{portalText(lang, 'Adjustments', 'छूट / समायोजन')}: -{formatAmount(activeDischargeBilling.billing.discounts)}</span>
                  <strong>{t.total}: {formatAmount(activeDischargeBilling.billing.totalAmount)}</strong>
                  <span>{portalText(lang, 'Verified deposits', 'सत्यापित भुगतान')}: {formatAmount(activeDischargeBilling.billing.amountPaid)}</span>
                  <strong>{t.outstanding}: {formatAmount(activeDischargeBilling.billing.pendingAmount)}</strong>
                </div>
                {activeDischargeBilling.verifiedPayments?.map((payment) => (
                  <span key={payment.paymentId}>
                    {payment.paymentId} · {formatAmount(payment.amountPaise / 100)}
                    {payment.receipt && <button className="portal-receipt-link" onClick={() => downloadReceipt(payment.receipt)}>{t.receipt}</button>}
                  </span>
                ))}
              </article>
            </div>
          )}

          <div className="portal-care-group">
            <div className="portal-care-group-head">
              <h3>{t.discharge}</h3>
              <span className="portal-care-count">{myDischarges.length}</span>
            </div>
            {myDischarges.length ? myDischarges.map((d) => (
              <article className="portal-ticket" key={d.dischargeId}>
                <strong>{t.discharge}: {d.dischargeId} · {d.admission?.admissionId}</strong>
                <span>{portalText(lang, 'Clinical clearance', 'चिकित्सकीय स्वीकृति')}: {formatLifecycleStatus(d.doctorApproval, lang)} · {portalText(lang, 'Discharge status', 'डिस्चार्ज स्थिति')}: {formatLifecycleStatus(d.status, lang)}</span>
                <span>{t.paymentStatus}: {formatPortalPaymentStatus(d.billing?.paymentStatus, lang)}</span>
                <div className="portal-discharge-bill">
                  <span>{portalText(lang, 'Room charges', 'कमरा शुल्क')}: {formatAmount(d.billing?.roomCharges || 0)}</span>
                  <span>{portalText(lang, 'Test charges', 'जाँच शुल्क')}: {formatAmount(d.billing?.testCharges || 0)}</span>
                  <span>{portalText(lang, 'Consultation charges', 'परामर्श शुल्क')}: {formatAmount(d.billing?.consultationCharges || 0)}</span>
                  <span>{portalText(lang, 'Other charges', 'अन्य शुल्क')}: {formatAmount(d.billing?.otherCharges || 0)}</span>
                  <span>{portalText(lang, 'Adjustments', 'छूट / समायोजन')}: -{formatAmount(d.billing?.discounts || 0)}</span>
                  <strong>{t.total}: {formatAmount(d.billing?.totalAmount || 0)}</strong>
                  <span>{portalText(lang, 'Verified payments', 'सत्यापित भुगतान')}: {formatAmount(d.billing?.amountPaid || 0)}</span>
                  <strong>{t.outstanding}: {formatAmount(d.billing?.pendingAmount || 0)}</strong>
                </div>
                {d.verifiedPayments?.map((payment) => (
                  <span key={payment.paymentId}>
                    {payment.serviceType}: {formatAmount(payment.amountPaise / 100)}
                    {payment.receipt && <button className="portal-receipt-link" onClick={() => downloadReceipt(payment.receipt)}>{t.receipt}</button>}
                  </span>
                ))}
                {d.receipt && <button className="portal-receipt-link" onClick={() => downloadReceipt(d.receipt._id)}><Download size={13} />{t.receipt} {d.receipt.invoiceNumber}</button>}
                {d.summaryAvailable && <button className="portal-receipt-link" onClick={() => downloadDischargeSummary(d.dischargeId)}><Download size={13} />{portalText(lang, 'Discharge summary', 'डिस्चार्ज सारांश')}</button>}
                {Number(d.billing?.pendingAmount) > 0 && ['requested', 'approved'].includes(d.status) && onlinePaymentsAllowed && (
                  <button className="portal-receipt-link" onClick={() => startPayment('discharge', d.dischargeId)}>
                    <CreditCard size={13} />{t.payOutstanding || 'Pay outstanding bill'}
                  </button>
                )}
              </article>
            )) : <p className="portal-care-empty">{t.noResults}</p>}
          </div>
        </section>
      )}

      {token && step === 'lifecycle-done' && lifecycleResult && (
        <section className="portal-flow portal-confirm">
          <span className="portal-confirm-icon">✓</span>
          <h2>{t.requestSent}</h2>
          <div className="portal-ticket">
            {lifecycleResult.bookingId && <strong>{t.testBookingId}: {lifecycleResult.bookingId}</strong>}
            {lifecycleResult.admissionId && <strong>{portalText(lang, 'Admission', 'भर्ती')}: {lifecycleResult.admissionId}</strong>}
            {lifecycleResult.admissionId && <span>{t.status}: {formatLifecycleStatus(lifecycleResult.status, lang)}{lifecycleResult.requiresDoctorApproval ? ' · ' + (portalText(lang, 'Clinical approval required', 'चिकित्सकीय स्वीकृति आवश्यक')) : ''}</span>}
            {lifecycleResult.estimatedChargesPaise > 0 && <span>{portalText(lang, 'Estimated daily charge', 'अनुमानित दैनिक शुल्क')}: {formatAmount(lifecycleResult.estimatedChargesPaise / 100)}</span>}
            {lifecycleResult.revisitId && (
              <>
                <strong>Revisit: {lifecycleResult.revisitId}</strong>
                {lifecycleResult.appointmentId && <strong>{t.appointmentId}: {lifecycleResult.appointmentId} · {t.token}: {lifecycleResult.tokenNumber}</strong>}
                <span>{formatPortalDate(date)} · {slot}</span>
                <span>{t.status}: {lifecycleResult.eligible ? t.free : t.charge} · {t.paymentStatus}: {translate(lang, lifecycleResult.paymentStatus)}</span>
              </>
            )}
            {lifecycleResult.dischargeId && <strong>Discharge: {lifecycleResult.dischargeId}</strong>}
            {lifecycleResult.totalAmount !== undefined && <strong>{t.total}: {formatAmount(lifecycleResult.totalAmount)}</strong>}
            {lifecycleResult.applicableFee !== undefined && <strong>{t.charge}: {formatAmount(lifecycleResult.applicableFee)}</strong>}
            <span>{lifecycleResult.bookingId ? `${t.testStatus}: ${formatTestBookingStatus(lifecycleResult.bookingStatus, lang)} · ${t.paymentStatus}: ${translate(lang, lifecycleResult.paymentStatus)}` : t.paymentPending}</span>
          </div>
          {!onlinePaymentsAllowed && <p className="portal-message" role="status">{gatewayBlockedNotice}</p>}
          {message && <p className="portal-message">{message}</p>}
          {lifecycleResult.bookingId && paymentResult?.status !== 'captured' && onlinePaymentsAllowed && <button className="portal-cta" disabled={busy} onClick={() => startPayment('test_booking', lifecycleResult.bookingId)}><CreditCard size={16} /> {t.payTests}</button>}
          {lifecycleResult.admissionId && lifecycleResult.paymentAvailable && paymentResult?.status !== 'captured' && onlinePaymentsAllowed && <button className="portal-cta" disabled={busy} onClick={() => startPayment('admission', lifecycleResult.admissionId)}><CreditCard size={16} /> {portalText(lang, 'Pay admission advance', 'भर्ती का अग्रिम भुगतान करें')}</button>}
          {lifecycleResult.revisitId && Number(lifecycleResult.applicableFee) > 0 && paymentResult?.status !== 'captured' && onlinePaymentsAllowed && <button className="portal-cta" disabled={busy} onClick={() => startPayment('revisit', lifecycleResult.revisitId)}><CreditCard size={16} /> Pay revisit fee</button>}
          {paymentResult && (
            <div className={`portal-payment-state ${paymentResult.status}`}>
              {t.paymentStatus}: {translate(lang, paymentResult.status)}
              {paymentResult.invoice && <button onClick={() => downloadReceipt(paymentResult.invoice._id)}>{t.receipt}</button>}
            </div>
          )}
          <button className="portal-cta" onClick={() => setStep('my-care')}>{t.requests}</button>
          <button className="portal-back" onClick={() => setStep('home')}>{t.services}</button>
        </section>
      )}

      {token && step === 'test-confirm' && (
        <section className="portal-flow portal-confirm">
          <button className="portal-back" onClick={() => setStep('tests')}><ArrowLeft size={16} />{t.tests}</button>
          <h2>{t.confirm}</h2>
          <div className="portal-ticket">
            {selectedTestDetails.map((test) => <span key={test.code}>{test.name} · {formatAmount(test.price)}</span>)}
            <strong>{formatPortalDate(date)} · {slot}</strong>
            <strong>{t.total}: {formatAmount(selectedTestDetails.reduce((sum, test) => sum + Number(test.price), 0))}</strong>
            <span>{t.paymentPending}</span>
          </div>
          {message && <p className="portal-message">{message}</p>}
          <button className="portal-cta" disabled={busy} onClick={bookTests}>{busy ? t.loading : t.confirm}</button>
        </section>
      )}

      {token && step === 'confirm' && doctor && (
        <section className="portal-flow portal-confirm">
          <button className="portal-back" onClick={() => setStep('schedule')}><ArrowLeft size={16} />{t.slots}</button>
          <h2>{t.confirm}</h2>
          <div className="portal-ticket">
            <strong>{t.appointmentSummary}</strong>
            <span>{doctor.fullName} · {doctor.specialization} · {doctor.qualification}</span>
            <span>{formatPortalDate(date)} · {slot}</span>
            <strong>{t.consultationFee}: {formatAmount(doctor.consultationFees)}</strong>
          </div>
          {message && <p className="portal-message">{message}</p>}
          <button className="portal-cta" disabled={busy} onClick={book}>{busy ? t.loading : t.confirm}</button>
        </section>
      )}

      {token && step === 'done' && confirmation && (
        <section className="portal-flow portal-confirm">
          <span className="portal-confirm-icon">✓</span>
          <h2>{t.done}</h2>
          <div className="portal-ticket">
            <b>{confirmation.doctorName}</b>
            <span>{confirmation.departmentName}</span>
            <span>{confirmation.date} · {confirmation.time}</span>
            {patientId && <strong>{t.patientId}: {patientId}</strong>}
            <strong>{t.appointmentId}: {confirmation.appointmentId}</strong>
            <strong>{t.token}: {confirmation.tokenNumber}</strong>
            <span>{t.bookingStatus}: {translate(lang, confirmation.status || 'confirmed')}</span>
            <strong>{t.consultationFee}: {formatAmount(doctor?.consultationFees)}</strong>
            <span>{t.paymentStatus}: {translate(lang, paymentResult?.status || 'pending')}</span>
          </div>
          {!onlinePaymentsAllowed && <p className="portal-message" role="status">{gatewayBlockedNotice}</p>}
          {!['captured', 'authorized'].includes(paymentResult?.status) && onlinePaymentsAllowed && (
            <button className="portal-cta" disabled={busy || confirmation.status === 'cancelled'} onClick={() => startPayment('appointment', confirmation.appointmentId)}>
              <CreditCard size={16} /> {paymentResult?.status === 'failed' || paymentResult?.status === 'cancelled' ? t.retryPayment : t.payConsultation}
            </button>
          )}
          {paymentResult && (
            <div className={`portal-payment-state ${paymentResult.status}`}>
              {t.paymentStatus}: {translate(lang, paymentResult.status)}
              {paymentResult.invoice ? <button onClick={() => downloadReceipt(paymentResult.invoice._id)}>{t.receipt}</button> : null}
            </div>
          )}
          <div className="portal-cancel">
            <h3>{t.cancel}</h3>
            <input aria-label={t.cancelId} value={cancelId} onChange={(e) => setCancelId(e.target.value.toUpperCase())} />
            <button onClick={() => cancel()} disabled={busy || !cancelId}>{t.cancel}</button>
            {message && <p className="portal-message">{message}</p>}
          </div>
          <button className="portal-cta" onClick={() => { setStep('home'); setDoctor(null); setDate(''); setSlot(''); setConfirmation(null) }}>{t.services}</button>
        </section>
      )}

      {simCheckout && (
        <div className="portal-sim-scrim" role="dialog" aria-modal="true" aria-label="Test Payment Checkout">
          <div className="portal-sim-modal">
            <span className="portal-eyebrow">RAZORPAY TEST SIMULATION</span>
            <h3>{simCheckout.order.hospitalName}</h3>
            <p>{simCheckout.order.serviceDescription}</p>
            <strong>{formatAmount(simCheckout.order.amount / 100)}</strong>
            <div className="portal-sim-actions">
              <button type="button" className="portal-cta" disabled={busy} onClick={() => runSimulatedOutcome('captured')}>
                {portalText(lang, 'Simulate Payment Success', 'भुगतान सफल करें (Test)')}
              </button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => runSimulatedOutcome('failed')}>
                {portalText(lang, 'Simulate Failure', 'भुगतान विफलता जांचें')}
              </button>
              <button type="button" className="portal-back" disabled={busy} onClick={() => runSimulatedOutcome('cancelled')}>
                {portalText(lang, 'Dismiss / Pay Later', 'रद्द करें / बाद में भुगतान करें')}
              </button>
            </div>
          </div>
        </div>
      )}

      {token && (
        <nav className="portal-bottom-nav" aria-label="Patient navigation">
          <button type="button" className={step === 'home' ? 'active' : ''} onClick={() => setStep('home')}>
            <Home size={19} /><span>{portalText(lang, 'Home', 'होम')}</span>
          </button>
          <button type="button" className={step === 'my-care' ? 'active' : ''} onClick={() => setStep('my-care')}>
            <FolderHeart size={19} /><span>{portalText(lang, 'My Care', 'मेरी देखभाल')}</span>
          </button>
          <button type="button" className={step === 'payments' ? 'active' : ''} onClick={() => setStep('payments')}>
            <CreditCard size={19} /><span>{portalText(lang, 'Payments', 'भुगतान')}</span>
          </button>
          <button type="button" className={step === 'profile' || step === 'communications' ? 'active' : ''} onClick={() => setStep('profile')}>
            <User size={19} /><span>{portalText(lang, 'Profile', 'प्रोफ़ाइल')}</span>
          </button>
        </nav>
      )}
      {logoutConfirmOpen && (
        <div className="portal-sim-scrim" role="dialog" aria-modal="true" aria-labelledby="portal-logout-title">
          <div className="portal-sim-modal">
            <h3 id="portal-logout-title">{portalText(lang, 'Log out of patient portal?', 'पेशेंट पोर्टल से लॉग आउट करें?')}</h3>
            <p>{portalText(lang, 'You will need to sign in again with your Patient ID or email and password to access your care records.', 'अपनी देखभाल और रिकॉर्ड देखने के लिए आपको दोबारा अपने पेशेंट ID या ईमेल और पासवर्ड से साइन इन करना होगा।')}</p>
            <div className="portal-logout-actions">
              <button type="button" className="portal-btn-cancel" onClick={() => setLogoutConfirmOpen(false)}>
                {portalText(lang, 'Cancel', 'रद्द करें')}
              </button>
              <button type="button" className="portal-btn-confirm-logout" onClick={() => { setLogoutConfirmOpen(false); logout() }}>
                <LogOut size={15} /><span>{portalText(lang, 'Log out', 'लॉग आउट करें')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      <footer style={{ maxWidth: 1040, margin: '24px auto 0', padding: '14px 16px 0', borderTop: '1px solid var(--portal-border, #e2e8f0)', display: 'flex', flexWrap: 'wrap', gap: '8px 14px', justifyContent: 'center', fontSize: 12, color: 'var(--portal-text-secondary, #64748b)' }}>
        <span>Careflow HMS</span>
        <a href="/privacy-policy" style={{ color: 'inherit' }}>{portalText(lang, 'Privacy Policy', 'गोपनीयता नीति')}</a>
        <a href="/terms-of-service" style={{ color: 'inherit' }}>{portalText(lang, 'Terms of Service', 'सेवा की शर्तें')}</a>
        <a href="/refund-policy" style={{ color: 'inherit' }}>{portalText(lang, 'Refund Policy', 'रिफंड नीति')}</a>
        <a href="/contact" style={{ color: 'inherit' }}>{portalText(lang, 'Contact & Support', 'संपर्क')}</a>
      </footer>
      <CareflowAiAssistant
        portalSlug={slug}
        portalToken={token}
        language={lang}
        onPortalNavigate={(nextStep) => {
          if (nextStep) setStep(nextStep)
        }}
      />
    </main>
  )
}
