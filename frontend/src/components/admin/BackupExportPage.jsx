import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  Download,
  Eye,
  HardDrive,
  Lock,
  Play,
  RefreshCw,
  Search,
  Server,
  Shield,
  Trash2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import { formatDateTime as formatI18nDateTime } from '../../i18n/messages'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import './BackupExportPage.css'

function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (!n) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function formatElapsed(startIso, nowMs) {
  if (!startIso) return '0s'
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(startIso).getTime()) / 1000))
  const mins = Math.floor(diffSec / 60)
  const secs = diffSec % 60
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

function formatBackupStatusLabel(status, t) {
  const s = String(status || '').toLowerCase()
  if (s === 'requested') return t('Queued')
  if (s === 'running' || s === 'archive_created') return t('Running')
  if (s === 'uploaded') return t('Verifying')
  if (s === 'integrity_verified') return `${t('Completed')} · ${t('Integrity Verified')}`
  if (s === 'restore_verified') return `${t('Completed')} · ${t('Restore Verified')}`
  if (s === 'failed') return t('Failed')
  return t(s.replace(/_/g, ' '))
}

function formatVerificationStatusLabel(status, t) {
  const s = String(status || '').toLowerCase()
  if (s === 'running' || s === 'verifying') return t('Verifying')
  if (s === 'queued') return t('Queued')
  if (s === 'verified') return t('Completed')
  if (s === 'failed') return t('Failed')
  return t(s.replace(/_/g, ' '))
}

function statusTone(status) {
  const s = String(status || '').toLowerCase()
  if (['restore_verified', 'integrity_verified', 'verified', 'completed', 'ready', 'configured', 'approved'].includes(s)) return 'success'
  if (['running', 'in_progress', 'pending', 'pending_approval', 'queued', 'requested', 'archive_created', 'uploaded', 'verifying'].includes(s)) return 'info'
  if (['warning', 'unconfigured', 'disabled', 'partial_object_archive'].includes(s)) return 'warning'
  if (['failed', 'error', 'unavailable', 'missing', 'rejected'].includes(s)) return 'danger'
  return 'neutral'
}

