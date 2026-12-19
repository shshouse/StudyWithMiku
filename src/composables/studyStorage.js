// Storage can be unavailable (privacy mode, quota, or a denied getter).
export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function readStoredJson(key, fallback, validate = () => true, storage = undefined) {
  try {
    const raw = (storage ?? globalThis.localStorage)?.getItem(key)
    if (!raw) return fallback
    const value = JSON.parse(raw)
    return validate(value) ? value : fallback
  } catch { return fallback }
}

export function writeStoredJson(key, value, storage = undefined) {
  try {
    const target = storage ?? globalThis.localStorage
    if (!target) return false
    target.setItem(key, JSON.stringify(value))
    return true
  } catch { return false }
}

const nonnegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
export const isDateKey = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

export function sanitizeDailyLog(value) {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .filter(([date, log]) => isDateKey(date) && isRecord(log))
    .map(([date, log]) => [date, {
      studyTime: nonnegative(log.studyTime) ? log.studyTime : 0,
      pomodoros: nonnegative(log.pomodoros) ? log.pomodoros : 0,
    }]))
}

export function sanitizePlans(value) {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .filter(([date, plans]) => isDateKey(date) && Array.isArray(plans))
    .map(([date, plans]) => [date, plans.filter(plan => isRecord(plan) &&
      (typeof plan.id === 'string' || typeof plan.id === 'number') && typeof plan.text === 'string')]))
}
