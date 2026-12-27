import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { atomicWrite } from '../durable.js';
import { highestStamp } from '../sync-stamps.js';
import { assertAddedSugarWithinCarbs, foodItem, itemTotals } from '../../frontend/src/lib/foods.js';

const addedLabel = '(?:added\\s+sugars?|添加糖|添加的糖)';
const totalLabel = '(?:total\\s+sugars?|sugars?|(?:of which|including)\\s+sugars?|(?:其中\\s*)?(?:总糖|總糖|糖))';
const amount = '(\\d+(?:[.,]\\d+)?)';
const grams = '(?:g(?:rams?)?\\b|公克|克)';
const basisAmount = `(?:${amount}\\s*(g|ml|克|公克|毫升|servings?|份)|(份|servings?))`;
const precedingBasis = new RegExp(`(?:每|\\bper\\s+)${basisAmount}(?![a-z0-9.])`, 'gi');
const followingBasis = new RegExp(`^\\s*(?:/\\s*|每|per\\s+)${basisAmount}(?![a-z0-9.])`, 'i');
const labeledSugar = new RegExp(
  `(?:(?<![\\p{L}])|(?<=\\d(?:g|ml|克|升)))(?:(?:标[签籤示注](?:称|稱)?\\s*)?(${addedLabel}|${totalLabel})\\s*[:=]?\\s*${amount}\\s*${grams}|` +
  `(?:includes?\\s+|含\\s*)${amount}\\s*${grams}\\s*${addedLabel})(?!\\s*[-–—~～至到]\\s*\\d)`,
  'giu',
);
const standaloneSugar = new RegExp(`^(?:${addedLabel}|${totalLabel})\\s*[:=]?\\s*${amount}\\s*${grams}[.。]?$`, 'i');
const isAddedLabel = new RegExp(`^${addedLabel}$`, 'i');
const addedKeys = new Set(['addedsugar', 'addedsugars', '添加糖', '添加的糖']);
const totalKeys = new Set(['sugar', 'sugars', 'totalsugar', 'totalsugars', '糖', '其中糖', '总糖', '總糖']);
const numeric = value => typeof value === 'number' ||
  (typeof value === 'string' && /^\d+(?:[.,]\d+)?$/.test(value.trim()))
  ? Number(String(value).replace(',', '.'))
  : NaN;

function matchesBasis(match, basis) {
  if (!match) return true;
  if (!basis) return false;
  const unit = (match[2] || match[3]).toLowerCase();
  const normalized = ['克', '公克'].includes(unit) ? 'g' : unit === '毫升' ? 'ml' :
    ['servings', '份'].includes(unit) ? 'serving' : unit;
  return numeric(match[1] ?? 1) === Number(basis.quantity) && normalized === basis.unit;
}

function recordedSugar(record, nutrients, reference, basis) {
  const added = new Set();
  const total = new Set();
  for (const values of new Set([record, nutrients])) {
    for (const [key, value] of Object.entries(values || {})) {
      const field = key.normalize('NFKC').toLowerCase().replace(/[\s_-]/g, '');
      const grams = numeric(value);
      if (!Number.isFinite(grams)) continue;
      if (addedKeys.has(field)) added.add(grams);
      if (totalKeys.has(field)) total.add(grams);
    }
  }
  if (typeof reference === 'string') {
    const label = reference.normalize('NFKC').replace(/標/g, '标');
    const bases = [...label.matchAll(precedingBasis)];
    for (const match of label.matchAll(labeledSugar)) {
      const suffix = label.slice(match.index + match[0].length).match(followingBasis);
      const scope = suffix || bases.findLast(b => b.index < match.index);
      if (!matchesBasis(scope, basis)) continue;
      const values = match[3] != null || isAddedLabel.test(match[1]) ? added : total;
      values.add(numeric(match[2] ?? match[3]));
    }
  }

  const values = added.size ? added : total;
  if (values.size !== 1) return null;
  const [grams] = values;
  if (grams < 0 || grams > 5000) return null;
  try { assertAddedSugarWithinCarbs({ added_sugar: grams, carbs: nutrients?.carbs }); }
  catch { return null; }
  return grams;
}

function foodWithSugar(food) {
  if (!food?.name || food.nutrients?.added_sugar != null) return food;
  const grams = recordedSugar(food, food.nutrients, food.source_reference, food.basis);
  return grams == null ? food : { ...food, nutrients: { ...food.nutrients, added_sugar: grams } };
}

