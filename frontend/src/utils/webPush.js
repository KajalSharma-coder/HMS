export function isWebPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    window.isSecureContext
  )
}

export function isIosDevice() {
  if (typeof navigator === 'undefined') return false
  return /iphone|ipad|ipod/i.test(navigator.userAgent || '')
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true
}

export function getBrowserPermissionState() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return window.Notification.permission
}

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export async function subscribeCurrentDevice(vapidPublicKey) {
  if (!isWebPushSupported()) {
    throw new Error('Web Push requires HTTPS and a supported modern browser.')
  }
  if (!vapidPublicKey) {
    throw new Error('Mobile push is not yet configured on the server.')
  }
  const currentPerm = window.Notification.permission
  if (currentPerm === 'denied') {
    throw new Error('Notifications are blocked in browser settings. Please allow notifications in site settings.')
  }
  const permission = currentPerm === 'granted' ? 'granted' : await window.Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.')
  }
  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  const subscription =
    existing ||
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    }))
  return subscription.toJSON()
}

export async function getCurrentBrowserEndpointHash() {
  if (!isWebPushSupported()) return ''
  try {
    const registration = await navigator.serviceWorker.getRegistration('/sw.js')
    if (!registration) return ''
    const sub = await registration.pushManager.getSubscription()
    if (!sub?.endpoint) return ''
    const bytes = new TextEncoder().encode(sub.endpoint)
    const digest = await window.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return ''
  }
}

export async function unsubscribeCurrentDevice() {
  if (!isWebPushSupported()) return ''
  const registration = await navigator.serviceWorker.getRegistration('/sw.js')
  if (!registration) return ''
  const sub = await registration.pushManager.getSubscription()
  if (!sub) return ''
  const endpoint = sub.endpoint
  await sub.unsubscribe()
  return endpoint
}

