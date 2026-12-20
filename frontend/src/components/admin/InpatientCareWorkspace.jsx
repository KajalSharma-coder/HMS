import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, ClipboardCheck, Pill, RefreshCw, Search, ShieldAlert, Stethoscope, UserCheck } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { translate } from '../../i18n/messages'
import './WorkspaceModules.css'

const t = (key, values) => translate(document.documentElement.lang, key, values)

export default function InpatientCareWorkspace({ initialAdmissionId = '', initialTab = 'vitals', initialMarId = '', initialHandoverId = '', onNavigate }) {
  const { user } = useAuth()
  const isSuperAdmin = user?.role === 'super_admin'
  const [hospitals, setHospitals] = useState([])
  const [selectedHospitalId, setSelectedHospitalId] = useState('')
  const activeHospitalId = isSuperAdmin ? selectedHospitalId : ''
  useEffect(() => {
    if (!isSuperAdmin) return
    api.get('/hospitals?limit=100').then(({ data }) => {
      const list = (data?.data?.hospitals || []).filter((h) => h.isActive !== false)
      setHospitals(list)
      setSelectedHospitalId((cur) => cur || list[0]?._id || list[0]?.id || '')
    }).catch(() => {})
  }, [isSuperAdmin])
  const role = user?.role || ''
  const isDoctor = role === 'doctor'
  const isNurse = role === 'nursing_staff'
  const canManageTeam = ['hospital_admin', 'super_admin', 'ward_manager'].includes(role)

  const [admissions, setAdmissions] = useState([])
  const [selectedId, setSelectedId] = useState(initialAdmissionId || '')
  const [wardFilter, setWardFilter] = useState('all')
  const [patientSearch, setPatientSearch] = useState('')
  const [care, setCare] = useState(null)
  const [handovers, setHandovers] = useState([])
  const [nurses, setNurses] = useState([])
  const [tab, setTab] = useState(initialTab || 'vitals')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Forms
  const [vitalForm, setVitalForm] = useState({ temperature: '', temperatureUnit: 'C', pulse: '', respiratoryRate: '', bloodPressureSystolic: '', bloodPressureDiastolic: '', oxygenSaturation: '', notes: '', escalatedToDoctor: false })
  const [obsText, setObsText] = useState('')
  const [obsEscalate, setObsEscalate] = useState(false)
  const [roundNote, setRoundNote] = useState('')
  const [orderForm, setOrderForm] = useState({ medicationName: '', dose: '', route: 'Oral', frequency: 'BD', duration: '3 days', instructions: '', scheduledTimes: '08:00,20:00', doctorConfirmedSchedule: true })
  const [taskTitle, setTaskTitle] = useState('')
  const [handoverForm, setHandoverForm] = useState({ shiftLabel: 'Morning -> Evening', handoverNotes: '' })
  const [marReason, setMarReason] = useState('')

  const hQuery = activeHospitalId ? `?hospital=${encodeURIComponent(activeHospitalId)}` : ''

  const loadList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [admRes, hoRes, nurseRes] = await Promise.all([
        api.get(`/inpatient/admissions${hQuery}`),
        (isNurse || role === 'hospital_admin' || role === 'super_admin') ? api.get(`/inpatient/handovers${hQuery}`).catch(() => ({ data: { data: { handovers: [] } } })) : Promise.resolve({ data: { data: { handovers: [] } } }),
        canManageTeam ? api.get(`/inpatient/nurses${hQuery}`).catch(() => ({ data: { data: { nurses: [] } } })) : Promise.resolve({ data: { data: { nurses: [] } } }),
      ])
      const list = admRes?.data?.data?.admissions || []
      setAdmissions(list)
      setHandovers(hoRes?.data?.data?.handovers || [])
      setNurses(nurseRes?.data?.data?.nurses || [])
      if (!selectedId && list.length) {
        setSelectedId(initialAdmissionId || list[0].admissionId)
      }
    } catch (err) {
      setError(err?.response?.data?.message || err.message || t('Unable to load inpatient admissions'))
    } finally {
      setLoading(false)
    }
  }, [hQuery, isNurse, role, canManageTeam, selectedId, initialAdmissionId])

  const loadCareRecord = useCallback(async (admId) => {
    if (!admId) { setCare(null); return }
    setLoading(true)
    setError('')
    try {
      const res = await api.get(`/inpatient/admissions/${encodeURIComponent(admId)}/care-record${hQuery}`)
      setCare(res?.data?.data || null)
    } catch (err) {
      setError(err?.response?.data?.message || err.message || t('Unable to load inpatient care record'))
      setCare(null)
    } finally {
      setLoading(false)
    }
  }, [hQuery])

  useEffect(() => {
    const id = setTimeout(() => { void loadList() }, 0)
    return () => clearTimeout(id)
  }, [loadList])
  useEffect(() => {
    if (!selectedId) return
    const id = setTimeout(() => { void loadCareRecord(selectedId) }, 0)
    return () => clearTimeout(id)
  }, [selectedId, loadCareRecord])

  const filteredAdmissions = useMemo(() => {
    if (wardFilter === 'all') return admissions
    return admissions.filter((a) => (a.room?.category || a.preferredCategory) === wardFilter)
  }, [admissions, wardFilter])

  const wardOptions = useMemo(() => {
    const set = new Set(admissions.map((a) => a.room?.category || a.preferredCategory).filter(Boolean))
    return Array.from(set)
  }, [admissions])

  async function submitVitals(e) {
    e.preventDefault()
    if (!care?.admission?.admissionId) return
    setError(''); setNotice('')
    try {
      await api.post(`/inpatient/admissions/${care.admission.admissionId}/vitals`, {
        hospital: activeHospitalId || undefined,
        temperature: vitalForm.temperature !== '' ? Number(vitalForm.temperature) : undefined,
        temperatureUnit: vitalForm.temperatureUnit,
        pulse: vitalForm.pulse !== '' ? Number(vitalForm.pulse) : undefined,
        respiratoryRate: vitalForm.respiratoryRate !== '' ? Number(vitalForm.respiratoryRate) : undefined,
        bloodPressureSystolic: vitalForm.bloodPressureSystolic !== '' ? Number(vitalForm.bloodPressureSystolic) : undefined,
        bloodPressureDiastolic: vitalForm.bloodPressureDiastolic !== '' ? Number(vitalForm.bloodPressureDiastolic) : undefined,
        oxygenSaturation: vitalForm.oxygenSaturation !== '' ? Number(vitalForm.oxygenSaturation) : undefined,
        notes: vitalForm.notes,
        escalatedToDoctor: vitalForm.escalatedToDoctor,
      })
      setVitalForm({ temperature: '', temperatureUnit: 'C', pulse: '', respiratoryRate: '', bloodPressureSystolic: '', bloodPressureDiastolic: '', oxygenSaturation: '', notes: '', escalatedToDoctor: false })
      setNotice(t('Vitals recorded'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function submitObservation(e) {
    e.preventDefault()
    if (!care?.admission?.admissionId || !obsText.trim()) return
    setError(''); setNotice('')
    try {
      await api.post(`/inpatient/admissions/${care.admission.admissionId}/observations`, {
        hospital: activeHospitalId || undefined,
        content: obsText.trim(),
        escalatedToDoctor: obsEscalate,
      })
      setObsText(''); setObsEscalate(false)
      setNotice(t('Observation recorded'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function submitDoctorNote(e) {
    e.preventDefault()
    if (!care?.admission?.admissionId || !roundNote.trim()) return
    setError(''); setNotice('')
    try {
      await api.post(`/inpatient/admissions/${care.admission.admissionId}/doctor-notes`, {
        hospital: activeHospitalId || undefined,
        content: roundNote.trim(),
      })
      setRoundNote('')
      setNotice(t('Round progress note saved'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function submitOrder(e) {
    e.preventDefault()
    if (!care?.admission?.admissionId || !orderForm.medicationName.trim()) return
    setError(''); setNotice('')
    try {
      const times = orderForm.scheduledTimes.split(',').map((s) => s.trim()).filter(Boolean)
      await api.post(`/inpatient/admissions/${care.admission.admissionId}/orders`, {
        hospital: activeHospitalId || undefined,
        ...orderForm,
        scheduledTimes: times,
      })
      setOrderForm({ medicationName: '', dose: '', route: 'Oral', frequency: 'BD', duration: '3 days', instructions: '', scheduledTimes: '08:00,20:00', doctorConfirmedSchedule: true })
      setNotice(t('Treatment order created'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function discontinueOrder(orderId) {
    setError(''); setNotice('')
    try {
      await api.patch(`/inpatient/orders/${orderId}`, {
        hospital: activeHospitalId || undefined,
        action: 'discontinue',
        reason: 'Discontinued during doctor round',
      })
      setNotice(t('Order discontinued'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function recordMar(marId, status) {
    setError(''); setNotice('')
    if (status !== 'given' && !marReason.trim()) {
      setError(t('Enter a reason before marking delayed, withheld, missed, or refused'))
      return
    }
    try {
      await api.post(`/inpatient/mar/${marId}/record`, {
        hospital: activeHospitalId || undefined,
        status,
        reason: status === 'given' ? '' : marReason.trim(),
        idempotencyKey: `mar-${marId}-${status}-${Date.now()}`,
      })
      setMarReason('')
      setNotice(t('Medication administration updated'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function addCareTask(e) {
    e.preventDefault()
    if (!care?.admission?.admissionId || !taskTitle.trim()) return
    setError(''); setNotice('')
    try {
      await api.post(`/inpatient/admissions/${care.admission.admissionId}/care-tasks`, {
        hospital: activeHospitalId || undefined,
        title: taskTitle.trim(),
      })
      setTaskTitle('')
      setNotice(t('Care task added'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function completeCareTask(taskId) {
    setError(''); setNotice('')
    try {
      await api.patch(`/inpatient/care-tasks/${taskId}/complete`, { hospital: activeHospitalId || undefined })
      setNotice(t('Care task completed'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  async function submitHandover(e) {
    e.preventDefault()
    if (!handoverForm.handoverNotes.trim()) return
    setError(''); setNotice('')
    try {
      await api.post('/inpatient/handovers', {
        hospital: activeHospitalId || undefined,
        wardCategory: wardFilter,
        shiftLabel: handoverForm.shiftLabel,
        handoverNotes: handoverForm.handoverNotes.trim(),
      })
      setHandoverForm({ shiftLabel: 'Morning -> Evening', handoverNotes: '' })
      setNotice(t('Shift handover submitted'))
      await loadList()
    } catch (err) { setError(err.message) }
  }

  async function acknowledgeHandover(id) {
    setError(''); setNotice('')
    try {
      await api.patch(`/inpatient/handovers/${id}/acknowledge`, { hospital: activeHospitalId || undefined })
      setNotice(t('Shift handover acknowledged'))
      await loadList()
    } catch (err) { setError(err.message) }
  }

  async function assignNurse(nurseId) {
    if (!care?.admission?.admissionId || !nurseId) return
    setError(''); setNotice('')
    try {
      const current = (care.admission.assignedNurses || []).map((n) => n._id)
      const next = current.includes(nurseId) ? current.filter((id) => id !== nurseId) : [...current, nurseId]
      await api.patch(`/inpatient/admissions/${care.admission.admissionId}/care-team`, {
        hospital: activeHospitalId || undefined,
        assignedNurses: next,
      })
      setNotice(t('Care team updated'))
      await loadCareRecord(care.admission.admissionId)
    } catch (err) { setError(err.message) }
  }

  const adm = care?.admission
  const q = patientSearch.trim().toLowerCase()
  const visibleAdmissions = useMemo(() => (
    filteredAdmissions.filter((a) => !q || [a.patient?.fullName, a.patient?.patientId, a.admissionId, a.bed?.bedNumber, a.room?.roomNumber].some((v) => String(v || '').toLowerCase().includes(q)))
  ), [filteredAdmissions, q])

  return (
    <div className="hd-page ws-shell">
      <div className="ws-header">
        <div>
          <h1>{t('Inpatient Care & Nursing Workspace')}</h1>
          <p>{t('Vitals, Medication Administration (MAR), Doctor Rounds, Care Tasks & Shift Handover')}</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <select aria-label={t('Ward filter')} value={wardFilter} onChange={(e) => setWardFilter(e.target.value)}>
            <option value="all">{t('All wards')}</option>
            {wardOptions.map((w) => <option key={w} value={w}>{w.replace(/_/g, ' ')}</option>)}
          </select>
          {isSuperAdmin && hospitals.length > 0 && (
            <select aria-label={t('Select hospital')} value={selectedHospitalId} onChange={(e) => setSelectedHospitalId(e.target.value)}>
              {hospitals.map((h) => <option key={h._id || h.id} value={h._id || h.id}>{h.name}</option>)}
            </select>
          )}
          <button type="button" className="btn-secondary" onClick={() => { loadList(); if (selectedId) loadCareRecord(selectedId) }} disabled={loading}>
            <RefreshCw size={14} /> {t('Refresh')}
          </button>
        </div>
      </div>

      <div className="ws-kpi-grid">
        <article className="ws-kpi"><small>{t('Assigned patients')}</small><strong>{filteredAdmissions.length}</strong></article>
        <article className="ws-kpi"><small>{t('Medication tasks')}</small><strong>{(care?.marTasks || []).filter((m) => m.status === 'scheduled' || m.status === 'delayed').length}</strong></article>
        <article className="ws-kpi"><small>{t('Pending care tasks')}</small><strong>{(care?.careTasks || []).filter((ct) => ct.status !== 'completed').length}</strong></article>
        <article className="ws-kpi"><small>{t('Shift handovers')}</small><strong>{handovers.length}</strong></article>
      </div>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}

      <div className="ws-split">
        <aside className="ws-panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Search size={15} color="#64748b" />
            <input
              type="search"
              aria-label={t('Search assigned patients')}
              placeholder={t('Search patient, ID or bed')}
              value={patientSearch}
              onChange={(e) => setPatientSearch(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>
          {visibleAdmissions.length === 0 ? (
            <p className="hd-empty">{loading ? t('Loading inpatient records...') : t('No admitted patients assigned in this filter.')}</p>
          ) : (
            <div className="ws-patient-list">
              {visibleAdmissions.map((a) => (
                <button
                  key={a._id}
                  type="button"
                  className={`ws-patient-card ${selectedId === a.admissionId ? 'active' : ''}`}
                  onClick={() => setSelectedId(a.admissionId)}
                >
                  <strong style={{ fontSize: 13.5, color: '#0f172a' }}>{a.patient?.fullName}</strong>
                  <small style={{ color: '#475569' }}>{a.patient?.patientId} · {a.admissionId}</small>
                  <small style={{ color: '#0f766e', fontWeight: 600 }}>
                    {a.room?.roomNumber || '-'} / {a.bed?.bedNumber || '-'} · {(a.room?.category || a.preferredCategory || '').replace(/_/g, ' ')}
                  </small>
                </button>
              ))}
            </div>
          )}
        </aside>

        <div style={{ display: 'grid', gap: 14 }}>
          {!adm ? (
            <div className="ws-panel">
              <p className="hd-empty">{loading ? t('Loading inpatient records...') : t('Select an assigned patient to open their care workspace.')}</p>
            </div>
          ) : (
            <>
              <div className="ws-panel" style={{ position: 'sticky', top: 10, zIndex: 4, display: 'flex', flexWrap: 'wrap', gap: '16px', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 4px 12px rgba(15, 23, 42, 0.06)' }}>
                <div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '1.05rem' }}>{adm.patient?.fullName}</strong>
                    <span className="hd-status confirmed">{adm.patient?.patientId}</span>
                    <span className="hd-status pending">{adm.admissionId}</span>
                    {(() => {
                      const overdueCount = (care.marTasks || []).filter((m) => m.status === 'scheduled' && m.scheduledTime && new Date(m.scheduledTime) < new Date()).length
                      const escalatedCount = (care.vitals || []).filter((v) => v.escalatedToDoctor).length + (care.notes || []).filter((n) => n.escalatedToDoctor).length
                      return (overdueCount > 0 || escalatedCount > 0) ? (
                        <span className="hd-status" style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}>
                          <AlertTriangle size={12} style={{ marginRight: 4 }} />
                          {t('Clinical alerts')}: {overdueCount + escalatedCount}
                        </span>
                      ) : null
                    })()}
                  </div>
                  <div className="muted-copy" style={{ marginTop: '4px' }}>
                    {t('Ward / Bed')}: {adm.room?.roomNumber || '-'} / {adm.bed?.bedNumber || '-'} ({(adm.room?.category || adm.preferredCategory || '').replace(/_/g, ' ')}) · {t('Doctor')}: {adm.assignedDoctor?.fullName || '—'}
                  </div>
                  <div style={{ marginTop: '6px', color: (adm.allergies || []).length ? '#b91c1c' : '#475569', fontSize: '0.86rem', display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <ShieldAlert size={14} />
                    {(adm.allergies || []).length > 0
                      ? `${t('Allergies')}: ${adm.allergies.map((al) => `${al.substance}${al.severity ? ` (${al.severity})` : ''}`).join(', ')}`
                      : t('No known allergies')}
                  </div>
                </div>
                {canManageTeam && nurses.length > 0 && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className="muted-copy">{t('Assigned nurses')}:</span>
                    {nurses.map((n) => {
                      const active = (adm.assignedNurses || []).some((an) => String(an._id) === String(n._id))
                      return (
                        <button key={n._id} type="button" className={active ? 'primary-btn' : 'secondary-btn'} style={{ padding: '4px 10px', fontSize: '0.82rem' }} onClick={() => assignNurse(n._id)}>
                          <UserCheck size={12} /> {n.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="ws-tabs">
                {[
                  { id: 'vitals', label: t('Vitals & Allergies'), icon: Activity },
                  { id: 'mar', label: t('Orders & MAR'), icon: Pill },
                  { id: 'notes', label: t('Observations & Rounds'), icon: Stethoscope },
                  { id: 'tasks', label: t('Care Tasks & Handover'), icon: ClipboardCheck },
                  { id: 'records', label: t('Labs, Pharmacy & Discharge'), icon: AlertTriangle },
                ].map((item) => {
                  const Icon = item.icon
                  return (
                    <button key={item.id} type="button" className={`ws-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
                      <Icon size={14} /> {item.label}
                    </button>
                  )
                })}
              </div>

          {tab === 'vitals' && (
            <div className="hd-two-col">
              <form className="card-panel" onSubmit={submitVitals} style={{ display: 'grid', gap: '10px' }}>
                <h3 style={{ margin: 0 }}>{t('Record Inpatient Vitals')}</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                  <label>{t('Temperature (°C)')}<input type="number" step="0.1" value={vitalForm.temperature} onChange={(e) => setVitalForm({ ...vitalForm, temperature: e.target.value })} /></label>
                  <label>{t('Pulse (bpm)')}<input type="number" value={vitalForm.pulse} onChange={(e) => setVitalForm({ ...vitalForm, pulse: e.target.value })} /></label>
                  <label>{t('BP Systolic')}<input type="number" value={vitalForm.bloodPressureSystolic} onChange={(e) => setVitalForm({ ...vitalForm, bloodPressureSystolic: e.target.value })} /></label>
                  <label>{t('BP Diastolic')}<input type="number" value={vitalForm.bloodPressureDiastolic} onChange={(e) => setVitalForm({ ...vitalForm, bloodPressureDiastolic: e.target.value })} /></label>
                  <label>{t('Resp. Rate')}<input type="number" value={vitalForm.respiratoryRate} onChange={(e) => setVitalForm({ ...vitalForm, respiratoryRate: e.target.value })} /></label>
                  <label>{t('SpO2 (%)')}<input type="number" value={vitalForm.oxygenSaturation} onChange={(e) => setVitalForm({ ...vitalForm, oxygenSaturation: e.target.value })} /></label>
                </div>
                <label>{t('Notes')}<input type="text" value={vitalForm.notes} onChange={(e) => setVitalForm({ ...vitalForm, notes: e.target.value })} /></label>
                <label style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input type="checkbox" checked={vitalForm.escalatedToDoctor} onChange={(e) => setVitalForm({ ...vitalForm, escalatedToDoctor: e.target.checked })} />
                  {t('Escalate concerning observation to treating doctor')}
                </label>
                <button type="submit" className="primary-btn">{t('Save vitals')}</button>
              </form>

              <div className="card-panel">
                <h3 style={{ marginTop: 0 }}>{t('Vitals History')}</h3>
                {(care.vitals || []).length === 0 ? <p className="hd-empty">{t('No vitals recorded yet.')}</p> : (
                  <div className="hd-list">
                    {care.vitals.map((v) => (
                      <div key={v._id} className="hd-appt-row">
                        <div className="hd-appt-main">
                          <b>
                            {v.temperature?.value != null ? `${v.temperature.value}°${v.temperature.unit} · ` : ''}
                            {v.pulse != null ? `HR ${v.pulse} · ` : ''}
                            {v.bloodPressureSystolic != null ? `BP ${v.bloodPressureSystolic}/${v.bloodPressureDiastolic ?? '-'} · ` : ''}
                            {v.oxygenSaturation != null ? `SpO2 ${v.oxygenSaturation}%` : ''}
                          </b>
                          <small>{v.recordedBy?.name || 'Staff'} · {new Date(v.recordedAt).toLocaleString()}</small>
                          {v.isAlert && <small style={{ color: '#b91c1c' }}>{t('Alert')}: {(v.alertReasons || []).join(', ')}</small>}
                        </div>
                        <span className={`hd-status ${v.isAlert ? 'pending' : 'confirmed'}`}>{v.isAlert ? t('Alert') : t('Normal')}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'mar' && (
            <div style={{ display: 'grid', gap: '16px' }}>
              {isDoctor && (
                <form className="card-panel" onSubmit={submitOrder} style={{ display: 'grid', gap: '10px' }}>
                  <h3 style={{ margin: 0 }}>{t('Create Doctor Treatment Order & MAR Schedule')}</h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '8px' }}>
                    <label>{t('Medication / Order')}<input required value={orderForm.medicationName} onChange={(e) => setOrderForm({ ...orderForm, medicationName: e.target.value })} /></label>
                    <label>{t('Dose')}<input value={orderForm.dose} onChange={(e) => setOrderForm({ ...orderForm, dose: e.target.value })} placeholder="500mg" /></label>
                    <label>{t('Route')}<input value={orderForm.route} onChange={(e) => setOrderForm({ ...orderForm, route: e.target.value })} /></label>
                    <label>{t('Frequency')}<input value={orderForm.frequency} onChange={(e) => setOrderForm({ ...orderForm, frequency: e.target.value })} /></label>
                    <label>{t('Scheduled times (comma-separated)')}<input value={orderForm.scheduledTimes} onChange={(e) => setOrderForm({ ...orderForm, scheduledTimes: e.target.value })} /></label>
                  </div>
                  <label>{t('Administration instructions')}<input value={orderForm.instructions} onChange={(e) => setOrderForm({ ...orderForm, instructions: e.target.value })} /></label>
                  <button type="submit" className="primary-btn">{t('Confirm order & generate MAR schedule')}</button>
                </form>
              )}

              <div className="card-panel">
                <h3 style={{ marginTop: 0 }}>{t('Active & Historical Treatment Orders')}</h3>
                {(care.orders || []).length === 0 ? <p className="hd-empty">{t('No treatment orders recorded yet.')}</p> : (
                  <div className="hd-list">
                    {care.orders.map((o) => (
                      <div key={o._id} className="hd-appt-row">
                        <div className="hd-appt-main">
                          <b>{o.medicationName} {o.dose ? `· ${o.dose}` : ''} ({o.route || 'Oral'})</b>
                          <small>{o.frequency} · {o.instructions || t('No special instructions')} · {t('Slots')}: {(o.scheduledTimes || []).join(', ') || '—'}</small>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <span className={`hd-status ${o.status === 'discontinued' ? 'pending' : 'confirmed'}`}>{o.status}</span>
                          {isDoctor && o.status !== 'discontinued' && (
                            <button type="button" className="secondary-btn" onClick={() => discontinueOrder(o._id)}>{t('Discontinue')}</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="card-panel">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <h3 style={{ margin: 0 }}>{t('Medication Administration Record (MAR)')}</h3>
                  <input type="text" placeholder={t('Reason if delayed / withheld / missed / refused')} value={marReason} onChange={(e) => setMarReason(e.target.value)} style={{ minWidth: '260px' }} />
                </div>
                {(care.marTasks || []).length === 0 ? <p className="hd-empty">{t('No scheduled medication doses.')}</p> : (
                  <div className="hd-list" style={{ marginTop: '10px' }}>
                    {care.marTasks.map((m) => (
                      <div key={m._id} className="hd-appt-row" style={initialMarId && String(m._id) === String(initialMarId) ? { outline: '2px solid #087e8b', borderRadius: '8px', background: '#f0fdfa' } : undefined}>
                        <div className="hd-appt-main">
                          <b>{m.medicationName} {m.dose} · {m.scheduledSlot}</b>
                          <small>{m.route} · {m.instructions || '—'}{m.administeredBy ? ` · ${m.administeredBy.name}` : ''}{m.reason ? ` · ${m.reason}` : ''}</small>
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span className={`hd-status ${m.status === 'given' ? 'confirmed' : 'pending'}`}>{m.status}</span>
                          {['scheduled', 'delayed'].includes(m.status) && (isNurse || role === 'hospital_admin') && (
                            <>
                              <button type="button" className="primary-btn" style={{ padding: '4px 10px' }} onClick={() => recordMar(m._id, 'given')}>{t('Given')}</button>
                              {m.status === 'scheduled' && <button type="button" className="secondary-btn" style={{ padding: '4px 8px' }} onClick={() => recordMar(m._id, 'delayed')}>{t('Delayed')}</button>}
                              <button type="button" className="secondary-btn" style={{ padding: '4px 8px' }} onClick={() => recordMar(m._id, 'withheld')}>{t('Withheld')}</button>
                              <button type="button" className="secondary-btn" style={{ padding: '4px 8px' }} onClick={() => recordMar(m._id, 'refused')}>{t('Refused')}</button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'notes' && (
            <div className="hd-two-col">
              <div className="card-panel" style={{ display: 'grid', gap: '12px' }}>
                {isDoctor ? (
                  <form onSubmit={submitDoctorNote} style={{ display: 'grid', gap: '8px' }}>
                    <h3 style={{ margin: 0 }}>{t('Doctor Round Progress Note')}</h3>
                    <textarea rows={3} value={roundNote} onChange={(e) => setRoundNote(e.target.value)} placeholder={t('Clinical assessment and round progress...')} />
                    <button type="submit" className="primary-btn">{t('Save round note')}</button>
                  </form>
                ) : (
                  <form onSubmit={submitObservation} style={{ display: 'grid', gap: '8px' }}>
                    <h3 style={{ margin: 0 }}>{t('Nursing Observation')}</h3>
                    <textarea rows={3} value={obsText} onChange={(e) => setObsText(e.target.value)} placeholder={t('Document patient observation and care response...')} />
                    <label style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input type="checkbox" checked={obsEscalate} onChange={(e) => setObsEscalate(e.target.checked)} />
                      {t('Escalate to treating doctor')}
                    </label>
                    <button type="submit" className="primary-btn">{t('Save observation')}</button>
                  </form>
                )}
              </div>

              <div className="card-panel">
                <h3 style={{ marginTop: 0 }}>{t('Observations & Doctor Rounds')}</h3>
                {(care.notes || []).length === 0 ? <p className="hd-empty">{t('No notes recorded yet.')}</p> : (
                  <div className="hd-list">
                    {care.notes.map((n) => (
                      <div key={n._id} className="hd-appt-row">
                        <div className="hd-appt-main">
                          <b>{n.noteType.replace(/_/g, ' ')} · {n.author?.name || 'Staff'}</b>
                          <p style={{ margin: '4px 0' }}>{n.content}</p>
                          <small>{new Date(n.createdAt).toLocaleString()}</small>
                        </div>
                        {n.escalatedToDoctor && <span className="hd-status pending">{t('Escalated')}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'tasks' && (
            <div className="hd-two-col">
              <div className="card-panel" style={{ display: 'grid', gap: '10px' }}>
                <h3 style={{ margin: 0 }}>{t('Nursing Care Tasks')}</h3>
                <form onSubmit={addCareTask} style={{ display: 'flex', gap: '8px' }}>
                  <input value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder={t('New nursing care task...')} style={{ flex: 1 }} />
                  <button type="submit" className="primary-btn">{t('Add')}</button>
                </form>
                {(care.careTasks || []).length === 0 ? <p className="hd-empty">{t('No care tasks scheduled.')}</p> : (
                  <div className="hd-list">
                    {care.careTasks.map((ct) => (
                      <div key={ct._id} className="hd-appt-row">
                        <div className="hd-appt-main">
                          <b>{ct.title}</b>
                          <small>{ct.category} · {ct.status}</small>
                        </div>
                        {ct.status === 'pending' && (
                          <button type="button" className="secondary-btn" onClick={() => completeCareTask(ct._id)}>{t('Complete')}</button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="card-panel" style={{ display: 'grid', gap: '10px' }}>
                <h3 style={{ margin: 0 }}>{t('Shift Handover')}</h3>
                <form onSubmit={submitHandover} style={{ display: 'grid', gap: '8px' }}>
                  <input value={handoverForm.shiftLabel} onChange={(e) => setHandoverForm({ ...handoverForm, shiftLabel: e.target.value })} placeholder={t('Shift label')} />
                  <textarea rows={2} value={handoverForm.handoverNotes} onChange={(e) => setHandoverForm({ ...handoverForm, handoverNotes: e.target.value })} placeholder={t('Summary of active patients, alerts & pending tasks...')} />
                  <button type="submit" className="primary-btn">{t('Submit handover')}</button>
                </form>
                <div className="hd-list">
                  {handovers.map((h) => (
                    <div key={h._id} className="hd-appt-row" style={initialHandoverId && String(h._id) === String(initialHandoverId) ? { outline: '2px solid #087e8b', borderRadius: '8px', background: '#f0fdfa' } : undefined}>
                      <div className="hd-appt-main">
                        <b>{h.shiftLabel} · {h.outgoingNurse?.name || 'Nurse'}</b>
                        <p style={{ margin: '4px 0' }}>{h.handoverNotes}</p>
                      </div>
                      {h.status === 'submitted' ? (
                        <button type="button" className="secondary-btn" onClick={() => acknowledgeHandover(h._id)}>{t('Acknowledge')}</button>
                      ) : <span className="hd-status confirmed">{t('Acknowledged')}</span>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'records' && (
            <div className="hd-two-col">
              <div className="card-panel">
                <h3 style={{ marginTop: 0 }}>{t('Inpatient Laboratory Orders & Reports')}</h3>
                {(care.testBookings || []).length === 0 ? <p className="hd-empty">{t('No laboratory orders for this admission.')}</p> : (
                  <div className="hd-list">
                    {care.testBookings.map((tb) => (
                      <div key={tb._id} className="hd-appt-row">
                        <div className="hd-appt-main">
                          <b>{tb.bookingId} · {(tb.items || []).map((i) => i.name).join(', ')}</b>
                          <small>{tb.workflowStage || tb.bookingStatus} · {tb.paymentStatus}</small>
                        </div>
                        <span className={`hd-status ${tb.reportPublishedAt ? 'confirmed' : 'pending'}`}>{tb.reportPublishedAt ? t('Published') : (tb.workflowStage || tb.bookingStatus)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="card-panel">
                <h3 style={{ marginTop: 0 }}>{t('Inpatient Pharmacy & Discharge')}</h3>
                {(care.dispensings || []).length === 0 ? <p className="hd-empty">{t('No inpatient pharmacy dispensings yet.')}</p> : (
                  <div className="hd-list">
                    {care.dispensings.map((d) => (
                      <div key={d._id} className="hd-appt-row">
                        <div className="hd-appt-main">
                          <b>{d.receiptNumber}</b>
                          <small>{(d.items || []).map((i) => `${i.medicineName || 'Medicine'} x${i.quantity}`).join(', ')}</small>
                        </div>
                        <span className={`hd-status ${d.paymentStatus === 'paid' ? 'confirmed' : 'pending'}`}>{d.paymentStatus}</span>
                      </div>
                    ))}
                  </div>
                )}
                {care.discharge && (
                  <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid var(--border-subtle, #e2e8f0)' }}>
                    <strong>{t('Discharge')}: {care.discharge.dischargeId} ({care.discharge.status})</strong>
                    {onNavigate && (
                      <button type="button" className="text-link" style={{ marginLeft: '8px' }} onClick={() => onNavigate('Admission & Discharge', 'Discharges')}>
                        {t('Open discharge')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
        </div>
      </div>
    </div>
  )
}

