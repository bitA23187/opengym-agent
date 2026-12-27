import { t, dateLocale } from '../lib/i18n.js'

export function formatDaysSince(days) {
  if (days == null) return t('Not trained')
  if (days === 0) return t('Today')
  if (days === 1) return t('Yesterday')
  return t('{0} days ago', days)
}

const weekday = (iso, style) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString(dateLocale(), { weekday: style, timeZone: 'UTC' })

// Body parts by day, shaded with the same .hm-c steps as the activity heatmap. Each day is a column
// that opens its workouts; the parts in `suggested` (group ids) are outlined in today's column.
export default function TrainingWeek({ week, suggested = [], onDay }) {
  const today = week.days.length - 1
  const labelOf = i => [
    weekday(week.days[i], 'long'),
    ...week.workouts[i].map(w => w.name || t('Workout')),
    i === today && suggested.length > 0 && t('Suggested today') + ': ' + week.groups.filter(g => suggested.includes(g.id)).map(g => t(g.label)).join(', '),
  ].filter(Boolean).join(' · ')
  return <>
    <div className="training-week" role="group" aria-label={t('Last 7 days')}>
      {week.groups.map((group, row) => <span key={group.id} className="training-week-part" style={{ gridRow: row + 2 }}>{t(group.label)}</span>)}
      {week.days.map((day, i) => <button type="button" key={day} className={'training-day' + (i === today ? ' is-today' : '')}
        style={{ gridColumn: i + 2 }} disabled={!week.workouts[i].length} aria-label={labelOf(i)} onClick={() => onDay(day, week.workouts[i])}>
        <span className="training-day-name">{weekday(day, 'narrow')}</span>
        {week.groups.map(group => <span key={group.id} data-week-group={group.id}
          className={'hm-c l' + group.levels[i] + (i === today && suggested.includes(group.id) ? ' is-suggested' : '')} />)}
      </button>)}
      {week.groups.map((group, row) => <span key={group.id} className={'training-week-since' + (group.daysSince == null ? ' is-never' : '')}
        style={{ gridRow: row + 2 }}>{formatDaysSince(group.daysSince)}</span>)}
    </div>
    {suggested.length > 0 && <div className="training-week-key" aria-hidden="true"><span className="hm-c is-suggested" />{t('Suggested today')}</div>}
  </>
}
