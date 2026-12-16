import { useCallback, useEffect, useState } from 'react'
import { CalendarDays, Search, RotateCw, ChevronLeft, ChevronRight } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate, formatNumber } from '../../i18n/messages'
import { ALLERGY_STATUSES, VISIT_TYPES } from '../../config/clinicalAndPayment'

const statusLabel = { pending: 'Pending', confirmed: 'Confirmed', cancelled: 'Cancelled', completed: 'Completed', no_show: 'No show' }
const queueLabel = { waiting: 'Waiting', called: 'Called', in_consultation: 'In consultation', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No show' }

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
  const [manual, setManual] = useState({ patientId: '', doctorId: '', date: todayIso, slotStart: '09:00', appointmentType: 'scheduled', autoCheckIn: false })
  const [manualOpen, setManualOpen] = useState(Boolean(initialOpenCreate))
  const [reschedule, setReschedule] = useState({ date: '', slotStart: '' })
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
  const [submittingAdmission, setSubmittingAdmission] = useState(false)
  const [rxItems, setRxItems] = useState([{ medicine: '', strength: '', dosage: '', frequency: '', route: 'Oral', duration: '', quantity: 1, instructions: '' }])
  const [savingRx, setSavingRx] = useState(false)
  const [patientPrescriptions, setPatientPrescriptions] = useState([])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = { ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page, limit: 20 }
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

  const openAppointmentDetails = useCallback(async (a) => {
    setSelected(a)
    setHistoryOpen(false)
    setHistoryData(null)
    setAmendOpen(false)
    setAmendReason('')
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

  async function createManual(event) {
    event.preventDefault()
    try {
      await api.post('/appointments', manual)
      toast.success(manual.appointmentType === 'walk_in' ? t('Walk-in appointment queued') : t('Appointment booked'))
      setManualOpen(false)
      setManual({ patientId: '', doctorId: '', date: todayIso, slotStart: '09:00', appointmentType: 'scheduled', autoCheckIn: false })
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not book appointment'))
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
        <form className="panel appointment-filters" onSubmit={createManual}>
          <input required pattern="HMS-[0-9]{4}-[0-9]{6}" placeholder={t('Patient ID')} value={manual.patientId} onChange={(e) => setManual({ ...manual, patientId: e.target.value.toUpperCase() })} />
          <select required value={manual.doctorId} onChange={(e) => setManual({ ...manual, doctorId: e.target.value })}>
            <option value="">{t('Select doctor')}</option>
            {doctors.filter((d) => d.isActive).map((d) => <option key={d._id} value={d.doctorId}>{d.fullName}</option>)}
          </select>
          <select aria-label={t('Visit type')} value={manual.appointmentType} onChange={(e) => setManual({ ...manual, appointmentType: e.target.value, autoCheckIn: e.target.value === 'walk_in' })}>
            <option value="scheduled">{t('Scheduled')}</option>
            <option value="walk_in">{t('Walk-in')}</option>
          </select>
          <input required type="date" min={todayIso} value={manual.date} onChange={(e) => setManual({ ...manual, date: e.target.value })} />
          <input required type="time" value={manual.slotStart} onChange={(e) => setManual({ ...manual, slotStart: e.target.value })} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={manual.autoCheckIn} onChange={(e) => setManual({ ...manual, autoCheckIn: e.target.checked })} />
            {t('Check in now')}
          </label>
          <button className="primary-btn">{t('Book appointment')}</button>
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
        <div className="appointment-scrim" onClick={() => setSelected(null)}>
          <section className="appointment-detail panel" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '90vh', overflowY: 'auto' }}>
            <button className="appointment-close" onClick={() => setSelected(null)} aria-label={t('Close')}>×</button>
            <span className="eyebrow">{user?.role === 'doctor' ? t('CLINICAL CONSULTATION') : t('APPOINTMENT DETAILS')}</span>
            <h2>{selected.appointmentId}</h2>
            <p><b>{t('Patient')}</b> · {selected.patient?.fullName} ({selected.patient?.patientId})</p>
            <p><b>{t('Doctor')}</b> · {selected.doctor?.fullName} · {selected.department?.name}</p>
            <p><b>{t('Visit')}</b> · {formatDate(selected.appointmentDate, config.language)} {t('at')} {selected.slotStart} · {t('Token')} #{selected.tokenNumber}</p>
            <p>
              <b>{t('Status')}</b> · {t(statusLabel[selected.bookingStatus])}
              {selected.queueStatus ? ` · ${t(queueLabel[selected.queueStatus] || selected.queueStatus)}` : ''}
              {selected.clinicalStatus ? ` · ${t(selected.clinicalStatus)}` : ''}
            </p>

            {canEditAppointments && ['pending', 'confirmed'].includes(selected.bookingStatus) && (
              <div className="appointment-actions" style={{ marginTop: 8 }}>
                {!selected.checkedInAt && <button type="button" className="btn-secondary" onClick={() => checkIn(selected)}>{t('Check in')}</button>}
                {selected.queueStatus === 'waiting' && <button type="button" className="btn-secondary" onClick={() => updateQueue(selected, 'called')}>{t('Call patient')}</button>}
                {canEditClinical && ['waiting', 'called'].includes(selected.queueStatus) && (
                  <button type="button" className="btn-secondary" onClick={() => updateQueue(selected, 'in_consultation')}>{t('Start consultation')}</button>
                )}
              </div>
            )}

            {!canEditClinical && canEditAppointments && (
              <form className="directory-form" style={{ marginTop: 12, display: 'grid', gap: 8 }} onSubmit={saveVitalsOnly}>
                <b>{t('Record vitals')}</b>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(100px,1fr))', gap: 6 }}>
                  <label>{t('BP')}<input placeholder="120/80" value={clinical.vitals.bloodPressure} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, bloodPressure: e.target.value } })} /></label>
                  <label>{t('Pulse')}<input type="number" min="20" max="250" value={clinical.vitals.pulseRate} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, pulseRate: e.target.value } })} /></label>
                  <label>{t('Temp (°C)')}<input type="number" step="0.1" min="30" max="45" value={clinical.vitals.temperatureC} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, temperatureC: e.target.value } })} /></label>
                  <label>{t('SpO2 (%)')}<input type="number" min="40" max="100" value={clinical.vitals.spo2} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, spo2: e.target.value } })} /></label>
                  <label>{t('Weight (kg)')}<input type="number" step="0.1" min="0.5" max="500" value={clinical.vitals.weightKg} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, weightKg: e.target.value } })} /></label>
                </div>
                <button className="btn-secondary" disabled={savingClinical}>{savingClinical ? t('Saving...') : t('Save vitals')}</button>
              </form>
            )}

            {canEditClinical && (
              <>
                <button type="button" className="btn-secondary" style={{ marginTop: 10 }} onClick={toggleHistory}>
                  {historyOpen ? t('Hide patient history') : t('View patient history')}
                </button>
                {historyOpen && historyData && (
                  <div className="panel" style={{ marginTop: 8, padding: 10, fontSize: 13 }}>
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
                        {v.appointmentId} ({formatDate(v.appointmentDate, config.language)}) — {v.diagnosis || v.symptoms || t(statusLabel[v.bookingStatus])}
                      </div>
                    ))}
                    {(historyData.labReports || []).slice(0, 3).map((rep) => (
                      <div key={rep.bookingId} style={{ marginTop: 4, color: '#0F766E' }}>
                        {rep.bookingId}: {(rep.items || []).join(', ')} {rep.results?.length ? `— ${rep.results.map((r) => `${r.testName}: ${r.value}`).join('; ')}` : ''}
                      </div>
                    ))}
                  </div>
                )}

                {isFinalized && (
                  <div className="panel" style={{ marginTop: 10, padding: 10, background: '#F0FDFA', border: '1px solid #99F6E4', fontSize: 13 }}>
                    <b>{t('Consultation finalized')}</b>
                    {Array.isArray(selected.clinicalAmendments) && selected.clinicalAmendments.length > 0 && (
                      <div style={{ marginTop: 4 }}>{t('Amendments')}: {selected.clinicalAmendments.map((am) => `v${am.version} (${am.reason})`).join(', ')}</div>
                    )}
                    {!amendOpen && (
                      <div style={{ marginTop: 6 }}>
                        <button type="button" className="btn-secondary" onClick={() => setAmendOpen(true)}>{t('Amend consultation')}</button>
                      </div>
                    )}
                  </div>
                )}

                <form className="directory-form" style={{ marginTop: 12, display: 'grid', gap: 8 }} onSubmit={(e) => { e.preventDefault(); void saveClinical(amendOpen ? 'amend' : 'draft') }}>
                  {amendOpen && (
                    <label>{t('Amendment reason (required)')}<input required minLength={3} placeholder={t('Reason for clinical amendment')} value={amendReason} onChange={(e) => setAmendReason(e.target.value)} /></label>
                  )}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(100px,1fr))', gap: 6 }}>
                    <label>{t('BP')}<input disabled={clinicalLocked} placeholder="120/80" value={clinical.vitals.bloodPressure} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, bloodPressure: e.target.value } })} /></label>
                    <label>{t('Pulse')}<input disabled={clinicalLocked} type="number" min="20" max="250" value={clinical.vitals.pulseRate} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, pulseRate: e.target.value } })} /></label>
                    <label>{t('Temp (°C)')}<input disabled={clinicalLocked} type="number" step="0.1" min="30" max="45" value={clinical.vitals.temperatureC} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, temperatureC: e.target.value } })} /></label>
                    <label>{t('SpO2 (%)')}<input disabled={clinicalLocked} type="number" min="40" max="100" value={clinical.vitals.spo2} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, spo2: e.target.value } })} /></label>
                    <label>{t('Weight (kg)')}<input disabled={clinicalLocked} type="number" step="0.1" min="0.5" max="500" value={clinical.vitals.weightKg} onChange={(e) => setClinical({ ...clinical, vitals: { ...clinical.vitals, weightKg: e.target.value } })} /></label>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <label>{t('Visit type')}
                      <select disabled={clinicalLocked} value={clinical.visitType} onChange={(e) => setClinical({ ...clinical, visitType: e.target.value })}>
                        <option value="">{t('Select visit type')}</option>
                        {VISIT_TYPES.map((vt) => <option key={vt.value} value={vt.value}>{vt.label}</option>)}
                      </select>
                    </label>
                    <label>{t('Allergy status')}
                      <select disabled={clinicalLocked} value={clinical.allergyStatus} onChange={(e) => setClinical({ ...clinical, allergyStatus: e.target.value })}>
                        {ALLERGY_STATUSES.map((al) => <option key={al.value} value={al.value}>{al.label}</option>)}
                      </select>
                    </label>
                  </div>
                  {clinical.visitType === 'accident' && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <label>{t('Accident date')}<input disabled={clinicalLocked} type="date" value={clinical.conditionalDetails?.accidentDate || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, accidentDate: e.target.value } })} /></label>
                      <label>{t('Injury type')}<input disabled={clinicalLocked} value={clinical.conditionalDetails?.injuryType || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, injuryType: e.target.value } })} /></label>
                    </div>
                  )}
                  {clinical.visitType === 'surgery' && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <label>{t('Procedure name')}<input disabled={clinicalLocked} value={clinical.conditionalDetails?.procedureName || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, procedureName: e.target.value } })} /></label>
                      <label>{t('Anesthesia type')}<input disabled={clinicalLocked} value={clinical.conditionalDetails?.anesthesiaType || ''} onChange={(e) => setClinical({ ...clinical, conditionalDetails: { ...clinical.conditionalDetails, anesthesiaType: e.target.value } })} /></label>
                    </div>
                  )}
                  <label>{t('Chief complaints')}<input disabled={clinicalLocked} value={clinical.chiefComplaints} onChange={(e) => setClinical({ ...clinical, chiefComplaints: e.target.value })} /></label>
                  <label>{t('Medical condition / disease')}<input disabled={clinicalLocked} value={clinical.medicalCondition} onChange={(e) => setClinical({ ...clinical, medicalCondition: e.target.value })} /></label>
                  <label>{t('Symptoms')}<textarea disabled={clinicalLocked} rows="2" value={clinical.symptoms} onChange={(e) => setClinical({ ...clinical, symptoms: e.target.value })} /></label>
                  <label>{t('Examination findings')}<textarea disabled={clinicalLocked} rows="2" value={clinical.examinationFindings} onChange={(e) => setClinical({ ...clinical, examinationFindings: e.target.value })} /></label>
                  <label>{t('Diagnosis')}<input disabled={clinicalLocked} value={clinical.diagnosis} onChange={(e) => setClinical({ ...clinical, diagnosis: e.target.value })} /></label>
                  <label>{t('Treatment details')}<textarea disabled={clinicalLocked} rows="2" value={clinical.treatmentDetails} onChange={(e) => setClinical({ ...clinical, treatmentDetails: e.target.value })} /></label>
                  <label>{t('Clinical notes')}<textarea disabled={clinicalLocked} rows="2" value={clinical.clinicalNotes} onChange={(e) => setClinical({ ...clinical, clinicalNotes: e.target.value })} /></label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
                    <label>{t('Follow-up date')}<input disabled={clinicalLocked} type="date" min={todayIso} value={clinical.followUpDate} onChange={(e) => setClinical({ ...clinical, followUpDate: e.target.value })} /></label>
                    <label>{t('Follow-up instructions')}<input disabled={clinicalLocked} value={clinical.followUpInstructions} onChange={(e) => setClinical({ ...clinical, followUpInstructions: e.target.value })} /></label>
                  </div>
                  {!clinicalLocked && (
                    <div className="appointment-actions">
                      {!isFinalized && (
                        <>
                          <button type="submit" className="btn-secondary" disabled={savingClinical}>{savingClinical ? t('Saving...') : t('Save draft')}</button>
                          <button type="button" className="primary-btn" disabled={savingClinical} onClick={() => saveClinical('finalize')}>{t('Finalize consultation')}</button>
                        </>
                      )}
                      {amendOpen && (
                        <>
                          <button type="submit" className="primary-btn" disabled={savingClinical}>{t('Save amendment')}</button>
                          <button type="button" className="btn-secondary" onClick={() => { setAmendOpen(false); setAmendReason('') }}>{t('Cancel')}</button>
                        </>
                      )}
                    </div>
                  )}
                </form>

                {user?.role === 'doctor' && (
                  <>
                    <div className="panel" style={{ marginTop: 12, padding: 10 }}>
                      <b>{t('Order laboratory tests')}</b>
                      {(selected.structuredRecommendedTests || []).length > 0 && (
                        <div style={{ marginTop: 6, fontSize: 13, color: '#0F766E' }}>
                          {t('Ordered')}: {selected.structuredRecommendedTests.map((st) => `${st.name} (${st.testBookingId})`).join(', ')}
                        </div>
                      )}
                      {testCatalog.length > 0 ? (
                        <>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 6, marginTop: 8, maxHeight: 140, overflowY: 'auto' }}>
                            {testCatalog.map((tc) => {
                              const already = orderedCodes.has(tc.code)
                              const checked = already || selectedTestCodes.includes(tc.code)
                              return (
                                <label key={tc.code} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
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
                          <div style={{ marginTop: 8 }}>
                            <button type="button" className="btn-secondary" disabled={orderingTests || !selectedTestCodes.length} onClick={orderSelectedTests}>
                              {orderingTests ? t('Ordering...') : t('Send test order to laboratory')}
                            </button>
                          </div>
                        </>
                      ) : <p style={{ fontSize: 13, marginTop: 6 }}>{t('No active tests in hospital catalog.')}</p>}
                    </div>

                    <div className="panel" style={{ marginTop: 12, padding: 10 }}>
                      <b>{t('Admission recommendation')}</b>
                      {selected.admissionRecommendationRef ? (
                        <p style={{ marginTop: 6, fontSize: 13, color: '#0F766E' }}>
                          {t('Tracked admission request')}: <b>{selected.admissionRecommendationRef}</b> — {selected.admissionRecommendationReason}
                        </p>
                      ) : (
                        <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                          <select value={admissionCategory} onChange={(e) => setAdmissionCategory(e.target.value)}>
                            <option value="general_ward">{t('General Ward')}</option>
                            <option value="semi_private">{t('Semi-Private')}</option>
                            <option value="private_room">{t('Private Room')}</option>
                            <option value="icu">{t('ICU')}</option>
                          </select>
                          <input placeholder={t('Admission recommendation reason')} value={clinical.admissionRecommendationReason} onChange={(e) => setClinical({ ...clinical, admissionRecommended: true, admissionRecommendationReason: e.target.value })} />
                          <button type="button" className="btn-secondary" disabled={submittingAdmission} onClick={submitAdmissionRecommendation}>
                            {submittingAdmission ? t('Submitting...') : t('Send admission request to ward')}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="panel" style={{ marginTop: 12, padding: 10 }}>
                      <b>{t('Digital prescription')}</b>
                      {patientPrescriptions.map((rx) => (
                        <div key={rx._id} style={{ marginTop: 6, fontSize: 13, borderBottom: '1px solid #E2E8F0', paddingBottom: 6 }}>
                          <span>{rx.consultationReference || 'Rx'} · <b>{rx.status}</b> (Rev {rx.revisionNumber || 1})</span>
                          {rx.status === 'draft' && (
                            <button type="button" className="text-link" style={{ marginLeft: 8 }} onClick={() => finalizeDraftPrescription(rx._id)}>{t('Finalize')}</button>
                          )}
                          <div>{(rx.items || []).map((it, idx) => (
                            <span key={idx} style={{ display: 'block' }}>{it.medicineName} {it.strength} · {it.dosage} {it.frequency} {it.duration} (Qty {it.quantity})</span>
                          ))}</div>
                        </div>
                      ))}
                      {rxItems.map((item, idx) => (
                        <div key={idx} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 6, marginTop: 8 }}>
                          <select value={item.medicine} onChange={(e) => { const next = [...rxItems]; const med = medicines.find((m) => m._id === e.target.value); next[idx] = { ...item, medicine: e.target.value, strength: med?.strength || item.strength }; setRxItems(next) }}>
                            <option value="">{t('Select medicine')}</option>
                            {medicines.map((m) => <option key={m._id} value={m._id}>{m.name} {m.strength}</option>)}
                          </select>
                          <input placeholder={t('Strength')} value={item.strength} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, strength: e.target.value }; setRxItems(next) }} />
                          <input placeholder={t('Dosage (e.g. 1 tab)')} value={item.dosage} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, dosage: e.target.value }; setRxItems(next) }} />
                          <input placeholder={t('Frequency (e.g. BD)')} value={item.frequency} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, frequency: e.target.value }; setRxItems(next) }} />
                          <input placeholder={t('Route')} value={item.route} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, route: e.target.value }; setRxItems(next) }} />
                          <input placeholder={t('Duration (e.g. 5 days)')} value={item.duration} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, duration: e.target.value }; setRxItems(next) }} />
                          <input type="number" min="1" placeholder={t('Qty')} value={item.quantity} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, quantity: e.target.value }; setRxItems(next) }} />
                          <input placeholder={t('Instructions')} value={item.instructions} onChange={(e) => { const next = [...rxItems]; next[idx] = { ...item, instructions: e.target.value }; setRxItems(next) }} />
                        </div>
                      ))}
                      <div className="appointment-actions" style={{ marginTop: 8 }}>
                        <button type="button" className="btn-secondary" onClick={() => setRxItems([...rxItems, { medicine: '', strength: '', dosage: '', frequency: '', route: 'Oral', duration: '', quantity: 1, instructions: '' }])}>{t('Add medicine')}</button>
                        <button type="button" className="btn-secondary" disabled={savingRx} onClick={() => submitPrescription('draft')}>{t('Save draft')}</button>
                        <button type="button" className="primary-btn" disabled={savingRx} onClick={() => submitPrescription('active')}>{t('Finalize & send to pharmacy')}</button>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}

            {['pending', 'confirmed'].includes(selected.bookingStatus) && (
              <>
                <form className="appointment-actions" onSubmit={saveReschedule}>
                  <input required type="date" min={todayIso} aria-label={t('Reschedule date')} value={reschedule.date} onChange={(e) => setReschedule({ ...reschedule, date: e.target.value })} />
                  <input required type="time" aria-label={t('Reschedule time')} value={reschedule.slotStart} onChange={(e) => setReschedule({ ...reschedule, slotStart: e.target.value })} />
                  <button className="btn-secondary">{t('Reschedule')}</button>
                </form>
                <div className="appointment-actions">
                  <button className="hospital-action deactivate" onClick={() => changeStatus(selected, 'cancelled')}>{t('Cancel')}</button>
                  <button className="btn-secondary" onClick={() => changeStatus(selected, 'no_show')}>{t('No show')}</button>
                  <button className="primary-btn" onClick={() => changeStatus(selected, 'completed')}>{t('Complete')}</button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
