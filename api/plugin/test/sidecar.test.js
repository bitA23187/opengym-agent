import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SIDECAR_FIELDS,
  pluginSidecarFile,
  readPluginSidecar,
  writePluginProfile,
  removePluginSidecar,
  mergePluginState,
  splitPluginState,
} from '../sidecar.js';

test('splitPluginState and mergePluginState offload server-only fields and retain in_progress logs without requests', () => {
  const full = {
    unit: 'kg',
    _rev: 3,
    workouts: [{ id: 'w1', d: '2026-10-21' }],
    pluginPlanHistory: [{ id: 'p1' }],
    pluginTrainingHistory: [{ id: 't1' }],
    trainingNotes: { n1: { text: 'Shoulder', status: 'active' } },
    sessionAdjustments: { '2026-10-21': { name: 'Legacy' } },
    trainingLogs: {
      open1: { id: 'open1', status: 'in_progress', version: 2, _ts: 20, workout: { name: 'Upper', entries: [] }, requests: { k1: 'fp1' } },
      done1: { id: 'done1', status: 'completed', version: 3, _ts: 30, workout: null, requests: { k2: 'fp2' } },
    },
  };
  const { clientState, sidecar } = splitPluginState(full);
  for (const k of SIDECAR_FIELDS) {
    assert.equal(Object.hasOwn(clientState, k), false);
    assert.deepEqual(sidecar[k], full[k]);
  }
  assert.deepEqual(Object.keys(clientState.trainingLogs), ['open1']);
  assert.equal(clientState.trainingLogs.open1.requests, undefined);
  assert.equal(sidecar.trainingLogs.open1.requests.k1, 'fp1');
  assert.equal(sidecar.trainingLogs.done1.status, 'completed');

  const merged = mergePluginState(clientState, sidecar);
  assert.deepEqual(merged.pluginPlanHistory, full.pluginPlanHistory);
  assert.deepEqual(merged.pluginTrainingHistory, full.pluginTrainingHistory);
  assert.deepEqual(merged.trainingNotes, full.trainingNotes);
  assert.deepEqual(merged.sessionAdjustments, full.sessionAdjustments);
  assert.equal(merged.trainingLogs.open1.requests.k1, 'fp1');
  assert.equal(merged.trainingLogs.done1.requests.k2, 'fp2');
});

test('profile commit recovers an interrupted sidecar promotion and ignores a staged write before commit', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengym-sidecar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const uid = 'alice';
  const file = pluginSidecarFile(dir, uid);
  const pending = file + '.pending';
  const profileFile = path.join(dir, 'state-alice.json');
  const current = { _rev: 1, unit: 'kg' };
  const original = { trainingNotes: { a: { text: 'original' } } };
  const changed = { trainingNotes: { a: { text: 'changed' } } };
  fs.writeFileSync(file, JSON.stringify(original));
  fs.writeFileSync(pending, JSON.stringify({ id: 'never-committed', data: null }));
  assert.deepEqual(readPluginSidecar(dir, uid, current), original);

  const rename = fs.renameSync;
  const interrupted = t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === pending) throw Error('promotion interrupted');
    return rename(from, to);
  });
  writePluginProfile(dir, uid, profileFile, current, { ...current, _rev: 2 }, changed, 0o600);
  const committed = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  assert.equal(committed._rev, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), original);
  assert.deepEqual(readPluginSidecar(dir, uid, committed), changed);
  interrupted.mock.restore();
  assert.deepEqual(readPluginSidecar(dir, uid, committed), changed);
  assert.equal(fs.existsSync(pending), false);

  const remove = fs.rmSync;
  const interruptedReset = t.mock.method(fs, 'rmSync', (target, opts) => {
    if (target === file) throw Error('reset cleanup interrupted');
    return remove(target, opts);
  });
  writePluginProfile(dir, uid, profileFile, committed, { _rev: 3, resetAt: Date.now() }, null);
  const reset = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  assert.ok(fs.existsSync(file));
  assert.deepEqual(readPluginSidecar(dir, uid, reset), {});
  interruptedReset.mock.restore();
  assert.deepEqual(readPluginSidecar(dir, uid, reset), {});
  assert.equal(fs.existsSync(pending), false);
  assert.equal(fs.existsSync(file), false);

  fs.writeFileSync(file, '{corrupt');
  assert.throws(() => readPluginSidecar(dir, uid, reset), SyntaxError);
  removePluginSidecar(dir, uid);
  assert.equal(fs.existsSync(file), false);
});
