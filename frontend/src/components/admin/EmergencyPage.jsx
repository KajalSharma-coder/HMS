import { useCallback, useEffect, useState } from 'react'
import { Plus, RefreshCw, ShieldAlert, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import './EmergencyPage.css'

const PRIORITY_LABELS = {
  immediate: 'P1 · Immediate',
  very_urgent: 'P2 · Very Urgent',
  urgent: 'P3 · Urgent',
  less_urgent: 'P4 · Less Urgent',
  non_urgent: 'P5 · Non-Urgent',
  not_yet_assessed: 'Unassessed',
}

const STATUS_LABELS = {
  arrived: 'Arrived',
  awaiting_triage: 'Awaiting triage',
  triaged: 'Triaged',
  awaiting_assessment: 'Awaiting assessment',
  under_treatment: 'Under treatment',
  under_observation: 'Under observation',
  disposition_planned: 'Disposition planned',
  admitted: 'Admitted (IPD)',
  transferred: 'Transferred',
  discharged: 'Discharged',
  closed: 'Closed',
}

const ARRIVAL_MODES = ['walk_in', 'ambulance', 'referral', 'police', 'other']
const CATEGORIES = ['trauma', 'cardiac', 'respiratory', 'neurological', 'pediatric', 'obstetric', 'toxicology', 'burn', 'surgical', 'general_emergency', 'other']

const EMPTY_REG = {
  patientId: '',
  patientName: '',
  isUnidentifiedPatient: false,
  temporaryIdentityLabel: '',
  age: '',
  gender: 'prefer_not_to_say',
  mobile: '',
  arrivalMode: 'walk_in',
  emergencyCategory: 'general_emergency',
  presentingComplaint: '',
  incidentLocation: '',
  referringFacility: '',
  accompanyingPerson: '',
  accompanyingContact: '',
  emergencyContactName: '',
  emergencyContactMobile: '',
  isMlc: false,
  mlcReference: '',
}

export default function EmergencyPage() {
  const { user } = useAuth()
  const superAdmin = user?.role === 'super_admin'
  const hasPerm = useCallback(
    (p) => superAdmin || user?.role === 'hospital_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(p),
    [superAdmin, user]
  )
  const canCreate = hasPerm('emergency:create')
  const canTriage = hasPerm('emergency:triage')
  const canClinical = hasPerm('emergency:clinical')
  const canBeds = hasPerm('emergency:beds')
  const canDispose = hasPerm('emergency:dispose')
  const canMlc = hasPerm('emergency:mlc')
  const canReports = hasPerm('emergency:reports')

  const [tab, setTab] = useState('queue')
  const [summary, setSummary] = useState(null)
  const [cases, setCases] = useState([])
  const [loading, setLoading] = useState(false)
  const [filters, setFilters] = useState({ search: '', status: 'active', priority: '', category: '' })
  const [regForm, setRegForm] = useState(EMPTY_REG)
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState(null)
  const [drawerTab, setDrawerTab] = useState('triage')
  const [triageForm, setTriageForm] = useState({ priority: 'urgent', observations: '', notes: '', changeReason: '', bpSystolic: '', bpDiastolic: '', pulse: '', spo2: '', temperatureC: '' })
  const [noteForm, setNoteForm] = useState({ noteType: 'examination', content: '', amendmentReason: '' })
  const [clinicalForm, setClinicalForm] = useState({ allergyStatus: 'unknown', diagnosis: '', treatmentPlan: '', medicalHistory: '' })
  const [dispForm, setDispForm] = useState({ type: 'discharged', receivingFacility: '', transportDetails: '', dischargeSummary: '', followUpInstructions: '', reason: '' })
  const [mlcForm, setMlcForm] = useState({ isMlc: false, mlcReference: '', incidentCategory: '', circumstances: '', policeNotified: false, policeNotificationRef: '', note: '' })
  const [availableBeds, setAvailableBeds] = useState([])
  const [selectedBedId, setSelectedBedId] = useState('')
  const [reports, setReports] = useState(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
      const [sumRes, listRes] = await Promise.all([
        api.get('/emergency/summary'),
        api.get('/emergency/cases', { params: { ...params, limit: 50 } }),
      ])
      setSummary(sumRes.data.data)
      setCases(listRes.data.data.cases || [])
    } catch {
      toast.error('Could not load emergency workspace')
    } finally {
      setLoading(false)
    }
  }, [filters])

  useEffect(() => { void loadData() }, [loadData])

  const loadReports = useCallback(async () => {
    if (!canReports) return
    try {
      const res = await api.get('/emergency/reports')
      setReports(res.data.data)
    } catch {
      toast.error('Could not load emergency reports')
    }
  }, [canReports])

  useEffect(() => {
    if (tab === 'reports') void loadReports()
  }, [tab, loadReports])

  const openCase = async (item) => {
    try {
      const res = await api.get(`/emergency/cases/${item.caseNumber}`)
      const ec = res.data.data.emergencyCase
      setSelected(ec)
      setClinicalForm({
        allergyStatus: ec.allergyStatus || 'unknown',
        diagnosis: ec.diagnosis || '',
        treatmentPlan: ec.treatmentPlan || '',
        medicalHistory: ec.medicalHistory || '',
      })
      if (canMlc && ec.mlc) {
        setMlcForm({
          isMlc: Boolean(ec.isMlc),
          mlcReference: ec.mlc.mlcReference || '',
          incidentCategory: ec.mlc.incidentCategory || '',
          circumstances: ec.mlc.circumstances || '',
          policeNotified: Boolean(ec.mlc.policeNotified),
          policeNotificationRef: ec.mlc.policeNotificationRef || '',
          note: '',
        })
      }
      if (canBeds) {
        api.get('/admissions/rooms')
          .then((r) => {
            const rooms = r.data?.data?.rooms || []
            const beds = rooms.filter((rm) => rm.isActive !== false).flatMap((rm) =>
              (rm.beds || []).filter((b) => b.status === 'available' && b.isActive !== false).map((b) => ({
                _id: b._id,
                label: `${rm.roomNumber} (${rm.category}) · ${b.bedNumber}`,
              }))
            )
            setAvailableBeds(beds)
          })
          .catch(() => setAvailableBeds([]))
      }
    } catch {
      toast.error('Could not open emergency case details')
    }
  }

  const handleRegister = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/emergency/cases', regForm)
      toast.success('Emergency case registered')
      setRegForm(EMPTY_REG)
      setTab('queue')
      await loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Registration failed')
    } finally {
      setSaving(false)
    }
  }

  const handleTriage = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/emergency/cases/${selected._id}/triage`, {
        priority: triageForm.priority,
        observations: triageForm.observations,
        notes: triageForm.notes,
        changeReason: triageForm.changeReason,
        vitals: {
          bpSystolic: triageForm.bpSystolic,
          bpDiastolic: triageForm.bpDiastolic,
          pulse: triageForm.pulse,
          spo2: triageForm.spo2,
          temperatureC: triageForm.temperatureC,
        },
      })
      setSelected(res.data.data.emergencyCase)
      toast.success('Triage recorded')
      await loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Triage update failed')
    } finally {
      setSaving(false)
    }
  }

  const handleAddNote = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      await api.post(`/emergency/cases/${selected._id}/notes`, noteForm)
      setNoteForm({ noteType: 'examination', content: '', amendmentReason: '' })
      toast.success('Clinical note appended')
      await openCase(selected)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save note')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveClinical = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.patch(`/emergency/cases/${selected._id}/clinical`, clinicalForm)
      setSelected(res.data.data.emergencyCase)
      toast.success('Clinical details saved')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not update clinical record')
    } finally {
      setSaving(false)
    }
  }

  const handleAllocateBed = async () => {
    if (!selected || !selectedBedId) return
    setSaving(true)
    try {
      const res = await api.post(`/emergency/cases/${selected._id}/allocate-bed`, { bedId: selectedBedId })
      setSelected(res.data.data.emergencyCase)
      setSelectedBedId('')
      toast.success('Bed allocated')
      await loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not allocate bed')
    } finally {
      setSaving(false)
    }
  }

  const handleConvertIpd = async () => {
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/emergency/cases/${selected._id}/convert-to-admission`, {})
      toast.success(`Converted to IPD Admission ${res.data.data.admission.admissionId}`)
      setSelected(res.data.data.emergencyCase)
      await loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not convert to IPD admission')
    } finally {
      setSaving(false)
    }
  }

  const handleDisposition = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/emergency/cases/${selected._id}/disposition`, dispForm)
      setSelected(res.data.data.emergencyCase)
      toast.success('Disposition recorded')
      await loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Disposition failed')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveMlc = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.patch(`/emergency/cases/${selected._id}/mlc`, mlcForm)
      setSelected(res.data.data.emergencyCase)
      setMlcForm((prev) => ({ ...prev, note: '' }))
      toast.success('MLC record updated')
      await loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not update MLC record')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1>Emergency &amp; Casualty</h1>
          <p>Rapid registration, clinician-led triage, observation beds, IPD conversion, and restricted MLC documentation.</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadData} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
          {canCreate && (
            <button type="button" className="primary-btn" onClick={() => setTab('register')}>
              <Plus size={15} /> Quick Registration
            </button>
          )}
        </div>
      </div>

      {summary && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>Active Cases</span><strong>{summary.activeCases}</strong></div>
          <div className="emg-kpi"><span>Awaiting Triage</span><strong>{summary.awaitingTriage}</strong></div>
          <div className="emg-kpi"><span>Awaiting Assessment</span><strong>{summary.awaitingAssessment}</strong></div>
          <div className="emg-kpi"><span>Under Treatment</span><strong>{summary.underTreatment}</strong></div>
          <div className="emg-kpi"><span>Under Observation</span><strong>{summary.underObservation}</strong></div>
          <div className="emg-kpi"><span>Available Beds</span><strong>{summary.beds?.availableBeds ?? 0}</strong></div>
        </div>
      )}

      <div className="emg-tabs" role="tablist" aria-label="Emergency sections">
        <button type="button" role="tab" aria-selected={tab === 'queue'} className={`emg-tab ${tab === 'queue' ? 'active' : ''}`} onClick={() => setTab('queue')}>Queue &amp; Cases</button>
        {canCreate && <button type="button" role="tab" aria-selected={tab === 'register'} className={`emg-tab ${tab === 'register' ? 'active' : ''}`} onClick={() => setTab('register')}>Quick Registration</button>}
        {canReports && <button type="button" role="tab" aria-selected={tab === 'reports'} className={`emg-tab ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>Reports</button>}
      </div>

      {tab === 'queue' && (
        <>
          <div className="emg-filters">
            <input
              placeholder="Search case #, patient, complaint..."
              value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })}
            />
            <select aria-label="Filter by status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="active">Active cases</option>
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select aria-label="Filter by triage priority" value={filters.priority} onChange={(e) => setFilters({ ...filters, priority: e.target.value })}>
              <option value="">All priorities</option>
              {Object.entries(PRIORITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select aria-label="Filter by category" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
              <option value="">All categories</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
            </select>
          </div>

          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead>
                <tr>
                  <th>Case #</th>
                  <th>Patient</th>
                  <th>Priority</th>
                  <th>Complaint</th>
                  <th>Status</th>
                  <th>Bed / Doctor</th>
                  <th>Wait (min)</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={8}>Loading emergency cases...</td></tr>
                ) : cases.length === 0 ? (
                  <tr><td colSpan={8}>No emergency cases match the selected filters.</td></tr>
                ) : cases.map((c) => (
                  <tr key={c._id}>
                    <td>
                      <strong>{c.caseNumber}</strong>
                      {c.isMlc && canMlc && <div><span className="emg-badge emg-p-immediate"><ShieldAlert size={11} /> MLC</span></div>}
                    </td>
                    <td>
                      {c.patient?.fullName || c.temporaryIdentityLabel || 'Unidentified'}
                      <div style={{ fontSize: 11, color: '#64748b' }}>
                        {c.patient?.patientId}{c.isUnidentifiedPatient ? ' · Temp ID' : ''}
                      </div>
                    </td>
                    <td>
                      <span className={`emg-badge emg-p-${c.triagePriority}`}>
                        {PRIORITY_LABELS[c.triagePriority] || c.triagePriority}
                      </span>
                    </td>
                    <td>{c.presentingComplaint}</td>
                    <td><span className="emg-status-pill">{STATUS_LABELS[c.status] || c.status}</span></td>
                    <td>
                      <div>{c.bed ? `${c.room?.roomNumber || ''} · ${c.bed.bedNumber}` : 'Unassigned bed'}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>{c.assignedDoctor?.fullName || 'No doctor yet'}</div>
                    </td>
                    <td>{c.waitingMinutes ?? 0}</td>
                    <td>
                      <button type="button" className="btn-secondary" onClick={() => openCase(c)}>Open</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'register' && canCreate && (
        <form className="emg-card emg-form" onSubmit={handleRegister}>
          <h3 style={{ marginTop: 0 }}>Emergency Registration (No OTP or advance payment required)</h3>
          <div className="emg-grid-3">
            <label className="emg-field">
              Existing Patient ID (optional)
              <input value={regForm.patientId} onChange={(e) => setRegForm({ ...regForm, patientId: e.target.value })} placeholder="HMS-2026-000001" />
            </label>
            <label className="emg-field">
              New Patient Name
              <input value={regForm.patientName} disabled={regForm.isUnidentifiedPatient || Boolean(regForm.patientId)} onChange={(e) => setRegForm({ ...regForm, patientName: e.target.value })} />
            </label>
            <label className="emg-field" style={{ justifyContent: 'center' }}>
              <span>
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={regForm.isUnidentifiedPatient} onChange={(e) => setRegForm({ ...regForm, isUnidentifiedPatient: e.target.checked })} />
                Unidentified / unconscious patient
              </span>
            </label>
            <label className="emg-field">
              Arrival mode
              <select value={regForm.arrivalMode} onChange={(e) => setRegForm({ ...regForm, arrivalMode: e.target.value })}>
                {ARRIVAL_MODES.map((m) => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}
              </select>
            </label>
            <label className="emg-field">
              Emergency category
              <select value={regForm.emergencyCategory} onChange={(e) => setRegForm({ ...regForm, emergencyCategory: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
              </select>
            </label>
            <label className="emg-field">
              Mobile (optional)
              <input value={regForm.mobile} onChange={(e) => setRegForm({ ...regForm, mobile: e.target.value })} />
            </label>
          </div>
          <div style={{ marginTop: 12 }}>
            <label className="emg-field">
              Presenting complaint *
              <textarea required rows={2} value={regForm.presentingComplaint} onChange={(e) => setRegForm({ ...regForm, presentingComplaint: e.target.value })} />
            </label>
          </div>
          <div className="emg-grid-3" style={{ marginTop: 12 }}>
            <label className="emg-field">
              Incident location
              <input value={regForm.incidentLocation} onChange={(e) => setRegForm({ ...regForm, incidentLocation: e.target.value })} />
            </label>
            <label className="emg-field">
              Referring facility
              <input value={regForm.referringFacility} onChange={(e) => setRegForm({ ...regForm, referringFacility: e.target.value })} />
            </label>
            <label className="emg-field" style={{ justifyContent: 'center' }}>
              <span>
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={regForm.isMlc} onChange={(e) => setRegForm({ ...regForm, isMlc: e.target.checked })} />
                Medico-Legal Case (MLC)
              </span>
            </label>
          </div>
          <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
            <button type="submit" className="primary-btn" disabled={saving}>{saving ? 'Registering...' : 'Register Emergency Case'}</button>
            <button type="button" className="btn-secondary" onClick={() => setTab('queue')}>Cancel</button>
          </div>
        </form>
      )}

      {tab === 'reports' && canReports && (
        <div className="emg-card">
          <h3 style={{ marginTop: 0 }}>Emergency Operational Reports (Database Aggregations)</h3>
          {!reports ? <p>Loading reports...</p> : (
            <div className="emg-grid-3">
              <div className="emg-kpi"><span>Total Cases</span><strong>{reports.totalCases}</strong></div>
              <div className="emg-kpi"><span>Avg Triage Wait</span><strong>{reports.triageWaitStats.avgWaitMinutes} min</strong></div>
              <div className="emg-kpi"><span>Max Triage Wait</span><strong>{reports.triageWaitStats.maxWaitMinutes} min</strong></div>
              <div className="emg-note-item"><strong>By Priority</strong><pre style={{ margin: '6px 0 0', fontSize: 12 }}>{JSON.stringify(reports.byPriority, null, 2)}</pre></div>
              <div className="emg-note-item"><strong>By Arrival Mode</strong><pre style={{ margin: '6px 0 0', fontSize: 12 }}>{JSON.stringify(reports.byArrivalMode, null, 2)}</pre></div>
              <div className="emg-note-item"><strong>By Status</strong><pre style={{ margin: '6px 0 0', fontSize: 12 }}>{JSON.stringify(reports.byStatus, null, 2)}</pre></div>
            </div>
          )}
        </div>
      )}

      {selected && (
        <div className="emg-drawer-backdrop" onClick={() => setSelected(null)}>
          <div className="emg-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Emergency case ${selected.caseNumber}`}>
            <div className="emg-drawer-head">
              <div>
                <strong>{selected.caseNumber}</strong> · {selected.patient?.fullName || selected.temporaryIdentityLabel}
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  {PRIORITY_LABELS[selected.triagePriority]} · {STATUS_LABELS[selected.status]}
                </div>
              </div>
              <button type="button" className="btn-secondary" onClick={() => setSelected(null)} aria-label="Close case drawer"><X size={16} /></button>
            </div>
            <div className="emg-tabs" style={{ padding: '0 18px' }}>
              <button type="button" className={`emg-tab ${drawerTab === 'triage' ? 'active' : ''}`} onClick={() => setDrawerTab('triage')}>Triage</button>
              {canClinical && <button type="button" className={`emg-tab ${drawerTab === 'clinical' ? 'active' : ''}`} onClick={() => setDrawerTab('clinical')}>Clinical</button>}
              {canBeds && <button type="button" className={`emg-tab ${drawerTab === 'beds' ? 'active' : ''}`} onClick={() => setDrawerTab('beds')}>Beds &amp; IPD</button>}
              {canDispose && <button type="button" className={`emg-tab ${drawerTab === 'disposition' ? 'active' : ''}`} onClick={() => setDrawerTab('disposition')}>Disposition</button>}
              {canMlc && <button type="button" className={`emg-tab ${drawerTab === 'mlc' ? 'active' : ''}`} onClick={() => setDrawerTab('mlc')}>MLC</button>}
            </div>
            <div className="emg-drawer-body emg-form">
              {drawerTab === 'triage' && (
                <>
                  {canTriage && (
                    <form onSubmit={handleTriage} className="emg-card">
                      <h4 style={{ marginTop: 0 }}>Record Clinician Triage / Reassessment</h4>
                      <div className="emg-grid-3">
                        <label className="emg-field">
                          Priority
                          <select value={triageForm.priority} onChange={(e) => setTriageForm({ ...triageForm, priority: e.target.value })}>
                            {Object.entries(PRIORITY_LABELS).filter(([k]) => k !== 'not_yet_assessed').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                          </select>
                        </label>
                        <label className="emg-field">BP Sys<input type="number" value={triageForm.bpSystolic} onChange={(e) => setTriageForm({ ...triageForm, bpSystolic: e.target.value })} /></label>
                        <label className="emg-field">SpO2 (%)<input type="number" value={triageForm.spo2} onChange={(e) => setTriageForm({ ...triageForm, spo2: e.target.value })} /></label>
                      </div>
                      <label className="emg-field" style={{ marginTop: 8 }}>
                        Clinical observations / triage notes
                        <textarea rows={2} value={triageForm.observations} onChange={(e) => setTriageForm({ ...triageForm, observations: e.target.value })} />
                      </label>
                      <label className="emg-field" style={{ marginTop: 8 }}>
                        Priority-change reason (required if changing priority)
                        <input value={triageForm.changeReason} onChange={(e) => setTriageForm({ ...triageForm, changeReason: e.target.value })} />
                      </label>
                      <button type="submit" className="primary-btn" style={{ marginTop: 10 }} disabled={saving}>Save Triage Assessment</button>
                    </form>
                  )}
                  <div>
                    <h4>Triage History ({selected.triageHistory?.length || 0})</h4>
                    {(selected.triageHistory || []).map((t) => (
                      <div key={t._id} className="emg-note-item" style={{ marginBottom: 8 }}>
                        <small>{new Date(t.assessedAt).toLocaleString()} · {t.assessedBy?.name || 'Clinician'} · {PRIORITY_LABELS[t.priority]}</small>
                        <div>{t.observations || t.notes || 'Assessment recorded.'}</div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {drawerTab === 'clinical' && canClinical && (
                <>
                  <form onSubmit={handleSaveClinical} className="emg-card">
                    <h4 style={{ marginTop: 0 }}>Clinical Summary</h4>
                    <div className="emg-grid-2">
                      <label className="emg-field">
                        Allergy status
                        <select value={clinicalForm.allergyStatus} onChange={(e) => setClinicalForm({ ...clinicalForm, allergyStatus: e.target.value })}>
                          <option value="unknown">Unknown</option>
                          <option value="none_known">No known allergies</option>
                          <option value="confirmed">Confirmed allergies</option>
                        </select>
                      </label>
                      <label className="emg-field">
                        Clinician diagnosis
                        <input value={clinicalForm.diagnosis} disabled={!canDispose || selected.isClinicalFinalized} onChange={(e) => setClinicalForm({ ...clinicalForm, diagnosis: e.target.value })} />
                      </label>
                    </div>
                    <label className="emg-field" style={{ marginTop: 8 }}>
                      Treatment plan
                      <textarea rows={2} value={clinicalForm.treatmentPlan} disabled={selected.isClinicalFinalized} onChange={(e) => setClinicalForm({ ...clinicalForm, treatmentPlan: e.target.value })} />
                    </label>
                    {!selected.isClinicalFinalized && (
                      <button type="submit" className="primary-btn" style={{ marginTop: 10 }} disabled={saving}>Save Clinical Summary</button>
                    )}
                  </form>
                  <form onSubmit={handleAddNote} className="emg-card">
                    <h4 style={{ marginTop: 0 }}>Append Clinical / Nursing Note</h4>
                    <select value={noteForm.noteType} onChange={(e) => setNoteForm({ ...noteForm, noteType: e.target.value })} style={{ marginBottom: 8 }}>
                      <option value="examination">Examination</option>
                      <option value="reassessment">Reassessment</option>
                      <option value="nursing">Nursing note</option>
                      <option value="handover">Clinical handover</option>
                      <option value="procedure">Procedure</option>
                      <option value="amendment">Amendment</option>
                    </select>
                    <textarea required rows={2} placeholder="Enter note..." value={noteForm.content} onChange={(e) => setNoteForm({ ...noteForm, content: e.target.value })} />
                    {(noteForm.noteType === 'amendment' || selected.isClinicalFinalized) && (
                      <input required placeholder="Amendment reason" style={{ marginTop: 8 }} value={noteForm.amendmentReason} onChange={(e) => setNoteForm({ ...noteForm, amendmentReason: e.target.value })} />
                    )}
                    <button type="submit" className="btn-secondary" style={{ marginTop: 8 }} disabled={saving}>Append Note</button>
                  </form>
                  {(selected.clinicalNotes || []).map((n) => (
                    <div key={n._id} className="emg-note-item">
                      <small>{n.noteType} · {new Date(n.recordedAt).toLocaleString()} · {n.recordedBy?.name || n.recordedByRole}</small>
                      <div>{n.content}</div>
                    </div>
                  ))}
                </>
              )}

              {drawerTab === 'beds' && canBeds && (
                <div className="emg-card">
                  <h4 style={{ marginTop: 0 }}>Emergency Bed Allocation &amp; IPD Conversion</h4>
                  <p style={{ fontSize: 13 }}>Current bed: <strong>{selected.bed ? `${selected.room?.roomNumber || ''} · ${selected.bed.bedNumber}` : 'Unassigned'}</strong></p>
                  <div className="emg-grid-2">
                    <select value={selectedBedId} onChange={(e) => setSelectedBedId(e.target.value)}>
                      <option value="">Select available bed...</option>
                      {availableBeds.map((b) => <option key={b._id} value={b._id}>{b.label}</option>)}
                    </select>
                    <button type="button" className="primary-btn" onClick={handleAllocateBed} disabled={!selectedBedId || saving}>Allocate Bed</button>
                  </div>
                  {canDispose && !selected.linkedAdmission && !['closed', 'discharged', 'transferred', 'admitted'].includes(selected.status) && (
                    <button type="button" className="btn-secondary" style={{ marginTop: 14 }} onClick={handleConvertIpd} disabled={saving}>
                      Convert to Inpatient Admission (IPD)
                    </button>
                  )}
                </div>
              )}

              {drawerTab === 'disposition' && canDispose && (
                <form onSubmit={handleDisposition} className="emg-card">
                  <h4 style={{ marginTop: 0 }}>Clinical Disposition / Transfer / Discharge</h4>
                  <label className="emg-field">
                    Disposition type
                    <select value={dispForm.type} onChange={(e) => setDispForm({ ...dispForm, type: e.target.value })}>
                      <option value="discharged">Discharged</option>
                      <option value="transferred">Transferred</option>
                      <option value="referred">Referred</option>
                      <option value="ama">Left Against Medical Advice (AMA)</option>
                    </select>
                  </label>
                  <label className="emg-field" style={{ marginTop: 8 }}>
                    Receiving facility (if transferred/referred)
                    <input value={dispForm.receivingFacility} onChange={(e) => setDispForm({ ...dispForm, receivingFacility: e.target.value })} />
                  </label>
                  <label className="emg-field" style={{ marginTop: 8 }}>
                    Discharge / referral summary
                    <textarea rows={3} value={dispForm.dischargeSummary} onChange={(e) => setDispForm({ ...dispForm, dischargeSummary: e.target.value })} />
                  </label>
                  <label className="emg-field" style={{ marginTop: 8 }}>
                    Follow-up instructions
                    <textarea rows={2} value={dispForm.followUpInstructions} onChange={(e) => setDispForm({ ...dispForm, followUpInstructions: e.target.value })} />
                  </label>
                  <button type="submit" className="primary-btn" style={{ marginTop: 10 }} disabled={saving}>Finalize Disposition</button>
                </form>
              )}

              {drawerTab === 'mlc' && canMlc && (
                <form onSubmit={handleSaveMlc} className="emg-card">
                  <h4 style={{ marginTop: 0 }}>Restricted Medico-Legal Case (MLC) Record</h4>
                  <label className="emg-field">
                    <span><input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={mlcForm.isMlc} onChange={(e) => setMlcForm({ ...mlcForm, isMlc: e.target.checked })} /> Flagged as MLC</span>
                  </label>
                  <div className="emg-grid-2" style={{ marginTop: 8 }}>
                    <label className="emg-field">MLC Reference #<input value={mlcForm.mlcReference} onChange={(e) => setMlcForm({ ...mlcForm, mlcReference: e.target.value })} /></label>
                    <label className="emg-field">Incident Category<input value={mlcForm.incidentCategory} onChange={(e) => setMlcForm({ ...mlcForm, incidentCategory: e.target.value })} /></label>
                  </div>
                  <label className="emg-field" style={{ marginTop: 8 }}>
                    Factual circumstances
                    <textarea rows={2} value={mlcForm.circumstances} onChange={(e) => setMlcForm({ ...mlcForm, circumstances: e.target.value })} />
                  </label>
                  <label className="emg-field" style={{ marginTop: 8 }}>
                    Append amendment / MLC note
                    <input value={mlcForm.note} onChange={(e) => setMlcForm({ ...mlcForm, note: e.target.value })} />
                  </label>
                  <button type="submit" className="primary-btn" style={{ marginTop: 10 }} disabled={saving}>Save MLC Record</button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

