const EVENT_NAME = 'careflow:dashboard-invalidate'

export function invalidateDashboard(reason = 'mutation') {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { reason, at: Date.now() } }))
  }
}

export function subscribeDashboardInvalidation(handler) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(EVENT_NAME, handler)
  return () => window.removeEventListener(EVENT_NAME, handler)
}

