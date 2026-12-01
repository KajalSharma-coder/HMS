import { useEffect, useMemo, useState } from 'react'
import { Building2, Check, ChevronLeft, ChevronRight, Eye, History, KeyRound, Plus, Search, Shield, UserRound, UserRoundCog, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../../hooks/useAuth'
import { hospitalService } from '../../services/hospital.service'
import { patientService } from '../../services/patient.service'
import { doctorService } from '../../services/doctor.service'
import { departmentService } from '../../services/department.service'
import { staffService } from '../../services/staff.service'
import { roleService } from '../../services/role.service'
import { permissionKeys, permissionModuleLabels, permissionActionLabels } from '../../config/permissionMatrix'
import { Modal } from '../ui/Modal'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate, formatDateTime, formatNumber, formatCurrency } from '../../i18n/messages'

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const staffRoles = [
  ['doctor', 'Doctor'], ['receptionist', 'Receptionist'], ['accountant', 'Accountant'],
  ['lab_staff', 'Laboratory staff'], ['pharmacist', 'Pharmacist'], ['ward_manager', 'Ward manager'],
  ['inventory_manager', 'Inventory manager'], ['hr_manager', 'HR manager'],
]
const configs = {
  patients: { title: 'Patients', singular: 'Patient', icon: Users, service: patientService, collection: 'patients', idKey: 'patientId', fields: [
    ['fullName', 'Full name', 'text', true], ['dateOfBirth', 'Date of birth', 'date'], ['age', 'Age', 'number'],
    ['gender', 'Gender', 'select', true, [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']]],
    ['mobile', 'Mobile number', 'tel', true], ['alternateMobile', 'Alternate mobile', 'tel'], ['email', 'Email address', 'email'],
    ['address', 'Address', 'textarea'], ['bloodGroup', 'Blood group', 'select', false, [['A+', 'A+'], ['A-', 'A-'], ['B+', 'B+'], ['B-', 'B-'], ['AB+', 'AB+'], ['AB-', 'AB-'], ['O+', 'O+'], ['O-', 'O-']]],
    ['emergencyContactName', 'Emergency contact name', 'text'], ['emergencyContactMobile', 'Emergency contact mobile', 'tel'],
    ['guardianName', 'Guardian name', 'text'], ['guardianMobile', 'Guardian mobile', 'tel'],
  ] },
  doctors: { title: 'Doctors', singular: 'Doctor', icon: UserRound, service: doctorService, collection: 'doctors', idKey: 'doctorId', fields: [
    ['fullName', 'Full name', 'text', true], ['department', 'Department', 'department', true], ['qualification', 'Qualification', 'text', true],
    ['specialization', 'Specialization', 'text', true], ['registrationNumber', 'Medical registration number', 'text'], ['designation', 'Designation', 'text'],
    ['experience', 'Experience (years)', 'number', true], ['gender', 'Gender', 'select', false, [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']]], ['dateOfBirth', 'Date of birth', 'date'],
    ['mobile', 'Mobile number', 'tel', true], ['email', 'Email address', 'email'],
    ['mobilePublicApproved', 'Show phone number in Patient Portal', 'checkbox'], ['emailPublicApproved', 'Show email address in Patient Portal', 'checkbox'],
    ['consultationFees', 'Consultation fees (INR)', 'number', true], ['appointmentDurationMinutes', 'Appointment duration (minutes)', 'number', true], ['revisitAllowed', 'Allow 30-day revisit policy', 'checkbox'], ['profilePhoto', 'Photograph URL', 'url'],
    ['availableDays', 'Available days', 'days'], ['availableFrom', 'Available from', 'time'], ['availableTo', 'Available until', 'time'],
    ['leaveDates', 'Leave dates (one YYYY-MM-DD per line)', 'dateList'], ['blockedSlots', 'Blocked slots (YYYY-MM-DD HH:MM per line)', 'blockedSlots'],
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
function generateTempPassword() {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return `Tmp${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}!9`
}
const cleanForm = (config, row) => Object.fromEntries(config.fields.filter(([key]) => !['password', 'temporaryPassword', 'confirmPassword'].includes(key)).map(([key, , type]) => {
  const value = row?.[key]
  if (!row && (key === 'createLoginAccount' || key === 'revisitAllowed')) return [key, true]
  if (type === 'checkbox') return [key, Boolean(value)]
  return [key, (key === 'customRole' ? value?.id || value?._id : value?._id) ?? value ?? (['permissions', 'availableDays', 'allowOverrides', 'denyOverrides'].includes(key) ? [] : '')]
}))

export default function DirectoryPage({ module, initialDepartment = '', onViewDoctors, onViewStaff }) {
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
  const [viewing, setViewing] = useState(null)
  const [pendingToggle, setPendingToggle] = useState(null)
  const [toggling, setToggling] = useState(false)
  const [resetTarget, setResetTarget] = useState(null)
  const [resetPasswordInput, setResetPasswordInput] = useState('')
  const [resetIssuedPassword, setResetIssuedPassword] = useState('')
  const [resetting, setResetting] = useState(false)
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

  const selectedHospital = hospitals.find((hospital) => hospital._id === hospitalId)
  const hospitalParams = isSuperAdmin ? { hospital: hospitalId } : {}
  const activeCount = useMemo(() => rows.filter((row) => row.isActive !== false).length, [rows])

  function openCreate() { setEditing(null); setForm(cleanForm(config)); setFormOpen(true) }
  function openEdit(row) {
    setEditing(row)
    const initial = cleanForm(config, row)
    if (module === 'staff') { initial.allowOverrides = row.permissionOverrides?.allow || []; initial.denyOverrides = row.permissionOverrides?.deny || [] }
    setForm(initial)
    setFormOpen(true)
  }
  function setField(key, value) { setForm((current) => ({ ...current, [key]: value })) }
  function submitSearch(event) { event.preventDefault(); setPage(1); setSearch(searchInput.trim()) }

  async function submitForm(event) {
    event.preventDefault()
    if (!hospitalId) { toast.error('Select a hospital first'); return }
    if (module === 'patients' && !form.dateOfBirth && (form.age === '' || form.age === undefined)) { toast.error('Enter date of birth or age'); return }
    const payload = { ...form }
    if (module === 'patients' && payload.age !== '') payload.age = Number(payload.age)
    if (module === 'doctors') {
      payload.experience = Number(payload.experience)
      payload.consultationFees = Number(payload.consultationFees)
      payload.appointmentDurationMinutes = Number(payload.appointmentDurationMinutes || 30)
      payload.leaveDates = typeof payload.leaveDates === 'string' ? payload.leaveDates.split(/\s+/).filter(Boolean) : payload.leaveDates || []
      payload.blockedSlots = typeof payload.blockedSlots === 'string' ? payload.blockedSlots.split(/\s*\n\s*/).filter(Boolean).map((line) => { const [date, slotStart] = line.trim().split(/\s+/); return { date, slotStart } }) : payload.blockedSlots || []
      if (!editing && form.createLoginAccount) {
        if (!form.email) { toast.error(t('Email address is required for doctor login account')); return }
        if (!form.temporaryPassword || form.temporaryPassword.length < 10) { toast.error(t('Temporary password must be at least 10 characters')); return }
        if (form.temporaryPassword !== form.confirmPassword) { toast.error(t('Temporary passwords do not match')); return }
      }
      payload.user = !editing && form.createLoginAccount ? null : (payload.user || null)
      delete payload.confirmPassword
      if (editing || !form.createLoginAccount) { delete payload.createLoginAccount; delete payload.temporaryPassword }
    }
    if (isSuperAdmin) payload.hospital = hospitalId
    if (module === 'staff') {
      payload.permissionOverrides = { allow: payload.allowOverrides || [], deny: payload.denyOverrides || [] }
      payload.customRole = payload.customRole || null
      if (!editing && payload.password !== payload.confirmPassword) { toast.error(t('Temporary passwords do not match')); return }
      delete payload.allowOverrides; delete payload.denyOverrides; delete payload.permissions; delete payload.confirmPassword
      if (editing) delete payload.password
      if (!hasPermission('users:manage') && editing) { delete payload.permissionOverrides; delete payload.customRole }
    }
    setSaving(true)
    try {
      if (editing) await config.service.update(editing._id, payload, hospitalParams)
      else await config.service.create(payload)
      toast.success(`${config.singular} ${editing ? 'updated' : 'created'}`)
      setFormOpen(false)
      await loadRows()
    } catch (requestError) { toast.error(requestError.response?.data?.message || `Could not save ${config.singular.toLowerCase()}`) }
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
    if (!pendingToggle) return
    setToggling(true)
    try {
      await config.service.toggleStatus(pendingToggle._id, hospitalParams)
      toast.success(`${config.singular} ${pendingToggle.isActive ? 'deactivated' : 'activated'}`)
      setPendingToggle(null)
      await loadRows()
    } catch (requestError) { toast.error(requestError.response?.data?.message || 'Could not update status') }
    finally { setToggling(false) }
  }

  async function viewProfile(row) {
    try {
      const { data } = await config.service.get(row._id, hospitalParams)
      setViewing(data.data.patient || data.data.doctor || data.data.department || data.data.user)
    } catch (requestError) { toast.error(requestError.response?.data?.message || 'Could not load profile') }
  }

  function viewDoctors(departmentRow) {
    onViewDoctors?.(departmentRow._id)
  }
  function viewStaff(departmentRow) { onViewStaff?.(departmentRow._id) }
  function hasPermission(permission) { return user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(permission) }

  async function submitResetPassword(event) {
    event.preventDefault()
    if (!resetTarget) return
    if (resetPasswordInput && resetPasswordInput.length < 10) { toast.error(t('Temporary password must be at least 10 characters')); return }
    setResetting(true)
    try {
      const { data } = await staffService.resetPassword(resetTarget._id, resetPasswordInput ? { password: resetPasswordInput } : {}, hospitalParams)
      setResetIssuedPassword(data.data.temporaryPassword)
      toast.success(t('Temporary password issued'))
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || t('Could not reset password'))
    } finally {
      setResetting(false)
    }
  }

  async function openActivity(row) {
    setActivityTarget(row)
    setActivityLogs([])
    setActivityLoading(true)
    try {
      const { data } = await staffService.getActivity(row._id, hospitalParams)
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
    if (['permissions','allowOverrides','denyOverrides'].includes(type)) { const selected = form[key] || []; const keys = type === 'denyOverrides' ? permissionKeys : permissionKeys.filter(hasPermission); const groups = [...new Set(keys.map(permission => permission.split(':')[0]))]; const matrix = <div className="role-permission-matrix">{groups.map(group => <fieldset className="permission-field" key={group}><legend>{t(permissionModuleLabels[group] || group)}</legend><div className="permission-grid">{keys.filter(permission => permission.startsWith(`${group}:`)).map(permission => <label key={permission}><input type="checkbox" checked={selected.includes(permission)} onChange={event => setField(key, event.target.checked ? [...new Set([...selected, permission])] : selected.filter(value => value !== permission))} />{t(permissionActionLabels[permission.split(':')[1]] || permission.split(':')[1])}</label>)}</div></fieldset>)}</div>; return type === 'permissions' ? <fieldset className="permission-field full-field" key={key}><legend>{t(label)}</legend>{matrix}</fieldset> : <details className="permission-overrides-details full-field" key={key}><summary>{t(label)} ({selected.length})</summary>{matrix}</details> }
    if (type === 'checkbox') return <label className="full-field" key={key}><input type="checkbox" checked={Boolean(form[key])} onChange={(event) => setField(key, event.target.checked)} />{t(label)}</label>
    if (type === 'dateList' || type === 'blockedSlots') { const text = type === 'dateList' ? (Array.isArray(value) ? value.join('\n') : value) : (Array.isArray(value) ? value.map((row) => `${row.date} ${row.slotStart}`).join('\n') : value); return <label className="full-field" key={key}>{t(label)}<textarea rows="3" value={text || ''} placeholder={type === 'dateList' ? '2026-12-01' : '2026-12-01 09:30'} onChange={(event) => setField(key, event.target.value)} /></label> }
    if (type === 'days') return <fieldset className="permission-field full-field" key={key}><legend>{t(label)}</legend><div className="days-grid">{days.map((day) => <label key={day}><input type="checkbox" checked={(form.availableDays || []).includes(day)} onChange={(event) => setField('availableDays', event.target.checked ? [...(form.availableDays || []), day] : (form.availableDays || []).filter((item) => item !== day))} />{t(day).slice(0, 3)}</label>)}</div></fieldset>
    return <label className={type === 'textarea' ? 'full-field' : ''} key={key}>{t(label)}{module === 'patients' && (key === 'age' || key === 'dateOfBirth') && <span className="field-hint"> ({t('enter either one')})</span>}
      {type === 'textarea' ? <textarea rows="2" maxLength={500} value={value} onChange={(event) => setField(key, event.target.value)} required={required} />
        : type === 'select' || type === 'department' || type === 'role' || type === 'doctorUser' || type === 'staffUser' || type === 'customRole' ? <select required={required} value={value || ''} onChange={(event) => setField(key, event.target.value)}><option value="">{['doctorUser','staffUser','customRole'].includes(type) ? t(type === 'doctorUser' ? 'Not linked' : type === 'customRole' ? 'No custom role' : 'No department head') : t('Select an option')}</option>{(type === 'department' ? departments.filter((item) => item.isActive || item._id === value).map((item) => [item._id, `${item.name}${item.isActive ? '' : ` (${t('Inactive')})`}`]) : type === 'role' ? staffRoles : type === 'doctorUser' ? doctorUsers : type === 'staffUser' ? doctorUsers : type === 'customRole' ? roleOptions : options).map(([option, text]) => <option key={option} value={option}>{type === 'department' ? text : t(text)}</option>)}</select>
          : <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input style={{ flex: 1 }} type={type} value={value instanceof Date ? value.toISOString().slice(0, 10) : value} required={type === 'password' ? !editing : required && !(module === 'patients' && (key === 'age' || key === 'dateOfBirth'))} min={type === 'number' ? 0 : undefined} max={key === 'age' ? 125 : undefined} maxLength={type === 'number' ? undefined : 254} autoComplete={type === 'password' ? 'new-password' : undefined} onChange={(event) => setField(key, event.target.value)} />{(key === 'password' || key === 'temporaryPassword') && !editing && <button type="button" className="btn-secondary" onClick={() => { const pwd = generateTempPassword(); setForm((c) => ({ ...c, [key]: pwd, confirmPassword: pwd })) }}>{t('Generate')}</button>}</div>}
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
      <form id="directory-form" className="directory-form" onSubmit={submitForm}><div className="directory-form-grid">{config.fields.map(renderField)}</div>{module === 'patients' && <p className="form-note"><Shield size={14} /> {t('Medical diagnoses belong in a future encounter record, not this demographic profile.')}</p>}{module === 'doctors' && <p className="form-note"><Shield size={14} /> {t('The selected department must be active in this hospital.')}</p>}{module === 'staff' && !editing && <p className="form-note"><Shield size={14} /> {t('Temporary password must be at least 10 characters.')}</p>}</form>
    </Modal>
    <Modal isOpen={!!viewing} onClose={() => setViewing(null)} title={`${t(config.singular)} ${t('profile')}`} size="lg">{viewing && <ProfileDetails module={module} record={viewing} />}</Modal>
    <ConfirmDialog isOpen={!!pendingToggle} onClose={() => !toggling && setPendingToggle(null)} onConfirm={confirmToggle} loading={toggling} title={`${t(pendingToggle?.isActive ? 'Deactivate' : 'Activate')} ${t(config.singular).toLowerCase()}?`} confirmLabel={t(pendingToggle?.isActive ? 'Deactivate' : 'Activate')} message={t(pendingToggle?.isActive ? 'This record will be hidden from active lists. Existing audit history is retained.' : 'This record will become available in active lists again.')} />
    <Modal isOpen={!!resetTarget} onClose={() => !resetting && setResetTarget(null)} title={t('Reset temporary password')} size="sm" footer={resetIssuedPassword ? <button className="primary-btn" onClick={() => setResetTarget(null)}>{t('Done')}</button> : <><button className="btn-secondary" onClick={() => setResetTarget(null)} disabled={resetting}>{t('Cancel')}</button><button className="primary-btn" form="reset-pw-form" disabled={resetting}>{resetting ? t('Resetting...') : t('Issue temporary password')}</button></>}>
      {resetTarget && (resetIssuedPassword ? <div className="directory-form"><p className="form-note">{t('Share this temporary password securely. The employee will be required to change it on next sign-in.')}</p><code style={{ display: 'block', padding: 10, background: '#f1f5f9', borderRadius: 6, fontSize: 14 }}>{resetIssuedPassword}</code></div> : <form id="reset-pw-form" className="directory-form" onSubmit={submitResetPassword}><p>{resetTarget.name} ({resetTarget.email})</p><label>{t('Temporary password (leave blank to auto-generate)')}<input type="password" minLength={10} autoComplete="new-password" value={resetPasswordInput} onChange={(e) => setResetPasswordInput(e.target.value)} /></label></form>)}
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
  return <div className="directory-table-wrap"><table className="directory-table"><thead><tr>{columns.map((column) => <th key={column}>{t(column)}</th>)}<th><span className="sr-only-fixed">{t('Actions')}</span></th></tr></thead><tbody>{rows.map((row) => <tr key={row._id}>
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
