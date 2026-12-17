import { readStoredJson, writeStoredJson, isRecord } from './studyStorage.js'

const keyFor = userId => `study_sync_baseline_v1:${encodeURIComponent(userId)}`
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value))

// Keep the last acknowledged snapshot across reloads. A failed GET/PUT must never
// advance it: offline increments are measured against this exact snapshot.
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
    if (owner) writeStoredJson(keyFor(owner), { data, calendar }, storage)
  }
  const acknowledge = (ticket, kind, snapshot) => {
    if (!isCurrent(ticket)) return false
    if (kind === 'data') data = copy(snapshot)
    else calendar = copy(snapshot)
    persist()
    return true
  }

  return {
    selectUser,
    isCurrent,
    getData: () => copy(data),
    getCalendar: () => copy(calendar),
    acknowledge,
  }
}
