import { useCallback, useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Pencil, X } from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { hospitalService } from '../../services/hospital.service'
import { useCustomization } from '../../customization/useCustomization'
import { formatCurrency, formatDateTime, formatNumber, formatPercent } from '../../i18n/messages'
import { translate } from '../../i18n/messages'
import AccessibleChartSummary from '../ui/AccessibleChartSummary'
import toast from 'react-hot-toast'
import './AccountsLocalization.css'
import './AnalyticsLocalization.css'
import './OperationsPage.css'
import './date-filter-focus.css'
const tr = (key, values) => translate(document.documentElement.lang, key, values)
const pharmacyError = (error, fallback) => {
  const message = error?.response?.data?.message || error?.message || fallback
  const insufficient = String(message).match(/^Insufficient unexpired stock for (.+)$/)
  if (insufficient) return tr('Insufficient unexpired stock for {medicineName}', { medicineName: insufficient[1] })
  const localized = tr(String(message))
  return document.documentElement.lang && document.documentElement.lang !== 'en' && localized === String(message) ? tr(fallback) : localized
}

const endpoint = {
  Pharmacy: '/operations/medicines', 'Medicine Directory': '/operations/medicines', 'Medicine Availability': '/operations/medicines',
  Prescriptions: '/operations/prescriptions', Dispensing: '/operations/dispensings', 'Pharmacy Bills': '/operations/dispensings',
  Returns: '/operations/dispensings', 'Pharmacy Stock Requests': '/operations/stock-requests', 'Inventory Stock Requests': '/operations/stock-requests',
  Suppliers: '/operations/suppliers', 'Purchase Orders': '/operations/purchase-orders', 'Goods Receipt': '/operations/purchase-orders',
  Warehouses: '/operations/warehouses', Inventory: '/operations/stock', 'Expiry Alerts': '/operations/stock',
  'Stock Movements': '/operations/movements', 'Stock Transfers': '/operations/transfers', 'Financial Reports': '/operations/reports/financial',
  'Hospital Analytics': '/operations/analytics', 'Audit Logs': '/operations/audit', 'General Inventory': '/operations/inventory-items',
}
const titleCase = (value) => { const label = String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()); return tr(label) }
const shortDate = (value, language = 'en', timeZone = 'Asia/Kolkata') => value ? formatDateTime(value, language, timeZone) : '—'
const auditResourceLabels = {
  Admission: 'Admission', Appointment: 'Appointment', Bed: 'Bed', Department: 'Department', Doctor: 'Doctor', Hospital: 'Hospital', Patient: 'Patient', Refund: 'Refund', Room: 'Room', User: 'User',
  Dispensing: 'Dispensing', DischargeRequest: 'Discharge request', GeneralInventoryTransfer: 'Inventory transfer', HospitalPaymentSettings: 'Payment settings', InventoryItem: 'Inventory item', LedgerEntry: 'Ledger entry', MedicalTest: 'Medical test', Medicine: 'Medicine', Notification: 'Notification', NotificationPreference: 'Notification preferences', PlatformSettings: 'Platform settings', Prescription: 'Prescription', PurchaseOrder: 'Purchase order', Revisit: 'Revisit', StockMovement: 'Stock movement', StockTransfer: 'Stock transfer', Supplier: 'Supplier', TestBooking: 'Test booking', Warehouse: 'Warehouse',
}
const auditResourceLabel = (resource) => resource ? tr(auditResourceLabels[resource] || resource) : '—'
const auditApiErrors = new Set(['Invalid user filter', 'Invalid date range'])
const auditError = (error, fallback) => {
  if (error?.response?.status === 403) return tr(fallback === 'Export failed.' ? 'Export permission required' : 'Audit permission required')
  const message = error?.response?.data?.message
  return auditApiErrors.has(message) ? tr(message) : tr(fallback)
}

