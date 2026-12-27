import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {z} from 'zod';
import {toolError,validationPaths} from '../errors.js';
import {createPlugin} from '../server.js';

test('error envelopes distinguish schema, permissions, business conflicts and storage without leaking arguments or paths',()=>{
  const schema=z.object({timezone:z.string()}).safeParse({timezone:{secret:'private value'}}).error;
  const validation=toolError(schema,'request');assert.equal(validation.error_code,'invalid_arguments');assert.ok(!JSON.stringify(validation).includes('private value'));
  assert.equal(validation.details.issues?.[0]?.path,'timezone');
  assert.deepEqual(validationPaths(schema),['timezone']);
  const nested=z.object({workout:z.object({exercises:z.array(z.object({exercise_id:z.string(),mode:z.enum(['reps','time'])}).strict())}).strict()}).safeParse({workout:{exercises:[{exercise_id:'0025',extra_secret_key:'never leak value'}]}}).error;
  const nestedErr=toolError(nested,'request','tool_validation');
  assert.equal(nestedErr.stage,'tool_validation');
  assert.ok(!JSON.stringify(nestedErr).includes('never leak value'));
  assert.ok(nestedErr.details.issues.some(i=>i.path==='workout.exercises[0].mode'));
  assert.ok(nestedErr.details.issues.some(i=>i.path==='workout.exercises[0]'&&i.message.includes('extra_secret_key')));
  const scope=Object.assign(Error('Authorize scopes'),{requiredScopes:['plan:write']});assert.equal(toolError(scope,'request').error_code,'authorization_required');
  const conflict=toolError(Error('Training data changed since preview'),'request');assert.equal(conflict.error_code,'revision_conflict');assert.equal(conflict.retryable,false);assert.ok(conflict.details.action);
  assert.equal(toolError(Error('Preview expired'),'request').error_code,'preview_unavailable');
  const disk=toolError(Object.assign(Error('EIO /private/account/file'),{code:'EIO'}),'request');assert.equal(disk.stage,'storage');assert.equal(disk.retryable,true);assert.ok(!JSON.stringify(disk).includes('/private/account'));
});

test('HTTP MCP tool_validation returns field-level issues and logs validation_paths without leaking values',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'opengym-err-http-'));
  const token='t'.repeat(43);
  const hash=crypto.createHash('sha256').update(token).digest('hex');
  fs.writeFileSync(path.join(dir,'plugin-oauth.json'),JSON.stringify({
    clients:{},
    grants:{g:{uid:'u1',sv:0,client:'c1',scopes:['plan:read','training:read','training:write'],exp:null}},
    tokens:{[hash]:{type:'access',grant:'g',client:'c1',scopes:['plan:read','training:read','training:write'],exp:Date.now()+600000}},
  }));
  const events=[];
  const plugin=createPlugin({
    origin:'https://gym.test',
    dataDir:dir,
    userById:id=>id==='u1'?{id:'u1',name:'User',sv:0}:undefined,
    readSession:()=>null,
    read:()=>({unit:'kg',routines:[],workouts:[]}),
    auditSink:e=>events.push(e),
  });
  const srv=http.createServer(plugin.app);
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));
  t.after(()=>{srv.close();fs.rmSync(dir,{recursive:true,force:true});});
  const port=srv.address().port;
  const res=await fetch(`http://127.0.0.1:${port}/api/plugin/mcp`,{
    method:'POST',
    headers:{authorization:`Bearer ${token}`,'content-type':'application/json',accept:'application/json, text/event-stream'},
    body:JSON.stringify({
      jsonrpc:'2.0',
      id:1,
      method:'tools/call',
      params:{
        name:'preview_training_update',
        arguments:{date:'2026-11-27',workout:{exercises:[{exercise_id:'0025',sets:[{weight:90,reps:7,note:'secret-value-999'}]}]}},
      },
    }),
  });
  assert.equal(res.status,200);
  const body=await res.json();
  assert.equal(body.result.isError,true);
  const err=JSON.parse(body.result.content[0].text);
  assert.equal(err.error_code,'invalid_arguments');
  assert.equal(err.stage,'tool_validation');
  assert.ok(!JSON.stringify(err).includes('secret-value-999'));
  assert.ok(err.details.issues.some(i=>i.path==='workout.exercises[0].mode'));
  const rejected=events.find(e=>e.phase==='tool_rejected');
  assert.ok(rejected?.validation_paths?.includes('workout.exercises[0].mode'));
  assert.ok(!JSON.stringify(events).includes('secret-value-999'));
});
