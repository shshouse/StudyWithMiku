import { readStoredJson, writeStoredJson, removeStoredItem, isRecord } from '../utils/studyStorage.js'

const keyFor = userId => `study_sync_baseline_v1:${encodeURIComponent(userId)}`
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value))

export function createStudySyncState(storage) {
  let owner = ''
  let generation = 0
  let data = null
  let calendar = null

  const selectUser = userId => {
    const nextOwner = userId || ''
    if (nextOwner !== owner) {
      owner = nextOwner
      generation++
      const saved = owner ? readStoredJson(keyFor(owner), {}, isRecord, storage) : {}
      data = isRecord(saved.data) ? saved.data : null
      calendar = isRecord(saved.calendar) ? saved.calendar : null
    }
    return { owner, generation }
  }
  const isCurrent = ticket => ticket.owner === owner && ticket.generation === generation
  const persist = () => {
    if (!owner) return
    if (!writeStoredJson(keyFor(owner), { data, calendar }, storage)) {
      removeStoredItem(keyFor(owner), storage)
    }
  }
  const acknowledge = (ticket, kind, snapshot) => {
    if (!isCurrent(ticket)) return false
    if (kind === 'data') data = copy(snapshot)
    else calendar = copy(snapshot)
    persist()
    return true
  }
  const reset = ticket => {
    if (!isCurrent(ticket)) return false
    data = null
    calendar = null
    if (owner) removeStoredItem(keyFor(owner), storage)
    return true
  }

  return {
    selectUser,
    isCurrent,
    getData: () => copy(data),
    getCalendar: () => copy(calendar),
    acknowledge,
    reset,
  }
}
