import test from 'node:test'
import assert from 'node:assert/strict'
import { ref } from 'vue'
import { createStudySyncClient } from './studySyncClient.js'

const copy = value => JSON.parse(JSON.stringify(value))
const memory = () => {
  const values = new Map()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
}
const stats = time => ({ totalStudyTime: time, totalPomodoros: 0, todayStudyTime: time, todayPomodoros: 0, lastDate: '2026-11-08' })
const data = time => ({ stats: stats(time), todos: [], settings: {}, revision: 1 })
const calendar = time => ({ dailyLog: { '2026-11-08': { studyTime: time, pomodoros: 0 } }, plans: {} })
const authFor = () => ({ userId: ref('u'), isLoggedIn: ref(true), getAuthHeaders: () => ({}), markSessionExpired() {} })
const response = (status, snapshot) => ({ status, ok: status >= 200 && status < 300, json: async () => ({ data: copy(snapshot) }) })
const server = (time = 120) => {
  const remote = { data: data(time), calendar: calendar(time), writes: [] }
  remote.request = async (url, options) => {
    const kind = url.endsWith('/calendar') ? 'calendar' : 'data'
    if (options.method !== 'PUT') return response(200, remote[kind])
    const body = JSON.parse(options.body)
    if (kind === 'data' && body.expectedRevision !== remote.data.revision) return response(409, remote.data)
    remote.writes.push({ kind, body })
    remote[kind] = kind === 'data' ? { stats: body.stats, todos: body.todos, settings: body.settings, revision: remote.data.revision + 1 } : body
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

test('settings-only accounts download remote settings and upload local changes and countdown deletion', async () => {
  const remote = server(0), storage = memory()
  remote.data.settings = { focusDuration: 45, countdowns: [{ id: 'one', title: 'exam', date: '2027-01-01' }] }
  const c = client(remote, storage)
  const first = await login(c, 0)
  assert.equal(first.applyRemote.settings.focusDuration, 45)
  const changed = await login(client(remote, storage), 0, { focusDuration: 50, countdowns: [] })
  assert.equal(changed.applyRemote.settings.focusDuration, 50)
  assert.deepEqual(remote.data.settings.countdowns, [])
})

test('calendar offline baseline persists, repeat saves stay 300 and normal autosync preserves later remote work', async () => {
  const remote = server(), storageA = memory(), storageB = memory()
  await client(remote, storageA).fetchCalendar()
  await client(remote, storageB).fetchCalendar()
  const a = client(remote, storageA), b = client(remote, storageB)
  let localA = await a.syncCalendar(calendar(180))
  let localB = await b.syncCalendar(calendar(240))
  assert.equal(localB.dailyLog['2026-11-08'].studyTime, 300)
  localB = await b.syncCalendar(localB)
  assert.equal(localB.dailyLog['2026-11-08'].studyTime, 300)
  localA = await a.pushCalendar(localA.dailyLog, localA.plans)
  assert.equal(localA.dailyLog['2026-11-08'].studyTime, 300)
  assert.equal(remote.calendar.dailyLog['2026-11-08'].studyTime, 300)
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
