import { addedSugarComplete } from '../../frontend/src/lib/nutrition.js';

const MACROS = [
  ['protein', 'protein'],
  ['carbs', 'carbs'],
  ['fat', 'fat'],
  ['added_sugar', 'added sugar'],
  ['alcohol', 'alcohol'],
];
const text = value => JSON.stringify(value);
const amount = (value, unit) => (value == null ? 'unknown' : `${value} ${unit}`);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function nutrients(values, { alcoholUnknown = false, sugarComplete = true } = {}) {
  return [
    amount(values.calories, 'kcal'),
    ...MACROS.filter(([key]) => key !== 'alcohol' || values.alcohol || alcoholUnknown).map(([key, label]) => {
      const incomplete =
        values[key] != null && (key === 'alcohol' ? alcoholUnknown : key === 'added_sugar' && !sugarComplete);
      return `${label} ${incomplete ? 'at least ' : ''}${amount(values[key], 'g')}`;
    }),
  ].join(', ');
}

function mealTitle(meal) {
  const time = meal.eaten_at ? `, eaten at ${meal.eaten_at}` : meal.time ? `, ${meal.time}` : '';
  return `${meal.date} ${meal.meal}${time}`;
}

function itemLine(item) {
  const food = item.food_snapshot;
  const unit = item.unit === 'serving'
    ? `× ${text(food.servings?.find(s => s.id === item.serving_id)?.name || 'serving')}`
    : item.unit;
  return `${text(food.name)}${food.brand ? ` (${food.brand})` : ''} ${item.quantity} ${unit}, ` +
    `${amount(item.nutrients?.calories, 'kcal')}${item.estimated ? ', estimated' : ''}`;
}

function mealLines(meal) {
  const totals = nutrients(meal, {
    alcoholUnknown: meal.alcohol_unknown === true,
    sugarComplete: addedSugarComplete(meal),
  });
  return [
    `  Total: ${totals}; source ${meal.source}`,
    ...(meal.items || []).map(item => `  - ${itemLine(item)}`),
    ...(meal.description ? [`  Description: ${text(meal.description)}`] : []),
  ];
}

const show = value => (value === undefined ? 'none' : value?.food_snapshot ? itemLine(value) : text(value));
const rowId = row => (isRecord(row) ? row.item_id || row.id : undefined);

function rowChanges(before, after, path) {
  const ids = new Set([...before, ...after].map(rowId));
  return [...ids].flatMap(id => {
    const old = before.find(row => rowId(row) === id);
    const next = after.find(row => rowId(row) === id);
    const label = (next || old).food_snapshot?.name || (next || old).name || id;
    return fieldChanges(old, next, [...path, text(label)]);
  });
}

// Every changed leaf is listed, so a correction cannot hide a field behind unchanged totals.
export function fieldChanges(before, after, path = []) {
  if (text(before) === text(after)) return [];
  if (Array.isArray(before) && Array.isArray(after) && [...before, ...after].every(rowId)) {
    const rows = rowChanges(before, after, path);
    return rows.length ? rows : [`  ${path.join(' › ')}: reordered`];
  }
  if (isRecord(before) && isRecord(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(key => !key.startsWith('_'))
      .flatMap(key => fieldChanges(before[key], after[key], [...path, key]));
  }
  return [`  ${path.join(' › ')}: ${show(before)} → ${show(after)}`];
}

const changesOrNone = lines => (lines.length ? lines : ['  No field changes.']);

function foodLines({ operation, id, before, after }) {
  const name = text(after?.name || before?.name || id);
  if (!['upsert', 'add_aliases'].includes(operation)) return [`${operation.toUpperCase()} food ${name}.`];
  if (before?.name) return [`Update food ${name}:`, ...changesOrNone(fieldChanges(before, after))];
  const { basis, servings, aliases = [] } = after;
  return [
    `Add food ${name}${after.brand ? ` (${after.brand})` : ''}, ${after.preparation}: ` +
      `${nutrients(after.nutrients, { alcoholUnknown: after.alcohol_unknown === true })} ` +
      `per ${basis.quantity} ${basis.unit}; source ${after.source}` +
      `${after.source_reference ? ` ${text(after.source_reference)}` : ''}` +
      `${servings.length ? `; servings ${servings.map(s => `${text(s.name)} = ${s.quantity} ${s.unit}`).join(', ')}` : ''}` +
      `${aliases.length ? `; also called ${aliases.map(text).join(', ')}` : ''}.`,
  ];
}

export function nutritionSummary({ timezone, foods, entries, deleted, goals, library, warnings }) {
  const counts = Object.entries(library).filter(([, count]) => count).map(([key, count]) => `${key} ${count}`);
  return [
    `Nutrition changes for the connected OpenGym account (${timezone}). Consumed food only; unknown values stay unknown.`,
    ...foods.flatMap(foodLines),
    ...entries.flatMap(({ operation, id, before, after }) =>
      operation === 'create'
        ? [`Log ${mealTitle(after)}:`, ...mealLines(after)]
        : [`Update ${mealTitle(after)} [${id}]:`, ...changesOrNone(fieldChanges(before, after))]),
    ...deleted.flatMap(({ id, before }) => [`DELETE ${mealTitle(before)} [${id}]:`, ...mealLines(before)]),
    ...(goals ? ['Daily goals:', ...changesOrNone(fieldChanges(goals.before, goals.after))] : []),
    `Food library summary: ${counts.join(', ') || 'no library changes'}.`,
    ...warnings.map(w =>
      `Duplicate review: resembles existing meal ${w.existing_entry_id}` +
      `${w.requires_resolution ? '; resolve before saving' : '; recorded as a separate meal'}.`),
  ].join('\n');
}
