import { EXIDX } from './exercises.js'
import { workoutDay } from './history.js'
import { MUSCLES, musclesOf } from './muscles.js'
import { fatigueOf } from './recovery.js'
import { fatigueRecoveryMs, fatigueStateOf } from './recovery-view.js'
import { isSideSet, isWarmupRow } from './workout-model.js'

const DAY_MS = 86400000
const MEANINGFUL_SESSION_SETS = 0.8
const USUAL_GROUP_DAYS = 56

export const FATIGUE_THRESHOLDS = [
  { at: 0, level: 0 },
  { at: 0.15, level: 1 },
  { at: 0.25, level: 2 },
  { at: 0.4, level: 3 },
  { at: 0.55, level: 4, exclusive: true },
]

export const TRAINING_GROUPS = Object.freeze([
  { id: 'chest', label: 'Chest', muscles: ['chest', 'serratus'], major: true },
  { id: 'back', label: 'Lats & back', muscles: ['lats', 'upper-back', 'trapezius', 'lower-back'], major: true },
  { id: 'shoulders', label: 'Shoulders', muscles: ['front-delts', 'side-delts', 'rear-delts'], major: true },
  { id: 'biceps', label: 'Biceps', muscles: ['biceps', 'forearm'], major: false },
  { id: 'triceps', label: 'Triceps', muscles: ['triceps'], major: false },
  { id: 'quads', label: 'Quads', muscles: ['quadriceps', 'adductors', 'hip-flexors'], major: true },
  { id: 'posterior-legs', label: 'Glutes & hamstrings', muscles: ['gluteal', 'hamstring'], major: true },
  { id: 'calves', label: 'Calves', muscles: ['calves', 'tibialis'], major: false },
  { id: 'core', label: 'Core', muscles: ['abs', 'obliques'], major: false },
])

function dayDiff(fromIso, toIso) {
  const from = Date.parse(fromIso + 'T12:00:00Z')
  const to = Date.parse(toIso + 'T12:00:00Z')
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  return Math.max(0, Math.round((to - from) / DAY_MS))
}

function completedSetWeight(set) {
  if (!set || isWarmupRow(set)) return 0
  if (isSideSet(set)) {
    const left = set.sides?.L?.done === true ? 0.5 : 0
    const right = set.sides?.R?.done === true ? 0.5 : 0
    return left + right
  }
  return set.done === true ? 1 : 0
}

function roundTenth(value) {
  return Math.round(value * 10) / 10
}

const perGroup = make => Object.fromEntries(TRAINING_GROUPS.map(g => [g.id, make(g)]))

// Working sets per group: daily inside the window, plus the last day each group was trained at all.
function groupHistory(workouts, today, windowDays) {
  const recentByMuscle = Object.fromEntries(MUSCLES.map(slug => [slug, 0]))
  const dailySets = perGroup(() => Array(windowDays).fill(0))
  const lastDirect = perGroup(() => null)
  const lastIndirect = perGroup(() => null)
  const everDirect = perGroup(() => false)
  let recentWorkoutsCount = 0

  for (const workout of Array.isArray(workouts) ? workouts : []) {
    const day = workoutDay(workout)
    if (!day) continue
    const ageDays = dayDiff(day, today)
    if (ageDays == null) continue
    const inWindow = ageDays < windowDays
    if (inWindow) recentWorkoutsCount += 1

    const sessionSets = perGroup(() => 0)
    for (const entry of workout.entries || []) {
      let setCount = 0
      for (const set of entry.sets || []) setCount += completedSetWeight(set)
      if (!(setCount > 0)) continue

      const weights = musclesOf(EXIDX[entry.id] || entry.exercise || entry)
      if (inWindow) {
        for (const [slug, w] of Object.entries(weights)) {
          if (Object.hasOwn(recentByMuscle, slug)) recentByMuscle[slug] += setCount * w
        }
      }
      for (const group of TRAINING_GROUPS) {
        const bestWeight = Math.max(0, ...group.muscles.map(slug => weights[slug] || 0))
        if (bestWeight >= MEANINGFUL_SESSION_SETS) everDirect[group.id] = true
        sessionSets[group.id] += setCount * bestWeight
      }
    }

    for (const { id } of TRAINING_GROUPS) {
      const sets = sessionSets[id]
      if (!(sets > 0)) continue
      if (inWindow) dailySets[id][windowDays - 1 - ageDays] += sets
      const last = sets >= MEANINGFUL_SESSION_SETS ? lastDirect : lastIndirect
      if (!last[id] || day > last[id]) last[id] = day
    }
  }

  const lastDay = perGroup(({ id }) => lastDirect[id] || lastIndirect[id])
  return {
    recentByMuscle,
    recentWorkoutsCount,
    everDirect,
    dailySets,
    recentSets: perGroup(({ id }) => dailySets[id].reduce((sum, sets) => sum + sets, 0)),
    lastDay,
    daysSince: perGroup(({ id }) => (lastDay[id] ? dayDiff(lastDay[id], today) : null)),
  }
}

// Five steps for the .hm-c ramp. Fixed set counts keep a light week looking light.
function setLevel(sets) {
  if (sets < MEANINGFUL_SESSION_SETS) return 0
  return sets < 3 ? 1 : sets < 6 ? 2 : sets < 10 ? 3 : 4
}

/**
 * Which groups were trained on each of the last `windowDays` days, oldest day first, with the
 * workouts of each day.
 *
 * @param {Array<object>} workouts Logged workout history.
 * @param {string} today Current local ISO date (`YYYY-MM-DD`).
 */
