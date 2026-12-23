export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function readStoredString(key, fallback = '', storage = undefined) {
  try { return (storage ?? globalThis.localStorage)?.getItem(key) ?? fallback } catch { return fallback }
}

export function writeStoredString(key, value, storage = undefined) {
  try {
    const target = storage ?? globalThis.localStorage
    if (!target) return false
    const text = String(value)
    target.setItem(key, text)
    return typeof target.getItem !== 'function' || target.getItem(key) === text
  } catch { return false }
}

export function removeStoredItem(key, storage = undefined) {
  try {
    const target = storage ?? globalThis.localStorage
    if (!target || typeof target.removeItem !== 'function') return false
    target.removeItem(key)
    return true
  } catch { return false }
}

export function readStoredJson(key, fallback, validate = () => true, storage = undefined) {
  const raw = readStoredString(key, '', storage)
  if (!raw) return fallback
  try {
    const value = JSON.parse(raw)
    return validate(value) ? value : fallback
  } catch { return fallback }
}

export function writeStoredJson(key, value, storage = undefined) {
  try { return writeStoredString(key, JSON.stringify(value), storage) } catch { return false }
}
