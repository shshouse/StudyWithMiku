import { ref } from 'vue'
import { readStoredJson, writeStoredJson, isRecord } from '../utils/storage.js'
import { isDateKey } from '../utils/date.js'

const COUNTDOWN_KEY = 'study_countdowns'
const MAX_COUNT = 20
let sequence = 0
const fallbackPrefix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const sanitize = list => Array.isArray(list) ? list.filter(c => isRecord(c) &&
  (typeof c.id === 'string' || typeof c.id === 'number') && String(c.id) &&
  typeof c.title === 'string' && c.title.trim() && isDateKey(c.date)).slice(0, MAX_COUNT) : []

const countdowns = ref(sanitize(readStoredJson(COUNTDOWN_KEY, [])))
const persist = () => writeStoredJson(COUNTDOWN_KEY, countdowns.value)
const createId = () => globalThis.crypto?.randomUUID?.() ?? `${fallbackPrefix}-${++sequence}`

export const getCountdownDays = (dateStr) => {
  if (!isDateKey(dateStr)) return null
  const [y, m, d] = dateStr.split('-').map(Number)
  const today = new Date()
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000)
}

export function useCountdown() {
  const addCountdown = (title, date) => {
    if (typeof title !== 'string' || !title.trim() || !isDateKey(date)) return false
    if (countdowns.value.length >= MAX_COUNT) return false
    countdowns.value = [...countdowns.value, { id: createId(), title: title.trim(), date }]
    persist()
    return true
  }

  const deleteCountdown = (id) => {
    const next = countdowns.value.filter(c => c.id !== id)
    if (next.length === countdowns.value.length) return
    countdowns.value = next
    persist()
  }

  const setCountdowns = (list, { persist: shouldPersist = true } = {}) => {
    countdowns.value = sanitize(list)
    if (shouldPersist) persist()
  }

  return { countdowns, addCountdown, deleteCountdown, setCountdowns, MAX_COUNT }
}
