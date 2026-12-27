// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { DEF, useStore } from './useStore.js'

const saved = () => JSON.parse(localStorage.getItem('gym_state_v1'))
const { updateActive, update } = useStore.getState()

beforeEach(() => {
  useStore.setState({ user: null, S: {
    ...structuredClone(DEF),
    _ts: 100,
    workouts: [{ id: 'old', d: '2026-09-01', entries: [] }],
    active: { id: 'live', entries: [{ id: '0025', sets: [{ w: 60, r: 8 }] }] }
  } })
})

afterEach(() => localStorage.clear())

it('isolates nested edits and persists them without replacing unrelated history or sync stamps', () => {
  const before = useStore.getState().S
  updateActive(active => { active.entries[0].sets[0].w = 62.5 })
  const after = useStore.getState().S
  expect(before.active.entries[0].sets[0].w).toBe(60)
  expect(after.active.entries[0].sets[0].w).toBe(62.5)
  expect(after.workouts).toBe(before.workouts)
  expect(after.routines).toBe(before.routines)
  expect(after.nutritionEntries).toBe(before.nutritionEntries)
  expect(after._ts).toBe(before._ts)
  expect(saved().active).toEqual(after.active)
  expect(localStorage.getItem('gym_dirty')).toBeNull()
})

it('keeps another tab’s history change alongside the current set edit', () => {
  updateActive(active => { active.cur = 0 })
  const other = saved()
  other.workouts.push({ id: 'other', d: '2026-09-02', entries: [], _ts: 200 })
  localStorage.setItem('gym_state_v1', JSON.stringify(other))
  localStorage.setItem('gym_state_wid', 'other-tab')
  updateActive(active => { active.entries[0].sets[0].done = true })
  expect(saved().active.entries[0].sets[0].done).toBe(true)
  expect(saved().workouts.map(w => w.id).sort()).toEqual(['old', 'other'])
})

it('does not apply delayed edits once a workout has closed', () => {
  update(s => { s.active = null })
  const before = useStore.getState().S
  updateActive(() => { throw Error('unexpected edit') })
  expect(useStore.getState().S).toBe(before)
  expect(saved().active).toBeNull()
})
