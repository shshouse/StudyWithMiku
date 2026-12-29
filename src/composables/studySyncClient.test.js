import test from 'node:test'
import assert from 'node:assert/strict'
import { ref } from 'vue'
import { createStudySyncClient } from './studySyncClient.js'
import { createStudyWorkspace } from './useStudyWorkspace.js'
import { getDefaultPomodoroSettings } from '../utils/userSettings.js'

const copy = value => JSON.parse(JSON.stringify(value))
const memory = () => {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
    values,
  }
}
const stats = time => ({ totalStudyTime: time, totalPomodoros: 0, todayStudyTime: time, todayPomodoros: 0, lastDate: '2026-11-08' })
const data = time => ({ stats: stats(time), todos: [], settings: {}, revision: 1 })
const calendar = time => ({ dailyLog: { '2026-11-08': { studyTime: time, pomodoros: 0 } }, plans: {} })
const authFor = () => ({ userId: ref('u'), isLoggedIn: ref(true), getAuthHeaders: () => ({}), markSessionExpired() {} })
const response = (status, snapshot) => ({ status, ok: status >= 200 && status < 300, json: async () => ({ data: copy(snapshot) }) })
const applyCalendarPatch = (current, patch) => {
  const dailyLog = copy(current.dailyLog || {})
  const plans = copy(current.plans || {})
  for (const [date, log] of Object.entries(patch.dailyLog || {})) {
    if ((log.studyTime || 0) > 0 || (log.pomodoros || 0) > 0) dailyLog[date] = copy(log)
    else delete dailyLog[date]
  }
  for (const [date, list] of Object.entries(patch.plans || {})) {
    if (Array.isArray(list) && list.length > 0) plans[date] = copy(list)
    else delete plans[date]
  }
  for (const date of patch.deleteDates || []) {
    delete dailyLog[date]
    delete plans[date]
  }
  return { dailyLog, plans }
}
const server = (time = 120) => {
  const remote = { data: data(time), calendar: calendar(time), reads: [], writes: [] }
  remote.request = async (url, options = {}) => {
    const kind = url.endsWith('/calendar') ? 'calendar' : 'data'
    if (options.method !== 'PUT') {
      remote.reads.push(kind)
      return response(200, remote[kind])
    }
    const body = JSON.parse(options.body)
    if (kind === 'data' && body.expectedRevision !== remote.data.revision) return response(409, remote.data)
    remote.writes.push({ kind, body })
    remote[kind] = kind === 'data'
      ? { stats: body.stats, todos: body.todos, settings: body.settings, revision: remote.data.revision + 1 }
      : applyCalendarPatch(remote.calendar, body)
    return response(200, remote[kind])
  }
  return remote
}
const client = (remote, storage = memory(), extra = {}) => createStudySyncClient({ auth: authFor(), storage, request: remote.request, ...extra })
const login = (c, time, settings = {}) => c.syncOnLogin(stats(time), [], settings)

test('offline devices reload from a shared 120 baseline, add 60 and 120, and repeat sync stays 300', async () => {
  const remote = server()
  const storageA = memory(), storageB = memory()
  await login(client(remote, storageA), 120)
  await login(client(remote, storageB), 120)
  let a = client(remote, storageA), b = client(remote, storageB)
  assert.equal((await login(a, 180)).applyRemote.stats.totalStudyTime, 180)
  let mergedB = (await login(b, 240)).applyRemote
  assert.equal(mergedB.stats.totalStudyTime, 300)
  assert.equal(mergedB.stats.todayStudyTime, 300)
  mergedB = (await b.syncOnLogin(mergedB.stats, [], {})).applyRemote
  assert.equal(mergedB.stats.totalStudyTime, 300)
  a = client(remote, storageA)
  const mergedA = (await login(a, 180)).applyRemote
  assert.equal(mergedA.stats.totalStudyTime, 300)
  assert.equal(remote.data.stats.totalStudyTime, 300)
})

