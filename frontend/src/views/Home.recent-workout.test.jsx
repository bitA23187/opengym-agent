// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { dayWorkoutsSheet, workoutDetailSheet } from '../sheets.jsx'
import { fmtDateRange, isoOf, todayISO } from '../lib/format.js'
import { PLAN_VIEW_KEY } from '../lib/plan-view.js'
import { nutritionToday } from '../lib/nutrition.js'
import Home from './Home.jsx'

const { nav } = vi.hoisted(() => ({ nav: vi.fn() }))
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(),
  calendarSheet: vi.fn(), bwDeltaColor: () => '', workoutDetailSheet: vi.fn(), dayWorkoutsSheet: vi.fn(),
}))

const routines = [
  { id: 'push', name: 'Push', ex: [{ id: '0025' }] },
  { id: 'pull', name: 'Pull', ex: [{ id: '0026' }] },
]

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  workoutDetailSheet.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const daysFromToday = n => {
  const day = new Date(todayISO() + 'T12:00:00')
  day.setDate(day.getDate() + n)
  return isoOf(day)
}
// The date as Home prints it: the year shows only when it is not this one.
const shown = iso => fmtDateRange(iso, iso, true, new Date())

const mount = (over = {}) => {
  useStore.setState(s => ({
    S: { ...s.S, routines, week: {}, dayPlan: {}, workouts: [], active: null, queue: null, ...over },
    user: null,
  }))
  act(() => root.render(<Home />))
}

const card = () => host.querySelector('.recent-workout')
const next = () => card().querySelector('.recent-workout-next')?.textContent

