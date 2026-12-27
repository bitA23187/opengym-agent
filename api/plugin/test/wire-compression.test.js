import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boundPort } from '../../test/helpers.mjs';
import { hash, random, openStore } from '../store.js';
import { SERVER_INFO, SERVER_OPTIONS, TOOL_SPECS } from '../server.js';
import { requestAudit } from '../audit.js';
import { withCustomExercises } from '../custom-index.js';
import { EXIDX } from '../../../frontend/src/lib/exercises.js';

const ALL_SCOPES = [
  'plan:read',
  'plan:write',
  'training:read',
  'training:write',
  'nutrition:read',
  'nutrition:write',
  'body:read',
  'body:write',
  'health:read',
];

let client;
const dir = mkdtempSync(join(tmpdir(), 'opengym-wire-'));
const stateFile = join(dir, 'state-fixture.json');
let child;
let toolsList;
let toolsMap;

before(async () => {
  const user = { id: 'fixture', name: 'Test User', sv: 0 };
  const state = {
    unit: 'kg',
    _rev: 1,
    _wid: 'w1',
    routines: [
      { id: 'old', name: 'Old', ex: [{ id: '0293', sets: 3, reps: 10, weight: 12, restSec: 90 }] },
      { id: 'extra', name: 'Extra', ex: [20, 15].map(weight => ({ id: '0293', sets: 2, reps: 8, weight })) },
    ],
    week: { 1: 'old', 3: ['old', 'extra'] },
    workouts: [],
    dayPlan: {},
    trainingLogs: {
      s1: {
        id: 's1',
        date: '2026-10-15',
        unit: 'kg',
        status: 'in_progress',
        version: 1,
        workout: { id: 'log_s1', d: '2026-10-15', name: 'Session', entries: [] },
        requests: {},
      },
    },
    nutritionEntries: {},
    nutritionGoals: {},
    foods: {},
    measurements: [],
    customEx: [],
  };
  writeFileSync(join(dir, 'db.json'), JSON.stringify({ users: [user] }));
  writeFileSync(stateFile, JSON.stringify(state));
  const token = random();
  const store = openStore(dir);
  store.data.grants.g = { uid: user.id, sv: 0, client: 'fixture', scopes: ALL_SCOPES, exp: null };
  store.data.tokens[hash(token)] = { type: 'access', grant: 'g', client: 'fixture', scopes: ALL_SCOPES, exp: Date.now() + 600000 };
  store.save();

  child = spawn(process.execPath, [fileURLToPath(new URL('../../server.js', import.meta.url))], {
    env: {
      ...process.env, DATA_DIR: dir, PORT: '0', ORIGIN: 'https://gym.test', RP_ID: 'gym.test',
      COACH_DISABLED: '1', PLUGIN_ENABLED: '1', PLUGIN_DIRECT_SAVE: '1', PLUGIN_DEFAULT_TIMEZONE: 'Asia/Taipei',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  const port = await boundPort(child, () => output);
  client = new Client({ name: 'wire-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/api/plugin/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }));
  const listed = await client.listTools();
  toolsList = listed.tools;
  toolsMap = new Map(toolsList.map(t => [t.name, t]));
});

after(async () => {
  await client?.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
  rmSync(dir, { recursive: true, force: true });
});

test('initialize + tools/list serialized payload stays under 65,536 bytes', () => {
  const initPayload = { serverInfo: SERVER_INFO, instructions: SERVER_OPTIONS.instructions };
  const initBytes = Buffer.byteLength(JSON.stringify(initPayload));
  const instructionsBytes = Buffer.byteLength(SERVER_OPTIONS.instructions);
  const toolsBytes = Buffer.byteLength(JSON.stringify({ tools: toolsList }));
  assert.ok(instructionsBytes <= 2200, `instructions ${instructionsBytes} > 2200`);
  assert.ok(
    initBytes + toolsBytes < 65536,
    `combined ${initBytes + toolsBytes} (init=${initBytes}, tools=${toolsBytes}) >= 65536`,
  );
});

test('compacted wire schemas preserve top-level parity, strip bloat keywords, and flatten discriminated unions', () => {
  const forbiddenNoise = new Set([
    '$schema',
    'minimum',
    'maximum',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'minLength',
    'maxLength',
    'minItems',
    'maxItems',
    'pattern',
  ]);

  for (const spec of TOOL_SPECS) {
    const wireSchema = toolsMap.get(spec.name).inputSchema;
    const strictSchema = z.toJSONSchema(spec.config.inputSchema, {
      io: 'input',
      unrepresentable: 'any',
      reused: 'inline',
    });
    assert.deepEqual(
      Object.keys(wireSchema.properties || {}).sort(),
      Object.keys(strictSchema.properties || {}).sort(),
      `${spec.name} top-level property parity`,
    );
    assert.deepEqual(
      [...(wireSchema.required || [])].sort(),
      [...(strictSchema.required || [])].sort(),
      `${spec.name} top-level required parity`,
    );
  }

  const walk = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, `${path}[${i}]`));
      return;
    }
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'properties' && v && typeof v === 'object') {
        for (const [propName, propSchema] of Object.entries(v)) {
          walk(propSchema, `${path}.properties.${propName}`);
        }
        continue;
      }
      assert.ok(!forbiddenNoise.has(k), `Unexpected noise keyword ${k} at ${path}`);
      if (k === 'additionalProperties' && path.includes('.')) {
        assert.notEqual(v, false, `Unexpected additionalProperties: false at ${path}`);
      }
      if (k === 'type') {
        assert.ok(!Array.isArray(v), `Unexpected JSON Schema type array at ${path}: ${JSON.stringify(v)}`);
      }
      walk(v, `${path}.${k}`);
    }
  };
  for (const tool of toolsList) {
    if (!tool.annotations.readOnlyHint) assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    walk(tool.inputSchema, tool.name);
  }

  // Discriminated unions are flattened on wire into a single object with enum type
  const planOp = toolsMap.get('preview_plan_edit').inputSchema.properties.operations.items;
  assert.equal(planOp.type, 'object');
  assert.ok(planOp.properties.type.enum.includes('rename_routine'));
  assert.ok(planOp.properties.type.enum.includes('set_superset'));

  const sessionOp = toolsMap.get('preview_training_session').inputSchema.properties.session_update.properties.operations.items;
  assert.equal(sessionOp.type, 'object');
  assert.ok(sessionOp.properties.type.enum.includes('start'));
  assert.ok(sessionOp.properties.type.enum.includes('finish'));

  // z.record schemas keep their object additionalProperties definition with Draft-07 anyOf (no type arrays)
  const obsValues =
    toolsMap.get('preview_training_update').inputSchema.properties.workout.properties.exercises.items.properties
      .observations.items.properties.values;
  assert.equal(typeof obsValues.additionalProperties, 'object');
  assert.ok(Array.isArray(obsValues.additionalProperties.anyOf));
  assert.equal(obsValues.additionalProperties.anyOf.length, 4);
  // Nullable enum keeps valid anyOf instead of invalid type:["string","null"] + enum
  const dayNoteTag = toolsMap.get('preview_training_update').inputSchema.properties.day_note_tag;
  assert.ok(Array.isArray(dayNoteTag.anyOf));
});

