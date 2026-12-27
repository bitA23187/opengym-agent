import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backfillAddedSugar } from '../scripts/backfill-added-sugar.mjs';
import { foodItem } from '../../frontend/src/lib/foods.js';
import { nutritionDay } from '../../frontend/src/lib/nutrition.js';

const label = (source_reference, nutrients = {}) => ({
  name: 'Food', source: 'Label', source_reference, basis: { quantity: 100, unit: 'g' },
  nutrients: { calories: 100, carbs: 20, ...nutrients },
});

test('backfills explicit label sugars, preferring added sugars and respecting the recorded basis', () => {
  const foods = {
    sugar: label('每100g：碳水20g，其中糖9.7g'),
    total: label('總糖：６．５公克／１００公克'),
    added: label('Per 100 g: Total Sugars 9 g\nIncludes 2 g Added Sugars'),
    zero: label('糖 9g、添加糖 0g'),
    structured: label('', { total_sugars: 9, '添加糖': 3 }),
    existing: label('糖 9g', { added_sugar: 0 }),
    carbsOnly: label('每100g碳水20g'),
    wrongBasis: label('糖 5g / 100mL'),
    conflicting: label('糖 5g，糖 6g'),
    unknown: label('无糖配方，糖含量未提供'),
    range: label('Total Sugars 5 g–6 g'),
    impossible: label('糖 21g'),
    deleted: { _ts: 100 },
  };
  const state = { foods, _rev: 4, _wid: 'prior', _wids: ['first'] };
  const { state: next, counts } = backfillAddedSugar(state, 10);
  assert.deepEqual(counts, { foods: 5, meals: 0, items: 0 });
  for (const [id, grams] of Object.entries({ sugar: 9.7, total: 6.5, added: 2, zero: 0, structured: 3 })) {
    assert.deepEqual(next.foods[id], {
      ...foods[id], nutrients: { ...foods[id].nutrients, added_sugar: grams }, _ts: 101,
    });
  }
  for (const id of ['existing', 'carbsOnly', 'wrongBasis', 'conflicting', 'unknown', 'range', 'impossible', 'deleted']) {
    assert.equal(next.foods[id], foods[id]);
  }
  assert.deepEqual(next._wids, ['first', 'prior']);
  assert.equal(next._rev, 5);
  assert.equal(next._ts, 101);
  assert.equal(backfillAddedSugar(next).state, next);
});

test('uses historical portions and snapshot labels and keeps all other meal nutrients and IDs', () => {
  const original = {
    ...label('每25g 100kcal、碳水20g、糖14.2g；8g含糖约4.54g'),
    basis: { quantity: 25, unit: 'g' },
    servings: [{ id: 'piece', name: 'Piece', quantity: 8, unit: 'g' }],
  };
  const portion = foodItem({ item_id: 'a', food_id: 'same', quantity: 2, unit: 'serving', serving_id: 'piece' }, original);
  const known = foodItem({ item_id: 'b', quantity: 30, unit: 'g' }, label('', { added_sugar: 5 }));
  const unknown = foodItem({ item_id: 'c', quantity: 20, unit: 'g' }, label('Carbs 20g'));
  const date = '2026-12-01';
  const meal = { date, meal: 'Lunch', items: [portion, known, unknown], added_sugar: 1.5, calories: 113.8, carbs: 22.8 };
  const state = {
    foods: { same: label('每100g糖5g') },
    nutritionEntries: {
      meal,
      whole: { date, meal: 'Snack', calories: 60, carbs: 15, description: '整餐添加糖 2g，總糖 8g。' },
      itemOnly: { date, meal: 'Dinner', carbs: 50, description: '酸奶（每100g糖6g）、其他食物' },
      tombstone: { _ts: 1 },
    },
  };
  const { state: next, counts } = backfillAddedSugar(state);
  assert.deepEqual(counts, { foods: 1, meals: 2, items: 1 });
  const updated = next.nutritionEntries.meal;
  assert.equal(updated.items[0].food_snapshot.nutrients.added_sugar, 14.2);
  assert.equal(updated.items[0].nutrients.added_sugar, 9.088);
  assert.deepEqual(updated.items[0], {
    ...portion,
    food_snapshot: {
      ...portion.food_snapshot, nutrients: { ...portion.food_snapshot.nutrients, added_sugar: 14.2 },
    },
    nutrients: { ...portion.nutrients, added_sugar: 9.088 },
  });
  assert.equal(updated.items[1], known);
  assert.equal(updated.items[2], unknown);
  assert.equal(updated.added_sugar, 10.6);
  assert.equal(updated.calories, meal.calories);
  assert.equal(updated.carbs, meal.carbs);
  assert.equal(next.nutritionEntries.itemOnly, state.nutritionEntries.itemOnly);
  assert.equal(next.nutritionEntries.tombstone, state.nutritionEntries.tombstone);
  assert.deepEqual(nutritionDay(next, date).totals.added_sugar, { value: 12.6, known: false });
  assert.deepEqual(backfillAddedSugar(next), { state: next, counts: { foods: 0, meals: 0, items: 0 } });
});
