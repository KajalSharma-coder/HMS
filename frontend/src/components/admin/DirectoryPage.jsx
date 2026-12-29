import { useEffect, useState } from 'react'
import { Building2, Check, ChevronLeft, ChevronRight, Eye, History, KeyRound, Plus, Search, Shield, UserRound, UserRoundCog, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../../hooks/useAuth'
import { hospitalService } from '../../services/hospital.service'
import { patientService } from '../../services/patient.service'
import { doctorService } from '../../services/doctor.service'
import { departmentService } from '../../services/department.service'
import { staffService } from '../../services/staff.service'
import { roleService } from '../../services/role.service'
import api from '../../services/api'
import { permissionKeys, permissionModuleLabels, permissionActionLabels } from '../../config/permissionMatrix'
import { Modal } from '../ui/Modal'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate, formatDateTime, formatNumber, formatCurrency } from '../../i18n/messages'

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const staffRoles = [
  ['doctor', 'Doctor'], ['receptionist', 'Receptionist'], ['accountant', 'Accountant'],
  ['lab_staff', 'Laboratory staff'], ['pharmacist', 'Pharmacist'], ['ward_manager', 'Ward manager'],
  ['nursing_staff', 'Nursing staff'], ['inventory_manager', 'Inventory manager'], ['hr_manager', 'HR manager'],
]
const configs = {
  patients: { title: 'Patients', singular: 'Patient', icon: Users, service: patientService, collection: 'patients', idKey: 'patientId', fields: [
    ['fullName', 'Full name', 'text', true], ['dateOfBirth', 'Date of birth', 'date'], ['age', 'Age', 'number'],
    ['gender', 'Gender', 'select', true, [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']]],
    ['mobile', 'Mobile number', 'tel', true], ['alternateMobile', 'Alternate mobile', 'tel'], ['email', 'Email address', 'email'],
    ['address', 'Address', 'textarea'], ['bloodGroup', 'Blood group', 'select', false, [['A+', 'A+'], ['A-', 'A-'], ['B+', 'B+'], ['B-', 'B-'], ['AB+', 'AB+'], ['AB-', 'AB-'], ['O+', 'O+'], ['O-', 'O-']]],
    ['emergencyContactName', 'Emergency contact name', 'text'], ['emergencyContactMobile', 'Emergency contact mobile', 'tel'],
    ['guardianName', 'Guardian name', 'text'], ['guardianMobile', 'Guardian mobile', 'tel'],
    ['visitType', 'Visit / registration type', 'select', false, [['general_illness', 'General Illness'], ['accident', 'Accident'], ['emergency', 'Emergency'], ['surgery', 'Surgery / Operation'], ['routine_checkup', 'Routine Checkup'], ['follow_up', 'Follow-up'], ['maternity', 'Maternity'], ['other', 'Other']]],
    ['arrivalSource', 'Patient arrival source', 'select', false, [['self_walk_in', 'Self / Walk-in'], ['doctor_referral', 'Doctor Referral'], ['hospital_referral', 'Hospital / Clinic Referral'], ['ambulance', 'Ambulance / Emergency'], ['other', 'Other']]],
    ['arrivalSourceDetails', 'Referral / arrival details', 'text'],
    ['billingCategory', 'Billing category', 'select', false, [['self_pay', 'Self-Pay / Cash'], ['health_insurance', 'Health Insurance'], ['tpa_cashless', 'TPA / Cashless'], ['government_scheme', 'Government Scheme'], ['corporate_sponsored', 'Corporate Sponsored'], ['charity_sponsored', 'Charity / Sponsored'], ['other', 'Other']]],
    ['chiefComplaint', 'Chief complaint / reason for visit', 'text'],
    ['medicalCondition', 'Medical condition / disease', 'text'],
    ['allergyStatus', 'Allergy status', 'select', false, [['unknown', 'Unknown (Not yet assessed)'], ['none_known', 'No Known Allergies'], ['confirmed', 'Confirmed Allergies']]],
    ['previousMedicalHistory', 'Previous medical history', 'textarea'],
  ] },
  doctors: { title: 'Doctors', singular: 'Doctor', icon: UserRound, service: doctorService, collection: 'doctors', idKey: 'doctorId', fields: [
    ['fullName', 'Full name', 'text', true], ['gender', 'Gender', 'select', false, [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']]], ['dateOfBirth', 'Date of birth', 'date'],
    ['mobile', 'Mobile number', 'tel', true], ['email', 'Email address', 'email'], ['profilePhoto', 'Photograph URL', 'url'],
    ['department', 'Department', 'department', true], ['qualification', 'Qualification', 'text', true], ['specialization', 'Specialization', 'text', true],
    ['registrationNumber', 'Medical registration number', 'text'], ['designation', 'Designation', 'text'], ['experience', 'Experience (years)', 'number', true],
    ['consultationFees', 'Consultation fees (INR)', 'number', true], ['appointmentDurationMinutes', 'Appointment duration (minutes)', 'number', true],
    ['availableDays', 'Available days', 'days'], ['availableFrom', 'Available from', 'time12'], ['availableTo', 'Available until', 'time12'],
    ['revisitAllowed', 'Allow 30-day revisit policy', 'checkbox'], ['mobilePublicApproved', 'Show phone number in Patient Portal', 'checkbox'], ['emailPublicApproved', 'Show email address in Patient Portal', 'checkbox'],
    ['leaveDates', 'Leave dates', 'dateList'], ['blockedSlots', 'Blocked slots', 'blockedSlots'],
    ['createLoginAccount', 'Create linked login account for this doctor', 'checkbox'],
    ['temporaryPassword', 'Temporary password', 'password'],
    ['confirmPassword', 'Confirm temporary password', 'password'],
    ['user', 'Linked doctor staff account', 'doctorUser'],
  ] },
  departments: { title: 'Departments', singular: 'Department', icon: Building2, service: departmentService, collection: 'departments', idKey: 'slug', fields: [
    ['name', 'Department name', 'text', true], ['description', 'Description', 'textarea'], ['head', 'Department head', 'staffUser'],
  ] },
  staff: { title: 'Staff management', singular: 'Staff member', icon: UserRoundCog, service: staffService, collection: 'users', idKey: 'email', fields: [
    ['name', 'Full name', 'text', true], ['employeeId', 'Employee ID', 'text'], ['email', 'Email address', 'email', true], ['mobile', 'Mobile number', 'tel'],
    ['jobTitle', 'Designation', 'text'], ['department', 'Department', 'department'], ['role', 'Role', 'role', true], ['customRole', 'Custom role', 'customRole'], ['password', 'Temporary password', 'password', true], ['confirmPassword', 'Confirm temporary password', 'password', true], ['allowOverrides', 'Employee permission allows', 'allowOverrides'], ['denyOverrides', 'Employee permission denies', 'denyOverrides'],
  ] },
}

const emptyPage = { page: 1, limit: 10, total: 0, pages: 0 }
const phoneRegex = /^[+\d][\d\s().-]{6,22}$/
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const hours12 = Array.from({ length: 12 }, (_, idx) => String(idx + 1).padStart(2, '0'))
const minutesOptions = ['00', '15', '30', '45']
const doctorSectionOrder = [
  ['Personal Details', ['fullName', 'gender', 'dateOfBirth', 'mobile', 'email', 'profilePhoto']],
  ['Professional Details', ['department', 'qualification', 'specialization', 'registrationNumber', 'designation', 'experience']],
  ['Consultation Schedule', ['consultationFees', 'appointmentDurationMinutes', 'availableDays', 'availableFrom', 'availableTo', 'revisitAllowed', 'mobilePublicApproved', 'emailPublicApproved', 'leaveDates', 'blockedSlots']],
  ['Login Credentials', ['createLoginAccount', 'temporaryPassword', 'confirmPassword', 'user']],
]

function to24hMinutes(hhmm) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(hhmm || ''))) return null
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

function parse24hTo12h(hhmm) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(hhmm || ''))) return { hour12: '', minute: '', period: 'AM' }
  const [h, m] = hhmm.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return { hour12: String(h12).padStart(2, '0'), minute: String(m).padStart(2, '0'), period }
}

