// Read-only summaries for the sidecar files written by api/heart-rate.js.
// User IDs and workout keys are hashed exactly as they are by the API.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { workoutKey } from '../heart-rate-data.js';
import { getHeartMetrics } from '../heart-rate-metrics.js';

const INDEX_VERSION = 1;
const CACHE_LIMIT = 128;

const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const empty = status => ({ status, available: false, sample_count: 0 });

export { heartRateInterpretation } from '../heart-rate-metrics.js';

function setBounded(map, key, value) {
  if (map.has(key)) map.delete(key);
  else if (map.size >= CACHE_LIMIT) map.delete(map.keys().next().value);
  map.set(key, value);
}

export function createHeartRateReads(dataDir, { heartRate } = {}) {
  const indexCache = new Map();
  const dirCache = new Map();

  function lookupIndexFastPath(uid, keyHash) {
    if (heartRate?.getIndex) {
      const idx = heartRate.getIndex(uid);
      return idx ? Object.hasOwn(idx, keyHash) : false;
    }
    const userDir = path.join(dataDir, 'heart-rate', hash(uid));
    const indexPath = path.join(userDir, 'index.json');
    try {
      const st = fs.statSync(indexPath);
      const cached = indexCache.get(uid);
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
        return Object.hasOwn(cached.workouts, keyHash);
      }
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      if (parsed?.version === INDEX_VERSION && parsed.workouts && typeof parsed.workouts === 'object' && !Array.isArray(parsed.workouts)) {
        setBounded(indexCache, uid, { mtimeMs: st.mtimeMs, size: st.size, workouts: parsed.workouts });
        return Object.hasOwn(parsed.workouts, keyHash);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        indexCache.delete(uid);
      }
    }

    // Fallback when standalone tests write workouts/<hash>.json without index.json:
    // stat the workouts directory once per mtime instead of probing every workout file.
    const workoutsDir = path.join(userDir, 'workouts');
    try {
      const st = fs.statSync(workoutsDir);
      const cached = dirCache.get(uid);
      if (cached && cached.mtimeMs === st.mtimeMs) {
        return cached.files.has(keyHash + '.json');
      }
      const files = new Set(fs.readdirSync(workoutsDir));
      setBounded(dirCache, uid, { mtimeMs: st.mtimeMs, files });
      return files.has(keyHash + '.json');
    } catch (error) {
      if (error.code === 'ENOENT') {
        dirCache.delete(uid);
        return false;
      }
      return null;
    }
  }

  return {
    forWorkout(user, workout, { includeCurve = false } = {}) {
      if ((!dataDir && !heartRate) || !user?.id) return empty('unavailable');
      const key = workoutKey(workout);
      const keyHash = hash(key);
      const exists = lookupIndexFastPath(user.id, keyHash);
      if (exists === false) return empty('not_imported');
      const file = path.join(dataDir, 'heart-rate', hash(user.id), 'workouts', keyHash + '.json');
      let record;
      try {
        record = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return empty('not_imported');
        return empty('unavailable');
      }
      if (!record || typeof record !== 'object' || Array.isArray(record) || record.workoutId !== key) {
        return empty('invalid_record');
      }
      const metrics = getHeartMetrics(record.manualLink === null ? null : record, workout);
      if (includeCurve) return metrics;
      const { curve, logged_set_events, set_log_intervals, ...compact } = metrics;
      return compact;
    },
  };
}