test('wire schemas require the fields of each operation, including nested routine edits', () => {
  const validator = new AjvJsonSchemaValidator();
  for (const [name, pick] of [
    ['preview_plan_edit', p => p.operations.items],
    ['preview_plan_edit', p => p.routine_edits.items.properties.operations.items],
    ['preview_training_session', p => p.session_update.properties.operations.items],
  ]) {
    const shape = pick(toolsMap.get(name).inputSchema.properties);
    const strict = TOOL_SPECS.find(spec => spec.name === name).config.inputSchema;
    const raw = z.toJSONSchema(strict, { target: 'draft-7', io: 'input' }).properties;
    const validate = validator.getValidator(shape);
    for (const branch of pick(raw).oneOf) {
      const type = branch.properties.type.const;
      const expected = branch.required.filter(key => key !== 'type');
      const rule = shape.anyOf.find(item => item.properties.type.const === type);
      assert.deepEqual(rule.required || [], expected, type);
      assert.equal(validate({ type }).valid, expected.length === 0, type);
    }
    if (name === 'preview_training_session') {
      const append = { type: 'append_set', entry_id: 'e1', set_id: 's1', set: { weight: 30, reps: 8 } };
      assert.ok(validate(append).valid);
      assert.equal(validate({ ...append, name: 'Wrong operation' }).valid, false);
      for (const field of ['entry_id', 'set_id', 'set']) {
        const incomplete = { ...append };
        delete incomplete[field];
        assert.equal(validate(incomplete).valid, false, field);
      }
    } else {
      assert.ok(validate({ type: 'rename_routine', name: 'New' }).valid);
      assert.equal(validate({ type: 'update_exercise', index: 0 }).valid, false);
      assert.equal(validate({ type: 'rename_routine', name: 'New', index: 0 }).valid, false);
    }
  }
});

