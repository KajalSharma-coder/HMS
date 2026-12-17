import { useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

function resetScrollContainers() {
  try {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  } catch {
    window.scrollTo(0, 0)
  }
  if (document.documentElement) document.documentElement.scrollTop = 0
  if (document.body) document.body.scrollTop = 0

  const containers = document.querySelectorAll('.pub-shell, .pub-main, .portal-shell, .app-main, [data-scroll-container]')
  containers.forEach((el) => {
    if (el && el.scrollTop > 0) {
      el.scrollTop = 0
    }
  })
}

export default function ScrollToTop() {
  const { pathname, hash, key } = useLocation()
  const navigationType = useNavigationType()

  useLayoutEffect(() => {
    if (navigationType === 'POP') return

    if (hash) {
      const targetId = hash.replace(/^#/, '')
      const scrollToTarget = () => {
        const targetEl = targetId ? document.getElementById(targetId) : null
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' })
          return true
        }
        return false
      }
      if (!scrollToTarget()) {
        requestAnimationFrame(() => { scrollToTarget() })
      }
      return
    }

    resetScrollContainers()
  }, [pathname, hash, key, navigationType])

  return null
}
