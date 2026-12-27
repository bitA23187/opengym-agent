import { effectiveRoutineIds } from './history.js'
import { queueOf, queueNext, pinState } from './queue.js'

// Configuration is independent of whether a particular date resolves to a session.
export function scheduleStatus(s) {
  const queue = queueOf(s)
  const mode = queue || s.scheduleMode === 'rotation' ? 'rotation' : 'week'
  const valid = id => (s.routines || []).some(r => r.id === id)
  const configured = mode === 'rotation' ? !!queue : Object.values(s.week || {}).some(value =>
    (Array.isArray(value) ? value : [value]).some(valid))
  return { mode, status: configured ? 'configured' : 'unconfigured',
    reason: configured ? null : mode === 'rotation' ? 'missing_live_rotation' : 'missing_weekday_assignments' }
}

export function scheduledDay(s, date, today) {
  const ids = effectiveRoutineIds(s, date, today)
  const override = s.dayPlan[date]
  if (override === 'rest') return { ids, source: 'rest_override', status: 'rest' }
  if (ids.length) {
    const pin = pinState(s, override)
    if (pin === 'open') return { ids, source: 'pinned', status: 'training' }
    if (!pin && override === ids[0]) return { ids, source: 'date_override', status: 'training' }
    const source = queueNext(s, date, today) === ids[0] ? 'queue' : 'weekday'
    return { ids, source, status: 'training' }
  }
  if (scheduleStatus(s).status === 'unconfigured') return { ids, source: 'unconfigured', status: 'unconfigured' }
  if (queueOf(s)) return { ids, source: 'unscheduled', status: 'unscheduled' }
  return { ids, source: 'rest', status: 'rest' }
}
