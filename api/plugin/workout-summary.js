import { isDeepStrictEqual } from 'node:util';
import { phaseForSet, setType } from '../../frontend/src/lib/workout-model.js';

const quantity = (value, unit) => value == null ? null : `${value}${unit ? ` ${unit}` : ''}`;
function formatTime(value) {
  if (!Number.isFinite(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function changedFields(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(label => {
    const old = before[label] ?? null;
    const next = after[label] ?? null;
    if (old === next) return [];
    if (old == null) return [`${label} set to ${next}`];
    if (next == null) return [`${label} cleared (was ${old})`];
    return [`${label} ${old} → ${next}`];
  });
}

function noteChange(label, before, after, mode) {
  if ((before || '') === (after || '')) return [];
  if (!after) return [`${label} cleared.`];
  if (!before) return [`${label} added\n${after}`];
  if (mode === 'append' && after.startsWith(`${before}\n`)) {
    return [`${label} appended\n${after.slice(before.length + 1)}`];
  }
  return [`${label} replaced\n${after}`];
}

function workoutFields(workout) {
  if (!workout) return {};
  return {
    Name: workout.name,
    Date: workout.d,
    Routines: (workout.routineIds || [workout.routineId].filter(Boolean)).join(', ') || null,
    'Start time (UTC)': formatTime(workout.start),
    Duration: Number.isFinite(workout.start) && Number.isFinite(workout.end)
      ? quantity((workout.end - workout.start) / 60000, 'min')
      : null,
  };
}

function setFields(set, unit) {
  if (!set) return {};
  const type = setType(set);
  return {
    Weight: quantity(set.w, unit),
    Reps: set.r,
    Time: quantity(set.sec, 's'),
    Duration: quantity(set.min, 'min'),
    Speed: quantity(set.speed, 'km/h'),
    Incline: quantity(set.incline, '%'),
    RIR: set.rir,
    RPE: set.rpe,
    Failure: !!(set.failure || set.f) || null,
    Unfinished: set.done === false || null,
    Type: type === 'straight' ? null : type,
    Drops: set.drops?.map(drop => `${drop.w} ${unit} × ${drop.r}`).join(', '),
    'Rest-pause bursts': set.clusters?.map(burst => `${burst.r} reps with ${burst.restSec} s rest`).join(', '),
    'Weight source': set.weight_source,
    'Value source': set.value_source,
    'Rep segments': set.rep_segments?.map(segment => `${segment.portion} ${segment.reps} reps`).join(', '),
    Distance: quantity(set.distance_km, 'km'),
    'Elapsed time': quantity(set.elapsed_seconds, 's'),
    'Incline intervals': set.incline_segments?.map(segment =>
      `${segment.start_seconds}–${segment.end_seconds} s at ${segment.incline_percent}%`).join(', '),
  };
}

function setChanges(label, before, after, unit) {
  if (isDeepStrictEqual(before, after)) return [];
  if (!after) return [`${label} removed.`];

  // The parent of a per-side set mirrors its limbs. Show each changed value once.
  const oldRow = before?.sides ? null : before;
  const newRow = after.sides ? null : after;
  const details = changedFields(
    { ...setFields(oldRow, unit), ...(before && { Phase: phaseForSet(before), Side: before.side }) },
    { ...setFields(newRow, unit), Phase: phaseForSet(after), Side: after.side },
  );
  const lines = [
    ...(details.length ? [`${label} — ${details.join(', ')}.`] : []),
    ...noteChange(`${label} note`, before?.note, after.note, null),
  ];
  for (const side of ['L', 'R']) {
    const oldSide = before?.sides?.[side];
    const newSide = after.sides?.[side];
    if (isDeepStrictEqual(oldSide, newSide)) continue;
    if (!newSide) {
      lines.push(`${label} ${side} side removed.`);
      continue;
    }
    const changes = changedFields(setFields(oldSide, unit), setFields(newSide, unit));
    if (changes.length) lines.push(`${label} ${side} side — ${changes.join(', ')}.`);
    lines.push(...noteChange(`${label} ${side} side note`, oldSide?.note, newSide.note, null));
  }
  return lines;
}

function recordChanges(label, before, after, key, summarize) {
  if (isDeepStrictEqual(before, after)) return [];
  const oldById = new Map(before.map(record => [record[key], record]));
  const newById = new Map(after.map(record => [record[key], record]));
  const lines = [];
  for (const id of oldById.keys()) {
    if (!newById.has(id)) lines.push(`${label} ${id} removed.`);
  }
  for (const [id, record] of newById) {
    const old = oldById.get(id);
    if (!isDeepStrictEqual(old, record)) lines.push(...summarize(`${label} ${id}`, old, record));
  }
  const oldOrder = [...oldById.keys()].filter(id => newById.has(id));
  const newOrder = [...newById.keys()].filter(id => oldById.has(id));
  if (!isDeepStrictEqual(oldOrder, newOrder)) lines.push(`${label} order changed to ${newOrder.join(', ')}.`);
  return lines;
}

function routeFields(route) {
  if (!route) return {};
  return {
    Name: route.name,
    Grade: route.grade,
    'Grading system': route.grading_system,
    Attempts: route.attempts,
    Completed: route.completed,
  };
}

function entryFields(entry) {
  if (!entry) return {};
  return {
    Mode: entry.target?.mode || entry.activity?.type,
    'Weight convention': entry.target?.dbLoad,
    'Per side': !!entry.target?.side || null,
    'Note pinned': !!entry.notePin || null,
  };
}

function entryChanges(before, after, noteMode, unit) {
  const lines = changedFields(entryFields(before), entryFields(after));
  lines.push(...noteChange('Entry note', before?.note, after.note, noteMode));
  const oldSets = before?.sets || [];
  const newSets = after.sets || [];
  for (let i = 0; i < Math.max(oldSets.length, newSets.length); i++) {
    lines.push(...setChanges(`Set ${i + 1}`, oldSets[i], newSets[i], unit));
  }
  lines.push(...recordChanges('Climbing route', before?.activity?.routes || [], after.activity?.routes || [], 'route_id',
    (label, old, route) => {
      const changes = changedFields(routeFields(old), routeFields(route));
      return [
        ...(changes.length ? [`${label} — ${changes.join(', ')}.`] : []),
        ...noteChange(`${label} note`, old?.note, route.note, null),
      ];
    },
  ));
  const observationFields = new Map((after.measurements?.fields || []).map(field => [field.key, field]));
  const observationValues = record => Object.fromEntries(Object.entries(record?.values || {}).map(([key, value]) => {
    const field = observationFields.get(key);
    return [key, quantity(value, field?.unit)];
  }));
  lines.push(...recordChanges('Observation', before?.measurements?.observations || [], after.measurements?.observations || [],
    'record_id', (label, old, record) => {
      const changes = changedFields(observationValues(old), observationValues(record));
      return changes.length ? [`${label} — ${changes.join(', ')}.`] : [];
    },
  ));
  return lines;
}

export function existingWorkoutSummary({ before, after, patch, restoreVersionId, unit, exerciseName }) {
  const id = (after || before).id;
  const operation = restoreVersionId
    ? `Undo training version ${restoreVersionId} for workout ${id}.`
    : patch ? `Patch existing workout ${id}.` : `Replace existing workout ${id}.`;
  if (!after) {
    return [
      ...(restoreVersionId ? [operation] : []),
      `DELETE existing workout ${id} (${before.name || 'Unnamed workout'}).`,
    ];
  }

  const lines = changedFields(workoutFields(before), workoutFields(after));
  lines.push(...noteChange('Session note', before?.note, after.note, patch?.note_mode));
  const oldEntries = before?.entries || [];
  const newEntries = after.entries || [];
  const describeEntry = (entry, i) => `Entry ${i + 1} ${exerciseName(entry.id)} [${entry.id}]`;
  const noteModes = new Map(patch?.entry_notes?.map(note => [note.entry_index, note.note_mode]));
  const entryEdits = [...(patch?.set_edits || []), ...(patch?.entry_activities || []), ...(patch?.entry_observations || [])];
  const indexes = patch
    ? [...new Set([...noteModes.keys(), ...entryEdits.map(edit => edit.entry_index)])].sort((a, b) => a - b)
    : Array.from({ length: Math.max(oldEntries.length, newEntries.length) }, (_, i) => i);
  for (const i of indexes) {
    const old = oldEntries[i];
    const entry = newEntries[i];
    if (isDeepStrictEqual(old, entry)) continue;
    const sameExercise = old && entry && old.id === entry.id;
    if (old && !sameExercise) lines.push(`${describeEntry(old, i)} removed (${old.sets?.length || 0} sets).`);
    if (!entry) continue;
    const changes = entryChanges(sameExercise ? old : null, entry, noteModes.get(i), unit);
    if (!sameExercise || changes.length) {
      lines.push(`${describeEntry(entry, i)}${sameExercise ? '' : ' added'}.`, ...changes);
    }
  }
  return [operation, ...(lines.length ? lines : ['No changes to workout details.'])];
}