test('multiple revision conflicts preserve all increments without dropping retry baseline', async () => {
  const remote = server()
  const c = client(remote)
  await c.fetchRemoteData()
  const request = remote.request
  let conflicts = 0
  remote.request = request
  const conflicting = client(remote, memory(), { request: async (url, options) => {
    if (options.method === 'PUT' && url.endsWith('/data') && conflicts++ < 2) {
      remote.data.stats = stats(remote.data.stats.totalStudyTime + 30)
      remote.data.revision++
      return response(409, remote.data)
    }
    return request(url, options)
  } })
  await conflicting.fetchRemoteData()
  assert.equal(await conflicting.pushData(stats(180), [], {}), true)
  assert.equal(remote.data.stats.totalStudyTime, 240)
})

test('settings-only accounts preserve remote settings against local defaults on first login and upload later changes', async () => {
  const remote = server(0), storage = memory()
  remote.data.settings = { focusDuration: 45, timerMode: 'countdown', countdowns: [{ id: 'one', title: 'exam', date: '2027-01-01' }] }
  const c = client(remote, storage)
  const defaultsWithCountdowns = { ...getDefaultPomodoroSettings(), countdowns: [] }
  const first = await login(c, 0, defaultsWithCountdowns)
  assert.equal(first.applyRemote.settings.focusDuration, 45)
  assert.equal(first.applyRemote.settings.timerMode, 'countdown')
  assert.equal(remote.writes.length, 0)
  assert.equal(c.syncStatus.value, 'done')
  const changed = await login(client(remote, storage), 0, { ...getDefaultPomodoroSettings(), focusDuration: 25, countdowns: [] })
  assert.equal(changed.applyRemote.settings.focusDuration, 25)
  assert.deepEqual(remote.data.settings.countdowns, [])
})

test('first login uploads non-default guest settings without overwriting custom remote fields', async () => {
  const remote = server(0), storage = memory()
  remote.data.settings = { focusDuration: 45, breakDuration: 5 }
  const guestSettings = { ...getDefaultPomodoroSettings(), focusDuration: 25, breakDuration: 15 }
  const result = await login(client(remote, storage), 0, guestSettings)
  assert.equal(result.applyRemote.settings.focusDuration, 45)
  assert.equal(result.applyRemote.settings.breakDuration, 15)
  assert.equal(remote.data.settings.focusDuration, 45)
  assert.equal(remote.data.settings.breakDuration, 15)
})

test('first login omits empty countdowns PUT when remote settings has no countdowns key and preserves guest settings when remote settings is null', async () => {
  const remote = server(0), storage = memory()
  remote.data.settings = { focusDuration: 45, timerMode: 'countdown' }
  const first = await login(client(remote, storage), 0, { ...getDefaultPomodoroSettings(), countdowns: [] })
  assert.equal(first.applyRemote.settings.focusDuration, 45)
  assert.equal(remote.writes.length, 0)

  const nullSettingsServer = server(0)
  nullSettingsServer.data.settings = null
  const guest = {
    ...getDefaultPomodoroSettings(),
    focusDuration: 50,
    countdowns: [{ id: 'g1', title: 'Exam', date: '2027-06-01' }],
  }
  const second = await login(client(nullSettingsServer, memory()), 0, guest)
  assert.equal(second.applyRemote.settings.focusDuration, 50)
  assert.equal(second.applyRemote.settings.countdowns[0].id, 'g1')
})

test('calendar offline baseline persists, repeat saves stay 300 and changed autosync preserves later remote work', async () => {
  const remote = server(), storageA = memory(), storageB = memory()
  await client(remote, storageA).fetchCalendar()
  await client(remote, storageB).fetchCalendar()
  const a = client(remote, storageA), b = client(remote, storageB)
  let localA = await a.syncCalendar(calendar(180))
  let localB = await b.syncCalendar(calendar(240))
  assert.equal(localB.dailyLog['2026-11-08'].studyTime, 300)
  localB = await b.syncCalendar(localB)
  assert.equal(localB.dailyLog['2026-11-08'].studyTime, 300)
  localA.dailyLog['2026-11-08'].studyTime += 10
  localA = await a.pushCalendar(localA.dailyLog, localA.plans)
  assert.equal(localA.dailyLog['2026-11-08'].studyTime, 310)
  assert.equal(remote.calendar.dailyLog['2026-11-08'].studyTime, 310)
})

