import { FOOD_NUTRIENTS,assertAddedSugarWithinCarbs,cleanMealItems,itemTotals } from './foods.js'

// A nutrition day runs from 05:00 to 04:59 in the device's local timezone.
// Calendar arithmetic preserves the boundary across daylight-saving changes.
export function nutritionToday(now = new Date()) {
  const date = new Date(now)
  if (date.getHours() < 5) date.setDate(date.getDate() - 1)
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
}
export function shiftNutritionDate(date, days) {
  const next = new Date(date + 'T12:00:00Z')
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}
// Meals are independently stamped map entries. Cleared entries remain as tombstones.
export const NUTRIENTS = FOOD_NUTRIENTS
export const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Daily total']
export const NUTRITION_SOURCES = ['Estimate', 'Label', 'Weighed estimate', 'GPT estimate']
export const validNutritionDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && Number.isFinite(Date.parse(d)) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d
export function cleanMeal(input) {
  if (!validNutritionDate(input.date) || !MEALS.includes(input.meal)) throw Error('Choose a valid date and meal.')
  if (input.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) throw Error('Choose a valid meal time.')
  const items=input.items?.length?cleanMealItems(input.items):null
  const totals=items?itemTotals(items):null
  if(items&&input.meal==='Daily total')throw Error('Food items belong to meals, not a daily total.')
  const out = { ...(items?{items}:{}),...((items?items.some(i=>i.food_snapshot.alcohol_unknown):input.alcohol_unknown)?{alcohol_unknown:true}:{}),date: input.date, meal: input.meal, time: input.time || '', description: String(input.description || '').trim().slice(0, 2000), source: NUTRITION_SOURCES.includes(input.source) ? input.source : 'Estimate' }
  for (const k of NUTRIENTS) {
    const v = totals?totals[k]:input[k]
    if (v == null || v === '') out[k] = null
    else {
      const n = typeof v === 'number' ? v : Number(v)
      if (!Number.isFinite(n) || n < 0 || n > (k === 'calories' ? 30000 : 5000)) throw Error('Enter valid non-negative nutrition values.')
      out[k] = Math.round(n * 10) / 10
    }
  }
  assertAddedSugarWithinCarbs(out)
  if(input.eaten_at) {
    const timestamp=Date.parse(input.eaten_at)
    if(!validNutritionDate(input.eaten_at.slice(0,10))||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(input.eaten_at)||!Number.isFinite(timestamp))throw Error('Actual eating time requires an explicit timezone offset.')
    out.eaten_at=input.eaten_at
  }
  out.log_date=out.date
  if (!items&&!out.alcohol_unknown&&!NUTRIENTS.some(k => out[k] != null)) throw Error('Enter at least one nutrition value.')
  return out
}
function projectMeal(id, e) {
  // Recalculate the alcohol projection of older structured meals without rewriting history.
  const alcohol = e.items?.length ? itemTotals(e.items).alcohol : null
  return { ...e, ...(alcohol != null ? { alcohol: Math.round(alcohol * 10) / 10 } : {}), id }
}
// Meals are listed in the order they were eaten. One without a time takes the usual hour of its name.
const USUAL_TIME = { Breakfast: '08:00', Lunch: '12:00', Dinner: '18:30', Snack: '21:00', 'Daily total': '05:00' }
function eatenMinute({ date, meal, time, eaten_at }) {
  const clock = eaten_at ? eaten_at.slice(11, 16) : time || USUAL_TIME[meal]
  const minute = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))
  // Before 05:00 the calendar is already on the next day, which only `eaten_at` spells out.
  const days = eaten_at ? (Date.parse(eaten_at.slice(0, 10)) - Date.parse(date)) / 86400000 : minute < 300 ? 1 : 0
  return days * 1440 + minute
}
const byMealOrder = (a, b) => eatenMinute(a) - eatenMinute(b) || a.id.localeCompare(b.id)
export function mealsOn(S, date) {
  return Object.entries(S?.nutritionEntries || {})
    .filter(([, e]) => e?.date === date && MEALS.includes(e.meal))
    .map(([id, e]) => projectMeal(id, e))
    .sort(byMealOrder)
}
// Alcohol completeness is explicit; names never determine nutrition values.
const alcoholComplete = e => e.alcohol_unknown !== true && !e.items?.some(i => i.food_snapshot?.alcohol_unknown === true)
export const addedSugarComplete = e => Number.isFinite(e.added_sugar) && (!e.items?.length || e.items.every(i => Number.isFinite(i.nutrients?.added_sugar)))