export default function OperationsPage({ view, navIntent = null }) {
  const { user } = useAuth()
  const { config } = useCustomization()
  const language = config.language
  const timeZone = user?.hospital?.settings?.timezone || 'Asia/Kolkata'
  const currency = user?.hospital?.settings?.currency || 'INR'
  const isSuperAdmin = user?.role === 'super_admin'
  const [hospitals, setHospitals] = useState([])
  const [hospitalId, setHospitalId] = useState(user?.hospital?.id || '')
  const [items, setItems] = useState([])
  const [data, setData] = useState(null)
  const [search, setSearch] = useState(navIntent?.receiptNumber || navIntent?.orderNumber || '')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pageInfo, setPageInfo] = useState({ total: 0, limit: 25 })
  const [start, setStart] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10))
  const [end, setEnd] = useState(() => new Date().toISOString().slice(0, 10))
  const [period, setPeriod] = useState('daily')
  const [auditFilters, setAuditFilters] = useState({ actor: '', action: '', module: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [form, setForm] = useState({})
  const [editing, setEditing] = useState(null)
  const [invEditItem, setInvEditItem] = useState(null)
  const [invEditForm, setInvEditForm] = useState(null)
  const [invEditBusy, setInvEditBusy] = useState(false)
  const [invEditError, setInvEditError] = useState('')
  const [invSuppliers, setInvSuppliers] = useState([])
  const [invWarehouses, setInvWarehouses] = useState([])
  const [invAdjForm, setInvAdjForm] = useState({ warehouse: '', quantityDelta: '', reason: '' })
  const [invAdjBusy, setInvAdjBusy] = useState(false)
  const [dispenseRefresh, setDispenseRefresh] = useState(0)
  const [returnTarget, setReturnTarget] = useState(null)
  const [returnForm, setReturnForm] = useState({ medicine: '', quantity: '1', reason: '' })
  const [reqCreate, setReqCreate] = useState({ medicine: '', requestedQuantity: '10', reason: '' })
  const [reqMedicines, setReqMedicines] = useState([])
  const [busy, setBusy] = useState(false)
  const path = endpoint[view]
  const analytics = view === 'Hospital Analytics'
  const financial = view === 'Financial Reports'
  const audit = view === 'Audit Logs'
  const pharmacyView = ['Pharmacy', 'Prescriptions', 'Medicine Directory', 'Medicine Availability', 'Dispensing', 'Pharmacy Bills', 'Returns', 'Pharmacy Stock Requests'].includes(view)
  const inventoryView = ['Inventory', 'General Inventory', 'Inventory Stock Requests', 'Purchase Orders', 'Goods Receipt', 'Suppliers', 'Stock Movements', 'Expiry Alerts', 'Stock Transfers', 'Warehouses'].includes(view)

  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { if (isSuperAdmin) hospitalService.getHospitals({ limit: 100 }).then(({ data }) => { const list=data.data?.hospitals||[];setHospitals(list);if(!hospitalId&&list[0]&&view!=='Hospital Analytics')setHospitalId(list[0]._id) }).catch(() => setError(financial ? pharmacyError({ message: 'Unable to load hospitals.' }, 'Unable to load hospitals.') : audit ? auditError({ message: 'Unable to load hospitals.' }, 'Unable to load hospitals.') : 'Unable to load hospitals.')) }, [isSuperAdmin, view, hospitalId, financial, audit])

  const load = useCallback(async () => {
    if (isSuperAdmin && !hospitalId && !analytics) { setLoading(false); return }
    setLoading(true); setError('')
    try {
      const params = { start, end, page, limit: 25, period, ...(search ? { search } : {}), ...(statusFilter ? { active: statusFilter === 'active' } : {}), ...(audit ? auditFilters : {}), ...(hospitalId ? { hospital: hospitalId } : {}) }
      const response = await api.get(path, { params })
      const payload = response.data
      setData(payload.data || payload)
      setItems(payload.items || [])
      setPageInfo({ total: payload.total ?? (payload.items || []).length, limit: payload.limit || 25 })
    } catch (e) { setError(audit ? auditError(e, 'Unable to load audit logs.') : (pharmacyView || inventoryView || financial || analytics ? pharmacyError(e, analytics ? 'Unable to load analytics.' : financial ? 'Unable to load financial report.' : 'Unable to load this section.') : (e.response?.data?.message || 'Unable to load this section.'))) }
    finally { setLoading(false) }
  }, [path, start, end, search, page, hospitalId, isSuperAdmin, analytics, financial, period, audit, auditFilters, statusFilter, pharmacyView, inventoryView])
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (view !== 'Pharmacy Stock Requests') return
    api.get('/operations/medicines', hospitalId ? { params: { hospital: hospitalId, limit: 100 } } : { params: { limit: 100 } })
      .then((r) => setReqMedicines((r.data.items || []).filter((m) => m.isActive !== false)))
      .catch(() => {})
  }, [view, hospitalId])

  async function create(event) {
    event.preventDefault(); setBusy(true)
    try {
      const payload = { ...Object.fromEntries(Object.entries(form).filter(([, value]) => value !== '')), ...(hospitalId ? { hospital: hospitalId } : {}) }
      if (editing) {
        const resource = view === 'Suppliers' ? 'suppliers' : view === 'Warehouses' ? 'warehouses' : view === 'General Inventory' ? 'inventory-items' : 'medicines'
        await api.patch(`/operations/${resource}/${editing._id}`, payload)
      }
      else if (view === 'Medicine Directory' || view === 'Medicine Availability' || view === 'Pharmacy') await api.post('/operations/medicines', { ...payload, sellingPrice: Number(payload.sellingPrice), purchasePrice: Number(payload.purchasePrice || 0) })
      else if (view === 'Suppliers') await api.post('/operations/suppliers', payload)
      else if (view === 'Warehouses') await api.post('/operations/warehouses', payload)
      else if (view === 'General Inventory') await api.post('/operations/inventory-items', payload)
      else throw new Error('Creation is available from the relevant workflow endpoint.')
      setForm({}); setEditing(null); await load()
    } catch (e) { setError(pharmacyView || inventoryView ? pharmacyError(e, 'Unable to save.') : (e.response?.data?.message || e.message || 'Unable to save.')) }
    finally { setBusy(false) }
  }
  function beginEdit(item) {
    if (view === 'General Inventory') {
      openGeneralInventoryEdit(item)
      return
    }
    const keys = view === 'Suppliers' ? ['name','contactPerson','phone','email','address','gstin','notes'] : view === 'Warehouses' ? ['name','code','type','address'] : ['code','name','genericName','brand','category','manufacturer','dosageForm','strength','unit','purchasePrice','sellingPrice','taxRate','minimumStock','reorderLevel','prescriptionRequired']
    setEditing(item)
    setForm(Object.fromEntries(keys.map(key => [key, item[key] ?? ''])))
  }

  async function openGeneralInventoryEdit(item) {
    setInvEditError('')
    setInvEditItem(item)
    setInvEditForm({
      code: item.code || '',
      name: item.name || '',
      type: item.type || 'general_supply',
      category: item.category || '',
      description: item.description || '',
      unit: item.unit || 'unit',
      supplier: item.supplier?._id || item.supplier || '',
      purchasePrice: item.purchasePrice ?? 0,
      sellingPrice: item.sellingPrice ?? 0,
      reorderLevel: item.reorderLevel ?? item.minimumStock ?? 0,
      storageLocation: item.storageLocation || '',
      isActive: item.isActive !== false,
    })
    setInvAdjForm({
      warehouse: item.stock?.[0]?.warehouse?._id || '',
      quantityDelta: '',
      reason: '',
    })
    const params = hospitalId ? { hospital: hospitalId, limit: 100 } : { limit: 100 }
    try {
      const [sRes, wRes] = await Promise.all([
        api.get('/operations/suppliers', { params }).catch(() => ({ data: { items: [] } })),
        api.get('/operations/warehouses', { params }).catch(() => ({ data: { items: [] } })),
      ])
      const activeSuppliers = (sRes.data.items || []).filter((s) => s.isActive !== false)
      const activeWarehouses = (wRes.data.items || []).filter((w) => w.isActive !== false)
      setInvSuppliers(activeSuppliers)
      setInvWarehouses(activeWarehouses)
      setInvAdjForm((prev) => ({
        ...prev,
        warehouse: prev.warehouse || activeWarehouses[0]?._id || '',
      }))
    } catch { /* ignore non-fatal lookup */ }
  }

  async function saveGeneralInventoryEdit(e) {
    e.preventDefault()
    if (!invEditItem || invEditBusy) return
    const name = String(invEditForm?.name || '').trim()
    const unit = String(invEditForm?.unit || '').trim()
    const purchasePrice = Number(invEditForm?.purchasePrice ?? 0)
    const sellingPrice = Number(invEditForm?.sellingPrice ?? 0)
    const reorderLevel = Number(invEditForm?.reorderLevel ?? 0)
    if (!name) { setInvEditError(language === 'hi' ? 'आइटम का नाम आवश्यक है।' : 'Item name is required.'); return }
    if (!unit) { setInvEditError(language === 'hi' ? 'माप की इकाई आवश्यक है।' : 'Unit of measurement is required.'); return }
    if (!Number.isFinite(purchasePrice) || purchasePrice < 0 || !Number.isFinite(sellingPrice) || sellingPrice < 0 || !Number.isFinite(reorderLevel) || reorderLevel < 0) {
      setInvEditError(language === 'hi' ? 'कीमत और रीऑर्डर स्तर 0 या उससे अधिक होने चाहिए।' : 'Prices and reorder level must be non-negative numbers.')
      return
    }
    setInvEditBusy(true)
    setInvEditError('')
    try {
      await api.patch(`/operations/inventory-items/${invEditItem._id}`, {
        name,
        type: invEditForm.type,
        category: String(invEditForm.category || '').trim(),
        description: String(invEditForm.description || '').trim(),
        unit,
        supplier: invEditForm.supplier || null,
        purchasePrice,
        sellingPrice,
        reorderLevel,
        storageLocation: String(invEditForm.storageLocation || '').trim(),
        isActive: Boolean(invEditForm.isActive),
        ...(hospitalId ? { hospital: hospitalId } : {}),
      })
      toast.success(language === 'hi' ? 'इन्वेंटरी आइटम अपडेट किया गया' : 'Inventory item updated')
      setInvEditItem(null)
      setInvEditForm(null)
      await load()
    } catch (err) {
      const msg = err?.response?.data?.message || (language === 'hi' ? 'इन्वेंटरी आइटम अपडेट नहीं हो सका।' : 'Failed to update inventory item.')
      setInvEditError(msg)
      toast.error(msg)
    } finally {
      setInvEditBusy(false)
    }
  }

  async function submitInlineStockAdjustment() {
    if (!invEditItem || invAdjBusy) return
    const delta = Number(invAdjForm.quantityDelta)
    const reason = String(invAdjForm.reason || '').trim()
    if (!invAdjForm.warehouse) { setInvEditError(language === 'hi' ? 'स्टॉक समायोजन के लिए गोदाम चुनें।' : 'Select a warehouse for stock adjustment.'); return }
    if (!Number.isInteger(delta) || delta === 0) { setInvEditError(language === 'hi' ? 'शून्य से अलग पूर्ण संख्या दर्ज करें।' : 'Enter a non-zero whole number for quantity delta.'); return }
    if (!reason) { setInvEditError(language === 'hi' ? 'स्टॉक समायोजन के लिए कारण अनिवार्य है।' : 'A mandatory reason is required for stock adjustments.'); return }
    setInvAdjBusy(true)
    setInvEditError('')
    try {
      await api.post(`/operations/inventory-items/${invEditItem._id}/adjustments`, {
        warehouse: invAdjForm.warehouse,
        quantityDelta: delta,
        reason,
        ...(hospitalId ? { hospital: hospitalId } : {}),
      }, { headers: { 'Idempotency-Key': crypto.randomUUID() } })
      toast.success(language === 'hi' ? 'स्टॉक समायोजन ऑडिट लॉग के साथ सहेजा गया' : 'Stock adjustment recorded with audit trail')
      setInvAdjForm((prev) => ({ ...prev, quantityDelta: '', reason: '' }))
      setInvEditItem(null)
      setInvEditForm(null)
      await load()
    } catch (err) {
      const msg = err?.response?.data?.message || (language === 'hi' ? 'स्टॉक समायोजन विफल रहा।' : 'Stock adjustment failed.')
      setInvEditError(msg)
      toast.error(msg)
    } finally {
      setInvAdjBusy(false)
    }
  }
  async function updateStatus(item) {
    const active = !item.isActive
    if (!active && !window.confirm(pharmacyView || inventoryView ? tr('Deactivate {name}?', { name: item.name }) : `Deactivate ${item.name}?`)) return
    const resource = view === 'Suppliers' ? 'suppliers' : view === 'Warehouses' ? 'warehouses' : view === 'General Inventory' ? 'inventory-items' : 'medicines'
    try { await api.patch(`/operations/${resource}/${item._id}`, { isActive: active, ...(hospitalId ? { hospital: hospitalId } : {}) }); await load() }
    catch (e) { setError(pharmacyView || inventoryView ? pharmacyError(e, 'Unable to update status.') : (e.response?.data?.message || 'Unable to update status.')) }
  }
  async function dispense(item, itemSelection) {
    if (!window.confirm(tr('Dispense all prescribed items from eligible unexpired stock?'))) return
    try { await api.post('/operations/dispensings', { prescriptionId: item._id, ...(itemSelection ? { items: itemSelection } : {}), ...(hospitalId ? { hospital: hospitalId } : {}) }, { headers: { 'Idempotency-Key': crypto.randomUUID() } }); setDispenseRefresh(v=>v+1); await load() }
    catch (e) { setError(pharmacyError(e, 'Dispensing failed.')) }
  }
  async function downloadDispenseReceipt(disp) {
    try {
      const { data: blob } = await api.get(`/operations/dispensings/${disp._id}/receipt`, { responseType: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${disp.receiptNumber || 'receipt'}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) { setError(pharmacyError(e, 'Receipt download failed.')) }
  }
  async function submitReturn(e) {
    e.preventDefault()
    if (!returnTarget) return
    setBusy(true); setError('')
    try {
      await api.post(`/operations/dispensings/${returnTarget._id}/returns`, {
        medicine: returnForm.medicine,
        quantity: Number(returnForm.quantity),
        reason: returnForm.reason.trim(),
        ...(hospitalId ? { hospital: hospitalId } : {}),
      }, { headers: { 'Idempotency-Key': crypto.randomUUID() } })
      toast.success(tr('Return recorded and quarantined'))
      setReturnTarget(null)
      setReturnForm({ medicine: '', quantity: '1', reason: '' })
      await load()
    } catch (err) { setError(pharmacyError(err, 'Return failed.')) }
    finally { setBusy(false) }
  }
  async function submitPharmacyStockRequest(e) {
    e.preventDefault()
    const qty = Number(reqCreate.requestedQuantity)
    if (!reqCreate.medicine || !Number.isInteger(qty) || qty < 1) { setError(tr('Select medicine and positive whole quantity.')); return }
    setBusy(true); setError('')
    try {
      await api.post('/operations/stock-requests', {
        medicine: reqCreate.medicine,
        requestedQuantity: qty,
        reason: reqCreate.reason.trim() || 'Pharmacy replenishment request',
        ...(hospitalId ? { hospital: hospitalId } : {}),
      })
      toast.success(tr('Stock request sent'))
      setReqCreate({ medicine: '', requestedQuantity: '10', reason: '' })
      await load()
    } catch (err) { setError(pharmacyError(err, 'Could not submit stock request.')) }
    finally { setBusy(false) }
  }

  const fields = view === 'Suppliers' ? [['name','Supplier name'],['contactPerson','Contact person'],['phone','Phone'],['email','Email'],['address','Address'],['gstin','GSTIN'],['notes','Notes']] : view === 'Warehouses' ? [['name','Location name'],['code','Code'],['type','Type'],['address','Address']] : view === 'General Inventory' ? [['code','Code'],['name','Item name'],['type','Type'],['category','Category'],['unit','Unit'],['minimumStock','Minimum stock'],['reorderLevel','Reorder level']] : [['code','Medicine code'],['name','Medicine name'],['genericName','Generic name'],['brand','Brand'],['category','Category'],['manufacturer','Manufacturer'],['dosageForm','Dosage form'],['strength','Strength'],['unit','Unit'],['purchasePrice','Purchase price'],['sellingPrice','Selling price'],['minimumStock','Minimum stock'],['reorderLevel','Reorder level'],['taxRate','Configured tax rate']]
  const canCreate = ['Medicine Directory','Medicine Availability','Pharmacy','Suppliers','Warehouses','General Inventory'].includes(view)
  const baseRows = view === 'Expiry Alerts'
    ? items.filter((b) => b.expired || b.nearExpiry || b.stockStatus === 'low_stock')
    : view === 'Goods Receipt'
      ? items.filter((po) => ['submitted', 'partially_received'].includes(po.status))
      : items
  const rows = baseRows.filter((item) => !search || JSON.stringify(item).toLowerCase().includes(search.toLowerCase()))
  const hideMainTable = ['Prescriptions', 'Pharmacy Stock Requests', 'Inventory Stock Requests'].includes(view)
  const columns = audit ? ['When','User','Action','Module','Reference']
    : ['Inventory', 'Expiry Alerts'].includes(view) ? ['Medicine','Batch','Warehouse','Available','Expiry','Status']
    : view === 'Stock Movements' ? ['When','Medicine','Kind','Change','Warehouse','Reason']
    : ['Dispensing', 'Pharmacy Bills', 'Returns'].includes(view) ? ['Receipt','Patient','Items','Total','Dispensed','Actions']
    : ['Purchase Orders', 'Goods Receipt'].includes(view) ? ['Order','Supplier','Status','Items','Created']
    : view === 'Stock Transfers' ? ['Transfer','Medicine','Source → destination','Quantity','Status']
    : view === 'General Inventory' ? ['Item','Code / type','Available by location','Status','Actions']
    : ['Name','Code / details','Status','Actions']
  return <section className={`panel${analytics ? ' analytics-page' : ''}`} style={{ padding: 24, minHeight: 480 }}>
    <div className="panel-header"><div><h2>{tr(view)}</h2><p>{tr(analytics ? 'Hospital level operational indicators' : financial ? 'Database-only financial report; pharmacy purchases are received purchase orders, separate from the Accounts ledger.' : audit ? 'Append-only activity. Sensitive fields are redacted.' : 'Hospital scoped operations and immutable stock history.')}</p></div>{(financial||audit)&&<button className="btn-secondary" onClick={async()=>{try{const {data}=await api.get(path,{params:{start,end,period,hospital:hospitalId,format:'csv',...(audit?auditFilters:{})},responseType:'blob'});const url=URL.createObjectURL(data);const a=document.createElement('a');a.href=url;a.download=`${audit?'audit-log':'financial-report'}.csv`;a.click();URL.revokeObjectURL(url)}catch(e){setError(audit ? auditError(e, 'Export failed.') : financial ? pharmacyError(e, 'Export failed.') : tr(e.response?.data?.message||'Export failed.'))}}}>{tr("Export CSV")}</button>}</div>
    {isSuperAdmin && <div className="ops-filter-row"><label className="ops-date-label">{tr("Hospital")} <select className="ops-field" value={hospitalId} onChange={e=>setHospitalId(e.target.value)}><option value="">{analytics ? tr('All hospitals') : tr('Select a hospital')}</option>{hospitals.map(h=><option key={h._id} value={h._id}>{h.name}</option>)}</select></label></div>}
    {(analytics || financial) && <div className="ops-filter-row"><label className="ops-date-label">{tr("From")} <input className="ops-field date-filter-focus" type="date" value={start} onChange={e => setStart(e.target.value)} /></label><label className="ops-date-label">{tr("To")} <input className={financial ? 'ops-field date-filter-focus' : 'ops-field'} type="date" value={end} onChange={e => setEnd(e.target.value)} /></label></div>}
    {audit && <div className="ops-filter-row"><input className="ops-field" aria-label={tr("Filter by user ID")} placeholder={tr("User ID")} value={auditFilters.actor} onChange={e=>setAuditFilters(v=>({...v,actor:e.target.value}))}/><input className="ops-field" aria-label={tr("Filter audit action")} placeholder={tr("Action")} value={auditFilters.action} onChange={e=>setAuditFilters(v=>({...v,action:e.target.value}))}/><input className="ops-field" aria-label={tr("Filter audit module")} placeholder={tr("Module")} value={auditFilters.module} onChange={e=>setAuditFilters(v=>({...v,module:e.target.value}))}/><label className="ops-date-label">{tr("From")} <input className="ops-field" type="date" value={start} onChange={e=>setStart(e.target.value)}/></label><label className="ops-date-label">{tr("To")} <input className="ops-field" type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label></div>}
    {financial&&<label className="ops-date-label">{tr("Collection grouping")} <select className="ops-field" value={period} onChange={e=>setPeriod(e.target.value)}><option value="daily">{tr("Daily")}</option><option value="weekly">{tr("Weekly")}</option><option value="monthly">{tr("Monthly")}</option><option value="yearly">{tr("Yearly")}</option></select></label>}
    {canCreate && <form onSubmit={create} onInvalid={(event)=>{if(pharmacyView || inventoryView){event.preventDefault();setError(tr('Required field'))}}} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>{fields.map(([key,label]) => key==='type'&&view==='General Inventory' ? <select className="ops-field" key={key} aria-label={tr(label)} value={form[key]||''} onChange={e=>setForm({...form,[key]:e.target.value})} required><option value="">{tr("Inventory type")}</option>{[['medical_consumable','Medical consumable'],['laboratory_supply','Laboratory supply'],['general_supply','General supply'],['equipment_asset','Equipment / asset']].map(([v,l])=><option key={v} value={v}>{tr(l)}</option>)}</select> : <input className="ops-field" key={key} aria-label={tr(label)} placeholder={tr(label)} type={key==='email'?'email':(['purchasePrice','sellingPrice','taxRate','minimumStock','reorderLevel'].includes(key)?'number':'text')} step={pharmacyView&&['purchasePrice','sellingPrice','taxRate'].includes(key)?'0.01':undefined} min={['purchasePrice','sellingPrice','taxRate','minimumStock','reorderLevel'].includes(key)?0:undefined} value={form[key] ?? ''} onChange={e => setForm({ ...form, [key]: e.target.value })} required={['name','code','sellingPrice'].includes(key)} />)}<button className="primary-btn" disabled={busy}>{busy ? tr('Saving…') : editing ? tr('Save changes') : tr(view === 'Suppliers' ? 'Add supplier' : view === 'Warehouses' ? 'Add location' : view === 'General Inventory' ? 'Add item' : 'Add medicine')}</button>{editing&&<button type="button" className="btn-secondary" onClick={()=>{setEditing(null);setForm({})}}>{tr("Cancel edit")}</button>}</form>}
    {!analytics && !financial && <div className="ops-filter-row"><input className="ops-field" aria-label={tr("Search records")} placeholder={tr("Search records")} value={search} onChange={e => {setSearch(e.target.value);setPage(1)}} style={{ minWidth: 260, maxWidth: 360 }} />{['Suppliers','Warehouses','General Inventory'].includes(view)&&<select className="ops-field" aria-label={tr("Filter active status")} value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setPage(1)}}><option value="">{tr("All statuses")}</option><option value="active">{tr("Active")}</option><option value="inactive">{tr("Inactive")}</option></select>}</div>}
    {error && <div role="alert" style={{ color: '#a11', padding: 12 }}>{error}</div>}
    <div className="ws-header" style={{ marginBottom: 14 }}>
      <div>
        <span className="ws-eyebrow">{tr(pharmacyView ? 'Pharmacy workspace' : inventoryView ? 'Inventory & procurement workspace' : 'Hospital operations')}</span>
        <h2 style={{ margin: '2px 0 0', fontSize: 18 }}>{tr(view)}</h2>
      </div>
    </div>
    {['Prescriptions', 'Dispensing'].includes(view) && !loading && <div className="ws-panel" style={{ marginBottom: 18 }}><h3 style={{ marginTop: 0 }}>{tr("Eligible prescriptions")}</h3><PrescriptionQueue onDispense={dispense} hospitalId={hospitalId} refresh={dispenseRefresh} /><PrescriptionAuthoring user={user} hospitalId={hospitalId} onSaved={load} /></div>}
    {view === 'Pharmacy Stock Requests' && (
      <div className="ws-panel" style={{ marginBottom: 18 }}>
        <form onSubmit={submitPharmacyStockRequest} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <select required aria-label={tr('Medicine')} value={reqCreate.medicine} onChange={(e) => setReqCreate({ ...reqCreate, medicine: e.target.value })}>
            <option value="">{tr('Select medicine')}</option>
            {reqMedicines.map((m) => <option key={m._id} value={m._id}>{m.name} ({m.code})</option>)}
          </select>
          <input type="number" min="1" required aria-label={tr('Requested quantity')} value={reqCreate.requestedQuantity} onChange={(e) => setReqCreate({ ...reqCreate, requestedQuantity: e.target.value })} style={{ width: 110 }} />
          <input placeholder={tr('Reason')} value={reqCreate.reason} onChange={(e) => setReqCreate({ ...reqCreate, reason: e.target.value })} style={{ flex: '1 1 200px' }} />
          <button type="submit" className="primary-btn" disabled={busy}>{tr('Request stock')}</button>
        </form>
        <StockRequestsPanel hospitalId={hospitalId} user={user} onDone={load} />
      </div>
    )}
    {view === 'Inventory Stock Requests' && <StockRequestsPanel hospitalId={hospitalId} user={user} onDone={load} />}
    {returnTarget && (
      <form onSubmit={submitReturn} className="ws-panel" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
        <strong>{tr('Return items')}: {returnTarget.receiptNumber}</strong>
        <select required aria-label={tr('Medicine')} value={returnForm.medicine} onChange={(e) => setReturnForm({ ...returnForm, medicine: e.target.value })}>
          <option value="">{tr('Select medicine')}</option>
          {(returnTarget.items || []).map((line) => <option key={line.medicine} value={line.medicine}>{line.medicineName || line.medicine} ({tr('Dispensed')}: {line.quantity})</option>)}
        </select>
        <input type="number" min="1" required aria-label={tr('Quantity')} value={returnForm.quantity} onChange={(e) => setReturnForm({ ...returnForm, quantity: e.target.value })} style={{ width: 100 }} />
        <input required minLength={3} placeholder={tr('Return reason')} value={returnForm.reason} onChange={(e) => setReturnForm({ ...returnForm, reason: e.target.value })} style={{ flex: '1 1 200px' }} />
        <button type="submit" className="primary-btn" disabled={busy}>{tr('Confirm return')}</button>
        <button type="button" className="btn-secondary" onClick={() => setReturnTarget(null)}>{tr('Cancel')}</button>
      </form>
    )}
    {hideMainTable ? null : loading ? <p role={pharmacyView || inventoryView || analytics || audit ? 'status' : undefined}>{tr("Loading…")}</p> : analytics ? <Analytics data={data} language={language} timeZone={timeZone} currency={currency} /> : financial ? <Financial data={data} language={language} timeZone={timeZone} currency={currency} /> : <div className="ops-table-wrap"><table className="ops-table"><thead><tr>{columns.map(x => <th key={x}>{tr(x)}</th>)}</tr></thead><tbody>{rows.map(item => <tr key={item._id}>{view === 'Audit Logs' ? <><td>{shortDate(item.createdAt, language, timeZone)}</td><td>{item.actor?.name || '—'}</td><td>{item.action ? tr(item.action) : '—'}</td><td>{auditResourceLabel(item.resource)}</td><td><details className="ops-details"><summary>{item.resourceId||tr('Details')}</summary><pre>{JSON.stringify(item.metadata||{},null,2)}</pre></details></td></> : ['Inventory', 'Expiry Alerts'].includes(view) ? <><td>{item.medicine?.name}</td><td>{item.batchNumber}</td><td>{item.warehouse?.name}</td><td>{formatNumber(item.availableQuantity, language)}</td><td>{shortDate(item.expiryDate, language, timeZone)}</td><td>{titleCase(item.stockStatus)}</td></> : view === 'Stock Movements' ? <><td>{shortDate(item.occurredAt || item.createdAt, language, timeZone)}</td><td>{item.medicine?.name || '—'}</td><td>{titleCase(item.kind)}</td><td>{item.quantityDelta > 0 ? `+${item.quantityDelta}` : item.quantityDelta}</td><td>{item.warehouse?.name || '—'}</td><td>{item.reason || '—'}</td></> : ['Dispensing', 'Pharmacy Bills', 'Returns'].includes(view) ? <><td>{item.receiptNumber}</td><td>{item.patient?.patientId}</td><td>{formatNumber(item.items?.length || 0, language)}</td><td>{formatCurrency(item.totalAmount, language, currency)} · {tr(item.paymentStatus || 'pending')}</td><td>{shortDate(item.occurredAt||item.createdAt, language, timeZone)}</td><td><div className="admin-actions-row"><button type="button" className="admin-action-btn" onClick={() => downloadDispenseReceipt(item)}>{tr('Receipt PDF')}</button>{view === 'Returns' && <button type="button" className="admin-action-btn" onClick={() => { setReturnTarget(item); setReturnForm({ medicine: item.items?.[0]?.medicine || '', quantity: '1', reason: '' }) }}>{tr('Return')}</button>}</div></td></> : ['Purchase Orders', 'Goods Receipt'].includes(view) ? <><td>{item.orderNumber}</td><td>{item.supplier?.name}</td><td>{tr(({ draft: 'Draft', submitted: 'Submitted', partially_received: 'Partially Received', received: 'Received', cancelled: 'Cancelled' })[item.status] || item.status)}</td><td>{formatNumber(item.items?.length || 0, language)}</td><td>{shortDate(item.createdAt, language, timeZone)}</td></> : view === 'Stock Transfers' ? <><td>{item.transferNumber}</td><td>{item.medicine?.name}</td><td>{item.source?.name} → {item.destination?.name}</td><td>{formatNumber(item.quantity, language)}</td><td>{titleCase(item.status)}</td></> : <><td>{item.name}</td><td>{item.code || item.email || item.phone || item.type || item.genericName || item._id}</td><td>{view === 'General Inventory' ? (item.stock || []).map(stock => `${stock.warehouse?.name || tr('Warehouse')}: ${formatNumber(stock.quantity, language)}`).join(' · ') || tr('No stock') : tr(item.isActive === false ? 'Inactive' : 'Active')}</td><td>{['Suppliers','Warehouses','General Inventory','Medicine Directory','Medicine Availability','Pharmacy'].includes(view) && <div className="admin-actions-row"><button type="button" className="admin-action-btn inv-edit-btn" onClick={()=>beginEdit(item)} aria-label={`${tr('Edit')} ${item.name}`}>{view === 'General Inventory' && <Pencil size={13} />}<span>{tr("Edit")}</span></button><button type="button" className="admin-action-btn" onClick={()=>updateStatus(item)}>{tr(item.isActive ? 'Deactivate' : 'Activate')}</button></div>}</td></>}</tr>)}</tbody></table>{!rows.length && <p style={{ padding: 20 }}>{tr("No records found.")}</p>}</div>}
    {!hideMainTable&&!analytics&&!financial&&pageInfo.total>pageInfo.limit&&<div style={{display:'flex',justifyContent:'flex-end',gap:12,alignItems:'center',marginTop:14}}><span>{(pharmacyView || audit) ? tr('Page {page} of {pages}', { page: formatNumber(page, language), pages: formatNumber(Math.ceil(pageInfo.total/pageInfo.limit), language) }) : `Page ${page} of ${Math.ceil(pageInfo.total/pageInfo.limit)}`}</span><button className="btn-secondary" disabled={page<=1} onClick={()=>setPage(n=>n-1)}>{tr("Previous")}</button><button className="btn-secondary" disabled={page>=Math.ceil(pageInfo.total/pageInfo.limit)} onClick={()=>setPage(n=>n+1)}>{tr("Next")}</button></div>}
    {['Purchase Orders','Goods Receipt','Stock Transfers','Inventory','General Inventory'].includes(view) && <OperationsWorkflow view={view === 'Goods Receipt' ? 'Purchase Orders' : view} rows={baseRows} onDone={load} hospitalId={hospitalId} />}
    {view === 'Purchase Orders' && <StockRequestsPanel hospitalId={hospitalId} user={user} onDone={load} />}
    {view === 'General Inventory' && <GeneralInventoryActions items={items} hospitalId={hospitalId} onDone={load} timeZone={timeZone} />}
    {invEditItem && invEditForm && (
      <div className="inv-modal-backdrop" role="dialog" aria-modal="true" aria-label={language === 'hi' ? 'इन्वेंटरी आइटम संपादित करें' : 'Edit Inventory Item'} onClick={(e) => { if (e.target === e.currentTarget && !invEditBusy) { setInvEditItem(null); setInvEditForm(null) } }}>
        <div className="inv-modal">
          <div className="inv-modal-header">
            <div>
              <h3>{language === 'hi' ? 'इन्वेंटरी आइटम संपादित करें' : 'Edit Inventory Item'}</h3>
              <p className="inv-modal-sub">
                {language === 'hi'
                  ? 'आइटम कोड और ऐतिहासिक वित्तीय रिकॉर्ड अपरिवर्तित रहते हैं।'
                  : 'Item code, historical stock movements, purchase orders, and invoices are preserved.'}
              </p>
            </div>
            <button type="button" className="inv-modal-close" aria-label={tr('Cancel')} onClick={() => { if (!invEditBusy) { setInvEditItem(null); setInvEditForm(null) } }}>
              <X size={16} />
            </button>
          </div>

          <form onSubmit={saveGeneralInventoryEdit}>
            <div className="inv-form-grid">
              <div className="inv-field">
                <label htmlFor="inv-edit-code">{language === 'hi' ? 'आइटम कोड (अपरिवर्तनीय)' : 'Item Code (Immutable)'}</label>
                <input id="inv-edit-code" className="inv-input" value={invEditForm.code} disabled readOnly />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-name">{language === 'hi' ? 'आइटम का नाम *' : 'Item Name *'}</label>
                <input id="inv-edit-name" className="inv-input" required value={invEditForm.name} onChange={(e) => setInvEditForm({ ...invEditForm, name: e.target.value })} />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-category">{language === 'hi' ? 'श्रेणी' : 'Category'}</label>
                <input id="inv-edit-category" className="inv-input" value={invEditForm.category} onChange={(e) => setInvEditForm({ ...invEditForm, category: e.target.value })} />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-unit">{language === 'hi' ? 'माप की इकाई *' : 'Unit of Measurement *'}</label>
                <input id="inv-edit-unit" className="inv-input" required value={invEditForm.unit} onChange={(e) => setInvEditForm({ ...invEditForm, unit: e.target.value })} />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-supplier">{language === 'hi' ? 'आपूर्तिकर्ता' : 'Supplier'}</label>
                <select id="inv-edit-supplier" className="inv-select" value={invEditForm.supplier} onChange={(e) => setInvEditForm({ ...invEditForm, supplier: e.target.value })}>
                  <option value="">{language === 'hi' ? 'कोई आपूर्तिकर्ता नहीं' : 'No supplier linked'}</option>
                  {invSuppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
                </select>
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-location">{language === 'hi' ? 'भंडारण स्थान' : 'Storage Location'}</label>
                <input id="inv-edit-location" className="inv-input" value={invEditForm.storageLocation} onChange={(e) => setInvEditForm({ ...invEditForm, storageLocation: e.target.value })} placeholder={language === 'hi' ? 'जैसे रैक A-12' : 'e.g., Rack A-12 / Central Store'} />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-purchase">{language === 'hi' ? 'क्रय मूल्य' : 'Purchase Price'}</label>
                <input id="inv-edit-purchase" className="inv-input" type="number" min="0" step="0.01" value={invEditForm.purchasePrice} onChange={(e) => setInvEditForm({ ...invEditForm, purchasePrice: e.target.value })} />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-selling">{language === 'hi' ? 'विक्रय मूल्य' : 'Selling Price'}</label>
                <input id="inv-edit-selling" className="inv-input" type="number" min="0" step="0.01" value={invEditForm.sellingPrice} onChange={(e) => setInvEditForm({ ...invEditForm, sellingPrice: e.target.value })} />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-reorder">{language === 'hi' ? 'रीऑर्डर स्तर' : 'Reorder Level'}</label>
                <input id="inv-edit-reorder" className="inv-input" type="number" min="0" step="1" value={invEditForm.reorderLevel} onChange={(e) => setInvEditForm({ ...invEditForm, reorderLevel: e.target.value })} />
              </div>
              <div className="inv-field">
                <label htmlFor="inv-edit-status">{language === 'hi' ? 'स्थिति' : 'Status'}</label>
                <select id="inv-edit-status" className="inv-select" value={invEditForm.isActive ? 'active' : 'inactive'} onChange={(e) => setInvEditForm({ ...invEditForm, isActive: e.target.value === 'active' })}>
                  <option value="active">{tr('Active')}</option>
                  <option value="inactive">{tr('Inactive')}</option>
                </select>
              </div>
              <div className="inv-field full">
                <label htmlFor="inv-edit-desc">{language === 'hi' ? 'विवरण' : 'Description'}</label>
                <textarea id="inv-edit-desc" className="inv-textarea" value={invEditForm.description} onChange={(e) => setInvEditForm({ ...invEditForm, description: e.target.value })} />
              </div>
            </div>

            <div className="inv-stock-box">
              <h4>{language === 'hi' ? 'स्टॉक मात्रा (केवल ऑडिट समायोजन द्वारा)' : 'Stock Quantity (Audit-Tracked Adjustment Only)'}</h4>
              <p className="inv-stock-hint">
                {language === 'hi'
                  ? 'स्टॉक मात्रा सीधे बदली नहीं जा सकती। परिवर्तन के लिए अनिवार्य कारण के साथ स्टॉक समायोजन दर्ज करें।'
                  : 'Stock quantity cannot be overwritten directly. Use an audited stock adjustment with a mandatory reason.'}
              </p>
              <div className="inv-stock-chips">
                {(invEditItem.stock || []).length > 0
                  ? invEditItem.stock.map((s) => (
                      <span className="inv-stock-chip" key={s._id || s.warehouse?._id}>
                        {s.warehouse?.name || tr('Warehouse')}: {formatNumber(s.quantity, language)}
                      </span>
                    ))
                  : <span className="inv-stock-chip">{tr('No stock')}</span>}
              </div>
              <div className="inv-form-grid">
                <div className="inv-field">
                  <label htmlFor="inv-adj-wh">{language === 'hi' ? 'गोदाम' : 'Warehouse'}</label>
                  <select id="inv-adj-wh" className="inv-select" value={invAdjForm.warehouse} onChange={(e) => setInvAdjForm({ ...invAdjForm, warehouse: e.target.value })}>
                    <option value="">{tr('Select warehouse')}</option>
                    {invWarehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
                  </select>
                </div>
                <div className="inv-field">
                  <label htmlFor="inv-adj-delta">{language === 'hi' ? 'मात्रा परिवर्तन (+/-)' : 'Quantity Delta (+/-)'}</label>
                  <input id="inv-adj-delta" className="inv-input" type="number" step="1" placeholder="e.g. 5 or -2" value={invAdjForm.quantityDelta} onChange={(e) => setInvAdjForm({ ...invAdjForm, quantityDelta: e.target.value })} />
                </div>
                <div className="inv-field full">
                  <label htmlFor="inv-adj-reason">{language === 'hi' ? 'समायोजन कारण (अनिवार्य)' : 'Adjustment Reason (Mandatory)'}</label>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input id="inv-adj-reason" className="inv-input" style={{ flex: '1 1 220px' }} placeholder={language === 'hi' ? 'भौतिक गणना मिलान / क्षति सुधार' : 'Physical count reconciliation / correction'} value={invAdjForm.reason} onChange={(e) => setInvAdjForm({ ...invAdjForm, reason: e.target.value })} />
                    <button type="button" className="btn-secondary" disabled={invAdjBusy || invEditBusy} onClick={submitInlineStockAdjustment}>
                      {invAdjBusy ? tr('Saving…') : (language === 'hi' ? 'स्टॉक समायोजित करें' : 'Adjust Stock')}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {invEditError && <div className="inv-modal-error" role="alert">{invEditError}</div>}

            <div className="inv-modal-footer">
              <button type="button" className="btn-secondary" disabled={invEditBusy} onClick={() => { setInvEditItem(null); setInvEditForm(null) }}>
                {tr('Cancel')}
              </button>
              <button type="submit" className="primary-btn" disabled={invEditBusy}>
                {invEditBusy ? tr('Saving…') : (language === 'hi' ? 'परिवर्तन सहेजें' : 'Save Changes')}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
  </section>
}

function PrescriptionQueue({ onDispense, hospitalId, refresh }) {
  const requestKey=`${hospitalId||''}:${refresh}`
  const [items,setItems]=useState([]),[quantities,setQuantities]=useState({}),[loadedKey,setLoadedKey]=useState(''),[error,setError]=useState('')
  const [reqForm,setReqForm]=useState(null),[reqBusy,setReqBusy]=useState(false)
  const loading=loadedKey!==requestKey
  useEffect(()=>{let live=true;api.get('/operations/prescriptions',hospitalId?{params:{hospital:hospitalId}}:undefined).then(r=>{if(live){setItems(r.data.items||[]);setError('')}}).catch(e=>{if(live){setItems([]);setError(pharmacyError(e,'Prescriptions could not be loaded.'))}}).finally(()=>live&&setLoadedKey(requestKey));return()=>{live=false}},[hospitalId,refresh,requestKey])
  if(loading)return <p role="status">{tr('Loading prescriptions…')}</p>
  if(error)return <p role="alert">{error}</p>
  async function submitReplenish(e) {
    e.preventDefault()
    if (!reqForm || reqBusy) return
    const qty = Number(reqForm.requestedQuantity)
    if (!Number.isInteger(qty) || qty < 1) { toast.error(tr('Choose a medicine, dosage, and positive whole quantity.')); return }
    setReqBusy(true)
    try {
      await api.post('/operations/stock-requests', {
        medicine: reqForm.medicine,
        requestedQuantity: qty,
        reason: String(reqForm.reason || '').trim() || 'Low stock during prescription dispensing',
        ...(hospitalId ? { hospital: hospitalId } : {}),
      })
      toast.success(tr('Stock request sent'))
      setReqForm(null)
    } catch (err) {
      toast.error(pharmacyError(err, 'Could not submit stock request.'))
    } finally {
      setReqBusy(false)
    }
  }
  return <>{reqForm && <form onSubmit={submitReplenish} style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',padding:12,marginBottom:12,background:'#f8fafc',border:'1px solid #cbd5e1',borderRadius:8}}><strong>{tr('Request stock')}: {reqForm.medicineName}</strong><input type="number" min="1" required aria-label={tr('Requested quantity')} value={reqForm.requestedQuantity} onChange={e=>setReqForm({...reqForm,requestedQuantity:e.target.value})} style={{width:110}} /><input placeholder={tr('Reason')} value={reqForm.reason} onChange={e=>setReqForm({...reqForm,reason:e.target.value})} style={{flex:'1 1 200px'}} /><button type="submit" className="primary-btn" disabled={reqBusy}>{reqBusy?tr('Sending…'):tr('Submit request')}</button><button type="button" className="btn-secondary" onClick={()=>setReqForm(null)}>{tr('Cancel')}</button></form>}{items.length?<div className="pharmacy-prescription-queue" style={{display:'grid',gap:10}}>{items.map(p=><div key={p._id} style={{padding:12,border:'1px solid #e6eaf0'}}><div><b>{p.patient?.patientId} · {p.patient?.fullName}</b><small style={{display:'block'}}>{p.doctor?.fullName}</small></div>{p.items?.map(line=><div className="pharmacy-queue-line" key={line.medicine} style={{display:'flex',gap:8,alignItems:'center',marginTop:8,flexWrap:'wrap'}}><span>{line.medicineName} · {tr('Prescribed')}: {formatNumber(line.quantity,document.documentElement.lang)}, {tr('Dispensed')}: {formatNumber(line.dispensedQuantity,document.documentElement.lang)}, {tr('Remaining')}: {formatNumber(line.remainingQuantity,document.documentElement.lang)}, {tr('Available stock')}: {formatNumber(line.availableStock??0,document.documentElement.lang)}</span><input aria-label={tr('Dispense {medicineName}',{medicineName:line.medicineName})} type="number" min="0" max={line.remainingQuantity} value={quantities[`${p._id}:${line.medicine}`]??line.remainingQuantity} onChange={e=>setQuantities(v=>({...v,[`${p._id}:${line.medicine}`]:Number(e.target.value)}))}/>{(line.availableStock??0)<line.remainingQuantity&&<button type="button" className="btn-secondary" onClick={()=>setReqForm({medicine:line.medicine,medicineName:line.medicineName,requestedQuantity:Math.max(1,line.remainingQuantity-(line.availableStock??0)),reason:'Low stock during prescription dispensing'})}>{tr('Request stock')}</button>}</div>)}<button className="primary-btn" style={{marginTop:10}} onClick={()=>{const selected=p.items.map(line=>({medicine:line.medicine,quantity:Number(quantities[`${p._id}:${line.medicine}`]??line.remainingQuantity)})).filter(line=>line.quantity>0);if(!selected.length){window.alert(tr('Select a positive quantity to dispense.'));return}if(window.confirm(tr('Confirm dispensing the selected prescribed quantities?')))onDispense(p,selected)}}>{tr("Dispense selected quantities")}</button></div>)}</div>:<p>{tr("No eligible prescriptions.")}</p>}</>
}

function StockRequestsPanel({ hospitalId, user, onDone }) {
  const [requests, setRequests] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [warehouses, setWarehouses] = useState([])
  const [poTarget, setPoTarget] = useState(null)
  const [poForm, setPoForm] = useState({ supplier: '', warehouse: '', purchasePrice: '50' })
  const [busyId, setBusyId] = useState('')
  const canManagePurchase = user?.role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes('purchase:manage')
  const loadRequests = useCallback(async () => {
    const params = hospitalId ? { hospital: hospitalId } : undefined
    try {
      const [rRes, sRes, wRes] = await Promise.all([
        api.get('/operations/stock-requests', { params }),
        canManagePurchase ? api.get('/operations/suppliers', { params }).catch(() => ({ data: { items: [] } })) : Promise.resolve({ data: { items: [] } }),
        canManagePurchase ? api.get('/operations/warehouses', { params }).catch(() => ({ data: { items: [] } })) : Promise.resolve({ data: { items: [] } }),
      ])
      setRequests(rRes.data.items || [])
      setSuppliers((sRes.data.items || []).filter((x) => x.isActive !== false))
      setWarehouses((wRes.data.items || []).filter((x) => x.isActive !== false))
    } catch {}
  }, [hospitalId, canManagePurchase])
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { loadRequests() }, [loadRequests])
  async function updateReqStatus(id, status, extra = {}) {
    setBusyId(id)
    try {
      await api.patch(`/operations/stock-requests/${id}/status`, { status, ...extra, ...(hospitalId ? { hospital: hospitalId } : {}) })
      toast.success(tr('Stock request updated'))
      await loadRequests()
      if (onDone) onDone()
    } catch (e) {
      toast.error(pharmacyError(e, 'Could not update stock request.'))
    } finally {
      setBusyId('')
    }
  }
  async function createPoFromRequest(e) {
    e.preventDefault()
    if (!poTarget || !poForm.supplier || !poForm.warehouse) { toast.error(tr('Select supplier and warehouse')); return }
    setBusyId(poTarget._id)
    try {
      const poRes = await api.post('/operations/purchase-orders', {
        supplier: poForm.supplier,
        warehouse: poForm.warehouse,
        items: [{ medicine: poTarget.medicine?._id || poTarget.medicine, quantity: poTarget.requestedQuantity, purchasePrice: Number(poForm.purchasePrice || 0) }],
        ...(hospitalId ? { hospital: hospitalId } : {}),
      })
      const poId = poRes.data?.item?._id
      await api.patch(`/operations/stock-requests/${poTarget._id}/status`, { status: 'ordered', purchaseOrder: poId, ...(hospitalId ? { hospital: hospitalId } : {}) })
      toast.success(tr('Purchase order created for stock request'))
      setPoTarget(null)
      await loadRequests()
      if (onDone) onDone()
    } catch (err) {
      toast.error(pharmacyError(err, 'Could not create purchase order.'))
    } finally {
      setBusyId('')
    }
  }
  if (!requests.length) return null
  return (
    <div style={{ marginTop: 20 }}>
      <h3>{tr('Incoming stock requests')}</h3>
      {poTarget && (
        <form onSubmit={createPoFromRequest} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: 12, marginBottom: 12, background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>{poTarget.requestNumber} · {poTarget.medicine?.name} ({poTarget.requestedQuantity})</strong>
          <select required aria-label={tr('Supplier')} value={poForm.supplier} onChange={(e) => setPoForm({ ...poForm, supplier: e.target.value })}>
            <option value="">{tr('Select supplier')}</option>
            {suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
          <select required aria-label={tr('Warehouse')} value={poForm.warehouse} onChange={(e) => setPoForm({ ...poForm, warehouse: e.target.value })}>
            <option value="">{tr('Select warehouse')}</option>
            {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
          </select>
          <input type="number" min="0" step="0.01" required aria-label={tr('Purchase price')} placeholder={tr('Unit cost')} value={poForm.purchasePrice} onChange={(e) => setPoForm({ ...poForm, purchasePrice: e.target.value })} style={{ width: 110 }} />
          <button type="submit" className="primary-btn" disabled={busyId === poTarget._id}>{tr('Create PO')}</button>
          <button type="button" className="btn-secondary" onClick={() => setPoTarget(null)}>{tr('Cancel')}</button>
        </form>
      )}
      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead><tr><th>{tr('Request')}</th><th>{tr('Medicine')}</th><th>{tr('Quantity')}</th><th>{tr('Requested by')}</th><th>{tr('Reason')}</th><th>{tr('Status')}</th><th>{tr('Actions')}</th></tr></thead>
          <tbody>
            {requests.map((r) => (
              <tr key={r._id}>
                <td><b>{r.requestNumber}</b></td>
                <td>{r.medicine?.name} <small>{r.medicine?.code}</small></td>
                <td>
                  {formatNumber(r.requestedQuantity, document.documentElement.lang)}
                  {(r.receivedQuantity > 0 || r.status === 'partially_fulfilled') && (
                    <small style={{ display: 'block', color: '#475569' }}>
                      {tr('Received')}: {formatNumber(r.receivedQuantity || 0, document.documentElement.lang)} · {tr('Remaining')}: {formatNumber(r.remainingQuantity ?? Math.max(0, r.requestedQuantity - (r.receivedQuantity || 0)), document.documentElement.lang)}
                    </small>
                  )}
                </td>
                <td>{r.requestedBy?.name || '—'}</td>
                <td>{r.reason || '—'}</td>
                <td>{titleCase(r.status)}</td>
                <td>
                  {canManagePurchase && (
                    <div className="admin-actions-row">
                      {r.status === 'requested' && <><button type="button" className="admin-action-btn" disabled={busyId === r._id} onClick={() => updateReqStatus(r._id, 'approved')}>{tr('Approve')}</button><button type="button" className="admin-action-btn" disabled={busyId === r._id} onClick={() => updateReqStatus(r._id, 'rejected')}>{tr('Reject')}</button></>}
                      {['requested', 'approved'].includes(r.status) && <button type="button" className="admin-action-btn" disabled={busyId === r._id} onClick={() => { setPoTarget(r); setPoForm({ supplier: suppliers[0]?._id || '', warehouse: warehouses[0]?._id || '', purchasePrice: '50' }) }}>{tr('Create PO')}</button>}
                      {['ordered', 'partially_fulfilled'].includes(r.status) && <>
                        <button type="button" className="admin-action-btn" disabled={busyId === r._id} onClick={() => updateReqStatus(r._id, 'partially_fulfilled')}>{tr('Sync partial')}</button>
                        <button type="button" className="admin-action-btn" disabled={busyId === r._id} onClick={() => updateReqStatus(r._id, 'received')}>{tr('Mark received')}</button>
                      </>}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PrescriptionAuthoring({ user, hospitalId, onSaved }) {
  const [patients,setPatients]=useState([]),[medicines,setMedicines]=useState([]),[prescriptions,setPrescriptions]=useState([]),[patient,setPatient]=useState(''),[medicine,setMedicine]=useState(''),[dosage,setDosage]=useState(''),[quantity,setQuantity]=useState(1),[instructions,setInstructions]=useState(''),[lines,setLines]=useState([]),[editing,setEditing]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const params=hospitalId?{params:{hospital:hospitalId,limit:100}}:undefined
  async function refresh(){try{const [p,m,rx]=await Promise.all([api.get('/patients',params),api.get('/operations/medicines',params),api.get('/operations/prescriptions',params)]);setPatients(p.data.data?.patients||[]);setMedicines(m.data.items||[]);setPrescriptions(rx.data.items||[])}catch(e){setMessage(pharmacyError(e,'Doctor prescription data could not be loaded.'))}}
  // oxlint-disable-next-line react/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(()=>{if(user?.role==='doctor')refresh()},[user?.role,hospitalId])
  if(user?.role!=='doctor')return null
  function addLine(){if(!medicine||!dosage.trim()||!Number.isInteger(Number(quantity))||Number(quantity)<1){setMessage(tr('Choose a medicine, dosage, and positive whole quantity.'));return}if(lines.some(line=>line.medicine===medicine)){setMessage(tr('Each medicine can appear once on a prescription.'));return}setLines(v=>[...v,{medicine,dosage:dosage.trim(),quantity:Number(quantity),instructions:instructions.trim()}]);setMedicine('');setDosage('');setQuantity(1);setInstructions('');setMessage('')}
  async function save(){if(!patient||!lines.length){setMessage(tr('Select a patient and add at least one medicine.'));return}setBusy(true);setMessage('');try{const body={patient,items:lines,...(hospitalId?{hospital:hospitalId}:{})};if(editing)await api.patch(`/operations/prescriptions/${editing._id}`,body);else await api.post('/operations/prescriptions',body);setMessage(tr('Prescription saved.'));setLines([]);setEditing(null);setPatient('');await refresh();await onSaved();setMessage(tr('Prescription saved.'))}catch(e){setMessage(pharmacyError(e,'Unable to save prescription.'))}finally{setBusy(false)}}
  return <section className="pharmacy-prescription-authoring" style={{marginTop:24,padding:16,border:'1px solid #e6eaf0'}}><h3>{tr("Doctor prescription authoring")}</h3>{message&&<p role="alert">{message}</p>}<div className="pharmacy-prescription-fields" style={{display:'flex',gap:8,flexWrap:'wrap'}}><select aria-label={tr("Prescription patient")} value={patient} onChange={e=>setPatient(e.target.value)}><option value="">{tr("Select patient")}</option>{patients.map(p=><option key={p._id} value={p._id}>{p.patientId} · {p.fullName}</option>)}</select><select aria-label={tr("Prescribed medicine")} value={medicine} onChange={e=>setMedicine(e.target.value)}><option value="">{tr("Select medicine")}</option>{medicines.map(m=><option key={m._id} value={m._id}>{m.name}</option>)}</select><input aria-label={tr("Dosage")} placeholder={tr("Dosage")} value={dosage} onChange={e=>setDosage(e.target.value)}/><input aria-label={tr("Prescribed quantity")} type="number" min="1" step="1" value={quantity} onChange={e=>setQuantity(e.target.value)}/><input aria-label={tr("Instructions")} placeholder={tr("Instructions (optional)")} value={instructions} onChange={e=>setInstructions(e.target.value)}/><button type="button" onClick={addLine}>{tr("Add medicine")}</button></div>{lines.map((line,index)=><div className="pharmacy-prescription-line" key={`${line.medicine}-${index}`} style={{padding:6}}>{medicines.find(m=>m._id===line.medicine)?.name} · {line.dosage} · {tr('qty')} {formatNumber(line.quantity,document.documentElement.lang)}<button type="button" onClick={()=>setLines(v=>v.filter((_,i)=>i!==index))}>{tr("Remove")}</button></div>)}<button className="primary-btn" disabled={busy||!patient||!lines.length} onClick={save}>{busy?tr('Saving…'):editing?tr('Update prescription'):tr('Save prescription')}</button><h4>{tr("Your prescriptions")}</h4>{prescriptions.map(p=><div key={p._id} style={{padding:8,borderTop:'1px solid #e6eaf0'}}>{p.patient?.patientId} · {p.items.map(x=>`${x.medicineName} (${x.quantity})`).join(', ')}{!p.items.some(x=>x.dispensedQuantity>0)&&<button onClick={()=>{setEditing(p);setPatient(p.patient?._id||'');setLines(p.items.map(x=>({medicine:x.medicine,dosage:x.dosage,quantity:x.quantity,instructions:x.instructions||''})))}}>{tr("Edit")}</button>}</div>)}</section>
}
function GeneralInventoryActions({items,hospitalId,onDone,timeZone='Asia/Kolkata'}) {
  const {config}=useCustomization()
  const [warehouses,setWarehouses]=useState([]),[suppliers,setSuppliers]=useState([]),[transfers,setTransfers]=useState([]),[movements,setMovements]=useState([]),[form,setForm]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{const query=hospitalId?{params:{hospital:hospitalId}}:undefined;Promise.all([api.get('/operations/warehouses',query),api.get('/operations/suppliers',query),api.get('/operations/inventory-items/transfers',query)]).then(([w,s,t])=>{setWarehouses(w.data.items||[]);setSuppliers(s.data.items||[]);setTransfers(t.data.items||[])}).catch(e=>setError(pharmacyError(e,'Unable to load inventory actions.')))},[hospitalId])
  useEffect(()=>{if(!form.item)return;api.get(`/operations/inventory-items/${form.item}/movements`,hospitalId?{params:{hospital:hospitalId,limit:50}}:undefined).then(r=>setMovements(r.data.items||[])).catch(e=>setError(pharmacyError(e,'Unable to load stock history.')))},[form.item,hospitalId])
  const set=(key,value)=>setForm(v=>({...v,[key]:value}))
  async function post(path,body={},confirmText){if(confirmText&&!window.confirm(tr(confirmText)))return;setBusy(true);setError('');try{await api.post(path,{...body,...(hospitalId?{hospital:hospitalId}:{})},{headers:{...(/\/(opening-stock|receipts|issues|returns|damaged|expired|adjustments)$/.test(path)?{'Idempotency-Key':crypto.randomUUID()}:{})}});setForm(v=>({...v,quantity:'',quantityDelta:'',reason:'',reference:''}));await onDone();const query=hospitalId?{params:{hospital:hospitalId}}:undefined;const [t,m]=await Promise.all([api.get('/operations/inventory-items/transfers',query),form.item?api.get(`/operations/inventory-items/${form.item}/movements`,{params:{hospital:hospitalId,limit:50}}):Promise.resolve({data:{items:[]}})]);setTransfers(t.data.items||[]);setMovements(m.data.items||[])}catch(e){setError(pharmacyError(e,'Inventory operation failed.'))}finally{setBusy(false)}}
  const selected=items.find(x=>x._id===form.item),returnSources=movements.filter(m=>['issue','damaged','expired'].includes(m.kind)&&m.quantityDelta<0)
  const adjustment=form.action==='adjustments',amount=Number(adjustment?form.quantityDelta:form.quantity),amountValid=Number.isInteger(amount)&&amount!==0&&(adjustment||amount>0)
  return <section style={{marginTop:20,paddingTop:16,borderTop:'1px solid #e6eaf0'}}><h3>{tr("General stock actions")}</h3>{error&&<p role="alert">{error}</p>}<div style={{display:'flex',gap:8,flexWrap:'wrap'}}><select aria-label={tr("General item")} value={form.item||''} onChange={e=>set('item',e.target.value)}><option value="">{tr("Select item")}</option>{items.map(x=><option key={x._id} value={x._id}>{x.name} · available {x.available}</option>)}</select><select aria-label={tr("General stock location")} value={form.warehouse||''} onChange={e=>set('warehouse',e.target.value)}><option value="">{tr("Select warehouse")}</option>{warehouses.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select aria-label={tr("General stock action")} value={form.action||'receipts'} onChange={e=>{set('action',e.target.value);set('reference','')}}><option value="receipts">{tr("Receive stock")}</option><option value="issues">{tr("Issue stock")}</option><option value="returns">{tr("Return stock")}</option><option value="damaged">{tr("Record damaged")}</option><option value="expired">{tr("Record expired")}</option><option value="adjustments">{tr("Adjust count")}</option></select><input aria-label={adjustment?'Signed stock adjustment':'General stock amount'} type="number" step="1" min={adjustment?undefined:1} placeholder={adjustment?'+ / − quantity':'Quantity'} value={adjustment?form.quantityDelta||'':form.quantity||''} onChange={e=>set(adjustment?'quantityDelta':'quantity',e.target.value)}/>{form.action==='returns'&&<select aria-label={tr("Original stock issue reference")} value={form.reference||''} onChange={e=>set('reference',e.target.value)}><option value="">{tr("Select original issue")}</option>{returnSources.map(m=><option key={m._id} value={m._id}>{m.kind} · {Math.abs(m.quantityDelta)} · {m.reason} · {formatDateTime(m.occurredAt, language, timeZone)}</option>)}</select>}{form.action==='receipts'&&<><select aria-label={tr("Receiving supplier")} value={form.supplier||''} onChange={e=>set('supplier',e.target.value)}><option value="">{tr("Supplier (optional)")}</option>{suppliers.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><input aria-label={tr("Unit purchase cost")} type="number" min="0" placeholder={tr("Unit cost (optional)")} value={form.unitPrice||''} onChange={e=>set('unitPrice',e.target.value)}/></>}<input aria-label={tr("Stock action reason")} placeholder={tr("Reason")} value={form.reason||''} onChange={e=>set('reason',e.target.value)}/><button className="primary-btn" disabled={busy||!selected||!form.warehouse||!amountValid||!form.reason||(form.action==='returns'&&!form.reference)} onClick={()=>post(`/operations/inventory-items/${form.item}/${form.action||'receipts'}`,{warehouse:form.warehouse,quantity:amount,quantityDelta:amount,reason:form.reason,...(form.action==='returns'?{reference:form.reference}:{}),...(form.supplier?{supplier:form.supplier}:{}),...(form.unitPrice!==undefined&&form.unitPrice!==''?{unitPrice:Number(form.unitPrice)}:{})},adjustment||['issues','damaged','expired'].includes(form.action)?'Confirm this stock change?':undefined)}>{tr("Record movement")}</button></div>
  {selected&&<><h4 style={{marginTop:18}}>Stock movement history · {selected.name}</h4>{movements.length?<div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse'}}><thead><tr>{['When','Movement','Warehouse','Change','Reason','Reference','Actor'].map(x=><th key={x} style={{textAlign:'left',padding:7}}>{x}</th>)}</tr></thead><tbody>{movements.map(m=><tr key={m._id}><td>{formatDateTime(m.occurredAt, config.language, timeZone)}</td><td>{m.kind}</td><td>{m.warehouse?.name}</td><td>{m.quantityDelta}</td><td>{m.reason}</td><td>{m.reference}</td><td>{m.actor?.name}</td></tr>)}</tbody></table></div>:<p>{tr("No movements recorded.")}</p>}</>}
  <h4 style={{marginTop:18}}>{tr("General stock transfer")}</h4><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><select aria-label={tr("Transfer item")} value={form.transferItem||''} onChange={e=>set('transferItem',e.target.value)}><option value="">{tr("Select item")}</option>{items.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select aria-label={tr("Transfer source warehouse")} value={form.source||''} onChange={e=>set('source',e.target.value)}><option value="">{tr("Source")}</option>{warehouses.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select aria-label={tr("Transfer destination warehouse")} value={form.destination||''} onChange={e=>set('destination',e.target.value)}><option value="">{tr("Destination")}</option>{warehouses.filter(x=>x._id!==form.source).map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><input aria-label={tr("Transfer item quantity")} type="number" min="1" step="1" placeholder={tr("Quantity")} value={form.transferQuantity||''} onChange={e=>set('transferQuantity',e.target.value)}/><button disabled={busy||!form.transferItem||!form.source||!form.destination||!Number.isInteger(Number(form.transferQuantity))||Number(form.transferQuantity)<1} onClick={()=>post('/operations/inventory-items/transfers',{item:form.transferItem,source:form.source,destination:form.destination,quantity:Number(form.transferQuantity)})}>{tr("Request transfer")}</button></div>{transfers.map(t=><div key={t._id} style={{display:'flex',gap:8,alignItems:'center',padding:8,borderTop:'1px solid #e6eaf0',flexWrap:'wrap'}}><span>{t.transferNumber} · {t.item?.name} · {t.source?.name} → {t.destination?.name} · {t.status}</span>{t.status==='requested'&&<button onClick={()=>post(`/operations/inventory-items/transfers/${t._id}/approve`)}>{tr("Approve")}</button>}{t.status==='approved'&&<button onClick={()=>post(`/operations/inventory-items/transfers/${t._id}/dispatch`,{},'Dispatch this general inventory transfer?')}>{tr("Dispatch")}</button>}{t.status==='dispatched'&&<button onClick={()=>post(`/operations/inventory-items/transfers/${t._id}/receive`,{},'Confirm receipt of this transfer?')}>{tr("Confirm receipt")}</button>}{['requested','approved'].includes(t.status)&&<button onClick={()=>post(`/operations/inventory-items/transfers/${t._id}/cancel`,{},'Cancel this transfer request?')}>{tr("Cancel")}</button>}</div>)}</section>
}
function OperationsWorkflow({ view, rows, onDone, hospitalId }) { const [suppliers,setSuppliers]=useState([]),[warehouses,setWarehouses]=useState([]),[medicines,setMedicines]=useState([]),[batches,setBatches]=useState([]),[inventory,setInventory]=useState([]),[form,setForm]=useState({}),[receiving,setReceiving]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');async function post(url,body={},options={}){return api.post(url,{...body,...(hospitalId?{hospital:hospitalId}:{})},options)}useEffect(()=>{const query=hospitalId?{params:{hospital:hospitalId}}:undefined;Promise.all([api.get('/operations/suppliers',query),api.get('/operations/warehouses',query),api.get('/operations/medicines',query),api.get('/operations/stock',query),api.get('/operations/inventory-items',query)]).then(([s,w,m,b,i])=>{setSuppliers(s.data.items||[]);setWarehouses(w.data.items||[]);setMedicines(m.data.items||[]);setBatches(b.data.items||[]);setInventory(i.data.items||[])}).catch(()=>{})},[view,hospitalId]);const set=(key,value)=>setForm(v=>({...v,[key]:value}));async function run(action,successMessage){setBusy(true);setError('');try{await action();if(successMessage)toast.success(tr(successMessage));setForm({});await onDone()}catch(e){setError(pharmacyError(e,'Unable to complete this workflow.'))}finally{setBusy(false)}}const selectStyle={minWidth:170};return <div style={{marginTop:24,paddingTop:18,borderTop:'1px solid #e6eaf0'}}><h3>{tr(`${view} workflow`, { view: tr(view) })}</h3>{error&&<p role="alert" style={{color:'#a11'}}>{error}</p>}
  {view==='Purchase Orders'&&<><div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:14}}><select style={selectStyle} aria-label={tr("Supplier")} value={form.supplier||''} onChange={e=>set('supplier',e.target.value)}><option value="">{tr("Select supplier")}</option>{suppliers.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select style={selectStyle} aria-label={tr("Warehouse")} value={form.warehouse||''} onChange={e=>set('warehouse',e.target.value)}><option value="">{tr("Select warehouse")}</option>{warehouses.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select style={selectStyle} aria-label={tr("Medicine")} value={form.medicine||''} onChange={e=>set('medicine',e.target.value)}><option value="">{tr("Select medicine")}</option>{medicines.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><input aria-label={tr("Order quantity")} type="number" min="1" placeholder={tr("Quantity")} value={form.quantity||''} onChange={e=>set('quantity',e.target.value)}/><input aria-label={tr("Purchase price")} type="number" min="0" placeholder={tr("Purchase price")} value={form.purchasePrice||''} onChange={e=>set('purchasePrice',e.target.value)}/><button className="primary-btn" disabled={busy||!form.supplier||!form.warehouse||!form.medicine} onClick={()=>run(()=>post('/operations/purchase-orders',{supplier:form.supplier,warehouse:form.warehouse,items:[{medicine:form.medicine,quantity:Number(form.quantity),purchasePrice:Number(form.purchasePrice)}]}))}>{tr("Save draft")}</button></div>{rows.map(po=><div key={po._id} style={{display:'flex',gap:8,alignItems:'center',padding:8,borderTop:'1px solid #e6eaf0',flexWrap:'wrap'}}><span>{po.orderNumber} · {tr(({ draft: 'draft', submitted: 'submitted', partially_received: 'Partially received', received: 'received', cancelled: 'cancelled' })[po.status] || po.status)} · {po.supplier?.name}</span>{po.status==='draft'&&<><button onClick={()=>run(()=>post(`/operations/purchase-orders/${po._id}/submit`))}>{tr("Submit for approval")}</button><button onClick={()=>{if(window.confirm(tr('Cancel this purchase order?')))run(()=>post(`/operations/purchase-orders/${po._id}/cancel`),'Purchase order cancelled.')}}>{tr("Cancel order")}</button></>}{po.status==='submitted'&&<button onClick={()=>{if(window.confirm(tr('Cancel this purchase order before receipt?')))run(()=>post(`/operations/purchase-orders/${po._id}/cancel`),'Purchase order cancelled.')}}>{tr("Cancel order")}</button>}{['submitted','partially_received'].includes(po.status)&&<><button onClick={()=>setReceiving(receiving===po._id?'':po._id)}>{tr("Receive goods")}</button>{receiving===po._id&&<><select aria-label={tr("Purchase line")} value={form.lineId||''} onChange={e=>set('lineId',e.target.value)}><option value="">{tr("Order line")}</option>{po.items.map(i=><option key={i._id} value={i._id}>{medicines.find(m=>m._id===i.medicine)?.name||'Medicine'} · remaining {i.quantity-i.receivedQuantity}</option>)}</select><input aria-label={tr("Received quantity")} type="number" min="1" placeholder={tr("Qty")} value={form.receiveQty||''} onChange={e=>set('receiveQty',e.target.value)}/><input aria-label={tr("Batch number")} placeholder={tr("Batch number")} value={form.batchNumber||''} onChange={e=>set('batchNumber',e.target.value)}/><input aria-label={tr("Expiry date")} type="date" value={form.expiryDate||''} onChange={e=>set('expiryDate',e.target.value)}/><input aria-label={tr("Selling price")} type="number" min="0" placeholder={tr("Selling price")} value={form.sellingPrice||''} onChange={e=>set('sellingPrice',e.target.value)}/><button className="primary-btn" disabled={busy||!form.lineId} onClick={()=>run(()=>post(`/operations/purchase-orders/${po._id}/receive`,{receipts:[{lineId:form.lineId,quantity:Number(form.receiveQty),batchNumber:form.batchNumber,expiryDate:form.expiryDate,sellingPrice:Number(form.sellingPrice)}]},{headers:{'Idempotency-Key':crypto.randomUUID()}}))}>{tr("Save receipt")}</button></>}</>}</div>)}</>}
  {view==='Inventory'&&<><select aria-label={tr("Stock batch")} value={form.batchId||''} onChange={e=>set('batchId',e.target.value)}><option value="">{tr("Select batch to adjust")}</option>{batches.filter(x=>x.availableQuantity>0).map(x=><option key={x._id} value={x._id}>{x.medicine?.name} · {x.batchNumber} · {x.availableQuantity}</option>)}</select><input aria-label={tr("Quantity adjustment")} type="number" placeholder={tr("+ / − quantity")} value={form.quantityDelta||''} onChange={e=>set('quantityDelta',e.target.value)}/><input aria-label={tr("Adjustment reason")} placeholder={tr("Mandatory reason")} value={form.reason||''} onChange={e=>set('reason',e.target.value)}/><button className="primary-btn" disabled={busy||!form.batchId||!form.reason} onClick={()=>run(()=>post('/operations/adjustments',{batchId:form.batchId,quantityDelta:Number(form.quantityDelta),reason:form.reason,reference:form.batchId},{headers:{'Idempotency-Key':crypto.randomUUID()}}))}>{tr("Record adjustment")}</button></>}
  {view==='General Inventory'&&<><select aria-label={tr("General stock item")} value={form.item||''} onChange={e=>set('item',e.target.value)}><option value="">{tr("Select item")}</option>{inventory.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select aria-label={tr("General inventory warehouse")} value={form.warehouse||''} onChange={e=>set('warehouse',e.target.value)}><option value="">{tr("Select warehouse")}</option>{warehouses.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><input aria-label={tr("Opening quantity")} type="number" min="1" placeholder={tr("Opening quantity")} value={form.opening||''} onChange={e=>set('opening',e.target.value)}/><input aria-label={tr("General stock reason")} placeholder={tr("Reason")} value={form.reason||''} onChange={e=>set('reason',e.target.value)}/><button className="primary-btn" disabled={busy||!form.item||!form.warehouse||!form.reason} onClick={()=>run(()=>post(`/operations/inventory-items/${form.item}/opening-stock`,{warehouse:form.warehouse,quantity:Number(form.opening),reason:form.reason},{headers:{'Idempotency-Key':crypto.randomUUID()}}))}>{tr("Record opening stock")}</button></>}
  {view==='Stock Transfers'&&<><div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:12}}><select aria-label={tr("Source warehouse")} value={form.source||''} onChange={e=>set('source',e.target.value)}><option value="">{tr("Source warehouse")}</option>{warehouses.map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select aria-label={tr("Destination warehouse")} value={form.destination||''} onChange={e=>set('destination',e.target.value)}><option value="">{tr("Destination warehouse")}</option>{warehouses.filter(x=>x._id!==form.source).map(x=><option key={x._id} value={x._id}>{x.name}</option>)}</select><select aria-label={tr("Eligible stock batch")} value={form.batch||''} onChange={e=>{set('batch',e.target.value);const b=batches.find(x=>x._id===e.target.value);if(b)set('medicine',b.medicine?._id||b.medicine)}}><option value="">{tr("Source batch")}</option>{batches.filter(x=>x.availableQuantity>0&&!x.expired).map(x=><option key={x._id} value={x._id}>{x.medicine?.name} · {x.batchNumber} · {x.availableQuantity}</option>)}</select><input aria-label={tr("Transfer quantity")} type="number" min="1" placeholder={tr("Quantity")} value={form.quantity||''} onChange={e=>set('quantity',e.target.value)}/><button className="primary-btn" disabled={busy||!form.source||!form.destination||!form.batch||!form.medicine} onClick={()=>run(()=>post('/operations/transfers',{source:form.source,destination:form.destination,batch:form.batch,medicine:form.medicine,quantity:Number(form.quantity)}))}>{tr("Request transfer")}</button></div>{rows.map(t=><div key={t._id} style={{display:'flex',gap:8,alignItems:'center',padding:8,borderTop:'1px solid #e6eaf0',flexWrap:'wrap'}}><span>{t.transferNumber} · {t.source?.name} → {t.destination?.name} · {t.status}</span>{t.status==='requested'&&<button onClick={()=>run(()=>post(`/operations/transfers/${t._id}/approve`))}>{tr("Approve")}</button>}{t.status==='approved'&&<button onClick={()=>{if(window.confirm('Dispatch this stock transfer?'))run(()=>post(`/operations/transfers/${t._id}/dispatch`))}}>{tr("Dispatch")}</button>}{t.status==='dispatched'&&<button onClick={()=>{if(window.confirm('Confirm transfer receipt?'))run(()=>post(`/operations/transfers/${t._id}/receive`))}}>{tr("Confirm receipt")}</button>}</div>)}</>}
 </div> }
function Analytics({ data, language = 'en', timeZone = 'Asia/Kolkata', currency = 'INR' }) { if (!data) return <p>{tr("No analytics available.")}</p>; const chart=(data.revenueTrends||[]).map(x=>({date:formatDateTime(x.date, language, timeZone, { dateStyle: 'medium' }),amount:x.amountPaise/100}));const metrics=[['Registered patients',formatNumber(data.totalPatients||0,language)],['New registrations',formatNumber(data.newPatients||0,language)],['Appointments',formatNumber(data.appointmentVolume||0,language)],['Completion rate',formatPercent(Math.round((data.completionRate||0)*100),language)],['Admissions',formatNumber(data.admissions||0,language)],['Discharges',formatNumber(data.discharges||0,language)],['Lab bookings',formatNumber(data.laboratoryBookings||0,language)],['Pharmacy sales',formatCurrency(data.pharmacySales||0,language,currency)],['Captured collections',formatCurrency((data.capturedRevenuePaise||0)/100,language,currency)],['Refunds',formatCurrency((data.refundsPaise||0)/100,language,currency)],['Outstanding payments',formatNumber(data.outstandingPayments||0,language)],['Occupied beds',formatNumber(data.occupiedBeds||0,language)]];return <><div className="stats-grid">{metrics.map(([label,value])=><article className="stat-card" key={label}><div className="stat-top">{tr(label)}</div><div className="stat-number">{value ?? '—'}</div></article>)}</div><h3 id="operations-revenue-heading">{tr('Captured collections over time')}</h3><div style={{height:300,marginTop:12}} aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><BarChart data={chart}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date"/><YAxis tickFormatter={(value)=>formatCurrency(value,language,currency,{maximumFractionDigits:0})}/><Tooltip formatter={(value)=>formatCurrency(Number(value),language,currency)} contentStyle={{ backgroundColor: '#fff', border: '1px solid #d8e0e8', borderRadius: 8, color: '#172536' }} itemStyle={{ color: '#172536' }} labelStyle={{ color: '#172536' }} cursor={{ fill: '#3277e8', opacity: 0.08 }}/><Bar dataKey="amount" name={tr('Captured collections')} fill="#3277e8" isAnimationActive={false}/></BarChart></ResponsiveContainer></div><AccessibleChartSummary title={tr('Captured collections over time data')} columns={[tr('Date'), tr('Amount')]} rows={chart.map((item) => ({ key: item.date, values: [item.date, formatCurrency(item.amount, language, currency)] }))}/><h3>{tr("Stock alerts")}</h3>{[...(data.lowStockMedicines||[]),...(data.nearExpiryMedicines||[])].map((x,i)=><p key={`${x.name}-${i}`}>{x.name}: {formatNumber(x.available, language)} {tr('Available')} {x.low ? <> · {tr('Low stock')}</> : null} {x.nearExpiry ? <> · {tr('Near expiry')}</> : null}</p>)}{!chart.length&&<p>{tr("No revenue captured in this date range.")}</p>}</> }
function Financial({ data, language = 'en', timeZone = 'Asia/Kolkata', currency = 'INR' }) {
  if (!data) return <p>{tr("No report data.")}</p>
  const chart = Object.entries(data.collectionsByPeriod || {}).map(([date, amount]) => ({ date: formatDateTime(date, language, timeZone, { dateStyle: 'medium' }), amount: amount / 100 }))
  const metricLabels = { mode: 'Database only', period: 'Collection grouping', capturedPaymentCount: 'Captured payments', capturedPaise: 'Captured amount', pendingPaymentCount: 'Pending payments count', pendingAmountPaise: 'Pending amount', failedPaymentCount: 'Failed payments count', refundCount: 'Refund count', refundPaise: 'Refund amount', netCollectionsPaise: 'Net collections amount', pharmacySales: 'Pharmacy sales', pharmacyReturnQuantity: 'Pharmacy return quantity', pharmacyReturnAmount: 'Pharmacy return amount', netPharmacySales: 'Net pharmacy sales', purchaseExpensePaise: 'Purchase expense', ledgerEntryCount: 'Ledger entries' }
  const moneyKeys = new Set(['capturedPaise', 'pendingAmountPaise', 'refundPaise', 'netCollectionsPaise', 'pharmacySales', 'pharmacyReturnAmount', 'netPharmacySales', 'purchaseExpensePaise'])
  const serviceLabels = { appointment: 'Appointment', test_booking: 'Test booking', admission: 'Admission', revisit: 'Revisit', discharge: 'Discharge' }
  return <div className="accounts-page financial-report-page"><div className="stats-grid">{Object.entries(data).filter(([key, value]) => typeof value !== 'object' && key !== 'purchaseExpenseSource').map(([key, value]) => <article className="stat-card" key={key}><div className="stat-top">{tr(metricLabels[key] || titleCase(key))}</div><div className="stat-number">{typeof value === 'number' ? (moneyKeys.has(key) ? formatCurrency(key.endsWith('Paise') ? value / 100 : value, language, currency) : formatNumber(value, language)) : key === 'period' ? tr(titleCase(value)) : key === 'mode' ? tr('Database only') : String(value)}</div></article>)}</div>
    <h3 id="financial-collections-heading" style={{ marginTop: 24 }}>{tr('Collections · {period}', { period: tr(titleCase(data.period)) })}</h3>{chart.length ? <><div style={{ height: 280 }} aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><BarChart data={chart}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date"/><YAxis tickFormatter={(value) => formatCurrency(value, language, currency, { maximumFractionDigits: 0 })}/><Tooltip formatter={(value) => formatCurrency(Number(value), language, currency)}/><Bar dataKey="amount" fill="#3277e8"/></BarChart></ResponsiveContainer></div><AccessibleChartSummary title={tr('Collections data')} columns={[tr('Date'), tr('Amount')]} rows={chart.map((item) => ({ key: item.date, values: [item.date, formatCurrency(item.amount, language, currency)] }))}/></> : <p>{tr("No captured collections in this date range.")}</p>}
    <h3>{tr("Revenue by service")}</h3>{Object.keys(data.serviceRevenue || {}).length ? <ul>{Object.entries(data.serviceRevenue).map(([key, value]) => <li key={key}>{tr(serviceLabels[key] || titleCase(key))}: {typeof value === 'number' ? formatCurrency(value / 100, language, currency) : value}</li>)}</ul> : <p>{tr("No breakdown data available.")}</p>}
    <h3>{tr("Payment methods")}</h3>{Object.keys(data.paymentMethods || {}).length ? <ul>{Object.entries(data.paymentMethods).map(([key, value]) => <li key={key}>{tr(titleCase(key))}: {formatNumber(value, language)}</li>)}</ul> : <p>{tr("No breakdown data available.")}</p>}{data.purchaseExpenseSource && <p>{tr(data.purchaseExpenseSource)}</p>}<small>{tr("Pending and failed payments are reported separately and are not included in captured collections.")}</small></div>
}




