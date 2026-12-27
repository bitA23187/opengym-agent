import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boundPort } from '../../test/helpers.mjs';
import { patchWorkout } from '../workout-patch.js';
import { existingWorkoutSummary } from '../workout-summary.js';

const date = '2026-10-14';
const timezone = 'Asia/Taipei';
const oldNote = 'Prior workout note\nSecond old line.';
const addedNote = '第一行「記錄」🙂\nSecond line with "quotes" and \\.';

function workoutWithSets(count) {
  return {
    id: 'fixture-workout', d: date, name: 'Fixture workout', note: oldNote, prs: [],
    entries: [{
      id: '0293', note: 'Prior exercise note', notePin: true,
      target: { mode: 'reps', dbLoad: 'each' },
      sets: Array.from({ length: count }, () => ({ w: 20, r: 10, done: true, phase: 'work', note: 'Unchanged set note' })),
    }],
  };
}

function summary(before, after, patch) {
  return existingWorkoutSummary({ before, after, patch, restoreVersionId: null, unit: 'kg', exerciseName: id => id }).join('\n');
}

test('session note append shows only the added multiline text regardless of set count', () => {
  const patch = { note_mode: 'append', session_note: addedNote };
  const preview = count => {
    const before = workoutWithSets(count);
    return summary(before, patchWorkout(before, patch, timezone, date), patch);
  };
  assert.equal(preview(25), preview(1));
  assert.equal(preview(25), `Patch existing workout fixture-workout.\nSession note appended\n${addedNote}`);
});

test('patch reports a replaced session note, cleared entry note and changed limb without aggregate or no-op fields', () => {
  const before = workoutWithSets(2);
  before.entries[0].sets[0].sides = {
    L: { w: 20, r: 5, done: true, rir: 2 },
    R: { w: 20, r: 5, done: true },
  };
  const patch = {
    session_note: 'Replacement text',
    entry_notes: [{ entry_index: 0, note: null }],
    set_edits: [
      { entry_index: 0, set_index: 0, side: 'L', fields: { weight: 25, reps: 5, rir: null } },
      { entry_index: 0, set_index: 1, fields: { weight: 20 } },
    ],
  };
  const text = summary(before, patchWorkout(before, patch, timezone, date), patch);
  assert.match(text, /Session note replaced\nReplacement text/);
  assert.match(text, /Entry note cleared/);
  assert.match(text, /Note pinned cleared/);
  assert.match(text, /Set 1 L side — Weight 20 kg → 25 kg, RIR cleared \(was 2\)/);
  assert.doesNotMatch(text, /Set 1 —|Set 1 R side|Set 2|Prior exercise note|Prior workout note/);
});

test('full replacement summarizes changed fields, removed exercises, sets and notes', () => {
  const before = workoutWithSets(2);
  before.entries.push({ id: '0001', sets: [{ w: 100, r: 10 }] });
  const after = structuredClone(before);
  after.entries.pop();
  after.entries[0].sets.pop();
  after.entries[0].sets[0].w = 25;
  delete after.note;
  const text = summary(before, after, null);
  assert.match(text, /^Replace existing workout fixture-workout\./);
  assert.match(text, /Session note cleared/);
  assert.match(text, /Set 1 — Weight 20 kg → 25 kg/);
  assert.match(text, /Set 2 removed/);
  assert.match(text, /Entry 2 0001 \[0001\] removed/);
  assert.doesNotMatch(text, /Log workout|Unchanged set note|"sets"|"entries"/);
});

test('moving a timed workout lists its dates and start times without repeating its duration', () => {
  const before = workoutWithSets(1);
  before.start = Date.parse('2026-10-14T18:30:00+08:00');
  before.end = before.start + 30 * 60000;
  const patch = { date: '2026-10-13', started_at: '2026-10-13T17:30:00+08:00' };
  const text = summary(before, patchWorkout(before, patch, timezone, date), patch);
  assert.match(text, /Date 2026-10-14 → 2026-10-13/);
  assert.match(text, /Start time \(UTC\) 2026-10-14T10:30:00\.000Z → 2026-10-13T09:30:00\.000Z/);
  assert.doesNotMatch(text, /Duration|Entry 1|Set 1/);
});

