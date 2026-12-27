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
import { ConfirmDialog } from '../ui/ConfirmDialog'
import './BackupExportPage.css'

const COPY = {
  en: {
    eyebrow: 'Platform Resilience',
    titleDr: 'Backup & Disaster Recovery',
    titleExp: 'Data Exports',
    subDr: 'Platform-level encrypted backup tracking, cloud storage & binary asset coverage, retention governance, and isolated restore verification.',
    subExp: 'Tenant-scoped logical exports in CSV, XLSX, PDF, and JSON with secrets and credentials excluded.',
    triggerBackup: 'Trigger Manual Backup',
    runningBackup: 'Running Backup...',
    refresh: 'Refresh',
    tabDr: 'DR Overview',
    tabJobs: 'Backup Jobs',
    tabRestore: 'Restore Requests',
    tabExports: 'Hospital Exports',
    infraIncomplete: 'Backup Infrastructure Incomplete:',
    lastBackup: 'Last Successful Backup',
    nextSchedule: 'Next Scheduled Backup',
    lastSize: 'Last Size & Duration',
    verifyStatus: 'Verification Status',
    cloudStorage: 'Cloud Backup Storage',
    rpoRto: 'RPO / RTO Targets',
    readinessTitle: 'Configured vs. Tested Readiness',
    configuredReady: 'Configured Ready',
    testedReady: 'Tested (Restore Verified)',
    notTested: 'Not Tested Yet',
    actionRequired: 'Action Required',
    persistentStorage: 'Persistent Cloud Storage',
    encryptionTitle: 'AES-256-GCM Encryption & Keyring',
    schedulerTitle: 'External Scheduler & Mongo Tools',
    scheduleTitle: 'Automated Schedule & Retention',
    scheduleSub: 'Configure unattended backup cadence, IANA timezone, and retention window before automated purging.',
    frequency: 'Frequency',
    timezone: 'Timezone',
    retentionDays: 'Retention Days',
    enableSchedule: 'Enable Automated Backup Schedule',
    saveSchedule: 'Save Schedule',
    saving: 'Saving...',
    previewRetention: 'Preview Retention (Dry Run)',
    retentionPreviewTitle: 'Retention Dry-Run Preview',
    restoreHistory: 'Restore Verification History',
    drills: 'Drills',
    noDrills: 'No restore drills recorded yet',
    noDrillsSub: 'Run a restore verification from the Backup Jobs tab after a verified backup completes.',
    searchPlaceholder: 'Search backup ID, env, provider...',
    allStatuses: 'All Statuses',
    noJobs: 'No backup jobs found',
    details: 'Details',
    verifyRestore: 'Verify Restore',
    delete: 'Delete',
    protectedLabel: 'Protected',
    protectBtn: 'Protect',
    legalHoldLabel: 'Held',
    setHoldBtn: 'Set Hold',
    requestRestoreTitle: 'Submit Restore Request (Approval Workflow)',
    selectBackup: 'Verified Backup Job',
    targetEnv: 'Target Environment',
    maintenanceWindow: 'Maintenance Window',
    reason: 'Reason / Incident Ticket',
    submitRestoreReq: 'Submit Restore Request',
    approve: 'Approve',
    reject: 'Reject',
    close: 'Close',
    jobDetailsTitle: 'Backup Job Details',
    loadError: 'Failed to load Backup & Export status',
    retry: 'Retry',
  },
  hi: {
    eyebrow: 'प्लेटफॉर्म सुरक्षा व रिकवरी',
    titleDr: 'बैकअप और आपदा रिकवरी (DR)',
    titleExp: 'डेटा एक्सपोर्ट',
    subDr: 'प्लेटफॉर्म-स्तरीय एन्क्रिप्टेड बैकअप ट्रैकिंग, क्लाउड स्टोरेज व बाइनरी फ़ाइल सुरक्षा, रिटेंशन नीति और आइसोलेटेड रिस्टोर सत्यापन।',
    subExp: 'सीक्रेट्स और क्रेडेंशियल हटाकर CSV, XLSX, PDF और JSON में सुरक्षित डेटा एक्सपोर्ट।',
    triggerBackup: 'मैनुअल बैकअप चलाएं',
    runningBackup: 'बैकअप चल रहा है...',
    refresh: 'रीफ़्रेश करें',
    tabDr: 'DR अवलोकन',
    tabJobs: 'बैकअप जॉब्स',
    tabRestore: 'रिस्टोर अनुरोध',
    tabExports: 'अस्पताल एक्सपोर्ट',
    infraIncomplete: 'बैकअप इन्फ्रास्ट्रक्चर अधूरा है:',
    lastBackup: 'अंतिम सफल बैकअप',
    nextSchedule: 'अगला शेड्यूल्ड बैकअप',
    lastSize: 'अंतिम आकार व अवधि',
    verifyStatus: 'सत्यापन स्थिति',
    cloudStorage: 'क्लाउड बैकअप स्टोरेज',
    rpoRto: 'RPO / RTO लक्ष्य',
    readinessTitle: 'कॉन्फ़िगर्ड बनाम टेस्टेड रेडीनेस',
    configuredReady: 'कॉन्फ़िगर्ड तैयार',
    testedReady: 'टेस्टेड (रिस्टोर सत्यापित)',
    notTested: 'अभी टेस्ट नहीं हुआ',
    actionRequired: 'कार्रवाई आवश्यक',
    persistentStorage: 'परमानेंट क्लाउड स्टोरेज',
    encryptionTitle: 'AES-256-GCM एन्क्रिप्शन व कीरिंग',
    schedulerTitle: 'बाहरी शेड्यूलर और Mongo टूल्स',
    scheduleTitle: 'स्वचालित शेड्यूल और रिटेंशन',
    scheduleSub: 'स्वचालित बैकअप अंतराल, IANA टाइमज़ोन और रिटेंशन अवधि कॉन्फ़िगर करें।',
    frequency: 'आवृत्ति (Frequency)',
    timezone: 'टाइमज़ोन',
    retentionDays: 'रिटेंशन दिन',
    enableSchedule: 'स्वचालित बैकअप शेड्यूल सक्षम करें',
    saveSchedule: 'शेड्यूल सहेजें',
    saving: 'सहेजा जा रहा है...',
    previewRetention: 'रिटेंशन प्रीव्यू (Dry Run)',
    retentionPreviewTitle: 'रिटेंशन Dry-Run प्रीव्यू',
    restoreHistory: 'रिस्टोर सत्यापन इतिहास',
    drills: 'ड्रिल्स',
    noDrills: 'अभी तक कोई रिस्टोर ड्रिल दर्ज नहीं है',
    noDrillsSub: 'सत्यापित बैकअप पूरा होने के बाद बैकअप जॉब्स टैब से रिस्टोर सत्यापन चलाएं।',
    searchPlaceholder: 'बैकअप ID, एनवायरनमेंट, प्रोवाइडर खोजें...',
    allStatuses: 'सभी स्थितियाँ',
    noJobs: 'कोई बैकअप जॉब नहीं मिला',
    details: 'विवरण',
    verifyRestore: 'रिस्टोर जांचें',
    delete: 'हटाएं',
    protectedLabel: 'सुरक्षित',
    protectBtn: 'सुरक्षित करें',
    legalHoldLabel: 'लीगल होल्ड',
    setHoldBtn: 'होल्ड लगाएं',
    requestRestoreTitle: 'रिस्टोर अनुरोध सबमिट करें (स्वीकृति वर्कफ़्लो)',
    selectBackup: 'सत्यापित बैकअप जॉब',
    targetEnv: 'लक्ष्य एनवायरनमेंट',
    maintenanceWindow: 'मेंटेनेंस विंडो',
    reason: 'कारण / इंसिडेंट टिकट',
    submitRestoreReq: 'रिस्टोर अनुरोध भेजें',
    approve: 'स्वीकृत करें',
    reject: 'अस्वीकार करें',
    close: 'बंद करें',
    jobDetailsTitle: 'बैकअप जॉब विवरण',
    loadError: 'बैकअप और एक्सपोर्ट स्थिति लोड करने में विफल',
    retry: 'पुनः प्रयास करें',
  },
}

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
  if (['restore_verified', 'integrity_verified', 'verified', 'completed', 'ready', 'configured', 'approved'].includes(s)) return 'success'
  if (['running', 'in_progress', 'pending', 'pending_approval', 'queued'].includes(s)) return 'info'
  if (['warning', 'unconfigured', 'disabled', 'partial_object_archive'].includes(s)) return 'warning'
  if (['failed', 'error', 'unavailable', 'missing', 'rejected'].includes(s)) return 'danger'
  return 'neutral'
}

