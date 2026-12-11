import { useCallback, useEffect, useState } from 'react'
import { Building2, CheckCircle2, ChevronLeft, ChevronRight, KeyRound, Plus, RotateCw, Search, ShieldCheck, UserCog, XCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate, formatDateTime, formatNumber } from '../../i18n/messages'
import { ConfirmDialog } from '../ui/ConfirmDialog'

const emptyCreate = { name: '', email: '', mobile: '', hospitalId: '', password: '', confirmPassword: '', isActive: true }

export default function AdministratorsPage() {
  const { config, t } = useCustomization()
  const [items, setItems] = useState([])
  const [hospitals, setHospitals] = useState([])
  const [summary, setSummary] = useState({ total: 0, active: 0, inactive: 0 })
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({ search: '', hospital: '', status: '' })
  const [page, setPage] = useState(1)
  const [pagination, setPagination] = useState({ pages: 1, total: 0 })

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState(emptyCreate)
  const [saving, setSaving] = useState(false)

  const [selected, setSelected] = useState(null)
  const [modalMode, setModalMode] = useState('') // 'view' | 'edit' | 'reset'
  const [editForm, setEditForm] = useState({ name: '', email: '', mobile: '', hospitalId: '' })
  const [resetForm, setResetForm] = useState({ password: '', confirmPassword: '' })
  const [confirmToggle, setConfirmToggle] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = {
        ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
        page,
        limit: 20,
      }
      const [adminRes, hospRes] = await Promise.all([
        api.get('/hospitals/administrators', { params }),
        api.get('/hospitals', { params: { limit: 100 } }),
      ])
      setItems(adminRes.data.data.administrators || [])
      setSummary(adminRes.data.data.summary || { total: 0, active: 0, inactive: 0 })
      setPagination(adminRes.data.data.pagination || { pages: 1, total: 0 })
      setHospitals(hospRes.data.data.hospitals || [])
    } catch {
      toast.error(t('Could not load hospital administrators'))
    } finally {
      setLoading(false)
    }
  }, [filters, page, t])

  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { load() }, [load])

  async function handleCreate(event) {
    event.preventDefault()
    if (saving) return
    if (createForm.password.length < 10) {
      toast.error(t('Password must be at least 10 characters'))
      return
    }
    if (createForm.password !== createForm.confirmPassword) {
      toast.error(t('Passwords do not match'))
      return
    }
    if (!createForm.hospitalId) {
      toast.error(t('Select an active hospital'))
      return
    }
    setSaving(true)
    try {
      await api.post(`/hospitals/${createForm.hospitalId}/administrators`, {
        name: createForm.name.trim(),
        email: createForm.email.trim(),
        mobile: createForm.mobile.trim() || undefined,
        password: createForm.password,
        isActive: createForm.isActive,
      })
      toast.success(t('Hospital administrator added'))
      setCreateOpen(false)
      setCreateForm(emptyCreate)
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not add administrator'))
    } finally {
      setSaving(false)
    }
  }

  function openModal(admin, mode) {
    setSelected(admin)
    setModalMode(mode)
    setEditForm({
      name: admin.name || '',
      email: admin.email || '',
      mobile: admin.mobile || '',
      hospitalId: admin.hospital?._id || '',
    })
    setResetForm({ password: '', confirmPassword: '' })
  }

  async function handleEdit(event) {
    event.preventDefault()
    if (!selected || saving) return
    const currentHospitalId = selected.hospital?._id
    if (!currentHospitalId) return
    setSaving(true)
    try {
      await api.put(`/hospitals/${currentHospitalId}/administrators/${selected._id}`, {
        name: editForm.name.trim(),
        email: editForm.email.trim(),
        mobile: editForm.mobile.trim(),
        hospitalId: editForm.hospitalId || undefined,
      })
      toast.success(t('Administrator details updated'))
      setSelected(null)
      setModalMode('')
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not update administrator'))
    } finally {
      setSaving(false)
    }
  }

  async function handleResetPassword(event) {
    event.preventDefault()
    if (!selected || saving) return
    if (resetForm.password.length < 10) {
      toast.error(t('Password must be at least 10 characters'))
      return
    }
    if (resetForm.password !== resetForm.confirmPassword) {
      toast.error(t('Passwords do not match'))
      return
    }
    const hospitalId = selected.hospital?._id
    if (!hospitalId) return
    setSaving(true)
    try {
      await api.post(`/hospitals/${hospitalId}/administrators/${selected._id}/reset-password`, {
        password: resetForm.password,
      })
      toast.success(t('Administrator password reset'))
      setSelected(null)
      setModalMode('')
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not reset password'))
    } finally {
      setSaving(false)
    }
  }

  async function executeStatusToggle() {
    if (!confirmToggle || saving) return
    const hospitalId = confirmToggle.hospital?._id
    if (!hospitalId) return
    setSaving(true)
    try {
      await api.patch(`/hospitals/${hospitalId}/administrators/${confirmToggle._id}/status`, {
        isActive: !confirmToggle.isActive,
      })
      toast.success(confirmToggle.isActive ? t('Administrator suspended') : t('Administrator restored'))
      setConfirmToggle(null)
      await load()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not update administrator status'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="hospitals-page">
      <div className="welcome-row">
        <div>
          <div className="date-line"><span className="status-dot" /> {t('PLATFORM')} <span className="date-separator">/</span> {t('ADMINISTRATORS')}</div>
          <h1>{t('Hospital administrators')}</h1>
          <p>{t('Manage scoped administrator accounts across onboarded hospitals.')}</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="primary-btn" onClick={() => { setCreateForm({ ...emptyCreate, hospitalId: hospitals.find((h) => h.isActive)?._id || '' }); setCreateOpen(true) }}>
            <Plus size={15} /> {t('Add administrator')}
          </button>
          <button className="btn-secondary" onClick={load}><RotateCw size={15} /> {t('Refresh')}</button>
        </div>
      </div>

      <section className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <article className="stat-card">
          <div className="stat-top"><span>{t('Total administrators')}</span><span className="stat-icon blue"><UserCog size={18} /></span></div>
          <div className="stat-number">{formatNumber(summary.total, config.language)}</div>
          <div className="stat-foot"><span className="stat-dot" />{t('Across all hospitals')}</div>
        </article>
        <article className="stat-card">
          <div className="stat-top"><span>{t('Active administrators')}</span><span className="stat-icon teal"><CheckCircle2 size={18} /></span></div>
          <div className="stat-number">{formatNumber(summary.active, config.language)}</div>
          <div className="stat-foot"><span className="stat-dot" />{t('Enabled accounts')}</div>
        </article>
        <article className="stat-card">
          <div className="stat-top"><span>{t('Inactive administrators')}</span><span className="stat-icon amber"><XCircle size={18} /></span></div>
          <div className="stat-number">{formatNumber(summary.inactive, config.language)}</div>
          <div className="stat-foot"><span className="stat-dot" />{t('Suspended accounts')}</div>
        </article>
      </section>

      <section className="panel hospitals-table-panel">
        <div className="admin-filter-bar">
          <label className="admin-search-box">
            <Search size={16} />
            <input
              placeholder={t('Search name, email, ID, or mobile')}
              value={filters.search}
              onChange={(e) => { setPage(1); setFilters({ ...filters, search: e.target.value }) }}
            />
          </label>
          <select className="admin-filter-select" aria-label={t('Filter by hospital')} value={filters.hospital} onChange={(e) => { setPage(1); setFilters({ ...filters, hospital: e.target.value }) }}>
            <option value="">{t('All hospitals')}</option>
            {hospitals.map((h) => <option key={h._id} value={h._id}>{h.name}</option>)}
          </select>
          <select className="admin-filter-select" aria-label={t('Filter by status')} value={filters.status} onChange={(e) => { setPage(1); setFilters({ ...filters, status: e.target.value }) }}>
            <option value="">{t('All statuses')}</option>
            <option value="active">{t('Active')}</option>
            <option value="inactive">{t('Suspended')}</option>
          </select>
        </div>

        {loading ? (
          <div className="hospital-loading" role="status" aria-label={t('Loading administrators')}><span className="skeleton" /><span className="skeleton" /></div>
        ) : items.length ? (
          <div className="hospital-table-wrap">
            <table className="hospital-table">
              <thead>
                <tr>
                  <th>{t('Administrator')}</th>
                  <th>{t('Contact')}</th>
                  <th>{t('Assigned hospital')}</th>
                  <th>{t('Status')}</th>
                  <th>{t('Created')}</th>
                  <th>{t('Last login')}</th>
                  <th>{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a._id}>
                    <td>
                      <div className="admin-cell-stack">
                        <b>{a.name}</b>
                        <small>{a.employeeId || String(a._id).slice(-6).toUpperCase()}</small>
                      </div>
                    </td>
                    <td>
                      <div className="admin-cell-stack">
                        <span>{a.email}</span>
                        {a.mobile && <small>{a.mobile}</small>}
                      </div>
                    </td>
                    <td>
                      <div className="admin-cell-stack">
                        <span className="admin-hospital-row"><Building2 size={14} /><span>{a.hospital?.name || '—'}</span></span>
                        {a.hospital?.code && <small>{a.hospital.code}</small>}
                      </div>
                    </td>
                    <td>
                      <span className={`hospital-status ${a.isActive ? 'active' : 'inactive'}`}>
                        <i />
                        {a.isActive ? t('Active') : t('Suspended')}
                      </span>
                    </td>
                    <td>{formatDate(a.createdAt, config.language)}</td>
                    <td>{a.lastLoginAt ? formatDateTime(a.lastLoginAt, config.language) : t('Never')}</td>
                    <td>
                      <div className="admin-actions-row">
                        <button type="button" className="admin-action-btn" onClick={() => openModal(a, 'view')}>{t('View')}</button>
                        <button type="button" className="admin-action-btn" onClick={() => openModal(a, 'edit')}>{t('Edit')}</button>
                        <button type="button" className="admin-action-btn" onClick={() => openModal(a, 'reset')}><KeyRound size={12} /> {t('Reset password')}</button>
                        <button type="button" className={`admin-action-btn ${a.isActive ? 'deactivate' : 'activate'}`} onClick={() => setConfirmToggle(a)}>
                          {a.isActive ? t('Suspend') : t('Restore')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="table-footer">
              <span>{formatNumber(pagination.total, config.language)} {t('administrators')}</span>
              <span className="table-pager">
                <button aria-label={t('Previous page')} disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
                <span>{formatNumber(page, config.language)} / {formatNumber(Math.max(1, pagination.pages), config.language)}</span>
                <button aria-label={t('Next page')} disabled={page >= pagination.pages || loading} onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
              </span>
            </div>
          </div>
        ) : (
          <div className="hospital-empty">
            <ShieldCheck size={22} />
            <b>{t('No administrators found')}</b>
            <p>{t('Add a hospital administrator or adjust your filters.')}</p>
          </div>
        )}
      </section>

      {createOpen && (
        <div className="appointment-scrim" onClick={() => !saving && setCreateOpen(false)}>
          <section className="appointment-detail panel" onClick={(e) => e.stopPropagation()}>
            <button className="appointment-close" onClick={() => !saving && setCreateOpen(false)} aria-label={t('Close')}>×</button>
            <span className="eyebrow">{t('NEW ADMINISTRATOR')}</span>
            <h2>{t('Add hospital administrator')}</h2>
            <form className="directory-form" style={{ display: 'grid', gap: 10, marginTop: 10 }} onSubmit={handleCreate}>
              <label>{t('Full name')} *<input required minLength={2} maxLength={100} value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} /></label>
              <label>{t('Email address')} *<input required type="email" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} /></label>
              <label>{t('Mobile number')}<input type="tel" placeholder="9876543210" value={createForm.mobile} onChange={(e) => setCreateForm({ ...createForm, mobile: e.target.value })} /></label>
              <label>{t('Assigned hospital')} *
                <select required value={createForm.hospitalId} onChange={(e) => setCreateForm({ ...createForm, hospitalId: e.target.value })}>
                  <option value="">{t('Select hospital')}</option>
                  {hospitals.filter((h) => h.isActive).map((h) => <option key={h._id} value={h._id}>{h.name} ({h.code})</option>)}
                </select>
              </label>
              <small style={{ color: 'var(--ink-muted)' }}>{t('Administrator ID is generated automatically upon creation.')}</small>
              <label>{t('Temporary password')} *<input required type="password" minLength={10} maxLength={128} value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} /></label>
              <label>{t('Confirm password')} *<input required type="password" minLength={10} maxLength={128} value={createForm.confirmPassword} onChange={(e) => setCreateForm({ ...createForm, confirmPassword: e.target.value })} /></label>
              <label>{t('Account status')}
                <select value={createForm.isActive ? 'active' : 'inactive'} onChange={(e) => setCreateForm({ ...createForm, isActive: e.target.value === 'active' })}>
                  <option value="active">{t('Active')}</option>
                  <option value="inactive">{t('Suspended')}</option>
                </select>
              </label>
              <button className="primary-btn" disabled={saving}>{saving ? t('Saving...') : t('Create administrator')}</button>
            </form>
          </section>
        </div>
      )}

      {selected && modalMode === 'view' && (
        <div className="appointment-scrim" onClick={() => setSelected(null)}>
          <section className="appointment-detail panel" onClick={(e) => e.stopPropagation()}>
            <button className="appointment-close" onClick={() => setSelected(null)} aria-label={t('Close')}>×</button>
            <span className="eyebrow">{t('ADMINISTRATOR DETAILS')}</span>
            <h2>{selected.name}</h2>
            <p><b>{t('Administrator ID')}</b> · {selected.employeeId || selected._id}</p>
            <p><b>{t('Email')}</b> · {selected.email}</p>
            <p><b>{t('Mobile')}</b> · {selected.mobile || '—'}</p>
            <p><b>{t('Assigned hospital')}</b> · {selected.hospital?.name || '—'} ({selected.hospital?.code || '—'})</p>
            <p><b>{t('Status')}</b> · {selected.isActive ? t('Active') : t('Suspended')}</p>
            <p><b>{t('Created')}</b> · {formatDateTime(selected.createdAt, config.language)}</p>
            <p><b>{t('Last login')}</b> · {selected.lastLoginAt ? formatDateTime(selected.lastLoginAt, config.language) : t('Never')}</p>
          </section>
        </div>
      )}

      {selected && modalMode === 'edit' && (
        <div className="appointment-scrim" onClick={() => !saving && setSelected(null)}>
          <section className="appointment-detail panel" onClick={(e) => e.stopPropagation()}>
            <button className="appointment-close" onClick={() => !saving && setSelected(null)} aria-label={t('Close')}>×</button>
            <span className="eyebrow">{t('EDIT ADMINISTRATOR')}</span>
            <h2>{selected.name}</h2>
            <form className="directory-form" style={{ display: 'grid', gap: 10, marginTop: 10 }} onSubmit={handleEdit}>
              <label>{t('Full name')} *<input required minLength={2} maxLength={100} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></label>
              <label>{t('Email address')} *<input required type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} /></label>
              <label>{t('Mobile number')}<input type="tel" value={editForm.mobile} onChange={(e) => setEditForm({ ...editForm, mobile: e.target.value })} /></label>
              <label>{t('Assigned hospital')} *
                <select required value={editForm.hospitalId} onChange={(e) => setEditForm({ ...editForm, hospitalId: e.target.value })}>
                  {hospitals.filter((h) => h.isActive).map((h) => <option key={h._id} value={h._id}>{h.name} ({h.code})</option>)}
                </select>
              </label>
              <button className="primary-btn" disabled={saving}>{saving ? t('Saving...') : t('Save changes')}</button>
            </form>
          </section>
        </div>
      )}

      {selected && modalMode === 'reset' && (
        <div className="appointment-scrim" onClick={() => !saving && setSelected(null)}>
          <section className="appointment-detail panel" onClick={(e) => e.stopPropagation()}>
            <button className="appointment-close" onClick={() => !saving && setSelected(null)} aria-label={t('Close')}>×</button>
            <span className="eyebrow">{t('RESET PASSWORD')}</span>
            <h2>{selected.name}</h2>
            <form className="directory-form" style={{ display: 'grid', gap: 10, marginTop: 10 }} onSubmit={handleResetPassword}>
              <label>{t('New temporary password')} *<input required type="password" minLength={10} maxLength={128} value={resetForm.password} onChange={(e) => setResetForm({ ...resetForm, password: e.target.value })} /></label>
              <label>{t('Confirm password')} *<input required type="password" minLength={10} maxLength={128} value={resetForm.confirmPassword} onChange={(e) => setResetForm({ ...resetForm, confirmPassword: e.target.value })} /></label>
              <button className="primary-btn" disabled={saving}>{saving ? t('Saving...') : t('Reset password')}</button>
            </form>
          </section>
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmToggle)}
        title={confirmToggle?.isActive ? t('Suspend administrator?') : t('Restore administrator?')}
        message={confirmToggle?.isActive ? t('Suspending this administrator revokes their sessions without affecting the hospital or Patient Portal.') : t('This administrator will be allowed to sign in again.')}
        confirmLabel={confirmToggle?.isActive ? t('Suspend') : t('Restore')}
        loading={saving}
        onClose={() => setConfirmToggle(null)}
        onConfirm={executeStatusToggle}
      />
    </div>
  )
}
