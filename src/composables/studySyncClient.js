import { ref } from 'vue'
import { deepEqual, diffCalendarData, mergeStudyData, mergeCalendarData } from './studyDataMerge.js'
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

function createSerialQueue() {
  let queue = Promise.resolve()
  let last = null
  return {
    reset() {
      queue = Promise.resolve()
      last = null
    },
    enqueue(original, task) {
      const preceding = last?.pending ? last : null
      const submission = { original, applied: null, pending: true }
      last = submission
      const run = async () => {
        try {
          return await task({
            preceding,
            commit(applied) {
              submission.applied = applied
              submission.pending = false
              return last === submission
            },
          })
        } finally {
          submission.pending = false
        }
      }
      const next = queue.then(run, run)
      queue = next.then(() => undefined, () => undefined)
      return next
    },
  }
}

export function createStudySyncClient({ auth, api = '', request = (...args) => fetch(...args), storage,
  onDataMerged, onCalendarMerged, syncStatus = ref('idle'), lastSyncTime = ref(null) }) {
  const state = createStudySyncState(storage)
  const dataQueue = createSerialQueue()
  const calendarQueue = createSerialQueue()
  let selected = null
  let baseline = null

  const selectUser = () => {
    const ticket = state.selectUser(auth.isLoggedIn.value ? auth.userId.value : '')
    if (!selected || ticket.generation !== selected.generation) {
      selected = ticket
      baseline = state.getData()
      dataQueue.reset()
      calendarQueue.reset()
      syncStatus.value = 'idle'
      lastSyncTime.value = null
    }
    return ticket
  }
  const current = ticket => (selectUser(), auth.isLoggedIn.value && state.isCurrent(ticket))
  const assertCurrent = ticket => { if (!current(ticket)) throw new Error('同步账号已变更') }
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

  const getJson = async (url, label, ticket) => {
    const response = await checked(url, { headers: headers() }, ticket)
    if (!response.ok) throw new Error(`${label}读取失败: ${response.status}`)
    const result = await response.json()
    assertCurrent(ticket)
    return result?.data
  }

  const resetBaseline = () => {
    const ticket = selectUser()
    baseline = null
    dataQueue.reset()
    calendarQueue.reset()
    return state.reset(ticket)
  }

  const fetchRemoteData = async (acknowledge = true) => {
    if (!auth.isLoggedIn.value) return null
    const ticket = selectUser()
    const snapshot = readSnapshot(await getJson('/api/study/data', '远端数据', ticket))
    // 新账号在服务端尚无记录时，首次写入约定以 expectedRevision: 0 提交。
    baseline = snapshot ?? { stats: {}, todos: [], settings: {}, revision: 0 }
    if (acknowledge) state.acknowledge(ticket, 'data', baseline)
    return snapshot
  }

  const enqueueDataPush = (stats, todos, settings, options = true) => {
    if (!auth.isLoggedIn.value) return Promise.resolve({ ok: false, snapshot: null })
    const { notify = true, manageStatus = true, getSnapshot } = typeof options === 'boolean'
      ? { notify: options, manageStatus: true }
      : (options || {})
    const ticket = selectUser()
    const original = clone({ stats, todos, settings })
    const requestHeaders = headers()
    return dataQueue.enqueue(original, async ({ preceding, commit }) => {
      if (!current(ticket) || !baseline) return { ok: false, snapshot: null }
      let snapshot = preceding?.applied ? mergeStudyData(preceding.original, original, preceding.applied) : original
      let base = clone(baseline)
      let conflicted = !deepEqual(snapshot, original)
      try {
        if (manageStatus) syncStatus.value = 'syncing'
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
          const committed = clone(snapshot)
          const isLatest = commit(committed)
          if (conflicted && notify && isLatest && onDataMerged) {
            // 工作区会复制统计、替换待办及倒数日数组；入参不是响应返回时的当前值。
            const latest = getSnapshot ? getSnapshot() : { stats, todos, settings }
            onDataMerged(mergeStudyData(original, latest, committed))
          }
          if (manageStatus) {
            syncStatus.value = 'done'
            lastSyncTime.value = new Date()
          }
          return { ok: true, snapshot: committed }
        }
        throw new Error('同步冲突重试次数过多')
      } catch (error) {
        if (manageStatus && current(ticket)) syncStatus.value = 'error'
        console.error('Push data error:', error)
        return { ok: false, snapshot: null }
      }
    })
  }

  const pushData = (stats, todos, settings, options = true) =>
    enqueueDataPush(stats, todos, settings, options).then(result => result.ok)

  const fetchCalendar = async (acknowledge = true) => {
    if (!auth.isLoggedIn.value) return null
    const ticket = selectUser()
    const raw = (await getJson('/api/study/calendar', '日历', ticket)) ?? { dailyLog: {}, plans: {} }
    const snapshot = mergeCalendarData(null, raw, raw)
    if (acknowledge) state.acknowledge(ticket, 'calendar', snapshot)
    return snapshot
  }

  const enqueueCalendarSync = (dailyLog, plans, { forcePull = false } = {}) => {
    if (!auth.isLoggedIn.value) return Promise.resolve(false)
    const ticket = selectUser()
    const original = clone({ dailyLog: dailyLog ?? {}, plans: plans ?? {} })
    const requestHeaders = headers()
    return calendarQueue.enqueue(original, async ({ preceding, commit }) => {
      if (!current(ticket)) return false
      try {
        const base = state.getCalendar()
        const local = preceding?.applied ? mergeCalendarData(preceding.original, original, preceding.applied) : original
        if (!forcePull && base && !diffCalendarData(base, local).hasChanges) {
          commit(clone(base))
          return mergeCalendarData(original, { dailyLog, plans }, base)
        }
        const remote = await fetchCalendar(false)
        assertCurrent(ticket)
        const snapshot = mergeCalendarData(base, local, remote)
        const diff = diffCalendarData(remote, snapshot)
        if (diff.hasChanges) {
          const response = await checked('/api/study/calendar', {
            method: 'PUT', headers: requestHeaders, body: JSON.stringify(diff.payload),
          }, ticket)
          if (!response.ok) throw new Error(`日历保存失败: ${response.status}`)
        }
        state.acknowledge(ticket, 'calendar', snapshot)
        const isLatest = commit(clone(snapshot))
        const applied = mergeCalendarData(original, { dailyLog, plans }, snapshot)
        if (isLatest && onCalendarMerged && !deepEqual(applied, { dailyLog, plans })) {
          onCalendarMerged(applied)
        }
        return applied
      } catch (error) {
        console.error('Push calendar error:', error)
        return false
      }
    })
  }

  const pushCalendar = (dailyLog, plans) => enqueueCalendarSync(dailyLog, plans, { forcePull: false })

  const syncCalendar = async local => {
    const ticket = selectUser()
    const merged = await enqueueCalendarSync(local?.dailyLog, local?.plans, { forcePull: true })
    if (!merged) throw new Error('日历同步失败')
    assertCurrent(ticket)
    return merged
  }

  const pushAll = async (stats, todos, settings, calendar, { getSnapshot, forcePull = false } = {}) => {
    if (!auth.isLoggedIn.value) return false
    const ticket = selectUser()
    syncStatus.value = 'syncing'
    const [dataOk, calendarOk] = await Promise.all([
      pushData(stats, todos, settings, { manageStatus: false, getSnapshot }),
      calendar ? enqueueCalendarSync(calendar.dailyLog, calendar.plans, { forcePull }) : true,
    ])
    if (!current(ticket)) return false
    const ok = Boolean(dataOk && calendarOk)
    syncStatus.value = ok ? 'done' : 'error'
    if (ok) lastSyncTime.value = new Date()
    return ok
  }

  const hasStudyProgress = snapshot => (snapshot?.stats?.totalStudyTime || 0) > 0
    || (snapshot?.stats?.totalPomodoros || 0) > 0
    || (Array.isArray(snapshot?.todos) && snapshot.todos.length > 0)

  const syncOnLogin = async (stats, todos, settings, getSnapshot = () => ({ stats, todos, settings })) => {
    const ticket = selectUser()
    const base = state.getData()
    const local = clone({ stats, todos, settings })
    const remote = await fetchRemoteData(false)
    assertCurrent(ticket)
    const merged = remote ? mergeStudyData(base, local, remote) : local
    const changed = !remote || !deepEqual(merged, {
      stats: remote.stats, todos: remote.todos, settings: remote.settings,
    })
    const autoMerged = Boolean(remote && hasStudyProgress(remote))
    if (changed) {
      assertCurrent(ticket)
      const pushed = await enqueueDataPush(merged.stats, merged.todos, merged.settings, false)
      assertCurrent(ticket)
      if (!pushed.ok) throw new Error('学习数据同步失败')
      return { autoMerged, applyRemote: mergeStudyData(local, getSnapshot(), pushed.snapshot) }
    }
    state.acknowledge(ticket, 'data', baseline)
    syncStatus.value = 'done'
    lastSyncTime.value = new Date()
    return { autoMerged, applyRemote: mergeStudyData(local, getSnapshot(), merged) }
  }

  return { syncStatus, lastSyncTime, selectUser, resetBaseline, fetchRemoteData, pushData, fetchCalendar,
    pushCalendar, syncCalendar, pushAll, syncOnLogin }
}
