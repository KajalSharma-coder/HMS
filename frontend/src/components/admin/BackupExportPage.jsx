import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  Download,
  HardDrive,
  Lock,
  Play,
  RefreshCw,
  Search,
  Server,
  Shield,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import './BackupExportPage.css'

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
    return new Date(value).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return String(value)
  }
}

function statusTone(status) {
  const s = String(status || '').toLowerCase()
  if (['restore_verified', 'integrity_verified', 'verified', 'completed', 'ready', 'configured'].includes(s)) return 'success'
  if (['running', 'in_progress', 'pending', 'queued'].includes(s)) return 'info'
  if (['warning', 'unconfigured', 'disabled'].includes(s)) return 'warning'
  if (['failed', 'error', 'unavailable', 'missing'].includes(s)) return 'danger'
  return 'neutral'
}

function StatusBadge({ value, label }) {
  const text = label || String(value || 'unknown').replace(/_/g, ' ')
  return <span className={`bkp-badge ${statusTone(value)}`}>{text}</span>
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
  const [jobSearch, setJobSearch] = useState('')
  const [jobStatusFilter, setJobStatusFilter] = useState('all')
  const [restoreConfirmJob, setRestoreConfirmJob] = useState(null)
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
      } else {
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

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase()
    return jobs.filter((j) => {
      if (jobStatusFilter !== 'all' && j.status !== jobStatusFilter) return false
      if (!q) return true
      return (
        String(j.backupId || '').toLowerCase().includes(q) ||
        String(j.environment || '').toLowerCase().includes(q) ||
        String(j.storageProvider || '').toLowerCase().includes(q)
      )
    })
  }, [jobs, jobSearch, jobStatusFilter])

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
    setRestoreConfirmJob(null)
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
    } catch (err) {
      toast.error(err.response?.data?.message || 'Export failed')
    } finally {
      setSaving(false)
    }
  }

  const caps = dr?.runtimeCapabilities || {}
  const scheduleEnabled = Boolean(dr?.activeSchedule?.enabled)
  const storageReady = Boolean(caps.persistentStorageConfigured)
  const encryptionReady = Boolean(caps.encryptionConfigured)
  const schedulerReady = Boolean(caps.schedulerTokenConfigured)
  const drOperational = storageReady && encryptionReady

  return (
    <div className="bkp-page">
      <div className="bkp-header">
        <div className="bkp-title-wrap">
          <span className="bkp-eyebrow">Platform Resilience</span>
          <h1>
            <Database size={20} color="#0f766e" />
            {isSuper ? 'Backup & Disaster Recovery' : 'Data Exports'}
          </h1>
          <p>
            {isSuper
              ? 'Platform-level backup tracking, encryption and cloud storage readiness, automated retention schedules, and isolated restore verification.'
              : 'Tenant-scoped logical exports in CSV, XLSX, PDF, and JSON with secrets and credentials excluded.'}
          </p>
        </div>
        <div className="bkp-header-actions">
          {isSuper && (
            <button type="button" className="bkp-btn bkp-btn-primary" onClick={handleManualBackup} disabled={runningBackup || loading}>
              <Play size={14} /> {runningBackup ? 'Running Backup...' : 'Trigger Manual Backup'}
            </button>
          )}
          <button type="button" className="bkp-btn bkp-btn-secondary" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      <div className="bkp-tabs" role="tablist" aria-label="Backup and export sections">
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'dr'} className={`bkp-tab ${tab === 'dr' ? 'active' : ''}`} onClick={() => setTab('dr')}>
            DR Overview
          </button>
        )}
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'jobs'} className={`bkp-tab ${tab === 'jobs' ? 'active' : ''}`} onClick={() => setTab('jobs')}>
            Backup Jobs ({jobs.length})
          </button>
        )}
        {!isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'exports'} className={`bkp-tab ${tab === 'exports' ? 'active' : ''}`} onClick={() => setTab('exports')}>
            Hospital Exports
          </button>
        )}
      </div>

      {isSuper && tab === 'dr' && dr && (
        <>
          {!drOperational && (
            <div className="bkp-alert warning" role="status">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                <strong>Backup Infrastructure Incomplete:</strong>{' '}
                {!storageReady && !encryptionReady
                  ? 'Persistent cloud backup storage and AES-256-GCM encryption keys are not configured.'
                  : !storageReady
                    ? 'Persistent cloud backup storage is not configured; off-site backups are unavailable.'
                    : 'Dedicated AES-256-GCM backup encryption key is missing.'}
              </span>
            </div>
          )}

          {(dr.missedBackupAlert?.missed || dr.failedBackupsCount > 0) && (
            <div className="bkp-alert danger" role="alert">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                {dr.missedBackupAlert?.missed
                  ? `Missed Backup Alert: ${dr.missedBackupAlert.reason.replace(/_/g, ' ')} (${dr.missedBackupAlert.overdueMinutes} min overdue)`
                  : `${dr.failedBackupsCount} failed backup job(s) recorded`}
              </span>
            </div>
          )}

          <div className="bkp-kpi-grid">
            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">Last Successful Backup</span>
                <StatusBadge value={dr.latestVerifiedBackup ? 'completed' : 'neutral'} label={dr.latestVerifiedBackup ? 'Recorded' : 'None'} />
              </div>
              <strong className="bkp-kpi-value">{dr.latestVerifiedBackup ? dr.latestVerifiedBackup.backupId : 'None'}</strong>
              <span className="bkp-kpi-sub">{dr.latestVerifiedBackup ? formatDateTime(dr.latestVerifiedBackup.completedAt) : 'No completed backups'}</span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">Next Scheduled Backup</span>
                <StatusBadge value={scheduleEnabled ? 'info' : 'warning'} label={scheduleEnabled ? 'Active' : 'Disabled'} />
              </div>
              <strong className="bkp-kpi-value" style={{ textTransform: 'capitalize' }}>
                {scheduleEnabled ? dr.activeSchedule.frequency : 'Disabled'}
              </strong>
              <span className="bkp-kpi-sub">
                <Clock size={12} />
                {scheduleEnabled ? formatDateTime(dr.activeSchedule?.nextRunAt) : 'Automated schedule paused'}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">Last Size &amp; Duration</span>
              </div>
              <strong className="bkp-kpi-value">{formatBytes(dr.latestVerifiedBackup?.sizeBytes)}</strong>
              <span className="bkp-kpi-sub">{dr.latestVerifiedBackup?.durationMs ? `${dr.latestVerifiedBackup.durationMs} ms` : 'No duration data'}</span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">Verification Status</span>
                <StatusBadge
                  value={dr.latestVerifiedBackup?.restoreVerificationStatus === 'verified' ? 'verified' : 'pending'}
                  label={dr.latestVerifiedBackup?.restoreVerificationStatus === 'verified' ? 'Verified' : 'Pending'}
                />
              </div>
              <strong className="bkp-kpi-value">
                {dr.latestVerifiedBackup?.restoreVerificationStatus === 'verified'
                  ? 'Restore Verified'
                  : (dr.latestVerifiedBackup?.verificationStatus || 'Pending')}
              </strong>
              <span className="bkp-kpi-sub">
                <CheckCircle2 size={12} /> Total backups: {dr.totalBackups ?? 0}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">Cloud Backup Storage</span>
                <StatusBadge value={storageReady ? 'configured' : 'unconfigured'} label={storageReady ? 'Configured' : 'Unconfigured'} />
              </div>
              <strong className="bkp-kpi-value">{storageReady ? caps.backupStorageProvider : 'Not Configured'}</strong>
              <span className="bkp-kpi-sub">
                {dr.assetBackupCoverage === 'full_object_archive' ? 'Full object archive' : 'Metadata manifest only'}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">RPO / RTO Targets</span>
                <StatusBadge value={schedulerReady ? 'ready' : 'unconfigured'} label={schedulerReady ? 'Ready' : 'Not Set'} />
              </div>
              <strong className="bkp-kpi-value">{dr.rpoTargetHours}h / {dr.rtoTargetHours}h</strong>
              <span className="bkp-kpi-sub">Scheduler token: {schedulerReady ? 'Configured' : 'Not set'}</span>
            </div>
          </div>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3><Server size={16} color="#0f766e" /> Storage &amp; Security Readiness</h3>
              <StatusBadge value={drOperational ? 'ready' : 'unavailable'} label={drOperational ? 'Operational' : 'Action Required'} />
            </div>
            <div className="bkp-readiness-grid">
              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Cloud size={15} color="#0f766e" /> Persistent Cloud Storage</span>
                  <StatusBadge value={storageReady ? 'configured' : 'unconfigured'} label={storageReady ? 'Configured' : 'Unconfigured'} />
                </div>
                <div className="bkp-readiness-detail">
                  {storageReady
                    ? `Provider: ${caps.backupStorageProvider}. Encrypted archives persist off-instance.`
                    : 'Private S3 / Cloudflare R2 backup bucket is not configured. Off-site storage is unavailable.'}
                </div>
              </div>

              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Lock size={15} color="#0f766e" /> AES-256-GCM Encryption</span>
                  <StatusBadge value={encryptionReady ? 'configured' : 'missing'} label={encryptionReady ? 'Configured' : 'Missing'} />
                </div>
                <div className="bkp-readiness-detail">
                  {encryptionReady
                    ? 'Dedicated backup encryption key is active for archive sealing.'
                    : 'Backup encryption key is missing. Encrypted archive creation is blocked.'}
                </div>
              </div>

              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><HardDrive size={15} color="#0f766e" /> External Scheduler Trigger</span>
                  <StatusBadge value={schedulerReady ? 'ready' : 'unconfigured'} label={schedulerReady ? 'Ready' : 'Not Set'} />
                </div>
                <div className="bkp-readiness-detail">
                  {schedulerReady
                    ? 'Scheduler webhook token is configured for unattended cron triggers.'
                    : 'Scheduler token is not set. Unattended external cron triggers cannot authenticate.'}
                </div>
              </div>
            </div>
          </div>

          <div className="bkp-grid-2">
            <form className="bkp-card" onSubmit={handleSaveSchedule}>
              <div className="bkp-card-header">
                <h3><Shield size={16} color="#0f766e" /> Automated Schedule &amp; Retention</h3>
                <StatusBadge value={scheduleForm.enabled ? 'active' : 'disabled'} label={scheduleForm.enabled ? 'Enabled' : 'Paused'} />
              </div>
              <p className="bkp-card-subtitle">
                Configure unattended backup cadence, IANA timezone, and retention window before automated purging.
              </p>

              <div className="bkp-form-grid">
                <div className="bkp-field">
                  <label htmlFor="bkp-frequency">Frequency</label>
                  <select
                    id="bkp-frequency"
                    aria-label="Backup frequency"
                    className="bkp-select"
                    value={scheduleForm.frequency}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, frequency: e.target.value })}
                  >
                    <option value="daily">Daily (02:00)</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>

                <div className="bkp-field">
                  <label htmlFor="bkp-timezone">Timezone</label>
                  <input
                    id="bkp-timezone"
                    type="text"
                    aria-label="Backup timezone"
                    className="bkp-input"
                    value={scheduleForm.timezone}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, timezone: e.target.value })}
                    placeholder="Asia/Kolkata"
                  />
                </div>

                <div className="bkp-field full">
                  <label htmlFor="bkp-retention">Retention Days</label>
                  <input
                    id="bkp-retention"
                    type="number"
                    min={1}
                    max={3650}
                    aria-label="Retention days"
                    className="bkp-input"
                    value={scheduleForm.retentionDays}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, retentionDays: e.target.value })}
                  />
                  <p className="bkp-helper">
                    Backups without a legal hold are eligible for cleanup after {scheduleForm.retentionDays || 30} days.
                  </p>
                </div>

                <div className="bkp-checkbox-row">
                  <label className="bkp-checkbox-label">
                    <input
                      type="checkbox"
                      checked={scheduleForm.enabled}
                      onChange={(e) => setScheduleForm({ ...scheduleForm, enabled: e.target.checked })}
                    />
                    <span>Enable Automated Backup Schedule</span>
                  </label>
                </div>

                <div className="bkp-form-actions">
                  <button type="submit" className="bkp-btn bkp-btn-primary" disabled={saving}>
                    {saving ? 'Saving...' : 'Save Schedule'}
                  </button>
                </div>
              </div>
            </form>

            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3>Restore Verification History</h3>
                <span className="bkp-badge neutral">{dr.restoreHistory?.length || 0} Drills</span>
              </div>
              <p className="bkp-card-subtitle">
                Isolated non-destructive restore drills verifying archive decryption and document counts.
              </p>

              <div className="bkp-table-wrap">
                <table className="bkp-table">
                  <thead>
                    <tr>
                      <th>Verification ID</th>
                      <th>Status</th>
                      <th>Docs Restored</th>
                      <th>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(!dr.restoreHistory || dr.restoreHistory.length === 0) ? (
                      <tr>
                        <td colSpan={4}>
                          <div className="bkp-empty">
                            <strong>No restore drills recorded yet</strong>
                            <span>Run a restore verification from the Backup Jobs tab after a verified backup completes.</span>
                          </div>
                        </td>
                      </tr>
                    ) : dr.restoreHistory.map((rv) => (
                      <tr key={rv._id}>
                        <td>
                          <strong>{rv.verificationId}</strong>
                          <span className="bkp-subtext">{formatDateTime(rv.createdAt)}</span>
                        </td>
                        <td><StatusBadge value={rv.status} /></td>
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
        <div className="bkp-card">
          <div className="bkp-card-header">
            <h3>Backup Jobs ({filteredJobs.length})</h3>
            <div className="bkp-toolbar">
              <div className="bkp-search-wrap">
                <Search size={14} />
                <input
                  className="bkp-input bkp-search-input"
                  placeholder="Search backup ID, env, provider..."
                  value={jobSearch}
                  onChange={(e) => setJobSearch(e.target.value)}
                />
              </div>
              <select
                aria-label="Filter backup jobs by status"
                className="bkp-select bkp-filter-select"
                value={jobStatusFilter}
                onChange={(e) => setJobStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="restore_verified">Restore Verified</option>
                <option value="integrity_verified">Integrity Verified</option>
                <option value="running">Running</option>
                <option value="failed">Failed</option>
              </select>
            </div>
          </div>

          <div className="bkp-table-wrap">
            <table className="bkp-table">
              <thead>
                <tr>
                  <th>Backup ID</th>
                  <th>Environment</th>
                  <th>Storage</th>
                  <th>Size / Duration</th>
                  <th>Status</th>
                  <th>Legal Hold</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredJobs.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="bkp-empty">
                        <strong>No backup jobs found</strong>
                        <span>{jobs.length === 0 ? 'Trigger a manual backup once cloud storage and encryption keys are configured.' : 'Adjust your search or status filter.'}</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredJobs.map((j) => (
                  <tr key={j._id}>
                    <td>
                      <strong>{j.backupId}</strong>
                      <span className="bkp-subtext">{formatDateTime(j.completedAt || j.createdAt)}</span>
                    </td>
                    <td>{j.environment || '—'}</td>
                    <td>{j.storageProvider || '—'}</td>
                    <td>
                      {formatBytes(j.sizeBytes)}
                      <span className="bkp-subtext">{j.durationMs ? `${j.durationMs} ms` : '—'}</span>
                    </td>
                    <td><StatusBadge value={j.status} /></td>
                    <td>
                      <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => handleToggleLegalHold(j)}>
                        {j.legalHold ? 'Held' : 'Set Hold'}
                      </button>
                    </td>
                    <td>
                      <div className="bkp-row-actions">
                        {['integrity_verified', 'restore_verified'].includes(j.status) ? (
                          <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={saving} onClick={() => setRestoreConfirmJob(j)}>
                            Verify Restore
                          </button>
                        ) : (
                          <span className="bkp-subtext">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!isSuper && tab === 'exports' && (
        <div className="bkp-grid-2">
          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3>Generated Hospital Exports ({exportsList.length})</h3>
            </div>
            <div className="bkp-table-wrap">
              <table className="bkp-table">
                <thead>
                  <tr>
                    <th>Export ID</th>
                    <th>Dataset</th>
                    <th>Format</th>
                    <th>Records</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {exportsList.length === 0 ? (
                    <tr>
                      <td colSpan={6}>
                        <div className="bkp-empty">
                          <strong>No exports generated yet</strong>
                          <span>Use the form to generate a tenant-scoped dataset export.</span>
                        </div>
                      </td>
                    </tr>
                  ) : exportsList.map((ex) => (
                    <tr key={ex._id}>
                      <td><strong>{ex.exportId}</strong></td>
                      <td style={{ textTransform: 'capitalize' }}>{ex.dataset.replace(/_/g, ' ')}</td>
                      <td>{ex.format.toUpperCase()}</td>
                      <td>{ex.recordCount}</td>
                      <td><StatusBadge value={ex.status} /></td>
                      <td>
                        <a className="bkp-btn bkp-btn-secondary bkp-btn-sm" href={`/api/v1/backup/exports/${ex._id}/download`} aria-label={`Download ${ex.exportId}`}>
                          <Download size={13} /> Download
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <form className="bkp-card" onSubmit={handleCreateExport}>
            <div className="bkp-card-header">
              <h3>Create Hospital Export</h3>
            </div>
            <div className="bkp-form-grid">
              <div className="bkp-field full">
                <label htmlFor="exp-dataset">Dataset</label>
                <select
                  id="exp-dataset"
                  aria-label="Export dataset"
                  className="bkp-select"
                  value={exportForm.dataset}
                  onChange={(e) => setExportForm({ ...exportForm, dataset: e.target.value })}
                >
                  {datasets.map((d) => <option key={d} value={d}>{d.replace(/_/g, ' ')}</option>)}
                </select>
              </div>
              <div className="bkp-field full">
                <label htmlFor="exp-format">Format</label>
                <select
                  id="exp-format"
                  aria-label="Export format"
                  className="bkp-select"
                  value={exportForm.format}
                  onChange={(e) => setExportForm({ ...exportForm, format: e.target.value })}
                >
                  <option value="csv">CSV</option>
                  <option value="xlsx">XLSX (Excel)</option>
                  <option value="pdf">PDF</option>
                  <option value="json">JSON</option>
                </select>
              </div>
              <div className="bkp-form-actions">
                <button type="submit" className="bkp-btn bkp-btn-primary" disabled={saving}>
                  {saving ? 'Generating...' : 'Generate Export'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(restoreConfirmJob)}
        title="Verify Restore Drill?"
        message={restoreConfirmJob ? `Run an isolated non-destructive restore verification for backup ${restoreConfirmJob.backupId}? Production and staging data will not be overwritten.` : ''}
        confirmLabel="Verify Restore"
        onConfirm={() => restoreConfirmJob && handleVerifyRestore(restoreConfirmJob)}
        onCancel={() => setRestoreConfirmJob(null)}
      />
    </div>
  )
}
