import { useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { uid } from '../lib/format.js'
import {
  foodList,
  putFood,
  FOOD_NUTRIENTS,
  FOOD_UNITS,
  FOOD_PREPARATIONS,
  FOOD_PREPARATION_LABELS,
} from '../lib/foods.js'
import { menuSheet } from '../sheets.jsx'
import { Button, SearchField, Segmented } from './ui.jsx'
import Icon from './Icon.jsx'
import { NUTRIENT_LABELS, MACROS, macroLabel, number } from './NutritionSummary.jsx'

const VALUE_SOURCES = ['Label', 'Estimate', 'Weighed estimate', 'GPT estimate']
const PAGE_SIZE = 20
const INLINE_RESULTS = 5

function emptyFoodForm() {
  return {
    name: '',
    brand: '',
    basis: { quantity: 100, unit: 'g' },
    nutrients: {},
    source: 'Label',
    preparation: 'as_sold',
    servings: [],
  }
}

export function FoodForm({ food, close }) {
  const [form, setForm] = useState(() => (food ? structuredClone(food) : emptyFoodForm()))
  const [aliases, setAliases] = useState((food?.aliases || []).join(', '))
  const [error, setError] = useState('')
  const change = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const handleSubmit = e => {
    e.preventDefault()
    try {
      const input = { ...form, aliases: aliases.split(/[,，、;；]/) }
      useStore.getState().update(s => putFood(s, food?.id || uid(), input))
      close()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <h3>{t(food ? 'Edit food' : 'Add food')}</h3>

      <label className="nutrition-field">
        {t('Name')}
        <input
          className="field"
          required
          maxLength={120}
          value={form.name}
          onChange={e => change('name', e.target.value)}
        />
      </label>

      <label className="nutrition-field">
        {t('Brand')}
        <input
          className="field"
          maxLength={120}
          value={form.brand || ''}
          onChange={e => change('brand', e.target.value)}
        />
      </label>

      <label className="nutrition-field">
        {t('Aliases')}
        <input
          className="field"
          value={aliases}
          onChange={e => setAliases(e.target.value)}
        />
      </label>

      <div className="row">
        <label className="nutrition-field grow">
          {t('Nutrition basis')}
          <input
            className="field"
            type="number"
            min="0.001"
            step="any"
            required
            value={form.basis.quantity}
            onChange={e => change('basis', { ...form.basis, quantity: e.target.value })}
          />
        </label>
        <select
          className="field"
          aria-label={t('Food unit')}
          value={form.basis.unit}
          onChange={e => change('basis', { ...form.basis, unit: e.target.value })}
        >
          {FOOD_UNITS.map(k => (
            <option key={k} value={k}>
              {t(k)}
            </option>
          ))}
        </select>
      </div>

      <div className="nutrition-grid">
        {FOOD_NUTRIENTS.map(k => (
          <label className="nutrition-field" key={k}>
            {t(NUTRIENT_LABELS[k])} ({k === 'calories' ? 'kcal' : 'g'})
            <input
              className="field"
              type="number"
              min="0"
              step="any"
              value={form.nutrients[k] ?? ''}
              onChange={e => change('nutrients', { ...form.nutrients, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>

      <p className="small muted">
        {t('Use the label’s added sugars if listed. Otherwise, enter the label’s sugar or total sugars.')}
      </p>

      <label className="nutrition-field">
        {t('Preparation')}
        <select
          className="field"
          value={form.preparation}
          onChange={e => change('preparation', e.target.value)}
        >
          {FOOD_PREPARATIONS.map(k => (
            <option key={k} value={k}>
              {t(FOOD_PREPARATION_LABELS[k])}
            </option>
          ))}
        </select>
      </label>

      <label className="nutrition-field">
        {t('Value source')}
        <select
          className="field"
          value={form.source}
          onChange={e => change('source', e.target.value)}
        >
          {VALUE_SOURCES.map(k => (
            <option key={k} value={k}>
              {t(k === 'Label' ? 'Nutrition label' : k)}
            </option>
          ))}
        </select>
      </label>

      <label className="nutrition-field">
        {t('Nutrition reference')}
        <input
          className="field"
          maxLength={500}
          value={form.source_reference || ''}
          onChange={e => change('source_reference', e.target.value)}
        />
      </label>

      <h4>{t('Named servings')}</h4>
      {form.servings.map((s, i) => (
        <div key={s.id} className="row">
          <input
            className="field"
            aria-label={t('Serving name')}
            required
            value={s.name}
            onChange={e =>
              change(
                'servings',
                form.servings.map((v, j) => (i === j ? { ...v, name: e.target.value } : v))
              )
            }
          />
          <input
            className="field"
            aria-label={t('Serving quantity')}
            type="number"
            min="0.001"
            step="any"
            required
            value={s.quantity}
            onChange={e =>
              change(
                'servings',
                form.servings.map((v, j) =>
                  i === j ? { ...v, quantity: e.target.value, unit: form.basis.unit } : v
                )
              )
            }
          />
          <span>{form.basis.unit}</span>
          <Button
            type="button"
            onClick={() => change('servings', form.servings.filter((_, j) => j !== i))}
          >
            {t('Remove')}
          </Button>
        </div>
      ))}

      <Button
        type="button"
        onClick={() =>
          change('servings', [
            ...form.servings,
            { id: uid(), name: '', quantity: 1, unit: form.basis.unit },
          ])
        }
      >
        {t('Add serving')}
      </Button>

      {error && <p role="alert">{t(error)}</p>}

      <div style={{ marginTop: 12 }}>
        <Button type="submit">{t('Save')}</Button>{' '}
        <Button type="button" onClick={close}>
          {t('Cancel')}
        </Button>
      </div>
    </form>
  )
}

const openFoodMenu = f => menuSheet({
  title: f.name,
  items: [
    {
      icon: 'pencil',
      label: t('Edit'),
      onClick: () => useUI.getState().openSheet(close => <FoodForm food={f} close={close} />),
    },
    {
      icon: f.archived ? 'undo' : 'folder',
      label: t(f.archived ? 'Restore' : 'Archive'),
      onClick: () => useStore.getState().update(s => putFood(s, f.id, { ...f, archived: !f.archived })),
    },
  ],
})

function FoodRows({ foods, pageSize, markArchived = false }) {
  const [limit, setLimit] = useState(pageSize)
  return <>
    {foods.slice(0, limit).map(f => (
      <button type="button" className="food-library-row" key={f.id} onClick={() => openFoodMenu(f)}>
        <span className="food-library-info">
          <span className="food-library-name">
            {f.name}
            {f.brand && <small>{f.brand}</small>}
          </span>
          <span className="food-library-nutrients">
            {[
              markArchived && f.archived && t('Archived foods'),
              t(FOOD_PREPARATION_LABELS[f.preparation] || f.preparation),
              ...MACROS.map(k => `${macroLabel(k)} ${number(f.nutrients[k])}`),
            ].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="food-library-energy">
          <strong>{number(f.nutrients.calories, 0)}</strong> kcal
          <small>/ {f.basis.quantity} {t(f.basis.unit)}</small>
        </span>
      </button>
    ))}
    {foods.length > limit && (
      <Button size="sm" variant="ghost" onClick={() => setLimit(n => n + pageSize)}>
        {t('Show more')}
      </Button>
    )}
  </>
}

/** Nutrition page: one row that searches the whole library in place and opens its page. */
export function FoodSearchCard() {
  const S = useStore(s => s.S)
  const nav = useNavigate()
  const [query, setQuery] = useState('')
  const asked = query.trim()
  const foods = useMemo(
    () => (asked ? foodList(S, { query: asked, include_archived: true }) : []),
    [S.foods, S.nutritionEntries, asked]
  )
  // Leaves the room above the keyboard to the results.
  const moveToTop = e => e.target.closest('.card').scrollIntoView?.({ block: 'start' })

  return (
    <section className="card food-search-card" aria-label={t('Food library')}>
      <div className="food-search-row">
        <SearchField
          type="search"
          aria-label={t('Search foods')}
          placeholder={t('Search foods')}
          value={query}
          onFocus={moveToTop}
          onChange={e => setQuery(e.target.value)}
          onClear={() => setQuery('')}
        />
        <button type="button" className="food-search-open" onClick={() => nav('/nutrition/foods')}>
          {t('Food library')}<Icon name="chevronRight" />
        </button>
      </div>
      {asked && (
        <div className="food-search-results" aria-live="polite">
          {foods.length
            ? <FoodRows key={asked} foods={foods} pageSize={INLINE_RESULTS} markArchived />
            : <p className="small muted">{t('No matching foods')}</p>}
        </div>
      )}
    </section>
  )
}

export function FoodLibrary() {
  const S = useStore(s => s.S)
  const nav = useNavigate()
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)

  const foods = useMemo(
    () =>
      foodList(S, { query, include_archived: archived }).filter(f =>
        archived ? f.archived : !f.archived
      ),
    [S.foods, S.nutritionEntries, query, archived]
  )

  return (
    <div className="narrow nutrition-page">
      <div className="hdr">
        <button className="iconbtn" aria-label={t('Back')} onClick={() => nav('/nutrition')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1 }}>
          <h1>{t('Food library')}</h1>
        </div>
        <button
          className="iconbtn"
          aria-label={t('Add food')}
          title={t('Add food')}
          onClick={() => useUI.getState().openSheet(close => <FoodForm close={close} />)}
        >
          <Icon name="plus" />
        </button>
      </div>

      <section className="card" aria-label={t('Saved foods')}>
        <SearchField
          type="search"
          aria-label={t('Search foods')}
          placeholder={t('Search foods')}
          value={query}
          onChange={e => setQuery(e.target.value)}
          onClear={() => setQuery('')}
        />

        <Segmented
          className="food-library-tabs"
          value={archived}
          onChange={setArchived}
          options={[
            { value: false, label: t('Active foods') },
            { value: true, label: t('Archived foods') },
          ]}
        />

        {!foods.length && (
          <div className="nutrition-empty">
            <strong>
              {t(
                query
                  ? 'No matching foods'
                  : archived
                    ? 'No archived foods'
                    : 'Your food library starts here'
              )}
            </strong>
          </div>
        )}

        <FoodRows key={archived + query} foods={foods} pageSize={PAGE_SIZE} />
      </section>
    </div>
  )
}
