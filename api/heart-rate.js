import { createHealthUploadCredentials, HealthUploadError } from './health-upload-credentials.js'
import { getHeartMetrics, precomputeHeartMetrics, selectedHeartSamples, heartWindow, heartRateInterpretation } from './heart-rate-metrics.js'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { HeartRateError, parseHeartRate, mergeSamples, matchHeartRate, workoutKey, appleWorkoutSessions, selectAppleWorkoutWindow } from './heart-rate-data.js'
import { atomicWrite, syncDir } from './durable.js'

const hash = s => crypto.createHash('sha256').update(s).digest('hex')
const INDEX_VERSION = 1
export function createHeartRate({ dataDir, readSession, readBody, json, readState, getUser, syncWorkoutTime, credentials: sharedCredentials }) {
  const root = path.join(dataDir, 'heart-rate')
  const userDir = uid => path.join(root, hash(uid))
  const workoutsDir = uid => path.join(userDir(uid), 'workouts')
  const recordFile = (uid, key) => path.join(workoutsDir(uid), hash(key) + '.json')
  const poolFile = (uid, date) => path.join(userDir(uid), 'unlinked', hash(date) + '.json')
  const indexFile = uid => path.join(userDir(uid), 'index.json')
  const indexCache = new Map()
  const extractAppleIds = window => window ? (window.sessions || [window]).map(s => s?.appleWorkoutId).filter(Boolean) : []
  const entryFromRecord = r => ({ hasSamples: !!r?.samples?.length, appleWorkoutIds: extractAppleIds(r?.window) })
  const read = file => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) }
    catch (e) { if (e.code === 'ENOENT') return null; throw e }
  }
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    atomicWrite(file, JSON.stringify(value), 0o600)
  }
  const remove = file => fs.rmSync(file, { force: true })
  const saveIndex = (uid, workouts) => {
    try { write(indexFile(uid), { version: INDEX_VERSION, workouts }) }
    catch (e) { console.error('heart-rate index will be rebuilt:', e.message) }
    indexCache.set(uid, workouts)
  }
  const getIndex = uid => {
    if (indexCache.has(uid)) return indexCache.get(uid)
    let saved
    try { saved = read(indexFile(uid)) }
    catch (e) { console.error('heart-rate index unreadable; rebuilding:', e.message) }
    if (saved?.version === INDEX_VERSION && saved.workouts && typeof saved.workouts === 'object' && !Array.isArray(saved.workouts)) {
      indexCache.set(uid, saved.workouts)
      return saved.workouts
    }
    const idx = {}, dir = workoutsDir(uid)
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.json')) continue
        try {
          const r = read(path.join(dir, name))
          if (r) idx[name.slice(0, -5)] = entryFromRecord(r)
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e
          console.error('heart-rate index skipped an invalid record')
        }
      }
      saveIndex(uid, idx)
    } else {
      indexCache.set(uid, idx)
    }
    return idx
  }
  const updateRecords = (uid, records, removedHashes = []) => {
    const idx = getIndex(uid)
    // Leave a rebuildable cache miss if a process stops between any two writes.
    // Flush the invalidation before changing any of the authoritative records.
    remove(indexFile(uid))
    syncDir(userDir(uid))
    indexCache.delete(uid)
    for (const h of removedHashes) {
      remove(path.join(workoutsDir(uid), h + '.json'))
      delete idx[h]
    }
    if (removedHashes.length) syncDir(workoutsDir(uid))
    for (const record of records) {
      write(recordFile(uid, record.workoutId), record)
      idx[hash(record.workoutId)] = entryFromRecord(record)
    }
    saveIndex(uid, idx)
  }
  const credentials = sharedCredentials || createHealthUploadCredentials({ dataDir, getUser })
  const session = req => {
    const user = readSession(req)
    if (!user) throw new HeartRateError('not_signed_in', '请先登录 OpenGym。', 401)
    return user
  }
  const stateFor = user => {
    const s = readState(user.id)
    if (!s || !Array.isArray(s.workouts)) throw new HeartRateError('state_unavailable', '请先将训练同步到服务器。', 409)
    return s
  }
  const recordWorkout = (req, user, workouts = stateFor(user).workouts) => {
    const key = new URL(req.url, 'http://x').searchParams.get('workout_id')
    const w = workouts.find(w => w && workoutKey(w) === key)
    if (!w) throw new HeartRateError('workout_not_found', '训练不存在，请刷新后重试。', 404)
    return w
  }
  const wrap = fn => async (req, res) => {
    try { await fn(req, res) }
    catch (e) {
      if (!(e instanceof HeartRateError) && !(e instanceof HealthUploadError)) throw e
      json(res, e.status, { error: e.message, code: e.code, ...e.details }, { 'Cache-Control': 'no-store' })
    }
  }
  const revoke = credentials.revoke
  const removeUser = uid => { credentials.removeUser(uid); indexCache.delete(uid); fs.rmSync(userDir(uid), { recursive: true, force: true }) }
  const staleFiles = (folder, keys) => {
    if (!fs.existsSync(folder)) return []
    const keep = new Set(keys.map(key => hash(key) + '.json'))
    return fs.readdirSync(folder).filter(name => name.endsWith('.json') && !keep.has(name))
  }
  const prune = (uid, workouts) => {
    const pool = path.join(userDir(uid), 'unlinked')
    const completed = workouts.filter(Boolean)
    const removed = staleFiles(workoutsDir(uid), completed.map(workoutKey))
    if (removed.length) updateRecords(uid, [], removed.map(name => name.slice(0, -5)))
    for (const name of staleFiles(pool, completed.map(w => w.d).filter(d => typeof d === 'string'))) remove(path.join(pool, name))
  }
  // Native apps reuse their existing account session. Upload-only keys remain supported
  // for browser Shortcuts and still cannot read stored workouts or health records.
  const uploadUser = req => /^Bearer (?:ogh_|ogd_|ogw_|ogs_)/.test(req.headers.authorization || '') ? credentials.authenticate(req) : session(req)
  const pendingFor = user => {
    const workouts = stateFor(user).workouts.filter(Boolean)
    const idx = getIndex(user.id)
    // A completed workout may be dated today anywhere through UTC+14. Date-only
    // parsing uses UTC midnight; comparing directly with now omits early local mornings.
    const missing = workouts.filter(w => /^\d{4}-\d{2}-\d{2}$/.test(w.d) && Date.parse(w.d) <= Date.now() + 14 * 3600000 && !idx[hash(workoutKey(w))]?.hasSamples)
    // Each upload contains the whole Apple day. One missing target per date is enough.
    const pending = [...new Map(missing.map(w => [w.d, w])).values()].sort((a, b) => a.d.localeCompare(b.d))
    if (pending.length > 5000) throw new HeartRateError('pending_limit', '待同步训练超过 5000 条，请先逐条同步部分历史记录。', 413)
    return { workouts: pending.map(w => ({ date: w.d, workout_id: workoutKey(w) })), pending: pending.length, skippedAmbiguous: 0 }
  }
  const availableSessions = (uid, workouts, pool) => {
    if (!pool?.sessions.length) return []
    const idx = getIndex(uid)
    const claimed = new Set()
    for (const w of workouts) {
      if (!w) continue
      const entry = idx[hash(workoutKey(w))]
      if (entry?.appleWorkoutIds?.length) for (const id of entry.appleWorkoutIds) claimed.add(id)
    }
    return pool.sessions.filter(s => !claimed.has(s.window.appleWorkoutId))
  }
  const stageSessions = (uid, date, windows, samples, source) => {
    // The windows and samples arrive sorted by start time. Collect only samples
    // covered by a session and store each sample once, even when windows overlap.
    let i = 0, end = -Infinity
    const inside = samples.filter(s => {
      while (i < windows.length && windows[i].start <= s.at) end = Math.max(end, windows[i++].end)
      return s.at <= end
    })
    if (!inside.length) return
    const file = poolFile(uid, date), old = read(file)
    const merged = mergeSamples(old?.samples || [], inside)
    const byId = new Map((old?.sessions || []).map(s => [s.id, s]))
    let sampleIndex = 0
    for (const window of windows) {
      while (sampleIndex < inside.length && inside[sampleIndex].at < window.start) sampleIndex++
      if (inside[sampleIndex]?.at <= window.end) {
        const id = hash(window.appleWorkoutId)
        byId.set(id, { id, source, window })
      }
    }
    if (merged.length > 50000 || byId.size > 5000) throw new HeartRateError('storage_limit', '该日期待关联的心率数据已达上限。', 413)
    write(file, { samples: merged, sessions: [...byId.values()].sort((a, b) => a.window.start - b.window.start) })
  }
  const routes = {
    'POST /api/heart-rate/shortcut-session': wrap(async (req, res) => {
      const user = session(req)
      await readBody(req)
      if (session(req) !== user) throw new HeartRateError('not_signed_in', '登录已失效。', 401)
      json(res, 200, credentials.issueShortcut(user), { 'Cache-Control': 'no-store' })
    }),
    'GET /api/heart-rate/connection': wrap(async (req, res) => {
      const user = session(req)
      json(res, 200, { ...credentials.status(user), shortcutName: 'OpenGym 心率同步' }, { 'Cache-Control': 'no-store' })
    }),
    'POST /api/heart-rate/connection': wrap(async (req, res) => {
      const user = session(req)
      await readBody(req)
      // Recheck after the request body yields: logout/revocation may have happened meanwhile.
      if (readSession(req) !== user) throw new HeartRateError('not_signed_in', '登录已失效。', 401)
      json(res, 200, { ...credentials.issue(user), uploadPath: '/api/heart-rate/import' }, { 'Cache-Control': 'no-store' })
    }),
    'DELETE /api/heart-rate/connection': wrap(async (req, res) => { const user = session(req); revoke(user.id); json(res, 200, { ok: true }) }),
    'GET /api/heart-rate/pending': wrap(async (req, res) => {
      const user = session(req)
      json(res, 200, pendingFor(user), { 'Cache-Control': 'no-store' })
    }),
    'POST /api/heart-rate/pending': wrap(async (req, res) => {
      const user = uploadUser(req)
      const body = await readBody(req)
      if (uploadUser(req) !== user) throw new HeartRateError('invalid_upload_key', '凭证已撤销。', 401)
      if (body.expected_owner != null && body.expected_owner !== user.id) throw new HeartRateError('upload_account_mismatch', '上传凭证与当前账户不匹配。', 403)
      json(res, 200, { ...pendingFor(user), ...(body.expected_owner != null ? { owner: user.id } : {}) }, { 'Cache-Control': 'no-store' })
    }),
    'POST /api/heart-rate/import': wrap(async (req, res) => {
      const user = uploadUser(req)
      const body = await readBody(req)
      if (uploadUser(req) !== user) throw new HeartRateError('invalid_upload_key', '凭证已撤销。', 401)
      const state = stateFor(user)
      const target = typeof body.workout_id === 'string' && body.workout_id ? body.workout_id : null
      const batch = body.batch === true || body.batch === 'true'
      const w = target && state.workouts.find(w => w && workoutKey(w) === target)
      const source = body.client === 'opengym-healthkit' ? 'apple-health-native' : 'apple-health-shortcuts'
      const needsChoice = batch && w && (state.workouts.filter(other => other?.d === w.d).length !== 1 ||
        read(recordFile(user.id, target))?.manualLink === null)
      const skip = (reason, matchCode) => json(res, 200, { ok: true, storedWorkouts: 0, added: 0, skipped: reason, ...(matchCode ? { matchCode } : {}) }, { 'Cache-Control': 'no-store' })
      if (batch) {
        if (!w) throw new HeartRateError('workout_not_found', '训练不存在。', 404)
        if (read(recordFile(user.id, target))?.samples?.length) return skip('already_imported')
        // Empty Health results are normal. Unequal or malformed lists still fail validation.
        const empty = v => Array.isArray(v) ? v.length === 0 : typeof v === 'string' && !v.trim()
        if ((Array.isArray(body.samples) && !body.samples.length) || (empty(body.dates) && empty(body.values))) return skip('no_samples')
        if (['apple_workout_id', 'started_at', 'ended_at'].every(k => empty(body[k]))) return skip('no_apple_workout')
        if (!['apple_workout_id', 'started_at', 'ended_at'].every(k => body[k] != null)) throw new HeartRateError('apple_workout_required', '批量同步需要 Apple 训练的标识和起止时间。')
      }
      const samples = parseHeartRate(body)
      let sessions, window
      try {
        sessions = appleWorkoutSessions(body, w)
        if (needsChoice) {
          stageSessions(user.id, w.d, sessions, samples, source)
          return skip('ambiguous_date')
        }
        window = selectAppleWorkoutWindow(sessions, w, batch)
      }
      catch (e) {
        if (batch && sessions && ['ambiguous_apple_workout', 'no_matching_apple_workout'].includes(e.code)) {
          stageSessions(user.id, w.d, sessions, samples, source)
        }
        // Installed native clients only acknowledge the generic no-match skip.
        // Keep the precise reason without making them retry an ambiguous batch forever.
        if (batch && e.code === 'ambiguous_apple_workout' && body.client !== 'opengym-healthkit') return skip(e.code)
        if (batch && ['workout_date_mismatch', 'no_matching_apple_workout', 'ambiguous_apple_workout'].includes(e.code)) {
          return skip(needsChoice ? 'ambiguous_date' : 'no_apple_workout', e.code)
        }
        throw e
      }
      const candidates = state.workouts.filter(Boolean).map(w => window && workoutKey(w) === target ? { ...w, start: window.start, end: window.end } : w)
      const insideApple = s => !window || (window.sessions || [window]).some(w => s.at >= w.start && s.at <= w.end)
      const eligible = samples.filter(insideApple)
      const match = matchHeartRate(eligible, candidates, target)
      match.unmatched += samples.length - eligible.length
      if (batch && !match.groups.size) {
        stageSessions(user.id, w.d, sessions, samples, source)
        return skip('no_matching_samples')
      }
      const prepared = []
      for (const [key, incoming] of match.groups) {
        const file = recordFile(user.id, key), old = read(file)
        if (window && old?.window && (old.window.appleWorkoutId !== window.appleWorkoutId || old.window.start !== window.start || old.window.end !== window.end || JSON.stringify(old.window.sessions || []) !== JSON.stringify(window.sessions || []))) throw new HeartRateError('apple_workout_conflict', '已关联另一场 Apple 训练或时间已变化，请先导出并删除旧心率再重新关联。', 409)
        if (!window && old?.window) throw new HeartRateError('apple_workout_required', '这条记录已使用 Apple 训练时间，请继续发送 Apple 训练标识和起止时间。', 409)
        const merged = mergeSamples(old?.samples || [], incoming)
        if (merged.length > 50000) throw new HeartRateError('storage_limit', '该训练心率超过 50000 条，请先导出或删除旧数据。', 413)
        prepared.push({ record: { workoutId: key, source, importedAt: Date.now(), ...(window ? { window } : {}), ...(old?.manualLink ? { manualLink: old.manualLink } : {}), samples: merged }, added: merged.length - (old?.samples?.length || 0) })
      }
      const timeRequested = body.sync_workout_time === true || body.sync_workout_time === 'true'
      if (prepared.length) {
        for (const p of prepared) {
          const original = state.workouts.find(w => w && workoutKey(w) === p.record.workoutId)
          const analyzedWorkout = window && timeRequested && syncWorkoutTime ? { ...original, start: window.start, end: window.end } : original
          p.record.analysis = precomputeHeartMetrics(p.record, analyzedWorkout)
        }
        updateRecords(user.id, prepared.map(p => p.record))
      }
      const timeSynced = !!(prepared.length && window && timeRequested && syncWorkoutTime)
      if (timeSynced) syncWorkoutTime(user, target, window)
      json(res, 200, { ok: true, timeSynced, received: samples.length, storedWorkouts: prepared.length, added: prepared.reduce((n, p) => n + p.added, 0), unmatched: match.unmatched, ambiguous: match.ambiguous, message: prepared.length ? '心率已保存，返回训练详情刷新即可查看。' : '没有匹配的训练。请检查训练是否已同步、起止时间是否正确；重叠训练可通过 workout_id 明确指定。' })
    }),
    'GET /api/heart-rate/workout': wrap(async (req, res) => {
      const user = session(req), workouts = stateFor(user).workouts, w = recordWorkout(req, user, workouts)
      const stored = read(recordFile(user.id, workoutKey(w)))
      const record = stored?.manualLink === null ? null : stored
      const options = record ? [] : availableSessions(user.id, workouts.filter(other => other?.d === w.d), read(poolFile(user.id, w.d)))
        .map(({ id, window: { start, end } }) => ({ id, start, end }))
      const window = heartWindow(record, w)
      const samples = selectedHeartSamples(record, w)
      const metrics = getHeartMetrics(record, w)
      json(res, 200, { window, options, manualLinkId: record?.manualLink?.id || null, workoutTimeSynced: !!w.appleHealthTime && w.start === window?.start && w.end === window?.end, source: record?.source || null, importedAt: record?.importedAt || null, hasStoredData: !!record, timeChanged: !!record && !record.window && samples.length !== record.samples.length, samples, metrics, interpretation: heartRateInterpretation, summary: { count: metrics.sample_count, min: metrics.min_bpm, max: metrics.max_bpm, sampleMean: metrics.sample_mean_bpm, first: metrics.first_sample_at ? Date.parse(metrics.first_sample_at) : null, last: metrics.last_sample_at ? Date.parse(metrics.last_sample_at) : null } }, { 'Cache-Control': 'no-store' })
    }),
    'POST /api/heart-rate/link': wrap(async (req, res) => {
      const user = session(req), body = await readBody(req)
      if (session(req) !== user) throw new HeartRateError('not_signed_in', '登录已失效。', 401)
      const link = typeof body.session_id === 'string' && /^[a-f0-9]{64}$/.test(body.session_id)
      const unlink = typeof body.unlink_id === 'string' && /^[a-f0-9-]{36}$/.test(body.unlink_id)
      if (link === unlink) throw new HeartRateError('invalid_link', '请选择一场 Apple 训练或撤销现有的关联。')
      const workouts = stateFor(user).workouts, w = recordWorkout(req, user, workouts), key = workoutKey(w)
      const file = recordFile(user.id, key), record = read(file)
      if (unlink) {
        if (record?.manualLink?.id === body.unlink_id) {
          const unlinked = { workoutId: key, manualLink: null, samples: [] }
          updateRecords(user.id, [unlinked])
        }
        else if (record?.manualLink !== null) throw new HeartRateError('link_changed', '心率关联已变化，请刷新后再试。', 409)
      } else if (record?.manualLink?.sessionId !== body.session_id) {
        if (record?.samples?.length) throw new HeartRateError('already_linked', '该训练已有心率关联，请刷新后再试。', 409)
        const pool = read(poolFile(user.id, w.d))
        const option = availableSessions(user.id, workouts, pool).find(s => s.id === body.session_id)
        if (!option) throw new HeartRateError('session_unavailable', '这段心率已关联到其他训练或不可用，请刷新后再试。', 409)
        const { window, source } = option
        const samples = pool.samples.filter(s => s.at >= window.start && s.at <= window.end)
        const next = { workoutId: key, source, window, samples, importedAt: Date.now(),
          manualLink: { id: crypto.randomUUID(), sessionId: option.id } }
        next.analysis = precomputeHeartMetrics(next, w)
        updateRecords(user.id, [next])
      }
      json(res, 200, { ok: true }, { 'Cache-Control': 'no-store' })
    }),
    'GET /api/heart-rate/export': wrap(async (req, res) => {
      const user = session(req), w = recordWorkout(req, user)
      const record = read(recordFile(user.id, workoutKey(w)))
      json(res, 200, !record || record.manualLink === null ? { workoutId: workoutKey(w), samples: [] } : record, { 'Cache-Control': 'no-store' })
    }),
    'DELETE /api/heart-rate/workout': wrap(async (req, res) => {
      const user = session(req), w = recordWorkout(req, user), key = workoutKey(w)
      updateRecords(user.id, [], [hash(key)])
      json(res, 200, { ok: true })
    }),
  }
  return { routes, prune, removeUser, getIndex }
}
