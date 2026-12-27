import { describe, expect, it } from 'vitest'
import { trainedGroups, trainingRecency, trainingWeek } from './training-recency.js'

const TODAY = '2026-12-19'
const NOW = Date.parse('2026-12-19T12:00:00Z')
const dayMs = d => Date.parse(d + 'T12:00:00Z')

const makeWorkout = (day, entries) => ({
  id: 'w-' + day,
  d: day,
  start: dayMs(day),
  entries,
})

const sets = n => Array.from({ length: n }, () => ({ w: 60, r: 10, done: true }))

describe('trainingRecency', () => {
  it('returns empty candidates and zero recent counts when history is empty', () => {
    const res = trainingRecency([], NOW, TODAY)
    expect(res.hasHistory).toBe(false)
    expect(res.recentWorkoutsCount).toBe(0)
    expect(res.candidates).toEqual([])
    expect(res.recentTrained).toEqual([])
    expect(res.recovering).toEqual([])
    expect(res.allGroups).toHaveLength(9)
    expect(res.allGroups.every(g => g.daysSince === null)).toBe(true)
  })

  it('tracks recent 7-day volume, days since trained, and recommends ready groups with the longest gap', () => {
    const workouts = [
      // Chest 6 days ago -> recovered and overdue
      makeWorkout('2026-12-13', [
        { id: 'chest-press', tg: 'chest', sm: ['triceps'], sets: sets(6) },
      ]),
      // Quads 4 days ago -> recovered
      makeWorkout('2026-12-15', [
        { id: 'squat-custom', tg: 'quads', sm: ['glutes'], sets: sets(5) },
      ]),
      // Back yesterday -> still fatigued / recovering, should not be recommended today
      makeWorkout('2026-12-18', [
        { id: 'row-custom', tg: 'lats', sm: ['upper back', 'biceps'], sets: sets(8) },
      ]),
    ]

    const res = trainingRecency(workouts, NOW, TODAY)
    expect(res.hasHistory).toBe(true)
    expect(res.recentWorkoutsCount).toBe(3)

    const chest = res.allGroups.find(g => g.id === 'chest')
    const back = res.allGroups.find(g => g.id === 'back')
    const quads = res.allGroups.find(g => g.id === 'quads')
    expect(chest.daysSince).toBe(6)
    expect(chest.state).toBe('ready')
    expect(quads.daysSince).toBe(4)
    expect(back.daysSince).toBe(1)
    expect(back.state).not.toBe('ready')

    // Back hits lats (1.0) and upper-back (0.4), both inside 'back' — deduplicated to 8 sets, not 11.2
    expect(back.recentSets).toBe(8)

    // Back is fatigued so it must not appear in today's ready candidates
    expect(res.candidates.map(c => c.id)).not.toContain('back')
    expect(res.candidates[0].id).toBe('chest')
    expect(res.recovering.map(r => r.id)).toContain('back')
  })

  it('excludes groups already trained today from candidates and counts single-side unilateral sets as 0.5', () => {
    const workouts = [
      makeWorkout('2026-12-12', [
        { id: 'calf-raise', tg: 'calves', sm: [], sets: sets(4) },
      ]),
      makeWorkout(TODAY, [
        {
          id: 'single-curl',
          tg: 'biceps',
          sm: [],
          sets: [
            { done: false, sides: { L: { w: 12, r: 10, done: true }, R: { w: 12, r: 10, done: false } } },
            { done: true, sides: { L: { w: 12, r: 10, done: true }, R: { w: 12, r: 10, done: true } } },
          ],
        },
      ]),
    ]

    const res = trainingRecency(workouts, NOW, TODAY)
    const biceps = res.allGroups.find(g => g.id === 'biceps')
    expect(biceps.daysSince).toBe(0)
    expect(biceps.recentSets).toBe(1.5)
    expect(res.candidates.map(c => c.id)).not.toContain('biceps')
    expect(res.candidates.map(c => c.id)).toContain('calves')
  })

  it('sorts allGroups with longest-untrained first and never-trained last', () => {
    const workouts = [
      makeWorkout('2026-12-10', [{ id: 'ohp', tg: 'front delts', sm: [], sets: sets(4) }]),
      makeWorkout('2026-12-18', [{ id: 'bench', tg: 'chest', sm: [], sets: sets(4) }]),
    ]
    const res = trainingRecency(workouts, NOW, TODAY)
    expect(res.allGroups[0].id).toBe('shoulders')
    expect(res.allGroups[1].id).toBe('chest')
    expect(res.allGroups[2].daysSince).toBeNull()
  })
})

