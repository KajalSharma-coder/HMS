import { useCallback, useEffect, useState } from 'react'
import { Plus, RefreshCw, Calendar, Scissors, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import './EmergencyPage.css'

const URGENCIES = ['elective', 'urgent', 'emergency']
const SOURCES = ['opd', 'ipd', 'emergency', 'external_referral']
const THEATRE_STATUSES = ['available', 'reserved', 'occupied', 'cleaning', 'maintenance', 'out_of_service']
const PAYMENT_MODES = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']

function hasPermission(user, perm) {
  if (!user) return false
  if (['super_admin', 'hospital_admin'].includes(user.role)) return true
  const perms = user.effectivePermissions || user.permissions || []
  return perms.includes('*') || perms.includes(perm)
}

export default function OperationTheatrePage() {
  const { user } = useAuth()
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
      toast.error(err.response?.data?.message || 'Failed to load Operation Theatre data')
    } finally {
      setLoading(false)
    }
  }, [filters, canReports])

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
      toast.success('Operation theatre created')
      setNewTheatre({ theatreCode: '', name: '', location: '' })
      await loadAll()
    } catch (err) { toast.error(err.response?.data?.message || 'Failed to create theatre') }
    finally { setSaving(false) }
  }

  const handleCreateProc = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/ot/procedures', { ...newProc, price: Number(newProc.price) || 0, estimatedMinutes: Number(newProc.estimatedMinutes) || 60 })
      toast.success('Surgical procedure added')
      setNewProc({ code: '', name: '', category: 'general', estimatedMinutes: 60, price: 15000 })
      await loadAll()
    } catch (err) { toast.error(err.response?.data?.message || 'Failed to create procedure') }
    finally { setSaving(false) }
  }

  const handleCreateCase = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/ot/cases', newCase)
      toast.success('Surgery case registered')
      setNewCase({ patientId: '', procedureId: '', sourceType: 'ipd', urgency: 'elective', clinicalIndication: '' })
      setTab('cases')
      await loadAll()
    } catch (err) { toast.error(err.response?.data?.message || 'Failed to register surgery case') }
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
      toast.success('OT slot reserved')
      await loadAll()
    } catch (err) { toast.error(err.response?.data?.message || 'Scheduling conflict') }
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
      toast.success('Payment recorded & invoice generated')
      const bRes = await api.get(`/ot/cases/${selected._id}/billing`)
      setBilling(bRes.data.data)
      await loadAll()
    } catch (err) { toast.error(err.response?.data?.message || 'Payment failed') }
    finally { setSaving(false) }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1>Operation Theatre</h1>
          <p>Surgical scheduling, team assignment, pre-op assessment, safety checklists, anaesthesia, recovery, and billing.</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> Refresh</button>
          {canCreate && <button type="button" className="primary-btn" onClick={() => setTab('new')}><Plus size={15} /> Register Surgery</button>}
        </div>
      </div>

      {summary && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>Total Cases</span><strong>{summary.totalCases}</strong></div>
          <div className="emg-kpi"><span>Scheduled</span><strong>{summary.scheduledCount}</strong></div>
          <div className="emg-kpi"><span>In Theatre</span><strong>{summary.inProgressCount}</strong></div>
          <div className="emg-kpi"><span>In Recovery</span><strong>{summary.recoveryCount}</strong></div>
          <div className="emg-kpi"><span>Emergency Active</span><strong>{summary.emergencyActive}</strong></div>
          <div className="emg-kpi"><span>Theatres Available</span><strong>{summary.theatresAvailable}</strong></div>
        </div>
      )}

      <div className="emg-tabs" role="tablist" aria-label="Operation Theatre sections">
        <button type="button" role="tab" aria-selected={tab === 'cases'} className={`emg-tab ${tab === 'cases' ? 'active' : ''}`} onClick={() => setTab('cases')}>Cases &amp; Schedule</button>
        {canCreate && <button type="button" role="tab" aria-selected={tab === 'new'} className={`emg-tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>Register Surgery</button>}
        <button type="button" role="tab" aria-selected={tab === 'theatres'} className={`emg-tab ${tab === 'theatres' ? 'active' : ''}`} onClick={() => setTab('theatres')}>Theatres</button>
        <button type="button" role="tab" aria-selected={tab === 'procedures'} className={`emg-tab ${tab === 'procedures' ? 'active' : ''}`} onClick={() => setTab('procedures')}>Procedures</button>
        {canReports && <button type="button" role="tab" aria-selected={tab === 'reports'} className={`emg-tab ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>Reports</button>}
      </div>

      {tab === 'cases' && (
        <>
          <div className="emg-filters">
            <input aria-label="Search surgery cases" placeholder="Search case #, procedure, indication..." value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
            <select aria-label="Filter by urgency" value={filters.urgency} onChange={(e) => setFilters({ ...filters, urgency: e.target.value })}>
              <option value="">All urgencies</option>
              {URGENCIES.map((u) => <option key={u} value={u}>{u.toUpperCase()}</option>)}
            </select>
            <select aria-label="Filter by theatre status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">All statuses</option>
              <option value="requested">Requested</option>
              <option value="scheduled">Scheduled</option>
              <option value="surgery_in_progress">In Progress</option>
              <option value="recovery">Recovery</option>
              <option value="surgery_completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>Case #</th><th>Patient</th><th>Procedure</th><th>Theatre</th><th>Urgency</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={7}>Loading surgery cases...</td></tr> : cases.length === 0 ? <tr><td colSpan={7}>No surgery cases found.</td></tr> : cases.map((sc) => (
                  <tr key={sc._id}>
                    <td><strong>{sc.caseNumber}</strong></td>
                    <td>{sc.patient?.fullName}<div style={{ fontSize: 11, color: '#64748b' }}>{sc.patient?.patientId}</div></td>
                    <td>{sc.procedureName}<div style={{ fontSize: 11, color: '#64748b' }}>{sc.sourceType?.toUpperCase()}</div></td>
                    <td>{sc.theatre?.theatreCode || 'Unassigned'}</td>
                    <td><span className={`emg-badge ${sc.urgency === 'emergency' ? 'emg-p-immediate' : sc.urgency === 'urgent' ? 'emg-p-very_urgent' : 'emg-p-less_urgent'}`}>{sc.urgency.toUpperCase()}</span></td>
                    <td><span className="emg-status-pill">{sc.status.replace(/_/g, ' ')}</span></td>
                    <td><button type="button" className="btn-secondary" onClick={() => openCase(sc)}>Open</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'new' && canCreate && (
        <form className="emg-card" onSubmit={handleCreateCase} style={{ maxWidth: 680 }}>
          <h3><Scissors size={16} /> Register Surgery Case</h3>
          <div className="emg-form-grid">
            <label>Patient ID<input required aria-label="Patient ID" value={newCase.patientId} onChange={(e) => setNewCase({ ...newCase, patientId: e.target.value })} placeholder="HMS-2026-..." /></label>
            <label>Procedure
              <select required aria-label="Surgical procedure" value={newCase.procedureId} onChange={(e) => setNewCase({ ...newCase, procedureId: e.target.value })}>
                <option value="">Select procedure</option>
                {procedures.map((p) => <option key={p._id} value={p._id}>{p.code} — {p.name}</option>)}
              </select>
            </label>
            <label>Source
              <select aria-label="Source encounter" value={newCase.sourceType} onChange={(e) => setNewCase({ ...newCase, sourceType: e.target.value })}>
                {SOURCES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ').toUpperCase()}</option>)}
              </select>
            </label>
            <label>Urgency
              <select aria-label="Clinical urgency" value={newCase.urgency} onChange={(e) => setNewCase({ ...newCase, urgency: e.target.value })}>
                {URGENCIES.map((u) => <option key={u} value={u}>{u.toUpperCase()}</option>)}
              </select>
            </label>
          </div>
          <label style={{ display: 'block', marginTop: 12 }}>Clinical Indication<textarea required aria-label="Clinical indication" rows={3} value={newCase.clinicalIndication} onChange={(e) => setNewCase({ ...newCase, clinicalIndication: e.target.value })} /></label>
          <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{saving ? 'Saving...' : 'Register Case'}</button>
        </form>
      )}

      {tab === 'theatres' && (
        <div className="emg-grid-2">
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>Code</th><th>Name</th><th>Location</th><th>Status</th></tr></thead>
              <tbody>
                {theatres.length === 0 ? <tr><td colSpan={4}>No theatres configured.</td></tr> : theatres.map((t) => (
                  <tr key={t._id}><td><strong>{t.theatreCode}</strong></td><td>{t.name}</td><td>{t.location || '—'}</td><td><span className="emg-status-pill">{t.status.replace(/_/g, ' ')}</span></td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManage && (
            <form className="emg-card" onSubmit={handleCreateTheatre}>
              <h3>Add Operation Theatre</h3>
              <label>Theatre Code<input required aria-label="Theatre code" value={newTheatre.theatreCode} onChange={(e) => setNewTheatre({ ...newTheatre, theatreCode: e.target.value })} placeholder="OT-01" /></label>
              <label>Name<input required aria-label="Theatre name" value={newTheatre.name} onChange={(e) => setNewTheatre({ ...newTheatre, name: e.target.value })} placeholder="Main Modular OT 1" /></label>
              <label>Location<input aria-label="Theatre location" value={newTheatre.location} onChange={(e) => setNewTheatre({ ...newTheatre, location: e.target.value })} placeholder="2nd Floor Surgical Wing" /></label>
              <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>Add Theatre</button>
            </form>
          )}
        </div>
      )}

      {tab === 'procedures' && (
        <div className="emg-grid-2">
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>Code</th><th>Procedure</th><th>Duration</th><th>Charge (INR)</th></tr></thead>
              <tbody>
                {procedures.length === 0 ? <tr><td colSpan={4}>No procedures configured.</td></tr> : procedures.map((p) => (
                  <tr key={p._id}><td><strong>{p.code}</strong></td><td>{p.name}</td><td>{p.estimatedMinutes} min</td><td>{(p.chargePaise / 100).toFixed(2)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {canManage && (
            <form className="emg-card" onSubmit={handleCreateProc}>
              <h3>Add Surgical Procedure</h3>
              <label>Code<input required aria-label="Procedure code" value={newProc.code} onChange={(e) => setNewProc({ ...newProc, code: e.target.value })} placeholder="APP-01" /></label>
              <label>Name<input required aria-label="Procedure name" value={newProc.name} onChange={(e) => setNewProc({ ...newProc, name: e.target.value })} placeholder="Laparoscopic Appendectomy" /></label>
              <label>Est. Minutes<input type="number" min={15} aria-label="Estimated duration minutes" value={newProc.estimatedMinutes} onChange={(e) => setNewProc({ ...newProc, estimatedMinutes: e.target.value })} /></label>
              <label>Base Charge (INR)<input type="number" min={0} aria-label="Procedure base charge INR" value={newProc.price} onChange={(e) => setNewProc({ ...newProc, price: e.target.value })} /></label>
              <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>Add Procedure</button>
            </form>
          )}
        </div>
      )}

      {tab === 'reports' && canReports && reports && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>Total Cases</span><strong>{reports.totalCases}</strong></div>
          <div className="emg-kpi"><span>Emergency</span><strong>{reports.byUrgency?.emergency || 0}</strong></div>
          <div className="emg-kpi"><span>Elective</span><strong>{reports.byUrgency?.elective || 0}</strong></div>
          <div className="emg-kpi"><span>Billed (INR)</span><strong>{((reports.totalBilledPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>Collected (INR)</span><strong>{((reports.totalCollectedPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>Pending (INR)</span><strong>{((reports.totalPendingPaise || 0) / 100).toFixed(2)}</strong></div>
        </div>
      )}

      {selected && (
        <div className="emg-drawer-backdrop" onClick={() => setSelected(null)}>
          <div className="emg-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Surgery case ${selected.caseNumber}`}>
            <div className="emg-header">
              <div>
                <h3>{selected.caseNumber} — {selected.procedureName}</h3>
                <p>{selected.patient?.fullName} ({selected.patient?.patientId}) · Status: {selected.status.replace(/_/g, ' ')}</p>
              </div>
              <button type="button" className="btn-secondary" aria-label="Close case drawer" onClick={() => setSelected(null)}><X size={16} /></button>
            </div>

            {canSchedule && (
              <form className="emg-card" onSubmit={handleSchedule}>
                <h4><Calendar size={14} /> Schedule / Reserve OT</h4>
                <div className="emg-form-grid">
                  <label>Theatre
                    <select required aria-label="Select theatre" value={schedForm.theatreId} onChange={(e) => setSchedForm({ ...schedForm, theatreId: e.target.value })}>
                      <option value="">Select OT</option>
                      {theatres.map((t) => <option key={t._id} value={t._id}>{t.theatreCode} — {t.name} ({t.status})</option>)}
                    </select>
                  </label>
                  <label>Start<input required type="datetime-local" aria-label="Scheduled start" value={schedForm.scheduledStart} onChange={(e) => setSchedForm({ ...schedForm, scheduledStart: e.target.value })} /></label>
                  <label>Duration (min)<input type="number" min={15} aria-label="Duration minutes" value={schedForm.durationMinutes} onChange={(e) => setSchedForm({ ...schedForm, durationMinutes: e.target.value })} /></label>
                </div>
                <button type="submit" className="primary-btn" style={{ marginTop: 8 }} disabled={saving}>Reserve Slot</button>
              </form>
            )}

            {canBilling && billing && (
              <div className="emg-card" style={{ marginTop: 12 }}>
                <h4>Billing Summary</h4>
                <p>Charge: INR {(billing.chargePaise / 100).toFixed(2)} · Paid: INR {(billing.netPaidPaise / 100).toFixed(2)} · Outstanding: INR {(billing.outstandingPaise / 100).toFixed(2)}</p>
                {billing.outstandingPaise > 0 && (
                  <form onSubmit={handleRecordPayment} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    <select aria-label="Payment mode" value={payForm.paymentMode} onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value })}>
                      {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m.replace(/_/g, ' ').toUpperCase()}</option>)}
                    </select>
                    <input type="number" min={1} aria-label="Amount in paise optional" placeholder="Full balance if blank (paise)" value={payForm.amountPaise} onChange={(e) => setPayForm({ ...payForm, amountPaise: e.target.value })} />
                    <button type="submit" className="primary-btn" disabled={saving}>Record Payment</button>
                  </form>
                )}
              </div>
            )}

            <div className="emg-card" style={{ marginTop: 12 }}>
              <small style={{ color: '#64748b' }}>
                Blood Bank Integration: unavailable pending Blood Bank module. Clinical decisions require authorized hospital staff confirmation.
              </small>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
