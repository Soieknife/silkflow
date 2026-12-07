import { useLayoutEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/**
 * Saves scroll position per history entry and restores it when the user goes
 * back, so returning to a long shelf lands where they left off.
 */
export function ScrollManager() {
  const location = useLocation()
  const navigationType = useNavigationType()

  useLayoutEffect(() => {
    const key = `silkflow:scroll:${location.key}`
    if (navigationType === 'POP') {
      const saved = window.sessionStorage.getItem(key)
      if (saved !== null) {
        window.scrollTo({ top: Number(saved), left: 0, behavior: 'instant' })
      }
    } else {
      window.scrollTo(0, 0)
    }

    return () => {
      try {
        window.sessionStorage.setItem(key, String(window.scrollY))
      } catch {
        // storage can be unavailable; skipping restoration is harmless
      }
    }
  }, [location.key, navigationType])

  return null
}
