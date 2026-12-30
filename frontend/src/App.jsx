import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import {
  Activity, Bell, Building2, CalendarDays, ChevronLeft, ChevronRight,
  Clock3, LayoutDashboard, LogOut, Menu, Settings,
  ShieldCheck, ScrollText, Stethoscope, Users, X, QrCode, ClipboardList, HeartPulse, Database,
  BedDouble, WalletCards, Pill, CreditCard,
  Languages, Plus, MessageSquare, Quote,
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
import { formatDate, formatNumber } from './i18n/messages'
import { ConfirmDialog } from './components/ui/ConfirmDialog'
import { PushNotificationsControl } from './components/PushNotificationsControl'
import { subscribeDashboardInvalidation } from './utils/dashboardRefresh'
import { unsubscribeCurrentDevice } from './utils/webPush'
import { PreviousHistoryButton, PreviousHistoryDrawer } from './components/ui/PreviousHistoryPanel'
import LanguageSelector from './components/common/LanguageSelector'
import './App.css'
import './components/admin/WorkspaceModules.css'
import './customization/customization.css'

const HospitalQrDialog = lazy(() => import('./components/admin/HospitalQrDialog'))
const Phase4AdminPage = lazy(() => import('./components/admin/Phase4AdminPage'))
const AccountsPage = lazy(() => import('./components/admin/AccountsPage'))
const PaymentSettingsPage = lazy(() => import('./components/admin/PaymentSettingsPage'))
const AiAssistantSettingsPage = lazy(() => import('./components/admin/AiAssistantSettingsPage'))
const NotificationManagement = lazy(() => import('./components/admin/NotificationManagement'))
const OperationsPage = lazy(() => import('./components/admin/OperationsPage'))
const HospitalsPage = lazy(() => import('./components/admin/HospitalsPage'))
const AdministratorsPage = lazy(() => import('./components/admin/AdministratorsPage'))
const AdmissionDischargePage = lazy(() => import('./components/admin/AdmissionDischargePage'))
const EmergencyPage = lazy(() => import('./components/admin/EmergencyPage'))
const RadiologyPage = lazy(() => import('./components/admin/RadiologyPage'))
const OperationTheatrePage = lazy(() => import('./components/admin/OperationTheatrePage'))
const BloodBankPage = lazy(() => import('./components/admin/BloodBankPage'))
const InsurancePage = lazy(() => import('./components/admin/InsurancePage'))
const BackupExportPage = lazy(() => import('./components/admin/BackupExportPage'))
const SaasBillingPage = lazy(() => import('./components/admin/SaasBillingPage'))
const InpatientCareWorkspace = lazy(() => import('./components/admin/InpatientCareWorkspace'))
const HrOperationsPage = lazy(() => import('./components/admin/HrOperationsPage'))
const DashboardHome = lazy(() => import('./components/admin/DashboardHome'))
const DirectoryPage = lazy(() => import('./components/admin/DirectoryPage'))
const RoleManagementPage = lazy(() => import('./components/admin/RoleManagementPage'))
const AppointmentsPage = lazy(() => import('./components/admin/AppointmentsPage'))
const PatientPortal = lazy(() => import('./components/PatientPortal'))
const PublicWebsite = lazy(() => import('./components/public/PublicWebsite'))
import ScrollToTop from './components/ui/ScrollToTop'
const CustomizationPage = lazy(() => import('./components/admin/CustomizationPage'))
const BrandingPage = lazy(() => import('./components/admin/BrandingPage'))
const SystemStatusPanel = lazy(() => import('./components/admin/SystemStatusPanel'))
const TestimonialsPage = lazy(() => import('./components/admin/TestimonialsPage'))

const YEAR = new Date().getFullYear()

const SUPER_ADMIN_NAV = [
  { id: 'Overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'Hospitals', label: 'Hospitals', icon: Building2 },
  { id: 'Administrators', label: 'Administrators', icon: Users },
  { id: 'SaasBilling', label: 'Subscriptions & Billing', icon: CreditCard },
  { id: 'Payment Settings', label: 'Payment Gateways', icon: ShieldCheck },
  { id: 'AI Assistant', label: 'AI Assistant', icon: MessageSquare },
  { id: 'Testimonials', label: 'Testimonials', icon: Quote },
  { id: 'BackupExport', label: 'Backup & DR', icon: Database },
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
  { id: 'Emergency', label: 'Emergency & Casualty', icon: Activity, permissions: ['emergency:view'] },
  { id: 'Radiology', label: 'Radiology & Imaging', icon: ClipboardList, permissions: ['radiology:view'] },
  { id: 'OperationTheatre', label: 'Operation Theatre', icon: Stethoscope, permissions: ['ot:view'] },
  { id: 'BloodBank', label: 'Blood Bank', icon: HeartPulse, permissions: ['bloodbank:view'] },
  { id: 'Insurance', label: 'Insurance & TPA', icon: ShieldCheck, permissions: ['insurance:view'] },
  { id: 'BackupExport', label: 'Data Exports', icon: Database, permissions: ['export:view'] },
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
  { id: 'Nursing', label: 'Nursing & Inpatient Care', icon: Activity, permissions: ['nursing:view'], moduleKey: 'admissions' },
  { id: 'HR & Duty Roster', label: 'HR & Duty Roster', icon: ClipboardList, permissions: ['hr:view', 'shifts:view', 'attendance:view', 'leaves:view'] },
  { id: 'My Workspace', label: 'My Workspace', icon: Clock3, permissions: ['dashboard:view'] },
  {
    id: 'Pharmacy',
    label: 'Pharmacy',
    icon: Pill,
    permissions: ['pharmacy:view'],
    moduleKey: 'pharmacy',
    tabs: [
      { id: 'Prescriptions', label: 'Prescriptions', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Dispensing', label: 'Dispensing', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Pharmacy Bills', label: 'Pharmacy Bills', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Medicine Availability', label: 'Medicine Availability', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Returns', label: 'Returns', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
      { id: 'Pharmacy Stock Requests', label: 'Stock Requests', permission: 'pharmacy:view', moduleKey: 'pharmacy' },
    ],
  },
  {
    id: 'Inventory',
    label: 'Inventory',
    icon: ClipboardList,
    permissions: ['inventory:view', 'purchase:view'],
    moduleKey: 'inventory',
    tabs: [
      { id: 'Inventory', label: 'Medicine Stock', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'General Inventory', label: 'General Inventory', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'Inventory Stock Requests', label: 'Stock Requests', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'Purchase Orders', label: 'Purchase Orders', permission: 'purchase:view', moduleKey: 'inventory' },
      { id: 'Goods Receipt', label: 'Goods Receipt', permission: 'purchase:view', moduleKey: 'inventory' },
      { id: 'Suppliers', label: 'Suppliers', permission: 'purchase:view', moduleKey: 'inventory' },
      { id: 'Stock Movements', label: 'Stock Movements', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'Expiry Alerts', label: 'Expiry Alerts', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'Stock Transfers', label: 'Stock Transfers', permission: 'inventory:view', moduleKey: 'inventory' },
      { id: 'Warehouses', label: 'Warehouses', permission: 'inventory:view', moduleKey: 'inventory' },
    ],
  },
  {
    id: 'Accounts',
    label: 'Accounts',
    icon: WalletCards,
    permissions: ['accounts:view', 'reports:view', 'analytics:view'],
    tabs: [
      { id: 'Accounts Dashboard', label: 'Accounts Dashboard', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Outstanding Bills', label: 'Outstanding Bills', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Patient Bills', label: 'Patient Bills', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Transactions', label: 'Transactions', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Invoices', label: 'Invoices', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Refund Management', label: 'Refund Management', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Expenses', label: 'Expenses', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Accounting Ledger', label: 'Accounting Ledger', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Reconciliation', label: 'Reconciliation', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Account Reports', label: 'Account Reports', permission: 'accounts:view', moduleKey: 'accounts' },
      { id: 'Financial Reports', label: 'Financial Reports', permission: 'reports:view', moduleKey: 'reports' },
      { id: 'Hospital Analytics', label: 'Hospital Analytics', permission: 'analytics:view', moduleKey: 'reports' },
    ],
  },
  { id: 'MySubscription', label: 'My Subscription', icon: CreditCard, permissions: ['settings:view'] },
  {
    id: 'Settings',
    label: 'Settings',
    icon: Settings,
    permissions: ['settings:view', 'settings:edit', 'accounts:manage', 'notifications:view', 'notifications:manage', 'audit:view', 'roles:view'],
    tabs: [
      { id: 'Hospital Branding', label: 'Hospital Profile & Branding', permission: 'settings:edit', hospitalAdminOnly: true },
      { id: 'Appearance', label: 'Appearance & language', permission: 'settings:view', adminOnly: true },
      { id: 'Roles & Permissions', label: 'Roles & Permissions', permission: 'roles:view', adminOnly: true },
      { id: 'Payment Settings', label: 'Payments & Billing', permission: 'accounts:manage', moduleKey: 'accounts' },
      { id: 'AI Assistant', label: 'AI Assistant', permission: 'settings:view', adminOnly: true },
      { id: 'Notifications', label: 'Notifications', permission: 'notifications:view', moduleKey: 'notifications' },
      { id: 'Notification Templates', label: 'Notification Templates', permission: 'notifications:manage', moduleKey: 'notifications' },
      { id: 'Notification Settings', label: 'Notification Settings', permission: 'notifications:manage', moduleKey: 'notifications' },
      { id: 'Audit Logs', label: 'Security & Audit', permission: 'audit:view', moduleKey: 'audit' },
      { id: 'System Status', label: 'System Status', permission: 'settings:view', adminOnly: true },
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
  const modules = user?.hospital?.modules
  if (!modules) return true
  if (moduleKey === 'discharges' && modules.discharges === undefined && modules.admissions !== false) return true
  return modules[moduleKey] !== false
}

function Login() {
  const { login, isAuthenticated } = useAuth()
  const { t } = useCustomization()
  const navigate = useNavigate()
  const initParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
  const [mode, setMode] = useState(initParams?.get('resetToken') ? 'reset' : 'login')
  const [email, setEmail] = useState(initParams?.get('email') || '')
  const [password, setPassword] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [resetToken] = useState(initParams?.get('resetToken') || '')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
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

  async function requestReset(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const { data } = await api.post('/auth/forgot-password', { email })
      toast.success(data?.message || 'If an active account exists, a reset code has been sent.')
      setMode('reset')
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not request password reset')
    } finally {
      setBusy(false)
    }
  }

  async function completeReset(event) {
    event.preventDefault()
    if (busy) return
    if (newPassword.length < 10) { toast.error('New password must be at least 10 characters'); return }
    if (newPassword !== confirmPassword) { toast.error('Passwords do not match'); return }
    setBusy(true)
    try {
      const { data } = await api.post('/auth/reset-password', {
        email,
        ...(resetCode.trim() ? { code: resetCode.trim() } : { token: resetToken }),
        newPassword,
      })
      toast.success(data?.message || 'Password reset. Sign in with your new password.')
      setPassword('')
      setResetCode('')
      setNewPassword('')
      setConfirmPassword('')
      setMode('login')
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not reset password')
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
        {mode === 'login' && (
          <form className="login-form" onSubmit={submit}>
            <div className="welcome-mark"><Activity size={22} /></div>
            <span className="eyebrow">ADMIN PORTAL</span>
            <h2>{t('Welcome back')}</h2>
            <p className="muted">{t('Sign in to continue to your workspace.')}</p>
            <label>{t('Email address')}<input type="email" autoComplete="username" placeholder="you@hospital.com" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label>{t('Password')}<input type="password" autoComplete="current-password" placeholder="Enter your password" required value={password} onChange={(event) => { setPassword(event.target.value); if (dbUnavailable) setDbUnavailable('') }} /></label>
            {dbUnavailable && <p className="field-error" role="alert" style={{ marginBottom: 10 }}>{dbUnavailable}</p>}
            <button className="primary-btn" disabled={busy || Boolean(dbUnavailable)}>{busy ? t('Signing in...') : t('Sign in')}<ChevronRight size={17} /></button>
            <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="text-link" onClick={() => setMode('forgot')}>{t('Forgot password?')}</button>
            </div>
            <div className="secure-note"><ShieldCheck size={15} /> Your account is protected with secure authentication</div>
          </form>
        )}
        {mode === 'forgot' && (
          <form className="login-form" onSubmit={requestReset}>
            <div className="welcome-mark"><Activity size={22} /></div>
            <span className="eyebrow">PASSWORD RECOVERY</span>
            <h2>{t('Forgot password')}</h2>
            <p className="muted">Enter your staff email to receive a 6-digit recovery code and reset link.</p>
            <label>{t('Email address')}<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@hospital.com" /></label>
            <button className="primary-btn" disabled={busy}>{busy ? 'Sending...' : 'Send reset code'}<ChevronRight size={17} /></button>
            <div style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="text-link" onClick={() => setMode('login')}>Back to sign in</button>
              <button type="button" className="text-link" onClick={() => setMode('reset')}>Have a code?</button>
            </div>
          </form>
        )}
        {mode === 'reset' && (
          <form className="login-form" onSubmit={completeReset}>
            <div className="welcome-mark"><Activity size={22} /></div>
            <span className="eyebrow">RESET PASSWORD</span>
            <h2>Set a new password</h2>
            <p className="muted">Enter the 6-digit code sent to your email and choose a strong password (min 10 characters).</p>
            <label>{t('Email address')}<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            {!resetToken && <label>6-digit reset code<input type="text" inputMode="numeric" pattern="\d{6}" required value={resetCode} onChange={(e) => setResetCode(e.target.value)} placeholder="123456" /></label>}
            <label>New password<input type="password" minLength={10} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></label>
            <label>Confirm new password<input type="password" minLength={10} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} /></label>
            <button className="primary-btn" disabled={busy}>{busy ? 'Updating...' : 'Reset password'}<ChevronRight size={17} /></button>
            <div style={{ marginTop: 10 }}>
              <button type="button" className="text-link" onClick={() => setMode('login')}>Back to sign in</button>
            </div>
          </form>
        )}
        <footer className="login-legal">
          <Link to="/">Home</Link> <span>|</span> <Link to="/privacy-policy">Privacy Policy</Link> <span>|</span> <Link to="/terms-of-service">Terms</Link> <span>|</span> <Link to="/refund-policy">Refund Policy</Link> <span>|</span> <Link to="/contact">Support</Link> <span>|</span> © {YEAR} Careflow HMS (<a href="mailto:support@digiskyit.com">support@digiskyit.com</a>)
        </footer>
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
  const { section } = useParams()
  const routerNavigate = useNavigate()
  const [collapsed, setCollapsed] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [activeNav, setActiveNav] = useState(isSuperAdmin ? 'Overview' : 'Dashboard')
  const [activeTab, setActiveTab] = useState('')
  const [settingsLanding, setSettingsLanding] = useState(false)
  const [navIntent, setNavIntent] = useState(null)
  const [selectedDepartment, setSelectedDepartment] = useState('')
  const [qrOpen, setQrOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [inboxItems, setInboxItems] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [pwSaving, setPwSaving] = useState(false)
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false)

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
    if (item.targetNav) {
      const ref = String(item.referenceId || '')
      const intent = ref.startsWith('APT-') ? { appointmentId: ref }
        : ref.startsWith('LAB-') ? { bookingId: ref }
        : ref.startsWith('ADM-') ? { admissionId: ref }
        : ref.startsWith('DIS-') ? { dischargeId: ref }
        : ref.startsWith('PAY-') ? { paymentId: ref }
        : null
      navigateTo(item.targetNav, item.targetTab || '', intent)
    }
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
    const isDoctor = user?.role === 'doctor'
    const DOCTOR_EXCLUDED_IDS = new Set(['Nursing', 'Insurance', 'Inventory', 'Accounts', 'Doctors & Staff', 'HR & Duty Roster', 'BackupExport', 'MySubscription'])
    const DOCTOR_LABELS = {
      Patients: 'My Patients',
      Laboratory: 'Laboratory Reports',
      Radiology: 'Radiology Reports',
      BloodBank: 'Blood Bank Requests',
      Pharmacy: 'Prescriptions',
    }
    return HOSPITAL_NAV.map((item) => {
      if (isDoctor && DOCTOR_EXCLUDED_IDS.has(item.id)) return null
      if (isDoctor && item.id === 'Pharmacy') {
        const rxTab = item.tabs?.find((tab) => tab.id === 'Prescriptions')
        if (!rxTab || !hasPerm(user, rxTab.permission) || !isModuleEnabled(user, rxTab.moduleKey)) return null
        return { ...item, label: DOCTOR_LABELS.Pharmacy, tabs: [rxTab] }
      }
      if (!item.tabs) {
        const visible = item.permissions.some((p) => hasPerm(user, p)) && isModuleEnabled(user, item.moduleKey)
        if (!visible) return null
        return isDoctor && DOCTOR_LABELS[item.id] ? { ...item, label: DOCTOR_LABELS[item.id] } : item
      }
      const allowedTabs = item.tabs.filter((tab) => {
        if (tab.adminOnly && !['super_admin', 'hospital_admin'].includes(user?.role)) return false
        if (tab.hospitalAdminOnly && user?.role !== 'hospital_admin') return false
        return hasPerm(user, tab.permission) && isModuleEnabled(user, tab.moduleKey)
      })
      if (!allowedTabs.length) return null
      return { ...item, ...(isDoctor && DOCTOR_LABELS[item.id] ? { label: DOCTOR_LABELS[item.id] } : {}), tabs: allowedTabs }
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

  const navSlug = (id) => String(id || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  useEffect(() => {
    if (section) {
      const matched = navItems.find((item) => navSlug(item.id) === String(section).toLowerCase())
      if (matched) {
        setActiveNav(matched.id)
        return
      }
    }
    if (!navItems.some((item) => item.id === activeNav) && navItems.length) {
      setActiveNav(navItems[0].id)
    }
  }, [section, activeNav, navItems])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const targetNav = params.get('nav')
    const ref = params.get('ref') || ''
    if (!targetNav || !navItems.length) return
    const matched = navItems.find((item) => item.id.toLowerCase() === targetNav.toLowerCase())
    if (matched) {
      const intent = ref.startsWith('APT-') ? { appointmentId: ref }
        : ref.startsWith('LAB-') ? { bookingId: ref }
        : ref.startsWith('ADM-') ? { admissionId: ref }
        : ref.startsWith('DIS-') ? { dischargeId: ref }
        : ref.startsWith('PAY-') ? { paymentId: ref }
        : null
      setActiveNav(matched.id)
      if (intent) setNavIntent(intent)
    }
    window.history.replaceState({}, '', window.location.pathname)
  }, [navItems])

  const dashboardDirtyRef = useRef(false)

  useEffect(() => {
    if (isSuperAdmin) return undefined
    return subscribeDashboardInvalidation(() => {
      if (activeNav === 'Dashboard') {
        dashboardDirtyRef.current = false
        setStatsReload((v) => v + 1)
      } else {
        dashboardDirtyRef.current = true
      }
    })
  }, [isSuperAdmin, activeNav])

  useEffect(() => {
    if (!isSuperAdmin && activeNav === 'Dashboard' && dashboardDirtyRef.current) {
      dashboardDirtyRef.current = false
      setStatsReload((v) => v + 1)
    }
  }, [isSuperAdmin, activeNav])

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
  }, [isSuperAdmin, statsReload, user?._id, user?.hospital?._id])

  async function signOut() {
    await logout()
    toast.success(t('Signed out'))
  }

  function navigateTo(navId, tabId = '', intent = null) {
    let targetNav = navId
    let targetTab = tabId
    if (navId === 'Pharmacy & Inventory') {
      const pharmacyTabs = ['Dispensing', 'Medicine Directory', 'Medicine Availability', 'Pharmacy', 'Prescriptions', 'Pharmacy Bills', 'Returns', 'Pharmacy Stock Requests']
      targetNav = pharmacyTabs.includes(tabId) ? 'Pharmacy' : 'Inventory'
      if (tabId === 'Medicine Directory') targetTab = 'Medicine Availability'
    }
    setActiveNav(targetNav)
    setActiveTab(targetTab)
    setSettingsLanding(targetNav === 'Settings' && !targetTab && !intent)
    setNavIntent(intent)
    setMobile(false)
    const slug = navSlug(targetNav)
    if (slug) routerNavigate(`/dashboard/${slug}`)
  }

  function renderContent() {
    if (isSuperAdmin) {
      if (currentNavItem?.id === 'Overview') {
        return <SuperAdminOverview language={config.language} onOpenHospitals={() => navigateTo('Hospitals')} />
      }
      if (currentNavItem?.id === 'Hospitals') return <HospitalsPage />
      if (currentNavItem?.id === 'Administrators') return <AdministratorsPage />
      if (currentNavItem?.id === 'SaasBilling') return <SaasBillingPage />
      if (currentNavItem?.id === 'Payment Settings') return <PaymentSettingsPage user={user} />
      if (currentNavItem?.id === 'AI Assistant') return <AiAssistantSettingsPage user={user} />
      if (currentNavItem?.id === 'Testimonials') return <TestimonialsPage />
      if (currentNavItem?.id === 'BackupExport') return <BackupExportPage />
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
      return <DirectoryPage key={`patients-${navIntent?.openCreate ? 'new' : 'list'}`} module="patients" initialOpenCreate={Boolean(navIntent?.openCreate)} />
    }
    if (view === 'Appointments') {
      return <AppointmentsPage key={`appt-${navIntent?.openCreate ? 'new' : navIntent?.appointmentId || navIntent?.queueStatus || navIntent?.status || 'all'}`} initialOpenCreate={Boolean(navIntent?.openCreate)} initialStatus={navIntent?.status || ''} initialQueueStatus={navIntent?.queueStatus || ''} initialAppointmentId={navIntent?.appointmentId || ''} />
    }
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
          key={`Staff-${selectedDepartment}-${navIntent?.openCreate ? 'new' : 'list'}`}
          module="staff"
          initialDepartment={selectedDepartment}
          initialOpenCreate={Boolean(navIntent?.openCreate)}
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
    if (currentNavItem?.id === 'Laboratory') return <Phase4AdminPage key={`lab-${navIntent?.openCreate ? 'new' : navIntent?.bookingId || navIntent?.status || 'all'}`} module="tests" initialBookingId={navIntent?.bookingId || ''} initialStatus={navIntent?.status || ''} initialOpenCreate={Boolean(navIntent?.openCreate)} />
    if (view === 'Admissions') return <AdmissionDischargePage key={`adm-${navIntent?.openCreate ? 'new' : navIntent?.admissionId || navIntent?.tab || navIntent?.status || 'ov'}`} initialTab={navIntent?.tab || (navIntent?.openCreate || navIntent?.status || navIntent?.admissionId ? 'admissions' : 'overview')} initialOpenWizard={Boolean(navIntent?.openCreate)} initialStatus={navIntent?.status || ''} initialAdmissionId={navIntent?.admissionId || ''} />
    if (view === 'Discharges') return <AdmissionDischargePage key={`dis-${navIntent?.dischargeId || 'all'}`} initialTab="discharges" initialDischargeId={navIntent?.dischargeId || ''} />
    if (view === 'Nursing') return <InpatientCareWorkspace key={`nurse-${navIntent?.admissionId || 'all'}-${navIntent?.tab || 'vitals'}-${navIntent?.marId || navIntent?.handoverId || ''}`} initialAdmissionId={navIntent?.admissionId || ''} initialTab={navIntent?.tab || 'vitals'} initialMarId={navIntent?.marId || ''} initialHandoverId={navIntent?.handoverId || ''} onNavigate={navigateTo} />
  if (view === 'Emergency') return <EmergencyPage />
  if (view === 'Radiology') return <RadiologyPage />
  if (view === 'OperationTheatre') return <OperationTheatrePage />
  if (view === 'BloodBank') return <BloodBankPage />
  if (view === 'Insurance') return <InsurancePage />
  if (view === 'BackupExport') return <BackupExportPage />
  if (view === 'MySubscription') return <SaasBillingPage />
    if (view === 'HR & Duty Roster') return <HrOperationsPage key={`hr-${navIntent?.tab || 'roster'}`} initialTab={navIntent?.tab || 'roster'} />
    if (view === 'My Workspace') return <HrOperationsPage key="hr-my" initialTab="my" />

    if (['Pharmacy', 'Prescriptions', 'Medicine Directory', 'Medicine Availability', 'Dispensing', 'Pharmacy Bills', 'Returns', 'Pharmacy Stock Requests', 'Suppliers', 'Purchase Orders', 'Goods Receipt', 'Warehouses', 'Inventory', 'General Inventory', 'Inventory Stock Requests', 'Stock Movements', 'Expiry Alerts', 'Stock Transfers', 'Financial Reports', 'Hospital Analytics', 'Audit Logs'].includes(view)) {
      return <OperationsPage key={`ops-${view}-${navIntent?.receiptNumber || navIntent?.orderNumber || 'all'}`} view={view} navIntent={navIntent} />
    }
    if (['Accounts Dashboard', 'Outstanding Bills', 'Patient Bills', 'Transactions', 'Invoices', 'Refund Management', 'Expenses', 'Accounting Ledger', 'Reconciliation', 'Account Reports'].includes(view)) {
      return (
        <AccountsPage
          key={`acct-${view}-${navIntent?.paymentId || 'all'}`}
          user={user}
          navIntent={navIntent}
          view={{
            'Accounts Dashboard': 'dashboard',
            'Outstanding Bills': 'outstanding',
            'Patient Bills': 'bills',
            Transactions: 'transactions',
            Invoices: 'invoices',
            'Refund Management': 'refunds',
            Expenses: 'expenses',
            'Accounting Ledger': 'ledger',
            Reconciliation: 'reconciliation',
            'Account Reports': 'reports',
          }[view]}
        />
      )
    }
    const SETTINGS_DESC = {
      Appearance: 'Theme, layout, and language preferences',
      'Hospital Branding': 'Hospital profile, logo, contact info, and branding',
      'Roles & Permissions': 'Staff roles, custom roles, and permission matrix',
      'Payment Settings': 'Razorpay checkout, invoices, and billing policies',
      Notifications: 'Delivery logs and notification activity',
      'Notification Templates': 'Email and push message templates',
      'Notification Settings': 'Channel rules, push controls, and reminders',
      'Audit Logs': 'Security and administrative activity trail',
      'System Status': 'Integration readiness and enabled hospital modules',
    }
    if (!isSuperAdmin && currentNavItem?.id === 'Settings' && settingsLanding) {
      return (
        <section className="ws-shell">
          <header className="ws-header">
            <div>
              <span className="ws-eyebrow">{t('Hospital administration')}</span>
              <h1>{t('Settings')}</h1>
              <p className="ws-subtitle">{t('Choose a category to configure appearance, branding, payments, notifications, or audit logs.')}</p>
            </div>
          </header>
          <div className="ws-settings-grid">
            {(currentNavItem.tabs || []).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className="ws-settings-card"
                onClick={() => { setActiveTab(tab.id); setSettingsLanding(false) }}
              >
                <strong>{t(tab.label)}</strong>
                <span>{t(SETTINGS_DESC[tab.id] || 'Manage configuration')}</span>
              </button>
            ))}
            {user?.hospital?.id && (
              <button type="button" className="ws-settings-card" onClick={() => setQrOpen(true)}>
                <strong>{t('Patient QR Portal')}</strong>
                <span>{t('View, download, or print the hospital QR code for patients')}</span>
              </button>
            )}
          </div>
        </section>
      )
    }

    if (view === 'Appearance') return <CustomizationPage user={user} />
    if (view === 'Hospital Branding') return <BrandingPage user={user} />
    if (view === 'Payment Settings') return <PaymentSettingsPage user={user} />
    if (view === 'AI Assistant') return <AiAssistantSettingsPage user={user} />
    if (view === 'System Status') return <SystemStatusPanel />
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
          <button className="profile" onClick={() => setSignOutConfirmOpen(true)} title={t('Sign out')}>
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
            <LanguageSelector
              value={config.language}
              onChange={setLanguage}
              ariaLabel={t('Language')}
            />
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
                    <div style={{ padding: '8px 10px', borderBottom: '1px solid #e2e8f0' }}>
                      <PushNotificationsControl mode="staff" lang={config.language} compact />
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
            <button className="top-user" onClick={() => setSignOutConfirmOpen(true)} title={t('Sign out')}>
              <span className="profile-avatar">{user?.name?.[0] || 'A'}</span>
              <span>{user?.name?.split(' ')[0] || 'Admin'}</span>
              <LogOut size={14} />
            </button>
          </div>
        </header>
        {currentNavItem?.tabs?.length > 1 && !(currentNavItem?.id === 'Settings' && settingsLanding) && (
          <div className="subnav-bar" role="tablist" aria-label={t(currentNavItem.label)}>
            {!isSuperAdmin && currentNavItem?.id === 'Settings' && (
              <button
                type="button"
                className="subnav-tab"
                onClick={() => setSettingsLanding(true)}
              >
                ← {t('All Settings')}
              </button>
            )}
            {currentNavItem.tabs.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={currentTabId === tab.id}
                className={`subnav-tab ${currentTabId === tab.id ? 'is-active' : ''}`}
                onClick={() => { setActiveTab(tab.id); setSettingsLanding(false) }}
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
      {user?.mustChangePassword && user?.role !== 'hospital_admin' && (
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
      <ConfirmDialog
        isOpen={signOutConfirmOpen}
        onClose={() => setSignOutConfirmOpen(false)}
        onConfirm={async () => { setSignOutConfirmOpen(false); await unsubscribeCurrentDevice().catch(() => {}); await signOut() }}
        title={t('Sign out of your account?')}
        message={t('You will need to sign in again to access the workspace.')}
        confirmLabel={t('Sign out')}
      />
    </div>
  )
}

function SuperAdminOverview({ language = 'en', onOpenHospitals }) {
  const { t } = useCustomization()
  const [overview, setOverview] = useState(null)
  const [hospitals, setHospitals] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)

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
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <PreviousHistoryButton onClick={() => setHistoryOpen(true)} />
          <button className="primary-btn create-hospital-btn" onClick={onOpenHospitals}>
            <Plus size={16} /> {t('Manage hospitals')}
          </button>
        </div>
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
      <PreviousHistoryDrawer
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        role="super_admin"
        onNavigate={() => onOpenHospitals()}
      />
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

function AppRoutes() {
  return (
    <Suspense fallback={<div className="loading-screen"><Activity size={26} /><span>Loading...</span></div>}>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<PublicWebsite page="home" />} />
        <Route path="/privacy-policy" element={<PublicWebsite page="privacy" />} />
        <Route path="/terms-of-service" element={<PublicWebsite page="terms" />} />
        <Route path="/refund-policy" element={<PublicWebsite page="refund" />} />
        <Route path="/contact" element={<PublicWebsite page="contact" />} />
        <Route path="/about" element={<PublicWebsite page="about" />} />
        <Route path="/services" element={<PublicWebsite page="services" />} />
        <Route path="/pricing" element={<PublicWebsite page="services" />} />
        <Route path="/get-started" element={<PublicWebsite page="onboarding" />} />
        <Route path="/portal/:slug" element={<PatientPortal />} />
        <Route path="/login" element={<Login />} />
        <Route path="/dashboard" element={<DashboardGuard />} />
        <Route path="/dashboard/:section" element={<DashboardGuard />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

function ForcedAdminPasswordGate() {
  const { logout } = useAuth()
  const { t } = useCustomization()
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [saving, setSaving] = useState(false)

  async function submit(event) {
    event.preventDefault()
    if (form.newPassword.length < 10) { toast.error(t('New password must be at least 10 characters')); return }
    if (form.newPassword !== form.confirmPassword) { toast.error(t('Passwords do not match')); return }
    setSaving(true)
    try {
      await authService.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword })
      toast.success(t('Password updated. Please sign in with your new password.'))
      await logout()
    } catch (error) {
      toast.error(error.response?.data?.message || t('Could not update password'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="login-shell">
      <section className="login-panel" style={{ margin: '0 auto', width: '100%', maxWidth: 480 }}>
        <form className="login-form" onSubmit={submit}>
          <div className="welcome-mark"><Activity size={22} /></div>
          <span className="eyebrow">SECURITY CHECK</span>
          <h1>{t('Update temporary password')}</h1>
          <p className="muted">{t('Your account was issued a temporary password. Set a new password (minimum 10 characters) to continue.')}</p>
          <label>{t('Current temporary password')}<input type="password" required autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} /></label>
          <label>{t('New password')}<input type="password" required minLength={10} autoComplete="new-password" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} /></label>
          <label>{t('Confirm new password')}<input type="password" required minLength={10} autoComplete="new-password" value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} /></label>
          <button type="submit" className="primary-btn" disabled={saving}>{saving ? t('Saving...') : t('Update password')}</button>
          <button type="button" className="btn-secondary" style={{ marginTop: 8 }} onClick={logout}>{t('Sign out')}</button>
        </form>
      </section>
    </main>
  )
}

function DashboardGuard() {
  const { isAuthenticated, loading, user } = useAuth()
  if (loading) return <div className="loading-screen"><Activity size={26} /><span>Loading your workspace...</span></div>
  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.role === 'hospital_admin' && user?.mustChangePassword) return <ForcedAdminPasswordGate />
  return <Dashboard />
}

export default function App() {
  return <BrowserRouter><AuthProvider><CustomizationRoot /><Toaster position="top-right" /></AuthProvider></BrowserRouter>
}

function CustomizationRoot() {
  const { user } = useAuth()
  const scope = user?.role === 'super_admin' ? 'platform' : user?.hospital?.id || user?.hospital?._id || (user ? `user-${user.id}` : 'anonymous')
  const managed = user?.role === 'super_admin' || user?.role === 'hospital_admin'
  return <CustomizationProvider key={scope} scope={scope} managed={managed}><AppRoutes /></CustomizationProvider>
}
