import { Suspense, lazy, useEffect, useState } from 'react'
import { Activity, ArrowDownLeft, ArrowUpRight, CreditCard, Search, RefreshCw, WalletCards, Download } from 'lucide-react'
import api from '../../services/api'
import './AccountsPage.css'
import './date-filter-focus.css'
import './AccountsLocalization.css'
import { useCustomization } from '../../customization/useCustomization'
import { formatCurrency, formatDateTime, formatNumber } from '../../i18n/messages'
import { translate } from '../../i18n/messages'
import toast from 'react-hot-toast'
const tr = (key, values) => translate(document.documentElement.lang, key, values)

const money = (value, language = 'en', currency = 'INR') => formatCurrency(Number(value || 0), language, currency)
const labels = { captured: 'Captured', pending: 'Pending', created: 'Created', authorized: 'Authorized', failed: 'Failed', refunded: 'Refunded', partially_refunded: 'Partially refunded', requested: 'Requested', approved: 'Approved', processing: 'Processing', processed: 'Processed', rejected: 'Rejected' }
const serviceLabels = { appointment: 'Appointment', test_booking: 'Test booking', admission: 'Admission', revisit: 'Revisit', discharge: 'Discharge' }
const statusLabels = { created: 'Created', pending: 'Pending', authorized: 'Authorized', captured: 'Captured', failed: 'Failed', partially_refunded: 'Partially refunded', refunded: 'Refunded', requested: 'Requested', approved: 'Approved', processing: 'Processing', processed: 'Processed', rejected: 'Rejected' }
const accountsError = (error, fallback) => {
  const message = String(error?.response?.data?.message || error?.message || fallback)
  const translated = tr(message)
  return document.documentElement.lang === 'hi' && translated === message ? tr(fallback) : translated
}
const AccountsCharts = lazy(() => import('./AccountsCharts'))
const headings = { dashboard: 'Accounts dashboard', transactions: 'Transactions', invoices: 'Invoices', refunds: 'Refund management', reports: 'Financial reports', ledger: 'Accounting ledger' }

