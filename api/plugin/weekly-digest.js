import { digestDue, digestMessage } from '../../frontend/src/lib/weekly-digest.js';
import { withCustomExercises } from './custom-index.js';

export { digestDue };

export function digestPush(state, date) {
  const message = withCustomExercises(state.customEx, () => digestMessage(state, date));
  return message && { ...message, tag: 'weekly-digest' };
}
