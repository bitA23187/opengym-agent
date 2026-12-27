import { useEffect, useState } from 'react'
import { t, dateLocale } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import DatePicker from './DatePicker.jsx'
import SleepStageTotals from './SleepStageTotals.jsx'
import { SLEEP_STAGES, sleepChartGeometry } from '../lib/sleep-chart.js'
import { sleepDuration } from '../lib/sleep-overview.js'
import './SleepStages.css'

const TICKS = [0, .25, .5, .75, 1]

function StageTimeline({ sleep, clock }) {
  const [focused, setFocused] = useState('')
  const start = Date.parse(sleep.start), end = Date.parse(sleep.end)
  const { bars, connectors } = sleepChartGeometry(sleep.timeline || [], sleep.start, sleep.end)
  if (!bars.length) return <p className="muted">{t('Stage details were not uploaded. Sync sleep again to include them.')}</p>

  const stageLabel = bar => `${t(SLEEP_STAGES.find(([key]) => key === bar.category)[1])} · ${clock(bar.start)}–${clock(bar.end)} · ${sleepDuration((bar.to - bar.from) / 60000)}`
  // Short stages are only a few pixels wide, so a tap selects the nearest bar within 22 px.
  const focusNearest = e => {
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width || !box.height) return
    const x = (e.clientX - box.left) / box.width * 360, y = (e.clientY - box.top) / box.height * 160
    const distance = bar => Math.hypot(Math.max(bar.x - x, x - bar.x - bar.width, 0), Math.max(bar.y - y, y - bar.y - bar.height, 0))
    const nearest = bars.reduce((best, bar) => distance(bar) < distance(best) ? bar : best)
    if (distance(nearest) * box.width / 360 <= 22) setFocused(stageLabel(nearest))
  }

  return <>
    <svg viewBox="0 0 360 160" onClick={focusNearest} role="group" aria-label={t('Sleep stage timeline')}>
      {TICKS.map(f => <g key={f}>
        <line x1={8 + f * 344} x2={8 + f * 344} y1="4" y2="138" className="sleep-grid" />
        <text x={8 + f * 344} y="155" textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>{clock(start + f * (end - start))}</text>
      </g>)}
      {connectors.map((d, i) => <path key={i} d={d} className="sleep-connector" />)}
      {bars.map((bar, i) => {
        const label = stageLabel(bar)
        return <rect key={i} className={`sleep-${bar.category} sleep-stage-bar`} x={bar.x} y={bar.y} width={bar.width} height={bar.height} rx={bar.height / 6}
          tabIndex="0" role="button" aria-label={label} onFocus={() => setFocused(label)} onClick={() => setFocused(label)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFocused(label) } }}><title>{label}</title></rect>
      })}
    </svg>
    <p className="small muted sleep-selection" aria-live="polite">{focused}</p>
  </>
}

export default function SleepStages({ days, timezone, selectedDate, onSelectDate }) {
  const day = days.find(d => d.date === selectedDate && d.sleep)
  const sleep = day?.sleep
  const clock = at => new Intl.DateTimeFormat(dateLocale(), { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(at))
  const hasSpan = sleep && Number.isFinite(Date.parse(sleep.start)) && Number.isFinite(Date.parse(sleep.end))
  return <section className="card sleep-stages">
    <div className="row between sleep-stages-head">
      <h2>{t('Sleep stages')}</h2>
      <DatePicker label="Wake date" value={selectedDate || todayISO()} onChange={onSelectDate} />
    </div>
    {!sleep ? <p className="muted">{t('No sleep record')}</p> : <>
      {hasSpan && <p className="small muted">{t('Main sleep')} · {clock(sleep.start)}–{clock(sleep.end)} · {sleepDuration(sleep.mainMinutes ?? sleep.minutes)}</p>}
      <StageTimeline key={day.date} sleep={sleep} clock={clock} />
      {sleep.stageMinutes && <SleepStageTotals minutes={sleep.stageMinutes} />}
      {sleep.additionalSessions > 0 && <p className="small muted">{t('Additional sessions')}: {sleep.additionalSessions}</p>}
    </>}
  </section>
}
