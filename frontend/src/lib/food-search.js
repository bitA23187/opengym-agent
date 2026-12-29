// Search of the saved foods, shared by the app and the plugin. Labels print long marketing names
// while people type or dictate a short form, so either name may abbreviate the other.

// `partial` is a saved name that covers only part of the query: 可乐 for 无糖可乐一罐.
const RANK = { exact: 5, name: 4, abbreviation: 3, partial: 2, approximate: 1 }
const isClear = match => RANK[match] >= RANK.abbreviation
const MIN_LENGTH = 3
const MIN_COVERAGE = 2 / 3

// A Han character or a whole word or number. Spaces and punctuation differ between labels and speech.
const UNIT = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}])+/gu
const unitsOf = text => String(text || '').normalize('NFKC').toLowerCase().match(UNIT) || []
const joined = units => units.join('')
const longEnough = units => joined(units).length >= MIN_LENGTH

const runAt = (units, run) =>
  run.length ? units.findIndex((_, at) => run.every((unit, i) => units[at + i] === unit)) : -1
const sharesPair = (a, b) => a.some((_, i) => i > 0 && runAt(b, a.slice(i - 1, i + 1)) >= 0)

function inOrder(short, full, same) {
  let next = 0
  for (const unit of full) if (next < short.length && same(unit, short[next])) next++
  return next === short.length
}

function containsAll(units, wanted) {
  const left = [...units]
  return wanted.every(unit => {
    const at = left.indexOf(unit)
    if (at >= 0) left.splice(at, 1)
    return at >= 0
  })
}

// 希腊酸奶 for 希腊式浓缩酸奶, and 酸奶希腊 as dictation may reorder it.
const abbreviates = (query, name) =>
  inOrder(query, name, (unit, typed) => unit.startsWith(typed)) ||
  (sharesPair(query, name) && containsAll(name, query))

// Dictation swaps homophones, so most of the shorter name is enough.
function resembles(a, b) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  const wanted = [...new Set(short)]
  return wanted.length >= MIN_LENGTH && sharesPair(short, long) &&
    wanted.filter(unit => long.includes(unit)).length / wanted.length >= MIN_COVERAGE
}

function matchName(name, brand, { units, words, brandNamed }) {
  const spellings = brand.length ? [name, [...brand, ...name], [...name, ...brand]] : [name]
  if (spellings.some(spelling => joined(spelling) === joined(units))) return 'exact'
  if (spellings.some(spelling => words.every(word => joined(spelling).includes(word)))) return 'name'
  // Two characters such as 鲜奶 fit too many names, unless the brand is known as well.
  if ((brandNamed || longEnough(units)) && spellings.some(spelling => abbreviates(units, spelling))) return 'abbreviation'
  if (joined(name).length >= 2 && runAt(units, name) >= 0) return 'partial'
  // The saved name can be the short one, searched by the full name on the label.
  if (longEnough(name) && inOrder(name, units, (unit, saved) => unit === saved)) return 'abbreviation'
  return resembles(units, name) || (units.length > 1 && abbreviates(units, name)) ? 'approximate' : null
}

// The units without the brand they name, or null when they do not name it.
function withoutBrand(units, brand) {
  const at = joined(brand).length >= 2 ? runAt(units, brand) : -1
  return at < 0 ? null : units.filter((_, i) => i < at || i >= at + brand.length)
}

function matchFood({ names, brand }, query) {
  const rest = withoutBrand(query.units, brand)
  const matches = names.map(name => {
    // A named brand is settled, so only the rest of the query has to match the product.
    const product = withoutBrand(name, brand) || name
    return rest?.length && product.length
      ? matchName(product, [], { units: rest, words: [joined(rest)], brandNamed: true })
      : matchName(name, brand, query)
  })
  return matches.filter(Boolean).sort((a, b) => RANK[b] - RANK[a])[0] || null
}

/**
 * Prepare `foods` once and return `query => [{ food, match }]`, best match first. A brand named in
 * the query leaves out the other brands. Partial and approximate matches appear only when nothing
 * clearer does.
 */
export function foodSearch(foods) {
  const index = foods.map(food => ({
    food,
    names: [food.name, ...(food.aliases || [])].map(unitsOf),
    brand: unitsOf(food.brand),
  }))
  return text => {
    const units = unitsOf(text)
    if (!units.length) return []
    const words = String(text).split(/\s+/).map(word => joined(unitsOf(word))).filter(Boolean)
    const named = index.filter(({ brand }) => withoutBrand(units, brand)).map(({ brand }) => joined(brand))
    const sameBrand = brand =>
      !named.length || !brand || named.some(other => brand.includes(other) || other.includes(brand))
    const distance = ({ names }) => Math.abs(joined(names[0]).length - joined(units).length)

    const hits = index
      .filter(({ brand }) => sameBrand(joined(brand)))
      .map(entry => ({ entry, match: matchFood(entry, { units, words }) }))
      .filter(({ match }) => match)
      .sort((a, b) => RANK[b.match] - RANK[a.match] || distance(a.entry) - distance(b.entry))
    const clear = hits.filter(({ match }) => isClear(match))
    return (clear.length ? clear : hits).map(({ entry, match }) => ({ food: entry.food, match }))
  }
}
