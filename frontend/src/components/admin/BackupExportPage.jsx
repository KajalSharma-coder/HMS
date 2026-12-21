import { useCallback, useEffect, useState } from 'react'
import { Database, Download, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import './EmergencyPage.css'

export default function BackupExportPage() {
  const { user } = useAuth()
  const isSuper = user?.role === 'super_admin'
  const [tab, setTab] = useState(isSuper ? 'dr' : 'exports')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dr, setDr] = useState(null)
  const [jobs, setJobs] = useState([])
  const [exportsList, setExportsList] = useState([])
  const [datasets, setDatasets] = useState(['patients', 'invoices', 'payments', 'ledger_entries'])
  const [exportForm, setExportForm] = useState({ dataset: 'patients', format: 'csv' })

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      if (isSuper) {
        const [drR, jobR] = await Promise.all([api.get('/backup/dr-status'), api.get('/backup/jobs')])
        setDr(drR.data?.data || null)
        setJobs(jobR.data?.data?.jobs || [])
      }
      if (!isSuper) {
        const exR = await api.get('/backup/exports')
        setExportsList(exR.data?.data?.exports || [])
        if (exR.data?.data?.datasets?.length) setDatasets(exR.data.data.datasets)
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load Backup & Export status')
    } finally {
      setLoading(false)
    }
  }, [isSuper])

  useEffect(() => { void loadAll() }, [loadAll])

  const handleCreateExport = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/backup/exports', exportForm)
      toast.success('Export generated')
      await loadAll()
    } catch (err) { toast.error(err.response?.data?.message || 'Export failed') }
    finally { setSaving(false) }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1><Database size={18} style={{ verticalAlign: 'text-bottom' }} /> {isSuper ? 'Backup & Disaster Recovery' : 'Data Exports'}</h1>
          <p>{isSuper ? 'Platform-level backup tracking, encryption/storage readiness, and controlled restore requests.' : 'Tenant-scoped logical exports in CSV and JSON (secrets & credentials excluded).'}</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> Refresh</button>
        </div>
      </div>

      <div className="emg-tabs" role="tablist" aria-label="Backup and export sections">
        {isSuper && <button type="button" role="tab" aria-selected={tab === 'dr'} className={`emg-tab ${tab === 'dr' ? 'active' : ''}`} onClick={() => setTab('dr')}>DR Overview</button>}
        {isSuper && <button type="button" role="tab" aria-selected={tab === 'jobs'} className={`emg-tab ${tab === 'jobs' ? 'active' : ''}`} onClick={() => setTab('jobs')}>Backup Jobs</button>}
        {!isSuper && <button type="button" role="tab" aria-selected={tab === 'exports'} className={`emg-tab ${tab === 'exports' ? 'active' : ''}`} onClick={() => setTab('exports')}>Hospital Exports</button>}
      </div>

      {isSuper && tab === 'dr' && dr && (
        <div className="emg-kpi-grid">
          <div className="emg-kpi"><span>Total Backups</span><strong>{dr.totalBackups}</strong></div>
          <div className="emg-kpi"><span>mongodump</span><strong>{dr.runtimeCapabilities?.mongodumpAvailable ? 'Available' : 'Unavailable'}</strong></div>
          <div className="emg-kpi"><span>Persistent Storage</span><strong>{dr.runtimeCapabilities?.persistentStorageConfigured ? 'Configured' : 'Deferred'}</strong></div>
          <div className="emg-kpi"><span>AES-256-GCM Key</span><strong>{dr.runtimeCapabilities?.encryptionConfigured ? 'Configured' : 'Not Set'}</strong></div>
          <div className="emg-kpi"><span>RPO Target</span><strong>{dr.rpoTargetHours}h</strong></div>
          <div className="emg-kpi"><span>RTO Target</span><strong>{dr.rtoTargetHours}h</strong></div>
        </div>
      )}

      {isSuper && tab === 'jobs' && (
        <div className="emg-table-wrap">
          <table className="emg-table">
            <thead><tr><th>Backup ID</th><th>Environment</th><th>Database</th><th>Encrypted</th><th>Status</th><th>Verified</th></tr></thead>
            <tbody>
              {jobs.length === 0 ? <tr><td colSpan={6}>No backup jobs recorded yet.</td></tr> : jobs.map((j) => (
                <tr key={j._id}>
                  <td><strong>{j.backupId}</strong></td>
                  <td>{j.environment}</td>
                  <td>{j.databaseName}</td>
                  <td>{j.encrypted ? 'AES-256-GCM' : 'No'}</td>
                  <td><span className="emg-status-pill">{j.status.replace(/_/g, ' ')}</span></td>
                  <td>{j.verificationStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!isSuper && tab === 'exports' && (
        <div className="emg-grid-2">
          <div className="emg-table-wrap">
            <table className="emg-table">
              <thead><tr><th>Export ID</th><th>Dataset</th><th>Format</th><th>Records</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {exportsList.length === 0 ? <tr><td colSpan={6}>No exports generated yet.</td></tr> : exportsList.map((ex) => (
                  <tr key={ex._id}>
                    <td><strong>{ex.exportId}</strong></td>
                    <td>{ex.dataset.replace(/_/g, ' ')}</td>
                    <td>{ex.format.toUpperCase()}</td>
                    <td>{ex.recordCount}</td>
                    <td><span className="emg-status-pill">{ex.status}</span></td>
                    <td><a className="btn-secondary" href={`/api/v1/backup/exports/${ex._id}/download`} aria-label={`Download ${ex.exportId}`}><Download size={14} /></a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form className="emg-card" onSubmit={handleCreateExport}>
            <h3>Create Hospital Export</h3>
            <label>Dataset
              <select aria-label="Export dataset" value={exportForm.dataset} onChange={(e) => setExportForm({ ...exportForm, dataset: e.target.value })}>
                {datasets.map((d) => <option key={d} value={d}>{d.replace(/_/g, ' ')}</option>)}
              </select>
            </label>
            <label>Format
              <select aria-label="Export format" value={exportForm.format} onChange={(e) => setExportForm({ ...exportForm, format: e.target.value })}>
                <option value="csv">CSV</option>
                <option value="xlsx">XLSX (Excel)</option>
                <option value="pdf">PDF</option>
                <option value="json">JSON</option>
              </select>
            </label>
            <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{saving ? 'Generating...' : 'Generate Export'}</button>
          </form>
        </div>
      )}
    </div>
  )
}

