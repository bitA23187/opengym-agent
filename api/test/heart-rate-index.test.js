import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createHeartRate } from '../heart-rate.js'
import { heartSummary, matchHeartRate } from '../heart-rate-data.js'
import { precomputeHeartMetrics, getHeartMetrics } from '../heart-rate-metrics.js'

const hash = s => crypto.createHash('sha256').update(s).digest('hex')

test('50,000 heart-rate samples do not overflow call stack in summary, matching, or metrics', () => {
  const start = Date.parse('2026-10-22T10:00:00Z')
  const samples = Array.from({ length: 50000 }, (_, i) => ({ at: start + i * 1000, bpm: 90 + (i % 80) }))
  const end = start + 50000 * 1000
  const workout = { id: 'w50k', d: '2026-10-22', start, end, entries: [] }
  const summary = heartSummary(samples)
  assert.equal(summary.count, 50000)
  assert.equal(summary.min, 90)
  assert.equal(summary.max, 169)

  const matched = matchHeartRate(samples, [
    workout,
    { id: 'other', d: '2026-10-20', start: start - 86400000, end: start - 86000000 },
  ])
  assert.equal(matched.groups.get('w50k').length, 50000)
  assert.equal(matched.unmatched, 0)

  const record = { source: 'apple-health-native', samples }
  record.analysis = precomputeHeartMetrics(record, workout)
  const metrics = getHeartMetrics(record, workout)
  assert.equal(metrics, record.analysis.metrics)
  assert.equal(metrics.sample_count, 50000)
  assert.equal(metrics.min_bpm, 90)
  assert.equal(metrics.max_bpm, 169)

  // Mutating one sample changes samplesDigest and invalidates cached analysis
  samples[25000] = { at: samples[25000].at, bpm: 200 }
  const recomputed = getHeartMetrics(record, workout)
  assert.equal(recomputed.max_bpm, 200)
})

test('heart-rate metadata index lazily builds from disk, updates on delete/prune/removeUser, and serves pending without reading sample files', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-hr-idx-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const uid = 'alice'
  const user = { id: uid, sv: 0 }
  const w1 = { id: 'w1', d: '2026-10-21', start: Date.parse('2026-10-21T10:00:00Z'), end: Date.parse('2026-10-21T11:00:00Z') }
  const w2 = { id: 'w2', d: '2026-10-22' }
  const state = { workouts: [w1, w2] }

  // Pre-seed legacy workouts/w1.json WITHOUT index.json
  const w1File = path.join(dir, 'heart-rate', hash(uid), 'workouts', hash('w1') + '.json')
  fs.mkdirSync(path.dirname(w1File), { recursive: true })
  fs.writeFileSync(w1File, JSON.stringify({ workoutId: 'w1', window: { appleWorkoutId: 'apple-1', start: w1.start, end: w1.end }, samples: [{ at: w1.start + 1000, bpm: 120 }] }))

  const callRoute = async (app, route, { query = '', body } = {}) => {
    let status, payload
    await app.routes[route](
      { url: '/api/heart-rate/x' + query, headers: { 'test-session': uid } },
      { writeHead: s => { status = s }, end: txt => { payload = JSON.parse(txt) } }
    )
    return { status, data: payload }
  }
  const deps = {
    dataDir: dir,
    readSession: req => (req.headers['test-session'] === uid ? user : null),
    getUser: id => (id === uid ? user : null),
    readState: () => state,
    readBody: async () => ({}),
    json: (res, status, body) => { res.writeHead(status); res.end(JSON.stringify(body)) },
  }
  const hr = createHeartRate(deps)
  const pending1 = await callRoute(hr, 'GET /api/heart-rate/pending')
  assert.equal(pending1.status, 200)
  assert.deepEqual(pending1.data.workouts, [{ date: '2026-10-22', workout_id: 'w2' }])

  const idxPath = path.join(dir, 'heart-rate', hash(uid), 'index.json')
  assert.ok(fs.existsSync(idxPath))
  const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'))
  assert.deepEqual(idx.workouts[hash('w1')], { hasSamples: true, appleWorkoutIds: ['apple-1'] })

  // Delete w1 via DELETE route and verify index.json is updated
  const del = await callRoute(hr, 'DELETE /api/heart-rate/workout', { query: '?workout_id=w1' })
  assert.equal(del.status, 200)
  const idxAfterDel = JSON.parse(fs.readFileSync(idxPath, 'utf8'))
  assert.equal(idxAfterDel.workouts[hash('w1')], undefined)

  // Re-seed and test prune + removeUser
  fs.writeFileSync(w1File, JSON.stringify({ workoutId: 'w1', samples: [{ at: w1.start + 1000, bpm: 120 }] }))
  const hr2 = createHeartRate(deps)
  await callRoute(hr2, 'GET /api/heart-rate/pending')
  hr2.prune(uid, [])
  assert.equal(JSON.parse(fs.readFileSync(idxPath, 'utf8')).workouts[hash('w1')], undefined)
  hr2.removeUser(uid)
  assert.equal(fs.existsSync(path.join(dir, 'heart-rate', hash(uid))), false)
})

test('a failed index refresh cannot leave stale metadata after an import or a delete', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-hr-idx-failure-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
  const user = { id: 'alice' }
  const start = Date.parse('2026-10-21T10:00:00Z')
  const workout = { id: 'workout', d: '2026-10-21', start, end: start + 3600000, entries: [] }
  const index = path.join(dataDir, 'heart-rate', hash(user.id), 'index.json')
  const deps = {
    dataDir, readSession: () => user, getUser: () => user, readState: () => ({ workouts: [workout] }),
    readBody: async req => req.body, json: (res, status, data) => Object.assign(res, { status, data }),
  }
  let hr = createHeartRate(deps)
  const run = async (route, body) => {
    const res = {}
    await hr.routes[route]({ url: '/api/heart-rate/workout?workout_id=workout', headers: {}, body }, res)
    assert.equal(res.status, 200)
    return res.data
  }
  const pending = async () => (await run('GET /api/heart-rate/pending')).pending
  fs.mkdirSync(path.dirname(index), { recursive: true })
  fs.writeFileSync(index, JSON.stringify({ version: 1, workouts: {} }))
  assert.equal(await pending(), 1)
  fs.mkdirSync(index + '.tmp')
  assert.equal((await run('POST /api/heart-rate/import', {
    workout_id: workout.id, samples: [{ at: new Date(start).toISOString(), bpm: 120 }],
  })).storedWorkouts, 1)
  assert.equal(fs.existsSync(index), false)
  fs.rmdirSync(index + '.tmp')
  hr = createHeartRate(deps)
  assert.equal(await pending(), 0)
  assert.equal((await run('GET /api/heart-rate/workout')).hasStoredData, true)

  fs.mkdirSync(index + '.tmp')
  await run('DELETE /api/heart-rate/workout')
  assert.equal(fs.existsSync(index), false)
  fs.rmdirSync(index + '.tmp')
  hr = createHeartRate(deps)
  assert.equal(await pending(), 1)
  assert.equal((await run('GET /api/heart-rate/workout')).hasStoredData, false)
})
