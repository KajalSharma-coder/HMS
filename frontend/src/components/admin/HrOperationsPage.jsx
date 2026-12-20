import { useCallback, useEffect, useState } from 'react'
import { Calendar, CheckCircle2, ClipboardList, Clock, Megaphone, RefreshCw, UserCheck, Users } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { translate } from '../../i18n/messages'
import { PushNotificationsControl } from '../PushNotificationsControl'
import { PreviousHistoryButton, PreviousHistoryDrawer } from '../ui/PreviousHistoryPanel'
import './WorkspaceModules.css'

const t = (key, values) => translate(document.documentElement.lang, key, values)

const normalizeHrTab = (rawTab, personal) => {
  if (personal) return 'my'
  if (rawTab === 'leave') return 'leaves'
  return rawTab || 'overview'
}

export default function HrOperationsPage({ initialTab = 'my' }) {
  const { user } = useAuth()
  const isSuperAdmin = user?.role === 'super_admin'
  const [hospitals, setHospitals] = useState([])
  const [selectedHospitalId, setSelectedHospitalId] = useState('')
  const activeHospitalId = isSuperAdmin ? selectedHospitalId : ''
  useEffect(() => {
    if (!isSuperAdmin) return
    api.get('/hospitals?limit=100').then(({ data }) => {
      const list = (data?.data?.hospitals || []).filter((h) => h.isActive !== false)
      setHospitals(list)
      setSelectedHospitalId((cur) => cur || list[0]?._id || list[0]?.id || '')
    }).catch(() => {})
  }, [isSuperAdmin])
  const perms = user?.permissions || []
  const isHrAdmin = ['super_admin', 'hospital_admin', 'hr_manager'].includes(user?.role || '') || perms.some((p) => ['hr:view', 'shifts:view', 'attendance:view', 'leaves:view'].includes(p))
  const isPersonalMode = initialTab === 'my'

  const [tab, setTab] = useState(() => normalizeHrTab(initialTab, isPersonalMode))
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setTab(normalizeHrTab(initialTab, initialTab === 'my'))
  }, [initialTab])
  const [empSearch, setEmpSearch] = useState('')
  const [empRoleFilter, setEmpRoleFilter] = useState('')
  const [empStatusFilter, setEmpStatusFilter] = useState('')
  const [attStatusFilter, setAttStatusFilter] = useState('')
  const [rosterViewMode, setRosterViewMode] = useState('week')
  const [rosterAnchorDate, setRosterAnchorDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [rosterDeptFilter, setRosterDeptFilter] = useState('')
  const [attCorrectTarget, setAttCorrectTarget] = useState(null)
  const [attCorrectForm, setAttCorrectForm] = useState({ status: 'present', reason: '' })
  const [loading, setLoading] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [workspace, setWorkspace] = useState(null)
  const [shifts, setShifts] = useState([])
  const [roster, setRoster] = useState([])
  const [attendance, setAttendance] = useState([])
  const [leaves, setLeaves] = useState([])
  const [tasks, setTasks] = useState([])
  const [staff, setStaff] = useState([])

  // Forms
  const [leaveForm, setLeaveForm] = useState({ leaveType: 'casual', startDate: '', endDate: '', reason: '' })
  const [shiftForm, setShiftForm] = useState({ name: '', code: '', startTime: '08:00', endTime: '16:00', graceMinutes: 15 })
  const [rosterForm, setRosterForm] = useState({ employeeId: '', shiftId: '', date: '', wardCategory: '' })
  const [taskForm, setTaskForm] = useState({ title: '', description: '', assignedTo: '', priority: 'medium' })
  const [annForm, setAnnForm] = useState({ title: '', message: '' })

  const hQuery = activeHospitalId ? `?hospital=${encodeURIComponent(activeHospitalId)}` : ''

  const loadData = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const wsRes = await api.get('/hr/me/workspace')
      setWorkspace(wsRes?.data?.data || null)
      if (isHrAdmin) {
        const [shRes, roRes, atRes, lvRes, tkRes, stRes] = await Promise.all([
          api.get(`/hr/shifts${hQuery}`).catch(() => ({ data: { data: { shifts: [] } } })),
          api.get(`/hr/roster${hQuery}`).catch(() => ({ data: { data: { duties: [] } } })),
          api.get(`/hr/attendance${hQuery}`).catch(() => ({ data: { data: { records: [] } } })),
          api.get(`/hr/leaves${hQuery}`).catch(() => ({ data: { data: { leaves: [] } } })),
          api.get(`/hr/tasks${hQuery}`).catch(() => ({ data: { data: { tasks: [] } } })),
          api.get(`/users${hQuery ? `${hQuery}&limit=100` : '?limit=100'}`).catch(() => ({ data: { data: { users: [] } } })),
        ])
        setShifts(shRes?.data?.data?.shifts || [])
        setRoster(roRes?.data?.data?.duties || [])
        setAttendance(atRes?.data?.data?.records || [])
        setLeaves(lvRes?.data?.data?.leaves || [])
        setTasks(tkRes?.data?.data?.tasks || [])
        setStaff(stRes?.data?.data?.users || [])
      }
    } catch (err) {
      setError(err?.response?.data?.message || err.message || t('Unable to load HR workspace'))
    } finally {
      setLoading(false)
    }
  }, [hQuery, isHrAdmin])

  useEffect(() => {
    const id = setTimeout(() => { void loadData() }, 0)
    return () => clearTimeout(id)
  }, [loadData])

  async function checkIn() {
    setError(''); setNotice('')
    try {
      await api.post('/hr/me/attendance/check-in', {})
      setNotice(t('Checked in'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function checkOut() {
    setError(''); setNotice('')
    try {
      await api.post('/hr/me/attendance/check-out', {})
      setNotice(t('Checked out'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function submitLeave(e) {
    e.preventDefault()
    setError(''); setNotice('')
    try {
      await api.post('/hr/me/leaves', leaveForm)
      setLeaveForm({ leaveType: 'casual', startDate: '', endDate: '', reason: '' })
      setNotice(t('Leave request submitted'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function withdrawLeave(id) {
    setError(''); setNotice('')
    try {
      await api.patch(`/hr/me/leaves/${id}/withdraw`, {})
      setNotice(t('Leave withdrawn'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function correctAttendance(e) {
    e.preventDefault()
    if (!attCorrectTarget) return
    setError(''); setNotice('')
    try {
      await api.patch(`/hr/attendance/${attCorrectTarget._id}/correct`, {
        hospital: activeHospitalId || undefined,
        status: attCorrectForm.status,
        reason: attCorrectForm.reason.trim(),
      })
      setNotice(t('Attendance corrected'))
      setAttCorrectTarget(null)
      setAttCorrectForm({ status: 'present', reason: '' })
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function reviewLeave(id, decision) {
    setError(''); setNotice('')
    try {
      await api.patch(`/hr/leaves/${id}/review`, {
        hospital: activeHospitalId || undefined,
        decision,
        reviewReason: decision === 'rejected' ? 'Staffing coverage required' : 'Approved',
      })
      setNotice(t('Leave decision saved'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function createShift(e) {
    e.preventDefault()
    setError(''); setNotice('')
    try {
      await api.post('/hr/shifts', { ...shiftForm, hospital: activeHospitalId || undefined })
      setShiftForm({ name: '', code: '', startTime: '08:00', endTime: '16:00', graceMinutes: 15 })
      setNotice(t('Shift created'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function assignDuty(e) {
    e.preventDefault()
    setError(''); setNotice('')
    try {
      await api.post('/hr/roster', { ...rosterForm, hospital: activeHospitalId || undefined })
      setRosterForm({ employeeId: '', shiftId: '', date: '', wardCategory: '' })
      setNotice(t('Duty assigned'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function createTask(e) {
    e.preventDefault()
    setError(''); setNotice('')
    try {
      await api.post('/hr/tasks', { ...taskForm, hospital: activeHospitalId || undefined })
      setTaskForm({ title: '', description: '', assignedTo: '', priority: 'medium' })
      setNotice(t('Task assigned'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function updateTask(id, body) {
    setError(''); setNotice('')
    try {
      await api.patch(`/hr/tasks/${id}/status`, body)
      setNotice(t('Task updated'))
      await loadData()
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [annResult, setAnnResult] = useState(null)

  async function submitMyPasswordChange(e) {
    e.preventDefault()
    setError(''); setNotice('')
    if (pwForm.newPassword.length < 10) { setError(t('New password must be at least 10 characters')); return }
    if (pwForm.newPassword !== pwForm.confirmPassword) { setError(t('Passwords do not match')); return }
    try {
      const { data } = await api.put('/auth/change-password', { currentPassword: pwForm.currentPassword, newPassword: pwForm.newPassword })
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setNotice(data?.message || t('Password changed. Please sign in again.'))
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  async function sendAnnouncement(e) {
    e.preventDefault()
    setError(''); setNotice(''); setAnnResult(null)
    try {
      const payload = {
        title: annForm.title,
        message: annForm.message,
        priority: annForm.priority || 'normal',
        targetType: annForm.targetType || 'all',
        targetRoles: annForm.targetRole ? [annForm.targetRole] : [],
        channels: {
          inApp: annForm.inApp !== false,
          email: Boolean(annForm.email),
          whatsapp: Boolean(annForm.whatsapp),
        },
        hospital: activeHospitalId || undefined,
      }
      const { data } = await api.post('/hr/announcements', payload)
      setAnnResult(data?.data?.announcement || null)
      setAnnForm({ title: '', message: '', priority: 'normal', targetType: 'all', targetRole: '', inApp: true, email: false, whatsapp: false })
      setNotice(t('Announcement processed'))
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  const tabs = isPersonalMode ? [] : [
    ...(isHrAdmin ? [
      { id: 'overview', label: t('Overview'), icon: UserCheck },
      { id: 'directory', label: t('Employee directory'), icon: Users },
      { id: 'roster', label: t('Duty Roster & Shifts'), icon: Calendar },
      { id: 'attendance', label: t('Attendance'), icon: Clock },
      { id: 'leaves', label: t('Leave Approvals'), icon: CheckCircle2 },
      { id: 'tasks', label: t('Tasks & Announcements'), icon: ClipboardList },
    ] : [{ id: 'my', label: t('My Workspace'), icon: UserCheck }]),
  ]

  const filteredStaff = staff.filter((s) => {
    if (empRoleFilter && s.role !== empRoleFilter) return false
    if (empStatusFilter && (empStatusFilter === 'active' ? !s.isActive : s.isActive)) return false
    const q = empSearch.trim().toLowerCase()
    if (!q) return true
    return [s.name, s.employeeId, s.department?.name, s.email].some((v) => String(v || '').toLowerCase().includes(q))
  })
  const filteredAttendance = attendance.filter((a) => !attStatusFilter || a.status === attStatusFilter)
  const pendingLeavesCount = leaves.filter((l) => l.status === 'pending').length

  return (
    <div className="hd-page ws-shell">
      <div className="ws-header">
        <div>
          <h1>{isPersonalMode ? t('My Workspace') : t('Staff, HR, Attendance & Duty Roster')}</h1>
          <p>{workspace?.profile?.name || user?.name} · {workspace?.profile?.employeeId || user?.employeeId || '—'}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {isSuperAdmin && hospitals.length > 0 && (
            <select aria-label={t('Select hospital')} value={selectedHospitalId} onChange={(e) => setSelectedHospitalId(e.target.value)}>
              {hospitals.map((h) => <option key={h._id || h.id} value={h._id || h.id}>{h.name}</option>)}
            </select>
          )}
          <button type="button" className="btn-secondary" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw size={14} /> {t('Refresh')}
          </button>
        </div>
      </div>

      {tabs.length > 0 && (
        <div className="ws-tabs">
          {tabs.map((item) => {
            const Icon = item.icon
            return (
              <button key={item.id} type="button" className={`ws-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
                <Icon size={14} /> {item.label}
              </button>
            )
          })}
        </div>
      )}

      {error && <div className="error-banner" role="alert">{error}</div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}

      {!isPersonalMode && tab === 'overview' && isHrAdmin && (
        <>
          <div className="ws-kpi-grid">
            <article className="ws-kpi"><small>{t('Active employees')}</small><strong>{staff.filter((s) => s.isActive !== false).length}</strong></article>
            <article className="ws-kpi"><small>{t('Scheduled duties')}</small><strong>{roster.length}</strong></article>
            <article className="ws-kpi"><small>{t('Attendance records')}</small><strong>{attendance.length}</strong></article>
            <article className="ws-kpi"><small>{t('Pending leave requests')}</small><strong>{pendingLeavesCount}</strong></article>
          </div>
          <div className="hd-two-col">
            <div className="ws-panel">
              <h3 style={{ margin: 0 }}>{t('Upcoming Duty Roster')}</h3>
              {roster.length === 0 ? <p className="hd-empty">{t('No duty assignments recorded.')}</p> : (
                <div className="hd-list">
                  {roster.slice(0, 6).map((d) => (
                    <div key={d._id} className="hd-appt-row">
                      <div className="hd-appt-main">
                        <b>{d.employee?.name} · {d.shift?.name}</b>
                        <small>{d.date} · {d.shift?.startTime}–{d.shift?.endTime}</small>
                      </div>
                      <span className="hd-status confirmed">{d.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="ws-panel">
              <h3 style={{ margin: 0 }}>{t('Leave Requests')}</h3>
              {leaves.length === 0 ? <p className="hd-empty">{t('No leave requests found.')}</p> : (
                <div className="hd-list">
                  {leaves.slice(0, 6).map((lv) => (
                    <div key={lv._id} className="hd-appt-row">
                      <div className="hd-appt-main">
                        <b>{lv.employee?.name} · {lv.leaveType}</b>
                        <small>{lv.startDate} → {lv.endDate}</small>
                      </div>
                      <span className={`hd-status ${lv.status === 'approved' ? 'confirmed' : 'pending'}`}>{lv.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {!isPersonalMode && tab === 'directory' && isHrAdmin && (
        <div className="ws-panel">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input type="search" aria-label={t('Search employees')} placeholder={t('Search by name, employee ID, or department')} value={empSearch} onChange={(e) => setEmpSearch(e.target.value)} style={{ flex: '1 1 220px' }} />
            <select aria-label={t('Filter by role')} value={empRoleFilter} onChange={(e) => setEmpRoleFilter(e.target.value)}>
              <option value="">{t('All roles')}</option>
              {[...new Set(staff.map((s) => s.role).filter(Boolean))].map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}
            </select>
            <select aria-label={t('Filter by status')} value={empStatusFilter} onChange={(e) => setEmpStatusFilter(e.target.value)}>
              <option value="">{t('All statuses')}</option>
              <option value="active">{t('Active')}</option>
              <option value="inactive">{t('Suspended')}</option>
            </select>
          </div>
          {filteredStaff.length === 0 ? <p className="hd-empty">{t('No matching employees found.')}</p> : (
            <div className="hd-table-wrap">
              <table className="hd-table">
                <thead><tr><th>{t('Employee')}</th><th>{t('Role')}</th><th>{t('Department')}</th><th>{t('Status')}</th></tr></thead>
                <tbody>
                  {filteredStaff.map((s) => (
                    <tr key={s._id}>
                      <td><b>{s.name}</b><br /><small>{s.employeeId || '—'} · {s.email}</small></td>
                      <td>{String(s.role || '').replace(/_/g, ' ')}</td>
                      <td>{s.department?.name || '—'}</td>
                      <td><span className={`hd-status ${s.isActive !== false ? 'confirmed' : 'pending'}`}>{t(s.isActive !== false ? 'Active' : 'Suspended')}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {(isPersonalMode || tab === 'my') && workspace && (
        <>
          <div className="ws-kpi-grid">
            <article className="ws-kpi"><small>{t('Today attendance')}</small><strong>{workspace.todayAttendance?.status ? workspace.todayAttendance.status : t('Not checked in')}</strong></article>
            <article className="ws-kpi"><small>{t('Upcoming shifts')}</small><strong>{(workspace.duties || []).length}</strong></article>
            <article className="ws-kpi"><small>{t('Assigned tasks')}</small><strong>{(workspace.tasks || []).filter((tk) => tk.status !== 'completed').length}</strong></article>
            <article className="ws-kpi"><small>{t('Leave requests')}</small><strong>{(workspace.leaves || []).length}</strong></article>
          </div>
          <div className="ws-panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            {(() => {
              const todayDuty = (workspace.duties || []).find((d) => d.date === workspace.today)
              const checkedIn = Boolean(workspace.todayAttendance?.checkInAt)
              const checkedOut = Boolean(workspace.todayAttendance?.checkOutAt)
              return (
                <>
                  <div>
                    <span className="ws-eyebrow">{t("Today's duty")} · {workspace.today}</span>
                    <h3 style={{ margin: '2px 0 4px', fontSize: 16 }}>
                      {todayDuty ? `${todayDuty.shift?.name || t('Shift')} (${todayDuty.shift?.startTime}–${todayDuty.shift?.endTime}) · ${todayDuty.department?.name || todayDuty.wardCategory || t('General')}` : t('No shift scheduled today')}
                    </h3>
                    <small className="muted-copy">
                      {checkedOut
                        ? `${t('Shift completed')} (${t('Checked out')})`
                        : checkedIn
                          ? `${t('Currently on duty')} · ${t('Checked in')}`
                          : t('Ready for check-in')}
                    </small>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {!checkedIn && (
                      <button type="button" className="primary-btn" onClick={checkIn}>{t('Check in')}</button>
                    )}
                    {checkedIn && !checkedOut && (
                      <button type="button" className="primary-btn" onClick={checkOut}>{t('Check out')}</button>
                    )}
                    {checkedOut && <span className="hd-status confirmed">{t('Completed')}</span>}
                    <PreviousHistoryButton onClick={() => setHistoryOpen(true)} />
                  </div>
                </>
              )
            })()}
          </div>
          <PushNotificationsControl mode="staff" lang={document.documentElement.lang === 'hi' ? 'hi' : 'en'} />
        </>
      )}

      {(isPersonalMode || tab === 'my') && workspace && (
        <div className="hd-two-col">
          <div className="card-panel" style={{ display: 'grid', gap: '12px' }}>
            <h3 style={{ margin: 0 }}>{t('Today Attendance')} ({workspace.today})</h3>
            {workspace.todayDuty && (
              <div className="hd-appt-row" style={{ background: '#f0fdfa', borderColor: '#99f6e4' }}>
                <div className="hd-appt-main">
                  <b>{t("Today's Assigned Duty")}: {workspace.todayDuty.shift?.name} ({workspace.todayDuty.shift?.startTime}–{workspace.todayDuty.shift?.endTime})</b>
                  <small>{workspace.todayDuty.department?.name || workspace.todayDuty.wardCategory || 'General'}{workspace.todayDuty.taskTitle ? ` · ${workspace.todayDuty.taskTitle}` : ''}</small>
                </div>
                <span className="hd-status confirmed">{workspace.todayDuty.status}</span>
              </div>
            )}
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="primary-btn" onClick={checkIn} disabled={Boolean(workspace.todayAttendance?.checkInAt && !workspace.todayAttendance?.checkOutAt)}>
                {t('Check in')}
              </button>
              <button type="button" className="secondary-btn" onClick={checkOut} disabled={!workspace.todayAttendance?.checkInAt || Boolean(workspace.todayAttendance?.checkOutAt)}>
                {t('Check out')}
              </button>
              {workspace.todayAttendance && (
                <span className="hd-status confirmed">{workspace.todayAttendance.status}</span>
              )}
            </div>

            <h4 style={{ margin: '8px 0 0' }}>{t('My Upcoming Shifts')}</h4>
            {(workspace.duties || []).length === 0 ? <p className="hd-empty">{t('No upcoming shifts scheduled.')}</p> : (
              <div className="hd-list">
                {workspace.duties.map((d) => (
                  <div key={d._id} className="hd-appt-row">
                    <div className="hd-appt-main">
                      <b>{d.date} · {d.shift?.name} ({d.shift?.startTime}–{d.shift?.endTime})</b>
                      <small>{d.department?.name || d.wardCategory || 'General'}</small>
                    </div>
                    <span className={`hd-status ${d.status === 'scheduled' ? 'confirmed' : 'pending'}`}>{d.status}</span>
                  </div>
                ))}
              </div>
            )}

            <h4 style={{ margin: '8px 0 0' }}>{t('My Assigned Tasks')}</h4>
            {(workspace.tasks || []).length === 0 ? <p className="hd-empty">{t('No assigned tasks.')}</p> : (
              <div className="hd-list">
                {workspace.tasks.map((tk) => (
                  <div key={tk._id} className="hd-appt-row">
                    <div className="hd-appt-main">
                      <b>{tk.title}</b>
                      <small>{tk.priority} · {tk.status}</small>
                    </div>
                    {tk.status !== 'completed' && (
                      <button type="button" className="secondary-btn" onClick={() => updateTask(tk._id, { status: 'completed' })}>{t('Complete')}</button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <h4 style={{ margin: '8px 0 0' }}>{t('Personal Attendance History')}</h4>
            {(workspace.attendanceHistory || []).length === 0 ? <p className="hd-empty">{t('No attendance records yet.')}</p> : (
              <div className="hd-list">
                {(workspace.attendanceHistory || []).slice(0, 10).map((att) => (
                  <div key={att._id} className="hd-appt-row">
                    <div className="hd-appt-main">
                      <b>{att.date}</b>
                      <small>
                        {att.checkInAt ? `${t('In')}: ${new Date(att.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '—'}
                        {att.checkOutAt ? ` · ${t('Out')}: ${new Date(att.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                      </small>
                    </div>
                    <span className={`hd-status ${att.status === 'present' ? 'confirmed' : 'pending'}`}>{att.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card-panel" style={{ display: 'grid', gap: '10px' }}>
            <h3 style={{ margin: 0 }}>{t('Request Leave')}</h3>
            <form onSubmit={submitLeave} style={{ display: 'grid', gap: '8px' }}>
              <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })}>
                <option value="casual">{t('Casual leave')}</option>
                <option value="sick">{t('Sick leave')}</option>
                <option value="earned">{t('Earned leave')}</option>
                <option value="emergency">{t('Emergency leave')}</option>
              </select>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <input type="date" required value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} />
                <input type="date" required value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} />
              </div>
              <input required placeholder={t('Reason')} value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} />
              <button type="submit" className="primary-btn">{t('Submit leave request')}</button>
            </form>
            <div className="hd-list">
              {(workspace.leaves || []).map((lv) => (
                <div key={lv._id} className="hd-appt-row">
                  <div className="hd-appt-main">
                    <b>{lv.startDate} → {lv.endDate} ({lv.leaveType})</b>
                    <small>{lv.reason}</small>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <span className={`hd-status ${lv.status === 'approved' ? 'confirmed' : 'pending'}`}>{lv.status}</span>
                    {['pending', 'approved'].includes(lv.status) && (
                      <button type="button" className="secondary-btn" onClick={() => withdrawLeave(lv._id)}>{t('Withdraw')}</button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <h4 style={{ margin: '10px 0 0' }}>{t('Announcements & Personal Notifications')}</h4>
            {((workspace.announcements || []).length === 0 && (workspace.personalNotifications || []).length === 0) ? (
              <p className="hd-empty">{t('No announcements or personal notifications.')}</p>
            ) : (
              <div className="hd-list">
                {(workspace.announcements || []).slice(0, 5).map((ann) => (
                  <div key={ann._id} className="hd-appt-row">
                    <div className="hd-appt-main">
                      <b>{ann.title}</b>
                      <small>{ann.message}</small>
                    </div>
                    <span className="hd-status pending">{ann.priority}</span>
                  </div>
                ))}
                {(workspace.personalNotifications || []).slice(0, 5).map((n) => (
                  <div key={n._id} className="hd-appt-row">
                    <div className="hd-appt-main">
                      <b>{n.title}</b>
                      <small>{n.message}</small>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <PreviousHistoryDrawer
              isOpen={historyOpen}
              onClose={() => setHistoryOpen(false)}
              role="employee"
              customItems={(workspace.previousWorkHistory || []).map((d) => ({
                id: d._id,
                title: `${d.shift?.name || t('Shift')} (${d.date})`,
                subtitle: d.department?.name || d.wardCategory || t('General'),
                status: d.status || 'completed',
                timestamp: d.startAt || d.createdAt || `${d.date}T00:00:00Z`,
              }))}
            />

            {user?.role !== 'hospital_admin' && (
              <>
                <h4 style={{ margin: '10px 0 0' }}>{t('Change Password')}</h4>
                <form onSubmit={submitMyPasswordChange} style={{ display: 'grid', gap: '8px' }}>
                  <input type="password" required placeholder={t('Current password')} value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} />
                  <input type="password" required minLength={10} placeholder={t('New password (min 10 characters)')} value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} />
                  <input type="password" required minLength={10} placeholder={t('Confirm new password')} value={pwForm.confirmPassword} onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })} />
                  <button type="submit" className="secondary-btn">{t('Update password')}</button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'roster' && isHrAdmin && (() => {
        const anchor = new Date(`${rosterAnchorDate}T00:00:00Z`)
        const rosterDates = []
        if (rosterViewMode === 'week') {
          const day = anchor.getUTCDay()
          const diffToMon = (day + 6) % 7
          const start = new Date(anchor)
          start.setUTCDate(start.getUTCDate() - diffToMon)
          for (let i = 0; i < 7; i += 1) {
            const d = new Date(start)
            d.setUTCDate(start.getUTCDate() + i)
            rosterDates.push(d.toISOString().slice(0, 10))
          }
        } else {
          const year = anchor.getUTCFullYear()
          const month = anchor.getUTCMonth()
          const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
          for (let i = 1; i <= daysInMonth; i += 1) {
            rosterDates.push(new Date(Date.UTC(year, month, i)).toISOString().slice(0, 10))
          }
        }
        const shiftDateWindow = (dir) => {
          const d = new Date(`${rosterAnchorDate}T00:00:00Z`)
          if (rosterViewMode === 'week') d.setUTCDate(d.getUTCDate() + dir * 7)
          else d.setUTCMonth(d.getUTCMonth() + dir)
          setRosterAnchorDate(d.toISOString().slice(0, 10))
        }
        const departmentsList = [...new Set(staff.map((s) => s.department?.name).filter(Boolean))]
        const activeStaff = staff.filter((s) => s.isActive !== false && (!rosterDeptFilter || s.department?.name === rosterDeptFilter))
        return (
          <div style={{ display: 'grid', gap: 16 }}>
            <div className="ws-panel" style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0 }}>{t('Visual Duty Roster')}</h3>
                  <small className="muted-copy">
                    {rosterDates[0]} → {rosterDates[rosterDates.length - 1]}
                  </small>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <select aria-label={t('Filter by department')} value={rosterDeptFilter} onChange={(e) => setRosterDeptFilter(e.target.value)}>
                    <option value="">{t('All departments')}</option>
                    {departmentsList.map((dep) => <option key={dep} value={dep}>{dep}</option>)}
                  </select>
                  <button type="button" className={rosterViewMode === 'week' ? 'primary-btn' : 'secondary-btn'} onClick={() => setRosterViewMode('week')}>{t('Weekly')}</button>
                  <button type="button" className={rosterViewMode === 'month' ? 'primary-btn' : 'secondary-btn'} onClick={() => setRosterViewMode('month')}>{t('Monthly')}</button>
                  <button type="button" className="secondary-btn" onClick={() => shiftDateWindow(-1)}>← {t('Previous')}</button>
                  <button type="button" className="secondary-btn" onClick={() => setRosterAnchorDate(new Date().toISOString().slice(0, 10))}>{t('Today')}</button>
                  <button type="button" className="secondary-btn" onClick={() => shiftDateWindow(1)}>{t('Next')} →</button>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="hd-table" style={{ minWidth: rosterViewMode === 'month' ? 1200 : 760 }}>
                  <thead>
                    <tr>
                      <th style={{ position: 'sticky', left: 0, background: '#f8fafc', zIndex: 2, minWidth: 160 }}>{t('Employee')}</th>
                      {rosterDates.map((iso) => {
                        const dt = new Date(`${iso}T00:00:00Z`)
                        return (
                          <th key={iso} style={{ minWidth: 96, textAlign: 'center' }}>
                            <div>{dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}</div>
                            <small style={{ fontWeight: 400, color: '#64748b' }}>{iso.slice(5)}</small>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {activeStaff.length === 0 ? (
                      <tr><td colSpan={rosterDates.length + 1} className="hd-empty">{t('No matching employees found.')}</td></tr>
                    ) : activeStaff.map((emp) => (
                      <tr key={emp._id || emp.id}>
                        <td style={{ position: 'sticky', left: 0, background: '#fff', zIndex: 1 }}>
                          <b>{emp.name}</b>
                          <br />
                          <small style={{ color: '#64748b' }}>{String(emp.role || '').replace(/_/g, ' ')}</small>
                        </td>
                        {rosterDates.map((iso) => {
                          const cellDuties = roster.filter((d) => String(d.employee?._id || d.employee) === String(emp._id || emp.id) && d.date === iso && d.status !== 'cancelled')
                          return (
                            <td key={iso} style={{ textAlign: 'center', verticalAlign: 'top', padding: 6 }}>
                              {cellDuties.length > 0 ? cellDuties.map((d) => (
                                <div key={d._id} style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: 6, padding: '4px 6px', fontSize: 11.5, marginBottom: 4 }}>
                                  <strong style={{ color: '#0f766e' }}>{d.shift?.code || d.shift?.name}</strong>
                                  {d.shift?.crossesMidnight ? ' 🌙' : ''}
                                  <div style={{ color: '#475569' }}>{d.shift?.startTime}–{d.shift?.endTime}</div>
                                </div>
                              )) : (
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  style={{ padding: '2px 6px', fontSize: 11, opacity: 0.7 }}
                                  onClick={() => setRosterForm((prev) => ({ ...prev, employeeId: emp.id || emp._id, date: iso }))}
                                >
                                  +
                                </button>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="hd-two-col">
              <div className="card-panel" style={{ display: 'grid', gap: '12px' }}>
                <h3 style={{ margin: 0 }}>{t('Define Shift')}</h3>
                <form onSubmit={createShift} style={{ display: 'grid', gap: '8px' }}>
                  <input required placeholder={t('Shift name (e.g. Morning)')} value={shiftForm.name} onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} />
                  <input required placeholder={t('Code (e.g. MORN)')} value={shiftForm.code} onChange={(e) => setShiftForm({ ...shiftForm, code: e.target.value })} />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <input type="time" required value={shiftForm.startTime} onChange={(e) => setShiftForm({ ...shiftForm, startTime: e.target.value })} />
                    <input type="time" required value={shiftForm.endTime} onChange={(e) => setShiftForm({ ...shiftForm, endTime: e.target.value })} />
                  </div>
                  <button type="submit" className="primary-btn">{t('Create shift')}</button>
                </form>
              </div>

              <div className="card-panel" style={{ display: 'grid', gap: '12px' }}>
                <h3 style={{ margin: 0 }}>{t('Assign Duty')}</h3>
                <form onSubmit={assignDuty} style={{ display: 'grid', gap: '8px' }}>
                  <select required value={rosterForm.employeeId} onChange={(e) => setRosterForm({ ...rosterForm, employeeId: e.target.value })}>
                    <option value="">{t('Select employee')}</option>
                    {staff.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}
                  </select>
                  <select required value={rosterForm.shiftId} onChange={(e) => setRosterForm({ ...rosterForm, shiftId: e.target.value })}>
                    <option value="">{t('Select shift')}</option>
                    {shifts.map((sh) => <option key={sh._id} value={sh._id}>{sh.name} ({sh.startTime}–{sh.endTime})</option>)}
                  </select>
                  <input type="date" required value={rosterForm.date} onChange={(e) => setRosterForm({ ...rosterForm, date: e.target.value })} />
                  <button type="submit" className="primary-btn">{t('Assign to roster')}</button>
                </form>
              </div>
            </div>
          </div>
        )
      })()}

      {!isPersonalMode && tab === 'attendance' && isHrAdmin && (
        <div className="ws-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0 }}>{t('Employee Attendance Records')}</h3>
            <select aria-label={t('Filter attendance status')} value={attStatusFilter} onChange={(e) => setAttStatusFilter(e.target.value)}>
              <option value="">{t('All statuses')}</option>
              <option value="present">{t('Present')}</option>
              <option value="checked_in">{t('Checked in')}</option>
              <option value="absent">{t('Absent')}</option>
              <option value="on_leave">{t('On leave')}</option>
            </select>
          </div>
          {attCorrectTarget && (
            <form onSubmit={correctAttendance} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: 12, background: '#f8fafc', borderRadius: 8, border: '1px solid #cbd5e1' }}>
              <strong>{attCorrectTarget.employee?.name} ({attCorrectTarget.date})</strong>
              <select value={attCorrectForm.status} onChange={(e) => setAttCorrectForm({ ...attCorrectForm, status: e.target.value })}>
                <option value="present">{t('Present')}</option>
                <option value="late">{t('Late')}</option>
                <option value="absent">{t('Absent')}</option>
                <option value="on_leave">{t('On leave')}</option>
                <option value="incomplete">{t('Incomplete')}</option>
              </select>
              <input required minLength={3} placeholder={t('Correction reason')} value={attCorrectForm.reason} onChange={(e) => setAttCorrectForm({ ...attCorrectForm, reason: e.target.value })} style={{ flex: '1 1 200px' }} />
              <button type="submit" className="primary-btn">{t('Save correction')}</button>
              <button type="button" className="secondary-btn" onClick={() => setAttCorrectTarget(null)}>{t('Cancel')}</button>
            </form>
          )}
          {filteredAttendance.length === 0 ? <p className="hd-empty">{t('No attendance records yet.')}</p> : (
            <div className="hd-list">
              {filteredAttendance.map((a) => (
                <div key={a._id} className="hd-appt-row">
                  <div className="hd-appt-main">
                    <b>{a.employee?.name} ({a.employee?.employeeId || a.employee?.role})</b>
                    <small>{a.date} · {a.checkInAt ? new Date(a.checkInAt).toLocaleTimeString() : '—'} → {a.checkOutAt ? new Date(a.checkOutAt).toLocaleTimeString() : '—'}</small>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span className={`hd-status ${a.status === 'present' ? 'confirmed' : 'pending'}`}>{a.status}</span>
                    <button type="button" className="secondary-btn" style={{ padding: '4px 10px' }} onClick={() => { setAttCorrectTarget(a); setAttCorrectForm({ status: a.status || 'present', reason: '' }) }}>{t('Correct')}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'leaves' && isHrAdmin && (
        <div className="card-panel">
          <h3 style={{ marginTop: 0 }}>{t('Leave Requests')}</h3>
          {leaves.length === 0 ? <p className="hd-empty">{t('No leave requests found.')}</p> : (
            <div className="hd-list">
              {leaves.map((lv) => (
                <div key={lv._id} className="hd-appt-row">
                  <div className="hd-appt-main">
                    <b>{lv.employee?.name} · {lv.startDate} → {lv.endDate}</b>
                    <small>{lv.leaveType} · {lv.reason}{lv.affectedAppointmentsCount ? ` · ${lv.affectedAppointmentsCount} appt(s) impacted` : ''}</small>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <span className={`hd-status ${lv.status === 'approved' ? 'confirmed' : 'pending'}`}>{lv.status}</span>
                    {lv.status === 'pending' && (
                      <>
                        <button type="button" className="primary-btn" style={{ padding: '4px 10px' }} onClick={() => reviewLeave(lv._id, 'approved')}>{t('Approve')}</button>
                        <button type="button" className="secondary-btn" style={{ padding: '4px 10px' }} onClick={() => reviewLeave(lv._id, 'rejected')}>{t('Reject')}</button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'tasks' && isHrAdmin && (
        <div className="hd-two-col">
          <div className="card-panel" style={{ display: 'grid', gap: '10px' }}>
            <h3 style={{ margin: 0 }}>{t('Assign Internal Task')}</h3>
            <form onSubmit={createTask} style={{ display: 'grid', gap: '8px' }}>
              <input required placeholder={t('Task title')} value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} />
              <select value={taskForm.assignedTo} onChange={(e) => setTaskForm({ ...taskForm, assignedTo: e.target.value })}>
                <option value="">{t('Select employee')}</option>
                {staff.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}
              </select>
              <select value={taskForm.priority} onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })}>
                <option value="low">{t('Low')}</option>
                <option value="medium">{t('Medium')}</option>
                <option value="high">{t('High')}</option>
              </select>
              <button type="submit" className="primary-btn">{t('Assign task')}</button>
            </form>
            <div className="hd-list">
              {tasks.map((tk) => (
                <div key={tk._id} className="hd-appt-row">
                  <div className="hd-appt-main">
                    <b>{tk.title}</b>
                    <small>{tk.assignedTo?.name || 'Unassigned'} · {tk.priority} · {tk.status}</small>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card-panel" style={{ display: 'grid', gap: '10px' }}>
            <h3 style={{ margin: 0 }}><Megaphone size={16} /> {t('Hospital Announcement')}</h3>
            <form onSubmit={sendAnnouncement} style={{ display: 'grid', gap: '8px' }}>
              <input required placeholder={t('Announcement title')} value={annForm.title} onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })} />
              <textarea required rows={3} placeholder={t('Operational announcement message (no patient PHI)...')} value={annForm.message} onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })} />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <select value={annForm.priority || 'normal'} onChange={(e) => setAnnForm({ ...annForm, priority: e.target.value })}>
                  <option value="low">{t('Low priority')}</option>
                  <option value="normal">{t('Normal priority')}</option>
                  <option value="high">{t('High priority')}</option>
                  <option value="urgent">{t('Urgent')}</option>
                </select>
                <select value={annForm.targetType || 'all'} onChange={(e) => setAnnForm({ ...annForm, targetType: e.target.value })}>
                  <option value="all">{t('All employees')}</option>
                  <option value="roles">{t('Selected role')}</option>
                </select>
              </div>
              {annForm.targetType === 'roles' && (
                <select value={annForm.targetRole || ''} onChange={(e) => setAnnForm({ ...annForm, targetRole: e.target.value })}>
                  <option value="">{t('Select role')}</option>
                  {['doctor', 'receptionist', 'lab_staff', 'nursing_staff', 'ward_manager', 'pharmacist', 'inventory_manager', 'accountant', 'hr_manager'].map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              )}
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '0.88rem' }}>
                <label><input type="checkbox" checked={annForm.inApp !== false} onChange={(e) => setAnnForm({ ...annForm, inApp: e.target.checked })} /> {t('In-App')}</label>
                <label><input type="checkbox" checked={Boolean(annForm.email)} onChange={(e) => setAnnForm({ ...annForm, email: e.target.checked })} /> {t('Email (Gmail API)')}</label>
                <label><input type="checkbox" checked={Boolean(annForm.whatsapp)} onChange={(e) => setAnnForm({ ...annForm, whatsapp: e.target.checked })} /> {t('WhatsApp (Meta Cloud API)')}</label>
              </div>
              <button type="submit" className="primary-btn">{t('Publish announcement')}</button>
            </form>
            {annResult && (
              <div className="hd-appt-row" style={{ fontSize: '0.84rem' }}>
                <div className="hd-appt-main">
                  <b>{t('Delivery summary')}: {annResult.status} ({annResult.recipientCount} {t('recipients')})</b>
                  <small>
                    In-App: {annResult.deliverySummary?.inApp?.sent || 0} · Email: {annResult.deliverySummary?.email?.sent || 0} sent / {annResult.deliverySummary?.email?.failed || 0} failed
                    {annResult.channels?.whatsapp ? ` · WhatsApp: ${annResult.deliverySummary?.whatsapp?.notConfigured ? 'Not configured (Meta credentials required)' : `${annResult.deliverySummary?.whatsapp?.sent || 0} sent`}` : ''}
                  </small>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

