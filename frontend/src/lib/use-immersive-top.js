// Android Home: while the page rests at its top the heatmap has the whole display, status bar area
// included. The first scroll brings the status bar back, and with it the cover every page has
// behind that bar (body::before in index.css), so rows never run through the clock.
import { useEffect } from 'react'
import { setStatusBarVisible } from './system-bars.js'

// Apart, so that a page resting near the edge does not flicker between the two.
const LEAVE_PX = 12
const ENTER_PX = 2

export function useImmersiveTop(on) {
  useEffect(() => {
    if (!on) return
    let atTop = false
    const apply = next => {
      atTop = next
      document.documentElement.toggleAttribute('data-immersive', next)
      setStatusBarVisible(!next)
    }
    const sync = () => {
      // A sheet pins the page, and scrollY is 0 then (components/Modals.jsx).
      if (document.body.style.position === 'fixed') return
      const next = window.scrollY <= (atTop ? LEAVE_PX : ENTER_PX)
      if (next !== atTop) apply(next)
    }
    sync()
    window.addEventListener('scroll', sync, { passive: true })
    return () => {
      window.removeEventListener('scroll', sync)
      if (atTop) apply(false)
    }
  }, [on])
}