test('pushCalendar skips network when unchanged and sends incremental diff with deleteDates when changed', async () => {
  const remote = server(0), storage = memory()
  remote.calendar = {
    dailyLog: {
      '2026-11-07': { studyTime: 600, pomodoros: 1 },
      '2026-11-08': { studyTime: 120, pomodoros: 0 },
    },
    plans: {
      '2026-11-09': [{ id: 'p1', text: 'English', done: false }],
    },
  }
  const c = client(remote, storage)
  const initial = await c.syncCalendar(copy(remote.calendar))
  assert.equal(remote.reads.filter(k => k === 'calendar').length, 1)
  assert.equal(remote.writes.length, 0)

  remote.reads.length = 0
  await c.pushCalendar(initial.dailyLog, initial.plans)
  assert.equal(remote.reads.length, 0)
  assert.equal(remote.writes.length, 0)

  const updatedLog = {
    ...copy(initial.dailyLog),
    '2026-11-08': { studyTime: 180, pomodoros: 1 },
  }
  const afterEdit = await c.pushCalendar(updatedLog, {})
  assert.equal(remote.reads.filter(k => k === 'calendar').length, 1)
  assert.equal(remote.writes.length, 1)
  assert.deepEqual(remote.writes[0].body, {
    dailyLog: { '2026-11-08': { studyTime: 180, pomodoros: 1 } },
    plans: { '2026-11-08': [] },
    deleteDates: ['2026-11-09'],
  })
  assert.equal(Object.hasOwn(afterEdit.plans, '2026-11-09'), false)
})

test('quota failure during calendar baseline acknowledge preserves valid data baseline', async () => {
  const remote = server(120), storage = memory()
  const c = client(remote, storage)
  await login(c, 120)

  const origSetItem = storage.setItem
  storage.setItem = () => { throw new Error('QuotaExceededError') }
  await c.syncCalendar(calendar(180))
  storage.setItem = origSetItem

  remote.data = { ...data(240), revision: 2 }
  const reloaded = client(remote, storage)
  const merged = await login(reloaded, 180)
  assert.equal(merged.applyRemote.stats.totalStudyTime, 300)
})

test('failed fetch does not advance durable baseline or perform writes', async () => {
  const remote = server(), storage = memory()
  await login(client(remote, storage), 120)
  const failing = client(remote, storage, { request: async () => { throw new Error('offline') } })
  await assert.rejects(login(failing, 180), /offline/)
  remote.data = { ...data(240), revision: 2 }
  assert.equal((await login(client(remote, storage), 180)).applyRemote.stats.totalStudyTime, 300)
})

test('account change rejects stale fetch and queued writes, including A -> B -> A', async () => {
  const auth = authFor(), remote = server()
  let resolve
  const pending = new Promise(done => { resolve = done })
  const c = client(remote, memory(), { auth, request: () => pending })
  const fetch = c.fetchRemoteData()
  auth.userId.value = 'b'; c.selectUser()
  auth.userId.value = 'u'; c.selectUser()
  resolve(response(200, data(999)))
  await assert.rejects(fetch, /账号已变更/)
  assert.equal(await c.pushData(stats(999), [], {}), false)
})

test('stats gained while login fetch is pending remain in applied result', async () => {
  const remote = server(), storage = memory()
  await login(client(remote, storage), 120)
  const local = stats(180)
  const original = remote.request
  let resolve
  const pending = new Promise(done => { resolve = done })
  let held = false
  const c = client(remote, storage, { request: async (url, options) => {
    if (!held && options.method !== 'PUT') { held = true; await pending }
    return original(url, options)
  } })
  const sync = c.syncOnLogin(local, [], {})
  local.totalStudyTime += 10; local.todayStudyTime += 10
  resolve()
  const result = await sync
  assert.equal(result.applyRemote.stats.totalStudyTime, 190)
  assert.equal(remote.data.stats.totalStudyTime, 180)
})

test('returning account with remote study progress triggers welcome toast even when local matches remote, while empty account stays silent', async () => {
  const remote = server(120), storage = memory()
  const c = client(remote, storage)
  const first = await login(c, 120)
  assert.equal(first.autoMerged, true)
  const second = await login(client(remote, storage), 120)
  assert.equal(second.autoMerged, true)

  const emptyRemote = server(0)
  const emptyRes = await login(client(emptyRemote, memory()), 0)
  assert.equal(emptyRes.autoMerged, false)
})

