import {cleanFood,FOOD_NUTRIENTS,foodList} from '../../frontend/src/lib/foods.js';
import {foodSearch} from '../../frontend/src/lib/food-search.js';

const normalize=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const MATCHES_PER_QUERY=5;

export function matchFoods(state,{queries,include_archived}) {
  const search=foodSearch(foodList(state,{include_archived})),found=new Map();
  const matches=queries.map(query=>{
    const hits=search(query).slice(0,MATCHES_PER_QUERY);
    for(const {food} of hits)found.set(food.id,food);
    return {query,match:hits[0]?.match||'none',food_ids:hits.map(({food})=>food.id)};
  });
  return {
    matches,
    foods:[...found.values()],
    instructions:'food_ids are candidates, best first; check preparation, brand and basis. match=exact is the saved name or an alias. For abbreviation, approximate or several plausible foods, use the brand and wording to decide, otherwise ask; once settled, store the wording with foods[].operation=add_aliases in the same preview. match=none means the food is not saved: use a food_snapshot, or create it from a complete label.',
  };
}
const identity=f=>[normalize(f.name),normalize(f.brand),f.preparation,f.basis.unit];
const sameIdentity=(a,b)=>JSON.stringify(identity(a))===JSON.stringify(identity(b));
// Compare per basis unit, so a 50 g label matches the equivalent 100 g label.
const sameNutrients=(a,b)=>FOOD_NUTRIENTS.every(key=>{
  const x=a.nutrients[key],y=b.nutrients[key];
  return x==null||y==null?x==null&&y==null:Math.abs(x/a.basis.quantity-y/b.basis.quantity)<1e-9;
});

export function checkNewFood(library,id,input) {
  const food=cleanFood(input);
  for(const [existingId,raw] of Object.entries(library.foods||{})) {
    if(existingId===id||!raw?.name)continue;
    const existing=cleanFood(raw);
    if(food.source==='Label'&&existing.source==='Label'&&normalize(food.name)===normalize(existing.name)&&normalize(food.brand)!==normalize(existing.brand)&&(!normalize(food.brand)||!normalize(existing.brand)))throw Error(`Ambiguous food brand for food_id ${existingId}: ask which brand or product version the user means before creating a food. Do not invent a brand.`);
    if(!sameIdentity(food,existing))continue;
    if(food.source===existing.source&&sameNutrients(food,existing))throw Error(`Duplicate food: reuse food_id ${existingId}, or restore it if archived.`);
    if(food.source==='Label'&&existing.source==='Label')throw Error(`Different label for food_id ${existingId}: distinguish the brand or product version before creating a new food.`);
  }
}
