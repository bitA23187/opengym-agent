import { z } from 'zod';
import { directSaveUsers, permitsDirectSave, directSaveSource } from './save-policy.js';
import { LIB_BY_ID } from '../coach/core/library.js';
import { exerciseById } from './catalogue.js';
import { describeSets } from './set-text.js';
import { random } from './store.js';
import { commitPluginUpdate } from './state.js';
import { createDrafts } from './drafts.js';
import { buildCustomExerciseMap, withCustomExercises } from './custom-index.js';
import { timeZone, localToday } from './reads-schema.js';
import { contextNoteSchema, prepareContextNotes, trainingContext } from './context.js';
import {
  workoutPatchSchema,
  patchWorkout,
  recordTrainingVersion,
  workoutFingerprint,
} from './workout-patch.js';
import { existingWorkoutSummary } from './workout-summary.js';
import { refillAfter } from '../../frontend/src/lib/rotation.js';
import { dbLoadFor } from '../../frontend/src/lib/dumbbells.js';
import { reconcileWorkoutChange } from './reconcile.js';
import { highestStamp } from '../../frontend/src/lib/sync-merge.js';
import { requireScopes } from './scopes.js';
import { observationSchema } from './activity-fields-schema.js';
import { cleanFieldDefinitions, cleanObservations } from '../../frontend/src/lib/activity-fields.js';
import { activitySetFields, climbingRouteSchema } from './activity-schema.js';
import { validateActivitySet, cleanClimbingRoutes } from '../../frontend/src/lib/activity-data.js';
import { sessionUpdateSchema } from './training-session-schema.js';
import { prepareSessionChange, trainingLogBrief } from './training-sessions.js';
import { transitionTrainingLog } from '../../frontend/src/lib/training-log.js';

