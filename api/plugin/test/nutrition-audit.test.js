import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createNutrition,appendNutritionUpdate} from '../nutrition.js';
import {nutritionAudit,nutritionEntryRef} from '../audit.js';
const user={id:'private-account'},grant='private-grant';
const meal={date:'2020-02-03',meal:'Breakfast',source:'GPT estimate',description:'private-food-description',calories:780.5,protein:30};
function setup(){let state={_rev:1,_wid:'first',routines:[],workouts:[]};const events=[];const emit=(phase,details)=>events.push({phase,...details});const service=createNutrition({read:()=>structuredClone(state),append:(u,d)=>state=appendNutritionUpdate(state,d)});return {service,events,emit,get state(){return state}};}
const preview=(h,input,emit=h.emit)=>h.service.preview(user,grant,{timezone:'Asia/Taipei',...input},emit);
const save=(h,p,emit=h.emit)=>h.service.save(user,grant,p.draft_id,true,p.confirmation_summary,emit);
test('logs successful create/update/delete and replay using stable target fingerprints, never private contents',()=>{
 const h=setup(),p=preview(h,{entries:[meal]});save(h,p);const id=p.changes.entries[0].id;
 const edit=preview(h,{entries:[{...meal,id,operation:'update',calories:760.5}]});save(h,edit);save(h,edit);
 save(h,preview(h,{delete_ids:[id]}));
 const saved=h.events.filter(e=>e.phase==='nutrition_saved');assert.deepEqual(saved.map(e=>e.operations[0].operation),['create','update','update','delete']);
 assert.equal(saved[2].already_saved,true);assert.ok(saved.every(e=>e.operations[0].entry_ref===nutritionEntryRef(id)));
 const logs=JSON.stringify(h.events);for(const secret of [id,meal.description,meal.date,user.id,grant,p.draft_id,p.confirmation_summary,'780.5','760.5'])assert.equal(logs.includes(secret),false);
});
test('specific rejection reasons include missing target, operation mismatch, duplicate, revision, patch and unresolved review',()=>{
 const h=setup(),p=preview(h,{entries:[meal]});save(h,p);const id=p.changes.entries[0].id;
 const rejected=(fn,reason)=>{assert.throws(fn);assert.equal(h.events.at(-1).phase,'nutrition_rejected');assert.equal(h.events.at(-1).reason,reason);};
 rejected(()=>preview(h,{entries:[{...meal,operation:'update'}]}),'missing_entry_id');
 rejected(()=>preview(h,{entries:[{...meal,id:'private-missing-id',operation:'update'}]}),'entry_not_found');
 rejected(()=>preview(h,{entries:[{...meal,id,operation:'create'}]}),'operation_mismatch');
 rejected(()=>preview(h,{expected_revision:0,entries:[meal]}),'revision_conflict');
 rejected(()=>preview(h,{patches:[{id,item_updates:[{item_id:'missing',quantity:2}]}]}),'missing_revision');
 const dup=preview(h,{entries:[meal]});assert.equal(h.events.at(-1).reason,'potential_duplicate');
 rejected(()=>save(h,dup),'potential_duplicate');assert.equal(h.events.at(-1).duplicates[0].existing_entry_ref,nutritionEntryRef(id));
 const review=preview(h,{goals:{calories:2000},review_questions:['private-user-question']});rejected(()=>save(h,review),'unresolved_review_questions');
 const stale=preview(h,{entries:[{...meal,id}]});save(h,preview(h,{goals:{protein:100}}));rejected(()=>save(h,stale),'revision_conflict');
 const logs=JSON.stringify(h.events);for(const secret of ['private-missing-id','private-user-question',id])assert.equal(logs.includes(secret),false);
});
test('logging failures never alter preview, save, replay or rejection behavior',()=>{
 const h=setup(),broken=()=>{throw Error('log sink failed');};
 const p=preview(h,{entries:[meal]},broken);assert.equal(save(h,p,broken).saved,true);assert.equal(save(h,p,broken).already_saved,true);
 assert.throws(()=>preview(h,{entries:[{...meal,operation:'update'}]},broken),/original meal id/);
 assert.equal(Object.values(h.state.nutritionEntries).filter(e=>e.date).length,1);
});
test('log payloads are bounded and omit arbitrary fields, food snapshots, and raw IDs',()=>{
 const events=[],log=nutritionAudit((phase,details)=>events.push({phase,...details}));
 log('previewed',{entries:Array.from({length:100},()=>({operation:'create',id:'private-id',description:'private-description',food_snapshot:{name:'private-food'}})),warnings:Array.from({length:100},()=>({entry_id:'private-id',existing_entry_id:'private-old-id',requires_resolution:true,reason:'private-reason'}))});
 assert.equal(events[0].operations.length,50);assert.equal(events[0].operation_count,100);assert.equal(events[0].duplicates.length,50);assert.equal(events[0].duplicate_count,100);
 for(const secret of ['private-id','private-description','private-food','private-old-id','private-reason'])assert.equal(JSON.stringify(events).includes(secret),false);
});
