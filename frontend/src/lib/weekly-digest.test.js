import { describe, expect, it } from 'vitest'
import { digestDue, digestMessage, nextDigestAt, periodDigest, weekBefore } from './weekly-digest.js'

const MONDAY = '2026-10-26'
const BENCH = '0025'
const CURL = '0294'
const workout = (d, id) => ({
  id: 'w' + d, d, start: Date.parse(d + 'T10:00:00Z'),
  entries: [{ id, sets: Array.from({ length: 4 }, () => ({ w: 60, r: 10, done: true })) }],
})
const meal = (date, calories, protein) => ({ date, meal: 'Lunch', calories, protein, carbs: null, fat: null, _ts: 1 })
const state = (patch = {}) => ({
  weekStart: 1,
  workouts: [workout('2026-10-20', BENCH), workout('2026-10-08', CURL)],
  nutritionEntries: {
    a: meal('2026-10-19', 2000, 150),
    b: meal('2026-10-25', 1000, 50),
    later: meal(MONDAY, 9000, 900),
  },
  ...patch,
})

describe('weekly summary', () => {
  it('covers the seven days before the first day of the week', () => {
    expect(weekBefore(MONDAY)).toEqual({ from: '2026-10-19', to: '2026-10-25' })
    const digest = periodDigest(state(), weekBefore(MONDAY))
    expect(digest.calories).toEqual({ value: 1500, days: 2 })
    expect(digest.protein).toEqual({ value: 100, days: 2 })
    expect(digest.trained.map(g => g.id)).toEqual(['chest', 'shoulders', 'triceps'])
    expect(digest.missed.map(g => g.id)).toEqual(['biceps'])
  })

  it('words the finished week as one line each for intake, training and what was left out', () => {
    expect(digestMessage(state(), MONDAY)).toEqual({
      title: 'Weekly summary',
      body: 'Daily average: 1,500 kcal · Protein 100 g\n1 workout · Trained: Chest, Shoulders and Triceps\nNot trained: Biceps',
    })
  })

  it('names the last day it knows about when written before the week is over, and leaves that day out of the averages', () => {
    const { title, body } = digestMessage(state(), MONDAY, '2026-10-25')
    expect(title).toBe('Weekly summary, data up to 25 Oct')
    expect(body).toContain('2,000 kcal · Protein 150 g')
    expect(digestMessage(state(), MONDAY, MONDAY).title).toBe('Weekly summary')
  })

  it('drops the lines it has no data for, and says nothing about a week without any', () => {
    expect(digestMessage(state({ workouts: [] }), MONDAY).body).toBe('Daily average: 1,500 kcal · Protein 100 g\n0 workouts')
    expect(digestMessage(state({ nutritionEntries: {} }), MONDAY).body).toBe('1 workout · Trained: Chest, Shoulders and Triceps\nNot trained: Biceps')
    expect(digestMessage(state({ workouts: [workout('2026-10-08', CURL)], nutritionEntries: {} }), MONDAY)).toBeNull()
    expect(digestMessage({}, MONDAY)).toBeNull()
  })

  it.each([
    [1, '08:59', 1, false], [1, '09:00', 1, true], [1, '11:59', 1, true], [1, '12:00', 1, false],
    [0, '09:30', 1, false], [0, '09:30', 0, true],
  ])('weekday %s at %s with a week starting on %s: due %s', (weekday, hhmm, weekStart, due) => {
    expect(digestDue({ weekday, hhmm }, weekStart)).toBe(due)
  })

  it('schedules the next first day of the week at nine, never the present moment', () => {
    const at = (...now) => nextDigestAt(new Date(...now), 1)
    expect(at(2026, 9, 26, 8, 59)).toEqual(new Date(2026, 9, 26, 9))
    expect(at(2026, 9, 26, 9, 0)).toEqual(new Date(2026, 10, 2, 9))
    expect(at(2026, 9, 28, 20, 0)).toEqual(new Date(2026, 10, 2, 9))
    expect(nextDigestAt(new Date(2026, 9, 28), 0)).toEqual(new Date(2026, 10, 1, 9))
  })
})
