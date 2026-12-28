import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  KeyRound,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useCustomization } from '../../customization/useCustomization'
import { formatDateTime as formatI18nDateTime } from '../../i18n/messages'
import './AccountsPage.css'

export default function PaymentSettingsPage({ user }) {
  const { config, t } = useCustomization()
  const formatDateTime = (val) => (val ? formatI18nDateTime(val, config.language) : t('Never'))
  const superAdmin = user?.role === 'super_admin'
  const [hospitals, setHospitals] = useState([])
  const [hospitalId, setHospitalId] = useState(user?.hospital?.id || '')

  // Tenant-specific Payment Gateway state
  const [gateway, setGateway] = useState(null)
  const [gwForm, setGwForm] = useState({
    provider: 'razorpay',
    mode: 'test',
    merchantAccountId: '',
    merchantName: '',
    keyId: '',
    keySecret: '',
    webhookSecret: '',
    liveApproved: false,
  })
  const [rotateOpen, setRotateOpen] = useState(false)
  const [rotateForm, setRotateForm] = useState({ keyId: '', keySecret: '', webhookSecret: '' })
  const [gwBusy, setGwBusy] = useState(false)
  const [testing, setTesting] = useState(false)

  // Super Admin oversight table
  const [overviewRows, setOverviewRows] = useState([])
  const [overviewBusy, setOverviewBusy] = useState(false)

  // Billing & Admission Advance Policy (preserved)
  const [settings, setSettings] = useState({
    enabled: false,
    mode: 'test',
    liveApproved: false,
    merchantAccountId: '',
    merchantName: '',
    settlementMode: 'unconfigured',
    platformFeePercent: 0,
    currency: 'INR',
    invoicePrefix: 'INV',
    refundApprovalRequired: true,
    admissionAdvance: { type: 'fixed', value: '' },
  })
  const [admissions, setAdmissions] = useState([])
  const [estimate, setEstimate] = useState({})
  const [busy, setBusy] = useState(false)

  const loadOverview = useCallback(async () => {
    if (!superAdmin) return
    setOverviewBusy(true)
    try {
      const { data } = await api.get('/payment-gateway/super-admin/overview')
      setOverviewRows(data.data?.hospitals || [])
    } catch {
      setOverviewRows([])
    } finally {
      setOverviewBusy(false)
    }
  }, [superAdmin])

  const loadHospitalGateway = useCallback(
    async (targetHospitalId) => {
      if (!targetHospitalId) return
      const scope = superAdmin ? `?hospitalId=${targetHospitalId}` : ''
      try {
        const { data } = await api.get(`/payment-gateway/settings${scope}`)
        const gw = data.data?.gateway
        setGateway(gw)
        if (gw) {
          const activeSlot = gw.mode === 'live' ? gw.live : gw.test
          setGwForm({
            provider: gw.provider || 'razorpay',
            mode: gw.mode || 'test',
            merchantAccountId: gw.merchantAccountId || '',
            merchantName: gw.merchantName || '',
            keyId: activeSlot?.keyId || '',
            keySecret: '',
            webhookSecret: '',
            liveApproved: Boolean(gw.liveApproved),
          })
        }
      } catch (e) {
        toast.error(e.response?.data?.message || t('Could not load payment gateway configuration'))
      }
    },
    [superAdmin, t]
  )

  useEffect(() => {
    api
      .get('/hospitals?limit=100')
      .then(({ data }) => {
        const list = data.data?.hospitals || []
        setHospitals(list)
        const first = list[0]
        setHospitalId((current) => current || first?._id || first?.id || '')
      })
      .catch(() => toast.error(t('Could not load hospitals')))
    if (superAdmin) loadOverview()
  }, [superAdmin, loadOverview, t])

  useEffect(() => {
    if (!hospitalId) return
    loadHospitalGateway(hospitalId)
    const scope = superAdmin ? `?hospitalId=${hospitalId}` : ''
    api
      .get(`/accounts/settings${scope}`)
      .then(({ data }) => {
        const p = data.data?.payment || {}
        setSettings({
          ...p,
          mode: p.mode || 'test',
          settlementMode: p.settlementMode || 'unconfigured',
          merchantAccountId: p.merchantAccountId || '',
          merchantName: p.merchantName || '',
          platformFeePercent: p.platformFeePercent ?? 0,
          admissionAdvance: {
            type: p.admissionAdvance?.type || 'fixed',
            value: p.admissionAdvance?.value ?? '',
          },
        })
      })
      .catch((e) => toast.error(e.response?.data?.message || t('Could not load billing settings')))

    const aScope = superAdmin ? `?hospital=${hospitalId}` : ''
    api
      .get(`/admissions${aScope}`)
      .then(({ data }) => setAdmissions(data.data?.admissions || []))
      .catch(() => setAdmissions([]))
  }, [hospitalId, superAdmin, loadHospitalGateway, t])

  async function saveGatewayConfig(event) {
    event.preventDefault()
    setGwBusy(true)
    try {
      const payload = {
        hospitalId: superAdmin ? hospitalId : undefined,
        provider: gwForm.provider,
        mode: gwForm.mode,
        merchantAccountId: gwForm.merchantAccountId,
        merchantName: gwForm.merchantName,
        keyId: gwForm.keyId,
        ...(gwForm.keySecret.trim() ? { keySecret: gwForm.keySecret.trim() } : {}),
        ...(gwForm.webhookSecret.trim() ? { webhookSecret: gwForm.webhookSecret.trim() } : {}),
        ...(superAdmin ? { liveApproved: gwForm.liveApproved } : {}),
      }
      const { data } = await api.put('/payment-gateway/settings', payload)
      setGateway(data.data.gateway)
      setGwForm((prev) => ({ ...prev, keySecret: '', webhookSecret: '' }))
      toast.success(t('Payment gateway configuration saved'))
      if (superAdmin) loadOverview()
    } catch (e) {
      toast.error(e.response?.data?.message || t('Could not save gateway configuration'))
    } finally {
      setGwBusy(false)
    }
  }

  async function testConnection() {
    setTesting(true)
    try {
      const { data } = await api.post('/payment-gateway/test-connection', {
        hospitalId: superAdmin ? hospitalId : undefined,
        provider: gwForm.provider,
        mode: gwForm.mode,
      })
      if (data.data?.gateway) setGateway(data.data.gateway)
      toast.success(data.message || t('Gateway connection verified'))
      if (superAdmin) loadOverview()
    } catch (e) {
      if (e.response?.data?.data?.gateway) setGateway(e.response.data.data.gateway)
      toast.error(e.response?.data?.message || t('Connection test failed'))
    } finally {
      setTesting(false)
    }
  }

  async function toggleGatewayEnabled(enable) {
    setGwBusy(true)
    try {
      const endpoint = enable ? '/payment-gateway/enable' : '/payment-gateway/disable'
      const { data } = await api.post(endpoint, {
        hospitalId: superAdmin ? hospitalId : undefined,
        provider: gwForm.provider,
      })
      setGateway(data.data.gateway)
      toast.success(t(enable ? 'Online payment gateway enabled' : 'Online payment gateway disabled'))
      if (superAdmin) loadOverview()
    } catch (e) {
      toast.error(e.response?.data?.message || t('Could not update gateway status'))
    } finally {
      setGwBusy(false)
    }
  }

  async function submitRotation(event) {
    event.preventDefault()
    setGwBusy(true)
    try {
      const { data } = await api.post('/payment-gateway/rotate', {
        hospitalId: superAdmin ? hospitalId : undefined,
        provider: gwForm.provider,
        mode: gwForm.mode,
        ...(rotateForm.keyId.trim() ? { keyId: rotateForm.keyId.trim() } : {}),
        ...(rotateForm.keySecret.trim() ? { keySecret: rotateForm.keySecret.trim() } : {}),
        ...(rotateForm.webhookSecret.trim() ? { webhookSecret: rotateForm.webhookSecret.trim() } : {}),
      })
      setGateway(data.data.gateway)
      setRotateForm({ keyId: '', keySecret: '', webhookSecret: '' })
      setRotateOpen(false)
      toast.success(`${t('Credentials rotated to')} v${data.data.gateway?.activeKeyVersion}`)
      if (superAdmin) loadOverview()
    } catch (e) {
      toast.error(e.response?.data?.message || t('Credential rotation failed'))
    } finally {
      setGwBusy(false)
    }
  }

  async function copyWebhookUrl() {
    const url = gateway?.webhookUrl || gateway?.webhookPath
    if (!url) return toast.error(t('Save configuration first to generate your hospital webhook URL'))
    try {
      await navigator.clipboard.writeText(url)
      toast.success(t('Webhook URL copied to clipboard'))
    } catch {
      toast.error(t('Copy failed — please copy manually'))
    }
  }

  async function toggleSuperAdminSuspend(targetHospitalId, currentlySuspended) {
    try {
      const action = currentlySuspended ? 'unsuspend' : 'suspend'
      await api.post(`/payment-gateway/super-admin/${targetHospitalId}/${action}`, {
        reason: currentlySuspended ? '' : 'Suspended by Super Admin oversight',
      })
      toast.success(t(currentlySuspended ? 'Hospital gateway unsuspended' : 'Hospital gateway suspended'))
      loadOverview()
      if (String(targetHospitalId) === String(hospitalId)) loadHospitalGateway(hospitalId)
    } catch (e) {
      toast.error(e.response?.data?.message || t('Action failed'))
    }
  }

  async function saveBillingPolicy(event) {
    event.preventDefault()
    setBusy(true)
    try {
      const { data } = await api.put('/accounts/settings', {
        ...settings,
        hospitalId: superAdmin ? hospitalId : undefined,
        admissionAdvance:
          settings.admissionAdvance.value === ''
            ? undefined
            : { type: settings.admissionAdvance.type, value: Number(settings.admissionAdvance.value) },
      })
      const p = data.data?.payment || {}
      setSettings({
        ...p,
        mode: p.mode || 'test',
        settlementMode: p.settlementMode || 'unconfigured',
        merchantAccountId: p.merchantAccountId || '',
        merchantName: p.merchantName || '',
        platformFeePercent: p.platformFeePercent ?? 0,
        admissionAdvance: {
          type: p.admissionAdvance?.type || 'fixed',
          value: p.admissionAdvance?.value ?? '',
        },
      })
      toast.success(t('Billing & advance policy saved'))
    } catch (e) {
      toast.error(e.response?.data?.message || t('Policy could not be saved'))
    } finally {
      setBusy(false)
    }
  }

  async function saveEstimate(id) {
    try {
      await api.patch(`/accounts/admissions/${id}/estimate`, {
        estimatedCharges: Number(estimate[id]),
        hospitalId: superAdmin ? hospitalId : undefined,
      })
      toast.success(t('Admission estimate saved'))
    } catch (e) {
      toast.error(e.response?.data?.message || t('Estimate could not be saved'))
    }
  }

  const activeSlot = gwForm.mode === 'live' ? gateway?.live : gateway?.test
  const isLive = gateway?.mode === 'live'

  return (
    <div className="accounts-page">
      <div className="accounts-heading">
        <div>
          <div className="date-line">
            <span className="status-dot" /> {t('MULTI-TENANT PAYMENT GATEWAY')}
          </div>
          <h1>{t('Payment Gateway & Billing Settings')}</h1>
          <p>
            {t("Configure this hospital's own merchant account. Patient collections route strictly to this hospital's configured gateway — never to a shared platform account.")}
          </p>
        </div>
        <span className="live-label">
          <i /> {t(isLive ? 'LIVE MODE' : 'TEST MODE')}
        </span>
      </div>

      {superAdmin && (
        <label className="payment-settings-hospital">
          {t('Select Hospital')}
          <select value={hospitalId} onChange={(e) => setHospitalId(e.target.value)}>
            {hospitals.map((h) => (
              <option key={h._id || h.id} value={h._id || h.id}>
                {h.name} · {h.code}
              </option>
            ))}
          </select>
        </label>
      )}

      {gateway?.suspendedBySuperAdmin && (
        <div className="pgw-alert pgw-alert-danger" role="alert">
          <ShieldAlert size={18} />
          <div>
            <strong>{t('Online Payments Suspended by Super Admin')}</strong>
            <div>{gateway.suspensionReason || t('Contact Careflow platform support to restore online checkout.')}</div>
          </div>
        </div>
      )}

      {/* Status Summary Strip */}
      <div className="pgw-status-grid">
        <div className="panel pgw-status-card">
          <span className="pgw-status-label">{t('Gateway Status')}</span>
          <strong className={gateway?.effectiveEnabled ? 'pgw-ok' : 'pgw-muted'}>
            {t(gateway?.effectiveEnabled ? 'Active & Accepting Payments' : gateway?.enabled ? 'Blocked / Incomplete' : 'Disabled')}
          </strong>
          <small>{t('Key Version')} v{gateway?.activeKeyVersion || 1}</small>
        </div>
        <div className="panel pgw-status-card">
          <span className="pgw-status-label">{t('Connection Verification')}</span>
          <strong className={gateway?.verificationStatus === 'verified' ? 'pgw-ok' : gateway?.verificationStatus === 'failed' ? 'pgw-err' : 'pgw-muted'}>
            {gateway?.verificationStatus === 'verified' && <CheckCircle2 size={15} />}
            {gateway?.verificationStatus === 'failed' && <XCircle size={15} />}
            {' '}
            {t(gateway?.verificationStatus || 'unconfigured')}
          </strong>
          <small>{t('Last verified')}: {formatDateTime(gateway?.lastVerifiedAt)}</small>
        </div>
        <div className="panel pgw-status-card">
          <span className="pgw-status-label">{t('Webhook Delivery')}</span>
          <strong className={gateway?.webhookStatus === 'verified' ? 'pgw-ok' : 'pgw-muted'}>
            {t(gateway?.webhookStatus || 'unconfigured')}
          </strong>
          <small>{t('Last webhook')}: {formatDateTime(gateway?.lastWebhookAt)}</small>
        </div>
      </div>

      {/* Hospital Gateway Credentials Form */}
      <form className="panel payment-settings-form pgw-form" onSubmit={saveGatewayConfig}>
        <div className="pgw-form-head">
          <div>
            <h3>{t('Hospital Payment Gateway (Razorpay)')}</h3>
            <p>{t('Secrets are encrypted at rest with AES-256-GCM and never returned to the browser.')}</p>
          </div>
          <div className="pgw-actions-inline">
            {gateway?.enabled ? (
              <button type="button" className="secondary-btn" disabled={gwBusy} onClick={() => toggleGatewayEnabled(false)}>
                <PauseCircle size={15} /> {t('Disable Gateway')}
              </button>
            ) : (
              <button
                type="button"
                className="primary-btn"
                disabled={gwBusy || gateway?.suspendedBySuperAdmin}
                onClick={() => toggleGatewayEnabled(true)}
              >
                <PlayCircle size={15} /> {t('Enable Gateway')}
              </button>
            )}
          </div>
        </div>

        <div className="pgw-grid-2">
          <label>
            {t('Payment Provider')}
            <select value={gwForm.provider} onChange={(e) => setGwForm({ ...gwForm, provider: e.target.value })}>
              <option value="razorpay">{t('Razorpay (Active)')}</option>
            </select>
          </label>
          <label>
            {t('Gateway Mode')}
            <select
              value={gwForm.mode}
              onChange={(e) => {
                const nextMode = e.target.value
                const slot = nextMode === 'live' ? gateway?.live : gateway?.test
                setGwForm({
                  ...gwForm,
                  mode: nextMode,
                  keyId: slot?.keyId || '',
                  keySecret: '',
                  webhookSecret: '',
                })
              }}
            >
              <option value="test">{t('Test Mode (rzp_test_*)')}</option>
              <option value="live" disabled={!gateway?.liveEnvironmentAllowed || (!gateway?.liveApproved && !superAdmin)}>
                {t('Live Mode (rzp_live_*)')}
              </option>
            </select>
          </label>
        </div>

        <div className="pgw-grid-2">
          <label>
            {t('Merchant Account ID')}
            <input
              maxLength="80"
              placeholder={t('acc_... or merchant ID')}
              value={gwForm.merchantAccountId}
              onChange={(e) => setGwForm({ ...gwForm, merchantAccountId: e.target.value })}
            />
          </label>
          <label>
            {t('Merchant Display / Legal Name')}
            <input
              maxLength="140"
              placeholder={t('Hospital legal entity name')}
              value={gwForm.merchantName}
              onChange={(e) => setGwForm({ ...gwForm, merchantName: e.target.value })}
            />
          </label>
        </div>

        <div className="pgw-grid-2">
          <label>
            {t(gwForm.mode === 'live' ? 'Live Key ID' : 'Test Key ID')}
            <input
              maxLength="120"
              autoComplete="off"
              placeholder={gwForm.mode === 'live' ? 'rzp_live_...' : 'rzp_test_...'}
              value={gwForm.keyId}
              onChange={(e) => setGwForm({ ...gwForm, keyId: e.target.value })}
            />
          </label>
          <label>
            {t(gwForm.mode === 'live' ? 'Live Key Secret' : 'Test Key Secret')}
            <input
              type="password"
              maxLength="200"
              autoComplete="new-password"
              placeholder={t(activeSlot?.hasKeySecret ? 'Configured (leave blank to keep existing)' : 'Enter Razorpay Key Secret')}
              value={gwForm.keySecret}
              onChange={(e) => setGwForm({ ...gwForm, keySecret: e.target.value })}
            />
          </label>
        </div>

        <div className="pgw-grid-2">
          <label>
            {t(gwForm.mode === 'live' ? 'Live Webhook Secret' : 'Test Webhook Secret')}
            <input
              type="password"
              maxLength="200"
              autoComplete="new-password"
              placeholder={t(activeSlot?.hasWebhookSecret ? 'Configured (leave blank to keep existing)' : 'Enter Razorpay Webhook Secret')}
              value={gwForm.webhookSecret}
              onChange={(e) => setGwForm({ ...gwForm, webhookSecret: e.target.value })}
            />
          </label>
          <label>
            {t('Hospital Webhook URL (Read-Only)')}
            <div className="pgw-copy-row">
              <input readOnly value={gateway?.webhookUrl || gateway?.webhookPath || t('Generated automatically')} />
              <button type="button" className="secondary-btn" onClick={copyWebhookUrl}>
                <Copy size={14} /> {t('Copy')}
              </button>
            </div>
          </label>
        </div>

        {superAdmin && (
          <label className="payment-toggle">
            <input
              type="checkbox"
              checked={Boolean(gwForm.liveApproved)}
              onChange={(e) => setGwForm({ ...gwForm, liveApproved: e.target.checked })}
            />
            {t('Super Admin approval for Live Mode')}
          </label>
        )}

        {gateway?.lastVerificationError && (
          <div className="pgw-alert pgw-alert-warn">
            <ShieldAlert size={16} /> {t('Last verification error')}: {gateway.lastVerificationError}
          </div>
        )}

        <div className="payment-config-note">
          <ShieldCheck size={16} />
          {t(
            gateway?.liveEnvironmentAllowed
              ? 'Production environment detected. Live Mode requires Super Admin approval and verified live credentials.'
              : 'Live payments are disabled in this staging/development environment.'
          )}
        </div>

        <div className="pgw-btn-row">
          <button type="submit" className="primary-btn" disabled={gwBusy}>
            <Save size={15} /> {t(gwBusy ? 'Saving…' : 'Save Configuration')}
          </button>
          <button type="button" className="secondary-btn" disabled={testing || !activeSlot?.configured} onClick={testConnection}>
            <Wifi size={15} /> {t(testing ? 'Testing…' : 'Test Connection')}
          </button>
          <button type="button" className="secondary-btn" disabled={!activeSlot?.configured} onClick={() => setRotateOpen((v) => !v)}>
            <KeyRound size={15} /> {t('Rotate Credentials')}
          </button>
        </div>
      </form>

      {rotateOpen && (
        <form className="panel payment-settings-form pgw-rotate-box" onSubmit={submitRotation}>
          <h3>{t('Rotate Gateway Credentials')} ({gwForm.mode.toUpperCase()})</h3>
          <p>{t('Previous credentials remain valid for webhooks & refunds during the 7-day rotation grace window.')}</p>
          <div className="pgw-grid-3">
            <label>
              {t('New Key ID (optional)')}
              <input
                autoComplete="off"
                placeholder={activeSlot?.keyId || t('Keep current Key ID')}
                value={rotateForm.keyId}
                onChange={(e) => setRotateForm({ ...rotateForm, keyId: e.target.value })}
              />
            </label>
            <label>
              {t('New Key Secret')}
              <input
                type="password"
                autoComplete="new-password"
                placeholder={t('New Key Secret')}
                value={rotateForm.keySecret}
                onChange={(e) => setRotateForm({ ...rotateForm, keySecret: e.target.value })}
              />
            </label>
            <label>
              {t('New Webhook Secret')}
              <input
                type="password"
                autoComplete="new-password"
                placeholder={t('New Webhook Secret')}
                value={rotateForm.webhookSecret}
                onChange={(e) => setRotateForm({ ...rotateForm, webhookSecret: e.target.value })}
              />
            </label>
          </div>
          <div className="pgw-btn-row">
            <button type="submit" className="primary-btn" disabled={gwBusy}>
              <RefreshCw size={15} /> {t('Confirm Rotation')}
            </button>
            <button type="button" className="secondary-btn" onClick={() => setRotateOpen(false)}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}

      {/* Super Admin Oversight Panel */}
      {superAdmin && (
        <section className="panel accounts-transactions">
          <div className="panel-header">
            <div>
              <h3>{t('Super Admin — Multi-Tenant Gateway Oversight')}</h3>
              <p>{t('Monitor hospital payment gateway readiness, webhook health, and suspend compromised gateways without exposing secrets.')}</p>
            </div>
            <button type="button" className="secondary-btn" disabled={overviewBusy} onClick={loadOverview}>
              <RefreshCw size={14} /> {t('Refresh')}
            </button>
          </div>
          <div className="accounts-table-wrap">
            <table className="accounts-table">
              <thead>
                <tr>
                  <th>{t('Hospital')}</th>
                  <th>{t('Provider & Mode')}</th>
                  <th>{t('Config & Verification')}</th>
                  <th>{t('Webhook')}</th>
                  <th>{t('Captured / Failed')}</th>
                  <th>{t('Last Verified')}</th>
                  <th>{t('Action')}</th>
                </tr>
              </thead>
              <tbody>
                {overviewRows.map((row) => {
                  const g = row.gateway
                  const h = row.hospital
                  return (
                    <tr key={h.id}>
                      <td>
                        <strong>{h.name}</strong>
                        <small>{h.code}</small>
                      </td>
                      <td>
                        {g.provider} · <strong>{g.mode}</strong>
                        <small>{t(g.suspendedBySuperAdmin ? 'SUSPENDED' : g.effectiveEnabled ? 'Enabled' : 'Disabled')}</small>
                      </td>
                      <td>
                        <span>{t(g.verificationStatus || 'unconfigured')}</span>
                        <small>{g.mode === 'live' ? g.live?.keyIdMasked || t('Not set') : g.test?.keyIdMasked || t('Not set')}</small>
                      </td>
                      <td>{t(g.webhookStatus || 'unconfigured')}</td>
                      <td>
                        {row.stats.capturedCount} {t('ok')} / {row.stats.failedCount} {t('failed')}
                      </td>
                      <td>{formatDateTime(g.lastVerifiedAt)}</td>
                      <td>
                        <button
                          type="button"
                          className={g.suspendedBySuperAdmin ? 'text-link' : 'text-link pgw-danger-link'}
                          onClick={() => toggleSuperAdminSuspend(h.id, g.suspendedBySuperAdmin)}
                        >
                          {t(g.suspendedBySuperAdmin ? 'Unsuspend' : 'Suspend')}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!overviewRows.length && <div className="chart-empty">{t('No hospitals found.')}</div>}
          </div>
        </section>
      )}

      {/* Preserved Billing Policy & Admission Estimates */}
      <form className="panel payment-settings-form pgw-form" onSubmit={saveBillingPolicy}>
        <div className="pgw-form-head">
          <div>
            <h3>{t('Invoice & Admission Advance Policy')}</h3>
            <p>{t('Configure receipt prefixes, refund approval workflow, and admission advance rules.')}</p>
          </div>
        </div>
        <div className="pgw-grid-2">
          <label>
            {t('Currency')}
            <input value="INR" disabled readOnly />
          </label>
          <label>
            {t('Invoice prefix')}
            <input
              maxLength="12"
              value={settings.invoicePrefix || 'INV'}
              onChange={(e) => setSettings({ ...settings, invoicePrefix: e.target.value })}
            />
          </label>
        </div>
        <label className="payment-toggle">
          <input
            type="checkbox"
            checked={settings.refundApprovalRequired !== false}
            onChange={(e) => setSettings({ ...settings, refundApprovalRequired: e.target.checked })}
          />
          {t('Require administrator refund approval')}
        </label>
        <div className="payment-policy-fields">
          <select
            value={settings.admissionAdvance?.type || 'fixed'}
            onChange={(e) =>
              setSettings({ ...settings, admissionAdvance: { ...settings.admissionAdvance, type: e.target.value } })
            }
          >
            <option value="fixed">{t('Fixed INR')}</option>
            <option value="percentage">{t('Percentage of estimate')}</option>
          </select>
          <input
            type="number"
            min="0.01"
            max={settings.admissionAdvance?.type === 'percentage' ? 100 : undefined}
            step="0.01"
            placeholder={t('Not configured')}
            value={settings.admissionAdvance?.value ?? ''}
            onChange={(e) =>
              setSettings({ ...settings, admissionAdvance: { ...settings.admissionAdvance, value: e.target.value } })
            }
          />
        </div>
        <button className="primary-btn" disabled={busy}>
          <Save size={15} /> {t(busy ? 'Saving…' : 'Save billing policy')}
        </button>
      </form>

      <section className="panel accounts-transactions">
        <div className="panel-header">
          <div>
            <h3>{t('Admission charge estimates')}</h3>
            <p>{t('Configure the total estimate before an advance can be calculated.')}</p>
          </div>
        </div>
        <div className="accounts-table-wrap">
          <table className="accounts-table">
            <thead>
              <tr>
                <th>{t('Admission')}</th>
                <th>{t('Patient')}</th>
                <th>{t('Status')}</th>
                <th>{t('Estimated total')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {admissions.map((a) => (
                <tr key={a._id}>
                  <td>{a.admissionId}</td>
                  <td>
                    {a.patient?.fullName}
                    <small>{a.patient?.patientId}</small>
                  </td>
                  <td>{t(a.status)}</td>
                  <td>
                    <input
                      className="estimate-input"
                      type="number"
                      min="0.01"
                      step="0.01"
                      defaultValue={a.estimatedChargesPaise ? a.estimatedChargesPaise / 100 : ''}
                      onChange={(e) => setEstimate({ ...estimate, [a._id]: e.target.value })}
                    />
                  </td>
                  <td>
                    <button type="button" className="text-link" disabled={!estimate[a._id]} onClick={() => saveEstimate(a.admissionId)}>
                      {t('Save estimate')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!admissions.length && <div className="chart-empty">{t('No admissions found.')}</div>}
        </div>
      </section>
    </div>
  )
}
