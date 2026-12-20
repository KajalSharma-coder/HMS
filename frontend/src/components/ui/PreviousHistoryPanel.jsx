import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Clock3, History, Search, X } from 'lucide-react'
import api from '../../services/api'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate } from '../../i18n/messages'
import { formatHistoryEventTitle, formatHistoryStatus, formatHistorySubtitle } from '../../config/historyLabels'

const ROLE_HISTORY_TITLES = {
  super_admin: { en: 'Platform & Administrator History', hi: 'प्लेटफ़ॉर्म और व्यवस्थापक इतिहास' },
  hospital_admin: { en: 'Hospital Operational History', hi: 'अस्पताल संचालन इतिहास' },
  doctor: { en: 'Previous Consultations & Encounters', hi: 'पिछले परामर्श और रोगी विज़िट' },
  receptionist: { en: 'Previous Registrations & Appointments', hi: 'पिछले पंजीकरण और अपॉइंटमेंट' },
  lab_staff: { en: 'Previous Laboratory Tests & Reports', hi: 'पिछले लैब टेस्ट और रिपोर्ट' },
  nursing_staff: { en: 'Previous Nursing Duties & Care Activity', hi: 'पिछली नर्सिंग ड्यूटी और देखभाल गतिविधि' },
  ward_manager: { en: 'Previous Admissions & Ward Activity', hi: 'पिछले एडमिशन और वार्ड गतिविधि' },
  pharmacist: { en: 'Previous Prescriptions & Dispensing', hi: 'पिछले प्रिस्क्रिप्शन और वितरण' },
  inventory_manager: { en: 'Previous Stock Orders & Requests', hi: 'पिछले स्टॉक ऑर्डर और अनुरोध' },
  accountant: { en: 'Previous Payments & Transactions', hi: 'पिछले भुगतान और लेन-देन' },
  hr_manager: { en: 'Previous Duty Roster & HR History', hi: 'पिछला ड्यूटी रोस्टर और एचआर इतिहास' },
  employee: { en: 'Previous Work History', hi: 'पिछला कार्य इतिहास' },
  patient: { en: 'Previous Care & Billing History', hi: 'पिछला उपचार और बिलिंग इतिहास' },
}

export function PreviousHistoryButton({ onClick, languageOverride = null, className = '' }) {
  const { language: ctxLanguage } = useCustomization()
  const lang = languageOverride || ctxLanguage
  const isHi = lang === 'hi'
  return (
    <button
      type="button"
      className={`ph-trigger-btn ${className}`.trim()}
      onClick={onClick}
      aria-haspopup="dialog"
    >
      <History size={15} aria-hidden="true" />
      <span>{isHi ? 'पिछला इतिहास' : 'Previous History'}</span>
    </button>
  )
}