test('queued stats and calendar saves preserve remote increments and second local snapshot', async () => {
  const remote = server(), storage = memory()
  const c = client(remote, storage)
  await c.fetchRemoteData()
  await c.fetchCalendar()
  remote.data = { ...data(240), revision: 2 }
  remote.calendar = calendar(240)
  const firstData = c.pushData(stats(180), [], {})
  const secondData = c.pushData(stats(190), [], {})
  const firstCalendar = c.pushCalendar(calendar(180).dailyLog, {})
  const secondCalendar = c.pushCalendar(calendar(190).dailyLog, {})
  await Promise.all([firstData, secondData, firstCalendar, secondCalendar])
  assert.equal(remote.data.stats.totalStudyTime, 310)
  assert.equal(remote.calendar.dailyLog['2026-11-08'].studyTime, 310)
})

// 和组件一致：统计和设置按值读取，删除待办、增删倒数日会替换数组。
function workspaceFixture() {
  const remote = server(), storage = memory(), auth = authFor()
  auth.isTokenExpired = () => false
  auth.tokenUserChanged = ref(false)
  auth.clearTokenUserChanged = () => {}
  storage.setItem('study_data_owner_id', 'u')
  remote.data.todos = [{ id: 't', text: 'read' }]
  remote.data.settings = { focusDuration: 25, countdowns: [] }
  let local = copy(remote.data), log = copy(remote.calendar)
  const getSnapshot = () => ({ ...local, stats: { ...local.stats }, settings: { ...local.settings }, calendar: log })
  const applyData = snapshot => { local = snapshot }
  const applyCalendar = snapshot => { log = snapshot }
  const sync = client(remote, storage, { auth, request: (...args) => remote.request(...args),
    onDataMerged: applyData, onCalendarMerged: applyCalendar })
  const workspace = createStudyWorkspace({ auth, sync, storage, getSnapshot, applyData, applyCalendar })
  const edit = () => {
    local.stats = stats(180)
    log.dailyLog['2026-11-08'].studyTime = 180
    local.todos = []
    local.settings = { focusDuration: 45, countdowns: [{ id: 'c', title: 'exam' }] }
    workspace.triggerSync()
  }
  return { remote, sync, workspace, getSnapshot, edit }
}

for (const mode of ['login', 'conflict']) {
  test(`${mode} preserves edits made before a delayed response and the next autosave`, async t => {
    const { remote, workspace, getSnapshot, edit } = workspaceFixture()
    t.after(workspace.dispose)
    await workspace.loadAccountData()
    if (mode === 'conflict') {
      remote.data.stats = stats(240)
      remote.data.revision++
      remote.calendar = calendar(240)
    }
    const request = remote.request
    let edited = false
    remote.request = async (url, options) => {
      const response = await request(url, options)
      if (!edited && url.endsWith('/data')) {
        edited = true
        edit()
      }
      return response
    }
    if (mode === 'login') await workspace.loadAccountData()
    else await workspace.manualSync()
    const expected = mode === 'login' ? 180 : 300
    assert.equal(getSnapshot().stats.totalStudyTime, expected)
    await workspace.manualSync()
    assert.equal(remote.data.stats.totalStudyTime, expected)
    assert.deepEqual(remote.calendar, calendar(expected))
    assert.deepEqual(remote.data.todos, [])
    assert.deepEqual(remote.data.settings, { focusDuration: 45, countdowns: [{ id: 'c', title: 'exam' }] })
  })
}

test('manual sync refreshes an unchanged local calendar without writing it back', async t => {
  const { remote, workspace, getSnapshot, sync } = workspaceFixture()
  t.after(workspace.dispose)
  await workspace.loadAccountData()
  remote.reads.length = remote.writes.length = 0
  remote.calendar = calendar(240)
  await workspace.manualSync()
  assert.deepEqual(remote.reads, ['calendar'])
  assert.ok(!remote.writes.some(w => w.kind === 'calendar'))
  assert.deepEqual(getSnapshot().calendar, calendar(240))
  assert.equal(sync.syncStatus.value, 'done')
})
