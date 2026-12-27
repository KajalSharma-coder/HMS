import { useCallback, useEffect, useState } from 'react'
import { CalendarDays, Search, RotateCw, ChevronLeft, ChevronRight, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate, formatNumber } from '../../i18n/messages'
import { ALLERGY_STATUSES, VISIT_TYPES } from '../../config/clinicalAndPayment'

const statusLabel = { pending: 'Pending', confirmed: 'Confirmed', cancelled: 'Cancelled', completed: 'Completed', no_show: 'No Show' }
const queueLabel = { waiting: 'Waiting', called: 'Called', in_consultation: 'In Consultation', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No Show' }
const clinicalStatusLabel = { not_started: 'Not Started', draft: 'Draft', finalized: 'Finalized', in_progress: 'In Progress', sample_collected: 'Sample Collected' }

function badgeTone(val) {
  if (['completed', 'confirmed', 'finalized', 'in_consultation'].includes(val)) return 'is-teal'
  if (['pending', 'waiting', 'called', 'draft', 'in_progress'].includes(val)) return 'is-amber'
  if (['cancelled', 'no_show', 'rejected'].includes(val)) return 'is-red'
  return ''
}

const blankClinical = {
  visitType: '',
  medicalCondition: '',
  chiefComplaints: '',
  symptoms: '',
  examinationFindings: '',
  clinicalNotes: '',
  diagnosis: '',
  treatmentDetails: '',
  allergyStatus: 'unknown',
  conditionalDetails: {},
  followUpDate: '',
  followUpInstructions: '',
  recommendedTestsText: '',
  admissionRecommended: false,
  admissionRecommendationReason: '',
  vitals: { bloodPressure: '', pulseRate: '', temperatureC: '', spo2: '', weightKg: '' },
}

export default function AppointmentsPage({
  initialOpenCreate = false,
  initialStatus = '',
  initialQueueStatus = '',
  initialAppointmentId = '',
} = {}) {
  const { user } = useAuth()
  const { config, t } = useCustomization()
  useEffect(() => {
    document.querySelectorAll('.appointments-page .appointment-filters input[type="date"]').forEach((input) => input.setAttribute('aria-label', t('Filter by date')))
  }, [t])

  const timezone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const [todayIso] = useState(() => new Date().toISOString().slice(0, 10))
  const [items, setItems] = useState([])
  const [doctors, setDoctors] = useState([])
  const [departments, setDepartments] = useState([])
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({ search: '', doctor: '', department: '', date: '', status: initialStatus, queueStatus: initialQueueStatus })
  const [selected, setSelected] = useState(null)
  const [page, setPage] = useState(1)
  const [pagination, setPagination] = useState({ pages: 1, total: 0 })
  const [manual, setManual] = useState({ patientId: '', doctorId: '', date: todayIso, slotStart: '', appointmentType: 'scheduled', autoCheckIn: false })
  const [manualOpen, setManualOpen] = useState(Boolean(initialOpenCreate))
  const [manualDept, setManualDept] = useState('')
  const [patientQuery, setPatientQuery] = useState('')
  const [patientResults, setPatientResults] = useState([])
  const [patientSearching, setPatientSearching] = useState(false)
  const [patientMenuOpen, setPatientMenuOpen] = useState(false)
  const [selectedPatient, setSelectedPatient] = useState(null)
  const [slotsData, setSlotsData] = useState(null)
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [submittingManual, setSubmittingManual] = useState(false)
  const [manualError, setManualError] = useState('')
  const [reschedule, setReschedule] = useState({ date: '', slotStart: '' })
  const [rescheduleOpen, setRescheduleOpen] = useState(false)
  const [clinical, setClinical] = useState(blankClinical)
  const [savingClinical, setSavingClinical] = useState(false)
  const [amendOpen, setAmendOpen] = useState(false)
  const [amendReason, setAmendReason] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyData, setHistoryData] = useState(null)
  const [medicines, setMedicines] = useState([])
  const [testCatalog, setTestCatalog] = useState([])
  const [selectedTestCodes, setSelectedTestCodes] = useState([])
  const [orderingTests, setOrderingTests] = useState(false)
  const [admissionCategory, setAdmissionCategory] = useState('general_ward')
  const [admissionCategories, setAdmissionCategories] = useState([
    { key: 'general_ward', label: 'General Ward' },
    { key: 'semi_private', label: 'Semi-Private' },
    { key: 'private_room', label: 'Private Room' },
    { key: 'icu', label: 'ICU' },
  ])
  const [submittingAdmission, setSubmittingAdmission] = useState(false)
  const [rxItems, setRxItems] = useState([{ medicine: '', strength: '', dosage: '', frequency: '', route: 'Oral', duration: '', quantity: 1, instructions: '' }])
  const [savingRx, setSavingRx] = useState(false)
  const [patientPrescriptions, setPatientPrescriptions] = useState([])

  const load = useCallback(async (overrideFilters = null, overridePage = null) => {
    setLoading(true)
    try {
      const activeFilters = overrideFilters || filters
      const activePage = overridePage ?? page
      const params = { ...Object.fromEntries(Object.entries(activeFilters).filter(([, v]) => v)), page: activePage, limit: 20 }
      const [appointmentRes, docRes, deptRes] = await Promise.all([
        api.get('/appointments', { params }),
        user?.role === 'doctor' ? Promise.resolve(null) : api.get('/doctors', { params: { limit: 100 } }),
        user?.role === 'doctor' ? Promise.resolve(null) : api.get('/departments', { params: { limit: 100, status: 'active' } }),
      ])
      setItems(appointmentRes.data.data.appointments)
      setPagination(appointmentRes.data.data.pagination)
      setDoctors(docRes?.data.data.doctors || [])
      setDepartments(deptRes?.data.data.departments || [])
    } catch {
      toast.error(t('Could not load appointments'))
    } finally {
      setLoading(false)
    }
  }, [filters, page, user, t])

  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { load() }, [load])

  useEffect(() => {
    let active = true
    api.get('/admissions/categories')
      .then((res) => {
        const list = res.data?.data?.categories
        if (active && Array.isArray(list) && list.length > 0) {
          setAdmissionCategories(list.filter((c) => c.active !== false).map((c) => ({ key: c.key, label: c.label || c.key })))
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!selected) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setSelected(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  const openAppointmentDetails = useCallback(async (a) => {
    setSelected(a)
    setHistoryOpen(false)
    setHistoryData(null)
    setAmendOpen(false)
    setAmendReason('')
    setRescheduleOpen(false)
    setSelectedTestCodes([])
    setClinical({
      visitType: a.visitType || '',
      medicalCondition: a.medicalCondition || '',
      chiefComplaints: a.chiefComplaints || '',
      symptoms: a.symptoms || '',
      examinationFindings: a.examinationFindings || '',
      clinicalNotes: a.clinicalNotes || '',
      diagnosis: a.diagnosis || '',
      treatmentDetails: a.treatmentDetails || '',
      allergyStatus: a.allergyStatus || 'unknown',
      conditionalDetails: a.conditionalDetails || {},
      followUpDate: a.followUpDate ? String(a.followUpDate).slice(0, 10) : '',
      followUpInstructions: a.followUpInstructions || '',
      recommendedTestsText: (a.recommendedTests || []).join(', '),
      admissionRecommended: Boolean(a.admissionRecommended),
      admissionRecommendationReason: a.admissionRecommendationReason || '',
      vitals: {
        bloodPressure: a.vitals?.bloodPressure || '',
        pulseRate: a.vitals?.pulseRate ?? '',
        temperatureC: a.vitals?.temperatureC ?? '',
        spo2: a.vitals?.spo2 ?? '',
        weightKg: a.vitals?.weightKg ?? '',
      },
    })
    if (user?.role === 'doctor') {
      try {
        const [medRes, rxRes, testsRes] = await Promise.all([
          api.get('/operations/medicines'),
          api.get('/operations/prescriptions', { params: { includeDrafts: 'true' } }),
          api.get('/tests', { params: { status: 'active' } }).catch(() => null),
        ])
        setMedicines(medRes.data.items || medRes.data.data?.medicines || [])
        const allRx = rxRes.data.items || []
        setPatientPrescriptions(allRx.filter((r) => String(r.patient?._id || r.patient) === String(a.patient?._id || a.patient)))
        setTestCatalog(testsRes?.data?.data?.tests || [])
      } catch {
        // Non-blocking lookup
      }
    }
  }, [user?.role])

  useEffect(() => {
    if (!initialAppointmentId) return
    let active = true
    api.get(`/appointments/${initialAppointmentId}`)
      .then((res) => {
        if (active && res.data?.data?.appointment) {
          void openAppointmentDetails(res.data.data.appointment)
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [initialAppointmentId, openAppointmentDetails])

  async function changeStatus(item, status) {
    try {
      await api.patch(`/appointments/${item.appointmentId}/status`, { status })
      toast.success(t(`Appointment marked ${statusLabel[status].toLowerCase()}`))
      setSelected(null)
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not update appointment'))
    }
  }

  async function checkIn(item) {
    try {
      await api.patch(`/appointments/${item.appointmentId}/check-in`)
      toast.success(t('Patient checked in'))
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not check in patient'))
    }
  }

  async function updateQueue(item, queueStatus) {
    try {
      const { data } = await api.patch(`/appointments/${item.appointmentId}/queue-status`, { queueStatus })
      toast.success(t(`Queue updated: ${queueLabel[queueStatus]}`))
      if (selected?.appointmentId === item.appointmentId) setSelected(data.data.appointment)
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not update queue status'))
    }
  }

  useEffect(() => {
    if (!manualOpen || selectedPatient) return undefined
    let active = true
    const timer = setTimeout(async () => {
      setPatientSearching(true)
      try {
        const { data } = await api.get('/patients', {
          params: { ...(patientQuery.trim() ? { search: patientQuery.trim() } : {}), status: 'active', limit: 12 },
        })
        if (active) setPatientResults(data?.data?.patients || [])
      } catch {
        if (active) setPatientResults([])
      } finally {
        if (active) setPatientSearching(false)
      }
    }, 220)
    return () => { active = false; clearTimeout(timer) }
  }, [manualOpen, patientQuery, selectedPatient])

  useEffect(() => {
    if (!manualOpen || !manual.doctorId || !manual.date) {
      setSlotsData(null)
      return undefined
    }
    let active = true
    setLoadingSlots(true)
    api.get('/appointments/slots', { params: { doctorId: manual.doctorId, date: manual.date } })
      .then(({ data }) => {
        if (!active) return
        const payload = data?.data || null
        setSlotsData(payload)
        if (manual.appointmentType === 'scheduled') {
          const availableSlots = (payload?.slots || []).filter((s) => s.available)
          setManual((prev) => {
            if (availableSlots.some((s) => s.slotStart === prev.slotStart)) return prev
            return { ...prev, slotStart: availableSlots[0]?.slotStart || '' }
          })
        }
      })
      .catch(() => {
        if (active) setSlotsData(null)
      })
      .finally(() => {
        if (active) setLoadingSlots(false)
      })
    return () => { active = false }
  }, [manualOpen, manual.doctorId, manual.date, manual.appointmentType])

  async function createManual(event) {
    event.preventDefault()
    if (submittingManual) return
    setManualError('')
    if (!manual.patientId) {
      const msg = t('Please select a patient from the search list')
      setManualError(msg)
      toast.error(msg)
      return
    }
    if (manual.appointmentType === 'scheduled' && !manual.slotStart) {
      const msg = t('Please select an available time slot')
      setManualError(msg)
      toast.error(msg)
      return
    }
    setSubmittingManual(true)
    try {
      const payload = {
        ...manual,
        ...(manual.appointmentType === 'walk_in' && !manual.slotStart ? { slotStart: new Date().toTimeString().slice(0, 5) } : {}),
      }
      const { data } = await api.post('/appointments', payload)
      const created = data?.data?.appointment
      const tokenNote = created?.tokenNumber ? ` (${t('Token')} #${created.tokenNumber})` : ''
      const successLabel = `${manual.appointmentType === 'walk_in' ? t('Walk-in appointment queued') : t('Appointment booked')}${tokenNote}`
      if (created?.appointmentId) {
        toast.success((toastItem) => (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <span>{successLabel}</span>
            <button
              type="button"
              className="text-link"
              style={{ fontWeight: 700, textDecoration: 'underline', background: 'transparent', border: 0, cursor: 'pointer', padding: 0 }}
              onClick={() => {
                toast.dismiss(toastItem.id)
                void openAppointmentDetails(created)
              }}
            >
              {t('View appointment')}
            </button>
          </span>
        ), { duration: 6000 })
      } else {
        toast.success(successLabel)
      }
      setManualOpen(false)
      setManual({ patientId: '', doctorId: '', date: todayIso, slotStart: '', appointmentType: 'scheduled', autoCheckIn: false })
      setManualDept('')
      setSelectedPatient(null)
      setPatientQuery('')
      setSlotsData(null)
      const clearedFilters = { search: '', doctor: '', department: '', date: '', status: '', queueStatus: '' }
      setPage(1)
      setFilters(clearedFilters)
      if (created?._id) {
        setItems((prev) => [created, ...prev.filter((row) => String(row._id) !== String(created._id))].slice(0, 20))
      }
      await load(clearedFilters, 1)
    } catch (error) {
      const msg = error.response?.data?.message || t('Could not book appointment')
      setManualError(msg)
      toast.error(msg)
    } finally {
      setSubmittingManual(false)
    }
  }

  async function saveReschedule(event) {
    event.preventDefault()
    try {
      await api.patch(`/appointments/${selected.appointmentId}/reschedule`, reschedule)
      toast.success(t('Appointment rescheduled'))
      setSelected(null)
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not reschedule appointment'))
    }
  }

  async function toggleHistory() {
    if (historyOpen) { setHistoryOpen(false); return }
    if (!selected?.patient?.patientId) return
    try {
      const { data } = await api.get(`/appointments/patient/${selected.patient.patientId}/history`)
      setHistoryData(data.data)
      setHistoryOpen(true)
    } catch {
      toast.error(t('Could not load patient history'))
    }
  }

  async function saveVitalsOnly(event) {
    event.preventDefault()
    if (!selected) return
    setSavingClinical(true)
    try {
      const { data } = await api.patch(`/appointments/${selected.appointmentId}/vitals`, { vitals: clinical.vitals })
      setSelected(data.data.appointment)
      toast.success(t('Vitals recorded'))
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not save vitals'))
    } finally {
      setSavingClinical(false)
    }
  }

  async function saveClinical(action) {
    if (!selected) return
    if (action === 'amend' && amendReason.trim().length < 3) {
      toast.error(t('Please enter a reason for amending this finalized consultation'))
      return
    }
    setSavingClinical(true)
    try {
      const recommendedTests = clinical.recommendedTestsText.split(',').map((s) => s.trim()).filter(Boolean)
      const { data } = await api.patch(`/appointments/${selected.appointmentId}/clinical`, {
        action,
        amendmentReason: action === 'amend' ? amendReason.trim() : undefined,
        visitType: clinical.visitType,
        medicalCondition: clinical.medicalCondition,
        chiefComplaints: clinical.chiefComplaints,
        symptoms: clinical.symptoms,
        examinationFindings: clinical.examinationFindings,
        clinicalNotes: clinical.clinicalNotes,
        diagnosis: clinical.diagnosis,
        treatmentDetails: clinical.treatmentDetails,
        allergyStatus: clinical.allergyStatus,
        conditionalDetails: clinical.conditionalDetails || {},
        followUpDate: clinical.followUpDate || null,
        followUpInstructions: clinical.followUpInstructions,
        vitals: clinical.vitals,
        recommendedTests,
        admissionRecommended: clinical.admissionRecommended,
        admissionRecommendationReason: clinical.admissionRecommendationReason,
      })
      setSelected(data.data.appointment)
      setAmendOpen(false)
      setAmendReason('')
      toast.success(
        action === 'finalize'
          ? t('Consultation finalized')
          : action === 'amend'
            ? t('Consultation amendment recorded')
            : t('Consultation draft saved'),
      )
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not save clinical notes'))
    } finally {
      setSavingClinical(false)
    }
  }

  async function orderSelectedTests() {
    if (!selected || !selectedTestCodes.length || orderingTests) return
    setOrderingTests(true)
    try {
      const { data } = await api.post(`/appointments/${selected.appointmentId}/order-tests`, { testCodes: selectedTestCodes })
      toast.success(t(`Laboratory order ${data.data.booking.bookingId} created`))
      setSelectedTestCodes([])
      const refreshed = await api.get(`/appointments/${selected.appointmentId}`)
      setSelected(refreshed.data.data.appointment)
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not order laboratory tests'))
    } finally {
      setOrderingTests(false)
    }
  }

  async function submitAdmissionRecommendation() {
    if (!selected || submittingAdmission) return
    const reason = clinical.admissionRecommendationReason.trim()
    if (reason.length < 5) {
      toast.error(t('Enter an admission reason (at least 5 characters)'))
      return
    }
    setSubmittingAdmission(true)
    try {
      const { data } = await api.post(`/appointments/${selected.appointmentId}/recommend-admission`, {
        preferredCategory: admissionCategory,
        reason,
        diagnosis: clinical.diagnosis,
      })
      toast.success(t(`Admission request ${data.data.admission.admissionId} sent to ward management`))
      const refreshed = await api.get(`/appointments/${selected.appointmentId}`)
      setSelected(refreshed.data.data.appointment)
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not submit admission recommendation'))
    } finally {
      setSubmittingAdmission(false)
    }
  }

  async function submitPrescription(rxStatus) {
    if (!selected?.patient?._id || savingRx) return
    const validItems = rxItems.filter((i) => i.medicine && i.dosage && Number(i.quantity) >= 1).map((i) => ({ ...i, quantity: Number(i.quantity) }))
    if (!validItems.length) { toast.error(t('Add at least one medicine with dosage and quantity')); return }
    setSavingRx(true)
    try {
      await api.post('/operations/prescriptions', {
        patient: selected.patient._id,
        appointment: selected._id,
        consultationReference: selected.appointmentId,
        status: rxStatus,
        items: validItems,
      })
      toast.success(rxStatus === 'draft' ? t('Draft prescription saved') : t('Prescription finalized and sent to pharmacy'))
      setRxItems([{ medicine: '', strength: '', dosage: '', frequency: '', route: 'Oral', duration: '', quantity: 1, instructions: '' }])
      const rxRes = await api.get('/operations/prescriptions', { params: { includeDrafts: 'true' } })
      setPatientPrescriptions((rxRes.data.items || []).filter((r) => String(r.patient?._id || r.patient) === String(selected.patient._id)))
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not save prescription'))
    } finally {
      setSavingRx(false)
    }
  }

  async function finalizeDraftPrescription(id) {
    try {
      await api.post(`/operations/prescriptions/${id}/finalize`)
      toast.success(t('Prescription finalized and sent to pharmacy'))
      const rxRes = await api.get('/operations/prescriptions', { params: { includeDrafts: 'true' } })
      setPatientPrescriptions((rxRes.data.items || []).filter((r) => String(r.patient?._id || r.patient) === String(selected.patient._id)))
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not finalize prescription'))
    }
  }

  const canCreate = user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes('appointments:create')
  const canEditAppointments = user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes('appointments:edit')
  const canEditClinical = user?.role === 'doctor' || user?.role === 'hospital_admin' || user?.role === 'super_admin'
  const isFinalized = selected?.clinicalStatus === 'finalized'
  const clinicalLocked = isFinalized && !amendOpen
  const orderedCodes = new Set((selected?.structuredRecommendedTests || []).filter((row) => row.ordered).map((row) => row.code))

  return (
    <div className="appointments-page">
      <div className="welcome-row">
        <div>
          <div className="date-line"><span className="status-dot" /> {t('PATIENT CARE')} <span className="date-separator">/</span> {t('SCHEDULING')}</div>
          <h1>{t('Appointments')}</h1>
          <p>{t('Search and manage booked patient visits.')}</p>
        </div>
        <div>
          {canCreate && <button className="primary-btn" onClick={() => setManualOpen(!manualOpen)}>{t('Manual booking')}</button>}{' '}
          <button className="btn-secondary" onClick={load}><RotateCw size={15} /> {t('Refresh')}</button>
        </div>
      </div>

      {manualOpen && (
        <form className="panel manual-booking-card" onSubmit={createManual}>
          <div className="manual-booking-head">
            <h2>{t('New manual booking')}</h2>
            <button type="button" className="btn-secondary" onClick={() => { setManualOpen(false); setManualError('') }}>{t('Cancel')}</button>
          </div>

          {manualError && <p className="manual-booking-error" role="alert">{manualError}</p>}

          <div className="manual-booking-grid">
            <div className="manual-field manual-field-wide">
              <label>{t('Patient')}</label>
              {selectedPatient ? (
                <div className="patient-selected-chip">
                  <div>
                    <strong>{selectedPatient.fullName}</strong>
                    <small>{selectedPatient.patientId}{selectedPatient.mobile ? ` · ${selectedPatient.mobile}` : ''}</small>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setSelectedPatient(null)
                      setManual((prev) => ({ ...prev, patientId: '' }))
                      setPatientQuery('')
                      setPatientMenuOpen(true)
                    }}
                  >
                    {t('Change patient')}
                  </button>
                </div>
              ) : (
                <div className="patient-picker">
                  <input
                    type="text"
                    placeholder={t('Search patient by name, ID or mobile')}
                    value={patientQuery}
                    onFocus={() => setPatientMenuOpen(true)}
                    onChange={(e) => { setPatientQuery(e.target.value); setPatientMenuOpen(true); setManualError('') }}
                    aria-label={t('Search patient by name, ID or mobile')}
                  />
                  {patientMenuOpen && (
                    <div className="patient-picker-menu" role="listbox">
                      {patientSearching ? (
                        <div className="patient-picker-empty">{t('Searching patients…')}</div>
                      ) : patientResults.length ? (
                        patientResults.map((p) => (
                          <button
                            key={p._id}
                            type="button"
                            className="patient-picker-option"
                            onClick={() => {
                              setSelectedPatient(p)
                              setManual((prev) => ({ ...prev, patientId: p.patientId }))
                              setPatientMenuOpen(false)
                              setManualError('')
                            }}
                          >
                            <strong>{p.fullName}</strong>
                            <small>{p.patientId}{p.mobile ? ` · ${p.mobile}` : ''}</small>
                          </button>
                        ))
                      ) : (
                        <div className="patient-picker-empty">{t('No matching patients found')}</div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="manual-field">
              <label htmlFor="manual-dept">{t('Department')}</label>
              <select
                id="manual-dept"
                value={manualDept}
                onChange={(e) => {
                  const nextDept = e.target.value
                  setManualDept(nextDept)
                  setManual((prev) => ({ ...prev, doctorId: '', slotStart: '' }))
                  setSlotsData(null)
                }}
              >
                <option value="">{t('All departments')}</option>
                {departments.map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}
              </select>
            </div>

            <div className="manual-field">
              <label htmlFor="manual-doctor">{t('Doctor')}</label>
              <select
                id="manual-doctor"
                required
                value={manual.doctorId}
                onChange={(e) => {
                  setManual((prev) => ({ ...prev, doctorId: e.target.value, slotStart: '' }))
                  setManualError('')
                }}
              >
                <option value="">{t('Select doctor')}</option>
                {doctors
                  .filter((d) => d.isActive && (!manualDept || String(d.department?._id || d.department) === manualDept))
                  .map((d) => <option key={d._id} value={d.doctorId}>{d.fullName}{d.department?.name ? ` (${d.department.name})` : ''}</option>)}
              </select>
            </div>

            <div className="manual-field">
              <label htmlFor="manual-type">{t('Visit type')}</label>
              <select
                id="manual-type"
                aria-label={t('Visit type')}
                value={manual.appointmentType}
                onChange={(e) => {
                  const nextType = e.target.value
                  setManual((prev) => ({
                    ...prev,
                    appointmentType: nextType,
                    autoCheckIn: nextType === 'walk_in',
                    slotStart: nextType === 'walk_in' ? (prev.slotStart || new Date().toTimeString().slice(0, 5)) : '',
                  }))
                  setManualError('')
                }}
              >
                <option value="scheduled">{t('Scheduled')}</option>
                <option value="walk_in">{t('Walk-in')}</option>
              </select>
            </div>

            <div className="manual-field">
              <label htmlFor="manual-date">{t('Visit date')}</label>
              <input
                id="manual-date"
                required
                type="date"
                min={todayIso}
                value={manual.date}
                onChange={(e) => {
                  setManual((prev) => ({ ...prev, date: e.target.value, slotStart: prev.appointmentType === 'walk_in' ? prev.slotStart : '' }))
                  setManualError('')
                }}
              />
            </div>

            {manual.appointmentType === 'walk_in' && (
              <div className="manual-field">
                <label htmlFor="manual-walkin-time">{t('Walk-in time')}</label>
                <input
                  id="manual-walkin-time"
                  required
                  type="time"
                  value={manual.slotStart}
                  onChange={(e) => setManual((prev) => ({ ...prev, slotStart: e.target.value }))}
                />
              </div>
            )}
          </div>

          {manual.doctorId && (
            <div className="manual-slots-section">
              <div className="manual-slots-meta">
                <span>
                  {slotsData?.doctor
                    ? `${slotsData.doctor.department?.name || ''} · ${slotsData.doctor.availableFrom || '—'}–${slotsData.doctor.availableTo || '—'} · ${t('Fee')}: ₹${slotsData.doctor.consultationFees ?? 0}`
                    : ''}
                </span>
              </div>
              {manual.appointmentType === 'scheduled' && (
                <>
                  <label className="manual-slots-label">{t('Available time slots')}</label>
                  {loadingSlots ? (
                    <p className="manual-slots-note">{t('Loading slots…')}</p>
                  ) : slotsData?.onLeave ? (
                    <p className="manual-slots-warn">{t('Doctor is on leave on this date')}</p>
                  ) : slotsData && !slotsData.workingDay ? (
                    <p className="manual-slots-warn">{t('Doctor does not consult on this weekday')}</p>
                  ) : (slotsData?.slots || []).some((s) => s.available) ? (
                    <div className="slot-picker-grid">
                      {slotsData.slots.map((s) => (
                        <button
                          key={s.slotStart}
                          type="button"
                          disabled={!s.available}
                          className={`slot-chip ${manual.slotStart === s.slotStart ? 'is-selected' : ''}`}
                          onClick={() => { setManual((prev) => ({ ...prev, slotStart: s.slotStart })); setManualError('') }}
                        >
                          {s.slotStart}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="manual-slots-warn">{t('No scheduled slots available for this date')}</p>
                  )}
                </>
              )}
            </div>
          )}

          <div className="manual-booking-footer">
            <label className="manual-checkin-toggle">
              <input
                type="checkbox"
                checked={manual.autoCheckIn}
                onChange={(e) => setManual((prev) => ({ ...prev, autoCheckIn: e.target.checked }))}
              />
              {t('Check in now')}
            </label>
            <button className="primary-btn" disabled={submittingManual}>
              {submittingManual ? t('Booking…') : t('Book appointment')}
            </button>
          </div>
        </form>
      )}

      <section className="panel appointments-panel">
        <div className="appointment-filters">
          <label><Search size={16} /><input placeholder={t('Search Patient ID')} value={filters.search} onChange={(e) => { setPage(1); setFilters({ ...filters, search: e.target.value }) }} /></label>
          {user?.role !== 'doctor' && (
            <>
              <select aria-label={t('Filter by department')} value={filters.department} onChange={(e) => { setPage(1); setFilters({ ...filters, department: e.target.value }) }}>
                <option value="">{t('All departments')}</option>
                {departments.map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}
              </select>
              <select aria-label={t('Filter by doctor')} value={filters.doctor} onChange={(e) => { setPage(1); setFilters({ ...filters, doctor: e.target.value }) }}>
                <option value="">{t('All doctors')}</option>
                {doctors.map((d) => <option key={d.doctorId} value={d.doctorId}>{d.fullName}</option>)}
              </select>
            </>
          )}
          <label><CalendarDays size={16} /><input type="date" value={filters.date} onChange={(e) => { setPage(1); setFilters({ ...filters, date: e.target.value }) }} /></label>
          <select aria-label={t('Filter by status')} value={filters.status} onChange={(e) => { setPage(1); setFilters({ ...filters, status: e.target.value }) }}>
            <option value="">{t('All statuses')}</option>
            {Object.entries(statusLabel).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </select>
          <select aria-label={t('Filter by queue')} value={filters.queueStatus} onChange={(e) => { setPage(1); setFilters({ ...filters, queueStatus: e.target.value }) }}>
            <option value="">{t('All queue states')}</option>
            {Object.entries(queueLabel).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
          </select>
        </div>

        {loading ? (
          <div className="hospital-loading" role="status" aria-label={t('Loading appointments')}><span className="skeleton" /><span className="skeleton" /></div>
        ) : items.length ? (
          <div className="hospital-table-wrap">
            <table className="hospital-table">
              <thead>
                <tr>
                  <th>{t('Appointment')}</th>
                  <th>{t('Patient')}</th>
                  <th>{t('Doctor')}</th>
                  <th>{t('Date & time')}</th>
                  <th>{t('Token')}</th>
                  <th>{t('Status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a.appointmentId}>
                    <td><b>{a.appointmentId}</b>{a.appointmentType === 'walk_in' && <small style={{ display: 'block', color: '#0F766E' }}>{t('Walk-in')}</small>}</td>
                    <td>{a.patient?.fullName}<small>{a.patient?.patientId}</small></td>
                    <td>{a.doctor?.fullName}<small>{a.department?.name}</small></td>
                    <td>{formatDate(a.appointmentDate, config.language, { timeZone: timezone })}<small>{a.slotStart}</small></td>
                    <td>#{formatNumber(a.tokenNumber, config.language)}</td>
                    <td>
                      <span className={`hospital-status ${a.bookingStatus === 'confirmed' || a.bookingStatus === 'completed' ? 'active' : a.bookingStatus === 'cancelled' ? 'inactive' : ''}`}>
                        {t(statusLabel[a.bookingStatus])}
                      </span>
                      {a.queueStatus && <small style={{ display: 'block', color: '#0F766E' }}>{t(queueLabel[a.queueStatus] || a.queueStatus)}</small>}
                    </td>
                    <td>
                      {canEditAppointments && ['pending', 'confirmed'].includes(a.bookingStatus) && !a.checkedInAt && (
                        <button className="text-link" style={{ marginRight: 8 }} onClick={() => checkIn(a)}>{t('Check in')}</button>
                      )}
                      {canEditAppointments && a.queueStatus === 'waiting' && (
                        <button className="text-link" style={{ marginRight: 8 }} onClick={() => updateQueue(a, 'called')}>{t('Call')}</button>
                      )}
                      <button className="text-link" onClick={() => openAppointmentDetails(a)}>
                        {user?.role === 'doctor' ? t('Consultation') : t('Details')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="table-footer">
              <span>{formatNumber(pagination.total, config.language)} {t('appointments')}</span>
              <span className="table-pager">
                <button aria-label={t('Previous page')} disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
                <span>{formatNumber(page, config.language)} / {formatNumber(Math.max(1, pagination.pages), config.language)}</span>
                <button aria-label={t('Next page')} disabled={page >= pagination.pages || loading} onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
              </span>
            </div>
          </div>
        ) : (
          <div className="hospital-empty">
            <CalendarDays size={22} />
            <b>{t('No appointments found')}</b>
            <p>{t('Try a different date, doctor, or patient ID.')}</p>
          </div>
        )}
      </section>

      {selected && (
        <div className="apt-drawer-backdrop" role="dialog" aria-modal="true" aria-label={selected.appointmentId} onClick={(e) => { if (e.target === e.currentTarget) setSelected(null) }}>
          <aside className="apt-drawer">
            <header className="apt-drawer-header">
              <div>
                <span className="eyebrow">{user?.role === 'doctor' ? t('CLINICAL CONSULTATION') : t('APPOINTMENT DETAILS')}</span>
                <h2>{selected.appointmentId}</h2>
                <div className="apt-badges">
                  <span className={`apt-status-badge ${badgeTone(selected.bookingStatus)}`}>
                    {t(statusLabel[selected.bookingStatus] || selected.bookingStatus)}
                  </span>
                  {selected.queueStatus && (
                    <span className={`apt-status-badge ${badgeTone(selected.queueStatus)}`}>
                      {t(queueLabel[selected.queueStatus] || selected.queueStatus)}
                    </span>
                  )}
                  {selected.clinicalStatus && (
                    <span className={`apt-status-badge ${badgeTone(selected.clinicalStatus)}`}>
                      {t(clinicalStatusLabel[selected.clinicalStatus] || selected.clinicalStatus)}
                    </span>
                  )}
                </div>
              </div>
              <button type="button" className="ph-close-btn" onClick={() => setSelected(null)} aria-label={t('Close')}>
                <X size={18} />
              </button>
            </header>

            <div className="apt-drawer-body">
              <section className="apt-section">
                <h3 className="apt-section-title">{t('Appointment Information')}</h3>
                <div className="apt-info-grid">
                  <div className="apt-info-item">
                    <small>{t('Patient')}</small>
                    <span>{selected.patient?.fullName || '—'} ({selected.patient?.patientId || '—'})</span>
                  </div>
                  <div className="apt-info-item">
                    <small>{t('Doctor & Department')}</small>
                    <span>{selected.doctor?.fullName || '—'} · {selected.department?.name || '—'}</span>
                  </div>
                  <div className="apt-info-item">
                    <small>{t('Date, Time & Token')}</small>
                    <span>{formatDate(selected.appointmentDate, config.language)} {t('at')} {selected.slotStart} · {t('Token')} #{selected.tokenNumber}</span>
                  </div>
                  <div className="apt-info-item">
                    <small>{t('Appointment Status')}</small>
                    <span>{t(statusLabel[selected.bookingStatus] || selected.bookingStatus)}{selected.queueStatus ? ` · ${t(queueLabel[selected.queueStatus] || selected.queueStatus)}` : ''}</span>
                  </div>
                </div>

                {(canEditAppointments || canEditClinical) && (
                  <div className="apt-quick-actions">
                    {canEditAppointments && ['pending', 'confirmed'].includes(selected.bookingStatus) && !selected.checkedInAt && (
                      <button type="button" className="btn-secondary" onClick={() => checkIn(selected)}>{t('Check in')}</button>
                    )}
                    {canEditAppointments && ['pending', 'confirmed'].includes(selected.bookingStatus) && selected.queueStatus === 'waiting' && (
                      <button type="button" className="btn-secondary" onClick={() => updateQueue(selected, 'called')}>{t('Call patient')}</button>
                    )}
                    {canEditClinical && ['pending', 'confirmed'].includes(selected.bookingStatus) && ['waiting', 'called'].includes(selected.queueStatus) && (
                      <button type="button" className="btn-secondary" onClick={() => updateQueue(selected, 'in_consultation')}>{t('Start consultation')}</button>
                    )}
                    {canEditClinical && (
                      <button type="button" className="btn-secondary" onClick={toggleHistory}>
                        {historyOpen ? t('Hide patient history') : t('View patient history')}
                      </button>
                    )}
                  </div>
                )}

                {canEditClinical && historyOpen && historyData && (
                  <div className="panel" style={{ padding: 12, fontSize: 13, background: '#f8fafc' }}>
                    <div>
                      <b>{t('Allergies')}:</b> {(historyData.patient?.allergies || []).length ? historyData.patient.allergies.join(', ') : t('None recorded')}
                      {' · '}
                      <b>{t('Blood group')}:</b> {historyData.patient?.bloodGroup || '—'}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      <b>{t('Past visits')}: {(historyData.visits || []).length} · {t('Prescriptions')}: {(historyData.prescriptions || []).length} · {t('Verified reports')}: {(historyData.labReports || []).length}</b>
                    </div>
                    {(historyData.visits || []).slice(0, 4).map((v) => (
                      <div key={v.appointmentId} style={{ marginTop: 4 }}>
                        {v.appointmentId} ({formatDate(v.appointmentDate, config.language)}) — {v.diagnosis || v.symptoms || t(statusLabel[v.bookingStatus] || v.bookingStatus)}
                      </div>
                    ))}
                    {(historyData.labReports || []).slice(0, 3).map((rep) => (
                      <div key={rep.bookingId} style={{ marginTop: 4, color: '#0F766E' }}>
                        {rep.bookingId}: {(rep.items || []).join(', ')} {rep.results?.length ? `— ${rep.results.map((r) => `${r.testName}: ${r.value}`).join('; ')}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {!canEditClinical && canEditAppointments && (
                <section className="apt-section">
                  <h3 className="apt-section-title">{t('Vital Signs')}</h3>
                  <form id="vitals-only-form" className="apt-vitals-grid" onSubmit={saveVitalsOnly}>
                    <label className="apt-field">{t('Blood Pressure')}<input placeholder="120/80" value={clinical.vitals.bloodPressure} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, bloodPressure: e.target.value } })} /></label>
                    <label className="apt-field">{t('Pulse')}<input type="number" min="20" max="250" value={clinical.vitals.pulseRate} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, pulseRate: e.target.value } })} /></label>
                    <label className="apt-field">{t('Temp (°C)')}<input type="number" step="0.1" min="30" max="45" value={clinical.vitals.temperatureC} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, temperatureC: e.target.value } })} /></label>
                    <label className="apt-field">{t('SpO2 (%)')}<input type="number" min="40" max="100" value={clinical.vitals.spo2} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, spo2: e.target.value } })} /></label>
                    <label className="apt-field">{t('Weight (kg)')}<input type="number" step="0.1" min="0.5" max="500" value={clinical.vitals.weightKg} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, weightKg: e.target.value } })} /></label>
                  </form>
                </section>
              )}

              {canEditClinical && (
                <>
                  {isFinalized && (
                    <div className="apt-section" style={{ background: '#F0FDFA', borderColor: '#99F6E4' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <b>{t('Consultation finalized')}</b>
                        {!amendOpen && (
                          <button type="button" className="btn-secondary" onClick={() => setAmendOpen(true)}>{t('Amend consultation')}</button>
                        )}
                      </div>
                      {Array.isArray(selected.clinicalAmendments) && selected.clinicalAmendments.length > 0 && (
                        <div style={{ fontSize: 13 }}>{t('Amendments')}: {selected.clinicalAmendments.map((am) => `v${am.version} (${am.reason})`).join(', ')}</div>
                      )}
                    </div>
                  )}

                  <form id="clinical-consultation-form" className="apt-clinical-form" onSubmit={(e) => { e.preventDefault(); void saveClinical(amendOpen ? 'amend' : 'draft') }}>
                    <section className="apt-section">
                      <h3 className="apt-section-title">{t('Vital Signs')}</h3>
                      <div className="apt-vitals-grid">
                        <label className="apt-field">{t('Blood Pressure')}<input disabled={clinicalLocked} placeholder="120/80" value={clinical.vitals.bloodPressure} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, bloodPressure: e.target.value } })} /></label>
                        <label className="apt-field">{t('Pulse')}<input disabled={clinicalLocked} type="number" min="20" max="250" value={clinical.vitals.pulseRate} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, pulseRate: e.target.value } })} /></label>
                        <label className="apt-field">{t('Temp (°C)')}<input disabled={clinicalLocked} type="number" step="0.1" min="30" max="45" value={clinical.vitals.temperatureC} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, temperatureC: e.target.value } })} /></label>
                        <label className="apt-field">{t('SpO2 (%)')}<input disabled={clinicalLocked} type="number" min="40" max="100" value={clinical.vitals.spo2} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, spo2: e.target.value } })} /></label>
                        <label className="apt-field">{t('Weight (kg)')}<input disabled={clinicalLocked} type="number" step="0.1" min="0.5" max="500" value={clinical.vitals.weightKg} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, weightKg: e.target.value } })} /></label>
                      </div>
                    </section>

                    <section className="apt-section">
                      <h3 className="apt-section-title">{t('Clinical Information')}</h3>
                      <div className="apt-grid-2">
                        <label className="apt-field">{t('Visit type')}
                          <select disabled={clinicalLocked} value={clinical.visitType} onChange={(e) => setClinical({ ...clinical, visitType: e.target.value })}>
                            <option value="">{t('Select visit type')}</option>
                            {VISIT_TYPES.map((vt) => <option key={vt.value} value={vt.value}>{vt.label}</option>)}
                          </select>
                        </label>
                        <label className="apt-field">{t('Allergy status')}
                          <select disabled={clinicalLocked} value={clinical.allergyStatus} onChange={(e) => setClinical({ ...clinical, allergyStatus: e.target.value })}>
                            {ALLERGY_STATUSES.map((al) => <option key={al.value} value={al.value}>{al.label}</option>)}
                          </select>
                        </label>
                        {clinical.visitType === 'accident' && (
                          <>
                            <label className="apt-field">{t('Accident date')}<input disabled={clinicalLocked} type="date" value={clinical.conditionalDetails?.accidentDate || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, accidentDate: e.target.value } })} /></label>
                            <label className="apt-field">{t('Injury type')}<input disabled={clinicalLocked} value={clinical.conditionalDetails?.injuryType || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, injuryType: e.target.value } })} /></label>
                          </>
                        )}
                        {clinical.visitType === 'surgery' && (
                          <>
                            <label className="apt-field">{t('Procedure name')}<input disabled={clinicalLocked} value={clinical.conditionalDetails?.procedureName || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, procedureName: e.target.value } })} /></label>
                            <label className="apt-field">{t('Anesthesia type')}<input disabled={clinicalLocked} value={clinical.conditionalDetails?.anesthesiaType || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, anesthesiaType: e.target.value } })} /></label>
                          </>
                        )}
                        <label className="apt-field">{t('Medical condition / disease')}<input disabled={clinicalLocked} value={clinical.medicalCondition} onChange={(e) => setClinical({ ...clinical, medicalCondition: e.target.value })} /></label>
                        <label className="apt-field full">{t('Chief complaints')}<textarea disabled={clinicalLocked} rows="2" value={clinical.chiefComplaints} onChange={(e) => setClinical({ ...clinical, chiefComplaints: e.target.value })} /></label>
                        <label className="apt-field full">{t('Symptoms')}<textarea disabled={clinicalLocked} rows="2" value={clinical.symptoms} onChange={(e) => setClinical({ ...clinical, symptoms: e.target.value })} /></label>
                        <label className="apt-field full">{t('Examination findings')}<textarea disabled={clinicalLocked} rows="2" value={clinical.examinationFindings} onChange={(e) => setClinical({ ...clinical, examinationFindings: e.target.value })} /></label>
                      </div>
                    </section>

                    <section className="apt-section">
                      <h3 className="apt-section-title">{t('Diagnosis and Treatment')}</h3>
                      <div className="apt-grid-2">
                        {amendOpen && (
                          <label className="apt-field full">{t('Amendment reason (required)')}<input required minLength={3} placeholder={t('Reason for clinical amendment')} value={amendReason} onChange={(e) => setAmendReason(e.target.value)} /></label>
                        )}
                        <label className="apt-field full">{t('Diagnosis')}<input disabled={clinicalLocked} value={clinical.diagnosis} onChange={(e) => setClinical({ ...clinical, diagnosis: e.target.value })} /></label>
                        <label className="apt-field full">{t('Treatment details')}<textarea disabled={clinicalLocked} rows="3" value={clinical.treatmentDetails} onChange={(e) => setClinical({ ...clinical, treatmentDetails: e.target.value })} /></label>
                      </div>
                    </section>

                    <section className="apt-section">
                      <h3 className="apt-section-title">{t('Clinical Notes')}</h3>
                      <div className="apt-grid-2">
                        <label className="apt-field full">{t('Clinical notes')}<textarea disabled={clinicalLocked} rows="3" value={clinical.clinicalNotes} onChange={(e) => setClinical({ ...clinical, clinicalNotes: e.target.value })} /></label>
                      </div>
                    </section>

                    <section className="apt-section">
                      <h3 className="apt-section-title">{t('Follow-up Details')}</h3>
                      <div className="apt-grid-2">
                        <label className="apt-field">{t('Follow-up date')}<input disabled={clinicalLocked} type="date" min={todayIso} value={clinical.followUpDate} onChange={(e) => setClinical({ ...clinical, followUpDate: e.target.value })} /></label>
                        <label className="apt-field full">{t('Follow-up instructions')}<textarea disabled={clinicalLocked} rows="2" value={clinical.followUpInstructions} onChange={(e) => setClinical({ ...clinical, followUpInstructions: e.target.value })} /></label>
                      </div>
                    </section>
                  </form>

                  {user?.role === 'doctor' && (
                    <>
                      <section className="apt-section">
                        <h3 className="apt-section-title">{t('Order laboratory tests')}</h3>
                        {(selected.structuredRecommendedTests || []).length > 0 && (
                          <div style={{ fontSize: 13, color: '#0F766E' }}>
                            {t('Ordered')}: {selected.structuredRecommendedTests.map((st) => `${st.name} (${st.testBookingId})`).join(', ')}
                          </div>
                        )}
                        {testCatalog.length > 0 ? (
                          <>
                            <div className="apt-grid-2" style={{ maxHeight: 160, overflowY: 'auto' }}>
                              {testCatalog.map((tc) => {
                                const already = orderedCodes.has(tc.code)
                                const checked = already || selectedTestCodes.includes(tc.code)
                                return (
                                  <label key={tc.code} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                                    <input
                                      type="checkbox"
                                      disabled={already}
                                      checked={checked}
                                      onChange={(e) => setSelectedTestCodes((prev) => e.target.checked ? [...prev, tc.code] : prev.filter((c) => c !== tc.code))}
                                    />
                                    <span>{tc.name} (₹{tc.price})</span>
                                  </label>
                                )
                              })}
                            </div>
                            <div>
                              <button type="button" className="btn-secondary" disabled={orderingTests || !selectedTestCodes.length} onClick={orderSelectedTests}>
                                {orderingTests ? t('Ordering...') : t('Send test order to laboratory')}
                              </button>
                            </div>
                          </>
                        ) : <p style={{ fontSize: 13 }}>{t('No active tests in hospital catalog.')}</p>}
                      </section>

                      <section className="apt-section">
                        <h3 className="apt-section-title">{t('Admission recommendation')}</h3>
                        {selected.admissionRecommendationRef ? (
                          <p style={{ fontSize: 13, color: '#0F766E', margin: 0 }}>
                            {t('Tracked admission request')}: <b>{selected.admissionRecommendationRef}</b> — {selected.admissionRecommendationReason}
                          </p>
                        ) : (
                          <div className="apt-grid-2">
                            <label className="apt-field">
                              {t('Preferred ward')}
                              <select value={admissionCategory} onChange={(e) => setAdmissionCategory(e.target.value)}>
                                {admissionCategories.map((c) => (
                                  <option key={c.key} value={c.key}>{t(c.label)}</option>
                                ))}
                              </select>
                            </label>
                            <label className="apt-field">
                              {t('Reason')}
                              <input placeholder={t('Admission recommendation reason')} value={clinical.admissionRecommendationReason} onChange={(e) => setClinical({ ...clinical, admissionRecommended: true, admissionRecommendationReason: e.target.value })} />
                            </label>
                            <div className="apt-field full">
                              <button type="button" className="btn-secondary" disabled={submittingAdmission} onClick={submitAdmissionRecommendation}>
                                {submittingAdmission ? t('Submitting...') : t('Send admission request to ward')}
                              </button>
                            </div>
                          </div>
                        )}
                      </section>

                      <section className="apt-section">
                        <h3 className="apt-section-title">{t('Digital prescription')}</h3>
                        {patientPrescriptions.map((rx) => (
                          <div key={rx._id} style={{ fontSize: 13, borderBottom: '1px solid #E2E8F0', paddingBottom: 6 }}>
                            <span>{rx.consultationReference || 'Rx'} · <b>{t(clinicalStatusLabel[rx.status] || statusLabel[rx.status] || rx.status)}</b> (Rev {rx.revisionNumber || 1})</span>
                            {rx.status === 'draft' && (
                              <button type="button" className="text-link" style={{ marginLeft: 8 }} onClick={() => finalizeDraftPrescription(rx._id)}>{t('Finalize')}</button>
                            )}
                            <div>{(rx.items || []).map((it, idx) => (
                              <span key={idx} style={{ display: 'block' }}>{it.medicineName} {it.strength} · {it.dosage} {it.frequency} {it.duration} (Qty {it.quantity})</span>
                            ))}</div>
                          </div>
                        ))}
                        {rxItems.map((item, idx) => (
                          <div key={idx} className="apt-grid-2">
                            <label className="apt-field">{t('Medicine')}
                              <select value={item.medicine} onChange={(e) => { const next = [...rxItems]; const med = medicines.find((m) => m._id === e.target.value); next[idx] = { ...item, medicine: e.target.value, strength: med?.strength || item.strength }; setRxItems(next) }}>
                                <option value="">{t('Select medicine')}</option>
                                {medicines.map((m) => <option key={m._id} value={m._id}>{m.name} {m.strength}</option>)}
                              </select>
                            </label>
                            <label className="apt-field">{t('Strength')}<input placeholder={t('Strength')} value={item.strength} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, strength: e.target.value }; setRxItems(next) }} /></label>
                            <label className="apt-field">{t('Dosage')}<input placeholder={t('Dosage (e.g. 1 tab)')} value={item.dosage} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, dosage: e.target.value }; setRxItems(next) }} /></label>
                            <label className="apt-field">{t('Frequency')}<input placeholder={t('Frequency (e.g. BD)')} value={item.frequency} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, frequency: e.target.value }; setRxItems(next) }} /></label>
                            <label className="apt-field">{t('Route')}<input placeholder={t('Route')} value={item.route} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, route: e.target.value }; setRxItems(next) }} /></label>
                            <label className="apt-field">{t('Duration')}<input placeholder={t('Duration (e.g. 5 days)')} value={item.duration} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, duration: e.target.value }; setRxItems(next) }} /></label>
                            <label className="apt-field">{t('Qty')}<input type="number" min="1" placeholder={t('Qty')} value={item.quantity} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, quantity: e.target.value }; setRxItems(next) }} /></label>
                            <label className="apt-field">{t('Instructions')}<input placeholder={t('Instructions')} value={item.instructions} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, instructions: e.target.value }; setRxItems(next) }} /></label>
                            {rxItems.length > 1 && (
                              <div className="apt-field full">
                                <button type="button" className="apt-btn-danger" onClick={() => setRxItems(rxItems.filter((_, i) => i !== idx))}>
                                  {t('Remove')}
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                        <div className="apt-quick-actions">
                          <button type="button" className="btn-secondary" onClick={() => setRxItems([...rxItems, { medicine: '', strength: '', dosage: '', frequency: '', route: 'Oral', duration: '', quantity: 1, instructions: '' }])}>{t('Add medicine')}</button>
                          <button type="button" className="btn-secondary" disabled={savingRx} onClick={() => submitPrescription('draft')}>{t('Save draft')}</button>
                          <button type="button" className="primary-btn" disabled={savingRx} onClick={() => submitPrescription('active')}>{t('Finalize & send to pharmacy')}</button>
                        </div>
                      </section>
                    </>
                  )}
                </>
              )}

              {['pending', 'confirmed'].includes(selected.bookingStatus) && canEditAppointments && (
                <section className="apt-section">
                  <h3 className="apt-section-title">{t('Appointment Management Actions')}</h3>
                  <div className="apt-quick-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setRescheduleOpen((prev) => !prev)}
                    >
                      {t('Reschedule')}
                    </button>
                  </div>
                  {rescheduleOpen && (
                    <form className="apt-grid-2 apt-reschedule-panel" onSubmit={saveReschedule}>
                      <label className="apt-field">{t('Reschedule date')}<input required type="date" min={todayIso} aria-label={t('Reschedule date')} value={reschedule.date} onChange={(e) => setReschedule({ ...reschedule, date: e.target.value })} /></label>
                      <label className="apt-field">{t('Reschedule time')}<input required type="time" aria-label={t('Reschedule time')} value={reschedule.slotStart} onChange={(e) => setReschedule({ ...reschedule, slotStart: e.target.value })} /></label>
                      <div className="apt-field full">
                        <div className="apt-quick-actions">
                          <button type="submit" className="primary-btn">{t('Confirm reschedule')}</button>
                          <button type="button" className="btn-secondary" onClick={() => setRescheduleOpen(false)}>{t('Cancel')}</button>
                        </div>
                      </div>
                    </form>
                  )}
                </section>
              )}
            </div>

            <footer className="apt-drawer-footer">
              <div className="apt-footer-group">
                {!canEditClinical && canEditAppointments && (
                  <button type="submit" form="vitals-only-form" className="primary-btn" disabled={savingClinical}>{savingClinical ? t('Saving...') : t('Save vitals')}</button>
                )}
                {canEditClinical && !clinicalLocked && (
                  <>
                    {!isFinalized && (
                      <>
                        <button type="submit" form="clinical-consultation-form" className="btn-secondary" disabled={savingClinical}>{savingClinical ? t('Saving...') : t('Save draft')}</button>
                        <button type="button" className="primary-btn" disabled={savingClinical} onClick={() => saveClinical('finalize')}>{t('Finalize consultation')}</button>
                      </>
                    )}
                    {amendOpen && (
                      <>
                        <button type="submit" form="clinical-consultation-form" className="primary-btn" disabled={savingClinical}>{t('Save amendment')}</button>
                        <button type="button" className="btn-secondary" onClick={() => { setAmendOpen(false); setAmendReason('') }}>{t('Cancel')}</button>
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="apt-footer-group">
                {['pending', 'confirmed'].includes(selected.bookingStatus) && canEditAppointments ? (
                  <>
                    <button type="button" className="apt-btn-danger" onClick={() => changeStatus(selected, 'cancelled')}>{t('Cancel')}</button>
                    <button type="button" className="btn-secondary" onClick={() => changeStatus(selected, 'no_show')}>{t('No show')}</button>
                    <button type="button" className="primary-btn" onClick={() => changeStatus(selected, 'completed')}>{t('Complete')}</button>
                  </>
                ) : (
                  <button type="button" className="btn-secondary" onClick={() => setSelected(null)}>{t('Close')}</button>
                )}
              </div>
            </footer>
          </aside>
        </div>
      )}
    </div>
  )
}
