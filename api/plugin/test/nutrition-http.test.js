import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {createPlugin} from '../server.js';
import {openStore,hash,random} from '../store.js';
import {nutritionEntryRef} from '../audit.js';
import {appendNutritionUpdate} from '../nutrition.js';
test('HTTP scopes separate nutrition and health from training; confirmed saves and read-only grants',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gym-nutrition-http-')),user={id:'alice',sv:0};
 let state={unit:'kg',routines:[],workouts:[],_rev:1,_wid:'a'};
 const store=openStore(dir),tokens={};
 for(const [name,scopes] of Object.entries({training:['training:read','training:write'],read:['nutrition:read'],write:['nutrition:read','nutrition:write'],health:['health:read']})) {
  const token=random();tokens[name]=token;store.data.grants[name]={uid:user.id,sv:0,client:'fixture',exp:Date.now()+60000};store.data.tokens[hash(token)]={type:'access',grant:name,client:'fixture',scopes,exp:Date.now()+60000};
 }
 store.save();let healthUser=null;const events=[];
 const app=createPlugin({origin:'https://gym.test',dataDir:dir,userById:id=>id===user.id?user:null,readSession:()=>null,read:()=>structuredClone(state),appendNutrition:(u,d)=>state=appendNutritionUpdate(state,d),dailyHealth:{summary:(uid,input)=>{healthUser=uid;return {...input,days:[]}}},auditSink:event=>events.push(event)});
 const server=http.createServer(app.app);await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true})});let id=0;
 async function call(name,args,token){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/plugin/mcp`,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})});assert.equal(r.status,200);return (await r.json()).result}
 const range={from:'2026-10-23',to:'2026-10-23'},input={timezone:'Asia/Taipei',entries:[{date:'2026-10-23',meal:'Lunch',source:'Label',description:'PRIVATE_NUTRITION_DETAIL',calories:500,protein:35,carbs:50,fat:null,alcohol:0}]};
 assert.equal((await call('get_nutrition',range,tokens.training)).isError,true);
 assert.equal((await call('preview_nutrition_update',input,tokens.read)).isError,true);
 const preview=await call('preview_nutrition_update',input,tokens.write);assert.ok(!preview.isError);assert.ok(!state.nutritionEntries);
 const draft=JSON.parse(preview.content[0].text),save={draft_id:draft.draft_id,confirmed:true,confirmation_summary:draft.confirmation_summary};
 assert.equal((await call('save_nutrition_update',save,tokens.read)).isError,true);
 assert.ok(!((await call('save_nutrition_update',save,tokens.write)).isError));
 const read=JSON.parse((await call('get_nutrition',range,tokens.read)).content[0].text);assert.equal(read.days[0].totals.calories.value,500);assert.equal(read.days[0].totals.fat.value,null);
 // The real MCP boundary must preserve operation intent and enforce duplicate review.
 assert.equal((await call('preview_nutrition_update',{...input,entries:[{...input.entries[0],operation:'update'}]},tokens.write)).isError,true);
 const duplicate=JSON.parse((await call('preview_nutrition_update',input,tokens.write)).content[0].text);
 assert.equal(duplicate.requires_resolution,true);assert.equal(duplicate.changes.entries[0].before,null);
 assert.equal((await call('save_nutrition_update',{draft_id:duplicate.draft_id,confirmed:true,confirmation_summary:duplicate.confirmation_summary},tokens.write)).isError,true);
 const originalId=read.days[0].meals[0].id;
 const correction=JSON.parse((await call('preview_nutrition_update',{...input,expected_revision:read.revision,entries:[{...input.entries[0],id:originalId,operation:'update',calories:480}]},tokens.write)).content[0].text);
 assert.equal(correction.changes.entries[0].operation,'update');assert.equal(correction.changes.entries[0].before.calories,500);
 const corrected=JSON.parse((await call('save_nutrition_update',{draft_id:correction.draft_id,confirmed:true,confirmation_summary:correction.confirmation_summary},tokens.write)).content[0].text);
 assert.equal(corrected.verified,true);assert.equal(corrected.created_count,0);assert.equal(corrected.updated_count,1);assert.equal(corrected.days[0].meals.length,1);assert.equal(corrected.days[0].totals.calories.value,480);
 const goalPreview=await call('preview_nutrition_update',{timezone:'Asia/Taipei',goals:{calories:2200,protein:130,carbs:260,fat:70}},tokens.write);
 const gd=JSON.parse(goalPreview.content[0].text),gs={draft_id:gd.draft_id,confirmed:true,confirmation_summary:gd.confirmation_summary};
 assert.equal((await call('save_nutrition_update',gs,tokens.read)).isError,true);
 assert.ok(!(await call('save_nutrition_update',gs,tokens.write)).isError);
 assert.equal(JSON.parse((await call('get_nutrition',range,tokens.read)).content[0].text).goals.protein,130);
 const foodPreview=await call('preview_nutrition_update',{timezone:'Asia/Taipei',foods:[{operation:'upsert',id:'milk',food:{name:'Milk',basis:{quantity:100,unit:'ml'},nutrients:{calories:35,protein:3.5},source:'Label'}}]},tokens.write);
 assert.ok(!foodPreview.isError,JSON.stringify(foodPreview));const fd=JSON.parse(foodPreview.content[0].text);
 assert.ok(!(await call('save_nutrition_update',{draft_id:fd.draft_id,confirmed:true,confirmation_summary:fd.confirmation_summary},tokens.write)).isError);
 assert.equal(JSON.parse((await call('list_foods',{},tokens.read)).content[0].text).foods[0].id,'milk');
 assert.equal((await call('list_foods',{},tokens.training)).isError,true);
 const itemPreview=await call('preview_nutrition_update',{timezone:'Asia/Taipei',entries:[{date:'2026-10-23',meal:'Snack',source:'Label',eaten_at:'2026-10-24T00:30:00+08:00',items:[{item_id:'milk-item',food_id:'milk',quantity:250,unit:'ml'}]}]},tokens.write);
 assert.ok(!itemPreview.isError,JSON.stringify(itemPreview));const md=JSON.parse(itemPreview.content[0].text);
 assert.ok(!(await call('save_nutrition_update',{draft_id:md.draft_id,confirmed:true,confirmation_summary:md.confirmation_summary},tokens.write)).isError);
 const meals=JSON.parse((await call('get_nutrition',range,tokens.read)).content[0].text).days[0].meals;assert.equal(meals.find(m=>m.items).protein,8.8);
 const beforeSugar=JSON.parse((await call('get_nutrition',range,tokens.read)).content[0].text);
 assert.deepEqual(beforeSugar.added_sugar_limit,{grams:55,source:'energy_goal'});
 assert.deepEqual(beforeSugar.days[0].totals.added_sugar,{value:null,known:false});
 const sugarInput={timezone:'Asia/Taipei',expected_revision:beforeSugar.revision,patches:[
   {id:originalId,added_sugar:5},
   {id:meals.find(m=>m.items).id,item_updates:[{item_id:'milk-item',added_sugar:2}]},
 ],goals:{added_sugar:25}};
 const sugarPreview=await call('preview_nutrition_update',sugarInput,tokens.write);
 assert.ok(!sugarPreview.isError,JSON.stringify(sugarPreview));
 const sd=JSON.parse(sugarPreview.content[0].text);
 const sugarSave=await call('save_nutrition_update',{draft_id:sd.draft_id,confirmed:true,confirmation_summary:sd.confirmation_summary},tokens.write);
 assert.ok(!sugarSave.isError,JSON.stringify(sugarSave));
 const afterSugar=JSON.parse((await call('get_nutrition',range,tokens.read)).content[0].text);
 assert.deepEqual(afterSugar.added_sugar_limit,{grams:25,source:'custom'});
 assert.deepEqual(afterSugar.days[0].totals.added_sugar,{value:10,known:true});
 assert.equal(afterSugar.days[0].meals.find(m=>m.id===originalId).calories,480);
 assert.equal(afterSugar.days[0].meals.find(m=>m.items).items[0].nutrients.added_sugar,5);
 assert.equal(JSON.parse((await call('list_foods',{},tokens.read)).content[0].text).foods[0].nutrients.added_sugar,null);
 assert.equal((await call('preview_nutrition_update',sugarInput,tokens.write)).isError,true);
 assert.equal((await call('get_daily_health',{...range,timezone:'Asia/Taipei'},tokens.write)).isError,true);
 assert.ok(!(await call('get_daily_health',{...range,timezone:'Asia/Taipei'},tokens.health)).isError);assert.equal(healthUser,user.id);
 const missing=events.find(e=>e.phase==='nutrition_rejected'&&e.reason==='missing_entry_id');assert.ok(missing);assert.equal(missing.operations[0].operation,'update');assert.equal(missing.operations[0].entry_ref,null);
 const duplicateLog=events.find(e=>e.tool==='save_nutrition_update'&&e.phase==='nutrition_rejected'&&e.reason==='potential_duplicate');assert.ok(duplicateLog);assert.equal(duplicateLog.duplicates[0].existing_entry_ref,nutritionEntryRef(originalId));
 const saved=events.find(e=>e.phase==='nutrition_saved'&&e.operations.some(o=>o.operation==='update'));assert.ok(saved);assert.equal(saved.operations[0].entry_ref,nutritionEntryRef(originalId));
 for(const event of [missing,duplicateLog,saved])assert.ok(events.some(e=>e.request_id===event.request_id&&e.phase==='received'));
 const logs=JSON.stringify(events);for(const secret of ['PRIVATE_NUTRITION_DETAIL',originalId,draft.draft_id,save.confirmation_summary,...Object.values(tokens)])assert.equal(logs.includes(secret),false);

});
