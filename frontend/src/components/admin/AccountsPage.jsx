import { Suspense, lazy, useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, CreditCard, Search, RefreshCw, WalletCards, Download, Plus, Eye, X } from 'lucide-react'
import api from '../../services/api'
import './AccountsPage.css'
import './date-filter-focus.css'
import './AccountsLocalization.css'
import { useCustomization } from '../../customization/useCustomization'
import { formatCurrency, formatDateTime, formatNumber } from '../../i18n/messages'
import { PAYMENT_MODES } from '../../config/clinicalAndPayment'
import { translate } from '../../i18n/messages'
import toast from 'react-hot-toast'
const tr = (key, values) => translate(document.documentElement.lang, key, values)

const money = (value, language = 'en', currency = 'INR') => formatCurrency(Number(value || 0), language, currency)
const labels = { captured: 'Captured', pending: 'Pending', unpaid: 'Unpaid', partially_paid: 'Partially paid', paid: 'Paid', created: 'Created', authorized: 'Authorized', failed: 'Failed', refunded: 'Refunded', partially_refunded: 'Partially refunded', requested: 'Requested', approved: 'Approved', processing: 'Processing', processed: 'Processed', rejected: 'Rejected' }
const serviceLabels = { appointment: 'Appointment', test_booking: 'Test booking', admission: 'Admission', revisit: 'Revisit', discharge: 'Discharge', pharmacy_sale: 'Pharmacy sale', patient_bill: 'Patient bill' }
const BILLING_CATEGORY_OPTIONS = [
  { value: 'self_pay', label: 'Self-Pay / Cash' },
  { value: 'health_insurance', label: 'Health Insurance' },
  { value: 'tpa_cashless', label: 'TPA / Cashless' },
  { value: 'government_scheme', label: 'Government Scheme' },
  { value: 'corporate_sponsored', label: 'Corporate Sponsored' },
  { value: 'charity_sponsored', label: 'Charity / Sponsored' },
  { value: 'other', label: 'Other' },
]
const ARRIVAL_SOURCE_OPTIONS = [
  { value: 'self_walk_in', label: 'Self / Walk-in' },
  { value: 'doctor_referral', label: 'Doctor Referral' },
  { value: 'hospital_referral', label: 'Hospital / Clinic Referral' },
  { value: 'ambulance', label: 'Ambulance / Emergency' },
  { value: 'other', label: 'Other' },
]
const PAYER_CATEGORY_OPTIONS = [
  { value: 'patient_attendant', label: 'Patient / Attendant' },
  { value: 'insurance_tpa', label: 'Insurance Company / TPA' },
  { value: 'government_scheme', label: 'Government Health Scheme' },
  { value: 'corporate_employer', label: 'Corporate / Employer' },
  { value: 'charity_sponsor', label: 'Charity / Sponsor' },
  { value: 'other_authorized', label: 'Other Authorized Payer' },
]
function paymentModeLabel(mode, language = 'en') {
  const m = PAYMENT_MODES.find((x) => x.value === mode)
  if (m) {
    const tLabel = translate(language, m.label)
    return language === 'hi' && tLabel === m.label ? m.labelHi : tLabel
  }
  const extra = { razorpay: 'Razorpay', mock: 'Simulated Test', simulated_test: 'Simulated Test', card: 'Card' }
  return extra[mode] || (mode ? mode.replace(/_/g, ' ') : '—')
}
const INSURER_PAYER_SET = new Set(['insurance_tpa', 'government_scheme', 'corporate_employer', 'charity_sponsor'])
function applicablePayersForRow(row) {
  if (!row || row.serviceType !== 'patient_bill') {
    return [{ value: 'patient_attendant', label: 'Patient / Attendant' }]
  }
  const opts = []
  const patBal = Number(row.patientBalancePaise ?? row.patientResponsibilityPaise ?? row.balancePaise ?? row.amountPaise ?? 0)
  const insBal = Number(row.insurerBalancePaise ?? row.insurerReceivablePaise ?? 0)
  if (patBal > 0 || insBal <= 0) opts.push({ value: 'patient_attendant', label: 'Patient / Attendant' })
  if (insBal > 0) {
    const map = {
      health_insurance: { value: 'insurance_tpa', label: 'Insurance Company / TPA' },
      tpa_cashless: { value: 'insurance_tpa', label: 'Insurance Company / TPA' },
      government_scheme: { value: 'government_scheme', label: 'Government Health Scheme' },
      corporate_sponsored: { value: 'corporate_employer', label: 'Corporate / Employer' },
      charity_sponsored: { value: 'charity_sponsor', label: 'Charity / Sponsor' },
    }
    opts.push(map[row.billingCategory] || { value: 'insurance_tpa', label: 'Insurance Company / TPA' })
  }
  if (row.billingCategory === 'other' || opts.length === 0) {
    opts.push({ value: 'other_authorized', label: 'Other Authorized Payer' })
  }
  return opts
}
function payerRemainingPaiseForRow(row, payerCat) {
  if (!row) return 0
  if (row.serviceType !== 'patient_bill') return Number(row.balancePaise ?? row.amountPaise ?? 0)
  if (payerCat === 'patient_attendant') return Math.max(0, Number(row.patientBalancePaise ?? row.balancePaise ?? 0))
  if (INSURER_PAYER_SET.has(payerCat)) return Math.max(0, Number(row.insurerBalancePaise ?? row.insurerReceivablePaise ?? 0))
  return Math.max(0, Number(row.balancePaise ?? row.amountPaise ?? 0))
}
const statusLabels = { created: 'Created', pending: 'Pending', authorized: 'Authorized', captured: 'Captured', failed: 'Failed', partially_refunded: 'Partially refunded', refunded: 'Refunded', requested: 'Requested', approved: 'Approved', processing: 'Processing', processed: 'Processed', rejected: 'Rejected' }
const accountsError = (error, fallback) => {
  const message = String(error?.response?.data?.message || error?.message || fallback)
  const translated = tr(message)
  return document.documentElement.lang && document.documentElement.lang !== 'en' && translated === message ? tr(fallback) : translated
}
const AccountsCharts = lazy(() => import('./AccountsCharts'))
const headings = { dashboard: 'Accounts dashboard', outstanding: 'Outstanding bills', bills: 'Patient bills', transactions: 'Transactions', invoices: 'Invoices', refunds: 'Refund management', expenses: 'Expenses', reconciliation: 'Reconciliation', reports: 'Financial reports', ledger: 'Accounting ledger' }

