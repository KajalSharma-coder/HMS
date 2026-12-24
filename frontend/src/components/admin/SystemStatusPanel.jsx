import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import api from '../../services/api'
import { translate } from '../../i18n/messages'
import './WorkspaceModules.css'

const t = (key, values) => translate(document.documentElement.lang, key, values)

const STATUS_BADGE = {
  operationally_verified: { label: 'Operationally verified', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  connected: { label: 'Connected', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  live: { label: 'Live', bg: '#ecfdf5', color: '#065f46', border: '#6ee7b7' },
  configured: { label: 'Configured', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  test_mode: { label: 'Test Mode', bg: '#fefce8', color: '#a16207', border: '#fde047' },
  verification_pending: { label: 'Verification Pending', bg: '#fffbeb', color: '#b45309', border: '#fcd34d' },
  approval_required: { label: 'Approval Required', bg: '#fff7ed', color: '#c2410c', border: '#fdba74' },
  not_configured: { label: 'Not Configured', bg: '#f8fafc', color: '#475569', border: '#cbd5e1' },
  disabled: { label: 'Disabled', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
  configuration_error: { label: 'Configuration Error', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' },
  unavailable: { label: 'Unavailable', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' },
}

export default function SystemStatusPanel() {
  const [data, setData] = useState(null)
  const [storageStatus, setStorageStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function load() {
    setLoading(true)
    setError('')
    try {
      const [sysRes, stRes] = await Promise.all([
        api.get('/hospitals/system-status'),
        api.get('/storage/status').catch(() => null),
      ])
      setData(sysRes.data?.data || null)
      setStorageStatus(stRes?.data?.data || null)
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

          {storageStatus && (
            <div className="ws-panel" style={{ display: 'grid', gap: 10 }}>
              <h3 style={{ margin: 0 }}>{t('Persistent File Storage & Quota')}</h3>
              <div className="hd-appt-row">
                <div className="hd-appt-main">
                  <b>{t('Provider')}: {String(storageStatus.provider || 'local').toUpperCase()}</b>
                  <small>
                    {t('Used')}: {(Number(storageStatus.usedBytes || 0) / (1024 * 1024)).toFixed(2)} MB / {(Number(storageStatus.quotaBytes || 0) / (1024 * 1024 * 1024)).toFixed(2)} GB ({storageStatus.usagePercent || 0}%)
                  </small>
                  {storageStatus.errorReason && <small style={{ color: '#b91c1c' }}>{storageStatus.errorReason}</small>}
                </div>
                <span
                  className="hd-status"
                  style={storageStatus.uploadAvailable
                    ? { background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }
                    : { background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}
                >
                  {storageStatus.uploadAvailable ? t('Uploads Available') : t('Storage Not Configured')}
                </span>
              </div>
            </div>
          )}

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

