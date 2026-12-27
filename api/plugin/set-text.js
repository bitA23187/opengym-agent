import { activitySetFields } from './activity-schema.js';

const effort = row =>
  `${row.rir != null ? `, RIR ${row.rir}` : ''}${row.rpe != null ? `, RPE ${row.rpe}` : ''}`;

function load(row, unit) {
  const drops = (row.drops || []).map(d => ` → ${d.w} ${unit} × ${d.r}`).join('');
  const bursts = row.clusters
    ? ` (restpause bursts: ${row.clusters.map(c => `${c.r} reps, rest before ${c.restSec}s`).join('; ')})`
    : '';
  return `${row.w} ${unit} × ${row.r}${drops}${bursts}`;
}

function measure(set, unit) {
  if (set.sides) {
    const { L, R } = set.sides;
    const same = JSON.stringify(L) === JSON.stringify(R);
    return same
      ? `${load(L, unit)} each side${effort(L)}`
      : [['L', L], ['R', R]].filter(([, row]) => row).map(([side, row]) => `${side}: ${load(row, unit)}${effort(row)}`).join('; ');
  }
  if (set.side) return `${set.w} ${unit} × ${set.sec} seconds (${set.side})`;
  if (set.r != null) return `${load(set, unit)}${set.type === 'dropset' ? ' (dropset)' : ''}`;
  if (set.sec != null) return `${set.w} ${unit} × ${set.sec} seconds`;
  return `${set.min} minutes${set.speed != null ? `, speed ${set.speed} km/h` : ''}${set.incline != null ? `, incline ${set.incline}%` : ''}`;
}

export function describeSet(set, unit) {
  const observations = Object.fromEntries(
    Object.keys(activitySetFields).filter(key => set[key] != null).map(key => [key, set[key]]),
  );
  return measure(set, unit) +
    (set.phase === 'warmup' ? ' (warm-up)' : '') +
    (set.failure ? ' (failure)' : '') +
    effort(set) +
    (set.note ? `, note ${JSON.stringify(set.note)}` : '') +
    (Object.keys(observations).length ? `, observations ${JSON.stringify(observations)}` : '');
}

// Consecutive identical sets share one line. Models copy confirmation summaries token by token.
export function describeSets(sets, unit) {
  const runs = [];
  for (const [i, set] of sets.entries()) {
    const text = describeSet(set, unit);
    const last = runs.at(-1);
    if (last?.text === text) last.to = i + 1;
    else runs.push({ from: i + 1, to: i + 1, text });
  }
  return runs;
}