export default function AccountsPage({ view = 'dashboard', user, navIntent = null }) {
  const { config } = useCustomization()
  const language = config.language
  const timeZone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const currency = user?.hospital?.settings?.currency || 'INR'
  const canManage = user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes('accounts:manage')
  const [summary, setSummary] = useState(null); const [rows, setRows] = useState([]); const [reconciliation, setReconciliation] = useState(null); const [exceptions, setExceptions] = useState([])
  const [resolveTarget, setResolveTarget] = useState(null); const [resolveForm, setResolveForm] = useState({ resolution: 'refunded', note: '' })
  const [refundTarget, setRefundTarget] = useState(null); const [refundForm, setRefundForm] = useState({ amount: '', reason: '' }); const [refundSaving, setRefundSaving] = useState(false); const [refundDecisionId, setRefundDecisionId] = useState('')
  const [collectTarget, setCollectTarget] = useState(null); const [collectForm, setCollectForm] = useState({ payerCategory: 'patient_attendant', payerName: '', amount: '', paymentMethod: 'cash', referenceNumber: '', transactionDate: '', evidenceNote: '', idempotencyKey: '' }); const [collectSaving, setCollectSaving] = useState(false)
  const [expenseForm, setExpenseForm] = useState({ category: '', amount: '', paymentMethod: 'cash', referenceNumber: '', description: '' }); const [expenseSaving, setExpenseSaving] = useState(false)
  const [billingCategoryFilter, setBillingCategoryFilter] = useState('all')
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all')
  const [payerCategoryFilter, setPayerCategoryFilter] = useState('all')
  const [paymentModeFilter, setPaymentModeFilter] = useState('all')
  const [txViewTarget, setTxViewTarget] = useState(null)
  const [invoiceViewTarget, setInvoiceViewTarget] = useState(null)
  const [createBillOpen, setCreateBillOpen] = useState(false)
  const [billSaving, setBillSaving] = useState(false)
  const [billViewTarget, setBillViewTarget] = useState(null)
  const [patientSearchQ, setPatientSearchQ] = useState('')
  const [patientOptions, setPatientOptions] = useState([])
  const [encounterOptions, setEncounterOptions] = useState([])
  const [billForm, setBillForm] = useState(() => ({
    patientId: '',
    encounterKey: '',
    encounterType: 'other',
    encounterId: '',
    encounterRef: '',
    visitType: 'opd',
    arrivalSource: 'self_walk_in',
    arrivalSourceDetails: '',
    billingCategory: 'self_pay',
    providerName: '',
    policyNumber: '',
    membershipId: '',
    authorizationRef: '',
    claimStatus: 'not_submitted',
    approvedCoverageRupees: '',
    billDate: new Date().toISOString().slice(0, 10),
    dueDate: '',
    discountRupees: '',
    discountReason: '',
    taxRatePercent: 0,
    notes: '',
    lineItems: [{ description: '', quantity: 1, unitRateRupees: '' }],
  }))
  const [refresh, setRefresh] = useState(0)
  const [search, setSearch] = useState(navIntent?.paymentId || ''); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [hospitals,setHospitals]=useState([]);const [hospitalId,setHospitalId]=useState('');const [serviceType,setServiceType]=useState('');const [status,setStatus]=useState('');const [from,setFrom]=useState('');const [to,setTo]=useState('')
  const invalidDateRange = Boolean(from && to && from > to)
  useEffect(()=>{if(user?.role==='super_admin')api.get('/hospitals?limit=100').then(({data})=>setHospitals(data.data.hospitals)).catch(()=>{})},[user?.role])
  useEffect(() => {
    let live = true
    if (invalidDateRange) {
      // oxlint-disable-next-line react/set-state-in-effect
      setError('Start date cannot be after end date')
      setLoading(false)
      return () => { live = false }
    }
    // oxlint-disable-next-line react/set-state-in-effect
    setLoading(true); setError('')
    const params=new URLSearchParams();if(hospitalId)params.set('hospitalId',hospitalId);if(serviceType)params.set('serviceType',serviceType);if(status)params.set('status',status);if(from)params.set('from',from);if(to)params.set('to',to);if(['outstanding','bills'].includes(view)&&billingCategoryFilter&&billingCategoryFilter!=='all')params.set('billingCategory',billingCategoryFilter);if(view==='bills'&&paymentStatusFilter&&paymentStatusFilter!=='all')params.set('paymentStatus',paymentStatusFilter);if(['transactions','invoices'].includes(view)&&payerCategoryFilter&&payerCategoryFilter!=='all')params.set('payerCategory',payerCategoryFilter);if(['transactions','invoices'].includes(view)&&paymentModeFilter&&paymentModeFilter!=='all')params.set('paymentMode',paymentModeFilter);const query=params.toString()?`?${params}`:''
    const summaryRequest = api.get(`/accounts/summary${query}`)
    const path = { outstanding: `/accounts/outstanding${query}`, bills: `/accounts/bills${query}`, transactions: `/accounts/transactions?limit=100${query?`&${params}`:''}`, invoices: `/accounts/invoices?limit=100${query?`&${params}`:''}`, refunds: `/accounts/refunds${query}`, expenses: `/accounts/expenses${query}`, ledger: `/accounts/ledger${query}`, reconciliation: `/accounts/reconciliation/exceptions${query}` }[view]
    const dataRequest = path ? api.get(path) : Promise.resolve({ data: { data: {} } })
    const reconciliationRequest = (view === 'reports' || view === 'reconciliation') ? api.get(`/accounts/reconciliation${query}`) : Promise.resolve({ data: { data: null } })
    Promise.allSettled([summaryRequest, dataRequest, reconciliationRequest]).then(([summaryResult, dataResult, reconciliationResult]) => {
      if (!live) return
      if (summaryResult.status === 'fulfilled') setSummary(summaryResult.value.data.data)
      else setError(accountsError(summaryResult.reason, 'Could not load accounts data'))
      if (dataResult.status === 'fulfilled') {
        const result = dataResult.value.data.data
        setRows(result.bills || result.expenses || result.transactions || result.invoices || result.refunds || result.entries || [])
        setExceptions(result.exceptions || [])
      } else setError(accountsError(dataResult.reason, 'Could not load accounts data'))
      if (reconciliationResult.status === 'fulfilled') setReconciliation(reconciliationResult.value.data.data)
      else setError(accountsError(reconciliationResult.reason, 'Could not load reconciliation report'))
    }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [view,hospitalId,serviceType,status,from,to,billingCategoryFilter,paymentStatusFilter,payerCategoryFilter,paymentModeFilter,refresh])
  const visible = rows.filter((row) => JSON.stringify(row).toLowerCase().includes(search.toLowerCase()))
  const cards = [
    ['Online collections', summary?.onlineCollections, CreditCard, `${formatNumber(summary?.successfulTransactions || 0, language)} successful · Settled: ${money(summary?.verifiedSettledAmount, language, currency)}`],
    ['Verified collections', summary?.grossCollections, ArrowUpRight, `Today ${money(summary?.todayCollections, language, currency)} · Month ${money(summary?.monthlyCollections, language, currency)} · Net ${money(summary?.netCollections, language, currency)}`],
    ['Pending payments', summary?.pendingPayments, RefreshCw, `${formatNumber(summary?.pendingTransactions || 0, language)} pending · ${formatNumber(summary?.failedPayments || 0, language)} failed`],
    ['Net cash flow', summary?.netCashFlow, WalletCards, `Refunded ${money(summary?.totalRefunds, language, currency)} (${formatNumber(summary?.refundedTransactions || 0, language)}) · Expenses ${money(summary?.expenses, language, currency)}`],
  ]
  async function reconcilePayment(row) {
    try {
      const { data } = await api.post(`/accounts/reconciliation/payments/${encodeURIComponent(row._id || row.paymentId)}/sync`, {
        hospitalId: hospitalId || undefined,
      })
      const outcome = data.data?.outcome || 'synced'
      toast.success(tr(`Reconciliation completed (${outcome})`))
      setRefresh((v) => v + 1)
      if (txViewTarget?.transaction?._id === row._id) openTxView(row._id)
    } catch (e) {
      toast.error(accountsError(e, 'Manual reconciliation failed'))
    }
  }
  async function exportTransactionsCsv() {
    try {
      const sp = new URLSearchParams()
      if (hospitalId) sp.set('hospitalId', hospitalId)
      if (serviceType) sp.set('serviceType', serviceType)
      if (status) sp.set('status', status)
      if (payerCategoryFilter && payerCategoryFilter !== 'all') sp.set('payerCategory', payerCategoryFilter)
      if (paymentModeFilter && paymentModeFilter !== 'all') sp.set('paymentMode', paymentModeFilter)
      if (from) sp.set('from', from)
      if (to) sp.set('to', to)
      const { data } = await api.get(`/accounts/transactions/export.csv?${sp}`, { responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const a = document.createElement('a')
      a.href = url
      a.download = 'careflow-transactions.csv'
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast.error(accountsError(e, 'CSV export failed'))
    }
  }
  async function downloadInvoice(id, name) { try { const { data } = await api.get(`/accounts/invoices/${id}.pdf`, { responseType: 'blob' }); const url = URL.createObjectURL(data); const a = document.createElement('a'); a.href = url; a.download = `${name || 'invoice'}.pdf`; a.click(); URL.revokeObjectURL(url) } catch (e) { setError(accountsError(e, 'Invoice download failed')) } }
  async function downloadBillPdf(id, name) { try { const { data } = await api.get(`/accounts/bills/${id}.pdf`, { responseType: 'blob' }); const url = URL.createObjectURL(data); const a = document.createElement('a'); a.href = url; a.download = `${name || 'bill'}.pdf`; a.click(); URL.revokeObjectURL(url) } catch (e) { setError(accountsError(e, 'Bill PDF download failed')) } }
  async function openBillView(id) { try { const { data } = await api.get(`/accounts/bills/${id}`); setBillViewTarget(data.data.bill) } catch (e) { setError(accountsError(e, 'Could not load bill details')) } }
  async function openTxView(id) { try { const { data } = await api.get(`/accounts/transactions/${id}`); setTxViewTarget(data.data) } catch (e) { setError(accountsError(e, 'Could not load transaction details')) } }
  async function openInvoiceView(id) { try { const { data } = await api.get(`/accounts/invoices/${id}`); setInvoiceViewTarget(data.data.invoice) } catch (e) { setError(accountsError(e, 'Could not load invoice details')) } }
  async function searchPatientsForBill(q) {
    setPatientSearchQ(q)
    try {
      const sp = new URLSearchParams({ limit: '15' })
      if (q.trim()) sp.set('search', q.trim())
      if (hospitalId) sp.set('hospitalId', hospitalId)
      const { data } = await api.get(`/patients?${sp}`)
      setPatientOptions(data.data?.patients || [])
    } catch { setPatientOptions([]) }
  }
  async function selectBillPatient(pid) {
    setBillForm((prev) => ({ ...prev, patientId: pid, encounterKey: '', encounterType: 'other', encounterId: '', encounterRef: '' }))
    setEncounterOptions([])
    if (!pid) return
    try {
      const sp = hospitalId ? `?hospitalId=${hospitalId}` : ''
      const { data } = await api.get(`/accounts/patients/${pid}/encounters${sp}`)
      const p = data.data?.patient
      setEncounterOptions(data.data?.encounters || [])
      if (p) {
        setBillForm((prev) => ({
          ...prev,
          patientId: pid,
          arrivalSource: p.arrivalSource || prev.arrivalSource,
          arrivalSourceDetails: p.arrivalSourceDetails || '',
          billingCategory: p.billingCategory || 'self_pay',
          providerName: p.billingInsurance?.providerName || '',
          policyNumber: p.billingInsurance?.policyNumber || '',
          membershipId: p.billingInsurance?.membershipId || '',
          authorizationRef: p.billingInsurance?.authorizationRef || '',
          claimStatus: p.billingInsurance?.claimStatus || 'not_submitted',
        }))
      }
    } catch { setEncounterOptions([]) }
  }
  async function submitCreateBill(event) {
    event.preventDefault()
    if (billSaving) return
    if (!billForm.patientId) {
      setError(tr('Please select a patient'))
      return
    }
    const validItems = billForm.lineItems.filter((li) => String(li.description || '').trim().length >= 2 && Number(li.quantity || 0) >= 1 && Number(li.unitRateRupees || 0) >= 0)
    if (!validItems.length) {
      setError(tr('Please add at least one valid line item'))
      return
    }
    const sub = validItems.reduce((s, li) => s + ((Number(li.quantity || 0) * Number(li.unitRateRupees || 0)) || 0), 0)
    const disc = canManage ? Math.min(sub, Math.max(0, Number(billForm.discountRupees || 0))) : 0
    const tax = Math.max(0, sub - disc) * (Math.max(0, Number(billForm.taxRatePercent || 0)) / 100)
    if (sub - disc + tax <= 0) {
      setError(tr('Total payable must be greater than zero'))
      return
    }
    setBillSaving(true)
    setError('')
    try {
      const safeBillingCategory = BILLING_CATEGORY_OPTIONS.some((o) => o.value === billForm.billingCategory) ? billForm.billingCategory : 'self_pay'
      const safeArrivalSource = ARRIVAL_SOURCE_OPTIONS.some((o) => o.value === billForm.arrivalSource) ? billForm.arrivalSource : 'self_walk_in'
      const payload = {
        hospitalId: hospitalId || undefined,
        patientId: billForm.patientId,
        encounterType: billForm.encounterType,
        encounterId: billForm.encounterId,
        encounterRef: billForm.encounterRef,
        visitType: billForm.visitType,
        arrivalSource: safeArrivalSource,
        arrivalSourceDetails: billForm.arrivalSourceDetails,
        billingCategory: safeBillingCategory,
        insuranceDetails: {
          providerName: billForm.providerName,
          policyNumber: billForm.policyNumber,
          membershipId: billForm.membershipId,
          authorizationRef: billForm.authorizationRef,
          claimStatus: billForm.claimStatus,
          approvedCoveragePaise: billForm.approvedCoverageRupees ? Math.round(Number(billForm.approvedCoverageRupees) * 100) : 0,
        },
        billDate: billForm.billDate || undefined,
        dueDate: billForm.dueDate || undefined,
        discountPaise: canManage && billForm.discountRupees ? Math.round(Number(billForm.discountRupees) * 100) : 0,
        discountReason: billForm.discountReason,
        taxRatePercent: Number(billForm.taxRatePercent || 0),
        notes: billForm.notes,
        lineItems: validItems.map((li) => ({
          description: String(li.description).trim(),
          quantity: Math.max(1, Math.round(Number(li.quantity || 1))),
          unitRatePaise: Math.round(Number(li.unitRateRupees || 0) * 100),
        })),
      }
      await api.post('/accounts/bills', payload)
      toast.success(tr('Patient bill created'))
      setCreateBillOpen(false)
      setBillForm((prev) => ({
        ...prev,
        patientId: '',
        encounterKey: '',
        encounterType: 'other',
        encounterId: '',
        encounterRef: '',
        discountRupees: '',
        discountReason: '',
        notes: '',
        lineItems: [{ description: '', quantity: 1, unitRateRupees: '' }],
      }))
      setRefresh((x) => x + 1)
    } catch (e) {
      setError(accountsError(e, 'Could not create patient bill'))
    } finally {
      setBillSaving(false)
    }
  }
  function requestRefund(row) {
    const maxRupees = ((row.amountPaise || 0) / 100).toFixed(2)
    setRefundTarget(row)
    setRefundForm({ amount: maxRupees, reason: '' })
  }
  async function submitRefundRequest(e) {
    e.preventDefault()
    if (!refundTarget || refundSaving) return
    const amountNum = Number(refundForm.amount)
    const maxRupees = (refundTarget.amountPaise || 0) / 100
    if (!Number.isFinite(amountNum) || amountNum <= 0 || amountNum > maxRupees) {
      setError(tr('Enter a valid refund amount up to {amount}', { amount: money(maxRupees, language, currency) }))
      return
    }
    if (String(refundForm.reason || '').trim().length < 3) {
      setError(tr('Refund reason must be at least 3 characters'))
      return
    }
    setRefundSaving(true)
    try {
      await api.post('/accounts/refunds', {
        paymentId: refundTarget._id,
        amountPaise: Math.round(amountNum * 100),
        reason: refundForm.reason.trim(),
      })
      setError('')
      toast.success(tr('Refund request submitted.'))
      setRefundTarget(null)
      setRefundForm({ amount: '', reason: '' })
      setRefresh((value) => value + 1)
    } catch (err) {
      setError(accountsError(err, 'Refund request failed'))
    } finally {
      setRefundSaving(false)
    }
  }
  async function decideRefund(row, decision) {
    if (refundDecisionId) return
    setRefundDecisionId(row._id)
    try {
      const { data } = await api.post(`/accounts/refunds/${row._id}/${decision}`, {})
      setError('')
      toast.success(data.alreadyHandled ? tr(data.message || 'Refund already processed.') : tr(decision === 'approve' ? 'Refund approved.' : 'Refund rejected.'))
      setRefresh((value) => value + 1)
    } catch (e) {
      setError(accountsError(e, 'Refund update failed'))
    } finally {
      setRefundDecisionId('')
    }
  }
  function openCollectModal(row) {
    const opts = applicablePayersForRow(row)
    const defaultPayer = opts[0]?.value || 'patient_attendant'
    const remPaise = payerRemainingPaiseForRow(row, defaultPayer)
    const isIns = INSURER_PAYER_SET.has(defaultPayer)
    setCollectTarget(row)
    setCollectForm({
      payerCategory: defaultPayer,
      payerName: isIns ? (row.insuranceDetails?.providerName || '') : (row.patient?.fullName || ''),
      amount: (remPaise / 100).toFixed(2),
      paymentMethod: isIns ? 'bank_transfer' : 'cash',
      referenceNumber: isIns ? '' : `OFF-${Date.now().toString().slice(-6)}`,
      transactionDate: new Date().toISOString().slice(0, 10),
      evidenceNote: '',
      idempotencyKey: `off-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    })
  }
  async function submitOfflinePayment(e) {
    e.preventDefault()
    if (!collectTarget || collectSaving) return
    const amountNum = Number(collectForm.amount)
    if (!Number.isFinite(amountNum) || amountNum <= 0) { setError(tr('Enter a valid payment amount')); return }
    const maxPaise = payerRemainingPaiseForRow(collectTarget, collectForm.payerCategory)
    const amountPaise = Math.round(amountNum * 100)
    if (amountPaise > maxPaise) {
      setError(tr('Offline payment exceeds the outstanding balance'))
      return
    }
    const isIns = INSURER_PAYER_SET.has(collectForm.payerCategory)
    if ((collectForm.paymentMethod !== 'cash' || isIns) && String(collectForm.referenceNumber || '').trim().length < 3) {
      setError(tr('Settlement / UTR reference required'))
      return
    }
    if (isIns && String(collectForm.evidenceNote || '').trim().length < 3) {
      setError(tr('Enter authorization or settlement evidence note'))
      return
    }
    setCollectSaving(true)
    setError('')
    try {
      await api.post('/accounts/offline-payments', {
        patientId: collectTarget.patient?._id || collectTarget.patient?.id,
        serviceType: collectTarget.serviceType,
        serviceReference: collectTarget.id,
        amountPaise,
        paymentMethod: collectForm.paymentMethod,
        payerCategory: collectForm.payerCategory,
        payerName: String(collectForm.payerName || '').trim(),
        referenceNumber: collectForm.referenceNumber.trim(),
        transactionDate: collectForm.transactionDate || undefined,
        evidenceNote: collectForm.evidenceNote?.trim() || undefined,
        idempotencyKey: collectForm.idempotencyKey || undefined,
        hospitalId: hospitalId || undefined,
      })
      toast.success(tr('Payment collected'))
      setCollectTarget(null)
      setCollectForm({ payerCategory: 'patient_attendant', payerName: '', amount: '', paymentMethod: 'cash', referenceNumber: '', transactionDate: '', evidenceNote: '', idempotencyKey: '' })
      setRefresh((v) => v + 1)
    } catch (err) {
      setError(accountsError(err, 'Could not record payment'))
    } finally {
      setCollectSaving(false)
    }
  }
  async function submitExpense(e) {
    e.preventDefault()
    if (expenseSaving) return
    const amountNum = Number(expenseForm.amount)
    if (!Number.isFinite(amountNum) || amountNum <= 0) { setError(tr('Enter a valid expense amount')); return }
    setExpenseSaving(true)
    try {
      await api.post('/accounts/expenses', {
        category: expenseForm.category.trim(),
        amountPaise: Math.round(amountNum * 100),
        paymentMethod: expenseForm.paymentMethod,
        referenceNumber: expenseForm.referenceNumber.trim(),
        description: expenseForm.description.trim(),
        hospitalId: hospitalId || undefined,
      })
      toast.success(tr('Expense recorded'))
      setExpenseForm({ category: '', amount: '', paymentMethod: 'cash', referenceNumber: '', description: '' })
      setRefresh((v) => v + 1)
    } catch (err) {
      setError(accountsError(err, 'Could not record expense'))
    } finally {
      setExpenseSaving(false)
    }
  }
  async function approveExpense(row) {
    try {
      await api.post(`/accounts/expenses/${row._id}/approve`, { hospitalId: hospitalId || undefined })
      toast.success(tr('Expense approved'))
      setRefresh((v) => v + 1)
    } catch (err) {
      setError(accountsError(err, 'Could not approve expense'))
    }
  }
  async function resolveException(e) {
    e.preventDefault()
    if (!resolveTarget || String(resolveForm.note || '').trim().length < 3) { setError(tr('Resolution and note are required')); return }
    try {
      await api.post(`/accounts/reconciliation/exceptions/${encodeURIComponent(resolveTarget.paymentId)}/resolve`, {
        resolution: resolveForm.resolution,
        note: resolveForm.note.trim(),
        hospitalId: hospitalId || undefined,
      })
      toast.success(tr('Reconciliation exception resolved.'))
      setResolveTarget(null)
      setResolveForm({ resolution: 'refunded', note: '' })
      setRefresh((value) => value + 1)
    } catch (err) {
      setError(accountsError(err, 'Could not resolve reconciliation exception'))
    }
  }
  return <div className="accounts-page">
    <div className="accounts-heading"><div><div className="date-line"><span className="status-dot"/> {tr("FINANCIAL OPERATIONS")}</div><h1>{tr(headings[view] || headings.dashboard)}</h1><p>{tr("Verified financial records for your hospital workspace. Collections are not profit.")}</p></div><span className="live-label"><i/> {currency}</span></div>
    <div className="accounts-filters">{user?.role==='super_admin'&&<select aria-label={tr("Hospital filter")} value={hospitalId} onChange={e=>setHospitalId(e.target.value)}><option value="">{tr("All hospitals")}</option>{hospitals.map(h=><option key={h._id||h.id} value={h._id||h.id}>{h.name}</option>)}</select>}<select aria-label={tr("Service filter")} value={serviceType} onChange={e=>setServiceType(e.target.value)}><option value="">{tr("All services")}</option>{Object.entries(serviceLabels).map(([value,label])=><option key={value} value={value}>{tr(label)}</option>)}</select>{['transactions','refunds'].includes(view)&&<select aria-label={tr("Status filter")} value={status} onChange={e=>setStatus(e.target.value)}><option value="">{tr("All statuses")}</option>{Object.entries(statusLabels).map(([value,label])=><option key={value} value={value}>{tr(label)}</option>)}</select>}<label>{tr("From")}<input className="date-filter-focus" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>{tr("To")}<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>{(hospitalId || serviceType || status || from || to) && <button type="button" className="secondary-btn" onClick={() => { setHospitalId(''); setServiceType(''); setStatus(''); setFrom(''); setTo('') }}>{tr("Reset filters")}</button>}</div>
    {error && <div className="accounts-error" role="alert">{error}</div>}
    {(view === 'dashboard' || view === 'reports') && <section className="accounts-stats">{cards.map(([label, value, Icon, note]) => <article className="stat-card" key={label}><div className="stat-top"><span>{tr(label)}</span><span className="stat-icon teal"><Icon size={18}/></span></div><div className="stat-number">{loading ? '…' : label === 'Failed payments' ? formatNumber(Number(value || 0), language) : money(value, language, currency)}</div><div className="stat-foot"><span className="stat-dot"/>{tr(note)}</div></article>)}</section>}
    {(view === 'dashboard' || view === 'reports') && summary && <Suspense fallback={<div className="chart-empty">{tr('Loading revenue charts…')}</div>}><AccountsCharts summary={summary} timeZone={timeZone} currency={currency}/></Suspense>}
    {(view === 'reports' || view === 'reconciliation') && <section className="panel accounts-reconciliation"><h3>{tr("Ledger reconciliation")}</h3>{reconciliation ? <><b className={reconciliation.status === 'reconciled' ? 'reconcile-ok' : 'reconcile-alert'}>{tr(reconciliation.status === 'reconciled' ? 'Reconciled' : 'Discrepancies found')}</b>{reconciliation.discrepancies?.map((d) => <p key={d.type}>{tr(({payment_ledger:'Payment and ledger totals differ',refund_ledger:'Refund and ledger totals differ',invoice_payment:'Invoice and payment totals differ',captured_payment_missing_gateway_reference:'Captured payment is missing a gateway reference',processed_refund_missing_gateway_reference:'Processed refund is missing a gateway reference'})[d.type] || 'Financial reconciliation discrepancy')}{d.count ? ` (${formatNumber(d.count, language)})` : ''}</p>)}</> : tr('Loading report…')}</section>}
    {view === 'reconciliation' && (
      <section className="panel accounts-transactions">
        <div className="panel-header">
          <div>
            <h3>{tr('Reconciliation exceptions')}</h3>
            <p>{tr('Review payment discrepancies and record audited financial resolutions.')}</p>
          </div>
          <label className="accounts-search"><Search size={16}/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Search exceptions')} /></label>
        </div>
        {resolveTarget && (
          <form className="accounts-resolve-form" onSubmit={resolveException} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', padding: '12px', marginBottom: '12px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
            <strong>{resolveTarget.paymentId} · {money((resolveTarget.amountPaise || 0) / 100, language, currency)}</strong>
            <select aria-label={tr('Resolution action')} value={resolveForm.resolution} onChange={(e) => setResolveForm({ ...resolveForm, resolution: e.target.value })}>
              <option value="refunded">{tr('Refunded')}</option>
              <option value="credited">{tr('Credited')}</option>
              <option value="adjusted">{tr('Adjusted')}</option>
            </select>
            <input required minLength={3} maxLength={500} placeholder={tr('Audit resolution note (required)')} value={resolveForm.note} onChange={(e) => setResolveForm({ ...resolveForm, note: e.target.value })} style={{ flex: '1 1 240px' }} />
            <button type="submit" className="primary-btn">{tr('Confirm resolution')}</button>
            <button type="button" className="btn-secondary" onClick={() => setResolveTarget(null)}>{tr('Cancel')}</button>
          </form>
        )}
        {loading ? <div className="chart-empty" role="status">{tr('Loading records…')}</div> : !exceptions.filter((ex) => JSON.stringify(ex).toLowerCase().includes(search.toLowerCase())).length ? <div className="chart-empty">{tr('No reconciliation exceptions recorded.')}</div> : (
          <div className="accounts-table-wrap">
            <table className="accounts-table">
              <thead>
                <tr>
                  <th>{tr('Payment')}</th>
                  <th>{tr('Patient')}</th>
                  <th>{tr('Service')}</th>
                  <th>{tr('Amount')}</th>
                  <th>{tr('Discrepancy & Audit Timeline')}</th>
                  <th>{tr('Status')}</th>
                  <th>{tr('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {exceptions.filter((ex) => JSON.stringify(ex).toLowerCase().includes(search.toLowerCase())).map((ex) => {
                  const exEvent = (ex.timeline || []).find((e) => e.status === 'reconciliation_exception')
                  const resEvent = (ex.timeline || []).find((e) => e.status === 'reconciliation_resolved')
                  return (
                    <tr key={ex._id || ex.paymentId}>
                      <td><b>{ex.paymentId}</b><small>{ex.gatewayPaymentId || ex.gatewayOrderId || '—'}</small></td>
                      <td>{ex.patient?.fullName || '—'}<small>{ex.patient?.patientId || ''}</small></td>
                      <td>{tr(serviceLabels[ex.serviceType] || ex.serviceType || '')}</td>
                      <td>{money((ex.amountPaise || 0) / 100, language, currency)}</td>
                      <td>
                        <div>{exEvent?.note || exEvent?.source || tr('Gateway reconciliation exception')}</div>
                        {resEvent && <small style={{ color: '#0f766e' }}>{resEvent.note}</small>}
                      </td>
                      <td>
                        <span className={`payment-badge ${ex.resolved ? 'captured' : 'pending'}`}>
                          {tr(ex.resolutionState === 'resolved' ? 'Resolved' : ex.resolutionState === 'partially_resolved' ? 'Partially resolved' : ex.resolutionState === 'processing' ? 'Processing' : 'Pending')}
                        </span>
                        {!ex.resolved && ex.unresolvedAmountPaise > 0 && ex.unresolvedAmountPaise < (ex.amountPaise || 0) && (
                          <small style={{ display: 'block', marginTop: 4 }}>{tr('Remaining')}: {money(ex.unresolvedAmountPaise / 100, language, currency)}</small>
                        )}
                      </td>
                      <td>
                        {!ex.resolved && canManage && (
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button type="button" className="text-link" onClick={() => { setResolveTarget(ex); setResolveForm({ resolution: 'refunded', note: '' }) }}>{tr('Resolve')}</button>
                            {['captured', 'partially_refunded'].includes(ex.status) && <button type="button" className="text-link" onClick={() => requestRefund(ex)}>{tr('Request refund')}</button>}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    )}
    {view === 'expenses' && (
      <section className="panel accounts-transactions" style={{ marginBottom: 16 }}>
        <div className="panel-header">
          <div>
            <h3>{tr('Record expense')}</h3>
            <p>{tr('Approved expenses are posted to the immutable ledger.')}</p>
          </div>
        </div>
        <form onSubmit={submitExpense} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input required minLength={2} placeholder={tr('Category (e.g. Utilities)')} value={expenseForm.category} onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })} />
          <input type="number" min="0.01" step="0.01" required placeholder={`${tr('Amount')} (${currency})`} value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} style={{ width: 130 }} />
          <select value={expenseForm.paymentMethod} onChange={(e) => setExpenseForm({ ...expenseForm, paymentMethod: e.target.value })}>
            <option value="cash">{tr('Cash')}</option>
            <option value="bank_transfer">{tr('Bank transfer')}</option>
            <option value="card">{tr('Card')}</option>
            <option value="upi">{tr('UPI')}</option>
          </select>
          <input required minLength={3} placeholder={tr('Reference number')} value={expenseForm.referenceNumber} onChange={(e) => setExpenseForm({ ...expenseForm, referenceNumber: e.target.value })} />
          <input required minLength={3} placeholder={tr('Description')} value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} style={{ flex: '1 1 200px' }} />
          <button type="submit" className="primary-btn" disabled={expenseSaving}>{expenseSaving ? tr('Saving...') : tr('Record expense')}</button>
        </form>
      </section>
    )}
    {['outstanding','bills','transactions','invoices','refunds','expenses','ledger'].includes(view) && <section className="panel accounts-transactions"><div className="panel-header"><div><h3>{tr(headings[view])}</h3><p>{tr("Financial history is retained for audit.")}</p></div><div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>{['outstanding','bills'].includes(view) && (<select aria-label={tr('Filter by billing category')} value={billingCategoryFilter} onChange={(e) => setBillingCategoryFilter(e.target.value)} style={{ minHeight: 38, borderRadius: 10, border: '1px solid var(--border-color, #d0d7de)', padding: '0 10px', background: 'var(--surface-primary, #fff)' }}><option value="">{tr('All billing categories')}</option>{BILLING_CATEGORY_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{tr(opt.label)}</option>)}</select>)}{view === 'bills' && (<select aria-label={tr('Filter by payment status')} value={paymentStatusFilter} onChange={(e) => setPaymentStatusFilter(e.target.value)} style={{ minHeight: 38, borderRadius: 10, border: '1px solid var(--border-color, #d0d7de)', padding: '0 10px', background: 'var(--surface-primary, #fff)' }}><option value="all">{tr('All statuses')}</option><option value="unpaid">{tr('Unpaid')}</option><option value="partially_paid">{tr('Partially paid')}</option><option value="paid">{tr('Paid')}</option><option value="refunded">{tr('Refunded')}</option></select>)}{['transactions','invoices'].includes(view) && (<select aria-label={tr('Filter by payer category')} value={payerCategoryFilter} onChange={(e) => setPayerCategoryFilter(e.target.value)} style={{ minHeight: 38, borderRadius: 10, border: '1px solid var(--border-color, #d0d7de)', padding: '0 10px', background: 'var(--surface-primary, #fff)' }}><option value="all">{tr('All payers')}</option>{PAYER_CATEGORY_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{tr(opt.label)}</option>)}</select>)}{['transactions','invoices'].includes(view) && (<select aria-label={tr('Filter by payment mode')} value={paymentModeFilter} onChange={(e) => setPaymentModeFilter(e.target.value)} style={{ minHeight: 38, borderRadius: 10, border: '1px solid var(--border-color, #d0d7de)', padding: '0 10px', background: 'var(--surface-primary, #fff)' }}><option value="all">{tr('All payment modes')}</option>{PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{language === 'hi' ? m.labelHi : m.label}</option>)}</select>)}<label className="accounts-search"><Search size={16}/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Search {view}', { view: tr(headings[view]).toLowerCase() })}/></label>{view === 'transactions' && (<button type="button" className="secondary-btn" onClick={exportTransactionsCsv} data-testid="export-tx-csv-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Download size={15} /> {tr('Export CSV')}</button>)}{['outstanding','bills'].includes(view) && (<button type="button" className="primary-btn" onClick={() => { setCreateBillOpen(true); if (!patientOptions.length) searchPatientsForBill('') }} data-testid="create-bill-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Plus size={16} /> {tr('Create Bill')}</button>)}</div></div>
      {loading ? <div className="chart-empty" role="status">{tr('Loading records…')}</div> : !visible.length ? <div className="chart-empty">{tr('No {view} records yet.', { view: tr(headings[view]).toLowerCase() })}</div> : <div className="accounts-table-wrap"><table className="accounts-table"><thead><tr>{view === 'outstanding' ? <><th>{tr('Bill #')}</th><th>{tr('Patient')}</th><th>{tr('Bill / Due Date')}</th><th>{tr('Visit Type')}</th><th>{tr('Billing Category')}</th><th>{tr('Total Bill')}</th><th>{tr('Paid')}</th><th>{tr('Balance Due')}</th><th>{tr('Status')}</th><th>{tr('Actions')}</th></> : view === 'bills' ? <><th>{tr('Bill #')}</th><th>{tr('Patient')}</th><th>{tr('Visit & Arrival')}</th><th>{tr('Billing Category')}</th><th>{tr('Bill / Due Date')}</th><th>{tr('Total Bill')}</th><th>{tr('Patient Share')}</th><th>{tr('Insurer Share')}</th><th>{tr('Outstanding')}</th><th>{tr('Status')}</th><th>{tr('Actions')}</th></> : view === 'expenses' ? <><th>{tr('Category')}</th><th>{tr('Description')}</th><th>{tr('Reference')}</th><th>{tr('Amount')}</th><th>{tr('Status')}</th><th>{tr('Actions')}</th></> : view === 'invoices' ? <><th>{tr("Invoice")}</th><th>{tr("Patient")}</th><th>{tr("Service")}</th><th>{tr("Payer")}</th><th>{tr("Mode & Ref")}</th><th>{tr("Amount")}</th><th>{tr("Paid date")}</th><th>{tr("Actions")}</th></> : view === 'refunds' ? <><th>{tr("Refund")}</th><th>{tr("Payment")}</th><th>{tr("Amount")}</th><th>{tr("Reason")}</th><th>{tr("Status")}</th><th>{tr("Actions")}</th></> : view === 'ledger' ? <><th>{tr("Entry")}</th><th>{tr("Type")}</th><th>{tr("Reference")}</th><th>{tr("Debit")}</th><th>{tr("Credit")}</th><th>{tr("Date")}</th></> : <><th>{tr("Transaction")}</th><th>{tr("Patient")}</th><th>{tr("Service")}</th><th>{tr("Payer")}</th><th>{tr("Mode & Ref")}</th><th>{tr("Amount")}</th><th>{tr("Date")}</th><th>{tr("Status")}</th><th>{tr("Actions")}</th></>}</tr></thead><tbody>{visible.map((row) => <tr key={row._id || `${row.serviceType}-${row.id}`}>{view === 'outstanding' ? <><td><b>{row.billNumber || row.reference}</b>{row.description ? <small>{row.description}</small> : null}</td><td>{row.patient?.fullName || '—'}<small>{row.patient?.patientId || ''}</small></td><td><span>{row.billDate ? formatDateTime(row.billDate, language, timeZone, { dateStyle: 'medium' }) : '—'}</span>{row.dueDate ? <small>{tr('Due')}: {formatDateTime(row.dueDate, language, timeZone, { dateStyle: 'medium' })}</small> : null}</td><td>{tr(row.visitType || serviceLabels[row.serviceType] || row.serviceType)}</td><td>{tr(BILLING_CATEGORY_OPTIONS.find((c) => c.value === row.billingCategory)?.label || row.billingCategory || 'Self-Pay / Cash')}</td><td>{money(((row.totalPaise ?? row.amountPaise) || 0) / 100, language, currency)}</td><td>{money((row.paidPaise || 0) / 100, language, currency)}</td><td><b>{money(((row.balancePaise ?? row.amountPaise) || 0) / 100, language, currency)}</b>{row.insurerReceivablePaise > 0 ? <small>{tr('Patient')}: {money((row.patientBalancePaise ?? 0) / 100, language, currency)} · {tr('Insurer')}: {money((row.insurerBalancePaise ?? 0) / 100, language, currency)}</small> : null}</td><td><span className="payment-badge pending">{tr(labels[row.status] || row.status)}</span></td><td><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{row.billId && <button type="button" className="text-link" onClick={() => openBillView(row.billId)}><Eye size={14} /> {tr('View')}</button>}{row.billId && <button type="button" className="text-link" onClick={() => downloadBillPdf(row.billId, row.billNumber || row.reference)}><Download size={14} /> {tr('PDF')}</button>}<button type="button" className="text-link" onClick={() => openCollectModal(row)}>{tr('Collect payment')}</button></div></td></> : view === 'bills' ? <><td><b>{row.billNumber}</b><small>{row.encounterRef || ''}</small></td><td>{row.patient?.fullName || '—'}<small>{row.patient?.patientId || ''}</small></td><td>{tr(row.visitType || 'opd')}<small>{tr(ARRIVAL_SOURCE_OPTIONS.find((a) => a.value === row.arrivalSource)?.label || row.arrivalSource || 'Self / Walk-in')}</small></td><td>{tr(BILLING_CATEGORY_OPTIONS.find((c) => c.value === row.billingCategory)?.label || row.billingCategory || 'Self-Pay / Cash')}<small>{row.insuranceDetails?.providerName || ''}</small></td><td><span>{row.billDate ? formatDateTime(row.billDate, language, timeZone, { dateStyle: 'medium' }) : '—'}</span>{row.dueDate ? <small>{tr('Due')}: {formatDateTime(row.dueDate, language, timeZone, { dateStyle: 'medium' })}</small> : null}</td><td><b>{money((row.totalPaise || 0) / 100, language, currency)}</b></td><td>{money((row.patientResponsibilityPaise || 0) / 100, language, currency)}<small>{tr('Paid')}: {money((row.patientPaidPaise || 0) / 100, language, currency)}</small></td><td>{row.insurerReceivablePaise > 0 ? <>{money((row.insurerReceivablePaise || 0) / 100, language, currency)}<small>{tr('Paid')}: {money((row.insurerPaidPaise || 0) / 100, language, currency)}</small></> : '—'}</td><td><b>{money((row.balancePaise || 0) / 100, language, currency)}</b></td><td><span className={`payment-badge ${row.paymentStatus === 'paid' ? 'captured' : 'pending'}`}>{tr(labels[row.paymentStatus] || row.paymentStatus)}</span></td><td><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="text-link" onClick={() => openBillView(row.billId)}><Eye size={14} /> {tr('View')}</button><button type="button" className="text-link" onClick={() => downloadBillPdf(row.billId, row.billNumber)}><Download size={14} /> {tr('PDF')}</button>{row.balancePaise > 0 && <button type="button" className="text-link" onClick={() => openCollectModal(row)}>{tr('Collect payment')}</button>}</div></td></> : view === 'expenses' ? <><td><b>{row.category}</b></td><td>{row.description}</td><td>{row.referenceNumber}</td><td>{money((row.amountPaise || 0) / 100, language, currency)}</td><td><span className={`payment-badge ${row.status === 'approved' ? 'captured' : 'pending'}`}>{tr(row.status)}</span></td><td>{row.status === 'requested' && canManage && <button type="button" className="text-link" onClick={() => approveExpense(row)}>{tr('Approve')}</button>}</td></> : view === 'invoices' ? <><td><b>{row.invoiceNumber}</b>{row.billNumber ? <small>{row.billNumber}</small> : null}</td><td>{row.patientSnapshot?.name || row.patient?.fullName}<small>{row.patientSnapshot?.patientId || row.patient?.patientId}</small></td><td>{row.serviceDescription}</td><td>{row.payerCategory ? tr(PAYER_CATEGORY_OPTIONS.find((p) => p.value === row.payerCategory)?.label || row.payerCategory) : '—'}{row.payerName ? <small>{row.payerName}</small> : null}</td><td>{paymentModeLabel(row.paymentMethod, language)}<small>{row.paymentReference || row.gatewayPaymentId || '—'}</small></td><td><b>{money(row.amountPaise/100, language, currency)}</b></td><td>{formatDateTime(row.paidAt, language, timeZone, { dateStyle: 'medium' })}</td><td><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="text-link" onClick={()=>openInvoiceView(row._id)}><Eye size={14}/> {tr("View")}</button><button type="button" className="text-link" onClick={()=>downloadInvoice(row._id,row.invoiceNumber)}><Download size={14}/> {tr("PDF")}</button></div></td></> : view === 'refunds' ? <><td>{row.refundId}</td><td>{row.payment?.paymentId}</td><td>{money(row.amountPaise/100, language, currency)}</td><td>{row.reason}</td><td><span className={`payment-badge ${row.status}`}>{tr(labels[row.status] || row.status)}</span></td><td>{row.status==='requested'&&<><button className="text-link" disabled={refundDecisionId === row._id} onClick={()=>decideRefund(row,'approve')}>{refundDecisionId === row._id ? tr('Saving...') : tr("Approve")}</button> <button className="text-link" disabled={refundDecisionId === row._id} onClick={()=>decideRefund(row,'reject')}>{tr("Reject")}</button></>}</td></> : view === 'ledger' ? <><td>{row.entryId}</td><td>{tr(row.entryType)}</td><td>{String(row.referenceId)}</td><td>{money(row.debitPaise/100, language, currency)}</td><td>{money(row.creditPaise/100, language, currency)}</td><td>{formatDateTime(row.createdAt, language, timeZone)}</td></> : <><td><b>{row.paymentId}</b>{row.billNumber ? <small>{row.billNumber}</small> : null}</td><td>{row.patient?.fullName || '—'}<small>{row.patient?.patientId || ''}</small></td><td>{tr(serviceLabels[row.serviceType] || row.serviceType || '')}<small>{row.description || ''}</small></td><td>{row.payerCategory ? tr(PAYER_CATEGORY_OPTIONS.find((p) => p.value === row.payerCategory)?.label || row.payerCategory) : '—'}{row.payerName ? <small>{row.payerName}</small> : null}</td><td>{paymentModeLabel(row.paymentMethod, language)}<small>{row.paymentReference || row.gatewayPaymentId || row.gatewayOrderId || '—'}</small></td><td><b>{money(row.amountPaise/100, language, currency)}</b>{row.refundPaise > 0 ? <small>{tr('Refunded')}: {money(row.refundPaise / 100, language, currency)}</small> : null}</td><td>{formatDateTime(row.transactionDate || row.createdAt, language, timeZone, { dateStyle: 'medium' })}</td><td><span className={`payment-badge ${row.status}`}>{tr(labels[row.status] || row.status)}</span></td><td><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="text-link" onClick={()=>openTxView(row._id)}><Eye size={14}/> {tr("View")}</button>{row.invoiceId && <button type="button" className="text-link" onClick={()=>downloadInvoice(row.invoiceId,row.invoiceNumber)}><Download size={14}/> {tr("Receipt")}</button>}{['created','pending','authorized'].includes(row.status) && row.gatewayMode !== 'offline' && <button type="button" className="text-link" onClick={()=>reconcilePayment(row)}><RefreshCw size={14}/> {tr("Reconcile")}</button>}{['captured','partially_refunded'].includes(row.status)&&<button type="button" className="text-link" onClick={()=>requestRefund(row)}>{tr("Request refund")}</button>}</div></td></>}</tr>)}</tbody></table></div>}
    </section>}
    {collectTarget && (() => {
      const payerOpts = applicablePayersForRow(collectTarget)
      const isInsurerPayer = INSURER_PAYER_SET.has(collectForm.payerCategory)
      const payerMaxPaise = payerRemainingPaiseForRow(collectTarget, collectForm.payerCategory)
      const patBalPaise = collectTarget.serviceType === 'patient_bill' ? Number(collectTarget.patientBalancePaise ?? collectTarget.balancePaise ?? 0) : Number(collectTarget.balancePaise ?? collectTarget.amountPaise ?? 0)
      const insBalPaise = collectTarget.serviceType === 'patient_bill' ? Number(collectTarget.insurerBalancePaise ?? collectTarget.insurerReceivablePaise ?? 0) : 0
      const totalBalPaise = Number(collectTarget.balancePaise ?? collectTarget.amountPaise ?? 0)
      const enteredPaise = Math.max(0, Math.round(Number(collectForm.amount || 0) * 100))
      const remainingAfterPaise = Math.max(0, payerMaxPaise - enteredPaise)
      return (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr('Collect payment')}>
          <form className="modal-card collect-modal-card" onSubmit={submitOfflinePayment} data-testid="collect-payment-modal">
            <div className="accounts-modal-head">
              <div>
                <h3>{tr('Collect payment')} — {collectTarget.billNumber || collectTarget.reference}</h3>
                <p>{collectTarget.patient?.fullName || '—'} ({collectTarget.patient?.patientId || '—'})</p>
              </div>
              <button type="button" className="accounts-modal-close" aria-label={tr('Close')} onClick={() => setCollectTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="accounts-balance-cards">
              <div className="accounts-balance-card">
                <span>{tr('Patient Outstanding')}</span>
                <strong data-testid="collect-patient-outstanding">{money(patBalPaise / 100, language, currency)}</strong>
                {collectTarget.patientResponsibilityPaise > 0 && (
                  <small>{tr('Share')}: {money(collectTarget.patientResponsibilityPaise / 100, language, currency)}</small>
                )}
              </div>
              {insBalPaise > 0 || collectTarget.insurerReceivablePaise > 0 ? (
                <div className="accounts-balance-card">
                  <span>{tr('Insurer / Sponsor Outstanding')}</span>
                  <strong data-testid="collect-insurer-outstanding">{money(insBalPaise / 100, language, currency)}</strong>
                  <small>{tr('Share')}: {money((collectTarget.insurerReceivablePaise || 0) / 100, language, currency)}</small>
                </div>
              ) : null}
              <div className="accounts-balance-card highlight">
                <span>{tr('Total Outstanding')}</span>
                <strong data-testid="collect-total-outstanding">{money(totalBalPaise / 100, language, currency)}</strong>
                <small>{tr('Total Bill')}: {money(((collectTarget.totalPaise ?? totalBalPaise) || 0) / 100, language, currency)}</small>
              </div>
            </div>

            <div className="collect-form-grid">
              <label className="collect-field">
                <span>{tr('Payment Received From')} *</span>
                <select
                  required
                  value={collectForm.payerCategory}
                  data-testid="collect-payer-select"
                  onChange={(e) => {
                    const nextPayer = e.target.value
                    const nextRem = payerRemainingPaiseForRow(collectTarget, nextPayer)
                    const nextIsIns = INSURER_PAYER_SET.has(nextPayer)
                    setCollectForm((prev) => ({
                      ...prev,
                      payerCategory: nextPayer,
                      payerName: nextIsIns ? (collectTarget.insuranceDetails?.providerName || '') : (collectTarget.patient?.fullName || ''),
                      amount: (nextRem / 100).toFixed(2),
                      paymentMethod: nextIsIns && prev.paymentMethod === 'cash' ? 'bank_transfer' : prev.paymentMethod,
                      referenceNumber: nextIsIns ? '' : (prev.referenceNumber || `OFF-${Date.now().toString().slice(-6)}`),
                    }))
                  }}
                >
                  {payerOpts.map((opt) => (
                    <option key={opt.value} value={opt.value}>{tr(opt.label)}</option>
                  ))}
                </select>
              </label>
              <label className="collect-field">
                <span>{tr('Payer / Insurer Name')}</span>
                <input
                  value={collectForm.payerName || ''}
                  onChange={(e) => setCollectForm({ ...collectForm, payerName: e.target.value })}
                  placeholder={tr('Enter payer or insurer name')}
                />
              </label>
              <label className="collect-field">
                <span>{`${tr('Amount')} (${currency})`} *</span>
                <input
                  type="number"
                  min="0.01"
                  max={(payerMaxPaise / 100).toFixed(2)}
                  step="0.01"
                  required
                  data-testid="collect-amount-input"
                  value={collectForm.amount}
                  onChange={(e) => setCollectForm({ ...collectForm, amount: e.target.value })}
                />
              </label>
              <label className="collect-field">
                <span>{tr('Payment mode')} *</span>
                <select value={collectForm.paymentMethod} onChange={(e) => setCollectForm({ ...collectForm, paymentMethod: e.target.value })}>
                  {PAYMENT_MODES.map((m) => (
                    <option key={m.value} value={m.value}>{language === 'hi' ? m.labelHi : m.label}</option>
                  ))}
                </select>
              </label>
              <label className="collect-field">
                <span>{tr('Reference number')} {(collectForm.paymentMethod !== 'cash' || isInsurerPayer) ? '*' : ''}</span>
                <input
                  required={collectForm.paymentMethod !== 'cash' || isInsurerPayer}
                  minLength={(collectForm.paymentMethod !== 'cash' || isInsurerPayer) ? 3 : 0}
                  value={collectForm.referenceNumber}
                  onChange={(e) => setCollectForm({ ...collectForm, referenceNumber: e.target.value })}
                  placeholder={isInsurerPayer ? tr('UTR / NEFT / Settlement Ref') : (collectForm.paymentMethod === 'cash' ? tr('Optional receipt ref') : tr('UTR / Cheque / Card ref'))}
                />
              </label>
              <label className="collect-field">
                <span>{tr('Transaction date')}</span>
                <input type="date" value={collectForm.transactionDate || ''} onChange={(e) => setCollectForm({ ...collectForm, transactionDate: e.target.value })} />
              </label>
              <label className="collect-field collect-field-full">
                <span>{tr('Authorization / Evidence note')} {isInsurerPayer ? '*' : ''}</span>
                <textarea
                  rows={3}
                  required={isInsurerPayer}
                  minLength={isInsurerPayer ? 3 : 0}
                  value={collectForm.evidenceNote || ''}
                  onChange={(e) => setCollectForm({ ...collectForm, evidenceNote: e.target.value })}
                  placeholder={tr('Receipt / payer / authorization note')}
                />
              </label>
            </div>

            <div className="collect-remaining-banner">
              <span>{tr('Remaining After Payment')} ({tr(PAYER_CATEGORY_OPTIONS.find((p) => p.value === collectForm.payerCategory)?.label || collectForm.payerCategory)}):</span>
              <strong>{money(remainingAfterPaise / 100, language, currency)}</strong>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={() => setCollectTarget(null)}>{tr('Cancel')}</button>
              <button type="submit" className="primary-btn" disabled={collectSaving} data-testid="collect-confirm-btn">{collectSaving ? tr('Saving...') : tr('Confirm payment')}</button>
            </div>
          </form>
        </div>
      )
    })()}
    {refundTarget && (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr('Request refund')}>
        <form className="modal-card refund-modal-card" onSubmit={submitRefundRequest} data-testid="request-refund-modal">
          <div className="accounts-modal-head">
            <div>
              <h3>{tr('Request refund')} — {refundTarget.paymentId}</h3>
              <p>
                {refundTarget.patient?.fullName || '—'} · {tr('Captured')}: {money((refundTarget.amountPaise || 0) / 100, language, currency)}
              </p>
            </div>
            <button type="button" className="accounts-modal-close" aria-label={tr('Close')} onClick={() => setRefundTarget(null)}>
              <X size={18} />
            </button>
          </div>
          <label className="refund-field">
            <span>{tr('Refund amount')}</span>
            <input
              type="number"
              min="0.01"
              max={((refundTarget.amountPaise || 0) / 100).toFixed(2)}
              step="0.01"
              required
              value={refundForm.amount}
              onChange={(e) => setRefundForm((prev) => ({ ...prev, amount: e.target.value }))}
            />
          </label>
          <label className="refund-field">
            <span>{tr('Refund reason')}</span>
            <textarea
              rows={3}
              required
              minLength={3}
              maxLength={500}
              placeholder={tr('Reason for refund request')}
              value={refundForm.reason}
              onChange={(e) => setRefundForm((prev) => ({ ...prev, reason: e.target.value }))}
            />
          </label>
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={() => setRefundTarget(null)}>{tr('Cancel')}</button>
            <button type="submit" className="primary-btn" disabled={refundSaving}>{refundSaving ? tr('Saving...') : tr('Submit refund request')}</button>
          </div>
        </form>
      </div>
    )}
    {createBillOpen && (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr('Create Patient Bill')}>
        <form className="modal-card bill-modal-card" onSubmit={submitCreateBill}>
          <div className="bill-modal-header">
            <div>
              <h3>{tr('Create Patient Bill')}</h3>
              <p>{tr('Select patient and line items to generate an authoritative patient bill.')}</p>
            </div>
          </div>

          <section className="bill-section">
            <h4 className="bill-section-title">{tr('Patient & Encounter Details')}</h4>
            <div className="bill-grid">
              <label className="bill-field">
                <span>{tr('Search Patient (name, ID, mobile)')}</span>
                <input
                  value={patientSearchQ}
                  onChange={(e) => searchPatientsForBill(e.target.value)}
                  placeholder={tr('Type patient name, ID or mobile...')}
                />
              </label>
              <label className="bill-field">
                <span>{tr('Select Patient')} *</span>
                <select
                  required
                  value={billForm.patientId}
                  onChange={(e) => selectBillPatient(e.target.value)}
                  data-testid="bill-patient-select"
                >
                  <option value="">{tr('Select patient')}</option>
                  {patientOptions.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.fullName} ({p.patientId}) {p.mobile ? `· ${p.mobile}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="bill-field">
                <span>{tr('Linked Encounter')}</span>
                <select
                  value={billForm.encounterKey}
                  data-testid="bill-encounter-select"
                  onChange={(e) => {
                    const key = e.target.value
                    const enc = encounterOptions.find((x) => `${x.encounterType}:${x.encounterId}` === key)
                    setBillForm((prev) => ({
                      ...prev,
                      encounterKey: key,
                      encounterType: enc?.encounterType || 'other',
                      encounterId: enc?.encounterId || '',
                      encounterRef: enc?.encounterRef || '',
                      visitType: enc?.visitType || prev.visitType,
                      arrivalSource: enc?.arrivalSource || prev.arrivalSource || 'self_walk_in',
                      arrivalSourceDetails: enc?.arrivalSourceDetails ?? prev.arrivalSourceDetails ?? '',
                      billingCategory: enc?.billingCategory || prev.billingCategory || 'self_pay',
                      providerName: enc?.billingInsurance?.providerName ?? prev.providerName,
                      policyNumber: enc?.billingInsurance?.policyNumber ?? prev.policyNumber,
                      membershipId: enc?.billingInsurance?.membershipId ?? prev.membershipId,
                      authorizationRef: enc?.billingInsurance?.authorizationRef ?? prev.authorizationRef,
                      claimStatus: enc?.billingInsurance?.claimStatus ?? prev.claimStatus,
                    }))
                  }}
                >
                  <option value="">{tr('Standalone / General Bill')}</option>
                  {encounterOptions.map((enc) => (
                    <option
                      key={`${enc.encounterType}:${enc.encounterId}`}
                      value={`${enc.encounterType}:${enc.encounterId}`}
                      disabled={enc.alreadyBilled}
                    >
                      {enc.label}{enc.alreadyBilled ? ` (${tr('Already billed')})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="bill-field">
                <span>{tr('Visit Type')}</span>
                <select value={billForm.visitType} onChange={(e) => setBillForm({ ...billForm, visitType: e.target.value })}>
                  <option value="opd">{tr('OPD')}</option>
                  <option value="ipd">{tr('IPD')}</option>
                  <option value="emergency">{tr('Emergency')}</option>
                  <option value="daycare">{tr('Daycare')}</option>
                  <option value="diagnostics">{tr('Diagnostics')}</option>
                  <option value="other">{tr('Other')}</option>
                </select>
              </label>
              <label className="bill-field">
                <span>{tr('Bill Date')} *</span>
                <input type="date" required value={billForm.billDate} onChange={(e) => setBillForm({ ...billForm, billDate: e.target.value })} />
              </label>
              <label className="bill-field">
                <span>{tr('Due Date')}</span>
                <input type="date" value={billForm.dueDate} onChange={(e) => setBillForm({ ...billForm, dueDate: e.target.value })} />
              </label>
            </div>
          </section>

          <section className="bill-section">
            <h4 className="bill-section-title">{tr('Arrival Source & Billing Category')}</h4>
            <div className="bill-grid">
              <label className="bill-field">
                <span>{tr('Patient Arrival Source')} *</span>
                <select
                  required
                  value={billForm.arrivalSource || 'self_walk_in'}
                  onChange={(e) => setBillForm({ ...billForm, arrivalSource: e.target.value })}
                  data-testid="bill-arrival-source-select"
                >
                  <option value="" disabled>{tr('Select arrival source')}</option>
                  {ARRIVAL_SOURCE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{tr(opt.label)}</option>
                  ))}
                </select>
              </label>
              <label className="bill-field">
                <span>{tr('Billing Category')} *</span>
                <select
                  required
                  value={billForm.billingCategory || 'self_pay'}
                  onChange={(e) => setBillForm({ ...billForm, billingCategory: e.target.value })}
                  data-testid="bill-category-select"
                >
                  <option value="" disabled>{tr('Select billing category')}</option>
                  {BILLING_CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{tr(opt.label)}</option>
                  ))}
                </select>
              </label>
              {['doctor_referral', 'hospital_referral', 'other'].includes(billForm.arrivalSource) && (
                <label className="bill-field bill-field-full">
                  <span>{tr('Referral / Arrival Details')}</span>
                  <input
                    value={billForm.arrivalSourceDetails}
                    onChange={(e) => setBillForm({ ...billForm, arrivalSourceDetails: e.target.value })}
                    placeholder={tr('Referring doctor, hospital or notes')}
                  />
                </label>
              )}
            </div>
          </section>

          {['health_insurance', 'tpa_cashless', 'government_scheme', 'corporate_sponsored', 'charity_sponsored'].includes(billForm.billingCategory) && (
            <section className="bill-section bill-section-accent" data-testid="bill-insurance-section">
              <h4 className="bill-section-title">{tr('Insurance / Sponsor Details')}</h4>
              <div className="bill-grid-3">
                <label className="bill-field">
                  <span>{tr('Insurer / TPA / Sponsor')}</span>
                  <input value={billForm.providerName} onChange={(e) => setBillForm({ ...billForm, providerName: e.target.value })} placeholder={tr('Provider name')} />
                </label>
                <label className="bill-field">
                  <span>{tr('Policy / Scheme Number')}</span>
                  <input value={billForm.policyNumber} onChange={(e) => setBillForm({ ...billForm, policyNumber: e.target.value })} placeholder={tr('Policy / Card #')} />
                </label>
                <label className="bill-field">
                  <span>{tr('Membership ID')}</span>
                  <input value={billForm.membershipId} onChange={(e) => setBillForm({ ...billForm, membershipId: e.target.value })} placeholder={tr('Membership ID')} />
                </label>
                <label className="bill-field">
                  <span>{tr('Authorization Ref')}</span>
                  <input value={billForm.authorizationRef} onChange={(e) => setBillForm({ ...billForm, authorizationRef: e.target.value })} placeholder={tr('Pre-auth ref')} />
                </label>
                <label className="bill-field">
                  <span>{tr('Claim Status')}</span>
                  <select value={billForm.claimStatus} onChange={(e) => setBillForm({ ...billForm, claimStatus: e.target.value })}>
                    <option value="not_submitted">{tr('Not submitted')}</option>
                    <option value="pre_auth_pending">{tr('Pre-auth pending')}</option>
                    <option value="pre_auth_approved">{tr('Pre-auth approved')}</option>
                    <option value="submitted">{tr('Submitted')}</option>
                    <option value="approved">{tr('Approved')}</option>
                    <option value="partially_approved">{tr('Partially approved')}</option>
                    <option value="rejected">{tr('Rejected')}</option>
                  </select>
                </label>
                <label className="bill-field">
                  <span>{`${tr('Approved Coverage')} (${currency})`}</span>
                  <input type="number" min="0" step="0.01" value={billForm.approvedCoverageRupees} onChange={(e) => setBillForm({ ...billForm, approvedCoverageRupees: e.target.value })} placeholder="0.00" />
                </label>
              </div>
            </section>
          )}

          <section className="bill-section">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <h4 className="bill-section-title">{tr('Service & Treatment Line Items')}</h4>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setBillForm((prev) => ({ ...prev, lineItems: [...prev.lineItems, { description: '', quantity: 1, unitRateRupees: '' }] }))}
                data-testid="bill-add-item-btn"
              >
                + {tr('Add item')}
              </button>
            </div>
            <div className="bill-items-head">
              <span>{tr('Description')}</span>
              <span>{tr('Quantity')}</span>
              <span>{`${tr('Unit Rate')} (${currency})`}</span>
              <span style={{ textAlign: 'right' }}>{tr('Amount')}</span>
              <span />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {billForm.lineItems.map((item, idx) => {
                const lineAmt = (Number(item.quantity || 0) * Number(item.unitRateRupees || 0)) || 0
                return (
                  <div key={idx} className="bill-items-row">
                    <input
                      required
                      minLength={2}
                      placeholder={tr('Service or treatment description')}
                      value={item.description}
                      onChange={(e) => {
                        const next = [...billForm.lineItems]
                        next[idx] = { ...next[idx], description: e.target.value }
                        setBillForm({ ...billForm, lineItems: next })
                      }}
                    />
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      placeholder={tr('Qty')}
                      value={item.quantity}
                      onChange={(e) => {
                        const next = [...billForm.lineItems]
                        next[idx] = { ...next[idx], quantity: e.target.value }
                        setBillForm({ ...billForm, lineItems: next })
                      }}
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      placeholder={tr('Unit rate')}
                      value={item.unitRateRupees}
                      onChange={(e) => {
                        const next = [...billForm.lineItems]
                        next[idx] = { ...next[idx], unitRateRupees: e.target.value }
                        setBillForm({ ...billForm, lineItems: next })
                      }}
                    />
                    <span className="bill-item-amount">{money(lineAmt, language, currency)}</span>
                    <button
                      type="button"
                      className="bill-remove-btn"
                      disabled={billForm.lineItems.length <= 1}
                      onClick={() => setBillForm((prev) => ({ ...prev, lineItems: prev.lineItems.filter((_, i) => i !== idx) }))}
                    >
                      {tr('Remove')}
                    </button>
                  </div>
                )
              })}
            </div>
          </section>

          {(() => {
            const sub = billForm.lineItems.reduce((s, li) => s + ((Number(li.quantity || 0) * Number(li.unitRateRupees || 0)) || 0), 0)
            const disc = canManage ? Math.min(sub, Math.max(0, Number(billForm.discountRupees || 0))) : 0
            const taxable = Math.max(0, sub - disc)
            const tax = taxable * (Math.max(0, Number(billForm.taxRatePercent || 0)) / 100)
            const total = taxable + tax
            return (
              <section className="bill-section">
                <h4 className="bill-section-title">{tr('Discount, Tax & Payment Summary')}</h4>
                <div className={canManage ? 'bill-grid-3' : 'bill-grid'}>
                  {canManage && (
                    <label className="bill-field">
                      <span>{`${tr('Discount')} (${currency})`}</span>
                      <input type="number" min="0" step="0.01" value={billForm.discountRupees} onChange={(e) => setBillForm({ ...billForm, discountRupees: e.target.value })} placeholder="0.00" />
                    </label>
                  )}
                  {canManage && (
                    <label className="bill-field">
                      <span>{tr('Discount Reason')}</span>
                      <input value={billForm.discountReason} onChange={(e) => setBillForm({ ...billForm, discountReason: e.target.value })} placeholder={tr('Optional discount reason')} />
                    </label>
                  )}
                  <label className="bill-field">
                    <span>{tr('Tax (%)')}</span>
                    <input type="number" min="0" max="28" step="0.01" value={billForm.taxRatePercent} onChange={(e) => setBillForm({ ...billForm, taxRatePercent: e.target.value })} />
                  </label>
                </div>
                <div className="bill-summary-card">
                  <div className="bill-summary-item">
                    <span>{tr('Subtotal')}</span>
                    <strong>{money(sub, language, currency)}</strong>
                  </div>
                  <div className="bill-summary-item">
                    <span>{tr('Discount')}</span>
                    <strong>− {money(disc, language, currency)}</strong>
                  </div>
                  <div className="bill-summary-item">
                    <span>{tr('Tax')}</span>
                    <strong>{money(tax, language, currency)}</strong>
                  </div>
                  <div className="bill-summary-item bill-summary-total">
                    <span>{tr('Total Payable')}</span>
                    <strong>{money(total, language, currency)}</strong>
                  </div>
                </div>
              </section>
            )
          })()}

          <section className="bill-section">
            <h4 className="bill-section-title">{tr('Billing Notes')}</h4>
            <label className="bill-field bill-field-full">
              <span>{tr('Billing Notes')}</span>
              <textarea rows={3} value={billForm.notes} onChange={(e) => setBillForm({ ...billForm, notes: e.target.value })} placeholder={tr('Optional billing remarks')} />
            </label>
          </section>

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={() => setCreateBillOpen(false)}>{tr('Cancel')}</button>
            <button type="submit" className="primary-btn" disabled={billSaving}>{billSaving ? tr('Creating...') : tr('Create Bill')}</button>
          </div>
        </form>
      </div>
    )}
    {billViewTarget && (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr('Bill Details')}>
        <div className="modal-card bill-view-modal-card" data-testid="bill-details-modal">
          <div className="accounts-modal-head">
            <div>
              <h3>{billViewTarget.billNumber} — {billViewTarget.patient?.fullName || '—'}</h3>
              <p>
                {billViewTarget.patient?.patientId || '—'} · <span className={`payment-badge ${billViewTarget.paymentStatus === 'paid' ? 'captured' : 'pending'}`}>{tr(labels[billViewTarget.paymentStatus] || billViewTarget.paymentStatus)}</span>
              </p>
            </div>
            <button type="button" className="accounts-modal-close" aria-label={tr('Close')} onClick={() => setBillViewTarget(null)}>
              <X size={18} />
            </button>
          </div>

          <div className="bill-view-meta-grid">
            <div className="bill-view-meta-item">
              <span>{tr('Bill Date')}</span>
              <strong>{billViewTarget.billDate ? formatDateTime(billViewTarget.billDate, language, timeZone, { dateStyle: 'medium' }) : '—'}</strong>
            </div>
            <div className="bill-view-meta-item">
              <span>{tr('Visit Type')}</span>
              <strong>{tr(billViewTarget.visitType || 'OPD')}</strong>
            </div>
            <div className="bill-view-meta-item">
              <span>{tr('Patient Arrival Source')}</span>
              <strong>{tr(ARRIVAL_SOURCE_OPTIONS.find((a) => a.value === billViewTarget.arrivalSource)?.label || billViewTarget.arrivalSource || 'Self / Walk-in')}</strong>
            </div>
            <div className="bill-view-meta-item">
              <span>{tr('Billing Category')}</span>
              <strong>{tr(BILLING_CATEGORY_OPTIONS.find((c) => c.value === billViewTarget.billingCategory)?.label || billViewTarget.billingCategory || 'Self-Pay / Cash')}</strong>
            </div>
            {billViewTarget.insuranceDetails?.providerName && (
              <div className="bill-view-meta-item">
                <span>{tr('Insurer / TPA / Sponsor')}</span>
                <strong>{billViewTarget.insuranceDetails.providerName}</strong>
              </div>
            )}
            {billViewTarget.insuranceDetails?.policyNumber && (
              <div className="bill-view-meta-item">
                <span>{tr('Policy #')}</span>
                <strong>{billViewTarget.insuranceDetails.policyNumber}</strong>
              </div>
            )}
            {billViewTarget.insuranceDetails?.authorizationRef && (
              <div className="bill-view-meta-item">
                <span>{tr('Authorization Ref')}</span>
                <strong>{billViewTarget.insuranceDetails.authorizationRef}</strong>
              </div>
            )}
            {billViewTarget.insuranceDetails?.claimStatus && billViewTarget.insuranceDetails.claimStatus !== 'not_submitted' && (
              <div className="bill-view-meta-item">
                <span>{tr('Claim Status')}</span>
                <strong>{billViewTarget.insuranceDetails.claimStatus.replace(/_/g, ' ')}</strong>
              </div>
            )}
          </div>

          <div className="bill-view-table-wrap">
            <table className="bill-view-table">
              <thead>
                <tr>
                  <th>{tr('Service')}</th>
                  <th>{tr('Qty')}</th>
                  <th>{tr('Rate')}</th>
                  <th>{tr('Amount')}</th>
                </tr>
              </thead>
              <tbody>
                {(billViewTarget.lineItems || []).map((li, i) => (
                  <tr key={i}>
                    <td>{li.description}</td>
                    <td>{li.quantity}</td>
                    <td>{money((li.unitRatePaise || 0) / 100, language, currency)}</td>
                    <td>{money((li.amountPaise || 0) / 100, language, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="accounts-balance-cards">
            <div className="accounts-balance-card">
              <span>{tr('Total Medical Bill')}</span>
              <strong>{money((billViewTarget.totalPaise || 0) / 100, language, currency)}</strong>
              <small>{tr('Paid')}: {money((billViewTarget.amountPaidPaise || 0) / 100, language, currency)}</small>
            </div>
            <div className="accounts-balance-card">
              <span>{tr('Patient Share')}</span>
              <strong>{money((billViewTarget.patientBalancePaise ?? billViewTarget.balancePaise ?? 0) / 100, language, currency)}</strong>
              <small>{tr('Share')}: {money((billViewTarget.patientResponsibilityPaise ?? billViewTarget.totalPaise ?? 0) / 100, language, currency)} · {tr('Paid')}: {money((billViewTarget.patientPaidPaise || 0) / 100, language, currency)}</small>
            </div>
            {(billViewTarget.insurerReceivablePaise > 0 || billViewTarget.insurerResponsibilityPaise > 0) && (
              <div className="accounts-balance-card">
                <span>{tr('Insurer / Sponsor Share')}</span>
                <strong>{money((billViewTarget.insurerBalancePaise ?? 0) / 100, language, currency)}</strong>
                <small>{tr('Share')}: {money((billViewTarget.insurerResponsibilityPaise ?? billViewTarget.insurerReceivablePaise ?? 0) / 100, language, currency)} · {tr('Paid')}: {money((billViewTarget.insurerPaidPaise || 0) / 100, language, currency)}</small>
              </div>
            )}
            <div className="accounts-balance-card highlight">
              <span>{tr('Balance Due')}</span>
              <strong>{money((billViewTarget.totalBalancePaise ?? billViewTarget.balancePaise ?? 0) / 100, language, currency)}</strong>
              <small>{tr('Status')}: {tr(labels[billViewTarget.paymentStatus] || billViewTarget.paymentStatus)}</small>
            </div>
          </div>

          {Array.isArray(billViewTarget.payments) && billViewTarget.payments.length > 0 && (
            <div className="bill-view-table-wrap">
              <table className="bill-view-table">
                <thead>
                  <tr>
                    <th>{tr('Recorded Payments')}</th>
                    <th>{tr('Payment mode')}</th>
                    <th>{tr('Reference')}</th>
                    <th>{tr('Amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {billViewTarget.payments.map((p) => (
                    <tr key={p._id || p.paymentId}>
                      <td>{tr(PAYER_CATEGORY_OPTIONS.find((o) => o.value === p.payerCategory)?.label || p.payerCategory || 'Recorded Payment')}{p.payerName ? ` (${p.payerName})` : ''}</td>
                      <td>{paymentModeLabel(p.paymentMethod, language)}</td>
                      <td>{p.paymentReference || p.gatewayPaymentId || p.paymentId}</td>
                      <td>{money((p.amountPaise || 0) / 100, language, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={() => setBillViewTarget(null)}>{tr('Close')}</button>
            <button type="button" className="primary-btn" onClick={() => downloadBillPdf(billViewTarget._id, billViewTarget.billNumber)}><Download size={14} /> {tr('PDF')}</button>
          </div>
        </div>
      </div>
    )}
    {txViewTarget && txViewTarget.transaction && (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr('Transaction Details')}>
        <div className="modal-card bill-view-modal-card">
          <div className="accounts-modal-head">
            <div>
              <h3>{txViewTarget.transaction.paymentId}</h3>
              <p>{txViewTarget.transaction.patient?.fullName || '—'} ({txViewTarget.transaction.patient?.patientId || '—'})</p>
            </div>
            <button type="button" className="accounts-modal-close" aria-label={tr('Close')} onClick={() => setTxViewTarget(null)}>
              <X size={18} />
            </button>
          </div>
          <div className="bill-view-meta-grid">
            <div className="bill-view-meta-item"><span>{tr('Amount')}</span><strong>{money((txViewTarget.transaction.amountPaise || 0) / 100, language, currency)}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Status')}</span><strong>{tr(labels[txViewTarget.transaction.status] || txViewTarget.transaction.status)}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Payment Received From')}</span><strong>{txViewTarget.transaction.payerCategory ? tr(PAYER_CATEGORY_OPTIONS.find((p) => p.value === txViewTarget.transaction.payerCategory)?.label || txViewTarget.transaction.payerCategory) : '—'}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Payer / Insurer Name')}</span><strong>{txViewTarget.transaction.payerName || '—'}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Payment mode')}</span><strong>{paymentModeLabel(txViewTarget.transaction.paymentMethod, language)}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Reference')}</span><strong>{txViewTarget.transaction.paymentReference || txViewTarget.transaction.gatewayPaymentId || '—'}</strong></div>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={() => setTxViewTarget(null)}>{tr('Close')}</button>
            {txViewTarget.invoice && <button type="button" className="primary-btn" onClick={() => downloadInvoice(txViewTarget.invoice._id, txViewTarget.invoice.invoiceNumber)}><Download size={14} /> {tr('PDF')}</button>}
          </div>
        </div>
      </div>
    )}
    {invoiceViewTarget && (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={tr('Invoice Details')}>
        <div className="modal-card bill-view-modal-card">
          <div className="accounts-modal-head">
            <div>
              <h3>{invoiceViewTarget.invoiceNumber}</h3>
              <p>{invoiceViewTarget.patientSnapshot?.name || invoiceViewTarget.patient?.fullName || '—'} ({invoiceViewTarget.patientSnapshot?.patientId || invoiceViewTarget.patient?.patientId || '—'})</p>
            </div>
            <button type="button" className="accounts-modal-close" aria-label={tr('Close')} onClick={() => setInvoiceViewTarget(null)}>
              <X size={18} />
            </button>
          </div>
          <div className="bill-view-meta-grid">
            <div className="bill-view-meta-item"><span>{tr('Service')}</span><strong>{invoiceViewTarget.serviceDescription}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Amount')}</span><strong>{money((invoiceViewTarget.amountPaise || 0) / 100, language, currency)}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Payment Received From')}</span><strong>{invoiceViewTarget.payerCategory ? tr(PAYER_CATEGORY_OPTIONS.find((p) => p.value === invoiceViewTarget.payerCategory)?.label || invoiceViewTarget.payerCategory) : '—'}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Payer / Insurer Name')}</span><strong>{invoiceViewTarget.payerName || '—'}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Payment mode')}</span><strong>{paymentModeLabel(invoiceViewTarget.paymentMethod, language)}</strong></div>
            <div className="bill-view-meta-item"><span>{tr('Reference')}</span><strong>{invoiceViewTarget.paymentReference || invoiceViewTarget.gatewayPaymentId || '—'}</strong></div>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={() => setInvoiceViewTarget(null)}>{tr('Close')}</button>
            <button type="button" className="primary-btn" onClick={() => downloadInvoice(invoiceViewTarget._id, invoiceViewTarget.invoiceNumber)}><Download size={14} /> {tr('PDF')}</button>
          </div>
        </div>
      </div>
    )}
    <footer className="page-footer"><span>{tr("Amounts are shown in Indian rupees.")}</span><span><CreditCard size={14}/> {tr("Captured payments only count as collections")}</span></footer>
  </div>
}



