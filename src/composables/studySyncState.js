import { readStoredJson, writeStoredJson, removeStoredItem, isRecord } from '../utils/storage.js'

const keyFor = (kind, userId) => `study_sync_baseline_${kind}_v1:${encodeURIComponent(userId)}`
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value))

export function createStudySyncState(storage) {
  let owner = ''
  let generation = 0
  const state = { data: null, calendar: null }

  const selectUser = userId => {
    const nextOwner = userId || ''
    if (nextOwner !== owner) {
      owner = nextOwner
      generation++
      state.data = owner ? readStoredJson(keyFor('data', owner), null, isRecord, storage) : null
      state.calendar = owner ? readStoredJson(keyFor('calendar', owner), null, isRecord, storage) : null
    }
    return { owner, generation }
  }
  const isCurrent = ticket => ticket.owner === owner && ticket.generation === generation
  const acknowledge = (ticket, kind, snapshot) => {
    if (!isCurrent(ticket)) return false
    state[kind] = copy(snapshot)
    if (owner && !writeStoredJson(keyFor(kind, owner), state[kind], storage)) {
      removeStoredItem(keyFor(kind, owner), storage)
    }
    return true
  }
  const reset = ticket => {
    if (!isCurrent(ticket)) return false
    state.data = null
    state.calendar = null
    if (owner) {
      removeStoredItem(keyFor('data', owner), storage)
      removeStoredItem(keyFor('calendar', owner), storage)
    }
    return true
  }

  return {
    selectUser,
    isCurrent,
    getData: () => copy(state.data),
    getCalendar: () => copy(state.calendar),
    acknowledge,
    reset,
  }
}