const NOTE_MAX = 2000;

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const d = new Date(value + 'T12:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }, 'Date must be a real YYYY-MM-DD date.');

export const setShape = z.object({
  ...activitySetFields,
  note: z.string().trim().max(NOTE_MAX).optional(),
  weight: z.number().min(0).max(1500).optional().describe('Load in account unit and db_load convention.'),
  reps: z.number().int().min(1).max(100).optional().describe('Reps (per limb if per_side=true).'),
  seconds: z.number().int().min(1).max(7200).optional().describe('Timed set seconds.'),
  minutes: z.number().min(0.1).max(600).optional(),
  speed: z.number().min(0).max(1000).optional().describe('Speed in km/h (1 mph = 1.609344 km/h).'),
  incline: z.number().min(-20).max(45).optional(),
  warmup: z.boolean().default(false),
  failure: z.boolean().default(false),
  rir: z.number().min(0).max(10).optional().describe('Reps in reserve (0–10); use RIR or RPE.'),
  rpe: z.number().min(0).max(10).optional().describe('Perceived exertion (0–10); use RPE or RIR.'),
  type: z.enum(['straight', 'dropset', 'restpause']).default('straight'),
  clusters: z
    .array(
      z.object({
        reps: z.number().int().min(1).max(100),
        rest_seconds: z.number().int().min(0).max(300),
      }).strict(),
    )
    .min(2)
    .max(20)
    .optional()
    .describe('Rest-pause bursts (rest_seconds=0 on initial); reps must equal their sum.'),
  drops: z
    .array(
      z.object({
        weight: z.number().min(0).max(1500),
        reps: z.number().int().min(1).max(100),
      }).strict(),
    )
    .min(1)
    .max(10)
    .optional()
    .describe('Decreasing drops after main set, kept inside one dropset row.'),
}).strict();

export const loggedExercise = z.object({
  exercise_id: z.string().min(1).max(64).describe('Canonical exercise ID.'),
  mode: z.enum(['reps', 'time', 'cardio', 'climbing', 'custom']).describe('Recording mode (routes for climbing, observations for custom).'),
  observations: z.array(observationSchema).min(1).max(200).optional().describe('Values matching custom field_definitions.'),
  routes: z.array(climbingRouteSchema).min(1).max(100).optional(),
  per_side: z.boolean().default(false).describe('True only when explicitly per side (reps per limb; timed sets logged L and R).'),
  db_load: z.enum(['as', 'each', 'total']).optional().describe('Dumbbell/kettlebell weight convention; ask when ambiguous.'),
  sets: z.array(setShape).max(100).default([]).describe('Sets in order (empty for climbing/custom).'),
  note: z.string().trim().max(NOTE_MAX).optional(),
  note_pin: z.boolean().default(false),
}).strict().superRefine((entry, ctx) => {
  if (entry.mode === 'custom' && (entry.sets.length || entry.per_side || !entry.observations?.length)) {
    ctx.addIssue({ code: 'custom', message: 'Custom activities use declared observations, not lifting sets.' });
  }
  if (entry.mode === 'climbing') {
    if (entry.sets.length || entry.per_side || !entry.routes?.length) {
      ctx.addIssue({ code: 'custom', message: 'Climbing uses routes, never lifting sets or per_side.' });
    } else {
      try {
        cleanClimbingRoutes(entry.routes);
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: e.message });
      }
    }
  } else if (entry.routes) {
    ctx.addIssue({ code: 'custom', message: 'Routes require climbing mode.' });
  }
  if (entry.mode === 'cardio' && entry.per_side) {
    ctx.addIssue({ code: 'custom', path: ['per_side'], message: 'per_side does not apply to cardio' });
  }
  for (const [i, set] of entry.sets.entries()) {
    try {
      validateActivitySet(set, entry.mode);
    } catch (e) {
      ctx.addIssue({ code: 'custom', path: ['sets', i], message: e.message });
    }
    if (entry.mode === 'reps' && set.reps == null) {
      ctx.addIssue({ code: 'custom', path: ['sets', i, 'reps'], message: 'reps is required for this exercise' });
    }
    if (entry.mode === 'time' && set.seconds == null) {
      ctx.addIssue({ code: 'custom', path: ['sets', i, 'seconds'], message: 'seconds is required for this exercise' });
    }
    if (entry.mode === 'cardio' && set.minutes == null && set.elapsed_seconds == null) {
      ctx.addIssue({ code: 'custom', path: ['sets', i, 'minutes'], message: 'minutes is required for this exercise' });
    }
    if (entry.mode !== 'reps' && set.reps != null) {
      ctx.addIssue({ code: 'custom', path: ['sets', i, 'reps'], message: 'reps does not match this exercise mode' });
    }
    if (entry.mode !== 'time' && set.seconds != null) {
      ctx.addIssue({ code: 'custom', path: ['sets', i, 'seconds'], message: 'seconds does not match this exercise mode' });
    }
    if (entry.mode !== 'cardio' && (set.minutes != null || set.speed != null || set.incline != null)) {
      ctx.addIssue({ code: 'custom', path: ['sets', i], message: 'cardio fields do not match this exercise mode' });
    }
    if (set.rir != null && set.rpe != null) {
      ctx.addIssue({ code: 'custom', path: ['sets', i], message: 'Use RIR or RPE for a set, not both' });
    }
    if (set.type === 'dropset' && (!set.drops?.length || entry.mode !== 'reps' || set.warmup)) {
      ctx.addIssue({ code: 'custom', path: ['sets', i], message: 'A dropset requires reps mode, at least one drop, and a working set.' });
    }
    if (
      set.type === 'restpause' &&
      (!set.clusters?.length || entry.mode !== 'reps' || set.warmup || set.reps !== set.clusters.reduce((n, c) => n + c.reps, 0))
    ) {
      ctx.addIssue({ code: 'custom', path: ['sets', i], message: 'Rest-pause requires a reps working set, clusters including the initial burst, and reps equal to their total.' });
    }
    if (set.clusters && set.type !== 'restpause') {
      ctx.addIssue({ code: 'custom', path: ['sets', i, 'clusters'], message: 'Use type=restpause with clusters.' });
    }
    if (set.drops && set.type !== 'dropset') {
      ctx.addIssue({ code: 'custom', path: ['sets', i, 'drops'], message: 'Use type=dropset when supplying drops.' });
    }
    if (set.drops) {
      let prior = set.weight;
      if (prior == null) {
        ctx.addIssue({ code: 'custom', path: ['sets', i, 'weight'], message: 'Supply the main-set weight for a dropset.' });
      }
      for (const [j, drop] of set.drops.entries()) {
        if (prior != null && drop.weight >= prior) {
          ctx.addIssue({ code: 'custom', path: ['sets', i, 'drops', j, 'weight'], message: 'Each drop weight must be lower than the preceding load.' });
        }
        prior = drop.weight;
      }
    }
  }
  if (entry.note_pin && !entry.note?.trim()) {
    ctx.addIssue({ code: 'custom', path: ['note_pin'], message: 'A pinned note needs text' });
  }
});

const exerciseNote = z.object({
  exercise_id: z.string().min(1).max(64),
  note: z.string().trim().max(NOTE_MAX).nullable(),
  operation: z.enum(['replace', 'append']).default('replace'),
}).strict();

export const workout = z.object({
  routine_id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  started_at: z.string().datetime({ offset: true }).optional().describe('Only include when the note gives a real start time and timezone, for example 2026-10-15T19:10:00+08:00.'),
  duration_minutes: z.number().min(1).max(720).optional().describe('Only include together with started_at; duration without a known start time would distort history.'),
  session_note: z.string().trim().max(NOTE_MAX).optional(),
  exercises: z.array(loggedExercise).min(1).max(40),
}).strict()
  .refine(w => w.exercises.every(e => ['climbing', 'custom'].includes(e.mode) || e.sets.length > 0), 'Every exercise requires logged sets or climbing routes')
  .refine(w => w.duration_minutes == null || w.started_at != null, 'started_at is required when duration_minutes is supplied');

