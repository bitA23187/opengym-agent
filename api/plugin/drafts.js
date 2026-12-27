import { random } from './store.js';
import { ConfirmationMismatchError } from './errors.js';

const DEFAULT_TTL_MS = 15 * 60000;
const DEFAULT_MAX_TOTAL = 100;
const DEFAULT_MAX_PER_USER = 10;

const matchesRevision = (state, draft) =>
  (state._rev || 0) === draft.rev && (state._wid || null) === draft.wid;

// Each service owns its drafts; an ID cannot be replayed through another save tool.
export function createDrafts({
  ttlMs = DEFAULT_TTL_MS,
  maxTotal = DEFAULT_MAX_TOTAL,
  maxPerUser = DEFAULT_MAX_PER_USER,
  now = () => Date.now(),
} = {}) {
  const drafts = new Map();

  function prune() {
    const current = now();
    for (const [id, draft] of drafts) {
      if (draft.exp <= current) drafts.delete(id);
    }
  }

  function pruneFor(user, state) {
    prune();
    let pending = 0;
    for (const [id, draft] of drafts) {
      if (draft.uid !== user.id || draft.result) continue;
      if (matchesRevision(state, draft)) pending++;
      else drafts.delete(id);
    }
    if (drafts.size >= maxTotal || pending >= maxPerUser) {
      throw Error('Too many pending previews; wait for expiry.');
    }
  }

  return {
    prune,
    pruneFor,
    preview(user, grant, state, summary, fields = {}, options = {}) {
      pruneFor(user, state);
      const draft_id = options.draftId || random();
      const ttl = options.ttlMs ?? ttlMs;
      const draft = {
        ...fields,
        ...(options.kind ? { kind: options.kind } : {}),
        uid: user.id,
        grant,
        rev: state._rev || 0,
        wid: state._wid || null,
        summary,
        exp: now() + ttl,
        result: null,
      };
      drafts.set(draft_id, draft);
      return {
        draft_id,
        revision: draft.rev,
        expires_in_seconds: Math.round(ttl / 1000),
        confirmation_summary: summary,
        instructions:
          options.instructions ??
          'Show the complete confirmation_summary. Save only after explicit user confirmation, using the exact summary and matching save tool.',
      };
    },
    save(user, grant, id, confirmed, summary, onSave, options = {}) {
      prune();
      const draft = drafts.get(id);
      if (
        !draft ||
        (options.expectedKind && draft.kind !== options.expectedKind) ||
        draft.uid !== user.id ||
        draft.grant !== grant
      ) {
        throw Error('Preview expired or belongs to a different authorization; preview again.');
      }
      if (options.validateDraft) options.validateDraft(draft);
      if (!confirmed) throw Error('Explicit confirmation is required.');
      if (summary !== draft.summary) {
        throw new ConfirmationMismatchError(draft.summary, summary);
      }
      if (draft.result) return { ...draft.result, already_saved: true };
      if (options.beforeReviewCheck) options.beforeReviewCheck(draft);
      if (draft.reviewQuestions?.length) {
        throw Error('Resolve review_questions and create a fresh preview before saving.');
      }
      draft.result = onSave(draft);
      return draft.result;
    },
  };
}
