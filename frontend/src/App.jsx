import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import {
  Activity, Bell, Building2, CalendarDays, ChevronDown, ChevronLeft,
  ChevronRight, CircleHelp, Clock3, DollarSign, LayoutDashboard, LogOut,
  Menu, Search, Settings, ShieldCheck, Stethoscope, Users, X, UserRoundCog, QrCode,
  ClipboardList, BedDouble, Repeat2, FileCheck2, WalletCards, ReceiptText, Pill, Boxes, Truck, Warehouse, ChartNoAxesCombined, ScrollText,
} from 'lucide-react'
import toast, { Toaster } from 'react-hot-toast'
import { AuthProvider } from './contexts/AuthContext'
import { useAuth } from './hooks/useAuth'
import { dashboardService } from './services/dashboard.service'
const HospitalQrDialog = lazy(() => import('./components/admin/HospitalQrDialog'))
import { CustomizationProvider } from './customization/CustomizationContext'
import { useCustomization } from './customization/useCustomization'
import { formatDateTime, formatNumber, formatCurrency, formatPercent } from './i18n/messages'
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
import './App.css'
import './customization/customization.css'

const AnalyticsChart = lazy(() => import('./components/dashboard/AnalyticsChart'))
const YEAR = new Date().getFullYear()
const navigation = [
  { label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard:view' },
  { label: 'Hospitals', icon: Building2, superAdminOnly: true },
  { label: 'Patients', icon: Users, permission: 'patients:view' },
  { label: 'Appointments', icon: CalendarDays, permission: 'appointments:view' },
  { label: 'Medical Tests', icon: ClipboardList, permission: 'tests:view' },
  { label: 'Admissions', icon: BedDouble, permission: 'admissions:view' },
  { label: 'Revisits', icon: Repeat2, permission: 'revisits:view' },
  { label: 'Discharges', icon: FileCheck2, permission: 'discharges:view' },
  { label: 'Accounts Dashboard', icon: WalletCards, permission: 'accounts:view' },
  { label: 'Transactions', icon: ReceiptText, permission: 'accounts:view' },
  { label: 'Invoices', icon: ReceiptText, permission: 'accounts:view' },
  { label: 'Refund Management', icon: WalletCards, permission: 'accounts:view' },
  { label: 'Financial Reports', icon: Activity, permission: 'reports:view' },
  { label: 'Pharmacy', icon: Pill, permission: 'pharmacy:view' },
  { label: 'Medicine Directory', icon: ClipboardList, permission: 'pharmacy:view' },
  { label: 'Dispensing', icon: ReceiptText, permission: 'pharmacy:view' },
  { label: 'Suppliers', icon: Truck, permission: 'purchase:view' },
  { label: 'Purchase Orders', icon: ReceiptText, permission: 'purchase:view' },
  { label: 'Warehouses', icon: Warehouse, permission: 'inventory:view' },
  { label: 'Inventory', icon: Boxes, permission: 'inventory:view' },
  { label: 'General Inventory', icon: Boxes, permission: 'inventory:view' },
  { label: 'Stock Transfers', icon: Repeat2, permission: 'inventory:view' },
  { label: 'Hospital Analytics', icon: ChartNoAxesCombined, permission: 'analytics:view' },
  { label: 'Audit Logs', icon: ScrollText, permission: 'audit:view' },
  { label: 'Accounting Ledger', icon: ClipboardList, permission: 'accounts:view' },
  { label: 'Payment Settings', icon: Settings, permission: 'accounts:manage' },
  { label: 'Notifications', icon: Bell, permission: 'notifications:view' },
  { label: 'Notification Templates', icon: ClipboardList, permission: 'notifications:manage' },
  { label: 'Notification Settings', icon: Settings, permission: 'notifications:manage' },
  { label: 'Doctors', icon: Stethoscope, permission: 'doctors:view' },
  { label: 'Departments', icon: Activity, permission: 'departments:view' },
  { label: 'Staff', icon: UserRoundCog, permission: 'users:view' },
  { label: 'Roles & Permissions', icon: ShieldCheck, permission: 'roles:view' },
  { label: 'Settings', icon: Settings, adminOnly: true, permission: 'settings:view' },
  { label: 'Hospital Branding', icon: Building2, hospitalAdminOnly: true, permission: 'settings:edit' },
]

function Login() {
  const { login, isAuthenticated } = useAuth()
  const { t } = useCustomization()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  if (isAuthenticated) return <Navigate to="/dashboard" replace />

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    try {
      await login({ email, password })
      toast.success('Welcome back')
      navigate('/dashboard')
    } catch (error) {
      toast.error(error.response?.data?.message || error.message || 'Unable to sign in. Check your details and try again.')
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
          <label>{t('Password')}<input type="password" autoComplete="current-password" placeholder="Enter your password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <button className="primary-btn" disabled={busy}>{busy ? t('Signing in...') : t('Sign in')}<ChevronRight size={17} /></button>
          <div className="secure-note"><ShieldCheck size={15} /> Your account is protected with secure authentication</div>
        </form>
        <footer className="login-legal">Copyright {YEAR} Careflow <span>|</span> Privacy <span>|</span> Help center</footer>
      </section>
    </main>
  )
}

function Brand() {
  return <div className="brand"><span className="brand-icon"><Activity size={21} /></span><span>care<span className="brand-light">flow</span></span></div>
}

function Dashboard() {
  const { user, logout } = useAuth()
  const { config, t } = useCustomization()
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [statsError, setStatsError] = useState(false)
  const [statsReload, setStatsReload] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [active, setActive] = useState('Dashboard')
  const [narrowViewport, setNarrowViewport] = useState(() => window.innerWidth <= 760)
  const [selectedDepartment, setSelectedDepartment] = useState('')
  useEffect(() => { const update = () => setNarrowViewport(window.innerWidth <= 760); window.addEventListener('resize', update); return () => window.removeEventListener('resize', update) }, [])
  const [qrOpen, setQrOpen] = useState(false)
  const navItems = useMemo(() => navigation.filter((item) => { const moduleAliases = { users: 'staff', purchase: 'inventory', analytics: 'reports' }; const module = item.permission?.split(':')[0]; const key = moduleAliases[module] || module; return (!item.superAdminOnly || user?.role === 'super_admin') && (!item.hospitalAdminOnly || user?.role === 'hospital_admin') && (!item.adminOnly || ['super_admin', 'hospital_admin'].includes(user?.role)) && (!item.permission || user?.permissions?.includes('*') || user?.permissions?.includes(item.permission)) && (user?.role === 'super_admin' || !key || user?.hospital?.modules?.[key] !== false) }), [user?.permissions, user?.role, user?.hospital?.modules])

  useEffect(() => { if (!navItems.some(item => item.label === active) && navItems.length) setActive(navItems[0].label) }, [active, navItems])

  useEffect(() => {
    let activeRequest = true
    setLoading(true)
    dashboardService.getStats()
      .then(({ data }) => { if (activeRequest) { setStats(data.data); setStatsError(false) } })
      .catch(() => { if (activeRequest) { setStats(null); setStatsError(true) } })
      .finally(() => { if (activeRequest) setLoading(false) })
    return () => { activeRequest = false }
  }, [statsReload])

  async function signOut() {
    await logout()
    toast.success('Signed out')
  }

  function selectNavigation(label) {
    setActive(label)
    setMobile(false)
  }

  return (
    <div className={`dashboard ${collapsed ? 'is-collapsed' : ''} layout-${config.layout}`}>
      <aside className={`sidebar ${mobile ? 'mobile-open' : ''}`}>
        <div className="side-brand"><Brand /><button className="mobile-close" onClick={() => setMobile(false)} aria-label="Close navigation"><X size={18} /></button></div>
        <div className="workspace"><span className="hospital-avatar">{(user?.hospital?.name || (user?.role === 'super_admin' ? 'S' : 'H'))[0]}</span><span className="workspace-name">{user?.hospital?.name || (user?.role === 'super_admin' ? 'System workspace' : 'Hospital workspace')}<small>{user?.role === 'super_admin' ? 'System administration' : 'Hospital administration'}</small></span><ChevronDown size={15} /></div>
        <div className="nav-caption">WORKSPACE</div>
        <nav>{navItems.map(({ label, icon: Icon }) => <button key={label} onClick={() => selectNavigation(label)} className={`nav-item ${active === label ? 'selected' : ''}`}><Icon size={18} /><span>{t(label)}</span>{label === 'Appointments' && stats?.todayAppointments > 0 && <small className="nav-count">{stats.todayAppointments}</small>}</button>)}</nav>
        <div className="side-bottom">
          <button className="nav-item" onClick={() => toast('Contact your system administrator for support.')}><CircleHelp size={18} /><span>Help &amp; support</span></button>
          <button className="profile" onClick={signOut} title="Sign out"><span className="profile-avatar">{user?.name?.[0] || 'A'}</span><span className="profile-text">{user?.name || 'Administrator'}<small>{user?.role === 'super_admin' ? 'Super Admin' : 'Hospital Admin'}</small></span><LogOut size={16} /></button>
        </div>
        <button className="collapse-btn" onClick={() => setCollapsed(!collapsed)} aria-label="Collapse sidebar">{collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}</button>
      </aside>
      {mobile && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobile(false)} />}
      <main className={`main-panel ${active === 'Medical Tests' ? 'medical-tests-main' : ''} ${['Pharmacy','Medicine Directory','Dispensing'].includes(active) ? 'pharmacy-main' : ''}`} style={active === 'Medical Tests' && narrowViewport ? { marginLeft: 0 } : undefined}>
        <header className="topbar">
          <div className="top-left"><button className="mobile-menu icon-btn" onClick={() => setMobile(true)} aria-label="Open navigation"><Menu size={20} /></button><span className="breadcrumb">{t('Workspace')} <ChevronRight size={14} /> <b>{t(active)}</b></span></div>
          <div className="top-actions">
            <button className="searchbox" onClick={() => toast('Search will be available with patient management.')}><Search size={17} /><span>Search anything...</span><kbd>Cmd K</kbd></button>
            {user?.role === 'hospital_admin' && <button className="btn-secondary qr-top-action" onClick={()=>setQrOpen(true)}><QrCode size={16}/> Patient QR</button>}
            <button className="icon-btn notification-btn" aria-label="Notifications" onClick={() => toast("You're all caught up.")}><Bell size={19} /><i /></button>
            <div className="top-divider" /><button className="top-user" onClick={signOut} title="Sign out"><span className="profile-avatar">{user?.name?.[0] || 'A'}</span><span>{user?.name?.split(' ')[0] || 'Admin'}</span><ChevronDown size={15} /></button>
          </div>
        </header>
        <div className="page-content"><Suspense fallback={<div className="chart-empty" role="status">Loading workspace…</div>}>{active === 'Settings' ? <CustomizationPage user={user} /> : active === 'Hospital Branding' ? <BrandingPage user={user} /> : active === 'Hospitals' ? <HospitalsPage /> : active === 'Appointments' ? <AppointmentsPage /> : active === 'Payment Settings' ? <PaymentSettingsPage user={user}/> : active === 'Roles & Permissions' ? <RoleManagementPage /> : ['Notifications','Notification Templates','Notification Settings'].includes(active)?<NotificationManagement user={user} view={{Notifications:'dashboard','Notification Templates':'templates','Notification Settings':'settings'}[active]}/>: ['Pharmacy','Medicine Directory','Dispensing','Suppliers','Purchase Orders','Warehouses','Inventory','General Inventory','Stock Transfers','Financial Reports','Hospital Analytics','Audit Logs'].includes(active) ? <OperationsPage view={active} /> : ['Accounts Dashboard','Transactions','Invoices','Refund Management','Accounting Ledger'].includes(active) ? <AccountsPage user={user} view={{'Accounts Dashboard':'dashboard',Transactions:'transactions',Invoices:'invoices','Refund Management':'refunds','Accounting Ledger':'ledger'}[active]} /> : ['Medical Tests','Admissions','Revisits','Discharges'].includes(active) ? <Phase4AdminPage module={{'Medical Tests':'tests',Admissions:'admissions',Revisits:'revisits',Discharges:'discharges'}[active]} /> : ['Patients', 'Doctors', 'Departments'].includes(active) ? <DirectoryPage key={`${active}-${selectedDepartment}`} module={active.toLowerCase()} initialDepartment={active === 'Doctors' ? selectedDepartment : ''} onViewDoctors={(id) => { setSelectedDepartment(id); setActive('Doctors') }} onViewStaff={(id) => { setSelectedDepartment(id); setActive('Staff') }} /> : active === 'Staff' ? <DirectoryPage key={`Staff-${selectedDepartment}`} module="staff" initialDepartment={selectedDepartment} /> : <DashboardHome user={user} stats={stats} loading={loading} error={statsError} onRetry={() => setStatsReload(value => value + 1)} onNavigate={selectNavigation} language={config.language} />}</Suspense></div>
      </main>
      {qrOpen && user?.hospital?.id && <Suspense fallback={<div role="status">Loading QR code...</div>}><HospitalQrDialog hospitalId={user.hospital.id} onClose={()=>setQrOpen(false)}/></Suspense>}
    </div>
  )
}