export const trainingUpdateShape = {
  date: date.describe('Actual workout calendar date, YYYY-MM-DD (not future).'),
  timezone: timeZone.optional().describe('User IANA timezone, e.g. Asia/Taipei (optional; falls back to account reminder or deployment default).'),
  workout_id: z.string().min(1).max(64).optional().describe('Existing workout ID to correct or delete (requires training:read).'),
  delete_workout: z.boolean().default(false).describe('True only to delete workout_id; omit replacement workout.'),
  day_note: z.string().trim().min(1).max(NOTE_MAX).nullable().optional().describe('Replace this date’s note text, or null to clear.'),
  day_note_tag: z.enum(['sick', 'travel', 'rest', 'injured']).nullable().optional().describe('Replace day note tag, or null to remove.'),
  exercise_notes: z.array(exerciseNote).max(40).optional().describe('Standing notes for future workouts; null clears.'),
  review_questions: z.array(z.string().trim().min(1).max(500)).max(10).optional().describe('Unresolved questions about typos, outliers, units or per-side conventions; non-empty disables direct save.'),
  workout: workout.optional().describe('Completed workout (with workout_id, replaces original completely). exercises[]: {exercise_id, mode:"reps"|"time"|"cardio"|"climbing"|"custom", per_side?, db_load?, note?, sets:[{weight?, reps?, seconds?, minutes?, warmup?, failure?, rir?, rpe?, note?}]}.'),
  workout_patch: workoutPatchSchema.optional().describe('Partial correction for workout_id; send changed fields only (explicit L/R for unilateral rows).'),
  restore_version_id: z.string().min(1).max(64).optional().describe('Undoable version ID from get_training_versions with original date; preview separately.'),
  context_notes: z.array(contextNoteSchema).min(1).max(30).optional().describe('Explicitly requested long-term training context changes.'),
};

export const trainingSessionPreviewShape = {
  date: trainingUpdateShape.date,
  timezone: trainingUpdateShape.timezone,
  review_questions: trainingUpdateShape.review_questions,
  session_update: sessionUpdateSchema(loggedExercise, setShape).describe('Incremental session changes. Read get_training_log and use stable IDs and current version.'),
};

function validateTrainingUpdate(v, ctx) {
  if (
    !v.session_update &&
    !v.workout &&
    !v.workout_patch &&
    !v.restore_version_id &&
    !v.context_notes &&
    !v.delete_workout &&
    !Object.hasOwn(v, 'day_note') &&
    !Object.hasOwn(v, 'day_note_tag') &&
    !(v.exercise_notes || []).length
  ) {
    ctx.addIssue({ code: 'custom', message: 'Add a workout or at least one note change.' });
  }
  if (v.day_note === null && v.day_note_tag != null) {
    ctx.addIssue({ code: 'custom', path: ['day_note_tag'], message: 'A day tag needs a non-empty day note.' });
  }
  if (v.exercise_notes?.some(e => e.note === '')) {
    ctx.addIssue({ code: 'custom', path: ['exercise_notes'], message: 'Use null to clear an exercise note.' });
  }
  if (v.exercise_notes) {
    const ids = v.exercise_notes.map(x => x.exercise_id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['exercise_notes'], message: 'Each exercise can appear only once.' });
    }
  }
  if (v.workout_patch && (!v.workout_id || v.workout || v.delete_workout)) {
    ctx.addIssue({ code: 'custom', message: 'workout_patch requires workout_id without replacement or deletion.' });
  }
  if (
    v.restore_version_id &&
    (v.workout_id ||
      v.workout ||
      v.workout_patch ||
      v.delete_workout ||
      v.context_notes ||
      v.exercise_notes ||
      Object.hasOwn(v, 'day_note') ||
      Object.hasOwn(v, 'day_note_tag'))
  ) {
    ctx.addIssue({ code: 'custom', message: 'Restore a training version separately from other changes.' });
  }
  if (v.delete_workout && (!v.workout_id || v.workout)) {
    ctx.addIssue({ code: 'custom', message: 'Deletion requires workout_id without a replacement workout.' });
  }
  if (v.workout_id && !v.workout && !v.workout_patch && !v.delete_workout) {
    ctx.addIssue({ code: 'custom', message: 'Supply a complete replacement, workout_patch, or explicit deletion.' });
  }
}

const trainingUpdateSchema = z.object(trainingUpdateShape).strict().superRefine(validateTrainingUpdate);
const trainingSessionSchema = z.object(trainingSessionPreviewShape).strict();
const legacyTrainingSchema = z.object({
  ...trainingUpdateShape,
  session_update: trainingSessionPreviewShape.session_update.optional(),
}).strict().superRefine(validateTrainingUpdate);

const customExercise = (customMap, id) => customMap.get(id);
const exerciseName = (customMap, id) =>
  exerciseById(id)?.name_zh || customExercise(customMap, id)?.n || customExercise(customMap, id)?.name || id;
const knownExerciseFromMap = (customMap, id) => LIB_BY_ID.has(id) || customMap.has(id);
const cleanNote = value => (typeof value === 'string' ? value.trim().slice(0, NOTE_MAX) : '');