// Taiwan HPA reference: 10% of daily energy at 4 kcal per gram.
export function addedSugarLimit(goals = {}) {
  if (Number.isFinite(goals?.added_sugar) && goals.added_sugar >= 0) return { grams: goals.added_sugar, source: 'custom' }
  const hasEnergyGoal = Number.isFinite(goals?.calories) && goals.calories > 0
  const energy = hasEnergyGoal ? goals.calories : 2000
  const grams = energy * 0.10 / 4
  return { grams: Math.round(grams * 10) / 10, source: hasEnergyGoal ? 'energy_goal' : '2000_kcal_reference' }
}
export function mealEnergy(e) {
  if (e.calories != null) return { value: e.calories, derived: false }
  // Alcohol must be explicitly recorded, including zero, before deriving total energy.
  if (['protein', 'carbs', 'fat', 'alcohol'].some(k => e[k] == null) || e.items?.some(i => i.nutrients?.alcohol == null || !Number.isFinite(i.nutrients.alcohol))) return { value: null, derived: false }
  return { value: Math.round((4 * e.protein + 4 * e.carbs + 9 * e.fat + 7 * e.alcohol) * 10) / 10, derived: true }
}
function nutritionDayFromMeals(date, meals) {
  const conflict = meals.some(e => e.meal === 'Daily total') && meals.length > 1
  const totals = Object.fromEntries(NUTRIENTS.map(k => {
    const values = meals.map(e => k === 'calories' ? mealEnergy(e).value : k === 'alcohol' && e[k] == null && alcoholComplete(e) ? 0 : e[k])
    const known = values.filter(v => v != null && Number.isFinite(v))
    const complete = k === 'alcohol' ? meals.every(alcoholComplete) : k === 'added_sugar' ? meals.every(addedSugarComplete) : true
    return [k, { value: known.length && !conflict ? Math.round(known.reduce((a, b) => a + b, 0) * 10) / 10 : null, known: !!meals.length && known.length === meals.length && !conflict && complete }]
  }))
  return { date, meals, totals, conflict }
}
export function nutritionDay(S, date) {
  return nutritionDayFromMeals(date, mealsOn(S, date))
}
export const mealTotals = entry => nutritionDayFromMeals(entry.date, [entry]).totals
export function putMeal(S, id, input, now = Date.now()) {
  const entry = cleanMeal(input)
  const others = mealsOn(S, entry.date).filter(e => e.id !== id)
  if (others.some(e => e.meal === 'Daily total') || entry.meal === 'Daily total' && others.length) throw Error('Use either meal entries or one daily total. Remove the existing entries first.')
  S.nutritionEntries = { ...S.nutritionEntries, [id]: { ...entry, _ts: now } }
}
export function removeMeal(S, id, now = Date.now()) {
  S.nutritionEntries = { ...S.nutritionEntries, [id]: { _ts: now } }
}
function indexMeals(S, from, to) {
  const byDate = new Map()
  for (const [id, e] of Object.entries(S?.nutritionEntries || {})) {
    if (!e?.date || e.date < from || e.date > to || !MEALS.includes(e.meal)) continue
    let list = byDate.get(e.date)
    if (!list) { list = []; byDate.set(e.date, list) }
    list.push(projectMeal(id, e))
  }
  for (const list of byDate.values()) list.sort(byMealOrder)
  return byDate
}
export function nutritionRange(S, from, to) {
  const byDate = indexMeals(S, from, to)
  return [...byDate.keys()].sort().map(d => nutritionDayFromMeals(d, byDate.get(d)))
}

function nutrientAverage(days, nutrient) {
  // A partial added-sugars total is a lower bound, so exclude it from daily averages.
  const totals = days.map(d => d.totals[nutrient]).filter(total => total.value != null && (nutrient !== 'added_sugar' || total.known))
  return { value: totals.length ? Math.round(totals.reduce((n, total) => n + total.value, 0) / totals.length * 10) / 10 : null, days: totals.length }
}

// Means use recorded values; missing dates/nutrients are unknown, never zero.
export function nutritionWeeks(S, from, to, weekStart = 1) {
  const weeks = new Map()
  for (const day of nutritionRange(S, from, to)) {
    const date = new Date(day.date + 'T12:00:00Z')
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() - weekStart + 7) % 7)
    const key = date.toISOString().slice(0, 10)
    if (!weeks.has(key)) weeks.set(key, [])
    weeks.get(key).push(day)
  }
  return [...weeks].map(([week, days]) => ({ week, loggedDays: days.length,
    averages: Object.fromEntries(NUTRIENTS.map(k => [k, nutrientAverage(days, k)])) }))
}

// A fixed calendar window preserves missing days; averages retain per-nutrient coverage.
// `openDay` is the nutrition day still in progress: listed with the others, but a half-eaten day
// would pull every average down, so it is left out of them.
export function nutritionOverview(S, endDate, length = 7, openDay = null) {
  const end = Date.parse(endDate + 'T12:00:00Z')
  const start = new Date(end - (length - 1) * 86400000).toISOString().slice(0, 10)
  const byDate = indexMeals(S, start, endDate)
  const days = Array.from({ length }, (_, i) => {
    const d = new Date(end - (length - 1 - i) * 86400000).toISOString().slice(0, 10)
    return nutritionDayFromMeals(d, byDate.get(d) || [])
  })
  const closedDays = days.filter(d => d.date !== openDay)
  const averages = Object.fromEntries(NUTRIENTS.map(k => [k, nutrientAverage(closedDays, k)]))
  return { days, averages, closedDays: closedDays.length }
}