test('scheduled targets follow template order when exercise IDs repeat within and across routines', async () => {
  const response = await client.callTool({
    name: 'get_training_session', arguments: { date: '2026-10-14', timezone: 'UTC' },
  });
  assert.ok(!response.isError, JSON.stringify(response));
  const session = JSON.parse(response.content[0].text);
  assert.deepEqual(session.routine_ids, ['old', 'extra']);
  assert.deepEqual(session.exercises.map(e => [e.routine_id, e.template_target.weight]), [
    ['old', 12], ['extra', 20], ['extra', 15],
  ]);
});

test('unknown tools are protocol errors, invalid inputs are recoverable tool errors', async () => {
  await assert.rejects(client.callTool({ name: 'unknown_tool', arguments: {} }), { code: -32602 });
  const response = await client.callTool({ name: 'preview_plan', arguments: {} });
  assert.equal(response.isError, true);
  assert.equal(JSON.parse(response.content[0].text).stage, 'tool_validation');
});

test('unknown top-level fields cannot discard review questions or change a saved plan', async () => {
  const plan = { unit: 'kg', routines: [{ name: 'Test', exercises: [{ exercise_id: '0293', sets: 3, reps: 10, weight: 12 }] }] };
  const preview = args => client.callTool({ name: 'preview_plan', arguments: { ...plan, ...args } });
  const value = result => JSON.parse(result.content[0].text);
  const save = ({ draft_id, confirmation_summary }, extra) => client.callTool({
    name: 'save_plan', arguments: { draft_id, confirmed: true, confirmation_summary, ...extra },
  });
  const question = ['12 or 120?'];
  const typo = await preview({ review_question: question });
  assert.equal(typo.isError, true);
  assert.match(value(typo).details.issues[0].message, /review_question/);
  assert.equal(value(typo).draft_id, undefined);
  const blocked = value(await preview({ review_questions: question }));
  assert.equal(blocked.authorization.requires_user_confirmation, true);
  assert.equal((await save(blocked, {})).isError, true);
  const draft = value(await preview({}));
  assert.equal(draft.authorization.requires_user_confirmation, false);
  const invalid = await save(draft, { extra: true });
  assert.equal(value(invalid).error_code, 'invalid_arguments');
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8'))._rev, 1);
  assert.equal(value(await save(draft, {})).saved, true);
  assert.equal(value(await save(draft, {})).already_saved, true);
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8'))._rev, 2);
});

