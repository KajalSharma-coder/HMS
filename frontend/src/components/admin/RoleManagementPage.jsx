import { useCallback, useEffect, useMemo, useState } from 'react'
import { Building2, Check, Plus, Save, ShieldCheck, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import { hospitalService } from '../../services/hospital.service'
import { roleService } from '../../services/role.service'
import { permissionKeys, permissionModuleLabels, permissionActionLabels } from '../../config/permissionMatrix'
  const modules = [...new Set(permissionKeys.map(key => key.split(':')[0]))]
const blank = { name: '', description: '', permissions: [] }

export default function RoleManagementPage() {
  const { user } = useAuth()
  const { t } = useCustomization()
  const superAdmin = user?.role === 'super_admin'
  const allowed = permission => superAdmin || user?.permissions?.includes('*') || user?.permissions?.includes(permission)
  const [hospitalId, setHospitalId] = useState(user?.hospital?.id || '')
  const [hospitals, setHospitals] = useState([])
  const [roles, setRoles] = useState([])
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const grouped = useMemo(() => modules.map(module => [module, permissionKeys.filter(key => key.startsWith(`${module}:`))]), [])

  useEffect(() => {
    if (!superAdmin) return
    hospitalService.getHospitals({ limit: 100 }).then(({ data }) => { const rows = data.data.hospitals || []; setHospitals(rows); setHospitalId(current => current || rows.find(row => row.isActive)?._id || '') }).catch(() => setError(t('Unable to load role data')))
  }, [superAdmin, t])

  const loadRoles = useCallback(async () => {
    if (!hospitalId) { setRoles([]); setLoading(false); return }
    setLoading(true); setError('')
    try { const { data } = await roleService.list({ hospital: superAdmin ? hospitalId : undefined }); setRoles(data.data.roles || []) }
    catch (requestError) { setError(requestError.response?.data?.message || t('Unable to load role data')) }
    finally { setLoading(false) }
  }, [hospitalId, superAdmin, t])
  useEffect(() => { void loadRoles() }, [loadRoles])

  function startEdit(role) { setEditing(role); setForm({ name: role.name, description: role.description || '', permissions: role.permissions || [] }); setEditorOpen(true) }
  function startCreate() { setEditing(null); setForm(blank); setEditorOpen(true) }
  function setPermission(permission, checked) { setForm(current => ({ ...current, permissions: checked ? [...new Set([...current.permissions, permission])] : current.permissions.filter(value => value !== permission) })) }
  async function saveRole(event) {
    event.preventDefault()
    const permitted = form.permissions.every(permission => allowed(permission))
    if (!form.name.trim() || !permitted || !hospitalId) { toast.error(t('Check role name, hospital and permissions')); return }
    setSaving(true)
    try {
      const payload = { ...form, ...(superAdmin ? { hospital: hospitalId } : {}) }
      if (editing) await roleService.update(editing._id, payload, superAdmin ? { hospital: hospitalId } : {})
      else await roleService.create(payload)
      toast.success(t(editing ? 'Role updated' : 'Role created')); setForm(blank); setEditing(null); setEditorOpen(false); await loadRoles()
    } catch (requestError) { toast.error(requestError.response?.data?.message || t('Unable to save role')) }
    finally { setSaving(false) }
  }
  async function toggle(role) {
    try { await roleService.toggleStatus(role._id, superAdmin ? { hospital: hospitalId } : {}); toast.success(t(role.isActive ? 'Role deactivated' : 'Role activated')); await loadRoles() }
    catch (requestError) { toast.error(requestError.response?.data?.message || t('Unable to update role')) }
  }

  return <div className="directory-page">
    <div className="directory-heading"><div><div className="date-line"><span className="status-dot" /> {t('HOSPITAL OPERATIONS')} <span className="date-separator">/</span> {t('Roles & Permissions').toUpperCase()}</div><h1>{t('Roles & Permissions')}</h1><p>{t('Create hospital-scoped roles and assign a validated permission matrix.')}</p></div>{allowed('roles:create') && <button className="primary-btn directory-add" onClick={startCreate}><Plus size={16} /> {t('New role')}</button>}</div>
    {superAdmin && <label className="hospital-scope-select"><Building2 size={16} /><span>{t('Hospital scope')}</span><select value={hospitalId} onChange={event => { setHospitalId(event.target.value); setForm(blank); setEditing(null) }}><option value="">{t('Select a hospital')}</option>{hospitals.filter(row => row.isActive).map(row => <option key={row._id} value={row._id}>{row.name}</option>)}</select></label>}
    {!hospitalId ? <div className="directory-empty">{t('Select a hospital')}</div> : loading ? <div role="status">{t('Loading roles...')}</div> : error ? <div className="directory-empty" role="alert">{error}<button className="text-link" onClick={loadRoles}>{t('Try again')}</button></div> : roles.length === 0 ? <div className="directory-empty"><ShieldCheck size={20} /><b>{t('No custom roles yet')}</b><p>{t('Create a role for this hospital to assign a reusable permission set.')}</p></div> : <section className="panel directory-panel"><div className="directory-table-wrap"><table className="directory-table"><thead><tr>{['Role','Description','Permissions','Status','Actions'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead><tbody>{roles.map(role => <tr key={role._id}><td><b>{role.name}</b></td><td>{role.description || '-'}</td><td>{role.permissions.length}</td><td><span className={`record-status ${role.isActive ? 'active' : 'inactive'}`}><i />{t(role.isActive ? 'Active' : 'Inactive')}</span></td><td><div className="row-actions">{allowed('roles:edit') && <button aria-label={t('Edit role')} onClick={() => startEdit(role)}><Save size={15} /></button>}{allowed('roles:manage') && <button aria-label={t(role.isActive ? 'Deactivate role' : 'Activate role')} onClick={() => toggle(role)}>{role.isActive ? <X size={15} /> : <Check size={15} />}</button>}</div></td></tr>)}</tbody></table></div></section>}
    {editorOpen && allowed(editing ? 'roles:edit' : 'roles:create') && <section className="panel directory-panel role-editor"><h2>{t(editing ? 'Edit role' : 'New role')}</h2><form className="directory-form" onSubmit={saveRole}><div className="directory-form-grid"><label>{t('Role name')}<input required minLength={2} maxLength={80} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label><label>{t('Description')}<input maxLength={300} value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))} /></label></div><div className="role-permission-matrix">{grouped.map(([module, permissions]) => <fieldset className="permission-field" key={module}><legend>{t(permissionModuleLabels[module] || module)}</legend><div className="permission-grid">{permissions.map(permission => { const action = permission.split(':')[1]; return <label key={permission}><input type="checkbox" checked={form.permissions.includes(permission)} disabled={!allowed(permission)} onChange={event => setPermission(permission, event.target.checked)} />{t(permissionActionLabels[action] || action)}{!allowed(permission) && <span className="sr-only-fixed"> ({t('Not assignable')})</span>}</label> })}</div></fieldset>)}</div><div className="directory-form-actions"><button type="button" className="btn-secondary" onClick={() => { setEditing(null); setForm(blank); setEditorOpen(false) }}>{t('Cancel')}</button><button type="submit" className="primary-btn" disabled={saving}>{saving ? t('Saving...') : t('Save role')}</button></div></form></section>}
  </div>
}
