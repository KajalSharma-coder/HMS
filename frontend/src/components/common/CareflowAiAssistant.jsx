import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Maximize2,
  Minimize2,
  Minus,
  PhoneCall,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import api from '../../services/api'
import './CareflowAiAssistant.css'

function renderInlineBold(text, keyPrefix) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={`${keyPrefix}-${idx}`}>{part.slice(2, -2)}</strong>
    }
    return <span key={`${keyPrefix}-${idx}`}>{part}</span>
  })
}

function SafeMarkdown({ text }) {
  const lines = String(text || '').split('\n')
  const blocks = []
  let listItems = []

  lines.forEach((line, idx) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      listItems.push(trimmed.slice(2))
    } else {
      if (listItems.length) {
        blocks.push(
          <ul key={`ul-${idx}`} className="cf-ai-list">
            {listItems.map((item, liIdx) => (
              <li key={`li-${idx}-${liIdx}`}>{renderInlineBold(item, `li-${idx}-${liIdx}`)}</li>
            ))}
          </ul>
        )
        listItems = []
      }
      if (trimmed) {
        blocks.push(
          <p key={`p-${idx}`} className="cf-ai-para">
            {renderInlineBold(trimmed, `p-${idx}`)}
          </p>
        )
      }
    }
  })

  if (listItems.length) {
    blocks.push(
      <ul key="ul-end" className="cf-ai-list">
        {listItems.map((item, liIdx) => (
          <li key={`li-end-${liIdx}`}>{renderInlineBold(item, `li-end-${liIdx}`)}</li>
        ))}
      </ul>
    )
  }

  return <div className="cf-ai-markdown">{blocks}</div>
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export default function CareflowAiAssistant({
  portalSlug = '',
  portalToken = '',
  onPortalNavigate = null,
  language = 'en',
}) {
  const [open, setOpen] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [boot, setBoot] = useState(null)
  const [selectedSlug, setSelectedSlug] = useState(portalSlug || '')
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const endRef = useRef(null)

  useEffect(() => {
    if (portalSlug) setSelectedSlug(portalSlug)
  }, [portalSlug])

  useEffect(() => {
    let active = true
    const sp = selectedSlug ? `?slug=${encodeURIComponent(selectedSlug)}` : ''
    api
      .get(`/ai-assistant/bootstrap${sp}`)
      .then(({ data }) => {
        if (!active) return
        const d = data.data
        setBoot(d)
        setMessages((prev) => {
          if (prev.length) return prev
          return [
            {
              id: 'welcome',
              role: 'assistant',
              text: d?.welcomeMessage || 'Hello! How can Careflow AI assist you today?',
              ts: Date.now(),
              disclaimer: '',
              quickActions: [],
            },
          ]
        })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [selectedSlug])

  useEffect(() => {
    if (open && !minimized) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, open, minimized, sending])

  if (boot && boot.enabled === false) {
    return null
  }

  async function sendMessage(textToSend) {
    const trimmed = String(textToSend ?? input).trim()
    if (!trimmed || sending) return
    const userMsg = { id: `u-${Date.now()}`, role: 'user', text: trimmed, ts: Date.now() }
    const nextHistory = [...messages, userMsg].slice(-8).map((m) => ({ role: m.role, text: m.text }))
    setMessages((prev) => [...prev, userMsg])
    if (textToSend === undefined) setInput('')
    setSending(true)

    try {
      const headers = portalToken ? { Authorization: `Bearer ${portalToken}` } : {}
      const { data } = await api.post(
        '/ai-assistant/chat',
        {
          message: trimmed,
          slug: selectedSlug || undefined,
          history: nextHistory,
          languageHint: language,
        },
        { headers }
      )
      const res = data.data || {}
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.reply || 'Please contact hospital support for assistance.',
          ts: Date.now(),
          emergency: Boolean(res.emergency),
          disclaimer: res.disclaimer || '',
          supportContact: res.supportContact || null,
          quickActions: Array.isArray(res.quickActions) ? res.quickActions : [],
        },
      ])
      if (Array.isArray(res.hospitals) && res.hospitals.length) {
        setBoot((prev) => ({ ...(prev || {}), hospitals: res.hospitals }))
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text:
            err.response?.data?.message ||
            'Careflow AI is temporarily busy. Please use the hospital portal menus or contact hospital support.',
          ts: Date.now(),
          quickActions: [],
        },
      ])
    } finally {
      setSending(false)
    }
  }

  function handleQuickAction(qa) {
    if (qa.action === 'portal' && qa.slug) {
      if (onPortalNavigate && qa.step) {
        onPortalNavigate(qa.step)
        setMinimized(true)
      } else {
        window.location.href = `/portal/${encodeURIComponent(qa.slug)}`
      }
    } else if (qa.action === 'scroll' && qa.target) {
      document.querySelector(qa.target)?.scrollIntoView({ behavior: 'smooth' })
    } else if (qa.action === 'list_hospitals') {
      sendMessage('Which hospitals are available?')
    }
  }

  return (
    <div className="cf-ai-root" data-testid="careflow-ai-root">
      {!open && (
        <button
          type="button"
          className="cf-ai-launcher"
          aria-label="Open Careflow AI Patient Assistant"
          data-testid="careflow-ai-launcher"
          onClick={() => {
            setOpen(true)
            setMinimized(false)
          }}
        >
          <Sparkles size={18} />
          <span>Careflow AI</span>
        </button>
      )}

      {open && (
        <section
          className={`cf-ai-window ${minimized ? 'is-minimized' : ''} ${expanded ? 'is-expanded' : ''}`}
          role="dialog"
          aria-label="Careflow AI Patient Assistant"
          data-testid="careflow-ai-window"
        >
          <header className="cf-ai-header">
            <div className="cf-ai-title-wrap">
              <span className="cf-ai-avatar" aria-hidden="true">
                <Bot size={18} />
              </span>
              <div>
                <strong>Careflow AI Assistant</strong>
                <small>
                  {boot?.selectedHospital?.name
                    ? boot.selectedHospital.name
                    : 'EN · हिन्दी · Hinglish'}
                </small>
              </div>
            </div>
            <div className="cf-ai-controls">
              <button
                type="button"
                aria-label={minimized ? 'Restore chat' : 'Minimize chat'}
                onClick={() => setMinimized((v) => !v)}
                title={minimized ? 'Restore' : 'Minimize'}
              >
                <Minus size={16} />
              </button>
              {!minimized && (
                <button
                  type="button"
                  aria-label={expanded ? 'Compact view' : 'Expand chat'}
                  onClick={() => setExpanded((v) => !v)}
                  title={expanded ? 'Restore size' : 'Expand'}
                >
                  {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
              )}
              <button
                type="button"
                aria-label="Close chat"
                data-testid="careflow-ai-close"
                onClick={() => setOpen(false)}
                title="Close"
              >
                <X size={16} />
              </button>
            </div>
          </header>

          {!minimized && (
            <>
              <div className="cf-ai-disclosure">
                {boot?.disclosure ||
                  'AI Assistant for hospital info & guidance only — not a medical diagnosis.'}
              </div>

              {!portalSlug && Array.isArray(boot?.hospitals) && boot.hospitals.length > 0 && (
                <div className="cf-ai-hospital-bar">
                  <label htmlFor="cf-ai-hosp-select">Hospital:</label>
                  <select
                    id="cf-ai-hosp-select"
                    value={selectedSlug}
                    onChange={(e) => setSelectedSlug(e.target.value)}
                    data-testid="careflow-ai-hospital-select"
                  >
                    <option value="">All Careflow Hospitals</option>
                    {boot.hospitals.map((h) => (
                      <option key={h.id} value={h.publicSlug}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="cf-ai-messages" aria-live="polite">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`cf-ai-msg ${m.role === 'user' ? 'is-user' : 'is-bot'} ${m.emergency ? 'is-emergency' : ''}`}
                  >
                    {m.emergency && (
                      <div className="cf-ai-emergency-badge">
                        <AlertTriangle size={14} /> Urgent Emergency Guidance
                      </div>
                    )}
                    <div className="cf-ai-bubble">
                      {m.role === 'user' ? m.text : <SafeMarkdown text={m.text} />}
                    </div>
                    {m.disclaimer && <div className="cf-ai-disclaimer">{m.disclaimer}</div>}
                    {m.supportContact?.phone && (
                      <a className="cf-ai-support-link" href={`tel:${m.supportContact.phone}`}>
                        <PhoneCall size={12} /> Call Support: {m.supportContact.phone}
                      </a>
                    )}
                    {Array.isArray(m.quickActions) && m.quickActions.length > 0 && (
                      <div className="cf-ai-quick-actions">
                        {m.quickActions.map((qa, idx) => (
                          <button
                            key={`${m.id}-qa-${idx}`}
                            type="button"
                            className="cf-ai-qa-btn"
                            onClick={() => handleQuickAction(qa)}
                          >
                            {qa.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <span className="cf-ai-time">{formatTime(m.ts)}</span>
                  </div>
                ))}

                {sending && (
                  <div className="cf-ai-msg is-bot" aria-label="Assistant typing">
                    <div className="cf-ai-bubble cf-ai-typing">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                )}
                <div ref={endRef} />
              </div>

              {Array.isArray(boot?.quickQuestions) && boot.quickQuestions.length > 0 && (
                <div className="cf-ai-suggestions">
                  {boot.quickQuestions.slice(0, 4).map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="cf-ai-chip"
                      disabled={sending}
                      onClick={() => sendMessage(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}

              <form
                className="cf-ai-input-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  sendMessage()
                }}
              >
                <input
                  type="text"
                  maxLength={1000}
                  placeholder="Ask in English, हिंदी, or Hinglish..."
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={sending}
                  aria-label="Ask Careflow AI Assistant"
                  data-testid="careflow-ai-input"
                />
                <button
                  type="submit"
                  className="cf-ai-send"
                  disabled={sending || !input.trim()}
                  aria-label="Send message"
                  data-testid="careflow-ai-send"
                >
                  <Send size={16} />
                </button>
              </form>
            </>
          )}
        </section>
      )}
    </div>
  )
}

