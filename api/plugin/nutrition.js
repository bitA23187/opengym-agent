import crypto from 'node:crypto';
import { z } from 'zod';
import { directSaveUsers, permitsDirectSave, directSaveSource } from './save-policy.js';
import { NUTRITION_WORKFLOW } from './nutrition-workflow.js';
import { isoDate, timeZone, localToday } from './reads-schema.js';
import { createDrafts } from './drafts.js';
import { commitPluginUpdate } from './state.js';
import { highestStamp } from '../../frontend/src/lib/sync-merge.js';
import {
  MEALS,
  NUTRITION_SOURCES,
  cleanMeal,
  putMeal,
  removeMeal,
  nutritionRange,
  addedSugarLimit,
} from '../../frontend/src/lib/nutrition.js';
import { foodSchema, mealItemSchema, foodUpdateSchema, addedSugar, sugarDescription } from './food-schema.js';
import { putFood, foodItem } from '../../frontend/src/lib/foods.js';
import { nutritionAudit, nutritionFailureReason } from './audit.js';
import { nutritionDuplicates } from './nutrition-duplicates.js';
import { nutritionSummary } from './nutrition-summary.js';
import { checkNewFood } from './food-matching.js';

const value = z.number().nonnegative().max(5000).nullable().optional();

export const nutritionReadShape = {
  from: isoDate.describe('First logical day, YYYY-MM-DD.'),
  to: isoDate.describe('Through YYYY-MM-DD (≤366 days).'),
  detail_level: z.enum(['full', 'totals']).default('full').describe('totals for intake vs goals. full for meals, logging or edits.'),
};

const goalsShape = z.object({
  calories: z.number().nonnegative().max(30000).nullable().optional(),
  protein: value,
  carbs: value,
  fat: value,
  added_sugar: value.describe('Daily added-sugars limit (g); null restores automatic reference.'),
}).strict().refine(g => Object.keys(g).length > 0, 'Provide at least one goal.');

const itemPatchSchema = z.object({
  item_id: z.string().min(1).max(64).describe('Existing item ID.'),
  quantity: z.number().positive().max(10000).optional().describe('Updated quantity in existing unit.'),
  food_snapshot: foodSchema.optional().describe('Complete corrected snapshot (per basis).'),
  added_sugar: addedSugar.describe(`${sugarDescription} Use the existing snapshot basis. Null clears.`),
}).strict()
  .refine(
    i => i.quantity !== undefined || i.food_snapshot !== undefined || i.added_sugar !== undefined,
    'Provide a quantity, added sugars, or updated food snapshot.',
  )
  .refine(
    i => i.food_snapshot === undefined || i.added_sugar === undefined,
    'Provide either added_sugar or food_snapshot.',
  );

const mealPatchSchema = z.object({
  id: z.string().min(1).max(100),
  item_updates: z.array(itemPatchSchema).min(1).max(100).optional(),
  added_sugar: addedSugar.describe(`${sugarDescription} Use the amount for the entire meal without items. Null clears.`),
}).strict().refine(
  p => Boolean(p.item_updates) !== (p.added_sugar !== undefined),
  'Provide either item_updates or meal-level added_sugar.',
);

