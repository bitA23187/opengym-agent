import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNutrition,appendNutritionUpdate} from '../nutrition.js';
import {mergeStates} from '../../../frontend/src/lib/sync-merge.js';
const user={id:'alice'},grant='g';
const meal={date:'2026-10-23',meal:'Lunch',source:'GPT estimate',protein:35,carbs:50,fat:null,alcohol:null,description:'熟米饭150g，鸡胸肉100g'};
function setup(){let state={unit:'kg',_rev:1,_wid:'first',workouts:[],routines:[],nutritionEntries:{}};const service=createNutrition({read:()=>state,append:(u,d)=>state=appendNutritionUpdate(state,d)});return {service,get state(){return state}}}
test('structured alcohol previews and legacy get_nutrition keep partial sums and other nutrients',()=>{
 const h=setup(),snapshot=(name,alcohol)=>({name,basis:{quantity:1,unit:'serving'},nutrients:{calories:100,protein:2,carbs:3,fat:1,alcohol},source:'Estimate'});
 for(const [date,alcohol] of [['2026-11-05',30.377],['2026-11-06',22.092]]){
  const items=[{item_id:'ipa',quantity:1,unit:'serving',food_snapshot:snapshot('IPA',alcohol)},{item_id:'other',quantity:1,unit:'serving',food_snapshot:snapshot('Food',null)}];
  const input={date,meal:'Snack',source:'Estimate',items,alcohol:99};
  const p=h.service.preview(user,grant,{timezone:'Asia/Taipei',entries:[input]});
  assert.equal(p.changes.entries[0].after.alcohol,Math.round(alcohol*10)/10);
  h.service.save(user,grant,p.draft_id,true,p.confirmation_summary);
  const saved=Object.values(h.state.nutritionEntries).find(e=>e.date===date);saved.alcohol=null;
 }
 const before=structuredClone(h.state),days=h.service.read(user,{from:'2026-11-05',to:'2026-11-06'}).days;
 assert.deepEqual(days.map(d=>d.totals.alcohol),[{value:30.4,known:true},{value:22.1,known:true}]);
 assert.deepEqual(days.map(d=>d.meals[0].calories),[200,200]);assert.deepEqual(h.state,before);
});
test('preview does not write, save requires matching confirmation; retry is idempotent',()=>{
 const h=setup(),p=h.service.preview(user,grant,{timezone:'Asia/Taipei',entries:[meal]});assert.equal(Object.keys(h.state.nutritionEntries).length,0);
 assert.throws(()=>h.service.save(user,grant,p.draft_id,false,p.confirmation_summary));assert.throws(()=>h.service.save({id:'bob'},grant,p.draft_id,true,p.confirmation_summary));
 assert.equal(h.service.save(user,grant,p.draft_id,true,p.confirmation_summary).saved,true);assert.equal(h.state._rev,2);assert.equal(Object.keys(h.state.nutritionEntries).length,1);
 assert.equal(h.service.save(user,grant,p.draft_id,true,p.confirmation_summary).already_saved,true);
 const r=h.service.read(user,{from:meal.date,to:meal.date});assert.equal(r.days[0].totals.fat.value,null);assert.equal(r.days[0].meals[0].description,meal.description);
});
test('stale previews fail; edits, completion and deletions sync with stale clients',()=>{
 const h=setup(),stale=structuredClone(h.state),p=h.service.preview(user,grant,{timezone:'Asia/Taipei',entries:[meal]}),p2=h.service.preview(user,grant,{timezone:'Asia/Taipei',entries:[{...meal,meal:'Snack'}]});
 h.service.save(user,grant,p.draft_id,true,p.confirmation_summary);assert.throws(()=>h.service.save(user,grant,p2.draft_id,true,p2.confirmation_summary),/changed/);
 const id=Object.keys(h.state.nutritionEntries)[0],d=h.service.preview(user,grant,{timezone:'Asia/Taipei',delete_ids:[id]});const before=structuredClone(h.state);h.service.save(user,grant,d.draft_id,true,d.confirmation_summary);
 for(const client of [stale,before])assert.equal(h.service.read(user,{from:meal.date,to:meal.date}).days.length,0),assert.equal(Object.values(mergeStates(client,h.state).nutritionEntries).filter(e=>e.date).length,0);
});
test('rejects daily totals mixed with meals, future intake, completion without records',()=>{
 const h=setup();for(const input of [{entries:[meal,{...meal,meal:'Daily total'}]},{entries:[{...meal,date:'2999-01-01'}]},{completed_dates:[meal.date]}])assert.throws(()=>h.service.preview(user,grant,{timezone:'Asia/Taipei',...input}));
});
test('account preference saves intake/completion/goals; questions block saving; other accounts and deletions require confirmation',()=>{
 let state={_rev:1,_wid:'a',routines:[],workouts:[],nutritionGoals:{calories:2000,protein:100,fat:60}};
 const service=createNutrition({read:()=>state,append:(u,d)=>state=appendNutritionUpdate(state,d),autoSaveUsers:['alice']});
 const input={timezone:'Asia/Taipei',entries:[meal],completed_dates:[meal.date],goals:{protein:120,carbs:250,fat:null}};
 const p=service.preview(user,grant,input);assert.equal(p.authorization.requires_user_confirmation,false);
 assert.deepEqual(p.changes.goals.after,{calories:2000,protein:120,carbs:250});
 service.save(user,grant,p.draft_id,true,p.confirmation_summary);
 const result=service.read(user,{from:meal.date,to:meal.date});assert.equal(Object.hasOwn(result.days[0],'complete'),false);assert.equal(result.goals.protein,120);assert.equal(result.goals.calories,2000);assert.equal(result.goals.fat,undefined);
 const id=result.days[0].meals[0].id;
 assert.equal(service.preview(user,grant,{timezone:'Asia/Taipei',delete_ids:[id]}).authorization.requires_user_confirmation,true);
 assert.equal(service.preview({id:'bob'},grant,{timezone:'Asia/Taipei',goals:{calories:2200}}).authorization.requires_user_confirmation,true);
 const q=service.preview(user,grant,{timezone:'Asia/Taipei',goals:{calories:2500},review_questions:['Did you mean kcal or kJ?']});assert.equal(q.authorization.requires_user_confirmation,true);
 assert.throws(()=>service.save(user,grant,q.draft_id,true,q.confirmation_summary),/Resolve review_questions/);assert.equal(state.nutritionGoals.calories,2000);
 assert.throws(()=>service.preview(user,grant,{timezone:'Asia/Taipei',goals:{}}));
 assert.throws(()=>service.preview(user,grant,{timezone:'Asia/Taipei',goals:{protein:-1}}));
 assert.throws(()=>service.preview(user,grant,{timezone:'Asia/Taipei',goals:{alcohol:20}}));
});
test('goal-only saves preserve intake and reject stale revisions and mismatched grants',()=>{
 const h=setup(),a=h.service.preview(user,grant,{timezone:'Asia/Taipei',entries:[meal]}),g=h.service.preview(user,grant,{timezone:'Asia/Taipei',goals:{calories:2200}});
 h.service.save(user,grant,a.draft_id,true,a.confirmation_summary);
 assert.throws(()=>h.service.save(user,grant,g.draft_id,true,g.confirmation_summary),/changed/);
 const p=h.service.preview(user,grant,{timezone:'Asia/Taipei',goals:{calories:2200}});
 assert.throws(()=>h.service.save(user,'other',p.draft_id,true,p.confirmation_summary));
 h.service.save(user,grant,p.draft_id,true,p.confirmation_summary);
 assert.equal(Object.keys(h.state.nutritionEntries).length,1);assert.equal(h.state.nutritionGoals.calories,2200);
});