export function makeSet(set, mode, exerciseId, s, perSide = false) {
  const customMap = buildCustomExerciseMap(s.customEx);
  const catalogue = LIB_BY_ID.get(exerciseId);
  const custom = customExercise(customMap, exerciseId);
  const weight = set.weight ?? (mode === 'cardio' || catalogue?.eq === 'body weight' || custom?.eq === 'body weight' ? 0 : null);
  if (weight == null) {
    throw Error(`Weight is missing for ${exerciseName(customMap, exerciseId)}; ask the user instead of assuming it is body weight.`);
  }
  const out = { done: true, w: weight, phase: set.warmup ? 'warmup' : 'work', failure: set.failure };
  if (mode === 'reps') out.r = set.reps;
  if (mode === 'time') out.sec = set.seconds;
  if (mode === 'cardio') {
    out.min = set.minutes ?? set.elapsed_seconds / 60;
    if (set.speed != null) out.speed = set.speed;
    if (set.incline != null) out.incline = set.incline;
  }
  if (set.note) out.note = set.note;
  for (const key of Object.keys(activitySetFields)) {
    if (set[key] != null) out[key] = structuredClone(set[key]);
  }
  if (set.warmup) out.phase = 'warmup';
  if (set.failure) out.failure = true;
  if (set.rir != null) out.rir = set.rir;
  if (set.rpe != null) out.rpe = set.rpe;
  if (set.type === 'dropset') {
    out.type = 'dropset';
    out.drops = set.drops.map(d => ({ w: d.weight, r: d.reps }));
  }
  if (set.type === 'restpause') {
    out.type = 'restpause';
    out.clusters = set.clusters.map(c => ({ r: c.reps, restSec: c.rest_seconds }));
  }
  if (perSide && mode === 'reps') {
    const side = {
      w: weight,
      r: set.reps,
      done: true,
      ...(set.note ? { note: set.note } : {}),
      ...(set.rir != null ? { rir: set.rir } : {}),
      ...(set.rpe != null ? { rpe: set.rpe } : {}),
      ...(out.drops ? { type: 'dropset', drops: out.drops } : {}),
      ...(out.clusters ? { type: 'restpause', clusters: out.clusters } : {}),
      ...(set.failure ? { failure: true } : {}),
      ...Object.fromEntries(
        Object.keys(activitySetFields)
          .filter(k => out[k] != null)
          .map(k => [k, structuredClone(out[k])]),
      ),
    };
    out.sides = { L: structuredClone(side), R: structuredClone(side) };
    delete out.drops;
    delete out.clusters;
    delete out.type;
    delete out.rep_segments;
    out.r = set.reps * 2;
    delete out.rir;
    delete out.rpe;
  }
  return out;
}

function workoutSummary(existing, workout, parsed, unit, customMap) {
  if (parsed.workout_id) {
    return existingWorkoutSummary({
      before: existing,
      after: workout,
      patch: parsed.workout_patch,
      restoreVersionId: parsed.restore_version_id,
      unit,
      exerciseName: id => exerciseName(customMap, id),
    });
  }
  if (!workout) return [];
  const { started_at, duration_minutes } = parsed.workout;
  return [
    `Log workout ${JSON.stringify(workout.name)}${workout.routineId ? ` from routine ${workout.routineId}` : ''}.`,
    ...workout.entries.flatMap(e => [
      `- ${JSON.stringify(exerciseName(customMap, e.id))} [${e.id}]` +
        `${['each', 'total'].includes(e.target.dbLoad) ? `, weight convention ${e.target.dbLoad}` : ''}` +
        `${e.note ? `: note ${JSON.stringify(e.note)}` : ''}`,
      ...(e.activity?.type === 'climbing' ? [`  Climbing routes: ${JSON.stringify(e.activity.routes)}`] : []),
      ...(e.measurements ? [`  Measurements: ${JSON.stringify(e.measurements)}`] : []),
      ...describeSets(e.sets, unit).map(run =>
        `  Set ${run.from}${run.to > run.from ? `–${run.to}` : ''}: ${run.text}`),
    ]),
    ...(started_at ? [`Started at: ${started_at}`] : []),
    ...(duration_minutes != null ? [`Duration: ${duration_minutes} minutes`] : []),
    ...(parsed.workout.session_note ? [`Workout note: ${JSON.stringify(parsed.workout.session_note)}`] : []),
  ];
}

export function makeWorkout(s, input) {
  if (!input.workout) return null;
  const w = input.workout;
  const customMap = buildCustomExerciseMap(s.customEx);
  const routine = w.routine_id ? s.routines?.find(r => r?.id === w.routine_id) : null;
  if (w.routine_id && !routine) {
    throw Error('Routine ID not found; read the current plan and preview again.');
  }
  for (const e of w.exercises) {
    if (!knownExerciseFromMap(customMap, e.exercise_id)) {
      throw Error('Unknown exercise ID; search the catalogue first.');
    }
  }
  const entries = withCustomExercises(s.customEx, () =>
    w.exercises.map(e => {
      const definitions = e.observations
        ? cleanFieldDefinitions(customExercise(customMap, e.exercise_id)?.field_definitions || [])
        : null;
      const measurements = e.observations
        ? { fields: definitions, observations: cleanObservations(e.observations, definitions) }
        : null;
      const loggedSets = e.sets.map(set => makeSet(set, e.mode, e.exercise_id, s, e.per_side));
      const sets =
        e.per_side && e.mode === 'time'
          ? loggedSets.flatMap(set => [{ ...set, side: 'L' }, { ...set, side: 'R' }])
          : loggedSets;
      const target = {
        mode: e.mode,
        sets: e.sets.length,
        weight: sets[0]?.w || 0,
        ...(e.mode === 'reps'
          ? { reps: sets[0]?.r }
          : e.mode === 'time'
            ? { sec: sets[0]?.sec }
            : e.mode === 'cardio'
              ? { min: sets[0]?.min }
              : {}),
      };
      if (e.per_side) target.side = true;
      const routineEntry = routine?.ex?.find(x => x?.id === e.exercise_id);
      target.dbLoad = e.db_load || dbLoadFor(s, routineEntry || e.exercise_id);
      const note = cleanNote(e.note);
      return {
        id: e.exercise_id,
        ...(measurements ? { measurements } : {}),
        ...(e.mode === 'custom' ? { activity: { type: 'custom' } } : {}),
        ...(e.mode === 'climbing' ? { activity: { type: 'climbing', routes: cleanClimbingRoutes(e.routes) } } : {}),
        sets,
        topW: Math.max(0, ...sets.map(x => Number(x.w) || 0)) || null,
        target,
        ...(routine?.excludeFromProgression ? { noProg: true } : {}),
        ...(routineEntry ? { rid: routine.id } : {}),
        ...(note ? { note } : {}),
        ...(note && e.note_pin ? { notePin: true } : {}),
      };
    }),
  );
  if (w.started_at && !w.started_at.startsWith(input.date + 'T')) {
    throw Error('started_at must use the workout date shown in the preview.');
  }
  const start = w.started_at ? Date.parse(w.started_at) : undefined;
  if (start != null && localToday(input.timezone, new Date(start)) !== input.date) {
    throw Error('started_at does not fall on the workout date in the supplied timezone.');
  }
  const result = {
    id: random().slice(0, 20),
    d: input.date,
    routineIds: routine ? [routine.id] : [],
    routineId: routine?.id || null,
    name: w.name || routine?.name || 'Freestyle',
    bw: null,
    entries,
    prs: [],
  };
  if (start != null && Number.isFinite(start)) {
    result.start = start;
    if (w.duration_minutes != null) result.end = start + w.duration_minutes * 60000;
  }
  const note = cleanNote(w.session_note);
  if (note) result.note = note;
  return result;
}

