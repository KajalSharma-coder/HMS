import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRightLeft,
  BedDouble,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock3,
  Download,
  Edit3,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Stethoscope,
  UserCheck,
  UserPlus,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { hospitalService } from '../../services/hospital.service'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import { formatCurrency, formatDate, formatNumber } from '../../i18n/messages'
import { Modal } from '../ui/Modal'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import './AdmissionDischarge.css'

const statusTone = {
  requested: 'warning',
  under_review: 'info',
  approved: 'info',
  on_hold: 'danger',
  admitted: 'success',
  discharged: 'neutral',
  completed: 'success',
  cleared: 'success',
  not_applicable: 'neutral',
  exceptional_override: 'warning',
  rejected: 'danger',
  cancelled: 'neutral',
  pending: 'warning',
  paid: 'success',
  partially_paid: 'info',
}

function getPendingClearanceKeys(d) {
  const c = d?.clearances || {}
  const pending = []
  if (d?.doctorApproval === 'pending') pending.push('clinical')
  if ((c.nursing?.status || 'pending') === 'pending') pending.push('nursing')
  if (c.pharmacy?.status === 'pending') pending.push('pharmacy')
  const billSt = c.billing?.status || (Number(d?.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending')
  if (billSt === 'pending') pending.push('billing')
  if (c.insurance?.status === 'pending') pending.push('insurance')
  if (!d?.documentsComplete && !d?.isFinalizedSummary) pending.push('summary')
  if ((c.handover?.status || 'pending') === 'pending') pending.push('handover')
  return pending
}

function getResponsibleDepartment(d) {
  if (!d) return 'Hospital Admin'
  if (d.status === 'completed') return 'Completed'
  if (d.status === 'cancelled' || d.status === 'rejected') return 'Closed'
  if (d.status === 'on_hold') return 'Hospital Admin'
  if (d.doctorApproval === 'pending') return 'Doctor'
  const c = d.clearances || {}
  if ((c.nursing?.status || 'pending') === 'pending') return 'Nursing'
  if (c.pharmacy?.status === 'pending') return 'Pharmacy'
  if (c.insurance?.status === 'pending') return 'Insurance'
  const billSt = c.billing?.status || (Number(d.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending')
  if (billSt === 'pending') return 'Accounts'
  if (!d.documentsComplete && !d.isFinalizedSummary) return 'Doctor'
  if ((c.handover?.status || 'pending') === 'pending') return 'Nursing'
  return 'Hospital Admin'
}

function getNextActionLabel(d) {
  if (!d) return 'Review'
  if (d.status === 'completed') return 'Download summary'
  if (d.status === 'cancelled') return 'Cancelled'
  if (d.status === 'rejected') return 'Rejected'
  if (d.status === 'on_hold') return 'Resume workflow'
  if (d.doctorApproval === 'pending') return 'Clinical approval'
  const c = d.clearances || {}
  if ((c.nursing?.status || 'pending') === 'pending') return 'Nursing checklist'
  if (c.pharmacy?.status === 'pending') return 'Pharmacy clearance'
  if (c.insurance?.status === 'pending') return 'Insurance clearance'
  const billSt = c.billing?.status || (Number(d.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending')
  if (billSt === 'pending') return 'Billing reconciliation'
  if (!d.documentsComplete && !d.isFinalizedSummary) return 'Finalize summary'
  if ((c.handover?.status || 'pending') === 'pending') return 'Patient handover'
  return 'Complete discharge'
}

function formatWaitingDuration(createdAt) {
  if (!createdAt) return '—'
  const diffMs = Math.max(0, Date.now() - new Date(createdAt).getTime())
  const mins = Math.floor(diffMs / 60000)
  const hrs = Math.floor(mins / 60)
  const days = Math.floor(hrs / 24)
  if (days > 0) return `${days}d ${hrs % 24}h`
  if (hrs > 0) return `${hrs}h ${mins % 60}m`
  return `${Math.max(1, mins)}m`
}

const titleFromKey = (value) => String(value || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const slugifyCategory = (label) => String(label || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 38) || `ward_${Date.now().toString(36)}`

export default function AdmissionDischargePage({ initialTab = 'overview', initialOpenWizard = false, initialStatus = '', initialAdmissionId = '', initialDischargeId = '' }) {
  const { user } = useAuth()
  const { config, t } = useCustomization()
  const superAdmin = user?.role === 'super_admin'
  const lang = config.language || 'en'
  const currency = user?.hospital?.settings?.currency || 'INR'

  const hasPerm = useCallback(
    (perm) => superAdmin || user?.permissions?.includes('*') || user?.permissions?.includes(perm),
    [superAdmin, user?.permissions]
  )
  const canViewAdmissions = hasPerm('admissions:view')
  const canViewDischarges =
    hasPerm('discharges:view') ||
    hasPerm('nursing:handover') ||
    hasPerm('nursing:manage') ||
    hasPerm('pharmacy:dispense') ||
    hasPerm('accounts:view') ||
    hasPerm('insurance:claims')
  const canCreateAdmission = hasPerm('admissions:create')
  const canEditAdmission = hasPerm('admissions:edit')
  const canManageAdmission = hasPerm('admissions:manage')
  const canApproveAdmission = hasPerm('admissions:approve') || canManageAdmission
  const canCreateDischarge = hasPerm('discharges:create')
  const canEditDischarge = hasPerm('discharges:edit')
  const canApproveDischarge = hasPerm('discharges:approve') || canEditDischarge
  const canManageDischarge = hasPerm('discharges:manage')
  const canEditBilling = hasPerm('accounts:edit') && ['super_admin', 'hospital_admin', 'accountant'].includes(user?.role)
  const canClearNursing = ['super_admin', 'hospital_admin', 'nursing_staff', 'ward_manager', 'doctor'].includes(user?.role) || hasPerm('nursing:handover') || hasPerm('nursing:manage')
  const canClearPharmacy = ['super_admin', 'hospital_admin', 'pharmacist'].includes(user?.role) || hasPerm('pharmacy:dispense') || hasPerm('pharmacy:manage')
  const canClearBilling = ['super_admin', 'hospital_admin', 'accountant'].includes(user?.role) || hasPerm('accounts:edit')
  const canClearInsurance = ['super_admin', 'hospital_admin', 'accountant'].includes(user?.role) || hasPerm('insurance:claims') || hasPerm('insurance:adjudicate') || hasPerm('insurance:manage')
  const canHoldOrCancel = ['super_admin', 'hospital_admin', 'ward_manager', 'doctor'].includes(user?.role) || canEditDischarge || canManageDischarge
  const canOverrideClearance = ['super_admin', 'hospital_admin', 'accountant'].includes(user?.role)
  const isDepartmentRole = ['doctor', 'nursing_staff', 'ward_manager', 'pharmacist', 'accountant'].includes(user?.role)

  const [tab, setTab] = useState(initialTab)
  useEffect(() => {
    if (initialTab === 'admissions' || initialTab === 'discharges' || initialTab === 'rooms' || initialTab === 'overview') {
      setTab(initialTab)
    }
  }, [initialTab])

  const [hospitals, setHospitals] = useState([])
  const [hospitalId, setHospitalId] = useState(user?.hospital?.id || '')
  const [hospitalDoc, setHospitalDoc] = useState(null)
  const [categories, setCategories] = useState([])
  const [rooms, setRooms] = useState([])
  const [admissions, setAdmissions] = useState([])
  const [discharges, setDischarges] = useState([])
  const [disSummary, setDisSummary] = useState(null)
  const [doctors, setDoctors] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  // Filters
  const [admSearch, setAdmSearch] = useState(initialAdmissionId || '')
  const [admStatus, setAdmStatus] = useState(initialStatus)
  const [disSearch, setDisSearch] = useState(initialDischargeId || '')
  const [disQueue, setDisQueue] = useState('all')
  const [disDeptFilter, setDisDeptFilter] = useState('all')
  const [disSort, setDisSort] = useState('newest')
  const [disPage, setDisPage] = useState(1)
  const [holdReason, setHoldReason] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [billingOverrideReason, setBillingOverrideReason] = useState('')
  const [clearanceNote, setClearanceNote] = useState('')
  const [trackerSecMenu, setTrackerSecMenu] = useState(false)
  const [trackerPrompt, setTrackerPrompt] = useState(null) // null | { type: 'hold'|'cancel'|'override', dept?: string }
  const [policyOpen, setPolicyOpen] = useState(false)
  const [policyForm, setPolicyForm] = useState({
    dischargeMode: 'simple',
    requireDepartmentClearances: false,
    requireBillingClearance: true,
    allowBillingOverride: false,
    bedReleaseStatus: 'cleaning',
  })
  const [dischargePolicy, setDischargePolicy] = useState({
    dischargeMode: 'simple',
    requireDepartmentClearances: false,
    requireBillingClearance: true,
    allowBillingOverride: false,
  })
  const [selectedRoomId, setSelectedRoomId] = useState('')

  // Modals
  const [catModal, setCatModal] = useState(null) // null | { mode: 'add'|'edit', data }
  const [roomModal, setRoomModal] = useState(null) // null | { mode: 'add'|'edit', data }
  const [bedModal, setBedModal] = useState(null) // null | { bed, room }
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardStep, setWizardStep] = useState(1)
  const [wizardForm, setWizardForm] = useState({
    patientQuery: '',
    patientResults: [],
    selectedPatient: null,
    registerMode: false,
    newPatient: { fullName: '', mobile: '', email: '', gender: 'female', age: '' },
    reason: '',
    diagnosis: '',
    assignedDoctor: '',
    isEmergency: false,
    guardianName: '',
    guardianMobile: '',
    preferredCategory: '',
    bed: '',
    admissionNotes: '',
  })
  const [approveModal, setApproveModal] = useState(null) // null | { admission, bed, assignedDoctor, diagnosis, admissionNotes }
  const [transferModal, setTransferModal] = useState(null) // null | { admission, bed }
  const [rejectModal, setRejectModal] = useState(null) // null | { admission, action: 'reject'|'cancel', reason }
  const [initDischargeOpen, setInitDischargeOpen] = useState(false)
  const [initDischargeForm, setInitDischargeForm] = useState(() => ({ admissionId: '', proposedDate: new Date().toISOString().slice(0, 10), reason: '', notes: '' }))
  const [dischargeModal, setDischargeModal] = useState(null) // null | discharge item
  const [docApprovalForm, setDocApprovalForm] = useState({ decision: 'approved', doctorNotes: '', dischargeInstructions: '', followUpRecommendations: '' })
  const [docForm, setDocForm] = useState({ treatmentsSummary: '', medicationInstructions: '', documentsComplete: false })
  const [billForm, setBillForm] = useState({ otherCharges: 0, discounts: 0 })
  const [confirmToggleRoom, setConfirmToggleRoom] = useState(null)

  const tenantParams = useMemo(() => (superAdmin && hospitalId ? { hospital: hospitalId } : {}), [superAdmin, hospitalId])

  useEffect(() => {
    if (!superAdmin) return
    hospitalService.getHospitals({ limit: 100 }).then(({ data }) => {
      const list = data.data.hospitals || []
      setHospitals(list)
      setHospitalId((prev) => prev || list[0]?._id || '')
    }).catch(() => toast.error(t('Could not load hospitals')))
  }, [superAdmin, t])

  const loadAll = useCallback(async () => {
    if (superAdmin && !hospitalId) { setLoading(false); return }
    setLoading(true)
    try {
      const requests = [
        canViewAdmissions ? api.get('/admissions/categories', { params: tenantParams }) : Promise.resolve({ data: { data: { categories: [] } } }),
        canViewAdmissions ? api.get('/admissions/rooms', { params: tenantParams }) : Promise.resolve({ data: { data: { rooms: [] } } }),
        canViewAdmissions ? api.get('/admissions', { params: tenantParams }) : Promise.resolve({ data: { data: { admissions: [] } } }),
        canViewDischarges ? api.get('/discharges', { params: tenantParams }) : Promise.resolve({ data: { data: { discharges: [] } } }),
        (hasPerm('doctors:view') || canApproveAdmission)
          ? api.get('/doctors', { params: { limit: 100, status: 'active', ...tenantParams } }).catch(() => ({ data: { data: { doctors: [] } } }))
          : Promise.resolve({ data: { data: { doctors: [] } } }),
        hospitalId
          ? api.get(`/hospitals/${hospitalId}`).catch(() => ({ data: { data: { hospital: null } } }))
          : Promise.resolve({ data: { data: { hospital: null } } }),
      ]
      const [catRes, roomRes, admRes, disRes, docRes, hospRes] = await Promise.all(requests)
      setCategories(catRes.data.data.categories || [])
      const loadedRooms = roomRes.data.data.rooms || []
      setRooms(loadedRooms)
      setSelectedRoomId((prev) => (prev && loadedRooms.some((r) => r._id === prev) ? prev : loadedRooms[0]?._id || ''))
      setAdmissions(admRes.data.data.admissions || [])
      setDischarges(disRes.data.data.discharges || [])
      setDisSummary(disRes.data.data.summary || null)
      if (disRes.data.data?.dischargePolicy) {
        setDischargePolicy(disRes.data.data.dischargePolicy)
      }
      setDoctors(docRes.data.data?.doctors || [])
      const loadedHosp = hospRes.data.data?.hospital || null
      setHospitalDoc(loadedHosp)
      if (loadedHosp?.settings) {
        const mode = loadedHosp.settings.dischargeMode || (loadedHosp.settings.requireDepartmentClearances ? 'advanced' : 'simple')
        setPolicyForm({
          dischargeMode: mode,
          requireDepartmentClearances: Boolean(loadedHosp.settings.requireDepartmentClearances),
          requireBillingClearance: loadedHosp.settings.requireBillingClearance !== false,
          allowBillingOverride: Boolean(loadedHosp.settings.allowBillingOverride),
          bedReleaseStatus: loadedHosp.settings.bedReleaseStatus === 'available' ? 'available' : 'cleaning',
        })
        setDischargePolicy({
          dischargeMode: mode,
          requireDepartmentClearances: Boolean(loadedHosp.settings.requireDepartmentClearances),
          requireBillingClearance: loadedHosp.settings.requireBillingClearance !== false,
          allowBillingOverride: Boolean(loadedHosp.settings.allowBillingOverride),
        })
      }
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not load admission & discharge data'))
    } finally {
      setLoading(false)
    }
  }, [superAdmin, hospitalId, tenantParams, canViewAdmissions, canViewDischarges, t])

  useEffect(() => { void loadAll() }, [loadAll])
  useEffect(() => {
    if (initialOpenWizard && !loading && categories.length && !wizardOpen) {
      openNewAdmissionWizard()
    }
    // oxlint-disable-next-line react/set-state-in-effect, react-hooks/exhaustive-deps
  }, [initialOpenWizard, loading])

  const categoryByKey = useMemo(() => new Map(categories.map((c) => [c.key, c])), [categories])
  const categoryLabel = useCallback((key) => {
    const c = categoryByKey.get(key)
    if (!c) return titleFromKey(key)
    return lang === 'hi' && c.labelHi ? c.labelHi : t(c.label)
  }, [categoryByKey, lang])

  // Real bed & overview aggregations
  const allBeds = useMemo(() => rooms.flatMap((r) => (r.beds || []).map((b) => ({ ...b, roomObj: r }))), [rooms])
  const activeBeds = useMemo(() => rooms.filter((r) => r.isActive).flatMap((r) => r.beds || []), [rooms])
  const totalBedsCount = activeBeds.length
  const availableBedsCount = activeBeds.filter((b) => b.status === 'available').length
  const occupiedBedsCount = activeBeds.filter((b) => b.status === 'occupied').length
  const pendingAdmissionsList = useMemo(
    () => admissions.filter((a) => ['requested', 'under_review', 'approved'].includes(a.status)),
    [admissions]
  )
  const upcomingDischargesList = useMemo(
    () => discharges.filter((d) => ['requested', 'approved'].includes(d.status)),
    [discharges]
  )

  const wardSummary = useMemo(() => {
    return categories.map((cat) => {
      const catRooms = rooms.filter((r) => r.category === cat.key && r.isActive)
      const beds = catRooms.flatMap((r) => r.beds || [])
      const total = beds.length
      const available = beds.filter((b) => b.status === 'available').length
      const occupied = beds.filter((b) => b.status === 'occupied').length
      const reserved = beds.filter((b) => b.status === 'reserved').length
      const pct = total ? Math.round(((occupied + reserved) / total) * 100) : 0
      return { ...cat, total, available, occupied, reserved, pct, roomCount: catRooms.length }
    })
  }, [categories, rooms])

  const availableBedsList = useMemo(
    () => allBeds.filter((b) => b.roomObj?.isActive && b.status === 'available'),
    [allBeds]
  )

  // Filtered admissions
  const filteredAdmissions = useMemo(() => {
    const q = admSearch.trim().toLowerCase()
    return admissions.filter((a) => {
      if (admStatus && a.status !== admStatus) return false
      if (!q) return true
      return (
        a.admissionId?.toLowerCase().includes(q) ||
        a.patient?.fullName?.toLowerCase().includes(q) ||
        a.patient?.patientId?.toLowerCase().includes(q) ||
        a.assignedDoctor?.fullName?.toLowerCase().includes(q)
      )
    })
  }, [admissions, admSearch, admStatus])

  // Discharge queues
  const dischargeQueues = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10)
    const requested = discharges.filter((d) => d.status === 'requested')
    const clinical_pending = discharges.filter((d) => d.status === 'requested' && d.doctorApproval === 'pending')
    const clearance_pending = discharges.filter((d) => {
      if (['completed', 'rejected', 'cancelled', 'on_hold'].includes(d.status)) return false
      return getPendingClearanceKeys(d).some((k) => ['nursing', 'pharmacy', 'billing', 'insurance', 'handover'].includes(k))
    })
    const summary_pending = discharges.filter((d) => d.status === 'approved' && d.doctorApproval === 'approved' && !d.documentsComplete && !d.isFinalizedSummary)
    const ready = discharges.filter((d) => {
      if (!(d.status === 'approved' && d.doctorApproval === 'approved' && Boolean(d.documentsComplete))) return false
      const c = d.clearances || {}
      const requireDepts = dischargePolicy.dischargeMode === 'advanced' || Boolean(dischargePolicy.requireDepartmentClearances)
      if (requireDepts && ['nursing', 'pharmacy', 'insurance', 'handover'].some((k) => (c[k]?.status || 'pending') === 'pending')) {
        return false
      }
      if (dischargePolicy.requireBillingClearance !== false) {
        const pendingAmt = Number(d.billing?.pendingAmount || 0)
        const billSt = c.billing?.status || (pendingAmt === 0 ? 'cleared' : 'pending')
        if (pendingAmt > 0 && billSt !== 'exceptional_override') return false
      }
      return true
    })
    const on_hold = discharges.filter((d) => d.status === 'on_hold')
    const discharged_today = discharges.filter((d) => d.status === 'completed' && d.dischargedAt && new Date(d.dischargedAt).toISOString().slice(0, 10) === todayIso)
    const completed = discharges.filter((d) => d.status === 'completed')
    const cancelled = discharges.filter((d) => ['cancelled', 'rejected'].includes(d.status))
    const my_queue = discharges.filter((d) => {
      if (['completed', 'cancelled', 'rejected'].includes(d.status)) return false
      const role = user?.role
      if (role === 'doctor') return d.doctorApproval === 'pending' || (d.status === 'approved' && !d.documentsComplete && !d.isFinalizedSummary)
      if (role === 'nursing_staff' || role === 'ward_manager') return (d.clearances?.nursing?.status || 'pending') === 'pending' || (d.clearances?.handover?.status || 'pending') === 'pending'
      if (role === 'pharmacist') return d.clearances?.pharmacy?.status === 'pending'
      if (role === 'accountant') return (d.clearances?.billing?.status || (Number(d.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending')) === 'pending' || d.clearances?.insurance?.status === 'pending'
      return true
    })
    return { requested, clinical_pending, clearance_pending, summary_pending, ready, on_hold, discharged_today, completed, cancelled, my_queue, all: discharges }
  }, [discharges, dischargePolicy, user?.role])

  const filteredDischarges = useMemo(() => {
    const source = dischargeQueues[disQueue] || discharges
    const q = disSearch.trim().toLowerCase()
    const rows = source.filter((d) => {
      if (disDeptFilter !== 'all' && getResponsibleDepartment(d) !== disDeptFilter) return false
      if (!q) return true
      return (
        d.dischargeId?.toLowerCase().includes(q) ||
        d.patient?.fullName?.toLowerCase().includes(q) ||
        d.patient?.patientId?.toLowerCase().includes(q) ||
        d.admission?.admissionId?.toLowerCase().includes(q) ||
        d.doctor?.fullName?.toLowerCase().includes(q) ||
        d.admission?.bed?.bedNumber?.toLowerCase().includes(q)
      )
    })
    return [...rows].sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime()
      const tb = new Date(b.createdAt || 0).getTime()
      return disSort === 'waiting_desc' ? ta - tb : tb - ta
    })
  }, [dischargeQueues, disQueue, disSearch, disDeptFilter, disSort, discharges])

  const DIS_PAGE_SIZE = 15
  const disTotalPages = Math.max(1, Math.ceil(filteredDischarges.length / DIS_PAGE_SIZE))
  const pagedDischarges = useMemo(
    () => filteredDischarges.slice((disPage - 1) * DIS_PAGE_SIZE, disPage * DIS_PAGE_SIZE),
    [filteredDischarges, disPage]
  )

  // Handlers
  async function saveCategory(e) {
    e.preventDefault()
    if (!catModal || busy) return
    const { mode, data } = catModal
    const label = String(data.label || '').trim()
    if (label.length < 2) { toast.error(t('Enter a valid category name')); return }
    const dailyCharge = Number(data.dailyCharge)
    if (!Number.isFinite(dailyCharge) || dailyCharge < 0) { toast.error(t('Enter a valid daily charge')); return }

    let nextCategories = [...categories]
    if (mode === 'add') {
      let key = slugifyCategory(label)
      while (nextCategories.some((c) => c.key === key)) {
        key = `${key.slice(0, 32)}_${Math.floor(Math.random() * 90 + 10)}`
      }
      nextCategories.push({
        key,
        label,
        labelHi: String(data.labelHi || '').trim(),
        description: String(data.description || '').trim(),
        dailyCharge,
        requiresClinicalApproval: Boolean(data.requiresClinicalApproval),
        isActive: data.isActive !== false,
      })
    } else {
      nextCategories = nextCategories.map((c) => c.key === data.key ? {
        ...c,
        label,
        labelHi: String(data.labelHi || '').trim(),
        description: String(data.description || '').trim(),
        dailyCharge,
        requiresClinicalApproval: c.key === 'icu' || Boolean(data.requiresClinicalApproval),
        isActive: Boolean(data.isActive),
      } : c)
    }

    setBusy(true)
    try {
      await api.put('/admissions/categories', { categories: nextCategories, ...tenantParams })
      toast.success(mode === 'add' ? t('Ward category added') : t('Ward category updated'))
      setCatModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not save ward category'))
    } finally {
      setBusy(false)
    }
  }

  async function saveRoom(e) {
    e.preventDefault()
    if (!roomModal || busy) return
    const { mode, data } = roomModal
    const payload = {
      name: String(data.name || '').trim(),
      roomNumber: String(data.roomNumber || '').trim().toUpperCase(),
      category: data.category,
      floor: String(data.floor || '').trim(),
      capacity: Number(data.capacity),
      perDayCharge: Number(data.perDayCharge),
      isActive: data.isActive !== false,
      ...tenantParams,
    }
    setBusy(true)
    try {
      if (mode === 'add') {
        await api.post('/admissions/rooms', payload)
        toast.success(t('Room/ward created with generated beds'))
      } else {
        await api.put(`/admissions/rooms/${data._id}`, payload)
        toast.success(t('Room/ward updated'))
      }
      setRoomModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not save room/ward'))
    } finally {
      setBusy(false)
    }
  }

  async function toggleRoomStatus() {
    if (!confirmToggleRoom || busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/rooms/${confirmToggleRoom._id}/toggle-status`, tenantParams)
      toast.success(confirmToggleRoom.isActive ? t('Room deactivated') : t('Room activated'))
      setConfirmToggleRoom(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update room status'))
    } finally {
      setBusy(false)
    }
  }

  async function updateBedStatus(bedId, status) {
    if (busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/beds/${bedId}/status`, { status, ...tenantParams })
      toast.success(t('Bed status updated'))
      setBedModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update bed status'))
    } finally {
      setBusy(false)
    }
  }

  async function searchPatientsForWizard(query) {
    setWizardForm((f) => ({ ...f, patientQuery: query }))
    if (query.trim().length < 2) {
      setWizardForm((f) => ({ ...f, patientResults: [] }))
      return
    }
    try {
      const { data } = await api.get('/patients', { params: { search: query.trim(), limit: 8, ...tenantParams } })
      setWizardForm((f) => ({ ...f, patientResults: data.data?.patients || [] }))
    } catch {
      // ignore search typing errors
    }
  }

  async function registerPatientInWizard() {
    const p = wizardForm.newPatient
    if (!p.fullName.trim() || !p.mobile.trim()) {
      toast.error(t('Enter patient full name and mobile number'))
      return
    }
    setBusy(true)
    try {
      const { data } = await api.post('/patients', {
        fullName: p.fullName.trim(),
        mobile: p.mobile.trim(),
        email: p.email.trim() || undefined,
        gender: p.gender,
        age: p.age ? Number(p.age) : undefined,
        ...tenantParams,
      })
      const created = data.data?.patient || data.data
      setWizardForm((f) => ({ ...f, selectedPatient: created, registerMode: false }))
      toast.success(t('Patient registered'))
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not register patient'))
    } finally {
      setBusy(false)
    }
  }

  async function submitAdmissionWizard() {
    if (busy) return
    if (!wizardForm.selectedPatient?.patientId) {
      toast.error(t('Select or register a patient first'))
      setWizardStep(1)
      return
    }
    if (wizardForm.reason.trim().length < 5) {
      toast.error(t('Enter admission reason (min 5 characters)'))
      setWizardStep(2)
      return
    }
    if (!wizardForm.preferredCategory) {
      toast.error(t('Select a ward category'))
      setWizardStep(3)
      return
    }
    setBusy(true)
    try {
      await api.post('/admissions/manual', {
        patientId: wizardForm.selectedPatient.patientId,
        preferredCategory: wizardForm.preferredCategory,
        reason: wizardForm.reason.trim(),
        diagnosis: wizardForm.diagnosis.trim(),
        assignedDoctor: wizardForm.assignedDoctor || undefined,
        bed: wizardForm.bed || undefined,
        isEmergency: wizardForm.isEmergency,
        guardianName: wizardForm.guardianName.trim(),
        guardianMobile: wizardForm.guardianMobile.trim() || undefined,
        admissionNotes: wizardForm.admissionNotes.trim(),
        ...tenantParams,
      })
      toast.success(t('Admission created successfully'))
      setWizardOpen(false)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not create admission'))
    } finally {
      setBusy(false)
    }
  }

  async function reviewAdmission(admissionId, action, reason = '') {
    if (busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/${admissionId}/review`, { action, reason, ...tenantParams })
      toast.success(action === 'review' ? t('Marked under review') : t('Admission rejected'))
      setRejectModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update admission'))
    } finally {
      setBusy(false)
    }
  }

  async function cancelAdmission(admissionId, reason = '') {
    if (busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/${admissionId}/cancel`, { reason, ...tenantParams })
      toast.success(t('Admission cancelled'))
      setRejectModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not cancel admission'))
    } finally {
      setBusy(false)
    }
  }

  async function submitApproveModal(e) {
    e.preventDefault()
    if (!approveModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/${approveModal.admission.admissionId}/approve`, {
        bed: approveModal.bed,
        assignedDoctor: approveModal.assignedDoctor,
        diagnosis: approveModal.diagnosis,
        admissionNotes: approveModal.admissionNotes,
        ...tenantParams,
      })
      toast.success(t('Admission approved & bed reserved'))
      setApproveModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not approve admission'))
    } finally {
      setBusy(false)
    }
  }

  async function doctorApproveAdmission(admissionId) {
    if (busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/${admissionId}/doctor-approval`, tenantParams)
      toast.success(t('Clinical approval recorded'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not approve admission'))
    } finally {
      setBusy(false)
    }
  }

  async function admitPatient(admissionId) {
    if (busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/${admissionId}/admit`, tenantParams)
      toast.success(t('Patient admitted to bed'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not admit patient'))
    } finally {
      setBusy(false)
    }
  }

  async function submitTransfer(e) {
    e.preventDefault()
    if (!transferModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/admissions/${transferModal.admission.admissionId}/transfer`, {
        bed: transferModal.bed,
        ...tenantParams,
      })
      toast.success(t('Patient transferred to new bed'))
      setTransferModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not transfer patient'))
    } finally {
      setBusy(false)
    }
  }

  async function initiateDischarge(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      await api.post('/discharges', { ...initDischargeForm, ...tenantParams })
      toast.success(t('Discharge request initiated'))
      setInitDischargeOpen(false)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not initiate discharge'))
    } finally {
      setBusy(false)
    }
  }

  function openDischargeWorkflow(item) {
    setDischargeModal(item)
    setHoldReason('')
    setCancelReason('')
    setBillingOverrideReason('')
    setClearanceNote('')
    setDocApprovalForm({
      decision: item.doctorApproval === 'rejected' ? 'rejected' : 'approved',
      doctorNotes: item.doctorNotes || '',
      dischargeInstructions: item.dischargeInstructions || '',
      followUpRecommendations: item.followUpRecommendations || '',
    })
    setDocForm({
      treatmentsSummary: item.treatmentsSummary || '',
      medicationInstructions: item.medicationInstructions || '',
      documentsComplete: Boolean(item.documentsComplete),
    })
    setBillForm({
      otherCharges: Number(item.billing?.otherCharges || 0),
      discounts: Number(item.billing?.discounts || 0),
    })
  }

  async function refreshSelectedDischarge(dischargeId) {
    try {
      const res = await api.get(`/discharges/${dischargeId}`, { params: tenantParams })
      if (res.data?.data?.discharge) setDischargeModal(res.data.data.discharge)
    } catch {
      // ignore
    }
    await loadAll()
  }

  async function updateDepartmentClearance(department, status) {
    if (!dischargeModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/clearance`, {
        department,
        status,
        notes: clearanceNote.trim(),
        ...tenantParams,
      })
      toast.success(t('Clearance status updated'))
      setClearanceNote('')
      await refreshSelectedDischarge(dischargeModal.dischargeId)
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update clearance'))
    } finally {
      setBusy(false)
    }
  }

  async function overrideDepartmentClearance(department) {
    if (!dischargeModal || busy) return
    if (clearanceNote.trim().length < 5) {
      toast.error(t('Enter an override reason (min 5 characters) in the note box above'))
      return
    }
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/override`, {
        department,
        reason: clearanceNote.trim(),
        medicallyNecessary: department === 'billing',
        ...tenantParams,
      })
      toast.success(t('Exceptional override recorded'))
      setClearanceNote('')
      await refreshSelectedDischarge(dischargeModal.dischargeId)
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not apply override'))
    } finally {
      setBusy(false)
    }
  }

  async function placeDischargeOnHold() {
    if (!dischargeModal || busy) return
    if (holdReason.trim().length < 3) {
      toast.error(t('Enter a hold reason (min 3 characters)'))
      return
    }
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/hold`, {
        reason: holdReason.trim(),
        ...tenantParams,
      })
      toast.success(t('Discharge request placed on hold'))
      setHoldReason('')
      await refreshSelectedDischarge(dischargeModal.dischargeId)
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not place discharge on hold'))
    } finally {
      setBusy(false)
    }
  }

  async function resumeDischargeWorkflow() {
    if (!dischargeModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/resume`, tenantParams)
      toast.success(t('Discharge workflow resumed'))
      await refreshSelectedDischarge(dischargeModal.dischargeId)
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not resume discharge workflow'))
    } finally {
      setBusy(false)
    }
  }

  async function saveDischargePolicy(e) {
    e.preventDefault()
    if (!hospitalDoc?._id || busy) return
    setBusy(true)
    try {
      const res = await api.put(`/hospitals/${hospitalDoc._id}`, { settings: policyForm })
      setHospitalDoc(res.data?.data?.hospital || hospitalDoc)
      setDischargePolicy({
        dischargeMode: policyForm.dischargeMode,
        requireDepartmentClearances: Boolean(policyForm.requireDepartmentClearances),
        requireBillingClearance: Boolean(policyForm.requireBillingClearance),
        allowBillingOverride: Boolean(policyForm.allowBillingOverride),
      })
      toast.success(t('Discharge policy updated'))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update discharge policy'))
    } finally {
      setBusy(false)
    }
  }

  async function completeSimpleDischarge() {
    if (!dischargeModal || busy) return
    setBusy(true)
    try {
      await api.post(`/discharges/${dischargeModal.dischargeId}/simple-complete`, {
        doctorNotes: docApprovalForm.doctorNotes,
        dischargeInstructions: docApprovalForm.dischargeInstructions,
        followUpRecommendations: docApprovalForm.followUpRecommendations,
        treatmentsSummary: docForm.treatmentsSummary,
        medicationInstructions: docForm.medicationInstructions,
        ...(billingOverrideReason.trim() ? { billingOverrideReason: billingOverrideReason.trim(), medicallyNecessary: true } : {}),
        ...tenantParams,
      })
      toast.success(t('Patient discharged and bed updated'))
      setBillingOverrideReason('')
      setDischargeModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not complete simple discharge'))
    } finally {
      setBusy(false)
    }
  }

  async function cancelDischargeRequest() {
    if (!dischargeModal || busy) return
    if (cancelReason.trim().length < 3) {
      toast.error(t('Enter a cancellation reason (min 3 characters)'))
      return
    }
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/cancel`, {
        reason: cancelReason.trim(),
        ...tenantParams,
      })
      toast.success(t('Discharge request cancelled'))
      setDischargeModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not cancel discharge request'))
    } finally {
      setBusy(false)
    }
  }

  async function saveDoctorDischargeDecision(decision) {
    if (!dischargeModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/doctor-approval`, {
        ...docApprovalForm,
        decision,
        ...tenantParams,
      })
      toast.success(decision === 'approved' ? t('Discharge clinically approved') : t('Discharge rejected'))
      setDischargeModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update doctor approval'))
    } finally {
      setBusy(false)
    }
  }

  async function saveDischargeDocumentation() {
    if (!dischargeModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/documentation`, {
        ...docForm,
        ...tenantParams,
      })
      toast.success(t('Discharge documentation saved'))
      setDischargeModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not save documentation'))
    } finally {
      setBusy(false)
    }
  }

  async function saveDischargeBilling() {
    if (!dischargeModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/billing`, {
        otherCharges: Number(billForm.otherCharges || 0),
        discounts: Number(billForm.discounts || 0),
        ...tenantParams,
      })
      toast.success(t('Discharge billing updated'))
      setDischargeModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update billing'))
    } finally {
      setBusy(false)
    }
  }

  async function completeDischarge() {
    if (!dischargeModal || busy) return
    setBusy(true)
    try {
      await api.patch(`/discharges/${dischargeModal.dischargeId}/complete`, {
        ...tenantParams,
        ...(billingOverrideReason.trim() ? { billingOverrideReason: billingOverrideReason.trim() } : {}),
      })
      toast.success(t('Discharge completed and bed released'))
      setDischargeModal(null)
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not complete discharge'))
    } finally {
      setBusy(false)
    }
  }

  async function downloadDischargePdf(dischargeId) {
    try {
      const { data } = await api.get(`/discharges/${dischargeId}/summary.pdf`, { params: tenantParams, responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const a = document.createElement('a')
      a.href = url
      a.download = `${dischargeId}-summary.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not download summary'))
    }
  }

  function openNewAdmissionWizard() {
    const defaultCat = categories.find((c) => c.isActive)?.key || ''
    setWizardForm({
      patientQuery: '',
      patientResults: [],
      selectedPatient: null,
      registerMode: false,
      newPatient: { fullName: '', mobile: '', email: '', gender: 'female', age: '' },
      reason: '',
      diagnosis: '',
      assignedDoctor: doctors[0]?._id || '',
      isEmergency: false,
      guardianName: '',
      guardianMobile: '',
      preferredCategory: defaultCat,
      bed: '',
      admissionNotes: '',
    })
    setWizardStep(1)
    setWizardOpen(true)
  }

  const activeRoomsForSelectedCategory = useMemo(
    () => availableBedsList.filter((b) => !wizardForm.preferredCategory || b.category === wizardForm.preferredCategory),
    [availableBedsList, wizardForm.preferredCategory]
  )

  useEffect(() => {
    if (!wizardOpen) return
    if (!wizardForm.preferredCategory && categories.length) {
      const firstActive = categories.find((c) => c.isActive)?.key || ''
      if (firstActive) setWizardForm((f) => (f.preferredCategory ? f : { ...f, preferredCategory: firstActive }))
    }
  }, [wizardOpen, wizardForm.preferredCategory, categories])

  const selectedRoom = useMemo(
    () => rooms.find((r) => r._id === selectedRoomId) || rooms[0] || null,
    [rooms, selectedRoomId]
  )

  const admittedPatientsForDischarge = useMemo(
    () => admissions.filter((a) => a.status === 'admitted'),
    [admissions]
  )

  return (
    <div className="ad-page">
      <div className="ad-header">
        <div>
          <div className="date-line">
            <span className="status-dot" /> {t('INPATIENT CARE')} <span className="date-separator">/</span> {t('ADMISSION & DISCHARGE')}
          </div>
          <h1>{t('Admission & Discharge')}</h1>
          <p>{t('Manage inpatient admissions, ward beds, clinical approvals, and discharges.')}</p>
        </div>
        <div className="ad-header-actions">
          {superAdmin && (
            <select className="ad-select" style={{ width: 'auto', minWidth: 210 }} aria-label={t('Select hospital')} value={hospitalId} onChange={(e) => setHospitalId(e.target.value)}>
              {hospitals.map((h) => <option key={h._id} value={h._id}>{h.name}</option>)}
            </select>
          )}
          {canCreateAdmission && (
            <button type="button" className="primary-btn" onClick={openNewAdmissionWizard}>
              <Plus size={16} /> {t('Add Admission')}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}>
            <RefreshCw size={15} /> {t('Refresh')}
          </button>
        </div>
      </div>

      <nav className="ad-tabs" aria-label={t('Admission and discharge sections')}>
        <button type="button" className={`ad-tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>
          <Layers size={15} /> {t('Overview')}
        </button>
        {canViewAdmissions && (
          <button type="button" className={`ad-tab ${tab === 'admissions' ? 'active' : ''}`} onClick={() => setTab('admissions')}>
            <UserCheck size={15} /> {t('Admissions')}
            <span className="ad-tab-badge">{formatNumber(pendingAdmissionsList.length, lang)}</span>
          </button>
        )}
        {canViewAdmissions && (
          <button type="button" className={`ad-tab ${tab === 'rooms' ? 'active' : ''}`} onClick={() => setTab('rooms')}>
            <BedDouble size={15} /> {t('Rooms & Beds')}
            <span className="ad-tab-badge">{formatNumber(availableBedsCount, lang)}/{formatNumber(totalBedsCount, lang)}</span>
          </button>
        )}
        {canViewDischarges && (
          <button type="button" className={`ad-tab ${tab === 'discharges' ? 'active' : ''}`} onClick={() => setTab('discharges')}>
            <ClipboardCheck size={15} /> {t('Discharges')}
            <span className="ad-tab-badge">{formatNumber(upcomingDischargesList.length, lang)}</span>
          </button>
        )}
      </nav>

      {loading ? (
        <div className="ad-panel" role="status"><p>{t('Loading...')}</p></div>
      ) : (
        <>
          {/* TAB 1: OVERVIEW */}
          {tab === 'overview' && (
            <>
              <section className="stats-grid">
                <article className="stat-card">
                  <div className="stat-top"><span>{t('Total beds')}</span><span className="stat-icon blue"><BedDouble size={18} /></span></div>
                  <div className="stat-number">{formatNumber(totalBedsCount, lang)}</div>
                  <div className="stat-foot"><span className="stat-dot" />{formatNumber(rooms.filter((r) => r.isActive).length, lang)} {t('active rooms/wards')}</div>
                </article>
                <article className="stat-card">
                  <div className="stat-top"><span>{t('Available beds')}</span><span className="stat-icon teal"><CheckCircle2 size={18} /></span></div>
                  <div className="stat-number">{formatNumber(availableBedsCount, lang)}</div>
                  <div className="stat-foot"><span className="stat-dot" />{t('Ready for allocation')}</div>
                </article>
                <article className="stat-card">
                  <div className="stat-top"><span>{t('Occupied beds')}</span><span className="stat-icon violet"><UserCheck size={18} /></span></div>
                  <div className="stat-number">{formatNumber(occupiedBedsCount, lang)}</div>
                  <div className="stat-foot"><span className="stat-dot" />{totalBedsCount ? `${Math.round((occupiedBedsCount / totalBedsCount) * 100)}%` : '0%'} {t('occupancy')}</div>
                </article>
                <article className="stat-card">
                  <div className="stat-top"><span>{t('Pending admissions')}</span><span className="stat-icon amber"><Clock3 size={18} /></span></div>
                  <div className="stat-number">{formatNumber(pendingAdmissionsList.length, lang)}</div>
                  <div className="stat-foot"><span className="stat-dot" />{t('Awaiting review or bed')}</div>
                </article>
              </section>

              <section className="ad-panel">
                <div className="ad-panel-head">
                  <div>
                    <h2>{t('Ward-wise availability & daily charges')}</h2>
                    <p>{t('Real-time capacity across configured hospital ward categories.')}</p>
                  </div>
                  <div className="ad-header-actions">
                    {canViewAdmissions && <button type="button" className="btn-secondary" onClick={() => setTab('rooms')}>{t('Manage Rooms & Beds')}</button>}
                  </div>
                </div>
                <div className="ad-table-wrap">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>{t('Ward category')}</th>
                        <th>{t('Daily charge')}</th>
                        <th>{t('Rooms')}</th>
                        <th>{t('Available / Total')}</th>
                        <th>{t('Occupancy')}</th>
                        <th>{t('Status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wardSummary.map((w) => (
                        <tr key={w.key}>
                          <td>
                            <div className="ad-cell-main">
                              <b>{lang === 'hi' && w.labelHi ? w.labelHi : t(w.label)}</b>
                              {w.description && <small>{w.description}</small>}
                            </div>
                          </td>
                          <td>{formatCurrency(w.dailyCharge, lang, currency)}</td>
                          <td>{formatNumber(w.roomCount, lang)}</td>
                          <td>{formatNumber(w.available, lang)} / {formatNumber(w.total, lang)}</td>
                          <td style={{ minWidth: 150 }}>
                            <span>{w.pct}% ({formatNumber(w.occupied + w.reserved, lang)} {t('used')})</span>
                            <div className="ad-progress-track"><div className="ad-progress-fill" style={{ width: `${w.pct}%` }} /></div>
                          </td>
                          <td><span className={`ad-badge ${w.isActive ? 'success' : 'neutral'}`}>{w.isActive ? t('Active') : t('Inactive')}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="ad-two-col">
                <section className="ad-panel">
                  <div className="ad-panel-head">
                    <div>
                      <h3>{t('Pending admission requests')}</h3>
                      <p>{t('Requests awaiting review, doctor approval, or bed admission.')}</p>
                    </div>
                    {canViewAdmissions && <button type="button" className="btn-secondary" onClick={() => setTab('admissions')}>{t('View all')}</button>}
                  </div>
                  {pendingAdmissionsList.length ? (
                    <div className="ad-table-wrap">
                      <table className="ad-table">
                        <thead><tr><th>{t('Patient')}</th><th>{t('Ward')}</th><th>{t('Status')}</th></tr></thead>
                        <tbody>
                          {pendingAdmissionsList.slice(0, 5).map((a) => (
                            <tr key={a.admissionId}>
                              <td><div className="ad-cell-main"><b>{a.patient?.fullName}</b><small>{a.admissionId} · {a.patient?.patientId}</small></div></td>
                              <td>{categoryLabel(a.preferredCategory)}</td>
                              <td><span className={`ad-badge ${statusTone[a.status] || 'neutral'}`}>{titleFromKey(a.status)}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <div className="ad-empty">{t('No pending admission requests.')}</div>}
                </section>

                <section className="ad-panel">
                  <div className="ad-panel-head">
                    <div>
                      <h3>{t('Upcoming discharges')}</h3>
                      <p>{t('Active discharge workflows requiring clinical or billing steps.')}</p>
                    </div>
                    {canViewDischarges && <button type="button" className="btn-secondary" onClick={() => setTab('discharges')}>{t('View all')}</button>}
                  </div>
                  {upcomingDischargesList.length ? (
                    <div className="ad-table-wrap">
                      <table className="ad-table">
                        <thead><tr><th>{t('Patient')}</th><th>{t('Doctor')}</th><th>{t('Status')}</th></tr></thead>
                        <tbody>
                          {upcomingDischargesList.slice(0, 5).map((d) => (
                            <tr key={d.dischargeId}>
                              <td><div className="ad-cell-main"><b>{d.patient?.fullName}</b><small>{d.dischargeId}</small></div></td>
                              <td>{d.doctor?.fullName || '—'}</td>
                              <td><span className={`ad-badge ${statusTone[d.status] || 'neutral'}`}>{titleFromKey(d.status)}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <div className="ad-empty">{t('No upcoming discharges.')}</div>}
                </section>
              </div>
            </>
          )}

          {/* TAB 2: ADMISSIONS */}
          {tab === 'admissions' && canViewAdmissions && (
            <section className="ad-panel">
              <div className="ad-panel-head">
                <div>
                  <h2>{t('Admissions directory')}</h2>
                  <p>{t('Track admission requests, bed allocations, clinical approvals, and transfers.')}</p>
                </div>
                {canCreateAdmission && (
                  <button type="button" className="primary-btn" onClick={openNewAdmissionWizard}>
                    <Plus size={15} /> {t('Add Admission')}
                  </button>
                )}
              </div>

              <div className="ad-toolbar">
                <label className="ad-search">
                  <Search size={15} />
                  <input placeholder={t('Search Admission ID, Patient ID, name, or doctor')} value={admSearch} onChange={(e) => setAdmSearch(e.target.value)} />
                </label>
                <select className="ad-select" style={{ width: 'auto', minWidth: 170 }} aria-label={t('Filter admission status')} value={admStatus} onChange={(e) => setAdmStatus(e.target.value)}>
                  <option value="">{t('All statuses')}</option>
                  <option value="requested">{t('Requested')}</option>
                  <option value="under_review">{t('Under Review')}</option>
                  <option value="approved">{t('Approved')}</option>
                  <option value="admitted">{t('Admitted')}</option>
                  <option value="discharged">{t('Discharged')}</option>
                  <option value="rejected">{t('Rejected')}</option>
                  <option value="cancelled">{t('Cancelled')}</option>
                </select>
              </div>

              {filteredAdmissions.length ? (
                <div className="ad-table-wrap">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>{t('Admission ID')}</th>
                        <th>{t('Patient')}</th>
                        <th>{t('Admission date')}</th>
                        <th>{t('Assigned doctor')}</th>
                        <th>{t('Requested ward')}</th>
                        <th>{t('Allocated bed')}</th>
                        <th>{t('Clinical approval')}</th>
                        <th>{t('Payment / deposit')}</th>
                        <th>{t('Status')}</th>
                        <th>{t('Actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAdmissions.map((a) => {
                        const needsDocApproval = a.requiresDoctorApproval && !a.doctorApprovedAt
                        return (
                          <tr key={a.admissionId}>
                            <td>
                              <div className="ad-cell-main">
                                <b>{a.admissionId}</b>
                                {a.isEmergency && <span className="ad-badge danger">{t('Emergency')}</span>}
                              </div>
                            </td>
                            <td>
                              <div className="ad-cell-main">
                                <b>{a.patient?.fullName}</b>
                                <small>{a.patient?.patientId}</small>
                              </div>
                            </td>
                            <td>{formatDate(a.admissionDate || a.createdAt, lang)}</td>
                            <td>{a.assignedDoctor?.fullName || '—'}</td>
                            <td>{categoryLabel(a.preferredCategory)}</td>
                            <td>{a.bed ? `${a.room?.roomNumber || ''} · ${a.bed.bedNumber}` : '—'}</td>
                            <td>
                              <span className={`ad-badge ${a.doctorApprovedAt ? 'success' : a.requiresDoctorApproval ? 'warning' : 'neutral'}`}>
                                {a.doctorApprovedAt ? t('Approved') : a.requiresDoctorApproval ? t('Pending') : t('Not required')}
                              </span>
                            </td>
                            <td>
                              {a.isEmergency ? (
                                <span className="ad-badge info">{t('Emergency waived')}</span>
                              ) : (
                                <span className={`ad-badge ${(a.advancePaidPaise || 0) > 0 ? 'success' : 'neutral'}`}>
                                  {(a.advancePaidPaise || 0) > 0 ? formatCurrency((a.advancePaidPaise || 0) / 100, lang, currency) : t('Pending')}
                                </span>
                              )}
                            </td>
                            <td><span className={`ad-badge ${statusTone[a.status] || 'neutral'}`}>{titleFromKey(a.status)}</span></td>
                            <td>
                              <div className="admin-actions-row">
                                {['requested', 'under_review'].includes(a.status) && canEditAdmission && a.status === 'requested' && (
                                  <button type="button" className="admin-action-btn" onClick={() => reviewAdmission(a.admissionId, 'review')}>{t('Review')}</button>
                                )}
                                {['requested', 'under_review'].includes(a.status) && canApproveAdmission && (
                                  <button
                                    type="button"
                                    className="admin-action-btn activate"
                                    onClick={() => setApproveModal({
                                      admission: a,
                                      assignedDoctor: a.assignedDoctor?._id || doctors[0]?._id || '',
                                      bed: availableBedsList.find((b) => b.category === a.preferredCategory)?._id || '',
                                      diagnosis: a.diagnosis || '',
                                      admissionNotes: a.admissionNotes || '',
                                    })}
                                  >
                                    {t('Approve & Allocate')}
                                  </button>
                                )}
                                {user?.role === 'doctor' && canApproveAdmission && ['approved', 'admitted'].includes(a.status) && needsDocApproval && (
                                  <button type="button" className="admin-action-btn activate" onClick={() => doctorApproveAdmission(a.admissionId)}>
                                    <Stethoscope size={12} /> {t('Doctor Approve')}
                                  </button>
                                )}
                                {a.status === 'approved' && canManageAdmission && !needsDocApproval && (
                                  <button type="button" className="admin-action-btn activate" onClick={() => admitPatient(a.admissionId)}>{t('Admit Patient')}</button>
                                )}
                                {a.status === 'admitted' && canManageAdmission && (
                                  <button
                                    type="button"
                                    className="admin-action-btn"
                                    onClick={() => setTransferModal({ admission: a, bed: availableBedsList[0]?._id || '' })}
                                  >
                                    <ArrowRightLeft size={12} /> {t('Transfer')}
                                  </button>
                                )}
                                {['requested', 'under_review'].includes(a.status) && canEditAdmission && (
                                  <button type="button" className="admin-action-btn deactivate" onClick={() => setRejectModal({ admission: a, action: 'reject', reason: '' })}>{t('Reject')}</button>
                                )}
                                {['requested', 'under_review', 'approved'].includes(a.status) && (canEditAdmission || canManageAdmission) && (
                                  <button type="button" className="admin-action-btn" onClick={() => setRejectModal({ admission: a, action: 'cancel', reason: '' })}>{t('Cancel')}</button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : <div className="ad-empty">{t('No admissions match the current filters.')}</div>}
            </section>
          )}

          {/* TAB 3: ROOMS & BEDS */}
          {tab === 'rooms' && canViewAdmissions && (
            <>
              <section className="ad-panel">
                <div className="ad-panel-head">
                  <div>
                    <h2>{t('Ward categories')}</h2>
                    <p>{t('Configure daily rates and clinical approval rules synced with the Patient Portal.')}</p>
                  </div>
                  {canManageAdmission && (
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={() => setCatModal({ mode: 'add', data: { label: '', labelHi: '', description: '', dailyCharge: 1500, requiresClinicalApproval: false, isActive: true } })}
                    >
                      <Plus size={15} /> {t('Add ward category')}
                    </button>
                  )}
                </div>

                <div className="ad-table-wrap">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>{t('Category name')}</th>
                        <th>{`${t('Daily charge')} (${currency})`}</th>
                        <th>{t('Clinical approval')}</th>
                        <th>{t('Status')}</th>
                        {canManageAdmission && <th>{t('Actions')}</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {categories.map((c) => (
                        <tr key={c.key}>
                          <td>
                            <div className="ad-cell-main">
                              <b>{lang === 'hi' && c.labelHi ? c.labelHi : t(c.label)}</b>
                              {c.description && <small>{c.description}</small>}
                            </div>
                          </td>
                          <td>{formatCurrency(c.dailyCharge, lang, currency)}</td>
                          <td>
                            <span className={`ad-badge ${c.requiresClinicalApproval ? 'warning' : 'neutral'}`}>
                              {c.requiresClinicalApproval ? t('Required') : t('Optional')}
                            </span>
                          </td>
                          <td><span className={`ad-badge ${c.isActive ? 'success' : 'neutral'}`}>{c.isActive ? t('Active') : t('Inactive')}</span></td>
                          {canManageAdmission && (
                            <td>
                              <button
                                type="button"
                                className="admin-action-btn"
                                onClick={() => setCatModal({ mode: 'edit', data: { ...c } })}
                              >
                                <Edit3 size={12} /> {t('Edit')}
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="ad-panel">
                <div className="ad-panel-head">
                  <div>
                    <h2>{t('Rooms & wards')}</h2>
                    <p>{t('Individual beds are generated automatically when creating or expanding a room/ward.')}</p>
                  </div>
                  {canCreateAdmission && (
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={() => {
                        const firstCat = categories.find((c) => c.isActive) || categories[0]
                        setRoomModal({
                          mode: 'add',
                          data: {
                            name: '',
                            roomNumber: '',
                            category: firstCat?.key || 'general_ward',
                            floor: '',
                            capacity: 4,
                            perDayCharge: firstCat?.dailyCharge ?? 0,
                            isActive: true,
                          },
                        })
                      }}
                    >
                      <Plus size={15} /> {t('Add room/ward')}
                    </button>
                  )}
                </div>

                {rooms.length ? (
                  <div className="ad-table-wrap">
                    <table className="ad-table">
                      <thead>
                        <tr>
                          <th>{t('Room / Ward')}</th>
                          <th>{t('Category')}</th>
                          <th>{t('Floor')}</th>
                          <th>{t('Daily charge')}</th>
                          <th>{t('Occupancy')}</th>
                          <th>{t('Status')}</th>
                          <th>{t('Actions')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rooms.map((r) => {
                          const beds = r.beds || []
                          const occ = beds.filter((b) => ['occupied', 'reserved'].includes(b.status)).length
                          return (
                            <tr key={r._id}>
                              <td>
                                <div className="ad-cell-main">
                                  <b>{r.name ? `${r.name} (${r.roomNumber})` : r.roomNumber}</b>
                                  <small>{formatNumber(beds.length, lang)} {t('beds')}</small>
                                </div>
                              </td>
                              <td>{categoryLabel(r.category)}</td>
                              <td>{r.floor || '—'}</td>
                              <td>{formatCurrency(r.perDayCharge, lang, currency)}</td>
                              <td>{formatNumber(occ, lang)} / {formatNumber(beds.length, lang)}</td>
                              <td><span className={`ad-badge ${r.isActive ? 'success' : 'neutral'}`}>{r.isActive ? t('Active') : t('Inactive')}</span></td>
                              <td>
                                <div className="admin-actions-row">
                                  <button type="button" className="admin-action-btn" onClick={() => setSelectedRoomId(r._id)}>
                                    <BedDouble size={12} /> {t('Manage beds')}
                                  </button>
                                  {canEditAdmission && (
                                    <button type="button" className="admin-action-btn" onClick={() => setRoomModal({ mode: 'edit', data: { ...r } })}>
                                      <Edit3 size={12} /> {t('Edit')}
                                    </button>
                                  )}
                                  {canManageAdmission && (
                                    <button type="button" className={`admin-action-btn ${r.isActive ? 'deactivate' : 'activate'}`} onClick={() => setConfirmToggleRoom(r)}>
                                      {r.isActive ? t('Deactivate') : t('Activate')}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : <div className="ad-empty">{t('No rooms or wards configured yet.')}</div>}
              </section>

              {selectedRoom && (
                <section className="ad-panel">
                  <div className="ad-panel-head">
                    <div>
                      <h3>{t('Bed grid')} — {selectedRoom.name ? `${selectedRoom.name} (${selectedRoom.roomNumber})` : selectedRoom.roomNumber}</h3>
                      <p>{categoryLabel(selectedRoom.category)} · {formatCurrency(selectedRoom.perDayCharge, lang, currency)} / {t('day')}. {t('Click any bed to view details or update status.')}</p>
                    </div>
                  </div>
                  <div className="ad-bed-grid">
                    {(selectedRoom.beds || []).map((bed) => (
                      <button
                        type="button"
                        key={bed._id}
                        className={`ad-bed-tile ${bed.status}`}
                        onClick={() => setBedModal({ bed, room: selectedRoom })}
                      >
                        <strong>{bed.bedNumber}</strong>
                        <span>{titleFromKey(bed.status)}</span>
                        {bed.currentAdmission?.patient?.fullName && (
                          <small>{bed.currentAdmission.patient.fullName}</small>
                        )}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

          {/* TAB 4: DISCHARGES */}
          {tab === 'discharges' && canViewDischarges && (
            <section className="ad-panel">
              <div className="ad-panel-head">
                <div>
                  <h2>{t('Discharge Status Queue')}</h2>
                  <p>{t('Coordinate clinical clearance, department sign-offs, billing reconciliation, and atomic bed release.')}</p>
                </div>
                <div className="admin-actions-row">
                  {['super_admin', 'hospital_admin'].includes(user?.role) && hospitalDoc?._id && (
                    <button type="button" className="btn-secondary" onClick={() => setPolicyOpen((v) => !v)}>
                      {t('Discharge Policy')}
                    </button>
                  )}
                  <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}>
                    {t('Refresh')}
                  </button>
                  {canCreateDischarge && (
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={() => {
                        setInitDischargeForm({
                          admissionId: admittedPatientsForDischarge[0]?.admissionId || '',
                          proposedDate: new Date().toISOString().slice(0, 10),
                          reason: '',
                          notes: '',
                        })
                        setInitDischargeOpen(true)
                      }}
                    >
                      <Plus size={15} /> {t('Initiate discharge')}
                    </button>
                  )}
                </div>
              </div>

              {policyOpen && ['super_admin', 'hospital_admin'].includes(user?.role) && hospitalDoc?._id && (
                <form className="ad-summary-box" style={{ marginBottom: 14 }} onSubmit={saveDischargePolicy}>
                  <div className="ad-panel-head">
                    <div>
                      <strong>{t('Discharge Policy Settings')}</strong>
                      <p style={{ margin: 0, fontSize: 12, color: '#64748b' }}>{t('Configure mandatory department clearances, billing controls, and post-discharge bed status for this hospital.')}</p>
                    </div>
                  </div>
                  <div className="ad-form-grid">
                    <div className="ad-field">
                      <label>{t('Discharge Mode')}</label>
                      <select
                        className="ad-select"
                        value={policyForm.dischargeMode}
                        onChange={(e) => {
                          const mode = e.target.value
                          setPolicyForm({
                            ...policyForm,
                            dischargeMode: mode,
                            requireDepartmentClearances: mode === 'advanced',
                          })
                        }}
                      >
                        <option value="simple">{t('Simple Discharge (Doctor approves & discharges)')}</option>
                        <option value="advanced">{t('Advanced Department Clearance')}</option>
                      </select>
                    </div>
                    <div className="ad-field">
                      <label>{t('Bed status after discharge')}</label>
                      <select className="ad-select" value={policyForm.bedReleaseStatus} onChange={(e) => setPolicyForm({ ...policyForm, bedReleaseStatus: e.target.value })}>
                        <option value="cleaning">{t('Cleaning')}</option>
                        <option value="available">{t('Available')}</option>
                      </select>
                    </div>
                    {policyForm.dischargeMode === 'advanced' && (
                      <label className="ad-check-row">
                        <input type="checkbox" checked={policyForm.requireDepartmentClearances} onChange={(e) => setPolicyForm({ ...policyForm, requireDepartmentClearances: e.target.checked })} />
                        <span>{t('Require Department Clearances')}</span>
                      </label>
                    )}
                    <label className="ad-check-row">
                      <input type="checkbox" checked={policyForm.requireBillingClearance} onChange={(e) => setPolicyForm({ ...policyForm, requireBillingClearance: e.target.checked })} />
                      <span>{t('Require billing clearance')}</span>
                    </label>
                    <label className="ad-check-row">
                      <input type="checkbox" checked={policyForm.allowBillingOverride} onChange={(e) => setPolicyForm({ ...policyForm, allowBillingOverride: e.target.checked })} />
                      <span>{t('Allow documented billing override')}</span>
                    </label>
                  </div>
                  <div className="admin-actions-row">
                    <button type="submit" className="primary-btn" disabled={busy}>{busy ? t('Saving...') : t('Save policy')}</button>
                  </div>
                </form>
              )}

              <div className="ad-dis-kpi-grid">
                {[
                  { key: 'requested', label: t('Discharge requested'), val: disSummary?.requested ?? dischargeQueues.requested.length, tone: 'warning' },
                  { key: 'clinical_pending', label: t('Clinical approval pending'), val: disSummary?.clinicalPending ?? dischargeQueues.clinical_pending.length, tone: 'warning' },
                  { key: 'clearance_pending', label: t('Department clearance pending'), val: disSummary?.clearancePending ?? dischargeQueues.clearance_pending.length, tone: 'info' },
                  { key: 'summary_pending', label: t('Discharge summary pending'), val: disSummary?.summaryPending ?? dischargeQueues.summary_pending.length, tone: 'info' },
                  { key: 'ready', label: t('Ready for discharge'), val: disSummary?.ready ?? dischargeQueues.ready.length, tone: 'success' },
                  { key: 'on_hold', label: t('On hold'), val: disSummary?.onHold ?? dischargeQueues.on_hold.length, tone: 'danger' },
                  { key: 'discharged_today', label: t('Discharged today'), val: disSummary?.dischargedToday ?? dischargeQueues.discharged_today.length, tone: 'success' },
                ].map((card) => (
                  <button
                    type="button"
                    key={card.key}
                    className={`ad-dis-kpi-card tone-${card.tone} ${disQueue === card.key ? 'active' : ''}`}
                    onClick={() => { setDisQueue(card.key); setDisPage(1) }}
                  >
                    <span className="ad-dis-kpi-label">{card.label}</span>
                    <strong className="ad-dis-kpi-val">{formatNumber(card.val, lang)}</strong>
                  </button>
                ))}
              </div>

              <div className="ad-queue-pills" role="tablist">
                {[
                  { key: 'all', label: t('All'), count: dischargeQueues.all.length },
                  ...(isDepartmentRole ? [{ key: 'my_queue', label: t('My Department Queue'), count: dischargeQueues.my_queue.length }] : []),
                  { key: 'completed', label: t('Completed'), count: dischargeQueues.completed.length },
                  { key: 'cancelled', label: t('Cancelled / Rejected'), count: dischargeQueues.cancelled.length },
                ].map((q) => (
                  <button
                    type="button"
                    key={q.key}
                    className={`ad-queue-pill ${disQueue === q.key ? 'active' : ''}`}
                    onClick={() => { setDisQueue(q.key); setDisPage(1) }}
                  >
                    <span>{q.label}</span>
                    <span>({formatNumber(q.count, lang)})</span>
                  </button>
                ))}
              </div>

              <div className="ad-toolbar">
                <label className="ad-search">
                  <Search size={15} />
                  <input placeholder={t('Search Discharge ID, Admission ID, Patient ID, name, doctor, or bed')} value={disSearch} onChange={(e) => { setDisSearch(e.target.value); setDisPage(1) }} />
                </label>
                <select className="ad-select" style={{ width: 'auto', minWidth: 160 }} aria-label={t('Responsible department')} value={disDeptFilter} onChange={(e) => { setDisDeptFilter(e.target.value); setDisPage(1) }}>
                  <option value="all">{t('All departments')}</option>
                  <option value="Doctor">{t('Doctor')}</option>
                  <option value="Nursing">{t('Nursing')}</option>
                  <option value="Pharmacy">{t('Pharmacy')}</option>
                  <option value="Accounts">{t('Accounts')}</option>
                  <option value="Insurance">{t('Insurance')}</option>
                  <option value="Hospital Admin">{t('Hospital Admin')}</option>
                </select>
                <select className="ad-select" style={{ width: 'auto', minWidth: 150 }} aria-label={t('Sort order')} value={disSort} onChange={(e) => { setDisSort(e.target.value); setDisPage(1) }}>
                  <option value="newest">{t('Newest first')}</option>
                  <option value="waiting_desc">{t('Longest waiting')}</option>
                </select>
              </div>

              {pagedDischarges.length ? (
                <>
                  <div className="ad-table-wrap">
                    <table className="ad-table">
                      <thead>
                        <tr>
                          <th>{t('Discharge ID')}</th>
                          <th>{t('Patient')}</th>
                          <th>{t('Doctor & Bed')}</th>
                          <th>{t('Requested / Wait')}</th>
                          <th>{t('Status')}</th>
                          <th>{t('Pending Clearances')}</th>
                          <th>{t('Bill / Pending')}</th>
                          <th>{t('Responsible & Next')}</th>
                          <th>{t('Actions')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedDischarges.map((d) => {
                          const pendingKeys = getPendingClearanceKeys(d)
                          const respDept = getResponsibleDepartment(d)
                          const nextAct = getNextActionLabel(d)
                          const bedText = d.admission?.bed?.bedNumber
                            ? `${d.admission?.room?.roomNumber || d.admission?.preferredCategory || ''} · ${d.admission.bed.bedNumber}`
                            : (d.admission?.preferredCategory || '—')
                          return (
                            <tr key={d.dischargeId}>
                              <td><div className="ad-cell-main"><b>{d.dischargeId}</b><small>{d.admission?.admissionId}</small></div></td>
                              <td><div className="ad-cell-main"><b>{d.patient?.fullName}</b><small>{d.patient?.patientId}</small></div></td>
                              <td><div className="ad-cell-main"><b>{d.doctor?.fullName || '—'}</b><small>{bedText}</small></div></td>
                              <td>
                                <div className="ad-cell-main">
                                  <b>{d.createdAt ? new Date(d.createdAt).toLocaleString(lang === 'en' ? 'en-IN' : lang, { dateStyle: 'short', timeStyle: 'short' }) : '—'}</b>
                                  <small>{d.status === 'completed' ? t('Completed') : formatWaitingDuration(d.createdAt)}</small>
                                </div>
                              </td>
                              <td><span className={`ad-badge ${statusTone[d.status] || 'neutral'}`}>{t(titleFromKey(d.status))}</span></td>
                              <td>
                                {d.status === 'completed' ? (
                                  <span className="ad-clearance-chip done">{t('All clear')}</span>
                                ) : pendingKeys.length ? (
                                  <div className="ad-clearance-chips">
                                    {pendingKeys.map((k) => (
                                      <span key={k} className="ad-clearance-chip">{t(titleFromKey(k))}</span>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="ad-clearance-chip done">{t('All clear')}</span>
                                )}
                              </td>
                              <td>
                                <div className="ad-cell-main">
                                  <b>{formatCurrency(d.billing?.totalAmount || 0, lang, currency)}</b>
                                  <small>{t('Pending')}: {formatCurrency(d.billing?.pendingAmount || 0, lang, currency)}</small>
                                </div>
                              </td>
                              <td><div className="ad-cell-main"><b>{t(respDept)}</b><small>{t(nextAct)}</small></div></td>
                              <td>
                                <div className="admin-actions-row">
                                  <button type="button" className="admin-action-btn activate" onClick={() => openDischargeWorkflow(d)}>
                                    <FileText size={12} /> {d.status === 'completed' ? t('View') : t('Manage')}
                                  </button>
                                  {d.status === 'completed' && (
                                    <button type="button" className="admin-action-btn" onClick={() => downloadDischargePdf(d.dischargeId)}>
                                      <Download size={12} /> {t('Summary PDF')}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="ad-pagination">
                    <span>{t('Showing')} {pagedDischarges.length} {t('of')} {filteredDischarges.length}</span>
                    <div className="admin-actions-row">
                      <button type="button" className="btn-secondary" disabled={disPage <= 1} onClick={() => setDisPage((p) => Math.max(1, p - 1))}>{t('Previous')}</button>
                      <span>{disPage} / {disTotalPages}</span>
                      <button type="button" className="btn-secondary" disabled={disPage >= disTotalPages} onClick={() => setDisPage((p) => Math.min(disTotalPages, p + 1))}>{t('Next')}</button>
                    </div>
                  </div>
                </>
              ) : <div className="ad-empty">{t('No discharge records in this queue.')}</div>}
            </section>
          )}
        </>
      )}

      {/* MODAL: WARD CATEGORY */}
      <Modal
        isOpen={Boolean(catModal)}
        onClose={() => setCatModal(null)}
        title={catModal?.mode === 'add' ? t('Add ward category') : t('Edit ward category')}
        size="md"
      >
        {catModal && (
          <form className="ad-form-grid" onSubmit={saveCategory}>
            <div className="ad-field full">
              <label>{t('Category name')}</label>
              <input className="ad-input" required minLength={2} maxLength={60} value={catModal.data.label} onChange={(e) => setCatModal({ ...catModal, data: { ...catModal.data, label: e.target.value } })} />
            </div>
            <div className="ad-field full">
              <label>{t('Description (optional)')}</label>
              <textarea className="ad-textarea" maxLength={300} value={catModal.data.description || ''} onChange={(e) => setCatModal({ ...catModal, data: { ...catModal.data, description: e.target.value } })} />
            </div>
            <div className="ad-field">
              <label>{`${t('Daily charges')} (${currency})`}</label>
              <input className="ad-input" type="number" min={0} step="1" required value={catModal.data.dailyCharge} onChange={(e) => setCatModal({ ...catModal, data: { ...catModal.data, dailyCharge: e.target.value } })} />
            </div>
            <div className="ad-field">
              <label>{t('Hindi label (optional)')}</label>
              <input className="ad-input" maxLength={60} value={catModal.data.labelHi || ''} onChange={(e) => setCatModal({ ...catModal, data: { ...catModal.data, labelHi: e.target.value } })} />
            </div>
            <div className="ad-field full">
              <label className="ad-check-row">
                <input
                  type="checkbox"
                  disabled={catModal.data.key === 'icu'}
                  checked={catModal.data.key === 'icu' || Boolean(catModal.data.requiresClinicalApproval)}
                  onChange={(e) => setCatModal({ ...catModal, data: { ...catModal.data, requiresClinicalApproval: e.target.checked } })}
                />
                <span>{t('Requires clinical approval before admission')} {catModal.data.key === 'icu' ? `(${t('Mandatory for ICU')})` : ''}</span>
              </label>
            </div>
            <div className="ad-field full">
              <label className="ad-check-row">
                <input
                  type="checkbox"
                  checked={Boolean(catModal.data.isActive)}
                  onChange={(e) => setCatModal({ ...catModal, data: { ...catModal.data, isActive: e.target.checked } })}
                />
                <span>{t('Active in hospital & Patient Portal')}</span>
              </label>
            </div>
            <div className="ad-modal-foot full">
              <button type="button" className="btn-secondary" onClick={() => setCatModal(null)}>{t('Cancel')}</button>
              <button type="submit" className="primary-btn" disabled={busy}>{busy ? t('Saving...') : t('Save category')}</button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: ADD / EDIT ROOM OR WARD */}
      <Modal
        isOpen={Boolean(roomModal)}
        onClose={() => setRoomModal(null)}
        title={roomModal?.mode === 'add' ? t('Add room / ward') : t('Edit room / ward')}
        size="md"
      >
        {roomModal && (
          <form className="ad-form-grid" onSubmit={saveRoom}>
            <div className="ad-field">
              <label>{t('Room / ward name')}</label>
              <input className="ad-input" placeholder={t('e.g. Surgical Ward A')} maxLength={80} value={roomModal.data.name || ''} onChange={(e) => setRoomModal({ ...roomModal, data: { ...roomModal.data, name: e.target.value } })} />
            </div>
            <div className="ad-field">
              <label>{t('Room / ward code')}</label>
              <input className="ad-input" required placeholder="e.g. GW-101" maxLength={30} value={roomModal.data.roomNumber || ''} onChange={(e) => setRoomModal({ ...roomModal, data: { ...roomModal.data, roomNumber: e.target.value.toUpperCase() } })} />
            </div>
            <div className="ad-field">
              <label>{t('Ward category')}</label>
              <select
                className="ad-select"
                required
                value={roomModal.data.category}
                onChange={(e) => {
                  const cat = categories.find((c) => c.key === e.target.value)
                  setRoomModal({
                    ...roomModal,
                    data: {
                      ...roomModal.data,
                      category: e.target.value,
                      perDayCharge: roomModal.mode === 'add' && cat ? cat.dailyCharge : roomModal.data.perDayCharge,
                    },
                  })
                }}
              >
                {categories.filter((c) => c.isActive || c.key === roomModal.data.category).map((c) => (
                  <option key={c.key} value={c.key}>{lang === 'hi' && c.labelHi ? c.labelHi : t(c.label)}</option>
                ))}
              </select>
            </div>
            <div className="ad-field">
              <label>{t('Floor / location')}</label>
              <input className="ad-input" placeholder={t('e.g. 2nd Floor')} maxLength={40} value={roomModal.data.floor || ''} onChange={(e) => setRoomModal({ ...roomModal, data: { ...roomModal.data, floor: e.target.value } })} />
            </div>
            <div className="ad-field">
              <label>{t('Number of beds')}</label>
              <input className="ad-input" type="number" min={1} max={100} required value={roomModal.data.capacity} onChange={(e) => setRoomModal({ ...roomModal, data: { ...roomModal.data, capacity: e.target.value } })} />
            </div>
            <div className="ad-field">
              <label>{`${t('Daily charges')} (${currency})`}</label>
              <input className="ad-input" type="number" min={0} step="1" required value={roomModal.data.perDayCharge} onChange={(e) => setRoomModal({ ...roomModal, data: { ...roomModal.data, perDayCharge: e.target.value } })} />
            </div>
            <div className="ad-modal-foot full">
              <button type="button" className="btn-secondary" onClick={() => setRoomModal(null)}>{t('Cancel')}</button>
              <button type="submit" className="primary-btn" disabled={busy}>{busy ? t('Saving...') : t('Save room / ward')}</button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: BED DETAILS */}
      <Modal
        isOpen={Boolean(bedModal)}
        onClose={() => setBedModal(null)}
        title={bedModal ? `${t('Bed')} ${bedModal.bed.bedNumber}` : ''}
        size="sm"
      >
        {bedModal && (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="ad-summary-box">
              <div className="ad-summary-row"><span>{t('Room / ward')}</span><strong>{bedModal.room.name || bedModal.room.roomNumber}</strong></div>
              <div className="ad-summary-row"><span>{t('Category')}</span><strong>{categoryLabel(bedModal.bed.category)}</strong></div>
              <div className="ad-summary-row"><span>{t('Daily charge')}</span><strong>{formatCurrency(bedModal.room.perDayCharge, lang, currency)}</strong></div>
              <div className="ad-summary-row"><span>{t('Status')}</span><strong>{titleFromKey(bedModal.bed.status)}</strong></div>
              {bedModal.bed.currentAdmission?.patient && (
                <>
                  <div className="ad-summary-row"><span>{t('Patient')}</span><strong>{bedModal.bed.currentAdmission.patient.fullName}</strong></div>
                  <div className="ad-summary-row"><span>{t('Admission ID')}</span><strong>{bedModal.bed.currentAdmission.admissionId}</strong></div>
                </>
              )}
            </div>
            {canManageAdmission && !['occupied', 'reserved'].includes(bedModal.bed.status) && (
              <div className="admin-actions-row">
                {bedModal.bed.status !== 'available' && (
                  <button type="button" className="admin-action-btn activate" disabled={busy} onClick={() => updateBedStatus(bedModal.bed._id, 'available')}>{t('Mark available')}</button>
                )}
                {bedModal.bed.status !== 'cleaning' && (
                  <button type="button" className="admin-action-btn" disabled={busy} onClick={() => updateBedStatus(bedModal.bed._id, 'cleaning')}>{t('Mark cleaning')}</button>
                )}
                {bedModal.bed.status !== 'maintenance' && (
                  <button type="button" className="admin-action-btn deactivate" disabled={busy} onClick={() => updateBedStatus(bedModal.bed._id, 'maintenance')}>{t('Mark maintenance')}</button>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* MODAL: 5-STEP ADD ADMISSION WIZARD */}
      <Modal
        isOpen={wizardOpen}
        onClose={() => setWizardOpen(false)}
        title={t('New patient admission')}
        size="lg"
      >
        <div className="ad-stepper">
          {[
            t('1. Patient'),
            t('2. Clinical & Doctor'),
            t('3. Ward & Bed'),
            t('4. Approval & Deposit'),
            t('5. Review & Confirm'),
          ].map((label, idx) => {
            const num = idx + 1
            return (
              <span key={label} className={`ad-step-pill ${wizardStep === num ? 'active' : wizardStep > num ? 'done' : ''}`}>
                {label}
              </span>
            )
          })}
        </div>

        {wizardStep === 1 && (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="ad-panel-head">
              <p>{t('Search an existing patient or register a new patient profile.')}</p>
              <button type="button" className="btn-secondary" onClick={() => setWizardForm((f) => ({ ...f, registerMode: !f.registerMode }))}>
                <UserPlus size={14} /> {wizardForm.registerMode ? t('Search existing') : t('Register new patient')}
              </button>
            </div>

            {!wizardForm.registerMode ? (
              <>
                <label className="ad-search">
                  <Search size={15} />
                  <input placeholder={t('Search by Patient ID, name, or mobile')} value={wizardForm.patientQuery} onChange={(e) => searchPatientsForWizard(e.target.value)} />
                </label>
                {wizardForm.selectedPatient && (
                  <div className="ad-summary-box">
                    <strong>{t('Selected patient')}: {wizardForm.selectedPatient.fullName} ({wizardForm.selectedPatient.patientId})</strong>
                    <span>{wizardForm.selectedPatient.mobile} · {titleFromKey(wizardForm.selectedPatient.gender)}</span>
                  </div>
                )}
                {wizardForm.patientResults.length > 0 && (
                  <div className="ad-table-wrap">
                    <table className="ad-table">
                      <tbody>
                        {wizardForm.patientResults.map((p) => (
                          <tr key={p._id}>
                            <td><div className="ad-cell-main"><b>{p.fullName}</b><small>{p.patientId} · {p.mobile}</small></div></td>
                            <td style={{ textAlign: 'right' }}>
                              <button type="button" className="admin-action-btn activate" onClick={() => setWizardForm((f) => ({ ...f, selectedPatient: p }))}>
                                {wizardForm.selectedPatient?._id === p._id ? t('Selected') : t('Select')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : (
              <div className="ad-form-grid">
                <div className="ad-field"><label>{t('Full name')}</label><input className="ad-input" value={wizardForm.newPatient.fullName} onChange={(e) => setWizardForm((f) => ({ ...f, newPatient: { ...f.newPatient, fullName: e.target.value } }))} /></div>
                <div className="ad-field"><label>{t('Mobile number')}</label><input className="ad-input" value={wizardForm.newPatient.mobile} onChange={(e) => setWizardForm((f) => ({ ...f, newPatient: { ...f.newPatient, mobile: e.target.value } }))} /></div>
                <div className="ad-field"><label>{t('Gender')}</label><select className="ad-select" value={wizardForm.newPatient.gender} onChange={(e) => setWizardForm((f) => ({ ...f, newPatient: { ...f.newPatient, gender: e.target.value } }))}><option value="female">{t('Female')}</option><option value="male">{t('Male')}</option><option value="other">{t('Other')}</option></select></div>
                <div className="ad-field"><label>{t('Age')}</label><input className="ad-input" type="number" min={0} max={120} value={wizardForm.newPatient.age} onChange={(e) => setWizardForm((f) => ({ ...f, newPatient: { ...f.newPatient, age: e.target.value } }))} /></div>
                <div className="full"><button type="button" className="primary-btn" disabled={busy} onClick={registerPatientInWizard}>{busy ? t('Registering...') : t('Save & select patient')}</button></div>
              </div>
            )}
          </div>
        )}

        {wizardStep === 2 && (
          <div className="ad-form-grid">
            <div className="ad-field full">
              <label>{t('Admission reason')}</label>
              <textarea className="ad-textarea" required minLength={5} value={wizardForm.reason} onChange={(e) => setWizardForm((f) => ({ ...f, reason: e.target.value }))} />
            </div>
            <div className="ad-field full">
              <label>{t('Provisional diagnosis (optional)')}</label>
              <input className="ad-input" value={wizardForm.diagnosis} onChange={(e) => setWizardForm((f) => ({ ...f, diagnosis: e.target.value }))} />
            </div>
            <div className="ad-field">
              <label>{t('Attending doctor')}</label>
              <select className="ad-select" value={wizardForm.assignedDoctor} onChange={(e) => setWizardForm((f) => ({ ...f, assignedDoctor: e.target.value }))}>
                <option value="">{t('Assign later')}</option>
                {doctors.map((d) => <option key={d._id} value={d._id}>{d.fullName}</option>)}
              </select>
            </div>
            <div className="ad-field">
              <label>{t('Guardian name (optional)')}</label>
              <input className="ad-input" value={wizardForm.guardianName} onChange={(e) => setWizardForm((f) => ({ ...f, guardianName: e.target.value }))} />
            </div>
            <div className="ad-field">
              <label>{t('Guardian mobile (optional)')}</label>
              <input className="ad-input" value={wizardForm.guardianMobile} onChange={(e) => setWizardForm((f) => ({ ...f, guardianMobile: e.target.value }))} />
            </div>
            <div className="ad-field" style={{ alignSelf: 'end' }}>
              <label className="ad-check-row">
                <input type="checkbox" checked={wizardForm.isEmergency} onChange={(e) => setWizardForm((f) => ({ ...f, isEmergency: e.target.checked }))} />
                <span>{t('Emergency admission (skip advance payment)')}</span>
              </label>
            </div>
          </div>
        )}

        {wizardStep === 3 && (
          <div className="ad-form-grid">
            <div className="ad-field full">
              <label>{t('Ward category')}</label>
              <select className="ad-select" value={wizardForm.preferredCategory} onChange={(e) => setWizardForm((f) => ({ ...f, preferredCategory: e.target.value, bed: '' }))}>
                <option value="">{t('Select ward category')}</option>
                {categories.filter((c) => c.isActive).map((c) => {
                  const avail = availableBedsList.filter((b) => b.category === c.key).length
                  return (
                    <option key={c.key} value={c.key}>
                      {lang === 'hi' && c.labelHi ? c.labelHi : t(c.label)} · {formatCurrency(c.dailyCharge, lang, currency)}/{t('day')} · {avail} {t('available')}
                    </option>
                  )
                })}
              </select>
            </div>
            <div className="ad-field full">
              <label>{t('Select available bed (optional when assigning doctor)')}</label>
              <select
                className="ad-select"
                disabled={!wizardForm.assignedDoctor}
                value={wizardForm.bed}
                onChange={(e) => {
                  const bedId = e.target.value
                  const chosen = availableBedsList.find((b) => b._id === bedId)
                  setWizardForm((f) => ({
                    ...f,
                    bed: bedId,
                    preferredCategory: f.preferredCategory || chosen?.category || '',
                  }))
                }}
              >
                <option value="">{t('Allocate bed during approval')}</option>
                {activeRoomsForSelectedCategory.map((b) => (
                  <option key={b._id} value={b._id}>{b.roomObj?.roomNumber} · {b.bedNumber} ({formatCurrency(b.roomObj?.perDayCharge || 0, lang, currency)}/{t('day')})</option>
                ))}
              </select>
            </div>
          </div>
        )}

        {wizardStep === 4 && (
          <div className="ad-summary-box">
            <div className="ad-summary-row">
              <span>{t('Clinical approval')}</span>
              <strong>
                {categoryByKey.get(wizardForm.preferredCategory)?.requiresClinicalApproval || hospitalDoc?.settings?.admissionRequiresDoctorApproval !== false
                  ? t('Required before physical bed admission')
                  : t('Not mandatory')}
              </strong>
            </div>
            <div className="ad-summary-row">
              <span>{t('Estimated daily charge')}</span>
              <strong>{formatCurrency(categoryByKey.get(wizardForm.preferredCategory)?.dailyCharge || 0, lang, currency)}</strong>
            </div>
            <div className="ad-summary-row">
              <span>{t('Advance deposit policy')}</span>
              <strong>{wizardForm.isEmergency ? t('Waived for Emergency Admission') : t('As per hospital billing policy')}</strong>
            </div>
            <div className="ad-field" style={{ marginTop: 6 }}>
              <label>{t('Admission notes (optional)')}</label>
              <textarea className="ad-textarea" value={wizardForm.admissionNotes} onChange={(e) => setWizardForm((f) => ({ ...f, admissionNotes: e.target.value }))} />
            </div>
          </div>
        )}

        {wizardStep === 5 && (() => {
          const chosenBed = availableBedsList.find((b) => b._id === wizardForm.bed)
          const effectiveDaily = chosenBed?.roomObj?.perDayCharge ?? categoryByKey.get(wizardForm.preferredCategory)?.dailyCharge ?? 0
          return (
            <div className="ad-summary-box">
              <div className="ad-summary-row"><span>{t('Patient')}</span><strong>{wizardForm.selectedPatient?.fullName} ({wizardForm.selectedPatient?.patientId})</strong></div>
              <div className="ad-summary-row"><span>{t('Reason')}</span><strong>{wizardForm.reason}</strong></div>
              {wizardForm.diagnosis?.trim() && <div className="ad-summary-row"><span>{t('Diagnosis')}</span><strong>{wizardForm.diagnosis}</strong></div>}
              <div className="ad-summary-row"><span>{t('Attending doctor')}</span><strong>{doctors.find((d) => d._id === wizardForm.assignedDoctor)?.fullName || t('Assign later')}</strong></div>
              <div className="ad-summary-row"><span>{t('Ward category')}</span><strong>{wizardForm.preferredCategory ? categoryLabel(wizardForm.preferredCategory) : '—'}</strong></div>
              <div className="ad-summary-row"><span>{t('Room & Bed')}</span><strong>{chosenBed ? `${chosenBed.roomObj?.roomNumber || '—'} · ${chosenBed.bedNumber}` : t('Allocate during approval')}</strong></div>
              <div className="ad-summary-row"><span>{t('Estimated daily charge')}</span><strong>{formatCurrency(effectiveDaily, lang, currency)}/{t('day')}</strong></div>
              <div className="ad-summary-row"><span>{t('Admission type')}</span><strong>{wizardForm.isEmergency ? t('Emergency') : t('Standard')}</strong></div>
            </div>
          )
        })()}

        <div className="ad-modal-foot">
          {wizardStep > 1 && (
            <button type="button" className="btn-secondary" onClick={() => setWizardStep((s) => s - 1)}>{t('Back')}</button>
          )}
          <button type="button" className="btn-secondary" onClick={() => setWizardOpen(false)}>{t('Cancel')}</button>
          {wizardStep < 5 ? (
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                if (wizardStep === 1 && !wizardForm.selectedPatient) { toast.error(t('Select or register a patient first')); return }
                if (wizardStep === 2) {
                  if (wizardForm.reason.trim().length < 5) { toast.error(t('Enter admission reason (min 5 characters)')); return }
                  if (wizardForm.guardianMobile.trim() && !/^[+\d][\d\s().-]{6,22}$/.test(wizardForm.guardianMobile.trim())) {
                    toast.error(t('Enter a valid guardian mobile number'))
                    return
                  }
                }
                if (wizardStep === 3 && !wizardForm.preferredCategory) { toast.error(t('Select a ward category')); return }
                setWizardStep((s) => s + 1)
              }}
            >
              {t('Next')}
            </button>
          ) : (
            <button type="button" className="primary-btn" disabled={busy} onClick={submitAdmissionWizard}>
              {busy ? t('Submitting...') : t('Confirm admission')}
            </button>
          )}
        </div>
      </Modal>

      {/* MODAL: APPROVE & ALLOCATE BED */}
      <Modal
        isOpen={Boolean(approveModal)}
        onClose={() => setApproveModal(null)}
        title={approveModal ? `${t('Approve & allocate bed')} · ${approveModal.admission.admissionId}` : ''}
        size="md"
      >
        {approveModal && (
          <form className="ad-form-grid" onSubmit={submitApproveModal}>
            <div className="ad-field">
              <label>{t('Attending doctor')}</label>
              <select className="ad-select" required value={approveModal.assignedDoctor} onChange={(e) => setApproveModal({ ...approveModal, assignedDoctor: e.target.value })}>
                <option value="">{t('Select doctor')}</option>
                {doctors.map((d) => <option key={d._id} value={d._id}>{d.fullName}</option>)}
              </select>
            </div>
            <div className="ad-field">
              <label>{t('Available bed in')} {categoryLabel(approveModal.admission.preferredCategory)}</label>
              <select className="ad-select" required value={approveModal.bed} onChange={(e) => setApproveModal({ ...approveModal, bed: e.target.value })}>
                <option value="">{t('Select bed')}</option>
                {availableBedsList.filter((b) => b.category === approveModal.admission.preferredCategory).map((b) => (
                  <option key={b._id} value={b._id}>{b.roomObj?.roomNumber} · {b.bedNumber}</option>
                ))}
              </select>
            </div>
            <div className="ad-field full">
              <label>{t('Diagnosis')}</label>
              <input className="ad-input" value={approveModal.diagnosis} onChange={(e) => setApproveModal({ ...approveModal, diagnosis: e.target.value })} />
            </div>
            <div className="ad-field full">
              <label>{t('Admission notes')}</label>
              <textarea className="ad-textarea" value={approveModal.admissionNotes} onChange={(e) => setApproveModal({ ...approveModal, admissionNotes: e.target.value })} />
            </div>
            <div className="ad-modal-foot full">
              <button type="button" className="btn-secondary" onClick={() => setApproveModal(null)}>{t('Cancel')}</button>
              <button type="submit" className="primary-btn" disabled={busy}>{busy ? t('Saving...') : t('Approve & reserve bed')}</button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: TRANSFER BED */}
      <Modal
        isOpen={Boolean(transferModal)}
        onClose={() => setTransferModal(null)}
        title={transferModal ? `${t('Transfer bed')} · ${transferModal.admission.admissionId}` : ''}
        size="sm"
      >
        {transferModal && (
          <form className="ad-form-grid" onSubmit={submitTransfer}>
            <div className="ad-field full">
              <label>{t('Destination bed')}</label>
              <select className="ad-select" required value={transferModal.bed} onChange={(e) => setTransferModal({ ...transferModal, bed: e.target.value })}>
                <option value="">{t('Select available bed')}</option>
                {availableBedsList.map((b) => (
                  <option key={b._id} value={b._id}>{categoryLabel(b.category)} · {b.roomObj?.roomNumber} · {b.bedNumber}</option>
                ))}
              </select>
            </div>
            <div className="ad-modal-foot full">
              <button type="button" className="btn-secondary" onClick={() => setTransferModal(null)}>{t('Cancel')}</button>
              <button type="submit" className="primary-btn" disabled={busy}>{busy ? t('Transferring...') : t('Confirm transfer')}</button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: REJECT / CANCEL ADMISSION */}
      <Modal
        isOpen={Boolean(rejectModal)}
        onClose={() => setRejectModal(null)}
        title={rejectModal ? `${rejectModal.action === 'reject' ? t('Reject admission') : t('Cancel admission')} · ${rejectModal.admission.admissionId}` : ''}
        size="sm"
      >
        {rejectModal && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="ad-field">
              <label>{t('Reason')}</label>
              <textarea className="ad-textarea" value={rejectModal.reason} onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })} />
            </div>
            <div className="ad-modal-foot">
              <button type="button" className="btn-secondary" onClick={() => setRejectModal(null)}>{t('Back')}</button>
              <button
                type="button"
                className="primary-btn"
                disabled={busy}
                onClick={() => rejectModal.action === 'reject'
                  ? reviewAdmission(rejectModal.admission.admissionId, 'reject', rejectModal.reason)
                  : cancelAdmission(rejectModal.admission.admissionId, rejectModal.reason)}
              >
                {t('Confirm')}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL: INITIATE DISCHARGE */}
      <Modal
        isOpen={initDischargeOpen}
        onClose={() => setInitDischargeOpen(false)}
        title={t('Initiate patient discharge')}
        size="md"
      >
        <form className="ad-form-grid" onSubmit={initiateDischarge}>
          <div className="ad-field full">
            <label>{t('Admitted patient')}</label>
            <select className="ad-select" required value={initDischargeForm.admissionId} onChange={(e) => setInitDischargeForm({ ...initDischargeForm, admissionId: e.target.value })}>
              <option value="">{t('Select admitted patient')}</option>
              {admittedPatientsForDischarge.map((a) => (
                <option key={a.admissionId} value={a.admissionId}>{a.admissionId} · {a.patient?.fullName} ({a.bed?.bedNumber || '—'})</option>
              ))}
            </select>
          </div>
          <div className="ad-field">
            <label>{t('Proposed discharge date')}</label>
            <input className="ad-input" type="date" required value={initDischargeForm.proposedDate} onChange={(e) => setInitDischargeForm({ ...initDischargeForm, proposedDate: e.target.value })} />
          </div>
          <div className="ad-field full">
            <label>{t('Discharge reason')}</label>
            <textarea className="ad-textarea" required minLength={3} value={initDischargeForm.reason} onChange={(e) => setInitDischargeForm({ ...initDischargeForm, reason: e.target.value })} />
          </div>
          <div className="ad-field full">
            <label>{t('Notes (optional)')}</label>
            <textarea className="ad-textarea" value={initDischargeForm.notes} onChange={(e) => setInitDischargeForm({ ...initDischargeForm, notes: e.target.value })} />
          </div>
          <div className="ad-modal-foot full">
            <button type="button" className="btn-secondary" onClick={() => setInitDischargeOpen(false)}>{t('Cancel')}</button>
            <button type="submit" className="primary-btn" disabled={busy}>{busy ? t('Submitting...') : t('Initiate discharge')}</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: COMPACT ROLE-SPECIFIC DISCHARGE PROGRESS TRACKER */}
      <Modal
        isOpen={Boolean(dischargeModal)}
        onClose={() => { setDischargeModal(null); setTrackerSecMenu(false); setTrackerPrompt(null) }}
        title={dischargeModal ? `${t('Discharge Progress Tracker')} · ${dischargeModal.dischargeId}` : ''}
        size="lg"
        footer={dischargeModal ? (() => {
          const isOpen = ['requested', 'approved', 'on_hold'].includes(dischargeModal.status)
          const isSimpleMode = dischargePolicy.dischargeMode === 'simple'
          const c = dischargeModal.clearances || {}
          const role = user?.role
          const nursingSt = c.nursing?.status || 'pending'
          const handoverSt = c.handover?.status || 'pending'
          const pharmacySt = c.pharmacy?.status || 'not_applicable'
          const insuranceSt = c.insurance?.status || 'not_applicable'
          const billingSt = c.billing?.status || (Number(dischargeModal.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending')
          const summaryDone = Boolean(dischargeModal.documentsComplete || dischargeModal.isFinalizedSummary)
          const applicablePendingDepts = isSimpleMode
            ? (billingSt === 'pending' ? [{ dept: 'billing', label: t('Billing reconciliation'), st: billingSt, can: canClearBilling }] : [])
            : [
                { dept: 'nursing', label: t('Nursing checklist'), st: nursingSt, can: canClearNursing },
                { dept: 'pharmacy', label: t('Pharmacy clearance'), st: pharmacySt, can: canClearPharmacy },
                { dept: 'billing', label: t('Billing reconciliation'), st: billingSt, can: canClearBilling },
                { dept: 'insurance', label: t('Insurance / TPA clearance'), st: insuranceSt, can: canClearInsurance },
                { dept: 'handover', label: t('Patient handover'), st: handoverSt, can: canClearNursing },
              ].filter((item) => item.st !== 'not_applicable' && item.st === 'pending')

          let primaryBtn = null
          if (dischargeModal.status === 'completed') {
            primaryBtn = (
              <button type="button" className="primary-btn" onClick={() => downloadDischargePdf(dischargeModal.dischargeId)}>
                <Download size={14} /> {t('Download Summary PDF')}
              </button>
            )
          } else if (dischargeModal.status === 'on_hold' && canHoldOrCancel) {
            primaryBtn = (
              <button type="button" className="primary-btn" disabled={busy} onClick={resumeDischargeWorkflow}>
                {t('Resume workflow')}
              </button>
            )
          } else if (isOpen && isSimpleMode && ['doctor', 'hospital_admin', 'super_admin'].includes(role) && (canApproveDischarge || canEditDischarge || canManageDischarge)) {
            primaryBtn = (
              <button type="button" className="primary-btn" disabled={busy} onClick={completeSimpleDischarge}>
                {busy ? t('Processing...') : t('Approve & Discharge')}
              </button>
            )
          } else if (isOpen) {
            if (role === 'doctor' && canApproveDischarge && dischargeModal.status === 'requested') {
              primaryBtn = (
                <button type="button" className="primary-btn" disabled={busy} onClick={() => saveDoctorDischargeDecision('approved')}>
                  {t('Approve discharge')}
                </button>
              )
            } else if ((role === 'doctor' || ['super_admin', 'hospital_admin'].includes(role)) && canEditDischarge && dischargeModal.status === 'approved' && !summaryDone) {
              primaryBtn = (
                <button type="button" className="primary-btn" disabled={busy} onClick={saveDischargeDocumentation}>
                  {t('Save documentation')}
                </button>
              )
            } else if (['nursing_staff', 'ward_manager'].includes(role) && canClearNursing) {
              const nextNurse = nursingSt === 'pending' ? { dept: 'nursing', label: t('Mark Nursing Cleared') } : (handoverSt === 'pending' ? { dept: 'handover', label: t('Mark Handover Cleared') } : null)
              if (nextNurse) {
                primaryBtn = (
                  <button type="button" className="primary-btn" disabled={busy} onClick={() => updateDepartmentClearance(nextNurse.dept, 'cleared')}>
                    {nextNurse.label}
                  </button>
                )
              }
            } else if (role === 'pharmacist' && canClearPharmacy && pharmacySt === 'pending') {
              primaryBtn = (
                <button type="button" className="primary-btn" disabled={busy} onClick={() => updateDepartmentClearance('pharmacy', 'cleared')}>
                  {t('Mark Pharmacy Cleared')}
                </button>
              )
            } else if (role === 'accountant' && canClearBilling) {
              if (billingSt === 'pending') {
                primaryBtn = (
                  <button type="button" className="primary-btn" disabled={busy} onClick={() => updateDepartmentClearance('billing', 'cleared')}>
                    {t('Mark Billing Cleared')}
                  </button>
                )
              } else if (insuranceSt === 'pending' && canClearInsurance) {
                primaryBtn = (
                  <button type="button" className="primary-btn" disabled={busy} onClick={() => updateDepartmentClearance('insurance', 'cleared')}>
                    {t('Mark Insurance Cleared')}
                  </button>
                )
              }
            } else if (['super_admin', 'hospital_admin'].includes(role) && canManageDischarge && dischargeModal.status === 'approved' && dischargeModal.documentsComplete) {
              primaryBtn = (
                <button type="button" className="primary-btn" disabled={busy} onClick={completeDischarge}>
                  {t('Complete discharge & release bed')}
                </button>
              )
            }
          }

          const hasSecondary = isOpen && (canHoldOrCancel || (canOverrideClearance && applicablePendingDepts.length > 0))
          return (
            <div className="ad-dt-footer">
              <div className="ad-dt-sec-menu-wrap">
                {hasSecondary && (
                  <>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setTrackerSecMenu((v) => !v)}
                    >
                      {t('More actions')} <ChevronDown size={14} />
                    </button>
                    {trackerSecMenu && (
                      <div className="ad-dt-sec-menu" role="menu">
                        {canHoldOrCancel && dischargeModal.status !== 'on_hold' && (
                          <button type="button" onClick={() => { setTrackerPrompt({ type: 'hold' }); setTrackerSecMenu(false) }}>
                            {t('Put on hold')}
                          </button>
                        )}
                        {canOverrideClearance && applicablePendingDepts
                          .filter((item) => role !== 'accountant' || ['billing', 'insurance'].includes(item.dept))
                          .map((item) => (
                            <button key={`ovr-${item.dept}`} type="button" onClick={() => { setTrackerPrompt({ type: 'override', dept: item.dept, label: item.label }); setTrackerSecMenu(false) }}>
                              {`${t('Exceptional Override')}: ${item.label}`}
                            </button>
                          ))}
                        {canHoldOrCancel && (
                          <button type="button" className="danger" onClick={() => { setTrackerPrompt({ type: 'cancel' }); setTrackerSecMenu(false) }}>
                            {t('Cancel request')}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
              <div className="ad-dt-footer-right" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button type="button" className="btn-secondary" onClick={() => { setDischargeModal(null); setTrackerSecMenu(false); setTrackerPrompt(null) }}>
                  {t('Close')}
                </button>
                {primaryBtn}
              </div>
            </div>
          )
        })() : null}
      >
        {dischargeModal && (() => {
          const isOpen = ['requested', 'approved', 'on_hold'].includes(dischargeModal.status)
          const c = dischargeModal.clearances || {}
          const role = user?.role
          const clinicalDone = dischargeModal.doctorApproval === 'approved'
          const clearanceItems = [
            { key: 'nursing', label: t('Nursing checklist'), st: c.nursing?.status || 'pending', canAct: canClearNursing, dept: 'nursing', detail: c.nursing?.notes || t('Vitals, IV removal & ward checklist') },
            { key: 'pharmacy', label: t('Pharmacy clearance'), st: c.pharmacy?.status || 'not_applicable', canAct: canClearPharmacy, dept: 'pharmacy', detail: c.pharmacy?.notes || t('Medication return & pharmacy settlement') },
            { key: 'billing', label: t('Billing reconciliation'), st: c.billing?.status || (Number(dischargeModal.billing?.pendingAmount || 0) === 0 ? 'cleared' : 'pending'), canAct: canClearBilling, dept: 'billing', detail: `${t('Pending')}: ${formatCurrency(dischargeModal.billing?.pendingAmount || 0, lang, currency)}` },
            { key: 'insurance', label: t('Insurance / TPA clearance'), st: c.insurance?.status || 'not_applicable', canAct: canClearInsurance, dept: 'insurance', detail: c.insurance?.notes || t('Pre-auth & claim settlement') },
            { key: 'handover', label: t('Patient handover'), st: c.handover?.status || 'pending', canAct: canClearNursing, dept: 'handover', detail: c.handover?.notes || t('Patient education & handover') },
          ]
          // Hide Not Applicable stages from main view
          const applicableClearances = clearanceItems.filter((item) => item.st !== 'not_applicable')
          const isSimpleMode = dischargePolicy.dischargeMode === 'simple'
          const clearancesDone = isSimpleMode ? true : applicableClearances.every((item) => ['cleared', 'exceptional_override'].includes(item.st))
          const summaryDone = Boolean(dischargeModal.documentsComplete || dischargeModal.isFinalizedSummary)
          const dischargeDone = dischargeModal.status === 'completed'

          const stages = isSimpleMode
            ? [
                { num: 1, label: t('Clinical & Summary'), done: clinicalDone && summaryDone, active: isOpen && !dischargeDone, hold: dischargeModal.status === 'on_hold' },
                { num: 2, label: t('Discharge'), done: dischargeDone, active: false, hold: dischargeModal.status === 'on_hold' },
              ]
            : [
                { num: 1, label: t('Clinical'), done: clinicalDone, active: !clinicalDone && isOpen, hold: dischargeModal.status === 'on_hold' && !clinicalDone },
                { num: 2, label: t('Clearances'), done: clearancesDone, active: clinicalDone && !clearancesDone && isOpen, hold: dischargeModal.status === 'on_hold' && clinicalDone && !clearancesDone },
                { num: 3, label: t('Summary'), done: summaryDone, active: clinicalDone && !summaryDone && isOpen, hold: false },
                { num: 4, label: t('Discharge'), done: dischargeDone, active: clinicalDone && clearancesDone && summaryDone && !dischargeDone && isOpen, hold: dischargeModal.status === 'on_hold' },
              ]

          const pendingTasks = [
            ...(!clinicalDone ? [{ key: 'clinical', label: t('Doctor clinical approval'), owner: t('Doctor') }] : []),
            ...applicableClearances.filter((x) => x.st === 'pending').map((x) => ({ key: x.key, label: x.label, owner: x.dept })),
            ...(!summaryDone ? [{ key: 'summary', label: t('Discharge summary & instructions'), owner: t('Doctor') }] : []),
          ]

          return (
            <div className="ad-dt-wrap">
              {/* Compact Header */}
              <div className="ad-dt-header">
                <div className="ad-dt-header-top">
                  <div>
                    <div className="ad-dt-patient">{dischargeModal.patient?.fullName} <span style={{ fontWeight: 500, color: '#64748b', fontSize: 13 }}>({dischargeModal.patient?.patientId})</span></div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>{t('Admission')}: {dischargeModal.admission?.admissionId}</div>
                  </div>
                  <span className={`ad-badge ${statusTone[dischargeModal.status] || 'neutral'}`}>{t(titleFromKey(dischargeModal.status))}</span>
                </div>
                <div className="ad-dt-meta-grid">
                  <div className="ad-dt-meta-item">
                    <span>{t('Treating doctor')}</span>
                    <strong>{dischargeModal.doctor?.fullName || '—'}</strong>
                  </div>
                  <div className="ad-dt-meta-item">
                    <span>{t('Ward & Bed')}</span>
                    <strong>{dischargeModal.admission?.room?.wardName || dischargeModal.admission?.room?.roomNumber || dischargeModal.admission?.preferredCategory || '—'}{dischargeModal.admission?.bed?.bedNumber ? ` · ${dischargeModal.admission.bed.bedNumber}` : ''}</strong>
                  </div>
                  <div className="ad-dt-meta-item">
                    <span>{t('Pending balance')}</span>
                    <strong>{formatCurrency(dischargeModal.billing?.pendingAmount || 0, lang, currency)}</strong>
                  </div>
                </div>
                {dischargeModal.status === 'on_hold' && dischargeModal.holdReason && (
                  <div style={{ fontSize: 12.5, color: '#b91c1c', fontWeight: 600 }}>{t('Hold reason')}: {dischargeModal.holdReason}</div>
                )}
                {dischargeModal.status === 'cancelled' && dischargeModal.cancelReason && (
                  <div style={{ fontSize: 12.5, color: '#b91c1c', fontWeight: 600 }}>{t('Cancellation reason')}: {dischargeModal.cancelReason}</div>
                )}
              </div>

              {/* 4-Stage (or 2-Stage Simple) Progress Indicator */}
              <div className="ad-dt-stages" style={isSimpleMode ? { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' } : undefined} aria-label={t('Discharge stages')}>
                {stages.map((st) => (
                  <div key={st.num} className={`ad-dt-stage ${st.done ? 'done' : st.hold ? 'hold' : st.active ? 'active' : ''}`}>
                    <span className="ad-dt-stage-num">{st.done ? '✓' : st.num}</span>
                    <span>{st.label}</span>
                  </div>
                ))}
              </div>

              {/* Inline Prompt for Secondary Actions requiring a reason */}
              {trackerPrompt && isOpen && (
                <div className="ad-dt-inline-prompt">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 13 }}>
                      {trackerPrompt.type === 'hold'
                        ? t('Put on hold reason')
                        : trackerPrompt.type === 'cancel'
                          ? t('Cancel request reason')
                          : `${t('Exceptional Override')}: ${trackerPrompt.label}`}
                    </strong>
                    <button type="button" className="btn-secondary" style={{ padding: '2px 8px', fontSize: 11.5 }} onClick={() => setTrackerPrompt(null)}>{t('Cancel')}</button>
                  </div>
                  <div className="admin-actions-row">
                    {trackerPrompt.type === 'hold' && (
                      <>
                        <input className="ad-input" placeholder={t('Reason for hold...')} value={holdReason} onChange={(e) => setHoldReason(e.target.value)} />
                        <button type="button" className="admin-action-btn deactivate" disabled={busy} onClick={async () => { await placeDischargeOnHold(); setTrackerPrompt(null) }}>{t('Put on hold')}</button>
                      </>
                    )}
                    {trackerPrompt.type === 'cancel' && (
                      <>
                        <input className="ad-input" placeholder={t('Reason for cancellation...')} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
                        <button type="button" className="admin-action-btn deactivate" disabled={busy} onClick={async () => { await cancelDischargeRequest(); setTrackerPrompt(null) }}>{t('Cancel request')}</button>
                      </>
                    )}
                    {trackerPrompt.type === 'override' && (
                      <>
                        <input className="ad-input" placeholder={t('Mandatory override reason (min 5 chars)...')} value={clearanceNote} onChange={(e) => setClearanceNote(e.target.value)} />
                        <button type="button" className="admin-action-btn deactivate" disabled={busy} onClick={async () => { await overrideDepartmentClearance(trackerPrompt.dept); setTrackerPrompt(null) }}>{t('Confirm override')}</button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Simple Discharge Mode: One Compact Form */}
              {isSimpleMode && isOpen && ['doctor', 'hospital_admin', 'super_admin'].includes(role) && (
                <div className="ad-dt-focus-card">
                  <div className="ad-dt-focus-head">
                    <h4>{t('Simple Discharge')}</h4>
                    <span className="ad-badge info">{t('Simple Mode')}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#64748b' }}>{t('Separate nursing, pharmacy, insurance, and handover sign-offs are not required by policy.')}</div>
                  <div className="ad-form-grid">
                    <div className="ad-field"><label>{t('Treatments summary')}</label><textarea className="ad-textarea" value={docForm.treatmentsSummary} onChange={(e) => setDocForm({ ...docForm, treatmentsSummary: e.target.value })} /></div>
                    <div className="ad-field"><label>{t('Medication instructions')}</label><textarea className="ad-textarea" value={docForm.medicationInstructions} onChange={(e) => setDocForm({ ...docForm, medicationInstructions: e.target.value })} /></div>
                    <div className="ad-field"><label>{t('Discharge instructions')}</label><textarea className="ad-textarea" value={docApprovalForm.dischargeInstructions} onChange={(e) => setDocApprovalForm({ ...docApprovalForm, dischargeInstructions: e.target.value })} /></div>
                    <div className="ad-field"><label>{t('Doctor notes')}</label><textarea className="ad-textarea" value={docApprovalForm.doctorNotes} onChange={(e) => setDocApprovalForm({ ...docApprovalForm, doctorNotes: e.target.value })} /></div>
                    <div className="ad-field full"><label>{t('Follow-up recommendations')}</label><input className="ad-input" value={docApprovalForm.followUpRecommendations} onChange={(e) => setDocApprovalForm({ ...docApprovalForm, followUpRecommendations: e.target.value })} /></div>
                    {dischargePolicy.requireBillingClearance && Number(dischargeModal.billing?.pendingAmount || 0) > 0 && dischargeModal.clearances?.billing?.status !== 'exceptional_override' && (
                      <div className="ad-field full">
                        <label>{t('Exceptional billing override reason (if hospital requires clearance)')}</label>
                        <input className="ad-input" placeholder={t('e.g. Approved deferred settlement / humanitarian waiver')} value={billingOverrideReason} onChange={(e) => setBillingOverrideReason(e.target.value)} />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Role-Specific Action Focus (Advanced Mode) */}
              {!isSimpleMode && role === 'doctor' && isOpen && (
                <div className="ad-dt-focus-card">
                  {dischargeModal.status === 'requested' && canApproveDischarge ? (
                    <>
                      <div className="ad-dt-focus-head">
                        <h4>{t('Doctor clinical clearance')}</h4>
                        <button type="button" className="admin-action-btn deactivate" disabled={busy} onClick={() => saveDoctorDischargeDecision('rejected')}>{t('Reject')}</button>
                      </div>
                      <div className="ad-field"><label>{t('Doctor notes')}</label><textarea className="ad-textarea" value={docApprovalForm.doctorNotes} onChange={(e) => setDocApprovalForm({ ...docApprovalForm, doctorNotes: e.target.value })} /></div>
                      <div className="ad-field"><label>{t('Discharge instructions')}</label><textarea className="ad-textarea" value={docApprovalForm.dischargeInstructions} onChange={(e) => setDocApprovalForm({ ...docApprovalForm, dischargeInstructions: e.target.value })} /></div>
                      <div className="ad-field"><label>{t('Follow-up recommendations')}</label><input className="ad-input" value={docApprovalForm.followUpRecommendations} onChange={(e) => setDocApprovalForm({ ...docApprovalForm, followUpRecommendations: e.target.value })} /></div>
                    </>
                  ) : dischargeModal.status === 'approved' && canEditDischarge ? (
                    <>
                      <div className="ad-dt-focus-head">
                        <h4>{t('Discharge documentation')}</h4>
                        <span className={`ad-badge ${summaryDone ? 'success' : 'warning'}`}>{t(summaryDone ? 'Finalized' : 'Pending')}</span>
                      </div>
                      <div className="ad-field"><label>{t('Treatments summary')}</label><textarea className="ad-textarea" value={docForm.treatmentsSummary} onChange={(e) => setDocForm({ ...docForm, treatmentsSummary: e.target.value })} /></div>
                      <div className="ad-field"><label>{t('Medication instructions')}</label><textarea className="ad-textarea" value={docForm.medicationInstructions} onChange={(e) => setDocForm({ ...docForm, medicationInstructions: e.target.value })} /></div>
                      <label className="ad-check-row"><input type="checkbox" checked={docForm.documentsComplete} onChange={(e) => setDocForm({ ...docForm, documentsComplete: e.target.checked })} /><span>{t('Discharge documents complete')}</span></label>
                    </>
                  ) : (
                    <div style={{ fontSize: 13, color: '#475569' }}>{t('Your clinical action for this stage is complete.')}</div>
                  )}
                </div>
              )}

              {['nursing_staff', 'ward_manager'].includes(role) && isOpen && (
                <div className="ad-dt-focus-card">
                  <div className="ad-dt-focus-head">
                    <h4>{t('Nursing & Handover Tasks')}</h4>
                  </div>
                  <div className="ad-dt-task-list">
                    {applicableClearances.filter((x) => ['nursing', 'handover'].includes(x.key)).map((step) => (
                      <div key={step.key} className="ad-dt-task-row">
                        <div>
                          <strong>{step.label}</strong>
                          <div style={{ fontSize: 11.5, color: '#64748b' }}>{step.detail}</div>
                        </div>
                        <div className="ad-timeline-actions">
                          <span className={`ad-badge ${statusTone[step.st] || 'neutral'}`}>{t(titleFromKey(step.st))}</span>
                          {step.canAct && step.st !== 'cleared' && (
                            <button type="button" className="admin-action-btn activate" disabled={busy} onClick={() => updateDepartmentClearance(step.dept, 'cleared')}>{t('Mark cleared')}</button>
                          )}
                          {step.canAct && step.st === 'cleared' && (
                            <button type="button" className="admin-action-btn" disabled={busy} onClick={() => updateDepartmentClearance(step.dept, 'pending')}>{t('Reopen')}</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {role === 'accountant' && isOpen && (
                <div className="ad-dt-focus-card">
                  <div className="ad-dt-focus-head">
                    <h4>{t('Billing & Insurance Reconciliation')}</h4>
                  </div>
                  <div className="ad-dt-task-list">
                    {applicableClearances.filter((x) => ['billing', 'insurance'].includes(x.key)).map((step) => (
                      <div key={step.key} className="ad-dt-task-row">
                        <div>
                          <strong>{step.label}</strong>
                          <div style={{ fontSize: 11.5, color: '#64748b' }}>{step.detail}</div>
                        </div>
                        <div className="ad-timeline-actions">
                          <span className={`ad-badge ${statusTone[step.st] || 'neutral'}`}>{t(titleFromKey(step.st))}</span>
                          {step.canAct && step.st !== 'cleared' && (
                            <button type="button" className="admin-action-btn activate" disabled={busy} onClick={() => updateDepartmentClearance(step.dept, 'cleared')}>{t('Mark cleared')}</button>
                          )}
                          {step.canAct && step.st === 'cleared' && (
                            <button type="button" className="admin-action-btn" disabled={busy} onClick={() => updateDepartmentClearance(step.dept, 'pending')}>{t('Reopen')}</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  {canEditBilling && (
                    <div className="ad-form-grid" style={{ marginTop: 4 }}>
                      <div className="ad-field"><label>{`${t('Other charges')} (${currency})`}</label><input className="ad-input" type="number" min={0} value={billForm.otherCharges} onChange={(e) => setBillForm({ ...billForm, otherCharges: e.target.value })} /></div>
                      <div className="ad-field"><label>{`${t('Discounts')} (${currency})`}</label><input className="ad-input" type="number" min={0} value={billForm.discounts} onChange={(e) => setBillForm({ ...billForm, discounts: e.target.value })} /></div>
                      <div className="ad-field full">
                        <button type="button" className="btn-secondary" disabled={busy} onClick={saveDischargeBilling}>{t('Update billing')}</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {role === 'pharmacist' && isOpen && (
                <div className="ad-dt-focus-card">
                  <div className="ad-dt-focus-head">
                    <h4>{t('Pharmacy Clearance')}</h4>
                  </div>
                  {applicableClearances.filter((x) => x.key === 'pharmacy').length ? (
                    <div className="ad-dt-task-list">
                      {applicableClearances.filter((x) => x.key === 'pharmacy').map((step) => (
                        <div key={step.key} className="ad-dt-task-row">
                          <div><strong>{step.label}</strong><div style={{ fontSize: 11.5, color: '#64748b' }}>{step.detail}</div></div>
                          <div className="ad-timeline-actions">
                            <span className={`ad-badge ${statusTone[step.st] || 'neutral'}`}>{t(titleFromKey(step.st))}</span>
                            {step.canAct && step.st !== 'cleared' && (
                              <button type="button" className="admin-action-btn activate" disabled={busy} onClick={() => updateDepartmentClearance('pharmacy', 'cleared')}>{t('Mark cleared')}</button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, color: '#475569' }}>{t('Pharmacy clearance is not required for this discharge.')}</div>
                  )}
                </div>
              )}

              {!isSimpleMode && ['hospital_admin', 'super_admin'].includes(role) && isOpen && (
                <div className="ad-dt-focus-card">
                  <div className="ad-dt-focus-head">
                    <h4>{t('Remaining Actionable Tasks')}</h4>
                    <span className={`ad-badge ${pendingTasks.length === 0 ? 'success' : 'warning'}`}>
                      {pendingTasks.length === 0 ? t('Ready for discharge') : `${pendingTasks.length} ${t('pending')}`}
                    </span>
                  </div>
                  {pendingTasks.length > 0 ? (
                    <div className="ad-dt-task-list">
                      {pendingTasks.map((task) => (
                        <div key={task.key} className="ad-dt-task-row">
                          <strong>{task.label}</strong>
                          <span className="ad-badge neutral">{task.owner}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, color: '#047857', fontWeight: 600 }}>{t('All required clearances and documentation are complete.')}</div>
                  )}
                  {dischargeModal.status === 'approved' && canEditDischarge && !dischargeModal.documentsComplete && (
                    <div style={{ display: 'grid', gap: 8, paddingTop: 6, borderTop: '1px solid #f1f5f9' }}>
                      <div className="ad-field"><label>{t('Treatments summary')}</label><textarea className="ad-textarea" value={docForm.treatmentsSummary} onChange={(e) => setDocForm({ ...docForm, treatmentsSummary: e.target.value })} /></div>
                      <div className="ad-field"><label>{t('Medication instructions')}</label><textarea className="ad-textarea" value={docForm.medicationInstructions} onChange={(e) => setDocForm({ ...docForm, medicationInstructions: e.target.value })} /></div>
                      <label className="ad-check-row"><input type="checkbox" checked={docForm.documentsComplete} onChange={(e) => setDocForm({ ...docForm, documentsComplete: e.target.checked })} /><span>{t('Discharge documents complete')}</span></label>
                    </div>
                  )}
                  {canManageDischarge && dischargeModal.status === 'approved' && dischargeModal.documentsComplete && Number(dischargeModal.billing?.pendingAmount || 0) > 0 && (
                    <div className="ad-field">
                      <label>{t('Exceptional billing override reason (if hospital requires clearance)')}</label>
                      <input className="ad-input" placeholder={t('e.g. Approved deferred settlement / humanitarian waiver')} value={billingOverrideReason} onChange={(e) => setBillingOverrideReason(e.target.value)} />
                    </div>
                  )}
                </div>
              )}

              {/* Collapsible: Department Clearances */}
              <details className="ad-dt-collapse">
                <summary>
                  <span>{t('Detailed clearances')} ({applicableClearances.filter((x) => ['cleared', 'exceptional_override'].includes(x.st)).length}/{applicableClearances.length})</span>
                  <ChevronDown size={14} />
                </summary>
                <div className="ad-dt-collapse-body">
                  {applicableClearances.map((step) => (
                    <div key={step.key} className="ad-dt-task-row">
                      <div>
                        <strong>{step.label}</strong>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>{step.detail}</div>
                      </div>
                      <div className="ad-timeline-actions">
                        <span className={`ad-badge ${statusTone[step.st] || 'neutral'}`}>{t(titleFromKey(step.st))}</span>
                        {step.canAct && isOpen && step.st !== 'cleared' && (
                          <button type="button" className="admin-action-btn activate" disabled={busy} onClick={() => updateDepartmentClearance(step.dept, 'cleared')}>{t('Mark cleared')}</button>
                        )}
                        {step.canAct && isOpen && step.st !== 'not_applicable' && ['pharmacy', 'insurance'].includes(step.dept) && (
                          <button type="button" className="admin-action-btn" disabled={busy} onClick={() => updateDepartmentClearance(step.dept, 'not_applicable')}>{t('N/A')}</button>
                        )}
                        {step.canAct && isOpen && step.st === 'cleared' && (
                          <button type="button" className="admin-action-btn" disabled={busy} onClick={() => updateDepartmentClearance(step.dept, 'pending')}>{t('Reopen')}</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </details>

              {/* Collapsible: Billing Breakdown */}
              <details className="ad-dt-collapse">
                <summary>
                  <span>{t('Billing breakdown')} · {formatCurrency(dischargeModal.billing?.totalAmount || 0, lang, currency)}</span>
                  <ChevronDown size={14} />
                </summary>
                <div className="ad-dt-collapse-body">
                  <div className="ad-summary-box">
                    <div className="ad-summary-row"><span>{t('Room charges')}</span><strong>{formatCurrency(dischargeModal.billing?.roomCharges || 0, lang, currency)}</strong></div>
                    <div className="ad-summary-row"><span>{t('Tests, consultations & pharmacy')}</span><strong>{formatCurrency((dischargeModal.billing?.testCharges || 0) + (dischargeModal.billing?.consultationCharges || 0) + (dischargeModal.billing?.pharmacyCharges || 0), lang, currency)}</strong></div>
                    <div className="ad-summary-row"><span>{t('Total / Verified paid / Pending')}</span><strong>{formatCurrency(dischargeModal.billing?.totalAmount || 0, lang, currency)} / {formatCurrency(dischargeModal.billing?.amountPaid || 0, lang, currency)} / {formatCurrency(dischargeModal.billing?.pendingAmount || 0, lang, currency)}</strong></div>
                  </div>
                  {canEditBilling && isOpen && role !== 'accountant' && (
                    <div className="ad-form-grid">
                      <div className="ad-field"><label>{`${t('Other charges')} (${currency})`}</label><input className="ad-input" type="number" min={0} value={billForm.otherCharges} onChange={(e) => setBillForm({ ...billForm, otherCharges: e.target.value })} /></div>
                      <div className="ad-field"><label>{`${t('Discounts')} (${currency})`}</label><input className="ad-input" type="number" min={0} value={billForm.discounts} onChange={(e) => setBillForm({ ...billForm, discounts: e.target.value })} /></div>
                      <div className="ad-field full"><button type="button" className="btn-secondary" disabled={busy} onClick={saveDischargeBilling}>{t('Update billing')}</button></div>
                    </div>
                  )}
                </div>
              </details>

              {/* Collapsible: Audit & Workflow History */}
              {Array.isArray(dischargeModal.workflowHistory) && dischargeModal.workflowHistory.length > 0 && (
                <details className="ad-dt-collapse">
                  <summary>
                    <span>{t('Audit & workflow history')} ({dischargeModal.workflowHistory.length})</span>
                    <ChevronDown size={14} />
                  </summary>
                  <div className="ad-dt-collapse-body">
                    <div className="ad-history-list">
                      {[...dischargeModal.workflowHistory].reverse().map((h, i) => (
                        <div key={`${h.action}-${i}`} className="ad-history-row">
                          <div>
                            <strong>{h.action}</strong> {h.note ? `· ${h.note}` : ''}
                            <div style={{ color: '#64748b' }}>{h.actorName || h.actorRole || 'System'}</div>
                          </div>
                          <span style={{ color: '#64748b', whiteSpace: 'nowrap' }}>{h.at ? new Date(h.at).toLocaleString() : ''}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </details>
              )}
            </div>
          )
        })()}
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(confirmToggleRoom)}
        onClose={() => setConfirmToggleRoom(null)}
        onConfirm={toggleRoomStatus}
        title={confirmToggleRoom?.isActive ? t('Deactivate room/ward') : t('Activate room/ward')}
        message={confirmToggleRoom ? `${confirmToggleRoom.name || confirmToggleRoom.roomNumber}` : ''}
        confirmLabel={confirmToggleRoom?.isActive ? t('Deactivate') : t('Activate')}
        loading={busy}
      />
    </div>
  )
}
