import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNutrition,appendNutritionUpdate} from '../nutrition.js';
const user={id:'alice'},grant='g',timezone='Asia/Taipei',date='2020-02-03';
const food=(name,calories)=>({name,basis:{quantity:1,unit:'serving'},nutrients:{calories,protein:1,carbs:2,fat:1},source:'GPT estimate'});
const breakfast={date,meal:'Breakfast',source:'GPT estimate',description:'面、蛋、蔬菜、酸奶、汤',items:[
 ...[['noodles',350],['eggs',140],['vegetables',100],['yogurt',150.5],['soup',40]].map(([name,calories])=>({item_id:name,quantity:1,unit:'serving',food_snapshot:food(name,calories)})),
]};
function setup(){let state={_rev:1,_wid:'a',routines:[],workouts:[],nutritionEntries:{}};const service=createNutrition({read:()=>structuredClone(state),append:(u,d)=>state=appendNutritionUpdate(state,d),autoSaveUsers:['alice']});return {service,get state(){return state}};}
const preview=(h,input)=>h.service.preview(user,grant,{timezone,...input});
const save=(h,p)=>h.service.save(user,grant,p.draft_id,true,p.confirmation_summary);
const active=h=>Object.entries(h.state.nutritionEntries).filter(([,e])=>e.date);
function create(h,entry=breakfast){const p=preview(h,{entries:[entry]});save(h,p);return p.changes.entries[0].id;}
const corrected={...breakfast,items:breakfast.items.map(i=>i.item_id==='soup'?{...i,food_snapshot:food('soup',20)}:i)};
test('regression: soup correction preserves one breakfast and totals 760.5 kcal, with correct preview and save results',()=>{
 const h=setup(),id=create(h);assert.equal(h.state.nutritionEntries[id].calories,780.5);
 const p=preview(h,{entries:[{...corrected,id,operation:'update'}]});
 assert.equal(p.changes.entries[0].operation,'update');assert.equal(p.changes.entries[0].id,id);assert.equal(p.changes.entries[0].before.calories,780.5);assert.equal(p.changes.entries[0].after.calories,760.5);
 const result=save(h,p);assert.equal(result.created_count,0);assert.equal(result.updated_count,1);assert.equal(result.verified,true);assert.equal(result.days[0].meals.length,1);assert.equal(result.days[0].totals.calories.value,760.5);
 assert.equal(save(h,p).already_saved,true);assert.equal(active(h).length,1);
});
test('explicit update without original ID, unknown ID and contradictory intent never write',()=>{
 const h=setup(),id=create(h),before=structuredClone(h.state);
 for(const entry of [{...corrected,operation:'update'},{...corrected,id:'missing',operation:'update'},{...corrected,id,operation:'create'},{...corrected,distinct_meal:true}])assert.throws(()=>preview(h,{entries:[entry]}));
 assert.deepEqual(h.state,before);
});
test('omitted ID and operation cannot save a similar meal, including reordered items with new item IDs',()=>{
 const h=setup(),id=create(h),before=structuredClone(h.state);
 const p=preview(h,{entries:[{...corrected,description:'汤几乎没喝',items:[...corrected.items].reverse().map((i,n)=>({...i,item_id:'new-'+n}))}]});
 assert.equal(p.changes.entries[0].operation,'create');assert.equal(p.changes.entries[0].before,null);assert.equal(p.requires_resolution,true);assert.equal(p.authorization.requires_user_confirmation,true);assert.equal(p.warnings[0].existing_entry_id,id);
 assert.throws(()=>save(h,p),/Resolve review_questions/);assert.deepEqual(h.state,before);
});
test('separate identical meal requires explicit create and distinct_meal; same-draft retries remain idempotent',()=>{
 const h=setup();create(h);
 const blocked=preview(h,{entries:[{...breakfast,operation:'create'}]});assert.throws(()=>save(h,blocked));
 const p=preview(h,{entries:[{...breakfast,operation:'create',distinct_meal:true}]});assert.equal(p.requires_resolution,false);assert.equal(p.warnings[0].requires_resolution,false);
 assert.equal(save(h,p).created_count,1);assert.equal(save(h,p).already_saved,true);assert.equal(active(h).length,2);
});
test('fresh previews of repeated create requests block duplicates and repeated updates retain target ID',()=>{
 const h=setup(),id=create(h);const retry=preview(h,{entries:[breakfast]});assert.throws(()=>save(h,retry));
 for(let n=0;n<2;n++)save(h,preview(h,{entries:[{...corrected,id}]}));
 assert.equal(active(h).length,1);assert.equal(h.state.nutritionEntries[id].calories,760.5);
});
test('patch only changes the selected item, preserves other meals, rejects stale revisions',()=>{
 const h=setup(),id=create(h),other=create(h,{date,meal:'Lunch',source:'Label',calories:600});
 const before=structuredClone(h.state),patch={patches:[{id,item_updates:[{item_id:'soup',food_snapshot:food('soup',20)}]}],expected_revision:before._rev};
 const p=preview(h,patch);save(h,p);
 assert.equal(active(h).length,2);assert.deepEqual(h.state.nutritionEntries[other],before.nutritionEntries[other]);
 assert.deepEqual(h.state.nutritionEntries[id].items.slice(0,4),before.nutritionEntries[id].items.slice(0,4));assert.equal(h.state.nutritionEntries[id].calories,760.5);
 assert.throws(()=>preview(h,patch),/changed/);assert.throws(()=>preview(h,{patches:patch.patches}),/expected_revision/);
 const concurrent=preview(h,{...patch,expected_revision:h.state._rev});save(h,preview(h,{goals:{calories:2000}}));assert.throws(()=>save(h,concurrent),/changed/);
});
test('invalid patches cannot create meals, target unknown items, update items twice or collide with replacement/deletion',()=>{
 const h=setup(),id=create(h),before=structuredClone(h.state),item={item_id:'soup',quantity:.5};
 for(const input of [{patches:[{id:'missing',item_updates:[item]}]},{patches:[{id,item_updates:[{...item,item_id:'missing'}]}]},{patches:[{id,item_updates:[item,item]}]},{patches:[{id,item_updates:[item]}],entries:[{...breakfast,id}]},{patches:[{id,item_updates:[item]}],delete_ids:[id]}])assert.throws(()=>preview(h,{expected_revision:before._rev,...input}));
 assert.deepEqual(h.state,before);
});
test('duplicate detection covers same-batch and legacy description/totals, while unrelated meals remain allowed',()=>{
 const h=setup(),p=preview(h,{entries:[breakfast,corrected]});assert.equal(p.requires_resolution,true);assert.throws(()=>save(h,p));assert.equal(active(h).length,0);
 create(h,{date,meal:'Breakfast',source:'GPT estimate',description:'面条 鸡蛋 牛奶',calories:780.5});
 const legacy=preview(h,{entries:[{date,meal:'Breakfast',source:'GPT estimate',description:'面条，鸡蛋，牛奶',calories:760.5}]});assert.equal(legacy.requires_resolution,true);assert.throws(()=>save(h,legacy));
 create(h,{date,meal:'Breakfast',source:'Label',description:'燕麦水果',calories:400});assert.equal(active(h).length,2);
});
test('deleting original duplicate preserves corrected entry and returns deletion and daily totals',()=>{
 const h=setup(),old=create(h),kept=create(h,{...corrected,operation:'create',distinct_meal:true}),before=structuredClone(h.state.nutritionEntries[kept]);
 const p=preview(h,{delete_ids:[old]});assert.equal(p.changes.deleted[0].operation,'delete');
 const result=save(h,p);assert.equal(result.deleted_count,1);assert.equal(result.created_count,0);assert.equal(result.days[0].totals.calories.value,760.5);assert.equal(active(h).length,1);assert.deepEqual(h.state.nutritionEntries[kept],before);
});
test('actual time near midnight can flag renamed meal; different logical days and deletion tombstones do not match',()=>{
 const h=setup(),id=create(h,{...breakfast,eaten_at:'2020-02-03T00:10:00+08:00',date:'2020-02-02'});
 const p=preview(h,{entries:[{...corrected,meal:'Snack',date:'2020-02-02',eaten_at:'2020-02-03T00:15:00+08:00'}]});
 assert.equal(p.warnings[0].existing_entry_id,id);assert.throws(()=>save(h,p));
 create(h,breakfast);assert.equal(active(h).length,2);
 save(h,preview(h,{delete_ids:[id]}));
 const fresh=preview(h,{entries:[{...breakfast,date:'2020-02-02'}]});assert.equal(fresh.requires_resolution,false);save(h,fresh);
});
test('concurrent state change after preview is rejected at save time without modifying state',()=>{
 let state={_rev:1,_wid:'a',routines:[],workouts:[],nutritionEntries:{}};
 const service=createNutrition({read:()=>structuredClone(state),append:(u,d)=>state=appendNutritionUpdate(state,d)});
 const p=service.preview(user,grant,{timezone,entries:[breakfast]});
 state._rev=2;
 assert.throws(()=>service.save(user,grant,p.draft_id,true,p.confirmation_summary),/Nutrition data changed/);
 assert.deepEqual(state.nutritionEntries,{});
});