export default function BackupExportPage() {
  const { user } = useAuth()
  const { config, t } = useCustomization()
  const formatDateTime = (value) => (value ? formatI18nDateTime(value, config?.language || 'en') : '—')

  function StatusBadge({ value, label }) {
    const text = label || t(String(value || 'unknown').replace(/_/g, ' '))
    return <span className={`bkp-badge ${statusTone(value)}`}>{text}</span>
  }

  const isSuper = user?.role === 'super_admin'
  const [tab, setTab] = useState(isSuper ? 'dr' : 'exports')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [runningBackup, setRunningBackup] = useState(false)
  const [verifyingJobId, setVerifyingJobId] = useState('')
  const [verifyStartedAt, setVerifyStartedAt] = useState(null)
  const [backupStartedAt, setBackupStartedAt] = useState(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [restoreFeedback, setRestoreFeedback] = useState(null)
  const [dr, setDr] = useState(null)
  const [jobs, setJobs] = useState([])
  const [restoreRequests, setRestoreRequests] = useState([])
  const [jobSearch, setJobSearch] = useState('')
  const [jobStatusFilter, setJobStatusFilter] = useState('all')
  const [restoreConfirmJob, setRestoreConfirmJob] = useState(null)
  const [deleteConfirmJob, setDeleteConfirmJob] = useState(null)
  const [selectedJob, setSelectedJob] = useState(null)
  const [retentionPreview, setRetentionPreview] = useState(null)
  const [restoreForm, setRestoreForm] = useState({
    backupJobId: '',
    targetEnvironment: 'staging',
    maintenanceWindow: '',
    reason: '',
  })
  const [exportsList, setExportsList] = useState([])
  const [datasets, setDatasets] = useState(['patients', 'invoices', 'payments', 'ledger_entries'])
  const [exportForm, setExportForm] = useState({ dataset: 'patients', format: 'csv' })
  const [scheduleForm, setScheduleForm] = useState({
    frequency: 'daily',
    timezone: 'Asia/Kolkata',
    retentionDays: 30,
    enabled: false,
  })
  const [storageOverview, setStorageOverview] = useState(null)
  const [storageBusy, setStorageBusy] = useState(false)
  const [migrationResult, setMigrationResult] = useState(null)
  const [archiveSource, setArchiveSource] = useState('AuditLog')
  const [archiveDays, setArchiveDays] = useState(90)
  const [archiveBatches, setArchiveBatches] = useState([])
  const [archiveSearch, setArchiveSearch] = useState('')
  const [archiveResult, setArchiveResult] = useState(null)
  const [viewingArchive, setViewingArchive] = useState(null)
  const [indexAnalysis, setIndexAnalysis] = useState(null)
  const [r2Reconcile, setR2Reconcile] = useState(null)

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true)
    setLoadError('')
    try {
      if (isSuper) {
        const [drR, jobR, rrR, stR, arcR, idxR] = await Promise.all([
          api.get('/backup/dr-status'),
          api.get('/backup/jobs'),
          api.get('/backup/restore-requests'),
          api.get('/storage/admin/overview').catch(() => null),
          api.get('/storage/admin/archives').catch(() => null),
          api.get('/storage/admin/index-analysis').catch(() => null),
        ])
        const drData = drR.data?.data || null
        const jobsData = jobR.data?.data?.jobs || []
        setDr(drData)
        setJobs(jobsData)
        setRestoreRequests(rrR.data?.data?.requests || [])
        if (stR?.data?.data) setStorageOverview(stR.data.data)
        if (arcR?.data?.data?.batches) setArchiveBatches(arcR.data.data.batches)
        if (idxR?.data?.data) setIndexAnalysis(idxR.data.data)
        if (drData?.activeSchedule) {
          setScheduleForm({
            frequency: drData.activeSchedule.frequency || 'daily',
            timezone: drData.activeSchedule.timezone || 'Asia/Kolkata',
            retentionDays: drData.activeSchedule.retentionDays || 30,
            enabled: Boolean(drData.activeSchedule.enabled),
          })
        }
        const firstVerified = jobsData.find((j) => ['integrity_verified', 'restore_verified'].includes(j.status))
        setRestoreForm((prev) => ({
          ...prev,
          backupJobId: prev.backupJobId || firstVerified?._id || '',
          targetEnvironment: drData?.activeEnvironment || prev.targetEnvironment,
        }))
        return { drData, jobsData }
      } else {
        const exR = await api.get('/backup/exports')
        setExportsList(exR.data?.data?.exports || [])
        if (exR.data?.data?.datasets?.length) setDatasets(exR.data.data.datasets)
      }
    } catch (err) {
      if (!silent) {
        const msg = err.response?.data?.message || t('Failed to load Backup & Export status')
        setLoadError(msg)
        toast.error(msg)
      }
    } finally {
      if (!silent) setLoading(false)
    }
    return null
  }, [isSuper, t])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const activeBackupJob = useMemo(
    () => jobs.find((j) => ['requested', 'running', 'archive_created', 'uploaded'].includes(j.status)) || null,
    [jobs]
  )

  const activeRestoreVerification = useMemo(
    () => dr?.activeRestoreVerification || (dr?.restoreHistory || []).find((rv) => ['running', 'verifying', 'queued'].includes(rv.status)) || null,
    [dr]
  )

  const hasActiveOperation = Boolean(activeBackupJob || activeRestoreVerification || runningBackup || verifyingJobId)

  useEffect(() => {
    if (!isSuper || !hasActiveOperation) return undefined
    const pollTimer = setInterval(() => {
      void loadAll({ silent: true })
    }, 5000)
    const tickTimer = setInterval(() => {
      setNowTick(Date.now())
    }, 1000)
    return () => {
      clearInterval(pollTimer)
      clearInterval(tickTimer)
    }
  }, [isSuper, hasActiveOperation, loadAll])

  useEffect(() => {
    if (!runningBackup || activeBackupJob) return
    if (backupStartedAt && Date.now() - backupStartedAt > 4000) {
      setRunningBackup(false)
      setBackupStartedAt(null)
    }
  }, [runningBackup, activeBackupJob, backupStartedAt])

  useEffect(() => {
    if (!verifyingJobId) return
    if (activeRestoreVerification) return
    const latestForJob = (dr?.restoreHistory || []).find((rv) => String(rv.backupJob) === String(verifyingJobId))
    if (latestForJob && ['verified', 'failed'].includes(latestForJob.status) && verifyStartedAt && new Date(latestForJob.createdAt).getTime() >= verifyStartedAt - 5000) {
      if (latestForJob.status === 'verified') {
        const msg = `${t('Restore verification completed')} (${latestForJob.verificationId}: ${latestForJob.restoredDocCount ?? 0} ${t('docs')}, ${latestForJob.restoredAssetCount ?? 0} ${t('files')}, ${latestForJob.durationMs ?? 0} ms)`
        setRestoreFeedback({ type: 'success', message: msg })
        toast.success(msg)
      } else {
        const msg = latestForJob.notes || t('Restore verification failed')
        setRestoreFeedback({ type: 'danger', message: msg })
        toast.error(msg)
      }
      setVerifyingJobId('')
      setVerifyStartedAt(null)
    }
  }, [verifyingJobId, activeRestoreVerification, dr, verifyStartedAt, t])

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

  const verifiedJobs = useMemo(
    () => jobs.filter((j) => ['integrity_verified', 'restore_verified'].includes(j.status)),
    [jobs]
  )

  const handleRunMigration = async (mode, purgeVerifiedSource = false) => {
    if (storageBusy) return
    setStorageBusy(true)
    try {
      const res = await api.post('/storage/admin/migrate', { mode, purgeVerifiedSource, batchSize: 100 })
      setMigrationResult(res.data?.data || null)
      toast.success(t(mode === 'dry-run' ? 'Migration dry-run completed' : mode === 'rollback' ? 'Migration rolled back' : 'Assets migrated to R2'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Migration operation failed'))
    } finally {
      setStorageBusy(false)
    }
  }

  const handleRunArchive = async (mode) => {
    if (storageBusy) return
    setStorageBusy(true)
    try {
      const res = await api.post('/storage/admin/archives', {
        mode,
        sourceCollection: archiveSource,
        olderThanDays: Number(archiveDays || 90),
        limit: 500,
      })
      setArchiveResult(res.data?.data || null)
      toast.success(t(mode === 'dry-run' ? 'Archival dry-run completed' : 'Historical logs archived to R2'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Log archival failed'))
    } finally {
      setStorageBusy(false)
    }
  }

  const handleViewArchiveRecords = async (batchId) => {
    if (storageBusy) return
    setStorageBusy(true)
    try {
      const res = await api.get(`/storage/admin/archives/${batchId}/records`)
      setViewingArchive(res.data?.data || null)
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not retrieve archived records'))
    } finally {
      setStorageBusy(false)
    }
  }

  const handleRunIndexAnalysis = async () => {
    if (storageBusy) return
    setStorageBusy(true)
    try {
      const res = await api.get('/storage/admin/index-analysis')
      setIndexAnalysis(res.data?.data || null)
      toast.success(t('Index dry-run analysis completed'))
    } catch (err) {
      toast.error(err.response?.data?.message || t('Index analysis failed'))
    } finally {
      setStorageBusy(false)
    }
  }

  const handleReconcileR2 = async () => {
    if (storageBusy) return
    setStorageBusy(true)
    try {
      const res = await api.get('/storage/admin/r2-reconcile')
      setR2Reconcile(res.data?.data || null)
      toast.success(t('R2 bucket reconciliation completed'))
    } catch (err) {
      toast.error(err.response?.data?.message || t('R2 reconciliation failed'))
    } finally {
      setStorageBusy(false)
    }
  }

  const filteredArchiveBatches = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase()
    if (!q) return archiveBatches
    return archiveBatches.filter((b) =>
      String(b.batchId || '').toLowerCase().includes(q) ||
      String(b.sourceCollection || '').toLowerCase().includes(q) ||
      (b.sampleActions || []).some((a) => String(a).toLowerCase().includes(q))
    )
  }, [archiveBatches, archiveSearch])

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
      toast.success(t('Backup schedule updated'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update backup schedule'))
    } finally {
      setSaving(false)
    }
  }

  const handleRetentionDryRun = async () => {
    setSaving(true)
    try {
      const res = await api.post('/backup/retention/enforce', {
        environment: dr?.activeEnvironment,
        dryRun: true,
      })
      setRetentionPreview(res.data?.data || null)
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to preview retention'))
    } finally {
      setSaving(false)
    }
  }

  const handleManualBackup = async () => {
    if (runningBackup || activeBackupJob) return
    setRunningBackup(true)
    setBackupStartedAt(Date.now())
    try {
      const res = await api.post('/backup/schedule/run', {
        environment: dr?.activeEnvironment,
        force: true,
        async: true,
      })
      const payload = res.data?.data || {}
      const backupId = payload.job?.backupId
      if (payload.skipped && payload.reason === 'backup_already_running') {
        toast(t('A backup job is already running. Auto-refreshing status...'))
      } else if (payload.accepted) {
        toast.success(backupId ? `${t('Backup')} ${backupId} ${t('queued. Auto-refreshing every 5s...')}` : t('Backup queued'))
      } else {
        toast.success(backupId ? `${t('Backup')} ${backupId} ${t('completed & verified')}` : t('Backup run completed'))
        setRunningBackup(false)
        setBackupStartedAt(null)
      }
      await loadAll({ silent: true })
    } catch (err) {
      toast.error(err.response?.data?.message || t('Backup execution failed'))
      setRunningBackup(false)
      setBackupStartedAt(null)
    }
  }

  const handleToggleRetentionFlag = async (job, field) => {
    try {
      await api.patch(`/backup/jobs/${job._id}/retention`, { [field]: !job[field] })
      toast.success(`${t(field === 'protected' ? 'Protection' : 'Legal hold')} ${t(!job[field] ? 'enabled' : 'disabled')} · ${job.backupId}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update retention flag'))
    }
  }

  const handleDeleteJob = async (job) => {
    setDeleteConfirmJob(null)
    setSaving(true)
    try {
      await api.delete(`/backup/jobs/${job._id}`)
      toast.success(`${t('Backup')} ${job.backupId} ${t('marked deleted')}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to delete backup job'))
    } finally {
      setSaving(false)
    }
  }

  const handleVerifyRestore = async (job) => {
    if (!job || verifyingJobId || activeRestoreVerification || saving) return
    setRestoreConfirmJob(null)
    setVerifyingJobId(job._id)
    setVerifyStartedAt(Date.now())
    setRestoreFeedback(null)
    try {
      const res = await api.post(`/backup/jobs/${job._id}/verify-restore`, { async: true })
      const data = res.data?.data || {}
      if (data.accepted) {
        toast.success(`${t('Isolated restore verification started for')} ${job.backupId}`)
        await loadAll({ silent: true })
      } else {
        const rv = data.verification || {}
        const msg = `${t('Restore verified for')} ${job.backupId} (${rv.verificationId || 'RVF'}: ${rv.restoredDocCount ?? 0} ${t('docs')}, ${rv.restoredAssetCount ?? 0} ${t('files')}, ${rv.durationMs ?? 0} ms)`
        setRestoreFeedback({ type: 'success', message: msg })
        toast.success(msg)
        setVerifyingJobId('')
        setVerifyStartedAt(null)
        await loadAll({ silent: true })
      }
    } catch (err) {
      const msg = err.response?.data?.message || err.message || t('Restore verification failed')
      setRestoreFeedback({ type: 'danger', message: msg })
      toast.error(msg)
      setVerifyingJobId('')
      setVerifyStartedAt(null)
    }
  }

  const handleCreateRestoreRequest = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/backup/restore-requests', restoreForm)
      toast.success(t('Restore request submitted for approval'))
      setRestoreForm((prev) => ({ ...prev, maintenanceWindow: '', reason: '' }))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to submit restore request'))
    } finally {
      setSaving(false)
    }
  }

  const handleDecideRestoreRequest = async (rr, status) => {
    setSaving(true)
    try {
      await api.patch(`/backup/restore-requests/${rr._id}`, { status })
      toast.success(`${t('Restore request')} ${rr.requestId} ${t(status)}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to update restore request'))
    } finally {
      setSaving(false)
    }
  }

  const handleCreateExport = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/backup/exports', exportForm)
      toast.success(t('Export generated'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Export failed'))
    } finally {
      setSaving(false)
    }
  }

  const caps = dr?.runtimeCapabilities || {}
  const readiness = dr?.readinessSummary || {}
  const scheduleEnabled = Boolean(dr?.activeSchedule?.enabled)
  const storageReady = Boolean(caps.persistentStorageConfigured)
  const encryptionReady = Boolean(caps.encryptionConfigured)
  const schedulerReady = Boolean(caps.schedulerTokenConfigured)
  const toolsReady = Boolean(caps.mongodumpAvailable && caps.mongorestoreAvailable)
  const configuredReady = Boolean(readiness.configuredReady ?? (storageReady && encryptionReady && toolsReady))
  const testedReady = Boolean(readiness.testedReady)

  return (
    <div className="bkp-page">
      <div className="bkp-header">
        <div className="bkp-title-wrap">
          <span className="bkp-eyebrow">
            {t('Platform Resilience')}
            {dr?.activeEnvironment ? ` · ${String(dr.activeEnvironment).toUpperCase()}` : ''}
          </span>
          <h1>
            <Database size={20} color="#0f766e" />
            {t(isSuper ? 'Backup & Disaster Recovery' : 'Data Exports')}
          </h1>
          <p>{t(isSuper ? 'Platform-level encrypted backup tracking, cloud storage & binary asset coverage, retention governance, and isolated restore verification.' : 'Tenant-scoped logical exports in CSV, XLSX, PDF, and JSON with secrets and credentials excluded.')}</p>
        </div>
        <div className="bkp-header-actions">
          {isSuper && (
            <button
              type="button"
              className="bkp-btn bkp-btn-primary"
              onClick={handleManualBackup}
              disabled={runningBackup || Boolean(activeBackupJob) || loading}
            >
              <Play size={14} /> {t(activeBackupJob ? `${formatBackupStatusLabel(activeBackupJob.status, t)}...` : runningBackup ? 'Queuing Backup...' : 'Trigger Manual Backup')}
            </button>
          )}
          <button type="button" className="bkp-btn bkp-btn-secondary" onClick={() => loadAll()} disabled={loading}>
            <RefreshCw size={14} className={hasActiveOperation ? 'bkp-spin' : ''} /> {t('Refresh')}
          </button>
        </div>
      </div>

      {isSuper && hasActiveOperation && (
        <div className="bkp-alert info" role="status" aria-live="polite">
          <RefreshCw size={16} className="bkp-spin" style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
            {activeBackupJob ? (
              <>
                <strong>
                  {t('Backup')} {activeBackupJob.backupId} · {formatBackupStatusLabel(activeBackupJob.status, t)}
                  {' · '}
                  {t('Elapsed')}: {formatElapsed(activeBackupJob.startedAt || activeBackupJob.createdAt || backupStartedAt, nowTick)}
                </strong>
                <span>
                  {activeBackupJob.status === 'requested'
                    ? t('Queued for execution. Auto-refreshing status every 5 seconds...')
                    : activeBackupJob.status === 'uploaded'
                      ? t('Verifying collection manifest and encrypted binary asset integrity...')
                      : t('Running mongodump, AES-256-GCM encryption, and Cloudflare R2 upload...')}
                </span>
              </>
            ) : activeRestoreVerification || verifyingJobId ? (
              <>
                <strong>
                  {t('Isolated Restore Verification')} {activeRestoreVerification?.verificationId || ''} · {t('Verifying')}
                  {' · '}
                  {t('Elapsed')}: {formatElapsed(activeRestoreVerification?.createdAt || verifyStartedAt, nowTick)}
                </strong>
                <span>
                  {t('Downloading archive, checking SHA-256, decrypting, and restoring into isolated temporary database. Auto-refreshing every 5 seconds...')}
                </span>
              </>
            ) : (
              <>
                <strong>
                  {t('Backup Queued')} · {t('Elapsed')}: {formatElapsed(backupStartedAt, nowTick)}
                </strong>
                <span>{t('Waiting for worker lock and initial job status. Auto-refreshing every 5 seconds...')}</span>
              </>
            )}
          </div>
        </div>
      )}

      {loadError && (
        <div className="bkp-alert danger" role="alert">
          <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ flex: 1 }}>{loadError}</span>
          <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={loadAll}>{t('Retry')}</button>
        </div>
      )}

      <div className="bkp-tabs" role="tablist" aria-label={t('Backup and export sections')}>
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'dr'} className={`bkp-tab ${tab === 'dr' ? 'active' : ''}`} onClick={() => setTab('dr')}>
            {t('DR Overview')}
          </button>
        )}
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'jobs'} className={`bkp-tab ${tab === 'jobs' ? 'active' : ''}`} onClick={() => setTab('jobs')}>
            {t('Backup Jobs')} ({jobs.length})
          </button>
        )}
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'restore'} className={`bkp-tab ${tab === 'restore' ? 'active' : ''}`} onClick={() => setTab('restore')}>
            {t('DR Restore Requests')} ({restoreRequests.length})
          </button>
        )}
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'storage'} className={`bkp-tab ${tab === 'storage' ? 'active' : ''}`} onClick={() => setTab('storage')}>
            {t('Storage Management')}
          </button>
        )}
        {!isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'exports'} className={`bkp-tab ${tab === 'exports' ? 'active' : ''}`} onClick={() => setTab('exports')}>
            {t('Hospital Exports')}
          </button>
        )}
      </div>

      {isSuper && tab === 'dr' && dr && (
        <>
          {!configuredReady && (
            <div className="bkp-alert warning" role="status">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                <strong>{t('Backup Infrastructure Incomplete:')}</strong>{' '}
                {t(!storageReady && !encryptionReady
                  ? 'Persistent cloud backup storage and AES-256-GCM encryption keys are not configured.'
                  : !storageReady
                    ? 'Persistent cloud backup storage is not configured; off-site backups are unavailable.'
                    : !encryptionReady
                      ? 'Dedicated AES-256-GCM backup encryption key is missing.'
                      : 'MongoDB Database Tools (mongodump / mongorestore) are not available on this host.')}
              </span>
            </div>
          )}

          {(dr.missedBackupAlert?.missed || dr.failedBackupsCount > 0) && (
            <div className="bkp-alert danger" role="alert">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                {dr.missedBackupAlert?.missed
                  ? `${t('Missed Backup Alert')}: ${dr.missedBackupAlert.reason.replace(/_/g, ' ')} (${dr.missedBackupAlert.overdueMinutes} ${t('min overdue')})`
                  : `${dr.failedBackupsCount} ${t('failed backup job(s) recorded')}`}
              </span>
            </div>
          )}

          <div className="bkp-kpi-grid">
            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{t('Last Successful Backup')}</span>
                <StatusBadge value={dr.latestVerifiedBackup ? 'completed' : 'neutral'} label={t(dr.latestVerifiedBackup ? 'Recorded' : 'None')} />
              </div>
              <strong className="bkp-kpi-value">{dr.latestVerifiedBackup ? dr.latestVerifiedBackup.backupId : t('None')}</strong>
              <span className="bkp-kpi-sub">{dr.latestVerifiedBackup ? formatDateTime(dr.latestVerifiedBackup.completedAt) : t('No completed backups')}</span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{t('Next Scheduled Backup')}</span>
                <StatusBadge value={scheduleEnabled ? 'info' : 'warning'} label={t(scheduleEnabled ? 'Active' : 'Disabled')} />
              </div>
              <strong className="bkp-kpi-value" style={{ textTransform: 'capitalize' }}>
                {t(scheduleEnabled ? dr.activeSchedule.frequency : 'Disabled')}
              </strong>
              <span className="bkp-kpi-sub">
                <Clock size={12} />
                {scheduleEnabled ? formatDateTime(dr.activeSchedule?.nextRunAt) : t('Automated schedule paused')}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{t('Last Size & Duration')}</span>
              </div>
              <strong className="bkp-kpi-value">{formatBytes(dr.latestVerifiedBackup?.sizeBytes)}</strong>
              <span className="bkp-kpi-sub">{dr.latestVerifiedBackup?.durationMs ? `${dr.latestVerifiedBackup.durationMs} ms` : t('No duration data')}</span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{t('Verification Status')}</span>
                <StatusBadge
                  value={testedReady ? 'verified' : 'pending'}
                  label={t(testedReady ? 'Tested (Restore Verified)' : 'Not Tested Yet')}
                />
              </div>
              <strong className="bkp-kpi-value">
                {t(testedReady ? 'Restore Verified' : (dr.latestVerifiedBackup?.verificationStatus || 'Pending'))}
              </strong>
              <span className="bkp-kpi-sub">
                <CheckCircle2 size={12} /> {t('Successful Verifications')}: {dr.successfulVerificationsCount ?? (dr.restoreHistory || []).filter((r) => r.status === 'verified').length} · {t('Total Backups')}: {dr.totalBackups ?? 0}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{t('Cloud Backup Storage')}</span>
                <StatusBadge value={storageReady ? 'configured' : 'unconfigured'} label={t(storageReady ? 'Configured' : 'Unconfigured')} />
              </div>
              <strong className="bkp-kpi-value">{storageReady ? caps.backupStorageProvider : t('Not Configured')}</strong>
              <span className="bkp-kpi-sub">
                {t(dr.assetBackupCoverage === 'full_object_archive'
                  ? 'Full object archive'
                  : dr.assetBackupCoverage === 'partial_object_archive'
                    ? 'Partial object archive'
                    : 'Metadata manifest only')}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{t('RPO / RTO Targets')}</span>
                <StatusBadge value={schedulerReady ? 'ready' : 'unconfigured'} label={t(schedulerReady ? 'Ready' : 'Not Set')} />
              </div>
              <strong className="bkp-kpi-value">{dr.rpoTargetHours}h / {dr.rtoTargetHours}h</strong>
              <span className="bkp-kpi-sub">
                {testedReady && dr.lastRtoMs ? `${t('Last drill')}: ${dr.lastRtoMs} ms` : `${t('Alert')}: ${readiness.alertEmail || 'info@digiskyit.com'}`}
              </span>
            </div>
          </div>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3><Server size={16} color="#0f766e" /> {t('Configured vs. Tested Readiness')}</h3>
              <div className="bkp-row-actions">
                <StatusBadge value={configuredReady ? 'ready' : 'unavailable'} label={t(configuredReady ? 'Configured Ready' : 'Action Required')} />
                <StatusBadge value={testedReady ? 'verified' : 'warning'} label={t(testedReady ? 'Tested (Restore Verified)' : 'Not Tested Yet')} />
              </div>
            </div>
            <div className="bkp-readiness-grid">
              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Cloud size={15} color="#0f766e" /> {t('Persistent Cloud Storage')}</span>
                  <StatusBadge value={storageReady ? 'configured' : 'unconfigured'} label={t(storageReady ? 'Configured' : 'Unconfigured')} />
                </div>
                <div className="bkp-readiness-detail">
                  {storageReady
                    ? `${t('Provider')}: ${caps.backupStorageProvider} (${t(caps.dedicatedBackupBucketConfigured ? 'Dedicated bucket' : 'Shared non-prod bucket')}). ${t('Encrypted archives & binary assets persist off-instance.')}`
                    : (caps.backupStorageError || t('Private S3 / Cloudflare R2 backup bucket is not configured.'))}
                </div>
              </div>

              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Lock size={15} color="#0f766e" /> {t('AES-256-GCM Encryption & Keyring')}</span>
                  <StatusBadge value={encryptionReady ? 'configured' : 'missing'} label={t(encryptionReady ? 'Configured' : 'Missing')} />
                </div>
                <div className="bkp-readiness-detail">
                  {encryptionReady
                    ? `${t('Active Key ID')}: ${caps.encryptionKeyId || t('set')} · ${t('Keyring keys')}: ${caps.encryptionKeyringCount || 1} (${caps.encryptionVersion}).`
                    : t('Backup encryption key is missing. Encrypted archive creation is blocked.')}
                </div>
              </div>

              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><HardDrive size={15} color="#0f766e" /> {t('External Scheduler & Mongo Tools')}</span>
                  <StatusBadge value={schedulerReady && toolsReady ? 'ready' : 'unconfigured'} label={t(schedulerReady && toolsReady ? 'Ready' : 'Incomplete')} />
                </div>
                <div className="bkp-readiness-detail">
                  mongodump: {t(caps.mongodumpAvailable ? 'Available' : 'Missing')} · mongorestore: {t(caps.mongorestoreAvailable ? 'Available' : 'Missing')} · {t('Cron token')}: {t(schedulerReady ? 'Set' : 'Not set')}.
                </div>
              </div>
            </div>
          </div>

          <div className="bkp-grid-2">
            <form className="bkp-card" onSubmit={handleSaveSchedule}>
              <div className="bkp-card-header">
                <h3><Shield size={16} color="#0f766e" /> {t('Automated Schedule & Retention')}</h3>
                <StatusBadge value={scheduleForm.enabled ? 'active' : 'disabled'} label={t(scheduleForm.enabled ? 'Enabled' : 'Paused')} />
              </div>
              <p className="bkp-card-subtitle">{t('Configure unattended backup cadence, IANA timezone, and retention window before automated purging.')}</p>

              <div className="bkp-form-grid">
                <div className="bkp-field">
                  <label htmlFor="bkp-frequency">{t('Frequency')}</label>
                  <select
                    id="bkp-frequency"
                    aria-label={t('Backup frequency')}
                    className="bkp-select"
                    value={scheduleForm.frequency}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, frequency: e.target.value })}
                  >
                    <option value="daily">{t('Daily (02:00)')}</option>
                    <option value="weekly">{t('Weekly')}</option>
                    <option value="monthly">{t('Monthly')}</option>
                  </select>
                </div>

                <div className="bkp-field">
                  <label htmlFor="bkp-timezone">{t('Timezone')}</label>
                  <input
                    id="bkp-timezone"
                    type="text"
                    aria-label={t('Backup timezone')}
                    className="bkp-input"
                    value={scheduleForm.timezone}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, timezone: e.target.value })}
                    placeholder="Asia/Kolkata"
                  />
                </div>

                <div className="bkp-field full">
                  <label htmlFor="bkp-retention">{t('Retention Days')}</label>
                  <input
                    id="bkp-retention"
                    type="number"
                    min={1}
                    max={3650}
                    aria-label={t('Retention days')}
                    className="bkp-input"
                    value={scheduleForm.retentionDays}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, retentionDays: e.target.value })}
                  />
                  <p className="bkp-helper">
                    {t('Backups without a legal hold or protection flag are eligible for cleanup after')} {scheduleForm.retentionDays || 30} {t('days')}.
                  </p>
                </div>

                <div className="bkp-checkbox-row">
                  <label className="bkp-checkbox-label">
                    <input
                      type="checkbox"
                      checked={scheduleForm.enabled}
                      onChange={(e) => setScheduleForm({ ...scheduleForm, enabled: e.target.checked })}
                    />
                    <span>{t('Enable Automated Backup Schedule')}</span>
                  </label>
                </div>

                <div className="bkp-form-actions">
                  <button type="button" className="bkp-btn bkp-btn-secondary" disabled={saving} onClick={handleRetentionDryRun}>
                    {t('Preview Retention (Dry Run)')}
                  </button>
                  <button type="submit" className="bkp-btn bkp-btn-primary" disabled={saving}>
                    {t(saving ? 'Saving...' : 'Save Schedule')}
                  </button>
                </div>
              </div>

              {retentionPreview && (
                <div className="bkp-alert warning" style={{ marginTop: 14 }}>
                  <div>
                    <strong>{t('Retention Dry-Run Preview')}:</strong> {retentionPreview.eligibleCount} {t('backup(s) eligible for expiry.')}
                    {retentionPreview.preservedLatestId ? ` ${t('Preserved latest')}: ${retentionPreview.preservedLatestId}.` : ''}
                  </div>
                </div>
              )}
            </form>

            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3>{t('Isolated Restore Verification History')}</h3>
                <div className="bkp-row-actions">
                  <span className="bkp-badge success">{dr.successfulVerificationsCount ?? (dr.restoreHistory || []).filter((r) => r.status === 'verified').length} {t('Verified')}</span>
                  <span className="bkp-badge neutral">{dr.restoreHistory?.length || 0} {t('Recent Drills')}</span>
                </div>
              </div>
              <p className="bkp-card-subtitle">
                {t('Non-destructive isolated drills into temporary restorecheck_* databases. Does not modify staging/production or create DR Restore Requests.')}
              </p>

              <div className="bkp-table-wrap">
                <table className="bkp-table">
                  <thead>
                    <tr>
                      <th>{t('Verification ID')}</th>
                      <th>{t('Status')}</th>
                      <th>{t('Docs / Assets')}</th>
                      <th>{t('Duration')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(!dr.restoreHistory || dr.restoreHistory.length === 0) ? (
                      <tr>
                        <td colSpan={4}>
                          <div className="bkp-empty">
                            <strong>{t('No restore drills recorded yet')}</strong>
                            <span>{t('Run a restore verification from the Backup Jobs tab after a verified backup completes.')}</span>
                          </div>
                        </td>
                      </tr>
                    ) : dr.restoreHistory.map((rv) => (
                      <tr key={rv._id}>
                        <td>
                          <strong>{rv.verificationId}</strong>
                          <span className="bkp-subtext">{formatDateTime(rv.createdAt)}</span>
                        </td>
                        <td><StatusBadge value={rv.status} label={formatVerificationStatusLabel(rv.status, t)} /></td>
                        <td>
                          {rv.status === 'running'
                            ? `${t('Elapsed')}: ${formatElapsed(rv.createdAt, nowTick)}`
                            : (
                              <>
                                {rv.restoredDocCount} / {rv.sourceDocCount} {t('docs')}
                                {rv.sourceAssetCount > 0 ? (
                                  <span className="bkp-subtext">{rv.restoredAssetCount} / {rv.sourceAssetCount} {t('files')}</span>
                                ) : null}
                              </>
                            )}
                        </td>
                        <td>{rv.status === 'running' ? '—' : `${rv.durationMs} ms`}</td>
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
          {restoreFeedback && !verifyingJobId && !activeRestoreVerification && (
            <div className={`bkp-alert ${restoreFeedback.type === 'danger' ? 'danger' : 'info'}`} role={restoreFeedback.type === 'danger' ? 'alert' : 'status'} style={{ marginBottom: 14 }}>
              {restoreFeedback.type === 'danger' ? <AlertTriangle size={16} style={{ flexShrink: 0 }} /> : <CheckCircle2 size={16} style={{ flexShrink: 0 }} />}
              <span>{restoreFeedback.message}</span>
            </div>
          )}
          <div className="bkp-card-header">
            <h3>{t('Backup Jobs')} ({filteredJobs.length})</h3>
            <div className="bkp-toolbar">
              <div className="bkp-search-wrap">
                <Search size={14} />
                <input
                  className="bkp-input bkp-search-input"
                  placeholder={t('Search backup ID, env, provider...')}
                  value={jobSearch}
                  onChange={(e) => setJobSearch(e.target.value)}
                />
              </div>
              <select
                aria-label={t('Filter backup jobs by status')}
                className="bkp-select bkp-filter-select"
                value={jobStatusFilter}
                onChange={(e) => setJobStatusFilter(e.target.value)}
              >
                <option value="all">{t('All Statuses')}</option>
                <option value="restore_verified">{t('Restore Verified')}</option>
                <option value="integrity_verified">{t('Integrity Verified')}</option>
                <option value="running">{t('Running')}</option>
                <option value="failed">{t('Failed')}</option>
              </select>
            </div>
          </div>

          <div className="bkp-table-wrap">
            <table className="bkp-table">
              <thead>
                <tr>
                  <th>{t('Backup ID')}</th>
                  <th>{t('Environment')}</th>
                  <th>{t('Storage')}</th>
                  <th>{t('Size / Duration')}</th>
                  <th>{t('Status')}</th>
                  <th>{t('Retention Controls')}</th>
                  <th>{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredJobs.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="bkp-empty">
                        <strong>{t('No backup jobs found')}</strong>
                        <span>{t(jobs.length === 0 ? 'Trigger a manual backup once cloud storage and encryption keys are configured.' : 'Adjust your search or status filter.')}</span>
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
                    <td>
                      {j.storageProvider || '—'}
                      <span className="bkp-subtext">{t(String(j.assetBackupCoverage || '').replace(/_/g, ' '))}</span>
                    </td>
                    <td>
                      {formatBytes(j.sizeBytes)}
                      <span className="bkp-subtext">{j.durationMs ? `${j.durationMs} ms` : '—'}</span>
                    </td>
                    <td>
                      <StatusBadge value={j.status} label={formatBackupStatusLabel(j.status, t)} />
                      {['requested', 'running', 'archive_created', 'uploaded'].includes(j.status) && (
                        <span className="bkp-subtext">{t('Elapsed')}: {formatElapsed(j.startedAt || j.createdAt, nowTick)}</span>
                      )}
                      {j.failureReason ? <span className="bkp-subtext" style={{ color: '#b91c1c' }}>{j.failureReason.slice(0, 60)}</span> : null}
                    </td>
                    <td>
                      <div className="bkp-row-actions">
                        <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => handleToggleRetentionFlag(j, 'protected')}>
                          {t(j.protected ? 'Protected' : 'Protect')}
                        </button>
                        <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => handleToggleRetentionFlag(j, 'legalHold')}>
                          {t(j.legalHold ? 'Held' : 'Set Hold')}
                        </button>
                      </div>
                    </td>
                    <td>
                      <div className="bkp-row-actions">
                        <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => setSelectedJob(j)}>
                          <Eye size={12} /> {t('Details')}
                        </button>
                        {['integrity_verified', 'restore_verified'].includes(j.status) && (
                          <button
                            type="button"
                            className="bkp-btn bkp-btn-secondary bkp-btn-sm"
                            disabled={saving || Boolean(verifyingJobId) || Boolean(activeRestoreVerification)}
                            onClick={() => setRestoreConfirmJob(j)}
                          >
                            {t((verifyingJobId === j._id || activeRestoreVerification?.backupJob === j._id) ? 'Verifying...' : 'Verify Restore')}
                          </button>
                        )}
                        {!j.protected && !j.legalHold && j.status !== 'deleted' && (
                          <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={saving} onClick={() => setDeleteConfirmJob(j)}>
                            <Trash2 size={12} /> {t('Delete')}
                          </button>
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

      {isSuper && tab === 'restore' && (
        <div className="bkp-grid-2">
          <form className="bkp-card" onSubmit={handleCreateRestoreRequest}>
            <div className="bkp-card-header">
              <h3>{t('Submit DR Restore Request (Environment Cutover)')}</h3>
            </div>
            <p className="bkp-card-subtitle">
              {t('Formal approval workflow for full staging/production environment recovery. For non-destructive backup drills, use Verify Restore on the Backup Jobs tab.')}
            </p>
            <div className="bkp-form-grid">
              <div className="bkp-field full">
                <label htmlFor="rr-job">{t('Verified Backup Job')}</label>
                <select
                  id="rr-job"
                  className="bkp-select"
                  required
                  value={restoreForm.backupJobId}
                  onChange={(e) => setRestoreForm({ ...restoreForm, backupJobId: e.target.value })}
                >
                  <option value="">-- {t('Select verified backup')} --</option>
                  {verifiedJobs.map((j) => (
                    <option key={j._id} value={j._id}>
                      {j.backupId} ({j.environment} · {formatDateTime(j.completedAt || j.createdAt)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="bkp-field">
                <label htmlFor="rr-env">{t('Target Environment')}</label>
                <select
                  id="rr-env"
                  className="bkp-select"
                  value={restoreForm.targetEnvironment}
                  onChange={(e) => setRestoreForm({ ...restoreForm, targetEnvironment: e.target.value })}
                >
                  <option value="staging">staging</option>
                  <option value="production">production</option>
                  <option value="local_dev">local_dev</option>
                  <option value="synthetic_test">synthetic_test</option>
                </select>
              </div>
              <div className="bkp-field">
                <label htmlFor="rr-window">{t('Maintenance Window')}</label>
                <input
                  id="rr-window"
                  className="bkp-input"
                  value={restoreForm.maintenanceWindow}
                  onChange={(e) => setRestoreForm({ ...restoreForm, maintenanceWindow: e.target.value })}
                  placeholder="e.g., 02:00–03:00 IST"
                />
              </div>
              <div className="bkp-field full">
                <label htmlFor="rr-reason">{t('Reason / Incident Ticket')}</label>
                <input
                  id="rr-reason"
                  className="bkp-input"
                  required
                  value={restoreForm.reason}
                  onChange={(e) => setRestoreForm({ ...restoreForm, reason: e.target.value })}
                  placeholder={t('Incident or rehearsal reason...')}
                />
              </div>
              <div className="bkp-form-actions">
                <button type="submit" className="bkp-btn bkp-btn-primary" disabled={saving || !restoreForm.backupJobId}>
                  {t('Submit Restore Request')}
                </button>
              </div>
            </div>
          </form>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3>{t('DR Restore Requests (Environment Recovery)')} ({restoreRequests.length})</h3>
            </div>
            <div className="bkp-table-wrap">
              <table className="bkp-table">
                <thead>
                  <tr>
                    <th>{t('Request ID')}</th>
                    <th>{t('Backup / Target')}</th>
                    <th>{t('Status')}</th>
                    <th>{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {restoreRequests.length === 0 ? (
                    <tr>
                      <td colSpan={4}>
                        <div className="bkp-empty">
                          <strong>{t('No restore requests recorded')}</strong>
                          <span>{t('Submit a restore request when an approved maintenance window is required.')}</span>
                        </div>
                      </td>
                    </tr>
                  ) : restoreRequests.map((rr) => (
                    <tr key={rr._id}>
                      <td>
                        <strong>{rr.requestId}</strong>
                        <span className="bkp-subtext">{formatDateTime(rr.createdAt)}</span>
                      </td>
                      <td>
                        {rr.backupJob?.backupId || '—'} → {rr.targetEnvironment}
                        <span className="bkp-subtext">{rr.reason}</span>
                      </td>
                      <td><StatusBadge value={rr.status} /></td>
                      <td>
                        {rr.status === 'pending_approval' ? (
                          <div className="bkp-row-actions">
                            <button type="button" className="bkp-btn bkp-btn-primary bkp-btn-sm" disabled={saving} onClick={() => handleDecideRestoreRequest(rr, 'approved')}>
                              {t('Approve')}
                            </button>
                            <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={saving} onClick={() => handleDecideRestoreRequest(rr, 'rejected')}>
                              {t('Reject')}
                            </button>
                          </div>
                        ) : (
                          <span className="bkp-subtext">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {isSuper && tab === 'storage' && (
        <div style={{ display: 'grid', gap: 16 }}>
          {storageOverview?.quotaAlerts?.length > 0 && (
            <div className={`bkp-alert ${storageOverview.quotaAlerts.some((a) => a.threshold >= 85) ? 'danger' : 'warning'}`} role="alert">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ display: 'grid', gap: 4 }}>
                <strong>{t('Storage Quota Alerts')}</strong>
                {storageOverview.quotaAlerts.map((a, idx) => (
                  <span key={idx}>
                    [{a.threshold}%+] {a.target}: {formatBytes(a.usedBytes)} / {formatBytes(a.quotaBytes)} ({a.usagePercent}%)
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="bkp-grid-3">
            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3><Database size={16} /> {t('MongoDB Storage Usage')}</h3>
                <StatusBadge value={storageOverview?.mongo?.alertLevel ? 'warning' : 'ready'} label={storageOverview ? `${storageOverview.mongo.usagePercent}%` : '—'} />
              </div>
              <div className="bkp-stat-val">{formatBytes(storageOverview?.mongo?.totalSize)}</div>
              <div className="bkp-subtext">
                {t('Data')}: {formatBytes(storageOverview?.mongo?.dataSize)} · {t('Storage')}: {formatBytes(storageOverview?.mongo?.storageSize)} · {t('Indexes')}: {formatBytes(storageOverview?.mongo?.indexSize)}
              </div>
              <div className="bkp-subtext">{t('Quota')}: {formatBytes(storageOverview?.mongo?.quotaBytes)} ({storageOverview?.mongo?.collectionsCount || 0} {t('collections')})</div>
            </div>

            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3><Cloud size={16} /> {t('Cloudflare R2 Usage')}</h3>
                <StatusBadge value={storageOverview?.r2?.ready ? 'ready' : 'unconfigured'} label={storageOverview?.r2?.provider?.toUpperCase() || 'R2'} />
              </div>
              <div className="bkp-stat-val">{formatBytes(storageOverview?.r2?.totalR2Bytes)}</div>
              <div className="bkp-subtext">
                {t('Assets')}: {formatBytes(storageOverview?.r2?.storedFilesBytes)} ({storageOverview?.r2?.storedFilesCount || 0}) · {t('Backups')}: {formatBytes(storageOverview?.r2?.backupBytes)} · {t('Archives')}: {formatBytes(storageOverview?.r2?.archiveBytes)}
              </div>
              <div className="bkp-subtext" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>{t('Bucket')}: {storageOverview?.r2?.bucket || t('Local fallback')}</span>
                <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={storageBusy} onClick={handleReconcileR2}>
                  {t('Verify Live R2')}
                </button>
              </div>
              {r2Reconcile?.liveR2 && (
                <div className="bkp-subtext" style={{ marginTop: 6 }}>
                  {r2Reconcile.liveR2.liveCheckPerformed
                    ? `${t('Live R2')}: ${formatBytes(r2Reconcile.liveR2.totalBytes)} (${r2Reconcile.liveR2.objectCount} ${t('objects')})`
                    : r2Reconcile.liveR2.message}
                </div>
              )}
            </div>

            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3><HardDrive size={16} /> {t('Reclaimable MongoDB Bloat')}</h3>
              </div>
              <div className="bkp-stat-val">
                {formatBytes((storageOverview?.bloatAudit?.brandingAssetBytes || 0) + (storageOverview?.bloatAudit?.base64Bytes || 0))}
              </div>
              <div className="bkp-subtext">
                {t('Binary Branding')}: {storageOverview?.bloatAudit?.brandingAssetCount || 0} · {t('Base64 Fields')}: {storageOverview?.bloatAudit?.base64Count || 0}
              </div>
              <div className="bkp-subtext">
                {t('Archivable Logs (>90d)')}: {Object.values(storageOverview?.bloatAudit?.archivableLogs || {}).reduce((s, v) => s + Number(v || 0), 0)}
              </div>
            </div>
          </div>

          <div className="bkp-grid-2">
            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3>{t('Resumable R2 Asset Migration')}</h3>
              </div>
              <p className="bkp-subtext" style={{ marginBottom: 10 }}>
                {t('Safely migrate legacy MongoDB binary assets to Cloudflare R2 with SHA-256 checksum verification before optional cleanup.')}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={storageBusy} onClick={() => handleRunMigration('dry-run', false)}>
                  {t('Dry-Run Scan')}
                </button>
                <button type="button" className="bkp-btn bkp-btn-primary bkp-btn-sm" disabled={storageBusy} onClick={() => handleRunMigration('apply', false)}>
                  {t('Migrate to R2 (Keep Source)')}
                </button>
                <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={storageBusy} onClick={() => handleRunMigration('apply', true)}>
                  {t('Migrate & Purge Verified')}
                </button>
                <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={storageBusy} onClick={() => handleRunMigration('rollback', false)}>
                  {t('Rollback')}
                </button>
              </div>
              {migrationResult && (
                <div className="bkp-subtext" style={{ marginTop: 10 }}>
                  {t('Mode')}: <strong>{migrationResult.mode}</strong> · {t('Eligible')}: {migrationResult.eligible ?? 0} · {t('Migrated')}: {migrationResult.migrated ?? 0} · {t('Purged')}: {migrationResult.verifiedPurged ?? 0} · {t('Reclaimable')}: {formatBytes(migrationResult.reclaimableBytes)}
                </div>
              )}
            </div>

            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3>{t('Historical Log Archival')}</h3>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <select className="bkp-input" style={{ width: 'auto' }} aria-label={t('Source Collection')} value={archiveSource} onChange={(e) => setArchiveSource(e.target.value)}>
                  <option value="AuditLog">AuditLog</option>
                  <option value="NotificationOutbox">NotificationOutbox</option>
                  <option value="WebhookEvent">WebhookEvent</option>
                  <option value="StaffNotification">StaffNotification</option>
                </select>
                <input type="number" min={30} max={3650} className="bkp-input" style={{ width: 95 }} aria-label={t('Retention Days')} value={archiveDays} onChange={(e) => setArchiveDays(e.target.value)} />
                <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={storageBusy} onClick={() => handleRunArchive('dry-run')}>
                  {t('Dry-Run')}
                </button>
                <button type="button" className="bkp-btn bkp-btn-primary bkp-btn-sm" disabled={storageBusy} onClick={() => handleRunArchive('apply')}>
                  {t('Archive Logs')}
                </button>
              </div>
              {archiveResult && (
                <div className="bkp-subtext" style={{ marginTop: 10 }}>
                  {t('Collection')}: <strong>{archiveResult.sourceCollection}</strong> · {t('Eligible')}: {archiveResult.totalEligible ?? archiveResult.archived ?? 0} · {t('Archived')}: {archiveResult.archived ?? 0} {archiveResult.batchId ? `(${archiveResult.batchId})` : ''}
                </div>
              )}
            </div>
          </div>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3>{t('Collection-wise MongoDB Storage Breakdown')}</h3>
            </div>
            <div className="bkp-table-wrap">
              <table className="bkp-table">
                <thead>
                  <tr>
                    <th>{t('Collection')}</th>
                    <th>{t('Documents')}</th>
                    <th>{t('Data Size')}</th>
                    <th>{t('Storage Size')}</th>
                    <th>{t('Index Size')}</th>
                    <th>{t('Indexes')}</th>
                    <th>{t('Largest Fields')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(storageOverview?.mongo?.collections || []).map((c) => (
                    <tr key={c.name}>
                      <td><strong>{c.name}</strong></td>
                      <td>{c.count}</td>
                      <td>{formatBytes(c.dataSize)}</td>
                      <td>{formatBytes(c.storageSize)}</td>
                      <td>{formatBytes(c.indexSize)}</td>
                      <td>{c.nindexes}</td>
                      <td>{(c.largestFields || []).map((f) => `${f.field} (${formatBytes(f.approxBytes)})`).join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <div>
                <h3>{t('Index Analysis (Dry-Run)')}</h3>
                <span className="bkp-subtext">{t('Identifies duplicate and left-prefix redundant indexes while preserving unique, TTL, and tenant-isolation indexes. Indexes are never dropped automatically.')}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <StatusBadge value="info" label={t('Read-Only Dry-Run')} />
                <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={storageBusy} onClick={handleRunIndexAnalysis}>
                  <RefreshCw size={13} /> {t('Analyze Indexes')}
                </button>
              </div>
            </div>
            {indexAnalysis && (
              <>
                <div className="bkp-subtext" style={{ marginBottom: 10 }}>
                  {t('Total Indexes')}: <strong>{indexAnalysis.totalIndexes}</strong> · {t('Total Index Size')}: <strong>{formatBytes(indexAnalysis.totalIndexBytes)}</strong> · {t('Optimization Candidates')}: <strong>{indexAnalysis.candidateCount}</strong> · {t('Estimated Reclaimable')}: <strong>{formatBytes(indexAnalysis.estimatedReclaimableBytes)}</strong>
                </div>
                <div className="bkp-table-wrap">
                  <table className="bkp-table">
                    <thead>
                      <tr>
                        <th>{t('Collection')}</th>
                        <th>{t('Index Name')}</th>
                        <th>{t('Keys')}</th>
                        <th>{t('Size')}</th>
                        <th>{t('Ops')}</th>
                        <th>{t('Reason')}</th>
                        <th>{t('Covered By')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(indexAnalysis.candidates || []).length === 0 ? (
                        <tr><td colSpan={7} className="bkp-empty">{t('No duplicate or prefix-redundant index candidates found.')}</td></tr>
                      ) : indexAnalysis.candidates.slice(0, 40).map((c) => (
                        <tr key={`${c.collection}-${c.indexName}`}>
                          <td><strong>{c.collection}</strong></td>
                          <td><code>{c.indexName}</code></td>
                          <td><code>{JSON.stringify(c.keys)}</code></td>
                          <td>{formatBytes(c.sizeBytes)}</td>
                          <td>{c.ops}</td>
                          <td><StatusBadge value="warning" label={t(c.reason === 'exact_duplicate' ? 'Exact Duplicate' : 'Prefix Redundant')} /></td>
                          <td><code>{c.coveredBy}</code></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          <div className="bkp-grid-2">
            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3>{t('Hospital-wise Storage Consumption')}</h3>
              </div>
              <div className="bkp-table-wrap">
                <table className="bkp-table">
                  <thead>
                    <tr>
                      <th>{t('Hospital')}</th>
                      <th>{t('Files')}</th>
                      <th>{t('R2 Used')}</th>
                      <th>{t('Legacy MongoDB')}</th>
                      <th>{t('Quota %')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(storageOverview?.hospitals || []).map((h) => (
                      <tr key={h.hospitalId}>
                        <td><strong>{h.name}</strong> <span className="bkp-subtext">({h.code})</span></td>
                        <td>{h.filesCount}</td>
                        <td>{formatBytes(h.r2Bytes)}</td>
                        <td>{formatBytes(h.legacyMongoBytes)}</td>
                        <td>
                          {h.usagePercent}% {h.alertLevel ? <StatusBadge value="warning" label={`${h.alertLevel}%+`} /> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3>{t('Storage Growth Trends (30 Days)')}</h3>
              </div>
              {(storageOverview?.trends || []).length === 0 ? (
                <p className="bkp-subtext">{t('No object uploads recorded in the last 30 days.')}</p>
              ) : (
                <div className="bkp-table-wrap">
                  <table className="bkp-table">
                    <thead>
                      <tr>
                        <th>{t('Date')}</th>
                        <th>{t('Objects')}</th>
                        <th>{t('Added Volume')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {storageOverview.trends.map((tr) => (
                        <tr key={tr.date}>
                          <td>{tr.date}</td>
                          <td>{tr.count}</td>
                          <td>{formatBytes(tr.bytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3>{t('Archived Log Batches')} ({filteredArchiveBatches.length})</h3>
              <div className="bkp-search-wrap" style={{ maxWidth: 260 }}>
                <Search size={14} />
                <input className="bkp-input" placeholder={t('Search batch ID or action...')} value={archiveSearch} onChange={(e) => setArchiveSearch(e.target.value)} />
              </div>
            </div>
            <div className="bkp-table-wrap">
              <table className="bkp-table">
                <thead>
                  <tr>
                    <th>{t('Batch ID')}</th>
                    <th>{t('Collection')}</th>
                    <th>{t('Records')}</th>
                    <th>{t('Raw / Compressed')}</th>
                    <th>{t('Date Range')}</th>
                    <th>{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredArchiveBatches.length === 0 ? (
                    <tr><td colSpan={6} className="bkp-empty">{t('No archived log batches yet.')}</td></tr>
                  ) : filteredArchiveBatches.map((b) => (
                    <tr key={b.batchId}>
                      <td><strong>{b.batchId}</strong></td>
                      <td>{b.sourceCollection}</td>
                      <td>{b.recordCount}</td>
                      <td>{formatBytes(b.rawBytes)} / {formatBytes(b.compressedBytes)}</td>
                      <td>{formatDateTime(b.fromDate)} — {formatDateTime(b.toDate)}</td>
                      <td>
                        <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={storageBusy} onClick={() => handleViewArchiveRecords(b.batchId)}>
                          <Eye size={13} /> {t('Retrieve')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {!isSuper && tab === 'exports' && (
        <div className="bkp-grid-2">
          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3>{t('Generated Hospital Exports')} ({exportsList.length})</h3>
            </div>
            <div className="bkp-table-wrap">
              <table className="bkp-table">
                <thead>
                  <tr>
                    <th>{t('Export ID')}</th>
                    <th>{t('Dataset')}</th>
                    <th>{t('Format')}</th>
                    <th>{t('Records')}</th>
                    <th>{t('Status')}</th>
                    <th>{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {exportsList.length === 0 ? (
                    <tr>
                      <td colSpan={6}>
                        <div className="bkp-empty">
                          <strong>{t('No exports generated yet')}</strong>
                          <span>{t('Use the form to generate a tenant-scoped dataset export.')}</span>
                        </div>
                      </td>
                    </tr>
                  ) : exportsList.map((ex) => (
                    <tr key={ex._id}>
                      <td><strong>{ex.exportId}</strong></td>
                      <td style={{ textTransform: 'capitalize' }}>{t(ex.dataset.replace(/_/g, ' '))}</td>
                      <td>{ex.format.toUpperCase()}</td>
                      <td>{ex.recordCount}</td>
                      <td><StatusBadge value={ex.status} /></td>
                      <td>
                        <a className="bkp-btn bkp-btn-secondary bkp-btn-sm" href={`/api/v1/backup/exports/${ex._id}/download`} aria-label={`${t('Download')} ${ex.exportId}`}>
                          <Download size={13} /> {t('Download')}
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
              <h3>{t('Create Hospital Export')}</h3>
            </div>
            <div className="bkp-form-grid">
              <div className="bkp-field full">
                <label htmlFor="exp-dataset">{t('Dataset')}</label>
                <select
                  id="exp-dataset"
                  aria-label={t('Export dataset')}
                  className="bkp-select"
                  value={exportForm.dataset}
                  onChange={(e) => setExportForm({ ...exportForm, dataset: e.target.value })}
                >
                  {datasets.map((d) => <option key={d} value={d}>{t(d.replace(/_/g, ' '))}</option>)}
                </select>
              </div>
              <div className="bkp-field full">
                <label htmlFor="exp-format">{t('Format')}</label>
                <select
                  id="exp-format"
                  aria-label={t('Export format')}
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
                  {t(saving ? 'Generating...' : 'Generate Export')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {selectedJob && (
        <div className="bkp-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Backup Job Details')} onClick={(e) => { if (e.target === e.currentTarget) setSelectedJob(null) }}>
          <div className="bkp-modal">
            <div className="bkp-card-header">
              <h3>{t('Backup Job Details')}: {selectedJob.backupId}</h3>
              <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => setSelectedJob(null)} aria-label={t('Close')}>
                <X size={14} />
              </button>
            </div>
            <div className="bkp-detail-grid">
              <div><strong>{t('Environment')}:</strong> {selectedJob.environment} ({selectedJob.databaseName})</div>
              <div><strong>{t('Status')}:</strong> <StatusBadge value={selectedJob.status} /></div>
              <div><strong>{t('Archive Size')}:</strong> {formatBytes(selectedJob.sizeBytes)}</div>
              <div><strong>{t('Duration')}:</strong> {selectedJob.durationMs ? `${selectedJob.durationMs} ms` : '—'}</div>
              <div><strong>{t('Integrity')}:</strong> {t(selectedJob.verificationStatus)} · {t('Restore')}: {t(selectedJob.restoreVerificationStatus)}</div>
              <div><strong>{t('Encryption Key ID')}:</strong> {selectedJob.encryptionKeyId || '—'}</div>
              <div><strong>{t('File Coverage')}:</strong> {t(String(selectedJob.assetBackupCoverage || '').replace(/_/g, ' '))} ({selectedJob.storedFileManifestCount || 0} {t('files')}, {formatBytes(selectedJob.assetArchiveSizeBytes)})</div>
              <div><strong>{t('Storage Provider')}:</strong> {selectedJob.storageProvider}</div>
            </div>
            {selectedJob.failureReason && (
              <div className="bkp-alert danger" style={{ marginTop: 12 }}>
                <strong>{t('Failure Reason')}:</strong> {selectedJob.failureReason}
              </div>
            )}
            {Array.isArray(selectedJob.collectionManifest) && selectedJob.collectionManifest.length > 0 && (
              <div className="bkp-table-wrap" style={{ marginTop: 14, maxHeight: 240, overflowY: 'auto' }}>
                <table className="bkp-table">
                  <thead>
                    <tr>
                      <th>{t('Collection')}</th>
                      <th>{t('Documents')}</th>
                      <th>{t('Indexes')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedJob.collectionManifest.map((c) => (
                      <tr key={c.name}>
                        <td>{c.name}</td>
                        <td>{c.documentCount}</td>
                        <td>{c.indexCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {viewingArchive && (
        <div className="bkp-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Archived Log Records')}>
          <div className="bkp-modal" style={{ maxWidth: 780 }}>
            <div className="bkp-card-header">
              <h3>{t('Archived Log Records')} — {viewingArchive.batch?.batchId}</h3>
              <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => setViewingArchive(null)}><X size={14} /></button>
            </div>
            <p className="bkp-subtext" style={{ marginBottom: 10 }}>
              {viewingArchive.batch?.sourceCollection} · {viewingArchive.totalRecords} {t('records')} · SHA-256: {viewingArchive.batch?.sha256?.slice(0, 16)}...
            </p>
            <pre style={{ maxHeight: 340, overflow: 'auto', background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 8, fontSize: 12 }}>
              {JSON.stringify(viewingArchive.records?.slice(0, 25), null, 2)}
            </pre>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(restoreConfirmJob)}
        title={t('Verify Restore Drill?')}
        message={restoreConfirmJob ? `${t('Run an isolated non-destructive restore verification for backup')} ${restoreConfirmJob.backupId}? ${t('Production and staging data will not be overwritten.')}` : ''}
        confirmLabel={t('Verify Restore')}
        loading={Boolean(verifyingJobId)}
        onConfirm={() => restoreConfirmJob && handleVerifyRestore(restoreConfirmJob)}
        onClose={() => !verifyingJobId && setRestoreConfirmJob(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(deleteConfirmJob)}
        title={t('Delete Backup Archive?')}
        message={deleteConfirmJob ? `${t('Mark backup')} ${deleteConfirmJob.backupId} ${t('as deleted? Protected backups, legal holds, and the last recoverable backup cannot be deleted.')}` : ''}
        confirmLabel={t('Delete Backup')}
        loading={saving}
        onConfirm={() => deleteConfirmJob && handleDeleteJob(deleteConfirmJob)}
        onClose={() => !saving && setDeleteConfirmJob(null)}
      />
    </div>
  )
}
