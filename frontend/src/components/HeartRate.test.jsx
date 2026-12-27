// @vitest-environment happy-dom
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { useStore } from '../store/useStore.js'
import HeartRateSection from './HeartRate.jsx'
import { api } from '../lib/api.js'
import { menuSheet, confirmSheet } from '../sheets.jsx'
vi.mock('../sheets.jsx', () => ({ menuSheet: vi.fn(), confirmSheet: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(), IS_APPLE: false }))
vi.mock('../lib/i18n.js', () => ({ t: (s, ...args) => s.replace(/\{(\d+)\}/g, (_, i) => args[i]) }))
const w = { id: 'w1', d: '2026-10-22', start: 1000, end: 10000 }
let root, host
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useStore.setState({ user: { id: 'alice' } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  api.mockReset()
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const data = { hasStoredData: true, samples: [{ at: 2000, bpm: 100 }, { at: 4000, bpm: 120 }], summary: { count: 2, min: 100, max: 120, sampleMean: 110 } }
const mount = () => act(async () => { root.render(<HeartRateSection w={w} />) })
const menu = () => {
  act(() => host.querySelector('.heart-head button').click())
  return menuSheet.mock.calls.at(-1)[0].sections[0].items.filter(Boolean)
}
it('lists synced sessions by time and duration, links on selection and offers undo', async () => {
  const option = { id: 'evening', start: w.start, end: w.start + 75 * 60000 }
  const unlinked = { options: [option], samples: [] }
  let record = unlinked
  api.mockImplementation(async (_, opts) => {
    if (opts?.method !== 'POST') return record
    const body = JSON.parse(opts.body)
    record = body.session_id ? { ...data, window: option, manualLinkId: 'v1' } : unlinked
    return { ok: true }
  })
  await mount()
  const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text))
  expect(host.textContent).toContain('Synced Apple workouts')
  await act(async () => button('75 min').click())
  expect(api).toHaveBeenCalledWith('/api/heart-rate/link?workout_id=w1', { method: 'POST', body: '{"session_id":"evening"}' })
  expect(host.textContent).toContain('Apple workout linked')
  expect(menu().map(item => item.label)).toEqual(['Refresh heart rate', 'Export heart rate', 'Undo link'])
  await act(async () => menu().at(-1).onClick())
  expect(api).toHaveBeenCalledWith('/api/heart-rate/link?workout_id=w1', { method: 'POST', body: '{"unlink_id":"v1"}' })
  expect(button('75 min')).toBeDefined()
})
it('shows sample summary and graph, then requires confirmation before deleting', async () => {
  api.mockImplementation(async (path, opts) => path.includes('/connection') ? { connected: true } : opts?.method === 'DELETE' ? { ok: true } : data)
  await mount()
  expect(host.textContent).toContain('110')
  expect(host.querySelector('svg[role="img"]')).not.toBeNull()
  act(() => menu().find(item => item.label === 'Delete heart rate').onClick())
  expect(api.mock.calls.some(([, opts]) => opts?.method === 'DELETE')).toBe(false)
  await act(async () => confirmSheet.mock.calls.at(-1)[0].onConfirm())
  expect(api.mock.calls.some(([path, opts]) => path.endsWith('workout?workout_id=w1') && opts?.method === 'DELETE')).toBe(true)
})
it('does not read health data or expose controls for a guest', async () => {
  useStore.setState({ user: null })
  await mount()
  expect(api).not.toHaveBeenCalled()
  expect(host.textContent).toBe('')
})
it('draws the Apple window without per-workout sync controls or credential requests', async () => {
  api.mockImplementation(async path => path.includes('/connection') ? { connected: true } : { ...data, window: { start: 1000, end: 10000 } })
  await act(async () => root.render(<HeartRateSection w={{ id: 'w1', d: '2026-10-22' }} />))
  const sync = [...host.querySelectorAll('button')].find(b => b.textContent === 'Sync heart rate on iPhone')
  expect(sync).toBeUndefined()
  expect(host.textContent).not.toContain('Set up Apple Health sync')
  expect(api.mock.calls.some(([path]) => path.includes('/connection'))).toBe(false)
  expect(host.querySelector('svg').innerHTML).not.toContain('NaN')
})
it('shows an actionable error when workout is not on the server', async () => {
  api.mockRejectedValue(Object.assign(new Error('missing'), { status: 404 }))
  await mount()
  expect(host.querySelector('[role="alert"]').textContent).toContain('Sync this workout')
})
it('shows the time-weighted average and the range from the server', async () => {
  api.mockResolvedValue({ ...data, metrics: { observed_time_mean_bpm: 105.46, sample_mean_bpm: 111.2, min_bpm: 99, max_bpm: 132 } })
  await mount()
  expect(host.textContent).toContain('105.5Average · bpm')
  expect(host.textContent).toContain('99–132Heart rate range · bpm')
})
it('shows unknown metrics as unavailable rather than zero', async () => {
  api.mockResolvedValue({ ...data, metrics: { observed_time_mean_bpm: null } })
  await mount()
  expect(host.textContent).toContain('–')
  expect(host.textContent).not.toContain('NaN')
  expect(host.textContent).not.toContain('null')
})
it('filters logged-set markers to valid timestamps inside the chart window', async () => {
  api.mockResolvedValue({ ...data, window: { start: 1000, end: 10000 }, metrics: { logged_set_events: [
    { at: new Date(500).toISOString() }, { at: new Date(1000).toISOString() },
    { at: new Date(5000).toISOString() }, { at: new Date(10000).toISOString() },
    { at: new Date(11000).toISOString() }, { at: 'invalid' },
  ] } })
  await mount()
  const marks = [...host.querySelectorAll('[data-set-event]')]
  expect(marks).toHaveLength(3)
  expect(marks[0].getAttribute('x1')).toBe('36')
  expect(marks[2].getAttribute('x1')).toBe('346')
  expect(marks.every(mark => Number.isFinite(Number(mark.getAttribute('x1'))))).toBe(true)
})
it('does not substitute sample mean when observed time mean is unavailable', async () => {
  api.mockResolvedValue({ ...data, metrics: { observed_time_mean_bpm: null, sample_mean_bpm: 110 } })
  await mount()
  expect(host.textContent).toContain('–Average · bpm')
  expect(host.textContent).not.toContain('110Average')
})
