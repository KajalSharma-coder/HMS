import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, CreditCard, Lock, ShieldCheck } from 'lucide-react'
import api from '../../services/api'
import './HospitalOnboardingWizard.css'

function formatInr(paise) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const STEPS = [
  '1. Plan',
  '2. Hospital',
  '3. Admin & OTP',
  '4. Review',
  '5. Payment',
  '6. Active',
]

export default function HospitalOnboardingWizard() {
  const [searchParams] = useSearchParams()
  const initialPlanId = searchParams.get('planId') || ''
  const initialCycle = searchParams.get('cycle') || 'monthly'

  const [step, setStep] = useState(1)
  const [plans, setPlans] = useState([])
  const [selectedPlanId, setSelectedPlanId] = useState(initialPlanId)
  const [billingCycle, setBillingCycle] = useState(initialCycle)
  const [quote, setQuote] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [hospital, setHospital] = useState({
    name: '',
    businessType: 'Multi-Specialty Hospital',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    pinCode: '',
    website: '',
    gstin: '',
    registrationNumber: '',
  })

  const [admin, setAdmin] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
  })

  const [sessionId, setSessionId] = useState('')
  const [ownershipToken, setOwnershipToken] = useState('')
  const [otp, setOtp] = useState('')
  const [emailVerified, setEmailVerified] = useState(false)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [enableAutopay, setEnableAutopay] = useState(false)
  const [welcomeData, setWelcomeData] = useState(null)

  useEffect(() => {
    let active = true
    api.get('/public/saas/plans')
      .then((res) => {
        if (!active) return
        const list = (res.data?.data?.plans || []).filter((p) => p.allowDirectPurchase)
        setPlans(list)
        if (!selectedPlanId && list.length > 0) {
          setSelectedPlanId(list[0].id)
        }
      })
      .catch(() => {
        if (active) setError('Unable to load published subscription plans.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [selectedPlanId])

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) || null

  useEffect(() => {
    if (!selectedPlanId) return
    let active = true
    api.post('/public/saas/quote', { planId: selectedPlanId, billingCycle })
      .then((res) => {
        if (active) setQuote(res.data?.data?.quote || null)
      })
      .catch(() => {})
    return () => { active = false }
  }, [selectedPlanId, billingCycle])

  const handleStartOnboarding = async (e) => {
    e.preventDefault()
    setError('')
    if (admin.password !== admin.confirmPassword) {
      setError('Administrator password and confirm password do not match.')
      return
    }
    setBusy(true)
    try {
      const res = await api.post('/public/saas/onboarding/start', {
        planId: selectedPlanId,
        billingCycle,
        enableAutopay,
        hospital,
        admin: {
          name: admin.name,
          email: admin.email,
          phone: admin.phone,
          password: admin.password,
        },
      })
      const d = res.data?.data
      setSessionId(d.sessionId)
      setOwnershipToken(d.ownershipToken)
      setQuote(d.quoteSnapshot)
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to start hospital registration.')
    } finally {
      setBusy(false)
    }
  }

  const handleVerifyOtp = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await api.post(`/public/saas/onboarding/${sessionId}/verify-email`, { otp }, {
        headers: { 'x-onboarding-token': ownershipToken },
      })
      setEmailVerified(true)
      setStep(4)
    } catch (err) {
      setError(err.response?.data?.message || 'Invalid verification code.')
    } finally {
      setBusy(false)
    }
  }

  const handleAcceptTerms = async () => {
    setError('')
    if (!termsAccepted) {
      setError('Please accept the Privacy Policy, Terms of Service, and Refund Policy.')
      return
    }
    setBusy(true)
    try {
      await api.post(`/public/saas/onboarding/${sessionId}/accept-terms`, { accepted: true }, {
        headers: { 'x-onboarding-token': ownershipToken },
      })
      setStep(5)
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to record terms acceptance.')
    } finally {
      setBusy(false)
    }
  }

  const handleCheckout = async (startTrial = false) => {
    setError('')
    setBusy(true)
    try {
      const res = await api.post(`/public/saas/onboarding/${sessionId}/checkout`, { startTrial }, {
        headers: { 'x-onboarding-token': ownershipToken },
      })
      const d = res.data?.data
      if (d?.trialActivated || d?.alreadyActive) {
        setWelcomeData(d)
        setStep(6)
        return
      }
      if (d?.simulated) {
        const vRes = await api.post(`/public/saas/onboarding/${sessionId}/verify-payment`, {
          simulatedSaasPaymentId: d.saasPaymentId,
        }, { headers: { 'x-onboarding-token': ownershipToken } })
        setWelcomeData(vRes.data?.data)
        setStep(6)
        return
      }
      if (!window.Razorpay) {
        const script = document.createElement('script')
        script.src = 'https://checkout.razorpay.com/v1/checkout.js'
        document.body.appendChild(script)
        await new Promise((r, rej) => { script.onload = r; script.onerror = rej })
      }
      const rzp = new window.Razorpay({
        key: d.keyId,
        amount: d.amount,
        currency: d.currency,
        name: 'DIGISKY — Careflow HMS',
        description: `${selectedPlan?.name || 'Careflow HMS'} Onboarding`,
        order_id: d.orderId,
        handler: async (resp) => {
          const vRes = await api.post(`/public/saas/onboarding/${sessionId}/verify-payment`, resp, {
            headers: { 'x-onboarding-token': ownershipToken },
          })
          setWelcomeData(vRes.data?.data)
          setStep(6)
        },
      })
      rzp.open()
    } catch (err) {
      setError(err.response?.data?.message || 'Payment initialization failed.')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <section className="onb-wrap">
        <div className="onb-shell">
          <div className="onb-card">Loading published plans and quote engine...</div>
        </div>
      </section>
    )
  }

  if (!plans.length && step === 1) {
    return (
      <section className="onb-wrap">
        <div className="onb-shell">
          <div className="onb-card">
            <div className="onb-card-head">
              <h2>Self-Service Plans Not Currently Published</h2>
              <p>Contact DIGISKY sales at info@digiskyit.com or +91 9119115813 for commercial onboarding and custom quotations.</p>
            </div>
            <div className="onb-actions">
              <Link to="/services" className="pub-btn-secondary">Back to Services &amp; Pricing</Link>
              <Link to="/contact" className="pub-btn-primary">Contact Sales</Link>
            </div>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="onb-wrap">
      <div className="onb-shell">
        <div className="onb-stepper" role="list" aria-label="Hospital registration steps">
          {STEPS.map((label, idx) => {
            const num = idx + 1
            const cls = num === step ? 'active' : num < step ? 'done' : ''
            return (
              <div key={label} className={`onb-step ${cls}`} role="listitem">
                <span>Step {num}</span>
                <strong>{label.replace(/^\d+\.\s*/, '')}</strong>
              </div>
            )
          })}
        </div>

        {error && <div className="onb-error" role="alert">{error}</div>}

        {step === 1 && (
          <div className="onb-card">
            <div className="onb-card-head">
              <h2>1. Select Subscription or License</h2>
              <p>Review server-calculated pricing, resource limits, setup fees, and applicable GST before registering.</p>
            </div>
            <div className="onb-form-grid">
              <div className="onb-field">
                <label htmlFor="onb-plan">Published Plan</label>
                <select id="onb-plan" className="onb-select" value={selectedPlanId} onChange={(e) => setSelectedPlanId(e.target.value)}>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.licensingModel.replace(/_/g, ' ')})</option>
                  ))}
                </select>
              </div>
              <div className="onb-field">
                <label htmlFor="onb-cycle">Billing Cycle</label>
                <select id="onb-cycle" className="onb-select" value={billingCycle} onChange={(e) => setBillingCycle(e.target.value)}>
                  {(selectedPlan?.supportedBillingCycles || ['monthly', 'quarterly', 'yearly']).map((c) => (
                    <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </div>
            </div>

            {quote && (
              <div className="onb-summary-box">
                <div className="onb-summary-row"><span>Software License ({quote.billingCycle.replace(/_/g, ' ')})</span><strong>{formatInr(quote.recurringPaise)}</strong></div>
                {quote.setupFeePaise > 0 && <div className="onb-summary-row"><span>One-Time Setup Fee (Initial Onboarding Only)</span><strong>{formatInr(quote.setupFeePaise)}</strong></div>}
                {quote.implementationFeePaise > 0 && <div className="onb-summary-row"><span>Implementation Charge</span><strong>{formatInr(quote.implementationFeePaise)}</strong></div>}
                <div className="onb-summary-row"><span>GST ({quote.gstRatePercent}%)</span><strong>{formatInr(quote.totalTaxPaise)}</strong></div>
                <div className="onb-summary-row total"><span>Total Payable Today (INR)</span><span>{formatInr(quote.totalPaise)}</span></div>
                <div className="onb-summary-row" style={{ fontSize: 12.5, opacity: 0.85 }}>
                  <span>License Duration</span>
                  <strong>{quote.billingCycle === 'one_time' ? 'Perpetual' : quote.billingCycle === 'yearly' ? '1 Calendar Year' : quote.billingCycle === 'quarterly' ? '3 Calendar Months' : '1 Calendar Month'}</strong>
                </div>
                {quote.billingCycle !== 'one_time' && quote.renewalTotalPaise > 0 && (
                  <div className="onb-summary-row" style={{ fontSize: 12.5, opacity: 0.85 }}>
                    <span>Next Renewal ({quote.nextRenewalAt ? new Date(quote.nextRenewalAt).toLocaleDateString('en-IN') : 'Next Cycle'})</span>
                    <strong>{formatInr(quote.renewalTotalPaise)} incl. GST (no setup fee)</strong>
                  </div>
                )}
              </div>
            )}

            <div className="onb-actions">
              <Link to="/services" className="pub-btn-secondary">Back to Pricing</Link>
              <button type="button" className="pub-btn-primary" onClick={() => setStep(2)}>Continue to Hospital Details</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="onb-card">
            <div className="onb-card-head">
              <h2>2. Hospital Information</h2>
              <p>Provide your hospital’s registered entity and contact details for tenant provisioning and GST invoicing.</p>
            </div>
            <div className="onb-form-grid">
              <div className="onb-field">
                <label htmlFor="h-name">Registered Hospital Name *</label>
                <input id="h-name" className="onb-input" required value={hospital.name} onChange={(e) => setHospital({ ...hospital, name: e.target.value })} />
              </div>
              <div className="onb-field">
                <label htmlFor="h-type">Business / Facility Type</label>
                <input id="h-type" className="onb-input" value={hospital.businessType} onChange={(e) => setHospital({ ...hospital, businessType: e.target.value })} />
              </div>
              <div className="onb-field">
                <label htmlFor="h-email">Official Email *</label>
                <input id="h-email" type="email" className="onb-input" required value={hospital.email} onChange={(e) => setHospital({ ...hospital, email: e.target.value })} />
              </div>
              <div className="onb-field">
                <label htmlFor="h-phone">Official Mobile Number *</label>
                <input id="h-phone" className="onb-input" required value={hospital.phone} onChange={(e) => setHospital({ ...hospital, phone: e.target.value })} />
              </div>
              <div className="onb-field full">
                <label htmlFor="h-addr">Complete Address *</label>
                <input id="h-addr" className="onb-input" required value={hospital.address} onChange={(e) => setHospital({ ...hospital, address: e.target.value })} />
              </div>
              <div className="onb-field">
                <label htmlFor="h-city">City *</label>
                <input id="h-city" className="onb-input" required value={hospital.city} onChange={(e) => setHospital({ ...hospital, city: e.target.value })} />
              </div>
              <div className="onb-field">
                <label htmlFor="h-state">State *</label>
                <input id="h-state" className="onb-input" required value={hospital.state} onChange={(e) => setHospital({ ...hospital, state: e.target.value })} />
              </div>
              <div className="onb-field">
                <label htmlFor="h-pin">PIN Code *</label>
                <input id="h-pin" className="onb-input" required value={hospital.pinCode} onChange={(e) => setHospital({ ...hospital, pinCode: e.target.value })} />
              </div>
              <div className="onb-field">
                <label htmlFor="h-gst">GSTIN (Optional)</label>
                <input id="h-gst" className="onb-input" value={hospital.gstin} onChange={(e) => setHospital({ ...hospital, gstin: e.target.value })} />
              </div>
            </div>
            <div className="onb-actions">
              <button type="button" className="pub-btn-secondary" onClick={() => setStep(1)}>Back</button>
              <button type="button" className="pub-btn-primary" onClick={() => setStep(3)}>Continue to Admin Account</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="onb-card">
            <div className="onb-card-head">
              <h2>3. Hospital Administrator &amp; Email Verification</h2>
              <p>Create your primary Hospital Admin credentials and verify your email address via one-time code.</p>
            </div>
            {!sessionId ? (
              <form onSubmit={handleStartOnboarding} className="onb-form-grid">
                <div className="onb-field">
                  <label htmlFor="a-name">Administrator Full Name *</label>
                  <input id="a-name" className="onb-input" required value={admin.name} onChange={(e) => setAdmin({ ...admin, name: e.target.value })} />
                </div>
                <div className="onb-field">
                  <label htmlFor="a-email">Administrator Email *</label>
                  <input id="a-email" type="email" className="onb-input" required value={admin.email} onChange={(e) => setAdmin({ ...admin, email: e.target.value })} />
                </div>
                <div className="onb-field">
                  <label htmlFor="a-phone">Administrator Mobile *</label>
                  <input id="a-phone" className="onb-input" required value={admin.phone} onChange={(e) => setAdmin({ ...admin, phone: e.target.value })} />
                </div>
                <div className="onb-field">
                  <label htmlFor="a-pass">Password (min 8 chars) *</label>
                  <input id="a-pass" type="password" minLength={8} className="onb-input" required value={admin.password} onChange={(e) => setAdmin({ ...admin, password: e.target.value })} />
                </div>
                <div className="onb-field full">
                  <label htmlFor="a-cpass">Confirm Password *</label>
                  <input id="a-cpass" type="password" minLength={8} className="onb-input" required value={admin.confirmPassword} onChange={(e) => setAdmin({ ...admin, confirmPassword: e.target.value })} />
                </div>
                <div className="onb-actions onb-field full" style={{ flexDirection: 'row' }}>
                  <button type="button" className="pub-btn-secondary" onClick={() => setStep(2)}>Back</button>
                  <button type="submit" className="pub-btn-primary" disabled={busy}>{busy ? 'Sending Code...' : 'Send Email Verification Code'}</button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="onb-form-grid">
                <div className="onb-field full">
                  <label htmlFor="a-otp">Enter 6-Digit Email Verification Code sent to {admin.email}</label>
                  <input id="a-otp" className="onb-input" required maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit OTP" />
                </div>
                <div className="onb-actions onb-field full" style={{ flexDirection: 'row' }}>
                  <button type="button" className="pub-btn-secondary" onClick={() => api.post(`/public/saas/onboarding/${sessionId}/resend-otp`, {}, { headers: { 'x-onboarding-token': ownershipToken } })}>Resend Code</button>
                  <button type="submit" className="pub-btn-primary" disabled={busy}>{busy ? 'Verifying...' : 'Verify Email & Continue'}</button>
                </div>
              </form>
            )}
          </div>
        )}

        {step === 4 && (
          <div className="onb-card">
            <div className="onb-card-head">
              <h2>4. Review &amp; License Agreement</h2>
              <p>Verify all hospital details, commercial breakdown, and applicable DIGISKY license policies.</p>
            </div>
            <div className="onb-summary-box">
              <div className="onb-summary-row"><span>Hospital</span><strong>{hospital.name} ({hospital.city}, {hospital.state})</strong></div>
              <div className="onb-summary-row"><span>Administrator</span><strong>{admin.name} ({admin.email}) {emailVerified ? '· Verified' : ''}</strong></div>
              <div className="onb-summary-row"><span>Plan &amp; Cycle</span><strong>{selectedPlan?.name} · {billingCycle.replace(/_/g, ' ')}</strong></div>
              <div className="onb-summary-row total"><span>Total Payable (incl. GST)</span><span>{formatInr(quote?.totalPaise)}</span></div>
            </div>
            {billingCycle !== 'one_time' && (
              <label className="onb-checkbox-label">
                <input type="checkbox" checked={enableAutopay} onChange={(e) => setEnableAutopay(e.target.checked)} />
                <span>Enable optional recurring AutoPay after activation (can be cancelled anytime without revoking paid validity).</span>
              </label>
            )}
            <label className="onb-checkbox-label">
              <input type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} />
              <span>
                I accept the <Link to="/terms-of-service" target="_blank">Terms of Service</Link>,{' '}
                <Link to="/privacy-policy" target="_blank">Privacy Policy</Link>, and{' '}
                <Link to="/refund-policy" target="_blank">Cancellation &amp; Refund Policy</Link>. Software licensing grants usage rights only; source code and intellectual property remain with DIGISKY.
              </span>
            </label>
            <div className="onb-actions">
              <button type="button" className="pub-btn-secondary" onClick={() => setStep(3)}>Back</button>
              <button type="button" className="pub-btn-primary" onClick={handleAcceptTerms} disabled={busy}>{busy ? 'Saving...' : 'Accept & Proceed to Payment'}</button>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="onb-card">
            <div className="onb-card-head">
              <h2>5. Secure DIGISKY Payment</h2>
              <p>Complete checkout via DIGISKY Razorpay or start your approved free trial if eligible.</p>
            </div>
            <div className="onb-summary-box">
              <div className="onb-summary-row"><span>Onboarding Session</span><strong>{sessionId}</strong></div>
              <div className="onb-summary-row total"><span>Amount Due</span><span>{formatInr(quote?.totalPaise)}</span></div>
            </div>
            <div className="onb-actions">
              <button type="button" className="pub-btn-secondary" onClick={() => setStep(4)}>Back</button>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {billingCycle !== 'one_time' && Number(quote?.trialDays || 0) > 0 && (
                  <button type="button" className="pub-btn-secondary" disabled={busy} onClick={() => handleCheckout(true)}>
                    <ShieldCheck size={16} /> Start {quote.trialDays}-Day Free Trial
                  </button>
                )}
                <button type="button" className="pub-btn-primary" disabled={busy} onClick={() => handleCheckout(false)}>
                  <CreditCard size={16} /> {busy ? 'Processing...' : `Pay ${formatInr(quote?.totalPaise)} & Activate`}
                </button>
              </div>
            </div>
            <p style={{ fontSize: 12.5, color: '#64748b', margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={13} /> Server-authoritative Razorpay verification. No clinical access is granted until payment or trial activation completes.
            </p>
          </div>
        )}

        {step === 6 && (
          <div className="onb-card">
            <div className="onb-card-head">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#047857' }}>
                <CheckCircle2 size={24} /> Hospital Workspace Activated
              </h2>
              <p>Your Careflow HMS hospital tenant, administrator account, entitlements, and software invoice are ready.</p>
            </div>
            <div className="onb-summary-box">
              <div className="onb-summary-row"><span>Hospital Code</span><strong>{welcomeData?.hospitalCode || 'Provisioned'}</strong></div>
              <div className="onb-summary-row"><span>Subscription ID</span><strong>{welcomeData?.subscriptionId || 'Active'}</strong></div>
              <div className="onb-summary-row"><span>Invoice Number</span><strong>{welcomeData?.invoiceNumber || 'Issued'}</strong></div>
              <div className="onb-summary-row"><span>Administrator Email</span><strong>{welcomeData?.adminEmail || admin.email}</strong></div>
            </div>
            <div className="onb-actions">
              <Link to="/services" className="pub-btn-secondary">Return to Website</Link>
              <Link to="/login" className="pub-btn-primary">Sign In to Hospital Workspace</Link>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