export function trainingWeek(workouts, today, windowDays = 7) {
  const history = groupHistory(workouts, today, windowDays)
  const end = Date.parse(today + 'T12:00:00Z')
  const days = Array.from({ length: windowDays }, (_, i) =>
    new Date(end - (windowDays - 1 - i) * DAY_MS).toISOString().slice(0, 10))
  const byDay = Object.fromEntries(days.map(day => [day, []]))
  for (const workout of Array.isArray(workouts) ? workouts : []) byDay[workoutDay(workout)]?.push(workout)
  return {
    days,
    workouts: days.map(day => byDay[day]),
    workoutsCount: history.recentWorkoutsCount,
    groups: TRAINING_GROUPS.map(({ id, label }) => ({
      id,
      label,
      levels: history.dailySets[id].map(setLevel),
      daysSince: history.daysSince[id],
    })),
  }
}

/**
 * Groups trained between two dates, and the usual ones that were not. A group is usual when it was
 * trained directly in the eight weeks up to `to`.
 *
 * @param {Array<object>} workouts Logged workout history.
 * @param {string} from First ISO date of the period.
 * @param {string} to Last ISO date of the period.
 */
export function trainedGroups(workouts, from, to) {
  const windowDays = dayDiff(from, to) + 1
  const lookback = (Array.isArray(workouts) ? workouts : []).filter(workout => {
    const day = workoutDay(workout)
    return day && day <= to && dayDiff(day, to) < Math.max(windowDays, USUAL_GROUP_DAYS)
  })
  const { recentSets, everDirect, recentWorkoutsCount } = groupHistory(lookback, to, windowDays)
  const wasTrained = ({ id }) => recentSets[id] >= MEANINGFUL_SESSION_SETS
  return {
    workoutsCount: recentWorkoutsCount,
    trained: TRAINING_GROUPS.filter(wasTrained),
    missed: TRAINING_GROUPS.filter(group => everDirect[group.id] && !wasTrained(group)),
  }
}

/**
 * Summarise recent 7-day muscle group training, days since each group was last trained,
 * current fatigue state, and top ready candidate groups for today.
 *
 * @param {Array<object>} workouts Logged workout history.
 * @param {number} now Current epoch time in milliseconds.
 * @param {string} today Current local ISO date (`YYYY-MM-DD`).
 * @param {{bodyweightKg?: number|null, unit?: string, windowDays?: number}} opts Explicit model inputs.
 */
export function trainingRecency(workouts, now, today, opts = {}) {
  const windowDays = Math.max(1, Number(opts.windowDays) || 7)
  const list = Array.isArray(workouts) ? workouts : []
  const fatigue = fatigueOf(list, now, { bodyweightKg: opts.bodyweightKg, unit: opts.unit })

  const history = groupHistory(list, today, windowDays)

  const groups = TRAINING_GROUPS.map((group, order) => {
    let maxFatigue = 0
    let maxReadyMs = null
    for (const slug of group.muscles) {
      const f = fatigue[slug] || 0
      if (f > maxFatigue) maxFatigue = f
      const { toReadyMs } = fatigueRecoveryMs(f, slug)
      if (toReadyMs != null && (maxReadyMs == null || toReadyMs > maxReadyMs)) maxReadyMs = toReadyMs
    }
    return {
      id: group.id,
      label: group.label,
      muscles: group.muscles,
      major: group.major,
      everDirect: history.everDirect[group.id],
      order,
      recentSets: roundTenth(history.recentSets[group.id]),
      lastDay: history.lastDay[group.id],
      daysSince: history.daysSince[group.id],
      fatigue: maxFatigue,
      state: fatigueStateOf(maxFatigue),
      toReadyMs: maxReadyMs,
      readyAt: maxReadyMs != null ? now + maxReadyMs : null,
    }
  })

  const hasHistory = groups.some(g => g.lastDay !== null)
  const candidates = !hasHistory
    ? []
    : groups
      .filter(g => g.state === 'ready' && g.daysSince !== 0 && g.lastDay !== null)
      .map(g => ({
        ...g,
        score:
          Math.min(g.daysSince, 14) * 2 +
          (g.everDirect ? 4 : 0) +
          (g.major ? 3 : 0) +
          Math.max(0, 6 - g.recentSets) * 0.5 -
          g.fatigue * 4,
      }))
      .sort((a, b) => b.score - a.score || b.daysSince - a.daysSince || a.order - b.order)
      .slice(0, 3)

  const recentTrained = groups
    .filter(g => g.recentSets > 0)
    .sort((a, b) => b.recentSets - a.recentSets || a.order - b.order)

  const recovering = groups
    .filter(g => g.state !== 'ready')
    .sort((a, b) => (a.toReadyMs ?? Infinity) - (b.toReadyMs ?? Infinity) || a.order - b.order)

  const allGroups = [...groups].sort((a, b) => {
    if (a.daysSince == null && b.daysSince == null) return a.order - b.order
    if (a.daysSince == null) return 1
    if (b.daysSince == null) return -1
    return b.daysSince - a.daysSince || a.order - b.order
  })

  return {
    hasHistory,
    recentWorkoutsCount: history.recentWorkoutsCount,
    candidates,
    recentTrained,
    recovering,
    allGroups,
    bodyMapRecent: history.recentByMuscle,
    bodyMapFatigue: fatigue,
  }
}
