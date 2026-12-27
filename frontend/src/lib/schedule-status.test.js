import { describe,it,expect } from 'vitest'
import { scheduledDay, scheduleStatus } from './schedule-status.js'

describe('schedule configuration status',()=>{
  const s={routines:[{id:'a'}],week:{},scheduleMode:'rotation',rotation:null,queue:null}
  it('distinguishes an empty selected rotation from a configured fixed week',()=>{
    expect(scheduleStatus(s)).toEqual({mode:'rotation',status:'unconfigured',reason:'missing_live_rotation'})
    expect(scheduleStatus({...s,scheduleMode:'week',week:{1:'a'}}).status).toBe('configured')
    expect(scheduleStatus({...s,scheduleMode:'week',week:{1:'deleted'}}).status).toBe('unconfigured')
  })
  it('treats a live queue as rotation even with a stale display preference',()=>{
    expect(scheduleStatus({...s,scheduleMode:'week',queue:{ids:['a'],since:1}})).toEqual({mode:'rotation',status:'configured',reason:null})
    expect(scheduleStatus({...s,queue:{ids:['deleted']}}).status).toBe('unconfigured')
  })
})

describe('scheduledDay', () => {
  const today = '2026-07-27'
  const s = { routines: [{ id: 'a' }, { id: 'b' }], week: { 1: ['a', 'b'] }, dayPlan: {}, workouts: [] }

  it('preserves combined weekday order and honors explicit day overrides', () => {
    expect(scheduledDay(s, today, today)).toEqual({ ids: ['a', 'b'], source: 'weekday', status: 'training' })
    expect(scheduledDay({ ...s, dayPlan: { [today]: 'b' } }, today, today)).toEqual({ ids: ['b'], source: 'date_override', status: 'training' })
    expect(scheduledDay({ ...s, dayPlan: { [today]: 'rest' } }, today, today)).toEqual({ ids: [], source: 'rest_override', status: 'rest' })
  })

  it('distinguishes unconfigured, unscheduled and rest days', () => {
    const tomorrow = '2026-07-28'
    expect(scheduledDay({ ...s, week: {} }, tomorrow, today).status).toBe('unconfigured')
    expect(scheduledDay(s, tomorrow, today).status).toBe('rest')
    const rotation = { ...s, queue: { ids: ['b'], since: 1, startsOn: today } }
    expect(scheduledDay(rotation, today, today)).toEqual({ ids: ['b', 'a'], source: 'queue', status: 'training' })
    expect(scheduledDay(rotation, tomorrow, today).status).toBe('unscheduled')
    expect(scheduledDay({ ...rotation, dayPlan: { [tomorrow]: 'b' } }, tomorrow, today).source).toBe('pinned')
  })
})
