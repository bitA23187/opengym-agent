// Older clients can carry these maps as opaque settings. Preserve independently stamped
// entries at the sole writer boundary so one whole-state PUT cannot erase another device's meal.
export function preserveNutritionState(current, incoming, capabilities) {
  if (Number(incoming.resetAt || 0) > Number(current?.resetAt || 0)) return false;
  let changed = false;
  const limit = current?.nutritionGoals?.added_sugar;
  if (
    limit != null &&
    incoming.nutritionGoals?.added_sugar !== limit &&
    !(Array.isArray(capabilities) && capabilities.includes('added_sugar_v1'))
  ) {
    incoming.nutritionGoals = { ...incoming.nutritionGoals, added_sugar: limit };
    changed = true;
  }
  for (const field of ['nutritionEntries', 'nutritionDays', 'foods']) {
    const old = current?.[field];
    if (!old || typeof old !== 'object' || Array.isArray(old)) continue;
    const supplied = incoming[field];
    const validSupplied = supplied && typeof supplied === 'object' && !Array.isArray(supplied);
    const next = validSupplied ? { ...supplied } : {};
    let fieldChanged = false;
    for (const [id, entry] of Object.entries(old)) {
      if (!Object.hasOwn(next, id) || (Number(entry?._ts) || 0) > (Number(next[id]?._ts) || 0)) {
        next[id] = entry;
        fieldChanged = true;
      }
    }
    if (fieldChanged) {
      incoming[field] = next;
      changed = true;
    }
  }
  return changed;
}
