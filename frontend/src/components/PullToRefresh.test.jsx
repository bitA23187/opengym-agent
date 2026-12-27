// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PullToRefresh from './PullToRefresh.jsx'

let host, root
beforeEach(() => {
  vi.useFakeTimers()
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true })
  document.body.style.position = ''
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const touchEvent = (type, x, y) => {
  const ev = new Event(type, { bubbles: true, cancelable: true })
  ev.touches = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }]
  return ev
}

describe('PullToRefresh', () => {
  it('shows progressive circle while pulling and triggers onRefresh past threshold', async () => {
    let finish
    const onRefresh = vi.fn(() => new Promise(res => { finish = res }))
    act(() => root.render(<PullToRefresh onRefresh={onRefresh}><div>Body</div></PullToRefresh>))
    const ptr = host.querySelector('.ptr')
    const slot = () => host.querySelector('.ptr-slot')

    act(() => ptr.dispatchEvent(touchEvent('touchstart', 100, 100)))
    act(() => ptr.dispatchEvent(touchEvent('touchmove', 100, 140)))
    expect(parseFloat(slot().style.height)).toBeGreaterThan(0)
    expect(slot().classList.contains('is-armed')).toBe(false)

    act(() => ptr.dispatchEvent(touchEvent('touchmove', 100, 290)))
    expect(slot().classList.contains('is-armed')).toBe(true)

    act(() => ptr.dispatchEvent(touchEvent('touchend', 100, 290)))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(ptr.classList.contains('is-refreshing')).toBe(true)

    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(400) })
    expect(ptr.classList.contains('is-refreshing')).toBe(false)
    expect(parseFloat(slot().style.height)).toBe(0)
  })

  it('does not trigger when released below threshold or when page is scrolled', () => {
    const onRefresh = vi.fn()
    act(() => root.render(<PullToRefresh onRefresh={onRefresh}><div>Body</div></PullToRefresh>))
    const ptr = host.querySelector('.ptr')

    act(() => ptr.dispatchEvent(touchEvent('touchstart', 100, 100)))
    act(() => ptr.dispatchEvent(touchEvent('touchmove', 100, 130)))
    act(() => ptr.dispatchEvent(touchEvent('touchend', 100, 130)))
    expect(onRefresh).not.toHaveBeenCalled()

    window.scrollY = 120
    act(() => ptr.dispatchEvent(touchEvent('touchstart', 100, 100)))
    act(() => ptr.dispatchEvent(touchEvent('touchmove', 100, 320)))
    act(() => ptr.dispatchEvent(touchEvent('touchend', 100, 320)))
    expect(onRefresh).not.toHaveBeenCalled()
  })
})