export const nutritionUpdateShape = {
  timezone: timeZone,
  expected_revision: z.number().int().nonnegative().optional().describe('Revision from get_nutrition (required for patches).'),
  patches: z.array(mealPatchSchema).min(1).max(50).optional().describe('Patch specific meal/item fields using stable IDs; preserves unmentioned items. Requires expected_revision.'),
  foods: z.array(foodUpdateSchema).min(1).max(50).optional().describe('Reusable food library changes (does not record consumption).'),
  goals: goalsShape.optional().describe('Patch requested daily goals (kcal, macros, added_sugar); null clears, omitted unchanged.'),
  review_questions: z.array(z.string().trim().min(1).max(500)).max(10).optional().describe('Unresolved questions on portions, preparation, units or outliers; preview again after clarifying.'),
  entries: z.array(
    z.object({
      operation: z.enum(['create', 'update']).optional().describe('Use update with original id for corrections.'),
      distinct_meal: z.boolean().optional().describe('With operation=create only: explicitly separate consumed meal.'),
      id: z.string().min(1).max(100).optional().describe('Original meal ID from get_nutrition for corrections.'),
      date: isoDate.describe('Logical nutrition date.'),
      meal: z.enum(MEALS).describe('Meal category (Daily total only if sole entry).'),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('Legacy HH:MM; prefer eaten_at.'),
      eaten_at: z.string().datetime({ offset: true }).optional().describe('Actual consumption timestamp with offset; keeps logical date separate.'),
      items: z.array(mealItemSchema).min(1).max(100).optional().describe('Items derive meal nutrients from snapshots.'),
      description: z.string().max(2000).optional(),
      source: z.enum(NUTRITION_SOURCES).describe('Value provenance (prefer Label when available).'),
      alcohol_unknown: z.boolean().optional().describe('For meals without items: true if alcohol consumed with unknown amount.'),
      calories: z.number().nonnegative().max(30000).nullable().optional(),
      protein: value,
      carbs: value,
      fat: value,
      alcohol: value,
      added_sugar: addedSugar,
    }).strict(),
  ).max(50).optional().describe('Consumed meals; update replaces complete meal, preserving unmentioned items.'),
  delete_ids: z.array(z.string().min(1).max(100)).max(50).optional().describe('Existing meal IDs to delete on explicit request.'),
};

function changedFood({ operation, food, aliases }, old) {
  if (operation === 'upsert') return { ...food, aliases: food.aliases ?? old?.aliases };
  if (operation === 'add_aliases') return { ...old, aliases: [...(old.aliases || []), ...aliases] };
  return { ...old, archived: operation === 'archive' };
}

export function applyNutritionUpdate(s, update) {
  const now = Math.max(Date.now(), highestStamp(s) + 1);
  for (const f of update.foods || []) {
    if (f.operation === 'delete') s.foods = { ...s.foods, [f.id]: { _ts: now } };
    else putFood(s, f.id, f.food, now);
  }
  for (const id of update.delete_ids || []) removeMeal(s, id, now);
  for (const e of update.entries || []) putMeal(s, e.id, e, now);
  if (update.goals) {
    s.nutritionGoals = { ...s.nutritionGoals };
    for (const [key, v] of Object.entries(update.goals)) {
      if (v == null) delete s.nutritionGoals[key];
      else s.nutritionGoals[key] = v;
    }
  }
}

export function appendNutritionUpdate(cur, draft) {
  return commitPluginUpdate(
    cur,
    draft,
    next => applyNutritionUpdate(next, draft.nutritionUpdate),
    { conflictMessage: 'Nutrition data changed since preview. Read current data and preview again.' },
  );
}