describe('trainedGroups', () => {
  const ids = groups => groups.map(g => g.id)
  const lift = (day, tg, n = 4) => makeWorkout(day, [{ id: tg, tg, sm: [], sets: sets(n) }])

  it('splits the groups of a period into trained and usual but left out', () => {
    const history = [
      lift('2026-12-19', 'chest'),
      lift('2026-12-14', 'lats'),
      lift('2026-12-13', 'triceps'),
      lift('2026-12-12', 'quads'),
      lift('2026-10-25', 'calves'),
      lift('2026-10-24', 'delts'),
    ]
    const week = trainedGroups(history, '2026-12-13', '2026-12-19')
    expect(week.workoutsCount).toBe(3)
    expect(ids(week.trained)).toEqual(['chest', 'back', 'triceps'])
    // Calves were last trained 55 days before the end of the week, shoulders 56.
    expect(ids(week.missed)).toEqual(['quads', 'calves'])
  })

  it('ignores workouts after the period and has nothing to report without history', () => {
    expect(trainedGroups([lift('2026-12-20', 'chest')], '2026-12-13', '2026-12-19'))
      .toEqual({ workoutsCount: 0, trained: [], missed: [] })
    expect(trainedGroups(undefined, '2026-12-13', '2026-12-19').missed).toEqual([])
  })
})

describe('trainingWeek', () => {
  const groupOf = (week, id) => week.groups.find(g => g.id === id)

  it('places each session on its day, oldest first, and agrees with the recency summary', () => {
    const workouts = [
      makeWorkout('2026-12-12', [{ id: 'old', tg: 'chest', sm: [], sets: sets(4) }]),
      makeWorkout('2026-12-13', [{ id: 'press', tg: 'chest', sm: ['triceps'], sets: sets(6) }]),
      makeWorkout('2026-12-19', [{ id: 'row', tg: 'lats', sm: [], sets: sets(12) }]),
    ]
    const week = trainingWeek(workouts, TODAY)
    expect(week.days).toHaveLength(7)
    expect([week.days[0], week.days[6]]).toEqual(['2026-12-13', TODAY])
    expect(week.workoutsCount).toBe(2)
    expect(week.workouts).toEqual([[workouts[1]], [], [], [], [], [], [workouts[2]]])
    expect(groupOf(week, 'chest').levels).toEqual([3, 0, 0, 0, 0, 0, 0])
    expect(groupOf(week, 'back').levels).toEqual([0, 0, 0, 0, 0, 0, 4])
    expect(groupOf(week, 'calves')).toMatchObject({ levels: Array(7).fill(0), daysSince: null })

    const recency = trainingRecency(workouts, NOW, TODAY)
    for (const group of week.groups) {
      expect(group.daysSince).toBe(recency.allGroups.find(g => g.id === group.id).daysSince)
    }
  })

  it('adds up two sessions on one day and ignores warm-ups and unfinished sets', () => {
    const chest = rows => [{ id: 'press', tg: 'chest', sm: [], sets: rows }]
    const warmup = { w: 20, r: 10, done: true, phase: 'warmup' }
    const open = { w: 60, r: 10, done: false }
    expect(groupOf(trainingWeek([makeWorkout(TODAY, chest([warmup, open]))], TODAY), 'chest').levels[6]).toBe(0)
    const twice = [makeWorkout(TODAY, chest(sets(2))), makeWorkout(TODAY, chest(sets(2)))]
    expect(groupOf(trainingWeek(twice, TODAY), 'chest').levels[6]).toBe(2)
  })
})
