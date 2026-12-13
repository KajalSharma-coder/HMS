import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import api from '../../services/api'
import { translate } from '../../i18n/messages'
import './WorkspaceModules.css'

const t = (key, values) => translate(document.documentElement.lang, key, values)

const STATUS_BADGE = {
  operationally_verified: { label: 'Operationally verified', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  configured: { label: 'Configured', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  disabled: { label: 'Disabled', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
  unavailable: { label: 'Unavailable', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' },
}

export default function SystemStatusPanel() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function load() {
    setLoading(true)
    setError('')
    try {
      const res = await api.get('/hospitals/system-status')
      setData(res.data?.data || null)
    } catch (err) {
      setError(err?.response?.data?.message || t('Unable to load system status'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const hospital = data?.hospital
  const modules = hospital?.settings?.modules || {}
  const integrations = data?.integrations || []

  return (
    <section className="ws-shell">
      <header className="ws-header">
        <div>
          <span className="ws-eyebrow">{t('Platform & Hospital Health')}</span>
          <h1>{t('System Status')}</h1>
          <p className="ws-subtitle">{t('Integration readiness and enabled hospital modules. Credentials are never displayed.')}</p>
        </div>
        <button type="button" className="secondary-btn" onClick={load} disabled={loading}>
          <RefreshCw size={14} /> {t('Refresh')}
        </button>
      </header>

      {error && <div role="alert" className="ws-panel" style={{ color: '#b91c1c' }}>{error}</div>}
      {loading && <p role="status">{t('Loading…')}</p>}

      {!loading && data && (
        <>
          <div className="ws-panel" style={{ display: 'grid', gap: 10 }}>
            <h3 style={{ margin: 0 }}>{t('Integrations Readiness')}</h3>
            <div className="hd-list">
              {integrations.map((item) => {
                const badge = STATUS_BADGE[item.status] || STATUS_BADGE.unavailable
                return (
                  <div key={item.id} className="hd-appt-row">
                    <div className="hd-appt-main">
                      <b>{t(item.label)}</b>
                      <small>{t(item.detail)}</small>
                    </div>
                    <span
                      className="hd-status"
                      style={{ background: badge.bg, color: badge.color, border: `1px solid ${badge.border}` }}
                    >
                      {t(badge.label)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {hospital && (
            <div className="ws-panel" style={{ display: 'grid', gap: 10 }}>
              <h3 style={{ margin: 0 }}>{t('Hospital Profile')} & {t('Services & Modules')}</h3>
              <p className="muted-copy" style={{ margin: 0 }}>
                <b>{hospital.name}</b> ({hospital.code}) · {t('Timezone')}: {hospital.settings?.timezone || 'Asia/Kolkata'}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {Object.entries(modules).map(([key, enabled]) => (
                  <span
                    key={key}
                    className={`hd-status ${enabled !== false ? 'confirmed' : 'pending'}`}
                  >
                    {key}: {t(enabled !== false ? 'Enabled' : 'Disabled')}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}

