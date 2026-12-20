import { useEffect, useMemo, useState } from 'react'
import { Building2, Check, ChevronLeft, ChevronRight, CircleOff, Plus, Search, ShieldCheck, Users, QrCode } from 'lucide-react'
import toast from 'react-hot-toast'
import { hospitalService } from '../../services/hospital.service'
import { Modal } from '../ui/Modal'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import HospitalQrDialog from './HospitalQrDialog'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate } from '../../i18n/messages'

const emptyForm = { name: '', code: '', logoUrl: '', email: '', phone: '', address: '', adminName: '', adminEmail: '', adminPassword: '' }

export default function HospitalsPage() {
  const { config, t } = useCustomization()
  const [hospitals, setHospitals] = useState([])
  const [overview, setOverview] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [pending, setPending] = useState(null)
  const [toggling, setToggling] = useState(false)
  const [qrHospitalId,setQrHospitalId]=useState(null)
  const [manageHospital, setManageHospital] = useState(null)
  const [administrators, setAdministrators] = useState([])
  const [modules, setModules] = useState({})
  const [manageLoading, setManageLoading] = useState(false)
  const [manageError, setManageError] = useState('')
  const [resetPasswords, setResetPasswords] = useState({})
  const [adminForm, setAdminForm] = useState({ name: '', email: '', password: '' })
  const [creatingAdmin, setCreatingAdmin] = useState(false)

  async function loadHospitals(showLoading = true) {
    if (showLoading) setLoading(true)
    try {
      const [{ data }, stats] = await Promise.all([hospitalService.getHospitals({ limit: 100 }), hospitalService.getPlatformOverview()])
      setHospitals(data.data.hospitals || [])
      setOverview(stats.data.data)
      setLoadError('')
    } catch (error) {
      setLoadError(error.response?.data?.message || 'Could not load hospitals')
      toast.error(error.response?.data?.message || t('Could not load hospitals'))
    } finally { setLoading(false) }
  }
  // The effect starts an async request; state changes occur only after it resolves.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { loadHospitals(false) }, [])

  const [page, setPage] = useState(1)
  const pageSize = 10
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return hospitals.filter((hospital) => {
      const matchesSearch = !query || `${hospital.name} ${hospital.code} ${hospital.email || ''}`.toLowerCase().includes(query)
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'active') === Boolean(hospital.isActive)
      return matchesSearch && matchesStatus
    })
  }, [hospitals, search, statusFilter])
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pagedHospitals = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)
  const activeCount = overview?.activeHospitals ?? hospitals.filter((hospital) => hospital.isActive).length

  async function createHospital(event) {
    event.preventDefault(); setSaving(true)
    try {
      await hospitalService.createHospital({ name: form.name, code: form.code, logoUrl: form.logoUrl || undefined, email: form.email || undefined, phone: form.phone || undefined, address: form.address || undefined, admin: { name: form.adminName, email: form.adminEmail, password: form.adminPassword } })
      toast.success(t('Hospital and administrator account created'))
      setOpen(false); setForm(emptyForm); await loadHospitals()
    } catch (error) { toast.error(error.response?.data?.message || t('Could not create the hospital')) }
    finally { setSaving(false) }
  }
  async function toggleHospital() {
    if (!pending) return
    setToggling(true)
    try {
      await hospitalService.toggleStatus(pending._id)
      toast.success(t(pending.isActive ? 'Hospital deactivated' : 'Hospital activated'))
      setPending(null); await loadHospitals()
    } catch (error) { toast.error(error.response?.data?.message || t('Could not update hospital status')) }
    finally { setToggling(false) }
  }
  async function openManagement(hospital) {
    setManageHospital(hospital); setModules(hospital.settings?.modules || {}); setManageLoading(true); setManageError('')
    try { const { data } = await hospitalService.getAdministrators(hospital._id); setAdministrators(data.data.administrators || []) }
    catch (error) { setManageError(error.response?.data?.message || 'Could not load administrators') }
    finally { setManageLoading(false) }
  }
  async function saveModules() {
    try { await hospitalService.updateModules(manageHospital._id, modules); toast.success(t('Hospital modules updated')) }
    catch (error) { toast.error(error.response?.data?.message || t('Could not update modules')) }
  }
  async function toggleAdministrator(admin) {
    try { await hospitalService.setAdministratorStatus(manageHospital._id, admin._id, !admin.isActive); setAdministrators(rows => rows.map(row => row._id === admin._id ? { ...row, isActive: !row.isActive } : row)); toast.success(t('Administrator access updated')) }
    catch (error) { toast.error(error.response?.data?.message || t('Could not update administrator')) }
  }
  async function resetAdministratorPassword(admin) {
    const password = resetPasswords[admin._id] || ''
    if (password.length < 10) return toast.error(t('Use at least 10 characters for the temporary password'))
    try { await hospitalService.resetAdministratorPassword(manageHospital._id, admin._id, password); setResetPasswords(current => ({ ...current, [admin._id]: '' })); toast.success(t('Password reset; administrator sessions were ended')) }
    catch (error) { toast.error(error.response?.data?.message || t('Could not reset administrator password')) }
  }
  async function createAdministrator(event) {
    event.preventDefault(); setCreatingAdmin(true)
    try {
      const { data } = await hospitalService.createAdministrator(manageHospital._id, adminForm)
      const administrator = data.data.administrator
      setAdministrators(rows => [...rows, { ...administrator, _id: administrator._id || administrator.id }]); setAdminForm({ name: '', email: '', password: '' }); toast.success(t('Administrator account created'))
    } catch (error) { toast.error(error.response?.data?.message || t('Could not create administrator')) }
    finally { setCreatingAdmin(false) }
  }

  return <div className="hospitals-page">
    <div className="hospitals-heading">
      <div><div className="date-line"><span className="status-dot"/> {t('SYSTEM ADMINISTRATION')} <span className="date-separator">/</span> {t('ORGANIZATIONS')}</div><h1>{t('Hospitals')}</h1><p>{t('Manage hospital workspaces and their administrator accounts.')}</p></div>
      <button className="primary-btn create-hospital-btn" onClick={() => setOpen(true)}><Plus size={16}/> {t('Add hospital')}</button>
    </div>
    <div className="hospital-summary">
      <article className="hospital-summary-card"><span className="hospital-summary-icon teal"><Building2 size={19}/></span><div><small>{t('Total hospitals')}</small><b>{loading ? '…' : overview?.hospitals ?? hospitals.length}</b></div></article>
      <article className="hospital-summary-card"><span className="hospital-summary-icon green"><ShieldCheck size={19}/></span><div><small>{t('Active')}</small><b>{loading ? '…' : activeCount}</b></div></article>
      <article className="hospital-summary-card"><span className="hospital-summary-icon blue"><Users size={19}/></span><div><small>{t('Inactive')}</small><b>{loading ? '…' : overview?.suspendedHospitals ?? hospitals.length - activeCount}</b></div></article>
    </div>
    <section className="panel hospitals-table-panel">
      <div className="hospital-list-header">
        <div><h3>{t('All hospitals')}</h3><p>{t('Hospital accounts and current access status')}</p></div>
        <div className="hospital-list-filters">
          <label className="hospital-search"><Search size={16}/><input aria-label={t('Search hospitals')} placeholder={t('Search hospitals')} value={search} onChange={event => { setSearch(event.target.value); setPage(1) }}/></label>
          <label className="hospital-status-filter">{t('Filter by status')}<select aria-label={t('Filter by status')} value={statusFilter} onChange={event => { setStatusFilter(event.target.value); setPage(1) }}><option value="all">{t('All statuses')}</option><option value="active">{t('Active')}</option><option value="inactive">{t('Inactive')}</option></select></label>
        </div>
      </div>
      {loadError && !loading ? <div className="hospital-empty" role="alert"><b>{t('Could not load platform data')}</b><p>{t(loadError)}</p><button className="text-link" onClick={() => loadHospitals()}>{t('Retry')}</button></div>
        : loading ? <div className="hospital-loading" role="status"><span className="skeleton"/><span className="skeleton"/><span className="skeleton"/></div>
          : filtered.length === 0 ? <div className="hospital-empty"><div className="empty-icon"><Building2 size={20}/></div><b>{search || statusFilter !== 'all' ? t('No matching hospitals') : t('No hospitals yet')}</b><p>{search || statusFilter !== 'all' ? t('Try another hospital name or code.') : t('Create the first hospital workspace to get started.')}</p>{!search && statusFilter === 'all' && <button className="text-link" onClick={() => setOpen(true)}><Plus size={14}/> {t('Add hospital')}</button>}</div>
            : <div className="hospital-table-wrap"><table className="hospital-table"><thead><tr><th>{t('Hospital')}</th><th>{t('Contact')}</th><th>{t('Created')}</th><th>{t('Status')}</th><th><span className="sr-only-fixed">{t('Actions')}</span></th></tr></thead><tbody>{pagedHospitals.map(hospital => <tr key={hospital._id}><td><div className="hospital-cell"><span className="hospital-avatar"><Building2 size={15}/></span><span><b>{hospital.name}</b><small>{hospital.code}</small></span></div></td><td>{hospital.email || t('Not provided')}</td><td>{formatDate(hospital.createdAt, config.language, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td><span className={`hospital-status ${hospital.isActive ? 'active' : 'inactive'}`}><i/>{t(hospital.isActive ? 'Active' : 'Inactive')}</span></td><td className="hospital-row-actions"><button className="btn-secondary" onClick={() => openManagement(hospital)}>{t('Manage')}</button>{hospital.isActive && <button className="btn-secondary" onClick={() => setQrHospitalId(hospital._id)}><QrCode size={14}/> {t('QR')}</button>}<button className={`hospital-action ${hospital.isActive ? 'deactivate' : 'activate'}`} onClick={() => setPending(hospital)}>{hospital.isActive ? <><CircleOff size={14}/> {t('Deactivate')}</> : <><Check size={14}/> {t('Activate')}</>}</button></td></tr>)}</tbody></table><div className="table-footer"><span>{t('Showing')} {pagedHospitals.length} {t('of')} {filtered.length} {t('hospitals')}</span><span className="table-pager"><button type="button" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label={t('Previous page')}><ChevronLeft size={15}/></button><button type="button" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} aria-label={t('Next page')}><ChevronRight size={15}/></button></span></div></div>}
    </section>
    <Modal isOpen={open} onClose={() => !saving && setOpen(false)} title={t('Add a hospital')} size="lg" footer={<><button className="btn-secondary" onClick={() => setOpen(false)} disabled={saving}>{t('Cancel')}</button><button className="primary-btn modal-submit" form="create-hospital-form" disabled={saving}>{saving ? t('Creating...') : t('Create hospital')}</button></>}>
      <form id="create-hospital-form" className="hospital-form" onSubmit={createHospital}><p className="form-section-title">{t('HOSPITAL DETAILS')}</p><div className="hospital-form-grid"><label>{t('Hospital name')}<input required maxLength={120} placeholder={t('e.g. City General Hospital')} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })}/></label><label>{t('Unique hospital code')}<input required maxLength={30} pattern="[A-Za-z0-9-]+" placeholder={t('e.g. CITY-GENERAL')} value={form.code} onChange={event => setForm({ ...form, code: event.target.value.toUpperCase() })}/></label><label>{t('Logo URL')} <span>({t('optional')})</span><input type="url" placeholder="https://..." value={form.logoUrl} onChange={event => setForm({ ...form, logoUrl: event.target.value })}/></label><label>{t('Email address')} <span>({t('optional')})</span><input type="email" placeholder="contact@hospital.com" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })}/></label><label>{t('Phone')} <span>({t('optional')})</span><input type="tel" placeholder={t('Hospital contact number')} value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })}/></label><label>{t('Address')} <span>({t('optional')})</span><input maxLength={400} placeholder={t('Hospital address')} value={form.address} onChange={event => setForm({ ...form, address: event.target.value })}/></label></div><p className="form-section-title administrator-title">{t('HOSPITAL ADMINISTRATOR')}</p><div className="hospital-form-grid"><label>{t('Administrator name')}<input required maxLength={100} placeholder={t('Full name')} value={form.adminName} onChange={event => setForm({ ...form, adminName: event.target.value })}/></label><label>{t('Administrator email')}<input type="email" required placeholder="admin@hospital.com" value={form.adminEmail} onChange={event => setForm({ ...form, adminEmail: event.target.value })}/></label><label className="full-field">{t('Temporary password')}<input type="password" required minLength={10} maxLength={128} autoComplete="new-password" placeholder={t('At least 10 characters')} value={form.adminPassword} onChange={event => setForm({ ...form, adminPassword: event.target.value })}/></label></div><p className="form-note"><ShieldCheck size={14}/> {t('The administrator can sign in as soon as the hospital is created.')}</p></form>
    </Modal>
    <ConfirmDialog isOpen={!!pending} onClose={() => !toggling && setPending(null)} onConfirm={toggleHospital} loading={toggling} title={t(pending?.isActive ? 'Deactivate hospital?' : 'Activate hospital?')} confirmLabel={t(pending?.isActive ? 'Deactivate' : 'Activate')} message={t(pending?.isActive ? 'Hospital users will lose access until this workspace is reactivated.' : 'This hospital and its users will be able to sign in again.')}/>
    <Modal isOpen={!!manageHospital} onClose={() => setManageHospital(null)} title={`${t('Manage')} ${manageHospital?.name || t('hospital')}`} size="lg">
      {manageLoading ? <div role="status">{t('Loading administrators...')}</div> : manageError ? <div role="alert">{t(manageError)}</div> : <div className="hospital-form"><p className="form-section-title">{t('Module access')}</p><div className="hospital-form-grid">{['patients','doctors','departments','staff','appointments','tests','admissions','discharges','revisits','accounts','pharmacy','inventory','reports','audit','notifications'].map(module => <label key={module}><input type="checkbox" checked={modules[module] !== false} onChange={event => setModules(current => ({ ...current, [module]: event.target.checked }))}/> {t(module)}</label>)}</div><button className="primary-btn" onClick={saveModules}>{t('Save module access')}</button><p className="form-section-title administrator-title">{t('Hospital administrators')}</p><form className="hospital-admin-create" onSubmit={createAdministrator}><label>{t('Administrator name')}<input required minLength={2} maxLength={100} value={adminForm.name} onChange={event => setAdminForm(current => ({ ...current, name: event.target.value }))}/></label><label>{t('Administrator email')}<input type="email" required value={adminForm.email} onChange={event => setAdminForm(current => ({ ...current, email: event.target.value }))}/></label><label>{t('Temporary password')}<input type="password" minLength={10} maxLength={128} required autoComplete="new-password" value={adminForm.password} onChange={event => setAdminForm(current => ({ ...current, password: event.target.value }))}/></label><button className="primary-btn" disabled={creatingAdmin}>{creatingAdmin ? t('Creating...') : t('Add administrator')}</button></form>{administrators.length ? administrators.map(admin => <div className="hospital-cell" key={admin._id}><span><b>{admin.name}</b><small>{admin.email} · {t(admin.isActive ? 'Active' : 'Suspended')}</small><input type="password" minLength={10} autoComplete="new-password" aria-label={t('Temporary password for {name}').replace('{name}', admin.name)} placeholder={t('New temporary password (10+ characters)')} value={resetPasswords[admin._id] || ''} onChange={event => setResetPasswords(current => ({ ...current, [admin._id]: event.target.value }))}/></span><button className="btn-secondary" onClick={() => toggleAdministrator(admin)}>{t(admin.isActive ? 'Suspend' : 'Activate')}</button><button className="btn-secondary" onClick={() => resetAdministratorPassword(admin)}>{t('Reset password')}</button></div>) : <p>{t('No administrator accounts found.')}</p>}</div>}
    </Modal>
    {qrHospitalId && <HospitalQrDialog hospitalId={qrHospitalId} onClose={() => setQrHospitalId(null)}/>}
  </div>
}
