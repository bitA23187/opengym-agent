import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { DEMO } from '../lib/demo.js'
import { t } from '../lib/i18n.js'
import { connectionView, shownStatus, actionLabel, syncNowWithToast, pairAgain, connectServer, signInAgain, useOnline } from './ServerSync.jsx'
import Icon from './Icon.jsx'

// How long the connection may be down, with the app in view, before it is worth a word. A phone
// loses its first request after a pause, a train goes through a tunnel: the store retries on its
// own (useStore.js), and nearly all of it is over well within this.
export const PROBLEM_GRACE_MS = 60000

/* The connection, when it needs the person: a server that no longer accepts this device, a sign-in
   question still open, changes that have not reached the server for a while, a guest in a browser.
   An outage with nothing waiting to be sent only gets a dot on Home and on the way to Settings,
   where the details are: every screen already shows the last synced copy. Settings → "Show
   connection status" turns the line off and leaves the dot. The guest line alone has an ×, which
   hides it for good (#454): no server is a choice there, not a fault. A phone kept local never
   sees any of it.

   Pinned under the status bar, above the page and the pinned workout and chat headers, below the
   tab bar, the timer and every sheet. Its height goes into --conn on the root, which the page's
   top padding and those headers add in, so it takes its own room instead of covering a control.
   The public demo has no server by design and says so itself; it never shows there. */

// True once `active` has held for the grace period in view; coming back to the app starts it over.
function useLasting(active) {
  const [lasting, setLasting] = useState(false)
  useEffect(() => {
    if (!active) return
    let timer
    const start = () => {
      clearTimeout(timer)
      setLasting(false)
      if (document.visibilityState !== 'hidden') timer = setTimeout(() => setLasting(true), PROBLEM_GRACE_MS)
    }
    start()
    document.addEventListener('visibilitychange', start)
    return () => {
      clearTimeout(timer)
      setLasting(false)
      document.removeEventListener('visibilitychange', start)
    }
  }, [active])
  return lasting
}

// "Show connection status" (#369, #330): on by default, and an older profile without the key
// reads as on.
export const showsConnection = S => S?.connStatus !== false

// The quiet "no server" line (#454): a phone kept local or a guest has chosen that, and a line
// saying so on every screen, for good, is a nag. Its × sets this off; the 'quiet' tone is all it hides.
export const showsLocalLine = S => S?.connLocal !== false

export default function SyncBanner() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const user = useStore(s => s.user)
  const sync = useStore(s => s.sync)
  const guest = useStore(s => s.isGuest())
  const onboarding = useStore(s => s.needsMobileOnboarding)
  const online = useOnline()
  const status = shownStatus(sync, online)
  const failing = ['offline', 'error', 'pending'].includes(status)
  const lasting = useLasting(failing)
  const view = connectionView(sync, { online })
  const quiet = view?.tone === 'quiet'
  // Signed out on the web, the sign-in screen is the whole app: it hears only that the server
  // ended the session, and that the changes are still here.
  const due = !DEMO && !onboarding && !!view && (!!user || guest || status === 'auth') && (!failing || lasting)
  const show = due && !!view.banner && showsConnection(S) && (!quiet || showsLocalLine(S))
  const trouble = due && !show && ['off', 'bad', 'wait'].includes(view.tone)
  const row = useRef(null)

  useEffect(() => { useUI.setState({ connTrouble: trouble }) }, [trouble])

  useLayoutEffect(() => {
    const root = document.documentElement
    const el = row.current
    if (!show || !el) { root.style.removeProperty('--conn'); return }
    const fit = () => root.style.setProperty('--conn', el.offsetHeight + 'px')
    fit()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null
    ro?.observe(el)
    return () => { ro?.disconnect(); root.style.removeProperty('--conn') }
  }, [show])

  if (!show) return null
  const act = {
    retry: () => { syncNowWithToast() },
    pair: pairAgain,
    connect: connectServer,
    // Signed in, or with a session the server ended: the passkey right here. A guest goes to
    // Settings, where signing in sits next to creating a profile.
    signin: () => (user || status === 'auth' ? signInAgain() : nav('/settings/account')),
  }[view.action]
  const label = actionLabel(view)
  const inner = <>
    <Icon name={view.icon} />
    <span className="conn-t">{view.banner}</span>
    {act && label && <span className="conn-a">{label}</span>}
  </>
  return <div className={'conn-bar ' + view.tone}>
    <div className="conn-row" ref={row} role="status" aria-live="polite">
      {act ? <button className="conn" onClick={act}>{inner}</button> : <div className="conn">{inner}</div>}
      {/* Connecting or signing in is still in Settings, so hiding the line takes nothing away. */}
      {quiet && <button type="button" className="conn-x" aria-label={t('Close')} onClick={() => update(s => { s.connLocal = false })}><Icon name="xmark" /></button>}
    </div>
  </div>
}
