// Shared pieces of the nutrition screens. `totals` is what lib/nutrition.js returns for a day or a
// meal: { protein: { value, known } }, where a value with `known: false` is a lower bound.
import { t, dateLocale } from '../lib/i18n.js'
import { nutritionToday, addedSugarLimit } from '../lib/nutrition.js'
import LineChart from './LineChart.jsx'
import './Nutrition.css'

export const NUTRIENT_LABELS = {
  calories: 'Calories',
  protein: 'Protein',
  carbs: 'Carbohydrates',
  fat: 'Fat',
  alcohol: 'Alcohol',
  added_sugar: 'Added sugars',
}
export const MACROS = ['protein', 'carbs', 'fat']
export const macroLabel = k => t(k === 'carbs' ? 'Carbs' : NUTRIENT_LABELS[k])
export const unitOf = k => (k === 'calories' ? 'kcal' : 'g')

export const number = (value, digits = 1) =>
  value == null ? '–' : Number(value).toLocaleString(undefined, { maximumFractionDigits: digits })
export const whole = value => number(value, 0)
export const amountOf = (metric, value) => (metric === 'calories' ? whole(value) : number(value))
const atLeast = ({ value, known }) => (value != null && known === false ? '≥' : '')
export const recorded = (metric, total) => atLeast(total) + amountOf(metric, total.value)
export const wholeGrams = total => atLeast(total) + whole(total.value)

export const dayLabel = (iso, options = { month: 'short', day: 'numeric' }) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString(dateLocale(), { ...options, timeZone: 'UTC' })

const isGoal = goal => Number.isFinite(goal) && goal > 0

// A bar towards the goal. Past it, the striped end is the amount over.
function GoalProgress({ nutrient, total, goal }) {
  if (!isGoal(goal) || total.value == null) return null
  const over = total.value - goal
  return <div className={'nutrition-goal-progress nutrition-' + nutrient}>
    <progress className="nutrition-progress" max={goal} value={Math.min(goal, total.value)}
      aria-label={t(NUTRIENT_LABELS[nutrient])}
      aria-valuetext={`${recorded(nutrient, total)} / ${amountOf(nutrient, goal)} ${unitOf(nutrient)}`} />
    {over > 0 && <span className="nutrition-excess" aria-hidden="true" style={{ width: over / total.value * 100 + '%' }} />}
  </div>
}

/** Grams of the three macronutrients, each with its progress where a goal is given. */
export function Macros({ totals, goals = {} }) {
  return <dl className="nutrition-macros">{MACROS.map(k => <div key={k} className={'nutrition-' + k}>
    <dt>{macroLabel(k)}</dt>
    <dd>
      <strong>{wholeGrams(totals[k])}</strong> {isGoal(goals[k]) ? `/ ${whole(goals[k])} g` : 'g'}
      <GoalProgress nutrient={k} total={totals[k]} goal={goals[k]} />
    </dd>
  </div>)}</dl>
}

function energyLeft(value, goal) {
  const diff = Math.round(value - goal)
  const text = diff > 0 ? '{0} {1} above reference' : diff < 0 ? '{0} {1} below reference' : 'At reference goal'
  return t(text, whole(Math.abs(diff)), 'kcal')
}

export function NutritionTotals({ day, goals = {} }) {
  const { calories: energy, alcohol, added_sugar: sugar } = day.totals
  const goal = isGoal(goals.calories) ? goals.calories : null
  const sugarLimit = addedSugarLimit(goals).grams
  return <div className="nutrition-summary">
    <div className="nutrition-energy">
      <div className="nutrition-energy-number">
        <strong>{recorded('calories', energy)}</strong> <span>{goal ? `/ ${whole(goal)} kcal` : 'kcal'}</span>
      </div>
      {goal && energy.known && <span className="nutrition-energy-left" data-over={energy.value > goal || undefined}>{energyLeft(energy.value, goal)}</span>}
    </div>
    <GoalProgress nutrient="calories" total={energy} goal={goal} />
    <Macros totals={day.totals} goals={goals} />
    <div className="nutrition-extras">
      <span data-over={sugar.value > sugarLimit || undefined}>{t(NUTRIENT_LABELS.added_sugar)} <strong>{recorded('added_sugar', sugar)}</strong> / {number(sugarLimit)} g</span>
      {alcohol.value > 0 && <span className="nutrition-alcohol">{t(NUTRIENT_LABELS.alcohol)} <strong>{recorded('alcohol', alcohol)}</strong> g</span>}
    </div>
  </div>
}

