import { useCallback, useEffect, useMemo, useState } from 'react'
import SleepSummary from '../components/SleepSummary.jsx'
import Heatmap from '../components/Heatmap.jsx'
import PullToRefresh from '../components/PullToRefresh.jsx'
import CardHead from '../components/CardHead.jsx'
import TrainingWeek from '../components/TrainingWeek.jsx'
import { NutritionTodayCard } from '../components/NutritionCards.jsx'
import { nutritionOverview } from '../lib/nutrition.js'
import { useNutritionToday } from '../lib/use-nutrition-today.js'
import { rememberPlanView } from '../lib/plan-view.js'
import { trainingRecency, trainingWeek } from '../lib/training-recency.js'
import { bodyweightKgOf } from '../lib/bodyweight.js'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { effectiveRoutines, nextTrainingDay, lastBW, setsDone, workoutDay } from '../lib/history.js'
import { exCount, fmtNum, fmtDate, fmtDateRange, fmtDaysAgo, isoOf } from '../lib/format.js'
import { t, tn, dateLocale } from '../lib/i18n.js'
import { bwSheet, goalSheet, starterPlanSheet, bwDeltaColor, weighInsSheet, workoutDetailSheet, dayWorkoutsSheet } from '../sheets.jsx'
import LineChart from '../components/LineChart.jsx'
import HeartRateSync from '../components/HeartRateSync.jsx'
import Icon from '../components/Icon.jsx'
import { queueView } from '../lib/queue.js'
import { WeeklySetsHomeLine } from '../components/WeeklySets.jsx'
import { RecapHomeCard } from '../components/Recap.jsx'
import { Button } from '../components/ui.jsx'
import { tappable } from '../lib/use-sheet-keyboard.js'
import WeightRate from '../components/WeightRate.jsx'
import { MOBILE, isAndroid } from '../lib/mobile.js'
import { useImmersiveTop } from '../lib/use-immersive-top.js'

function RecentWorkoutCard({ S, today, nav }) {
  const date = isoOf(today)
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  let latest = null
  let latestDay = ''
  for (const w of S.workouts) {
    const day = w.d || workoutDay(w)
    if (day && (day > latestDay || (day === latestDay && (Number(w.start) || 0) >= (Number(latest.start) || 0)))) {
      latest = w
      latestDay = day
    }
  }
  const workoutDate = latestDay === date ? t('Today')
    : latestDay === isoOf(yesterday) ? fmtDaysAgo(latestDay, date)
      : latest && fmtDateRange(latestDay, latestDay, true, today)
  const sets = latest ? setsDone(latest) : 0
  const stats = latest ? [
    exCount(latest.entries.length),
    sets ? tn('{0} set', '{0} sets', sets) : null,
  ].filter(Boolean).join(' · ') : ''

  const queue = queueView(S, date)
  const managed = S.rotation && S.queue?.rotationId === S.rotation.id
  const loggedIds = new Set(S.workouts.filter(w => w.d === date).flatMap(w => w.routineIds || [w.routineId]))
  // A still-open queue session can follow a workout with the same template from an earlier pass.
  const todayRoutines = effectiveRoutines(S, date).filter(r => r.ex.length && (!loggedIds.has(r.id) || queue?.remaining.includes(r.id)))
  const next = todayRoutines.length ? { iso: date, routines: todayRoutines } : nextTrainingDay(S, date)
  const queued = queue?.items.find(item => item.state === 'next')
  let nextLine = ''
  if (next) {
    const names = next.routines.map(r => r.name).join(' + ')
    const floating = next.routines.length === 1 && next.routines[0].id === queued?.id
      && S.dayPlan[next.iso] !== queued.id && (next.iso === date || (managed && next.iso === queue.startsOn))
    nextLine = floating ? t('Next: {0}', names)
      : t('Next session: {0}, {1}', next.iso === date ? t('Today') : fmtDateRange(next.iso, next.iso, true, today), names)
  } else if (queued && !queue.waiting && S.routines.some(r => r.id === queued.id && r.ex.length)) {
    // A rest override leaves the floating session next in order, with no date attached.
    nextLine = t('Next: {0}', queued.name)
  }

  const week = useMemo(() => trainingWeek(S.workouts, date), [S.workouts, date])
  // The same advice as Plan → Recent.
  const suggested = useMemo(
    () => trainingRecency(S.workouts, Date.now(), date, { bodyweightKg: bodyweightKgOf(S), unit: S.unit }).candidates.map(group => group.id),
    [S.workouts, S.bodyweight, S.unit, date],
  )
  const openRecent = () => { rememberPlanView('recent'); nav('/plan') }

  return <section className="card recent-workout">
    <CardHead title={t('Recent workouts')} meta={latest && t('Last 7 days') + ' · ' + tn('{0} workout', '{0} workouts', week.workoutsCount)}
      onOpen={latest && openRecent} />
    {latest ? <>
      <button type="button" className="recent-workout-open" aria-label={t('View workout details')} onClick={() => workoutDetailSheet(latest)}>
        <span className="recent-workout-name"><time dateTime={latestDay}>{workoutDate}</time> · {latest.name || t('Workout')}</span>
        <span className="small muted recent-workout-summary">{stats}</span>
      </button>
      <TrainingWeek week={week} suggested={suggested} onDay={dayWorkoutsSheet} />
    </> : <p className="small muted">{t('No workouts yet. Your first one will land here.')}</p>}
    {nextLine && <p className="small muted recent-workout-next">{nextLine}</p>}
  </section>
}

