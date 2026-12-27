import crypto from 'node:crypto';

const METHODS = new Set([
  'initialize',
  'tools/list',
  'tools/call',
  'notifications/initialized',
]);

const TOOLS = new Set([
  'list_foods',
  'get_training_log',
  'get_nutrition',
  'preview_nutrition_update',
  'save_nutrition_update',
  'get_daily_health',
  'list_custom_exercises',
  'preview_custom_exercise',
  'save_custom_exercise',
  'get_profile',
  'get_training_notes',
  'get_training_versions',
  'get_exercise_details',
  'get_body_metrics',
  'preview_body_update',
  'save_body_update',
  'search_exercises',
  'get_current_plan',
  'get_plan_versions',
  'get_training_session',
  'list_training_history',
  'get_training_workout',
  'get_training_summary',
  'preview_plan',
  'save_plan',
  'preview_plan_edit',
  'save_plan_edit',
  'preview_training_update',
  'save_training_update',
  'preview_training_session',
  'save_training_session',
]);

// Deliberately excludes raw arguments, account IDs, credentials and nutrition/training contents.
export function requestAudit(body, sink = event => console.log(JSON.stringify(event))) {
  const request_id = crypto.randomUUID();
  const tool = body?.method === 'tools/call'
    ? (TOOLS.has(body.params?.name) ? body.params.name : 'unknown')
    : undefined;
  const emit = (phase, details = {}) => {
    try {
      sink({
        event: 'plugin.mcp',
        at: new Date().toISOString(),
        request_id,
        method: METHODS.has(body?.method) ? body.method : 'other',
        ...(tool ? { tool } : {}),
        phase,
        ...details,
      });
    } catch {
      /* diagnostics must never affect a write */
    }
  };
  emit('received');
  return { request_id, emit };
}

export function failureKind(error) {
  const text = String(error?.message || '');
  if (error?.requiredScopes) return 'authorization_required';
  if (error?.name === 'ZodError') return 'invalid_arguments';
  if (text.includes('Preview expired')) return 'preview_unavailable';
  if (text.includes('Training session version conflict')) return 'revision_conflict';
  if (
    text.includes('Plan changed') ||
    text.includes('Training data changed') ||
    text.includes('Body measurement data changed') ||
    text.includes('Custom exercise data changed') ||
    text.includes('Nutrition data changed')
  ) {
    return 'revision_conflict';
  }
  if (text.includes('confirmation summary')) return 'confirmation_mismatch';
  if (text.includes('confirmation is required')) return 'confirmation_required';
  if (error?.code) return 'storage_error';
  return 'validation_or_tool_error';
}

// Internal diagnostics only: never serialize a request, preview, error message or draft token.
// Fingerprint IDs because legacy client-supplied IDs can themselves contain private text.
export const nutritionEntryRef = id =>
  (typeof id === 'string' && id
    ? crypto.createHash('sha256').update(id).digest('hex').slice(0, 32)
    : null);

export function nutritionAudit(emit = () => {}) {
  return (phase, context = {}) => {
    try {
      const operations = [
        ...(context.entries || []).map(e => ({
          operation: e.operation || (e.id ? 'update' : 'create'),
          entry_ref: nutritionEntryRef(e.id || e.entry_id),
        })),
        ...(context.patches || []).map(p => ({
          operation: 'patch',
          entry_ref: nutritionEntryRef(p.id),
        })),
        ...(context.delete_ids || context.deleted_ids || []).map(id => ({
          operation: 'delete',
          entry_ref: nutritionEntryRef(id),
        })),
      ];
      const warnings = context.warnings || [];
      emit('nutrition_' + phase, {
        operations: operations.slice(0, 50),
        operation_count: operations.length,
        ...(warnings.length
          ? {
              duplicate_count: warnings.length,
              duplicates: warnings.slice(0, 50).map(w => ({
                entry_ref: nutritionEntryRef(w.entry_id),
                existing_entry_ref: nutritionEntryRef(w.existing_entry_id),
                requires_resolution: w.requires_resolution === true,
              })),
            }
          : {}),
        ...(context.reason ? { reason: context.reason } : {}),
        ...(phase === 'saved' ? { already_saved: context.already_saved === true } : {}),
      });
    } catch {
      /* logging must never change preview/save behavior */
    }
  };
}

export function nutritionFailureReason(error, context = {}) {
  const message = String(error?.message || '');
  if (message.includes('Update requires the original meal id')) return 'missing_entry_id';
  if (message.includes('Meal ID not found') || message.includes('Patch target meal')) return 'entry_not_found';
  if (message.includes('Patch item ID')) return 'item_not_found_or_duplicated';
  if (message.startsWith('Nutrition data changed')) return 'revision_conflict';
  if (message.includes('Patches require expected_revision')) return 'missing_revision';
  if (message.includes('Create cannot') || message.includes('distinct_meal requires')) return 'operation_mismatch';
  if (message.includes('Resolve review_questions')) {
    return context.warnings?.some(w => w.requires_resolution)
      ? 'potential_duplicate'
      : 'unresolved_review_questions';
  }
  return failureKind(error);
}
