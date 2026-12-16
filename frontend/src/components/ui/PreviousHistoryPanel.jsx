import { useCallback, useEffect, useState } from 'react'
import { ChevronRight, Clock3, Search } from 'lucide-react'
import api from '../../services/api'
import { useCustomization } from '../../customization/useCustomization'
import { formatDate } from '../../i18n/messages'

const ROLE_HISTORY_TITLES = {
  super_admin: { en: 'Platform & Administrator History', hi: 'प्लेटफॉर्म और व्यवस्थापक इतिहास' },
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
}

export function PreviousHistoryPanel({ role, hospitalId, onNavigate, refreshSignal = 0 }) {
  const { language } = useCustomization()
  const isHi = language === 'hi'
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [page, setPage] = useState(1)
  const [viewAll, setViewAll] = useState(false)
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 })

  const load = useCallback(async () => {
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
          limit: viewAll ? 20 : 5,
        },
      })
      setItems(data?.data?.items || [])
      setPagination(data?.data?.pagination || { page: 1, pages: 1, total: 0 })
    } catch {
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [hospitalId, search, status, fromDate, toDate, page, viewAll])

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  const heading = (ROLE_HISTORY_TITLES[role] || ROLE_HISTORY_TITLES.hospital_admin)[isHi ? 'hi' : 'en']

  return (
    <section className="panel rd-history-panel" aria-label={heading}>
      <div className="panel-head">
        <div>
          <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Clock3 size={16} />
            <span>{heading}</span>
          </h3>
        </div>
        <button
          type="button"
          className="text-link"
          onClick={() => { setViewAll((v) => !v); setPage(1) }}
        >
          {viewAll ? (isHi ? 'संक्षिप्त दिखाएं' : 'Show compact') : (isHi ? 'सभी देखें' : 'View all')}
        </button>
      </div>

      <div className="rd-history-filters">
        <div className="rd-history-search">
          <Search size={14} />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            placeholder={isHi ? 'इतिहास खोजें...' : 'Search history...'}
          />
        </div>
        <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1) }} aria-label="From date" />
        <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1) }} aria-label="To date" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} aria-label="Filter status">
          <option value="">{isHi ? 'सभी स्थिति' : 'All statuses'}</option>
          <option value="completed">{isHi ? 'पूर्ण' : 'Completed'}</option>
          <option value="confirmed">{isHi ? 'पुष्ट' : 'Confirmed'}</option>
          <option value="pending">{isHi ? 'लंबित' : 'Pending'}</option>
          <option value="captured">{isHi ? 'कैप्चर' : 'Captured'}</option>
          <option value="scheduled">{isHi ? 'निर्धारित' : 'Scheduled'}</option>
          <option value="cancelled">{isHi ? 'रद्द' : 'Cancelled'}</option>
        </select>
      </div>

      {loading ? (
        <p className="muted">{isHi ? 'इतिहास लोड हो रहा है...' : 'Loading previous history...'}</p>
      ) : items.length === 0 ? (
        <p className="muted">{isHi ? 'कोई पिछला रिकॉर्ड नहीं मिला।' : 'No previous records found for the selected filters.'}</p>
      ) : (
        <div className="rd-history-list">
          {items.map((item) => (
            <button
              type="button"
              key={`${item.id}-${item.timestamp}`}
              className="rd-history-row"
              onClick={() => onNavigate?.(item.targetNav, { tab: item.targetTab, search: item.recordId })}
            >
              <div className="rd-history-main">
                <strong>{item.title}</strong>
                <span>{item.subtitle}</span>
              </div>
              <div className="rd-history-meta">
                <span className="pill">{item.status}</span>
                <small>{formatDate(item.timestamp, language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
                <ChevronRight size={14} />
              </div>
            </button>
          ))}
        </div>
      )}

      {pagination.pages > 1 && (
        <div className="rd-history-pager">
          <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            {isHi ? 'पिछला' : 'Previous'}
          </button>
          <span>{page} / {pagination.pages} ({pagination.total})</span>
          <button type="button" className="btn-secondary" disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>
            {isHi ? 'अगला' : 'Next'}
          </button>
        </div>
      )}
    </section>
  )
}

