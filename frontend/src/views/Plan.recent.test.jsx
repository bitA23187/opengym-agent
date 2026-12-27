// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { isoOf, todayISO } from '../lib/format.js'
import Plan, { PLAN_VIEW_KEY } from './Plan.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(),
  planHasRoutines: () => false, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(),
}))

let host, root, original
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.removeItem(PLAN_VIEW_KEY)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  original = useStore.getState().S
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  localStorage.removeItem(PLAN_VIEW_KEY)
  useStore.setState({ S: original })
})

const daysAgo = n => {
  const d = new Date(todayISO() + 'T12:00:00')
  d.setDate(d.getDate() - n)
  return isoOf(d)
}

describe('Plan — Recent training tab', () => {
  it('defaults to Recent when routines are empty and workouts exist, showing candidates, 7d volume, and gaps', () => {
    const chestDay = daysAgo(5)
    const backDay = daysAgo(1)
    useStore.setState({
      S: {
        ...original,
        routines: [],
        workouts: [
          {
            id: 'w1', d: chestDay, start: Date.parse(chestDay + 'T12:00:00Z'), name: 'Push',
            entries: [{ id: 'bench', tg: 'chest', sm: ['triceps'], sets: Array.from({ length: 6 }, () => ({ w: 80, r: 8, done: true })) }],
          },
          {
            id: 'w2', d: backDay, start: Date.parse(backDay + 'T12:00:00Z'), name: 'Pull',
            entries: [{ id: 'row', tg: 'lats', sm: ['biceps'], sets: Array.from({ length: 8 }, () => ({ w: 70, r: 10, done: true })) }],
          },
        ],
      },
    })
    act(() => root.render(<Plan />))

    const recentBtn = [...host.querySelectorAll('.plan-views button')].find(b => b.textContent === 'Recent')
    expect(recentBtn.className).toContain('on')
    expect(host.querySelector('.plan-recent-candidates').textContent).toContain('Chest')
    expect(host.querySelector('[data-candidate="back"]')).toBeNull()
    const row = id => [...host.querySelector(`[data-group="${id}"]`).cells].map(cell => cell.textContent).filter(Boolean)
    expect(row('back')).toEqual(['Lats & back', '8 sets', 'Yesterday'])
    expect(row('chest')).toEqual(['Chest', '6 sets', '5 days ago'])
    expect(row('quads')).toEqual(['Quads', 'Not trained'])
    // Trained groups come first, by volume.
    expect(host.querySelector('.plan-groups tr').dataset.group).toBe('back')
  })

  it('switches to Recent from Schedule and remembers the choice', () => {
    useStore.setState({
      S: {
        ...original,
        routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025' }] }],
        workouts: [],
      },
    })
    act(() => root.render(<Plan />))
    const seg = label => [...host.querySelectorAll('.plan-views button')].find(b => b.textContent === label)
    expect(seg('Schedule').className).toContain('on')

    act(() => seg('Recent').click())
    expect(seg('Recent').className).toContain('on')
    expect(localStorage.getItem(PLAN_VIEW_KEY)).toBe('recent')
    expect(host.querySelector('.plan-recent-empty')).not.toBeNull()
  })
})
