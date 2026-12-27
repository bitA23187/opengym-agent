import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { nutritionOverview } from '../lib/nutrition.js'
import { useNutritionToday } from '../lib/use-nutrition-today.js'
import CardHead from './CardHead.jsx'
import MealBars from './MealBars.jsx'
import { DayIntake, NutritionTrend, Macros, AverageNote, dayLabel, whole } from './NutritionSummary.jsx'

// Home: one day in full, today unless another column of the week is tapped.
export function NutritionTodayCard() {
  const S = useStore(s => s.S), nav = useNavigate(), today = useNutritionToday()
  const [picked, setPicked] = useState(null)
  const week = useMemo(() => nutritionOverview(S, today, 7), [S.nutritionEntries, today])
  // A picked day that has since left the week falls back to today.
  const day = week.days.find(d => d.date === picked) || week.days.at(-1)
  const goals = S.nutritionGoals || {}
  const title = day.date === today ? t('Today’s nutrition') : t('Nutrition')
  return <section className="card nutrition-card nutrition-today-card" aria-label={title}>
    <CardHead title={title} meta={<time dateTime={day.date}>{dayLabel(day.date)}</time>}
      onOpen={() => nav('/nutrition', { state: { from: '/home' } })} />
    <DayIntake day={day} goals={goals} />
    {week.days.some(d => d.meals.length > 0) &&
      <NutritionTrend overview={week} goals={goals} selected={day.date} onSelect={setPicked} />}
    {day.meals.length > 0 && <MealBars meals={day.meals} tonal />}
  </section>
}

// Stats: seven-day averages. Ranges and other nutrients live on the nutrition page.
export function NutritionWeekCard() {
  const S = useStore(s => s.S), nav = useNavigate(), today = useNutritionToday()
  const week = useMemo(() => nutritionOverview(S, today, 7, today), [S.nutritionEntries, today])
  const { calories } = week.averages
  return <section className="card nutrition-card" aria-label={t('Nutrition over the last {0} days', 7)}>
    <CardHead title={t('Nutrition')} meta={t('Last 7 days')} onOpen={() => nav('/nutrition', { state: { from: '/stats' } })} />
    {week.days.every(d => !d.meals.length) ? <p className="small muted nutrition-none">{t('Logged days will appear here and build your averages.')}</p> : <>
      <div className="nutrition-energy">
        <div className="nutrition-energy-number"><strong>{whole(calories.value)}</strong> <span>kcal</span></div>
        <AverageNote average={calories} closedDays={week.closedDays} />
      </div>
      <NutritionTrend overview={week} goals={S.nutritionGoals || {}} showReference={false} />
      <Macros totals={week.averages} />
    </>}
  </section>
}
