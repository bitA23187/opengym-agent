import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { vibrate } from '../lib/sound.js'

const MAX_PULL = 84
const THRESHOLD = 52
const REFRESH_HOLD = 52
const MIN_SPIN_MS = 350
const RING_R = 10
const RING_C = 2 * Math.PI * RING_R

const damp = dy => MAX_PULL * (1 - Math.exp(-Math.max(0, dy) / 140))

export default function PullToRefresh({ onRefresh, children, className = '' }) {
  const hostRef = useRef(null)
  const onRefreshRef = useRef(onRefresh)
  onRefreshRef.current = onRefresh

  const [pull, setPull] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const stateRef = useRef({
    active: false,
    locked: false,
    startX: 0,
    startY: 0,
    pull: 0,
    armed: false,
    refreshing: false,
  })

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    let alive = true

    const canStart = () =>
      !stateRef.current.refreshing &&
      window.scrollY <= 0 &&
      document.body.style.position !== 'fixed'

    const reset = () => {
      stateRef.current.active = false
      stateRef.current.locked = false
      stateRef.current.pull = 0
      stateRef.current.armed = false
      if (!alive) return
      setDragging(false)
      setPull(0)
    }

    const onTouchStart = e => {
      if (e.touches.length !== 1 || !canStart()) return
      const touch = e.touches[0]
      stateRef.current.active = true
      stateRef.current.locked = false
      stateRef.current.startX = touch.clientX
      stateRef.current.startY = touch.clientY
      stateRef.current.pull = 0
      stateRef.current.armed = false
    }

    const onTouchMove = e => {
      const st = stateRef.current
      if (!st.active || e.touches.length !== 1) return
      const touch = e.touches[0]
      const dx = touch.clientX - st.startX
      const dy = touch.clientY - st.startY

      if (!st.locked) {
        if (window.scrollY > 0 || dy <= 0) { st.active = false; return }
        if (dy < 8 && Math.abs(dx) < 8) return
        if (Math.abs(dx) * 1.4 >= dy) { st.active = false; return }
        st.locked = true
        setDragging(true)
      }

      if (dy <= 0) {
        st.pull = 0
        st.armed = false
        setPull(0)
        return
      }

      if (e.cancelable) e.preventDefault()
      const next = damp(dy)
      const nowArmed = next >= THRESHOLD
      if (nowArmed && !st.armed) vibrate(10)
      st.armed = nowArmed
      st.pull = next
      setPull(next)
    }

    const onTouchEnd = () => {
      const st = stateRef.current
      if (!st.active) return
      const shouldRefresh = st.locked && st.pull >= THRESHOLD && typeof onRefreshRef.current === 'function'
      st.active = false
      st.locked = false
      st.armed = false
      setDragging(false)

      if (!shouldRefresh) {
        st.pull = 0
        setPull(0)
        return
      }

      st.refreshing = true
      st.pull = REFRESH_HOLD
      setRefreshing(true)
      setPull(REFRESH_HOLD)
      const startedAt = Date.now()
      let task
      try { task = Promise.resolve(onRefreshRef.current?.()) } catch { task = Promise.resolve() }
      task
        .catch(() => {})
        .finally(() => {
          const wait = Math.max(0, MIN_SPIN_MS - (Date.now() - startedAt))
          setTimeout(() => {
            if (!alive) return
            st.refreshing = false
            st.pull = 0
            setRefreshing(false)
            setPull(0)
          }, wait)
        })
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', reset, { passive: true })
    return () => {
      alive = false
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', reset)
    }
  }, [])

  const progress = Math.max(0, Math.min(1, pull / THRESHOLD))
  const armed = !refreshing && pull >= THRESHOLD
  const visible = refreshing || pull > 2
  const dashOffset = refreshing
    ? RING_C * 0.25
    : RING_C * (1 - (0.12 + progress * 0.72))
  const rotation = refreshing ? 0 : Math.round(progress * 210)

  return (
    <div ref={hostRef} className={'ptr' + (dragging ? ' is-dragging' : '') + (refreshing ? ' is-refreshing' : '') + (className ? ' ' + className : '')}>
      <div
        className={'ptr-slot' + (visible ? ' is-visible' : '') + (armed ? ' is-armed' : '')}
        style={{ height: Math.round(pull) }}
        aria-live="polite"
        aria-label={refreshing ? t('Refreshing') : undefined}
      >
        <div
          className="ptr-badge"
          style={{
            opacity: refreshing ? 1 : Math.min(1, progress * 1.25),
            transform: `scale(${refreshing ? 1 : armed ? 1.06 : 0.72 + progress * 0.28})`,
          }}
        >
          <svg className="ptr-ring" viewBox="0 0 28 28" aria-hidden="true">
            <circle className="ptr-track" cx="14" cy="14" r={RING_R} />
            <circle
              className="ptr-arc"
              cx="14"
              cy="14"
              r={RING_R}
              strokeDasharray={RING_C}
              strokeDashoffset={dashOffset}
              style={refreshing ? undefined : { transform: `rotate(${rotation - 90}deg)`, transformOrigin: '14px 14px' }}
            />
          </svg>
        </div>
      </div>
      {children}
    </div>
  )
}
