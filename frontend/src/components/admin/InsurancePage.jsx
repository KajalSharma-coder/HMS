import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import './EmergencyPage.css'

const STATUS_LABELS = {
  draft: 'Draft',
  submitted: 'Submitted',
  query_raised: 'Query Raised',
  approved: 'Approved',
  partially_approved: 'Partially Approved',
  partially_settled: 'Partially Settled',
  settled: 'Settled',
  rejected: 'Rejected',
  pending: 'Pending',
  verified: 'Verified',
  unverified: 'Unverified',
  expired: 'Expired',
  cashless: 'Cashless',
  reimbursement: 'Reimbursement',
  private: 'Private',
  corporate: 'Corporate',
  government_scheme: 'Government Scheme',
  self_funded: 'Self Funded',
}

export default function InsurancePage() {
  const { user } = useAuth()
  const { t } = useCustomization()
  const hasPerm = useCallback(
    (p) => user?.role === 'super_admin' || user?.role === 'hospital_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(p) || user?.effectivePermissions?.includes(p),
    [user]
  )
  const canProviders = hasPerm('insurance:providers')
  const canReports = hasPerm('insurance:reports')

  const [tab, setTab] = useState('claims')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [summary, setSummary] = useState(null)
  const [providers, setProviders] = useState([])
  const [tpas, setTpas] = useState([])
  const [policies, setPolicies] = useState([])
  const [cases, setCases] = useState([])
  const [claims, setClaims] = useState([])
  const [reports, setReports] = useState(null)
  const [statusFilter, setStatusFilter] = useState('')
  const [newInsurer, setNewInsurer] = useState({ code: '', name: '', category: 'private', cashlessEnabled: true })

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const cQs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''
      const [sumR, prR, tpaR, polR, casR, clmR] = await Promise.all([
        api.get('/insurance/summary'),
        api.get('/insurance/providers'),
        api.get('/insurance/tpas'),
        api.get('/insurance/policies'),
        api.get('/insurance/cases'),
        api.get(`/insurance/claims${cQs}`),
      ])
      setSummary(sumR.data?.data || null)
      setProviders(prR.data?.data?.providers || [])
      setTpas(tpaR.data?.data?.tpas || [])
      setPolicies(polR.data?.data?.policies || [])
      setCases(casR.data?.data?.cases || [])
      setClaims(clmR.data?.data?.claims || [])
      if (canReports) {
        const repR = await api.get('/insurance/reports').catch(() => null)
        if (repR?.data?.data) setReports(repR.data.data)
      }
    } catch (err) {
      toast.error(t(err.response?.data?.message || 'Failed to load Insurance data'))
    } finally {
      setLoading(false)
    }
  }, [statusFilter, canReports, t])

  useEffect(() => { void loadAll() }, [loadAll])

  const handleAddInsurer = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/insurance/providers', newInsurer)
      toast.success(t('Insurance provider added'))
      setNewInsurer({ code: '', name: '', category: 'private', cashlessEnabled: true })
      await loadAll()
    } catch (err) { toast.error(t(err.response?.data?.message || 'Could not add insurer')) }
    finally { setSaving(false) }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1><ShieldCheck size={18} style={{ verticalAlign: 'text-bottom' }} /> {t('Insurance & TPA')}</h1>
          <p>{t('Payer masters, policy verification, cashless pre-authorization, claims lifecycle, settlements, and receivables.')}</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> {t('Refresh')}</button>
        </div>
      </div>

      {summary && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>{t('Insurers')}</span><strong>{summary.providers}</strong></div>
          <div className="emg-kpi"><span>{t('Policies')}</span><strong>{summary.policies}</strong></div>
          <div className="emg-kpi"><span>{t('Pending Pre-Auth')}</span><strong>{summary.pendingPreAuth}</strong></div>
          <div className="emg-kpi"><span>{t('Total Claims')}</span><strong>{summary.totalClaims}</strong></div>
          <div className="emg-kpi"><span>{t('Approved (INR)')}</span><strong>{((summary.totalApprovedPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Receivable (INR)')}</span><strong>{((summary.receivablePaise || 0) / 100).toFixed(2)}</strong></div>
        </div>
      )}

      <div className="emg-tabs" role="tablist" aria-label={t('Insurance sections')}>
        <button type="button" role="tab" aria-selected={tab === 'claims'} className={`emg-tab ${tab === 'claims' ? 'active' : ''}`} onClick={() => setTab('claims')}>{t('Claims')}</button>
        <button type="button" role="tab" aria-selected={tab === 'cases'} className={`emg-tab ${tab === 'cases' ? 'active' : ''}`} onClick={() => setTab('cases')}>{t('Pre-Auth & Cases')}</button>
        <button type="button" role="tab" aria-selected={tab === 'policies'} className={`emg-tab ${tab === 'policies' ? 'active' : ''}`} onClick={() => setTab('policies')}>{t('Policies')}</button>
        <button type="button" role="tab" aria-selected={tab === 'providers'} className={`emg-tab ${tab === 'providers' ? 'active' : ''}`} onClick={() => setTab('providers')}>{t('Insurers & TPAs')}</button>
        {canReports && <button type="button" role="tab" aria-selected={tab === 'reports'} className={`emg-tab ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>{t('Reports')}</button>}
      </div>

      {tab === 'claims' && (
        <>
          <div className="emg-filters">
            <select aria-label={t('Filter claims by status')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('All statuses')}</option>
              <option value="draft">{t('Draft')}</option>
              <option value="submitted">{t('Submitted')}</option>
              <option value="query_raised">{t('Query Raised')}</option>
              <option value="approved">{t('Approved')}</option>
              <option value="partially_approved">{t('Partially Approved')}</option>
              <option value="partially_settled">{t('Partially Settled')}</option>
              <option value="settled">{t('Settled')}</option>
              <option value="rejected">{t('Rejected')}</option>
            </select>
          </div>
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Claim #')}</th><th>{t('Patient')}</th><th>{t('Insurer')}</th><th>{t('Claimed')}</th><th>{t('Approved')}</th><th>{t('Settled')}</th><th>{t('Status')}</th></tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={7}>{t('Loading claims...')}</td></tr> : claims.length === 0 ? <tr><td colSpan={7}>{t('No claims found.')}</td></tr> : claims.map((c) => (
                  <tr key={c._id}>
                    <td><strong>{c.claimNumber}</strong></td>
                    <td>{c.patient?.fullName} ({c.patient?.patientId})</td>
                    <td>{c.insurer?.name || '—'}</td>
                    <td>{(c.claimedPaise / 100).toFixed(2)}</td>
                    <td>{(c.approvedPaise / 100).toFixed(2)}</td>
                    <td>{(c.settledPaise / 100).toFixed(2)}</td>
                    <td><span className="emg-status-pill">{t(STATUS_LABELS[c.status] || c.status.replace(/_/g, ' '))}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'cases' && (
        <div className="emg-table-wrap">
          <table className="emg-table">
            <thead><tr><th>{t('Case #')}</th><th>{t('Patient')}</th><th>{t('Mode')}</th><th>{t('Pre-Auth')}</th><th>{t('Requested')}</th><th>{t('Approved')}</th></tr></thead>
            <tbody>
              {cases.length === 0 ? <tr><td colSpan={6}>{t('No insurance cases found.')}</td></tr> : cases.map((ic) => (
                <tr key={ic._id}>
                  <td><strong>{ic.caseNumber}</strong></td>
                  <td>{ic.patient?.fullName}</td>
                  <td>{t(STATUS_LABELS[ic.mode] || ic.mode.toUpperCase())}</td>
                  <td><span className="emg-status-pill">{t(STATUS_LABELS[ic.preAuthStatus] || ic.preAuthStatus.replace(/_/g, ' '))}</span></td>
                  <td>{(ic.requestedCoveragePaise / 100).toFixed(2)}</td>
                  <td>{(ic.approvedCoveragePaise / 100).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'policies' && (
        <div className="emg-table-wrap">
          <table className="emg-table">
            <thead><tr><th>{t('Policy #')}</th><th>{t('Patient')}</th><th>{t('Insurer')}</th><th>{t('Sum Insured')}</th><th>{t('Available')}</th><th>{t('Verification')}</th></tr></thead>
            <tbody>
              {policies.length === 0 ? <tr><td colSpan={6}>{t('No policies registered.')}</td></tr> : policies.map((p) => (
                <tr key={p._id}>
                  <td><strong>{p.policyNumber}</strong></td>
                  <td>{p.patient?.fullName}</td>
                  <td>{p.insurer?.name || '—'}</td>
                  <td>{(p.sumInsuredPaise / 100).toFixed(2)}</td>
                  <td>{(p.availableCoveragePaise / 100).toFixed(2)}</td>
                  <td><span className="emg-status-pill">{t(STATUS_LABELS[p.verificationStatus] || p.verificationStatus.replace(/_/g, ' '))}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'providers' && (
        <div className="emg-grid-2">
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>{t('Code')}</th><th>{t('Name')}</th><th>{t('Category')}</th><th>{t('Cashless')}</th></tr></thead>
              <tbody>
                {providers.length === 0 ? <tr><td colSpan={4}>{t('No insurers configured.')}</td></tr> : providers.map((pr) => (
                  <tr key={pr._id}><td><strong>{pr.code}</strong></td><td>{pr.name}</td><td>{t(STATUS_LABELS[pr.category] || pr.category)}</td><td>{pr.cashlessEnabled ? t('Yes') : t('No')}</td></tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 12, fontSize: 12, color: '#64748b' }}>{t('Active TPAs')}: {tpas.length} · {t('Manual submission mode (no live external insurer APIs configured).')}</div>
          </div>
          {canProviders && (
            <form className="emg-card" onSubmit={handleAddInsurer}>
              <h3>{t('Add Insurance Provider')}</h3>
              <label>{t('Code')}<input required aria-label={t('Insurer code')} value={newInsurer.code} onChange={(e) => setNewInsurer({ ...newInsurer, code: e.target.value })} placeholder="STAR-HI" /></label>
              <label>{t('Name')}<input required aria-label={t('Insurer name')} value={newInsurer.name} onChange={(e) => setNewInsurer({ ...newInsurer, name: e.target.value })} placeholder={t('Example Health Insurer')} /></label>
              <label>{t('Category')}
                <select aria-label={t('Payer category')} value={newInsurer.category} onChange={(e) => setNewInsurer({ ...newInsurer, category: e.target.value })}>
                  <option value="private">{t('Private')}</option>
                  <option value="corporate">{t('Corporate')}</option>
                  <option value="government_scheme">{t('Government Scheme')}</option>
                  <option value="self_funded">{t('Self Funded')}</option>
                </select>
              </label>
              <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{t('Add Insurer')}</button>
            </form>
          )}
        </div>
      )}

      {tab === 'reports' && canReports && reports && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>{t('Claims')}</span><strong>{reports.count}</strong></div>
          <div className="emg-kpi"><span>{t('Claimed (INR)')}</span><strong>{((reports.claimedPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Approved (INR)')}</span><strong>{((reports.approvedPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Settled (INR)')}</span><strong>{((reports.settledPaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Receivable (INR)')}</span><strong>{((reports.receivablePaise || 0) / 100).toFixed(2)}</strong></div>
          <div className="emg-kpi"><span>{t('Patient Resp. (INR)')}</span><strong>{((reports.patientResponsibilityPaise || 0) / 100).toFixed(2)}</strong></div>
        </div>
      )}
    </div>
  )
}

