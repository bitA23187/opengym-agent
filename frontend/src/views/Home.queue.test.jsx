// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { startFlow } from '../sheets.jsx'
import { todayISO, isoOf, fmtDate } from '../lib/format.js'
import Home from './Home.jsx'
import Workout from './Workout.jsx'
import { setLang } from '../lib/i18n.js'

vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', workoutDetailSheet: vi.fn(), dayWorkoutsSheet: vi.fn(),
}))

const routines = [
  { id: 'd1', name: 'US W1 D1', emoji: null, ex: [{ id: '0025' }] },
  { id: 'd2', name: 'US W1 D2', emoji: null, ex: [{ id: '0025' }] },
  { id: 'd3', name: 'US W1 D3', emoji: null, ex: [{ id: '0025' }] },
  { id: 'own', name: 'Core', emoji: null, ex: [{ id: '0025' }] },
]
// Home reads the clock, so the queue is pinned relative to the real today: applied three days
// ago, active since the day before yesterday, its logged session on a day that is not today.
const SINCE = Date.now() - 3 * 86400000
const daysFromToday = n => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const queue = (over = {}) => ({ ids: ['d1', 'd2', 'd3'], since: SINCE, startsOn: daysFromToday(-2), label: 'US W1', ...over })
const logged = id => {
  const start = SINCE + 3600000
  return { id: 'w-' + id, d: isoOf(new Date(start)), start, end: start + 3600000, routineIds: [id], routineId: id, name: routines.find(r => r.id === id).name, entries: [] }
}

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  startFlow.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const setS = (over = {}) => useStore.setState(s => ({
  S: { ...s.S, routines, week: {}, dayPlan: {}, workouts: [], active: null, queue: queue(), rotation: null, scheduleMode: null, ...over }, user: null,
}))
const mount = () => act(() => root.render(<><Home /><Workout /></>))
const chips = () => [...host.querySelectorAll('.queue .chip')]
const chipTexts = () => chips().map(c => c.textContent)
const status = () => host.querySelector('.queue .queue-status')?.textContent
const next = () => host.querySelector('.recent-workout-next')?.textContent