export function createNutrition({ read, append, autoSaveUsers = directSaveUsers('NUTRITION') }) {
  const drafts = createDrafts();
  return {
    read(user, input) {
      const p = z.object(nutritionReadShape).strict().parse(input);
      const days = (Date.parse(p.to) - Date.parse(p.from)) / 86400000 + 1;
      if (days < 1 || days > 366) throw Error('Use an inclusive date range of 1 to 366 days.');
      const s = read(user);
      const range = nutritionRange(s, p.from, p.to);
      const totalsOnly = p.detail_level === 'totals';
      return {
        revision: s._rev || 0,
        units: {
          calories: 'kcal',
          protein: 'g',
          carbs: 'g',
          fat: 'g',
          alcohol: 'g pure ethanol',
          added_sugar: 'g',
        },
        days: totalsOnly
          ? range.map(({ meals, ...day }) => ({
              ...day,
              meal_ids: meals.map(meal => meal.id),
              sources: [...new Set(meals.map(meal => meal.source))],
            }))
          : range,
        goals: s.nutritionGoals || {},
        added_sugar_limit: addedSugarLimit(s.nutritionGoals),
        limitations:
          'Totals describe recorded intake. When added_sugar.known is false, a numeric value is a lower bound. Unknown is not zero; estimated values are not exact. Never infer actual consumption from meal suggestions.',
        ...(totalsOnly
          ? { detail_level: 'totals', logging_rules: 'Read full before logging or editing. Missing days are unknown.' }
          : { logging_rules: NUTRITION_WORKFLOW }),
      };
    },
    preview(user, grant, input, emit) {
      const log = nutritionAudit(emit);
      let auditContext = {};
      try {
        // Ignore obsolete completion flags from clients with cached tool schemas.
        const { completed_dates: _legacyCompletion, ...changesInput } = input;
        const p = z.object(nutritionUpdateShape).strict().parse(changesInput);
        auditContext = p;
        log('intent', auditContext);
        const s = read(user);
        const today = localToday(p.timezone);
        if (p.expected_revision !== undefined && p.expected_revision !== (s._rev || 0)) {
          throw Error('Nutrition data changed. Read current data and preview again.');
        }
        if (p.patches?.length && p.expected_revision === undefined) {
          throw Error('Patches require expected_revision from get_nutrition.');
        }
        if (!p.entries?.length && !p.patches?.length && !p.delete_ids?.length && !p.goals && !p.foods?.length) {
          throw Error('Provide nutrition changes.');
        }

        const seenFoods = new Set();
        const library = structuredClone(s);
        const foods = (p.foods || []).map(f => {
          const id = f.id || crypto.randomUUID();
          const old = library.foods?.[id];
          if (seenFoods.has(id)) throw Error('Each food may be changed only once per preview.');
          seenFoods.add(id);
          if (f.operation === 'upsert') {
            if (!f.food) throw Error('Upsert requires complete food details.');
            if (!old?.name) checkNewFood(library, id, f.food);
          } else if (!old?.name) {
            throw Error('Food ID not found.');
          } else if (f.food) {
            throw Error('Only upsert accepts food details.');
          }
          if ((f.operation === 'add_aliases') !== Boolean(f.aliases?.length)) {
            throw Error('add_aliases requires aliases, and only add_aliases accepts them outside food.');
          }
          if (f.operation === 'delete') {
            if (Object.values(s.nutritionEntries || {}).some(e => e.items?.some(i => i.food_id === id))) {
              throw Error('Food is used in history; archive it instead.');
            }
            library.foods = { ...library.foods, [id]: {} };
            return { operation: f.operation, id };
          }
          putFood(library, id, changedFood(f, old));
          return { operation: f.operation, id, food: library.foods[id] };
        });

        const seen = new Set();
        const patchEntries = (p.patches || []).map(patch => {
          const old = s.nutritionEntries?.[patch.id];
          if (!old?.date) throw Error('Patch target meal not found. Read nutrition history first.');
          if (patch.added_sugar !== undefined) {
            if (old.items?.length) throw Error('Patch added sugars on the relevant food items for this meal.');
            return { ...old, id: patch.id, operation: 'update', added_sugar: patch.added_sugar };
          }
          if (!old.items?.length) throw Error('Patch target meal has no food items.');
          const updates = new Map();
          for (const item of patch.item_updates) {
            if (updates.has(item.item_id) || !old.items.some(i => i.item_id === item.item_id)) {
              throw Error('Patch item ID missing or duplicated.');
            }
            updates.set(item.item_id, item);
          }
          return {
            ...old,
            id: patch.id,
            operation: 'update',
            items: old.items.map(item => {
              const update = updates.get(item.item_id);
              if (!update) return item;
              const { added_sugar, ...fields } = update;
              if (added_sugar === undefined) return { ...item, ...fields };
              const snapshot = item.food_snapshot;
              return {
                ...item,
                ...fields,
                food_snapshot: { ...snapshot, nutrients: { ...snapshot.nutrients, added_sugar } },
              };
            }),
          };
        });

        const entries = [...(p.entries || []), ...patchEntries].map(e => {
          if (e.date > today) throw Error('Only record food actually consumed on today or an earlier date.');
          if (e.operation === 'update' && !e.id) {
            throw Error('Update requires the original meal id. Read get_nutrition first.');
          }
          if (e.operation === 'create' && e.id) throw Error('Create cannot specify an existing meal id.');
          if (e.distinct_meal && e.operation !== 'create') {
            throw Error('distinct_meal requires explicit operation=create.');
          }
          const id = e.id || crypto.randomUUID();
          if (seen.has(id)) throw Error('Duplicate meal ID.');
          seen.add(id);
          if (e.id && !s.nutritionEntries?.[e.id]?.date) {
            throw Error('Meal ID not found. Read nutrition history first.');
          }
          if (e.eaten_at && Date.parse(e.eaten_at) > Date.now() + 60000) {
            throw Error('Actual eating time cannot be in the future.');
          }
          const items = e.items?.map(i => {
            // A supplied snapshot preserves past values when editing; explicit snapshots win over a later library update.
            const food = i.food_snapshot || library.foods?.[i.food_id];
            if (!food?.name || (!i.food_snapshot && food.archived)) {
              throw Error('Food ID is missing or archived. Read the food library first.');
            }
            return foodItem(i, food);
          });
          return {
            ...cleanMeal({ ...e, ...(items ? { items } : {}) }),
            id,
            operation: e.id ? 'update' : 'create',
            distinct_meal: e.distinct_meal === true,
          };
        });

        for (const id of p.delete_ids || []) {
          if (!s.nutritionEntries?.[id]?.date) throw Error('Meal ID not found.');
          if (seen.has(id)) throw Error('Cannot update and delete the same meal or delete it twice.');
          seen.add(id);
        }

        const update = {
          foods,
          entries,
          delete_ids: p.delete_ids || [],
          ...(p.goals ? { goals: p.goals } : {}),
        };
        const after = structuredClone(s);
        applyNutritionUpdate(after, update);

        const warnings = nutritionDuplicates(s, entries);
        const requiresResolution = warnings.some(w => w.requires_resolution);
        auditContext = {
          entries,
          delete_ids: update.delete_ids,
          warnings,
          ...(requiresResolution ? { reason: 'potential_duplicate' } : {}),
        };

        const changes = {
          foods: foods.map(f => ({
            id: f.id,
            before: s.foods?.[f.id] || null,
            after: after.foods?.[f.id] || null,
          })),
          entries: entries.map(e => ({
            operation: e.operation,
            before: s.nutritionEntries?.[e.id] || null,
            after: after.nutritionEntries[e.id],
            id: e.id,
          })),
          deleted: update.delete_ids.map(id => ({
            operation: 'delete',
            id,
            before: s.nutritionEntries[id],
            after: null,
          })),
          ...(p.goals ? { goals: { before: s.nutritionGoals || {}, after: after.nutritionGoals } } : {}),
        };

        const created = foods.filter(f => f.operation === 'upsert' && !s.foods?.[f.id]?.name);
        const createdIds = new Set(created.map(f => f.id));
        const items = entries.flatMap(e => e.items || []);
        const foodLibrarySummary = {
          reused_foods: new Set(items.filter(i => i.food_id && !createdIds.has(i.food_id)).map(i => i.food_id)).size,
          created_label_foods: created.filter(f => f.food.source === 'Label').length,
          created_estimate_foods: created.filter(f => f.food.source !== 'Label').length,
          temporary_estimate_items: items.filter(i => !i.food_id && i.estimated).length,
          temporary_label_items: items.filter(i => !i.food_id && !i.estimated).length,
        };

        const summary = nutritionSummary({
          timezone: p.timezone,
          foods: changes.foods.map((change, i) => ({ ...change, operation: foods[i].operation })),
          entries: changes.entries,
          deleted: changes.deleted,
          goals: changes.goals,
          library: foodLibrarySummary,
          warnings,
        });
        if (summary.length > 60000) {
          throw Error('Preview exceeds 60000 characters; split nutrition changes into smaller batches.');
        }

        const reviewQuestions = [
          ...(p.review_questions || []),
          ...(requiresResolution
            ? ['Potential duplicate meal: read the existing entry and reuse its id for corrections, or explicitly identify a separate consumed meal with operation=create and distinct_meal=true.']
            : []),
        ];
        const autoSave =
          permitsDirectSave(autoSaveUsers, user.id) &&
          !update.delete_ids.length &&
          foods.every(f => ['upsert', 'add_aliases', 'restore'].includes(f.operation)) &&
          !reviewQuestions.length;
        const affectedDates = [
          ...new Set(
            [
              ...update.entries.flatMap(e => [e.date, s.nutritionEntries?.[e.id]?.date]),
              ...update.delete_ids.map(id => s.nutritionEntries?.[id]?.date),
            ].filter(Boolean),
          ),
        ].sort();

        const instructions = reviewQuestions.length
          ? 'Ask the review_questions; resolve them and create a fresh preview before saving.'
          : autoSave
            ? 'Direct-save policy is enabled for this account for reported intake, requested goals and requested food-library changes. Compare the original wording with this summary first: portions, raw/cooked weights, units and conflicting totals. Clarify concerns before saving; empty review_questions is not proof of clarity. Otherwise call save_nutrition_update now with confirmed=true and the exact confirmation_summary, without showing a preview or asking for another reply, then summarize success. Host tool approval still applies.'
            : 'Show the complete confirmation_summary and save only after explicit user confirmation.';

        const preview = drafts.preview(
          user,
          grant,
          s,
          summary,
          {
            nutritionUpdate: update,
            affectedDates,
            reviewQuestions,
            nutritionWarnings: warnings,
          },
          { instructions },
        );
        log('previewed', auditContext);
        return {
          ...preview,
          changes,
          warnings,
          requires_resolution: requiresResolution,
          food_library_summary: foodLibrarySummary,
          review_questions: reviewQuestions,
          authorization: {
            requires_user_confirmation: !autoSave,
            source: autoSave ? directSaveSource(autoSaveUsers) : 'preview_confirmation',
            scope: 'nutrition',
          },
        };
      } catch (error) {
        log('rejected', { ...auditContext, reason: nutritionFailureReason(error, auditContext) });
        throw error;
      }
    },
    save(user, grant, id, confirmed, summary, emit) {
      const log = nutritionAudit(emit);
      let auditContext = {};
      try {
        const result = drafts.save(
          user,
          grant,
          id,
          confirmed,
          summary,
          d => {
            const update = d.nutritionUpdate;
            const next = append(user, d);
            const entryResults = update.entries.map(e => ({ operation: e.operation, entry_id: e.id }));
            return {
              saved: true,
              verified: true,
              revision: next._rev,
              created_count: entryResults.filter(e => e.operation === 'create').length,
              updated_count: entryResults.filter(e => e.operation === 'update').length,
              deleted_count: update.delete_ids.length,
              entries: entryResults,
              deleted_ids: update.delete_ids,
              days: (d.affectedDates || []).flatMap(date => nutritionRange(next, date, date)),
              instructions: 'Verify target IDs and daily totals before reporting success. Refresh OpenGym to sync nutrition.',
            };
          },
          {
            beforeReviewCheck(d) {
              auditContext = { ...d.nutritionUpdate, warnings: d.nutritionWarnings };
              log('intent', auditContext);
            },
          },
        );
        log('saved', {
          entries: result.entries,
          deleted_ids: result.deleted_ids,
          already_saved: result.already_saved,
        });
        return result;
      } catch (error) {
        log('rejected', { ...auditContext, reason: nutritionFailureReason(error, auditContext) });
        throw error;
      }
    },
  };
}