test('runtime strict Zod validation remains enforced through the API', async () => {
  const okPlan = await client.callTool({
    name: 'preview_plan',
    arguments: {
      unit: 'kg',
      routines: [{ name: 'Upper', exercises: [{ exercise_id: '0293', sets: 3, reps: 10, weight: 20 }] }],
    },
  });
  assert.ok(!okPlan.isError, JSON.stringify(okPlan));
  const planDraft = JSON.parse(okPlan.content[0].text);

  const unknownKey = await client.callTool({
    name: 'preview_plan',
    arguments: {
      unit: 'kg',
      routines: [{ name: 'Upper', extra_unknown_key: true, exercises: [{ exercise_id: '0293', sets: 3, reps: 10, weight: 20 }] }],
    },
  });
  assert.equal(unknownKey.isError, true);

  const outOfBounds = await client.callTool({
    name: 'preview_plan',
    arguments: {
      unit: 'kg',
      routines: [{ name: 'Upper', exercises: [{ exercise_id: '0293', sets: 999, reps: 10, weight: 20 }] }],
    },
  });
  assert.equal(outOfBounds.isError, true);

  const badPlanOp = await client.callTool({
    name: 'preview_plan_edit',
    arguments: {
      routine_id: 'old',
      operations: [{ type: 'rename_routine', index: 0 }],
    },
  });
  assert.equal(badPlanOp.isError, true);

  const badSessionOp = await client.callTool({
    name: 'preview_training_session',
    arguments: {
      date: '2026-10-15',
      timezone: 'Asia/Taipei',
      session_update: {
        session_id: 's2',
        expected_version: 0,
        idempotency_key: 'k1',
        operations: [{ type: 'start' }],
      },
    },
  });
  assert.equal(badSessionOp.isError, true);

  const unconfirmed = await client.callTool({
    name: 'save_plan',
    arguments: {
      draft_id: planDraft.draft_id,
      confirmed: false,
      confirmation_summary: planDraft.confirmation_summary,
    },
  });
  assert.equal(unconfirmed.isError, true);
});

test('progressive disclosure read tools return domain rules with clean structural fields', async () => {
  const nutrition = await client.callTool({
    name: 'get_nutrition',
    arguments: { from: '2026-10-15', to: '2026-10-15' },
  });
  assert.ok(!nutrition.isError);
  const nutritionData = JSON.parse(nutrition.content[0].text);
  assert.ok(nutritionData.logging_rules?.includes('Added sugars:'));
  assert.match(nutritionData.logging_rules, /其中糖\/总糖\/Total Sugars.*prefer labeled added sugars/);
  assert.match(client.getInstructions(), /Prefer explicit added sugars over total sugars/);
  assert.match(toolsMap.get('preview_nutrition_update').description, /else sugar or total sugars/);
  assert.ok(nutritionData.logging_rules?.includes('alcohol_unknown=true'));

  const plan = await client.callTool({ name: 'get_current_plan', arguments: {} });
  assert.ok(!plan.isError);
  const planData = JSON.parse(plan.content[0].text);
  assert.ok(planData.editing_rules?.includes('preview_plan_edit'));
  assert.equal(planData.workouts, undefined);
  assert.equal(planData.bodyweight, undefined);

  for (const args of [{}, { session_id: 's1' }]) {
    const log = await client.callTool({ name: 'get_training_log', arguments: args });
    assert.ok(!log.isError);
    const logData = JSON.parse(log.content[0].text);
    assert.ok(logData.session_rules?.includes('expected_version'));
    assert.equal(logData.bodyweight, undefined);
    if (logData.session) assert.equal(logData.session.bw, undefined);
  }
});

test('audit allowlist recognizes preview_training_session and save_training_session', () => {
  for (const tool of ['preview_training_session', 'save_training_session']) {
    const events = [];
    requestAudit({ method: 'tools/call', params: { name: tool } }, e => events.push(e));
    assert.equal(events[0].tool, tool);
  }
});

