import { useCallback, useEffect, useState } from 'react'
import { Bell, CheckCircle2, Smartphone, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../services/api'
import {
  getBrowserPermissionState,
  getCurrentBrowserEndpointHash,
  isIosDevice,
  isStandalonePwa,
  isWebPushSupported,
  subscribeCurrentDevice,
  unsubscribeCurrentDevice,
} from '../utils/webPush'

export function PushNotificationsControl({
  mode = 'staff',
  slug = '',
  authHeaders = null,
  lang = 'en',
  compact = false,
  onStatusChange = null,
  onSendTest = null,
}) {
  const hi = lang === 'hi'
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState({
    pushAvailable: false,
    hospitalPushEnabled: true,
    vapidPublicKey: '',
    subscriptions: [],
  })
  const [permState, setPermState] = useState(() => getBrowserPermissionState())
  const [localEndpointHash, setLocalEndpointHash] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  const statusUrl = mode === 'patient' ? `/notifications/portal/${slug}/push/status` : '/notifications/push/status'
  const subUrl = mode === 'patient' ? `/notifications/portal/${slug}/push/subscribe` : '/notifications/push/subscribe'
  const config = authHeaders ? { headers: authHeaders } : undefined

  const loadStatus = useCallback(async () => {
    if (mode === 'patient' && (!slug || !authHeaders)) {
      setLoading(false)
      return
    }
    try {
      const [{ data }, epHash] = await Promise.all([
        api.get(statusUrl, config),
        getCurrentBrowserEndpointHash(),
      ])
      const next = data?.data || {}
      setStatus({
        pushAvailable: Boolean(next.pushAvailable),
        hospitalPushEnabled: next.hospitalPushEnabled !== false,
        vapidPublicKey: next.vapidPublicKey || '',
        subscriptions: Array.isArray(next.subscriptions) ? next.subscriptions : [],
      })
      setLocalEndpointHash(epHash)
      setPermState(getBrowserPermissionState())
      if (onStatusChange) onStatusChange(next)
    } catch {
      setPermState(getBrowserPermissionState())
    } finally {
      setLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, slug, statusUrl])

  useEffect(() => {
    void loadStatus()
    const refreshPermission = () => {
      setPermState(getBrowserPermissionState())
      void getCurrentBrowserEndpointHash().then(setLocalEndpointHash)
    }
    window.addEventListener('focus', refreshPermission)
    document.addEventListener('visibilitychange', refreshPermission)
    return () => {
      window.removeEventListener('focus', refreshPermission)
      document.removeEventListener('visibilitychange', refreshPermission)
    }
  }, [loadStatus])

  async function enablePush() {
    setBusy(true)
    setErrorMsg('')
    try {
      const sub = await subscribeCurrentDevice(status.vapidPublicKey)
      await api.post(subUrl, { subscription: sub }, config)
      toast.success(hi ? 'मोबाइल सूचनाएं सक्रिय हो गईं' : 'Mobile notifications enabled')
      await loadStatus()
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || (hi ? 'सूचनाएं सक्रिय नहीं हो सकीं' : 'Could not enable notifications')
      setErrorMsg(msg)
      setPermState(getBrowserPermissionState())
    } finally {
      setBusy(false)
    }
  }

  async function disableDevice(subscriptionId = '') {
    setBusy(true)
    setErrorMsg('')
    try {
      const endpoint = subscriptionId ? '' : await unsubscribeCurrentDevice()
      await api.delete(subUrl, { ...(config || {}), data: { subscriptionId, endpoint } })
      toast.success(hi ? 'डिवाइस सूचना बंद की गई' : 'Notifications disabled for this device')
      await loadStatus()
    } catch {
      setErrorMsg(hi ? 'डिवाइस हटाने में त्रुटि हुई' : 'Could not disable device notifications')
    } finally {
      setBusy(false)
    }
  }

  const supported = isWebPushSupported()
  const iosNeedsInstall = isIosDevice() && !isStandalonePwa()
  const currentDeviceSub = localEndpointHash
    ? status.subscriptions.find((s) => s.endpointHash === localEndpointHash)
    : null
  const isCurrentSubscribed = Boolean(currentDeviceSub) && permState === 'granted'
  const otherDevices = currentDeviceSub
    ? status.subscriptions.filter((s) => s._id !== currentDeviceSub._id)
    : status.subscriptions
  const permissionIncomplete = supported && permState === 'granted' && !isCurrentSubscribed && status.pushAvailable && status.hospitalPushEnabled

  const description = mode === 'patient'
    ? (hi ? 'अपने फोन पर अपॉइंटमेंट रिमाइंडर, रिपोर्ट अपडेट और महत्वपूर्ण अस्पताल सूचनाएं प्राप्त करें।' : 'Get appointment reminders, report updates and important hospital notifications on your phone.')
    : (hi ? 'नए कार्य, आवंटित रोगियों और लंबित कार्यों के अपडेट प्राप्त करें।' : 'Receive updates about new work, assigned patients and pending tasks.')

  if (loading) return null

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: compact ? 10 : 14, background: '#f8fafc', display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Smartphone size={16} color="#087e8b" />
          <strong style={{ fontSize: 13 }}>{hi ? 'मोबाइल और ब्राउज़र सूचनाएं' : 'Mobile & Browser Notifications'}</strong>
        </div>
        {isCurrentSubscribed ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 600, color: '#0f766e', background: '#ccfbf1', padding: '2px 8px', borderRadius: 999 }}>
            <CheckCircle2 size={12} /> {hi ? 'इस डिवाइस पर सक्रिय' : 'Notifications Enabled'}
          </span>
        ) : !status.pushAvailable ? (
          <span style={{ fontSize: 11, fontWeight: 600, color: '#475569', background: '#e2e8f0', padding: '2px 8px', borderRadius: 999 }}>
            {hi ? 'पुश प्रदाता अनुपलब्ध' : 'Push provider unavailable'}
          </span>
        ) : permState === 'denied' ? (
          <span style={{ fontSize: 11, fontWeight: 600, color: '#b91c1c', background: '#fee2e2', padding: '2px 8px', borderRadius: 999 }}>
            {hi ? 'अनुमति अवरुद्ध' : 'Permission blocked'}
          </span>
        ) : (
          <span style={{ fontSize: 11, fontWeight: 600, color: '#92400e', background: '#fef3c7', padding: '2px 8px', borderRadius: 999 }}>
            {permissionIncomplete ? (hi ? 'सदस्यता अधूरी' : 'Subscription incomplete') : (hi ? 'सक्रिय नहीं' : 'Not enabled')}
          </span>
        )}
      </div>

      <p style={{ margin: 0, fontSize: 12.5, color: '#475569' }}>{description}</p>

      {otherDevices.length > 0 && (
        <p style={{ margin: 0, fontSize: 12, color: '#0f766e' }}>
          {hi ? `अन्य पंजीकृत डिवाइस: ${otherDevices.length}` : `Other registered devices: ${otherDevices.length}`}
        </p>
      )}

      {iosNeedsInstall && (
        <p style={{ margin: 0, fontSize: 12, color: '#0f172a', background: '#e0f2fe', padding: 8, borderRadius: 8 }}>
          {hi
            ? 'iPhone पर सूचनाएं पाने के लिए: Safari में Share बटन दबाएं -> "Add to Home Screen" चुनें -> Home Screen से Careflow खोलें और सूचनाएं सक्रिय करें।'
            : 'iPhone setup: Tap Share in Safari -> "Add to Home Screen" -> Open Careflow from your Home Screen to enable notifications.'}
        </p>
      )}

      {!supported && !iosNeedsInstall && (
        <p style={{ margin: 0, fontSize: 12, color: '#64748b' }}>
          {hi ? 'इस ब्राउज़र या असुरक्षित (non-HTTPS) कनेक्शन पर Web Push समर्थित नहीं है।' : 'Web Push requires HTTPS (or localhost) and a supported modern browser.'}
        </p>
      )}

      {supported && permState === 'denied' && (
        <p style={{ margin: 0, fontSize: 12, color: '#b91c1c' }}>
          {hi ? 'ब्राउज़र सेटिंग्स में सूचनाएं ब्लॉक हैं। पुनः सक्षम करने के लिए साइट अनुमतियों में Notifications को Allow करें।' : 'Notifications are blocked in your browser settings. Allow notifications in site settings and return here to refresh.'}
        </p>
      )}

      {errorMsg && <p role="alert" style={{ margin: 0, fontSize: 12, color: '#b91c1c' }}>{errorMsg}</p>}

      {supported && permState !== 'denied' && status.hospitalPushEnabled && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {isCurrentSubscribed ? (
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => disableDevice('')}
              style={{ fontSize: 12.5, padding: '6px 12px' }}
            >
              <Trash2 size={14} /> {hi ? 'इस डिवाइस पर बंद करें' : 'Disable on this device'}
            </button>
          ) : (
            <button
              type="button"
              className="primary-btn"
              disabled={busy || !status.pushAvailable}
              onClick={enablePush}
              style={{ fontSize: 12.5, padding: '7px 12px' }}
            >
              <Bell size={14} /> {permissionIncomplete ? (hi ? 'इस डिवाइस का सेटअप पूरा करें' : 'Complete setup on this device') : (hi ? 'मोबाइल सूचनाएं सक्रिय करें' : 'Enable Mobile Notifications')}
            </button>
          )}
          {onSendTest && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={onSendTest} style={{ fontSize: 12.5, padding: '6px 12px' }}>
              {hi ? 'परीक्षण पुश भेजें' : 'Send test notification'}
            </button>
          )}
          {!status.pushAvailable && (
            <small style={{ color: '#64748b' }}>{hi ? 'सर्वर VAPID कुंजी प्रतीक्षित है।' : 'Server VAPID push keys not yet configured.'}</small>
          )}
        </div>
      )}

      {!compact && status.subscriptions.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
          {status.subscriptions.map((sub) => {
            const isThis = localEndpointHash && sub.endpointHash === localEndpointHash
            return (
              <li key={sub._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, background: '#fff', padding: '6px 10px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                <span>
                  {sub.deviceLabel || 'Web Browser'}
                  {isThis && <strong style={{ color: '#0f766e', marginLeft: 6 }}>({hi ? 'यह डिवाइस' : 'This device'})</strong>}
                </span>
                <button type="button" className="text-link" disabled={busy} onClick={() => disableDevice(isThis ? '' : sub._id)}>
                  <Trash2 size={13} /> {hi ? 'हटाएं' : 'Disable'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
