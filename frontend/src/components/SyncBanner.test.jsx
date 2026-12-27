// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SyncBanner, { PROBLEM_GRACE_MS } from './SyncBanner.jsx'
import { connectionView } from './ServerSync.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* The connection indicator. A server that refuses this device, a sign-in question still open and a
   guest in a browser get a line at once. Changes that cannot reach the server get one after the
   grace period, with the reason; an outage with nothing to send only sets the dot (connTrouble).
   A phone kept local on purpose gets no line at all (#454), nor does the public demo or the
   phone's first-launch choice. The store is a stand-in: its `sync` is what each test sets;
   ServerSync.jsx (the words and the actions) is the real one. */
const mocks = vi.hoisted(() => {
  const state = { MOBILE: false, DEMO: false, webauthn: true, user: null, guest: false, onboarding: false, sync: null, S: {}, sheets: [], navs: [] }
  state.toast = vi.fn()
  state.connTrouble = false
  state.syncNow = vi.fn(async () => state.sync)
  state.passkeyLogin = vi.fn(async () => ({ id: 'u1', name: 'andi' }))
  state.update = vi.fn(mut => { state.S = { ...state.S }; mut(state.S) })
  state.snapshot = () => ({
    S: state.S, user: state.user, sync: state.sync, needsMobileOnboarding: state.onboarding,
    isGuest: () => state.guest, syncNow: state.syncNow, update: state.update,
    setUser: vi.fn(), adoptProfile: vi.fn(async () => ({})),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: (render, opts) => { mocks.sheets.push({ render, opts }); return {} } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  useUI.setState = next => { mocks.connTrouble = next.connTrouble }
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => to => mocks.navs.push(to) }))
vi.mock('../lib/mobile.js', () => ({ get MOBILE() { return mocks.MOBILE } }))
vi.mock('../lib/demo.js', () => ({ get DEMO() { return mocks.DEMO } }))
vi.mock('../lib/api.js', () => ({ webauthnOK: () => mocks.webauthn, passkeyLogin: (...a) => mocks.passkeyLogin(...a) }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn() }))
// What the connect sheet was opened with is the point; its own form is tested elsewhere.
vi.mock('../views/MobileOnboarding.jsx', () => ({ ConnectSheet: props => <div className="connect" data-url={props.initialUrl ?? ''} data-again={String(!!props.again)} /> }))

const BASE = 'https://gym.example.com'
const sync = (status, extra = {}) => ({ status, offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: BASE, ...extra })

// Whether the device has a network (navigator.onLine), and the event that says it changed.
const network = on => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on })
  window.dispatchEvent(new Event(on ? 'online' : 'offline'))
}

const visibility = state => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