test('legacy completion flags are ignored; reads and writes have no day status',()=>{
 const h=setup(),p=h.service.preview(user,grant,{timezone:'Asia/Taipei',entries:[meal],completed_dates:[meal.date]});
 assert.equal(Object.hasOwn(p.changes,'completed_dates'),false);
 h.service.save(user,grant,p.draft_id,true,p.confirmation_summary);
 assert.equal(h.state.nutritionDays,undefined);
 assert.equal(Object.hasOwn(h.service.read(user,{from:meal.date,to:meal.date}).days[0],'complete'),false);
});

test('opted-in food upserts and restores save directly, including mixed meals; review and removal still gate saves',()=>{
 let state={_rev:1,_wid:'a',routines:[],workouts:[]};
 const service=createNutrition({read:()=>state,append:(u,d)=>state=appendNutritionUpdate(state,d),autoSaveUsers:['alice']});
 const food={name:'Milk',basis:{quantity:100,unit:'ml'},nutrients:{calories:35,protein:3.5},source:'Label'};
 const input={timezone:'Asia/Taipei',foods:[{operation:'upsert',id:'milk',food}],entries:[{...meal,items:[{item_id:'glass',food_id:'milk',quantity:250,unit:'ml'}]}]};
 let p=service.preview(user,grant,input);assert.equal(p.authorization.requires_user_confirmation,false);
 service.save(user,grant,p.draft_id,true,p.confirmation_summary);assert.equal(state.foods.milk.name,'Milk');assert.equal(Object.values(state.nutritionEntries)[0].protein,8.8);
 p=service.preview(user,grant,{timezone:input.timezone,foods:[{operation:'upsert',id:'milk',food:{...food,servings:[{id:'bottle',name:'Bottle',quantity:250,unit:'ml'}]}}]});assert.equal(p.authorization.requires_user_confirmation,false);service.save(user,grant,p.draft_id,true,p.confirmation_summary);
 assert.equal(service.preview({id:'bob'},grant,input).authorization.requires_user_confirmation,true);
 p=service.preview(user,grant,{...input,entries:undefined,review_questions:['Is the label per 100 ml?']});assert.equal(p.authorization.requires_user_confirmation,true);assert.throws(()=>service.save(user,grant,p.draft_id,true,p.confirmation_summary),/Resolve review_questions/);
 p=service.preview(user,grant,{timezone:input.timezone,foods:[{operation:'archive',id:'milk'}]});assert.equal(p.authorization.requires_user_confirmation,true);service.save(user,grant,p.draft_id,true,p.confirmation_summary);
 p=service.preview(user,grant,{timezone:input.timezone,foods:[{operation:'restore',id:'milk'}]});assert.equal(p.authorization.requires_user_confirmation,false);service.save(user,grant,p.draft_id,true,p.confirmation_summary);assert.equal(state.foods.milk.archived,false);
});

