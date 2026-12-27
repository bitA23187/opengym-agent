import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWrite, syncDir } from '../durable.js';

export const SIDECAR_FIELDS = ['pluginPlanHistory', 'pluginTrainingHistory', 'trainingNotes', 'sessionAdjustments'];

export function pluginSidecarFile(dataDir, uid) {
  return path.join(dataDir, 'plugin-state-' + String(uid).replace(/[^a-zA-Z0-9_-]/g, '') + '.json');
}

const pendingFile = file => file + '.pending';

function readDocument(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return JSON.parse(raw);
}

function finalizeSidecar(file, staged) {
  const dir = path.dirname(file);
  if (staged.data === null) {
    // A committed reset stays authoritative until the old file is durably gone.
    fs.rmSync(file, { force: true });
    syncDir(dir);
    fs.rmSync(pendingFile(file), { force: true });
  } else {
    fs.renameSync(pendingFile(file), file);
  }
  syncDir(dir);
}

export function recoverPluginSidecar(dataDir, uid, profile) {
  const file = pluginSidecarFile(dataDir, uid);
  const staged = profile?._pluginSidecar && readDocument(pendingFile(file));
  if (staged && staged.id === profile._pluginSidecar) {
    try { finalizeSidecar(file, staged); }
    catch (e) { console.error('Plugin state cleanup deferred:', e.message); }
    return staged;
  }
}

export function readPluginSidecar(dataDir, uid, profile) {
  const recovered = recoverPluginSidecar(dataDir, uid, profile);
  if (recovered) return recovered.data ?? {};
  const saved = readDocument(pluginSidecarFile(dataDir, uid));
  const data = saved?.id ? saved.data : saved;
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

// The profile rename commits both files. Until that rename, a staged sidecar is
// invisible. If cleanup is interrupted, the profile's commit ID still selects it.
export function writePluginProfile(dataDir, uid, stateFile, current, next, sidecar, mode) {
  delete next._pluginSidecar;
  if (current?._pluginSidecar) next._pluginSidecar = current._pluginSidecar;
  if (sidecar === undefined) {
    atomicWrite(stateFile, JSON.stringify(next), mode);
    return;
  }
  const file = pluginSidecarFile(dataDir, uid);
  const previous = current?._pluginSidecar && readDocument(pendingFile(file));
  if (previous && previous.id === current._pluginSidecar) finalizeSidecar(file, previous);

  const staged = { id: randomUUID(), data: Object.keys(sidecar ?? {}).length ? sidecar : null };
  next._pluginSidecar = staged.id;
  const text = JSON.stringify(next);
  atomicWrite(pendingFile(file), JSON.stringify(staged), 0o600);
  try { atomicWrite(stateFile, text, mode); }
  catch (e) {
    try { fs.rmSync(pendingFile(file), { force: true }); syncDir(dataDir); }
    catch (cleanup) { console.error('Uncommitted Plugin state cleanup deferred:', cleanup.message); }
    throw e;
  }
  try { finalizeSidecar(file, staged); }
  catch (e) { console.error('Plugin state cleanup deferred:', e.message); }
}

export function removePluginSidecar(dataDir, uid) {
  const file = pluginSidecarFile(dataDir, uid);
  fs.rmSync(file, { force: true });
  fs.rmSync(pendingFile(file), { force: true });
  fs.rmSync(pendingFile(file) + '.tmp', { force: true });
  syncDir(dataDir);
}

export function hasLegacyPluginState(state) {
  return !!state && (SIDECAR_FIELDS.some(field => Object.hasOwn(state, field)) ||
    Object.values(state.trainingLogs || {}).some(entry => entry?.status !== 'in_progress' || Object.hasOwn(entry, 'requests')));
}

export function mergeTrainingLogs(stateLogs, sidecarLogs) {
  const hasState = stateLogs && typeof stateLogs === 'object' && !Array.isArray(stateLogs);
  const hasSidecar = sidecarLogs && typeof sidecarLogs === 'object' && !Array.isArray(sidecarLogs);
  if (!hasState && !hasSidecar) return undefined;
  const merged = { ...(hasState ? stateLogs : {}), ...(hasSidecar ? sidecarLogs : {}) };
  if (hasState && hasSidecar) {
    for (const id of Object.keys(stateLogs)) {
      if (!Object.hasOwn(sidecarLogs, id)) continue;
      const sEntry = stateLogs[id], scEntry = sidecarLogs[id];
      if (!sEntry || typeof sEntry !== 'object') continue;
      if (!scEntry || typeof scEntry !== 'object') { merged[id] = sEntry; continue; }
      const sTs = Number(sEntry._ts || 0), scTs = Number(scEntry._ts || 0);
      const sVer = Number(sEntry.version || 0), scVer = Number(scEntry.version || 0);
      if (sTs > scTs || (sTs === scTs && sVer > scVer)) {
        merged[id] = { ...sEntry, ...(scEntry.requests ? { requests: scEntry.requests } : {}) };
      }
    }
  }
  return merged;
}

export function mergePluginState(state, sidecar) {
  const out = { ...(state || {}) };
  const sc = sidecar || {};
  for (const k of SIDECAR_FIELDS) {
    if (Object.hasOwn(sc, k)) out[k] = sc[k];
  }
  const logs = mergeTrainingLogs(state?.trainingLogs, sc.trainingLogs);
  if (logs !== undefined) out.trainingLogs = logs;
  return out;
}

export function splitPluginState(next) {
  const clientState = { ...next };
  const sidecar = {};
  for (const k of SIDECAR_FIELDS) {
    if (Object.hasOwn(clientState, k)) {
      sidecar[k] = clientState[k];
      delete clientState[k];
    }
  }
  if (Object.hasOwn(clientState, 'trainingLogs')) {
    const logs = clientState.trainingLogs;
    if (logs && typeof logs === 'object' && !Array.isArray(logs) && Object.keys(logs).length > 0) {
      sidecar.trainingLogs = logs;
      const open = {};
      for (const [id, entry] of Object.entries(logs)) {
        if (entry && entry.status === 'in_progress') {
          const { requests, ...openEntry } = entry;
          open[id] = openEntry;
        }
      }
      if (Object.keys(open).length > 0) clientState.trainingLogs = open;
      else delete clientState.trainingLogs;
    } else {
      delete clientState.trainingLogs;
    }
  }
  return { clientState, sidecar };
}
