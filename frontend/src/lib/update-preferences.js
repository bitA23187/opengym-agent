// Device preferences stay separate from the user's synced workout state.
const AUTO = 'android.update.auto'
const LAST = 'android.update.last'
const SKIP = 'android.update.skip'
export const autoEnabled = () => localStorage.getItem(AUTO) !== 'off'
export const setAutoEnabled = enabled => localStorage.setItem(AUTO, enabled ? 'on' : 'off')
export const skipVersion = code => localStorage.setItem(SKIP, String(code))
export const skipped = code => localStorage.getItem(SKIP) === String(code)
export const markChecked = now => localStorage.setItem(LAST, String(now))

export function autoDue(now) {
  const last = Number(localStorage.getItem(LAST))
  return autoEnabled() && (!last || last > now || now - last >= 86400000)
}
