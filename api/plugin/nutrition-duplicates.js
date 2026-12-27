import {NUTRIENTS} from '../../frontend/src/lib/nutrition.js';
const normalized=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
const close=(a,b,tolerance=.15)=>a!=null&&b!=null&&Math.abs(a-b)<=Math.max(1,Math.max(a,b)*tolerance);
function sameFood(a,b) {
  const x=a.food_snapshot,y=b.food_snapshot;
  return !!(a.food_id&&a.food_id===b.food_id)||!!(x?.name&&y?.name&&normalized(x.name)===normalized(y.name)&&normalized(x.brand)===normalized(y.brand)&&x.preparation===y.preparation);
}
export function similarMeal(a,b) {
  if(a.date!==b.date||!b.date)return false;
  // A nearby actual timestamp can identify a correction even if the meal label changed.
  const nearTime=a.eaten_at&&b.eaten_at&&Math.abs(Date.parse(a.eaten_at)-Date.parse(b.eaten_at))<=30*60000;
  if(a.meal!==b.meal&&!nearTime)return false;
  if(a.items?.length&&b.items?.length) {
    const remaining=[...b.items];let matched=0;
    for(const item of a.items) {
      const index=remaining.findIndex(other=>sameFood(item,other)&&item.unit===other.unit&&item.serving_id===other.serving_id&&close(item.quantity,other.quantity));
      if(index>=0){matched++;remaining.splice(index,1);}
    }
    // Ignore generated item IDs and small nutrient-estimate changes.
    return matched/Math.max(a.items.length,b.items.length)>=.8;
  }
  const description=normalized(a.description);
  if(description&&description===normalized(b.description))return true;
  const known=NUTRIENTS.filter(k=>k!=='added_sugar'&&a[k]!=null&&b[k]!=null);
  return !description&&!normalized(b.description)&&known.length>=2&&known.every(k=>close(a[k],b[k],.05));
}
export function nutritionDuplicates(state,entries) {
  const candidates=new Map(Object.entries(state.nutritionEntries||{})),warnings=[];
  // Compare final versions, including updates and earlier creates in this batch.
  for(const e of entries)if(state.nutritionEntries?.[e.id]?.date)candidates.set(e.id,e);
  for(const e of entries) {
    if(state.nutritionEntries?.[e.id]?.date)continue;
    for(const [id,existing] of candidates)if(similarMeal(e,existing))warnings.push({
      potential_duplicate:true,entry_id:e.id,existing_entry_id:id,requires_resolution:!e.distinct_meal,
      reason:'Similar food and portions on the same logical nutrition day. Reuse the existing ID for a correction, or set operation=create and distinct_meal=true only for a separate consumed meal.',
    });
    candidates.set(e.id,e);
  }
  return warnings;
}
