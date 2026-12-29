import { useCallback, useEffect, useState } from 'react'
import { Droplets, Plus, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import './EmergencyPage.css'

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
const COMPONENTS = ['whole_blood', 'packed_rbc', 'plasma_ffp', 'platelets', 'cryoprecipitate']
const SOURCES = ['emergency', 'ot', 'ipd', 'other']
const URGENCIES = ['routine', 'urgent', 'emergency']

const BLOOD_LABELS = {
  available: 'Available',
  reserved: 'Reserved',
  quarantined: 'Quarantined',
  issued: 'Issued',
  recalled: 'Recalled',
  expired: 'Expired',
  pending: 'Pending',
  passed: 'Passed',
  failed: 'Failed',
  requested: 'Requested',
  approved: 'Approved',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
  eligible: 'Eligible',
  deferred: 'Deferred',
  whole_blood: 'Whole Blood',
  packed_rbc: 'Packed RBC',
  plasma_ffp: 'Plasma FFP',
  platelets: 'Platelets',
  cryoprecipitate: 'Cryoprecipitate',
  emergency: 'Emergency',
  ot: 'OT',
  ipd: 'IPD',
  other: 'Other',
  routine: 'Routine',
  urgent: 'Urgent',
}

export default function BloodBankPage() {
  const { user } = useAuth()
  const { t } = useCustomization()
  const hasPerm = useCallback(
    (p) => user?.role === 'super_admin' || user?.role === 'hospital_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(p) || user?.effectivePermissions?.includes(p),
    [user]
  )
  const canDonors = hasPerm('bloodbank:donors')
  const canRequest = hasPerm('bloodbank:request')
  const canReports = hasPerm('bloodbank:reports')

  const [tab, setTab] = useState('units')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [summary, setSummary] = useState(null)
  const [units, setUnits] = useState([])
  const [donors, setDonors] = useState([])
  const [requests, setRequests] = useState([])
  const [reports, setReports] = useState(null)
  const [groupFilter, setGroupFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  const [donorForm, setDonorForm] = useState({ fullName: '', mobile: '', bloodGroup: 'O+', age: 28, consentRecorded: true })
  const [reqForm, setReqForm] = useState({ patientId: '', componentType: 'packed_rbc', quantity: 1, sourceType: 'ipd', urgency: 'routine', clinicalIndication: '' })

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const uQs = new URLSearchParams()
      if (groupFilter) uQs.set('bloodGroup', groupFilter)
      if (statusFilter) uQs.set('status', statusFilter)
      const [sumR, unitR, reqR] = await Promise.all([
        api.get('/blood-bank/summary'),
        api.get(`/blood-bank/units?${uQs.toString()}`),
        api.get('/blood-bank/requests'),
      ])
      setSummary(sumR.data?.data || null)
      setUnits(unitR.data?.data?.units || [])
      setRequests(reqR.data?.data?.requests || [])
      if (canDonors) {
        const dR = await api.get('/blood-bank/donors').catch(() => null)
        if (dR?.data?.data?.donors) setDonors(dR.data.data.donors)
      }
      if (canReports) {
        const rR = await api.get('/blood-bank/reports').catch(() => null)
        if (rR?.data?.data) setReports(rR.data.data)
      }
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Failed to load Blood Bank data'))
    } finally {
      setLoading(false)
    }
  }, [groupFilter, statusFilter, canDonors, canReports, t])

  useEffect(() => { void loadAll() }, [loadAll])

  const handleRegisterDonor = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/blood-bank/donors', donorForm)
      toast.success(t('Donor registered'))
      setDonorForm({ fullName: '', mobile: '', bloodGroup: 'O+', age: 28, consentRecorded: true })
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Could not register donor')) }
    finally { setSaving(false) }
  }

  const handleCreateRequest = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/blood-bank/requests', { ...reqForm, quantity: Number(reqForm.quantity) || 1 })
      toast.success(t('Blood request submitted'))
      setReqForm({ patientId: '', componentType: 'packed_rbc', quantity: 1, sourceType: 'ipd', urgency: 'routine', clinicalIndication: '' })
      setTab('requests')
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Could not submit request')) }
    finally { setSaving(false) }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1><Droplets size={18} style={{ verticalAlign: 'text-bottom' }} /> {t('Blood Bank & Transfusion')}</h1>
          <p>{t('Unit-level inventory, donor eligibility, screening quarantine, crossmatch documentation, recalls, and transfusion records.')}</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> {t('Refresh')}</button>
          {canRequest && <button type="button" className="primary-btn" onClick={() => setTab('new-request')}><Plus size={15} /> {t('Request Blood')}</button>}
        </div>
      </div>

      {summary && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>{t('Available Units')}</span><strong>{summary.availableUnits}</strong></div>
          <div className="emg-kpi"><span>{t('Reserved Units')}</span><strong>{summary.reservedUnits}</strong></div>
          <div className="emg-kpi"><span>{t('Quarantined')}</span><strong>{summary.quarantinedUnits}</strong></div>
          <div className="emg-kpi"><span>{t('Expiring (7d)')}</span><strong>{summary.expiringSoon}</strong></div>
          <div className="emg-kpi"><span>{t('Open Requests')}</span><strong>{summary.openRequests}</strong></div>
          <div className="emg-kpi"><span>{t('Open Recalls')}</span><strong>{summary.openRecalls}</strong></div>
        </div>
      )}

      <div className="emg-tabs" role="tablist" aria-label={t('Blood Bank sections')}>
        <button type="button" role="tab" aria-selected={tab === 'units'} className={`emg-tab ${tab === 'units' ? 'active' : ''}`} onClick={() => setTab('units')}>{t('Unit Inventory')}</button>
        <button type="button" role="tab" aria-selected={tab === 'requests'} className={`emg-tab ${tab === 'requests' ? 'active' : ''}`} onClick={() => setTab('requests')}>{t('Blood Requests')}</button>
        {canRequest && <button type="button" role="tab" aria-selected={tab === 'new-request'} className={`emg-tab ${tab === 'new-request' ? 'active' : ''}`} onClick={() => setTab('new-request')}>{t('New Request')}</button>}
        {canDonors && <button type="button" role="tab" aria-selected={tab === 'donors'} className={`emg-tab ${tab === 'donors' ? 'active' : ''}`} onClick={() => setTab('donors')}>{t('Donors')}</button>}
        {canReports && <button type="button" role="tab" aria-selected={tab === 'reports'} className={`emg-tab ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>{t('Reports')}</button>}
      </div>

      {tab === 'units' && (
        <>
          <div className="emg-filters">
            <select aria-label={t('Filter units by blood group')} value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
              <option value="">{t('All blood groups')}</option>
              {BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
            <select aria-label={t('Filter units by status')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('All statuses')}</option>
              <option value="available">{t('Available')}</option>
              <option value="reserved">{t('Reserved')}</option>
              <option value="quarantined">{t('Quarantined')}</option>
              <option value="issued">{t('Issued')}</option>
              <option value="recalled">{t('Recalled')}</option>
              <option value="expired">{t('Expired')}</option>
            </select>
          </div>
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Unit #')}</th><th>{t('Group')}</th><th>{t('Component')}</th><th>{t('Volume')}</th><th>{t('Expiry')}</th><th>{t('Screening')}</th><th>{t('Status')}</th></tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={7}>{t('Loading blood units...')}</td></tr> : units.length === 0 ? <tr><td colSpan={7}>{t('No blood units recorded.')}</td></tr> : units.map((u) => (
                  <tr key={u._id}>
                    <td><strong>{u.unitNumber}</strong></td>
                    <td>{u.bloodGroup}</td>
                    <td>{t(BLOOD_LABELS[u.componentType] || u.componentType.replace(/_/g, ' '))}</td>
                    <td>{u.volumeMl} mL</td>
                    <td>{u.expiresAt ? new Date(u.expiresAt).toLocaleDateString() : '—'}</td>
                    <td>{t(BLOOD_LABELS[u.screeningStatus] || u.screeningStatus.toUpperCase())}</td>
                    <td><span className="emg-status-pill">{t(BLOOD_LABELS[u.status] || u.status.toUpperCase())}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'requests' && (
        <div className="emg-table-wrap">
          <table className="emg-table">
            <thead><tr><th>{t('Request #')}</th><th>{t('Patient')}</th><th>{t('Component')}</th><th>{t('Qty')}</th><th>{t('Source')}</th><th>{t('Urgency')}</th><th>{t('Status')}</th></tr></thead>
            <tbody>
              {requests.length === 0 ? <tr><td colSpan={7}>{t('No blood requests found.')}</td></tr> : requests.map((r) => (
                <tr key={r._id}>
                  <td><strong>{r.requestNumber}</strong></td>
                  <td>{r.patient?.fullName} ({r.patient?.patientId})</td>
                  <td>{t(BLOOD_LABELS[r.componentType] || r.componentType.replace(/_/g, ' '))}</td>
                  <td>{r.quantity}</td>
                  <td>{t(BLOOD_LABELS[r.sourceType] || r.sourceType.toUpperCase())}</td>
                  <td><span className={`emg-badge ${r.urgency === 'emergency' ? 'emg-p-immediate' : r.urgency === 'urgent' ? 'emg-p-very_urgent' : 'emg-p-less_urgent'}`}>{t(BLOOD_LABELS[r.urgency] || r.urgency.toUpperCase())}</span></td>
                  <td><span className="emg-status-pill">{t(BLOOD_LABELS[r.status] || r.status.toUpperCase())}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'new-request' && canRequest && (
        <form className="emg-card" onSubmit={handleCreateRequest} style={{ maxWidth: 680 }}>
          <h3>{t('Create Patient Blood Request')}</h3>
          <div className="emg-form-grid">
            <label>{t('Patient ID')}<input required aria-label={t('Patient ID')} value={reqForm.patientId} onChange={(e) => setReqForm({ ...reqForm, patientId: e.target.value })} placeholder="HMS-2026-..." /></label>
            <label>{t('Component')}
              <select aria-label={t('Blood component type')} value={reqForm.componentType} onChange={(e) => setReqForm({ ...reqForm, componentType: e.target.value })}>
                {COMPONENTS.map((c) => <option key={c} value={c}>{t(BLOOD_LABELS[c] || c.replace(/_/g, ' ').toUpperCase())}</option>)}
              </select>
            </label>
            <label>{t('Quantity (units)')}<input type="number" min={1} max={20} aria-label={t('Quantity')} value={reqForm.quantity} onChange={(e) => setReqForm({ ...reqForm, quantity: e.target.value })} /></label>
            <label>{t('Source')}
              <select aria-label={t('Request source')} value={reqForm.sourceType} onChange={(e) => setReqForm({ ...reqForm, sourceType: e.target.value })}>
                {SOURCES.map((s) => <option key={s} value={s}>{t(BLOOD_LABELS[s] || s.toUpperCase())}</option>)}
              </select>
            </label>
            <label>{t('Urgency')}
              <select aria-label={t('Urgency')} value={reqForm.urgency} onChange={(e) => setReqForm({ ...reqForm, urgency: e.target.value })}>
                {URGENCIES.map((u) => <option key={u} value={u}>{t(BLOOD_LABELS[u] || u.toUpperCase())}</option>)}
              </select>
            </label>
          </div>
          <label style={{ display: 'block', marginTop: 12 }}>{t('Clinical Indication')}<textarea required aria-label={t('Clinical indication')} rows={3} value={reqForm.clinicalIndication} onChange={(e) => setReqForm({ ...reqForm, clinicalIndication: e.target.value })} /></label>
          <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{saving ? t('Submitting...') : t('Submit Request')}</button>
        </form>
      )}

      {tab === 'donors' && canDonors && (
        <div className="emg-grid-2">
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Donor #')}</th><th>{t('Name')}</th><th>{t('Group')}</th><th>{t('Eligibility')}</th></tr></thead>
              <tbody>
                {donors.length === 0 ? <tr><td colSpan={4}>{t('No donors registered.')}</td></tr> : donors.map((d) => (
                  <tr key={d._id}><td><strong>{d.donorNumber}</strong></td><td>{d.fullName}</td><td>{d.bloodGroup}</td><td><span className="emg-status-pill">{t(BLOOD_LABELS[d.eligibilityStatus] || d.eligibilityStatus.replace(/_/g, ' '))}</span></td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <form className="emg-card" onSubmit={handleRegisterDonor}>
            <h3>{t('Register Blood Donor')}</h3>
            <label>{t('Full Name')}<input required aria-label={t('Donor full name')} value={donorForm.fullName} onChange={(e) => setDonorForm({ ...donorForm, fullName: e.target.value })} /></label>
            <label>{t('Mobile')}<input required aria-label={t('Donor mobile')} value={donorForm.mobile} onChange={(e) => setDonorForm({ ...donorForm, mobile: e.target.value })} /></label>
            <label>{t('Blood Group')}
              <select aria-label={t('Donor blood group')} value={donorForm.bloodGroup} onChange={(e) => setDonorForm({ ...donorForm, bloodGroup: e.target.value })}>
                {BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
            <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{t('Register Donor')}</button>
          </form>
        </div>
      )}

      {tab === 'reports' && canReports && reports && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>{t('Total Donors')}</span><strong>{reports.totalDonors}</strong></div>
          <div className="emg-kpi"><span>{t('Total Donations')}</span><strong>{reports.totalDonations}</strong></div>
          <div className="emg-kpi"><span>{t('Total Recalls')}</span><strong>{reports.totalRecalls}</strong></div>
          <div className="emg-kpi"><span>{t('Billed (INR)')}</span><strong>{((reports.totalBilledPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Collected (INR)')}</span><strong>{((reports.totalCollectedPaise || 0) / 100).toFixed(2)}</strong></div>
        </div>
      )}
    </div>
  )
}

