import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, Database, Download, Play, RefreshCw, Shield } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import './EmergencyPage.css'

function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (!n) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function formatDateTime(value) {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString()
  } catch {
    return String(value)
  }
}

export default function BackupExportPage() {
  const { user } = useAuth()
  const isSuper = user?.role === 'super_admin'
  const [tab, setTab] = useState(isSuper ? 'dr' : 'exports')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [runningBackup, setRunningBackup] = useState(false)
  const [dr, setDr] = useState(null)
  const [jobs, setJobs] = useState([])
  const [exportsList, setExportsList] = useState([])
  const [datasets, setDatasets] = useState(['patients', 'invoices', 'payments', 'ledger_entries'])
  const [exportForm, setExportForm] = useState({ dataset: 'patients', format: 'csv' })
  const [scheduleForm, setScheduleForm] = useState({
    frequency: 'daily',
    timezone: 'Asia/Kolkata',
    retentionDays: 30,
    enabled: false,
  })

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      if (isSuper) {
        const [drR, jobR] = await Promise.all([api.get('/backup/dr-status'), api.get('/backup/jobs')])
        const drData = drR.data?.data || null
        setDr(drData)
        setJobs(jobR.data?.data?.jobs || [])
        if (drData?.activeSchedule) {
          setScheduleForm({
            frequency: drData.activeSchedule.frequency || 'daily',
            timezone: drData.activeSchedule.timezone || 'Asia/Kolkata',
            retentionDays: drData.activeSchedule.retentionDays || 30,
            enabled: Boolean(drData.activeSchedule.enabled),
          })
        }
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

  const handleSaveSchedule = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.put('/backup/schedule', {
        environment: dr?.activeEnvironment,
        frequency: scheduleForm.frequency,
        timezone: scheduleForm.timezone,
        retentionDays: Number(scheduleForm.retentionDays),
        enabled: scheduleForm.enabled,
      })
      toast.success('Backup schedule updated')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update backup schedule')
    } finally {
      setSaving(false)
    }
  }

  const handleManualBackup = async () => {
    setRunningBackup(true)
    try {
      const res = await api.post('/backup/schedule/run', {
        environment: dr?.activeEnvironment,
        force: true,
      })
      const backupId = res.data?.data?.job?.backupId
      toast.success(backupId ? `Backup ${backupId} completed & verified` : 'Backup run completed')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Backup execution failed')
    } finally {
      setRunningBackup(false)
    }
  }

  const handleToggleLegalHold = async (job) => {
    try {
      await api.patch(`/backup/jobs/${job._id}/retention`, { legalHold: !job.legalHold })
      toast.success(`Legal hold ${!job.legalHold ? 'enabled' : 'disabled'} for ${job.backupId}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update legal hold')
    }
  }

  const handleVerifyRestore = async (job) => {
    setSaving(true)
    try {
      const res = await api.post(`/backup/jobs/${job._id}/verify-restore`)
      toast.success(`Restore verified (${res.data?.data?.verification?.restoredDocCount ?? 0} docs)`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Restore verification failed')
    } finally {
      setSaving(false)
    }
  }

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
          {isSuper && (
            <button type="button" className="primary-btn" onClick={handleManualBackup} disabled={runningBackup || loading}>
              <Play size={15} /> {runningBackup ? 'Running Backup...' : 'Trigger Manual Backup'}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> Refresh</button>
        </div>
      </div>

      <div className="emg-tabs" role="tablist" aria-label="Backup and export sections">
        {isSuper && <button type="button" role="tab" aria-selected={tab === 'dr'} className={`emg-tab ${tab === 'dr' ? 'active' : ''}`} onClick={() => setTab('dr')}>DR Overview</button>}
        {isSuper && <button type="button" role="tab" aria-selected={tab === 'jobs'} className={`emg-tab ${tab === 'jobs' ? 'active' : ''}`} onClick={() => setTab('jobs')}>Backup Jobs ({jobs.length})</button>}
        {!isSuper && <button type="button" role="tab" aria-selected={tab === 'exports'} className={`emg-tab ${tab === 'exports' ? 'active' : ''}`} onClick={() => setTab('exports')}>Hospital Exports</button>}
      </div>

      {isSuper && tab === 'dr' && dr && (
        <>
          {(dr.missedBackupAlert?.missed || dr.failedBackupsCount > 0) && (
            <div className="emg-card" role="alert" style={{ borderLeft: '4px solid #dc2626', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#991b1b', fontWeight: 600 }}>
                <AlertTriangle size={16} />
                <span>
                  {dr.missedBackupAlert?.missed
                    ? `Missed Backup Alert: ${dr.missedBackupAlert.reason.replace(/_/g, ' ')} (${dr.missedBackupAlert.overdueMinutes} min overdue)`
                    : `${dr.failedBackupsCount} failed backup job(s) recorded`}
                </span>
              </div>
            </div>
          )}

          <div className="emg-kpi-grid">
            <div className="emg-kpi">
              <span>Last Successful Backup</span>
              <strong>{dr.latestVerifiedBackup ? dr.latestVerifiedBackup.backupId : 'None'}</strong>
              <small>{formatDateTime(dr.latestVerifiedBackup?.completedAt)}</small>
            </div>
            <div className="emg-kpi">
              <span>Next Scheduled Backup</span>
              <strong>{dr.activeSchedule?.enabled ? dr.activeSchedule.frequency : 'Disabled'}</strong>
              <small><Clock size={12} style={{ verticalAlign: 'middle' }} /> {formatDateTime(dr.activeSchedule?.nextRunAt)}</small>
            </div>
            <div className="emg-kpi">
              <span>Last Size &amp; Duration</span>
              <strong>{formatBytes(dr.latestVerifiedBackup?.sizeBytes)}</strong>
              <small>{dr.latestVerifiedBackup?.durationMs ? `${dr.latestVerifiedBackup.durationMs} ms` : '—'}</small>
            </div>
            <div className="emg-kpi">
              <span>Verification Status</span>
              <strong>{dr.latestVerifiedBackup?.restoreVerificationStatus === 'verified' ? 'Restore Verified' : (dr.latestVerifiedBackup?.verificationStatus || 'Pending')}</strong>
              <small><CheckCircle2 size={12} style={{ verticalAlign: 'middle' }} /> Total: {dr.totalBackups}</small>
            </div>
            <div className="emg-kpi">
              <span>Cloud Backup Storage</span>
              <strong>{dr.runtimeCapabilities?.persistentStorageConfigured ? dr.runtimeCapabilities.backupStorageProvider : 'Not Configured'}</strong>
              <small>AES-256-GCM: {dr.runtimeCapabilities?.encryptionConfigured ? 'Ready' : 'Missing'} · Assets: {dr.assetBackupCoverage === 'full_object_archive' ? 'Full Objects' : 'Metadata Manifest'}</small>
            </div>
            <div className="emg-kpi">
              <span>RPO / RTO Targets</span>
              <strong>{dr.rpoTargetHours}h / {dr.rtoTargetHours}h</strong>
              <small>Scheduler Token: {dr.runtimeCapabilities?.schedulerTokenConfigured ? 'Ready' : 'Not Set'}</small>
            </div>
          </div>

          <div className="emg-grid-2" style={{ marginTop: 16 }}>
            <form className="emg-card" onSubmit={handleSaveSchedule}>
              <h3><Shield size={16} style={{ verticalAlign: 'text-bottom' }} /> Automated Schedule &amp; Retention</h3>
              <label>Frequency
                <select aria-label="Backup frequency" value={scheduleForm.frequency} onChange={(e) => setScheduleForm({ ...scheduleForm, frequency: e.target.value })}>
                  <option value="daily">Daily (02:00)</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </label>
              <label>Timezone
                <input type="text" aria-label="Backup timezone" value={scheduleForm.timezone} onChange={(e) => setScheduleForm({ ...scheduleForm, timezone: e.target.value })} placeholder="Asia/Kolkata" />
              </label>
              <label>Retention Days
                <input type="number" min={1} max={3650} aria-label="Retention days" value={scheduleForm.retentionDays} onChange={(e) => setScheduleForm({ ...scheduleForm, retentionDays: e.target.value })} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <input type="checkbox" style={{ width: 16, height: 16 }} checked={scheduleForm.enabled} onChange={(e) => setScheduleForm({ ...scheduleForm, enabled: e.target.checked })} />
                <span>Enable Automated Backup Schedule</span>
              </label>
              <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{saving ? 'Saving...' : 'Save Schedule'}</button>
            </form>

            <div className="emg-card">
              <h3>Restore Verification History</h3>
              <div className="emg-table-wrap">
                <table className="emg-table">
                  <thead><tr><th>Verification ID</th><th>Status</th><th>Docs Restored</th><th>Duration</th></tr></thead>
                  <tbody>
                    {(!dr.restoreHistory || dr.restoreHistory.length === 0) ? (
                      <tr><td colSpan={4}>No restore drills recorded yet.</td></tr>
                    ) : dr.restoreHistory.map((rv) => (
                      <tr key={rv._id}>
                        <td><strong>{rv.verificationId}</strong></td>
                        <td><span className="emg-status-pill">{rv.status}</span></td>
                        <td>{rv.restoredDocCount} / {rv.sourceDocCount}</td>
                        <td>{rv.durationMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {isSuper && tab === 'jobs' && (
        <div className="emg-table-wrap">
          <table className="emg-table">
            <thead><tr><th>Backup ID</th><th>Environment</th><th>Storage</th><th>Size / Duration</th><th>Status</th><th>Legal Hold</th><th>Actions</th></tr></thead>
            <tbody>
              {jobs.length === 0 ? <tr><td colSpan={7}>No backup jobs recorded yet.</td></tr> : jobs.map((j) => (
                <tr key={j._id}>
                  <td><strong>{j.backupId}</strong></td>
                  <td>{j.environment}</td>
                  <td>{j.storageProvider}</td>
                  <td>{formatBytes(j.sizeBytes)} / {j.durationMs ? `${j.durationMs}ms` : '—'}</td>
                  <td><span className="emg-status-pill">{j.status.replace(/_/g, ' ')}</span></td>
                  <td>
                    <button type="button" className="btn-secondary" onClick={() => handleToggleLegalHold(j)}>
                      {j.legalHold ? 'Held' : 'Set Hold'}
                    </button>
                  </td>
                  <td>
                    {['integrity_verified', 'restore_verified'].includes(j.status) && (
                      <button type="button" className="btn-secondary" disabled={saving} onClick={() => handleVerifyRestore(j)}>
                        Verify Restore
                      </button>
                    )}
                  </td>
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

