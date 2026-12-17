import { useState } from 'react'
import {
  BedDouble,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Clock3,
  DollarSign,
  FileCheck2,
  FlaskConical,
  UserPlus,
} from 'lucide-react'
import { useCustomization } from '../../customization/useCustomization'
import { formatCurrency, formatDateTime, formatNumber } from '../../i18n/messages'
import { RoleDashboardContent } from './RoleDashboards'
import { PreviousHistoryButton, PreviousHistoryDrawer } from '../ui/PreviousHistoryPanel'
import './DashboardHome.css'

const DEDICATED_ROLES = new Set([
  'doctor',
  'receptionist',
  'lab_staff',
  'pharmacist',
  'ward_manager',
  'nursing_staff',
  'accountant',
  'inventory_manager',
  'hr_manager',
])

export default function DashboardHome({ user, stats, loading, error, onRetry, onNavigate, language = 'en' }) {
  const { t } = useCustomization()
  const timezone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const [today] = useState(() => formatDateTime(new Date(), language, timezone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))
  const [historyOpen, setHistoryOpen] = useState(false)

  const allowed = (permission) => user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(permission)
  const moduleEnabled = (moduleKey) => !moduleKey || user?.hospital?.modules?.[moduleKey] !== false

  const kpiCards = [
    { key: 'todayAppointments', label: t("Today's appointments"), value: stats?.todayAppointments, icon: CalendarDays, permission: 'appointments:view', moduleKey: 'appointments' },
    { key: 'admittedPatients', label: t('Admitted patients'), value: stats?.admittedPatients, icon: BedDouble, permission: 'admissions:view', moduleKey: 'admissions' },
    { key: 'availableBeds', label: t('Available beds'), value: stats?.availableBeds, icon: BedDouble, permission: 'admissions:view', moduleKey: 'admissions' },
    { key: 'todayRevenue', label: t("Today's verified collections"), value: stats?.todayRevenue, icon: DollarSign, permission: 'accounts:view', moduleKey: 'accounts', money: true },
  ].filter((c) => allowed(c.permission) && moduleEnabled(c.moduleKey))

  const quickActions = [
    { label: t('Register patient'), nav: 'Patients', tab: '', intent: { openCreate: true }, permission: 'patients:create', moduleKey: 'patients', icon: UserPlus },
    { label: t('Book appointment'), nav: 'Appointments', tab: 'Appointments', intent: { openCreate: true }, permission: 'appointments:create', moduleKey: 'appointments', icon: CalendarDays },
    { label: t('Admit patient'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { openCreate: true }, permission: 'admissions:create', moduleKey: 'admissions', icon: BedDouble },
    { label: t('Book medical test'), nav: 'Laboratory', tab: '', intent: { openCreate: true }, permission: 'tests:create', moduleKey: 'tests', icon: FlaskConical },
  ].filter((item) => allowed(item.permission) && moduleEnabled(item.moduleKey))

  const attentionQueues = [
    { key: 'appointments', label: t('Pending appointments'), nav: 'Appointments', tab: 'Appointments', intent: { status: 'pending' }, permission: 'appointments:view', moduleKey: 'appointments', icon: CalendarDays },
    { key: 'admissions', label: t('Pending admissions'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { status: 'requested' }, permission: 'admissions:view', moduleKey: 'admissions', icon: BedDouble },
    { key: 'discharges', label: t('Pending discharges'), nav: 'Admission & Discharge', tab: 'Discharges', intent: {}, permission: 'discharges:view', moduleKey: 'discharges', icon: FileCheck2 },
    { key: 'laboratory', label: t('Pending lab tests'), nav: 'Laboratory', tab: '', intent: {}, permission: 'tests:view', moduleKey: 'tests', icon: FlaskConical },
    { key: 'pharmacy', label: t('Active prescriptions'), nav: 'Pharmacy', tab: 'Prescriptions', intent: {}, permission: 'pharmacy:view', moduleKey: 'pharmacy', icon: ClipboardList },
    { key: 'inventory', label: t('Inventory alerts'), nav: 'Inventory', tab: 'Expiry Alerts', intent: {}, permission: 'inventory:view', moduleKey: 'inventory', icon: Clock3 },
  ].filter((item) => allowed(item.permission) && moduleEnabled(item.moduleKey))

  const todayList = Array.isArray(stats?.todayAppointmentsList) ? stats.todayAppointmentsList : []

  return (
    <div className="hd-page">
      {/* 1. Hospital Overview */}
      <header className="hd-overview-bar">
        <h1>{user?.hospital?.name || t('Hospital overview')}</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="hd-date">{today}</span>
          <PreviousHistoryButton onClick={() => setHistoryOpen(true)} />
        </div>
      </header>

      {error && (
        <div className="dashboard-error" role="alert">
          <span>{t('Unable to load dashboard data.')}</span>
          <button type="button" className="btn-secondary" onClick={onRetry}>{t('Retry')}</button>
        </div>
      )}

      <PreviousHistoryDrawer
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        role={user?.role}
        hospitalId={user?.hospital?._id || user?.hospital?.id}
        onNavigate={onNavigate}
      />

      {(DEDICATED_ROLES.has(user?.role) || (user?.role && !['hospital_admin', 'super_admin'].includes(user.role))) ? (
        <RoleDashboardContent
          user={user}
          stats={stats}
          loading={loading}
          error={error}
          onNavigate={onNavigate}
          language={language}
          t={t}
        />
      ) : (
        <>
          {/* 2. Four Compact KPI Cards */}
      {kpiCards.length > 0 && (
        <section className="hd-kpi-grid" aria-label={t('Key hospital metrics')}>
          {kpiCards.map(({ key, label, value, icon: Icon, money }) => (
            <article className="hd-kpi-card" key={key}>
              <div className="hd-kpi-top">
                <span>{label}</span>
                <span className="hd-kpi-icon"><Icon size={16} /></span>
              </div>
              <div className="hd-kpi-value">
                {loading
                  ? <span className="skeleton" />
                  : (error || value == null)
                    ? '-'
                    : money
                      ? formatCurrency(value, language, 'INR', { maximumFractionDigits: 0 })
                      : formatNumber(value, language)}
              </div>
            </article>
          ))}
        </section>
      )}

      {/* 3. Quick Actions */}
      {quickActions.length > 0 && (
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Quick actions')}</h2>
          </div>
          <div className="hd-quick-grid">
            {quickActions.map(({ label, nav, tab, intent, icon: Icon }) => (
              <button type="button" className="hd-quick-btn" key={label} onClick={() => onNavigate(nav, tab, intent)}>
                <Icon size={17} />
                <span>{label}</span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 4. Two Side-by-Side Panels */}
      <div className="hd-two-col">
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Requires attention')}</h2>
          </div>
          {attentionQueues.length > 0 ? (
            <div className="hd-list">
              {attentionQueues.map(({ key, label, nav, tab, intent, icon: Icon }) => {
                const count = stats?.pendingActions?.[key]
                return (
                  <button type="button" className="hd-row-btn" key={key} onClick={() => onNavigate(nav, tab, intent)}>
                    <span className="hd-row-left">
                      <Icon size={16} />
                      <span>{label}</span>
                    </span>
                    <span className="hd-row-right">
                      <span className="hd-count-pill">
                        {loading ? '...' : (error || count == null) ? '-' : formatNumber(count, language)}
                      </span>
                      <ChevronRight size={15} />
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="hd-empty">{t('No pending queues available for your role.')}</p>
          )}
        </section>

        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t("Today's appointments")}</h2>
            {allowed('appointments:view') && moduleEnabled('appointments') && (
              <button type="button" className="text-link" onClick={() => onNavigate('Appointments', 'Appointments')}>
                {t('View all')} <ChevronRight size={14} />
              </button>
            )}
          </div>
          {loading ? (
            <p className="hd-empty" role="status">{t('Loading...')}</p>
          ) : error ? (
            <p className="hd-empty">{t('Unable to load appointments.')}</p>
          ) : !allowed('appointments:view') || !moduleEnabled('appointments') ? (
            <p className="hd-empty">{t('Appointments are not enabled for your role.')}</p>
          ) : todayList.length > 0 ? (
            <div className="hd-list">
              {todayList.map((appt) => (
                <div className="hd-appt-row" key={appt.appointmentId}>
                  <div className="hd-appt-main">
                    <b>{appt.patientName || appt.patientId}</b>
                    <small>{appt.doctorName || '—'}{appt.departmentName ? ` · ${appt.departmentName}` : ''}</small>
                  </div>
                  <div className="hd-appt-meta">
                    {appt.slotStart && <span className="hd-slot">{appt.slotStart}</span>}
                    <span className={`hd-status ${appt.bookingStatus === 'confirmed' ? 'confirmed' : 'pending'}`}>
                      {appt.checkedIn ? t('Checked in') : appt.bookingStatus === 'confirmed' ? t('Confirmed') : t('Pending')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="hd-empty">{t('No appointments scheduled for today.')}</p>
          )}
        </section>
      </div>
        </>
      )}
    </div>
  )
}

