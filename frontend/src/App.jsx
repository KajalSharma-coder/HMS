import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import {
  Activity, Bell, Building2, CalendarDays, ChevronLeft, ChevronRight,
  Clock3, DollarSign, LayoutDashboard, LogOut, Menu, Settings,
  ShieldCheck, Stethoscope, Users, X, QrCode, ClipboardList,
  BedDouble, FileCheck2, WalletCards, ReceiptText, Pill, ScrollText,
  UserPlus, Languages, Plus,
} from 'lucide-react'
import toast, { Toaster } from 'react-hot-toast'
import { AuthProvider } from './contexts/AuthContext'
import { useAuth } from './hooks/useAuth'
import { dashboardService } from './services/dashboard.service'
import { hospitalService } from './services/hospital.service'
import { authService } from './services/auth.service'
import api from './services/api'
import { CustomizationProvider } from './customization/CustomizationContext'
import { useCustomization } from './customization/useCustomization'
import { formatDate, formatDateTime, formatNumber, formatCurrency, formatPercent } from './i18n/messages'
import './App.css'
import './customization/customization.css'

const HospitalQrDialog = lazy(() => import('./components/admin/HospitalQrDialog'))
const Phase4AdminPage = lazy(() => import('./components/admin/Phase4AdminPage'))
const AccountsPage = lazy(() => import('./components/admin/AccountsPage'))
const PaymentSettingsPage = lazy(() => import('./components/admin/PaymentSettingsPage'))
const NotificationManagement = lazy(() => import('./components/admin/NotificationManagement'))
const OperationsPage = lazy(() => import('./components/admin/OperationsPage'))
const HospitalsPage = lazy(() => import('./components/admin/HospitalsPage'))
const DirectoryPage = lazy(() => import('./components/admin/DirectoryPage'))
const RoleManagementPage = lazy(() => import('./components/admin/RoleManagementPage'))
const AppointmentsPage = lazy(() => import('./components/admin/AppointmentsPage'))
const PatientPortal = lazy(() => import('./components/PatientPortal'))
const CustomizationPage = lazy(() => import('./components/admin/CustomizationPage'))
const BrandingPage = lazy(() => import('./components/admin/BrandingPage'))

const YEAR = new Date().getFullYear()

