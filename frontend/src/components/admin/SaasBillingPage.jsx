import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate as formatI18nDate } from '../../i18n/messages'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import './SaasBillingPage.css'

const ALL_HMS_MODULES = [
  'dashboard',
  'patients',
  'appointments',
  'doctors',
  'staff',
  'my_workspace',
  'accounts',
  'tests',
  'radiology',
  'admissions',
  'discharges',
  'revisits',
  'nursing',
  'pharmacy',
  'inventory',
  'reports',
  'hr',
  'ot',
  'insurance',
  'emergency',
  'blood_bank',
  'notifications',
  'audit',
  'exports',
]

function formatInr(paise) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatBytes(bytes) {
  const b = Number(bytes || 0)
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatDate(v) {
  if (!v) return '—'
  try {
    return new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return String(v)
  }
}

function statusTone(status) {
  const s = String(status || '').toLowerCase()
  if (['active', 'paid', 'captured', 'authorized', 'processed'].includes(s)) return 'success'
  if (['trialing', 'pending', 'issued', 'processing'].includes(s)) return 'info'
  if (['past_due', 'grace_period', 'partially_paid', 'partially_refunded', 'requested'].includes(s)) return 'warning'
  if (['expired', 'cancelled', 'failed', 'rejected', 'void'].includes(s)) return 'danger'
  return 'neutral'
}

function StatusBadge({ value }) {
  const { t } = useCustomization()
  const raw = String(value || 'unknown').replace(/_/g, ' ')
  return <span className={`saas-badge ${statusTone(value)}`}>{t(raw)}</span>
}

const SERVICE_DEFAULT_TITLES = {
  amc: 'Annual Maintenance & Support Agreement',
  cloud_hosting: 'Cloud Hosting Agreement',
  database_hosting: 'Database Hosting Agreement',
  cloud_storage: 'Cloud Storage Agreement',
  backup_service: 'Backup & Disaster Recovery Service Agreement',
  technical_support: 'Technical Support Agreement',
  software_updates: 'Software Updates & Patch Agreement',
  messaging_addon: 'Messaging Add-on Service Agreement',
}

function computeServiceEndDate(startDateStr, freq) {
  if (!startDateStr) return ''
  const d = new Date(`${startDateStr}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  if (freq === 'one_time') return startDateStr
  if (freq === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1)
  else if (freq === 'quarterly') d.setUTCMonth(d.getUTCMonth() + 3)
  else d.setUTCMonth(d.getUTCMonth() + 1)
  return d.toISOString().slice(0, 10)
}

function UsageBar({ label, used = 0, limit = 0, isBytes = false }) {
  const { t } = useCustomization()
  const max = Math.max(1, Number(limit || 0))
  const pct = limit > 0 ? Math.min(100, Math.round((Number(used || 0) / max) * 100)) : 0
  const tone = pct >= 100 ? 'danger' : pct >= 85 ? 'warn' : ''
  return (
    <div className="saas-usage-item">
      <div className="saas-usage-top">
        <span>{label}</span>
        <span>
          {isBytes ? formatBytes(used) : used} / {limit > 0 ? (isBytes ? formatBytes(limit) : limit) : t('Unlimited')}
        </span>
      </div>
      <div className="saas-progress-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`saas-progress-fill ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      {pct >= 90 && (
        <span className="saas-subtext" style={{ color: pct >= 100 ? '#b91c1c' : '#b45309' }}>
          {t(pct >= 100 ? 'Limit reached — upgrade plan to expand capacity.' : 'Approaching plan capacity limit.')}
        </span>
      )}
    </div>
  )
}

const HMS_MODULE_CATALOG = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'patients', label: 'Patients' },
  { key: 'appointments', label: 'Appointments' },
  { key: 'doctors', label: 'Doctors' },
  { key: 'staff', label: 'Staff & Users' },
  { key: 'my_workspace', label: 'My Workspace' },
  { key: 'accounts', label: 'Accounts & Billing' },
  { key: 'tests', label: 'Laboratory' },
  { key: 'radiology', label: 'Radiology & Imaging' },
  { key: 'admissions', label: 'IPD Admissions' },
  { key: 'discharges', label: 'Discharges' },
  { key: 'revisits', label: 'Revisits' },
  { key: 'nursing', label: 'Nursing & Inpatient' },
  { key: 'pharmacy', label: 'Pharmacy' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'reports', label: 'Reports & Analytics' },
  { key: 'hr', label: 'HR & Duty Roster' },
  { key: 'ot', label: 'Operation Theatre' },
  { key: 'insurance', label: 'Insurance & TPA' },
  { key: 'emergency', label: 'Emergency & Casualty' },
  { key: 'blood_bank', label: 'Blood Bank' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'audit', label: 'Audit Logs' },
  { key: 'exports', label: 'Data Exports' },
]

const BASIC_PRESET_MODULES = ['dashboard', 'patients', 'appointments', 'accounts']
const PRO_PRESET_MODULES = ['dashboard', 'patients', 'appointments', 'doctors', 'staff', 'my_workspace', 'accounts']
const ALL_PRESET_MODULES = HMS_MODULE_CATALOG.map((m) => m.key)