function format12hTo24h(hour12, minute, period) {
  if (!hour12 || !minute) return ''
  let h = Number(hour12) % 12
  if (period === 'PM') h += 12
  return `${String(h).padStart(2, '0')}:${minute}`
}

function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function format24hTo12hLabel(hhmm) {
  const { hour12, minute, period } = parse24hTo12h(hhmm)
  return hour12 && minute ? `${hour12}:${minute} ${period}` : hhmm
}

function generateTempPassword() {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return `Tmp${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}!9`
}
const cleanForm = (config, row) => Object.fromEntries(config.fields.filter(([key]) => !['password', 'temporaryPassword', 'confirmPassword'].includes(key)).map(([key, , type]) => {
  const value = row?.[key]
  if (!row && (key === 'createLoginAccount' || key === 'revisitAllowed')) return [key, true]
  if (type === 'checkbox') return [key, Boolean(value)]
  return [key, (key === 'customRole' ? value?.id || value?._id : value?._id) ?? value ?? (['permissions', 'availableDays', 'allowOverrides', 'denyOverrides', 'leaveDates', 'blockedSlots'].includes(key) ? [] : '')]
}))

export default function DirectoryPage({ module, initialDepartment = '', initialOpenCreate = false, onViewDoctors, onViewStaff }) {
  const config = configs[module]
  const { user } = useAuth()
  const { config: appearance, t } = useCustomization()
  const isSuperAdmin = user?.role === 'super_admin'
  const [hospitals, setHospitals] = useState([])
  const [hospitalId, setHospitalId] = useState(user?.hospital?.id || '')
  const [rows, setRows] = useState([])
  const [departments, setDepartments] = useState([])
  const [doctorUsers,setDoctorUsers]=useState([])
  const [roleOptions, setRoleOptions] = useState([])
  const [pagination, setPagination] = useState(emptyPage)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [gender, setGender] = useState('')
  const [department, setDepartment] = useState(initialDepartment)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({})
  const [fieldErrors, setFieldErrors] = useState({})
  const [leaveDateDraft, setLeaveDateDraft] = useState('')
  const [blockedSlotDraft, setBlockedSlotDraft] = useState({ date: '', slotStart: '' })
  const [viewing, setViewing] = useState(null)
  const [pendingToggle, setPendingToggle] = useState(null)
  const [toggling, setToggling] = useState(false)
  const [resetTarget, setResetTarget] = useState(null)
  const [pendingDoctorReset, setPendingDoctorReset] = useState(null)
  const [resetPasswordInput, setResetPasswordInput] = useState('')
  const [resetIssuedPassword, setResetIssuedPassword] = useState('')
  const [resetting, setResetting] = useState(false)
  const [createLoginOpen, setCreateLoginOpen] = useState(false)
  const [createLoginEmail, setCreateLoginEmail] = useState('')
  const [createLoginPassword, setCreateLoginPassword] = useState('')
  const [creatingLogin, setCreatingLogin] = useState(false)
  const [createdLoginCreds, setCreatedLoginCreds] = useState(null)
  const [togglingLogin, setTogglingLogin] = useState(false)
  const [activityTarget, setActivityTarget] = useState(null)
  const [activityLogs, setActivityLogs] = useState([])
  const [activityLoading, setActivityLoading] = useState(false)
  const Icon = config.icon

  // The initial lookup is asynchronous; state is updated after the API responds.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => {
    if (!isSuperAdmin) return
    hospitalService.getHospitals({ limit: 100 }).then(({ data }) => {
      const list = data.data.hospitals || []
      setHospitals(list)
      setHospitalId((current) => current || list[0]?._id || '')
    }).catch(() => toast.error('Could not load hospital choices'))
  }, [isSuperAdmin])

  // oxlint-disable react/set-state-in-effect
  useEffect(() => {
    if (!hospitalId) return undefined
    let current = true
    const params = { page, limit: 10, search: search || undefined, status: status || undefined, hospital: isSuperAdmin ? hospitalId : undefined }
    if (module === 'patients' && gender) params.gender = gender
    if (['doctors', 'staff'].includes(module) && department) params.department = department
    setLoading(true); setError('')
    const request = config.service.list(params)
    const departmentRequest = ['doctors', 'staff'].includes(module) || module === 'departments' ? departmentService.list({ hospital: isSuperAdmin ? hospitalId : undefined, limit: 100 }) : Promise.resolve(null)
    const doctorUserRequest = ['doctors', 'departments'].includes(module) ? staffService.list({ hospital: isSuperAdmin ? hospitalId : undefined, limit: 100, status: 'active', role: module === 'doctors' ? 'doctor' : undefined }) : Promise.resolve(null)
    const roleRequest = module === 'staff' && hasPermission('roles:view') ? roleService.list({ hospital: isSuperAdmin ? hospitalId : undefined }) : Promise.resolve(null)
    Promise.all([request, departmentRequest, doctorUserRequest, roleRequest]).then(([result, deptResult, usersResult, rolesResult]) => {
      if (!current) return
      const payload = result.data.data
      setRows(payload[config.collection] || [])
      setPagination(payload.pagination || emptyPage)
      if (deptResult) {
        const choices = deptResult.data.data.departments || []
        setDepartments(choices)
        if (department && !choices.some((item) => item._id === department)) setDepartment('')
      }
      if (usersResult) setDoctorUsers((usersResult.data.data.users || []).map((item) => [item.id, `${item.name} · ${item.email}`, item.role]))
      if (rolesResult) setRoleOptions((rolesResult.data.data.roles || []).filter(role => role.isActive && role.permissions.every(permission => hasPermission(permission))).map(role => [role._id, role.name]))
    }).catch((requestError) => {
      if (!current) return
      setError(requestError.response?.data?.message || `Could not load ${config.title.toLowerCase()}`)
      setRows([])
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [config, department, gender, hospitalId, isSuperAdmin, module, page, search, status])
  // oxlint-enable react/set-state-in-effect

  const hospitalParams = isSuperAdmin ? { hospital: hospitalId } : {}

  function openCreate() { setEditing(null); setFieldErrors({}); setLeaveDateDraft(''); setBlockedSlotDraft({ date: '', slotStart: '' }); setForm(cleanForm(config)); setFormOpen(true) }
  // oxlint-disable-next-line react/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { if (initialOpenCreate) openCreate() }, [initialOpenCreate])
  function openEdit(row) {
    setEditing(row)
    setFieldErrors({})
    setLeaveDateDraft('')
    setBlockedSlotDraft({ date: '', slotStart: '' })
    const initial = cleanForm(config, row)
    if (module === 'staff') { initial.allowOverrides = row.permissionOverrides?.allow || []; initial.denyOverrides = row.permissionOverrides?.deny || [] }
    setForm(initial)
    setFormOpen(true)
  }
  function setField(key, value) {
    setForm((current) => ({ ...current, [key]: value }))
    setFieldErrors((current) => {
      if (!current[key] && !(['availableFrom', 'availableTo', 'appointmentDurationMinutes'].includes(key) && (current.availableFrom || current.availableTo || current.appointmentDurationMinutes))) return current
      const next = { ...current }
      delete next[key]
      if (['availableFrom', 'availableTo', 'appointmentDurationMinutes'].includes(key)) {
        delete next.availableFrom
        delete next.availableTo
      }
      return next
    })
  }
  function submitSearch(event) { event.preventDefault(); setPage(1); setSearch(searchInput.trim()) }

  function validateDoctorForm() {
    const errors = {}
    if (!String(form.fullName || '').trim() || String(form.fullName).trim().length < 2) errors.fullName = t('Enter full name (minimum 2 characters)')
    if (!form.department) errors.department = t('Select a department')
    if (!String(form.qualification || '').trim() || String(form.qualification).trim().length < 2) errors.qualification = t('Enter qualification (minimum 2 characters)')
    if (!String(form.specialization || '').trim() || String(form.specialization).trim().length < 2) errors.specialization = t('Enter specialization (minimum 2 characters)')
    const exp = Number(form.experience)
    if (form.experience === '' || form.experience === undefined || !Number.isInteger(exp) || exp < 0 || exp > 80) errors.experience = t('Enter whole years of experience (0-80)')
    const mob = String(form.mobile || '').trim()
    if (!mob || !phoneRegex.test(mob)) errors.mobile = t('Enter a valid mobile number (7-23 digits)')
    const emailVal = String(form.email || '').trim()
    if (!editing && form.createLoginAccount && !emailVal) errors.email = t('Email address is required for doctor login account')
    else if (emailVal && !emailRegex.test(emailVal)) errors.email = t('Enter a valid email address')
    if (form.dateOfBirth) {
      const dob = new Date(form.dateOfBirth)
      const now = new Date()
      if (Number.isNaN(dob.getTime()) || dob > now) errors.dateOfBirth = t('Date of birth cannot be in the future')
    }
    const fee = Number(form.consultationFees)
    if (form.consultationFees === '' || form.consultationFees === undefined || !Number.isFinite(fee) || fee < 0 || fee > 10000000) errors.consultationFees = t('Enter a valid consultation fee (0 or higher)')
    const dur = Number(form.appointmentDurationMinutes)
    if (form.appointmentDurationMinutes === '' || form.appointmentDurationMinutes === undefined || !Number.isInteger(dur) || dur < 15 || dur > 240) errors.appointmentDurationMinutes = t('Duration must be between 15 and 240 minutes')
    const hasFrom = Boolean(form.availableFrom)
    const hasTo = Boolean(form.availableTo)
    if (hasFrom !== hasTo) {
      if (!hasFrom) errors.availableFrom = t('Select start time')
      if (!hasTo) errors.availableTo = t('Select end time')
    } else if (hasFrom && hasTo) {
      const fromMin = to24hMinutes(form.availableFrom)
      const toMin = to24hMinutes(form.availableTo)
      if (fromMin === null) errors.availableFrom = t('Select a valid start time')
      if (toMin === null) errors.availableTo = t('Select a valid end time')
      if (fromMin !== null && toMin !== null) {
        if (toMin <= fromMin) errors.availableTo = t('End time must be later than start time')
        else if (Number.isInteger(dur) && dur >= 15 && (toMin - fromMin) < dur) errors.availableTo = t('Working hours must be at least as long as appointment duration')
      }
    }
    if (!editing && form.createLoginAccount) {
      if (!form.temporaryPassword || String(form.temporaryPassword).length < 10) errors.temporaryPassword = t('Temporary password must be at least 10 characters')
      if (form.confirmPassword !== form.temporaryPassword) errors.confirmPassword = t('Temporary passwords do not match')
    }
    if (Array.isArray(form.leaveDates) && form.leaveDates.some((d) => !isValidIsoDate(d))) {
      errors.leaveDates = t('Each leave date must be a valid calendar date')
    }
    if (Array.isArray(form.blockedSlots) && form.blockedSlots.some((s) => !s || !isValidIsoDate(s.date) || to24hMinutes(s.slotStart) === null)) {
      errors.blockedSlots = t('Each blocked slot must have a valid date and time')
    }
    return errors
  }

  async function submitForm(event) {
    event.preventDefault()
    if (saving) return
    if (!hospitalId) { toast.error(t('Select a hospital first'), { id: 'form-validation-error' }); return }
    if (module === 'patients' && !form.dateOfBirth && (form.age === '' || form.age === undefined)) { toast.error(t('Enter date of birth or age'), { id: 'form-validation-error' }); return }
    if (module === 'doctors') {
      const errors = validateDoctorForm()
      if (Object.keys(errors).length) {
        setFieldErrors(errors)
        toast.error(t('Please fix the highlighted fields'), { id: 'form-validation-error' })
        return
      }
    }
    const payload = { ...form }
    if (module === 'patients' && payload.age !== '') payload.age = Number(payload.age)
    if (module === 'doctors') {
      payload.experience = Number(payload.experience)
      payload.consultationFees = Number(payload.consultationFees)
      payload.appointmentDurationMinutes = Number(payload.appointmentDurationMinutes || 30)
      payload.leaveDates = Array.isArray(payload.leaveDates) ? [...new Set(payload.leaveDates.filter(Boolean))] : []
      payload.blockedSlots = Array.isArray(payload.blockedSlots) ? payload.blockedSlots.filter((row) => row?.date && row?.slotStart).map((row) => ({ date: row.date, slotStart: row.slotStart })) : []
      payload.user = !editing && form.createLoginAccount ? null : (payload.user || null)
      delete payload.confirmPassword
      if (editing || !form.createLoginAccount) { delete payload.createLoginAccount; delete payload.temporaryPassword }
    }
    if (isSuperAdmin) payload.hospital = hospitalId
    if (module === 'staff') {
      payload.permissionOverrides = { allow: payload.allowOverrides || [], deny: payload.denyOverrides || [] }
      payload.customRole = payload.customRole || null
      if (!editing && payload.password !== payload.confirmPassword) { toast.error(t('Temporary passwords do not match'), { id: 'form-validation-error' }); return }
      delete payload.allowOverrides; delete payload.denyOverrides; delete payload.permissions; delete payload.confirmPassword
      if (editing) delete payload.password
      if (!hasPermission('users:manage') && editing) { delete payload.permissionOverrides; delete payload.customRole }
    }
    const targetId = editing?.id || editing?._id
    if (editing && !targetId) { toast.error(t('Invalid record identifier')); return }
    setSaving(true)
    try {
      if (editing) await config.service.update(targetId, payload, hospitalParams)
      else await config.service.create(payload)
      toast.success(`${config.singular} ${editing ? 'updated' : 'created'}`)
      setFieldErrors({})
      setFormOpen(false)
      await loadRows()
    } catch (requestError) {
      const serverFieldErrors = requestError.response?.data?.fieldErrors
      if (serverFieldErrors && typeof serverFieldErrors === 'object') setFieldErrors((current) => ({ ...current, ...serverFieldErrors }))
      toast.error(requestError.response?.data?.message || `Could not save ${config.singular.toLowerCase()}`, { id: 'form-submit-error' })
    }
    finally { setSaving(false) }
  }

  async function loadRows() {
    const params = { page, limit: 10, search: search || undefined, status: status || undefined, hospital: isSuperAdmin ? hospitalId : undefined }
    if (module === 'patients' && gender) params.gender = gender
    if (['doctors', 'staff'].includes(module) && department) params.department = department
    const { data } = await config.service.list(params)
    setRows(data.data[config.collection] || [])
    setPagination(data.data.pagination || emptyPage)
  }

  async function confirmToggle() {
    const targetId = pendingToggle?.id || pendingToggle?._id
    if (!targetId) return
    setToggling(true)
    try {
      await config.service.toggleStatus(targetId, hospitalParams)
      toast.success(`${config.singular} ${pendingToggle.isActive ? 'deactivated' : 'activated'}`)
      setPendingToggle(null)
      await loadRows()
    } catch (requestError) { toast.error(requestError.response?.data?.message || 'Could not update status') }
    finally { setToggling(false) }
  }

  async function viewProfile(row) {
    const targetId = row?.id || row?._id
    if (!targetId) return
    try {
      const { data } = await config.service.get(targetId, hospitalParams)
      setViewing(data.data.patient || data.data.doctor || data.data.department || data.data.user)
    } catch (requestError) { toast.error(requestError.response?.data?.message || 'Could not load profile') }
  }

  function viewDoctors(departmentRow) {
    onViewDoctors?.(departmentRow?.id || departmentRow?._id)
  }
  function viewStaff(departmentRow) { onViewStaff?.(departmentRow?.id || departmentRow?._id) }
  function hasPermission(permission) { return user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(permission) }

  async function submitResetPassword(event) {
    event.preventDefault()
    const targetId = resetTarget?.id || resetTarget?._id
    if (!targetId) return
    if (resetPasswordInput && resetPasswordInput.length < 10) { toast.error(t('Temporary password must be at least 10 characters')); return }
    setResetting(true)
    try {
      const { data } = await staffService.resetPassword(targetId, resetPasswordInput ? { password: resetPasswordInput } : {}, hospitalParams)
      setResetIssuedPassword(data.data.temporaryPassword)
      toast.success(t('Temporary password issued'))
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || t('Could not reset password'))
    } finally {
      setResetting(false)
    }
  }

  function openCreateDoctorLogin() {
    setCreateLoginEmail(String(form.email || editing?.email || '').trim())
    setCreateLoginPassword('')
    setCreatedLoginCreds(null)
    setCreateLoginOpen(true)
  }

  async function submitCreateDoctorLogin(event) {
    event.preventDefault()
    const doctorId = editing?.id || editing?._id
    if (!doctorId) return
    const emailValue = createLoginEmail.trim()
    if (!emailValue || !emailRegex.test(emailValue)) {
      toast.error(t('Enter a valid email address'))
      return
    }
    if (createLoginPassword && createLoginPassword.length < 10) {
      toast.error(t('Temporary password must be at least 10 characters'))
      return
    }
    setCreatingLogin(true)
    try {
      const payload = { email: emailValue, ...(createLoginPassword ? { temporaryPassword: createLoginPassword } : {}) }
      const { data } = await doctorService.createLoginAccount(doctorId, payload, hospitalParams)
      const updatedDoctor = data.data.doctor
      const createdUser = data.data.user
      const newUserId = createdUser?.id || createdUser?._id || updatedDoctor?.user?._id || updatedDoctor?.user?.id || ''
      if (updatedDoctor) setEditing(updatedDoctor)
      if (newUserId) {
        setField('user', newUserId)
        if (!form.email && createdUser?.email) setField('email', createdUser.email)
        setDoctorUsers((current) => {
          const exists = current.some(([id]) => id === newUserId)
          if (exists) return current
          return [[newUserId, `${createdUser.name} · ${createdUser.email}`, 'doctor'], ...current]
        })
      }
      setCreatedLoginCreds({ email: createdUser?.email || emailValue, temporaryPassword: data.data.temporaryPassword })
      toast.success(t('Doctor login account created and linked'))
      await loadRows()
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || t('Could not create doctor login account'))
    } finally {
      setCreatingLogin(false)
    }
  }

  async function toggleDoctorLoginAccess(linkedUserId) {
    if (!linkedUserId) return
    setTogglingLogin(true)
    try {
      const { data } = await staffService.toggleStatus(linkedUserId, hospitalParams)
      const updatedUser = data.data?.user
      setEditing((current) => {
        if (!current) return current
        const nextActive = updatedUser?.isActive ?? !(current.user?.isActive !== false)
        return { ...current, user: current.user && typeof current.user === 'object' ? { ...current.user, isActive: nextActive } : current.user }
      })
      toast.success(t(updatedUser?.isActive === false ? 'Login access deactivated' : 'Login access activated'))
      await loadRows()
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || t('Could not update login access'))
    } finally {
      setTogglingLogin(false)
    }
  }

  async function openActivity(row) {
    const targetId = row?.id || row?._id
    if (!targetId) return
    setActivityTarget(row)
    setActivityLogs([])
    setActivityLoading(true)
    try {
      const { data } = await staffService.getActivity(targetId, hospitalParams)
      setActivityLogs(data.data.activity || [])
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || t('Could not load activity history'))
    } finally {
      setActivityLoading(false)
    }
  }

  function renderField([key, label, type, required, options]) {
    if (module === 'doctors') {
      if (key === 'createLoginAccount' && editing) return null
      if (['temporaryPassword', 'confirmPassword'].includes(key) && (editing || !form.createLoginAccount)) return null
      if (key === 'user' && !editing && form.createLoginAccount) return null
    }
    if (module === 'staff') {
      if (['password', 'confirmPassword'].includes(key) && editing) return null
      if (['customRole', 'allowOverrides', 'denyOverrides'].includes(key) && !hasPermission('users:manage')) return null
    }
    const value = form[key] ?? ''
    const isRequired = Boolean(required) || (module === 'doctors' && !editing && form.createLoginAccount && ['email', 'temporaryPassword', 'confirmPassword'].includes(key))
    const errMsg = fieldErrors[key]
    if (['permissions','allowOverrides','denyOverrides'].includes(type)) { const selected = form[key] || []; const keys = type === 'denyOverrides' ? permissionKeys : permissionKeys.filter(hasPermission); const groups = [...new Set(keys.map(permission => permission.split(':')[0]))]; const matrix = <div className="role-permission-matrix">{groups.map(group => <fieldset className="permission-field" key={group}><legend>{t(permissionModuleLabels[group] || group)}</legend><div className="permission-grid">{keys.filter(permission => permission.startsWith(`${group}:`)).map(permission => <label key={permission}><input type="checkbox" checked={selected.includes(permission)} onChange={event => setField(key, event.target.checked ? [...new Set([...selected, permission])] : selected.filter(value => value !== permission))} />{t(permissionActionLabels[permission.split(':')[1]] || permission.split(':')[1])}</label>)}</div></fieldset>)}</div>; return type === 'permissions' ? <fieldset className="permission-field full-field" key={key}><legend>{t(label)}</legend>{matrix}</fieldset> : <details className="permission-overrides-details full-field" key={key}><summary>{t(label)} ({selected.length})</summary>{matrix}</details> }
    if (type === 'checkbox') return <label className="full-field" key={key}><input type="checkbox" checked={Boolean(form[key])} onChange={(event) => setField(key, event.target.checked)} />{t(label)}</label>
    if (module === 'doctors' && key === 'profilePhoto') {
      const uploadDoctorPhotoFile = async (file) => {
        if (!file) return
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
          toast.error(t('Choose a PNG, JPEG, or WebP image under 2 MB.'))
          return
        }
        const doctorId = editing?.id || editing?._id
        if (!doctorId) {
          toast.error(t('Save the doctor first, or enter an HTTPS image URL now and upload from device on edit.'))
          return
        }
        try {
          const buf = await file.arrayBuffer()
          const { data } = await api.post(`/doctors/${doctorId}/photo`, buf, {
            params: hospitalParams,
            headers: { 'Content-Type': file.type },
          })
          setField('profilePhoto', data.data.profilePhoto)
          toast.success(t('Doctor photo uploaded.'))
        } catch (err) {
          toast.error(err?.response?.data?.message || t('Could not upload doctor photo.'))
        }
      }
      const removeDoctorPhoto = async () => {
        const doctorId = editing?.id || editing?._id
        if (!doctorId) { setField('profilePhoto', ''); return }
        try {
          await api.delete(`/doctors/${doctorId}/photo`, { params: hospitalParams })
          setField('profilePhoto', '')
          toast.success(t('Doctor photo removed.'))
        } catch {
          toast.error(t('Could not remove doctor photo.'))
        }
      }
      return (
        <div className="field-wrap full-field" key={key}>
          <label>{t('Doctor photo (HTTPS URL or device upload)')}</label>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {value ? <img src={value} alt="" style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover', border: '1px solid #cbd5e1' }} /> : <span className="directory-avatar"><UserRound size={20} /></span>}
            <input type="url" placeholder="https://example.com/doctor-photo.jpg" value={value} onChange={(e) => setField(key, e.target.value)} style={{ flex: '1 1 220px' }} />
            <label className="btn-secondary" style={{ cursor: 'pointer' }}>
              {t('Upload photo')}
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void uploadDoctorPhotoFile(e.target.files?.[0])} />
            </label>
            {value && <button type="button" className="btn-secondary" onClick={() => void removeDoctorPhoto()}>{t('Remove')}</button>}
          </div>
        </div>
      )
    }
    if (type === 'dateList') {
      const items = Array.isArray(value) ? value : []
      const addLeaveDate = () => {
        if (!isValidIsoDate(leaveDateDraft)) {
          setFieldErrors((c) => ({ ...c, leaveDates: t('Select a valid leave date') }))
          return
        }
        if (items.includes(leaveDateDraft)) {
          setFieldErrors((c) => ({ ...c, leaveDates: t('This leave date is already added') }))
          return
        }
        setField('leaveDates', [...items, leaveDateDraft].sort())
        setLeaveDateDraft('')
      }
      return <div className={`field-wrap full-field${errMsg ? ' has-error' : ''}`} key={key}>
        <label>{t(label)}</label>
        <div className="schedule-picker-row">
          <input type="date" aria-label={t('Select leave date')} value={leaveDateDraft} onChange={(e) => { setLeaveDateDraft(e.target.value); setFieldErrors((c) => { const n = { ...c }; delete n.leaveDates; return n }) }} />
          <button type="button" className="btn-secondary" onClick={addLeaveDate}><Plus size={14} /> {t('Add date')}</button>
        </div>
        {items.length > 0 ? <div className="schedule-chip-list">{items.map((d) => <span className="schedule-chip" key={d}><span>{formatDate(d, appearance.language)}</span><button type="button" className="schedule-chip-remove" aria-label={`${t('Remove leave date')} ${d}`} onClick={() => setField('leaveDates', items.filter((item) => item !== d))}><X size={12} /></button></span>)}</div> : <small className="schedule-empty-hint">{t('Optional. No leave dates added.')}</small>}
        {errMsg && <span className="field-error" role="alert">{errMsg}</span>}
      </div>
    }
    if (type === 'blockedSlots') {
      const items = Array.isArray(value) ? value : []
      const parsedDraft = parse24hTo12h(blockedSlotDraft.slotStart)
      const updateDraftTime = (h12, min, per) => {
        if (!h12 && !min) { setBlockedSlotDraft((c) => ({ ...c, slotStart: '' })); return }
        setBlockedSlotDraft((c) => ({ ...c, slotStart: format12hTo24h(h12 || '09', min || '00', per || 'AM') }))
        setFieldErrors((c) => { const n = { ...c }; delete n.blockedSlots; return n })
      }
      const addBlockedSlot = () => {
        if (!isValidIsoDate(blockedSlotDraft.date) || to24hMinutes(blockedSlotDraft.slotStart) === null) {
          setFieldErrors((c) => ({ ...c, blockedSlots: t('Select both a valid date and time') }))
          return
        }
        if (items.some((s) => s.date === blockedSlotDraft.date && s.slotStart === blockedSlotDraft.slotStart)) {
          setFieldErrors((c) => ({ ...c, blockedSlots: t('This blocked slot is already added') }))
          return
        }
        setField('blockedSlots', [...items, { date: blockedSlotDraft.date, slotStart: blockedSlotDraft.slotStart }])
        setBlockedSlotDraft({ date: '', slotStart: '' })
      }
      return <div className={`field-wrap full-field${errMsg ? ' has-error' : ''}`} key={key}>
        <label>{t(label)}</label>
        <div className="schedule-picker-row">
          <input type="date" aria-label={t('Blocked slot date')} value={blockedSlotDraft.date} onChange={(e) => { setBlockedSlotDraft((c) => ({ ...c, date: e.target.value })); setFieldErrors((c) => { const n = { ...c }; delete n.blockedSlots; return n }) }} />
          <div className="time12-group">
            <select aria-label={t('Blocked slot hour')} value={parsedDraft.hour12} onChange={(e) => updateDraftTime(e.target.value, parsedDraft.minute, parsedDraft.period)}>
              <option value="">{t('HH')}</option>
              {hours12.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
            <select aria-label={t('Blocked slot minute')} value={parsedDraft.minute} onChange={(e) => updateDraftTime(parsedDraft.hour12, e.target.value, parsedDraft.period)}>
              <option value="">{t('MM')}</option>
              {minutesOptions.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <select aria-label={t('Blocked slot AM/PM')} value={parsedDraft.period} onChange={(e) => updateDraftTime(parsedDraft.hour12, parsedDraft.minute, e.target.value)}>
              <option value="AM">AM</option>
              <option value="PM">PM</option>
            </select>
          </div>
          <button type="button" className="btn-secondary" onClick={addBlockedSlot}><Plus size={14} /> {t('Add slot')}</button>
        </div>
        {items.length > 0 ? <div className="schedule-chip-list">{items.map((row) => <span className="schedule-chip" key={`${row.date}-${row.slotStart}`}><span>{formatDate(row.date, appearance.language)} · {format24hTo12hLabel(row.slotStart)}</span><button type="button" className="schedule-chip-remove" aria-label={`${t('Remove blocked slot')} ${row.date} ${row.slotStart}`} onClick={() => setField('blockedSlots', items.filter((item) => !(item.date === row.date && item.slotStart === row.slotStart)))}><X size={12} /></button></span>)}</div> : <small className="schedule-empty-hint">{t('Optional. No blocked slots added.')}</small>}
        {errMsg && <span className="field-error" role="alert">{errMsg}</span>}
      </div>
    }
    if (type === 'days') return <fieldset className="permission-field full-field" key={key}><legend>{t(label)}</legend><div className="days-grid">{days.map((day) => <label key={day}><input type="checkbox" checked={(form.availableDays || []).includes(day)} onChange={(event) => setField('availableDays', event.target.checked ? [...(form.availableDays || []), day] : (form.availableDays || []).filter((item) => item !== day))} />{t(day).slice(0, 3)}</label>)}</div></fieldset>
    if (type === 'time12') {
      const parsed = parse24hTo12h(value)
      const minuteChoices = parsed.minute && !minutesOptions.includes(parsed.minute) ? [parsed.minute, ...minutesOptions].sort() : minutesOptions
      const updateTime = (h12, min, per) => {
        if (!h12 && !min) { setField(key, ''); return }
        setField(key, format12hTo24h(h12 || '09', min || '00', per || 'AM'))
      }
      return <div className={`field-wrap${errMsg ? ' has-error' : ''}`} key={key}>
        <label>{t(label)}{isRequired && <span className="required-star" aria-hidden="true"> *</span>}</label>
        <div className="time12-group" aria-invalid={Boolean(errMsg)}>
          <select aria-label={`${t(label)} ${t('hour')}`} value={parsed.hour12} onChange={(e) => updateTime(e.target.value, parsed.minute, parsed.period)}>
            <option value="">{t('HH')}</option>
            {hours12.map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
          <select aria-label={`${t(label)} ${t('minute')}`} value={parsed.minute} onChange={(e) => updateTime(parsed.hour12, e.target.value, parsed.period)}>
            <option value="">{t('MM')}</option>
            {minuteChoices.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <select aria-label={`${t(label)} ${t('AM/PM')}`} value={parsed.period} onChange={(e) => updateTime(parsed.hour12, parsed.minute, e.target.value)}>
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
        </div>
        {errMsg && <span className="field-error" role="alert">{errMsg}</span>}
      </div>
    }
    return <label className={`${type === 'textarea' ? 'full-field' : ''}${errMsg ? ' has-error' : ''}`.trim()} key={key}>{t(label)}{isRequired && <span className="required-star" aria-hidden="true"> *</span>}{module === 'patients' && (key === 'age' || key === 'dateOfBirth') && <span className="field-hint"> ({t('enter either one')})</span>}
      {type === 'textarea' ? <textarea rows="2" maxLength={500} value={value} onChange={(event) => setField(key, event.target.value)} required={isRequired} aria-invalid={Boolean(errMsg)} />
        : type === 'select' || type === 'department' || type === 'role' || type === 'doctorUser' || type === 'staffUser' || type === 'customRole' ? <select required={isRequired} aria-invalid={Boolean(errMsg)} value={value || ''} onChange={(event) => setField(key, event.target.value)}><option value="">{['doctorUser','staffUser','customRole'].includes(type) ? t(type === 'doctorUser' ? 'Not linked' : type === 'customRole' ? 'No custom role' : 'No department head') : t('Select an option')}</option>{(type === 'department' ? departments.filter((item) => item.isActive || item._id === value).map((item) => [item._id, `${item.name}${item.isActive ? '' : ` (${t('Inactive')})`}`]) : type === 'role' ? staffRoles : type === 'doctorUser' ? doctorUsers : type === 'staffUser' ? doctorUsers : type === 'customRole' ? roleOptions : options).map(([option, text]) => <option key={option} value={option}>{type === 'department' ? text : t(text)}</option>)}</select>
          : <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input style={{ flex: 1 }} type={type} aria-invalid={Boolean(errMsg)} value={value instanceof Date ? value.toISOString().slice(0, 10) : value} required={type === 'password' ? !editing && isRequired : isRequired && !(module === 'patients' && (key === 'age' || key === 'dateOfBirth'))} min={type === 'number' ? 0 : undefined} max={key === 'age' ? 125 : undefined} maxLength={type === 'number' ? undefined : 254} autoComplete={type === 'password' ? 'new-password' : undefined} onChange={(event) => setField(key, event.target.value)} />{(key === 'password' || key === 'temporaryPassword') && !editing && <button type="button" className="btn-secondary" onClick={() => { const pwd = generateTempPassword(); setForm((c) => ({ ...c, [key]: pwd, confirmPassword: pwd })); setFieldErrors((c) => { const next = { ...c }; delete next[key]; delete next.confirmPassword; return next }) }}>{t('Generate')}</button>}</div>}
      {errMsg && <span className="field-error" role="alert">{errMsg}</span>}
    </label>
  }

  return <div className="directory-page">
    <div className="directory-heading"><div><div className="date-line"><span className="status-dot" /> {t('HOSPITAL OPERATIONS')} <span className="date-separator">/</span> {t(config.title).toUpperCase()}</div><h1>{t(config.title)}</h1><p>{t(module === 'patients' ? 'Register people and keep their demographic profile up to date.' : module === 'doctors' ? 'Maintain doctor profiles, departments, fees and schedules.' : module === 'departments' ? 'Organize clinical departments and their doctor directories.' : 'Manage hospital accounts, staff roles and module permissions.')}</p></div>{hasPermission(module === 'departments' ? 'departments:create' : module === 'staff' ? 'users:create' : `${module}:create`) && <button className="primary-btn directory-add" onClick={openCreate}><Plus size={16} /> {t('Add')} {t(config.singular).toLowerCase()}</button>}</div>
    {isSuperAdmin && <label className="hospital-scope-select"><Building2 size={16} /><span>{t('Hospital scope')}</span><select value={hospitalId} onChange={(event) => { setRows([]); setDepartment(''); setHospitalId(event.target.value); setPage(1) }}><option value="">{t('Select a hospital')}</option>{hospitals.filter((hospital) => hospital.isActive).map((hospital) => <option key={hospital._id} value={hospital._id}>{hospital.name}</option>)}</select></label>}
    <section className="panel directory-panel"><div className="directory-toolbar"><div><h3>{t(config.title)} {t('directory')}</h3><p>{t('Search, review and update records')}</p></div><div className="directory-tools"><form className="directory-search" onSubmit={submitSearch}><Search size={15} /><input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder={t(module === 'patients' ? 'Patient ID, name or mobile' : 'Search records')} /><button aria-label={t('Search')}><ChevronRight size={15} /></button></form>{module === 'patients' && <select aria-label={t('Filter by gender')} value={gender} onChange={(event) => { setGender(event.target.value); setPage(1) }}><option value="">{t('All genders')}</option><option value="female">{t('Female')}</option><option value="male">{t('Male')}</option><option value="other">{t('Other')}</option></select>}{['doctors', 'staff'].includes(module) && <select aria-label={t('Filter by department')} value={department} onChange={(event) => { setDepartment(event.target.value); setPage(1) }}><option value="">{t('All departments')}</option>{departments.map((item) => <option value={item._id} key={item._id}>{item.name}</option>)}</select>}<select aria-label={t('Filter by status')} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="">{t('All statuses')}</option><option value="active">{t('Active')}</option><option value="inactive">{t('Inactive')}</option></select></div></div>
      {!hospitalId ? <div className="directory-empty"><div className="empty-icon"><Building2 size={20} /></div><b>{t('Select a hospital')}</b><p>{t('Choose a workspace to view and manage records.')}</p></div> : loading ? <div role="status" aria-label={t('Loading records')}><DirectorySkeleton /></div> : error ? <div className="directory-empty"><div className="empty-icon"><X size={20} /></div><b>{t('Could not load records')}</b><p>{error}</p><button className="text-link" onClick={loadRows}>{t('Try again')}</button></div> : rows.length === 0 ? <div className="directory-empty"><div className="empty-icon"><Icon size={20} /></div><b>{t(search ? 'No matching records' : 'No records found')}</b><p>{t(search ? 'Try another search or clear the filters.' : 'Add the first record to this workspace.')}</p>{!search && hasPermission(module === 'departments' ? 'departments:create' : module === 'staff' ? 'users:create' : `${module}:create`) && <button className="text-link" onClick={openCreate}><Plus size={14} /> {t('Add')} {t(config.singular).toLowerCase()}</button>}</div> : <DirectoryTable module={module} rows={rows} onView={viewProfile} onEdit={openEdit} onToggle={setPendingToggle} onViewDoctors={viewDoctors} onViewStaff={viewStaff} onResetPassword={(row) => { setResetTarget(row); setResetPasswordInput(''); setResetIssuedPassword('') }} onViewActivity={openActivity} />}
      <div className="directory-footer"><span>{pagination.total ? `${t('Showing')} ${formatNumber((page - 1) * pagination.limit + 1, appearance.language)}-${formatNumber(Math.min(page * pagination.limit, pagination.total), appearance.language)} ${t('of')} ${formatNumber(pagination.total, appearance.language)}` : t('No results')}</span><div><button disabled={page <= 1 || loading} aria-label={t('Previous page')} onClick={() => setPage((current) => current - 1)}><ChevronLeft size={15} /></button><span>{t('Page')} {formatNumber(page, appearance.language)} {t('of')} {formatNumber(Math.max(1, pagination.pages), appearance.language)}</span><button disabled={page >= pagination.pages || loading} aria-label={t('Next page')} onClick={() => setPage((current) => current + 1)}><ChevronRight size={15} /></button></div></div>
    </section>
    <Modal isOpen={formOpen} onClose={() => !saving && setFormOpen(false)} title={`${t(editing ? 'Edit' : 'Add')} ${t(config.singular).toLowerCase()}`} size="xl" footer={<><button className="btn-secondary" onClick={() => setFormOpen(false)} disabled={saving}>{t('Cancel')}</button><button className="primary-btn modal-submit" form="directory-form" disabled={saving}>{saving ? t('Saving...') : editing ? t('Save changes') : `${t('Create')} ${t(config.singular).toLowerCase()}`}</button></>}>
      <form id="directory-form" className="directory-form" noValidate={module === 'doctors'} onSubmit={submitForm}>
        {module === 'doctors' ? <div className="doctor-sections">{doctorSectionOrder.map(([sectionTitle, keys]) => {
          const sectionFields = keys.map((k) => config.fields.find(([fk]) => fk === k)).filter(Boolean)
          const linkedUserObj = editing?.user && typeof editing.user === 'object' && (editing.user._id === form.user || editing.user.id === form.user) ? editing.user : null
          const linkedChoice = doctorUsers.find(([id]) => id === form.user)
          const linkedEmail = linkedUserObj?.email || (linkedChoice ? String(linkedChoice[1]).split('·')[1]?.trim() : '') || form.email || editing?.email || ''
          const linkedActive = linkedUserObj ? linkedUserObj.isActive !== false : true
          return <fieldset className="doctor-form-section" key={sectionTitle}><legend>{t(sectionTitle)}</legend><div className="directory-form-grid">{sectionFields.map(renderField)}{editing && sectionTitle === 'Login Credentials' && (hasPermission('users:manage') || hasPermission('users:create')) && <div className="field-wrap full-field" style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 4 }}>
            {form.user ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{t('Linked account')}: {linkedEmail || t('Linked')}</span>
                  <span style={{ fontSize: 12, color: '#64748b' }}>{t('Login account status')}: <strong style={{ color: linkedActive ? '#0f766e' : '#b91c1c' }}>{t(linkedActive ? 'Active' : 'Inactive')}</strong>{linkedUserObj?.employeeId ? ` · ${linkedUserObj.employeeId}` : ''}</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {hasPermission('users:manage') && <button type="button" className="btn-secondary" disabled={togglingLogin} onClick={() => toggleDoctorLoginAccess(form.user)}>{togglingLogin ? t('Updating...') : t(linkedActive ? 'Deactivate Login' : 'Activate Login')}</button>}
                  {hasPermission('users:manage') && <button type="button" className="btn-secondary" onClick={() => setPendingDoctorReset({ _id: form.user, name: linkedUserObj?.name || form.fullName || editing.fullName, email: linkedEmail })}><KeyRound size={14} /> {t('Reset Password')}</button>}
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <small className="schedule-empty-hint" style={{ margin: 0 }}>{t('Link or create a staff account first to enable password reset.')}</small>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button type="button" className="btn-primary" onClick={openCreateDoctorLogin}><Plus size={14} /> {t('Create Login Account')}</button>
                  {hasPermission('users:manage') && <button type="button" className="btn-secondary" disabled><KeyRound size={14} /> {t('Reset Password')}</button>}
                </div>
              </div>
            )}
          </div>}</div></fieldset>
        })}</div> : <div className="directory-form-grid">{config.fields.map(renderField)}</div>}
        {module === 'patients' && <p className="form-note"><Shield size={14} /> {t('Medical diagnoses belong in a future encounter record, not this demographic profile.')}</p>}{module === 'doctors' && <p className="form-note"><Shield size={14} /> {t('The selected department must be active in this hospital.')}</p>}{module === 'staff' && !editing && <p className="form-note"><Shield size={14} /> {t('Temporary password must be at least 10 characters.')}</p>}
      </form>
    </Modal>
    <Modal isOpen={!!viewing} onClose={() => setViewing(null)} title={`${t(config.singular)} ${t('profile')}`} size="lg">{viewing && <ProfileDetails module={module} record={viewing} />}</Modal>
    <ConfirmDialog isOpen={!!pendingToggle} onClose={() => !toggling && setPendingToggle(null)} onConfirm={confirmToggle} loading={toggling} title={`${t(pendingToggle?.isActive ? 'Deactivate' : 'Activate')} ${t(config.singular).toLowerCase()}?`} confirmLabel={t(pendingToggle?.isActive ? 'Deactivate' : 'Activate')} message={t(pendingToggle?.isActive ? 'This record will be hidden from active lists. Existing audit history is retained.' : 'This record will become available in active lists again.')} />
    <ConfirmDialog isOpen={!!pendingDoctorReset} onClose={() => setPendingDoctorReset(null)} onConfirm={() => { const target = pendingDoctorReset; setPendingDoctorReset(null); setResetTarget(target); setResetPasswordInput(''); setResetIssuedPassword('') }} title={t('Reset doctor login password?')} confirmLabel={t('Continue')} message={t('This will reset the linked doctor staff account password, revoke active sessions, and require a password change on next sign-in.')} />
    <Modal isOpen={!!resetTarget} onClose={() => !resetting && setResetTarget(null)} title={t('Reset temporary password')} size="sm" footer={resetIssuedPassword ? <button className="primary-btn" onClick={() => setResetTarget(null)}>{t('Done')}</button> : <><button className="btn-secondary" onClick={() => setResetTarget(null)} disabled={resetting}>{t('Cancel')}</button><button className="primary-btn" form="reset-pw-form" disabled={resetting}>{resetting ? t('Resetting...') : t('Issue temporary password')}</button></>}>
      {resetTarget && (resetIssuedPassword ? <div className="directory-form"><p className="form-note">{t('Share this temporary password securely. The employee will be required to change it on next sign-in.')}</p><code style={{ display: 'block', padding: 10, background: '#f1f5f9', borderRadius: 6, fontSize: 14 }}>{resetIssuedPassword}</code></div> : <form id="reset-pw-form" className="directory-form" onSubmit={submitResetPassword}><p>{resetTarget.name} ({resetTarget.email})</p><label>{t('Temporary password (leave blank to auto-generate)')}<input type="password" minLength={10} autoComplete="new-password" value={resetPasswordInput} onChange={(e) => setResetPasswordInput(e.target.value)} /></label></form>)}
    </Modal>
    <Modal isOpen={createLoginOpen} onClose={() => { setCreateLoginOpen(false); setCreatedLoginCreds(null); setCreateLoginPassword('') }} title={t('Create Login Account')} footer={createdLoginCreds ? <button type="button" className="btn-primary" onClick={() => { setCreateLoginOpen(false); setCreatedLoginCreds(null) }}>{t('Done')}</button> : <><button type="button" className="btn-secondary" onClick={() => setCreateLoginOpen(false)}>{t('Cancel')}</button><button type="submit" form="create-doc-login-form" className="btn-primary" disabled={creatingLogin}>{creatingLogin ? t('Creating...') : t('Create Login Account')}</button></>}>
      {createdLoginCreds ? (
        <div className="directory-form">
          <p className="form-note">{t('Share this temporary password securely. The doctor will be required to change it on next sign-in.')}</p>
          <p style={{ margin: '4px 0' }}><strong>{t('Email address')}:</strong> {createdLoginCreds.email}</p>
          <code style={{ display: 'block', padding: 10, background: '#f1f5f9', borderRadius: 6, fontSize: 14 }}>{createdLoginCreds.temporaryPassword}</code>
        </div>
      ) : (
        <form id="create-doc-login-form" className="directory-form" onSubmit={submitCreateDoctorLogin}>
          <p style={{ marginTop: 0 }}>{editing?.fullName} ({editing?.doctorId})</p>
          <label>{t('Email address')} *<input type="email" required value={createLoginEmail} onChange={(e) => setCreateLoginEmail(e.target.value)} /></label>
          <label>{t('Temporary password (leave blank to auto-generate)')}<input type="password" minLength={10} autoComplete="new-password" value={createLoginPassword} onChange={(e) => setCreateLoginPassword(e.target.value)} /></label>
        </form>
      )}
    </Modal>
    <Modal isOpen={!!activityTarget} onClose={() => setActivityTarget(null)} title={t('Employee activity history')} size="lg">
      {activityTarget && (activityLoading ? <p role="status">{t('Loading activity...')}</p> : activityLogs.length ? <div className="hospital-table-wrap"><table className="hospital-table"><thead><tr><th>{t('Action')}</th><th>{t('Resource')}</th><th>{t('Time')}</th></tr></thead><tbody>{activityLogs.map((log) => <tr key={log._id}><td>{log.action}</td><td>{log.resource || '-'}</td><td>{formatDateTime(log.createdAt, config.language, user?.hospital?.settings?.timezone || 'Asia/Kolkata')}</td></tr>)}</tbody></table></div> : <p>{t('No recorded activity yet.')}</p>)}
    </Modal>
  </div>
}