function setSignature(s) {
  const fields = ['w', 'r', 'sec', 'min', 'speed', 'incline', 'side', 'phase', 'rir', 'rpe', 'note', ...Object.keys(activitySetFields)];
  return {
    ...Object.fromEntries(fields.filter(k => s?.[k] != null).map(k => [k, s[k]])),
    done: s?.done === true,
    failure: !!(s?.failure || s?.f),
    phase: s?.phase || (s?.warmup ? 'warmup' : 'work'),
    type: s?.sides ? 'straight' : s?.type || 'straight',
    drops: s?.drops || null,
    clusters: s?.clusters || null,
    sides: s?.sides ? { L: setSignature(s.sides.L), R: setSignature(s.sides.R) } : null,
  };
}

function signature(w) {
  return JSON.stringify({
    d: w?.d,
    name: w?.name || '',
    routineId: w?.routineId || null,
    note: w?.note || '',
    entries: (w?.entries || []).map(e => ({
      id: e?.id,
      activity: e?.activity || null,
      measurements: e?.measurements || null,
      note: e?.note || '',
      notePin: !!e?.notePin,
      sets: (e.sets || []).map(setSignature),
    })),
  });
}

export function appendTrainingUpdate(cur, draft) {
  let sessionResult = null;
  let effectiveDraft = draft;
  if (draft.trainingSessionUpdate) {
    sessionResult = transitionTrainingLog(cur, draft.trainingSessionUpdate);
    if (sessionResult.already_applied) return cur;
    effectiveDraft = { ...draft, ...(sessionResult.workout ? { workout: sessionResult.workout } : {}) };
  }
  return commitPluginUpdate(
    cur,
    effectiveDraft,
    next => {
      if (!Array.isArray(cur.workouts || []) || !Array.isArray(cur.routines || [])) {
        throw Error('Training history is unavailable.');
      }
      const savedAt = Date.now();
      const now = Math.max(savedAt, highestStamp(cur) + 1);
      if (sessionResult) {
        next.trainingLogs = {
          ...next.trainingLogs,
          [sessionResult.session.id]: { ...sessionResult.session, _ts: now },
        };
      }
      if (!Array.isArray(next.workouts)) next.workouts = [];
      const old = effectiveDraft.workoutId
        ? next.workouts.find(w => w.id === effectiveDraft.workoutId)
        : null;
      if (effectiveDraft.workoutId) {
        if (!old && !effectiveDraft.restoreVersion) {
          throw Error('Workout ID not found; read history and preview again.');
        }
        if (effectiveDraft.workout) {
          for (const key of ['_f', '_u']) {
            if (old?.[key] != null) effectiveDraft.workout[key] = structuredClone(old[key]);
          }
        }
        next.workouts = next.workouts.filter(w => w.id !== effectiveDraft.workoutId);
      }
      if (effectiveDraft.workout) {
        const key = signature(effectiveDraft.workout);
        if (next.workouts.some(w => signature(w) === key)) {
          throw Error('This workout is already in the history. Read the date and preview again.');
        }
        if (next.workouts.length >= 10000) throw Error('Workout history limit reached.');
        const logged = {
          ...structuredClone(effectiveDraft.workout),
          _ts: now,
          ...(!effectiveDraft.preserveWorkoutSource ? { source: 'agent' } : {}),
        };
        // Server receipt time is independent of the workout time and the logical sync clock.
        if (!effectiveDraft.workoutId) logged.pluginSavedAt = savedAt;
        else if (!effectiveDraft.restoreVersion && Number.isFinite(old?.pluginSavedAt)) {
          logged.pluginSavedAt = old.pluginSavedAt;
        }
        const sortKey = w => [w?.d || '', w?.start || 0];
        const [day, start] = sortKey(logged);
        let at = next.workouts.length;
        while (at > 0) {
          const [priorDay, priorStart] = sortKey(next.workouts[at - 1]);
          if (priorDay < day || (priorDay === day && priorStart <= start)) break;
          at--;
        }
        next.workouts.splice(at, 0, logged);
        if (!effectiveDraft.workoutId) {
          refillAfter(next, logged, effectiveDraft.timezone ? localToday(effectiveDraft.timezone) : effectiveDraft.date, now);
        }
      }
      if (effectiveDraft.changeDayNote) {
        const clear = effectiveDraft.dayNote == null && !effectiveDraft.dayNoteTag;
        next.dayNotes = {
          ...(next.dayNotes || {}),
          [effectiveDraft.date]: clear
            ? { _ts: now }
            : {
                ...(effectiveDraft.dayNoteTag ? { tag: effectiveDraft.dayNoteTag } : {}),
                ...(effectiveDraft.dayNote ? { text: effectiveDraft.dayNote } : {}),
                _ts: now,
              },
        };
      }
      if (effectiveDraft.exerciseNotes?.length) {
        next.exNotes = { ...(next.exNotes || {}) };
        for (const e of effectiveDraft.exerciseNotes) {
          if (e.note == null || !e.note) delete next.exNotes[e.exercise_id];
          else next.exNotes[e.exercise_id] = e.note;
        }
      }
      // Let openGym's normal sync-stamp rules record new entries and the changed note keys.
      if (effectiveDraft.workout || effectiveDraft.workoutId) {
        withCustomExercises(next.customEx, () => {
          reconcileWorkoutChange(
            next,
            effectiveDraft.workoutId ? (cur.workouts || []).find(w => w.id === effectiveDraft.workoutId) || null : null,
            effectiveDraft.workout ? (next.workouts || []).find(w => w.id === effectiveDraft.workout.id) || null : null,
          );
        });
      }
      if (effectiveDraft.contextNotes?.length) {
        next.trainingNotes = { ...(next.trainingNotes || {}) };
        for (const n of effectiveDraft.contextNotes) {
          next.trainingNotes[n.id] = { ...structuredClone(n.after), _ts: now };
        }
      }
      recordTrainingVersion(cur, next, effectiveDraft);
    },
    { conflictMessage: 'Training data changed since preview. Read current data and preview again.' },
  );
}

