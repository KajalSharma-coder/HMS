import { useCallback, useEffect, useState } from 'react'
import { Plus, RefreshCw, ShieldAlert, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import './EmergencyPage.css'

const MODALITIES = ['xray', 'ct', 'mri', 'ultrasound', 'doppler', 'mammography', 'fluoroscopy', 'other']
const EQUIP_STATUSES = ['available', 'reserved', 'in_use', 'under_maintenance', 'out_of_service']
const PRIORITIES = ['routine', 'urgent', 'stat']
const SOURCES = ['opd', 'emergency', 'ipd', 'standalone']

const RAD_LABELS = {
  xray: 'X-Ray',
  ct: 'CT',
  mri: 'MRI',
  ultrasound: 'Ultrasound',
  doppler: 'Doppler',
  mammography: 'Mammography',
  fluoroscopy: 'Fluoroscopy',
  other: 'Other',
  available: 'Available',
  reserved: 'Reserved',
  in_use: 'In Use',
  under_maintenance: 'Under Maintenance',
  out_of_service: 'Out of Service',
  routine: 'Routine',
  urgent: 'Urgent',
  stat: 'STAT',
  opd: 'OPD',
  emergency: 'Emergency',
  ipd: 'IPD',
  standalone: 'Standalone',
  requested: 'Requested',
  scheduled: 'Scheduled',
  acquired: 'Acquired',
  reporting: 'Reporting',
  draft: 'Draft',
  verified: 'Verified',
  released: 'Released',
  amended: 'Amended',
  cancelled: 'Cancelled',
}

export default function RadiologyPage() {
  const { user } = useAuth()
  const { t } = useCustomization()
  const hasPerm = useCallback(
    (p) => user?.role === 'super_admin' || user?.role === 'hospital_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(p),
    [user]
  )
  const canCreate = hasPerm('radiology:create')
  const canSchedule = hasPerm('radiology:schedule')
  const canEquip = hasPerm('radiology:equipment')
  const canAcquire = hasPerm('radiology:acquire')
  const canReport = hasPerm('radiology:report')
  const canVerify = hasPerm('radiology:verify')
  const canAmend = hasPerm('radiology:amend')
  const canReports = hasPerm('radiology:reports')
  const canManage = hasPerm('radiology:manage')

  const [tab, setTab] = useState('requests')
  const [summary, setSummary] = useState(null)
  const [requests, setRequests] = useState([])
  const [services, setServices] = useState([])
  const [equipment, setEquipment] = useState([])
  const [reports, setReports] = useState(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [filters, setFilters] = useState({ search: '', modality: '', priority: '', status: '' })

  const [reqForm, setReqForm] = useState({ patientId: '', serviceId: '', sourceType: 'opd', priority: 'routine', emergencyCaseId: '', clinicalIndication: '', specialInstructions: '' })
  const [svcForm, setSvcForm] = useState({ code: '', name: '', modality: 'xray', bodyRegion: '', price: '', estimatedMinutes: 20, contrastRequired: false })
  const [eqForm, setEqForm] = useState({ equipmentId: '', name: '', modality: 'xray', roomLocation: '', status: 'available' })

  const [selected, setSelected] = useState(null)
  const [drawerTab, setDrawerTab] = useState('schedule')
  const [schedForm, setSchedForm] = useState({ equipmentId: '', scheduledStart: '', durationMinutes: 30 })
  const [acqNotes, setAcqNotes] = useState('')
  const [reportForm, setReportForm] = useState({ findings: '', impression: '', recommendations: '', amendmentReason: '' })
  const [critNote, setCritNote] = useState('')

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v))
      const [sumRes, reqRes, svcRes, eqRes] = await Promise.all([
        api.get('/radiology/summary'),
        api.get('/radiology/requests', { params: { ...params, limit: 50 } }),
        api.get('/radiology/services'),
        api.get('/radiology/equipment'),
      ])
      setSummary(sumRes.data.data)
      setRequests(reqRes.data.data.requests || [])
      setServices(svcRes.data.data.services || [])
      setEquipment(eqRes.data.data.equipment || [])
    } catch {
      toast.error(t('Could not load radiology workspace'))
    } finally {
      setLoading(false)
    }
  }, [filters, t])

  useEffect(() => { void loadAll() }, [loadAll])

  useEffect(() => {
    if (tab !== 'reports' || !canReports) return
    api.get('/radiology/reports')
      .then((r) => setReports(r.data.data))
      .catch(() => toast.error(t('Could not load radiology reports')))
  }, [tab, canReports, t])

  const openRequest = async (r) => {
    try {
      const res = await api.get(`/radiology/requests/${r.requestNumber}`)
      const doc = res.data.data.request
      setSelected(doc)
      const last = (doc.reportVersions || []).at(-1)
      setReportForm({
        findings: last?.findings || '',
        impression: last?.impression || '',
        recommendations: last?.recommendations || '',
        amendmentReason: '',
      })
      setAcqNotes(doc.acquisitionNotes || '')
    } catch {
      toast.error(t('Could not load request details'))
    }
  }

  const submitRequest = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/radiology/requests', reqForm)
      toast.success(t('Radiology request created'))
      setReqForm({ patientId: '', serviceId: '', sourceType: 'opd', priority: 'routine', emergencyCaseId: '', clinicalIndication: '', specialInstructions: '' })
      setTab('requests')
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Could not create request'))
    } finally {
      setSaving(false)
    }
  }

  const submitService = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/radiology/services', svcForm)
      toast.success(t('Radiology service added'))
      setSvcForm({ code: '', name: '', modality: 'xray', bodyRegion: '', price: '', estimatedMinutes: 20, contrastRequired: false })
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Could not add service'))
    } finally {
      setSaving(false)
    }
  }

  const submitEquipment = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/radiology/equipment', eqForm)
      toast.success(t('Equipment added'))
      setEqForm({ equipmentId: '', name: '', modality: 'xray', roomLocation: '', status: 'available' })
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Could not add equipment'))
    } finally {
      setSaving(false)
    }
  }

  const handleSchedule = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/radiology/requests/${selected._id}/schedule`, schedForm)
      setSelected(res.data.data.request)
      toast.success(t('Scheduled'))
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Scheduling conflict'))
    } finally {
      setSaving(false)
    }
  }

  const handleAcquire = async () => {
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/radiology/requests/${selected._id}/acquire`, { acquisitionNotes: acqNotes })
      setSelected(res.data.data.request)
      toast.success(t('Images acquired & sent for reporting'))
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Failed'))
    } finally {
      setSaving(false)
    }
  }

  const handleSaveDraft = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const isFinal = ['verified', 'released'].includes(selected.currentReportStatus)
      const url = isFinal ? `/radiology/requests/${selected._id}/amend` : `/radiology/requests/${selected._id}/report`
      const res = await api.post(url, reportForm)
      setSelected(res.data.data.request)
      toast.success(isFinal ? t('Report amended') : t('Draft report saved'))
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Could not save report'))
    } finally {
      setSaving(false)
    }
  }

  const handleVerify = async () => {
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/radiology/requests/${selected._id}/verify`, { release: true })
      setSelected(res.data.data.request)
      toast.success(t('Report verified and released'))
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Verification failed'))
    } finally {
      setSaving(false)
    }
  }

  const handleCritical = async () => {
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/radiology/requests/${selected._id}/critical`, { note: critNote })
      setSelected(res.data.data.request)
      setCritNote('')
      toast.success(t('Critical finding escalated'))
      await loadAll()
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1>{t('Radiology & Imaging')}</h1>
          <p>{t('Imaging service catalog, equipment scheduling, technician worklist, radiologist reporting, and secure private storage.')}</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> {t('Refresh')}</button>
          {canCreate && <button type="button" className="primary-btn" onClick={() => setTab('new')}><Plus size={15} /> {t('New Request')}</button>}
        </div>
      </div>

      {summary && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>{t('Total Requests')}</span><strong>{summary.totalRequests}</strong></div>
          <div className="emg-kpi"><span>{t('Pending Imaging')}</span><strong>{summary.pendingAcquisition}</strong></div>
          <div className="emg-kpi"><span>{t('Pending Reporting')}</span><strong>{summary.pendingReporting}</strong></div>
          <div className="emg-kpi"><span>{t('Verified / Released')}</span><strong>{summary.verifiedOrReleased}</strong></div>
          <div className="emg-kpi"><span>{t('Urgent Pending')}</span><strong>{summary.urgentPending}</strong></div>
          <div className="emg-kpi"><span>{t('Equipment Available')}</span><strong>{summary.equipmentAvailable}</strong></div>
        </div>
      )}

      <div className="emg-tabs" role="tablist" aria-label={t('Radiology sections')}>
        <button type="button" role="tab" aria-selected={tab === 'requests'} className={`emg-tab ${tab === 'requests' ? 'active' : ''}`} onClick={() => setTab('requests')}>{t('Requests')}</button>
        {canCreate && <button type="button" role="tab" aria-selected={tab === 'new'} className={`emg-tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>{t('New Request')}</button>}
        <button type="button" role="tab" aria-selected={tab === 'services'} className={`emg-tab ${tab === 'services' ? 'active' : ''}`} onClick={() => setTab('services')}>{t('Service Catalog')}</button>
        <button type="button" role="tab" aria-selected={tab === 'equipment'} className={`emg-tab ${tab === 'equipment' ? 'active' : ''}`} onClick={() => setTab('equipment')}>{t('Equipment')}</button>
        {canReports && <button type="button" role="tab" aria-selected={tab === 'reports'} className={`emg-tab ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>{t('Reports')}</button>}
      </div>

      {tab === 'requests' && (
        <>
          <div className="emg-filters">
            <input aria-label={t('Search radiology requests')} placeholder={t('Search request #, exam, indication...')} value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
            <select aria-label={t('Filter by modality')} value={filters.modality} onChange={(e) => setFilters({ ...filters, modality: e.target.value })}>
              <option value="">{t('All modalities')}</option>
              {MODALITIES.map((m) => <option key={m} value={m}>{t(RAD_LABELS[m] || m.toUpperCase())}</option>)}
            </select>
            <select aria-label={t('Filter by priority')} value={filters.priority} onChange={(e) => setFilters({ ...filters, priority: e.target.value })}>
              <option value="">{t('All priorities')}</option>
              {PRIORITIES.map((p) => <option key={p} value={p}>{t(RAD_LABELS[p] || p.toUpperCase())}</option>)}
            </select>
          </div>
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Request #')}</th><th>{t('Patient')}</th><th>{t('Examination')}</th><th>{t('Source')}</th><th>{t('Priority')}</th><th>{t('Status')}</th><th>{t('Actions')}</th></tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={7}>{t('Loading radiology requests...')}</td></tr> : requests.length === 0 ? <tr><td colSpan={7}>{t('No radiology requests found.')}</td></tr> : requests.map((r) => (
                  <tr key={r._id}>
                    <td><strong>{r.requestNumber}</strong>{r.isCritical && <div><span className="emg-badge emg-p-immediate"><ShieldAlert size={11} /> {t('CRITICAL')}</span></div>}</td>
                    <td>{r.patient?.fullName}<div style={{ fontSize: 11, color: '#64748b' }}>{r.patient?.patientId}</div></td>
                    <td>{r.examinationName}<div style={{ fontSize: 11, color: '#64748b' }}>{t(RAD_LABELS[r.modality] || r.modality.toUpperCase())}</div></td>
                    <td>{t(RAD_LABELS[r.sourceType] || r.sourceType.toUpperCase())}{r.emergencyCase?.caseNumber ? ` · ${r.emergencyCase.caseNumber}` : ''}</td>
                    <td><span className={`emg-badge ${r.priority === 'stat' ? 'emg-p-immediate' : r.priority === 'urgent' ? 'emg-p-very_urgent' : 'emg-p-less_urgent'}`}>{t(RAD_LABELS[r.priority] || r.priority.toUpperCase())}</span></td>
                    <td><span className="emg-status-pill">{t(RAD_LABELS[r.status] || r.status.replace(/_/g, ' '))}</span></td>
                    <td><button type="button" className="btn-secondary" onClick={() => openRequest(r)}>{t('Open')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'new' && canCreate && (
        <form className="emg-card emg-form" onSubmit={submitRequest}>
          <h3 style={{ marginTop: 0 }}>{t('Create Radiology Request')}</h3>
          <div className="emg-grid-3">
            <label className="emg-field">{t('Patient ID *')}<input required value={reqForm.patientId} onChange={(e) => setReqForm({ ...reqForm, patientId: e.target.value })} placeholder="HMS-2026-000001" /></label>
            <label className="emg-field">{t('Imaging Service *')}
              <select required value={reqForm.serviceId} onChange={(e) => setReqForm({ ...reqForm, serviceId: e.target.value })}>
                <option value="">{t('Select examination...')}</option>
                {services.filter((s) => s.isActive).map((s) => <option key={s._id} value={s._id}>{s.name} ({t(RAD_LABELS[s.modality] || s.modality.toUpperCase())})</option>)}
              </select>
            </label>
            <label className="emg-field">{t('Source')}
              <select value={reqForm.sourceType} onChange={(e) => setReqForm({ ...reqForm, sourceType: e.target.value })}>
                {SOURCES.map((s) => <option key={s} value={s}>{t(RAD_LABELS[s] || s.toUpperCase())}</option>)}
              </select>
            </label>
            <label className="emg-field">{t('Priority')}
              <select value={reqForm.priority} onChange={(e) => setReqForm({ ...reqForm, priority: e.target.value })}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{t(RAD_LABELS[p] || p.toUpperCase())}</option>)}
              </select>
            </label>
            <label className="emg-field">{t('Emergency Case # (optional)')}<input value={reqForm.emergencyCaseId} onChange={(e) => setReqForm({ ...reqForm, emergencyCaseId: e.target.value })} placeholder="EMG-2026-000001" /></label>
          </div>
          <label className="emg-field" style={{ marginTop: 12 }}>{t('Clinical Indication *')}<textarea required rows={2} value={reqForm.clinicalIndication} onChange={(e) => setReqForm({ ...reqForm, clinicalIndication: e.target.value })} /></label>
          <div style={{ marginTop: 12 }}><button type="submit" className="primary-btn" disabled={saving}>{saving ? t('Submitting...') : t('Create Request')}</button></div>
        </form>
      )}

      {tab === 'services' && (
        <div className="emg-card">
          {canManage && (
            <form className="emg-form" onSubmit={submitService} style={{ marginBottom: 16 }}>
              <div className="emg-grid-3">
                <input required placeholder={t('Code (e.g. XRAY-CHEST)')} value={svcForm.code} onChange={(e) => setSvcForm({ ...svcForm, code: e.target.value })} />
                <input required placeholder={t('Service Name')} value={svcForm.name} onChange={(e) => setSvcForm({ ...svcForm, name: e.target.value })} />
                <select value={svcForm.modality} onChange={(e) => setSvcForm({ ...svcForm, modality: e.target.value })}>{MODALITIES.map((m) => <option key={m} value={m}>{t(RAD_LABELS[m] || m.toUpperCase())}</option>)}</select>
                <input required type="number" min="0" placeholder={t('Price')} value={svcForm.price} onChange={(e) => setSvcForm({ ...svcForm, price: e.target.value })} />
                <input type="number" min="5" placeholder={t('Duration (min)')} value={svcForm.estimatedMinutes} onChange={(e) => setSvcForm({ ...svcForm, estimatedMinutes: e.target.value })} />
                <button type="submit" className="primary-btn" disabled={saving}>{t('Add Service')}</button>
              </div>
            </form>
          )}
          <table className="emg-table">
            <thead><tr><th>{t('Code')}</th><th>{t('Name')}</th><th>{t('Modality')}</th><th>{t('Duration')}</th><th>{t('Charge')}</th></tr></thead>
            <tbody>{services.map((s) => <tr key={s._id}><td>{s.code}</td><td>{s.name}</td><td>{t(RAD_LABELS[s.modality] || s.modality.toUpperCase())}</td><td>{s.estimatedMinutes} {t('min')}</td><td>{(s.chargePaise / 100).toFixed(2)}</td></tr>)}</tbody>
          </table>
        </div>
      )}

      {tab === 'equipment' && (
        <div className="emg-card">
          {canEquip && (
            <form className="emg-form" onSubmit={submitEquipment} style={{ marginBottom: 16 }}>
              <div className="emg-grid-3">
                <input required placeholder={t('Equipment ID (e.g. CT-01)')} value={eqForm.equipmentId} onChange={(e) => setEqForm({ ...eqForm, equipmentId: e.target.value })} />
                <input required placeholder={t('Equipment Name')} value={eqForm.name} onChange={(e) => setEqForm({ ...eqForm, name: e.target.value })} />
                <select value={eqForm.modality} onChange={(e) => setEqForm({ ...eqForm, modality: e.target.value })}>{MODALITIES.map((m) => <option key={m} value={m}>{t(RAD_LABELS[m] || m.toUpperCase())}</option>)}</select>
                <input placeholder={t('Room / Location')} value={eqForm.roomLocation} onChange={(e) => setEqForm({ ...eqForm, roomLocation: e.target.value })} />
                <select value={eqForm.status} onChange={(e) => setEqForm({ ...eqForm, status: e.target.value })}>{EQUIP_STATUSES.map((st) => <option key={st} value={st}>{t(RAD_LABELS[st] || st.replace(/_/g, ' '))}</option>)}</select>
                <button type="submit" className="primary-btn" disabled={saving}>{t('Add Equipment')}</button>
              </div>
            </form>
          )}
          <table className="emg-table">
            <thead><tr><th>{t('ID')}</th><th>{t('Name')}</th><th>{t('Modality')}</th><th>{t('Location')}</th><th>{t('Status')}</th></tr></thead>
            <tbody>{equipment.map((eq) => <tr key={eq._id}><td>{eq.equipmentId}</td><td>{eq.name}</td><td>{t(RAD_LABELS[eq.modality] || eq.modality.toUpperCase())}</td><td>{eq.roomLocation || '—'}</td><td><span className="emg-status-pill">{t(RAD_LABELS[eq.status] || eq.status.replace(/_/g, ' '))}</span></td></tr>)}</tbody>
          </table>
        </div>
      )}

      {tab === 'reports' && canReports && (
        <div className="emg-card">
          <h3 style={{ marginTop: 0 }}>{t('Radiology Operational Reports')}</h3>
          {!reports ? <p>{t('Loading...')}</p> : (
            <div className="emg-grid-3">
              <div className="emg-kpi"><span>{t('Total Requests')}</span><strong>{reports.totalRequests}</strong></div>
              <div className="emg-kpi"><span>{t('Avg TAT')}</span><strong>{reports.turnaroundStats.avgTatMinutes} {t('min')}</strong></div>
              <div className="emg-kpi"><span>{t('PACS Status')}</span><strong style={{ fontSize: 13 }}>{reports.pacsIntegrationStatus}</strong></div>
            </div>
          )}
        </div>
      )}

      {selected && (
        <div className="emg-drawer-backdrop" onClick={() => setSelected(null)}>
          <div className="emg-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('Radiology request {number}', { number: selected.requestNumber })}>
            <div className="emg-drawer-head">
              <div><strong>{selected.requestNumber}</strong> · {selected.examinationName}<div style={{ fontSize: 12, color: '#64748b' }}>{t(RAD_LABELS[selected.status] || selected.status.replace(/_/g, ' '))} · {t(RAD_LABELS[selected.priority] || selected.priority.toUpperCase())}</div></div>
              <button type="button" className="btn-secondary" onClick={() => setSelected(null)} aria-label={t('Close')}><X size={16} /></button>
            </div>
            <div className="emg-tabs" style={{ padding: '0 18px' }}>
              <button type="button" className={`emg-tab ${drawerTab === 'schedule' ? 'active' : ''}`} onClick={() => setDrawerTab('schedule')}>{t('Schedule & Acquire')}</button>
              <button type="button" className={`emg-tab ${drawerTab === 'report' ? 'active' : ''}`} onClick={() => setDrawerTab('report')}>{t('Report & Amendments')}</button>
              <button type="button" className={`emg-tab ${drawerTab === 'critical' ? 'active' : ''}`} onClick={() => setDrawerTab('critical')}>{t('Critical Finding')}</button>
            </div>
            <div className="emg-drawer-body emg-form">
              {drawerTab === 'schedule' && (
                <>
                  {canSchedule && (
                    <form onSubmit={handleSchedule} className="emg-card">
                      <h4 style={{ marginTop: 0 }}>{t('Reserve Equipment Slot')}</h4>
                      <select required value={schedForm.equipmentId} onChange={(e) => setSchedForm({ ...schedForm, equipmentId: e.target.value })} style={{ marginBottom: 8 }}>
                        <option value="">{t('Select equipment...')}</option>
                        {equipment.map((eq) => <option key={eq._id} value={eq._id}>{eq.equipmentId} · {eq.name} ({t(RAD_LABELS[eq.status] || eq.status)})</option>)}
                      </select>
                      <input required type="datetime-local" value={schedForm.scheduledStart} onChange={(e) => setSchedForm({ ...schedForm, scheduledStart: e.target.value })} style={{ marginBottom: 8 }} />
                      <button type="submit" className="primary-btn" disabled={saving}>{t('Reserve Slot')}</button>
                    </form>
                  )}
                  {canAcquire && (
                    <div className="emg-card">
                      <h4 style={{ marginTop: 0 }}>{t('Technician Acquisition Handover')}</h4>
                      <textarea rows={2} placeholder={t('Acquisition notes...')} value={acqNotes} onChange={(e) => setAcqNotes(e.target.value)} />
                      <button type="button" className="btn-secondary" style={{ marginTop: 8 }} onClick={handleAcquire} disabled={saving}>{t('Mark Images Acquired')}</button>
                    </div>
                  )}
                </>
              )}
              {drawerTab === 'report' && (
                <form onSubmit={handleSaveDraft} className="emg-card">
                  <h4 style={{ marginTop: 0 }}>{t('Radiologist Report')} ({t(RAD_LABELS[selected.currentReportStatus] || selected.currentReportStatus)})</h4>
                  <label className="emg-field">{t('Findings')}<textarea rows={3} value={reportForm.findings} onChange={(e) => setReportForm({ ...reportForm, findings: e.target.value })} /></label>
                  <label className="emg-field" style={{ marginTop: 8 }}>{t('Impression')}<textarea rows={2} value={reportForm.impression} onChange={(e) => setReportForm({ ...reportForm, impression: e.target.value })} /></label>
                  <label className="emg-field" style={{ marginTop: 8 }}>{t('Recommendations')}<textarea rows={2} value={reportForm.recommendations} onChange={(e) => setReportForm({ ...reportForm, recommendations: e.target.value })} /></label>
                  {['verified', 'released'].includes(selected.currentReportStatus) && (
                    <label className="emg-field" style={{ marginTop: 8 }}>{t('Amendment reason *')}<input required value={reportForm.amendmentReason} onChange={(e) => setReportForm({ ...reportForm, amendmentReason: e.target.value })} /></label>
                  )}
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    {(canReport || canAmend) && <button type="submit" className="btn-secondary" disabled={saving}>{['verified', 'released'].includes(selected.currentReportStatus) ? t('Submit Amendment') : t('Save Draft')}</button>}
                    {canVerify && selected.currentReportStatus === 'draft' && <button type="button" className="primary-btn" onClick={handleVerify} disabled={saving}>{t('Verify & Release')}</button>}
                  </div>
                </form>
              )}
              {drawerTab === 'critical' && (
                <div className="emg-card">
                  <h4 style={{ marginTop: 0 }}>{t('Critical Finding Communication')}</h4>
                  {canVerify && (
                    <>
                      <textarea rows={2} placeholder={t('Clinician note for referring team...')} value={critNote} onChange={(e) => setCritNote(e.target.value)} />
                      <button type="button" className="primary-btn" style={{ marginTop: 8 }} onClick={handleCritical} disabled={saving}>{t('Flag Critical Finding')}</button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

