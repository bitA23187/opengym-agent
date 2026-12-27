import { useState, useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { uid } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import {
  NUTRIENTS, MEALS, NUTRITION_SOURCES, putMeal, removeMeal, nutritionDay, nutritionWeeks, nutritionOverview,
  mealEnergy, nutritionToday, shiftNutritionDate, addedSugarLimit,
} from '../lib/nutrition.js'
import { foodList, foodItem, cleanMealItems, itemTotals, FOOD_PREPARATION_LABELS } from '../lib/foods.js'
import { useNutritionToday } from '../lib/use-nutrition-today.js'
import { Button, Segmented } from '../components/ui.jsx'
import { confirmSheet } from '../sheets.jsx'
import DetailBack from '../components/DetailBack.jsx'
import Icon from '../components/Icon.jsx'
import DatePicker from '../components/DatePicker.jsx'
import { FoodLibraryLink } from '../components/FoodLibrary.jsx'
import MealBars, { sourceLabel } from '../components/MealBars.jsx'
import { NUTRIENT_LABELS, unitOf, number, amountOf, dayLabel, DayIntake, AverageNote, NutritionTrend } from '../components/NutritionSummary.jsx'

const goalLabel = k => (k === 'added_sugar' ? 'Added-sugars limit' : NUTRIENT_LABELS[k])
const update = fn => useStore.getState().update(fn)
const toast = msg => useUI.getState().toast(t(msg))

function MealItemField({ item, onChange, onRemove }) {
  const { food_snapshot: food } = item
  return <div className="nutrition-meal">
    <strong>{food.name}</strong>
    <p className="small muted">{t(FOOD_PREPARATION_LABELS[food.preparation] || food.preparation)} · {sourceLabel(item.source)}</p>
    <label>{t('Quantity')}
      <input className="field" type="number" min="0.001" step="any" value={item.quantity}
        onChange={e => { const quantity = Number(e.target.value); if (quantity > 0) onChange({ ...item, quantity }) }} />
    </label>
    <select className="field" aria-label={t('Food portion')} value={item.serving_id || ''}
      onChange={e => {
        const serving_id = e.target.value || undefined
        onChange({ ...item, serving_id, unit: serving_id ? 'serving' : food.basis.unit, quantity: serving_id ? 1 : food.basis.quantity })
      }}>
      <option value="">{t(food.basis.unit)}</option>
      {food.servings.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
    <Button type="button" onClick={onRemove}>{t('Remove')}</Button>
  </div>
}

function MealForm({ date: initialDate, entry, close }) {
  const [form, setForm] = useState(() => ({
    date: initialDate, meal: 'Lunch', source: 'Estimate', time: '', description: '',
    ...Object.fromEntries(NUTRIENTS.map(k => [k, ''])),
    ...entry,
  }))
  const [error, setError] = useState('')
  const [foodId, setFoodId] = useState('')
  const maxDate = useNutritionToday()
  const S = useStore(s => s.S)
  const foods = useMemo(() => foodList(S), [S.foods, S.nutritionEntries])
  const items = form.items || []
  const change = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const changeItem = (index, next) => {
    try { change('items', items.map((item, i) => (i === index ? foodItem(next) : item))) } catch (err) { setError(err.message) }
  }
  const addItem = () => {
    const food = foods.find(f => f.id === foodId)
    if (!food) return
    change('items', [...items, foodItem({ item_id: uid(), food_id: food.id, quantity: food.basis.quantity, unit: food.basis.unit }, food)])
    setFoodId('')
  }
  const save = e => {
    e.preventDefault()
    if (form.date > maxDate) { setError('Choose today or an earlier date.'); return }
    try {
      update(s => putMeal(s, entry?.id || uid(), form))
      close()
      toast('Meal saved')
    } catch (err) { setError(err.message) }
  }
  const itemValues = items.length ? itemTotals(cleanMealItems(items)) : null
  const energy = mealEnergy(itemValues || Object.fromEntries(
    NUTRIENTS.map(k => [k, form[k] === '' || form[k] == null ? null : Number(form[k])])))

  return <form onSubmit={save}>
    <h3>{t(entry ? 'Edit meal' : 'Log a meal')}</h3>
    <label className="nutrition-field">{t('Date')}
      <input className="field" type="date" required max={maxDate} value={form.date} onChange={e => change('date', e.target.value)} />
    </label>
    <label className="nutrition-field">{t('Meal')}
      <select className="field" value={form.meal} onChange={e => change('meal', e.target.value)}>
        {MEALS.map(m => <option key={m} value={m}>{t(m)}</option>)}
      </select>
    </label>
    <label className="nutrition-field">{t('Time (optional)')}
      <input className="field" type="time" value={form.time || ''} onChange={e => change('time', e.target.value)} />
    </label>
    <label className="nutrition-field">{t('Food description (optional)')}
      <textarea className="field" rows={2} maxLength={2000} value={form.description} onChange={e => change('description', e.target.value)} />
    </label>
    <label className="nutrition-field">{t('Actual eating time (with timezone)')}
      <input className="field" placeholder="2026-10-22T00:30:00+08:00" value={form.eaten_at || ''} onChange={e => change('eaten_at', e.target.value)} />
    </label>
    <h4>{t('Food items')}</h4>
    {items.map((item, index) => <MealItemField key={item.item_id} item={item}
      onChange={next => changeItem(index, next)}
      onRemove={() => change('items', items.filter((_, i) => i !== index))} />)}
    <div className="row">
      <select className="field" aria-label={t('Choose food')} value={foodId} onChange={e => setFoodId(e.target.value)}>
        <option value="">{t('Choose food')}</option>
        {foods.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <Button type="button" disabled={!foodId} onClick={addItem}>{t('Add food item')}</Button>
    </div>
    <div className="nutrition-grid">{NUTRIENTS.map(k => <label className="nutrition-field" key={k}>{t(NUTRIENT_LABELS[k])} ({unitOf(k)})
      <input className="field" type="number" min="0" max={k === 'calories' ? 30000 : 5000} step="0.1" disabled={items.length > 0}
        value={(itemValues || form)[k] ?? ''} onChange={e => change(k, e.target.value)} />
    </label>)}</div>
    <p className="small muted">{t('Alcohol is grams of pure ethanol. Enter 0 if you did not drink.')}</p>
    <p className="small muted">{t('Use the label’s added sugars if listed. Otherwise, enter the label’s sugar or total sugars.')}</p>
    {energy.derived && <p className="small muted">{t('Estimated energy from nutrients')}: {energy.value} kcal</p>}
    <label className="nutrition-field">{t('Value source')}
      <select className="field" value={form.source} onChange={e => change('source', e.target.value)}>
        {NUTRITION_SOURCES.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}
      </select>
    </label>
    {error && <p role="alert" style={{ color: 'var(--red)' }}>{t(error)}</p>}
    <Button type="submit" variant="primary">{t('Save')}</Button>{' '}
    <Button type="button" variant="ghost" onClick={close}>{t('Cancel')}</Button>
  </form>
}

export function mealSheet(date = nutritionToday(), entry = null) {
  useUI.getState().openSheet(close => <MealForm date={date} entry={entry} close={close} />)
}

function Goals({ close }) {
  const S = useStore(s => s.S), [goals, setGoals] = useState(S.nutritionGoals || {})
  const goalNutrients = NUTRIENTS.filter(k => k !== 'alcohol')
  const automaticLimit = addedSugarLimit({ calories: Number(goals.calories) })
  const save = () => {
    const clean = {}
    for (const k of goalNutrients) {
      const v = goals[k]
      if (v === '' || v == null) continue
      const n = Number(v)
      if (!Number.isFinite(n) || n < 0 || n > (k === 'calories' ? 30000 : 5000)) return toast('Enter valid non-negative nutrition values.')
      clean[k] = n
    }
    update(s => { s.nutritionGoals = clean })
    close()
  }
  return <>
    <h3>{t('Daily nutrition goals')}</h3>
    <div className="nutrition-grid">{goalNutrients.map(k => <label className="nutrition-field" key={k}>{t(goalLabel(k))} ({unitOf(k)})
      <input className="field" type="number" min="0" step="0.1" max={k === 'calories' ? 30000 : 5000} value={goals[k] ?? ''}
        placeholder={k === 'added_sugar' ? number(automaticLimit.grams) : undefined}
        onChange={e => setGoals(g => ({ ...g, [k]: e.target.value }))} />
    </label>)}</div>
    <p className="small muted">{t('Leave the added-sugars limit blank to use 10% of your calorie goal, or 50 g at 2,000 kcal.')}</p>
    <Button onClick={save}>{t('Save')}</Button>
  </>
}

function IntakeTrend({ S, today }) {
  const [range, setRange] = useState(7), [metric, setMetric] = useState('calories')
  const from = shiftNutritionDate(today, -(range - 1))
  const weeks = useMemo(() => nutritionWeeks(S, from, shiftNutritionDate(today, -1), S.weekStart ?? 1), [S.nutritionEntries, from, today, S.weekStart])
  const overview = useMemo(() => nutritionOverview(S, today, range, today), [S.nutritionEntries, today, range])
  const average = overview.averages[metric]
  return <section className="card nutrition-card nutrition-trends">
    <h2>{t('Intake trend')}</h2>
    <div role="group" aria-label={t('Date range')}>
      <Segmented className="seg-range" value={range} onChange={setRange}
        options={[7, 30, 90, 365].map(days => ({ value: days, label: t('{0} days', days) }))} />
    </div>
    <div className="chips nutrition-metric" role="group" aria-label={t('Nutrient')}>
      {NUTRIENTS.map(k => <button type="button" className={'chip' + (metric === k ? ' on' : '')} key={k}
        aria-pressed={metric === k} onClick={() => setMetric(k)}>{t(NUTRIENT_LABELS[k])}</button>)}
    </div>
    <div className="nutrition-energy nutrition-trend-summary">
      <div className="nutrition-energy-number"><strong>{amountOf(metric, average.value)}</strong> <span>{unitOf(metric)}</span></div>
      <AverageNote average={average} closedDays={overview.closedDays} />
    </div>
    <NutritionTrend overview={overview} metric={metric} range={range} goals={S.nutritionGoals || {}} />
    {weeks.length > 0 && <details className="nutrition-weekly">
      <summary>{t('Weekly average')}<Icon name="chevronDown" /></summary>
      <div className="nutrition-week-list">{weeks.slice().reverse().map(w => <div className="nutrition-week-row" key={w.week}>
        <time dateTime={w.week}>{dayLabel(w.week)}</time>
        <span className="muted">{t('{0} days', w.averages[metric].days)}</span>
        <strong>{amountOf(metric, w.averages[metric].value)} <small>{unitOf(metric)}</small></strong>
      </div>)}</div>
    </details>}
  </section>
}

function GoalList({ goals = {} }) {
  const sugarLimit = addedSugarLimit(goals)
  const edit = () => useUI.getState().openSheet(close => <Goals close={close} />)
  return <section className="card nutrition-card">
    <div className="nutrition-section-head">
      <h2>{t('Daily nutrition goals')}</h2>
      <Button size="sm" variant="ghost" icon="pencil" onClick={edit}>{t('Edit')}</Button>
    </div>
    <dl className="nutrition-goals">{NUTRIENTS.filter(k => k !== 'alcohol').map(k => <div key={k}>
      <dt>{t(goalLabel(k))}{k === 'added_sugar' && sugarLimit.source !== 'custom' &&
        <small>{t(sugarLimit.source === 'energy_goal' ? '10% of calorie goal' : 'Based on 2,000 kcal')}</small>}</dt>
      <dd><strong>{amountOf(k, k === 'added_sugar' ? sugarLimit.grams : goals[k])}</strong> {unitOf(k)}</dd>
    </div>)}</dl>
  </section>
}

export default function Nutrition() {
  const S = useStore(s => s.S), today = useNutritionToday(), [selectedDate, setSelectedDate] = useState(null)
  const date = selectedDate ?? today
  const setDate = value => setSelectedDate(value === today ? null : value)
  const day = useMemo(() => nutritionDay(S, date), [S.nutritionEntries, date])
  const confirmDelete = entry => confirmSheet({
    title: t('Delete meal?'),
    message: t('This removes this intake record.'),
    onConfirm: () => update(s => removeMeal(s, entry.id)),
  })
  return <div className="narrow nutrition-page">
    <div className="hdr">
      <DetailBack />
      <div style={{ flex: 1 }}><h1>{t('Nutrition')}</h1></div>
      <button className="iconbtn" aria-label={t('Log a meal')} title={t('Log a meal')} onClick={() => mealSheet(date)}><Icon name="plus" /></button>
    </div>
    <section className="card nutrition-card nutrition-daily" aria-label={t('Recorded intake')}>
      <div className="nutrition-date-nav" role="group" aria-label={t('Date')}>
        <Button type="button" variant="ghost" icon="chevronLeft" aria-label={t('Previous day')} onClick={() => setDate(shiftNutritionDate(date, -1))} />
        <DatePicker value={date} max={today} onChange={value => { if (value <= today) setDate(value) }} />
        <Button type="button" variant="ghost" icon="chevronRight" aria-label={t('Next day')} disabled={date >= today} onClick={() => setDate(shiftNutritionDate(date, 1))} />
      </div>
      <DayIntake day={day} goals={S.nutritionGoals || {}} />
      {day.meals.length > 0 && <MealBars meals={day.meals} showFoods onEdit={entry => mealSheet(date, entry)} onDelete={confirmDelete} />}
    </section>
    <FoodLibraryLink />
    <IntakeTrend S={S} today={today} />
    <GoalList goals={S.nutritionGoals} />
  </div>
}
