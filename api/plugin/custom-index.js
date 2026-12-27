// Single guarded boundary for frontend helpers that read the process-global EXIDX index.
// Callers in api/plugin/ should prefer buildCustomExerciseMap() for request-local lookups,
// and only use withCustomExercises() around strictly synchronous frontend/src/lib/* calls.
import { registerCustom } from '../../frontend/src/lib/exercises.js';

export function buildCustomExerciseMap(customEx) {
  const map = new Map();
  for (const exercise of customEx || []) {
    if (exercise?.id) map.set(exercise.id, exercise);
  }
  return map;
}

export function withCustomExercises(customEx, syncFn) {
  registerCustom(customEx || []);
  try {
    const result = syncFn();
    if (result && typeof result.then === 'function') {
      result.catch(() => {});
      throw new Error('withCustomExercises requires a synchronous callback.');
    }
    return result;
  } finally {
    registerCustom([]);
  }
}