export default function Home() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const trouble = useUI(s => s.connTrouble)
  const [android, setAndroid] = useState(false)
  useEffect(() => {
    if (!MOBILE) return
    let alive = true
    isAndroid().then(value => { if (alive) setAndroid(value) })
    return () => { alive = false }
  }, [])
  useImmersiveTop(android)

  const today = new Date()
  const greeting = user ? t('Hi {0}', user.name) : 'openGym'
  const date = today.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
  const settingsLabel = trouble ? t('Settings') + ', ' + t('Connection problem') : t('Settings')
  const dot = trouble && <span className="tab-dot" aria-hidden="true" />
  const bw = lastBW(S)
  const prevBW = S.bodyweight.length > 1 ? S.bodyweight[S.bodyweight.length - 2] : null
  const delta = bw && prevBW ? bw.w - prevBW.w : null
  const bwPoints = S.bodyweight.slice(-30).map(b => ({ t: b.t || new Date(b.d).getTime(), y: b.w, d: b.d }))
  const nutritionDate = useNutritionToday()
  const hasRecentNutrition = useMemo(
    () => nutritionOverview(S, nutritionDate, 7).days.some(day => day.meals.length > 0),
    [S.nutritionEntries, nutritionDate],
  )
  const [refreshTick, setRefreshTick] = useState(0)
  const handleRefresh = useCallback(async () => {
    setRefreshTick(n => n + 1)
    await useStore.getState().refreshNow?.()
  }, [])

  return <PullToRefresh onRefresh={handleRefresh} className="narrow">
    {MOBILE && android
      // The heatmap runs from the top of the display to the first card, behind the greeting. A round
      // button would cover the newest days, so the greeting itself leads to Settings.
      ? <>
        <div className="home-activity" aria-hidden="true"><Heatmap S={S} compact weeks={40} /></div>
        <button type="button" className="hdr home-greeting" aria-label={settingsLabel} onClick={() => nav('/settings')}>
          <h1>{greeting} <span className="home-gear"><Icon name="gear" />{dot}</span></h1>
          <span className="sub">{date}</span>
        </button>
      </>
      : <div className="hdr">
        <div><h1>{greeting}</h1><div className="sub">{date}</div></div>
        <button className="iconbtn" onClick={() => nav('/settings')} aria-label={settingsLabel}><Icon name="gear" />{dot}</button>
      </div>}

    {hasRecentNutrition && <NutritionTodayCard />}

    <RecentWorkoutCard S={S} today={today} nav={nav} />

    {/* Week and month recap. */}
    <RecapHomeCard S={S} />

    {/* Jump to the gym check-in cards (QR membership codes). Shown here as a quick tap on
        arrival at the gym; folds away per user via the "Gym check-in" switch in Settings. */}
    {S.checkIn !== false && (
      <div className="card tappable" style={{ cursor: 'pointer' }} {...tappable(() => nav('/checkin'))}>
        <div className="row between">
          <div className="row" style={{ gap: 9 }}>
            <span className="lrow-i" style={{ background: 'var(--blue)' }}><Icon name="qr" /></span>
            <div>
              <div className="lbl2">{t('At the gym')}</div>
              <div className="ttl">{t('Check in')}</div>
            </div>
          </div>
          <Icon name="chevronRight" className="chev" />
        </div>
      </div>
    )}

    {!S.routines.length && !S.active && (
      <div className="card">
        <div className="row" style={{ gap: 10, marginBottom: 6 }}>
          <span className="lrow-i"><Icon name="calendar" /></span>
          <div className="big" style={{ fontSize: 22 }}>{t('Welcome!')}</div>
        </div>
        <div className="muted small" style={{ marginBottom: 12 }}>{t('Set up your weekly routine to get going, or grab a ready-made starter plan.')}</div>
        <Button variant="primary" icon="clipboard" onClick={starterPlanSheet}>{t('Load starter plan')}</Button>
        <div style={{ height: 8 }} /><Button onClick={() => nav('/plan')}>{t('Build my own plan')}</Button>
      </div>
    )}

    <HeartRateSync />

    {S.showWeightCard !== false && <div className="card">
      <div className="row between bw-head" style={{ marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>{t('Body weight')}</h2>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" icon="target" style={S.targetW ? { color: 'var(--yellow)' } : undefined} onClick={goalSheet}>{S.targetW ? fmtNum(S.targetW) : t('Goal')}</Button>
          <Button size="sm" icon="plus" onClick={() => bwSheet()}>{t('Log')}</Button>
        </div>
      </div>
      {bw ? <>
        <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
          <div className="big">{fmtNum(bw.w)} <span className="muted" style={{ fontSize: '1rem' }}>{S.unit}</span></div>
          {/* only when it actually moved — an unchanged weight used to read as "− 0" */}
          {!!delta && (
            <span className="small row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(delta, bw.w) }}>
              <Icon name={delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 12 }} />
              {fmtNum(Math.abs(delta))}
            </span>
          )}
          <span className="dim small" style={{ marginInlineStart: 'auto' }}>{fmtDate(bw.d, true)}</span>
        </div>
        {S.targetW && (
          <div className="small row" style={{ color: 'var(--yellow)', marginTop: 4, gap: 5 }}>
            <Icon name="target" style={{ fontSize: 13 }} />
            <span>{Math.abs(S.targetW - bw.w) < 0.05 ? t('Goal reached') : t(S.targetW > bw.w ? '{0} to gain' : '{0} to lose', fmtNum(Math.abs(S.targetW - bw.w)) + ' ' + S.unit)}</span>
          </div>
        )}
        <div className="chart" style={{ marginTop: 8 }}><LineChart points={bwPoints} h={130} unit={S.unit} goal={S.targetW} /></div>
        {/* the weekly rate and, with one set, how it sits in its corridor (#759) */}
        <WeightRate S={S} />
        {/* every weigh-in, week by week with its average (Discord 'Weight') */}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={weighInsSheet}>{t('All weigh-ins')}</Button>
        </div>
      </> : <div className="muted small">{S.weighIn === false
        ? t('No weigh-ins yet. Log your weight to start the curve.')
        : t("No weigh-ins yet. Log your weight to start the curve (we also ask before every workout).")}</div>}
    </div>}

    <SleepSummary todayOnly from="/home" refreshKey={refreshTick} />

    {/* Settings → Look & Home → Weekly sets on Home (lib/muscle-targets.js): the muscle with
        the most room this week, one tap from the Stats card. */}
    {S.homeMuscleSets === true && <WeeklySetsHomeLine S={S} onOpen={() => nav('/stats')} />}

    {!hasRecentNutrition && <NutritionTodayCard />}
  </PullToRefresh>
}