describe('Rotation progress on the workout chooser and next session on Home', () => {
  it('shows one chip per session in the chooser and only the next session on Home', () => {
    setS()
    mount()
    expect(host.querySelector('.recent-workout .queue')).toBeNull()
    expect(host.querySelector('.queue .row .small').textContent).toBe('US W1')
    expect(chipTexts()).toEqual(['US W1 D1Up next', 'US W1 D2Later', 'US W1 D3Later'])
    expect(chips()[0].className).toBe('chip on')
    expect(status()).toBe('Next: US W1 D1, today')
    expect(next()).toBe('Next: US W1 D1')
  })

  it('keeps "Up next" in sentence case, as Plan says it, though .chip capitalizes names', async () => {
    setS()
    mount()
    expect(chips()[0].querySelector('.qstate').textContent).toBe('Up next')
    const { readFileSync } = await import('node:fs')
    const css = readFileSync(`${process.cwd()}/src/index.css`, 'utf8')
    expect(css).toMatch(/\.chip \.qstate\{text-transform:none\}/)
  })

  it('a finished workout on a routine marks its chip done and moves the light on', () => {
    setS({ workouts: [logged('d1')] })
    mount()
    expect(chipTexts()).toEqual(['US W1 D1Done', 'US W1 D2Up next', 'US W1 D3Later'])
    expect(chips()[0].disabled).toBe(true)
    expect(chips()[1].className).toBe('chip on')
    expect(host.querySelectorAll('.queue .row .small')[1].textContent).toBe('1 / 3')
    expect(status()).toBe('Next: US W1 D2, today')
    expect(next()).toBe('Next: US W1 D2')
  })

  it('tapping an undone chip starts that routine alone, in any order; a done chip does nothing', () => {
    setS({ workouts: [logged('d1')] })
    mount()
    act(() => { chips()[2].click() })
    expect(startFlow).toHaveBeenCalledTimes(1)
    expect(startFlow).toHaveBeenCalledWith(['d3'])
    act(() => { chips()[0].click() })
    expect(startFlow).toHaveBeenCalledTimes(1)
  })


  it('before startsOn it says when the week starts, and the today row points at that day', () => {
    const startsOn = daysFromToday(2)
    setS({ queue: queue({ startsOn }) })
    mount()
    expect(status()).toBe('Next week starts ' + fmtDate(startsOn, true))
    expect(chipTexts()[0]).toBe('US W1 D1Up next')
    expect(next()).toBe('Next session: ' + fmtDate(startsOn, true) + ', US W1 D1')
  })

  it('a stale rotation ID leaves an externally scheduled queue dated', () => {
    const startsOn = daysFromToday(2)
    setS({ queue: queue({ startsOn, rotationId: 'r1' }) })
    mount()
    expect(status()).toBe('Next week starts ' + fmtDate(startsOn, true))
    expect(next()).toBe('Next session: ' + fmtDate(startsOn, true) + ', US W1 D1')
  })


  it('a complete week says so, every chip is inert, and the day goes back to the weekday plan', () => {
    setS({ workouts: [logged('d1'), logged('d2'), logged('d3')], week: { [new Date().getDay()]: ['own'] } })
    mount()
    expect(status()).toBe('Week complete, ask the coach')
    expect(chips().every(c => c.disabled)).toBe(true)
    expect(host.querySelectorAll('.queue .row .small')[1].textContent).toBe('3 / 3')
    expect(next()).toBe('Next session: Today, Core')
  })

  it('a pass this app manages gets its own copy, not the coach-week wording', () => {
    setS({
      queue: queue({ rotationId: 'r1' }),
      rotation: { id: 'r1', sequence: ['d1', 'd2', 'd3'], label: 'US W1' },
      workouts: [logged('d1'), logged('d2'), logged('d3')],
    })
    mount()
    expect(status()).toBe('Round complete')
    // your own loop counts in rounds, like Plan; a coach week keeps the bare count (above)
    expect(host.querySelectorAll('.queue .row .small')[1].textContent).toBe('3 of 3 done this round.')
  })

  it('a managed pass waiting on its startsOn lists the next workout without a date on Home', () => {
    const startsOn = daysFromToday(2)
    setS({
      queue: queue({ startsOn, rotationId: 'r1' }),
      rotation: { id: 'r1', sequence: ['d1', 'd2', 'd3'], label: 'US W1' },
    })
    mount()
    expect(status()).toBe('Next round starts ' + fmtDate(startsOn, true) + '.')
    expect(next()).toBe('Next: US W1 D1')
  })

  it('own routines on the weekday ride along beside the queue session', () => {
    setS({ week: { [new Date().getDay()]: ['own'] } })
    mount()
    expect(next()).toBe('Next session: Today, US W1 D1 + Core')
    expect(chipTexts().length).toBe(3)
  })

  it('a rest override for today wins on the today row, and the status line stops saying "today"', () => {
    setS({ dayPlan: { [todayISO()]: 'rest' } })
    mount()
    expect(next()).toBe('Next: US W1 D1')
    expect(status()).toBe('Next: US W1 D1')
    expect(chips()[0].className).toContain('on')
  })

  it('a malformed queue from another client falls back to the weekday plan', () => {
    setS({ queue: { ids: 'd1' }, week: { [new Date().getDay()]: ['own'] } })
    mount()
    expect(host.querySelector('.queue')).toBeNull()
    expect(next()).toBe('Next session: Today, Core')
  })

})

