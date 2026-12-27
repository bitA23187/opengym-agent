import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import http from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPlugin} from '../server.js';

const golden=JSON.parse(readFileSync(new URL('./golden-prompts.json',import.meta.url),'utf8'));
const reads=[
  'get_body_metrics','get_current_plan','get_daily_health','get_exercise_details',
  'get_nutrition','get_plan_versions','get_profile','get_training_log','get_training_notes',
  'get_training_session','get_training_summary','get_training_versions','get_training_workout',
  'list_custom_exercises','list_foods','list_training_history','search_exercises',
];
const previewKinds=['body_update','custom_exercise','nutrition_update','plan','plan_edit','training_session','training_update'];
const previews=previewKinds.map(kind=>`preview_${kind}`);
const saves=previewKinds.map(kind=>`save_${kind}`);
let dataDir,server,init,tools;

before(async()=>{
  dataDir=mkdtempSync(join(tmpdir(),'opengym-tool-metadata-'));
  const {app}=createPlugin({origin:'https://gym.test',dataDir,auditSink:()=>{}});
  server=http.createServer(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  async function rpc(method,params) {
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/plugin/mcp`,{
      method:'POST',
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),
    });
    assert.equal(response.status,200);
    const body=await response.json();
    assert.ok(body.result,JSON.stringify(body));
    return body.result;
  }
  init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'metadata-test',version:'1'}});
  tools=new Map((await rpc('tools/list',{})).tools.map(tool=>[tool.name,tool]));
});

after(async()=>{
  if(server?.listening)await new Promise(resolve=>server.close(resolve));
  if(dataDir)rmSync(dataDir,{recursive:true,force:true});
});

test('HTTP MCP advertises the stable tool surface, documented parameters and risk hints',()=>{
  assert.equal(init.serverInfo.name,'opengym-private-training');
  assert.match(init.serverInfo.description,/workout logging.*nutrition tracking/);
  assert.match(init.instructions.slice(0,512),/request needs those records or an authorized change/);
  assert.deepEqual([...tools.keys()].sort(),[...reads,...previews,...saves].sort());
  for(const [name,tool] of tools) {
    assert.match(tool.title,/\p{Script=Han}/u,name);
    assert.ok(tool.description.startsWith('Use this'),name);
    assert.deepEqual(tool.annotations,{
      readOnlyHint:reads.includes(name),
      destructiveHint:saves.includes(name)&&name!=='save_plan',
      idempotentHint:!previews.includes(name),
      openWorldHint:false,
    },name);
    for(const [key,field] of Object.entries(tool.inputSchema.properties)) {
      assert.ok(field.description?.trim(),`${name}.${key}`);
    }
  }
  for(const name of saves) {
    const {properties,required}=tools.get(name).inputSchema;
    assert.deepEqual([...required].sort(),['confirmation_summary','confirmed','draft_id']);
    assert.match(properties.confirmation_summary.description,/verbatim/);
    assert.match(properties.confirmed.description,/Host approval still applies/);
    assert.equal(properties.confirmed.description.includes('authorization.requires_user_confirmation=false'),
      !['save_body_update','save_custom_exercise'].includes(name));
  }
});

test('Chinese cues distinguish scheduled, live, completed and intake requests',()=>{
  for(const [name,cue] of Object.entries({
    get_training_session:/排了什么/, get_training_log:/还没结束/, preview_training_session:/加一组/,
    preview_training_update:/补录/, get_training_summary:/训练量/, get_nutrition:/蛋白质/,
    list_foods:/食物库/, preview_nutrition_update:/份量/, preview_plan_edit:/调整排期/,
  })) assert.match(tools.get(name).description,cue,name);
});

// This contract check verifies published routing cues. It does not run a model or
// infer tool calls from prompts. The labels also serve as a host replay checklist.
for(const scenario of golden) {
  test(`golden metadata [${scenario.kind}] ${scenario.prompts.at(-1)}`,()=>{
    if(!scenario.tools.length) {
      assert.match(init.instructions.slice(0,512),/General fitness or nutrition knowledge needs no account lookup/);
      if(scenario.kind==='boundary') {
        assert.match(tools.get('preview_nutrition_update').description,/Planned meals .* are not actual intake/);
      }
      return;
    }
    for(const [i,name] of scenario.tools.entries()) {
      assert.ok(tools.has(name),name);
      assert.ok(tools.get(name).description.includes(scenario.cues[i]),`${name}: ${scenario.cues[i]}`);
    }
  });
}