let host, root
beforeEach(() => {
  vi.useFakeTimers()
  visibility('visible')
  network(true)
  Object.assign(mocks, { MOBILE: false, DEMO: false, webauthn: true, user: { id: 'u1', name: 'andi' }, guest: false, onboarding: false, sync: sync('ok'), S: {}, connTrouble: false })
  mocks.sheets.length = 0
  mocks.navs.length = 0
  mocks.toast.mockClear(); mocks.syncNow.mockClear(); mocks.passkeyLogin.mockClear(); mocks.update.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const render = () => act(() => root.render(<SyncBanner />))
const pass = ms => act(() => { vi.advanceTimersByTime(ms) })
const outlast = () => { render(); pass(PROBLEM_GRACE_MS) }
const bar = () => host.querySelector('.conn-bar')
const text = () => host.querySelector('.conn-t')?.textContent || null
const button = () => host.querySelector('button.conn')
const label = () => host.querySelector('.conn-a')?.textContent || null
const conn = () => document.documentElement.style.getPropertyValue('--conn')
const openedConnect = () => { const s = mocks.sheets.at(-1); const r = document.createElement('div'); document.body.appendChild(r); const rr = createRoot(r); act(() => rr.render(s.render(() => {}))); const el = r.querySelector('.connect'); act(() => rr.unmount()); r.remove(); return el }

describe('connected and in step', () => {
  it('shows nothing, and leaves the page its full height', () => {
    render()
    expect(bar()).toBeNull()
    expect(conn()).toBe('')
  })

  it('the device going offline is known at once, and shown only as a dot once it lasts', () => {
    render()
    act(() => network(false))
    expect(connectionView(sync('ok'), { online: false }).line).toBe('Offline. The server can’t be reached')
    pass(PROBLEM_GRACE_MS)
    expect(bar()).toBeNull()
    expect(mocks.connTrouble).toBe(true)
    act(() => network(true))
    expect(mocks.connTrouble).toBe(false)
  })
})

describe('a connection that drops for a moment', () => {
  const states = [
    ['offline', { offline: true, pending: true }], ['offline', { offline: true }],
    ['error', { pending: true, lastError: { status: 502 } }], ['pending', { pending: true }],
  ]

  it.each(states)('%s %o says nothing inside the grace period', (status, extra) => {
    mocks.sync = sync(status, extra)
    render()
    pass(PROBLEM_GRACE_MS - 100)
    expect(bar()).toBeNull()
    expect(mocks.connTrouble).toBe(false)
    mocks.sync = sync('ok', { lastSynced: Date.now() })
    render()
    pass(PROBLEM_GRACE_MS)
    expect(bar()).toBeNull()
    expect(mocks.connTrouble).toBe(false)
    expect(conn()).toBe('')
  })

  it('coming back to the app starts the wait over, and time in the background does not count', () => {
    mocks.sync = sync('offline', { offline: true, pending: true })
    render()
    pass(PROBLEM_GRACE_MS - 100)
    act(() => visibility('hidden'))
    pass(PROBLEM_GRACE_MS * 10)
    expect(bar()).toBeNull()
    act(() => visibility('visible'))
    pass(PROBLEM_GRACE_MS - 100)
    expect(bar()).toBeNull()
    pass(100)
    expect(bar()).not.toBeNull()
  })

  it('an outage that lasts with nothing to send is a dot, not a line', () => {
    for (const [status, extra] of [['offline', { offline: true }], ['error', { lastError: { status: 502 } }]]) {
      mocks.sync = sync(status, extra)
      outlast()
      expect(bar(), status).toBeNull()
      expect(mocks.connTrouble, status).toBe(true)
    }
  })
})

describe('changes that cannot reach the server — it says so, and what to do', () => {
  it('offline with changes waiting: kept on this device, and a retry that reports back', async () => {
    network(false)
    mocks.sync = sync('offline', { offline: true, pending: true, lastError: { status: 0, code: 'network' } })
    outlast()
    expect(text()).toBe('Offline. Your changes are saved on this device and sync when you’re back online.')
    expect(bar().className).toContain('off')
    expect(label()).toBe('Try again')
    // Its row's height is what the page and the pinned headers leave free.
    expect(conn()).not.toBe('')
    await act(async () => { button().click() })
    expect(mocks.syncNow).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledWith('Offline. The server can’t be reached')
  })

  // A proxy answering 502 without a CORS header fails fetch exactly as no network does; the phone
  // was online and still read "Offline … sync when you are back online" (Android QA, v1.3.9).
  it('the server out of reach while the device is online is the server, not the device', async () => {
    mocks.sync = sync('offline', { offline: true, pending: true, lastError: { status: 0, code: 'network' } })
    outlast()
    expect(text()).toBe('Your server can’t be reached. Your changes are saved on this device and sync once it answers again.')
    expect(bar().className).toContain('off')
    expect(label()).toBe('Try again')
    await act(async () => { button().click() })
    expect(mocks.toast).toHaveBeenCalledWith('The server cannot be reached')
  })

  it('the words follow the network as it goes and comes', () => {
    mocks.sync = sync('offline', { offline: true, pending: true, lastError: { status: 0, code: 'network' } })
    outlast()
    act(() => network(false))
    expect(text()).toBe('Offline. Your changes are saved on this device and sync when you’re back online.')
    act(() => network(true))
    expect(text()).toBe('Your server can’t be reached. Your changes are saved on this device and sync once it answers again.')
  })

  it('a server error carries its HTTP code, for whoever runs the server', () => {
    mocks.sync = sync('error', { pending: true, lastError: { status: 502, code: 'http' } })
    outlast()
    expect(text()).toBe('Your server answered with an error (HTTP 502). Your changes are kept here.')
    expect(bar().className).toContain('bad')
  })

  it('an answer that is not openGym\'s (a proxy\'s login page) is named as such', () => {
    mocks.sync = sync('error', { pending: true, lastError: { status: 200, code: 'bad-response' } })
    outlast()
    expect(text()).toBe('Sync could not read the server response (HTTP 200). Your changes are saved on this device. Try again; if it continues, check the server address and access settings.')
  })

  it('phone refused by its server: "Pair again" opens the connect sheet with the address it had', () => {
    mocks.MOBILE = true
    mocks.sync = sync('auth', { auth: true, pending: true, lastError: { status: 401, code: 'auth' } })
    render()
    expect(text()).toBe('Your server no longer accepts this phone. Your changes are kept here.')
    expect(label()).toBe('Pair again')
    act(() => button().click())
    const sheet = openedConnect()
    expect(sheet.dataset.url).toBe(BASE)
    expect(sheet.dataset.again).toBe('true')
  })

  it('a phone an earlier version unpaired has no address left: pairing asks for it', () => {
    mocks.MOBILE = true
    mocks.sync = sync('auth', { auth: true, pending: true, server: null, lastError: { status: 0, code: 'not-paired' } })
    render()
    expect(text()).toBe('This phone is no longer paired with your server. Your changes are kept here.')
    act(() => button().click())
    expect(openedConnect().dataset.url).toBe('')
  })

  it('browser refused mid-session: "Sign in" is the passkey, right there', async () => {
    mocks.sync = sync('auth', { auth: true, pending: true, lastError: { status: 401, code: 'auth' } })
    render()
    expect(text()).toBe('Your server no longer accepts this browser. Your changes are kept here.')
    expect(label()).toBe('Sign in')
    await act(async () => { button().click() })
    expect(mocks.passkeyLogin).toHaveBeenCalledTimes(1)
  })

  it('on the sign-in screen after the server ended the session, it says the changes are still here', () => {
    mocks.user = null
    mocks.sync = sync('auth', { auth: true, lastError: { status: 401, code: 'auth' } })
    render()
    expect(text()).toBe('Your server no longer accepts this browser. Your changes are kept here.')
  })
})

describe('no server at all', () => {
  // #454, #369: local use on a phone is a choice, so no bar for it. Settings still names it and
  // offers Connect (the line); only a server the phone was paired with can be missing.
  it('a phone kept local shows no bar at all, only the Settings line says it', () => {
    mocks.MOBILE = true
    mocks.user = null
    mocks.guest = true
    mocks.sync = sync('local', { server: null })
    render()
    expect(bar()).toBeNull()
    expect(conn()).toBe('')
    const view = connectionView(sync('local', { server: null }), { mobile: true })
    expect(view.banner).toBeNull()
    expect(view.line).toBe('On this phone only, not connected to a server')
    expect(view.action).toBe('connect')
  })

  it('a paired phone whose server cannot be reached still hears it', () => {
    mocks.MOBILE = true
    mocks.sync = sync('offline', { pending: true })
    outlast()
    expect(text()).toBe('Your server can’t be reached. Your changes are saved on this device and sync once it answers again.')
  })

  it('a guest in a browser: "Sign in" leads to Settings, where signing in and creating a profile are', () => {
    mocks.user = null
    mocks.guest = true
    mocks.sync = sync('local')
    render()
    expect(text()).toBe('Guest mode: your data lives only in this browser.')
    act(() => button().click())
    expect(mocks.navs).toEqual(['/settings/account'])
    expect(mocks.passkeyLogin).not.toHaveBeenCalled()
  })

  it('a browser without passkeys still hears it, with nothing to press', () => {
    mocks.user = null
    mocks.guest = true
    mocks.webauthn = false
    mocks.sync = sync('local')
    render()
    expect(text()).toBe('Guest mode: your data lives only in this browser.')
    expect(button()).toBeNull()
  })

  it('the sign-in screen of a browser nobody signed in on is left alone', () => {
    mocks.user = null
    mocks.sync = sync('local')
    render()
    expect(bar()).toBeNull()
  })
})

// #454: a device kept local on purpose read "not connected to a server" on every screen, for good.
// The quiet line has an × that hides it; a problem with a server never gets one.
describe('hiding the no-server line', () => {
  const close = () => host.querySelector('.conn-x')

  it('a phone kept local never shows the line, so there is nothing to close (#454)', () => {
    mocks.MOBILE = true
    mocks.user = null
    mocks.guest = true
    mocks.sync = sync('local', { server: null })
    render()
    expect(bar()).toBeNull()
    expect(conn()).toBe('')
  })

  it('a guest in a browser: the × hides the line, and Settings is not opened by it', () => {
    mocks.user = null
    mocks.guest = true
    mocks.sync = sync('local')
    render()
    act(() => close().click())
    expect(mocks.navs).toEqual([])
    render()
    expect(bar()).toBeNull()
  })

  it('a profile without the key still shows the line', () => {
    Object.assign(mocks, { user: null, guest: true, sync: sync('local'), S: {} })
    render()
    expect(bar()).not.toBeNull()
  })

  it('hidden, a problem with a server still shows, and has no × of its own', () => {
    mocks.S = { connLocal: false }
    for (const [st, extra] of [['offline', { pending: true }], ['error', { pending: true, lastError: { status: 502 } }], ['auth', {}], ['held', {}]]) {
      mocks.sync = sync(st, extra)
      outlast()
      expect(bar(), st).not.toBeNull()
      expect(close(), st).toBeNull()
    }
  })
})

// Review of 771184c9: while a sign-in's question held sync, the screens said nothing at all.
describe('a sign-in waiting for its question', () => {
  it('says nothing syncs until it is answered, and the tap runs Sync now, which asks it', () => {
    mocks.sync = sync('held')
    render()
    expect(text()).toBe('Nothing syncs until you say whether this device’s workouts go into your profile. Tap to answer.')
    expect(connectionView(sync('held')).line).toBe('Waiting for your answer about this device’s workouts')
    act(() => { button().click() })
    expect(mocks.syncNow).toHaveBeenCalled()
  })
})

describe('where it never shows', () => {
  it('the public demo, which has no server by design', () => {
    mocks.DEMO = true
    mocks.user = null
    mocks.guest = true
    mocks.sync = sync('local')
    render()
    expect(bar()).toBeNull()
  })

  it('the phone\'s first-launch choice', () => {
    mocks.MOBILE = true
    mocks.user = null
    mocks.onboarding = true
    mocks.sync = sync('local', { server: null })
    render()
    expect(bar()).toBeNull()
  })
})

describe('a change waiting while the server is reachable', () => {
  it('is shown once it has waited longer than the grace period', () => {
    mocks.sync = sync('pending', { pending: true })
    outlast()
    expect(text()).toBe('Not synced yet. Tap to retry.')
    expect(label()).toBeNull()   // the sentence already says "tap to retry"
  })
})

// Settings → "Show connection status" (#369, #330): off hides the bar in every state; a problem
// then shows as a dot (connTrouble), and a device with no server never gets one.
describe('with the connection status switched off', () => {
  it('hides the bar whatever it would say, and gives the page its height back', () => {
    for (const [st, extra, who] of [
      ['offline', { pending: true }, {}], ['error', { pending: true, lastError: { status: 502 } }, {}], ['auth', {}, {}], ['held', {}, {}],
      ['local', {}, { user: null, guest: true }],
    ]) {
      Object.assign(mocks, { MOBILE: false, user: { id: 'u1', name: 'andi' }, guest: false }, who, { sync: sync(st, extra), S: { connStatus: true } })
      outlast()
      expect(bar(), st).not.toBeNull()
      expect(conn(), st).not.toBe('')
      mocks.S = { connStatus: false }
      outlast()
      expect(bar(), st).toBeNull()
      expect(conn(), st).toBe('')
    }
  })

  it('an older profile without the setting still shows it', () => {
    mocks.S = {}
    mocks.sync = sync('offline', { pending: true })
    outlast()
    expect(bar()).not.toBeNull()
    expect(mocks.connTrouble).toBe(false)
  })

  it('a dot for offline, an error, a refusal and an open sign-in question', () => {
    mocks.S = { connStatus: false }
    for (const st of ['offline', 'error', 'auth', 'held']) {
      mocks.sync = sync(st, st === 'error' ? { lastError: { status: 500 } } : {})
      outlast()
      expect(mocks.connTrouble, st).toBe(true)
    }
    mocks.sync = sync('ok')
    outlast()
    expect(mocks.connTrouble).toBe(false)
  })

  it('the refusal and the open question get their dot at once', () => {
    mocks.S = { connStatus: false }
    for (const st of ['auth', 'held']) {
      mocks.sync = sync(st)
      render()
      expect(mocks.connTrouble, st).toBe(true)
    }
  })

  it('never for a phone kept local or a guest: no server is a choice, not a fault', () => {
    mocks.S = { connStatus: false }
    Object.assign(mocks, { MOBILE: true, user: null, guest: true, sync: sync('local', { server: null }) })
    outlast()
    expect(mocks.connTrouble).toBe(false)
    Object.assign(mocks, { MOBILE: false, user: null, guest: true, sync: sync('local') })
    outlast()
    expect(mocks.connTrouble).toBe(false)
  })

  it('no dot while the bar is on: it already says so', () => {
    mocks.S = { connStatus: true }
    mocks.sync = sync('offline', { pending: true })
    outlast()
    expect(bar()).not.toBeNull()
    expect(mocks.connTrouble).toBe(false)
  })
})
