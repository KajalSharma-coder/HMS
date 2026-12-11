import { useCallback, useEffect, useState } from 'react'
import { Calendar, CheckCircle2, ClipboardList, Clock, Megaphone, RefreshCw, UserCheck } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { translate } from '../../i18n/messages'

const t = (key, values) => translate(document.documentElement.lang, key, values)

export default function HrOperationsPage({ initialTab = 'my' }) {
  const { user, activeHospitalId } = useAuth()
  const perms = user?.permissions || []
  const isHrAdmin = ['super_admin', 'hospital_admin', 'hr_manager'].includes(user?.role || '') || perms.some((p) => ['hr:view', 'shifts:view', 'attendance:view', 'leaves:view'].includes(p))

  const [tab, setTab] = useState(initialTab || (isHrAdmin ? 'roster' : 'my'))
  const [loading, setLoading] = useState(false)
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

  async function sendAnnouncement(e) {
    e.preventDefault()
    setError(''); setNotice('')
    try {
      await api.post('/hr/announcements', { ...annForm, hospital: activeHospitalId || undefined })
      setAnnForm({ title: '', message: '' })
      setNotice(t('Announcement published'))
    } catch (err) { setError(err?.response?.data?.message || err.message) }
  }

  const tabs = [
    { id: 'my', label: t('My Workspace'), icon: UserCheck },
    ...(isHrAdmin ? [
      { id: 'roster', label: t('Duty Roster & Shifts'), icon: Calendar },
      { id: 'attendance', label: t('Attendance'), icon: Clock },
      { id: 'leaves', label: t('Leave Approvals'), icon: CheckCircle2 },
      { id: 'tasks', label: t('Tasks & Announcements'), icon: ClipboardList },
    ] : []),
  ]

  return (
    <div className="hd-page" style={{ display: 'grid', gap: '16px' }}>
      <div className="card-panel" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>{t('Staff, HR, Attendance & Duty Roster')}</h2>
          <p className="muted-copy" style={{ margin: '4px 0 0' }}>{workspace?.profile?.name} · {workspace?.profile?.employeeId || '—'}</p>
        </div>
        <button type="button" className="secondary-btn" onClick={() => void loadData()} disabled={loading}>
          <RefreshCw size={14} /> {t('Refresh')}
        </button>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {tabs.map((item) => {
          const Icon = item.icon
          return (
            <button key={item.id} type="button" className={tab === item.id ? 'primary-btn' : 'secondary-btn'} onClick={() => setTab(item.id)}>
              <Icon size={14} /> {item.label}
            </button>
          )
        })}
      </div>

      {error && <div className="error-banner" role="alert">{error}</div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}

      {tab === 'my' && workspace && (
        <div className="hd-two-col">
          <div className="card-panel" style={{ display: 'grid', gap: '12px' }}>
            <h3 style={{ margin: 0 }}>{t('Today Attendance')} ({workspace.today})</h3>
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
          </div>
        </div>
      )}

      {tab === 'roster' && isHrAdmin && (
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

            <h3 style={{ margin: '8px 0 0' }}>{t('Assign Duty')}</h3>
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

          <div className="card-panel">
            <h3 style={{ marginTop: 0 }}>{t('Duty Roster')}</h3>
            {roster.length === 0 ? <p className="hd-empty">{t('No duty assignments recorded.')}</p> : (
              <div className="hd-list">
                {roster.map((d) => (
                  <div key={d._id} className="hd-appt-row">
                    <div className="hd-appt-main">
                      <b>{d.employee?.name} · {d.shift?.name}</b>
                      <small>{d.date} · {d.shift?.startTime}–{d.shift?.endTime} · {d.department?.name || d.wardCategory || 'General'}</small>
                    </div>
                    <span className={`hd-status ${d.status === 'scheduled' ? 'confirmed' : 'pending'}`}>{d.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'attendance' && isHrAdmin && (
        <div className="card-panel">
          <h3 style={{ marginTop: 0 }}>{t('Employee Attendance Records')}</h3>
          {attendance.length === 0 ? <p className="hd-empty">{t('No attendance records yet.')}</p> : (
            <div className="hd-list">
              {attendance.map((a) => (
                <div key={a._id} className="hd-appt-row">
                  <div className="hd-appt-main">
                    <b>{a.employee?.name} ({a.employee?.employeeId || a.employee?.role})</b>
                    <small>{a.date} · {a.checkInAt ? new Date(a.checkInAt).toLocaleTimeString() : '—'} → {a.checkOutAt ? new Date(a.checkOutAt).toLocaleTimeString() : '—'}</small>
                  </div>
                  <span className={`hd-status ${a.status === 'present' ? 'confirmed' : 'pending'}`}>{a.status}</span>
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
              <button type="submit" className="primary-btn">{t('Publish announcement')}</button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