export function PreviousHistoryDrawer({
  isOpen,
  onClose,
  role = 'hospital_admin',
  hospitalId,
  onNavigate,
  refreshSignal = 0,
  customItems = null,
  customTitle = null,
  languageOverride = null,
}) {
  const { language: ctxLanguage } = useCustomization()
  const language = languageOverride || ctxLanguage
  const isHi = language === 'hi'
  const closeBtnRef = useRef(null)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [page, setPage] = useState(1)
  const [viewAll, setViewAll] = useState(false)
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 })

  const load = useCallback(async () => {
    if (!isOpen || customItems !== null) return
    setLoading(true)
    try {
      const { data } = await api.get('/dashboard/history', {
        params: {
          ...(hospitalId ? { hospital: hospitalId } : {}),
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(status ? { status } : {}),
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
          page,
          limit: viewAll ? 20 : 8,
        },
      })
      setItems(data?.data?.items || [])
      setPagination(data?.data?.pagination || { page: 1, pages: 1, total: 0 })
    } catch {
      setItems([])
      setPagination({ page: 1, pages: 1, total: 0 })
    } finally {
      setLoading(false)
    }
  }, [isOpen, customItems, hospitalId, search, status, fromDate, toDate, page, viewAll])

  useEffect(() => {
    if (!isOpen) return undefined
    void load()
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    const timer = setTimeout(() => closeBtnRef.current?.focus(), 20)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      clearTimeout(timer)
    }
  }, [isOpen, load, refreshSignal, onClose])

  const filteredCustom = useMemo(() => {
    if (customItems === null) return { rows: items, pager: pagination }
    const q = search.trim().toLowerCase()
    const filtered = (customItems || []).filter((item) => {
      const titleText = formatHistoryEventTitle(item.title, language).toLowerCase()
      const subText = formatHistorySubtitle(item.subtitle, language).toLowerCase()
      if (q && !titleText.includes(q) && !subText.includes(q) && !String(item.recordId || '').toLowerCase().includes(q)) return false
      if (status && String(item.status || '').toLowerCase() !== status.toLowerCase()) return false
      const ts = item.timestamp ? new Date(item.timestamp) : null
      if (fromDate && ts && ts < new Date(`${fromDate}T00:00:00.000Z`)) return false
      if (toDate && ts && ts > new Date(`${toDate}T23:59:59.999Z`)) return false
      return true
    })
    const limit = viewAll ? 20 : 8
    const pages = Math.max(1, Math.ceil(filtered.length / limit))
    const safePage = Math.min(page, pages)
    return {
      rows: filtered.slice((safePage - 1) * limit, safePage * limit),
      pager: { page: safePage, pages, total: filtered.length },
    }
  }, [customItems, items, pagination, search, status, fromDate, toDate, viewAll, page, language])

  if (!isOpen) return null

  const titleObj = ROLE_HISTORY_TITLES[role] || ROLE_HISTORY_TITLES.hospital_admin
  const heading = customTitle || titleObj[isHi ? 'hi' : 'en']
  const { rows: displayRows, pager } = filteredCustom

  return (
    <div className="ph-drawer-backdrop" role="dialog" aria-modal="true" aria-label={heading} onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}>
      <aside className="ph-drawer">
        <div className="ph-drawer-head">
          <div>
            <h3>
              <Clock3 size={17} aria-hidden="true" />
              <span>{heading}</span>
            </h3>
            <small>{isHi ? 'फ़िल्टर करें और संबंधित रिकॉर्ड खोलें' : 'Search, filter, or open a record'}</small>
          </div>
          <div className="ph-drawer-head-actions">
            <button
              type="button"
              className="text-link"
              onClick={() => { setViewAll((v) => !v); setPage(1) }}
            >
              {viewAll ? (isHi ? 'संक्षिप्त' : 'Compact') : (isHi ? 'सभी देखें' : 'View all')}
            </button>
            <button
              ref={closeBtnRef}
              type="button"
              className="ph-close-btn"
              onClick={onClose}
              aria-label={isHi ? 'इतिहास बंद करें' : 'Close history'}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="rd-history-filters ph-drawer-filters">
          <div className="rd-history-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1) }}
              placeholder={isHi ? 'इतिहास खोजें...' : 'Search history...'}
            />
          </div>
          <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1) }} aria-label={isHi ? 'प्रारंभ तिथि' : 'From date'} />
          <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1) }} aria-label={isHi ? 'अंतिम तिथि' : 'To date'} />
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} aria-label={isHi ? 'स्थिति फ़िल्टर' : 'Filter status'}>
            <option value="">{isHi ? 'सभी स्थिति' : 'All statuses'}</option>
            <option value="completed">{isHi ? 'पूर्ण' : 'Completed'}</option>
            <option value="confirmed">{isHi ? 'पुष्ट' : 'Confirmed'}</option>
            <option value="pending">{isHi ? 'लंबित' : 'Pending'}</option>
            <option value="captured">{isHi ? 'भुगतान प्राप्त' : 'Payment Captured'}</option>
            <option value="scheduled">{isHi ? 'निर्धारित' : 'Scheduled'}</option>
            <option value="cancelled">{isHi ? 'रद्द' : 'Cancelled'}</option>
          </select>
        </div>

        <div className="ph-drawer-body">
          {loading ? (
            <p className="muted">{isHi ? 'इतिहास लोड हो रहा है...' : 'Loading previous history...'}</p>
          ) : displayRows.length === 0 ? (
            <p className="muted">{isHi ? 'कोई पिछला रिकॉर्ड नहीं मिला।' : 'No previous records found for the selected filters.'}</p>
          ) : (
            <div className="rd-history-list">
              {displayRows.map((item) => {
                const labelTitle = formatHistoryEventTitle(item.title, language)
                const labelSub = formatHistorySubtitle(item.subtitle, language)
                const labelStatus = formatHistoryStatus(item.status, language)
                const clickable = Boolean(onNavigate && item.targetNav)
                return (
                  <button
                    type="button"
                    key={`${item.id}-${item.timestamp}`}
                    data-event-key={item.eventKey || ''}
                    className="rd-history-row"
                    disabled={!clickable}
                    onClick={() => {
                      if (!clickable) return
                      onNavigate(item.targetNav, item.targetTab || '', { search: item.recordId })
                      onClose?.()
                    }}
                  >
                    <div className="rd-history-main">
                      <strong>{labelTitle}</strong>
                      <span>{labelSub}</span>
                    </div>
                    <div className="rd-history-meta">
                      <span className="pill">{labelStatus}</span>
                      {item.timestamp && (
                        <small>{formatDate(item.timestamp, language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
                      )}
                      {clickable && <ChevronRight size={14} aria-hidden="true" />}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {pager.pages > 1 && (
          <div className="rd-history-pager ph-drawer-foot">
            <button type="button" className="btn-secondary" disabled={pager.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              {isHi ? 'पिछला' : 'Previous'}
            </button>
            <span>{pager.page} / {pager.pages} ({pager.total})</span>
            <button type="button" className="btn-secondary" disabled={pager.page >= pager.pages} onClick={() => setPage((p) => p + 1)}>
              {isHi ? 'अगला' : 'Next'}
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}