function DashboardHome({ user, stats, loading, error, onRetry, onNavigate, language = 'en' }) {
  const { t } = useCustomization()
  const timezone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const [today] = useState(() => formatDateTime(new Date(), language, timezone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))
  const allowed = permission => user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(permission)
  const cards = [
    ...(user?.role === 'super_admin' ? [{ label: t('Active hospitals'), value: stats?.activeHospitals, icon: Users, tone: 'blue', delta: t('Organizations on the platform') }] : [{ label: t('Total patients'), value: stats?.totalPatients, icon: Users, tone: 'blue', delta: t('Registered patient profiles'), permission: 'patients:view' }]),
    { label: t('Active doctors'), value: stats?.activeDoctors, icon: Stethoscope, tone: 'teal', delta: t('Active doctor profiles'), permission: 'doctors:view' },
    { label: t("Today's appointments"), value: stats?.todayAppointments, icon: CalendarDays, tone: 'violet', delta: t('Scheduled for today'), permission: 'appointments:view' },
    { label: t('Admitted patients'), value: stats?.admittedPatients, icon: BedDouble, tone: 'blue', delta: t('Currently admitted'), permission: 'admissions:view' },
    { label: t('Available beds'), value: stats?.availableBeds, icon: BedDouble, tone: 'amber', delta: t('Ready for allocation'), permission: 'admissions:view' },
    { label: t('Occupied beds'), value: stats?.occupiedBeds, icon: BedDouble, tone: 'violet', delta: t('Currently occupied'), permission: 'admissions:view' },
    { label: t('Pending test reports'), value: stats?.pendingTestReports, icon: ClipboardList, tone: 'orange', delta: t('Awaiting verification'), permission: 'tests:view' },
    { label: t("Today's verified collections"), value: stats?.todayRevenue, icon: DollarSign, tone: 'green', delta: t('Captured payments only'), permission: 'accounts:view', money: true },
  ].filter(card => !card.permission || allowed(card.permission))
  const name = user?.name?.split(' ')[0] || 'there'
  const chartData = stats?.weeklyAppointments || []

  return <>
    <div className="welcome-row"><div><div className="date-line"><span className="status-dot" /> {t('Hospital overview')} <span className="date-separator">/</span> {today}</div><h1>{t('Good morning')}, {name}<span className="wave">*</span></h1><p>{t('Here is what is happening at your hospital today.')}</p></div><div className="date-filter"><CalendarDays size={16} /> {t('This week')}</div></div>
    {error && <div className="dashboard-error" role="alert"><span>{t('Unable to load dashboard data.')}</span><button className="btn-secondary" onClick={onRetry}>{t('Retry')}</button></div>}
    <section className="stats-grid">{cards.map(({ label, value, icon: Icon, tone, delta, money }) => <article className="stat-card" key={label}><div className="stat-top"><span>{label}</span><span className={`stat-icon ${tone}`}><Icon size={18} /></span></div><div className="stat-number">{loading ? <span className="skeleton" /> : value == null ? '-' : money ? formatCurrency(value, language, 'INR', { maximumFractionDigits: 0 }) : formatNumber(value, language)}</div><div className="stat-foot"><span className="stat-dot" />{delta}</div></article>)}</section>
    {(allowed('appointments:view') || allowed('admissions:view') || allowed('discharges:view') || allowed('tests:view')) && <section className="panel dashboard-queue"><div className="panel-header"><div><h3>{t('Pending actions')}</h3><p>{t('Items requiring follow-up by your team')}</p></div></div><div className="dashboard-action-grid">{[
      { key: 'appointments', label: t('Appointments'), view: 'Appointments', permission: 'appointments:view', icon: CalendarDays },
      { key: 'admissions', label: t('Admissions'), view: 'Admissions', permission: 'admissions:view', icon: BedDouble },
      { key: 'discharges', label: t('Discharges'), view: 'Discharges', permission: 'discharges:view', icon: FileCheck2 },
      { key: 'laboratory', label: t('Laboratory'), view: 'Medical Tests', permission: 'tests:view', icon: ClipboardList },
    ].filter(item => allowed(item.permission)).map(({ key, label, view, icon: Icon }) => <button className="dashboard-action" key={key} onClick={() => onNavigate(view)}><Icon size={18}/><span>{label}<small>{loading ? t('Loading...') : formatNumber(stats?.pendingActions?.[key] ?? 0, language)} {t('pending')}</small></span><ChevronRight size={16}/></button>)}</div></section>}
    {(allowed('appointments:view') || allowed('accounts:view') || allowed('admissions:view')) && <section className="content-grid">
      {allowed('appointments:view') && <article className="panel activity-panel"><div className="panel-header"><div><h3>{t('Appointments overview')}</h3><p>{t('Weekly appointment activity')}</p></div><span className="chart-key">{t('Last 7 days')}</span></div>{loading ? <div className="chart-empty" role="status">{t('Loading chart...')}</div> : chartData.some(row => row.value > 0) ? <Suspense fallback={<div className="chart-empty" role="status">{t('Loading chart...')}</div>}><AnalyticsChart data={chartData} accessibleName={t('Weekly appointment activity')} valueLabel={t('Appointments')} /></Suspense> : <div className="chart-empty">{t('No appointments in this period.')}</div>}</article>}
      {(allowed('accounts:view') || allowed('admissions:view')) && <article className="panel quick-panel"><div className="panel-header"><div><h3>{t('Quick overview')}</h3><p>{t('Key numbers at a glance')}</p></div><span className="live-label"><i /> {t('LIVE')}</span></div>
        {allowed('accounts:view') && <QuickMetric icon={DollarSign} tone="green" label={t("Today's verified collections")} value={loading ? null : stats?.todayRevenue} language={language} verified />}
        {allowed('accounts:view') && <QuickMetric icon={Clock3} tone="orange" label={t('Pending payments')} value={loading ? null : stats?.pendingPayments} language={language} />}
        {allowed('admissions:view') && <div className="bed-summary"><div className="bed-heading"><span>{t('Bed occupancy')}</span><b>{stats?.bedOccupancy != null ? formatPercent(stats.bedOccupancy, language) : '-'}</b></div><div className="progress-track"><i style={{ width: `${Math.min(stats?.bedOccupancy || 0, 100)}%` }} /></div><small>{formatNumber(stats?.occupiedBeds ?? 0, language)} {t('occupied')} <span>|</span> {formatNumber(stats?.availableBeds ?? 0, language)} {t('available')}</small></div>}
      </article>}
    </section>}
    {allowed('accounts:view') && <section className="panel recent-panel"><div className="panel-header"><div><h3>{t('Recent transactions')}</h3><p>{t('Latest payment records')}</p></div><button className="text-link" onClick={() => onNavigate('Transactions')}>{t('View transactions')} <ChevronRight size={15} /></button></div>{loading ? <div className="chart-empty" role="status">{t('Loading transactions...')}</div> : stats?.recentTransactions?.length ? <div className="activity-list">{stats.recentTransactions.map(row => <div className="activity-entry" key={row.paymentId}><span className="activity-pip" /><span className="activity-label">{row.patientName || row.patientId || row.paymentId} · {t(row.serviceType)} · {formatCurrency(row.amount, language, row.currency)}</span><span className={`payment-state ${row.status}`}>{t(row.status)}</span><time>{formatDateTime(row.createdAt, language, timezone, { dateStyle: 'short', timeStyle: 'short' })}</time></div>)}</div> : <div className="empty-activity"><div className="empty-icon"><ReceiptText size={21} /></div><div><b>{t('No transactions yet')}</b><p>{t('Payment records will appear here when available.')}</p></div></div>}</section>}
    {allowed('audit:view') && <section className="panel recent-panel"><div className="panel-header"><div><h3>{t('Recent activity')}</h3><p>{t('Latest updates from your hospital')}</p></div></div>
      {loading ? <div className="chart-empty" role="status">{t('Loading activity...')}</div> : stats?.recentActivity?.length ? <div className="activity-list">{stats.recentActivity.map((event) => <div className="activity-entry" key={event._id}><span className="activity-pip" /><span className="activity-label">{event.action?.replaceAll('.', ' ') || t('System activity')}</span><time>{formatDateTime(event.createdAt, language, timezone, { dateStyle: 'short', timeStyle: 'short' })}</time></div>)}</div> : <div className="empty-activity"><div className="empty-icon"><Activity size={21} /></div><div><b>{t('No activity to show yet')}</b><p>{t('Updates will appear here as your team starts using Careflow.')}</p></div></div>}
    </section>}
    <footer className="page-footer"><span>Copyright {YEAR} Careflow Health Systems</span><span><ShieldCheck size={14} /> {t('Secure hospital workspace')}</span></footer>
  </>
}

function QuickMetric({ icon: Icon, tone, label, value, language = 'en', verified = false }) {
  const { t } = useCustomization()
  return <div className="quick-metric"><span className={`quick-icon ${tone}`}><Icon size={17} /></span><div><small>{label}</small><b>{value == null ? '-' : formatCurrency(Number(value), language, 'INR', { maximumFractionDigits: 0 })}</b></div><span className="metric-note">{verified ? t('Verified') : t('Due')}</span></div>
}

function AppRoutes() {
  return <Routes><Route path="/portal/:slug" element={<PatientPortal/>}/><Route path="/login" element={<Login />} /><Route path="/" element={<Navigate to="/dashboard" replace />} /><Route path="/dashboard" element={<DashboardGuard />} /><Route path="*" element={<Navigate to="/dashboard" replace />} /></Routes>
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
