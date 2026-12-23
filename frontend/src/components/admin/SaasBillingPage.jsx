import { useCallback, useEffect, useState } from 'react'
import { CreditCard, Download, RefreshCw, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import './EmergencyPage.css'

function formatInr(paise) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatDate(v) {
  if (!v) return '—'
  try {
    return new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return String(v)
  }
}

export default function SaasBillingPage() {
  const { user } = useAuth()
  const isSuper = user?.role === 'super_admin'
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState(isSuper ? 'overview' : 'my')

  // Super Admin state
  const [overview, setOverview] = useState(null)
  const [hospitals, setHospitals] = useState([])
  const [planForm, setPlanForm] = useState({
    planCode: '',
    name: '',
    monthlyRupees: 4999,
    yearlyRupees: 49990,
    setupFeeRupees: 5000,
    trialDays: 14,
    graceDays: 7,
    gstRatePercent: 18,
    maxUsers: 25,
    maxDoctors: 10,
    maxBeds: 50,
    enabledModules: 'patients,appointments,doctors,staff,departments,tests,admissions,discharges,pharmacy,inventory,emergency,radiology,ot,bloodbank,insurance',
  })
  const [assignForm, setAssignForm] = useState({
    hospitalId: '',
    planId: '',
    billingCycle: 'monthly',
    discountPercent: 0,
    startWithTrial: true,
    includeSetupFee: true,
  })

  // Hospital Admin state
  const [myData, setMyData] = useState(null)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      if (isSuper) {
        const [ovRes, hospRes] = await Promise.all([
          api.get('/saas/overview'),
          api.get('/hospitals'),
        ])
        const ov = ovRes.data?.data || null
        setOverview(ov)
        const hList = hospRes.data?.data?.hospitals || hospRes.data?.data || []
        setHospitals(Array.isArray(hList) ? hList : [])
      } else {
        const myRes = await api.get('/saas/my-subscription')
        setMyData(myRes.data?.data || null)
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load DIGISKY SaaS billing')
    } finally {
      setLoading(false)
    }
  }, [isSuper])

  useEffect(() => { void loadAll() }, [loadAll])

  const handleCreatePlan = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/saas/plans', {
        planCode: planForm.planCode,
        name: planForm.name,
        monthlyPaise: Math.round(Number(planForm.monthlyRupees || 0) * 100),
        yearlyPaise: Math.round(Number(planForm.yearlyRupees || 0) * 100),
        setupFeePaise: Math.round(Number(planForm.setupFeeRupees || 0) * 100),
        trialDays: Number(planForm.trialDays || 14),
        graceDays: Number(planForm.graceDays || 7),
        gstRatePercent: Number(planForm.gstRatePercent || 18),
        maxUsers: Number(planForm.maxUsers || 25),
        maxDoctors: Number(planForm.maxDoctors || 10),
        maxBeds: Number(planForm.maxBeds || 50),
        enabledModules: planForm.enabledModules.split(',').map((s) => s.trim()).filter(Boolean),
      })
      toast.success('Subscription plan created')
      setPlanForm((p) => ({ ...p, planCode: '', name: '' }))
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create plan')
    } finally {
      setSaving(false)
    }
  }

  const handleAssignSubscription = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.post('/saas/subscriptions/assign', {
        hospitalId: assignForm.hospitalId,
        planId: assignForm.planId,
        billingCycle: assignForm.billingCycle,
        customPricingEnabled: Number(assignForm.discountPercent) > 0,
        discountPercent: Number(assignForm.discountPercent || 0),
        startWithTrial: assignForm.startWithTrial,
        includeSetupFee: assignForm.includeSetupFee,
      })
      toast.success('Hospital subscription assigned')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to assign subscription')
    } finally {
      setSaving(false)
    }
  }

  const handleHospitalPayNow = async (invoiceId = '') => {
    setSaving(true)
    try {
      const res = await api.post('/saas/my-subscription/pay', { invoiceId })
      const order = res.data?.data
      if (order?.simulated) {
        await api.post('/saas/my-subscription/verify', { simulatedSaasPaymentId: order.saasPaymentId })
        toast.success(`Simulated SaaS payment completed (${order.invoiceNumber})`)
        await loadAll()
        return
      }
      if (!window.Razorpay) {
        const script = document.createElement('script')
        script.src = 'https://checkout.razorpay.com/v1/checkout.js'
        document.body.appendChild(script)
        await new Promise((r, rej) => { script.onload = r; script.onerror = rej })
      }
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'DIGISKY — Careflow HMS',
        description: `Software License (${order.invoiceNumber})`,
        order_id: order.orderId,
        handler: async (resp) => {
          await api.post('/saas/my-subscription/verify', resp)
          toast.success('DIGISKY SaaS payment verified')
          await loadAll()
        },
      })
      rzp.open()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to start DIGISKY payment')
    } finally {
      setSaving(false)
    }
  }

  const handleAuthorizeAutopay = async () => {
    setSaving(true)
    try {
      const res = await api.post('/saas/my-subscription/authorize-autopay')
      const data = res.data?.data
      if (!window.Razorpay) {
        const script = document.createElement('script')
        script.src = 'https://checkout.razorpay.com/v1/checkout.js'
        document.body.appendChild(script)
        await new Promise((r, rej) => { script.onload = r; script.onerror = rej })
      }
      const rzp = new window.Razorpay({
        key: data.keyId,
        subscription_id: data.razorpaySubscriptionId,
        name: 'DIGISKY — Careflow HMS',
        description: 'Authorize Careflow HMS Auto-Renewal',
        handler: async (resp) => {
          await api.post('/saas/my-subscription/verify', resp)
          toast.success('AutoPay mandate authorized')
          await loadAll()
        },
      })
      rzp.open()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to authorize AutoPay')
    } finally {
      setSaving(false)
    }
  }

  const handleCancelSubscription = async () => {
    setSaving(true)
    try {
      await api.post('/saas/my-subscription/cancel', { atPeriodEnd: true })
      toast.success('Subscription scheduled for cancellation at period end')
      await loadAll()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel subscription')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="emg-page">
      <div className="emg-header">
        <div>
          <h1><CreditCard size={18} style={{ verticalAlign: 'text-bottom' }} /> {isSuper ? 'DIGISKY Subscriptions & Licensing' : 'My Subscription & Licensing'}</h1>
          <p>{isSuper ? 'Platform SaaS plans, hospital licenses, MRR/ARR, and DIGISKY software invoices (separate from patient payments).' : 'Current Careflow HMS license plan, usage limits, renewal schedule, and DIGISKY software invoices.'}</p>
        </div>
        <div className="emg-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}><RefreshCw size={15} /> Refresh</button>
        </div>
      </div>

      {isSuper ? (
        <>
          <div className="emg-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'overview'} className={`emg-tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>Revenue &amp; Subscriptions</button>
            <button type="button" role="tab" aria-selected={tab === 'plans'} className={`emg-tab ${tab === 'plans' ? 'active' : ''}`} onClick={() => setTab('plans')}>Plans &amp; Assignment</button>
            <button type="button" role="tab" aria-selected={tab === 'invoices'} className={`emg-tab ${tab === 'invoices' ? 'active' : ''}`} onClick={() => setTab('invoices')}>SaaS Invoices &amp; Audit</button>
          </div>

          {tab === 'overview' && overview && (
            <>
              <div className="emg-kpi-grid">
                <div className="emg-kpi"><span>MRR</span><strong>{formatInr(overview.metrics.mrrPaise)}</strong></div>
                <div className="emg-kpi"><span>ARR</span><strong>{formatInr(overview.metrics.arrPaise)}</strong></div>
                <div className="emg-kpi"><span>Collected Revenue</span><strong>{formatInr(overview.metrics.totalCollectedPaise)}</strong></div>
                <div className="emg-kpi"><span>Outstanding Invoices</span><strong>{overview.metrics.outstandingInvoicesCount}</strong><small>{formatInr(overview.metrics.outstandingBalancePaise)}</small></div>
                <div className="emg-kpi"><span>Active / Trialing</span><strong>{overview.metrics.counts.active} / {overview.metrics.counts.trialing}</strong></div>
                <div className="emg-kpi"><span>DIGISKY Gateway</span><strong>{overview.gateway.mode.toUpperCase()}</strong><small>{overview.gateway.configured ? overview.gateway.keyIdMasked : 'Not Configured'}</small></div>
              </div>

              <div className="emg-table-wrap" style={{ marginTop: 16 }}>
                <table className="emg-table">
                  <thead><tr><th>Subscription ID</th><th>Hospital</th><th>Plan</th><th>Cycle</th><th>Status</th><th>AutoPay</th><th>Next Renewal</th></tr></thead>
                  <tbody>
                    {overview.subscriptions.length === 0 ? <tr><td colSpan={7}>No hospital subscriptions assigned yet.</td></tr> : overview.subscriptions.map((s) => (
                      <tr key={s._id}>
                        <td><strong>{s.subscriptionId}</strong></td>
                        <td>{s.hospital?.name} ({s.hospital?.code})</td>
                        <td>{s.plan?.name}</td>
                        <td>{s.billingCycle}</td>
                        <td><span className="emg-status-pill">{s.status.replace(/_/g, ' ')}</span></td>
                        <td>{s.mandateStatus}</td>
                        <td>{formatDate(s.nextRenewalAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'plans' && overview && (
            <div className="emg-grid-2">
              <form className="emg-card" onSubmit={handleCreatePlan}>
                <h3>Create Subscription Plan</h3>
                <label>Plan Code <input type="text" required placeholder="GROWTH_2026" value={planForm.planCode} onChange={(e) => setPlanForm({ ...planForm, planCode: e.target.value })} /></label>
                <label>Plan Name <input type="text" required placeholder="Growth Hospital Plan" value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} /></label>
                <label>Monthly Fee (INR) <input type="number" min={0} value={planForm.monthlyRupees} onChange={(e) => setPlanForm({ ...planForm, monthlyRupees: e.target.value })} /></label>
                <label>Yearly Fee (INR) <input type="number" min={0} value={planForm.yearlyRupees} onChange={(e) => setPlanForm({ ...planForm, yearlyRupees: e.target.value })} /></label>
                <label>Setup Fee (INR) <input type="number" min={0} value={planForm.setupFeeRupees} onChange={(e) => setPlanForm({ ...planForm, setupFeeRupees: e.target.value })} /></label>
                <label>GST % <input type="number" min={0} max={28} value={planForm.gstRatePercent} onChange={(e) => setPlanForm({ ...planForm, gstRatePercent: e.target.value })} /></label>
                <label>Max Doctors <input type="number" min={1} value={planForm.maxDoctors} onChange={(e) => setPlanForm({ ...planForm, maxDoctors: e.target.value })} /></label>
                <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{saving ? 'Saving...' : 'Create Plan'}</button>
              </form>

              <form className="emg-card" onSubmit={handleAssignSubscription}>
                <h3>Assign Plan to Hospital</h3>
                <label>Hospital
                  <select required value={assignForm.hospitalId} onChange={(e) => setAssignForm({ ...assignForm, hospitalId: e.target.value })}>
                    <option value="">Select hospital</option>
                    {hospitals.map((h) => <option key={h._id} value={h._id}>{h.name} ({h.code})</option>)}
                  </select>
                </label>
                <label>Subscription Plan
                  <select required value={assignForm.planId} onChange={(e) => setAssignForm({ ...assignForm, planId: e.target.value })}>
                    <option value="">Select plan</option>
                    {overview.plans.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.planCode})</option>)}
                  </select>
                </label>
                <label>Billing Cycle
                  <select value={assignForm.billingCycle} onChange={(e) => setAssignForm({ ...assignForm, billingCycle: e.target.value })}>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </label>
                <label>Hospital Discount (%) <input type="number" min={0} max={100} value={assignForm.discountPercent} onChange={(e) => setAssignForm({ ...assignForm, discountPercent: e.target.value })} /></label>
                <button type="submit" className="primary-btn" style={{ marginTop: 12 }} disabled={saving}>{saving ? 'Assigning...' : 'Assign Subscription'}</button>
              </form>
            </div>
          )}

          {tab === 'invoices' && overview && (
            <div className="emg-grid-2">
              <div className="emg-table-wrap">
                <table className="emg-table">
                  <thead><tr><th>Invoice</th><th>Hospital</th><th>Total</th><th>Status</th><th>PDF</th></tr></thead>
                  <tbody>
                    {overview.invoices.length === 0 ? <tr><td colSpan={5}>No SaaS invoices yet.</td></tr> : overview.invoices.map((inv) => (
                      <tr key={inv._id}>
                        <td><strong>{inv.invoiceNumber}</strong></td>
                        <td>{inv.hospital?.name}</td>
                        <td>{formatInr(inv.totalPaise)}</td>
                        <td><span className="emg-status-pill">{inv.status}</span></td>
                        <td><a className="btn-secondary" href={`/api/v1/saas/invoices/${inv._id}.pdf`} target="_blank" rel="noreferrer"><Download size={14} /></a></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="emg-table-wrap">
                <table className="emg-table">
                  <thead><tr><th>Event</th><th>Hospital</th><th>Summary</th><th>Date</th></tr></thead>
                  <tbody>
                    {overview.events.slice(0, 20).map((ev) => (
                      <tr key={ev._id}>
                        <td><strong>{ev.eventType}</strong></td>
                        <td>{ev.hospital?.code || '—'}</td>
                        <td>{ev.summary}</td>
                        <td>{formatDate(ev.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        myData && (
          <>
            <div className="emg-kpi-grid">
              <div className="emg-kpi"><span>Current Plan</span><strong>{myData.entitlement?.planName}</strong><small>{myData.entitlement?.planCode}</small></div>
              <div className="emg-kpi"><span>License Status</span><strong>{String(myData.entitlement?.status || '').replace(/_/g, ' ')}</strong><small>{myData.entitlement?.inGrace ? 'Grace period active' : 'Clinical records always accessible'}</small></div>
              <div className="emg-kpi"><span>Next Renewal</span><strong>{formatDate(myData.entitlement?.nextRenewalAt)}</strong><small>AutoPay: {myData.subscription?.mandateStatus || 'none'}</small></div>
              <div className="emg-kpi"><span>Doctors Usage</span><strong>{myData.entitlement?.usage?.doctors ?? 0} / {myData.entitlement?.limits?.maxDoctors ?? '—'}</strong></div>
              <div className="emg-kpi"><span>Staff Users</span><strong>{myData.entitlement?.usage?.users ?? 0} / {myData.entitlement?.limits?.maxUsers ?? '—'}</strong></div>
              <div className="emg-kpi"><span>Beds Capacity</span><strong>{myData.entitlement?.usage?.beds ?? 0} / {myData.entitlement?.limits?.maxBeds ?? '—'}</strong></div>
            </div>

            <div className="emg-card" style={{ marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <ShieldCheck size={18} color="#0f766e" />
              <button type="button" className="primary-btn" onClick={() => handleHospitalPayNow()} disabled={saving}>Pay Now / Renew</button>
              {myData.subscription?.mandateStatus === 'authorized' ? (
                <span className="emg-status-pill" aria-label="AutoPay Authorized">AutoPay Authorized</span>
              ) : (
                <button type="button" className="btn-secondary" onClick={handleAuthorizeAutopay} disabled={saving || myData.subscription?.mandateStatus === 'pending'}>
                  {myData.subscription?.mandateStatus === 'pending' ? 'AutoPay Pending...' : 'Authorize AutoPay'}
                </button>
              )}
              {myData.subscription && myData.subscription.status !== 'cancelled' && (
                <button type="button" className="btn-secondary" onClick={handleCancelSubscription} disabled={saving}>Cancel at Period End</button>
              )}
            </div>

            <div className="emg-table-wrap" style={{ marginTop: 16 }}>
              <table className="emg-table">
                <thead><tr><th>DIGISKY Invoice</th><th>Period</th><th>Total</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {(!myData.invoices || myData.invoices.length === 0) ? <tr><td colSpan={6}>No DIGISKY invoices issued yet.</td></tr> : myData.invoices.map((inv) => (
                    <tr key={inv._id}>
                      <td><strong>{inv.invoiceNumber}</strong></td>
                      <td>{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</td>
                      <td>{formatInr(inv.totalPaise)}</td>
                      <td>{formatInr(inv.balancePaise)}</td>
                      <td><span className="emg-status-pill">{inv.status}</span></td>
                      <td style={{ display: 'flex', gap: 8 }}>
                        <a className="btn-secondary" href={`/api/v1/saas/my-subscription/invoices/${inv._id}.pdf`} target="_blank" rel="noreferrer"><Download size={14} /> PDF</a>
                        {inv.balancePaise > 0 && <button type="button" className="primary-btn" onClick={() => handleHospitalPayNow(inv._id)} disabled={saving}>Pay</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      )}
    </div>
  )
}

