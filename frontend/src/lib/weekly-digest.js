// The weekly summary: average intake, the muscle groups trained and the usual ones left out. The
// Home recap (lib/recap.js) shows these numbers, and S.reminder.digest sends them on the first day
// of the week: as a web push from the server (api/plugin/weekly-digest.js, which imports this
// file) or as a native local notification (lib/mobile.js).
import { t, tn, dateLocale } from './i18n-core.js'
import { fmtDate, fmtNum } from './format.js'
import { nutritionOverview, shiftNutritionDate } from './nutrition.js'
import { trainedGroups } from './training-recency.js'

const SEND_HOUR = 9
// A server that was down at nine still sends it, but not in the afternoon.
const SEND_UNTIL_HOUR = 12
const DAY_MS = 86400000

/** The seven days before `date`, which is the first day of the week that follows them. */
export const weekBefore = date => ({ from: shiftNutritionDate(date, -7), to: shiftNutritionDate(date, -1) })

/** The numbers of a period. `openDay` is the nutrition day still in progress, if any. */
export function periodDigest(S, { from, to }, openDay = null) {
  const length = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1
  const { calories, protein } = nutritionOverview(S, to, length, openDay).averages
  return { calories, protein, ...trainedGroups(S?.workouts, from, to) }
}

export const hasIntake = ({ calories, protein }) => calories.days > 0 || protein.days > 0

export function intakeLine({ calories, protein }) {
  const parts = [
    calories.value != null && `${fmtNum(Math.round(calories.value))} kcal`,
    protein.value != null && `${t('Protein')} ${fmtNum(Math.round(protein.value))} g`,
  ].filter(Boolean)
  return parts.length ? t('Daily average: {0}', parts.join(' · ')) : null
}

const groupList = groups =>
  new Intl.ListFormat(dateLocale(), { style: 'short', type: 'conjunction' }).format(groups.map(g => t(g.label)))
export const trainedLine = ({ trained }) => (trained.length ? t('Trained: {0}', groupList(trained)) : null)
export const missedLine = ({ missed }) => (missed.length ? t('Not trained: {0}', groupList(missed)) : null)

/**
 * The notification for the week before `date`, or null when nothing was logged in it. Written
 * before that week is over, it names the last day it knows about.
 */
export function digestMessage(S, date, openDay = null) {
  const period = weekBefore(date)
  const digest = periodDigest(S, period, openDay)
  if (!digest.workoutsCount && !hasIntake(digest)) return null
  const training = [tn('{0} workout', '{0} workouts', digest.workoutsCount), trainedLine(digest)].filter(Boolean).join(' · ')
  return {
    title: openDay && openDay <= period.to ? t('Weekly summary, data up to {0}', fmtDate(openDay)) : t('Weekly summary'),
    body: [intakeLine(digest), training, missedLine(digest)].filter(Boolean).join('\n'),
  }
}

/** Whether the server owes the summary now, on the user's own clock. */
export function digestDue({ weekday, hhmm }, weekStart) {
  const hour = Number(hhmm.slice(0, 2))
  return weekday === weekStart && hour >= SEND_HOUR && hour < SEND_UNTIL_HOUR
}

/** The next time the phone shows the summary. */
export function nextDigestAt(now, weekStart) {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), SEND_HOUR)
  at.setDate(at.getDate() + (weekStart - at.getDay() + 7) % 7)
  if (at <= now) at.setDate(at.getDate() + 7)
  return at
}
