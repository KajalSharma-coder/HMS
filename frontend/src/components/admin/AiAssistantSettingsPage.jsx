import { useCallback, useEffect, useState } from 'react'
import { Bot, CheckCircle2, Plus, RefreshCw, Save, Trash2, Wifi, AlertCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import './AccountsPage.css'

function usdFromMicros(micros) {
  return `$${(Number(micros || 0) / 1_000_000).toFixed(4)}`
}

export default function AiAssistantSettingsPage({ user }) {
  const superAdmin = user?.role === 'super_admin'

  // Super Admin state
  const [platform, setPlatform] = useState({
    enabledGlobally: true,
    aiConfigured: false,
    modelOverrideEnabled: false,
    model: '',
    envModel: 'gemini-2.5-flash',
    savedModelOverride: '',
    effectiveModel: 'gemini-2.5-flash',
    usingEnvDefault: true,
    defaultWelcomeMessage: '',
    dailyRequestLimit: 500,
    monthlyRequestLimit: 10000,
    maxOutputTokens: 450,
    maxContextTurns: 6,
    retentionDays: 30,
  })
  const [availableModels, setAvailableModels] = useState([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [modelsError, setModelsError] = useState('')
  const [customModelMode, setCustomModelMode] = useState(false)
  const [customModelId, setCustomModelId] = useState('')
  const [connTest, setConnTest] = useState(null)
  const [testingConn, setTestingConn] = useState(false)
  const [globalUsage, setGlobalUsage] = useState({ daily: {}, monthly: {} })
  const [hospitalRows, setHospitalRows] = useState([])

  // Hospital Admin state
  const [hospConfig, setHospConfig] = useState({
    allowedBySuperAdmin: true,
    enabled: true,
    welcomeMessage: '',
    supportPhone: '',
    supportEmail: '',
    timings: '',
    faqs: [],
  })
  const [hospMeta, setHospMeta] = useState({ enabledGlobally: true, aiConfigured: false, model: 'gemini-2.5-flash' })
  const [hospUsage, setHospUsage] = useState({ daily: {}, monthly: {} })
  const [newFaq, setNewFaq] = useState({ question: '', answer: '', keywords: '' })
  const [busy, setBusy] = useState(false)

  const loadModels = useCallback(async () => {
    if (!superAdmin) return
    setModelsLoading(true)
    setModelsError('')
    try {
      const { data } = await api.get('/ai-assistant/super-admin/models')
      const res = data.data || {}
      if (res.ok && Array.isArray(res.models)) {
        setAvailableModels(res.models)
      } else {
        setAvailableModels([])
        setModelsError(res.errorMessage || 'Could not discover models from Google Gemini API')
      }
    } catch (e) {
      setModelsError(e.response?.data?.message || 'Failed to fetch Gemini models')
    } finally {
      setModelsLoading(false)
    }
  }, [superAdmin])

  const loadData = useCallback(async () => {
    try {
      if (superAdmin) {
        const { data } = await api.get('/ai-assistant/super-admin/overview')
        const p = data.data.platform
        setPlatform(p)
        setCustomModelId(p.savedModelOverride || '')
        setGlobalUsage(data.data.globalUsage)
        setHospitalRows(data.data.hospitals || [])
      } else {
        const { data } = await api.get('/ai-assistant/hospital/settings')
        setHospConfig(data.data.config)
        setHospMeta(data.data.platform)
        setHospUsage(data.data.usage)
      }
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not load AI assistant settings')
    }
  }, [superAdmin])

  useEffect(() => {
    loadData()
    loadModels()
  }, [loadData, loadModels])

  async function saveGlobal(e) {
    e.preventDefault()
    setBusy(true)
    const chosenModel = customModelMode ? customModelId.trim() : (platform.model || '')
    try {
      await api.put('/ai-assistant/super-admin/global', {
        enabledGlobally: Boolean(platform.enabledGlobally),
        modelOverrideEnabled: Boolean(chosenModel),
        model: chosenModel,
        defaultWelcomeMessage: platform.defaultWelcomeMessage,
        dailyRequestLimit: Number(platform.dailyRequestLimit),
        monthlyRequestLimit: Number(platform.monthlyRequestLimit),
        maxOutputTokens: Number(platform.maxOutputTokens),
        maxContextTurns: Number(platform.maxContextTurns),
        retentionDays: Number(platform.retentionDays),
      })
      toast.success('Global AI Assistant settings saved')
      loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save global AI settings')
    } finally {
      setBusy(false)
    }
  }

  async function handleTestConnection() {
    setTestingConn(true)
    const targetModel = customModelMode
      ? customModelId.trim()
      : platform.model || platform.envModel || ''
    try {
      const { data } = await api.post('/ai-assistant/super-admin/test-connection', {
        model: targetModel,
      })
      const res = data.data
      setConnTest(res)
      if (res.ok) {
        toast.success(`Gemini connection OK (${res.model}, ${res.latencyMs}ms)`)
      } else {
        toast.error(res.errorMessage || 'Gemini connection test failed')
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not test Gemini connection')
    } finally {
      setTestingConn(false)
    }
  }

  async function toggleHospitalAllowed(row) {
    try {
      await api.put(`/ai-assistant/super-admin/hospitals/${row.hospital.id}`, {
        allowedBySuperAdmin: !row.config.allowedBySuperAdmin,
      })
      toast.success(row.config.allowedBySuperAdmin ? 'AI disabled for hospital' : 'AI enabled for hospital')
      loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not update hospital AI status')
    }
  }

  async function saveHospitalSettings(e) {
    e.preventDefault()
    setBusy(true)
    try {
      await api.put('/ai-assistant/hospital/settings', {
        enabled: Boolean(hospConfig.enabled),
        welcomeMessage: hospConfig.welcomeMessage,
        supportPhone: hospConfig.supportPhone,
        supportEmail: hospConfig.supportEmail,
        timings: hospConfig.timings,
        faqs: hospConfig.faqs,
      })
      toast.success('Hospital AI Assistant settings saved')
      loadData()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save hospital AI settings')
    } finally {
      setBusy(false)
    }
  }

  function addFaqItem() {
    if (!newFaq.question.trim() || !newFaq.answer.trim()) {
      return toast.error('Question and answer are required')
    }
    setHospConfig((prev) => ({
      ...prev,
      faqs: [
        ...(prev.faqs || []),
        {
          question: newFaq.question.trim(),
          answer: newFaq.answer.trim(),
          keywords: newFaq.keywords
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        },
      ],
    }))
    setNewFaq({ question: '', answer: '', keywords: '' })
  }

  const daily = superAdmin ? globalUsage.daily : hospUsage.daily
  const monthly = superAdmin ? globalUsage.monthly : hospUsage.monthly
  const aiReady = superAdmin ? platform.aiConfigured : hospMeta.aiConfigured

  return (
    <div className="accounts-page">
      <div className="accounts-heading">
        <div>
          <div className="date-line">
            <span className="status-dot" /> CAREFLOW AI PATIENT ASSISTANT
          </div>
          <h1>AI Assistant Configuration &amp; Monitoring</h1>
          <p>
            Configure Google Gemini integration, hospital-specific FAQs, safety limits, and privacy-friendly usage analytics.
          </p>
        </div>
        <span className="live-label">
          <i /> {aiReady ? 'GEMINI READY' : 'VERIFIED DB / FAQ FALLBACK'}
        </span>
      </div>

      <div className="pgw-status-grid">
        <div className="panel pgw-status-card">
          <span className="pgw-status-label">Daily / Monthly Requests</span>
          <strong>
            <Bot size={16} /> {daily?.totalRequests || 0} today · {monthly?.totalRequests || 0} this month
          </strong>
          <small>
            FAQ / DB hits: {monthly?.faqCacheHits || 0} · Gemini calls: {monthly?.geminiCalls || 0}
          </small>
        </div>
        <div className="panel pgw-status-card">
          <span className="pgw-status-label">Monthly Token Usage</span>
          <strong>
            {(monthly?.inputTokens || 0) + (monthly?.outputTokens || 0)} tokens
          </strong>
          <small>
            In: {monthly?.inputTokens || 0} · Out: {monthly?.outputTokens || 0}
          </small>
        </div>
        <div className="panel pgw-status-card">
          <span className="pgw-status-label">Estimated Cost &amp; Safety</span>
          <strong>{usdFromMicros(monthly?.estimatedCostUsdMicros)} est.</strong>
          <small>
            Emergencies: {monthly?.emergencyDetections || 0} · Errors: {monthly?.errorCount || 0}
          </small>
        </div>
      </div>

      {superAdmin ? (
        <>
          <form className="panel payment-settings-form pgw-form" onSubmit={saveGlobal}>
            <div className="pgw-form-head">
              <div>
                <h3>Global AI Platform Controls</h3>
                <p>Control global availability, active Gemini model, token caps, and retention.</p>
              </div>
              <button type="button" className="secondary-btn" onClick={loadData}>
                <RefreshCw size={14} /> Refresh
              </button>
            </div>

            <label className="payment-toggle">
              <input
                type="checkbox"
                checked={Boolean(platform.enabledGlobally)}
                onChange={(e) => setPlatform({ ...platform, enabledGlobally: e.target.checked })}
              />
              Enable Careflow AI Assistant globally
            </label>

            <div className="pgw-grid-2" style={{ marginBottom: 12 }}>
              <div className="panel" style={{ padding: 12, background: '#f8fafc' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Environment Model (GEMINI_MODEL)</div>
                <strong>{platform.envModel || 'gemini-2.5-flash'}</strong>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>Saved Model Override</div>
                <strong>{platform.savedModelOverride || 'None (Using environment default)'}</strong>
              </div>
              <div className="panel" style={{ padding: 12, background: '#f8fafc' }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>Effective Active Model</div>
                <strong>{platform.effectiveModel || platform.envModel || 'gemini-2.5-flash'}</strong>
                <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>API Connection Status</div>
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {connTest ? (
                    connTest.ok ? (
                      <span style={{ color: '#0f766e' }}>
                        <CheckCircle2 size={14} /> Connected ({connTest.latencyMs}ms)
                      </span>
                    ) : (
                      <span style={{ color: '#b91c1c' }}>
                        <AlertCircle size={14} /> {connTest.errorMessage}
                      </span>
                    )
                  ) : platform.aiConfigured ? (
                    'API key configured (click Test Connection)'
                  ) : (
                    'API key not configured (DB/FAQ fallback)'
                  )}
                </strong>
              </div>
            </div>

            <div className="pgw-grid-2">
              <div>
                <label>
                  Gemini Model Selection
                  <select
                    value={
                      customModelMode
                        ? '__custom__'
                        : platform.modelOverrideEnabled && platform.model
                          ? platform.model
                          : ''
                    }
                    onChange={(e) => {
                      const val = e.target.value
                      if (val === '__custom__') {
                        setCustomModelMode(true)
                      } else if (val === '') {
                        setCustomModelMode(false)
                        setPlatform({ ...platform, model: '', modelOverrideEnabled: false })
                      } else {
                        setCustomModelMode(false)
                        setPlatform({ ...platform, model: val, modelOverrideEnabled: true })
                      }
                    }}
                  >
                    <option value="">Use environment default ({platform.envModel || 'gemini-2.5-flash'})</option>
                    {availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName ? `${m.displayName} (${m.id})` : m.id}
                      </option>
                    ))}
                    {platform.model &&
                      !availableModels.some((m) => m.id === platform.model) && (
                        <option value={platform.model}>{platform.model} (Saved)</option>
                      )}
                    <option value="__custom__">Custom model ID...</option>
                  </select>
                </label>
                {customModelMode && (
                  <label style={{ marginTop: 8 }}>
                    Custom Gemini Model ID
                    <input
                      placeholder="e.g. gemini-3.5-flash-lite"
                      value={customModelId}
                      onChange={(e) => setCustomModelId(e.target.value)}
                    />
                  </label>
                )}
                {modelsError && (
                  <small style={{ color: '#b91c1c', display: 'block', marginTop: 4 }}>{modelsError}</small>
                )}
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={loadModels}
                    disabled={modelsLoading}
                  >
                    <RefreshCw size={13} /> {modelsLoading ? 'Loading models...' : 'Refresh Models'}
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={handleTestConnection}
                    disabled={testingConn}
                    data-testid="ai-test-connection-btn"
                  >
                    <Wifi size={13} /> {testingConn ? 'Testing...' : 'Test Connection'}
                  </button>
                </div>
              </div>
              <label>
                Usage Metric Retention (Days)
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={platform.retentionDays ?? 30}
                  onChange={(e) => setPlatform({ ...platform, retentionDays: e.target.value })}
                />
              </label>
            </div>

            <div className="pgw-grid-3">
              <label>
                Daily Request Limit
                <input
                  type="number"
                  min={1}
                  value={platform.dailyRequestLimit ?? 500}
                  onChange={(e) => setPlatform({ ...platform, dailyRequestLimit: e.target.value })}
                />
              </label>
              <label>
                Monthly Request Limit
                <input
                  type="number"
                  min={1}
                  value={platform.monthlyRequestLimit ?? 10000}
                  onChange={(e) => setPlatform({ ...platform, monthlyRequestLimit: e.target.value })}
                />
              </label>
              <label>
                Max Output Tokens
                <input
                  type="number"
                  min={64}
                  max={2048}
                  value={platform.maxOutputTokens ?? 450}
                  onChange={(e) => setPlatform({ ...platform, maxOutputTokens: e.target.value })}
                />
              </label>
            </div>

            <label>
              Default Welcome Message
              <input
                maxLength={400}
                value={platform.defaultWelcomeMessage || ''}
                onChange={(e) => setPlatform({ ...platform, defaultWelcomeMessage: e.target.value })}
              />
            </label>

            <div className="pgw-btn-row">
              <button type="submit" className="primary-btn" disabled={busy}>
                <Save size={15} /> {busy ? 'Saving...' : 'Save Global Settings'}
              </button>
            </div>
          </form>

          <section className="panel accounts-transactions">
            <div className="panel-header">
              <div>
                <h3>Hospital AI Assistant Controls &amp; Usage</h3>
                <p>Enable or disable AI per hospital and monitor aggregate request and cost metrics.</p>
              </div>
            </div>
            <div className="accounts-table-wrap">
              <table className="accounts-table">
                <thead>
                  <tr>
                    <th>Hospital</th>
                    <th>Status</th>
                    <th>Daily / Monthly</th>
                    <th>Tokens (Month)</th>
                    <th>Est. Cost</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {hospitalRows.map((row) => (
                    <tr key={row.hospital.id}>
                      <td>
                        <strong>{row.hospital.name}</strong>
                        <small>{row.hospital.code}</small>
                      </td>
                      <td>
                        {row.config.allowedBySuperAdmin ? (row.config.enabled ? 'Enabled' : 'Paused by Hospital') : 'Blocked by Super Admin'}
                      </td>
                      <td>
                        {row.dailyUsage.totalRequests} / {row.monthlyUsage.totalRequests}
                      </td>
                      <td>{(row.monthlyUsage.inputTokens || 0) + (row.monthlyUsage.outputTokens || 0)}</td>
                      <td>{usdFromMicros(row.monthlyUsage.estimatedCostUsdMicros)}</td>
                      <td>
                        <button
                          type="button"
                          className={row.config.allowedBySuperAdmin ? 'text-link pgw-danger-link' : 'text-link'}
                          onClick={() => toggleHospitalAllowed(row)}
                        >
                          {row.config.allowedBySuperAdmin ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <form className="panel payment-settings-form pgw-form" onSubmit={saveHospitalSettings}>
          <div className="pgw-form-head">
            <div>
              <h3>Hospital AI Assistant Settings</h3>
              <p>Customize your hospital&apos;s welcome message, support desk contact, timings, and instant FAQs.</p>
            </div>
          </div>

          {!hospConfig.allowedBySuperAdmin && (
            <div className="pgw-alert pgw-alert-warn">
              AI Assistant is currently disabled for this hospital by Super Admin.
            </div>
          )}

          <label className="payment-toggle">
            <input
              type="checkbox"
              disabled={!hospConfig.allowedBySuperAdmin || !hospMeta.enabledGlobally}
              checked={Boolean(hospConfig.enabled)}
              onChange={(e) => setHospConfig({ ...hospConfig, enabled: e.target.checked })}
            />
            Enable Careflow AI Assistant on this hospital&apos;s Patient Portal
          </label>

          <label>
            Hospital Welcome Message
            <input
              maxLength={400}
              placeholder="Welcome to our hospital! Ask about doctors, fees, or appointments."
              value={hospConfig.welcomeMessage || ''}
              onChange={(e) => setHospConfig({ ...hospConfig, welcomeMessage: e.target.value })}
            />
          </label>

          <div className="pgw-grid-3">
            <label>
              Support Phone
              <input
                maxLength={40}
                value={hospConfig.supportPhone || ''}
                onChange={(e) => setHospConfig({ ...hospConfig, supportPhone: e.target.value })}
              />
            </label>
            <label>
              Support Email
              <input
                maxLength={120}
                value={hospConfig.supportEmail || ''}
                onChange={(e) => setHospConfig({ ...hospConfig, supportEmail: e.target.value })}
              />
            </label>
            <label>
              OPD Timings
              <input
                maxLength={160}
                value={hospConfig.timings || ''}
                onChange={(e) => setHospConfig({ ...hospConfig, timings: e.target.value })}
              />
            </label>
          </div>

          <div className="pgw-form-head">
            <div>
              <h3>Hospital Custom FAQs (Zero-Cost Instant Answers)</h3>
              <p>Matched FAQs answer patients immediately without consuming Gemini API tokens.</p>
            </div>
          </div>

          <div className="pgw-grid-3">
            <label>
              FAQ Question
              <input
                placeholder="What are OPD visiting hours?"
                value={newFaq.question}
                onChange={(e) => setNewFaq({ ...newFaq, question: e.target.value })}
              />
            </label>
            <label>
              FAQ Answer
              <input
                placeholder="OPD is open Mon–Sat 9 AM to 6 PM."
                value={newFaq.answer}
                onChange={(e) => setNewFaq({ ...newFaq, answer: e.target.value })}
              />
            </label>
            <label>
              Keywords (comma-separated)
              <div className="pgw-copy-row">
                <input
                  placeholder="opd, hours, timing"
                  value={newFaq.keywords}
                  onChange={(e) => setNewFaq({ ...newFaq, keywords: e.target.value })}
                />
                <button type="button" className="secondary-btn" onClick={addFaqItem}>
                  <Plus size={14} /> Add
                </button>
              </div>
            </label>
          </div>

          {(hospConfig.faqs || []).length > 0 && (
            <div className="accounts-table-wrap">
              <table className="accounts-table">
                <thead>
                  <tr>
                    <th>Question</th>
                    <th>Answer</th>
                    <th>Keywords</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(hospConfig.faqs || []).map((f, idx) => (
                    <tr key={`${f.question}-${idx}`}>
                      <td>{f.question}</td>
                      <td>{f.answer}</td>
                      <td>{(f.keywords || []).join(', ')}</td>
                      <td>
                        <button
                          type="button"
                          className="text-link pgw-danger-link"
                          onClick={() =>
                            setHospConfig((prev) => ({
                              ...prev,
                              faqs: prev.faqs.filter((_, i) => i !== idx),
                            }))
                          }
                        >
                          <Trash2 size={14} /> Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="pgw-btn-row">
            <button type="submit" className="primary-btn" disabled={busy}>
              <Save size={15} /> {busy ? 'Saving...' : 'Save Hospital AI Settings'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