export function createTraining({
  read,
  append,
  defaultTimezone = null,
  autoSaveUsers = directSaveUsers('TRAINING'),
}) {
  if (defaultTimezone != null) timeZone.parse(defaultTimezone);
  const drafts = createDrafts();

  function runPreview(user, grant, parsed) {
    const s = read(user);
    drafts.pruneFor(user, s);
    const customMap = buildCustomExerciseMap(s.customEx);
    const knownExercise = (_state, id) => knownExerciseFromMap(customMap, id);

    const accountTimezone = timeZone.safeParse(s.reminder?.tz);
    const timezoneSource = parsed.timezone
      ? 'input'
      : accountTimezone.success
        ? 'account_reminder'
        : 'deployment_default';
    parsed.timezone ||= accountTimezone.success ? accountTimezone.data : defaultTimezone;
    if (!parsed.timezone) {
      throw Error(
        'Timezone is unavailable. Supply timezone after refreshing tools, set the account reminder timezone, or ask the operator to configure PLUGIN_DEFAULT_TIMEZONE. No changes made.',
      );
    }
    const latestIso = localToday(parsed.timezone);
    if (parsed.date > latestIso) {
      throw Error('A workout or day note can only be recorded for today or an earlier local date.');
    }

    if (parsed.session_update) {
      if (
        Object.keys(parsed).some(
          k => !['date', 'timezone', 'session_update', 'review_questions'].includes(k) && !(k === 'delete_workout' && parsed[k] === false),
        )
      ) {
        throw Error('Session updates must be previewed separately from other training changes.');
      }
      const prepared = prepareSessionChange(s, parsed, { makeWorkout, makeSet, loggedExercise });
      if (prepared.already_applied) {
        return {
          already_applied: true,
          session: trainingLogBrief(prepared.session),
          instructions: 'This exact request was already saved. Do not submit it again.',
        };
      }
      if (Object.keys(s.trainingLogs || {}).length >= 2000 && !s.trainingLogs?.[prepared.session.id]) {
        throw Error('Training session history limit reached.');
      }
      const session = trainingLogBrief(prepared.session, prepared.workout);
      const reviewQuestions = parsed.review_questions || [];
      const summary =
        `Training log session ${prepared.session.id}, version ${prepared.session.version}. Date: ${parsed.date}, timezone: ${parsed.timezone}.\n` +
        JSON.stringify({ operations: prepared.change.operations, result: session });
      if (summary.length > 60000) throw Error('Preview exceeds 60000 characters; split session changes.');
      const autoSave =
        permitsDirectSave(autoSaveUsers, user.id) &&
        !reviewQuestions.length &&
        !parsed.session_update.operations.some(o => o.type === 'cancel');
      const instructions = reviewQuestions.length
        ? 'Resolve review_questions and preview again using preview_training_session.'
        : autoSave
          ? 'Call save_training_session now with confirmed=true and the exact confirmation_summary, then report success.'
          : 'Show the changes and call save_training_session only after explicit confirmation.';
      const preview = drafts.preview(
        user,
        grant,
        s,
        summary,
        {
          date: parsed.date,
          timezone: parsed.timezone,
          trainingSessionUpdate: prepared.change,
          reviewQuestions,
        },
        { kind: 'training_session', instructions },
      );
      return {
        ...preview,
        session,
        changes: prepared.change.operations,
        review_questions: reviewQuestions,
        authorization: {
          requires_user_confirmation: !autoSave,
          source: autoSave ? directSaveSource(autoSaveUsers) : 'preview_confirmation',
          scope: 'training_record',
        },
      };
    }

    let realWorkout = makeWorkout(s, parsed);
    let existing = parsed.workout_id ? (s.workouts || []).find(w => w.id === parsed.workout_id) : null;
    if (parsed.workout_id && !existing) throw Error('Workout ID not found in this account.');
    if (existing?.d !== undefined && existing.d !== parsed.date) {
      throw Error('Correction date must match the existing workout date; use a separate import to move it.');
    }
    if (realWorkout && existing) realWorkout.id = existing.id;
    if (parsed.workout_patch) {
      realWorkout = withCustomExercises(s.customEx, () =>
        patchWorkout(existing, parsed.workout_patch, parsed.timezone, latestIso),
      );
    }
    if (parsed.restore_version_id) {
      const version = (s.pluginTrainingHistory || []).find(v => v.id === parsed.restore_version_id);
      if (!version) throw Error('Training version ID not found in this account.');
      if (version.unit && version.unit !== (s.unit || 'kg')) {
        throw Error('Account weight unit changed after this version; use targeted edits.');
      }
      const current = (s.workouts || []).find(w => w.id === version.workout_id) || null;
      if (workoutFingerprint(current) !== version.after_hash) {
        throw Error('Workout changed after this version; preview targeted edits instead.');
      }
      if (parsed.date !== (version.before?.d || current?.d)) {
        throw Error('Restore date must match the original workout date.');
      }
      existing = current;
      parsed.workout_id = version.workout_id;
      parsed.delete_workout = !version.before;
      realWorkout = structuredClone(version.before);
    }

    const contextNotes = prepareContextNotes(s, parsed.context_notes, knownExercise);
    const notes = (parsed.exercise_notes || []).map(e => {
      if (!knownExerciseFromMap(customMap, e.exercise_id)) {
        throw Error('Unknown exercise ID; search the catalogue first.');
      }
      const text =
        e.note == null
          ? null
          : e.operation === 'append' && s.exNotes?.[e.exercise_id]
            ? s.exNotes[e.exercise_id] + '\n' + e.note
            : e.note;
      if (text?.length > NOTE_MAX) throw Error(`Appended standing note exceeds ${NOTE_MAX} characters.`);
      return { exercise_id: e.exercise_id, note: text };
    });

    const previousDay = s.dayNotes?.[parsed.date];
    const dayNote = Object.hasOwn(parsed, 'day_note') ? parsed.day_note : previousDay?.text;
    const dayTag = Object.hasOwn(parsed, 'day_note_tag')
      ? parsed.day_note_tag
      : parsed.day_note === null
        ? null
        : previousDay?.tag;
    if (dayTag && !dayNote) throw Error('A day tag needs non-empty note text.');
    const dayBefore =
      previousDay?.text || previousDay?.tag
        ? `${previousDay?.tag || ''}${previousDay?.text ? `${previousDay.tag ? ' · ' : ''}${previousDay.text}` : ''}`
        : 'none';

    let rotationAdvancement = null;
    if (realWorkout && !parsed.workout_id) {
      const projected = { ...structuredClone(s), workouts: [...(s.workouts || []), realWorkout] };
      if (refillAfter(projected, realWorkout, localToday(parsed.timezone), Date.now())) {
        rotationAdvancement = {
          routine_ids: projected.queue.ids,
          starts_on: projected.queue.startsOn,
        };
      }
    }

    const summary = [
      `Update the authenticated openGym training record for ${parsed.date} (${parsed.timezone}; timezone source: ${timezoneSource}).`,
      ...workoutSummary(existing, realWorkout, parsed, s.unit || 'kg', customMap),
      ...(Object.hasOwn(parsed, 'day_note') || Object.hasOwn(parsed, 'day_note_tag')
        ? [`Day note: ${dayBefore} → ${dayNote == null && !dayTag ? 'clear' : `${dayNote == null ? '' : JSON.stringify(dayNote)}${dayTag ? ` [${dayTag}]` : ''}`}`]
        : []),
      ...notes.map(
        e =>
          `Standing note for ${JSON.stringify(exerciseName(customMap, e.exercise_id))} [${e.exercise_id}]: ` +
          `${s.exNotes?.[e.exercise_id] ? JSON.stringify(s.exNotes[e.exercise_id]) : 'none'} → ${e.note == null ? 'clear' : JSON.stringify(e.note)}.`,
      ),
      ...contextNotes.map(n => `Context note: ${JSON.stringify(n.before)} → ${JSON.stringify(n.after)}.`),
      ...(rotationAdvancement ? [`Completing this rotation pass advances to ${JSON.stringify(rotationAdvancement)} using App rules.`] : []),
    ].join('\n');

    if (summary.length > 60000) throw Error('Preview exceeds 60000 characters; split into smaller changes.');

    const reviewQuestions = parsed.review_questions || [];
    const changeDayNote = Object.hasOwn(parsed, 'day_note') || Object.hasOwn(parsed, 'day_note_tag');
    const autoSave =
      !reviewQuestions.length &&
      permitsDirectSave(autoSaveUsers, user.id) &&
      (!!realWorkout || notes.length > 0 || typeof parsed.day_note === 'string') &&
      !parsed.delete_workout &&
      !parsed.restore_version_id &&
      !contextNotes.length &&
      !notes.some(n => n.note == null) &&
      parsed.day_note !== null &&
      parsed.day_note_tag !== null;

    const instructions =
      (reviewQuestions.length
        ? 'Ask the review_questions and resolve them with the user before saving. Do not call save_training_update yet; create a fresh preview with the clarified record. '
        : autoSave
          ? 'Direct-save policy is enabled for this account for reported training records and requested notes. Compare the original wording with this summary and last_logged loads first. For ambiguous wording, suspected typos, unexpected outliers, conflicting units or per-side conventions, ask one focused question instead of saving or silently correcting. A complete record may still need clarification; empty review_questions is not proof the record is unambiguous. Keep symptoms in this workout, not in standing notes, unless asked. Otherwise call save_training_update now with confirmed=true and the exact confirmation_summary, without asking for a separate confirmation reply, then summarize what was saved. Host tool approval still applies. '
          : 'Show the complete confirmation_summary, including the exact date and listed changes. Ask for explicit confirmation. Save only this draft after confirmation, copying confirmation_summary exactly. ') +
      'Weights use the account unit returned by get_current_plan; cardio speed is stored in km/h; do not infer missing values.';

    const preview = drafts.preview(
      user,
      grant,
      s,
      summary,
      {
        date: parsed.date,
        timezone: parsed.timezone,
        reviewQuestions,
        workout: realWorkout,
        preserveWorkoutSource: !!parsed.workout_patch || !!parsed.restore_version_id,
        restoreVersion: !!parsed.restore_version_id,
        workoutId: parsed.workout_id,
        deleteWorkout: parsed.delete_workout,
        changeDayNote,
        dayNote,
        dayNoteTag: dayTag || null,
        exerciseNotes: notes,
        contextNotes,
      },
      { kind: 'training_update', instructions },
    );

    return {
      ...preview,
      review_questions: reviewQuestions,
      rotation_advancement: rotationAdvancement,
      authorization: {
        requires_user_confirmation: !autoSave,
        source: autoSave ? directSaveSource(autoSaveUsers) : 'preview_confirmation',
        scope: 'training_record',
      },
      timezone: parsed.timezone,
      timezone_source: timezoneSource,
      training_context: trainingContext(s),
      updates_context_notes: contextNotes.length,
      logs_workout: !!realWorkout,
      updates_day_note: changeDayNote,
      updates_exercise_notes: notes.length,
      replaces_workout_id: existing && !parsed.delete_workout ? existing.id : null,
      deletes_workout_id: parsed.delete_workout ? existing.id : null,
    };
  }

  function saveDraft(user, grant, id, confirmed, summary, scopes = null, expectedKind = null) {
    return drafts.save(
      user,
      grant,
      id,
      confirmed,
      summary,
      d => {
        if (scopes && d.trainingSessionUpdate) requireScopes(scopes, ['training:read']);
        const next = append(user, d);
        if (d.trainingSessionUpdate) {
          const session = next.trainingLogs[d.trainingSessionUpdate.session_id];
          return {
            saved: true,
            revision: next._rev,
            session: trainingLogBrief(session),
            workout_id: session.workout_id || null,
          };
        }
        return {
          saved: true,
          revision: next._rev,
          date: d.date,
          ...(d.workout ? { workout_id: d.workout.id, workout_name: d.workout.name } : {}),
          day_note_updated: d.changeDayNote,
          exercise_notes_updated: d.exerciseNotes?.length || 0,
          context_notes_updated: d.contextNotes?.length || 0,
          ...(d.deleteWorkout ? { deleted_workout_id: d.workoutId } : {}),
          instructions: 'Open or refresh the paired app to sync this update.',
        };
      },
      {
        expectedKind,
        validateDraft(d) {
          if (scopes && d.contextNotes?.length) requireScopes(scopes, ['plan:write']);
          if (scopes && d.workoutId) requireScopes(scopes, ['training:read']);
        },
      },
    );
  }

  return {
    preview(user, grant, input) {
      drafts.prune();
      return runPreview(user, grant, legacyTrainingSchema.parse(input));
    },
    previewUpdate(user, grant, input) {
      drafts.prune();
      return runPreview(user, grant, trainingUpdateSchema.parse(input));
    },
    previewSession(user, grant, input) {
      drafts.prune();
      return runPreview(user, grant, trainingSessionSchema.parse(input));
    },
    save: saveDraft,
    saveSession(user, grant, id, confirmed, summary, scopes = null) {
      return saveDraft(user, grant, id, confirmed, summary, scopes, 'training_session');
    },
  };
}