function DirectoryTable({ module, rows, onView, onEdit, onToggle, onViewDoctors, onViewStaff, onResetPassword, onViewActivity }) {
  const { config, t } = useCustomization()
  const { user } = useAuth()
  const timezone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const columns = module === 'patients' ? ['Patient', 'Mobile', 'Gender', 'Registered', 'Status'] : module === 'doctors' ? ['Doctor', 'Department', 'Contact', 'Fees', 'Status'] : module === 'departments' ? ['Department', 'Doctors', 'Members', 'Department head', 'Description', 'Status'] : ['Staff member', 'Role', 'Department', 'Contact', 'Permissions', 'Status']
  const can = (permission) => user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(permission)
  return <div className="directory-table-wrap"><table className="directory-table"><thead><tr>{columns.map((column) => <th key={column}>{t(column)}</th>)}<th><span className="sr-only-fixed">{t('Actions')}</span></th></tr></thead><tbody>{rows.map((row) => <tr key={row._id || row.id || row.employeeId || row.patientId || row.doctorId}>
    {module === 'patients' && <><td><div className="directory-person"><span className="directory-avatar patient-avatar"><Users size={15} /></span><span><b>{row.fullName}</b><small>{row.patientId}</small></span></div></td><td>{row.mobile}</td><td className="capitalize">{t(row.gender?.replaceAll('_', ' '))}</td><td>{row.registrationDate ? formatDate(row.registrationDate, config.language, { timeZone: timezone }) : '-'}</td></>}
    {module === 'doctors' && <><td><div className="directory-person">{row.profilePhoto ? <img className="doctor-avatar" src={row.profilePhoto} alt="" /> : <span className="directory-avatar"><UserRound size={15} /></span>}<span><b>{row.fullName}</b><small>{row.doctorId}</small></span></div></td><td>{row.department?.name || '-'}</td><td>{row.mobile}<small className="table-secondary">{row.email}</small></td><td>{formatCurrency(Number(row.consultationFees), config.language, 'INR', { maximumFractionDigits: 0 })}</td></>}
    {module === 'departments' && <><td><div className="directory-person"><span className="directory-avatar department-avatar"><Building2 size={15} /></span><span><b>{row.name}</b><small>{row.slug}</small></span></div></td><td><button className="doctor-count-link" onClick={() => onViewDoctors(row)}>{formatNumber(row.doctorCount || 0, config.language)} {t('doctors')}</button></td><td><button className="doctor-count-link" onClick={() => onViewStaff(row)}>{formatNumber(row.memberCount || 0, config.language)} {t('members')}</button></td><td>{row.head?.name || '-'}</td><td className="description-cell">{row.description || '-'}</td></>}
    {module === 'staff' && <><td><div className="directory-person"><span className="directory-avatar staff-avatar"><UserRoundCog size={15} /></span><span><b>{row.name}</b><small>{row.employeeId || row.jobTitle || row.email}</small></span></div></td><td className="capitalize">{row.role?.replaceAll('_', ' ')}</td><td>{row.department?.name || '-'}</td><td>{row.mobile || row.email}</td><td>{row.permissions?.length ? `${formatNumber(row.permissions.length, config.language)} ${t('assigned')}` : t('Role defaults')}</td></>}
    <td><span className={`record-status ${row.isActive ? 'active' : 'inactive'}`}><i />{t(row.isActive ? 'Active' : 'Inactive')}</span></td><td><div className="row-actions"><button title={t('View profile')} aria-label={t('View profile')} onClick={() => onView(row)}><Eye size={15} /></button>{can(module === 'departments' ? 'departments:edit' : module === 'staff' ? 'users:edit' : `${module}:edit`) && <button title={t('Edit')} aria-label={t('Edit')} onClick={() => onEdit(row)}><UserRoundCog size={15} /></button>}{module === 'staff' && can('users:manage') && <button title={t('Reset password')} aria-label={t('Reset password')} onClick={() => onResetPassword(row)}><KeyRound size={15} /></button>}{module === 'staff' && can('users:view') && <button title={t('Activity history')} aria-label={t('Activity history')} onClick={() => onViewActivity(row)}><History size={15} /></button>}{can(module === 'departments' ? 'departments:manage' : module === 'staff' ? 'users:manage' : `${module}:manage`) && <button title={t(row.isActive ? 'Deactivate' : 'Activate')} aria-label={t(row.isActive ? 'Deactivate' : 'Activate')} onClick={() => onToggle(row)}>{row.isActive ? <X size={15} /> : <Check size={15} />}</button>}</div></td>
  </tr>)}</tbody></table></div>
}