test('entry note, climbing route and custom measurement patches display only changed values', () => {
  const before = workoutWithSets(1);
  before.entries.push({
    id: 'climbing', target: { mode: 'climbing' }, sets: [], activity: { type: 'climbing', routes: [
      { route_id: 'r1', name: 'East wall', attempts: 1, completed: true },
      { route_id: 'r2', name: 'West wall', attempts: 1, completed: true },
    ] },
  }, {
    id: 'custom', target: { mode: 'custom' }, sets: [], measurements: {
      fields: [{ key: 'distance', label: 'Distance', type: 'number', unit: 'm' }],
      observations: [{ record_id: 'one', values: { distance: 30 } }, { record_id: 'two', values: { distance: 40 } }],
    },
  });
  const routes = structuredClone(before.entries[1].activity.routes);
  routes[1].attempts = 2;
  const observations = structuredClone(before.entries[2].measurements.observations);
  observations[0].values.distance = 35;
  const patch = {
    entry_notes: [{ entry_index: 0, note: addedNote, note_mode: 'append' }],
    entry_activities: [{ entry_index: 1, routes }],
    entry_observations: [{ entry_index: 2, observations }],
  };
  const text = summary(before, patchWorkout(before, patch, timezone, date), patch);
  assert.ok(text.includes(`Entry note appended\n${addedNote}`));
  assert.match(text, /Climbing route r2 — Attempts 1 → 2/);
  assert.match(text, /Observation one — distance 30 m → 35 m/);
  assert.doesNotMatch(text, /Prior exercise note|East wall|West wall|Observation two|Set 1/);
});

test('workout note append round-trips verbatim through the real MCP HTTP server', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengym-workout-summary-'));
  const user = 'fixture';
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const scopes = ['plan:read', 'training:read', 'training:write'];
  const before = workoutWithSets(25);
  const stateFile = path.join(dir, `state-${user}.json`);
  fs.writeFileSync(path.join(dir, 'secret'), crypto.randomBytes(32).toString('hex'));
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ users: [{ id: user, name: 'Fixture' }], creds: [], subs: [], invites: [] }));
  fs.writeFileSync(path.join(dir, 'plugin-oauth.json'), JSON.stringify({
    clients: {}, grants: { fixture: { uid: user, sv: 0, client: 'fixture', scopes, exp: null } },
    tokens: { [tokenHash]: { type: 'access', grant: 'fixture', client: 'fixture', scopes, exp: Date.now() + 600000 } },
  }));
  fs.writeFileSync(stateFile, JSON.stringify({ unit: 'kg', _rev: 1, _wid: 'first', routines: [], workouts: [before] }));
  const child = spawn(process.execPath, [new URL('../../server.js', import.meta.url).pathname], {
    env: { ...process.env, PORT: '0', DATA_DIR: dir, ORIGIN: 'https://gym.test', RP_ID: 'gym.test', PLUGIN_ENABLED: '1', COACH_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
  const port = await boundPort(child, () => output);
  async function call(name, args) {
    const response = await fetch(`http://127.0.0.1:${port}/api/plugin/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    assert.equal(response.status, 200);
    const { result } = await response.json();
    return { error: result.isError === true, value: JSON.parse(result.content[0].text) };
  }
  const preview = await call('preview_training_update', {
    date, timezone, workout_id: before.id, workout_patch: { note_mode: 'append', session_note: addedNote },
  });
  assert.equal(preview.error, false, JSON.stringify(preview.value));
  const { confirmation_summary: text, draft_id } = preview.value;
  assert.ok(text.includes(date));
  assert.ok(text.includes(before.id));
  assert.ok(text.includes(addedNote));
  assert.ok(text.length < 350);
  assert.doesNotMatch(text, /Replace existing workout|Log workout|"entries"|"session_note"|Unchanged set note|Prior workout note/);

  const save = confirmation_summary => call('save_training_update', { draft_id, confirmed: true, confirmation_summary });
  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const [changed, offset] of [
    [text.replace('\nSecond line', '\r\nSecond line'), text.indexOf('\nSecond line')],
    [text.replace('Second line', 'second line'), text.indexOf('Second line')],
  ]) {
    const mismatch = await save(changed);
    assert.equal(mismatch.error, true);
    assert.equal(mismatch.value.error_code, 'confirmation_mismatch');
    assert.deepEqual(mismatch.value.details, {
      expected_length: text.length, received_length: changed.length, first_mismatch_offset: offset,
    });
    assert.doesNotMatch(JSON.stringify(mismatch.value), /Second line|Prior workout note|fixture-workout/);
    assert.equal(readState()._rev, 1);
  }

  const saved = await save(text);
  assert.equal(saved.error, false, JSON.stringify(saved.value));
  assert.equal(saved.value.saved, true);
  assert.equal(saved.value.workout_id, before.id);
  assert.equal((await save(text)).value.already_saved, true);
  const state = readState();
  assert.equal(state._rev, 2);
  assert.equal(state.workouts[0].note, `${oldNote}\n${addedNote}`);
  assert.deepEqual(state.workouts[0].entries, before.entries);
  assert.doesNotMatch(output, /Second line|Prior workout note|fixture-workout/);
});
