import { ref } from 'vue'
import { deepEqual, mergeStudyData, mergeCalendarData } from './studyDataMerge.js'
import { createStudySyncState } from './studySyncState.js'

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
const isRevision = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const readSnapshot = data => data ? {
  stats: data.stats ?? {},
  todos: Array.isArray(data.todos) ? data.todos : [],
  settings: data.settings ?? {},
  revision: isRevision(data.revision) ? data.revision : null,
  updated_at: data.updated_at,
} : null

// Dependency injection keeps account switches, network conflicts and offline reloads testable.
export function createStudySyncClient({ auth, api = '', request = (...args) => fetch(...args), storage,
  onDataMerged, onCalendarMerged, syncStatus = ref('idle'), lastSyncTime = ref(null) }) {
  const state = createStudySyncState(storage)
  let selected = null
  let baseline = null
  let lastPushedSnapshot = null
  let lastDataSubmission = null
  let lastCalendarSubmission = null
  let dataQueue = Promise.resolve()
  let calendarQueue = Promise.resolve()

  const selectUser = () => {
    const ticket = state.selectUser(auth.isLoggedIn.value ? auth.userId.value : '')
    if (!selected || ticket.generation !== selected.generation) {
      selected = ticket
      baseline = state.getData()
      lastDataSubmission = null
      lastCalendarSubmission = null
      dataQueue = Promise.resolve()
      calendarQueue = Promise.resolve()
      syncStatus.value = 'idle'
      lastSyncTime.value = null
    }
    return ticket
  }
  const current = ticket => {
    selectUser()
    return auth.isLoggedIn.value && state.isCurrent(ticket)
  }
  const assertCurrent = ticket => {
    if (!current(ticket)) throw new Error('同步账号已变更')
  }
  const headers = () => ({ ...auth.getAuthHeaders(), 'Cache-Control': 'no-store', Pragma: 'no-cache' })
  const checked = async (url, options, ticket) => {
    assertCurrent(ticket)
    const response = await request(`${api}${url}`, { ...options, cache: 'no-store' })
    assertCurrent(ticket)
    if (response.status === 401) {
      auth.markSessionExpired()
      throw new Error('登录状态已失效')
    }
    return response
  }

  const fetchRemoteData = async (acknowledge = true) => {
    if (!auth.isLoggedIn.value) return null
    const ticket = selectUser()
    const response = await checked('/api/study/data', { headers: headers() }, ticket)
    if (!response.ok) throw new Error(`远端数据读取失败: ${response.status}`)
    const result = await response.json()
    assertCurrent(ticket)
    const snapshot = readSnapshot(result.data)
    // A missing row supports initial revision zero, as in the existing API contract.
    baseline = snapshot ?? { stats: {}, todos: [], settings: {}, revision: 0 }
    if (acknowledge) state.acknowledge(ticket, 'data', baseline)
    return snapshot
  }

  const pushData = (stats, todos, settings, notify = true) => {
    if (!auth.isLoggedIn.value) return Promise.resolve(false)
    const ticket = selectUser()
    const original = clone({ stats, todos, settings })
    const preceding = lastDataSubmission?.pending ? lastDataSubmission : null
    const submission = { original, applied: null, pending: true }
    lastDataSubmission = submission
    const requestHeaders = headers()
    const run = async () => {
      if (!current(ticket) || !baseline) return false
      let snapshot = preceding?.applied ? mergeStudyData(preceding.original, original, preceding.applied) : original
      const startingBase = clone(baseline)
      let base = startingBase
      let conflicted = !deepEqual(snapshot, original)
      try {
        syncStatus.value = 'syncing'
        for (let attempt = 0; attempt < 3; attempt++) {
          const revision = base.revision
          const body = isRevision(revision) ? { ...snapshot, expectedRevision: revision } : snapshot
          const response = await checked('/api/study/data', {
            method: 'PUT', headers: requestHeaders, body: JSON.stringify(body),
          }, ticket)
          if (response.status === 409) {
            const conflict = await response.json()
            assertCurrent(ticket)
            const remote = readSnapshot(conflict?.data)
            if (!remote || !isRevision(remote.revision)) throw new Error('同步冲突缺少远端数据')
            snapshot = mergeStudyData(base, snapshot, remote)
            base = remote
            conflicted = true
            continue
          }
          if (!response.ok) throw new Error(`远端数据保存失败: ${response.status}`)
          const result = await response.json()
          assertCurrent(ticket)
          const saved = readSnapshot(result?.data)
          if (isRevision(revision) && (!saved || !isRevision(saved.revision) || saved.revision <= revision)) {
            throw new Error('远端数据保存结果异常')
          }
          baseline = saved ?? { ...clone(snapshot), revision: null }
          state.acknowledge(ticket, 'data', baseline)
          lastPushedSnapshot = clone(snapshot)
          submission.applied = clone(snapshot)
          submission.pending = false
          if (conflicted && notify && lastDataSubmission === submission && onDataMerged) onDataMerged(mergeStudyData(original, { stats, todos, settings }, snapshot))
          syncStatus.value = 'done'
          lastSyncTime.value = new Date()
          return true
        }
        throw new Error('同步冲突重试次数过多')
      } catch (error) {
        submission.pending = false
        if (current(ticket)) syncStatus.value = 'error'
        console.error('Push data error:', error)
        return false
      }
    }
    dataQueue = dataQueue.then(run, run)
    return dataQueue
  }

  const fetchCalendar = async (acknowledge = true) => {
    if (!auth.isLoggedIn.value) return null
    const ticket = selectUser()
    const response = await checked('/api/study/calendar', { headers: headers() }, ticket)
    if (!response.ok) throw new Error(`日历读取失败: ${response.status}`)
    const result = await response.json()
    assertCurrent(ticket)
    const snapshot = result.data ?? { dailyLog: {}, plans: {} }
    if (acknowledge) state.acknowledge(ticket, 'calendar', snapshot)
    return snapshot
  }

  const pushCalendar = (dailyLog, plans) => {
    if (!auth.isLoggedIn.value) return Promise.resolve(false)
    const ticket = selectUser()
    const original = clone({ dailyLog, plans })
    const preceding = lastCalendarSubmission?.pending ? lastCalendarSubmission : null
    const submission = { original, applied: null, pending: true }
    lastCalendarSubmission = submission
    const requestHeaders = headers()
    const run = async () => {
      if (!current(ticket)) return false
      try {
        const base = state.getCalendar()
        const remote = await fetchCalendar(false)
        assertCurrent(ticket)
        const local = preceding?.applied ? mergeCalendarData(preceding.original, original, preceding.applied) : original
        const snapshot = mergeCalendarData(base, local, remote)
        const response = await checked('/api/study/calendar', {
          method: 'PUT', headers: requestHeaders, body: JSON.stringify(snapshot),
        }, ticket)
        if (!response.ok) throw new Error(`日历保存失败: ${response.status}`)
        state.acknowledge(ticket, 'calendar', snapshot)
        submission.applied = clone(snapshot)
        submission.pending = false
        const applied = mergeCalendarData(original, { dailyLog, plans }, snapshot)
        if (lastCalendarSubmission === submission && onCalendarMerged) onCalendarMerged(applied)
        return applied
      } catch (error) {
        submission.pending = false
        console.error('Push calendar error:', error)
        return false
      }
    }
    calendarQueue = calendarQueue.then(run, run)
    return calendarQueue
  }

  const syncCalendar = async local => {
    const ticket = selectUser()
    const merged = await pushCalendar(local.dailyLog, local.plans)
    if (!merged) throw new Error('日历同步失败')
    assertCurrent(ticket)
    return merged
  }

  const pushAll = async (stats, todos, settings, calendar) => {
    if (!auth.isLoggedIn.value) return false
    const ticket = selectUser()
    syncStatus.value = 'syncing'
    const [dataOk, calendarOk] = await Promise.all([
      pushData(stats, todos, settings),
      calendar ? pushCalendar(calendar.dailyLog, calendar.plans) : Promise.resolve(true),
    ])
    if (!current(ticket)) return false
    syncStatus.value = dataOk && calendarOk ? 'done' : 'error'
    if (dataOk && calendarOk) lastSyncTime.value = new Date()
    return dataOk && calendarOk
  }

  const syncOnLogin = async (stats, todos, settings) => {
    const ticket = selectUser()
    // Capture before GET, so a reload cannot erase this device's offline delta.
    const base = state.getData()
    const local = clone({ stats, todos, settings })
    const remote = await fetchRemoteData(false)
    assertCurrent(ticket)
    const merged = remote ? mergeStudyData(base, local, remote) : local
    const changed = !remote || !deepEqual(merged, {
      stats: remote.stats, todos: remote.todos, settings: remote.settings,
    })
    if (changed) {
      const saved = await pushData(merged.stats, merged.todos, merged.settings, false)
      assertCurrent(ticket)
      if (!saved) throw new Error('学习数据同步失败')
      return { autoMerged: !!remote, applyRemote: mergeStudyData(local, { stats, todos, settings }, lastPushedSnapshot) }
    }
    state.acknowledge(ticket, 'data', baseline)
    // Settings-only accounts and countdown deletions must take this same path.
    return { autoMerged: !!remote, applyRemote: mergeStudyData(local, { stats, todos, settings }, merged) }
  }

  return { syncStatus, lastSyncTime, selectUser, fetchRemoteData, pushData, fetchCalendar,
    pushCalendar, syncCalendar, pushAll, syncOnLogin }
}
