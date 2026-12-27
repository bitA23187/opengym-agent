// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import { useStore } from '../store/useStore.js'
import { nutritionToday } from '../lib/nutrition.js'
import Home from './Home.jsx'

vi.hoisted(() => vi.stubEnv('VITE_MOBILE', '1'))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  useStore.setState(s => ({
    S: { ...s.S, workouts: [], nutritionEntries: {} },
    user: null,
  }))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

it.each(['android', 'ios', 'web'])('puts the heatmap behind the greeting only on Android (%s)', async platform => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform)
  useStore.setState(s => ({
    S: { ...s.S, nutritionEntries: { lunch: { date: nutritionToday(), meal: 'Lunch', calories: 650, _ts: 1 } } },
  }))
  await act(async () => {
    root.render(<MemoryRouter><Home /></MemoryRouter>)
    await vi.dynamicImportSettled()
  })
  const activity = host.querySelector('.home-activity')
  expect(host.querySelector('.card').classList.contains('nutrition-today-card')).toBe(true)
  if (platform === 'android') {
    expect(activity.getAttribute('aria-hidden')).toBe('true')
    expect(activity.querySelectorAll('.hm-compact .hm-col')).toHaveLength(40)
    expect(activity.querySelector('button, [role="button"], .hm-months')).toBeNull()
    expect(host.querySelector('.home-greeting').getAttribute('aria-label')).toBe('Settings')
    expect(host.querySelector('.iconbtn')).toBeNull()
  } else {
    expect(activity).toBeNull()
    expect(host.querySelector('.hdr .iconbtn').getAttribute('aria-label')).toBe('Settings')
  }
})
