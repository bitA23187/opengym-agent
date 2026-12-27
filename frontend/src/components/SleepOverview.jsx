import { useState } from 'react'
import { t } from '../lib/i18n.js'
import { fmtDateRange, todayISO } from '../lib/format.js'
import { Segmented } from './ui.jsx'
import CardHead from './CardHead.jsx'
import { SLEEP_STAGES } from '../lib/sleep-chart.js'
import { sleepAverage, sleepCalendar, sleepDuration, sleepScheduleSegments } from '../lib/sleep-overview.js'
import './SleepStages.css'

const shortDate = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`
const dayLabel = day => `${day.date} · ${day.sleep ? sleepDuration(day.sleep.minutes) : t('No sleep record')}`

// `compact` is the Stats card: the title opens the detail page and the chart keeps to stages.
export default function SleepOverview({ days, timezone, endDate = todayISO(), selectedDate, onSelectDate, period: suppliedPeriod, onPeriodChange, compact = false, onOpen }) {
  const [localPeriod, setLocalPeriod] = useState(7)
  const [mode, setMode] = useState('stages')
  const period = suppliedPeriod || localPeriod
  const calendar = sleepCalendar(days, endDate, period)
  const average = sleepAverage(calendar)
  const selected = calendar.find(d => d.date === selectedDate) || calendar.filter(d => d.sleep).at(-1) || calendar.at(-1)
  const pick = date => onSelectDate?.(date)
  const changePeriod = n => { setLocalPeriod(n); onPeriodChange?.(n); pick('') }

  const chartDays = calendar.map(day => ({ ...day, segments: sleepScheduleSegments(day, timezone) }))
  const segments = chartDays.flatMap(d => d.segments)
  const low = Math.min(360, ...segments.map(s => Math.floor(s.from / 240) * 240))
  const high = Math.max(1200, ...segments.map(s => Math.ceil(s.to / 240) * 240))
  const y = offset => 12 + (offset - low) / (high - low) * 164
  const maxHours = Math.max(12, ...calendar.map(d => Math.ceil((d.sleep?.minutes || 0) / 60 / 4) * 4))
  const width = 300 / period
  const x = i => 8 + i * width

  const pickNearestColumn = e => {
    if (e.target.closest?.('[data-sleep-day]')) return
    const box = e.currentTarget.getBoundingClientRect()
    const px = (e.clientX - box.left) / box.width * 360
    if (px >= 8 && px < 308) pick(calendar[Math.min(period - 1, Math.floor((px - 8) / width))].date)
  }
  const onColumnKey = (e, i) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(calendar[i].date) }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = calendar[Math.max(0, Math.min(period - 1, i + (e.key === 'ArrowLeft' ? -1 : 1)))].date
    pick(next)
    e.currentTarget.parentNode.querySelector(`[data-sleep-day="${next}"]`)?.focus()
  }

  return <section className="card sleep-stages sleep-overview" aria-label={t('Sleep overview')}>
    <CardHead title={t(compact ? 'Sleep and recovery' : 'Sleep overview')} onOpen={compact ? onOpen : undefined} />
    <div className="sleep-figures">
      <div aria-live="polite">
        <span className="small muted">{selected && fmtDateRange(selected.date, selected.date, true)}</span>
        <strong className="sleep-daily-value">{selected?.sleep ? sleepDuration(selected.sleep.minutes) : '–'}</strong>
        <span className="small muted sleep-day-detail">{t(selected?.sleep ? 'Time asleep' : 'No sleep record')}</span>
      </div>
      <div>
        <span className="small muted">{t('Average')}</span>
        <strong>{average.minutes == null ? '–' : sleepDuration(average.minutes)}</strong>
        {average.count < period && <span className="small muted">{t('{0} of {1} days recorded', average.count, period)}</span>}
      </div>
    </div>
    <div className="sleep-controls">
      <div className="sleep-period" role="group" aria-label={t('Sleep display period')}>
        <Segmented className="seg-range" value={period} onChange={changePeriod} options={[{ value: 7, label: t('7 days') }, { value: 30, label: t('30 days') }]} />
      </div>
      {!compact && <div className="sleep-mode" role="group" aria-label={t('Sleep chart type')}>
        <Segmented className="seg-range" value={mode} onChange={setMode} options={[{ value: 'stages', label: t('Sleep stages') }, { value: 'duration', label: t('Duration') }]} />
      </div>}
    </div>
    <svg className="sleep-multiday-chart" viewBox="0 0 360 208" role="group" aria-label={t(mode === 'duration' ? 'Daily sleep duration chart' : 'Multi-day sleep stages chart')} onClick={pickNearestColumn}>
      {mode === 'duration' ? Array.from({ length: maxHours / 4 + 1 }, (_, i) => {
        const cy = 176 - i * 4 / maxHours * 164
        return <g key={i}><line x1="8" x2="308" y1={cy} y2={cy} className="sleep-grid" /><text x="317" y={cy + 4}>{i * 4} {t('h')}</text></g>
      }) : Array.from({ length: Math.floor((high - low) / 240) + 1 }, (_, i) => {
        const offset = low + i * 240
        const hours = ((offset + 720) / 60 % 24 + 24) % 24
        return <g key={i}><line x1="8" x2="308" y1={y(offset)} y2={y(offset)} className="sleep-grid" /><text x="317" y={y(offset) + 4}>{String(hours).padStart(2, '0')}:00</text></g>
      })}
      {chartDays.map((day, i) => {
        const isSelected = day.date === selected?.date
        const barHeight = day.sleep ? day.sleep.minutes / 60 / maxHours * 164 : 0
        return <g key={day.date} data-sleep-day={day.date} role="button" tabIndex="0" aria-label={dayLabel(day)} aria-pressed={isSelected}
          onFocus={() => pick(day.date)} onClick={() => pick(day.date)} onKeyDown={e => onColumnKey(e, i)}>
          <title>{dayLabel(day)}</title>
          <rect x={x(i)} y="4" width={width} height="180" rx="4" className={isSelected ? 'sleep-column-selected' : 'sleep-column-hit'} />
          {mode === 'duration' && day.sleep && <rect x={x(i) + width * .22} y={176 - barHeight} width={width * .56} height={barHeight} rx={Math.min(3, width * .2)} className="sleep-duration-column" />}
          {mode === 'stages' && day.segments.map((s, j) => <rect key={j} x={x(i) + width * .22} y={y(s.from)} width={width * .56} height={Math.max(.65, y(s.to) - y(s.from))} rx={Math.min(2, width * .15)} className={`sleep-${s.category}`} />)}
          {!day.sleep && <text x={x(i) + width / 2} y="174" textAnchor="middle" className="sleep-missing">·</text>}
          {(period === 7 || [0, 6, 13, 20, period - 1].includes(i)) && <text x={x(i) + width / 2} y="201" textAnchor="middle">{shortDate(day.date)}</text>}
        </g>
      })}
    </svg>
    {mode === 'stages' && segments.length > 0 && <div className="sleep-overview-legend">
      {SLEEP_STAGES.filter(([key]) => key !== 'asleepUnspecified' || segments.some(s => s.category === key))
        .map(([key, label]) => <span key={key}><i className={`sleep-${key}`} />{t(label)}</span>)}
    </div>}
    {mode === 'stages' && average.count > 0 && segments.length === 0 && <p className="small muted">{t('Stage details were not uploaded. Sync sleep again to include them.')}</p>}
    {average.count === 0 && <p className="small muted">{t('No sleep records yet.')}</p>}
  </section>
}
