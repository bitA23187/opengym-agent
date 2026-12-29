import {z} from 'zod';
import {FOOD_UNITS,FOOD_PREPARATIONS,FOOD_ALIAS_LIMIT} from '../../frontend/src/lib/foods.js';
const nutrient=z.number().nonnegative().max(5000).nullable().optional();
export const sugarDescription = 'Sugar (g). Use labeled added sugars if present, otherwise labeled sugar or total sugars. Use null for unknown.';
export const addedSugar = nutrient.describe(sugarDescription);
export const foodSchema=z.object({name:z.string().trim().min(1).max(120),brand:z.string().max(120).optional(),
  alcohol_unknown:z.boolean().optional().describe('True only if contains alcohol with unknown ethanol g; omit otherwise.'),
  basis:z.object({quantity:z.number().positive().max(10000),unit:z.enum(FOOD_UNITS)}).strict().describe("Reference amount (e.g. 100 g)."),
  nutrients:z.object({calories:z.number().nonnegative().max(30000).nullable().optional(),protein:nutrient,carbs:nutrient,fat:nutrient,alcohol:nutrient,added_sugar:addedSugar}).strict().describe("Per basis (kcal, g); null/omitted if unknown."),
  source:z.enum(['Label','Estimate','Weighed estimate','GPT estimate']).describe("Nutrient source (prefer Label)."),
  preparation:z.enum(FOOD_PREPARATIONS).default('unspecified').describe("Basis preparation state (raw/cooked/as_sold)."),
  source_reference:z.string().max(500).optional().describe("Label/estimate reference (include kJ if converted)."),
  servings:z.array(z.object({id:z.string().min(1).max(64),name:z.string().min(1).max(80),quantity:z.number().positive().max(10000),unit:z.enum(FOOD_UNITS)}).strict()).max(30).default([]),archived:z.boolean().optional()}).strict();
export const mealItemSchema=z.object({
  item_id:z.string().min(1).max(64).describe("Stable item ID."),
  food_id:z.string().min(1).max(100).optional().describe("Food ID from list_foods or this batch."),
  quantity:z.number().positive().max(10000).describe("Consumed amount in unit."),
  unit:z.enum(FOOD_UNITS),
  serving_id:z.string().min(1).max(64).optional().describe("Saved serving ID."),
  food_snapshot:foodSchema.optional().describe("Snapshot for estimate or preserving meal values."),
}).strict().refine(i=>!!i.food_id||!!i.food_snapshot,'Provide food_id or an explicit food snapshot');
const aliases=z.array(z.string().trim().min(1).max(120)).max(FOOD_ALIAS_LIMIT).optional();
export const foodUpdateSchema=z.object({
  operation:z.enum(['upsert','add_aliases','archive','restore','delete']),
  id:z.string().min(1).max(100).optional().describe('Explicit ID when referenced by entries in this batch; otherwise generated.'),
  food:foodSchema.extend({aliases:aliases.describe('Short names the user says; name keeps the full printed name. Omit to keep saved ones.')}).optional(),
  aliases:aliases.describe('add_aliases only.'),
}).strict();
