// Which tab Plan opens on. Other screens set it before navigating to a specific tab. It is a
// per-device convenience, never synced, so it lives in this browser's storage and not in S.
export const PLAN_VIEW_KEY = 'gym_plan_view'

export function readPlanView(S) {
  try {
    const saved = localStorage.getItem(PLAN_VIEW_KEY)
    if (saved === 'recent' || saved === 'routines' || saved === 'schedule') return saved
  } catch { /* private mode */ }
  return !S?.routines?.length && (S?.workouts?.length > 0) ? 'recent' : 'schedule'
}

export function rememberPlanView(view) {
  try { localStorage.setItem(PLAN_VIEW_KEY, view) } catch { /* private mode: the view just isn't remembered */ }
}
