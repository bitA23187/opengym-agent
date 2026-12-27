// @vitest-environment happy-dom
// Android Home hides the status bar while it rests at its top. A sheet pins the page with scrollY 0,
// which is not the top, and leaving Home always brings the bar back.
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { setStatusBarVisible } from './system-bars.js'
import { useImmersiveTop } from './use-immersive-top.js'

vi.mock('./system-bars.js', () => ({ setStatusBarVisible: vi.fn() }))

const Page = ({ on }) => { useImmersiveTop(on); return null }
const immersive = () => document.documentElement.hasAttribute('data-immersive')
const calls = () => setStatusBarVisible.mock.calls.map(([visible]) => visible)
const scrollTo = y => { window.scrollY = y; window.dispatchEvent(new Event('scroll')) }

let root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  setStatusBarVisible.mockClear()
  window.scrollY = 0
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.style.position = ''
})

it('hides the bar at the top and shows it once the page has moved', () => {
  act(() => root.render(<Page on />))
  expect([immersive(), calls()]).toEqual([true, [false]])
  scrollTo(12)
  expect(immersive()).toBe(true)
  scrollTo(13)
  expect([immersive(), calls()]).toEqual([false, [false, true]])
  scrollTo(6)
  expect(immersive()).toBe(false)
  scrollTo(0)
  expect([immersive(), calls()]).toEqual([true, [false, true, false]])
})

it('stays as it is while a sheet pins the page', () => {
  act(() => root.render(<Page on />))
  scrollTo(300)
  document.body.style.position = 'fixed'
  scrollTo(0)
  expect(immersive()).toBe(false)
})

it('brings the bar back on leaving, and does nothing where it is off', () => {
  act(() => root.render(<Page on={false} />))
  expect([immersive(), calls()]).toEqual([false, []])
  act(() => root.render(<Page on />))
  act(() => root.render(null))
  expect([immersive(), calls()]).toEqual([false, [false, true]])
})
