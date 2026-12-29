// Reusable food profiles and immutable per-meal snapshots. No density or raw/cooked conversions.
import { foodSearch } from './food-search.js'

export const FOOD_NUTRIENTS = ['calories', 'protein', 'carbs', 'fat', 'alcohol', 'added_sugar']
export const FOOD_UNITS = ['g', 'ml', 'serving']
export const FOOD_PREPARATION_LABELS = {
  raw: 'Raw',
  cooked: 'Cooked',
  as_sold: 'As sold',
  unspecified: 'Unspecified',
}
export const FOOD_PREPARATIONS = ['raw', 'cooked', 'as_sold', 'unspecified']

const VALID_SOURCES = ['Label', 'Estimate', 'Weighed estimate', 'GPT estimate']
const FORBIDDEN_IDS = ['constructor', '__proto__', 'prototype']

function parseNonNegative(value, max) {
  if (value == null || value === '') return null
  const num = Number(value)
  if (Number.isFinite(num) && num >= 0 && num <= max) return num
  return NaN
}

export const FOOD_ALIAS_LIMIT = 20

function cleanAliases(aliases, name) {
  const seen = new Set([name.toLowerCase()])
  const kept = (aliases || []).map(alias => String(alias).trim()).filter(alias => {
    const key = alias.toLowerCase()
    if (!alias || seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (kept.length > FOOD_ALIAS_LIMIT || kept.some(alias => alias.length > 120)) {
    throw Error('Too many or too long food aliases.')
  }
  return kept
}

export function cleanFood(input) {
  const name = String(input.name || '').trim()
  const basis = {
    quantity: Number(input.basis?.quantity),
    unit: input.basis?.unit,
  }
  if (
    !name ||
    name.length > 120 ||
    !Number.isFinite(basis.quantity) ||
    basis.quantity <= 0 ||
    basis.quantity > 10000 ||
    !FOOD_UNITS.includes(basis.unit)
  ) {
    throw Error('Food needs a name and a positive nutrition basis in g, ml or servings.')
  }

  const nutrients = {}
  for (const key of FOOD_NUTRIENTS) {
    nutrients[key] = parseNonNegative(input.nutrients?.[key], key === 'calories' ? 30000 : 5000)
    if (Number.isNaN(nutrients[key])) {
      throw Error('Invalid food nutrient value.')
    }
  }
  assertAddedSugarWithinCarbs(nutrients)
  if (input.alcohol_unknown === true && nutrients.alcohol != null) {
    throw Error('Unknown alcohol cannot also specify an alcohol amount.')
  }

  const source = input.source || 'Estimate'
  if (!VALID_SOURCES.includes(source)) {
    throw Error('Invalid food nutrition source.')
  }

  const preparation = input.preparation || 'unspecified'
  if (!FOOD_PREPARATIONS.includes(preparation)) {
    throw Error('Invalid food preparation.')
  }

  const seen = new Set()
  const servings = (input.servings || []).map(s => {
    const qty = Number(s.quantity)
    if (
      !s.id ||
      typeof s.id !== 'string' ||
      s.id.length > 64 ||
      seen.has(s.id) ||
      !s.name ||
      String(s.name).length > 80 ||
      !Number.isFinite(qty) ||
      qty <= 0 ||
      qty > 10000 ||
      s.unit !== basis.unit
    ) {
      throw Error('Food servings need unique IDs and quantities in the nutrition basis unit.')
    }
    seen.add(s.id)
    return {
      id: s.id,
      name: String(s.name),
      quantity: qty,
      unit: s.unit,
    }
  })
  if (servings.length > 30) {
    throw Error('Too many food servings.')
  }

  const aliases = cleanAliases(input.aliases, name)
  return {
    ...(input.alcohol_unknown === true ? { alcohol_unknown: true } : {}),
    name,
    ...(aliases.length ? { aliases } : {}),
    brand: String(input.brand || '').slice(0, 120),
    basis,
    nutrients,
    source,
    preparation,
    source_reference: String(input.source_reference || '').slice(0, 500),
    servings,
    archived: input.archived === true,
  }
}

export function assertAddedSugarWithinCarbs({ added_sugar, carbs }) {
  if (added_sugar != null && carbs != null && added_sugar > carbs) {
    throw Error('Added sugars cannot exceed total carbohydrates.')
  }
}

export function putFood(S, id, input, now = Date.now()) {
  if (
    !id ||
    typeof id !== 'string' ||
    FORBIDDEN_IDS.includes(id) ||
    id.length > 100 ||
    (Object.keys(S.foods || {}).length >= 2000 && !S.foods?.[id])
  ) {
    throw Error('Invalid food ID or food library limit reached.')
  }
  const food = cleanFood(input)
  if (S.foods?.[id]?.source === 'Label' && food.source !== 'Label') {
    throw Error('Keep the label reference. Save a separate food for an estimate.')
  }
  S.foods = { ...S.foods, [id]: { ...food, _ts: now } }
}

export function foodItem(input, food) {
  const { aliases: _aliases, ...snapshot } = cleanFood(food || input.food_snapshot)
  const quantity = Number(input.quantity)
  if (
    !input.item_id ||
    typeof input.item_id !== 'string' ||
    input.item_id.length > 64 ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 10000
  ) {
    throw Error('Food items need a stable item ID and a positive quantity.')
  }

  let amount = quantity
  let unit = input.unit
  if (input.serving_id) {
    const serving = snapshot.servings.find(s => s.id === input.serving_id)
    if (!serving || unit !== 'serving') {
      throw Error('Choose an existing serving and use serving units.')
    }
    amount *= serving.quantity
    unit = serving.unit
  }
  if (unit !== snapshot.basis.unit) {
    throw Error(
      'Food quantity units must match the label basis. Density and raw/cooked conversions are not inferred.'
    )
  }

  const factor = amount / snapshot.basis.quantity
  const nutrients = Object.fromEntries(
    FOOD_NUTRIENTS.map(key => [
      key,
      snapshot.nutrients[key] == null
        ? null
        : Math.round(snapshot.nutrients[key] * factor * 1000) / 1000,
    ])
  )
  if (
    FOOD_NUTRIENTS.some(
      key => nutrients[key] != null && nutrients[key] > (key === 'calories' ? 30000 : 5000)
    )
  ) {
    throw Error('Food item nutrition exceeds meal limits; check the portion.')
  }

  return {
    item_id: input.item_id,
    food_id: input.food_id || null,
    quantity,
    unit: input.unit,
    ...(input.serving_id ? { serving_id: input.serving_id } : {}),
    food_snapshot: snapshot,
    nutrients,
    estimated: snapshot.source !== 'Label',
    source: snapshot.source,
  }
}

export function cleanMealItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 100) {
    throw Error('Provide 1–100 food items.')
  }
  const seen = new Set()
  return items.map(item => {
    if (seen.has(item.item_id)) {
      throw Error('Duplicate meal item ID.')
    }
    seen.add(item.item_id)
    return foodItem(item)
  })
}

export function itemTotals(items) {
  return Object.fromEntries(
    FOOD_NUTRIENTS.map(key => {
      const values = items
        .map(item => item.nutrients?.[key])
        .filter(v => v != null && Number.isFinite(v))
      const complete =
        values.length && (key === 'alcohol' || key === 'added_sugar' || values.length === items.length)
      return [
        key,
        complete ? Math.round(values.reduce((sum, v) => sum + v, 0) * 1000) / 1000 : null,
      ]
    })
  )
}

// Derive inactivity from shared history, so the app and plugin use the same policy.
// Restoring or editing a profile updates _ts and grants another six calendar months.
export function foodList(S, { query = '', include_archived = false, now = Date.now() } = {}) {
  const cutoff = new Date(now)
  const day = cutoff.getUTCDate()
  cutoff.setUTCDate(1)
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 6)
  const lastDay = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate()
  cutoff.setUTCDate(Math.min(day, lastDay))

  const activity = new Map()
  for (const entry of Object.values(S.nutritionEntries || {})) {
    if (!entry?.date) continue // Ignore deletion tombstones.
    const used = Date.parse(entry.eaten_at || entry.date + 'T12:00:00Z')
    if (!Number.isFinite(used) || used > now) continue
    for (const item of entry.items || []) {
      if (item.food_id) {
        activity.set(item.food_id, Math.max(activity.get(item.food_id) || 0, used))
      }
    }
  }

  const foods = Object.entries(S.foods || {})
    .filter(([, f]) => f?.name)
    .map(([id, f]) => {
      const lastActivity = Math.max(Number(f._ts) || 0, activity.get(id) || 0)
      return {
        ...f,
        id,
        archived: f.archived === true || (lastActivity > 0 && lastActivity <= cutoff.getTime()),
      }
    })
    .filter(f => include_archived || !f.archived)
    .sort((a, b) => a.name.localeCompare(b.name))
  return query.trim() ? foodSearch(foods)(query).map(({ food }) => food) : foods
}
