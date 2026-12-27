// The meals of a day as horizontal bars: the length compares their energy, the parts split it into
// protein, carbohydrates and fat. A tap opens the meal with its foods.
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { mealTotals } from '../lib/nutrition.js'
import { NUTRIENT_LABELS, MACROS, macroLabel, number, wholeGrams, recorded, amountOf, dayLabel } from './NutritionSummary.jsx'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

export const sourceLabel = source => t(source === 'Label' ? 'Nutrition label' : source)

const clockOf = ({ time, eaten_at }) => (eaten_at ? eaten_at.slice(11, 16) : time)

function eatenAt(entry) {
  const day = entry.eaten_at?.slice(0, 10)
  return !day || day === entry.date ? clockOf(entry) : `${dayLabel(day)} · ${clockOf(entry)}`
}

function MealTime({ entry, children }) {
  return children ? <time className="meal-time" dateTime={entry.eaten_at || entry.time}>{children}</time> : null
}

const portionOf = ({ food_snapshot: food, quantity, unit, serving_id }) =>
  `${number(quantity, 3)} ${food.servings?.find(serving => serving.id === serving_id)?.name || t(unit)}`

const KCAL_PER_GRAM = { protein: 4, carbs: 4, fat: 9, alcohol: 7 }

// In per cent of the longest bar. Below it a part is about as narrow as the gap beside it.
const MIN_PART = 2

/** One bar split by the energy each macronutrient supplies. */
function MacroBar({ totals, width = 100 }) {
  const parts = Object.entries(KCAL_PER_GRAM)
    .map(([nutrient, kcal]) => ({ nutrient, energy: (totals[nutrient].value || 0) * kcal }))
    .filter(part => part.energy > 0)
  const sum = parts.reduce((total, part) => total + part.energy, 0)
  const largest = Math.max(...parts.map(part => part.energy))
  const shown = parts.filter(({ energy }) => energy === largest || energy / sum * width >= MIN_PART)
  return <span className="macro-bar" aria-hidden="true" style={{ width: width + '%' }}>
    {shown.map(({ nutrient, energy }) => <span key={nutrient} className={'nutrition-' + nutrient} style={{ flexGrow: energy }} />)}
  </span>
}

function MacroFigures({ totals }) {
  return <dl className="macro-figures">{MACROS.map(k => <div key={k} className={'nutrition-' + k}>
    <dt className="macro-key">{macroLabel(k)}</dt>
    <dd><strong>{wholeGrams(totals[k])}</strong> g</dd>
  </div>)}</dl>
}

function FoodTable({ foods }) {
  return <table className="meal-table">
    <thead><tr>
      <td />
      <th scope="col">kcal</th>
      {MACROS.map(k => <th scope="col" key={k}>{macroLabel(k)}</th>)}
    </tr></thead>
    <tbody>{foods.map(item => <tr key={item.item_id}>
      <th scope="row">{item.food_snapshot.name}<small>{portionOf(item)}</small></th>
      <td>{amountOf('calories', item.nutrients?.calories)}</td>
      {MACROS.map(k => <td key={k}>{number(item.nutrients?.[k])}</td>)}
    </tr>)}</tbody>
  </table>
}

function MealDetails({ entry, close, onEdit, onDelete }) {
  const { meal, description, source } = entry
  const totals = mealTotals(entry)
  const foods = entry.items || []
  const facts = [
    totals.added_sugar.value != null && [t(NUTRIENT_LABELS.added_sugar), `${recorded('added_sugar', totals.added_sugar)} g`],
    totals.alcohol.value > 0 && [t(NUTRIENT_LABELS.alcohol), `${recorded('alcohol', totals.alcohol)} g`],
    source && [t('Value source'), sourceLabel(source)],
  ].filter(Boolean)
  const leaveFor = action => () => { close(); action() }
  return <div className="meal-details">
    <h3>{t(meal)} <MealTime entry={entry}>{eatenAt(entry)}</MealTime></h3>
    <div className="nutrition-energy-number"><strong>{recorded('calories', totals.calories)}</strong> <span>kcal</span></div>
    <MacroBar totals={totals} />
    <MacroFigures totals={totals} />
    {/* The description of a meal with foods says the same as the table, so it waits in Details. */}
    {foods.length > 0 ? <FoodTable foods={foods} /> : description && <p className="meal-description">{description}</p>}
    <details className="meal-more">
      <summary>{t('Details')}<Icon name="chevronDown" /></summary>
      {foods.length > 0 && description && <p className="meal-description">{description}</p>}
      <dl className="meal-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {onEdit && <div className="meal-actions">
        <Button size="sm" icon="pencil" onClick={leaveFor(onEdit)}>{t('Edit')}</Button>
        <Button size="sm" icon="trash" variant="danger" onClick={leaveFor(onDelete)}>{t('Delete')}</Button>
      </div>}
    </details>
  </div>
}

const eatenIn = ({ items, description }) =>
  (items?.length ? items.map(item => `${item.food_snapshot.name} ${portionOf(item)}`).join(' · ') : description)

// `showFoods` lists what each meal was under its bar; `tonal` draws the parts in shades of the accent.
// Without `onEdit` the sheet only shows the meal.
export default function MealBars({ meals, showFoods = false, tonal = false, onEdit, onDelete }) {
  const rows = meals.map(entry => ({ entry, totals: mealTotals(entry) }))
  const most = Math.max(1, ...rows.map(row => row.totals.calories.value || 0))
  const open = entry => useUI.getState().openSheet(close => <MealDetails entry={entry} close={close}
    onEdit={onEdit && (() => onEdit(entry))} onDelete={onDelete && (() => onDelete(entry))} />)
  return <div className={tonal ? 'meals is-tonal' : 'meals'}>
    <ul className="meal-bars" aria-label={t('Meals')}>{rows.map(({ entry, totals }) => <li key={entry.id}>
      <button type="button" className="meal-row" onClick={() => open(entry)}>
        <span className="meal-name">{t(entry.meal)} <MealTime entry={entry}>{clockOf(entry)}</MealTime></span>
        <span className="meal-bar">
          <MacroBar totals={totals} width={(totals.calories.value || 0) / most * 100} />
          <span className="meal-energy">{recorded('calories', totals.calories)}</span>
        </span>
        {showFoods && eatenIn(entry) && <span className="meal-eaten">{eatenIn(entry)}</span>}
      </button>
    </li>)}</ul>
    <div className="meals-key" aria-hidden="true">{MACROS.map(k => <span key={k} className={'macro-key nutrition-' + k}>{macroLabel(k)}</span>)}</div>
  </div>
}
