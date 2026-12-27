/* The weekly summary, end to end through the real reminder tick: server.js in a child with the
   plugin loaded, REMINDER_TICK_MS shortened and its clock moved to Sunday 2026-09-20 12:00 UTC by
   api/test/fixture-clock.mjs. The rules and the wording are in frontend/src/lib/weekly-digest.test.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boundPort } from '../../test/helpers.mjs';
import '../catalogue.js';
import { digestPush } from '../weekly-digest.js';

const API = fileURLToPath(new URL('../../', import.meta.url));
const USER = 'u_digest_1';
const SUNDAY = '2026-09-20';
const TEN_AM = 'Etc/GMT+2';

const sets = Array.from({ length: 4 }, () => ({ w: 60, r: 10, done: true }));
const digestState = (over = {}) => ({
  weekStart: 0,
  reminder: { on: false, time: '08:00', tz: TEN_AM, digest: true },
  customEx: [{ id: 'cx-curl', n: '自建弯举', bp: 'upper arms', eq: 'dumbbell', tg: 'biceps', sm: [], cat: 'strength' }],
  workouts: [
    { id: 'w1', d: '2026-09-15', entries: [{ id: '0025', sets }] },
    { id: 'w2', d: '2026-09-03', entries: [{ id: 'cx-curl', sets }] },
  ],
  nutritionEntries: { a: { date: '2026-09-16', meal: 'Lunch', calories: 1903, protein: 180, carbs: null, fat: null, _ts: 1 } },
  ...over,
});

test('the push is worded in Chinese and knows custom exercises', () => {
  const push = digestPush(digestState(), SUNDAY);
  assert.equal(push.tag, 'weekly-digest');
  assert.equal(push.title, '每周小结');
  assert.match(push.body, /1,903 kcal/);
  assert.match(push.body, /180 g/);
  assert.match(push.body, /胸/);
  assert.match(push.body, /二头/);
  assert.equal(digestPush({}, SUNDAY), null);
});

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengym-digest-'));
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: USER, name: 'One', created: '2026-09-01T00:00:00.000Z' }], creds: [], invites: [],
    subs: [{ userId: USER, endpoint: 'https://localhost/x', keys: { p256dh: 'p', auth: 'a' }, created: '2026-09-01T00:00:00.000Z' }],
  }));
  const child = spawn(process.execPath, ['--import', './test/fixture-clock.mjs', 'server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'https://gym.test', RP_ID: 'gym.test', PLUGIN_ENABLED: '1', COACH_DISABLED: '1', REMINDER_TICK_MS: '100' },
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await boundPort(child, () => log);
  return {
    base: `http://127.0.0.1:${port}`,
    log: () => log,
    write: state => fs.writeFileSync(path.join(dataDir, `state-${USER}.json`), JSON.stringify(state)),
    lastDigest: () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8')).users[0].lastDigest,
  };
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const firings = log => (log.match(new RegExp(`weekly digest firing ${USER}`, 'g')) || []).length;

test('fires once on the first morning of the user\'s week, without the day reminder', async t => {
  const server = await startServer(t);
  assert.equal((await (await fetch(server.base + '/api/config')).json()).weekly_digest, true);

  const silent = [
    ['switched off', digestState({ reminder: { on: false, tz: TEN_AM } })],
    ['noon in the user\'s zone', digestState({ reminder: { digest: true, tz: 'UTC' } })],
    ['before nine in the user\'s zone', digestState({ reminder: { digest: true, tz: 'Etc/GMT+4' } })],
    ['the week starts on Monday', digestState({ weekStart: 1 })],
  ];
  for (const [name, state] of silent) {
    server.write(state);
    await wait(400);
    assert.equal(firings(server.log()), 0, `${name}:\n${server.log()}`);
    assert.equal(server.lastDigest(), undefined, name);
  }

  server.write(digestState());
  for (let i = 0; i < 100 && !firings(server.log()); i++) await wait(50);
  await wait(500); // several more ticks
  assert.equal(firings(server.log()), 1, server.log());
  assert.equal(server.lastDigest(), SUNDAY);
  assert.doesNotMatch(server.log(), /reminder firing/);
});
