import { useCallback, useEffect, useState } from 'react'
import { Plus, RefreshCw, Calendar, Scissors, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import './EmergencyPage.css'

const URGENCIES = ['elective', 'urgent', 'emergency']
const SOURCES = ['opd', 'ipd', 'emergency', 'external_referral']
const PAYMENT_MODES = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']

const OT_LABELS = {
  elective: 'Elective',
  urgent: 'Urgent',
  emergency: 'Emergency',
  opd: 'OPD',
  ipd: 'IPD',
  external_referral: 'External Referral',
  requested: 'Requested',
  scheduled: 'Scheduled',
  surgery_in_progress: 'In Progress',
  recovery: 'Recovery',
  surgery_completed: 'Completed',
  cancelled: 'Cancelled',
  available: 'Available',
  in_use: 'In Use',
  cleaning: 'Cleaning',
  maintenance: 'Maintenance',
  cash: 'Cash',
  upi: 'UPI',
  debit_card: 'Debit card',
  credit_card: 'Credit card',
  net_banking: 'Net banking',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  health_insurance: 'Health insurance',
  other: 'Other',
}

function hasPermission(user, perm) {
  if (!user) return false
  if (['super_admin', 'hospital_admin'].includes(user.role)) return true
  const perms = user.effectivePermissions || user.permissions || []
  return perms.includes('*') || perms.includes(perm)
}

export default function OperationTheatrePage() {
  const { user } = useAuth()
  const { t } = useCustomization()
  const [tab, setTab] = useState('cases')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [summary, setSummary] = useState(null)
  const [theatres, setTheatres] = useState([])
  const [procedures, setProcedures] = useState([])
  const [cases, setCases] = useState([])
  const [reports, setReports] = useState(null)
  const [filters, setFilters] = useState({ search: '', urgency: '', status: '' })
  const [selected, setSelected] = useState(null)
  const [billing, setBilling] = useState(null)

  const [newTheatre, setNewTheatre] = useState({ theatreCode: '', name: '', location: '' })
  const [newProc, setNewProc] = useState({ code: '', name: '', category: 'general', estimatedMinutes: 60, price: 15000 })
  const [newCase, setNewCase] = useState({ patientId: '', procedureId: '', sourceType: 'ipd', urgency: 'elective', clinicalIndication: '' })
  const [schedForm, setSchedForm] = useState({ theatreId: '', scheduledStart: '', durationMinutes: 60 })
  const [payForm, setPayForm] = useState({ paymentMode: 'upi', amountPaise: '' })

  const canCreate = hasPermission(user, 'ot:create')
  const canSchedule = hasPermission(user, 'ot:schedule')
  const canManage = hasPermission(user, 'ot:manage')
  const canBilling = hasPermission(user, 'ot:billing')
  const canReports = hasPermission(user, 'ot:reports')

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (filters.search) qs.set('search', filters.search)
      if (filters.urgency) qs.set('urgency', filters.urgency)
      if (filters.status) qs.set('status', filters.status)
      const [sumR, thR, prR, csR] = await Promise.all([
        api.get('/ot/summary'),
        api.get('/ot/theatres'),
        api.get('/ot/procedures'),
        api.get(`/ot/cases?${qs.toString()}`),
      ])
      setSummary(sumR.data?.data || null)
      setTheatres(thR.data?.data?.theatres || [])
      setProcedures(prR.data?.data?.procedures || [])
      setCases(csR.data?.data?.cases || [])
      if (canReports) {
        const repR = await api.get('/ot/reports').catch(() => null)
        if (repR?.data?.data) setReports(repR.data.data)
      }
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Failed to load Operation Theatre data'))
    } finally {
      setLoading(false)
    }
  }, [filters, canReports, t])

  useEffect(() => { void loadAll() }, [loadAll])

  const openCase = async (sc) => {
    setSelected(sc)
    setBilling(null)
    setSchedForm({ theatreId: sc.theatre?._id || theatres[0]?._id || '', scheduledStart: sc.scheduledStart ? new Date(sc.scheduledStart).toISOString().slice(0, 16) : '', durationMinutes: sc.estimatedMinutes || 60 })
    if (canBilling) {
      const bRes = await api.get(`/ot/cases/${sc._id}/billing`).catch(() => null)
      if (bRes?.data?.data) setBilling(bRes.data.data)
    }
  }

  const handleCreateTheatre = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/ot/theatres', newTheatre)
      toast.success(t('Operation theatre created'))
      setNewTheatre({ theatreCode: '', name: '', location: '' })
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Failed to create theatre')) }
    finally { setSaving(false) }
  }

  const handleCreateProc = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/ot/procedures', { ...newProc, price: Number(newProc.price) || 0, estimatedMinutes: Number(newProc.estimatedMinutes) || 60 })
      toast.success(t('Surgical procedure added'))
      setNewProc({ code: '', name: '', category: 'general', estimatedMinutes: 60, price: 15000 })
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Failed to create procedure')) }
    finally { setSaving(false) }
  }

  const handleCreateCase = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/ot/cases', newCase)
      toast.success(t('Surgery case registered'))
      setNewCase({ patientId: '', procedureId: '', sourceType: 'ipd', urgency: 'elective', clinicalIndication: '' })
      setTab('cases')
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Failed to register surgery case')) }
    finally { setSaving(false) }
  }

  const handleSchedule = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const res = await api.post(`/ot/cases/${selected._id}/schedule`, {
        theatreId: schedForm.theatreId,
        scheduledStart: new Date(schedForm.scheduledStart).toISOString(),
        durationMinutes: Number(schedForm.durationMinutes) || 60,
      })
      setSelected(res.data.data.surgeryCase)
      toast.success(t('OT slot reserved'))
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Scheduling conflict')) }
    finally { setSaving(false) }
  }

  const handleRecordPayment = async (e) => {
    e.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      await api.post(`/ot/cases/${selected._id}/record-payment`, {
        paymentMode: payForm.paymentMode,
        ...(payForm.amountPaise ? { amountPaise: Number(payForm.amountPaise) } : {}),
      })
      toast.success(t('Payment recorded & invoice generated'))
      const bRes = await api.get(`/ot/cases/${selected._id}/billing`)
      setBilling(bRes.data.data)
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Payment failed')) }
    finally { setSaving(false) }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1>{t('Operation Theatre')}</h1>
          <p>{t('Surgical scheduling, team assignment, pre-op assessment, safety checklists, anaesthesia, recovery, and billing.')}</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> {t('Refresh')}</button>
          {canCreate && <button type="button" className="primary-btn" onClick={() => setTab('new')}><Plus size={15} /> {t('Register Surgery')}</button>}
        </div>
      </div>

      {summary && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>{t('Total Cases')}</span><strong>{summary.totalCases}</strong></div>
          <div className="emg-kpi"><span>{t('Scheduled')}</span><strong>{summary.scheduledCount}</strong></div>
          <div className="emg-kpi"><span>{t('In Theatre')}</span><strong>{summary.inProgressCount}</strong></div>
          <div className="emg-kpi"><span>{t('In Recovery')}</span><strong>{summary.recoveryCount}</strong></div>
          <div className="emg-kpi"><span>{t('Emergency Active')}</span><strong>{summary.emergencyActive}</strong></div>
          <div className="emg-kpi"><span>{t('Theatres Available')}</span><strong>{summary.theatresAvailable}</strong></div>
        </div>
      )}

      <div className="emg-tabs" role="tablist" aria-label={t('Operation Theatre sections')}>
        <button type="button" role="tab" aria-selected={tab === 'cases'} className={`emg-tab ${tab === 'cases' ? 'active' : ''}`} onClick={() => setTab('cases')}>{t('Cases & Schedule')}</button>
        {canCreate && <button type="button" role="tab" aria-selected={tab === 'new'} className={`emg-tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>{t('Register Surgery')}</button>}
        <button type="button" role="tab" aria-selected={tab === 'theatres'} className={`emg-tab ${tab === 'theatres' ? 'active' : ''}`} onClick={() => setTab('theatres')}>{t('Theatres')}</button>
        <button type="button" role="tab" aria-selected={tab === 'procedures'} className={`emg-tab ${tab === 'procedures' ? 'active' : ''}`} onClick={() => setTab('procedures')}>{t('Procedures')}</button>
        {canReports && <button type="button" role="tab" aria-selected={tab === 'reports'} className={`emg-tab ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>{t('Reports')}</button>}
      </div>

      {tab === 'cases' && (
        <>
          <div className="emg-filters">
            <input aria-label={t('Search surgery cases')} placeholder={t('Search case #, procedure, indication...')} value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
            <select aria-label={t('Filter by urgency')} value={filters.urgency} onChange={(e) => setFilters({ ...filters, urgency: e.target.value })}>
              <option value="">{t('All urgencies')}</option>
              {URGENCIES.map((u) => <option key={u} value={u}>{t(OT_LABELS[u] || u.toUpperCase())}</option>)}
            </select>
            <select aria-label={t('Filter by theatre status')} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">{t('All statuses')}</option>
              <option value="requested">{t('Requested')}</option>
              <option value="scheduled">{t('Scheduled')}</option>
              <option value="surgery_in_progress">{t('In Progress')}</option>
              <option value="recovery">{t('Recovery')}</option>
              <option value="surgery_completed">{t('Completed')}</option>
              <option value="cancelled">{t('Cancelled')}</option>
            </select>
          </div>
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Case #')}</th><th>{t('Patient')}</th><th>{t('Procedure')}</th><th>{t('Theatre')}</th><th>{t('Urgency')}</th><th>{t('Status')}</th><th>{t('Actions')}</th></tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={7}>{t('Loading surgery cases...')}</td></tr> : cases.length === 0 ? <tr><td colSpan={7}>{t('No surgery cases found.')}</td></tr> : cases.map((sc) => (
                  <tr key={sc._id}>
                    <td><strong>{sc.caseNumber}</strong></td>
                    <td>{sc.patient?.fullName}<div style={{ fontSize: 11, color: '#64748b' }}>{sc.patient?.patientId}</div></td>
                    <td>{sc.procedureName}<div style={{ fontSize: 11, color: '#64748b' }}>{t(OT_LABELS[sc.sourceType] || sc.sourceType?.toUpperCase())}</div></td>
                    <td>{sc.theatre?.theatreCode || t('Unassigned')}</td>
                    <td><span className={`emg-badge ${sc.urgency === 'emergency' ? 'emg-p-immediate' : sc.urgency === 'urgent' ? 'emg-p-very_urgent' : 'emg-p-less_urgent'}`}>{t(OT_LABELS[sc.urgency] || sc.urgency.toUpperCase())}</span></td>
                    <td><span className="emg-status-pill">{t(OT_LABELS[sc.status] || sc.status.replace(/_/g, ' '))}</span></td>
                    <td><button type="button" className="btn-secondary" onClick={() => openCase(sc)}>{t('Open')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'new' && canCreate && (
        <form className="emg-card" onSubmit={handleCreateCase} style={{ maxWidth: 680 }}>
          <h3><Scissors size={16} /> {t('Register Surgery Case')}</h3>
          <div className="emg-form-grid">
            <label>{t('Patient ID')}<input required aria-label={t('Patient ID')} value={newCase.patientId} onChange={(e) => setNewCase({ ...newCase, patientId: e.target.value })} placeholder="HMS-2026-..." /></label>
            <label>{t('Procedure')}
              <select required aria-label={t('Surgical procedure')} value={newCase.procedureId} onChange={(e) => setNewCase({ ...newCase, procedureId: e.target.value })}>
                <option value="">{t('Select procedure')}</option>
                {procedures.map((p) => <option key={p._id} value={p._id}>{p.code} — {p.name}</option>)}
              </select>
            </label>
            <label>{t('Source')}
              <select aria-label={t('Source encounter')} value={newCase.sourceType} onChange={(e) => setNewCase({ ...newCase, sourceType: e.target.value })}>
                {SOURCES.map((s) => <option key={s} value={s}>{t(OT_LABELS[s] || s.replace(/_/g, ' ').toUpperCase())}</option>)}
              </select>
            </label>
            <label>{t('Urgency')}
              <select aria-label={t('Clinical urgency')} value={newCase.urgency} onChange={(e) => setNewCase({ ...newCase, urgency: e.target.value })}>
                {URGENCIES.map((u) => <option key={u} value={u}>{t(OT_LABELS[u] || u.toUpperCase())}</option>)}
              </select>
            </label>
          </div>
          <label style={{ display: 'block', marginTop: 12 }}>{t('Clinical Indication')}<textarea required aria-label={t('Clinical indication')} rows={3} value={newCase.clinicalIndication} onChange={(e) => setNewCase({ ...newCase, clinicalIndication: e.target.value })} /></label>
          <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{saving ? t('Saving...') : t('Register Case')}</button>
        </form>
      )}

      {tab === 'theatres' && (
        <div className="emg-grid-2">
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Code')}</th><th>{t('Name')}</th><th>{t('Location')}</th><th>{t('Status')}</th></tr></thead>
              <tbody>
                {theatres.length === 0 ? <tr><td colSpan={4}>{t('No theatres configured.')}</td></tr> : theatres.map((th) => (
                  <tr key={th._id}><td><strong>{th.theatreCode}</strong></td><td>{th.name}</td><td>{th.location || '—'}</td><td><span className="emg-status-pill">{t(OT_LABELS[th.status] || th.status.replace(/_/g, ' '))}</span></td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManage && (
            <form className="emg-card" onSubmit={handleCreateTheatre}>
              <h3>{t('Add Operation Theatre')}</h3>
              <label>{t('Theatre Code')}<input required aria-label={t('Theatre code')} value={newTheatre.theatreCode} onChange={(e) => setNewTheatre({ ...newTheatre, theatreCode: e.target.value })} placeholder="OT-01" /></label>
              <label>{t('Name')}<input required aria-label={t('Theatre name')} value={newTheatre.name} onChange={(e) => setNewTheatre({ ...newTheatre, name: e.target.value })} placeholder={t('Main Modular OT 1')} /></label>
              <label>{t('Location')}<input aria-label={t('Theatre location')} value={newTheatre.location} onChange={(e) => setNewTheatre({ ...newTheatre, location: e.target.value })} placeholder={t('2nd Floor Surgical Wing')} /></label>
              <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{t('Add Theatre')}</button>
            </form>
          )}
        </div>
      )}

      {tab === 'procedures' && (
        <div className="emg-grid-2">
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Code')}</th><th>{t('Procedure')}</th><th>{t('Duration')}</th><th>{t('Charge (INR)')}</th></tr></thead>
              <tbody>
                {procedures.length === 0 ? <tr><td colSpan={4}>{t('No procedures configured.')}</td></tr> : procedures.map((p) => (
                  <tr key={p._id}><td><strong>{p.code}</strong></td><td>{p.name}</td><td>{p.estimatedMinutes} {t('min')}</td><td>{(p.chargePaise / 100).toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManage && (
            <form className="emg-card" onSubmit={handleCreateProc}>
              <h3>{t('Add Surgical Procedure')}</h3>
              <label>{t('Code')}<input required aria-label={t('Procedure code')} value={newProc.code} onChange={(e) => setNewProc({ ...newProc, code: e.target.value })} placeholder="APP-01" /></label>
              <label>{t('Name')}<input required aria-label={t('Procedure name')} value={newProc.name} onChange={(e) => setNewProc({ ...newProc, name: e.target.value })} placeholder={t('Laparoscopic Appendectomy')} /></label>
              <label>{t('Est. Minutes')}<input type="number" min={15} aria-label={t('Estimated duration minutes')} value={newProc.estimatedMinutes} onChange={(e) => setNewProc({ ...newProc, estimatedMinutes: e.target.value })} /></label>
              <label>{t('Base Charge (INR)')}<input type="number" min={0} aria-label={t('Procedure base charge INR')} value={newProc.price} onChange={(e) => setNewProc({ ...newProc, price: e.target.value })} /></label>
              <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{t('Add Procedure')}</button>
            </form>
          )}
        </div>
      )}

      {tab === 'reports' && canReports && reports && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>{t('Total Cases')}</span><strong>{reports.totalCases}</strong></div>
          <div className="emg-kpi"><span>{t('Emergency')}</span><strong>{reports.byUrgency?.emergency || 0}</strong></div>
          <div className="emg-kpi"><span>{t('Elective')}</span><strong>{reports.byUrgency?.elective || 0}</strong></div>
          <div className="emg-kpi"><span>{t('Billed (INR)')}</span><strong>{((reports.totalBilledPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Collected (INR)')}</span><strong>{((reports.totalCollectedPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Pending (INR)')}</span><strong>{((reports.totalPendingPaise || 0) / 100).toFixed(2)}</strong></div>
        </div>
      )}

      {selected && (
        <div className="emg-drawer-backdrop" onClick={() => setSelected(null)}>
          <div className="emg-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t('Surgery case {number}', { number: selected.caseNumber })}>
            <div className="emg-header">
              <div>
                <h3>{selected.caseNumber} — {selected.procedureName}</h3>
                <p>{selected.patient?.fullName} ({selected.patient?.patientId}) · {t('Status')}: {t(OT_LABELS[selected.status] || selected.status.replace(/_/g, ' '))}</p>
              </div>
              <button type="button" className="btn-secondary" aria-label={t('Close case drawer')} onClick={() => setSelected(null)}><X size={16} /></button>
            </div>

            {canSchedule && (
              <form className="emg-card" onSubmit={handleSchedule}>
                <h4><Calendar size={14} /> {t('Schedule / Reserve OT')}</h4>
                <div className="emg-form-grid">
                  <label>{t('Theatre')}
                    <select required aria-label={t('Select theatre')} value={schedForm.theatreId} onChange={(e) => setSchedForm({ ...schedForm, theatreId: e.target.value })}>
                      <option value="">{t('Select OT')}</option>
                      {theatres.map((th) => <option key={th._id} value={th._id}>{th.theatreCode} — {th.name} ({t(OT_LABELS[th.status] || th.status)})</option>)}
                    </select>
                  </label>
                  <label>{t('Start')}<input required type="datetime-local" aria-label={t('Scheduled start')} value={schedForm.scheduledStart} onChange={(e) => setSchedForm({ ...schedForm, scheduledStart: e.target.value })} /></label>
                  <label>{t('Duration (min)')}<input type="number" min={15} aria-label={t('Duration minutes')} value={schedForm.durationMinutes} onChange={(e) => setSchedForm({ ...schedForm, durationMinutes: e.target.value })} /></label>
                </div>
                <button type="submit" className="primary-btn" style={{ marginTop: 8 }} disabled={saving}>{t('Reserve Slot')}</button>
              </form>
            )}

            {canBilling && billing && (
              <div className="emg-card" style={{ marginTop: 12 }}>
                <h4>{t('Billing Summary')}</h4>
                <p>{t('Charge')}: INR {(billing.chargePaise / 100).toFixed(2)} · {t('Paid')}: INR {(billing.netPaidPaise / 100).toFixed(2)} · {t('Outstanding')}: INR {(billing.outstandingPaise / 100).toFixed(2)}</p>
                {billing.outstandingPaise > 0 && (
                  <form onSubmit={handleRecordPayment} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    <select aria-label={t('Payment mode')} value={payForm.paymentMode} onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value })}>
                      {PAYMENT_MODES.map((m) => <option key={m} value={m}>{t(OT_LABELS[m] || m.replace(/_/g, ' ').toUpperCase())}</option>)}
                    </select>
                    <input type="number" min={1} aria-label={t('Amount in paise optional')} placeholder={t('Full balance if blank (paise)')} value={payForm.amountPaise} onChange={(e) => setPayForm({ ...payForm, amountPaise: e.target.value })} />
                    <button type="submit" className="primary-btn" disabled={saving}>{t('Record Payment')}</button>
                  </form>
                )}
              </div>
            )}

            <div className="emg-card" style={{ marginTop: 12 }}>
              <small style={{ color: '#64748b' }}>
                {t('Blood Bank Integration: unavailable pending Blood Bank module. Clinical decisions require authorized hospital staff confirmation.')}
              </small>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