export default function SaasBillingPage() {
  const { user } = useAuth()
  const { config, t } = useCustomization()
  const formatDate = (v) => (v ? formatI18nDate(v, config?.language || 'en', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')
  const isSuper = user?.role === 'super_admin'
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState(isSuper ? 'subscriptions' : 'overview')

  // Super Admin state
  const [overview, setOverview] = useState(null)
  const [hospitals, setHospitals] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [editingPlan, setEditingPlan] = useState(null)
  const [managingSub, setManagingSub] = useState(null)
  const [refundTarget, setRefundTarget] = useState(null)
  const [refundForm, setRefundForm] = useState({ amountRupees: '', reason: '' })

  const [planForm, setPlanForm] = useState({
    planCode: '',
    name: '',
    publicTitle: '',
    targetCategory: '',
    licensingModel: 'subscription',
    description: '',
    monthlyRupees: 3000,
    quarterlyRupees: 7000,
    yearlyRupees: 15000,
    oneTimeRupees: 0,
    setupFeeRupees: 20000,
    implementationFeeRupees: 0,
    annualAmcRupees: 0,
    freeTrialEnabled: true,
    trialDays: 7,
    graceDays: 7,
    gstRatePercent: 18,
    maxUsers: 25,
    maxDoctors: 10,
    maxBeds: 50,
    maxStorageGb: 5,
    publicationStatus: 'draft',
    displayOrder: 10,
    isRecommended: false,
    allowDirectPurchase: false,
    allowContactSales: true,
    enabledModules: [...PRO_PRESET_MODULES],
    publicFeatures: 'OPD & IPD Management, Lab & Radiology, Pharmacy & Inventory, GST Billing',
  })
  const [previewModalOpen, setPreviewModalOpen] = useState(false)
  const [previewCycle, setPreviewCycle] = useState('monthly')

  const [assignForm, setAssignForm] = useState({
    hospitalId: '',
    planId: '',
    billingCycle: 'monthly',
    licenseType: 'subscription',
    discountPercent: 0,
    startWithTrial: true,
    includeSetupFee: true,
    expiryDate: '',
  })

  const [manualModalOpen, setManualModalOpen] = useState(false)
  const [manualForm, setManualForm] = useState({
    hospitalName: '',
    hospitalEmail: '',
    hospitalPhone: '',
    hospitalAddress: '',
    adminName: '',
    adminEmail: '',
    adminPhone: '',
    adminPassword: '',
    planId: '',
    billingCycle: 'monthly',
    licenseType: 'subscription',
    discountPercent: 0,
    notes: '',
  })
  const [editingQuotationId, setEditingQuotationId] = useState(null)
  const [previewQuotation, setPreviewQuotation] = useState(null)
  const [cancelQuotationTarget, setCancelQuotationTarget] = useState(null)
  const [cancelQuotationReason, setCancelQuotationReason] = useState('')
  const [policyTarget, setPolicyTarget] = useState(null)
  const [policyForm, setPolicyForm] = useState({ allowActivationBeforeFullPayment: true, justification: '', confirmed: false })
  const [amcSearch, setAmcSearch] = useState('')
  const [amcHospitalFilter, setAmcHospitalFilter] = useState('all')
  const [amcServiceTypeFilter, setAmcServiceTypeFilter] = useState('all')
  const [amcStatusFilter, setAmcStatusFilter] = useState('all')
  const [amcViewTarget, setAmcViewTarget] = useState(null)
  const [amcEditTarget, setAmcEditTarget] = useState(null)
  const [amcEditForm, setAmcEditForm] = useState({ title: '', endDate: '', nextRenewalDate: '', renewalTerms: '', status: 'active', paymentStatus: 'pending' })
  const [amcPayTarget, setAmcPayTarget] = useState(null)
  const [amcPayForm, setAmcPayForm] = useState({ amountRupees: '', paymentMethod: 'neft', referenceNumber: '', evidenceNote: '', verifyImmediately: false })
  const [amcCancelTarget, setAmcCancelTarget] = useState(null)
  const [amcCancelReason, setAmcCancelReason] = useState('')
  const [convertQuotationTarget, setConvertQuotationTarget] = useState(null)
  const [convertStep, setConvertStep] = useState(1)
  const [convertForm, setConvertForm] = useState({
    mode: 'create_new',
    hospitalId: '',
    hospitalName: '',
    hospitalEmail: '',
    hospitalPhone: '',
    hospitalAddress: '',
    gstin: '',
    adminName: '',
    adminEmail: '',
    adminPhone: '',
    adminPassword: '',
    adminConfirmPassword: '',
    allowActivationBeforeFullPayment: false,
  })
  const [quotationForm, setQuotationForm] = useState(() => ({
    hospitalId: '',
    hospitalName: '',
    contactName: '',
    email: '',
    phone: '',
    address: '',
    gstin: '',
    licensingModel: 'lifetime_perpetual',
    softwareRupees: 150000,
    setupFeeRupees: 15000,
    implementationFeeRupees: 10000,
    additionalCharges: [],
    discountType: 'flat',
    discountValue: 0,
    taxEnabled: true,
    gstRatePercent: 18,
    advanceRequiredRupees: 50000,
    validUntil: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10),
    installmentPlan: [],
    maxDoctors: 20,
    maxUsers: 50,
    maxBeds: 100,
    maxStorageGb: 10,
    selectedModules: [...ALL_HMS_MODULES],
    additionalModules: '',
    licenseStartDate: new Date().toISOString().slice(0, 10),
    licenseExpiryDate: '',
    hostingResponsibility: 'digisky_managed',
    supportDurationMonths: 12,
    amcApplicable: true,
    amcAmountRupees: 24000,
    hostingTerms: 'Managed cloud hosting under separate hosting agreement or hospital self-hosted infrastructure.',
    supportTerms: '12 months standard technical support; optional AMC thereafter.',
    updateEligibility: 'Security and minor updates during active support/AMC.',
    implementationScope: 'Initial tenant setup, master configuration, and admin training.',
    specialConditions: 'Software license grants usage rights only; source code and intellectual property remain with DIGISKY.',
  }))
  const [offlineTarget, setOfflineTarget] = useState(null)
  const [offlineForm, setOfflineForm] = useState({
    amountRupees: '',
    paymentMethod: 'neft',
    referenceNumber: '',
    evidenceNote: '',
    verifyImmediately: false,
  })
  const [serviceAgrForm, setServiceAgrForm] = useState(() => ({
    hospitalId: '',
    serviceType: 'amc',
    title: 'Annual Maintenance & Support Contract',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10),
    renewalFrequency: 'yearly',
    amountRupees: 24000,
    gstRatePercent: 18,
    paymentStatus: 'pending',
    renewalTerms: 'Optional annual renewal; perpetual software license remains valid independently.',
  }))

  // Hospital Admin state
  const [myData, setMyData] = useState(null)
  const [platformGwForm, setPlatformGwForm] = useState({
    enabled: true,
    mode: 'test',
    liveApproved: false,
    testKeyId: '',
    testKeySecret: '',
    testWebhookSecret: '',
    liveKeyId: '',
    liveKeySecret: '',
    liveWebhookSecret: '',
  })
  const [testingPlatformGw, setTestingPlatformGw] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false)
  const [upgradeForm, setUpgradeForm] = useState({ planId: '', billingCycle: 'monthly', note: '' })

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      if (isSuper) {
        const [ovRes, hospRes] = await Promise.all([api.get('/saas/overview'), api.get('/hospitals')])
        const ovData = ovRes.data?.data || null
        setOverview(ovData)
        if (ovData?.platformGateway) {
          const pg = ovData.platformGateway
          setPlatformGwForm((prev) => ({
            ...prev,
            enabled: pg.enabled !== false,
            mode: pg.mode === 'live' ? 'live' : 'test',
            liveApproved: Boolean(pg.liveApproved),
            testKeyId: pg.testCredentials?.keyId || '',
            testKeySecret: '',
            testWebhookSecret: '',
            liveKeyId: pg.liveCredentials?.keyId || '',
            liveKeySecret: '',
            liveWebhookSecret: '',
          }))
        }
        const hList = hospRes.data?.data?.hospitals || hospRes.data?.data || []
        setHospitals(Array.isArray(hList) ? hList : [])
      } else {
        const myRes = await api.get('/saas/my-subscription')
        setMyData(myRes.data?.data || null)
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load DIGISKY SaaS billing')
    } finally {
      setLoading(false)
    }
  }, [isSuper])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const filteredSubscriptions = useMemo(() => {
    const rows = overview?.subscriptions || []
    const q = searchQuery.trim().toLowerCase()
    return rows.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false
      if (!q) return true
      return (
        String(s.subscriptionId || '').toLowerCase().includes(q) ||
        String(s.hospital?.name || '').toLowerCase().includes(q) ||
        String(s.hospital?.code || '').toLowerCase().includes(q) ||
        String(s.plan?.name || '').toLowerCase().includes(q)
      )
    })
  }, [overview, searchQuery, statusFilter])

  const filteredInvoices = useMemo(() => {
    const rows = overview?.invoices || []
    const q = searchQuery.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(
      (i) =>
        String(i.invoiceNumber || '').toLowerCase().includes(q) ||
        String(i.hospital?.name || '').toLowerCase().includes(q)
    )
  }, [overview, searchQuery])

  const filteredServiceAgreements = useMemo(() => {
    const rows = overview?.serviceAgreements || []
    const q = amcSearch.trim().toLowerCase()
    return rows.filter((sa) => {
      if (amcHospitalFilter !== 'all' && String(sa.hospital?._id || sa.hospital) !== amcHospitalFilter) return false
      if (amcServiceTypeFilter !== 'all' && sa.serviceType !== amcServiceTypeFilter) return false
      if (amcStatusFilter !== 'all' && sa.status !== amcStatusFilter) return false
      if (!q) return true
      return (
        String(sa.serviceAgreementNumber || '').toLowerCase().includes(q) ||
        String(sa.title || '').toLowerCase().includes(q) ||
        String(sa.hospital?.name || '').toLowerCase().includes(q) ||
        String(sa.hospital?.code || '').toLowerCase().includes(q)
      )
    })
  }, [overview, amcSearch, amcHospitalFilter, amcServiceTypeFilter, amcStatusFilter])

  const handleCreatePlan = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/saas/plans', {
        planCode: planForm.planCode,
        name: planForm.name,
        publicTitle: planForm.publicTitle || planForm.name,
        targetCategory: planForm.targetCategory,
        licensingModel: planForm.licensingModel,
        description: planForm.description,
        monthlyPaise: Math.round(Number(planForm.monthlyRupees || 0) * 100),
        quarterlyPaise: Math.round(Number(planForm.quarterlyRupees || 0) * 100),
        yearlyPaise: Math.round(Number(planForm.yearlyRupees || 0) * 100),
        oneTimePaise: Math.round(Number(planForm.oneTimeRupees || 0) * 100),
        setupFeePaise: Math.round(Number(planForm.setupFeeRupees || 0) * 100),
        implementationFeePaise: Math.round(Number(planForm.implementationFeeRupees || 0) * 100),
        annualAmcPaise: Math.round(Number(planForm.annualAmcRupees || 0) * 100),
        freeTrialEnabled: planForm.licensingModel !== 'lifetime_perpetual' && Boolean(planForm.freeTrialEnabled),
        trialDays: planForm.licensingModel === 'lifetime_perpetual' || !planForm.freeTrialEnabled
          ? 0
          : Math.max(1, Number(planForm.trialDays || 7)),
        graceDays: Number(planForm.graceDays || 7),
        gstRatePercent: Number(planForm.gstRatePercent || 18),
        maxUsers: Number(planForm.maxUsers || 25),
        maxDoctors: Number(planForm.maxDoctors || 10),
        maxBeds: Number(planForm.maxBeds ?? 50),
        maxStorageBytes: Math.round(Number(planForm.maxStorageGb ?? 5) * 1024 * 1024 * 1024),
        publicationStatus: planForm.publicationStatus,
        isPublic: planForm.publicationStatus === 'published',
        displayOrder: Number(planForm.displayOrder || 10),
        isRecommended: Boolean(planForm.isRecommended),
        allowDirectPurchase: Boolean(planForm.allowDirectPurchase),
        allowContactSales: Boolean(planForm.allowContactSales),
        enabledModules: Array.isArray(planForm.enabledModules)
          ? planForm.enabledModules
          : String(planForm.enabledModules || '').split(',').map((s) => s.trim()).filter(Boolean),
        publicFeatures: String(planForm.publicFeatures || '').split(',').map((s) => s.trim()).filter(Boolean),
      })
      toast.success('Subscription plan created')
      setPlanForm((p) => ({ ...p, planCode: '', name: '', description: '' }))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create plan')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveEditedPlan = async (e) => {
    e.preventDefault()
    if (!editingPlan) return
    setSaving(true)
    try {
      await api.patch(`/saas/plans/${editingPlan._id}`, {
        name: editingPlan.name,
        publicTitle: editingPlan.publicTitle,
        description: editingPlan.description,
        licensingModel: editingPlan.licensingModel,
        isActive: editingPlan.isActive,
        publicationStatus: editingPlan.publicationStatus,
        isPublic: editingPlan.publicationStatus === 'published',
        allowDirectPurchase: Boolean(editingPlan.allowDirectPurchase),
        isRecommended: Boolean(editingPlan.isRecommended),
        displayOrder: Number(editingPlan.displayOrder ?? 100),
        monthlyPaise: Math.round(Number(editingPlan.monthlyRupees || 0) * 100),
        quarterlyPaise: Math.round(Number(editingPlan.quarterlyRupees || 0) * 100),
        yearlyPaise: Math.round(Number(editingPlan.yearlyRupees || 0) * 100),
        oneTimePaise: Math.round(Number(editingPlan.oneTimeRupees || 0) * 100),
        setupFeePaise: Math.round(Number(editingPlan.setupFeeRupees || 0) * 100),
        freeTrialEnabled: editingPlan.licensingModel !== 'lifetime_perpetual' && Boolean(editingPlan.freeTrialEnabled),
        trialDays: editingPlan.licensingModel === 'lifetime_perpetual' || !editingPlan.freeTrialEnabled
          ? 0
          : Math.max(1, Number(editingPlan.trialDays || 7)),
        graceDays: Number(editingPlan.graceDays ?? 7),
        gstRatePercent: Number(editingPlan.gstRatePercent ?? 18),
        maxDoctors: Number(editingPlan.maxDoctors ?? 10),
        maxUsers: Number(editingPlan.maxUsers ?? 25),
        maxBeds: Number(editingPlan.maxBeds ?? 50),
        maxStorageBytes: Math.round(Number(editingPlan.maxStorageGb ?? 5) * 1024 * 1024 * 1024),
        enabledModules: Array.isArray(editingPlan.enabledModules) ? editingPlan.enabledModules : [],
      })
      toast.success('Subscription plan updated')
      setEditingPlan(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update plan')
    } finally {
      setSaving(false)
    }
  }

  const handleTogglePlanPublication = async (plan) => {
    const nextPub = plan.publicationStatus === 'published' ? 'draft' : 'published'
    const actionLabel = nextPub === 'published' ? 'Publish to Public Pricing' : 'Unpublish (Move to Draft)'
    if (!window.confirm(`${actionLabel} for "${plan.name}" (${plan.planCode})?\nHistorical subscriptions and issued invoices remain unchanged.`)) {
      return
    }
    setSaving(true)
    try {
      await api.patch(`/saas/plans/${plan._id}`, {
        publicationStatus: nextPub,
        isPublic: nextPub === 'published',
      })
      toast.success(nextPub === 'published' ? `${plan.name} published` : `${plan.name} unpublished`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update publication status')
    } finally {
      setSaving(false)
    }
  }

  const handleAssignSubscription = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/saas/subscriptions/assign', {
        hospitalId: assignForm.hospitalId,
        planId: assignForm.planId,
        billingCycle: assignForm.billingCycle,
        licenseType: assignForm.licenseType,
        expiryDate: assignForm.expiryDate || undefined,
        customPricingEnabled: Number(assignForm.discountPercent) > 0,
        discountPercent: Number(assignForm.discountPercent || 0),
        startWithTrial: assignForm.startWithTrial,
        includeSetupFee: assignForm.includeSetupFee,
      })
      toast.success('Hospital subscription assigned')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to assign subscription')
    } finally {
      setSaving(false)
    }
  }

  const handleSavePlatformGateway = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.put('/saas/platform-gateway', platformGwForm)
      toast.success(t('DIGISKY platform gateway configuration saved'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not save DIGISKY platform gateway configuration'))
    } finally {
      setSaving(false)
    }
  }

  const handleTestPlatformGateway = async () => {
    setTestingPlatformGw(true)
    try {
      const res = await api.post('/saas/platform-gateway/test', { mode: platformGwForm.mode })
      if (res.data?.success) toast.success(t('DIGISKY Razorpay connection verified'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('DIGISKY Razorpay connection verification failed'))
      await loadAll()
    } finally {
      setTestingPlatformGw(false)
    }
  }

  const handleUpdateSubscription = async (e) => {
    e.preventDefault()
    if (!managingSub) return
    const currentModules = Array.isArray(managingSub.enabledModulesOverride) ? [...managingSub.enabledModulesOverride].sort() : []
    const modulesChanged = JSON.stringify(currentModules) !== JSON.stringify(managingSub.initialModulesSorted || [])
    if (modulesChanged && String(managingSub.entitlementReason || '').trim().length < 5) {
      toast.error(t('Please enter an audit reason (min 5 characters) for module entitlement changes.'))
      return
    }
    setSaving(true)
    try {
      await api.patch(`/saas/subscriptions/${managingSub._id}`, {
        status: managingSub.status,
        discountPercent: Number(managingSub.discountPercent || 0),
        customPricingEnabled: Boolean(managingSub.customPricingEnabled || Number(managingSub.discountPercent || 0) > 0),
        ...(managingSub.currentPeriodEndDate ? { currentPeriodEnd: new Date(managingSub.currentPeriodEndDate).toISOString() } : {}),
        ...(managingSub.graceEndsAtDate ? { graceEndsAt: new Date(managingSub.graceEndsAtDate).toISOString() } : {}),
        ...(modulesChanged ? { enabledModulesOverride: currentModules, entitlementReason: String(managingSub.entitlementReason || '').trim() } : {}),
      })
      toast.success('Subscription updated')
      setManagingSub(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update subscription')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateSaasRefund = async (e) => {
    e.preventDefault()
    if (!refundTarget) return
    setSaving(true)
    try {
      const res = await api.post('/saas/refunds', {
        saasPaymentId: refundTarget._id,
        amountPaise: Math.round(Number(refundForm.amountRupees || 0) * 100),
        reason: refundForm.reason,
      })
      const createdId = res.data?.data?.refund?._id
      if (createdId) {
        await api.post(`/saas/refunds/${createdId}/approve`, {})
      }
      toast.success('DIGISKY SaaS refund submitted')
      setRefundTarget(null)
      setRefundForm({ amountRupees: '', reason: '' })
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to process SaaS refund')
    } finally {
      setSaving(false)
    }
  }

  const handleManualHospitalOnboard = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/saas/manual-hospital', manualForm)
      toast.success('Hospital, admin account, and license onboarded')
      setManualModalOpen(false)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Manual onboarding failed')
    } finally {
      setSaving(false)
    }
  }

  const quotationPreview = useMemo(() => {
    const sw = Math.max(0, Math.round(Number(quotationForm.softwareRupees || 0) * 100))
    const setup = Math.max(0, Math.round(Number(quotationForm.setupFeeRupees || 0) * 100))
    const impl = Math.max(0, Math.round(Number(quotationForm.implementationFeeRupees || 0) * 100))
    const addTotal = (quotationForm.additionalCharges || []).reduce((s, c) => s + Math.max(0, Math.round(Number(c.amountRupees || 0) * 100)), 0)
    const subtotalPaise = sw + setup + impl + addTotal
    const rawDisc = Math.max(0, Number(quotationForm.discountValue || 0))
    const discPaise = Math.min(subtotalPaise, quotationForm.discountType === 'percent' ? Math.round(subtotalPaise * (Math.min(100, rawDisc) / 100)) : Math.round(rawDisc * 100))
    const taxablePaise = Math.max(0, subtotalPaise - discPaise)
    const gstRate = quotationForm.taxEnabled ? Math.max(0, Math.min(28, Number(quotationForm.gstRatePercent ?? 0))) : 0
    const totalTaxPaise = Math.round(taxablePaise * (gstRate / 100))
    const totalPaise = taxablePaise + totalTaxPaise
    const advancePaise = Math.max(0, Math.round(Number(quotationForm.advanceRequiredRupees || 0) * 100))
    const remainingPaise = Math.max(0, totalPaise - advancePaise)
    return { sw, setup, impl, addTotal, subtotalPaise, discPaise, taxablePaise, gstRate, totalTaxPaise, totalPaise, advancePaise, remainingPaise }
  }, [quotationForm])

  const handleSaveQuotation = async (sendImmediately = false) => {
    setSaving(true)
    try {
      const payload = {
        hospitalId: quotationForm.hospitalId || undefined,
        hospitalName: quotationForm.hospitalName,
        contactName: quotationForm.contactName,
        email: quotationForm.email,
        phone: quotationForm.phone,
        address: quotationForm.address,
        gstin: quotationForm.gstin,
        licensingModel: quotationForm.licensingModel,
        softwareAmountPaise: quotationPreview.sw,
        setupFeePaise: quotationPreview.setup,
        implementationFeePaise: quotationPreview.impl,
        additionalCharges: (quotationForm.additionalCharges || [])
          .filter((c) => String(c.description || '').trim())
          .map((c) => ({ description: c.description, amountPaise: Math.max(0, Math.round(Number(c.amountRupees || 0) * 100)) })),
        discountType: quotationForm.discountType,
        discountValue: quotationForm.discountType === 'percent' ? Number(quotationForm.discountValue || 0) : Math.round(Number(quotationForm.discountValue || 0) * 100),
        taxEnabled: quotationForm.taxEnabled,
        gstRatePercent: quotationPreview.gstRate,
        advanceRequiredPaise: quotationPreview.advancePaise,
        installmentPlan: (quotationForm.installmentPlan || [])
          .filter((i) => Number(i.amountRupees || 0) > 0)
          .map((i) => ({ label: i.label || 'Installment', dueDate: i.dueDate || undefined, amountPaise: Math.round(Number(i.amountRupees) * 100) })),
        validUntil: quotationForm.validUntil || undefined,
        maxDoctors: Number(quotationForm.maxDoctors || 20),
        maxUsers: Number(quotationForm.maxUsers || 50),
        maxBeds: Number(quotationForm.maxBeds || 100),
        maxStorageBytes: Math.max(0, Math.round(Number(quotationForm.maxStorageGb || 0) * 1024 * 1024 * 1024)),
        selectedModules: Array.isArray(quotationForm.selectedModules) ? quotationForm.selectedModules : String(quotationForm.selectedModules || '').split(',').map((s) => s.trim()).filter(Boolean),
        additionalModules: String(quotationForm.additionalModules || '').split(',').map((s) => s.trim()).filter(Boolean),
        licenseStartDate: quotationForm.licenseStartDate || undefined,
        licenseExpiryDate: quotationForm.licenseExpiryDate || undefined,
        hostingResponsibility: quotationForm.hostingResponsibility,
        supportDurationMonths: Number(quotationForm.supportDurationMonths ?? 12),
        amcApplicable: quotationForm.amcApplicable,
        amcAmountPaise: Math.round(Number(quotationForm.amcAmountRupees || 0) * 100),
        hostingTerms: quotationForm.hostingTerms,
        supportTerms: quotationForm.supportTerms,
        updateEligibility: quotationForm.updateEligibility,
        implementationScope: quotationForm.implementationScope,
        specialConditions: quotationForm.specialConditions,
        sendImmediately,
      }
      if (editingQuotationId) {
        await api.patch(`/saas/quotations/${editingQuotationId}`, payload)
        if (sendImmediately) await api.post(`/saas/quotations/${editingQuotationId}/send`)
        toast.success(sendImmediately ? 'Draft quotation updated & marked sent' : 'Draft quotation updated')
        setEditingQuotationId(null)
      } else {
        await api.post('/saas/quotations', payload)
        toast.success(sendImmediately ? 'Quotation created & marked sent' : 'Quotation saved as draft')
      }
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save quotation')
    } finally {
      setSaving(false)
    }
  }

  const handleQuotationAction = async (q, action) => {
    setSaving(true)
    try {
      if (action === 'send') await api.post(`/saas/quotations/${q._id}/send`)
      else if (action === 'duplicate') await api.post(`/saas/quotations/${q._id}/duplicate`)
      else if (action === 'accept') await api.post(`/saas/quotations/${q._id}/accept`, {})
      toast.success(`Quotation ${action} completed`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to ${action} quotation`)
    } finally {
      setSaving(false)
    }
  }

  const handleCancelQuotation = async (e) => {
    e.preventDefault()
    if (!cancelQuotationTarget) return
    setSaving(true)
    try {
      await api.post(`/saas/quotations/${cancelQuotationTarget._id}/cancel`, { reason: cancelQuotationReason })
      toast.success(`Quotation ${cancelQuotationTarget.quotationNumber} cancelled`)
      setCancelQuotationTarget(null)
      setCancelQuotationReason('')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel quotation')
    } finally {
      setSaving(false)
    }
  }

  const openConvertModal = (q) => {
    const linkedHospId = q.hospital?._id || q.hospital || ''
    setConvertQuotationTarget(q)
    setConvertStep(1)
    setConvertForm({
      mode: linkedHospId ? 'link_existing' : 'create_new',
      hospitalId: linkedHospId,
      hospitalName: q.customerSnapshot?.hospitalName || '',
      hospitalEmail: q.customerSnapshot?.email || '',
      hospitalPhone: q.customerSnapshot?.phone || '',
      hospitalAddress: q.customerSnapshot?.address || '',
      gstin: q.customerSnapshot?.gstin || '',
      adminName: q.customerSnapshot?.contactName || '',
      adminEmail: q.customerSnapshot?.email || '',
      adminPhone: q.customerSnapshot?.phone || '',
      adminPassword: '',
      adminConfirmPassword: '',
      allowActivationBeforeFullPayment: false,
    })
  }

  const handleConfirmConversion = async () => {
    if (!convertQuotationTarget) return
    if (convertForm.mode === 'create_new' && convertForm.adminPassword !== convertForm.adminConfirmPassword) {
      toast.error('Administrator password and confirm password do not match')
      return
    }
    setSaving(true)
    try {
      const res = await api.post(`/saas/quotations/${convertQuotationTarget._id}/convert`, {
        mode: convertForm.mode,
        hospitalId: convertForm.mode === 'link_existing' ? convertForm.hospitalId : undefined,
        hospitalName: convertForm.hospitalName,
        hospitalEmail: convertForm.hospitalEmail,
        hospitalPhone: convertForm.hospitalPhone,
        hospitalAddress: convertForm.hospitalAddress,
        gstin: convertForm.gstin,
        adminName: convertForm.adminName,
        adminEmail: convertForm.adminEmail,
        adminPhone: convertForm.adminPhone,
        adminPassword: convertForm.adminPassword,
        allowActivationBeforeFullPayment: convertForm.allowActivationBeforeFullPayment,
        approveNow: true,
      })
      toast.success(`Agreement ${res.data?.data?.agreement?.agreementNumber || ''} created`)
      setConvertQuotationTarget(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to convert quotation to agreement')
    } finally {
      setSaving(false)
    }
  }

  const handleActivateAgreementLicense = async (agr) => {
    setSaving(true)
    try {
      await api.post(`/saas/agreements/${agr._id}/activate-license`, {})
      toast.success(`License activated for ${agr.agreementNumber}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to activate license')
    } finally {
      setSaving(false)
    }
  }

  const handleAmendActivationPolicy = async (e) => {
    e.preventDefault()
    if (!policyTarget) return
    if (!policyForm.confirmed) {
      toast.error('Please confirm the contractual activation policy amendment')
      return
    }
    setSaving(true)
    try {
      await api.patch(`/saas/agreements/${policyTarget._id}/activation-policy`, {
        allowActivationBeforeFullPayment: Boolean(policyForm.allowActivationBeforeFullPayment),
        justification: policyForm.justification,
      })
      toast.success(`Activation policy updated for ${policyTarget.agreementNumber}`)
      setPolicyTarget(null)
      setPolicyForm({ allowActivationBeforeFullPayment: true, justification: '', confirmed: false })
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to amend activation policy')
    } finally {
      setSaving(false)
    }
  }

  const handleRecordOfflinePayment = async (e) => {
    e.preventDefault()
    if (!offlineTarget) return
    setSaving(true)
    try {
      await api.post(`/saas/agreements/${offlineTarget._id}/record-payment`, {
        amountPaise: Math.round(Number(offlineForm.amountRupees || 0) * 100),
        paymentMethod: offlineForm.paymentMethod,
        referenceNumber: offlineForm.referenceNumber,
        evidenceNote: offlineForm.evidenceNote,
        verifyImmediately: offlineForm.verifyImmediately,
      })
      toast.success('Offline payment recorded')
      setOfflineTarget(null)
      setOfflineForm({ amountRupees: '', paymentMethod: 'neft', referenceNumber: '', evidenceNote: '', verifyImmediately: true })
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to record offline payment')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateServiceAgreement = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/saas/service-agreements', {
        ...serviceAgrForm,
        amountPaise: Math.round(Number(serviceAgrForm.amountRupees || 0) * 100),
      })
      toast.success('AMC / Service agreement created')
      setTab('amc')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create service agreement')
    } finally {
      setSaving(false)
    }
  }

  const handleEditServiceAgreement = async (e) => {
    e.preventDefault()
    if (!amcEditTarget) return
    setSaving(true)
    try {
      await api.patch(`/saas/service-agreements/${amcEditTarget._id}`, amcEditForm)
      toast.success('Service agreement updated')
      setAmcEditTarget(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update service agreement')
    } finally {
      setSaving(false)
    }
  }

  const handleGenerateServiceInvoice = async (saId) => {
    setSaving(true)
    try {
      const res = await api.post(`/saas/service-agreements/${saId}/generate-invoice`, {})
      toast.success(res.data?.reused ? `Existing invoice ${res.data?.data?.invoice?.invoiceNumber} linked` : `Invoice ${res.data?.data?.invoice?.invoiceNumber} generated`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to generate service invoice')
    } finally {
      setSaving(false)
    }
  }

  const handleRecordServicePayment = async (e) => {
    e.preventDefault()
    if (!amcPayTarget) return
    setSaving(true)
    try {
      await api.post(`/saas/service-agreements/${amcPayTarget._id}/record-payment`, {
        amountPaise: Math.round(Number(amcPayForm.amountRupees || 0) * 100),
        paymentMethod: amcPayForm.paymentMethod,
        referenceNumber: amcPayForm.referenceNumber,
        evidenceNote: amcPayForm.evidenceNote,
        verifyImmediately: amcPayForm.verifyImmediately,
      })
      toast.success('Service agreement payment recorded')
      setAmcPayTarget(null)
      setAmcPayForm({ amountRupees: '', paymentMethod: 'neft', referenceNumber: '', evidenceNote: '', verifyImmediately: false })
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to record service payment')
    } finally {
      setSaving(false)
    }
  }

  const handleVerifyServicePayment = async (saId, paymentId, action = 'verify') => {
    setSaving(true)
    try {
      await api.post(`/saas/service-agreements/${saId}/payments/${paymentId}/verify`, { action })
      toast.success(action === 'reject' ? 'Payment rejected' : 'Service payment verified')
      setAmcViewTarget(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Verification failed')
    } finally {
      setSaving(false)
    }
  }

  const handleRenewServiceAgreement = async (saId) => {
    setSaving(true)
    try {
      const res = await api.post(`/saas/service-agreements/${saId}/renew`, {})
      toast.success(`Renewed as ${res.data?.data?.serviceAgreement?.serviceAgreementNumber || 'new AMC'}`)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to renew service agreement')
    } finally {
      setSaving(false)
    }
  }

  const handleCancelServiceAgreement = async (e) => {
    e.preventDefault()
    if (!amcCancelTarget) return
    setSaving(true)
    try {
      await api.post(`/saas/service-agreements/${amcCancelTarget._id}/cancel`, { reason: amcCancelReason })
      toast.success('Service agreement cancelled')
      setAmcCancelTarget(null)
      setAmcCancelReason('')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel service agreement')
    } finally {
      setSaving(false)
    }
  }

  const handleRetryProvisioning = async (sessionId) => {
    setSaving(true)
    try {
      await api.post(`/saas/onboarding-sessions/${sessionId}/retry-provisioning`)
      toast.success('Hospital provisioning completed')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Provisioning retry failed')
    } finally {
      setSaving(false)
    }
  }

  // Hospital Admin actions (preserving verified Razorpay & AutoPay billing logic)
  const handleHospitalPayNow = async (invoiceId = '') => {
    setSaving(true)
    try {
      const res = await api.post('/saas/my-subscription/pay', { invoiceId })
      const order = res.data?.data
      if (order?.simulated) {
        await api.post('/saas/my-subscription/verify', { simulatedSaasPaymentId: order.saasPaymentId })
        toast.success(`Simulated SaaS payment completed (${order.invoiceNumber})`)
        await loadAll()
        return
      }
      if (!window.Razorpay) {
        const script = document.createElement('script')
        script.src = 'https://checkout.razorpay.com/v1/checkout.js'
        document.body.appendChild(script)
        await new Promise((r, rej) => {
          script.onload = r
          script.onerror = rej
        })
      }
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'DIGISKY — Careflow HMS',
        description: `Software License (${order.invoiceNumber})`,
        order_id: order.orderId,
        handler: async (resp) => {
          await api.post('/saas/my-subscription/verify', resp)
          toast.success('DIGISKY SaaS payment verified')
          await loadAll()
        },
      })
      rzp.open()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to start DIGISKY payment')
    } finally {
      setSaving(false)
    }
  }

  const handlePayAgreement = async (agreementId, installmentNumber = null, amountPaise = null) => {
    setSaving(true)
    try {
      const res = await api.post(`/saas/my-subscription/agreements/${agreementId}/pay`, {
        ...(installmentNumber !== null && installmentNumber !== undefined ? { installmentNumber } : {}),
        ...(amountPaise ? { amountPaise } : {}),
      })
      const order = res.data?.data
      if (order?.simulated) {
        await api.post('/saas/my-subscription/verify', { simulatedSaasPaymentId: order.saasPaymentId })
        toast.success(`Payment completed for ${order.agreementNumber}`)
        await loadAll()
        return
      }
      if (!window.Razorpay) {
        const script = document.createElement('script')
        script.src = 'https://checkout.razorpay.com/v1/checkout.js'
        document.body.appendChild(script)
        await new Promise((r, rej) => {
          script.onload = r
          script.onerror = rej
        })
      }
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'DIGISKY — Careflow HMS',
        description: order.installmentNumber
          ? `${order.agreementNumber} — Installment #${order.installmentNumber}`
          : `${order.agreementNumber} — Agreement Balance`,
        order_id: order.orderId,
        handler: async (resp) => {
          await api.post('/saas/my-subscription/verify', resp)
          toast.success('DIGISKY SaaS payment verified')
          await loadAll()
        },
      })
      rzp.open()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to start agreement payment')
    } finally {
      setSaving(false)
    }
  }

  const handlePayServiceAgreement = async (serviceAgreementId, amountPaise = null) => {
    setSaving(true)
    try {
      const res = await api.post(`/saas/my-subscription/service-agreements/${serviceAgreementId}/pay`, {
        ...(amountPaise ? { amountPaise } : {}),
      })
      const order = res.data?.data
      if (order?.simulated) {
        await api.post('/saas/my-subscription/verify', { simulatedSaasPaymentId: order.saasPaymentId })
        toast.success(`Payment completed for ${order.serviceAgreementNumber}`)
        await loadAll()
        return
      }
      if (!window.Razorpay) {
        const script = document.createElement('script')
        script.src = 'https://checkout.razorpay.com/v1/checkout.js'
        document.body.appendChild(script)
        await new Promise((r, rej) => {
          script.onload = r
          script.onerror = rej
        })
      }
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'DIGISKY — Careflow HMS',
        description: `${order.serviceAgreementNumber} — AMC / Hosting`,
        order_id: order.orderId,
        handler: async (resp) => {
          await api.post('/saas/my-subscription/verify', resp)
          toast.success('DIGISKY service payment verified')
          await loadAll()
        },
      })
      rzp.open()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to start service payment')
    } finally {
      setSaving(false)
    }
  }

  const handleRequestServiceRenewal = async (serviceAgreementId) => {
    setSaving(true)
    try {
      await api.post(`/saas/my-subscription/service-agreements/${serviceAgreementId}/renew-request`, {})
      toast.success('Renewal request sent to DIGISKY')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to submit renewal request')
    } finally {
      setSaving(false)
    }
  }

  const handleAuthorizeAutopay = async () => {
    setSaving(true)
    try {
      const res = await api.post('/saas/my-subscription/authorize-autopay')
      const data = res.data?.data
      if (!window.Razorpay) {
        const script = document.createElement('script')
        script.src = 'https://checkout.razorpay.com/v1/checkout.js'
        document.body.appendChild(script)
        await new Promise((r, rej) => {
          script.onload = r
          script.onerror = rej
        })
      }
      const rzp = new window.Razorpay({
        key: data.keyId,
        subscription_id: data.razorpaySubscriptionId,
        name: 'DIGISKY — Careflow HMS',
        description: 'Authorize Careflow HMS Auto-Renewal',
        handler: async (resp) => {
          await api.post('/saas/my-subscription/verify', resp)
          toast.success('AutoPay mandate authorized')
          await loadAll()
        },
      })
      rzp.open()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to authorize AutoPay')
    } finally {
      setSaving(false)
    }
  }

  const handleCancelSubscription = async () => {
    setConfirmCancel(false)
    setSaving(true)
    try {
      await api.post('/saas/my-subscription/cancel', { atPeriodEnd: true })
      toast.success('Auto-renewal cancelled; paid license remains active until period end.')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel auto-renewal')
    } finally {
      setSaving(false)
    }
  }

  const handleRequestUpgrade = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/saas/my-subscription/upgrade-request', upgradeForm)
      toast.success('Plan upgrade request submitted to DIGISKY')
      setUpgradeModalOpen(false)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to submit upgrade request')
    } finally {
      setSaving(false)
    }
  }

  const openInvoices = useMemo(
    () => (myData?.invoices || []).filter((i) => Number(i.balancePaise || 0) > 0),
    [myData]
  )
  const outstandingPaise = useMemo(
    () => openInvoices.reduce((sum, i) => sum + Number(i.balancePaise || 0), 0),
    [openInvoices]
  )
  const mySummary = useMemo(() => myData?.outstandingSummary || {
    outstandingInvoicesPaise: outstandingPaise,
    openInvoicesCount: openInvoices.length,
    agreementReceivablePaise: 0,
    upcomingInstallmentsPaise: 0,
    upcomingInstallmentsCount: 0,
    overdueInstallmentsPaise: 0,
    overdueInstallmentsCount: 0,
    amcHostingDuesPaise: 0,
    amcHostingDuesCount: 0,
    totalOutstandingPaise: outstandingPaise,
  }, [myData, openInvoices.length, outstandingPaise])
  const payableAgreements = useMemo(
    () => (myData?.agreements || []).filter((a) => !['draft', 'cancelled'].includes(a.status) && Number(a.balancePaise || 0) > 0),
    [myData]
  )
  const nextPayableInstallment = useMemo(() => {
    for (const agr of payableAgreements) {
      for (const inst of (agr.installments || [])) {
        const remainingPaise = Math.min(
          Number(agr.balancePaise || 0),
          Math.max(0, Number(inst.amountPaise || 0) - Number(inst.paidPaise || 0))
        )
        if (inst.status !== 'paid' && remainingPaise > 0) {
          return { agreement: agr, installment: inst, remainingPaise }
        }
      }
    }
    return null
  }, [payableAgreements])
  const billingCycleLabel = useMemo(() => {
    const cycle = myData?.subscription?.billingCycle
    if (!cycle) return 'Standard access'
    if (cycle === 'one_time' || myData?.entitlement?.isPerpetual) return 'One-Time Software Purchase'
    if (cycle === 'fixed_term') return 'Fixed-Term License'
    if (cycle === 'custom') return 'Custom Enterprise License'
    return `${cycle} cycle`
  }, [myData])

  return (
    <div className="saas-page">
      <div className="saas-header">
        <div className="saas-title-wrap">
          <span className="saas-eyebrow">{t('DIGISKY Commercial Licensing')}</span>
          <h1>
            <CreditCard size={20} color="#0f766e" />
            {t(isSuper ? 'Subscriptions & Billing' : 'My Subscription')}
          </h1>
          <p>
            {t(isSuper
              ? 'Manage Careflow HMS SaaS plans, hospital licenses, recurring revenue, and DIGISKY invoices independently from patient billing.'
              : 'View your Careflow HMS license validity, resource capacity, AutoPay mandate, and DIGISKY software invoices.')}
          </p>
        </div>
        <div className="saas-header-actions">
          {isSuper && overview?.gateway && (
            <span className={`saas-badge ${overview.gateway.configured ? 'success' : 'warning'}`}>
              {t('Gateway')}: {overview.gateway.mode.toUpperCase()} ({overview.gateway.configured ? overview.gateway.keyIdMasked : t('Unconfigured')})
            </span>
          )}
          <button type="button" className="saas-btn saas-btn-secondary" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} /> {t('Refresh')}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="saas-card saas-empty" role="status">
          {t('Loading subscription and licensing records...')}
        </div>
      ) : isSuper ? (
        <>
          {overview && (
            <div className="saas-kpi-grid">
              <div className="saas-kpi">
                <span className="saas-kpi-label">{t('Monthly Recurring Revenue')}</span>
                <strong className="saas-kpi-value">{formatInr(overview.metrics?.mrrPaise)}</strong>
                <span className="saas-kpi-sub">{t('Active & trial commitments')}</span>
              </div>
              <div className="saas-kpi">
                <span className="saas-kpi-label">{t('Annual Recurring Revenue')}</span>
                <strong className="saas-kpi-value">{formatInr(overview.metrics?.arrPaise)}</strong>
                <span className="saas-kpi-sub">{t('12-month annualized run rate')}</span>
              </div>
              <div className="saas-kpi">
                <span className="saas-kpi-label">{t('Active / Trialing')}</span>
                <strong className="saas-kpi-value">
                  {overview.metrics?.counts?.active || 0} / {overview.metrics?.counts?.trialing || 0}
                </strong>
                <span className="saas-kpi-sub">
                  {t('Past due')}: {overview.metrics?.counts?.past_due || 0} · {t('Expired')}: {overview.metrics?.counts?.expired || 0}
                </span>
              </div>
              <div className="saas-kpi">
                <span className="saas-kpi-label">{t('Collected Software Revenue')}</span>
                <strong className="saas-kpi-value">{formatInr(overview.metrics?.totalCollectedPaise)}</strong>
                <span className="saas-kpi-sub">
                  {t('Recurring')}: {formatInr(overview.metrics?.recurringCollectedPaise)} · {t('One-Time')}: {formatInr(overview.metrics?.oneTimeCollectedPaise)}
                </span>
              </div>
              <div className="saas-kpi">
                <span className="saas-kpi-label">{t('Outstanding & Receivables')}</span>
                <strong className="saas-kpi-value">{formatInr((overview.metrics?.outstandingBalancePaise || 0) + (overview.metrics?.installmentReceivablePaise || 0))}</strong>
                <span className="saas-kpi-sub">
                  {t('Invoices')}: {overview.metrics?.outstandingInvoicesCount || 0} · AMC: {formatInr(overview.metrics?.amcCollectedPaise)}
                </span>
              </div>
            </div>
          )}

          <div className="saas-tabs" role="tablist" aria-label={t('Super Admin SaaS billing sections')}>
            <button type="button" role="tab" aria-selected={tab === 'subscriptions'} className={`saas-tab ${tab === 'subscriptions' ? 'active' : ''}`} onClick={() => setTab('subscriptions')}>
              {t('Hospital Subscriptions')}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'plans'} className={`saas-tab ${tab === 'plans' ? 'active' : ''}`} onClick={() => setTab('plans')}>
              {t('Plans & Assignment')}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'deals'} className={`saas-tab ${tab === 'deals' ? 'active' : ''}`} onClick={() => setTab('deals')}>
              {t('Deals & Agreements')}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'amc'} className={`saas-tab ${tab === 'amc' ? 'active' : ''}`} onClick={() => setTab('amc')}>
              {t('AMC & Hosting')} ({overview?.serviceAgreements?.length || 0})
            </button>
            <button type="button" role="tab" aria-selected={tab === 'onboarding'} className={`saas-tab ${tab === 'onboarding' ? 'active' : ''}`} onClick={() => setTab('onboarding')}>
              {t('Onboarding')} ({overview?.onboardingSessions?.length || 0})
            </button>
            <button type="button" role="tab" aria-selected={tab === 'invoices'} className={`saas-tab ${tab === 'invoices' ? 'active' : ''}`} onClick={() => setTab('invoices')}>
              {t('Invoices & Refunds')}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'audit'} className={`saas-tab ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}>
              {t('Lifecycle History')}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'gateway'} className={`saas-tab ${tab === 'gateway' ? 'active' : ''}`} onClick={() => setTab('gateway')}>
              {t('Platform Gateway')}
            </button>
          </div>

          {tab === 'gateway' && overview && (
            <div className="saas-card">
              <div className="saas-card-header">
                <div>
                  <h2>{t('DIGISKY Platform Payment Gateway (Razorpay)')}</h2>
                  <p className="saas-subtext">{t('Used exclusively for Careflow HMS subscriptions, renewals, commercial invoices, and lifetime licenses. Patient payments never use this gateway.')}</p>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <StatusBadge value={overview.platformGateway?.enabled ? 'active' : 'cancelled'} />
                  <StatusBadge value={overview.platformGateway?.verificationStatus === 'verified' ? 'authorized' : 'pending'} />
                </div>
              </div>

              <div className="saas-section-box" style={{ marginBottom: 14 }}>
                <div className="saas-form-grid">
                  <div>
                    <div className="saas-subtext">{t('Platform Webhook URL (Read-Only)')}</div>
                    <code style={{ fontSize: 12.5, wordBreak: 'break-all' }}>{overview.platformGateway?.webhookUrl || '/api/v1/saas/webhook'}</code>
                  </div>
                  <div>
                    <div className="saas-subtext">{t('Required Webhook Events')}</div>
                    <div style={{ fontSize: 12.5, fontWeight: 600 }}>payment.captured, payment.failed, subscription.charged, subscription.halted, subscription.cancelled, refund.processed</div>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSavePlatformGateway} className="saas-form-grid">
                <div className="saas-field">
                  <label>{t('Gateway Status')}</label>
                  <select className="saas-select" value={platformGwForm.enabled ? 'enabled' : 'disabled'} onChange={(e) => setPlatformGwForm({ ...platformGwForm, enabled: e.target.value === 'enabled' })}>
                    <option value="enabled">{t('Enabled')}</option>
                    <option value="disabled">{t('Disabled')}</option>
                  </select>
                </div>
                <div className="saas-field">
                  <label>{t('Gateway Mode')}</label>
                  <select className="saas-select" value={platformGwForm.mode} onChange={(e) => setPlatformGwForm({ ...platformGwForm, mode: e.target.value })}>
                    <option value="test">{t('Test Mode (rzp_test_*)')}</option>
                    <option value="live" disabled={!overview.platformGateway?.liveAllowed}>{t('Live Mode (rzp_live_*)')}</option>
                  </select>
                  {!overview.platformGateway?.liveAllowed && (
                    <span className="saas-subtext">{t('Live Mode is locked in development/staging until production authorization is enabled.')}</span>
                  )}
                </div>

                <div className="saas-field">
                  <label>{t('Test Key ID')} {overview.platformGateway?.testCredentials?.configured ? `(${overview.platformGateway.testCredentials.keyIdMasked})` : ''}</label>
                  <input type="text" className="saas-input" placeholder="rzp_test_..." value={platformGwForm.testKeyId} onChange={(e) => setPlatformGwForm({ ...platformGwForm, testKeyId: e.target.value })} />
                </div>
                <div className="saas-field">
                  <label>{t('Test Key Secret')} {overview.platformGateway?.testCredentials?.hasKeySecret ? `(${t('Configured')})` : ''}</label>
                  <input type="password" className="saas-input" autoComplete="new-password" placeholder={t('Leave blank to keep existing secret')} value={platformGwForm.testKeySecret} onChange={(e) => setPlatformGwForm({ ...platformGwForm, testKeySecret: e.target.value })} />
                </div>
                <div className="saas-field">
                  <label>{t('Test Webhook Secret')} {overview.platformGateway?.testCredentials?.hasWebhookSecret ? `(${t('Configured')})` : ''}</label>
                  <input type="password" className="saas-input" autoComplete="new-password" placeholder={t('Leave blank to keep existing webhook secret')} value={platformGwForm.testWebhookSecret} onChange={(e) => setPlatformGwForm({ ...platformGwForm, testWebhookSecret: e.target.value })} />
                </div>

                <div className="saas-field">
                  <label>{t('Live Key ID')} {overview.platformGateway?.liveCredentials?.configured ? `(${overview.platformGateway.liveCredentials.keyIdMasked})` : ''}</label>
                  <input type="text" className="saas-input" placeholder="rzp_live_..." value={platformGwForm.liveKeyId} onChange={(e) => setPlatformGwForm({ ...platformGwForm, liveKeyId: e.target.value })} />
                </div>
                <div className="saas-field">
                  <label>{t('Live Key Secret')} {overview.platformGateway?.liveCredentials?.hasKeySecret ? `(${t('Configured')})` : ''}</label>
                  <input type="password" className="saas-input" autoComplete="new-password" placeholder={t('Leave blank to keep existing live secret')} value={platformGwForm.liveKeySecret} onChange={(e) => setPlatformGwForm({ ...platformGwForm, liveKeySecret: e.target.value })} />
                </div>
                <div className="saas-field">
                  <label>{t('Live Webhook Secret')} {overview.platformGateway?.liveCredentials?.hasWebhookSecret ? `(${t('Configured')})` : ''}</label>
                  <input type="password" className="saas-input" autoComplete="new-password" placeholder={t('Leave blank to keep existing live webhook secret')} value={platformGwForm.liveWebhookSecret} onChange={(e) => setPlatformGwForm({ ...platformGwForm, liveWebhookSecret: e.target.value })} />
                </div>

                <div className="saas-field" style={{ gridColumn: '1 / -1' }}>
                  <label className="saas-checkbox-item">
                    <input type="checkbox" checked={platformGwForm.liveApproved} onChange={(e) => setPlatformGwForm({ ...platformGwForm, liveApproved: e.target.checked })} />
                    <span>{t('Super Admin explicit approval for DIGISKY Live Mode')}</span>
                  </label>
                </div>

                <div className="saas-form-actions" style={{ gridColumn: '1 / -1' }}>
                  <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{saving ? t('Saving...') : t('Save Platform Gateway')}</button>
                  <button type="button" className="saas-btn saas-btn-secondary" disabled={testingPlatformGw} onClick={handleTestPlatformGateway}>
                    <ShieldCheck size={14} /> {testingPlatformGw ? t('Verifying...') : t('Test Connection')}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'subscriptions' && overview && (
            <div className="saas-card">
              <div className="saas-card-header">
                <h2>{t('Hospital Licenses')} ({filteredSubscriptions.length})</h2>
                <div className="saas-toolbar">
                  <div className="saas-search-wrap">
                    <Search size={14} />
                    <input
                      type="search"
                      className="saas-input saas-search-input"
                      placeholder={t('Search hospital, code, or SUB ID...')}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                  <select className="saas-select" style={{ width: 'auto' }} aria-label={t('Filter by status')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                    <option value="all">{t('All Statuses')}</option>
                    <option value="active">{t('Active')}</option>
                    <option value="trialing">{t('Trialing')}</option>
                    <option value="past_due">{t('Past Due')}</option>
                    <option value="grace_period">{t('Grace Period')}</option>
                    <option value="expired">{t('Expired')}</option>
                    <option value="cancelled">{t('Cancelled')}</option>
                  </select>
                </div>
              </div>

              <div className="saas-table-wrap">
                <table className="saas-table">
                  <thead>
                    <tr>
                      <th>{t('Subscription')}</th>
                      <th>{t('Hospital')}</th>
                      <th>{t('Plan & Cycle')}</th>
                      <th>{t('License Status')}</th>
                      <th>{t('AutoPay Mandate')}</th>
                      <th>{t('Renewal Date')}</th>
                      <th>{t('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSubscriptions.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="saas-empty">{t('No matching hospital subscriptions found.')}</td>
                      </tr>
                    ) : (
                      filteredSubscriptions.map((s) => (
                        <tr key={s._id}>
                          <td>
                            <strong>{s.subscriptionId}</strong>
                            {s.customPricing?.discountPercent > 0 && (
                              <span className="saas-subtext">{s.customPricing.discountPercent}% {t('hospital discount')}</span>
                            )}
                          </td>
                          <td>
                            <strong>{s.hospital?.name}</strong>
                            <span className="saas-subtext">{s.hospital?.code}</span>
                          </td>
                          <td>
                            {s.plan?.name}
                            <span className="saas-subtext">{t(s.billingCycle)}</span>
                          </td>
                          <td><StatusBadge value={s.status} /></td>
                          <td><StatusBadge value={s.mandateStatus || 'none'} /></td>
                          <td>
                            {formatDate(s.nextRenewalAt || s.currentPeriodEnd)}
                            {s.trialStartAt && (
                              <span className="saas-subtext">{t('Trial Start')}: {formatDate(s.trialStartAt)}</span>
                            )}
                            {s.trialEndAt && (
                              <span className="saas-subtext">{t('Trial Expiry')}: {formatDate(s.trialEndAt)}</span>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="saas-btn saas-btn-secondary saas-btn-sm"
                              onClick={() => {
                                const effectiveMods = s.enabledModulesOverride?.length
                                  ? s.enabledModulesOverride
                                  : (s.planSnapshot?.enabledModules?.length ? s.planSnapshot.enabledModules : (s.plan?.enabledModules || []))
                                setManagingSub({
                                  ...s,
                                  discountPercent: s.customPricing?.discountPercent || 0,
                                  customPricingEnabled: Boolean(s.customPricing?.enabled),
                                  currentPeriodEndDate: s.currentPeriodEnd ? new Date(s.currentPeriodEnd).toISOString().slice(0, 10) : '',
                                  graceEndsAtDate: s.graceEndsAt ? new Date(s.graceEndsAt).toISOString().slice(0, 10) : '',
                                  enabledModulesOverride: [...effectiveMods],
                                  initialModulesSorted: [...effectiveMods].sort(),
                                  entitlementReason: '',
                                })
                              }}
                            >
                              <SlidersHorizontal size={13} /> {t('Manage')}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'plans' && overview && (
            <div className="saas-grid-2">
              <div className="saas-card">
                <div className="saas-card-header">
                  <h3><Plus size={15} /> {t('Create Subscription / License Plan')}</h3>
                  <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPreviewModalOpen(true)}>
                    {t('Preview Public Pricing')}
                  </button>
                </div>
                <form onSubmit={handleCreatePlan} className="saas-form-grid">
                  <div className="saas-field">
                    <label htmlFor="plan-code">{t('Plan Code')}</label>
                    <input id="plan-code" className="saas-input" required placeholder="GROWTH_2026" value={planForm.planCode} onChange={(e) => setPlanForm({ ...planForm, planCode: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-name">{t('Plan Name')}</label>
                    <input id="plan-name" className="saas-input" required placeholder="Careflow Growth" value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-model">{t('Licensing Model')}</label>
                    <select id="plan-model" className="saas-select" value={planForm.licensingModel} onChange={(e) => setPlanForm({ ...planForm, licensingModel: e.target.value })}>
                      <option value="subscription">{t('Monthly / Yearly Subscription')}</option>
                      <option value="lifetime_perpetual">{t('Lifetime / Perpetual License')}</option>
                      <option value="fixed_term">{t('Fixed-Term License')}</option>
                      <option value="custom_enterprise">{t('Custom Enterprise')}</option>
                    </select>
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-pub-status">{t('Public Visibility')}</label>
                    <select id="plan-pub-status" className="saas-select" value={planForm.publicationStatus} onChange={(e) => setPlanForm({ ...planForm, publicationStatus: e.target.value })}>
                      <option value="draft">{t('Draft (Private)')}</option>
                      <option value="published">{t('Published (Live on Homepage)')}</option>
                      <option value="archived">{t('Archived')}</option>
                    </select>
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-monthly">{t('Monthly Fee (INR)')}</label>
                    <input id="plan-monthly" type="number" min={0} className="saas-input" value={planForm.monthlyRupees} onChange={(e) => setPlanForm({ ...planForm, monthlyRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-quarterly">{t('Quarterly Fee (INR)')}</label>
                    <input id="plan-quarterly" type="number" min={0} className="saas-input" value={planForm.quarterlyRupees || 0} onChange={(e) => setPlanForm({ ...planForm, quarterlyRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-yearly">{t('Yearly Fee (INR)')}</label>
                    <input id="plan-yearly" type="number" min={0} className="saas-input" value={planForm.yearlyRupees} onChange={(e) => setPlanForm({ ...planForm, yearlyRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-onetime">{t('One-Time License Fee (INR)')}</label>
                    <input id="plan-onetime" type="number" min={0} className="saas-input" value={planForm.oneTimeRupees} onChange={(e) => setPlanForm({ ...planForm, oneTimeRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-setup">{t('Setup Fee (INR)')}</label>
                    <input id="plan-setup" type="number" min={0} className="saas-input" value={planForm.setupFeeRupees} onChange={(e) => setPlanForm({ ...planForm, setupFeeRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-gst">{t('GST (%)')}</label>
                    <input id="plan-gst" type="number" min={0} max={28} className="saas-input" value={planForm.gstRatePercent} onChange={(e) => setPlanForm({ ...planForm, gstRatePercent: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-amc">{t('Optional Annual AMC (INR)')}</label>
                    <input id="plan-amc" type="number" min={0} className="saas-input" value={planForm.annualAmcRupees} onChange={(e) => setPlanForm({ ...planForm, annualAmcRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-doctors">{t('Max Doctors')}</label>
                    <input id="plan-doctors" type="number" min={1} className="saas-input" value={planForm.maxDoctors} onChange={(e) => setPlanForm({ ...planForm, maxDoctors: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-users">{t('Max Staff Users')}</label>
                    <input id="plan-users" type="number" min={1} className="saas-input" value={planForm.maxUsers} onChange={(e) => setPlanForm({ ...planForm, maxUsers: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-beds">{t('Max Beds (0 = Unlimited)')}</label>
                    <input id="plan-beds" type="number" min={0} className="saas-input" value={planForm.maxBeds} onChange={(e) => setPlanForm({ ...planForm, maxBeds: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label htmlFor="plan-storage">{t('Cloud Storage (GB, 0 = Unlimited)')}</label>
                    <input id="plan-storage" type="number" min={0} className="saas-input" value={planForm.maxStorageGb} onChange={(e) => setPlanForm({ ...planForm, maxStorageGb: e.target.value })} />
                  </div>
                  {planForm.licensingModel !== 'lifetime_perpetual' && (
                    <div className="saas-section-box">
                      <h4>{t('Free Trial Settings')}</h4>
                      <div className="saas-form-grid">
                        <div className="saas-field">
                          <label className="saas-checkbox-label" style={{ marginTop: 6 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(planForm.freeTrialEnabled)}
                              onChange={(e) => setPlanForm({ ...planForm, freeTrialEnabled: e.target.checked })}
                            />
                            <span>{t('Enable Free Trial')}</span>
                          </label>
                          <span className="saas-field-hint">{t('Applies only to new trials; existing hospital subscriptions and contracts remain unchanged.')}</span>
                        </div>
                        {planForm.freeTrialEnabled ? (
                          <div className="saas-field">
                            <label htmlFor="plan-trial">{t('Free Trial (Days)')}</label>
                            <input id="plan-trial" type="number" min={1} max={365} className="saas-input" value={planForm.trialDays} onChange={(e) => setPlanForm({ ...planForm, trialDays: e.target.value })} />
                          </div>
                        ) : (
                          <div className="saas-field">
                            <span className="saas-field-hint" style={{ marginTop: 8 }}>{t('No free trial; new subscriptions start with immediate payment.')}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="saas-section-box">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <h4>{t('Included Modules')} ({Array.isArray(planForm.enabledModules) ? planForm.enabledModules.length : 0})</h4>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPlanForm({ ...planForm, enabledModules: [...BASIC_PRESET_MODULES] })}>Basic</button>
                        <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPlanForm({ ...planForm, enabledModules: [...PRO_PRESET_MODULES] })}>Pro</button>
                        <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPlanForm({ ...planForm, enabledModules: [...ALL_PRESET_MODULES] })}>{t('All')}</button>
                      </div>
                    </div>
                    <div className="saas-module-grid">
                      {HMS_MODULE_CATALOG.map((m) => {
                        const checked = Array.isArray(planForm.enabledModules) && planForm.enabledModules.includes(m.key)
                        return (
                          <label key={m.key} className="saas-module-item">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const cur = Array.isArray(planForm.enabledModules) ? planForm.enabledModules : []
                                setPlanForm({
                                  ...planForm,
                                  enabledModules: e.target.checked ? [...new Set([...cur, m.key])] : cur.filter((x) => x !== m.key),
                                })
                              }}
                            />
                            <span>{t(m.label)}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                  <div className="saas-checkbox-row">
                    <label className="saas-checkbox-label">
                      <input type="checkbox" checked={planForm.allowDirectPurchase} onChange={(e) => setPlanForm({ ...planForm, allowDirectPurchase: e.target.checked })} />
                      <span>{t('Allow Self-Service Purchase')}</span>
                    </label>
                    <label className="saas-checkbox-label">
                      <input type="checkbox" checked={planForm.isRecommended} onChange={(e) => setPlanForm({ ...planForm, isRecommended: e.target.checked })} />
                      <span>{t('Recommended / Featured')}</span>
                    </label>
                  </div>
                  <div className="saas-form-actions">
                    <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>
                      {t(saving ? 'Saving Plan...' : 'Create Plan')}
                    </button>
                  </div>
                </form>
              </div>

              <div className="saas-card">
                <div className="saas-card-header">
                  <h3>{t('Assign Plan / License to Hospital')}</h3>
                  <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setManualModalOpen(true)}>
                    <Plus size={13} /> {t('Manual Hospital Onboard')}
                  </button>
                </div>
                <form onSubmit={handleAssignSubscription} className="saas-form-grid">
                  <div className="saas-field full">
                    <label htmlFor="assign-hosp">{t('Hospital')}</label>
                    <select id="assign-hosp" required className="saas-select" value={assignForm.hospitalId} onChange={(e) => setAssignForm({ ...assignForm, hospitalId: e.target.value })}>
                      <option value="">{t('Select hospital')}</option>
                      {hospitals.map((h) => (
                        <option key={h._id} value={h._id}>{h.name} ({h.code})</option>
                      ))}
                    </select>
                  </div>
                  <div className="saas-field full">
                    <label htmlFor="assign-plan">{t('Subscription Plan')}</label>
                    <select id="assign-plan" required className="saas-select" value={assignForm.planId} onChange={(e) => setAssignForm({ ...assignForm, planId: e.target.value })}>
                      <option value="">{t('Select plan')}</option>
                      {(overview.plans || []).map((p) => (
                        <option key={p._id} value={p._id}>{p.name} ({p.planCode}) — {formatInr(p.billingCycles?.monthlyPaise)}/{t('mo')}</option>
                      ))}
                    </select>
                  </div>
                  <div className="saas-field">
                    <label htmlFor="assign-license-type">{t('License Type')}</label>
                    <select id="assign-license-type" className="saas-select" value={assignForm.licenseType} onChange={(e) => setAssignForm({ ...assignForm, licenseType: e.target.value })}>
                      <option value="subscription">{t('Recurring Subscription')}</option>
                      <option value="lifetime_perpetual">{t('Lifetime / Perpetual License')}</option>
                      <option value="fixed_term">{t('Fixed-Term Custom License')}</option>
                      <option value="custom_enterprise">{t('Custom Enterprise Agreement')}</option>
                    </select>
                  </div>
                  <div className="saas-field">
                    <label htmlFor="assign-cycle">{t('Billing Cycle')}</label>
                    <select id="assign-cycle" className="saas-select" value={assignForm.billingCycle} onChange={(e) => setAssignForm({ ...assignForm, billingCycle: e.target.value })}>
                      <option value="monthly">{t('Monthly')}</option>
                      <option value="quarterly">{t('Quarterly (3 Months)')}</option>
                      <option value="yearly">{t('Yearly')}</option>
                      <option value="one_time">{t('One-Time Purchase')}</option>
                      <option value="fixed_term">{t('Fixed Term')}</option>
                    </select>
                  </div>
                  <div className="saas-field">
                    <label htmlFor="assign-disc">{t('Hospital Discount (%)')}</label>
                    <input id="assign-disc" type="number" min={0} max={100} className="saas-input" value={assignForm.discountPercent} onChange={(e) => setAssignForm({ ...assignForm, discountPercent: e.target.value })} />
                  </div>
                  {assignForm.licenseType === 'fixed_term' && (
                    <div className="saas-field">
                      <label htmlFor="assign-exp">{t('Fixed-Term Expiry Date')}</label>
                      <input id="assign-exp" type="date" className="saas-input" value={assignForm.expiryDate} onChange={(e) => setAssignForm({ ...assignForm, expiryDate: e.target.value })} />
                    </div>
                  )}
                  <div className="saas-checkbox-row">
                    <label className="saas-checkbox-label">
                      <input type="checkbox" checked={assignForm.startWithTrial} onChange={(e) => setAssignForm({ ...assignForm, startWithTrial: e.target.checked })} />
                      <span>{t('Start with Free Trial')}</span>
                    </label>
                    <label className="saas-checkbox-label">
                      <input type="checkbox" checked={assignForm.includeSetupFee} onChange={(e) => setAssignForm({ ...assignForm, includeSetupFee: e.target.checked })} />
                      <span>{t('Include Setup Fee')}</span>
                    </label>
                  </div>
                  <div className="saas-form-actions">
                    <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>
                      {t(saving ? 'Assigning...' : 'Assign Subscription')}
                    </button>
                  </div>
                </form>

                <hr style={{ border: 'none', borderTop: '1px solid #e2e8f0', margin: '18px 0' }} />
                <h3 style={{ margin: '0 0 10px', fontSize: 14 }}>{t('Configured Plans')} ({(overview.plans || []).length})</h3>
                <div className="saas-table-wrap">
                  <table className="saas-table">
                    <thead>
                      <tr>
                        <th>{t('Plan & Type')}</th>
                        <th>{t('Pricing & Setup')}</th>
                        <th>{t('Status')}</th>
                        <th>{t('Modules & Limits')}</th>
                        <th>{t('Actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(overview.plans || []).map((p) => {
                        const isLife = p.licensingModel === 'lifetime_perpetual'
                        const storageGb = p.limits?.maxStorageBytes ? Math.round((p.limits.maxStorageBytes / (1024 * 1024 * 1024)) * 10) / 10 : 0
                        return (
                          <tr key={p._id}>
                            <td>
                              <strong>{p.name}</strong>
                              {p.isRecommended && <span className="saas-badge active" style={{ marginLeft: 6 }}>{t('Recommended')}</span>}
                              <span className="saas-subtext">{p.planCode} · {t((p.licensingModel || 'subscription').replace(/_/g, ' '))}</span>
                            </td>
                            <td>
                              {isLife ? (
                                <span>{t('One-Time')}: {formatInr(p.oneTimePaise)}</span>
                              ) : (
                                <span>{formatInr(p.billingCycles?.monthlyPaise)} / {formatInr(p.billingCycles?.quarterlyPaise)} / {formatInr(p.billingCycles?.yearlyPaise)}</span>
                              )}
                              <span className="saas-subtext">
                                {t('Setup')}: {formatInr(p.setupFeePaise)} · GST {p.gstRatePercent ?? 18}%
                                {!isLife && ` · ${Number(p.trialDays || 0) > 0 ? `${p.trialDays}d ${t('Free Trial')}` : t('No free trial')}`}
                              </span>
                            </td>
                            <td>
                              <span className={`saas-badge ${p.publicationStatus === 'published' ? 'active' : 'pending'}`}>
                                {t(p.publicationStatus || 'draft')}
                              </span>
                            </td>
                            <td>
                              <span>{(p.enabledModules || []).length} {t('modules')}</span>
                              <span className="saas-subtext">
                                {p.limits?.maxDoctors ?? 10} {t('docs')} · {p.limits?.maxUsers ?? 25} {t('staff')} · {p.limits?.maxBeds > 0 ? `${p.limits.maxBeds} ${t('beds')}` : t('Unlimited beds')} · {storageGb > 0 ? `${storageGb} GB` : t('Unlimited')}
                              </span>
                            </td>
                            <td>
                              <div className="saas-actions-row">
                                <button
                                  type="button"
                                  className="saas-btn saas-btn-secondary saas-btn-sm"
                                  onClick={() =>
                                    setEditingPlan({
                                      ...p,
                                      monthlyRupees: (p.billingCycles?.monthlyPaise || 0) / 100,
                                      quarterlyRupees: (p.billingCycles?.quarterlyPaise || 0) / 100,
                                      yearlyRupees: (p.billingCycles?.yearlyPaise || 0) / 100,
                                      oneTimeRupees: (p.oneTimePaise || 0) / 100,
                                      setupFeeRupees: (p.setupFeePaise || 0) / 100,
                                      freeTrialEnabled: p.licensingModel !== 'lifetime_perpetual' && Number(p.trialDays ?? 0) > 0,
                                      trialDays: Number(p.trialDays ?? 0) > 0 ? Number(p.trialDays) : 7,
                                      maxDoctors: p.limits?.maxDoctors ?? 10,
                                      maxUsers: p.limits?.maxUsers ?? 25,
                                      maxBeds: p.limits?.maxBeds ?? 50,
                                      maxStorageGb: p.limits?.maxStorageBytes ? Math.round((p.limits.maxStorageBytes / (1024 * 1024 * 1024)) * 10) / 10 : 0,
                                      enabledModules: Array.isArray(p.enabledModules) ? [...p.enabledModules] : [],
                                    })
                                  }
                                >
                                  <Edit3 size={12} /> {t('Edit')}
                                </button>
                                <button
                                  type="button"
                                  className={`saas-btn saas-btn-sm ${p.publicationStatus === 'published' ? 'saas-btn-secondary' : 'saas-btn-primary'}`}
                                  disabled={saving}
                                  onClick={() => handleTogglePlanPublication(p)}
                                >
                                  {t(p.publicationStatus === 'published' ? 'Unpublish' : 'Publish')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'deals' && overview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div className="saas-grid-2">
                <div className="saas-card">
                  <div className="saas-card-header">
                    <h3>{t(editingQuotationId ? 'Edit Draft Quotation' : 'Create Custom Commercial Quotation')}</h3>
                    {editingQuotationId && (
                      <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setEditingQuotationId(null)}>
                        {t('Cancel Edit')}
                      </button>
                    )}
                  </div>
                  <form onSubmit={(e) => { e.preventDefault(); void handleSaveQuotation(false) }} className="saas-form-grid" autoComplete="off">
                    <div className="saas-form-section-title">{t('1. Customer Information')}</div>
                    <div className="saas-field full">
                      <label htmlFor="quo-hosp">{t('Existing Hospital (Optional)')}</label>
                      <select
                        id="quo-hosp"
                        className="saas-select"
                        value={quotationForm.hospitalId}
                        onChange={(e) => {
                          const hId = e.target.value
                          const h = hospitals.find((item) => item._id === hId)
                          setQuotationForm({
                            ...quotationForm,
                            hospitalId: hId,
                            ...(h ? { hospitalName: h.name || '', email: h.email || '', phone: h.phone || '', address: h.address || '' } : {}),
                          })
                        }}
                      >
                        <option value="">{t('Prospect / New Hospital')}</option>
                        {hospitals.map((h) => <option key={h._id} value={h._id}>{h.name} ({h.code})</option>)}
                      </select>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-name">{t('Registered Hospital Name *')}</label>
                      <input id="quo-name" name="quotation_hospital_name" autoComplete="off" className="saas-input" required placeholder={t('e.g. City Care Hospital')} value={quotationForm.hospitalName} onChange={(e) => setQuotationForm({ ...quotationForm, hospitalName: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-contact">{t('Contact Person')}</label>
                      <input id="quo-contact" name="quotation_contact_name" autoComplete="off" className="saas-input" value={quotationForm.contactName} onChange={(e) => setQuotationForm({ ...quotationForm, contactName: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-email">{t('Customer Email')}</label>
                      <input id="quo-email" name="quotation_customer_email" autoComplete="off" type="email" className="saas-input" value={quotationForm.email} onChange={(e) => setQuotationForm({ ...quotationForm, email: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-phone">{t('Mobile Number')}</label>
                      <input id="quo-phone" name="quotation_customer_phone" autoComplete="off" className="saas-input" value={quotationForm.phone} onChange={(e) => setQuotationForm({ ...quotationForm, phone: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-addr">{t('Billing Address')}</label>
                      <input id="quo-addr" name="quotation_billing_address" autoComplete="off" className="saas-input" value={quotationForm.address} onChange={(e) => setQuotationForm({ ...quotationForm, address: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-gstin">{t('Customer GSTIN (Optional)')}</label>
                      <input id="quo-gstin" name="quotation_customer_gstin" autoComplete="off" className="saas-input" value={quotationForm.gstin} onChange={(e) => setQuotationForm({ ...quotationForm, gstin: e.target.value })} />
                    </div>

                    <div className="saas-form-section-title">{t('2. Commercial Configuration')}</div>
                    <div className="saas-field">
                      <label htmlFor="quo-model">{t('Licensing Model')}</label>
                      <select id="quo-model" className="saas-select" value={quotationForm.licensingModel} onChange={(e) => setQuotationForm({ ...quotationForm, licensingModel: e.target.value })}>
                        <option value="lifetime_perpetual">{t('Lifetime / Perpetual License')}</option>
                        <option value="custom_enterprise">{t('Custom Enterprise Agreement')}</option>
                        <option value="fixed_term">{t('Fixed-Term License')}</option>
                        <option value="yearly_subscription">{t('Yearly Subscription')}</option>
                        <option value="monthly_subscription">{t('Monthly Subscription')}</option>
                      </select>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-sw">{t('Software Purchase / License Fee (INR)')}</label>
                      <input id="quo-sw" type="number" min={0} className="saas-input" value={quotationForm.softwareRupees} onChange={(e) => setQuotationForm({ ...quotationForm, softwareRupees: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-setup">{t('Setup Fee (INR)')}</label>
                      <input id="quo-setup" type="number" min={0} className="saas-input" value={quotationForm.setupFeeRupees} onChange={(e) => setQuotationForm({ ...quotationForm, setupFeeRupees: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-impl">{t('Implementation Fee (INR)')}</label>
                      <input id="quo-impl" type="number" min={0} className="saas-input" value={quotationForm.implementationFeeRupees} onChange={(e) => setQuotationForm({ ...quotationForm, implementationFeeRupees: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-disc-type">{t('Discount Type')}</label>
                      <select id="quo-disc-type" className="saas-select" value={quotationForm.discountType} onChange={(e) => setQuotationForm({ ...quotationForm, discountType: e.target.value })}>
                        <option value="flat">{t('Flat Amount (INR)')}</option>
                        <option value="percent">{t('Percentage (%)')}</option>
                      </select>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-disc-val">{t('Discount')} ({quotationForm.discountType === 'percent' ? '%' : 'INR'})</label>
                      <input id="quo-disc-val" type="number" min={0} className="saas-input" value={quotationForm.discountValue} onChange={(e) => setQuotationForm({ ...quotationForm, discountValue: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-gst">{t('GST Rate (%)')}</label>
                      <input id="quo-gst" type="number" min={0} max={28} disabled={!quotationForm.taxEnabled} className="saas-input" value={quotationForm.gstRatePercent} onChange={(e) => setQuotationForm({ ...quotationForm, gstRatePercent: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-adv">{t('Advance Required (INR)')}</label>
                      <input id="quo-adv" type="number" min={0} className="saas-input" value={quotationForm.advanceRequiredRupees} onChange={(e) => setQuotationForm({ ...quotationForm, advanceRequiredRupees: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-valid">{t('Valid Until')}</label>
                      <input id="quo-valid" type="date" className="saas-input" value={quotationForm.validUntil} onChange={(e) => setQuotationForm({ ...quotationForm, validUntil: e.target.value })} />
                    </div>
                    <div className="saas-checkbox-row">
                      <label className="saas-checkbox-label">
                        <input type="checkbox" checked={quotationForm.taxEnabled} onChange={(e) => setQuotationForm({ ...quotationForm, taxEnabled: e.target.checked })} />
                        <span>{t('Apply GST Tax')}</span>
                      </label>
                      <button
                        type="button"
                        className="saas-btn saas-btn-secondary saas-btn-sm"
                        onClick={() => setQuotationForm({ ...quotationForm, additionalCharges: [...(quotationForm.additionalCharges || []), { description: '', amountRupees: 0 }] })}
                      >
                        <Plus size={12} /> {t('Add Charge Line')}
                      </button>
                      <button
                        type="button"
                        className="saas-btn saas-btn-secondary saas-btn-sm"
                        onClick={() => setQuotationForm({ ...quotationForm, installmentPlan: [...(quotationForm.installmentPlan || []), { label: `${t('Installment')} ${(quotationForm.installmentPlan?.length || 0) + 1}`, dueDate: '', amountRupees: 0 }] })}
                      >
                        <Plus size={12} /> {t('Add Installment')}
                      </button>
                    </div>
                    {(quotationForm.additionalCharges || []).map((c, idx) => (
                      <div key={`chg-${idx}`} className="saas-inline-item-row">
                        <input className="saas-input" placeholder={t('Additional charge description')} value={c.description} onChange={(e) => {
                          const next = [...quotationForm.additionalCharges]
                          next[idx] = { ...next[idx], description: e.target.value }
                          setQuotationForm({ ...quotationForm, additionalCharges: next })
                        }} />
                        <input type="number" min={0} className="saas-input" placeholder="INR" value={c.amountRupees} onChange={(e) => {
                          const next = [...quotationForm.additionalCharges]
                          next[idx] = { ...next[idx], amountRupees: e.target.value }
                          setQuotationForm({ ...quotationForm, additionalCharges: next })
                        }} />
                        <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setQuotationForm({ ...quotationForm, additionalCharges: quotationForm.additionalCharges.filter((_, i) => i !== idx) })}>
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    {(quotationForm.installmentPlan || []).map((inst, idx) => (
                      <div key={`inst-${idx}`} className="saas-inline-item-row">
                        <input className="saas-input" placeholder={t('Installment label')} value={inst.label} onChange={(e) => {
                          const next = [...quotationForm.installmentPlan]
                          next[idx] = { ...next[idx], label: e.target.value }
                          setQuotationForm({ ...quotationForm, installmentPlan: next })
                        }} />
                        <input type="number" min={0} className="saas-input" placeholder="INR" value={inst.amountRupees} onChange={(e) => {
                          const next = [...quotationForm.installmentPlan]
                          next[idx] = { ...next[idx], amountRupees: e.target.value }
                          setQuotationForm({ ...quotationForm, installmentPlan: next })
                        }} />
                        <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setQuotationForm({ ...quotationForm, installmentPlan: quotationForm.installmentPlan.filter((_, i) => i !== idx) })}>
                          <X size={12} />
                        </button>
                      </div>
                    ))}

                    <div className="saas-form-section-title">{t('3. License & Service Configuration')}</div>
                    <div className="saas-field">
                      <label htmlFor="quo-docs">{t('Max Doctors')}</label>
                      <input id="quo-docs" type="number" min={1} className="saas-input" value={quotationForm.maxDoctors} onChange={(e) => setQuotationForm({ ...quotationForm, maxDoctors: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-users">{t('Max Staff Users')}</label>
                      <input id="quo-users" type="number" min={1} className="saas-input" value={quotationForm.maxUsers} onChange={(e) => setQuotationForm({ ...quotationForm, maxUsers: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-beds">{t('Max Beds')}</label>
                      <input id="quo-beds" type="number" min={0} className="saas-input" value={quotationForm.maxBeds} onChange={(e) => setQuotationForm({ ...quotationForm, maxBeds: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-storage">{t('Cloud Storage (GB)')}</label>
                      <input id="quo-storage" type="number" min={0} step="0.5" className="saas-input" value={quotationForm.maxStorageGb} onChange={(e) => setQuotationForm({ ...quotationForm, maxStorageGb: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-start">{t('License Effective Date')}</label>
                      <input id="quo-start" type="date" className="saas-input" value={quotationForm.licenseStartDate} onChange={(e) => setQuotationForm({ ...quotationForm, licenseStartDate: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-exp">{t('License Expiry (Fixed-Term)')}</label>
                      <input id="quo-exp" type="date" className="saas-input" value={quotationForm.licenseExpiryDate} onChange={(e) => setQuotationForm({ ...quotationForm, licenseExpiryDate: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-hosting">{t('Hosting Responsibility')}</label>
                      <select id="quo-hosting" className="saas-select" value={quotationForm.hostingResponsibility} onChange={(e) => setQuotationForm({ ...quotationForm, hostingResponsibility: e.target.value })}>
                        <option value="digisky_managed">{t('DIGISKY Managed Cloud')}</option>
                        <option value="hospital_self_hosted">{t('Hospital Self-Hosted')}</option>
                        <option value="hybrid">{t('Hybrid Deployment')}</option>
                      </select>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-supp">{t('Support Duration (Months)')}</label>
                      <input id="quo-supp" type="number" min={0} className="saas-input" value={quotationForm.supportDurationMonths} onChange={(e) => setQuotationForm({ ...quotationForm, supportDurationMonths: e.target.value })} />
                    </div>
                    <div className="saas-checkbox-row">
                      <label className="saas-checkbox-label">
                        <input type="checkbox" checked={quotationForm.amcApplicable} onChange={(e) => setQuotationForm({ ...quotationForm, amcApplicable: e.target.checked })} />
                        <span>{t('AMC Applicable')}</span>
                      </label>
                    </div>
                    {quotationForm.amcApplicable && (
                      <div className="saas-field">
                        <label htmlFor="quo-amc-amt">{t('Annual AMC Amount (INR)')}</label>
                        <input id="quo-amc-amt" type="number" min={0} className="saas-input" value={quotationForm.amcAmountRupees} onChange={(e) => setQuotationForm({ ...quotationForm, amcAmountRupees: e.target.value })} />
                      </div>
                    )}
                    <div className="saas-field">
                      <label htmlFor="quo-upd">{t('Software Update Eligibility')}</label>
                      <input id="quo-upd" className="saas-input" value={quotationForm.updateEligibility} onChange={(e) => setQuotationForm({ ...quotationForm, updateEligibility: e.target.value })} />
                    </div>
                    <div className="saas-field full">
                      <label>{t('Included HMS Modules')} ({(quotationForm.selectedModules || []).length} {t('selected')})</label>
                      <div className="saas-chips" style={{ padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc' }}>
                        {ALL_HMS_MODULES.map((mod) => {
                          const active = (quotationForm.selectedModules || []).includes(mod)
                          return (
                            <label key={mod} className="saas-checkbox-label" style={{ padding: '4px 8px', borderRadius: 6, background: active ? '#ecfdf5' : '#ffffff', border: `1px solid ${active ? '#0f766e' : '#e2e8f0'}`, fontSize: 12 }}>
                              <input
                                type="checkbox"
                                checked={active}
                                onChange={(e) => {
                                  const curr = Array.isArray(quotationForm.selectedModules) ? quotationForm.selectedModules : []
                                  const next = e.target.checked ? [...new Set([...curr, mod])] : curr.filter((m) => m !== mod)
                                  setQuotationForm({ ...quotationForm, selectedModules: next })
                                }}
                              />
                              <span style={{ textTransform: 'capitalize' }}>{t(mod.replace(/_/g, ' '))}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-host-terms">{t('Hosting Terms')}</label>
                      <input id="quo-host-terms" className="saas-input" value={quotationForm.hostingTerms} onChange={(e) => setQuotationForm({ ...quotationForm, hostingTerms: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="quo-supp-terms">{t('Support Terms')}</label>
                      <input id="quo-supp-terms" className="saas-input" value={quotationForm.supportTerms} onChange={(e) => setQuotationForm({ ...quotationForm, supportTerms: e.target.value })} />
                    </div>
                    <div className="saas-field full">
                      <label htmlFor="quo-terms">{t('Special Contractual Terms')}</label>
                      <input id="quo-terms" className="saas-input" value={quotationForm.specialConditions} onChange={(e) => setQuotationForm({ ...quotationForm, specialConditions: e.target.value })} />
                    </div>

                    <div className="saas-summary-panel">
                      <div className="saas-summary-row"><span>{t('Software + Setup + Implementation + Add-ons')}</span><strong>{formatInr(quotationPreview.subtotalPaise)}</strong></div>
                      {quotationPreview.discPaise > 0 && <div className="saas-summary-row"><span>{t('Discount')}</span><strong>-{formatInr(quotationPreview.discPaise)}</strong></div>}
                      <div className="saas-summary-row"><span>{t('Taxable Value')}</span><strong>{formatInr(quotationPreview.taxablePaise)}</strong></div>
                      <div className="saas-summary-row"><span>GST ({quotationPreview.gstRate}%)</span><strong>{formatInr(quotationPreview.totalTaxPaise)}</strong></div>
                      <div className="saas-summary-row total"><span>{t('Grand Total')}</span><span>{formatInr(quotationPreview.totalPaise)}</span></div>
                      <div className="saas-summary-row"><span>{t('Advance Required / Remaining Payable')}</span><strong>{formatInr(quotationPreview.advancePaise)} / {formatInr(quotationPreview.remainingPaise)}</strong></div>
                    </div>

                    <div className="saas-form-actions">
                      <button type="submit" className="saas-btn saas-btn-secondary" disabled={saving}>
                        {t(saving ? 'Saving...' : 'Save as Draft')}
                      </button>
                      <button type="button" className="saas-btn saas-btn-primary" disabled={saving} onClick={() => void handleSaveQuotation(true)}>
                        {t(saving ? 'Sending...' : 'Save & Mark Sent')}
                      </button>
                    </div>
                  </form>
                </div>

                <div className="saas-card">
                  <div className="saas-card-header">
                    <h3>{t('Add AMC / Hosting Service Agreement')}</h3>
                  </div>
                  <form onSubmit={handleCreateServiceAgreement} className="saas-form-grid">
                    <div className="saas-field full">
                      <label htmlFor="sa-hosp">{t('Hospital *')}</label>
                      <select id="sa-hosp" required className="saas-select" value={serviceAgrForm.hospitalId} onChange={(e) => setServiceAgrForm({ ...serviceAgrForm, hospitalId: e.target.value })}>
                        <option value="">{t('Select hospital')}</option>
                        {hospitals.map((h) => <option key={h._id} value={h._id}>{h.name} ({h.code})</option>)}
                      </select>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="sa-type">{t('Service Type')}</label>
                      <select
                        id="sa-type"
                        className="saas-select"
                        value={serviceAgrForm.serviceType}
                        onChange={(e) => {
                          const nextType = e.target.value
                          const isDefaultTitle = !serviceAgrForm.title || serviceAgrForm.title === 'Annual Maintenance & Support Contract' || Object.values(SERVICE_DEFAULT_TITLES).includes(serviceAgrForm.title)
                          setServiceAgrForm({
                            ...serviceAgrForm,
                            serviceType: nextType,
                            title: isDefaultTitle ? (SERVICE_DEFAULT_TITLES[nextType] || 'Service Agreement') : serviceAgrForm.title,
                          })
                        }}
                      >
                        <option value="amc">{t('Annual Maintenance (AMC)')}</option>
                        <option value="cloud_hosting">{t('Cloud Hosting')}</option>
                        <option value="database_hosting">{t('Database Hosting')}</option>
                        <option value="technical_support">{t('Technical Support')}</option>
                        <option value="cloud_storage">{t('Cloud Storage')}</option>
                        <option value="backup_service">{t('Backup Service')}</option>
                      </select>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="sa-freq">{t('Billing Frequency')}</label>
                      <select
                        id="sa-freq"
                        className="saas-select"
                        value={serviceAgrForm.renewalFrequency}
                        onChange={(e) => {
                          const nextFreq = e.target.value
                          setServiceAgrForm({
                            ...serviceAgrForm,
                            renewalFrequency: nextFreq,
                            endDate: computeServiceEndDate(serviceAgrForm.startDate, nextFreq) || serviceAgrForm.endDate,
                          })
                        }}
                      >
                        <option value="yearly">{t('Yearly')}</option>
                        <option value="quarterly">{t('Quarterly')}</option>
                        <option value="monthly">{t('Monthly')}</option>
                        <option value="one_time">{t('One-Time')}</option>
                      </select>
                    </div>
                    <div className="saas-field">
                      <label htmlFor="sa-start">{t('Start Date')}</label>
                      <input
                        id="sa-start"
                        type="date"
                        className="saas-input"
                        value={serviceAgrForm.startDate}
                        onChange={(e) => setServiceAgrForm({
                          ...serviceAgrForm,
                          startDate: e.target.value,
                          endDate: computeServiceEndDate(e.target.value, serviceAgrForm.renewalFrequency) || serviceAgrForm.endDate,
                        })}
                      />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="sa-end">{t('End Date')}</label>
                      <input id="sa-end" type="date" className="saas-input" value={serviceAgrForm.endDate} onChange={(e) => setServiceAgrForm({ ...serviceAgrForm, endDate: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="sa-amt">{t('Service Amount (INR)')}</label>
                      <input id="sa-amt" type="number" min={0} className="saas-input" value={serviceAgrForm.amountRupees} onChange={(e) => setServiceAgrForm({ ...serviceAgrForm, amountRupees: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="sa-gst">{t('GST (%)')}</label>
                      <input id="sa-gst" type="number" min={0} max={28} className="saas-input" value={serviceAgrForm.gstRatePercent} onChange={(e) => setServiceAgrForm({ ...serviceAgrForm, gstRatePercent: e.target.value })} />
                    </div>
                    <div className="saas-field full">
                      <label htmlFor="sa-terms">{t('Renewal Terms')}</label>
                      <input id="sa-terms" className="saas-input" value={serviceAgrForm.renewalTerms} onChange={(e) => setServiceAgrForm({ ...serviceAgrForm, renewalTerms: e.target.value })} />
                    </div>
                    <div className="saas-form-actions">
                      <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Saving...' : 'Create Service Agreement')}</button>
                    </div>
                  </form>
                </div>
              </div>

              <div className="saas-card">
                <div className="saas-card-header">
                  <h3>{t('Quotations')} ({overview.quotations?.length || 0}) &amp; {t('Commercial Agreements')} ({overview.agreements?.length || 0})</h3>
                </div>
                <div className="saas-table-wrap">
                  <table className="saas-table">
                    <thead>
                      <tr><th>{t('Reference')}</th><th>{t('Hospital')}</th><th>{t('Model')}</th><th>{t('Total / Paid / Balance')}</th><th>{t('Status')}</th><th>{t('Actions')}</th></tr>
                    </thead>
                    <tbody>
                      {(overview.agreements || []).map((a) => {
                        const agrPayments = (overview.payments || []).filter((p) => String(p.agreement || '') === String(a._id))
                        const hasPending = agrPayments.some((p) => p.status === 'pending' && p.offlineDetails?.verificationStatus === 'pending')
                        const payStatus = a.balancePaise === 0 ? 'Paid' : (hasPending ? 'Pending Verification' : (a.amountPaidPaise > 0 ? 'Advance Verified' : 'Unpaid'))
                        const isActivated = Boolean(a.subscription)
                        const fullPaid = a.balancePaise === 0
                        const advanceMet = a.allowActivationBeforeFullPayment && Number(a.amountPaidPaise || 0) >= Number(a.advanceRequiredPaise || 0) && (Number(a.advanceRequiredPaise || 0) > 0 || Number(a.amountPaidPaise || 0) > 0 || a.totalContractPaise === 0)
                        const eligible = !isActivated && (fullPaid || advanceMet)
                        const eligibilityNote = isActivated
                          ? 'License active'
                          : eligible
                            ? 'Eligible for activation'
                            : (!a.allowActivationBeforeFullPayment && a.balancePaise > 0)
                              ? 'Full payment required (or amend policy)'
                              : 'Verified advance payment required'

                        return (
                          <tr key={a._id}>
                            <td>
                              <strong>{a.agreementNumber}</strong>
                              <span className="saas-subtext">
                                {t(a.allowActivationBeforeFullPayment ? 'Policy: Advance Authorized' : 'Policy: Full Payment Required')}
                              </span>
                            </td>
                            <td>
                              {a.hospital?.name}
                              <span className="saas-subtext">{t('License')}: {t(isActivated ? 'Activated' : 'Pending Activation')}</span>
                            </td>
                            <td style={{ textTransform: 'capitalize' }}>
                              {t(a.licensingModel.replace(/_/g, ' '))}
                              <span className="saas-subtext">{t('Advance Req')}: {formatInr(a.advanceRequiredPaise)}</span>
                            </td>
                            <td>
                              {t('Total')}: {formatInr(a.totalContractPaise)}
                              <span className="saas-subtext">{t('Verified Paid')}: {formatInr(a.amountPaidPaise)} · {t('Bal')}: <strong>{formatInr(a.balancePaise)}</strong></span>
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <StatusBadge value={a.status} />
                                <StatusBadge value={payStatus === 'Paid' || payStatus === 'Advance Verified' ? 'verified' : 'warning'} label={t(payStatus)} />
                                <span className="saas-subtext">{t(eligibilityNote)}</span>
                              </div>
                            </td>
                            <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {a.balancePaise > 0 && (
                                <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setOfflineTarget(a)}>
                                  {t('Record Offline Payment')}
                                </button>
                              )}
                              {!isActivated && (
                                <>
                                  <button
                                    type="button"
                                    className="saas-btn saas-btn-secondary saas-btn-sm"
                                    onClick={() => {
                                      setPolicyTarget(a)
                                      setPolicyForm({
                                        allowActivationBeforeFullPayment: !a.allowActivationBeforeFullPayment,
                                        justification: '',
                                        confirmed: false,
                                      })
                                    }}
                                  >
                                    {t('Amend Policy')}
                                  </button>
                                  <button
                                    type="button"
                                    className="saas-btn saas-btn-primary saas-btn-sm"
                                    disabled={saving || !eligible}
                                    title={t(eligibilityNote)}
                                    onClick={() => handleActivateAgreementLicense(a)}
                                  >
                                    {t('Activate License')}
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                      {(overview.quotations || []).map((q) => (
                        <tr key={q._id}>
                          <td><strong>{q.quotationNumber}</strong><span className="saas-subtext">{t('Quotation')} · {t('Rev')} {q.revisionNumber || 1}</span></td>
                          <td>{q.customerSnapshot?.hospitalName}</td>
                          <td style={{ textTransform: 'capitalize' }}>{t(q.licensingModel.replace(/_/g, ' '))}</td>
                          <td>{formatInr(q.totalPaise)}</td>
                          <td><StatusBadge value={q.status} /></td>
                          <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPreviewQuotation(q)}>{t('Preview')}</button>
                            <a className="saas-btn saas-btn-secondary saas-btn-sm" href={`/api/v1/saas/quotations/${q._id}.pdf?v=${encodeURIComponent(q.updatedAt || q.status)}`} target="_blank" rel="noreferrer">{t('PDF')}</a>
                            {q.status === 'draft' && (
                              <>
                                <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => {
                                  setEditingQuotationId(q._id)
                                  setQuotationForm({
                                    ...quotationForm,
                                    hospitalId: q.hospital?._id || q.hospital || '',
                                    hospitalName: q.customerSnapshot?.hospitalName || '',
                                    contactName: q.customerSnapshot?.contactName || '',
                                    email: q.customerSnapshot?.email || '',
                                    phone: q.customerSnapshot?.phone || '',
                                    address: q.customerSnapshot?.address || '',
                                    gstin: q.customerSnapshot?.gstin || '',
                                    licensingModel: q.licensingModel,
                                    softwareRupees: (q.softwareAmountPaise || 0) / 100,
                                    setupFeeRupees: (q.setupFeePaise || 0) / 100,
                                    implementationFeeRupees: (q.implementationFeePaise || 0) / 100,
                                    gstRatePercent: q.gstRatePercent ?? 18,
                                    advanceRequiredRupees: (q.advanceRequiredPaise || 0) / 100,
                                    maxDoctors: q.limits?.maxDoctors ?? 20,
                                    maxUsers: q.limits?.maxUsers ?? 50,
                                    maxBeds: q.limits?.maxBeds ?? 100,
                                    maxStorageGb: ((q.limits?.maxStorageBytes || 0) / (1024 * 1024 * 1024)) || 10,
                                    selectedModules: Array.isArray(q.selectedModules) ? q.selectedModules : [],
                                  })
                                }}>{t('Edit')}</button>
                                <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => handleQuotationAction(q, 'send')}>{t('Mark Sent')}</button>
                              </>
                            )}
                            <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => handleQuotationAction(q, 'duplicate')}>{t('Revise')}</button>
                            {q.status === 'sent' && (
                              <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handleQuotationAction(q, 'accept')}>{t('Accept')}</button>
                            )}
                            {q.status === 'accepted' && (
                              <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => openConvertModal(q)}>
                                {t('Convert to Agreement')}
                              </button>
                            )}
                            {!['converted', 'cancelled'].includes(q.status) && (
                              <button type="button" className="saas-btn saas-btn-danger saas-btn-sm" onClick={() => setCancelQuotationTarget(q)}>{t('Cancel')}</button>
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

          {tab === 'amc' && overview && (
            <div className="saas-card">
              <div className="saas-card-header">
                <div>
                  <h2>{t('AMC & Hosting Agreements')} ({filteredServiceAgreements.length})</h2>
                  <span className="saas-subtext">{t('Annual maintenance, cloud hosting, and support contracts billed separately from software licenses')}</span>
                </div>
                <div className="saas-toolbar">
                  <div className="saas-search-wrap">
                    <Search size={14} />
                    <input
                      type="search"
                      className="saas-input saas-search-input"
                      placeholder={t('Search AMC ID, hospital, or title...')}
                      value={amcSearch}
                      onChange={(e) => setAmcSearch(e.target.value)}
                    />
                  </div>
                  <select className="saas-select" style={{ width: 'auto' }} aria-label={t('Filter AMC by hospital')} value={amcHospitalFilter} onChange={(e) => setAmcHospitalFilter(e.target.value)}>
                    <option value="all">{t('All Hospitals')}</option>
                    {hospitals.map((h) => <option key={h._id} value={h._id}>{h.name} ({h.code})</option>)}
                  </select>
                  <select className="saas-select" style={{ width: 'auto' }} aria-label={t('Filter AMC by service type')} value={amcServiceTypeFilter} onChange={(e) => setAmcServiceTypeFilter(e.target.value)}>
                    <option value="all">{t('All Service Types')}</option>
                    <option value="amc">{t('Annual Maintenance (AMC)')}</option>
                    <option value="cloud_hosting">{t('Cloud Hosting')}</option>
                    <option value="database_hosting">{t('Database Hosting')}</option>
                    <option value="cloud_storage">{t('Cloud Storage')}</option>
                    <option value="backup_service">{t('Backup Service')}</option>
                    <option value="technical_support">{t('Technical Support')}</option>
                    <option value="software_updates">{t('Software Updates')}</option>
                  </select>
                  <select className="saas-select" style={{ width: 'auto' }} aria-label={t('Filter AMC by status')} value={amcStatusFilter} onChange={(e) => setAmcStatusFilter(e.target.value)}>
                    <option value="all">{t('All Statuses')}</option>
                    <option value="active">{t('Active')}</option>
                    <option value="expiring_soon">{t('Expiring Soon')}</option>
                    <option value="expired">{t('Expired')}</option>
                    <option value="cancelled">{t('Cancelled')}</option>
                  </select>
                </div>
              </div>
              <div className="saas-table-wrap">
                <table className="saas-table">
                  <thead>
                    <tr>
                      <th>{t('Agreement ID')}</th>
                      <th>{t('Hospital')}</th>
                      <th>{t('Service Type')}</th>
                      <th>{t('Frequency & Validity')}</th>
                      <th>{t('Base / GST / Total')}</th>
                      <th>{t('Paid / Balance')}</th>
                      <th>{t('Payment / Status')}</th>
                      <th>{t('Next Renewal')}</th>
                      <th>{t('Actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredServiceAgreements.length === 0 ? (
                      <tr><td colSpan={9} className="saas-empty">{t('No AMC or hosting agreements match your filters.')}</td></tr>
                    ) : (
                      filteredServiceAgreements.map((sa) => {
                        const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
                        const paidPaise = Number(sa.amountPaidPaise || 0)
                        const balPaise = sa.balancePaise !== null && sa.balancePaise !== undefined
                          ? Number(sa.balancePaise)
                          : (sa.paymentStatus === 'paid' ? 0 : Math.max(0, totalPaise - paidPaise))
                        return (
                          <tr key={sa._id}>
                            <td><strong>{sa.serviceAgreementNumber}</strong><span className="saas-subtext">{sa.title}</span></td>
                            <td>{sa.hospital?.name || t('Hospital')}<span className="saas-subtext">{sa.hospital?.code}</span></td>
                            <td style={{ textTransform: 'uppercase' }}>{t(String(sa.serviceType || '').replace(/_/g, ' '))}</td>
                            <td>
                              <span style={{ textTransform: 'capitalize', fontWeight: 600 }}>{t(sa.renewalFrequency)}</span>
                              <span className="saas-subtext">{formatDate(sa.startDate)} – {formatDate(sa.endDate)}</span>
                            </td>
                            <td>
                              {formatInr(sa.amountPaise)} + {formatInr(sa.gstAmountPaise)} ({sa.gstRatePercent || 0}%)
                              <span className="saas-subtext"><strong>{t('Total')}: {formatInr(totalPaise)}</strong></span>
                            </td>
                            <td>
                              {sa.status === 'cancelled' ? (
                                <>
                                  {paidPaise > 0 ? `${t('Paid')}: ${formatInr(paidPaise)}` : t('No Payment Due')}
                                  <span className="saas-subtext">{t('Cancelled')}</span>
                                </>
                              ) : (
                                <>
                                  {t('Paid')}: {formatInr(paidPaise)}
                                  <span className="saas-subtext"><strong>{t('Bal')}: {formatInr(balPaise)}</strong></span>
                                </>
                              )}
                            </td>
                            <td style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              {sa.status === 'cancelled' ? (
                                <span className="saas-badge danger">{t(paidPaise > 0 ? 'Cancelled (Paid History)' : 'Cancelled — No Payment Due')}</span>
                              ) : (
                                <>
                                  <StatusBadge value={sa.paymentStatus || 'pending'} />
                                  <StatusBadge value={sa.status} />
                                </>
                              )}
                            </td>
                            <td>{sa.status === 'cancelled' ? '—' : (sa.renewalFrequency === 'one_time' ? t('One-Time') : formatDate(sa.nextRenewalDate || sa.endDate))}</td>
                            <td>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                                <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setAmcViewTarget(sa)}>{t('View')}</button>
                                {sa.status !== 'cancelled' && balPaise > 0 && (
                                  <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => {
                                    setAmcPayTarget(sa)
                                    setAmcPayForm({ amountRupees: String(Math.round(balPaise / 100)), paymentMethod: 'neft', referenceNumber: '', evidenceNote: '', verifyImmediately: false })
                                  }}>{t('Record Payment')}</button>
                                )}
                                <details style={{ position: 'relative' }}>
                                  <summary className="saas-btn saas-btn-secondary saas-btn-sm" style={{ cursor: 'pointer', listStyle: 'none' }}>{t('Actions')} ▾</summary>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4, padding: 6, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6, minWidth: 130, zIndex: 10 }}>
                                    <a className="saas-btn saas-btn-secondary saas-btn-sm" href={`/api/v1/saas/service-agreements/${sa._id}.pdf`} target="_blank" rel="noreferrer">{t('Download PDF')}</a>
                                    {sa.status !== 'cancelled' && (
                                      <>
                                        <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => {
                                          setAmcEditTarget(sa)
                                          setAmcEditForm({
                                            title: sa.title || '',
                                            endDate: sa.endDate ? new Date(sa.endDate).toISOString().slice(0, 10) : '',
                                            nextRenewalDate: sa.nextRenewalDate ? new Date(sa.nextRenewalDate).toISOString().slice(0, 10) : '',
                                            renewalTerms: sa.renewalTerms || '',
                                            status: sa.status || 'active',
                                            paymentStatus: sa.paymentStatus || 'pending',
                                          })
                                        }}>{t('Edit')}</button>
                                        {!sa.invoiceId && (
                                          <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => handleGenerateServiceInvoice(sa._id)} disabled={saving}>{t('Generate Invoice')}</button>
                                        )}
                                        <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => handleRenewServiceAgreement(sa._id)} disabled={saving}>{t('Renew')}</button>
                                        <button type="button" className="saas-btn saas-btn-danger saas-btn-sm" onClick={() => { setAmcCancelTarget(sa); setAmcCancelReason('') }}>{t('Cancel')}</button>
                                      </>
                                    )}
                                  </div>
                                </details>
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'onboarding' && overview && (
            <div className="saas-card">
              <div className="saas-card-header">
                <h3>{t('Self-Service Customer Onboarding')} ({overview.onboardingSessions?.length || 0})</h3>
              </div>
              <div className="saas-table-wrap">
                <table className="saas-table">
                  <thead>
                    <tr><th>{t('Session')}</th><th>{t('Hospital')}</th><th>{t('Plan / Cycle')}</th><th>{t('Amount')}</th><th>{t('Status')}</th><th>{t('Actions')}</th></tr>
                  </thead>
                  <tbody>
                    {(!overview.onboardingSessions || overview.onboardingSessions.length === 0) ? (
                      <tr><td colSpan={6} className="saas-empty">{t('No self-service onboarding sessions recorded yet.')}</td></tr>
                    ) : (
                      overview.onboardingSessions.map((s) => (
                        <tr key={s._id}>
                          <td><strong>{s.sessionId}</strong><span className="saas-subtext">{formatDate(s.createdAt)}</span></td>
                          <td><strong>{s.hospitalInfo?.name}</strong><span className="saas-subtext">{s.hospitalInfo?.email}</span></td>
                          <td>{s.plan?.name} · {t(s.billingCycle)}</td>
                          <td>{formatInr(s.quoteSnapshot?.totalPaise)}</td>
                          <td><StatusBadge value={s.status} /></td>
                          <td>
                            {['payment_verified', 'failed_provisioning'].includes(s.status) && (
                              <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handleRetryProvisioning(s.sessionId)}>
                                {t('Retry Provisioning')}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'invoices' && overview && (
            <div className="saas-grid-2">
              <div className="saas-card">
                <div className="saas-card-header">
                  <h3>{t('DIGISKY Software Invoices')} ({filteredInvoices.length})</h3>
                </div>
                <div className="saas-table-wrap">
                  <table className="saas-table">
                    <thead>
                      <tr><th>{t('Invoice')}</th><th>{t('Hospital')}</th><th>{t('Total')}</th><th>{t('Status')}</th><th>{t('PDF')}</th></tr>
                    </thead>
                    <tbody>
                      {filteredInvoices.length === 0 ? (
                        <tr><td colSpan={5} className="saas-empty">{t('No SaaS invoices recorded.')}</td></tr>
                      ) : (
                        filteredInvoices.map((inv) => (
                          <tr key={inv._id}>
                            <td><strong>{inv.invoiceNumber}</strong><span className="saas-subtext">{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</span></td>
                            <td>{inv.hospital?.name}</td>
                            <td>{formatInr(inv.totalPaise)}</td>
                            <td><StatusBadge value={inv.status} /></td>
                            <td>
                              <a className="saas-btn saas-btn-secondary saas-btn-sm" href={`/api/v1/saas/invoices/${inv._id}.pdf`} target="_blank" rel="noreferrer" aria-label={`${t('Download')} ${inv.invoiceNumber}`}>
                                <Download size={13} />
                              </a>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="saas-card">
                <div className="saas-card-header">
                  <h3>{t('SaaS Payments & Refunds')} ({(overview.payments || []).length})</h3>
                </div>
                <div className="saas-table-wrap">
                  <table className="saas-table">
                    <thead>
                      <tr><th>{t('Payment ID')}</th><th>{t('Hospital')}</th><th>{t('Amount')}</th><th>{t('Status')}</th><th>{t('Action')}</th></tr>
                    </thead>
                    <tbody>
                      {(overview.payments || []).length === 0 ? (
                        <tr><td colSpan={5} className="saas-empty">{t('No SaaS payments recorded.')}</td></tr>
                      ) : (
                        (overview.payments || []).map((p) => (
                          <tr key={p._id}>
                            <td><strong>{p.saasPaymentId}</strong><span className="saas-subtext">{p.gatewayPaymentId || p.paymentKind}</span></td>
                            <td>{p.hospital?.name}</td>
                            <td>{formatInr(p.amountPaise)}</td>
                            <td><StatusBadge value={p.status} /></td>
                            <td>
                              {['captured', 'partially_refunded'].includes(p.status) && p.amountPaise > Number(p.refundedPaise || 0) && (
                                <button
                                  type="button"
                                  className="saas-btn saas-btn-secondary saas-btn-sm"
                                  onClick={() => {
                                    setRefundTarget(p)
                                    setRefundForm({
                                      amountRupees: ((p.amountPaise - Number(p.refundedPaise || 0)) / 100).toFixed(2),
                                      reason: 'SaaS billing adjustment',
                                    })
                                  }}
                                >
                                  {t('Refund')}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'audit' && overview && (
            <div className="saas-card">
              <div className="saas-card-header">
                <h3>{t('Subscription Lifecycle & Audit Events')}</h3>
              </div>
              <div className="saas-table-wrap">
                <table className="saas-table">
                  <thead>
                    <tr><th>{t('Event Type')}</th><th>{t('Hospital')}</th><th>{t('Summary')}</th><th>{t('Source')}</th><th>{t('Date')}</th></tr>
                  </thead>
                  <tbody>
                    {(overview.events || []).length === 0 ? (
                      <tr><td colSpan={5} className="saas-empty">{t('No lifecycle events recorded yet.')}</td></tr>
                    ) : (
                      (overview.events || []).map((ev) => (
                        <tr key={ev._id}>
                          <td><strong>{ev.eventType}</strong></td>
                          <td>{ev.hospital?.code || '—'}</td>
                          <td>{ev.summary}</td>
                          <td>{ev.source}</td>
                          <td>{formatDate(ev.createdAt)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : myData ? (
        <>
          {myData.entitlement?.isExpired && (
            <div className="saas-banner danger" role="alert">
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <AlertTriangle size={18} />
                <div>
                  <strong>Subscription Expired</strong> — Existing clinical records, emergency care, and data exports remain accessible. Renew below to restore full administrative capacity.
                </div>
              </div>
              <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handleHospitalPayNow()} disabled={saving}>
                Renew License Now
              </button>
            </div>
          )}

          {!myData.entitlement?.isExpired && myData.entitlement?.inGrace && (
            <div className="saas-banner warn" role="alert">
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <AlertTriangle size={18} />
                <div>
                  <strong>Grace Period Active</strong> — Please clear outstanding invoices before {formatDate(myData.entitlement?.graceEndsAt)} to avoid administrative restrictions.
                </div>
              </div>
            </div>
          )}

          {myData.subscription?.cancelAtPeriodEnd && (
            <div className="saas-banner info">
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <CheckCircle2 size={18} />
                <span>
                  Auto-renewal is cancelled. Your paid license remains active until <strong>{formatDate(myData.entitlement?.currentPeriodEnd)}</strong>.
                </span>
              </div>
            </div>
          )}

          <div className="saas-kpi-grid">
            <div className="saas-kpi">
              <span className="saas-kpi-label">Current Plan</span>
              <strong className="saas-kpi-value">{myData.entitlement?.planName || 'Unassigned'}</strong>
              <span className="saas-kpi-sub">{billingCycleLabel}</span>
            </div>
            <div className="saas-kpi">
              <span className="saas-kpi-label">License Status</span>
              <div><StatusBadge value={myData.entitlement?.status} /></div>
              <span className="saas-kpi-sub">
                {myData.entitlement?.isPerpetual
                  ? 'Perpetual software license (no recurring expiry)'
                  : `Valid through ${formatDate(myData.entitlement?.licenseExpiresAt || myData.entitlement?.currentPeriodEnd || myData.entitlement?.trialEndAt)}`}
              </span>
            </div>
            <div className="saas-kpi">
              <span className="saas-kpi-label">{myData.entitlement?.isPerpetual ? 'License Effective Date' : 'Next Renewal Date'}</span>
              <strong className="saas-kpi-value">
                {myData.entitlement?.isPerpetual ? formatDate(myData.entitlement?.licenseEffectiveAt) : formatDate(myData.entitlement?.nextRenewalAt)}
              </strong>
              <span className="saas-kpi-sub">
                {myData.entitlement?.isPerpetual
                  ? 'Lifetime usage rights (AMC billed separately)'
                  : <>AutoPay: <strong>{myData.subscription?.mandateStatus || 'none'}</strong></>}
              </span>
            </div>
            <div className="saas-kpi">
              <span className="saas-kpi-label">Total Outstanding Payable</span>
              <strong className="saas-kpi-value">{formatInr(mySummary.totalOutstandingPaise)}</strong>
              <span className="saas-kpi-sub">
                Invoices: {formatInr(mySummary.outstandingInvoicesPaise)} · Agreements: {formatInr(mySummary.agreementReceivablePaise)}
                {mySummary.amcHostingDuesPaise > 0 ? ` · AMC/Hosting: ${formatInr(mySummary.amcHostingDuesPaise)}` : ''}
              </span>
            </div>
          </div>

          {(mySummary.agreementReceivablePaise > 0 || mySummary.upcomingInstallmentsPaise > 0 || mySummary.overdueInstallmentsPaise > 0 || mySummary.amcHostingDuesPaise > 0) && (
            <div className="saas-card">
              <div className="saas-card-header">
                <h3>Outstanding Receivables Breakdown</h3>
                <span className="saas-subtext">Server-authoritative balance (no double-counting)</span>
              </div>
              <div className="saas-kpi-grid">
                <div className="saas-kpi">
                  <span className="saas-kpi-label">Outstanding Software Invoices</span>
                  <strong className="saas-kpi-value">{formatInr(mySummary.outstandingInvoicesPaise)}</strong>
                  <span className="saas-kpi-sub">{mySummary.standaloneOpenInvoicesCount || 0} standalone open invoice(s)</span>
                </div>
                <div className="saas-kpi">
                  <span className="saas-kpi-label">Agreement Receivables</span>
                  <strong className="saas-kpi-value">{formatInr(mySummary.agreementReceivablePaise)}</strong>
                  <span className="saas-kpi-sub">
                    {payableAgreements.length} active agreement(s)
                    {mySummary.unscheduledReceivablePaise > 0
                      ? ` · Unscheduled: ${formatInr(mySummary.unscheduledReceivablePaise)}`
                      : ''}
                  </span>
                </div>
                <div className="saas-kpi">
                  <span className="saas-kpi-label">Upcoming Installments</span>
                  <strong className="saas-kpi-value">{formatInr(mySummary.upcomingInstallmentsPaise)}</strong>
                  <span className="saas-kpi-sub">{mySummary.upcomingInstallmentsCount || 0} scheduled installment(s)</span>
                </div>
                <div className="saas-kpi">
                  <span className="saas-kpi-label">Overdue / AMC &amp; Hosting Dues</span>
                  <strong className="saas-kpi-value">{formatInr((mySummary.overdueInstallmentsPaise || 0) + (mySummary.amcHostingDuesPaise || 0))}</strong>
                  <span className="saas-kpi-sub">
                    Overdue: {formatInr(mySummary.overdueInstallmentsPaise)} ({mySummary.overdueInstallmentsCount || 0}) · AMC/Hosting: {formatInr(mySummary.amcHostingDuesPaise)}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="saas-card">
            <div className="saas-card-header">
              <h2>{myData.entitlement?.isPerpetual ? 'License & Payment Management' : 'License Actions & AutoPay'}</h2>
              <span className="saas-subtext">DIGISKY software billing (separate from patient payments)</span>
            </div>
            <div className="saas-toolbar">
              {(!myData.entitlement?.isPerpetual || openInvoices.length > 0) && (
                <button type="button" className="saas-btn saas-btn-primary" onClick={() => handleHospitalPayNow()} disabled={saving}>
                  <CreditCard size={15} /> {myData.entitlement?.isPerpetual ? 'Pay Open Invoice' : 'Pay Now / Renew'}
                </button>
              )}
              {nextPayableInstallment && (
                <button
                  type="button"
                  className="saas-btn saas-btn-primary"
                  onClick={() => handlePayAgreement(nextPayableInstallment.agreement._id, nextPayableInstallment.installment.installmentNumber, nextPayableInstallment.remainingPaise)}
                  disabled={saving}
                >
                  <CreditCard size={15} /> Pay Installment #{nextPayableInstallment.installment.installmentNumber} ({formatInr(nextPayableInstallment.remainingPaise)})
                </button>
              )}
              {payableAgreements.length > 0 && (
                <button
                  type="button"
                  className="saas-btn saas-btn-secondary"
                  onClick={() => handlePayAgreement(payableAgreements[0]._id)}
                  disabled={saving}
                >
                  <CreditCard size={15} /> Pay Outstanding Balance ({formatInr(payableAgreements[0].balancePaise)})
                </button>
              )}
              {!myData.entitlement?.isPerpetual && (
                myData.subscription?.mandateStatus === 'authorized' ? (
                  <span className="saas-badge success" aria-label="AutoPay Authorized">
                    <ShieldCheck size={14} /> AutoPay Authorized
                  </span>
                ) : (
                  <button
                    type="button"
                    className="saas-btn saas-btn-secondary"
                    onClick={handleAuthorizeAutopay}
                    disabled={saving || myData.subscription?.mandateStatus === 'pending' || !myData.subscription}
                  >
                    {myData.subscription?.mandateStatus === 'pending' ? 'AutoPay Pending...' : 'Authorize AutoPay'}
                  </button>
                )
              )}
              {myData.subscription && (
                <button
                  type="button"
                  className="saas-btn saas-btn-secondary"
                  onClick={() => {
                    setUpgradeForm({
                      planId: myData.availablePlans?.[0]?._id || '',
                      billingCycle: myData.entitlement?.isPerpetual ? 'one_time' : (myData.subscription?.billingCycle || 'monthly'),
                      note: '',
                    })
                    setUpgradeModalOpen(true)
                  }}
                >
                  <ArrowUpRight size={15} /> {myData.entitlement?.isPerpetual ? 'Request License Upgrade / Add Modules' : 'Upgrade Plan'}
                </button>
              )}
              {!myData.entitlement?.isPerpetual && myData.subscription && myData.subscription.mandateStatus === 'authorized' && !myData.subscription.cancelAtPeriodEnd && (
                <button type="button" className="saas-btn saas-btn-danger" onClick={() => setConfirmCancel(true)} disabled={saving}>
                  Cancel Auto-Renewal
                </button>
              )}
            </div>
          </div>

          {myData.entitlement?.hasSubscription && (
            <div className="saas-grid-2">
              <div className="saas-card">
                <div className="saas-card-header">
                  <h3><Layers size={15} style={{ verticalAlign: 'text-bottom' }} /> Resource Usage &amp; Limits</h3>
                </div>
                <div className="saas-usage-grid">
                  <UsageBar label="Doctors" used={myData.entitlement?.usage?.doctors} limit={myData.entitlement?.limits?.maxDoctors} />
                  <UsageBar label="Staff Users" used={myData.entitlement?.usage?.users} limit={myData.entitlement?.limits?.maxUsers} />
                  <UsageBar label="Hospital Beds" used={myData.entitlement?.usage?.beds} limit={myData.entitlement?.limits?.maxBeds} />
                  <UsageBar label="Cloud Storage" used={myData.entitlement?.usage?.storageBytes} limit={myData.entitlement?.limits?.maxStorageBytes} isBytes />
                </div>
              </div>

              <div className="saas-card">
                <div className="saas-card-header">
                  <h3><ShieldCheck size={15} style={{ verticalAlign: 'text-bottom' }} /> Enabled Modules</h3>
                </div>
                <div className="saas-chips">
                  {(myData.entitlement?.enabledModules || []).length === 0 ? (
                    <span className="saas-subtext">All core hospital modules enabled.</span>
                  ) : (
                    myData.entitlement.enabledModules.map((mod) => (
                      <span className="saas-chip" key={mod}>{mod.replace(/_/g, ' ')}</span>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {(myData.agreements?.length > 0) && (
            <div className="saas-card">
              <div className="saas-card-header">
                <h3>Commercial Agreements &amp; Installment Schedule</h3>
                <span className="saas-subtext">Pay scheduled installments or remaining agreement balance</span>
              </div>
              {(myData.agreements || []).map((a) => {
                const agrPayable = !['draft', 'cancelled'].includes(a.status) && Number(a.balancePaise || 0) > 0
                return (
                  <div key={a._id} style={{ marginBottom: 16 }}>
                    <div className="saas-table-wrap">
                      <table className="saas-table">
                        <thead>
                          <tr><th>Reference</th><th>Model &amp; Policy</th><th>Total / Paid / Balance</th><th>Status</th><th>Actions</th></tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td><strong>{a.agreementNumber}</strong></td>
                            <td style={{ textTransform: 'capitalize' }}>
                              {a.licensingModel.replace(/_/g, ' ')}
                              <span className="saas-subtext">
                                {a.allowActivationBeforeFullPayment ? 'Advance-based activation authorized' : 'Full payment policy'}
                              </span>
                            </td>
                            <td>
                              Total: {formatInr(a.totalContractPaise)} · Paid: {formatInr(a.amountPaidPaise)} · Balance: <strong>{formatInr(a.balancePaise)}</strong>
                            </td>
                            <td><StatusBadge value={a.status} /></td>
                            <td style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              <a className="saas-btn saas-btn-secondary saas-btn-sm" href={`/api/v1/saas/my-subscription/agreements/${a._id}.pdf`} target="_blank" rel="noreferrer">
                                <Download size={13} /> Agreement PDF
                              </a>
                              {agrPayable && (
                                <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handlePayAgreement(a._id)} disabled={saving}>
                                  Pay Balance
                                </button>
                              )}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    {(a.installments || []).length > 0 && (
                      <div className="saas-table-wrap" style={{ marginTop: 8 }}>
                        <table className="saas-table">
                          <thead>
                            <tr><th>Installment</th><th>Due Date</th><th>Original Amount</th><th>Amount Paid</th><th>Remaining Payable</th><th>Status</th><th>Action</th></tr>
                          </thead>
                          <tbody>
                            {a.installments.map((inst) => {
                              const rem = Math.min(
                                Number(a.balancePaise || 0),
                                Math.max(0, Number(inst.amountPaise || 0) - Number(inst.paidPaise || 0))
                              )
                              const isPaid = inst.status === 'paid' || rem <= 0
                              const isOverdue = !isPaid && inst.dueDate && new Date(inst.dueDate) < new Date()
                              return (
                                <tr key={inst.installmentNumber}>
                                  <td><strong>#{inst.installmentNumber}</strong> {inst.label}</td>
                                  <td>{formatDate(inst.dueDate)}</td>
                                  <td>{formatInr(inst.amountPaise)}</td>
                                  <td>{formatInr(inst.paidPaise)}</td>
                                  <td><strong>{formatInr(rem)}</strong></td>
                                  <td><StatusBadge value={isOverdue ? 'overdue' : (isPaid ? 'paid' : inst.status)} /></td>
                                  <td>
                                    {agrPayable && !isPaid ? (
                                      <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handlePayAgreement(a._id, inst.installmentNumber, rem)} disabled={saving}>
                                        Pay Installment ({formatInr(rem)})
                                      </button>
                                    ) : (
                                      <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" disabled>
                                        {inst.paidAt ? `Paid ${formatDate(inst.paidAt)}` : 'Paid'}
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {(myData.serviceAgreements?.length > 0) && (
            <div className="saas-card">
              <div className="saas-card-header">
                <h3>AMC &amp; Hosting Agreements</h3>
                <span className="saas-subtext">Tracked independently from your perpetual software license</span>
              </div>
              <div className="saas-table-wrap">
                <table className="saas-table">
                  <thead>
                    <tr><th>Reference</th><th>Service Type</th><th>Validity &amp; Renewal</th><th>Total / Paid / Balance</th><th>Payment</th><th>Status</th><th>Actions</th></tr>
                  </thead>
                  <tbody>
                    {(myData.serviceAgreements || []).map((sa) => {
                      const totalPaise = Number(sa.totalAmountPaise || sa.amountPaise || 0)
                      const paidPaise = Number(sa.amountPaidPaise || 0)
                      const balPaise = sa.balancePaise !== null && sa.balancePaise !== undefined
                        ? Number(sa.balancePaise)
                        : (sa.paymentStatus === 'paid' ? 0 : Math.max(0, totalPaise - paidPaise))
                      return (
                        <tr key={sa._id}>
                          <td><strong>{sa.serviceAgreementNumber}</strong><span className="saas-subtext">{sa.title}</span></td>
                          <td style={{ textTransform: 'uppercase' }}>{sa.serviceType.replace(/_/g, ' ')}</td>
                          <td>
                            {formatDate(sa.startDate)} – {formatDate(sa.endDate)}
                            {sa.nextRenewalDate && <span className="saas-subtext">Next Renewal: {formatDate(sa.nextRenewalDate)}</span>}
                          </td>
                          <td>
                            Total: {formatInr(totalPaise)} · Paid: {formatInr(paidPaise)}
                            <span className="saas-subtext"><strong>Balance: {formatInr(balPaise)}</strong></span>
                          </td>
                          <td><StatusBadge value={sa.paymentStatus || 'pending'} /></td>
                          <td><StatusBadge value={sa.status} /></td>
                          <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <a className="saas-btn saas-btn-secondary saas-btn-sm" href={`/api/v1/saas/my-subscription/service-agreements/${sa._id}.pdf`} target="_blank" rel="noreferrer">
                              <Download size={13} /> PDF
                            </a>
                            {sa.status !== 'cancelled' && balPaise > 0 && (
                              <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handlePayServiceAgreement(sa._id, balPaise)} disabled={saving}>
                                Pay {formatInr(balPaise)}
                              </button>
                            )}
                            {sa.status !== 'cancelled' && sa.renewalFrequency !== 'one_time' && (
                              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => handleRequestServiceRenewal(sa._id)} disabled={saving}>
                                Request Renewal
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(myData.payments?.length > 0) && (
            <div className="saas-card">
              <div className="saas-card-header">
                <h3>Payment History &amp; Receipts</h3>
                <span className="saas-subtext">Online &amp; verified offline payments</span>
              </div>
              <div className="saas-table-wrap">
                <table className="saas-table">
                  <thead>
                    <tr><th>Payment ID</th><th>Date</th><th>Description</th><th>Amount</th><th>Verification</th><th>Receipt</th></tr>
                  </thead>
                  <tbody>
                    {myData.payments.map((p) => {
                      const isCaptured = ['captured', 'partially_refunded', 'refunded'].includes(p.status)
                      return (
                        <tr key={p._id}>
                          <td><strong>{p.saasPaymentId}</strong></td>
                          <td>{formatDate(p.capturedAt || p.createdAt)}</td>
                          <td>
                            {p.description || p.paymentKind.replace(/_/g, ' ')}
                            {p.offlineDetails?.referenceNumber && (
                              <span className="saas-subtext">Ref: {p.offlineDetails.referenceNumber}</span>
                            )}
                          </td>
                          <td>
                            {formatInr(p.amountPaise)}
                            {Number(p.refundedPaise || 0) > 0 && (
                              <span className="saas-subtext">Refunded: {formatInr(p.refundedPaise)}</span>
                            )}
                          </td>
                          <td>
                            <StatusBadge value={p.offlineDetails?.verificationStatus && p.offlineDetails.verificationStatus !== 'not_applicable' ? p.offlineDetails.verificationStatus : p.status} />
                          </td>
                          <td>
                            {isCaptured ? (
                              <a className="saas-btn saas-btn-secondary saas-btn-sm" href={`/api/v1/saas/my-subscription/payments/${p._id}/receipt.pdf`} target="_blank" rel="noreferrer">
                                <Download size={13} /> Receipt PDF
                              </a>
                            ) : (
                              <span className="saas-subtext">Pending verification</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="saas-card">
            <div className="saas-card-header">
              <h3><FileText size={15} style={{ verticalAlign: 'text-bottom' }} /> DIGISKY Software Invoices &amp; Receipts</h3>
            </div>
            <div className="saas-table-wrap">
              <table className="saas-table">
                <thead>
                  <tr><th>Invoice #</th><th>Billing Period</th><th>Total (incl. GST)</th><th>Balance</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {(!myData.invoices || myData.invoices.length === 0) ? (
                    <tr><td colSpan={6} className="saas-empty">No DIGISKY software invoices issued yet.</td></tr>
                  ) : (
                    myData.invoices.map((inv) => (
                      <tr key={inv._id}>
                        <td><strong>{inv.invoiceNumber}</strong></td>
                        <td>{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</td>
                        <td>{formatInr(inv.totalPaise)}</td>
                        <td>{formatInr(inv.balancePaise)}</td>
                        <td><StatusBadge value={inv.status} /></td>
                        <td style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <a className="saas-btn saas-btn-secondary saas-btn-sm" href={`/api/v1/saas/my-subscription/invoices/${inv._id}.pdf`} target="_blank" rel="noreferrer">
                            <Download size={13} /> PDF
                          </a>
                          {inv.balancePaise > 0 && (
                            <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handleHospitalPayNow(inv._id)} disabled={saving}>
                              Pay
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="saas-card saas-empty">No subscription data available.</div>
      )}

      {/* Super Admin: Quotation Preview Modal */}
      {previewQuotation && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Quotation Preview')}>
          <div className="saas-modal">
            <div className="saas-card-header">
              <h3>{previewQuotation.quotationNumber} ({t('Rev')} {previewQuotation.revisionNumber || 1})</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPreviewQuotation(null)}><X size={14} /></button>
            </div>
            <div className="saas-summary-panel">
              <div className="saas-summary-row"><span>{t('Hospital')}</span><strong>{previewQuotation.customerSnapshot?.hospitalName}</strong></div>
              <div className="saas-summary-row"><span>{t('Software License')}</span><strong>{formatInr(previewQuotation.softwareAmountPaise)}</strong></div>
              <div className="saas-summary-row"><span>{t('Setup + Implementation')}</span><strong>{formatInr((previewQuotation.setupFeePaise || 0) + (previewQuotation.implementationFeePaise || 0))}</strong></div>
              <div className="saas-summary-row"><span>GST ({previewQuotation.gstRatePercent || 0}%)</span><strong>{formatInr(previewQuotation.totalTaxPaise)}</strong></div>
              <div className="saas-summary-row total"><span>{t('Grand Total')}</span><span>{formatInr(previewQuotation.totalPaise)}</span></div>
              <div className="saas-summary-row"><span>{t('Advance / Remaining')}</span><strong>{formatInr(previewQuotation.advanceRequiredPaise)} / {formatInr(previewQuotation.remainingPayablePaise)}</strong></div>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin: Convert Quotation to Agreement 4-Step Wizard Modal */}
      {convertQuotationTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Convert Quotation to Agreement')}>
          <div className="saas-modal" style={{ maxWidth: 640 }}>
            <div className="saas-card-header">
              <h3>{t('Convert')} {convertQuotationTarget.quotationNumber} {t('to Agreement')} ({t('Step')} {convertStep} {t('of')} 4)</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setConvertQuotationTarget(null)}><X size={14} /></button>
            </div>

            {convertStep === 1 && (
              <div className="saas-form-grid">
                <div className="saas-checkbox-row">
                  <label className="saas-checkbox-label">
                    <input type="radio" name="conv-mode" checked={convertForm.mode === 'create_new'} onChange={() => setConvertForm({ ...convertForm, mode: 'create_new' })} />
                    <span>{t('Create New Hospital')}</span>
                  </label>
                  <label className="saas-checkbox-label">
                    <input type="radio" name="conv-mode" checked={convertForm.mode === 'link_existing'} onChange={() => setConvertForm({ ...convertForm, mode: 'link_existing' })} />
                    <span>{t('Link Existing Hospital')}</span>
                  </label>
                </div>

                {convertForm.mode === 'link_existing' ? (
                  <div className="saas-field full">
                    <label htmlFor="conv-hosp-sel">{t('Select Existing Hospital *')}</label>
                    <select id="conv-hosp-sel" className="saas-select" value={convertForm.hospitalId} onChange={(e) => setConvertForm({ ...convertForm, hospitalId: e.target.value })}>
                      <option value="">{t('Select hospital')}</option>
                      {hospitals.map((h) => <option key={h._id} value={h._id}>{h.name} ({h.code})</option>)}
                    </select>
                  </div>
                ) : (
                  <>
                    <div className="saas-field">
                      <label htmlFor="conv-hname">{t('Registered Hospital Name *')}</label>
                      <input id="conv-hname" className="saas-input" required value={convertForm.hospitalName} onChange={(e) => setConvertForm({ ...convertForm, hospitalName: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="conv-hemail">{t('Hospital Email *')}</label>
                      <input id="conv-hemail" type="email" className="saas-input" required value={convertForm.hospitalEmail} onChange={(e) => setConvertForm({ ...convertForm, hospitalEmail: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="conv-hphone">{t('Hospital Phone')}</label>
                      <input id="conv-hphone" className="saas-input" value={convertForm.hospitalPhone} onChange={(e) => setConvertForm({ ...convertForm, hospitalPhone: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label htmlFor="conv-hgst">{t('GSTIN (Optional)')}</label>
                      <input id="conv-hgst" className="saas-input" value={convertForm.gstin} onChange={(e) => setConvertForm({ ...convertForm, gstin: e.target.value })} />
                    </div>
                    <div className="saas-field full">
                      <label htmlFor="conv-haddr">{t('Billing Address')}</label>
                      <input id="conv-haddr" className="saas-input" value={convertForm.hospitalAddress} onChange={(e) => setConvertForm({ ...convertForm, hospitalAddress: e.target.value })} />
                    </div>
                  </>
                )}

                <div className="saas-form-actions">
                  <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setConvertQuotationTarget(null)}>{t('Cancel')}</button>
                  <button
                    type="button"
                    className="saas-btn saas-btn-primary"
                    onClick={() => {
                      if (convertForm.mode === 'link_existing') {
                        if (!convertForm.hospitalId) { toast.error(t('Select a hospital to link')); return }
                        setConvertStep(3)
                      } else {
                        if (!convertForm.hospitalName.trim() || !convertForm.hospitalEmail.trim()) { toast.error(t('Hospital name and email are required')); return }
                        setConvertStep(2)
                      }
                    }}
                  >
                    {t('Next')}
                  </button>
                </div>
              </div>
            )}

            {convertStep === 2 && (
              <div className="saas-form-grid">
                <div className="saas-field">
                  <label htmlFor="conv-aname">{t('Administrator Full Name *')}</label>
                  <input id="conv-aname" className="saas-input" required value={convertForm.adminName} onChange={(e) => setConvertForm({ ...convertForm, adminName: e.target.value })} />
                </div>
                <div className="saas-field">
                  <label htmlFor="conv-aemail">{t('Administrator Email *')}</label>
                  <input id="conv-aemail" type="email" className="saas-input" required value={convertForm.adminEmail} onChange={(e) => setConvertForm({ ...convertForm, adminEmail: e.target.value })} />
                </div>
                <div className="saas-field">
                  <label htmlFor="conv-aphone">{t('Administrator Mobile')}</label>
                  <input id="conv-aphone" className="saas-input" value={convertForm.adminPhone} onChange={(e) => setConvertForm({ ...convertForm, adminPhone: e.target.value })} />
                </div>
                <div className="saas-field">
                  <label htmlFor="conv-apass">{t('Password (min 8 chars) *')}</label>
                  <input id="conv-apass" type="password" minLength={8} className="saas-input" required value={convertForm.adminPassword} onChange={(e) => setConvertForm({ ...convertForm, adminPassword: e.target.value })} />
                </div>
                <div className="saas-field full">
                  <label htmlFor="conv-acpass">{t('Confirm Password *')}</label>
                  <input id="conv-acpass" type="password" minLength={8} className="saas-input" required value={convertForm.adminConfirmPassword} onChange={(e) => setConvertForm({ ...convertForm, adminConfirmPassword: e.target.value })} />
                </div>
                <div className="saas-form-actions">
                  <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setConvertStep(1)}>{t('Back')}</button>
                  <button
                    type="button"
                    className="saas-btn saas-btn-primary"
                    onClick={() => {
                      if (!convertForm.adminName.trim() || !convertForm.adminEmail.trim() || convertForm.adminPassword.length < 8) {
                        toast.error(t('Administrator name, email, and 8+ character password are required'))
                        return
                      }
                      if (convertForm.adminPassword !== convertForm.adminConfirmPassword) {
                        toast.error(t('Passwords do not match'))
                        return
                      }
                      setConvertStep(3)
                    }}
                  >
                    {t('Next: Review Agreement')}
                  </button>
                </div>
              </div>
            )}

            {convertStep === 3 && (
              <div className="saas-form-grid">
                <div className="saas-summary-panel">
                  <div className="saas-summary-row"><span>{t('Hospital')}</span><strong>{convertForm.mode === 'link_existing' ? (hospitals.find((h) => h._id === convertForm.hospitalId)?.name || t('Linked Hospital')) : `${convertForm.hospitalName} (${t('Pending Activation')})`}</strong></div>
                  <div className="saas-summary-row"><span>{t('Licensing Model')}</span><strong style={{ textTransform: 'capitalize' }}>{t(convertQuotationTarget.licensingModel.replace(/_/g, ' '))}</strong></div>
                  <div className="saas-summary-row"><span>{t('Resource Limits')}</span><strong>{convertQuotationTarget.limits?.maxDoctors ?? 20} {t('Docs')} · {convertQuotationTarget.limits?.maxUsers ?? 50} {t('Staff')} · {convertQuotationTarget.limits?.maxBeds ?? 100} {t('Beds')}</strong></div>
                  <div className="saas-summary-row total"><span>{t('Total Contract Value')}</span><span>{formatInr(convertQuotationTarget.totalPaise)}</span></div>
                  <div className="saas-summary-row"><span>{t('Advance Required')}</span><strong>{formatInr(convertQuotationTarget.advanceRequiredPaise)}</strong></div>
                </div>
                <div className="saas-checkbox-row">
                  <label className="saas-checkbox-label">
                    <input type="checkbox" checked={convertForm.allowActivationBeforeFullPayment} onChange={(e) => setConvertForm({ ...convertForm, allowActivationBeforeFullPayment: e.target.checked })} />
                    <span>{t('Allow license activation after advance payment (before full settlement)')}</span>
                  </label>
                </div>
                <div className="saas-form-actions">
                  <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setConvertStep(convertForm.mode === 'create_new' ? 2 : 1)}>{t('Back')}</button>
                  <button type="button" className="saas-btn saas-btn-primary" onClick={() => setConvertStep(4)}>{t('Next: Confirm')}</button>
                </div>
              </div>
            )}

            {convertStep === 4 && (
              <div className="saas-form-grid">
                <div className="saas-summary-panel">
                  <p style={{ margin: 0, fontSize: 13.5, color: '#334155' }}>
                    {convertForm.mode === 'create_new'
                      ? `${t('This will create')} ${convertForm.hospitalName} ${t('in a restricted pending-activation state, create Hospital Admin')} ${convertForm.adminEmail}, ${t('and issue the commercial agreement. Unrestricted workspace access remains blocked until payment/advance and license activation complete.')}`
                      : t('This will link the selected existing hospital and create the commercial agreement preserving all quotation terms.')}
                  </p>
                </div>
                <div className="saas-form-actions">
                  <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setConvertStep(3)}>{t('Back')}</button>
                  <button type="button" className="saas-btn saas-btn-primary" disabled={saving} onClick={handleConfirmConversion}>
                    {t(saving ? 'Converting...' : 'Confirm & Create Agreement')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Super Admin: Amend Agreement Activation Policy Modal */}
      {policyTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Amend Activation Policy')}>
          <form className="saas-modal" onSubmit={handleAmendActivationPolicy}>
            <div className="saas-card-header">
              <h3>{t('Amend Activation Policy')} — {policyTarget.agreementNumber}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPolicyTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field full">
                <label htmlFor="pol-mode">{t('Contractual Activation Policy')}</label>
                <select
                  id="pol-mode"
                  className="saas-select"
                  value={policyForm.allowActivationBeforeFullPayment ? 'advance' : 'full'}
                  onChange={(e) => setPolicyForm({ ...policyForm, allowActivationBeforeFullPayment: e.target.value === 'advance' })}
                >
                  <option value="advance">{t('Allow Activation After Verified Advance Payment')}</option>
                  <option value="full">{t('Require Full Payment Before Activation')}</option>
                </select>
              </div>
              <div className="saas-field full">
                <label htmlFor="pol-just">{t('Contractual Justification (Required for Audit) *')}</label>
                <input
                  id="pol-just"
                  required
                  minLength={5}
                  className="saas-input"
                  placeholder={t('e.g. Verified advance INR 5,000 received; remaining installments scheduled per approved deal.')}
                  value={policyForm.justification}
                  onChange={(e) => setPolicyForm({ ...policyForm, justification: e.target.value })}
                />
              </div>
              <div className="saas-checkbox-row">
                <label className="saas-checkbox-label">
                  <input type="checkbox" checked={policyForm.confirmed} onChange={(e) => setPolicyForm({ ...policyForm, confirmed: e.target.checked })} />
                  <span>{t('I confirm this contractual policy amendment is authorized and auditable.')}</span>
                </label>
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setPolicyTarget(null)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Updating...' : 'Save Policy Amendment')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Cancel Quotation Modal */}
      {cancelQuotationTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Cancel Quotation')}>
          <form className="saas-modal" onSubmit={handleCancelQuotation}>
            <div className="saas-card-header">
              <h3>{t('Cancel')} {cancelQuotationTarget.quotationNumber}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setCancelQuotationTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field full">
                <label htmlFor="quo-cancel-reason">{t('Cancellation Reason *')}</label>
                <input id="quo-cancel-reason" required className="saas-input" value={cancelQuotationReason} onChange={(e) => setCancelQuotationReason(e.target.value)} placeholder={t('e.g. Incorrect test entry / Superseded by revision')} />
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setCancelQuotationTarget(null)}>{t('Back')}</button>
                <button type="submit" className="saas-btn saas-btn-danger" disabled={saving}>{t(saving ? 'Cancelling...' : 'Confirm Cancel')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Manual Hospital Onboarding Modal */}
      {manualModalOpen && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Manual Hospital Onboarding')}>
          <form className="saas-modal" onSubmit={handleManualHospitalOnboard}>
            <div className="saas-card-header">
              <h3>{t('Manual Hospital Onboarding')}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setManualModalOpen(false)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field"><label>{t('Hospital Name *')}</label><input className="saas-input" required value={manualForm.hospitalName} onChange={(e) => setManualForm({ ...manualForm, hospitalName: e.target.value })} /></div>
              <div className="saas-field"><label>{t('Hospital Email *')}</label><input type="email" className="saas-input" required value={manualForm.hospitalEmail} onChange={(e) => setManualForm({ ...manualForm, hospitalEmail: e.target.value })} /></div>
              <div className="saas-field"><label>{t('Admin Full Name *')}</label><input className="saas-input" required value={manualForm.adminName} onChange={(e) => setManualForm({ ...manualForm, adminName: e.target.value })} /></div>
              <div className="saas-field"><label>{t('Admin Email *')}</label><input type="email" className="saas-input" required value={manualForm.adminEmail} onChange={(e) => setManualForm({ ...manualForm, adminEmail: e.target.value })} /></div>
              <div className="saas-field"><label>{t('Admin Password (min 8) *')}</label><input type="password" minLength={8} className="saas-input" required value={manualForm.adminPassword} onChange={(e) => setManualForm({ ...manualForm, adminPassword: e.target.value })} /></div>
              <div className="saas-field">
                <label>{t('License Type')}</label>
                <select className="saas-select" value={manualForm.licenseType} onChange={(e) => setManualForm({ ...manualForm, licenseType: e.target.value })}>
                  <option value="subscription">{t('Subscription')}</option>
                  <option value="lifetime_perpetual">{t('Lifetime / Perpetual')}</option>
                  <option value="fixed_term">{t('Fixed Term')}</option>
                </select>
              </div>
              <div className="saas-field full">
                <label>{t('Plan (Optional)')}</label>
                <select className="saas-select" value={manualForm.planId} onChange={(e) => setManualForm({ ...manualForm, planId: e.target.value })}>
                  <option value="">{t('Assign later')}</option>
                  {(overview?.plans || []).map((p) => <option key={p._id} value={p._id}>{p.name} ({p.planCode})</option>)}
                </select>
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setManualModalOpen(false)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Onboarding...' : 'Onboard Hospital')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Record Offline Payment Modal */}
      {offlineTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Record Offline Payment')}>
          <form className="saas-modal" onSubmit={handleRecordOfflinePayment}>
            <div className="saas-card-header">
              <h3>{t('Record Payment')} — {offlineTarget.agreementNumber}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setOfflineTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field"><label>{t('Amount (INR) *')}</label><input type="number" min={1} required className="saas-input" value={offlineForm.amountRupees} onChange={(e) => setOfflineForm({ ...offlineForm, amountRupees: e.target.value })} /></div>
              <div className="saas-field">
                <label>{t('Payment Mode')}</label>
                <select className="saas-select" value={offlineForm.paymentMethod} onChange={(e) => setOfflineForm({ ...offlineForm, paymentMethod: e.target.value })}>
                  <option value="neft">NEFT</option>
                  <option value="rtgs">RTGS</option>
                  <option value="imps">IMPS</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">{t('Bank Transfer')}</option>
                  <option value="cheque">{t('Cheque')}</option>
                  <option value="cash">{t('Cash')}</option>
                </select>
              </div>
              <div className="saas-field full"><label>{t('Bank / Transaction Reference *')}</label><input required className="saas-input" value={offlineForm.referenceNumber} onChange={(e) => setOfflineForm({ ...offlineForm, referenceNumber: e.target.value })} placeholder={t('UTR / Cheque / Receipt reference')} /></div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setOfflineTarget(null)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Recording...' : 'Record Verified Payment')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Edit Plan Modal */}
      {editingPlan && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Edit Subscription Plan')}>
          <form className="saas-modal saas-modal-lg" onSubmit={handleSaveEditedPlan}>
            <div className="saas-card-header">
              <div>
                <h3>{t('Edit Plan')}: {editingPlan.planCode}</h3>
                <span className="saas-subtext">{t('Changes apply to new purchases; historical contracts and invoices keep their snapshot.')}</span>
              </div>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setEditingPlan(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field">
                <label>{t('Plan Name')}</label>
                <input className="saas-input" required value={editingPlan.name} onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })} />
              </div>
              <div className="saas-field">
                <label>{t('License Type')}</label>
                <select className="saas-select" value={editingPlan.licensingModel || 'subscription'} onChange={(e) => setEditingPlan({ ...editingPlan, licensingModel: e.target.value })}>
                  <option value="subscription">{t('Recurring Subscription')}</option>
                  <option value="fixed_term">{t('Fixed-Term License')}</option>
                  <option value="lifetime_perpetual">{t('Lifetime / Perpetual License')}</option>
                  <option value="custom_enterprise">{t('Custom Enterprise')}</option>
                </select>
                <span className="saas-field-hint">{t('Switching between recurring and lifetime is blocked if active contracts exist.')}</span>
              </div>

              {editingPlan.licensingModel === 'lifetime_perpetual' ? (
                <div className="saas-section-box">
                  <h4>{t('Lifetime Perpetual License Pricing')}</h4>
                  <div className="saas-form-grid">
                    <div className="saas-field">
                      <label>{t('One-Time Software Price (INR)')}</label>
                      <input type="number" min={0} className="saas-input" value={editingPlan.oneTimeRupees || 0} onChange={(e) => setEditingPlan({ ...editingPlan, oneTimeRupees: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label>{t('Additional Setup Fee (INR)')}</label>
                      <input type="number" min={0} className="saas-input" value={editingPlan.setupFeeRupees || 0} onChange={(e) => setEditingPlan({ ...editingPlan, setupFeeRupees: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label>{t('GST (%)')}</label>
                      <input type="number" min={0} max={28} className="saas-input" value={editingPlan.gstRatePercent ?? 18} onChange={(e) => setEditingPlan({ ...editingPlan, gstRatePercent: e.target.value })} />
                    </div>
                    <div className="saas-field">
                      <label>{t('Lifetime Summary (Incl. GST)')}</label>
                      <div className="saas-input" style={{ display: 'flex', alignItems: 'center', background: '#ecfdf5', fontWeight: 700, color: '#065f46' }}>
                        {(() => {
                          const base = Number(editingPlan.oneTimeRupees || 0) + Number(editingPlan.setupFeeRupees || 0)
                          const gst = Math.round(base * (Number(editingPlan.gstRatePercent ?? 18) / 100))
                          return `${t('Total')}: ${formatInr((base + gst) * 100)} (GST ${formatInr(gst * 100)})`
                        })()}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="saas-field">
                    <label>{t('Monthly Fee (INR)')}</label>
                    <input type="number" min={0} className="saas-input" value={editingPlan.monthlyRupees} onChange={(e) => setEditingPlan({ ...editingPlan, monthlyRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label>{t('Quarterly Fee (INR)')}</label>
                    <input type="number" min={0} className="saas-input" value={editingPlan.quarterlyRupees || 0} onChange={(e) => setEditingPlan({ ...editingPlan, quarterlyRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label>{t('Yearly Fee (INR)')}</label>
                    <input type="number" min={0} className="saas-input" value={editingPlan.yearlyRupees} onChange={(e) => setEditingPlan({ ...editingPlan, yearlyRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label>{t('One-Time Setup Fee (INR)')}</label>
                    <input type="number" min={0} className="saas-input" value={editingPlan.setupFeeRupees} onChange={(e) => setEditingPlan({ ...editingPlan, setupFeeRupees: e.target.value })} />
                  </div>
                  <div className="saas-field">
                    <label>{t('GST (%)')}</label>
                    <input type="number" min={0} max={28} className="saas-input" value={editingPlan.gstRatePercent} onChange={(e) => setEditingPlan({ ...editingPlan, gstRatePercent: e.target.value })} />
                  </div>
                </>
              )}

              {editingPlan.licensingModel !== 'lifetime_perpetual' && (
                <div className="saas-section-box">
                  <h4>{t('Free Trial Settings')}</h4>
                  <div className="saas-form-grid">
                    <div className="saas-field">
                      <label className="saas-checkbox-label" style={{ marginTop: 6 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(editingPlan.freeTrialEnabled)}
                          onChange={(e) => setEditingPlan({ ...editingPlan, freeTrialEnabled: e.target.checked })}
                        />
                        <span>{t('Enable Free Trial')}</span>
                      </label>
                      <span className="saas-field-hint">{t('Applies only to new trials; existing hospital subscriptions and contracts remain unchanged.')}</span>
                    </div>
                    {editingPlan.freeTrialEnabled ? (
                      <div className="saas-field">
                        <label>{t('Free Trial (Days)')}</label>
                        <input type="number" min={1} max={365} className="saas-input" value={editingPlan.trialDays ?? 7} onChange={(e) => setEditingPlan({ ...editingPlan, trialDays: e.target.value })} />
                      </div>
                    ) : (
                      <div className="saas-field">
                        <span className="saas-field-hint" style={{ marginTop: 8 }}>{t('No free trial; new subscriptions start with immediate payment.')}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="saas-field">
                <label>{t('Public Visibility')}</label>
                <select className="saas-select" value={editingPlan.publicationStatus || 'draft'} onChange={(e) => setEditingPlan({ ...editingPlan, publicationStatus: e.target.value })}>
                  <option value="draft">{t('Draft (Private)')}</option>
                  <option value="published">{t('Published (Live)')}</option>
                  <option value="archived">{t('Archived')}</option>
                </select>
              </div>

              <div className="saas-section-box">
                <h4>{t('Resource Limits')}</h4>
                <div className="saas-form-grid">
                  <div className="saas-field">
                    <label>{t('Max Doctors')}</label>
                    <input type="number" min={1} className="saas-input" value={editingPlan.maxDoctors ?? 10} onChange={(e) => setEditingPlan({ ...editingPlan, maxDoctors: e.target.value })} />
                    <span className="saas-field-hint">{t('Maximum active doctor profiles allowed (min 1).')}</span>
                  </div>
                  <div className="saas-field">
                    <label>{t('Max Staff Users')}</label>
                    <input type="number" min={1} className="saas-input" value={editingPlan.maxUsers ?? 25} onChange={(e) => setEditingPlan({ ...editingPlan, maxUsers: e.target.value })} />
                    <span className="saas-field-hint">{t('Total active staff login accounts (min 1).')}</span>
                  </div>
                  <div className="saas-field">
                    <label>{t('Max Hospital Beds')}</label>
                    <input type="number" min={0} className="saas-input" value={editingPlan.maxBeds ?? 50} onChange={(e) => setEditingPlan({ ...editingPlan, maxBeds: e.target.value })} />
                    <span className="saas-field-hint">{t('Active inpatient beds. Enter 0 for unlimited.')}</span>
                  </div>
                  <div className="saas-field">
                    <label>{t('Cloud Storage Quota (GB)')}</label>
                    <input type="number" min={0} step="0.5" className="saas-input" value={editingPlan.maxStorageGb ?? 5} onChange={(e) => setEditingPlan({ ...editingPlan, maxStorageGb: e.target.value })} />
                    <span className="saas-field-hint">{t('Private S3/R2 medical document quota. Enter 0 for unlimited.')}</span>
                  </div>
                </div>
              </div>

              <div className="saas-section-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <h4>{t('Included Modules')} ({Array.isArray(editingPlan.enabledModules) ? editingPlan.enabledModules.length : 0})</h4>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setEditingPlan({ ...editingPlan, enabledModules: [...BASIC_PRESET_MODULES] })}>Basic</button>
                    <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setEditingPlan({ ...editingPlan, enabledModules: [...PRO_PRESET_MODULES] })}>Pro</button>
                    <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setEditingPlan({ ...editingPlan, enabledModules: [...ALL_PRESET_MODULES] })}>{t('All')}</button>
                  </div>
                </div>
                <div className="saas-module-grid">
                  {HMS_MODULE_CATALOG.map((m) => {
                    const checked = Array.isArray(editingPlan.enabledModules) && editingPlan.enabledModules.includes(m.key)
                    return (
                      <label key={m.key} className="saas-module-item">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const cur = Array.isArray(editingPlan.enabledModules) ? editingPlan.enabledModules : []
                            setEditingPlan({
                              ...editingPlan,
                              enabledModules: e.target.checked ? [...new Set([...cur, m.key])] : cur.filter((x) => x !== m.key),
                            })
                          }}
                        />
                        <span>{t(m.label)}</span>
                      </label>
                    )
                  })}
                </div>
              </div>

              <div className="saas-checkbox-row">
                <label className="saas-checkbox-label">
                  <input type="checkbox" checked={Boolean(editingPlan.allowDirectPurchase)} onChange={(e) => setEditingPlan({ ...editingPlan, allowDirectPurchase: e.target.checked })} />
                  <span>{t('Allow Self-Service Purchase')}</span>
                </label>
                <label className="saas-checkbox-label">
                  <input type="checkbox" checked={Boolean(editingPlan.isRecommended)} onChange={(e) => setEditingPlan({ ...editingPlan, isRecommended: e.target.checked })} />
                  <span>{t('Recommended')}</span>
                </label>
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setEditingPlan(null)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Saving...' : 'Save Changes')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Public Pricing Preview Modal */}
      {previewModalOpen && overview && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Public Pricing Preview')}>
          <div className="saas-modal saas-modal-lg">
            <div className="saas-card-header">
              <div>
                <h3>{t('Public Pricing Preview')}</h3>
                <span className="saas-subtext">{t('Live preview of plans currently marked Published (excluding drafts & test plans).')}</span>
              </div>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setPreviewModalOpen(false)}><X size={14} /></button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              {['monthly', 'quarterly', 'yearly'].map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`saas-btn saas-btn-sm ${previewCycle === c ? 'saas-btn-primary' : 'saas-btn-secondary'}`}
                  onClick={() => setPreviewCycle(c)}
                  style={{ textTransform: 'capitalize' }}
                >
                  {t(c)}
                </button>
              ))}
              <a href="/services#pricing" target="_blank" rel="noreferrer" className="saas-btn saas-btn-secondary saas-btn-sm" style={{ marginLeft: 'auto' }}>
                {t('Open Live Page')} ↗
              </a>
            </div>
            <div className="saas-grid-2">
              {(overview.plans || [])
                .filter((p) => p.publicationStatus === 'published' && p.isActive !== false && !p.isTestPlan)
                .map((p) => {
                  const isLife = p.licensingModel === 'lifetime_perpetual'
                  const base = isLife ? p.oneTimePaise : p.billingCycles?.[`${previewCycle}Paise`]
                  return (
                    <div key={p._id} className="saas-section-box">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong>{p.name} ({p.planCode})</strong>
                        {p.isRecommended && <span className="saas-badge active">{t('Recommended')}</span>}
                      </div>
                      <div style={{ fontSize: 20, fontWeight: 700, color: '#0f172a' }}>
                        {formatInr(base)} <span style={{ fontSize: 12, fontWeight: 500, color: '#64748b' }}>{isLife ? t('one-time') : `/ ${t(previewCycle)}`}</span>
                      </div>
                      <span className="saas-field-hint">
                        +{p.gstRatePercent ?? 18}% GST · {t('Setup')}: {formatInr(p.setupFeePaise)} · {(p.enabledModules || []).length} {t('modules')}
                      </span>
                    </div>
                  )
                })}
            </div>
          </div>
        </div>
      )}

      {/* Super Admin: Manage Subscription Modal */}
      {managingSub && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Manage Hospital Subscription')}>
          <form className="saas-modal" onSubmit={handleUpdateSubscription}>
            <div className="saas-card-header">
              <h3>{t('Manage')} {managingSub.subscriptionId}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setManagingSub(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field">
                <label>{t('Status')}</label>
                <select className="saas-select" value={managingSub.status} onChange={(e) => setManagingSub({ ...managingSub, status: e.target.value })}>
                  <option value="trialing">{t('Trialing')}</option>
                  <option value="active">{t('Active')}</option>
                  <option value="past_due">{t('Past Due')}</option>
                  <option value="grace_period">{t('Grace Period')}</option>
                  <option value="expired">{t('Expired')}</option>
                  <option value="cancelled">{t('Cancelled')}</option>
                </select>
              </div>
              <div className="saas-field">
                <label>{t('Discount (%)')}</label>
                <input type="number" min={0} max={100} className="saas-input" value={managingSub.discountPercent} onChange={(e) => setManagingSub({ ...managingSub, discountPercent: e.target.value })} />
              </div>
              <div className="saas-field">
                <label>{t('Period End / Renewal Date')}</label>
                <input type="date" className="saas-input" value={managingSub.currentPeriodEndDate} onChange={(e) => setManagingSub({ ...managingSub, currentPeriodEndDate: e.target.value })} />
              </div>
              <div className="saas-field">
                <label>{t('Grace End Date')}</label>
                <input type="date" className="saas-input" value={managingSub.graceEndsAtDate} onChange={(e) => setManagingSub({ ...managingSub, graceEndsAtDate: e.target.value })} />
              </div>
              {(managingSub.trialStartAt || managingSub.trialEndAt) && (
                <div className="saas-section-box">
                  <h4>{t('Free Trial Settings')}</h4>
                  <div className="saas-form-grid">
                    <div className="saas-field">
                      <label>{t('Trial Start')}</label>
                      <div className="saas-input" style={{ display: 'flex', alignItems: 'center', background: '#f8fafc' }}>
                        {managingSub.trialStartAt ? formatDate(managingSub.trialStartAt) : '—'}
                      </div>
                    </div>
                    <div className="saas-field">
                      <label>{t('Trial Expiry')}</label>
                      <div className="saas-input" style={{ display: 'flex', alignItems: 'center', background: '#f8fafc' }}>
                        {managingSub.trialEndAt ? formatDate(managingSub.trialEndAt) : '—'}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <div className="saas-section-box" style={{ gridColumn: '1 / -1' }}>
                <div className="saas-card-header" style={{ marginBottom: 8 }}>
                  <h4 style={{ margin: 0 }}>{t('Module Entitlement Override')} ({(managingSub.enabledModulesOverride || []).length})</h4>
                  <button
                    type="button"
                    className="saas-btn saas-btn-secondary saas-btn-sm"
                    onClick={() => setManagingSub({ ...managingSub, enabledModulesOverride: [...ALL_PRESET_MODULES] })}
                  >
                    {t('Select All')}
                  </button>
                </div>
                <div className="saas-module-grid" style={{ maxHeight: 170, overflowY: 'auto' }}>
                  {HMS_MODULE_CATALOG.map((m) => {
                    const checked = (managingSub.enabledModulesOverride || []).includes(m.key)
                    return (
                      <label key={m.key} className="saas-checkbox-item">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const cur = managingSub.enabledModulesOverride || []
                            const next = e.target.checked ? [...new Set([...cur, m.key])] : cur.filter((x) => x !== m.key)
                            setManagingSub({ ...managingSub, enabledModulesOverride: next })
                          }}
                        />
                        <span>{t(m.label)}</span>
                      </label>
                    )
                  })}
                </div>
                <div className="saas-field" style={{ marginTop: 10 }}>
                  <label>{t('Entitlement Correction Reason (required if modules changed)')}</label>
                  <input
                    type="text"
                    className="saas-input"
                    placeholder={t('e.g. Enable missing discharges module for active Enterprise agreement')}
                    value={managingSub.entitlementReason || ''}
                    onChange={(e) => setManagingSub({ ...managingSub, entitlementReason: e.target.value })}
                  />
                </div>
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setManagingSub(null)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Saving...' : 'Update Subscription')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: SaaS Refund Modal */}
      {refundTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Issue SaaS Refund')}>
          <form className="saas-modal" onSubmit={handleCreateSaasRefund}>
            <div className="saas-card-header">
              <h3>{t('Refund')} {refundTarget.saasPaymentId}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setRefundTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field full">
                <label>{t('Refund Amount (INR)')}</label>
                <input type="number" step="0.01" min="1" required className="saas-input" value={refundForm.amountRupees} onChange={(e) => setRefundForm({ ...refundForm, amountRupees: e.target.value })} />
              </div>
              <div className="saas-field full">
                <label>{t('Reason')}</label>
                <input type="text" required className="saas-input" value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} />
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setRefundTarget(null)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Processing...' : 'Submit & Approve Refund')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Hospital Admin: Upgrade Request Modal */}
      {upgradeModalOpen && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label="Request License Upgrade">
          <form className="saas-modal" onSubmit={handleRequestUpgrade}>
            <div className="saas-card-header">
              <h3>{myData?.entitlement?.isPerpetual ? 'Request License Upgrade / Add Modules' : 'Request Plan Upgrade'}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setUpgradeModalOpen(false)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              {!myData?.entitlement?.isPerpetual && (myData?.availablePlans || []).length > 0 && (
                <>
                  <div className="saas-field full">
                    <label>Target Plan</label>
                    <select className="saas-select" required value={upgradeForm.planId} onChange={(e) => setUpgradeForm({ ...upgradeForm, planId: e.target.value })}>
                      {(myData?.availablePlans || []).map((p) => (
                        <option key={p._id} value={p._id}>{p.name} ({formatInr(p.billingCycles?.monthlyPaise)}/mo)</option>
                      ))}
                    </select>
                  </div>
                  <div className="saas-field full">
                    <label>Preferred Cycle</label>
                    <select className="saas-select" value={upgradeForm.billingCycle} onChange={(e) => setUpgradeForm({ ...upgradeForm, billingCycle: e.target.value })}>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly (3 Months)</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                </>
              )}
              <div className="saas-field full">
                <label>{myData?.entitlement?.isPerpetual ? 'Requested Modules / Limit Expansion *' : 'Notes for DIGISKY'}</label>
                <textarea
                  rows={3}
                  className="saas-textarea"
                  required={Boolean(myData?.entitlement?.isPerpetual)}
                  value={upgradeForm.note}
                  onChange={(e) => setUpgradeForm({ ...upgradeForm, note: e.target.value })}
                  placeholder={myData?.entitlement?.isPerpetual ? 'Specify additional modules, doctor/bed/storage expansion...' : 'Optional expansion requirements...'}
                />
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setUpgradeModalOpen(false)}>Cancel</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{saving ? 'Submitting...' : 'Submit Request'}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: AMC Details & Payment History Modal */}
      {amcViewTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Service Agreement Details')}>
          <div className="saas-modal" style={{ maxWidth: 640 }}>
            <div className="saas-card-header">
              <h3>{amcViewTarget.serviceAgreementNumber} — {amcViewTarget.title}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setAmcViewTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-summary-panel" style={{ marginBottom: 14 }}>
              <div className="saas-summary-row"><span>{t('Hospital')}</span><strong>{amcViewTarget.hospital?.name} ({amcViewTarget.hospital?.code})</strong></div>
              <div className="saas-summary-row"><span>{t('Validity')}</span><strong>{formatDate(amcViewTarget.startDate)} – {formatDate(amcViewTarget.endDate)}</strong></div>
              <div className="saas-summary-row"><span>{t('Base / GST')} ({amcViewTarget.gstRatePercent || 0}%)</span><strong>{formatInr(amcViewTarget.amountPaise)} + {formatInr(amcViewTarget.gstAmountPaise)}</strong></div>
              <div className="saas-summary-row total"><span>{t('Total / Paid')}</span><span>{formatInr(amcViewTarget.totalAmountPaise)} / {formatInr(amcViewTarget.amountPaidPaise)}</span></div>
              {amcViewTarget.renewalTerms && <div className="saas-summary-row"><span>{t('Terms')}</span><span>{amcViewTarget.renewalTerms}</span></div>}
              {amcViewTarget.cancellationReason && <div className="saas-summary-row"><span>{t('Cancellation Reason')}</span><span>{amcViewTarget.cancellationReason}</span></div>}
            </div>
            <h4 style={{ marginBottom: 8 }}>{t('Payment History')}</h4>
            <div className="saas-table-wrap">
              <table className="saas-table">
                <thead><tr><th>{t('ID')}</th><th>{t('Amount')}</th><th>{t('Status')}</th><th>{t('Action')}</th></tr></thead>
                <tbody>
                  {(overview?.payments || []).filter((p) => String(p.serviceAgreement) === String(amcViewTarget._id)).length === 0 ? (
                    <tr><td colSpan={4} className="saas-empty">{t('No payments recorded yet.')}</td></tr>
                  ) : (
                    (overview?.payments || []).filter((p) => String(p.serviceAgreement) === String(amcViewTarget._id)).map((p) => (
                      <tr key={p._id}>
                        <td><strong>{p.saasPaymentId}</strong><span className="saas-subtext">{p.offlineDetails?.referenceNumber || p.gatewayPaymentId || p.gatewayMode}</span></td>
                        <td>{formatInr(p.amountPaise)}</td>
                        <td><StatusBadge value={p.offlineDetails?.verificationStatus && p.offlineDetails.verificationStatus !== 'not_applicable' ? p.offlineDetails.verificationStatus : p.status} /></td>
                        <td>
                          {p.offlineDetails?.verificationStatus === 'pending' && (
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button type="button" className="saas-btn saas-btn-primary saas-btn-sm" onClick={() => handleVerifyServicePayment(amcViewTarget._id, p._id, 'verify')} disabled={saving}>{t('Verify')}</button>
                              <button type="button" className="saas-btn saas-btn-danger saas-btn-sm" onClick={() => handleVerifyServicePayment(amcViewTarget._id, p._id, 'reject')} disabled={saving}>{t('Reject')}</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin: Edit Service Agreement Modal */}
      {amcEditTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Edit Service Agreement')}>
          <form className="saas-modal" onSubmit={handleEditServiceAgreement}>
            <div className="saas-card-header">
              <h3>{t('Edit')} {amcEditTarget.serviceAgreementNumber}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setAmcEditTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field full"><label>{t('Title')}</label><input className="saas-input" required value={amcEditForm.title} onChange={(e) => setAmcEditForm({ ...amcEditForm, title: e.target.value })} /></div>
              <div className="saas-field"><label>{t('End Date')}</label><input type="date" className="saas-input" value={amcEditForm.endDate} onChange={(e) => setAmcEditForm({ ...amcEditForm, endDate: e.target.value })} /></div>
              <div className="saas-field"><label>{t('Next Renewal Date')}</label><input type="date" className="saas-input" value={amcEditForm.nextRenewalDate} onChange={(e) => setAmcEditForm({ ...amcEditForm, nextRenewalDate: e.target.value })} /></div>
              <div className="saas-field">
                <label>{t('Agreement Status')}</label>
                <select className="saas-select" value={amcEditForm.status} onChange={(e) => setAmcEditForm({ ...amcEditForm, status: e.target.value })}>
                  <option value="active">{t('Active')}</option>
                  <option value="expiring_soon">{t('Expiring Soon')}</option>
                  <option value="expired">{t('Expired')}</option>
                </select>
              </div>
              <div className="saas-field">
                <label>{t('Payment Status')}</label>
                <select className="saas-select" value={amcEditForm.paymentStatus} onChange={(e) => setAmcEditForm({ ...amcEditForm, paymentStatus: e.target.value })}>
                  <option value="pending">{t('Pending')}</option>
                  <option value="paid">{t('Paid')}</option>
                  <option value="overdue">{t('Overdue')}</option>
                </select>
              </div>
              <div className="saas-field full"><label>{t('Renewal Terms')}</label><textarea rows={2} className="saas-textarea" value={amcEditForm.renewalTerms} onChange={(e) => setAmcEditForm({ ...amcEditForm, renewalTerms: e.target.value })} /></div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setAmcEditTarget(null)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Saving...' : 'Save Changes')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Record Service Agreement Offline Payment Modal */}
      {amcPayTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Record Service Payment')}>
          <form className="saas-modal" onSubmit={handleRecordServicePayment}>
            <div className="saas-card-header">
              <h3>{t('Record Payment')} — {amcPayTarget.serviceAgreementNumber}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setAmcPayTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field"><label>{t('Amount (INR) *')}</label><input type="number" min={1} required className="saas-input" value={amcPayForm.amountRupees} onChange={(e) => setAmcPayForm({ ...amcPayForm, amountRupees: e.target.value })} /></div>
              <div className="saas-field">
                <label>{t('Payment Mode')}</label>
                <select className="saas-select" value={amcPayForm.paymentMethod} onChange={(e) => setAmcPayForm({ ...amcPayForm, paymentMethod: e.target.value })}>
                  <option value="neft">NEFT</option>
                  <option value="rtgs">RTGS</option>
                  <option value="imps">IMPS</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">{t('Bank Transfer')}</option>
                  <option value="cheque">{t('Cheque')}</option>
                  <option value="cash">{t('Cash')}</option>
                </select>
              </div>
              <div className="saas-field full"><label>{t('UTR / Reference Number *')}</label><input className="saas-input" required value={amcPayForm.referenceNumber} onChange={(e) => setAmcPayForm({ ...amcPayForm, referenceNumber: e.target.value })} /></div>
              <div className="saas-field full"><label>{t('Note')}</label><input className="saas-input" value={amcPayForm.evidenceNote} onChange={(e) => setAmcPayForm({ ...amcPayForm, evidenceNote: e.target.value })} /></div>
              <div className="saas-checkbox-row">
                <label className="saas-checkbox-label">
                  <input type="checkbox" checked={amcPayForm.verifyImmediately} onChange={(e) => setAmcPayForm({ ...amcPayForm, verifyImmediately: e.target.checked })} />
                  <span>{t('Mark Verified Immediately')}</span>
                </label>
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setAmcPayTarget(null)}>{t('Cancel')}</button>
                <button type="submit" className="saas-btn saas-btn-primary" disabled={saving}>{t(saving ? 'Recording...' : 'Record Payment')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin: Cancel Service Agreement Modal */}
      {amcCancelTarget && (
        <div className="saas-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Cancel Service Agreement')}>
          <form className="saas-modal" onSubmit={handleCancelServiceAgreement}>
            <div className="saas-card-header">
              <h3>{t('Cancel')} {amcCancelTarget.serviceAgreementNumber}</h3>
              <button type="button" className="saas-btn saas-btn-secondary saas-btn-sm" onClick={() => setAmcCancelTarget(null)}><X size={14} /></button>
            </div>
            <div className="saas-form-grid">
              <div className="saas-field full">
                <label>{t('Cancellation Reason (min 5 chars) *')}</label>
                <textarea rows={3} minLength={5} required className="saas-textarea" value={amcCancelReason} onChange={(e) => setAmcCancelReason(e.target.value)} placeholder={t('e.g., Duplicate submission or replaced by updated AMC')} />
              </div>
              <div className="saas-form-actions">
                <button type="button" className="saas-btn saas-btn-secondary" onClick={() => setAmcCancelTarget(null)}>{t('Keep Agreement')}</button>
                <button type="submit" className="saas-btn saas-btn-danger" disabled={saving}>{t(saving ? 'Cancelling...' : 'Confirm Cancellation')}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel Auto-Renewal?"
        message="Your AutoPay mandate will be cancelled so no future automatic charges occur. Your existing paid software license will remain active until the end of the current billing period."
        confirmLabel="Cancel Auto-Renewal"
        onConfirm={handleCancelSubscription}
        onCancel={() => setConfirmCancel(false)}
      />
    </div>
  )
}