function itemWithSugar(item) {
  const snapshot = item?.food_snapshot;
  const food = foodWithSugar(snapshot);
  if (food?.nutrients?.added_sugar == null || (food === snapshot && item.nutrients?.added_sugar != null)) return item;
  // Use the historical quantity, serving definition and snapshot basis.
  try {
    const grams = item.nutrients?.added_sugar ?? foodItem(item, food).nutrients.added_sugar;
    return { ...item, food_snapshot: food, nutrients: { ...item.nutrients, added_sugar: grams } };
  } catch {
    return item; // A malformed historical portion cannot be converted safely.
  }
}

function mealWithSugar(meal, counts) {
  if (!meal?.date) return meal;
  if (Array.isArray(meal.items) && meal.items.length) {
    if (meal.items.some(item => !item || typeof item !== 'object')) return meal;
    const items = meal.items.map(itemWithSugar);
    const changed = items.filter((item, i) => item !== meal.items[i]).length;
    const total = itemTotals(items).added_sugar;
    if (total == null || (!changed && meal.added_sugar != null)) return meal;
    const previous = itemTotals(meal.items).added_sugar;
    const grams = meal.added_sugar == null || meal.added_sugar === roundMealSugar(previous)
      ? roundMealSugar(total) : meal.added_sugar;
    if (grams > 5000) return meal;
    try { assertAddedSugarWithinCarbs({ added_sugar: grams, carbs: meal.carbs }); }
    catch { return meal; }
    counts.items += changed;
    return { ...meal, items, added_sugar: grams };
  }
  if (meal.added_sugar != null) return meal;
  // Meal descriptions often list individual foods. Only read a description explicitly
  // scoped to the whole meal, or a standalone sugar declaration.
  const description = typeof meal.description === 'string' ? meal.description.normalize('NFKC').trim() : '';
  const wholeMeal = description.match(/(?:^|[;。\n])\s*(?:整餐|全餐|本餐|(?:whole|entire) meal)\s*[:：]?\s*([^;。\n]+)/i);
  const reference = meal.source_reference || wholeMeal?.[1] || (standaloneSugar.test(description) ? description : '');
  const grams = recordedSugar(meal, meal, reference);
  return grams == null ? meal : { ...meal, added_sugar: roundMealSugar(grams) };
}

function roundMealSugar(grams) {
  return grams == null ? null : Math.round(grams * 10) / 10;
}

export function backfillAddedSugar(state, now = Date.now()) {
  const counts = { foods: 0, meals: 0, items: 0 };
  const stamp = Math.max(now, highestStamp(state) + 1);
  const next = { ...state };
  for (const [field, count, update] of [
    ['foods', 'foods', foodWithSugar],
    ['nutritionEntries', 'meals', meal => mealWithSugar(meal, counts)],
  ]) {
    for (const [id, before] of Object.entries(state[field] || {})) {
      const after = update(before);
      if (after === before) continue;
      if (next[field] === state[field]) next[field] = { ...state[field] };
      next[field][id] = { ...after, _ts: stamp };
      counts[count]++;
    }
  }
  if (!counts.foods && !counts.meals) return { state, counts };
  next._ts = stamp;
  next._rev = (state._rev || 0) + 1;
  next._wids = [...(Array.isArray(state._wids) ? state._wids : []), state._wid]
    .filter(id => typeof id === 'string' && id).slice(-50);
  next._wid = crypto.randomBytes(8).toString('hex');
  return { state: next, counts };
}

// Run against a stopped server's data directory as the account that owns the files.
// Read and validate each profile before making the first write.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, dir, ...extra] = process.argv.slice(2);
  if (!['--dry-run', '--apply'].includes(mode) || !dir || extra.length) {
    throw Error('Usage: node api/scripts/backfill-added-sugar.mjs --dry-run|--apply DATA_DIR');
  }
  const profiles = fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^state-[a-zA-Z0-9_-]+\.json$/.test(entry.name))
    .map(entry => {
      const file = path.join(dir, entry.name);
      const before = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!before || typeof before !== 'object' || Array.isArray(before)) throw Error('Invalid profile document.');
      const result = backfillAddedSugar(before);
      return { file, changed: result.state !== before, ...result };
    });
  const report = { profiles: 0, foods: 0, meals: 0, items: 0 };
  for (const { file, changed, state, counts } of profiles) {
    if (!changed) continue;
    if (mode === '--apply') atomicWrite(file, JSON.stringify(state), 0o600);
    report.profiles++;
    for (const key of Object.keys(counts)) report[key] += counts[key];
  }
  console.log(JSON.stringify(report));
}