describe('Home — most recent workout', () => {
  it('uses training date and time even when an older workout was saved later', () => {
    const latest = {
      id: 'w', d: todayISO(), start: 2000, name: 'Push', pluginSavedAt: 3000,
      entries: [{ id: '0025', sets: [{ done: true }, { done: true }, { done: false }] }],
    }
    const earlier = { ...latest, id: 'early', start: 1000, name: 'Earlier workout' }
    const backfill = { ...latest, id: 'old', d: daysFromToday(-1), name: 'Backfill', pluginSavedAt: 4000 }
    mount({ workouts: [latest, earlier, backfill] })
    expect(host.querySelector('.home-activity')).toBeNull()
    expect(host.querySelector('.card')).toBe(card())
    expect(card().querySelector('.recent-workout-name').textContent).toBe('Today · Push')
    expect(card().querySelector('.recent-workout-summary').textContent).toBe('1 exercise · 2 sets')
    act(() => card().querySelector('.recent-workout-open').click())
    expect(workoutDetailSheet).toHaveBeenCalledWith(latest)
  })

  const sets = n => Array.from({ length: n }, () => ({ w: 80, r: 8, done: true }))
  const push = days => ({ id: 'w1', d: daysFromToday(days), start: 1, name: 'Push', entries: [{ id: 'bench', tg: 'chest', sm: [], sets: sets(4) }] })
  const pull = days => ({ id: 'w2', d: daysFromToday(days), start: 2, name: 'Pull', entries: [{ id: 'row', tg: 'lats', sm: [], sets: sets(10) }] })
  const cells = id => [...card().querySelectorAll(`[data-week-group="${id}"]`)]
  const days = () => [...card().querySelectorAll('.training-day')]

  it('shows which body parts each of the last seven days trained and opens Plan’s Recent view', () => {
    mount({ workouts: [push(-3), pull(0)] })
    const levels = id => cells(id).map(cell => Number(cell.className.match(/l(\d)/)[1]))
    const since = [...card().querySelectorAll('.training-week-part')].map((part, i) =>
      part.textContent + ': ' + card().querySelectorAll('.training-week-since')[i].textContent)
    expect(levels('chest')).toEqual([0, 0, 0, 2, 0, 0, 0])
    expect(levels('back')).toEqual([0, 0, 0, 0, 0, 0, 4])
    expect(since).toContain('Chest: 3 days ago')
    expect(since).toContain('Quads: Not trained')
    expect(card().querySelector('.card-head').textContent).toContain('2 workouts')

    act(() => card().querySelector('.card-head button').click())
    expect(nav).toHaveBeenCalledWith('/plan')
    expect(localStorage.getItem(PLAN_VIEW_KEY)).toBe('recent')
    localStorage.removeItem(PLAN_VIEW_KEY)
  })

  it('opens the workouts of a day from its column', () => {
    const first = push(-3), second = { ...pull(-3), id: 'w3' }
    mount({ workouts: [first, second] })
    expect(days().map(day => day.disabled)).toEqual([true, true, true, false, true, true, true])
    expect(days()[3].getAttribute('aria-label')).toMatch(/ · Push · Pull$/)
    act(() => days()[3].click())
    expect(dayWorkoutsSheet).toHaveBeenCalledWith(daysFromToday(-3), [first, second])
  })

  it('outlines the parts suggested for today, in today’s column only', () => {
    mount({ workouts: [push(-6), pull(0)] })
    const marked = id => cells(id).map(cell => cell.classList.contains('is-suggested'))
    expect(marked('chest')).toEqual([false, false, false, false, false, false, true])
    expect(marked('back')).toEqual(Array(7).fill(false))
    expect(days()[6].getAttribute('aria-label')).toContain('Suggested today: Chest')
    expect(card().querySelector('.training-week-key').textContent).toBe('Suggested today')

    mount({ workouts: [pull(0)] })
    expect(card().querySelector('.is-suggested')).toBeNull()
  })

  it('keeps the previous workout on a rest day without attributing an unmarked record', () => {
    mount({ workouts: [{ id: 'w', d: daysFromToday(-1), name: 'Climbing', source: 'agent', entries: [{ id: 'climb', sets: [] }] }] })
    expect(card().querySelector('.recent-workout-name').textContent).toBe('yesterday · Climbing')
    expect(card().querySelector('.recent-workout-summary').textContent).toBe('1 exercise')
    expect(next()).toBeUndefined()
  })

  it('shows the next planned workout and no detail action when history is empty', () => {
    const upcoming = daysFromToday(9)
    mount({ dayPlan: { [upcoming]: 'pull' } })
    expect(card().textContent).toContain('No workouts yet')
    expect(card().querySelector('button')).toBeNull()
    expect(next()).toBe('Next session: ' + shown(upcoming) + ', Pull')
  })

  it('shows only the still-pending routine on a combined training day', () => {
    mount({
      workouts: [{ id: 'w', d: todayISO(), routineId: 'push', name: 'Push', entries: [] }],
      week: { [new Date().getDay()]: ['push', 'pull'] },
    })
    expect(next()).toBe('Next session: Today, Pull')
  })

  it('looks past a finished day to the next scheduled workout', () => {
    const tomorrow = daysFromToday(1)
    mount({
      workouts: [{ id: 'w', d: todayISO(), routineId: 'push', name: 'Push', entries: [] }],
      week: { [new Date().getDay()]: ['push'] },
      dayPlan: { [tomorrow]: 'pull' },
    })
    expect(next()).toBe('Next session: ' + shown(tomorrow) + ', Pull')
  })

  it('looks past rest overrides on a recurring training day', () => {
    const weekday = (new Date().getDay() + 1) % 7
    mount({
      week: { [weekday]: ['push'] },
      dayPlan: { [daysFromToday(1)]: 'rest', [daysFromToday(8)]: 'rest', [daysFromToday(16)]: 'pull' },
    })
    expect(next()).toBe('Next session: ' + shown(daysFromToday(15)) + ', Push')
  })

  it('places Today’s nutrition first on web when logged and sinks it to the bottom when empty', () => {
    mount({ nutritionEntries: {} })
    const cardsWhenEmpty = [...host.querySelectorAll('.card')]
    expect(cardsWhenEmpty[0].classList.contains('recent-workout')).toBe(true)
    expect(cardsWhenEmpty.at(-1).classList.contains('nutrition-today-card')).toBe(true)

    mount({
      nutritionEntries: {
        m1: { date: nutritionToday(), meal: 'Lunch', calories: 650, protein: 40, carbs: 70, fat: 20, alcohol: 0, _ts: 1 },
      },
    })
    const cardsWhenLogged = [...host.querySelectorAll('.card')]
    expect(host.querySelector('.home-activity')).toBeNull()
    expect(cardsWhenLogged[0].classList.contains('nutrition-today-card')).toBe(true)
    expect(cardsWhenLogged[1].classList.contains('recent-workout')).toBe(true)
  })
})