export default function AccountsPage({ view = 'dashboard', user }) {
  const { config } = useCustomization()
  const language = config.language
  const timeZone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const currency = user?.hospital?.settings?.currency || 'INR'
  const [summary, setSummary] = useState(null); const [rows, setRows] = useState([]); const [reconciliation, setReconciliation] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [search, setSearch] = useState(''); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [hospitals,setHospitals]=useState([]);const [hospitalId,setHospitalId]=useState('');const [serviceType,setServiceType]=useState('');const [status,setStatus]=useState('');const [from,setFrom]=useState('');const [to,setTo]=useState('')
  useEffect(()=>{if(user?.role==='super_admin')api.get('/hospitals?limit=100').then(({data})=>setHospitals(data.data.hospitals)).catch(()=>{})},[user?.role])
  useEffect(() => {
    let live = true
    // oxlint-disable-next-line react/set-state-in-effect
    setLoading(true); setError('')
    const params=new URLSearchParams();if(hospitalId)params.set('hospitalId',hospitalId);if(serviceType)params.set('serviceType',serviceType);if(status)params.set('status',status);if(from)params.set('from',from);if(to)params.set('to',to);const query=params.toString()?`?${params}`:''
    const summaryRequest = api.get(`/accounts/summary${query}`)
    const path = { transactions: `/accounts/transactions?limit=100${query?`&${params}`:''}`, invoices: `/accounts/invoices?limit=100${query?`&${params}`:''}`, refunds: `/accounts/refunds${query}`, ledger: `/accounts/ledger${query}` }[view]
    const dataRequest = path ? api.get(path) : Promise.resolve({ data: { data: {} } })
    const reconciliationRequest = view === 'reports' ? api.get('/accounts/reconciliation') : Promise.resolve({ data: { data: null } })
    Promise.allSettled([summaryRequest, dataRequest, reconciliationRequest]).then(([summaryResult, dataResult, reconciliationResult]) => {
      if (!live) return
      if (summaryResult.status === 'fulfilled') setSummary(summaryResult.value.data.data)
      else setError(accountsError(summaryResult.reason, 'Could not load accounts data'))
      if (dataResult.status === 'fulfilled') {
        const result = dataResult.value.data.data
        setRows(result.transactions || result.invoices || result.refunds || result.entries || [])
      } else setError(accountsError(dataResult.reason, 'Could not load accounts data'))
      if (reconciliationResult.status === 'fulfilled') setReconciliation(reconciliationResult.value.data.data)
      else setError(accountsError(reconciliationResult.reason, 'Could not load reconciliation report'))
    }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [view,hospitalId,serviceType,status,from,to,refresh])
  const visible = rows.filter((row) => JSON.stringify(row).toLowerCase().includes(search.toLowerCase()))
  const cards = [
    ['Gross collections', summary?.grossCollections, ArrowUpRight, 'Captured payments, before refunds'],
    ["Today's captured", summary?.todayCollections, Activity, 'Verified today'],
    ['Monthly captured', summary?.monthlyCollections, CreditCard, 'Verified this month'],
    ['Outstanding receivables', summary?.outstandingReceivables, ArrowDownLeft, 'Open discharge balances'],
    ['Pending payments', summary?.pendingPayments, RefreshCw, 'Awaiting gateway confirmation'],
    ['Successful refunds', summary?.totalRefunds, ArrowDownLeft, 'Gateway confirmed'],
    ['Expenses', summary?.expenses, ArrowDownLeft, 'Approved expenses'],
    ['Net cash flow', summary?.netCashFlow, WalletCards, 'Collections less refunds and expenses'],
    ['Failed payments', summary?.failedPayments, Activity, 'Not included in collections'],
    ['Net collections', summary?.netCollections, WalletCards, 'Gross collections less refunds'],
  ]
  async function downloadInvoice(id, name) { try { const { data } = await api.get(`/accounts/invoices/${id}.pdf`, { responseType: 'blob' }); const url = URL.createObjectURL(data); const a = document.createElement('a'); a.href = url; a.download = `${name || 'invoice'}.pdf`; a.click(); URL.revokeObjectURL(url) } catch (e) { setError(accountsError(e, 'Invoice download failed')) } }
  async function requestRefund(row) { const amount = window.prompt(tr('Refund amount in rupees (up to {amount}):', { amount: money(row.amountPaise / 100, language, currency) })); if (!amount) return; const reason = window.prompt(tr('Refund reason:')); if (!reason) return; try { await api.post('/accounts/refunds', { paymentId: row._id, amountPaise: Math.round(Number(amount) * 100), reason }); setError(''); toast.success(tr('Refund request submitted.')); setRefresh((value) => value + 1) } catch (e) { setError(accountsError(e, 'Refund request failed')) } }
  async function decideRefund(row, decision) { try { await api.post(`/accounts/refunds/${row._id}/${decision}`, {}); setError(''); toast.success(tr(decision === 'approve' ? 'Refund approved.' : 'Refund rejected.')); setRefresh((value) => value + 1) } catch (e) { setError(accountsError(e, 'Refund update failed')) } }
  return <div className="accounts-page">
    <div className="accounts-heading"><div><div className="date-line"><span className="status-dot"/> {tr("FINANCIAL OPERATIONS")}</div><h1>{tr(headings[view] || headings.dashboard)}</h1><p>{tr("Verified financial records for your hospital workspace. Collections are not profit.")}</p></div><span className="live-label"><i/> {tr("INR")}</span></div>
    <div className="accounts-filters">{user?.role==='super_admin'&&<select aria-label={tr("Hospital filter")} value={hospitalId} onChange={e=>setHospitalId(e.target.value)}><option value="">{tr("All hospitals")}</option>{hospitals.map(h=><option key={h._id||h.id} value={h._id||h.id}>{h.name}</option>)}</select>}<select aria-label={tr("Service filter")} value={serviceType} onChange={e=>setServiceType(e.target.value)}><option value="">{tr("All services")}</option>{Object.entries(serviceLabels).map(([value,label])=><option key={value} value={value}>{tr(label)}</option>)}</select>{['transactions','refunds'].includes(view)&&<select aria-label={tr("Status filter")} value={status} onChange={e=>setStatus(e.target.value)}><option value="">{tr("All statuses")}</option>{Object.entries(statusLabels).map(([value,label])=><option key={value} value={value}>{tr(label)}</option>)}</select>}<label>{tr("From")}<input className="date-filter-focus" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>{tr("To")}<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></div>
    {error && <div className="accounts-error" role="alert">{error}</div>}
    {(view === 'dashboard' || view === 'reports') && <section className="accounts-stats">{cards.map(([label, value, Icon, note]) => <article className="stat-card" key={label}><div className="stat-top"><span>{tr(label)}</span><span className="stat-icon teal"><Icon size={18}/></span></div><div className="stat-number">{loading ? '…' : label === 'Failed payments' ? formatNumber(Number(value || 0), language) : money(value, language, currency)}</div><div className="stat-foot"><span className="stat-dot"/>{tr(note)}</div></article>)}</section>}
    {(view === 'dashboard' || view === 'reports') && summary && <Suspense fallback={<div className="chart-empty">{tr('Loading revenue charts…')}</div>}><AccountsCharts summary={summary} timeZone={timeZone} currency={currency}/></Suspense>}
    {view === 'reports' && <section className="panel accounts-reconciliation"><h3>{tr("Ledger reconciliation")}</h3>{reconciliation ? <><b className={reconciliation.status === 'reconciled' ? 'reconcile-ok' : 'reconcile-alert'}>{tr(reconciliation.status === 'reconciled' ? 'Reconciled' : 'Discrepancies found')}</b>{reconciliation.discrepancies?.map((d) => <p key={d.type}>{tr(({payment_ledger:'Payment and ledger totals differ',refund_ledger:'Refund and ledger totals differ',invoice_payment:'Invoice and payment totals differ',captured_payment_missing_gateway_reference:'Captured payment is missing a gateway reference',processed_refund_missing_gateway_reference:'Processed refund is missing a gateway reference'})[d.type] || 'Financial reconciliation discrepancy')}{d.count ? ` (${formatNumber(d.count, language)})` : ''}</p>)}</> : tr('Loading report…')}</section>}
    {['transactions','invoices','refunds','ledger'].includes(view) && <section className="panel accounts-transactions"><div className="panel-header"><div><h3>{tr(headings[view])}</h3><p>{tr("Financial history is retained for audit.")}</p></div><label className="accounts-search"><Search size={16}/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('Search {view}', { view: tr(headings[view]).toLowerCase() })}/></label></div>
      {loading ? <div className="chart-empty" role="status">{tr('Loading records…')}</div> : !visible.length ? <div className="chart-empty">{tr('No {view} records yet.', { view: tr(headings[view]).toLowerCase() })}</div> : <div className="accounts-table-wrap"><table className="accounts-table"><thead><tr>{view === 'invoices' ? <><th>{tr("Invoice")}</th><th>{tr("Patient")}</th><th>{tr("Service")}</th><th>{tr("Amount")}</th><th>{tr("Paid date")}</th><th aria-label={tr("Actions")}/></> : view === 'refunds' ? <><th>{tr("Refund")}</th><th>{tr("Payment")}</th><th>{tr("Amount")}</th><th>{tr("Reason")}</th><th>{tr("Status")}</th><th>{tr("Actions")}</th></> : view === 'ledger' ? <><th>{tr("Entry")}</th><th>{tr("Type")}</th><th>{tr("Reference")}</th><th>{tr("Debit")}</th><th>{tr("Credit")}</th><th>{tr("Date")}</th></> : <><th>{tr("Transaction")}</th><th>{tr("Patient")}</th><th>{tr("Service")}</th><th>{tr("Amount")}</th><th>{tr("Gateway reference")}</th><th>{tr("Date")}</th><th>{tr("Status")}</th><th aria-label={tr("Actions")}/></>}</tr></thead><tbody>{visible.map((row) => <tr key={row._id}>{view === 'invoices' ? <><td>{row.invoiceNumber}</td><td>{row.patientSnapshot?.name || row.patient?.fullName}<small>{row.patientSnapshot?.patientId || row.patient?.patientId}</small></td><td>{row.serviceDescription}</td><td>{money(row.amountPaise/100, language, currency)}</td><td>{formatDateTime(row.paidAt, language, timeZone, { dateStyle: 'medium' })}</td><td><button className="text-link" onClick={()=>downloadInvoice(row._id,row.invoiceNumber)}><Download size={14}/> {tr("PDF")}</button></td></> : view === 'refunds' ? <><td>{row.refundId}</td><td>{row.payment?.paymentId}</td><td>{money(row.amountPaise/100, language, currency)}</td><td>{row.reason}</td><td><span className={`payment-badge ${row.status}`}>{tr(labels[row.status] || row.status)}</span></td><td>{row.status==='requested'&&<><button className="text-link" onClick={()=>decideRefund(row,'approve')}>{tr("Approve")}</button> <button className="text-link" onClick={()=>decideRefund(row,'reject')}>{tr("Reject")}</button></>}</td></> : view === 'ledger' ? <><td>{row.entryId}</td><td>{tr(row.entryType)}</td><td>{String(row.referenceId)}</td><td>{money(row.debitPaise/100, language, currency)}</td><td>{money(row.creditPaise/100, language, currency)}</td><td>{formatDateTime(row.createdAt, language, timeZone)}</td></> : <><td><b>{row.paymentId}</b></td><td>{row.patient?.fullName || '—'}<small>{row.patient?.patientId || ''}</small></td><td>{tr(serviceLabels[row.serviceType] || row.serviceType || '')}</td><td>{money(row.amountPaise/100, language, currency)}</td><td>{row.gatewayPaymentId || row.gatewayOrderId || '—'}</td><td>{formatDateTime(row.createdAt, language, timeZone, { dateStyle: 'medium' })}</td><td><span className={`payment-badge ${row.status}`}>{tr(labels[row.status] || row.status)}</span></td><td>{['captured','partially_refunded'].includes(row.status)&&<button className="text-link" onClick={()=>requestRefund(row)}>{tr("Request refund")}</button>}</td></>}</tr>)}</tbody></table></div>}
    </section>}
    <footer className="page-footer"><span>{tr("Amounts are shown in Indian rupees.")}</span><span><CreditCard size={14}/> {tr("Captured payments only count as collections")}</span></footer>
  </div>
}