/** What a day adds up to, or that nothing was logged. */
export function DayIntake({ day, goals }) {
  if (!day.meals.length) return <p className="small muted nutrition-none">{t('No intake recorded for this date.')}</p>
  if (day.conflict) return <p role="alert">{t('Daily total overlaps with meal entries. Resolve before using totals.')}</p>
  return <NutritionTotals day={day} goals={goals} />
}

/** What an average covers; the day count only when some days are missing. */
export function AverageNote({ average, closedDays }) {
  return <span className="nutrition-coverage">{t('Average')} · {t('without today')}
    {average.days < closedDays && <><br />{t('{0} / {1} recorded days', average.days, closedDays)}</>}
  </span>
}

// Seven days as columns, longer ranges as a line. With `onSelect` each column is a button and
// `selected` is the date the rest of the card shows.
export function NutritionTrend({ overview, metric = 'calories', range = 7, goals = {}, showReference = true, selected, onSelect }) {
  const sugar = metric === 'added_sugar'
  const goal = sugar ? addedSugarLimit(goals).grams : metric !== 'alcohol' && isGoal(goals[metric]) ? goals[metric] : null
  const reference = goal == null ? null
    : sugar ? t('Daily limit {0} {1}', amountOf(metric, goal), unitOf(metric))
      : `${t('Goal')} ${amountOf(metric, goal)} ${unitOf(metric)}`
  const amount = total => (total.value == null ? t('Not recorded') : `${recorded(metric, total)} ${unitOf(metric)}`)
  const caption = showReference && reference && <p className="small muted nutrition-trend-reference">{reference}</p>

  if (range > 7) {
    const points = overview.days.filter(d => d.totals[metric].value != null).map(d => ({
      t: Date.parse(d.date + 'T12:00:00'),
      y: d.totals[metric].value,
      d: d.date,
      note: d.totals[metric].known ? undefined : amount(d.totals[metric]),
    }))
    return <>{caption}<LineChart goal={goal} goalColor="var(--label-2)" points={points} unit={unitOf(metric)} /></>
  }

  const max = Math.max(1, goal == null ? 0 : goal * 1.15, ...overview.days.map(d => d.totals[metric].value || 0))
  const today = nutritionToday()
  const label = d => `${dayLabel(d.date)} · ${amount(d.totals[metric])}`
  const stateOf = d => (d.date === selected ? 'is-selected' : undefined)
  const columns = <>
    <div className="nutrition-trend-values" aria-hidden="true">
      {overview.days.map(d => <span key={d.date} className={stateOf(d)}>{recorded(metric, d.totals[metric])}</span>)}
    </div>
    <div className="nutrition-trend-plot" aria-hidden="true">
      {goal != null && <span className="nutrition-trend-goal" />}
      {overview.days.map(d => {
        const { value } = d.totals[metric]
        return <div className="nutrition-trend-day" key={d.date} title={onSelect ? undefined : label(d)}>
          {value == null ? <span className="nutrition-trend-missing" />
            : <span className={'nutrition-trend-bar ' + (stateOf(d) || '')} style={{ height: value / max * 100 + '%' }}>
              {goal != null && value > goal && <span className="nutrition-excess" style={{ height: (value - goal) / value * 100 + '%' }} />}
            </span>}
        </div>
      })}
    </div>
    <div className="nutrition-trend-dates" aria-hidden="true">
      {overview.days.map(d => <span key={d.date} className={stateOf(d)}>
        {d.date === today ? t('Today') : dayLabel(d.date, { weekday: 'short' })}
      </span>)}
    </div>
  </>
  const position = goal == null ? undefined : { '--nutrition-goal-position': goal / max }
  if (onSelect) return <div className={'nutrition-trend is-selectable' + (selected === today ? '' : ' has-pick')} role="group" aria-label={t('Last 7 days')} style={position}>
    {columns}
    <div className="nutrition-trend-picks">{overview.days.map(d => <button type="button" key={d.date}
      aria-label={label(d)} aria-pressed={d.date === selected} onClick={() => onSelect(d.date)} />)}</div>
  </div>
  return <>{caption}
    <div className="nutrition-trend" role="img" style={position}
      aria-label={[reference, t(NUTRIENT_LABELS[metric]), ...overview.days.map(label)].filter(Boolean).join(' · ')}>{columns}</div>
  </>
}
