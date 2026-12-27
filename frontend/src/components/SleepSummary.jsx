import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { api } from '../lib/api.js'
import { cachedRead, refreshRead } from '../lib/read-cache.js'
import { dailyHealthPath, dailyHealthTimezone } from '../lib/daily-health-read.js'
import { sleepDuration } from '../lib/sleep-overview.js'
import { todayISO } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import CardHead from './CardHead.jsx'
import SleepOverview from './SleepOverview.jsx'
import SleepStageTotals from './SleepStageTotals.jsx'
import './SleepStages.css'

export default function SleepSummary({ todayOnly = false, from = '/stats', refreshKey = 0 }) {
  const user = useStore(s => s.user)
  return <Summary key={user?.id || 'guest'} user={user} todayOnly={todayOnly} from={from} refreshKey={refreshKey} />
}

function useSleepDays(user, timezone, refreshKey) {
  const [days, setDays] = useState(() => cachedRead(user, dailyHealthPath(30, timezone))?.days ?? null)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!user) return
    let alive = true, generation = 0
    const refresh = async (force = false) => {
      if (document.visibilityState === 'hidden') return
      const version = ++generation
      const path = dailyHealthPath(30, timezone)
      try {
        const result = await refreshRead(user, path, () => api(path), force ? 0 : 15000)
        if (alive && version === generation) { setDays(result.days || []); setError(false) }
      } catch { if (alive && version === generation) setError(true) }
    }
    refresh(refreshKey > 0)
    const onResume = () => refresh(false)
    window.addEventListener('focus', onResume)
    document.addEventListener('visibilitychange', onResume)
    return () => {
      alive = false
      window.removeEventListener('focus', onResume)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [user, timezone, refreshKey])
  return { days, error }
}

function Summary({ user, todayOnly, from, refreshKey }) {
  const nav = useNavigate()
  const timezone = dailyHealthTimezone()
  const { days, error } = useSleepDays(user, timezone, refreshKey)
  const [selected, setSelected] = useState('')
  const [period, setPeriod] = useState(7)
  const open = () => nav('/daily-health', { state: { from, date: todayOnly ? todayISO() : selected } })
  const title = t(todayOnly ? 'Today’s sleep' : 'Sleep and recovery')

  if (!user || days === null) return <section className="card sleep-today" aria-label={title}>
    <CardHead title={title} onOpen={open} />
    <p className="small muted">{t(!user ? 'Sign in to sync daily health data.' : error ? 'Could not load sleep data.' : 'Loading…')}</p>
  </section>

  if (!todayOnly) return <SleepOverview days={days} timezone={timezone} period={period} onPeriodChange={setPeriod} compact selectedDate={selected} onSelectDate={setSelected} onOpen={open} />

  const sleep = days.find(d => d.date === todayISO())?.sleep
  return <section className="card sleep-today" aria-label={title}>
    <CardHead title={title} meta={sleep ? undefined : t('No sleep record')} onOpen={open} />
    {sleep && <p className="sleep-today-total"><strong>{sleepDuration(sleep.minutes)}</strong><span className="small muted">{t('Time asleep')}</span></p>}
    {sleep?.stageMinutes && <SleepStageTotals minutes={sleep.stageMinutes} bar />}
  </section>
}