test('withCustomExercises rejects async callbacks and always cleans global EXIDX', () => {
  assert.throws(
    () =>
      withCustomExercises(
        [{ id: 'c_guard_test', n: 'Guard Test', bp: 'back', eq: 'cable' }],
        async () => 'should-fail',
      ),
    /synchronous callback/,
  );
  assert.equal(EXIDX['c_guard_test'], undefined);
});

async function callValue(name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, JSON.stringify(result));
  return JSON.parse(result.content[0].text);
}

async function savePreview(kind, args) {
  const { draft_id, confirmation_summary } = await callValue('preview_' + kind, args);
  const input = { draft_id, confirmation_summary, confirmed: true };
  assert.equal((await callValue('save_' + kind, input)).saved, true);
  assert.equal((await callValue('save_' + kind, input)).already_saved, true);
}

test('nutrition totals preserve completeness, units and references while full remains the default', async () => {
  const date = '2026-10-16';
  const range = { from: date, to: '2026-10-17' };
  await savePreview('nutrition_update', {
    timezone: 'Asia/Taipei',
    entries: [
      { date, meal: 'Breakfast', source: 'Label', calories: 100, protein: 0, added_sugar: 5, carbs: 10 },
      { date, meal: 'Dinner', source: 'Estimate', calories: 500, protein: 24.5 },
    ],
  });
  const full = await callValue('get_nutrition', range);
  assert.deepEqual(await callValue('get_nutrition', { ...range, detail_level: 'full' }), full);
  const totals = await callValue('get_nutrition', { ...range, detail_level: 'totals' });
  for (const key of ['units', 'revision', 'goals', 'added_sugar_limit']) assert.deepEqual(totals[key], full[key]);
  assert.equal(totals.days.length, 1);
  const [{ meals, ...day }] = full.days;
  assert.deepEqual(day.totals.added_sugar, { known: false, value: 5 });
  assert.deepEqual(totals.days[0], {
    ...day, meal_ids: meals.map(m => m.id), sources: [...new Set(meals.map(m => m.source))],
  });
  assert.match(totals.logging_rules, /full/);
  assert.ok(JSON.stringify(totals).length < JSON.stringify(full).length);
  const invalid = await client.callTool({ name: 'get_nutrition', arguments: { ...range, detail_level: 'total' } });
  assert.equal(invalid.isError, true);
});

test('standard progress preserves all observations, including zero effort and prior period evidence', async () => {
  for (const date of ['2026-10-11', '2026-10-12']) {
    await savePreview('training_update', {
      date, timezone: 'Asia/Taipei',
      workout: { exercises: [
        { exercise_id: '0293', mode: 'reps', sets: [{ weight: 42.5, reps: 8, rir: 0 }], note: '保留' },
        { exercise_id: '0025', mode: 'reps', sets: [{ weight: 20, reps: 5 }] },
      ] },
    });
  }
  const range = { from: '2026-10-12', to: '2026-10-12' };
  const standard = await callValue('get_training_summary', range);
  const full = await callValue('get_training_summary', { ...range, detail_level: 'full' });
  assert.equal(standard.unit, 'kg');
  assert.ok(JSON.stringify(standard).length < JSON.stringify(full).length);
  for (const period of ['current', 'previous']) {
    const { exercises } = standard[period];
    assert.equal(exercises.length, 2);
    assert.equal(exercises.find(e => e.exercise_id === '0293').observations[0].effort.mean_rir, 0);
    for (const e of exercises) {
      for (const o of e.observations) {
        assert.ok(o.workout_id);
        assert.equal(o.mode, undefined);
        assert.equal(o.weight_convention, undefined);
        Object.assign(o, { mode: e.mode, weight_convention: e.weight_convention });
        for (const key of ['work_seconds', 'cardio_minutes', 'note']) o[key] ??= null;
        o.effort ??= { mean_rir: null, mean_rpe: null };
      }
    }
    assert.deepEqual(standard[period], full[period]);
  }
});