function ProfileDetails({ module, record }) {
  const { config, t } = useCustomization()
  const { user } = useAuth()
  const timezone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const fields = module === 'patients' ? [['Patient ID', record.patientId], ['Full name', record.fullName], ['Date of birth', record.dateOfBirth ? formatDate(record.dateOfBirth, config.language, { timeZone: timezone }) : 'Not provided'], ['Age', record.age ?? 'Not provided'], ['Gender', record.gender], ['Mobile', record.mobile], ['Alternate mobile', record.alternateMobile], ['Email', record.email], ['Address', record.address], ['Blood group', record.bloodGroup], ['Emergency contact', record.emergencyContactName], ['Emergency mobile', record.emergencyContactMobile], ['Guardian', record.guardianName], ['Guardian mobile', record.guardianMobile], ['Registered', record.registrationDate ? formatDateTime(record.registrationDate, config.language, timezone) : '-']]
    : module === 'doctors' ? [['Doctor ID', record.doctorId], ['Full name', record.fullName], ['Department', record.department?.name], ['Qualification', record.qualification], ['Specialization', record.specialization], ['Experience', `${formatNumber(record.experience, config.language)} ${t('years')}`], ['Mobile', record.mobile], ['Email', record.email], ['Consultation fees', formatCurrency(record.consultationFees, config.language)], ['Available days', record.availableDays?.map((day) => t(day)).join(', ')], ['Hours', `${record.availableFrom || '-'} ${t('to')} ${record.availableTo || '-'}`]]
      : module === 'departments' ? [['Department', record.name], ['Department head', record.head?.name], ['Description', record.description], ['Active doctors', record.doctorCount ?? '-'], ['Members', record.memberCount ?? '-'], ['Status', record.isActive ? 'Active' : 'Inactive']]
        : [['Name', record.name], ['Employee ID', record.employeeId], ['Email', record.email], ['Mobile', record.mobile], ['Designation', record.jobTitle], ['Department', record.department?.name], ['Role', record.role?.replaceAll('_', ' ')], ['Permissions', record.permissions?.length ? record.permissions.join(', ') : 'Role defaults'], ['Status', record.isActive ? 'Active' : 'Inactive']]
  return <dl className="profile-details">{fields.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{label === 'Status' || label === 'Gender' ? t(value) : value || '-'}</dd></div>)}</dl>
}

function DirectorySkeleton() {
  return <div className="directory-skeleton">{Array.from({ length: 5 }, (_, index) => <span className="skeleton" key={index} />)}</div>
}