function StatusBadge({ value, label }) {
  const text = label || String(value || 'unknown').replace(/_/g, ' ')
  return <span className={`bkp-badge ${statusTone(value)}`}>{text}</span>
}

export default function BackupExportPage() {
  const { user } = useAuth()
  const { config } = useCustomization()
  const lang = config?.language === 'hi' ? 'hi' : 'en'
  const L = COPY[lang]

  const isSuper = user?.role === 'super_admin'
  const [tab, setTab] = useState(isSuper ? 'dr' : 'exports')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [runningBackup, setRunningBackup] = useState(false)
  const [verifyingJobId, setVerifyingJobId] = useState('')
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

  const loadAll = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      if (isSuper) {
        const [drR, jobR, rrR] = await Promise.all([
          api.get('/backup/dr-status'),
          api.get('/backup/jobs'),
          api.get('/backup/restore-requests'),
        ])
        const drData = drR.data?.data || null
        const jobsData = jobR.data?.data?.jobs || []
        setDr(drData)
        setJobs(jobsData)
        setRestoreRequests(rrR.data?.data?.requests || [])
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
      } else {
        const exR = await api.get('/backup/exports')
        setExportsList(exR.data?.data?.exports || [])
        if (exR.data?.data?.datasets?.length) setDatasets(exR.data.data.datasets)
      }
    } catch (err) {
      const msg = err.response?.data?.message || L.loadError
      setLoadError(msg)
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }, [isSuper, L.loadError])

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

  const verifiedJobs = useMemo(
    () => jobs.filter((j) => ['integrity_verified', 'restore_verified'].includes(j.status)),
    [jobs]
  )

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
      toast.success(lang === 'hi' ? 'बैकअप शेड्यूल अपडेट किया गया' : 'Backup schedule updated')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update backup schedule')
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
      toast.error(err.response?.data?.message || 'Failed to preview retention')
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

  const handleToggleRetentionFlag = async (job, field) => {
    try {
      await api.patch(`/backup/jobs/${job._id}/retention`, { [field]: !job[field] })
      toast.success(`${field === 'protected' ? 'Protection' : 'Legal hold'} ${!job[field] ? 'enabled' : 'disabled'} for ${job.backupId}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update retention flag')
    }
  }

  const handleDeleteJob = async (job) => {
    setDeleteConfirmJob(null)
    setSaving(true)
    try {
      await api.delete(`/backup/jobs/${job._id}`)
      toast.success(`Backup ${job.backupId} marked deleted`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete backup job')
    } finally {
      setSaving(false)
    }
  }

  const handleVerifyRestore = async (job) => {
    if (!job || verifyingJobId || saving) return
    setRestoreConfirmJob(null)
    setVerifyingJobId(job._id)
    setRestoreFeedback(null)
    setSaving(true)
    try {
      const res = await api.post(`/backup/jobs/${job._id}/verify-restore`)
      const rv = res.data?.data?.verification || {}
      const msg = lang === 'hi'
        ? `${job.backupId} का रिस्टोर सत्यापन पूर्ण (${rv.verificationId || 'RVF'}: ${rv.restoredDocCount ?? 0} दस्तावेज़, ${rv.durationMs ?? 0} ms)`
        : `Restore verified for ${job.backupId} (${rv.verificationId || 'RVF'}: ${rv.restoredDocCount ?? 0} docs, ${rv.restoredAssetCount ?? 0} files, ${rv.durationMs ?? 0} ms)`
      setRestoreFeedback({ type: 'success', message: msg })
      toast.success(msg)
      await loadAll()
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Restore verification failed'
      setRestoreFeedback({ type: 'danger', message: msg })
      toast.error(msg)
    } finally {
      setVerifyingJobId('')
      setSaving(false)
    }
  }

  const handleCreateRestoreRequest = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/backup/restore-requests', restoreForm)
      toast.success(lang === 'hi' ? 'रिस्टोर अनुरोध दर्ज किया गया' : 'Restore request submitted for approval')
      setRestoreForm((prev) => ({ ...prev, maintenanceWindow: '', reason: '' }))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to submit restore request')
    } finally {
      setSaving(false)
    }
  }

  const handleDecideRestoreRequest = async (rr, status) => {
    setSaving(true)
    try {
      await api.patch(`/backup/restore-requests/${rr._id}`, { status })
      toast.success(`Restore request ${rr.requestId} ${status}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update restore request')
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
            {L.eyebrow}
            {dr?.activeEnvironment ? ` · ${String(dr.activeEnvironment).toUpperCase()}` : ''}
          </span>
          <h1>
            <Database size={20} color="#0f766e" />
            {isSuper ? L.titleDr : L.titleExp}
          </h1>
          <p>{isSuper ? L.subDr : L.subExp}</p>
        </div>
        <div className="bkp-header-actions">
          {isSuper && (
            <button type="button" className="bkp-btn bkp-btn-primary" onClick={handleManualBackup} disabled={runningBackup || loading}>
              <Play size={14} /> {runningBackup ? L.runningBackup : L.triggerBackup}
            </button>
          )}
          <button type="button" className="bkp-btn bkp-btn-secondary" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} /> {L.refresh}
          </button>
        </div>
      </div>

      {loadError && (
        <div className="bkp-alert danger" role="alert">
          <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ flex: 1 }}>{loadError}</span>
          <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={loadAll}>{L.retry}</button>
        </div>
      )}

      <div className="bkp-tabs" role="tablist" aria-label="Backup and export sections">
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'dr'} className={`bkp-tab ${tab === 'dr' ? 'active' : ''}`} onClick={() => setTab('dr')}>
            {L.tabDr}
          </button>
        )}
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'jobs'} className={`bkp-tab ${tab === 'jobs' ? 'active' : ''}`} onClick={() => setTab('jobs')}>
            {L.tabJobs} ({jobs.length})
          </button>
        )}
        {isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'restore'} className={`bkp-tab ${tab === 'restore' ? 'active' : ''}`} onClick={() => setTab('restore')}>
            {L.tabRestore} ({restoreRequests.length})
          </button>
        )}
        {!isSuper && (
          <button type="button" role="tab" aria-selected={tab === 'exports'} className={`bkp-tab ${tab === 'exports' ? 'active' : ''}`} onClick={() => setTab('exports')}>
            {L.tabExports}
          </button>
        )}
      </div>

      {isSuper && tab === 'dr' && dr && (
        <>
          {!configuredReady && (
            <div className="bkp-alert warning" role="status">
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                <strong>{L.infraIncomplete}</strong>{' '}
                {!storageReady && !encryptionReady
                  ? 'Persistent cloud backup storage and AES-256-GCM encryption keys are not configured.'
                  : !storageReady
                    ? 'Persistent cloud backup storage is not configured; off-site backups are unavailable.'
                    : !encryptionReady
                      ? 'Dedicated AES-256-GCM backup encryption key is missing.'
                      : 'MongoDB Database Tools (mongodump / mongorestore) are not available on this host.'}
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
                <span className="bkp-kpi-label">{L.lastBackup}</span>
                <StatusBadge value={dr.latestVerifiedBackup ? 'completed' : 'neutral'} label={dr.latestVerifiedBackup ? 'Recorded' : 'None'} />
              </div>
              <strong className="bkp-kpi-value">{dr.latestVerifiedBackup ? dr.latestVerifiedBackup.backupId : 'None'}</strong>
              <span className="bkp-kpi-sub">{dr.latestVerifiedBackup ? formatDateTime(dr.latestVerifiedBackup.completedAt) : 'No completed backups'}</span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{L.nextSchedule}</span>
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
                <span className="bkp-kpi-label">{L.lastSize}</span>
              </div>
              <strong className="bkp-kpi-value">{formatBytes(dr.latestVerifiedBackup?.sizeBytes)}</strong>
              <span className="bkp-kpi-sub">{dr.latestVerifiedBackup?.durationMs ? `${dr.latestVerifiedBackup.durationMs} ms` : 'No duration data'}</span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{L.verifyStatus}</span>
                <StatusBadge
                  value={testedReady ? 'verified' : 'pending'}
                  label={testedReady ? L.testedReady : L.notTested}
                />
              </div>
              <strong className="bkp-kpi-value">
                {testedReady ? 'Restore Verified' : (dr.latestVerifiedBackup?.verificationStatus || 'Pending')}
              </strong>
              <span className="bkp-kpi-sub">
                <CheckCircle2 size={12} /> Total backups: {dr.totalBackups ?? 0}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{L.cloudStorage}</span>
                <StatusBadge value={storageReady ? 'configured' : 'unconfigured'} label={storageReady ? 'Configured' : 'Unconfigured'} />
              </div>
              <strong className="bkp-kpi-value">{storageReady ? caps.backupStorageProvider : 'Not Configured'}</strong>
              <span className="bkp-kpi-sub">
                {dr.assetBackupCoverage === 'full_object_archive'
                  ? 'Full object archive'
                  : dr.assetBackupCoverage === 'partial_object_archive'
                    ? 'Partial object archive'
                    : 'Metadata manifest only'}
              </span>
            </div>

            <div className="bkp-kpi">
              <div className="bkp-kpi-top">
                <span className="bkp-kpi-label">{L.rpoRto}</span>
                <StatusBadge value={schedulerReady ? 'ready' : 'unconfigured'} label={schedulerReady ? 'Ready' : 'Not Set'} />
              </div>
              <strong className="bkp-kpi-value">{dr.rpoTargetHours}h / {dr.rtoTargetHours}h</strong>
              <span className="bkp-kpi-sub">
                {testedReady && dr.lastRtoMs ? `Last drill: ${dr.lastRtoMs} ms` : `Alert: ${readiness.alertEmail || 'info@digiskyit.com'}`}
              </span>
            </div>
          </div>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3><Server size={16} color="#0f766e" /> {L.readinessTitle}</h3>
              <div className="bkp-row-actions">
                <StatusBadge value={configuredReady ? 'ready' : 'unavailable'} label={configuredReady ? L.configuredReady : L.actionRequired} />
                <StatusBadge value={testedReady ? 'verified' : 'warning'} label={testedReady ? L.testedReady : L.notTested} />
              </div>
            </div>
            <div className="bkp-readiness-grid">
              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Cloud size={15} color="#0f766e" /> {L.persistentStorage}</span>
                  <StatusBadge value={storageReady ? 'configured' : 'unconfigured'} label={storageReady ? 'Configured' : 'Unconfigured'} />
                </div>
                <div className="bkp-readiness-detail">
                  {storageReady
                    ? `Provider: ${caps.backupStorageProvider} (${caps.dedicatedBackupBucketConfigured ? 'Dedicated bucket' : 'Shared non-prod bucket'}). Encrypted archives & binary assets persist off-instance.`
                    : (caps.backupStorageError || 'Private S3 / Cloudflare R2 backup bucket is not configured.')}
                </div>
              </div>

              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Lock size={15} color="#0f766e" /> {L.encryptionTitle}</span>
                  <StatusBadge value={encryptionReady ? 'configured' : 'missing'} label={encryptionReady ? 'Configured' : 'Missing'} />
                </div>
                <div className="bkp-readiness-detail">
                  {encryptionReady
                    ? `Active Key ID: ${caps.encryptionKeyId || 'set'} · Keyring keys: ${caps.encryptionKeyringCount || 1} (${caps.encryptionVersion}).`
                    : 'Backup encryption key is missing. Encrypted archive creation is blocked.'}
                </div>
              </div>

              <div className="bkp-readiness-item">
                <div className="bkp-readiness-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><HardDrive size={15} color="#0f766e" /> {L.schedulerTitle}</span>
                  <StatusBadge value={schedulerReady && toolsReady ? 'ready' : 'unconfigured'} label={schedulerReady && toolsReady ? 'Ready' : 'Incomplete'} />
                </div>
                <div className="bkp-readiness-detail">
                  mongodump: {caps.mongodumpAvailable ? 'Available' : 'Missing'} · mongorestore: {caps.mongorestoreAvailable ? 'Available' : 'Missing'} · Cron token: {schedulerReady ? 'Set' : 'Not set'}.
                </div>
              </div>
            </div>
          </div>

          <div className="bkp-grid-2">
            <form className="bkp-card" onSubmit={handleSaveSchedule}>
              <div className="bkp-card-header">
                <h3><Shield size={16} color="#0f766e" /> {L.scheduleTitle}</h3>
                <StatusBadge value={scheduleForm.enabled ? 'active' : 'disabled'} label={scheduleForm.enabled ? 'Enabled' : 'Paused'} />
              </div>
              <p className="bkp-card-subtitle">{L.scheduleSub}</p>

              <div className="bkp-form-grid">
                <div className="bkp-field">
                  <label htmlFor="bkp-frequency">{L.frequency}</label>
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
                  <label htmlFor="bkp-timezone">{L.timezone}</label>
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
                  <label htmlFor="bkp-retention">{L.retentionDays}</label>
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
                    Backups without a legal hold or protection flag are eligible for cleanup after {scheduleForm.retentionDays || 30} days.
                  </p>
                </div>

                <div className="bkp-checkbox-row">
                  <label className="bkp-checkbox-label">
                    <input
                      type="checkbox"
                      checked={scheduleForm.enabled}
                      onChange={(e) => setScheduleForm({ ...scheduleForm, enabled: e.target.checked })}
                    />
                    <span>{L.enableSchedule}</span>
                  </label>
                </div>

                <div className="bkp-form-actions">
                  <button type="button" className="bkp-btn bkp-btn-secondary" disabled={saving} onClick={handleRetentionDryRun}>
                    {L.previewRetention}
                  </button>
                  <button type="submit" className="bkp-btn bkp-btn-primary" disabled={saving}>
                    {saving ? L.saving : L.saveSchedule}
                  </button>
                </div>
              </div>

              {retentionPreview && (
                <div className="bkp-alert warning" style={{ marginTop: 14 }}>
                  <div>
                    <strong>{L.retentionPreviewTitle}:</strong> {retentionPreview.eligibleCount} backup(s) eligible for expiry.
                    {retentionPreview.preservedLatestId ? ` Preserved latest: ${retentionPreview.preservedLatestId}.` : ''}
                  </div>
                </div>
              )}
            </form>

            <div className="bkp-card">
              <div className="bkp-card-header">
                <h3>{L.restoreHistory}</h3>
                <span className="bkp-badge neutral">{dr.restoreHistory?.length || 0} {L.drills}</span>
              </div>
              <p className="bkp-card-subtitle">
                Isolated non-destructive restore drills verifying archive decryption, document counts, and binary assets.
              </p>

              <div className="bkp-table-wrap">
                <table className="bkp-table">
                  <thead>
                    <tr>
                      <th>Verification ID</th>
                      <th>Status</th>
                      <th>Docs / Assets</th>
                      <th>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(!dr.restoreHistory || dr.restoreHistory.length === 0) ? (
                      <tr>
                        <td colSpan={4}>
                          <div className="bkp-empty">
                            <strong>{L.noDrills}</strong>
                            <span>{L.noDrillsSub}</span>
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
                        <td>
                          {rv.restoredDocCount} / {rv.sourceDocCount} docs
                          {rv.sourceAssetCount > 0 ? (
                            <span className="bkp-subtext">{rv.restoredAssetCount} / {rv.sourceAssetCount} files</span>
                          ) : null}
                        </td>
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
          {verifyingJobId && (
            <div className="bkp-alert info" role="status" style={{ marginBottom: 14 }}>
              <RefreshCw size={16} style={{ flexShrink: 0 }} />
              <span>
                {lang === 'hi'
                  ? 'आइसोलेटेड रिस्टोर सत्यापन चल रहा है (आर्काइव डाउनलोड, डिक्रिप्ट और सत्यापन)... कृपया प्रतीक्षा करें।'
                  : 'Running isolated restore verification (downloading, verifying SHA-256, decrypting, and restoring to temporary database)...'}
              </span>
            </div>
          )}
          {restoreFeedback && !verifyingJobId && (
            <div className={`bkp-alert ${restoreFeedback.type === 'danger' ? 'danger' : 'info'}`} role={restoreFeedback.type === 'danger' ? 'alert' : 'status'} style={{ marginBottom: 14 }}>
              {restoreFeedback.type === 'danger' ? <AlertTriangle size={16} style={{ flexShrink: 0 }} /> : <CheckCircle2 size={16} style={{ flexShrink: 0 }} />}
              <span>{restoreFeedback.message}</span>
            </div>
          )}
          <div className="bkp-card-header">
            <h3>{L.tabJobs} ({filteredJobs.length})</h3>
            <div className="bkp-toolbar">
              <div className="bkp-search-wrap">
                <Search size={14} />
                <input
                  className="bkp-input bkp-search-input"
                  placeholder={L.searchPlaceholder}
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
                <option value="all">{L.allStatuses}</option>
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
                  <th>Retention Controls</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredJobs.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="bkp-empty">
                        <strong>{L.noJobs}</strong>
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
                    <td>
                      {j.storageProvider || '—'}
                      <span className="bkp-subtext">{String(j.assetBackupCoverage || '').replace(/_/g, ' ')}</span>
                    </td>
                    <td>
                      {formatBytes(j.sizeBytes)}
                      <span className="bkp-subtext">{j.durationMs ? `${j.durationMs} ms` : '—'}</span>
                    </td>
                    <td>
                      <StatusBadge value={j.status} />
                      {j.failureReason ? <span className="bkp-subtext" style={{ color: '#b91c1c' }}>{j.failureReason.slice(0, 60)}</span> : null}
                    </td>
                    <td>
                      <div className="bkp-row-actions">
                        <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => handleToggleRetentionFlag(j, 'protected')}>
                          {j.protected ? L.protectedLabel : L.protectBtn}
                        </button>
                        <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => handleToggleRetentionFlag(j, 'legalHold')}>
                          {j.legalHold ? L.legalHoldLabel : L.setHoldBtn}
                        </button>
                      </div>
                    </td>
                    <td>
                      <div className="bkp-row-actions">
                        <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => setSelectedJob(j)}>
                          <Eye size={12} /> {L.details}
                        </button>
                        {['integrity_verified', 'restore_verified'].includes(j.status) && (
                          <button
                            type="button"
                            className="bkp-btn bkp-btn-secondary bkp-btn-sm"
                            disabled={saving || Boolean(verifyingJobId)}
                            onClick={() => setRestoreConfirmJob(j)}
                          >
                            {verifyingJobId === j._id ? (lang === 'hi' ? 'सत्यापन जारी...' : 'Verifying...') : L.verifyRestore}
                          </button>
                        )}
                        {!j.protected && !j.legalHold && j.status !== 'deleted' && (
                          <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={saving} onClick={() => setDeleteConfirmJob(j)}>
                            <Trash2 size={12} /> {L.delete}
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
              <h3>{L.requestRestoreTitle}</h3>
            </div>
            <p className="bkp-card-subtitle">
              Production and staging restores require explicit approval and isolated cutover per BACKUP_AND_RECOVERY.md.
            </p>
            <div className="bkp-form-grid">
              <div className="bkp-field full">
                <label htmlFor="rr-job">{L.selectBackup}</label>
                <select
                  id="rr-job"
                  className="bkp-select"
                  required
                  value={restoreForm.backupJobId}
                  onChange={(e) => setRestoreForm({ ...restoreForm, backupJobId: e.target.value })}
                >
                  <option value="">-- Select verified backup --</option>
                  {verifiedJobs.map((j) => (
                    <option key={j._id} value={j._id}>
                      {j.backupId} ({j.environment} · {formatDateTime(j.completedAt || j.createdAt)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="bkp-field">
                <label htmlFor="rr-env">{L.targetEnv}</label>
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
                <label htmlFor="rr-window">{L.maintenanceWindow}</label>
                <input
                  id="rr-window"
                  className="bkp-input"
                  value={restoreForm.maintenanceWindow}
                  onChange={(e) => setRestoreForm({ ...restoreForm, maintenanceWindow: e.target.value })}
                  placeholder="e.g., 02:00–03:00 IST"
                />
              </div>
              <div className="bkp-field full">
                <label htmlFor="rr-reason">{L.reason}</label>
                <input
                  id="rr-reason"
                  className="bkp-input"
                  required
                  value={restoreForm.reason}
                  onChange={(e) => setRestoreForm({ ...restoreForm, reason: e.target.value })}
                  placeholder="Incident or rehearsal reason..."
                />
              </div>
              <div className="bkp-form-actions">
                <button type="submit" className="bkp-btn bkp-btn-primary" disabled={saving || !restoreForm.backupJobId}>
                  {L.submitRestoreReq}
                </button>
              </div>
            </div>
          </form>

          <div className="bkp-card">
            <div className="bkp-card-header">
              <h3>{L.tabRestore} ({restoreRequests.length})</h3>
            </div>
            <div className="bkp-table-wrap">
              <table className="bkp-table">
                <thead>
                  <tr>
                    <th>Request ID</th>
                    <th>Backup / Target</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {restoreRequests.length === 0 ? (
                    <tr>
                      <td colSpan={4}>
                        <div className="bkp-empty">
                          <strong>No restore requests recorded</strong>
                          <span>Submit a restore request when an approved maintenance window is required.</span>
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
                              {L.approve}
                            </button>
                            <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" disabled={saving} onClick={() => handleDecideRestoreRequest(rr, 'rejected')}>
                              {L.reject}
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

      {selectedJob && (
        <div className="bkp-modal-backdrop" role="dialog" aria-modal="true" aria-label={L.jobDetailsTitle} onClick={(e) => { if (e.target === e.currentTarget) setSelectedJob(null) }}>
          <div className="bkp-modal">
            <div className="bkp-card-header">
              <h3>{L.jobDetailsTitle}: {selectedJob.backupId}</h3>
              <button type="button" className="bkp-btn bkp-btn-secondary bkp-btn-sm" onClick={() => setSelectedJob(null)} aria-label={L.close}>
                <X size={14} />
              </button>
            </div>
            <div className="bkp-detail-grid">
              <div><strong>Environment:</strong> {selectedJob.environment} ({selectedJob.databaseName})</div>
              <div><strong>Status:</strong> <StatusBadge value={selectedJob.status} /></div>
              <div><strong>Archive Size:</strong> {formatBytes(selectedJob.sizeBytes)}</div>
              <div><strong>Duration:</strong> {selectedJob.durationMs ? `${selectedJob.durationMs} ms` : '—'}</div>
              <div><strong>Integrity:</strong> {selectedJob.verificationStatus} · Restore: {selectedJob.restoreVerificationStatus}</div>
              <div><strong>Encryption Key ID:</strong> {selectedJob.encryptionKeyId || '—'}</div>
              <div><strong>File Coverage:</strong> {selectedJob.assetBackupCoverage} ({selectedJob.storedFileManifestCount || 0} files, {formatBytes(selectedJob.assetArchiveSizeBytes)})</div>
              <div><strong>Storage Provider:</strong> {selectedJob.storageProvider}</div>
            </div>
            {selectedJob.failureReason && (
              <div className="bkp-alert danger" style={{ marginTop: 12 }}>
                <strong>Failure Reason:</strong> {selectedJob.failureReason}
              </div>
            )}
            {Array.isArray(selectedJob.collectionManifest) && selectedJob.collectionManifest.length > 0 && (
              <div className="bkp-table-wrap" style={{ marginTop: 14, maxHeight: 240, overflowY: 'auto' }}>
                <table className="bkp-table">
                  <thead>
                    <tr>
                      <th>Collection</th>
                      <th>Documents</th>
                      <th>Indexes</th>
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

      <ConfirmDialog
        isOpen={Boolean(restoreConfirmJob)}
        title="Verify Restore Drill?"
        message={restoreConfirmJob ? `Run an isolated non-destructive restore verification for backup ${restoreConfirmJob.backupId}? Production and staging data will not be overwritten.` : ''}
        confirmLabel="Verify Restore"
        loading={Boolean(verifyingJobId)}
        onConfirm={() => restoreConfirmJob && handleVerifyRestore(restoreConfirmJob)}
        onClose={() => !verifyingJobId && setRestoreConfirmJob(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(deleteConfirmJob)}
        title="Delete Backup Archive?"
        message={deleteConfirmJob ? `Mark backup ${deleteConfirmJob.backupId} as deleted? Protected backups, legal holds, and the last recoverable backup cannot be deleted.` : ''}
        confirmLabel="Delete Backup"
        loading={saving}
        onConfirm={() => deleteConfirmJob && handleDeleteJob(deleteConfirmJob)}
        onClose={() => !saving && setDeleteConfirmJob(null)}
      />
    </div>
  )
}