test('unknown alcohol can save before clarification, then resolve in place without name inference',()=>{
 const h=setup();
 const p=h.service.preview(user,grant,{timezone:'Asia/Taipei',entries:[{date:'2026-11-06',meal:'Snack',source:'Estimate',description:'A drink, volume not yet reported',alcohol_unknown:true}]});
 h.service.save(user,grant,p.draft_id,true,p.confirmation_summary);
 const read=()=>h.service.read(user,{from:'2026-11-06',to:'2026-11-06'}).days[0];
 assert.deepEqual(read().totals.alcohol,{value:null,known:false});
 const id=read().meals[0].id;
 const corrected=h.service.preview(user,grant,{timezone:'Asia/Taipei',expected_revision:h.state._rev,entries:[{id,operation:'update',date:'2026-11-06',meal:'Snack',source:'Estimate',description:'400ml IPA 7%',alcohol:22.092}]});
 h.service.save(user,grant,corrected.draft_id,true,corrected.confirmation_summary);
 assert.equal(read().meals.length,1);assert.equal(read().meals[0].id,id);assert.deepEqual(read().totals.alcohol,{value:22.1,known:true});
});

test('stale nutrition previews release quota after revision advances and preserveNutritionState avoids phantom changes',async()=>{
 const h=setup();
 const drafts=Array.from({length:10},(_,i)=>h.service.preview(user,grant,{timezone:'Asia/Taipei',goals:{calories:2000+i*10}}));
 assert.throws(()=>h.service.preview(user,grant,{timezone:'Asia/Taipei',goals:{calories:2500}}),/Too many pending previews/);
 assert.equal(h.service.save(user,grant,drafts[0].draft_id,true,drafts[0].confirmation_summary).saved,true);
 const next=h.service.preview(user,grant,{timezone:'Asia/Taipei',goals:{calories:2500}});
 assert.equal(h.service.save(user,grant,next.draft_id,true,next.confirmation_summary).saved,true);
 assert.throws(()=>h.service.save(user,grant,drafts[1].draft_id,true,drafts[1].confirmation_summary),/Preview expired/);
 const {preserveNutritionState}=await import('../../nutrition-state.js');
 const server={nutritionEntries:{b:{date:'2026-10-20',_ts:20},a:{date:'2026-10-19',_ts:10}},nutritionDays:{},foods:{}};
 const incoming={nutritionEntries:{a:{date:'2026-10-19',_ts:10},b:{date:'2026-10-20',_ts:20}}};
 assert.equal(preserveNutritionState(server,incoming,['added_sugar_v1']),false);
 const missing={nutritionEntries:{a:{date:'2026-10-19',_ts:10}}};
 assert.equal(preserveNutritionState(server,missing,['added_sugar_v1']),true);
 assert.equal(missing.nutritionEntries.b.date,'2026-10-20');
});
