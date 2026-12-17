import { useEffect, useState } from 'react'
import { MessageSquare, RefreshCw, RotateCw } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'

const STATUS_LABELS = {
  not_configured: 'Not configured',
  consent_required: 'Consent required',
  queued: 'Queued',
  processing: 'Sending',
  sent: 'Accepted by provider',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Failed',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
}

export default function WhatsAppStatusBadge({
  referenceId = '',
  documentId = '',
  documentType = '',
  hospitalId = '',
  canManage = false,
}) {
  const [delivery, setDelivery] = useState(null)
  const [loading, setLoading] = useState(false)
  const [showDetails, setShowDetails] = useState(false)

  const load = async () => {
    if (!referenceId && !documentId) return
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (referenceId) params.set('referenceId', referenceId)
      if (documentId) params.set('documentId', documentId)
      if (documentType) params.set('documentType', documentType)
      if (hospitalId) params.set('hospitalId', hospitalId)
      const { data } = await api.get(`/notifications/status-by-reference?${params.toString()}`)
      setDelivery(data?.data?.delivery || null)
    } catch {
      setDelivery(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referenceId, documentId, documentType, hospitalId])

  const handleRetry = async () => {
    if (!delivery?._id) return
    try {
      await api.post(`/notifications/${delivery._id}/retry`, hospitalId ? { hospitalId } : {})
      toast.success('WhatsApp notification queued for retry')
      void load()
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Retry failed')
    }
  }

  const handleResend = async () => {
    if (!delivery?._id) return
    try {
      await api.post(`/notifications/${delivery._id}/resend`, hospitalId ? { hospitalId } : {})
      toast.success('WhatsApp notification queued for resend')
      void load()
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Resend failed')
    }
  }

  const statusKey = delivery?.status || 'not_configured'
  const label = delivery?.displayStatus || STATUS_LABELS[statusKey] || statusKey

  return (
    <div className="wa-status-wrap" style={{ display: 'inline-flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span
          className={`notify-status ${statusKey}`}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}
          title={delivery?.failureReason || delivery?.skippedReason || label}
        >
          <MessageSquare size={12} />
          WhatsApp: {loading ? 'Checking...' : label}
        </span>
        {delivery && (
          <button type="button" className="notify-link" onClick={() => setShowDetails((s) => !s)} style={{ fontSize: 12 }}>
            {showDetails ? 'Hide' : 'Details'}
          </button>
        )}
        {canManage && delivery?.status === 'failed' && (
          <button type="button" className="notify-link" onClick={handleRetry} style={{ fontSize: 12 }}>
            <RefreshCw size={11} /> Retry
          </button>
        )}
        {canManage && delivery && delivery.status !== 'failed' && (
          <button type="button" className="notify-link" onClick={handleResend} style={{ fontSize: 12 }}>
            <RotateCw size={11} /> Resend
          </button>
        )}
      </div>
      {showDetails && delivery && (
        <div style={{ fontSize: 12, color: '#475569', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '6px 10px' }}>
          <div>Mode: {delivery.deliveryMode || 'template_text'} · Attempts: {delivery.attemptCount || 0}/{delivery.maxAttempts || 3}</div>
          {delivery.failureReason && <div>Reason: {delivery.failureReason}</div>}
          {delivery.skippedReason && <div>Note: {delivery.skippedReason}</div>}
        </div>
      )}
    </div>
  )
}