describe('Home — a session pinned to a day', () => {
  it('a fulfilled pin — pinned to today, done on an earlier day — reads as no override on the today row', () => {
    setS({ dayPlan: { [todayISO()]: 'd1' }, workouts: [logged('d1')] })
    mount()
    expect(chipTexts()).toEqual(['US W1 D1Done', 'US W1 D2Up next', 'US W1 D3Later'])
    expect(status()).toBe('Next: US W1 D2, today')
    expect(next()).toBe('Next: US W1 D2')
  })

  it('a session pinned ahead wears its day, is not lit, and the light moves to the next floating one', () => {
    const on = daysFromToday(2)
    setS({ dayPlan: { [on]: 'd1' } })
    mount()
    expect(chipTexts()).toEqual(['US W1 D1' + fmtDate(on, true), 'US W1 D2Up next', 'US W1 D3Later'])
    expect(chips()[0].className).toBe('chip')
    // the date keeps .chip's capitals ("Seg." in Portuguese); only the state words opt out
    expect(chips()[0].querySelector('.qstate')).toBeNull()
    expect(chips()[1].querySelector('.qstate').textContent).toBe('Up next')
    expect(chips()[0].disabled).toBe(false)
    expect(chips()[1].className).toBe('chip on')
    expect(status()).toBe('Next: US W1 D2, today')
    expect(next()).toBe('Next: US W1 D2')
  })

  it('a session pinned to today is the day\'s session, ahead of the floating order', () => {
    setS({ dayPlan: { [todayISO()]: 'd3' } })
    mount()
    expect(chipTexts()).toEqual(['US W1 D1Later', 'US W1 D2Later', 'US W1 D3Up next'])
    expect(chips()[2].className).toBe('chip on')
    expect(status()).toBe('Next: US W1 D3, today')
    expect(next()).toBe('Next session: Today, US W1 D3')
  })

  it('every session pinned ahead: no chip is lit, the line names the soonest with its day, today rests', () => {
    const d1 = daysFromToday(1), d2 = daysFromToday(3), d3 = daysFromToday(2)
    setS({ dayPlan: { [d1]: 'd1', [d2]: 'd2', [d3]: 'd3' } })
    mount()
    expect(chipTexts()).toEqual(['US W1 D1' + fmtDate(d1, true), 'US W1 D2' + fmtDate(d2, true), 'US W1 D3' + fmtDate(d3, true)])
    expect(chips().some(c => c.className.includes('on'))).toBe(false)
    expect(chips().every(c => !c.disabled)).toBe(true)
    expect(status()).toBe('Next: US W1 D1 · ' + fmtDate(d1, true))
    expect(next()).toBe('Next session: ' + fmtDate(d1, true) + ', US W1 D1')
    // Soonest by date, not first in slot order.
    act(() => setS({ dayPlan: { [daysFromToday(3)]: 'd1', [daysFromToday(1)]: 'd2', [daysFromToday(2)]: 'd3' } }))
    expect(status()).toBe('Next: US W1 D2 · ' + fmtDate(daysFromToday(1), true))
  })

  it('tapping a pinned chip starts that routine alone, today', () => {
    setS({ dayPlan: { [daysFromToday(2)]: 'd1' } })
    mount()
    act(() => { chips()[0].click() })
    expect(startFlow).toHaveBeenCalledTimes(1)
    expect(startFlow).toHaveBeenCalledWith(['d1'])
  })
})

describe('Home — completed workouts and what is next', () => {
  const today = todayISO()
  const at = (id, start, name) => ({ id: 'w-' + id + start, d: today, start, end: start + 1000, routineIds: id ? [id] : [], routineId: id, name: name || routines.find(r => r.id === id).name, entries: [] })

  it('a queue session done today: the row offers the next one, like the progress row', () => {
    setS({ workouts: [at('d1', Date.now() - 3600000)] })
    mount()
    expect(status()).toBe('Next: US W1 D2, today')
    expect(next()).toBe('Next: US W1 D2')
  })

  it('a freestyle session on a planned day leaves the plan offered', () => {
    const wd = new Date(today + 'T12:00:00').getDay()
    setS({ queue: null, week: { [wd]: ['own'] }, workouts: [at(null, Date.now() - 3600000, 'Freestyle')] })
    mount()
    expect(next()).toBe('Next session: Today, Core')
  })


  it('Start new pass after a session today: the pass runs today, from its first session', () => {
    const now = Date.now()
    setS({
      rotation: { id: 'rot', sequence: ['d1', 'd2', 'd3'], label: 'Rotation' },
      queue: { ids: ['d1', 'd2', 'd3'], since: now - 1000, startsOn: today, label: 'Rotation', rotationId: 'rot', strict: true },
      workouts: [at('d1', now - 3600000)],
    })
    mount()
    expect(chipTexts()).toEqual(['US W1 D1Up next', 'US W1 D2Later', 'US W1 D3Later'])
    expect(status()).toBe('Next: US W1 D1, today')
    expect(next()).toBe('Next: US W1 D1')
  })
})

describe('Workout chooser: your own loop', () => {
  // QA round 2 (2026-10-06): the loop's name was saved as text in the language it was made in, so
  // a loop made in English still read "Rotation" after switching to Arabic.
  it('is called Rotation in the language on screen, whatever an older save kept as its name', async () => {
    const rot = { id: 'rot', sequence: ['d1', 'd2'], label: 'Rotation' }
    try {
      await setLang('ar')
      setS({ rotation: rot, scheduleMode: 'rotation', queue: queue({ ids: ['d1', 'd2'], label: 'Rotation', rotationId: 'rot' }) })
      mount()
      expect(host.querySelector('.queue .row .small').textContent).toBe('التناوب')
      setS({ rotation: { ...rot, label: '' }, scheduleMode: 'rotation', queue: queue({ ids: ['d1', 'd2'], label: '', rotationId: 'rot' }) })
      mount()
      expect(host.querySelector('.queue .row .small').textContent).toBe('التناوب')
    } finally { await act(() => setLang('en')) }
    // A coach's week keeps the name its planner gave it.
    setS()
    mount()
    expect(host.querySelector('.queue .row .small').textContent).toBe('US W1')
  })
})
