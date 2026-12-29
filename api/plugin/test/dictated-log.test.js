import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupExercises } from '../exercise-lookup.js';
import { matchFoods } from '../food-matching.js';
import { describeSets } from '../set-text.js';
import { fieldChanges } from '../nutrition-summary.js';
import { createNutrition, appendNutritionUpdate } from '../nutrition.js';
import { createTraining } from '../training.js';

const user = { id: 'alice' };
const grant = 'grant';
const batch = (queries, state = {}, withHistory = true) =>
  lookupExercises({ queries, include_archived: false }, state, { withHistory }).results;
const workout = (d, id, w, r = 10, count = 3) => ({
  id: `w${d}`, d, name: 'Log',
  entries: [{ id, sets: Array.from({ length: count }, () => ({ w, r, done: true })) }],
});

test('spoken gym names resolve in one batch and keep the input order', () => {
  const names = ['三头下压', '龙门架夹胸', '倒蹬', '坐姿推肩', '杠铃卧推'];
  const results = batch(names);
  assert.deepEqual(results.map(r => r.query), names);
  assert.deepEqual(results.map(r => r.candidates[0].exercise_id), ['0241', '8141', '0739', '0405', '0025']);
  assert.equal(results[0].requires_disambiguation, true);
  assert.equal(results[4].suggested_exercise_id, '0025');
});

test('approximate matches are marked and never suggested; nonsense stays empty', () => {
  const [homophone, unrelated, gibberish] = batch(['绳索夹凶', '难度攀岩', 'nonexistentfoobar']);
  assert.equal(homophone.match, 'approximate');
  assert.equal(homophone.suggested_exercise_id, null);
  assert.ok(homophone.candidates.some(c => c.exercise_id === '8141'));
  for (const result of [unrelated, gibberish]) {
    assert.equal(result.match, 'none');
    assert.deepEqual(result.candidates, []);
  }
});

test('the habitual variant ranks first with its latest performance', () => {
  const state = { unit: 'kg', workouts: [workout('2026-10-01', '1060', 80), workout('2026-10-05', '1060', 90, 8)] };
  const [hipThrust] = batch(['臀推'], state);
  assert.equal(hipThrust.suggested_exercise_id, '1060');
  assert.deepEqual(hipThrust.candidates[0].last_logged, { date: '2026-10-05', times: 2, sets: '3 sets of 90 kg × 8' });
  assert.equal(batch(['臀推'])[0].suggested_exercise_id, null);
});

test('loads stay hidden without training:read and custom exercises win over colloquial names', () => {
  const state = { workouts: [workout('2026-10-01', '1060', 80)], customEx: [{ id: 'mine', n: '臀推', eq: 'machine', bp: 'upper legs', tg: 'glutes' }] };
  const [result] = batch(['臀推'], state, false);
  assert.equal(result.suggested_exercise_id, 'mine');
  assert.ok(result.candidates.every(c => !c.last_logged));
});

test('a lookup needs exactly one of query and queries', () => {
  assert.throws(() => lookupExercises({}, {}, { withHistory: false }), /either query or queries/);
  assert.throws(() => lookupExercises({ query: '卧推', queries: ['卧推'] }, {}, { withHistory: false }), /either query or queries/);
});

test('identical consecutive sets share a line; any difference starts a new one', () => {
  const set = { w: 40, r: 10 };
  assert.deepEqual(describeSets([set, set, { ...set, rir: 1 }, set], 'kg').map(({ from, to }) => [from, to]), [[1, 2], [3, 3], [4, 4]]);
});

test('a training preview names exercises in Chinese', () => {
  const state = { _rev: 1, unit: 'kg', workouts: [], routines: [] };
  const training = createTraining({ read: () => state, append: () => state, defaultTimezone: 'Asia/Taipei', autoSaveUsers: '*' });
  const sets = Array.from({ length: 4 }, () => ({ weight: 60, reps: 8 }));
  const { confirmation_summary: summary } = training.previewUpdate(user, grant, {
    date: '2026-10-14', workout: { exercises: [{ exercise_id: '0025', mode: 'reps', sets }] },
  });
  assert.match(summary, /"杠铃卧推" \[0025\]/);
  assert.match(summary, /Set 1–4: 60 kg × 8/);
});

const rice = { name: '米饭', brand: '', basis: { quantity: 100, unit: 'g' }, nutrients: { calories: 116, protein: 2.6, carbs: 25.9, fat: 0.3 }, source: 'Label', preparation: 'cooked', servings: [] };

test('one food lookup covers a meal and reports what is missing', () => {
  const state = { foods: { rice, cola: { ...rice, name: '可乐', brand: '可口' } } };
  const result = matchFoods(state, { queries: ['米饭', '可口可乐', '可乐一罐', '牛腩'], include_archived: false });
  assert.deepEqual(result.matches.map(m => m.food_ids), [['rice'], ['cola'], ['cola'], []]);
  assert.deepEqual(result.matches.map(m => m.match), ['exact', 'exact', 'partial', 'none']);
  assert.equal(result.foods.length, 2);
});

test('nutrition summaries stay readable and corrections list each changed field', () => {
  let state = { _rev: 1, foods: { rice } };
  const nutrition = createNutrition({ read: () => structuredClone(state), append: (_, d) => (state = appendNutritionUpdate(state, d)), autoSaveUsers: '*' });
  const item = { item_id: 'a', food_id: 'rice', quantity: 200, unit: 'g' };
  const created = nutrition.preview(user, grant, {
    timezone: 'Asia/Taipei', entries: [{ date: '2026-10-14', meal: 'Dinner', source: 'Label', items: [item] }],
  });
  assert.match(created.confirmation_summary, /Log 2026-10-14 Dinner:\n {2}Total: 232 kcal, protein 5\.2 g/);
  assert.match(created.confirmation_summary, /"米饭" 200 g, 232 kcal/);
  assert.match(created.confirmation_summary, /added sugar unknown/);
  assert.ok(!created.confirmation_summary.includes('food_snapshot'));
  nutrition.save(user, grant, created.draft_id, true, created.confirmation_summary);

  const id = Object.keys(state.nutritionEntries)[0];
  const corrected = nutrition.preview(user, grant, {
    timezone: 'Asia/Taipei', expected_revision: state._rev, patches: [{ id, item_updates: [{ item_id: 'a', quantity: 150 }] }],
  });
  assert.match(corrected.confirmation_summary, /items › "米饭" › quantity: 200 → 150/);
  assert.match(corrected.confirmation_summary, /calories: 232 → 174/);

  const deleted = nutrition.preview(user, grant, { timezone: 'Asia/Taipei', delete_ids: [id] });
  assert.match(deleted.confirmation_summary, /DELETE 2026-10-14 Dinner/);
  assert.equal(deleted.authorization.requires_user_confirmation, true);
});

test('field changes report added and removed rows', () => {
  const row = (id, name) => ({ id, name, quantity: 1 });
  assert.deepEqual(fieldChanges({ servings: [row('a', 'cup')] }, { servings: [row('b', 'bowl')] }).length, 2);
  assert.deepEqual(fieldChanges({ x: 1, _ts: 1 }, { x: 1, _ts: 2 }), []);
});