const SUPER_ADMIN_NAV = [
  { id: 'Overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'Hospitals', label: 'Hospitals', icon: Building2 },
  { id: 'Administrators', label: 'Administrators', icon: Users },
  { id: 'Audit & Activity', label: 'Audit & Activity', icon: ScrollText },
  { id: 'Settings', label: 'Settings', icon: Settings },
]

const HOSPITAL_NAV = [
  { id: 'Dashboard', label: 'Dashboard', icon: LayoutDashboard, permissions: ['dashboard:view'] },
  { id: 'Patients', label: 'Patients', icon: Users, permissions: ['patients:view'], moduleKey: 'patients' },
  {
    id: 'Appointments',
    label: 'Appointments',
    icon: CalendarDays,
    permissions: ['appointments:view', 'revisits:view'],
    tabs: [
      { id: 'Appointments', label: 'Appointments', permission: 'appointments:view', moduleKey: 'appointments' },
      { id: 'Revisits', label: 'Revisits', permission: 'revisits:view', moduleKey: 'revisits' },
    ],
  },
  {
    id: 'Doctors & Staff',
    label: 'Doctors & Staff',
    icon: Stethoscope,
    permissions: ['doctors:view', 'users:view', 'departments:view', 'roles:view'],
    tabs: [
      { id: 'Doctors', label: 'Doctors', permission: 'doctors:view', moduleKey: 'doctors' },
      { id: 'Staff', label: 'Staff', permission: 'users:view', moduleKey: 'staff' },
      { id: 'Departments', label: 'Departments', permission: 'departments:view', moduleKey: 'departments' },
      { id: 'Roles & Permissions', label: 'Roles & Permissions', permission: 'roles:view' },
    ],
  },
  { id: 'Laboratory', label: 'Laboratory', icon: ClipboardList, permissions: ['tests:view'], moduleKey: 'tests' },
  {
    id: 'Admission & Discharge',
    label: 'Admission & Discharge',
    icon: BedDouble,
    permissions: ['admissions:view', 'discharges:view'],
    tabs: [
      { id: 'Admissions', label: 'Admissions', permission: 'admissions:view', moduleKey: 'admissions' },
      { id: 'Discharges', label: 'Discharges', permission: 'discharges:view', moduleKey: 'discharges' },
    ],
  },
  {
    id: 'Pharmacy & Inventory',
    label: 'Pharmacy & Inventory',
    icon: Pill,
    permissions: ['pharmacy:view', 'inventory:view', 'purchase:view'],
    tabs: [
      { id: 'Pharmacy', label: 'Pharmacy', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Medicine Directory', label: 'Medicine Directory', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Dispensing', label: 'Dispensing', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Inventory', label: 'Inventory', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'General Inventory', label: 'General Inventory', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'Warehouses', label: 'Warehouses', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'Suppliers', label: 'Suppliers', permission: 'purchase:view', moduleKey: 'inventory' },
      { id: 'Purchase Orders', label: 'Purchase Orders', permission: 'purchase:view', moduleKey: 'inventory' },
      { id: 'Stock Transfers', label: 'Stock Transfers', permission: 'inventory:view', moduleKey: 'inventory' },
    ],
  },
  {
    id: 'Accounts',
    label: 'Accounts',
    icon: WalletCards,
    permissions: ['accounts:view', 'reports:view', 'analytics:view'],
    tabs: [
      { id: 'Accounts Dashboard', label: 'Accounts Dashboard', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Transactions', label: 'Transactions', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Invoices', label: 'Invoices', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Refund Management', label: 'Refund Management', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Accounting Ledger', label: 'Accounting Ledger', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Financial Reports', label: 'Financial Reports', permission: 'reports:view', moduleKey: 'reports' },
      { id: 'Hospital Analytics', label: 'Hospital Analytics', permission: 'analytics:view', moduleKey: 'reports' },
    ],
  },
  {
    id: 'Settings',
    label: 'Settings',
    icon: Settings,
    permissions: ['settings:view', 'settings:edit', 'accounts:manage', 'notifications:view', 'notifications:manage', 'audit:view'],
    tabs: [
      { id: 'Appearance', label: 'Appearance & language', permission: 'settings:view', adminOnly: true },
      { id: 'Hospital Branding', label: 'Hospital Branding', permission: 'settings:edit', hospitalAdminOnly: true },
      { id: 'Payment Settings', label: 'Payment Settings', permission: 'accounts:manage', moduleKey: 'accounts' },
      { id: 'Notifications', label: 'Notifications', permission: 'notifications:view', moduleKey: 'notifications' },
      { id: 'Notification Templates', label: 'Notification Templates', permission: 'notifications:manage', moduleKey: 'notifications' },
      { id: 'Notification Settings', label: 'Notification Settings', permission: 'notifications:manage', moduleKey: 'notifications' },
      { id: 'Audit Logs', label: 'Audit Logs', permission: 'audit:view', moduleKey: 'audit' },
    ],
  },
]

function hasPerm(user, permission) {
  if (!permission) return true
  if (user?.role === 'super_admin') return true
  return Boolean(user?.permissions?.includes('*') || user?.permissions?.includes(permission))
}

function isModuleEnabled(user, moduleKey) {
  if (!moduleKey || user?.role === 'super_admin') return true
  return user?.hospital?.modules?.[moduleKey] !== false
}

function Login() {
  const { login, isAuthenticated } = useAuth()
  const { t } = useCustomization()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [dbUnavailable, setDbUnavailable] = useState('')

  if (isAuthenticated) return <Navigate to="/dashboard" replace />

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setDbUnavailable('')
    try {
      await login({ email, password })
      toast.success(t('Welcome back'), { id: 'login-success' })
      navigate('/dashboard')
    } catch (error) {
      const msg = error.response?.data?.message || error.message || 'Unable to sign in. Check your details and try again.'
      if (error.response?.status === 503) setDbUnavailable(msg)
      toast.error(msg, { id: 'login-error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-shell">
      <section className="login-art">
        <Brand />
        <div className="art-copy">
          <span className="eyebrow">SMART HOSPITAL MANAGEMENT</span>
          <h1>Care that connects.<br /><em>Management that works.</em></h1>
          <p>A calmer, clearer way to manage the moving parts of modern healthcare.</p>
          <div className="art-points"><span><ShieldCheck size={17} /> Secure by design</span><span><Activity size={17} /> Built for care teams</span></div>
        </div>
        <div className="art-footer">A better day for every patient and every team.</div>
        <div className="art-orb orb-one" /><div className="art-orb orb-two" />
      </section>
      <section className="login-panel">
        <div className="mobile-brand"><Brand /></div>
        <form className="login-form" onSubmit={submit}>
          <div className="welcome-mark"><Activity size={22} /></div>
          <span className="eyebrow">ADMIN PORTAL</span>
          <h2>{t('Welcome back')}</h2>
          <p className="muted">{t('Sign in to continue to your workspace.')}</p>
          <label>{t('Email address')}<input type="email" autoComplete="username" placeholder="you@hospital.com" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>{t('Password')}<input type="password" autoComplete="current-password" placeholder="Enter your password" required value={password} onChange={(event) => { setPassword(event.target.value); if (dbUnavailable) setDbUnavailable('') }} /></label>
          {dbUnavailable && <p className="field-error" role="alert" style={{ marginBottom: 10 }}>{dbUnavailable}</p>}
          <button className="primary-btn" disabled={busy || Boolean(dbUnavailable)}>{busy ? t('Signing in...') : t('Sign in')}<ChevronRight size={17} /></button>
          <div className="secure-note"><ShieldCheck size={15} /> Your account is protected with secure authentication</div>
        </form>
        <footer className="login-legal">Copyright {YEAR} Careflow <span>|</span> Privacy <span>|</span> Help center</footer>
      </section>
    </main>
  )
}

function Brand() {
  return <div className="brand"><span className="brand-icon"><Activity size={20} /></span><span>care<span className="brand-light">flow</span></span></div>
}

function Dashboard() {
  const { user, logout } = useAuth()
  const { config, setLanguage, t } = useCustomization()
  const isSuperAdmin = user?.role === 'super_admin'

  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [statsError, setStatsError] = useState(false)
  const [statsReload, setStatsReload] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [activeNav, setActiveNav] = useState(isSuperAdmin ? 'Overview' : 'Dashboard')
  const [activeTab, setActiveTab] = useState('')
  const [selectedDepartment, setSelectedDepartment] = useState('')
  const [qrOpen, setQrOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [inboxItems, setInboxItems] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [pwSaving, setPwSaving] = useState(false)

  async function submitForcedPasswordChange(event) {
    event.preventDefault()
    if (pwForm.newPassword.length < 10) { toast.error(t('New password must be at least 10 characters')); return }
    if (pwForm.newPassword !== pwForm.confirmPassword) { toast.error(t('Passwords do not match')); return }
    setPwSaving(true)
    try {
      await authService.changePassword({ currentPassword: pwForm.currentPassword, newPassword: pwForm.newPassword })
      toast.success(t('Password updated. Please sign in with your new password.'))
      await logout()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not update password'))
    } finally {
      setPwSaving(false)
    }
  }

  const loadInbox = () => {
    if (isSuperAdmin) return
    api.get('/notifications/inbox')
      .then(({ data }) => {
        setInboxItems(data.data?.notifications || [])
        setUnreadCount(data.data?.unreadCount || 0)
      })
      .catch(() => {})
  }

  useEffect(() => {
    if (isSuperAdmin) return undefined
    loadInbox()
    const timer = setInterval(loadInbox, 30000)
    return () => clearInterval(timer)
  }, [isSuperAdmin])

  async function openInboxItem(item) {
    setInboxOpen(false)
    if (!item.read) {
      try {
        await api.patch(`/notifications/inbox/${item._id}/read`)
        setInboxItems((rows) => rows.map((r) => (r._id === item._id ? { ...r, read: true } : r)))
        setUnreadCount((c) => Math.max(0, c - 1))
      } catch {}
    }
    if (item.targetNav) navigateTo(item.targetNav, item.targetTab || '')
  }

  async function markAllInboxRead() {
    try {
      await api.patch('/notifications/inbox/read-all')
      setInboxItems((rows) => rows.map((r) => ({ ...r, read: true })))
      setUnreadCount(0)
    } catch {}
  }

  const navItems = useMemo(() => {
    if (isSuperAdmin) return SUPER_ADMIN_NAV
    return HOSPITAL_NAV.map((item) => {
      if (!item.tabs) {
        const visible = item.permissions.some((p) => hasPerm(user, p)) && isModuleEnabled(user, item.moduleKey)
        return visible ? item : null
      }
      const allowedTabs = item.tabs.filter((tab) => {
        if (tab.adminOnly && !['super_admin', 'hospital_admin'].includes(user?.role)) return false
        if (tab.hospitalAdminOnly && user?.role !== 'hospital_admin') return false
        return hasPerm(user, tab.permission) && isModuleEnabled(user, tab.moduleKey)
      })
      if (!allowedTabs.length) return null
      return { ...item, tabs: allowedTabs }
    }).filter(Boolean)
  }, [isSuperAdmin, user])

  const currentNavItem = useMemo(
    () => navItems.find((item) => item.id === activeNav) || navItems[0],
    [navItems, activeNav]
  )

  const currentTabId = useMemo(() => {
    if (!currentNavItem?.tabs?.length) return currentNavItem?.id || ''
    if (currentNavItem.tabs.some((tab) => tab.id === activeTab)) return activeTab
    return currentNavItem.tabs[0].id
  }, [currentNavItem, activeTab])

  useEffect(() => {
    if (!navItems.some((item) => item.id === activeNav) && navItems.length) {
      setActiveNav(navItems[0].id)
    }
  }, [activeNav, navItems])

  useEffect(() => {
    if (isSuperAdmin) {
      setLoading(false)
      return undefined
    }
    let activeRequest = true
    setLoading(true)
    dashboardService.getStats()
      .then(({ data }) => { if (activeRequest) { setStats(data.data); setStatsError(false) } })
      .catch(() => { if (activeRequest) { setStats(null); setStatsError(true) } })
      .finally(() => { if (activeRequest) setLoading(false) })
    return () => { activeRequest = false }
  }, [isSuperAdmin, statsReload])

  async function signOut() {
    await logout()
    toast.success(t('Signed out'))
  }

  function navigateTo(navId, tabId = '') {
    setActiveNav(navId)
    setActiveTab(tabId)
    setMobile(false)
  }

  function renderContent() {
    if (isSuperAdmin) {
      if (currentNavItem?.id === 'Overview') {
        return <SuperAdminOverview language={config.language} onOpenHospitals={() => navigateTo('Hospitals')} />
      }
      if (currentNavItem?.id === 'Hospitals') return <HospitalsPage />
      if (currentNavItem?.id === 'Administrators') return <HospitalsPage initialFocus="administrators" />
      if (currentNavItem?.id === 'Audit & Activity') return <OperationsPage view="Audit Logs" />
      if (currentNavItem?.id === 'Settings') return <CustomizationPage user={user} />
      return null
    }

    const view = currentTabId
    if (currentNavItem?.id === 'Dashboard') {
      return (
        <DashboardHome
          user={user}
          stats={stats}
          loading={loading}
          error={statsError}
          onRetry={() => setStatsReload((v) => v + 1)}
          onNavigate={navigateTo}
          language={config.language}
        />
      )
    }
    if (currentNavItem?.id === 'Patients') {
      return <DirectoryPage key="patients" module="patients" />
    }
    if (view === 'Appointments') return <AppointmentsPage />
    if (view === 'Revisits') return <Phase4AdminPage module="revisits" />
    if (view === 'Doctors') {
      return (
        <DirectoryPage
          key={`Doctors-${selectedDepartment}`}
          module="doctors"
          initialDepartment={selectedDepartment}
        />
      )
    }
    if (view === 'Staff') {
      return (
        <DirectoryPage
          key={`Staff-${selectedDepartment}`}
          module="staff"
          initialDepartment={selectedDepartment}
        />
      )
    }
    if (view === 'Departments') {
      return (
        <DirectoryPage
          key="departments"
          module="departments"
          onViewDoctors={(id) => { setSelectedDepartment(id); navigateTo('Doctors & Staff', 'Doctors') }}
          onViewStaff={(id) => { setSelectedDepartment(id); navigateTo('Doctors & Staff', 'Staff') }}
        />
      )
    }
    if (view === 'Roles & Permissions') return <RoleManagementPage />
    if (currentNavItem?.id === 'Laboratory') return <Phase4AdminPage module="tests" />
    if (view === 'Admissions') return <Phase4AdminPage module="admissions" />
    if (view === 'Discharges') return <Phase4AdminPage module="discharges" />

    if (['Pharmacy', 'Medicine Directory', 'Dispensing', 'Suppliers', 'Purchase Orders', 'Warehouses', 'Inventory', 'General Inventory', 'Stock Transfers', 'Financial Reports', 'Hospital Analytics', 'Audit Logs'].includes(view)) {
      return <OperationsPage view={view} />
    }
    if (['Accounts Dashboard', 'Transactions', 'Invoices', 'Refund Management', 'Accounting Ledger'].includes(view)) {
      return (
        <AccountsPage
          user={user}
          view={{
            'Accounts Dashboard': 'dashboard',
            Transactions: 'transactions',
            Invoices: 'invoices',
            'Refund Management': 'refunds',
            'Accounting Ledger': 'ledger',
          }[view]}
        />
      )
    }
    if (view === 'Appearance') return <CustomizationPage user={user} />
    if (view === 'Hospital Branding') return <BrandingPage user={user} />
    if (view === 'Payment Settings') return <PaymentSettingsPage user={user} />
    if (['Notifications', 'Notification Templates', 'Notification Settings'].includes(view)) {
      return (
        <NotificationManagement
          user={user}
          view={{
            Notifications: 'dashboard',
            'Notification Templates': 'templates',
            'Notification Settings': 'settings',
          }[view]}
        />
      )
    }
    return null
  }

  return (
    <div className={`dashboard ${collapsed ? 'is-collapsed' : ''} layout-${config.layout}`}>
      <aside className={`sidebar ${mobile ? 'mobile-open' : ''}`}>
        <div className="side-brand">
          <Brand />
          <button className="mobile-close" onClick={() => setMobile(false)} aria-label="Close navigation"><X size={18} /></button>
        </div>
        <div className="workspace">
          <span className="hospital-avatar">{(user?.hospital?.name || (isSuperAdmin ? 'P' : 'H'))[0]}</span>
          <span className="workspace-name">
            {user?.hospital?.name || (isSuperAdmin ? t('Platform workspace') : t('Hospital workspace'))}
            <small>{isSuperAdmin ? t('Super Admin') : t('Hospital administration')}</small>
          </span>
        </div>
        <div className="nav-caption">{isSuperAdmin ? 'PLATFORM' : 'WORKSPACE'}</div>
        <nav aria-label={t('Primary navigation')}>
          {navItems.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => navigateTo(id)}
              className={`nav-item ${currentNavItem?.id === id ? 'selected' : ''}`}
            >
              <Icon size={18} />
              <span>{t(label)}</span>
              {!isSuperAdmin && id === 'Appointments' && stats?.todayAppointments > 0 && (
                <small className="nav-count">{stats.todayAppointments}</small>
              )}
            </button>
          ))}
        </nav>
        <div className="side-bottom">
          <button className="profile" onClick={signOut} title={t('Sign out')}>
            <span className="profile-avatar">{user?.name?.[0] || 'A'}</span>
            <span className="profile-text">
              {user?.name || 'Administrator'}
              <small>{isSuperAdmin ? 'Super Admin' : user?.jobTitle || 'Administrator'}</small>
            </span>
            <LogOut size={16} />
          </button>
        </div>
        <button className="collapse-btn" onClick={() => setCollapsed(!collapsed)} aria-label="Collapse sidebar">
          {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
        </button>
      </aside>
      {mobile && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobile(false)} />}
      <main className="main-panel">
        <header className="topbar">
          <div className="top-left">
            <button className="mobile-menu icon-btn" onClick={() => setMobile(true)} aria-label="Open navigation">
              <Menu size={20} />
            </button>
            <span className="breadcrumb">
              <span>{user?.hospital?.name || t('Platform')}</span>
              <ChevronRight size={14} />
              <b>{t(currentNavItem?.label || 'Dashboard')}</b>
            </span>
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="btn-secondary lang-switch-btn"
              onClick={() => setLanguage(config.language === 'en' ? 'hi' : 'en')}
              aria-label={t('Language')}
            >
              <Languages size={15} />
              <span>{config.language === 'en' ? 'हिन्दी' : 'English'}</span>
            </button>
            {user?.role === 'hospital_admin' && (
              <button className="btn-secondary qr-top-action" onClick={() => setQrOpen(true)}>
                <QrCode size={15} /> {t('Patient QR')}
              </button>
            )}
            {!isSuperAdmin && (
              <div className="inbox-wrap">
                <button
                  type="button"
                  className="btn-secondary inbox-bell-btn"
                  aria-label={t('Notifications')}
                  onClick={() => { setInboxOpen((o) => !o); loadInbox() }}
                >
                  <Bell size={15} />
                  {unreadCount > 0 && <span className="inbox-badge">{unreadCount}</span>}
                </button>
                {inboxOpen && (
                  <div className="inbox-popover" role="dialog" aria-label={t('Notifications')}>
                    <div className="inbox-popover-head">
                      <strong>{t('Notifications')}</strong>
                      {unreadCount > 0 && (
                        <button type="button" className="text-link" onClick={markAllInboxRead}>
                          {t('Mark all read')}
                        </button>
                      )}
                    </div>
                    {inboxItems.length ? (
                      <div className="inbox-list">
                        {inboxItems.map((item) => (
                          <button
                            type="button"
                            key={item._id}
                            className={`inbox-item ${item.read ? 'is-read' : 'is-unread'}`}
                            onClick={() => openInboxItem(item)}
                          >
                            <strong>{item.title}</strong>
                            <span>{item.message}</span>
                            <small>{item.serviceStatus} · {item.paymentStatus} · {item.nextAction}</small>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="inbox-empty">{t('No notifications yet.')}</p>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="top-divider" />
            <button className="top-user" onClick={signOut} title={t('Sign out')}>
              <span className="profile-avatar">{user?.name?.[0] || 'A'}</span>
              <span>{user?.name?.split(' ')[0] || 'Admin'}</span>
              <LogOut size={14} />
            </button>
          </div>
        </header>
        {currentNavItem?.tabs?.length > 1 && (
          <div className="subnav-bar" role="tablist" aria-label={t(currentNavItem.label)}>
            {currentNavItem.tabs.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={currentTabId === tab.id}
                className={`subnav-tab ${currentTabId === tab.id ? 'is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {t(tab.label)}
              </button>
            ))}
          </div>
        )}
        <div className="page-content">
          <Suspense fallback={<div className="chart-empty" role="status">{t('Loading workspace…')}</div>}>
            {renderContent()}
          </Suspense>
        </div>
      </main>
      {qrOpen && user?.hospital?.id && (
        <Suspense fallback={<div role="status">Loading QR code...</div>}>
          <HospitalQrDialog hospitalId={user.hospital.id} onClose={() => setQrOpen(false)} />
        </Suspense>
      )}
      {user?.mustChangePassword && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="force-pw-title">
          <div className="modal-panel modal-sm">
            <div className="modal-head"><h3 id="force-pw-title">{t('Update temporary password')}</h3></div>
            <div className="modal-body">
              <p className="form-note">{t('Your account was issued a temporary password. Set a new password (minimum 10 characters) to continue.')}</p>
              <form id="force-pw-form" className="directory-form" onSubmit={submitForcedPasswordChange}>
                <label>{t('Current temporary password')}<input type="password" required autoComplete="current-password" value={pwForm.currentPassword} onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })} /></label>
                <label>{t('New password')}<input type="password" required minLength={10} autoComplete="new-password" value={pwForm.newPassword} onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })} /></label>
                <label>{t('Confirm new password')}<input type="password" required minLength={10} autoComplete="new-password" value={pwForm.confirmPassword} onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })} /></label>
              </form>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn-secondary" onClick={signOut}>{t('Sign out')}</button>
              <button type="submit" form="force-pw-form" className="primary-btn" disabled={pwSaving}>{pwSaving ? t('Saving...') : t('Update password')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SuperAdminOverview({ language = 'en', onOpenHospitals }) {
  const { t } = useCustomization()
  const [overview, setOverview] = useState(null)
  const [hospitals, setHospitals] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [statsRes, hospitalsRes] = await Promise.all([
        hospitalService.getPlatformOverview(),
        hospitalService.getHospitals({ limit: 8 }),
      ])
      setOverview(statsRes.data.data)
      setHospitals(hospitalsRes.data.data.hospitals || [])
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load platform data')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  const cards = [
    { label: t('Total hospitals'), value: overview?.hospitals, icon: Building2, tone: 'teal' },
    { label: t('Active hospitals'), value: overview?.activeHospitals, icon: ShieldCheck, tone: 'green' },
    { label: t('Suspended hospitals'), value: overview?.suspendedHospitals, icon: Clock3, tone: 'amber' },
    { label: t('Hospital administrators'), value: overview?.administrators, icon: Users, tone: 'blue' },
  ]

  return (
    <div className="hospitals-page">
      <div className="hospitals-heading">
        <div>
          <div className="date-line"><span className="status-dot" /> {t('SYSTEM ADMINISTRATION')}</div>
          <h1>{t('Platform overview')}</h1>
          <p>{t('Monitor tenant hospitals and platform administrators.')}</p>
        </div>
        <button className="primary-btn create-hospital-btn" onClick={onOpenHospitals}>
          <Plus size={16} /> {t('Manage hospitals')}
        </button>
      </div>
      {error && (
        <div className="dashboard-error" role="alert">
          <span>{t(error)}</span>
          <button className="btn-secondary" onClick={load}>{t('Retry')}</button>
        </div>
      )}
      <section className="stats-grid">
        {cards.map(({ label, value, icon: Icon, tone }) => (
          <article className="stat-card" key={label}>
            <div className="stat-top">
              <span>{label}</span>
              <span className={`stat-icon ${tone}`}><Icon size={18} /></span>
            </div>
            <div className="stat-number">
              {loading ? <span className="skeleton" /> : value == null ? '-' : formatNumber(value, language)}
            </div>
          </article>
        ))}
      </section>
      <section className="panel hospitals-table-panel">
        <div className="hospital-list-header">
          <div>
            <h3>{t('Recent hospitals')}</h3>
            <p>{t('Hospital accounts and current access status')}</p>
          </div>
          <button className="text-link" onClick={onOpenHospitals}>
            {t('View all hospitals')} <ChevronRight size={15} />
          </button>
        </div>
        {loading ? (
          <div className="hospital-loading" role="status"><span className="skeleton" /><span className="skeleton" /></div>
        ) : hospitals.length === 0 ? (
          <div className="hospital-empty">
            <b>{t('No hospitals yet')}</b>
            <p>{t('Create the first hospital workspace to get started.')}</p>
            <button className="primary-btn create-hospital-btn" onClick={onOpenHospitals}>{t('Add hospital')}</button>
          </div>
        ) : (
          <div className="hospital-table-wrap">
            <table className="hospital-table">
              <thead>
                <tr>
                  <th>{t('Hospital')}</th>
                  <th>{t('Code')}</th>
                  <th>{t('Location')}</th>
                  <th>{t('Created')}</th>
                  <th>{t('Status')}</th>
                </tr>
              </thead>
              <tbody>
                {hospitals.map((h) => (
                  <tr key={h._id}>
                    <td><b>{h.name}</b></td>
                    <td>{h.code}</td>
                    <td>{h.address || h.email || t('Not provided')}</td>
                    <td>{formatDate(h.createdAt, language, { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                    <td>
                      <span className={`hospital-status ${h.isActive ? 'active' : 'inactive'}`}>
                        <i />{t(h.isActive ? 'Active' : 'Inactive')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function DashboardHome({ user, stats, loading, error, onRetry, onNavigate, language = 'en' }) {
  const { t } = useCustomization()
  const timezone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const [today] = useState(() => formatDateTime(new Date(), language, timezone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))
  const allowed = (permission) => user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(permission)

  const candidateCards = [
    { label: t("Today's appointments"), value: stats?.todayAppointments, icon: CalendarDays, tone: 'violet', delta: t('Scheduled for today'), permission: 'appointments:view' },
    { label: t('Admitted patients'), value: stats?.admittedPatients, icon: BedDouble, tone: 'blue', delta: t('Currently admitted'), permission: 'admissions:view' },
    { label: t('Available beds'), value: stats?.availableBeds, icon: BedDouble, tone: 'teal', delta: t('Ready for allocation'), permission: 'admissions:view' },
    { label: t("Today's verified collections"), value: stats?.todayRevenue, icon: DollarSign, tone: 'green', delta: t('Captured payments only'), permission: 'accounts:view', money: true },
    { label: t('Pending test reports'), value: stats?.pendingTestReports, icon: ClipboardList, tone: 'amber', delta: t('Awaiting verification'), permission: 'tests:view' },
    { label: t('Total patients'), value: stats?.totalPatients, icon: Users, tone: 'blue', delta: t('Registered patient profiles'), permission: 'patients:view' },
    { label: t('Active doctors'), value: stats?.activeDoctors, icon: Stethoscope, tone: 'teal', delta: t('Active doctor profiles'), permission: 'doctors:view' },
  ].filter((card) => !card.permission || allowed(card.permission)).slice(0, 4)

  const quickActions = [
    { label: t('Register patient'), nav: 'Patients', permission: 'patients:create', icon: UserPlus },
    { label: t('Book appointment'), nav: 'Appointments', tab: 'Appointments', permission: 'appointments:create', icon: CalendarDays },
    { label: t('Admit patient'), nav: 'Admission & Discharge', tab: 'Admissions', permission: 'admissions:create', icon: BedDouble },
    { label: t('Book laboratory test'), nav: 'Laboratory', permission: 'tests:create', icon: ClipboardList },
  ].filter((item) => allowed(item.permission))

  const name = user?.name?.split(' ')[0] || 'there'

  return (
    <>
      <div className="welcome-row">
        <div>
          <div className="date-line"><span className="status-dot" /> {t('Hospital overview')} <span className="date-separator">/</span> {today}</div>
          <h1>{t('Good morning')}, {name}</h1>
          <p>{t('Here is what is happening at your hospital today.')}</p>
        </div>
      </div>
      {error && (
        <div className="dashboard-error" role="alert">
          <span>{t('Unable to load dashboard data.')}</span>
          <button className="btn-secondary" onClick={onRetry}>{t('Retry')}</button>
        </div>
      )}
      <section className="stats-grid">
        {candidateCards.map(({ label, value, icon: Icon, tone, delta, money }) => (
          <article className="stat-card" key={label}>
            <div className="stat-top"><span>{label}</span><span className={`stat-icon ${tone}`}><Icon size={18} /></span></div>
            <div className="stat-number">{loading ? <span className="skeleton" /> : value == null ? '-' : money ? formatCurrency(value, language, 'INR', { maximumFractionDigits: 0 }) : formatNumber(value, language)}</div>
            <div className="stat-foot"><span className="stat-dot" />{delta}</div>
          </article>
        ))}
      </section>
      {quickActions.length > 0 && (
        <section className="panel dashboard-queue">
          <div className="panel-header">
            <div><h3>{t('Quick actions')}</h3><p>{t('Common daily hospital workflows')}</p></div>
          </div>
          <div className="dashboard-action-grid">
            {quickActions.map(({ label, nav, tab, icon: Icon }) => (
              <button className="dashboard-action" key={label} onClick={() => onNavigate(nav, tab)}>
                <Icon size={18} />
                <span>{label}</span>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </section>
      )}
      {(allowed('appointments:view') || allowed('admissions:view') || allowed('discharges:view') || allowed('tests:view')) && (
        <section className="panel dashboard-queue">
          <div className="panel-header"><div><h3>{t('Pending actions')}</h3><p>{t('Items requiring follow-up by your team')}</p></div></div>
          <div className="dashboard-action-grid">
            {[
              { key: 'appointments', label: t('Appointments'), nav: 'Appointments', tab: 'Appointments', permission: 'appointments:view', icon: CalendarDays },
              { key: 'admissions', label: t('Admissions'), nav: 'Admission & Discharge', tab: 'Admissions', permission: 'admissions:view', icon: BedDouble },
              { key: 'discharges', label: t('Discharges'), nav: 'Admission & Discharge', tab: 'Discharges', permission: 'discharges:view', icon: FileCheck2 },
              { key: 'laboratory', label: t('Laboratory'), nav: 'Laboratory', permission: 'tests:view', icon: ClipboardList },
            ].filter((item) => allowed(item.permission)).map(({ key, label, nav, tab, icon: Icon }) => (
              <button className="dashboard-action" key={key} onClick={() => onNavigate(nav, tab)}>
                <Icon size={18} />
                <span>{label}<small>{loading ? t('Loading...') : formatNumber(stats?.pendingActions?.[key] ?? 0, language)} {t('pending')}</small></span>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </section>
      )}
      {(allowed('accounts:view') || allowed('admissions:view')) && (
        <section className="panel quick-panel">
          <div className="panel-header"><div><h3>{t('Quick overview')}</h3><p>{t('Key numbers at a glance')}</p></div><span className="live-label"><i /> {t('LIVE')}</span></div>
          {allowed('accounts:view') && <QuickMetric icon={DollarSign} tone="green" label={t("Today's verified collections")} value={loading ? null : stats?.todayRevenue} language={language} verified />}
          {allowed('accounts:view') && <QuickMetric icon={Clock3} tone="orange" label={t('Pending payments')} value={loading ? null : stats?.pendingPayments} language={language} />}
          {allowed('admissions:view') && (
            <div className="bed-summary">
              <div className="bed-heading"><span>{t('Bed occupancy')}</span><b>{stats?.bedOccupancy != null ? formatPercent(stats.bedOccupancy, language) : '-'}</b></div>
              <div className="progress-track"><i style={{ width: `${Math.min(stats?.bedOccupancy || 0, 100)}%` }} /></div>
              <small>{formatNumber(stats?.occupiedBeds ?? 0, language)} {t('occupied')} <span>|</span> {formatNumber(stats?.availableBeds ?? 0, language)} {t('available')}</small>
            </div>
          )}
        </section>
      )}
      {allowed('accounts:view') && (
        <section className="panel recent-panel">
          <div className="panel-header">
            <div><h3>{t('Recent transactions')}</h3><p>{t('Latest payment records')}</p></div>
            <button className="text-link" onClick={() => onNavigate('Accounts', 'Transactions')}>{t('View transactions')} <ChevronRight size={15} /></button>
          </div>
          {loading ? <div className="chart-empty" role="status">{t('Loading transactions...')}</div> : stats?.recentTransactions?.length ? (
            <div className="activity-list">
              {stats.recentTransactions.map((row) => (
                <div className="activity-entry" key={row.paymentId}>
                  <span className="activity-pip" />
                  <span className="activity-label">{row.patientName || row.patientId || row.paymentId} · {t(row.serviceType)} · {formatCurrency(row.amount, language, row.currency)}</span>
                  <span className={`payment-state ${row.status}`}>{t(row.status)}</span>
                  <time>{formatDateTime(row.createdAt, language, timezone, { dateStyle: 'short', timeStyle: 'short' })}</time>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-activity">
              <div className="empty-icon"><ReceiptText size={21} /></div>
              <div><b>{t('No transactions yet')}</b><p>{t('Payment records will appear here when available.')}</p></div>
            </div>
          )}
        </section>
      )}
      <footer className="page-footer"><span>Copyright {YEAR} Careflow Health Systems</span><span><ShieldCheck size={14} /> {t('Secure hospital workspace')}</span></footer>
    </>
  )
}

function QuickMetric({ icon: Icon, tone, label, value, language = 'en', verified = false }) {
  const { t } = useCustomization()
  return <div className="quick-metric"><span className={`quick-icon ${tone}`}><Icon size={17} /></span><div><small>{label}</small><b>{value == null ? '-' : formatCurrency(Number(value), language, 'INR', { maximumFractionDigits: 0 })}</b></div><span className="metric-note">{verified ? t('Verified') : t('Due')}</span></div>
}

function AppRoutes() {
  return <Routes><Route path="/portal/:slug" element={<PatientPortal />} /><Route path="/login" element={<Login />} /><Route path="/" element={<Navigate to="/dashboard" replace />} /><Route path="/dashboard" element={<DashboardGuard />} /><Route path="*" element={<Navigate to="/dashboard" replace />} /></Routes>
}

function DashboardGuard() {
  const { isAuthenticated, loading } = useAuth()
  if (loading) return <div className="loading-screen"><Activity size={26} /><span>Loading your workspace...</span></div>
  return isAuthenticated ? <Dashboard /> : <Navigate to="/login" replace />
}

export default function App() {
  return <BrowserRouter><AuthProvider><CustomizationRoot /><Toaster position="top-right" /></AuthProvider></BrowserRouter>
}

function CustomizationRoot() {
  const { user, loading } = useAuth()
  if (loading) return <DashboardGuard />
  const scope = user?.role === 'super_admin' ? 'platform' : user?.hospital?.id || user?.hospital?._id || (user ? `user-${user.id}` : 'anonymous')
  const managed = user?.role === 'super_admin' || user?.role === 'hospital_admin'
  return <CustomizationProvider key={scope} scope={scope} managed={managed}><AppRoutes /></CustomizationProvider>
}
